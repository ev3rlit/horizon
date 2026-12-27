// Metres in the traveller's frame. In this frame the toes point along -Z.
fn trLocal(p: vec3f, axis: vec2f) -> vec3f {
  return vec3f(dot(p.xz,axis), p.y, dot(p.xz,vec2f(-axis.y,axis.x)));
}

fn trRound(p: vec3f, halfSize: vec3f, bevel: f32) -> f32 {
  let q = abs(p) - halfSize + bevel;
  return length(max(q,vec3f(0))) + min(max(q.x,max(q.y,q.z)),0.0) - bevel;
}

fn trLimb(p: vec3f, a: vec3f, b: vec3f, radius: f32) -> f32 {
  let v = b-a;
  return length(p-a-v*saturate(dot(p-a,v)/dot(v,v)))-radius;
}

// Right heel touches at 0, left at pi. During support, the ankle retreats
// exactly as fast as the pelvis moves forward. The swing returns it in an arc.
fn trStep(side: f32, walk: f32, run: f32) -> vec3f {
  let cycle = fract(walkerPhase()*.159154943 + .25*(1.0-side));
  let support = .54-.22*run;
  let swing = saturate((cycle-support)/(1.0-support));
  let stride = 1.62+1.18*run;
  let back = stride*(cycle-.5*support-smoothstep(0.0,1.0,swing));
  let lift = sin(3.141593*swing);
  return vec3f(side*(.145-.041*walk),walk*lift*lift*(.132+.173*run),
    mix(side*.075,back,walk));
}

struct TrPose {
  right: vec3f, left: vec3f,
  rightKnee: vec3f, leftKnee: vec3f,
  sway: vec3f, swing: f32, walk: f32, run: f32,
}

fn trGround(foot: vec3f, axis: vec2f) -> f32 {
  let root = walkerOrigin();
  let xz = root.xz+axis*foot.x+vec2f(-axis.y,axis.x)*(foot.z-.053);
  return clamp(max(-.15,land(xz).x)-root.y,-.24,.24);
}

// Bend the two equal-length links forwards in the plane of progression.
fn trKnee(hip: vec3f, ankle: vec3f) -> vec3f {
  let v = ankle-hip;
  let bend = sqrt(max(.002,.411*.411-.25*dot(v,v)));
  return .5*(hip+ankle)+bend*normalize(vec3f(0,-v.z,v.y));
}

fn trPose(axis: vec2f) -> TrPose {
  let walk = smoothstep(.0,1.32,walkerSpeed());
  let run = smoothstep(2.0,5.0,walkerSpeed());
  let phase = walkerPhase();
  let r = trStep(1.0,walk,run);
  let l = trStep(-1.0,walk,run);
  let hr = trGround(r,axis);
  let hl = trGround(l,axis);
  let right = r+vec3f(0,hr+.148,0);
  let left = l+vec3f(0,hl+.148,0);
  let sway = vec3f(.026*walk*sin(phase)+.008*sin(view.time*.65),
    .005*sin(view.time*1.58)+.28*(hr+hl)-walk*(.061+.021*run+(.029+.018*run)*cos(2.0*phase-.4)),0);
  let rightKnee = trKnee(sway+vec3f(.094,.95,0),right);
  let leftKnee = trKnee(sway+vec3f(-.094,.95,0),left);
  return TrPose(right,left,rightKnee,leftKnee,sway,walk*cos(phase),walk,run);
}

fn trBody(pos: vec3f, pose: TrPose) -> vec3f {
  let p = pos-pose.sway;
  // Forward lean and shoulder counter-rotation about the hip.
  let load = smoothstep(.95,1.52,p.y);
  return p+vec3f(.019*pose.swing*load,0,load*(.039*pose.walk+.105*pose.run-.18*pose.swing*p.x));
}

