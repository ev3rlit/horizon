import { existsSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { compare } from './extract.js'
import type { Example } from './schema.js'
import {
  API,
  assignedSymbol,
  compact,
  fields,
  lineOf,
  originalSymbol,
  SyntaxKind,
  visit,
  type Checker,
  type Node,
  type SourceFile,
  type Symbol,
} from './typescript.js'
import { portable, type WorkspacePackage } from './workspace.js'

const LIMIT = 160
/** Enclosing calls worth showing. More would bury the function itself. */
const AROUND = 2
const PER_FUNCTION = 2
/** Code whose purpose is to exercise the public surface. */
const folders = ['tests', 'examples']

type Candidate = Example & { nested: number }
/** Something that can be called, and the names a call may use for it. */
export type Target = {
  id: string
  names: string[]
  source: { file: string; line: number }
  /** Called on a value, so no import leads to it. */
  member?: boolean
}

/** Find real calls in tests and examples. The compiler resolves every callee,
 * so another function with the same name is never mistaken for this one. */
export function collectUsage(
  api: API,
  root: string,
  packages: readonly WorkspacePackage[],
  targets: readonly Target[],
): Map<string, Example[]> {
  const byPlace = new Map<string, string[]>()
  for (const { id, source, member, names } of targets) {
    // Several members can share one line.
    const key = place(source.file, source.line, member ? names[0] : '')
    byPlace.set(key, [...(byPlace.get(key) ?? []), id])
  }
  const named = (member: boolean) =>
    new Set(targets.filter((item) => !!item.member === member).flatMap((item) => item.names))
  const names = named(false)
  const members = named(true)
  const usage = new Map<string, Candidate[]>()
  for (const { directory } of packages) {
    const config = join(directory, 'tsconfig.json')
    if (!existsSync(config)) continue
    const wanted = folders.map((name) => resolve(directory, name) + '/')
    const snapshot = api.updateSnapshot({ openProjects: [config] })
    try {
      const project = snapshot.getProject(config)
      if (!project) continue
      const files = project.rootFiles
        .map((file) => resolve(file))
        .filter((file) => !file.endsWith('.d.ts') && wanted.some((folder) => file.startsWith(folder)))
        .sort(compare)
      // Symbol numbers belong to one snapshot. Thousands of calls share few.
      const resolved = new Map<number, string[]>()
      for (const path of files) {
        const file = project.program.getSourceFile(path)
        if (file) scan(file, portable(relative(root, path)), project.checker, resolved)
      }
    } finally {
      snapshot.dispose()
    }
  }

  function identify(symbol: Symbol, checker: Checker) {
    const member = originalSymbol(checker, symbol)
    const property = (member.valueDeclaration ?? member.declarations[0])?.resolve()
    if (!property) return []
    const original = assignedSymbol(checker, property) ?? member
    const node =
      original === member ? property : (original.valueDeclaration ?? original.declarations[0])?.resolve()
    if (!node) return []
    const file = node.getSourceFile()
    const path = portable(relative(root, file.fileName))
    const line = lineOf(file, node.getStart(file))
    return ['', original.name].flatMap((name) => byPlace.get(place(path, line, name)) ?? [])
  }
  function scan(file: SourceFile, path: string, checker: Checker, resolved: Map<number, string[]>) {
    const calls: { call: Node; callee: Node }[] = []
    // A public function reaches a file through an import. Skipping locals such
    // as `list.map` avoids type checking most of every test.
    const imported = new Map<string, string>()
    visit(file, (node) => {
      if (
        [SyntaxKind.ImportSpecifier, SyntaxKind.NamespaceImport, SyntaxKind.ImportClause].includes(
          node.kind,
        )
      )
        imported.set(fields(node).name?.text, (fields(node).propertyName ?? fields(node).name)?.text)
      if (node.kind !== SyntaxKind.CallExpression && node.kind !== SyntaxKind.NewExpression) return
      const target = fields(node).expression as Node
      const callee =
        target.kind === SyntaxKind.PropertyAccessExpression ? (fields(target).name as Node) : target
      let owner = target
      while (owner.kind === SyntaxKind.PropertyAccessExpression) owner = fields(owner).expression
      if (callee.kind !== SyntaxKind.Identifier) return
      const name = fields(callee).text as string
      const direct = owner.kind === SyntaxKind.Identifier && imported.has(fields(owner).text)
      if (
        direct
          ? names.has(callee === owner ? imported.get(name)! : name) ||
            (callee !== owner && members.has(name))
          : callee !== target && members.has(name) && !COMMON.has(name)
      )
        calls.push({ call: node, callee })
    })
    if (!calls.length) return
    const symbols = checker.getSymbolAtLocation(calls.map(({ callee }) => callee))
    symbols.forEach((symbol, index) => {
      if (!symbol) return
      if (!resolved.has(symbol.id)) resolved.set(symbol.id, identify(symbol, checker))
      const ids = resolved.get(symbol.id)!
      if (!ids.length) return
      const { call } = calls[index]
      const shown = surrounding(call)
      if (!shown) return
      const candidate = { ...shown, file: path, line: lineOf(file, call.getStart(file)) }
      for (const id of ids) usage.set(id, [...(usage.get(id) ?? []), candidate])
    })
  }
  return new Map([...usage].map(([id, candidates]) => [id, choose(candidates)]))
}
/** Arrays, maps and promises answer to these names almost every time. Asking
 * the compiler about each call would cost more than the examples are worth. */
const COMMON = new Set(
  [Array.prototype, String.prototype, Map.prototype, Set.prototype, Promise.prototype].flatMap((type) =>
    Object.getOwnPropertyNames(type),
  ),
)
const place = (file: string, line: number, name: string) => `${file}:${line}:${name}`
export const lastName = (id: string) => id.slice(Math.max(id.lastIndexOf('#'), id.lastIndexOf('.')) + 1)

/** Show the call inside the composition that uses it, while it stays short. */
function surrounding(call: Node): { code: string; nested: number } | undefined {
  let code = compact(call.getText())
  if (code.length > LIMIT) return
  let nested = 0
  for (let node = call.parent; node && nested < AROUND; node = node.parent) {
    if (node.kind === SyntaxKind.CallExpression) {
      const wider = compact(node.getText())
      if (wider.length > LIMIT || /=>|function\b/.test(wider)) break
      code = wider
      nested++
    } else if (
      ![
        SyntaxKind.ArrayLiteralExpression,
        SyntaxKind.ObjectLiteralExpression,
        SyntaxKind.PropertyAssignment,
      ].includes(node.kind)
    )
      break
  }
  return { code, nested }
}

/** Prefer calls shown inside another function, then richer code, from
 * different files when possible. Ties fall back to the location. */
function choose(candidates: readonly Candidate[]): Example[] {
  const ordered = candidates.toSorted(
    (a, b) =>
      b.nested - a.nested || b.code.length - a.code.length || compare(a.file, b.file) || a.line - b.line,
  )
  const chosen: Candidate[] = []
  for (const distinct of [true, false])
    for (const item of ordered) {
      if (chosen.length === PER_FUNCTION) break
      if (chosen.some((other) => other.code === item.code)) continue
      if (distinct && chosen.some((other) => other.file === item.file)) continue
      if (!chosen.includes(item)) chosen.push(item)
    }
  return chosen.map(({ code, file, line }) => ({ code, file, line }))
}
