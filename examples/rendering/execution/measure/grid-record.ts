/** Mandatory CPU and source-shader checks before a hardware series. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { createRecordingDevice } from '@everlight/rendering/device'
import { deformationUsage } from '@everlight/rendering/host'
import { gridScene } from './grid-scene'
import { cells, type Stage } from './grid-audit'

export const root = 'artifacts/motion-04/gpu'
export const entry = fileURLToPath(new URL('./grid-page.ts', import.meta.url))
export const tsconfig = fileURLToPath(new URL('../../tsconfig.joint.json', import.meta.url))
export const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex')
export async function fingerprint() {
  return sha(
    (
      await build({
        entryPoints: [entry],
        tsconfig,
        bundle: true,
        format: 'esm',
        target: 'es2023',
        write: false,
      })
    ).outputFiles[0].contents,
  )
}
export async function record(paths: readonly Stage[]) {
  const fingerprintOf = await fingerprint()
  const shaders = new Map<string, string>(),
    results = []
  const vertexSources = new Map<string, string[]>()
  mkdirSync(root + '/shaders', { recursive: true })
  for (const compute of [true, false])
    for (const input of paths)
      for (const c of cells) {
        const config = { ...c, path: input }
        const d = createRecordingDevice({ compute })
        const active = new Set<string>()
        const create = d.createPipeline.bind(d)
        d.createPipeline = async (desc) => {
          const p = desc.program
          for (const [source, ext] of [
            [p.wgsl?.source, 'wgsl'],
            [p.glsl?.fragment, 'frag'],
            [p.glsl?.vertex, 'vert'],
          ] as const)
            if (source) {
              const id = sha(source.code)
              active.add(id)
              if (!shaders.has(id)) {
                const file = root + '/shaders/' + id + '.' + ext
                writeFileSync(file, source.code)
                if (ext === 'wgsl') execFileSync('naga', [file])
                shaders.set(id, p.label)
              }
            }
          return create(desc)
        }
        const g = gridScene(d, config, 1)
        try {
          await g.open()
          const initial = await g.step(0),
            next = await g.step(1)
          for (const label of [
            'geometry.draw',
            'grid.inspectPoints',
            'shadow.cascade0',
            'geometry.depth',
          ])
            assert(
              d.commands.some((command) => 'label' in command && command.label?.startsWith(label)),
              label,
            )
          assert.equal(next.views.length, c.views)
          assert.equal(next.accepted.length, c.views)
          assert(next.views.every((r) => r.history === 1 && r.shadow === 1))
          const key = [compute, c.joints, c.views].join('/')
          if (input === 'vertex') vertexSources.set(key, [...active].sort())
          if (input === 'indexed') {
            assert.deepEqual([...active].sort(), vertexSources.get(key), 'same vertex shader programs')
            assert(next.views.every((v) => v.layoutBytes === 321584))
          }
          results.push({
            compute,
            config,
            programs: [...active].sort(),
            initial: initial.upload,
            next: next.upload,
            retained: next.retained,
            commands: d.commands.length,
          })
          console.log('record', compute, input, c.joints, c.views, next.upload.bytes)
        } finally {
          g.close()
        }
        assert.deepEqual(d.live, [])
        assert(Object.values(deformationUsage(d)).every((n) => n === 0))
      }
  for (const compute of [true, false]) {
    const d = createRecordingDevice({ compute })
    const original = d.begin
    const g = gridScene(d, { joints: 2, views: 2, path: paths.at(-1)! }, 1)
    try {
      await g.open()
      d.begin = (id) => {
        const encoder = original.call(d, id)
        encoder.submit = () => {
          throw Error('deliberate failure')
        }
        return encoder
      }
      await assert.rejects(g.step(0), /deliberate failure/)
    } finally {
      g.close()
    }
    assert.deepEqual(d.live, [])
    assert(Object.values(deformationUsage(d)).every((n) => n === 0))
  }
  const path = root + '/record-' + fingerprintOf + '.json'
  const content = JSON.stringify({ fingerprintOf, results, shaders: [...shaders], release: true })
  if (existsSync(path))
    assert.equal(readFileSync(path, 'utf8'), content, 'conflicting record for the same build')
  else writeFileSync(path, content, { flag: 'wx' })
  console.log({ fingerprintOf, preflight: results.length, shaders: shaders.size })
}
