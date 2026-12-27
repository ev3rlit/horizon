fn land(p:vec2f) -> vec4f {
  let uv=.5+sign(p)*log(1.0+abs(p)/28.0)/11.2;
  return textureSampleLevel(relief,smoothLand,uv,0.0);
}
fn walkerOrigin()->vec3f { return u.actor.xyz; }
fn walkerYaw()->f32 { return u.actor.w; }
fn walkerPhase()->f32 { return u.motion.x; }
fn walkerSpeed()->f32 { return u.motion.y; }
fn bikeOrigin()->vec3f { return u.bikePose.xyz; }
fn bikeYaw()->f32 { return u.bikePose.w; }
fn bikeBank()->f32 { return u.motion.z; }

fn bikeSeat()->f32 { return u.ride.x; }
fn bikeSide()->f32 { return u.ride.y; }
fn bikeSpeed()->f32 { return u.ride.z; }
fn bikePitch()->f32 { return u.ride.w; }
fn bikePower()->f32 { return u.power; }
fn boardingFoot()->vec3f { return walkerOrigin(); }

// Each new footfall writes one entry. Rain refills the sand; water sends out rings.
fn traces(color:vec3f,p:vec3f,water:bool)->vec3f {
  var ink=0.0;
  var crest=0.0;
  for(var i=0; i<16; i++){
    let mark=u.trail[i];
    let age=view.time-mark.w;
    let v=p.xz-mark.xy;
    let r2=dot(v,v);
    if(age<0.0 || age>12.0 || r2>1.44){continue;}
    if(water && age<1.4){
      let d=length(v)-.65*age;
      crest+=(1.0-smoothstep(.2,1.4,age))*cos(d*66.0)*exp(-72.0*d*d);
    }else if(!water && r2<.05){
      let side=vec2f(cos(mark.z),sin(mark.z));
      let b=vec2f(dot(v,side),dot(v,vec2f(-side.y,side.x)));
      let sole=length(b*vec2f(13.5,6.15));
      let grip=.80+.20*sin(b.y*181.0);
      ink=max(ink,(1.0-smoothstep(5.0,12.0,age))*grip*(1.0-smoothstep(.76,1.04,sole)));
    }
  }
  return color*(1.0-.51*ink)+vec3f(.12,.15,.15)*crest;
}
