fn hash2(p: vec2f) -> f32 {
  var b = fract(p.xyx * vec3f(.1031,.1030,.0973));
  b += vec3f(dot(b,b.yzx+33.33));
  return fract((b.x+b.y)*b.z);
}
fn noise(p: vec2f) -> f32 {
  let i=floor(p);
  let a=fract(p);
  let f=a*a*(3.0-2.0*a);
  return mix(mix(hash2(i),hash2(i+vec2f(1,0)),f.x),
    mix(hash2(i+vec2f(0,1)),hash2(i+vec2f(1,1)),f.x),f.y);
}
fn twist(p: vec2f) -> vec2f {
  return vec2f(1.62*p.x+1.24*p.y,1.62*p.y-1.24*p.x)+vec2f(12.4,32.6);
}
fn fractal(p: vec2f) -> f32 {
  var x=p;
  var s=0.0;
  var a=0.51;
  for(var i=0;i<6;i++){
    s+=a*noise(x);
    x=twist(x);
    a*=.5;
  }
  return s;
}
