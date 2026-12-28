import { groundBounds } from './bed'
import { farSurface } from '@everlight/rendering/features'
import { wgsl } from '@everlight/rendering'
import { bands } from './planting'
import { batch } from './ribbons'
import type { Pose } from './camera'
import type { Land } from './land'

// The ten grass islands and the base of each mixed island share their
// exact quadratic stems with the atlas. Leafy strips share the same draw.
export const perClump = 236
export const grassyIslands = 10
export const tillerIntervals = 15
// Six mixed islands share the first 57 blades of their atlas cell. Each
// remaining strip follows a spine or four individually folded leaves.
export const apron = 57
export const sprayOffset = perClump * 16
export const sprayRows = (perClump - apron) * (tillerIntervals + 1)
export const clumpTemplate = sprayOffset + (16 - grassyIslands) * sprayRows
export const nearClump = 1.08,
  farClump = 1.93
const guard = 0.075
export const clumpCapacity = (2 * Math.ceil((farClump + guard) / bands[3].step) + 4) ** 2
export const bladesIn = (id: number) => (id < 8 ? perClump : id < grassyIslands ? 136 : apron)

// Only inspect roots from submitted clump cells. Test the exact seed on the
// CPU so the binding of shoots to their parent is independent of draw order.
export function nearClumps(cells: Float32Array, pose: Pose, land: Land) {
  const eye = land.height(pose.x, pose.z) + pose.height
  const selected: number[] = []
  const bounds = groundBounds(land)
  const span = farClump + guard,
    step = bands[3].step
  for (let i = 0; i < cells.length; i += 4) {
    const x0 = cells[i],
      z0 = cells[i + 1]
    if (
      Math.abs((x0 + batch * 0.5) * step - pose.x) > span + step * batch * 0.5 ||
      Math.abs((z0 + batch * 0.5) * step - pose.z) > span + step * batch * 0.5
    )
      continue
    for (let j = 0; j < batch; j++)
      for (let k = 0; k < batch; k++) {
        const x = x0 + k,
          z = z0 + j
        const a = farSurface.white(x, z, 419),
          b = farSurface.white(x, z, 1897)
        const u = (x + a) * step,
          v = (z + b) * step
        const d = (u - pose.x) ** 2 + (v - pose.z) ** 2
        if (d > span * span) continue
        const dy = land.height(u, v) - eye
        // Only mixed islands can come close through their upper stems.
        // Their selection threshold is at most .035 + 1*.34. Protect
        // either side of the 32-bit fract boundary.
        const key = (a * 22.34 + b) % 1
        // Above .221 only the sheltered group from field(p).w can lift
        // the visibility test off the ground. Bound the whole filter footprint.
        const mixed =
          key < 0.221 ||
          key > 0.9999 ||
          (key < 0.376 &&
            (!bounds ||
              Math.max(Math.abs(u), Math.abs(v)) > 32760 ||
              key < 0.036 + 0.34 * bounds(u, v, 0.012).cover))
        const lift = mixed ? 1.86 : 0
        const gap = Math.max(0, dy, -dy - lift)
        if (d + gap * gap > span * span) continue
        selected.push(x, z, 0, 0)
      }
  }
  if (selected.length > 4 * clumpCapacity) throw Error('Near clump buffer capacity exceeded')
  return new Float32Array(selected)
}

export const clumpBlend = wgsl`
fn flatCover(kind:f32,distanceToRoot:f32,root:vec3f,h:f32)->f32 {
  let dy=clamp(-root.y,0.,min(h,1.86));
  let distanceToShoot=length(root+vec3f(0.,dy,0.));
  let d=select(distanceToShoot,distanceToRoot,kind<${grassyIslands}.);
  return smoothstep(${nearClump},${farClump},d);
}
fn trimFrond(uv:vec2f,tag:f32)->bool{
  if(tag<9.5||tag>=10.5){return false;}
  // Six pairs of pinnules along the midrib, sloped towards the tip.
  let x=abs(uv.x*2.-1.);
  let phase=uv.y*6.9-.58*x+select(.0,.37,uv.x>.5);
  let slit=abs(fract(phase)-.5);
  return x>.135&&slit>.37-.23*x;
}
`

