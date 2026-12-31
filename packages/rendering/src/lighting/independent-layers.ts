import { ambientLighting, directLighting } from '../features/lighting/deferred'
import { skyBackground } from '../features/lighting/environment'
import { lifetime, pass, read, texture, wgsl, write } from '../ir/build'
import type { ImagePass } from '../ir/types'

export const directId = 'lighting.layerDirect'
export const openId = 'lighting.layerOpen'
export const backgroundId = 'lighting.layerBackground'
const ambientId = 'lighting.layerAmbient'

/** Direct and total are independent of the hit-only atlas. Replay the same
 * deferred lighting kernels without the half-float safety clamps. Diagnostic
 * attachments never feed scene.color or the world lighting cache. */
export function independentLayers(totalId: string, emissionId: string) {
  const replay = (id: string, original: ImagePass) =>
    pass.image(id, {
      reads: original.reads,
      uniforms: original.uniforms,
      program: original.program,
      writes: [write(id, { as: 'measurement' })],
      effect: true,
    })
  const background = skyBackground().implementations[0].passes![0]
  if (background.type !== 'image') throw new Error('Expected the linear sky pass.')
  return [
    ...[totalId, directId, ambientId, backgroundId].map((id) =>
      texture(id, { format: 'rgba32float', lifetime: lifetime.frame() }),
    ),
    texture(openId, { format: 'rgba16float', lifetime: lifetime.frame() }),
    replay(directId, directLighting(false).full),
    replay(ambientId, ambientLighting(false).full),
    replay(backgroundId, background),
    pass.image(totalId, {
      effect: true,
      reads: [
        read(emissionId, { as: 'emitted' }),
        read(directId, { as: 'sun_lamps' }),
        read(ambientId, { as: 'ambient_raw' }),
        read(backgroundId, { as: 'background' }),
      ],
      writes: [write(totalId, { as: 'measurement' })],
      program: wgsl`
        fn kernel(id:vec3u)->Out{
          let xy=vec2i(id.xy);
          let e=textureLoad(emitted,xy,0);
          if(e.a==0.0){return Out(vec4f(textureLoad(background,xy,0).rgb,0.0));}
          let linear=e.rgb+textureLoad(sun_lamps,xy,0).rgb+textureLoad(ambient_raw,xy,0).rgb;
          return Out(vec4f(linear,1.0));
        }
      `,
    }),
  ]
}

/** The open-sky part of the same directional partition, evaluated before
 * surface response. No display or measured-total sample is available here. */
export const skyShare = wgsl`
  fn open_irradiance(p:vec3f,n:vec3f,open:vec3f,hit:vec4f)->vec3f {
    let field=probe_irradiance(p,n);
    return (1.0-field.a)*sky_irradiance(open)+max(field.rgb-hit.rgb,vec3f(0.0))*field.a;
  }
`
export const skyResponse = wgsl`
  var open=surface.normal;
  if(has_occlusion){
    let near=textureLoad(occlusion,xy,0).rgb*2.0-1.0;
    if(dot(near,near)>0.01){open=normalize(near);}
  }
  var from_sky=open_irradiance(p,s.normal,open,front.value)*(1.0-returned.a);
  if(s.model==MODEL_THIN){
    let other=hit_irradiance(p,-s.normal);
    from_sky=mix(from_sky,open_irradiance(p,-s.normal,-s.normal,other.value),s.transmission);
  }
  let clear=sky_reflection(direction,s.roughness)*((1.0-mirror.a)*(1.0-returned.a));
  let daylight=Surroundings(s.normal,visible,vec4f(from_sky,1.0),vec4f(clear,1.0));
  var open_color=ambient_reflected(base,p,daylight);
  if(s.model==MODEL_CLEAR_COAT){
    let coat_dir=ambient_direction(s.normal,s.view,s.coat.y);
    let uncovered=1.0-environment_probes(p,coat_dir,s.coat.y).a;
    open_color=open_color*(1.0-s.coat.x)+s.coat.x*sky_reflection(coat_dir,s.coat.y)*
      (uncovered*ambient_occlusion(s.nv,visible,s.coat.y));
  }
  return Out(vec4f(color,front.value.a),vec4f(front.source,0.0,1.0),vec4f(open_color,1.0));
`
