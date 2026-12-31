import { createUploads } from '../src/host/uploads'
import type { Storage } from '../src/host/storage'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { observation } from '../src/engine'
import { createRecordingDevice } from '../src/backend'
import {
  createResidency,
  createBufferResidency,
  type ResidencyOptions,
} from '../src/representation/residency'
import { farPageDigest, farLimits, pageStore } from '../src/far/session/pages'
import { codeOf } from './host-kit'

const grant = (scope = 'forest') =>
  observation.authorize({
    id: 'forest-reader',
    scope,
    generation: 1,
    fields: ['coverage', 'mesh'],
    span: [1, 10],
  })
const data = Uint8Array.from({ length: 9 }, (_, i) => i + 1)
const page = {
  id: 'grove',
  scope: 'forest',
  generation: 1,
  at: 3,
  output: 'coverage',
  quality: 'coarse',
  data,
}
const limits = { device: 'screen', bytes: 12, uploadBytes: 4 }
const open = (write: ResidencyOptions['write']) => createResidency({ ...limits, write })

test('R3: aligned physical chunks have a single publication after completion on the next boundary', async () => {
  const log: number[][] = []
  const owner = open(async (c) => {
    log.push([...c.data])
  })
  const reader = grant()
  const lease = await owner.reserve({ ...page, digest: await farPageDigest(data) }, reader)
  assert.equal(owner.stats().used, 12)
  assert.throws(() => owner.advance(lease))
  for (let seq = 1; seq <= 3; seq++) {
    owner.begin(seq)
    assert.equal(owner.advance(lease), 4)
    owner.begin(seq)
    assert.equal(owner.advance(lease), 0)
    assert.throws(() => owner.charge(1), codeOf('render.executionBudget'))
    await owner.flush()
    assert.equal(owner.publish([lease]), false)
    assert.throws(() => owner.slots(lease))
  }
  owner.begin(4)
  assert.deepEqual(log, [
    [1, 2, 3, 4],
    [5, 6, 7, 8],
    [9, 0, 0, 0],
  ])
  assert.equal(owner.stats().transferred, 12)
  assert.throws(() => owner.publish([lease], { parent: [1, 2], children: [[1]] }))
  assert.equal(owner.publish([lease], { parent: [1, 2], children: [[1, 2]] }), true)
  assert.equal(owner.slots(lease).length, 3)
  const fence = owner.submit([lease])
  owner.release(lease)
  assert.equal(owner.stats().retiring, 3)
  owner.complete({ ...fence })
  assert.equal(owner.stats().used, 12)
  owner.complete(fence)
  assert.equal(owner.stats().used, 0)
})
test('R3: insufficient capacity rolls back before upload, and altered output is never installed', async () => {
  let writes = 0
  const small = createResidency({
    ...limits,
    bytes: 8,
    write: async () => {
      writes++
    },
  })
  await assert.rejects(small.reserve(page, grant()), codeOf('render.executionBudget'))
  assert.equal(writes, 0)
  assert.equal(small.stats().used, 0)
  const owner = open(async (c) => {
    if (c.offset === 8) c.data[0]++
  })
  await assert.rejects(owner.reserve({ ...page, digest: '0'.repeat(64) }, grant()))
  const lease = await owner.reserve(page, grant())
  for (let seq = 1; seq <= 3; seq++) {
    owner.begin(seq)
    owner.advance(lease)
    await owner.flush()
  }
  owner.begin(4)
  assert.equal(owner.publish([lease]), false)
  owner.release(lease)
  assert.equal(owner.stats().used, 0)
})
test('R3/R12: missing evidence keeps a slot quarantined until confirmed loss', async () => {
  const owner = open((() => undefined) as unknown as ResidencyOptions['write'])
  const lease = await owner.reserve(page, grant())
  owner.begin(1)
  owner.advance(lease)
  await owner.flush()
  assert.throws(() => owner.publish([lease]))
  assert.equal(owner.stats().unknown, 1)
  owner.release(lease)
  assert.equal(owner.stats().retiring, 1)
  owner.lose()
  assert.equal(owner.stats().used, 0)
})
test('R4: independent grants may share immutable bytes but cannot inherit access or cancel another reader', async () => {
  const writes: number[] = []
  const owner = open(async (c) => {
    writes.push(c.slot)
  })
  const east = grant(),
    west = grant('edit')
  await assert.rejects(owner.reserve(page, west))
  await assert.rejects(owner.reserve({ ...page, at: 10 }, east))
  await assert.rejects(owner.reserve({ ...page, output: 'depth' }, east))
  await assert.rejects(owner.reserve({ ...page, generation: 2 }, east))
  await assert.rejects(owner.reserve(page, { ...east }))
  const first = await owner.reserve(page, east)
  const second = await owner.reserve({ ...page, scope: 'edit' }, west)
  await assert.rejects(owner.reserve({ ...page, data: new Uint8Array(9) }, east))
  assert.equal(owner.stats().used, 12)
  owner.begin(1)
  owner.advance(first)
  owner.release(first)
  for (let seq = 2; seq <= 3; seq++) {
    owner.begin(seq)
    owner.advance(second)
  }
  await owner.flush()
  owner.begin(4)
  assert.equal(writes.length, 3)
  assert(owner.publish([second]))
  assert.throws(() => owner.submit([first]))
  west.revoke()
  assert.throws(() => owner.submit([second]))
  assert.equal(owner.stats().used, 0)
})
test('R12: after loss a delayed write cannot prepare a new device generation', async () => {
  let finish!: () => void
  const owner = open(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve
      }),
  )
  const old = await owner.reserve(page, grant())
  owner.begin(1)
  owner.advance(old)
  owner.lose()
  const next = await owner.reserve(page, grant())
  finish()
  await new Promise<void>((resolve) => setImmediate(resolve))
  owner.begin(2)
  assert.throws(() => owner.advance(old))
  assert.equal(owner.publish([next]), false)
  assert.equal(owner.stats().generation, 2)
  owner.release(next)
  assert.equal(owner.stats().used, 0)
})
test('R3/R4: far pageStore binds a real device writer and checks authorization before I/O', async () => {
  const device = createRecordingDevice({ compute: true })
  const owner = createBufferResidency(device, limits)
  const reader = grant()
  const store = pageStore(
    { ...farLimits, cacheBytes: 12, uploadBytes: 4 },
    {
      residency: { owner, grant: reader, at: 3 },
    },
  )
  const source = { key: 'grove', revision: 42, manifest: 'first' }
  const root = {
    source,
    part: 'coverage' as const,
    address: 'a',
    bake: 'v1',
    bytes: 9,
    decodedBytes: 9,
    digest: await farPageDigest(data),
  }
  let reads = 0
  store.add({
    source,
    roots: [root],
    read: async () => {
      reads++
      return data
    },
  })
  try {
    store.schedule([])
    await store.flush()
    for (let seq = 1; seq <= 3; seq++) {
      store.begin(seq)
      await store.flush()
      assert.equal(store.lookup(root), undefined)
      assert.equal(store.stats().transferred, 4 * seq)
    }
    store.begin(4)
    assert.deepEqual(store.lookup(root), data)
    assert.equal(store.stats().cacheBytes, 12)
    const token = store.pin([root])
    assert.equal(store.stats().pinned, 1)
    const writes = device.commands.filter((c) => c.kind === 'writeBuffer')
    assert.deepEqual(
      writes.map((c) => c.bytes),
      [4, 4, 4],
    )
    store.schedule([
      {
        page: { ...root, address: 'unauthorized', part: 'samples', bytes: 1, decodedBytes: 1 },
        rank: 1,
        users: ['east'],
      },
    ])
    await store.flush()
    assert.equal(reads, 1)
    reader.revoke()
    assert.throws(() => store.lookup(root))
    assert.equal(owner.stats().retiring, 3)
    token.release()
    assert.equal(owner.stats().used, 0)
  } finally {
    store.close()
    device.dispose()
  }
})
for (const compute of [true, false]) {
  test('physical adapter obeys binding and table alignment, compute=' + compute, async () => {
    const device = createRecordingDevice({ compute })
    const owner = createBufferResidency(device, {
      device: 'dev',
      bytes: 32,
      uploadBytes: 32,
      chunkBytes: 16,
    })
    const lease = await owner.reserve({ ...page, data: new Uint8Array(17) }, grant())
    owner.begin(1)
    assert.equal(owner.advance(lease), compute ? 20 : 32)
    await owner.flush()
    owner.begin(2)
    assert(owner.publish([lease]))
    const buffers = owner.buffers(lease)
    assert.deepEqual(
      buffers.map((b) => b.description.bytes),
      compute ? [16, 4] : [16, 16],
    )
    const fence = owner.submit([lease])
    owner.release(lease)
    assert.equal(owner.stats().retiring, 2)
    await device.idle()
    owner.complete(fence)
    assert.equal(owner.stats().used, 0)
    device.dispose()
  })
}

