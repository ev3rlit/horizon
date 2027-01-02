/** Wait only before the hardware session. The existing GPU guard still owns
 * the lock and checks for other browsers. Never remove a lock or retry a draw. */
import { existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export async function waitForSlot() {
  const path = join(tmpdir(), 'everlight-execution-gpu.lock')
  const deadline = performance.now() + 600000
  while (existsSync(path) && performance.now() < deadline) await delay(250)
}
