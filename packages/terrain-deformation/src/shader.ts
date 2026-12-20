import { side } from './field.js'

// Separate input and output resources keep neighbour reads independent of the
// order in which workgroups run. No frame-to-frame half-float feedback.
/** @internal */
export const compute = /* wgsl */ `
struct Response {
  recovery: f32, rebound: f32, depth: f32, plasticity: f32,
  cell: f32, across: u32, size: u32,
}
struct ActiveTile { slot: u32, time: f32 }
@group(0) @binding(0) var<uniform> response: Response;
@group(0) @binding(1) var<storage, read> tiles: array<ActiveTile>;
@group(0) @binding(2) var<storage, read> impulses: array<vec4f>;
@group(0) @binding(3) var resolved: texture_storage_2d<rg32float, write>;
@group(0) @binding(4) var relief: texture_2d<f32>;
@group(0) @binding(5) var surface: texture_storage_2d<rgba16float, write>;

const side = ${side}u;
fn texel(id: vec3u) -> vec2u {
  let slot = tiles[id.z].slot;
  return vec2u(slot % response.across, slot / response.across) * side + id.xy;
}

@compute @workgroup_size(8, 8)
fn settle(@builtin(global_invocation_id) id: vec3u) {
  let tile = tiles[id.z];
  let load = impulses[(tile.slot * side + id.y) * side + id.x];
  let age = max(0., tile.time - load.w);
  let decay = exp2(-age / vec2f(response.recovery, response.rebound));
  let compression = 1. - exp(-load.xy * decay);
  let depth = response.depth * mix(compression.y, compression.x, response.plasticity);
  let height = load.z * decay.x - depth;
  textureStore(resolved, texel(id), vec4f(height, compression.x, 0., 0.));
}

// Physical slots wrap at zero. Logical window edges lie outside the sampling
// radius, so neighbouring world tiles meet even on negative X/Z crossings.
fn heightAtTexel(q: vec2i) -> f32 {
  let n = vec2i(i32(response.size));
  return textureLoad(relief, (q + n) % n, 0).x;
}
@compute @workgroup_size(8, 8)
fn reconstruct(@builtin(global_invocation_id) id: vec3u) {
  let q = vec2i(texel(id));
  let h = textureLoad(relief, q, 0).xy;
  let dx = vec2i(1, 0);
  let dz = vec2i(0, 1);
  let normal = vec2f(heightAtTexel(q - dx) - heightAtTexel(q + dx),
                     heightAtTexel(q - dz) - heightAtTexel(q + dz)) / (2. * response.cell);
  textureStore(surface, q, vec4f(h.x, normal, h.y));
}
`

/**
 * Append to a vertex/fragment module. deformationAt(worldXZ) and
 * deformationAtOffset(worldXZ - focusXZ) return
 * vec4(heightDeltaMetres, -dHeight/dX, -dHeight/dZ, compaction).
 * Use the same first binding in DeformationMap.entries().
 */
export function deformationWGSL(group = 1, binding = 0) {
  if (![group, binding].every((v) => Number.isSafeInteger(v) && v >= 0))
    throw new RangeError('Invalid deformation binding')
  return /* wgsl */ `
struct DeformationWindow { center: vec2f, uv: vec2f, scale: f32, radius: f32, worldUV: vec2f }
@group(${group}) @binding(${binding}) var deformationTexture: texture_2d<f32>;
@group(${group}) @binding(${binding + 1}) var deformationFilter: sampler;
@group(${group}) @binding(${binding + 2}) var<uniform> deformationWindow: DeformationWindow;

fn sampleDeformationWindow(local: vec2f, originUV: vec2f) -> vec4f {
  let edge = max(abs(local.x), abs(local.y)) / deformationWindow.radius;
  if edge >= 1. { return vec4f(0.); }
  let uv = originUV + local * deformationWindow.scale;
  let state = textureSampleLevel(deformationTexture, deformationFilter, uv, 0.);
  if edge <= .82 { return state; }
  // The derivative of the window also contributes to the displayed normal.
  let t = (edge - .82) / .18;
  let slope = state.x * 6. * t * (1. - t) / (.18 * deformationWindow.radius);
  let axis = select(vec2f(0., sign(local.y)), vec2f(sign(local.x), 0.), abs(local.x) >= abs(local.y));
  return state * (1. - smoothstep(.82, 1., edge)) + vec4f(0., slope * axis, 0.);
}
fn deformationAtOffset(local: vec2f) -> vec4f {
  return sampleDeformationWindow(local, deformationWindow.uv);
}
fn deformationAt(worldXZ: vec2f) -> vec4f {
  return sampleDeformationWindow(worldXZ - deformationWindow.center, deformationWindow.worldUV);
}
`
}
