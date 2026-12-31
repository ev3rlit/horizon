// Solid-angle densities include the probability of selecting this light within
// its group. A delta source is exempt from the competing BSDF strategy.
export const lights = `
struct Source { dir:vec3f, energy:vec3f, t:f32, pdf:f32, delta:bool }
fn mis(a:f32,b:f32)->f32 {
  if(a<=0.0){return 0.0;}
  return 1.0/(1.0+sq(b/a));
}
fn sky(dir:vec3f)->vec3f {
  return mix(sceneAt(6).xyz,sceneAt(7).xyz,max(dir.y,0.0));
}
fn falloff(r2:f32,rangeM:f32)->f32 {
  return sq(sat(1.0-sq(max(0.0001,r2)/sq(rangeM))));
}
fn environment(d:vec3f,prev:f32)->vec3f {
  var mass:vec3f=sceneAt(9).xyz;
  var rgb:vec3f=sky(d);
  if(prev>0.0){rgb*=mis(prev,mass.x/12.56637061436);}
  for(var i:i32=0;i<i32(sceneAt(10).x);i++){
    var k:i32=i32(sceneAt(0).y)+i*5;
    var lamp:vec4f=sceneAt(k);
    if(lamp.w!=0.0){continue;}
    var axis:vec4f=sceneAt(k+2);
    var pdf:f32=sceneAt(k+3).w;
    if(pdf>0.0 && dot(d,axis.xyz)>=axis.w){
      var w:f32=1.0;
      if(prev>0.0){w=mis(prev,mass.y*pdf);}
      rgb+=lamp.xyz*w;
    }
  }
  return rgb;
}
fn panel(ray:Ray)->vec2f {
  var found:vec2f=vec2f(-1.0,ray.hi);
  for(var i:i32=0;i<i32(sceneAt(10).x);i++){
    var k:i32=i32(sceneAt(0).y)+i*5;
    if(sceneAt(k).w!=3.0){continue;}
    var n:vec3f=sceneAt(k+2).xyz;
    var cosine:f32= -dot(n,ray.dir);
    if(cosine<=0.0){continue;}
    var rel:vec3f=ray.origin-sceneAt(k+1).xyz;
    var t:f32=dot(n,rel)/cosine;
    if(t<ray.lo || t>=found.y){continue;}
    var uv:vec3f=rel+ray.dir*t;
    var right:vec4f=sceneAt(k+3);
    var up:vec4f=sceneAt(k+4);
    if(abs(dot(uv,right.xyz))<=0.5*right.w && abs(dot(uv,up.xyz))<=0.5*up.w){
      found=vec2f(f32(k),t);
    }
  }
  return found;
}
fn fromPanel(ray:Ray,k:i32,prev:f32)->vec3f {
  var center:vec4f=sceneAt(k+1);
  var offset:vec3f=center.xyz-ray.origin;
  var e:vec3f=sceneAt(k).xyz*falloff(dot(offset,offset),center.w);
  if(prev<=0.0){return e;}
  var density:f32=sceneAt(9).y*sq(ray.hi)/(sceneAt(k+3).w*sceneAt(k+4).w*(-dot(sceneAt(k+2).xyz,ray.dir)));
  return e*mis(prev,density);
}
fn sourceAt(p:vec3f,key:u32,width:f32,spread:f32)->Source {
  var dark:Source=Source(vec3f(0.0),vec3f(0.0),1e30,0.0,false);
  var weights:vec4f=sceneAt(8);
  if(weights.w<=0.0){return dark;}
  var mass:vec3f=sceneAt(9).xyz;
  var u:f32=uniformAt(key,4u)*weights.w;
  var a:f32=uniformAt(key,6u);
  var b:f32=uniformAt(key,7u);
  if(u<weights.x){
    var d:vec3f=around(vec3f(0.0,1.0,0.0),2.0*a-1.0,b);
    return Source(d,sky(d),1e30,mass.x/12.56637061436,false);
  }
  if(u<weights.x+weights.y){
    var count:i32=i32(sceneAt(10).x);
    var k:i32=i32(sceneAt(0).y)+5*min(count-1,i32((u-weights.x)*f32(count)/weights.y));
    var lamp:vec4f=sceneAt(k);
    var center:vec4f=sceneAt(k+1);
    var axis:vec4f=sceneAt(k+2);
    var right:vec4f=sceneAt(k+3);
    if(lamp.w==0.0){
      if(right.w==0.0){return Source(axis.xyz,lamp.xyz,1e30,mass.y,true);}
      return Source(around(axis.xyz,1.0-(1.0-axis.w)*a,b),lamp.xyz,1e30,mass.y*right.w,false);
    }
    var offset:vec3f=center.xyz-p;
    var energy:vec3f=lamp.xyz*falloff(dot(offset,offset),center.w);
    if(lamp.w==3.0){
      var up:vec4f=sceneAt(k+4);
      offset+=right.xyz*((a-0.5)*right.w)+up.xyz*((b-0.5)*up.w);
      var t:f32=length(offset);
      if(t<=0.0){return dark;}
      var cosine:f32= -dot(offset/t,axis.xyz);
      if(cosine<=0.0){return dark;}
      return Source(offset/t,energy,t,mass.y*sq(t)/(right.w*up.w*cosine),false);
    }
    var r2:f32=dot(offset,offset);
    if(r2<=0.0 || r2>=sq(center.w)){return dark;}
    var d:vec3f=offset/sqrt(r2);
    if(lamp.w==2.0){energy*=sq(sat((-dot(d,axis.xyz)-axis.w)/max(0.0001,right.w-axis.w)));}
    return Source(d,energy/max(0.0001,r2),sqrt(r2),mass.y,true);
  }
  if(weights.z<=0.0){return dark;}
  var count:i32=i32(sceneAt(10).y);
  var id:i32=min(count-1,i32((u-weights.x-weights.y)*f32(count)/weights.z));
  var obj:vec4f=sceneAt(i32(sceneAt(0).z)+max(id,0));
  var cutoff:f32=uniformAt(key,5u)*obj.w;
  var lo:i32=i32(obj.y);
  var hi:i32=lo+i32(obj.z)-1;
  while(lo<hi){
    var mid:i32=lo+(hi-lo)/2;
    if(cutoff<sceneAt(mid).x){hi=mid;}else{lo=mid+1;}
  }
  var h:At=attributesAt(Hit(i32(obj.x),i32(sceneAt(lo).y),sqrt(a)*vec2f(1.0-b,b),0.0));
  var delta:vec3f=h.position-p;
  var d:f32=length(delta);
  if(d<=0.0){return dark;}
  var cosine:f32= -dot(delta/d,h.geometric);
  if(cosine==0.0 || (cosine<0.0 && !twoSided(h.mat))){return dark;}
  var m:Coat=shade(h,(width+d*spread)/max(0.0001,abs(cosine)));
  var threshold:f32=alphaCut(h.mat);
  if(threshold<0.0){m.emission*=sat(m.alpha);}
  if(m.alpha<threshold || peak(m.emission)<=0.0){return dark;}
  return Source(delta/d,m.emission,d,mass.z*d*d/(obj.w*abs(cosine)),false);
}
`
