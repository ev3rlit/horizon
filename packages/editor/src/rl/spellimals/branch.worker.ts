import { branch, type DecisionRow } from '../records'

// Each request gets its own isolated simulation. No host, trainer or persistent state.
self.onmessage = ({ data }: MessageEvent<{ row: DecisionRow; action: number }>) => {
  try {
    self.postMessage({ results: branch(data.row, data.action) })
  } catch (err) {
    self.postMessage({ error: err instanceof Error ? err.message : '분기 재생 실패' })
  }
}
