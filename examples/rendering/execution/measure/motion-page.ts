import { onMeter } from './page'
import { deformationUsage } from '@everlight/rendering/host'
import { motionScene, type Path } from './motion-scene'
import { splitScene } from './motion-shadow'
import { timerControl } from './motion-timer'
import { gardenFrames, type GardenFrames } from './motion-garden'
let splits: ReturnType<typeof splitScene>
let scene: Awaited<ReturnType<typeof motionScene>>
Object.assign(globalThis, {
  gardenFrames: (input: GardenFrames) => onMeter((d) => gardenFrames(d, input, true)),
  timerControl: () =>
    onMeter((d) => {
      if (d.language !== 'glsl') throw Error('Expected WebGL 2')
      return timerControl(d)
    }),
  startSplits: (path: Path) =>
    onMeter(async (d) => {
      splits = splitScene(d, path)
      await splits.open()
    }),
  splitStep: (tick: number) => onMeter(() => splits.step(tick, true)),
  endSplits: () =>
    onMeter(async (d) => {
      splits.close()
      await d.idle()
      const usage = deformationUsage(d)
      if (Object.values(usage).some((n) => n !== 0)) throw Error('Unreleased split shadows')
      return usage
    }),
  startMotion: ([path, cut]: [Path, boolean]) =>
    onMeter(async (d) => {
      scene = await motionScene(d, path, cut)
      await scene.open()
    }),
  motionFrame: ([tick, id]: [number, number]) => onMeter(() => scene.step(tick, id, true)),
  endMotion: () =>
    onMeter(async (d) => {
      scene.close()
      await d.idle()
      if (Object.values(deformationUsage(d)).some((n) => n !== 0))
        throw Error('Unreleased deformation histories')
      return { ...d.statistics }
    }),
})
