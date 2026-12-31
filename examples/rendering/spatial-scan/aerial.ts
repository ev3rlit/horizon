import { extent, f32, pass, read, render, sampler, texture, wgsl, write } from '@everlight/rendering'

// A lattice of random numbers in material coordinates. This texture never contains
// a view of the world. Every display sample evaluates the finish at its own hit.
const dust = [
  texture('survey.grit', { size: extent.fixed(256, 256), format: 'rgba8unorm' }),
  pass.image('survey.grit', {
    writes: [write('survey.grit', { as: 'random_values' })],
    program: wgsl`
      fn kernel(id:vec3u)->Out {
        var a=id.x+id.y*256u+7u;
        a=(a^(a>>16u))*2146121005u;
        a=(a^(a>>15u))*2221713035u;
        a=a^(a>>16u);
        return Out(vec4f(vec4u(a,a>>8u,a>>16u,a>>24u)&vec4u(255u))/255.0);
      }
    `,
  }),
]

const air = wgsl`
  // The same noise fields move with the material or with the direction of
  // a sky ray. No time-dependent screen grain and no previous-frame input.
  fn grains(p:vec2f)->vec4f {
    return textureSampleLevel(grain_field,grain_repeat,(p+0.5)/256.0,0.0);
  }
  fn eroded(p:vec2f)->f32 {
    let turn=mat2x2f(1.71,1.13,-1.13,1.71);
    let p1=turn*p+9.0;
    let p2=turn*p1+17.0;
    let p3=turn*p2-3.0;
    return dot(vec4f(grains(p).r,grains(p1).g,grains(p2).b,grains(p3).a), vec4f(0.53,0.27,0.135,0.065));
  }
  fn y_cd(c:vec3f)->f32 {return dot(c,vec3f(0.2126,0.7152,0.0722));}
  // Distant silhouettes are part of the directional backdrop, never depth
  // receivers. The sampling direction is continuous through the azimuth seam.
  fn ridge(az:vec2f,alt:f32,seed:f32,scale:f32)->f32 {
    let v=az*scale+seed;
    let low=eroded(v);
    let high=eroded(v*5.7+low*1.5);
    let line=0.002+(low-0.35)*0.039+(high-0.45)*0.013+(grains(v*48.0).g-0.5)*0.0013;
    let feather=max(0.00046,view.pixelAngle);
    return 1.0-smoothstep(line-feather,line+feather,alt);
  }
  fn skyline(ray:vec3f,sky:vec3f)->vec3f {
    if(ray.y>0.05){return sky;}
    let az=ray.xz/max(0.1,length(ray.xz));
    let a=ridge(az,ray.y-0.004,14.0,6.8);
    let b=ridge(az,ray.y,71.0,8.3);
    let c=ridge(az,ray.y+0.006,39.0,11.7);
    let depth=mix(mix(1.0,0.68,a),0.42,b);
    return sky*mix(1.0,mix(depth,0.26,c),saturate(u.haze));
  }
  fn evening(ray:vec3f,c:vec3f,cover:f32)->vec3f {
    // A slanted stratus deck in angular coordinates with a second, finer
    // layer. The horizon remains luminous through the dust.
    let uv=vec2f(ray.x+ray.z*0.19,ray.y+ray.x*0.074);
    let strata=uv*vec2f(3.6,14.9);
    let shift=eroded(uv*vec2f(6.9,24.0));
    let wind=eroded(uv*vec2f(15.0,47.0)+shift);
    let weather=eroded(strata+vec2f(shift*0.96,0.68*shift+0.3*wind));
    let cirrus=eroded(uv*vec2f(9.5,62.0)+shift*1.41+wind*0.84);
    let tau=max(0.0,(weather-0.31)*4.1+(cirrus-0.49)*1.45+(wind-0.5)*0.42);
    let plane=exp(-abs(ray.y)*13.0);
    let glow=pow(max(0.0,dot(ray,sun_toward())),4.0);
    let transmitted=exp(-u.haze*tau);
    let dome=c*(0.092+1.37*transmitted+0.39*glow);
    let lit=skyline(ray,mix(dome,c*0.83,0.79*plane));
    let limit=mix(5200.0,6000.0,cover);
    let roof=c*6.0;
    let film=mix(lit,roof,cover);
    return film/(1.0+y_cd(film)/limit);
  }
  fn distance_veil(ray:vec3f,d:f32,cover:f32,wind:f32)->vec4f {
    let horizon=sky_radiance(vec3f(0.0,0.0,-1.0),1.0);
    let up=saturate(ray.y);
    let solar=pow(max(0.0,dot(ray,sun_toward())),3.0);
    let shaft=0.38+0.54*up+1.21*solar+0.74*(wind-0.5);
    let tint=mix(horizon*(0.28+0.12*wind),vec3f(310.0,345.0,360.0)*shaft,cover);
    let opticalDepth=pow(min(d,1500.0)*mix(0.00105,0.00215,cover),1.62);
    let amount=1.0-exp(-u.haze*opticalDepth);
    return vec4f(tint,amount);
  }
`

