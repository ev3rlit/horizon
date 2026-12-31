// SEMANTIC_INPUT_BROWSER=1 node --import tsx --test tests/semantic-ui-browser.test.ts
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import type { InputObservation } from '../examples/the-proving-ground/controls'
import type { UIItem } from '@everlight/game-ui/dom'
import type { Sample } from 'everlight-engine/device'
import type { Page } from 'playwright'

type BrowserAPI = {
  input: typeof import('everlight-engine/input')
  dom: typeof import('@everlight/game-ui/dom')
  canvas: typeof import('@everlight/game-ui/canvas')
  keyboard: typeof import('@everlight/game-ui/keyboard')
  view: {
    mountProvingGround(
      container: HTMLElement,
      observe: (tick: InputObservation) => void,
    ): Promise<() => void>
  }
  controls: typeof import('../examples/the-proving-ground/controls')
  game: {
    createGame(): {
      step(keys?: ReturnType<ReturnType<BrowserAPI['controls']['openControls']>['read']>['keys']): void
      state: { p: { jumped: boolean }; facts: string[] }
      dispose(): void
    }
  }
}
const onlyBrowser = { skip: process.env.SEMANTIC_INPUT_BROWSER !== '1', timeout: 60_000 }
// The full training game is developed separately. Its adapter can run on its own.
const trainingGame = {
  ...onlyBrowser,
  skip:
    onlyBrowser.skip ||
    (!existsSync('examples/the-proving-ground/viewport.ts') && 'requires the full Proving Ground demo'),
}
async function run<T>(training: boolean, probe: () => T, interact?: (page: Page) => Promise<void>) {
  const { build } = await import('esbuild')
  const { chromium } = await import('playwright')
  const code = await build({
    stdin: {
      contents: `
        import * as dom from '@everlight/game-ui/dom'
        import * as canvas from '@everlight/game-ui/canvas'
        import * as keyboard from '@everlight/game-ui/keyboard'
        import * as input from 'everlight-engine/input'
        import * as controls from './examples/the-proving-ground/controls'
        ${
          training
            ? `
          import * as view from './examples/the-proving-ground/viewport'
          import * as game from './examples/the-proving-ground/game'
        `
            : ''
        }
        // tsx annotates named inner functions in serialized page.evaluate callbacks.
        window.__name = fn => fn
        window.api={dom,canvas,keyboard,input,controls,${training ? 'view,game' : ''}}
      `,
      resolveDir: process.cwd(),
    },
    bundle: true,
    logLevel: 'error',
    platform: 'browser',
    write: false,
    plugins: [
      {
        name: 'no-render-or-sound',
        setup(builder) {
          builder.onLoad({ filter: /the-proving-ground\/render\.ts$/ }, () => ({
            contents: "export const createRenderer=()=>({backend:'test',draw(){},dispose(){}})",
          }))
          builder.onLoad({ filter: /the-proving-ground\/spatial-sound\.ts$/ }, () => ({
            contents: 'export function openSpatialSound(){}',
          }))
        },
      },
    ],
  })
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    const page = await browser.newPage()
    const errors: string[] = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.addScriptTag({ content: code.outputFiles[0].text })
    await interact?.(page)
    const result = await page.evaluate(probe)
    assert.deepEqual(errors, [])
    return result
  } finally {
    await browser.close()
  }
}

