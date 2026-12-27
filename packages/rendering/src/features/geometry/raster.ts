import type { ListPart } from '../common/culling'
import { buffer, input, lifetime, pass, read, u32, uniformArray, wgsl, write } from '../../ir/build'
import { instanceFlag } from '../../scene/layout'

const route = 'geometry.virtual.route'
const dispatch = 'geometry.virtual.dispatch'
const visibility = 'geometry.virtual.visibility'
const counts = 'geometry.virtual.rasterCounts'
const tiles = 'geometry.virtual.tiles'
const tileDraw = 'geometry.virtual.tileDraw'

// The tile origin is always even. All lanes in a derivative quad see one
// owner table, including the uncovered lanes on silhouette edges.
export const tileVertex = wgsl`
  struct TileVertex {
    @builtin(position) position:vec4f,
    @location(0) @interpolate(flat) offset:u32,
  }
  @vertex fn vertex(@builtin(vertex_index) corner:u32,@builtin(instance_index) index:u32) -> TileVertex {
    let columns = (u32(view.renderSize.x) + 15u) / 16u;
    let tile = virtual_tiles[index].tile;
    let x = select(0u,1u,corner==1u || corner==2u || corner==4u);
    let y = select(0u,1u,corner==2u || corner>=4u);
    let p = vec2f(vec2u(tile%columns+x, tile/columns+y)*16u);
    return TileVertex(vec4f((p/view.renderSize*2.0-1.0)*vec2f(1.0,-1.0),0.0,1.0),index*256u);
  }
`
const bands = 4
const lanes = 128

/** Select the camera raster path per resident cluster. The compact list shares the route buffer:
 * each slot owns its soft flag, each successful append owns one independent list element. */
