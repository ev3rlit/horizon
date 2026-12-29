import assert from 'node:assert/strict'
import { join } from 'node:path'
import { withGpuLock } from '../../rendering/tools/gpu-guard.ts'
import { run } from './launch.mjs'

// Independent pinhole projection in metres. Do not reuse the renderer, its matrices, or its hit test.
function project(world, pose, box) {
  const [x, y, z] = [world[0] - pose.x, world[1] - pose.y, world[2] - pose.z]
  const a = (pose.yaw * Math.PI) / 180,
    b = (pose.pitch * Math.PI) / 180
  const lateral = x * Math.cos(a) + z * Math.sin(a)
  const forward = x * Math.sin(a) - z * Math.cos(a)
  const depth = forward * Math.cos(b) + y * Math.sin(b)
  const height = y * Math.cos(b) - forward * Math.sin(b)
  const scale = 2 * depth * Math.tan((pose.fov * Math.PI) / 360)
  const u = 0.5 + lateral / ((scale * 16) / 9),
    v = 0.5 - height / scale
  return {
    visible: depth > 0.075 && depth < 90 && u >= 0 && u <= 1 && v >= 0 && v <= 1,
    pixel: [box.x + u * box.width, box.y + v * box.height],
  }
}

const distance = (a, b) => Math.hypot(...a.map((c, i) => c - b[i]))
function vector(text) {
  const value = JSON.parse(text)
  const point = Array.isArray(value) ? value : [value.x, value.y, value.z]
  assert.ok(point.length === 3 && point.every(Number.isFinite))
  return point
}

