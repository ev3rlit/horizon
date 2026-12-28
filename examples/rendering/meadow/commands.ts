import type { ViewOptions } from '@everlight/rendering/host'
import { listCapacity } from './gaps'

type Result = Parameters<NonNullable<ViewOptions['onReadback']>>[0]
type Draw = {
  frame: number
  submission: number
  candidates: number
  survivors: number
  triangles: number
}
type Frame = {
  frame: number
  submission?: number
  triangles: number | null
  directTriangles: number
  tips: Draw | null
}

// Counts and timing are independent asynchronous receipts. Keep a missing
// count null. Never borrow a triangle total from a different submission.
export function tipReceipts() {
  const pending = new Map<number, Frame>()
  return {
    expect(row: Frame) {
      if (row.submission === undefined) return
      pending.set(row.submission, row)
      if (pending.size > 64) pending.delete(pending.keys().next().value!)
    },
    accept({ view, to, frame, submission, pixels }: Result) {
      if (view !== 'range' || to !== 'tipDraw') return
      const { data } = pixels
      if (!(data instanceof Uint32Array) || data.length !== 8) return
      const survivors = data[4],
        candidates = data[5],
        triangles = data[0] / 3
      if (
        !candidates ||
        survivors > candidates ||
        data[1] !== 1 ||
        data[2] ||
        data[3] ||
        triangles !== (survivors > listCapacity ? candidates : survivors)
      )
        return
      const row = pending.get(submission)
      if (row?.frame === frame) {
        pending.delete(submission)
        row.tips = { frame, submission, survivors, candidates, triangles }
        row.triangles = row.directTriangles + triangles
      }
    },
    clear() {
      pending.clear()
    },
  }
}
