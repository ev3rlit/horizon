import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { verifyFilm } from '@everlight/rendering/offline/node'
import { hash } from '../03/collect.mjs'
export function film(view, seed) {
  const root = join('artifacts/hybrid-lighting/04/reference', view.id, 'cold/still')
  const pair = JSON.parse(readFileSync(join(root, 'pair.json')))
  assert.deepEqual(pair.frame, {
    viewKey: view.stillView[0],
    sourceKey: view.source[0],
    time: 7.68,
    size: view.size,
  })
  const path = join(root, String(seed))
  const m = verifyFilm(path)
  assert.equal(m.publication, pair.records.find((r) => r.seed === seed).publication)
  const length = view.size[0] * view.size[1]
  function read(name, Type = Float64Array) {
    const { digest } = m.files.find((f) => f.name === name)
    const bytes = readFileSync(join(path, digest + '.bin'))
    assert.equal(hash(bytes), digest)
    const data = new Type(bytes.buffer, bytes.byteOffset, bytes.byteLength / Type.BYTES_PER_ELEMENT)
    assert.equal(
      data.length,
      length * (['instance', 'depth', 'counts', 'variance'].includes(name) ? 1 : 3),
    )
    return data
  }
  assert(read('counts', Uint32Array).every((n) => n === 256))
  return { read, length, key: m.key, publication: m.publication }
}