test('R3: immediate overlap cannot consume a deferred prefix or borrow another view’s allowance', async () => {
  const device = createRecordingDevice({ compute: true })
  const owner = createBufferResidency(device, { ...limits, uploadBytes: 12 })
  const description = { usage: ['storage'] as const, words: 1, bytes: 12, label: 'span' }
  const buffer = device.createBuffer(description)
  const storage: Storage = {
    key: 'a',
    alive: true,
    generation: 1,
    shape: { kind: 'buffer', description, copies: 1 },
    handles: [buffer],
  }
  const uploads = createUploads(device, owner)
  const place = { kind: 'buffer', offset: 0 } as const
  try {
    const lease = await owner.reserve({ ...page, data: data.slice(0, 4) }, grant())
    owner.begin(1)
    owner.advance(lease)
    let finished = 0
    uploads.later(storage, 0, place, new Uint8Array(12), () => {
      finished++
    })
    assert.equal(uploads.advance(6), 4)
    assert.equal(owner.stats().sent, 8)
    assert.throws(
      () => uploads.now(storage, 0, place, new Uint8Array(4)),
      codeOf('render.executionBudget'),
    )
    assert.equal(uploads.pending(), 1)
    assert.equal(finished, 0)
    owner.begin(1)
    assert.equal(uploads.advance(64), 4)
    assert.equal(uploads.advance(64), 0)
    assert.equal(owner.stats().sent, 12)
    assert.throws(
      () => uploads.now(storage, 0, place, new Uint8Array(4)),
      codeOf('render.executionBudget'),
    )
    owner.begin(2)
    uploads.now(storage, 0, place, new Uint8Array(4))
    assert.equal(uploads.pending(), 0)
    assert.equal(finished, 1)
    assert.equal(owner.stats().sent, 8)
    await owner.flush()
    owner.release(lease)
  } finally {
    device.release(buffer)
    device.dispose()
  }
})

