/** Parallel-plane receiver transport over an indexed array of uniform emitter tiles. */
import { EngineFault, type TiledField } from '../engine'
import { createRaster, editRaster, fieldHost, rasterFeature } from '../features/field'
import { u32, f32 } from '../ir/build'
import type { ReceiverHit } from '../lighting/receivers'
import type { RenderWorld } from '../scene/types'
import { render } from '../render'
import { axes } from './field'
import { bandPass } from './device'
import { tiledBandPass } from './device-scale'
import type { FieldFrame } from './field-program'
import { indirectReceiver } from './transport-gi'
import type { BandObservation } from './band'

const stencil = 'radiance.screen.stencil',
  motion = 'radiance.screen.motion',
  patches = 'radiance.screen.patches',
  output = 'radiance.screen.linear'

/** One square metre per X-fast tile. The source plane is centred at (0,0,depth).
 * The screen looks along +Z at a flat receiver at Z=0. */
export type PlaneScreen = Readonly<{
  world: RenderWorld
  hits: readonly ReceiverHit[]
  spacing: number
  depth: number
  reflectance: number
  width: number
  height: number
  metres: number
  halfBlocker: number
  channel: string
  band: string
  mode?: 'full' | 'summaries'
  maxBytes?: number
}>
export type ScreenExposure = Readonly<{
  revision: number
  shift: number
  shutter: number
  /** Distance from the receiver, at most half the panel depth. */
  shutterDepth?: number
  gain: number
  gi: boolean
  reverse: boolean
}>
function raster(width: number, height: number, values: Float32Array) {
  return createRaster({ columns: width, rows: height, origin: [0, 0], spacing: 1 }, values, 4)
}

/** Integrate an emissive Field, off-screen panel illumination on GI addresses,
 * and a mirror lobe into four linear channels. A thin, opaque layer occludes
 * the reflected and diffuse paths. The source tile must be uniform for exact
 * mirror lookup. Call guard with the submitted exposure before consuming data. */
