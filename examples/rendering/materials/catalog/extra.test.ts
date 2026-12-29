import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createMaterialGraph,
  evaluateMaterialTransfer,
  materialPalette,
  materialPrimitives,
  materialTransferPixel,
  moveMaterialBoundary,
  type MaterialGraphFile,
} from '@everlight/rendering/material'
import { catalogEntries, catalogVariants, openCatalogEntry } from './index'
import { extraOptics } from './extra'
import { samples } from './extra-samples'

const open = (file: MaterialGraphFile) =>
  createMaterialGraph({
    source: JSON.stringify(file),
    functions: materialPrimitives,
    palette: materialPalette,
  })
const ray = (id: string, variant?: string) => evaluateMaterialTransfer(extraOptics(id, variant))
function tile(g: ReturnType<typeof open>) {
  const { out, catalog } = g.read()
  assert.ok(out && catalog?.extentM)
  const result = g.inspect(out.ref, out.port, { width: 8, height: 8, extentM: catalog.extentM })
  assert.ok(result.ok, JSON.stringify(result))
  assert.ok(result.value.planes.every((p) => p.every(Number.isFinite)))
  return result.value.planes
}

test('All X targets and their named states survive a closed public graph, inline, undo and spectral trace', () => {
  const extras = catalogEntries.filter((e) => e.family.startsWith('X'))
  assert.equal(extras.length, 25)
  assert.deepEqual(Object.keys(samples).sort(), extras.map((e) => e.id).sort())
  const visited = new Set<string>()
  for (const entry of extras) {
    const states = catalogVariants(entry.id)
    assert.ok(states.length >= 2)
    for (const [i, state] of states.entries()) {
      const file = openCatalogEntry(entry.id, state)
      const use = file.definitions.at(-1)!.use
      assert.equal(use, i === 0 ? entry.use : entry.use.replace('@1', '.' + state + '@1'))
      assert.ok(!visited.has(use))
      visited.add(use)
      const g = open(file)
      assert.ok(g.read().valid, use)
      const before = tile(g)
      const digest = g.read().digest
      assert.ok(g.apply({ op: 'inline', as: 'material' }).ok)
      assert.ok(g.read().valid, use)
      assert.deepEqual(tile(g), before, use)
      assert.ok(g.undo().ok)
      assert.equal(g.read().digest, digest)
      assert.deepEqual(g.save().catalog?.optics, file.catalog?.optics)
      const spectrum = evaluateMaterialTransfer(g.save().catalog!.optics!)
      assert.deepEqual(
        spectrum.map((c) => c.wavelengthNm),
        [650, 550, 430],
      )
      for (const p of spectrum) {
        const energy = p.reflected + p.transmitted + p.scattered + p.absorbed + p.remaining
        assert.ok(Math.abs(energy - 1) < 1e-6 && p.remaining < 0.005, use)
      }
    }
  }
  assert.equal(visited.size, 87)
  assert.throws(() => openCatalogEntry('silver', 'cast'))
  assert.throws(() => extraOptics('unknown'))
})

test('Oxidation, contact, film and anisotropy have independent controls', () => {
  const g = open(openCatalogEntry('brass'))
  const original = tile(g)
  assert.ok(g.apply({ op: 'set', as: 'material', input: 'contact', value: 0 }).ok)
  assert.notDeepEqual(tile(g), original)
  assert.ok(g.undo().ok)
  assert.ok(g.apply({ op: 'set', as: 'material', input: 'oxide', value: 0 }).ok)
  assert.notDeepEqual(tile(g), original)
  assert.notEqual(ray('silver')[0].reflected, ray('silver', 'rotated')[0].reflected)
  assert.notEqual(ray('titanium', 'bare')[1].reflected, ray('titanium', 'anodized')[1].reflected)
  assert.ok(ray('gold')[0].reflected > ray('gold')[2].reflected)
  const c = tile(open(openCatalogEntry('copper', 'worn')))
  assert.notDeepEqual(c[1], tile(open(openCatalogEntry('copper', 'patinated')))[1])
})

test('Tinted and etched sheets separate absorption, angular footprint and coverage', () => {
  const thin = ray('tinted_glass', 'thin'),
    thick = ray('tinted_glass', 'thick')
  for (const [c, v] of thin.entries()) assert.ok(v.transmitted > thick[c].transmitted)
  const footprint = (state: string) => {
    const spec = extraOptics('frosted_glass', state)
    return materialTransferPixel(evaluateMaterialTransfer(spec), {
      backgroundZM: -0.5,
      pixelM: 0.001,
      roughness: spec.roughness!,
      incidentXYM: [0, 0],
      diffusion: [0, 0, 0],
      reflection: [1, 1, 1],
    }).channel[0][3]
  }
  assert.ok(footprint('etched') > footprint('smooth'))
  const crossed = ray('pane', 'crossed')[0]
    .events.slice(0, 4)
    .map((e) => e.to)
  assert.deepEqual(crossed, ['front', 'outside', 'rear', 'outside'])
})

test('Cut faces, inclusions and liquid contact create genuine independent geometric paths', () => {
  const incoming = { originM: [0.002, 0, 0.1], direction: [0.03, 0, -1] } as const
  const gem = evaluateMaterialTransfer(extraOptics('cut_gem'), incoming)
  const achromatic = evaluateMaterialTransfer(extraOptics('cut_gem', 'fixedIndex'), incoming)
  assert.ok(gem[0].events.some((e) => e.totalInternal))
  assert.notDeepEqual(gem[0].exits[0].direction, gem[2].exits[0].direction)
  assert.deepEqual(achromatic[0].exits, achromatic[2].exits)
  const near = ray('included_quartz', 'near')[0].events.find((e) => e.to === 'inclusion')!
  const far = ray('included_quartz', 'far')[0].events.find((e) => e.to === 'inclusion')!
  assert.ok(near.atM[2] > far.atM[2])
  const nested = extraOptics('liquid_in_glass')
  const sequence = (v: typeof nested) =>
    evaluateMaterialTransfer(v)[0]
      .events.slice(0, 4)
      .map((e) => e.to)
  assert.deepEqual(sequence(nested), ['shell', 'liquid', 'shell', 'outside'])
  assert.deepEqual(sequence(moveMaterialBoundary(nested, 'liquid', { kind: 'level', levelM: -0.01 })), [
    'shell',
    'cavity',
    'shell',
    'outside',
  ])
  assert.deepEqual(sequence(extraOptics('bottle')), ['shell', 'cavity', 'shell', 'outside'])
  assert.ok(ray('turbid_water', 'silt')[0].scattered > ray('turbid_water', 'clear')[0].scattered)
  assert.notEqual(ray('silicone', 'sealed')[1].scattered, ray('silicone', 'reversed')[1].scattered)
  assert.ok(ray('skin', 'edge')[1].scattered < ray('skin', 'balanced')[1].scattered)
})
