// Reproduce the 04 observer's method replacement on an isolated echo port.
// The product and the timed worker never assign to this method.
import { Worker, isMainThread, parentPort } from 'node:worker_threads'
import { once } from 'node:events'
import assert from 'node:assert/strict'

if (isMainThread) {
  const worker = new Worker(new URL(import.meta.url))
  const done = once(worker, 'exit')
  const reply = once(worker, 'message')
  worker.postMessage(123)
  const [data] = await reply
  assert.equal(data.value, 123)
  await worker.terminate()
  await done
  console.log(JSON.stringify(data))
} else {
  const descriptor = Object.getOwnPropertyDescriptor(parentPort, 'postMessage')
  const state = {
    runtime: process.versions.bun ? 'bun' : 'node',
    version: process.versions.bun ?? process.versions.node,
    own: !!descriptor,
    writable: descriptor?.writable,
    configurable: descriptor?.configurable,
  }
  const send = parentPort.postMessage.bind(parentPort)
  try {
    parentPort.postMessage = (message, ...args) => send(message, ...args)
    state.replaced = true
  } catch (error) {
    state.replaced = false
    state.error = error.message
  }
  parentPort.on('message', (value) => parentPort.postMessage({ ...state, value }))
}
