// The CPU material's PCG3D simplex function and analytic spatial derivatives.
// Preserve sequential integer mixing and compensate for the footprint before
// summing octaves. The caller applies any coordinate-space derivative scale.
export const noise = `
fn lattice(cell:vec3f,seed:u32)->vec3f {
  var v:vec3u=vec3u(vec3i(cell))+seed*vec3u(0x9e3779b9u,0x7f4a7c15u,0x94d049bbu);
  v=v*1664525u+vec3u(1013904223u);
  var x:u32=v.x+v.y*v.z;
  var y:u32=v.y+v.z*x;
  var z:u32=v.z+x*y;
  x=x^(x>>16u);
  y=y^(y>>16u);
  z=z^(z>>16u);
  x+=y*z;
  y+=z*x;
  z+=x*y;
  return vec3f(vec3u(x>>8u,y>>8u,z>>8u))*1.1920928955078125e-7-vec3f(1.0);
}
fn simplex(p:vec3f,seed:u32)->vec4f {
  var b:vec3f=floor(p+vec3f((p.x+p.y+p.z)/3.0));
  var x:vec3f=p-b+vec3f((b.x+b.y+b.z)/6.0);
  var g:vec3f=step(x.yzx,x);
  var h:vec3f=vec3f(1.0)-g.zxy;
  var sum:vec4f=vec4f(0.0);
  for(var i:i32=0;i<4;i++){
    var d:vec3f=vec3f(0.0);
    if(i==1){d=g*h;}
    if(i==2){d=g+h-g*h;}
    if(i==3){d=vec3f(1.0);}
    var r:vec3f=x-d+vec3f(f32(i)/6.0);
    var t:f32=0.5-dot(r,r);
    if(t<=0.0){continue;}
    var dir:vec3f=lattice(b+d,seed);
    var v:f32=dot(dir,r);
    sum+=vec4f(pow4(t)*v,dir*pow4(t)-r*(8.0*t*t*t*v));
  }
  return sum*92.15;
}
fn fbm(p:vec3f,spacing:f32,layers:i32,gain:f32,ratio:f32,seed:u32,width:f32)->vec4f {
  var outJet:vec4f=vec4f(0.0);
  var weight:f32=1.0;
  var total:f32=0.0;
  var scaleM:f32=spacing;
  for(var i:i32=0;i<layers;i++){
    var t:f32=sat((width/scaleM-0.3)/0.6);
    var shown:f32=1.0-t*t*(3.0-2.0*t);
    if(shown>0.0){
      var k:f32=max(1.0,floor(1024.0/(scaleM*3.0*1.7)+0.5))*3.0/1024.0;
      var v:vec4f=simplex(p*k,seed+101u*u32(i));
      outJet+=vec4f(v.x,v.yzw*k)*(weight*shown);
    }
    total+=weight*weight;
    weight*=gain;
    scaleM/=ratio;
  }
  return outJet/sqrt(total);
}
`
