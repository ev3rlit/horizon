import {
  extend,
  extent,
  f32,
  feature,
  input,
  lifetime,
  module,
  pass,
  read,
  render,
  texture,
  vec2f,
  wgsl,
  write,
} from '@everlight/rendering'
import { sceneData } from '@everlight/rendering/host'
import {
  bloom,
  brdf,
  frame,
  lensEffects,
  present,
  surfaceShading,
  toneCurve,
  toneMapping,
} from '@everlight/rendering/features'
import { scanGeometry, scanMaterial } from './render'

// Orthographic view from a new point on the light for each subpixel exposure.
// The same projection drives the depth pass, surface lighting and participating media.
function illumination(desert: boolean) {
  const resolution = 2048
  const radius = desert ? 72 : 160
  return feature(
    'survey.light',
    { category: 'lighting', description: 'Sample the emitting disc and the occluding scene together.' },
    texture('survey.shadow', { format: 'depth32float', size: extent.fixed(resolution, resolution) }),
    module('survey.project', {
      description: 'World space to reversed light depth, shared by casters and receivers.',
      uniforms: { disc: vec2f(input('survey.disc')), sun_side: f32(input('survey.sunSide')) },
      code: wgsl`
        fn sunlight()->vec3f {
          let aim=${desert ? 'vec3f(0.76,0.24,-0.65)' : 'vec3f(-0.039,1.0,-0.155)'}*vec3f(u.sun_side,1.0,1.0);
          let tangent=normalize(cross(aim,vec3f(0.0,0.0,1.0)));
          return normalize(aim+${desert ? '0.038' : '0.048'}*(u.disc.x*tangent+u.disc.y*cross(aim,tangent)));
        }
        fn from_light(p:vec3f)->vec3f {
          let l=sunlight();
          let x=normalize(cross(l,vec3f(0.0,0.0,1.0)));
          let y=cross(l,x);
          let q=p-${desert ? 'vec3f(0.0,0.0,14.0)' : 'vec3f(0.0,96.0,-96.0)'};
          return vec3f(dot(q,x)/${radius}.0,dot(q,y)/${radius}.0,0.5+dot(q,l)/2048.0);
        }
      `,
    }),
    pass.raster('survey.casters', {
      depth: { resource: 'survey.shadow', clear: 0 },
      reads: [read('scene.surfaces', { as: 'finishes' })],
      cull: 'none',
      vertices: [{ buffer: 'scene.vertices', attributes: [{ location: 0, field: 'position' }] }],
      indices: 'scene.indices',
      draw: { kind: 'indirect', args: 'scene.draws', count: input('scene.draws.count') },
      program: {
        uses: ['scene.transforms', 'scene.batching', 'survey.project'],
        code: wgsl`
          @vertex
          fn vertex(@location(0) p:vec3f,@builtin(instance_index) i:u32)->@builtin(position) vec4f{
            let id=scene_member(draw.index,i);
            let kind=finishes[scene_instances[id].surface].extra0.x;
            if(kind<0.5 || kind>${desert ? '3.5' : '5.5'}){return vec4f(2.0,2.0,2.0,1.0);}
            let eye=vec3f(view.cell)*1024.0+view.origin;
            return vec4f(from_light(scene_position(id,p)+eye),1.0);
          }`,
      },
    }),
    module('survey.lightTransport', {
      description: 'Direct light and visibility for the frozen exposure.',
      uses: ['survey.project', 'brdf.distribution', 'brdf.masking', 'brdf.fresnel', 'brdf.diffuse'],
      reads: [read('survey.shadow', { as: 'sun_depth' })],
      code: wgsl`
        fn visible_sky(p:vec3f)->f32{
          let q=from_light(p);
          let coord=q.xy*vec2f(0.5,-0.5)+0.5;
          let pixel=vec2i(coord*${resolution}.0);
          let obstruction=textureLoad(sun_depth,clamp(pixel,vec2i(0),vec2i(${resolution - 1})),0);
          let footprint=max(abs(q.x),abs(q.y));
          return mix(step(obstruction,q.z+0.000006),1.0,smoothstep(0.88,1.0,footprint));
        }
        fn visibility(p:vec3f,n:vec3f)->f32{
          return visible_sky(p+n*${((radius * 1.65) / resolution).toFixed(6)});
        }
        fn direct(n:vec3f,v:vec3f,l:vec3f,base:vec3f,rough:f32,metal:f32)->vec3f {
          let h=normalize(v+l);
          let nl=saturate(dot(n,l));
          let nv=clamp(dot(n,v),0.004,1.0);
          let vh=saturate(dot(v,h));
          let alpha=rough*rough;
          let spec=brdf_distribution(saturate(dot(n,h)),alpha)*brdf_masking(nv,nl,alpha);
          let f=brdf_fresnel(mix(vec3f(0.04),base,metal),vh);
          return nl*(base*(1.0-metal)*brdf_diffuse(nv,nl,vh,rough)+f*spec);
        }
      `,
    }),
  )
}