for (const bytes of [12, 24]) {
  test(
    'R3/R4: a live root survives replacement until all verified successors fit, bytes=' + bytes,
    async () => {
      const writes: number[] = []
      const owner = createResidency({
        ...limits,
        bytes,
        write: async (part) => {
          writes.push(part.slot)
        },
      })
      const store = pageStore(
        { ...farLimits, cacheBytes: bytes, uploadBytes: 4 },
        { residency: { owner, grant: grant(), at: 3 } },
      )
      async function provider(revision: number, body: Uint8Array) {
        const source = { key: 'tree', revision, manifest: 'revision.' + revision }
        const root = {
          source,
          part: 'mesh' as const,
          address: 'root',
          bake: 'v1',
          bytes: body.length,
          decodedBytes: body.length,
          digest: await farPageDigest(body),
        }
        return { source, roots: [root], read: async () => body }
      }
      const a = await provider(1, data)
      const b = await provider(2, data.slice())
      const c = await provider(3, data.slice().reverse())
      try {
        store.add(a)
        store.schedule([])
        await store.flush()
        for (let i = 1; i <= 4; i++) {
          store.begin(i)
          await store.flush()
        }
        assert.deepEqual(store.lookup(a.roots[0]), data)
        store.add(b, true)
        store.schedule([])
        await store.flush()
        store.begin(5)
        assert.deepEqual(store.lookup(b.roots[0]), data)
        assert.equal(writes.length, 3)
        assert.equal(owner.stats().used, 12)
        if (bytes === 12) {
          assert.throws(() => store.add(c, true), codeOf('render.executionBudget'))
          assert.deepEqual(store.lookup(b.roots[0]), data)
          assert.equal(store.stats().pinned, 0)
        } else {
          store.add(c, true)
          store.schedule([])
          await store.flush()
          assert.equal(owner.stats().used, 24)
          for (let i = 6; i <= 8; i++) {
            store.begin(i)
            await store.flush()
            assert.equal(store.lookup(c.roots[0]), undefined)
            assert.equal(store.stats().pinned, 1)
            assert.equal(owner.stats().used, 24)
          }
          store.begin(9)
          assert.deepEqual(store.lookup(c.roots[0]), data.slice().reverse())
          assert.equal(writes.length, 6)
          assert.equal(store.stats().pinned, 0)
          assert.equal(owner.stats().used, 12)
        }
      } finally {
        store.close()
        assert.equal(owner.stats().used, 0)
      }
    },
  )
}
test('R3: reject a foreign device and an indivisible texture row before writing', () => {
  const device = createRecordingDevice({ compute: true })
  const other = createRecordingDevice({ compute: true })
  const owner = createBufferResidency(device, limits)
  try {
    assert.throws(() => createUploads(other, owner), codeOf('render.deviceMismatch'))
    const uploads = createUploads(device, owner)
    const storage: Storage = {
      key: 'texture',
      alive: true,
      generation: 1,
      shape: {
        kind: 'texture',
        copies: 1,
        description: {
          label: 'row',
          format: 'rgba8unorm',
          width: 2,
          height: 1,
          depth: 1,
          mips: 1,
          shape: '2d',
          render: false,
          store: false,
        },
      },
      handles: [],
    }
    const place = {
      kind: 'texture',
      mip: 0,
      layer: 0,
      region: { x: 0, y: 0, width: 2, height: 1 },
    } as const
    assert.throws(
      () => uploads.later(storage, 0, place, new Uint8Array(8), () => {}),
      codeOf('render.executionBudget'),
    )
    assert.equal(uploads.pending(), 0)
    assert.equal(owner.stats().sent, 0)
  } finally {
    device.dispose()
    other.dispose()
  }
})

