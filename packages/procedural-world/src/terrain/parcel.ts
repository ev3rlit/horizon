import type { Building, Obstacle } from '../terrain.js'
import type { Graded } from './grade.js'
import { fail, type Alignment } from './roads.js'
type Parcel = { setbackM: number; court: { centerXZ: number[]; radiusM: number } }
type Facades = {
  buildings: {
    id: string
    minXZ: number[]
    sizeXZ: number[]
    bayM: number
    heightM: number
    entry: string
  }[]
  overrides: { key: string[]; finish: string }[]
}
export function structures(g: Graded, parcel: Parcel, facades: Facades, alignment: Alignment) {
  const { pad, main, side } = g
  const {
    court: {
      centerXZ: [cx, cz],
      radiusM,
    },
    setbackM,
  } = parcel
  const { reserve } = alignment
  const crest = main.anchors.find((a) => a.id === reserve.from)
  if (!crest) fail('reference', 'unknown sight reference', reserve.from)
  const [x0, z0] = pad.minXZ,
    [x1, z1] = pad.maxXZ
  const terminal = side.point(side.length, 0)
  if (
    Math.abs(terminal.x - x0) > 1e-6 ||
    terminal.z < z0 + side.laneM ||
    terminal.z > z1 - side.laneM ||
    Math.abs(terminal.y - pad.y) > 1e-6
  )
    fail('parcel', 'approach misses pad', 'access')
  if (Math.min(cx - x0, x1 - cx, cz - z0, z1 - cz) < radiusM || radiusM < 15)
    fail('parcel', 'insufficient turnaround clearance', 'court')
  const dx = reserve.towardXZ[0] - crest.x,
    dz = reserve.towardXZ[1] - crest.z
  const angle = Math.tan((reserve.halfAngleDeg * Math.PI) / 180)
  const obstacles: Obstacle[] = [],
    buildings: Building[] = []
  const unresolved = new Set(facades.overrides.map((e) => JSON.stringify(e.key)))
  for (const b of facades.buildings) {
    const {
      id,
      minXZ: [x, z],
      sizeXZ: [width, depth],
      heightM: height,
      bayM,
    } = b
    const bays = Math.floor(depth / bayM)
    if (x < x0 + setbackM || z < z0 + setbackM || x + width > x1 - setbackM || z + depth > z1 - setbackM)
      fail('parcel', 'setback', id)
    if (!bays || bays > 512 || bayM < 4 || height < 3.5) fail('parcel', 'opening or bay budget', id)
    if (
      Math.hypot(Math.max(0, x - 2.4 - cx, cx - x - width), Math.max(0, z - cz, cz - z - depth)) <
      radiusM
    )
      fail('parcel', 'court overlap', id)
    if (
      obstacles.some((o) => x - 2.4 < o.maxX && x + width > o.minX && z < o.maxZ && z + depth > o.minZ)
    )
      fail('parcel', 'building overlap', id)
    for (const a of [x - 2.4, x + width + 0.45])
      for (const c of [z - 0.4, z + depth + 0.4]) {
        const rx = a - crest.x,
          rz = c - crest.z
        if (Math.abs(rx * dz - rz * dx) <= angle * (rx * dx + rz * dz))
          fail('parcel', 'protected sightline', id)
      }
    const modules = Array.from({ length: bays }, (_, i) => {
      const key = [id, b.entry, 'bay-' + (i + 1), 'door']
      const path = JSON.stringify(key)
      unresolved.delete(path)
      const finish = facades.overrides.find((row) => JSON.stringify(row.key) === path)?.finish ?? 'trim'
      return { key, finish, centerZ: z + depth / 2 + bayM * (i - (bays - 1) / 2), width: 3.6, height: 3 }
    })
    buildings.push({
      id,
      x: x + width / 2,
      y: pad.y,
      z: z + depth / 2,
      width,
      depth,
      height,
      bayM,
      bays,
      finish: modules[0].finish,
      modules,
    })
    obstacles.push({
      key: [id, 'footprint'],
      minX: x,
      minY: pad.y,
      minZ: z,
      maxX: x + width,
      maxY: pad.y + height,
      maxZ: z + depth,
    })
    for (const m of modules) {
      const centre = m.centerZ - bayM / 2
      obstacles.push({
        key: [...m.key.slice(0, -1), 'pillar'],
        minX: x - 2.16,
        minY: pad.y,
        minZ: centre - 0.065,
        maxX: x - 2.02,
        maxY: pad.y + 3.3,
        maxZ: centre + 0.065,
      })
    }
  }
  return { buildings, obstacles, unresolved: [...unresolved].map((key) => JSON.parse(key) as string[]) }
}
