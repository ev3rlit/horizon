import { wgsl } from '@everlight/rendering'

export const light = wgsl`
fn sun()->vec3f {return normalize(vec3f(.33333,.16,1.));}
fn project(p:vec3f)->vec4f {return view.viewProjection*vec4f(p.x,p.y,-p.z,1.);}
fn hash(p:vec2f)->f32 {
 var a=fract(p.xyx*vec3f(.1031,.103,.0973));
 a+=vec3f(dot(a,a.yzx+33.33));
 return fract((a.x+a.y)*a.z);
}
fn noise(p:vec2f)->f32 {
 let i=floor(p);
 let r=fract(p);
 let f=r*r*(3.-2.*r);
 return mix(mix(hash(i),hash(i+vec2f(1,0)),f.x),mix(hash(i+vec2f(0,1)),hash(i+1.),f.x),f.y);
}
fn air(c:vec3f,p:vec3f)->vec3f{
 let d=length(p);
 let ray=p/max(d,.001);
 let toward=max(0.,dot(ray,sun()));
 let haze=mix(vec3f(.494,.623,.736),vec3f(1.,.774,.524),pow(toward,6.));
 let k=1.-exp(-.00111*d);
 return mix(c,haze,k*.85)+vec3f(.105,.066,.023)*pow(toward,54.)*(.23+.77*smoothstep(1.,92.,d));
}
`
export const surveyShader = wgsl`
fn field(p:vec2f)->vec3f {
 let uv=clamp((p+.25)/512.+.5,vec2f(.001),vec2f(.999));
 let texel=textureSampleLevel(surveyMap,tiled,uv,0.);
 return vec3f(dot(texel.xy,vec2f(255.,.99609375))-16.,texel.z,texel.w*6.);
}
`
export const horizon =
  light +
  wgsl`
@vertex
fn vertex(@builtin(vertex_index) k:u32)->@builtin(position) vec4f {
 return vec4f(f32(k%2u)*4.-1.,f32(k/2u)*4.-1.,0.,1.);
}
fn fractal(p:vec2f)->f32 {
 var uv=p;
 var w=.51;
 var h=0.;
 for(var i=0;i<5;i++){
   h+=w*noise(uv);
   uv=vec2f(1.71*uv.x+1.21*uv.y,1.71*uv.y-1.21*uv.x)+37.9;
   w*=.495;
 }
 return h;
}
fn sky(ray:vec3f)->vec3f {
 let s=max(0.,dot(ray,sun()));
 let e=max(0.,ray.y);
 let glow=pow(s,4.);
 let mist=mix(vec3f(.831,.771,.705),vec3f(1.,.833,.633),glow);
 let blue=mix(vec3f(.294,.535,.704),vec3f(.117,.267,.452),smoothstep(.28,.86,e));
 var c=mix(mist,blue,1.-exp(-e*4.7));
 c=mix(c,vec3f(1.,.803,.567),.73*pow(s,13.));
 let uv=(ray.xz/(e+.028)+u.eye.xz*.0007)*vec2f(1.56,3.6)+vec2f(u.eye.w*.005,1.);
 let wisps=fractal(uv*.57);
 let m=fractal(uv+1.3*wisps);
 let bank=smoothstep(.39,.67,.74*m+.26*wisps)*smoothstep(.005,.07,e);
 let lightness=clamp(.42+1.7*(m-.5)+.4*glow,0.,1.);
 let cloud=mix(vec3f(.415,.459,.54),vec3f(1.,.89,.77),lightness);
 c=mix(c,cloud,bank*.82);
 c+=vec3f(.14,.106,.052)*smoothstep(.52,.69,wisps)*smoothstep(.08,.39,e);
 c=mix(c,vec3f(1.,.934,.763),pow(s,75.)*.91);
 c+=vec3f(.18,.136,.092)*pow(s,862.);
 let disc=1.-smoothstep(.000054,.000082,1.-s);
 return mix(c,vec3f(1.),disc);
}
// One height lookup field drives the silhouettes in the water, the lee of the
// cliffs and the surf. Distort the reflection in metres, never in screen UVs.
fn coastAt(p:vec2f)->vec3f{
 let uv=(p+.5)/1024.+.5;
 let local=textureSampleLevel(shoreMap,tiled,clamp(uv,vec2f(.001),vec2f(.999)),0.).rgb;
 let rim=smoothstep(476.,510.,max(abs(p.x),abs(p.y)));
 return mix(local,vec3f(0.,1.,0.),rim)*vec3f(127.5,31.875,1.);
}
fn sea(ray:vec3f)->vec3f {
 let d=u.eye.y/max(-ray.y,.0001);
 let p=u.eye.xz+ray.xz*d;
 let t=u.eye.w;
 let lee=coastAt(p);
 let swell=noise(p*vec2f(.081,.31)-t*.24);
 let chop=noise(p*vec2f(.73,3.12)+vec2f(.53*t,1.71*t)+swell);
 let ripple=fractal(p*vec2f(.32,1.59)+vec2f(.21*t,.53*t)+swell*.78);
 let wave=.66*ripple+.34*chop-.47;
 let facing=pow(max(0.,dot(ray,normalize(sun()*vec3f(1,-1,1)))),18.);
 let reflected=pow(max(0.,dot(ray.xz/max(.001,length(ray.xz)),normalize(sun().xz))),156.);
 let glare=reflected*exp(-abs(ray.y+.14)*4.8);
 var block=0.;
 let tilt=ray.xz+vec2f(chop-.5,ripple-.5)*.075;
 var step=3.4+wave;
 for(var i=0;i<7;i++){
   let height=coastAt(p+tilt*step).x+step*(ray.y+.33*wave);
   block=max(block,smoothstep(-.55,.45,height)*(1.-step*.0028));
   step*=1.88;
 }
 let lit=1.-smoothstep(.01,.84,lee.z+.24*wave);
 let haze=mix(vec3f(.576,.655,.725),vec3f(1.,.811,.631),facing);
 let skyColour=mix(vec3f(.305,.437,.526),vec3f(.805,.683,.545),facing);
 let cliffs=mix(vec3f(.156,.199,.226),vec3f(.355,.294,.251),facing);
 let fresnel=pow(1.-abs(ray.y),4.);
 let deep=mix(vec3f(.061,.153,.188),vec3f(.174,.306,.324),swell*.67+.22*lit);
 var c=mix(deep,mix(skyColour,cliffs,block),.28+.61*fresnel);
 c+=vec3f(.245,.258,.267)*wave*(.78+.72*lit);
 c*=.78+.22*lit;
 let surf=lee.y+wave*3.6+swell*2.;
 let arc=sin(1.22*surf+t*1.73+swell*3.14);
 let breaker=(1.-smoothstep(.7,10.,surf))*(.67+.23*arc+.34*wave);
 let foam=smoothstep(.45,.78,.61*chop+.39*ripple+.59*breaker)*breaker;
 c=mix(c,vec3f(.737,.797,.789)+lit*.13,foam);
 let caustic=smoothstep(.085,.31,wave+.082*swell);
 c+=vec3f(1.,.817,.589)*(.142+1.94*caustic)*glare*lit;
 return mix(c,haze,1.-exp(-max(0.,d-38.)*.00074));
}
@fragment
fn fragment(@builtin(position) coord:vec4f)->Out {
 let uv=coord.xy/view.outputSize;
 let delta=view.inverseViewProjection*vec4f(uv*vec2f(2,-2)+vec2f(-1,1),1.,1.);
 let ray=normalize(delta.xyz)*vec3f(1,1,-1);
 if(ray.y<0.){return Out(vec4f(sea(ray),1.));}
 return Out(vec4f(sky(ray),1.));
}
`

