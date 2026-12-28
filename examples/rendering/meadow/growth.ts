import { flower } from './forbs'
import { stride, radius } from './horizon'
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
fn vertex(@builtin(vertex_index) index:u32,@builtin(instance_index) instance:u32)->Cutting {
  let record=woodCells[instance/${stride}u].span;
  let id=instance%${stride}u;
  if(id>=u32(record.y)){return absent();}
  let specimen=stems[u32(record.x)+id].placement;
  let p=specimen.xy+record.zw;
  let local=p-u.eye.xz;
  let data=field(p);
  let r=vec3f(local.x,data.x-u.eye.y,local.y);
  let distance=length(r);
  let h=specimen.z;
  if(distance>${radius}.){return absent();}
  let limit=min(46.,12.+2.24*h);
  let blend=1.-smoothstep(limit*.64,limit,distance)+smoothstep(1600.,${radius}.,distance);
  if(blend>=1.){return absent();}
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
  return Cutting(clip(rel),uv,vec4f(color,.34+blend*1.1),r);
}
` +
  cutout.replace(
    'if(rgba.w<in.coloring.w)',
    'if(rgba.w<.34||(in.coloring.w-.34)/1.1>=threshold(in.position.xy))',
  )

function roots(b: Band) {
  return wgsl`
@vertex
fn vertex(@builtin(vertex_index) index:u32,@builtin(instance_index) inst:u32)->Cutting {
  let grid=vec2f(f32(inst%16u),f32((inst/16u)%16u))+clusters[inst/256u].origin.xy;
  let rand=vec2f(far_white(grid,419u),far_white(grid,1897u));
  let p=(grid+rand)*${b.step};
  let xz=p-u.eye.xz;
  let d2=dot(xz,xz);
  if(d2>${b.to * b.to}){return absent();}
  let data=field(p);
  let root=vec3f(xz.x,data.x-u.eye.y,xz.y);
  let dist=length(root);
  if(dist<${b.from}.){return absent();}
  let base=clip(root+vec3f(0,.33,0));
  if(base.w< -1.25||abs(base.x)>base.w+2.8||abs(base.y)>base.w+3.5){return absent();}
  let far=1.-smoothstep(${b.to * 0.73},f32(${b.to}),dist);
  let near=${b.from === 0 ? '1.' : `smoothstep(${b.from}.,${b.from * 1.3},dist)`};
  if(far*near<=.0){return absent();}
  let variation=fract(rand.y*13.732+rand.x*3.75);
  let vigor=noise(p*1.47+14.);
  let dry=saturate(.26+.33*data.z+.65*(vigor-.5)+.38*(variation-.5)+.27*(noise(p*.76)-.5));
  let gust=breeze(p);
  let lit=clamp(.48+.66*noise(p*vec2f(.355,.75)+13.7)+.15*gust,.34,1.2);
  let ambient=mix(vec3f(.39,.45,.53),vec3f(1.03,.98,.92),data.y);
  let reach=smoothstep(.12,.55,length(xz))+(1.-smoothstep(.12,.55,length(xz)))*smoothstep(.83,1.52,abs(root.y));
  let scale=(.76+.48*rand.x)*(.79+vigor*.42)*near*far*reach;
  let e=f32(index%2u);
  let f=f32(index/2u)/${b.vertices / 2 - 1}.;
  let sway=vec2f(.16*gust+.035*sin(p.x*13.+u.eye.w*3.1)*u.facing.z,.063*gust);
  `
}
export function grass(b: Band) {
  if (b.id === 'forbs') return sprite + roots(b) + flower
  if (b.id === 'ears')
    return (
      sprite +
      roots(b) +
      wgsl`
  // One ribbon from root through glumes. Extra longitudinal knots form
  // the narrow neck, swollen ear and taper. No detached alpha-tested stem.
  let size=fract(rand.y*116.1);
  let soil=noise(p*vec2f(.83,1.38)+9.);
  let height=u.heights.y*scale*(.32+.48*size+.31*soil)*(.79+.22*data.y);
  let phase=variation*6.283;
  let dir=vec2f(cos(phase),sin(phase));
  let bend=dir*(.11+rand.x*.44);
  let t=select(f*1.6,.8+(f-.5)*.4,f>.5);
  let knot=max(0.,(t-.8)*5.);
  let ripe=smoothstep(.22,.67,dry+soil*.27);
  let shape=smoothstep(0.,.25,knot)*(1.-smoothstep(.59,1.03,knot));
  let head=.003+.009*shape*rand.y;
  let width=select(clamp(dist*.00058,.00155,.007),head,knot>.05)*(1.-smoothstep(.92,1.05,knot));
  let delta=height*t*(bend*(.23+.42*t)+sway*(.23+.75*t))+u.facing.xy*width*(e-.5);
  let rel=root+vec3f(delta.x,height*t*(1.-.104*t*t*rand.y)-.021,delta.y);
  let straw=mix(vec3f(.39,.436,.15),vec3f(.78,.57,.265),ripe);
  let spike=mix(vec3f(.65,.61,.29),vec3f(1.,.811,.524),ripe);
  let hue=mix(straw,spike,smoothstep(.0,.28,knot));
  let color=ambient*hue*(.45+.61*lit)*(.28+.65*t)*(.42+.67*fract(rand.x*131.));
  return Cutting(project(rel),vec2f(e,knot),vec4f(color,1.),rel);
}
@fragment
fn fragment(in:Cutting)->Out {
  let x=in.uv.x-.5;
  let awns=sin((in.uv.y*13.-abs(x)*1.47+x*.65+.31*sin(in.uv.y*17.))*6.28);
  let hairs=hash2(floor(in.uv*vec2f(25.,156.)));
  let grain=smoothstep(.0,.12,in.uv.y);
  if(abs(x)>.413+awns*.084+(1.-grain)*.21){discard;}
  let furrow=1.+(.21*awns-.35*abs(x)+.24*(hairs-.5))*grain;
  return Out(vec4f(in.coloring.xyz*transmitted(in.rel)*furrow,1.));
}
`
    )
  if (b.id === 'blades')
    return (
      sprite +
      roots(b) +
      wgsl`
  let curl=fract(rand.x*182.64);
  let crease=noise(p*3.21);
  let h=scale*u.heights.x*(.29+.53*rand.y)*(.64+.61*crease);
  let dir=vec2f(cos(variation*6.283),sin(variation*6.283));
  let curve=dir*(.15+.98*curl);
  let lateral=curve*(.12+.69*f)+sway*f;
  let width=${b.width}*(1.-.963*f*f)*(.26+1.26*fract(rand.x*136.));
  let delta=lateral*h*f+vec2f(dir.y,-dir.x)*(e-.5)*width;
  let rel=root+vec3f(delta.x,h*f*(1.-.51*curl*f*f)-.023,delta.y);
  let bronze=smoothstep(.33,.88,dry+.35*(rand.y-.5));
  let tone=mix(vec3f(.32,.395,.179),vec3f(.88,.71,.446),bronze);
  let catchLight=.53+.62*abs(dir.x)+.25*(e-.5);
  let color=tone*ambient*lit*catchLight*(.23+.74*f*f)*(.57+.77*fract(rand.y*103.51));
  return Cutting(project(rel),vec2f(e,f),vec4f(color,1.),rel);
}
@fragment
fn fragment(in:Cutting)->Out {
  let edge=abs(in.uv.x*2.-1.);
  let streak=.91+.14*edge+.15*exp(-edge*24.)+.072*sin(39.*in.uv.x);
  let gold=vec3f(1.,.81,.49)*smoothstep(.957,1.,edge)*.064*in.uv.y;
  return Out(vec4f(in.coloring.xyz*transmitted(in.rel)*streak+gold,1.));
}
`
    )
  const aggregate =
    b.from > 0
      ? wgsl`
