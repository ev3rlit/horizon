// LIVE_HEADED=1 node --import tsx tests/live-runtime/progressive-view.mjs webgpu --watch
import { resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { body } from '../../examples/procedural-modeling/motorcycle/body.ts'
import { motorcycleProject } from '../../examples/procedural-modeling/motorcycle/design.ts'
import { withWorkspace } from './model-browser.mjs'

export async function watchMotorcycle(api, start, finishPart) {
  // Command start times from docs/features/live-authoring/ember/commands.ko.md, in milliseconds.
  // Use one HTTP author, so a new CLI process cannot delay the next declaration.
  const bodyPart = (index) => ({ kind: 'append', section: 'body', items: [body[index]] })
  const timeline = [
    [29710, bodyPart(1)],
    [31970, bodyPart(2)],
    [34280, { values: { saddleHeight: 840 } }],
    [36580, finishPart(0)],
    [38880, finishPart(1)],
    [41180, finishPart(2)],
  ]
  const done = Promise.withResolvers()
  const stop = () => done.resolve(true)
  process.once('SIGINT', stop)
  try {
    await withWorkspace(
      'canvas',
      api,
      async ({ host, page, dir, shown, read, apply }) => {
        page.once('close', stop)
        const { send } = await start(read, apply)
        await shown((await send(bodyPart(0))).revision)
        const zero = performance.now() - 29000
        for (const [at, step] of timeline) {
          const wait = delay(Math.max(0, at + zero - performance.now()))
          if (await Promise.race([done.promise, wait])) return
          console.log(Math.round(performance.now() - zero), step.items?.[0].id ?? step.values)
          if (step.values) await apply(step)
          else await send(step)
        }
        let view = await shown((await read()).revision, 'finish')
        console.log('SESSION=' + host.file)
        console.log('SCREENSHOT=' + resolve(dir, 'finish.png'))
        console.log(view.placements + ' placements · waiting for external edits · Ctrl+C to finish')
        // Retain the initial complete model and one replaceable screenshot for external edits.
        const path = resolve(dir, 'latest.png')
        while (!page.isClosed()) {
          const previous = `[data-device="${view.device}"][data-frame="${view.frame}"]`
          const next = page.locator(`canvas[data-phase="settled"]:not(${previous})`)
          if (await Promise.race([done.promise, next.waitFor({ timeout: 0 })])) return
          view = await next.evaluate((canvas) => ({ ...canvas.dataset }))
          await page.screenshot({ path })
          console.log('Revision', view.revision, view.placements, 'placements', 'SCREENSHOT=' + path)
        }
      },
      {
        watch: true,
        dir: 'artifacts/live-runtime/progressive-watch-' + api,
        host: { model: 'ember', project: motorcycleProject('engine') },
      },
    )
  } finally {
    process.off('SIGINT', stop)
  }
}
