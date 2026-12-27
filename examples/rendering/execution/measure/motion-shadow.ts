import { render } from '@everlight/rendering'
import {
  createRenderer,
  deformationUsage,
  sceneData,
  sceneHost,
  lookAt,
  type RenderView,
} from '@everlight/rendering/host'
import { characterGeometry, deformWorld } from '@everlight/rendering/integration'
import type { Device } from '@everlight/rendering/device'
import * as f from '@everlight/rendering/features'
import { raster, type Path } from './motion-scene'

// One moving triangle per cube face. Each spans a different octant of the world.
// Store the axes explicitly so the oracle is independent of the atlas implementation.
const bases = [
  [
    [1, 0, 0],
    [0, 0, 1],
    [0, 1, 0],
  ],
  [
    [-1, 0, 0],
    [0, 0, -1],
    [0, 1, 0],
  ],
  [
    [0, 1, 0],
    [1, 0, 0],
    [0, 0, 1],
  ],
  [
    [0, -1, 0],
    [-1, 0, 0],
    [0, 0, 1],
  ],
  [
    [0, 0, 1],
    [-1, 0, 0],
    [0, 1, 0],
  ],
  [
    [0, 0, -1],
    [1, 0, 0],
    [0, 1, 0],
  ],
]
const triangle = [
  [-0.48, -0.4],
  [0.48, -0.4],
  [0, 0.5],
]
const shifts = [-0.5, -0.25, 0.25, 0.55, 0.3, -0.15, 0.08, 0.32, -0.25, -0.32, 0.21, 0.4]
export const splitTicks = shifts.length
function positions(shift: number) {
  return bases.flatMap(([forward, right, up]) =>
    triangle.map(([x, y]) => forward.map((z, i) => 2 * z + (x + shift) * right[i] + y * up[i])),
  )
}
const rest = positions(0)
const normals = bases.flatMap(([f]) => triangle.map(() => f.map((x) => -x)))
const indices = rest.map((_, i) => i)
function sample(path: Path, tick: number) {
  const shift = shifts[tick - 1]
  return deformWorld(
    {
      id: 'point',
      revision: tick,
      meshes: [],
      textures: [],
      environment: {},
      lights: [
        { kind: 'point', id: 'lamp', position: [0, 0, 0], color: [1, 1, 1], candela: 100, range: 10 },
      ],
      surfaces: [{ id: 'skin', program: 'standard' }],
      instances: [{ id: 'actor', mesh: 'body', surface: 'skin', position: [0, 0, 0] }],
    },
    {
      scope: 'point',
      generation: 0,
      tick,
      at: tick,
      path,
      instances: [
        {
          instance: 'actor',
          generation: 0,
          bindingRevision: 1,
          mappingRevision: 1,
          sample: {
            key: 'actor',
            revision: 1,
            topology: 1,
            positions: positions(shift),
            corners: indices,
            normals,
          },
          vertex: {
            positions: rest,
            normals,
            table: {
              offsets: [...indices, indices.length],
              joints: indices.map((i) => Math.floor(i / 3)),
              values: indices.map(() => 1),
            },
            palette: bases.map(([, right]) => [
              1,
              0,
              0,
              0,
              0,
              1,
              0,
              0,
              0,
              0,
              1,
              0,
              ...right.map((x) => x * shift),
              1,
            ]),
          },
        },
      ],
    },
  )
}

