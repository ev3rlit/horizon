import { EngineFault, issue } from '../result.js'
export function finite(x: number) {
  if (!Number.isFinite(x)) throw new EngineFault(issue('time.range'))
  return x
}
export function duration(x: number) {
  if (!(x > 0)) throw new EngineFault(issue('time.period'))
  return finite(x)
}
