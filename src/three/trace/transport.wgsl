// Camera-relative metres. See tree.ts for the packed node layout.
// Indirect RGB is irradiance / pi. Alpha measures visible solar solid angle.
struct Node {
  lo: vec3f, first: u32,
  hi: vec3f, count: u32,
}
struct Hit {
  id: u32, t: f32, u: f32, v: f32,
}
struct Receiver {
  p: vec3f, distance: f32,
  n: vec3f, lift: f32,
}
struct Camera {
  right: vec4f, // w enables explicit solar shadow rays
  up: vec4f,
  forward: vec4f,
  sun: vec4f,
  key: vec4f,
  size: vec4u,  // width, height, total samples, diffuse bounces
  work: vec4u,  // first sample, batch size, tile offset, height
}
@group(0) @binding(0) var<storage,read> nodes: array<Node>;
@group(0) @binding(1) var<storage,read> faces: array<vec4u>;
@group(0) @binding(2) var<storage,read> points: array<vec4f>;
@group(0) @binding(3) var<storage,read> sky: array<vec4f>;
@group(0) @binding(4) var<storage,read_write> receivers: array<Receiver>;
@group(0) @binding(5) var<storage,read_write> accum: array<vec4f>;
@group(0) @binding(6) var<storage,read_write> image: array<vec4f>;
@group(0) @binding(7) var<uniform> cam: Camera;

const MISS = 0xffffffffu;

fn box(i: u32, p: vec3f, inv: vec3f, limit: f32) -> f32 {
  let a = (nodes[i].lo - p) * inv;
  let b = (nodes[i].hi - p) * inv;
  let l = min(a,b);
  let h = max(a,b);
  let start = max(0.,max(l.x,max(l.y,l.z)));
  let end = min(limit,min(h.x,min(h.y,h.z)));
  return select(-1.,start,start<=end);
}

// Iterative, front to back. Only the far child needs stack space.
// Depth is bounded during construction, also for coincident centroids.
fn intersect(p: vec3f, d: vec3f, minT: f32, limit: f32, anyHit: bool) -> Hit {
  let inv = select(vec3f(-1.),vec3f(1.),d>=vec3f(0.)) / max(abs(d),vec3f(1.e-18));
  var stack: array<u32,32>;
  var top=0u;
  var index=0u;
  var hit=Hit(MISS,limit,0.,0.);
  loop {
    let cell=nodes[index];
    if(cell.count==0u) {
      let i=index+1u;
      let j=cell.first;
      let a=box(i,p,inv,hit.t);
      let b=box(j,p,inv,hit.t);
      if(a>=0. && b>=0.) {
        stack[top]=select(i,j,a<=b);
        top++;
        index=select(j,i,a<=b);
        continue;
      }
      if(a>=0. || b>=0.) {
        index=select(j,i,a>=0.);
        continue;
      }
    } else if (box(index,p,inv,hit.t)>=0.) {
      for(var f=cell.first;f<cell.first+cell.count;f++) {
        let ids=faces[f];
        let origin=points[ids.x].xyz;
        let e1=points[ids.y].xyz-origin;
        let e2=points[ids.z].xyz-origin;
        let h=cross(d,e2);
        let det=dot(e1,h);
        if(abs(det)<1.e-12) { continue; }
        let s=p-origin;
        let u=dot(s,h)/det;
        if(u<0. || u>1.) { continue; }
        let q=cross(s,e1);
        let v=dot(q,d)/det;
        if(v<0. || u+v>1.) { continue; }
        let t=dot(q,e2)/det;
        if(t>minT && t<hit.t) {
          // At a smooth terrain terminator the nearby exit of the same
          // patch can still intersect the piecewise-linear tessellation.
          // Only reject outward crossings inside one triangle footprint.
          // Distant ridges and separate rocks remain two-sided blockers.
          if(anyHit && (ids.w & 0x01000000u)!=0u && t*t<max(dot(e1,e1),dot(e2,e2))) {
            let oriented=decode(points[ids.x].w)*(1.-u-v)+decode(points[ids.y].w)*u+decode(points[ids.z].w)*v;
            if(dot(oriented,d)>0.) { continue; }
          }
          hit=Hit(f,t,u,v);
          if(anyHit) { return hit; }
        }
      }
    }
    if(top==0u) { break; }
    top--;
    index=stack[top];
  }
  return hit;
}

