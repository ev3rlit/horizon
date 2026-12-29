import assert from 'node:assert/strict'
import { join } from 'node:path'
import { withGpuLock } from '../../rendering/tools/gpu-guard.ts'
import { run } from './launch.mjs'

const curve = Array.from({ length: 26 }, (_, i) => {
  const t = i / 25
  return [0.315 + 0.16 * t, 0.744 - 0.168 * t - 0.038 * Math.sin(Math.PI * t)]
})
const draws = [
  ['화살표', 'arrow', curve, '이쪽으로 올라가는 길을 밝혀 주세요.'],
  [
    '원',
    'ellipse',
    [
      [0.39, 0.341],
      [0.504, 0.535],
    ],
    '원형 장식의 질감을 살려 주세요.',
  ],
  [
    '영역',
    'region',
    [
      [0.555, 0.392],
      [0.726, 0.538],
    ],
    '출입구 위쪽 조명을 확인해 주세요.',
  ],
  [
    '펜',
    'pen',
    [
      [0.413, 0.255],
      [0.445, 0.24],
      [0.474, 0.268],
      [0.507, 0.249],
      [0.546, 0.267],
    ],
    '상단의 그림자 경계를 다듬어 주세요.',
  ],
]
const hypot = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])
const tanHalf = (fov) => Math.tan((Math.PI * fov) / 360)

// Independent pinhole projection. Input is a real camera pose and a saved point in metres.
function project([x, y, z], pose) {
  const a = (Math.PI * pose.yaw) / 180,
    b = (Math.PI * pose.pitch) / 180
  x -= pose.x
  y -= pose.y
  z -= pose.z
  const forward = x * Math.sin(a) - z * Math.cos(a)
  const depth = forward * Math.cos(b) + y * Math.sin(b)
  if (depth <= 0) return
  const height = 2 * depth * tanHalf(pose.fov)
  return [
    0.5 + (x * Math.cos(a) + z * Math.sin(a)) / ((height * 16) / 9),
    0.5 - (y * Math.cos(b) - forward * Math.sin(b)) / height,
  ]
}

