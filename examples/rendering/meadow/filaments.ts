import { wgsl } from '@everlight/rendering'
import { area, batch, taperShader, tipFraction, type RibbonBand } from './ribbons'

// Extend the two edges of the tapered strip to their common apex. A cut
// through this triangle at t = 1 has the original tip width and height.
// The same cut must be made in the sunlight pass.
export const tipRatio = tipFraction / (1 - tipFraction)
export const apexHeight = 1 / (1 - tipRatio)
export const trimTip = 'if(in.uv.y>1.){discard;}'

// The visibility kernel must bound exactly the same vertices, including
// wind and blade edits. Share the placement, height and two taper endpoints.
export const tipShape = (b: RibbonBand, excluded: string) => wgsl`
  let grid=vec2f(f32((raw/3u)%${batch}u),f32(raw/${3 * batch}u))+clusters[cellId].origin.xy;
  let rand=vec2f(far_white(grid,419u),far_white(grid,1897u));
  let p=(grid+rand)*${b.step};
  let xz=p-u.eye.xz;
  let root=vec3f(xz.x,field(p).x-u.eye.y,xz.y);
  let dist=length(root);
  if(dist>=${b.to}){${excluded}}
  let reach=1.-smoothstep(${b.to * 0.73},f32(${b.to}),dist);
  let variation=fract(rand.y*13.732+rand.x*3.75);
  let curl=fract(rand.x*182.64);
  let dir=vec2f(cos(variation*6.283),sin(variation*6.283));
  let taper=${taperShader}*${1 - tipFraction};
  let width=${b.width}*taper*(.26+1.26*fract(rand.x*136.))*reach;
  let axis=vec2f(dir.y,-dir.x);
  let vigor=noise(p*1.47+14.);
  let crease=noise(p*3.21);
  let gust=breeze(p);
  let gustAxis=vec2f(gust,crossWind(p,gust));
  let scale=(.76+.48*rand.x)*(.79+vigor*.42);
  let flutter=.035*sin(p.x*13.+u.eye.w*(2.2+1.52*rand.x))*u.facing.z;
  let sway=.16*gustAxis+vec2f(flutter,.31*flutter);
  let h=scale*u.heights.x*(.29+.53*rand.y)*(.64+.61*crease);
`
export const tipPosition = wgsl`
  let lateral=axis*(e-.5)*width;
  let delta=(dir*(.15+.98*curl)*.81+sway)*h*f+lateral;
  let rel=root+vec3f(delta.x,h*f*(1.-.51*curl)-.015,delta.y);
`

// A flat instance key survives clipping. Shade the winning root at the
// fragment, avoiding a material evaluation at every hidden corner.
export function filaments(b: RibbonBand, lookup?: string) {
  const excluded = 'return Cutting(vec4f(-2,-2,-2,1),vec2f(0),0u);'
  return wgsl`
struct Cutting {
 @builtin(position) position:vec4f,
 @location(0) uv:vec2f,
 @location(1) @interpolate(flat) seed:u32,
}
@vertex
fn vertex(@builtin(vertex_index) ${lookup ? 'vertexId:u32' : 'raw:u32,@builtin(instance_index) cellId:u32'})->Cutting {
  ${lookup ?? ''}
  ${tipShape(b, excluded)}
  let e=select(f32(raw%3u),.5,raw%3u==2u);
  let f=select(0.,${apexHeight},raw%3u==2u);
  ${tipPosition}
  return Cutting(project(rel),vec2f(e,f),cellId*${area}u+raw/3u);
}
@fragment
fn fragment(in:Cutting)->Out {
  ${trimTip}
  // Reconstruct the UV and the product of the two light gradients
  // on each side of the former quad’s diagonal, in perspective.
  let shoulder=in.uv.y*${(1 - tipRatio) * 0.5};
  let low=in.uv.x-shoulder;
  let e=select(low,1.-(1.-in.uv.x-shoulder)*${1 / tipRatio},low+in.uv.y>1.);
  let grid=vec2f(f32(in.seed%${batch}u),f32((in.seed/${batch}u)%${batch}u))+clusters[in.seed/${area}u].origin.xy;
  let rand=vec2f(far_white(grid,419u),far_white(grid,1897u));
  let p=(grid+rand)*${b.step};
  let data=field(p);
  let variation=fract(rand.y*13.732+rand.x*3.75);
  let vigor=noise(p*1.47+14.);
  let dry=saturate(.26+.33*data.z+.65*(vigor-.5)+.38*(variation-.5)+.27*(noise(p*.76)-.5));
  let gust=breeze(p);
  let lit=clamp(.48+.66*noise(p*vec2f(.355,.75)+13.7)+.15*gust,.34,1.2);
  let ambient=mix(vec3f(.39,.45,.53),vec3f(1.03,.98,.92),data.y);
  let bronze=smoothstep(.33,.88,dry+.35*(rand.y-.5));
  let tone=mix(vec3f(.32,.395,.179),vec3f(.88,.71,.446),bronze);
  let catchLight=.53+.62*abs(cos(variation*6.283))+.25*(e-.5);
  let glint=.74*.25*(max(0.,e+in.uv.y-1.)-e*in.uv.y);
  let color=tone*ambient*lit*(catchLight*(.23+.74*in.uv.y)+glint)*(.57+.77*fract(rand.y*103.51));
  let uv=in.position.xy/view.outputSize;
  let ray=view.inverseViewProjection*vec4f(uv*vec2f(2.,-2.)+vec2f(-1.,1.),in.position.z,1.);
  let rel=ray.xyz/ray.w*vec3f(1.,1.,-1.);
  let edge=abs(e*2.-1.);
  let rib=exp(-edge*24.);
  let striation=.91+.14*edge+.15*rib+.055*sin(39.*e);
  let gold=vec3f(1.,.81,.49)*smoothstep(.957,1.,edge)*.064*in.uv.y;
  return Out(vec4f(color*transmitted(rel)*striation+gold,surfaceId()));
}
`
}
