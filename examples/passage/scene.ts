import { opaqueLimit } from '@everlight/rendering/features'
import gate from './gate.wgsl?raw'
import { centre, dress, figure } from './figure'
import { figureInputs } from './outfit'
import { sampleTraveller } from './traveller'
import sun from './sun.wgsl?raw'
import visibility from './visibility.wgsl?raw'
import receiver from './receiver.wgsl?raw'
import {
  render,
  feature,
  cycle,
  texture,
  lifetime,
  extent,
  pass,
  read,
  write,
  sampler,
  input,
  vec3f,
  f32,
  vec4f,
  uniformArray,
  update,
} from '@everlight/rendering'
import { lookAt, type RenderView, type RenderWorld } from '@everlight/rendering/host'
import { createRide } from './bike'
import { type Ground } from './terrain'
import { arrive, follow, trailSize, type Walker } from './walk'
import shutter from './shutter.wgsl?raw'
import { parked, chase, type Bike, type Journey } from './vehicle'
import bike from './bike.wgsl?raw'
import contact from './contact.wgsl?raw'
import { sample, aboard } from './sequence'
import relief from './relief.wgsl?raw'
import landscape from './landscape.wgsl?raw'
import common from './common.wgsl?raw'
import climate from './climate.wgsl?raw'
import sky from './sky.wgsl?raw'
import pattern from './pattern.wgsl?raw'

export const world: RenderWorld = {
  id: 'passage',
  revision: 1,
  meshes: [],
  textures: [],
  instances: [],
  surfaces: [],
  lights: [],
  environment: {},
}
// One module per showing. The pose and lens both sample the same time, including on seeks.
export function production() {
  const standing = arrive()
  let actor = standing
  let ground: Ground = () => standing.y
  let vehicle = createRide(ground)
  let travel = [0, 0, 0]
  let idle = parked(ground)
  let chassis = vehicle.bikePose(40)
  let pose = [0, -1, 0, 0]
  let power = 0
  function fit(time: number) {
    const mount = { ...chassis, seat: pose[0], side: pose[1], speed: pose[2], pitch: pose[3] }
    const sample = sampleTraveller(actor, mount, ground, time)
    return figureInputs(sample, { ...mount, walk: actor.gaitSpeed ?? actor.speed, time })
  }
  let fitted = fit(standing.time)
  const module = {
    id: 'passage',
    operations: { 'cast.dress': dress },
    inputs: {
      'cast.joints': () => fitted.joints,
      'cast.centre': () => fitted.centre,
      'cast.left': () => fitted.left,
      'cast.right': () => fitted.right,
      'cast.ride': () => pose,
      'cast.power': () => power,
      'cast.travel': () => travel,
      'cast.motion': () => [actor.phase, actor.speed, chassis.bank, actor.step],
      'cast.bike': () => [chassis.x, chassis.y, chassis.z, chassis.yaw],
      'cast.trail': () => actor.trail,
    },
  }
  function survey(height: Ground) {
    ground = height
    vehicle = createRide(ground)
    idle = parked(ground)
  }
  function lens(time: number, walker?: Walker & { bike?: Bike }) {
    actor = walker ?? standing
    if (aboard(time)) {
      pose = [1, -1, 30.2, 0]
      power = 1
      chassis = vehicle.bikePose(time)
      const next = vehicle.bikePose(time + 0.006)
      const prev = vehicle.bikePose(time - 0.006)
      travel = [next.x - prev.x, next.y - prev.y, next.z - prev.z]
    } else {
      const b = walker?.bike ?? idle
      chassis = b
      pose = [b.seat, b.side, Math.abs(b.speed), b.pitch]
      power = b.power
      const d = b.speed * 0.012
      travel = [Math.sin(b.yaw) * d, b.pitch * d, -Math.cos(b.yaw) * d]
    }
    fitted = fit(time)
    const { position, target, fov, up } = walker?.bike
      ? chase(walker as Journey, ground)
      : walker
        ? { ...follow(walker, ground), up: undefined }
        : sample(time, vehicle.ride)
    return { position, rotation: lookAt(position, target, up), near: 0.04, fov }
  }
  async function drawAt(
    view: RenderView,
    last: number,
    time: number,
    walker?: Walker & { bike?: Bike },
  ) {
    const cut =
      last < 0 ||
      time < last ||
      time - last > 0.3 ||
      (!walker && sample(last).index !== sample(time).index)
    const camera = lens(time, walker)
    await view.update({ camera })
    const tick = { time, delta: cut ? 0 : time - last, cut }
    view.render(tick)
    return { ...tick, camera }
  }
  return { module, survey, lens, drawAt }
}

