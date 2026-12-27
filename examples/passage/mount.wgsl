// One coordinate system for both directions of the transfer. The support
// leg goes to the near peg; the other boot clears the cowl behind the seat.
// Every joint is a function of seat time, including when a dismount reverses it.
struct SkLimb {
  hip:vec3f, knee:vec3f, ankle:vec3f,
  shoulder:vec3f, elbow:vec3f, wrist:vec3f,
}
struct SkBoard {
  hip:vec3f, axis:vec2f, left:SkLimb, right:SkLimb,
}

fn skRise(t:f32,a:f32,b:f32,c:f32,d:f32)->f32 {
  return smoothstep(a,b,t)*(1.0-smoothstep(c,d,t));
}

// Keep link lengths through the bend, with a separate pole for each knee.
fn skBend(a:vec3f,b:vec3f,pole:vec3f,r:f32)->vec3f {
  let delta=b-a;
  let axis=normalize(delta+vec3f(.00001,0,0));
  let bend=normalize(pole-axis*dot(pole,axis)+vec3f(.00001,0,0));
  return (a+b)*.5+bend*sqrt(max(.0003,r*r-dot(delta,delta)*.25));
}
fn skLimb(side:f32,foot:vec3f,root:vec3f,up:vec2f)->SkLimb {
  let t=bikeSeat();
  let near=side*bikeSide()>0.0;
  let sit=smoothstep(.7,.91,t);
  let hip=root+vec3f(side*mix(.094,.098,sit),0,0);
  let peg=vec3f(.286*side,-.048,.037);
  var ankle=mix(foot,peg,smoothstep(.047,.39,t));
  let stepUp=skRise(t,.04,.19,.21,.39);
  ankle+=vec3f(0,.132,-.245)*stepUp;
  var pole=vec3f(.17*side,0,-1);
  if(!near){
    // Keep this boot on the beach until the first boot can take weight.
    // Moving the knee ahead of the toe lets the heel pass over the saddle.
    let kick=skRise(t,.302,.545,.599,.84);
    let over=smoothstep(.351,.745,t);
    ankle=mix(foot,peg,over)+vec3f(side*.15*sin(3.141593*over),0,0);
    ankle.y=mix(ankle.y,.691,kick);
    ankle.z=mix(ankle.z,.824,kick);
    pole=mix(pole,vec3f(side*.73,.83,-.28),skRise(t,.305,.518,.646,.839));
  }
  var knee=skBend(hip,ankle,pole,.411);
  knee=mix(knee,vec3f(.236*side,.283,-.298),sit);
  let reach=select(smoothstep(.02,.317,t),smoothstep(.187,.544,t),near);
  let shoulder=root+vec3f(side*mix(.184,.148,sit),up.x*.454,-up.y*.454);
  let rest=shoulder+vec3f(.063*side,-.236,.028);
  let grip=vec3f(.315*side,.626,-.591);
  let hand=rest+vec3f(.012*side,-.222,-.079);
  let handle=mix(root+vec3f(.221*side,.202,-.554),grip,
    select(smoothstep(.28,.7,t),smoothstep(.315,.54,t),near));
  let wrist=mix(hand,handle,reach);
  let elbow=skBend(shoulder,wrist,vec3f(.53*side,-.6,.64),.264);
  let joint=mix(rest,elbow,reach);
  return SkLimb(hip,knee,ankle,shoulder,mix(joint,vec3f(.307*side,.653,-.197),sit),wrist);
}
fn skBoard()->SkBoard {
  let t=bikeSeat();
  let axis=vec2f(cos(bikeYaw()),sin(bikeYaw()));
  let start=trLocal(boardingFoot()-bikeOrigin(),axis);
  let pose=trPose(axis);
  let cross=smoothstep(.05,.754,t);
  let lift=skRise(t,.213,.474,.601,.89);
  var hip=mix(start+pose.sway+vec3f(0,.95,0),vec3f(0,.426,.134),cross);
  hip+=vec3f(-.06*bikeSide(),.24,-.112)*lift;
  hip.y-=.057*skRise(t,.015,.151,.184,.366);
  let angle=.643501*smoothstep(.035,.739,t)+.278*lift;
  let up=vec2f(cos(angle),sin(angle));
  return SkBoard(hip,up,skLimb(-1.0,start+pose.left,hip,up),skLimb(1.0,start+pose.right,hip,up));
}