test('R3/R12: GL charges every native copy, final padding and one confirmed loss', async () => {
  const device = createRecordingDevice({ compute: false })
  const owner = createBufferResidency(device, { device: 'gl', bytes: 32, uploadBytes: 20 })
  const description = { usage: ['storage', 'vertex'] as const, words: 1, bytes: 12, label: 'gl-table' }
  const buffer = device.createBuffer(description)
  const storage: Storage = {
    key: 'gl',
    alive: true,
    generation: 1,
    shape: { kind: 'buffer', description, copies: 1 },
    handles: [buffer],
  }
  const uploads = createUploads(device, owner)
  const place = { kind: 'buffer', offset: 0 } as const
  try {
    owner.begin(1)
    uploads.later(storage, 0, place, new Uint8Array(12), () => {})
    assert.equal(uploads.advance(100), 8)
    assert.equal(owner.stats().sent, 16)
    assert.throws(
      () => uploads.now(storage, 0, place, new Uint8Array(4)),
      codeOf('render.executionBudget'),
    )
    owner.begin(2)
    assert.equal(uploads.advance(100), 4)
    assert.equal(owner.stats().sent, 12)
    const lease = await owner.reserve(page, grant())
    assert.equal(lease.scope, page.scope)
    assert.equal(lease.output, page.output)
    assert.equal(lease.at, page.at)
    assert.equal(lease.sourceGeneration, page.generation)
    assert(Object.isFrozen(lease))
    device.lose('forced')
    await device.lost
    owner.lose()
    assert.equal(owner.stats().generation, 2)
    assert.equal(owner.stats().used, 0)
    assert.throws(() => owner.advance(lease))
    await assert.rejects(owner.reserve(page, grant()), codeOf('render.deviceLost'))
  } finally {
    device.dispose()
  }
})

