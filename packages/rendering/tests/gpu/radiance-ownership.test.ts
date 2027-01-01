import assert from 'node:assert/strict'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { withGpuPage } from './harness'
import type { ScreenHost } from './radiance-screen.entry'
import type { openBand } from '../../../../examples/rendering/radiance-band/viewer'
import type { openScene } from '../../../../examples/rendering/radiance-band/scene'

type Host = typeof globalThis & ScreenHost & { openBand: typeof openBand; openScene: typeof openScene }

test('Only permanent WebGL 2 owners retire a canvas, including a failed first draw', async () => {
  const state = await withGpuPage(
    {
      resolveDir: fileURLToPath(new URL('.', import.meta.url)),
      contents: `
      import './radiance-screen.entry'
      import { openBand } from '../../../../examples/rendering/radiance-band/viewer'
      import { openScene } from '../../../../examples/rendering/radiance-band/scene'
      Object.assign(globalThis, { openBand, openScene })
    `,
    },
    (page) =>
      page.evaluate(async () => {
        history.replaceState(null, '', '?api=webgl2')
        const host = globalThis as Host
        const root = document.createElement('main')
        const loan = document.createElement('canvas')
        document.body.replaceChildren(root, loan)
        const scene = await host.openScene(loan, 'webgl2', { left: 10, right: 0, blocked: false })
        const neighbor = loan.getContext('webgl2')!
        const close = await host.openBand(root)
        const owned = root.querySelector('canvas')!.getContext('webgl2')!
        const active = !owned.isContextLost()
        close()
        close()
        const released = owned.isContextLost()

        const opening = host.openBand(root, true)
        const failed = root.querySelector('canvas')!.getContext('webgl2')!
        Object.defineProperty(root.querySelector('output')!, 'value', {
          set() {
            throw Error('test readout failure')
          },
        })
        let error = ''
        try {
          await opening
        } catch (e) {
          error = (e as Error).message
        }
        const afterFailure = failed.isContextLost()
        const empty = !root.childElementCount
        const light = (await scene.draw()).gpu[0]
        scene.dispose()
        const borrowed = !neighbor.isContextLost()

        const screen = await host.openScreen('webgl2')
        const fixture = document.querySelector('canvas')!.getContext('webgl2')!
        const uploaded = screen.draw(0).uploadBytes
        screen.dispose()
        screen.dispose()
        return {
          active,
          released,
          error,
          afterFailure,
          empty,
          light,
          borrowed,
          uploaded,
          retired: fixture.isContextLost(),
        }
      }),
    {
      plugins: [
        {
          name: 'no-viewer-styles',
          setup(build) {
            build.onLoad({ filter: /viewer\.css$/ }, () => ({ loader: 'empty', contents: '' }))
          },
        },
      ],
    },
  )
  assert.deepEqual(state, {
    active: true,
    released: true,
    error: 'test readout failure',
    afterFailure: true,
    empty: true,
    light: 10,
    borrowed: true,
    uploaded: 526776,
    retired: true,
  })
})
