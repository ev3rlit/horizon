import { asset } from './assets.mjs'
import assert from 'node:assert/strict'
import { existsSync, writeFileSync } from 'node:fs'
import {
  dir,
  temp,
  validate,
  sha,
  events,
  measure,
  read,
  context,
  file,
  save,
  root,
  parent,
  hash,
} from './common.mjs'
const cfg = validate(),
  i = Number(process.argv[2]),
  ctx = context(i)
const freeze = events().at(-1)
assert.equal(freeze.event, 'freeze')
assert.equal(freeze.sha, sha(dir + '/selection.json'))
const { seq, id, sha256 } = read(dir + '/selection.json')[i]
assert.equal(id, ctx.run.id)
assert.equal(sha256, sha(file(i, seq)))
const spec = read(file(i, seq)).spec
function store(path, x) {
  if (existsSync(path)) assert.deepEqual(read(path), JSON.parse(JSON.stringify(x)))
  else save(path, x)
}
for (const seed of [cfg.comparison, ...cfg.unseen]) {
  const filename = dir + '/' + id + '-' + seed + '.json'
  const output = { id, seq, seed, sourceBytes: ctx.bytes, revision: ctx.run.revision }
  for (const mode of ['B', 'S', 'new']) {
    const { data, doc, bytes } = await measure(ctx, mode === 'new' ? spec : { control: mode }, seed)
    output[mode] = data
    if (seed === cfg.comparison) {
      if (mode === 'new') {
        assert.deepEqual(asset('base', id), JSON.parse(JSON.stringify(doc)))
        output.document = hash(JSON.stringify(doc))
        output.size = Buffer.byteLength(JSON.stringify(doc))
      } else {
        const prev = mode === 'B' ? parent : root
        const run = mode === 'B' ? ctx.run.parentRun : ctx.run.run
        const receipt = read(prev + '/replay.json').passes.find((e) => e.run === run)
        assert.equal(receipt.sha256, data.sha256)
        const prior = read(root + '/crosscheck.json').rows[i]
        assert.ok(
          Math.abs(data.primary - prior[mode === 'B' ? 'B' : 'current'].errors[ctx.run.primary]) < 1e-9,
        )
      }
      writeFileSync(temp + '/' + id + '-' + mode + '.f32', bytes)
    }
  }
  store(filename, output)
  console.log(id, seed, output.new.structure.status, output.B.primary, output.new.primary)
}
