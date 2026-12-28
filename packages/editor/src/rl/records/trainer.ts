import { z } from 'zod'
import { equal, type Source } from './files'
import { slots, tuple } from './decisions'
import type { Report } from './types'

const name = z.string().min(1).max(128)
const sha = z.string().regex(/^[a-f0-9]{64}$/)
const counter = z.uint32()
const identity = { runId: name, attemptId: name, hostId: name, trainerId: name }
const stamp = z.object({
  ...identity,
  major: z.literal(1),
  minor: counter,
  task: name,
  spaceSha: sha,
  specSha: sha,
  role: z.literal('train'),
  modelSeed: z.literal(71),
  slots: z.array(name),
  seeds: z.array(counter),
})
const end = z.object({ runId: name, attemptId: name, phase: name, files: z.record(z.string(), sha) })
const summary = z.object({
  ...identity,
  lastProduced: counter.optional(),
  buffered: counter,
  updates: counter,
})
const token = z.object({ slot: name, generation: counter, episode: counter, decision: counter })
const batch = { rowIndex: counter.max(15) }
const normalized = z.object({
  count: z.number(),
  clip: z.number(),
  epsilon: z.number(),
  meanVarianceSha: sha,
})
const selected = z.object({
  kind: z.literal('Selected'),
  ...batch,
  normalization: normalized,
  rows: z
    .array(
      z.object({
        token,
        action: counter,
        logProb: z.number(),
        value: z.number(),
        input: z.string().max(16384),
        mask: z.array(z.boolean()).length(42),
      }),
    )
    .length(4),
})
const buffered = z.object({
  kind: z.literal('Buffered'),
  ...batch,
  buffered: counter,
  rows: z.array(z.object({ token, previous: token, request: counter })).length(4),
})
const details = z.discriminatedUnion('kind', [
  selected,
  buffered,
  z.object({
    kind: z.literal('RolloutClosed'),
    buffered: z.literal(64),
    keys: z.array(token).length(64),
    normalization: normalized,
  }),
  z.object({ kind: z.literal('UpdateStarted') }),
  z.object({
    kind: z.literal('UpdateSucceeded'),
    durationMs: z.number(),
    metrics: z.record(z.string().max(64), z.number().nullable()),
  }),
  z.object({ kind: z.literal('UpdateFailed'), durationMs: z.number() }),
  z.object({ kind: z.literal('BundleVerified'), before: sha, after: sha }),
])
const event = z.intersection(
  z.object({
    ...identity,
    seq: counter.positive(),
    rolloutId: z.literal(0),
    monotonicNs: z.string().regex(/^\d+$/),
    policyRevision: counter,
    normRevision: counter,
  }),
  details,
)
export const trainerEvent = z.union([
  event,
  z.object({ kind: z.literal('Gap'), first: counter, last: counter }),
])
export type TrainerEvent = z.infer<typeof trainerEvent>
const files = ['manifest.json', 'trainer.ndjson', 'hosts.ndjson', 'trainer-end.json', 'timing.json']
type Scope = { runId: string; attemptId: string; hostId: string; session?: string }
type Meta = { task: string; spec_sha256: string; space_sha256: string }
const journal = 'editor/trainer.ndjson'
const seal = 'editor/end.json'
function validSample(encoded: string, width: number) {
  if (encoded.length !== Math.ceil((width * 4) / 3) * 4) return false
  try {
    const bytes = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0))
    const view = new DataView(bytes.buffer)
    if (bytes.length !== width * 4) return false
    for (let i = 0; i < width; i++) if (!Number.isFinite(view.getFloat32(i * 4, true))) return false
    return true
  } catch {
    return false
  }
}
const manifest = 'editor/manifest.json'

