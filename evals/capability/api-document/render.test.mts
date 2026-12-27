import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { tsImport } from 'tsx/esm/api'
import { diagnose, gradeScene, solutionT1, solutionT2 } from './render.mts'

test('T1 reproduces first failures and reruns a declarative replacement', async () => {
  assert.deepEqual(await diagnose(solutionT1), [])
  const { diagnoses } = solutionT1
  const wrong = [
    { start: { file: 'examples/passage/scene.ts', symbol: 'plan' } },
    { add: solutionT1.add.filter((item) => item.role !== 'clouds') },
    { replace: { remove: [], add: ['resolve.temporal'], reason: 'Keep both' } },
    {
      diagnoses: {
        ...diagnoses,
        temporal: { ...diagnoses.temporal, recovery: { requires: ['frame.position'] } },
      },
    },
    { diagnoses: { ...diagnoses, 'frame-temporal': diagnoses.temporal } },
    { diagnoses: { ...diagnoses, both: { ...diagnoses.both, subject: 'scene.color' } } },
    {
      diagnoses: { ...diagnoses, both: { ...diagnoses.both, recovery: { remove: [], add: ['bad()'] } } },
    },
  ]
  for (const patch of wrong) assert.ok((await diagnose({ ...solutionT1, ...patch })).length)
})

test('T2 recompiles each input, detects ignored inputs, missing hosts and state leakage', async () => {
  const root = fileURLToPath(new URL('../../../', import.meta.url))
  // The graded file is one directory below the root, just like solution/scene.ts.
  const folder = mkdtempSync(join(root, '.scene-test-'))
  try {
    const file = join(folder, 'scene.ts')
    writeFileSync(file, solutionT2)
    const { build }: { build: Parameters<typeof gradeScene>[0] } = await tsImport(
      pathToFileURL(file).href,
      {
        parentURL: import.meta.url,
        tsconfig: join(root, 'examples/rendering/tsconfig.json'),
      },
    )
    assert.deepEqual(await gradeScene(build), [])
    const broken: (typeof build)[] = [
      () => ({ name: 'shore' }) as unknown as ReturnType<typeof build>,
      () => build({ ground: true, resolve: 'bilinear', elevation: 31 }),
      (o) => build({ ...o, ground: true }),
      (o) => build({ ...o, elevation: 31 }),
      (o) => build({ ...o, resolve: 'bilinear' }),
      (o) => ({ ...build(o), modules: [] }),
    ]
    for (const faulty of broken) assert.ok((await gradeScene(faulty)).length)
    let count = 0
    const leaking = await gradeScene((o) => {
      const scene = build(o)
      const { camera } = scene
      const change = ++count / 100
      return {
        ...scene,
        camera:
          camera.projection === 'orthographic'
            ? { ...camera, height: camera.height + change }
            : { ...camera, fov: camera.fov + change },
      }
    })
    assert.match(leaking.join(' '), /repeat changed/)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
