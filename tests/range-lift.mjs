import assert from 'node:assert/strict'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fps } from 'astra-engine/core'
import { number, fingerprint, sha, json } from '../scripts/sequence/store.mjs'
import { compare, measureRGB } from './pixels.mjs'
import { videoChecks } from './motion-checks.mjs'
const root = process.env.OUT ?? 'artifacts/range-walk'
const { ff, timestamps } = videoChecks(root)
const read = (file) => readFile(join(root, file))
const load = async (file) => JSON.parse((await read(file)).toString('utf8'))
const engine = await fingerprint()
const cut = 34 * fps,
  last = 60 * fps
const clips = [],
  proof = []
const png = (dir, frame) => read(join(dir, 'frames', number(frame) + '.png'))
const rows = await load('shots.json')
assert.deepEqual(
  rows.map((row) => row.id),
  ['06-skye', '07-wadi-rum'],
)
for (const row of rows) {
  const { id, world, extension } = row
  assert.equal(world, sha(await readFile('worlds/' + id + '.json')))
  assert.equal(extension, sha(await readFile('docs/shots/' + id + '-lift.json')))
  const meta = (dir) => load(dir + '/results.json')
  const tail = id + '-lift',
    seek = id + '-check'
  const a = await meta(id),
    b = await meta(tail),
    check = await meta(seek)
  assert.equal((await meta(id + '-seek')).world, world)
  for (const [dir, r, source, start, n] of [
    [id, a, world, 0, cut],
    [tail, b, extension, cut, last - cut],
    [seek, check, extension, cut, 3],
  ]) {
    assert.equal(r.engine, engine)
    assert.deepEqual(r.host, a.host)
    assert.equal(r.world, source)
    assert.deepEqual(
      [r.settings.start, r.count, r.distinct, r.settings.width, r.settings.height, r.settings.fps],
      [start, n, n, 1440, 600, fps],
    )
    if (r !== check) {
      const path = dir + '/sequence.mp4'
      assert.equal(sha(await read(path)), r.mp4.sha256)
      assert.equal(timestamps(path), n)
      clips.push(path)
    }
  }
  // A separate process opens both JSON files at the boundary. The
  // previous track and the added shot agree on the exact time and pose.
  const checks = []
  for (const [from, to, frame] of [
    [id + '-seek', tail, cut],
    [seek, tail, cut],
    [seek, tail, cut + 13 * fps],
  ]) {
    const x = await png(from, frame),
      y = await png(to, frame)
    checks.push({ from, to, frame, original: sha(x), result: sha(y), delta: compare(x, y) })
  }
  const end = await png(seek, last)
  assert.ok(measureRGB(end, end).sigma > 10)
  proof.push({ id, checks, movie: b, seek: check.sequenceHash, end: sha(end), decoded: [] })
}
const file = 'Astra-Horizons.mp4'
await writeFile(join(root, 'lifts.txt'), clips.map((c) => 'file ' + c + '\n').join(''))
ff('-f', 'concat', '-i', 'lifts.txt', '-c:v', 'copy', '-movflags', '+faststart', file)
const frames = timestamps(file)
assert.equal(frames, 2 * last)
const selected = [0, cut - 1, cut, cut + 1, cut + 13 * fps, last - 1]
const values = proof.flatMap((_, i) => selected.map((n) => n + i * last))
await mkdir(join(root, 'joined'), { recursive: true })
ff(
  '-i',
  file,
  '-vf',
  'select=' +
    values.map((n) => 'eq(n\\,' + n + ')').join('+') +
    ',scale=in_color_matrix=bt709:in_range=tv:out_range=pc,format=rgb24',
  '-fps_mode',
  'passthrough',
  '-start_number',
  '0',
  'joined/%03d.png',
)
for (const [i, n] of values.entries()) {
  const frame = n % last
  const row = proof[Math.floor(n / last)]
  const source = await png(frame < cut ? row.id : row.id + '-lift', frame)
  const actual = await read('joined/' + String(i).padStart(3, '0') + '.png')
  const delta = measureRGB(source, actual)
  assert.ok(delta.mean < 6 && delta.p99 <= 32 && delta.sigma > 10, JSON.stringify({ n, delta }))
  row.decoded.push({ frame, original: sha(source), ...delta })
}
const combined = { file, frames, sha256: sha(await read(file)) }
await writeFile(join(root, 'lifts.json'), json({ combined, proof }))
console.log(combined)
