import { parseArgs } from 'node:util'
import { resolve, join } from 'node:path'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { browserTest } from '../tests/browser.mjs'

const { values: flags } = parseArgs({
  options: {
    world: { type: 'string', default: 'worlds/09-black-mountains.json' },
    view: { type: 'string', default: 'screeField' },
    prefix: { type: 'string', default: '' },
    width: { type: 'string', default: '1440' },
    height: { type: 'string' },
    samples: { type: 'string', default: '32' },
    bounces: { type: 'string', default: '2' },
    out: { type: 'string', default: 'artifacts/mountain-light' },
  },
})
if (!/^[a-zA-Z0-9_-]{0,48}$/.test(flags.prefix)) throw Error('출력 이름을 확인하세요.')
const views = flags.view.split(',')
if (!views.every((s) => /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/.test(s))) throw Error('시점 ID를 확인하세요.')
const raw = await readFile(flags.world, 'utf8')
const sha256 = (input) => createHash('sha256').update(input).digest('hex')
const output = resolve(flags.out)
const width = Number(flags.width)
const options = {
  width,
  height: flags.height ? Number(flags.height) : Math.round(width / 2.4),
  samples: Number(flags.samples),
  bounces: Number(flags.bounces),
}
await mkdir(output, { recursive: true })
process.env.NATIVE_GPU = '1'
await browserTest(async (browser, url) => {
  const page = await browser.newPage()
  const errors = []
  page.on('console', (m) => {
    if (m.type() === 'error' || /GPUValidationError|Invalid ShaderModule|shader error/i.test(m.text())) {
      errors.push(m.text().slice(0, 900))
      console.error(errors.at(-1))
    } else if (m.text().startsWith('[trace]')) console.log(m.text())
  })
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(url + '/tests/bench.html')
  await page.evaluate(
    async ({ raw, views, options }) => {
      const { parseWorld, evaluate, fps } = await import('/src/engine/index.ts')
      const { generate } = await import('/src/host/worker.ts')
      const { renderStill } = await import('/src/three/trace/still.ts')
      const { hasScans } = await import('/src/three/scan-pack.ts')
      const world = parseWorld(raw)
      const shots = views.map((id) => {
        const shot = world.bookmarks.find((b) => b.id === id)
        if (!shot) throw Error('알 수 없는 시점 · ' + id)
        return shot
      })
      const { signal } = new AbortController()
      const data = await generate(world, signal)
      window.renderShot = async (i) => {
        const shot = shots[i]
        let previous = ''
        const progress = (step, fraction) => {
          const value = step + ' ' + Math.floor(fraction * 10) * 10 + '%'
          if (previous !== value) console.info('[trace]', shot.id, value)
          previous = value
        }
        const { pixels, stats } = await renderStill(
          world,
          data,
          evaluate(world, shot.frame / fps, shot),
          { ...options, signal, progress },
        )
        let encoded = ''
        for (let n = 0; n < pixels.length; n += 24576)
          encoded += btoa(String.fromCharCode(...pixels.subarray(n, n + 24576)))
        return { encoded, stats: { ...stats, scans: hasScans(world), shot } }
      }
    },
    { raw, views, options },
  )
  for (const [i, id] of views.entries()) {
    const { encoded, stats } = await page.evaluate((i) => window.renderShot(i), i)
    if (errors.length) throw Error(errors.join('\n'))
    const png = Buffer.from(encoded, 'base64')
    const base = join(output, flags.prefix + id + '-path')
    const record = {
      ...stats,
      worldSHA256: sha256(raw),
      pngSHA256: sha256(png),
      browser: browser.version(),
    }
    await writeFile(base + '.png', png)
    await writeFile(base + '.json', JSON.stringify(record, null, 2) + '\n')
    console.log(base + '.png', JSON.stringify(stats))
  }
})
