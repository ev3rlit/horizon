// Design witnesses only. Does not author, grade or publish any catalog item.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import {
  applyMaterialVariant,
  createMaterialPageHost,
  materialSourceInfo,
  createMaterialGraph,
  materialPrimitives,
  materialPalette,
  restoreMaterial,
  gradeMaterial,
  gradeMaterialMatrix,
  materialConditions,
  gradeMaterialVotes,
  materialPageLayout,
} from '@everlight/rendering/material'
import { materialTool } from '../../../../examples/rendering/materials/tool.ts'
import { rows, inventory } from './audit.mjs'
import { compareDesign, extras, summary, targets } from './design.mjs'
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
const file = read('coupon.material.json')
const open = (source = file) =>
  createMaterialGraph({ functions: materialPrimitives, palette: materialPalette, source })
const ok = (result) => {
  assert.ok(result.ok, JSON.stringify(result.error))
  return result.value
}
const sample = (
  g,
  as = 'finish',
  port = 'value',
  grid = { width: 24, height: 24, extentM: [0.12, 0.12] },
) => ok(g.inspect(as, port, grid))
const equalTile = (p, q) => {
  assert.equal(p.planes.length, 4)
  assert.equal(q.planes.length, 4)
  for (const [index, plane] of p.planes.entries()) {
    assert.ok(plane.every(Number.isFinite))
    assert.deepEqual(plane, q.planes[index])
  }
}

test('every reference has one independent output key, a design, a comparison and a review rule', () => {
  const table = read('targets-878.tsv')
  compareDesign(table)
  assert.equal(summary.origins, 878)
  assert.equal(summary.families, 47)
  assert.equal(summary.routes, 148)
  assert.equal(extras.length, 25)
  assert.deepEqual(summary.comparisons, { external: 4, family: 28, path: 766, peer: 80 })
  const byId = new Map(rows.map((r) => [r.asset_id, r]))
  for (const t of targets) {
    const [id, entry, family, , , , , , , scope, compare, , flags] = t
    assert.equal(entry, 'catalog.ph.' + id + '@1')
    assert.notEqual(compare, id)
    if (scope === 'external') assert.equal(compare, '-')
    else {
      assert.equal(byId.get(compare)?.family, family)
      if (scope !== 'family') assert.equal(byId.get(compare).category, byId.get(id).category)
    }
    assert.equal(flags.split(',').includes('extent'), inventory.extentOutsideBake.includes(id))
  }
  const lines = table.trimEnd().split('\n')
  for (const changed of [
    lines.slice(1),
    [...lines.slice(0, -1), lines[1]],
    lines.filter((l) => !l.startsWith('byzantine_stone_wall\t')),
    lines.map((l) => l.replace('catalog.ph.black_oak_veneer@1', 'catalog.ph.red_oak_veneer@1')),
    lines.map((l) => l.replace('extent,aspect', '-')),
  ])
    assert.throws(() => compareDesign(changed.join('\n') + '\n'))
})

test('a closed two-definition graph round trips and remains a surface after inlining', () => {
  const g = open()
  assert.ok(g.read().valid)
  const initial = sample(g)
  assert.deepEqual(g.trace('chips').affects, ['layer', 'finish'])
  assert.ok(g.read().plan.origins.some((r) => r.call.join('/') === 'layer/shell'))
  assert.equal(g.read().calls.length, 4)
  const copy = open(JSON.stringify(g.save()))
  equalTile(initial, sample(copy))
  for (const as of ['layer', 'chips']) {
    assert.ok(ok(copy.apply({ op: 'inline', as })).valid)
    equalTile(initial, sample(copy))
  }
  assert.equal(copy.read().calls.length, 8)
  const expanded = copy.save()
  equalTile(initial, sample(open({ ...expanded, definitions: [] })))
  const missing = JSON.parse(file)
  missing.definitions.shift()
  assert.ok(!open(missing).read().valid)
})

