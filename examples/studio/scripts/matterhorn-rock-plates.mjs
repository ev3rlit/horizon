// Render the comparison from actual engine frames. No images are fetched
// from the network. All differences are computed before JPEG/video encoding.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { PNG } from 'pngjs'
import { measureRGB } from '../../../tests/pixels.mjs'
import { compareMovie } from './matterhorn-rock-movie.mjs'

const dir = 'artifacts/matterhorn/pass'
const file = (name) => join(dir, name)
const read = (name) => readFile(file(name))
const json = async (name) => JSON.parse(await read(name))
const { config, report } = await json('webgpu/report.json')
const { report: cost } = await json('cost/report.json')
const { report: levels } = await json('levels/report.json')
const { runs: levelRuns } = await json('levels/runs.json')
const { runs: webglRuns } = await json('webgl/runs.json')
const { report: webgl } = await json('webgl/report.json')
const { report: detail } = await json('detail/report.json')
const { runs: detailRuns } = await json('detail/runs.json')
const { runs } = await json('webgpu/runs.json')
const { runs: studies } = await json('study/runs.json')
const { runs: clips } = await json('movie/runs.json')
assert.equal(config.width, 1280)
assert.equal(config.height, 720)
const modes = ['indexed', 'full', 'virtual']
for (const run of [...runs, ...clips, ...levelRuns, ...webglRuns, ...detailRuns]) {
  assert.deepEqual(run.camera, runs[0].camera)
  assert.deepEqual(run.bookmarks, runs[0].bookmarks)
}
const fullClip = clips.find((r) => r.mode === 'full').frames
const virtualClip = clips.find((r) => r.mode === 'virtual').frames
assert.equal(fullClip.length, 720)
assert.equal(virtualClip.length, 720)
for (let i = 0; i < 720; i++) {
  assert.equal(fullClip[i].i, i)
  assert.equal(virtualClip[i].i, i)
  assert.deepEqual(fullClip[i].pose, virtualClip[i].pose)
}
const positions = [
  ['grain', '30cm', 620, 329, 1],
  ['ledge', '2m', 680, 408, 1],
  ['turn', '10m', 565, 364, 1],
  ['ridge', '50m', 604, 364, 3],
  ['aerial', '200m', 644, 362, 7],
]
const all = [...positions, ['wall', '암반 아래'], ['pass', '고갯길']]
const scene = (name, id) =>
  (modes.includes(name) || name === 'empty' ? 'webgpu/' : 'study/') + name + '-' + id + '.png'
