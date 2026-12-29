import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { readModelProjectSync } from 'everlight-engine/authoring'
import { startLiveHost } from '../../scripts/live-host.mjs'
import { connectLive } from '../../scripts/live/client.mjs'
import { exportSlots } from '../../scripts/live/export.mjs'
import { motorcycleProject } from '../../examples/procedural-modeling/motorcycle/design.ts'

const recording = 'docs/features/live-authoring/ember/'
const author = 'examples/procedural-modeling/motorcycle/author.mts'
const target = { kind: 'model', id: 'ember', generation: 1 }
async function runtime(t, project) {
  const dir = await mkdtemp(join(tmpdir(), 'everlight-progress-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const host = await startLiveHost({
    profile: 'canvas',
    model: 'ember',
    listen: ['http', 'ws', 'unix'],
    project,
    slots: exportSlots(dir),
  })
  t.after(() => host.close())
  const client = await connectLive(host.file, 'ws')
  t.after(() => client.close())
  return {
    async run(tool, args) {
      const { stdout } = await promisify(execFile)(process.execPath, [
        '--import',
        'tsx',
        tool,
        host.file,
        ...args,
      ])
      return JSON.parse(stdout)
    },
    status: () => client.call('live.observe', { target }),
    read: () => readFile(join(dir, 'ember.model.package'), 'utf8'),
  }
}
test(
  'PC09/10 | replay every documented EMBER command in a fresh process against one live owner',
  { timeout: 120000 },
  async (t) => {
    const { run, status, read } = await runtime(t)
    const guide = await readFile(recording + 'commands.ko.md', 'utf8')
    const commands = [...guide.matchAll(/^ember (.+)$/gm)].map(([, command]) => command.split(' '))
    const milestones = [...guide.matchAll(/\x60ember [^\x60]+\x60 \| [^|]+ \| (\d+) \| (\d+) \|/g)].map(
      (m) => m.slice(1).map(Number),
    )
    assert.equal(commands.length, 23)
    assert.equal(milestones.length, commands.length)
    assert.equal((await status()).revision, null)
    for (const [index, args] of commands.entries()) {
      const state = await run(recording + 'parts.mts', args)
      const live = await status()
      assert.equal(live.revision, state.revision)
      assert.equal(live.progress.run, 1)
      assert.deepEqual([state.groups, state.placements], milestones[index], args.join(' '))
      assert.equal(live.progress.count, state.groups)
      if (index >= 15) assert.equal(state.values.saddleHeight, 840)
    }
    assert.deepEqual((await status()).values, { saddleHeight: 840, lampHeight: 865 })
    const recorded = await readFile(recording + 'ember.model.package', 'utf8')
    assert.ok((await read()) === recorded, 'exported package must match the recorded bytes')
  },
)

test(
  'PC08/12 | real saddle detail feedback can be undone independently of the finished assembly',
  { timeout: 60000 },
  async (t) => {
    const host = await runtime(t, motorcycleProject('body'))
    await host.run(author, ['saddle', '840'])
    const original = await host.run(author, ['finish'])
    const before = await host.status()
    const detail = await host.run(author, ['upholster'])
    assert.equal(detail.values.saddleHeight, 840)
    assert.equal(detail.progress.run, original.progress.run)
    assert.equal(detail.revision, original.revision + 1)
    assert.equal(detail.groups, 18)
    assert.equal(detail.placements, 113)
    const after = await host.status()
    assert.notEqual(after.digest, before.digest)
    await host.run(author, ['undo'])
    assert.equal((await host.status()).digest, before.digest)
    await host.run(author, ['redo'])
    assert.equal((await host.status()).digest, after.digest)
    assert.equal((await host.status()).progress.state, 'paused')
    assert.equal((await host.run(author, ['resume'])).progress.state, 'waiting')
    const ended = await host.run(author, ['end'])
    assert.equal(ended.progress.state, 'done')
    assert.equal(ended.revision, detail.revision + 2)
  },
)

test(
  'PC12 | export while a lamp is pending, reopen the last confirmed body and start fresh',
  { timeout: 60000 },
  async (t) => {
    const first = await runtime(t, motorcycleProject('body'))
    const original = await first.status()
    const draft = await first.run(author, ['+lamp', '--more', '--transport', 'ws'])
    assert.ok(draft.progress.previewId)
    assert.equal(draft.placements, 90)
    const exportInfo = await first.run(author, ['export', '--transport', 'unix'])
    assert.equal(exportInfo.progress.previewId, draft.progress.previewId)
    const packageText = await first.read()
    assert.ok(!packageText.includes(draft.progress.previewId))
    const project = readModelProjectSync({ packageText })
    assert.ok(project.ok)
    assert.equal(project.value.digest, original.digest)
    const second = await runtime(t, project.value)
    const restored = await second.status()
    assert.deepEqual(
      [restored.progress, restored.revision, restored.placements, restored.canUndo],
      [undefined, 0, 90, false],
    )
    assert.equal((await second.run(author, ['finish'])).placements, 112)
    assert.equal((await first.status()).progress.previewId, draft.progress.previewId)
  },
)
