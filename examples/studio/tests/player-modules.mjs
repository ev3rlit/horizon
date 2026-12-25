import assert from 'node:assert/strict'

// Electron file: entries may be absent from Resource Timing. Inspect V8's
// parsed modules and require a positive Player match in both configurations.
export async function checkPlayerModules(page, withHud) {
  const scripts = new Set()
  const debug = await page.context().newCDPSession(page)
  try {
    debug.on('Debugger.scriptParsed', ({ url }) => {
      if (url.includes('/assets/') && url.endsWith('.js')) scripts.add(url.split('/').at(-1))
    })
    await debug.send('Debugger.enable')
    const list = [...scripts].sort()
    const loaded = (name) => list.some((file) => file.startsWith(name + '-'))
    assert.ok(loaded('player'), list.join(', '))
    assert.equal(loaded('studio'), false)
    assert.equal(loaded('game-hud'), withHud === true, list.join(', '))
    assert.equal(loaded('impact'), withHud === 'impact', list.join(', '))
    assert.equal(loaded('jsx-runtime'), !!withHud, list.join(', '))
    return list
  } finally {
    await debug.detach()
  }
}
