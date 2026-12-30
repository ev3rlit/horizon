import { correspondence } from './temporal'

/** Bitset of reasons a bilinear tap was rejected. A surviving partial
 * footprint can have both nonzero bits and an age greater than one. */
export const rejection = {
  reset: 1,
  reactive: 2,
  outside: 4,
  missing: 8,
  identity: 16,
  depth: 32,
  normal: 64,
  emission: 128,
  limited: 256,
} as const

// The web backends bind different storage but execute the same estimator.
// signal.e.a stores the current contribution to the displayed D/I estimate.
// signal.d/i.a store second moments before any spatial filter.
export const records = `
struct Signal { e:vec4f, d:vec4f, i:vec4f }
struct Prior { d:vec4f, i:vec4f, age:f32, support:f32, reason:i32 }
struct Estimate { signal:Signal, tag:vec4f, variance:vec2f }
`

export const estimator = `
fn luma(v:vec3f)->f32 { return dot(v,vec3f(0.2126,0.7152,0.0722)); }
fn valueAt(p:vec2i)->vec2f { return vec2f(luma(currentD(p)),luma(currentI(p))); }
fn outside(p:vec2f)->bool {
  return p.x<0.0 || p.y<0.0 || p.x>params(0).x-1.0 || p.y>params(0).y-1.0;
}
fn mismatch(id:vec2f,n:vec4f,other:vec2f,m:vec4f,expected:f32)->i32 {
  if(id.x<0.0){ return ${rejection.missing}; }
  if(id.x!=other.x || id.y!=other.y){ return ${rejection.identity}; }
  if(expected<=0.0 || abs(m.w-expected)>max(${correspondence.absoluteDepth},expected*${correspondence.relativeDepth})){ return ${rejection.depth}; }
  if(dot(n.xyz,m.xyz)<${correspondence.normal}){ return ${rejection.normal}; }
  return 0;
}
fn reproject(p:vec2i,n:vec4f,id:vec2f,e:vec3f)->Prior {
  var prior:Prior=Prior(vec4f(0.0),vec4f(0.0),0.0,0.0,0);
  if(params(0).w==0.0){ prior.reason=${rejection.reset}; return prior; }
  if(params(1).z>0.0 && reactiveAt(p)){ prior.reason=${rejection.reactive}; return prior; }
  if(id.x<0.0){ prior.reason=${rejection.missing}; return prior; }
  var expected:f32=n.w;
  // Central first-hit positions remove path jitter before projection. Both
  // grids use pixel centres, so the origin of the first texel is (0.5,0.5).
  var pos:vec2f=vec2f(p);
  if(params(1).x==0.0){
    var delta:vec3f=worldAt(p)-params(3).xyz;
    var z:f32=dot(delta,params(6).xyz);
    var ortho:bool=params(5).w>0.0;
    if(z<=params(3).w || (ortho && z>params(6).w)){ prior.reason=${rejection.outside}; return prior; }
    var k:f32=params(4).w;
    expected=z;
    if(!ortho){ k/=z; expected=length(delta); }
    pos=0.5*(params(0).xy-vec2f(1.0))+vec2f(dot(delta,params(4).xyz),-dot(delta,params(5).xyz))*k;
    if(outside(pos)){ prior.reason=${rejection.outside}; return prior; }
  }
  for(var j:i32=0;j<4;j++){
    var q:vec2i=vec2i(floor(pos))+vec2i(j&1,j>>1u);
    var c:vec2f=vec2f(1.0)-abs(pos-vec2f(q));
    var w:f32=c.x*c.y;
    if(w<=0.0){ continue; }
    var tag:vec4f=previousTag(q);
    var reason:i32=mismatch(id,n,tag.xy,previousNormal(q),expected);
    if(reason!=0){ prior.reason=prior.reason|reason; continue; }
    var old:Signal=previousLight(q);
    if(params(1).x==0.0 || params(1).y>0.0){
      var change:vec3f=abs(e-old.e.rgb);
      if(max(max(change.x,change.y),change.z)>0.0){
        prior.reason=prior.reason|${rejection.emission};
        continue;
      }
    }
    prior.d+=w*old.d;
    prior.i+=w*old.i;
    prior.age+=w*tag.z;
    prior.support+=w;
  }
  if(prior.support>0.0){
    prior.d/=prior.support;
    prior.i/=prior.support;
    prior.age=max(1.0,floor(prior.age/prior.support+0.5));
  }
  return prior;
}
fn accumulate(old:vec4f,rgb:vec3f,ceiling:f32,limitOld:bool,weight:f32)->vec4f {
  var y:f32=luma(rgb);
  var prevY:f32=luma(old.rgb);
  var scale:f32=1.0;
  if(limitOld && prevY>ceiling && prevY>0.0){ scale=ceiling/prevY; }
  return old*vec4f(vec3f(scale),scale*scale)*(1.0-weight)+vec4f(rgb,y*y)*weight;
}
fn estimate(p:vec2i)->Estimate {
  var n:vec4f=normalAt(p);
  var id:vec2f=tagAt(p);
  var e:vec3f=currentE(p);
  var prior:Prior=reproject(p,n,id,e);
  var mean:vec2f=valueAt(p);
  var m2:vec2f=vec2f(0.0);
  var count:f32=1.0;
  var across:vec2f=vec2f(0.0);
  var along:vec2f=vec2f(0.0);
  var edge:bool=false;
  if(id.x>=0.0){
    for(var y:i32=-1;y<=1;y++){
      for(var x:i32=-1;x<=1;x++){
        var q:vec2i=p+vec2i(x,y);
        if((x==0 && y==0) || outside(vec2f(q))){continue;}
        if(mismatch(id,n,tagAt(q),normalAt(q),n.w)!=0){ edge=true; continue; }
        var v:vec2f=valueAt(q);
        if(x!=0){ across=max(across,abs(v-valueAt(vec2i(p.x,q.y)))); }
        if(y!=0){ along=max(along,abs(v-valueAt(vec2i(q.x,p.y)))); }
        count+=1.0;
        var delta:vec2f=v-mean;
        mean+=delta/count;
        m2+=delta*(v-mean);
      }
    }
  }
  var localVar:vec2f=max(vec2f(0.0),m2/max(1.0,count-1.0));
  var noise:vec2f=localVar;
  if(count>=4.0){
    if(across.x==0.0 || along.x==0.0){noise.x=0.0;}
    if(across.y==0.0 || along.y==0.0){noise.y=0.0;}
  }
  var h:f32=min(prior.age+1.0,max(1.0,params(0).z));
  // Native resolve changes the weight of this one accepted history. It does
  // not jitter again, sample a second history or touch the current emission.
  if(params(1).y>0.0 && (edge || prior.support<${correspondence.support}) && h>${correspondence.edgeAge}.0){
    h=${correspondence.edgeAge}.0;
    prior.reason=prior.reason|${rejection.limited};
  }
  var credit:f32=1.0/h;
  var high:vec2f=mean+3.0*sqrt(localVar);
  var limitOld:bool=params(1).x==0.0 && count>1.0;
  var d:vec4f=accumulate(prior.d,currentD(p),high.x,limitOld,credit);
  var i:vec4f=accumulate(prior.i,currentI(p),high.y,limitOld,credit);
  if(params(1).w>0.0){
    // Only a frozen view averages independent spatial estimates. Keep the
    // raw moments above so switching back to motion never refilters history.
    credit=1.0;
    if(h>1.0 && params(2).x>0.0){
      var age:f32=floor(1.0/previousLight(p).e.w+0.5);
      credit=1.0/min(h,age+1.0);
    }
  }else if(h>1.0){
    var lum:vec2f=vec2f(luma(d.rgb),luma(i.rgb));
    var variance:vec2f=max(vec2f(0.0),vec2f(d.w,i.w)-lum*lum)/(h-1.0);
    if(h<4.0){ variance=max(variance,noise/h); }
    noise=variance;
  }
  return Estimate(Signal(vec4f(e,credit),d,i),vec4f(id,h,f32(prior.reason)),noise);
}
`

// Lower only typed declarations and casts in the common arithmetic subset,
// keeping all thresholds, variance expressions and rejection paths identical.
export function glslEstimator(source: string) {
  const fields = (s: string) => s.replace(/(\w+):(\w+)/g, '$2 $1')
  return source
    .replace(
      /struct (\w+) \{([^}]+)\}/g,
      (_, name, body) => 'struct ' + name + ' {' + fields(body).replaceAll(',', ';') + ';};',
    )
    .replace(
      /fn (\w+)\((.*?)\)->(\w+)/g,
      (_, name, args, ret) => ret + ' ' + name + '(' + fields(args) + ')',
    )
    .replace(/var (\w+):(\w+)/g, '$2 $1')
    .replace(/\bi32\b/g, 'int')
    .replace(/\bf32\b/g, 'float')
    .replace(/\bvec([234])([fi])\b/g, (_, size, type) => (type === 'i' ? 'i' : '') + 'vec' + size)
}
