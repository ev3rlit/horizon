// Integration only. Ship the Renderer contract, never a dependency on
// the repository's private Three renderer or the page's current session.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import { PNG } from 'pngjs'
import { root } from './process.ts'
import { studioHost } from './studio-host.mjs'

async function bundle() {
  const here = join(root, 'packages/cli')
  const result = await build({
    absWorkingDir: here,
    stdin: {
      resolveDir: here,
      contents:
        "export {captureCli} from './examples/capture.mjs';export {Runtime,compile} from 'everlight-engine/core'",
    },
    write: false,
    bundle: true,
    platform: 'browser',
    format: 'iife',
    globalName: 'Proof',
    target: 'es2023',
    alias: {
      '@everlight/cli': './src/index.ts',
      '@everlight/cli/cli': './src/cli.ts',
      '@everlight/cli/capture': './src/capture.ts',
      'everlight-engine/core': '../engine/src/index.ts',
    },
  })
  return result.outputFiles[0].text
}
function compare(a, b) {
  const left = PNG.sync.read(a),
    right = PNG.sync.read(b)
  assert.equal(left.width, right.width)
  assert.equal(left.height, right.height)
  let changes = 0
  for (let i = 0; i < left.data.length; i += 4)
    if (left.data.readUInt32LE(i) !== right.data.readUInt32LE(i)) changes++
  return changes
}
const output = join(root, 'artifacts/cli')
await mkdir(output, { recursive: true })
const dir = await mkdtemp(join(output, 'capture-'))
const copy = await mkdtemp(join(tmpdir(), 'everlight-capture-'))
const original = await readFile(join(root, 'examples/studio/worlds/01-boreal.json'), 'utf8')
const world = JSON.parse(original)
Object.assign(world.render, { terrainCells: 192, bloom: 0, resolution: 0.5 })
const { eye, target, fov } = world.camera[0]
world.bookmarks = [{ id: 'ridge', label: 'Ridge', frame: 216, eye, target, fov }]
try {
  for (const file of [
    'src',
    'tsconfig.json',
    'package.json',
    'examples/studio/assets',
    'examples/studio/worlds',
    'packages/engine/src',
    'packages/game-ui/src',
    'packages/scene/src',
    'packages/terrain-deformation/src',
  ])
    await cp(join(root, file), join(copy, file), { recursive: true })
  await symlink(join(root, 'node_modules'), join(copy, 'node_modules'), 'junction')
  // Load Three through the same Vite WebGL aliases and asset URLs as Studio.
  await writeFile(
    join(copy, 'index.html'),
    '<meta charset="utf-8"><body><script type="module">import {ThreeRenderer} from "/src/three/renderer.ts"; window.Device=ThreeRenderer</script></body>',
  )
  await studioHost(
    copy,
    dir,
    false,
    async ({ page, origin, browser }) => {
      const errors = []
      page.on('console', (m) => {
        if (m.type() === 'error' || m.text().includes('GL_INVALID')) errors.push(m.text())
      })
      await page.goto(origin)
      await page.waitForFunction(() => !!window.Device)
      await page.addScriptTag({ content: await bundle() })
      const result = await page.evaluate(async (world) => {
        const { captureCli, Runtime, compile } = window.Proof
        const devices = []
        async function open() {
          const canvas = document.createElement('canvas')
          const renderer = await window.Device.create(canvas, { forceWebGL: true })
          devices.push(renderer.backend)
          return renderer
        }
        const file = 'boreal.json'
        const app = captureCli(open, new Map([[file, JSON.stringify(world)]]))
        const call = async (args, status = 0, output = 'result.png') => {
          const result = await app.run([
            ...args,
            '-f',
            file,
            '--output',
            output,
            '--json',
            '--timeout',
            '90000',
          ])
          if (result.code !== status || result.stderr) throw Error(JSON.stringify(result))
          return JSON.parse(result.stdout)
        }
        const size = ['--width', '960', '--height', '540']
        const screen = ['capture', 'viewport', 'main', '--frame', '216', ...size]
        const saved = ['capture', 'camera', 'ridge', ...size]
        const dry = await call([...screen, '--dry-run', '--read-only'])
        if (app.image('result.png')) throw Error('Preview modified the store')
        const first = await call(screen)
        const left = app.image('result.png')
        const stale = await call([...screen, '--expected-revision', 'stale'], 1)
        if (devices.length !== 2) throw Error('Opened a device for a stale write')
        const second = await call([...saved, '--expected-revision', first.value.nextRevision])
        const right = app.image('result.png')
        async function direct(mark) {
          const renderer = await open()
          renderer.resize(960, 540)
          const runtime = new Runtime(renderer, async (w) => compile(w, w.render.terrainCells))
          try {
            await runtime.load(world, mark ? { bookmark: mark } : { frame: 216 })
            const bytes = await runtime.capture({ frame: 216, manual: !!mark })
            return { bytes: Array.from(bytes), pose: runtime.displayed.frame.pose }
          } finally {
            await runtime.dispose()
          }
        }
        const full = await call(
          ['capture', 'viewport', 'main', '--frame', '216', '--quality', 'reference'],
          0,
          'full.png',
        )
        const encoded = await new Promise((resolve, reject) => {
          const reader = new FileReader()
          reader.onerror = () => reject(reader.error)
          reader.onload = () => resolve(reader.result.split(',')[1])
          reader.readAsDataURL(new Blob([app.image('full.png')], { type: 'image/png' }))
        })
        const ref = await direct(),
          pinned = await direct('ridge')
        return {
          devices,
          full: full.value,
          encoded,
          dry: dry.value,
          first: first.value,
          second: second.value,
          stale: stale.error.code,
          left: Array.from(left),
          right: Array.from(right),
          ref,
          pinned,
        }
      }, world)
      const { devices, dry, first, second, stale, ref, pinned } = result
      assert.deepEqual(devices, Array(6).fill('WebGL 2'))
      const full = Buffer.from(result.encoded, 'base64')
      const reference = PNG.sync.read(full)
      assert.deepEqual([reference.width, reference.height], [2592, 1080])
      assert.deepEqual(result.full.pose, first.pose)
      assert.equal(result.full.quality, 'reference')
      assert.equal(result.full.nextRevision, 'sha256:' + createHash('sha256').update(full).digest('hex'))
      await writeFile(join(dir, 'reference.png'), full)
      assert.equal(stale, 'revision.conflict')
      assert.deepEqual(dry, { ...first, applied: false })
      assert.equal(second.baseRevision, first.nextRevision)
      assert.equal(second.bookmark, 'ridge')
      const firstPng = Buffer.from(result.left),
        secondPng = Buffer.from(result.right)
      for (const [name, bytes, expected, actual] of [
        ['frame', firstPng, ref, first],
        ['ridge', secondPng, pinned, second],
      ]) {
        await writeFile(join(dir, name + '.png'), bytes)
        const image = PNG.sync.read(bytes)
        assert.deepEqual(
          [actual.width, actual.height, actual.bytes],
          [image.width, image.height, bytes.length],
        )
        assert.deepEqual([image.width, image.height, actual.time, actual.frame], [480, 270, 9, 216])
        assert.deepEqual(actual.pose, expected.pose)
        assert.equal(actual.nextRevision, 'sha256:' + createHash('sha256').update(bytes).digest('hex'))
        assert.equal(compare(bytes, Buffer.from(expected.bytes)), 0)
      }
      const changed = compare(firstPng, secondPng)
      assert.ok(changed > 10000, changed)
      assert.deepEqual(errors, [])
      const report = {
        browser: browser.version(),
        backend: devices[0],
        reference: result.full,
        first,
        second,
        changed,
        directDifferences: 0,
        stale,
      }
      await writeFile(join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n')
      console.log(dir, JSON.stringify(report))
    },
    ['index.html'],
  )
} finally {
  await rm(copy, { recursive: true, force: true })
  assert.equal(await readFile(join(root, 'examples/studio/worlds/01-boreal.json'), 'utf8'), original)
}
