// An analytic 20% grade, with the production bed sampler, water grid and
// coverage shader. Keep the bed fixed as the water crosses whole grid rows.
import * as T from 'three/webgpu'
import { attribute, cameraPosition, float, normalize, positionWorld, vec3, vec4 } from 'three/tsl'
import { riverCoverage, riverOptics } from '../../../src/three/river-optics.ts'
import { renderTo } from '../../../src/three/render-state.ts'
import { waterGrid } from '../../../src/three/water-grid.ts'
import { noiseTile } from '../../../packages/engine/src/terrain.ts'

function ramp(reverse) {
  const positions = [],
    indices = []
  for (let j = 0; j <= 8; j++) {
    for (let i = 0; i <= 8; i++) {
      const x = i - 4
      positions.push(x, x * 0.2, j - 4)
      if (i === 8 || j === 8) continue
      const a = j * 9 + i
      if (reverse) indices.push(a, a + 9, a + 10, a, a + 10, a + 1)
      else indices.push(a, a + 9, a + 1, a + 1, a + 9, a + 10)
    }
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) }
}

export async function bankProbe(gpu, source) {
  const size = source.target.width
  const camera = new T.PerspectiveCamera(60, 1, 0.1, 100)
  camera.position.set(0, 4, 0)
  camera.up.set(0, 0, -1)
  camera.lookAt(0, 0, 0)
  const noise = new T.DataTexture(noiseTile(42), 512, 512)
  noise.wrapS = noise.wrapT = T.RepeatWrapping
  noise.magFilter = T.LinearFilter
  noise.minFilter = T.LinearMipmapLinearFilter
  noise.generateMipmaps = true
  noise.needsUpdate = true
  const mask = new T.RenderTarget(size, size, { type: T.FloatType, depthBuffer: false })
  const surface = new T.Scene(),
    ground = new T.Scene()
  const film = new T.MeshBasicNodeMaterial()
  film.depthTest = film.depthWrite = false
  const ray = normalize(positionWorld.sub(cameraPosition))
  const bed = positionWorld.y.sub(attribute('bedHeight', 'float')).max(0)
  const { depth } = riverOptics(source, ray, vec3(0, 1, 0), bed)
  const coverage = (thickness) => riverCoverage(noise, positionWorld.xz, depth, float(thickness), true)
  film.fragmentNode = vec4(coverage(0.098), coverage(0), depth, 1)
  const water = new T.Mesh(new T.BufferGeometry(), film)
  water.rotation.x = -Math.PI / 2
  surface.add(water)
  const land = new T.Mesh(new T.BufferGeometry(), new T.MeshBasicNodeMaterial())
  ground.add(land)
  const result = { tested: 0, dry: 0, deep: 0, dryLeaks: 0, wetGaps: 0, maxSeam: 0, rows: [] }
  const first = []
  try {
    gpu.setClearColor(0, 0)
    for (const reverse of [false, true]) {
      const grid = ramp(reverse)
      land.geometry.dispose()
      land.geometry = new T.BufferGeometry()
      land.geometry.setAttribute('position', new T.BufferAttribute(grid.positions, 3))
      land.geometry.setIndex(new T.BufferAttribute(grid.indices, 1))
      renderTo(gpu, source.target, () => gpu.render(ground, camera))
      for (let i = 0; i <= 16; i++) {
        const level = (i - 8) * 0.025
        water.position.y = level
        water.geometry.dispose()
        water.geometry = waterGrid(grid, level)
        renderTo(gpu, mask, () => gpu.render(surface, camera))
        const image = await gpu.readRenderTargetPixelsAsync(mask, 0, 0, size, size)
        const scale = (2 * (4 - level) * Math.tan(Math.PI / 6)) / size
        let area = 0,
          hard = 0,
          soft = 0
        const crosses = []
        for (let y = 0; y < size; y++) {
          let cross = -1,
            peak = 0,
            sharp = 0
          for (let x = 0; x < size; x++) {
            const p = (y * size + x) * 4
            const position = (x + 0.5 - size / 2) * scale
            const metres = level - 0.2 * position
            const amount = image[p]
            if (!Number.isFinite(amount) || amount < 0 || amount > 1) throw Error('invalid coverage')
            result.tested++
            if (metres < -0.0001) {
              result.dry++
              if (amount !== 0 || image[p + 1] !== 0) result.dryLeaks++
            }
            if (metres > 0.14) {
              result.deep++
              if (amount < 0.999 || image[p + 1] < 0.999) result.wetGaps++
            }
            if (reverse) result.maxSeam = Math.max(result.maxSeam, Math.abs(amount - first[i][p]))
            if (amount >= 0.5) cross = x
            area += amount
            if (x > 0) {
              peak = Math.max(peak, Math.abs(amount - image[p - 4]))
              sharp = Math.max(sharp, Math.abs(image[p + 1] - image[p - 3]))
            }
          }
          crosses.push(cross)
          soft += peak
          hard += sharp
        }
        if (!reverse) {
          first.push(image)
          result.rows.push({
            level,
            area,
            soft: soft / size,
            hard: hard / size,
            spread: Math.max(...crosses) - Math.min(...crosses),
          })
        }
      }
    }
    return result
  } finally {
    for (const object of [water, land]) {
      object.geometry.dispose()
      object.material.dispose()
    }
    mask.dispose()
    noise.dispose()
  }
}
