import type { HostContext, HostModule } from '../../host/types'
import { fault } from '../../ir/fault'

type Drift = { time: number; offset: [number, number] }

/** Supplies `cloud.wind`, m/s, and `cloud.drift`, the way that the wind of the world has carried
 * clouds so far, m. A steady wind gives the same drift at a time however it was reached. */
export function cloudHost(): HostModule {
  const windOf = (context: HostContext): readonly [number, number] => {
    const wind = context.input('weather.wind')
    if (
      typeof wind === 'number' ||
      wind.length !== 3 ||
      ![wind[0], wind[1], wind[2]].every(Number.isFinite)
    )
      throw fault(
        'inputKind',
        ['inputs', 'weather.wind'],
        'Cloud wind needs three finite components in metres per second.',
      )
    const coverage = context.optionalInput('weather.cloudCoverage')
    if (coverage !== undefined && (typeof coverage !== 'number' || !(coverage >= 0 && coverage <= 1)))
      throw fault(
        'inputKind',
        ['inputs', 'weather.cloudCoverage'],
        'Cloud coverage needs a fraction from zero to one.',
      )
    return [wind[0], wind[2]]
  }
  return {
    id: 'cloud',
    inputs: {
      'cloud.wind': windOf,
      'cloud.drift': (context) => {
        // The simulation owns this integration when it publishes the displacement.
        const committed = context.optionalInput('weather.drift')
        if (committed !== undefined) {
          if (
            typeof committed === 'number' ||
            committed.length !== 2 ||
            !committed.every(Number.isFinite)
          )
            throw fault(
              'inputKind',
              ['inputs', 'weather.drift'],
              'Cloud drift needs an east and north displacement.',
            )
          return committed
        }
        const wind = windOf(context)
        const { time } = context
        const drift = context.state('world', (): Drift => ({
          time: 0,
          offset: [0, 0],
        }))
        // Several views may show the world, each at its own time.
        const passed = time - drift.time
        const offset: [number, number] = [
          drift.offset[0] + wind[0] * passed,
          drift.offset[1] + wind[1] * passed,
        ]
        // A slower view may sample an older instant but cannot rewind the world.
        context.afterSubmit(() => {
          if (time > drift.time) Object.assign(drift, { offset, time })
        })
        return offset
      },
    },
  }
}
