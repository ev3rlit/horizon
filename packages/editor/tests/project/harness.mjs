import { tmpdir } from 'node:os'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { parse } from 'yaml'
import { createProjectHost } from '../../../../desktop/project.cjs'
import { Projects } from '../../src/host/projects.ts'
import { Editor } from '../../src/model/editor.ts'
import initial from '../../../../docs/features/spatial-editor/boreal.workspace.json' with { type: 'json' }
import { fixture, forest } from './fixture.mjs'
export const east = (world) => world.architecture.features.find((f) => f.id === 'east-guard')
export const change = (world, height) => {
  const next = structuredClone(world)
  east(next).height = height
  return next
}
export async function harness(
  t,
  { io, prepare, intercept, copy, toolsForProject, install = async () => {} } = {},
) {
  const tmp = await mkdtemp(join(tmpdir(), 'save-'))
  t.after(() => rm(tmp, { recursive: true, force: true, maxRetries: 3 }))
  const f = await fixture(tmp)
  await prepare?.(f)
  let listener
  const window = createProjectHost({
    io,
    select: async () => f.root,
    copy,
    notify: (e) => listener?.(e),
    watch: () => ({ on() {}, close() {} }),
  })
  const host = {
    run: (cmd) => (intercept ? intercept(cmd, () => window.run(cmd)) : window.run(cmd)),
    subscribe: (fn) => {
      listener = fn
      return () => (listener = undefined)
    },
  }
  const make = (world, path = forest, tools) =>
    new Editor(
      { ...structuredClone(initial), documents: { world: path } },
      world,
      install,
      undefined,
      undefined,
      tools,
    )
  const projects = new Projects(make(f.world), host, async ({ world }, path, _restored, projectId) => ({
    editor: make(world, path, toolsForProject?.(projectId, path)),
    publish() {},
    dispose() {},
  }))
  t.after(() => {
    projects.dispose()
    window.dispose()
  })
  await projects.choose()
  assert.equal(projects.file?.path, forest, JSON.stringify(projects.error))
  const edit = async (value) => {
    projects.editor.input('pinned', 'height', String(value))
    const result = await projects.editor.commit('pinned')
    assert.ok(result.ok, JSON.stringify(result))
  }
  const disk = async (file = forest) => parse((await f.read(file)).toString())
  return { f, host, editor: projects.editor, projects, edit, disk, emit: (e) => listener?.(e) }
}