test('two ratio outputs both connect but a swap changes the physical result', () => {
  const g = open()
  assert.deepEqual(
    g
      .compatible('layer', 'cover')
      .map((p) => p.port)
      .sort(),
    ['fill', 'profile'],
  )
  const before = sample(g)
  const change = { op: 'connect', as: 'layer', input: 'cover', from: { ref: 'chips', port: 'profile' } }
  assert.ok(ok(g.apply(change)).valid)
  const after = sample(g)
  assert.ok(before.planes[1].some((v, i) => i % 4 === 1 && v !== after.planes[1][i]))
  ok(g.undo())
  equalTile(before, sample(g))
})

test('only an approved revision changes the selected instance, with stable chip coverage', () => {
  const g = open(),
    clone = open(g.save()),
    digest = g.read().digest
  const tile = sample(g),
    mask = sample(g, 'chips', 'fill')
  const commands = [{ op: 'set', as: 'back', input: 'metallic', value: 0 }]
  const review = ok(
    clone.review({
      kind: 'material.proposal',
      version: 1,
      title: 'Compare substrate',
      baseDigest: digest,
      commands,
    }),
  )
  assert.ok(review.after.valid)
  assert.equal(clone.read().digest, digest)
  assert.ok(ok(clone.apply(commands, digest)).valid)
  const next = sample(clone)
  equalTile(mask, sample(clone, 'chips', 'fill'))
  assert.deepEqual(tile.planes[2], next.planes[2])
  assert.ok(
    Array.from({ length: 24 * 24 }, (_, i) => i).some(
      (i) => restoreMaterial(next, i).metallic !== restoreMaterial(tile, i).metallic,
    ),
  )
  assert.equal(clone.apply(commands, digest).ok, false)
  equalTile(tile, sample(g))
  equalTile(next, sample(clone))
  assert.equal(ok(clone.undo()).digest, digest)
  equalTile(tile, sample(clone))
})

test('changing a library body can keep the source digest but must change the graph revision', () => {
  const a = open()
  const saved = JSON.parse(file)
  saved.definitions[0].body.compose[1].options.high = 0.9
  const b = open(saved)
  const sourceDigest = (graph) => materialSourceInfo(graph.save().source, 'coupon').digest
  assert.equal(sourceDigest(a), sourceDigest(b))
  assert.notEqual(a.read().digest, b.read().digest)
  const before = sample(a)
  const after = sample(b)
  assert.ok(before.planes[1].some((v, i) => v !== after.planes[1][i]))
  const changes = [{ op: 'set', path: ['back'], input: 'metallic', expected: 1, value: 0 }]
  const patch = (baseDigest) =>
    applyMaterialVariant(
      a.save().source,
      { finish: 'coupon', baseDigest, changes },
      { functions: materialPrimitives, definitions: a.save().definitions },
    )
  assert.ok(patch(sourceDigest(a)).ok)
  assert.equal(patch(a.read().digest).ok, false)
  assert.equal(
    b.apply({ op: 'set', as: 'back', input: 'metallic', value: 0 }, a.read().digest).ok,
    false,
  )
})

test('a valid command may produce an invalid draft and a retained old plan', () => {
  const g = open(),
    before = g.read()
  const draft = ok(g.propose({ op: 'set', as: 'chips', input: 'cellM', value: 0.5 }))
  assert.equal(draft.valid, false)
  assert.equal(draft.lastGoodDigest, before.digest)
  assert.equal(g.read().digest, before.digest)
  assert.notEqual(draft.digest, before.digest)
  assert.equal(
    g.apply({ op: 'connect', as: 'layer', input: 'base', from: { ref: 'finish', port: 'value' } }).ok,
    false,
  )
  assert.equal(g.read().digest, before.digest)
})

test('same file through graph, example tool and CLI reports the example fallback extent', async () => {
  const g = open()
  const reply = ok(
    await materialTool({
      source: g.save(),
      action: 'bake',
      call: ['layer'],
      resolution: 32,
      finish: 'coupon',
    }),
  )
  const grid = { width: 32, height: 32, extentM: [1.15, 1.15] }
  const tile = sample(g, 'finish', 'value', grid)
  assert.deepEqual(reply.extentM, grid.extentM)
  equalTile(tile, reply)
  const answer = JSON.parse(
    execFileSync(
      process.execPath,
      [
        '--import',
        'tsx',
        'examples/rendering/materials/cli.ts',
        'run',
        'material',
        '-f',
        'docs/features/procedural-material/catalog/coupon.material.json',
        '--finish',
        'coupon',
        '--call',
        'layer',
        '--resolution',
        '32',
        '--action',
        'bake',
        '--json',
      ],
      { cwd: new URL('../../../../', import.meta.url), encoding: 'utf8' },
    ),
  )
  const report = ok(answer)
  assert.deepEqual(report.extentM, grid.extentM)
  assert.deepEqual(report.planes, [4096, 4096, 4096, 4096])
  assert.equal(report.digest, reply.digest)
  assert.equal(report.selected.use, 'study.facing@1')
  const real = sample(g, 'finish', 'value', { ...grid, extentM: [0.12, 0.12] })
  assert.ok(tile.planes[0].some((v, i) => v !== real.planes[0][i]))
})

