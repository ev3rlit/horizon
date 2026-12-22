import { chapters, hz, road, seconds, type Lane, type Role, type Side, type Unit } from './company'

// Distances run from a side's own gate to the opposite gate. Each half
// follows the painted road at uniform speed, meeting exactly on the bridge.
export type Point = { x: number; y: number }
export type Place = { lane: Lane; at: number }
export const place = (unit: Unit): Place => ({
  lane: unit.lane,
  at: unit.side === 'blue' ? unit.distance : road - unit.distance,
})
export const gate = (side: Side, lane: Lane): Place => ({ lane, at: side === 'blue' ? 0 : road })
function half(points: [number, number][]) {
  let length = 0
  const nodes = points.map(([x, y], i) => {
    if (i) length += Math.hypot(x - points[i - 1][0], y - points[i - 1][1])
    return { x, y, length }
  })
  return (progress: number): Point => {
    const at = length * Math.min(1, Math.max(0, progress))
    for (let i = 1; i < nodes.length; i++) {
      const a = nodes[i - 1],
        b = nodes[i]
      if (at <= b.length) {
        const t = (at - a.length) / (b.length - a.length)
        return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
      }
    }
    return { x: nodes.at(-1)!.x, y: nodes.at(-1)!.y }
  }
}
// prettier-ignore
const paths={
  left:[
    half([[461,1282],[418,1254],[328,1215],[273,1182],[242,1145],[224,1090],[219,1027],[236,888],[242,768]]),
    half([[242,768],[226,645],[215,555],[222,469],[241,416],[273,376],[321,347],[405,313],[464,279],[490,231]]),
  ],
  right:[
    half([[562,1282],[622,1247],[701,1210],[751,1175],[781,1127],[794,1070],[795,991],[779,891],[774,768]]),
    half([[774,768],[786,640],[793,551],[783,477],[763,423],[731,380],[677,346],[610,316],[552,280],[529,231]]),
  ],
}
export function point({ lane, at }: Place) {
  return at <= road / 2 ? paths[lane][0]((at * 2) / road) : paths[lane][1]((at * 2) / road - 1)
}

export type Raid = { frame: number; lane: Lane; role: Role }
// All waves are public from the start. UI scouting and the opponent read
// the same timetable. The simulation never reads the rendering RNG.
export function timetable(seed: number, chapter: number): Raid[] {
  const { first, pace, order } = chapters[chapter]
  const result: Raid[] = []
  let roll = seed >>> 0,
    lane: Lane = 'left'
  for (let i = 0; ; i++) {
    const t = first + i * pace
    if (t >= seconds) return result
    roll = (Math.imul(roll, 1664525) + 1013904223) >>> 0
    if (i % 3 !== 1) lane = roll & 0x10000 ? 'left' : 'right'
    result.push({ frame: Math.round(t * hz), lane, role: order[i % order.length] })
  }
}
