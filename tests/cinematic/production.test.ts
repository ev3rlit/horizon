import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs'
import {
  edit,
  openEdits,
  record,
  openTake,
  readTake,
  exchange,
  tracker,
  openSource,
  type EditOp,
  type OutputJob,
  type EditStore,
} from '@everlight/cinematic-production'
import type { Result } from 'everlight-engine/result'
import { source, chunk, header, plate } from './production-source.js'
import { command, editedOutput } from './production-edited.js'
function value<T>(r: Result<T>): T {
  if (!r.ok) throw Error(JSON.stringify(r.error))
  return r.value
}
function code(r: Result<unknown>, name: string) {
  assert.equal(!r.ok && r.error.code, 'cine.' + name)
}
const pass = (s: EditStore, id: string, change: EditOp) =>
  value(edit.apply(s, { base: s.stamp, id, change }))

test('P5-A immutable recording, gaps, cancellation and late permission loss', () => {
  const denied = record(header, () => false)
  code(denied, 'authority')
  let grant = true
  const rec = value(record(header, () => grant))
  code(rec.append({ ...chunk, role: 'private' }), 'authority')
  const raw = structuredClone(chunk)
  value(rec.append(raw))
  raw.samples = [25]
  code(rec.append(chunk), 'range')
  grant = false
  code(rec.stop(), 'authority')
  grant = true
  const take = value(rec.stop())
  code(rec.append(chunk), 'stale')
  const copy = JSON.parse(JSON.stringify(take))
  assert.deepEqual(value(openTake(copy, () => true)), take)
  code(
    openTake(copy, () => false),
    'authority',
  )
  assert.deepEqual(value(readTake(take, 'actor', 6480, () => true)), [1, 0, 0])
  assert.deepEqual(value(readTake(take, 'actor', 6482, () => true)), [2, 1, 0])
  const missing = readTake(take, 'actor', 6481, () => true)
  assert.deepEqual(!missing.ok && missing.error.context.at, [6481, 60])
  copy.chunks[0].value.samples[0][0] = 7
  code(
    openTake(copy, () => true),
    'corrupt',
  )
  const dead = value(record(header, () => true))
  dead.cancel()
  code(dead.stop(), 'stale')
})
test('P5-A a set exposes sampled pose and occlusion data without any game recording', () => {
  const file = {
    ...header,
    schema: 'cinematic.stage.1',
    roles: [...header.roles, ['set', 'occlusion', 1]],
    ticks: [6480, 6482],
    tracks: [
      {
        role: 'actor',
        space: 'stage',
        originRevision: 2,
        dependencies: { animation: 'run' },
        samples: [
          [1, 0, 0],
          [2, 1, 0],
        ],
      },
      {
        role: 'set',
        space: 'stage',
        originRevision: 2,
        dependencies: { mesh: 'corner1' },
        samples: [false, true],
      },
    ],
  }
  let allowed = true
  const source = value(openSource(file, () => allowed))
  assert.deepEqual(value(source.read('actor', 6480)), [1, 0, 0])
  assert.equal(value(source.read('set', 6481)), true)
  code(source.read('set', 6482), 'range')
  code(
    openSource({ ...file, tracks: [file.tracks[0], file.tracks[0]] }, () => true),
    'binding',
  )
  allowed = false
  code(source.read('set', 6481), 'authority')
  code(
    openSource(file, () => false),
    'authority',
  )
})
test('P5-A/D journal, independent track, idempotent commands and user macro expansion', () => {
  const initial = source()
  const split = pass(initial, 'split1', edit.split('A', 24, 'B'))
  const macro = edit.define('tighten', 1, (target: string, by: number) =>
    edit.group(edit.roll(target, by), edit.slip(target, 3)),
  )
  const op = macro('B', 2)
  const preview = value(edit.preview(split, op))
  assert.equal(split.stamp.revision, 8)
  const grouped = pass(split, 'tighten1', op)
  assert.deepEqual(grouped.document, preview.document)
  const rolled = pass(split, 'roll1', edit.roll('B', 2))
  const slipped = pass(rolled, 'slip1', edit.slip('B', 3))
  assert.deepEqual(slipped.document.placements, grouped.document.placements)
  assert.deepEqual(
    slipped.document.placements.map((p) => p.parent),
    [
      [0, 26],
      [26, 48],
      [0, 48],
    ],
  )
  assert.deepEqual(
    slipped.document.placements.map((p) => p.source),
    [
      [0, 26],
      [29, 51],
      [0, 48],
    ],
  )
  assert.deepEqual(initial.document.placements[1], slipped.document.placements[2])
  code(edit.preview(rolled, edit.slip('B', 30)), 'range')
  code(edit.preview(split, edit.group(edit.roll('B', 2), edit.slip('B', 30))), 'range')
  code(edit.preview(slipped, edit.replace('B', 'actor', 'broken')), 'binding')
  const change = edit.replace('B', 'actor', 'take8')
  const replaced = pass(slipped, 'swap1', change)
  assert.equal(replaced.document.placements[1].bindings.actor, 'take8')
  assert.equal(replaced.document.placements[1].bindings.cart, 'cart7')
  assert.equal(
    value(edit.apply(replaced, { id: 'swap1', base: slipped.stamp, change })).stamp.revision,
    11,
  )
  code(edit.apply(replaced, { id: 'swap1', base: slipped.stamp, change: edit.undo() }), 'conflict')
  const reverted = pass(replaced, 'undo1', edit.undo())
  assert.equal(reverted.stamp.revision, 12)
  assert.deepEqual(reverted.document.placements, slipped.document.placements)
  const old = edit.apply(reverted, { id: 'stale', base: initial.stamp, change, at: [6481, 60] })
  code(old, 'revision.conflict')
  assert.deepEqual(!old.ok && old.error.context.at, [6481, 60])
  const serialized = JSON.parse(JSON.stringify(reverted))
  assert.deepEqual(value(openEdits(serialized)), reverted)
  serialized.history[1].before.revision = 42
  code(openEdits(serialized), 'corrupt')
})
test('P5-A repeated undo consumes distinct edits and a retry returns the original immutable receipt', () => {
  const initial = source()
  const split = pass(initial, 'split', edit.split('A', 24, 'B'))
  const rolled = pass(split, 'roll', edit.roll('B', 2))
  const first = pass(rolled, 'undo1', edit.undo())
  const reopened = value(openEdits(JSON.parse(JSON.stringify(first))))
  const second = pass(reopened, 'undo2', edit.undo())
  assert.deepEqual(second.document.placements, initial.document.placements)
  assert.equal(second.document.revision, 11)
  assert.equal(edit.canUndo(second), false)
  code(edit.preview(second, edit.undo()), 'missing')
  const next = pass(second, 'anotherSplit', edit.split('A', 16, 'C'))
  assert.equal(edit.canUndo(next), true)
  const restored = pass(next, 'undo3', edit.undo())
  assert.equal(edit.canUndo(restored), false)
  assert.deepEqual(value(openEdits(JSON.parse(JSON.stringify(restored)))), restored)
  assert.deepEqual(value(edit.apply(restored, split.history[0].command)), split)
  assert.deepEqual(value(edit.apply(restored, first.history[2].command)), first)
  assert.equal(restored.document.revision, 13)
})
test('P5-D flat glTF camera transforms, declared losses, WebVTT overlap, precision and escaping', () => {
  const g = {
    asset: { version: '2.0' },
    nodes: [
      { camera: 0, translation: [1, 2, 3] },
      { camera: 1, rotation: [0, 1, 0, 0] },
    ],
    cameras: [
      {
        type: 'perspective',
        perspective: { znear: 0.1, zfar: 80, aspectRatio: 2, yfov: (46 * Math.PI) / 180 },
      },
      { type: 'orthographic', orthographic: { znear: 0.1, zfar: 90, xmag: 8, ymag: 4 } },
    ],
  }
  const cameras = value(exchange.readGltf(g))
  assert.equal(cameras[0].kind === 'perspective' && cameras[0].yfov, (46 * Math.PI) / 180)
  assert.equal(cameras[1].kind === 'orthographic' && cameras[1].width, 16)
  assert.equal(cameras[1].kind === 'orthographic' && cameras[1].height, 8)
  const gltf = value(exchange.writeGltf(cameras))
  assert.deepEqual(value(exchange.readGltf(JSON.parse(JSON.stringify(gltf)))), cameras)
  assert.deepEqual(gltf.nodes[0].translation, [1, 2, 3])
  code(exchange.readGltf({ ...g, animations: [{}] }), 'loss')
  code(exchange.unsupported('OpenUSD'), 'unsupported')
  const unsupportedLens = { ...cameras[0], focus: 2 }
  code(exchange.writeGltf([unsupportedLens]), 'loss')
  const cues = [
    { id: 'a', startUs: 1000000, endUs: 1600000, text: 'a < b & c' },
    { id: 'b', startUs: 1250000, endUs: 2000000, text: '겹침' },
  ]
  const text = value(exchange.writeVtt(cues))
  assert.match(text, /00:00:01\.250 --> 00:00:02\.000/)
  assert.deepEqual(value(exchange.readVtt(text)), cues)
  code(exchange.writeVtt([{ ...cues[0], startUs: 1000100, endUs: 1000400 }]), 'loss')
  code(exchange.readVtt(text.replace('00:00:01.600', '00:00:01.600 align:start')), 'loss')
})
test('P5-D device clock offset and drift, matrix order, loss and generation are explicit', () => {
  const m = (x: number) => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, x, 0, 0, 1]
  const make = () =>
    tracker({
      sync: [
        [0, 0.005],
        [10, 10.006],
      ],
      setFromTracker: m(10),
      sensorFromLens: m(1),
      generation: 2,
      revision: 1,
    })
  const read = make()
  const hit = value(read(5, m(-2), 2))
  assert.ok(Math.abs(hit.seconds - 5.0055) < 1e-12)
  assert.equal(hit.setFromLens[12], 9)
  code(read(5.051, m(0), 2), 'discontinuity')
  code(read(5.052, m(0), 2), 'stale')
  code(make()(5, m(0), 3), 'discontinuity')
})
test('P5-B baked output follows inspected cuts, refuses missing journals, unbound media and stale stamps', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cine-edit-output-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const split = pass(source(), 'split', edit.split('A', 24, 'B'))
  const rolled = pass(split, 'roll', edit.roll('B', 2))
  const slipped = pass(rolled, 'slip', edit.slip('B', 3))
  const journal = join(root, 'cuts.json')
  writeFileSync(journal, JSON.stringify(slipped))
  const { jobFile, job, render, args } = editedOutput(root, journal, slipped.stamp)
  command([...render, '--input', join(root, 'absent.json')], 'input')
  command([...args, '--dry-run'], 'arguments')
  command([...args, '--track', 'other'], 'conflict')
  writeFileSync(jobFile, JSON.stringify({ ...job, edit: { ...rolled.stamp, track: 'foreground' } }))
  command(args, 'revision.conflict')
  command(render, 'arguments')
  writeFileSync(jobFile, JSON.stringify(job))
  writeFileSync(journal, JSON.stringify(rolled))
  command(args, 'conflict')
  writeFileSync(journal, JSON.stringify(pass(slipped, 'swap', edit.replace('B', 'actor', 'take8'))))
  writeFileSync(jobFile, JSON.stringify({ ...job, frameRange: [26, 27] }))
  const fresh = [...args]
  fresh[fresh.indexOf('--out') + 1] = join(root, 'incompatible')
  command(fresh, 'binding')
  assert.equal(existsSync(join(root, 'incompatible', 'result.json')), false)
})
test('P5-A/B CLI: preview and exclusive save, same role ports for sealed take and independent set', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'cine-cli-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = (path: string, data: unknown) => {
    writeFileSync(join(root, path), JSON.stringify(data))
    return join(root, path)
  }
  const cli = (...argv: string[]) => command(argv)
  const from = pass(source(), 'split1', edit.split('A', 24, 'B'))
  const input = file('source.json', from),
    patch = file('patch.json', { id: 'roll1', base: from.stamp, change: edit.roll('B', 2) }),
    out = join(root, 'saved.json')
  const args = ['edit', '--input', input, '--patch', patch]
  assert.deepEqual(cli(...args, '--dry-run').changed, ['A', 'B'])
  assert.ok(!existsSync(out))
  assert.equal(cli(...args, '--apply', '--out', out).revision, 9)
  assert.deepEqual(
    value(openEdits(JSON.parse(readFileSync(out, 'utf8')))),
    pass(from, 'roll1', edit.roll('B', 2)),
  )
  assert.equal(cli('inspect', '--frame', '25', '--input', out).placements[0].id, 'A')
  const outputs = []
  for (const [id, samples] of [
    ['take7', 1],
    ['take7', 4],
    ['stage1', 4],
  ] as const) {
    const dir = join(root, id + samples)
    const job: OutputJob = {
      schema: 'cinematic.job.1',
      scene: 'testScene',
      source: id,
      revision: '7',
      api: 'baked-linear',
      view: 'primary',
      width: 2,
      height: 1,
      frameRange: [2568, 2616],
      samples,
      cuts: [0, 1080],
      destination: dir,
      auxiliary: true,
    }
    const result = cli(
      'render',
      '--job',
      file('job.json', job),
      '--source',
      file('plate.json', plate(id)),
      '--grant',
      'public1',
      '--out',
      dir,
    )
    assert.equal(result.written, 48)
    assert.equal(cli('verify', '--manifest', result.manifest).samplesPerChannel, 96000)
    outputs.push({
      pcm: readFileSync(join(dir, 'audio.wav')),
      rgb: readFileSync(join(dir, 'frames/2592.png')),
    })
  }
  assert.ok(outputs[0].pcm.equals(outputs[1].pcm) && outputs[1].pcm.equals(outputs[2].pcm))
  assert.ok(!outputs[1].rgb.equals(outputs[2].rgb))
})
