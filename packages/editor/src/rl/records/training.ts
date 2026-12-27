import { z } from 'zod'
import type { Step, TrainingHistory } from '../platform/types'
import type { Source } from './files'
import { emptyReport } from './report'

// Portable, read-only history. A file cannot declare a decoder, a service, a
// command or model contents. Checkpoints name observations in the run only.
const label = z
  .string()
  .min(1)
  .max(128)
  .refine((s) => !!s.trim())
const count = z.int().nonnegative()

// Validate the length before traversing an untrusted JSON array. Stop at the
// first invalid item instead of retaining a diagnostic for every bad element.
function list<T>(schema: z.ZodType<T>, limit: number) {
  return z.custom<T[]>(
    (v) => Array.isArray(v) && v.length <= limit && v.every((item) => schema.safeParse(item).success),
  )
}

const agent = z.strictObject({
  name: label,
  action: count.optional(),
  mask: z
    .custom<boolean[]>(
      (v) =>
        Array.isArray(v) && v.length > 0 && v.length <= 65536 && v.every((x) => typeof x === 'boolean'),
    )
    .optional(),
})
const step = z.strictObject({
  key: label,
  sessionRef: label,
  slot: label,
  generation: count,
  episode: count,
  decision: z.int().positive(),
  reward: z.number(),
  terminal: z.boolean(),
  reason: label.optional(),
  worker: count.optional(),
  ticks: count.optional(),
  observation: z
    .custom<number[]>((v) => Array.isArray(v) && v.length <= 65536 && v.every(Number.isFinite))
    .optional(),
  agents: list(agent, 256).optional(),
})
const metric = z.strictObject({
  step: count,
  values: z.custom<Record<string, number>>((v) => {
    if (v === null || typeof v !== 'object' || Array.isArray(v)) return false
    const names = Object.keys(v)
    return (
      names.length > 0 &&
      names.length <= 256 &&
      names.every(
        (name) =>
          !['__proto__', 'constructor', 'prototype'].includes(name) &&
          label.safeParse(name).success &&
          Number.isFinite(Reflect.get(v, name)),
      )
    )
  }),
})
const checkpoint = z.strictObject({ id: label, step: count, label: label.optional() })
const history = z.strictObject({
  kind: z.literal('everlight.training'),
  version: z.literal(1),
  runId: label,
  task: label,
  fields: list(label, 65536).refine((names) => new Set(names).size === names.length),
  steps: z.custom<unknown[]>((v) => Array.isArray(v) && v.length <= 100000),
  metrics: list(metric, 100000).optional(),
  checkpoints: list(checkpoint, 4096).optional(),
  elapsedMs: z.number().positive().optional(),
  buffered: count.optional(),
  updates: count.optional(),
})

// Commit order may interleave slots, sessions and episodes. A complete
// transition chain is required for a reported episode return to be meaningful.
function readSteps(rows: unknown[], width: number): Step[] {
  const keys = new Set<string>()
  const last = new Map<string, Step>()
  return rows.map((row, index) => {
    const { data: item } = step.safeParse(row)
    const error = (detail: string) => Error('training.json · 스텝 ' + (index + 1) + ' · ' + detail)
    if (!item) throw error('형식 또는 값 범위 오류')
    if (keys.has(item.key)) throw error('스텝 키 중복')
    keys.add(item.key)
    const key = JSON.stringify([item.sessionRef, item.slot, item.generation, item.episode])
    const previous = last.get(key)
    if (previous?.terminal || item.decision !== (previous?.decision ?? 0) + 1)
      throw error('에피소드 순서 오류')
    last.set(key, item)
    if (item.observation && item.observation.length !== width) throw error('관측 필드 수 불일치')
    const names = new Set<string>()
    for (const { name, action, mask } of item.agents ?? []) {
      if (names.has(name)) throw error('에이전트 이름 중복')
      names.add(name)
      if (action !== undefined && mask && !mask[action]) throw error('허용되지 않은 행동')
    }
    return item
  })
}

export function readTraining(src: Source) {
  if (src.files.size !== 1) throw Error('training.json과 다른 실행 기록은 별도 폴더에 두세요.')
  const { data } = history.safeParse(src.json('training.json'))
  if (!data) throw Error('training.json의 형식과 판본을 확인하세요.')
  const { runId, task, fields, steps, kind, version, ...extras } = data
  const { metrics, checkpoints, buffered } = extras
  if (buffered !== undefined && buffered > steps.length)
    throw Error('training.json · 버퍼 수가 스텝 수를 초과했습니다.')
  if (metrics?.some((m, i) => m.step > steps.length || (i > 0 && m.step < metrics[i - 1].step)))
    throw Error('training.json · 지표의 스텝 범위 또는 순서가 잘못됐습니다.')
  if (
    checkpoints &&
    (new Set(checkpoints.map((c) => c.id)).size !== checkpoints.length ||
      checkpoints.some((c) => c.step > steps.length))
  )
    throw Error('training.json · 체크포인트 ID 또는 스텝 범위가 잘못됐습니다.')

  const training: TrainingHistory = { steps: readSteps(steps, fields.length), ...extras }
  const report = emptyReport(src, runId, task)
  report.fields = fields
  report.training = training
  report.counts.steps = steps.length
  report.counts.terminals = training.steps.filter((row) => row.terminal).length
  report.checks.push({ label: kind + ' v' + version, status: '형식 확인' })
  // A locally supplied snapshot says nothing about the trainer's final status.
  report.status = src.live ? '작성 중' : '저장된 기록'
  return report
}
