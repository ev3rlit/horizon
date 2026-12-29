import type { CatalogEntry } from './types'

// Authored starting dimensions in mm, not displacement measurements. The measured
// diffuse correlation length is a cue for coverage and spacing, not a height map.
// A fourth value sets the aspect ratio of the joint, or of the underlying field.
type Size = [pitch: number, detail: number, relief: number, aspect?: number]
// prettier-ignore
const dimensions: Record<string, Size> = {
  'Aggregate-Embedded Asphalt': [17,5,3.8], 'Cracked Asphalt': [9,289,5.6],
  'Fresh Asphalt': [6,1.5,1.4], 'Worn Road Surface': [12,580,3.5],
  Asphalt: [11,310,4], 'Damaged Roads': [380,23,46],
  'Race Tracks': [450,6,2.5], 'Tarred Gravel':[24,7,8],
  Basketweave: [95,190,5.5], 'Decorative Bond': [200,70,6,2],
  Herringbone: [100,200,6], 'Running-Bond':[228,5,9,3.1],
  'Clay Brick':[213,43,11,2.8], 'Cast-Stone Block':[390,12,8,2],
  'Concrete Block (CMU)':[405,7,10,2], 'Concrete Brick':[221,3,7,2.8],
  'Facade Panels':[900,38,9,1.6], 'Herringbone Pavers':[110,220,8],
  'Interlocking Pavers':[212,47,8,1.5], 'Concrete Block & Paver':[230,40,9,1.8],
  'Ashlar & Coursed Stone':[450,130,23,2.4], 'Sandstone Brick & Block':[380,13,16,2.2],
  'Glossy Glazed':[151,0.63,2.1], 'Quarry & Unglazed':[188,3,5],
  Terracotta:[178,7,20], Mosaic:[32,10,2.5], Terrazzo:[12,5,0.55],
  'Bare Cast':[119,4,3], 'Board-Form & Panels':[860,8,6,4.8],
  'Exposed Aggregate':[19,5,4.5], 'Painted Concrete':[6,77,2.1],
  'Rubble & Debris':[320,54,89], 'Stamped & Decorative':[63,214,6],
  'Trowel & Brushed Finish':[186,4.5,2.8,3.6], 'Bare Plaster':[83,3.5,2.8,1.7],
  'Clay & Earth Plaster':[62,12,6], 'Decorative Plaster':[89,165,9],
  'Painted Plaster':[3,51,1.8], 'Plaster Over Brick & Stone':[248,325,18,2.7],
  'Exposed Roots':[300,105,65], 'Forest Soil':[22,94,32],
  'Leaf Litter':[11,82,19], 'Mossy Ground':[137,54,24],
  'Mulch & Wood Chips':[37,19,21,2.6], 'Pine Needle Litter':[13,2.3,9],
  'Dry & Sparse Grass':[200,6,31], 'Lush & Green Grass':[110,5,42],
  'Coastal Gravel':[64,320,29], 'Crushed Aggregate':[35,23,16],
  'Driveway Gravel':[26,684,15], 'River Pebbles':[78,34,39],
  'Sandy Gravel':[40,156,16], 'Gravel & Pebbles':[43,14,22],
  'Cratered Regolith':[2560,180,411], 'Lunar Surface':[513,31,54],
  'Tracked Regolith':[13,285,28], 'Rocky Landscape':[1700,640,290],
  'Rocky Paths & Trails':[70,720,39], 'Stony Dirt':[220,49,38],
  'Rocky Ground':[220,91,50], 'Beach & Coastal Sand':[127,1.6,9],
  'Compacted & Trampled Sand':[2.2,218,17], 'Dirty & Muddy Snow':[200,95,54],
  'Fresh Snow':[4.1,1.8,3.5], 'Trampled Snow':[6,264,29],
  'Bare Dirt & Soil':[115,18,22], 'Compacted Soil':[20,407,10],
  'Cracked Dry Mud & Clay':[14,189,20], 'Tire-Tracked Mud':[16,102,34],
  'Wet Mud':[165,179,20], 'Container Panels':[313,45,20],
  'Shutters & Doors':[119,7,11], 'Diamond & Checker Plate':[39,12,3],
  'Grating & Mesh':[43,43,4], 'Corrugated Iron':[79,160,17],
  'Flat Sheet':[360,2,1], 'Powders & Grains':[1.2,8,3.2],
  'Reed & Straw':[10,84,6], 'Thatched Roofing':[145,8,42],
  'Peeling & Distressed Wallpaper':[530,195,2,0.47], Foam:[3,0.9,1.9],
  'Textured Plastic':[1.3,3,0.43], 'Athletic Track Surfaces':[5,14,1.3],
  'Rubber Flooring':[440,3,3.5], Linoleum:[48,266,0.6],
  'Cut Setts & Pavers':[163,35,11,1.35], 'Rough & Irregular Setts':[163,180,23],
  'Rounded Cobbles & Pebbles':[153,170,58], 'Boulder Surfaces':[770,268,78],
  'Coastal Rock':[442,109,96], 'Marble & Metamorphic':[346,108,5],
  'Mossy & Lichened Rock':[366,132,59], 'Rough Rock Faces':[580,240,133],
  'Stratified & Layered Rock':[114,388,36], Flagstones:[590,553,18],
  Granite:[580,6.3,2.8], Marble:[685,194,2.6], 'Mixed-Stone':[344,105,11],
  'Polished Stone':[414,2,1.8], Sandstone:[412,4,8,1.5], Slate:[324,14,10,1.8],
  'Decorative Stonework':[420,196,14], 'Fortress & Castle Walls':[520,61,42,1.85],
  'Rubble & Random Stone':[324,114,50], Carpet:[5,1.2,4.8],
  'Woven Mats & Tatami':[9,3,4], Denim:[1.6,2.56,0.6],
  'Fleece & Napped':[2.2,1.3,2.5], 'Jersey & Stretch Knit':[2.9,0.75,1.3,1.6],
  'Wool & Looped Knit':[4.4,8.2,3.9], 'Upholstery Leather':[7.6,0.92,0.9],
  'Floral Weave':[1.5,78,0.72], 'Jacquard & Brocade':[2.5,54,1.1],
  Corduroy:[4.1,0.82,2.8], 'Faux Fur':[15,1.1,4.4],
  'Fleece & Plush':[2.4,24,4], 'Terry & Loop Pile':[4,1.2,3.2],
  'Velvet & Velour':[0.79,20,1.1], Sackcloth:[4.7,1.6,1.7],
  'Neoprene & Scuba':[1.3,0.4,0.71], 'Linen & Hessian-weave':[2,0.54,0.74],
  'Plaid & Check':[1.3,47,0.49], 'Plain Weave Cotton':[1.1,0.46,0.47],
  'Satin & Crepe':[0.9,1.6,0.31], 'Stretch & Synthetic Weaves':[1.2,0.52,0.43],
  'Conifer Bark':[67,50,23,2.5], 'Fissured Bark':[71,59,32,2.1],
  'Furrowed Bark':[31,48,23], 'Smooth & Peeling Bark':[54,136,9,1.5],
  'Tropical Bark':[90,9,18], 'Bamboo Paneling':[54,203,4,0.2],
  'Clapboard & Siding':[1120,8.1,14,6], 'Finished & Varnished':[9.4,130,0.88],
  'Log & Timber Walls':[238,8,55], 'Painted Planks':[8.9,90,3.2],
  Parquet:[305,8,1.9,4], 'Raw Sawn Timber':[7.8,4,3.5],
  'Weathered Planks':[11,43,6], 'Boards & Planks':[944,9,5.5,5],
  Laminate:[960,7.8,1.25,6], 'OSB & Particleboard':[51,14,5,2],
  Plywood:[3.7,10,2], 'Wood-Look Cladding':[810,11,3,4],
  'Bamboo Veneer':[21,6,0.61], 'Dark & Exotic Veneer':[8.7,4.3,0.48],
  'Light Hardwood Veneer':[7.8,1.1,0.45], 'Oak Veneer':[10.2,1.7,0.64],
  'Walnut Veneer':[8.3,20,0.49],
}