// Broad tiles at grazing incidence expose the sides of the stems. Looking
// down into the same cover exposes their sunlit tops and the scanned sward.
fn aggregate(color:vec3f,rel:vec3f)->vec3f {
  let xz=u.eye.xz+rel.xz;
  let d=length(rel);
  let top=smoothstep(.045,.38,-rel.y/max(.01,d))*smoothstep(4.,19.,-rel.y);
  let m=field(xz);
  let slope=field(xz+vec2f(1.,0.)).x-field(xz-vec2f(1.,0.)).x;
  let sun=mix(vec3f(.51,.57,.61),vec3f(1.04,1.,.97),m.y);
  let corn=swardNoise(xz);
  let hue=mix(vec3f(.335,.374,.186),vec3f(.763,.597,.331),saturate(.13+.61*m.z+.41*(corn-.5)));
  let lod=clamp(log2(max(.05,d)*.022),0.,6.);
  let scan=textureSampleLevel(aerialScan,tiled,xz/54.,lod).rgb;
  let blades=textureSampleLevel(ground,tiled,xz/8.,lod+.7).rgb;
  let surface=dot(scan,vec3f(.29,.56,.15))-.34;
  let tips=dot(blades,vec3f(.3,.52,.18))-.44;
  let relief=(noise(xz*5.64)-.5)*.29+.81*surface+.65*tips;
  let light=clamp(.83+.43*slope,.43,1.27);
  let tone=hue*sun*(.925+relief+.22*(corn-.5)+.086*breeze(xz)+.18*(noise(xz*.089)-.5))*light;
  let reflected=color*vec3f(1.128,1.084,1.023);
  let sampleWeight=1.-(1.-.754*top)*(1.-.84*smoothstep(46.,375.,d));
  return mix(reflected,tone,clamp(sampleWeight+.02,0.,.95));
}
`
      : ''
  return (
    sprite +
    aggregate +
    roots(b) +
    wgsl`
  let colony=noise(p*.28+vec2f(18,6))+.2*(vigor-.5);
  let draw=fract(rand.x*22.34+rand.y);
  let sub=draw<.035+data.w*.34;
  let sunny=noise(p*.66+vec2f(140,361));
  var kind=floor(variation*4.)+select(.0,4.,dry>.54);
  if(colony>.65&&draw<.66){kind=8.+floor(variation*2.);}
  if((colony>.72&&draw<.22)||(data.z<.24&&draw<.14)){kind=10.+floor(variation*2.);}
  if((colony>.78&&draw<.067)||(sunny>.84&&draw<.09)){kind=12.+floor(variation*2.);}
  if(sub){kind=select(15.,14.,data.w>.17&&variation<.21+.51*smoothstep(.32,.81,noise(p*.64)));}
  let fern=kind==14.;
  let shrub=kind>=12.&&kind<14.;
  let h=${b.id === 'tufts' ? 'u.heights.w' : b.height}*scale*smoothstep(.22,.75,dist)*select(select(select(1.,1.37,kind==10.||kind==11.),1.86,shrub),1.12+.52*variation,fern);
  let w=${b.width}*(.83+rand.y*.38)*select(select(1.,1.42,fern),1.20,shrub);
  let turn=(rand.y-.5)*2.19;
  let axis=vec2f(cos(turn*2.86),sin(turn*2.86));
  let overhead=smoothstep(.084,.72,-root.y/dist);
  let delta=axis*w*(e-.5)+vec2f(-axis.y,axis.x)*w*(f-.44)*overhead*near*far+h*(sway*f*f+vec2f(.27*(variation-.5)*f,.14*f*(rand.y-.5)));
  let rise=(field(p+delta).x-data.x)*overhead;
  let rel=root+vec3f(delta.x,f*h-.036+rise,delta.y);
  let uv=cell(kind,vec2f(select(e,1.-e,rand.x<.5),1.-f));
  let warm=mix(vec3f(.77,.84,.79),vec3f(1.09,1.01,.93),dry);
  let baseTint=warm*ambient*select(lit,.67+.51*lit,fern)*(.74+.55*fract(variation*11.))*(.76+.44*f);
  let exposure=mix(baseTint,mix(vec3f(.92,.99,.93),vec3f(1.09,1.05,1.),data.z)*(.69+.43*data.y),smoothstep(38.,213.,dist));
  return Cutting(project(rel),uv,vec4f(exposure,.365-.153*smoothstep(5.,28.,dist)+.12*smoothstep(68.,270.,dist)),rel);
}
` +
    cutout.replace(
      'aerial(color,',
      b.from > 0 ? 'aerial(aggregate(color,in.rel),' : 'aerial(color*transmitted(in.rel),',
    )
  )
}
