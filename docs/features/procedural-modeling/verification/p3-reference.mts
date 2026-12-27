// Per asset, replay the same 30 edits from the same source on each path and API.
export const assets = [
  { id: 'B04', target: ['p15_15'], origin: [180, 0, 120] },
  { id: 'B05', target: ['ship', 'armor', 'port'], origin: [-6, 4, 0] },
] as const
const original = { color: '#315C84', offsetX: 0, lift: 0.5 }
const alternate = { color: '#C47534', offsetX: 0.25, lift: 0.3 }

export function* edits(asset: (typeof assets)[number]) {
  const current = { ...original }
  let revision = 0
  for (let cycle = 1; cycle <= 10; cycle++)
    for (const field of ['color', 'offsetX', 'lift'] as const) {
      const before = current[field]
      const next = cycle % 2 ? alternate : original
      Object.assign(current, { [field]: next[field] })
      const [x, y, z] = asset.origin
      yield {
        asset: asset.id,
        target: asset.target,
        cycle,
        base: revision,
        revision: ++revision,
        field,
        before,
        value: current[field],
        expected: {
          color: current.color,
          position: [x + current.offsetX, y, z],
          capY: y + 2 + current.lift,
        },
      }
    }
}
if (import.meta.main)
  for (const asset of assets) for (const row of edits(asset)) console.log(JSON.stringify(row))
