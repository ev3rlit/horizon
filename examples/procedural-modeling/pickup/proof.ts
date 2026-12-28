import assert from 'node:assert/strict'
import type { Page } from '../../../packages/rendering/tools/gpu-page'
import { within } from '../../../packages/rendering/tools/gpu-guard'
import type { Run } from './browser'

type Memory = { handles: number; live: Record<string, number>; peakVehicleBytes: number }
type Inspection = { hash: string; memory: Memory; digest: string }
function receive<T>(page: Page, send: string, reply: string) {
  return within(reply, 15000, () =>
    page.evaluate<T, [string, string]>(
      ([outcome, action]) =>
        new Promise<T>((resolve) => {
          const canvas = document.querySelector('.tp-stage canvas')!
          canvas.addEventListener(outcome, (event) => resolve((event as CustomEvent<T>).detail), {
            once: true,
          })
          canvas.dispatchEvent(new Event(action))
        }),
      ['pickup:' + reply, 'pickup:' + send],
    ),
  )
}
export const inspect = (page: Page) => receive<Inspection>(page, 'inspect', 'inspected')
export async function close(page: Page, step: Run['step']) {
  const result = await receive<Memory>(page, 'dispose', 'close')
  step('released', result)
  assert.equal(result.handles, 0)
  assert.ok(Object.values(result.live).every((n) => n === 0))
}
