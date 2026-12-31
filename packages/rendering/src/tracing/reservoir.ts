/** A selected sample is a replayable path address, never a stored radiance.
 * Every accepted address is sampled again at the current surface. */
export type VisibilityOptions = {
  measureRays?: boolean
  hybrid?: boolean
  reuseDirect?: boolean
  reuseIndirect?: boolean
}

export const reservoirBytes = (options: VisibilityOptions) =>
  32 * (Number(!!options.reuseDirect) + Number(!!options.reuseIndirect))

// Proposal density q is in solid angle for DI, in area at the first secondary
// surface for GI. A replay preserves the uniform random coordinates. The shift
// from the old sample measure to the current one has Jacobian q_old/q_now.
// A bounded history is represented by scaling sum and count together.
export const maxHistoryCandidates = 7
export type Selected = {
  address: number
  proposal: number
  target: number
  sum: number
  count: number
}
type Draw = { address: number; proposal: number; estimate: number; measure?: 'solidAngle' | 'area' }
// Diagnostic buffer words 12..14 count fatal, DI and GI exceptions respectively.
// Word 15 ORs the following reason flags across every pixel and workgroup.
export const issue = {
  radiance: 1,
  proposal: 2,
  luminance: 4,
  zeroPdf: 8,
  subnormalPdf: 16,
  lowDensity: 32,
  highDensity: 64,
  shifted: 128,
  normalization: 256,
} as const
const normalF32 = 2 ** -126
export function samplingIssue(draw: Draw) {
  const y = Math.fround(draw.estimate),
    q = Math.fround(draw.proposal)
  if (!Number.isFinite(y) || y < 0) return issue.radiance
  if (!Number.isFinite(q) || q < 0) return issue.proposal
  if (y === 0) return draw.estimate === 0 ? 0 : issue.luminance
  if (q === 0) return issue.zeroPdf
  if (q < normalF32) return issue.subnormalPdf
  const target = Math.fround(y * q)
  if (target < normalF32) return issue.lowDensity
  if (!Number.isFinite(target)) return issue.highDensity
  return 0
}
function positive(x: number) {
  return x > 0 && Number.isFinite(x)
}
function valid(draw: Draw) {
  return samplingIssue(draw) === 0 && positive(draw.estimate)
}
/** Scalar reference for the GPU merge, used by the numerical checks. The
 * estimate is already divided by the proposal and includes MIS exactly once. */
export function mergeDraws(
  fresh: Draw,
  previous: Selected | undefined,
  replay: Draw | undefined,
  u: number,
) {
  const reason = samplingIssue(fresh)
  if (reason) {
    if (
      reason === issue.radiance ||
      reason === issue.proposal ||
      (reason === issue.zeroPdf && fresh.measure !== 'area')
    )
      return undefined
    // The independently evaluated path can still have finite energy, even
    // when the auxiliary GI change-of-measure density cannot be represented.
    return {
      record: { address: 0, proposal: 0, target: 0, sum: 0, count: 0 },
      probability: 0,
      estimate: fresh.estimate,
    }
  }
  const use =
    previous &&
    replay &&
    replay.address === previous.address &&
    valid(replay) &&
    positive(previous.proposal) &&
    positive(previous.sum) &&
    positive(previous.target) &&
    Number.isSafeInteger(previous.count) &&
    previous.count > 0 &&
    previous.count <= 8
  const dark =
    previous &&
    previous.sum === 0 &&
    previous.target === 0 &&
    previous.count > 0 &&
    previous.count <= 8 &&
    Number.isSafeInteger(previous.count)
  const m = use || dark ? Math.min(previous.count, maxHistoryCandidates) : 0
  const shifted = use
    ? replay.estimate *
      replay.proposal *
      (previous.proposal / replay.proposal) *
      (previous.sum / previous.target) *
      (m / previous.count)
    : 0
  const freshWeight = valid(fresh) ? fresh.estimate : 0
  const sum = freshWeight + shifted
  if (sum === 0 && fresh.estimate === 0)
    return {
      record: { address: 0, proposal: 0, target: 0, sum: 0, count: m + 1 },
      probability: 0,
      estimate: 0,
    }
  if (!positive(sum)) return undefined
  const selected = use && u * sum < shifted ? replay : fresh
  const count = m + 1
  const record = {
    address: selected.address,
    proposal: selected.proposal,
    target: selected.estimate * selected.proposal,
    sum,
    count,
  }
  return {
    record,
    probability: shifted / sum,
    estimate: selected.estimate * (sum / (count * selected.estimate)),
  }
}
