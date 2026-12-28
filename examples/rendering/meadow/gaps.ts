import {
  buffer,
  extent,
  input,
  lifetime,
  pass,
  read,
  sampler,
  texture,
  u32,
  vec4f,
  wgsl,
  write,
} from '@everlight/rendering'
import { farSurface } from '@everlight/rendering/features'
import { common, landFunctions } from './air'
import { apexHeight, filaments, tipPosition, tipShape } from './filaments'
import { area, type RibbonBand } from './ribbons'

// Current depth only. The two native sizes are multiples of a tile.
// From above, or with relatively few candidates, the direct draw costs
// less than building a visibility list. The two paths draw the same roots.
export const tile = 8
export const listCapacity = 2 ** 21
export const testGaps = (roots: number, height: number) => roots >= 1_500_000 && height <= 3.25
export const partitions = 2
export const groupCount = (cells: number) => Math.ceil(cells / partitions)

const cover = wgsl`
  fn kernel(id:vec3u)->Out {
    let start=id.xy*${tile}u;
    var z=1.;
    for(var j=0u;j<${tile}u;j++){
      for(var i=0u;i<${tile}u;i++){
        z=min(z,textureLoad(prior,vec2i(start+vec2u(i,j)),0));
      }
    }
    return Out(vec4f(z));
  }
`

// Reversed Z. Any open pixel keeps its tile open. A clipped or grazing tip
// stays on the list. The extra 1/16 pixel covers subpixel raster rounding.
const selectTips = (b: RibbonBand) => wgsl`
fn inView(cellId:u32,lane:u32)->bool {
  let raw=lane*3u;
  ${tipShape(b, 'return false;')}
  let side=vec3f(axis.x,0.,axis.y)*(.5*width);
  let left=clip(root+vec3f(0.,-.015,0.)-side);
  let right=clip(root+vec3f(0.,-.015,0.)+side);
  let e=.5;
  let f=${apexHeight};
  ${tipPosition}
  let spike=clip(rel);
  if(min(left.w,min(right.w,spike.w))<=view.near){return true;}
  let a=left.xyz/left.w*vec3f(.5,-.5,1.);
  let d=right.xyz/right.w*vec3f(.5,-.5,1.);
  let c=spike.xyz/spike.w*vec3f(.5,-.5,1.);
  let lo=(min(a.xy,min(d.xy,c.xy))+.5)*view.outputSize;
  let hi=(max(a.xy,max(d.xy,c.xy))+.5)*view.outputSize;
  let lower=max(vec2i(0),vec2i(ceil(lo-.5625)));
  let upper=min(vec2i(view.outputSize)-1,vec2i(floor(hi-.4375)));
  if(any(lower>upper)){return false;}
  let depthMax=max(a.z,max(d.z,c.z))+1.e-6;
  let first=lower/${tile};
  let end=upper/${tile};
  for(var j=first.y;j<=end.y;j++){
    for(var i=first.x;i<=end.x;i++){
      if(textureLoad(zmin,vec2i(i,j),0).r<=depthMax){return true;}
    }
  }
  return false;
}

var<workgroup> total:atomic<u32>;
var<workgroup> base:u32;
@compute @workgroup_size(${area})
fn main(@builtin(workgroup_id) group:vec3u,@builtin(local_invocation_index) lane:u32){
  let key=group.x*${partitions}u+group.y;
  if(key>=u.count){return;}
  let keep=inView(key,lane);
  var offset=0u;
  if(keep){offset=atomicAdd(&total,1u);}
  workgroupBarrier();
  if(lane==0u){
    let candidates=u.count*${area}u;
    if(key==0u){
      args[0].instances=1u;
      args[1].instances=candidates;
    }
    // One reservation per nonempty cell. Record 0 is the native indirect
    // command, record 1 holds the cursor and the number of submitted roots.
    let count=atomicLoad(&total);
    if(count>0u){
      base=atomicAdd(&args[1].vertices,count);
      let end=base+count;
      atomicMax(&args[0].vertices,3u*select(end,candidates,end>${listCapacity}u));
    }
  }
  workgroupBarrier();
  if(keep && base+offset<${listCapacity}u){ids[base+offset].key=key*${area}u+lane;}
}
`

// On overflow every vertex uses its original cell and lane, including
// those already written to the list. No partial draw or delayed recovery.
export const visibleTips = (b: RibbonBand) =>
  filaments(
    b,
    wgsl`
  var seed=vertexId/3u;
  if(tipDraw[1].vertices<=${listCapacity}u){seed=ids[seed].key;}
  let cellId=seed/${area}u;
  let raw=seed%${area}u*3u+vertexId%3u;
`,
  )

export const tipPasses = (b: RibbonBand) => {
  const when = input('meadow.screen')
  return [
    texture('tipDepth', {
      size: extent.output(1, tile),
      format: 'r32float',
      lifetime: lifetime.frame(),
    }),
    buffer('tipDraw', {
      struct: 'ShootDraw',
      fields: { vertices: 'u32', instances: 'u32', first: 'u32', base: 'u32' },
      count: 2,
      usage: ['storage', 'indirect'],
      lifetime: lifetime.frame(),
    }),
    buffer('tipIds', {
      struct: 'VisibleTip',
      fields: { key: 'u32' },
      count: listCapacity,
      usage: ['storage'],
      lifetime: lifetime.frame(),
    }),
    pass.image('tipCover', {
      when,
      reads: [read('depth', { stage: 'mulch', as: 'prior' })],
      writes: [write('tipDepth', { as: 'zmin' })],
      program: cover,
    }),
    pass.compute('chooseTips', {
      when,
      reads: [
        read('surveyMap'),
        read('filamentsCells', { as: 'clusters' }),
        read('tipDepth', { as: 'zmin' }),
      ],
      writes: [write('tipDraw', { as: 'args', clear: 0 }), write('tipIds', { as: 'ids' })],
      uniforms: {
        heights: vec4f(input('meadow.heights')),
        eye: vec4f(input('meadow.eye')),
        facing: vec4f(input('meadow.facing')),
        count: u32(input('meadow.filaments')),
      },
      samplers: { tiled: sampler({ address: 'repeat', filter: 'linear' }) },
      workgroups: [input('meadow.tipGroups'), partitions, 1],
      program: farSurface.farSurfaceShader('wgsl') + common + landFunctions + selectTips(b),
    }),
    pass.readback('readTips', { when, from: 'tipDraw', to: 'tipDraw' }),
  ]
}
