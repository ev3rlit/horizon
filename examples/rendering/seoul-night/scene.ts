import {
  render,
  pass,
  feature,
  read,
  write,
  cycle,
  update,
  texture,
  extent,
  lifetime,
  vec4f,
  input,
  sampler,
} from '@everlight/rendering'
import { createRenderer, type HostModule, type RenderWorld } from '@everlight/rendering/host'
import { createWebGPUDevice } from '@everlight/rendering/webgpu'
import { createWebGL2Device } from '@everlight/rendering/webgl2'
import { camera } from './district'
import { width, height, pixels } from './paint'
import { skyline, traffic, patch } from './street'
import { signField } from './sign'
import { bloom } from '@everlight/rendering/features'
import { dream, strengths, type Effects } from './dream'
import { gains, nightShift, type Grid } from './power'
import { energize, defaultLook, expose, film, highlights, looks, type Look } from './film'

export const world: RenderWorld = {
  id: 'Seoul',
  revision: 1,
  meshes: [],
  textures: [],
  surfaces: [],
  instances: [],
  lights: [],
  environment: {},
}
const glass = sampler({ filter: 'linear' })
const layer = (name: string, w: number, h: number) =>
  texture(name, {
    size: extent.fixed(w * 2, h * 2),
    format: 'rgba8unorm',
    lifetime: lifetime.external(),
  })
export const document = render.define(
  'seoulNight',
  feature(
    'district',
    {
      category: 'environment',
      description: 'One fixed view of the ridge, office district and boulevard.',
    },
    cycle('survey', { update: update.once() }),
    cycle('supply', { update: update.onChange('seoul.supply') }),
    layer('artwork', width, height),
    layer('feed', width, height),
    layer('facades', width, height),
    layer('flags', width, height),
    layer('optics', width, height),
    layer('flow', patch.w, patch.h),
    pass.host('bake', {
      cycle: 'survey',
      operation: 'seoul.seed',
      writes: [write('artwork'), write('feed'), write('flags'), write('optics')],
    }),
    pass.image('offices', {
      cycle: 'supply',
      reads: [read('artwork'), read('feed'), read('flags')],
      uniforms: { grid: vec4f(input('seoul.grid')) },
      writes: [write('facades')],
      program: energize,
    }),
    pass.host('commute', { operation: 'seoul.cars', writes: [write('flow')] }),
  ),
  feature(
    'lens',
    { category: 'post', description: 'Telephoto highlight spread, window circuits and time exposure.' },
    texture('shine', {
      size: extent.fixed(428, 241),
      format: 'rgba8unorm',
      lifetime: lifetime.external(),
    }),
    texture('negative', { size: extent.output(), format: 'rgba16float' }),
    texture('scene.resolved', {
      size: extent.output(),
      format: 'rgba16float',
      stages: ['resolve', 'motionBlur', 'bloom'],
    }),
    texture('image', { size: extent.output(), format: 'rgba8unorm' }),
    pass.image('glints', {
      cycle: 'supply',
      reads: [read('facades'), read('flags')],
      writes: [write('shine')],
      samplers: { glass },
      program: highlights,
    }),
    pass.image('develop', {
      reads: [read('facades'), read('flags'), read('flow'), read('shine'), read('optics')],
      uniforms: { clock: vec4f(input('seoul.clock')), effects: vec4f(input('seoul.effects')) },
      writes: [write('negative'), write('scene.resolved', { as: 'highlights', stage: 'resolve' })],
      samplers: { glass },
      program: expose,
    }),
  ),
  bloom({ intensity: 1, spread: 0.79, levels: 6, steady: false }),
  feature(
    'print',
    { category: 'post', description: 'Night stock, light diffusion and highlight roll-off.' },
    pass.image('printFilm', {
      reads: [read('negative'), read('scene.resolved', { as: 'diffusion', stage: 'bloom' })],
      uniforms: { stock: vec4f(input('seoul.stock')) },
      writes: [write('image')],
      program: film,
    }),
    pass.present('display', { from: 'image' }),
  ),
)

export async function night(canvas: HTMLCanvasElement, api: 'webgpu' | 'webgl2') {
  const sign = signField(),
    cars = traffic()
  let supply = nightShift,
    grid = gains(supply)
  let circuits: Grid | undefined
  let stock: Look = defaultLook
  let effects = strengths(dream)
  let clock = [0, 0, 0, 0]
  const module: HostModule = {
    id: 'seoul',
    operations: {
      'seoul.seed': (ctx) => {
        const city = skyline()
        circuits = city.circuits
        const area = { x: 0, y: 0, width: width * 2, height: height * 2 }
        ctx.writeTexture('feed', area, pixels(city.feed))
        ctx.writeTexture('artwork', area, pixels(city.light))
        ctx.writeTexture('flags', area, pixels(city.mask))
        ctx.writeTexture('optics', area, pixels(city.optics))
      },
      'seoul.cars': (ctx) =>
        ctx.writeTexture(
          'flow',
          { x: 0, y: 0, width: patch.w * 2, height: patch.h * 2 },
          cars(clock[0]),
        ),
    },
    inputs: {
      'seoul.supply': () => supply,
      'seoul.grid': () => grid,
      'seoul.effects': () => effects,
      'seoul.clock': () => clock,
      'seoul.stock': () => looks[stock].grade,
    },
  }
  const device =
    api === 'webgpu' ? await createWebGPUDevice({ canvas }) : await createWebGL2Device({ canvas })
  const renderer = createRenderer({
    device,
    execution: { resolution: 'native', mode: 'auto', trace: 'counters' },
    modules: [module],
  })
  function dispose() {
    renderer.dispose()
    device.dispose()
  }
  try {
    const view = await renderer.view({
      id: 'panorama',
      world,
      camera,
      document,
      size: [canvas.width, canvas.height],
    })
    return {
      dispose,
      draw(
        time: number,
        delta: number,
        lit: boolean,
        look: Look = defaultLook,
        settings: Effects = dream,
        state = nightShift,
      ) {
        if (supply !== state) {
          supply = state
          grid = gains(state)
        }
        stock = look
        effects = strengths(settings)
        const { source, spill } = sign(time, lit)
        clock = [time, source, spill, 0]
        view.render({ time, delta, cut: delta === 0 })
        return circuits!.observe(state)
      },
    }
  } catch (error) {
    dispose()
    throw error
  }
}
