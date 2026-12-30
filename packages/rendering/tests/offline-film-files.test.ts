import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { EngineFault } from '../src/engine'
import { renderFilm, displayFilm } from '../src/offline/film'
import { deliver } from '../src/offline'
import { diskFilmStore, publishFilm, verifyFilm } from '../src/offline/film/node'
import type { Integrator } from '../src/offline/types'

const settings = { key: 'frozen-view-1', width: 33, height: 1, spp: 64 }
const code = (reason: string) => (e: unknown) =>
  e instanceof EngineFault && e.data.code === 'render.' + reason
const engine: Integrator = {
  sample: (x, y, n) => ({
    emission: [n / 31, x / 19, y],
    direct: [1, 2, 3],
    indirect: [x / 17, n / 29, 0],
  }),
  center: (x) => ({ instance: x, normal: [0, 1, 0], depth: x }),
}
function directory(t: TestContext) {
  const path = mkdtempSync(join(tmpdir(), 'film-persistence-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}

test('a process that dies after its first tile commits only [0,4), leaving the other tile unstarted', async (t) => {
  const dir = directory(t)
  const filmUrl = new URL('../src/offline/film.ts', import.meta.url)
  const storeUrl = new URL('../src/offline/film/node.ts', import.meta.url)
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      '--input-type=module',
      '-e',
      `
   import {renderFilm} from '${filmUrl.href}'
   import {diskFilmStore} from '${storeUrl.href}'
   const checkpoint=diskFilmStore(${JSON.stringify(dir)})
   await renderFilm({sample:(x,y,n)=>({emission:[n/31,x/19,y],direct:[1,2,3],indirect:[x/17,n/29,0]})},
     {...${JSON.stringify(settings)},checkpoint,onProgress(){ process.exit(79) }})
 `,
    ],
    { encoding: 'utf8', timeout: 15000 },
  )
  assert.equal(result.status, 79, result.stderr)
  const manifest = JSON.parse(readFileSync(join(dir, 'checkpoint.json'), 'utf8'))
  assert.deepEqual(
    manifest.rows.map((r: { count: number }) => r.count),
    [4, 0],
  )
  const recovered = await renderFilm(engine, {
    ...settings,
    checkpoint: diskFilmStore(dir),
    resume: true,
    order: 'reverse',
  })
  const plain = await renderFilm(engine, settings)
  assert.equal(recovered.paths, 33 * 64 - 32 * 4)
  assert.deepEqual({ ...recovered, paths: plain.paths }, plain)
})
test('restore validates all records before sampling and rejects damaged or changed inputs', async (t) => {
  const dir = directory(t)
  const checkpoint = diskFilmStore(dir)
  const job = { ...settings, spp: 4, checkpoint }
  const film = await renderFilm(engine, job)
  const manifest = join(dir, 'checkpoint.json')
  const saved = readFileSync(manifest, 'utf8')
  const { rows } = JSON.parse(saved)
  const path = join(dir, rows[1].hash + '.tile')
  const bytes = readFileSync(path)
  let samples = 0
  const reopen = () =>
    renderFilm(
      {
        ...engine,
        sample: (x, y, n) => {
          samples++
          return engine.sample(x, y, n)
        },
      },
      { ...job, spp: 16, resume: true },
    )
  const edit = (replacement: unknown) =>
    writeFileSync(manifest, JSON.stringify({ ...JSON.parse(saved), rows: replacement }))
  edit([rows[0], rows[0]])
  await assert.rejects(reopen(), code('resume.duplicate'))
  edit([rows[0]])
  await assert.rejects(reopen(), code('resume.missing'))
  writeFileSync(manifest, saved)
  writeFileSync(path, bytes.subarray(0, -1))
  await assert.rejects(reopen(), code('resume.checksum'))
  renameSync(path, path + '.held')
  await assert.rejects(reopen(), code('resume.missing'))
  assert.equal(samples, 0)
  writeFileSync(path, bytes)
  const restored = await renderFilm(engine, { ...job, resume: true })
  assert.deepEqual({ ...restored, paths: film.paths }, film)
  const writer = checkpoint.open()
  try {
    assert.throws(() => diskFilmStore(dir).open(), code('job.busy'))
  } finally {
    writer.close()
  }
})
test('only a complete encoded and linear bundle can replace the published frame', async (t) => {
  const dir = directory(t)
  const film = await renderFilm(engine, settings)
  const publish = (exposure: number, authorize?: () => boolean) =>
    publishFilm(dir, film, {
      delivery: 'transform-' + exposure,
      rgb: displayFilm(film, exposure),
      authorize,
    })
  const receipt = publish(1)
  const published = () => readFileSync(join(dir, 'result.json'), 'utf8')
  assert.deepEqual(JSON.parse(published()), receipt)
  assert.equal(receipt.files.length, 10)
  for (const file of receipt.files) {
    const data = readFileSync(join(dir, file.digest + '.bin'))
    assert.equal(data.length, file.bytes)
    assert.equal(createHash('sha256').update(data).digest('hex'), file.digest)
  }
  let checks = 0
  assert.throws(() => publish(0.5, () => ++checks < receipt.files.length + 2), code('job.cancelled'))
  assert.deepEqual(JSON.parse(published()), receipt)
  const next = publish(0.5)
  assert.deepEqual(next.files.slice(0, -1), receipt.files.slice(0, -1))
  assert.notDeepEqual(next.files.at(-1), receipt.files.at(-1))
  assert.deepEqual(JSON.parse(published()), next)
})

test('delivery tracks the entire linear observation even if only the auxiliary data change', async () => {
  const film = await renderFilm(engine, settings)
  const first = deliver(film, 1)
  const defaults = { curve: 'agx' as const, bloom: 0.105, spread: 0.81, levels: 6 }
  assert.equal(first.deliveryKey, deliver(film, 1, defaults).deliveryKey)
  for (const key of [
    'normal',
    'instance',
    'depth',
    'counts',
    'variance',
    'direct',
    'indirect',
    'emission',
  ] as const) {
    const changed = structuredClone(film)
    changed[key][0] += 1
    const copy = deliver(changed, 1)
    assert.deepEqual(first.rgb, copy.rgb)
    assert.notEqual(first.deliveryKey, copy.deliveryKey, key)
  }
})

test('an intact auxiliary file cannot be substituted for the one in the completed publication', async (t) => {
  const folder = directory(t)
  const film = await renderFilm(engine, settings)
  const publish = () =>
    publishFilm(folder, film, { delivery: 'same-display', rgb: displayFilm(film, 1) })
  const first = publish()
  film.depth[0] += 0.1
  const next = publish()
  assert.deepEqual(verifyFilm(folder), next)
  next.files = next.files.map((f) =>
    f.name === 'depth' ? first.files.find((x) => x.name === 'depth')! : f,
  )
  writeFileSync(join(folder, 'result.json'), JSON.stringify(next))
  assert.throws(() => verifyFilm(folder), code('film.corrupt'))
})

test('invalid completed-film metadata preserves a previously confirmed image', async (t) => {
  const folder = directory(t)
  const film = await renderFilm(engine, settings)
  const publish = () => publishFilm(folder, film, { delivery: 'still', rgb: displayFilm(film, 1) })
  const first = publish()
  const wrong = { ...film, depth: new Float32Array(film.depth) } as unknown as typeof film
  assert.throws(
    () => publishFilm(folder, wrong, { delivery: 'still', rgb: displayFilm(film, 1) }),
    code('film.invalid'),
  )
  assert.deepEqual(verifyFilm(folder), first)
  film.maxPassError = NaN
  assert.throws(publish, code('film.invalid'))
  assert.deepEqual(verifyFilm(folder), first)
})
