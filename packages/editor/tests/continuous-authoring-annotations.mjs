import assert from 'node:assert/strict'
import { join } from 'node:path'
import { PNG } from 'pngjs'
import { withGpuLock } from '../../rendering/tools/gpu-guard.ts'
import { run } from './launch.mjs'

const gestures = [
  ['면 선택', 'select', [[880.5 / 1280, 440.5 / 720]], '동관 오른쪽 기둥'],
  [
    '펜',
    'pen',
    [
      [0.12, 0.24],
      [0.17, 0.18],
      [0.21, 0.29],
      [0.23, 0.22],
    ],
    '이 부분을 다듬어 주세요',
  ],
  [
    '화살표',
    'arrow',
    [
      [0.32, 0.24],
      [0.46, 0.38],
    ],
    '진입 방향',
  ],
  [
    '원',
    'ellipse',
    [
      [0.53, 0.16],
      [0.64, 0.29],
    ],
    '문틀 상단',
  ],
  [
    '영역',
    'region',
    [
      [0.76, 0.19],
      [0.86, 0.34],
    ],
    '오른쪽 표지',
  ],
  ['댓글', 'comment', [[0.45, 0.62]], '운반대를 밀어 보세요'],
  [
    '성능',
    'performance',
    [
      [0.18, 0.51],
      [0.3, 0.66],
    ],
    '이 구간의 성능 확인',
  ],
]

