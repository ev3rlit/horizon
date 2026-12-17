import { microLevels, type RockSurface } from './micro-mesh'

self.onmessage = ({ data }: { data: { base: RockSurface; variant: number; amplitude: number } }) => {
  try {
    const levels = microLevels(data.base, data.variant, data.amplitude)
    const transfer = levels.flatMap((level) =>
      Object.values(level).map((values) => values.buffer as ArrayBuffer),
    )
    self.postMessage({ levels }, { transfer })
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) })
  }
}
