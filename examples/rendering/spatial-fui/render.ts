import {
  feature,
  f32,
  input,
  lifetime,
  material,
  module,
  pass,
  read,
  render,
  slot,
  texture,
  wgsl,
  write,
} from '@everlight/rendering'
import { sceneData, sceneHost, type HostModule } from '@everlight/rendering/host'

export const defaults = { phase: 0, strength: 1, density: 10, relief: 1 }
export type Settings = typeof defaults
export const bindings = (s: Settings, view = () => 0): HostModule[] => [
  sceneHost(),
  {
    id: 'signal',
    inputs: {
      'signal.view': view,
      'signal.phase': () => s.phase,
      'signal.strength': () => s.strength,
      'signal.density': () => s.density,
      'signal.relief': () => s.relief,
    },
  },
]

const coating = material('film', {
  sets: ['opaque'],
  doubleSided: true,
  modules: [
    module('film.skin', {
      fills: 'material.surface',
      description: 'Reflective laminate and screen-printed, UV-locked signal paths.',
      uses: ['scene.surfaceTextures'],
      uniforms: {
        shot: f32(input('signal.view')),
        phase: f32(input('signal.phase')),
        gain: f32(input('signal.strength')),
        density: f32(input('signal.density')),
        relief: f32(input('signal.relief')),
      },
      code: wgsl`
    fn rand2(p:vec2f) -> f32 {
      var a=fract(vec3f(p.xyx)*vec3f(0.1031,0.1030,0.0973));
      a+=vec3f(dot(a,a.yzx+vec3f(33.33)));
      return fract((a.x+a.y)*a.z);
    }
    fn rnd(p:vec2f) -> f32 {
      let i=floor(p);
      let f=fract(p);
      let w=f*f*(3.0-2.0*f);
      return mix(mix(rand2(i),rand2(i+vec2f(1.0,0.0)),w.x),
        mix(rand2(i+vec2f(0.0,1.0)),rand2(i+vec2f(1.0)),w.x),w.y);
    }
    fn shine(x:f32, k:f32) -> f32 { return exp(-x*x*k); }
    fn trace(x:f32) -> f32 {
      let d=max(length(vec2f(dpdx(x),dpdy(x))),0.0001);
      return (1.0-smoothstep(0.31,1.3,abs(fract(x+0.5)-0.5)/d))*min(1.0,0.32/d);
    }
    fn mirror(r:vec3f) -> vec3f {
      let h=r.y+0.12*sin(5.0*r.x+2.0*r.z);
      var c=mix(vec3f(0.064,0.072,0.082),vec3f(0.58,0.67,0.7),smoothstep(-0.4,0.85,h));
      c+=vec3f(0.38,0.39,0.35)*shine(h-0.32,44.0);
      c+=vec3f(0.49,0.5,0.44)*shine(h+0.58,123.0);
      c+=vec3f(0.32,0.35,0.39)*shine(r.x+0.54,170.0);
      c*=1.0-0.7*shine(r.x-0.34,48.0);
      c=mix(c,vec3f(0.12,0.24,0.053),0.75*smoothstep(0.45,0.7,h));
      return c;
    }
    fn material_surface(p:vec3f, normal:vec3f, uv:vec2f, tint:vec3f, kind:f32, layer:i32) -> vec4f {
      let ink=scene_color_texture(layer,uv,dpdx(uv),dpdy(uv),vec4f(0.0));
      let eye=normalize(-p);
      let base=normalize(normal);
      let a=uv*2.0-1.0;
      let t=u.phase;
      let wave=0.5+0.5*cos(6.283185*(uv.x-t));
      let seed=rnd(uv*14.0);
      let ripple=vec2f(rnd(uv*48.0+seed),rnd(uv*51.0-seed))-0.5;
      let fine=vec2f(rnd(uv*177.0),rnd(uv*165.0))-0.5;
      let n=normalize(mix(vec3f(0.0,0.0,1.0),base,u.relief)
        +vec3f((ripple*0.074+fine*0.039)*u.relief,0.0));
      let r=reflect(-eye,n);
      let k=dot(n,eye);
      let side=max(abs(a.x),abs(a.y));
      let rim=smoothstep(0.8,1.0,side);
      let flow=(uv.y-0.607+uv.x*0.287+0.042*sin(8.0*uv.x+uv.y*4.0)+0.025*sin(4.0*uv.y+3.0*uv.x))
            / (0.05+0.21*uv.x);
      let g=flow*u.density;
      let bands=trace(g)*(1.0-smoothstep(0.46,0.51,abs(flow)));
      let path=bands*smoothstep(0.30,0.34,uv.x)*(1.0-smoothstep(0.91,0.97,uv.x));
      let isos=(0.49*sin(a.x*3.7+a.y*1.4+1.1+0.41*sin(7.7*a.y+3.2*a.x))+0.4*sin(a.y*4.8+1.3*sin(a.x*4.2))
        +0.18*sin(8.0*a.x-5.0*a.y)+0.88*rnd(uv*5.3)+0.13*seed+0.076*sin(11.0*a.x+6.0*a.y+2.0*sin(9.0*a.y))+0.12*cos(6.283*t+3.2*a.y))*u.density*0.5;
      let contour=trace(isos)*(1.0-smoothstep(0.932,0.966,side));
      var c=mirror(r);
      if(kind<3.5){
        let sheen=cos(vec3f(0.0,2.094,4.188)+vec3f(24.0*k+3.3*seed+7.0*sin(a.x*4.0+a.y*5.0)));
        c=c*(0.85+0.19*seed)+sheen*0.058;
        c*=1.0-0.53*rim;
        if(kind<1.5) {
          let lit=0.64+0.27*shine(a.x+0.14,3.0)*shine(a.y-0.12,2.7);
          c=vec3f(0.88,0.88,0.89)*lit*(0.89-0.72*rim)+0.42*c+0.021*sheen;
          c*=1.0-0.44*smoothstep(0.46,1.0,abs(a.x))*smoothstep(0.0,0.86,abs(a.y));
          c+=vec3f(1.0,1.0,0.93)*contour*step(1.5,u.shot)*u.gain*(0.74+0.52*wave);
        }else if(kind<2.5) {
          let q=a+0.045*sin(a.yx*6.0)+0.028*sin(a*13.0)-vec2f(0.0,0.23);
          let body=pow(abs(q.x),3.8)+pow(abs(q.y),3.8);
          let cell=1.0-smoothstep(0.051,0.119,body);
          let bubbled=fract(uv*34.0+0.08*sin(uv.yx*49.0)+0.08*ripple)-0.5;
          let bump=sin(6.283*bubbled);
          let b=normalize(n+vec3f(0.24*bump+0.135*fine,0.0));
          let metal=mirror(reflect(-eye,b));
          let plastic=vec3f(0.27,0.30,0.30)+metal*0.64+0.09*rnd(uv*122.0)
             -0.115*smoothstep(0.27,0.51,length(bubbled));
          let core=shine(q.x-0.24+0.07*sin(5.0*q.y),4.2)*shine(q.y-0.236,22.0);
          let purple=vec3f(0.06,0.066,0.106)+vec3f(0.29,0.20,0.381)*core
             +vec3f(0.345,0.355,0.385)*c+vec3f(0.076,0.075,0.092)*seed;
          c=mix(plastic*(0.97-0.29*rim)*mix(vec3f(1.0),vec3f(0.43,0.78,0.47),1.0-smoothstep(-0.82,-0.46,a.y)),purple,cell);
          c+=path*(1.0-step(0.5,u.shot))*vec3f(0.94,0.98,1.0)*u.gain*(0.83+0.75*pow(wave,8.0));
        }else{ c=vec3f(dot(c,vec3f(0.299,0.587,0.114)))*0.57+vec3f(0.047,0.085,0.096); }
        c*=1.0-0.43*shine(a.x+0.64,26.0)*shine(a.y+0.79,49.0);
        c=mix(c,ink.rgb,ink.a*0.92);
      }else if(kind<4.5){
        c=tint*(0.55+0.78*max(0.0,dot(base,normalize(vec3f(-0.5,0.8,0.65)))))
          +vec3f(0.14)*pow(max(0.0,dot(reflect(-eye,base),normalize(vec3f(-0.41,0.74,0.57)))),27.0);
      }else if(kind<6.5){
        return vec4f(ink.rgb*select(0.71,0.86,kind>5.5),ink.a*select(1.0,u.gain*(1.0-step(0.5,u.shot)),kind>5.5));
      }else{
        let d=normalize(p);
        c=mix(vec3f(0.078,0.222,0.018),vec3f(0.36,0.56,0.116),smoothstep(0.38,1.03,d.x+d.y)*0.9);
        c+=0.075*rnd(d.xy*3.5);
      }
      return vec4f(max(c,vec3f(0.0)),1.0);
    }`,
    }),
  ],
})

