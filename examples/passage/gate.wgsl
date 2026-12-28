// The old sea gate leans back into the wind. Its local XY plane contains
// both arches. The space between the two broken crowns is open to the sky.
fn gateAxes(v: vec3f) -> vec3f {
  let z = .96*v.z - .28*v.x;
  return vec3f(.96*v.x + .28*v.z, .9928*v.y - .12*z, .12*v.y + .9928*z);
}

fn gateLocal(p: vec3f) -> vec3f {
  return gateAxes(p - vec3f(62, 16, -190));
}

// Chamfered cross sections, with a broad water channel recessed into the face.
fn gateProfile(q: vec2f, halfSize: vec2f, bevel: f32) -> f32 {
  let d = abs(q) - halfSize;
  return max(max(d.x, d.y), (d.x + d.y + bevel)*.7071);
}

// Off-centre faults cut the two rings at different heights.
fn gateFault(p: vec3f, r: f32) -> vec2f {
  let shear = p.x - .36*p.y + .41*p.z;
  let split = 8.7 - abs(shear + 1.9*floor((r - 48.0)*.45));
  return min(vec2f(.79*split, .8*(5.0-abs(p.x+.52*p.y-p.z))),vec2f(p.y-24.0));
}

fn gateStone(p: vec3f) -> f32 {
  let r = length(p.xy);
  let outer = vec2f(r - 50.5, p.z);
  let inner = vec2f(r - 43.3, p.z + 3.8);
  var lintel = gateProfile(outer, vec2f(3.55, 3.1), .8);
  lintel = max(lintel, min(1.62 - abs(outer.x), outer.y - 2.48));
  var rib = gateProfile(inner, vec2f(1.36, 1.6), .43);
  if (p.y > 24.0) {
    let fault = gateFault(p,r);
    lintel = max(lintel, fault.x);
    rib = max(rib, fault.y);
  }
  let shell = min(lintel, rib);
  if (shell > .71) { return shell - .56; }
  // Weathering is fixed to the stones, even as the camera circles the ruin.
  let face = p.xy + vec2f(.42, .81)*p.z;
  let broken = .53*noise(face*.48) + .18*noise(face*1.67) - .36;
  return shell + broken;
}

fn gateNormal(p: vec3f, eps: f32) -> vec3f {
  let a = vec3f(1, -1, -1);
  let b = vec3f(-1, -1, 1);
  let c = vec3f(-1, 1, -1);
  let d = vec3f(1.0);
  return normalize(a*gateStone(p+a*eps) + b*gateStone(p+b*eps)
    + c*gateStone(p+c*eps) + d*gateStone(p+d*eps));
}

fn gateSurface(p: vec3f, ray: vec3f, travel: f32, warmth: f32) -> vec3f {
  let r = length(p.xy);
  let width = clamp(travel*view.pixelAngle, .024, .7);
  let n = gateNormal(p, max(width*.65, .095));
  let sun = gateAxes(sunDir());
  // Lintel blocks, seams, sediment lines and runoff down the face.
  let angle = atan2(p.y, p.x);
  let course = angle * select(7.00282, 10.18592, r > 46.0);
  let joint = abs(fract(course + .5) - .5)*5.1;
  let chip = noise(p.xy*1.7 + p.z);
  let seam = smoothstep(.02, .11 + width, joint + .085*chip);
  let tint = hash2(vec2f(floor(course+.5),floor(r*.13)));
  let streaks = fractal(vec2f(p.x+.41*p.z, .058*p.y)*2.2);
  let flakes = fractal(p.xy*2.7 - p.z);
  let age = .32*streaks + .43*flakes + .25*tint;
  let groove = abs(r - 50.5);
  let recess = 1.0 - smoothstep(1.44, 1.66, groove);
  let rim = pow(1.0 - saturate(-dot(n,ray)), 3.0);
  let edge = smoothstep(.26, .83, dot(n,sun));
  let sky = .6 + .4*n.y;
  let shade = (.54 + .46*seam) * (.62 + .76*age) * (1.0 - .34*recess);
  let basalt = mix(vec3f(.079,.103,.118), vec3f(.196,.214,.207), sky*sky);
  let salt = vec3f(.10,.102,.095)*smoothstep(.58,.74,age);
  let light = mix(vec3f(.22,.25,.26), vec3f(.56,.39,.23), warmth);
  let patina = 1.0-smoothstep(.034,.13 + .6*width, abs(groove - 2.31));
  let bronze = vec3f(.18,.115,.057)*patina*(.45+warmth)*smoothstep(.26,.57,streaks);
  return (basalt + salt + bronze + light*(edge + rim*.26))*shade;
}

// Clip to the depth slab and both radial bounds before evaluating any stone.
// Preserve the local hit position. Finishing stone before the rider and hull
// compete for depth would also shade fragments that cannot contribute.
fn gate(ro: vec3f, rd: vec3f, maxTravel: f32) -> vec4f {
  let origin = gateLocal(ro);
  let ray = gateAxes(rd);
  let iz = 1.0/select(ray.z, .00001, abs(ray.z) < .00001);
  let span = (vec2f(-6.0,3.7)-origin.z)*iz;
  var travel = max(0.0,min(span.x,span.y));
  let end = min(maxTravel,max(span.x,span.y));
  if (end <= travel) { return vec4f(0.0); }
  let mid = origin + ray*((travel+end)*.5);
  if (abs(length(mid.xy)-48.0) > 7.0 + (end-travel)*.5) { return vec4f(0.0); }
  let eps = clamp(view.pixelAngle*travel*.28,.012,.11);
  for (var i=0; i<36; i++) {
    let p = origin + ray*travel;
    let h = gateStone(p);
    if (h < eps) {
      return vec4f(p,travel);
    }
    travel += h*.8;
    if (travel >= end) { break; }
  }
  return vec4f(0.0);
}

// The two rings project onto the riverbed along the same sun direction.
fn gateShadow(p: vec3f) -> f32 {
  if (p.z < -220.0 || p.z > 35.0 || p.x < -130.0 || p.x > 132.0) { return 1.0; }
  let q = gateLocal(p);
  let ray = gateAxes(sunDir());
  let hit = q - ray*(q.z/ray.z);
  let rear = hit - ray*(3.8/ray.z);
  let penumbra = 1.0 + abs(q.z)*.012;
  let r = length(hit.xy);
  let frontShade = max(abs(r-50.5)-4.0, gateFault(hit,r).x);
  let rearShade = max(abs(length(rear.xy)-43.3)-1.6, gateFault(rear,43.3).y);
  let d = min(frontShade,rearShade);
  let occlusion = (1.0-smoothstep(-penumbra,penumbra,d))*smoothstep(-3.0,3.0,q.z);
  return 1.0-.56*occlusion;
}
