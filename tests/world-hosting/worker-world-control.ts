import { threadId } from 'node:worker_threads'
import {
  clock,
  component,
  emit,
  entity,
  event,
  increment,
  payload,
  ref,
  runtime,
  when,
  world,
} from '../../packages/engine/src/public.ts'
import { registerWorldDriver } from '../../packages/engine/src/worlds/index.ts'
import { openWorldRoom, type WorkerRoomFactory } from '../../packages/engine/src/hosting/workers.ts'
import { err, issue } from '../../packages/engine/src/result.ts'

const driver = { id: 'CounterDriver', version: 1 }
registerWorldDriver({
  ...driver,
  step({ input, tick }) {
    return { posts: [['count', Number(input)]], state: tick, records: [tick] }
  },
  project({ read, state }) {
    return { count: read(ref('Meter', 'n')), threadId, state }
  },
})
export const openWorkerRoom: WorkerRoomFactory = ({ roomId, type, recovery, mode }, { budget }) => {
  if (type !== 'counter' || recovery !== 'volatile' || mode !== 'create')
    return err(issue('hosting.unsupported'))
  const meter = world.define(
    'Counter',
    clock.manual(1),
    entity.define(
      'Meter',
      component('n', 0),
      when(event.received('count'), increment('n', payload()), emit('receipt', payload())),
      when(event.received('burst'), emit('a'), emit('b')),
    ),
  )
  return openWorldRoom(runtime.define(meter, world.instance(roomId, meter.id)), budget, { driver })
}
