import { wgsl } from '@everlight/rendering'
import { light } from './light'
import { decode } from './packing'
import { illumination } from './sun'
import {
  habit,
  crownNodes,
  sprayStart,
  shootNodes,
  tubeNodes,
  structure,
  twigReach,
  tipsPerBranch,
  budReach,
} from './ramification'
import type { Form } from './forest'

const bole = wgsl`
 if(id>=${crownNodes}u && id<${sprayStart}u){
   let index=id-${crownNodes}u;
   let v=pointsOnBole(index/${habit.sides + 1}u);
   let around=f32(index%${habit.sides + 1}u)/${habit.sides}.;
   let theta=around*6.2831853+form.w*6.28+.86*v;
   let feet=1.-smoothstep(.0,.093,v);
   let shoulder=.57+.43*sin(theta*5.+form.z*6.28);
   let radius=(.0157-.0147*v)*(.71+.46*form.y)*(1.+feet*shoulder*1.46+.059*sin(theta*3.+v*3.1));
   let outward=vec2f(cos(theta),sin(theta));
   let stemPos=stem(ht,bias,wind,v);
   let p=base+stemPos+xys(outward*radius*ht*detail,-.19*feet*shoulder);
   let direct=max(0.,dot(outward,sunlight().xz)+feet*.187);
   let bark=mix(vec3f(.315,.241,.173),vec3f(.574,.521,.417),gold);
   let shade=vec3f(.537,.582,.652)+vec3f(.88,.697,.41)*direct*sun;
   let dye=bark*shade*(.57+.38*smoothstep(.013,.076,v)+.14*form.w);
   let st=vec2f(around,stemPos.y+form.x*11.);
   return Tree(project(p),st,vec4f(dye,-1.-gold),haze,p+u.eye.xyz);
 }
`

