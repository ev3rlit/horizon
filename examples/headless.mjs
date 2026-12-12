import { readFileSync } from 'node:fs'
import { Runtime, compile } from 'astra-engine/core'

// A renderer can consume world data without a GPU, DOM or Electron.
const recorder = {
  prepare(world, data) {
    const triangles = data.terrain.indices.length / 3
    return {
      draw({ t, pose, sun }) {
        console.log({
          name: world.name,
          t,
          eye: pose.eye,
          sun,
          triangles,
          sections: data.sections.length,
          rocks: data.rocks.length,
        })
      },
      dispose() {},
    }
  },
  resize() {},
  dispose() {},
}
const runtime = new Runtime(recorder, async (world) => compile(world))
for (const file of ['00-rime', '01-boreal', '02-solace']) {
  await runtime.load(readFileSync(new URL('../worlds/' + file + '.json', import.meta.url), 'utf8'))
  runtime.clock.seek(8)
  runtime.draw()
}
await runtime.dispose()
