// Runs against the actual rendering path. Prerequisites are the
// --terrain reel and the six-world reference capture regression.
import { execFileSync } from 'node:child_process'
import { mkdtemp, mkdir, stat, readFile, writeFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { number, sha } from '../scripts/sequence/store.mjs'
import { compare } from '../../../tests/pixels.mjs'
const base = process.env.INPUT ?? 'artifacts'
const target = process.env.OUT ?? 'artifacts/sequence-test'
await mkdir(target, { recursive: true })
const run = await mkdtemp(join(target, 'capture-'))
const out = join(run, '촬영')
const world = 'examples/studio/worlds/03-krossa.json'
const args = [world, out, '--start=22', '--end=26', '--mp4']
const runCLI = (...rest) =>
  execFileSync(process.execPath, ['examples/studio/scripts/sequence.mjs', ...rest], {
    encoding: 'utf8',
    maxBuffer: 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
const frame = (i) => join(out, 'frames', number(i) + '.png')
const text = (file) => readFile(file, 'utf8').then(JSON.parse)
const report = { replayed: [], invalid: 0 }
function reject(list, expression) {
  let error
  try {
    runCLI(...list)
  } catch (e) {
    error = e
  }
  assert.ok(error?.status === 1)
  assert.match(String(error.stderr), expression)
  report.invalid++
}
reject([...args, '--stride=2'], /연속/)
reject([...args, '--reference', '--height=800'], /사용법|월드.json/)
reject([world, out, '--start=1.2'], /범위/)
reject([world, out, '--end=90000'], /범위/)
reject([world, out, '--repair'], /--resume/)
console.log(runCLI(...args, '--limit=2'))
assert.deepEqual((await readdir(join(out, 'frames'))).sort(), ['000022.png', '000023.png'])
await assert.rejects(stat(join(out, 'sequence.mp4')), { code: 'ENOENT' })
const at22 = await stat(frame(22), { bigint: true })
const p23 = await readFile(frame(23))
reject(args, /빈 폴더/)
reject([...args, '--resume', '--width=960'], /바뀌/)
reject(['examples/studio/worlds/04-stokksnes.json', ...args.slice(1), '--resume'], /바뀌/)
await writeFile(frame(23), p23.subarray(0, p23.length - 7))
reject([...args, '--resume'], /손상된 프레임 23/)
console.log(runCLI(...args, '--resume', '--repair'))
assert.equal((await stat(frame(22), { bigint: true })).mtimeNs, at22.mtimeNs)
const saved = (await readdir(out)).filter((s) => s.startsWith('recovered-'))
assert.equal(saved.length, 1)
assert.deepEqual(await readFile(join(out, saved[0], '000023.png')), p23.subarray(0, p23.length - 7))
report.recovery = {
  firstRetained: true,
  truncatedPreserved: true,
  repeat: compare(p23, await readFile(frame(23))),
}
report.movie = await text(join(out, 'results.json'))
assert.equal(report.movie.mp4.sha256, sha(await readFile(join(out, 'sequence.mp4'))))
assert.equal(report.movie.count, 4)
assert.equal(report.movie.distinct, 4)
assert.equal(report.movie.world, sha(await readFile(world)))
for (let i = 22; i < 26; i++) {
  const a = await readFile(frame(i))
  const b = await readFile(join(base, 'terrain-reel', String(i).padStart(4, '0') + '.png'))
  report.replayed.push({ frame: i, sha256: sha(a), reel: sha(b), ...compare(a, b) })
}
const repeat = await stat(frame(25), { bigint: true })
const log = runCLI(...args, '--resume')
assert.match(log, /4 verified/)
assert.equal((await stat(frame(25), { bigint: true })).mtimeNs, repeat.mtimeNs)
const ref = join(run, '기준')
console.log(runCLI(world, ref, '--reference', '--end=1'))
const hi = await readFile(join(ref, 'frames', '000000.png'))
const basePNG = await readFile(join(base, 'capture', '03-krossa.png'))
report.reference = { sha256: sha(hi), capture: sha(basePNG), ...compare(hi, basePNG) }
assert.deepEqual([report.reference.width, report.reference.height], [2592, 1080])
await writeFile(join(target, 'results.json'), JSON.stringify(report, null, 2) + '\n')
console.log('Verified interrupted export, corrupt PNG recovery, video and reference', run)