export function dimensionsOf(entry: CatalogEntry) {
  const leaf = entry.category.split('/').at(-1)!
  const size = dimensions[leaf]
  if (!size) throw new Error('Missing design dimensions for ' + entry.category)
  const [pitch, detail, depth, aspect = 1] = size
  const measured = entry.pitchM ?? pitch / 1000
  const width = entry.extentM && Math.max(...entry.extentM)
  const aerial = width && width > 10 ? Math.min(12, Math.sqrt(width / 10)) : 1
  const ratio = Math.max(0.4, Math.min(4, (measured * 1000) / pitch))
  const scale = Math.pow(ratio, 0.24) * aerial
  const guess = (pitch * scale) / 1000
  const observed = entry.measure
  const geometric = entry.primary === 'grain' ? observed?.grainM : observed?.pitchM
  // A connected patch is not necessarily a single stone. Bound the influence of
  // the low-resolution estimate and keep the material's dimensional scale as a prior.
  const pitchM = geometric
    ? guess * Math.pow(Math.max(0.4, Math.min(2.8, geometric / guess)), 0.62)
    : guess
  const estimate = (detail * Math.sqrt(scale)) / 1000
  const detailM =
    observed?.grainM && entry.secondary === 'grain'
      ? estimate * Math.pow(Math.max(0.5, Math.min(2.4, observed.grainM / estimate)), 0.44)
      : estimate
  return {
    leaf,
    aspect,
    pitchM,
    detailM,
    depthM: (depth * Math.sqrt(aerial)) / 1000,
    cloudM: Math.max(0.0001, observed ? Math.sqrt(measured * 2.37 * observed.cloudM) : measured * 2.37),
    measured: observed,
  }
}
