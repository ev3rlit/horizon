import type { VisibilityOptions } from '../reservoir'
import { reuse } from './reuse'

// Layer assignment is by path length. Light-sampled paths and BSDF-sampled
// paths of the same length meet in the same layer before the moment update.
export function transport(options: VisibilityOptions = {}) {
  const hooks = reuse(options)
  return `
${hooks.configuration}
struct Layers { e:vec3f, d:vec3f, i:vec3f }
fn evaluate(m:Coat,n:vec3f,v:vec3f,l:vec3f)->vec4f {
  var nl:f32=dot(n,l);
  var nv:f32=dot(n,v);
  if(nl<=0.0 || nv<=0.0){return vec4f(0.0);}
  var cosine:f32=nl/3.14159265359;
  if(sceneAt(9).w>0.0){return vec4f(m.base*cosine,cosine);}
  var h:vec3f=normalize(v+l);
  var nh:f32=min(1.0,dot(n,h));
  var vh:f32=min(1.0,dot(v,h));
  if(nh<=0.0 || vh<=0.0){return vec4f(0.0);}
  var a:f32=pow4(max(0.045,m.rough));
  var distribution:f32=a/(3.14159265359*sq((1.0-nh*nh)+a*nh*nh));
  var visible:f32=0.5/(nl*sqrt(a+(1.0-a)*nv*nv)+nv*sqrt(a+(1.0-a)*nl*nl));
  var f0:vec3f=mix(vec3f(0.04),m.base,m.metal);
  var fresnel:vec3f=mix(f0,vec3f(1.0),pow4(1.0-vh)*(1.0-vh));
  var pdf:f32=mix(cosine,distribution*nh/(4.0*vh),0.5*(1.0+m.metal));
  return vec4f(m.base*(cosine*(1.0-m.metal))*(vec3f(1.0)-fresnel)+fresnel*(nl*distribution*visible),pdf);
}
fn draw(glossy:bool,rough:f32,n:vec3f,v:vec3f,a:f32,b:f32)->vec3f {
  if(glossy){
    var h:vec3f=around(n,sqrt((1.0-a)/(1.0-a+pow4(max(0.045,rough))*a)),b);
    var vh:f32=dot(v,h);
    if(vh<=0.0){return -n;}
    return 2.0*vh*h-v;
  }
  var x:f32=2.0*a-1.0;
  var y:f32=2.0*b-1.0;
  if(x==0.0 && y==0.0){return n;}
  var r:f32=y;
  var t:f32=0.0;
  if(abs(x)>abs(y)){r=x;t=y/x;}else{t=2.0-x/y;}
  if(r<0.0){t+=4.0;}
  return around(n,sqrt(max(0.0,1.0-r*r)),t/8.0);
}
fn selectAddress(address:u32,primaryAddress:u32,depth:u32)->u32 {
  if(depth==0u){return primaryAddress;}
  return address;
}
fn spreadAt(glossy:bool,rough:f32,minimumSpread:f32)->f32 {
  var spread:f32=2.0;
  if(glossy){spread=2.0*tan(rough*rough*0.78539816339);}
  return max(spread,minimumSpread);
}
fn illuminate(p:vec3f,g:vec3f,n:vec3f,m:Coat,d:vec3f,width:f32,spread:f32,bias:f32,beta:vec3f,address:u32,key:u32,depth:u32)->vec4f {
  var light:Source=sourceAt(p,key,width,spread);
  if(light.pdf>0.0 && dot(light.dir,g)>0.0){
    var brdf:vec4f=evaluate(m,n,-d,light.dir);
    var bound:f32=light.t-max(bias,light.t*0.000002);
    if(brdf.w>0.0 && bound>bias){
      var shadow:Ray=Ray(p,light.dir,bias,bound,width,spread);
      if(panel(shadow).x<0.0){
        ${hooks.shadow}
        if(nearest(shadow,false,true,address,depth,false).row<0){
          var w:f32=1.0;
          if(!light.delta){w=mis(light.pdf,brdf.w);}
          return vec4f(light.energy*brdf.xyz*beta*(w/light.pdf),light.pdf);
        }
      }
    }
  }
  return vec4f(0.0,0.0,0.0,light.pdf);
}
fn path(pixel:vec2u,address:u32,primaryAddress:u32,limit:u32${hooks.signature})->Layers {
  var layers:Layers=Layers(vec3f(0.0),vec3f(0.0),vec3f(0.0));
  var ray:Ray=cameraRay(pixel,fmix(fmix(primaryAddress)),false);
  var beta:vec3f=vec3f(1.0);
  var prev:f32=0.0;
  for(var depth:u32=0u;depth<=limit;depth++){
    var rect:vec2f=panel(ray);
    ray.hi=rect.y;
    ${hooks.hit}
    var e:vec3f=vec3f(0.0);
    var h:At;
    var m:Coat;
    var width:f32=0.0;
    if(hit.row>=0){
      h=attributesAt(hit);
      width=footprint(ray,h.geometric,hit.t,depth==0u);
      m=shade(h,width);
      ${hooks.receiver}
      e=m.emission;
      var area:f32=sceneAt(hit.row+3).y;
      if(prev>0.0 && area>0.0 && peak(e)>0.0){
        var density:f32=sceneAt(9).z*sq(hit.t)/(area*max(1e-20,abs(dot(ray.dir,h.geometric))));
        e*=mis(prev,density);
      }
    }else if(rect.x>=0.0){
      e=fromPanel(ray,i32(rect.x),prev);
    }else{e=environment(ray.dir,prev);}
    if(depth==0u){layers.e=e;}else if(depth==1u){layers.d+=beta*e;}else{layers.i+=beta*e;}
    if(hit.row<0 || depth==limit){break;}
    var diffuse:bool=sceneAt(9).w>0.0;
    if(diffuse && peak(m.base)<=0.0){break;}
    var g:vec3f=h.geometric;
    if(dot(g,ray.dir)>=0.0){g= -g;}
    var n:vec3f=oriented(h,ray.dir);
    var key:u32=fmix(fmix(address^depth));
    var glossy:bool= !diffuse && uniformAt(key,8u)<0.5*(1.0+m.metal);
    var spread:f32=spreadAt(glossy,m.rough,ray.spread);
    var bias:f32=0.000001*max(1.0,peak(abs(h.position)));
    ${hooks.illuminate}{
      var lit:vec4f=illuminate(h.position,g,n,m,ray.dir,width,spread,bias,beta,address,key,depth);
      if(depth==0u){
        ${hooks.direct}
      }else{layers.i+=lit.xyz;}
    }
    var next:vec3f=draw(glossy,m.rough,n,-ray.dir,uniformAt(key,9u),uniformAt(key,10u));
    if(dot(next,g)<=0.0){break;}
    var response:vec4f=evaluate(m,n,-ray.dir,next);
    prev=response.w;
    if(prev<=0.0){break;}
    beta*=response.xyz/prev;
    if(peak(beta)<=0.0){break;}
    if(depth>=3u){
      var survive:f32=clamp(peak(beta),0.05,0.95);
      if(uniformAt(key,12u)>=survive){break;}
      beta/=survive;
    }
    ray=Ray(h.position+g*bias,next,bias,1e30,width,spread);
  }
  return layers;
}
fn integrate(pixel:vec2u,batch:vec4u)->Pixel {
  var size:vec4f=sceneAt(1);
  var sequence:u32=u32(size.z)+(u32(size.w)<<16u);
  var base:u32=fmix(fmix(sequence^pixel.x)^pixel.y);
  var cameraBase:u32=base;
  if(sceneAt(10).z>0.0){cameraBase=fmix(fmix(fmix(batch.w)^pixel.x)^pixel.y);}
  var weights:vec3f=vec3f(0.2126,0.7152,0.0722);
  var sumE:vec3f=vec3f(0.0);
  var sumD:vec4f=vec4f(0.0);
  var sumI:vec4f=vec4f(0.0);
  var sumY2:f32=0.0;
  ${hooks.guard}
  ${hooks.prepare}
  for(var i:u32=0u;i<batch.y;i++){
    var address:u32=fmix(base^(batch.x+i));
    var primaryAddress:u32=fmix(cameraBase^(batch.x+i));
    var layers:Layers=path(pixel,address,primaryAddress,batch.z${hooks.fresh});
    ${hooks.indirect}
    sumE+=layers.e;
    sumD+=vec4f(layers.d,sq(dot(weights,layers.d)));
    sumI+=vec4f(layers.i,sq(dot(weights,layers.i)));
    sumY2+=sq(dot(weights,layers.e+layers.d+layers.i));
  }
  return Pixel(vec4f(sumE,fault),sumD,sumI,vec4f(sumY2,0.0,0.0,0.0));
}
`
}

export const guides = `
fn integrate(pixel:vec2u,batch:vec4u)->Pixel {
  var ray:Ray=cameraRay(pixel,0u,true);
  ray.hi=panel(ray).y;
  var hit:Hit=nearest(ray,true,false,0u,0u,true);
  if(hit.row<0){return Pixel(vec4f(0.0),vec4f(0.0),vec4f(-1.0,-1.0,fault,0.0),vec4f(0.0));}
  var h:At=attributesAt(hit);
  var m:Coat=shade(h,footprint(ray,h.geometric,hit.t,true));
  return Pixel(vec4f(oriented(h,ray.dir),hit.t),vec4f(m.base,m.rough),vec4f(sceneAt(hit.row+3).x,f32(h.mat),fault,0.0),vec4f(h.position,0.0));
}
`