test(
  'I08/I09/I20 · one keyboard owner for a legacy screen, a native or mapped button, and IME',
  onlyBrowser,
  async () => {
    const got = await run(false, () => {
      const { canvas, dom, keyboard, input } = (window as unknown as { api: BrowserAPI }).api
      const samples: Sample[] = []
      const sent: string[] = []
      const actions = ['Jump', 'Confirm', 'Walk'].map((name) => input.action(name, { type: 'boolean' }))
      const plan = input.compile(
        input.define({
          actions,
          contexts: [
            input.context('Inventory', {
              priority: 100,
              mappings: [input.bind('confirm', 'keyboard.Space', 'Confirm')],
            }),
            input.context('Play', {
              mappings: [
                input.bind('jump', 'keyboard.Space', 'Jump'),
                input.bind('walk', 'keyboard.KeyW', 'Walk'),
              ],
            }),
          ],
        }),
      )
      if (!plan.ok) throw Error(plan.error.code)
      const opened = input.open(plan.value)
      if (!opened.ok) throw Error(opened.error.code)
      const session = opened.value
      const triggers: string[] = []
      let sink: ((event: { actionId: string; phase: string }) => boolean) | undefined
      const captures = keyboard.connect({
        target: window,
        clock: () => samples.length + 1,
        emit(s) {
          samples.push(s)
          const submitted = session.submit(s)
          if (!submitted.ok) throw Error(submitted.error.code)
          const report = session.advance(s.atUs)
          if (!report.ok) throw Error(report.error.code)
          for (const event of report.value.events) {
            if (event.phase === 'triggered') triggers.push(event.actionId)
            sink?.(event)
          }
        },
        channels: ['keyboard.Space', 'keyboard.KeyW', 'keyboard.Enter'],
      })
      const send = (target: EventTarget, code: string, key: string, down: boolean, repeat = false) => {
        const e = new KeyboardEvent(down ? 'keydown' : 'keyup', {
          code,
          key,
          bubbles: true,
          cancelable: true,
          repeat,
        })
        target.dispatchEvent(e)
      }
      const tap = (target: EventTarget, code: string, key: string) => {
        send(target, code, key, true)
        send(target, code, key, false)
      }
      const surface = document.body.appendChild(document.createElement('canvas'))
      const screen = canvas.overlay(surface, { keyboard: captures, command: (id) => sent.push(id) })
      screen.ui.commit([
        {
          kind: 'panel',
          id: 'bag',
          children: [{ kind: 'button', id: 'ok', label: 'OK', command: 'legacy', children: [] }],
        },
      ])
      screen.ui.focus('ok')
      tap(window, 'Space', ' ')
      tap(window, 'KeyW', 'w')
      screen.dispose()
      const draw = (generation: number) => ({
        width: 240,
        height: 80,
        items: [
          {
            key: 'ok',
            x: 0,
            y: 0,
            width: 160,
            height: 40,
            kind: 'control',
            role: 'button',
            name: 'OK',
            action: 'native',
            color: '#fff',
            generation,
          } as UIItem,
        ],
      })
      const native = canvas.mountCanvas(surface, { onEvent: (id) => sent.push(id) })
      native.update(draw(1))
      const button = native.element.querySelector('button')!
      button.focus()
      tap(button, 'Space', ' ')
      tap(button, 'KeyW', 'w')
      send(button, 'Space', ' ', true)
      native.update(draw(2))
      native.update(draw(1))
      send(button, 'Space', ' ', false)
      native.dispose()
      const mapped = canvas.mountCanvas(surface, {
        confirmAction: 'Confirm',
        onEvent: () => sent.push('mapped'),
      })
      mapped.update(draw(1))
      const controlled = mapped.element.querySelector('button')!
      controlled.focus()
      sink = mapped.consume
      for (const invalidate of [false, true]) {
        send(controlled, 'Space', ' ', true)
        if (!invalidate) send(controlled, 'KeyW', 'w', true)
        if (invalidate) {
          mapped.update(draw(2))
          mapped.update(draw(1))
        }
        send(controlled, 'Space', ' ', false)
        if (!invalidate) send(controlled, 'KeyW', 'w', false)
        mapped.consume({ actionId: 'Confirm', phase: 'completed' })
      }
      mapped.dispose()
      const text = dom.mountDOM(document.body, {
        onEvent: (_, e) => {
          if (e.kind === 'commit') sent.push(e.value === '한' ? 'commit' : 'unexpected')
        },
      })
      const form = draw(1)
      form.items[0].role = 'textbox'
      text.update(form)
      const field = text.element.querySelector('input')!
      field.focus()
      field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
      field.value = '한'
      tap(field, 'Space', ' ')
      tap(field, 'Enter', 'Enter')
      field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '한' }))
      field.dispatchEvent(new InputEvent('input', { bubbles: true }))
      tap(field, 'Enter', 'Enter')
      tap(field, 'Enter', 'Enter')
      field.value = '가'
      field.dispatchEvent(new InputEvent('input', { bubbles: true }))
      tap(field, 'Escape', 'Escape')
      tap(field, 'Enter', 'Enter')
      text.dispose()
      captures.close()
      session.close()
      return { sent, triggers, samples: samples.map((s) => [s.sequence, s.channel, s.value]) }
    })
    assert.deepEqual(got.sent, ['legacy', 'native', 'mapped', 'commit'])
    assert.deepEqual(got.triggers, ['Walk', 'Walk', 'Confirm', 'Walk', 'Confirm'])
    assert.deepEqual(
      got.samples,
      [
        ['KeyW', true],
        ['KeyW', false],
        ['KeyW', true],
        ['KeyW', false],
        ['Space', true],
        ['KeyW', true],
        ['Space', false],
        ['KeyW', false],
        ['Space', true],
        ['Space', false],
      ].map(([code, value], i) => [i + 1, 'keyboard.' + code, value]),
    )
  },
)

