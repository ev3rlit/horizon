import { material, module, wgsl } from '../../ir/build'
import { hashText } from '../../shader/hash'
import type { Id, Material } from '../../ir/types'
import type { MaterialSet } from './contract'
import { recordSurface } from './operation'
import { print, steps, type Surface } from './node'

export type MaterialOptions = Readonly<{
  description?: string
  /** Shows both sides of a mesh. */
  doubleSided?: boolean
  /** Draws it forward after the opaque scene, blended by its alpha. */
  transparent?: boolean
}>

/** Makes a material from a surface. A world shows it through `Surface.program`, and it joins the
 * raster sets that its surface calls for. */
export function defineMaterial(id: Id, from: Surface, options: MaterialOptions = {}): Material {
  const { description, doubleSided, transparent } = options
  const { body, uses, uniforms } = print(from)
  const has = (role: string) => steps(from).some((item) => item.role === role)
  return material(id, {
    graph: recordSurface(from),
    sets: setsOf({ transparent, masked: has('cuts'), emissive: has('emits') }),
    ...(description && { description }),
    ...(doubleSided && { doubleSided }),
    modules: [
      module(`${id}.surface.${hashText(body).slice(0, 8)}`, {
        description: description ?? `The surface of ${id}.`,
        fills: 'material.surface',
        uses: [
          'surface.types',
          'field.values',
          'field.matter',
          ...uses.filter((item) => item !== 'field.values' && item !== 'field.matter'),
        ],
        ...(Object.keys(uniforms).length && { uniforms }),
        code: `fn material_surface(input: SurfaceInput) -> Surface {\n${body}\n}\n`,
      }),
    ],
  })
}

const setsOf = (
  is: Readonly<{ transparent?: boolean; masked?: boolean; emissive?: boolean }>,
): MaterialSet[] =>
  is.transparent
    ? ['transparent']
    : ['opaque', is.masked ? 'masked' : 'solid', ...(is.emissive ? (['emissive'] as const) : [])]

/** The metallic-roughness material of glTF, which takes all of its values from the surfaces of
 * the world. Declare one for each of masked and emissive surfaces, because most need neither. */
export function standardMaterial(
  id: Id = 'standard',
  options: MaterialOptions & Readonly<{ masked?: boolean; emissive?: boolean }> = {},
): Material {
  const { description = 'Metallic-roughness surface with textures.', doubleSided, ...is } = options
  return material(id, {
    sets: setsOf(is),
    description,
    ...(doubleSided && { doubleSided }),
    modules: [
      module(`${id}.surface`, {
        description,
        fills: 'material.surface',
        uses: ['surface.types', 'surface.standard', 'surface.normals'],
        code: wgsl`
          fn material_surface(input: SurfaceInput) -> Surface {
            var surface = surface_standard(input);
            surface.roughness = surface_antialias(surface.roughness, surface.normal);
            ${is.masked || is.transparent ? '' : 'surface.alpha = 1.0;'}
            return surface;
          }
        `,
      }),
    ],
  })
}
