import { serve } from './pool.mjs'
import { open } from './village.mjs'
let group
serve((data) => {
  if (data.op === 'open') {
    if (group) throw Error('duplicate open')
    group = open(data)
    return { body: true }
  }
  if (data.op === 'close') {
    group.close()
    group = undefined
    return { body: true }
  }
  return { body: data.op === 'read' ? group.read() : group.next(data) }
})
