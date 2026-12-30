// Run only after the shell's set -e regression stage has compiled both hosts and all public entry points.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { gzipSync } from 'node:zlib'

const root = resolve(process.argv[2])
const read = (file) => readFileSync(join(root, file), 'utf8')
const sha = (b) => createHash('sha256').update(b).digest('hex')
const status = read('base/exit.txt').trim().split('\n')
const kinds = ['reference', 'scans', 'composition', 'consumers']
assert.deepEqual(
  status,
  ['assembly.txt', 'wear.txt', ...kinds.map((k) => k + '.tap')].map((k) => '0 ' + k),
)
const suites = {}
const traces = {}
for (const label of [...kinds.map((k) => 'base/' + k), 'base2', 'offline', 'rendering-all']) {
  const raw = read(label + '.tap')
  const clean = raw
    .replaceAll(process.cwd(), '$CHECKOUT')
    .replaceAll(root, '$OUT')
    .replaceAll(process.env.TMPDIR ?? '/tmp/', '$TMPDIR/')
  assert(!/\/Users\/|\/var\/folders\//.test(clean), 'Unhandled local path in ' + label)
  const get = (k) => Number(new RegExp('^# ' + k + ' (\\d+(?:\\.\\d+)?)$', 'm').exec(clean)?.[1])
  const info = Object.fromEntries(
    ['tests', 'suites', 'pass', 'fail', 'cancelled', 'skipped', 'todo', 'duration_ms'].map((k) => [
      k,
      get(k),
    ]),
  )
  assert(info.tests > 0 && info.tests === info.pass && info.duration_ms > 0)
  for (const k of ['fail', 'cancelled', 'skipped', 'todo']) assert.equal(info[k], 0)
  assert(!/^not ok /m.test(clean))
  suites[label] = { ...info, sha256: sha(clean) }
  traces[label] = clean
}
const tap = gzipSync(JSON.stringify(traces), { level: 9 })
assert(JSON.parse(read('evidence/bundle.json')).success)
for (const host of ['scan', 'editor']) assert(existsSync(join(root, host, 'index.html')))
const guide = read('evidence/guide.txt')
assert(
  guide.includes('newPaths: 46080') &&
    guide.includes('instancedTriangles') &&
    guide.trim().endsWith('8'),
)
const codeRoot = 'packages/rendering/src/offline'
const native = readdirSync(join(codeRoot, 'native'))
  .filter((file) => /\.(cpp|hpp)$/.test(file))
  .sort()
assert(native.includes('binding.cpp') && native.includes('transport.hpp'))
const literals =
  /(["'`])(spatial-scan|structure|desert|obsidian|survey|ash159\d|dunes|D06|porcelain|room)(?:[./"'`]|$)|@everlight\/reference|\/examples\/|\/reference\//i
for (const file of native)
  assert(!literals.test(readFileSync(join(codeRoot, 'native', file), 'utf8')), file)
const record = {
  native,
  node: process.version,
  typescript: [
    'packages/rendering',
    'examples/rendering',
    'examples/rendering/spatial-scan',
    'packages/cinematic-production/tsconfig.build.json',
  ],
  builds: ['scan', 'editor'],
  assembly: read('base/assembly.txt').trim(),
  wear: read('base/wear.txt').trim(),
  guide: guide.trim(),
  suites,
  tap: sha(tap),
}
writeFileSync(join(root, 'evidence/commands.tap.json.gz'), tap)
writeFileSync(join(root, 'evidence/regression.json'), JSON.stringify(record, null, 2) + '\n')
console.log(Object.fromEntries(Object.entries(suites).map(([name, v]) => [name, v.pass])))
