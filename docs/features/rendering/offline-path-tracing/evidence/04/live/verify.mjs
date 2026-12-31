// node verify.mjs --pack <dir> <label> writes a new immutable evidence file.
// With no options, independently recheck all .json.gz rows and the published scores.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import assert from 'node:assert/strict'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  readTrials,
  unpack,
  summarize,
} from '../../../../../../../packages/rendering/tools/offline/native-live-score.mjs'
import { digest } from '../../../../../../../packages/rendering/tools/offline/metrics.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const path = (name) => join(root, name + '.json.gz')
const trials = (name) => (/^(A|B[1-6])$/.test(name) ? unpack(path(name)) : readTrials(name))
// Three candidate runs determine absolute performance. A relative change must
// also truncate the candidate runs to the three corresponding reference runs.
function table(data) {
  const own = summarize(data)
  const relative = summarize(data, unpack(path('A')))
  const names = {
    structure: '구조물',
    desert: '사막',
    detail: '근접',
    fixed: '고정',
    moving: '이동',
    webgpu: 'WebGPU',
    webgl2: 'WebGL 2',
  }
  console.log(
    '| 카메라 | API | 촬영 | 공통 장수 | 첫 화면 s | 제출~표시 p95 ms | 간격 p95 ms | fps | A와 겹친 장수 | 간격 p95 감소율 |',
  )
  console.log('| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |')
  for (const [key, row] of Object.entries(own.items)) {
    const { count, after } = row.paired
    const against = relative.items[key].paired
    const fields = [
      ...key.split('.').map((k) => names[k]),
      count,
      (row.firstMs.median / 1000).toFixed(2),
      after.latencyP95.median.toFixed(2),
      after.intervalP95.median.toFixed(2),
      after.fps.median.toFixed(2),
      against.count,
      (100 * against.reductionInterval).toFixed(1) + '%',
    ]
    console.log('| ' + fields.join(' | ') + ' |')
  }
}
function display(label, score) {
  console.log(label, score.observations, 'timed intervals including warm-up')
  for (const [key, t] of Object.entries(score.items)) {
    const row = t.full ?? t.paired.after
    console.log(
      key,
      t.frames.join('/'),
      t.full ? 'full' : 'paired-prefix=' + t.paired.count,
      row.fps.median.toFixed(2),
      row.latencyP95.median.toFixed(2),
      row.intervalP95.median.toFixed(2),
      t.thirty ? 'PASS' : 'MISS',
    )
  }
}
if (process.argv[2] === '--table') {
  table(trials(process.argv[3]))
} else if (process.argv[2] === '--compare') {
  // Allow a fresh directory or a previously archived candidate. Compute the
  // same prefix for all six measured runs, even if only one version completed.
  const [from, to] = process.argv.slice(3)
  const score = summarize(trials(to), trials(from))
  for (const [key, { paired, sameEnds }] of Object.entries(score.items)) {
    const { before, after, count, reductionInterval, reductionLatency } = paired
    const formats = (r) =>
      [r.fps.median, r.latencyP95.median, r.intervalP95.median].map((n) => n.toFixed(2)).join('/')
    console.log(
      key,
      count,
      formats(before),
      formats(after),
      (100 * reductionLatency).toFixed(1) + '%',
      (100 * reductionInterval).toFixed(1) + '%',
      sameEnds.filter((x) => x === false).length + ' changed canvases at matching end times',
    )
  }
} else if (process.argv[2] === '--pack') {
  const [dir, label] = process.argv.slice(3)
  assert(/^(A|B[1-6])$/.test(label))
  const rows = readTrials(dir)
  const score = summarize(rows, label === 'A' ? rows : unpack(path('A')))
  assert.equal(digest(readFileSync(join(dir, 'bundle.js'))), score.bundle)
  writeFileSync(path(label), gzipSync(JSON.stringify(rows), { level: 9 }), { flag: 'wx' })
  writeFileSync(join(root, label + '.json'), JSON.stringify(score, null, 2) + '\n', { flag: 'wx' })
  display(label, score)
} else {
  const source = unpack(path('A'))
  for (const name of readdirSync(root)
    .filter((f) => /^(A|B[1-6])\.json\.gz$/.test(f))
    .sort()) {
    const label = name.split('.')[0]
    const score = summarize(unpack(path(label)), source)
    assert.deepEqual(score, JSON.parse(readFileSync(join(root, label + '.json'))))
    display(label, score)
  }
}
