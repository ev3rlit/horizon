import assert from 'node:assert/strict'
import { join } from 'node:path'
import { run, settle, root } from './launch.mjs'
import { download } from './actions.mjs'

// Both views publish into 2D backing stores. Compare every RGBA byte before
// CSS sizing, board zoom, subpixel rounding or neighboring overlays affect it.
async function pixels(canvas, size) {
  const data = await canvas.evaluate(
    (el) => el.getContext('2d').getImageData(0, 0, el.width, el.height).data,
  )
  assert.equal(data.length, size * size * 4)
  assert.ok(
    data.some((value, i) => i % 4 === 3 && value > 0),
    'No material pixels were painted',
  )
  return data
}

async function check() {
  await run(async ({ open, dir }) => {
    const page = await open(1530, 980, '&sample=materials')
    const panel = (mode) => page.locator('[data-material="' + mode + '"]')
    const tab = async (name) => page.getByRole('tab', { name, exact: true }).click()
    const ready2D = async (digest) => {
      const screen = panel('preview').locator(
        '[data-resolution="112"]' + (digest ? '[data-digest="' + digest + '"]' : '[data-digest]'),
      )
      await screen.waitFor({ timeout: 90000 })
      // The preview canvas is painted in a React effect after the frame is bound.
      await settle(page)
      return screen.getAttribute('data-digest')
    }
    const originalDigest = await ready2D()
    assert.ok(originalDigest)
    const canvas = panel('preview').getByLabel('2D 표면')
    await canvas.waitFor()
    await page.getByRole('button', { name: /paint.*tone/ }).click()
    const field = page.getByLabel('gain', { exact: true })
    assert.equal(await field.inputValue(), '0.9')
    const board = page.locator('.page-layout > .board')
    const plane = board.locator(':scope > .plane')
    assert.equal(await panel('graph').count(), 0)
    assert.equal(await page.locator('.mt-board,.mt-map').count(), 0)
    assert.equal(await plane.locator(':scope > [data-node]').count(), 5)
    const lines = plane.locator(':scope > .mt-lines')
    assert.ok((await lines.locator('path').count()) >= 4)
    const original = await pixels(canvas, 112)
    await field.fill('1.2')
    await field.press('Enter')
    await panel('library').getByRole('alert').waitFor()
    await ready2D(originalDigest)
    assert.deepEqual(await pixels(canvas, 112), original)
    await field.fill('0.32')
    await field.press('Enter')
    const compare = page.getByLabel('이전 판과 비교')
    await page.waitForFunction(
      () => document.querySelector('[aria-label="이전 판과 비교"]')?.disabled === false,
    )
    const editedDigest = await ready2D()
    assert.notEqual(editedDigest, originalDigest)
    const edited = await pixels(canvas, 112)
    assert.notDeepEqual(edited, original)
    await compare.click()
    await ready2D(originalDigest)
    assert.deepEqual(await pixels(canvas, 112), original)
    await compare.click()
    await ready2D(editedDigest)
    assert.deepEqual(await pixels(canvas, 112), edited)
    await page.screenshot({ path: join(dir, 'material.png') })
    await tab('머티리얼 선언')
    const saved = await download(page, dir, page.getByLabel('원본 사본 저장'), 'new.json')
    assert.equal(saved.program.compose[1].options.body.compose[2].options.gain, 0.32)
    await tab('함수 라이브러리')
    await page.getByLabel('이전 판 적용').click()
    await page.waitForFunction(() => document.querySelector('[aria-label="gain"]')?.value === '0.9')
    await ready2D(originalDigest)
    assert.deepEqual(await pixels(canvas, 112), original)
    await page.getByLabel('표면 채널').selectOption('normal')
    await ready2D(originalDigest)
    assert.notDeepEqual(await pixels(canvas, 112), original)
    await page.getByLabel('머티리얼 예제').selectOption('peeling')
    const finish = page.getByLabel('편집할 마감')
    await finish.waitFor()
    await page.getByRole('button', { name: /damage.*spall/ }).click()
    await page.getByLabel('amount', { exact: true }).fill('0')
    await page.getByLabel('amount', { exact: true }).press('Enter')
    await page.waitForFunction(
      () => document.querySelector('[aria-label="이전 판과 비교"]')?.disabled === false,
    )
    await finish.selectOption('steel')
    await page.waitForFunction(
      () =>
        document.querySelector('[aria-label="편집할 마감"]')?.value === 'steel' &&
        document.querySelector('[aria-label="amount"]')?.value === '1',
    )
    await finish.selectOption('concrete')
    await page.waitForFunction(
      () =>
        document.querySelector('[aria-label="편집할 마감"]')?.value === 'concrete' &&
        document.querySelector('[aria-label="amount"]')?.value === '0',
    )
    await page.getByLabel('머티리얼 예제').selectOption('brick')
    await plane.locator('[data-node="base"]').waitFor()
    await page.waitForFunction(() =>
      document.querySelector('[data-material="preview"] small')?.textContent?.includes('brick'),
    )
    await ready2D()
    if (process.env.MATERIAL_GL === '1') {
      await tab('3D 뷰포트')
      const stage = page.getByLabel('3D 표면')
      const ready = async (light) => {
        // The old light can still be ready until the new render effect starts.
        await settle(page)
        await page.waitForFunction(
          (expected) =>
            document.querySelector('[aria-label="3D 조명"]')?.value === expected &&
            document.querySelector('[aria-label="3D 표면"]')?.dataset.ready === 'true',
          light,
          { timeout: 90000 },
        )
        return pixels(stage, 384)
      }
      const first = await ready('studio')
      await page.getByLabel('3D 조명').selectOption('side')
      assert.notDeepEqual(await ready('side'), first)
      await page.screenshot({ path: join(dir, 'lighting.png') })
      await page.getByLabel('3D 조명').selectOption('studio')
      assert.deepEqual(await ready('studio'), first)
    }
    await tab('표면 미리보기')
    await page.getByLabel('머티리얼 예제').selectOption('empty')
    await plane.getByText('첫 함수를 추가하세요').waitFor()
    async function add(use) {
      await panel('library').getByLabel('함수 검색').fill(use)
      await panel('library')
        .getByLabel(use + ' 추가', { exact: true })
        .click()
    }
    await add('brick@1')
    const brick = await plane.locator('[data-node]').first().getAttribute('data-node')
    const width = panel('inspector').getByLabel('widthM', { exact: true })
    await width.fill('0.32')
    await width.press('Enter')
    await add('crack@1')
    await add('moss@1')
    await plane.getByLabel('crack 출력 mask', { exact: true }).click()
    await plane.getByLabel('moss 입력 mask', { exact: true }).click()
    await add('wet@1')
    await tab('노드 미리보기')
    await panel('node').getByLabel('관찰할 출력').selectOption('crack/mask')
    await panel('node').getByLabel('2D 표면').waitFor()
    await tab('표면 미리보기')
    await ready2D()
    const graph = await download(page, dir, page.getByLabel('그래프 사본 저장'), 'authored.json')
    const created = graph.source.program.compose[1].options
    assert.equal(created.body.compose.find((c) => c.options.as === brick).options.widthM, 0.32)
    assert.deepEqual(created.body.compose.find((c) => c.use === 'moss@1').options.mask, {
      ref: 'crack',
      port: 'mask',
    })
    assert.equal(created.out.ref, 'wet')
    await panel('preview').getByLabel('표면 채널').selectOption('color')
    await panel('library').getByLabel('함수 검색').fill('')
    await settle(page)
    await ready2D()
    await page.screenshot({ path: join(dir, 'authoring.png') })
    await tab('머티리얼 자산')
    await panel('assets').getByLabel('머티리얼 경로').fill('벽/갈라진 벽돌')
    await panel('assets').getByRole('button', { name: '등록', exact: true }).click()
    const desk = await download(
      page,
      dir,
      panel('assets').getByText('자산 포함 작업공간 저장'),
      'workspace.json',
    )
    assert.deepEqual(JSON.parse(desk.notes.materials[0].data).file, graph)
    const more = (mode) => panel('assets').getByLabel('제작 도구 열기').selectOption(mode)
    await more('slots')
    await panel('slots').getByLabel('미리보기 형상').selectOption('building')
    await panel('slots').getByLabel('메시 표면 선택').click()
    await panel('slots').getByText('파트에 할당', { exact: true }).click()
    const model = await download(
      page,
      dir,
      panel('slots').getByText('형상·할당·브러시 저장'),
      'facade.json',
    )
    assert.equal(model.shape, 'building')
    const slots = Object.fromEntries(model.slots)
    assert.deepEqual(Object.keys(slots).sort(), ['*', String(model.pick.part)].sort())
    assert.equal(model.sources[slots[model.pick.part]].path, '벽/갈라진 벽돌')
    assert.deepEqual(model.sources[slots[model.pick.part]].file, graph)
    await panel('slots').getByText('빈 창·창틀·기단에 예제 재질 채우기').click()
    const furnished = await download(
      page,
      dir,
      panel('slots').getByText('형상·할당·브러시 저장'),
      'furnished.json',
    )
    assert.ok(furnished.sources.length >= 5)
    assert.equal(
      furnished.sources[Object.fromEntries(furnished.slots)[model.pick.part]].path,
      '벽/갈라진 벽돌',
    )
    await settle(page)
    await page.screenshot({ path: join(dir, 'facade.png') })
    await panel('slots').getByText('원본 함수 찾기').click()
    await plane.locator('[data-node="wet"].active').waitFor()
    await page.getByRole('button', { name: '전체 배치 맞춤', exact: true }).click()
    await panel('assets').getByLabel('머티리얼 예제').selectOption('moss')
    await plane.locator('[data-node="growth"]').waitFor()
    await more('assistant')
    await panel('assistant')
      .getByLabel('변경안 파일')
      .setInputFiles(join(root, 'examples/rendering/materials/winter-wall.proposal.json'))
    await panel('assistant').getByRole('button', { name: '변경 검토', exact: true }).click()
    await panel('review').getByRole('button', { name: '변경 적용', exact: true }).click()
    await tab('표면 합성')
    await plane.locator('[data-node="snowCap"]').waitFor()
    await panel('assets').getByLabel('이전 판 적용').click()
    await plane.locator('[data-node="snowCap"]').waitFor({ state: 'detached' })
    await page.setViewportSize({ width: 390, height: 800 })
    await page.screenshot({ path: join(dir, 'mobile.png') })
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  })
}
if (process.env.MATERIAL_GL === '1') {
  const { withGpuLock } = await import('../../rendering/tools/gpu-guard.ts')
  await withGpuLock(check)
} else await check()