fn decode(value: f32) -> vec3f {
  let code=u32(value);
  let uv=vec2f(f32(code & 4095u),f32(code >> 12u))/2047.5-1.;
  let z=1.-abs(uv.x)-abs(uv.y);
  let f=max(-z,0.);
  return normalize(vec3f(uv-sign(uv)*f,z));
}

fn surface(d:vec3f,hit:Hit) -> Receiver {
  let ids=faces[hit.id];
  let a=points[ids.x];
  let b=points[ids.y];
  let c=points[ids.z];
  let ng=normalize(cross(b.xyz-a.xyz,c.xyz-a.xyz));
  let g=select(ng,-ng,dot(ng,d)>0.);
  let weights=vec3f(1.-hit.u-hit.v,hit.u,hit.v);
  let na=decode(a.w);
  let nb=decode(b.w);
  let nc=decode(c.w);
  let normal=mat3x3f(na,nb,nc)*weights;
  let n=normalize(select(g,normal,dot(normal,g)>0.35));
  // Barycentric reconstruction avoids the largest cancellation at grazing
  // angles. Offset with the geometric normal, never the shading normal.
  let position=a.xyz+(b.xyz-a.xyz)*hit.u+(c.xyz-a.xyz)*hit.v;
  let epsilon=0.00024+max(length(position),hit.t)*1.7e-6;
  // Convex-side tangent envelope (Hanika, Ray Tracing Gems II, ch. 4).
  // Reserve a dead band for the octahedral normal quantisation. Raise
  // only the solar query, along the smooth normal and only near grazing
  // angles. Indirect rays and the bilateral guide stay on the real face.
  let da=a.xyz-position;
  let db=b.xyz-position;
  let dc=c.xyz-position;
  let deviation=vec3f(dot(na,da),dot(nb,db),dot(nc,dc));
  let error=vec3f(length(da),length(db),length(dc))*0.0012;
  let height=dot(max(deviation-error,vec3f(0.)),weights);
  let strength=1.-smoothstep(0.06,0.32,abs(dot(n,cam.sun.xyz)));
  let limit=select(0.022,0.25,(ids.w & 0x01000000u)!=0u);
  let lift=min(height,limit*min(length(a.xyz-b.xyz),min(length(a.xyz-c.xyz),length(b.xyz-c.xyz))));
  return Receiver(position+g*epsilon,hit.t,n,lift*strength);
}

fn shadow(p:vec3f,d:vec3f) -> f32 {
  if(cam.right.w==0.) { return 1.; }
  let h=intersect(p,d,0.00006,60000.,true);
  return select(0.,1.,h.id==MISS);
}

fn skyLight(d:vec3f) -> vec3f {
  let x=u32(fract(atan2(d.x,d.z)*0.159154943+0.5)*128.)%128u;
  let y=u32(clamp(d.y*64.,0.,63.));
  return sky[128u*y+x].rgb;
}

fn basis(n:vec3f) -> mat3x3f {
  let t=normalize(cross(select(vec3f(0,1,0),vec3f(1,0,0),abs(n.y)>0.95),n));
  return mat3x3f(t,cross(n,t),n);
}

fn hash(seed:u32)->u32 {
  var v=seed;
  v=(v^(v>>16u))*0x7feb352du;
  v=(v^(v>>15u))*0x846ca68bu;
  return v^(v>>16u);
}

// Independent Cranley-Patterson shifts per pixel and sampling dimension.
fn sequence(pixel:u32, s:u32, dim:u32)->vec2f {
  let seed=pixel+dim*0x9e3779b9u;
  let jitter=vec2f(vec2u(hash(seed),hash(seed+0x37ab31bdu))>>vec2u(8u))/16777216.;
  let strides=array<vec2f,6>(
    vec2f(0.754877666,0.569840291),vec2f(0.819172513,0.671043606),
    vec2f(0.414213562,0.732050808),vec2f(0.236067977,0.645751311),
    vec2f(0.316624790,0.605551275),vec2f(0.123105626,0.358898944));
  let step=strides[dim];
  return fract(jitter+f32(s)*step);
}

fn disk(r:vec2f) -> vec2f {
  let a=6.283185307*r.x;
  return sqrt(r.y)*vec2f(cos(a),sin(a));
}

