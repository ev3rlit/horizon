import type { CpuLease } from '../cpu/internal.js'

export type Choice = { width: number; reason: string }
type Usage = Pick<CpuLease, 'launched' | 'reused' | 'activeSlots'>
type History = {
  step: number
  held: number
  scores: Record<number, number>
  last: Record<number, number>
  winner?: number
  challenger?: number
  coldStart?: boolean
  reusedWinner?: boolean
  writing: boolean
}
const blank = (): History => ({ step: 0, held: 0, scores: {}, last: {}, writing: false })

export function adaptive(max: number, free: number, history: History = blank()): Choice {
  if (free < 2) return { width: 0, reason: 'insufficient' }
  if (free < max) return { width: free, reason: 'contended' }
  const widths = [max, 0]
  for (let i = 2; i < max; i *= 2) widths.push(i)
  const sample = widths.find((w) => history.scores[w] === undefined)
  if (sample !== undefined) return { width: sample, reason: 'sample' }
  if (history.held < 8) return { width: history.winner!, reason: 'hold' }
  const [width] = widths
    .filter((w) => w !== history.winner)
    .sort((a, b) => history.last[a] - history.last[b] || a - b)
  return { width, reason: 'probe' }
}

function record(h: History, { width, reason }: Choice, cost: number, usage?: Usage) {
  const active = width > 0 && usage?.activeSlots === width
  const reused = active && usage.reused === width && usage.launched === 0
  // The first fully reused observation supersedes an all-new startup only
  // on the explicit recheck. It still includes install, work, save and close.
  const prior = reason === 'warm' && reused ? undefined : h.scores[width]
  h.scores[width] = prior === undefined ? cost : Math.floor((3 * prior + cost + 2) / 4)
  h.last[width] = ++h.step
  const [best] = Object.keys(h.scores)
    .map(Number)
    .sort((a, b) => h.scores[a] - h.scores[b] || a - b)
  const old = h.winner
  if (h.step === 1) h.coldStart = active && usage.launched === width && usage.reused === 0
  if (reason === 'sample' && best === width) h.reusedWinner = reused
  if (reason === 'sample' || old === undefined) h.winner = best
  else if (h.scores[best] < h.scores[old]) {
    if (best === h.challenger) h.winner = best
    else {
      h.challenger = best
      h.held = reason === 'hold' ? h.held + 1 : 0
      return
    }
  }
  h.held = reason === 'hold' && old === h.winner ? h.held + 1 : 0
  h.challenger = undefined
}

// Readers never replace or advance an outstanding writer. History is host-local
// and contains no live plans or owner/session data.
export class Histories {
  private entries = new Map<string, History>()
  clear() {
    this.entries.clear()
  }
  peek(key: string) {
    return this.entries.get(key)
  }
  // Only the first hold after distinct initial samples can be replaced.
  // A failed observation does not advance the sequence.
  recheck(key: string, choice: Choice) {
    const h = this.entries.get(key)
    return !!(
      choice.reason === 'hold' &&
      h?.coldStart &&
      h.reusedWinner &&
      !h.writing &&
      h.step === Object.keys(h.scores).length
    )
  }
  begin(key: string, choice: Choice, exclude?: string) {
    let h = this.entries.get(key)
    let learning =
      exclude ??
      (['sample', 'probe', 'warm', 'hold'].includes(choice.reason) ? 'pending' : choice.reason)
    if (learning === 'pending') {
      if (h?.writing) learning = 'concurrent'
      else {
        if (!h && this.entries.size >= 256) {
          const victim = [...this.entries].find(([, v]) => !v.writing)
          if (victim) this.entries.delete(victim[0])
          else learning = 'full'
        }
        if (learning === 'pending') {
          h ??= blank()
          h.writing = true
          this.entries.delete(key)
          this.entries.set(key, h)
        }
      }
    }
    const snapshot = () => ({
      scores: { ...h?.scores },
      ...(h?.winner !== undefined && { winner: h.winner }),
      learning,
    })
    let view = snapshot()
    return {
      view: () => view,
      finish(cost: number, skip?: string, usage?: Usage) {
        if (learning !== 'pending' || !h) return
        h.writing = false
        learning =
          skip ??
          (Number.isSafeInteger(cost) && cost > 0 && cost <= 2 ** 48 ? 'observed' : 'invalid-time')
        if (learning === 'observed') record(h, choice, cost, usage)
        view = snapshot()
      },
    }
  }
}

// Sum the union of occupied intervals, excluding caller idle time. Only
// command latencies, never save/close intervals, contribute to the quantile.
export class Observation {
  private active = 0
  private start = 0
  private elapsed = 0
  private samples: number[] = []
  rounds = 0
  skip?: string
  constructor(
    private latency: boolean,
    openMs: number,
  ) {
    this.elapsed = openMs
  }
  enter(now = performance.now()) {
    if (!this.active++) this.start = now
    return (round: boolean, end = performance.now()) => {
      if (!--this.active) this.elapsed += end - this.start
      if (round) {
        if (this.latency) this.samples[this.rounds % 4096] = end - now
        this.rounds++
      }
    }
  }
  cost() {
    if (!this.rounds) return 0
    const ms = this.latency
      ? this.samples.slice().sort((a, b) => a - b)[Math.ceil(0.95 * this.samples.length) - 1]
      : this.elapsed / this.rounds
    return Math.round(ms * 1000)
  }
}
