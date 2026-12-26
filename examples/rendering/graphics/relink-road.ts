/** Node entry compiled against one renderer revision by relink.ts. */
import { createHash } from 'node:crypto'
import { createRecordingDevice } from '@everlight/rendering/device'
import { inspectRender } from '@everlight/rendering/host'
import { heights, modes } from './route'
import { driving } from './scene'

const hash = (text: string) => createHash('sha256').update(text).digest('hex')
const height = heights.find((v) => String(v) === process.argv[2])
const mode = modes.find((v) => v === process.argv[3])
if (!height || !mode) throw Error('Expected a road size and mode')

for (const compute of [true, false]) {
  const device = createRecordingDevice({ compute })
  const pipelines: [string, string][] = []
  const create = device.createPipeline.bind(device)
  device.createPipeline = async (desc) => {
    const { key: _key, ...program } = desc.program
    // Omit derived cache keys, debug line origins, blank lines and indentation.
    // Preserve every non-empty line, stage, binding, target and raster state.
    const value = JSON.stringify({ ...desc, program }, (_, v) =>
      v && typeof v.code === 'string' && Array.isArray(v.lines)
        ? v.code
            .split('\n')
            .map((line: string) => line.trim())
            .filter(Boolean)
        : v,
    )
    pipelines.push([program.label, hash(value)])
    return create(desc)
  }
  try {
    const road = await driving(device, height, mode, false)
    try {
      await road.prepare(0)
      road.draw(0)
      const {
        resources,
        passes,
        graph: { hash: _hash, ...graph },
      } = inspectRender(road.view)
      const plan = hash(
        JSON.stringify({
          graph,
          resources,
          passes: passes.map(({ cpu: _cpu, gpu: _gpu, ...pass }) => pass),
        }),
      )
      console.log(JSON.stringify({ pipelines, plan }))
    } finally {
      road.close()
    }
    if (device.live.length) throw Error('Live device objects after close')
  } finally {
    device.dispose()
  }
}
