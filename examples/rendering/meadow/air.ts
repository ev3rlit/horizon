import { drainage } from './watershed'
import { wgsl } from '@everlight/rendering'
export const common = wgsl`
fn hash2(p:vec2f)->f32 {
  var v=fract(p.xyx*vec3f(.1031,.103,.0973));
  v+=vec3f(dot(v,v.yzx+33.33));
  return fract((v.x+v.y)*v.z);
}
// The crown and the branch mesh use complementary, time-invariant samples.
fn threshold(p:vec2f)->f32 {
  let q=floor(p);
  return fract(52.982*fract(dot(q,vec2f(.06711,.00584))));
}
fn noise(p:vec2f)->f32 {
  let j=floor(p);
  let a=fract(p);
  let b=a*a*(3.-2.*a);
  return mix(mix(hash2(j),hash2(j+vec2f(1,0)),b.x),
    mix(hash2(j+vec2f(0,1)),hash2(j+1.),b.x),b.y);
}
fn swardNoise(xz:vec2f)->f32 {
  let u=vec2f(xz.x*.389+xz.y*.183,xz.y*.389-xz.x*.183);
  let a=noise(u*.819+29.5);
  return mix(a,noise(vec2f(xz.x*.31-xz.y*.457,xz.y*.31+xz.x*.457)+a*.86),.47);
}
fn fbm(p:vec2f)->f32 {
  var q=p;
  var gain=.516;
  var s=0.;
  for(var k=0;k<5;k++){
    s+=gain*noise(q);
    q=vec2f(1.54*q.x+1.31*q.y,1.54*q.y-1.31*q.x)+7.3;
    gain*=.51;
  }
  return s;
}
fn horizon(ray:vec3f)->vec3f {
  let haze=vec3f(.66,.643,.634)+vec3f(.145,.13,.093)*saturate(.36-ray.x);
  return mix(haze,vec3f(.71,.784,.801)+.052*saturate(-ray.x),smoothstep(-.035,.105,ray.y));
}
fn aerial(rgb:vec3f,rel:vec3f)->vec3f {
  let d=length(rel);
  let ray=rel/max(d,.001);
  let k=1.-exp(-d*(.00062+.00019*max(0.,-ray.x)));
  return mix(rgb,mix(vec3f(.485,.546,.62),horizon(ray),k),k);
}
`
// Reversed Z places the sky exactly at clear depth. Solid land and
// vegetation can reject the full cloud shader before it evaluates fBm.
const daylight = wgsl`
@vertex
fn vertex(@builtin(vertex_index) index:u32)->@builtin(position) vec4f {
  return vec4f(f32(index%2u)*4.-1.,f32(index/2u)*4.-1.,0.,1.);
}
fn illuminate(coords:vec4f)->Out{
  let uv=coords.xy/view.outputSize;
  let along=view.inverseViewProjection*vec4f(uv*vec2f(2,-2)+vec2f(-1,1),1.,1.);
  let ray=normalize(along.xyz)*vec3f(1,1,-1);
  let sun=normalize(vec3f(-1,.39,.225));
  let forward=max(0.,dot(ray,sun));
  let elevation=max(.0,ray.y);
  let blue=mix(vec3f(.267,.553,.748),vec3f(.077,.267,.533),smoothstep(.31,.92,elevation));
  var color=mix(horizon(ray),blue,smoothstep(.014,.501,elevation));
  let glare=pow(forward,3.8);
  // A broad warm aureole and a compact solar disc. The halo approaches
  // white smoothly even when the player looks straight into the light.
  color=mix(color,vec3f(.93,.858,.719),.48*glare);
  color=mix(color,vec3f(.982,.918,.793),.61*pow(forward,21.));
  color=mix(color,vec3f(1.,.978,.879),.95*pow(forward,326.));
  if(ray.y>.005){
    let p=ray.xz/(.025+elevation)*vec2f(1.58,3.52);
    let cirrus=fbm(p+fbm(p*.84)*.8);
    let cloud=smoothstep(.55,.88,cirrus)*smoothstep(0.,.07,elevation)*(.097+.082*glare);
    let lowBank=smoothstep(.641,.827,noise(p*1.91+6.)*.46+cirrus*.54)*
      (.3+.43*glare)*exp(-pow(abs(elevation-.064)*37.,2.));
    color=mix(color,vec3f(1.,.913,.824),cloud+lowBank);
  }
  let disc=1.-smoothstep(.000006,.000016,1.-forward);
  return Out(vec4f(mix(color,vec3f(1.),disc),surfaceId()));
}
`
export const sky =
  daylight +
  wgsl`
@fragment fn fragment(@builtin(position) coords:vec4f)->Out {return illuminate(coords);}
`
export const composeSky =
  daylight +
  wgsl`
@fragment
fn fragment(@builtin(position) coords:vec4f)->Out {
  if(u.cached>.5){return Out(textureLoad(daylight,vec2i(coords.xy),0));}
  return illuminate(coords);
}
`
export const landFunctions =
  drainage +
  wgsl`
fn soilHeight(p:vec2f)->f32 {
  return field(p).x+(noise(p*4.)-.5)*.012*(1.-smoothstep(2.,4.,length(p-u.eye.xz)));
}
fn clip(rel:vec3f)->vec4f {
  return view.viewProjection*vec4f(rel.x,rel.y,-rel.z,1.);
}
fn breeze(p:vec2f)->f32 {
  let t=u.eye.w;
  let flow=sin(dot(p,vec2f(.42,.17))-t*1.67+1.6*sin(p.y*.71+t*.8));
  return (.42+.47*flow+.17*sin(p.x*1.85+p.y*2.4-t*3.05)+.1*sin(p.y*5.+t*4.7))*u.facing.z;
}
// A cross-current drifts through the main wave. Crown poses use the same
// vector field on both sides of the transition from branches to impostors.
fn crossWind(p:vec2f,gust:f32)->f32 {
  let t=u.eye.w;
  let phase=dot(p,vec2f(-.093,.16))-.51*t;
  return gust*(.26+.43*sin(phase))+.12*u.facing.z*sin(.81*t+.9*p.x+.19*p.y);
}
fn branchWind(p:vec2f)->vec2f {
  let gust=breeze(p);
  return vec2f(gust,crossWind(p,gust))*.011;
}
`

