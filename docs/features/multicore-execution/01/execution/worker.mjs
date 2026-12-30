import { serve } from '../pool.mjs'
import { open } from '../village.mjs'
import { sessions, raster } from './terrain.mjs'
import { check } from '../common.mjs'

let owners
serve((data) => {
  switch (data.op) {
    case 'fields@1': {
      const body = {}
      for (const name of data.names) body[name] = raster(data, name, data.offset)
      return { body, transfer: Object.values(body).map((field) => field.buffer) }
    }
    case 'open':
      check(!owners, 'duplicate open')
      owners = {
        terrain: data.terrain && sessions(data.terrain),
        village: data.village && open(data.village),
      }
      return { body: true }
    case 'terrain':
      return { body: owners.terrain.next(data.seq) }
    case 'village':
      return { body: owners.village.next({ from: 85 + data.seq }).tick }
    case 'inspect':
      return { body: owners.terrain?.inspect() ?? [] }
    case 'snapshot':
      return {
        body: {
          terrain: owners.terrain?.snapshot() ?? [],
          village: owners.village?.read() ?? [],
        },
      }
    case 'close':
      owners?.village?.close()
      owners?.terrain?.close()
      owners = undefined
      return { body: true }
    case 'ready':
      return { body: true }
    default:
      throw Error('unknown operation')
  }
})
