import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { fps } from 'astra-engine/core'
// Decode every timestamp, including at each independently encoded join.
export function videoChecks(root) {
  const ff = (...args) =>
    execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-y', ...args], {
      cwd: root,
      maxBuffer: 70 * 1024 * 1024,
    })
  const timestamps = (file) => {
    const frames = JSON.parse(
      execFileSync(
        'ffprobe',
        [
          '-v',
          'error',
          '-show_entries',
          'frame=best_effort_timestamp_time',
          '-select_streams',
          'v:0',
          '-of',
          'json',
          file,
        ],
        { cwd: root },
      ),
    ).frames
    assert.ok(frames.every((f, i) => Math.abs(+f.best_effort_timestamp_time - i / fps) < 0.000001))
    return frames.length
  }
  return { ff, timestamps }
}
