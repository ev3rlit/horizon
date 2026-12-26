import assert from 'node:assert/strict'
import test from 'node:test'
import { checkGpuProcesses } from './verify-processes'

test('a peer between lock and browser setup still owns the graphics run', () => {
  const runner = '/opt/node --import tsx examples/rendering/graphics/run.ts '
  for (const command of ['gates', 'pair', 'capture', 'cost']) {
    assert.throws(() => checkGpuProcesses('  900001 ' + runner + command + ' webgpu'), /900001/)
  }
  checkGpuProcesses(' 900001 ' + runner + 'compare webgpu')
  checkGpuProcesses(process.pid + ' ' + runner + 'capture webgl2')
  assert.throws(() => checkGpuProcesses('900002 /Applications/headless_shell --headless'), /900002/)
})
