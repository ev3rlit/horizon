import { chromium } from 'playwright'
import { createServer } from 'vite'
export async function browserTest(callback, plugins = [], root = process.cwd()) {
  const server = await createServer({
    root,
    plugins,
    cacheDir: 'node_modules/.vite-tests',
    server: { port: 5199, host: '127.0.0.1', hmr: plugins.length ? {} : false, open: false },
  })
  await server.listen()
  let browser
  try {
    const software = process.env.SOFTWARE_GPU === '1'
    const emulate = process.env.TEST_SWIFTSHADER_WEBGPU === '1'
    if (emulate && (!software || process.env.NATIVE_GPU === '1'))
      throw new Error('WebGPU 에뮬레이션은 소프트웨어 회귀 검사 전용입니다.')
    if (software && process.env.NATIVE_GPU === '1') throw new Error('GPU 모드를 하나만 지정하세요.')
    const args = software ? ['--use-angle=swiftshader'] : []
    if (emulate) {
      console.warn('WebGPU 회귀 검사 전용 · SwiftShader · 실기 및 기본 호환성 검증에서 제외')
      args.push('--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-vulkan=swiftshader')
    }
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH,
      headless: process.env.NATIVE_GPU !== '1',
      chromiumSandbox: true,
      ignoreDefaultArgs: ['--enable-unsafe-swiftshader'],
      args,
    })
    // Vite can select a different port when a second checkout is testing.
    const endpoint = server.httpServer.address()
    if (!endpoint || typeof endpoint === 'string') throw new Error('테스트 서버 주소를 찾지 못했습니다.')
    await callback(browser, 'http://127.0.0.1:' + endpoint.port, server)
  } finally {
    await browser?.close()
    await server.close()
  }
}
