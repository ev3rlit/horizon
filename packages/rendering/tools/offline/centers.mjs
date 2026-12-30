import { recompose } from './recompose.mjs'
import { writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { freezeFrame, pathTrace } from '@everlight/rendering/offline'
import { nativeExecutor } from '@everlight/rendering/offline/node'
import { scanFrame } from '../../../../examples/rendering/spatial-scan/offline.ts'
import { roomFrame } from '../../../../examples/rendering/demos/reference/offline.ts'
import { digest } from './metrics.mjs'
const [dir, id, ...which] = process.argv.slice(2)
mkdirSync(dir, { recursive: true })
const engine = nativeExecutor({ workers: 8 })
for (const name of which) {
  const original =
    name === 'room'
      ? freezeFrame(roomFrame('red'), { time: 0, diffuse: true })
      : scanFrame(name === 'structure' ? 0 : 1, { detail: name === 'detail' })
  const frame = process.env.EVERLIGHT_REOPEN === '1' ? recompose(original) : original
  const view = engine.prepare(frame, pathTrace(1))
  const pixels = await view.center()
  const data = new Float64Array(pixels.depth.length * 2)
  for (let i = 0; i < pixels.depth.length; i++) {
    data[2 * i] = pixels.instance[i]
    data[2 * i + 1] = pixels.depth[i]
  }
  const path = join(dir, 'cpu.' + name + '.observe.' + id)
  writeFileSync(path + '.hit', data)
  const report = {
    api: 'cpu',
    name,
    frame,
    plan: view.report,
    buffers: { hit: { bytes: data.byteLength, sha256: digest(data) } },
  }
  writeFileSync(path + '.json', JSON.stringify(report, null, 2) + '\n')
  console.log(name, report.frame.sourceKey, report.plan.triangles)
  view.release()
}
engine.close()
