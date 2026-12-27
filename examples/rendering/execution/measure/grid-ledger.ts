import assert from 'node:assert/strict'
import { readdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs'
import {
  apis,
  audit,
  decide,
  jobs,
  stages,
  type Api,
  type Job,
  type Stage,
  type Result,
} from './grid-audit'
import { root, sha } from './grid-record'
import type { GridFrame } from './grid-scene'
export const file = (name: string) => root + '/' + name
export const read = (path: string) => readFileSync(path, 'utf8')
export const json = (path: string) => JSON.parse(read(path))
export const once = (path: string, value: unknown) =>
  writeFileSync(path, JSON.stringify(value) + '\n', { flag: 'wx' })
export const raw = (job: Job) => file(job.name + '.jsonl')
export const issued = (job: Job) => file(job.name + '.start.json')
export const done = (job: Job) => file(job.name + '.done.json')
export const guard = (api: Api, stage: Stage) => file(api + '-' + stage + '.guard.json')
export const candidates = stages.flatMap((stage) => apis.flatMap((api) => jobs(api, stage)))
export function readResult(job: Job) {
  const result = json(done(job)),
    text = read(raw(job))
  assert.equal(result.sha256, sha(text))
  const records = text
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as GridFrame)
  const meta = json(issued(job))
  assert.deepEqual(job, meta.job)
  assert(
    records.every((row) =>
      row.timing.individual.every(
        (r) =>
          r.run === meta.key.run &&
          r.session === meta.key.session &&
          r.generation === meta.key.generation &&
          r.displayGeneration === meta.generation,
      ),
    ),
  )
  const calculated = audit(job, records)
  assert.deepEqual(result.summary, calculated)
  return calculated
}
export function ledger() {
  const files = readdirSync(root).filter((p) => p.endsWith('.start.json'))
  const charges = candidates.filter((j) => existsSync(issued(j)))
  if (files.length !== charges.length || files.length > 72) throw Error('budget')
  return charges
}
export function report() {
  const charges = ledger()
  const completed = charges.filter((job) => existsSync(done(job)))
  const partial = charges.filter((job) => !existsSync(done(job))).map((job) => job.name)
  const summaries = completed.map(readResult)
  const decisions = apis.map((api) => {
    const chosen = summaries.filter((s) => s.api === api)
    const comparisons = []
    for (const stage of ['vertex', 'indexed'] as const) {
      if (chosen.filter((r) => r.stage === stage).length === 12)
        comparisons.push({ stage, ...decide(api, stage, summaries) })
    }
    return { api, comparisons, selected: comparisons.find((c) => c.pass)?.stage ?? null }
  })
  return { used: charges.length, limit: 72, complete: completed.length, partial, decisions, summaries }
}
export function authorize(api: Api, stage: Stage) {
  const charges = ledger(),
    accepted: Result[] = []
  for (const job of charges) {
    if (!existsSync(done(job))) throw Error('partial ' + job.name)
    const result = json(done(job))
    assert.equal(result.sha256, sha(readFileSync(raw(job))))
    accepted.push(result.summary)
  }
  const complete = (api: Api, stage: Stage) =>
    existsSync(guard(api, stage)) &&
    json(guard(api, stage)).passed &&
    accepted.filter((s) => s.api === api && s.stage === stage).length === 12
  for (const prior of stages.slice(0, stages.indexOf(stage)))
    for (const prev of apis)
      if (!complete(prev, prior)) throw Error('previous series incomplete ' + [prev, prior])
  if (stage === 'indexed' && decide(api, 'vertex', accepted).pass) throw Error('already selected')
  if (
    api === 'webgl2' &&
    !complete('webgpu', stage) &&
    !(stage === 'indexed' && decide('webgpu', 'vertex', accepted).pass)
  )
    throw Error('WebGPU first')
  if (jobs(api, stage).some((s) => existsSync(issued(s))) || charges.length + 12 > 72)
    throw Error('spent series')
  return charges.length
}
