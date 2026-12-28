import { wgsl } from '@everlight/rendering'
import { understory } from './understory'

export const flower = wgsl`
// The moist hollows carry flowering stems. Draw the calyx, leaves and petals
// in world space, so their width and projection also work from above.

  let mixSeed=noise(p*.32+vec2f(139.,94.));
  let wet=(1.-smoothstep(.13,.43,data.z+.28*(mixSeed-.5)))*(.26+.74*data.y);
  let vitality=fract(rand.y*342.51);
  let colony=noise(p*.17+vec2f(54.,19.))+.22*(variation-.5);
  let blossom=select(select(0.,1.,colony>.4),2.,colony>.65);
  let mature=fract(rand.x*31.79);
  let opening=smoothstep(.21,.64,mature);
  let height=u.heights.z*scale*(.53+.32*rand.y+.26*vigor)*(1.-data.w*.46);
  let seed=variation*6.2831853;
  let lean=vec2f(cos(seed),sin(seed))*(.07+.27*rand.x);
  let i=index%6u;
  let u0=select(.0,1.,i==1u||i==3u||i==4u);
  let v0=select(.0,1.,i==2u||i==4u||i==5u);
  let j=index/6u;
  let w=u0-.5;
  ${understory}
  let t=(f32((j+1u)%2u)+v0)*.5;
  let verdant=mix(vec3f(.22,.282,.083),vec3f(.485,.514,.197),dry);
  let stem=vec3f(.56,.52,.18);
  var node=1.;
  var offset=vec3f(0.);
  var tex=vec2f(u0,v0);
  var tint=vec3f(.0);
  var tag=0.;
  if(j<5u) {
    node=(f32(j)+v0)*.2;
    offset=vec3f(u.facing.x,0.,u.facing.y)*w*(.0048-.002*node)*reach;
    tint=mix(stem,verdant,dry)*(.32+.65*node);
  } else if(j<21u) {
    let id=f32((j-5u)/2u);
    node=.15+id*.097;
    let phi=seed+id*2.39996;
    let axis=vec3f(cos(phi),0.,sin(phi));
    let width=(.002+.033*sin(t*3.05))*(1.3-node);
    let span=.153*(1.23-node)*(.8+.51*variation);
    let rise=span*t*(1.16-.93*t)+.008*abs(w);
    offset=axis*(span*t)+vec3f(-axis.z,0.,axis.x)*w*width*reach+vec3f(.0,rise,.0);
    tint=verdant*(.57+.31*t+.36*(w+.5))*(.72+.35*abs(axis.x));
    tex=vec2f(u0,t);
    tag=1.;
  } else {
    let phi=seed*.61+.35*gust;
    let across=vec3f(cos(phi),0.,sin(phi));
    let tilt=.27+.97*rand.y;
    let normal=vec3f(-across.z*sin(tilt),cos(tilt),across.x*sin(tilt));
    let axis=cross(normal,across);
    let span=(.017+.019*rand.x)*(.64+.53*opening)*reach;
    if(j<49u) {
      let id=f32((j-21u)/2u);
      let angle=seed+id*(6.2831853/14.)+sin(id*17.+seed)*.042;
      let ray=cos(angle)*across+sin(angle)*axis;
      let wide=mix(.208,.48,sin(t*2.82))+.137*variation;
      let s=sin(seed*2.3+id*41.2);
      let roll=t*(.205+.81*(1.-opening)+.18*s-.41*t*mature);
      offset=span*(ray*t*(.79+.16*s)+cross(normal,ray)*wide*w+normal*(roll-.034*abs(w)));
      let petal=select(select(vec3f(.964,.921,.808),vec3f(.913,.678,.153),blossom==1.),vec3f(.702,.532,.673),blossom==2.);
      tint=mix(vec3f(.48,.28,.037),petal,smoothstep(.0,.59,t))*(.83+.116*s+.13*t);
      tex=vec2f(u0,t);
      tag=2.;
    } else {
      offset=span*(across*w*.63+axis*(v0-.5)*.63+normal*.111);
      tint=select(vec3f(.96,.64,.152),vec3f(.324,.162,.053),blossom==1.);
      tag=3.;
    }
  }
  let delta=(lean*(1.-.42*node)+sway*node*.76)*node*height;
  let rel=root+vec3f(delta.x,height*node-.02,delta.y)+offset*scale;
  return Cutting(project(rel),tex,vec4f(tint*ambient*(.69+.34*lit),tag),rel);
}
@fragment
fn fragment(in:Cutting)->Out {
  let x=abs(in.uv.x*2.-1.);
  let t=in.uv.y;
  var light=1.;
  if(in.coloring.w>=4.){
    let gene=in.coloring.w-4.;
    if(outsideLeaf(in.uv,gene)){discard;}
    let veins=venation(in.uv,gene);
    let color=in.coloring.xyz*transmitted(in.rel)*veins;
    return Out(vec4f(aerial(color,in.rel),surfaceId()));
  }
  if(in.coloring.w==1.){
    if(x>.93+.066*sin(t*74.)){discard;}
    light=.91+.21*exp(-x*23.)+.064*sin((t-.28*x)*43.);
  } else if(in.coloring.w==2.){
    if(t>.999-.21*x*x){discard;}
    light=.835+.06*sin(in.uv.x*31.)+.11*x+.104*t;
  } else if(in.coloring.w==3.){
    let r=distance(in.uv,vec2f(.5));
    if(r>.496){discard;}
    light=.63+.44*hash2(floor(in.uv*24.))+.21*(1.-r)+.18*in.uv.x;
  }
  return Out(vec4f(aerial(in.coloring.xyz*transmitted(in.rel)*light,in.rel),surfaceId()));
}
`