export async function trainer(src: Source, report: Report, scope: Scope, meta: Meta) {
  const check = (status: string) => report.checks.push({ label: '학습기 기록', status })
  if (!src.files.has(manifest) && !src.files.has(journal) && !src.files.has(seal)) {
    check('미기록')
    return
  }
  const initial = src.issues.length
  const owner = stamp.safeParse(src.json(manifest)).data
  if (
    !owner ||
    owner.runId !== scope.runId ||
    owner.attemptId !== scope.attemptId ||
    owner.hostId !== scope.hostId ||
    owner.spaceSha !== meta.space_sha256 ||
    owner.specSha !== meta.spec_sha256 ||
    owner.task !== meta.task ||
    !equal(owner.slots, slots) ||
    !equal(
      owner.seeds,
      Array.from({ length: 16 }, (_, i) => 101000 + i),
    )
  ) {
    src.problem(manifest, '학습기 판본·실행 범위·명세·일정 불일치')
    check('지원 안 함')
    return
  }
  const phase = ['completed', 'failed', 'interrupted'].find((key) => src.files.has(key + '.json'))
  const invalid = new Set<string>()
  if (src.files.has(seal) || (phase && !src.live)) {
    const verified = end.safeParse(src.json(seal)).data
    const present = files.filter((name) => src.files.has('editor/' + name))
    if (
      !verified ||
      verified.runId !== owner.runId ||
      verified.attemptId !== owner.attemptId ||
      verified.phase !== phase ||
      !equal(Object.keys(verified.files).sort(), present.sort())
    )
      src.problem(seal, '학습기 종료 목록 또는 판정 불일치')
    if (verified)
      for (const name of present) {
        if (verified.files[name] !== (await src.hash('editor/' + name))) {
          invalid.add(name)
          src.problem('editor/' + name, '학습기 원본 지문 불일치')
        }
      }
  }
  if (invalid.has('manifest.json') || invalid.has('hosts.ndjson')) {
    check('실행 확인 불가')
    return
  }
  const same = (e: z.infer<typeof summary> | z.infer<typeof event>) =>
    e.runId === owner.runId &&
    e.attemptId === owner.attemptId &&
    e.trainerId === owner.trainerId &&
    e.hostId === owner.hostId
  const marker = 'editor/trainer-end.json'
  const stop = summary.safeParse(src.json(marker)).data
  if (src.files.has(marker) && (!stop || !same(stop))) src.problem(marker, '학습기 종료 ID 불일치')
  if (!src.files.has(journal) && !stop?.lastProduced) {
    check(src.live ? '대기' : '미기록')
    return
  }
  if (!scope.session) {
    if (!src.live) src.problem(journal, '환경 세션 없음')
    check('대조 중')
    return
  }
  const point = new Map(report.rows.map((row) => [JSON.stringify(tuple(row)), row]))
  const conflicts = new Set<number>()
  const seen = new Map<number, z.infer<typeof event>>()
  src.lines(journal, ({ line, value, startByte, endByte }) => {
    const e = endByte - startByte <= 65536 ? event.safeParse(value).data : undefined
    if (!e || !same(e) || e.seq > 8192) {
      src.problem(journal, '학습기 사건 형식·출처 불일치', line)
      return
    }
    const old = seen.get(e.seq)
    if (old && !equal(old, e)) {
      conflicts.add(e.seq)
      src.problem(journal, '사건 순번 충돌 · ' + e.seq, line)
      return
    }
    seen.set(e.seq, e)
  })
  for (const seq of conflicts) seen.delete(seq)
  let last = 0
  const gap = (first: number, end: number) => {
    report.trainer.push({ kind: 'Gap', first, last: end })
    src.problem(journal, '학습기 사건 누락 · ' + first + '~' + end)
  }
  let updates = 0
  const included: z.infer<typeof token>[] = []
  for (const [seq, e] of [...seen.entries()].sort(([a], [b]) => a - b)) {
    if (seq > last + 1) gap(last + 1, seq - 1)
    last = seq
    let ok = true
    if (e.kind === 'Selected') {
      ok =
        e.normRevision === e.rowIndex + 1 &&
        e.policyRevision === 0 &&
        e.rows.every((r, i) => {
          const before = point.get(JSON.stringify(tuple(r.token)))
          const after = point.get(JSON.stringify(tuple({ ...r.token, decision: r.token.decision + 1 })))
          return (
            r.token.slot === slots[i] &&
            before &&
            equal(r.mask, before.event.point.mask) &&
            r.mask[r.action] &&
            (!after || after.event.action === r.action) &&
            r.token.generation === 1 + Math.floor(e.rowIndex / 4) &&
            r.token.decision === e.rowIndex % 4 &&
            validSample(r.input, report.fields.length)
          )
        })
    } else if (e.kind === 'Buffered') {
      ok =
        e.normRevision === e.rowIndex + 2 &&
        e.policyRevision === 0 &&
        e.buffered === (e.rowIndex + 1) * 4 &&
        e.rows.every((r, i) => {
          const row = point.get(JSON.stringify(tuple(r.token)))
          return (
            row &&
            row.before &&
            row.request === r.request &&
            row.generation === 1 + Math.floor(e.rowIndex / 4) &&
            row.decision === 1 + (e.rowIndex % 4) &&
            r.token.slot === slots[i] &&
            equal(r.previous, { ...r.token, decision: r.token.decision - 1 })
          )
        })
      if (ok) included.push(...e.rows.map((r) => r.token))
    } else if (e.kind === 'RolloutClosed') {
      ok = equal(e.keys, included)
    } else if (e.kind === 'BundleVerified') {
      const model = z.object({ before: sha, after: sha }).safeParse(src.json('run/train.json')).data
      ok = (!model && src.live) || (!!model && e.before === model.before && e.after === model.after)
    } else if (e.kind === 'UpdateSucceeded') {
      ok = e.policyRevision === 1 && e.normRevision === 17 && updates === 0
      if (ok) updates++
    }
    if (!ok) {
      if (!src.live) {
        src.problem(journal, '결정 또는 수집 묶음 불일치 · ' + seq)
        report.trainer.push({ kind: 'Gap', first: seq, last: seq })
      }
      continue
    }
    report.trainer.push(e)
  }
  if (stop && same(stop) && stop.lastProduced !== undefined) {
    if (stop.lastProduced > last) gap(last + 1, stop.lastProduced)
    if (stop.lastProduced < last || stop.buffered !== included.length || stop.updates !== updates)
      src.problem(marker, '수집·갱신·마지막 순번 불일치')
  } else if (!src.live) src.problem(marker, '마지막 사건 이후 확인 불가')
  check(src.issues.length === initial ? '확인 ' + seen.size + '건' : '검증 미완료')
}
