import { wgsl } from '@everlight/rendering'
import type { Band } from './planting'

const sprite = wgsl`
struct Cutting {
  @builtin(position) position:vec4f,
  @location(0) uv:vec2f,
  @location(1) coloring:vec4f,
  @location(2) rel:vec3f,
}
fn absent()->Cutting {return Cutting(vec4f(-2,-2,-2,1),vec2f(0),vec4f(0),vec3f(0));}
fn cell(index:f32,uv:vec2f)->vec2f {
  return (vec2f(index%4.,floor(index*.25))+clamp(uv,vec2f(.005),vec2f(.995)))*.25;
}
`
const cutout = wgsl`
@fragment
fn fragment(in:Cutting)->Out {
  let rgba=textureSample(foliage,linearAtlas,in.uv);
  if(rgba.w<in.coloring.w){discard;}
  let color=rgba.xyz*(in.coloring.xyz/max(.05,rgba.w));
  return Out(vec4f(aerial(color,in.rel),1.));
}
`
export const grove =
  sprite +
  wgsl`
@vertex
fn vertex(@builtin(vertex_index) index:u32,@location(0) specimen:vec4f)->Cutting {
  let local=fract((specimen.xy-u.eye.xz)/2048.+.5)*2048.-1024.;
  let p=u.eye.xz+local;
  let data=field(p);
  let r=vec3f(local.x,data.x-u.eye.y,local.y);
  let distance=length(r);
  let h=specimen.z;
  let s=fract(specimen.w);
  let along=u.facing.xy;
  let e=f32(index%2u);
  let f=f32(index/2u);
  let top=smoothstep(.49,.91,-r.y/max(1.,distance));
  let swing=breeze(p)*.008*h;
  let width=h*(.84+.38*fract(s*31.));
  let offset=along*width*(e-.5)+vec2f(swing*f*f,.0);
  let plane=vec2f(-along.y,along.x)*(f-.5)*h*top;
  let rel=r+vec3f(offset.x+plane.x,h*(f*(1.-top)+.61*top-.04),offset.y+plane.y);
  let uv=cell(floor(specimen.w)+select(0.,8.,top>s),vec2f(e,1.-f));
  let light=(.76+.32*fract(s*53.))*(.73+.27*data.y);
  let shade=vec3f(.73,.71,.68)+vec3f(.43,.43,.45)*(.34+.66*f);
  let color=mix(vec3f(.88,.97,.92),vec3f(1.14,.986,.83),s)*light*shade;
  return Cutting(clip(rel),uv,vec4f(color,.34),r);
}
` +
  cutout

function roots(b: Band) {
  return wgsl`
@vertex
fn vertex(@builtin(vertex_index) index:u32,@builtin(instance_index) inst:u32)->Cutting {
  let grid=vec2f(f32(inst%${b.side}u),f32(inst/${b.side}u))+floor(u.eye.xz/${b.step})-${b.side / 2}.;
  let rand=vec2f(hash2(grid),hash2(grid+vec2f(29.56,7.29)));
  let p=(grid+rand)*${b.step};
  let xz=p-u.eye.xz;
  let d2=dot(xz,xz);
  if(d2>${b.to * b.to} || d2<${b.from * b.from}){return absent();}
  let data=field(p);
  let root=vec3f(xz.x,data.x-u.eye.y,xz.y);
  let dist=length(root);
  let base=clip(root+vec3f(0,.33,0));
  if(base.w< -1.25||abs(base.x)>base.w+2.8||abs(base.y)>base.w+3.5){return absent();}
  let far=1.-smoothstep(${b.to * 0.73},f32(${b.to}),dist);
  let near=${b.from === 0 ? '1.' : `smoothstep(${b.from}.,${b.from * 1.3},dist)`};
  if(far*near<=.0){return absent();}
  let variation=fract(rand.y*13.732+rand.x*3.75);
  let vigor=noise(p*1.47+14.);
  let dry=saturate(data.z+.48*(vigor-.5)+.42*(variation-.5));
  let gust=breeze(p);
  let lit=clamp(.63+.76*noise(p*.49+13.7)+.15*gust,.55,1.29);
  let ambient=mix(vec3f(.41,.51,.59),vec3f(1.1,1.,.95),data.y);
  let scale=(.67+.64*rand.x)*(.70+vigor*.58)*near*far;
  let e=f32(index%2u);
  let f=f32(index/2u)/${b.vertices / 2 - 1}.;
  let sway=vec2f(.16*gust+.035*sin(p.x*13.+u.eye.w*3.1)*u.facing.z,.063*gust);
  `
}
export function grass(b: Band) {
  if (b.id === 'blades')
    return (
      sprite +
      roots(b) +
      wgsl`
  let h=scale*${b.height}*(.49+.70*rand.y);
  let dir=vec2f(cos(variation*6.283),sin(variation*6.283));
  let curve=dir*(.33+.48*variation);
  let lateral=curve*(.33+.77*f)+sway*f;
  let width=${b.width}*(1.-.963*f*f)*(.26+1.26*fract(rand.x*136.));
  let delta=lateral*h*f+vec2f(dir.y,-dir.x)*(e-.5)*width;
  let rel=root+vec3f(delta.x,h*f*(1.-.23*f*f)-.023,delta.y);
  let bronze=smoothstep(.29,.79,dry+.24*(rand.y-.5));
  let tone=mix(vec3f(.35,.409,.134),vec3f(.835,.656,.356),bronze);
  let catchLight=.53+.62*abs(dir.x)+.25*(e-.5);
  let color=tone*ambient*lit*catchLight*(.18+.94*f*f)*(.54+.87*fract(rand.y*103.51));
  return Cutting(clip(rel),vec2f(e,f),vec4f(color,1.),rel);
}
@fragment
fn fragment(in:Cutting)->Out {
  return Out(vec4f(in.coloring.xyz,1.));
}
`
    )
  return (
    sprite +
    roots(b) +
    wgsl`
  let colony=noise(p*.28+vec2f(18,6))+.2*(vigor-.5);
  let draw=fract(rand.x*22.34+rand.y);
  let sub=draw<.04+data.w*.26;
  var kind=floor(variation*4.)+select(.0,4.,dry>.54);
  if(colony>.59&&draw<.7){kind=8.+floor(variation*2.);}
  if(colony>.63&&draw<.31){kind=10.+floor(variation*2.);}
  if(colony>.69&&draw<.14){kind=12.+floor(variation*2.);}
  if(sub){kind=14.+floor(variation*2.);}
  let shrub=kind>=12.&&kind<14.;
  let h=${b.height}*scale*select(1.,2.15,shrub);
  let w=${b.width}*(.83+rand.y*.38)*select(1.,1.44,shrub);
  let turn=(rand.y-.5)*2.19;
  let side=u.facing.xy;
  let axis=side*cos(turn)+vec2f(-side.y,side.x)*sin(turn);
  let delta=axis*w*(e-.5)+h*(sway*f*f+vec2f(.27*(variation-.5)*f,.14*f*(rand.y-.5)));
  let rel=root+vec3f(delta.x,f*h-.036,delta.y);
  let uv=cell(kind,vec2f(select(e,1.-e,rand.x<.5),1.-f));
  let warm=mix(vec3f(.785,.874,.76),vec3f(1.26,1.13,1.05),dry);
  let exposure=warm*ambient*lit*(.75+.49*fract(variation*11.))*(.68+.47*f);
  return Cutting(clip(rel),uv,vec4f(exposure,.365-.13*smoothstep(5.,28.,dist)),root);
}
` +
    cutout
  )
}
