import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { arch, cpus, platform, release, totalmem } from 'node:os'

const [
  mode = 'cpu',
  path = 'artifacts/execution-04/cpu.json',
  arg = '160',
  scene = 'field',
  variant = 'base',
  extent = 'quality',
] = process.argv.slice(2)
const env = {
  node: process.version,
  os: platform(),
  arch: arch(),
  release: release(),
  cpu: cpus()[0].model,
  bytes: totalmem(),
}
async function run() {
  if (mode === 'gravel-diff') return (await import('./gravel-diff')).gravelDiff(process.argv.slice(4))
  if (mode === 'quality') return (await import('./quality')).quality(arg, scene, variant)
  if (mode === 'gpu') return (await import('./gpu')).gpu(arg, scene, path, variant, extent)
  if (mode === 'mock') return (await import('./mock')).mock(arg, Number(scene), variant !== 'fallback')
  if (mode === 'cells') {
    const { createRecordingDevice } = await import('@everlight/rendering/device')
    const { cells } = await import('./cells')
    const device = createRecordingDevice({ compute: false })
    const data = await cells(device, false)
    if (device.live.length) throw Error('Unreleased resources')
    device.dispose()
    return { kind: mode, data }
  }
  if (mode === 'record') {
    const { createRecordingDevice } = await import('@everlight/rendering/device')
    const { field, joint } = await import('./probes')
    const probes = []
    for (const compute of [true, false]) {
      const device = createRecordingDevice({ compute })
      const result = { compute, field: await field(device, false), sky: await joint(device, false) }
      if (device.live.length) throw Error('Unreleased resources')
      device.dispose()
      probes.push(result)
    }
    return { kind: 'record', probes }
  }
  const count = Number(arg)
  if (
    (mode !== 'cpu' && mode !== 'budget' && mode !== 'deadline') ||
    !Number.isSafeInteger(count) ||
    count < 1
  )
    throw Error(
      'cpu|budget|deadline <output.json> [count], record <output.json>, mock <output.json> setting count, ' +
        'cells <output.json>, gpu <output.json> webgpu|webgl2 field|sky|cells|day|gravel [setting extent] or quality <output.json> reference candidate code|settings|api|baseline',
    )
  const { cpu } = await import('./cpu')
  return cpu(count, mode)
}
const output = await run()
mkdirSync(dirname(path), { recursive: true })
writeFileSync(path, JSON.stringify({ env, ...output }) + '\n')
console.log(path, 'summary' in output ? output.summary : output.kind)
