import {
  extent,
  feature,
  f32,
  input,
  lifetime,
  material,
  module,
  pass,
  read,
  render,
  sampler,
  slot,
  texture,
  vec2f,
  wgsl,
  write,
} from '@everlight/rendering'
import { halton, jitterOffset, sceneData, sceneHost, type HostModule } from '@everlight/rendering/host'

export const defaults = { phase: 0.64, gain: 1, density: 1 }
export type Signal = typeof defaults & { sample?: number; sunSide?: number }

export const bindings = (s: Signal): HostModule[] => [
  sceneHost(),
  {
    id: 'survey',
    inputs: {
      'survey.phase': () => s.phase,
      'survey.gain': () => s.gain,
      'survey.density': () => s.density,
      'survey.sample': () => s.sample ?? 0,
      'survey.sunSide': () => s.sunSide ?? 1,
      'survey.offset': () => jitterOffset(s.sample ?? 0, 128),
      'survey.disc': () => {
        const i = (s.sample ?? 0) + 1
        const radius = Math.sqrt(halton(i, 5)),
          angle = Math.PI * 2 * halton(i, 7)
        return [radius * Math.cos(angle), radius * Math.sin(angle)]
      },
    },
  },
]

// World-space distances are normalized by each instrument's physical range.
// A coordinate already passed by the front retains its measurement until reset.
const field = wgsl`
  fn hash21(p:vec2f)->f32{
    let v=fract(vec3f(p.xyx)*vec3f(0.1031,0.1030,0.0973));
    let z=v+vec3f(dot(v,v.yzx+vec3f(33.33)));
    return fract((z.x+z.y)*z.z);
  }
  fn noise2(p:vec2f)->f32{
    let i=floor(p);
    let r=fract(p);
    let f=r*r*(3.0-2.0*r);
    return mix(mix(hash21(i),hash21(i+vec2f(1.0,0.0)),f.x),
      mix(hash21(i+vec2f(0.0,1.0)),hash21(i+vec2f(1.0)),f.x),f.y);
  }
  fn scan_field(d:f32)->vec3f{
    let gap=u.phase-d;
    let pulse=1.0-smoothstep(0.00045,0.0035,abs(gap));
    let fade=smoothstep(0.0,0.026,u.phase)*(1.0-smoothstep(0.86,1.0,u.phase));
    return vec3f(pulse,smoothstep(-0.002,0.016,gap),exp(-abs(gap)*63.0))*(u.gain*fade);
  }
`

const signature =
  'fn scan_surface(p:vec3f, eye:vec3f, normal:vec3f, uv:vec2f, tint:vec3f, extra:vec4f, layer:i32)->vec4f'

export const scanGeometry = (film = false) =>
  feature(
    'scan',
    {
      category: 'geometry',
      description: 'Depth-tested surfaces and instruments in the same world coordinates.',
    },
    texture('scan.depth', { format: 'depth32float', lifetime: lifetime.frame() }),
    texture('scan.color', { format: 'rgba16float' }),
    slot('material.surface', {
      description: 'HDR display color, negative alpha rejects a fragment.',
      signature,
      fallback: 'return vec4f(tint,0.0);',
    }),
    pass.raster('scan.geometry', {
      materials: 'opaque',
      uniforms: film ? { offset: vec2f(input('survey.offset')) } : {},
      writes: [write('scan.color', { as: 'color', clear: [0.08, 0.081, 0.085, 0] })],
      reads: [read('scene.surfaces', { as: 'finishes' })],
      depth: { resource: 'scan.depth', clear: 0 },
      vertices: [
        {
          buffer: 'scene.vertices',
          attributes: [
            { location: 0, field: 'position' },
            { location: 1, field: 'normal' },
            { location: 2, field: 'uv' },
          ],
        },
      ],
      indices: 'scene.indices',
      draw: { kind: 'indirect', args: 'scene.draws', count: input('scene.draws.count') },
      program: {
        uses: ['scene.transforms', 'scene.batching', 'scene.directions', 'material.surface'],
        code: wgsl`
      struct Vertex {
        @builtin(position) position:vec4f,
        @location(0) relative:vec3f, @location(1) n:vec3f,
        @location(2) uv:vec2f, @location(3) @interpolate(flat) surface:u32,
      }
      @vertex
      fn vertex(@location(0) p:vec3f,@location(1) normal:u32,@location(2) uv:vec2f,@builtin(instance_index) i:u32)->Vertex{
        let id=scene_member(draw.index,i);
        let pos=scene_position(id,p);
        var clip=view.viewProjection*vec4f(pos,1.0);
        ${film ? 'clip+=vec4f(u.offset*2.0/view.renderSize*clip.w,0.0,0.0);' : ''}
        return Vertex(clip,pos,scene_normal(id,scene_direction(normal)),uv,scene_instances[id].surface);
      }
      @fragment
      fn fragment(in:Vertex)->Out{
        let s=finishes[in.surface];
        let eye=vec3f(view.cell)*1024.0+view.origin;
        let col=scan_surface(in.relative+eye,eye,normalize(in.n),in.uv,s.baseColor.rgb,s.extra0,s.textures.x);
        if(col.a<0.0){discard;}
        return Out(col);
      }`,
      },
    }),
  )

