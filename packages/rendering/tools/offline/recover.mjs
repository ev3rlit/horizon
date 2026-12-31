/** Exercise the complete spatial-scan frames. A child exits from the first completed tile
 * callback without releasing the disk writer. The second process must recover its prefix. */
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { memoryFilmStore, deliver } from '@everlight/rendering/offline'
import { diskFilmStore, nativeExecutor } from '@everlight/rendering/offline/node'
import { png } from '@everlight/cinematic-production/node'
import { scanFrame } from '../../../../examples/rendering/spatial-scan/offline.ts'
import { scanPolicy } from '../../../../examples/rendering/spatial-scan/sampling.ts'
import { digest, names } from './metrics.mjs'
const [dir, dest, job = 'all', shot] = process.argv.slice(2)
const small = process.env.EVERLIGHT_RECOVERY_SMOKE === '1'
const frameOf = (i) => scanFrame(i, small ? { size: [40, 17] } : {})
const engine = nativeExecutor({ workers: 8 })
const channels = [
  'emission',
  'direct',
  'indirect',
  'radiance',
  'normal',
  'instance',
  'depth',
  'counts',
  'variance',
]
const hashFilm = (film) => Object.fromEntries(channels.map((k) => [k, digest(film[k])]))
const start = performance.now()
const elapsed = () => Math.round(performance.now() - start)
const pathFor = (i) => join(dir, names[i])
mkdirSync(dir, { recursive: true })
if (job === 'interrupt') {
  const i = Number(shot),
    frame = frameOf(i)
  const checkpoint = diskFilmStore(pathFor(i))
  const plan = engine.prepare(frame, scanPolicy(64))
  await plan.accumulate({
    checkpoint,
    onProgress: ({ count }) => {
      assert.equal(count, 4)
      // Exit synchronously before the next callback or a finally block can run.
      process.exit(77)
    },
  })
  throw Error('No checkpoint was committed')
}
const records = []
let previous = -1,
  handoffs = 0
const flush = () =>
  writeFileSync(dest, JSON.stringify({ small, records, handoffs, elapsedMs: elapsed() }, null, 2) + '\n')
const frames = [frameOf(0), frameOf(1)]
const resumed = []
for (const i of [0, 1]) {
  const path = pathFor(i)
  if (!existsSync(join(path, 'checkpoint.json'))) {
    const child = spawnSync(
      process.execPath,
      ['--import', 'tsx', process.argv[1], dir, dest, 'interrupt', String(i)],
      { encoding: 'utf8', timeout: 240000 },
    )
    if (child.status !== 77) throw Error(child.stderr || 'Failed to stop at tile one')
  }
  const state = JSON.parse(readFileSync(join(path, 'checkpoint.json')))
  const confirmed = state.rows.filter((r) => r.count)
  assert.equal(confirmed.length, 1)
  assert.equal(confirmed[0].count, 4)
  assert(existsSync(join(path, '.film.lock')))
  const store = diskFilmStore(path)
  const writer = store.open()
  try {
    assert.equal(digest(writer.read(confirmed[0].hash)), confirmed[0].hash)
  } finally {
    writer.close()
  }
  resumed.push(store)
  records.push({
    name: names[i],
    frame: frames[i],
    interruption: { completed: confirmed[0], file: state.frame.key },
    results: {},
  })
  console.log('recovered', i, elapsed())
}
async function attempt(i, label, spp, view, restored = 0) {
  const scene = frames[i],
    r = records[i],
    plan = engine.prepare(scene, scanPolicy(spp))
  const t = elapsed()
  const [width, height] = scene.size
  assert.equal(plan.key, r.interruption.file)
  try {
    let commits = 0
    const { film, report } = await plan.accumulate({
      ...view,
      onProgress() {
        commits++
        if (previous !== i) {
          handoffs++
          previous = i
        }
      },
    })
    assert(film.counts.every((n) => n === spp))
    assert.equal(film.paths, spp * width * height - restored)
    assert.equal(report.paths, film.paths)
    assert(film.maxPassError <= 1e-12)
    const hashes = hashFilm(film)
    const data = {
      spp,
      commits,
      hashes,
      report,
      passError: film.maxPassError,
      rounding: film.maxRoundingError,
      elapsedMs: elapsed() - t,
    }
    if (label === 'batch') {
      const ev = i ? -4 : 0
      const a = deliver(film, 2 ** ev / 128),
        b = deliver(film, 2 ** (ev - 1) / 128)
      assert.notEqual(a.deliveryKey, b.deliveryKey)
      assert.notEqual(digest(a.rgb), digest(b.rgb))
      assert.deepEqual(hashFilm(film), hashes)
      const image = png(a.rgb, width, height)
      writeFileSync(join(dir, r.name + '.png'), image)
      data.display = {
        ev,
        first: a.deliveryKey,
        second: b.deliveryKey,
        firstHash: digest(a.rgb),
        secondHash: digest(b.rgb),
        additionalRays: 0,
        image: digest(image),
      }
    } else if (spp === 64) assert.deepEqual(hashes, r.results.batch.hashes)
    r.results[label] = data
    flush()
    console.log(r.name, label, data.elapsedMs, 'ms', report.paths, 'paths', hashes.radiance)
  } finally {
    plan.release()
  }
}
try {
  for (const i of [0, 1]) {
    await attempt(i, 'batch', 64, {})
    await attempt(i, 'reverse', 64, { order: 'reverse' })
    const checkpoint = memoryFilmStore()
    await attempt(i, 'prefix', 16, { checkpoint })
    await attempt(
      i,
      'split',
      64,
      { checkpoint, resume: true },
      16 * frames[i].size[0] * frames[i].size[1],
    )
  }
  // Hold overlapping prepared views with independent owners on one executor.
  const before = handoffs
  await Promise.all(
    [0, 1].map((i) => {
      const [w, h] = frames[i].size
      return attempt(
        i,
        'concurrentResume',
        64,
        { checkpoint: resumed[i], resume: true },
        Math.min(32, w) * Math.min(32, h) * 4,
      )
    }),
  )
  assert(handoffs - before >= 2, 'No interleaving was observed')
  flush()
  console.log('OK', handoffs - before, 'resume switches')
} finally {
  engine.close()
}
