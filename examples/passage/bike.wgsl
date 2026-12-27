// Dimensions in the moving frame of the skimmer. +Z points out of the jets.
// This is the inverse of the banked camera mount in bike.ts.
fn skAxes(v:vec3f)->vec3f {
  let cy=cos(bikeYaw());
  let sy=sin(bikeYaw());
  let cb=cos(bikeBank());
  let sb=sin(bikeBank());
  let across=v.x*cy+v.z*sy;
  let reverse=v.z*cy-v.x*sy;
  let cp=cos(bikePitch());
  let sp=sin(bikePitch());
  let height=v.y*cp+reverse*sp;
  return vec3f(across*cb-height*sb,across*sb+height*cb,reverse*cp-v.y*sp);
}
fn skBox(p:vec3f,b:vec3f,r:f32)->f32 {
  let q=abs(p)-b+r;
  return length(max(q,vec3f(0)))+min(max(q.x,max(q.y,q.z)),0.0)-r;
}
fn skLink(p:vec3f,a:vec3f,b:vec3f,r:f32)->f32 {
  let v=b-a;
  return length(p-a-v*saturate(dot(p-a,v)/dot(v,v)))-r;
}
fn skOval(p:vec3f,r:vec3f)->f32 {
  let scale=length(p/r);
  return scale*(scale-1.0)/max(length(p/(r*r)),.0001);
}
fn skPart(hit:vec2f,d:f32,id:f32)->vec2f {
  return select(hit,vec2f(d,id),d<hit.x);
}

// A narrow chassis with two suspended jet nacelles. The nose and tail
// share the same chamfer angle and interrupted ceramic heat shield.
fn skHull(q:vec3f)->vec2f {
  let keel=skBox(q-vec3f(0,.027,-.044),vec3f(.186,.204,.968),.099);
  let saddle=skBox(q-vec3f(0,.245,.166),vec3f(.163,.115,.448),.091);
  let crossbar=skLink(q,vec3f(.0,.463,-.72),vec3f(.391,.634,-.579),.026);
  var h=vec2f(min(min(keel,saddle),crossbar),0);
  if(q.z<.14){
    let bow=q-vec3f(0,.294,-.867);
    let panel=vec3f(bow.x,bow.y-.317*bow.z,bow.z+.317*bow.y);
    let cowling=max(skOval(panel,vec3f(.237,.242,.76)),
      max(.87*panel.x-.44*panel.y-.16,.95*panel.x-.23*panel.z-.232));
    h=skPart(h,cowling,1.0);
    let glass=panel-vec3f(0,.165,.166);
    let screen=vec3f(glass.x,glass.y-.49*glass.z,glass.z+.49*glass.y);
    let cowl=max(skOval(screen,vec3f(.166,.141,.422)),screen.z-.283);
    h=skPart(h,cowl,6.0);
    let intake=skOval(panel-vec3f(.162,.026,.153),vec3f(.066,.076,.248));
    let lever=skLink(q,vec3f(.217,.655,-.663),vec3f(.379,.689,-.675),.013);
    h=skPart(h,min(intake,lever),12.0);
    let skid=skOval(q-vec3f(.294,-.094,-1.08),vec3f(.095,.093,.565));
    let outrigger=skLink(q,vec3f(.116,.06,-.642),vec3f(.29,-.103,-.999),.063);
    h=skPart(h,min(skid,outrigger),0.0);
    let lamp=skBox(panel+vec3f(0,-.058,.722),vec3f(.063,.021,.014),.012);
    h=skPart(h,lamp,7.0);
  }
  if(q.z>-.24){
    let tail=q-vec3f(0,.276,.752);
    let taper=vec3f(tail.x,tail.y-.158*tail.z,tail.z+.158*tail.y);
    let shroud=max(skOval(taper,vec3f(.24,.118,.462)),taper.z-.332);
    h=skPart(h,max(shroud,taper.x+.26*taper.z-.232),1.0);
    h=skPart(h,skBox(taper-vec3f(0,.002,.326),vec3f(.142,.052,.023),.02),0.0);
    h=skPart(h,skBox(taper-vec3f(.073,.009,.352),vec3f(.046,.011,.007),.007),9.0);
    let stay=skLink(q,vec3f(.119,.032,.26),vec3f(.363,-.068,.536),.077);
    let peg=skBox(q-vec3f(.255,-.174,.04),vec3f(.139,.032,.108),.017);
    h=skPart(h,min(peg,stay),0.0);
    let pod=q-vec3f(.354,-.023,.79);
    let radius=length(pod.xy);
    let barrel=max(radius-.147,abs(pod.z)-.51);
    let heat=skOval(pod-vec3f(0,.034,-.131),vec3f(.181,.174,.456));
    let ring=max(abs(radius-.139)-.024,abs(pod.z-.469)-.073);
    let outer=max(abs(radius-.147)-.014,abs(pod.z-.26)-.067);
    let bore=max(.117-radius,pod.z-.393);
    h=skPart(h,min(max(barrel,bore),ring),0.0);
    h=skPart(h,outer,12.0);
    h=skPart(h,heat,1.0);
    let vane=pod-vec3f(.128,.114,.092);
    let fin=skBox(vec3f(vane.x-.33*vane.y,vane.y,vane.z-.79*vane.y),vec3f(.014,.172,.09),.009);
    h=skPart(h,fin*.74,10.0);
    let core=max(radius-.118,abs(pod.z-.416)-.012);
    h=skPart(h,core,7.0);
  }
  return h;
}
fn skShape(p:vec3f)->vec2f {
  return skHull(vec3f(abs(p.x),p.y,p.z));
}

