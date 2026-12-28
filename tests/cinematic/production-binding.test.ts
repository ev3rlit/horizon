import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import {
  createEdits,
  edit,
  type EditOp,
  type EditStore,
  type OutputJob,
} from '@everlight/cinematic-production'
import { cinematicCommand } from '../../packages/cli/src/cinematic.js'
import { plate, source } from './production-source.js'

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'cine-binding-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const document = structuredClone(source().document)
  document.media.push({ ...document.media.find((m) => m.id === 'cart7')!, id: 'cart8', revision: 8 })
  const initial = createEdits(document)
  assert.ok(initial.ok)
  const file = (name: string, data: unknown) => {
    const path = join(dir, name)
    writeFileSync(path, JSON.stringify(data))
    return path
  }
  const baked = plate('stage1', 0)
  if (baked.schema !== 'cinematic.stage.1') throw Error('Expected the sampled stage fixture')
  const take = file('plate.json', {
    ...baked,
    id: 'take7',
    ticks: [24, 31],
    tracks: baked.tracks.map((track) => ({ ...track, samples: track.samples.slice(24, 31) })),
  })
  const run = (args: string[]) => cinematicCommand(args, new AbortController().signal)
  const inspect = (store: EditStore, track?: string) =>
    run([
      'inspect',
      '--input',
      file('cuts.json', store),
      '--frame',
      '26',
      ...(track ? ['--track', track] : []),
    ])
  const render = (store: EditStore, track: string, name: string, options: Partial<OutputJob> = {}) => {
    const job: OutputJob = {
      schema: 'cinematic.job.1',
      scene: 'testScene',
      source: 'take7',
      revision: '7',
      api: 'baked-linear',
      view: 'primary',
      width: 2,
      height: 1,
      frameRange: [25, 28],
      samples: 1,
      cuts: [0],
      destination: join(dir, name),
      ...options,
    }
    return run([
      'render',
      '--input',
      file('cuts.json', store),
      '--track',
      track,
      '--source',
      take,
      '--grant',
      'public1',
      '--job',
      file('job.json', job),
      '--out',
      job.destination,
    ])
  }
  return { initial: initial.value, dir, inspect, render }
}
function apply(store: EditStore, change: EditOp) {
  const updated = edit.apply(store, { id: 'cmd' + store.stamp.revision, base: store.stamp, change })
  assert.ok(updated.ok)
  return updated.value
}

test('P5-B explicit inspect and render track select the same frame, unfiltered inspection lists both', async (t) => {
  const { initial, inspect, render, dir } = fixture(t)
  const store = apply(initial, edit.group(edit.split('A', 26, 'B'), edit.slip('B', 3)))
  const all = await inspect(store)
  assert.ok(all.ok && 'placements' in all.value)
  assert.deepEqual(
    all.value.placements.map((p) => p.frame),
    [29, 26],
  )
  for (const [track, expected] of [
    ['foreground', 29],
    ['other', 26],
  ] as const) {
    const hit = await inspect(store, track)
    assert.ok(hit.ok && 'placements' in hit.value)
    assert.deepEqual(
      hit.value.placements.map((p) => p.frame),
      [expected],
    )
    const output = await render(store, track, track)
    assert.ok(output.ok)
    const pcm = readFileSync(join(dir, track, 'audio.wav'))
    assert.equal(pcm.readInt16LE(44 + 8000), expected + 1)
  }
})

test('P5-B reject changed secondary roles before opening the output, allow independent tracks and undo', async (t) => {
  const { initial, render, dir } = fixture(t)
  const split = apply(initial, edit.split('A', 26, 'B'))
  const replaced = apply(split, edit.replace('B', 'cart', 'cart8'))
  const failed = await render(replaced, 'foreground', 'stale')
  assert.equal(!failed.ok && failed.error.code, 'cine.binding')
  assert.equal(existsSync(join(dir, 'stale')), false)
  assert.ok((await render(replaced, 'other', 'independent')).ok)
  const restored = apply(replaced, edit.undo())
  assert.ok((await render(restored, 'foreground', 'restored')).ok)
  const blocked = await render(replaced, 'foreground', 'restored')
  assert.equal(!blocked.ok && blocked.error.code, 'cine.binding')
})

test('P5-B track descendants inherit original roles and the shutter can sample a preceding clip', async (t) => {
  const { initial, render } = fixture(t)
  const changed = apply(
    initial,
    edit.group(edit.replace('A', 'cart', 'cart8'), edit.split('A', 26, 'B')),
  )
  const options = { frameRange: [26, 27] as const }
  const child = await render(changed, 'foreground', 'child', options)
  assert.equal(!child.ok && child.error.code, 'cine.binding')
  const restored = apply(changed, edit.replace('B', 'cart', 'cart7'))
  assert.ok((await render(restored, 'foreground', 'center', options)).ok)
  const blurred = await render(restored, 'foreground', 'blur', { ...options, samples: 4 })
  assert.equal(!blurred.ok && blurred.error.code, 'cine.binding')
  assert.ok((await render(restored, 'foreground', 'cut', { ...options, samples: 4, cuts: [26] })).ok)
})

test('P5-B each original placement retains its own role bindings after further splits', async (t) => {
  const { initial, render } = fixture(t)
  const document = structuredClone(initial.document)
  const first = document.placements[0]!
  first.parent = first.source = [0, 25]
  document.placements.push({
    ...first,
    id: 'next',
    parent: [25, 48],
    source: [25, 48],
    bindings: { ...first.bindings, cart: 'cart8' },
  })
  const cuts = createEdits(document)
  assert.ok(cuts.ok)
  const divided = apply(cuts.value, edit.group(edit.split('next', 26, 'B'), edit.split('B', 27, 'C')))
  assert.ok((await render(divided, 'foreground', 'original')).ok)
  const changed = apply(divided, edit.replace('C', 'cart', 'cart7'))
  const failed = await render(changed, 'foreground', 'wrong')
  assert.equal(!failed.ok && failed.error.code, 'cine.binding')
})