const timings = {}
for (const mode of modes) {
  const list = runs.filter((r) => r.mode === mode)
  assert.equal(list.length, 2)
  timings[mode] = list.map((run) => ({
    firstMs: run.firstMs,
    readyMs: run.readyMs,
    initial: run.initialRequests,
    tour: run.requests,
    evictions: run.endScans.map((s) => s.evictions),
    pages: run.endScans.map((s) => s.resident),
    returnMax: run.shots.grain.returnDiff.max,
    repeatMax: Math.max(...Object.values(run.shots).map((row) => row.repeatDiff?.max ?? 0)),
  }))
}
const imageCounts = {}
for (const [id] of all) {
  const a = await read(scene('full', id)),
    b = await read(scene('virtual', id))
  assert.deepEqual(measureRGB(a, b), report.virtual[id].diff)
  const { data: p } = PNG.sync.read(a),
    { data: q } = PNG.sync.read(b)
  let count = 0
  for (let i = 0; i < p.length; i += 4) {
    const e = Math.max(
      Math.abs(p[i] - q[i]),
      Math.abs(p[i + 1] - q[i + 1]),
      Math.abs(p[i + 2] - q[i + 2]),
    )
    if (e) count++
    p[i] = p[i + 1] = p[i + 2] = Math.min(255, 8 * e)
  }
  imageCounts[id] = count
  await writeFile(
    file('webgpu/diff-' + id + '.png'),
    PNG.sync.write({ data: p, width: config.width, height: config.height }),
  )
}
const material = {}
for (const id of ['grain', 'wall', 'pass']) {
  const a = await read(scene('virtual', id))
  assert.ok(measureRGB(a, await read('study/virtual-' + id + '.png')).mean < 0.01)
  material[id] = measureRGB(a, await read(scene('low', id)))
}
const movie = virtualClip.filter((s) => s.diff).map(({ i, diff }) => ({ i, ...diff }))
assert.equal(movie.length, 31)
const levelTransfers = [...levelRuns, ...webglRuns].map((run) => ({
  api: run.device.api,
  mode: run.mode,
  scans: run.render.virtualGeometry.scans,
  initial: run.initialRequests,
  sevenViews: run.requests,
}))
assert.ok(report.virtual.grain.diff.mean < 0.01)
for (const [id] of all) {
  assert.equal(levels.virtual[id].triangles, report.virtual[id].triangles)
  assert.equal(webgl.virtual[id].triangles, 452656)
  for (const mode of ['root', 'balanced']) {
    const a = await read(scene('full', id))
    const b = await read('levels/' + mode + '-' + id + '.png')
    assert.deepEqual(measureRGB(a, b), levels[mode][id].diff)
  }
}
const stats = {
  config,
  device: runs[1].device,
  scans: runs.find((r) => r.mode === 'virtual').render.virtualGeometry.scans,
  timings,
  report,
  cost,
  levels,
  webgl,
  detail,
  levelTransfers,
  imageCounts,
  material,
  movie,
  movieFrames: virtualClip.length,
  movieWaiting: virtualClip.filter((s) => s.missing).map(({ i, missing }) => ({ i, missing })),
  lowMaps: studies.find((s) => s.mode === 'low').maps,
}
await writeFile('docs/measurements/matterhorn-rocks.json', JSON.stringify(stats, null, 2) + '\n')
const viewer = (await readFile('examples/studio/scripts/matterhorn-rock-viewer.html', 'utf8')).replace(
  /\/\*BENCHMARK\*\/\s*null/,
  JSON.stringify({ config, report, levels, detail, imageCounts, positions: all }),
)
await writeFile(file('index.html'), viewer)

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
  args: ['--disk-cache-size=2097152', '--disable-gpu-shader-disk-cache'],
})
try {
  const page = await browser.newPage()
  const uri = async (name) => 'data:image/png;base64,' + (await read(name)).toString('base64')
  async function plate(name, title, note, rows, width = 576, height = 324) {
    const data = await Promise.all(
      rows.map(async (row) =>
        Promise.all(
          row.map(async ([label, path, crop, mono]) => ({ label, src: await uri(path), crop, mono })),
        ),
      ),
    )
    const output = await page.evaluate(
      async ({ data, title, note, width, height }) => {
        const pad = 24,
          gap = 12
        const canvas = document.createElement('canvas')
        canvas.width = pad * 2 + data[0].length * (width + gap) - gap
        canvas.height = 60 + (height + 46) * data.length + pad
        const ctx = canvas.getContext('2d', { alpha: false })
        ctx.fillStyle = '#0e191d'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        const label = (text, x, y, size, color, weight = 550) => {
          ctx.font = weight + ' ' + size + 'px system-ui, "Apple SD Gothic Neo", sans-serif'
          ctx.fillStyle = color
          ctx.fillText(text, x, y)
        }
        label(title, pad, 44, 27, '#f6faf7', 700)
        ctx.textAlign = 'right'
        label(note, canvas.width - pad, 43, 17, '#b7c9cb', 450)
        ctx.textAlign = 'left'
        for (let [i, row] of data.entries())
          for (let [j, item] of row.entries()) {
            const x = pad + j * (width + gap),
              y = 60 + i * (height + 46)
            label(item.label, x, y + 32, 18, '#a7e6d2')
            const im = new Image()
            im.src = item.src
            await im.decode()
            ctx.imageSmoothingEnabled = !item.crop
            ctx.imageSmoothingQuality = 'high'
            ctx.drawImage(im, ...(item.crop ?? [0, 0, im.width, im.height]), x, y + 46, width, height)
            if (item.mono) {
              const region = ctx.getImageData(x, y + 46, width, height)
              const linear = (v) => (v <= 10 ? v / 3294.6 : ((v / 255 + 0.055) / 1.055) ** 2.4)
              const p = region.data
              for (let k = 0; k < p.length; k += 4) {
                const l = 0.2126 * linear(p[k]) + 0.7152 * linear(p[k + 1]) + 0.0722 * linear(p[k + 2])
                p[k] =
                  p[k + 1] =
                  p[k + 2] =
                    255 * (l <= 0.0031308 ? 12.92 * l : 1.055 * l ** (1 / 2.4) - 0.055)
              }
              ctx.putImageData(region, x, y + 46)
            }
          }
        return canvas.toDataURL('image/jpeg', 0.96).split(',')[1]
      },
      { data, title, note, width, height },
    )
    await writeFile('docs/stills/matterhorn-rocks-' + name + '.jpg', Buffer.from(output, 'base64'))
  }
  await plate(
    'distance',
    '같은 암반을 바라본 다섯 거리',
    '전체 상세도  /  가상화  /  최대 채널 차이 ×8',
    positions.map(([id, d, x, y, z]) => {
      const crop = [x - 210 / z, y - 105 / z, 420 / z, 210 / z]
      const v = report.virtual[id]
      return [
        [d + '   ·   최상세 고정' + (z > 1 ? '   ·   ' + z + '배 확대' : ''), scene('full', id), crop],
        ['가상화   ·   ' + v.triangles.toLocaleString('en-US') + '면', scene('virtual', id), crop],
        [
          '차이 ×8   ·   ' + imageCounts[id].toLocaleString('en-US') + '픽셀 변경',
          'webgpu/diff-' + id + '.png',
          crop,
        ],
      ]
    }),
    420,
    210,
  )
  const pair = (mode, cap) =>
    ['wall', 'pass'].map((id, i) => [cap + '   ·   ' + (i ? '고갯길' : '암반 아래'), scene(mode, id)])
  await plate('matrix', '암반 배치와 구름 그림자', '프레임 198   /   노출 0.99   /   같은 카메라', [
    pair('bare', 'A   기존 지형'),
    pair('sun', 'B   암반 추가'),
    pair('empty', 'C   구름 그림자'),
    pair('virtual', 'D   암반과 구름 그림자'),
  ])
  await plate('checks', '재질을 걷어 낸 고갯길', '왼쪽   배치 전     /     오른쪽   배치 후', [
    [
      ['무광 지면', scene('clayEmpty', 'wall')],
      ['무광 지면과 암반', scene('clay', 'wall')],
    ],
    [
      ['휘도', scene('empty', 'wall'), null, true],
      ['휘도', scene('virtual', 'wall'), null, true],
    ],
    [
      ['512px 지표', scene('empty', 'wall')],
      ['512px 지표와 스캔', scene('low', 'wall')],
    ],
    [
      ['일반 지표', scene('empty', 'wall')],
      ['클러스터 표시', scene('clusters', 'wall')],
    ],
  ])
  await plate(
    'small',
    '고갯길 축소 검사',
    '320 × 180',
    [
      [
        ['기존 지형', scene('empty', 'pass')],
        ['암반 추가', scene('virtual', 'pass')],
      ],
      [
        ['기존 지형', scene('empty', 'wall')],
        ['암반 추가', scene('virtual', 'wall')],
      ],
    ],
    320,
    180,
  )
  await plate(
    'material',
    '표면 해상도와 클러스터',
    '왼쪽   스캔 맵 512px     /     오른쪽   원래 해상도',
    [
      [
        ['30cm   ·   512px', scene('low', 'grain')],
        ['30cm   ·   4K 색상, 2K 법선, 1K ARM', scene('virtual', 'grain')],
      ],
      [
        ['암반 아래   ·   512px', scene('low', 'wall')],
        ['암반 아래   ·   원래 해상도', scene('virtual', 'wall')],
      ],
      [
        ['클러스터   ·   근접', scene('clusters', 'grain')],
        ['클러스터   ·   고갯길', scene('clusters', 'pass')],
      ],
    ],
  )
  await plate(
    'levels',
    '화면 오차 목표와 형상 변화',
    'WebGPU   /   같은 재질과 시점',
    positions.map(([id, d, x, y, z]) => {
      const crop = [x - 210 / z, y - 105 / z, 420 / z, 210 / z]
      return ['root', 'balanced', 'virtual'].map((mode, i) => [
        d +
          '   ·   ' +
          ['기본 형상', '1.4px', '0.6px'][i] +
          '   ·   ' +
          levels[mode][id].triangles.toLocaleString('en-US') +
          '면',
        mode === 'virtual' ? scene(mode, id) : 'levels/' + mode + '-' + id + '.png',
        crop,
      ])
    }),
    420,
    210,
  )
  await plate(
    'fallback',
    'WebGL 2에서의 근접 형상',
    '같은 카메라와 재질   /   고정 메시',
    ['grain', 'wall'].map((id, i) =>
      ['proxy', 'virtual'].map((mode) => [
        (i ? '암반 아래' : '30cm') +
          '   ·   ' +
          (mode === 'proxy' ? '기본 형상 9,552면' : '중간 단계 452,656면'),
        'webgl/' + mode + '-' + id + '.png',
      ]),
    ),
  )
  await plate(
    'rail',
    '암반에서 호수까지',
    '30초   /   24fps   /   가상화',
    [
      [0, 144],
      [240, 360],
      [528, 719],
    ].map((pair) =>
      pair.map((i) => [(i / 24).toFixed(i === 719 ? 2 : 0) + '초', 'movie/virtual-' + i + '.png']),
    ),
  )
  if (!process.argv.includes('--stills')) await compareMovie(page, file('movie'), fullClip, virtualClip)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(pathToFileURL(resolve(file('index.html'))).href)
  await page.waitForFunction(() => document.querySelector('video').duration === 30)
  await page.evaluate(() => {
    document.querySelector('video').currentTime = 11
  })
  await page.waitForFunction(() => {
    const video = document.querySelector('video')
    return !video.seeking && video.readyState >= 2 && video.videoWidth === 1920
  })
  for (const w of [1360, 390]) {
    await page.setViewportSize({ width: w, height: 900 })
    for (const [id] of all) {
      await page.click('button[data-id="' + id + '"]')
      await page.waitForFunction(() =>
        [...document.images].every((im) => im.complete && im.naturalWidth === 1280),
      )
      if (['grain', 'wall', 'pass'].includes(id)) {
        const sizes = await page.evaluate(async () => {
          const links = [...document.querySelectorAll('#detail a')]
          return Promise.all(
            links.map(async (a) => {
              const im = new Image()
              im.src = a.href
              await im.decode()
              return [im.naturalWidth, im.naturalHeight]
            }),
          )
        })
        assert.deepEqual(sizes, [
          [2560, 1440],
          [2560, 1440],
        ])
      } else assert.ok(await page.locator('#detail').isHidden())
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    for (const mode of [
      'empty',
      'indexed',
      'diff',
      'clay',
      'clusters',
      'low',
      'balanced',
      'root',
      'webgl',
      'full',
    ]) {
      await page.selectOption('#comparison', mode)
      await page.waitForFunction((mode) => {
        const im = document.querySelector('#before')
        const src = mode === 'webgl' ? '/webgl/virtual-pass.png' : '/' + mode + '-pass.png'
        return im.complete && im.naturalWidth === 1280 && im.src.endsWith(src)
      }, mode)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    await page.locator('#split').press('ArrowLeft')
    assert.equal(await page.locator('#split').inputValue(), '49.75')
    await page.locator('#split').press('ArrowRight')
    await page.locator('#zoom').click()
    assert.equal(await page.locator('#zoom').getAttribute('aria-pressed'), 'true')
    await page.locator('#zoom').click()
    await page.screenshot({ path: file('viewer-' + w + '.jpg'), quality: 91, fullPage: true })
  }
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