await withGpuLock(() =>
  run(async ({ open, dir, save }) => {
    const page = await open(1440, 940, '&project=open')
    const entry = page.getByRole('link', { name: '연속 월드 저작' })
    if (process.env.GL) await entry.evaluate((a) => (a.href += '?gl'))
    await entry.click()
    const button = (name) => page.getByRole('button', { name, exact: true })
    const click = (name) => button(name).click()
    const stage = page.locator('canvas[data-branch=A][data-ready=true]')
    const host = page.getByTestId('authoring')
    const marker = (id) => page.locator('.ca-mark[data-feedback=' + id + ']')
    const path = (id) => marker(id).locator('svg path.ca-spatial-ink')
    const capture = async (name) => {
      await page.mouse.move(1, 1)
      await page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' })
    }
    await stage.waitFor({ timeout: 60000 })
    page.setDefaultTimeout(12000)
    const backend = await stage.getAttribute('data-backend')
    assert.equal(backend, process.env.GL ? 'WebGL 2' : 'WebGPU')
    const state = async (previous) => {
      if (previous)
        await page.waitForFunction((s) => {
          const el = document.querySelector('canvas[data-branch=A][data-ready=true]')
          return el && Number(el.dataset.serial) > s
        }, previous.serial)
      const receipt = await stage.evaluate((el) => ({ ...el.dataset }))
      return {
        scene: receipt.scene,
        pose: receipt.pose ? JSON.parse(receipt.pose) : undefined,
        serial: Number(receipt.serial),
        box: await stage.boundingBox(),
      }
    }
    const home = await state()
    assert.equal(home.scene, 'atrium')
    const expectMode = async (mode) => {
      for (const [id, label] of [
        ['screen', '화면 고정'],
        ['space', '공간 고정'],
      ]) {
        if (!mode) assert.equal(await button(label).isVisible(), false)
        else assert.equal(await button(label).getAttribute('aria-pressed'), String(mode === id))
      }
    }
    const drag = async (points, button = 'left') => {
      const box = await stage.boundingBox()
      const [start, ...tail] = points.map(([u, v]) => [box.x + box.width * u, box.y + box.height * v])
      await page.mouse.move(...start)
      await page.mouse.down({ button })
      for (const pt of tail) await page.mouse.move(...pt, { steps: button === 'right' ? 8 : 1 })
      await page.mouse.up({ button })
    }
    const saveDrawing = async (id, [tool, kind, points, text], mode) => {
      await click(tool)
      await expectMode(mode)
      await drag(points)
      await page.getByLabel('의견', { exact: true }).fill(text)
      await click('의견 저장')
      await page.getByRole('dialog', { name: '화면 의견' }).getByText(text, { exact: true }).waitFor()
      await click('의견 닫기')
      const mark = marker(id)
      await mark.locator('.ca-pin').waitFor()
      assert.equal(await mark.getAttribute('data-space'), mode)
      assert.equal(await mark.getAttribute('data-shape'), kind)
    }
    const handle = async (id) =>
      marker(id)
        .locator('.ca-anchor')
        .evaluate((el) => {
          const r = el.getBoundingClientRect()
          return [r.x + r.width / 2, r.y + r.height / 2]
        })
    const readInk = async (id) => {
      const mark = marker(id)
      const world = JSON.parse(await mark.getAttribute('data-world'))
      const projected = JSON.parse(await mark.getAttribute('data-projected'))
      assert.ok(world.length === 3 && world.every(Number.isFinite))
      const visible = projected.filter(Boolean)
      assert.ok(
        visible.length >= 2 && visible.every(([u, v]) => Number.isFinite(u) && Number.isFinite(v)),
      )
      const ink = await path(id)
        .first()
        .evaluate((el) => {
          const length = el.getTotalLength()
          const start = el.getPointAtLength(0)
          const end = el.getPointAtLength(length)
          const rect = el.getBoundingClientRect()
          return {
            length,
            start: [start.x / 1280, start.y / 720],
            end: [end.x / 1280, end.y / 720],
            box: [rect.x, rect.y, rect.width, rect.height],
            stroke: getComputedStyle(el).stroke,
          }
        })
      assert.ok(ink.length > 5, JSON.stringify({ id, ink }))
      // Check that the on-screen stroke really uses the projected path.
      assert.ok(visible.some((point) => hypot(ink.start, point) < 0.002))
      assert.ok(visible.some((point) => hypot(ink.end, point) < 0.002))
      return { id, world, projected, ink, center: await handle(id) }
    }
    await expectMode()
    await click('화살표')
    await expectMode('screen')
    await click('공간 고정')
    const initial = []
    for (const [index, drawing] of draws.entries()) {
      const id = 'f' + (index + 1)
      await saveDrawing(id, drawing, 'space')
      initial.push(await readInk(id))
      if (index === 2) await capture('atrium-space')
    }
    await click('댓글')
    await expectMode()
    await click('성능')
    await expectMode()
    await click('영역')
    await expectMode('space')
    await click('화면 고정')
    const fixed = [
      '영역',
      'region',
      [
        [0.795, 0.282],
        [0.88, 0.433],
      ],
      '이 화면에 안내 문구를 배치해 주세요.',
    ]
    await saveDrawing('f5', fixed, 'screen')
    const screen = { center: await handle('f5'), points: await marker('f5').getAttribute('data-points') }
    assert.equal(await path('f5').count(), 0)
    const frames = []
    const checkScreen = async () => {
      assert.equal(await marker('f5').getAttribute('data-space'), 'screen')
      assert.equal(await marker('f5').getAttribute('data-points'), screen.points)
      assert.ok(hypot(screen.center, await handle('f5')) < 0.05)
    }
    const check = async (name, view) => {
      const observations = []
      for (const saved of initial) {
        const item = await readInk(saved.id)
        // A marker may advance to the first visible sample when its original point is occluded.
        if (!item.projected.includes(null)) assert.deepEqual(item.world, saved.world)
        const [u, v] = project(item.world, view.pose)
        assert.ok(item.projected.some((p) => p && hypot(p, [u, v]) < 0.002))
        const { x, y, width, height } = view.box
        const expected = [x + u * width, y + v * height]
        const error = hypot(expected, item.center)
        assert.ok(
          error < 1,
          JSON.stringify({ name, id: item.id, expected, observed: item.center, error }),
        )
        if (['walked', 'rotated', 'zoomed'].includes(name)) {
          const prev = frames.at(-1).observations.find((row) => row.id === item.id)
          assert.ok(hypot(prev.center, item.center) > 1, 'stationary pin ' + name + ' ' + item.id)
          const movements = []
          for (const [index, current] of item.projected.entries()) {
            const before = prev.projected[index]
            if (!before || !current) continue
            movements.push(hypot(current, before))
            if (name === 'zoomed') {
              const gain = tanHalf(frames.at(-1).pose.fov) / tanHalf(view.pose.fov)
              const expected = before.map((c) => 0.5 + (c - 0.5) * gain)
              assert.ok(hypot(current, expected) < 0.001, 'zoom changed the geometric correspondence')
            }
          }
          assert.ok(
            movements.filter((d) => d > 0.001).length >= 2,
            'stationary line ' + name + ' ' + item.id,
          )
          assert.ok(hypot(prev.ink.box, item.ink.box) > 1, 'stationary SVG ' + name + ' ' + item.id)
        }
        observations.push({ ...item, error, expected })
      }
      await checkScreen()
      frames.push({ name, ...view, observations })
      await capture(name)
    }
    await check('mixed', home)
    const tick = Number(await host.getAttribute('data-tick'))
    await page.keyboard.down('w')
    try {
      await page.waitForFunction(
        (t) => Number(document.querySelector('[data-testid=authoring]').dataset.tick) >= t + 17,
        tick,
      )
    } finally {
      await page.keyboard.up('w')
    }
    const walked = await state(home)
    assert.ok(walked.pose.z < home.pose.z)
    await check('walked', walked)
    await drag(
      [
        [0.5, 0.59],
        [0.537, 0.61],
      ],
      'right',
    )
    const rotated = await state(walked)
    assert.notEqual(rotated.pose.yaw, walked.pose.yaw)
    await check('rotated', rotated)
    await page.mouse.move(home.box.x + home.box.width * 0.5, home.box.y + home.box.height * 0.6)
    await page.mouse.wheel(0, -120)
    const zoomed = await state(rotated)
    assert.ok(zoomed.pose.fov < rotated.pose.fov)
    await check('zoomed', zoomed)
    await drag(
      [
        [0.08, 0.82],
        [0.92, 0.82],
      ],
      'right',
    )
    const away = await state(zoomed)
    for (const { id, world } of initial) {
      assert.equal(project(world, away.pose), undefined)
      await marker(id).locator('.ca-pin').waitFor({ state: 'hidden' })
      assert.equal(await marker(id).locator('path.ca-spatial-ink:visible').count(), 0)
    }
    await checkScreen()
    await capture('away')
    await click('의견 목록')
    await page.locator('button.ca-note').filter({ hasText: draws[0][3] }).click()
    const restored = await state(away)
    assert.deepEqual(restored.pose, home.pose)
    await capture('recalled')
    await click('의견 닫기')
    await check('restored', restored)
    for (const item of frames.at(-1).observations) {
      const baseline = initial.find((before) => before.id === item.id)
      assert.deepEqual(item.projected, baseline.projected)
    }
    // The gesture, including its depth, belongs to the original view even if
    // the user changes the anchoring choice while composing after a camera move.
    await click('원')
    await expectMode('screen')
    await drag(draws[1][2])
    const draft = page.locator('.ca-mark:not([data-feedback])')
    const comment = page.getByLabel('의견', { exact: true })
    await comment.fill('고정 방식 전환 중인 의견')
    assert.equal(await draft.getAttribute('data-space'), 'screen')
    await drag(
      [
        [0.2, 0.72],
        [0.24, 0.72],
      ],
      'right',
    )
    const turned = await state(restored)
    assert.notEqual(turned.pose.yaw, restored.pose.yaw)
    await click('공간 고정')
    await expectMode('space')
    assert.deepEqual(JSON.parse(await draft.getAttribute('data-world')), initial[1].world)
    assert.notDeepEqual(JSON.parse(await draft.getAttribute('data-projected')), initial[1].projected)
    await click('화면 고정')
    assert.equal(await draft.getAttribute('data-space'), 'screen')
    assert.equal(await comment.inputValue(), '고정 방식 전환 중인 의견')
    await click('의견 닫기')
    await click('운반대 시험')
    await page.locator('canvas[data-scene=passage][data-ready=true]').waitFor()
    assert.equal(await page.locator('.ca-mark[data-feedback]').count(), 0)
    await click('영역')
    await click('공간 고정')
    await saveDrawing(
      'f6',
      [
        '영역',
        'region',
        [
          [0.203, 0.351],
          [0.302, 0.657],
        ],
        '왼쪽 기둥 마감을 검토해 주세요.',
      ],
      'space',
    )
    const gate = await readInk('f6')
    assert.ok(gate.world[0] < -1.2 && gate.world[0] > -4 && gate.world[1] > 0 && gate.world[1] < 3)
    await capture('gate')
    await click('전체 작업 공간')
    const front = await state()
    await click('A · 플레이 시점 변경')
    const oblique = await state(front)
    const angled = await readInk('f6')
    assert.deepEqual(angled.world, gate.world)
    assert.notDeepEqual(angled.projected, gate.projected)
    await capture('gate-oblique')
    await click('플레이 화면')
    await page.setViewportSize({ width: 390, height: 844 })
    await click('펜')
    await expectMode('space')
    const mobile = []
    for (const name of [
      '펜',
      '화살표',
      '원',
      '영역',
      '화면 고정',
      '공간 고정',
      '표시 색상',
      '의견 목록',
    ]) {
      const rect = await button(name).boundingBox()
      assert.ok(
        rect.x >= -1 && rect.y >= -1 && rect.x + rect.width <= 391 && rect.y + rect.height <= 845,
        JSON.stringify({ name, rect }),
      )
      mobile.push({ name, rect })
    }
    await capture('mobile-space')
    await click('화면 고정')
    await expectMode('screen')
    await capture('mobile-screen')
    const maxPinError = Math.max(...frames.flatMap((f) => f.observations.map((item) => item.error)))
    await save('drawings', {
      backend,
      initial,
      screen,
      frames,
      away,
      gate,
      front,
      oblique,
      angled,
      mobile,
      maxPinError,
    })
    console.log(JSON.stringify({ backend, frames: frames.length, maxPinError }))
  }),
)
