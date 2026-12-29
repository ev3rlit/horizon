// Evaluator only. Import the same baker as the interactive worker. Two realms
// keep each backend's device across jobs without keeping prior maps or plans.
import { bakeOnDevice } from './device'
import { specimen } from './specimen'
import { catalogRevision, catalogHost } from '../catalog'
import { packMaterialGraph, restoreMaterialGraph } from '@everlight/rendering/material'
const size = 2048
const count = size * size
const names = ['color', 'normal', 'orm', 'height']
async function fingerprint(data) {
  const hash = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(hash), (v) => v.toString(16).padStart(2, '0')).join('')
}
globalThis.inspectLarge = async function (record, device, payload) {
  const { original, span } = specimen(record.id, record.variant)
  const key = await fingerprint(new TextEncoder().encode(JSON.stringify(original)))
  if (key !== record.key || record.revision !== catalogRevision || !Number.isFinite(span) || span <= 0)
    throw Error('Unexpected input ' + record.name)
  const source = restoreMaterialGraph(JSON.parse(payload), catalogHost, record.bundle).save()
  if (
    packMaterialGraph(original, catalogHost).digest !== record.bundle ||
    packMaterialGraph(source, catalogHost).digest !== record.bundle
  )
    throw Error('Package and current specimen differ ' + record.name)
  const request = { source, spanM: [span, span], size, device }
  const start = performance.now()
  const maps = await bakeOnDevice(request)
  const ms = performance.now() - start
  if (maps.backend !== device || maps.size !== size || maps.extentM.some((v) => v !== span))
    throw Error('Unexpected output ' + record.name)
  return { maps, span, ms }
}
let other
globalThis.openPair = async function () {
  const frame = document.createElement('iframe')
  frame.style.display = 'none'
  const ready = new Promise((ok, fail) => {
    frame.onload = ok
    frame.onerror = fail
  })
  frame.src = location.href
  document.body.appendChild(frame)
  await ready
  other = frame.contentWindow
  if (typeof other.inspectLarge !== 'function') throw Error('Second GPU context unavailable')
}
globalThis.largePair = async function (job) {
  const { record, glFirst, payload } = job
  const gpu = () => globalThis.inspectLarge(record, 'webgpu', payload)
  const gl = () => other.inspectLarge(record, 'webgl2', payload)
  let a, b
  if (glFirst) {
    b = await gl()
    a = await gpu()
  } else {
    a = await gpu()
    b = await gl()
  }
  if (a.span !== b.span) throw Error('Mismatched crop')
  const channels = {}
  const coverage = [0, 0]
  const left = a.maps,
    right = b.maps
  for (let k = 3; k < count * 4; k += 4) {
    if (left.color[k]) ++coverage[0]
    if (right.color[k]) ++coverage[1]
  }
  for (const name of names) {
    const x = left[name],
      y = right[name]
    if (x.length !== 4 * count || y.length !== 4 * count) throw Error('Truncated plane')
    let abs = 0,
      max = 0,
      severe = 0
    for (let i = 0; i < x.length; i++) {
      const difference = Math.abs(x[i] - y[i])
      abs += difference
      if (difference > max) max = difference
      if (difference > 2) severe++
    }
    channels[name] = { sha: [await fingerprint(x), await fingerprint(y)], abs, max, severe }
  }
  return {
    key: record.key,
    span: a.span,
    ms: [a.ms, b.ms],
    coverage,
    rangeM: [left.rangeM, right.rangeM],
    channels,
  }
}