const branching = wgsl`
 let ring=index/${habit.limbs}u;
 let random=scatter(key+index*2246822519u);
 let rnd=scatter(key+index*3266489917u+761u);
 let v=(f32(ring)+random.x*.99)/${habit.whorls}.;
 let theta=f32(index%${habit.limbs}u)*.8975979+f32(ring)*2.39996+form.x*6.283+random.y*.68;
 let radial=vec2f(sin(theta),cos(theta));
 let side=vec2f(radial.y,-radial.x);
 let skirt=.103+.15*form.y;
 let level=mix(skirt+(.973-skirt)*v,.117+form.y*.143+.512*v,gold);
 let start=base+stem(ht,bias,wind,level);
 let extentM=mix((.183+.054*form.x)*(1.-.924*v*v),(.218+.113*form.x)*(.662+.36*sin(3.32*v))*(1.-.61*v*v*v),gold);
 let spanM=ht*extentM*(.48+.676*random.z)*sqrt(detail);
 let rise=mix(-.369+.57*v+.41*(rnd.x-.4),.596+.917*rnd.x+.421*v,gold);
 let aimHeight=(.435+.473*v+.169*rnd.y-level)*ht;
 let lift=mix(rise,min(.48*rise+.52*aimHeight/max(.02,spanM),(1.022-level)*ht/max(.02,spanM)),gold);
 let pulse=sin(.78*u.eye.w+form.w*5.7+1.3*v);
 let bow=mix(.073+.145*rnd.z,.097+.198*rnd.z,gold)+.022*pulse;
 let skew=.19*(rnd.y-.5);
 let roll=1.08*(random.w-.5)+.15*pulse;
 let kind=select(floor(rnd.w*5.99),6.+floor(1.99*rnd.w),gold>.5);
 let facing=clamp(dot(radial,sunlight().xz)*.59+.58+v*.26,.06,1.28);
 let tint=mix(vec3f(.421,.503,.591),vec3f(1.111,1.037,.834),facing*sun);
 let wax=mix(vec3f(.856,.911,.939),vec3f(1.127,1.025,.758),form.z);
 let autumn=mix(vec3f(.912,.448,.381),vec3f(1.091,1.23,.853),fract(variety*.437));
 let leaf=tint*mix(wax,autumn,gold)*(.643+.313*v+.276*random.w);
`
const primaryFan = wgsl`
 if(id>=${sprayStart}u){
   let index=(id-${sprayStart}u)/9u;
   let vertexId=(id-${sprayStart}u)%9u;
   ${branching}
   let t=f32(vertexId/3u)*.5;
   let unitX=.5*f32(vertexId%3u);
   let offset=unitX-.5;
   let widthM=spanM*mix(.67+.46*rnd.z,1.071+.61*rnd.x,gold);
   let span=side*widthM*offset;
   let height=widthM*(roll*offset-abs(offset)*mix(.515-.24*v,-.591,gold));
   let p=start+spine(radial,spanM,lift,bow,skew,t)+xys(span,height);
   let st=(vec2f(kind%4.,floor(kind*.25))+vec2f(unitX,1.-t))/vec2f(4.,2.);
   let colour=leaf*(.597+.58*t+.11*offset);
   return Tree(project(p),st,vec4f(colour,2.35-.27*v),haze,p+u.eye.xyz);
 }
`
const forkFrame = wgsl`
 let q=scatter(key+(index*${habit.forks}u+fork)*1597334677u);
 let dir=2.*f32(fork%2u)-1.;
 let terminal=fork>=${habit.forks - 2}u;
 let knot=mix(.163,.36,gold)+mix(.713,.551,gold)*(f32(fork)+q.x)/${habit.forks - 2}.;
 let t=select(knot,.855+.114*q.x,terminal);
 let point=start+spine(radial,spanM,lift,bow,skew,t);
 let along=select(radial*(.328+.552*q.z)+side*dir*(.982-.514*q.z),radial*.92+side*dir*(.253+q.z*.36),terminal);
 let droop=mix(-.85+.95*q.w+.381*v,.127+1.07*q.w,gold);
 let axis=xys(along,select(droop+.14*pulse,lift+.183+q.w*.58,terminal));
 let size=spanM*(mix(.297,.436,gold)+.336*q.y)*(1.-.49*t)*close;
`
const buds = wgsl`
 let sprout=id/6u;
 let index=sprout/${tipsPerBranch}u;
 let fork=(sprout/${habit.buds}u)%${habit.forks}u;
 let lamina=sprout%${habit.buds}u;
 let unitX=f32(id%3u)*.5;
 let end=f32((id%6u)/3u);
 ${branching}
 ${forkFrame}
 let c=scatter(key+sprout*1103515245u);
 let angle=f32(lamina)*2.39996+q.x*6.283;
 let fresh=.283+.675*(f32(lamina)+c.z)/${habit.buds}.;
 let basePoint=point+axis*(size*fresh);
 let fan=xys(side*cos(angle),sin(angle));
 let breeze=.22*sin(u.eye.w*3.8+basePoint.x*.87+3.72*c.y);
 let direction=normalize(axis*.77+fan*(.537+.79*c.w)+vec3f(breeze,.19+.132*gold,.05));
 let rib=normalize(cross(direction,xys(side,1.17+q.z)));
 let normal=normalize(cross(rib,direction));
 let area=1.-smoothstep(.56,1.,distanceM/(${budReach}.*u.growth.y));
 let bladeM=min(mix(.287,.154,gold),.43*size)*(.704+.507*c.y)*area;
 let x=unitX-.5;
 let blade=(rib*x+normal*(abs(x)*(.32+.38*c.x)))*mix(.535,.793,gold);
 let p=basePoint+bladeM*(direction*end+blade);
 let dye=leaf*(.872+.28*c.w+.248*end+.25*x);
 let slot=step(.53,c.x);
 return Tree(project(p),vec2f(unitX,1.-end),vec4f(dye,gold+slot*2.),haze,p+u.eye.xyz);
`
const budColour = wgsl`
 let species=floor(in.dye.w+.5);
 let halfLeaf=species%2.;
 let sprig=textureSample(tips,tiled,vec2f((in.uv.x+floor(species*.5))*.5,in.uv.y));
 var q=sprig;
 if(halfLeaf>.5){
   let side=abs(2.*in.uv.x-1.);
   let height=clamp(in.uv.y,.0,1.);
   let margin=pow(max(.0,sin(height*3.1415926)),.72)*(.73+.39*height)+.037*sin(91.*height);
   let midrib=1.-smoothstep(.012,.057,side);
   let vein=midrib+.19*smoothstep(.66,.983,sin(45.*height+side*8.1));
   let value=.829+.19*vein+.21*side;
   q=vec4f(vec3f(.976,.671,.143)*value,select(0.,1.,side<margin));
 }
 if(q.a<.32){discard;}
 let sun=visibility(in.world+sunlight()*.61,1.);
 let dye=q.rgb*in.dye.rgb*mix(vec3f(.634,.751,.882),vec3f(1.06),sun);
 return Out(vec4f(in.haze.rgb+dye*in.haze.w,1.));
`
const scions = wgsl`
 let index=id/${shootNodes}u;
 let part=id%${shootNodes}u;
 ${branching}
 if(part<${tubeNodes}u){
   let t=f32(part/${habit.tubeSides}u)*.5;
   let round=f32(part%${habit.tubeSides}u)*${(2 * Math.PI) / habit.tubeSides}+random.z;
   let widthM=(.0043+.0039*gold)*(.68+.56*random.z)*ht*(1.-.979*t)*(1.-.64*v)*close;
   let uphill=normalize(xys(-radial*lift,1.));
   let norm=uphill*cos(round)+xys(side,0.)*sin(round);
   let p=start+spine(radial,spanM,lift,bow,skew,t)+widthM*norm;
   let direct=clamp(.26+.74*dot(norm,sunlight()),.0,1.);
   let bark=mix(vec3f(.253,.191,.141),vec3f(.43,.39,.324),gold);
   let dye=bark*(.55+.31*dot(norm,vec3f(.41,.77,.12))+.74*direct*sun)*(.88+.32*t);
   let rind=vec2f(dot(norm,vec3f(.36,.19,.23))+random.w,t*spanM*.64);
   return Tree(project(p),rind,vec4f(dye,-3.),haze,p+u.eye.xyz);
 }
 let fork=(part-${tubeNodes}u)/4u;
 let local=(part-${tubeNodes}u)%4u;
 ${forkFrame}
 let turn=normalize(xys(vec2f(along.y,-along.x),.82*dir+roll));
 let across=f32(local%2u)-.5;
 let end=f32(local/2u);
 let p=point+size*(axis*end+turn*across*(.55+.47*q.x));
 let slot=select(floor(q.x*5.99),6.+floor(1.99*q.x),gold>.5);
 let st=(vec2f(slot%4.,floor(slot*.25))+vec2f(across+.5,1.-end))/vec2f(4.,2.);
 let lit=leaf*(.853+.336*q.y+.242*end+.15*across);
 return Tree(project(p),st,vec4f(lit,2.29-.215*v),haze,p+u.eye.xyz);
`

