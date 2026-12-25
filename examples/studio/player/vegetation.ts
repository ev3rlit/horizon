import type { World } from '../../../packages/engine/src/world'

// These are live render variants. Keep the imported document intact, including
// a user's custom pass switches. Derive every comparison from that document.
export const strata = [
  { id: 'instanced', label: '기존 인스턴스 초지' },
  { id: 'mineral', label: '피복 0' },
  { id: 'surface', label: '표면 피복' },
  { id: 'body', label: '이끼 둔덕' },
  { id: 'shell', label: '9겹 셸' },
  { id: 'trace', label: '이끼층만' },
] as const

export type Layer = (typeof strata)[number]

export function nextLayer(previous?: Layer): Layer {
  return strata[(strata.findIndex((s) => s.id === previous?.id) + 1) % strata.length]
}

export function layerWorld(source: World, layer: Layer): World {
  const world = structuredClone(source)
  const alpine = world.terrain.elevation?.alpine
  if (alpine?.turfDepth === undefined) throw Error('이 월드에는 이끼층이 없습니다.')
  const passes = (world.render.passes ??= {})
  if (layer.id === 'instanced') {
    delete alpine.turfDepth
    delete passes.grassColonies
  } else if (layer.id === 'mineral') {
    world.terrain.cover = 0
  } else {
    passes.grassBlades = passes.grassClumps = passes.grassFringe = false
    if (layer.id === 'surface') passes.turfRelief = false
    if (layer.id === 'surface' || layer.id === 'body') passes.turfFibres = false
    if (layer.id === 'shell') passes.turfTrace = false
  }
  return world
}
