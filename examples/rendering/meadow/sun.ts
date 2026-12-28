import { trimTip } from './filaments'
import { wgsl } from '@everlight/rendering'

// Coordinates of a metre on the ground projected onto the sun's light plane.
// The camera translates in whole shadow texels. The caster and receiver share
// the same basis, reverse Z convention and deformed vertex positions.
// Half extents in light-space metres. CPU patch selection and the GPU
// caster share the basis. The guard covers wind, bending, slope and snapping.
export const sun = {
  horizontal: [0.2195122, 0, 0.9756098],
  vertical: [0.34694, 0.9346, -0.07806],
  width: 15,
  height: 9,
} as const
export function reachesShadowMap(x: number, y: number, z: number, r: number) {
  return (
    Math.abs(x * sun.horizontal[0] + z * sun.horizontal[2]) <= sun.width + r &&
    Math.abs(x * sun.vertical[0] + y * sun.vertical[1] + z * sun.vertical[2]) <= sun.height + r
  )
}
export const projection = wgsl`
fn lightPlane(p:vec3f)->vec3f {
  return vec3f(dot(p,vec3f(${sun.horizontal.join(',')}))/${sun.width}.,
    dot(p,vec3f(${sun.vertical.join(',')}))/${sun.height}.,
    .5+dot(p,vec3f(-1.,.39,.225))*.009);
}
fn sunPosition(rel:vec3f)->vec4f {
  let uv=lightPlane(u.eye.xyz).xy*1024.;
  let snap=(uv-round(uv))/1024.;
  let point=lightPlane(rel);
  return vec4f(point.xy+snap,point.z,1.);
}
`
export const sunlight =
  projection +
  wgsl`
fn project(p:vec3f)->vec4f {return clip(p);}
fn lightGap(rel:vec3f,bias:f32)->f32 {
  let coord=sunPosition(rel);
  let edge=max(abs(coord.x),abs(coord.y));
  if(edge>=1.){return .72;}
  let uv=coord.xy*vec2f(.5,-.5)+.5;
  let visibility=textureSampleCompareLevel(sunMap,pcf,uv,coord.z+bias*.009);
  return mix(visibility,.72,smoothstep(.74,.99,edge));
}
fn transmitted(rel:vec3f)->vec3f {
  let through=lightGap(rel,.017);
  return mix(vec3f(.67,.76,.848),vec3f(1.31,1.22,1.09),through);
}
`
// Shadow stages run the exact vertex entry used for the colour stage.
// Opaque wood and grass write depth. A twig has to survive its cutout.
export function cast(
  program: string,
  kind:
    | 'shoots'
    | 'trunks'
    | 'leafage'
    | 'mulch'
    | 'detail'
    | 'blades'
    | 'filaments'
    | 'ears'
    | 'tufts'
    | 'tillers'
    | 'forbs',
) {
  const split = program.indexOf('@fragment')
  if (split < 0) throw new Error('A casting surface requires a fragment stage')
  const type =
    kind === 'shoots' ? 'BudVertex' : kind === 'trunks' || kind === 'leafage' ? 'WoodOut' : 'Cutting'
  const body =
    kind === 'trunks'
      ? 'if(retired(in)){discard;}'
      : kind === 'filaments'
        ? trimTip
        : kind === 'shoots'
          ? 'let mip=leafMipmap(in.uv); if(1.-in.data.y>threshold(in.position.xy)){discard;} let kind=round(in.data.x); if(kind>=0. && outOfLeaf(in.uv,leafColour(in.uv,kind,mip).a,mip)){discard;}'
          : kind === 'leafage'
            ? 'if(textureSample(twigs,tiled,in.uv).a<.4||in.blend<=threshold(in.position.xy)){discard;}'
            : kind === 'tillers'
              ? 'if(in.flatness>threshold(in.position.xy)||trimFrond(in.uv,in.coloring.w)){discard;}'
              : kind === 'tufts'
                ? 'if(textureSample(foliage,linearAtlas,in.uv).a<.36||in.flatness<=threshold(in.position.xy)){discard;}'
                : kind === 'mulch'
                  ? 'if(in.coloring.w>=0.&&abs(in.uv.x*2.-1.)>leafWidth(in.uv,in.coloring.w)){discard;}'
                  : kind === 'forbs'
                    ? 'if(trimmedFlower(in.uv,in.coloring.w)){discard;}'
                    : ''
  return (
    projection +
    wgsl`
 fn project(p:vec3f)->vec4f {return sunPosition(p);}
 ${program.slice(0, split)}
 @fragment
 fn fragment(in:${type}){${body}}
 `
  )
}

export const reliefCaster =
  projection +
  wgsl`
@vertex
fn vertex(@builtin(vertex_index) index:u32)->@builtin(position) vec4f {
  let p=floor(u.eye.xz)+vec2f(f32(index%73u),f32(index/73u))-36.;
  return sunPosition(vec3f(p.x,field(p).x,p.y)-u.eye.xyz);
}
`
