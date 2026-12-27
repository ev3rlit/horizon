import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { store, submissions, type Attempt, type Capture } from '../../submissions.js'
import { limits, solutionFile } from '../tasks.js'
import { meter, type openCodex } from './codex.mts'
import { parse, prompt, workspace, type Exchange } from './actions.mts'
import type { Trial } from './release.mts'
import type { Copy } from './build.mts'

type Channel = Awaited<ReturnType<typeof openCodex>>
type Receipt = ReturnType<typeof meter>['settle']
type Observation = Awaited<ReturnType<ReturnType<typeof workspace>['observe']>>
export type Event = (
  | { kind: 'start'; trial: Trial; start: string; base: string; settings: Channel['settings'] }
  | { kind: 'capture'; sample: Capture }
  | { kind: 'request'; reservation: { spent: number; reserved: number; cap: number }; prompt: string }
  | { kind: 'reply'; tokens: ReturnType<Receipt>; total: number; text: string | null }
  | { kind: 'observation'; detail: Observation }
  | { kind: 'invalid' }
  | { kind: 'end'; reason: Attempt['reason']; error: string | null; total: number | null }
) & { atMs: number }
export function append(file: string, event: Event, first = false) {
  writeFileSync(file, JSON.stringify(event) + '\n', {
    flag: first ? 'wx' : 'a',
    flush: true,
    mode: 0o600,
  })
}

/** This is the only writer. No executable sees the submission directory. The
 * contents cannot change between seal() and the monotonic timestamp. */
export function recorder(
  space: ReturnType<typeof submissions>,
  now: () => number,
  log: (event: Event) => void,
) {
  let due = limits.periodMs
  let seq = 0
  let last: Capture | undefined
  function capture(final = false) {
    const start = now()
    if (start >= limits.wallMs || (!final && start < due)) return
    while (due + limits.periodMs <= start) {
      const sample: Capture = {
        state: 'gap',
        reason: 'missed period',
        atMs: start,
        dueMs: due,
        seq: ++seq,
        final: false,
      }
      log({ kind: 'capture', sample, atMs: start })
      due += limits.periodMs
    }
    const sealed = space.seal()
    const atMs = now()
    if (atMs >= limits.wallMs) return
    if (
      final &&
      last &&
      atMs === last.atMs &&
      last.state === 'sealed' &&
      sealed.state === 'sealed' &&
      last.bundle === sealed.bundle
    )
      return last.atMs
    const dueMs = due <= atMs ? due : null
    const sample: Capture = { ...sealed, seq: ++seq, atMs, dueMs, final }
    if (dueMs !== null) due += limits.periodMs
    last = sample
    log({ kind: 'capture', sample, atMs })
    return atMs
  }
  return { capture, next: () => due }
}
export function reconstruct(events: Event[]): Attempt {
  const start = events.at(0),
    end = events.at(-1)
  if (start?.kind !== 'start' || end?.kind !== 'end') throw Error('Unfinished event log')
  const samples = events.flatMap((e) => (e.kind === 'capture' ? [{ ...e.sample }] : []))
  const tail = samples.at(-1)
  if (end.reason === 'finished' && tail && tail.atMs === end.atMs) tail.final = true
  if (
    samples.some(
      (s, i) =>
        s.seq !== i + 1 ||
        s.atMs >= limits.wallMs ||
        (s.final && (s !== tail || end.reason !== 'finished' || s.atMs !== end.atMs)),
    )
  )
    throw Error('Invalid sample sequence')
  return {
    attemptId: start.trial.attemptId,
    wallMs: limits.wallMs,
    reason: end.reason,
    endMs: end.atMs,
    samples,
  }
}

export async function runSession(
  dir: string,
  trial: Trial,
  copy: Copy,
  agent: Channel,
  signal: AbortSignal,
) {
  const events = join(dir, trial.attemptId + '.jsonl')
  const objects = join(dir, 'objects')
  const archive = store(objects)
  const space = submissions(objects, new Map(), solutionFile)
  const tools = workspace(trial.task, copy, space)
  const budget = meter()
  const history: Exchange[] = []
  const log = (e: Event) => append(events, e)
  const epoch = performance.now()
  const now = () => Math.floor(performance.now() - epoch)
  const { capture, next } = recorder(space, now, log)
  const fail = (reason: Attempt['reason'], error: string | null = null) => ({
    reason,
    atMs: now(),
    error,
  })
  function limit() {
    if (now() >= limits.wallMs) return fail('timeout')
    if (budget.total() === limits.tokens) return fail('budget')
    if (signal.aborted) return fail('cancelled')
  }
  const terminate = () => agent.close()
  const deadline = setTimeout(terminate, limits.wallMs)
  signal.addEventListener('abort', terminate, { once: true })
  let timer: ReturnType<typeof setTimeout> | undefined
  function tick() {
    if (limit()) return
    capture()
    if (next() < limits.wallMs) timer = setTimeout(tick, Math.max(1, next() - now()))
  }
  async function actions() {
    let first = true
    for (;;) {
      if (limit()) return limit()!
      if (!budget.available()) return fail('budget', 'Not enough for the next worst-case reservation')
      if (!first) await agent.quota()
      first = false
      if (limit()) return limit()!
      capture()
      const input = prompt(trial.task, history, now(), budget.total()!)
      const ref = archive.put(Buffer.from(input))
      if (limit()) return limit()!
      log({ kind: 'request', reservation: budget.reserve(), prompt: ref, atMs: now() })
      if (limit()) return limit()!
      const reply = await agent.sample(input, Math.max(1, limits.wallMs - now()))
      const tokens = budget.settle(reply)
      log({ kind: 'reply', tokens, total: budget.total()!, text: reply.text, atMs: now() })
      if (limit()) return limit()!
      const batch = parse(reply.text)
      if (!batch.length) {
        log({ kind: 'invalid', atMs: now() })
        history.push({
          action: null,
          response: 'No valid actions received. Send only the actions JSON object.',
        })
      }
      for (const action of batch) {
        if (limit()) return limit()!
        if (action.op === 'finish') {
          const atMs = capture(true)
          return atMs === undefined
            ? fail('timeout')
            : { reason: 'finished' as const, atMs, error: null }
        }
        capture()
        if (limit()) return limit()!
        const detail = await tools.observe(action, limits.wallMs - now())
        if (limit()) return limit()!
        log({ kind: 'observation', detail, atMs: now() })
        history.push({ action, response: detail.response })
      }
    }
  }
  append(
    events,
    {
      kind: 'start',
      trial,
      start: new Date().toISOString(),
      atMs: 0,
      base: space.base,
      settings: agent.settings,
    },
    true,
  )
  tick()
  try {
    const end = await actions().catch((e) => limit() ?? fail('infraError', String(e).slice(0, 360)))
    log({ ...end, kind: 'end', total: budget.total() })
    return end
  } finally {
    clearTimeout(deadline)
    clearTimeout(timer)
    signal.removeEventListener('abort', terminate)
    terminate()
  }
}
