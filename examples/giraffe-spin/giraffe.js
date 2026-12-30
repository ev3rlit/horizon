import { articulate } from './athletics.js'
import { bendToEat, feedingRig } from './feeding.js'
import { mix, height, smooth } from './savanna.js'

// Decode the shared index buffer, then two shape keys with matching stride
// and gesture deltas. Only positions and normals change in the vertex buffer.
export async function giraffe({
  data,
  bodyCount,
  rig,
  lipIndex,
  athletics,
  abilities,
  vertices: n,
  indices: m,
  steps,
  heights,
  stride,
  scale,
}) {
  const binary = Uint8Array.from(atob(data), (c) => c.charCodeAt(0))
  const bytes = new Uint8Array(
    await new Response(
      new Blob([binary]).stream().pipeThrough(new DecompressionStream('gzip')),
    ).arrayBuffer(),
  )
  let cursor = 0
  function read(count) {
    const start = cursor
    cursor += 2 * count
    let sum = 0
    return Int16Array.from({ length: count }, (_, i) => {
      const code = bytes[start + i] | (bytes[start + i + count] << 8)
      return (sum += (code >>> 1) ^ -(code & 1))
    })
  }
  const ix = new Uint16Array(read(m).buffer)
  const vertices = new Float32Array(n * 12)
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < 3; j++) vertices[i * 12 + 6 + j] = bytes[cursor + i * 3 + j] / 255
    vertices[i * 12 + 9] = bytes[cursor + 3 * n + i]
  }
  cursor += 4 * n
  const headWeights = bytes.subarray(cursor, cursor + n)
  cursor += n
  const groups = bytes.subarray(cursor, cursor + n)
  cursor += n
  const neutral = new Float32Array(n * 3)
  const pose = () => [read(n), read(n), read(n)]
  const [baby, adult] = [0, 1].map(() => {
    const base = pose()
    const walk = Array.from({ length: steps }, () => {
      const m = read(16)
      return base.map((axis, j) => {
        const body = read(bodyCount)
        const deltas = new Float32Array(n)
        for (let i = 0; i < bodyCount; i++) deltas[i] = body[i] * 2
        for (let i = bodyCount; i < n; i++) {
          const x = base[0][i],
            y = base[1][i],
            z = base[2][i]
          const p = (m[j] * x + m[j + 4] * y + m[j + 8] * z + m[j + 12] * 4096) / 16384
          deltas[i] = (p - axis[i]) * 0.25
        }
        return deltas
      })
    })
    return { base, walk, blink: pose(), ear: pose(), tail: pose() }
  })
  if (cursor !== bytes.length) throw Error('Pose data length')
  const rest = new Float32Array(n * 3)
  for (let j = 0; j < 3; j++) for (let i = 0; i < n; i++) rest[i * 3 + j] = baby.base[j][i] / 4096
  const neckWeights = new Float32Array(n),
    legWeights = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const y = rest[i * 3 + 1]
    neckWeights[i] = Math.max(headWeights[i] / 255, smooth((y - 1.11) / 0.43))
    legWeights[i] = smooth((y - 0.164) / 0.496)
  }
  const mouth = new Float32Array(3)
  function animate(state) {
    const { time, age, phase, walking: walk, running: run, position, angle, feeding, jump } = state
    const landmarks = feedingRig(rig, age)
    const fraction = (landmarks.size - 1) / (scale - 1)
    const full = rig[rig.length - 1]
    const leg = landmarks.leg - full.leg * fraction
    const head = landmarks.lip.map((v, j) => v - mix(rig[0].lip[j], full.lip[j], fraction))
    head[1] -= leg
    head[2] *= -1
    const drive = walk * run
    const action = drive > 0.001 || jump
    const f = phase * steps,
      k = Math.floor(f),
      t = f - k
    const blink = smooth(1.45 - Math.abs((time % 3.48) - 2.25) * 10)
    const ear =
      Math.pow(0.5 + 0.5 * Math.sin(time * 4.5), 9) * Math.cos(time * 7) +
      0.65 * (jump?.kick ?? 0) * Math.sin(8 * (jump?.progress ?? 0))
    const tail = 0.77 * Math.sin(time * 3.15) + 0.16 * Math.sin(time * 6.3)
    for (let j = 0; j < 3; j++) {
      const a = baby.walk[k][j],
        b = baby.walk[(k + 1) % steps][j]
      const c = adult.walk[k][j],
        d = adult.walk[(k + 1) % steps][j]
      for (let i = 0; i < n; i++) {
        const y = rest[i * 3 + 1]
        const cycle = walk * (j === 2 ? 1 + 0.75 * smooth((0.86 - y) * 1.7) : 1)
        const v =
          baby.base[j][i] * 0.25 +
          blink * baby.blink[j][i] +
          ear * baby.ear[j][i] +
          tail * baby.tail[j][i]
        const w =
          adult.base[j][i] * 0.25 +
          blink * adult.blink[j][i] +
          ear * adult.ear[j][i] +
          tail * adult.tail[j][i]
        // Preserve the shoulder and lip from the original growth curve.
        // Spread the correction over the legs and neck, keeping hooves fixed.
        const restPose =
          mix(v, w, fraction) / 1024 + neckWeights[i] * head[j] + (j === 1 ? leg * legWeights[i] : 0)
        if (action) neutral[3 * i + j] = restPose
        vertices[i * 12 + j] =
          restPose + (cycle * mix(mix(a[i], b[i], t), mix(c[i], d[i], t), fraction)) / 1024
        vertices[i * 12 + 3 + j] = 0
      }
    }
    if (action) articulate(vertices, neutral, rest, groups, headWeights, athletics, rig, state, drive)
    if (feeding) bendToEat(vertices, rest, headWeights, feeding)
    // Conform the planted part of the legs to the same surface used by
    // the camera. Fade this offset through the upper legs, below the torso.
    const [x, , z] = position,
      ground = height(x, z),
      c = Math.cos(angle),
      s = Math.sin(angle)
    for (let i = 0; i < n; i++) {
      const v = i * 12
      if (rest[i * 3 + 1] > 0.83) continue
      const a = vertices[v],
        b = vertices[v + 2]
      const slope = height(x + c * a + s * b, z - s * a + c * b) - ground
      vertices[v + 1] += slope * smooth((0.83 - rest[i * 3 + 1]) / 0.68) * (1 - (jump?.air ?? 0))
    }
    const lip = lipIndex * 12
    mouth[0] = x + c * vertices[lip] + s * vertices[lip + 2]
    mouth[1] = position[1] + vertices[lip + 1]
    mouth[2] = z - s * vertices[lip] + c * vertices[lip + 2]
    for (let i = 0; i < m; i += 3) {
      const a = ix[i] * 12,
        b = ix[i + 1] * 12,
        c = ix[i + 2] * 12
      const x = vertices[b] - vertices[a],
        y = vertices[b + 1] - vertices[a + 1],
        z = vertices[b + 2] - vertices[a + 2]
      const u = vertices[c] - vertices[a],
        v = vertices[c + 1] - vertices[a + 1],
        w = vertices[c + 2] - vertices[a + 2]
      const nx = y * w - z * v,
        ny = z * u - x * w,
        nz = x * v - y * u
      for (let j = i; j < i + 3; j++) {
        const p = ix[j] * 12
        vertices[p + 3] += nx
        vertices[p + 4] += ny
        vertices[p + 5] += nz
      }
    }
  }
  return { animate, vertices, rest, ix, stride, scale, heights, mouth, rig, athletics, abilities }
}
