// One-pass material inspection from any camera. Sky fill, surface wear,
// frost and local light spill are display approximations in world metres.
// This shader cannot contribute to an Everlight linear radiance pass.
float sat(float x) {return clamp(x,0.,1.);}
float hash(vec2 p2) {
  vec3 q=fract(p2.xyx*vec3(.1031,.1030,.0973));
  q += dot(q,q.yzx+33.33);
  return fract((q.x+q.y)*q.z);
}
float grain(vec2 p2) {
  vec2 i=floor(p2), f=fract(p2);
  f=f*f*(3.-2.*f);
  return mix(mix(hash(i),hash(i+vec2(1.,0.)),f.x),
             mix(hash(i+vec2(0.,1.)),hash(i+1.),f.x),f.y);
}
float repeatDist(float p1,float period) {
  return abs(fract(p1/period+.5)-.5)*period;
}
float powder(vec2 st,float footprint) {
  float bank=grain(st*vec2(2.2,.71));
  st.x += .056*bank+.022*grain(st*vec2(6.,3.));
  float fine=sat(1.15-footprint*15.);
  float crust=grain(st*vec2(11.,2.13));
  float cut=grain(st*vec2(38.,6.3));
  float fleck=grain(st*97.);
  float scraped=smoothstep(.639,.759,.31*bank+.27*crust+.23*cut+.19*fleck);
  float track=grain(st*vec2(91.,2.8));
  float scar=smoothstep(.74,.81,.41*cut+.21*crust+.38*track);
  return .945+.093*bank+.054*(crust-.5)+fine*(.095*(fleck-.5)-.48*scraped-.28*scar);
}

// The kit's local axes follow Blender X, Y, Z. Keep small features in
// material space so every copy shares them, including turned or scaled parts.
vec3 hardware(vec3 rgb,vec3 q,float pixel,float fleck) {
  if(part==part_Hatch) {
    if(paint==mat_iron && q.y<-.195) {
      // Sill wear and a recessed lower ventilation grille.
      vec2 slot=abs(q.xz-vec2(.0,-.806));
      if(slot.x<.39 && slot.y<.104) {
        float rib=repeatDist(q.z,.036);
        rgb*=.31+.87*smoothstep(.005,.012+pixel,rib);
      }
      rgb+=.178*smoothstep(.68,.93,-q.z)*smoothstep(.6,.87,fleck);
    }
    if(paint==mat_glass)
      rgb*=.55+.45*smoothstep(0.,.09,min(.365-abs(q.x),.435-abs(q.z-.31)));
  } else if(part==part_Winch) {
    if(paint==mat_rubber) {
      float wrap=cos(q.x*100.27+atan(q.z-.09,q.y)*.4);
      rgb+=vec3(.07,.086,.097)*(.75+.52*wrap+.51*fleck);
    }
    if(paint==mat_ochre) rgb*=.65+.42*smoothstep(.12,.48,fleck);
  }
  return rgb;
}

