import { serve } from './pool.mjs'
import { check } from './common.mjs'
import { solve } from './meter.mjs'
let spec
serve((msg, slot) => {
  if (msg.install) {
    spec = msg
    return { body: slot }
  }
  const { mode, n, ops, start, len, total, input, output, flag, token } = spec
  check(msg.token === token && msg.tick > 0, 'generation')
  const src = mode === 'shared' ? input : msg.src
  const dest = mode === 'shared' ? output : msg.echo ? src : new Float64Array(total)
  check(src.length === len, 'input length')
  if (flag) check(Atomics.load(flag, 0) === msg.tick, 'stale input')
  if (msg.echo) {
    if (len) check(src[0] === start + 1 && src[len - 1] === start + len, 'probe value')
    if (dest !== src) dest.set(src)
  } else solve(src, dest, ops, start, ops ? len : n)
  if (flag) Atomics.store(flag, 1, msg.tick)
  const body = { slot, token, start, len, tick: msg.tick }
  if (mode !== 'shared') body.dest = dest
  if (mode === 'transfer') {
    body.src = src
    return { body, transfer: msg.echo ? [src.buffer] : [src.buffer, dest.buffer] }
  }
  return { body }
})
