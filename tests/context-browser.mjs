import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { test, before, after } from 'node:test'

const dir = resolve(process.env.OUT ?? 'artifacts/reactive-context/browser')
const software = process.env.SOFTWARE_GPU === '1'
const mac = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const executablePath =
  process.env.CHROMIUM_PATH ??
  (!existsSync(chromium.executablePath()) && existsSync(mac) ? mac : undefined)
const evidence = {
  environment: { node: process.version, platform: process.platform, timezone: 'Asia/Seoul' },
  runs: {},
}
let browser
const builds = new Set()
function buildFor(textOnly) {
  const folder = textOnly ? join(dir, 'text-only') : dir
  if (builds.has(folder)) return folder
  execFileSync(
    process.execPath,
    ['examples/reactive-context/build.mjs', textOnly ? '--text-only' : '--verify'],
    {
      stdio: 'inherit',
      env: { ...process.env, OUT: folder },
    },
  )
  builds.add(folder)
  return folder
}
before(async () => {
  await mkdir(dir, { recursive: true })
  browser = await chromium.launch({
    headless: true,
    executablePath,
    chromiumSandbox: true,
    ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
    args: software ? ['--use-angle=swiftshader', '--disable-accelerated-2d-canvas'] : [],
  })
  const cdp = await browser.newBrowserCDPSession()
  const { gpu } = await cdp.send('SystemInfo.getInfo')
  Object.assign(evidence.environment, {
    browser: browser.version(),
    softwareRequested: software,
    gpu: gpu.auxAttributes?.glRenderer,
    canvas: gpu.featureStatus?.['2d_canvas'],
  })
  await cdp.detach()
  console.log(evidence.environment)
  if (software) {
    assert.match(evidence.environment.gpu, /SwiftShader/i)
    assert.match(evidence.environment.canvas, /software/i)
  }
})
after(async () => {
  await browser?.close()
  await writeFile(join(dir, 'browser.json'), JSON.stringify(evidence, null, 2) + '\n')
})

async function pageFor(
  t,
  { width = 1440, height = 934, production = false, mobile = false, textOnly = false } = {},
) {
  const folder = buildFor(textOnly)
  const page = await browser.newPage({
    viewport: { width, height },
    timezoneId: 'Asia/Seoul',
    locale: 'ko-KR',
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
  })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('request', (req) => {
    if (/^https?:/.test(req.url())) errors.push('External request ' + req.url())
  })
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  page.setDefaultTimeout(8000)
  await page.goto(
    pathToFileURL(join(folder, production || textOnly ? 'index.html' : 'inventory-test.html')).href,
  )
  await page.waitForFunction(
    () => document.body.dataset.ready === 'true' || !document.querySelector('#error').hidden,
  )
  assert.equal(await page.locator('#error').textContent(), '')
  await page.evaluate(async () => {
    await document.fonts.ready
  })
  return page
}
const save = (page, name) =>
  page.screenshot({ path: join(dir, name + '.png'), fullPage: true, scale: 'css' })
