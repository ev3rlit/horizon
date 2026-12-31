import { dirname, relative, resolve } from 'node:path'
import type {
  ConstantEntry,
  FunctionEntry,
  IndexDiagnostic,
  MemberEntry,
  ModuleEntry,
  SignatureEntry,
  TypeEntry,
} from './schema.js'
import {
  assignedSymbol,
  compact,
  fields,
  lineOf,
  originalSymbol,
  SignatureKind,
  SymbolFlags,
  SyntaxKind,
  TypeFlags,
  visit,
  type Checker,
  type Fields,
  type Node,
  type Program,
  type Signature,
  type SourceFile,
  type Symbol,
  type Type,
} from './typescript.js'
import { mentions } from './query.js'
import { portable, type WorkspacePackage } from './workspace.js'

const TYPE_LIMIT = 4000
/** A longer type is abbreviated by the compiler, which keeps it readable. */
const SPELL_LIMIT = 1500
/** Enough to recognize a value. A schema object can spell out pages. */
const CONSTANT_LIMIT = 300
const DEPTH = 2
/** Calls to follow through objects that have no named type. */
const CALLS = 3

export type Extraction = {
  modules: ModuleEntry[]
  functions: Omit<FunctionEntry, 'examples'>[]
  types: TypeEntry[]
  constants: ConstantEntry[]
  diagnostics: IndexDiagnostic[]
}
type Route = { module: string; name: string; source: string; size: number; value?: boolean }
type Found = { symbol: Symbol; name: string; routes: Route[] }
export type NamespaceRoutes = Map<string, { owner: string; path: string; aliases: string[] }>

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
  /** Types an earlier package already recorded. */
  known: ReadonlyMap<string, TypeEntry> = new Map(),
  namespaces: NamespaceRoutes = new Map(),
): Extraction {
  const diagnostics: IndexDiagnostic[] = []
  const found = new Map<number, Found>()
  const types = new Map<string, TypeEntry>()
  const constants = new Map<number, Found>()
  /** Public paths of a type. A type without any can still be reached. */
  const typeRoutes = new Map<number, Route[]>()
  /** An unnamed object is known by the exported alias of the same type. */
  const aliased = new Map<number, Symbol>()
  const exportedTypes = new Map<number, Symbol>()
  /** A chained call may return the same unnamed object again. */
  const shapes = new Map<number, string>()
  const pending: (() => void)[] = []
  const modules: ModuleEntry[] = []
  const local = (path: string) => portable(relative(root, path))
  // Inferred types may spell local cross-module references with the checkout path.
  const portableType = (raw: string) =>
    compact(raw).replaceAll('import("' + portable(root) + '/', 'import("')

  /** Several entries re-export the same symbol. Ask the compiler only once. */
  function once<T>(read: (symbol: Symbol) => T) {
    const known = new Map<number, T>()
    return (symbol: Symbol) => {
      if (!known.has(symbol.id)) known.set(symbol.id, read(symbol))
      return known.get(symbol.id) as T
    }
  }
  const declarationsOf = once((symbol: Symbol) =>
    symbol.declarations.flatMap((handle) => {
      if (handle.path.includes('/node_modules/') || handle.path.endsWith('.d.ts')) return []
      const node = handle.resolve()
      const file = node?.getSourceFile()
      if (!node || !file) return []
      const path = local(file.fileName)
      return path.startsWith('..') ? [] : [{ node, file, path }]
    }),
  )
  const signaturesOf = (symbol: Symbol, kind: SignatureKind) => {
    const type = checker.getTypeOfSymbol(symbol)
    return type ? checker.getSignaturesOfType(type, kind) : []
  }

  /** `export type { Bed }` publishes a class that nobody can construct. */
  function typeOnly(symbol: Symbol) {
    for (let next: Symbol | undefined = symbol; next && next.flags & SymbolFlags.Alias;) {
      const node = next.declarations[0]?.resolve()
      // The mark is on the name itself, or on the statement around its list.
      if (node && (fields(node).isTypeOnly || fields(node.parent?.parent)?.isTypeOnly)) return true
      const target = checker.getImmediateAliasedSymbol(next)
      if (!target || target.id === next.id) return false
      next = target
    }
    return false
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
        return target.flags & SymbolFlags.Value && !typeOnly(member) ? [[member.name, target]] : []
      })
    const type = checker.getTypeOfSymbol(symbol)
    if (!type || type.isIntrinsicType() || type.isUnionType() || checker.isArrayLikeType(type)) return []
    return checker.getPropertiesOfType(type).flatMap((member): [string, Symbol][] => {
      const [declared] = declarationsOf(member)
      if (!declared || hidden(declared.node) || !/^[A-Za-z_$][\w$]*$/.test(member.name)) return []
      return [[member.name, memberTarget(member, declared.node)]]
    })
  })
  function collect(
    symbol: Symbol,
    route: Omit<Route, 'name'>,
    name: string,
    depth: number,
    of?: Symbol,
  ) {
    // Symbol ids belong to one compiler snapshot. Across projects, a module
    // namespace still denotes the same source file, even under another name.
    if (!of && symbol.flags & SymbolFlags.Module) {
      const [own] = declarationsOf(symbol)
      if (own?.node.kind === SyntaxKind.SourceFile) {
        const path = `${route.module}#${name}`
        const prior = namespaces.get(own.path)
        if (!prior) namespaces.set(own.path, { owner: pack.name, path, aliases: [] })
        else if (prior.owner !== pack.name) {
          prior.aliases.push(path)
          return
        }
      }
    }
    const callable = kindOf(symbol)
    // Fields of an object are part of its type. A class's own values are not.
    if (callable || !of || (of.flags & SymbolFlags.Class && name !== of.name + '.prototype')) {
      const table = callable ? found : constants
      const entry = table.get(symbol.id) ?? { symbol, name, routes: [] }
      entry.routes.push({ ...route, name })
      if (declarationsOf(symbol).length) table.set(symbol.id, entry)
    }
    if (depth < DEPTH)
      for (const [member, target] of membersOf(symbol))
        collect(target, route, `${name}.${member}`, depth + 1, symbol)
  }
  /** `{ where }` and `{ where: filter }` expose an existing function. */
  function memberTarget(member: Symbol, node: Node) {
    const target = assignedSymbol(checker, node)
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
      const value = !typeOnly(symbol) && original.flags & SymbolFlags.Value
      names[value ? 'value' : 'type'].push(symbol.name)
      if (value) collect(original, route, symbol.name, 0)
      if (original.flags & NAMED && declarationsOf(original).length) {
        const routes = typeRoutes.get(original.id) ?? []
        if (!routes.length && original.flags & SymbolFlags.TypeAlias) {
          const type = checker.getDeclaredTypeOfSymbol(original)
          if (unnamed(type) && !aliased.has(type.id)) aliased.set(type.id, original)
        }
        routes.push({ ...route, name: symbol.name, value: !!value })
        typeRoutes.set(original.id, routes)
        exportedTypes.set(original.id, original)
      }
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

  // The engine names the state that a renderer package returns unnamed.
  for (const { id, kind, name, members } of known.values()) {
    if (kind !== 'type' || !members.some(({ signatures }) => signatures)) continue
    const file = program.getSourceFile(resolve(root, id.slice(0, id.indexOf('#'))))
    const module = file && checker.getSymbolAtLocation(file)
    const symbol = module && checker.getExportsOfModule(module).find((item) => item.name === name)
    if (!symbol || !(symbol.flags & SymbolFlags.TypeAlias)) continue
    const type = checker.getDeclaredTypeOfSymbol(symbol)
    if (unnamed(type)) aliased.set(type.id, symbol)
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
      describe(
        signature,
        main.name,
        constructed,
        parameters,
        mentioned,
        `${own.path}#${main.name}()`,
        () => ordered.map((route) => `${route.module}#${route.name}()`),
      ),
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
    /** Where the unnamed object it returns is recorded. */
    shape: string,
    paths: () => string[],
  ): SignatureEntry {
    const node = signature.declaration?.resolve()
    const source = node && fields(node).parameters ? fields(node) : undefined
    // An instantiated signature keeps its parameters, but not the types they
    // were declared with.
    const declared = signature.getTarget() ? undefined : source
    const symbols = signature.getParameters()

    function expandRest(type: Type): SignatureEntry['parameters'] | undefined {
      if (!type.isTypeReference()) return
      const target = type.getTarget()
      if (!target.isTupleType()) return
      const items = checker.getTypeArguments(type)
      if (target.fixedLength !== items.length) return
      if (!items.length) return []
      // Ask the compiler for labels and optionality after mapping, including
      // generated names for unlabelled elements. Skip any leading parameters.
      const expanded = checker.signatureToSignatureDeclaration(signature, SyntaxKind.FunctionType)
      if (!expanded) return
      const tail: Fields[] = fields(expanded).parameters.slice(-items.length)
      if (tail.length !== items.length || tail.some((p) => !p.name?.text || p.dotDotDotToken)) return
      return items.map((item, i) => {
        const name = tail[i].name.text as string
        const optional = !!tail[i].questionToken
        const note = documented.get(name)
        mentionType(item, mentioned)
        return {
          name,
          type: spell(item, optional),
          ...(optional && { optional: true as const }),
          ...(note && { description: note }),
        }
      })
    }

    const parameters = symbols.flatMap((symbol, index): SignatureEntry['parameters'] => {
      const written: Fields | undefined = source?.parameters?.filter(
        (item: Fields) => item.name?.text !== 'this',
      )[index]
      const typed = declared && (written?.type as Node | undefined)
      if (typed) mention(typed, mentioned)
      const rest = written
        ? !!written.dotDotDotToken
        : signature.hasRestParameter && index === symbols.length - 1
      const label = written ? compact(written.name.getText()) : symbol.name
      // getParameterType returns the single argument accepted at this position.
      // For an instantiated rest the symbol holds the entire array or tuple.
      const restType = !typed && rest ? checker.getTypeOfSymbol(symbol) : undefined
      const expanded = restType && expandRest(restType)
      if (expanded) return expanded
      const actual = typed ? undefined : (restType ?? checker.getParameterType(signature, index)!)
      if (actual) mentionType(actual, mentioned)
      const initial = written?.initializer && compact(written.initializer.getText())
      const optional = !!(written?.questionToken || written?.initializer)
      const type = actual ? spell(actual, optional) : compact(typed!.getText())
      const note = documented.get(label)
      return [
        {
          name: label,
          type,
          ...(optional && { optional: true as const }),
          ...(rest && { rest: true as const }),
          ...(initial && { default: initial }),
          ...(note && { description: note }),
        },
      ]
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
          ? spell(result)
          : 'unknown'
    if (inferred && result) mentionType(result, mentioned, node ? { shape, paths, node } : undefined)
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
      if (symbol) note(originalSymbol(checker, symbol), mentioned)
    })
  }
  function note(symbol: Symbol, mentioned: Set<string>) {
    if (!(symbol.flags & NAMED)) return false
    const own = typeDeclaration(symbol)
    if (!own) return false
    const id = `${own.path}#${symbol.name}`
    mentioned.add(id)
    // An earlier package may have reached this declaration through a signature.
    // Revisit direct exports so their members also acquire the new public paths.
    if (!types.has(id) && (!known.has(id) || typeRoutes.has(symbol.id))) {
      // Reserve the key and describe it later: types refer to each other in
      // circles and in chains too long to follow by recursion.
      const entry = { id } as TypeEntry
      types.set(id, entry)
      pending.push(() => Object.assign(entry, describeType(id, symbol, own)))
    }
    return true
  }
  /** The same, for a type the author never wrote down. */
  function mentionType(
    type: Type,
    mentioned: Set<string>,
    /** The declaration that returns this type, when nobody named it. */
    returned?: { shape: string; paths: () => string[]; node: Node },
    seen = new Set<number>(),
  ) {
    if (seen.has(type.id)) return
    seen.add(type.id)
    const alias = type.getAliasSymbol()
    if (alias && note(alias, mentioned)) {
      for (const item of type.getAliasTypeArguments()) mentionType(item, mentioned, undefined, seen)
      return
    }
    if (type.isUnionType() || type.isIntersectionType()) {
      for (const part of type.getTypes()) mentionType(part, mentioned, returned, seen)
      return
    }
    if (!type.isObjectType()) return
    const same = aliased.get(type.id)
    if (same) return void note(same, mentioned)
    const symbol = type.getSymbol()
    if (symbol) note(symbol, mentioned)
    // A library's own generics, such as a schema's, spell out their contents.
    if (
      symbol?.declarations.some(({ path }) =>
        /\/node_modules\/(?!typescript\/|@typescript\/)/.test(path),
      )
    )
      return
    if (type.isTypeReference())
      for (const item of checker.getTypeArguments(type)) mentionType(item, mentioned, returned, seen)
    if (!returned || !unnamed(type)) return
    const { shape, paths, node } = returned
    const recorded = shapes.get(type.id) ?? (types.has(shape) ? shape : undefined)
    if (recorded) return void mentioned.add(recorded)
    if (shape.split('()').length > CALLS + 1) return
    // `Object.freeze({ draw })` is declared by the library, not by the project.
    const file = node.getSourceFile()
    const path = local(file.fileName)
    if (path.startsWith('..') || path.includes('node_modules/')) return
    const entry = { id: shape } as TypeEntry
    types.set(shape, entry)
    shapes.set(type.id, shape)
    const within = new Set<string>()
    const members = membersOfType(type, shape, paths, within)
    if (!members.some((member) => member.signatures)) {
      types.delete(shape)
      shapes.delete(type.id)
      return
    }
    mentioned.add(shape)
    Object.assign(entry, {
      name: shape.slice(shape.indexOf('#') + 1),
      kind: 'object',
      paths: paths(),
      ...clipped(spell(type), TYPE_LIMIT),
      members,
      types: [...within].sort(compare),
      source: { file: path, line: lineOf(file, node.getStart(file)) },
    } satisfies Omit<TypeEntry, 'id'>)
  }
  /** The mark on an optional name already says that it may be undefined. */
  function spell(type: Type, optional = false) {
    const same = aliased.get(type.id)
    if (same) return same.name
    const whole = checker.typeToString(type, undefined, NO_TRUNCATION)
    const text = portableType(whole.length > SPELL_LIMIT ? checker.typeToString(type) : whole)
    return optional ? text.replace(/ \| undefined$/, '') : text
  }

  /** A name can be a value and a type at once. Only the type is meant here. */
  function typeDeclaration(symbol: Symbol) {
    return declarationsOf(symbol).find(({ node }) => node.kind in KINDS)
  }
  function describeType(
    id: string,
    symbol: Symbol,
    { node, file, path }: { node: Node; file: SourceFile; path: string },
  ): Omit<TypeEntry, 'id'> {
    const kind = KINDS[node.kind]!
    const routes = canonical(typeRoutes.get(symbol.id) ?? [], path)
    const previous = known.get(id)
    const paths = [
      ...new Set([
        ...(previous?.paths ?? []),
        ...routes.map((route) => `${route.module}#${route.name}`),
      ]),
    ]
    const mentioned = new Set<string>()
    const { typeParameters = [], heritageClauses = [], type: target } = fields(node)
    for (const part of [...typeParameters, ...heritageClauses]) mention(part, mentioned)
    if (target) mention(target, mentioned)
    const text =
      kind === 'class'
        ? compact(
            `class ${symbol.name}` +
              (typeParameters.length
                ? `<${typeParameters.map((item: Node) => item.getText()).join(', ')}>`
                : '') +
              heritageClauses.map((item: Node) => ' ' + item.getText()).join(''),
          )
        : compact(node.getText())
            .replace(/^export /, '')
            .replace(/^declare /, '')
    const type = checker.getDeclaredTypeOfSymbol(symbol)
    // `z.infer<typeof step>` names a value the reader cannot see.
    const opaque = target && /\btypeof\b/.test(text) && !typeParameters.length
    const expanded =
      opaque && portableType(checker.typeToString(type, undefined, IN_ALIAS | NO_TRUNCATION))
    // `type Hero = Actor` has nothing of its own to list.
    const renamed =
      target?.kind === SyntaxKind.TypeReference && !fields(target).typeArguments && mentioned.size > 0
    const { description, deprecated } = documentation(symbol)
    return {
      name: symbol.name,
      kind,
      paths,
      ...(kind === 'class' &&
        (previous?.value || routes.some((route) => route.value)) && { value: true as const }),
      ...clipped(expanded ? `type ${symbol.name} = ${expanded}` : text, TYPE_LIMIT),
      ...(description && { summary: description }),
      ...(deprecated !== undefined && { deprecated }),
      members:
        renamed || kind === 'enum'
          ? []
          : membersOfType(type, id, () => (paths.length ? paths : [id]), mentioned),
      types: [...mentioned].filter((other) => other !== id).sort(compare),
      source: { file: path, line: lineOf(file, node.getStart(file)) },
    }
  }

  /** What a reader can use on a value of this type, however it was composed:
   * `Partial<Omit<Data, 'id'>>` lists the names that remain. */
  function membersOfType(type: Type, owner: string, paths: () => string[], mentioned: Set<string>) {
    if (
      type.isIntrinsicType() ||
      type.isLiteralType() ||
      checker.isArrayType(type) ||
      type.isTupleType()
    )
      return []
    const symbols = checker.getPropertiesOfType(type).filter((member) => {
      const own = declarationsOf(member)
      return (
        IDENTIFIER.test(member.name) &&
        !member.name.startsWith('__') &&
        // `string | Duration` shares toString with a built-in type.
        own.length === member.declarations.length &&
        !own.some(
          ({ node }) => hidden(node) || (node.kind === SyntaxKind.Parameter && !isProperty(node)),
        )
      )
    })
    if (!symbols.length) return []
    const values = checker.getTypeOfSymbol(symbols)
    return symbols.flatMap((member, index): MemberEntry[] => {
      const value = values[index]
      const [own] = declarationsOf(member)
      if (!value || !own) return []
      const { name } = member
      const refs = new Set<string>()
      const optional = !!(member.flags & SymbolFlags.Optional)
      const present = optional && value.isUnionType() ? value.getTypes().filter(defined) : [value]
      const calls =
        present.length === 1 ? checker.getSignaturesOfType(present[0], SignatureKind.Call) : []
      // `{ push }` is described where the function itself is written.
      const target = memberTarget(member, own.node)
      const [described] = declarationsOf(target)
      const commented = described.file.text
        .slice(described.node.pos, described.node.getStart(described.file))
        .includes('/**')
      const { description, parameters, returns, deprecated } = commented
        ? documentation(target)
        : { parameters: new Map<string, string>() }
      const signatures = calls.map((signature) =>
        describe(signature, name, false, parameters, refs, `${owner}.${name}()`, () =>
          paths().map((path) => `${path}.${name}()`),
        ),
      )
      const declared = fields(own.node).type as Node | undefined
      // A mapped or instantiated member no longer matches its written type.
      const written = !signatures.length && !member.checkFlags && declared
      if (written) mention(written, refs)
      else if (!signatures.length) mentionType(value, refs)
      const text = written ? compact(written.getText()) : spell(value, optional)
      // `Amount | undefined` keeps the name in its text but not in its type.
      if (declared && !written && !signatures.length) {
        const named = new Set<string>()
        mention(declared, named)
        for (const id of named) if (mentions(text, id.slice(id.indexOf('#') + 1))) refs.add(id)
      }
      for (const ref of refs) mentioned.add(ref)
      const readonly =
        !signatures.length &&
        (member.checkFlags & READONLY ||
          (member.flags & SymbolFlags.GetAccessor && !(member.flags & SymbolFlags.SetAccessor)) ||
          fields(own.node).modifiers?.some((item: Node) => item.kind === SyntaxKind.ReadonlyKeyword))
      return [
        {
          name,
          ...(signatures.length ? { signatures } : { type: clipped(text, TYPE_LIMIT).text }),
          ...(optional && { optional: true as const }),
          ...(readonly && { readonly: true as const }),
          ...(description && { summary: description }),
          ...(returns && { returns }),
          ...(deprecated !== undefined && { deprecated }),
          types: [...refs].sort(compare),
          examples: [],
          source: { file: own.path, line: lineOf(own.file, own.node.getStart(own.file)) },
        },
      ]
    })
  }

  // Reaching a type records everything it refers to, exported or not.
  for (const symbol of exportedTypes.values()) note(symbol, new Set())
  const values = [...constants.values()].map(({ symbol, routes }): ConstantEntry => {
    const [own] = declarationsOf(symbol)
    const [main, ...others] = canonical(routes, own.path)
    const id = `${main.module}#${main.name}`
    const { description, deprecated } = documentation(symbol)
    const mentioned = new Set<string>()
    const written = fields(own.node).type as Node | undefined
    const type = symbol.flags & SymbolFlags.Module ? undefined : checker.getTypeOfSymbol(symbol)
    if (written) mention(written, mentioned)
    else if (type) mentionType(type, mentioned)
    const text = written ? compact(written.getText()) : type ? spell(type) : 'namespace'
    return {
      id,
      name: main.name,
      module: main.module,
      type: clipped(text, CONSTANT_LIMIT).text,
      ...(description && { summary: description }),
      ...(deprecated !== undefined && { deprecated }),
      aliases: [...new Set(others.map((route) => `${route.module}#${route.name}`))].filter(
        (alias) => alias !== id,
      ),
      types: [...mentioned].sort(compare),
      source: { file: own.path, line: lineOf(own.file, own.node.getStart(own.file)) },
    }
  })
  for (let next = pending.pop(); next; next = pending.pop()) next()
  return { modules, functions, types: [...types.values()], constants: values, diagnostics }
}