const landVertex = wgsl`
struct LandOut {
  @builtin(position) position:vec4f,
  @location(0) rel:vec3f,
}
@vertex
fn vertex(@builtin(vertex_index) index:u32)->LandOut {
  let grid=vec2f(f32(index%385u),f32(index/385u))-192.;
  let axis=abs(grid);
  // One eighth metre cells around the eye line up with the survey knots.
  // Keep the outer extent at 5,164 m. Both joins have continuous slope.
  let close=min(axis,vec2f(32.));
  let mid=clamp(axis-32.,vec2f(0.),vec2f(32.));
  let far=max(axis-64.,vec2f(0.));
  let radial=close*.125+mid*(.125+.4375*mid/32.)+far*(1.+39.171875*(far/128.)*(far/128.));
  // Do not advance the entire horizon a metre when the eye crosses a knot.
  let aligned=floor(u.eye.xz*8.)*.125;
  let anchor=mix(aligned,u.eye.xz,smoothstep(vec2f(3.),vec2f(23.),radial));
  let p=anchor+sign(grid)*radial;
  let h=soilHeight(p);
  let rel=vec3f(p.x,h,p.y)-u.eye.xyz;
  return LandOut(clip(rel),rel);
}
`
export const occluder =
  landVertex +
  wgsl`
@fragment
fn fragment(in:LandOut)->Out {return Out(vec4f(0.));}
`
export const hills =
  landVertex +
  wgsl`
@fragment
fn fragment(in:LandOut)->Out {
  let p=in.rel.xz+u.eye.xz;
  let data=field(p);
  let d=length(in.rel);
  let scan=textureSample(aerialScan,tiled,p/54.).rgb;
  let over=textureSample(aerialScan,tiled,vec2f(p.y-p.x,p.x+p.y)/131.).rgb;
  let debris=textureSample(litter,tiled,p/4.2).rgb;
  let leaves=textureSample(ground,tiled,p/3.11).rgb;
  let fibrous=textureSample(ground,tiled,vec2f(p.x*.029+p.y*.016,p.y*.029-p.x*.016)).rgb;
  let slope=field(p+vec2f(1,0)).x-field(p-vec2f(1,0)).x;
  let light=clamp(.83+.43*slope,.43,1.27);
  let shadow=field(p+vec2f(-14.,3.)).x>data.x+5.6;
  let width=max(.05,length(fwidth(p)));
  let corn=swardNoise(p);
  let close=noise(p*5.64);
  let dense=fbm(p*.104);
  let dry=saturate(.135+data.z*.61+.41*(corn-.5)+.61*(dense-.5)+.27*(scan.b-.17));
  let warm=mix(vec3f(.335,.374,.186),vec3f(.763,.597,.331),dry);
  let sun=mix(vec3f(.51,.57,.61),vec3f(1.04,1.,.97),select(data.y,0.,shadow));
  let grit=dot(fibrous,vec3f(.27,.64,.09))-.48;
  let aerialTone=dot(scan+over,vec3f(.23,.19,.068))-.321;
  var groundcover=mix(leaves,debris,saturate(data.w*2.));
  if(d<2.7) {
    let knots=vec2f(p.x*.82-p.y*.57,p.x*.57+p.y*.82);
    let mip=clamp(log2(max(.001,d)*2114./view.outputSize.y),0.,3.);
    let fibres=textureSampleLevel(litter,tiled,knots/.61,mip).rgb;
    let roots=textureSampleLevel(ground,tiled,p/.48,mip).rgb;
    let grains=noise(p*670.)+.49*noise(p*213.)-.745;
    let clods=noise(knots*74.)+.22*noise(knots*251.);
    let side=noise(knots*74.+vec2f(.38,.12))+.22*noise(knots*251.+vec2f(.86,.4));
    let occlusion=.69+.47*smoothstep(.22,.9,clods);
    let mulch=mix(fibres,roots,.42-.24*data.w)*vec3f(.98,.921,.827)*
      (.99+.73*grains+.68*(side-clods))*occlusion;
    groundcover=mix(groundcover,mulch,.94*(1.-smoothstep(.39,2.7,d)));
  }
  let relief=dot(groundcover,vec3f(.37,.48,.15))-.48;
  let mottled=.85+.16*corn+.17*dense+(close-.5)*.37/(1.+width)+.97*aerialTone+.92*grit+.79*relief;
  var grass=warm*sun*mottled*light*(.94+.085*breeze(p));
  let carpet=d+32.*smoothstep(4.,21.,-in.rel.y);
  grass*=.37+.63*smoothstep(3.,49.,carpet);
  grass=mix(groundcover*sun*vec3f(.51,.48,.4),grass,smoothstep(7.,57.,carpet));
  let forest=mix(vec3f(.143,.146,.089),vec3f(.32,.301,.17),close);
  // The distant understory tint must not paint over resolved fallen leaves.
  grass=mix(grass,forest*light*mottled,saturate(data.w*1.6)*smoothstep(1.,6.,d));
  grass+=vec3f((hash2(floor(in.position.xy))-.5)*.047*smoothstep(32.,150.,d));
  if(d<35.){grass*=mix(.47+.71*lightGap(in.rel,.05),1.,smoothstep(12.,34.,d));}
  return Out(vec4f(aerial(grass,in.rel),surfaceId()));
}
`

