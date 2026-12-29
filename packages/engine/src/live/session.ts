import { ZodError, toJSONSchema } from 'zod'
import { freeze, sameData } from '../declarations.js'
import { EngineFault, issue } from '../result.js'
import { SequenceWindow } from '../hosting/sequence.js'
import { createDispatcher, byteSize, type LivePeer } from './rpc.js'
import {
  fail,
  validateTarget,
  liveMethods,
  type LiveVerb,
  type LiveOwner,
  type LiveParams,
  type LiveGrant,
  type LiveTarget,
} from './schema.js'

/** Trusted integration hooks. A client cannot supply an output path or launch a process. */
export interface LiveOptions {
  session: string
  history?: number
  waitMs?: number
  exportSource?: (owner: LiveOwner, params: LiveParams, canCommit: () => void) => unknown
  ticket?: (origin: string) => unknown
}
interface Entry {
  request?: { verb: LiveVerb; params: LiveParams }
  receipt: LiveParams
  bytes: number
}
type Scope = {
  owner: LiveOwner
  target: LiveTarget
  ledgers: Map<string, SequenceWindow<Entry>>
  cursor: number
  order: number
  tail: Promise<void>
  pending: Map<Entry, () => void>
  closed: boolean
}
type Watch = { token: string; scope: Scope; peer: LivePeer }
function key(t: Pick<LiveTarget, 'kind' | 'id'>) {
  return t.kind + '/' + t.id
}
function authorized(grant: LiveGrant, target: LiveTarget) {
  return !grant.targets || grant.targets.some((t) => sameData(t, target))
}
function requireOperation(p: LiveParams, names: readonly string[]) {
  const visit = (item: unknown) => {
    if (!item || typeof item !== 'object') return
    const record = item as LiveParams
    if (
      (record === p || record.kind === 'operation') &&
      !names.includes(record.op ?? record.id ?? record.kind)
    )
      fail('denied')
    Object.values(record).forEach(visit)
  }
  visit(p)
}
function access(verb: LiveVerb, grant: LiveGrant, scope: Scope, p: LiveParams) {
  const can = (permission: LiveGrant['permissions'][number]) => grant.permissions.includes(permission)
  if (!authorized(grant, scope.target) || !can('read')) fail('denied')
  if (
    verb === 'query' &&
    p.query?.progress &&
    !(scope.owner.capabilities as LiveParams | undefined)?.progressive
  )
    fail('unsupported')
  if (liveMethods[verb].mode !== 'write') return
  if (!grant.writer) fail('denied')
  if (grant.writer !== p.changeId.writer) fail('writer')
  if (
    verb === 'apply' &&
    (!scope.owner.apply || !can(scope.target.kind === 'worlds' ? 'configure' : 'edit'))
  )
    fail('denied')
  if (
    verb === 'apply' &&
    p.progress &&
    !(scope.owner.capabilities as LiveParams | undefined)?.progressive
  )
    fail('unsupported')
  if (verb === 'execute') {
    const kind = p.operation.kind
    if (
      !scope.owner.execute ||
      !can(kind === 'state' ? 'state' : kind === 'input' || kind === 'display' ? 'input' : 'play')
    )
      fail('denied')
    if (grant.operations) requireOperation(p.operation, grant.operations)
  }
  if (
    verb === 'export' &&
    (!can('write') ||
      (p.format === 'checkpoint' && !can('checkpoint')) ||
      !grant.slots?.includes(p.slot))
  )
    fail('denied')
}
function problem(e: unknown) {
  if (e instanceof EngineFault) return e.data
  if (e instanceof ZodError)
    return issue('live.invalid', {
      kind: 'rejection',
      phase: 'validation',
      path: e.issues[0].path.map((p) => (typeof p === 'symbol' ? String(p) : p)),
    })
  return issue(
    e instanceof Error && /^live\.[A-Za-z0-9.]+$/.test(e.message) ? e.message : 'live.failed',
    { kind: 'rejection' },
  )
}
function copy<T>(data: T): T {
  return JSON.parse(JSON.stringify(data))
}
function current(ledger: SequenceWindow<Entry>, sequence: number) {
  const found = ledger.lookupSequence(sequence)
  if (typeof found === 'string') return { status: found }
  return found.receipt
}
function ledgerFor(scope: Scope, writer: string, history: number) {
  let ledger = scope.ledgers.get(writer)
  if (!ledger) {
    ledger = new SequenceWindow<Entry>(history)
    scope.ledgers.set(writer, ledger)
  }
  return ledger
}
/** Open an isolated owner registry. Register existing owners, then bind any number of transports to dispatch. */
export function openSession(options: LiveOptions) {
  const grants = new Map<string, LiveGrant>(),
    writers = new Set<string>()
  const owners = new Map<string, Scope>(),
    generations = new Map<string, number>()
  const watchers = new Map<string, Watch>()
  const retained = new Map<Entry, Scope>()
  const history = options.history ?? 256,
    budget = 64 * 1024 * 1024,
    reserved = 32 * 1024
  if (!Number.isSafeInteger(history) || history < 1 || history > 256) fail('history')
  let closed = false,
    serial = 0,
    used = 0
  function grant(token: string, rights: LiveGrant) {
    if (closed || !token || grants.has(token) || (rights.writer && writers.has(rights.writer)))
      fail('grant')
    if (rights.writer) writers.add(rights.writer)
    grants.set(token, freeze(copy(rights)))
  }
  function release(id: string) {
    const sub = watchers.get(id)
    watchers.delete(id)
    try {
      sub?.peer.release?.(id)
    } catch {
      /* a detached channel cannot roll back its owner */
    }
  }
  function revoke(token: string) {
    const writer = grants.get(token)?.writer
    grants.delete(token)
    for (const [id, watch] of watchers) if (watch.token === token) release(id)
    if (writer)
      for (const scope of owners.values()) {
        // Writers are never reissued. Their receipts cease to be readable on revocation.
        if (scope.ledgers.delete(writer)) {
          for (const [entry, owner] of retained)
            if (owner === scope && entry.request?.params.changeId.writer === writer) forget(entry)
        }
        if (scope.owner.disconnect?.(writer)) publish(scope)
      }
  }
  function register(owner: LiveOwner) {
    const name = key(owner)
    if (closed || owners.has(name)) fail('duplicate')
    const target = freeze(
      validateTarget({ kind: owner.kind, id: owner.id, generation: (generations.get(name) ?? 0) + 1 }),
    )
    generations.set(name, target.generation)
    owners.set(name, {
      owner,
      target,
      ledgers: new Map(),
      order: 0,
      cursor: 0,
      tail: Promise.resolve(),
      pending: new Map(),
      closed: false,
    })
    return target
  }
  function forget(entry: Entry) {
    used -= entry.bytes
    entry.bytes = 0
    entry.request = undefined
    entry.receipt = { status: 'expired' }
    retained.delete(entry)
  }
  function resolve(target: LiveTarget) {
    const scope = owners.get(key(target))
    if (!scope || scope.target.generation !== target.generation || scope.closed) fail('generation')
    return scope
  }
  function unregister(target: LiveTarget) {
    const scope = resolve(target)
    scope.closed = true
    for (const [entry, abort] of scope.pending) {
      abort()
      forget(entry)
    }
    scope.pending.clear()
    owners.delete(key(target))
    for (const [id, watch] of watchers) if (watch.scope === scope) release(id)
    for (const [entry, owner] of retained) if (scope === owner) forget(entry)
    scope.owner.close?.()
  }
  function describe(scope: Scope, g: LiveGrant) {
    const { owner, target } = scope
    const allowed = ['observe', 'query', 'subscribe', 'unsubscribe']
    const permissions = g.permissions
    if (g.writer) {
      if (owner.apply && permissions.includes(owner.kind === 'worlds' ? 'configure' : 'edit'))
        allowed.push('apply')
      const operations =
        owner.kind === 'game' ? ['state', 'play'] : owner.kind === 'worlds' ? ['play'] : ['input']
      if (owner.execute && permissions.some((p) => operations.includes(p))) allowed.push('execute')
      if (options.exportSource && owner.source && g.slots?.length && permissions.includes('write'))
        allowed.push('export')
    }
    return {
      target,
      allowed,
      ...(g.operations ? { operations: g.operations } : {}),
      ...(allowed.includes('export') ? { slots: g.slots } : {}),
      ...(owner.capabilities ? { capabilities: owner.capabilities } : {}),
      ...(g.writer ? { writer: g.writer, nextSequence: scope.ledgers.get(g.writer)?.next ?? 1 } : {}),
    }
  }
  function observe(scope: Scope, g: LiveGrant) {
    return { ...scope.owner.observe(), ...describe(scope, g), cursor: scope.cursor }
  }
  function publish(scope: Scope) {
    if (scope.closed) return
    scope.cursor++
    for (const [subscriptionId, sub] of watchers) {
      if (sub.scope !== scope) continue
      const rights = grants.get(sub.token)
      if (!rights) {
        release(subscriptionId)
        continue
      }
      try {
        sub.peer.send({
          jsonrpc: '2.0',
          method: 'live.changed',
          params: {
            subscriptionId,
            target: scope.target,
            cursor: scope.cursor,
            snapshot: observe(scope, rights),
          },
        })
      } catch {
        release(subscriptionId)
      }
    }
  }
  function change(
    scope: Scope,
    verb: LiveVerb,
    params: LiveParams,
    token: string,
    g: LiveGrant,
    peer?: LivePeer,
  ) {
    const { changeId } = params
    const ledger = ledgerFor(scope, changeId.writer, history)
    const { sequence } = changeId
    const previous = ledger.lookupSequence(sequence)
    if (typeof previous !== 'string') {
      if (previous.request && !sameData(previous.request, { verb, params })) fail('conflict')
      return previous.receipt
    }
    if (previous !== 'notAccepted') return { status: previous }
    if (ledger.next !== sequence) fail('order', { nextSequence: ledger.next })
    if (scope.pending.size >= 128 || ledger.full) fail('busy')
    const request = freeze({ verb, params })
    const bytes = byteSize(JSON.stringify(request)) + reserved
    for (const entry of retained.keys()) {
      if (used + bytes <= budget) break
      forget(entry)
    }
    if (used + bytes > budget) fail('busy')
    const accepted = freeze({ target: scope.target, changeId, order: ++scope.order, status: 'accepted' })
    const entry: Entry = { request, bytes, receipt: accepted }
    ledger.append(sequence, entry)
    used += bytes
    function mark(phase: 'accepted' | 'committed') {
      try {
        peer?.mark?.(phase, accepted.order)
      } catch {
        // Failure to observe a boundary never changes a receipt.
      }
    }
    mark('accepted')
    const run = async () => {
      const owner = scope.owner
      let receipt: LiveParams,
        changed = false,
        committed = false
      let priorProgress: LiveParams | undefined
      try {
        function canCommit() {
          if (scope.closed) fail('generation')
          if (grants.get(token) !== g) fail('denied')
          access(verb, g, scope, params)
          const { revision, progress } = owner.observe()
          const branchEdit =
            verb === 'apply' &&
            owner.kind === 'authoring' &&
            owner.rebaseValues === true &&
            params.values !== undefined
          if (verb !== 'execute' && !branchEdit && params.baseRevision !== revision)
            fail('stale', { revision })
          if (params.progress) priorProgress ??= progress as LiveParams | undefined
        }
        canCommit()
        const detail = await (verb === 'apply'
          ? owner.apply!(params, canCommit)
          : verb === 'execute'
            ? owner.execute!(params)
            : options.exportSource!(owner, params, canCommit))
        committed = true
        mark('committed')
        if (scope.closed) fail('generation')
        const { revision, tick, stateVersion, observed } = owner.observe()
        const data = { ...accepted, status: 'applied', revision, tick, stateVersion, observed }
        receipt = copy({ ...(detail && typeof detail === 'object' ? detail : {}), ...data })
        if (byteSize(JSON.stringify(receipt)) > reserved)
          receipt = copy({ ...accepted, status: 'applied', revision, tick, stateVersion })
      } catch (e) {
        // A failed "next" can block a run without a document write. A throwing
        // commit may even have published its source before losing its receipt.
        let unknown =
          scope.closed ||
          committed ||
          (owner.kind === 'authoring' && e instanceof Error && e.message === 'authoring.uncertain')
        if (!unknown && priorProgress && grants.get(token) === g) {
          try {
            const state = owner.observe().progress as LiveParams | undefined
            changed = state?.version !== priorProgress.version
            unknown = priorProgress.state !== 'uncertain' && state?.state === 'uncertain'
          } catch {
            unknown = true
          }
        }
        receipt = {
          ...accepted,
          status: unknown ? 'unknown' : 'rejected',
          error: problem(e),
        }
        if (byteSize(JSON.stringify(receipt)) > reserved) receipt.error = issue(receipt.error.code)
      }
      const expired = ledger.complete(sequence)
      if (expired) forget(expired)
      entry.receipt = freeze(receipt)
      if (scope.closed || grants.get(token) !== g) forget(entry)
      else retained.set(entry, scope)
      scope.pending.delete(entry)
      if (committed || changed) publish(scope)
      return receipt
    }
    const final = scope.tail.then(run)
    scope.tail = final.then(
      () => {},
      () => {},
    )
    let timer: ReturnType<typeof setTimeout>
    const timeout = new Promise<LiveParams>((ok) => {
      scope.pending.set(entry, () => ok({ ...accepted, status: 'unknown' }))
      timer = setTimeout(() => ok(accepted), options.waitMs ?? 9500)
    })
    return Promise.race([timeout, final]).finally(() => clearTimeout(timer))
  }
  function invoke(verb: LiveVerb, p: LiveParams, token: string, peer?: LivePeer) {
    const g = grants.get(token)
    if (!g || !g.permissions.includes('read')) fail('denied')
    if (verb === 'list') {
      const targets = [...owners.values()]
        .filter((s) => authorized(g, s.target))
        .map((s) => describe(s, g))
      const verbs = new Set(['list', ...targets.flatMap((t) => t.allowed)])
      const methods = Object.fromEntries(
        Object.entries(liveMethods)
          .filter(([name]) => verbs.has(name))
          .map(([name, method]) => [
            'live.' + name,
            {
              mode: method.mode,
              summary: method.summary,
              params: toJSONSchema(method.schema, { io: 'input', unrepresentable: 'any' }),
            },
          ]),
      )
      return {
        session: options.session,
        methods,
        limits: { messageBytes: 8 * 1024 * 1024, history, pending: 128, retainedBytes: budget },
        targets,
      }
    }
    if (verb === 'ticket') {
      if (!options.ticket || peer?.kind !== 'http' || !g.permissions.includes('ticket')) fail('denied')
      return options.ticket(p.origin)
    }
    if (!authorized(g, p.target)) fail('denied')
    const scope = resolve(p.target)
    access(verb, g, scope, p)
    if (verb === 'observe') return observe(scope, g)
    if (verb === 'query') {
      if (p.receipt) {
        if (p.receipt.writer !== g.writer) fail('writer')
        return current(ledgerFor(scope, p.receipt.writer, history), p.receipt.sequence)
      }
      if (!scope.owner.query) fail('unsupported')
      try {
        return scope.owner.query(p, g.writer)
      } catch (error) {
        throw new EngineFault(problem(error))
      }
    }
    if (verb === 'subscribe') {
      if (!peer || watchers.size >= 128) fail('busy')
      const subscriptionId = 'watch-' + ++serial
      const snapshot = observe(scope, g)
      watchers.set(subscriptionId, { scope, peer, token })
      peer.onClose(() => watchers.delete(subscriptionId), subscriptionId)
      return {
        subscriptionId,
        target: scope.target,
        snapshot,
        cursor: scope.cursor,
        reset: p.cursor !== undefined && p.cursor !== scope.cursor,
      }
    }
    if (verb === 'unsubscribe') {
      const sub = watchers.get(p.subscriptionId)
      if (!sub || sub.token !== token || sub.scope !== scope) fail('denied')
      release(p.subscriptionId)
      return { subscriptionId: p.subscriptionId }
    }
    if (verb === 'export' && !options.exportSource) fail('unsupported')
    return change(scope, verb, p, token, g, peer)
  }
  return {
    register,
    unregister,
    grant,
    revoke,
    authorize: (token: string) => grants.has(token),
    dispatch: createDispatcher(invoke),
    changed(target: LiveTarget) {
      publish(resolve(target))
    },
    inspect() {
      return { owners: owners.size, subscriptions: watchers.size, grants: grants.size, bytes: used }
    },
    close() {
      closed = true
      for (const scope of owners.values()) unregister(scope.target)
      grants.clear()
      writers.clear()
    },
  }
}
