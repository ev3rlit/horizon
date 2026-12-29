import assert from 'node:assert/strict'
import { PNG } from 'pngjs'
import { PerspectiveCamera, Vector3 } from 'three'
import { withGpuLock } from '../../rendering/tools/gpu-guard.ts'
import { click, shot } from './actions.mjs'
import { run } from './launch.mjs'

// The stair landing looks back at the six lobby panes, toward positive Z.
const views = {
  stairs: { x: 3.3, y: 5.44, z: -3.85, yaw: 179.2, pitch: -12.8, fov: 55 },
  side: { x: -3.5, y: 3.57, z: 1.05, yaw: 163, pitch: -6, fov: 51 },
  close: { x: -0.4, y: 1.7, z: 6.8, yaw: 176, pitch: 6, fov: 61 },
}

function project(pose, box, world) {
  const camera = new PerspectiveCamera(pose.fov, 16 / 9, 0.075, 90)
  camera.position.set(pose.x, pose.y, pose.z)
  camera.rotation.set((pose.pitch * Math.PI) / 180, (-pose.yaw * Math.PI) / 180, 0, 'YXZ')
  camera.updateMatrixWorld()
  const point = new Vector3(...world).project(camera)
  return [box.x + ((1 + point.x) * box.width) / 2, box.y + ((1 - point.y) * box.height) / 2]
}

// Exclude the mullions and handles. An opaque panel used to give less than
// two levels of luminance contrast across the middle of each bay.
function paneContrast(bytes, box) {
  const frame = PNG.sync.read(bytes)
  return Array.from({ length: 6 }, (_, k) => {
    const values = []
    for (let i = -6; i <= 6; i++)
      for (let j = 0; j <= 32; j++) {
        const [x, y] = project(views.stairs, box, [(k - 2.5) * 2.09 + i * 0.11, 0.4 + j * 0.11, 14.35])
        const offset = 4 * (Math.floor(y) * frame.width + Math.floor(x))
        const [r, g, b] = frame.data.subarray(offset, offset + 3)
        values.push((r + g * 2 + b) / 4)
      }
    values.sort((a, b) => a - b)
    return values[Math.floor(0.95 * values.length)] - values[Math.floor(0.05 * values.length)]
  })
}

await withGpuLock(() =>
  run(async ({ open, dir, save }) => {
    const page = await open(1440, 940, '&project=open')
    const backend = process.env.GL ? 'WebGL 2' : 'WebGPU'
    const canvas = page.locator('canvas[data-branch=A][data-ready=true][data-scene=atrium]')
    const pin = page.locator('.ca-mark[data-feedback=f1][data-object="atrium.lobby.glass"] .ca-pin')
    const region = page.locator('.ca-mark[data-feedback=f2][data-shape=region][data-space=space]')
    const popup = page.getByRole('dialog', { name: '화면 의견' })
    const message = '로비 유리 반사 확인'
    const request = '실제 유리로 바꿔주세요'
    const comment = async (text) => {
      await page.getByLabel('의견', { exact: true }).fill(text)
      await click(page, '의견 저장')
      await popup.getByText(text, { exact: true }).waitFor()
      await click(page, '의견 닫기')
    }
    const readRegion = async () => {
      await region.locator('.ca-pin').waitFor()
      return region.evaluate((el) => ({
        points: JSON.parse(el.dataset.points),
        projected: JSON.parse(el.dataset.projected),
        world: JSON.parse(el.dataset.world),
        path: el.querySelector('path.ca-spatial-ink').getAttribute('d'),
      }))
    }
    const samples = []
    let world
    for (const [name, pose] of Object.entries(views)) {
      await page.evaluate((pose) => {
        const view = {
          location: 'atrium',
          pose,
          passage: { wing: 'east', yaw: 0 },
          mode: 'space',
          time: 120,
        }
        localStorage.setItem('everlight.continuous.facility.editor.view.v1', JSON.stringify(view))
      }, pose)
      if (world) await page.reload()
      else await page.goto(new URL('/continuous.html' + (process.env.GL ? '?gl' : ''), page.url()).href)
      await canvas.waitFor({ timeout: 60000 })
      assert.equal(await canvas.getAttribute('data-backend'), backend)
      assert.deepEqual(JSON.parse(await canvas.getAttribute('data-pose')), pose)
      const box = await canvas.boundingBox()
      if (!world) {
        const contrast = paneContrast(await shot(page, dir, name), box)
        await save('pane-contrast', contrast)
        assert.ok(
          contrast.every((span) => span > 10),
          JSON.stringify(contrast),
        )
        // Choose a point between two mullions on the face nearest the stairs.
        const expected = [1.045, 2.61, 14.35]
        await page.mouse.click(...project(pose, box, expected))
        assert.equal(await popup.getAttribute('data-object'), 'atrium.lobby.glass')
        world = JSON.parse(await popup.getAttribute('data-world'))
        assert.ok(
          new Vector3(...expected).distanceTo(new Vector3(...world)) < 0.04,
          JSON.stringify(world),
        )
        await comment(message)
        await click(page, '영역')
        await click(page, '공간 고정')
        await page.mouse.move(box.x + 0.375 * box.width, box.y + 0.275 * box.height)
        await page.mouse.down()
        await page.mouse.move(box.x + 0.83 * box.width, box.y + 0.61 * box.height, { steps: 6 })
        await page.mouse.up()
        await comment(request)
        const before = await readRegion()
        await page.reload()
        await canvas.waitFor({ timeout: 60000 })
        assert.deepEqual(await readRegion(), before)
        await region.locator('.ca-pin').click()
        await popup.getByText(request, { exact: true }).waitFor()
        await popup.getByText('공간 고정', { exact: true }).waitFor()
        await click(page, '의견 닫기')
      }
      await pin.waitFor()
      const center = await pin.evaluate((button) => {
        const r = button.parentElement.getBoundingClientRect()
        return [r.x + r.width / 2, r.y + r.height / 2]
      })
      const [x, y] = project(pose, box, world)
      const error = Math.hypot(x - center[0], y - center[1])
      assert.ok(error < 1, JSON.stringify({ name, center, error }))
      // A close view can clip the original corner. Check the first visible
      // sample against its recorded surface point instead of clamping the box.
      const ink = await readRegion()
      assert.ok(ink.path.includes('L'))
      if (samples.length) {
        assert.deepEqual(ink.points, samples[0].ink.points)
        assert.notEqual(ink.path, samples[0].ink.path)
      }
      const [u, v] = ink.projected.find(Boolean)
      const [sx, sy] = project(pose, box, ink.world)
      const regionError = Math.hypot(sx - box.x - box.width * u, sy - box.y - box.height * v)
      assert.ok(regionError < 1, JSON.stringify({ name, regionError }))
      samples.push({ name, pose, center, error, regionError, ink })
      await page.mouse.move(1, 1)
      if (name !== 'stairs') {
        await click(page, '표시 숨기기')
        await shot(page, dir, name)
        await click(page, '표시 보이기')
      }
      await shot(page, dir, name + '-pin')
    }
    await pin.click()
    await popup.getByText(message, { exact: true }).waitFor()
    assert.deepEqual(JSON.parse(await popup.getAttribute('data-world')), world)
    await save('glass', { backend, world, samples })
    console.log(JSON.stringify({ backend, world, errors: samples.map((s) => s.error) }))
  }),
)
