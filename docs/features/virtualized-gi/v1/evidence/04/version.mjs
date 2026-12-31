// A candidate is scoped to a list of files, even on a checkout with earlier changes.
import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join, dirname, relative, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { hash } from '../03/collect.mjs'
const [mode, id, ...paths] = process.argv.slice(2)
assert(/^C[1-6]([a-zA-Z0-9-]*)$/.test(id))
const dir = join(import.meta.dirname, 'changes', id)
const work = join('artifacts/virtualized-gi/04', id, 'source')
mkdirSync(dir, { recursive: true })
const read = (p) => (existsSync(p) ? readFileSync(p) : null)
const record = (name, data) => writeFileSync(join(dir, name), data, { flag: 'wx' })
const before = join(dir, 'before.json')
const docs = readFileSync(join(import.meta.dirname, '../../measurements.ko.md'), 'utf8')
if (mode === 'start') {
  assert(
    paths.length > 0 && docs.includes('### ' + id + ' '),
    'Record the hypothesis before implementation',
  )
  const baseline = {}
  for (const path of paths) {
    assert.equal(path, relative('.', resolve(path)))
    assert.match(path, /^(packages\/rendering|examples\/rendering\/spatial-scan)\//)
    const original = read(path)
    baseline[path] = original ? hash(original) : null
    if (original) {
      mkdirSync(dirname(join(work, 'before', path)), { recursive: true })
      writeFileSync(join(work, 'before', path), original, { flag: 'wx' })
    }
  }
  record('before.json', JSON.stringify({ id, at: new Date().toISOString(), baseline }, null, 2) + '\n')
} else if (mode === 'finish') {
  const old = JSON.parse(readFileSync(before))
  let patch = ''
  const after = {}
  for (const [path, digest] of Object.entries(old.baseline)) {
    const a = join(work, 'before', path)
    if (digest) assert.equal(hash(read(a)), digest)
    const current = read(path)
    after[path] = current ? hash(current) : null
    if (digest === after[path]) continue
    if (current) {
      mkdirSync(dirname(join(work, 'after', path)), { recursive: true })
      writeFileSync(join(work, 'after', path), current, { flag: 'wx' })
    }
    const diff = spawnSync('diff', ['-u', digest ? a : '/dev/null', current ? path : '/dev/null'], {
      encoding: 'utf8',
    })
    assert.equal(diff.status, 1)
    const body = diff.stdout.split('\n').slice(2).join('\n')
    patch +=
      '--- ' +
      (digest ? 'a/' + path : '/dev/null') +
      '\n+++ ' +
      (current ? 'b/' + path : '/dev/null') +
      '\n' +
      body
  }
  assert(patch.length > 0)
  record('change.patch', patch)
  record(
    'after.json',
    JSON.stringify({ id, at: new Date().toISOString(), after, delta: hash(patch) }, null, 2) + '\n',
  )
} else if (mode === 'verify') {
  const r = JSON.parse(readFileSync(join(dir, 'after.json')))
  assert.equal(r.delta, hash(readFileSync(join(dir, 'change.patch'))))
  for (const [path, digest] of Object.entries(r.after))
    if (digest) assert.equal(hash(read(path)), digest)
} else throw Error('unknown action')
console.log(id, mode, 'ok')
