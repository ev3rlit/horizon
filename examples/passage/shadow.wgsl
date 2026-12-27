@vertex
fn vertex(@location(0) p:vec4f,@location(1) n:vec4f,
          @location(2) dye:vec4f,@location(3) weights:vec4f)->@builtin(position) vec4f {
  let m=skinVertex(p,n,weights.x);
  return vec4f(sunSpace((m*vec4f(p.xyz,1.)).xyz),1.);
}
@fragment
fn fragment(@builtin(position) pos:vec4f)->Out {
  return Out(vec4f(pos.z,0.,0.,1.));
}
