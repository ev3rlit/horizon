/** Runs package code on a real GPU: one headless Chrome per call, a loopback page and the
 * entry file bundled by esbuild. WebGPU and WebGL 2 both work there without any flags. */
import { withGpuLock } from './gpu-guard'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { build, type Plugin } from 'esbuild'
import { chromium, type Browser, type BrowserServer, type Page } from 'playwright'

export type { Page } from 'playwright'

export type GpuPageOptions = Readonly<{
  /** `metal` is the real GPU, `swiftshader` renders both APIs on the CPU and is far slower,
   * `profile` adds timestamps that are not rounded to 65 µs. */
  gpu?: 'metal' | 'profile' | 'swiftshader'
  /** Explicit aliases for an entry composed from workspace sources. */
  tsconfig?: string
  /** More Chrome arguments. */
  args?: readonly string[]
  /** Select and fingerprint the renderer revision for a controlled comparison. */
  plugins?: readonly Plugin[]
  headless?: boolean
  viewport?: Readonly<{ width: number; height: number }>
  /** Console messages that a test expects, e.g. the compiler error it provokes. */
  allow?: RegExp
}>

const flags = {
  metal: [],
  profile: ['--enable-webgpu-developer-features'],
  swiftshader: [
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--use-webgpu-adapter=swiftshader',
    '--enable-unsafe-webgpu',
  ],
}

/** Chrome reports a slow `readPixels`, which every WebGL test needs, as a warning. */
const harmless = /GPU stall due to ReadPixels/
/** Chrome says this even when the flags above ask for the software GPU. */
const software = /Automatic fallback to software WebGL has been deprecated/

/** Bundles an entry file, or a generated entry, for the browser, runs it in a page and gives the
 * page to `work`.
 * The entry shares functions through `globalThis`, which `page.evaluate` can then call.
 * Any uncaught error, console error or GPU warning in the page fails the call. */
export async function withGpuPage<T>(
  entry: string | Readonly<{ contents: string; resolveDir: string }>,
  work: (page: Page, context: Readonly<{ browser: Browser; url: string }>) => Promise<T>,
  options: GpuPageOptions = {},
): Promise<T> {
  return withGpuLock(() => run(entry, work, options))
}

async function run<T>(
  entry: string | Readonly<{ contents: string; resolveDir: string }>,
  work: (page: Page, context: Readonly<{ browser: Browser; url: string }>) => Promise<T>,
  options: GpuPageOptions,
): Promise<T> {
  const bundle = await build({
    ...(typeof entry === 'string' ? { entryPoints: [entry] } : { stdin: { ...entry, loader: 'ts' } }),
    tsconfig: options.tsconfig,
    bundle: true,
    write: false,
    format: 'esm',
    target: 'es2023',
    plugins: [...(options.plugins ?? [])],
    sourcemap: 'inline',
    logLevel: 'silent',
  })
  const script = bundle.outputFiles[0].text
  const server = createServer((request, response) => {
    if (request.url === '/bundle.js')
      return void response.setHeader('content-type', 'text/javascript').end(script)
    if (request.url !== '/') return void response.writeHead(404).end()
    response.setHeader('content-type', 'text/html')
    response.setHeader('cross-origin-opener-policy', 'same-origin')
    response.setHeader('cross-origin-embedder-policy', 'require-corp')
    response.end(
      '<!doctype html><meta charset=utf-8><link rel=icon href=data:,>' +
        '<canvas></canvas><script type=module src=/bundle.js></script>',
    )
  })
  await new Promise<void>((resolve, reject) =>
    server.once('error', reject).listen(0, '127.0.0.1', resolve),
  )
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`
  let host: BrowserServer | undefined
  try {
    const executablePath = process.env.CHROMIUM_PATH
    host = await chromium.launchServer({
      ...(executablePath
        ? { executablePath }
        : existsSync(chromium.executablePath())
          ? {}
          : { channel: 'chrome' }),
      headless: options.headless ?? true,
      chromiumSandbox: true,
      // Playwright enables CPU rendering by itself, which would hide a missing GPU.
      ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
      args: [...flags[options.gpu ?? 'metal'], ...(options.args ?? [])],
    })
    const browser = await chromium.connect(host.wsEndpoint())
    const page = await browser.newPage({
      viewport: options.viewport ?? { width: 1280, height: 720 },
      deviceScaleFactor: 1,
    })
    const errors: string[] = []
    const report = (text: string) => {
      if (harmless.test(text) || options.allow?.test(text)) return
      if (options.gpu === 'swiftshader' && software.test(text)) return
      errors.push(text)
    }
    page.on('pageerror', (error) => report(error.stack ?? error.message))
    page.on('console', (message) => {
      // Uncaught WebGPU errors and WebGL errors arrive as warnings.
      if (message.type() === 'error' || message.type() === 'warning') report(message.text())
    })
    await page.goto(url)
    if (errors.length) throw new Error(errors.join('\n'))
    let result: T
    try {
      result = await work(page, { browser, url })
    } catch (error) {
      // The cause is usually in the console and not in the exception.
      if (errors.length) throw new Error(errors.join('\n'), { cause: error })
      throw error
    }
    if (errors.length) throw new Error(errors.join('\n'))
    return result
  } finally {
    // `browser.close()` waits up to 30 s for Chrome to exit; `kill()` takes 0.1 s.
    await host?.kill()
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  }
}
