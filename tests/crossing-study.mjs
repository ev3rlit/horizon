// Open the standalone HTML from memory. It must never fetch media
// from the web. Compare the displayed values to the live engine, not to
// a second copy of the data embedded in the page under test.
import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { join, resolve } from 'node:path'
import { sha, json } from '../scripts/sequence/store.mjs'
import { profile } from '../scripts/crossing/profile.mjs'

const {
  values: { movie },
} = parseArgs({ options: { movie: { type: 'boolean', default: false } } })
const root = resolve(process.env.OUT ?? 'artifacts/crossing/study')
const out = join(root, movie ? 'player' : 'pairs')
await mkdir(out, { recursive: true })
const meta = JSON.parse(await readFile(join(root, movie ? 'results.json' : 'pairs.json'), 'utf8'))
const file = join(root, movie ? 'everlight-crossing.ko.html' : 'everlight-crossing-pairs.ko.html')
assert.equal(meta.html, sha(await readFile(file)))
const { rows, errors: views, worlds, marks } = await profile()
assert.deepEqual(worlds, meta.worlds)
const { stride, last, fps } = meta
assert.equal(views.length, 61)
assert.equal(rows.length, 2881)
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
  ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
  args: ['--disable-gpu'],
})
const report = { html: meta.html, browser: browser.version(), movie, stills: [], files: [], widths: [] }
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1024 }, offline: true })
  page.setDefaultTimeout(45000)
  const errors = []
  page.on('pageerror', (err) => errors.push(err.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 240))
  })
  page.on('request', (req) => {
    if (/^https?:/.test(req.url())) errors.push(req.url().slice(0, 240))
  })
  await page.setContent(await readFile(file, 'utf8'), { waitUntil: 'load', timeout: 90000 })
  assert.deepEqual(errors, [])
  const el = (id) => page.locator('#' + id)
  const click = (id) => el(id).click()
  const text = (id) => el(id).textContent()
  const key = (k) => page.keyboard.press(k)
  const pair = (i) => page.locator('#stops button').nth(i).click()
  const snap = async (name) => {
    await page.screenshot({ path: join(out, name + '.png'), fullPage: true })
  }
  async function layout(width) {
    await page.setViewportSize({ width, height: Math.max(860, Math.round(width * 0.7)) })
    const bad = await page.evaluate(() => {
      const outside = []
      if (document.documentElement.scrollWidth > innerWidth) outside.push('body')
      for (const node of document.querySelectorAll(
        'button,#frame,#km,#height,select,#axis span,#readout,#pair,#serial,#author',
      )) {
        const r = node.getBoundingClientRect()
        if (r.width === 0) continue
        if (
          r.left < -0.1 ||
          r.right > innerWidth + 0.1 ||
          (node.scrollWidth > node.clientWidth + 1 && node.clientWidth > 0)
        )
          outside.push(
            (node.id || node.textContent) +
              ' ' +
              r.left +
              ' / ' +
              r.right +
              ' ' +
              node.scrollWidth +
              ' / ' +
              node.clientWidth,
          )
      }
      const ticks = [...document.querySelectorAll('#axis span')]
        .map((node) => node.getBoundingClientRect())
        .filter((r) => r.width)
      const nextRow = document.getElementById('stops').getBoundingClientRect()
      for (const [i, tick] of ticks.entries()) {
        if (tick.bottom > nextRow.top || (i && tick.left <= ticks[i - 1].right))
          outside.push('distance tick ' + i)
      }
      return outside
    })
    assert.deepEqual(bad, [], 'Overflow at ' + width + ' · ' + bad.join(', '))
    report.widths.push(width)
  }
  async function check(frame) {
    const [distance, eye, , floor, angle] = rows[frame].map((v) => Number(v.toFixed(5)))
    assert.equal(await text('frame'), '#' + frame)
    assert.equal(await el('seek').inputValue(), String(frame))
    assert.equal(await text('km'), (distance / 1000).toFixed(2) + ' km')
    assert.equal(await text('height'), (eye - floor).toFixed(1) + ' m')
    assert.equal(await text('fov'), angle.toFixed(1) + '°')
    assert.equal(await el('chart').getAttribute('aria-valuenow'), String(Math.round(distance)))
    assert.deepEqual(errors, [])
  }
  async function download(id, expected) {
    const [item] = await Promise.all([page.waitForEvent('download'), click(id)])
    const bytes = await readFile(await item.path())
    assert.equal(sha(bytes), expected)
    report.files.push({ name: item.suggestedFilename(), hash: sha(bytes) })
  }
  const waitImage = (id) =>
    el(id).evaluate(async (img) => {
      await img.decode()
      return img.naturalWidth
    })
  const imageHash = async (id) =>
    sha(Buffer.from((await el(id).getAttribute('src')).split(',')[1], 'base64'))
  const hold = async (frame) => {
    await page
      .waitForFunction(
        ({ frame, fps }) => {
          const video = document.getElementById('movie')
          return (
            video.paused &&
            !video.seeking &&
            video.readyState >= 2 &&
            Math.floor(video.currentTime * fps) === frame &&
            Math.round(window.shown * fps) === frame
          )
        },
        { frame, fps },
      )
      .catch(async (cause) => {
        const details = await el('movie').evaluate((v) => ({
          current: v.currentTime,
          presented: window.shown,
          ready: v.readyState,
          end: v.ended,
          paused: v.paused,
          seeking: v.seeking,
          hidden: v.hidden,
          frame: document.getElementById('frame').textContent,
        }))
        throw new Error('Video seek to ' + frame + ' failed ' + JSON.stringify(details), { cause })
      })
    report.seeks.push({ frame, pts: await page.evaluate(() => window.shown) })
    await check(frame)
  }
  if (movie) {
    report.seeks = []
    await page.evaluate(() => {
      const v = document.getElementById('movie')
      window.shown = 0
      const record = (_, meta) => {
        window.shown = meta.mediaTime
        v.requestVideoFrameCallback(record)
      }
      v.requestVideoFrameCallback(record)
    })
    await page.waitForFunction(() => document.getElementById('movie').readyState >= 2)
    assert.equal(await el('movie').isVisible(), true)
    await hold(0)
    const details = await el('movie').evaluate((v) => [v.videoWidth, v.videoHeight, v.duration])
    assert.deepEqual(details, [1152, 480, last / fps])
    report.video = details
    await snap('departure')
    await el('speed').selectOption('2')
    await click('play')
    await page.waitForFunction(() => Number(document.querySelector('#seek').value) > 16)
    await click('play')
    assert.equal(await el('movie').evaluate((v) => v.paused && v.playbackRate === 2), true)
    assert.ok(Number(await el('seek').inputValue()) > 16)
    await hold(Number(await el('seek').inputValue()))
    await pair(2)
    await hold(marks[2].frame)
    await click('next')
    await hold(marks[2].frame + 1)
    await click('back')
    await hold(marks[2].frame)
    await click('save')
    assert.equal(await text('seekTo'), String(marks[2].frame))
    await download('videoFile', meta.movie.sha256)
    await key('Escape')
    await pair(6)
    await check(last)
    assert.equal(await el('last').isVisible(), true)
    assert.equal(await imageHash('last'), meta.shots[1].hashes.at(-1).jpeg)
    await click('back')
    await hold(last - 1)
    await click('play')
    await page.waitForFunction(() => !document.getElementById('last').hidden)
    await check(last)
    // Also enter the final sample under normal playback.
    await click('back')
    await click('back')
    await click('back')
    await hold(last - 3)
    await click('play')
    await page.waitForFunction(() => !document.getElementById('last').hidden)
    await check(last)
    await click('play')
    await page.waitForFunction(() => {
      const v = document.getElementById('movie')
      return !v.paused && v.currentTime > 0 && v.currentTime < 10
    })
    await click('compare')
  } else assert.equal(await el('modes').isVisible(), false)
  assert.equal(await el('split').isVisible(), true)
  await el('chart').focus()
  await key('Home')
  await check(0)
  await key('ArrowRight')
  await check(stride)
  await key('End')
  await check(last)
  await key('ArrowLeft')
  await check(last - stride)
  await click('next')
  await check(last)
  await click('back')
  await check(last - stride)
  const box = await el('chart').boundingBox()
  await page.mouse.move(box.x + box.width * 0.78, box.y + 20)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.51, box.y + 15, { steps: 5 })
  await page.mouse.up()
  const target = rows[last][0] * 0.51
  let nearest = 0
  for (let i = 0; i <= last; i += stride)
    if (Math.abs(rows[i][0] - target) < Math.abs(rows[nearest][0] - target)) nearest = i
  await check(nearest)
  await click('visit')
  const visited = Number(await el('seek').inputValue())
  assert.equal(Math.abs(visited - nearest), Math.min(...marks.map((m) => Math.abs(m.frame - nearest))))

  for (const [i, mark] of marks.entries()) {
    await pair(i)
    await check(mark.frame)
    assert.equal(await text('serial'), mark.reference)
    assert.equal(await imageHash('image'), meta.photos[i].sha256)
    assert.equal(await waitImage('image'), 960)
    assert.ok((await el('author').getAttribute('href')).startsWith('https://commons.wikimedia.org/'))
    assert.ok((await el('licence').getAttribute('href')).startsWith('https://creativecommons.org/'))
    await click('photo')
    assert.equal(await imageHash('print'), meta.photos[i].sha256)
    if (i === 3) await snap('photograph')
    await key('Escape')
  }
  for (const [i, { frame, count, p95 }] of views.entries()) {
    await el('seek').evaluate((s, n) => {
      s.value = n
      s.dispatchEvent(new Event('input'))
    }, frame)
    await check(frame)
    for (const [j, id] of ['imA', 'imB'].entries()) {
      assert.equal(await waitImage(id), 1152)
      assert.equal(await imageHash(id), meta.shots[j].hashes[i].jpeg)
    }
    if (count) assert.ok((await text('pair')).includes(p95.map((v) => v.toFixed(1)).join(' → ')))
    else assert.equal(await text('pair'), '지표 표본 없음')
    report.stills.push(frame)
  }
  await pair(2)
  await el('wipe').focus()
  await key('Home')
  assert.equal(await el('split').evaluate((el) => el.style.getPropertyValue('--x')), '0%')
  await key('End')
  assert.equal(await el('split').evaluate((el) => el.style.getPropertyValue('--x')), '100%')
  const wipe = await el('wipe').boundingBox()
  await page.mouse.click(wipe.x + wipe.width * 0.44, wipe.y + wipe.height / 2)
  const fraction = Number(await el('wipe').inputValue())
  assert.ok(fraction > 42 && fraction < 46)
  await snap('ridge')
  await click('save')
  assert.equal(await text('seekTo'), String(marks[2].frame))
  assert.match(await text('runDetail'), /--open=.\/crossing-detail.json --frame=1056 --gate/)
  await download('detailFile', worlds[1])
  await download('baseFile', worlds[0])
  await page.locator('#launch [data-close]').click()
  await click('source')
  assert.equal(await page.locator('#credits li').count(), 7)
  assert.ok((await text('notice')).includes('Copernicus'))
  assert.ok((await text('notice')).includes('Poly Haven'))
  await key('Escape')
  if (await el('expand').isVisible()) {
    await click('expand')
    await page.waitForFunction(() => Boolean(document.fullscreenElement))
    await click('expand')
    await page.waitForFunction(() => !document.fullscreenElement)
  }
  await pair(4)
  await snap('ascent')
  for (const width of [1920, 1440, 1280, 1100, 1024, 930, 820, 720, 520, 390, 340, 320]) {
    await layout(width)
    if (width === 1024 || width === 390) await snap('compare-' + width)
  }
  if (movie) {
    await click('flight')
    await hold(marks[4].frame)
    await layout(320)
    await layout(1440)
    await pair(5)
    await hold(marks[5].frame)
    await snap('east')
  }
  for (const value of ['1440', '2880', '2400', '-1', '9999', '<bad>']) {
    await page.evaluate((v) => {
      location.hash = 'frame=' + v
    }, value)
    const target = ['1440', '2880', '2400'].includes(value) ? Number(value) : 0
    await page.waitForFunction(
      (frame) => document.querySelector('#frame').textContent === '#' + frame,
      target,
    )
    if (movie && target < last) await hold(target)
    else await check(target)
  }
  assert.deepEqual(errors, [])
  await writeFile(join(out, 'checks.json'), json(report))
  console.log(
    'PASS',
    report.html,
    report.stills.length,
    'pairs',
    report.files.length,
    'downloads',
    report.widths.length,
    'layouts',
  )
} finally {
  await browser.close()
}
