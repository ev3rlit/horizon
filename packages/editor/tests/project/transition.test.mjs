import { test } from 'node:test'
import assert from 'node:assert/strict'
import { harness, east } from './harness.mjs'
import { forest, control } from './fixture.mjs'

function deferredTransfer(kind) {
  const entered = Promise.withResolvers()
  const response = Promise.withResolvers()
  let armed = false
  return {
    arm() {
      armed = true
    },
    async intercept(command, send) {
      if (!armed || command.kind !== kind) return send()
      entered.resolve(command)
      const permit = await response.promise
      if (!permit)
        return {
          ok: false,
          error: {
            code: 'project.changed',
            kind: 'failure',
            phase: 'effect',
            path: [],
            context: {},
            message: 'changed',
          },
        }
      return send()
    },
    entered: entered.promise,
    finish: response.resolve,
  }
}
test('late input cannot slip between accepting a project switch and host activation', async (t) => {
  const transfer = deferredTransfer('activate')
  const { editor, projects, disk } = await harness(t, transfer)
  transfer.arm()
  const opening = projects.choose()
  await transfer.entered
  try {
    const input = editor.input('pinned', 'height', '511')
    assert.equal(editor.pendingCount, 0, 'activation swallowed a new input into the previous editor')
    assert.equal(input.error.code, 'document.busy')
    assert.equal(editor.leaving, true)
    assert.equal(editor.tab({ kind: 'new', at: editor.activeTab.id }).ok, false)
    assert.equal(await projects.save(), false)
    assert.equal(editor.pendingCount, 0)
  } finally {
    transfer.finish(true)
    await opening
  }
  assert.notEqual(projects.editor, editor)
  assert.equal(projects.editor.leaving, false)
  assert.equal(east(await disk()).height, 470)
})
test('a failed final activation unlocks the old document with drafts and history intact', async (t) => {
  const transfer = deferredTransfer('activate')
  const { editor, projects, edit, disk } = await harness(t, transfer)
  await edit(510)
  editor.input('pinned', 'height', '515')
  const doc = projects.file.documentId
  transfer.arm()
  const prompted = Promise.withResolvers()
  const stop = editor.subscribe(() => {
    if (projects.prompt) prompted.resolve()
  })
  t.after(stop)
  const opening = projects.choose()
  await prompted.promise
  await projects.answer(true)
  await transfer.entered
  transfer.finish(false)
  await opening
  assert.equal(projects.error.code, 'project.changed')
  assert.equal(projects.editor, editor)
  assert.equal(editor.leaving, false)
  assert.equal(projects.file.documentId, doc)
  assert.equal(editor.drafts.get('pinned').text, '515')
  assert.equal(east(editor.game.world).height, 510)
  assert.ok(editor.history.peek('undo'))
  editor.input('pinned', 'height', '520')
  assert.equal(await projects.save(), true)
  assert.equal(east(await disk()).height, 520)
})
test('profile publication and the close response exclude new edits, saves and file switches', async (t) => {
  const remember = Promise.withResolvers(),
    written = Promise.withResolvers()
  const reply = Promise.withResolvers(),
    ack = Promise.withResolvers()
  const { editor, projects, emit } = await harness(t, {
    intercept: async (cmd, send) => {
      if (cmd.kind === 'remember') {
        remember.resolve(cmd)
        await written.promise
        return { ok: true }
      }
      if (cmd.kind === 'leave') {
        reply.resolve(cmd)
        await ack.promise
        return { ok: true }
      }
      return send()
    },
  })
  emit({ kind: 'close', id: 'exit', reason: 'quit' })
  try {
    assert.equal((await remember.promise).state.path, forest)
    await projects.open(control)
    assert.equal(projects.file.path, forest)
    assert.ok(editor.leaving)
    assert.equal(await projects.save(), false)
    written.resolve()
    assert.equal((await reply.promise).allow, true)
    assert.ok(editor.leaving)
    assert.equal(editor.input('pinned', 'height', '511').ok, false)
    assert.equal(editor.pendingCount, 0)
  } finally {
    written.resolve()
    ack.resolve()
  }
})
for (const mode of ['profile', 'ack']) {
  test('a canceled close or failed host response resumes editing: ' + mode, async (t) => {
    const response = Promise.withResolvers()
    const unlocked = Promise.withResolvers()
    const { projects, editor, emit, edit } = await harness(t, {
      intercept: async (cmd, send) => {
        const failure = {
          ok: false,
          error: {
            code: 'project.expired',
            phase: 'effect',
            kind: 'failure',
            path: [],
            context: {},
            message: 'expired',
          },
        }
        if (cmd.kind === 'remember') return mode === 'profile' ? failure : { ok: true }
        if (cmd.kind === 'leave') {
          response.resolve(cmd)
          return mode === 'ack' ? failure : { ok: true }
        }
        return send()
      },
    })
    let held = false
    const observed = editor.subscribe(() => {
      if (editor.leaving) held = true
      if (projects.profileFailure) projects.profileFailure.resolve(false)
      if (held && !editor.leaving) unlocked.resolve()
    })
    t.after(observed)
    emit({ kind: 'close', id: 'quit-request', reason: 'window' })
    assert.equal((await response.promise).allow, mode === 'ack')
    await unlocked.promise
    assert.equal(projects.closing, false)
    assert.equal(projects.profileFailure, undefined)
    assert.equal(editor.busy, false)
    await edit(510)
    assert.equal(east(editor.game.world).height, 510)
  })
}
