import { farSurfaceShader } from '../far/surface/shader'

// One unoccluded, cell-centred projection, independent of the current view's FOV.
// pixel y grows downwards, local Y grows upwards (matches medium.image).
export const columnShader = `
fn kernel(id:vec3u) -> Out {
  if(any(u.grid_size==vec3u(0u))){return Out(vec4f(1.0));}
  let extent=vec2u(view.renderSize)*2u;
  let y=((extent.y-2u*id.y-1u)*u.grid_size.y)/extent.y;
  let z=((2u*id.x+1u)*u.grid_size.z)/extent.x;
  let start=u.grid_size.x*(y+u.grid_size.y*z);
  var tau=0.0;
  for(var x=0u;x<u.grid_size.x;x++){tau+=cells[start+x].sigma*u.cell_size;}
  return Out(vec4f(exp(-tau)));
}
`

// Use the same ray, coverage quadrature and depth in the colour and ownership passes.
// CPU and device share the camera-cell conventions rather than rounding world metres.
export function sampleShader(identify: boolean) {
  return `
${farSurfaceShader('wgsl')}
struct SampleVertex {
  @builtin(position) position: vec4f,
  @location(0) @interpolate(flat) idx: u32,
}
fn sample_center(p:PointRecord) -> vec3f {
  return vec3f(p.cell-view.cell)*1024.0 + (p.local.xyz-view.origin);
}
@vertex fn vertex(@builtin(vertex_index) corner:u32, @builtin(instance_index) idx:u32) -> SampleVertex {
  if(idx>=u.active_count) { return SampleVertex(vec4f(2.0,2.0,0.5,1.0),0u); }
  let item = sample_records[idx];
  let reach = item.local.w;
  let clip = view.viewProjection * vec4f(sample_center(item),1.0);
  // Project the containing cube. The extra half-pixel band retains edge pixels
  // whose centres fall outside but whose pixel filters intersect the footprint.
  let side = vec2f(select(-1.0,1.0,corner==1u||corner==4u||corner==5u),
                   select(-1.0,1.0,corner==2u||corner==3u||corner==5u));
  let delta = vec2f(view.projection[0].x,view.projection[1].y)*reach;
  let ortho = view.projection[3][3] == 1.0;
  let extent_w = select(reach,0.0,ortho);
  let a = clip.xy + side*(delta+abs(view.projection[2].xy)*extent_w);
  let nearest = max(clip.w-extent_w,view.near*0.001);
  let farthest = max(clip.w+extent_w,view.near*0.001);
  let z = select(vec2f(farthest),vec2f(nearest),a*side>vec2f(0.0));
  var xy = a/z + side/view.renderSize;
  if (clip.w+extent_w<=0.0) { xy=vec2f(2.0); }
  return SampleVertex(vec4f(xy,0.5,1.0),idx);
}
struct SamplePixel {
  @location(0) color:vec4f,
  ${identify ? '' : '@location(1) normal:vec4f,@location(2) material:vec4f,@location(3) motion:vec4f,'}
  @builtin(frag_depth) depth:f32,
}
@fragment fn fragment(in:SampleVertex) -> SamplePixel {
  let p = sample_records[in.idx];
  let center = sample_center(p);
  let surfel = p.axis.w > 0.0;
  let normal = select(-view.forward,p.axis.xyz,surfel);
  let right = vec3f(view.view[0].x,view.view[1].x,view.view[2].x);
  let tangent = select(right,p.tangent.xyz,surfel);
  let bitangent = cross(normal,tangent);
  let radii = select(vec2f(p.local.w),vec2f(p.axis.w,p.tangent.w),surfel);
  let uv = in.position.xy/view.renderSize;
  let ray = frame_ray(uv);
  let start = frame_position(uv,1.0);
  let facing = -dot(ray,normal);
  let t = dot(start-center,normal)/max(1e-8,facing);
  let position = start+ray*t;
  let clip = view.viewProjection*vec4f(position,1.0);
  let depth = clip.z/max(clip.w,1e-8);
  let local_uv = vec2f(dot(position-center,tangent),dot(position-center,bitangent))/radii;
  let dx = dpdx(local_uv);
  let dy = dpdy(local_uv);
  let span = (length(dx)+length(dy))*0.5;
  if(facing<=1e-8 || t < 0.0 || depth<=0.0 || depth>1.0 || length(local_uv)>1.0+span){discard;}
  var coverage = p.albedo.w;
  if(length(local_uv)>1.0-span){
    var inside = 0.0;
    for(var i=0;i<16;i++){
      let offset = (vec2f(f32(i%4),f32(i/4))-1.5)*0.25;
      let q = local_uv + dx*offset.x + dy*offset.y;
      inside += select(0.0,0.0625,dot(q,q)<=1.0);
    }
    coverage *= inside;
  }
  if(!far_hit(coverage,far_hash(local_uv,span,p.seed))){discard;}
  ${
    identify
      ? `
  let key = in.idx+1u;
  let bytes = vec4u(key,key>>8u,key>>16u,key>>24u)&vec4u(255u);
  return SamplePixel(vec4f(bytes)/255.0,depth);
  `
      : `
  let shade = normalize(normal-tangent*p.slope.x-bitangent*p.slope.y);
  let rough = far_roughness(u.intrinsic,p.slope.zw);
  let now = view.stableViewProjection*vec4f(position,1.0);
  let before = view.previousViewProjection*vec4f(position,1.0);
  let motion = frame_motion(now.xyw,before.xyw);
  let reactive = max(motion.z,select(0.0,1.0,u.invalidate!=0u || coverage<1.0 || !surfel));
  return SamplePixel(vec4f(p.albedo.rgb,1.0),gbuffer_pack_normal(shade,rough,0.0),
    gbuffer_pack_material(0u,0.0,0.0,reactive),vec4f(motion.xy,0.0,0.0),depth);
  `
  }
}
`
}

