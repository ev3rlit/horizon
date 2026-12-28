import { validationRows, acceptRows } from './changes'
import { attempt, type Result } from '../engine'
import { fault } from '../ir/fault'
import { cross, normalize } from './math'
import type {
  ViewCamera,
  Instance,
  Light,
  Mesh,
  ReflectionProbe,
  RenderWorld,
  Surface,
  TextureData,
} from './types'

type Path = (string | number)[]

const finite = (values: ArrayLike<number>) => {
  for (let i = 0; i < values.length; i++) if (!Number.isFinite(values[i])) return i
  return -1
}
function checkNumbers(values: ArrayLike<number> | undefined, path: Path) {
  const at = values ? finite(values) : -1
  if (at >= 0) throw fault('notFinite', [...path, at], 'The value must be a finite number.')
}
function checkRange(value: number | undefined, path: Path, minimum: number, maximum = Infinity) {
  if (value !== undefined && !(value >= minimum && value <= maximum))
    throw fault('outOfRange', path, `The value must be from ${minimum} to ${maximum}.`, {
      value: String(value),
      minimum,
      maximum: String(maximum),
    })
}
function unique<T extends { id: string }>(items: readonly T[], path: string) {
  const ids = new Map<string, T>()
  items.forEach((item, i) => {
    if (!item.id) throw fault('missingId', [path, i, 'id'], 'The id must not be empty.')
    if (ids.has(item.id))
      throw fault('duplicateId', [path, i, 'id'], 'Two entries have the same id.', { id: item.id })
    ids.set(item.id, item)
  })
  return ids
}

