import { wgsl } from '@everlight/rendering'
import { grid } from './basin'
import { shelter } from './growing-season'
import { relief } from './sward'
import { illumination } from './sun'

/** Scene-linear distances in metres. Colours below target the display-encoded
 * intermediate in this sample, including the aerial perspective. */
export const light = wgsl`
fn project(p:vec3f)->vec4f {return view.viewProjection*vec4f(p.x,p.y,-p.z,1.);}
fn sunlight()->vec3f{return normalize(vec3f(-1.,.445,.245));}
fn air(c:vec3f,p:vec3f)->vec3f{
 let d=length(p);
 let ray=p/max(.01,d);
 let scatter=pow(max(0.,dot(ray,normalize(vec3f(-.789,.21,.72)))),3.);
 let glow=vec3f(.986,.811,.576);
 let mist=mix(vec3f(.516,.662,.822),glow,scatter*.95);
 let lower=1.-smoothstep(125.,1420.,p.y+u.eye.y);
 let a=1.-exp(-d*(.000074+.000154*lower));
 let wash=vec3f(.02,.038,.058)*(1.-exp(-.0016*d));
 let plume=1.-smoothstep(.04,1.,abs(p.y+u.eye.y-105.)*.006);
 let fog=plume*smoothstep(1200.,4850.,d)*.32;
 return mix(mix(c+wash,mist,a),vec3f(.917,.882,.796),fog);
}
`

export const mapping = wgsl`
fn worldCoord(p:vec2f)->vec2f{
 let t=p-${(grid.side - 1) / 2}.;
 let rim=max(vec2f(0.),abs(t)-${grid.rim}.);
 return t*${grid.pitch}+sign(t)*rim*rim*${grid.bend}+vec2f(0.,${grid.center}.);
}
fn gridCoord(p:vec2f)->vec2f{
 let offset=p-vec2f(0.,${grid.center}.);
 let arc=max(vec2f(0.),abs(offset)-${grid.rim * grid.pitch}.);
 let extra=(sqrt(vec2f(${grid.pitch * grid.pitch})+4.*${grid.bend}*arc)-${grid.pitch})/(2.*${grid.bend});
 return sign(offset)*(min(vec2f(${grid.rim}.),abs(offset)/${grid.pitch})+extra)+${(grid.side - 1) / 2}.;
}
// B/A hold sky, crowns, moisture and herb cover. Unpack before filtering.
fn decodeHabitat(v:vec2u)->vec4f{
 return vec4f(f32(v.x>>4u)/15.,f32((v.y>>4u)&7u)/7.,f32(v.x&15u)/15.,f32(v.y&15u)/15.);
}
fn windAt(height:f32,crown:f32)->f32{
 let freeWind=mix(${shelter.valley},1.,smoothstep(0.,${shelter.ridge}.,height));
 return u.conditions.y*freeWind*(1.-${shelter.canopy}*crown);
}
fn elevations(d:vec4f)->f32{return dot(d.xy,vec2f(4080.,15.9375))-32.;}
`

const heavens = wgsl`
fn sky(ray:vec3f)->vec3f{
 let noon=max(0.,ray.y);
 let scatter=max(0.,dot(ray,sunlight()));
 let t=1.-exp(-4.7*noon);
 let zenith=mix(vec3f(.119,.376,.596),vec3f(.486,.665,.767),scatter);
 let pale=mix(vec3f(.951,.852,.662),vec3f(1.,.807,.518),scatter);
 let blue=mix(pale,zenith,t);
 let wind=vec2f(u.eye.w*.00092,.271);
 let q=ray.xz/max(.22,noon+.18)*vec2f(.36,.261)+wind;
 let high=textureSampleLevel(weather,tiled,q*.56,0.);
 let cirrus=textureSampleLevel(weather,tiled,q*vec2f(1.13,1.54)+high.r*.097,0.);
 let edge=textureSampleLevel(weather,tiled,q*4.33,0.);
 let cloud=smoothstep(.53,.704,high.x*.69+cirrus.x*.226+cirrus.y*.09+edge.r*.068-.02)*smoothstep(.086,.29,noon);
 let gleam=vec3f(1.,.83,.56)*(.37*pow(scatter,9.)+.34*pow(scatter,160.)+.9*smoothstep(.99988,.99994,scatter));
 return mix(blue,mix(vec3f(.853,.859,.839),vec3f(1.,.961,.865),cirrus.x),cloud*.93)+gleam;
}
`
export const atmosphere =
  light +
  heavens +
  wgsl`
@vertex fn vertex(@builtin(vertex_index) id:u32)->@builtin(position) vec4f{
 return vec4f(f32(id%2u)*4.-1.,f32(id/2u)*4.-1.,0.,1.);
}
@fragment fn fragment(@builtin(position) coord:vec4f)->Out{
 let uv=coord.xy/view.outputSize;
 let delta=view.inverseViewProjection*vec4f(uv*vec2f(2,-2)+vec2f(-1,1),1.,1.);
 let ray=normalize(delta.xyz)*vec3f(1,1,-1);
 return Out(vec4f(sky(ray),1.));
}
`

