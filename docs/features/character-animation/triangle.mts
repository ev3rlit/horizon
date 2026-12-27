// Test data shared by the import and procedural checks, in memory only.
import assert from 'node:assert/strict'
import { AnimationMixer, LoopOnce, SkinnedMesh, Vector3 } from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
export type Options = {
  reversed?: boolean
  parentX?: number
  meshX?: number
  pivotX?: number
  turn?: boolean
  plantWeight?: number
  invalid?: 'joint' | 'bind' | 'positions'
}

export function fixture({
  reversed,
  parentX = 0,
  meshX = 0,
  pivotX = 0,
  turn,
  plantWeight,
  invalid,
}: Options) {
  const views: { buffer: number; byteOffset: number; byteLength: number }[] = []
  const accessors: object[] = []
  const parts: Buffer[] = []
  let size = 0
  const add = (type: string, count: number, values: Float32Array | Uint8Array, extra = {}) => {
    const index = views.length
    const bytes = Buffer.from(values.buffer, values.byteOffset, values.byteLength)
    assert.equal(bytes.length % 4, 0)
    views.push({ buffer: 0, byteOffset: size, byteLength: bytes.length })
    parts.push(bytes)
    size += bytes.length
    accessors.push({
      bufferView: index,
      type,
      count,
      componentType: values instanceof Uint8Array ? 5121 : 5126,
      ...extra,
    })
    return index
  }
  const f = Float32Array.of.bind(Float32Array)
  const POSITION = add('VEC3', 3, f(1, 0, 0, 0, 1, 0, 0, 0, 0), { min: [0, 0, 0], max: [1, 1, 0] })
  const NORMAL = add('VEC3', 3, f(0, 0, 1, 0, 0, 1, 0, 0, 1))
  const palette = reversed ? [3, 1] : [1, 3]
  const root = palette.indexOf(1),
    tip = palette.indexOf(3)
  const JOINTS_0 = add(
    'VEC4',
    3,
    Uint8Array.of(invalid === 'joint' ? 2 : root, tip, 0, 0, root, 0, 0, 0, tip, 0, 0, 0),
  )
  const influence = plantWeight ?? (turn ? 1 : 0.75)
  const WEIGHTS_0 = add('VEC4', 3, f(1 - influence, influence, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0))
  const delta = add('VEC3', 3, f(0.2, 0, 0, 0, 0, 0, 0, 0, 0), {
    min: [0, 0, 0],
    max: [Math.fround(0.2), 0, 0],
  })
  const inverseBindMatrices = add(
    'MAT4',
    2,
    f(...palette.flatMap((j) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, j === 3 ? -pivotX : 0, 0, 0, 1])),
  )
  const input = add('SCALAR', 2, f(0, 1), { min: [0], max: [1] })
  const output = turn
    ? add('VEC4', 2, f(0, 0, 0, 1, 0, 0, Math.SQRT1_2, Math.SQRT1_2))
    : add('VEC3', 2, f(pivotX / 2, 0, 0, pivotX / 2, 2, 0))
  if (invalid === 'bind') views[inverseBindMatrices].byteLength -= 4
  if (invalid === 'positions') views[POSITION].byteLength -= 4
  const doc = {
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [
      { children: [1, 4], translation: [parentX, 0, 0] },
      { name: 'Root', children: [2] },
      { name: 'Spacer', translation: [pivotX / 2, 0, 0], children: [3] },
      { name: 'Tip', translation: [pivotX / 2, 0, 0] },
      {
        name: 'Cloth',
        mesh: 0,
        skin: 0,
        translation: [meshX, 0, 0],
        weights: [plantWeight === undefined ? 0.5 : 0],
      },
    ],
    skins: [{ joints: palette, skeleton: 1, inverseBindMatrices }],
    meshes: [
      {
        primitives: [
          { attributes: { POSITION, NORMAL, JOINTS_0, WEIGHTS_0 }, targets: [{ POSITION: delta }] },
        ],
      },
    ],
    animations: [
      {
        samplers: [{ input, output, interpolation: 'LINEAR' }],
        channels: [{ sampler: 0, target: { node: 3, path: turn ? 'rotation' : 'translation' } }],
      },
    ],
    buffers: [{ byteLength: size }],
    bufferViews: views,
    accessors,
  }
  const json = Buffer.from(JSON.stringify(doc))
  const padded = Buffer.concat([json, Buffer.alloc((4 - (json.length % 4)) % 4, 0x20)])
  const ints = (...words: number[]) => Buffer.from(new Uint32Array(words).buffer)
  return Uint8Array.from(
    Buffer.concat([
      ints(0x46546c67, 2, 28 + padded.length + size, padded.length, 0x4e4f534a),
      padded,
      ints(size, 0x004e4942),
      ...parts,
    ]),
  ).buffer
}

export async function reference(data: ArrayBuffer) {
  const { scene, animations } = await new GLTFLoader().parseAsync(data, '')
  const mesh = scene.getObjectByName('Cloth')
  assert.ok(mesh instanceof SkinnedMesh)
  assert.equal(animations.length, 1)
  const mixer = new AnimationMixer(scene)
  const action = mixer.clipAction(animations[0]).setLoop(LoopOnce, 1)
  action.clampWhenFinished = true
  return (time: number) => {
    // A clamped LoopOnce pauses at the end. Each query must be independent, including a second pass.
    action.reset().play()
    mixer.setTime(time)
    scene.updateMatrixWorld(true)
    const points: Vector3[] = [0, 1, 2].map((i) =>
      mesh.getVertexPosition(i, new Vector3()).applyMatrix4(mesh.matrixWorld),
    )

    return points
  }
}
