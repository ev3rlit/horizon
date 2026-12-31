import assert from 'node:assert/strict'

// Used from the same browser and fullscreen session as the ordinary gallery.
export async function checkScans(page, select, click, api) {
  const canvas = page.locator('#screen canvas')
  const wait = async (policy, edit = false) => {
    await page.waitForFunction(
      ([policy, edit]) => {
        const c = document.querySelector('#screen canvas')
        return (
          !!document.body.dataset.error ||
          (c?.dataset.policy === policy && c.dataset.edit === String(edit))
        )
      },
      [policy, edit],
    )
    assert.equal(await page.locator('body').getAttribute('data-error'), null)
    assert.equal(await canvas.getAttribute('data-api'), api)
  }
  const size = () => canvas.evaluate((c) => [c.width, c.height, getComputedStyle(c).objectFit])
  await select(page, 'D25')
  await wait('virtual')
  assert.deepEqual(await size(), [1280, 1920, 'contain'])
  await click(page, '#pause')
  await click(page, '#actions')
  await click(page, '#controls [aria-label="스캔 끄기"]')
  await wait('virtual', true)
  await click(page, '#controls [aria-label="스캔 끄기"]')
  await wait('virtual')
  await click(page, '#controls [aria-label="직접광"]')
  await wait('direct')
  await click(page, '#next')
  await page.waitForSelector('body[data-demo="D26"]')
  await wait('direct')
  assert.deepEqual(await size(), [2582, 1080, 'contain'])
  assert.equal(new URL(page.url()).searchParams.get('renderer'), 'direct')
  await page.keyboard.press('Digit3')
  await wait('hybrid')
  await page.keyboard.press('Digit1')
  await wait('virtual')
  await page.keyboard.press('Digit4')
  await wait('virtual', true)
  await page.keyboard.press('Digit4')
  await wait('virtual')
  await page.keyboard.press('PageUp')
  await page.waitForSelector('body[data-demo="D25"]')
  await wait('virtual')
  await select(page, 'D26')
  await wait('virtual')
}
