import { wgsl } from '@everlight/rendering'
import { rangeMetres } from './desert'

const detail = wgsl`
  fn fBm(p:vec2f)->f32{
    var a=p;
    var v=0.0;
    var w=0.51;
    for(var i=0;i<7;i++){
      v+=w*noise2(a);
      a=vec2f(1.66*a.x+1.23*a.y,-1.23*a.x+1.66*a.y)+5.81;
      w*=0.5;
    }
    return v;
  }

  // Screen derivatives give the world gradient of a relief field on any mesh,
  // including the non-uniformly subdivided terrain. Bound grazing-angle slopes.
  fn relief(n:vec3f, dx:vec3f, dy:vec3f, height:vec2f)->vec3f {
    let x=cross(dy,n);
    let y=cross(n,dx);
    let det=dot(dx,x);
    let g=(height.x*x+height.y*y)*sign(det)/max(0.00000001,abs(det));
    return normalize(n-g/max(1.0,length(g)*1.7));
  }
`

export const foundry = wgsl`
  ${detail}
  // Density in the vertical passages is highest under the roof opening. March
  // towards the surface, integrating only air that can actually see the light.
  fn shaft(eye:vec3f,ray:vec3f,d:f32)->vec3f{
    let limit=min(540.0,d);
    let shift=fract(hash21(floor(ray.xy*9317.0))+u.disc.y*7.0);
    var lit=0.0;
    for(var j=0;j<16;j++){
      let t=(f32(j)+shift)/16.0;
      let q=eye+ray*(limit*t);
      let density=0.40+0.60*noise2((q.xz+q.y*vec2f(.052,.155))*0.063);
      lit+=visible_sky(q)*density;
    }
    let up=max(0.0,ray.y);
    let strip=exp(-abs(ray.x+0.057+0.105*abs(ray.z))*10.0);
    let scatter=0.066+0.36*lit/16.0+0.21*up*up+0.18*strip*up;
    let opacity=1.0-exp(-pow(limit*.00215,1.83));
    return vec3f(.87,.945,1.0)*scatter*opacity;
  }

  fn scan_surface(p:vec3f,eye:vec3f,normal:vec3f,uv:vec2f,tint:vec3f,extra:vec4f,layer:i32)->vec4f{
    let local=p-vec3f(0.0,72.0,-60.0);
    let d=length(eye-p);
    let v=(eye-p)/d;
    let n=normal*select(-1.0,1.0,dot(normal,v)>=0.0);
    let arc=length(local*vec3f(1.0,0.66,1.0));
    let pulse=scan_field(arc/108.0);
    let k=extra.x;
    let ice=vec3f(.60,.93,1.0);
    let amber=vec3f(1.0,.57,.274);
    let vertical=select(p.xy,p.zy,abs(n.x)>.65);
    let q=select(vertical,p.xz,abs(n.y)>.62);
    let panel=q/vec2f(5.84,10.8);
    let seam=abs(fract(panel+.5)-.5);
    let joint=min(seam.x,seam.y*1.85);
    let bolt=length((abs(fract(panel)-.5)-.45)*vec2f(1.0,1.85));
    let h=hash21(floor(panel));
    let stone=fBm(q*vec2f(.97,.48)+7.0*h);
    let wet=fBm(q*vec2f(3.4,.127)+1.5*stone);
    let pits=noise2(q*47.0);
    let reliefHeight=stone*.047+wet*.026+pits*.005+.028*smoothstep(.0006,.006,joint);
    let m=relief(n,dpdx(p),dpdy(p),vec2f(dpdx(reliefHeight),dpdy(reliefHeight)));
    let light=sunlight();
    let visible=visibility(p,n);
    let sun=vec3f(.92,.975,1.0)*visible;
    let grazing=1.0-saturate(dot(m,v));
    var c=vec3f(0.0);
    if(k<3.5){
      let pitch=select(vec2f(1560.0,34.0),vec2f(2510.0,10.0),extra.y>0.5);
      let grate=abs(fract(uv*pitch)-0.5);
      if(k>2.5 && max(grate.x,grate.y)<select(0.331,0.449,extra.y>0.5)){return vec4f(-1.0);}
      let steel=k>1.5;
      let crust=.33+1.28*stone;
      let base=tint*tint*(.36+h*.6+stone*.65)*(.59+pits*.79)*crust;
      let grime=(.12+.88*smoothstep(.0003,.0064,joint))*(.25+.75*smoothstep(.006,.012,bolt));
      let damp=smoothstep(.35,.85,wet+stone*.13);
      let metal=select(.05,.74,steel);
      let rough=select(.87-.46*damp,.32+.29*stone,steel);
      let reflected=reflect(-v,m);
      let window=exp(-abs(reflected.x+.11)*7.1)*pow(max(.0,reflected.y),1.64);
      let slit=pow(grazing,2.3)*(.009+.026*stone)+window*(.024+.20*damp)*pow(crust,2.6);
      let sky=.063+.15*max(.0,m.y+.25)+.133*abs(n.x)+.051*max(.0,-v.y);
      let ambience=base*sky+vec3f(.93,.96,1.0)*slit*(.21+.66*damp+.07*pits);
      let directSun=direct(m,v,light,base,rough,metal)*sun*3.42;
      c=(ambience+directSun)*select(grime,1.0,steel);
      if(steel){
        c+=vec3f(.77,.86,.98)*(.011+.024*wet)*pow(max(.0,reflected.y),3.0);
        // The near bridge has a lamp every 4.4 m. Measure distance in its local basis.
        let walk=p.xz+vec2f(0.0,26.8);
        let t=dot(walk,vec2f(.39934,-.9168));
        let z=dot(walk,vec2f(.9168,.39934));
        let along=max(.0,abs(fract((t-1.1)/4.4+.5)-.5)*4.4-.32);
        let lamp=vec3f(along,p.y-6.63,z-1.59);
        c+=amber*.0072/(.032+dot(lamp,lamp));
      }
      let iso=1.0-smoothstep(.008,.033,abs(fract(arc*.256*u.density)-.5));
      let lattice=(1.0-smoothstep(.0,.005,joint))*step(.80,h);
      c+=ice*(pulse.x*.48+pulse.z*.14+pulse.y*(.006*iso+.06*lattice));
    }else if(k<4.5){
      c=amber*mix(16.0,2.6,smoothstep(15.0,120.0,d));
    }else if(k<5.5){
      let edge=pow(1.0-abs(dot(n,v)),3.0);
      c=vec3f(.82,.9,.97)*(.002+stone*.018+edge*.08+.05*max(.0,dot(n,light)));
      c+=amber*(.06+.62*exp(-abs(uv.y)*.62))*exp(-abs(uv.x)*3.8);
    }else if(k<6.5){
      c=amber*(3.0+96.0*exp(-length(local)*.71));
    }else if(k<9.5){
      if(u.gain<=.001){return vec4f(-1.0);}
      let level=u.gain*.71+pulse.y*.35;
      if(k<7.5){
        let teeth=uv.x*103.0*u.density-u.phase*10.0;
        let bar=1.0-smoothstep(.055,.128,abs(fract(teeth)-.5));
        let edge=smoothstep(.30,.465,abs(uv.y-.5));
        let ruler=bar*step(select(.60,.27,fract(teeth*.2)>.8),uv.y);
        let channel=step(.86,hash21(vec2f(floor(teeth),floor(uv.y*5.0))));
        let filament=1.0-smoothstep(.014,.061,abs(uv.y-.21));
        c=ice*level*select(.34+4.1*edge+3.9*ruler+channel*1.72+2.5*filament,2.89,extra.y>.5);
      }else if(k<8.5){
        let hash=hash21(floor(p.xz*10.0));
        let dash=fract(p.y*.146+hash+u.phase*3.0);
        c=ice*level*(.19+.52*hash+2.05*step(.965,dash)+pulse.x*1.85+pulse.z*.57);
      }else{
        c=ice*(level*1.55+pulse.z*2.0);
      }
    }else{
      return vec4f(vec3f(4.92,5.66,6.35),0.0);
    }
    let transmittance=exp(-d*.00295);
    c=c*transmittance+shaft(eye,-v,d);
    return vec4f(c,select(0.0,1.0,k<3.5));
  }
`

