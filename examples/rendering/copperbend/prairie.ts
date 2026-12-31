import { scatter, season } from './sward'
import { grid } from './basin'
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
 let blade=stemId;
 let local=f32(blade%${populations.blades.per}u);
 let progress=f32((id/2u)%4u)/3.;
 let sign=f32(id%2u)-.5;
 let heading=local*2.399963+.61*random.x+v.y*6.283;
 let direction=vec2f(cos(heading),sin(heading));
 let side=vec2f(-direction.y,direction.x);
 let spread=direction*(.016+.079*random.y);
 let start=sow(root,clamp(uv+spread*.13793,vec2f(0.),vec2f(.9999)));
 let curl=(.19+.79*random.y)*(1.-.53*wet);
 let lengthM=height*(.54+.82*random.z)*(.89+.1*random.x);
 let taper=1.-${1 - tipFraction}*progress*progress;
 let twist=(.63*random.w-.32)*progress;
 let width=(.009+.022*random.x+.008*wet)*taper;
 let lateral=(side+direction*twist)*sign*width;
 let offset=direction*lengthM*curl*(.18*progress+.56*progress*progress)+gust*(progress*progress)*lengthM+lateral;
 let y=lengthM*progress*(1.-.51*curl*progress*progress);
 let p=start+vec3f(offset.x,y-.018,offset.y);
 let lit=.82+.24*dot(direction,sunlight().xz)+.18*random.y+.16*sign;
 let c=mix(dye,vec3f(.942,.819,.387),.29*progress*progress*(1.-wet))*lit;
 return Herb(project(p-u.eye.xyz),c*(.47+.718*progress),vec2f(0.),p,vec3f(day,progress,0.));
`
const inflorescence = wgsl`
 // A bent culm bears alternate leaves. Petals share its moving endpoint.
 let part=id%${nodesPerFlower}u;
 let hue=clamp(.46*plant.y+.54*flowers+.17*(v.z-.5),0.,1.);
 let plume=flowers+grain.r*.48<.76 || v.x<.35 || wet>.64;
 let daisy=!plume && hue>.57;
 let petals=select(mix(vec3f(.445,.208,.765),vec3f(.783,.607,.932),v.z),
                   mix(vec3f(1.02,.398,.028),vec3f(1.04,.946,.756),step(.712,hue)),daisy);
 let fire=select(petals,vec3f(.978,.158,.038),hue<.478&&plant.x>.51);
 let flower=select(fire,mix(vec3f(.75,.529,.218),vec3f(1.,.851,.541),v.z),plume);
 let lengthM=height*(.81+.49*v.w);
 var c=vec3f(.241,.383,.093);
 let side=vec2f(cos(azimuth),sin(azimuth));
 var y=0.;
 var offset=vec2f(0.);
 var st=vec2f(0.);
 var shape=0.;
 if(part<${flowerParts.stem * 2}u){
   y=f32(part/2u)/3.;
   offset=(f32(part%2u)-.5)*u.look.xy*.009;
 }else{
   let k=(part-${flowerParts.stem * 2}u)/4u;
   let a=f32((part/2u)%2u);
   let b=f32(part%2u)-.5;
   let theta=azimuth+f32(k)*2.39996;
   let axis=vec2f(sin(theta),cos(theta));
   let wing=vec2f(-axis.y,axis.x);
   if(k<${flowerParts.leaves}u){
     y=.21+.102*f32(k)+a*.168;
     offset=(axis*a*.18+wing*b*.049)*lengthM;
     shape=1.;
     st=vec2f(b*2.,a*2.-1.);
     c=mix(vec3f(.173,.271,.069),vec3f(.485,.615,.136),a);
   }else if(k<${flowerParts.leaves + flowerParts.petals}u){
     let ring=f32(k-${flowerParts.leaves}u);
     let direction=(ring*.8975979)+azimuth;
     let radius=select(.053+.032*v.x,.024+.012*v.x,plume);
     let petal=vec2f(cos(direction),sin(direction));
     let width=vec2f(-petal.y,petal.x);
     offset=(petal*(.69*a+.09)+width*b*.64)*radius;
     y=select(.754+ring*.039+select(.066,-.047,plume)*a,1.+.024*a,daisy);
     c=flower*(.81+.21*a+.16*cos(direction));
     shape=1.;
     st=vec2f(2.*b,1.72*a-.83);
   }else{
     let r=select(axis,u.look.xy,k==${flowerParts.leaves + flowerParts.petals}u);
     offset=r*b*select(.036,.014,plume);
     y=select(.78+.24*a,.985+a*.053,daisy);
     c=select(flower*1.08,vec3f(1.,.677,.129),daisy);
     shape=1.;
     st=vec2f(2.*b,2.*a-1.);
   }
 }
 let shift=offset+lengthM*(side*.12+gust*.81)*y*y;
 let p=base+vec3f(shift.x,y*lengthM-.025,shift.y);
 return Herb(project(p-u.eye.xyz),c*(.58+.66*y),st,p,vec3f(day,y,shape));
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
 let mean=vec2u(round(vec2f(h00.zw+h10.zw+h01.zw+h11.zw)*(63./1020.)));
 let root=vec4u(cell|(mean.x<<20u)|(mean.y<<26u),
   (h00.x<<8u)|h00.y|(h10.x<<24u)|(h10.y<<16u),
   (h01.x<<8u)|h01.y|(h11.x<<24u)|(h11.y<<16u),0u);
