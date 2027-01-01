import * as field from 'everlight-engine/field'
import * as observation from 'everlight-engine/observation'
import * as representation from '@everlight/rendering/representation'

export const edge = 32,
  n = edge ** 3
const start = [0, 0, 0],
  size = [edge, edge, edge]
const scope = { id: 'field', generation: 1 }
const spec = {
  scope,
  at: 0,
  revision: 0,
  originRevision: 0,
  side: 8,
  cellM: 1,
  origin: start,
  counts: [8, 8, 8],
  unit: 'kg/m^3',
  missing: 'unknown',
}
const window = { start, size, band: 'visible', coefficient: 0.8 }
export const rates = [0, 1, 5, 10, 25, 50, 100]
export const cases = [
  { kind: 'initial' },
  ...['cluster', 'scatter'].flatMap((kind) => rates.map((percent) => ({ kind, percent }))),
  ...[6, 7, 8, 9, 14, 15, 16].map((x) => ({ kind: 'edge', x })),
  { kind: 'repeat' },
  { kind: 'evicted' },
  { kind: 'fork' },
]
function take(result) {
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
export function fixture() {
  const values = Float64Array.from(
    { length: n },
    (_, i) => (1 + ((i * 17 + Math.floor(i / edge) * 3) % 31)) / 1024,
  )
  const bind = representation.prepareMedium('dust', 'visible')
  let grid,
    tick = 0,
    last
  function change(test) {
    let input = { start, size, values },
      changed = 0
    if (test.kind === 'cluster' || test.kind === 'scatter') {
      changed = Math.round((n * test.percent) / 100)
      for (let i = 0; i < changed; i++) {
        const index = test.kind === 'cluster' ? i : (i * 20251 + 61 * tick) % n
        values[index] += 1 / 512
      }
    } else if (test.kind === 'edge') {
      const patch = new Float64Array(3 * 8 * 9)
      for (let z = 0, i = 0; z < 9; z++)
        for (let y = 0; y < 8; y++)
          for (let x = 0; x < 3; x++) {
            const index = test.x + x + edge * (6 + y + edge * (7 + z))
            values[index] += 1 / 256
            patch[i++] = values[index]
          }
      input = { start: [test.x, 6, 7], size: [3, 8, 9], values: patch }
      changed = patch.length
    } else if (test.kind === 'repeat') input = last
    else if (test.kind === 'initial' || test.kind === 'evicted' || test.kind === 'fork') {
      if (test.kind === 'evicted') bind.clear()
      grid = undefined
      changed = n
    }
    last = input
    return { input, changed }
  }
  function advance(input) {
    grid = grid
      ? take(
          grid.edit({
            scope,
            at: tick,
            baseRevision: grid.spec.revision,
            unit: spec.unit,
            pages: input,
          }),
        )
      : take(field.tiles({ ...spec, at: tick, revision: tick }, input))
    const grant = observation.authorize({
      id: 'camera',
      scope: scope.id,
      generation: 1,
      span: [tick, tick + 1],
      fields: ['dust'],
    })
    const read = take(
      observation.pin(
        {
          source: 'live',
          scope: scope.id,
          generation: 1,
          revision: tick,
          at: tick,
          committedThrough: tick,
          values: { dust: grid },
        },
        grant,
      ),
    )
    tick++
    const medium = bind(read, window)
    return {
      grid,
      medium,
      read,
      release() {
        medium.release()
        read.release()
        grant.revoke()
      },
    }
  }
  // Independent X-fast oracle, using no engine representation or tile access.
  function image(width, height) {
    const sums = new Float64Array(edge ** 2)
    for (let i = 0; i < values.length; i++)
      sums[Math.floor(i / edge)] += Math.fround(values[i] * window.coefficient)
    const result = new Float64Array(width * height)
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const j = Math.floor(((height - y - 0.5) * edge) / height),
          k = Math.floor(((x + 0.5) * edge) / width)
        result[y * width + x] = Math.exp(-sums[j + k * edge])
      }
    return result
  }
  return { values, change, advance, image }
}