// History is stored at the delivered size. Logarithmic depth in the spare
// channel detects disocclusion, while neighbourhood bounds reject moving tips.
export const develop = wgsl`
fn exposureAtEye(value:vec3f)->vec3f {
  return value*(1.+u.facing.w)/(vec3f(1.)+u.facing.w*value);
}
// Light the winning sample once, including distant crowns and grass aggregates.
// Project an overhead cloud field down the same solar vector as the casters.
fn lateLight(rgb:vec3f,ray:vec3f,distance:f32,skyPixel:bool)->vec3f {
  let sun=normalize(vec3f(-1.,.39,.225));
  let mu=max(0.,dot(ray,sun));
  let forward=mu*mu*mu*mu;
  let glow=forward*forward;
  let amber=vec3f(1.,.766,.456);
  if(skyPixel){
    let halo=glow*(.083+.28*glow*glow);
    return rgb+(1.-rgb)*amber*halo;
  }
  let rel=ray*distance;
  let worldPos=u.eye.xyz+rel;
  let plane=worldPos.xz-worldPos.y*(sun.xz/sun.y);
  let p=plane*vec2f(.0061,.0093)+vec2f(4.69,8.32);
  let cover=noise(p)*.68+noise(vec2f(p.x+p.y,p.y-p.x)*1.74+8.)*.32;
  let opening=smoothstep(.31,.66,cover);
  let skyLight=vec3f(.716,.799,.932);
  let beam=vec3f(1.30,1.166,.988);
  var lit=mix(skyLight,beam,opening);
  var mist=vec3f(0.);
  // The local map is snapped in sun space. Sample the line from the eye
  // only inside woodland, and stop at the first visible surface.
  if(u.facing.w>.012){
    let woods=smoothstep(.012,.27,u.facing.w);
    let reach=min(12.,distance);
    let start=sunPosition(vec3f(0.)).xyz;
    let stepRay=(lightPlane(ray*reach)-vec3f(0.,0.,.5))*.125;
    var gaps=0.;
    for(var i=0;i<8;i++){
      let s=start+stepRay*(f32(i)+.5);
      let edge=max(abs(s.x),abs(s.y));
      let v=textureSampleCompareLevel(sunMap,pcf,s.xy*vec2f(.5,-.5)+.5,s.z);
      gaps+=v*(1.-smoothstep(.76,.99,edge));
    }
    // The eye adapts under the canopy. Keep the cool skylight on shaded
    // bark, while sun-facing gaps warm both the leaf edges and the air.
    let stop=start+stepRay*8.;
    let inside=1.-smoothstep(.76,.99,max(abs(stop.x),abs(stop.y)));
    let direct=textureSampleCompareLevel(sunMap,pcf,stop.xy*vec2f(.5,-.5)+.5,stop.z+.00017);
    let flecks=inside*direct*(1.-smoothstep(9.,12.,distance));
    lit=mix(lit,vec3f(.857,.93,1.036)+amber*(.22*opening+.76*flecks),woods);
    mist=amber*woods*reach*((.0016+.003*forward)+gaps*.125*(.006+.028*forward));
  }
  let falloff=exp(-distance*.0019);
  let modulation=rgb*(lit-1.)*falloff;
  let air=(1.-exp(-distance*.006))*(.036+.25*glow);
  let rim=forward*(.035+.11*opening);
  let radiance=rgb+modulation+mist+(1.-rgb)*amber*(air+rim*falloff);
  // A gentle shoulder keeps highlights on individual blades separated.
  let excess=max(vec3f(0.),radiance-.78);
  return radiance-excess+excess/(1.+excess*3.8);
}
fn encodedDistance(z:f32)->f32 {return saturate(.22+log2(max(.03,z))*.059);}
fn kernel(id:vec3u)->Out {
  let size=view.outputSize;
  let uv=(vec2f(id.xy)+.5)/size;
  let center=textureLoad(exposure,vec2i(id.xy),0).rgb;
  let depth=textureLoad(zBuffer,vec2i(id.xy),0);
  let d=.67/size;
  let a=textureSampleLevel(exposure,glass,uv+d,0.).rgb;
  let b=textureSampleLevel(exposure,glass,uv-d,0.).rgb;
  let c=textureSampleLevel(exposure,glass,uv+d*vec2f(1,-1),0.).rgb;
  let e=textureSampleLevel(exposure,glass,uv+d*vec2f(-1,1),0.).rgb;
  let lens=1.-.246*dot(uv-.5,uv-.5);
  let low=exposureAtEye(min(center,min(min(a,b),min(c,e)))*lens);
  let high=exposureAtEye(max(center,max(max(a,b),max(c,e)))*lens);
  let grain=(hash2(vec2f(id.xy))-.5)*.009;
  // Reconstruct subpixel silhouettes from the native footprint. Leave
  // low-contrast fibre detail alone and filter along high-contrast edges.
  let neighborhood=(a+b+c+e)*.25;
  let luma=vec3f(.2126,.7152,.0722);
  let contrast=dot(high-low,luma);
  let diagonal=abs(vec2f(dot(a-b,luma),dot(c-e,luma)));
  let axis=mix((a+b)*.5,(c+e)*.5,diagonal.x/max(.0001,diagonal.x+diagonal.y));
  let edge=smoothstep(.085,.42,contrast);
  let spatial=mix(neighborhood,axis,.42*edge);
  let sampleColor=exposureAtEye(mix(center,spatial,.19+.42*edge)*lens);
  let z=view.near/max(.000001,depth);
  var fresh=sampleColor+grain;
  var boundsOffset=vec3f(0.);
  if(u.sunlight>.5){
    let nearPoint=view.inverseViewProjection*vec4f(uv*vec2f(2.,-2.)+vec2f(-1.,1.),1.,1.);
    let along=nearPoint.xyz*vec3f(1.,1.,-1.);
    let light=lateLight(sampleColor,normalize(along),z*length(along),depth==0.);
    boundsOffset=light-sampleColor;
    fresh=light+grain;
  }
  let stored=encodedDistance(z);
  var rgb=fresh;
  if(valid_history&&view.historyValid!=0u) {
    // An identical projection maps the pixel to itself exactly. In
    // particular, never blend two sky/leaf samples due to matrix roundoff.
    var before=uv;
    var expected=stored;
    var front=true;
    var last=vec4f(0.);
    if(u.stationary>.5){
      last=textureLoad(history,vec2i(id.xy),0);
    }else{
      let here=view.inverseViewProjection*vec4f(uv*vec2f(2,-2)+vec2f(-1,1),max(depth,.000001),1.);
      let then=view.previousViewProjection*vec4f(here.xyz/max(here.w,.000001),1.);
      before=(then.xy/max(.00001,then.w))*vec2f(.5,-.5)+.5;
      front=then.w>.0&&all(before>=vec2f(0.))&&all(before<=vec2f(1.));
      if(front){
        last=textureSampleLevel(history,glass,before,0.);
        expected=encodedDistance(then.w);
      }
    }
    if(front){
      let gap=abs(last.a-expected);
      let prior=clamp(last.rgb,low+boundsOffset-.012,high+boundsOffset+.012);
      let motion=length((uv-before)*size);
      let blend=(.72-.48*smoothstep(1.,18.,motion))*(1.-smoothstep(.004,.025,gap));
      rgb=mix(fresh,prior,blend*(1.-.72*smoothstep(.06,.35,length(last.rgb-prior))));
    }
  }
  return Out(vec4f(rgb,stored));
}
`
