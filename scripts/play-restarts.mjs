// A dedicated player run. Never navigate between attempts: a new document
// could hide listeners, sound nodes or graphics objects left by the old one.
import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const flag = process.argv.find((value) => /^--restarts(?:=|$)/.test(value))
export const restarts = !flag ? 0 : flag === '--restarts' ? 30 : Number(flag.slice('--restarts='.length))
if (flag) assert.ok(Number.isSafeInteger(restarts) && restarts > 0, 'use --restarts=<positive integer>')

// Query after collection and release the inspection handles themselves.
// These are live JS wrappers, not an estimate of driver memory.
async function count(cdp, name) {
  const objectGroup = 'restart-sample'
  try {
    const { result } = await cdp.send('Runtime.evaluate', {
      expression: 'globalThis.' + name + '?.prototype',
      objectGroup,
    })
    if (!result.objectId) return null
    const { objects } = await cdp.send('Runtime.queryObjects', {
      prototypeObjectId: result.objectId,
      objectGroup,
    })
    const { result: size } = await cdp.send('Runtime.callFunctionOn', {
      objectId: objects.objectId,
      functionDeclaration: 'function(){return this.length}',
      returnByValue: true,
    })
    assert.ok(Number.isSafeInteger(size.value))
    return size.value
  } finally {
    await cdp.send('Runtime.releaseObjectGroup', { objectGroup })
  }
}

export async function repeatRestarts(session, { start, play, reset }) {
  const rows = []
  await session.open()
  await start?.()
  for (let n = 1; n <= restarts; n++) {
    const outcome = await play(n)
    if (n === 1) await session.capture('terminal')
    const resources = await reset()
    assert.equal(resources.audio.live, 0)
    const row = { n, outcome, resources }
    if (n === 1 || n % 5 === 0 || n === restarts) {
      row.counts = {}
      for (const name of [
        'HTMLCanvasElement',
        'AudioContext',
        'AudioNode',
        'WebGLTexture',
        'WebGLProgram',
        'WebGLBuffer',
        'WebGLVertexArrayObject',
      ])
        row.counts[name] = await count(session.cdp, name)
      console.log(
        n,
        outcome,
        resources.usedSize,
        resources.nodes,
        resources.jsEventListeners,
        row.counts,
      )
    }
    assert.deepEqual(session.errors, [])
    rows.push(row)
    await writeFile(join(session.output, 'cycles.json'), JSON.stringify(rows, null, 2))
  }
  await session.capture('ready')
}
