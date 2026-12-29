// Compile the actual measured programs and compare their identifiers to
// every recorded stage. The calibration sample is a replay of the prior
// release, and uses its own original observer.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { compileObserver, observerProgram } from '../improvement/observer-program.mjs'
import { hash } from '../improvement/reference.mjs'
import { original, spectra } from './prior.mjs'

export async function observers() {
  const worker = async (stem, prior = false) => {
    const path = fileURLToPath(new URL(stem + '-worker.mts', import.meta.url))
    return (await compileObserver(path, prior)).observer
  }
  const pins = {
    grid: (await observerProgram()).observer,
    bands: (await observerProgram(true)).observer,
    basis: await worker('basis', true),
    anchor: await worker('anchor'),
    trial: await worker('trial'),
    geometry: await worker('geometry'),
    script: hash(readFileSync(new URL('../improvement/grid-client.mjs', import.meta.url))),
  }
  for (const [id, row] of original) {
    assert.equal(row.script, pins.script, id)
    assert.equal(row.observer, pins.grid, id)
    assert.equal(spectra.get(id).observer, pins.bands, id)
  }
  return pins
}
export function verifyObservers(pins, { features, tests }) {
  for (const [id, record] of tests) {
    const { basis, anchor } = features.get(id)
    const old = original.get(id)
    for (const [sample, kind] of [
      [basis, 'basis'],
      [anchor, 'anchor'],
    ]) {
      if (!sample) continue
      for (const k of [
        'id',
        'browser',
        'width',
        'height',
        'script',
        'extentM',
        'basisHash',
        'sourceHash',
      ]) {
        assert.deepEqual(sample[k], old[k], id + ' ' + k)
      }
      assert.equal(sample.observer, pins[kind], id)
    }
    for (const row of record.tests) assert.equal(row.observer, pins.trial, id + ' ' + row.stage)
  }
}
