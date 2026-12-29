// Only disposable inputs for 01. The existing project and its lock stay untouched.
import { readFileSync } from 'node:fs'
import { stringify } from 'yaml'
import { readModelProjectSync, type ProjectSource } from 'everlight-engine/authoring'
import { value } from '../../../../../tests/support/operation.ts'

const asset = new URL(
  '../../../../../examples/procedural-modeling/pickup/talus.model.json',
  import.meta.url,
)
export const original = value(readModelProjectSync({ packageText: readFileSync(asset, 'utf8') }))
const groups = (...ids: string[]) => original.root.groups.filter((g) => ids.includes(g.id))
const lower = ['deck', 'frame', 'axle', 'suspension', 'wheel']
const middle = [...lower, 'bonnet', 'side', 'frontDoor', 'rearDoor', 'cab', 'canopy']
export const chassis = groups(...lower)
export const cab = groups(...middle)
export const body = groups(...middle, 'quarter', 'inside', 'gate', 'bulkhead', 'tub')

const offset = (field: string, mm: number) => ({
  op: 'math.add',
  args: [{ get: ['dimensions', field] }, mm],
})
// One new prototype, with the two placements measured from opposite ends of the bed.
export const bars = {
  id: 'bedBars',
  title: '적재함 가로대',
  prototype: {
    solid: {
      role: 'alloy',
      output: 'bar',
      compose: [
        {
          use: 'shape.box@1',
          options: {
            id: 'blank',
            width: { op: 'math.divide', args: [offset('bodyWidth', -100), 1000] },
            height: 0.05,
            depth: 0.09,
          },
        },
        { use: 'part.place@1', options: { id: 'bar', input: 'blank', position: [0, 0, 0] } },
      ],
    },
  },
  sites: [
    { site: ['front'], unit: 'mm', position: [0, offset('rail', 25), offset('start', 460)] },
    { site: ['rear'], unit: 'mm', position: [0, offset('rail', 25), offset('end', -240)] },
  ],
}

export function sourceFor(groups: unknown[], length = 2080): ProjectSource {
  const { entry, files, root } = original
  const text = stringify({ ...root, groups, values: { ...root.values, bedLength: length } })
  return value(
    readModelProjectSync({
      entry,
      files: files.map((f) => (f.path === entry ? { path: entry, text } : f)),
    }),
  )
}
