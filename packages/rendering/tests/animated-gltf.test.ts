import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, reference } from '../../../docs/features/character-animation/triangle.mts'
import { decodeAnimatedGltf, sampleAnimatedGltf } from '../src/integration'
import { loadGltf } from '../src/host'
import { Matrix4, Vector3 } from 'three'

const selection = { asset: 'triangle', revision: 1, scene: 0, meshNode: 4, primitive: 0, clip: 0 }
function editable() {
  const data = fixture({})
  const length = new DataView(data).getUint32(12, true)
  const json = JSON.parse(new TextDecoder().decode(new Uint8Array(data, 20, length)))
  const bytes = new Uint8Array(data, 28 + length)
  json.buffers[0].uri = 'mesh.bin'
  const read = () =>
    decodeAnimatedGltf(JSON.stringify(json), selection, async (uri) => {
      assert.equal(uri, 'mesh.bin')
      return bytes
    })
  return { json, bytes, read }
}
test('animated GLB keeps the palette and ordinary ancestors across 108 positions, static loader remains static', async () => {
  for (const options of [
    {},
    { pivotX: 1 },
    { parentX: 10 },
    { meshX: 7 },
    { pivotX: 1, parentX: 10, meshX: 7 },
    { turn: true },
  ]) {
    for (const reversed of [false, true]) {
      const data = fixture({ ...options, reversed })
      const old = await loadGltf(data)
      assert.deepEqual([old.meshes.length, old.instances.length], [1, 1])
      // The static loader reports each ignored vertex stream as well as the
      // three unsupported animation features. Check the complete diagnostics.
      assert.deepEqual([...old.notes].sort(), [
        'Animations are not loaded.',
        'Morph targets are not loaded; the base shape is used.',
        'Skins are not loaded; meshes keep their bind pose.',
        'Vertex attribute JOINTS_0 is not loaded.',
        'Vertex attribute WEIGHTS_0 is not loaded.',
      ])
      const decoded = await decodeAnimatedGltf(data, selection)
      assert.ok(decoded.ok, JSON.stringify(decoded))
      const asset = decoded.value
      const oracle = await reference(data)
      assert.deepEqual(asset.jointKeys, reversed ? ['node:3', 'node:1'] : ['node:1', 'node:3'])
      assert.equal(asset.nodes.find((n) => n.index === 3)!.parent, 2)
      for (const time of [0, 0.5, 1]) {
        const { globals, weights } = sampleAnimatedGltf(asset, time)
        const expected = oracle(time)
        for (const [i, p] of asset.geometry.positions.entries()) {
          const base = new Vector3(...p).addScaledVector(
            new Vector3(...asset.targets[0].positions![i]),
            weights[0],
          )
          const actual = new Vector3()
          for (const row of asset.rows.filter((r) => r.vertexKey === asset.geometry.pointKeys[i])) {
            const inverse = new Matrix4().fromArray(
              asset.inverseBind[asset.jointKeys.indexOf(row.jointKey)],
            )
            actual.addScaledVector(
              base
                .clone()
                .applyMatrix4(inverse)
                .applyMatrix4(new Matrix4().fromArray(globals[row.jointKey])),
              row.weight,
            )
          }
          assert.ok(actual.distanceTo(expected[i]) < 1e-6)
        }
      }
    }
  }
})
test('malformed dynamic inputs are rejected without static fallback or implicit I/O', async () => {
  for (const invalid of ['joint', 'bind', 'positions'] as const) {
    const decoded = await decodeAnimatedGltf(fixture({ invalid }), selection)
    assert.equal(decoded.ok, false)
    assert.equal(decoded.error.path[0], invalid === 'joint' ? 'meshes' : 'accessors')
  }
  for (const problem of [
    'zeroSlot',
    'duplicate',
    'cubic',
    'cycle',
    'sum',
    'key',
    'missing',
    'sparse',
    'overflow',
    'matrix',
  ]) {
    const { json, bytes, read } = editable()
    if (problem === 'zeroSlot') bytes[json.bufferViews[2].byteOffset + 2] = 2
    if (problem === 'duplicate') json.animations[0].channels.push(json.animations[0].channels[0])
    if (problem === 'cubic') json.animations[0].samplers[0].interpolation = 'CUBICSPLINE'
    if (problem === 'cycle') json.nodes[3].children = [0]
    if (problem === 'sum')
      new DataView(bytes.buffer, bytes.byteOffset).setFloat32(json.bufferViews[3].byteOffset, 0.2, true)
    if (problem === 'key')
      new DataView(bytes.buffer, bytes.byteOffset).setFloat32(
        json.bufferViews[6].byteOffset + 4,
        0,
        true,
      )
    if (problem === 'sparse')
      json.accessors[4].sparse = {
        count: 2,
        indices: { bufferView: 2, componentType: 5121, byteOffset: 2 },
        values: { bufferView: 4 },
      }
    if (problem === 'overflow') json.accessors[0].count = Number.MAX_SAFE_INTEGER
    if (problem === 'matrix') json.nodes[3].matrix = new Matrix4().toArray()
    const result =
      problem === 'missing' ? await decodeAnimatedGltf(JSON.stringify(json), selection) : await read()
    assert.equal(result.ok, false, problem)
    assert.ok(result.error.path.length > 0)
  }
})
test('normalised integer weights are verified before conversion, including all sets', async () => {
  for (const componentType of [5121, 5123]) {
    const { json, bytes, read } = editable()
    const max = componentType === 5121 ? 255 : 65535
    const a = (max + 1) / 4
    Object.assign(json.accessors[3], { componentType, normalized: true })
    const values =
      componentType === 5121
        ? new Uint8Array(bytes.buffer, bytes.byteOffset + json.bufferViews[3].byteOffset, 12)
        : new Uint16Array(bytes.buffer, bytes.byteOffset + json.bufferViews[3].byteOffset, 12)
    values.set([a, max - a, 0, 0, max, 0, 0, 0, max, 0, 0, 0])
    const good = await read()
    assert.ok(good.ok)
    assert.equal(good.value.rows[0].weight, a / max)
    values[1]--
    assert.equal((await read()).ok, false)
  }
})
test('sparse target, omitted inverse bind, node weights and STEP respect original keys', async () => {
  const { json, bytes, read } = editable()
  delete json.skins[0].inverseBindMatrices
  json.meshes[0].weights = [0.25]
  delete json.accessors[4].bufferView
  json.accessors[4].sparse = {
    count: 1,
    indices: { bufferView: 2, componentType: 5121 },
    values: { bufferView: 4 },
  }
  json.animations[0].samplers[0].interpolation = 'STEP'
  new DataView(bytes.buffer, bytes.byteOffset).setFloat32(json.bufferViews[6].byteOffset, 0.25, true)
  const result = await read()
  assert.ok(result.ok)
  const asset = result.value
  assert.deepEqual(asset.inverseBind[1], new Matrix4().toArray())
  assert.deepEqual(asset.weights, [0.5])
  assert.deepEqual(asset.targets[0].positions, [
    [Math.fround(0.2), 0, 0],
    [0, 0, 0],
    [0, 0, 0],
  ])
  for (const time of [1, 0.75, -1, 0.25, 2])
    assert.equal(sampleAnimatedGltf(asset, time).globals['node:3'][13], time < 1 ? 0 : 2)
})
test('five positive influences survive both sets, the fifth joint remains visible', async () => {
  const { json, bytes } = editable()
  delete json.skins[0].inverseBindMatrices
  json.nodes[1].children.push(5, 6)
  json.nodes.push({ name: 'A' }, { name: 'B', translation: [0, 1, 0] })
  json.skins[0].joints = [1, 2, 3, 5, 6]
  const attrs = json.meshes[0].primitives[0].attributes
  const expanded = new Uint8Array(bytes.byteLength + 60)
  expanded.set(bytes)
  expanded.set([0, 1, 2, 3], json.bufferViews[2].byteOffset)
  new Float32Array(expanded.buffer, json.bufferViews[3].byteOffset, 4).fill(0.2)
  expanded[bytes.byteLength] = 4
  new Float32Array(expanded.buffer, bytes.byteLength + 12, 1)[0] = 0.2
  json.buffers[0].byteLength = expanded.byteLength
  attrs.JOINTS_1 =
    json.accessors.push({
      ...json.accessors[2],
      bufferView: json.bufferViews.push({ buffer: 0, byteOffset: bytes.byteLength, byteLength: 12 }) - 1,
    }) - 1
  attrs.WEIGHTS_1 =
    json.accessors.push({
      ...json.accessors[3],
      bufferView:
        json.bufferViews.push({ buffer: 0, byteOffset: bytes.byteLength + 12, byteLength: 48 }) - 1,
    }) - 1
  const read = () => decodeAnimatedGltf(JSON.stringify(json), selection, async () => expanded)
  const decoded = await read()
  assert.ok(decoded.ok, JSON.stringify(decoded))
  const positive = decoded.value.rows.filter((r) => r.vertexKey === 'vertex:0' && r.weight > 0)
  assert.equal(positive.length, 5)
  const { globals } = sampleAnimatedGltf(decoded.value, 0)
  assert.ok(
    Math.abs(positive.reduce((sum, r) => sum + r.weight * globals[r.jointKey][13], 0) - 0.2) < 1e-6,
  )
  expanded[bytes.byteLength] = 1
  assert.equal((await read()).ok, false)
  delete attrs.WEIGHTS_1
  assert.equal((await read()).ok, false)
})