const wood = wgsl`
 let height=in.uv.y;
 let line=in.uv.x+.0073*sin(3.*height)+.0028*sin(height*8.+in.uv.x*6.283);
 let track=textureSample(weather,tiled,vec2f(line*3.,.19*height));
 let pores=textureSample(weather,tiled,vec2f(line*8.,.87*height)+.029*track.r);
 let pale=textureSample(weather,tiled,vec2f(line,1.39*height)+.007*track.g);
 if(in.dye.w<0.){
   let ridge=smoothstep(.245,.745,track.r+.291*(pores.r-.5));
   let cracks=smoothstep(.77,.937,track.g+.147*pores.g);
   let flake=.659+.672*ridge+.49*(pores.g-.5)+.224*pores.b-.42*cracks;
   let lenticel=smoothstep(.28,.413,pale.r-.19*(track.g-.58));
   let stripe=smoothstep(.626,.808,pale.g+.179*(pale.b-.5)+.237*(track.b-.5));
   let aspen=(.42+.597*lenticel+.103*pale.b+.331*(track.r-.5))*(1.-.21*cracks-.53*stripe);
   let value=select(select(flake,aspen,in.dye.w< -1.5),1.,in.dye.w< -2.5);
   let shell=in.dye.rgb*value*(.775+.31*visibility(in.world+sunlight()*.35,1.));
   return Out(vec4f(in.haze.rgb+shell*in.haze.w,1.));
 }
`
export function trees(form: Form | 'twigs' | 'buds') {
  const detail = form === 'boughs',
    twigs = form === 'twigs',
    tips = form === 'buds',
    near = twigs || tips,
    far = form === 'moments'
  return (
    light +
    decode +
    (far ? '' : illumination) +
    (detail || near ? structure : '') +
    wgsl`
struct Tree {
 @builtin(position) position:vec4f,
 @location(0) uv:vec2f,
 @location(1) dye:vec4f,
 @location(2) haze:vec4f,
 @location(3) world:vec3f,
}
@vertex fn vertex(@builtin(vertex_index) id:u32,@location(0) bits:vec2u)->Tree{
 let root=anchor(bits);
 let sun=lightOf(bits);
 let variety=varietyOf(bits);
 let gold=step(15.5,variety);
 let ht=root.w;
 let base=root.xyz-u.eye.xyz;
 let d=length(base);
 let wind=.16*sin(u.eye.w*1.1+root.x*.17+root.z*.08)+.073*sin(u.eye.w*2.46+root.x*.29);
 let low=air(vec3f(0.),base);
 let haze=vec4f(low,air(vec3f(1.),base).x-low.x);
 ${
   detail || near
     ? wgsl`
 let key=bits.x^(bits.y*2246822519u);
 let form=scatter(key+123u);
 let bias=(form.xy-.5)*mix(.087,.18,gold);
 let detail=1.-smoothstep(.39*u.origin.z,.93*u.origin.z,d);
 let distanceM=length(base+vec3f(0.,clamp(-base.y,0.,ht),0.));
 let close=u.growth.z*(1.-smoothstep(.63,1.,distanceM/(${twigReach}.*u.growth.y)));
 `
     : ''
 }
 ${
   tips
     ? buds
     : twigs
       ? scions
       : wgsl`
 ${detail ? bole + primaryFan : ''}
 let uv=${detail ? 'vec2f(f32(id%7u),f32(id/7u))/6.' : 'vec2f(f32(id%2u),f32(id/2u))'};
 let toward=normalize(vec2f(-base.z,base.x)+vec2f(.0001));
 let across=mix(u.look.xy,-toward,smoothstep(0.,66.,d));
 let top=1.-uv.y;
 let extent=ht*mix(.69,.87,gold);
 let lean=(uv.x-.5)*extent+wind*top*top;
 let horizontal=vec2f(-across.y,across.x);
 let down=clamp(-base.y/max(1.,d),0.,1.);
 let offset=across*lean+horizontal*extent*down*top*(top-.55)*smoothstep(13.,56.,d);
 var p=base+vec3f(offset.x,ht*top,offset.y);
 ${
   detail
     ? wgsl`
 let roundness=(1.-4.*(uv.x-.5)*(uv.x-.5))*4.*top*(1.-top);
 let bend=detail*roundness*extent*(.057+.026*sin(root.x+uv.y*26.+uv.x*5.));
 let middle=stem(ht,bias,wind,top);
 p-=xys(across*lean*(.52*detail+.48*close),0.);
 p+=xys(middle.xz*detail-horizontal*bend*(1.-close),0.);
 `
     : ''
 }
 let coords=(vec2f(variety%8.,floor(variety*.125))+uv)/vec2f(8.,4.);
 let tint=fract(dot(root.xz,vec2f(.314,.715)));
 let direct=mix(vec3f(.324,.42,.556),vec3f(1.146,1.005,.797),sun);
 let dye=direct*(.72+.39*tint);
 return Tree(project(p),coords,vec4f(dye,uv.y),haze,p+u.eye.xyz);
 `
 }
}
@fragment fn fragment(in:Tree)->Out {
 ${
   tips
     ? budColour
     : wgsl`
 ${
   twigs
     ? wgsl`
 let q=textureSample(branch,tiled,in.uv);
 let ridges=textureSample(weather,tiled,in.uv*vec2f(2.7,.65));
 if(in.dye.w<0.){
   let fibre=.662+.697*ridges.g+.34*(ridges.r-.5);
   let c=in.dye.rgb*fibre*(.78+.28*visibility(in.world,1.));
   return Out(vec4f(in.haze.rgb+c*in.haze.w,1.));
 }
 `
     : wgsl`
 var q=${far ? 'textureSampleLevel(foliage,tiled,in.uv,clamp(4.+log2(max(1.,length(in.world-u.eye.xyz)/u.origin.w)),4.,5.))' : 'textureSample(foliage,tiled,in.uv)'};
 ${
   detail
     ? wgsl`
 let spray=textureSample(branch,tiled,in.uv);
 ${wood}
 if(in.dye.w>1.5){q=spray;}
 `
     : ''
 }
 `
 }
 if(q.a<.315){discard;}
 let sun=${far ? '1.' : 'visibility(in.world+sunlight()*2.6,1.)'};
 let c=q.rgb*in.dye.rgb*(1.22-.72*(in.dye.w%2.))*mix(vec3f(.55,.682,.84),vec3f(1.),sun);
 return Out(vec4f(in.haze.rgb+c*in.haze.a,1.));
 `
 }
}
`
  )
}
