struct View {
  span: vec2f, sine: f32, cosine: f32,
  grid: vec2f, material: f32, mode: f32,
  cursor: vec2f, pixel: f32,
}
@group(0) @binding(0) var<uniform> scene: View;
@group(0) @binding(1) var sand: texture_2d<f32>;
@group(0) @binding(2) var clay: texture_2d<f32>;
@group(0) @binding(3) var scanFilter: sampler;

fn hash(p:vec2f)->f32{
  var x=fract(p.xyx*vec3f(.1031,.1030,.0973));
  x+=dot(x,x.yzx+33.33);
  return fract((x.x+x.y)*x.z);
}
fn noise(p:vec2f)->f32{
  let a=floor(p);
  let f=fract(p);
  let t=f*f*(3.-2.*f);
  return mix(mix(hash(a),hash(a+vec2f(1,0)),t.x),
             mix(hash(a+vec2f(0,1)),hash(a+1.),t.x),t.y);
}

struct Varying {
  @builtin(position) position: vec4f,
  @location(0) base: vec3f,
}
@vertex fn terrain(@builtin(vertex_index) i:u32) -> Varying {
  let stride=u32(scene.grid.x)+1u;
  let uv=vec2f(f32(i%stride),f32(i/stride))/scene.grid-.5;
  // Extend beyond the viewport to keep displaced relief in view at low angles.
  let q=uv*vec2f(scene.span.x,scene.span.y/scene.sine+.75);
  let drift=noise(q*4.6+23.8)-.5;
  let bed=noise(q*15.8+9.1)-.5;
  let gravel=noise(q*42.8)-.5;
  var base=.012*drift+.004*bed+.0019*gravel;
  if scene.material==1. { base=1.7*base+.0031*(noise(q*81.)-.5); }
  if scene.material==2. {
    let crests=sin(65.*q.y-27.*q.x+5.*drift+bed);
    base+=.0032*crests*(.65+.35*drift);
  }
  let height=base+deformationAt(q).x;
  let y=q.y*scene.sine+height*scene.cosine;
  let depth=q.y*scene.cosine-height*scene.sine;
  return Varying(vec4f(2.*vec2f(q.x,y)/scene.span,.5+depth*.09,1.),vec3f(q.x,base,q.y));
}

const lightXZ=vec2f(-.848,.53);
// A soft horizon on the actual displaced grid, including the lip above a rut.
fn contactLight(q: vec2f, height:f32) -> f32 {
  var horizon=0.;
  var reach=.004;
  for (var i=0; i<11; i++){
    let h=deformationAt(q+lightXZ*reach).x;
    horizon=max(horizon,(h-height)/reach);
    reach*=1.48;
  }
  return 1.-smoothstep(.22,1.06,horizon);
}

fn debug(state:vec4f,mode:f32)->vec3f{
  if mode==1. {
    let neutral=vec3f(.167,.193,.226);
    let low=mix(vec3f(.127,.459,.73),vec3f(.24,.918,.974),smoothstep(.018,.105,-state.x));
    let hue=select(low,vec3f(1.,.61,.185),state.x>0.);
    let contour=1.-smoothstep(0.,.10,abs(fract(abs(state.x)*100.+.5)-.5));
    return mix(neutral,hue,smoothstep(0.,.021,abs(state.x))*.65+.35*smoothstep(0.,.061,abs(state.x)))*
      (1.-.35*contour*smoothstep(0.,.003,abs(state.x)));
  }
  if mode==2. {
    return mix(vec3f(.112,.129,.17),mix(vec3f(.96,.35,.094),vec3f(1.,.944,.577),
      smoothstep(.22,.84,state.w)),smoothstep(0.,.45,state.w));
  }
  return normalize(vec3f(state.y,state.z,1.))*.5+.5;
}