float contact(vec3 pos) {
  float nearest=1.;
  for(int i=0;i<mounts.length();i+=2) {
    vec3 d=pos-clamp(pos,mounts[i],mounts[i+1]);
    nearest=min(nearest,dot(d,d));
  }
  return 1.-.35*exp(-sqrt(nearest)*9.);
}
vec3 finishAt(vec3 n,vec3 base,float footprint) {
  if (paint==mat_snow && n.y>.93)
    return vec3(.333,.666,.862)*powder(vec2(p.x,-p.z),footprint);
  vec2 uv=vec2(p.x*(n.y+n.z)-p.z*n.x,p.y-p.z*n.y);
  float age=grain(uv*vec2(5.,2.1));
  float grit=grain(uv*67.);
  float fleck=grain(uv*vec2(23.,15.));
  float detail=sat(1.3-footprint*25.);
  float light=.74+.21*n.y+.15*n.x+.12*n.z+.09*age+.06*detail*(grit-.5);
  vec3 tint=pow(max(base,vec3(.0)),vec3(.8,.63,.58))*vec3(.33,.77,.9);
  if(part==part_Exchanger) {
    // Overcast sky and snow fill. Keep the baked rust chroma and dark
    // intake recesses visible even when the camera is close to the wall.
    tint=pow(base,vec3(.54))*vec3(.415,.865,1.045);
    if(paint==mat_impeller || paint==mat_iron || paint==mat_rubber)
      return tint*light*(paint==mat_impeller ? .69 : .34);
    if(paint==mat_guard) tint=vec3(.25,.47,.52);
    if(paint==mat_casing) {
      float rim=pow(1.-sat(dot(n,normalize(eye-p))),3.);
      tint+=vec3(.06,.105,.12)*rim;
    }
  }
  if(paint==mat_ochre || paint==mat_oxide)
    tint=pow(base,vec3(.68))*vec3(.75,.71,.71);
  if(paint==mat_glass) {
    float rim=pow(1.-sat(dot(n,normalize(eye-p))),3.);
    tint+=vec3(.2,.35,.41)*(sat(1.6*grain(uv*3.+uv.y)-.97)+.6*rim);
  }
  if((paint==mat_enamel || paint==mat_patch) && abs(n.y)<.23 && part!=part_Exchanger) {
    float u=repeatDist(uv.x+.29,1.74), v=repeatDist(uv.y+.36,2.39);
    float seam=min(u,v);
    float line=smoothstep(.008,.009+footprint,seam);
    float bead=smoothstep(.017,.020+footprint,seam);
    float stain=repeatDist(uv.x+.214+.017*(age-.5),1.74);
    float bolt=length(vec2(stain,repeatDist(uv.y,.377)));
    float streak=grain(uv*vec2(15.,.71));
    float rust=sat(1.-stain*15.)*sat((streak+.34*grit-.826)*4.);
    light += .095*(hash(floor((uv+vec2(.29,.36))/vec2(1.74,2.39)))-.5);
    light += detail*(.29*line-.21-.08*bead-.5*(1.-smoothstep(.012,.018+footprint,bolt))
                   +.26*(1.-smoothstep(.006,.012+footprint,bolt))
                   -.27*sat((fleck+.31*grit-1.04)*6.)-.065*streak);
    tint+=vec3(.16,-.06,-.17)*rust*detail;
  }
  float lip=0.;
  if(part==part_Block) {
    // The smallest component is on the face itself. The median gives
    // the distance to its nearest edge in metres at any instance scale.
    vec3 a=max(vec3(.0),(.5-abs(local))*sizeM);
    float edge=max(min(a.x,a.y),min(max(a.x,a.y),a.z));
    lip=(1.-smoothstep(.002,.015+footprint*.45,edge))*sat(.029/max(footprint,.001));
    light+=.15*lip;
  }
  float ice=smoothstep(.43,.67,.32*age+.47*fleck+.21*grit);
  float cover=ice*(.75*sat(n.y)+.41*lip+.08);
  if (part==part_Exchanger) {
    vec3 q=local+.5;
    if (paint==mat_guard) cover*=.12;
    if (q.z<.124) light*=.65;
    // The inner return of the casing sits in shadow behind the grille.
    // Fade the shade to zero at the stamped flange, in local metres.
    if (paint==mat_casing && q.y<-.065) {
      vec2 edge=vec2(.235,.186)-abs(q.xz-vec2(-.09,.36));
      float recess=smoothstep(.0,.011,min(edge.x,edge.y));
      light*=1.-.6*recess;
      cover*=1.-recess;
    }
    if (paint==mat_casing && q.z>.58) {
      cover=max(cover,(.55+.45*ice)*sat(n.y));
    }
    // Recesses under the lip and at the mount shade the bolt heads.
    light*=.82+.18*smoothstep(.0,.04,abs(q.z-.58));
  }
  vec3 rgb=tint*light;
  if(part==part_Block || part==part_Shell) {
    if(p.x< -6. && p.z> -21. && p.y<10.) rgb*=contact(p);
  } else {
    float scale=max(.01,min(sizeM.x,min(sizeM.y,sizeM.z)));
    rgb=hardware(rgb,local+.5,footprint/scale,fleck);
  }
  return mix(rgb,vec3(.36,.675,.847),sat(cover));
}

vec3 weather(vec3 n,vec3 base) {
  float footprint=length(fwidth(p))*.54;
  vec3 d=p-eye;
  float range=length(d);
  float depth=mix(abs(d.z),range,.29);
  vec3 air=vec3(.418,.728,.914);
  float farBank=1.+.14*(grain(p.xz*.056)-.5);
  float haze=pow(depth*.0204,2.23)*farBank+.095*max(0.,-p.y-9.);
  haze += .36*exp(-.6*abs(p.y))*sat((depth-13.)*.04);
  float visibility=exp(-haze);
  if(paint>diffuseCount)
    return mix(air,base.y<.18*base.x?vec3(1.,.38,.31):vec3(1.,.865,.59),.74+.26*visibility);
  vec3 rgb=finishAt(n,base,footprint);
  if(p.x<1. && p.y<13. && p.z< -6.) {
    float energy=0.;
    for(int i=0;i<lamps.length();i++) {
      vec3 l=lamps[i].xyz-p;
      float r=dot(l,l);
      float power=lamps[i].w;
      if(r>60.) continue;
      if(power<0.) {
        if(l.y>0.) energy-=power*exp(-.54*l.x*l.x-.102*l.z*l.z)*(.004+.048*sat(n.y));
      } else {
        float shade=.054+.64*sat(dot(n,l)*inversesqrt(r+.019));
        energy+=power*exp(-.25*r)*shade/(.57+r);
      }
    }
    rgb=mix(rgb,vec3(1.19,.86,.59),1.-exp(-energy))+.042*energy;
  }
  return mix(air,rgb,visibility);
}
