import { far } from '@everlight/rendering/features'
import {
  farSpace,
  mergeMeshes,
  rotate,
  sphereMesh,
  type Camera,
  type FarSceneInputs,
  type FarInstance,
  type Vec3,
  type Mesh,
} from '@everlight/rendering/host'
import { random } from './input'

/** A fixed formation in world space for the optional comparison. Scene coordinates
 * are captured once at mount. Moving the eye never moves the formation. */
export function comparison(
  camera: Camera,
  material: string,
  region: number,
  local = false,
): FarSceneInputs {
  const rock = sphereMesh('column', { segments: 8, radius: 1 })
  for (let j = 0; j < rock.positions.length; j += 3) {
    const y = rock.positions[j + 1]
    rock.positions[j] *= 1 + 0.18 * Math.sin(4 * y)
    rock.positions[j + 1] *= 1.4
  }
  const brick = farSpace.bakeBrick(rock)
  const toward = rotate(camera.rotation, [0, 0, 1])
  const tile = farSpace.directionTiles(toward).sort((a, b) => b.weight - a.weight)[0].tile
  const image = farSpace.bakeTile(brick, tile, 64, 2)
  const distance = [1, 7, 8, 20].includes(region) ? ([0, 32, 0, 0, 0, 0, 0, 12, 18][region] ?? 15) : 12
  const center = (dx: number, dy: number, dz: number): Vec3 => {
    const offset = rotate(camera.rotation, [dx * distance, dy * distance, -distance * dz])
    return [
      camera.position[0] + offset[0],
      camera.position[1] + offset[1],
      camera.position[2] + offset[2],
    ]
  }
  const group = {
    id: 'crags',
    source: 'basalt.placements',
    appearance: 'basalt',
    coverage: 'edges',
    errorPx: 0.75,
    maxCoverDelta: 0.02,
    maxLightDelta: 0.03,
    proxy: true,
    protect: 'none',
  } as const
  const terrain = {
    id: 'scree',
    source: 'basalt.heights',
    appearance: 'basalt',
    stepM: 0.125,
    levels: 2,
    quads: 128,
    errorPx: 0.75,
  } as const
  const ground = farSpace.createClipmap(terrain, (x, z) => 0.07 * Math.sin(x * 1.7) * Math.cos(z * 1.2))
  const origin = center(0, -0.25, 1)
  const windows = new Map<string, { clip: typeof ground; mesh?: Mesh }>()
  const features = [
    far.frame({
      cellM: 128,
      maxLeaf: 512,
      history: local ? 'local' : 'off',
      transition: 'dither',
      frames: 8,
      samples: 'field',
    }),
    far.sampling({
      id: 'field',
      seed: 4083 + region,
      spatial: 'blue',
      temporal: local ? 'stbn' : 'fixed',
      sequence: 'rank.v1',
    }),
    far.coverage({ id: 'edges', mode: 'hashed', mip: 'area', samples: 'field' }),
    far.appearance({
      id: 'basalt',
      material,
      normals: 'slopeMoments',
      micro: 'normal',
      samples: 'field',
      lighting: 'all',
      glints: true,
    }),
    far.group(group),
    far.voxel({ id: 'veins', group: 'crags', brick: 8, directions: 64 }),
    far.impostor({ id: 'pillars', group: 'crags', texels: 64, layers: 2 }),
    far.clipmap(terrain),
  ]
  const forms = ['original', 'proxy', 'voxel', 'impostor'] as const
  const blocks = new Map<string, FarInstance[]>()
  const roots = forms.map((form, k) => {
    const id = 'ledge' + k
    const c = center((k - 1.5) * 0.235, -0.1, 1)
    const asset = [rock, rock, brick, image][k]
    const out = Array.from({ length: region === 0 ? 96 : 24 }, (_, i) => {
      const key = region * 2048 + k * 128 + i
      const size = distance * (i === 0 ? 0.06 : 0.009 + 0.014 * random(key))
      const position = center(
        (k - 1.5) * 0.235 + (i === 0 ? 0 : (random(key + 1500) - 0.5) * 0.19),
        -0.18 + (size / distance) * 1.35,
        0.94 + 0.18 * random(key + 670),
      )
      return {
        key: String(key),
        asset,
        original: rock,
        position,
        scale: size,
        coverage: k === 0 ? 1 : 0.91,
        roughness: 0.44,
        variance: 0.015,
        color: [0.11 + 0.024 * k, 0.105 + 0.018 * k, 0.093 + 0.02 * k] as Vec3,
      }
    })
    blocks.set(id, out)
    return {
      id,
      count: out.length,
      center: c,
      radius: 0.29 * distance,
      candidates: [
        { form, pages: [], errorM: form === 'impostor' ? 0.003 : 0, areaDelta: 0, lightDelta: 0 },
      ],
    }
  })
  // Keep a complete original cover alongside the coalesced first outcrop.
  // The GPU chooses one side of this cut. The other ledges exercise the
  // representation-specific hit paths at the same time.
  const ledge = roots[0]
  const constituents = blocks.get(ledge.id)!
  const compact = mergeMeshes(
    'basaltGroup',
    constituents.map((row) => ({
      mesh: rock,
      scale: row.scale,
      position: row.position.map((v, k) => v - ledge.center[k]) as unknown as Vec3,
    })),
  )
  const parent = 'basaltGroup'
  blocks.set(parent, [
    { ...constituents[0], key: parent, position: ledge.center, asset: compact, scale: 1 },
  ])
  const merged = {
    ...ledge,
    id: parent,
    children: [ledge],
    candidates: [{ form: 'proxy' as const, pages: [], errorM: 0.08, areaDelta: 0, lightDelta: 0 }],
  }
  const source = (key: string) => ({ key, revision: 1, manifest: key + '.' + region })
  return {
    features,
    execution: { resolution: 'native', mode: 'auto', trace: 'counters' },
    directories: [
      {
        owner: group.id,
        source: source(group.source),
        policy: group,
        gpuFrontier: true,
        roots: [merged, ...roots.slice(1)],
        pages: new Map(),
      },
      {
        owner: terrain.id,
        source: source(terrain.source),
        policy: group,
        pages: new Map(),
        roots: [
          {
            id: 'ground',
            center: origin,
            radius: 128,
            count: 1,
            candidates: [{ form: 'ring', pages: [], errorM: 0, areaDelta: 0, lightDelta: 0 }],
          },
        ],
      },
    ],
    payload(draw, ctx) {
      if (draw.form !== 'ring') return blocks.get(draw.node)!
      const key = ctx.display!.view
      const current = windows.get(key) ?? {
        clip: windows.size
          ? farSpace.createClipmap(terrain, (x, z) => 0.07 * Math.sin(x * 1.7) * Math.cos(z * 1.2))
          : ground,
      }
      const [x, , z] = ctx.camera.position
      if (current.clip.update(x - origin[0], z - origin[2]) || !current.mesh)
        current.mesh = current.clip.mesh('scree')
      windows.set(key, current)
      return [
        {
          asset: current.mesh,
          position: origin,
          color: [0.13, 0.119, 0.099],
          roughness: 0.73,
          variance: 0.025,
        },
      ]
    },
  }
}
