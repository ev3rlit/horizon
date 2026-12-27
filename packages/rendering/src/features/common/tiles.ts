import { buffer, input, lifetime, pass, read, wgsl, write } from '../../ir/build'
import type { Program, Read, Write } from '../../ir/types'

// The tile origin is always even. All lanes in a derivative quad see one
// owner table, including the uncovered lanes on silhouette edges.
export const tileVertexFor = (tiles: string) => wgsl`
  struct TileVertex {
    @builtin(position) position:vec4f,
    @location(0) @interpolate(flat) offset:u32,
  }
  @vertex fn vertex(@builtin(vertex_index) corner:u32,@builtin(instance_index) index:u32) -> TileVertex {
    let columns = (u32(view.renderSize.x) + 15u) / 16u;
    let tile = ${tiles}[index].tile;
    let x = select(0u,1u,corner==1u || corner==2u || corner==4u);
    let y = select(0u,1u,corner==2u || corner>=4u);
    let p = vec2f(vec2u(tile%columns+x, tile/columns+y)*16u);
    return TileVertex(vec4f((p/view.renderSize*2.0-1.0)*vec2f(1.0,-1.0),0.0,1.0),index*256u);
  }
`

const list = 'lighting.tiles',
  args = 'lighting.tileDraw'
const size = (n: number) => Math.ceil(n / 16)
export function tileGrid([w, h]: readonly number[]) {
  const columns = size(w),
    rows = size(h)
  return { columns, rows, count: columns * rows }
}

/** The maximum list length is exactly the number of workgroups. A full frame needs
 * one word per tile and one indirect argument. Each group appends at most once.
 * Neighbours used for filtering are retained in the original unmodified G-buffer. */
export function occupiedTiles() {
  return [
    buffer(list, {
      budget: 'work',
      struct: 'OccupiedTile',
      fields: { tile: 'u32' },
      count: input('scene.tileCount'),
      lifetime: lifetime.frame(),
    }),
    buffer(args, {
      budget: 'work',
      struct: 'LightingDraw',
      fields: { vertices: 'u32', instances: 'u32', first: 'u32', base: 'u32' },
      count: 1,
      usage: ['indirect', 'storage'],
      lifetime: lifetime.frame(),
    }),
    pass.compute('lighting.classify', {
      reads: [read('scene.depth', { as: 'depth' })],
      writes: [write(list, { as: 'lit_tiles' }), write(args, { as: 'draws', clear: 0 })],
      workgroups: [input('scene.tileColumns'), input('scene.tileRows'), 1],
      program: wgsl`
    var<workgroup> covered: atomic<u32>;
    @compute @workgroup_size(16,16)
    fn main(@builtin(workgroup_id) tile:vec3u,@builtin(global_invocation_id) pixel:vec3u,
            @builtin(local_invocation_index) lane:u32) {
      let size=textureDimensions(depth,0);
      if(all(pixel.xy<size) && textureLoad(depth,vec2i(pixel.xy),0)!=0.0) {
        atomicStore(&covered,1u);
      }
      workgroupBarrier();
      if(lane!=0u){return;}
      let index=tile.y*((u32(view.renderSize.x)+15u)/16u)+tile.x;
      if(index==0u){draws[0].vertices=6u;}
      if(atomicLoad(&covered)!=0u) {
        let at=atomicAdd(&draws[0].instances,1u);
        lit_tiles[at].tile=index;
      }
    }
   `,
    }),
    pass.readback('lighting.readTiles', { from: args, to: args }),
    pass.host('lighting.reportTiles', {
      operation: 'scene.measure',
      reads: [read(args, { as: 'counters' })],
      effect: true,
    }),
  ]
}

/** Both programs call the same function. A zero depth must contribute zero to
 * the additive attachment. No derivatives or averages are taken across tiles. */
export function additiveLight(
  id: string,
  options: { description: string; reads: readonly Read[]; writes: readonly Write[]; program: Program },
) {
  const { program, ...common } = options
  return {
    full: pass.image(id, {
      ...common,
      program: {
        uses: program.uses,
        code:
          program.code +
          wgsl`
    fn kernel(id:vec3u)->Out{
     return Out(lighting_value(id,vec2f(u.target_size.xy)));
    }
   `,
      },
    }),
    tiled: pass.raster(id, {
      ...common,
      reads: [...common.reads, read(list, { as: 'lit_tiles' })],
      cull: 'none',
      draw: { kind: 'indirectVertices', args, count: 1 },
      program: {
        uses: program.uses,
        code:
          program.code +
          tileVertexFor('lit_tiles') +
          wgsl`
    @fragment fn fragment(in:TileVertex)->@location(0) vec4f {
      return lighting_value(vec3u(vec2u(in.position.xy),0u),view.renderSize);
    }
   `,
      },
    }),
  }
}
