import { linkOperation } from './project-operation.js'
import { checkTree } from '../declarations.js'
import { limitProjectSource } from './project-source.js'
import { attempt, type Result, type SourcePath } from '../result.js'
import { determinant, multiply, placed, type Affine } from './compile.js'
import type { ArtifactInstance, ArtifactMesh, ModelArtifact } from './artifact.js'
import type { ProjectControl, ProjectSource, ProjectLimits, ProjectRoot } from './project-source.js'
import { linkFormula } from './project-formula.js'
import { projectFunctions, unwrapProject as take, rejectProject as reject } from './project-functions.js'
import { projectSolid } from './project-solid.js'
import { ProjectOutput } from './project-output.js'
import { linkEmit } from './project-emit.js'
import { inputs, math, compile, execute } from '../operation/index.js'
import { z } from 'zod'

type Values = Record<string, number>
type Dict = Record<string, any>
type Part = { id: string; title: string; inputs: string[] }
type Group = ProjectRoot['groups'][number]
type Layers = Map<string, ArtifactMesh>
type Costs = Partial<Record<keyof ProjectLimits, number>>
type Batch = { signature: string; layers: Layers; solid?: ArtifactInstance; cost: Costs }
const cache = Symbol('project batches')
export type ProjectEvaluation = {
  presentation?: ProjectRoot['presentation']
  values: Values
  dimensions: Dict
  artifact: ModelArtifact
  parts: Map<string, Part>
  addresses: Map<string, readonly string[]>
  rebuilt: string[]
  preview: boolean
  [cache]?: { owner: object; batches: Map<string, Batch> }
}
export type ProjectPlan = {
  source: ProjectSource
  contentId: string
  controls: Record<string, ProjectControl>
  defaults: Values
  presets: Record<string, { label: string; values: Values }>
  bounds: (values: Values, field: string) => { min: number; max: number }
  validate: (values: Values) => Result<void>
  evaluate: (values: Values, preview: boolean, previous?: ProjectEvaluation) => Result<ProjectEvaluation>
  explain: () => unknown
}
/**
 * A longer project may retain already linked prototypes. Compare the checked declarations in
 * their original key order (including positional inputs), never just IDs or mesh signatures.
 * In a module only new named functions are permitted, so old transitive calls keep their bodies.
 */
function identical(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (
    !a ||
    !b ||
    typeof a !== 'object' ||
    typeof b !== 'object' ||
    Array.isArray(a) !== Array.isArray(b)
  )
    return false
  const keys = Object.keys(a),
    other = Object.keys(b)
  return (
    keys.length === other.length &&
    keys.every((key, i) => key === other[i] && identical(Reflect.get(a, key), Reflect.get(b, key)))
  )
}
function retains(old: Dict = {}, next: Dict = {}) {
  return Object.keys(old).every((k) => Object.hasOwn(next, k) && identical(old[k], next[k]))
}
function extendsProject(base: ProjectSource, next: ProjectSource) {
  if (base.entry !== next.entry || !identical(base.limits, next.limits)) return false
  const { groups, imports, lock, ...root } = base.root
  const { groups: more, imports: aliases, lock: pinned, ...candidate } = next.root
  if (more.length <= groups.length || !groups.every((g, i) => identical(g, more[i]))) return false
  if (
    !identical(root, candidate) ||
    !retains(imports, aliases) ||
    lock.definitions !== pinned.definitions ||
    lock.vocabulary !== pinned.vocabulary
  )
    return false
  for (const [file, mod] of Object.entries(base.modules)) {
    if (!Object.hasOwn(next.modules, file)) return false
    if (base.digests[file] === next.digests[file]) continue
    const { functions, ...old } = mod,
      { functions: added, ...changed } = next.modules[file]
    if (!identical(old, changed) || !retains(functions, added)) return false
  }
  return true
}

// Rebind only the current document's committed cache after a successful recompile. Neither
// public evaluate() nor another open document can transfer caches between unrelated plans.
const owners = new WeakMap<ProjectPlan, object>()
export function previousProjectModel(
  base: { plan: ProjectPlan; source: ProjectSource; model: ProjectEvaluation },
  plan: ProjectPlan,
): ProjectEvaluation | undefined {
  if (base.plan === plan) return base.model
  const prior = base.model[cache],
    owner = owners.get(plan)
  if (
    !owner ||
    !prior ||
    prior.owner !== owners.get(base.plan) ||
    base.model.preview ||
    !extendsProject(base.source, plan.source)
  )
    return
  return { ...base.model, [cache]: { owner, batches: prior.batches } }
}

