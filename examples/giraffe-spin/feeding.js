import { height, mix, smooth, wrapped as wrap, patch } from './savanna.js'
import { sway, flutter, gust } from './wind.generated.js'
import { leafSpray } from './foliage.js'
const { sin, cos, abs, acos, atan2, hypot } = Math
const [tipX, tipY] = leafSpray().slice(-15, -10)
export const biteTime = 1.26
export const nourishment = { delay: 0.59, duration: 1.92 }

// The same growth samples position the mouth, limbs and visible mesh.
function lower(keys, sample) {
  return Math.min(keys.length - 2, Math.floor(sample))
}
export function stature(keys, age) {
  const sample = age * (keys.length - 1)
  const i = lower(keys, sample)
  return mix(keys[i].size, keys[i + 1].size, sample - i)
}
export function feedingRig(keys, age) {
  const sample = age * (keys.length - 1)
  const i = lower(keys, sample)
  const calf = keys[i],
    adult = keys[i + 1],
    u = sample - i
  const between = (key) => calf[key].map((v, i) => mix(v, adult[key][i], u))
  return {
    shoulder: between('shoulder'),
    poll: between('poll'),
    lip: between('lip'),
    size: mix(calf.size, adult.size, u),
    leg: mix(calf.leg, adult.leg, u),
  }
}

// The same nine floats the vertex shader sees. Aim for a moving blade tip
// or the ridge of the last leaflet, in the nearest copy of the terrain.
export function plantTip(data, i, leaves, x, z, time) {
  const a = data[i],
    b = data[i + 2],
    u = data[i + 3],
    v = data[i + 4],
    w = data[i + 5]
  let dx = wrap(a - x),
    dz = wrap(b - z),
    y = data[i + 1]
  if (leaves) {
    const f = (cos(v) * tipX - sin(v) * tipY) * w
    dx += cos(u) * f + sway(a, b, time) * tipX * w
    dz += sin(u) * f
    y += (sin(v) * tipX + cos(v) * tipY + flutter(time, u, tipX * w) * tipX) * w
  } else {
    dx += cos(w) * u * 0.41 + gust(a, b, time, w) * v
    dz += sin(w) * u * 0.41
    y += v * (1.02 + 0.22 * sin(w))
  }
  return [x + dx, y, z + dz]
}

// Two links in the plane of the turned body. Keep the poll above the
// shoulder-to-mouth line. Reject unreachable plants instead of stretching.
function reach({ shoulder: [sf, sy], poll: [pf, py], lip: [lx, ly, lf], size }, distance, y, leaves) {
  const drop = leaves ? 0 : 0.15 * size
  const d = distance - sf,
    h = y - sy + drop,
    r = hypot(d, h)
  const neck = hypot(pf - sf, py - sy),
    face = hypot(lx, lf - pf, ly - py)
  if (d < 0.08 * size || r < abs(neck - face) + 0.004 || r > neck + face - 0.004) return
  const theta = atan2(h, d) + acos((neck * neck + r * r - face * face) / (2 * neck * r))
  const eta = atan2(h - neck * sin(theta), d - neck * cos(theta))
  if (theta < -1.15 || theta > 1.54 || eta < -1.72 || eta > 1.04 || theta - eta > 2.04) return
  const cost = leaves
    ? abs(eta + 0.28) + 0.65 * abs(theta - 1.1)
    : abs(eta + 1.37) + 0.61 * abs(theta + 0.48)
  return {
    drop,
    cost,
    bend: theta - atan2(py - sy, pf - sf),
    nod: eta - atan2(ly - py, hypot(lx, lf - pf)),
    turn: atan2(lx, lf - pf),
  }
}

