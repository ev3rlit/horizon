import { createRecordingDevice, type Device } from '@everlight/rendering/device'
import { hash, tracePrograms } from '../programs'

type Fixture = {
  frame: (seq: number) => Promise<{ seq: number; idleMs?: number; hash?: unknown }>
  close: () => void
}

export async function traceView(open: (d: Device) => Promise<Fixture>, count: number) {
  for (const compute of [true, false]) {
    const d = createRecordingDevice({ compute })
    const programs = tracePrograms(d)
    const frames: string[] = []
    try {
      const view = await open(d)
      try {
        for (let seq = 0; seq < count; seq++) {
          // Exclude only the wall clock and derived whole-document cache key.
          // Check all pass/cycle, resize, terrain, camera and reader metadata.
          const { idleMs, hash: cache, ...row } = await view.frame(seq)
          if (row.seq !== seq) throw Error('Missing frame')
          frames.push(hash(JSON.stringify(row)))
          d.clear()
        }
      } finally {
        view.close()
      }
      if (d.live.length) throw Error('Unreleased resources')
    } finally {
      d.dispose()
    }
    console.log(JSON.stringify({ compute, programs, frames }))
  }
}