// Distance and fabric. 0 oilskin, 1 scarf, 2 leather, 3 pack, 4 boots, 5 glass.
fn trShape(pos: vec3f, pose: TrPose) -> vec2f {
  let t = view.time;
  let p = trBody(pos,pose);
  let side = select(-1.0,1.0,p.x>=0.0);
  let q = vec3f(abs(p.x),p.y,p.z);
  var hit = vec2f(2.0,0.0);

  if (p.y < 1.14) {
    let ankle = select(pose.left,pose.right,side>0.0);
    let knee = select(pose.leftKnee,pose.rightKnee,side>0.0);
    let calf = trLimb(pos,ankle,knee,.066+.009*sin(11.0*p.y-2.4));
    let thigh = trLimb(pos,knee,pose.sway+vec3f(side*.094,.95,0),.087);
    let boot = trRound(pos-ankle+vec3f(0,.09,.059),vec3f(.075,.068,.152),.041);
    let gaiter = trLimb(pos,ankle-vec3f(0,.033,0),ankle+vec3f(0,.078,0),.08);
    hit = vec2f(min(boot,gaiter),4.0);
    if (min(calf,thigh)<hit.x) { hit = vec2f(min(calf,thigh),2.0); }
  }

  if (p.y > .4) {
    // Windswept coat with a widening, fluted hem.
    let tail = 1.0-smoothstep(.58,1.15,p.y);
    let crease = sin(p.x*51.0+p.y*4.5+sin(p.y*8.0+t*2.1)*tail);
    let wind = (.066+.024*sin(t*2.6+p.y*8.0))*tail;
    let mantle = p+vec3f(wind,.022*tail*crease,-(.052+.106*pose.walk)*tail);
    let waist = .165+tail*.088+.046*smoothstep(1.1,1.41,p.y);
    let coat = trRound(mantle-vec3f(0,1.057,0),
      vec3f(waist,.456,.129+.041*tail+.012*crease),.087);
    let upper = .12+side*pose.swing*(.49+.32*pose.run);
    let lower = upper-.46-.99*pose.run;
    let shoulder = vec3f(.184,1.404,0);
    let elbow = shoulder+vec3f(.063,-.238*cos(upper),.238*sin(upper));
    let wrist = elbow+vec3f(.012,-.236*cos(lower),.236*sin(lower));
    let arm = trLimb(q,shoulder,elbow,.086);
    let sleeve = trLimb(q,elbow,wrist,.072);
    let cloth = min(coat,min(arm,sleeve));
    if (cloth<hit.x) { hit = vec2f(cloth,0.0); }
    let glove = trLimb(q,wrist,wrist+vec3f(0,-.121*cos(lower),.121*sin(lower)),.048);
    if (glove<hit.x) { hit = vec2f(glove,2.0); }
    let pack = trRound(p-vec3f(0,1.211,.171),vec3f(.169,.235,.122),.061);
    let flap = trRound(p-vec3f(0,1.37,.214),vec3f(.175,.087,.095),.056);
    let pocket = trRound(p-vec3f(0,1.131,.282),vec3f(.132,.093,.045),.031);
    let roll = trLimb(p,vec3f(-.181,1.397,.245),vec3f(.181,1.397,.245),.065);
    let canvas = min(min(pack,roll),min(flap,pocket));
    if (canvas<hit.x) { hit = vec2f(canvas,3.0); }
  }

  if (p.y > 1.04) {
    let hood = trRound(p-vec3f(0,1.66,-.027),vec3f(.14,.159,.165),.124);
    if (hood<hit.x) { hit = vec2f(hood,0.0); }
    let visor = trRound(p-vec3f(0,1.662,-.14),vec3f(.115,.074,.076),.061);
    if (visor<hit.x) { hit = vec2f(visor,5.0); }
    let collar = trRound(p-vec3f(0,1.514,0),vec3f(.167,.066,.17),.064);
    // The free end trails behind as the apparent wind turns with speed.
    let dir = normalize(vec2f(-1.0,.136+.31*walkerSpeed()));
    let at = p.xz-vec2f(-.092,.097);
    let along = dot(at,dir);
    let s = saturate(along/.92);
    let wave = s*(.103*sin(6.8*s-t*2.9)+.038*sin(14.2*s-t*4.2));
    let height = 1.515-(.165-.104*pose.walk)*s+wave;
    let across = dot(at,vec2f(dir.y,-dir.x))-.31*wave;
    let strip = max(abs(p.y-height)-(.048-.019*s),max(abs(along-.46)-.46,abs(across)-.013));
    let scarf = min(collar,strip*.58);
    if (scarf<hit.x) { hit = vec2f(scarf,1.0); }
  }
  // Mirrored limb evaluation changes side at the sagittal plane. Bound long
  // sideways steps so a ray cannot skip the far boot during a long stride.
  if (p.y<1.14) { hit.x = min(hit.x,q.x+.052); }
  return hit;
}

