// Reusable edit declarations. The caller supplies the session's structure
// revision, previews the list and chooses the file revision for apply changes.
export async function transfer(run, revision, sender, receiver, item) {
  const guard = await run([
    'create',
    'change',
    '--at-revision',
    String(revision),
    '--require-link',
    'Contains',
    '--from',
    sender,
    '--to',
    item,
  ])
  const remove = (role, ...flags) =>
    run(['disconnect', 'relation', role, '--from', sender, '--to', item, ...flags])
  const unequip = await remove('Equipped', '--if-present')
  const release = await remove('Contains')
  const acquire = await run(['connect', 'relation', 'Contains', '--from', receiver, '--to', item])
  const notice = await run([
    'create',
    'batch',
    '--event',
    'transferred',
    '--entity',
    item,
    '--value',
    '1',
  ])
  return run(['create', 'changes', '--stdin'], {
    '-': [...guard, ...unequip, ...release, ...acquire, notice],
  })
}

export async function moveUnits(run, revision, from, to, amount) {
  const message = (event, entity) =>
    run([
      'create',
      'message',
      '--event',
      event,
      '--entity',
      entity,
      '--value',
      JSON.stringify({ amount }),
    ])
  const messages = [await message('debit', from), await message('credit', to)]
  const batch = await run(['create', 'batch', '--stdin'], { '-': messages })
  return run(['create', 'change', '--at-revision', String(revision), '--stdin'], { '-': batch })
}

export function equip(run, owner, item, slot) {
  return run([
    'connect',
    'relation',
    'Equipped',
    '--from',
    owner,
    '--to',
    item,
    '--fields',
    JSON.stringify({ slot }),
  ])
}

export async function exchange(run, owner, previous, next, slot) {
  const remove = await run(['disconnect', 'relation', 'Equipped', '--from', owner, '--to', previous])
  const add = await equip(run, owner, next, slot)
  return run(['compose', 'changes', '--stdin', '--with', 'equip.json'], {
    '-': remove,
    'equip.json': add,
  })
}