const field = (page, id, name) => page.locator('#' + id + ' .' + name)
const set = (key, value) => ({ kind: 'set', key, value })
const locale = (value) => set('locale.language', value)
const scale = (value) => set('ui.textScale', value)
const theme = (value) => set('ui.theme', value)
async function apply(page, id, ...changes) {
  const result = await page.evaluate(([id, patch]) => window.forge.game.apply(id, patch), [id, changes])
  assert(result.ok, JSON.stringify(result))
  return result.value
}
async function inspect(page, id) {
  const data = await page.evaluate((id) => {
    const { game, checkLabels } = window.forge
    const view = game.view(id)
    const { ui, scope } = view
    const panel = document.getElementById(id)
    const stage = panel.querySelector('.stage')
    const box = stage.getBoundingClientRect()
    const button = stage.querySelector('button')
    const native = button.getBoundingClientRect()
    const { rect } = ui.item('equip')
    const art = game.assets.resource(id, 'image')
    const face = game.assets.resource(id, 'font')
    const clip = game.assets.resource(id, 'voice').clip
    const pixels = clip.getChannelData(0)
    const lines = ['itemName', 'remaining', 'equipLabel'].map((key) => {
      const i = ui.item(key)
      const spans = i.typography.lines.map((s) => {
        const c = document.createElement('canvas').getContext('2d')
        c.font = i.typography.font
        c.direction = ui.presentation.direction
        c.textAlign = 'center'
        c.textBaseline = 'middle'
        const measured = c.measureText(s)
        return {
          width: measured.width,
          left: measured.actualBoundingBoxLeft,
          right: measured.actualBoundingBoxRight,
          top: measured.actualBoundingBoxAscent,
          bottom: measured.actualBoundingBoxDescent,
        }
      })
      return { key, rect: i.rect, text: i.text, plan: i.typography, spans }
    })
    return {
      lines,
      button: rect,
      pressed: ui.item('equip').pressed,
      box: { width: box.width, height: box.height },
      native: { x: native.x - box.x, y: native.y - box.y, width: native.width, height: native.height },
      ready: face.face?.status ?? 'fallback',
      family: face.family,
      locale: ui.presentation.locale,
      theme: ui.presentation.theme,
      direction: ui.presentation.direction,
      size: ui.presentation.size,
      layouts: ui.layouts,
      label: button.getAttribute('aria-label'),
      lang: button.closest('section').lang,
      version: [
        scope.version,
        ui.presentation.version,
        Number(stage.querySelector('canvas.game-ui').dataset.version),
        Number(button.closest('section').dataset.version),
      ],
      imageSize: art.image.naturalWidth,
      clip: { duration: clip.duration, audible: pixels.some((n) => Math.abs(n) > 0.01) },
      errors: checkLabels(view),
      width: document.documentElement.scrollWidth,
      viewport: window.innerWidth,
    }
  }, id)
  assert.equal(data.lang, data.locale)
  assert.equal(data.label, data.lines[2].text)
  assert.equal(new Set(data.version).size, 1)
  assert.equal(data.imageSize, 720)
  assert(data.clip.audible && data.clip.duration > 0.4)
  assert.deepEqual(data.errors, [])
  assert(data.width <= data.viewport, 'document overflow')
  const { button, box, lines } = data
  for (const key of ['x', 'y', 'width', 'height'])
    assert(Math.abs(data.native[key] - button[key]) < 1, key + ' hit mismatch')
  assert(button.height >= 44 && button.y + button.height <= box.height + 1)
  assert(lines[0].rect.y + lines[0].rect.height <= lines[1].rect.y)
  assert(lines[1].rect.y + lines[1].rect.height <= button.y)
  for (const { rect, spans, plan } of lines) {
    assert(rect.x >= 0 && rect.x + rect.width <= box.width + 1 && rect.y + rect.height <= box.height + 1)
    assert.equal(plan.overflow, false)
    for (const span of spans) {
      assert(span.width <= rect.width + 1)
      assert(Math.max(span.left, span.right) <= rect.width / 2 + 2)
      assert(Math.max(span.top, span.bottom) <= plan.lineHeight / 2 + 2)
    }
  }
  return data
}
async function ax(page) {
  const cdp = await page.context().newCDPSession(page)
  try {
    const { nodes } = await cdp.send('Accessibility.getFullAXTree')
    return nodes.filter((n) => n.role?.value === 'button' && !n.ignored).map((n) => n.name.value)
  } finally {
    await cdp.detach()
  }
}
const stats = (page) => page.evaluate(() => window.forge.game.assets.stats())
const commands = (page) => page.evaluate(() => window.forge.game.commands)
const waitIdle = (page) => page.waitForFunction(() => !document.querySelector('[aria-busy="true"]'))
const viewIds = ['play', 'previewEn', 'previewJa']

