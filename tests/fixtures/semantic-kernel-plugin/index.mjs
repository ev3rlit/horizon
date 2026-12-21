import { z } from 'zod'
import {
  component,
  defineFeature,
  derive,
  entity,
  event,
  override,
  payload,
  primitive,
  ref,
  set,
  when,
} from 'everlight-engine/composition'
import { plugin, provides, reads, writes } from 'everlight-engine/plugins'

export const calibrate = primitive({
  id: 'weather.calibrate',
  version: 2,
  parameters: ['reading'],
  options: z.strictObject({ gain: z.number().positive() }),
  bind:
    ({ gain }) =>
    (reading) =>
      reading * gain,
})

export const anemometer = defineFeature(
  z.strictObject({ id: z.string(), gain: z.number().positive(), replace: z.boolean().default(false) }),
  ({ id, gain, replace }) => {
    const meter = entity(
      id,
      component('raw', 0),
      derive('level', calibrate({ gain }, ref('raw'))),
      when(event('sample'), set('raw', payload())),
    )
    return replace ? override(meter) : meter
  },
  { sourcePath: (path) => (path[2] === 'components' && path[3] === 1 ? ['gain'] : ['id']) },
)

export const instruments = plugin(
  'workshop.weather',
  1,
  provides('anemometer', anemometer, reads('raw'), writes('raw', 'level')),
)
