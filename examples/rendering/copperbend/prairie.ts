import { scatter, season } from './sward'
import { grid } from './basin'
import { sectionVertex } from './sections'
import { specimen } from './botany'
import { wgsl } from '@everlight/rendering'
import { tipFraction } from '../meadow/ribbons'
import { light, mapping } from './light'
import { illumination } from './sun'
import {
  populations,
  groupSide,
  perCell,
  pointLimit,
  flowerParts,
  nodesPerFlower,
  type Stand,
} from './understory'

const habitat = wgsl`
struct Herb{
 @builtin(position) position:vec4f,
 @location(0) colour:vec3f,
 @location(1) st:vec2f,
 @location(2) point:vec3f,
 @location(3) data:vec3f,
}
fn dormant()->Herb{return Herb(vec4f(0.,0.,-1.,1.),vec3f(0.),vec2f(0.),vec3f(0.),vec3f(0.));}
fn sow(v:vec4u,uv:vec2f)->vec3f{
 let ij=vec2f(vec2u(v.x&1023u,(v.x>>10u)&1023u));
 let xz=mix(worldCoord(ij),worldCoord(ij+1.),uv);
 let h=vec4f(vec4u(v.y&65535u,v.y>>16u,v.z&65535u,v.z>>16u))*.0625-32.;
 let a=h.x+dot(uv,h.yz-h.xx);
 let b=h.w+dot(1.-uv,h.zy-h.ww);
 return vec3f(xz.x,select(b,a,uv.x+uv.y<=1.),xz.y);
}
`
const blades = wgsl`
 let local=f32(stemId%${populations.blades.per}u);
 let t=f32((id/2u)%${populations.blades.knots}u)/${populations.blades.knots - 1}.;
 let edge=f32(id%2u)-.5;
 let heading=local*2.399963+.49*random.x+v.y*6.283;
 let direction=vec2f(cos(heading),sin(heading));
 let side=vec2f(-direction.y,direction.x);
 let spread=direction*(.014+.079*random.y)*(1.+.24*shade);
 let start=sow(root,clamp(uv+spread/${grid.pitch},vec2f(0.),vec2f(.9999)));
 let dry=random.w<.058+.319*(1.-green)*(1.-wet);
 let tile=select(floor(random.z*4.99),5.+floor(random.z*2.99),dry);
 let curl=(.14+.91*random.y)*(1.-.44*wet)+select(0.,.124,dry);
 let lengthM=height*(.45+.85*random.z)*(.91+.12*random.x);
 let taper=1.-${1 - tipFraction}*t*t;
 let twist=(random.w-.5)*(.46+2.62*t)*t;
 let width=(.0046+.0107*random.x+.006*wet)*(1.+.33*shade)*taper;
 let across=side*cos(twist)+direction*sin(twist);
 let offset=direction*lengthM*curl*(.12*t+.59*t*t)+gust*(t*t)*lengthM+across*edge*width;
 let y=lengthM*t*(1.-.49*curl*t*t)-.018;
 let p=start+vec3f(offset.x,y,offset.y);
 let headingN=direction*cos(twist)-side*sin(twist);
 let n=normalize(vec3f(headingN.x,.08+.94*curl*t,headingN.y));
 let incidence=dot(n,sunlight());
 let back=clamp(dot(normalize(p-u.eye.xyz),sunlight()),0.,1.);
 let gleam=pow(back,4.)*(1.-abs(incidence));
 let lit=.66+.47*abs(incidence)+.17*random.y+.13*edge;
 let normalDye=mix(dye,vec3f(.83,.708,.39),.19*t*t*(1.-wet));
 let old=mix(vec3f(.451,.316,.168),vec3f(.883,.774,.52),random.x);
 let hue=mix(select(normalDye,old,dry),vec3f(.6,.579,.365),.097);
 let c=hue*lit*(.36+.89*sqrt(t))+.139*day*gleam*t*vec3f(1.,.855,.431);
 return Herb(project(p-u.eye.xyz),c,vec2f(edge+.5,t),p,vec3f(day,t,tile));
`
const bladeSkin = wgsl`
 let uv=in.st;
 let tile=round(in.data.z);
 let size=fwidth(uv)*vec2f(12.,192.);
 let level=log2(max(1.,max(size.x,size.y)))-.55;
 let scan=organ(uv,vec2f(12.*tile,0.),vec2f(12.,192.),level);
 let ridge=1.-smoothstep(.009,.052+.4*fwidth(uv.x),abs(uv.x-.5));
 let rim=smoothstep(.418,.494,abs(uv.x-.5));
 let luma=clamp(scan.r/select(.436,.603,tile>4.5),.57,1.47);
 let tissue=luma*(.91+.57*(scan.g-.5)+.31*(scan.b-.5))+.17*ridge+.18*rim;
 let sheen=clamp(.84-abs(uv.x-.29)*1.83,.0,1.)*max(0.,scan.b-.37);
 let detail=in.colour*tissue+vec3f(.328,.324,.287)*sheen*uv.y;
 let c=mix(in.colour,detail,u.optics.z*(1.-smoothstep(4.,11.,length(in.point-u.eye.xyz))));
`
const inflorescence = wgsl`
 // Flexible culms and inflorescences share an attachment, even in a gust.
 let part=id%${nodesPerFlower}u;
 let hue=clamp(.46*plant.y+.54*flowers+.17*(v.z-.5),0.,1.);
 let plume=flowers+grain.r*.48<.76 || v.x<.35 || wet>.64;
 let daisy=!plume && hue>.57;
 let petals=select(mix(vec3f(.333,.173,.531),vec3f(.657,.536,.814),v.z),
                   mix(vec3f(.957,.483,.099),vec3f(.965,.942,.832),step(.712,hue)),daisy);
 let flower=select(petals,vec3f(.759,.226,.112),hue<.478&&plant.x>.51);
 let lengthM=height*(.83+.49*v.w);
 var c=mix(dye,vec3f(.342,.394,.104),.39);
 let side=vec2f(cos(azimuth),sin(azimuth));
 var y=0.;
 var offset=vec2f(0.);
 var st=vec2f(0.);
 var shape=0.;
 let wind=lengthM*(side*(.07+.13*v.z)+gust*.94);
 let neck=select(1.,.934,plume);
 if(part<${flowerParts.stem * 2}u){
   y=f32(part/2u)*neck/${flowerParts.stem - 1}.;
   offset=(f32(part%2u)-.5)*u.look.xy*(.0052-.0028*y);
 }else{
   let k=(part-${flowerParts.stem * 2}u)/4u;
   let a=f32((part/2u)%2u);
   let b=f32(part%2u)-.5;
   let theta=azimuth+f32(k)*2.39996;
   let axis=vec2f(sin(theta),cos(theta));
   let wing=vec2f(-axis.y,axis.x);
   st=vec2f(b+.5,a);
   if(k<${flowerParts.leaves}u){
     let rank=f32(k);
     let length=(.268-.026*rank)*lengthM;
     y=.151+.109*rank+a*length*(.65+.22*sin(theta))/max(.001,lengthM);
     offset=(axis*a+wing*b*select(.484,.19,plume))*length;
     shape=1.+floor(fract(.876*rank+v.w)*7.999);
     c=mix(dye,vec3f(.342,.457,.156),.32)*(.65+.37*a+.34*b);
   }else{
     let ring=f32(k-${flowerParts.leaves}u);
     let cap=ring>=${flowerParts.petals}.;
     let jitter=fract(sin(31.63*ring+v.z*183.)*491.8);
     if(plume){
       // Two intersecting sprays and a smaller offset satellite around the stem.
       if(ring>=3.){return dormant();}
       let tile=floor(v.y*2.999);
       let turn=azimuth+1.570796*ring;
       let reach=select(.162+.092*v.x,.123,ring>1.5);
       offset=vec2f(cos(turn),sin(turn))*b*lengthM*reach*.49;
       offset+=side*lengthM*a*select(.061,-.094,ring>1.5);
       y=select(.824,.749,ring>1.5)+a*reach;
       c=mix(vec3f(.53,.348,.139),vec3f(.91,.723,.412),.19+.72*v.z)*(.693+.34*a);
       shape=13.+tile;
     }else if(daisy){
       let angle=ring*(6.2831853/${flowerParts.petals}.)+azimuth;
       let ray=vec2f(cos(angle),sin(angle));
       let radius=(.032+.023*v.x)*(.86+.22*jitter);
       let tilt=.37*side+gust;
       if(cap){
         let top=ring-${flowerParts.petals}.;
         offset=vec2f(b,a-.5)*radius*(.674-.109*top);
         y=1.+(dot(tilt,offset)+radius*(.047+.056*top))/max(.001,lengthM);
         shape=12.;
         c=vec3f(.879,.49,.061)*(.83+.18*top);
       }else{
         offset=(ray*(.13+.87*a)+vec2f(-ray.y,ray.x)*b*.43)*radius;
         y=1.+(dot(tilt,offset)+radius*(.27*jitter+.119*sin(angle)-.11)*a)/max(.001,lengthM);
         c=flower*(.73+.204*a+.117*jitter);
         shape=10.;
       }
     }else{
       // Paired florets along an upright raceme, narrowing at the tip.
       let rank=ring/${flowerParts.petals}.;
       let span=(.046+.014*v.y)*(1.-.57*rank);
       y=.702+.29*rank+.027*a;
       offset=(axis*a+wing*b*.812)*span;
       c=flower*(.61+.41*a+.133*rank+.13*jitter);
       shape=11.;
     }
   }
 }
 // Match the three piecewise linear segments drawn by the stem.
 let t=y*${flowerParts.stem - 1}./neck;
 let flex=(t*t+fract(t)*(1.-fract(t)))*neck*neck/${(flowerParts.stem - 1) ** 2}.;
 let shift=offset+wind*flex;
 let p=base+vec3f(shift.x,y*lengthM-.025,shift.y);
 return Herb(project(p-u.eye.xyz),c*(.62+.489*y),st,p,vec3f(day,y,shape));
`

