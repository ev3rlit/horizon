import { material, module, wgsl } from '../../ir/build'
import type { Id, Material } from '../../ir/types'
import { hashText } from '../../shader/hash'
import { print, type Surface } from '../material/node'

/** Filter specular roughness using two projected ground samples. Evaluating the
 * layers three times costs more than screen derivatives but the normal spread
 * no longer depends on which nearby fragments survive a depth test. As in
 * terrainMaterial, UV coordinates are local metres on the height field. */
export function projectedTerrainMaterial(id: Id, surface: Surface): Material {
  const { body, uses, uniforms } = print(surface, 'matter')
  const code = wgsl`
    fn terrain_layers(input: SurfaceInput) -> Matter {
      ${body}
    }
    // Fit the neighbour to the tangent plane, then evaluate the same filtered
    // height and layers at its own position. Both steps come from terrain_pixel.
    fn terrain_next_normal(input: SurfaceInput, step_xz: vec2f) -> vec3f {
      let rise = -dot(input.normal.xz, step_xz) / max(input.normal.y, 1e-5);
      let p = input.position + vec3f(step_xz.x, rise, step_xz.y);
      let uv = input.uv + step_xz;
      let ground = terrain_pixel(uv, p);
      let n = ground.normal;
      let along = vec4f(normalize(vec3f(n.y, -n.x, 0.0)), -1.0);
      let other = SurfaceInput(p, n, along, uv, input.color, input.surface, input.instance,
        input.front, ground.dx.xz, ground.dy.xz, ground.width);
      return matter_normal(other, terrain_layers(other));
    }
    fn material_surface(input: SurfaceInput) -> Surface {
      let m = terrain_layers(input);
      var value = matter_finish(input, m);
      let x = terrain_next_normal(input, input.dx) - value.normal;
      let y = terrain_next_normal(input, input.dy) - value.normal;
      // Same width and limit as surface_antialias. Include the lost slope
      // variance exactly once, before taking the fourth root.
      let spread = min(0.5 * (dot(x, x) + dot(y, y)), 0.18);
      let alpha = m.roughness * m.roughness;
      value.roughness = sqrt(sqrt(saturate(alpha * alpha + m.slope.lost + spread)));
      return value;
    }
  `
  return material(id, {
    sets: ['terrain'],
    modules: [
      module(`${id}.projected.${hashText(code).slice(0, 8)}`, {
        description: 'Surface layers with the spread of normals on the projected ground.',
        fills: 'material.surface',
        uses: [...new Set(['terrain.slope', 'surface.types', 'field.values', 'field.matter', ...uses])],
        ...(Object.keys(uniforms).length && { uniforms }),
        code,
      }),
    ],
  })
}