function checkMesh(mesh: Mesh, path: Path) {
  const count = mesh.positions.length / 3
  if (!Number.isInteger(count) || count === 0)
    throw fault('meshSize', [...path, 'positions'], 'Positions must be a non-empty list of xyz.', {
      length: mesh.positions.length,
    })
  const widths = { normals: 3, tangents: 4, uvs: 2, colors: 4 } as const
  for (const [name, width] of Object.entries(widths)) {
    const data = mesh[name as keyof typeof widths]
    if (data && data.length !== count * width)
      throw fault('meshSize', [...path, name], `Expected ${width} numbers for every vertex.`, {
        length: data.length,
        expected: count * width,
      })
    checkNumbers(data, [...path, name])
  }
  checkNumbers(mesh.positions, [...path, 'positions'])
  const lists: [Uint32Array, Path][] = [
    [mesh.indices, [...path, 'indices']],
    ...(mesh.levels ?? []).map((level, i): [Uint32Array, Path] => [
      level.indices,
      [...path, 'levels', i, 'indices'],
    ]),
  ]
  for (const [indices, at] of lists) {
    if (indices.length === 0 || indices.length % 3)
      throw fault('meshSize', at, 'Indices must form whole triangles.', { length: indices.length })
    for (let i = 0; i < indices.length; i++)
      if (indices[i] >= count)
        throw fault('indexRange', [...at, i], 'The index is beyond the last vertex.', {
          index: indices[i],
          vertices: count,
        })
  }
  mesh.levels?.forEach((level, i) => {
    checkRange(level.error, [...path, 'levels', i, 'error'], i ? mesh.levels![i - 1].error : 0)
  })
}
function checkTexture(texture: TextureData, path: Path) {
  const { width, height } = texture
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1)
    throw fault('textureSize', path, 'Width and height must be positive integers.', {
      width: String(width),
      height: String(height),
    })
  if (texture.pixels.length !== width * height * 4)
    throw fault('textureSize', [...path, 'pixels'], 'Pixels must hold four bytes per texel.', {
      length: texture.pixels.length,
      expected: width * height * 4,
    })
}
/** Free numbers of a surface that fit into the GPU scene. */
export const extraLimit = 8
function checkSurface(
  surface: Surface,
  textures: ReadonlyMap<string, TextureData>,
  path: Path,
  whole: boolean,
) {
  if (whole) {
    checkNumbers(surface.baseColor, [...path, 'baseColor'])
    checkNumbers(surface.emissive, [...path, 'emissive'])
    checkNumbers(surface.extra, [...path, 'extra'])
    checkRange(surface.metallic, [...path, 'metallic'], 0, 1)
    checkRange(surface.roughness, [...path, 'roughness'], 0, 1)
    checkRange(surface.occlusion, [...path, 'occlusion'], 0, 1)
    checkRange(surface.alphaCutoff, [...path, 'alphaCutoff'], 0, 1)
    checkRange(surface.normalScale, [...path, 'normalScale'], -Number.MAX_VALUE, Number.MAX_VALUE)
    if ((surface.extra?.length ?? 0) > extraLimit)
      throw fault('extraSize', [...path, 'extra'], `A surface has room for ${extraLimit} numbers.`, {
        length: surface.extra!.length,
      })
  }
  for (const [use, id] of Object.entries(surface.textures ?? {})) {
    if (id === undefined) continue
    const texture = textures.get(id)
    if (!texture)
      throw fault('unknownTexture', [...path, 'textures', use], 'No texture has this id.', { id })
    const encoding = use === 'baseColor' || use === 'emissive' ? 'color' : 'data'
    if (texture.encoding !== encoding)
      throw fault(
        'textureEncoding',
        [...path, 'textures', use],
        `This use needs a texture with the encoding "${encoding}".`,
        { id, encoding: texture.encoding },
      )
  }
}
function checkInstance(instance: Instance, path: Path) {
  checkNumbers(instance.position, [...path, 'position'])
  const { rotation, scale } = instance
  if (rotation) {
    checkNumbers(rotation, [...path, 'rotation'])
    const length = Math.hypot(...rotation)
    if (Math.abs(length - 1) > 1e-3)
      throw fault('rotationLength', [...path, 'rotation'], 'The quaternion must have length 1.', {
        length,
      })
  }
  if (scale !== undefined) {
    const values = typeof scale === 'number' ? [scale] : scale
    checkNumbers(values, [...path, 'scale'])
    if (values.some((v) => v === 0))
      throw fault('zeroScale', [...path, 'scale'], 'A scale of 0 leaves nothing to draw.')
  }
}
function checkLight(light: Light, path: Path) {
  checkNumbers(light.color, [...path, 'color'])
  if (light.kind !== 'point') {
    checkNumbers(light.direction, [...path, 'direction'])
    if (!(Math.hypot(...light.direction) > 0))
      throw fault('zeroDirection', [...path, 'direction'], 'The direction must not be zero.')
  }
  if (light.kind === 'directional') {
    checkRange(light.illuminance, [...path, 'illuminance'], 0, Number.MAX_VALUE)
    checkRange(light.angularRadius, [...path, 'angularRadius'], 0, Math.PI / 2)
    return
  }
  checkNumbers(light.position, [...path, 'position'])
  checkRange(light.candela, [...path, 'candela'], 0, Number.MAX_VALUE)
  checkRange(light.range, [...path, 'range'], Number.MIN_VALUE, Number.MAX_VALUE)
  if (light.kind === 'spot') {
    checkRange(light.outer, [...path, 'outer'], 0, Math.PI / 2)
    checkRange(light.inner, [...path, 'inner'], 0, light.outer)
  }
  if (light.kind === 'rectangle') {
    checkRange(light.width, [...path, 'width'], Number.MIN_VALUE, Number.MAX_VALUE)
    checkRange(light.height, [...path, 'height'], Number.MIN_VALUE, Number.MAX_VALUE)
    checkNumbers(light.right, [...path, 'right'])
    const sine = Math.hypot(...cross(normalize(light.direction), normalize(light.right)))
    if (!(sine > 1e-3))
      throw fault('zeroDirection', [...path, 'right'], 'The width must not run along the direction.')
  } else checkRange(light.radius, [...path, 'radius'], 0, Number.MAX_VALUE)
}

function checkProbe(probe: ReflectionProbe, path: Path) {
  const { position, minimum, maximum } = probe
  for (const name of ['position', 'minimum', 'maximum'] as const)
    checkNumbers(probe[name], [...path, name])
  checkRange(probe.fade, [...path, 'fade'], 0, Number.MAX_VALUE)
  if (position.some((v, i) => !(minimum[i] < v && v < maximum[i])))
    throw fault('probeBox', path, 'The probe must be inside of its box.', { id: probe.id })
}

