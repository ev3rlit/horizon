// Reproduce the documentation plates after the engine runs in examples/studio/tests/matterhorn.mjs.
// Read only the saved frames. Labels sit outside the images. No colour adjustment.
import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { chromium } from 'playwright'

const dir = 'artifacts/matterhorn/webgpu/'
const source = JSON.parse(await readFile('examples/studio/worlds/09-matterhorn.json'))
for (const name of ['hero', 'motion', 'final', 'shore'])
  assert.deepEqual(JSON.parse(await readFile(dir + name + '/D-full-low.json')), source)
for (const name of ['A', 'D'])
  assert.deepEqual(
    JSON.parse(await readFile(dir + 'matrix/' + name + '.json')),
    JSON.parse(await readFile(dir + 'motion/' + name + '.json')),
  )

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH,
  chromiumSandbox: true,
})
try {
  const page = await browser.newPage()
  const uri = async (file) => {
    const mime = file.endsWith('.jpg') ? 'jpeg' : 'png'
    return 'data:image/' + mime + ';base64,' + (await readFile(dir + file)).toString('base64')
  }
  async function publish(file, rows, width = 720, title = '', note = '') {
    const items = await Promise.all(
      rows.map(async ([caption, ...paths]) => ({
        caption,
        images: await Promise.all(paths.map(uri)),
      })),
    )
    const encoded = await page.evaluate(
      async ({ items, width, title, note }) => {
        const pad = title ? 24 : 0
        const gutter = 12
        const rowTitle = title ? 46 : 0
        const heading = title ? 58 : 0
        const canvas = document.createElement('canvas')
        const cols = items[0].images.length
        canvas.width = pad * 2 + cols * width + (cols - 1) * gutter
        for (const item of items) {
          item.images = await Promise.all(
            item.images.map(async (src) => {
              const img = new Image()
              img.src = src
              await img.decode()
              return img
            }),
          )
          const img = item.images[0]
          item.w = Math.min(width, img.naturalWidth)
          item.h = Math.round((item.w * img.naturalHeight) / img.naturalWidth)
        }
        canvas.height = heading + pad + items.reduce((v, item) => v + rowTitle + item.h, 0)
        const ctx = canvas.getContext('2d', { alpha: false })
        ctx.imageSmoothingQuality = 'high'
        ctx.fillStyle = '#10191e'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        const label = (text, x, y, size, color, weight) => {
          ctx.font = weight + ' ' + size + 'px system-ui, "Apple SD Gothic Neo", sans-serif'
          ctx.fillStyle = color
          ctx.fillText(text, x, y)
        }
        if (title) {
          label(title, pad, 43, 28, '#f6fbff', 700)
          ctx.textAlign = 'right'
          label(note, canvas.width - pad, 42, 17, '#bbd1d6', 450)
          ctx.textAlign = 'left'
        }
        let y = heading
        for (const { caption, images, w, h } of items) {
          for (const [j, img] of images.entries()) {
            const x = pad + j * (width + gutter)
            if (caption[j]) label(caption[j], x, y + 32, 20, '#a8e5d7', 600)
            ctx.drawImage(img, x + (width - w) / 2, y + rowTitle, w, h)
          }
          y += rowTitle + h
        }
        return canvas.toDataURL('image/jpeg', 0.955).split(',')[1]
      },
      { items, width, title, note },
    )
    await writeFile('docs/stills/' + file + '.jpg', Buffer.from(encoded, 'base64'))
  }
  for (const [view, name] of [
    ['bank', '호숫가'],
    ['overlook', '산길 조망'],
  ]) {
    const shot = (id, suffix = '') => 'matrix/' + id + '-' + view + suffix + '.png'
    const check = (id, key) => 'checks/' + id + '-' + key + '-' + view + '.png'
    const note = 'WebGPU   /   1200 × 500   /   198 f   /   식생 0'
    const key = 'matterhorn-' + view
    await publish(
      key + '-matrix',
      [
        [['A    기준 지형과 조명', 'B    빙퇴석 능선 추가'], shot('A'), shot('B')],
        [['C    구름 두께로 계산한 그림자', 'D    빙퇴석과 구름 그림자'], shot('C'), shot('D')],
      ],
      720,
      '마터호른    /    ' + name,
      note,
    )
    await publish(
      key + '-checks',
      [
        [['A    무채색 무광', 'D    무채색 무광'], check('A', 'clay'), check('D', 'clay')],
        [['A    축소  320 px', 'D    축소  320 px'], shot('A', '-320'), shot('D', '-320')],
        [['A    휘도', 'D    휘도'], shot('A', '-gray'), shot('D', '-gray')],
        [['A    표면 맵  512 px', 'D    표면 맵  512 px'], check('A', 'low'), check('D', 'low')],
      ],
      672,
      '형태와 빛    /    ' + name,
      note,
    )
  }
  await publish(
    'matterhorn-grass',
    ['bank', '30cm'].map((id) => {
      const name = id === 'bank' ? '호숫가' : '지면 위 30 cm'
      return [
        ['원본 맵    /    ' + name, '512 px    /    ' + name],
        'final/D-full-' + id + '.png',
        'final/D-full-low-' + id + '.png',
      ]
    }),
    720,
    '지표와 식생    /    D',
    'WebGPU   /   1200 × 500   /   198 f',
  )
  const shore = ['D-full-low', 'D-full-bank-low', 'D-full-gravel-low']
  await publish(
    'matterhorn-shore',
    ['bay', '30cm'].map((id) => [
      ['기본', '다층 지표', '다층 지표와 자갈 변위'].map(
        (name) => name + (id === 'bay' ? '    /    물가' : '    /    30 cm'),
      ),
      ...shore.map((key) => 'shore/' + key + '-' + id + '.png'),
    ]),
    520,
    '호수의 자갈밭    /    선택 재질',
    'WebGPU   /   표면 맵 512 px   /   198 f',
  )
  const frames = [0, 198, 450, 719]
  await publish(
    'matterhorn-motion',
    [
      ['A', 'A'],
      ['D', 'D'],
      ['D-full-low', 'D  ·  식생  ·  512 px'],
    ].map(([id, name]) => [
      frames.map((i) => name + '    /    ' + (i / 24).toFixed(2) + ' s'),
      ...frames.map((i) => 'motion/' + id + '-' + i + '.jpg'),
    ]),
    408,
    '호숫가를 따라 걷는 30초',
    'WebGPU   /   1200 × 500   /   24 fps   /   720 f',
  )
  for (const id of ['pass', 'bank', 'north', 'crown'])
    await publish(
      id === 'pass' ? '09-matterhorn' : 'matterhorn-' + id,
      [[[], 'hero/D-full-low-' + id + '.png']],
      1920,
    )
} finally {
  await browser.close()
}