await withGpuLock(() =>
  run(async ({ open, dir, save }) => {
    const page = await open(1440, 940, '&project=open')
    const entry = page.getByRole('link', { name: '연속 월드 저작' })
    if (process.env.GL) await entry.evaluate((a) => (a.href += '?gl'))
    await entry.click()
    const button = (name) => page.getByRole('button', { name, exact: true })
    const capture = (name) => page.screenshot({ path: join(dir, name + '.png') })
    const stage = page.locator('canvas[data-branch=A][data-ready=true]')
    const host = page.getByTestId('authoring')
    await stage.waitFor({ timeout: 60000 })
    page.setDefaultTimeout(9000)
    const backend = await stage.getAttribute('data-backend')
    assert.equal(backend, process.env.GL ? 'WebGL 2' : 'WebGPU')
    const initial = await host.evaluate((el) => ({ ...el.dataset }))
    await button('전체 작업 공간').waitFor()
    const camera = []
    const box = await stage.boundingBox()
    let previous
    const recordView = async (name) => {
      if (previous)
        await page.waitForFunction(
          (serial) => {
            const canvas = document.querySelector('canvas[data-branch=A][data-ready=true]')
            return canvas && Number(canvas.dataset.serial) > serial
          },
          Number(camera.at(-1).serial),
        )
      const data = await stage.evaluate((canvas) => ({ ...canvas.dataset }))
      assert.equal(data.scene, name === 'front' ? 'passage' : 'atrium')
      const current = PNG.sync.read(await capture(name))
      let changed = 0
      if (previous) {
        for (let y = Math.ceil(box.y + 20); y < box.y + box.height - 20; y += 4) {
          for (let x = Math.ceil(box.x + 20); x < box.x + box.width - 20; x += 4) {
            const offset = 4 * (y * current.width + x)
            if (current.data.readUInt32LE(offset) !== previous.data.readUInt32LE(offset)) changed++
          }
        }
        assert.ok(changed > 500, name + ' did not change the rendered scene')
      }
      previous = current
      camera.push({ name, ...data, changed })
    }
    await page.locator('[data-scene="atrium"]').first().waitFor()
    await recordView('play')
    const center = [box.x + box.width / 2, box.y + box.height / 2]
    await page.mouse.move(...center)
    await page.mouse.down({ button: 'right' })
    await page.mouse.move(center[0] + 120, center[1] + 32, { steps: 8 })
    await page.mouse.up({ button: 'right' })
    await recordView('orbit')
    await page.mouse.wheel(0, -160)
    await recordView('zoom')
    assert.equal(await page.getByRole('dialog').count(), 0)
    await button('운반대 시험').click()
    await recordView('front')
    const marks = []
    for (const [name, kind, points, message] of gestures) {
      if ((await button(name).getAttribute('aria-pressed')) !== 'true') await button(name).click()
      if (kind === 'pen') {
        await button('표시 색상').click()
        await button('민트').click()
      }
      const box = await stage.boundingBox()
      const [start, ...tail] = points.map(([u, v]) => [box.x + u * box.width, box.y + v * box.height])
      await page.mouse.move(...start)
      await page.mouse.down()
      for (const point of tail) await page.mouse.move(...point, { steps: 7 })
      await page.mouse.up()
      const input = page.getByLabel('의견', { exact: true })
      await input.fill(message)
      if (kind === 'select' || kind === 'performance') await capture('compose-' + kind)
      if (kind === 'comment') await input.press('Enter')
      else await button('의견 저장').click()
      const id = 'f' + (marks.length + 1)
      const mark = page.locator('.ca-mark[data-feedback=' + id + ']')
      await mark.waitFor()
      const evidence = await mark.evaluate((el) => ({ ...el.dataset }))
      assert.equal(evidence.shape, kind)
      const path = JSON.parse(evidence.points)
      if (kind === 'pen') assert.equal(await mark.locator('svg').getAttribute('stroke'), '#77e7c0')
      assert.ok(path.length >= (kind === 'pen' ? 3 : points.length))
      assert.ok(path.every(([x, y]) => x >= 0 && x <= 1 && y >= 0 && y <= 1))
      if (kind === 'performance') {
        assert.ok(Number(evidence.fps) > 0)
        const detail = await button('7번 성능 기록').innerText()
        assert.ok(detail.includes(Number(evidence.fps).toFixed(1) + ' FPS'))
        assert.ok(detail.includes('ms'))
        await capture('performance')
      }
      marks.push(evidence)
      await button('의견 닫기').click()
    }
    await capture('annotations')
    await button('의견 목록').click()
    assert.equal(await page.locator('button.ca-note').count(), gestures.length)
    await capture('drawer')
    await button('목록 닫기').click()
    await button('표시 숨기기').click()
    assert.equal(await page.locator('.ca-mark:visible').count(), 0)
    await button('표시 보이기').click()
    await page.setViewportSize({ width: 1000, height: 1000 })
    await stage.waitFor()
    const after = await page
      .locator('.ca-mark')
      .evaluateAll((list) => list.map((el) => ({ ...el.dataset })))
    assert.deepEqual(
      after.map((m) => m.points),
      marks.map((m) => m.points),
    )
    await capture('resized')
    await button('전체 작업 공간').click()
    await page.getByLabel('모델 대상').waitFor()
    await page.locator('canvas[data-branch=A][data-scene=passage][data-ready=true]').waitFor()
    await button('플레이 화면').click()
    await stage.waitFor()
    if (await button('운반대 시험').isVisible()) {
      await button('운반대 시험').click()
      await stage.waitFor()
    }
    await button('6번 댓글 의견 열기').click()
    await page.getByText('운반대를 밀어 보세요', { exact: true }).waitFor()
    await button('의견 삭제').click()
    await page.locator('.ca-mark[data-feedback=f6]').waitFor({ state: 'detached' })
    assert.equal(await page.locator('.ca-mark[data-feedback=f6]').count(), 0)
    assert.equal(await page.locator('.ca-mark[data-feedback=f7]').count(), 1)
    await page.keyboard.press('3')
    assert.equal(await button('화살표').getAttribute('aria-pressed'), 'true')
    const mobile = []
    for (const viewport of [
      { width: 390, height: 844 },
      { width: 844, height: 390 },
    ]) {
      await page.setViewportSize(viewport)
      await stage.waitFor()
      const orientations = viewport.width < viewport.height ? 'portrait' : 'landscape'
      const inside = async (locator) => {
        await locator.waitFor()
        const rect = await locator.boundingBox()
        assert.ok(
          rect.x >= -1 &&
            rect.y >= -1 &&
            rect.x + rect.width <= viewport.width + 1 &&
            rect.y + rect.height <= viewport.height + 1,
          JSON.stringify({ viewport, rect }),
        )
        return rect
      }
      const size = await inside(stage)
      const tools = []
      for (const name of [...gestures.map((row) => row[0]), '표시 색상', '의견 목록', '표시 숨기기']) {
        tools.push([name, await inside(button(name))])
      }
      await capture('mobile-' + orientations)
      if (orientations === 'portrait') {
        await button('댓글').click()
        await page.mouse.click(size.x + size.width * 0.58, size.y + size.height * 0.58)
        await page.getByLabel('의견', { exact: true }).fill('작은 화면에서 확인')
        await inside(button('의견 저장'))
        await capture('mobile-comment')
        await button('의견 저장').click()
        await button('8번 댓글 의견 열기').waitFor()
        await button('의견 닫기').click()
      } else {
        await button('8번 댓글 의견 열기').click()
        await page.getByText('작은 화면에서 확인', { exact: true }).waitFor()
        await inside(button('의견 닫기'))
        await page.keyboard.press('Escape')
        await page.getByRole('dialog', { name: '화면 의견' }).waitFor({ state: 'hidden' })
      }
      mobile.push({ viewport, size, tools })
    }
    const last = await host.evaluate((el) => ({ ...el.dataset }))
    assert.equal(last.revision, initial.revision)
    assert.ok(Number(last.tick) > Number(initial.tick))
    assert.deepEqual([last.hp, last.key], [initial.hp, initial.key])
    await page.setViewportSize({ width: 1440, height: 940 })
    await page.reload()
    await stage.waitFor({ timeout: 60000 })
    const reopened = await page
      .locator('.ca-mark[data-feedback]')
      .evaluateAll((nodes) => nodes.map((node) => ({ ...node.dataset })))
    assert.deepEqual(
      reopened.slice(0, -1),
      marks.filter((m) => m.feedback !== 'f6'),
    )
    assert.equal(reopened.at(-1).feedback, 'f8')
    const firstIndoor = Number(reopened.at(-1).feedback.slice(1)) + 1
    await button('전체 작업 공간').click()
    await page.getByLabel('모델 대상').waitFor()
    await page.locator('canvas[data-branch=A][data-scene=passage][data-ready=true]').waitFor()
    await button('플레이 화면').click()
    if (await button('계단 홀').isVisible()) await button('계단 홀').click()
    await page.locator('[data-scene="atrium"]').first().waitFor()
    await stage.waitFor()
    await page.mouse.move(1, 1)
    previous = undefined
    await recordView('atrium')
    const savedAtrium = previous
    const curve = Array.from({ length: 28 }, (_, i) => {
      const t = i / 27
      return [0.32 + 0.15 * t, 0.63 - 0.07 * t - 0.048 * Math.sin(Math.PI * t)]
    })
    const indoor = [
      ['화살표', curve, '이 방향으로 동선을 이어 주세요.', '#ffda47'],
      [
        '원',
        [
          [0.48, 0.35],
          [0.56, 0.47],
        ],
        '이 부분의 밝기를 조절해 주세요.',
        '#ff5558',
      ],
      [
        '영역',
        [
          [0.61, 0.4],
          [0.68, 0.56],
        ],
        '이 영역의 재질을 확인해 주세요.',
        '#36c4ff',
      ],
    ]
    const pins = []
    for (const [tool, points, text, color] of indoor) {
      await button(tool).click()
      const stageBox = await stage.boundingBox()
      const [start, ...tail] = points.map(([u, v]) => [
        stageBox.x + u * stageBox.width,
        stageBox.y + v * stageBox.height,
      ])
      await page.mouse.move(...start)
      await page.mouse.down()
      for (const point of tail) await page.mouse.move(...point)
      await page.mouse.up()
      await page.getByLabel('의견', { exact: true }).fill(text)
      await button('의견 저장').click()
      const mark = page.locator('.ca-mark[data-feedback=f' + (firstIndoor + pins.length) + ']')
      await mark.waitFor()
      await button('의견 닫기').click()
      assert.equal(await mark.locator('svg').getAttribute('stroke'), color)
      pins.push(await mark.evaluate((el) => ({ ...el.dataset })))
    }
    await page.mouse.move(1, 1)
    await capture('atrium-marked')
    await button('표시 숨기기').click()
    await page.mouse.move(1, 1)
    const startTick = Number(await host.getAttribute('data-tick'))
    await page.keyboard.down('w')
    try {
      await page.waitForFunction(
        (initial) =>
          Number(document.querySelector('[data-testid=authoring]').dataset.tick) >= initial + 20,
        startTick,
      )
    } finally {
      await page.keyboard.up('w')
    }
    await recordView('walk')
    const returns = []
    const recall = async (id, label, intent, expected, name) => {
      await button('표시 보이기').click()
      await button(id + '번 ' + label + ' 의견 열기').click()
      await page.getByRole('dialog', { name: '화면 의견' }).getByText(intent, { exact: true }).waitFor()
      await stage.waitFor()
      await capture(name + '-pin')
      await button('의견 닫기').click()
      await button('표시 숨기기').click()
      await page.mouse.move(1, 1)
      await recordView(name)
      const rect = await stage.boundingBox()
      const x0 = Math.ceil(rect.x),
        y0 = Math.ceil(rect.y),
        x1 = Math.floor(rect.x + rect.width),
        y1 = Math.floor(rect.y + rect.height)
      let differences = 0
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const off = 4 * (y * expected.width + x)
          if (expected.data.readUInt32LE(off) !== previous.data.readUInt32LE(off)) differences++
        }
      }
      const result = { id, name, pixels: (x1 - x0) * (y1 - y0), differences }
      assert.equal(differences, 0, JSON.stringify(result))
      returns.push(result)
    }
    await recall(firstIndoor, '화살표', indoor[0][2], savedAtrium, 'restored')
    // Returning home alone cannot prove that the saved pose, including zoom, is used.
    await page.mouse.move(...center)
    await page.mouse.wheel(0, -160)
    await recordView('detail')
    const savedDetail = previous
    await button('댓글').click()
    await page.mouse.click(...center)
    const detailText = '확대한 시점에서 확인'
    await page.getByLabel('의견', { exact: true }).fill(detailText)
    await button('의견 저장').click()
    await button(firstIndoor + indoor.length + '번 댓글 의견 열기').waitFor()
    await button('의견 닫기').click()
    await button('표시 숨기기').click()
    await button('시점 초기화').click()
    await recordView('reset')
    await recall(firstIndoor + indoor.length, '댓글', detailText, savedDetail, 'restored-detail')
    await save('annotations', { backend, marks, initial, last, mobile, camera, pins, returns })
    console.log(JSON.stringify({ backend, count: marks.length, initial, last }))
  }),
)
