import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { serve, point } from './server.mjs'
import { vectors, actions } from './vectors.mjs'
import { Simulation } from '../../packages/engine/src/simulation/driver.ts'

// Run from the checkout root. --wire needs grpcio only plus its stub compiler.
const python = process.env.H6_PYTHON ?? 'python3'
const tmp = await mkdtemp(join(tmpdir(), 'simulation-'))
const wireOnly = process.argv.includes('--wire')
const run = async (...args) =>
  (
    await promisify(execFile)(python, ['-B', ...args], {
      env: { ...process.env, PYTHONPATH: tmp },
      timeout: 120000,
    })
  ).stdout.trim()

function direct(lethal) {
  const sim = new Simulation('control')
  try {
    const initial = sim.reset({ seed: 71, limit: 120, arena: lethal ? { damage: 100 } : {} })
    const end = sim.step(initial.token, { blue: 0, red: lethal ? 1 : 0 })
    return { end: point(end), initial: point(initial) }
  } finally {
    sim.dispose()
  }
}

try {
  await run(
    '-m',
    'grpc_tools.protoc',
    '-Ipackages/hosting-grpc',
    '--python_out=' + tmp,
    '--grpc_python_out=' + tmp,
    'packages/hosting-grpc/training.proto',
  )
  const file = join(tmp, 'vectors.json')
  await writeFile(file, JSON.stringify({ vectors, actions }))
  for (let attempt = 1; attempt <= 3; attempt++) {
    const trace = []
    const fixture = await serve({
      workers: 2,
      capacity: 3,
      fixture: true,
      drop: 42,
      trace: (v) => trace.push(v),
    })
    try {
      const replay = JSON.parse(
        await run(
          'examples/training/python/replay.py',
          fixture.address,
          '--fixture',
          '--drop',
          '--vectors',
          file,
        ),
      )
      const a = direct(false),
        b = direct(true)
      assert.deepEqual(replay, {
        one: [a.end],
        three: [a.end, b.end, a.end],
        reset: b.initial,
        recovered: true,
      })
      const completed = trace.filter((t) => t.request === 42)
      assert.deepEqual(completed.map((t) => t.slot).sort(), ['A', 'B', 'C'])
      assert.equal(new Set(completed.map((t) => t.session)).size, 1)
      assert.equal(fixture.inspect().transitions, 4)
      if (attempt === 3) {
        const [profile] = JSON.parse(
          await run(
            'examples/training/python/profile_arena.py',
            fixture.address,
            '--worlds',
            '3',
            '--rounds',
            '11',
            '--check',
          ),
        )
        assert.deepEqual(
          [
            profile.batch,
            profile.stepCalls,
            profile.resetCalls,
            profile.queryCalls,
            profile.transitions,
            profile.wireChecked,
            profile.points.length,
          ],
          [3, 11, 1, 0, 33, 33, 10],
        )
        assert.equal(fixture.inspect().transitions, 37)
      }
      if (!wireOnly && attempt === 3)
        console.log(await run('examples/training/python/test_adapters.py', fixture.address, '--fixture'))
    } finally {
      await fixture.close()
    }
    const { free, worlds, borrowed, queued, workers, subscriptions } = fixture.inspect()
    assert.deepEqual([free, worlds, borrowed, queued, workers, subscriptions], [3, 0, 0, 0, 0, 0])
    console.log(
      'seed 71, request 42: reconnect, GetResult, serial = gRPC, three transitions, one terminal, B reset, no leaks',
    )
  }
  if (!wireOnly) {
    const server = await serve({ capacity: 3, workers: 2 })
    try {
      console.log(await run('examples/training/python/test_adapters.py', server.address))
    } finally {
      await server.close()
    }
  }
} finally {
  await rm(tmp, { recursive: true, force: true })
}
