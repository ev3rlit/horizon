import { _electron } from 'playwright'
import electron from 'electron'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'

// Playwright's default Electron loader supplies its own Chromium flags. Use
// an explicit executable for both ASAR and standalone and opt into sandboxing.
export async function launch(args, binary) {
  const software = process.env.SOFTWARE_GPU === '1'
  if (software && process.env.NATIVE_GPU === '1')
    throw new Error('실기 검사에 소프트웨어 모드를 사용할 수 없습니다.')
  const app = await _electron.launch({
    chromiumSandbox: true,
    executablePath: binary ? resolve(binary) : electron,
    args: [...args, ...(software ? ['--software'] : [])],
    timeout: 60000,
  })
  try {
    const flags = await app.evaluate(({ app }) => ({
      sandboxOff: app.commandLine.hasSwitch('no-sandbox'),
      unsafe:
        app.commandLine.hasSwitch('enable-unsafe-swiftshader') ||
        app.commandLine.hasSwitch('enable-unsafe-webgpu'),
      angle: app.commandLine.getSwitchValue('use-angle'),
    }))
    assert.ok(!flags.sandboxOff && !flags.unsafe)
    if (software) assert.equal(flags.angle, 'swiftshader')
    return app
  } catch (e) {
    await app.close()
    throw e
  }
}
