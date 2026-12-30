import { estimator, records } from './reproject'

// Separate guide unpack keeps the temporal pass below the minimum WebGPU
// storage texture limit (four). No filtering or reprojection of a hemisphere
// normal, RGB material value, ID, or emission is involved in this conversion.
type Port = 'uniform' | 'read' | 'write' | 'sampled' | 'store'
function kernel(ports: readonly Port[], code: string) {
  return { ports, code }
}

const sensor = `
struct Config { rows:array<vec4f,7> }
struct Pixel { a:vec4f, b:vec4f, c:vec4f, d:vec4f }
@group(0) @binding(0) var<uniform> config: Config;
fn params(k:i32)->vec4f { return config.rows[k]; }
fn address(p:vec2i)->i32 { return p.y*i32(params(0).x)+p.x; }
`

export const stages = {
  unpack: kernel(
    ['uniform', 'read', 'store', 'store'],
    sensor +
      `
@group(0) @binding(1) var<storage,read> guides:array<Pixel>;
@group(0) @binding(2) var normalZ:texture_storage_2d<rgba32float,write>;
@group(0) @binding(3) var albedoRough:texture_storage_2d<rgba32float,write>;
@compute @workgroup_size(8,8)
fn main(@builtin(global_invocation_id) id:vec3u) {
  if(any(id.xy>=vec2u(params(0).xy))){return;}
  let p=vec2i(id.xy);
  let j=address(p);
  textureStore(normalZ,p,guides[j].a);
  textureStore(albedoRough,p,guides[j].b);
}
`,
  ),
  temporal: kernel(
    [
      'uniform',
      'read',
      'read',
      'read',
      'read',
      'sampled',
      'sampled',
      'write',
      'store',
      'store',
      'store',
    ],
    sensor +
      records +
      `
@group(0) @binding(1) var<storage,read> guides:array<Pixel>;
@group(0) @binding(2) var<storage,read> light:array<Pixel>;
@group(0) @binding(3) var<storage,read> oldSignal:array<Signal>;
@group(0) @binding(4) var<storage,read> veto:array<u32>;
@group(0) @binding(5) var prevTag:texture_2d<f32>;
@group(0) @binding(6) var prevNormal:texture_2d<f32>;
@group(0) @binding(7) var<storage,read_write> nextSignal:array<Signal>;
@group(0) @binding(8) var nextTag:texture_storage_2d<rgba32float,write>;
@group(0) @binding(9) var lightD:texture_storage_2d<rgba32float,write>;
@group(0) @binding(10) var lightI:texture_storage_2d<rgba32float,write>;

fn normalAt(p:vec2i)->vec4f { return guides[address(p)].a; }
fn tagAt(p:vec2i)->vec2f { return guides[address(p)].c.xy; }
fn worldAt(p:vec2i)->vec3f { return guides[address(p)].d.xyz; }
fn currentE(p:vec2i)->vec3f { return light[address(p)].a.xyz; }
fn currentD(p:vec2i)->vec3f { return light[address(p)].b.xyz; }
fn currentI(p:vec2i)->vec3f { return light[address(p)].c.xyz; }
fn previousNormal(p:vec2i)->vec4f { return textureLoad(prevNormal,p,0); }
fn previousTag(p:vec2i)->vec4f { return textureLoad(prevTag,p,0); }
fn previousLight(p:vec2i)->Signal { return oldSignal[address(p)]; }
fn reactiveAt(p:vec2i)->bool {
  let i=u32(address(p));
  return ((veto[i>>2u]>>((i&3u)*8u))&255u)!=0u;
}
` +
      estimator +
      `
@compute @workgroup_size(8,8)
fn main(@builtin(global_invocation_id) id:vec3u) {
  if(any(id.xy>=vec2u(params(0).xy))){return;}
  let p=vec2i(id.xy);
  let result=estimate(p);
  nextSignal[address(p)]=result.signal;
  textureStore(nextTag,p,result.tag);
  let average=params(1).w>0.0;
  let d=select(result.signal.d.xyz,currentD(p),average);
  let i=select(result.signal.i.xyz,currentI(p),average);
  textureStore(lightD,p,vec4f(d,result.variance.x));
  textureStore(lightI,p,vec4f(i,result.variance.y));
}
`,
  ),
  resolve: kernel(
    ['uniform', 'read', 'read', 'sampled', 'sampled', 'sampled', 'write', 'store'],
    sensor +
      records +
      `
struct Layers { d:vec4f, i:vec4f }
@group(0) @binding(1) var<storage,read> signals:array<Signal>;
@group(0) @binding(2) var<storage,read> previous:array<Layers>;
@group(0) @binding(3) var normalZ:texture_2d<f32>;
@group(0) @binding(4) var lightD:texture_2d<f32>;
@group(0) @binding(5) var lightI:texture_2d<f32>;
@group(0) @binding(6) var<storage,read_write> resolved:array<Layers>;
@group(0) @binding(7) var display:texture_storage_2d<rgba32float,write>;
@compute @workgroup_size(8,8)
fn main(@builtin(global_invocation_id) id:vec3u) {
  if(any(id.xy>=vec2u(params(0).xy))){return;}
  let p=vec2i(id.xy);
  let j=address(p);
  let e=signals[j].e;
  var d=textureLoad(lightD,p,0);
  var i=textureLoad(lightI,p,0);
  if(params(1).w>0.0 && e.w<1.0){
    let a=previous[j];
    d=vec4f(a.d.rgb+(d.rgb-a.d.rgb)*e.w,d.w);
    i=vec4f(a.i.rgb+(i.rgb-a.i.rgb)*e.w,i.w);
  }
  resolved[j]=Layers(d,i);
  textureStore(display,p,vec4f(e.rgb+d.rgb+i.rgb,textureLoad(normalZ,p,0).w));
}
`,
  ),
}
