// CPU time only. One row is one step event or one 60 Hz update for four tyres.
import { DeformationField } from '#deformation'
import { performance } from 'node:perf_hooks'

const results = []
for (const samplesPerMeter of [64, 96, 128, 200]) {
  for (const brush of ['boot', 'tire']) {
    const field = new DeformationField({ cellSize: 1 / samplesPerMeter, material: 'mud' })
    const timings = []
    for (let j = 0; j < 250; j++) {
      const start = performance.now()
      if (brush === 'boot') {
        field.apply({
          brush,
          x: 0.103 * (j % 2 ? 1 : -1),
          z: j * 0.75,
          yaw: 0.3,
          width: 0.136,
          length: 0.306,
          normalForce: 790,
          duration: 0.22,
        })
      } else {
        for (let k = 0; k < 4; k++) {
          const x = k % 2 ? 1 : -1,
            z = (j * 12) / 60 - (k > 1 ? 2 : 0)
          field.apply({
            brush,
            x,
            z,
            from: { x, z: z - 12 / 60 },
            width: 0.21,
            length: 0.24,
            normalForce: 2600,
            duration: 1 / 60,
          })
        }
      }
      field.advance(1 / 60)
      if (j >= 50) timings.push(performance.now() - start)
    }
    timings.sort((a, b) => a - b)
    results.push({
      samplesPerMeter,
      brush,
      medianMs: +timings[100].toFixed(4),
      p95Ms: +timings[190].toFixed(4),
      tiles: field.stats.tiles,
    })
  }
}
console.table(results)
