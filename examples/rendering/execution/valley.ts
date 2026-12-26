import { bindWorldOperation } from 'everlight-engine/worlds'
import { cadence } from 'everlight-engine/signals'
import { range } from 'everlight-engine/units'
import { defineFeature, frequency, library } from 'everlight-engine/composition'
import { z } from 'zod'
import {
  cycle,
  extent,
  feature,
  input,
  lifetime,
  pass,
  read,
  render,
  texture,
  update,
  vec3f,
  vec2f,
  write,
  type RenderPort,
  type RenderingSource,
} from '@everlight/rendering'
import type { Device } from '@everlight/rendering/device'
import { createRenderer, sceneHost, type RenderWorld } from '@everlight/rendering/host'
import { rasterFeature } from '@everlight/rendering/features'
import { linkRendering, openPresentation } from '@everlight/rendering/integration'
import { ground, groundFor, take, windPlan, type Battle, type Match } from './battle'

const source: RenderingSource = {
  kind: 'rendering.source',
  version: 1,
  id: 'valley',
  program: { version: 1, compose: [{ use: 'game.sky@1', options: { hz: 8 } }] },
  bindings: [
    { kind: 'input', source: 'wind', target: 'weather.wind', sample: 'hold' },
    { kind: 'input', source: 'drift', target: 'weather.drift', sample: 'hold' },
    { kind: 'raster', source: 'soil', target: 'humidity', sample: 'hold' },
  ],
}
const calls = library({
  'game.sky@1': defineFeature(z.strictObject({ hz: z.number().positive() }), ({ hz }) =>
    render.define(
      'weather',
      rasterFeature('humidity', { size: [2, 2], precision: 'full' }),
      feature(
        'sky',
        { category: 'sky', description: 'Sunlight over wet ground.' },
        cycle('sky.make', { update: update.frequency(hz), parts: 4 }),
        texture('sky.color', {
          format: 'rgba16float',
          size: extent.fixed(16, 16),
          lifetime: lifetime.persistent('world'),
        }),
        pass.image('sky.draw', {
          cycle: 'sky.make',
          writes: [write('sky.color', { as: 'color' })],
          uniforms: { wind: vec3f(input('weather.wind')), offset: vec2f(input('weather.drift')) },
          program:
            'fn kernel(id: vec3u) -> Out { return Out(vec4f(0.2 + u.wind.x * 0.01, 0.5, 0.9 + u.offset.x * 0.01, 1.0)); }',
        }),
        texture('display.color', {
          format: 'rgba8unorm',
          size: extent.output(),
          lifetime: lifetime.frame(),
        }),
        pass.image('display.draw', {
          reads: [read('sky.color', { as: 'sky' }), read('humidity', { as: 'soil' })],
          writes: [write('display.color', { as: 'color' })],
          program:
            'fn kernel(id: vec3u) -> Out { let wet = textureLoad(soil, vec2i(id.xy % vec2u(2)), 0).x; return Out(textureLoad(sky, vec2i(id.xy), 0) * (1.0 - wet * 0.5)); }',
        }),
        pass.present('display.present', { from: 'display.color' }),
      ),
    ),
  ),
})
const clock = cadence('sim', frequency(120))
function port(
  id: string,
  quantity: string,
  components: string[],
  unit: 'm' | 'm/s' | 'normalized',
): RenderPort {
  return {
    id,
    quantity,
    components,
    port: {
      direction: 'both',
      range: unit === 'normalized' ? range(0, 1) : range(unit, -100, 100),
      clock,
      space: 'valley',
    },
    ...(unit === 'normalized' && { domain: { space: ground, axes: ['x', 'z'] } }),
  }
}
const outputs = {
  wind: port('wind', 'velocity', ['east', 'up', 'north'], 'm/s'),
  drift: port('drift', 'distance', ['east', 'north'], 'm'),
  soil: port('soil', 'moisture', ['value'], 'normalized'),
}
const inputs = Object.fromEntries(
  source.bindings.map(({ target, source: key }) => [
    target,
    { ...outputs[key as keyof typeof outputs], id: target },
  ]),
)
const base: RenderWorld = {
  id: 'valley',
  revision: 0,
  meshes: [],
  textures: [],
  surfaces: [],
  instances: [],
  lights: [],
  environment: {},
}

// The sample and both measurement paths share the same ports, Operation and document.
export function weather(match: Match, device: Device) {
  const linked = take(linkRendering(source, calls, { inputs, outputs }, device.capabilities))
  const { scope } = match.read()
  const soil = groundFor(scope.id)
  const op = bindWorldOperation(
    scope,
    windPlan,
    (current: () => import('everlight-engine/worlds').WorldCommit<Battle>) => ({
      inputs: { wind: () => current().state.wind, drift: () => current().state.drift },
    }),
  )
  const binding = take(
    linked.open<Battle>({
      scope,
      clock: 'sim',
      provider: {
        read(commit) {
          const result = op.read(commit)
          if (!result.ok) return result
          return { ok: true, value: { ...result.value, soil } }
        },
        dispose: () => op.dispose(),
      },
    }),
  )
  take(binding.publish(match.read()))
  const failures: unknown[] = []
  const release = match.subscribe((c) => {
    const projection = binding.publish(c)
    if (!projection.ok) failures.push(projection.error)
  })
  return { linked, scope, binding, op, failures, release }
}

export async function valley(match: Match, device: Device, views: number) {
  const { linked, scope, binding, op, failures, release } = weather(match, device)
  const renderer = createRenderer({ device, modules: [sceneHost(), ...binding.modules] })
  const first = take(binding.pin())
  const list = await Promise.all(
    Array.from({ length: views }, (_, i) =>
      renderer.view({
        id: 'camera' + i,
        document: linked.document,
        world: first.apply(base),
        cycleBudget: 1,
        size: [16, 16],
        camera: { position: [0, 0, 0], rotation: [0, 0, 0, 1], near: 0.1, fov: 1 },
      }),
    ),
  )
  const display = take(
    openPresentation({ id: scope.id + 'Display', generation: scope.generation }, binding),
  )
  return {
    base,
    scope,
    binding,
    op,
    failures,
    list,
    display,
    close() {
      release()
      display.dispose()
      renderer.dispose()
      binding.dispose()
    },
  }
}
