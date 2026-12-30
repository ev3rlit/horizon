import { fail } from '../../ir/fault'
import type { VisibilityOptions } from '../reservoir'
import { inputs, checkPrimary } from './primary'
import type { PackedScene } from '../packing'
import { camera } from './camera'
import { attributes, traversal, coverage } from './geometry'
import { lights } from './lights'
import { materials } from './material'
import { guides, transport } from './transport'

// Only compiler-generated identifiers and typed numeric expressions reach this
// stage. Shared functions deliberately use the common WGSL / ES arithmetic
// subset. Translate declaration syntax only, not the transport expressions.
const gpuBindings =
  inputs +
  `
@group(0) @binding(3) var<storage,read_write> result:array<vec4f>;
`
// Keep all lanes, including a partially covered last workgroup, until the
// local diagnostics have been reduced. Plain production kernels need no barrier.
function gpuEntry(counters: boolean) {
  return `
@compute @workgroup_size(8,8)
fn main(@builtin(global_invocation_id) id:vec3u${counters ? ', @builtin(local_invocation_index) lane:u32' : ''}) {
  if(all(id.xy<request.tile.zw)){
  let rgba=integrate(request.tile.xy+id.xy,request.batch);
  let base=4u*(id.x+id.y*request.tile.z);
  result[base]=rgba.a;
  result[base+1u]=rgba.b;
  result[base+2u]=rgba.c;
  result[base+3u]=rgba.d;
  }
  ${
    counters
      ? `workgroupBarrier();
  if(lane<16u){
    let n=atomicLoad(&groupCount[lane]);
    if(n>0u){
      if(lane==15u){atomicOr(&counters[lane],n);}else{atomicAdd(&counters[lane],n);}
    }
  }`
      : ''
  }
}
`
}
// A short table occupies a single row, so every valid address is already
// below its physical width. A multi-row table always uses the device pitch.
// The same layout serves all scene cuts for the lifetime of this context.
export function textureLayout(limit = 4096) {
  if (!Number.isSafeInteger(limit) || limit < 1)
    fail('trace.capability', ['tracing', 'device'], 'Invalid texture size limit')
  const columns = Math.min(limit, 4096)
  const bits = Math.log2(columns)
  return Object.freeze({ columns, shift: Number.isInteger(bits) ? bits : null })
}
function glBindings({ columns, shift } = textureLayout()) {
  const address =
    shift === null ? `ivec2(i%${columns},i/${columns})` : `ivec2(i&${columns - 1},i>>${shift})`
  return `#version 300 es
precision highp float;
precision highp int;
uniform highp sampler2D dataTex;
uniform highp sampler2D paramTex;
uniform uvec4 tile;
uniform uvec4 batch;
layout(location=0) out vec4 layerA;
layout(location=1) out vec4 layerB;
layout(location=2) out vec4 layerC;
layout(location=3) out vec4 layerD;
float fault=0.0;
ivec2 tableAddress(int i){ return ${address}; }
vec4 meshAt(int i){ return texelFetch(dataTex,tableAddress(i),0); }
vec4 sceneAt(int i){ return texelFetch(paramTex,tableAddress(i),0); }
`
}
const glEntry = `
void main(){
  Pixel rgba=integrate(tile.xy+uvec2(gl_FragCoord.xy),batch);
  layerA=rgba.a;
  layerB=rgba.b;
  layerC=rgba.c;
  layerD=rgba.d;
}
`
const types: Record<string, string> = { f32: 'float', i32: 'int', u32: 'uint' }
function declarations(s: string) {
  return s.replace(/(\w+):(\w+)/g, '$2 $1')
}
function glsl(body: string) {
  return body
    .replace(
      /struct (\w+) \{([^}]+)\}/g,
      (_, name, fields) => 'struct ' + name + ' {' + declarations(fields).replaceAll(',', ';') + ';};',
    )
    .replace(
      /fn (\w+)\((.*?)\)->(\w+)/g,
      (_, name, args, ret) => ret + ' ' + name + '(' + declarations(args) + ')',
    )
    .replace(/var (\w+):array<i32,32>/g, 'int $1[32]')
    .replace(/var (\w+):(\w+)/g, '$2 $1')
    .replace(/\b(f32|i32|u32)\b/g, (t) => types[t])
    .replace(/\b(vec[234])([fiu])\b/g, (_, t, k) => (k === 'f' ? '' : k) + t)
}

export function kernel(
  api: 'webgpu' | 'webgl2',
  packed: PackedScene,
  guidePass = false,
  options: VisibilityOptions & { textures?: ReturnType<typeof textureLayout> } = {},
) {
  const { code, partial } = materials(packed)
  const measured = !!options.measureRays
  if (measured || options.hybrid || options.reuseDirect || options.reuseIndirect) {
    if (api !== 'webgpu' || guidePass)
      fail(
        'trace.capability',
        ['output', 'visibility'],
        'Visibility extensions require WebGPU transport',
      )
    if (options.hybrid) checkPrimary(packed, partial)
  }
  const shared = [
    camera,
    attributes,
    code,
    traversal,
    coverage(partial),
    lights,
    guidePass ? guides : transport(options),
  ].join('\n')
  return api === 'webgpu'
    ? gpuBindings + shared + gpuEntry(measured)
    : glBindings(options.textures) + glsl(shared) + glEntry
}
