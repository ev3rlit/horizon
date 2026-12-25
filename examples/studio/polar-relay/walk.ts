// A standing visitor on the surveyed steel deck. Body clearance is separate
// from foot placement and independent of whichever visual LOD is resident.
import { EngineFault } from '../../../packages/engine/src/result'
import { polarPassage, visitorRadius } from './clearance'
import type { Instance } from './scene'
import { deck } from './snow'
export { strideMetres } from './snow'
export const speed = 1.62
export const radius = visitorRadius
export function passage(items: readonly Instance[]) {
  const result = polarPassage(items, deck)
  if (!result.ok) throw new EngineFault(result.error)
  return result.value
}
const codes: Record<string, string> = {
  KeyW: 'w',
  KeyS: 's',
  KeyA: 'a',
  KeyD: 'd',
  KeyR: 'r',
  KeyF: 'f',
  ArrowUp: 'w',
  ArrowDown: 's',
  ArrowLeft: 'a',
  ArrowRight: 'd',
  Escape: 'escape',
}
const hangul: Record<string, string> = { ㅈ: 'w', ㅁ: 'a', ㄴ: 's', ㅇ: 'd', ㄱ: 'r', ㄹ: 'f' }
export function action(code: string, key: string) {
  return codes[code] ?? hangul[key] ?? key.toLowerCase()
}