async function faces(view: RenderView, source: number) {
  const raw = (await view.capture('shadow.tiles')).data
  const tiles = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)
  const atlas = await view.capture('shadow.atlas')
  if (atlas.channels !== 1 || atlas.width !== 1024 || atlas.height !== 1024)
    throw Error('Shadow atlas shape')
  const seen = new Set<number>()
  return bases.map((_, i) => {
    const size = tiles[i * 28 + 11],
      left = tiles[i * 28 + 15],
      top = tiles[i * 28 + 19]
    const base = left + top * atlas.width
    if (
      size !== 256 ||
      left % size ||
      top % size ||
      !(left >= 0 && top >= 0 && left + size <= atlas.width && top + size <= atlas.height) ||
      seen.has(base)
    )
      throw Error('Shadow tile ' + [i, left, top, size])
    seen.add(base)
    const data = new Float32Array(size * size)
    let depthError = 0
    for (let j = 0; j < size; j++) {
      const start = base + j * atlas.width
      data.set(atlas.data.subarray(start, start + size), j * size)
    }
    // Reversed depth, near 0.05 and a face at 2 m. Eight border texels on either side.
    for (const z of data) if (z !== 0) depthError = Math.max(depthError, Math.abs(z - 0.025))
    if (!(depthError <= 1e-5)) throw Error('Shadow depth ' + [source, i, depthError])
    const projected = triangle.map(([x, y]) => [128 + (x + shifts[source - 1]) * 60, 128 - y * 60])
    return {
      left,
      top,
      depthError,
      ...raster({ width: size, height: size, channels: 1, data }, projected, 'point ' + [source, i]),
    }
  })
}

/** Hold six point-light faces over three submissions while moving the live geometry every tick. */
export function splitScene(device: Device, path: Path) {
  const renderer = createRenderer({
    device,
    deformationRetention: {},
    modules: [sceneHost(), f.shadowHost()],
  })
  let view: RenderView
  return {
    async open() {
      view = await renderer.view({
        id: 'point',
        world: sample(path, 1),
        size: [160, 90],
        jitter: false,
        retain: true,
        camera: { position: [0, 0, 6], rotation: lookAt([0, 0, 6], [0, 0, 0]), fov: 1, near: 0.04 },
        document: render.define(
          'point',
          sceneData({ textureSize: 4 }),
          f.frame(),
          f.environmentSlots(),
          f.surfaces(),
          f.standardMaterial(),
          characterGeometry({ prepass: true, occlusion: false }, path),
          f.lightingSlots(),
          f.surfaceShading(),
          f.deferredLighting(),
          f.localShadows({ updates: 2, lights: 1, resolution: 1024, largest: 256, smallest: 256 }),
          f.bilinearResolve(),
          f.simpleToneMap(),
          f.present(),
        ),
      })
    },
    async step(tick: number, read: boolean) {
      if (tick > 1) await view.update({ world: sample(path, tick) })
      view.render({ time: tick / 60, delta: 1 / 60 })
      await device.idle()
      const m = view.inspect().metrics
      const source = m['render.shadow.deformation.tick'],
        remaining = m['render.shadow.deformation.remaining'],
        bytes = m['render.shadow.deformation.bytes']
      const drawn = m['render.shadow.tiles.drawn']
      const transferBytes = m['render.shadow.deformation.transferBytes']
      const published = (await view.capture('shadow.lights')).data[1]
      if (
        source !== tick - ((tick - 1) % 3) ||
        remaining !== 4 - 2 * ((tick - 1) % 3) ||
        !(bytes > 0) ||
        !(transferBytes >= 0) ||
        (tick !== source && transferBytes !== 0) ||
        drawn !== 2 ||
        published !== (tick < 3 ? 0 : 6) ||
        m['render.deformation.' + path] !== 1
      )
        throw Error(
          'Shadow cycle ' + JSON.stringify({ tick, source, remaining, bytes, drawn, published }),
        )
      const raw = (await view.capture('scene.vertices')).data
      const live = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4)[2]
      if (!(Math.abs(live - (triangle[0][0] + shifts[tick - 1])) < 1e-5))
        throw Error('Live vertices ' + [tick, live])
      const visible = tick < 3 ? null : Math.floor(tick / 3) * 3 - 2
      return {
        tick,
        source,
        remaining,
        bytes,
        transferBytes,
        drawn,
        published,
        live,
        visible,
        retained: deformationUsage(device),
        faces: read && visible !== null ? await faces(view, visible) : [],
      }
    },
    close() {
      renderer.dispose()
    },
  }
}
