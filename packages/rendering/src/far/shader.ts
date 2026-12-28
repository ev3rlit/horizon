/** The owner pass uses identical projection, mask and ray depth at equal depth. */
export const farShader = (owner = false) => `
struct FarVertex {
 @builtin(position) position: vec4f,
 @location(0) place: vec3f,
 @location(1) n: vec3f,
 @location(2) @interpolate(flat) instance: u32,
 @location(3) @interpolate(flat) asset: u32,
}
fn far_word(i:u32)->vec4f { return far_assets[i].value; }
@vertex fn vertex(@builtin(vertex_index) corner:u32, @builtin(instance_index) index:u32)->FarVertex{
 let span=far_batches[draw.index];
 let id=far_visible[span.start+index].entry;
 let item=far_records[id];
 let header=far_word(span.asset);
 var p=item.bounds.xyz;
 var n=vec3f(0.0,1.0,0.0);
 if(header.x==0.0){
  let vertex_id=u32(far_word(span.asset+2u+corner/4u)[corner%4u]);
  let ptr=span.asset+u32(header.w)+2u*vertex_id;
  p=item.origin.xyz+far_word(ptr).xyz*item.origin.w;
  n=far_word(ptr+1u).xyz;
 }else{
  let side=vec2f(select(-1.0,1.0,corner==1u || corner==4u || corner==5u),select(-1.0,1.0,corner==2u || corner==3u || corner==5u));
  let away=length(p);
  let face=-p/max(away,0.00001);
  let up=select(vec3f(0.0,1.0,0.0),vec3f(1.0,0.0,0.0),abs(face.y)>0.99);
  let across=normalize(cross(up,face));
  let reach=item.bounds.w*away/sqrt(max(0.00001,away*away-item.bounds.w*item.bounds.w));
  p=p+reach*(side.x*across+side.y*cross(face,across));
 }
 return FarVertex(view.viewProjection*vec4f(p,1.0),p,n,id,span.asset);
}
struct FarHit { t:f32, n:vec3f, color:vec4f }
fn far_miss()->FarHit{return FarHit(-1.0,vec3f(0.0),vec4f(0.0));}
fn far_cube(base:u32,o:vec3f,d:vec3f)->FarHit {
 let grid=far_word(base+2u);
 let size=i32(far_word(base).y);
 let local=(o-grid.xyz)/grid.w;
 let inverse=1.0/select(vec3f(0.0000001),d,abs(d)>vec3f(0.0000001));
 let da=-local*inverse;
 let db=(vec3f(f32(size))-local)*inverse;
 let lo=min(da,db);
 let hi=max(da,db);
 var enter=max(max(lo.x,lo.y),max(lo.z,0.0));
 let stop=min(hi.x,min(hi.y,hi.z));
 var cell=clamp(vec3i(floor(local+enter*d)),vec3i(0),vec3i(size-1));
 let step_dir=select(vec3i(-1),vec3i(1),d>=vec3f(0.0));
 var exits=(vec3f(cell)+max(vec3f(step_dir),vec3f(0.0))-local)*inverse;
 for(var k=0;k<49;k++){
  if(enter>stop || any(cell<vec3i(0)) || any(cell>=vec3i(size))){break;}
  let end_at=min(exits.x,min(exits.y,exits.z));
  let span=far_word(base+3u+u32(cell.x+size*(cell.y+size*cell.z)));
  var best=far_miss();
  for(var j=0u;j<u32(span.y);j++){
    let addr=base+u32(far_word(base+u32(span.x)+j).x);
    let a=far_word(addr).xyz;
    let e=far_word(addr+2u).xyz-a;
    let f=far_word(addr+4u).xyz-a;
    let h=cross(d,f);
    let det=dot(e,h);
    if(abs(det)<0.00000001){continue;}
    let rel=o-a;
    let q=cross(rel,e);
    let uv=vec2f(dot(rel,h),dot(d,q))/det;
    let t=dot(f,q)/det;
    if(uv.x<0.0 || uv.y<0.0 || uv.x+uv.y>1.0 || t<(enter-0.0001)*grid.w || t>(end_at+0.0001)*grid.w){continue;}
    if(best.t<0.0 || t<best.t){
      let n=far_word(addr+1u).xyz*(1.0-uv.x-uv.y)+far_word(addr+3u).xyz*uv.x+far_word(addr+5u).xyz*uv.y;
      best=FarHit(t,n,vec4f(1.0));
    }
  }
  if(best.t>=0.0){return best;}
  let axis_step=exits<=vec3f(end_at);
  cell=cell+select(vec3i(0),step_dir,axis_step);
  exits=exits+select(vec3f(0.0),abs(inverse),axis_step);
  enter=end_at;
 }
 return far_miss();
}
fn far_picture(base:u32,o:vec3f,d:vec3f)->FarHit{
 let header=far_word(base);
 let center=far_word(base+1u);
 let from_eye=o-center.xyz;
 let right=far_word(base+2u).xyz;
 let up=far_word(base+3u).xyz;
 let toward=far_word(base+4u).xyz;
 let vz=dot(d,toward);
 if(vz>=0.0){return far_miss();}
 let n=header.y;
 let z=dot(from_eye,toward);
 let a=(vec2f(dot(from_eye,right),dot(from_eye,up))/center.w+1.0)*(0.5*n);
 let v=vec2f(dot(d,right),dot(d,up))*(0.5*n/center.w);
 let inv=1.0/select(vec2f(0.0000001),v,abs(v)>vec2f(0.0000001));
 let lo=min(-a*inv,(n-a)*inv);
 let hi=max(-a*inv,(n-a)*inv);
 var start=max(max(lo.x,lo.y),max(0.0,(center.w-z)/vz));
 let stop=min(min(hi.x,hi.y),(-center.w-z)/vz);
 var cell=clamp(floor(a+start*v),vec2f(0.0),vec2f(n-1.0));
 let delta=select(vec2f(-1.0),vec2f(1.0),v>=vec2f(0.0));
 var exits=(cell+max(delta,vec2f(0.0))-a)*inv;
 for(var k=0;k<513;k++){
  if(start>stop || any(cell<vec2f(0.0)) || any(cell>=vec2f(n))){break;}
  let end_at=min(stop,min(exits.x,exits.y));
  for(var l=0u;l<u32(header.z);l++){
   let at=base+5u+2u*(u32(cell.y*n+cell.x)+l*u32(n*n));
   let hit=far_word(at);
   let t=(hit.w-z)/vz;
   if(dot(hit.xyz,hit.xyz)>0.0 && t>=start && t<=end_at){
    return FarHit(t,hit.xyz,far_word(at+1u));
   }
  }
  if(end_at>=stop){break;}
  let axis_step=exits<=vec2f(end_at);
  cell=cell+select(vec2f(0.0),delta,axis_step);
  exits=exits+select(vec2f(0.0),abs(inv),axis_step);
  start=end_at;
 }
 return far_miss();
}
struct FarPixel {
 @location(0) color:vec4f,
 ${owner ? '' : '@location(1) normals:vec4f, @location(2) material:vec4f, @location(3) motion:vec4f,'}
 @builtin(frag_depth) depth:f32,
}
@fragment fn fragment(in:FarVertex)->FarPixel{
 let it=far_records[in.instance];
 let kind=far_word(in.asset).x;
 var p=in.place;
 var n=in.n;
 var albedo=it.tint;
 if(kind>0.0){
  let o=-it.origin.xyz/it.origin.w;
  let d=normalize(p);
  var hit=far_miss();
  if(kind==1.0){hit=far_cube(in.asset,o,d);}else{hit=far_picture(in.asset,o,d);}
  if(hit.t<0.0){discard;}
  p=d*(hit.t*it.origin.w);
  n=hit.n;
  albedo=albedo*hit.color;
 }
 let clip=view.viewProjection*vec4f(p,1.0);
 let depth=clip.z/clip.w;
 if(depth<0.0 || depth>1.0){discard;}
 let seed=it.noise.x^it.noise.z;
 let uv=(p-it.origin.xyz).xy;
 var threshold=far_rank(in.position.xy,(it.noise.y*u.far_phase),seed);
 if(it.noise.w==1u){threshold=far_hash(uv,max(view.pixelAngle*length(p),0.00001),seed);}
 if(it.noise.w==3u){threshold=far_white(in.position.xy,seed+(it.noise.y*u.far_phase));}
 if(it.noise.w==4u){threshold=0.5;}
 if(!far_hit(albedo.w,threshold)){discard;}
 ${
   owner
     ? `
 let id=it.noise.z;
 let rgba=vec4u(id,id>>8u,id>>16u,id>>24u)&vec4u(255u);
 return FarPixel(vec4f(rgba)/255.0,depth);`
     : `
 let now=view.stableViewProjection*vec4f(p,1.0);
 let before=view.previousViewProjection*vec4f(p+(it.previous.xyz-it.origin.xyz),1.0);
 let motion=frame_motion(now.xyw,before.xyw);
 let rough=far_roughness(it.finish.x,vec2f(it.finish.z*0.5));
 let glint=far_glint(it.finish.w*0.05,0.1,far_rank(in.position.xy,(it.noise.y*u.far_phase),seed^31129u));
 return FarPixel(vec4f(albedo.rgb,1.0),
 gbuffer_pack_normal(normalize(n),clamp(rough/glint,0.02,1.0),it.finish.y),
 gbuffer_pack_material(0u,0.0,0.0,max(motion.z,it.previous.w)),vec4f(motion.xy,0.0,0.0),depth);`
 }
}`
