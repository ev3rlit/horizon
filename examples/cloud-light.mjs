// Scout a break in the cloud cover without loading a renderer. This is
// the *cloud factor* in weather.ts, not exposure, terrain shadow or radiance.
import { readFile } from 'node:fs/promises'
import {
  defaultCloudBase,
  evaluate,
  fps,
  mix,
  parseWorld,
  rad,
  smooth,
  surfaceAt,
} from 'astra-engine/core'
import { compileExample } from './compile.mjs'

export function lightMeter(tile) {
  // Repeat-wrapped texel centres. The second octave uses mip level 0.9.
  const texel = (i, j) => tile[4 * ((i & 511) + 512 * (j & 511))] / 255
  const mip = (i, j) =>
    (texel(i * 2, j * 2) +
      texel(i * 2 + 1, j * 2) +
      texel(i * 2, j * 2 + 1) +
      texel(i * 2 + 1, j * 2 + 1)) *
    0.25
  function bilinear(x, y, n, sample) {
    const a = x * n - 0.5,
      b = y * n - 0.5
    const u = Math.floor(a),
      v = Math.floor(b)
    const row = (j) => mix(sample(u, j), sample(u + 1, j), a - u)
    return mix(row(v), row(v + 1), b - v)
  }
  return ([x, height, z], { sun, drift, cloudBase = defaultCloudBase, environment: { clouds } }) => {
    const y = height - (cloudBase - defaultCloudBase)
    const t = (1350 - y) / Math.max(sun[1], 0.12)
    const u = (x + t * sun[0] + drift) * 0.000093
    const v = (z + t * sun[2] + drift * 0.3) * 0.000093
    const high = mix(
      bilinear(3.43 * u, 3.43 * v, 512, texel),
      bilinear(3.43 * u, 3.43 * v, 256, mip),
      0.9,
    )
    const signal = bilinear(u, v, 512, texel) * 0.76 + high * 0.24
    const threshold = 0.92 - clouds * 0.51
    const covered = smooth(threshold - 0.07, threshold + 0.105, (signal - 0.49) * 1.39 + 0.49)
    return 1 - 0.88 * covered * smooth(0, 0.12, clouds) * (1 - smooth(900, 2050, y))
  }
}

// Ground samples lie on the rendered mesh. Horizontal distance is in m.
// Samples outside the terrain are excluded. No line-of-sight test here.
export function transect(world, terrain, pose) {
  const [x, , z] = pose.eye
  const angle = Math.atan2(pose.target[0] - x, z - pose.target[2])
  const distances = [
    [5, 15, 30],
    [130, 360, 720],
    [1400, 2500, 4100],
  ]
  return distances.map((band) => {
    const points = []
    for (const r of band)
      for (const offset of [-12, 0, 12]) {
        const u = x + r * Math.sin(angle + rad(offset)),
          v = z - r * Math.cos(angle + rad(offset))
        if (Math.max(Math.abs(u), Math.abs(v)) > 16000) continue
        points.push([u, Math.max(surfaceAt(terrain, u, v), world.water?.level ?? -Infinity), v])
      }
    if (!points.length) throw new RangeError('월드 안쪽으로 시선을 돌려 주세요.')
    return points
  })
}

export function suggest(world, mark, points, meter) {
  function trial(azimuth, elevation) {
    const environment = { ...world.environment, azimuth, elevation }
    const frame = evaluate({ ...world, environment }, mark.frame / fps, mark)
    const [near, middle, far] = points.map(
      (band) => band.reduce((sum, p) => sum + meter(p, frame), 0) / band.length,
    )
    return { azimuth, elevation, near, middle, far }
  }
  const { azimuth, elevation } = world.environment
  const current = trial(azimuth, elevation)
  const options = []
  for (let a = 0; a < 360; a += 2) for (let h = 14; h <= 39; h++) options.push(trial(a, h))
  // Prefer a brighter foreground and a darker background. No claim about which
  // composition is best. Use the full shader and inspect the candidate.
  const loss = ({ near, middle, far }) =>
    Math.abs(near - 0.78) + Math.abs(middle - 0.42) + Math.abs(far - 0.24)
  options.sort((a, b) => loss(a) - loss(b))
  const picks = []
  for (const o of options) {
    if (picks.length === 3 || loss(o) >= loss(current)) break
    if (
      picks.every((p) => {
        const difference = Math.abs(p.azimuth - o.azimuth)
        return Math.min(difference, 360 - difference) >= 45
      })
    )
      picks.push(o)
  }
  return [current, ...picks]
}

if (import.meta.main) {
  const [file = new URL('../worlds/03-krossa.json', import.meta.url), id] = process.argv.slice(2)
  const world = parseWorld(await readFile(file, 'utf8'))
  const mark = id
    ? world.bookmarks?.find((m) => m.id === id)
    : (world.bookmarks?.[0] ?? { frame: 0, ...world.camera[0] })
  if (!mark) throw new Error('북마크 ID를 확인하세요.')
  if (world.terrain.profile !== 'tundra' || world.render.passes?.volume === false)
    throw new Error('체적 구름을 사용하는 툰드라 월드가 필요합니다.')
  const { terrain, noise } = await compileExample(world)
  const points = transect(world, terrain, mark)
  const rows = suggest(world, mark, points, lightMeter(noise))
  console.log(world.name, '#' + mark.frame, '· 구름을 통과하는 직사광 추정치 · 지형 차폐 제외')
  console.table(
    rows.map((r, i) => ({
      설정: i ? '후보 ' + i : '현재',
      방위각: r.azimuth,
      고도: r.elevation,
      전경: r.near.toFixed(3),
      중경: r.middle.toFixed(3),
      원경: r.far.toFixed(3),
    })),
  )
}
