// Every layer ablation uses the same survey, sun, palette and pose. The
// instance control is an executable branch of this version of the renderer.
export const sites = ['07-jungfrau', '08-romsdalen']
export const layers = ['instanced', 'mineral', 'surface', 'body', 'shell', 'trace', 'hybrid']
export const switches = [
  'coarse',
  'straight',
  'cards',
  'unculled',
  'perVertex',
  'periodic',
  'unshadowed',
]
const withoutStems = { grassBlades: false, grassClumps: false, grassFringe: false }

export function alpineCase(world, name) {
  const copy = structuredClone(world)
  const { terrain, render } = copy
  const a = terrain.elevation.alpine
  const p = (render.passes ??= {})
  const set = (values) => Object.assign(p, values)
  switch (name) {
    case 'hybrid':
      break
    case 'mineral':
      terrain.cover = 0
      break
    case 'instanced':
      delete a.turfDepth
      delete p.grassColonies
      break
    case 'surface':
      set({ ...withoutStems, turfRelief: false, turfFibres: false })
      break
    case 'body':
      set({ ...withoutStems, turfFibres: false })
      break
    case 'shell':
      set({ ...withoutStems, turfTrace: false })
      break
    case 'trace':
      set(withoutStems)
      break
    case 'noCache':
      set({ grassCache: false })
      break
    case 'coarse':
      set({ turfShoots: false })
      break
    case 'straight':
      set({ grassCurves: false })
      break
    case 'cards':
      set({ grassStands: false })
      break
    case 'unculled':
      set({ grassCulling: false })
      break
    case 'perVertex':
      set({ turfCompute: false })
      break
    case 'periodic':
      set({ turfTiling: false })
      break
    case 'unshadowed':
      set({ turfShadows: false })
      break
    case 'fullSky':
      set({ mirrorSkyFit: false })
      break
    case 'noReflection':
      set({ grassReflection: false })
      break
    case 'singleTile':
    case 'scatterTiles': {
      if (terrain.elevation.id !== 'jungfrau') throw Error('Use the Jungfrau plot')
      copy.rocks = []
      copy.meadows = []
      a.bench = { radius: 1200, slope: [0, 0], level: 954 }
      set({
        ...withoutStems,
        atmosphere: false,
        volume: false,
        shadows: false,
        turfTiling: name === 'scatterTiles',
      })
      break
    }
    default:
      throw Error('Unknown alpine case ' + name)
  }
  return copy
}
export function sequence(first, last, count) {
  return Array.from({ length: count }, (_, i) =>
    Math.round(first + ((last - first) * i) / Math.max(1, count - 1)),
  )
}
// Hold 324 m across the image regardless of the chosen output aspect ratio.
export function plotPose(width, height) {
  return {
    frame: 0,
    pose: {
      eye: [1550, 1174, -5310],
      target: [1550, 954, -5310.001],
      fov: (360 / Math.PI) * Math.atan((324 * height) / width / (2 * 220)),
    },
  }
}
export const heights = [1.6, 5, 9, 14, 22, 27, 55, 97, 145, 218, 280, 345, 510]
export function surveyPose(height) {
  // Same point on the summer meadow for every shot. Keep the optics
  // unchanged so the projected blades meet the production LOD thresholds.
  const x = 1549.75,
    z = -5311,
    y = 953.0098642578125
  return { frame: 0, pose: { eye: [x, y + height, z], target: [x + 0.00005, y, z + 0.001], fov: 47 } }
}
