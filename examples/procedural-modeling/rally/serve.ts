import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { acquireLock } from '../measure-evidence'
import { checkGpuProcesses } from '../verify-processes'

const directory = fileURLToPath(new URL('.', import.meta.url))
const entry = process.argv[2] ?? '4177'
const port = Number(entry)
if (entry !== '--check' && (!Number.isInteger(port) || port <= 0 || port > 65535))
  throw Error('Usage: node --import tsx examples/procedural-modeling/rally/serve.ts [port|--check]')

const script = (
  await build({
    entryPoints: [join(directory, 'viewer.ts')],
    write: false,
    bundle: true,
    format: 'esm',
    target: 'es2023',
  })
).outputFiles[0].contents
const html = readFileSync(join(directory, 'index.html'), 'utf8')
const css = readFileSync(join(directory, 'viewer.css'), 'utf8')
if (entry === '--check') {
  const { parseSettings, pickPart, updateAssembly } = await import('./viewer')
  const { base, edited } = await import('./parts')
  const { camera } = await import('./camera')
  const { buildCar } = await import('./car')
  assert.deepEqual(parseSettings(JSON.parse(JSON.stringify(edited))), edited)
  for (const value of [{ ...base, flare: 13 }, { ...base, lit: 0 }, { ...base, url: 'x' }, {}, null])
    assert.throws(() => parseSettings(value))
  const car = buildCar(base),
    model = car.artifact()
  const state = { ...base, flare: 12, revision: 1 }
  const draft = updateAssembly(car, state, false, true)
  const final = updateAssembly(draft, state, true, false)
  const wing = car.parts.findIndex((p) => p.id === 'LeftFrontFender')
  assert.ok(wing >= 0)
  assert.equal(draft.parts[wing].mesh.indices.length * 4, final.parts[wing].mesh.indices.length)
  assert.equal(final.parts.filter((p, i) => p.mesh !== car.parts[i].mesh).length, 3)
  assert.equal(updateAssembly(final, { ...state, door: 30 }, false, false), final)
  const shots = Array.from(html.matchAll(/data-shot="(\w+)"/g), (m) => m[1])
  assert.equal(shots.length, 8)
  for (const shot of shots) camera(shot as Parameters<typeof camera>[0])
  const lamp = camera('Dlamp')
  assert.equal(pickPart(model, lamp, 16 / 9, 0.5, 0.5), 'LeftLightCover')
  const behind = pickPart(model, lamp, 16 / 9, 0.5, 0.5, true)
  assert.ok(behind?.startsWith('LeftLight') && behind !== 'LeftLightCover')
  assert.match(html, /src="\/viewer.js"/)
  assert.ok(css.length > 0 && script.byteLength > 0)
  console.log(
    'Rally 07 ·',
    script.byteLength,
    'bytes ·',
    shots.length,
    'cameras · settings and picking passed',
  )
} else {
  const release = acquireLock(join(tmpdir(), 'everlight-execution-gpu.lock'), {
    pid: process.pid,
    dir: 'rally-viewer',
  })
  process.once('exit', release)
  process.once('SIGINT', () => process.exit(0))
  process.once('SIGTERM', () => process.exit(0))
  checkGpuProcesses()
  const host = '127.0.0.1:' + port
  const files = new Map<string, [string, Uint8Array | string]>([
    ['/', ['text/html', html]],
    ['/index.html', ['text/html', html]],
    ['/viewer.css', ['text/css', css]],
    ['/viewer.js', ['text/javascript', script]],
    [
      '/lighting/studio.rgba16f.gz',
      ['application/octet-stream', readFileSync(join(directory, 'lighting/studio.rgba16f.gz'))],
    ],
    [
      '/lighting/outdoor.rgba16f.gz',
      ['application/octet-stream', readFileSync(join(directory, 'lighting/outdoor.rgba16f.gz'))],
    ],
  ])
  createServer((req, res) => {
    if (req.headers.host !== host || req.method !== 'GET') {
      res.writeHead(403).end()
      return
    }
    const path = req.url?.split('?')[0] ?? ''
    if (path === '/session') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' })
      res.write('data: ready\n\n')
      return
    }
    const file = files.get(path)
    if (!file) {
      res.writeHead(404).end()
      return
    }
    res
      .writeHead(200, {
        'Content-Type': file[0] + '; charset=utf-8',
        'Cache-Control': 'no-store',
        'X-Frame-Options': 'DENY',
        'Cross-Origin-Resource-Policy': 'same-origin',
      })
      .end(file[1])
  }).listen(port, '127.0.0.1', () =>
    console.log('Rally 07 · http://' + host + '/ · 브라우저 탭을 닫고 Ctrl+C로 종료하세요.'),
  )
}