test(
  'I02 · the training adapter preserves both presses and clears the next request',
  onlyBrowser,
  async () => {
    const got = await run(false, () => {
      const { controls } = (window as unknown as { api: BrowserAPI }).api
      let now = 0
      const owner = controls.openControls(
        1,
        () => now,
        () => {},
      )
      try {
        for (const [i, at] of [1000, 3000, 5000, 7000].entries()) {
          now = at
          window.dispatchEvent(
            new KeyboardEvent(i % 2 ? 'keyup' : 'keydown', {
              code: 'Space',
              key: ' ',
              cancelable: true,
            }),
          )
        }
        return [10000, 20000].map((at) => {
          const { keys, jumpRequests } = owner.read(at)
          return { jump: keys.jump, jumpRequests }
        })
      } finally {
        owner.close()
      }
    })
    assert.deepEqual(got, [
      { jump: true, jumpRequests: [2, 5] },
      { jump: false, jumpRequests: [] },
    ])
  },
)

test(
  'I02/I09 · training keeps both jump causes in one 100 Hz request and returns W release to the player',
  trainingGame,
  async () => {
    const got = await run(true, async () => {
      const { canvas, view } = (window as unknown as { api: BrowserAPI }).api
      let t = 0
      let frame: FrameRequestCallback
      performance.now = () => t
      window.requestAnimationFrame = (f) => ((frame = f), 1)
      Object.defineProperty(HTMLCanvasElement.prototype, 'requestPointerLock', { value: undefined })
      const observations: InputObservation[] = []
      const end = await view.mountProvingGround(document.body, (tick) => observations.push(tick))
      document.querySelector<HTMLButtonElement>('.pg-play button')!.click()
      frame!((t = 20))
      observations.length = 0
      const send = (down: boolean, code: string, target: EventTarget = window) => {
        target.dispatchEvent(
          new KeyboardEvent(down ? 'keydown' : 'keyup', {
            code,
            key: code === 'Space' ? ' ' : 'w',
            cancelable: true,
            bubbles: true,
          }),
        )
      }
      for (const [i, at] of [1, 3, 5, 7].entries()) {
        t = 20 + at
        send(i % 2 === 0, 'Space')
      }
      frame!((t = 36))
      const c = document.body.appendChild(document.createElement('canvas'))
      const h = canvas.mountCanvas(c)
      h.update({
        width: 240,
        height: 80,
        items: [
          {
            key: 'x',
            x: 0,
            y: 0,
            width: 160,
            height: 40,
            kind: 'control',
            role: 'button',
            name: 'OK',
            action: 'Confirm',
            color: '#fff',
          },
        ],
      })
      send(true, 'KeyW')
      frame!((t = 46))
      const button = h.element.querySelector('button')!
      button.focus()
      send(false, 'KeyW', button)
      frame!((t = 56))
      h.dispose()
      end()
      return observations
    })
    assert.deepEqual(
      got[0].events.map((e) => [e.phase, e.atUs]),
      [
        ['started', 21000],
        ['triggered', 21000],
        ['completed', 23000],
        ['started', 25000],
        ['triggered', 25000],
        ['completed', 27000],
      ],
    )
    assert.deepEqual(got[0].jumpRequests, [2, 5])
    assert.deepEqual(
      got.map((t) => t.tookOff),
      [true, false, false],
    )
    assert.deepEqual(
      got.slice(1).map((t) => t.events.at(-1)?.after),
      [
        [0, 1],
        [0, 0],
      ],
    )
  },
)

