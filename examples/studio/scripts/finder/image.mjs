// These functions also run offline, directly in the exported HTML.
// Ignore names, serial numbers, geographic coordinates and file metadata.
const columns = 24
const rows = 10
const cells = columns * rows
const linear = Float64Array.from({ length: 256 }, (_, i) => {
  const u = i / 255
  return u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4
})

// Look through the same 2.4:1 gate used by the Player. The extra extent
// can lie on either axis. Offset is a fraction of that remaining extent.
export function windowRect(width, height, offset = 0.5) {
  if (!(width >= columns && height >= rows && offset >= 0 && offset <= 1))
    throw new RangeError('사진 크기와 구도 위치를 확인하세요.')
  const scale = Math.min(width / columns, height / rows)
  const w = Math.round(columns * scale)
  const h = Math.round(rows * scale)
  return { x: Math.round((width - w) * offset), y: Math.round((height - h) * offset), w, h }
}

// Oklab D65, from Björn Ottosson's published linear sRGB transform.
// Integrate light inside each cell *before* comparing perceptual colours.
function cellLab(r, g, b) {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

export function signature({ data, width, height }, offset) {
  if (data.length !== width * height * 4) throw new RangeError('RGBA 자료의 크기가 다릅니다.')
  const { x, y, w, h } = windowRect(width, height, offset)
  const values = []
  for (let j = 0; j < rows; j++) {
    const y0 = y + Math.round((j * h) / rows)
    const y1 = y + Math.round(((j + 1) * h) / rows)
    for (let i = 0; i < columns; i++) {
      const x0 = x + Math.round((i * w) / columns)
      const x1 = x + Math.round(((i + 1) * w) / columns)
      let r = 0,
        g = 0,
        b = 0
      for (let v = y0; v < y1; v++) {
        let p = 4 * (v * width + x0)
        for (let u = x0; u < x1; u++, p += 4) {
          if (data[p + 3] !== 255) throw new Error('불투명한 사진을 선택하세요.')
          r += linear[data[p]]
          g += linear[data[p + 1]]
          b += linear[data[p + 2]]
        }
      }
      const inv = 1 / ((x1 - x0) * (y1 - y0))
      for (const channel of cellLab(r * inv, g * inv, b * inv))
        values.push(Math.round(10000 * channel) || 0)
    }
  }
  return values
}

export function descriptor(lab) {
  if (lab.length !== cells * 3) throw new RangeError('구도 자료의 크기가 다릅니다.')
  const light = Float64Array.from({ length: cells }, (_, p) => lab[3 * p] / 10000)
  const mean = light.reduce((s, x) => s + x, 0) / cells
  const variance = light.reduce((s, x) => s + (x - mean) ** 2, 0) / cells
  // Suppress sensor noise in almost-flat overcast skies.
  const contrast = Math.sqrt(variance + 0.045 ** 2)
  const layout = light.map((x) => (x - mean) / contrast)
  const coarse = new Float64Array(cells / 4)
  const slope = new Float64Array(2 * cells - columns - rows)
  let at = 0
  for (let i = 0; i < cells; i++) {
    const x = i % columns,
      y = Math.floor(i / columns)
    coarse[(y >> 1) * (columns / 2) + (x >> 1)] += layout[i] / 4
    if (x > 0) slope[at++] = layout[i] - layout[i - 1]
    if (y > 0) slope[at++] = layout[i] - layout[i - columns]
  }
  // Preserve broad colour families. L is downweighted because it already
  // contributes to spatial layout. The colour channels retain their sign.
  const colour = Float64Array.from(lab, (v, i) => v / (i % 3 === 0 ? 1800 : 450))
  return { layout, slope, coarse, colour }
}

function mse(a, b) {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2
  return sum / a.length
}

export function differences(query, view) {
  const shape = Math.sqrt(
    0.45 * mse(query.coarse, view.coarse) +
      0.35 * mse(query.layout, view.layout) +
      0.2 * mse(query.slope, view.slope),
  )
  return { shape, colour: Math.sqrt(mse(query.colour, view.colour)) }
}

// Show separated positions on a long path, and one sample per short
// walk, before filling any remaining places with neighbouring frames.
export function rank(query, views, blend = 0.4) {
  if (!(blend >= 0 && blend <= 1)) throw new RangeError('색 비중을 확인하세요.')
  return views
    .map((view, index) => {
      const { shape, colour } = differences(query, view.feature)
      return { index, shape, colour, distance: (1 - blend) * shape + blend * colour }
    })
    .sort((a, b) => a.distance - b.distance || a.index - b.index)
}

export function distinct(order, views, count) {
  const selected = [],
    extra = []
  for (const row of order) {
    const scene = views[row.index]
    const similar = selected.some((previous) => {
      const other = views[previous.index]
      if (scene.world !== other.world) return false
      if (scene.type === 'walk') return true
      return scene.type === 'flight' && Math.abs(scene.frame - other.frame) < 240
    })
    ;(similar ? extra : selected).push(row)
    if (selected.length === count) break
  }
  return [...selected, ...extra].slice(0, count)
}

// Keep the camera track, surface, time and light unchanged. Only the
// catalogue serial is saved. A personal photo never enters the JSON.
export function addView(source, scene, serial) {
  const world = structuredClone(source)
  if ((world.bookmarks?.length ?? 0) >= 64 || world.bookmarks?.some((mark) => mark.id === 'finder'))
    throw new Error('북마크를 추가할 수 없습니다.')
  if (serial != null && !/^[a-z]+-\d\d$/.test(serial)) throw new Error('사진 번호를 확인하세요.')
  const view = {
    id: 'finder',
    label: (serial ? serial.toUpperCase() : '내 사진') + ' · ' + scene.label,
    frame: scene.frame,
    ...scene.pose,
    ...(serial ? { reference: serial } : {}),
  }
  world.bookmarks = [view, ...(world.bookmarks ?? [])]
  return world
}
