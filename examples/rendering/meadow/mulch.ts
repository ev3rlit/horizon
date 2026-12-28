import { wgsl } from '@everlight/rendering'
import { mulchLayer } from './planting'

// Start on the left edge and the midrib, turn at the tip (two degenerate
// triangles) and return down the midrib and right edge. This retains a fold
// across the blade rather than interpolating between two raised margins.
const half = mulchLayer.vertices / 2
const segments = half / 2 - 1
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
  let width=select(.0013+.0024*rand.y,.018+.025*rand.y,broad)*size;
  let right=index>=${half}u;
  let v=f32((index%${half}u)/2u)/${segments}.;
  let t=select(f,select(v,1.-v,right),broad);
  let a=select(e,.5*(e+select(0.,1.,right)),broad);
  let arch=max(0.,sin(3.14159265*t));
  let gene=fract(rand.x*72.5+rand.y);
  let wave=sin(21.*t+gene*16.);
  let tapered=pow(arch,.58+.33*gene)*(.77+.29*t+.09*wave*(a-.5));
  let clump=select((1.-.74*t)*(.83+.17*wave),tapered,broad);
  let fold=(a-.5)*clump*width;
  let dir=vec2f(-axis.y,axis.x);
  let side=fold+bent*t*t;
  let offset=axis*span*t+dir*side+select(vec2f(.0),sway*t*.044,green);
  let site=p+offset;
  let ground=soilHeight(site);
  let ridge=abs(fold)*(.29+.28*rand.x)+fold*(.33*wave+.64*(gene-.5));
  let curl=select(.0013*wave,.0035*wave*abs(a-.5),broad)*arch;
  let tip=select(.0,(.037+.051*rand.x)*size*t*(1.26-.52*t),green);
  let bed=.0017+.0066*rand.y;
  let y=ground+far*(ridge+bed+size*(.006*arch+curl))+tip-u.eye.y;
  let rel=vec3f(xz.x+offset.x,y,xz.y+offset.y);
  let gold=mix(vec3f(.223,.137,.056),vec3f(.68,.517,.298),fract(rand.x*17.));
  let young=mix(vec3f(.168,.252,.09),vec3f(.38,.415,.17),gene);
  let tint=select(select(gold,gold*vec3f(.864,.695,.57),broad),young,green);
  let glow=.68+.24*t+.21*(a-.5)*axis.x+.35*arch+.067*wave;
  let color=tint*ambient*(.43+.51*lit)*(.53+.71*rand.y)*glow;
  return Cutting(project(rel),vec2f(a,t),vec4f(color,select(-1.,gene,broad)),rel);
}
@fragment
fn fragment(in:Cutting)->Out {
  let gene=in.coloring.w;
  let x=abs(in.uv.x-.5)*2.;
  var pattern=vec3f(1.);
  if(gene>=0.){
    if(x>leafWidth(in.uv,gene)){discard;}
    pattern=venation(in.uv,gene);
  } else {
    let peel=noise(in.uv*vec2f(17.,44.));
    if(x>.88+.12*peel||in.uv.y>.934+peel*.083){discard;}
    pattern=vec3f(.95-.28*x+.19*sin(23.*in.uv.x)+.46*(peel-.5));
  }
  let fill=transmitted(in.rel)+vec3f(.145,.13,.111);
  return Out(vec4f(in.coloring.xyz*fill*pattern,surfaceId()));
}
`
