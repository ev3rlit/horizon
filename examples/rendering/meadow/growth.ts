import { filaments } from './filaments'
import { clumpBlend, tillers } from './tillers'
import { bladeMaterial } from './tissue'
import { flower } from './forbs'
import { mulch } from './mulch'
import { lamina, shootOutline } from './lamina'
import { wgsl } from '@everlight/rendering'
import {
  batch,
  area,
  bladeJoin,
  earJoin,
  taperShader,
  tipFraction,
  type RibbonBand as Band,
} from './ribbons'

const cutting = (pair = false) => wgsl`
struct Cutting {
  @builtin(position) position:vec4f,
  @location(0) uv:vec2f,
  @location(1) coloring:vec4f,
  @location(2) rel:vec3f,
  ${pair ? '@location(3) flatness:f32,' : ''}
}
fn absent()->Cutting {return Cutting(vec4f(-2,-2,-2,1),vec2f(0),vec4f(0),vec3f(0)${pair ? ',0.' : ''});}
fn cell(index:f32,uv:vec2f)->vec2f {
  return (vec2f(index%4.,floor(index*.25))+clamp(uv,vec2f(.005),vec2f(.995)))*.25;
}
`
const sprite = cutting()
const cutout = (pair: boolean) => wgsl`
@fragment
fn fragment(in:Cutting)->Out {
  let rgba=textureSample(foliage,linearAtlas,in.uv);
  if(rgba.w<in.coloring.w${pair ? '||in.flatness<=threshold(in.position.xy)' : ''}){discard;}
  let color=rgba.xyz*(in.coloring.xyz/max(.05,rgba.w));
  return Out(vec4f(aerial(color,in.rel),surfaceId()));
}
`
function roots(b: Band, loose = false) {
  return wgsl`
@vertex
fn vertex(@builtin(vertex_index) raw:u32,@builtin(instance_index) cellId:u32)->Cutting {
  let inst=cellId;
  let index=raw;
  let grid=${loose ? 'clusters[inst].origin.xy' : `vec2f(f32(inst%${batch}u),f32((inst/${batch}u)%${batch}u))+clusters[inst/${area}u].origin.xy`};
  let rand=${b.id === 'forbs' ? 'clusters[inst].origin.zw' : 'vec2f(far_white(grid,419u),far_white(grid,1897u))'};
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
  // A root never changes stature when the observer approaches. Fade the
  // projected width at each representation boundary, not its centre line.
  let reach=near*far;
  let scale=(.76+.48*rand.x)*(.79+vigor*.42);
  let e=f32(index%2u);
  let f=f32(index/2u)/${b.vertices / 2 - 1}.;
  let gustAxis=vec2f(gust,crossWind(p,gust));
  let flutter=.035*sin(p.x*13.+u.eye.w*(2.2+1.52*rand.x))*u.facing.z;
  let sway=.16*gustAxis+vec2f(flutter,.31*flutter);
  `
}
export function grass(b: Band, shadow = false, loose = false) {
  if (b.id === 'filaments') return filaments(b)
  if (b.id === 'mulch') return sprite + lamina + roots(b) + mulch
  if (b.id === 'forbs') return sprite + lamina + shootOutline + roots(b, true) + flower
  if (b.id === 'ears' || b.id === 'spikes')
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
  ${
    b.id === 'spikes'
      ? wgsl`
  let t=select(select(0.,.8,f>.2),select(.88,1.,f>.87),f>.5);
  `
      : b.until
        ? wgsl`
  let original=select(f*1.6,.8+(f-.5)*.4,f>.5);
  let chord=select(select(0.,.8,f>.25),select(.88,1.,f>.85),f>.65);
  let t=mix(original,chord,smoothstep(${earJoin - 9}.,${earJoin - 2}.,dist));
  `
        : 'let t=select(f*1.6,.8+(f-.5)*.4,f>.5);'
  }
  let knot=max(0.,(t-.8)*5.);
  let ripe=smoothstep(.22,.67,dry+soil*.27);
  let shape=smoothstep(0.,.25,knot)*(1.-smoothstep(.59,1.03,knot));
  let head=.003+.009*shape*rand.y;
  let width=select(clamp(dist*.00058,.00155,.007),head,knot>.05)*(1.-smoothstep(.92,1.05,knot));
  let delta=height*t*(bend*(.23+.42*t)+sway*(.23+.75*t))+u.facing.xy*width*reach*(e-.5);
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
  return Out(vec4f(in.coloring.xyz*transmitted(in.rel)*furrow,surfaceId()));
}
`
    )
  if (b.id === 'blades' || b.id === 'detail')
    return (
      sprite +
      roots(b) +
      wgsl`
  let curl=fract(rand.x*182.64);
  let crease=noise(p*3.21);
  let h=scale*u.heights.x*(.29+.53*rand.y)*(.64+.61*crease);
  let dir=vec2f(cos(variation*6.283),sin(variation*6.283));
  let curve=dir*(.15+.98*curl);
  ${
    b.id === 'detail'
      ? wgsl`
  // Match the coarse piecewise-linear curve before the cell changes hands.
  let young=1.-smoothstep(.72,2.42,dist);
  let q=floor(f*3.)/3.;
  let next=q+1./3.;
  let k=fract(f*3.);
  let square=mix(mix(q*q,next*next,k),f*f,young);
  let cube=mix(mix(q*q*q,next*next*next,k),f*f*f,young);
  let twist=young*(rand.x-.5)*2.49*f+young*.077*sin(11.*f+rand.y*6.);
  let axis=vec2f(dir.y,-dir.x)*cos(twist)+dir*sin(twist);
  let taper=1.-.963*square;
  `
      : wgsl`
  let coarse=${b.until ? 'smoothstep(' + (bladeJoin - 7) + '.,' + (bladeJoin - 0.4) + ',dist)' : '0.'};
  let square=mix(f*f,f,coarse);
  let cube=mix(f*f*f,f,coarse);
  let taper=mix(1.-.963*f*f,${taperShader}*mix(${1 - tipFraction},${tipFraction},f),coarse);
  let axis=vec2f(dir.y,-dir.x);
  `
  }
  let width=${b.width}*taper*(.26+1.26*fract(rand.x*136.))*reach;
  let delta=(curve*(.12*f+.69*square)+sway*square)*h+axis*(e-.5)*width;
  let rel=root+vec3f(delta.x,h*(f-.51*curl*cube)-.015,delta.y);
  let bronze=smoothstep(.33,.88,dry+.35*(rand.y-.5));
  let tone=mix(vec3f(.32,.395,.179),vec3f(.88,.71,.446),bronze);
  let catchLight=.53+.62*abs(dir.x)+.25*(e-.5);
  let color=tone*ambient*lit*catchLight*(.23+.74*square)*(.57+.77*fract(rand.y*103.51));
  return Cutting(project(rel),vec2f(e,f),vec4f(color,${b.id === 'detail' ? 'select(floor(variation*5.),5.+floor(variation*3.),bronze>.57)' : '1.'}),rel);
}
${b.id === 'detail' && !shadow ? bladeMaterial : ''}
@fragment
fn fragment(in:Cutting)->Out {
  let edge=abs(in.uv.x*2.-1.);
  let rib=exp(-edge*24.);
  let striation=.91+.14*edge+.15*rib+.055*sin(39.*in.uv.x);
  let streak=${b.id === 'detail' ? 'mix(1.+.057*rib-.049*edge,striation,smoothstep(1.58,2.49,length(in.rel)))' : 'striation'};
  ${
    b.id === 'detail'
      ? wgsl`
  let tint=bladeSurface(in.uv,round(in.coloring.w),in.rel);
  `
      : 'let tint=vec3f(1.);'
  }

  let gold=vec3f(1.,.81,.49)*smoothstep(.957,1.,edge)*.064*in.uv.y;
  return Out(vec4f(in.coloring.xyz*transmitted(in.rel)*streak*tint+gold,surfaceId()));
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
  let m=field(xz);
  let slope=field(xz+vec2f(1.,0.)).x-field(xz-vec2f(1.,0.)).x;
  let fall=field(xz+vec2f(0.,1.)).x-field(xz-vec2f(0.,1.)).x;
  let incline=dot(vec2f(slope,fall)*.5,rel.xz);
  let top=smoothstep(.035,.42,(incline-rel.y)/max(.01,d));
  let sun=mix(vec3f(.51,.57,.61),vec3f(1.04,1.,.97),m.y);
  let corn=swardNoise(xz);
  let hue=mix(vec3f(.335,.374,.186),vec3f(.763,.597,.331),saturate(.1+.68*m.z+.53*(corn-.5)+.33*(noise(xz*.114)-.5)));
  let lod=clamp(log2(max(.05,d)*.022),0.,6.);
  let scan=textureSampleLevel(aerialScan,tiled,xz/54.,lod).rgb;
  let blades=textureSampleLevel(ground,tiled,xz/8.,lod+.7).rgb;
  let surface=dot(scan,vec3f(.29,.56,.15))-.34;
  let tips=dot(blades,vec3f(.3,.52,.18))-.44;
  let relief=(noise(xz*5.64)-.5)*.29+.81*surface+.65*tips;
  let light=clamp(.83+.43*slope,.43,1.27);
  let tone=hue*sun*(.925+relief+.29*(corn-.5)+.096*breeze(xz)+.23*(noise(xz*.089)-.5))*light;
  let reflected=color*vec3f(1.128,1.084,1.023);
  // On a rising hill the viewer sees the tops even at low eye height.
  // Keep the aggregate colour attached to the soil, never to the quad.
  let weight=1.-(1.-.57*top)*(1.-.43*smoothstep(8.,46.,d))*(1.-.74*smoothstep(56.,344.,d));
  let detail=(hash2(floor(xz*49.))-.5)*.061;
  return mix(reflected,tone+detail,clamp(weight+.04,0.,.95));
}
`
      : ''
  const tuft = b.id === 'tufts'
  const colony =
    (tuft ? cutting(true) + clumpBlend : sprite) +
    (loose && !shadow ? lamina : '') +
    aggregate +
    (loose && !shadow ? bladeMaterial : '') +
    roots(b, loose) +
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
  // Young woody shoots grow in patches in the sheltered understory.
  let thicket=smoothstep(.43,.71,noise(p*.39+vec2f(6.4,13.7)))*smoothstep(.07,.61,data.w);
  let sapling=thicket>.09&&draw<.14*thicket;
  if(sapling){kind=12.+floor(variation*2.);}
  let fern=kind==14.;
  let shrub=kind>=12.&&kind<14.;
  let h=${b.id === 'tufts' ? 'u.heights.w' : b.height}*scale*select(1.,.76+.59*rand.y+.37*variation,sapling)*select(select(select(1.,1.37,kind==10.||kind==11.),1.86,shrub),1.12+.52*variation,fern);
  let w=${b.width}*reach*(.83+rand.y*.38)*select(select(1.,1.42,fern),1.19+.73*thicket,shrub);
  let turn=(rand.y-.5)*2.19;
  let axis=vec2f(cos(turn*2.86),sin(turn*2.86));
  let overhead=${b.from === 0 ? '.14+.29*variation' : 'smoothstep(.084,.72,-root.y/dist)'};
`
  if (loose) return colony + tillers
  return (
    colony +
    wgsl`
  let delta=axis*w*(e-.5)+vec2f(-axis.y,axis.x)*w*(f-.44)*overhead+h*(sway*select(1.,.51,shrub)*f*f+vec2f((.27+.42*thicket)*(variation-.5)*f,(.14+.48*thicket)*f*(rand.y-.5)));
  let rise=(field(p+delta).x-data.x);
  let crownRipple=(noise((p+delta)*3.93)-.5)*.5;
  let rel=root+vec3f(delta.x,f*h*(1.+crownRipple)-.036+rise,delta.y);
  let uv=cell(kind,vec2f(select(e,1.-e,rand.x<.5),1.-f));
  let warm=mix(vec3f(.77,.84,.79),vec3f(1.09,1.01,.93),dry);
  let baseTint=warm*ambient*select(vec3f(1.),vec3f(.853,.786,.794)*(.64+.34*data.y+.34*variation),sapling)*select(lit,.67+.51*lit,fern)*(.74+.55*fract(variation*11.))*(.76+.44*f);
  let exposure=mix(baseTint,mix(vec3f(.92,.99,.93),vec3f(1.09,1.05,1.),data.z)*(.69+.43*data.y),smoothstep(38.,213.,dist));
  return Cutting(project(rel),uv,vec4f(exposure,.365-.153*smoothstep(5.,28.,dist)+.12*smoothstep(68.,270.,dist)),rel${tuft ? ',flatCover(kind,dist,root,h)' : ''});
}
` +
    cutout(tuft).replace(
      'aerial(color,',
      b.from > 0 ? 'aerial(aggregate(color,in.rel),' : 'aerial(color*transmitted(in.rel),',
    )
  )
}
