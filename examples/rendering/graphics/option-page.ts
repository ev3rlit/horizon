// Deliberately exclude the later combined fixture. Its projected material
// was not present in the first slope measurement.
import { clock, device, hardware, expose } from './hardware'
import { timedSequence } from './recovery/elapsed'
import { survey } from './recovery/survey'
import { sky } from './recovery/sky'

let price: Awaited<ReturnType<typeof sky | typeof survey>>
const operations = {
  ...hardware,
  async openOption(scene: 'sky' | 'stones') {
    price = scene === 'sky' ? await sky(device) : await survey(device, 'stones')
  },
  async optionTime({ scene, seq }: { scene: 'sky' | 'stones'; seq: number }) {
    const { result, intervals } = await timedSequence(device, clock, scene === 'sky' ? 1 : 2, async () =>
      price.frame(seq),
    )
    const { captures, ...frame } = result
    if (Object.keys(captures).length) throw Error('Unexpected option image')
    if ('rgb' in frame) {
      const { rgb, ...values } = frame
      if (rgb) throw Error('Unexpected display read')
      return { ...values, intervals }
    }
    return { ...frame, intervals }
  },
  async closeOption() {
    price.close()
    await device.idle()
    return device.statistics
  },
}
export type OptionCalls = typeof operations
expose(operations)
