/** P3-D. Verify a selective re-render against a separate full device run. */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { affected, dependencies, type Asset, type AssetRef } from 'everlight-engine/observation'
import { withGpuPage } from '../../packages/rendering/tools/gpu-page'
import type { affectedFrames, Traversal } from './affected.entry.js'

type Series = Awaited<ReturnType<typeof affectedFrames>>[number]
const feature = resolve(import.meta.dirname, '../../docs/features/cinematic-engine')
const evidence = join(feature, 'evidence/03-integrated')
const fixture: { change: string; directFrames: [number, number]; reset: number; language: string } =
  JSON.parse(readFileSync(join(feature, 'fixtures/02/cases.json'), 'utf8')).cases['P3-D']
const { directFrames, language, change, reset } = fixture
const duration = 2880
const width = 116,
  height = 50
const hash = (input: Uint8Array | string) => createHash('sha256').update(input).digest('hex')
const ref = (id: string, revision: number, owner: string, props: Partial<AssetRef> = {}): AssetRef => ({
  logicalId: id,
  revision,
  ownerPath: [owner, id],
  output: 'surface',
  role: 'stage',
  expectedType: 'material',
  kind: 'required',
  span: directFrames,
  ...props,
})

// Resolve before opening. Unselected asset URIs intentionally do not exist.
function prepare(root: string, revision: number) {
  const albedo = revision === 1 ? [0.04, 0.18, 0.85] : [0.89, 0.14, 0.04]
  const material = (id: string, v: number, color?: number[]): Asset => {
    const uri = id + '-' + v + '.json'
    const bytes = JSON.stringify({ id, revision: v, color })
    if (color) writeFileSync(join(root, uri), bytes)
    return { id, uri, digest: hash(bytes), revision: v, type: 'material' }
  }
  const assets = [
    material(change, revision, albedo),
    material('ko', 1, [0.65, 0.7, 0.74]),
    material('ja', 1),
    material('unrelated', 1),
  ]
  const visible = ref(change, revision, 'platform')
  const extras = ['shadow', 'reflection'].map((id) => ref(change, revision, id, { feedback: { reset } }))
  const localized = ['ko', 'ja'].map((id) =>
    ref(id, 1, 'receiver', { span: [0, duration], kind: 'conditional', condition: { language: id } }),
  )
  const opts = { base: pathToFileURL(join(root, 'scene.json')).href, duration, select: { language } }
  const direct = dependencies([visible], assets, opts)
  const all = dependencies([visible, ...extras, ...localized], assets, opts)
  if (!direct.ok || !all.ok) throw Error('dependency plan failed')
  const directRanges = affected(direct.value, change)
  const ranges = affected(all.value, change)
  assert.deepEqual(directRanges, [directFrames])
  assert.deepEqual(ranges, [[directFrames[0], reset]])
  const input = new Map<string, Traversal['paint']>()
  for (const edge of all.value.edges) {
    if (input.has(edge.logicalId)) continue
    const bytes = readFileSync(new URL(edge.resolvedUri))
    assert.equal(hash(bytes), edge.contentDigest)
    const record = JSON.parse(bytes.toString('utf8'))
    assert.equal(record.id, edge.logicalId)
    assert.equal(record.revision, edge.revision)
    input.set(edge.logicalId, record.color)
  }
  assert.deepEqual([...input.keys()], [change, language])
  return {
    ranges,
    directRanges,
    reads: [...input.keys()],
    inputs: all.value.edges.map(({ ownerPath, contentDigest, revision, impact }) => ({
      ownerPath,
      contentDigest,
      revision,
      impact,
    })),
    shot: { revision, albedo: input.get(change)!, paint: input.get(language)! },
  }
}
function reopen(root: string, name: string, api: string, shot: Traversal, frames: Series) {
  assert.equal(frames.length, shot.range[1] - shot.range[0])
  const path = join(root, name + '.json')
  const manifest = {
    schema: 'readback.1',
    name,
    api,
    width,
    height,
    colour: 'display.color RGB8',
    shot,
    frames,
  }
  const bytes = JSON.stringify(manifest)
  writeFileSync(path, bytes, { flag: 'wx' })
  const stream = readFileSync(path)
  assert.equal(hash(stream), hash(bytes))
  const file = JSON.parse(stream.toString('utf8')) as typeof manifest
  for (const [i, entry] of file.frames.entries()) {
    assert.equal(entry.frame, shot.range[0] + i)
    assert.match(entry.digest, /^[0-9a-f]{64}$/)
  }
  return {
    file,
    manifestDigest: hash(stream),
    imageSeries: hash(file.frames.map((entry) => entry.digest).join('')),
  }
}

