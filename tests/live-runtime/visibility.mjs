import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'

// Playwright normally forces focus on every tab. Leave one real Chrome context
// unmanaged so that the browser, not the test driver, determines its visibility.
export async function visibilityTrial({ browser, page, read, url }, edit) {
  const { view: primary } = (await read()).views[0]
  const driver = await page.context().newCDPSession(page)
  await driver.send('Emulation.setFocusEmulationEnabled', { enabled: false })
  const control = await browser.newBrowserCDPSession()
  const context = await control.send('Target.createBrowserContext', { disposeOnDetach: true })
  const open = (location, newWindow) =>
    control.send('Target.createTarget', { ...context, url: location, newWindow })
  const until = async (label, test) => {
    const end = performance.now() + 40000
    while (!(await test())) {
      if (performance.now() > end) throw Error('Chrome visibility: ' + label)
      await delay(75)
    }
  }
  const secondary = async () => (await read()).views.find((v) => v.view !== primary)
  try {
    const target = await open(url, true)
    const { sessionId } = await control.send('Target.attachToTarget', { ...target, flatten: false })
    let id = 0
    const state = async () => {
      const { promise, resolve, reject } = Promise.withResolvers()
      const number = ++id
      function receive(event) {
        if (event.sessionId !== sessionId) return
        const data = JSON.parse(event.message)
        if (data.id === number) resolve(data.result?.result.value)
      }
      control.on('Target.receivedMessageFromTarget', receive)
      const timer = setTimeout(() => reject(Error('Chrome did not report visibility')), 4500)
      try {
        await control.send('Target.sendMessageToTarget', {
          sessionId,
          message: JSON.stringify({
            id: number,
            method: 'Runtime.evaluate',
            params: { expression: 'document.visibilityState', returnByValue: true },
          }),
        })
        return await promise
      } finally {
        clearTimeout(timer)
        control.off('Target.receivedMessageFromTarget', receive)
      }
    }
    await until('initial frame', async () => (await secondary())?.revision === null)
    assert.equal(await state(), 'visible')
    const other = await open('about:blank', false)
    await control.send('Target.activateTarget', other)
    await until('background tab', async () => (await state()) === 'hidden')
    const focus = await page.evaluate(() => [document.hasFocus(), document.visibilityState])
    console.log('background tab hidden, other viewport', focus)
    assert.deepEqual(focus, [false, 'visible'])
    await edit()
    await until(
      'foreground viewport',
      async () => (await read()).views.find((v) => v.view === primary)?.revision === 1,
    )
    assert.equal(await state(), 'hidden')
    assert.equal((await secondary()).revision, null)
    await control.send('Target.closeTarget', other)
    await control.send('Target.activateTarget', target)
    await until('visible tab', async () => (await state()) === 'visible')
    await until('catch up', async () => (await secondary())?.revision === 1)
    console.log('visible again at latest revision 1')
  } finally {
    await control.send('Target.disposeBrowserContext', context)
    await control.detach()
    await page.bringToFront()
    await driver.detach()
  }
  await until('released browser grant', async () => !(await secondary()))
}
