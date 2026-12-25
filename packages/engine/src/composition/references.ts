import { columnOf, fieldAt } from './model.js'
import { sameData } from '../declarations.js'
import { diagnosticLimit } from '../diagnostic-page.js'
import type { SourcePath } from '../result.js'
import { accessWalker } from './access.js'
import { CompositionError } from './calculation.js'
import { referenceMessage, type ReferenceReport, type ReferenceSite } from './reference-report.js'
import type { Game, Location } from './schema.js'
import { rowPath, type Members, type Table } from './tables.js'

type Bindings = {
  entities: Members<string>
  members: Members<string>
  definitions: Game['types']
  links: Pick<Table<string, string>, 'get'>
  writable: Members<string>
  slots: Pick<Table<string, number>, 'get'>
  columns: Map<string, string[]>
}
export function matchesRow(env: Bindings, row: string, query: string[]) {
  return query.every((name) => env.members.has(row + '.' + name))
}
type Missing = {
  member: 'entity' | 'relation' | 'component' | 'to'
  token?: number
  subject: string
  readOnly?: boolean
}

/** A successful lookup returns a dense slot and allocates no report. */
export function resolveSlot(
  env: Bindings,
  entity: string,
  node: Location,
  write: boolean,
): number | Missing {
  let owner: string
  if (node.kind === 'ref') owner = node.entity ?? entity
  else {
    const relation = entity + '.' + node.relation
    const to = env.links.get(relation)
    if (to === undefined) return { member: 'relation', subject: relation }
    owner = to
  }
  const name = owner + '.' + columnOf(node)
  const slot = env.slots.get(name)
  if (slot === undefined || (write && !env.writable.has(name))) {
    if (!env.entities.has(owner)) return { member: 'entity', subject: owner }
    const failure: Missing = { member: 'component', subject: name, readOnly: slot !== undefined }
    // Point to the first invalid token, or the leaf when the target is read-only.
    if (node.path && env.members.has(owner + '.' + node.component)) {
      failure.token = fieldAt(env.definitions?.[node.component], node.path).token
    }
    return failure
  }
  return slot
}

function site(
  path: SourcePath,
  access: ReferenceSite['access'],
  entity: string,
  problem: Missing,
): ReferenceSite {
  return {
    path: problem.token === undefined ? [...path, problem.member] : [...path, 'path', problem.token],
    access,
    affected: 1,
    examples: [
      { entity, subject: problem.subject, reason: problem.readOnly ? 'readOnly' : 'missing', count: 1 },
    ],
  }
}

/** Only a failed link needs the independent source survey. Do not run the
 * compiler again: doing so would rebind third-party operations or change
 * the first observable error. A shared ECS site has at most two reasons. */
export function referenceError(
  game: Game,
  env: Bindings,
  entity: string,
  path: SourcePath,
  access: ReferenceSite['access'],
  problem: Missing,
) {
  // Reporting a broken declaration must remain bounded even when the
  // expanded game plan has a much larger per-entity work allowance.
  let limit = 250_000
  const first = site(path, access, entity, problem)
  const result: ReferenceReport = { sites: [first], total: 1, omitted: 0, complete: true }
  function add(row: ReferenceSite) {
    if (sameData(row.path, first.path)) result.sites[0] = row
    else {
      result.total++
      if (result.sites.length < diagnosticLimit) result.sites.push(row)
      else result.omitted++
    }
  }
  let rows: string[] = []
  function inspect(node: Location, at: SourcePath, write: boolean) {
    if (!result.complete) return
    let failures: Map<string, ReferenceSite> | undefined
    for (const row of rows) {
      if (--limit < 0) {
        result.complete = false
        return
      }
      const resolved = resolveSlot(env, row, node, write)
      if (typeof resolved === 'number') continue
      // A dangling relation already has a diagnostic on its "to" token.
      if (node.kind === 'related' && resolved.member === 'entity') continue
      failures ??= new Map()
      const key = resolved.token === undefined ? resolved.member : 'path.' + resolved.token
      const current = failures.get(key)
      if (!current) {
        failures.set(key, site(at, write ? 'write' : 'read', row, resolved))
        continue
      }
      current.affected++
      const reason = resolved.readOnly ? 'readOnly' : 'missing'
      const existing = current.examples.find((e) => e.reason === reason)
      if (existing) existing.count++
      else current.examples.push({ entity: row, subject: resolved.subject, reason, count: 1 })
    }
    if (failures) for (const failure of failures.values()) add(failure)
  }
  const visitor = accessWalker({
    read: (node, at) => inspect(node, at, false),
    write: (node, at) => inspect(node, at, true),
  })
  for (const [i, item] of game.entities.entries()) {
    if (!result.complete) break
    rows = [item.id]
    const prefix = rowPath(i)
    for (const [j, link] of (item.relations ?? []).entries())
      if (!env.entities.has(link.to))
        add(site([...prefix, 'relations', j], 'relation', item.id, { member: 'to', subject: link.to }))
    for (const [j, c] of item.components.entries())
      if (c.kind === 'derive') visitor.inspect(c.value, [...prefix, 'components', j, 'value'])
    item.rules.forEach((rule, j) => visitor.rule(rule, [...prefix, 'rules', j]))
  }
  for (const [i, system] of game.systems.entries()) {
    const candidates = env.columns.get(system.query[0]) ?? []
    if (!result.complete || (limit -= candidates.length) < 0) {
      result.complete = false
      break
    }
    rows = candidates.filter((row) => matchesRow(env, row, system.query))
    if (rows.length) system.rules.forEach((rule, j) => visitor.rule(rule, ['systems', i, 'rules', j]))
  }
  const { subject, reason } = first.examples[0]
  const grouped = result.total > 1 || result.sites[0].affected > 1 || !result.complete
  return new CompositionError(first.path, referenceMessage(first), 'composition.invalid', 'compile', {
    entity,
    subject,
    reason,
    access,
    ...(grouped && { references: result }),
  })
}
