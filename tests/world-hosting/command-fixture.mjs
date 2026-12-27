import * as engine from '../../dist/core/public.js'
import { cash, items, stock } from '../network-counter.ts'
import { compileShop, seed, take } from './fixture.mjs'

export function shop({ history = 64, ...options } = {}) {
  const { plan, declaration } = compileShop(engine, { history, ...options })
  return function open({ direct = false, roomId = 'store' } = {}) {
    const outputs = []
    const onOutput = ({ output }) => outputs.push([output.time, output.name, output.value])
    const { room, session } = direct
      ? { session: engine.runtime.run(declaration, { onOutput }) }
      : take(plan.open('shop', roomId, { seed, onOutput }))
    const live = engine.runtime.host(session)
    const [world] = live.list()
    const host = room?.commands
    const ada = host && take(host.join('left', 'Ada'))
    return {
      live,
      world,
      room,
      host,
      ada,
      outputs,
      state: () => [stock, cash, items].map((field) => live.read(world, field)),
      pending: () => live.inspect(world).pending,
      step: () => live.step(world),
      post: (name, value, target = 'Counter') =>
        live.post(world, name, value, live.entity(world, target)),
      close: () => (direct ? engine.runtime.close(session) : take(room.close())),
    }
  }
}

export function buy({ scope, epoch }, sequence = 1, value = 2) {
  return { kind: 'submit', version: 2, scope, epoch, sequence, id: 'buy', value }
}

export function lookup({ scope, epoch }, request) {
  return { kind: 'lookup', version: 2, scope, epoch, request }
}
