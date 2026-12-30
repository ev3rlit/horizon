import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { displayFilm } from '@everlight/rendering/offline'
import { publishFilm, verifyFilm } from '@everlight/rendering/offline/node'
import { read, digest } from './metrics.mjs'
import { snapshot } from './control.mjs'

const pointer = (path) =>
  '/' + path.map((k) => String(k).replaceAll('~', '~0').replaceAll('/', '~1')).join('/')
function mutate(control, { op, path, value }) {
  const parts = path
    .slice(1)
    .split('/')
    .map((p) => p.replaceAll('~1', '/').replaceAll('~0', '~'))
  const key = parts.pop()
  const data = parts.reduce((v, k) => v[k], control)
  assert(Object.hasOwn(data, key))
  switch (op) {
    case 'set':
      data[key] = value
      break
    case 'remove':
      if (Array.isArray(data)) data.splice(+key, 1)
      else delete data[key]
      break
    case 'duplicate':
      data.push(structuredClone(data[key]))
      break
    case 'truncate':
      data[key].bytes = data[key].bytes.slice(0, -value)
      break
    case 'cancel':
      data[key].cancelAfter = value
      break
    default:
      throw Error('Unexpected mutation')
  }
}
function checkpoint(record) {
  const data = structuredClone(record)
  const store = {
    open: () => ({
      manifest() {
        if (!data.state) return
        return JSON.stringify({ ...data.state, rows: data.tile.map(({ bytes, ...row }) => row) })
      },
      read(key) {
        return data.tile.find((r) => r.hash === key)?.bytes?.slice()
      },
      commit(hash, bytes, manifest, check) {
        check()
        const { rows, ...state } = JSON.parse(manifest)
        assert.equal(rows.length, 1)
        assert.equal(hash, rows[0].hash)
        data.state = state
        data.tile = [{ ...rows[0], bytes: bytes.slice() }]
      },
      close() {},
    }),
  }
  return { store, data }
}
const summary = (film) =>
  Object.fromEntries(
    [
      'emission',
      'direct',
      'indirect',
      'radiance',
      'depth',
      'instance',
      'counts',
      'normal',
      'variance',
    ].map((k) => [k, digest(film[k])]),
  )
const control = read('control'),
  mutations = read('failures')
const ref = snapshot(control)
assert.equal(ref.triangles, control.geometry.plate.triangles)
const prefix = checkpoint({})
const { film } = await ref.run('left', prefix.store, undefined, 16)
assert.equal(film.paths, 16)
assert.equal(prefix.data.tile[0].count, 16)
assert.equal(digest(prefix.data.tile[0].bytes), prefix.data.tile[0].hash)
const expected = (await ref.run('left')).film
assert(expected.direct.some((x) => x > 0))
const restored = (await ref.run('left', checkpoint(prefix.data).store, ref)).film
assert.equal(restored.paths, 48)
assert.deepEqual(summary(restored), summary(expected))
const alternate = structuredClone(control)
alternate.assets.paint.bytes = 'other-valid-asset'
const other = snapshot(alternate)
const otherFilm = (await other.run('left')).film
assert.notDeepEqual(otherFilm.radiance, expected.radiance)
const publication = mkdtempSync(join(tmpdir(), 'everlight-control-'))
try {
  const rgb = displayFilm(film, 1 / 128)
  const previous = publishFilm(publication, film, { delivery: digest(rgb), rgb })
  const manifest = () => digest(readFileSync(join(publication, 'result.json')))
  const before = manifest(),
    sibling = summary(expected)
  const rows = []
  for (const change of mutations) {
    const actual = structuredClone({ ...control, checkpoint: prefix.data })
    mutate(actual, change)
    const left = checkpoint(actual.checkpoint)
    const right = checkpoint(prefix.data)
    const [failed, parallel] = await Promise.allSettled([
      Promise.resolve().then(() => snapshot(actual).run('left', left.store, ref)),
      ref.run('right', right.store, ref),
    ])
    assert.equal(parallel.status, 'fulfilled')
    assert.deepEqual(summary(parallel.value.film), sibling)
    assert.equal(parallel.value.film.paths, 48)
    assert.deepEqual(verifyFilm(publication), previous)
    assert.equal(manifest(), before)
    const err = failed.reason?.data
    const got = err
      ? { code: err.code.replace(/^render\./, ''), path: pointer(err.path), needs: err.context?.needs }
      : null
    const wanted = { code: change.code, path: change.path, needs: change.needs }
    const pass = JSON.stringify(got) === JSON.stringify(wanted)
    if (!pass) console.log(change.path, wanted, got, failed.reason?.message)
    if (change.op === 'cancel' && pass) assert.equal(err.context.raw.commits, 1)
    rows.push({
      op: change.op,
      wanted,
      got,
      pass,
      upstream: err?.context?.raw,
      manifest: before,
      rightKey: parallel.value.film.key,
    })
  }
  const result = {
    source: ref.frame,
    triangles: ref.triangles,
    previous: before,
    sibling,
    alternate: summary(otherFilm),
    dependencies: ref.dependencies,
    otherDependencies: other.dependencies,
    checkpoint: {
      paths: film.paths,
      bytes: prefix.data.tile[0].bytes.byteLength,
      sha256: prefix.data.tile[0].hash,
    },
    mutations: rows,
    pass: rows.filter((r) => r.pass).length,
  }
  writeFileSync(process.argv[2], JSON.stringify(result, null, 2) + '\n')
  console.log(result.pass, '/', mutations.length)
  assert.equal(result.pass, 23)
} finally {
  rmSync(publication, { recursive: true, force: true })
}
