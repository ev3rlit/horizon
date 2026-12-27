// The same periodic lattice at different scales drives billows, stone and ripples.
fn periodic(uv:vec2f, size:f32) -> f32 {
  let x=uv*size;
  let i=floor(x);
  let j=(i+1.0)%vec2f(size);
  let a=fract(x);
  let f=a*a*(3.0-2.0*a);
  return mix(mix(hash2(i),hash2(vec2f(j.x,i.y)),f.x),
    mix(hash2(vec2f(i.x,j.y)),hash2(j),f.x),f.y);
}
fn kernel(id:vec3u) -> Out {
  let uv=(vec2f(id.xy)+.5)/1024.0;
  var s=0.0;
  var a=.46;
  var edge=8.0;
  for(var i=0;i<7;i++){
    s+=a*periodic(uv,edge);
    edge*=2.0;
    a*=.55;
  }
  return Out(vec4f(s,periodic(uv,48.0),periodic(uv,212.0),hash2(vec2f(id.xy))));
}
