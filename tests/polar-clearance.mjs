// Check the bytes actually shipped to the offline WebGL viewer. No camera
// hooks or game state injection. The independent reference uses the eight
// placed model corners rather than the projection code used by the engine.
import assert from 'node:assert/strict'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Box2, Box3, Vector2, Vector3 } from 'three'
import { chromium } from 'playwright'
import { polarPassage } from '../examples/studio/polar-relay/clearance.ts'

const dir = process.argv[2] ?? 'artifacts/engine/relay-page'
const out = process.env.OUT ?? 'artifacts/engine/polar-clearance'
const file = join(dir, 'level.html')
const html = await readFile(file, 'utf8')
const payload = html.match(/<script id="resources" type="application\/json">([\s\S]+?)<\/script>/)
assert.ok(payload)
const { instances } = JSON.parse(payload[1])
const { deck } = JSON.parse(await readFile(join(dir, 'level.json'), 'utf8'))
const result = polarPassage(instances, deck)
if (!result.ok) assert.fail(JSON.stringify(result.error))
const lane = result.value
const rails = new Box2(
  new Vector2(deck.x + 0.065, deck.d),
  new Vector2(deck.x + deck.width - 0.067, 46.43),
)
const obstacles = new Map()
for (const [i, { name, p, u, v, w }] of instances.entries()) {
  if (name === 'Cornice' || name === 'Shell') continue
  const body = new Box3()
  const axes = [u, v, w].map((a) => new Vector3(...a))
  for (let bits = 0; bits < 8; bits++) {
    const corner = new Vector3(...p)
    for (let k = 0; k < axes.length; k++) corner.addScaledVector(axes[k], bits & (1 << k) ? 0.5 : -0.5)
    body.expandByPoint(corner)
  }
  if (body.min.y > 1.83 || body.max.y < 0.18) continue
  const box = new Box2(new Vector2(body.min.x, -body.max.z), new Vector2(body.max.x, -body.min.z))
  if (box.intersectsBox(rails)) obstacles.set(name + '_' + i, box)
}
assert.equal(instances.length, 2751)
assert.equal(obstacles.size, 128)
assert.deepEqual(
  lane.plan.obstacles.slice(1).map((x) => x.id),
  [...obstacles.keys()],
)
const inset = rails.clone().expandByScalar(-0.26),
  solids = [...obstacles.values()]
let clear = 0,
  blocked = 0
for (let i = 0; i <= 84; i++)
  for (let j = 0; j <= 470; j++) {
    const p = new Vector2(-7 + i / 10, j / 10)
    const expected = inset.containsPoint(p) && solids.every((box) => box.distanceToPoint(p) >= 0.26)
    if (expected) clear++
    else blocked++
    assert.equal(lane.open(p.x, p.y), expected, p.toArray().join(','))
  }
assert.deepEqual([clear, blocked], [32993, 7042])
const close = (a, b, eps = 1e-10) => assert.ok(Math.abs(a - b) < eps, a + ' vs ' + b)
const routes = []
for (const [input, nearest] of [
  [[0.73, 13.5, 0, 3], 'Drum_2486'],
  [[-1.7, 1.62, 0, 60], 'Block_1316'],
  [[-1.7, 2, 9, 4], 'Block_253'],
  [[-1, 4, -20, 0], 'Rails'],
]) {
  const moved = lane.trace(...input)
  if (!moved.ok) assert.fail(JSON.stringify(moved.error))
  const path = moved.value,
    hit = path.legs[0].hit
  assert.equal(hit.contacts[0].id, nearest)
  const center = new Vector2(hit.position.x, hit.position.z)
  if (nearest === 'Rails') close(center.x, inset.min.x)
  else close(obstacles.get(nearest).distanceToPoint(center), 0.26)
  assert.ok(lane.open(path.position.x, path.position.z))
  routes.push({ input, path })
}

await mkdir(out, { recursive: true })
const browser = await chromium.launch({
  chromiumSandbox: true,
  executablePath: process.env.CHROMIUM_PATH,
})
try {
  const page = await browser.newPage({ offline: true, viewport: { width: 1120, height: 820 } })
  const errors = []
  page.on('request', (r) => {
    if (!r.url().startsWith('file:')) errors.push(r.url())
  })
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' || m.text().includes('GL_INVALID')) errors.push(m.text())
  })
  await page.goto(pathToFileURL(file).href)
  const canvas = page.locator('canvas')
  await page.locator('canvas[data-frame]').waitFor()
  await page.locator('#walk').click()
  await page.locator('canvas[data-position]').waitFor()
  const position = async () => JSON.parse(await canvas.getAttribute('data-position'))
  const start = await position()
  const observed = []
  let lateral = start[0],
    depth = -start[2]
  const stride = (0.635 + 1e-10) / Math.hypot(1, 0.06)
  for (let i = 0; i < 8; i++) {
    const step = lane.trace(lateral, depth, stride, 0.06 * stride)
    if (!step.ok) assert.fail(JSON.stringify(step.error))
    lateral = step.value.position.x
    depth = step.value.position.z
    const before = await canvas.getAttribute('data-position')
    await page.locator('[data-move=d]').click()
    await page.waitForFunction((v) => document.querySelector('canvas').dataset.position !== v, before)
    const [x, , z] = await position()
    close(x, lateral)
    // Key repeats can add a partial slide before pointer release.
    if (i < 4) close(-z, depth)
    else {
      assert.equal(step.value.state, 'slid')
      assert.ok(-z > observed[i - 1].d)
      const area = obstacles.get(step.value.legs[0].hit.contacts[0].id)
      close(area.min.x - x, 0.26)
    }
    assert.equal(lane.open(x, -z), true)
    observed.push({ x, d: -z, state: step.value.state })
  }
  await page.screenshot({ path: join(out, 'relay-slide.png'), fullPage: true })
  const before = await canvas.getAttribute('data-position')
  await page.keyboard.press('a')
  await page.waitForFunction((v) => document.querySelector('canvas').dataset.position !== v, before)
  const departure = await position()
  assert.ok(departure[0] < lateral - 0.6)
  assert.deepEqual(errors, [])
  const report = {
    instances: instances.length,
    solids: solids.length,
    clear,
    blocked,
    start,
    observed,
    departure,
    browser: browser.version(),
  }
  console.log(report)
  await writeFile(join(out, 'relay-check.json'), JSON.stringify({ ...report, routes }, null, 2) + '\n')
} finally {
  await browser.close()
}
