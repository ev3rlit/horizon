export type Ship = { id: number; lane: number; hp: number }

/** Reproduce the original low-bit bias or sample both fields from the full generator range. */
export function fleetData(size: number, seed: number, legacy = false): Ship[] {
  let state = seed
  const random = () => (state = Math.imul(state, 1664525) + 1013904223) >>> 0
  return Array.from({ length: size }, (_, id) => ({
    id,
    lane: legacy ? random() % 16 : random() >>> 28,
    hp: legacy ? random() % 100 : Math.floor((random() * 100) / 2 ** 32),
  }))
}

/** Independent integer reference, preserving the first occurrence of each surviving lane. */
export function fleetSummary(data: readonly Ship[], threshold = 0) {
  const groups = new Map<number, { lane: number; ships: number; hp: number }>()
  const lanes = new Set<number>()
  let passed = 0
  for (const { lane, hp } of data) {
    lanes.add(lane)
    if (hp <= threshold) continue
    passed++
    const group = groups.get(lane) ?? { lane, ships: 0, hp: 0 }
    group.ships++
    group.hp += hp
    groups.set(lane, group)
  }
  return {
    lanes: lanes.size,
    passed,
    rejected: data.length - passed,
    groups: [...groups.values()],
  }
}