await withGpuLock(() =>
  run(async ({ open, save, dir }) => {
    const page = await open(1440, 940, '&project=open')
    const entry = page.getByRole('link', { name: '연속 월드 저작' })
    if (process.env.GL) await entry.evaluate((a) => (a.href += '?gl'))
    await entry.click()
    const button = (name) => page.getByRole('button', { name, exact: true })
    const canvas = page.locator('canvas[data-branch=A][data-ready=true][data-scene=atrium]')
    const surface = page.locator('canvas[data-branch=A][data-ready=true][data-scene=passage]')
    const app = page.getByTestId('authoring')
    const mark = (id) => page.locator('.ca-mark[data-feedback=' + id + ']')
    const popup = page.locator('.ca-compose[data-object][data-label][data-local][data-world]')
    const pin = (id) => mark(id).locator('.ca-pin')
    const capture = async (name) => {
      await page.mouse.move(1, 1)
      await page.screenshot({ path: join(dir, name + '.png'), animations: 'disabled' })
    }
    await canvas.waitFor({ timeout: 60000 })
    page.setDefaultTimeout(12000)
    const backend = await canvas.getAttribute('data-backend')
    assert.equal(backend, process.env.GL ? 'WebGL 2' : 'WebGPU')
    assert.equal(await button('면 선택').getAttribute('aria-pressed'), 'true')
    const view = async () => {
      const data = await canvas.evaluate((c) => ({ ...c.dataset }))
      return {
        serial: Number(data.serial),
        pose: JSON.parse(data.pose),
        box: await canvas.boundingBox(),
      }
    }
    const next = async (serial) => {
      await page.waitForFunction((previous) => {
        const c = document.querySelector('canvas[data-scene=atrium][data-branch=A][data-ready=true]')
        return c && Number(c.dataset.serial) > previous
      }, serial)
      return await view()
    }
    const handle = async (id) =>
      await mark(id)
        .locator('.ca-anchor')
        .evaluate((anchor) => {
          const { x, y, width, height } = anchor.getBoundingClientRect()
          return [x + width / 2, y + height / 2]
        })
    const home = await view()
    const { box } = home
    const pixel = (u, v) => [box.x + u * box.width, box.y + v * box.height]
    const saveNote = async (text) => {
      await page.getByLabel('의견', { exact: true }).fill(text)
      await button('의견 저장').click()
      await page.getByRole('dialog', { name: '화면 의견' }).getByText(text, { exact: true }).waitFor()
      await button('의견 닫기').click()
    }
    const targets = []
    const addObject = async (expected, text) => {
      const id = 'f' + (targets.length + 1)
      const { pixel: click, visible } = project(expected, home.pose, box)
      assert.ok(visible)
      await page.mouse.click(...click)
      const receipt = await popup.evaluate((el) => ({ ...el.dataset }))
      assert.ok(receipt.label.trim() && receipt.object.trim())
      const local = vector(receipt.local),
        world = vector(receipt.world)
      // A half-pixel displacement along the ray's two image axes is permitted.
      assert.ok(distance(expected, world) < 0.04, JSON.stringify({ id, expected, world, receipt }))
      assert.ok(distance(project(world, home.pose, box).pixel, click) < 1.5)
      await capture('selected-' + id)
      await saveNote(text)
      await pin(id).waitFor()
      assert.equal(await mark(id).getAttribute('data-object'), receipt.object)
      targets.push({
        id,
        expected,
        click,
        object: receipt.object,
        label: receipt.label,
        local,
        world,
        text,
      })
      await capture('saved-' + id)
    }
    // Front of the sixth riser, stone relief above the landing, then the next riser.
    await addObject([-1.2, 6 * 0.17 - 0.105, 5.55 - 5 * 0.37], '여섯 번째 계단 마감을 확인해 주세요.')
    await addObject([-2.55, 8.07, -9.155], '원형 벽 장식의 밝기를 조절해 주세요.')
    await addObject([1.5, 7 * 0.17 - 0.105, 5.55 - 6 * 0.37], '바로 위 계단의 질감을 비교해 주세요.')
    assert.deepEqual(
      targets.map(({ object, label }) => [object, label]),
      [
        ['atrium.stair.6.riser', '계단 6단 앞면'],
        ['atrium.relief.panel', '원형 장식 석판'],
        ['atrium.stair.7.riser', '계단 7단 앞면'],
      ],
    )
    // Two instances of the unit box have independent transforms. The relief is an ordinary mesh.
    for (const [
      index,
      {
        local: [x, y, z],
        world,
      },
    ] of targets.entries()) {
      const n = index === 0 ? 6 : 7
      const fromLocal =
        index === 1
          ? [x - 2.55, y + 6.7, z - 9.24]
          : [8.96 * x, 0.17 * n - 0.102 + 0.18 * y, 5.55 - 0.37 * (n - 1) - 0.188 + 0.376 * z]
      assert.ok(distance(fromLocal, world) < 1e-5, JSON.stringify({ index, fromLocal, world }))
    }
    await button('댓글').click()
    await page.mouse.click(...pixel(0.18, 0.23))
    await saveNote('화면의 왼쪽에 여백을 남겨 주세요.')
    await button('화살표').click()
    await page.mouse.move(...pixel(0.7, 0.26))
    await page.mouse.down()
    await page.mouse.move(...pixel(0.8, 0.34), { steps: 5 })
    await page.mouse.up()
    await saveNote('화면의 오른쪽 위에 제목을 놓아 주세요.')
    const screen = []
    for (const id of ['f4', 'f5']) {
      await pin(id).waitFor()
      assert.equal(await mark(id).getAttribute('data-object'), null)
      screen.push({ id, center: await handle(id), points: await mark(id).getAttribute('data-points') })
    }
    const frames = []
    async function check(name, state, visible = true) {
      const observations = []
      for (const target of targets) {
        const { id, world, object } = target
        const projected = project(world, state.pose, state.box)
        assert.equal(projected.visible, visible, JSON.stringify({ name, id, projected }))
        if (!visible) {
          await pin(id).waitFor({ state: 'hidden' })
          observations.push({ id, visible })
          continue
        }
        await pin(id).waitFor()
        assert.equal(await mark(id).getAttribute('data-object'), object)
        const center = await handle(id)
        const delta = distance(center, projected.pixel)
        assert.ok(delta < 1, JSON.stringify({ name, id, center, projected, delta }))
        observations.push({ id, visible, center, expected: projected.pixel, delta })
      }
      for (const target of screen) {
        await pin(target.id).waitFor()
        assert.ok(distance(await handle(target.id), target.center) < 0.05)
        assert.equal(await mark(target.id).getAttribute('data-points'), target.points)
      }
      if (['walked', 'turned', 'zoomed'].includes(name)) {
        const before = frames.at(-1).observations[0].center
        assert.ok(distance(before, observations[0].center) > 2, 'stationary world pin after ' + name)
      }
      frames.push({ name, ...state, observations })
      await capture(name)
    }
    await check('anchored', home)
    const tick = Number(await app.getAttribute('data-tick'))
    await page.keyboard.down('w')
    try {
      await page.waitForFunction(
        (n) => Number(document.querySelector('[data-testid=authoring]').dataset.tick) >= n + 16,
        tick,
      )
    } finally {
      await page.keyboard.up('w')
    }
    const walked = await next(home.serial)
    assert.ok(walked.pose.z < home.pose.z)
    await check('walked', walked)
    async function drag(start, end) {
      await page.mouse.move(...pixel(...start))
      await page.mouse.down({ button: 'right' })
      await page.mouse.move(...pixel(...end), { steps: 8 })
      await page.mouse.up({ button: 'right' })
    }
    await drag([0.49, 0.5], [0.54, 0.52])
    const rotated = await next(walked.serial)
    assert.notEqual(rotated.pose.yaw, walked.pose.yaw)
    await check('turned', rotated)
    await page.mouse.move(...pixel(0.55, 0.44))
    await page.mouse.wheel(0, -120)
    const zoomed = await next(rotated.serial)
    assert.ok(zoomed.pose.fov < rotated.pose.fov)
    await check('zoomed', zoomed)
    await pin('f1').click()
    await page
      .getByRole('dialog', { name: '화면 의견' })
      .getByText(targets[0].text, { exact: true })
      .waitFor()
    const selected = await popup.evaluate((el) => ({ ...el.dataset }))
    assert.equal(selected.object, targets[0].object)
    assert.deepEqual(vector(selected.local), targets[0].local)
    assert.deepEqual(vector(selected.world), targets[0].world)
    await capture('opened-in-place')
    assert.deepEqual((await view()).pose, zoomed.pose)
    await button('의견 닫기').click()
    await drag([0.08, 0.84], [0.92, 0.84])
    await check('out-of-view', await next(zoomed.serial), false)
    await button('시점 초기화').click()
    const reset = await next(frames.at(-1).serial)
    assert.deepEqual(reset.pose, home.pose)
    await check('reset', reset)
    await button('운반대 시험').click()
    await surface.waitFor()
    assert.equal(await page.locator('.ca-mark[data-feedback]').count(), 0)
    await capture('passage')
    await button('계단 홀').click()
    await canvas.waitFor()
    await check('returned', await view())
    // A pin opens in place. Selecting the same note from the list returns to its capture pose.
    await drag([0.08, 0.84], [0.92, 0.84])
    const away = await next(frames.at(-1).serial)
    await check('away-before-list', away, false)
    await button('의견 목록').click()
    const first = page.locator('button.ca-note').filter({ hasText: targets[0].text })
    await first.waitFor()
    await capture('offscreen-list')
    await first.click()
    const recalled = await next(away.serial)
    assert.deepEqual(recalled.pose, home.pose)
    await popup.getByText(targets[0].text, { exact: true }).waitFor()
    assert.equal(await popup.getAttribute('data-object'), targets[0].object)
    await check('recalled-from-list', recalled)
    assert.deepEqual(frames.at(-1).observations, frames[0].observations)
    await save('anchors', { backend, targets, screen, frames })
    console.log(
      JSON.stringify({
        backend,
        targets: targets.map((t) => [t.id, t.object, t.label]),
        frames: frames.length,
        maximumPixelError: Math.max(
          ...frames.flatMap((f) => f.observations.map((row) => row.delta ?? 0)),
        ),
      }),
    )
  }),
)
