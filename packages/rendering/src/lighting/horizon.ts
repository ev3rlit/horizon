import { extent, f32, module, pass, read, texture, wgsl, write } from '../ir/build'
import { defineFeature, parameter } from '../ir/feature'

/** Angular quadrature of the current receiver environment. The 32 sums and
 * two hemispheres are lighting statistics, never samples of a display image.
 * No temporal state or camera-dependent light enters the shared world atlas. */
export const horizon = defineFeature({
  id: 'lighting.horizon',
  category: 'lighting',
  description: 'Replace obstructed sky directions with a diffuse return from the visible surfaces.',
  parameters: {
    margin: parameter.number(0.05, 'Uncertain fraction near the horizon to leave to the environment.', {
      minimum: 0,
      maximum: 0.5,
    }),
  },
  build: ({ margin }) => [
    ...['sky', 'sun', 'coverage'].map((kind) =>
      texture('horizon.' + kind, { format: 'rgba16float', size: extent.fixed(32, 1) }),
    ),
    texture('horizon.bands', {
      format: 'rgba16float',
      size: extent.fixed(2, 1),
      meaning: 'Lower and upper returns in cd/m², alpha is the share of obscured sky.',
    }),
    pass.image('horizon.collect', {
      reads: [read('scene.depth', { as: 'sample_depth' })],
      writes: [
        write('horizon.sky', { as: 'reflected_sky' }),
        write('horizon.sun', { as: 'reflected_sun' }),
        write('horizon.coverage', { as: 'angular_counts' }),
      ],
      program: {
        uses: [
          'frame.position',
          'gbuffer.surface',
          'lighting.surface',
          'sky.irradiance',
          'sun.light',
          'sun.incident',
          'sun.visibility',
        ],
        code: wgsl`
          fn kernel(id:vec3u)->Out {
            let size=textureDimensions(sample_depth,0);
            var skylight=vec3f(0.0);
            var sunlight=vec3f(0.0);
            var counts=vec4f(0.0);
            // Interleave the horizontal and vertical offsets within each stratum.
            // Accumulate only reflected diffuse light. Neither sky pixels, moving
            // signals nor a previous estimate can contribute to this bounce.
            for(var j=0u;j<32u;j++){
              let jitter=vec2u((7u*j+1u)%32u,(9u*id.x+4u)%32u);
              let sample_uv=(vec2f(f32(id.x),f32(j))+(vec2f(jitter)+.5)/32.0)/32.0;
              let xy=min(vec2u(sample_uv*vec2f(size)),size-vec2u(1u));
              let uv=(vec2f(xy)+.5)/vec2f(size);
              let down=frame_ray(uv).y<=0.0;
              let depth=textureLoad(sample_depth,vec2i(xy),0);
              let side=select(vec2f(0.0,1.0),vec2f(1.0,0.0),down);
              counts+=vec4f(side,select(vec2f(0.0),side,depth>0.0));
              if(depth<=0.0){continue;}
              let p=frame_position(uv,depth);
              let surface=gbuffer_load(vec2i(xy));
              let s=shading_surface(surface,-normalize(p));
              let lambert=s.diffuse*(surface.occlusion*0.318309886);
              skylight+=lambert*sky_irradiance(s.normal);
              let cosine=max(0.0,dot(s.normal,sun_toward()));
              if(cosine>0.0){
                sunlight+=lambert*cosine*sun_incident(p,sun_visibility(p,s.normal));
              }
            }
            return Out(vec4f(min(skylight/32.0,vec3f(65504.0)),0.0),vec4f(min(sunlight/32.0,vec3f(65504.0)),0.0),counts);
          }
        `,
      },
    }),
    pass.image('horizon.integrate', {
      reads: [
        read('horizon.sky', { as: 'sky_sums' }),
        read('horizon.sun', { as: 'sun_sums' }),
        read('horizon.coverage', { as: 'sample_counts' }),
      ],
      writes: [write('horizon.bands', { as: 'bands' })],
      program: wgsl`
        fn kernel(id:vec3u)->Out {
          var skylight=vec3f(0.0);
          var sunlight=vec3f(0.0);
          var counts=vec4f(0.0);
          for(var j=0;j<32;j++){
            skylight+=textureLoad(sky_sums,vec2i(j,0),0).rgb;
            sunlight+=textureLoad(sun_sums,vec2i(j,0),0).rgb;
            counts+=textureLoad(sample_counts,vec2i(j,0),0);
          }
          let hits=counts.z+counts.w;
          if(hits==0.0){return Out(vec4f(0.0));}
          let solid=counts.zw/max(counts.xy,vec2f(1.0));
          // The upper hemisphere is considered enclosed only with a wide
          // angular obstruction. A narrow silhouette does not close the sky.
          let enclosed=smoothstep(0.5,0.95,solid.y);
          let opening=sqrt(max(0.0,1.0-solid.y));
          // Approximate a wider aperture on the reflecting walls than at the eye.
          // This bounded estimate changes the incident sky at the first bounce,
          // never the shadowed sun or the measured support of a world cell.
          let exposure=mix(1.0,opening*(2.0-opening),enclosed);
          let radiance=(sunlight+skylight*exposure)*(32.0/hits);
          let fraction=select(mix(solid.x,1.0,enclosed),solid.y*enclosed,id.x==1u);
          return Out(vec4f(min(radiance,vec3f(65504.0)),fraction));
        }
      `,
    }),
    module('horizon.return', {
      description: 'One diffuse reflection, excluding emissive and direct camera paths.',
      fills: 'lighting.return',
      reads: [read('horizon.bands', { as: 'hemispheres' })],
      code: wgsl`
        fn lighting_return(n:vec3f)->vec4f {
          let ground=textureLoad(hemispheres,vec2i(0,0),0);
          let upper=textureLoad(hemispheres,vec2i(1,0),0);
          let fraction=saturate((0.5-0.5*n.y-${margin.toFixed(8)})/(1.0-${margin.toFixed(8)}));
          return mix(upper,ground,fraction);
        }
      `,
    }),
  ],
})

/** Adapt the display to lost skylight when an upper hemisphere closes.
 * This reads the occlusion estimate only. A beam or a bright dot crossing
 * the image does not change the aperture. No history or readback. */
export const horizonExposure = defineFeature({
  id: 'lighting.horizonExposure',
  category: 'post',
  description: 'Compensate the camera for an enclosed sky after linear lighting.',
  parameters: {
    stops: parameter.number(0, 'Maximum additional exposure under a closed hemisphere.', {
      minimum: 0,
      maximum: 12,
      unit: 'EV',
    }),
  },
  build: ({ stops }) =>
    module('horizon.exposure', {
      description: 'Meter the visible fraction of the upper sky, independent of emissive highlights.',
      fills: 'exposure.factor',
      reads: [read('horizon.bands', { as: 'sky_meter' })],
      uniforms: { horizon_ev: f32(stops, 'EV') },
      code: wgsl`
      fn exposure_factor()->f32 {
        let obscured=textureLoad(sky_meter,vec2i(1,0),0).a;
        return view.exposure*exp2(u.horizon_ev*smoothstep(0.4,0.95,obscured));
      }
    `,
    }),
})
