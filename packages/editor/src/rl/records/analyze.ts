import { z } from 'zod'
import { Source, equal, required } from './files'
import { emptyReport } from './report'
import { readTraining } from './training'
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
const run = z.object({ id, files: z.record(z.string(), hash), report: z.unknown() })

// A task name in a user file is not an adapter. Only registered, bundled readers
// may process a legacy package, and only after the manifest and space were checked.
// Both revisions share the wire schema. The latter adds a passive simulation tick observer.
const readers = new Map([
  ['b1fcb9df59d75316cb3c039bb48e83b32c8784feec39971b07a5ffeb18e15d60', () => import('./spellimals')],
  ['1a123c78d548fb2828bb6058f349b3e602ac15c39236ad53515891fdbe90ece2', () => import('./spellimals')],
])

export async function analyze(files: Map<string, Uint8Array>, options: Options = {}): Promise<Report> {
  const src = new Source(files, !!options.live)
  if (src.files.has('training.json')) return readTraining(src)
  const meta = inputs.safeParse(src.json('inputs.json')).data
  const done = run.safeParse(src.json('completed.json')).data
  const failed = src.files.has('failed.json'),
    stopped = src.files.has('interrupted.json')
  const report = emptyReport(src, meta?.id, meta?.task)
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
  const load = readers.get(meta.spec_sha256)
  const adapter = load && meta.purpose === 'check' ? await load() : undefined
  if (!adapter || !adapter.accepts(description)) {
    check('과제별 해석', '지원 안 함')
    report.status = '일반 표'
    if (done) src.problem('spec/spec.json', '설치된 게임의 지문 또는 실행 목적이 다릅니다.')
    return finish()
  }
  await adapter.inspect(src, report, meta, options)
  return finish()
}
