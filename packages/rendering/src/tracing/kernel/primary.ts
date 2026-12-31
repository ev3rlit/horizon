import { fail } from '../../ir/fault'
import type { PackedScene } from '../packing'
import { camera } from './camera'
import { attributes, traversal } from './geometry'
import { materials } from './material'

export function checkPrimary(p: PackedScene, fractional: boolean) {
  if (p.sceneHead[31] !== 0 || fractional)
    fail(
      'trace.capability',
      ['output', 'hybrid'],
      'Hybrid visibility needs a pinhole or orthographic camera and deterministic coverage',
    )
}

// A raster invocation covers a pixel centre. Enclose the entire projected
// triangle plus the jitter footprint, then test the actual subpixel sample
// with the same local ray and edge ownership as the full BVH traversal.
const intersection = `
fn primaryTriangle(ray:Ray,row:i32,face:i32)->Hit {
  let placement=sceneAt(row);
  let q=sceneAt(row+1);
  let inv=sceneAt(row+2);
  let qi=vec4f(-q.xyz,q.w);
  let p=rotateBy(qi,ray.origin-placement.xyz)*inv.xyz;
  let d=rotateBy(qi,ray.dir)*inv.xyz;
  var z=2;
  if(abs(d.x)>abs(d.y) && abs(d.x)>abs(d.z)){z=0;}else if(abs(d.y)>abs(d.z)){z=1;}
  let x=(z+1)%3;
  let y=(z+2)%3;
  let t=triangleHit(face,p,d,z,x,y,vec2f(d[x],d[y])/d[z],twoSided(i32(inv.w)));
  return Hit(row,face,t.xy,t.z);
}
`

export const primaryLookup =
  `
@group(0) @binding(4) var primaryIds:texture_2d<f32>;
` +
  intersection +
  `
fn primaryAt(pixel:vec2u,ray:Ray)->Hit {
  let record=textureLoad(primaryIds,vec2i(pixel),0);
  if(record.x>=0.0){
    let h=primaryTriangle(ray,i32(record.x),i32(record.y));
    if(h.t>=ray.lo && h.t<ray.hi){return Hit(h.row,h.face,record.zw,h.t);}
  }
  return Hit(-1,-1,vec2f(0.0),ray.hi);
}
`

const raster = `
struct Projected { @builtin(position) clip:vec4f, @location(0) @interpolate(flat) address:vec2u }
struct Visible { @location(0) record:vec4f, @builtin(frag_depth) z:f32 }
fn viewPoint(row:i32,i:f32)->vec3f {
  let q=sceneAt(row+1);
  let p=rotateBy(q,meshAt(i32(i)).xyz/sceneAt(row+2).xyz)+(sceneAt(row).xyz-sceneAt(2).xyz);
  return vec3f(dot(p,sceneAt(4).xyz),dot(p,sceneAt(5).xyz),dot(p,sceneAt(3).xyz));
}
fn includePoint(bounds:vec4f,p:vec3f)->vec4f {
  let divisor=select(p.z,1.0,sceneAt(5).w>0.0);
  let xy=p.xy/(divisor*sceneAt(4).w);
  return vec4f(min(bounds.xy,xy),max(bounds.zw,xy));
}
fn clipEdge(bounds:vec4f,a:vec3f,b:vec3f)->vec4f {
  let near=sceneAt(2).w;
  var box=bounds;
  if(a.z>=near){box=includePoint(box,a);}
  if((a.z>=near)!=(b.z>=near)){
    let v=mix(a.xy,b.xy,(near-a.z)/(b.z-a.z));
    box=includePoint(box,vec3f(v,near));
  }
  return box;
}
@vertex fn project(@builtin(vertex_index) id:u32,@builtin(instance_index) row:u32)->Projected {
  let face=id/4u;
  let tri=meshAt(i32(face));
  let a=viewPoint(i32(row),tri.x);
  let b=viewPoint(i32(row),tri.y);
  let c=viewPoint(i32(row),tri.z);
  var box=vec4f(1e30,1e30,-1e30,-1e30);
  box=clipEdge(clipEdge(clipEdge(box,a,b),b,c),c,a);
  let halfSize=sceneAt(1).xy*0.5;
  let low=max(box.xy-vec2f(1.0),-halfSize);
  let high=min(box.zw+vec2f(1.0),halfSize);
  var xy=select(low,high,(vec2u(id)&vec2u(1u,2u))!=vec2u(0u))/halfSize;
  if(any(high<=low)){xy=vec2f(2.0);}
  return Projected(vec4f(xy,0.5,1.0),vec2u(row,face));
}
@fragment fn visibility(v:Projected)->Visible {
  let pixel=vec2u(v.clip.xy);
  let size=sceneAt(1);
  var sequence=u32(size.z)+(u32(size.w)<<16u);
  if(sceneAt(10).z>0.0){sequence=fmix(request.batch.w);}
  let address=fmix(fmix(fmix(sequence^pixel.x)^pixel.y)^request.batch.x);
  let ray=cameraRay(pixel,fmix(fmix(address)),false);
  let hit=primaryTriangle(ray,i32(v.address.x),i32(v.address.y));
  if(!(hit.t>=ray.lo && hit.t<ray.hi)){discard;}
  if(masked(i32(sceneAt(hit.row+2).w))){
    let h=attributesAt(hit);
    if(!passes(h,footprint(ray,h.geometric,hit.t,true))){discard;}
  }
  return Visible(vec4f(vec2f(v.address),hit.uv),ray.lo/hit.t);
}
`

export const inputs = `
struct Request { tile: vec4u, batch: vec4u }
@group(0) @binding(0) var<storage,read> geometry:array<vec4f>;
@group(0) @binding(1) var<storage,read> scene:array<vec4f>;
@group(0) @binding(2) var<uniform> request:Request;
var<private> fault:f32;
fn meshAt(i:i32)->vec4f { return geometry[i]; }
fn sceneAt(i:i32)->vec4f { return scene[i]; }
`

export function primaryShader(p: PackedScene) {
  const { code, partial } = materials(p)
  checkPrimary(p, partial)
  return [inputs, camera, attributes, code, traversal, intersection, raster].join('\n')
}
