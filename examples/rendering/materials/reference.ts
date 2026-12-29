import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  materialReferenceSchema,
  resampleMaterial,
  verifyMaterialReference,
  type MaterialReference,
  type MaterialSampleSet,
} from '@everlight/rendering/material'

// Pinned to docs/features/procedural-material/verification/inputs.sha256.
export const wallReference = materialReferenceSchema.parse({
  assetId: 'concrete_wall_005',
  origin: 'concrete_wall_005',
  family: 'concrete',
  split: 'development',
  sourceURL: 'https://polyhaven.com/a/concrete_wall_005',
  sourceRevision: null,
  license: 'CC0',
  credit: 'Dimitrios Savva, Dario Barresi, Poly Haven',
  fileDigests: {
    'concrete_wall_005_diff_1k.jpg': 'a06a7246e8d220badf4ab7225b6a69d6fe87238816f68efa0cd3523f6ba75cc9',
    'concrete_wall_005_nor_gl_1k.jpg':
      '89dc8af90cf2521932bae79838433ed6741e81409b0ef91e788a4c4c3f52fb6a',
    'concrete_wall_005_rough_1k.jpg': '2b55007fbc56387d8a96bafbd58670ab5df8bd782705b908de9ebe5fd8de6dff',
  },
  extentM: [1.15, 1.15],
  crop: [0, 0, 1024, 1024],
  rotation: 0,
  basis: '+u right, +v up, +z out',
  channels: {
    color: 'concrete_wall_005_diff_1k.jpg',
    normal: 'concrete_wall_005_nor_gl_1k.jpg',
    roughness: 'concrete_wall_005_rough_1k.jpg',
  },
  channelUnits: { color: 'reflectance', normal: 'unit vector', roughness: 'ratio' },
  encodings: { color: 'sRGB', normal: 'OpenGL RGB8', roughness: 'linear R8' },
  confidence: { color: 1, normal: 1, roughness: 1 },
  heightDatum: null,
  heightScale: null,
  missing: {
    sourceRevision: 'Pinned by SHA-256, no release ID',
    heightDatum: 'No displacement scan',
    heightScale: 'No displacement scan',
    metallic: 'No metallic map supplied',
  },
} satisfies MaterialReference)

const linear = (byte: number) => {
  const x = byte / 255
  return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4
}

function decode(bytes: Buffer, size: number) {
  // Decode the exact bytes checked above. FFmpeg never receives an untrusted URL or filename.
  const raw = execFileSync(
    'ffmpeg',
    [
      '-loglevel',
      'error',
      '-threads',
      '1',
      '-f',
      'mjpeg',
      '-i',
      'pipe:0',
      '-frames:v',
      '1',
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
      'pipe:1',
    ],
    { input: bytes, maxBuffer: size * 3 + 1024 },
  )
  if (raw.length !== 3 * size) throw Error('Unexpected JPEG dimensions')
  return raw
}

/** Offline evaluator only. The generator and its cache have no dependency on this module. */
export function readWallReference(directory: string, side = 1024): MaterialSampleSet {
  const files = new Map(
    Object.keys(wallReference.fileDigests).map((name) => [name, readFileSync(join(directory, name))]),
  )
  const observed = Object.fromEntries(
    [...files].map(([key, bytes]) => [key, createHash('sha256').update(bytes).digest('hex')]),
  )
  const verification = verifyMaterialReference(wallReference, observed)
  if (verification.status !== 'verified') throw Error(JSON.stringify(verification))
  const n = 1024 ** 2
  const rgb = (channel: string) => decode(files.get(wallReference.channels[channel])!, n)
  const color = Float32Array.from(rgb('color'), linear)
  const rough = rgb('roughness'),
    roughness = Float32Array.from({ length: n }, (_, i) => rough[3 * i] / 255)
  const normal = Float32Array.from(rgb('normal'), (x) => (2 * x) / 255 - 1)
  for (let i = 0; i < normal.length; i += 3) {
    const length = Math.hypot(normal[i], normal[i + 1], normal[i + 2])
    for (let c = 0; c < 3; c++) normal[i + c] /= length
  }
  return resampleMaterial(
    { width: 1024, height: 1024, extentM: wallReference.extentM!, color, roughness, normal },
    side,
    side,
  )
}