// Entries of a world are immutable, so an entry that passed once need not be read again. A
// world with thousands of instances changes every frame, but only a few of its entries do.
const checked = new WeakSet<object>()
const once = <T extends object>(item: T, run: (item: T) => void) => {
  if (checked.has(item)) return
  run(item)
  checked.add(item)
}

/** Checks a world and throws an EngineFault at the first problem. Entries that passed before
 * are skipped, so replace a changed mesh or instance instead of editing it in place. */
export function validateWorld(world: RenderWorld): RenderWorld {
  if (!world.id) throw fault('missingId', ['id'], 'The world needs an id.')
  if (!Number.isSafeInteger(world.revision))
    throw fault('revision', ['revision'], 'The revision must be an integer.')
  const meshes = unique(world.meshes, 'meshes')
  const textures = unique(world.textures, 'textures')
  const surfaces = unique(world.surfaces, 'surfaces')
  const touched = validationRows(world)
  if (!touched) unique(world.instances, 'instances')
  unique(world.lights, 'lights')
  world.meshes.forEach((mesh, i) => once(mesh, () => checkMesh(mesh, ['meshes', i])))
  world.textures.forEach((texture, i) => once(texture, () => checkTexture(texture, ['textures', i])))
  world.surfaces.forEach((surface, i) => {
    checkSurface(surface, textures, ['surfaces', i], !checked.has(surface))
    checked.add(surface)
  })
  const validateInstance = (instance: Instance, i: number) => {
    once(instance, () => checkInstance(instance, ['instances', i]))
    if (!meshes.has(instance.mesh))
      throw fault('unknownMesh', ['instances', i, 'mesh'], 'No mesh has this id.', { id: instance.mesh })
    if (!surfaces.has(instance.surface))
      throw fault('unknownSurface', ['instances', i, 'surface'], 'No surface has this id.', {
        id: instance.surface,
      })
  }
  if (touched) for (const i of touched) validateInstance(world.instances[i], i)
  else world.instances.forEach(validateInstance)
  acceptRows(world)
  world.lights.forEach((light, i) => once(light, () => checkLight(light, ['lights', i])))
  unique(world.probes ?? [], 'probes')
  world.probes?.forEach((probe, i) => once(probe, () => checkProbe(probe, ['probes', i])))
  for (const [id, value] of Object.entries(world.environment))
    checkNumbers(typeof value === 'number' ? [value] : value, ['environment', id])
  return world
}
/** Checks a world and returns the first problem as a failed Result. */
export const validateWorldResult = (world: RenderWorld): Result<RenderWorld> =>
  attempt(() => validateWorld(world), 'validation', 'render.invalidWorld')

/** Checks a camera and throws an EngineFault at the first problem. */
export function validateCamera<T extends ViewCamera>(camera: T, path: Path = ['camera']): T {
  checkNumbers(camera.position, [...path, 'position'])
  checkNumbers(camera.rotation, [...path, 'rotation'])
  if (Math.abs(Math.hypot(...camera.rotation) - 1) > 1e-3)
    throw fault('rotationLength', [...path, 'rotation'], 'The quaternion must have length 1.')
  if (camera.projection === 'orthographic') {
    if (
      camera.fov !== undefined ||
      !(
        camera.height > 0 &&
        Number.isFinite(camera.height) &&
        camera.far > camera.near &&
        Number.isFinite(camera.far)
      )
    )
      throw fault(
        'projection',
        [...path, 'projection'],
        'Orthographic projection requires a positive height and finite far plane beyond near.',
      )
  } else if (camera.projection !== undefined && camera.projection !== 'perspective')
    throw fault('projection', [...path, 'projection'], 'Unknown projection.')
  else if (!(camera.fov > 0 && camera.fov < Math.PI))
    throw fault('outOfRange', [...path, 'fov'], 'The field of view must be between 0 and pi.')
  if (!(camera.near > 0 && Number.isFinite(camera.near)))
    throw fault('outOfRange', [...path, 'near'], 'The near plane must be in front of the camera.')
  for (const name of ['aperture', 'shutter', 'iso', 'focus'] as const) {
    const value = camera[name]
    if (value !== undefined && !(value > 0 && Number.isFinite(value)))
      throw fault('outOfRange', [...path, name], 'The value must be positive.', { value: String(value) })
  }
  return camera
}
