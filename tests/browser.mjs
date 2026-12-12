import { chromium } from 'playwright'
import { createServer } from 'vite'
export async function browserTest(callback, plugins = []) {
  const server = await createServer({
    plugins,
    cacheDir: 'node_modules/.vite-tests',
    server: { port: 5199, host: '127.0.0.1', hmr: plugins.length ? {} : false, open: false },
  })
  await server.listen()
  let browser
  try {
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH,
      args:
        process.env.NATIVE_GPU === '1'
          ? []
          : [
              '--enable-unsafe-webgpu',
              '--enable-unsafe-swiftshader',
              '--use-angle=swiftshader',
              '--enable-features=Vulkan',
              '--use-vulkan=swiftshader',
            ],
    })
    await callback(browser, 'http://127.0.0.1:5199', server)
  } finally {
    await browser?.close()
    await server.close()
  }
}