test('fresh production profile, physical buttons, three visible translations, semantic names and one quantity', async (t) => {
  const bare = await pageFor(t, { production: true })
  assert.equal(await bare.evaluate(() => !!window.forge), false)
  assert.equal(await bare.locator('.view').count(), 3)
  await bare.locator('#use').click()
  for (const [id, expected] of [
    ['play', '남은 아이템 1개'],
    ['previewEn', '1 item left'],
    ['previewJa', '残り1個'],
  ]) {
    assert.equal(await bare.locator('#' + id + ' [data-widget=remaining]').textContent(), expected)
  }
  await field(bare, 'previewJa', 'locale').selectOption('en-US')
  await waitIdle(bare)
  assert.equal(await bare.locator('#previewJa [data-widget=equip]').getAttribute('aria-label'), 'Equip')
  await save(bare, 'production')
  const p = await pageFor(t)
  const frames = await Promise.all(viewIds.map((id) => inspect(p, id)))
  assert.deepEqual(
    frames.map((f) => [f.locale, f.size, f.theme, f.ready]),
    [
      ['ko-KR', 16, 'dark', 'loaded'],
      ['en-US', 16, 'light', 'loaded'],
      ['ja-JP', 20, 'dark', 'loaded'],
    ],
  )
  assert.deepEqual(
    frames.map((f) => f.lines.map((i) => i.text)),
    [
      ['철검', '남은 아이템 2개', '장착'],
      ['Iron Sword', '2 items left', 'Equip'],
      ['鉄の剣', '残り2個', '装備'],
    ],
  )
  const names = await ax(p)
  for (const name of ['장착', 'Equip', '装備'])
    assert(names.includes(name), name + ' missing from accessibility tree')
  evidence.runs.initial = { frames, names }
  await save(p, 'inventory')
  await field(p, 'previewJa', 'more').click()
  for (const [key, value] of [
    ['locale.language', 'en-US'],
    ['ui.textScale', '1.5'],
    ['ui.theme', 'light'],
  ])
    await p.locator('dialog [name="' + key + '"]').selectOption(value)
  await save(p, 'settings')
  await p.locator('dialog .submit').click()
  await waitIdle(p)
  const next = await Promise.all(viewIds.map((id) => inspect(p, id)))
  assert.deepEqual(
    next.map((f, i) => f.layouts - frames[i].layouts),
    [0, 0, 1],
  )
  assert.deepEqual([next[2].locale, next[2].size, next[2].theme], ['en-US', 24, 'light'])
  await save(p, 'batch')
  await p.locator('#use').click()
  const one = await inspect(p, 'previewJa')
  assert.equal(one.lines[1].text, '1 item left')
  assert.equal((await stats(p)).resources, 6)
  await p.evaluate(() => window.forge.game.close('previewEn'))
  assert.equal((await stats(p)).resources, 6)
  const active = await inspect(p, 'previewJa')
  const { x, y, width, height } = active.button
  const canvas = field(p, 'previewJa', 'surface')
  await canvas.click({ position: { x: x + width / 2, y: y + height / 2 } })
  assert.deepEqual(await commands(p), ['use', 'equip'])
  assert.equal(await p.locator('#log').textContent(), '장착 1회')
  await p.evaluate(() => window.forge.dispose())
  const final = await stats(p)
  assert.deepEqual([final.resources, final.references, final.pending], [0, 0, 0])
  assert.equal(await p.evaluate(() => document.fonts.size), 0)
  evidence.runs.batch = { next, final }
})

test('narrow German at 150%, RTL with Arabic and numbers, long rows and touch hit coordinates', async (t) => {
  const page = await pageFor(t, { width: 360, height: 844, mobile: true })
  await apply(page, 'play', locale('de-DE'), scale(1.5))
  await apply(page, 'previewEn', locale('ar-EG'), scale(1.5))
  await apply(page, 'previewJa', scale(2))
  const german = await inspect(page, 'play'),
    arabic = await inspect(page, 'previewEn')
  assert.equal(german.size, 24)
  assert(german.lines[1].plan.lines.length > 1)
  assert.equal(german.lines[1].text, 'Noch 2 Gegenstände im Inventar')
  assert.equal(german.ready, 'loaded')
  assert.equal(arabic.ready, 'loaded')
  assert.equal(arabic.direction, 'rtl')
  assert.match(arabic.lines[1].text, /العناصر المتبقية: ٢ من ٢/)
  assert.equal(await page.locator('#previewEn .stage section').getAttribute('dir'), 'rtl')
  const names = await ax(page)
  assert(names.includes('تجهيز') && names.includes('Ausrüsten') && names.includes('装備'))
  const ja = await inspect(page, 'previewJa')
  await save(page, 'narrow')
  const { x, y, width, height } = arabic.button
  await field(page, 'previewEn', 'surface').tap({ position: { x: x + width / 2, y: y + height / 2 } })
  assert.deepEqual(await commands(page), ['equip'])
  await page.locator('#use').tap()
  assert.match((await inspect(page, 'previewEn')).lines[1].text, /١ من ٢/)
  assert.equal((await inspect(page, 'play')).lines[1].text, 'Noch 1 Gegenstand im Inventar')
  await save(page, 'rtl')
  evidence.runs.mobile = { german, arabic, ja, names }
})

