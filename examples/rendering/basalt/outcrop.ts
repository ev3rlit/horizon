import { wgsl } from '@everlight/rendering'
import { light, surveyShader } from './light'

const land =
  light +
  wgsl`
struct Ground {
 @builtin(position) position:vec4f,
 @location(0) p:vec3f,
 @location(1) info:vec3f,
}
fn normalAt(p:vec3f)->vec3f{
 let n=normalize(cross(dpdx(p),dpdy(p)));
 return select(n,-n,dot(n,p)>0.);
}

// World projections keep pores, iron staining and fissures stationary across
// neighbouring faces. RGB scans are display encoded in the unorm atlas.
fn basalt(p:vec3f, n:vec3f, scale:f32, direct:f32, variation:f32)->vec3f {
 let q=p*scale;
 let w=pow(abs(n),vec3f(4.));
 let blend=w/max(.0001,dot(w,vec3f(1.)));
 let stone=textureSample(stoneMap,tiled,q.zy).rgb*blend.x+
   textureSample(stoneMap,tiled,q.xz).rgb*blend.y+textureSample(stoneMap,tiled,q.xy).rgb*blend.z;
 let a=textureSample(grainMap,tiled,q.zy).xy*2.-1.;
 let b=textureSample(grainMap,tiled,q.xz).xy*2.-1.;
 let c=textureSample(grainMap,tiled,q.xy).xy*2.-1.;
 let relief=vec3f(0.,-a.y,a.x)*blend.x+vec3f(b.x,0.,-b.y)*blend.y+vec3f(c.x,-c.y,0.)*blend.z;
 let normal=normalize(n+relief*1.72);
 let luma=dot(stone,vec3f(.34,.5,.16));
 let vein=textureSample(stoneMap,tiled,vec2f(q.x-.63*q.z,q.y+.41*q.z)*.348).g;
 let stain=clamp(.38+2.8*(vein-.284)+1.5*(stone.r-stone.b-.17)+.52*(variation-.5),0.,1.);
 let pits=clamp(1.+4.1*(luma-.31)+1.74*(vein-.28),.23,1.71);
 let wet=1.-smoothstep(.11,2.8,p.y+(vein-.29)*6.);
 let sky=clamp(.58+.45*normal.y+.21*normal.x-.13*normal.z,.12,1.15);
 let tint=mix(vec3f(.173,.196,.223),vec3f(.238,.204,.17),stain);
 let moss=smoothstep(.57,.79,stain*.46+1.73*(stone.g-.21)+.14*normal.y+.3*vein)*(1.-wet);
 let diffuse=mix(tint,vec3f(.369,.349,.224),.85*moss)*pits*(1.-.42*wet);
 let sunlit=max(0.,dot(normal,sun()))*direct;
 let halfDir=normalize(sun()-normalize(p-u.eye.xyz));
 let sheen=pow(max(0.,dot(normal,halfDir)),23.+55.*wet);
 let ambient=diffuse*(.31+.91*sky)+vec3f(.014,.022,.029)*sky;
 let gold=vec3f(1.,.759,.483)*(sunlit*(.14+.53*luma)+sheen*(.16+.49*wet)*direct);
 return ambient+gold;
}
`
export const slope =
  land +
  surveyShader +
  wgsl`
@vertex
fn vertex(@builtin(vertex_index) index:u32)->Ground {
 let p=vec2f(f32(index%513u),f32(index/513u))-256.;
 let sample=field(p);
 let rel=vec3f(p.x,sample.x,p.y)-u.eye.xyz;
 return Ground(project(rel),rel,sample);
}
@fragment
fn fragment(in:Ground)->Out{
 let p=in.p+u.eye.xyz;
 let data=field(p.xz);
 let n=normalAt(in.p);
 let soil=textureSample(soilMap,tiled,p.xz*.412);
 let turf=textureSample(turfMap,tiled,p.xz*.041);
 let visible=1.-smoothstep(.023,.36,data.z);
 let rockColor=basalt(p,n,.254,visible,turf.r);
 if(p.y<0.){discard;}
 let sunlit=smoothstep(.08,.82,dot(n,sun())+.16)*visible;
 let occlusion=.63+.48*sunlit;
 let soilColor=soil.rgb*vec3f(.89,.81,.73)*occlusion;
 let green=vec3f(.34,.236,.103)*(.28+1.32*turf.g)*(.57+.7*sunlit);
 let path=mix(soilColor,green,smoothstep(.03,.61,data.y));
 let col=mix(rockColor,path,smoothstep(.62,.90,n.y));
 return Out(vec4f(air(col,in.p),1.));
}
`
export const offshore =
  land +
  wgsl`
@vertex
fn vertex(@location(0) point:vec4f)->Ground {
 let rel=point.xyz-u.eye.xyz;
 return Ground(project(rel),rel,vec3f(point.w,0.,0.));
}
@fragment
fn fragment(in:Ground)->Out {
 let p=in.p+u.eye.xyz;
 let n=normalAt(in.p);
 let grass=textureSample(turfMap,tiled,(p.xz+p.y*vec2f(.19,.54))/43.);
 let meadow=textureSample(turfMap,tiled,vec2f(p.x+.36*p.z,p.z-.36*p.x)/117.);
 let remote=1.-smoothstep(1.2,3.,in.info.x);
 // Sample across, rather than down, the column faces. Broad weathering and
 // exposed strata continue over the boundaries of individual prisms.
 let bed=vec2f(p.x-.49*p.z+.27*p.y,p.y+.13*p.z-.11*p.x);
 let joints=textureSample(stoneMap,tiled,bed*vec2f(.087,.17));
 let weather=textureSample(stoneMap,tiled,vec2f(.76*p.x+.32*p.z-.21*p.y,.83*p.y-.14*p.z)*.041);
 let tone=clamp(.90+3.3*(joints.g-.28)+2.4*(weather.g-.28),.38,1.51);
 let scarp=normalize(vec3f(.12,.42,-.86)+n*.36);
 let rock=basalt(p,scarp,.115,.29,weather.r);
 // Broad valleys and smaller gullies share one projection in world metres.
 // At this distance a face normal would shade a whole triangle as a plane.
 let valley=vec2f(p.x+.46*p.z-.79*p.y,.72*p.y-.34*p.z+.16*p.x);
 let ridge=textureSample(stoneMap,tiled,valley*.0039);
 let scree=textureSample(stoneMap,tiled,vec2f(valley.x-.31*p.z,valley.y+.17*p.x)*.013);
 let shade=clamp(.95+2.8*(ridge.g-.28)+1.4*(scree.g-.28),.58,1.43);
 if(p.y<0.){discard;}
 let lit=max(0.,dot(n,sun()));
 let heath=mix(vec3f(.326,.303,.167),vec3f(.572,.406,.204),smoothstep(.26,.48,meadow.r));
 let turf=heath*clamp(.17+1.97*grass.g,.48,1.44)*(.9+.14*lit);
 let soil=clamp(in.info.x-4.,0.,1.)*(1.-smoothstep(5.,6.,in.info.x));
 let cover=smoothstep(.17,.67,soil+1.53*(grass.r-.36)+1.14*(joints.r-.41))*smoothstep(1.,5.,p.y);
 let contact=smoothstep(.02,1.61,p.y);
 let cliff=rock*tone*(.56+.34*contact);
 let distant=vec3f(.162,.19,.221)*shade+vec3f(.046,.036,.025)*lit;
 return Out(vec4f(air(mix(mix(cliff,turf,cover),distant,remote),in.p),1.));
}
`

