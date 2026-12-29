import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { createMaterialGraph } from '@everlight/rendering/material'
import {
  catalogHost,
  composeCatalogEntry,
  catalogEntry,
} from '../../../../../examples/rendering/materials/catalog/index'
import { microstructureSchema } from '../../../../../examples/rendering/materials/catalog/types'
import { read, hash } from '../improvement/reference.mjs'
import { scope, keyOf, original, calls, parentTrial } from './prior.mjs'
import { fitter } from './fit.mjs'
import { balancedFitter } from './balance.mjs'
import { momentFitter } from './moments.mjs'
import { structuralFitter } from './register.mjs'
import { residualFitter } from './residual.mjs'
import { regionalFitter } from './zone.mjs'
import { numericalFitter } from './calibrate.mjs'
import { stationaryFitter } from './stationary.mjs'
import { submit, event } from './ledger.mjs'
import { compatible, plans } from './combine.mjs'
import { table } from './screen.mjs'

const [previous, folder, name, ...ids] = process.argv.slice(2)
assert.ok(['p4', 'p5', 'p6', 's7', 'p7', 't7', 'n6', 'n5', 'n4', 'r6', 'j6'].includes(name))
const change = Number(name.slice(1))
const impact = scope(join(previous, 'native/after-graphs'))
const combined = new Map<string, any>()
if (name === 'j6') {
  const { data, queue } = table(folder, compatible, true)
  for (const [id, item] of plans(data, queue)) combined.set(id, item)
}
const methods: Record<string, () => (id: string) => Record<string, unknown>> = {
  p4: () => fitter(folder),
  p5: () => balancedFitter(previous, folder),
  p6: () => momentFitter(previous, folder),
  s7: () => structuralFitter(folder),
  p7: () => residualFitter(previous, folder),
  t7: () => regionalFitter(folder),
  n6: () => numericalFitter(folder, previous),
  r6: () => numericalFitter(folder, previous, true),
  n5: () => stationaryFitter(previous, folder, true),
  n4: () => stationaryFitter(previous, folder, false),
  j6: () => (id: string) => combined.get(id)?.settings ?? {},
}
const fit = methods[name]()
const code = [
  'examples/rendering/materials/catalog/art-detail.ts',
  'examples/rendering/materials/catalog/art.ts',
  'examples/rendering/materials/catalog/art-patterns.ts',
  'packages/rendering/src/features/material/primitives.ts',
]
const implementation = Object.fromEntries(code.map((path) => [path, hash(readFileSync(path))]))
const version = keyOf(implementation)
const output = join(folder, name)
mkdirSync(output, { recursive: true })
const previousFile = join(output, 'version-' + version + '.json')
if (existsSync(previousFile)) assert.deepEqual(read(previousFile), { implementation, version })
else writeFileSync(previousFile, JSON.stringify({ implementation, version }) + '\n')
assert.ok(ids.every((id) => impact.has(id)))
let submitted = 0
submit(folder, (charge: any) => {
  for (const [id, roles] of impact) {
    if (ids.length && !ids.includes(id)) continue
    const baseline = { ...catalogEntry(id), microstructure: undefined }
    const old = original.get(id).samples[1]
    assert.equal(keyOf(composeCatalogEntry(baseline)), old.key, id)
    for (const [recipe, values] of Object.entries(fit(id))) {
      const folderName = join(output, recipe)
      mkdirSync(folderName, { recursive: true })
      const file = join(folderName, id)
      const params = microstructureSchema.parse(values)
      const source = composeCatalogEntry({ ...baseline, microstructure: params })
      assert.deepEqual(calls(source), roles)
      const text = JSON.stringify(source)
      const key = hash(text)
      if (existsSync(file + '.json')) {
        const meta = read(file + '.json')
        // A later generator may also support another strategy. The prior
        // closed graph, coefficients and its original charge stay frozen.
        assert.deepEqual([meta.key, meta.params], [key, params])
        const check = createMaterialGraph({ ...catalogHost, source }).read()
        assert.ok(check.valid && check.digest === meta.digest)
        assert.equal(hash(readFileSync(file + '.graph')), key)
        continue
      }
      // A recombination reuses three controls, each with its own submission.
      const donor = combined.get(id)?.donors[recipe]
      if (donor) {
        const prior = read(join(folder, donor.stage, recipe, id + '.json'))
        assert.deepEqual([prior.serial, prior.key, prior.params], [donor.serial, key, params])
        writeFileSync(file + '.graph', text)
        writeFileSync(file + '.json', JSON.stringify(prior) + '\n')
        continue
      }
      // The fourth corner repeats the existing substrate of this fit.
      // It is observed again, retaining its original identity and charge.
      const parent = parentTrial(folder, name, id)
      if (parent) {
        const prepared = read(join(folder, parent, 'paired', id + '.json'))
        if (recipe === 'neutral') assert.equal(key, prepared.key, id)
        if (key === prepared.key) {
          assert.deepEqual(params, prepared.params)
          writeFileSync(file + '.graph', text)
          writeFileSync(file + '.json', JSON.stringify({ ...prepared, recipe }) + '\n')
          continue
        }
      }
      const entry = charge({
        change,
        recipe: name === 'j6' ? 'combined' : recipe,
        component: ['p7', 'j6', 'r6'].includes(name) || name.startsWith('n') ? 'numeric' : 'structure',
        id,
        base: old.key,
        version,
        key,
        params,
      })
      const serial = entry.serial
      try {
        const state = createMaterialGraph({ ...catalogHost, source }).read()
        assert.ok(state.valid && state.plan, JSON.stringify(state.issues))
        const info = {
          id,
          serial,
          recipe,
          version,
          key,
          digest: state.digest,
          steps: state.plan.steps.length,
          params,
        }
        writeFileSync(file + '.graph', text)
        writeFileSync(file + '.json', JSON.stringify(info) + '\n')
        submitted++
        if (ids.length || submitted % 160 === 0) console.log(serial, id, recipe, info.steps)
      } catch (error) {
        event(folder, { serial, stage: 'link', status: 'failed', message: String(error) })
        throw error
      }
    }
  }
})
console.log('prepared', submitted, version)