type Input = (d: Dict) => any
function exact(actual: string[], expected: string[], path: SourcePath) {
  if (
    actual.length !== expected.length ||
    new Set(actual).size !== expected.length ||
    expected.some((k) => !actual.includes(k))
  )
    reject('reference', path, actual.join(','))
}
const unique = (keys: string[]) => Array.from(new Set(keys))
function reference(source: ProjectSource, name: string) {
  if (typeof name !== 'string' || name.split('.').length !== 2) reject('reference', ['call'], name)
  const [alias, key] = name.split('.'),
    file = source.resolve(source.entry, alias)
  const def = source.modules[file]?.functions?.[key]
  if (!def || !Object.hasOwn(source.modules[file]?.functions ?? {}, key))
    return reject('reference', [file, key])
  return { file, key, def, result: def.result as Dict }
}
function reads(value: unknown, views: Dict = {}, seen = new Set<string>()): string[] {
  if (!value || typeof value !== 'object') return []
  const { read, view } = value as Dict
  if (typeof view === 'string' && Object.hasOwn(views, view) && !seen.has(view)) {
    seen.add(view)
    return reads(views[view], views, seen)
  }
  if (typeof read === 'string' && read.startsWith('input.')) return [read.split('.')[1]]
  return Object.values(value).flatMap((x) => reads(x, views, seen))
}
function link(source: ProjectSource): ProjectPlan {
  const { root } = source
  const limits = source.limits
  const guard = (k: keyof ProjectLimits, n: number) => {
    if (!Number.isSafeInteger(n) || n < 0 || n > limits[k]) reject('limit', [k], String(n))
  }
  function resolve<T>(
    table: 'controls' | 'presets' | 'finishes',
    data: Record<string, T | { use: string }>,
  ): Record<string, T> {
    return Object.fromEntries(
      Object.entries(data).map(([k, x]) => {
        if (typeof x === 'object' && x && 'use' in x) {
          const [alias, name] = x.use.split('.'),
            file = source.resolve(source.entry, alias)
          const v = source.modules[file][table]?.[name]
          if (!v || !Object.hasOwn(source.modules[file][table] ?? {}, name))
            reject('reference', [file, table, name])
          return [k, v]
        }
        return [k, x]
      }),
    )
  }
  const controls = resolve<ProjectControl>('controls', root.inputs),
    keys = Object.keys(controls).sort(
      (a, b) => (controls[a].order ?? 0) - (controls[b].order ?? 0) || a.localeCompare(b),
    )
  const defaults = Object.fromEntries(keys.map((k) => [k, controls[k].default]))
  const presets = resolve<{ label: string; values: Values }>('presets', root.presets ?? {})
  const finishes = resolve<{ binding: string; version: string | number }>(
    'finishes',
    root.finishes ?? {},
  )
  const checks = (root.constraints ?? []).map((x, i) => ({
    ...x,
    test: linkFormula(source, x.check, ['constraints', i, 'check']),
  }))
  const ranges = new Map(
    keys.map((k) => {
      const c = controls[k]
      if (c.step <= 0 || c.default < c.min || c.default > c.max) reject('schema.invalid', ['inputs', k])
      const edge = (side: 'min' | 'max') => {
        const e = c.bounds?.[side]
        if (e === undefined) return () => c[side]
        const f = linkFormula(source, e, ['inputs', k, 'bounds', side])
        if (f.unit !== c.type.split('.')[1]) reject('unit', ['inputs', k, side])
        return (v: Values) => Number(f.read(v))
      }
      return [k, { min: edge('min'), max: edge('max') }] as const
    }),
  )
  function bounds(values: Values, field: string) {
    const c = controls[field],
      r = ranges.get(field)
    if (!r) return reject('reference', ['inputs', field])
    const min = Math.max(c.min, c.min + c.step * Math.ceil((r.min(values) - c.min) / c.step))
    const max = Math.min(c.max, c.min + c.step * Math.floor((r.max(values) - c.min) / c.step))
    if (!Number.isFinite(min + max) || min > max) reject('constraint', ['inputs', field])
    return { min, max }
  }
  function validate(values: Values) {
    return attempt(
      () => {
        checkTree(values)
        exact(Object.keys(values), keys, ['values'])
        for (const k of keys) {
          const n = values[k],
            { min, max } = bounds(values, k)
          if (!Number.isSafeInteger(n) || n < min || n > max || (n - controls[k].min) % controls[k].step)
            reject('schema.invalid', ['values', k], String(n))
        }
        for (const c of checks)
          if (c.test.read(values) !== true) reject('constraint', ['constraints', c.id], c.message)
      },
      'validation',
      'schema.invalid',
    )
  }
  take(validate(defaults))
  take(validate(root.values))
  for (const [id, preset] of Object.entries(presets)) {
    presets[id] = { ...preset, values: { ...defaults, ...preset.values } }
    take(validate(presets[id].values))
  }
  const functions = projectFunctions(source, limits)
  const dimensions = new Map<string, string[]>()
  let dimensionsKey: string | undefined
  let layout = (values: Values, _reserve: (c: Costs) => void): Dict => ({ ...values })
  for (const [id, expression] of Object.entries(root.let ?? {})) {
    const item = expression as Dict
    if (!item?.call) continue
    const { result, def } = reference(source, item.call)
    if (!result?.operation) continue
    if (dimensionsKey) reject('reference', ['let', id])
    dimensionsKey = id
    const graph = result.operation
    const evaluate = linkOperation(graph, def.inputs, limits)
    exact(Object.keys(item.with), Object.keys(def.inputs), ['let', id, 'with'])
    const parameters = Object.entries(item.with as Dict).map(([key, e]) => {
      const path = ['let', id, 'with', key]
      const formula = linkFormula(source, e, path)
      if (!formula.accepts(def.inputs[key])) reject(formula.unit ? 'unit' : 'type', path)
      return [key, formula] as const
    })
    const bindings = new Map(parameters)
    for (const [k, v] of Object.entries(graph.value.fields))
      dimensions.set(k, unique(reads(v, graph.views).flatMap((n) => bindings.get(n)?.inputs ?? [])))
    layout = (values, reserve) => ({
      ...values,
      ...(evaluate(
        Object.fromEntries(parameters.map(([k, f]) => [k, f.read(values)])),
        reserve,
      ) as Dict),
    })
  }
  // A layout may expose a field with the same spelling as a control. Keep the two
  // lexical sources distinct in both the formula bindings and the cache signature.
  const argumentsByLayout = new WeakMap<Dict, Values>()
  const ownValues = (d: Dict) => argumentsByLayout.get(d)!
  const raw = (name: string) => '@' + name
  function usesLayout(x: unknown): boolean {
    if (!dimensionsKey || !x || typeof x !== 'object') return false
    return (x as Dict).get?.[0] === dimensionsKey || Object.values(x).some(usesLayout)
  }
  // Placement and recipe arguments remain data until their source dependencies are known.
  function argument(x: any, path: SourcePath, deps: Set<string>, unit?: string): Input {
    if (x === null || typeof x !== 'object') return () => x
    if (Array.isArray(x)) {
      const fields = x.map((item, i) => argument(item, [...path, i], deps, unit))
      return (d) => fields.map((f) => f(d))
    }
    if (dimensionsKey && x.get?.[0] === dimensionsKey) {
      const key = x.get[1]
      if (!dimensions.has(key) && !Object.hasOwn(controls, key)) reject('reference', path, key)
      deps.add(key)
      return (d) => d[key]
    }
    if (x.op && usesLayout(x)) {
      const args: Input[] = x.args.map((v: any, i: number) => argument(v, [...path, 'args', i], deps))
      const schema = Object.fromEntries(args.map((_, i) => ['arg' + i, z.number()]))
      const refs = Object.values(inputs(schema))
      const fn = (
        {
          'math.add': math.add,
          'math.negate': math.negate,
          'math.subtract': math.subtract,
          'math.multiply': math.multiply,
          'math.divide': math.divide,
        } as Dict
      )[x.op]
      if (typeof fn !== 'function' || !x.op.startsWith('math.')) reject('external', path)
      const plan = take(compile(fn(...refs), { inputs: schema }))
      return (d) =>
        take(execute(plan, { inputs: Object.fromEntries(args.map((f, i) => ['arg' + i, f(d)])) }))
    }
    if (
      (Object.keys(x).length === 1 && 'input' in x) ||
      ['ref', 'get', 'op', 'convert', 'call', 'value', 'local', 'list', 'seed'].some((k) =>
        Object.hasOwn(x, k),
      )
    ) {
      const f = linkFormula(source, x, path)
      if (unit && f.unit && unit !== f.unit) reject('unit', path)
      f.inputs.forEach((k) => deps.add(raw(k)))
      return (d) => f.read(ownValues(d))
    }
    const fields = Object.entries(x.fields ?? x).map(
      ([k, v]) => [k, argument(v, [...path, k], deps)] as const,
    )
    return (d) => Object.fromEntries(fields.map(([k, f]) => [k, f(d)]))
  }
  const drivers = (deps: Set<string>) =>
    unique([...deps].flatMap((k) => (k.startsWith('@') ? [k.slice(1)] : (dimensions.get(k) ?? [k]))))
  type Site = { site: string[]; token: string; inputs: string[]; at: (d: Dict) => Affine }
  function matrix(m: Affine, path: SourcePath) {
    const det = determinant(m)
    if (!m.every(Number.isFinite) || !Number.isFinite(det) || !det) reject('model.transform', path)
    return m
  }
  function sites(group: Group, path: SourcePath) {
    const location = [...path, 'sites']
    function rows(items: unknown, dynamic?: { inputs: string[]; types: Dict }): Site[] {
      if (!Array.isArray(items) || !items.length) return reject('type', location)
      guard('instances', items.length)
      const seen = new Set<string>()
      return items.map((site: any, i) => {
        const p = [...location, i]
        if (
          !site ||
          !Array.isArray(site.site) ||
          !site.site.length ||
          !site.site.every((k: any) => typeof k === 'string' && k.length) ||
          !['mm', 'm'].includes(site.unit) ||
          Object.keys(site).some((k) => !['site', 'unit', 'position', 'rotation', 'scale'].includes(k))
        )
          reject('type', p)
        const token = JSON.stringify(site.site)
        if (seen.has(token)) reject('model.duplicateKey', p, token)
        seen.add(token)
        const deps = new Set<string>()
        function component(key: string, unit: string, fallback?: number[]): Input {
          const field = [...p, key]
          const x = site[key] === undefined ? fallback : site[key]
          if (!dynamic) return argument(x, field, deps, unit)
          // Values from an Operation are data, never a second set of authored expressions.
          const type = dynamic.types[key]
          if (type) {
            if (!type.vector || type.vector[0] !== 3) reject('type', field)
            const scalar = type.vector[1]
            if (scalar !== 'number' && scalar !== (unit === 'rad' ? 'angle.rad' : 'length.' + unit))
              reject('unit', field)
          }
          return () => x
        }
        const pos = component('position', site.unit),
          rot = component('rotation', 'rad', [0, 0, 0]),
          scale = component('scale', '1', [1, 1, 1])
        return {
          site: site.site,
          token,
          inputs: dynamic?.inputs ?? drivers(deps),
          at(d: Dict) {
            const position = pos(d),
              rotation = rot(d),
              size = scale(d)
            if (
              ![position, rotation, size].every(
                (v) => Array.isArray(v) && v.length === 3 && v.every(Number.isFinite),
              )
            )
              return reject('model.transform', p)
            return matrix(
              placed({
                position: site.unit === 'mm' ? position.map((x: number) => x / 1000) : position,
                rotation,
                scale: size,
              }),
              p,
            )
          },
        }
      })
    }
    if (Array.isArray(group.sites)) {
      const fixed = rows(group.sites)
      return {
        inputs: unique(fixed.flatMap((s) => s.inputs)),
        describe: fixed.map(({ site, inputs }) => ({ site, inputs })),
        resolve: (_d: Dict, _preview: boolean) => fixed,
      }
    }
    const link = (preview: boolean) => {
      const f = linkFormula(source, group.sites, location, {}, { preview })
      const types = (f.type as Dict)?.list?.record
      if (types?.site?.list !== 'string' || types.unit !== 'string' || !types.position)
        return reject('type', location)
      return { f, types }
    }
    const detail = link(false),
      low = link(true)
    const inputs = unique([...detail.f.inputs, ...low.f.inputs])
    return {
      inputs,
      describe: [{ dynamic: true, inputs }],
      resolve(d: Dict, preview: boolean) {
        const { f, types } = preview ? low : detail
        return rows(f.read(ownValues(d)), { inputs, types })
      },
    }
  }
  const owner = {}
  const definitions = new Set<string>()
  function prepare(
    group: Group,
    path: SourcePath,
    parents: ReturnType<typeof sites>[] = [],
    prefix: string[] = [],
  ): void {
    const address = [...prefix, group.id],
      key = JSON.stringify(address)
    if (definitions.has(key)) reject('model.duplicateKey', path, key)
    definitions.add(key)
    guard('groups', definitions.size)
    const places = [...parents, sites(group, path)]
    const proto = group.prototype as Dict
    if (proto.groups) {
      for (const [i, child] of proto.groups.entries())
        prepare(child, [...path, 'prototype', 'groups', i], places, address)
      return
    }
    const deps = new Set<string>()
    const call = proto.call && reference(source, proto.call)
    let emit: ((d: Dict, out: ProjectOutput, reserve: (n: Costs) => void) => void) | undefined
    let solid: Input | undefined
    if (proto.solid)
      solid = argument(proto.solid.compose, [...path, 'prototype', 'solid', 'compose'], deps)
    else if (call?.result?.compose) {
      const args = Object.keys(call.def.inputs)
      exact(Object.keys(proto.with), args, path)
      const get = args.map((k) => argument(proto.with[k], [...path, 'prototype', 'with', k], deps))
      const fn = functions(call.file, call.key)
      emit = (d, out, reserve) => {
        fn(
          out,
          get.map((f) => f(d)),
          reserve,
        )
      }
    } else {
      const f = linkEmit(source, proto, [...path, 'prototype'])
      f.inputs.forEach((k) => deps.add(raw(k)))
      emit = (d, out, reserve) => f.run(ownValues(d), out, reserve)
    }
    const shape = drivers(deps)
    const required = unique([...shape, ...places.flatMap((p) => p.inputs)])
    if (group.inspectOrder) exact(group.inspectOrder, required, [group.id, 'inspectOrder'])
    const order = group.inspectOrder ?? keys
    const make = (
      d: Dict,
      preview: boolean,
      previous: Batch | undefined,
      reserve: (c: Costs) => void,
    ): Batch => {
      const signature = JSON.stringify(
        [...deps].map((k) => (k.startsWith('@') ? ownValues(d)[k.slice(1)] : d[k])),
      )
      if (previous?.signature === signature) {
        reserve(previous.cost)
        return previous
      }
      const cost: Costs = {}
      const debit = (n: Costs) => {
        reserve(n)
        for (const [k, v] of Object.entries(n))
          cost[k as keyof Costs] = (cost[k as keyof Costs] ?? 0) + v
      }
      if (solid) {
        debit({ outputs: 1 })
        const result = take(projectSolid(root.id, solid(d), proto.solid.output, root.seed))
        const role = proto.solid.role ?? result.material ?? 'default'
        if (proto.solid.role && !Object.hasOwn(finishes, role)) reject('reference', path, role)
        const id = group.display?.meshByRole[role] ?? key
        // Workshop keys are local to the prototype. Qualify the owner exactly once,
        // as for a nested workshop feature. Placements share the resulting key arrays.
        const scopeKey = (key: ArtifactMesh['vertices'][number]) =>
          typeof key[0] === 'string' ? [[...address, key[0]].join('.'), ...key.slice(1)] : key
        const mesh: ArtifactMesh = {
          ...result.mesh,
          id,
          vertices: result.mesh.vertices.map(scopeKey),
          faces: result.mesh.faces.map(scopeKey),
        }
        return { signature, layers: new Map([[role, mesh]]), solid: result, cost }
      }
      const output = new ProjectOutput(preview, debit)
      emit!(d, output, debit)
      const layers = output.bake(
        prefix.length ? key : group.id,
        previous?.layers,
        group.display?.meshByRole,
      )
      if (!layers.size) reject('type', path, 'empty prototype')
      return { signature, layers, cost }
    }
    batches.push({ group, address, key, shape, places, order, make })
  }
  type Builder = {
    group: Group
    address: string[]
    key: string
    shape: string[]
    places: ReturnType<typeof sites>[]
    order: string[]
    make: (d: Dict, preview: boolean, old: Batch | undefined, reserve: (n: Costs) => void) => Batch
  }
  const batches: Builder[] = []
  root.groups.forEach((group, i) => prepare(group, ['groups', i]))
  function evaluate(
    values: Values,
    preview: boolean,
    previous?: ProjectEvaluation,
  ): Result<ProjectEvaluation> {
    return attempt(
      () => {
        take(validate(values))
        const cost: Costs = {}
        const d = layout(values, reserve)
        argumentsByLayout.set(d, values)
        function reserve(charges: Costs) {
          for (const [key, n] of Object.entries(charges)) {
            const k = key as keyof Costs
            guard(k, (cost[k] = (cost[k] ?? 0) + n))
          }
        }
        const instances: ArtifactInstance[] = [],
          parts = new Map<string, Part>(),
          addresses = new Map<string, string[]>()
        const next = new Map<string, Batch>(),
          rebuilt: string[] = [],
          meshes = new Map<string, ArtifactMesh>()
        const prior =
          previous?.preview === preview && previous[cache]?.owner === owner
            ? previous[cache].batches
            : undefined
        // Resolve each parent branch once. Reject a Cartesian expansion before allocating
        // any of its placements, even if each individual branch fits the host limit.
        const branches = new Map<ReturnType<typeof sites>, Site[]>()
        for (const { group, key, shape, places, order, make } of batches) {
          let count = 1
          const resolved = places.map((branch) => {
            let rows = branches.get(branch)
            if (!rows) {
              rows = branch.resolve(d, preview)
              branches.set(branch, rows)
            }
            count *= rows.length
            guard('instances', count + instances.length)
            return rows
          })
          const old = prior?.get(key),
            batch = make(d, preview, old, reserve)
          reserve({ instances: count * batch.layers.size })
          next.set(key, batch)
          if (old !== batch && !batch.solid) rebuilt.push(group.id)
          for (const mesh of batch.layers.values()) {
            if (meshes.has(mesh.id)) reject('model.duplicateKey', [group.id, mesh.id])
            meshes.set(mesh.id, mesh)
            reserve({
              vertices: mesh.positions.length / 3,
              triangles: mesh.indices.length / 3,
              bytes: [
                mesh.positions,
                mesh.indices,
                mesh.normals,
                mesh.uvs,
                mesh.tangents,
                mesh.colors,
              ].reduce((n, b) => n + (b?.byteLength ?? 0), 0),
            })
          }
          function place(depth: number, parent?: Affine, tokens: string[] = [], drivers: string[] = []) {
            for (const site of resolved[depth]) {
              const local = site.at(d),
                base = parent ? matrix(multiply(parent, local), [group.id, 'sites']) : local,
                trail = [...tokens, site.token],
                affected = [...drivers, ...site.inputs]
              if (depth + 1 < places.length) {
                place(depth + 1, base, trail, affected)
                continue
              }
              for (const [role, mesh] of batch.layers) {
                reserve({ placedTriangles: mesh.indices.length / 3 })
                const route = [key, ...trail, role]
                const id = group.display?.instanceBySite[site.token]?.[role] ?? JSON.stringify(route)
                if (parts.has(id)) reject('model.duplicateKey', [group.id, id])
                const transform = batch.solid
                  ? matrix(multiply(base, batch.solid.matrix), [group.id, 'sites'])
                  : base
                const inputs = order.filter((k) => shape.includes(k) || affected.includes(k))
                parts.set(id, { id: group.id, title: group.title, inputs })
                addresses.set(id, route)
                instances.push({
                  id,
                  part: id,
                  mesh,
                  matrix: transform,
                  material: role,
                  tint: batch.solid?.tint ?? [1, 1, 1, 1],
                })
              }
            }
          }
          place(0)
        }
        return {
          ...(root.presentation && { presentation: root.presentation }),
          values: { ...values },
          dimensions: d,
          preview,
          artifact: {
            revision: (previous?.artifact.revision ?? -1) + 1,
            meshes: [...meshes.values()],
            instances,
            losses: [],
          },
          parts,
          addresses,
          rebuilt,
          [cache]: { owner, batches: next },
        }
      },
      'runtime',
      'model.project.evaluate',
    )
  }
  const plan: ProjectPlan = {
    source,
    contentId: source.contentId,
    controls,
    defaults,
    presets,
    bounds,
    validate,
    evaluate,
    explain: () =>
      batches.map(({ key, shape, places }) => ({
        key,
        shape,
        sites: places.map((branch) => branch.describe),
        limits,
      })),
  }
  owners.set(plan, owner)
  return plan
}
export function compileModelProject(
  source: ProjectSource,
  limits: Partial<ProjectLimits> = {},
): Result<ProjectPlan> {
  return attempt(
    () => link(take(limitProjectSource(source, limits))),
    'compile',
    'model.project.invalid',
  )
}
