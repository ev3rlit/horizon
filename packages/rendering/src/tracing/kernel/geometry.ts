// Geometry addresses and strides live in tracing/packing. A local ray is never
// normalized after inverse scaling, so every hit distance remains in metres.
export const attributes = `
fn attributesAt(hit:Hit)->At {
  var q:vec4f=sceneAt(hit.row+1);
  var mesh:vec4f=sceneAt(hit.row);
  var inv:vec4f=sceneAt(hit.row+2);
  var tri:vec3i=vec3i(meshAt(hit.face).xyz);
  var a:vec3f=meshAt(tri.x).xyz;
  var b:vec3f=meshAt(tri.y).xyz;
  var c:vec3f=meshAt(tri.z).xyz;
  var na:vec4f=meshAt(tri.x+1);
  var nb:vec4f=meshAt(tri.y+1);
  var nc:vec4f=meshAt(tri.z+1);
  var ra:vec4f=meshAt(tri.x+2);
  var rb:vec4f=meshAt(tri.y+2);
  var rc:vec4f=meshAt(tri.z+2);
  var w:f32=1.0-hit.uv.x-hit.uv.y;
  var nr:vec4f=na*w+nb*hit.uv.x+nc*hit.uv.y;
  var rr:vec4f=ra*w+rb*hit.uv.x+rc*hit.uv.y;
  var local:vec3f=a*w+b*hit.uv.x+c*hit.uv.y;
  var geo:vec3f=normalize(rotateBy(q,cross(b-a,c-a)*inv.xyz));
  var normal:vec3f=geo;
  if(dot(nr.xyz,nr.xyz)>0.0){normal=normalize(rotateBy(q,nr.xyz*inv.xyz));}
  if(dot(normal,geo)<0.0){normal= -normal;}
  var dx:vec3f=(b-a)/inv.xyz;
  var dy:vec3f=(c-a)/inv.xyz;
  var l:vec2f=vec2f(nb.w-na.w,rb.w-ra.w);
  var r:vec2f=vec2f(nc.w-na.w,rc.w-ra.w);
  var det:vec3f=cross(dx,dy);
  var rate:f32=sqrt(max(0.0,(dot(l,l)*dot(dy,dy)+dot(r,r)*dot(dx,dx)-2.0*dot(l,r)*dot(dx,dy))/max(1e-30,dot(det,det))));
  return At(mesh.xyz+rotateBy(q,local/inv.xyz),geo,normal,rr.xyz,vec2f(nr.w,rr.w),rate,hit.row,i32(inv.w));
}
fn edgeM(h:At)->f32 {
  var border:vec4f=meshAt(i32(sceneAt(h.row).w)-1);
  var dist2:f32=1e30;
  for(var i:i32=0;i<i32(border.y);i++){
    var k:i32=i32(border.x)+2*i;
    var a:vec4f=meshAt(k);
    var d:vec3f=meshAt(k+1).xyz;
    var p:vec3f=h.rest-a.xyz;
    var delta:vec3f=p-d*sat(dot(p,d)/a.w);
    dist2=min(dist2,dot(delta,delta));
  }
  return sqrt(dist2);
}
fn oriented(h:At,d:vec3f)->vec3f {
  var n:vec3f=h.normal;
  var g:vec3f=h.geometric;
  if(dot(g,d)>=0.0){n= -n;g= -g;}
  if(dot(n,d)>=0.0){n=g;}
  return n;
}
`