// Keep thin hologram lines sharp while scattering highlights over a wider area.
const optics = feature(
  'optics',
  { category: 'post', description: 'Scatter highlights, then add a restrained film grain.' },
  texture('scan.halo', { format: 'rgba16float', size: extent.output(1, 4) }),
  pass.image('scan.highlights', {
    reads: [read('scan.color', { as: 'src' })],
    writes: [write('scan.halo', { as: 'color' })],
    samplers: { linear_: sampler() },
    program: wgsl`
    fn kernel(id:vec3u)->Out{
      let uv=(vec2f(id.xy)+0.5)/vec2f(u.target_size.xy);
      var light=vec3f(0.0);
      for(var i=0;i<4;i++){
        let offset=vec2f(f32(i%2),f32(i/2))*2.0-1.0;
        let c=textureSampleLevel(src,linear_,uv+offset/view.renderSize,0.0).rgb;
        light+=max(c-0.69,vec3f(0.0));
      }
      return Out(vec4f(light*0.25,1.0));
    }`,
  }),
  texture('display.color', { format: 'rgba8unorm', lifetime: lifetime.frame() }),
  pass.image('scan.lens', {
    reads: [read('scan.color', { as: 'src' }), read('scan.halo', { as: 'glow' })],
    writes: [write('display.color', { as: 'color' })],
    samplers: { linear_: sampler() },
    program: wgsl`
    fn kernel(id:vec3u)->Out{
      let xy=vec2i(id.xy);
      let uv=(vec2f(xy)+0.5)/view.renderSize;
      let v=uv-0.5;
      var light=vec3f(0.0);
      for(var i=0;i<9;i++){
        let off=vec2f(f32(i%3),f32(i/3))-1.0;
        light+=textureSampleLevel(glow,linear_,uv+off*4.6/view.renderSize,0.0).rgb*(2.0-abs(off.x))*(2.0-abs(off.y));
      }
      let seed=fract(vec3f(f32(xy.x),f32(xy.y),f32(xy.x))*vec3f(0.1031,0.1030,0.0973));
      let h=seed+vec3f(dot(seed,seed.yzx+vec3f(33.33)));
      let grain=fract((h.x+h.y)*h.z)-0.5;
      let center=textureLoad(src,xy,0).rgb;
      let edge=vec2i(view.renderSize)-1;
      let neighbors=textureLoad(src,min(xy+vec2i(1,0),edge),0).rgb+
        textureLoad(src,min(xy+vec2i(0,1),edge),0).rgb+
        textureLoad(src,max(xy-vec2i(1,0),vec2i(0)),0).rgb+
        textureLoad(src,max(xy-vec2i(0,1),vec2i(0)),0).rgb;
      let color=mix(center,neighbors*0.25,0.24);
      let c=color*(1.0-0.39*dot(v,v))+light*0.046+grain*0.031;
      return Out(vec4f(c,1.0));
    }`,
  }),
  pass.present('scan.present', { from: 'display.color' }),
)

export function scanMaterial(id: string, shader: string, uses: string[] = []) {
  return material('survey', {
    sets: ['opaque'],
    doubleSided: true,
    modules: [
      module('survey.' + id, {
        description: 'World-space survey field on ' + id,
        fills: 'material.surface',
        uses: ['scene.surfaceTextures', ...uses],
        uniforms: {
          phase: f32(input('survey.phase')),
          gain: f32(input('survey.gain')),
          density: f32(input('survey.density')),
        },
        code: wgsl`${field}
   ${shader}`,
      }),
    ],
  })
}

export function scanDocument(id: string, shader: string) {
  return render.define(
    'scan.' + id,
    sceneData({ textureSize: 1024 }),
    scanGeometry(),
    optics,
    scanMaterial(id, shader),
  )
}