export function planeScreenPass(frame: FieldFrame, tiles: TiledField, screen: PlaneScreen) {
  const { world, hits, spacing, depth, reflectance, width, height, metres, halfBlocker, channel } =
    screen
  const { read, layout, emission } = frame.snapshot()
  const binding = tiles.provider('screen', read, channel)
  if (!binding.ok) throw new EngineFault(binding.error)
  const [cols, rows, layers] = tiles.spec.counts
  const count = cols * rows
  const budget = screen.maxBytes ?? 128 * 1024 * 1024
  const baseBytes = 16 * (width * height + 5 * count + 4)
  if (
    ![width, height, budget].every((x) => Number.isSafeInteger(x) && x > 0) ||
    width > 8192 ||
    height > 8192 ||
    layers !== 1 ||
    screen.band !== layout.band ||
    count < 2 ||
    count > 1024 ||
    hits.length !== count ||
    baseBytes >= budget ||
    ![depth, spacing, reflectance, metres, halfBlocker].every(Number.isFinite) ||
    depth < 2 ||
    depth > 1e4 ||
    metres <= 0 ||
    metres > 1e4 ||
    halfBlocker < 0.25 ||
    halfBlocker > 1e4 ||
    spacing <= 0 ||
    reflectance < 0 ||
    reflectance > 1
  )
    throw RangeError('Invalid screen support or capacity')
  if (tiles.pages.length !== count) throw RangeError('Incomplete plane')
  // Only the moving strip clips paths to the receiver. Reject geometry that
  // could occlude those paths or cut between a GI lamp and its patch.
  if (layout.blockers?.length) throw RangeError('Unsupported static occluder')
  let clearance = Infinity
  let peak = 0
  for (const panel of layout.panels) {
    const { n, u, v } = axes(panel)
    const z = panel.position[2]
    const edge =
      Math.abs(panel.position[0]) - (Math.abs(u[0]) * panel.width + Math.abs(v[0]) * panel.height) / 2
    if (n[0] !== 0 || n[1] !== 0 || n[2] <= 0 || z <= depth / 2 || z >= depth || !(edge > cols / 2))
      throw RangeError('GI panel crosses the supported optical paths')
    clearance = Math.min(clearance, edge)
    peak = Math.max(peak, emission.values[panel.id])
  }
  for (const { index } of tiles.pages) {
    const summary = tiles.summary(0, index)
    if (!summary.ok) throw new EngineFault(summary.error)
    if (summary.value.min !== summary.value.max) throw RangeError('Refine a nonuniform mirror tile')
    peak = Math.max(peak, summary.value.max)
  }
  const source = tiledBandPass(tiles, layout.band, {
    mode: screen.mode ?? 'full',
    maxBytes: budget - baseBytes,
  })
  const data = new Float32Array(count * 4 * 4)
  const queries: BandObservation[] = []
  const addresses = new Map<string, number>()
  for (const [i, hit] of hits.entries()) {
    const { position: p, normal: n } = hit
    if (
      p[0] !== (i % cols) + 0.5 - cols / 2 ||
      p[1] !== Math.floor(i / cols) + 0.5 - rows / 2 ||
      p[2] !== depth ||
      n[0] !== 0 ||
      n[1] !== 0 ||
      n[2] !== -1
    )
      throw RangeError('Incompatible GI address')
    const table = indirectReceiver(read, world, hit, spacing, 1)
    let support = 0,
      row = 0
    for (const address of table.addresses) {
      const share = table.publish({
        version: frame.version,
        band: layout.band,
        path: 'indirect.diffuse',
        unit: 'W/m^2',
        cells: { [address.key]: 1 },
      }).value
      if (!share) continue
      if (row === 4) throw RangeError('GI address overflow')
      let slot = addresses.get(address.key)
      if (slot === undefined) {
        slot = queries.length
        addresses.set(address.key, slot)
        queries.push({ kind: 'wall', position: address.anchor, normal: address.normal })
      }
      data.set([slot, share, 0, 0], (count * row++ + i) * 4)
      support += share
    }
    if (Math.abs(1 - support) > 1e-9) throw RangeError('Incomplete GI receiver coverage')
  }
  const incoming = bandPass(frame, queries, { maxBytes: budget - baseBytes - source.bytes })
  const weights = raster(count, 4, data)
  let state = raster(2, 2, new Float32Array(16))
  let current: ScreenExposure | undefined
  const guard = (submitted: ScreenExposure | undefined) => {
    if (!submitted || submitted !== current) throw RangeError('Stale screen submission')
    frame.guard()
    source.guard(tiles)
  }
  function expose(input: ScreenExposure) {
    frame.guard()
    const { revision, shift, shutter, gi, gain, reverse, shutterDepth = depth * 0.5 } = input
    if (
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      (current && revision <= current.revision) ||
      ![shift, shutter, gain].every((x) => Number.isFinite(x) && Math.abs(x) <= 1e4) ||
      !Number.isFinite(shutterDepth) ||
      shutterDepth < 0.001 ||
      shutterDepth > depth * 0.5 ||
      Math.abs(shift) + metres / 2 >= clearance ||
      gain < 0 ||
      typeof gi !== 'boolean' ||
      typeof reverse !== 'boolean' ||
      !Number.isFinite(Math.fround(peak * gain * 4))
    )
      throw RangeError('Invalid exposure')
    const record = [shift, shutter, gain, gi ? 1 : 0, reverse ? 1 : 0, depth / shutterDepth, 0, 0]
    state = editRaster(state, { x: 0, y: 0, width: 2, height: 1 }, (_, x, _y, c) => record[x * 4 + c])
    return (current = Object.freeze({ revision, shift, shutter, shutterDepth, gain, gi, reverse }))
  }
  const rasters = {
    ...source.rasters,
    ...incoming.rasters,
    [stencil]: () => {
      guard(current)
      return weights
    },
    [motion]: () => {
      guard(current)
      return state
    },
  }
  const document = render.define(
    'radiance.screen',
    source.document,
    incoming.document,
    rasterFeature(stencil, {
      size: [count, 4],
      channels: 4,
      precision: 'full',
      description: 'Original GI patch addresses and support.',
    }),
    rasterFeature(motion, {
      size: [2, 2],
      channels: 4,
      precision: 'full',
      description: 'Receiver view, shutter and power.',
    }),
    render.feature(
      'radiance.screen.transport',
      {
        category: 'lighting',
        description: 'Panel emission and single diffuse bounce on the same visible support.',
      },
      render.texture(patches, {
        format: 'rgba32float',
        size: render.extent.fixed(count, 1),
        lifetime: render.lifetime.frame(),
      }),
      render.texture(output, {
        format: 'rgba32float',
        size: render.extent.fixed(width, height),
        lifetime: render.lifetime.frame(),
      }),
      render.pass.image('radiance.screen.publish', {
        reads: [
          render.read(source.pageMeans, { as: 'tiles' }),
          render.read(incoming.output, { as: 'incident' }),
          render.read(stencil, { as: 'shares' }),
          render.read(motion, { as: 'power' }),
        ],
        writes: [render.write(patches, { as: 'result' })],
        uniforms: { columns: u32(cols), rho: f32(reflectance) },
        program: render.wgsl`
 fn kernel(id:vec3u)->Out{
   let control=textureLoad(power,vec2i(0),0);
   let reversed=textureLoad(power,vec2i(1,0),0).x>0.0;
   let x=id.x%u.columns;
   let address=select(id.x,id.x-x+u.columns-1u-x,reversed);
   var energy=0.0;
   for(var j=0;j<4;j++){
     let s=textureLoad(shares,vec2i(i32(id.x),j),0);
     energy+=s.y*textureLoad(incident,vec2i(i32(s.x),0),0).x;
   }
   let emitted=textureLoad(tiles,vec2i(i32(address),0),0).x;
   return Out(vec4f(emitted*control.z,energy*u.rho*control.z*control.w/3.14159265359,0.0,1.0));
 }`,
      }),
      render.pass.image('radiance.screen.integrate', {
        reads: [render.read(patches, { as: 'sources' }), render.read(motion, { as: 'camera_state' })],
        writes: [render.write(output, { as: 'result' })],
        effect: true,
        uniforms: {
          columns: u32(cols),
          rows: u32(rows),
          depth: f32(depth),
          span: f32(metres),
          blocker: f32(halfBlocker),
        },
        program: render.wgsl`
 fn kernel(id:vec3u)->Out{
   let pose=textureLoad(camera_state,vec2i(0),0);
   let project=textureLoad(camera_state,vec2i(1,0),0).y;
   let scale=u.span/f32(u.target_size.x);
   let p=(vec2f(id.xy)+0.5-0.5*vec2f(u.target_size.xy))*vec2f(scale,-scale)+vec2f(pose.x,0.0);
   let q=p*2.0-vec2f(pose.x,0.0);
   let halfSize=0.5*vec2f(f32(u.columns),f32(u.rows));
   let z2=u.depth*u.depth;
   var flux=vec2f(0.0);
   for(var x=0u;x<u.columns;x++){
     let edge=f32(x)-halfSize.x;
     // Projected width >= one tile, so the visible interval cannot split.
     // Subtract the near edge before magnifying it. Subtracting two
     // projected positions can lose the entire tile for a close shutter.
     let offset=pose.y-p.x;
     let left=clamp((p.x-edge)+project*(offset-u.blocker),0.0,1.0);
     let right=clamp((edge+1.0-p.x)-project*(offset+u.blocker),0.0,1.0);
     let width=left+right;
     let dx=edge+select(1.0-0.5*right,0.5*left,left>0.0)-p.x;
     let xx=dx*dx;
     for(var y=0u;y<u.rows;y++){
       let dy=f32(y)+0.5-halfSize.y-p.y;
       let yy=dy*dy;
       let inv=1.0/(z2+xx+yy);
       let w=width*width;
       // Midpoint integral with the x and y second derivative terms.
       let correction=1.0+inv*((w*xx+yy)*inv-(w+1.0)/6.0);
       let pair=textureLoad(sources,vec2i(i32(y*u.columns+x),0),0).xy;
       flux+=pair*(width*z2*inv*inv*correction);
     }
   }
   let diffuse=flux*(0.5/3.14159265359);
   var spec=0.0;
   let tile=vec2i(floor(q+halfSize));
   if(tile.x>=0 && tile.y>=0 && tile.x<i32(u.columns) && tile.y<i32(u.rows) && abs(p.x+(q.x-p.x)/project-pose.y)>=u.blocker){
     spec=textureLoad(sources,vec2i(tile.y*i32(u.columns)+tile.x,0),0).x*0.25;
   }
   return Out(vec4f(diffuse,spec,diffuse.x+diffuse.y+spec));
 }`,
      }),
    ),
  )
  return Object.freeze({
    document,
    output,
    patches,
    host: fieldHost({ rasters }),
    rasters,
    expose,
    guard,
    bytes: baseBytes + source.bytes + incoming.bytes,
    addresses: addresses.size,
    mode: source.mode,
  })
}
