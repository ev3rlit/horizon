fn grainField(uv:vec2f)->vec4f {
  return textureSampleLevel(pattern,tiled,uv,0.0);
}
fn directionAt(uv:vec2f)->vec3f {
  let p=view.inverseViewProjection*vec4f(uv.x*2.0-1.0,1.0-uv.y*2.0,1.0,1.0);
  return normalize(p.xyz);
}
fn eyePoint()->vec3f {
  return vec3f(view.cell)*1024.0+view.origin;
}
fn opening()->f32 {
  return smoothstep(79.0,96.5,view.time)*(1.0-.56*smoothstep(103.0,120.0,view.time)) + smoothstep(120.0,155.0,view.time)*.28*sin((view.time-120.0)*.041);
}
fn sunDir()->vec3f {
  return normalize(vec3f(.31,.21+.036*opening(),-1.0));
}
fn mistColor(r:vec3f)->vec3f {
  let sun=max(dot(r,sunDir()),0.0);
  let dawn=opening();
  return vec3f(.51,.622,.694)+vec3f(.24,.189,.134)*pow(sun,8.0)
    +dawn*(vec3f(.14,.045,-.03)+vec3f(.55,.254,.035)*pow(sun,14.0));
}
fn cloudMap(coord:vec2f)->f32 {
  let v=coord*.00025+vec2f(view.time*.0022,-view.time*.0009);
  let bend=grainField(v*1.9-vec2f(view.time*.0009,0)).rg;
  let f=grainField(v+.076*bend).x;
  let fine=grainField(v.yx*4.1+.029*bend).x;
  return .70*f+.30*fine;
}
