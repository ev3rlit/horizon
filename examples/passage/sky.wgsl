// March through a wind-advected bank. Sample its sunward slope for silver edges.
fn kernel(id:vec3u)->Out {
  let uv=(vec2f(id.xy)+.5)/vec2f(u.target_size.xy);
  let rd=directionAt(uv);
  let ray=vec3f(rd.x,max(rd.y,.035),rd.z);
  let ro=eyePoint();
  let rise=opening();
  let sun=sunDir();
  let facing=max(dot(rd,sun),0.0);
  let halo=pow(facing,32.0);
  let distant=mistColor(rd);
  let sky=mix(distant,vec3f(.114,.214,.294),smoothstep(.055,.72,rd.y))+
    (vec3f(.45,.394,.32)+rise*vec3f(1.5,.91,.38))*(.35*halo+pow(facing,360.0));
  var transmit=1.0;
  var light=vec3f(0.0);
  let jitter=hash2(vec2f(id.xy));
  for(var i=0;i<14;i++){
    let z=(f32(i)+.03+jitter*.94)/14.0;
    let pos=ro.xz+ray.xz*((560.0-ro.y+z*340.0)/ray.y);
    let billow=grainField(pos*.00091+vec2f(z*.11-view.time*.002,z*.026)).x;
    let mass=.77*cloudMap(pos)+.23*billow;
    let edge=abs(z-.5);
    let cover=.397+.65*edge*edge+(.032+.083*rise)*halo;
    let density=smoothstep(cover-.04,cover+.16,mass);
    let lit=cloudMap(pos+sun.xz*95.0);
    let beam=smoothstep(-.2,.24,mass-lit+z*.24-.115);
    let rim=pow(1.0-density,2.0);
    let cool=mix(vec3f(.104,.151,.194),vec3f(.47,.534,.582),.62*beam+.38*z);
    let tint=mix(vec3f(.62,.68,.716),vec3f(1.26,.824,.49),rise);
    let color=cool+tint*(.18*rim+halo*(.13+.75*beam+.34*rim));
    let alpha=density*.73;
    light+=color*(transmit*alpha);
    transmit*=1.0-alpha;
    if(transmit<.018){break;}
  }
  let haze=1.0-smoothstep(.056,.38,rd.y);
  let veil=grainField(ray.xz*.35/ray.y+vec2f(.004*view.time,0.0)).x;
  let high=grainField(ray.xz*.89/ray.y-vec2f(.003*view.time,0.0)).x;
  let tone=(veil-.5)*.23+(high-.5)*.08;
  let cloudsLit=mix(light+sky*transmit,distant,haze*.88)+tone*(1.0-haze*.68);
  let disk=1.0-smoothstep(.009,.012,length(rd-sun));
  return Out(vec4f(cloudsLit+vec3f(1.0,.84,.62)*(disk*transmit*1.6+pow(facing,170.0)*(.16+.42*rise)),1.0));
}
