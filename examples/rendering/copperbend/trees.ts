import { wgsl } from '@everlight/rendering'
import { light } from './light'
import { decode } from './packing'
import { sectionVertex } from './sections'
import { specimen } from './botany'
import { illumination } from './sun'
import {
  habit,
  branches,
  crownNodes,
  sprayStart,
  shootNodes,
  tubeNodes,
  tubeStride,
  fanNodes,
  limbSegments,
  forkNodes,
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
   let rootRib=pow(.5+.5*sin(theta*5.+form.z*6.28+1.5*v),2.);
   let shoulder=.23+.81*rootRib+.12*sin(3.*theta+form.y*6.28);
   let radius=(.0157-.0147*v)*(.71+.46*form.y)*(1.+feet*shoulder*1.93+.059*sin(theta*3.+v*3.1)+.021*cos(theta*8.+form.y*12.));
   let outward=vec2f(cos(theta),sin(theta));
   let stemPos=stem(ht,bias,wind,v);
   let p=base+stemPos+xys(outward*radius*ht*detail,-.19*feet*shoulder);
   let direct=max(0.,dot(outward,sunlight().xz)+feet*.187);
   let bark=mix(vec3f(.315,.241,.173),vec3f(.574,.521,.417),gold);
   let shade=vec3f(.537,.582,.652)+vec3f(.88,.697,.41)*direct*sun;
   let dye=bark*shade*(.57+.38*smoothstep(.013,.076,v)+.14*form.w);
   let circumference=clamp(round(.101*ht),1.,3.);
   let st=vec2f(around*circumference+form.z,stemPos.y+form.x*11.);
   let n=normalize(xys(outward+vec2f(-outward.y,outward.x)*feet*(rootRib-.5),.09+feet*shoulder*.63));
   return Tree(project(p),st,vec4f(dye,-1.-gold),haze,p+u.eye.xyz,vec4f(n,stemPos.y));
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
 let extentM=mix((.183+.054*form.x)*(1.-.924*v*v),(.214+.108*form.x)*(.763+.323*sin(3.44*v))*(1.-.42*v*v*v),gold);
 let spanM=ht*extentM*(.48+.676*random.z)*sqrt(detail);
 let rise=mix(-.369+.57*v+.41*(rnd.x-.4),.25+.74*rnd.x+.473*v,gold);
 let aimHeight=(.349+.519*v+.183*rnd.y-level)*ht;
 let lift=mix(rise,min(.33*rise+.67*aimHeight/max(.02,spanM),(.974-level)*ht/max(.02,spanM)),gold);
 let pulse=sin(.78*u.eye.w+form.w*5.7+1.3*v);
 let bow=mix(.064+.119*rnd.z,-.157+.219*rnd.z,gold)+.022*pulse;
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
   let index=(id-${sprayStart}u)/${fanNodes}u;
   let vertexId=(id-${sprayStart}u)%${fanNodes}u;
   ${branching}
   let t=f32(vertexId/3u)/${limbSegments}.;
   let unitX=.5*f32(vertexId%3u);
   let offset=unitX-.5;
   let swelling=mix(1.,.4+.69*sin(t*2.87),gold);
   let widthM=spanM*mix(.67+.46*rnd.z,.91+.61*rnd.x,gold)*(1.-close*mix(.51,.73,gold))*swelling;
   let span=side*widthM*offset;
   let height=widthM*(roll*offset-abs(offset)*mix(.515-.24*v,-.591,gold));
   let p=start+spine(radial,spanM,lift,bow,skew,t)+xys(span,height);
   let st=(vec2f(kind%4.,floor(kind*.25))+vec2f(unitX,1.-t))/vec2f(4.,2.);
   let colour=leaf*(.514+.59*t+.11*offset);
   let n=normalize(xys(side*(.46*offset-roll)-radial*lift,1.));
   return Tree(project(p),st,vec4f(colour,2.35-.27*v),haze,p+u.eye.xyz,vec4f(n,close));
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
 let droop=mix(-.85+.95*q.w+.381*v,-.15+1.32*q.w,gold);
 let leader=mix(lift+.183+q.w*.58,.161+q.w*.86,gold);
 let axis=xys(along,select(droop+.14*pulse,leader,terminal));
 let size=spanM*(mix(.297,.393,gold)+.336*q.y)*(1.-.49*t)*close;
 let lateral=normalize(xys(vec2f(along.y,-along.x),.68*dir+roll));
 let arch=lateral*(q.z-.5)*.17+vec3f(0.,-.11-.093*q.y+.028*pulse,0.);
`
const buds = wgsl`
 let sprout=id/6u;
 let index=sprout/${tipsPerBranch}u;
 let fork=(sprout/${habit.buds}u)%${habit.forks}u;
 let leaflet=sprout%${habit.buds}u;
 let unitX=f32(id%3u)*.5;
 let end=f32((id%6u)/3u);
 ${branching}
 ${forkFrame}
 let c=scatter(key+sprout*1103515245u);
 let angle=f32(leaflet)*2.39996+q.x*6.283;
 let fresh=.283+.675*(f32(leaflet)+c.z)/${habit.buds}.;
 let basePoint=point+size*shoot(axis,arch,fresh);
 let fan=xys(side*cos(angle),sin(angle));
 let breeze=u.conditions.y*.22*sin(u.eye.w*3.8+basePoint.x*.87+3.72*c.y);
 let direction=normalize(axis*.77+fan*(.537+.79*c.w)+vec3f(breeze,.19+.132*gold,.05));
 let rib=normalize(cross(direction,xys(side,1.17+q.z)));
 let normal=normalize(cross(rib,direction));
 let area=1.-smoothstep(.56,1.,distanceM/(${budReach}.*u.growth.y));
 let bladeM=min(mix(.214,.133,gold),.43*size)*(.76+.41*c.y)*area;
 let x=unitX-.5;
 let blade=(rib*x+normal*(abs(x)*(.26+.34*c.x)+end*x*(c.z-.5)*.49))*mix(.441,.78,gold);
 let p=basePoint+bladeM*(direction*end+blade);
 let dye=leaf*(.872+.28*c.w+.248*end+.25*x);
 let slot=floor(c.x*7.999);
 let fold=normalize(normal-rib*x*(.62+.74*c.x));
 return Tree(project(p),vec2f(unitX,1.-end),vec4f(dye,gold+slot*2.),haze,p+u.eye.xyz,vec4f(fold,c.z));
`
const budColour = wgsl`
 let species=floor(in.dye.w+.5);
 let broad=species%2.>.5;
 let slot=floor(species*.5);
 let sprig=textureSample(tips,tiled,vec2f((in.uv.x+slot%2.)*.5,in.uv.y));
 let uv=vec2f(in.uv.x,1.-in.uv.y);
 let footprint=fwidth(uv)*vec2f(24.,64.);
 let mip=log2(max(1.,max(footprint.x,footprint.y)))-.41;
 let imprint=leafScan(uv,slot,mip);
 var q=sprig;
 if(broad){
   let side=abs(2.*uv.x-1.);
   let stalk=uv.y<.186 && side<.044;
   let centre=1.-smoothstep(.012,.067,side);
   let vein=.23*centre+.041*smoothstep(.66,.983,sin(45.*in.uv.y+side*8.1));
   let rust=mix(vec3f(1.,.414,.103),vec3f(1.,.809,.249),in.surface.w);
   let value=mix(.86,clamp(imprint.r*3.15,.47,1.42),u.optics.z)+vein;
   q=vec4f(rust*value,max(imprint.a,select(0.,1.,stalk)));
 }
 if(q.a<.31){discard;}
 let sun=visibility(in.world+sunlight()*.61,1.);
 let eye=normalize(u.eye.xyz-in.world);
 let n=normalize(in.surface.xyz);
 let face=select(-n,n,dot(eye,n)>.0);
 let cosine=dot(face,sunlight());
 let back=pow(max(0.,dot(-eye,sunlight())),3.);
 let vein=select(0.,(imprint.g-.5)*.76+(imprint.b-.5)*.41,broad);
 let spread=.694+.334*max(cosine,0.)+.279*max(-cosine,0.)+vein;
 let rim=vec3f(1.,.83,.42)*(.04+.21*back)*max(.0,-cosine);
 let glow=(vec3f(spread)+rim)*mix(vec3f(.69,.79,.91),vec3f(1.06),sun);
 let dye=q.rgb*in.dye.rgb*mix(mix(vec3f(.634,.751,.882),vec3f(1.06),sun),glow,u.optics.z);
 return Out(vec4f(in.haze.rgb+dye*in.haze.w,1.));
`
const scions = wgsl`
 let index=id/${shootNodes}u;
 let part=id%${shootNodes}u;
 ${branching}
 if(part<${tubeNodes}u){
   let t=f32(part/${tubeStride}u)/${limbSegments}.;
   let angle=f32(part%${tubeStride}u)/${habit.tubeSides}.;
   let round=angle*6.2831853+random.z;
   let shoulder=1.+.26*max(0.,1.-t*4.);
   let widthM=(.00312+.00172*gold)*(.6+.67*random.z)*ht*(1.-.985*t)*(1.-.6*v)*close*shoulder;
   let uphill=normalize(xys(-radial*(lift+4.*bow*(2.*t-1.)),1.));
   let norm=uphill*cos(round)+xys(side,0.)*sin(round);
   let p=start+spine(radial,spanM,lift,bow,skew,t)+widthM*norm;
   let direct=clamp(.26+.74*dot(norm,sunlight()),.0,1.);
   let bark=mix(vec3f(.253,.191,.141),vec3f(.43,.39,.324),gold);
   let dye=bark*(.55+.31*dot(norm,vec3f(.41,.77,.12))+.74*direct*sun)*(.88+.32*t);
   let st=vec2f(angle+random.w,t*spanM*1.89+random.y);
   return Tree(project(p),st,vec4f(dye,-3.),haze,p+u.eye.xyz,vec4f(norm,t));
 }
 let fork=(part-${tubeNodes}u)/${forkNodes}u;
 let local=(part-${tubeNodes}u)%${forkNodes}u;
 ${forkFrame}
 let across=f32(local%3u)*.5-.5;
 let end=f32(local/3u)*.5;
 let up=normalize(cross(lateral,axis));
 let fold=(.22+.52*q.w)*(1.-.53*end);
 let fin=(lateral*across+up*(abs(across)*fold+across*(end-.5)*roll))*(.48+.43*q.x);
 let p=point+size*(shoot(axis,arch,end)+fin);
 let slot=select(floor(q.x*5.99),6.+floor(1.99*q.x),gold>.5);
 let st=(vec2f(slot%4.,floor(slot*.25))+vec2f(across+.5,1.-end))/vec2f(4.,2.);
 let lit=leaf*(.853+.336*q.y+.242*end+.15*across);
 let n=normalize(up-lateral*(across*fold*2.+(end-.5)*roll));
 return Tree(project(p),st,vec4f(lit,2.29-.215*v),haze,p+u.eye.xyz,vec4f(n,0.));
`

// Bark and fine branches share the wrapped tangent frame. The bore texture
// follows each stem rather than the world axes. Two pitches suppress repetition.
const wood = wgsl`
 let uvBark=in.uv*vec2f(1.,-.72);
 let grain=textureSample(rind,tiled,uvBark);
 let micro=textureSample(rind,tiled,uvBark*vec2f(3.,3.17)+vec2f(.39,.21));
 let weathering=textureSample(weather,tiled,in.uv*vec2f(2.,.41));
 if(in.dye.w<0.){
   let pale=in.dye.w< -1.5 && in.dye.w> -2.5;
   let twig=in.dye.w< -2.5;
   let n=normalize(in.surface.xyz);
   let axis=normalize(vec3f(-n.z,.001,n.x));
   let lateral=cross(axis,n);
   let relief=(grain.gb-.5)*1.95+(micro.gb-.5)*.74;
   let face=normalize(n+(axis*relief.x+lateral*relief.y)*select(1.19,.46,pale));
   let sky=clamp(.71+.24*face.y,.4,1.);
   let sun=visibility(in.world+sunlight()*.41,1.);
   let raking=clamp(.32+.97*dot(sunlight(),face),.0,1.2);
   let exposure=vec3f(.55,.67,.82)*sky+sun*vec3f(1.,.82,.53)*raking;
   let valley=smoothstep(.13,.52,grain.r);
   let rough=clamp(.12+1.61*grain.r+.59*(micro.r-.46),.18,1.52);
   let fissure=1.-smoothstep(.17,.347,grain.r+.13*(micro.r-.48));
   let base=mix(vec3f(.303,.224,.188),vec3f(.524,.435,.347),valley);
   let wetFoot=(1.-smoothstep(.04,1.41,in.surface.w))*(.36+.76*weathering.r);
   let growth=smoothstep(.51,.79,weathering.g*.6+grain.r*.39+micro.r*.31);
   let moss=mix(vec3f(.157,.154,.077),vec3f(.412,.458,.163),growth);
   let trunk=mix(base*(1.-.38*wetFoot),moss,clamp(wetFoot*growth*1.54,0.,.94));
   let scales=trunk*rough*(1.-.26*fissure)*vec3f(1.19,1.1,1.);
   let scar=smoothstep(.689,.868,weathering.g+.19*(micro.r-.5)+.156*fissure);
   let white=mix(vec3f(.695,.654,.546),vec3f(.209,.166,.146),scar)*(.83+.34*grain.r);
   let natural=select(select(scales,white,pale)*exposure,in.dye.rgb*(.54+.64*rough+.43*relief.x)*(.81+.25*sun),twig);
   let dye=mix(in.dye.rgb,natural,u.optics.z);
   return Out(vec4f(in.haze.rgb+dye*in.haze.w,1.));
 }
`
const scatterLight = wgsl`
 if(in.dye.w>1.5){
   let normal=normalize(in.surface.xyz);
   let viewRay=normalize(in.world-u.eye.xyz);
   let side=select(normal,-normal,dot(normal,viewRay)>.0);
   let lit=dot(side,sunlight());
   let rim=max(0.,dot(viewRay,sunlight()));
   let trans=(.28+.52*rim*rim)*max(0.,-lit);
   let scatter=vec3f(.74+.29*max(.0,lit))+vec3f(1.,.94,.57)*trans;
   c*=mix(vec3f(1.),scatter,u.optics.z);
 }
`
export function trees(form: Form | 'twigs' | 'buds') {
  const detail = form === 'boughs',
    twigs = form === 'twigs',
    tips = form === 'buds',
    near = twigs || tips,
    far = form === 'moments'
  const vertex = sectionVertex(form, branches * (tips ? tipsPerBranch * 6 : shootNodes))
  return (
    light +
    decode +
    (far ? '' : illumination) +
    (detail || near ? structure : '') +
    (tips ? specimen : '') +
    wgsl`
struct Tree {
 @builtin(position) position:vec4f,
 @location(0) uv:vec2f,
 @location(1) dye:vec4f,
 @location(2) haze:vec4f,
 @location(3) world:vec3f,
 @location(4) surface:vec4f,
}
@vertex fn vertex(${vertex.input},@location(0) bits:vec2u)->Tree{
 ${vertex.index}
 let root=anchor(bits);
 let sun=lightOf(bits);
 let variety=varietyOf(bits);
 let gold=step(15.5,variety);
 let ht=root.w;
 let base=root.xyz-u.eye.xyz;
 let d=length(base);
 let wind=u.conditions.y*(.16*sin(u.eye.w*1.1+root.x*.17+root.z*.08)+.073*sin(u.eye.w*2.46+root.x*.29));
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
 return Tree(project(p),coords,vec4f(dye,uv.y),haze,p+u.eye.xyz,vec4f(0.,1.,0.,0.));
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
 ${wood}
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
 if(q.a<.315+${detail ? 'in.surface.w*.34' : '0.'}){discard;}
 let sun=${far ? '1.' : 'visibility(in.world+sunlight()*2.6,1.)'};
 var c=q.rgb*in.dye.rgb*(1.22-.72*(in.dye.w%2.))*mix(vec3f(.55,.682,.84),vec3f(1.),sun);
 ${twigs || detail ? scatterLight : ''}
 return Out(vec4f(in.haze.rgb+c*in.haze.a,1.));
 `
 }
}
`
  )
}
