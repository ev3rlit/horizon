// Functions are emitted once in the common numeric subset used by both backends.
// counter@1 matches offline/transport/camera.ts. Do not seed with tile coordinates.
export const camera = `
struct Ray { origin:vec3f, dir:vec3f, lo:f32, hi:f32, width:f32, spread:f32 }
struct Hit { row:i32, face:i32, uv:vec2f, t:f32 }
struct At { position:vec3f, geometric:vec3f, normal:vec3f, rest:vec3f, uv:vec2f, uvRate:f32, row:i32, mat:i32 }
struct Coat { base:vec3f, rough:f32, metal:f32, emission:vec3f, alpha:f32 }
struct Pixel { a:vec4f, b:vec4f, c:vec4f, d:vec4f }
fn sq(x:f32)->f32 { return x*x; }
fn pow4(x:f32)->f32 { return sq(sq(x)); }
fn sat(x:f32)->f32 { return clamp(x,0.0,1.0); }
fn peak(x:vec3f)->f32 { return max(x.x,max(x.y,x.z)); }
fn fmix(n:u32)->u32 {
  var a:u32=(n^(n>>16u))*0x85ebca6bu;
  a=(a^(a>>13u))*0xc2b2ae35u;
  return a^(a>>16u);
}
fn uniformAt(key:u32,dim:u32)->f32 {
  return min(0.99999994,(f32(fmix(key+dim*0x9e3779b9u))+0.5)*2.3283064365386963e-10);
}
fn rotateBy(q:vec4f,d:vec3f)->vec3f {
  var t:vec3f=cross(q.xyz,d);
  return d+2.0*(q.w*t+cross(q.xyz,t));
}
fn around(n:vec3f,c:f32,phase:f32)->vec3f {
  var a:vec3f=vec3f(0.0,1.0,0.0);
  if(abs(n.y)>=0.9){a=vec3f(1.0,0.0,0.0);}
  var x:vec3f=normalize(cross(a,n));
  var phi:f32=6.28318530718*phase;
  return n*c+(x*cos(phi)+cross(n,x)*sin(phi))*sqrt(max(0.0,1.0-c*c));
}
fn cameraRay(pixel:vec2u,key:u32,central:bool)->Ray {
  var jitter:vec2f=vec2f(0.5);
  if(!central){jitter=vec2f(uniformAt(key,0u),uniformAt(key,1u));}
  var xy:vec2f=vec2f(pixel)+jitter-0.5*sceneAt(1).xy;
  var eye:vec4f=sceneAt(2);
  var forward:vec4f=sceneAt(3);
  var right:vec4f=sceneAt(4);
  var up:vec4f=sceneAt(5);
  var shift:vec3f=right.w*(right.xyz*xy.x-up.xyz*xy.y);
  if(up.w>0.0){return Ray(eye.xyz+shift,forward.xyz,eye.w,forward.w,right.w,0.0);}
  var aim:vec3f=forward.xyz+shift;
  if(!central && sceneAt(7).w>0.0){
    var theta:f32=6.28318530718*uniformAt(key,2u);
    var pupil:vec3f=(right.xyz*cos(theta)+up.xyz*sin(theta))*(sceneAt(7).w*sqrt(uniformAt(key,3u)));
    eye=vec4f(eye.xyz+pupil,eye.w);
    aim=aim-pupil/sceneAt(6).w;
  }
  var dir:vec3f=normalize(aim);
  return Ray(eye.xyz,dir,eye.w/dot(forward.xyz,dir),1e30,0.0,right.w);
}
fn spanAt(d:vec3f,n:vec3f,ray:Ray,t:f32,invPlane:f32)->f32 {
  var c:f32=dot(n,ray.dir);
  var b:f32=dot(d,n);
  var ratio:f32=1.0;
  if(invPlane>0.0){ratio=t*invPlane;}
  return ratio*length(c*d-b*ray.dir)/max(0.0001,abs(c+b*invPlane));
}
fn footprint(ray:Ray,n:vec3f,t:f32,primary:bool)->f32 {
  if(!primary){return (ray.width+t*ray.spread)/max(0.0001,abs(dot(n,ray.dir)));}
  var invPlane:f32=0.0;
  if(sceneAt(5).w==0.0){invPlane=dot(ray.dir,sceneAt(3).xyz)/sceneAt(6).w;}
  var stepM:f32=sceneAt(4).w*sceneAt(6).w;
  return max(spanAt(stepM*sceneAt(4).xyz,n,ray,t,invPlane),spanAt(-stepM*sceneAt(5).xyz,n,ray,t,invPlane));
}
`
