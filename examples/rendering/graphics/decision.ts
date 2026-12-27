import type { compare } from './compare'
import type { aggregate } from './trials'
import type { paired } from './pairs'

/** Per-device decision. Preserve a missing observation as null. A passing image
 * or a strong median in one order does not establish the other conditions. */
type Summary = Pick<ReturnType<typeof aggregate>, 'pass' | 'gpu95'>
type Comparison = Pick<ReturnType<typeof compare>, 'pass' | 'light' | 'stable' | 'reveal'> & {
  result: Pick<ReturnType<typeof compare>['result'], 'pass'>
}
type Controls = { first: ReturnType<typeof paired>; last: ReturnType<typeof paired> }

export function decide(
  base: Summary,
  current: Summary | null,
  screen: Comparison,
  orders: Controls | null,
) {
  const before = base.pass && base.gpu95?.median
  const after = current?.pass && current.gpu95?.median
  const valid = before && after && before > 0 && after > 0 && Number.isFinite(before + after)
  const reduction = valid ? 1 - after / before : null
  const enough = valid ? after <= 0.9 * before : null
  const image =
    screen.pass === true && screen.light && screen.stable && screen.reveal && screen.result.pass
  const paired = orders ? orders.first.pass && orders.last.pass : null
  return {
    reduction,
    enough,
    image,
    paired,
    pass: enough === true && image && paired === true,
  }
}
