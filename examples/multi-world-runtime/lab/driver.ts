import { ref } from 'everlight-engine/composition'
import { registerWorldDriver, type WorldDriver } from 'everlight-engine/worlds'
import { original, rows, schema } from './laboratory'
import { decide, initial, type Decision } from './settlement'

export const villageDriver = { id: 'settlement', version: 1 } as const
const fields = schema.map(({ entity, fields }) =>
  fields.map((name) => [name, ref(entity, name)] as const),
)
type Read = Parameters<WorldDriver['step']>[0]['read']
function recover(read: Read) {
  const village = initial()
  rows(village).forEach((row, index) => {
    for (const [name, field] of fields[index]) row[name] = read(field)
  })
  return village
}
type History = { owner: string; log: Decision[]; tick: number }
registerWorldDriver({
  ...villageDriver,
  step({ world, previous, input, tick, read }) {
    const before = recover(read)
    const next = structuredClone(before)
    const prior = previous as History | null
    const first = prior?.owner !== world.id
    if (first && world.id !== original.id)
      next.store.key = typeof input === 'number' ? input : Number(world.id.slice('Village'.length))
    const events: Decision[] = []
    decide(next, tick, events)
    const last = rows(before)
    const posts: [string, Record<string, number>][] = []
    rows(next).forEach((row, i) => {
      if (schema[i].fields.some((k) => last[i][k] !== row[k])) posts.push([schema[i].event, row])
    })
    const log = first ? [] : prior.log
    const state = { owner: world.id, tick, log: log.length < 512 ? [...log, ...events] : log }
    return { posts, state, records: events.map((decision) => ({ id: world.id, decision })) }
  },
  project({ world, read, state, name }) {
    if (name !== 'maps' && name !== 'detail') throw Error('Unknown laboratory projection')
    const history = state as History | null
    return {
      id: world.id,
      generation: world.generation,
      state: recover(read),
      tick: history?.tick ?? 0,
      log: name === 'detail' && history?.owner === world.id ? history.log : [],
    }
  },
})