// A non-empty leaf has a positive count and a branch has a positive right address.
// Zero in the second word therefore encodes a miss even for a negative clip distance.
// The pending stack stores addresses only. Test a postponed sibling again against
// the then-current closest *accepted* hit, including the same conservative margin.
type Level = 'mesh' | 'scene'
function bounds(level: Level) {
  return `
fn ${level}Node(node:i32,p:vec3f,idir:vec3f,lo:f32,hi:f32)->vec3f {
  var low:vec4f=${level}At(node);
  var high:vec4f=${level}At(node+1);
  return slab(low,high,p,idir,lo,hi);
}
`
}
// Stop the inner loop at a live leaf. Neighbouring rays can then enter the
// mesh or triangle loop together even if they crossed different branch counts.
// No barriers: shadow rays and exhausted stacks still finish independently.
function walk(level: Level, root: string, leaf: string) {
  const origin = level === 'mesh' ? 'p' : 'ray.origin'
  const read = (node: string) => `${level}Node(${node},${origin},idir,ray.lo,hit.t)`
  return `
  var todo:array<i32,32>;
  var top:i32=0;
  var cursor:vec3f=${read(root)};
  while(true){
    while(cursor.x>=0.0){
      if(cursor.y>0.0){
        var left:vec3f=${read('i32(cursor.x)')};
        var right:vec3f=${read('i32(cursor.y)')};
        if(left.y>0.0 || right.y>0.0){
          var leftFirst:bool=right.y==0.0 || (left.y>0.0 && left.z<=right.z);
          if(left.y>0.0 && right.y>0.0){
            if(top>=32){fault=1.0;return hit;}
            var later:i32=i32(cursor.x);
            if(leftFirst){later=i32(cursor.y);}
            todo[top]=later;
            top++;
          }
          cursor=right;
          if(leftFirst){cursor=left;}
          continue;
        }
      }
      if(top==0){return hit;}
      top--;
      cursor=${read('todo[top]')};
    }
${leaf}
    if(top==0){break;}
    top--;
    cursor=${read('todo[top]')};
  }
  return hit;
`
}

const triangles = `
        for(var i:i32=0;i<i32(cursor.y);i++){
          var face:i32=i32(-cursor.x)-1+i;
          var t:vec3f=triangleHit(face,p,d,z,x,y,k,both);
          if(!(t.z>=ray.lo && t.z<ray.hi && t.z<=hit.t)){continue;}
          if(t.z==hit.t && hit.row>=0){
            var prior:f32=sceneAt(hit.row+3).x;
            var current:f32=sceneAt(row+3).x;
            if(prior<current || (prior==current && meshAt(hit.face).w<=meshAt(face).w)){continue;}
          }
          var candidate:Hit=Hit(row,face,t.xy,t.z);
          if(masked(i32(inv.w))){
            var h:At=attributesAt(candidate);
            if(!passes(h,footprint(ray,h.geometric,t.z,primary))){continue;}
          }
          hit=candidate;
          if(anyHit){return hit;}
        }
`
const placements = `
        for(var j:i32=0;j<i32(cursor.y);j++){
          var row:i32=i32(-cursor.x)-1+4*j;
          if(shadow && sceneAt(row+3).w==0.0){continue;}
          hit=meshHit(ray,row,hit,primary,anyHit);
          if(anyHit && hit.row>=0){return hit;}
        }
`

