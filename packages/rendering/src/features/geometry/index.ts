import type { ListPart } from '../common/culling'
import { input, lever, module, read, slot, wgsl } from '../../ir/build'
import { implementation } from '../../ir/compose'
import { defineFeature, parameter } from '../../ir/feature'
import { cullInstances, cullingModules, type InstanceList } from '../common/culling'
import { drawImpostorGbuffer, impostors, impostorWrites } from './impostors'
import { counterBuffer, counterWrite, countOnGpu, geometryViews } from './inspect'
import { drawDepth, drawEmission, drawGbuffer, placeModule } from './draw'
import { levelSelection } from './lod'
import { hierarchy } from './hierarchy'
import { virtualRaster } from './raster'
import { virtualResolve } from './resolve'
import { cameraFrustum, twoPhaseCulling } from './occlusion'

export { cullInstances, type CullingOptions, type InstanceList } from '../common/culling'
export { simplifyIndices, withLevels, type LevelOptions } from './simplify'

/** Draws the instances of the world into the depth and the G-buffer, and offers the finished list
 * of what the camera sees as `geometry.seen.draws` and the slot `geometry.instance`. */
export const geometry = defineFeature({
  id: 'geometry',
  category: 'geometry',
  description: 'Culls the instances of the world, chooses their levels of detail and draws them.',
  parameters: {
    virtual: parameter.boolean(
      false,
      'Select resident page hierarchies on compute devices and report page demand.',
    ),
    virtualRaster: parameter.boolean(
      false,
      'Compute visibility of eligible virtual triangles and resolve their opaque surfaces.',
    ),
    occlusion: parameter.boolean(
      true,
      'Leaves out what other things hide. Needs compute; devices without it draw more.',
    ),
    prepass: parameter.boolean(
      false,
      'Draws depth first, so that each pixel evaluates one material. Pays off with costly ones.',
    ),
    pixelError: parameter.number(1, 'Largest error of a level of detail on screen.', {
      minimum: 0,
      maximum: 64,
      unit: 'px',
    }),
    hysteresis: parameter.number(0.15, 'Share by which an error must be smaller to go coarser.', {
      minimum: 0,
      maximum: 0.9,
    }),
    transition: parameter.number(0.25, 'Time in which one level fades into another. 0 switches.', {
      minimum: 0,
      maximum: 5,
      unit: 's',
    }),
    minimumPixels: parameter.number(1, 'Instances with a smaller diameter on screen vanish.', {
      minimum: 0,
      maximum: 256,
      unit: 'px',
    }),
    maximumDistance: parameter.number(1e6, 'Instances further away vanish.', {
      minimum: 0,
      maximum: 1e9,
      unit: 'm',
    }),
    displacement: parameter.number(
      0.25,
      'Longest way that `material.offset` may move a vertex. Longer ones are cut. Culling keeps this much room around everything.',
      { minimum: 0, maximum: 100, unit: 'm' },
    ),
    impostorPixels: parameter.number(
      0,
      'Instances of meshes with `impostor` and a smaller diameter on screen are drawn as pictures with depth. 0 uses none and needs no memory for them.',
      { minimum: 0, maximum: 512, unit: 'px' },
    ),
    impostorPairs: parameter.integer(
      16,
      'Most pairs of a mesh and a surface that get pictures. Others keep their meshes.',
      { minimum: 1, maximum: 256 },
    ),
    impostorResolution: parameter.choice(
      64,
      [32, 64, 128],
      'Texels along each side of one of the 64 pictures of a pair.',
    ),
    counters: parameter.boolean(
      true,
      'Counts what culling does, for the metrics render.geometry.counters.*.',
    ),
  },
  build: (options) => {
    const { occlusion, prepass, displacement, counters } = options
    const hybrid = options.virtual && options.virtualRaster
    const pictures = options.impostorPixels > 0
    const fades = options.transition > 0
    const lod = levelSelection({ ...options, impostors: pictures ? options.impostorPairs : 0 })
    const frustum = cameraFrustum(displacement)
    const near = 'scene.depth'
    /** Draws everything once from a complete list. */
    const once = (list: InstanceList): ListPart[] =>
      prepass
        ? [
            ...drawDepth('geometry.depth', {
              list,
              fades,
              depth: { resource: near, stage: 'opaque', clear: 0 },
            }),
            shadeEqual(list),
          ]
        : [
            drawGbuffer('geometry.draw', {
              list,
              fades,
              cut: true,
              depth: { resource: near, stage: 'opaque', clear: 0 },
              description: 'All opaque instances.',
            }),
          ]
    const shadeEqual = (list: InstanceList) =>
      drawGbuffer('geometry.draw', {
        list,
        fades: false,
        cut: false,
        depth: { resource: near, stage: 'opaque', write: false, compare: 'equal' },
        description: 'Materials of what the depth passes found nearest.',
      })
    const twice = (software: boolean): ListPart[] => {
      const { early, late, seen, parts } = twoPhaseCulling(frustum, software)
      const first = { list: early, fades, depth: { resource: near, stage: 'occluder', clear: 0 } }
      const second = { list: late, fades, depth: { resource: near, stage: 'opaque' } }
      return [
        ...parts,
        ...(prepass
          ? [
              ...drawDepth('geometry.depthEarly', first),
              ...drawDepth('geometry.depthLate', second),
              shadeEqual(seen),
            ]
          : [
              drawGbuffer('geometry.drawEarly', {
                ...first,
                cut: true,
                description: 'What was visible by the depth of the previous frame.',
              }),
              drawGbuffer('geometry.drawLate', {
                ...second,
                cut: true,
                description: 'What only the depth of this frame shows to be visible.',
              }),
            ]),
      ]
    }
    const cameraList = (software: boolean) =>
      cullInstances({
        id: 'geometry.seen',
        virtualRaster: software,
        planes: input('camera.frustum'),
        margin: input('camera.pixelAngle'),
        pad: displacement + 0.001,
        levels: 'shown',
      })
    const list = cameraList(false)
    const atlas = pictures
      ? impostors({ pairs: options.impostorPairs, resolution: options.impostorResolution })
      : null
    // The host makes the impostors and the counters along with the list.
    const more = [...(pictures ? impostorWrites : []), ...(counters ? [counterWrite] : [])]
    const onHost = list.host.map((part) =>
      part.kind === 'pass' && part.type === 'host'
        ? { ...part, writes: [...(part.writes ?? []), ...more] }
        : part,
    )
    const compute = (software: boolean) => {
      const list = cameraList(software)
      return implementation(
        hybrid && !software ? 'hardware' : 'compute',
        hybrid
          ? { needs: ['compute', 'indirect'], route: software ? 'tiles' : 'hardware' }
          : { needs: ['compute'] },
        ...(options.virtual
          ? [
              ...hierarchy(),
              module('geometry.virtual.page', {
                description: 'Use the same virtual cut for probe and finest-level shadow casters.',
                fills: 'culling.page',
                reads: [read('geometry.virtual.active', { as: 'virtual_pages' })],
                code: wgsl`fn culling_page(i: u32) -> bool { return virtual_pages[i].state != 1u; }`,
              }),
            ]
          : []),
        ...(software ? virtualRaster() : []),
        ...lod.compute,
        ...(occlusion ? twice(software) : [...list.shared, ...list.compute, ...once(list)]),
        ...(software ? virtualResolve() : []),
        ...(atlas ? atlas.compute : []),
        ...(counters ? countOnGpu(occlusion, software) : []),
        ...geometryViews(list, { occlusion, impostors: pictures, software }),
      )
    }
    return [
      ...cullingModules,
      placeModule(displacement),
      ...lod.shared,
      ...(counters ? [counterBuffer] : []),
      ...(atlas ? [...atlas.shared, drawImpostorGbuffer(fades)] : []),
      slot('geometry.instance', {
        description: 'The instance that a draw of geometry.seen.draws is about.',
        signature: 'fn geometry_instance(record: u32, index: u32) -> u32',
        fallback: 'return scene_member(record, index);',
        uses: ['scene.batching'],
      }),
      module('geometry.seenInstance', {
        description: 'Reads the list of what the camera sees.',
        fills: 'geometry.instance',
        uses: [list.module],
        code: wgsl`
          fn geometry_instance(record: u32, index: u32) -> u32 {
            return ${list.instance}(record, index);
          }
        `,
      }),
      drawEmission(list),
      // Without any allowed error there is nothing to loosen in steps.
      ...(options.pixelError > 0
        ? [
            lever('geometry.pixelError', {
              description: 'Largest error of a level of detail on screen, px.',
              controls: { kind: 'uniform', pass: 'geometry.lod', name: 'pixel_error' },
              levels: [4, 2, 1].map((k) => options.pixelError * k),
            }),
          ]
        : []),
      compute(hybrid),
      ...(hybrid ? [compute(false)] : []),
      implementation(
        'host',
        hybrid ? { route: 'hardware' } : {},
        ...(options.virtual
          ? [
              module('geometry.virtual.page', {
                description: 'CPU resolution has already removed all inactive pages.',
                fills: 'culling.page',
                code: wgsl`fn culling_page(i: u32) -> bool { return true; }`,
              }),
            ]
          : []),
        ...lod.host,
        ...list.shared,
        ...onHost,
        ...once(list),
        ...geometryViews(list, { occlusion: false, impostors: pictures }),
      ),
    ]
  },
})
