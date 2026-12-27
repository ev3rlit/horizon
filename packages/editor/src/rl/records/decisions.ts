import { z } from 'zod'
import { decision } from '../../../../../examples/spellimals/cards'
import { journal, resume } from '../../../../../examples/spellimals/journey'
import { createLease, type JourneyEvent } from '../../../../../examples/spellimals/learning/task'
import { equal, type Source } from './files'
import type { DecisionRow, Token } from './types'

const count = z.uint32()
const token = z.strictObject({
  slot: z.string().min(1).max(128),
  generation: count,
  episode: count,
  decision: count,
})
const event = z.object({
  seed: count,
  round: z.int().min(1).max(5),
  tailReset: z.boolean(),
  log: journal,
  party: z.unknown(),
  verdict: z.strictObject({
    outcome: z.enum(['dawn', 'dusk', 'draw']),
    damage: z.tuple([count, count]),
    frame: count,
  }),
  action: count.optional(),
  choice: decision.optional(),
  hand: z.array(z.string()).optional(),
  reasons: z.array(z.string()).optional(),
  point: z.strictObject({
    observation: z.array(z.number()),
    mask: z.array(z.boolean()),
    reward: z.number(),
    ticks: count,
    atUs: z.int().nonnegative(),
    reason: z.enum(['initial', 'decision', 'victory', 'defeat', 'draw']),
  }),
})
const rowShape = z.object({
  session: z.string().min(1).max(256),
  request: count.positive(),
  slot: z.string(),
  token,
  previous: token,
  address: z.object({ worker: count }).optional(),
  event,
  recoveryOf: z.string().optional(),
})
type Scope = {
  sourceRef: string
  runId: string
  role: string
  attemptId: string
  hostId: string
  session?: string
}
export const tuple = (t: Token) => [t.slot, t.generation, t.episode, t.decision]
export const slots = ['A', 'B', 'C', 'D']
export function decisions(
  source: Source,
  file: string,
  scope: Scope,
  width: number,
  actions: number,
  replay: boolean,
) {
  const rows: DecisionRow[] = []
  const previous = new Map<string, DecisionRow>()
  let session = scope.session
  let recoveries = 0
  const stage = scope.role === 'train'
  const baseSeed = stage ? 101000 : 110000
  const prefix = [scope.sourceRef, scope.runId, scope.role, scope.attemptId, scope.hostId, 's1']
  const leases = new Map<string, ReturnType<typeof createLease>>()
  let emitted: JourneyEvent | undefined
  let replayMismatch = false
  try {
    source.lines(file, ({ line, startByte, endByte, value }) => {
      const parsed = rowShape.safeParse(value)
      const fail = (message: string) => source.problem(file, message, line)
      if (!parsed.success) return fail('행 형식 · ' + parsed.error.issues[0]?.path.join('.'))
      const r = parsed.data
      if (r.recoveryOf) {
        recoveries++
        return
      }
      const t = r.token,
        e = r.event,
        p = e.point
      const mark = tuple(t).join('/')
      if (session !== undefined && session !== r.session) return fail(mark + ' · 다른 세션')
      const s = slots.indexOf(t.slot)
      if (s < 0 || t.slot !== r.slot || t.slot !== r.previous.slot) return fail(mark + ' · 슬롯 불일치')
      const last = previous.get(t.slot)
      if (last && last.request >= r.request) return fail(mark + ' · 중복 또는 역순')
      const prev = last ? tuple(last) : [t.slot, 0, 0, 0]
      if (!equal(tuple(r.previous), prev))
        return fail(
          mark +
            ' · 선택 전 정보 없음 · previous ' +
            tuple(r.previous).join('/') +
            ' ≠ ' +
            prev.join('/'),
        )
      const reset = t.decision === 0
      const g = r.previous.generation + Number(reset)
      if (
        t.generation !== g ||
        t.episode !== r.previous.episode + Number(reset) ||
        (!reset && (!last || t.decision !== last.decision + 1)) ||
        (reset && last && last.decision !== 4) ||
        t.decision + 1 !== e.round
      )
        return fail(mark + ' · 결정 순서 불일치')
      const tail = stage && g === 5
      if (
        g > (stage ? 5 : 1) ||
        tail !== e.tailReset ||
        (tail && !reset) ||
        e.seed !== baseSeed + s + 4 * (tail ? 0 : g - 1)
      )
        return fail(mark + ' · 시드 또는 마지막 초기화 일정 불일치')
      if (
        p.observation.length !== width ||
        p.mask.length !== actions ||
        p.mask.some(Boolean) !== t.decision < 4 ||
        e.log.turns.length !== t.decision ||
        e.log.seed !== e.seed
      )
        return fail(mark + ' · 관측·마스크 또는 로그 길이 불일치')
      if (reset) {
        if (
          e.action !== undefined ||
          e.choice ||
          e.hand ||
          e.reasons ||
          p.reason !== 'initial' ||
          p.reward ||
          p.ticks ||
          p.atUs
        )
          return fail(mark + ' · 잘못된 초기화')
      } else {
        if (
          e.action === undefined ||
          !last!.event.point.mask[e.action] ||
          !e.hand ||
          e.reasons?.length !== actions ||
          !e.choice
        )
          return fail(mark + ' · 직전 마스크에서 허용되지 않은 행동 또는 선택 누락')
        if (
          !equal(e.log.turns.slice(0, -1), last!.event.log.turns) ||
          !equal(e.log.turns.at(-1), { ...last!.event.verdict, choice: e.choice })
        )
          return fail(mark + ' · 선택 접두부 불일치')
        if (
          p.ticks !== e.verdict.frame ||
          p.atUs <= last!.event.point.atUs ||
          t.decision < 4 !== (p.reason === 'decision')
        )
          return fail(mark + ' · 전투 시간 또는 종료 불일치')
      }
      let current: JourneyEvent
      try {
        const { party } = resume(e.log)
        if (!equal(party, e.party)) return fail(mark + ' · 선택 후 무리 불일치')
        current = { ...e, party }
      } catch {
        return fail(mark + ' · 게임 기록 해석 실패')
      }
      if (replay) {
        let lease = leases.get(t.slot)
        if (!lease) {
          lease = createLease((v) => {
            emitted = v
          })
          leases.set(t.slot, lease)
        }
        try {
          emitted = undefined
          if (reset) lease.reset(e.seed)
          else lease.step([e.action!])
          if (!equal(JSON.parse(JSON.stringify(emitted)), e)) throw Error()
        } catch {
          replayMismatch = true
          return fail(mark + ' · 전투 재생 불일치')
        }
      }
      session ??= r.session
      const row: DecisionRow = {
        ...t,
        key: JSON.stringify([...prefix, ...tuple(t)]),
        sessionRef: 's1',
        request: r.request,
        worker: r.address?.worker,
        line,
        startByte,
        endByte,
        event: current,
        before: reset ? undefined : last?.event,
      }
      rows.push(row)
      previous.set(t.slot, row)
    })
  } finally {
    for (const lease of leases.values()) lease.close()
  }
  return { rows, recoveries, replayMismatch }
}

