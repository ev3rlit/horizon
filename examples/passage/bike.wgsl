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

// Dark pressure suit, mirrored visor, folded scarf and a waxed canvas roll.
// The forearms and shins fold back against the motion of the bike.
fn skPilot(pos:vec3f)->vec2f {
  // The grip stays bolted to the bars while the rider absorbs the oscillation.
  let compression=mix(.005*sin(1.58*view.time),.012*sin(5.1*view.time)+.005*sin(12.7*view.time),
    smoothstep(0.0,11.0,bikeSpeed()));
  let p=pos+vec3f(-.061*bikeBank(),compression,-compression*.42)*smoothstep(.67,1.14,pos.y);
  let q=vec3f(abs(p.x),p.y,p.z);
  let body=p-vec3f(0,.668,-.043);
  let back=vec3f(p.x,.8*body.y-.6*body.z,.6*body.y+.8*body.z);
  let coat=skBox(back,vec3f(.186,.299,.138),.103);
  let elbow=vec3f(.307,.653,-.197);
  let hand=vec3f(.315,.626,-.591);
  let arm=skLink(q,vec3f(.148,.842,-.189),elbow,.081);
  let sleeve=skLink(q,elbow,hand,.065);
  var h=vec2f(min(coat,min(arm,sleeve)),3.0);
  let glove=skBox(q-hand,vec3f(.067,.061,.083),.045);
  let cuff=skBox(q-vec3f(.315,.643,-.48),vec3f(.073,.07,.035),.016);
  let pad=skLink(q,vec3f(.172,.846,-.18),vec3f(.231,.788,-.188),.096);
  let guard=skBox(q-vec3f(.331,.657,-.351),vec3f(.064,.066,.096),.038);
  h=skPart(h,glove,0.0);
  h=skPart(h,cuff,2.0);
  h=skPart(h,min(pad,guard),10.0);
  let pack=skBox(back-vec3f(0,.058,.198),vec3f(.173,.208,.126),.048);
  let pocket=skBox(back-vec3f(0,.109,.298),vec3f(.155,.087,.061),.034);
  h=skPart(h,min(pack,pocket),8.0);
  let roll=skLink(back,vec3f(-.152,.235,.237),vec3f(.152,.235,.237),.067);
  h=skPart(h,roll,3.0);
  if(p.y<.72){
    let knee=vec3f(.236,.283,-.298);
    let foot=vec3f(.286,-.048,.037);
    let thigh=skLink(q,vec3f(.098,.426,.134),knee,.101);
    let calf=skLink(q,knee,foot,.077);
    h=skPart(h,min(thigh,calf),3.0);
    h=skPart(h,skBox(q-knee+vec3f(-.035,.006,.027),vec3f(.079,.097,.093),.057),10.0);
    h=skPart(h,skBox(q-foot+vec3f(0,.03,.045),vec3f(.086,.073,.159),.047),0.0);
  }
  if(p.y>.61){
    let head=p-vec3f(0,1.05,-.36);
    let hood=vec3f(head.x,head.y*.96-head.z*.28,head.z*.96+head.y*.28);
    let shell=skBox(hood,vec3f(.148,.169,.18),.131);
    let mask=skBox(hood+vec3f(0,-.012,.071),vec3f(.156,.072,.131),.071);
    let hinge=length(vec3f(q.x-.145,hood.y-.012,hood.z+.006)*vec3f(2.35,1,1))-.043;
    let chin=skOval(hood+vec3f(0,.089,.066),vec3f(.128,.066,.126));
    let vent=skOval(hood-vec3f(0,.091,-.102),vec3f(.144,.021,.133));
    h=skPart(h,shell,5.0);
    h=skPart(h,mask,6.0);
    h=skPart(h,min(hinge,chin),11.0);
    h=skPart(h,vent,0.0);
    let knot=skBox(back-vec3f(0,.334,0),vec3f(.177,.05,.174),.045);
    let streamer=skScarf(p-vec3f(-.154,.946,-.27));
    h=skPart(h,min(knot,streamer),4.0);
  }
  return h;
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
fn skShape(p:vec3f,board:SkBoard)->vec2f {
  let q=vec3f(abs(p.x),p.y,p.z);
  let bodyBounds=max(q.y-.69,max(q.x-.54,abs(q.z+.15)-1.51));
  // Only the scarf reaches beyond the port rail in calm air.
  let left=mix(-1.14,-.54,smoothstep(18.0,23.0,bikeSpeed()));
  let pilotBounds=max(max(left-p.x,p.x-.54),max(abs(q.z-.205)-.906,abs(q.y-.545)-.705));
  var h=vec2f(bodyBounds,0.0);
  if(bodyBounds<.08){h=skHull(q);}
  let seat=bikeSeat();
  if(seat<=0.0){return h;}
  if(seat<1.0){
    // Clip the hull and figure together so that the far leg passes behind
    // the tank. At contact the posture already matches the riding rig.
    let v=p-board.hip;
    let box=max(max(-1.18-v.x,v.x-.96),max(abs(v.z)-.99,abs(v.y)-1.07));
    if(box>=h.x){return h;}
    if(box>.074){return vec2f(box,0);}
    let rider=skBoardShape(p,board);
    if(seat<.865){return skPart(h,rider.x,rider.y);}
    let gear=skPilot(p);
    let fold=smoothstep(.865,1.0,seat);
    return skPart(h,mix(rider.x,gear.x,fold),rider.y);
  }
  if(pilotBounds>h.x){return h;}
  if(pilotBounds>.09){return vec2f(pilotBounds,0.0);}
  let rider=skPilot(p);
  return skPart(h,rider.x,rider.y);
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
  if(id==2.0){paint=mix(vec3f(.075,.076,.072),vec3f(.726,.341,.084),step(.016,abs(p.z+.48)));}
  if(id==3.0){
    let seam=sin(p.y*107.0+sin(p.z*23.0)*1.93);
    paint=vec3f(.08,.105,.119)*(.83+.16*seam+.23*weather);
    finish=.06;
  }
  if(id==4.0){
    let rib=sin(p.y*259.0+p.x*73.0+sin(p.z*8.0)*3.0);
    let fold=sin(p.y*83.0+p.x*32.0+sin(p.z*12.0)*2.0);
    paint=vec3f(.84,.309,.052)*(.89+.075*rib+.19*fold);
    finish=.016;
  }
  if(id==5.0){
    let tape=1.0-smoothstep(.006,.011,abs(abs(p.x)-.068));
    paint=mix(vec3f(.105,.13,.143),vec3f(.27,.29,.278),tape);
    finish=.32;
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
  if(id==8.0){
    let strap=smoothstep(.009,.016,abs(abs(p.x)-.098));
    paint=mix(vec3f(.047,.039,.031),vec3f(.169,.151,.108),strap)*(.9+.2*weather);
    finish=.057;
  }
  if(id==9.0){return vec3f(1.5,.138,.029)*(.24+.76*bikePower());}
  if(id==10.0){
    let cuff=1.0-smoothstep(.005,.008,abs(p.y+.25*p.z-.753));
    paint=mix(vec3f(.152,.174,.168),vec3f(.564,.593,.514),cuff);
    finish=.136;
  }
  if(id==11.0){
    let hinge=length(vec2f(p.y-1.06,p.z+.367));
    let metal=1.0-smoothstep(.002,.005,abs(hinge-.027));
    paint=mix(vec3f(.062,.069,.073),vec3f(.473,.444,.328),metal);
    finish=.18;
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
  let seat=bikeSeat();
  let boarding=seat>0.0 && seat<1.0;
  var lo=vec3f(-.56,-.24,-1.69);
  var hi=vec3f(.56,1.28,1.37);
  if(boarding){
    lo=vec3f(-2.17,-1.51,-1.69);
    hi=vec3f(1.43,2.31,1.37);
  }else if(seat>0.0){
    lo.x=mix(-1.15,-.56,smoothstep(18.0,23.0,bikeSpeed()));
  }
  let a=(lo-origin)*inv;
  let b=(hi-origin)*inv;
  let enter=min(a,b);
  let leave=max(a,b);
  var d=max(.015,max(enter.x,max(enter.y,enter.z)));
  let end=min(maxTravel,min(leave.x,min(leave.y,leave.z)));
  if(d>end){return vec4f(0);}
  var board:SkBoard;
  if(boarding){board=skBoard();}
  let eps=clamp(d*view.pixelAngle*.29,.00064,.0039);
  for(var i=0;i<56;i++){
    let p=origin+ray*d;
    let h=skShape(p,board);
    if(h.x<eps){
      let e=vec3f(max(.0016,eps),0,0);
      let g=vec3f(skShape(p+e,board).x,skShape(p+e.yxz,board).x,skShape(p+e.zyx,board).x)-h.x;
      let n=normalize(g+vec3f(.000001));
      // Preserve the walking coat's shading until the rider is sat down.
      // The last fraction of the transfer brings up the riding gear and
      // its contact shadows at the same rate as the fabric gathers.
      var cloth=vec3f(0.0);
      var material=h.y;
      var fold=1.0;
      if(h.y>=20.0){
        cloth=trShade(skBoardCloth(p,board),n,ray,skAxes(sunDir()),h.y-20.0,warmth);
        if(seat<=.865){return vec4f(cloth,d);}
        fold=smoothstep(.865,1.0,seat);
        material=skPilot(p).y;
      }
      let open=saturate(skShape(p+n*.078,board).x/.078);
      let light=mix(.42,1.0,open);
      return vec4f(mix(cloth,skFinish(p,n,ray,material,warmth)*light,fold),d);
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
  if(bikeSeat()>0.0 && bikeSeat()<.75){
    return footprint*mix(travellerShadow(p),1.0,smoothstep(.05,.52,bikeSeat()));
  }
  return footprint;
}
