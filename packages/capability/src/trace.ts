import { relative } from 'node:path'
import { compareKeys } from './canonical.js'
import type { Surface } from './catalog.js'
import { invalid } from './diagnostics.js'
import { bare, evaluator, inputState, unknown, type Environment, type Value } from './inputs.js'
import { inputPath } from './paths.js'
import { compareAt, location } from './references.js'
import type { At, Route, Site } from './schema.js'
import {
  fields,
  lineOf,
  originalSymbol,
  SymbolFlags,
  SyntaxKind as K,
  visit,
  type Node,
  type Project,
  type SourceFile,
  type Fields,
} from './typescript.js'
import { portable } from './workspace.js'

type State = Route['state']
type Context = {
  env: Environment
  owner: string
  guards: Site['guards']
  through: number[]
  state: State
}
const functions = [
  K.FunctionDeclaration,
  K.FunctionExpression,
  K.ArrowFunction,
  K.MethodDeclaration,
  K.GetAccessor,
  K.SetAccessor,
]
const combine = (a: State, b: State): State =>
  a === 'excluded' || b === 'excluded'
    ? 'excluded'
    : a === 'unknown' || b === 'unknown'
      ? 'unknown'
      : 'candidate'

/** Follow declarations, not folders. Only declarations on the active path
 * suppress recursion. A later call with a different input gets its own route. */
