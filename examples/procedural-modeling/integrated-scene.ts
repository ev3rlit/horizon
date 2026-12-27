import {
  createRenderer,
  lookAt,
  modelWorld,
  type Mesh,
  type Camera,
  type RenderWorld,
} from '../../packages/rendering/src/host'
import type { Device, Pixels } from '../../packages/rendering/src/backend'
import { feature, render } from '../../packages/rendering/src/index'
import { defineMaterial, color, surface } from '../../packages/rendering/src/features/material'
import { pickModelFace, type ModelArtifact } from '../../packages/engine/src/modeling/index.js'
import { assets, edits } from '../../docs/features/procedural-modeling/verification/p3-reference.mts'
import { openAssetPreview, initial, read, type Asset } from './p3-assets'
import { openPlant, posePlant } from './p4-plant'
import { visibility, markTriangles } from './p2-passes'
import { inspectionFor, size } from './verify-scene'
import { audit } from './verify-view'

export type Subject = Asset | 'plant'
export type Route = 'partial' | 'full'
const inspection = render.define(
  'ModelIntegration',
  inspectionFor(
    defineMaterial('standard', surface.of({ color: color.surface(), metallic: 0.38, roughness: 0.52 })),
  ),
  feature(
    'selection',
    { category: 'debug', description: 'Pick the triangle actually visible on screen.' },
    ...visibility(true),
  ),
)
function cameraFor(subject: Subject): Camera {
  const position =
    subject === 'plant'
      ? ([0, 1.5, 5] as const)
      : subject === 'B04'
        ? ([186, 300, 124] as const)
        : ([0, 36, 0] as const)
  return {
    position,
    rotation:
      subject === 'plant' ? [0, 0, 0, 1] : lookAt(position, [position[0], 0, position[2]], [0, 0, -1]),
    near: 0.1,
    fov: 2 * Math.atan(0.5),
    aperture: 8,
    shutter: 1 / 125,
    iso: 100,
  }
}
function readPixel(p: Pixels, x: number, y: number, channels: number) {
  if (
    !(p.data instanceof Float32Array) ||
    p.width !== size[0] ||
    p.height !== size[1] ||
    p.channels !== channels
  )
    throw Error('Invalid probe dimensions')
  const at = (y * p.width + x) * channels
  return Array.from(p.data.subarray(at, at + channels))
}
function verify(
  subject: Subject,
  artifact: ModelArtifact,
  tick: number,
  visible: Pixels,
  depth: Pixels,
  target?: { position: number[]; capY: number },
) {
  const camera = cameraFor(subject)
  const part = subject === 'plant' ? 'movingLeaf' : subject === 'B04' ? 'p15_15' : 'ship/armor/port'
  const i = artifact.instances.findIndex((a) => a.part === part),
    draw = artifact.instances[i]
  const distance = target ? camera.position[1] - target.capY : 5
  const [x, y] = target
    ? [
        Math.floor(640 + (720 * (target.position[0] - camera.position[0])) / distance),
        Math.floor(360 + (720 * (target.position[2] - camera.position[2])) / distance),
      ]
    : [
        [730, 372],
        [711, 350],
        [687, 335],
      ][tick]
  const [stamp, tag, red, relativeX] = readPixel(visible, x, y, 4)
  const z = readPixel(depth, x, y, 1)[0]
  if (
    stamp !== i + 1 + tick * 2048 ||
    !(Math.abs(z - 0.1 / distance) <= 1e-6) ||
    !(Math.abs(red - draw.tint[0]) < 1e-5) ||
    !(Math.abs(relativeX - (draw.matrix[9] - camera.position[0])) < 1e-5)
  )
    throw Error(
      'Unexpected owner, pose or material ' +
        JSON.stringify({ part, tick, i, x, y, stamp, tag, red, relativeX, z, distance }),
    )
  const hit = read(
    pickModelFace(artifact, { revision: artifact.revision, instance: draw.id, triangle: tag - 1 }),
  )
  if (
    hit.part !== part ||
    (target ? hit.face[1] !== 'cap' : JSON.stringify(hit.face) !== '["leaf","face","abc"]')
  )
    throw Error('Wrong face ' + JSON.stringify(hit))
  return {
    hit,
    pixel: [x, y],
    depth: z,
    expectedDepth: 0.1 / distance,
    red,
    relativeX,
    stamp,
    triangle: tag - 1,
  }
}

