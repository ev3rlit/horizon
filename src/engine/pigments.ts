import type { World } from './world.js'

// Display-encoded sRGB is the interchange format of the document. The
// renderer performs the single conversion to its working space.
export function pigments({ terrain, water }: World) {
  return {
    rock: terrain.rock,
    high: terrain.high,
    sand: terrain.elevation?.dunes?.sand,
    earth: terrain.elevation?.piedmont?.earth,
    oxide: terrain.strata?.oxide,
    tuff: terrain.strata?.tuff,
    water: water?.color,
    sediment: water?.sediment?.color,
  }
}
export type Pigments = ReturnType<typeof pigments>
export type Pigment = keyof Pigments

// Do not create an optional material as a side effect of a colour edit.
export function setPigment({ terrain, water }: World, key: Pigment, color: string) {
  switch (key) {
    case 'rock':
    case 'high':
      terrain[key] = color
      return
    case 'earth':
      if (terrain.elevation?.piedmont) {
        terrain.elevation.piedmont.earth = color
        return
      }
      break
    case 'sand':
      if (terrain.elevation?.dunes) {
        terrain.elevation.dunes.sand = color
        return
      }
      break
    case 'oxide':
    case 'tuff':
      if (terrain.strata) {
        terrain.strata[key] = color
        return
      }
      break
    case 'water':
      if (water) {
        water.color = color
        return
      }
      break
    case 'sediment':
      if (water?.sediment) {
        water.sediment.color = color
        return
      }
      break
  }
  throw new RangeError('이 월드에 해당 재질이 없습니다.')
}

// Dune height, wavelength and heading affect vertex positions. Sand
// colour must never invalidate the terrain, plants or rock placement.
export function elevationShape(elevation: World['terrain']['elevation']) {
  if (!elevation?.dunes) return elevation
  const { sand, transport, ...dunes } = elevation.dunes
  const layer = elevation.piedmont
  const piedmont = layer && {
    inset: layer.inset,
    deformation: layer.deformation,
    gravelShare: layer.gravelShare,
    erosion: layer.erosion,
    runout: layer.runout,
    basinLevel: layer.basinLevel,
  }
  return { ...elevation, piedmont, dunes: { ...dunes, transport: !!transport } }
}
