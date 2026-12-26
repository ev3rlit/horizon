import type { HostContext, HostModule } from '../../host/types'

type Drift = { time: number; offset: [number, number] }

/** Supplies `cloud.wind`, m/s, and `cloud.drift`, the way that the wind of the world has carried
 * clouds so far, m. A steady wind gives the same drift at a time however it was reached. */
export function cloudHost(): HostModule {
  const windOf = (context: HostContext): readonly [number, number] => {
    const wind = context.input('weather.wind') as readonly number[]
    return [wind[0], wind[2]]
  }
  return {
    id: 'cloud',
    inputs: {
      'cloud.wind': windOf,
      'cloud.drift': (context) => {
        const wind = windOf(context)
        const { time } = context
        const drift = context.state('world', (): Drift => ({
          time,
          offset: [wind[0] * time, wind[1] * time],
        }))
        // Several views may show the world, each at its own time.
        const passed = time - drift.time
        drift.offset = [drift.offset[0] + wind[0] * passed, drift.offset[1] + wind[1] * passed]
        drift.time = time
        return [...drift.offset]
      },
    },
  }
}
