/** Chromium instrumentation cannot certify a physical display. Keep counters
 * for diagnosing absent feedback separate from the throughput distributions. */
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { apis, passes, archive, checkGroup } from './archive'
import { summarizeLedger } from '../radiance-continuous-ledger'

const [source, output] = process.argv.slice(2)
const names = apis.flatMap((api) => passes.map((i) => api + '-' + i + '-trace'))
const raw = archive(source, names, (name) => {
  const files = readdirSync(source).filter(
    (f) => f.startsWith(name + '-') && f.endsWith('.json') && !f.endsWith('.summary.json'),
  )
  assert.equal(files.length, 1)
  const data = readFileSync(join(source, files[0]), 'utf8')
  assert.deepEqual(
    summarizeLedger(data),
    JSON.parse(readFileSync(join(source, files[0].replace('.json', '.summary.json')), 'utf8')),
  )
  return data
})
const versions = new Set<string>()
const all = apis.flatMap((api) => {
  const items = passes.map((i) => {
    const text = raw.get(api + '-' + i + '-trace')
    const info = summarizeLedger(text)
    versions.add(info.build + info.browser)
    assert(info.kind === 'trace' && info.api === api && info.trial === i)
    assert.equal(info.display.status, 'display.unknown')
    const events: { name: string }[] = JSON.parse(text).trace.events
    const marks = events.filter((e) => e.name.startsWith('radiance-'))
    const other = events.filter((e) => !e.name.startsWith('radiance-'))
    const types = Array.from(new Set(other.map((e) => e.name))).sort()
    const counts = Object.fromEntries(types.map((t) => [t, other.filter((e) => e.name === t).length]))
    const complete =
      marks.length === 720 &&
      new Set(marks.map((e) => e.name)).size === 720 &&
      marks.every((e) => {
        const n = Number(e.name.slice(9))
        return Number.isInteger(n) && n >= 0 && n < 720
      })
    return {
      trial: i,
      api,
      session: info.session,
      build: info.build,
      frames: info.frames,
      marks: marks.length,
      complete,
      counts,
      traceLoss: info.traceLoss,
      display: info.display,
    }
  })
  checkGroup(items)
  return items
})
assert.equal(versions.size, 1)
raw.save(output)
console.log(JSON.stringify(all, null, 2))