/** `@module` marks a comment about the file, not about its first statement. */
function moduleSummary(text: string) {
  const comment = /^\s*\/\*\*([\s\S]*?)\*\//.exec(text)?.[1].replace(/^\s*\* ?/gm, '')
  if (!comment) return undefined
  const leading = /^\s*@module\b([\s\S]*)/.exec(comment)
  if (leading) return prose(leading[1].split(/^\s*@/m)[0]) || undefined
  // A standalone trailing tag is also common in single-line entry comments.
  const tagged = comment.replace(/[ \t]+@module\s*$/, '\n@module')
  return /^\s*@module\b/m.test(tagged) ? prose(tagged.split(/^\s*@/m)[0]) : undefined
}
const prose = (text: string) => text.replace(/\s+/g, ' ').trim()
const hidden = (node: Node) =>
  !!fields(node).modifiers?.some((item: Node) =>
    [SyntaxKind.PrivateKeyword, SyntaxKind.ProtectedKeyword].includes(item.kind),
  ) || fields(node).name?.kind === SyntaxKind.PrivateIdentifier

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/
const NAMED = SymbolFlags.Class | SymbolFlags.Interface | SymbolFlags.TypeAlias | SymbolFlags.Enum
const KINDS: Partial<Record<number, Exclude<TypeEntry['kind'], 'object'>>> = {
  [SyntaxKind.ClassDeclaration]: 'class',
  [SyntaxKind.InterfaceDeclaration]: 'interface',
  [SyntaxKind.TypeAliasDeclaration]: 'type',
  [SyntaxKind.EnumDeclaration]: 'enum',
}
/** NodeBuilderFlags.NoTruncation and InTypeAlias, and CheckFlags.Readonly. The
 * compiler API accepts and returns them but does not export them. */
const NO_TRUNCATION = 1
/** Spell out the alias itself instead of answering with its name. */
const IN_ALIAS = 1 << 23
const READONLY = 8
const clipped = (text: string, limit: number) =>
  text.length > limit ? { text: text.slice(0, limit) + '…', truncated: true as const } : { text }
const unnamed = (type: Type) => type.isObjectType() && !!type.getSymbol()?.name.startsWith('__')
const defined = (type: Type) => !(type.flags & TypeFlags.Undefined)
/** `constructor(readonly width: number)` declares a field. */
const isProperty = (node: Node) => !!fields(node).modifiers?.length
