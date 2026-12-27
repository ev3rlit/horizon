import { z } from 'zod'
import { trainer } from './trainer'
import { compare } from './comparison'
import { space } from '../../../../../examples/spellimals/learning/task'
import { Source, equal, required } from './files'
import { decisions, slots, verifyTransitions } from './decisions'
import type { Options, Report } from './types'

const hash = z.string().regex(/^[0-9a-f]{64}$/)
const id = z.string().min(1).max(128)
const unique = (list: string[]) => new Set(list).size === list.length
const names = z.array(id).nonempty().refine(unique)
const labels = z.object({
  protocol: z.literal(1),
  task: id,
  fields: names,
  seats: z
    .array(z.object({ name: id, actions: names }))
    .nonempty()
    .refine((s) => unique(s.map((v) => v.name))),
})
const inputs = z.object({ id, task: id, space_sha256: hash, spec_sha256: hash, purpose: id })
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
const run = z.object({ id, files: z.record(z.string(), hash), report: z.unknown() })
// Pin the exact declaration of the game whose rules are bundled with the viewer.
// A regression compares this with the Node generator without importing it here.
const installed = 'b1fcb9df59d75316cb3c039bb48e83b32c8784feec39971b07a5ffeb18e15d60'

export async function analyze(files: Map<string, Uint8Array>, options: Options = {}): Promise<Report> {
  const src = new Source(files, !!options.live)
  const meta = inputs.safeParse(src.json('inputs.json')).data
  const done = run.safeParse(src.json('completed.json')).data
  const failed = src.files.has('failed.json'),
    stopped = src.files.has('interrupted.json')
  const report: Report = {
    runId: meta?.id ?? '',
    task: meta?.task ?? '',
    status: src.live ? '작성 중' : '판정 불가',
    fields: [],
    seats: [],
    rows: [],
    issues: src.issues,
    checks: [],
    trainer: [],
    counts: { preparations: 0, steps: 0, tails: 0, terminals: 0, attempts: 0, recoveries: 0 },
    comparison: { probes: [], changed: 0, scores: [], fork: [], modelVerified: false },
  }
  const check = (label: string, status: string) => report.checks.push({ label, status })
  const complete = src.files.has('completed.json')
  if (Number(failed) + Number(stopped) + Number(complete) > 1)
    src.problem('completed.json', '완료·실패·중단 판정 충돌')
  for (const file of ['failed.json', 'interrupted.json']) {
    if (src.files.has(file) && z.object({ id }).safeParse(src.json(file)).data?.id !== meta?.id)
      src.problem(file, '실행 ID 불일치')
  }
  const finish = () => {
    if (report.issues.length) report.status = '검증 미완료'
    else if (stopped) report.status = '중단'
    else if (failed) report.status = '실패'
    else if (done) report.status = '완료'
    return report
  }
  if (!meta) {
    src.problem('inputs.json', '실행과 지문 확인 불가')
    return finish()
  }
  if (complete) {
    if (!done || done.id !== meta.id || !equal(done.report, src.json('run/train.json')))
      src.problem('completed.json', '실행 ID 또는 훈련 보고서 불일치')
    let matches = 0
    if (!done || !equal(Object.keys(done.files).sort(), [...required].sort()))
      src.problem('completed.json', '완료 목록의 경로 불일치')
    for (const name of required) {
      const expected = done?.files[name]
      if (!expected || expected !== (await src.hash(name)))
        src.problem(name, '완료 목록과 파일 지문 불일치')
      else matches++
    }
    check('완료 목록', matches + ' / ' + required.length)
  } else check('완료 목록', src.live ? '대기' : '자료 없음')
  const description = labels.safeParse(src.json('spec/space.json')).data
  const spec = z
    .object({ task: id, space_sha256: hash, game_sha256: hash, mask: z.literal('true=allowed') })
    .safeParse(src.json('spec/spec.json')).data
  if (
    !description ||
    !spec ||
    description.task !== meta.task ||
    spec.task !== meta.task ||
    spec.space_sha256 !== meta.space_sha256 ||
    (await src.hash('spec/space.json')) !== meta.space_sha256 ||
    (await src.hash('spec/spec.json')) !== meta.spec_sha256
  ) {
    if (!src.live || src.files.has('spec/spec.json'))
      src.problem('spec/spec.json', '명세·공간·과제 지문 불일치')
    check('명세', src.issues.length ? '불일치' : '대기')
    return finish()
  }
  report.fields = description.fields
  report.seats = description.seats.map((s) => ({ name: s.name, actions: s.actions.length }))
  check('명세', '일치')
  if (meta.spec_sha256 !== installed || !equal(description, space) || meta.purpose !== 'check') {
    check('과제별 해석', '지원 안 함')
    report.status = '일반 표'
    if (done) src.problem('spec/spec.json', '설치된 게임의 지문 또는 실행 목적이 다릅니다.')
    return finish()
  }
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
    description.fields.length,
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
  return finish()
}
