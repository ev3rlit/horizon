import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { inspectCohort, summarizeLedger } from './radiance-continuous-ledger'

const dir = process.argv[2] ?? 'artifacts/radiance-continuous'
const files = (await readdir(dir))
  .filter(
    (name) =>
      /^(webgpu|webgl2)-[123]-(motion|still|trace)-.+\.json$/.test(name) &&
      !name.endsWith('.summary.json'),
  )
  .sort()
if (!files.length) throw Error('No continuous ledgers in ' + dir)
const reports = []
for (const file of files) {
  const path = join(dir, file)
  const report = summarizeLedger(await readFile(path, 'utf8'))
  const saved = JSON.parse(await readFile(path.replace(/\.json$/, '.summary.json'), 'utf8'))
  if (!isDeepStrictEqual(report, saved)) throw Error('Mismatched summary or ledger: ' + file)
  reports.push(report)
}
const cohort = inspectCohort(reports)
console.log(JSON.stringify(cohort, null, 2))
if (cohort.missing.length) process.exitCode = 1