export const stones =
  land +
  surveyShader +
  wgsl`
@vertex
fn vertex(@builtin(vertex_index) index:u32,@location(0) root:vec4f,@location(1) variation:vec4f)->Ground {
 let edge=f32(index%8u%7u);
 let ring=index/8u;
 let seed=variation.z*13.;
 let a=edge*.897598+seed+(fract(edge*5.861+seed)-.5)*.24;
 let jitter=fract(edge*31.29+variation.w*4.);
 let v=fract(seed*7.51+edge*5.32);
 var y=-.81;
 var r=.82;
 if(ring==1u){r=1.;y=.15+v*.17;}
 if(ring==2u){r=.89+.08*v;y=.58+.25*jitter;}
 if(ring==3u){r=.42+.31*v;y=.81+.25*jitter;}
 if(ring==4u){r=0.;y=1.027;}
 let size=r*root.w*(.84+.31*v);
 let a2=variation.z*6.28318;
 let xz=vec2f(cos(a),sin(a))*size*vec2f(1.,variation.y);
 let delta=vec2f(cos(a2)*xz.x-sin(a2)*xz.y,cos(a2)*xz.y+sin(a2)*xz.x);
 let shear=root.w*y*vec2f((variation.w-.5)*.35,(variation.z-.5)*.26);
 let tip=vec3f(delta.x+shear.x,y*root.w*variation.x,delta.y+shear.y);
 let p=root.xyz+tip-u.eye.xyz;
 return Ground(project(p),p,vec3f(y,variation.w,root.w));
}
@fragment
fn fragment(in:Ground)->Out {
 let p=in.p+u.eye.xyz;
 let n=normalAt(in.p);
 let base=field(p.xz);
 let direct=smoothstep(-.1,.27,p.y-base.x-base.z+.09);
 let rock=basalt(p,n,.51,direct,in.info.y);
 // The opened joints follow a tilted flow plane. A second projection breaks
 // long cuts into short fissures and preserves the underlying scan at range.
 let seam=textureSample(stoneMap,tiled,vec2f(p.x-p.z*.72,p.y+.37*p.x)*1.61);
 let flow=dot(p,vec3f(.32,2.91,.38))+.21*seam.r+.34*in.info.y;
 let fracture=abs(fract(flow)-.5);
 let fissure=(1.-smoothstep(.004,.026,fracture))*smoothstep(.24,.39,seam.g)*
    (1.-smoothstep(.008,.09,fwidth(flow)))*smoothstep(.23,.53,in.info.z);
 if(p.y<0.){discard;}
 let ao=(.56+.44*smoothstep(-.03,.68,in.info.x))*(.8+.34*in.info.y);
 return Out(vec4f(air(rock*ao*(1.-.74*fissure),in.p),1.));
}
`
