import { attempt, EngineFault, issue } from '../result.js'
import type { SignalObservation } from '../signals/observe.js'
import type { ScenePlan } from './compile.js'
import type { SceneNode } from './schema.js'

export type SceneReader = Parameters<SignalObservation['evaluate']>[0]
export type Pose = {
  x: number
  y: number
  z: number
  rx: number
  ry: number
  rz: number
  sx: number
  sy: number
  sz: number
  visible: boolean
}
function pose(node: SceneNode): Pose {
  const [x, y, z] = node.position ?? [
      0,
      node.kind === 'hemisphere' || node.kind === 'directional' ? 1 : 0,
      0,
    ],
    [rx, ry, rz] = node.rotation ?? [0, 0, 0],
    [sx, sy, sz] = node.scale ?? [1, 1, 1]
  return { x, y, z, rx, ry, rz, sx, sy, sz, visible: node.visible ?? true }
}
function invalid(id: string, code: string): never {
  throw new EngineFault(issue('scene.' + code, { kind: 'rejection', context: { id } }))
}
function instances(node: Extract<SceneNode, { kind: 'instances' }>) {
  const { capacity, id } = node
  const transforms = new Float64Array(capacity * 9)
  const colors = node.colors ? new Uint32Array(capacity) : undefined
  let count = 0,
    dropped = 0,
    revision = 0
  /** Remove every copy. Call it before pushing a new frame. */
  function clear() {
    count = 0
    dropped = 0
    revision++
  }
  /** Add one copy at a position, with its scale and its rotation in radians. A color is
   * accepted only when the instances node declares `colors: true`; past the capacity it
   * fails unless `overflow` is 'truncate'. */
  function push(
    x: number,
    y: number,
    z: number,
    sx = 1,
    sy = sx,
    sz = sx,
    rx = 0,
    ry = 0,
    rz = 0,
    color?: number | string,
  ) {
    if (count >= capacity) {
      if (node.overflow !== 'truncate') invalid(id, 'overflow')
      dropped++
      return false
    }
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      !Number.isFinite(z) ||
      !Number.isFinite(rx) ||
      !Number.isFinite(ry) ||
      !Number.isFinite(rz) ||
      !Number.isFinite(sx) ||
      !Number.isFinite(sy) ||
      !Number.isFinite(sz) ||
      sx < 0 ||
      sy < 0 ||
      sz < 0
    )
      invalid(id, 'transform')
    if (color !== undefined && !colors) invalid(id, 'colors')
    if (colors) {
      const value =
        typeof color === 'string'
          ? /^#[0-9a-f]{6}$/i.test(color)
            ? parseInt(color.slice(1), 16)
            : NaN
          : (color ?? 0xffffff)
      if (!Number.isInteger(value) || value < 0 || value > 0xffffff) invalid(id, 'color')
      colors[count] = value
    }
    let i = count * 9
    transforms[i++] = x
    transforms[i++] = y
    transforms[i++] = z
    transforms[i++] = sx
    transforms[i++] = sy
    transforms[i++] = sz
    transforms[i++] = rx
    transforms[i++] = ry
    transforms[i] = rz
    count++
    revision++
    return true
  }
  return Object.freeze({
    transforms,
    colors,
    clear,
    push,
    get count() {
      return count
    },
    get revision() {
      return revision
    },
    get dropped() {
      return dropped
    },
  })
}
/** The copies of one instances node for the current frame, from `state.batch(id)`. */
export type InstanceBuffer = ReturnType<typeof instances>
/** Create the values that change while a compiled scene runs: poses, instance batches and
 * signal samples. A renderer creates its own, so read `stage.state` there. */
export function createSceneState(plan: ScenePlan) {
  const poses = plan.nodes.map((row) => pose(row.item))
  const batches = plan.nodes.map(({ item }) => (item.kind === 'instances' ? instances(item) : undefined))
  const samples = new Float64Array(plan.observations.length)
  const uniforms = plan.uniforms.map(({ item, width }) =>
    item.kind === 'constant' ? new Float32Array(item.values) : new Float32Array(width),
  )
  const dynamic = plan.uniforms.flatMap(({ item, samples }, i) =>
    item.kind === 'signals' || item.kind === 'time' ? [{ item, samples, values: uniforms[i] }] : [],
  )
  function slot(id: string) {
    return plan.slot(id) ?? invalid(id, 'node')
  }
  /** Read the bound game signals into poses and uniforms. */
  function sample(reader?: SceneReader, time?: number) {
    if (plan.usesTime && (typeof time !== 'number' || time < 0 || !Number.isFinite(Math.fround(time))))
      invalid('time', 'time')
    // Stage all pose and uniform reads before publishing either.
    for (let i = 0; i < plan.observations.length; i++) {
      if (!reader) invalid('game', 'reader')
      const { observer, source } = plan.observations[i]
      const result = observer.evaluate(reader)
      if (!result.ok) throw new EngineFault({ ...result.error, path: [...source, ...result.error.path] })
      samples[i] = result.value
    }
    for (const binding of dynamic) {
      for (const index of binding.samples)
        if (!Number.isFinite(Math.fround(samples[index]))) invalid(binding.item.name, 'uniformRange')
    }
    for (const {
      sample,
      slot,
      item: { channel },
    } of plan.inputs) {
      if (channel === 'visible') poses[slot].visible = samples[sample] > 0
      else poses[slot][channel] = samples[sample]
    }
    for (const binding of dynamic) {
      if (binding.item.kind === 'time') binding.values[0] = time!
      else
        for (let i = 0; i < binding.samples.length; i++) binding.values[i] = samples[binding.samples[i]]
    }
  }
  function validate() {
    for (let i = 0; i < poses.length; i++) {
      const p = poses[i]
      if (
        !Number.isFinite(p.x) ||
        !Number.isFinite(p.y) ||
        !Number.isFinite(p.z) ||
        !Number.isFinite(p.rx) ||
        !Number.isFinite(p.ry) ||
        !Number.isFinite(p.rz) ||
        !Number.isFinite(p.sx) ||
        !Number.isFinite(p.sy) ||
        !Number.isFinite(p.sz) ||
        p.sx <= 0 ||
        p.sy <= 0 ||
        p.sz <= 0 ||
        typeof p.visible !== 'boolean'
      )
        invalid(plan.nodes[i].item.id, 'pose')
    }
  }
  return Object.freeze({
    plan,
    uniforms: Object.freeze(uniforms),
    poses: Object.freeze(poses),
    batches: Object.freeze(batches),
    validate,
    /** The position, rotation, scale and visibility of a node. Assign to its fields to move
     * the node. */
    pose: (id: string) => poses[slot(id)],
    /** The copies of an instances node. Clear it and push again each frame. */
    batch: (id: string) => batches[slot(id)] ?? invalid(id, 'batch'),
    sample,
    trySample: (reader?: SceneReader, time?: number) =>
      attempt(() => sample(reader, time), 'runtime', 'scene.sample'),
  })
}
/** What changes while a scene runs. Write poses and batches here, then draw. */
export type SceneState = ReturnType<typeof createSceneState>