export function traceEntry(
  root: string,
  project: Project,
  surface: Surface,
  paths: Map<string, string>,
  entry: Node,
  record: (site: Site) => number,
) {
  const checker = project.checker
  const localFiles = new Set(project.rootFiles)
  const checked = new Set<SourceFile>()
  const path = (file: SourceFile) => portable(relative(root, file.fileName))
  const isLocal = (node: Node) => {
    const file = node.getSourceFile()
    return (
      localFiles.has(file.fileName) &&
      path(file).startsWith('examples/') &&
      !file.fileName.endsWith('.d.ts') &&
      !file.fileName.includes('/node_modules/')
    )
  }
  const at = (node: Node, start = node.getStart(node.getSourceFile())): At => {
    const file = node.getSourceFile()
    if (!checked.has(file)) {
      inputPath(root, path(file), 'examples', path(file))
      checked.add(file)
    }
    return {
      file: path(file),
      line: lineOf(file, start),
      column: start - file.text.lastIndexOf('\n', start - 1),
    }
  }
  const lookup = new Map<Node, Node | undefined>()
  function resolve(node: Node) {
    if (lookup.has(node)) return lookup.get(node)
    const symbol =
      node.parent?.kind === K.ShorthandPropertyAssignment
        ? checker.getShorthandAssignmentValueSymbol(node.parent)
        : checker.getSymbolAtLocation(node)
    const target = symbol && originalSymbol(checker, symbol)
    const decl = target && (target.valueDeclaration ?? target.declarations[0])?.resolve()
    lookup.set(node, decl)
    return decl
  }
  const mutated = new Set<Node>()
  const inspected = new Set<SourceFile>()
  function modified(decl: Node) {
    const file = decl.getSourceFile()
    if (!inspected.has(file) && isLocal(decl)) {
      inspected.add(file)
      visit(file, (node) => {
        const n = fields(node)
        let left: Node | undefined
        if (
          n.kind === K.BinaryExpression &&
          n.operatorToken.kind >= K.FirstAssignment &&
          n.operatorToken.kind <= K.LastAssignment
        )
          left = n.left
        if (n.kind === K.DeleteExpression) left = n.expression
        if (
          [K.PostfixUnaryExpression, K.PrefixUnaryExpression].includes(n.kind) &&
          [K.PlusPlusToken, K.MinusMinusToken].includes(n.operator)
        )
          left = n.operand
        if (!left) return
        let root = bare(left)
        const property =
          root.kind === K.PropertyAccessExpression || root.kind === K.ElementAccessExpression
        while (root.kind === K.PropertyAccessExpression || root.kind === K.ElementAccessExpression)
          root = bare(root.expression)
        let value = root.kind === K.Identifier ? resolve(root) : undefined
        // A property write through an alias also invalidates its original
        // object. Reassigning the alias itself leaves that object alone.
        const seen = new Set<Node>()
        while (value && !seen.has(value)) {
          seen.add(value)
          mutated.add(value)
          if (!property || value.kind !== K.VariableDeclaration || !fields(value).initializer) break
          const initial = bare(fields(value).initializer)
          value = initial.kind === K.Identifier ? resolve(initial) : undefined
        }
      })
    }
    return mutated.has(decl)
  }
  const evaluate = evaluator(resolve, modified)
  const routes = new Map<string, Route>()
  const incomplete = new Map<string, At>()
  const note = (where: At) => incomplete.set(location(where), where)
  const active = new Set<Node>()
  const declarations = new Map<string, Set<string>>()
  function tag(source: { file: string; line: number }, id: string) {
    const key = source.file + ':' + source.line
    if (!declarations.has(key)) declarations.set(key, new Set())
    declarations.get(key)!.add(id)
  }
  for (const item of surface.functions) tag(item.source, item.id)
  for (const type of surface.types)
    if (type.paths.length)
      for (const member of type.members)
        if (member.signatures)
          tag(
            member.source,
            type.paths[0] + '.' + member.name + (type.kind === 'class' ? '@instance' : ''),
          )

  function importPath(expression: Node) {
    const tail: string[] = []
    while (expression.kind === K.PropertyAccessExpression) {
      tail.unshift(fields(expression).name.text)
      expression = fields(expression).expression
    }
    if (expression.kind !== K.Identifier) return
    const imp = checker.getSymbolAtLocation(expression)?.declarations[0]?.resolve()
    if (!imp || ![K.ImportSpecifier, K.NamespaceImport, K.ImportClause].includes(imp.kind)) return
    if (imp.kind === K.ImportSpecifier) tail.unshift((fields(imp).propertyName ?? fields(imp).name).text)
    if (imp.kind === K.ImportClause) tail.unshift('default')
    let parent = imp.parent
    while (parent && parent.kind !== K.ImportDeclaration) parent = parent.parent
    if (parent) return fields(parent).moduleSpecifier.text + '#' + tail.join('.')
  }
  function targetOf(expression: Fields, decl?: Node): Site['target'] | undefined {
    if (!decl) return
    const file = decl.getSourceFile()
    if (
      isLocal(decl) &&
      !functions.includes(decl.kind) &&
      decl.kind !== K.ClassDeclaration &&
      !functions.includes(fields(decl).initializer?.kind)
    )
      return
    if (isLocal(decl)) return { kind: 'local', id: ownerOf(decl), declaration: at(decl) }
    if (file.fileName.includes('/node_modules/') || file.fileName.endsWith('.d.ts')) return
    const line = lineOf(file, decl.getStart(file))
    const candidates = declarations.get(path(file) + ':' + line)
    if (!candidates) return
    const via = importPath(expression)
    const id = via && paths.get(via)
    if (id && candidates.has(id)) return { kind: 'api', id, via }
    const member = fields(decl).name?.text
    const matched = [...candidates].filter((candidate) =>
      [...(aliases.get(candidate) ?? [])].some(
        (p) =>
          p
            .replace(/@instance$/, '')
            .split(/[.#]/)
            .at(-1) === member,
      ),
    )
    if (matched.length === 1) return { kind: 'api', id: matched[0], via: matched[0] }
  }
  const aliases = new Map<string, string[]>()
  for (const [via, id] of paths) {
    if (!aliases.has(id)) aliases.set(id, [])
    aliases.get(id)!.push(via)
  }

  function ownerOf(decl: Node) {
    const where = at(decl)
    const nested: string[] = []
    for (let n = decl.parent; n && n.kind !== K.SourceFile; n = n.parent)
      if (functions.includes(n.kind)) nested.unshift(fields(n).name?.text ?? 'callback')
    const scope = nested.length ? nested.join('.') + '.' : ''
    const suffix = scope ? ':' + where.line + ':' + where.column : ''
    return where.file + '#' + scope + (fields(decl).name?.text ?? 'default') + suffix
  }
  const step = (context: Context, condition: Node, yes: boolean, nullish = false): Context => {
    const value = evaluate(condition, context.env)
    const truth = nullish ? value != null : !!value
    const state = value === unknown ? 'unknown' : truth === yes ? 'candidate' : 'excluded'
    return {
      ...context,
      state: combine(context.state, state),
      guards: [
        ...context.guards,
        { at: at(condition), expression: condition.getText(), branch: yes ? 'then' : 'else' },
      ],
    }
  }

  function returned(statement?: Fields): Fields | undefined {
    if (statement?.kind === K.Block) return returned(statement.statements.at(-1))
    return statement?.kind === K.ReturnStatement ? statement : undefined
  }

  function follow(decl: Fields, context: Context, args?: Fields[], where = at(decl)): Value {
    if (active.has(decl)) {
      note(where)
      return unknown
    }
    active.add(decl)
    const fn =
      decl.kind === K.VariableDeclaration &&
      decl.initializer &&
      functions.includes(decl.initializer.kind)
        ? fields(decl.initializer)
        : decl
    const env = new Map(context.env)
    let next = { ...context, owner: ownerOf(decl), env, guards: [] as Site['guards'] }
    try {
      if (!functions.includes(fn.kind)) {
        const initial = fn.initializer ?? fn.expression
        if (initial) walk(initial, next)
        return evaluate(initial, env)
      }
      for (const [i, parameter] of (fn.parameters as Fields[]).entries()) {
        let v = !args ? unknown : args[i] ? evaluate(args[i], context.env) : undefined
        if (parameter.initializer && (v === unknown || v === undefined)) {
          walk(
            parameter.initializer,
            v === unknown ? { ...next, state: combine(next.state, 'unknown') } : next,
          )
          if (v === undefined) v = evaluate(parameter.initializer, env)
        }
        env.set(parameter, modified(parameter) ? unknown : v)
      }
      if (!fn.body) return unknown
      if (fn.body.kind !== K.Block) {
        walk(fn.body, next)
        return evaluate(fn.body, env)
      }
      let result: Value = unknown
      for (const statement of fn.body.statements as Fields[]) {
        walk(statement, next)
        if (statement.kind === K.IfStatement) {
          const yes = returned(statement.thenStatement)
          const no = returned(statement.elseStatement)
          if (!yes && !no) continue
          const thenPath = step(next, statement.expression, true)
          const elsePath = step(next, statement.expression, false)
          if (yes && thenPath.state === 'candidate') result = evaluate(yes.expression, env)
          if (no && elsePath.state === 'candidate') result = evaluate(no.expression, env)
          next = yes && no ? { ...next, state: 'excluded' } : yes ? elsePath : thenPath
        }
        if (statement.kind === K.ReturnStatement) {
          if (next.state === 'candidate') result = evaluate(statement.expression, env)
          next = { ...next, state: 'excluded' }
        }
      }
      return result
    } finally {
      active.delete(decl)
    }
  }

  // factory().method() and fn()() share their first token with the inner
  // call. Keep normal call coordinates and disambiguate only the outer site.
  function callLocation(n: Fields, expression: Fields) {
    let root = expression
    while (root.kind === K.PropertyAccessExpression || root.kind === K.ElementAccessExpression)
      root = bare(root.expression)
    if (root.kind !== K.CallExpression && root.kind !== K.NewExpression) return at(n)
    return expression.kind === K.PropertyAccessExpression ? at(expression.name) : at(n, n.expression.end)
  }

  function call(n: Fields, ctx: Context) {
    const expression = bare(n.expression)
    const args = (n.arguments ?? []) as Fields[]
    for (const arg of args) walk(arg, ctx)
    if (expression.kind === K.PropertyAccessExpression) walk(expression.expression, ctx)
    else if ([K.CallExpression, K.NewExpression, K.ElementAccessExpression].includes(expression.kind))
      walk(expression, ctx)
    const callee = expression.kind === K.PropertyAccessExpression ? expression.name : expression
    let decl = callee.kind === K.Identifier ? resolve(callee) : undefined
    if (decl?.kind === K.ShorthandPropertyAssignment) decl = resolve(fields(decl).name)
    if (decl?.kind === K.PropertyAssignment && fields(decl).initializer.kind === K.Identifier)
      decl = resolve(fields(decl).initializer)
    const where = callLocation(n, expression)
    const found = targetOf(expression, decl)
    if (!found && decl?.getSourceFile().fileName.endsWith('.d.ts')) {
      // Ignore library calls. An import from one of the advertised modules
      // that resolved to installed declarations is specifically inconclusive.
      const via = importPath(expression)
      if (!via || !paths.has(via)) return
    }
    const target: Site['target'] = found ?? {
      kind: 'unknown',
      name: expression.getText().slice(0, 100),
      reason: 'Unresolved declaration',
    }
    const site = record({ at: where, owner: ctx.owner, target, guards: ctx.guards })
    if (ctx.through.includes(site)) {
      note(where)
      return
    }
    const route: Route = { site, through: ctx.through, state: ctx.state, inputs: [] }
    const key = [...ctx.through, site].join('/')
    const prior = routes.get(key)
    if (prior) {
      if (prior.state !== ctx.state) prior.state = 'unknown'
      return
    }
    routes.set(key, route)
    if (target.kind === 'unknown') note(where)
    if (target.kind !== 'local' || !decl) return
    const fn = fields(decl).initializer ?? fields(decl)
    if (fn.parameters?.length === 1 && args.length === 1) {
      const type = checker.getTypeAtLocation(fn.parameters[0])
      if (type) {
        const input = evaluate(args[0], ctx.env)
        route.inputs = checker
          .getPropertiesOfType(type)
          .filter((s) => s.flags & SymbolFlags.Optional)
          .map((s) => inputState(input, s.name))
          .sort((a, b) => compareKeys(a.key, b.key))
      }
    }
    const result = follow(fields(decl), { ...ctx, through: [...ctx.through, site] }, args, where)
    ctx.env.set(n, result)
  }

  function walk(node: Node | undefined, ctx: Context) {
    if (!node || (node.kind >= K.FirstTypeNode && node.kind <= K.LastTypeNode)) return
    const n = fields(node)
    if (n.kind === K.FunctionDeclaration || n.kind === K.ClassDeclaration) return
    if (functions.includes(n.kind)) {
      follow(n, { ...ctx, state: combine(ctx.state, 'unknown') })
      return
    }
    if (n.kind === K.CallExpression || n.kind === K.NewExpression) return call(n, ctx)
    if (n.kind === K.IfStatement || n.kind === K.ConditionalExpression) {
      const condition = n.condition ?? n.expression
      walk(condition, ctx)
      walk(n.whenTrue ?? n.thenStatement, step(ctx, condition, true))
      walk(n.whenFalse ?? n.elseStatement, step(ctx, condition, false))
      return
    }
    if (
      n.kind === K.BinaryExpression &&
      [K.AmpersandAmpersandToken, K.BarBarToken, K.QuestionQuestionToken].includes(n.operatorToken.kind)
    ) {
      walk(n.left, ctx)
      walk(
        n.right,
        step(
          ctx,
          n.left,
          n.operatorToken.kind === K.AmpersandAmpersandToken,
          n.operatorToken.kind === K.QuestionQuestionToken,
        ),
      )
      return
    }
    if (n.kind === K.VariableDeclaration) {
      if (n.initializer && !functions.includes(n.initializer.kind)) walk(n.initializer, ctx)
      return
    }
    if (n.kind === K.Identifier) {
      if (fields(n.parent).name === n && n.parent.kind !== K.ShorthandPropertyAssignment) return
      const decl = resolve(n)
      if (!decl || !isLocal(decl)) return
      if (functions.includes(decl.kind) || functions.includes(fields(decl).initializer?.kind)) {
        follow(fields(decl), { ...ctx, state: combine(ctx.state, 'unknown') })
      } else if (
        decl.kind === K.VariableDeclaration &&
        decl.parent.parent.parent.kind === K.SourceFile
      ) {
        follow(fields(decl), { ...ctx, state: 'candidate', through: [] })
      }
      return
    }
    n.forEachChild((child) => {
      walk(child, ctx)
    })
  }

  if (!isLocal(entry)) invalid(path(entry.getSourceFile()), 'Export outside selected project')
  follow(fields(entry), {
    env: new Map(),
    owner: ownerOf(entry),
    guards: [],
    through: [],
    state: 'candidate',
  })
  return { routes: [...routes.values()], incomplete: [...incomplete.values()].sort(compareAt) }
}