// Keep the linear mean separate from the bloom chain. No temporal reprojection:
// changing any camera, signal or output parameter starts again at sample zero.
const exposure = feature(
  'survey.exposure',
  {
    category: 'post',
    description: 'Contact shading and progressive integration in scene-linear light.',
  },
  texture('survey.mean', { format: 'rgba16float', lifetime: lifetime.history(1) }),
  pass.image('survey.integrate', {
    reads: [
      read('scan.color', { as: 'light' }),
      read('scan.depth', { as: 'depths' }),
      read('survey.mean', { as: 'prior', previous: 1 }),
    ],
    writes: [write('survey.mean', { as: 'mean' })],
    uniforms: { index: f32(input('survey.sample')) },
    program: wgsl`
      // Opposite horizon angles cancel on an inclined plane. Reject depth discontinuities
      // that are too far in front to provide local contact shade.
      fn horizon(at:vec2i, offset:vec2i, z:f32, stride:f32)->f32 {
        let xy=clamp(at+offset,vec2i(0),vec2i(view.renderSize)-1);
        let dz=1.0-z/max(1e-7,textureLoad(depths,xy,0));
        return clamp(dz/stride,-1.0,1.0)*(1.0-smoothstep(0.06,0.22,abs(dz)));
      }
      fn contact(at:vec2i)->f32{
        let z=textureLoad(depths,at,0);
        let phi=(u.index*0.618034+fract(dot(vec2f(at),vec2f(0.06711,0.00583))))*6.283185;
        let axis=vec2f(cos(phi),sin(phi));
        var shade=0.0;
        for(var j=0;j<5;j++){
          let r=max(1.3,0.0018*view.renderSize.y)*exp2(f32(j)*1.18);
          let dir=vec2i(round(axis*r));
          let slope=r/view.renderSize.y;
          shade+=max(0.0,horizon(at,dir,z,slope)+horizon(at,-dir,z,slope)-0.085);
        }
        return exp(-0.26*shade);
      }
      fn kernel(id:vec3u)->Out{
        let at=vec2i(id.xy);
        let color=textureLoad(light,at,0);
        var c=max(color.rgb,vec3f(0.0));
        if(color.a>0.5){c*=contact(at);}
        if(u.index>0.0 && valid_prior){
          let old=textureLoad(prior,at,0).rgb;
          c=old+(c-old)/(1.0+u.index);
        }
        return Out(vec4f(c,1.0));
      }
    `,
  }),
  pass.image('survey.resolve', {
    reads: [read('survey.mean', { as: 'source' })],
    writes: [write('scene.resolved', { as: 'color', stage: 'resolve' })],
    program: wgsl`
      fn kernel(id:vec3u)->Out{
        let pixel=vec2i(id.xy);
        let c=textureLoad(source,pixel,0).rgb;
        let a=fract(vec3f(id.xyx)*vec3f(.1031,.103,.0973));
        let seed=a+dot(a,a.yzx+33.33);
        let grain=fract((seed.x+seed.y)*seed.z)-.5;
        return Out(vec4f(128.0*c*(1.0+0.045*grain),1.0));
      }
    `,
  }),
)

export function filmDocument(id: string, shader: string) {
  return render.define(
    'film.' + id,
    sceneData({ textureSize: 4 }),
    frame(),
    extend(surfaceShading(), brdf.diffuse.burley()),
    illumination(id === 'desert'),
    scanGeometry(true),
    scanMaterial(id, shader, ['survey.lightTransport']),
    exposure,
    bloom({ intensity: 0.105, spread: 0.81, levels: 6, steady: false }),
    lensEffects({ vignette: 0.52, aberration: 0.00023, samples: 3 }),
    extend(toneMapping({ dither: false }), toneCurve.agx()),
    present(),
  )
}