const relief = wgsl`
  fn obstruction(at:vec2i,z:f32,px:f32)->f32 {
    let hi=vec2i(view.renderSize)-1;
    let other=textureLoad(opaque_depth,clamp(at,vec2i(0),hi),0);
    let h=1.0-z/max(other,1e-8);
    return clamp(h/max(view.pixelAngle*px,0.00001),-1.0,1.0)*(1.0-smoothstep(0.05,0.28,abs(h)));
  }
  fn valley(at:vec2i,z:f32,v:vec2i,l:f32)->f32 {
    return max(0.0,obstruction(at-v,z,l)+obstruction(at+v,z,l)-0.095);
  }
  fn contact(at:vec2i,z:f32)->f32{
    let a=valley(at,z,vec2i(3,0),3.0)+valley(at,z,vec2i(0,3),3.0);
    let b=valley(at,z,vec2i(8,8),11.31)+valley(at,z,vec2i(8,-8),11.31);
    return exp(-0.29*a-0.18*b);
  }
  // A vertically streaked patina on steep surfaces, wind-polished grit on
  // slopes. The projection follows the dominant tangent plane in metres.
  fn finish(c:vec3f,p:vec3f,n:vec3f,ray:vec3f,d:f32,mat:vec2f,cover:f32,occlusion:f32)->vec3f {
    let slope_flat=smoothstep(0.52,0.94,abs(n.y));
    let rock=1.0-slope_flat;
    let vertical=vec2f(select(p.x,p.z,abs(n.x)>abs(n.z)),p.y);
    let q=select(vertical,p.xz,slope_flat>0.5);
    let pitch=max(d*view.pixelAngle,0.0001);
    let grain=grains(q*12.0);
    let slab=q/vec2f(4.6,7.4);
    let face=grains(floor(slab)+71.0);
    let edge=abs(fract(slab+0.5)-0.5)*vec2f(4.6,7.4);
    let joint=min(edge.x,edge.y);
    let seam=1.0-smoothstep(0.012,0.021+pitch*0.93,joint);
    let rivet=1.0-smoothstep(0.018,0.031+pitch*0.8,length(edge-0.16));
    let selectivity=cover*rock*(1.0-mat.y)*(1.0-smoothstep(0.25,0.7,pitch));
    let panels=mix(1.0,(0.76+0.43*face.g)*(1.0-0.68*seam-0.45*rivet),selectivity);
    let crust=eroded(q*vec2f(0.61,0.78)+4.3);
    let wet=eroded(q*mix(vec2f(2.84,0.17),vec2f(0.92,3.3),slope_flat)+1.3*crust);
    let drops=grains(q*vec2f(14.4,0.28)+face.y);
    let close_view=1.0-smoothstep(0.004,0.092,pitch);
    let pores=mix(grain.g,grains(q*44.0+wet*1.4).b,close_view);
    let keyed=mix(grain.r,drops.a,rock*0.8);
    let stain=(crust-0.5)*1.03+(wet-0.5)*0.86+(pores-0.5)*0.46+(keyed-0.5)*0.36;
    let density=mix(mix(0.205,0.46,cover),0.9,rock)*mix(0.98,0.71,mat.y);
    let patina=clamp(1.0+u.patina*stain,0.28,1.94)*panels;
    let front=max(0.0,dot(n,sun_toward()));
    let grazing=1.0-abs(dot(n,ray));
    let gloss=pow(grazing,2.5)*smoothstep(0.32,0.87,wet);
    let window=pow(max(0.0,reflect(ray,n).y),2.9);
    let scratch=(0.24+1.5*keyed)*max(0.0,patina-0.55);
    let sheen=(0.17+0.83*rock)*(gloss*(32.0+162.0*window)+front*scratch*20.0);
    // Keep direct sun on rough facets below the white point of the markings.
    let knee=mix(2100.0,184.0,cover);
    let neutral=mix(vec3f(y_cd(c)),c,mix(0.79,0.44,cover))/(1.0+max(0.0,y_cd(c)-knee*0.52)/knee);
    let coat=neutral*density*mix(patina,1.0,0.44*mat.y)*mix(1.0,0.67,saturate(-n.y));
    let worn=coat+vec3f(0.95,0.96,0.98)*(sheen+6.0*crust);
    let salt=max(0.0,keyed-0.68)*218.0*slope_flat*front;
    return (worn+vec3f(15.5,15.0,14.5)+salt)*occlusion;
  }
`

