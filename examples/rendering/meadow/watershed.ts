import { wgsl } from '@everlight/rendering'

// Keep the surveyed valley in the middle intact. Beyond it, compose two
// shears. Each has unit determinant, so no stand is culled or diluted to
// break up the repeat. Trace the shears in reverse for all surface samples.
export const valley = 640
type Wave = readonly [metres: number, scale: number]
function profile(name: string, ...waves: Wave[]) {
  const evaluate = (p: number) => {
    const d = Math.abs(p) - valley
    if (d <= 0) return 0
    let y = 0
    for (const [gain, scale] of waves) y += gain * (1 - Math.cos(d / scale))
    return Math.sign(p) * y
  }
  const slope = waves.reduce((total, [gain, scale]) => total + Math.abs(gain) / scale, 0)
  const limit = (sign: number) =>
    2 * waves.reduce((total, [gain]) => total + Math.max(0, gain * sign), 0)
  const shader = wgsl`
fn ${name}(p:f32)->f32{
  let d=max(0.,abs(p)-${valley}.);
  return sign(p)*(${waves.map(([gain, scale]) => '(' + gain + '.)*(1.-cos(d/' + scale + '.))').join('+')});
}
`
  return { evaluate, shader, slope, limit: Math.max(limit(-1), limit(1)) }
}
const east = profile('eastAlongRiver', [88, 786], [-19, 292])
const north = profile('northAcrossValley', [-74, 587], [13, 284])
const ridge = profile('ridgeLift', [13, 261])
const basin = profile('basinLift', [-18, 413])
export const maxShift = Math.max(east.limit, north.limit)
export const mapStretch = 1 + Math.max(east.slope * (1 + north.slope), north.slope * (1 + east.slope))
export const grade = ridge.slope + basin.slope

export const shiftX = east.evaluate
export const shiftZ = north.evaluate
export const lift = (x: number, z: number) => ridge.evaluate(x) + basin.evaluate(z)
export function fromSurvey(u: number, v: number) {
  const x = u + shiftX(v)
  return { x, z: v + shiftZ(x) }
}
export function toSurvey(x: number, z: number) {
  const v = z - shiftZ(x)
  return { u: x - shiftX(v), v }
}
export const drainage =
  east.shader +
  north.shader +
  ridge.shader +
  basin.shader +
  wgsl`
fn worldAt(q:vec2f)->vec2f{
  let x=q.x+eastAlongRiver(q.y);
  return vec2f(x,q.y+northAcrossValley(x));
}
fn surveyAt(p:vec2f)->vec2f{
  let z=p.y-northAcrossValley(p.x);
  return vec2f(p.x-eastAlongRiver(z),z);
}
fn terrainAt(p:vec2f,q:vec2f)->vec4f{
  let raw=textureSampleLevel(surveyMap,tiled,(q+.5)/2048.+.5,0.);
  return vec4f(raw.x+ridgeLift(p.x)+basinLift(p.y),raw.yzw);
}
fn field(p:vec2f)->vec4f {
  if(max(abs(p.x),abs(p.y))<=${valley}.){
    return textureSampleLevel(surveyMap,tiled,(p+.5)/2048.+.5,0.);
  }
  return terrainAt(p,surveyAt(p));
}
`
