// Foreground experiment, one process per condition. Busy preflight windows
// never reach setup. An existing, interrupted, or failed pair is never rerun.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tasks, here, work, registered, blocked, calibration, get } from './study.mjs'
import { sample, quiet } from './window.mjs'
const phase = process.argv[2]
assert(['P0', 'P1', 'P2'].includes(phase))
const file = join(work, 'preflight.jsonl')
for (const t of tasks.filter((x) => x.phase === phase)) {
  const needed =
    t.host === 'node' && !existsSync(t.file) && !blocked(t, registered(), get(calibration)).length
  for (;;) {
    if (needed) {
      const w = await sample()
      appendFileSync(file, JSON.stringify({ name: t.name, ...w }) + '\n')
      if (!quiet(w)) continue
    }
    const result = spawnSync(process.execPath, ['--expose-gc', join(here, 'collect.mjs'), phase, t.id], {
      stdio: 'inherit',
    })
    if (result.status === 0) break
    if (result.status === 75 && needed && !existsSync(t.file)) continue
    throw result.error ?? Error(t.name + ' stopped ' + (result.signal ?? result.status))
  }
}
