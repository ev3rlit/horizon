// A separate authoring host. Use the regular world validator, worker,
// renderer and Runtime.capture. Neither the Studio nor a display resize
// can change the output gate between frames.
import { chromium } from 'playwright'
import { createServer } from 'vite'
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'

export async function withStage(text, options, first, work) {
  const temporary = 'node_modules/.vite-sequence-' + randomUUID()
  const server = await createServer({
    configFile: 'examples/studio/vite.config.ts',
    cacheDir: temporary,
    server: { port: 5210, strictPort: false, host: '127.0.0.1', hmr: false, open: false },
  })
  let browser, page
  const errors = []
  try {
    await server.listen()
    const url = server.resolvedUrls.local[0]
    const { width, height, software, webgl, quality } = options
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH,
      chromiumSandbox: true,
      handleSIGINT: false,
      handleSIGTERM: false,
      headless: software,
      ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
      args: software ? ['--use-angle=swiftshader'] : [],
    })
    page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (entry) => {
      const message = entry.text()
      if (
        entry.type() === 'error' ||
        /GPUValidationError|GL_INVALID|INVALID_OPERATION|shader error/i.test(message)
      )
        errors.push(message.slice(0, 512))
    })
    function check() {
      if (errors.length) throw Error(errors.join('\n'))
    }
    await page.goto(url + 'examples/studio/scripts/sequence/surface.html')
    const device = await page.evaluate(
      async ({ text, webgl, width, height, quality, first }) => {
        const { ThreeRenderer } = await import('/src/three/renderer.ts')
        const { Runtime, parseWorld, serializeWorld } = await import('/packages/engine/src/index.ts')
        const { generate } = await import('/src/host/worker.ts')
        const canvas = document.querySelector('canvas')
        const renderer = await ThreeRenderer.create(canvas, webgl)
        const runtime = new Runtime(renderer, generate)
        window.closeStage = () => runtime.dispose()
        // Reference capture temporarily switches the raster to 2592×1080.
        // Keep the viewport it restores small and at the same aspect ratio.
        const preview = quality === 'reference' ? [720, 300] : [width, height]
        renderer.resize(...preview)
        const world = parseWorld(text)
        // Resolution is the one per-view override. The saved JSON is immutable.
        world.render.resolution = 1
        await runtime.load(serializeWorld(world), { frame: first })
        if (canvas.width !== preview[0] || canvas.height !== preview[1])
          throw Error('장치가 출력 해상도를 지원하지 않습니다.')
        window.exportFrame = async (frame) => {
          runtime.seekFrame(frame)
          const bytes = await runtime.capture({ frame, quality })
          return new Promise((resolve, reject) => {
            const reader = new FileReader()
            reader.onload = () => resolve(reader.result.split(',')[1])
            reader.onerror = () => reject(reader.error)
            reader.readAsDataURL(new Blob([bytes], { type: 'image/png' }))
          })
        }
        return renderer.device
      },
      { text, width, height, webgl, quality, first },
    )
    check()
    if (!software && device.software)
      throw Error('소프트웨어 장치입니다. 사용하려면 SOFTWARE_GPU=1을 명시하세요.')
    const capture = async (frame) => {
      const base64 = await page.evaluate((index) => window.exportFrame(index), frame)
      check()
      return Buffer.from(base64, 'base64')
    }
    await work({ device, chromium: browser.version() }, capture)
    check()
  } finally {
    try {
      if (page && !page.isClosed()) await page.evaluate(() => window.closeStage?.())
    } finally {
      await browser?.close()
      await server.close()
      await rm(temporary, { recursive: true, force: true })
    }
  }
}
