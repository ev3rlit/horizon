import { fail } from '../ir/fault'
import type { Vec3 } from '../scene/types'
import { jointCoverage } from '../far/space/brick'
import { areaMip, measure, type Area } from '../far/surface/coverage'
import {
  combine as mergeMoments,
  slopeMoments,
  statistics,
  specularAA,
  type Moments,
} from '../far/surface/material'
import { unit, type UV } from '../far/surface/sampling'
import { envelope, unpack, vec } from './domains/codec'
import { checkSpatial, spatial, type Patch, type Spatial } from './domains/spatial'
export { spatial, compareSpatial, type Patch, type Spatial } from './domains/spatial'

/** Only disjoint parts measured over the same support may be pooled.
 * Direction names a unit observation direction, not an inferred camera. */
export type Domain = Readonly<{
  id: string
  basis: string
  direction: Vec3
  measure: string
  band: string
  epoch?: string
}>
export type Sample = Readonly<{ weight: number; coverage: number; color?: Vec3; slope?: UV }>
export type Tile = Domain &
  Readonly<{
    parts: readonly string[]
    area: Area
    hasColor: boolean
    moments: Moments | null
    spatial?: Spatial
  }>
const label = (v: string) => typeof v === 'string' && v.trim().length > 0
const zero: Vec3 = [0, 0, 0]
function domain(t: Domain): Domain {
  const { id, basis, measure, band, epoch } = t
  const direction = vec(t.direction)
  if (
    ![id, basis, measure, band].every(label) ||
    (epoch !== undefined && !label(epoch)) ||
    Math.abs(Math.hypot(...direction) - 1) > 1e-6
  )
    fail('statisticsDomain', [id], 'Supply a measurement, basis, frequency band and unit direction.')
  return { id, basis, measure, band, direction, ...(epoch === undefined ? {} : { epoch }) }
}
type Conditions = Omit<Domain, 'id'>
function compatible(t: Domain, q: Conditions) {
  if (
    t.basis !== q.basis ||
    t.measure !== q.measure ||
    t.band !== q.band ||
    t.epoch !== q.epoch ||
    q.direction?.length !== 3 ||
    t.direction.some((x, i) => x !== q.direction[i])
  )
    fail('statisticsMismatch', [t.id], 'Incompatible direction, measure, basis, time or band.')
}

function validate(tile: Tile): Tile {
  const { parts, area, hasColor, moments } = tile
  const { mass, covered, integral, near, far, full } = area
  if (
    !Array.isArray(parts) ||
    !parts.length ||
    !parts.every(label) ||
    new Set(parts).size !== parts.length ||
    !Number.isFinite(mass) ||
    !Number.isFinite(covered) ||
    mass < 0 ||
    covered < 0 ||
    covered > mass ||
    typeof hasColor !== 'boolean' ||
    typeof full !== 'boolean' ||
    (full && (!mass || covered !== mass)) ||
    near !== 0 ||
    far !== 0 ||
    vec(integral).some((x) => x < 0 || (!covered && x !== 0))
  )
    fail('statisticsTile', [tile.id], 'Invalid ownership, mass or colour integral.')
  if (moments !== null) {
    if (
      moments.mass !== covered ||
      !covered ||
      !Array.isArray(moments.sum) ||
      moments.sum.length !== 2 ||
      !moments.sum.every(Number.isFinite) ||
      !vec(moments.outer).every(Number.isFinite)
    )
      fail('statisticsMoments', [tile.id], 'Slope must cover the entire measured surface.')
    statistics(moments)
  }
  if (tile.spatial !== undefined) checkSpatial(tile.spatial, parts)
  return {
    ...domain(tile),
    parts,
    area,
    hasColor,
    moments,
    ...(tile.spatial === undefined ? {} : { spatial: tile.spatial }),
  }
}

/** No depth, normal, colour or geometry is invented for a missing channel. */
export function estimate(source: Domain, samples: Iterable<Sample>, patches?: readonly Patch[]): Tile {
  const d = domain(source)
  let area = areaMip([]),
    moments = mergeMoments([])
  let hasColor = true,
    hasSlope = true
  for (const s of samples) {
    if (s.color && vec(s.color).some((channel) => channel < 0))
      fail('statisticsColor', [d.id], 'Linear colour cannot be negative.')
    const a = measure({ alpha: s.coverage, linear: s.color ?? zero, depth: 0 }, 'area', s.weight)
    if (!Number.isFinite(s.weight)) fail('statisticsWeight', [d.id], 'Expected a sample weight.')
    area = areaMip([area, a])
    if (a.covered > 0) {
      if (s.color === undefined) hasColor = false
      if (s.slope === undefined) hasSlope = false
      else moments = mergeMoments([moments, slopeMoments(s.slope, a.covered)])
    }
  }
  return validate({
    ...d,
    ...(patches ? { spatial: spatial(patches) } : {}),
    parts: [d.id],
    area,
    hasColor,
    moments: hasSlope && area.covered > 0 ? moments : null,
  })
}