export const valley =
  light +
  mapping +
  illumination +
  relief +
  wgsl`
struct Ground{
 @builtin(position) position:vec4f,
 @location(0) p:vec3f,
 @location(1) data:vec4f,
 @location(2) cell:vec2f,
}
// Recover the exact plane used by the index buffer. At the skyline a
// triangle can be narrower than a pixel quad. Derivatives of a long
// camera-relative position there are a poor proxy for its slope.
fn terrainNormal(point:vec2f)->vec3f{
 let cell=clamp(floor(point),vec2f(0.),vec2f(${grid.side - 2}.));
 let local=point-cell;
 let upper=local.x+local.y>1.;
 let base=vec2i(cell)+select(vec2i(0),vec2i(1),upper);
 let stepI=select(1,-1,upper);
 let a=elevations(textureLoad(basinMap,base,0));
 let x=elevations(textureLoad(basinMap,base+vec2i(stepI,0),0));
 let z=elevations(textureLoad(basinMap,base+vec2i(0,stepI),0));
 let rise=(vec2f(x,z)-a)*f32(stepI)/(worldCoord(cell+1.)-worldCoord(cell));
 return normalize(vec3f(-rise.x,1.,-rise.y));
}
@vertex fn vertex(@builtin(vertex_index) id:u32,@location(0) root:vec4f)->Ground{
 let cell=root.xy+vec2f(f32(id%${grid.tile + 1}u),f32(id/${grid.tile + 1}u));
 let m=textureLoad(basinMap,vec2i(cell),0);
 let xz=worldCoord(cell);
 let p=vec3f(xz.x,elevations(m),xz.y)-u.eye.xyz;
 return Ground(project(p),p,decodeHabitat(vec2u(round(m.zw*255.))),cell);
}
@fragment fn fragment(in:Ground)->Out{
 let p=u.eye.xyz+in.p;
 let n=terrainNormal(in.cell);
 let dist=length(in.p);
 let uv=p.xz+vec2f(.45,.82)*p.y;
 let rock=textureSample(weather,tiled,uv*.00186);
 let strata=textureSample(weather,tiled,vec2f(p.x*.0075+p.z*.006,p.y*.023+.009*p.x));
 let grain=textureSample(weather,tiled,uv*.051);
 let tint=textureSample(weather,tiled,p.xz*.00043);
 let steepness=1.-n.y;
 let warmth=tint.r*.61+rock.r*.39;
 let frost=rock.g*.57+strata.g*.36+.11*grain.r;
 let cliff=smoothstep(.16,.47,steepness+.19*(rock.g-.65));
 let stone=mix(vec3f(.173,.163,.169),vec3f(.411,.38,.35),rock.x);
 let alpine=smoothstep(350.,815.,p.y);
 let snow=smoothstep(1180.,1550.,p.y+1120.*(frost-.57)-940.*steepness-183.*n.x);
 let gravel=vec3f(.60,.542,.44)*(.74+.25*grain.b+.33*strata.y);
 let grass=mix(vec3f(.196,.217,.078),vec3f(.641,.448,.189),smoothstep(.18,.79,warmth+.17*(strata.g-.62)));
 let clear=in.data.y;
 let baseFloor=mix(grass,vec3f(.117,.18,.112),clear);
 let pasture=textureSample(weather,tiled,p.xz*.0041);
 let seed=textureSample(weather,tiled,p.xz*.137);
 let wet=in.data.z;
 let cover=in.data.w;
 let breeze=windAt(p.y,clear);
 let vigour=smoothstep(.29,.81,.42*pasture.r+.29*grain.r+.29*rock.g+.33*wet+.136*clear-.083);
 let tussock=mix(vec3f(.431,.349,.139),vec3f(.242,.315,.098),vigour);
 let moss=mix(vec3f(.247,.269,.101),vec3f(.119,.215,.104),vigour);
 let litter=textureSample(weather,tiled,p.xz*vec2f(.721,.372)+.051*seed.r);
 let mat=.49+.37*seed.r+.16*seed.b+.27*litter.g+.217*(litter.r-.5);
 let herbage=mix(tussock,moss,.84*clear)*mat*(.68+.32*smoothstep(8.,185.,dist));
 // Low, fine growth occupies the spaces between silhouettes. Anchor
 // it in the same terrain coordinates even when the camera stands still.
 let groundCover=meadowArea(p.xz+vec2f(.61,.28)*p.y+.42*seed.r,max(.006,dist*u.optics.x),11.);
 let sprouts=clamp(groundCover.r+.74*(groundCover.g-.37),0.,1.);
 let carpet=herbage*(.638+.794*sprouts)+vec3f(.042,.064,.008)*groundCover.a;
 var vegetation=mix(carpet,herbage,smoothstep(.012,.083,dist*u.optics.x));
 if(cover>.0 && u.growth.x>.5 && u.optics.y>.5){
   let physical=farGrass(p,in.p,n,clear,herbage,wet,breeze);
   vegetation=mix(vegetation,physical,smoothstep(.023,.102,dist*u.optics.x));
 }
 let soil=mix(vec3f(.466,.319,.178),vec3f(.138,.096,.068),smoothstep(.27,.87,wet));
 let empty=mix(soil,baseFloor,.41*clear);
 let floor=mix(empty,vegetation,cover*u.growth.x);
 let talus=mix(floor,stone,max(cliff,alpine));
 let shore=1.-smoothstep(.17,2.3,p.y+.45*grain.g+.44*rock.x-.4);
 let base=mix(talus,gravel,shore)*(1.+.37*(grain.g-.625)+.76*(strata.r-.5)+.45*(rock.g-.65));
 let direct=clamp(dot(n,sunlight())+.37*(frost-.6),0.,1.);
 let shade=in.data.x*visibility(p,1.-clear*.77);
 let fill=mix(vec3f(.384,.473,.603),vec3f(.49,.525,.604),n.y);
 let lit=fill*(.69+.31*shade)+shade*direct*vec3f(1.42,1.16,.854);
 let sunSnow=vec3f(1.07,.925,.774)+vec3f(.119)*strata.x;
 let coldSnow=vec3f(.33,.469,.639)*(.85+.31*frost);
 let ice=mix(coldSnow,sunSnow,clamp(shade*(direct*1.41+.17),0.,1.));
 let c=mix(base*lit,ice,snow);
 // Unobstructed inspection lenses. The palette endpoints match the legend.
 if(u.conditions.z>.5){
   if(u.conditions.z>5.5){
     // The two low nibbles now carry broadleaf and conifer cover.
     let leaf=in.data.z;
     let pine=in.data.w;
     let area=leaf+pine;
     let wood=mix(vec3f(.048,.298,.257),vec3f(.963,.546,.106),leaf/max(.001,area));
     let colour=mix(vec3f(.92,.871,.745),wood,smoothstep(0.,.38,area));
     return Out(vec4f(colour*(.91+.13*direct),1.));
   }
   let lightLevel=in.data.x*(1.-.85*clear);
   var value=wet;
   var deep=vec3f(.066,.422,.616);
   if(u.conditions.z>1.5){value=lightLevel;deep=vec3f(.94,.627,.175);}
   if(u.conditions.z>2.5){value=breeze/3.;deep=vec3f(.36,.267,.69);}
   if(u.conditions.z>3.5){value=clear;deep=vec3f(.055,.332,.223);}
   if(u.conditions.z>4.5){value=cover;deep=vec3f(.28,.512,.145);}
   let palette=mix(vec3f(.94,.878,.743),deep,clamp(value,0.,1.));
   return Out(vec4f(palette*(.885+.185*direct),1.));
 }
 return Out(vec4f(air(c,in.p),1.));
}
`
// Trace reflections against the actual opaque terrain and canopies, in the
// current view. A miss uses the horizon, never history from another camera.
export const film =
  light +
  heavens +
  mapping +
  illumination +
  wgsl`
fn reflectedColour(p:vec3f,dir:vec3f,start:f32,fallback:vec3f)->vec3f{
 let clip=project(p);
 let delta=project(p+dir)-clip;
 var lo=0.;
 var hi=max(.47,.0024*length(p));
 var hit=vec2f(-1.);
 for(var k=0;k<23;k++){
   let q=clip+delta*hi;
   let uv=(q.xy/q.w)*vec2f(.5,-.5)+.5;
   if(any(uv<=vec2f(0.))||any(uv>=vec2f(1.))||q.w<=0.){break;}
   let at=vec2i(uv*view.outputSize);
   let z=textureLoad(depths,at,0);
   if(z>q.z/q.w&&z<start*1.006){
     hit=uv;
     break;
   }
   lo=hi;
   hi=hi*1.413+.64;
 }
 if(hit.x<0.){return fallback;}
 for(var k=0;k<5;k++){
   let t=(lo+hi)*.5;
   let q=clip+delta*t;
   let uv=(q.xy/q.w)*vec2f(.5,-.5)+.5;
   let z=textureLoad(depths,vec2i(uv*view.outputSize),0);
   if(z>q.z/q.w&&z<start*1.006){
     hit=uv;
     hi=t;
   }else{lo=t;}
 }
 let edge=min(hit,1.-hit);
 let fade=smoothstep(0.,.087,min(edge.x,edge.y));
 return mix(fallback,textureSampleLevel(radiance,glass,hit,0.).rgb,fade);
}
// Use the same triangle as terrainNormal. An isolated hollow below
// the water plane must not reflect the sky through a closed ridge.
fn connected(p:vec2f)->bool{
 let cell=gridCoord(p);
 let ij=vec2i(floor(cell));
 let f=fract(cell);
 let pivot=select(ij,ij+vec2i(1),f.x+f.y>1.);
 let a=textureLoad(basinMap,pivot,0).a;
 let b=textureLoad(basinMap,ij+vec2i(1,0),0).a;
 let c=textureLoad(basinMap,ij+vec2i(0,1),0).a;
 return max(a,max(b,c))>.5;
}
fn water(rel:vec3f,depth:f32)->vec3f{
 let p=u.eye.xyz+rel;
 let t=u.eye.w;
 let d=length(rel);
 let ray=rel/d;
 let bed=textureSampleLevel(basinMap,tiled,(gridCoord(p.xz)+.5)/${grid.side}.,0.);
 let mip=clamp(log2(d*.023),0.,5.);
 let a=textureSampleLevel(weather,tiled,(p.xz+vec2f(t*.18,t*.93))*vec2f(.022,.086),mip);
 let b=textureSampleLevel(weather,tiled,(p.zx+vec2f(t*.71,t*.29))*vec2f(.04,.017),mip);
 let c=textureSampleLevel(weather,tiled,(p.xz+vec2f(t*.53,t*1.26))*vec2f(.004,.013),max(0.,mip-2.));
 let flow=.67*(a.rg-vec2f(.5,.633))+.51*(b.rg-vec2f(.5,.633))+.49*(c.rg-vec2f(.5,.63));
 let normal=normalize(vec3f(flow.x*.098,1.,flow.y*.142));
 let reflected=reflect(ray,normal);
 let fresnel=pow(1.-clamp(-dot(ray,normal),0.,1.),3.);
 let shallow=exp(-.29*max(0.,u.conditions.x-elevations(bed)));
 let skyByte=textureLoad(basinMap,vec2i(round(gridCoord(p.xz))),0).b;
 let shade=visibility(p,1.)*floor(skyByte*15.9375)/15.;
 let dye=mix(vec3f(.012,.183,.185),vec3f(.264,.568,.424),shallow)*(.44+.56*shade);
 let glint=pow(max(0.,dot(reflected,sunlight())),216.);
 let far=mix(vec3f(.171,.345,.394),sky(reflected),smoothstep(.046,.46,reflected.y));
 let reflection=reflectedColour(rel,reflected,depth,far);
 let sheen=.21+.755*fresnel;
 let glow=.033*c.g+pow(a.g,9.)*.07;
 let colour=mix(dye,reflection,sheen)+vec3f(.99,.864,.631)*(glint+glow)*shade;
 return mix(air(colour,rel),colour,.58*fresnel);
}
fn kernel(id:vec3u)->Out{
 let uv=(vec2f(id.xy)+.5)/view.outputSize;
 let d=.77/view.outputSize;
 let center=textureLoad(radiance,vec2i(id.xy),0).rgb;
 let a=textureSampleLevel(radiance,glass,uv+d,0.).rgb;
 let b=textureSampleLevel(radiance,glass,uv-d,0.).rgb;
 let c=textureSampleLevel(radiance,glass,uv+d*vec2f(-1,1),0.).rgb;
 let e=textureSampleLevel(radiance,glass,uv+d*vec2f(1,-1),0.).rgb;
 let edges=max(max(a,b),max(c,e))-min(min(a,b),min(c,e));
 let delta=dot(edges,vec3f(.26,.62,.12));
 let col=mix(center,(a+b+c+e)*.25,.43*smoothstep(.083,.34,delta));
 let deltaView=view.inverseViewProjection*vec4f(uv*vec2f(2.,-2.)+vec2f(-1.,1.),1.,1.);
 let ray=deltaView.xyz*vec3f(1.,1.,-1.);
 let depth=textureLoad(depths,vec2i(id.xy),0);
 var filmColour=col;
 if(ray.y<-.00001){
   let rel=ray*((u.conditions.x-u.eye.y)/ray.y);
   let clip=project(rel);
   let point=rel+u.eye.xyz;
   if(u.eye.y>u.conditions.x && depth<clip.z/clip.w && abs(point.x)<1950. && point.z<4660. && point.z> -1800. && connected(point.xz)){
     if(u.conditions.z<.5){filmColour=water(rel,clip.z/clip.w);}
     else{filmColour=vec3f(.062,.231,.295);}
   }
 }
 let grade=(filmColour-.32)*1.105+.32+vec3f(.019,.015,.009);
 return Out(vec4f(grade*(1.-.31*dot(uv-.5,uv-.5)),1.));
}
`
