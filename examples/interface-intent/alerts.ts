import {
  component,
  emit,
  entity,
  err,
  event,
  increment,
  issue,
  ok,
  publisher,
  seconds,
  when,
} from '../../packages/engine/src/composition/index.js'
import { command, compileDomain, domain, flash, tone } from '../../packages/engine/src/domains/index.js'

const bell = compileDomain(
  domain(
    entity('Bell', component('count', 0), when(event('strike'), increment('count', 1), emit('danger'))),
    command('ring', 'strike', 'Bell'),
    tone('danger', { frequency: 440, gain: 0.1, duration: seconds(0.1) }),
    flash('danger', { color: '#ff6600', duration: seconds(0.2) }),
  ),
)

/** Simulate loss of the first acknowledgement and retry that publication after the next strike. */
export function createAlerts(publish: (event: { key: string; kind: string }) => void) {
  const calls: string[] = []
  const sink = publisher({ stream: 'Alerts', policy: { kind: 'idempotent', capacity: 4 } }, (item) => {
    if (item.kind !== 'output') return ok(null)
    calls.push(item.key)
    publish({ key: item.key, kind: item.data.name })
    return calls.length === 1 ? err(issue('alert.noAck')) : ok(null)
  })
  const { run, act } = bell.create({ publishers: [sink] })
  return {
    get calls(): readonly string[] {
      return Object.freeze([...calls])
    },
    alert() {
      const previous = sink.pending()[0]
      const result = act('ring')
      if (!result.ok) {
        if (result.error.cause?.cause?.code === 'alert.noAck') return
        throw new Error(result.error.code)
      }
      if (previous) {
        const retry = sink.retry(previous.key)
        if (!retry.ok) throw new Error(retry.error.code)
      }
    },
    close: () => run.dispose(),
  }
}