export function virtualRaster(): readonly ListPart[] {
  return [
    buffer(route, {
      description:
        'Per scene slot, soft excludes a cluster from the camera draw. Dense slots drive compute.',
      struct: 'VirtualRoute',
      fields: { soft: 'u32', slot: 'u32' },
      count: input('scene.instances.capacity'),
      lifetime: lifetime.frame(),
    }),
    buffer(dispatch, {
      description: 'One indirect dispatch column per compacted cluster, split into triangle bands.',
      struct: 'VirtualDispatch',
      fields: { x: 'u32', y: 'u32', z: 'u32' },
      count: 1,
      usage: ['storage', 'indirect'],
      lifetime: lifetime.frame(),
    }),
    buffer(tiles, {
      struct: 'VirtualTile',
      fields: { marked: 'u32', slot: 'u32', tile: 'u32', total: 'u32' },
      count: input('virtual.tileCount'),
      lifetime: lifetime.frame(),
    }),
    buffer(tileDraw, {
      struct: 'VirtualTileDraw',
      fields: { vertices: 'u32', instances: 'u32', first: 'u32', base: 'u32' },
      count: 1,
      usage: ['storage', 'indirect'],
      lifetime: lifetime.frame(),
    }),
    buffer(visibility, {
      description:
        'Top left origin. Reversed f32 depth bits and slot:16 | (triangle + 1):16. Zero misses.',
      struct: 'VirtualVisibility',
      fields: { depthBits: 'u32', owner: 'u32' },
      count: input('virtual.tilePixels'),
      lifetime: lifetime.frame(),
    }),
    buffer(counts, {
      description:
        'Compute-routed instances, submitted triangles and distinct covered pixels before hardware depth testing.',
      struct: 'VirtualRasterCounts',
      fields: {
        instances: 'u32',
        triangles: 'u32',
        pixels: 'u32',
        requestedTiles: 'u32',
        activeTiles: 'u32',
        capacity: 'u32',
        overflow: 'u32',
      },
      count: 1,
      lifetime: lifetime.frame(),
    }),
    pass.compute('geometry.virtual.classify', {
      reads: [read('geometry.virtual.active', { as: 'cut' }), read('scene.meshes', { as: 'meshes' })],
      writes: [
        write(route, { as: 'routes' }),
        write(dispatch, { as: 'groups', clear: 0 }),
        write(tiles, { as: 'tiles', clear: 0 }),
        write(counts, { as: 'counters' }),
      ],
      uniforms: {
        count: u32(input('scene.instances.count')),
        enabled: u32(input('virtual.rasterEnabled')),
        planes: uniformArray('vec4f', 6, input('camera.frustum')),
      },
      // One lane per encodable slot. Claim a tile once, independent of submission order.
      workgroups: [256, 1, 1],
      program: {
        uses: ['culling.bounds'],
        code: wgsl`
          @compute @workgroup_size(256)
          fn main(@builtin(global_invocation_id) id: vec3u) {
            let i = id.x;
            if (i == 0u) {
              groups[0].y = ${bands}u;
              groups[0].z = 1u;
              counters[0] = VirtualRasterCounts(0u, 0u, 0u, 0u, 0u, 0u, 0u);
            }
            if (i >= u.count) { return; }
            for (var slot = i; slot < u.count; slot += 65536u) {
              routes[slot].soft = 0u;
            }
            // A WebGPU dispatch dimension and either half of the owner fit 16 bits.
            if (u.enabled == 0u || i >= 65535u || cut[i].state != 2u) { return; }
            const needed = ${instanceFlag.alive | instanceFlag.resident | instanceFlag.virtualRaster}u;
            if ((culling_instances[i].flags & needed) != needed) { return; }
            let triangles = meshes[culling_instances[i].mesh].indexCount / 3u;
            if (triangles == 0u || triangles > 65535u) { return; }
            let center = culling_center(i);
            let radius = culling_instances[i].radius;
            let nearest = dot(center, view.forward) - radius;
            // The hardware path clips near-plane crossings and handles large triangles.
            let limit = min(250.0, 4.0 * sqrt(f32(triangles)));
            if (nearest <= view.near + 0.0001 || radius > limit * nearest * view.pixelAngle) { return; }
            for (var p = 0u; p < 6u; p++) {
              if (!culling_inside(u.planes[p], center, culling_instances[i].extent, radius, 0.0)) {
                return;
              }
            }
            // Project all corners at positive w. If an enclosing box crosses
            // the near plane, leave that cluster on the hardware list.
            var lo = view.renderSize;
            var hi = vec2f(0.0);
            for(var k=0u;k<8u;k++){
              let side = vec3f(vec3u(k,k>>1u,k>>2u)&vec3u(1u))*2.0-1.0;
              let clip = view.viewProjection * vec4f(center + side * culling_instances[i].extent,1.0);
              if(clip.w<=view.near){return;}
              let point=(clip.xy/clip.w*vec2f(0.5,-0.5)+0.5)*view.renderSize;
              lo=min(lo,point);
              hi=max(hi,point);
            }
            let lower=vec2u(clamp(lo-1.0,vec2f(0.0),view.renderSize-1.0))/16u;
            let upper=vec2u(clamp(hi+1.0,vec2f(0.0),view.renderSize-1.0))/16u;
            let columns=(u32(view.renderSize.x)+15u)/16u;
            for(var y=lower.y;y<=upper.y;y++){
              for(var x=lower.x;x<=upper.x;x++){
                let t=y*columns+x;
                if(atomicExchange(&tiles[t].marked,1u)==0u){
                  let slotIndex=atomicAdd(&tiles[0].total,1u);
                  tiles[slotIndex].tile=t;
                  tiles[t].slot=slotIndex;
                }
              }
            }
            routes[i].soft = 1u;
            let at = atomicAdd(&groups[0].x, 1u);
            routes[at].slot = i;
          }
        `,
      },
    }),
    pass.compute('geometry.virtual.prepare', {
      reads: [read(tiles, { as: 'tiles' })],
      writes: [
        write(route, { as: 'routes', mode: 'modify' }),
        write(dispatch, { as: 'groups', mode: 'modify' }),
        write(tileDraw, { as: 'draws' }),
        write(counts, { as: 'counters', mode: 'modify' }),
        write(visibility, { as: 'cells' }),
      ],
      uniforms: {
        capacity: u32(input('virtual.tileCapacity')),
        count: u32(input('scene.instances.count')),
      },
      workgroups: [256, 1, 1],
      program: wgsl`
        @compute @workgroup_size(256)
        fn main(@builtin(global_invocation_id) id:vec3u){
          let total=tiles[0].total;
          // This barrier between passes precedes both hardware culling and
          // compute rasterization. A full arena can never drop a triangle.
          let tile_count=select(total,0u,total>u.capacity);
          if(id.x==0u) {
            draws[0]=VirtualTileDraw(6u,tile_count,0u,0u);
            counters[0].requestedTiles=total;
            counters[0].activeTiles=tile_count;
            counters[0].capacity=u.capacity;
            counters[0].overflow=select(0u,1u,total>u.capacity);
            if(tile_count==0u){groups[0].x=0u;}
          }
          if(total==0u){return;}
          if(tile_count==0u){
            for(var s=id.x;s<u.count;s+=65536u){routes[s].soft=0u;}
            return;
          }
          for(var cell=id.x;cell<tile_count*256u;cell+=65536u){
            cells[cell]=VirtualVisibility(0u,0u);
          }
        }
      `,
    }),
    rasterize('depth'),
    rasterize('owner'),
    pass.readback('geometry.virtual.readRaster', { from: counts, to: counts }),
    pass.host('geometry.virtual.reportRaster', {
      operation: 'scene.measure',
      reads: [read(counts, { as: 'counters' })],
      effect: true,
    }),
  ]
}

