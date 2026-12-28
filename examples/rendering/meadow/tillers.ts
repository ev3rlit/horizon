import { farSurface } from '@everlight/rendering/features'
import { wgsl } from '@everlight/rendering'
import { bands } from './planting'
import { batch } from './ribbons'
import type { Pose } from './camera'
import type { Land } from './land'

// The ten grass islands in the clump atlas share their exact quadratic
// stems with the near mesh. Woody growth has its own understory geometry.
export const perClump = 236
export const grassyIslands = 10
export const clumpTemplate = perClump * grassyIslands
export const tillerIntervals = 15
export const nearClump = 1.08,
  farClump = 1.93
const guard = 0.075
export const clumpCapacity = (2 * Math.ceil((farClump + guard) / bands[3].step) + 4) ** 2
export const bladesIn = (id: number) => (id < 8 ? perClump : id < grassyIslands ? 136 : 57)

// Only inspect roots from submitted clump cells. Test the exact seed on the
// CPU so the binding of shoots to their parent is independent of draw order.
export function nearClumps(cells: Float32Array, pose: Pose, land: Land) {
  const eye = land.height(pose.x, pose.z) + pose.height
  const selected: number[] = []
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
        const u = (x + farSurface.white(x, z, 419)) * step
        const v = (z + farSurface.white(x, z, 1897)) * step
        const d = (u - pose.x) ** 2 + (v - pose.z) ** 2
        if (d > span * span || d + (land.height(u, v) - eye) ** 2 > span * span) continue
        selected.push(x, z, 0, 0)
      }
  }
  if (selected.length > 4 * clumpCapacity) throw Error('Near clump buffer capacity exceeded')
  return new Float32Array(selected)
}

export const clumpBlend = wgsl`
fn flatCover(kind:f32,distanceToRoot:f32)->f32 {
  return select(1.,smoothstep(${nearClump},${farClump},distanceToRoot),kind<${grassyIslands}.);
}
`

// Reconstruct both quadratic margins of the baked blade in three dimensions.
// The textured centreline never rotates to face the eye. Colour and shadow
// use the same material index, bend, transition sample and attachment point.
export const tillers = wgsl`
  let flatness=flatCover(kind,dist);
  if(flatness>=1.){return absent();}
  let id=index/${2 * (tillerIntervals + 1)}u;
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
  let real=bladeSurface(in.uv,round(in.coloring.w),in.rel);
  if(in.flatness>threshold(in.position.xy)){discard;}
  return Out(vec4f(aerial(in.coloring.xyz*real*transmitted(in.rel),in.rel),surfaceId()));
}
`
