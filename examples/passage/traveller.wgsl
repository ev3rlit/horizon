struct TravellerVertex {
 @builtin(position) clip:vec4f,
 @location(0) delta:vec3f,
 @location(1) normal:vec3f,
 @location(2) dye:vec4f,
 @location(3) bind:vec3f,
}

@vertex
fn vertex(@location(0) p:vec4f,@location(1) n:vec4f,
          @location(2) dye:vec4f,@location(3) weights:vec4f)->TravellerVertex {
  let m=skinVertex(p,n,weights.x);
  let v=(m*vec4f(p.xyz,1.)).xyz-eyePoint();
  return TravellerVertex(view.viewProjection*vec4f(v,1.),v,(m*vec4f(n.xyz,0.)).xyz,dye,p.xyz);
}

// An opaque, curved visor reflecting the mountain skyline and broken cloud.
fn visor(r:vec3f,sun:vec3f,edge:f32)->vec3f {
  let h=.035+.114*(noise(r.xz*5.)-.5)+.039*(noise(r.xz*28.)-.5);
  let sky=smoothstep(h-.012,h+.012,r.y);
  let cloud=noise(r.xz*4.75+vec2f(r.y,.02*view.time));
  let glint=pow(saturate(dot(r,sun)),64.);
  let ground=mix(vec3f(.013,.019,.024),vec3f(.055,.072,.078),smoothstep(-.22,.02,r.y));
  let light=mix(vec3f(.285,.409,.454),vec3f(.069,.134,.168),smoothstep(.02,.57,r.y));
  return mix(ground,light*(.61+.57*cloud),sky)+vec3f(.93,.67,.38)*glint+
    vec3f(.27,.38,.43)*edge+.053*exp(-abs(r.y-h)*48.);
}

@fragment
fn fragment(in:TravellerVertex)->Out {
  let layer=i32(in.dye.w+.5);
  let eye=normalize(-in.delta);
  let n=normalize(in.normal);
  let key=sunDir();
  let halfWay=normalize(eye+key);
  let facing=saturate(dot(key,n));
  let shine=saturate(dot(halfWay,n));
  let edge=pow(1.-abs(clamp(dot(eye,n),-1.,1.)),3.);
  let r=reflect(-eye,n);
  let distanceToEye=length(in.delta);
  if(layer==4){return Out(vec4f(visor(r,key,edge),distanceToEye));}
  let light=trVisibility(eyePoint()+in.delta+n*.003,.0013+.002*(1.-facing));
  let tilt=.5+.5*n.y;
  let sunlight=mix(vec3f(.83,.88,.94),vec3f(1.,.74,.48),opening());
  let horizon=vec3f(.53,.67,.76);
  let bind=in.bind;
  let p=bind.xy+bind.z*vec2f(.36,.79);
  let wear=noise(p*54.)-.5;
  let weave=noise(p*410.)-.5;
  let thread=1.-smoothstep(1.4,4.8,distanceToEye);
  var paint=in.dye.rgb;
  var gloss=.067;
  var power=19.;
  var fuzz=.12;
  if(layer==1){gloss=.14;power=28.;fuzz=.047;}
  if(layer==2){gloss=.055;fuzz=.15;paint*=1.+thread*.12*sin(p.x*645.)*sin(p.y*575.);}
  if(layer==3){gloss=.66;power=53.;fuzz=.09;}
  if(layer==5){
    let knit=.08*sin(p.y*537.+2.*sin(p.x*415.))+.11*sin(p.y*219.+p.x*17.);
    paint*=1.+thread*knit+.06*sin(81.*p.y+22.*p.x);
    gloss=.023;fuzz=.16;
  }
  if(layer==6){gloss=.181;power=47.;fuzz=.079;}
  if(layer==7){gloss=.022;fuzz=.035;}
  paint*=1.+(.16*wear+.19*weave*thread)*select(1.,.3,layer==6 || layer==3);
  // Local occlusion at the collar, inside seams and between the two legs.
  let neck=1.-.17*exp(-abs(bind.y-1.48)*31.)*(1.-tilt);
  let inside=1.-.39*(1.-smoothstep(.0,.095,abs(bind.x)))*(1.-smoothstep(.84,1.,bind.y));
  let ao=neck*inside*(.79+.21*light);
  let bounce=.65+.47*tilt+.105*dot(n,normalize(vec3f(-.52,.38,.68)));
  let fill=mix(vec3f(.79,.725,.65),vec3f(.91,.988,1.09),tilt)*bounce;
  let ambient=horizon*(.011+.039*tilt*tilt+.037*edge);
  let diffuse=(paint*(fill+light*sunlight*facing*.64)+ambient)*ao;
  let glint=gloss*(sunlight*pow(shine,power)*light+.32*horizon*smoothstep(-.24,.9,r.y));
  let rim=edge*(horizon*fuzz+sunlight*light*facing*.41);
  return Out(vec4f(diffuse+glint+rim,distanceToEye));
}