export async function openInspection(device: Device, subject: Subject, mode: Route) {
  const log = audit(device)
  const renderer = createRenderer({ device: log.wrapped })
  const marked = new WeakMap<Mesh, Mesh>()
  const opened = subject === 'plant' ? openPlant() : undefined
  const plant = opened?.model
  const preview = subject === 'plant' ? undefined : openAssetPreview(subject, mode)
  const rows = subject === 'plant' ? [] : [...edits(assets.find((a) => a.id === subject)!)]
  const state = { ...initial }
  function prepare(tick: number) {
    const row = rows[tick - 1]
    if (row) {
      if (row.base !== tick - 1 || state[row.field] !== row.before) throw Error('Out of order')
      Object.assign(state, { [row.field]: row.value })
    }
    const posed = plant ? posePlant(plant, tick) : undefined
    const asset = preview ? read(preview(state, tick)) : undefined
    const artifact = asset?.artifact ?? posed!.artifact
    if (
      row &&
      asset &&
      (row.expected.capY !== asset.target.capY ||
        row.expected.color !== asset.target.color ||
        row.expected.position.some((v, j) => v !== asset.target.position[j]))
    )
      throw Error('Unexpected edit result')
    const scene = asset?.world ?? modelWorld(artifact, { id: subject })
    const world: RenderWorld = {
      ...scene,
      meshes: scene.meshes.map((mesh) => {
        let saved = marked.get(mesh)
        if (!saved) {
          saved = markTriangles(mesh)
          marked.set(mesh, saved)
        }
        return saved
      }),
      surfaces: scene.surfaces.map((s, i) => ({ ...s, extra: [0, 0, 0, 0, i + 1 + 2048 * tick] })),
    }
    return { world, artifact, asset, posed }
  }
  const initialScene = prepare(0)
  const camera = cameraFor(subject)
  const view = await renderer.view({
    document: inspection,
    id: subject,
    world: initialScene.world,
    camera,
    size,
    jitter: false,
    retain: true,
  })
  let index = 0
  return {
    async draw(tick: number, recording = false) {
      if (
        tick !== index++ ||
        (tick > rows.length && subject !== 'plant') ||
        (subject === 'plant' && tick > 2)
      )
        throw Error('Stale frame')
      const accepted = performance.now()
      const { asset, world, artifact, posed } = tick ? prepare(tick) : initialScene
      const evaluated = performance.now()
      if (tick) await view.update({ world })
      const ready = performance.now()
      view.render({ time: subject === 'plant' ? tick / 60 : 0, delta: 1 / 60, cut: true })
      const submitted = performance.now()
      const { passes, execution, frame, metrics } = view.inspect()
      if (
        !execution.submitted ||
        frame !== tick ||
        !['geometry.draw', 'workshop.visible'].every((id) =>
          passes.some((p) => p.pass === id && p.state === 'ran'),
        ) ||
        metrics['render.streaming.pending.requests']
      )
        throw Error('Incomplete frame ' + JSON.stringify({ tick, frame, metrics }))
      const visible = await view.capture('workshop.visible')
      const depth = await view.capture('scene.depth')
      await device.idle()
      const confirmed = performance.now()
      const sample = recording
        ? undefined
        : verify(subject, artifact, tick, visible, depth, asset?.target)
      const writes = log.take()
      const geometryBytes = writes
        .filter((w) => ['scene.vertices', 'scene.indices'].includes(w.label))
        .reduce((n, w) => n + w.bytes, 0)
      const readback = performance.now()
      return {
        subject,
        tick,
        frame,
        revision: world.revision,
        field: rows[tick - 1]?.field,
        camera,
        sample,
        writes,
        geometryBytes,
        cost: asset?.cost,
        observation: asset?.report,
        pose: posed && {
          bounds: posed.bounds,
          edit: posed.revision,
          calls: tick === 0 ? opened!.trace : [],
          retained: {
            bind: posed.parts.filter(
              (p, i) => p.deformation!.skin!.bind === plant!.parts[i].deformation!.skin!.bind,
            ).length,
            weights: posed.parts.filter(
              (p, i) => p.deformation!.skin!.rows === plant!.parts[i].deformation!.skin!.rows,
            ).length,
          },
          deformed: posed.deformedPrototypes,
          sample: posed.sample,
        },
        times: { accepted, evaluated, ready, submitted, confirmed, readback },
      }
    },
    finish() {
      view.dispose()
      renderer.dispose()
      return log.finish()
    },
  }
}
