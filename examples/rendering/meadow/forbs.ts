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
  let u0=f32(index%2u);
  let v0=f32((index/2u)%2u);
  let j=index/4u;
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
    let rise=span*t*(1.16-.93*t)+.008*abs(w)*sin(3.14159*t);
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
      // All fourteen rays have a place. More open flowers distribute
      // them around the rim, tighter heads lift a second whorl inside.
      let outer=select(select(14.,10.+floor(2.*rand.x),blossom==1.),7.+floor(2.*rand.x),blossom==2.);
      let inner=id>=outer;
      let count=select(outer,14.-outer,inner);
      let slot=select(id,id-outer+.417,inner);
      let angle=seed+slot*6.2831853/count+sin(id*17.+seed)*.078;
      let ray=cos(angle)*across+sin(angle)*axis;
      let s=sin(seed*2.3+id*41.2);
      let face=cross(normal,ray);
      let wide=(mix(.191,.464,sin(t*2.74))+.115*variation)*(.839+.153*blossom+.091*s);
      let roll=t*(.205+.81*(1.-opening)+.18*s-.41*t*mature+select(.0,.31,inner));
      let lengthScale=select(1.,.61+.079*s,inner);
      let turn=.077*s*t*t+w*wide;
      offset=span*(ray*t*(.847+.132*s)*lengthScale+face*turn+normal*(roll+.122*s*w*t+.084*(1.-t)));
      let petal=select(select(vec3f(.964,.921,.808),vec3f(.913,.678,.153),blossom==1.),vec3f(.702,.532,.673),blossom==2.);
      tint=mix(vec3f(.48,.28,.037),petal,smoothstep(.0,.59,t))*(.83+.116*s+.13*t);
      tex=vec2f(u0,t);
      tag=2.+.258*blossom+.102*(.5+.5*s);
    } else {
      offset=span*(across*w*.63+axis*(v0-.5)*.63+normal*.111);
      tint=select(vec3f(.96,.64,.152),vec3f(.324,.162,.053),blossom==1.);
      tag=3.;
    }
  }
  // Attach each leaf to the actual five-segment stalk, not to an
  // unsegmented reference curve several millimetres away.
  let start=floor(node*5.)*.2;
  let square=start*start+(node-start)*(2.*start+.2);
  let delta=(lean*(node-.42*square)+sway*square*.76)*height;
  let rel=root+vec3f(delta.x,height*node-.02,delta.y)+offset*scale;
  return Cutting(project(rel),tex,vec4f(tint*ambient*(.69+.34*lit),tag),rel);
}
@fragment
fn fragment(in:Cutting)->Out {
  let x=abs(in.uv.x*2.-1.);
  let t=in.uv.y;
  var light=1.;
  if(trimmedFlower(in.uv,in.coloring.w)){discard;}
  if(in.coloring.w>=4.){
    let gene=in.coloring.w-4.;
    let veins=venation(in.uv,gene);
    let color=in.coloring.xyz*transmitted(in.rel)*veins;
    return Out(vec4f(aerial(color,in.rel),surfaceId()));
  }
  if(in.coloring.w>=2.99){
    let q=in.uv-.5;
    let r=length(q);
    let pollen=fract((atan2(q.y,q.x)+3.142)*2.387+r*7.);
    light=.71+.35*hash2(floor(in.uv*24.))+.19*(1.-r)+.21*in.uv.x+.15*cos(pollen*6.283);
  } else if(in.coloring.w>1.5){
    let veins=sin((in.uv.x-.5)*(53.-t*18.)+in.coloring.w*.77);
    let scatter=smoothstep(.72,1.,x)+.43*smoothstep(.83,1.,t);
    light=.846+.046*veins+.11*x+.104*t+.114*scatter+.061*noise(in.uv*27.);
  } else if(in.coloring.w>.5){
    light=.87+.21*exp(-x*23.)+.064*sin((t-.28*x)*43.)+.115*noise(in.uv*31.);
  } else {
    // Round the stalk and run fine longitudinal ribs along each internode.
    light=.58+.39*sqrt(max(.0,1.-x*x))+.107*sin(in.uv.x*47.)+.16*in.uv.x;
  }
  return Out(vec4f(aerial(in.coloring.xyz*transmitted(in.rel)*light,in.rel),surfaceId()));
}
`
