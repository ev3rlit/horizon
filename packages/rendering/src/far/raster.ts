import { selectionSlot } from './session/selection'
import { farVisibility } from './session/occlusion'
import { texture, buffer, input, lifetime, pass, read, write, u32 } from '../ir/build'
import { implementation } from '../ir/compose'
import { gbufferWrites } from '../features/frame/resources'
import { farSurfaceModule } from './surface/shader'
import { farShader, traceBricks } from './shader'

/** One ordered span per indirect record. The original offset is also the upper
 * bound of the output slice, so no two invocations can claim the same slot. */
const compact = `
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) at: vec3u) {
 let g = at.x;
 if (g >= u.batch_count) {return;}
 let batch = far_batches[g];
 var count = 0u;
 for (var j=0u; j<batch.total; j++) {
   let index = batch.start+j;
   let sphere = far_records[index].bounds;
   let p = view.viewProjection * vec4f(sphere.xyz,1.0);
   let ex = abs(view.projection[0].x) + 1.01;
   let ey = abs(view.projection[1].y) + 1.01;
   if (abs(p.x) <= p.w + ex*sphere.w && abs(p.y) <= p.w + ey*sphere.w && p.w >= -sphere.w && far_in_cut(index) && far_visible_test(sphere)) {
     far_visible[batch.start+count].entry = index;
     count++;
   }
 }
 far_arguments[g].vertices=batch.vertices;
 far_arguments[g].copies=count;
 far_arguments[g].first=0u;
 far_arguments[g].base=0u;
}`
export function farRaster(compute: boolean) {
  const count = input('far.capacity')
  const batches = input('far.batches')
  const reads = [
    read('far.instances', { as: 'far_records' }),
    read('far.batches', { as: 'far_batches' }),
  ]
  const outputs = [
    write('far.visible', { as: 'far_visible' }),
    write('far.arguments', { as: 'far_arguments' }),
  ]
  const tiles = [read('far.tileHits', { as: 'far_hits' })]
  return implementation(
    compute ? 'compact' : 'host',
    compute ? { route: 'tiles', needs: ['compute', 'indirect'] } : { route: 'hardware' },
    farSurfaceModule,
    farVisibility,
    selectionSlot,
    buffer('far.assets', {
      struct: 'FarWord',
      fields: { value: 'vec4f' },
      count: input('far.words'),
      lifetime: lifetime.persistent(),
    }),
    buffer('far.instances', {
      struct: 'FarRecord',
      lifetime: lifetime.persistent(),
      fields: {
        origin: 'vec4f',
        bounds: 'vec4f',
        tint: 'vec4f',
        finish: 'vec4f',
        noise: 'vec4u',
        previous: 'vec4f',
      },
      count,
    }),
    buffer('far.batches', {
      struct: 'FarBatch',
      fields: { start: 'u32', total: 'u32', vertices: 'u32', asset: 'u32' },
      count: batches,
    }),
    buffer('far.visible', { struct: 'FarIndex', fields: { entry: 'u32' }, count }),
    buffer('far.arguments', {
      struct: 'FarArguments',
      fields: { vertices: 'u32', copies: 'u32', first: 'u32', base: 'u32' },
      count: batches,
      usage: ['storage', 'indirect'],
    }),
    // Keep one shared final interpolation program across the two routes.
    // An empty page on the direct route has no active addresses.
    buffer('far.tileHits', {
      struct: 'FarTileHit',
      fields: { value: 'u32' },
      count: compute ? input('far.tileHits') : 1,
    }),
    pass.host('far.upload', {
      operation: 'far.upload',
      writes: [
        write('far.assets'),
        write('far.instances'),
        write('far.batches'),
        ...(compute ? [write('far.tileJobs')] : [...outputs, write('far.tileHits')]),
      ],
    }),
    ...(compute
      ? [
          pass.compute('far.compact', {
            reads,
            writes: outputs,
            workgroups: [input('far.dispatch'), 1, 1],
            uniforms: { batch_count: u32(batches) },
            program: { uses: ['far.visible.test', 'visibility.branch'], code: compact },
          }),
          buffer('far.tileJobs', {
            struct: 'FarJob',
            fields: { code: 'u32' },
            count: input('far.tileJobs'),
          }),
          pass.compute('far.traceBricks', {
            reads: [
              ...reads,
              read('far.assets', { as: 'far_assets' }),
              read('far.tileJobs', { as: 'far_jobs' }),
              read('far.arguments', { as: 'far_arguments' }),
              read('far.visible', { as: 'far_visible' }),
            ],
            writes: [write('far.tileHits', { as: 'far_hits' })],
            workgroups: [input('far.tileJobs'), 1, 1],
            program: { uses: ['frame.position'], code: traceBricks },
          }),
        ]
      : []),
    pass.raster('far.surface', {
      reads: [
        ...tiles,
        ...reads,
        read('far.assets', { as: 'far_assets' }),
        read('far.visible', { as: 'far_visible' }),
      ],
      uniforms: { far_phase: u32(input('far.phase')) },
      draw: { kind: 'indirectVertices', args: 'far.arguments', count: batches },
      writes: gbufferWrites(),
      depth: { resource: 'scene.depth', stage: 'opaque' },
      cull: 'none',
      program: {
        uses: ['frame.position', 'frame.motion', 'gbuffer.codec', 'far.surface.sampling'],
        code: farShader(false),
      },
    }),
    texture('far.owner', { format: 'rgba8unorm', lifetime: lifetime.history(1) }),
    pass.raster('far.identify', {
      reads: [
        ...tiles,
        ...reads,
        read('far.assets', { as: 'far_assets' }),
        read('far.visible', { as: 'far_visible' }),
      ],
      uniforms: { far_phase: u32(input('far.phase')) },
      draw: { kind: 'indirectVertices', args: 'far.arguments', count: batches },
      writes: [write('far.owner', { clear: [0, 0, 0, 0] })],
      depth: { resource: 'scene.depth', stage: 'opaque', write: false, compare: 'equal' },
      cull: 'none',
      program: { uses: ['frame.position', 'far.surface.sampling'], code: farShader(true) },
    }),
  )
}
