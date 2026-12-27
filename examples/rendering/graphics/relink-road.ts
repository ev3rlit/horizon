/** Node entry compiled against one renderer revision by relink.ts. */
import { hash, tracePrograms } from './programs'
import { createRecordingDevice } from '@everlight/rendering/device'
import { inspectRender } from '@everlight/rendering/host'
import { heights, modes } from './route'
import { driving } from './scene'

const height = heights.find((v) => String(v) === process.argv[2])
const mode = modes.find((v) => v === process.argv[3])
if (!height || !mode) throw Error('Expected a road size and mode')

for (const compute of [true, false]) {
  const device = createRecordingDevice({ compute })
  const pipelines = tracePrograms(device)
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
