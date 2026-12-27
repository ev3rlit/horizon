/** A procedurally tessellated flag held at a moving socket. All distances in metres. */
import { modeling } from 'everlight-engine/modeling'
import { field, type Flow } from 'everlight-engine/field'
import { transform, type Vec3 } from 'everlight-engine/spatial'
import { skeleton } from '@everlight/articulation'
import { pose } from '@everlight/pose'
import { cloth, type Cloth } from '@everlight/cloth'

const pole = skeleton.define('mast', [skeleton.joint('socket', null)])
const rest = pose.rest(pole)
export function pennant(count: number) {
  if (!Number.isSafeInteger(count) || count < 1 || count > 128) throw RangeError('pennant.sections')
  const source = modeling.source('pennant', [
    {
      key: 'cloth',
      origin: 'bottom',
      edge: 'top',
      width: 0.5,
      sections: Array.from({ length: count }, (_, i) => ({
        key: 'strip' + i,
        length: 2 / count,
        end: 'bottom' + i,
        edge: 'top' + i,
      })),
    },
  ])
  const { geometry: g } = modeling.evaluate(source)
  const panels = source.ribbons[0].sections.map((_, i) => [2 * i, 2 * i + 2, 2 * i + 3, 2 * i + 1])
  const edges = new Map<string, { i: number; j: number; rest: number }>()
  const faces = new Map<string, number>(),
    hinges: [number, number][] = []
  for (let k = 0; k < g.corners.length; k++) {
    const face = Math.floor(k / 3)
    const [i, j] = [g.corners[k], g.corners[3 * face + ((k + 1) % 3)]].sort((a, b) => a - b)
    const key = i + '-' + j
    if (faces.has(key)) hinges.push([faces.get(key)!, face])
    else {
      faces.set(key, face)
      edges.set(key, { i, j, rest: Math.hypot(...g.positions[i].map((x, d) => x - g.positions[j][d])) })
    }
  }
  const constraints = [...cloth.stretch([...edges.values()], 1e-6), ...cloth.bend(hinges, 0.002, g)]
  const fabric = cloth.define(g, panels, 0.25)
  const socket = (translation: Vec3) =>
    pose.forward(pose.set('socket', { ...rest.locals.socket, translation }, rest)).globals.socket
  function step(input: Cloth, wind: Flow, tick: number, translation: Vec3) {
    if (
      !Number.isSafeInteger(tick) ||
      tick < 0 ||
      input.geometry.key !== g.key ||
      input.geometry.topology !== g.topology ||
      input.particles.length !== fabric.particles.length
    )
      throw RangeError('pennant.state')
    const frame = socket(translation)
    const anchored = cloth.pin(
      [0, 1].map((index) => ({
        index,
        position: transform.applyPoint(frame, fabric.particles[index].position),
      })),
      input,
    )
    const forces = cloth.windLoads(anchored, wind, { clock: 'sim', time: tick / 60 })
    return cloth.step(anchored, forces, constraints, 2, 6)
  }
  return { fabric, step }
}
export function breeze(speed: number, space = 'bind') {
  const axis = (v: number) =>
    field.scalar({
      space,
      unit: 'm/s',
      clock: 'sim',
      sampledAt: 0,
      expiresAt: 2,
      origin: [-4, -4, -4],
      step: [8, 8, 8],
      size: [2, 2, 2],
      values: Array(8).fill(v),
    })
  return field.vector(axis(0), axis(0), axis(speed))
}