const flowerSkin = wgsl`
 let shape=round(in.data.z);
 let uv=in.st;
 let x=uv.x*2.-1.;
 let y=uv.y;
 let delta=fwidth(uv)*vec2f(32.,64.);
 let mip=log2(max(1.,max(delta.x,delta.y)))-.35;
 var c=in.colour;
 if(shape>=13.){
   let head=organ(vec2f(uv.x,1.-y),vec2f(96.+32.*(shape-13.),128.),vec2f(32.,64.),mip);
   if(head.a<.283){discard;}
   let forward=pow(max(0.,dot(normalize(in.point-u.eye.xyz),sunlight())),3.);
   c*=.43+.62*head.r+(.065+.29*forward)*head.g;
 }else if(shape==12.){
   let radius=length(vec2f(x,2.*y-1.));
   if(radius>1.){discard;}
   let pollen=sin(x*32.+sin(16.*y))*sin(57.*y);
   c*=1.03-.43*radius*radius+.173*pollen;
 }else if(shape>=10.){
   let curled=.087*x*x;
   let lobe=1.-.076*exp(-31.*x*x);
   let width=pow(max(.0,sin((.038+.937*y)*3.141593)),.563)*(.52+.692*y);
   if(abs(x)>width||y>lobe){discard;}
   let veins=.042*sin(x*18.-y*1.5)+.024*cos(x*43.+y);
   let margin=.14*smoothstep(.5,1.,abs(x));
   c*=(.786+.23*y+veins+margin+curled);
   c+=vec3f(.11,.037,.0)*(1.-smoothstep(.0,.52,y));
 }else if(shape>.5){
   let blade=leafScan(uv,shape-1.,mip);
   if(blade.a<.31 && !(abs(x)<.046&&y<.22)){discard;}
   let light=clamp(.33+1.99*blade.r+.387*(blade.g-.5),.36,1.59);
   c*=mix(1.,light,u.optics.z);
 }
`

