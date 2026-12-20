import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFile, writeFile, rename } from 'node:fs/promises'
import { parse } from 'yaml'
import { profileName } from '../../../../desktop/project-profile.cjs'
import { scenario, shortcut } from '../project/electron.mjs'
import { idle, opened, saved, quit, resumeState } from '../project/steps.mjs'
import { control } from '../project/fixture.mjs'
import { stats } from '../launch.mjs'
import { shot } from '../actions.mjs'
import { example, alternate, emptyProject, openProject, observeGame } from './steps.mjs'
import { openSheet } from './canvas-steps.mjs'
import { makeGame } from './composer-steps.mjs'
import {
  buildA,
  downloadTo,
  checkPair,
  exportA,
  importB,
  versions,
  folders,
  sheet,
  checkSource,
  stamp,
} from './exchange-steps.mjs'

const location = 'everlight.authoring.json'
async function persist(ctx, project, dir, names, revision) {
  const { page } = ctx
  await page.keyboard.press(shortcut + 's')
  await saved(page, revision)
  const raw = await project.read(project.entry),
    stored = await project.read(location)
  const source = parse(raw.toString())
  checkSource(source, names)
  const { world, ...observation } = await observeGame(ctx, project.path(project.entry), names)
  assert.deepEqual(world, source)
  assert.deepEqual(await project.read(project.entry), raw)
  await stamp(dir, 'headless', { ...observation, originalBytesUnchanged: true })
  const data = JSON.parse(stored)
  assert.deepEqual(data.documents[0].assignments[0].values, {
    'vitals-1-target': names.owner,
    'vitals-2-target': names.other,
  })
  assert.equal(data.documents[0].world, project.entry)
  assert.equal(data.library.canvases[0].id, 'field-kit')
  assert.equal(data.project, project.manifest.id)
  assert.ok(!/userData|\bplayback\b|\brevision\b|\/Users\/|session|sha256:/i.test(stored.toString()))
  await writeFile(join(dir, location), stored)
  await writeFile(join(dir, 'saved.world.' + project.entry.split('.').at(-1)), raw)
  const m = await stats(page)
  assert.equal(m.playback.inputs, 1)
  assert.equal(m.playback.playing, true)
  assert.equal(m.dirty, false)
  const state = resumeState(m)
  await stamp(dir, 'before', {
    state,
    playback: m.playback,
    revision: m.revision,
    savedRevision: m.savedRevision,
  })
  return state
}
async function restored(ctx, project, dir, state) {
  await opened(ctx.page, project.entry)
  await idle(ctx.page)
  const m = await stats(ctx.page)
  await stamp(dir, 'after', { state: resumeState(m), playback: m.playback, revision: m.revision })
  assert.deepEqual(resumeState(m), state)
  assert.equal(m.dirty, false)
  assert.equal(m.playback.playing, false)
  assert.equal(m.playback.subscriptions, 0)
  await shot(ctx.page, dir, 'restored')
}
async function verifyProfile(profile, dir) {
  const record = await readFile(join(profile, profileName), 'utf8')
  assert.ok(
    !/"(definitions|recipes|assignments|mappings|playback|session|architecture)"|sha256:/.test(record),
  )
  await stamp(dir, 'personal', JSON.parse(record).state)
}
await scenario('acceptance', async ({ tmp, dir, profile, start }) => {
  const { a, b } = await folders(dir)
  const first = await emptyProject(tmp)
  const second = await emptyProject(tmp, 'Project B', control)
  const profiles = [profile, profile + '-B', profile + '-clean']
  const pids = new Set()
  const launch = (index, fn) =>
    start(async (ctx) => {
      assert.equal(pids.has(ctx.child.pid), false)
      pids.add(ctx.child.pid)
      await fn(ctx)
      await quit(ctx)
    }, profiles[index])
  let before
  await launch(0, async (ctx) => {
    await openProject(ctx, first)
    const revision = await buildA(ctx.page, a)
    before = await persist(ctx, first, a, example, revision)
  })
  await verifyProfile(profiles[0], a)
  await launch(0, async (ctx) => {
    await restored(ctx, first, a, before)
    await checkPair(ctx.page, a, example, 'after-restore')
    const kit = await exportA(ctx.page, a, downloadTo(ctx.app))
    assert.deepEqual(kit, JSON.parse(await first.read(location)).library)
  })
  await rename(first.root, first.root + '-offline')
  await rename(profile, profile + '-offline')
  await launch(1, async (ctx) => {
    await openProject(ctx, second)
    const { revision } = await makeGame(ctx.page, b, alternate)
    await importB(ctx.page, b, join(a, 'everlight.library.json'))
    before = await persist(ctx, second, b, alternate, revision)
  })
  await verifyProfile(profiles[1], b)
  await launch(1, async (ctx) => {
    await restored(ctx, second, b, before)
    await versions(ctx.page, b)
  })
  await launch(2, async (ctx) => {
    await openProject(ctx, second)
    const m = await stats(ctx.page)
    assert.deepEqual(
      m.notes.definitions.map((p) => p.version),
      [1, 2],
    )
    assert.equal(
      m.notes.tools.some((t) => t.kind === 'vitals'),
      false,
    )
    await openSheet(ctx.page, sheet)
    await checkPair(ctx.page, b, alternate, 'clean-profile')
  })
  assert.deepEqual(await second.read(location), await readFile(join(b, location)))
  await stamp(dir, 'verified', {
    pids: [...pids],
    profiles: profiles.length,
    restarts: 2,
    originalOffline: true,
    worlds: ['yaml', 'json'],
  })
  console.log('PASS two games, five launches, 3 profiles, A offline, v1+v2, project reopening', dir)
})
