// Run from the repository root with Node 24 and --import tsx. Everything stays in memory.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { PNG } from 'pngjs'
import { animation, take } from '@everlight/motion-authoring'
import { clip } from '@everlight/motion'
import { curve } from 'everlight-engine/curves'
import { hosting, runtime } from '../../../packages/engine/src/public.ts'
import { defineWorld } from '../../../packages/engine/src/world.ts'
import { cash, counter, stock } from '../../../tests/network-counter.ts'
import { planWorld } from '../../../packages/editor/src/model/edit.ts'
import { createRegistry } from '../../../packages/cli/src/index.ts'
import { withCapture } from '../../../packages/cli/src/capture.ts'
import { runCli } from '../../../packages/cli/src/cli.ts'
import { localEnvironment } from '../../../packages/cli/src/node.ts'

function value(result) {
  if (!result.ok) assert.fail(JSON.stringify(result.error))
  return result.value
}
function refused(result, code) {
  assert.equal(result.ok, false)
  assert.equal(result.error.code, code)
}

test('H1 · late spectator, lost reply, original lookup and a new sequence', (t) => {
  const sale = counter()
  const options = hosting.roomFragment('show', {
    version: 1,
    rooms: [
      {
        id: 'shop',
        world: 'Store',
        owner: 'worldRuntime',
        recovery: 'volatile',
        driver: { kind: 'manual', source: 'manual' },
        publish: { replication: 'sale', after: 'step' },
        commands: { version: 2, boundary: 'beforeStep', history: 2 },
      },
    ],
  })
  const plan = value(
    hosting.compileHosting(
      options,
      {
        version: 1,
        definitions: [
          {
            id: 'Store',
            game: sale.game,
            clock: { source: 'manual', hz: 120 },
            capacity: 256,
          },
        ],
      },
      { sale },
    ),
  )
  const effects = []
  const { room, session } = value(
    plan.open('shop', 'rehearsal', {
      seed: 71,
      onOutput: ({ output }) => effects.push([output.name, output.value]),
    }),
  )
  t.after(() => value(room.close()))
  const host = room.commands
  const actor = value(host.join('left', 'Ada'))
  const live = runtime.host(session)
  const [world] = live.list()
  const send = ({ scope, epoch }, sequence) => ({
    kind: 'submit',
    version: 2,
    scope,
    epoch,
    sequence,
    id: 'buy',
    value: 2,
  })
  const request = send(actor, 1)
  assert.equal(value(actor.exchange(request)).kind, 'accepted')
  assert.equal(value(actor.exchange(request)).kind, 'accepted')
  assert.equal(live.read(world, stock), 8)
  assert.equal(effects.length, 0)
  live.step(world, 1)
  assert.deepEqual(effects, [['supplied', 2]])
  const watch = value(room.watch('broadcast', 'Bo'))
  const reader = hosting.spectatorView(watch)
  const frame = value(watch.poll())
  assert.equal(frame.point.positionUs, 8333)
  assert.deepEqual(
    frame.packet.fields.map(({ field, value }) => [field, value]),
    [['Counter.stock', 6]],
  )
  refused(reader.accept(structuredClone(frame)), 'hosting.stale')
  value(reader.accept(frame))
  assert.equal(reader.read(stock), 6)
  assert.equal(reader.read(cash), undefined)
  assert.equal(live.read(world, cash), 12)
  const resumed = value(host.reconnect(request.scope.participantId))
  refused(actor.exchange(request), 'hosting.stale')
  const lookup = { kind: 'lookup', version: 2, scope: resumed.scope, epoch: resumed.epoch, request }
  const final = value(resumed.exchange(lookup))
  assert.deepEqual(
    [final.kind, final.status, final.requestEpoch, final.epoch],
    ['final', 'applied', 1, 2],
  )
  assert.equal(effects.length, 1)
  room.revoke('broadcast')
  assert.equal(reader.read(stock), undefined)
  assert.equal(frame.packet.fields[0].value, 6)
  // A new sequence names another command, even with the same purchase parameters.
  assert.equal(value(resumed.exchange(send(resumed, 2))).kind, 'accepted')
  live.step(world, 1)
  assert.equal(live.read(world, stock), 4)
  assert.deepEqual(effects, [
    ['supplied', 2],
    ['supplied', 2],
  ])
  t.diagnostic(
    JSON.stringify({
      joinedAtUs: frame.point.positionUs,
      fields: frame.packet.fields,
      lookup: final.status,
      oldEpoch: final.requestEpoch,
      newEpoch: final.epoch,
      effects,
    }),
  )
})

