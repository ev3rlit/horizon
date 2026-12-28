import { wgsl } from '@everlight/rendering'

// The petiole and the teeth have to match in colour and light space. Seed
// is constant across the strip. UV.y follows the midrib from base to tip.
export const lamina = wgsl`
fn leafWidth(uv:vec2f,seed:f32)->f32 {
  let t=uv.y;
  let offset=select(0.,.46,uv.x>.5);
  let phase=t*(13.+floor(seed*9.))+seed*41.+offset;
  let tooth=abs(fract(phase)-.31);
  let damage=noise(vec2f(phase*1.55,seed*86.+offset));
  let serrated=1.-.118*tooth-.22*smoothstep(.72,.92,damage);
  return serrated;
}
fn venation(uv:vec2f,seed:f32)->vec3f {
  let x=2.*uv.x-1.;
  let side=abs(x);
  let t=uv.y;
  let sampleAt=uv+vec2f(seed,seed*.57);
  let age=noise(sampleAt*vec2f(12.,19.));
  let grit=noise(sampleAt*vec2f(73.,143.))-.5;
  let row=(t-side*(.175+.078*(1.-t)-.09*side)-.035*x+.016*age)*(6.2+seed*4.);
  let ribs=abs(fract(row)-.5);
  let channel=1.-smoothstep(.005,.044+.033*(1.-side),ribs);
  let vein=1.-smoothstep(.004,.046-.027*t,side);
  let tissue=.97+.15*x+.18*(age-.5)+.32*grit+.08*sin(row*6.283+.55);
  let mottling=smoothstep(.61,.9,age+.19*grit+.14*side);
  let gold=vec3f(1.09,.746,.54);
  let streak=(.29*channel*(1.-.64*side)+.44*vein)*vec3f(1.28,1.03,.73);
  return tissue*mix(vec3f(1.),gold,mottling)+streak;
}
`

export const shootOutline = wgsl`
fn outsideLeaf(uv:vec2f,gene:f32)->bool {
  let arc=max(0.,sin(3.14159265*uv.y));
  let edge=pow(arc,.5+.4*gene)*(.81+.29*uv.y)*leafWidth(uv,gene);
  let petiole=.04*(1.-smoothstep(.0,.24,uv.y));
  return abs(uv.x*2.-1.)>max(petiole,edge);
}
// The rays and disc retain the same silhouette in the sunlight and colour views.
fn trimmedFlower(tex:vec2f,kind:f32)->bool {
  let x=abs(tex.x*2.-1.);
  if(kind>=4.){return outsideLeaf(tex,kind-4.);}
  if(kind>=2.99){return distance(tex,vec2f(.5))>.496;}
  if(kind>1.5){
    let gene=kind-2.;
    let notch=smoothstep(.11,.62,gene)*.083*(1.-smoothstep(.0,.26,x));
    let point=(.16+.38*gene)*x*x;
    return tex.y>1.-point-notch||x>.68+.32*smoothstep(.0,.31,tex.y);
  }
  return kind>.5&&x>.93+.066*sin(tex.y*74.);
}
`
