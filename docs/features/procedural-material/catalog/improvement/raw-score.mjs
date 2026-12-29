// Recompute an external EMSS submission from the linear measurements. The
// generator does not import this decoder. The reference and generated
// specimens may share a footprint but never each other's observation header.
import assert from 'node:assert/strict'
import { readFileSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { endianness } from 'node:os'
import { z } from 'zod'
import { compareMaterial } from '@everlight/rendering/material'
import { fileAt } from './evidence.mjs'

export const extractor = 'everlight-emss-f32le/1'
const label = z.string().trim().min(1)
const size = z.number().int().min(1).max(8192)
const sha = z.string().regex(/^[a-f0-9]{64}$/)
const file = z.strictObject({ file: label, digest: sha })
const descriptor = z.strictObject({
  format: z.literal(extractor),
  role: z.enum(['control', 'capture']),
  subject: label,
  reference: sha,
  implementation: sha,
  device: label,
  condition: z.strictObject({
    id: label,
    resolution: size,
    light: z.enum(['diffuse', 'directional', 'hdri']),
    shape: z.enum(['plane', 'sphere', 'cube', 'torus']),
    mmPerPixel: z.number().positive(),
    angle: z.number(),
    seed: z.number().int(),
    path: z.enum(['direct', 'baked', 'hybrid']),
    api: z.enum(['webgpu', 'webgl2']),
  }),
  width: size,
  height: size,
  extentM: z.tuple([z.number().positive(), z.number().positive()]),
  resolutionM: z.number().positive().optional(),
  color: file,
  roughness: file,
  normal: file.optional(),
  heightM: file.optional(),
  metallic: file.optional(),
  captures: z
    .strictObject({
      width: size,
      height: size,
      diffuse: file,
      directional: file,
      hdri: file,
      mask: file.optional(),
    })
    .optional(),
})
function load(root, proof, length) {
  const path = fileAt(root, proof.file)
  if (length !== undefined) assert.equal(statSync(path).size, length, 'Incorrect byte count')
  const data = readFileSync(path)
  assert.equal(
    createHash('sha256').update(data).digest('hex'),
    proof.digest,
    'Modified raw plane or descriptor',
  )
  if (length !== undefined) assert.equal(data.length, length)
  return data
}
function open(root, role, proof, condition, binding) {
  const record = descriptor.parse(JSON.parse(load(root, proof)))
  assert.equal(record.role, role)
  for (const k of ['subject', 'reference', 'implementation', 'device'])
    assert.equal(record[k], binding[k], k)
  assert.deepEqual(record.condition, condition)
  const { width, height, extentM, resolutionM, captures } = record
  assert.ok(
    width === condition.resolution || height === condition.resolution,
    'Wrong sampling resolution',
  )
  assert.deepEqual(extentM, binding.extentM)
  const n = width * height
  const decode = (ref, n) => {
    if (!ref) return
    const data = load(root, ref, n * 4)
    return new Float32Array(data.buffer, data.byteOffset, n)
  }
  const result = {
    width,
    height,
    extentM,
    resolutionM,
    color: decode(record.color, n * 3),
    roughness: decode(record.roughness, n),
    heightM: decode(record.heightM, n),
    metallic: decode(record.metallic, n),
    normal: decode(record.normal, n * 3),
  }
  if (captures) {
    const { width, height } = captures
    const count = width * height
    const plane = (ref) => decode(ref, 3 * count)
    result.captures = {
      width,
      height,
      light: condition.light,
      mask: decode(captures.mask, count),
      diffuse: plane(captures.diffuse),
      directional: plane(captures.directional),
      hdri: plane(captures.hdri),
    }
  }
  return result
}
export function recompute(root, proof, condition, binding) {
  assert.equal(endianness(), 'LE')
  const a = open(root, 'control', proof.control, condition, binding)
  const b = open(root, 'capture', proof.capture, condition, binding)
  assert.deepEqual([a.width, a.height], [b.width, b.height])
  const measured = compareMaterial(a, b)
  assert.notEqual(measured.status, 'invalid', measured.reasons.join(', '))
  assert.deepEqual(measured.scores, binding.scores, 'Scores disagree with the raw planes')
  return measured
}