function stand(key: 'tufts' | 'drifts') {
  const coarse = key === 'drifts'
  return wgsl`
 let h=f32((id/2u)%${populations[key].knots}u)/${populations[key].knots - 1}.;
 let vside=f32(id%2u);
 let kind=${coarse ? '6.+floor(v.z*2.)' : 'select(select(floor(v.z*1.61),4.+floor(v.z*1.2),random.w<.139*shade+.17*smoothstep(.62,.95,plant.y)),2.+floor(v.z*1.75),wet>.47)'};
 let direction=vec2f(sin(azimuth),cos(azimuth));
 let span=(vside-.5)*height*${coarse ? '(.953+.44*random.x)' : '(.932+.361*random.y)*(.473+.606*h)'};
 let tilt=gust*h*h*height+direction*.079*h;
 let basis=normalize(direction+u.look.xy*(1.71*dot(u.look.xy,direction)));
 let bedPlane=sow(root,uv+basis*span/${grid.pitch});
 let p=vec3f(base.x,${coarse ? 'bedPlane.y' : 'mix(bedPlane.y,base.y,h)'},base.z)+vec3f(basis.x*span+tilt.x,h*height-.038,basis.y*span+tilt.y);
 let st=(vec2f(kind%4.,floor(kind/4.))+vec2f(vside,1.-h))/vec2f(4.,2.);
 return Herb(project(p-u.eye.xyz),dye,st,p,vec3f(day,h,vside));
`
}

