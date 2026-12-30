// Rebundle the exact stage and family named in each receipt. Does not start
// a simulation or count another pair. Restore the frozen inputs first.
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { campaigns, planned } from './campaign.mjs'
import { matrix } from './verify.mjs'

for (const stage of Object.keys(campaigns)) {
  for (const host of ['node', 'web']) {
    const cases = matrix(host)
    const families = new Set(planned(stage, host).map((id) => cases.get(id).family))
    for (const family of families) {
      execFileSync(
        process.execPath,
        [join(import.meta.dirname, 'run.mjs'), stage, family, host, '--verify-bundle'],
        { stdio: 'inherit' },
      )
    }
  }
}