export const filmDocument = render.define(
  'spatial.fui',
  sceneData({ textureSize: 1024 }),
  feature(
    'laminate',
    { category: 'geometry', description: 'Depth-tested film, hardware and projected labels.' },
    texture('film.depth', { format: 'depth32float', lifetime: lifetime.frame() }),
    texture('film.color', { format: 'rgba16float' }),
    slot('material.surface', {
      description: 'Display-referred coating response.',
      signature:
        'fn material_surface(p:vec3f, normal:vec3f, uv:vec2f, tint:vec3f, kind:f32, layer:i32) -> vec4f',
      fallback: 'return vec4f(tint,1.0);',
    }),
    pass.raster('film.draw', {
      materials: 'opaque',
      writes: [write('film.color', { as: 'color', clear: [0.04, 0.1, 0.04, 1] })],
      reads: [read('scene.surfaces', { as: 'finishes' })],
      depth: { resource: 'film.depth', clear: 0 },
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
            @location(0) place:vec3f, @location(1) n:vec3f, @location(2) uv:vec2f,
            @location(3) @interpolate(flat) surface:u32,
          }
          @vertex
          fn vertex(@location(0) p:vec3f,@location(1) normal:u32,@location(2) uv:vec2f,@builtin(instance_index) i:u32)->Vertex{
            let id=scene_member(draw.index,i);
            let pos=scene_position(id,p);
            return Vertex(view.viewProjection*vec4f(pos,1.0),pos,scene_normal(id,scene_direction(normal)),uv,scene_instances[id].surface);
          }
          @fragment
          fn fragment(in:Vertex)->Out{
            let s=finishes[in.surface];
            let col=material_surface(in.place,in.n,in.uv,s.baseColor.rgb,s.extra0.x,s.textures.x);
            if(col.a<0.37){discard;}
            return Out(col);
          }`,
      },
    }),
    texture('display.color', { format: 'rgba8unorm', lifetime: lifetime.frame() }),
    pass.image('film.optics', {
      reads: [read('film.color', { as: 'src' })],
      writes: [write('display.color', { as: 'color' })],
      program: wgsl`
        fn kernel(id:vec3u)->Out{
          let size=vec2i(textureDimensions(src,0));
          let xy=vec2i(id.xy);
          let uv=(vec2f(xy)+0.5)/vec2f(size)-0.5;
          let delta=vec2i(round(uv*dot(uv,uv)*8.0));
          let a=textureLoad(src,clamp(xy+delta,vec2i(0),size-1),0).r;
          let b=textureLoad(src,xy,0).g;
          let c=textureLoad(src,clamp(xy-delta,vec2i(0),size-1),0).b;
          let seed=fract(vec3f(f32(xy.x),f32(xy.y),f32(xy.x))*vec3f(0.1031,0.1030,0.0973));
          let v=seed+vec3f(dot(seed,seed.yzx+vec3f(33.33)));
          let noise=fract((v.x+v.y)*v.z);
          let blur=(textureLoad(src,max(xy-vec2i(1),vec2i(0)),0).rgb+textureLoad(src,min(xy+vec2i(1),size-1),0).rgb)*0.5;
          let rgb=mix(vec3f(a,b,c),blur,0.24)*(1.0-0.66*dot(uv,uv))+(noise-0.5)*0.084;
          return Out(vec4f(rgb,1.0));
        }`,
    }),
    pass.present('film.present', { from: 'display.color' }),
  ),
  coating,
)
