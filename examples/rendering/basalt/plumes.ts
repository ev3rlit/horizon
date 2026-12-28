import { wgsl } from '@everlight/rendering'
import { light } from './light'

const plant =
  light +
  wgsl`
struct Grass {
 @builtin(position) position:vec4f,
 @location(0) p:vec3f,
 @location(1) uv:vec2f,
 @location(2) ink:vec4f,
}
fn absent()->Grass{return Grass(vec4f(-2,-2,-2,1),vec3f(0.),vec2f(0.),vec4f(0.));}
fn gust(p:vec2f,seed:f32)->vec2f {
 let t=u.eye.w;
 let wave=sin(.42*p.x+.162*p.y-1.86*t+.91*sin(p.y*.63+.82*t));
 let eddy=sin(.18*p.x-.205*p.y-.71*t+1.42);
 let flutter=sin(p.x*3.18+p.y*2.14-3.07*t+seed);
 return vec2f(.16+.18*wave+.065*eddy+.031*flutter,.053*eddy+.032*flutter)*u.look.z;
}
fn bladeLight(gap:f32,lift:f32,wind:f32)->vec3f{
 let direct=smoothstep(-.16,.49,lift-gap+wind*.24);
 return mix(vec3f(.44,.48,.54),vec3f(1.06,.992,.92),direct);
}
fn tuft(uv:vec2f,id:f32)->vec2f {
 return (vec2f(id%4.,floor(id*.25))+clamp(uv,vec2f(.006),vec2f(.994)))*.25;
}
`
export const leaves =
  plant +
  wgsl`
@vertex
fn vertex(@builtin(vertex_index) index:u32,@location(0) root:vec4f,@location(1) variation:vec4f)->Grass {
 let base=root.xyz-u.eye.xyz;
 let dist=length(base);
 if(root.w<=0.||dist>12.5){return absent();}
 let h=root.w*u.look.w;
 let k=f32(index/12u)+57.*variation.x;
 let t=f32((index/2u)%6u)*.2;
 let side=f32(index%2u);
 let phase=k*2.39996;
 let rand=fract(k*.3967);
 let curl=fract(k*.18676);
 let dir=vec2f(cos(phase),sin(phase));
 let sway=gust(root.xz,k);
 let rise=h*(.32+.52*rand)*t;
 let y=rise*(1.-.47*t*t*curl);
 let shape=(1.-.98*t*t)*(1.-smoothstep(8.,12.5,dist));
 let width=(.015+.027*curl)*shape*(side-.5);
 let twist=phase+1.14*t;
 let offset=dir*(.187*curl+t*t*(.141+.35*curl)*h)+sway*rise*t+.016*dir*t;
 let xz=offset+vec2f(-sin(twist),cos(twist))*width;
 let rel=base+vec3f(xz.x,y-.069,xz.y);
 let tone=mix(vec3f(.245,.282,.154),vec3f(.658,.492,.299),clamp(variation.y+.57*(rand-.5),0.,1.));
 let edge=select(.82,1.12,side>.5);
 let factor=(.34+.86*t)*(.73+.44*variation.w)*edge;
 let color=tone*factor*bladeLight(variation.z,y,sway.x);
 return Grass(project(rel),rel,vec2f(side,t),vec4f(color,select(6.,7.,rand>.57)));
}
@fragment
fn fragment(in:Grass)->Out {
 let uv=vec2f((in.ink.w+mix(.06,.94,in.uv.x))/16.,in.uv.y);
 let detail=textureSample(laminaMap,tiled,uv).rgb;
 let rib=1.-smoothstep(.02,.095,abs(in.uv.x-.5));
 let color=in.ink.rgb*(.63+detail*.72+rib*.18);
 return Out(vec4f(air(color,in.p),1.));
}
`
export const silk =
  plant +
  wgsl`
@vertex
fn vertex(@builtin(vertex_index) index:u32,@location(0) root:vec4f,@location(1) variation:vec4f)->Grass {
 let base=root.xyz-u.eye.xyz;
 let dist=length(base);
 if(root.w<=0.||dist>30.){return absent();}
 let i=f32(index/20u);
 let segment=f32((index/2u)%10u);
 let side=f32(index%2u);
 let k=variation.x*103.+i;
 let phase=k*2.39996;
 let a=fract(k*.6197);
 let b=fract(k*.4327+variation.w);
 let age=fract(k*.2731+variation.y*4.761);
 let sweep=fract(k*.8473+variation.w*5.623);
 let dir=vec2f(cos(phase),sin(phase));
 let h=root.w*u.look.w*(.764+.354*a+.097*age);
 let sway=gust(root.xz+dir*.16,k);
 // Duplicate the attachment row. The thin stem and the full-width
 // panicle share the exact same knot and only meet along its axis.
 let head=max(0.,(segment-5.)*.25);
 let stemVertex=segment<4.5;
 let flower=.193+.106*age;
 let t=min(segment*.25,1.)*(1.-flower)+flower*head;
 let bend=dir*(.106+b*.141)+sway;
 let lay=vec2f(.019+.048*sweep+.13*sway.x,.006)+dir*(.012+.047*age);
 let xz=dir*.119+t*t*h*bend+lay*head*head*h;
 let drop=t*t*t*.38*dot(bend,bend)+(.014+.071*sweep)*head*head;
 let y=h*(t-drop);
 let axis=normalize(vec2f(u.look.x,u.look.y)+dir*.35);
 let width=select(.09+.047*b,.004+.002*smoothstep(4.,21.,dist),stemVertex);
 let delta=xz+(side-.5)*width*axis;
 let rel=base+vec3f(delta.x,y-.041,delta.y);
 let lightGap=smoothstep(-.16,.56,y-variation.z);
 let back=pow(max(0.,dot(normalize(rel),sun())),5.);
 let shine=(.526+.213*b+.115*variation.w+.066*sweep)*(.795+.21*sway.x+.16*a+.18*back);
 let stem=mix(vec3f(.414,.403,.237),vec3f(.669,.478,.251),variation.y)*(.38+.79*t);
 let silver=vec3f(1.04,.997,.933);
 let copper=vec3f(.838,.606,.423);
 let flax=mix(copper,silver,clamp(.24*back+.33*a+.73*variation.y+.32*age-.225,0.,1.));
 // Sun-facing hairs pick up a narrow wash of amber along the upper half.
 let rim=vec3f(.19,.147,.079)*head*back*lightGap*(.7+.49*b);
 let tint=select(flax,stem,stemVertex) * shine * mix(vec3f(.54,.55,.605),vec3f(1.16,1.115,1.079),lightGap)+rim;
 let face=select(side,1.-side,sweep>.5);
 return Grass(project(rel),rel,vec2f(face,select(head,-1.,stemVertex)),vec4f(tint,floor(4.*age)));
}
@fragment
fn fragment(in:Grass)->Out{
 let sample=textureSample(silkMap,tiled,tuft(vec2f(in.uv.x,1.-in.uv.y),in.ink.w));
 let detail=sample.rgb/max(.08,sample.a);
 let t=step(0.,in.uv.y);
 let alpha=mix(1.,sample.a,t);
 if(alpha<.195){discard;}
 let glint=.173*(1.-sample.a);
 let color=in.ink.rgb*mix(vec3f(1.),mix(detail,vec3f(detail.r),.52)+glint,t);
 return Out(vec4f(air(color,in.p),alpha));
}
`
export const sheaves =
  plant +
  wgsl`
@vertex
fn vertex(@builtin(vertex_index) index:u32,@location(0) root:vec4f,@location(1) variation:vec4f)->Grass {
 let base=root.xyz-u.eye.xyz;
 let d=length(base);
 if(root.w<=0.||d<6.){return absent();}
 let h=root.w*u.look.w;
 let t=f32(index/2u)*.5;
 let side=f32(index%2u);
 let a=variation.x;
 let b=variation.w;
 let sway=gust(root.xz,a);
 let axis=normalize(vec2f(u.look.x,u.look.y)+vec2f(a-.5,b-.5)*.56);
 let xz=axis*(side-.5)*1.43+sway*h*t*t;
 let rel=base+vec3f(xz.x,t*h*1.15-.066,xz.y);
 let tone=mix(vec3f(.86,.915,.786),vec3f(1.128,1.037,.939),variation.y);
 let tint=tone*bladeLight(variation.z,h*t,sway.x)*(.66+.33*a+.16*b)*(.82+.2*t);
 return Grass(project(rel),rel,tuft(vec2f(side,1.-t),4.+floor(12.*b)),vec4f(tint,d));
}
@fragment
fn fragment(in:Grass)->Out{
 let rgba=textureSample(silkMap,tiled,in.uv);
 let distanceToRoot=in.ink.w;
 let fade=smoothstep(6.,11.5,distanceToRoot);
 let ears=1.-fract(in.uv.y*4.);
 let reveal=mix(1.,smoothstep(18.,30.,distanceToRoot),smoothstep(.52,.77,ears));
 if(rgba.a*fade*reveal<.245){discard;}
 let color=rgba.rgb/max(.12,rgba.a)*in.ink.rgb;
 return Out(vec4f(air(color,in.p),1.));
}
`