/** Pool sufficient statistics, never the child means, quantiles or variances. */
export function combine(id: string, input: readonly Tile[], patches?: readonly Patch[]): Tile {
  if (!input.length) fail('statisticsTile', [id], 'Cannot infer the domain of an empty group.')
  const children = [...input].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
  const parts: string[] = []
  const available: Moments[] = []
  let hasSlope = true
  const first = children[0]
  for (const c of children) {
    compatible(first, c)
    for (const part of c.parts) parts.push(part)
    if (c.moments) available.push(c.moments)
    else if (c.area.covered) hasSlope = false
  }
  return validate({
    ...domain(first),
    id,
    parts: parts.sort(),
    ...(patches ? { spatial: spatial(patches) } : {}),
    area: areaMip(children.map((c) => c.area)),
    hasColor: children.every((c) => c.hasColor || !c.area.covered),
    moments: hasSlope && available.length ? mergeMoments(available) : null,
  })
}
export function read(tile: Tile, expected?: Conditions) {
  if (expected) compatible(tile, expected)
  const { mass, covered, integral } = tile.area
  const color: Vec3 | null =
    tile.hasColor && covered > 0
      ? [integral[0] / covered, integral[1] / covered, integral[2] / covered]
      : null
  return {
    mass,
    covered,
    coverage: mass > 0 ? covered / mass : null,
    color,
    slope: tile.moments ? statistics(tile.moments) : null,
    ...(tile.spatial === undefined ? {} : { spatial: tile.spatial }),
  }
}
export function filter(tile: Tile, roughness: number) {
  if (!tile.moments) fail('statisticsMissing', [tile.id], 'Slope data is incomplete.')
  return specularAA(roughness, { kind: 'slopeMoments', moments: tile.moments })
}

/** Sample correspondence is required even if two layers happen to have the
 * same marginal coverage. A finite ray set is not a full occlusion proof. */
export type Layer = Readonly<{ rays: string; count: number; mask: number }>
export function joint(layers: readonly Layer[]) {
  const first = layers[0]
  if (
    !first ||
    !label(first.rays) ||
    layers.some((l) => l.rays !== first.rays || l.count !== first.count)
  )
    fail('statisticsRays', [], 'Require matching ordered ray IDs and count.')
  const {
    first: front,
    through,
    transmission,
  } = jointCoverage(
    layers.map((l) => l.mask),
    first.count,
  )
  return { rays: first.rays, count: first.count, front, through, transmission }
}
export type Optical = Readonly<{ id: string; light: number; transmission: number }>
/** Conditional linear transfer for ordered, non-overlapping optical intervals. */
export function over(layers: readonly Optical[]) {
  const ids = new Set<string>()
  let light = 0,
    transmission = 1
  for (const l of layers) {
    if (!label(l.id) || ids.has(l.id) || !Number.isFinite(l.light) || l.light < 0)
      fail('statisticsLayer', [l.id], 'Expected unique intervals and nonnegative linear light.')
    ids.add(l.id)
    light += transmission * l.light
    transmission *= unit(l.transmission, 'transmission')
  }
  if (!Number.isFinite(light)) fail('statisticsLayer', [], 'Light integral overflowed.')
  return { light, transmission }
}

export type Group = Readonly<{ id: string; children: readonly string[] }>
export type Tree = Readonly<{
  tiles: ReadonlyMap<string, Tile>
  groups: readonly Group[]
  rebuilt: readonly string[]
}>

/** Child-first declarations keep the aggregation graph acyclic. Tile IDs are
 * addresses. An edit replaces a leaf and only rebuilds dependent parents. */
export function tree(leaves: readonly Tile[], groups: readonly Group[]): Tree {
  const tiles = new Map(leaves.map((t) => [t.id, t]))
  if (tiles.size !== leaves.length) fail('statisticsTree', [], 'Duplicate leaf.')
  const graph = groups.map(({ id, children }) => {
    if (tiles.has(id)) fail('statisticsTree', [id], 'Duplicate tile.')
    const inputs = children.map(
      (key) => tiles.get(key) ?? fail('statisticsTree', [id, key], 'Missing child or cycle.'),
    )
    tiles.set(id, combine(id, inputs))
    return { id, children: [...children] }
  })
  return { tiles, groups: graph, rebuilt: [...tiles.keys()] }
}
export function update(current: Tree, changes: readonly Tile[]): Tree {
  const tiles = new Map(current.tiles)
  const dirty = new Set<string>()
  const groups = new Set(current.groups.map((g) => g.id))
  for (const tile of changes) {
    if (dirty.has(tile.id) || groups.has(tile.id) || !tiles.has(tile.id))
      fail('statisticsTree', [tile.id], 'An edit must replace a declared leaf exactly once.')
    tiles.set(tile.id, tile)
    dirty.add(tile.id)
  }
  for (const g of current.groups) {
    if (!g.children.some((id) => dirty.has(id))) continue
    tiles.set(
      g.id,
      combine(
        g.id,
        g.children.map((id) => tiles.get(id)!),
      ),
    )
    dirty.add(g.id)
  }
  return { tiles, groups: current.groups, rebuilt: [...dirty] }
}

export function encode(tile: Tile) {
  return envelope('STA1', validate(tile))
}
export function decode(bytes: Uint8Array) {
  const { header, payload } = unpack<Tile>('STA1', bytes)
  if (payload.length) fail('statisticsPage', [], 'Unexpected payload after tile.')
  return validate(header)
}
