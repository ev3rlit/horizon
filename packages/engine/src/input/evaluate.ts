import { sameData } from '../declarations.js'
import { valid } from '../device/catalog.js'
import { aggregate, type History } from './values.js'
import { compareContexts, neutral, valueChannel, type Action, type Plan, type Rule } from './plan.js'
import type { Decision } from './predicate.js'
import type { ActionEvent, ActionState, Bindings, Cause, Entry, Options, Trace } from './types.js'

// A released step can still be part of an unfinished multi-device pattern.
type Origin = Cause & { injected?: true }
type Memory = {
  key: string
  source: string
  epoch: number
  rule: string
  action: string
  channel: string
  cause: Origin
  ordinal: number
  atUs: number
  value: unknown
  weight: number
  pending: boolean
  held: boolean
  fired: boolean
  due?: number
  until?: number
  start?: number
  count?: number
  changed?: unknown
  matches?: { start: number; index: number; causes: Origin[] }[]
  partners?: Origin[]
  injected?: boolean
  history?: History
}
type Held = {
  value: unknown
  atUs: number
  cause: Origin
  injected: boolean
  ordinal: number
  owners: string[]
  initial: boolean
}
export function initial(bindings: Bindings) {
  return {
    bindings,
    decisions: {} as Record<string, Decision>,
    reads: {} as Record<string, string[]>,
    blocked: [] as string[],
    held: {} as Record<string, Held>,
    suppressed: {} as Record<string, boolean>,
    memories: {} as Record<string, Memory>,
    actions: {} as Record<string, ActionState>,
    sequence: 0,
    cut: 0,
    paused: false,
    stats: {} as Record<string, number>,
  }
}
export type Runtime = ReturnType<typeof initial>
type Log = (trace: Omit<Trace, 'cut' | 'revision'>) => void
type Sample = Extract<Entry, { kind: 'sample' }>
const token = (id: string, epoch: number, channel: string) => JSON.stringify([id, epoch, channel])
const bit = (v: unknown) => (Array.isArray(v) ? v.some((n) => n !== 0) : !!v)
import { metricNames as names } from './instruments.js'
export function evaluate(
  s: Runtime,
  options: Options,
  plan: Plan,
  revision: number,
  send: (event: ActionEvent) => void,
  log: Log,
) {
  const rules = new Map(plan.rules.map((r) => [r.key, r]))
  const priority = new Map(plan.rules.map((r, i) => [r.key, i]))
  const actions = new Map(plan.document.actions.map((a) => [a.id, a]))
  const inherits = plan.rules.some((r) => r.mapping.inherit)
  const hasDeadlines = plan.rules.some(({ mapping }) => mapping.trigger && 'us' in mapping.trigger)
  // For a single changed provider, visit direct readers in declaration order.
  // Inter-context edges need the ordered recursive walk below.
  const readers =
    !options.full && plan.document.contexts.every((c) => !plan.conditions[c.id]!.contexts.length)
      ? new Map<string, string[]>()
      : undefined
  if (readers) {
    for (const { id } of plan.document.contexts) {
      for (const key of plan.dependencies[id]!) {
        const ids = readers.get(key)
        if (ids) ids.push(id)
        else readers.set(key, [id])
      }
    }
  }
  for (const name of names) s.stats['input.' + name] ??= 0
  const count = (name: string, by = 1) => {
    const k = 'input.' + name
    s.stats[k] = (s.stats[k] ?? 0) + by
  }
  const stamp = () => options.clock?.() ?? performance.now()
  for (const a of actions.values())
    if (!Object.hasOwn(s.actions, a.id))
      s.actions[a.id] = {
        value: neutral(a),
        previousValue: neutral(a),
        active: false,
        state: 'idle',
        sinceUs: 0,
        changedAtUs: 0,
        lastSequence: 0,
        lifetime: 0,
        contributors: [],
      }

  // Short-circuited reads form the dirty set for the next cut, not every possible dependency.
  function resolve(atUs: number, dirty?: Set<string>, reset?: Set<string>) {
    const visited = new Set<string>(),
      changed = new Set<string>(),
      cache = new Map<string, unknown>()
    function get(name: string): Decision {
      if (visited.has(name)) return s.decisions[name] ?? null
      visited.add(name)
      const condition = plan.conditions[name]!
      const previous = Object.hasOwn(s.decisions, name) ? s.decisions[name]! : null
      const prior = Object.hasOwn(s.reads, name) ? s.reads[name]! : []
      if (
        !options.full &&
        dirty &&
        prior.every((k) =>
          k.startsWith('@') ? (get(k.slice(1)), !changed.has(k.slice(1))) : !dirty.has(k),
        )
      )
        return previous
      const reads = new Set<string>(),
        versions: Record<string, number> = {}
      count('context.invalidations')
      const start = stamp()
      const next = condition.evaluate({
        slot: options.slot ?? 1,
        // Reset hysteresis without losing the prior decision needed by dependents.
        previous: reset?.has(name) ? null : previous,
        context: (n) => {
          reads.add('@' + n)
          return get(n)
        },
        read: (n) => {
          reads.add(n)
          const provider = Object.hasOwn(s.bindings, n) ? s.bindings[n] : undefined
          if (!provider || provider.authorized === false) return undefined
          versions[n] = provider.revision
          if (!cache.has(n)) {
            cache.set(n, provider.value)
            count('context.query.reads')
          }
          return cache.get(n)
        },
      })
      count('context.query.duration', stamp() - start)
      if (next !== previous) changed.add(name)
      s.reads[name] = [...reads]
      s.decisions[name] = next
      log({
        kind: 'context',
        context: name,
        active: next,
        atUs,
        dependencies: versions,
        ...(next === null ? { reason: 'input.unavailable' } : {}),
      })
      return next
    }
    if (readers && dirty?.size === 1) {
      const [key] = dirty
      for (const id of readers.get(key!) ?? []) {
        const wasActive = s.decisions[id] === true
        const active = get(id) === true
        if (active !== wasActive) count('context.active', active ? 1 : -1)
      }
      return
    }
    for (const c of plan.document.contexts) get(c.id)
    s.stats['input.context.active'] = Object.values(s.decisions).filter((x) => x === true).length
  }
  function candidates(channel: string) {
    const result: Rule[] = []
    if (s.paused || s.blocked.includes(channel)) return result
    const list = plan.routes[channel] ?? []
    for (const r of list) {
      const c = r.context
      if (s.decisions[c.id] === null) return []
      if (!s.decisions[c.id]) continue
      if (
        c.exclusive &&
        plan.document.contexts.some(
          (other) =>
            other.exclusive === c.exclusive &&
            compareContexts(other, c) < 0 &&
            s.decisions[other.id] !== false,
        )
      )
        continue
      if (r.policy === 'fallback' && result.length) continue
      result.push(r)
      if (r.policy !== 'propagate') break
    }
    return result
  }
  function publish(
    action: Action,
    atUs: number,
    causes: Cause[],
    reason: string,
    forced = false,
    repeat = false,
  ) {
    const current = s.actions[action.id]!
    const parts = Object.values(s.memories).filter((m) => m.action === action.id)
    const active = parts
      .filter((m) => m.fired)
      .sort((a, b) => {
        const left = rules.get(a.rule),
          right = rules.get(b.rule)
        return (
          (left && right ? compareContexts(left.context, right.context) : 0) ||
          (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
        )
      })
    const pending = parts.some((m) => m.pending)
    const value = aggregate(action, active)
    const on = active.length > 0 && !sameData(value, neutral(action))
    const before = current.value
    current.contributors = active.map((m) => m.key)
    const event = (phase: ActionEvent['phase']) => {
      if (phase === 'triggered' || phase === 'canceled') count('actions.' + phase)
      const sequence = ++s.sequence
      current.lastSequence = sequence
      const after = phase === 'started' ? current.value : value
      send({
        actionId: action.id,
        phase,
        atUs,
        sequence,
        before,
        after,
        revision,
        // Provenance used for grant checks is private to this evaluator.
        causes: causes.map((cause: Origin) => {
          if (!cause.injected) return cause
          const { injected, ...publicCause } = cause
          return publicCause
        }),
        lifetime: current.lifetime,
        reason,
        player: options.player ?? 'p1',
        scope: options.scope ?? 'A',
        generation: options.generation ?? 1,
        cut: s.cut,
      })
      log({ atUs, kind: 'action', phase, actionId: action.id, sequence, reason })
    }
    const start = () => {
      current.lifetime++
      current.sinceUs = atUs
      current.state = 'pending'
      event('started')
    }
    if (current.state === 'idle' && (pending || on)) start()
    if (on) {
      if (!current.active || repeat) event('triggered')
      else if (!sameData(before, value)) event('ongoing')
      current.state = 'active'
    } else if (current.active) {
      event(forced ? 'canceled' : 'completed')
      current.state = 'idle'
      if (pending) start()
    } else if (current.state === 'pending' && !pending) {
      event('canceled')
      current.state = 'idle'
    }
    current.active = on
    if (!sameData(before, value)) {
      current.previousValue = before
      current.changedAtUs = atUs
      current.value = value
    }
  }
  function cancel(test: (m: Memory) => boolean, atUs: number, reason: string) {
    const canceled = new Map<string, Cause[]>()
    for (const [key, m] of Object.entries(s.memories)) {
      if (!test(m)) continue
      delete s.memories[key]
      const tokenId = token(m.source, m.epoch, m.channel)
      const press = s.held[tokenId]
      if (press) {
        press.owners = press.owners.filter((id) => id !== m.rule)
        if (!press.owners.length) s.suppressed[tokenId] = true
      }
      const causes = canceled.get(m.action) ?? []
      causes.push(...(m.partners ?? []), m.cause)
      canceled.set(m.action, causes)
    }
    for (const [id, causes] of canceled) publish(actions.get(id)!, atUs, causes, reason, true)
  }
  // A denied grant belongs to a particular source generation and channel/action.
  // Drop the matching held values too, so inheritance cannot resurrect them.
  function recheck(
    atUs: number,
    denied: (origin: Cause, action?: string) => boolean,
    beforeCancel?: () => void,
  ) {
    const expired = new Set<string>()
    for (const m of Object.values(s.memories)) {
      if (
        (m.injected && denied(m.cause, m.channel ? undefined : m.action)) ||
        m.partners?.some((p) => p.injected && denied(p))
      )
        expired.add(m.key)
    }
    const released = Object.entries(s.held).filter(([, h]) => h.injected && denied(h.cause))
    if (!expired.size && !released.length) return
    beforeCancel?.()
    cancel((m) => expired.has(m.key), atUs, 'forbidden')
    for (const [k] of released) {
      delete s.held[k]
      delete s.suppressed[k]
    }
  }
  function eligible(action: string) {
    try {
      return (
        !s.paused &&
        !s.blocked.includes(action) &&
        !Object.values(s.decisions).includes(null) &&
        (options.allowAction?.(action, { ...s.decisions }) ?? !s.decisions.Inventory)
      )
    } catch {
      return false
    }
  }
  function invalidate(atUs: number, reason: string) {
    cancel(
      (m) =>
        m.rule
          ? !rules
              .get(m.rule)
              ?.channels.every((channel) => candidates(channel).some((r) => r.key === m.rule))
          : !eligible(m.action),
      atUs,
      reason,
    )
    if (!inherits) return
    const updates = new Map<Action, Cause[]>()
    for (const [k, h] of Object.entries(s.held)) {
      if (h.initial) continue
      const { sourceId, sourceEpoch, sequence, channel } = h.cause
      for (const rule of candidates(channel!)) {
        if (!rule.mapping.inherit || h.owners.includes(rule.key)) continue
        const value = rule.transform(h.value)
        if (!valid(valueChannel(rule.action), value)) continue
        const m = memory(
          token(sourceId, sourceEpoch, rule.key),
          rule.action.id,
          {
            kind: 'sample',
            atUs,
            ordinal: h.ordinal,
            injected: h.injected,
            data: { sourceId, sourceEpoch, sequence, channel: channel!, value: h.value, atUs },
          },
          rule,
        )
        m.held = true
        const v = continuous(m, rule, value, atUs)
        m.value = v ?? neutral(rule.action)
        m.fired = !sameData(m.value, neutral(rule.action))
        h.owners.push(rule.key)
        delete s.suppressed[k]
        const changes = updates.get(rule.action) ?? []
        changes.push(m.cause)
        updates.set(rule.action, changes)
      }
    }
    for (const [a, changes] of updates) publish(a, atUs, changes, 'inherit')
  }
  function continuous(m: Memory, rule: Rule, value: unknown, atUs: number) {
    if (!rule.transform.step) return value
    if (!valid(valueChannel(rule.action), value)) return
    const old = m.history
    const next = rule.transform.step(atUs, value, old)
    if (!next) return
    m.history = next
    // A derivative needs two distinct times. Keep its last published value at zero elapsed time.
    if (rule.mapping.transform?.time?.op === 'differentiate' && old?.atUs === atUs) return m.value
    return Array.isArray(value) ? next.result : next.result[0]
  }
  function memory(k: string, action: string, e: Sample, rule?: Rule): Memory {
    const data = e.data
    const channel = 'channel' in data ? data.channel : ''
    const cause: Origin = {
      ...(e.injected ? { injected: true } : {}),
      sourceId: data.sourceId,
      sourceEpoch: data.sourceEpoch,
      sequence: data.sequence,
      ...(rule ? { mapping: rule.key, channel } : {}),
    }
    const m = (s.memories[k] ??= {
      key: k,
      source: data.sourceId,
      epoch: data.sourceEpoch,
      rule: rule?.key ?? '',
      action,
      channel,
      cause,
      ordinal: e.ordinal,
      atUs: e.atUs,
      weight: rule?.mapping.weight ?? 1,
      value: false,
      held: false,
      pending: false,
      fired: false,
    })
    Object.assign(m, {
      source: data.sourceId,
      epoch: data.sourceEpoch,
      cause,
      atUs: e.atUs,
      ordinal: e.ordinal,
      channel,
      injected: e.injected,
    })
    return m
  }
  function sample(e: Sample) {
    const { data: d, atUs } = e
    if (!('channel' in d)) {
      const action = actions.get(d.actionId)
      if (!action || !eligible(d.actionId) || !valid(valueChannel(action), d.value)) return false
      const m = memory(token(d.sourceId, d.sourceEpoch, '@' + d.actionId), d.actionId, e)
      m.value = d.value
      m.fired = !sameData(m.value, neutral(action))
      if (!m.fired) delete s.memories[m.key]
      publish(action, atUs, [m.cause], 'semantic')
      return true
    }
    const k = token(d.sourceId, d.sourceEpoch, d.channel),
      prev = s.held[k]
    const value = d.value,
      pressed = bit(value),
      was = !!prev
    const cause: Origin = {
      ...(e.injected ? { injected: true } : {}),
      sourceId: d.sourceId,
      sourceEpoch: d.sourceEpoch,
      sequence: d.sequence,
      channel: d.channel,
    }
    if (pressed)
      s.held[k] = {
        value,
        atUs: was ? prev.atUs : atUs,
        cause,
        injected: e.injected,
        ordinal: e.ordinal,
        owners: prev?.owners ?? [],
        initial: prev?.initial ?? !!d.initial,
      }
    else delete s.held[k]
    if (d.initial && pressed) s.suppressed[k] = true
    if (s.suppressed[k]) {
      if (!pressed) delete s.suppressed[k]
      return true
    }
    if ((d.repeat && pressed && was) || (!was && !pressed && typeof value === 'boolean')) return true
    const same = sameData(prev?.value, value)
    // Normally a held channel keeps its original order. Only reindex on a route change.
    let owners: Set<string> | undefined
    const list = candidates(d.channel).filter((rule, index) => {
      if (same && !rule.transform.step) return false
      if (!prev || prev.owners[index] === rule.key) return true
      return (owners ??= new Set(prev.owners)).has(rule.key)
    })
    if (pressed && !was) s.held[k]!.owners = list.map((r) => r.key)
    if (!list.length) return true
    if ((plan.routes[d.channel]?.length ?? 0) > 1) count('conflicts.resolved')
    const mappingStart = stamp()
    const touched = new Map<Action, Cause[]>(),
      pulses: Memory[] = []
    for (const rule of list) {
      const { action, mapping } = rule,
        t = mapping.trigger
      count('mapping.evaluations')
      // Multi-channel declarations explicitly share their matcher within this player.
      const key =
        t && ('channels' in t || 'channel' in t)
          ? token('', 0, rule.key)
          : token(d.sourceId, d.sourceEpoch, rule.key)
      const heldChannel = (name: string) =>
        Object.values(s.held).find((item) => item.cause.channel === name)
      const m = memory(key, action.id, e, rule)
      log({
        atUs,
        kind: 'mapping',
        channel: d.channel,
        mapping: rule.key,
        ordinal: e.ordinal,
        sourceId: d.sourceId,
        reason: rule.policy,
      })
      const causes = touched.get(action) ?? []
      touched.set(action, causes)
      causes.push(m.cause)
      const v = continuous(m, rule, rule.transform(value), atUs)
      const set = (on: boolean) => {
        m.fired = on
        m.pending = false
        m.value = on ? (action.type === 'boolean' ? true : v) : neutral(action)
      }
      const pulse = () => {
        set(true)
        pulses.push(m)
      }
      const rising = pressed && !was,
        falling = !pressed && was
      switch (t?.op) {
        case 'sequence': {
          if (!rising) break
          const matches = (m.matches ??= [])
          const next: typeof matches = []
          let success = false
          for (const candidate of matches) {
            if (candidate.start + t.us < atUs || t.channels[candidate.index] !== d.channel) continue
            if (candidate.index + 1 === t.channels.length) {
              success = true
              causes.unshift(...candidate.causes)
            } else
              next.push({
                ...candidate,
                index: candidate.index + 1,
                causes: [...candidate.causes, m.cause],
              })
          }
          if (t.channels[0] === d.channel) {
            if (t.channels.length === 1) success = true
            else next.push({ index: 1, start: atUs, causes: [m.cause] })
          }
          m.matches = success && !t.overlap ? [] : next
          m.partners = m.matches.flatMap((candidate) => candidate.causes)
          if (success) pulse()
          break
        }
        case 'simultaneous': {
          const held = t.channels.map(heldChannel)
          if (rising && held.every(Boolean) && held.every((x) => atUs - x!.atUs <= t.us)) {
            causes.splice(0, causes.length, ...held.map((x) => x!.cause))
            pulse()
          }
          break
        }
        case 'chord': {
          const other = heldChannel(t.channel)
          if (d.channel === mapping.from && rising && other) {
            m.partners = [other.cause]
            causes.unshift(other.cause)
            set(true)
          } else if (falling) {
            set(false)
            delete m.partners
          }
          break
        }
        case 'until':
          if (rising) set(d.channel === mapping.from)
          break
        case 'changed':
          pulse()
          break
        case 'up':
          set(!pressed)
          break
        case 'released':
        case 'fallingEdge':
          if (falling) pulse()
          break
        case 'entered':
        case 'exited':
        case 'crossed': {
          const up = Number(prev?.value ?? 0) < t.threshold && Number(value) >= t.threshold
          const down = Number(prev?.value ?? 0) >= t.threshold && Number(value) < t.threshold
          if ((up && t.op !== 'exited') || (down && t.op !== 'entered')) {
            m.value = true
            m.fired = true
            pulses.push(m)
          }
          break
        }
        case 'once':
          if (rising && !m.count) {
            m.count = 1
            pulse()
          }
          break
        case 'toggle':
          if (rising) set(!m.fired)
          break
        case 'hold':
        case 'every':
        case 'pulse':
        case 'repeat':
          if (rising) {
            m.pending = true
            m.due = atUs + t.us
            m.value = v
          }
          if (falling) {
            set(false)
            delete m.due
          }
          break
        case 'tap':
        case 'multiTap':
          if (rising) {
            if (m.until !== undefined && atUs > m.until) m.count = 0
            m.start = atUs
            m.until = atUs + t.us
          } else if (falling && m.start !== undefined && atUs <= m.start + t.us) {
            m.count = (m.count ?? 0) + 1
            delete m.start
            if (!('count' in t) || m.count === t.count) {
              pulse()
              m.count = 0
              delete m.until
            } else m.until = atUs + t.gapUs
          }
          break
        case 'throttle':
          if (rising && atUs >= (m.until ?? 0)) {
            pulse()
            m.until = atUs + t.us
          }
          break
        case 'debounce':
          m.due = atUs + t.us
          m.changed = value
          break
        case 'delay':
        case 'buffer':
        case 'during':
          if (rising) {
            if (t.op === 'delay') {
              m.due = atUs + t.us
              m.value = v
            } else {
              set(true)
              m.due = atUs + t.us
            }
          }
          break
        default:
          if (valid(valueChannel(action), v)) {
            m.value = v
            m.fired = !sameData(v, neutral(action))
          } else {
            log({ kind: 'error', atUs, reason: 'input.type', mapping: rule.key })
            set(false)
          }
      }
      m.held = pressed
      if (
        !m.fired &&
        !m.pending &&
        !m.held &&
        m.due === undefined &&
        !m.matches?.length &&
        m.until === undefined &&
        !m.count &&
        !m.history
      )
        delete s.memories[key]
    }
    count('mapping.duration', stamp() - mappingStart)
    for (const [a, causes] of touched) publish(a, atUs, causes, 'sample')
    for (const m of pulses) {
      m.fired = false
      m.value = false
    }
    for (const [a, causes] of touched)
      if (pulses.some((m) => m.action === a.id)) publish(a, atUs, causes, 'instant')
    return true
  }
  function due(atUs: number, closing: boolean) {
    if (!hasDeadlines) return
    const memories = Object.values(s.memories)
    const ready = closing
      ? memories
      : memories
          .filter((m) => m.due === atUs)
          .sort(
            (a, b) => (priority.get(a.rule) ?? 0) - (priority.get(b.rule) ?? 0) || a.ordinal - b.ordinal,
          )
    for (const m of ready) {
      const t = rules.get(m.rule)?.mapping.trigger
      if (!t) continue
      if (closing) {
        if (m.until === atUs) {
          delete m.until
          delete m.start
          m.count = 0
        }
        if (t.op === 'sequence' && m.matches) {
          m.matches = m.matches.filter((c) => c.start + t.us > atUs)
          m.partners = m.matches.flatMap((c) => c.causes)
        }
        continue
      }
      if (m.due !== atUs) continue
      delete m.due
      const causes = [{ ...m.cause, deadline: atUs }],
        action = actions.get(m.action)!
      const repeat = t.op === 'repeat' || t.op === 'pulse' || t.op === 'every'
      if (repeat) m.due = atUs + t.us
      m.fired = t.op === 'debounce' ? bit(m.changed) : t.op !== 'buffer' && t.op !== 'during'
      if (t.op === 'debounce') m.value = m.changed
      m.pending = false
      m.atUs = atUs
      publish(action, atUs, causes, 'deadline', false, repeat)
      if (t.op === 'delay') {
        m.fired = false
        publish(action, atUs, causes, 'instant')
      }
    }
  }
  // Recalculate continuous axes once per action after an atomic settings change.
  function refresh(changed: Set<string>, atUs: number) {
    const touched = new Map<Action, Cause[]>()
    for (const m of Object.values(s.memories)) {
      if (!changed.has(m.rule)) continue
      const rule = rules.get(m.rule)!
      const held = s.held[token(m.source, m.epoch, m.channel)]
      if (!held) continue
      const v = rule.transform(held.value)
      m.value = valid(valueChannel(rule.action), v) ? v : neutral(rule.action)
      m.weight = rule.mapping.weight ?? 1
      m.fired = !sameData(m.value, neutral(rule.action))
      const causes = touched.get(rule.action) ?? []
      causes.push(m.cause)
      touched.set(rule.action, causes)
    }
    for (const [action, causes] of touched) publish(action, atUs, causes, 'edit')
  }
  function nextDue() {
    if (!hasDeadlines) return Infinity
    let next = Infinity
    for (const m of Object.values(s.memories)) {
      const t = rules.get(m.rule)?.mapping.trigger
      next = Math.min(next, m.due ?? Infinity, m.until ?? Infinity)
      if (t?.op === 'sequence' && m.matches?.length) next = Math.min(next, m.matches[0]!.start + t.us)
    }
    return next
  }
  return { sample, invalidate, cancel, resolve, due, nextDue, count, refresh, recheck }
}