// One deterministic member of each 4x4 drift group owns the point
// continuation. This partition is identical before and after a camera cut.
const nominate = wgsl`
fn leader(cell:u32,group:u32)->u32{
 let h=far_mix(cell^(group*374761393u)^u32(u.growth.w));
 let dx=(group%2u)*${groupSide}u+(h&${groupSide - 1}u);
 let dz=(group/2u)*${groupSide}u+((h>>8u)&${groupSide - 1}u);
 return dx+${populations.drifts.side}u*dz;
}
`
const plumeRoot = wgsl`
 let block=id/4u;
 let cellId=block/${perCell}u;
 let ij=patchOrigin+vec2u(cellId%${grid.tile}u,cellId/${grid.tile}u);
 let extentXZ=worldCoord(vec2f(ij)+1.)-worldCoord(vec2f(ij));
 let horizontal=worldCoord(vec2f(ij))+.5*extentXZ-u.eye.xz;
 if(max(extentXZ.x,extentXZ.y)>16. || (length(horizontal)-12.)*u.optics.x>=${pointLimit}){return dormant();}
 let cell=ij.x|(ij.y<<10u);
 let bed=leader(cell,block%${perCell}u);
 let stemId=bed;
 let a=vec2i(ij);
 let h00=vec4u(round(textureLoad(basinMap,a,0)*255.));
 let h10=vec4u(round(textureLoad(basinMap,a+vec2i(1,0),0)*255.));
 let h01=vec4u(round(textureLoad(basinMap,a+vec2i(0,1),0)*255.));
 let h11=vec4u(round(textureLoad(basinMap,a+vec2i(1,1),0)*255.));
 let habitatValues=(decodeHabitat(h00.zw)+decodeHabitat(h10.zw)+decodeHabitat(h01.zw)+decodeHabitat(h11.zw))*.25;
 let mean=vec2u(round(habitatValues.xy*63.));
 let growth=vec2u(round(habitatValues.zw*15.));
 let root=vec4u(cell|(mean.x<<20u)|(mean.y<<26u),
   (h00.x<<8u)|h00.y|(h10.x<<24u)|(h10.y<<16u),
   (h01.x<<8u)|h01.y|(h11.x<<24u)|(h11.y<<16u),(growth.x<<24u)|(growth.y<<28u));
`
export function prairie(layer: Stand | 'plumes') {
  const points = layer === 'plumes'
  const key = points ? 'drifts' : layer
  const drift = key === 'drifts'
  const { side, per, knots, reach } = populations[key]
  const cards = key === 'tufts' || key === 'drifts'
  const divisor = key === 'flowers' ? nodesPerFlower : 2 * knots
  const vertex = sectionVertex(layer, side * side * per * divisor)
  return (
    light +
    mapping +
    illumination +
    scatter +
    season +
    habitat +
    (cards ? '' : specimen) +
    (drift ? nominate : '') +
    wgsl`
@vertex fn vertex(${vertex.input},@location(0) ${points ? 'patchOrigin:vec2u' : 'root:vec4u'})->Herb {
 ${vertex.index}
 ${
   points
     ? plumeRoot
     : wgsl`
 let stemId=id/${divisor}u;
 let bed=stemId/${per}u;
 let cell=root.x&1048575u;
 ${
   drift
     ? wgsl`
 let group=(bed%${side}u)/${groupSide}u+2u*(bed/${side * groupSide}u);
 if(u.optics.y>.5&&bed==leader(cell,group)){return dormant();}
 `
     : ''
 }
 `
 }
 let seed=(cell*2246822519u)^(bed*3266489917u)^u32(u.growth.w);
 let v=scatter(seed);
 let random=scatter(stemId*1597334677u+seed);
 let uv=(vec2f(f32(bed%${side}u),f32(bed/${side}u))+.037+.926*v.xy)/${side}.;
 let base=sow(root,uv);
 let d=length(base-u.eye.xyz);
 let spanM=d/u.growth.y;
 if(base.y<.17 || base.y>735. || ${points ? 'd*u.optics.x>=' + pointLimit : 'spanM>' + reach + '.'}){return dormant();}
 let cover=f32(root.x>>26u)/63.;
 let day=f32((root.x>>20u)&63u)/63.;
 let cool=${drift ? 'textureSampleLevel(weather,tiled,base.xz*.0041+vec2f(.36,.7),0.).r' : 'f32((root.w>>16u)&15u)/15.'};
 let flowers=f32((root.w>>20u)&15u)/15.;
 let grain=textureSampleLevel(weather,tiled,base.xz*.021,0.);
 let plant=textureSampleLevel(weather,tiled,base.xz*.0023,0.);
 let wet=f32((root.w>>24u)&15u)/15.;
 let occupied=f32(root.w>>28u)/15.;
 let shade=cover;
 let stems=vec4f(vec4u(root.w,root.w>>4u,root.w>>8u,root.w>>12u)&vec4u(15u))/15.;
 let nearA=select(1.,length(uv-stems.xy),(root.w&255u)>0u);
 let nearB=select(1.,length(uv-stems.zw),(root.w&65280u)>0u);
 let collar=smoothstep(.049,.11,min(nearA,nearB));
 // The cover field already accounts for shade and slope. Use local
 // fertility to vary plant form without thinning the understory twice.
 let fertility=clamp(.686+.436*plant.x+.39*grain.x+.28*wet-.185*smoothstep(318.,710.,base.y),.27,1.);
 let vigour=occupied*collar;
 let green=season(cool,plant.x,grain.x,wet,shade,v.y);
 let dye=colourOfGrass(green,wet,shade,v.z)*(.779+.42*random.y+.23*grain.y);
 let azimuth=random.x*6.283;
 let ripple=sin(dot(base.xz,vec2f(.75,.49))-.96*u.eye.w);
 let gust=windAt(base.y,shade)*vec2f(.059+.088*ripple+.053*sin(u.eye.w*2.72+base.x*.71+v.y),.041*ripple);
 let fade=${points ? `1.-smoothstep(.48,${pointLimit},d*u.optics.x)` : `1.-smoothstep(${reach * 0.72},${reach}.,spanM)`};
 let strength=${key === 'flowers' ? '.264+.588*smoothstep(.35,.81,.52*flowers+.33*plant.y+.48*grain.r-.145*wet)' : key === 'drifts' ? 'smoothstep(14.,29.,spanM)' : '1.'};
 let keep=vigour*strength*${key === 'flowers' ? 'fertility*' : ''}fade;
 if(keep<=.001||v.w>keep){return dormant();}
 let height=(.284+.377*v.z+.198*grain.x+.572*wet)*(.713+.339*fertility-.208*shade)*smoothstep(0.,.147,keep-v.w)*${key === 'drifts' ? '1.21' : key === 'flowers' ? '1.34' : key === 'tufts' ? '(.735+.392*smoothstep(4.,16.,spanM))' : '1.'};
 ${key === 'blades' ? blades : key === 'flowers' ? inflorescence : stand(key)}
}
@fragment fn fragment(in:Herb)->Out{
 ${
   cards
     ? `
 let stem=${drift ? 'textureSampleLevel(grasses,tiled,in.st,clamp(log2(max(1.,length(in.point-u.eye.xyz)*u.optics.x*46.)),0.,3.65))' : 'textureSampleLevel(grasses,tiled,in.st,clamp(log2(max(1.,length(in.point-u.eye.xyz)*u.optics.x*79.)),0.,2.55))'};
 ${
   drift
     ? wgsl`
 let axis=(in.data.z-.5)*2.;
 let radius=axis*axis+(.35-in.data.y)*(.35-in.data.y)*1.57;
 if(stem.a<.154+.293*radius||radius>1.12){discard;}
 `
     : 'let axis=(in.data.z-.5)*2.; if(stem.a<.275+.139*axis*axis){discard;}'
 }
 var c=mix(in.colour*(.48+.98*stem.r),vec3f(.973,.838,.503),stem.g*.94);
 c=mix(c,vec3f(.894,.46,.18),stem.b*.74);
 c*=${drift ? '.83+.392*in.data.y' : '.594+.69*in.data.y'};
 `
     : key === 'blades'
       ? bladeSkin
       : flowerSkin
 }
 let direct=in.data.x*visibility(in.point+vec3f(0.,.06,0.),1.);
 let lum=vec3f(.413,.502,.637)+direct*vec3f(.718,.591,.343)*(.79+.27*in.data.y);
 return Out(vec4f(air(c*lum,in.point-u.eye.xyz),1.));
}
`
  )
}
