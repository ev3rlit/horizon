import { buffer, f32, input, lifetime, pass, read, u32, uniformArray, wgsl, write } from '../../ir/build'
import { instanceFlag } from '../../scene/layout'
import type { ListPart } from '../common/culling'

const nodes = 'geometry.virtual.nodes'
const ranges = 'geometry.virtual.ranges'
const active = 'geometry.virtual.active'
const history = 'geometry.virtual.history'
const feedback = 'geometry.virtual.feedback'

/** One GPU invocation owns a disjoint forest range and all the scene slots of its placement.
 * Only page demand and counts cross back to the host. The cut goes straight to geometry.lod. */
export function hierarchy(): readonly ListPart[] {
  return [
    buffer(nodes, {
      description: 'Placement nodes in preorder. Escape skips a subtree, linked skips unloaded pages.',
      struct: 'GeometryNode',
      fields: {
        center: 'vec3f',
        radius: 'f32',
        error: 'f32',
        page: 'u32',
        slot: 'u32',
        escape: 'u32',
        linked: 'u32',
        triangles: 'u32',
        hash: 'u32',
        padding: 'u32',
      },
      count: input('geometry.virtual.nodeCount'),
      lifetime: lifetime.persistent(),
    }),
    buffer(ranges, {
      description: 'One half-open interval of nodes per original instance.',
      struct: 'GeometryPlacement',
      fields: { first: 'u32', end: 'u32' },
      count: input('geometry.virtual.instanceCount'),
      lifetime: lifetime.persistent(),
    }),
    buffer(history, {
      description: 'Last frame and identity of a projected refinement request.',
      struct: 'GeometryRefinement',
      fields: { expanded: 'u32', identity: 'u32' },
      count: input('geometry.virtual.nodeCount'),
      lifetime: lifetime.persistent(),
    }),
    buffer(active, {
      description: 'Scene slot state. 0 ordinary, 1 excluded from cut, 2 in cut.',
      struct: 'GeometryCut',
      fields: { state: 'u32' },
      count: input('scene.instances.capacity'),
      lifetime: lifetime.frame(),
    }),
    buffer(feedback, {
      description: 'Epoch, fallbacks, selected triangles, visited nodes, then maximum error per page.',
      struct: 'GeometryFeedback',
      fields: { value: 'u32' },
      count: input('geometry.virtual.feedbackWords'),
      lifetime: lifetime.frame(),
    }),
    pass.host('geometry.virtual.upload', {
      operation: 'scene.uploadHierarchy',
      writes: [write(nodes, { as: 'nodes' }), write(ranges, { as: 'ranges' })],
    }),
    pass.compute('geometry.virtual.traverse', {
      reads: [
        read(nodes, { as: 'nodes' }),
        read(ranges, { as: 'ranges' }),
        read('scene.instances', { as: 'instances' }),
      ],
      writes: [
        write(active, { as: 'cut', clear: 0 }),
        write(feedback, { as: 'feedback', clear: 0 }),
        write(history, { as: 'history', mode: 'modify' }),
      ],
      uniforms: {
        count: u32(input('geometry.virtual.instanceCount')),
        epoch: u32(input('geometry.virtual.epoch')),
        pixels: f32(input('geometry.virtual.pixels'), 'px'),
        planes: uniformArray('vec4f', 6, input('camera.frustum')),
      },
      workgroups: [input('geometry.virtual.workgroups'), 1, 1],
      program: {
        code: wgsl`
          const MISSING = 0xffffffffu;

          // Nearest point of the conservative sphere. Subtract cells before converting to f32.
          fn projected(i: u32, root: u32) -> f32 {
            let local = nodes[i].center;
            let offset = vec3f(dot(instances[root].rowX, local),
                               dot(instances[root].rowY, local),
                               dot(instances[root].rowZ, local));
            let cell = vec3f(instances[root].cell - view.cell) * 1024.0;
            let center = cell + (instances[root].position - view.origin) + offset;
            let scale = instances[root].scale;
            let radius = nodes[i].radius * scale;
            for (var p = 0u; p < 6u; p++) {
              if (dot(u.planes[p].xyz, center) + u.planes[p].w < -radius) { return 0.0; }
            }
            let distance = max(view.near, length(center) - radius);
            return (nodes[i].error * scale) / (distance * view.pixelAngle);
          }

          fn ready(first: u32, end: u32) -> bool {
            const needed = ${instanceFlag.alive | instanceFlag.resident}u;
            for (var child = first; child < end; child = nodes[child].escape) {
              let slot = nodes[child].slot;
              if (slot == MISSING || (instances[slot].flags & needed) != needed) { return false; }
            }
            return true;
          }

          @compute @workgroup_size(64)
          fn main(@builtin(global_invocation_id) id: vec3u) {
            if (id.x == 0u) { atomicStore(&feedback[0].value, u.epoch); }
            if (id.x >= u.count) { return; }
            let span = ranges[id.x];
            if (span.first == span.end) { return; }
            let root = nodes[span.first].slot;

            // Disable all resident descendants, including those the traversal will skip.
            // Sparse residency must not require walking the entire source to reset the cut.
            for (var row = span.first; row != MISSING; row = nodes[row].linked) {
              cut[nodes[row].slot].state = 1u;
            }

            var fallbacks = 0u;
            var triangles = 0u;
            var visited = 0u;
            var suppressed = 0u;
            var i = span.first;
            while (i < span.end) {
              visited++;
              let stop = nodes[i].escape;
              let child = i + 1u;
              var refine = false;
              if (child < stop && u.pixels >= 0.0) {
                // A forced reference cut (0 px) never seeds adaptive hysteresis.
                let identity = bitcast<u32>(instances[root].random) ^ nodes[i].hash ^ nodes[i].page;
                let expanded = view.historyValid != 0u && history[i].expanded == view.frame
                  && history[i].identity == identity;
                var score = 1.0;
                if (u.pixels > 0.0) { score = projected(i, root); }
                refine = score > u.pixels * select(1.0, 0.85, expanded);
                if (refine) {
                  // For positive finite f32 the unsigned bit order is the priority order.
                  atomicMax(&feedback[4u + nodes[i].page].value, bitcast<u32>(score));
                  if (u.pixels > 0.0) {
                    history[i].expanded = view.frame + 1u;
                    history[i].identity = identity;
                  }
                }
              }
              if (i >= suppressed) {
                if (refine && ready(child, stop)) {
                  i = child;
                  continue;
                }
                // Use one complete parent until every direct child can be drawn.
                // Its descendants may still request pages, but never contribute to this cut.
                cut[nodes[i].slot].state = 2u;
                triangles += nodes[i].triangles;
                if (refine) {
                  fallbacks++;
                  suppressed = stop;
                }
              }
              i = select(stop, child, refine);
            }
            atomicAdd(&feedback[1].value, fallbacks);
            atomicAdd(&feedback[2].value, triangles);
            atomicAdd(&feedback[3].value, visited);
          }
        `,
      },
    }),
    pass.readback('geometry.virtual.readFeedback', { from: feedback, to: feedback }),
    pass.host('geometry.virtual.reportFeedback', {
      operation: 'scene.geometryFeedback',
      reads: [read(feedback, { as: 'feedback' })],
      effect: true,
    }),
  ]
}
