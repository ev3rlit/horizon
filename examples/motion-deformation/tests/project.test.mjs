import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Editor } from '../../../packages/editor/src/model/editor.ts'
import { Projects } from '../../../packages/editor/src/host/projects.ts'
import { createProjectHost } from '../../../desktop/project.cjs'
import base from '../../studio/worlds/01-boreal.json' with { type: 'json' }
import initial from '../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import { controls, edited, recipe, duplicate } from '../src/hall.ts'
import { devices } from '../src/devices.ts'

test('P0/P5 | native host prefers requested folder, play isolates, a world edit survives save and re-open', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'motion-sample-'))
  t.after(() => rm(folder, { recursive: true, force: true }))
  for (const name of ['everlight.project.json', 'game', 'worlds'])
    await cp(new URL('../' + name, import.meta.url), join(folder, name), { recursive: true })
  let sample, layout
  const native = createProjectHost({
    startup: folder,
    select: async (name) => {
      sample = name
      return folder
    },
    notify: () => {},
    profile: {
      load() {
        throw Error('Unexpected recent project')
      },
      remember() {},
    },
    watch: () => ({ on() {}, close() {} }),
  })
  const host = { run: (c) => native.run(c), subscribe: () => () => {} }
  const projects = new Projects(
    new Editor(initial, base, async () => {}),
    host,
    async ({ world, original }, path, _, id, game) => {
      assert.equal(id, 'motion-deformation')
      layout = recipe.parse(JSON.parse(game.text))
      const workspace = {
        version: 1,
        id: 'project-view',
        documents: { world: path },
        objects: [{ id: 'view', kind: 'viewport', document: 'world', selectionScope: 'scene' }],
        layout: { ref: 'view' },
      }
      const editor = new Editor(
        workspace,
        world,
        async (doc) => {
          controls(doc, layout, devices)
        },
        original,
      )
      return { editor, dispose() {}, publish() {} }
    },
  )
  t.after(() => {
    projects.dispose()
    native.dispose()
  })
  await projects.restore()
  assert.equal(projects.file?.path, 'worlds/hall.world.yaml', JSON.stringify(projects.error))
  const editor = projects.editor,
    run = editor.playback
  const value = (world) => controls(world, layout, devices).get('step').initial.slide
  const command = (kind) => assert.ok(run.command(editor.game, { kind }).ok)
  command('start')
  run.rate = 0.25
  run.tick(1)
  assert.equal(run.time, 0.25)
  run.rate = 1
  run.pauseAt = 18 / 60
  run.tick(1)
  assert.equal(run.time, 18 / 60)
  assert.equal(run.playing, false)
  assert.equal(run.pauseAt, undefined)
  command('pause')
  const commit = (world) =>
    editor.edit([{ kind: 'replace', document: editor.game.id, revision: editor.game.revision, world }])
  assert.ok((await commit(edited(editor.game.world, 'step', { slide: 0.2 }))).ok)
  assert.equal(value(run.baseline.world), 0)
  command('restart')
  assert.equal(value(run.baseline.world), 0)
  command('latest')
  assert.equal(value(run.baseline.world), 0.2)
  command('stop')
  assert.equal(run.baseline, undefined)
  assert.ok((await editor.travelGame('undo')).ok)
  assert.equal(value(editor.game.world), 0)
  assert.ok((await editor.travelGame('redo')).ok)
  assert.equal(value(editor.game.world), 0.2)
  assert.ok(!(await commit(edited(editor.game.world, 'body', { legs: 5 }))).ok)
  assert.equal(value(editor.game.world), 0.2)
  const copy = duplicate(editor.game.world, layout, 'bench', 'copy', { legs: 8, socket: 2 })
  assert.ok((await commit(copy)).ok)
  const legCount = () => controls(projects.editor.game.world, layout, devices).get('copy')?.initial.legs
  assert.equal(legCount(), 8)
  assert.ok((await editor.travelGame('undo')).ok)
  assert.equal(legCount(), undefined)
  assert.ok((await editor.travelGame('redo')).ok)
  assert.equal(legCount(), 8)
  assert.ok(projects.dirty)
  assert.ok(await projects.save(), JSON.stringify(projects.error))
  assert.ok(!projects.dirty)
  await projects.choose('motion-deformation')
  assert.equal(sample, 'motion-deformation')
  assert.notEqual(editor, projects.editor)
  assert.equal(legCount(), 8)
  assert.equal(value(projects.editor.game.world), 0.2)
})