// Calm air pulls the loose end to the left. As the engine spools up,
// apparent wind turns it aft, fully extended in the fixed-camera shots.
fn skScarf(at:vec3f)->f32 {
  let air=smoothstep(.0,23.0,bikeSpeed());
  let sweep=.136+air*1.434796;
  let axis=vec2f(-cos(sweep),sin(sweep));
  let along=dot(at.xz,axis);
  let across=dot(at.xz,vec2f(axis.y,-axis.x));
  let span=mix(.92,1.346,air);
  let s=saturate(along/span);
  let gust=s*(.103*sin(6.8*s-view.time*2.9)+.038*sin(14.2*s-view.time*4.2));
  let wave=s*(sin(15.0*s-view.time*10.3)+.34*sin(27.0*s-view.time*14.1));
  let v=at.y-mix(-.165*s+gust,.047*s+.064*wave,air);
  let offset=across+mix(-.31*gust,.292*s+.029*wave+.34*v,air);
  return .58*max(abs(v)-(.048-.019*s),max(abs(along-span*.5)-span*.5,abs(offset)-.013));
}

fn skBoardCloth(p:vec3f,b:SkBoard)->vec3f {
  let v=p-b.hip;
  return vec3f(v.x,dot(v.yz,vec2f(b.axis.x,-b.axis.y))+.95,dot(v.yz,b.axis.yx));
}
fn skSleeve(p:vec3f,l:SkLimb,hit:vec2f)->vec2f {
  let t=bikeSeat();
  let grip=smoothstep(.1,.52,t);
  let sit=smoothstep(.6,.88,t);
  let thigh=trLimb(p,l.hip,l.knee,mix(.087,.101,sit));
  let boot=trRound(p-l.ankle+mix(vec3f(0,.09,.059),vec3f(0,.03,.045),sit),vec3f(.081,.072,.156),.043);
  let calf=trLimb(p,l.ankle,l.knee,.073);
  let arm=trLimb(p,l.shoulder,l.elbow,.086);
  let sleeve=trLimb(p,l.elbow,l.wrist,.072);
  let glove=trLimb(p,l.wrist,l.wrist+mix(vec3f(0,-.114,-.041),vec3f(0,0,-.036),grip),.055);
  var h=hit;
  if(min(arm,sleeve)<h.x){h=vec2f(min(arm,sleeve),20);}
  if(min(calf,thigh)<h.x){h=vec2f(min(calf,thigh),22);}
  if(glove<h.x){h=vec2f(glove,22);}
  if(boot<h.x){h=vec2f(boot,24);}
  return h;
}
fn skBoardShape(pos:vec3f,b:SkBoard)->vec2f {
  let pose=skBoardCloth(pos,b);
  let t=bikeSeat();
  let gather=smoothstep(.015,.7,t);
  // The loose skirt gathers above the moving knees, leaving the pack and
  // shoulders in the same local coordinates as the walking costume.
  let tail=(1.0-smoothstep(.58,1.15,pose.y))*(1.0-gather);
  let crease=sin(pose.x*51.0+pose.y*4.5+sin(pose.y*8.0+view.time*2.1)*tail);
  let wind=(.066+.024*sin(view.time*2.6+pose.y*8.0))*tail;
  let mantle=pose+vec3f(wind,.022*tail*crease,-.052*tail);
  let waist=.165+tail*.088+.046*smoothstep(1.1,1.41,pose.y);
  let coat=trRound(mantle-vec3f(0,1.057+.195*gather,0),
    vec3f(mix(waist,.186,gather),.456-.157*gather,.129+.041*tail+.012*crease),.087);
  let pack=trRound(pose-vec3f(0,1.211+.099*gather,.171+.027*gather),vec3f(.169,.235,.122),.061);
  let flap=trRound(pose-vec3f(0,1.37,.214+.081*gather),vec3f(.175,.087,.095),.056);
  let pocket=trRound(pose-vec3f(0,1.131,.282),vec3f(.132,.093,.045),.031);
  let roll=trLimb(pose,vec3f(-.181,1.397+.09*gather,.245),vec3f(.181,1.397+.09*gather,.245),.065);
  let canvas=min(min(pack,roll),min(flap,pocket));
  var h=vec2f(coat,20);
  if(canvas<h.x){h=vec2f(canvas,23);}
  let head=pos-b.hip-mix(vec3f(0,.71,-.027),vec3f(0,.624,-.494),gather);
  let hood=trRound(head,vec3f(.14,.159,.165),.124);
  let visor=trRound(head-vec3f(0,.002,-.113),vec3f(.115,.074,.076),.061);
  if(hood<h.x){h=vec2f(hood,20);}
  if(visor<h.x){h=vec2f(visor,25);}
  let collar=trRound(pose-vec3f(0,1.514+.072*gather,0),vec3f(.167,.066,.17),.064);
  let anchor=b.hip+mix(vec3f(-.092,.565,.097),vec3f(-.154,.52,-.404),gather);
  let scarf=min(collar,skScarf(pos-anchor));
  if(scarf<h.x){h=vec2f(scarf,21);}
  return skSleeve(pos,b.left,skSleeve(pos,b.right,h));
}
