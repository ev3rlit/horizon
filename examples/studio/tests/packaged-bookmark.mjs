// Compare a direct jump in a fresh packaged Player with an independent
// render by the application-free sequence host. Reject changes in binary.
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { sha, number } from '../scripts/sequence/store.mjs'
import { desktop, packagedHash } from '../../../tests/desktop.mjs'
import { compare } from '../../../tests/pixels.mjs'

export async function packagedBookmark({ world, path, sequence, stop, original, dir, report }) {
  const { frame, id } = stop
  const { width, height } = sequence.settings
  const name = number(frame) + '.png'
  const args = ['--player', '--open=' + path, '--bookmark=' + id, '--gate']
  if (sequence.host.device.api === 'WebGL 2') args.push('--webgl')
  await desktop(args, async ({ app, page, size, capture }) => {
    const archive = await packagedHash(app)
    report.archive ??= archive
    assert.equal(archive, report.archive)
    page.setDefaultTimeout(90000)
    await size(width, height + 100)
    await page.waitForFunction(
      (name) => document.title === 'Everlight Player · ' + name || !document.querySelector('#error').hidden,
      world.name,
    )
    assert.equal(await page.locator('#error').innerText(), '')
    await page.waitForFunction(
      ([w, h]) => {
        const c = document.querySelector('canvas')
        return c.width === w && c.height === h
      },
      [width, height],
    )
    await page.keyboard.press('i')
    await page
      .locator('#hud')
      .filter({ hasText: new RegExp('#' + frame + '(?:\\s|$)') })
      .waitFor()
    const pixels = await capture(join(dir, name))
    const stats = compare(original, pixels)
    report.checks.push({ frame, id, source: sha(original), player: sha(pixels), ...stats })
    console.log(id, '#' + frame, stats.mean, stats.p99, stats.max)
  })
}
