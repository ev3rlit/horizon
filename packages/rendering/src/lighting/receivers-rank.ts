export type Priority = 'ordered' | 'sum' | 'uncovered'
export type Claim = Readonly<{
  key: string
  order: number
  share: number | string
  area: number
  cost: number
  view?: string
}>
type Demand = {
  key: string
  order: number
  cost: number
  gain: number
  votes: Map<string | number, Claim>
  tested?: boolean
}

/** Each corner share on a receiver has exactly one vote, even if several ancestors could
 * cover it. Distinct views keep distinct votes for the same physical job. */
export function rankReceivers(
  claims: readonly Claim[],
  priority: Priority,
  limit = 16,
  initial: readonly string[] = [],
  prove?: (key: string, share: string, view?: string) => boolean,
  compatible?: (key: string, selected: readonly string[]) => boolean,
) {
  const rows = new Map<string, Demand>()
  const owners = new Map<string | number, Demand[]>()
  for (const claim of claims) {
    const { key, order, cost, area, share, view } = claim
    if (!(cost > 0 && Number.isFinite(cost))) throw new RangeError('unpriced receiver')
    if (!(area > 0 && Number.isFinite(area))) continue
    const name = view === undefined && typeof share === 'number' ? share : JSON.stringify([view, share])
    let row = rows.get(key)
    if (!row) {
      row = { key, order, cost, gain: 0, votes: new Map() }
      rows.set(key, row)
    }
    if (row.cost !== cost) throw new RangeError('inconsistent receiver cost')
    row.order = Math.min(row.order, order)
    if (row.votes.has(name)) continue
    row.votes.set(name, claim)
    row.gain += area
    const group = owners.get(name)
    if (group) group.push(row)
    else owners.set(name, [row])
  }
  const rank = (r: Demand) =>
    priority === 'ordered' ? -r.order : priority === 'sum' ? r.gain : r.gain / r.cost
  const picked: string[] = []
  let area = 0
  function eligible(row: Demand) {
    if (prove && !row.tested) {
      row.tested = true
      for (const [name, claim] of row.votes)
        if (!prove(row.key, String(claim.share), claim.view)) {
          row.votes.delete(name)
          if (priority !== 'uncovered' || owners.has(name)) row.gain = Math.max(0, row.gain - claim.area)
        }
    }
    // Geometric proof is immutable, but a newly picked address can rule
    // out a rival. Reconsider compatibility before awarding any shares.
    return !!row.votes.size && (!compatible || compatible(row.key, picked))
  }
  function take(key: string) {
    const x = rows.get(key)
    if (!x || !eligible(x)) return
    rows.delete(key)
    picked.push(key)
    for (const [name, vote] of x.votes) {
      const group = owners.get(name)
      if (!group) continue
      owners.delete(name)
      area += vote.area
      if (priority === 'uncovered')
        for (const r of group) r.gain = Math.max(0, r.gain - (r.votes.get(name)?.area ?? 0))
    }
  }
  for (const key of initial) if (picked.length < limit) take(key)
  // Projected support is a monotone upper bound. Confirm every vote that could beat the
  // current winner, never a prefix cut. Rejection can only lower this candidate's score.
  const better = (a: Demand, b: Demand) => rank(a) > rank(b) || (rank(a) === rank(b) && a.key < b.key)
  const order = [...rows.values()].sort(
    (a, b) => rank(b) - rank(a) || (a.key < b.key ? -1 : a.key === b.key ? 0 : 1),
  )
  while (rows.size && picked.length < limit) {
    let best: Demand | undefined
    for (const r of order) {
      if (!rows.has(r.key) || (best && !better(r, best))) continue
      if (!eligible(r)) {
        rows.delete(r.key)
        continue
      }
      if (!best || better(r, best)) best = r
    }
    if (!best) break
    take(best.key)
  }
  return { picked, area }
}
