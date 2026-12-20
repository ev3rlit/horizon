import { z } from 'zod'
import type { World } from '../../../../src/engine/world'
import { defaultLayers } from '../../../../src/engine/time'
import { limits, type Range } from '../../../../src/engine/limits'
import { EngineFault, issue } from '../../../../src/engine/result'

type Parameters =
  | `terrain.materialLayers.${keyof typeof defaultLayers}`
  | {
      [
        K in keyof Pick<World, 'architecture' | 'environment' | 'terrain' | 'render'>
      ]: `${K}.${keyof World[K] & string}`
    }['architecture' | 'environment' | 'terrain' | 'render']
const color = (name: string) => ({ name, unit: 'sRGB', type: 'color' as const })
const number = (name: string, unit: string, range: Range) => ({
  name,
  unit,
  type: 'number' as const,
  range,
})
export const parameters = {
  'architecture.alloy': color('합금'),
  'architecture.trim': color('테두리'),
  'architecture.signal': color('신호등'),
  'terrain.rock': color('암반'),
  'terrain.high': color('고지대'),
  'environment.zenith': color('하늘'),
  'environment.horizon': color('수평선'),
  'environment.sun': color('태양'),
  'terrain.snowLine': number('설선', 'm', limits.snowLine),
  'terrain.relief': number('기복', 'm', limits.length),
  'terrain.frequency': number('파장', 'm', limits.length),
  'terrain.valley': number('계곡 폭', 'm', limits.length),
  'environment.clouds': number('구름량', 'normalized', limits.clouds),
  'environment.haze': number('안개', 'factor', limits.haze),
  'environment.azimuth': number('태양 방위', '°', limits.azimuth),
  'environment.elevation': number('태양 고도', '°', limits.elevation),
  'terrain.wetness': number('습기', 'factor', limits.wetness),
  'terrain.weathering': number('풍화', 'factor', limits.weathering),
  'terrain.snowDrift': number('눈 쌓임', 'factor', limits.snowDrift),
  'terrain.materialLayers.rock': number('바위', 'factor', limits.layerStrength),
  'terrain.materialLayers.gravel': number('자갈', 'factor', limits.layerStrength),
  'terrain.materialLayers.sand': number('모래', 'factor', limits.layerStrength),
  'terrain.materialLayers.lichen': number('지의류', 'factor', limits.layerStrength),
  'terrain.materialLayers.detail': number('세부 질감', 'factor', limits.layerStrength),
  'terrain.materialLayers.height': number('자갈 높이', 'mm', limits.gravelHeight),
  'render.bloom': number('블룸', 'factor', limits.bloom),
  'render.exposure': number('노출', 'factor', limits.exposure),
} satisfies Partial<Record<Parameters, unknown>>
export type Parameter = keyof typeof parameters
export const parameterPaths = Object.keys(parameters) as [Parameter, ...Parameter[]]
export const parameterSchema = z.strictObject({
  kind: z.literal('parameter'),
  document: z.string(),
  revision: z.int().nonnegative(),
  path: z.enum(parameterPaths),
  value: z.union([z.number(), z.string()]),
  unit: z.string(),
})
const defaults: Partial<Record<Parameter, number>> = {
  'terrain.wetness': 0.5,
  'terrain.weathering': 0,
  'terrain.snowDrift': 0,
}
function target(world: World, path: Parameter, write = false) {
  const [section, name, layer] = path.split('.')
  if (layer) {
    if (write) world.terrain.materialLayers ??= {}
    return {
      parent: world.terrain.materialLayers ?? defaultLayers,
      name: layer,
      defaultValue: defaultLayers[layer as keyof typeof defaultLayers],
    }
  }
  return {
    parent: world[section as 'terrain' | 'environment' | 'render' | 'architecture'],
    name,
    defaultValue: defaults[path],
  }
}
export function getParameter(world: World, path: Parameter): number | string {
  const { parent, name, defaultValue } = target(world, path)
  return Object.getOwnPropertyDescriptor(parent, name)?.value ?? defaultValue
}
export const surfacePaths: Parameter[] = parameterPaths.filter(
  (path) => path in defaults || path.startsWith('terrain.materialLayers.'),
)
export function shaderPaths(world: World): Parameter[] {
  const { terrain, render } = world
  const selected = surfacePaths.filter((path) => {
    if (path.startsWith('terrain.materialLayers.'))
      return (
        render.passes?.layeredMaterials &&
        (path !== 'terrain.materialLayers.height' || render.passes.gravelRelief)
      )
    if (path === 'terrain.weathering')
      return terrain.profile === 'tundra' || terrain.profile === 'desert'
    return terrain.profile === 'tundra'
  })
  return [...selected, 'render.bloom', 'render.exposure']
}
export function applyParameter(world: World, edit: z.infer<typeof parameterSchema>) {
  const meta = parameters[edit.path]
  const fail = (code: string, message: string) => {
    throw new EngineFault(
      issue(code, { kind: 'rejection', phase: 'validation', path: edit.path.split('.'), message }),
    )
  }
  if (meta.unit !== edit.unit) fail('unit.mismatch', meta.unit + ' 단위가 필요합니다.')
  if (typeof edit.value !== (meta.type === 'number' ? 'number' : 'string'))
    fail('field.type', '잘못된 속성 형식입니다.')
  const { parent, name } = target(world, edit.path, true)
  Object.assign(parent, { [name]: edit.value })
}
