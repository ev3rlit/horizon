// Reproduce current import and display boundaries without changing either source.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import { createProjectHost } from '../../../desktop/project.cjs'
import { checkProject } from '../../../packages/editor/src/model/project.ts'
import { decode } from '../../../packages/editor/src/host/source.ts'
import { defineWorld } from '../../../packages/engine/src/world.ts'
import { createHost, take } from '../../../examples/spellimals/learning/host.ts'
import { space } from '../../../examples/spellimals/learning/task.ts'

if (!process.argv[2]) throw Error('Pass the Spellimals run directory')
const root = resolve(process.argv[2])
const project = createProjectHost({ select: async () => root })
try {
  const { manifest, session } = take(await project.run({ kind: 'choose' }))
  const check = await checkProject(manifest, async () => assert.fail('Unexpected read'))
  assert.equal(check.error?.code, 'manifest.missing')
  for (const path of ['inputs.json', 'run/records.ndjson']) {
    const raw = readFileSync(resolve(root, path))
    const file = new File([raw], path.split('/').pop())
    const result = await project.run({ kind: 'read', session, path })
    assert.equal(
      result.ok ? 'read' : result.error.code,
      path === 'inputs.json' ? 'read' : 'project.format',
    )
    const error = await decode(file, 'world')
      .then(({ data }) => defineWorld(data))
      .then(
        () => assert.fail('Unexpected world acceptance'),
        (e) => e,
      )
    if (path === 'inputs.json') assert.deepEqual(error.issues[0].path, ['version'])
    else assert.match(error.message, /line 2 column 1|1 MiB/)
    console.log(path, file.size, error.issues?.[0] ?? error.message, result.error?.code ?? 'read')
  }
  const activation = await project.run({ kind: 'activate', session })
  assert.equal(activation.error?.code, 'project.document')
  console.log('project', check.error.code, activation.error.code)
} finally {
  project.dispose()
}

// Two legal sessions use the same slot. No training controller is contacted.
const records = []
const host = createHost({ serial: true, record: (row) => records.push(row) })
try {
  const sessions = []
  for (const seed of [47341, 102]) {
    const { session, tokens } = take(host.sessions.openSession({ space, slots: ['A'] }))
    sessions.push(session)
    const batch = take(
      await host.sessions.resetBatch({
        session,
        request: 1,
        rows: [{ token: tokens[0], seed }],
      }),
    )
    assert.equal(batch.rows[0].status, 'ready')
  }
  assert.equal(records.length, 2)
  assert.notEqual(records[0].session, records[1].session)
  assert.deepEqual(records[0].token, records[1].token)
  const snapshot = host.snapshot()
  assert.equal(snapshot.sequence, 2)
  assert.deepEqual(
    snapshot.rows.map((row) => row.event.seed),
    [102],
  )
  for (const session of sessions) take(await host.sessions.closeSession(session))
  assert.deepEqual(host.snapshot(), snapshot)
  assert.equal(host.inspect().sessions, 0)
  console.log('same slot', { recorded: records.length, afterClose: snapshot.rows.length, sessions: 0 })
} finally {
  await host.close()
}

// As in packages/editor/tests/boundary.mjs, check the JS graph, not the packaged application.
const assets = 'gz jpg webp png ktx2 wav ogg svg css glb bin exr mp3 wasm'.split(' ')
for (const entry of [
  'packages/engine/src/index.ts',
  'works/weather-hud.tsx',
  'examples/studio/player/main.ts',
  'packages/cli/src/main.ts',
]) {
  const { metafile } = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    metafile: true,
    packages: 'external',
    format: 'esm',
    platform: entry.startsWith('packages/cli/') ? 'node' : 'neutral',
    loader: Object.fromEntries(assets.map((ext) => ['.' + ext, 'empty'])),
    plugins: [
      {
        name: 'asset-query',
        setup(b) {
          b.onResolve({ filter: /\?(url|raw|worker|inline)(&|$)/ }, (args) => ({
            path: args.path,
            external: true,
          }))
        },
      },
    ],
  })
  const names = Object.keys(metafile.inputs)
  const imports = Object.values(metafile.inputs).flatMap((m) => m.imports.map((i) => i.path))
  const unexpected = [...names, ...imports].filter((s) =>
    /packages\/editor\/|^@everlight\/editor|spellimals\/learning\/|hosting-grpc\/|^@grpc\//.test(s),
  )
  assert.deepEqual(unexpected, [])
  console.log('graph', entry, names.length)
}
