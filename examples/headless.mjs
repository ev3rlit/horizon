import { readFileSync } from 'node:fs'
import { compileExample } from './compile.mjs'
import { Runtime } from 'everlight-engine/core'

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
          plants: data.plants.length,
        })
      },
      dispose() {},
    }
  },
  resize() {},
  dispose() {},
}
const runtime = new Runtime(recorder, compileExample)
for (const file of [
  '00-rime',
  '01-boreal',
  '02-solace',
  '03-krossa',
  '04-stokksnes',
  '05-landmannalaugar',
  '06-namib',
  '07-jungfrau',
  '08-romsdalen',
  '09-matterhorn',
  '10-brimvik',
]) {
  await runtime.load(readFileSync(new URL('./studio/worlds/' + file + '.json', import.meta.url), 'utf8'))
  runtime.clock.seek(8)
  runtime.draw()
}
await runtime.dispose()