/** WebGPU exposes 32-bit atomics. Finalize full precision depth before electing an owner so a
 * delayed write from a farther triangle cannot steal a nearer sample. The same code projects
 * and tests both passes. Positive, finite reversed depths have the same order as their bits. */
function rasterize(stage: 'depth' | 'owner') {
  const depth = stage === 'depth'
  return pass.compute(`geometry.virtual.${stage}`, {
    reads: [
      read('scene.vertices', { as: 'vertices' }),
      read('scene.indices', { as: 'indices' }),
      read('scene.meshes', { as: 'meshes' }),
      read(route, { as: 'routes' }),
      read(tiles, { as: 'tiles' }),
      ...(depth ? [] : [read(counts, { as: 'counters' })]),
    ],
    writes: [
      write(visibility, { as: 'cells', mode: 'modify' }),
      ...(depth ? [write(counts, { as: 'counters', mode: 'modify' })] : []),
    ],
    workgroups: { indirect: dispatch },
    program: {
      uses: ['scene.transforms'],
      code: wgsl`
        fn projected_vertex(slot: u32, index: u32) -> vec3f {
          let point = scene_position(slot, vertices[indices[index].vertex].position);
          let clip = view.viewProjection * vec4f(point, 1.0);
          let ndc = clip.xyz / clip.w;
          return vec3f((ndc.xy * vec2f(0.5, -0.5) + 0.5) * view.renderSize, ndc.z);
        }

        // CCW in NDC winds clockwise in framebuffer coordinates. Evaluate shared edges
        // about the sample so reversing an edge exchanges the products exactly.
        fn wedge(a: vec2f, b: vec2f) -> f32 {
          return a.y * b.x - a.x * b.y;
        }
        fn top_left(a: vec2f, b: vec2f) -> bool {
          return b.y > a.y || (b.y == a.y && b.x < a.x);
        }

        @compute @workgroup_size(${lanes})
        fn main(@builtin(workgroup_id) group: vec3u, @builtin(local_invocation_index) lane: u32) {
          ${depth ? '' : 'if (counters[0].pixels == 0u) { return; }'}
          let slot = routes[group.x].slot;
          let mesh = meshes[scene_instances[slot].mesh];
          let count = mesh.indexCount / 3u;
          let start = group.y * ${lanes}u + lane;
          ${
            depth
              ? wgsl`
            if (start == 0u) {
              atomicAdd(&counters[0].instances, 1u);
              atomicAdd(&counters[0].triangles, count);
            }
            var covered = 0u;
          `
              : ''
          }
          for (var ordinal = start; ordinal < count; ordinal += ${lanes * bands}u) {
            let base = mesh.firstIndex + ordinal * 3u;
            let a = projected_vertex(slot, base);
            let b = projected_vertex(slot, base + 1u);
            let c = projected_vertex(slot, base + 2u);
            let area = wedge(b.xy - a.xy, c.xy - a.xy);
            if (area <= 0.0) { continue; }
            let lo = vec2i(max(ceil(min(a.xy, min(b.xy, c.xy)) - 0.5), vec2f(0.0)));
            let hi = vec2i(min(floor(max(a.xy, max(b.xy, c.xy)) - 0.5), view.renderSize - 1.0));
            let inclusive = vec3<bool>(top_left(b.xy, c.xy), top_left(c.xy, a.xy), top_left(a.xy, b.xy));
            let z = vec3f(a.z, b.z, c.z) / area;
            for (var y = lo.y; y <= hi.y; y++) {
              for (var x = lo.x; x <= hi.x; x++) {
                let point = vec2f(f32(x), f32(y)) + 0.5;
                let da = a.xy - point;
                let db = b.xy - point;
                let dc = c.xy - point;
                let e = vec3f(wedge(db, dc), wedge(dc, da), wedge(da, db));
                if (any(e < vec3f(0.0)) || any((e == vec3f(0.0)) & !inclusive)) { continue; }
                let distance = dot(e, z);
                if (distance <= 0.0 || distance > 1.0) { continue; }
                let bits = bitcast<u32>(distance);
                let address = (u32(y)>>4u)*((u32(view.renderSize.x)+15u)/16u)+(u32(x)>>4u);
                let pixel = tiles[address].slot*256u + (u32(y)&15u)*16u+(u32(x)&15u);
                ${
                  depth
                    ? wgsl`
                  let previous = atomicMax(&cells[pixel].depthBits, bits);
                  if (previous == 0u) { covered++; }
                `
                    : wgsl`
                  if (cells[pixel].depthBits == bits) {
                    atomicMax(&cells[pixel].owner, (slot << 16u) | (ordinal + 1u));
                  }
                `
                }
              }
            }
          }
          ${depth ? 'if (covered > 0u) { atomicAdd(&counters[0].pixels, covered); }' : ''}
        }
      `,
    },
  })
}