// Project onto the dominant axis. Shared edges use the same pair of products
// with reversed sign. Apply coverage before shortening the search interval.
export const traversal = `
fn reciprocal(d:vec3f)->vec3f {
  return (step(vec3f(0.0),d)*2.0-vec3f(1.0))/max(abs(d),vec3f(1e-30));
}
fn slab(lo:vec4f,hi:vec4f,p:vec3f,inv:vec3f,nearT:f32,farT:f32)->vec3f {
  var s:vec3f=(lo.xyz-p)*inv;
  var t:vec3f=(hi.xyz-p)*inv;
  // A slab entry and an incumbent triangle use different f32 transforms.
  // Widen the traversal test only. Never move a surface or its ray interval.
  var limit:f32=farT+0.00000762939453125*max(1.0,abs(farT));
  var enter:f32=max(nearT,peak(min(s,t)));
  if(enter<=min(limit,-peak(-max(s,t)))){return vec3f(lo.w,hi.w,enter);}
  return vec3f(0.0);
}
${bounds('mesh')}
${bounds('scene')}
fn triangleHit(face:i32,p:vec3f,d:vec3f,z:i32,x:i32,y:i32,k:vec2f,both:bool)->vec3f {
  var tri:vec3i=vec3i(meshAt(face).xyz);
  var a:vec3f=meshAt(tri.x).xyz-p;
  var b:vec3f=meshAt(tri.y).xyz-p;
  var c:vec3f=meshAt(tri.z).xyz-p;
  var u:vec2f=vec2f(a[x],a[y])-a[z]*k;
  var v:vec2f=vec2f(b[x],b[y])-b[z]*k;
  var w:vec2f=vec2f(c[x],c[y])-c[z]*k;
  var bary:vec3f=vec3f(v.x*w.y-v.y*w.x,w.x*u.y-w.y*u.x,u.x*v.y-u.y*v.x);
  var det:f32=bary.x+bary.y+bary.z;
  if(det==0.0 || (!both && det*d[z]>=0.0) || (peak(bary)>0.0 && peak(-bary)>0.0)){return vec3f(0.0,0.0,-1.0);}
  return vec3f(bary.yz/det,dot(bary,vec3f(a[z],b[z],c[z]))/(d[z]*det));
}
fn meshHit(ray:Ray,row:i32,prev:Hit,primary:bool,anyHit:bool)->Hit {
  var placement:vec4f=sceneAt(row);
  var q:vec4f=sceneAt(row+1);
  var inv:vec4f=sceneAt(row+2);
  var qi:vec4f=vec4f(-q.xyz,q.w);
  var p:vec3f=rotateBy(qi,ray.origin-placement.xyz)*inv.xyz;
  var d:vec3f=rotateBy(qi,ray.dir)*inv.xyz;
  var idir:vec3f=reciprocal(d);
  var both:bool=twoSided(i32(inv.w));
  var z:i32=2;
  if(abs(d.x)>abs(d.y) && abs(d.x)>abs(d.z)){z=0;}else if(abs(d.y)>abs(d.z)){z=1;}
  var x:i32=(z+1)%3;
  var y:i32=(z+2)%3;
  var k:vec2f=vec2f(d[x],d[y])/d[z];
  var hit:Hit=prev;
${walk('mesh', 'i32(placement.w)', triangles)}
}
fn closest(ray:Ray,primary:bool,shadow:bool,anyHit:bool)->Hit {
  var hit:Hit=Hit(-1,-1,vec2f(0.0),ray.hi);
  var root:i32=i32(sceneAt(0).x);
  if(root<0){return hit;}
  var idir:vec3f=reciprocal(ray.dir);
${walk('scene', 'root', placements)}
}
`

// With a fractional sheet, the random address depends on the number of
// already passed sheets, never on BVH traversal order. A shadow ray must
// therefore also find the nearest candidate before testing coverage.
export const coverage = (partial: boolean) => `
fn nearest(ray:Ray,primary:bool,shadow:bool,address:u32,depth:u32,central:bool)->Hit {
  ${
    partial
      ? `
  var segment:Ray=ray;
  var sheet:u32=0u;
  while(segment.lo<segment.hi){
    var hit:Hit=closest(segment,primary,shadow,false);
    if(hit.row<0 || alphaCut(i32(sceneAt(hit.row+2).w))>=0.0){return hit;}
    var h:At=attributesAt(hit);
    var m:Coat=shade(h,footprint(segment,h.geometric,hit.t,primary));
    if(central){
      if(m.alpha>=0.5){return hit;}
    }else{
      var dim:u32=11u;
      if(shadow){dim=13u;}
      if(uniformAt(fmix(fmix(address^depth)^sheet),dim)<m.alpha){return hit;}
    }
    segment.lo=hit.t+max(0.000001*abs(hit.t),0.000001*max(1.0,peak(abs(h.position))));
    sheet++;
  }
  return Hit(-1,-1,vec2f(0.0),ray.hi);
  `
      : 'return closest(ray,primary,shadow,shadow);'
  }
}
`
