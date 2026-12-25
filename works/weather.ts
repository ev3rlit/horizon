import { z } from 'zod'
import {
  add,
  after,
  at,
  bind,
  boost,
  chance,
  component,
  compose,
  defineFeature,
  derive,
  duration,
  entity,
  event,
  every,
  multiply,
  P,
  parallel,
  ref,
  rule,
  seconds,
  when,
  type Channel,
} from '../packages/engine/src/composition'
import { byKey, follow, openCatalogs, type Catalogs } from '../packages/engine/src/game-data'
import data from './data/catalog.json' with { type: 'json' }
import { front, cycle } from './forecast'

/** A front opens or closes the sky, then a weaker bank may follow.
 * The sky clears first. The light follows as the opening moves into view. */
export const passingFront = defineFeature(
  z.strictObject({ front, cycle }),
  ({ front: { id, arrival, duration: length, clouds, haze, bloom, exposure }, cycle }) => {
    const layers: [Channel, string, number][] = [['environment.clouds', 'cover', clouds]]
    if (haze !== null) layers.push(['environment.haze', 'veil', haze])
    if (bloom !== null) layers.push(['render.bloom', 'glow', bloom])
    if (exposure !== null) layers.push(['render.exposure', 'light', exposure])
    return compose(
      entity(
        id,
        component('strength', 0),
        component('opening', 0),
        component('sunlight', 0),
        rule('front', when(at(seconds(arrival)), boost('strength', 1, seconds(length), 'pulse'))),
        rule(
          'followUp',
          when(
            every(duration(seconds(arrival), seconds(length))),
            chance(P(cycle.probability), boost('strength', 0.52, cycle.followUp, 'pulse')),
          ),
        ),
        rule(
          'sunbreak',
          when(
            event('sunbreak', '구름 걷기'),
            parallel(
              boost('opening', 0.8, cycle.clearing, 'pulse'),
              after(cycle.lightDelay, boost('sunlight', 0.8, cycle.lightDuration, 'pulse')),
            ),
          ),
        ),
        layers.map(([channel, name, scale]) => {
          const sky = channel.startsWith('environment.')
          return derive(
            name,
            add(
              multiply(ref('strength'), scale),
              multiply(ref(sky ? 'opening' : 'sunlight'), (sky ? -1 : 1) * Math.abs(scale)),
            ),
          )
        }),
      ),
      layers.map(([channel, name]) => bind(channel, ref(id, name))),
    )
  },
)

export const weather = openCatalogs(data, 1)
export function weatherFor(work: string, catalogs: Catalogs = weather) {
  const scene = byKey('works', work)
  return passingFront.declaration.parse({
    front: catalogs.one(follow(scene, 'Front')),
    cycle: catalogs.one(follow(scene, 'Cycle')),
  })
}