const tiled = sampler({ filter: 'linear', address: 'repeat' })
const survey = feature(
  'basin',
  { category: 'terrain', description: 'Volcanic drainage in metres and a periodic noise atlas.' },
  cycle('survey', { update: update.once() }),
  texture('relief', {
    format: 'rgba16float',
    size: extent.fixed(2048, 2048),
    lifetime: lifetime.persistent(),
  }),
  pass.image('surveyLand', { cycle: 'survey', writes: [write('relief')], program: common + relief }),
  texture('pattern', {
    format: 'rgba8unorm',
    size: extent.fixed(1024, 1024),
    lifetime: lifetime.persistent(),
  }),
  pass.image('surveyWeather', {
    cycle: 'survey',
    writes: [write('pattern')],
    program: common + pattern,
  }),
)
const air = feature(
  'atmosphere',
  { category: 'sky', description: 'Half-resolution cloud layer, lit through the moving cloud field.' },
  texture('clouds', { format: 'rgba16float', size: extent.render(1, 2) }),
  pass.image('sky', {
    reads: [read('pattern')],
    samplers: { tiled },
    writes: [write('clouds')],
    program: common + climate + sky,
  }),
)
const film = feature(
  'journey',
  {
    category: 'scene',
    description: 'Trace the landscape, sea gate and traveller from the live camera.',
  },
  ...figure,
  texture('negative', { format: 'rgba8unorm', size: extent.output(), lifetime: lifetime.frame() }),
  texture('film', { format: 'rgba8unorm', size: extent.output(), lifetime: lifetime.frame() }),
  pass.image('expose', {
    evaluation: {
      version: 1,
      domain: 'view',
      consumer: 'camera',
      output: 'negative',
      depends: ['view', 'time'],
      samples: [
        {
          read: 'figure',
          footprint: { kind: 'grid', step: [1, 1], shift: [0, 0], halo: [0, 0], edge: 'clamp' },
        },
        {
          read: 'relief',
          footprint: { kind: 'projection', transform: 'camera', bounds: 'basin', halo: [1, 1] },
        },
        ...['silhouette', 'clouds', 'pattern'].map((read) => ({
          read,
          footprint: { kind: 'all' as const },
        })),
      ],
    },
    reads: [read('relief'), read('clouds'), read('pattern'), read('figure'), read('silhouette')],
    samplers: { smoothLand: sampler({ filter: 'linear' }), tiled },
    writes: [write('negative')],
    uniforms: {
      centre,
      leftSole: vec3f(input('cast.left')),
      rightSole: vec3f(input('cast.right')),
      ride: vec4f(input('cast.ride')),
      power: f32(input('cast.power')),
      motion: vec4f(input('cast.motion')),
      bikePose: vec4f(input('cast.bike')),
      trail: uniformArray('vec4f', trailSize, input('cast.trail')),
    },
    program:
      common + climate + gate + contact + sun + visibility + receiver + bike + opaqueLimit + landscape,
  }),
  pass.image('shutter', {
    reads: [read('negative')],
    writes: [write('film')],
    samplers: { lens: sampler({ filter: 'linear' }) },
    uniforms: { travel: vec3f(input('cast.travel')) },
    program: shutter,
  }),
  pass.present('screen', { from: 'film' }),
)
export const plan = render.define('passage', survey, air, film)
