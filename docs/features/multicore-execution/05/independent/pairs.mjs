import { setup as execution } from '../../04/execution.mjs'
import { setup as world } from '../../04/world.mjs'
import { setup as meter } from '../../04/meter.mjs'
import { resolution } from '../../04/common.mjs'

export async function run({ cfg, orders }) {
  const resolutionUs = resolution()
  const sample = await { execution, world, meter }[cfg.family](cfg)
  const pairs = []
  for (const order of orders) {
    const pair = await sample(order)
    if (pairs.length) delete pair.audit
    pairs.push(pair)
  }
  return { resolutionUs, pairs }
}