// A ray crosses at most nx + ny + nz cell faces. Advance all tied axes
// together, including zero-length intervals at a high face with negative travel.
export const densityShader = `
fn kernel(id:vec3u) -> Out {
  let uv=(vec2f(id.xy)+0.5)/view.renderSize;
  let dir=frame_ray(uv);
  let ortho=view.projection[3][3]==1.0;
  let eye=select(vec3f(0.0),frame_position(uv,1.0)-dir*view.near,ortho);
  let origin=eye-u.box_min;
  let hi=vec3f(u.grid_size)*u.cell_size;
  let parallel=dir==vec3f(0.0);
  let axial=select(vec3f(0.0),origin,parallel);
  if(any(u.grid_size==vec3u(0u)) || any(axial<vec3f(0.0)) || any(axial>=hi)){
    return Out(vec4f(1.0));
  }
  let inv=1.0/select(dir,vec3f(1.0),parallel);
  let a=-origin*inv;
  let b=(hi-origin)*inv;
  let entry=select(min(a,b),vec3f(-1e30),parallel);
  let exit_at=select(max(a,b),vec3f(1e30),parallel);
  var start=max(0.0,max(entry.x,max(entry.y,entry.z)));
  var end=min(exit_at.x,min(exit_at.y,exit_at.z));
  var depth=0.0;
  if(has_wall){depth=textureLoad(wall,vec2i(id.xy),0);}
  if(depth>0.0 || ortho){end=min(end,frame_distance(depth)/dot(dir,view.forward));}
  if(end<=start){return Out(vec4f(1.0));}
  let dims=vec3i(u.grid_size);
  var cell=clamp(vec3i(floor((origin+dir*start)/u.cell_size)),vec3i(0),dims-1);
  let step_dir=select(vec3i(-1),vec3i(1),dir>vec3f(0.0));
  let next_face=vec3f(cell+max(step_dir,vec3i(0)))*u.cell_size;
  var next=select((next_face-origin)*inv,vec3f(1e30),parallel);
  var tau=0.0;
  for(var j=0;j<dims.x+dims.y+dims.z;j++){
    let stop=min(end,min(next.x,min(next.y,next.z)));
    let index=cell.x+dims.x*(cell.y+dims.y*cell.z);
    tau+=cells[index].sigma*max(0.0,stop-start);
    if(stop>=end){break;}
    let advance_axis=next<=vec3f(stop);
    cell+=select(vec3i(0),step_dir,advance_axis);
    if(any(cell<vec3i(0)) || any(cell>=dims)){break;}
    next+=select(vec3f(0.0),abs(inv)*u.cell_size,advance_axis);
    start=max(start,stop);
  }
  return Out(vec4f(exp(-tau)));
}
`
