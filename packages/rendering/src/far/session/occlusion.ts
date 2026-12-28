import { hiddenBy } from '../../features/geometry/pyramid'
import { module, read, slot, wgsl } from '../../ir/build'
import { feature, implementation } from '../../ir/compose'

export const farVisibility = slot('far.visible.test', {
  description: 'Reject only a fully hidden current-view footprint.',
  signature: 'fn far_visible_test(sphere: vec4f) -> bool',
  fallback: 'return true;',
})

/** Optional connection to the geometry occluder stage. Without a proof (including
 * non-compute devices), keep all candidates and let their actual depth tests decide. */
export function farOcclusion() {
  return feature(
    'visibility.far',
    { category: 'visibility', description: 'Current frame occlusion of far candidates.' },
    implementation(
      'pyramid',
      { needs: ['compute', 'indirect'] },
      module('visibility.far.proof', {
        description:
          'Full conservative box, using the same reversed-depth reduction as normal geometry.',
        fills: 'far.visible.test',
        uses: ['geometry.footprint'],
        reads: [read('geometry.pyramid', { as: 'far_depth' })],
        code: wgsl`
       ${hiddenBy('far_hidden', 'far_depth')}
       fn far_visible_test(sphere: vec4f) -> bool {
          let bounds = footprint_of(sphere.xyz,vec3f(sphere.w+0.001),view.viewProjection,textureDimensions(far_depth,0));
          return !far_hidden(bounds);
       }
     `,
      }),
    ),
    implementation('depth', {}),
  )
}