export function pasture() {
  const plots = [],
    clipped = new Set()
  function add(data, leaves, upload = () => {}) {
    plots.push({ data, leaves, upload, missing: new Set() })
  }
  // All grass roots in a buffer are confined to the same square patch.
  function near({ data }, x, z, r) {
    return abs(wrap(data[0] - x)) < patch + r && abs(wrap(data[2] - z)) < patch + r
  }
  function find(rig, x, z, direction, time) {
    const ground = height(x, z),
      limit = rig.size * 2.5
    for (const leaves of [true, false]) {
      let best
      for (const plot of plots) {
        if (plot.leaves !== leaves || (!leaves && !near(plot, x, z, limit))) continue
        const { data } = plot
        for (let i = 0; i < data.length; i += 9) {
          if (
            abs(wrap(data[i] - x)) > limit ||
            abs(wrap(data[i + 2] - z)) > limit ||
            plot.missing.has(i)
          )
            continue
          const target = plantTip(data, i, leaves, x, z, time + biteTime)
          const [a, b, c] = target
          if (leaves && b - ground < 0.8) continue
          const pose = reach(rig, hypot(a - x, c - z), b - ground, leaves)
          if (!pose) continue
          const angle = atan2(x - a, z - c) - direction
          const turn = atan2(sin(angle), cos(angle))
          const score = pose.cost + 0.63 * abs(turn) + (leaves ? 0 : 0.32 * data[i + 6])
          if (!best || score < best.score)
            best = { plot, i, score, leaves, pose, rig, target, turn, direction, x, z }
        }
      }
      if (best) return best
    }
  }
  function cut(plot, i, time) {
    if (plot.missing.has(i)) return
    plot.missing.add(i)
    clipped.add({ plot, i, time })
  }
  function bite({ plot, i, x, z, leaves, rig }, mouth, time) {
    const [a, b, c] = plantTip(plot.data, i, leaves, x, z, time)
    if (hypot(a - mouth[0], b - mouth[1], c - mouth[2]) > 0.043 * rig.size || plot.missing.has(i))
      return false
    cut(plot, i, time)
    // A mouthful includes the neighbouring blades, even across a patch edge.
    if (!leaves)
      for (const other of plots) {
        if (other.leaves || !near(other, a, c, rig.size)) continue
        const { data } = other,
          radius = 0.22 * rig.size
        for (let j = 0; j < data.length; j += 9) {
          const dx = wrap(data[j] - a)
          if (abs(dx) < radius && dx * dx + wrap(data[j + 2] - c) ** 2 < radius * radius)
            cut(other, j, time)
        }
      }
    return true
  }
  function grow(time) {
    for (const item of clipped) {
      const { plot, i } = item,
        t = time - item.time
      const k = smooth(t / 0.13) * (1 - smooth((t - 5) / 6))
      if (item.last !== k) {
        plot.upload(i, 1 - (plot.leaves ? 0.62 : 0.82) * k)
        item.last = k
      }
      if (t >= 11) {
        plot.missing.delete(i)
        clipped.delete(item)
      }
    }
  }
  return { add, find, bite, grow }
}

// The baked lip and the visible skin share a head transform.
function headPose(rig, pose, weight) {
  const {
    shoulder: [sf, sy],
    poll: [pf, py],
  } = rig
  const bend = weight * pose.bend,
    nod = weight * pose.nod,
    turn = weight * pose.turn
  const drop = pose.drop * weight
  const pollF = sf + cos(bend) * (pf - sf) - sin(bend) * (py - sy)
  const pollY = sy + sin(bend) * (pf - sf) + cos(bend) * (py - sy) - drop
  const head = [0, 0, 0]
  function point(x, y, f, jaw = 0) {
    const forward = cos(turn) * (f - pf) + sin(turn) * x
    const up = y - py - 0.022 * jaw
    head[0] = cos(turn) * x - sin(turn) * (f - pf) + jaw * 0.014
    head[1] = pollY + sin(nod) * forward + cos(nod) * up
    head[2] = pollF + cos(nod) * forward - sin(nod) * up
    return head
  }
  return { point, drop, bend, sf, sy }
}

// Sample the contact instant even if the next frame arrives late.
export function mouthAtContact({ rig, pose, x, z, direction, turn }) {
  const [a, b, f] = headPose(rig, pose, 1).point(...rig.lip)
  const angle = direction + turn
  return [x + cos(angle) * a - sin(angle) * f, height(x, z) + b, z - sin(angle) * a - cos(angle) * f]
}

// The original throat bridge follows the neck and head at opposite rims.
export function bendToEat(vertices, rest, weights, { rig, pose, weight, chew }) {
  const { point, drop, bend, sf, sy } = headPose(rig, pose, weight)
  for (let i = 0; i < weights.length; i++) {
    const v = i * 12,
      x = vertices[v],
      y = vertices[v + 1],
      f = -vertices[v + 2]
    const a = rest[i * 3],
      b = rest[i * 3 + 1],
      c = -rest[i * 3 + 2]
    const head = weights[i] / 255
    const front = smooth((c + 0.18) / 0.44)
    const angle = bend * smooth((b + 0.42 * c - 1.105) / 0.34)
    const bodyX = x + Math.sign(a) * drop * 1.92 * front * smooth((0.85 - b) / 0.64)
    const bodyF = sf + cos(angle) * (f - sf) - sin(angle) * (y - sy)
    const bodyY =
      sy + sin(angle) * (f - sf) + cos(angle) * (y - sy) - drop * front * smooth((b - 0.055) / 0.7)
    const jaw = chew * rig.size * smooth((1.586 - b) / 0.07) * smooth((c - 0.64) / 0.16)
    const tip = point(x, y, f, jaw)
    vertices[v] = mix(bodyX, tip[0], head)
    vertices[v + 1] = mix(bodyY, tip[1], head)
    vertices[v + 2] = -mix(bodyF, tip[2], head)
  }
}