async function run(api: 'webgpu' | 'webgl2') {
  const root = mkdtempSync(join(tmpdir(), 'cine-affected-'))
  try {
    const original = prepare(root, 1),
      updated = prepare(root, 2)
    const range = updated.ranges[0]
    const shots: Traversal[] = [
      { ...original.shot, range: [0, duration] },
      { ...updated.shot, range: [0, duration] },
      { ...updated.shot, range },
    ]
    const before = performance.now()
    const { runs, browser } = await withGpuPage(
      resolve(import.meta.dirname, 'affected.entry.ts'),
      async (page, { browser }) => {
        const runs = await page.evaluate(
          (config) =>
            (globalThis as unknown as { affectedFrames: typeof affectedFrames }).affectedFrames(config),
          { api, width, height, visible: directFrames, reset, shots },
        )
        return { runs, browser: browser.version() }
      },
    )
    const saved = runs.map((frames, i) =>
      reopen(root, ['original', 'full', 'selected'][i], api, shots[i], frames),
    )
    const [originalBytes, fullBytes, selected] = saved.map((entry) => entry.file.frames)
    const combined = originalBytes.slice()
    for (const frame of selected) combined[frame.frame] = frame
    const patched = reopen(root, 'composed', api, shots[1], combined)
    assert.equal(
      patched.imageSeries,
      saved[1].imageSeries,
      'Reshot RGB series differs from the full revision',
    )
    let direct = 0,
      indirect = 0,
      changed = 0
    for (let frame = 0; frame < duration; frame++) {
      const a = originalBytes[frame],
        b = fullBytes[frame]
      const visible = frame >= directFrames[0] && frame < directFrames[1]
      const influenced = frame >= directFrames[0] && frame < reset
      assert.deepEqual(patched.file.frames[frame], b, 'Composite at ' + frame)
      assert.equal(a.platform !== b.platform, visible, 'Direct material at ' + frame)
      assert.equal(a.shadow !== b.shadow, influenced, 'Shadow response at ' + frame)
      assert.equal(a.mirror !== b.mirror, influenced, 'Reflection response at ' + frame)
      if (a.platform !== b.platform) direct++
      else if (a.mirror !== b.mirror) indirect++
      if (a.digest !== b.digest) changed++
    }
    assert.equal(changed, selected.length)
    const report = {
      api,
      browser,
      width,
      height,
      fps: 24,
      duration,
      channel: 'display.color RGB8',
      language,
      inputRevisions: [original.inputs, updated.inputs],
      loaded: [original.reads, updated.reads],
      directRanges: updated.directRanges,
      affected: updated.ranges,
      fixture:
        'G-buffer albedo driving calibrated shadow and reflection slots with one GPU history texture',
      direct,
      indirect,
      changed,
      selected: selected.length,
      reused: duration - selected.length,
      rendered: runs.map((r) => r.length),
      exact: duration,
      files: [...saved, patched].map(({ file, manifestDigest, imageSeries }) => ({
        name: file.name,
        revision: file.shot.revision,
        range: file.shot.range,
        manifestDigest,
        imageSeries,
      })),
      samples: [239, 240, 287, 288, 359, 360].map((frame) => ({
        before: originalBytes[frame],
        after: fullBytes[frame],
      })),
      elapsedMs: performance.now() - before,
    }
    const result = join(evidence, api + '-affected.json')
    writeFileSync(result, JSON.stringify(report, null, 2) + '\n')
    assert.deepEqual(JSON.parse(readFileSync(result, 'utf8')), report)
    console.log(api, { direct, indirect, changed, exact: duration, hash: patched.imageSeries })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}
mkdirSync(evidence, { recursive: true })
for (const api of ['webgpu', 'webgl2'] as const) await run(api)