export const film = wgsl`
fn kernel(id:vec3u)->Out{
 let size=view.outputSize;
 let uv=(vec2f(id.xy)+.5)/size;
 let center=textureLoad(radiance,vec2i(id.xy),0);
 let c=center.rgb;
 let d=.71/size;
 let a=textureSampleLevel(radiance,glass,uv+d,0.);
 let b=textureSampleLevel(radiance,glass,uv-d,0.);
 let e=textureSampleLevel(radiance,glass,uv+d*vec2f(1,-1),0.);
 let f=textureSampleLevel(radiance,glass,uv+d*vec2f(-1,1),0.);
 let neighbours=(a+b+e+f)*.25;
 let avg=neighbours.rgb;
 let luma=vec3f(.2126,.7152,.0722);
 // Alpha carries partial plume coverage only. Reconstruct thin hairs from
 // the same native grid, including a bright one-pixel strand on dark rock.
 let missing=max(1.-center.a,1.6*(1.-neighbours.a));
 let range=max(max(a,b),max(e,f))-min(min(a,b),min(e,f));
 let contrast=max(dot(range.rgb,luma),abs(dot(c-avg,luma)));
 let soften=smoothstep(.081,.37,contrast);
 let fringe=smoothstep(.015,.71,missing)*smoothstep(.022,.20,contrast);
 let col=mix(c,avg,min(.82,.46*soften+.48*fringe));
 let grade=col+vec3f(.035,.026,.013)*col*(1.-col);
 let vignette=1.-.32*dot(uv-.5,uv-.5);
 return Out(vec4f(grade*vignette,1.));
}
`