test('E2 · scalar take and preview retain the original edit and report missing frames', (t) => {
  const lens = curve.keyframes(
    [
      { x: 0, y: 45 },
      { x: 2, y: 49 },
    ],
    's',
    'deg',
  )
  const src = clip.define(2, { lens }, [clip.marker('grip', 1)])
  const base = take.revision(src)
  const child = take.trim([0.5, 1.5], base)
  assert.equal(take.undo(child), base)
  assert.deepEqual(
    [base.revision, child.revision, base.value.duration, child.value.duration],
    [0, 1, 2, 1],
  )
  const samples = animation.preview(child.value, [0.5, 0, 0.5])
  assert.deepEqual(
    samples.map((s) => s.channels.lens),
    [47, 46, 47],
  )
  assert.deepEqual(
    samples.flatMap((s) => s.events),
    [],
  )
  assert.equal(clip.event(child.value, 0, 0.5).length, 1)
  const capture = {
    granted: true,
    clock: [107, 108, 109],
    frames: [107, 108].map((at) => ({ at, committed: at === 107, channels: { lens: 45 } })),
  }
  const rest = { rest: 'coast' }
  const record = animation.capture(capture, rest)
  assert.deepEqual(
    record.frames.map((f) => f.at),
    [107],
  )
  assert.deepEqual(record.missing, [108, 109])
  assert.throws(() => animation.capture({ ...capture, granted: false }, rest), /edit.capture/)
  t.diagnostic(JSON.stringify({ preview: samples, missing: record.missing }))
})

function starter() {
  const world = JSON.parse(
    readFileSync(new URL('../../../packages/cli/examples/starter.world.json', import.meta.url), 'utf8'),
  )
  world.camera.at(-1).at = 120
  return defineWorld(world)
}

test('E3 · editor checks the document revision and snaps shots to the 24 Hz world track', (t) => {
  const document = { id: 'tour', revision: 7, world: starter() }
  const edit = {
    document: 'tour',
    revision: 7,
    kind: 'keyframe',
    at: 108 + 1 / 60,
    pose: { eye: [4, 13.1, 20], target: [5.6, 14.1, -23], fov: 45 },
  }
  const edited = value(planWorld(document, [edit]))
  assert.equal(document.world.camera.length, 2)
  assert.deepEqual(
    edited.world.camera.map((s) => s.at),
    [0, 108, 120],
  )
  refused(planWorld(edited, [{ ...edit, at: 108 }]), 'revision.conflict')
  const stale = planWorld(edited, [edit])
  assert.equal(stale.ok, false)
  // Report the diagnostic even if the fractional error path is repaired.
  assert.ok(['schema.invalid', 'revision.conflict'].includes(stale.error.code))
  const replaced = value(
    planWorld(edited, [{ ...edit, revision: 8, at: 108, pose: { ...edit.pose, fov: 46 } }]),
  )
  assert.deepEqual(
    replaced.world.camera.map((s) => s.fov),
    [49, 46, 54],
  )
  assert.equal(edited.world.camera[1].fov, 45)
  t.diagnostic(
    JSON.stringify({
      requested: edit.at,
      stored: edited.world.camera[1].at,
      count: replaced.world.camera.length,
      stale: stale.error.code,
      path: stale.error.path,
    }),
  )
})

test('O1 · endpoint selection, world schema and the optional recording service', async (t) => {
  const source = readFileSync(new URL('./proposal.ko.md', import.meta.url), 'utf8')
  const yaml = source.split('```yaml\n')[1].split('\n```')[0]
  const { base, record, commands, encoded, seekTimes, published } = recordingHost()
  assert.equal(base.schemas().has('recording-report'), false)
  const draft = await record(yaml, 2592, 1, 'yaml')
  refused(draft, 'schema.invalid')
  assert.equal(commands.length, 0)
  const world = JSON.stringify(starter())
  const out = await record(world, 2879, 2)
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.deepEqual(commands, [2879, 2880])
  assert.deepEqual(seekTimes, [2879 / 24, 120])
  assert.equal(out.value.applied, false)
  assert.equal(published.length, 0)
  const extra = await record(world, 2879, 3)
  assert.equal(extra.error.code, 'record.range')
  assert.equal(commands.length, 2)
  assert.equal(encoded.length, 1)
  t.diagnostic(
    JSON.stringify({
      draft: draft.error.code,
      lastFrame: out.value.lastFrame,
      seekTimes,
      extra: extra.error.code,
      applied: out.value.applied,
    }),
  )
})

