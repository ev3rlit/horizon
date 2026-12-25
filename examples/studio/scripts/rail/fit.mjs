// A smoothing fit in the *same* cardinal Hermite basis that Player uses.
// Elevation is a linear combination of at most four key heights. Building
// each unit response through cameraAt keeps endpoint conventions identical.
import { cameraAt, fps } from 'everlight-engine/core'

const zeros = (n) => new Float64Array(n)

// Minimise ||B y - h||² + (tau fps)^4 ||D² B y||². Every term only
// touches nearby keys. The small (at most 64 x 64) SPD system is factored
// once per timeline, then reused across parallel survey candidates.
export function altitudeFit(keys, frames, tau) {
  const n = keys.length
  const rows = Array.from({ length: frames + 1 }, () => [])
  const signal = keys.map(({ at }) => ({ at, eye: [0, 0, 0], target: [0, 0, 1], fov: 45 }))
  for (let j = 0; j < n; j++) {
    signal[j].eye[1] = 1
    const first = Math.max(0, Math.floor(keys[Math.max(0, j - 2)].at * fps))
    const last = Math.min(frames, Math.ceil(keys[Math.min(j + 2, n - 1)].at * fps))
    for (let i = first; i <= last; i++) {
      const scale = cameraAt(signal, i / fps).eye[1]
      if (scale) rows[i].push([j, scale])
    }
    signal[j].eye[1] = 0
  }
  const L = Array.from({ length: n }, () => zeros(n))
  function add(row, weight) {
    for (const [i, a] of row) for (const [j, b] of row) if (i >= j) L[i][j] += a * b * weight
  }
  const weight = (tau * fps) ** 4
  for (let i = 0; i <= frames; i++) {
    add(rows[i], 1)
    if (i && i < frames && weight) {
      const second = new Map()
      for (const [k, factor] of [
        [i - 1, 1],
        [i, -2],
        [i + 1, 1],
      ])
        for (const [j, c] of rows[k]) second.set(j, (second.get(j) ?? 0) + c * factor)
      add(second, weight)
    }
  }
  // Cholesky. Each key can be identified by the independent position
  // samples, even when no acceleration penalty is requested.
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      let a = L[i][j]
      for (let k = 0; k < j; k++) a -= L[i][k] * L[j][k]
      if (i === j && !(a > 0)) throw Error('카메라 키 간격과 프레임 수를 확인하세요.')
      L[i][j] = i === j ? Math.sqrt(a) : a / L[j][j]
    }
  return (heights) => {
    if (heights.length !== rows.length) throw Error('지표 표본 개수가 다릅니다.')
    // Centre around a local datum to keep high-altitude fits well conditioned.
    const h = heights[0],
      y = zeros(n)
    for (let i = 0; i <= frames; i++) for (const [j, c] of rows[i]) y[j] += (heights[i] - h) * c
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < i; j++) y[i] -= L[i][j] * y[j]
      y[i] /= L[i][i]
    }
    for (let i = n - 1; i >= 0; i--) {
      for (let j = i + 1; j < n; j++) y[i] -= L[j][i] * y[j]
      y[i] /= L[i][i]
    }
    return y.map((value) => value + h)
  }
}

// Walk along the source in XZ, leaving the staging clock independent of
// the authored speed. Stops have zero length. Camera cuts are not invented.
export function resample(track, frames, speed) {
  const count = Math.min(63, Math.ceil(frames / 6))
  const end = track.at(-1).at
  const rate = 4 * fps
  const keys = [{ at: 0, ...cameraAt(track, 0) }]
  let previous = keys[0].eye
  let travelled = 0
  for (let i = 1; i <= Math.ceil(end * rate); i++) {
    const t = Math.min(i / rate, end)
    const [x, , z] = cameraAt(track, t).eye
    const ds = Math.hypot(x - previous[0], z - previous[2])
    while (ds > 0 && keys.length <= count) {
      const at = (frames * keys.length) / (count * fps)
      const remaining = at * speed - travelled
      if (remaining > ds + 1e-9) break
      const begin = (i - 1) / rate
      const sourceTime = begin + Math.min(1, Math.max(0, remaining / ds)) * (t - begin)
      keys.push({ at, ...cameraAt(track, sourceTime) })
      if (keys.length === count + 1) return keys
    }
    previous = [x, 0, z]
    travelled += ds
  }
  throw RangeError(
    '원래 경로의 수평 길이가 ' + travelled.toFixed(2) + ' m입니다. 속도나 길이를 줄이세요.',
  )
}

export function heightKeys(base, values, lateral) {
  return base.map((pose, i) => {
    const delta = [lateral[0], values[i] - pose.eye[1], lateral[1]]
    const moved = (v) => v.map((x, j) => x + delta[j])
    return { at: pose.at, eye: moved(pose.eye), target: moved(pose.target), fov: pose.fov }
  })
}
