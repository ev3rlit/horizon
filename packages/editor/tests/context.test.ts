import assert from 'node:assert/strict'
import { test } from 'node:test'
import { contextCopy, contextPanel } from '../src/panels/context'
import { Instances } from '../src/panels/definition'
import { registryFor } from '../src/model/registry'
import { inventoryDocument } from '../../../examples/reactive-context/workbench'

test('a panel owns its detached copy across tab switches, duplicates and late file reads', async () => {
  const instances = new Instances()
  assert.equal(registryFor().get('reactive-context'), contextPanel)
  const copy = contextCopy(instances, 'one')
  const second = contextCopy(instances, 'two')
  const frozen = second.tools.document()
  copy.execute({ action: 'inherit', base: 1, scope: 'previewJa', key: 'locale.language' })
  assert.equal(contextCopy(instances, 'one').tools.document().revision, 2)
  assert.equal(second.tools.document().revision, 1)
  assert.deepEqual(frozen, inventoryDocument)
  await second.read(new File(['{"broken":'], 'bad.json'), false, () => {})
  assert.equal(second.result?.ok, false)
  assert.equal(second.tools.document(), frozen)
  let notifications = 0
  const pending = copy.read(
    new File([JSON.stringify({ ...inventoryDocument, revision: 7 })], 'later.json'),
    false,
    () => notifications++,
  )
  instances.release('one')
  const newCopy = contextCopy(instances, 'one')
  assert.notEqual(newCopy, copy)
  await pending
  assert.equal(notifications, 1)
  assert.equal(copy.closed, true)
  assert.equal(copy.tools.execute({ action: 'preview' }).ok, false)
  assert.deepEqual(newCopy.tools.document(), frozen)
  assert.equal(instances.size, 2)
  instances.dispose()
  assert.equal(instances.size, 0)
})