test('R4: an issued observation cannot be substituted, widened or reused after release', async () => {
  const reader = grant()
  const pinned = observation.pin(
    {
      source: 'live',
      scope: page.scope,
      generation: 1,
      revision: 7,
      at: 3,
      committedThrough: 3,
      fields: ['coverage'],
      values: { coverage: 1 },
    },
    reader,
  )
  assert(pinned.ok)
  const read = pinned.value
  const owner = open(async () => {})
  await assert.rejects(owner.reserve({ ...page, read: { ...read } }, reader))
  await assert.rejects(owner.reserve({ ...page, read, output: 'mesh' }, reader))
  await assert.rejects(owner.reserve({ ...page, read, at: 4 }, reader))
  const lease = await owner.reserve({ ...page, read }, reader)
  assert.equal(lease.read, read)
  for (let seq = 1; seq <= 3; seq++) {
    owner.begin(seq)
    owner.advance(lease)
    await owner.flush()
  }
  owner.begin(4)
  assert(owner.publish([lease]))
  const fence = owner.submit([lease])
  read.release()
  assert.throws(() => owner.slots(lease))
  assert.throws(() => owner.advance(lease))
  assert.throws(() => owner.publish([lease]))
  assert.throws(() => owner.submit([lease]))
  owner.release(lease)
  assert.equal(owner.stats().retiring, 3)
  owner.complete(fence)
  assert.equal(owner.stats().used, 0)
})

test('R4: authorized mesh pages share one physical upload across worlds and two in-flight views', async () => {
  const device = createRecordingDevice({ compute: true })
  const owner = createBufferResidency(device, limits)
  const digest = await farPageDigest(data)
  const project = (scope: string, revision: number) => {
    const reader = grant(scope)
    const store = pageStore(
      { ...farLimits, cacheBytes: 12, uploadBytes: 4 },
      {
        residency: { owner, grant: reader, at: 3 },
      },
    )
    const source = { key: 'grove', revision, manifest: 'version.' + revision }
    const root = {
      source,
      part: 'mesh' as const,
      address: 'trunk',
      bake: 'v1',
      bytes: 9,
      decodedBytes: 9,
      digest,
    }
    store.add({ source, roots: [root], read: async () => data.slice() })
    store.schedule([])
    return { store, reader, root }
  }
  const main = project('forest', 42)
  const other = project('edit', 43)
  const drain = () => Promise.all([main.store.flush(), other.store.flush()])
  try {
    await drain()
    for (let seq = 1; seq <= 4; seq++) {
      main.store.begin(seq)
      other.store.begin(seq)
      await drain()
      assert.equal(owner.stats().used, 12)
    }
    assert.equal(device.commands.filter((c) => c.kind === 'writeBuffer').length, 3)
    assert.equal(owner.stats().transferred, 12)
    const a = main.store.pin([main.root])
    const b = other.store.pin([other.root])
    main.reader.revoke()
    main.store.close()
    a.release()
    assert.equal(owner.stats().used, 12)
    assert.deepEqual(other.store.lookup(other.root), data)
    other.reader.revoke()
    other.store.close()
    assert.equal(owner.stats().retiring, 3)
    await device.idle()
    b.release()
    assert.equal(owner.stats().used, 0)
  } finally {
    main.store.close()
    other.store.close()
    device.dispose()
  }
})