export const ash = wgsl`
  ${detail}
  fn mountains(ray:vec3f)->vec3f{
    let l=sunlight();
    let x=ray.x-.47*ray.z;
    let uv=ray.xz/max(.061,ray.y+.071);
    let wind=vec2f(uv.x*.86+uv.y*.35,uv.y*.82-uv.x*.27);
    let veil=fBm(wind*1.34+vec2f(13.1,1.4));
    let layers=fBm(wind*vec2f(1.25,2.83)+1.23*veil);
    let streaks=fBm(wind*vec2f(4.1,8.9)+2.04*layers+2.65*veil);
    let cloud=.74*layers+.26*streaks+.19*veil;
    let scattering=pow(max(.0,dot(l,ray)),5.0);
    let cover=smoothstep(.01,.23,ray.y);
    let sky=vec3f(1.0,.681,.421);
    let horizon=sky*(.54+.16*scattering);
    let sunbreak=exp(-length((ray.xy-vec2f(.18,.28))*vec2f(1.1,1.75))*3.2);
    var c=mix(horizon,sky*(.36+.59*scattering+1.23*sunbreak)*exp((cloud-.61)*3.94),cover);
    c+=vec3f(.10,.116,.13)*(1.0-cover);
    // Layers of increasingly rugged peaks through warm suspended dust.
    for(var i=0;i<4;i++){
      let k=f32(i);
      let base=x*(12.0+2.8*k)+k*7.71;
      let u1=vec2f(base,k*2.23);
      let crags=.54*fBm(u1*1.64)+.22*fBm(u1*5.25)+.24*abs(2.0*noise2(u1*2.7)-1.0);
      let ridge=.004+.017*(crags-.21)+.003*cos(x*26.0+k)-.0057*k+.0022*(noise2(u1*18.0)-.5);
      let slope=smoothstep(.0,.016,ridge-ray.y);
      let stone=vec3f(.62,.446,.306)*(.76-.122*k+.21*crags+.08*slope+.18*scattering);
      c=mix(stone,c,smoothstep(ridge-.00032,ridge+.00029,ray.y));
    }
    return c;
  }
  // A shallow wind layer in front of the receiver. Integrate density towards the
  // eye and shear the upper part downwind. Dust scatters sunlight and the scan.
  fn drift(p:vec3f,v:vec3f,d:f32,seed:f32)->vec3f {
    let breeze=sin(u.phase*6.283185);
    var dust=vec3f(0.0);
    let path=min(d,2.5/max(.025,v.y));
    for(var j=0;j<12;j++){
      let t=path*(f32(j)+seed)/12.0;
      let q=p+v*t;
      let altitude=max(0.0,q.y-.13);
      let coord=q.xz-vec2f(1.48*altitude+.94*breeze,.14*altitude);
      let first=noise2(coord*vec2f(.28,.76)+.27*altitude);
      let plume=noise2(coord*vec2f(.24,.48)+2.2*first+vec2f(5.6,2.31));
      let wisp=noise2(coord*vec2f(.54,2.26)+altitude+.91*plume);
      let density=pow(smoothstep(.46,.91,.58*plume+.23*first+.19*wisp),2.0);
      let gap=abs(length(q.xz)-u.phase*${rangeMetres}.0);
      let hot=exp(-gap*1.05)*u.gain*(1.0-smoothstep(.86,1.0,u.phase));
      let glow=.18+1.8*hot;
      dust+=vec3f(1.0,.626,.319)*density*glow*exp(-altitude*2.38);
    }
    return dust*(path*.011);
  }
  fn scan_surface(p:vec3f,eye:vec3f,normal:vec3f,uv:vec2f,tint:vec3f,extra:vec4f,layer:i32)->vec4f{
    let kind=extra.x;
    let d=length(eye-p);
    let v=(eye-p)/d;
    let n=normal*select(-1.0,1.0,dot(normal,v)>=0.0);
    let gold=vec3f(1.0,.57,.238);
    let r=length(p.xz);
    let lightDir=sunlight();
    let cut=p.y*10.5*u.density;
    let dc=max(.0001,length(vec2f(dpdx(cut),dpdy(cut))));
    let field=scan_field(r/${rangeMetres}.0);
    let rise=1.0-smoothstep(.0,.18,u.phase);
    let f=select(p.xz,p.xy+p.z*.35,kind>1.5);
    let grit=hash21(floor(f*188.0));
    let erosion=fBm(f*vec2f(1.12,3.41)+noise2(f*2.31)*.74);
    let strata=fBm(f*vec2f(.41,2.1)+erosion*.84);
    let sand=noise2(f*42.0);
    let ripples=sin(f.x*6.8+f.y*25.0+strata*7.5+erosion*4.1);
    let stone=kind>1.5;
    let patina=fBm(f*5.8+vec2f(strata*3.0,erosion*2.3));
    let pore=noise2(f*49.0+patina*2.0);
    let pits=smoothstep(.69,.92,pore);
    let castHeight=.024*erosion+.014*patina+.0013*sand-.0016*pits;
    let bump=select(.012*erosion+.0031*ripples+.0028*sand+.0015*grit,
      castHeight+select(.001*grit,.0,kind>2.5),stone);
    let m=relief(n,dpdx(p),dpdy(p),vec2f(dpdx(bump),dpdy(bump)));
    var c=vec3f(0.0);
    if(kind<.5){
      c=mountains(-v);
    }else if(kind<2.5){
      let visible=visibility(p,n);
      let detailFade=1.0-smoothstep(22.0,104.0,d);
      let ashColor=vec3f(.051,.044,.039);
      let base=ashColor*mix(1.0,.42+erosion*.56+grit*.36+sand*.21,detailFade)*select(1.0,.71,stone);
      let albedo=base*(.72+.48*strata);
      let ambient=albedo*(.145+.063*m.y);
      let roughness=select(.76+.12*strata,.56+.25*erosion,stone);
      let shine=direct(m,v,lightDir,albedo,roughness,.11);
      let back=pow(saturate(dot(reflect(-v,m),lightDir)),8.0);
      let highlights=vec3f(1.0,.78,.52)*(shine*2.9+.021*back)*visible;
      c=ambient+highlights*(.55+.72*grit);
      c*=1.0-.78*exp(-r*r*.034);
      let fog=1.0-exp(-max(.0,d-38.0)*.0046);
      let far=vec3f(.173,.139,.112)*(.81+.29*noise2(p.xz*vec2f(.014,.19)));
      c=mix(c,far,fog*fog*.89);
      let iso=1.0-smoothstep(.045,.73,abs(fract(cut+.5)-.5)/dc);
      let reveal=field.y*smoothstep(13.0,27.0,r)*(1.0-smoothstep(.14,.72,dc));
      let h=iso*reveal*(.21+.42*erosion)*select(1.0,.086,stone);
      let dist=abs(r-u.phase*${rangeMetres}.0);
      let band=exp(-dist*14.0)*field.z;
      let arc=field.x*(1.78+1.14*grit)+band*8.7;
      let reflected=(.28+.63*grit+.41*erosion)*field.z*exp(-dist*.78);
      c+=gold*(h+arc+reflected+.86*rise*u.gain*exp(-r*r*.78));
      let shift=fract(hash21(floor(v.xy*9317.0))+u.disc.x*7.0);
      c+=drift(p,v,d,shift);
    }else if(kind<3.5){
      // The shell stores a chamfer mask and finish number per face. Abrasion
      // exposes lighter metal along the bevels but leaves the cast skins matte.
      let inside=uv.x < -.5 || uv.y<.5;
      let trim=uv.y>1.5;
      let wear=saturate(max(0.0,uv.x)*(.52+.84*patina)+.36*smoothstep(.57,.81,erosion));
      let etch=noise2(vec2f(f.x*36.0+f.y*3.0,f.y*.41)+patina*.92);
      let scuff=smoothstep(.71,.91,etch)*smoothstep(.33,.63,patina);
      let scale=pow(.41+.37*strata+.48*patina+.185*grit+.082*etch,3.0);
      let carbon=vec3f(.071,.060,.055);
      let bronze=vec3f(.209,.158,.119);
      let alloy=mix(select(carbon,bronze,trim),vec3f(.51,.384,.247),wear);
      let finish=alloy*scale*(1.0-.71*pits+.59*scuff)*select(1.0,.18,inside);
      let rough=clamp(.89-.19*patina-.12*grit-.147*wear-select(.0,.126,trim),.36,.93);
      let metal=select(.26,.56,trim)+wear*.17;
      let gloss=direct(m,v,lightDir,finish,rough,metal);
      let light=visibility(p,n);
      let key=normalize(vec3f(-.67,.81,.09));
      let fill=direct(m,v,key,finish,max(.58,rough),metal);
      let refl=reflect(-v,m);
      let sky=smoothstep(-.12-rough*.5,.12+rough*.43,refl.y);
      let ambient=mix(vec3f(.026,.021,.02),vec3f(.53,.42,.32),sky);
      let edge=brdf_fresnel(mix(vec3f(.04),finish,metal),saturate(dot(m,v)));
      let bounce=finish*(.068+.23*saturate(m.y+.18));
      let recess=select(1.0,.28,inside);
      c=bounce+(gloss*vec3f(7.61,5.43,3.39)*light+fill*vec3f(.94,.85,.78))*recess;
      c+=ambient*edge*(1.0-.81*rough)*recess;
      let slot=exp(-abs(p.x)*9.5)*smoothstep(4.2,5.4,p.y)*(1.0-smoothstep(22.29,23.45,p.y));
      c+=gold*(.43+.46*rise)*slot*(.29+.55*patina+.47*scuff);
    }else if(kind<4.5){
      c=gold*(4.8+21.0*pow(max(.0,sin(uv.y*3.141593)),2.0)+rise*12.0);
    }else{
      let arrival=scan_field(extra.y);
      let s=vec2f((uv.x-.5)*1.86,1.0-uv.y);
      let y=s.y*extra.z;
      let tip=.62+.069*sin(extra.w+6.283185*u.phase);
      let shaft=abs(s.x)<.012 && s.y<tip;
      let rung=floor(y*4.75+.5);
      let tick=abs(y-rung/4.75)<.008 && abs(s.x)<.04+.43*pow(hash21(vec2f(rung,extra.w)),2.0) && s.y<tip;
      let grid=vec2f(s.x,y-2.5*u.phase)*vec2f(4.0,6.0);
      let seed=hash21(floor(grid));
      let offset=fract(grid)-.17-.6*vec2f(seed,fract(seed*13.0));
      let spark=length(offset)<.088 && abs(s.x)<.11+.53*pow(s.y,2.0) && seed<.35;
      let root=length(vec2f(s.x,y-.12));
      if(arrival.y<.02 || s.y>arrival.y*1.05 || !(shaft||tick||spark||root<.081)){return vec4f(-1.0);}
      c=gold*(select(1.56,3.21,spark)+34.0*exp(-root*15.0))*arrival.y;
    }
    return vec4f(c,select(.0,1.0,kind>.5 && kind<3.5));
  }
`