function box(name) {
  const bytes = Buffer.alloc(16)
  bytes.writeUInt32BE(bytes.length)
  bytes.write(name, 4)
  return bytes
}

function recordingHost(encode = () => Buffer.concat(['ftyp', 'moov', 'mdat'].map(box))) {
  const base = createRegistry()
  const commands = [],
    encoded = [],
    seekTimes = [],
    published = []
  const registry = withCapture(
    base,
    () => ({
      resize() {},
      prepare() {
        return { draw() {}, dispose() {} }
      },
      capture(stage, frame) {
        const image = new PNG({ width: 16, height: 16 })
        image.data.fill(70 + 30 * (seekTimes.length % 5))
        seekTimes.push(frame.t)
        return PNG.sync.write(image)
      },
      dispose() {},
    }),
    ({ fps }) => {
      const images = []
      return {
        write(png, index) {
          commands.push(index)
          images.push(png)
        },
        finish() {
          const bytes = encode(Buffer.concat(images), fps)
          encoded.push(bytes)
          return bytes
        },
        dispose() {},
      }
    },
  )
  async function record(input, frame, frames, format = 'json') {
    const env = {
      ...localEnvironment('.'),
      read: async () => input,
      binaryFiles: {
        check() {},
        revision: async () => 'preview',
        commit(...args) {
          published.push(args)
        },
      },
    }
    const args = [
      'record',
      'viewport',
      'main',
      '-f',
      'tour.' + format,
      '--dry-run',
      '--read-only',
      '--output',
      'tour.mp4',
      '--frame',
      String(frame),
      '--frames',
      String(frames),
      '--json',
    ]
    const reply = await runCli(args, registry, 'tour', () => env)
    return JSON.parse(reply.stdout)
  }
  return { base, record, commands, encoded, seekTimes, published }
}

function pipe(tool, args, input) {
  const out = spawnSync(tool, args, { input, timeout: 10000 })
  assert.equal(out.status, 0, String(out.error ?? out.stderr))
  return out.stdout
}

test('O2 · decode a real MP4 from a 48-frame section using a mock renderer', async (t) => {
  for (const name of ['ffmpeg', 'ffprobe']) {
    if (spawnSync(name, ['-version']).status !== 0) return t.skip(name + ' unavailable')
  }
  const { record, encoded, commands, published } = recordingHost((images, fps) =>
    pipe(
      'ffmpeg',
      [
        '-v',
        'error',
        '-f',
        'image2pipe',
        '-framerate',
        String(fps),
        '-i',
        'pipe:0',
        '-an',
        '-c:v',
        'mpeg4',
        '-pix_fmt',
        'yuv420p',
        '-movflags',
        'frag_keyframe+empty_moov',
        '-f',
        'mp4',
        'pipe:1',
      ],
      images,
    ),
  )
  const out = await record(JSON.stringify(starter()), 2568, 48)
  assert.equal(out.ok, true, JSON.stringify(out))
  assert.deepEqual(
    commands,
    Array.from({ length: 48 }, (_, i) => i + 2568),
  )
  assert.equal(published.length, 0)
  const summary = JSON.parse(
    pipe(
      'ffprobe',
      [
        '-v',
        'error',
        '-count_frames',
        '-show_entries',
        'stream=codec_type,width,height,nb_read_frames,avg_frame_rate',
        '-of',
        'json',
        'pipe:0',
      ],
      encoded[0],
    ).toString(),
  )
  assert.equal(summary.streams.length, 1)
  const [video] = summary.streams
  assert.deepEqual(
    [video.codec_type, video.width, video.height, video.nb_read_frames, video.avg_frame_rate],
    ['video', 16, 16, '48', '24/1'],
  )
  t.diagnostic(
    JSON.stringify({
      start: out.value.frame,
      end: out.value.lastFrame,
      duration: out.value.duration,
      video,
    }),
  )
})
