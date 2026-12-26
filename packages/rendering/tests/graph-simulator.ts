import assert from 'node:assert/strict'
import type { Box, Id, Plan, ScheduledFrame, StepRead } from '../src/index'

/** What rows of one mip hold. Every row is a word that tells who wrote it from what. */
export type Rows = readonly string[]
export type Seen = Readonly<{
  pass: Id
  as: string
  step: StepRead
  /** Rows of the mips that the pass may read, from the copy and from the next one. */
  rows: Rows
  next: Rows
}>
/** Turns long descriptions of contents into short words that are equal when they are. */
export function dictionary() {
  const words = new Map<string, string>()
  return (...parts: readonly (string | number)[]) => {
    const text = parts.join('|')
    const word = words.get(text) ?? `w${words.size}`
    words.set(text, word)
    return word
  }
}
export type Words = ReturnType<typeof dictionary>
/** What a pass writes into a target, given what it read. */
export const output = (words: Words, pass: Id, as: string, captured: number, seen: readonly string[]) =>
  words('out', pass, as, captured, ...seen)

/** Carries out the steps of frames on imaginary storage, exactly as a device would: slots share
 * memory, discarded and new storage holds garbage, and a pass cannot read what it writes. */
export class Simulator {
  private readonly storage = new Map<string, Map<string, string[]>>()

  constructor(
    readonly plan: Plan,
    readonly words: Words,
    /** Whether reading what nobody wrote is a failure. */
    private readonly strict = true,
  ) {}

  private place(id: Id, copy: number, mip: number, layer: number, rows: number): string[] {
    const planned = this.plan.resources.find((item) => item.resource.id === id)!
    assert(Number.isInteger(copy) && copy >= 0 && copy < planned.copies, `copy ${copy} of ${id}`)
    const key = `${planned.slot ?? id}#${copy}`
    const places = this.storage.get(key) ?? new Map<string, string[]>()
    this.storage.set(key, places)
    const { kind } = planned.resource.lifetime
    // WebGPU hands out zeroed memory. Only resources that live on may count on that.
    const fresh = kind === 'persistent' || kind === 'external' ? 'zero' : 'garbage'
    const name = `${mip}/${layer}`
    let found = places.get(name)
    if (found?.length !== rows) places.set(name, (found = Array<string>(rows).fill(fresh)))
    return found
  }

  /** Runs one frame and returns what every pass saw. Steps on dead or missing content fail. */
  run(frame: ScheduledFrame): Seen[] {
    const seen: Seen[] = []
    const extent = (id: Id, mip: number): [rows: number, layers: number, mips: number] => {
      const size = frame.sizes[id]
      if (size.kind === 'buffer') return [1, 1, 1]
      return [Math.max(1, size.height >> mip), size.depth, size.mips]
    }
    for (const step of frame.steps) {
      if (step.kind === 'duplicate') {
        const [, layers, mips] = extent(step.resource, 0)
        assert.notEqual(step.from, step.to)
        for (let mip = 0; mip < mips; mip++)
          for (let layer = 0; layer < layers; layer++) {
            const rows = extent(step.resource, mip)[0]
            const from = this.place(step.resource, step.from, mip, layer, rows)
            this.place(step.resource, step.to, mip, layer, rows).splice(0, rows, ...from)
          }
        continue
      }
      if (step.kind === 'clear') {
        const [, layers, mips] = extent(step.resource, 0)
        for (let mip = step.mip ?? 0; mip < (step.mip === null ? mips : step.mip + 1); mip++)
          for (
            let layer = step.layer ?? 0;
            layer < (step.layer === null ? layers : step.layer + 1);
            layer++
          )
            this.place(step.resource, step.copy, mip, layer, extent(step.resource, mip)[0]).fill('clear')
        continue
      }
      const planned = this.plan.passes[step.index]
      assert.equal(planned.pass.id, step.pass)
      const contents = (id: Id, copy: number, mip: number | undefined): string[] => {
        const [, layers, mips] = extent(id, 0)
        const rows: string[] = []
        for (let level = mip ?? 0; level < (mip === undefined ? mips : mip + 1); level++)
          for (let layer = 0; layer < layers; layer++)
            rows.push(...this.place(id, copy, level, layer, extent(id, level)[0]))
        return rows
      }
      const known: string[] = []
      step.reads.forEach((read, i) => {
        const { read: access, from } = planned.reads[i]
        assert.equal(read === null, from === null)
        if (!read) return
        for (const copy of [read.copy, read.next])
          for (const [k, target] of step.writes.entries())
            if (target.resource === read.resource && target.copy === copy)
              assert(
                access.mip !== undefined && access.mip !== (planned.writes[k].write.mip ?? 0),
                `${step.pass} reads the copy of ${read.resource} that it writes`,
              )
        const rows = contents(read.resource, read.copy, access.mip)
        const next = contents(read.resource, read.next, access.mip)
        if (read.valid && this.strict)
          assert(
            ![...rows, ...next].includes('garbage'),
            `${step.pass} sees unwritten content of ${read.resource}`,
          )
        seen.push({ pass: step.pass, as: access.as, step: read, rows, next })
        const distinct = [...new Set(rows)]
        known.push(read.valid ? (distinct.length === 1 ? distinct[0] : this.words(...rows)) : 'invalid')
      })
      if (planned.pass.type === 'copy') {
        const [{ read: from }] = planned.reads
        const [{ write: to }] = planned.writes
        const [source, target] = [step.reads[0]!, step.writes[0]]
        const [, , mips] = extent(target.resource, 0)
        const whole = from.mip === undefined && to.mip === undefined
        for (let mip = whole ? 0 : (to.mip ?? 0); mip < (whole ? mips : (to.mip ?? 0) + 1); mip++) {
          const [rows, layers] = extent(target.resource, mip)
          for (let layer = 0; layer < layers; layer++) {
            const at = whole ? mip : (from.mip ?? 0)
            const found = this.place(source.resource, source.copy, at, layer, rows)
            this.place(target.resource, target.copy, mip, layer, rows).splice(0, rows, ...found)
          }
        }
        continue
      }
      step.writes.forEach((target, i) => {
        const { write } = planned.writes[i]
        const mip = write.mip ?? 0
        const [rows, layers] = extent(target.resource, mip)
        const word = output(this.words, step.pass, write.as, step.captured, known)
        for (let layer = write.layer ?? 0; layer < (write.layer ?? layers - 1) + 1; layer++) {
          const place = this.place(target.resource, target.copy, mip, layer, rows)
          if (target.load !== 'load') place.fill(target.load === 'clear' ? 'clear' : 'garbage')
          const region: Box | null = step.region
          if (region && region.depth < layers && write.layer === undefined)
            if (layer < region.z || layer >= region.z + region.depth) continue
          const from: number = region?.y ?? 0
          const to: number = from + (region?.height ?? rows)
          assert(from >= 0 && to <= rows && from < to)
          for (let row = from; row < to; row++)
            // An image pass writes every texel. A draw or a compute shader may leave some as they were.
            place[row] = planned.pass.type === 'image' ? word : this.words('over', place[row], word)
        }
      })
    }
    return seen
  }
}
