import { terrainAdapter } from 'rendering/features/field/execution.ts'
import { raster } from '../01/execution/terrain.mjs'
import { equal } from './common.mjs'

// Only enabled on the separate untimed correctness pass. Compare actual producer
// arrays in their owner, before the preparation adapter releases the buffers.
export function fieldsProbe() {
  let active = false,
    checked = 0
  const adapter = {
    ...terrainAdapter,
    validateResult(job, values) {
      const valid = terrainAdapter.validateResult(job, values)
      if (active && valid.ok && job.work !== 'combine') {
        const { id, n } = job.config
        const expected = raster({ id, n, seq: job.seq }, job.work)
        const a = new Uint32Array(expected.buffer, expected.byteOffset, expected.length)
        const b = new Uint32Array(values.value.buffer, values.value.byteOffset, values.value.length)
        equal(a.length, b.length, 'grid length')
        for (let i = 0; i < a.length; i++)
          if (a[i] !== b[i]) throw Error([id, n, job.seq, job.work, i, a[i], b[i]].join('/'))
        checked++
      }
      return valid
    },
  }
  return {
    adapter,
    verify: (on) => {
      active = on
    },
    take() {
      const n = checked
      checked = 0
      return n
    },
  }
}
