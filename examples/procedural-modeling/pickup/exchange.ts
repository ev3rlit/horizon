// Load the other host's download, follow the rear rubber to its nested recipe,
// and deliver a new package. Keep each direction in a fresh browser profile.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { session } from './browser'
import { loadPickup } from './declarative'
import { read } from './parameters'
import { projectElement } from '../../../packages/engine/src/modeling/project-output'

const incoming = resolve(process.argv[5])
const packet = (path: string) => loadPickup(readFileSync(path, 'utf8'))
const before = await packet(incoming)
const original = before.source.root.values.bedLength
const stations = (plan: typeof before) =>
  plan.source.modules['tyre.json'].functions!.formTyre.let!.stationCount
const count = stations(before)
assert.ok(count === 56 || count === 48)
const target = count === 56 ? 48 : 56
assert.ok([1820, 1910, 2080].includes(original))

await session(process.argv.slice(2), async ({ page, click, snap, step, waitPhase, folder, host }) => {
  await page.locator('input[type=file]').setInputFiles(incoming)
  await waitPhase('settled', original, 55000)
  await click('측면')
  await waitPhase('settled', original)
  const box = await page.locator('.tp-stage canvas').boundingBox()
  assert.ok(box)
  // The captured side camera is fixed. The tyre moves 1 mm per mm of load box.
  const u = 0.3098 - (original - 1580) * 0.0001368
  await page.mouse.click(box.x + box.width * u, box.y + box.height * 0.5 + box.width * 0.1164)
  await page.locator('.tp-source b').waitFor()
  assert.match(await page.locator('.tp-source b').innerText(), /타이어/)
  if (host === 'editor') {
    await page.locator('.tp-source summary').click()
    const loc = await page.locator('.tp-source').innerText()
    assert.match(loc, /wheel_rubberRearR/)
    assert.match(loc, /tyre\.json/)
    assert.match(loc, /values\.bedLength/)
  }
  await snap('rear-tyre')
  await click('모듈 원본 편집')
  assert.equal(await page.getByLabel('선언 파일').inputValue(), 'tyre.json')
  await click('트레드 수')
  const textarea = page.getByLabel('선언 원본')
  assert.equal(
    await textarea.evaluate((el) => {
      const e = el as HTMLTextAreaElement
      return e.value.slice(e.selectionStart, e.selectionEnd)
    }),
    String(count),
  )
  await snap('source')
  await page.keyboard.insertText(String(target))
  await click('검사 후 적용')
  await page.locator('.tp-module').waitFor({ state: 'hidden' })
  await waitPhase('settled', original)
  await snap('revised')
  const direct = page.getByRole('spinbutton', { name: '적재함 길이 직접 입력' })
  const next = original === 2080 ? 1820 : 2080
  await direct.fill(String(next))
  await direct.press('Enter')
  await waitPhase('settled', next)
  await click('실행 취소')
  await waitPhase('drawn', original)
  await click('다시 실행')
  await waitPhase('settled', next)
  const download = page.waitForEvent('download')
  await click('JSON 파일 저장')
  const output = join(folder, 'changed.model.json')
  await (await download).saveAs(output)
  await snap('sent')
  step('sentValues', { from: before.source.digest, original, count, next, target })
})
const after = await packet(join(resolve(process.argv[4]), 'changed.model.json'))
assert.equal(stations(after), target)
assert.deepEqual(after.source.root.values, {
  ...before.source.root.values,
  bedLength: original === 2080 ? 1820 : 2080,
})
const wheels = (plan: typeof before) => {
  const model = read(plan.evaluate(plan.source.root.values, false))
  const tread = model.artifact.meshes.find((m) => m.id === 'wheel_tread')!
  assert.equal(model.artifact.instances.filter((i) => i.mesh === tread).length, 4)
  // A tread layer also contains revolved ribs. Count actual block origins only.
  const blocks = new Set<number>()
  for (let i = 0; i < tread.indices.length / 3; i++) {
    const origin = projectElement(tread, i)!
    if (origin.key[0] === 'tyre.json' && origin.triangle === 0) blocks.add(Number(origin.key.at(-1)))
  }
  return blocks.size
}
assert.equal(wheels(before), 7 * count)
assert.equal(wheels(after), 7 * target)
console.log('Verified 4 placements of shared tread geometry', 7 * count, '->', 7 * target)
