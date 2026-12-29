import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { withGpuLock } from '../../../../../packages/rendering/tools/gpu-guard'
import { hash } from '../improvement/reference.mjs'

const dir = resolve(process.argv[2], 'inspection')
const output = join(dir, 'qa')
mkdirSync(output, { recursive: true })
await withGpuLock(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage({ locale: 'ko-KR', viewport: { width: 1440, height: 970 } })
    const faults: string[] = []
    page.on('pageerror', (error) => faults.push(error.message))
    page.on('request', (request) => {
      if (!request.url().startsWith('file:')) faults.push(request.url())
    })
    const start = pathToFileURL(join(dir, 'index.html')).href
    await page.goto(start)
    const opening = await page.evaluate(
      () => JSON.parse(document.getElementById('data')!.textContent!).opening as string,
    )
    const rows = (await page.evaluate(() =>
      JSON.parse(document.getElementById('data')!.textContent!).entries.map((v: any) => ({
        id: v.id,
        width: v.width,
        height: v.height,
        status: v.native[1].status,
        simultaneous: [v.native, v.gl, v.cpu].every((x) => x[1].status === 'pass'),
        before: v.native[0].status,
        changed: v.changed,
        group: v.group,
        hasInputs: !!v.inputs,
        lower: v.cpu[1].emss != null && v.cpu[1].emss < v.cpu[0].emss,
        negative: !!v.negative,
        period: !!v.pattern?.courses,
        restored: !!v.pattern?.counts?.[1] && !v.pattern.counts[0],
        spacing: v.pattern?.counts?.[1] === false,
      })),
    )) as {
      id: string
      width: number
      height: number
      status: string
      simultaneous: boolean
      before: string
      changed: boolean
      group: string
      hasInputs: boolean
      lower: boolean
      negative: boolean
      period: boolean
      restored: boolean
      spacing: boolean
    }[]
    assert.equal(rows.length, 878)
    const images = page.locator('figure img')
    const name = () => page.locator('#items a[aria-current=true]').getAttribute('data-id')
    const count = () => page.locator('#items a').count()
    async function ready(id: string) {
      const data = rows.find((r) => r.id === id)!
      assert.equal(await name(), id)
      const dims = await images.evaluateAll(async (elements) =>
        Promise.all(
          elements.map(async (element) => {
            const image = element as HTMLImageElement
            await image.decode()
            return [image.naturalWidth, image.naturalHeight]
          }),
        ),
      )
      assert.deepEqual(dims, Array(3).fill([data.width, data.height * 3]))
      assert.equal(await page.locator('#trio img:visible').count(), 3)
      assert.equal(await page.locator('#stats tbody tr').count(), 10)
      assert.equal(await page.locator('#params p').count(), data.hasInputs ? 4 : 0)
      assert.equal((await page.locator('#quick').textContent())!.includes('반복 간격'), data.period)
      assert.ok((await page.locator('#sphere').getAttribute('href'))?.endsWith('&material=' + id))
      assert.equal(await page.locator('#source').getAttribute('href'), 'https://polyhaven.com/a/' + id)
    }
    async function screenshot(file: string) {
      const width = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      assert.ok(width <= 1, file + ' overflows by ' + width)
      await page.screenshot({ path: join(output, file + '.png'), fullPage: true })
    }
    const sample = (name: string) =>
      page.locator('#trio').screenshot({ path: join(output, 'plates-' + name + '.png') })
    assert.equal(await count(), rows.length)
    await ready(opening)
    await sample('representative')
    await screenshot('representative')
    await page.goto(start + '#brick_wall_11')
    await page.locator('#items [data-id="brick_wall_11"][aria-current=true]').waitFor()
    await ready('brick_wall_11')
    await screenshot('brick_wall_11')
    await sample('brick_wall_11')
    const picture = async () => hash(await page.locator('figure .tile').first().screenshot())
    const lit = [await picture()]
    for (const l of [0, 2]) {
      await page.click('[data-light="' + l + '"]')
      lit.push(await picture())
    }
    assert.equal(new Set(lit).size, 3)
    await page.keyboard.press('2')
    assert.equal(await picture(), lit[0])
    await page.click('[data-zoom="1"]')
    const tile = await page.locator('figure .tile').first().boundingBox()
    assert.ok(tile)
    const left = () =>
      images.evaluateAll((elements) => elements.map((e) => parseFloat((e as HTMLElement).style.left)))
    const prev = await left()
    await page.mouse.move(tile.x + 41, tile.y + 70)
    await page.mouse.down()
    await page.mouse.move(tile.x + 96, tile.y + 97, { steps: 6 })
    await page.mouse.up()
    const next = await left()
    assert.deepEqual(
      next.map((x, i) => Math.round(x - prev[i])),
      [55, 55, 55],
    )
    await page.click('[data-zoom="2"]')
    await screenshot('zoom')
    await page.click('[data-zoom="0"]')
    await page.click('#layers summary')
    assert.equal(await page.locator('#charts table:visible').count(), 2)
    await page.fill('#q', 'bark willow 02')
    await ready('bark_willow_02')
    await screenshot('bark_willow_02')
    await sample('bark_willow_02')
    await page.click('#layers summary')
    for (const id of ['concrete_debris', 'concrete_wall_009', 'moon_track_02']) {
      await page.fill('#q', id)
      await ready(id)
      await sample(id)
    }
    await page.fill('#q', 'no_material_with_that_name')
    assert.equal(await count(), 0)
    assert.ok(await page.locator('#empty').isVisible())
    await page.click('#reset')
    const filters: Record<string, number> = {}
    for (const status of [
      'pass',
      'fail',
      'incomplete',
      'promoted',
      'simultaneous',
      'lower',
      'changed',
      'retained',
      'period',
      'restored',
      'spacing',
    ]) {
      await page.selectOption('#status', status)
      filters[status] = await count()
      const filter = (r: (typeof rows)[number]) => {
        if (status === 'changed') return r.changed
        if (status === 'retained') return !r.changed
        if (status === 'promoted') return r.status === 'pass' && r.before !== 'pass'
        if (status === 'simultaneous') return r.simultaneous
        if (status === 'lower') return r.lower
        if (status === 'period' || status === 'restored' || status === 'spacing') return r[status]
        return r.status === status
      }
      assert.equal(filters[status], rows.filter(filter).length)
    }
    await page.click('#reset')
    for (const kind of ['control', 'joint', 'patch', 'joint+patch']) {
      await page.selectOption('#scope', kind)
      filters[kind] = await count()
      assert.equal(filters[kind], rows.filter((v) => v.group.includes(kind)).length)
    }
    assert.equal(filters.control, 270)
    assert.deepEqual([filters.joint, filters.patch, filters['joint+patch']], [293, 410, 95])
    if (rows.some((r) => r.hasInputs)) {
      assert.equal(filters.period, 223)
      assert.equal(rows.filter((r) => r.hasInputs).length, 608)
    }
    await page.click('#reset')
    await page.selectOption('#sort', 'gain')
    const leader = await name()
    assert.ok(leader)
    await ready(leader)
    await screenshot('gain')
    await sample('gain')
    await page.click('#next')
    assert.notEqual(leader, await name())
    await page.keyboard.press('ArrowLeft')
    assert.equal(leader, await name())
    const nonSquare = rows.find((v) => v.width !== v.height)!.id
    await page.fill('#q', nonSquare)
    await ready(nonSquare)
    const missing = rows.find((v) => v.negative)!.id
    await page.fill('#q', missing)
    await ready(missing)
    assert.ok((await page.locator('#result').textContent())?.includes('원본 법선'))
    await page.fill('#q', 'brick_crosswalk')
    await ready('brick_crosswalk')
    await page.setViewportSize({ width: 390, height: 844 })
    await page.evaluate(() => window.scrollTo(0, 0))
    await screenshot('phone')
    await page.setViewportSize({ width: 1024, height: 768 })
    await screenshot('tablet')
    assert.deepEqual(faults, [])
    const report = {
      browser: browser.version(),
      count: rows.length,
      leader,
      opening,
      filters,
      nonSquare,
      missing,
      lit,
    }
    writeFileSync(join(output, 'checks.json'), JSON.stringify(report, null, 2) + '\n')
    console.log(report)
  } finally {
    await browser.close()
  }
})
