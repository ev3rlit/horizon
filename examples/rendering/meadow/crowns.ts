import { wgsl } from '@everlight/rendering'
import { stride, radius } from './horizon'

// The azimuth is relative to the individual specimen, not the view yaw.
// Looking around in place must not rotate or replace a distant tree.
export const grove = wgsl`
struct Crown {
  @builtin(position) position:vec4f,
  @location(0) uv:vec4f,
  @location(1) coloring:vec4f,
  @location(2) rel:vec3f,
  @location(3) directions:vec4f,
}
fn absentCrown()->Crown {
  return Crown(vec4f(-2,-2,-2,1),vec4f(0),vec4f(0),vec3f(0),vec4f(0));
}
@vertex
fn vertex(@builtin(vertex_index) index:u32,@builtin(instance_index) instance:u32)->Crown {
  let record=woodCells[instance/${stride}u].span;
  let id=instance%${stride}u;
  if(id>=u32(record.y)){return absentCrown();}
  let specimen=stems[u32(record.x)+id].placement;
  let p=specimen.xy+record.zw;
  let local=p-u.eye.xz;
  let data=field(p);
  let r=vec3f(local.x,data.x-u.eye.y,local.y);
  let distance=length(r);
  let h=specimen.z;
  if(distance>${radius}.){return absentCrown();}
  let limit=min(46.,12.+2.24*h);
  let blend=1.-smoothstep(limit*.64,limit,distance)+smoothstep(1600.,${radius}.,distance);
  if(blend>=1.){return absentCrown();}
  let s=fract(specimen.w);
  // Keep the overhead plate in the tree frame even directly above its root.
  let along=normalize(vec2f(local.y,-local.x)+vec2f(.0001,0.));
  let e=f32(index%2u);
  let f=f32(index/2u);
  let top=smoothstep(.46,.91,-r.y/max(1.,distance));
  let swing=branchWind(p)*h;
  let width=h*(.84+.38*fract(s*31.));
  let side=along*(e-.5);
  let pole=vec2f(-along.y,along.x)*(f-.5);
  let offset=(side+pole*top)*width+swing*f*f;
  let rel=r+vec3f(offset.x,h*mix(f-.029,.616,top),offset.y);
  let spin=s*6.2831853;
  let cs=vec2f(cos(spin),sin(spin));
  let roof=vec2f(dot(side+pole,cs),dot(side+pole,vec2f(-cs.y,cs.x)))+.5;
  let angle=fract(s+atan2(-along.y,along.x)*.15915494)*8.;
  let light=(.76+.32*fract(s*53.))*(.73+.27*data.y);
  let shade=vec3f(.73,.71,.68)+vec3f(.43,.43,.45)*(.34+.66*f);
  let color=mix(vec3f(.88,.97,.92),vec3f(1.14,.986,.83),s)*light*shade;
  return Crown(clip(rel),vec4f(e,1.-f,roof),vec4f(color,blend),r,vec4f(floor(specimen.w),angle,top,width));
}
fn plate(col:f32,row:f32,uv:vec2f,lod:f32)->vec4f {
  let inset=.5*exp2(ceil(lod))/384.;
  let st=(vec2f(col,row)+clamp(uv,vec2f(inset),vec2f(1.-inset)))/9.;
  return textureSampleLevel(foliage,linearAtlas,st,lod);
}
@fragment
fn fragment(in:Crown)->Out {
  let row=in.directions.x;
  let angle=in.directions.y;
  let top=in.directions.z;
  let lod=clamp(log2(max(1.,length(in.rel)*384./(in.directions.w*view.outputSize.y)))-.28,0.,6.);
  if(in.coloring.w>=threshold(in.position.xy)){discard;}
  var base=vec4f(0.);
  if(top<1.){
    let a=plate(floor(angle),row,in.uv.xy,lod);
    let b=plate((floor(angle)+1.)%8.,row,in.uv.xy,lod);
    base=mix(a,b,smoothstep(.13,.87,fract(angle)));
  }
  if(top>0.){
    var overhead=vec4f(0.);
    if(all(abs(in.uv.zw-.5)<=vec2f(.5))){overhead=plate(8.,row,in.uv.zw,lod);}
    base=mix(base,overhead,top);
  }
  if(base.a<.34){discard;}
  let color=base.rgb*(in.coloring.rgb/base.a);
  return Out(vec4f(aerial(color,in.rel),surfaceId()));
}
`
