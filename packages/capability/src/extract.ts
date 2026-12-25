import { dirname, relative } from 'node:path'
import type { FunctionEntry, IndexDiagnostic, ModuleEntry, SignatureEntry, TypeEntry } from './schema.js'
import {
  compact,
  fields,
  lineOf,
  originalSymbol,
  SignatureKind,
  SymbolFlags,
  SyntaxKind,
  visit,
  type Checker,
  type Fields,
  type Node,
  type Program,
  type Signature,
  type Symbol,
} from './typescript.js'
import { portable, type WorkspacePackage } from './workspace.js'

const TYPE_LIMIT = 600
const DEPTH = 2

export type Extraction = {
  modules: ModuleEntry[]
  functions: Omit<FunctionEntry, 'examples'>[]
  types: TypeEntry[]
  diagnostics: IndexDiagnostic[]
}
type Route = { module: string; name: string; source: string; size: number }
type Found = { symbol: Symbol; name: string; routes: Route[] }

/** Exactly one path is the id; the rest are aliases. Prefer the module whose
 * folder holds the declaration, because that is where the concept lives. */
function canonical(routes: Route[], file: string) {
  const depth = ({ source }: Route) => {
    if (source === file) return Infinity
    const folder = dirname(source) + '/'
    return file.startsWith(folder) ? folder.split('/').length : 0
  }
  return routes.toSorted(
    (a, b) =>
      depth(b) - depth(a) ||
      a.size - b.size ||
      a.name.length - b.name.length ||
      compare(a.module, b.module) ||
      compare(a.name, b.name),
  )
}
/** Not localeCompare: the order must not depend on the machine's language. */
export const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export function extractPackage(
  root: string,
  pack: WorkspacePackage,
  program: Program,
  checker: Checker,
): Extraction {
  const diagnostics: IndexDiagnostic[] = []
  const found = new Map<number, Found>()
  const types = new Map<string, TypeEntry>()
  const modules: ModuleEntry[] = []
  const local = (path: string) => portable(relative(root, path))

  const declarationsOf = (symbol: Symbol) =>
    symbol.declarations.flatMap((handle) => {
      if (handle.path.includes('/node_modules/') || handle.path.endsWith('.d.ts')) return []
      const node = handle.resolve()
      const file = node?.getSourceFile()
      if (!node || !file) return []
      const path = local(file.fileName)
      return path.startsWith('..') ? [] : [{ node, file, path }]
    })
  /** Several entries re-export the same symbol. Ask the compiler only once. */
  function once<T>(read: (symbol: Symbol) => T) {
    const known = new Map<number, T>()
    return (symbol: Symbol) => {
      if (!known.has(symbol.id)) known.set(symbol.id, read(symbol))
      return known.get(symbol.id) as T
    }
  }
  const signaturesOf = (symbol: Symbol, kind: SignatureKind) => {
    const type = checker.getTypeOfSymbol(symbol)
    return type ? checker.getSignaturesOfType(type, kind) : []
  }

  /** Class and interface members are public too when their type is exported. */
  const memberNames = once((symbol: Symbol): string[] => {
    if (!(symbol.flags & (SymbolFlags.Class | SymbolFlags.Interface | SymbolFlags.TypeAlias))) return []
    const type = checker.getDeclaredTypeOfSymbol(symbol)
    if (type.isIntrinsicType() || checker.isArrayType(type) || type.isTupleType()) return []
    return checker.getPropertiesOfType(type).flatMap((member) => {
      if (member.name.startsWith('__') || !member.declarations.length) return []
      const own = declarationsOf(member)
      // `string | Duration` shares toString with a built-in type.
      if (own.length < member.declarations.length || hidden(own[0].node)) return []
      const value = checker.getTypeOfSymbol(member)
      const callable =
        member.flags & SymbolFlags.Method ||
        (value &&
          (value.isUnionType() ? value.getTypes() : [value]).some(
            (part) => checker.getSignaturesOfType(part, SignatureKind.Call).length,
          ))
      return callable ? [member.name] : []
    })
  })

  const kindOf = once((symbol: Symbol) => {
    if (!declarationsOf(symbol).length) return undefined
    if (symbol.flags & SymbolFlags.Class)
      return signaturesOf(symbol, SignatureKind.Construct).length ? 'class' : undefined
    return signaturesOf(symbol, SignatureKind.Call).length ? 'function' : undefined
  })
  /** Only a value's own members are reachable through its name. */
  const membersOf = once((symbol: Symbol): [string, Symbol][] => {
    if (!declarationsOf(symbol).length) return []
    if (symbol.flags & SymbolFlags.Module)
      return checker.getExportsOfModule(symbol).flatMap((member): [string, Symbol][] => {
        const target = originalSymbol(checker, member)
        return target.flags & SymbolFlags.Value ? [[member.name, target]] : []
      })
    const type = checker.getTypeOfSymbol(symbol)
    if (!type || type.isIntrinsicType() || type.isUnionType() || checker.isArrayLikeType(type)) return []
    return checker.getPropertiesOfType(type).flatMap((member): [string, Symbol][] => {
      const [declared] = declarationsOf(member)
      if (!declared || hidden(declared.node) || !/^[A-Za-z_$][\w$]*$/.test(member.name)) return []
      return [[member.name, memberTarget(member, declared.node)]]
    })
  })
  function collect(symbol: Symbol, route: Omit<Route, 'name'>, name: string, depth: number) {
    if (kindOf(symbol)) {
      const entry = found.get(symbol.id) ?? { symbol, name, routes: [] }
      entry.routes.push({ ...route, name })
      found.set(symbol.id, entry)
    }
    if (depth < DEPTH)
      for (const [member, target] of membersOf(symbol))
        collect(target, route, `${name}.${member}`, depth + 1)
  }
  /** `{ where }` and `{ where: filter }` expose an existing function. */
  function memberTarget(member: Symbol, node: Node) {
    const shorthand =
      node.kind === SyntaxKind.ShorthandPropertyAssignment
        ? checker.getShorthandAssignmentValueSymbol(node)
        : undefined
    const initializer = fields(node).initializer as Node | undefined
    const value =
      shorthand ??
      (node.kind === SyntaxKind.PropertyAssignment && initializer?.kind === SyntaxKind.Identifier
        ? checker.getSymbolAtLocation(initializer)
        : undefined)
    const target = value && originalSymbol(checker, value)
    return target && !checker.isUnknownSymbol(target) && declarationsOf(target).length ? target : member
  }

  for (const entry of pack.entries) {
    const file = entry.source && program.getSourceFile(entry.source)
    const module = file && checker.getSymbolAtLocation(file)
    if (!entry.source || !module) {
      diagnostics.push({
        code: 'entry',
        severity: 'error',
        subject: entry.path,
        message: entry.source ? 'The public entry is not a module' : `No source produces ${entry.types}`,
      })
      continue
    }
    const exported = checker.getExportsOfModule(module)
    const route = { module: entry.path, source: local(entry.source), size: exported.length }
    const names: { value: string[]; type: string[] } = { value: [], type: [] }
    for (const symbol of exported) {
      const original = originalSymbol(checker, symbol)
      if (checker.isUnknownSymbol(original)) {
        const specifier = unresolvedFrom(symbol)
        const external = specifier && !specifier.startsWith('.')
        diagnostics.push({
          code: 'symbol',
          // A tool package may not be installed yet. That must not stop the
          // engine's own index, but the gap stays visible in the result.
          severity: external ? 'warning' : 'error',
          subject: `${entry.path}#${symbol.name}`,
          message: external
            ? `Not indexed because ${specifier} is not installed or does not export it`
            : 'The exported name does not resolve to a declaration',
        })
        continue
      }
      for (const name of memberNames(original)) names.value.push(`${symbol.name}.${name}`)
      const alias = symbol.flags & SymbolFlags.Alias ? symbol.declarations[0]?.resolve() : undefined
      const typeOnly = alias && (fields(alias).isTypeOnly || fields(alias.parent?.parent)?.isTypeOnly)
      const value = !typeOnly && original.flags & SymbolFlags.Value
      names[value ? 'value' : 'type'].push(symbol.name)
      if (value) collect(original, route, symbol.name, 0)
    }
    const summary = moduleSummary(file.text)
    modules.push({
      path: entry.path,
      package: pack.name,
      source: route.source,
      ...(summary && { summary }),
      values: names.value.sort(compare),
      types: names.type.sort(compare),
    })
  }

  /** The module named by the last import or export in an unresolved chain. */
  function unresolvedFrom(symbol: Symbol) {
    let specifier: string | undefined
    for (let next: Symbol | undefined = symbol; next && next.flags & SymbolFlags.Alias;) {
      let node = next.declarations[0]?.resolve()
      while (node && !fields(node).moduleSpecifier) node = node.parent
      specifier = node ? (fields(node).moduleSpecifier.text as string) : specifier
      const target = checker.getImmediateAliasedSymbol(next)
      if (!target || target.id === next.id || checker.isUnknownSymbol(target)) break
      next = target
    }
    return specifier
  }

  const functions = [...found.values()].flatMap(({ symbol, routes }) => {
    const [own] = declarationsOf(symbol)
    const ordered = canonical(routes, own.path)
    const [main] = ordered
    const id = `${main.module}#${main.name}`
    const constructed = !!(symbol.flags & SymbolFlags.Class)
    const signatures = signaturesOf(symbol, constructed ? SignatureKind.Construct : SignatureKind.Call)
    const { description, parameters, returns, deprecated } = documentation(symbol)
    const mentioned = new Set<string>()
    const described = signatures.map((signature) =>
      describe(signature, main.name, constructed, parameters, mentioned),
    )
    const at = symbol.valueDeclaration?.resolve() ?? own.node
    const file = at.getSourceFile()
    return {
      id,
      name: main.name,
      module: main.module,
      kind: constructed ? ('class' as const) : ('function' as const),
      signatures: described,
      ...(description && { summary: description }),
      ...(returns && { returns }),
      ...(deprecated !== undefined && { deprecated }),
      aliases: [...new Set(ordered.slice(1).map((route) => `${route.module}#${route.name}`))].filter(
        (alias) => alias !== id,
      ),
      types: [...mentioned].sort(compare),
      source: { file: local(file.fileName), line: lineOf(file, at.getStart(file)) },
    }
  })

  /** The compiler gives a file's opening comment to its first statement too. */
  function commentOf(symbol: Symbol) {
    const text = prose(checker.getDocumentationCommentOfSymbol(symbol))
    return declarationsOf(symbol).some(({ file }) => moduleSummary(file.text) === text) ? '' : text
  }
  function documentation(symbol: Symbol) {
    const tags = checker.getJsDocTagsOfSymbol(symbol)
    const parameters = new Map<string, string>()
    for (const { name, text } of tags) {
      const match = name === 'param' && /^(\S+)\s+-?\s*([\s\S]+)$/.exec(text ?? '')
      if (match) parameters.set(match[1], prose(match[2]))
    }
    const tag = (name: string) => tags.find((item) => item.name === name)
    return {
      description: commentOf(symbol),
      parameters,
      returns: prose(tag('returns')?.text ?? ''),
      deprecated: tag('deprecated') && prose(tag('deprecated')!.text ?? ''),
    }
  }

  function describe(
    signature: Signature,
    name: string,
    constructed: boolean,
    documented: Map<string, string>,
    mentioned: Set<string>,
  ): SignatureEntry {
    const node = signature.declaration?.resolve()
    // An instantiated signature no longer matches the text it was declared with.
    const declared = node && !signature.getTarget() && fields(node).parameters ? fields(node) : undefined
    const symbols = signature.getParameters()
    const parameters = symbols.map((symbol, index) => {
      const written: Fields | undefined = declared?.parameters?.filter(
        (item: Fields) => item.name?.text !== 'this',
      )[index]
      if (written?.type) mention(written.type, mentioned)
      const rest = written
        ? !!written.dotDotDotToken
        : signature.hasRestParameter && index === symbols.length - 1
      const label = written ? compact(written.name.getText()) : symbol.name
      const type = written?.type
        ? compact(written.type.getText())
        : compact(checker.typeToString(checker.getParameterType(signature, index)!))
      const initial = written?.initializer && compact(written.initializer.getText())
      const optional = !!(written?.questionToken || written?.initializer)
      const note = documented.get(label)
      return {
        name: label,
        type,
        ...(optional && { optional: true as const }),
        ...(rest && { rest: true as const }),
        ...(initial && { default: initial }),
        ...(note && { description: note }),
      }
    })
    const written = declared && !constructed ? (declared.type as Node | undefined) : undefined
    if (written) mention(written, mentioned)
    const inferred = !written && !constructed
    const result = checker.getReturnTypeOfSignature(signature)
    const returns = constructed
      ? name
      : written
        ? compact(written.getText())
        : result
          ? compact(checker.typeToString(result))
          : 'unknown'
    for (const item of declared?.typeParameters ?? []) mention(item, mentioned)
    const generics = declared?.typeParameters?.length
      ? `<${declared.typeParameters.map((item: Node) => compact(item.getText())).join(', ')}>`
      : ''
    const list = parameters.map(
      ({ name: label, type, optional, rest, default: initial }) =>
        `${rest ? '...' : ''}${label}${optional && !initial ? '?' : ''}: ${type}${initial ? ' = ' + initial : ''}`,
    )
    return {
      text: `${constructed ? 'new ' : ''}${name}${generics}(${list.join(', ')}): ${returns}`,
      parameters,
      returns,
      ...(inferred && { inferred: true as const }),
    }
  }

  /** Record the project's own types so a reader can see what `Amount` accepts. */
  function mention(node: Node, mentioned: Set<string>) {
    visit(node, (child) => {
      if (child.kind !== SyntaxKind.TypeReference) return
      const symbol = checker.getSymbolAtLocation(fields(child).typeName)
      if (!symbol) return
      const target = originalSymbol(checker, symbol)
      if (target.flags & SymbolFlags.TypeParameter) return
      const [own] = declarationsOf(target)
      if (!own) return
      const id = `${own.path}#${target.name}`
      mentioned.add(id)
      if (types.has(id)) return
      const whole =
        target.flags & SymbolFlags.Class ? `class ${target.name}` : compact(own.node.getText())
      const text = whole.replace(/^export /, '').replace(/^declare /, '')
      const summary = commentOf(target)
      types.set(id, {
        id,
        name: target.name,
        text: text.length > TYPE_LIMIT ? text.slice(0, TYPE_LIMIT) + '…' : text,
        ...(text.length > TYPE_LIMIT && { truncated: true as const }),
        ...(summary && { summary }),
        source: { file: own.path, line: lineOf(own.file, own.node.getStart(own.file)) },
      })
    })
  }
  return { modules, functions, types: [...types.values()], diagnostics }
}

/** `@module` marks a comment about the file, not about its first statement. */
function moduleSummary(text: string) {
  const comment = /^\s*\/\*\*([\s\S]*?)\*\//.exec(text)?.[1].replace(/^\s*\* ?/gm, '')
  return comment && /^\s*@module\b/m.test(comment) ? prose(comment.split(/^\s*@/m)[0]) : undefined
}
const prose = (text: string) => text.replace(/\s+/g, ' ').trim()
const hidden = (node: Node) =>
  !!fields(node).modifiers?.some((item: Node) =>
    [SyntaxKind.PrivateKeyword, SyntaxKind.ProtectedKeyword].includes(item.kind),
  ) || fields(node).name?.kind === SyntaxKind.PrivateIdentifier
