fn traceBasin(ro:vec3f,rd:vec3f,limit:f32)->f32 {
  var t=.05;
  var low=0.0;
  for(var i=0;i<230;i++){
    // Keep the bracketing step and all six refinements at a silhouette.
    if (!bounded_hit(low,limit)) { break; }
    let p=ro+rd*t;
    let gap=p.y-max(land(p.xz).x,0.0);
    if(gap<.0005){
      for(var k=0;k<6;k++){
        let mid=(low+t)*.5;
        let q=ro+rd*mid;
        if(q.y>max(land(q.xz).x,0.0)){low=mid;}else{t=mid;}
      }
      return t;
    }
    low=t;
    // After the valley floor, all rays sample the same rings around the eye.
    // Varying the step with clearance here breaks distant silhouettes during a dolly.
    if(t>=255.0){
      t*=1.020;
    }else{
      t=min(255.0,t+max(gap*.77,.038+t*.029));
    }
    if(t>6400.0){break;}
  }
  return 6600.0;
}
fn stoneNormal(p:vec2f,d:f32)->vec3f {
  let e=.093+length(p)*.0019+d*.00059;
  let off=vec2f(e,0);
  let dx=land(p-off).x-land(p+off).x;
  let dz=land(p-off.yx).x-land(p+off.yx).x;
  let detail=grainField(p*.14).yz-.5;
  let grit=grainField(p*.85).yz-.5;
  let micro=detail*(1.0-smoothstep(10.0,130.0,d))*.34+grit*.32*(1.0-smoothstep(1.0,18.0,d));
  return normalize(vec3f(dx,2.0*e,dz)+vec3f(micro.x,0,micro.y)*e);
}
fn landShade(p:vec3f,rd:vec3f,t:f32,base:vec4f,vis:f32)->vec3f {
  let n=stoneNormal(p.xz,t);
  let rough=grainField(p.xz*.008);
  let grit=grainField(p.xz*.107);
  let tiny=grainField(p.xz*.62);
  let wet=1.0-smoothstep(.01,.31,p.y+.12*(grit.x-.5));
  let moss=smoothstep(.49,.7,base.y*.62+rough.x*.38+grit.x*.15-.06)*smoothstep(.25,2.6,p.y)*smoothstep(.63,.95,n.y);
  let dust=mix(vec3f(.109,.116,.12),vec3f(.254,.26,.182),moss);
  let bed=dust*(.48+.66*rough.x+.52*grit.x+.2*base.a);
  let nearRock=1.0-smoothstep(8.0,38.0,t);
  let cracks=smoothstep(.33,.78,grit.z+.32*(grit.y-.5));
  let color=mix(bed,vec3f(.076,.087,.089),smoothstep(.03,.34,base.z))*(1.0+nearRock*((tiny.z-.5)*.38+(tiny.w-.5)*.36)+(cracks-.5)*.16);
  let facing=dot(sunDir(),n);
  let sky=.36+.56*n.y;
  let snow=smoothstep(112.0,290.0,p.y+160.0*(rough.x-.5)+120.0*(base.y-.5))*smoothstep(.4,.91,n.y+.35*(rough.z-.5));
  let albedo=mix(color,vec3f(.7,.755,.793),snow);
  let bounce=vec3f(.65,.84,.97)*sky;
  let beam=mix(vec3f(.57,.59,.64),vec3f(1.69,1.15,.66),opening());
  let diffuse=albedo*(bounce+vis*beam*max(0.0,facing));
  let refl=reflect(rd,n);
  let spec=pow(max(0.0,dot(refl,sunDir())),34.0);
  let chips=smoothstep(.15,.87,grit.x+.15*(tiny.z-.5));
  let gloss=max(wet,.78*nearRock*chips);
  let metallic=mix(.025,.38,gloss)*pow(1.0-saturate(dot(-rd,n)),2.6);
  let flecks=pow(grit.z,6.0)*pow(tiny.y,2.0)*nearRock*.25;
  let sheen=mistColor(refl)*(metallic+flecks)+beam*spec*(.106+.43*wet)*vis;
  let occ=saturate(.87+base.z*.32+base.a*.32);
  return diffuse*(1.0-.35*wet)*occ+sheen;
}
// Sample the mirrored silhouette in the direction of each perturbed water normal.
fn reflection(p:vec3f,rd:vec3f)->vec3f {
  var t=.17;
  // Estimate a cone instead of switching abruptly between the opposite bank and sky.
  var clearance=1.0;
  for(var i=0;i<42;i++){
    let q=p+t*rd;
    let over=(q.y+.04-land(q.xz).x)/t;
    let visible=smoothstep(-.07,.092,over);
    clearance=min(clearance,mix(visible,1.0,1.0-exp(-t*.0016)));
    if(clearance<.02){break;}
    t=t*1.239+.065;
  }
  let axis=gateAxes(rd);
  let local=gateLocal(p);
  if(axis.z < -.06){
    let hit=local-axis*(local.z/axis.z);
    let ring=length(hit.xy);
    let edge=min(abs(ring-50.5)-3.55,abs(ring-43.3)-1.36);
    let gap=smoothstep(2.5,9.5,abs(hit.x-.36*hit.y));
    clearance*=1.0-.68*(1.0-smoothstep(-1.0,2.2,edge))*gap;
  }
  return mix(vec3f(.063,.089,.107),mistColor(rd)*.89,clearance);
}
// Concentric rings from intermittent drops. Radius, phase and amplitude are all
// functions of world position and score time so seeking doesn't disturb the flow.
fn drops(p:vec2f)->vec2f {
  let cell=floor(p);
  let shift=hash2(cell);
  let centre=.26+.48*vec2f(shift,hash2(cell+2.1));
  let phase=fract(view.time*.51+shift);
  let v=fract(p)-centre;
  let r=length(v);
  let ring=r-.27*phase;
  let strength=smoothstep(.0,.09,phase)*(1.0-smoothstep(.29,.83,phase));
  return v/max(.001,r)*cos(185.0*ring)*exp(-900.0*ring*ring)*strength;
}
fn waterShade(p:vec3f,rd:vec3f,t:f32,vis:f32)->vec3f {
  let drift=vec2f(.004,-.016)*view.time;
  let swell=grainField(p.xz*vec2f(.019,.067)+drift);
  let ripples=grainField(p.xz*vec2f(.08,.31)+swell.x*.034+drift.yx*2.0);
  let glints=grainField(p.xz*vec2f(.5,2.2)+view.time*.14);
  let impact=drops(p.xz*.56)*.064*(1.0-smoothstep(5.0,18.0,t));
  let bump=impact+(swell.xy-.5)*.073+(ripples.xy-.5)*(.108*(1.0-smoothstep(6.0,82.0,t)))+
    (glints.xy-.5)*.084*(1.0-smoothstep(3.0,19.0,t));
  let n=normalize(vec3f(bump.x,1.0,bump.y*1.51));
  let refl=reflect(rd,n);
  let fresnel=pow(1.0-clamp(-dot(rd,n),0.0,1.0),3.0);
  let toward=max(dot(refl,sunDir()),0.0);
  let reflected=reflection(p+vec3f(0,.03,0),refl);
  let sky=mix(reflected,mistColor(refl)*.91,.057+.235*swell.x);
  let foam=1.0-smoothstep(0.0,.07,-land(p.xz).x);
  let fleck=foam*smoothstep(.47,.79,.54*glints.x+.46*ripples.x)*.26;
  let glimmer=pow(toward,85.0)*.21+pow(toward,740.0)*1.25;
  let silver=mix(vec3f(.67,.8,.94),vec3f(1.0,.747,.47),opening());
  return mix(vec3f(.125,.228,.255)*(.76+.37*swell.x),sky,.22+.72*fresnel)+silver*(fleck+glimmer*vis);
}
fn airLight(color:vec3f,rd:vec3f,p:vec3f,t:f32)->vec3f {
  let fog=grainField(p.xz*.00049+vec2f(.0016,0.0)*view.time).x;
  let air=t*(.00043+.00059*exp(-max(0.0,p.y)*.016));
  let veil=exp(-max(0.0,p.y)*.043)*smoothstep(20.0,430.0,t)*smoothstep(.34,.75,fog);
  let bank=grainField(vec2f(dot(p.xz,vec2f(.7,.3))*.002+view.time*.0033,p.y*.019)).x;
  let breath=smoothstep(.38,.76,bank)*exp(-max(p.y-15.0,0.0)*.049);
  let density=air+veil*.39+breath*.29*smoothstep(43.0,615.0,t);
  let scatter=mistColor(rd)*(.79+.21*smoothstep(200.0,2000.0,t));
  return mix(color,scatter,1.0-exp(-density));
}
// The engine lights flare through a few centimetres of blown sand and spray.
fn jetLight(ro:vec3f,rd:vec3f,t:f32)->vec3f {
  let eye=skAxes(ro-bikeOrigin());
  let ray=skAxes(rd);
  var light=0.0;
  for(var i=0;i<2;i++){
    let nozzle=vec3f(.354*(2.0*f32(i)-1.0),-.023,1.31)-eye;
    let d=clamp(dot(nozzle,ray),0.0,t);
    let delta=nozzle-ray*d;
    let r2=dot(delta,delta);
    light+=.24*exp(-r2*34.0)+.048*exp(-r2*6.0);
    let local=eye+ray*min(t,1.96);
    let near=eye+ray*clamp(dot(nozzle.xy,ray.xy)/max(.001,dot(ray.xy,ray.xy)),0.0,t);
    let dist=length(near.xy-vec2f(eye.xy+nozzle.xy));
    let fuel=1.0+.08*sin(123.0*view.time+local.y*43.0);
    light+=fuel*.34*exp(-dist*dist*168.0)*smoothstep(1.23,1.42,near.z)*(1.0-smoothstep(1.46,2.15,near.z));
  }
  return light*vec3f(1.0,.48,.14);
}
fn kernel(id:vec3u)->Out {
  let uv=(vec2f(id.xy)+.5)/view.outputSize;
  let rd=directionAt(uv);
  let ro=eyePoint();
  let person=textureLoad(figure,vec2i(id.xy),0);
  let limit=opaque_limit(person.w,6600.0);
  var t=traceBasin(ro,rd,limit);
  var c=vec3f(0.0);
  let ruin=gate(ro,rd,min(t,limit+0.001));
  if(ruin.w>0.0){ t=ruin.w; }
  let riding=bikeSeat()>0.0;
  let showBike=riding || distance(ro,bikeOrigin())<175.0;
  var walker=vec4f(0.0);
  if (showBike) { walker=bike(ro,rd,min(t,limit),opening()); }
  // Both surfaces use the eye ray's distance in metres. The hull can pass
  // between the two boots without changing the rider's material or pose.
  if(person.w>0. && person.w<select(t,walker.w,walker.w>0.)){walker=person;}
  if(walker.w>0.0){
    t=walker.w;
    c=walker.rgb;
  }else if(ruin.w>0.0){
    c=airLight(gateSurface(ruin.xyz,gateAxes(rd),t,opening()),rd,ro+rd*t,t);
  }else if(t<6500.0){
    let p=ro+t*rd;
    let base=land(p.xz);
    let shade=cloudMap(p.xz+sunDir().xz*(590.0/sunDir().y));
    let vis=(.21+.79*smoothstep(.39,.63,1.0-shade+.10*opening()))*gateShadow(p);
    if(base.x<=.0001){c=waterShade(p,rd,t,vis);}
    else{c=landShade(p,rd,t,base,vis);}
    if(showBike){c*=bikeShadow(p);}
    c*=travellerShadow(p);
    if(!riding){
      if(t<27.0 && u.motion.w>0.0){c=traces(c,p,base.x<=.0001);}
    }
    c=airLight(c,rd,p,t);
  }else{
    c=textureSampleLevel(clouds,smoothLand,uv,0.0).rgb;
  }
  if (riding && view.time>=45.0 && bikePower()>.04) {c+=bikePower()*jetLight(ro,rd,t);}
  let halo=pow(max(0.0,dot(rd,sunDir())),36.0);
  let warmth=opening();
  c+=halo*(vec3f(.075,.087,.1)+vec3f(.32,.146,.024)*warmth)*smoothstep(3.0,230.0,t);
  // The lowest sunlight crosses the plain before it reaches the observer.
  let shaft=grainField(rd.xz*.19+rd.y*.027+vec2f(view.time*.0018,.0)).x;
  let beams=warmth*pow(max(0.0,dot(rd,sunDir())),12.0)*smoothstep(.38,.67,shaft);
  c+=vec3f(.136,.097,.061)*beams*smoothstep(44.0,380.0,t);
  let vignette=1.0-.65*dot(uv-.5,uv-.5);
  let fade=smoothstep(0.0,4.4,view.time);
  let grain=(hash2(vec2f(id.xy)+fract(view.time)*137.0)-.5)*.018;
  // A soft shoulder keeps the glow around the sun from clipping to a flat disc.
  let high=max(vec3f(0.0),c-.71);
  let toned=min(c,vec3f(.71))+.34*(1.0-exp(-high*3.0));
  let result=max(vec3f(0.0),toned*vignette+grain);
  let exposure=select(0.0,min(1.0,2.4/max(.05,t)),bikeSpeed()>2.0 && walker.w<=0.0);
  return Out(vec4f(result*fade,exposure));
}
