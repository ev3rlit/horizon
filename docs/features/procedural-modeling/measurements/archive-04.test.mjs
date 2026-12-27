import assert from 'node:assert/strict'
import {
  cpSync,
  existsSync,
  mkdtempDisposableSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { pack, restore } from './archive-04.mjs'

const archive = fileURLToPath(new URL('./04/', import.meta.url))
const load = (dir, file) => JSON.parse(readFileSync(join(dir, file)))
function scratch(t) {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'modeling-04-'))
  t.after(() => temp.remove())
  return temp.path
}

test('04 round trip retains every attempt, observation and identical frame without overwriting', (t) => {
  const temp = scratch(t)
  const dir = join(temp, 'restored')
  const copy = join(temp, 'packed')
  restore(archive, dir)
  const config = load(dir, 'build.json')
  assert.equal(config.root, realpathSync(dir))
  assert.equal(config.machine, 'modeling-04-host-1')
  assert.equal(load(dir, 'p3-check-1/run.json').config.build, config.build)
  const manifest = load(archive, 'manifest.json')
  assert.equal(Object.keys(manifest.frames).length, 12)
  assert.equal(Object.keys(manifest.files).filter((name) => name.endsWith('.png')).length, 248)
  assert.equal(Object.keys(manifest.surfaces).length, 2)
  assert.throws(() => restore(archive, dir), { code: 'EEXIST' })
  pack(dir, copy)
  assert.deepEqual(load(copy, 'manifest.json'), manifest)
  assert.throws(() => pack(dir, copy), { code: 'EEXIST' })
})

test('04 rejects incomplete ledgers, escaping paths and changed screenshots', (t) => {
  const temp = scratch(t)
  const copy = join(temp, 'bad')
  cpSync(archive, copy, { recursive: true })
  const save = (data) => writeFileSync(join(copy, 'manifest.json'), JSON.stringify(data))
  const missing = load(copy, 'manifest.json')
  delete missing.files['p4-volume/trial-6/run.json']
  save(missing)
  assert.throws(() => restore(copy, join(temp, 'missing')), /Missing evidence/)
  const escape = load(archive, 'manifest.json')
  escape.files['../outside.json'] = escape.files['build.json']
  save(escape)
  assert.throws(() => restore(copy, join(temp, 'unsafe')), assert.AssertionError)
  assert.ok(!existsSync(join(temp, 'outside.json')))
  save(load(archive, 'manifest.json'))
  writeFileSync(join(copy, 'frames/B04-0.png'), readFileSync(join(copy, 'frames/B04-1.png')))
  assert.throws(() => restore(copy, join(temp, 'swapped')), /Changed evidence.*B04-0.png/)
})
