import { z } from 'zod'
import { trainer } from './trainer'
import { compare } from './comparison'
import { space, type JourneyEvent } from '../../../../../examples/spellimals/learning/task'
import { equal, type Source } from './files'
import { decisions, slots, verifyTransitions } from './decisions'
import type { Options, Report, Token } from './types'

export type DecisionRow = Token & {
  key: string
  sessionRef: string
  request: number
  worker?: number
  event: JourneyEvent
  before?: JourneyEvent
  line: number
  startByte: number
  endByte: number
}
export type Comparison = {
  probes: {
    index: number
    matchingKeys?: string[]
    seed: number
    round: number
    before: number
    after: number
    beforeLabel: string
    afterLabel: string
  }[]
  changed: number
  modelVerified: boolean
  scores: { label: string; wins: number; draws: number; losses: number; total: number; reward: number }[]
  fork: { actions: number[]; reward: number }[]
}
const hash = z.string().regex(/^[0-9a-f]{64}$/)
const id = z.string().min(1).max(128)
const train = z.object({
  modelSeed: z.number(),
  session: id,
  mode: id,
  episodes: z.number(),
  schedule: z.unknown(),
  tailReset: z.array(id),
  transitions: z.number(),
  observations: z.number(),
  before: hash,
  after: hash,
})

export const accepts = (description: unknown) => equal(description, space)

export async function inspect(
  src: Source,
  report: Report,
  meta: { id: string; task: string; spec_sha256: string; space_sha256: string },
  options: Options,
) {
  report.adapter = 'spellimals'
  const complete = src.files.has('completed.json')
  const check = (label: string, status: string) => report.checks.push({ label, status })
  const training = train.safeParse(src.json('run/train.json')).data
  const manifest = z
    .object({ attemptId: id, hostId: id.optional(), runId: id.optional() })
    .safeParse(src.json('editor/manifest.json')).data
  const scope = {
    sourceRef: options.sourceRef ?? crypto.randomUUID(),
    runId: meta.id,
    role: 'train',
    attemptId: options.attemptId ?? manifest?.attemptId ?? 'legacy',
    hostId: options.hostId ?? manifest?.hostId ?? 'legacy',
    session: training?.session,
  }
  if (manifest?.runId && manifest.runId !== meta.id)
    src.problem('editor/manifest.json', '실행 ID 불일치')
  src.lines('editor/hosts.ndjson', ({ value, line }) => {
    const event = z
      .object({ kind: id, runId: id, attemptId: id, session: id, hostId: id })
      .safeParse(value).data
    if (
      !event ||
      event.runId !== meta.id ||
      (scope.attemptId !== 'legacy' && scope.attemptId !== event.attemptId) ||
      (scope.hostId !== 'legacy' && scope.hostId !== event.hostId) ||
      (scope.session && event.session !== scope.session)
    )
      src.problem('editor/hosts.ndjson', '실행·시도·호스트·세션 불일치', line)
    else {
      scope.hostId = event.hostId
      scope.attemptId = event.attemptId
      scope.session = event.session
    }
  })
  const filename = 'run/records.ndjson'
  const before = src.issues.length
  const { rows, recoveries, replayMismatch } = decisions(
    src,
    filename,
    scope,
    report.fields.length,
    report.seats[0].actions,
    !!options.replay,
  )
  report.rows = rows
  report.counts.recoveries = recoveries
  const steps = rows.filter((r) => r.decision > 0)
  const { counts } = report
  counts.steps = steps.length
  counts.terminals = steps.filter((r) => r.decision === 4).length
  counts.tails = rows.filter((r) => r.event.tailReset).length
  counts.preparations = rows.length - steps.length - counts.tails
  src.lines(filename + '.attempts.ndjson', () => {
    counts.attempts++
  })
  check('행 구조', before === src.issues.length ? '일치' : '불일치')
  check('게임 재생', !options.replay ? '미검사' : replayMismatch ? '불일치' : rows.length + '행 일치')
  if (complete || training) {
    const plan = Object.fromEntries(
      slots.map((s, i) => [s, [0, 1, 2, 3].map((k) => 101000 + i + 4 * k)]),
    )
    if (
      !training ||
      training.modelSeed !== 71 ||
      training.mode !== 'smoke' ||
      training.episodes !== 16 ||
      training.transitions !== 64 ||
      training.observations !== 68 ||
      !equal(training.tailReset, slots) ||
      !equal(training.schedule, plan)
    )
      src.problem('run/train.json', '훈련 일정 불일치')
    for (const slot of slots)
      if (!rows.some((r) => r.slot === slot && r.event.tailReset))
        src.problem(filename, slot + ' · 슬롯 또는 마지막 초기화 누락')
    check('예정 전이', steps.length + ' / 64')
    check('마지막 초기화', counts.tails + ' / 4')
    check('Python 전이', verifyTransitions(src, steps) + ' / 64')
  }
  await trainer(src, report, scope, meta)
  if (complete && training) await compare(src, report, scope, meta, training, !!options.replay)
}
