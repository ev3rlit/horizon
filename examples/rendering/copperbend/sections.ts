import type { HostContext } from '@everlight/rendering/host'
import type { Layer } from './selection'

// Reuse one index pattern for four consecutive, equal groups of plants or
// branches. The small root is copied only for changed records, at the final
// transfer boundary. Selection, page identity and counts stay in whole roots.
export function sections(layer: Layer) {
  return layer === 'blades' || layer === 'flowers' || layer === 'buds' || layer === 'twigs' ? 4 : 1
}

// The low bits select a consecutive piece of this root, never a page identity.
export function sectionVertex(layer: Layer, total: number) {
  const groups = sections(layer)
  if (groups === 1) return { input: '@builtin(vertex_index) id:u32', index: '' }
  if (total % groups) throw Error('Cannot divide ' + layer + ' into equal sections')
  return {
    input: '@builtin(vertex_index) localId:u32,@builtin(instance_index) groupId:u32',
    index: `let id=localId+(groupId%${groups}u)*${total / groups}u;`,
  }
}

function repeatRoots(data: ArrayBufferView, words: number, groups: number) {
  const src = new Uint32Array(data.buffer, data.byteOffset, data.byteLength / 4)
  const out = new Uint32Array(src.length * groups)
  for (let start = 0; start < src.length; start += words) {
    const root = src.subarray(start, start + words)
    for (let i = 0; i < groups; i++) out.set(root, start * groups + i * words)
  }
  return out
}

type Transfer = Pick<HostContext, 'generation' | 'afterSubmit' | 'writeBuffer'>
export function sectionWriter(ctx: Transfer, layer: Layer, words: number): Transfer {
  const groups = sections(layer)
  if (groups === 1) return ctx
  return {
    generation: (id) => ctx.generation(id),
    afterSubmit: (fn) => ctx.afterSubmit(fn),
    writeBuffer: (id, offset, data, later) =>
      ctx.writeBuffer(id, offset * groups, repeatRoots(data, words, groups), later),
  }
}