`
export function prairie(layer: Stand | 'plumes') {
  const points = layer === 'plumes'
  const key = points ? 'drifts' : layer
  const drift = key === 'drifts'
  const { side, per, knots, reach } = populations[key]
  const cards = key === 'tufts' || key === 'drifts'
  const divisor = key === 'flowers' ? nodesPerFlower : 2 * knots
  return (
    light +
    mapping +
    illumination +
    scatter +
    season +
    habitat +
    (drift ? nominate : '') +
    wgsl`
@vertex fn vertex(@builtin(vertex_index) id:u32,@location(0) ${points ? 'patchOrigin:vec2u' : 'root:vec4u'})->Herb {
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
 let cool=${drift ? 'textureSampleLevel(weather,tiled,base.xz*.0041+vec2f(.36,.7),0.).r' : 'f32((root.w>>16u)&255u)/255.'};
 let flowers=f32(root.w>>24u)/255.;
 let grain=textureSampleLevel(weather,tiled,base.xz*.021,0.);
 let plant=textureSampleLevel(weather,tiled,base.xz*.0023,0.);
 let wet=moisture(base,plant.r);
 let shade=smoothstep(.47,.927,cover)*u.look.w;
 let rest=f32(root.w&65535u);
 let stem=vec2f(f32(root.w&255u),f32((root.w>>8u)&255u))/255.;
 let collar=select(1.,smoothstep(.035,.103,length(uv-stem)),rest>0.);
 let fertility=clamp(.686+.436*plant.x+.39*grain.x-.279*shade+.28*wet-.185*smoothstep(318.,710.,base.y),.27,1.);
 let vigour=smoothstep(.16,.74,base.y)*collar*(1.-smoothstep(480.,735.,base.y));
 let green=season(cool,plant.x,grain.x,wet,shade,v.y);
 let dye=colourOfGrass(green,wet,shade,v.z)*(.779+.42*random.y+.23*grain.y);
 let azimuth=random.x*6.283;
 let ripple=sin(dot(base.xz,vec2f(.75,.49))-.96*u.eye.w);
 let gust=vec2f(.059+.088*ripple+.053*sin(u.eye.w*2.72+base.x*.71+v.y),.041*ripple);
 let fade=${points ? `1.-smoothstep(.48,${pointLimit},d*u.optics.x)` : `1.-smoothstep(${reach * 0.72},${reach}.,spanM)`};
 let strength=${key === 'flowers' ? '.264+.588*smoothstep(.35,.81,.52*flowers+.33*plant.y+.48*grain.r-.145*wet)' : key === 'drifts' ? 'smoothstep(14.,29.,spanM)' : '1.'};
 let keep=vigour*strength*mix(fertility,1.,${key === 'flowers' ? '0.' : key === 'blades' ? '.56' : '.28'})*fade;
 if(keep<=.001||v.w>keep){return dormant();}
 let height=(.284+.377*v.z+.198*grain.x+.572*wet)*(.713+.339*fertility-.126*shade)*smoothstep(0.,.147,keep-v.w)*${key === 'drifts' ? '1.21' : key === 'flowers' ? '1.34' : key === 'tufts' ? '(.735+.392*smoothstep(4.,16.,spanM))' : '1.'};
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
     : `
 if(in.data.z>.5 && dot(in.st,in.st)>1.){discard;}
 let c=in.colour;
 `
 }
 let direct=in.data.x*visibility(in.point+vec3f(0.,.06,0.),1.);
 let lum=vec3f(.413,.502,.637)+direct*vec3f(.718,.591,.343)*(.79+.27*in.data.y);
 return Out(vec4f(air(c*lum,in.point-u.eye.xyz),1.));
}
`
  )
}