test(
  'I09 · a captured drag is canceled once on A → B → A even when the pointer returns',
  onlyBrowser,
  async () => {
    const got = await run(
      false,
      () => ({ ...document.body.dataset }),
      async (page) => {
        await page.evaluate(() => {
          const { dom } = (window as unknown as { api: BrowserAPI }).api
          const host = dom.mountDOM(document.body, {
            onEvent: (_, event) => {
              document.body.dataset.event = event.kind
            },
          })
          const draw = (generation: number) =>
            host.update({
              width: 240,
              height: 80,
              items: [
                {
                  kind: 'control',
                  role: 'button',
                  key: 'item',
                  name: 'Item',
                  action: 'use',
                  color: '#fff',
                  x: 0,
                  y: 0,
                  width: 180,
                  height: 40,
                  generation,
                  draggable: true,
                },
              ],
            })
          draw(1)
          const button = host.element.querySelector('button')!
          button.addEventListener(
            'gotpointercapture',
            () => {
              draw(2)
              document.body.dataset.afterChange = String(host.metrics.capturesCanceled)
              draw(1)
            },
            { once: true },
          )
          document.addEventListener(
            'pointerup',
            () => {
              document.body.dataset.afterUp = String(host.metrics.capturesCanceled)
            },
            { capture: true },
          )
        })
        await page.getByRole('button', { name: 'Item' }).hover()
        await page.mouse.down()
        await page.mouse.move(40, 30)
        await page.mouse.up()
      },
    )
    assert.deepEqual(got, { afterChange: '1', afterUp: '1' })
  },
)