// An exact, full-size copy of the existing emission attachment before light
// accumulation. Only the viewing transform uses it. No persistent film state.
const separation = [
  texture('survey.signal', { format: 'rgba16float' }),
  pass.image('survey.signal', {
    reads: [read('scene.color', { as: 'first_hit', stage: 'emissive' })],
    writes: [write('survey.signal', { as: 'signal_only' })],
    program: wgsl`
      fn kernel(id:vec3u)->Out {
        let e=textureLoad(first_hit,vec2i(id.xy),0).rgb;
        return Out(vec4f(e,dot(e,vec3f(0.2126,0.7152,0.0722))));
      }
    `,
  }),
]

const response = wgsl`
  fn emitted(at:vec2i)->f32 {
    return textureLoad(spectrum,clamp(at,vec2i(0),vec2i(view.renderSize)-1),0).a;
  }
  // Sample the separately retained emission, never reflected light or the
  // sky. Average a narrow and a broad footprint at full resolution.
  fn scattered(uv:vec2f)->vec3f {
    let e=textureSampleLevel(spectrum,signal_clamp,uv,0.0);
    let intensity=smoothstep(61.0,155.0,e.a);
    return e.rgb*(intensity/(1.0+e.a/965.0));
  }
  fn halation(uv:vec2f)->vec3f {
    let pixel=1.0/vec2f(view.renderSize);
    let u1=pixel*vec2f(0.74,0.74);
    let v1=pixel*vec2f(0.74,-0.74);
    let u2=pixel*vec2f(2.42,0.37);
    let v2=pixel*vec2f(0.37,-2.42);
    let near=scattered(uv-u1)+scattered(uv+u1)+scattered(uv-v1)+scattered(uv+v1);
    let far=scattered(uv-u2)+scattered(uv+u2)+scattered(uv-v2)+scattered(uv+v2);
    return (near*0.124+far*0.051)*u.scatter;
  }
  fn signal_light(at:vec2i,e:vec4f,p:vec3f,falloff:f32)->vec3f {
    if(e.a<0.0001){return vec3f(0.0);}
    let electric=smoothstep(0.03,0.25,(e.b-e.r)/e.a);
    let bright=smoothstep(94.0,164.0,e.a);
    let sides=vec2f(min(emitted(at-vec2i(1,0)),emitted(at+vec2i(1,0))),
                    min(emitted(at-vec2i(0,1)),emitted(at+vec2i(0,1))));
    let cut=1.0-saturate(sides/max(0.0001,e.a));
    let hair=smoothstep(0.4,0.96,cut.x-cut.y);
    let edge=max(cut.x,cut.y);
    let phase=fract(dot(p,vec3f(1.39,0.8,0.51)));
    let dial=1.84+10.86*edge+2.7*smoothstep(0.62,0.87,phase);
    let signal_hash=grains(floor(p.xz*10.0)).g;
    let pulse=fract(p.y*0.15+signal_hash+view.time*0.27);
    let thread=0.35+1.16*signal_hash+5.6*smoothstep(0.93,0.995,pulse);
    let response=mix(0.056,mix(dial,thread,hair),bright);
    let ice=e.rgb*(response/(1.0+response*e.a/7620.0));
    let gold=mix(9.2,16.5,bright);
    let copper=e.rgb*(gold/(1.0+gold*e.a/8900.0));
    return mix(copper,ice,electric)*falloff;
  }
  fn kernel(id:vec3u)->Out {
    let at=vec2i(id.xy);
    let uv=(vec2f(id.xy)+0.5)/vec2f(u.target_size.xy);
    let ray=frame_ray(uv);
    let depth=textureLoad(opaque_depth,at,0);
    let src=textureLoad(radiance,at,0).rgb;
    let cover=smoothstep(0.4,0.95,textureLoad(hemisphere,vec2i(1,0),0).a);
    let meter=max(0.0001,exposure_factor()/max(1e-9,view.exposure));
    let glow=halation(uv);
    if(depth<=0.0){return Out(vec4f((evening(ray,src,cover)+glow)/meter,1.0));}
    let eg=textureLoad(spectrum,at,0);
    let delta=frame_position(uv,depth);
    let p=delta+view.origin+vec3f(view.cell)*1024.0;
    let d=length(delta);
    let packed_normal=textureLoad(normals,at,0);
    let n=octahedral_decode(packed_normal.xy);
    let matte=max(src-eg.rgb,vec3f(0.0))*meter;
    let exposed=finish(matte,p,n,ray,d,packed_normal.zw,cover,contact(at,depth));
    let wind=eroded(vec2f(dot(ray,vec3f(1.0,0.08,-0.03)),ray.y*0.066)*31.0);
    let air=distance_veil(ray,d,cover,wind);
    let lift=eroded(vec2f(p.x*0.055+p.z*0.15,p.y*0.93)+wind*0.42);
    let breeze=smoothstep(0.52,0.88,lift)*(1.0-smoothstep(0.03,0.19,abs(ray.y)));
    let grit=(1.0-cover)*smoothstep(38.0,124.0,d)*breeze*0.144*u.haze;
    let through=mix(exposed,air.rgb,saturate(air.a+grit));
    let hologram=signal_light(at,eg,p,1.0-air.a*0.86);
    let film=(through+hologram+glow)/meter;
    return Out(vec4f(min(film,vec3f(64000.0)),1.0));
  }
`

