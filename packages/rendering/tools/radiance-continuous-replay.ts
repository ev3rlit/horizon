import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { gzipSync, gunzipSync } from 'node:zlib'
import { inspectCohort, summarizeLedger } from './radiance-continuous-ledger'

const source = process.argv[2] ?? 'artifacts/radiance-continuous'
const archive = process.argv[3]
type RecordPair = { ledger: string; summary: unknown }

async function loadRecords(): Promise<RecordPair[]> {
  if (source.endsWith('.json.gz')) {
    const raw = gunzipSync(await readFile(source), { maxOutputLength: 64 * 1024 * 1024 })
    const records = JSON.parse(raw.toString())
    if (!Array.isArray(records)) throw Error('Expected a continuous ledger array')
    return records
  }
  const files = (await readdir(source))
    .filter(
      (name) =>
        /^(webgpu|webgl2)-[123]-(motion|still|trace)-.+\.json$/.test(name) &&
        !name.endsWith('.summary.json'),
    )
    .sort()
  const records = []
  for (const file of files) {
    const path = join(source, file)
    const ledger = await readFile(path, 'utf8')
    const summary = JSON.parse(await readFile(path.replace(/\.json$/, '.summary.json'), 'utf8'))
    records.push({ ledger, summary })
  }
  return records
}
const records = await loadRecords()
if (!records.length) throw Error('No continuous ledgers in ' + source)
const reports = records.map(({ ledger, summary }, index) => {
  const report = summarizeLedger(ledger)
  if (!isDeepStrictEqual(report, summary)) throw Error('Mismatched summary or ledger at ' + index)
  return report
})
const cohort = inspectCohort(reports)
console.log(JSON.stringify(cohort, null, 2))
if (cohort.missing.length) process.exitCode = 1
else if (archive) {
  if (!archive.endsWith('.json.gz')) throw Error('Expected a new .json.gz archive')
  const bytes = Buffer.from(JSON.stringify(records))
  if (bytes.length > 64 * 1024 * 1024) throw Error('Continuous archive exceeds replay capacity')
  await writeFile(archive, gzipSync(bytes, { level: 9 }), { flag: 'wx' })
}
