import { decodeAction, encodeView } from '../../packages/engine/src/simulation/space.ts'
const self = { hp: 71, energy: 56, x: 0, y: 0 }
const enemy = (id, x, y, visible = true) => ({ id, x, y, hp: 44, visible })
const list = [
  enemy('hidden', 0, 0, false),
  enemy('z', 1, 0),
  enemy('a', 0, 1),
  enemy('b', 0, 0),
  enemy('c', 3, 4),
  enemy('d', 4, 5),
]
export const vectors = [1, 3, 6].map((n, i) => {
  const enemies = list.slice(0, n),
    hits = [0, 2, 12][i]
  return { self, enemies, hits, observation: encodeView(self, enemies, hits) }
})
export const actions = Array.from({ length: 27 }, (_, i) => {
  const {
    move: [x, y],
    skill,
  } = decodeAction(i)
  return { x, y, skill: ['wait', 'attack', 'dash'][skill] }
})
if (import.meta.main) console.log(JSON.stringify({ vectors, actions }))