fn travellerShadow(p: vec3f) -> f32 {
  let offset = p-walkerOrigin();
  if (dot(offset.xz,offset.xz)>20.0) { return 1.0; }
  let q = trLocal(offset,vec2f(cos(walkerYaw()),sin(walkerYaw())));
  let foot = trStep(select(-1.0,1.0,q.x>=0.0),smoothstep(.0,1.32,walkerSpeed()),
    smoothstep(2.0,5.0,walkerSpeed()));
  let contact = length(vec2f(q.x-foot.x,(q.z-foot.z+.053)*.68))+.9*foot.y;
  let axis = -normalize(sunDir().xz);
  let along = dot(offset.xz,axis);
  let width = .14+.18*smoothstep(.0,2.8,along);
  let across = abs(dot(offset.xz,vec2f(axis.y,-axis.x)));
  let shadow = (1.0-smoothstep(.2*width,1.8*width,across))
    * smoothstep(-.13,.19,along)*(1.0-smoothstep(1.36,3.84,along));
  return (.3+.7*smoothstep(.044,.24,contact))*(1.0-.47*shadow);
}

fn trShade(p: vec3f, normal: vec3f, ray: vec3f, sun: vec3f, material: f32, warmth: f32) -> vec3f {
  let edge = 1.0-saturate(dot(normal,-ray));
  let wear = noise(vec2f(p.x+p.z,p.y)*48.0);
  var albedo = vec3f(.068,.086,.098);
  if (material==0.0) {
    let seam = abs(abs(p.x)-.112-.018*sin(7.0*p.y));
    let webbing = (1.0-smoothstep(.012,.021,seam))*smoothstep(1.04,1.15,p.y)
      *(1.0-smoothstep(1.409,1.50,p.y));
    albedo *= 1.0-.51*webbing;
  }
  if (material==1.0) { albedo = vec3f(.75,.32,.076)*(.92+.08*sin(165.0*p.y)); }
  if (material==2.0) { albedo = vec3f(.052,.059,.064); }
  if (material==3.0) {
    let strap = smoothstep(.008,.014,abs(abs(p.x)-.09));
    let buckle = smoothstep(.991,1.0,1.0-abs(p.y-1.259));
    let binding = mix(vec3f(.048,.051,.05),vec3f(.49,.345,.181),buckle);
    albedo = mix(binding,vec3f(.143,.137,.115),strap);
    let badge = max(abs(p.x)-.046,abs(p.y-1.151)-.012);
    albedo += vec3f(.39,.165,.038)*(1.0-smoothstep(.0,.004,badge));
  }
  if (material==4.0) { albedo = vec3f(.045,.043,.042); }
  if (material==5.0) {
    let spec = reflect(ray,normal);
    let horizon = smoothstep(-.12,.16,spec.y);
    return mix(vec3f(.021,.027,.032),vec3f(.125,.202,.231),horizon)
      +vec3f(.45,.32,.19)*pow(saturate(dot(spec,sun)),24.0);
  }
  let rim = mix(vec3f(.29,.38,.43),vec3f(.93,.68,.4),warmth);
  let fabric = albedo*(.63+.29*wear+.185*normal.y);
  let sky = vec3f(.061,.079,.095)*max(normal.y,0.0);
  let facing = (.25+.42*warmth)*saturate(dot(normal,sun));
  return fabric+sky+rim*(facing*(.29+.71*edge)+.18*edge*edge);
}

fn traveller(ro: vec3f, rd: vec3f, maxTravel: f32, warmth: f32) -> vec4f {
  let axis = vec2f(cos(walkerYaw()),sin(walkerYaw()));
  let origin = trLocal(ro-walkerOrigin(),axis);
  let ray = trLocal(rd,axis);
  // Clip to the swept costume before sampling terrain and solving the pose.
  let inv = 1.0/select(ray,vec3f(.000001),abs(ray)<vec3f(.000001));
  let a = (vec3f(-1.12,-.28,-.85)-origin)*inv;
  let b = (vec3f(.41,1.99,.48+.56*smoothstep(.0,2.6,walkerSpeed()))-origin)*inv;
  let enter = min(a,b);
  let leave = max(a,b);
  var t = max(0.0,max(enter.x,max(enter.y,enter.z)));
  let end = min(maxTravel,min(leave.x,min(leave.y,leave.z)));
  if (t>end) { return vec4f(0); }
  let pose = trPose(axis);
  let eps = clamp(t*view.pixelAngle*.28,.00065,.005);
  for (var i=0; i<52; i++) {
    let p = origin+t*ray;
    let hit = trShape(p,pose);
    if (hit.x<eps) {
      let ex = vec3f(.004,0,0);
      let gradient = vec3f(trShape(p+ex,pose).x,trShape(p+ex.yxz,pose).x,trShape(p+ex.zyx,pose).x)-hit.x;
      let normal = normalize(gradient+vec3f(.000001));
      return vec4f(trShade(trBody(p,pose),normal,ray,trLocal(sunDir(),axis),hit.y,warmth),t);
    }
    t += hit.x*.79;
    if (t>end) { break; }
  }
  return vec4f(0);
}