const transition = token.extend({
  seed: count,
  request: count,
  ticks: count,
  atUs: z.int().nonnegative(),
  reason: z.string(),
  reward: z.number(),
})
export function verifyTransitions(src: Source, steps: DecisionRow[]) {
  const file = 'run/transitions.json'
  const parsed = z.array(transition).safeParse(src.json(file))
  if (!parsed.success) {
    src.problem(file, 'Python 전이 형식 또는 파일 누락')
    return 0
  }
  const expected = new Map(steps.map((r) => [JSON.stringify(tuple(r)), r]))
  let matches = 0
  for (const [i, t] of parsed.data.entries()) {
    const key = JSON.stringify(tuple(t))
    const row = expected.get(key)
    if (!row) {
      src.problem(file, key + ' · 중복 또는 대응 행 없음', i + 1)
      continue
    }
    expected.delete(key)
    const point = row.event.point
    const fields = {
      request: row.request,
      seed: row.event.seed,
      ticks: point.ticks,
      atUs: point.atUs,
      reason: point.reason,
      reward: point.reward,
    }
    const mismatch = (Object.keys(fields) as (keyof typeof fields)[]).find((k) => fields[k] !== t[k])
    if (mismatch)
      src.problem(
        file,
        key + ' · ' + mismatch + ' 기대 ' + fields[mismatch] + ' 실제 ' + t[mismatch],
        i + 1,
      )
    else matches++
  }
  for (const key of expected.keys()) src.problem(file, key + ' · Python 전이 누락')
  return matches
}