test('fonts load before a new frame, a late superseded font is harmless and the current count wins', async (t) => {
  const p = await pageFor(t)
  await p.evaluate(() => {
    const load = FontFace.prototype.load
    FontFace.prototype.load = async function () {
      const actual = await load.call(this)
      await new Promise((resume) => {
        window.releaseFont = resume
      })
      FontFace.prototype.load = load
      return actual
    }
  })
  const before = await inspect(p, 'play')
  await save(p, 'before')
  await field(p, 'play', 'locale').selectOption('de-DE')
  await p.waitForFunction(() => !!window.releaseFont)
  const pending = await inspect(p, 'play')
  assert.deepEqual(pending, before)
  await save(p, 'pending')
  await p.locator('#use').click()
  assert.equal((await inspect(p, 'play')).lines[1].text, '남은 아이템 1개')
  await p.evaluate(() => window.releaseFont())
  await waitIdle(p)
  const after = await inspect(p, 'play')
  assert.equal(after.lines[1].text, 'Noch 1 Gegenstand im Inventar')
  assert.equal(after.label, 'Ausrüsten')
  await save(p, 'after')
  assert((await stats(p)).refreshed > 0)
  await p.evaluate(() => {
    const load = FontFace.prototype.load
    FontFace.prototype.load = async function () {
      const actual = await load.call(this)
      await new Promise((resume) => {
        window.releaseSecond = resume
      })
      FontFace.prototype.load = load
      return actual
    }
  })
  await field(p, 'play', 'locale').selectOption('ar-EG')
  await p.waitForFunction(() => !!window.releaseSecond)
  await field(p, 'play', 'locale').selectOption('ja-JP')
  await waitIdle(p)
  await p.evaluate(() => window.releaseSecond())
  const last = await inspect(p, 'play')
  assert.equal(last.label, '装備')
  assert.equal(last.lines[1].text, '残り1個')
  assert.equal((await stats(p)).cancelled, 1)
  assert.equal(await p.evaluate(() => document.fonts.size), 2)
  evidence.runs.delay = { before, pending, after, last }
})

test('real font fallback, missing glyph diagnostics, quality changes and an undecodable image retain the last good frame', async (t) => {
  const p = await pageFor(t)
  await p.evaluate(() => {
    const original = window.FontFace
    window.FontFace = class extends original {
      constructor(name) {
        super(name, 'local("Everlight deliberately absent font")')
        window.FontFace = original
      }
    }
  })
  await apply(p, 'play', locale('de-DE'))
  assert.equal(await p.locator('#play').getAttribute('data-font'), 'fallback')
  const fallback = await inspect(p, 'play')
  assert.equal(fallback.ready, 'fallback')
  assert.equal((await stats(p)).fallbacks, 1)
  await save(p, 'fallback')
  const bad = await p.evaluate(() =>
    window.forge.missingGlyphs(String.fromCodePoint(0x10ffff), '16px sans-serif', 'de-DE'),
  )
  assert.deepEqual(bad, [String.fromCodePoint(0x10ffff)])
  const picture = async () => p.locator('#play .art').evaluate((el) => el.toDataURL())
  const original = await picture()
  await apply(p, 'play', set('ui.quality', 'low'))
  assert.equal(await p.locator('#play').getAttribute('data-image'), 'simple')
  assert.notEqual(await picture(), original)
  await apply(p, 'play', set('ui.quality', 'high'))
  assert.equal(await picture(), original)
  const stable = await inspect(p, 'play'),
    refs = (await stats(p)).references
  await p.evaluate(() => {
    const Original = window.Image
    window.Image = class extends Original {
      set src(_) {
        super.src = 'data:image/svg+xml,invalid'
      }
    }
    window.restoreImages = () => {
      window.Image = Original
    }
  })
  const result = await p.evaluate(
    (patch) => window.forge.game.apply('play', patch),
    [locale('ar-EG'), theme('light')],
  )
  assert(!result.ok)
  assert.equal(result.error.code, 'context.resource')
  assert.deepEqual(result.error.path, ['image'])
  assert.deepEqual(await inspect(p, 'play'), stable)
  assert.equal((await stats(p)).references, refs)
  await p.evaluate(() => window.restoreImages())
  await apply(p, 'play', locale('ar-EG'))
  assert.equal((await inspect(p, 'play')).label, 'تجهيز')
  evidence.runs.failure = { fallback, rejection: result.error, after: await stats(p) }
})