// Reconstruct both quadratic margins of the baked blade in three dimensions.
// The textured centreline never rotates to face the eye. Colour and shadow
// use the same material index, bend, transition sample and attachment point.
export const tillers = wgsl`
  let flatness=flatCover(kind,dist,root,h);
  if(flatness>=1.){return absent();}
  let id=index/${2 * (tillerIntervals + 1)}u;
  if(kind>=${grassyIslands}. && id>=${apron}u){
    let row=(id-${apron}u)*${tillerIntervals + 1}u+(index/2u)%${tillerIntervals + 1}u;
    let node=patterns[${sprayOffset}u+(u32(kind)-${grassyIslands}u)*${sprayRows}u+row];
    let tag=node.start.w;
    if(tag<=0.){return absent();}
    let center=node.start.xyz;
    let leaf=tag>=8.5;
    let t=node.end.w;
    let gene=node.hue.w;
    let across=node.end.xyz*(e-.5);
    let leafSwing=.027*t*t*sin(u.eye.w*(1.83+gene)+gene*73.+variation*39.)*u.facing.z;
    let tip=center+across+vec3f(.0,.0,select(.0,leafSwing,tag>=8.5&&tag<10.5));
    let side=select(tip.x,-tip.x,rand.x<.5);
    let lift=tip.y;
    let crossAxis=vec2f(-axis.y,axis.x);
    let drift=vec2f((.27+.42*thicket)*(variation-.5),(.14+.48*thicket)*(rand.y-.5));
    let delta=w*(axis*side+crossAxis*(tip.z+overhead*(lift-.44)))+h*(sway*lift*lift+drift*lift);
    let rise=field(p+delta).x-data.x;
    let rel=root+vec3f(delta.x,lift*h-.034+rise,delta.y);
    let shape=select(e,.5,leaf&&(t==0.||t>=1.));
    let warmth=mix(vec3f(.806,.84,.767),vec3f(1.18,1.09,.887),dry);
    let color=node.hue.xyz*warmth*ambient*(.55+.55*lit)*(.67+.56*lift)*(.85+.26*shape);
    return Cutting(project(rel),vec2f(shape,t),vec4f(color,tag+.32*gene),rel,flatness);
  }
  let item=patterns[u32(round(kind))*${perClump}u+id];
  if(item.end.z<=0.){return absent();}
  let t=f32((index/2u)%${tillerIntervals + 1}u)/${tillerIntervals}.;
  let head=item.hue.w;
  let knot=saturate((t-.8)*5.)*select(0.,1.,head>0.);
  let fraction=select(t,min(1.,t*1.25),head>0.);
  let a=1.-fraction;
  let s=item.start;
  let direction=(item.end.xy-s.zw)/max(.001,length(item.end.xy-s.zw));
  let point=s.xy*a*a+2.*a*fraction*s.zw+fraction*fraction*item.end.xy+direction*(head*knot);
  let detail=fract(f32(id)*.618034+variation*.8);
  let neck=select(a*a+2.96*a*fraction,1.+(2.28+detail)*knot*(1.-knot)*4.-knot,head>0.);
  let wide=point.x+item.end.z*(.52*a*fraction+neck*(e-.5));
  let side=select(wide,1.-wide,rand.x<.5);
  let lift=point.y;
  let twist=fract(detail*77.)-.5;
  let baseOffset=detail-.5;
  let angle=detail*6.2831853;
  let crossAxis=vec2f(-axis.y,axis.x);
  let away=overhead*(lift-.44)+.38*baseOffset+.27*twist*t*t;
  let curl=.051*t*t*sin(u.eye.w*(1.7+detail)+angle)*u.facing.z;
  let drift=vec2f((.27+.42*thicket)*(variation-.5),(.14+.48*thicket)*(rand.y-.5));
  let delta=axis*w*(side-.5)+crossAxis*w*away+h*(sway*lift*lift+drift*lift+curl*axis);
  let rise=field(p+delta).x-data.x;
  let ripple=(noise((p+axis*point.x*.17)*3.93)-.5)*.5;
  let rel=root+vec3f(delta.x,lift*h*(1.+ripple)-.034+rise,delta.y);
  let warm=mix(vec3f(.77,.84,.79),vec3f(1.09,1.01,.93),dry);
  let spec=.90+.33*abs(dot(axis,normalize(vec2f(1.,.225))));
  let tone=mix(item.hue.xyz,vec3f(.93,.78,.45),smoothstep(0.,.36,knot))*warm*ambient*lit*(.25+.78*smoothstep(.0,.88,t))*(.78+.29*e)*spec;
  return Cutting(project(rel),vec2f(e,t),vec4f(tone,item.end.w),rel,flatness);
}
@fragment
fn fragment(in:Cutting)->Out{
  let tag=round(in.coloring.w);
  let blade=bladeSurface(in.uv,min(7.,tag),in.rel);
  if(in.flatness>threshold(in.position.xy)||trimFrond(in.uv,tag)){discard;}
  var pigment=blade;
  if(tag>=8.){
    pigment=vec3f(.71+.29*sin(in.uv.x*3.14159));
    if(tag==9.||tag==10.){pigment=venation(in.uv,(in.coloring.w-tag)*3.125);}
    if(tag==11.){pigment=vec3f(.912+.187*noise(in.uv*18.));}
  }
  return Out(vec4f(aerial(in.coloring.xyz*pigment*transmitted(in.rel),in.rel),surfaceId()));
}
`