fn skFinish(p:vec3f,n:vec3f,rd:vec3f,id:f32,warmth:f32)->vec3f {
  let uv=vec2f(p.x*.73+p.z,p.y+.33*p.x);
  let weather=noise(uv*56.0);
  let grit=noise(uv*244.0);
  let viewRay=reflect(rd,n);
  let sky=smoothstep(-.28,.4,viewRay.y);
  let edge=pow(1.0-saturate(dot(n,-rd)),3.0);
  let key=skAxes(sunDir());
  let front=max(0.0,dot(n,key));
  var paint=vec3f(.061,.074,.084);
  var finish=.216;
  if(id==1.0){
    let cut=abs(p.z)+.63*p.y+.13*abs(p.x);
    let joint=abs(fract(cut*3.77)-.5);
    let bars=smoothstep(.005,.021,joint);
    let stripe=abs(cut-.773);
    let band=1.0-smoothstep(.037,.042,stripe);
    let warn=1.0-smoothstep(.003,.007,abs(stripe-.062));
    let pigment=mix(vec3f(.344,.351,.325),vec3f(.812,.307,.047),band+warn);
    paint=pigment*(.49+.51*bars)*(.86+.19*weather);
    finish=.33;
  }
  if(id==6.0){
    let horizon=smoothstep(-.051,.055,viewRay.y+.11*noise(viewRay.xz*12.0));
    let glint=pow(max(dot(viewRay,key),0.0),38.0);
    let cloudy=noise(viewRay.xz*3.15+viewRay.y);
    return mix(vec3f(.023,.037,.045),vec3f(.261,.382,.437),horizon*(.64+.43*cloudy))
      +edge*vec3f(.385,.493,.592)+glint*vec3f(.99,.8,.525);
  }
  if(id==7.0){
    let r=length(vec2f(abs(p.x)-.354,p.y+.023));
    let rim=smoothstep(.043,.117,r);
    let core=smoothstep(.032,.048,r);
    let exhaust=mix(vec3f(.29,.129,.07),mix(vec3f(1.45,.91,.52),vec3f(1.08,.356,.081),rim),core);
    return mix(vec3f(.085,.061,.038),exhaust,.07+.93*bikePower());
  }
  if(id==9.0){return vec3f(1.5,.138,.029)*(.24+.76*bikePower());}
  if(id==10.0){
    let cuff=1.0-smoothstep(.005,.008,abs(p.y+.25*p.z-.753));
    paint=mix(vec3f(.152,.174,.168),vec3f(.564,.593,.514),cuff);
    finish=.136;
  }
  if(id==12.0){
    let grooves=smoothstep(.12,.23,abs(fract((p.z-.48*p.y)*33.0)-.5));
    paint=mix(vec3f(.025,.028,.036),vec3f(.151,.16,.151),grooves);
    finish=.224*grooves;
  }
  let sun=mix(vec3f(.56,.659,.706),vec3f(1,.68,.42),warmth);
  let haze=vec3f(.617,.748,.826);
  let reflection=haze*sky*(.34+.66*edge)+sun*pow(max(dot(key,viewRay),0.0),42.0);
  let diffuse=paint*(.66+.23*n.y+.21*grit+.26*front);
  let rim=haze*(.067+.24*edge)*edge+sun*front*(.13+.41*edge);
  return diffuse+rim+finish*reflection;
}

fn bike(ro:vec3f,rd:vec3f,maxTravel:f32,warmth:f32)->vec4f {
  let origin=skAxes(ro-bikeOrigin());
  let ray=skAxes(rd);
  let inv=1.0/select(ray,vec3f(.000001),abs(ray)<vec3f(.000001));
  let lo=vec3f(-.56,-.24,-1.69);
  let hi=vec3f(.56,.86,1.37);
  let a=(lo-origin)*inv;
  let b=(hi-origin)*inv;
  let enter=min(a,b);
  let leave=max(a,b);
  var d=max(.015,max(enter.x,max(enter.y,enter.z)));
  let end=min(maxTravel,min(leave.x,min(leave.y,leave.z)));
  if(d>end){return vec4f(0);}
  let eps=clamp(d*view.pixelAngle*.29,.00064,.0039);
  for(var i=0;i<56;i++){
    let p=origin+ray*d;
    let h=skShape(p);
    if(h.x<eps){
      let e=vec3f(max(.0016,eps),0,0);
      let g=vec3f(skShape(p+e).x,skShape(p+e.yxz).x,skShape(p+e.zyx).x)-h.x;
      let n=normalize(g+vec3f(.000001));
      let open=saturate(skShape(p+n*.078).x/.078);
      let light=mix(.42,1.0,open);
      return vec4f(skFinish(p,n,ray,h.y,warmth)*light*mix(.65,1.,trVisibility(ro+rd*d,.002)),d);
    }
    d+=h.x*.86;
    if(d>end){break;}
  }
  return vec4f(0);
}

fn bikeShadow(p:vec3f)->f32 {
  let relative=p-bikeOrigin();
  if(dot(relative.xz,relative.xz)>196.0){return 1.0;}
  let x=dot(relative.xz,vec2f(cos(bikeYaw()),sin(bikeYaw())));
  let z=dot(relative.xz,vec2f(-sin(bikeYaw()),cos(bikeYaw())));
  let r=length(vec2f(x+.11,z*.42-.08));
  let shadow=1.0-smoothstep(.1,.98,r);
  let lift=smoothstep(-2.1,-.46,relative.y);
  let trail=abs(abs(x)-.36-.19*z);
  let spray=(1.0-smoothstep(.02,.34+.09*abs(z),trail))*smoothstep(.58,1.86,z)
    *(1.0-smoothstep(1.9,10.4,z));
  let grain=noise(vec2f(x*9.0,z*.7-view.time*12.0));
  let footprint=1.0+lift*(bikePower()*spray*(.16+.81*grain)-.6*shadow);
  return footprint;
}