test('text-only production keeps captions and keyboard controls without embedded speech', async (t) => {
  const p = await pageFor(t, { textOnly: true })
  assert.equal(
    await p.evaluate(
      () => !!window.forge || document.documentElement.innerHTML.includes('data:audio/wav;base64,'),
    ),
    false,
  )
  assert.match(await p.locator('#subtitle').textContent(), /자막 미리보기/)
  await field(p, 'play', 'more').click()
  assert.equal(await p.locator('dialog [name="locale.voiceLanguage"]').isDisabled(), true)
  await p.locator('dialog [name="locale.language"]').selectOption('en-US')
  await p.locator('dialog [name="locale.subtitleLanguage"]').selectOption('ja-JP')
  await p.locator('dialog .submit').click()
  await waitIdle(p)
  await field(p, 'play', 'locale').focus()
  await p.keyboard.press('Tab')
  assert.equal(await p.locator(':focus').getAttribute('aria-label'), 'Equip')
  await p.keyboard.press('Enter')
  const caption = await p.locator('#subtitle').textContent()
  const language = await p.locator('#subtitle').getAttribute('lang')
  const actions = await p.locator('#log').textContent()
  assert.deepEqual([caption, language, actions], ['鉄の剣を装備しました。', 'ja-JP', '장착 1회'])
  assert.equal(await p.locator('#error').textContent(), '')
  evidence.runs.textOnly = { caption, language, actions }
  await save(p, 'text-only')
})

test('native focus and a retained utterance survive display, voice and subtitle changes', async (t) => {
  const p = await pageFor(t)
  await field(p, 'play', 'locale').focus()
  await p.keyboard.press('Tab')
  const focused = () =>
    p.evaluate(() => [document.activeElement.dataset.widget, window.forge.game.view('play').ui.focused])
  assert.deepEqual(await focused(), ['equip', 'equip'])
  const snapshot = await p.evaluate(() => {
    window.forge.game.pause(true)
    return window.forge.game.snapshot()
  })
  await apply(
    p,
    'play',
    set('locale.voiceLanguage', 'ko-KR'),
    set('locale.subtitleLanguage', 'ja-JP'),
    locale('en-US'),
  )
  assert.deepEqual(await focused(), ['equip', 'equip'])
  assert.equal((await inspect(p, 'play')).label, 'Equip')
  assert.deepEqual(await p.evaluate(() => window.forge.game.snapshot()), snapshot)
  await p.evaluate(() => window.forge.game.pause(false))
  await p.keyboard.press('Enter')
  await p.waitForFunction(() =>
    window.forge.events.some((e) => e.action === 'start' && e.id === 'ko-KR'),
  )
  assert.deepEqual(await commands(p), ['equip'])
  assert.equal(await p.locator('#subtitle').textContent(), '鉄の剣を装備しました。')
  await apply(
    p,
    'play',
    set('locale.voiceLanguage', 'en-US'),
    set('locale.subtitleLanguage', 'ko-KR'),
    locale('ja-JP'),
  )
  const events = () =>
    p.evaluate(() =>
      window.forge.events.filter((e) => e.key === 'voice').map((e) => e.action + ':' + e.id),
    )
  const during = await events()
  assert(!during.includes('release:ko-KR') && !during.includes('end:ko-KR'))
  assert.equal((await stats(p)).references, 10)
  await save(p, 'speaking')
  await p.waitForFunction(() =>
    window.forge.events.some((e) => e.action === 'release' && e.key === 'voice' && e.id === 'ko-KR'),
  )
  await p.keyboard.press('Enter')
  await p.waitForFunction(() => window.forge.events.some((e) => e.action === 'end' && e.id === 'en-US'))
  assert.equal(await p.locator('#subtitle').textContent(), '철검을 장착했습니다.')
  const order = await events()
  assert.deepEqual(
    order.filter((e) => /^(start|end):|^release:ko-KR/.test(e)),
    ['start:ko-KR', 'end:ko-KR', 'release:ko-KR', 'start:en-US', 'end:en-US'],
  )
  assert.deepEqual(await commands(p), ['equip', 'equip'])
  assert.equal((await stats(p)).references, 9)
  const last = await inspect(p, 'play')
  assert.equal(last.locale, 'ja-JP')
  evidence.runs.voice = { order, during, last }
})