@fragment fn shade(i:Varying)->@location(0) vec4f{
  let q=i.base.xz;
  let state=deformationAt(q);
  let compact=state.w;
  let substrate=normalize(cross(dpdx(i.base),dpdy(i.base)));
  let grain=textureSample(sand,scanFilter,q*.71+vec2f(.45,.2));
  let crust=textureSample(clay,scanFilter,q*1.475+vec2f(.32,.52));
  let crystal=hash(floor(q*719.));
  let grit=noise(q*184.51);
  let clump=noise(q*33.1+1.4);
  let loose=1.-smoothstep(0.,.62,compact);
  let fine=(crystal-.5)*.46+(grit-.5)*.53;
  let speck=(grain.b-.5)*.55+fine*.44+(clump-.5)*.12;
  let mud=scene.material==1.;
  let snow=scene.material==0.;
  let moisture=smoothstep(.28,.78,.68*noise(q*6.1+1.8)+.32*clump+.09*fine);
  var slope=(grain.rg-.5)*vec2f(.92,-.92)+vec2f(fine,(grit-.5)*.39)*.36;
  var albedo:vec3f;
  var roughness:f32;
  if snow {
    albedo=vec3f(.773,.88,.962)*(1.+speck*.49-.26*compact);
    slope*=.66;
    roughness=.8-.28*compact;
  }else if mud{
    albedo=vec3f(.163,.081,.044)*(.88+speck*.96+.51*(crust.b-.4))*(1.-.38*moisture)*(1.-.78*compact);
    slope=(slope*.93+(crust.rg-.5)*vec2f(1.22,-1.22))*(1.-.32*moisture);
    roughness=.54-.18*moisture-.21*compact;
  }else{
    albedo=vec3f(.749,.46,.214)*(.8+speck-.48*compact);
    roughness=.83-.24*compact;
    slope+=(crust.rg-.5)*vec2f(.28,-.28);
  }
  let fragments=smoothstep(.0002,.005,abs(state.x));
  let bump=state.yz*(1.+fragments*(grit-.5)*.32)+slope*(.48+.52*loose+fragments*.2);
  let n=normalize(substrate+vec3f(bump.x,0.,bump.y));
  let light=normalize(vec3f(lightXZ.x,.61,lightXZ.y));
  let eye=vec3f(0.,scene.sine,-scene.cosine);
  let halfVector=normalize(light+eye);
  let shadow=contactLight(q,state.x);
  let sky=select(vec3f(.325,.372,.48),vec3f(.44,.548,.72),snow);
  let shelter=smoothstep(0.,.063,-state.x);
  let ambient=sky*(.56+.44*n.y)*(1.-.53*shelter);
  let radiance=vec3f(1.32,1.085,.812);
  let sunlight=shadow*max(0.,dot(n,light));
  let reflection=reflect(-eye,n);
  let lobe=pow(max(0.,dot(n,halfVector)),2./pow(roughness,3.));
  var color=albedo*(ambient+radiance*sunlight);
  if mud {
    let wet=min(1.,.28+.56*moisture+.81*compact+.13*(1.-loose));
    let fresnel=.054+.82*pow(1.-max(0.,dot(n,eye)),4.);
    let skyLight=smoothstep(-.18,.41,reflection.y)*vec3f(.55,.67,.88);
    let cloud=smoothstep(.51,.64,noise(reflection.xz*3.2+vec2f(.6,.8)));
    let sheen=skyLight*(.28+1.07*cloud);
    color+=wet*(sheen*fresnel+shadow*lobe*radiance*.76);
    color+=.018*vec3f(.7,.83,1.)*compact;
  }else if snow {
    let glint=smoothstep(.984,1.,crystal)*smoothstep(.5,.68,grit);
    color+=sunlight*(vec3f(1.)*glint*1.45+vec3f(.053,.064,.08)*lobe);
    color+=.045*vec3f(.61,.83,1.)*shelter;
  }else{
    color+=sunlight*radiance*(lobe*.045+smoothstep(.98,1.,crystal)*.21);
  }
  // Soft shoulder keeps white snow textured in direct light.
  color=pow(max(vec3f(0.),color/(.95+color*.34)),vec3f(1./2.2));
  if scene.mode>0. { color=debug(state,scene.mode); }
  let distancePx=length(q-scene.cursor)/scene.pixel;
  let ring=abs(distancePx-9.);
  color=mix(color,vec3f(.04),1.-smoothstep(1.,2.4,ring));
  color=mix(color,vec3f(1.),1.-smoothstep(.5,1.25,ring));
  return vec4f(color,1.);
}