/** One native resolve for every receiver and camera. Does not write a lighting
 * layer, touch coverage or the cache, or change the response of the direct policy. */
export const aerialResolve = render.defineFeature({
  id: 'resolve.aerial',
  category: 'resolve',
  description: 'Native film response of rough surfaces, glowing markings and suspended dust.',
  parameters: {
    scattering: render.parameter.number(1, 'Local glow around luminous markings.', {
      minimum: 0,
      maximum: 2,
    }),
    weathering: render.parameter.number(1, 'Surface relief strength.', { minimum: 0, maximum: 1.5 }),
    haze: render.parameter.number(1, 'Relative optical thickness of the air.', {
      minimum: 0,
      maximum: 4,
    }),
  },
  build: ({ weathering, haze, scattering }) => [
    ...dust,
    ...separation,
    pass.image('resolve.aerial', {
      reads: [
        read('scene.color', { as: 'radiance' }),
        read('survey.signal', { as: 'spectrum' }),
        read('gbuffer.normal', { as: 'normals' }),
        read('scene.depth', { as: 'opaque_depth' }),
        read('survey.grit', { as: 'grain_field' }),
        read('horizon.bands', { as: 'hemisphere' }),
      ],
      writes: [write('scene.resolved', { as: 'film_out', stage: 'resolve' })],
      uniforms: { patina: f32(weathering), haze: f32(haze), scatter: f32(scattering) },
      samplers: { grain_repeat: sampler({ address: 'repeat' }), signal_clamp: sampler({}) },
      program: {
        uses: ['frame.position', 'math.octahedral', 'sky.radiance', 'sun.light', 'exposure.factor'],
        code: [air, relief, response].join('\n'),
      },
    }),
  ],
})
export const aerial = (settings?: Parameters<typeof aerialResolve>[0]) =>
  render.compose(render.remove('resolve.bilinear', 'feature'), aerialResolve(settings))