test('counts are per version and path, missing evidence and duplicate observations never pass', () => {
  const conditions = materialConditions('holdout')
  assert.equal(conditions.length, 1800)
  assert.equal(materialConditions('holdout', 'full').length, 21600)
  assert.equal(conditions.length * targets.length, 1580400)
  const demo = conditions.slice(0, 2)
  const all = demo.map(({ id }) => ({ id, grade: gradeMaterial([100, 100, 100, 100, 100, 100, 100]) }))
  assert.equal(gradeMaterialMatrix(demo, all).status, 'pass')
  assert.equal(gradeMaterialMatrix(demo, all.slice(1)).status, 'incomplete')
  assert.equal(gradeMaterialMatrix(demo, [...all, ...all]).status, 'invalid')
  assert.equal(gradeMaterial([100, 100, 100, 100, null, 100, 100]).status, 'incomplete')
  assert.equal(gradeMaterial([100, 100, 100, 79, 100, 100, 100]).status, 'fail')
  const votes = Array.from({ length: 24 }, (_, i) => ({
    reviewer: 'reviewer' + i,
    choice: 'equal',
    still: true,
    motion: true,
  }))
  assert.equal(gradeMaterialVotes(votes).status, 'pass')
  assert.equal(gradeMaterialVotes(votes.slice(1)).status, 'incomplete')
  assert.equal(gradeMaterialVotes([...votes, votes[0]]).status, 'invalid')
})

test('one finite page layout fits, 878 coarsest float pages cannot share the fixed pool at once', () => {
  const layout = materialPageLayout({ coarsest: 6 })
  assert.equal(layout.width, 8192)
  assert.equal(layout.pageBytes, 1183744)
  assert.ok(layout.pageBytes + layout.scratchBytes < 64 * 1024 ** 2)
  assert.ok(layout.pageBytes * targets.length > 64 * 1024 ** 2)
  assert.throws(() => materialPageLayout({ coarsest: 7 }))
})

test('minimum per host includes scratch, two tables and a complete second slot', () => {
  const options = {
    surface: open().read().plan.surface,
    extentM: [0.12, 0.12],
    coarsest: 6,
    maxPages: 128,
  }
  const host = (budgetBytes) => createMaterialPageHost('coupon', { ...options, budgetBytes })
  const min = 1183744 + 1310720 + 136 ** 2 * 8 + 2 * 64 ** 2 * 8 + 2 * 136 ** 2 * 32
  assert.equal(min, 3891712)
  assert.equal(host(min).capacity, 1)
  assert.equal(host(min).bytes, min)
  assert.throws(
    () => host(min - 1),
    (e) => e.data?.code === 'render.material.budget',
  )
  const large = host(64 * 1024 ** 2)
  assert.equal(large.capacity, 49)
  assert.equal(large.bytes, 2707968 + 11 * 9 * 136 ** 2 * 32)
})

test('qualification sizes count both devices and keep catalog and extensions separate', () => {
  const validation = materialConditions('development').filter(
    (r) => r.resolution === 1024 || r.resolution === 4096,
  )
  assert.equal(validation.length, 720)
  assert.equal(validation.length * (47 + extras.length), 51840)
  const set = materialConditions('holdout')
  assert.equal(set.length * extras.length, 45000)
  assert.equal(set.length * (targets.length + extras.length), 1625400)
  assert.equal(materialConditions('holdout', 'full').length * targets.length, 18964800)
  assert.equal(materialConditions('holdout', 'full').length * extras.length, 540000)
})
