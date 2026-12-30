import { EngineFault, issue } from '../result.js'
import type { CpuPool } from './index.js'
import { rootOf } from './internal.js'

const life = Symbol('cpu lifetime')
/** Trusted worker ownership, independent of the number of workers assigned. */
export type Lifetime = Readonly<{ [life]: 'fresh' | 'reuse' }>
const single = Object.freeze({ [life]: 'fresh' } as const)
const reusable = Object.freeze({ [life]: 'reuse' } as const)

/** Terminate each worker when its lease ends. This is the default. */
export function fresh(): Lifetime {
  return single
}
/** Allow clean workers to return to this host for up to 30 seconds. Both endpoints must opt in. */
export function reuse(): Lifetime {
  return reusable
}
export function allowsReuse(value: Lifetime = single) {
  if (value === reusable) return true
  if (value === single) return false
  throw new EngineFault(issue('policy.lifetime'))
}

const platform = Symbol('cpu platform')
/** Platform-specific host binding. A borrowed pool remains owned by its creator. */
export type PlatformBinding = Readonly<{ [platform]: true }>
type Platform = Readonly<{
  kind: 'node' | 'web'
  logical(): number
  capacity: number
  pool?: CpuPool
  create(size: number): CpuPool
  reuse: boolean
}>
const bindings = new WeakMap<PlatformBinding, Platform>()
export function platformOf(value: unknown) {
  return bindings.get(value as PlatformBinding)
}
function bind(options: Platform): PlatformBinding {
  const binding = Object.freeze({ [platform]: true } as const)
  bindings.set(binding, Object.freeze(options))
  return binding
}

export function platformBindings(
  kind: Platform['kind'],
  available: () => number,
  capacity: number,
  entryOf: (entry: URL) => URL,
  createPool: (size: number, entry: URL) => CpuPool,
) {
  function logical() {
    try {
      const n = available()
      return Number.isSafeInteger(n) && n > 0 ? n : 0
    } catch {
      return 0
    }
  }
  return {
    workers(entry: URL, lifetime?: Lifetime) {
      const url = entryOf(entry)
      return bind({
        kind,
        logical,
        capacity,
        create: (size) => createPool(size, url),
        reuse: allowsReuse(lifetime),
      })
    },
    borrow(pool: CpuPool) {
      return bind({
        kind,
        logical,
        capacity: rootOf(pool).capacity,
        pool,
        create: () => pool,
        reuse: false,
      })
    },
  }
}
