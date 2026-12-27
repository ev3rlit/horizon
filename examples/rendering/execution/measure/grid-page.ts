import { deformationUsage } from '@everlight/rendering/host'
import { onMeter, measuredProbe } from './page'
import { gridScene, type GridScene } from './grid-scene'
import { timerControl } from './motion-timer'
import type { Config } from './grid-input'
let current: GridScene | undefined
Object.assign(globalThis, {
  openGrid: ([config, generation]: [Config, number]) =>
    measuredProbe(
      async (device, key) => {
        if (current) throw Error('one scene')
        current = gridScene(device, config, generation, key)
        try {
          return await current.open()
        } catch (e) {
          current.close()
          current = undefined
          throw e
        }
      },
      (sample) => current?.observe(sample),
    ),
  gridFrame: (tick: number) =>
    measuredProbe(
      async (device) => {
        const result = await current!.step(tick)
        return { ...result, resources: { ...device.statistics } }
      },
      (sample) => current?.observe(sample),
    ),
  closeGrid: () =>
    onMeter(async (device) => {
      current!.close()
      current = undefined
      await device.idle()
      const usage = deformationUsage(device)
      if (Object.values(usage).some((n) => n !== 0))
        throw Error('retained sample ' + JSON.stringify(usage))
      return { usage, resources: { ...device.statistics } }
    }),
  gridControl: () =>
    onMeter(async (device) => {
      if (current || device.language !== 'glsl') throw Error('terminal WebGL control only')
      return timerControl(device, 'tiles')
    }),
})