test(
  'I20 · Chrome composition commits once to the focused field and leaves no text in the input session',
  onlyBrowser,
  async () => {
    type Probe = Window & {
      api: BrowserAPI
      finish: () => {
        events: string[]
        committed: boolean
        leaked: boolean
        submitted: number
        composed: boolean
      }
    }
    const got = await run(
      false,
      () => (window as unknown as Probe).finish(),
      async (page) => {
        await page.evaluate(() => {
          const target = window as unknown as Probe
          const { dom, keyboard, input } = target.api
          const plan = input.compile(
            input.define({
              actions: [input.action('Jump', { type: 'boolean' })],
              contexts: [
                input.context('Game', { mappings: [input.bind('jump', 'keyboard.Space', 'Jump')] }),
              ],
            }),
          )
          if (!plan.ok) throw Error(plan.error.code)
          const result = input.open(plan.value, { trace: true, record: true })
          if (!result.ok) throw Error(result.error.code)
          const s = result.value
          let submitted = 0,
            composed = false
          const handler = keyboard.connect({
            target: window,
            channels: ['keyboard.Space', 'keyboard.Enter', 'keyboard.KeyG'],
            emit: (sample) => {
              submitted++
              const receipt = s.submit(sample)
              if (receipt.ok) s.advance(sample.atUs)
            },
          })
          const events: string[] = [],
            commits: unknown[] = []
          const text = dom.mountDOM(document.body, {
            onEvent: (_, event) => {
              if (event.kind === 'commit') commits.push(event.value)
            },
          })
          text.update({
            width: 240,
            height: 80,
            items: [
              {
                key: 'chat',
                x: 0,
                y: 0,
                width: 160,
                height: 40,
                kind: 'control',
                role: 'textbox',
                name: 'Chat',
                action: 'submit',
                color: '#fff',
                generation: 1,
              } as UIItem,
            ],
          })
          const field = text.element.querySelector('input')!
          // CDP drives Blink's editor. Its events don't attest to a physical OS keyboard.
          field.addEventListener('input', () => {
            if (field.value === 'ㅎ') composed = true
          })
          for (const type of ['compositionstart', 'compositionend'])
            field.addEventListener(type, () => events.push(type))
          field.focus()
          target.finish = () => {
            const snapshot = s.snapshot()
            if (!snapshot.ok) throw Error(snapshot.error.code)
            const exported = JSON.stringify([snapshot.value, s.recording(), s.trace(), s.metrics()])
            handler.close()
            text.dispose()
            s.close()
            return {
              events,
              committed: commits.length === 1 && commits[0] === '한',
              composed,
              submitted,
              leaked: /한|ㅎ|keyboard.KeyG/.test(exported),
            }
          }
        })
        const driver = await page.context().newCDPSession(page)
        try {
          const compose = (text: string) =>
            driver.send('Input.imeSetComposition', {
              text,
              selectionStart: text.length,
              selectionEnd: text.length,
            })
          await compose('ㅎ')
          await compose('한')
          await driver.send('Input.insertText', { text: '한' })
          await page.keyboard.press('Enter')
          await page.keyboard.press('Enter')
          await compose('ㅎ')
          await compose('')
          await page.keyboard.press('Escape')
        } finally {
          await driver.detach()
        }
      },
    )
    assert.deepEqual(got, {
      events: ['compositionstart', 'compositionend', 'compositionstart', 'compositionend'],
      committed: true,
      composed: true,
      submitted: 0,
      leaked: false,
    })
  },
)

test(
  'I02 · distinguish raw edges, jump requests, takeoffs and the first landing goal',
  trainingGame,
  async () => {
    const rows = await run(true, () => {
      const { controls, game } = (window as unknown as { api: BrowserAPI }).api
      return [[1, 3, 5, 7], [1, 1, 1, 1], [], [1, 3, 17, 19], [0, 1]].map((times, i) => {
        const g = game.createGame()
        let now = 0
        const owner = controls.openControls(
          i + 1,
          () => now,
          () => {},
        )
        const requests: number[][] = []
        let takeoffs = 0,
          goal = 0,
          cursor = 0
        try {
          g.step()
          g.step()
          for (let tick = 1; tick <= 72; tick++) {
            while (cursor < times.length && times[cursor] <= tick * 10) {
              now = times[cursor] * 1000
              window.dispatchEvent(
                new KeyboardEvent(cursor++ % 2 ? 'keyup' : 'keydown', {
                  code: 'Space',
                  key: ' ',
                  cancelable: true,
                }),
              )
            }
            now = tick * 10000
            const { keys, jumpRequests } = owner.read(now)
            if (tick <= 3) requests.push(jumpRequests)
            const airborne = g.state.p.jumped
            g.step(keys)
            if (!airborne && g.state.p.jumped) takeoffs++
            if (!goal && g.state.facts.includes('Jump')) goal = tick
          }
          return { requests, takeoffs, goal }
        } finally {
          owner.close()
          g.dispose()
        }
      })
    })
    assert.deepEqual(rows, [
      { requests: [[2, 5], [], []], takeoffs: 1, goal: 69 },
      { requests: [[2, 5], [], []], takeoffs: 1, goal: 69 },
      { requests: [[], [], []], takeoffs: 0, goal: 0 },
      { requests: [[2], [5], []], takeoffs: 1, goal: 69 },
      { requests: [[2], [], []], takeoffs: 1, goal: 69 },
    ])
  },
)
