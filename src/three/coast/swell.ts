import * as T from 'three/webgpu'
import { float, texture, vec2, vec4 } from 'three/tsl'
import { oceanSpectrum } from '../../../packages/engine/src/sea-spectrum'
import type { V2 } from './light'

function cascade(seed: number, span: number, wind: number, slope: number, n: number) {
  const spec = oceanSpectrum(seed, span, wind, slope, n)
  const tex = new T.DataTexture(spec.pixels, n, n)
  tex.name = 'Directional waves ' + span + 'm'
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.generateMipmaps = true
  tex.magFilter = T.LinearFilter
  tex.minFilter = T.LinearMipmapLinearFilter
  tex.anisotropy = 4
  const scale = vec4(0.66, 0.66, spec.range, 1).mul(255 / 127)
  return {
    sample(q: V2, vertex = false) {
      const uv = q.div(span).add(0.5 / n)
      const read = texture(tex, uv)
      return (vertex ? read.level(float(0)) : read).sub(128 / 255).mul(scale)
    },
    update(t: number) {
      spec.evaluate(t)
      tex.needsUpdate = true
    },
    dispose() {
      tex.dispose()
    },
  }
}
export function waveField(seed: number) {
  const heave = cascade(seed, 103, 6.45, 0.142, 128)
  const chop = cascade(seed + 417, 11.7, 1.7, 0.129, 64)
  let last = NaN
  return {
    large(q: V2, vertex = false) {
      const a = heave.sample(q, vertex)
      // Incommensurate periods and rotated copy break tile repetition.
      const dir = vec2(q.x.mul(0.854).sub(q.y.mul(0.52)), q.x.mul(0.52).add(q.y.mul(0.854)))
      const b = heave.sample(dir.mul(0.746).add(39.6), vertex)
      const slope = vec2(b.x.mul(0.854).add(b.y.mul(0.52)), b.y.mul(0.854).sub(b.x.mul(0.52)))
      return a.mul(0.89).add(vec4(slope.mul(0.368), b.z.mul(0.493), b.w.mul(0.27)))
    },
    small(q: V2) {
      return chop.sample(q)
    },
    update(t: number) {
      if (last === t) return
      heave.update(t)
      chop.update(t)
      last = t
    },
    dispose() {
      heave.dispose()
      chop.dispose()
    },
  }
}
export type WaveField = ReturnType<typeof waveField>