fn solar(pixel:u32,s:u32,dim:u32)->vec3f {
  let r=disk(sequence(pixel,s,dim))*cam.sun.w;
  return normalize(basis(cam.sun.xyz)*vec3f(r,1.));
}

fn gather(primary:Receiver,pixel:u32,s:u32) -> vec4f {
  let source=solar(pixel,s,0u);
  let direct=shadow(primary.p+primary.n*primary.lift,source);
  var power=vec3f(1.);
  var sum=vec3f(0.);
  var point=primary;
  for(var bounce=0u;bounce<=cam.size.w;bounce++) {
    let r=sequence(pixel,s,1u+2u*bounce);
    // Cosine PDF cancels the Lambert cosine and 1/pi factors.
    let d=basis(point.n)*vec3f(disk(r),sqrt(1.-r.y));
    let hit=intersect(point.p,d,0.00006,60000.,false);
    if(hit.id==MISS) {
      if(d.y>0.) { sum+=power*skyLight(d); }
      break;
    }
    if(bounce==cam.size.w) { break; }
    if(bounce==0u) { power*=cam.key.w; }
    power*=unpack4x8unorm(faces[hit.id].w).rgb;
    point=surface(d,hit);
    // The sky excludes the solar disc. Explicitly sample that light at
    // each bounce without counting the same emissive path twice.
    let light=solar(pixel,s,2u+2u*bounce);
    let nl=dot(point.n,light);
    if(nl>0.) {
      sum+=power*cam.key.xyz*nl*shadow(point.p+point.n*point.lift,light);
    }
  }
  return vec4f(sum,direct);
}

@compute @workgroup_size(8,8)
fn transport(@builtin(global_invocation_id) gid:vec3u) {
  if(gid.x>=cam.size.x || gid.y>=cam.work.w) { return; }
  let xy=gid.xy+vec2u(0u,cam.work.z);
  let i=xy.y*cam.size.x+xy.x;
  if(cam.work.x==0u) {
    let ndc=(vec2f(xy)+0.5)/vec2f(cam.size.xy)*vec2f(2.,-2.)+vec2f(-1.,1.);
    let d=normalize(cam.forward.xyz+ndc.x*cam.right.xyz+ndc.y*cam.up.xyz);
    let hit=intersect(vec3f(0.),d,cam.forward.w/dot(cam.forward.xyz,d),60000.,false);
    if(hit.id==MISS) {
      receivers[i]=Receiver(vec3f(0.),-1.,vec3f(0.),0.);
      accum[i]=vec4f(0.);
      return;
    }
    receivers[i]=surface(d,hit);
    accum[i]=vec4f(0.);
  }
  let primary=receivers[i];
  if(primary.distance<0.) { return; }
  var sum=accum[i];
  for(var s=cam.work.x;s<cam.work.x+cam.work.y;s++) {
    sum+=gather(primary,i,s);
  }
  accum[i]=sum;
}

// Edge-aware reconstruction is applied to indirect light only. Small
// hard contact shadows and the exact sun penumbra remain unfiltered.
@compute @workgroup_size(8,8)
fn resolve(@builtin(global_invocation_id) gid:vec3u) {
  if(any(gid.xy>=cam.size.xy)) { return; }
  let i=gid.y*cam.size.x+gid.x;
  let center=receivers[i];
  if(center.distance<0.) { image[i]=vec4f(0.,0.,0.,-1.); return; }
  let radius=max(0.0006,center.distance*cam.up.w);
  var sum=vec3f(0.);
  var weights=0.;
  for(var j=-2;j<=2;j++) {
    for(var k=-2;k<=2;k++) {
      let xy=vec2i(gid.xy)+vec2i(k,j);
      if(any(xy<vec2i(0)) || any(xy>=vec2i(cam.size.xy))) { continue; }
      let at=u32(xy.y)*cam.size.x+u32(xy.x);
      let other=receivers[at];
      if(other.distance<=0.) { continue; }
      let diff=other.p-center.p;
      let plane=abs(dot(diff,center.n))/radius;
      let w=exp2(-0.33*f32(j*j+k*k)-plane*1.5-length(diff)/radius*0.14)
        *pow(max(0.,dot(center.n,other.n)),12.);
      sum+=accum[at].xyz*w;
      weights+=w;
    }
  }
  image[i]=vec4f(sum/max(weights,1.e-5),accum[i].w)/f32(cam.size.z);
}
