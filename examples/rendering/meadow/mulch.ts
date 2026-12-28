import { wgsl } from '@everlight/rendering'

// Each cutting has its own anchor and a curved centre line. Fallen stems and
// leaf litter rest on the relief. A few fresh shoots grow through the mulch.
export const mulch = wgsl`
  let seed=fract(variation*83.35+rand.y*17.1);
  let angle=variation*6.2831853;
  let axis=vec2f(cos(angle),sin(angle));
  let shade=data.w*.34+.18*(1.-data.y);
  let green=seed<.093+.115*(1.-dry)+.053*shade;
  let broad=green||seed>.917-.41*shade;
  let size=far*(.57+.62*rand.y);
  let span=select(.055+.108*rand.x,.028+.047*rand.x,broad)*size;
  let bent=(.5-rand.x)*span*.57;
  let width=select(.0016+.0028*rand.y,.018+.025*rand.y,broad)*size;
  let arch=sin(3.14159*f);
  let clump=select(1.-.62*f,pow(max(0.,arch),.69),broad);
  let fold=(e-.5)*clump*width;
  let dir=vec2f(-axis.y,axis.x);
  let side=fold+bent*f*f;
  let offset=axis*span*f+dir*side+select(vec2f(.0),sway*f*.044,green);
  let site=p+offset;
  let ground=soilHeight(site);
  let ridge=abs(fold)*(.39+.28*rand.x)+.006*arch*size;
  let tip=select(0.,(.027+.038*rand.x)*size*f,green);
  let bed=.0024+.009*rand.y;
  let y=ground+far*(ridge+bed)+tip-u.eye.y;
  let rel=vec3f(xz.x+offset.x,y,xz.y+offset.y);
  let gold=mix(vec3f(.223,.137,.056),vec3f(.68,.517,.298),fract(rand.x*17.));
  let tint=select(select(gold,gold*vec3f(.86,.66,.52),broad),vec3f(.277,.385,.098),green);
  let color=tint*ambient*(.45+.51*lit)*(.48+.65*rand.y)*(.58+.36*f+.17*e);
  return Cutting(project(rel),vec2f(e,f),vec4f(color,select(0.,1.,broad)),rel);
}
@fragment
fn fragment(in:Cutting)->Out {
  let x=abs(in.uv.x-.5)*2.;
  let mid=exp(-x*21.);
  let t=in.uv.y;
  let channels=pow(max(0.,cos((t-x*.138)*52.)),22.);
  let fibres=noise(in.uv*vec2f(76.,24.))-.5;
  let decay=noise(in.uv*vec2f(13.,26.))-.5;
  let pattern=1.+.42*fibres+.54*decay+.33*mid+.25*channels*in.coloring.w;
  let fill=transmitted(in.rel)+vec3f(.12,.112,.082);
  return Out(vec4f(in.coloring.xyz*fill*pattern,1.));
}
`
