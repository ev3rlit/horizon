import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  applyMaterialCalibration,
  bakeMaterial,
  compareMaterial,
  fitMaterial,
  materialSamples,
  type MaterialSampleSet,
} from '@everlight/rendering/material'
import { castWall } from '../../../libraries/materials/recipes'
import { readWallReference, wallReference } from './reference'

const directory = process.argv[2],
  side = Number(process.argv[3] ?? 256)
if (!directory || !Number.isInteger(side) || side < 32 || side > 1024)
  throw Error('Usage: compare.ts <verified JPEG directory> [side, 32 through 1024]')
const extentM = [1.15, 1.15] as const
const grid = { width: side, height: side, extentM }
const generate = (seed: number, amount: number) =>
  materialSamples(bakeMaterial(castWall(seed, amount, 0), grid), extentM)
const hash = (...fields: ArrayLike<number>[]) => {
  const digest = createHash('sha256')
  for (const values of fields) digest.update(Float32Array.from(values))
  return digest.digest('hex')
}

// Fixed symmetric light/view rays and a 4% dielectric F0. This is an unclipped linear specular
// diagnostic using the engine's GGX, Smith and Schlick terms, never a substitute for a capture.
function specular(set: MaterialSampleSet, angle: number) {
  const c = Math.cos((angle * Math.PI) / 180),
    s = Math.sin((angle * Math.PI) / 180)
  const f = 0.04 + 0.96 * (1 - c) ** 5
  const n = set.normal!
  let total = 0
  for (let i = 0; i < set.roughness.length; i++) {
    const nh = n[i * 3 + 2],
      nv = c * nh + s * n[3 * i + 1],
      nl = c * nh - s * n[3 * i + 1]
    if (nv <= 0 || nl <= 0) continue
    const alpha = Math.max(1e-3, set.roughness[i] ** 2)
    const a = alpha ** 2,
      k = alpha / Math.max(1 - nh * nh + a * nh * nh, 1e-12)
    const v = nl * Math.sqrt(nv * nv * (1 - a) + a),
      l = nv * Math.sqrt(nl * nl * (1 - a) + a)
    total += (((nl * f * k * k) / Math.PI) * 0.5) / Math.max(v + l, 1e-6)
  }
  return total / set.roughness.length
}
const angles = [15, 45, 75]
const response = (set: MaterialSampleSet) => angles.map((x) => specular(set, x))

// First generate both dry coupons before opening the reference or computing a calibration.
const raw = generate(7, 0),
  peeled = generate(7, 1)
const ref = readWallReference(directory, side)
const specularReference = response(ref)
const fitA = fitMaterial(ref, raw),
  fitC = fitMaterial(ref, peeled)
const rows = []
for (let seed = 7; seed <= 12; seed++) {
  const a = generate(seed, 0),
    c = generate(seed, 1)
  const signature = (x: MaterialSampleSet) => hash(x.normal!, x.heightM!, x.color, x.roughness)
  if (seed === 7 && (signature(raw) !== signature(a) || signature(peeled) !== signature(c)))
    throw Error('Opening evaluation inputs changed the generator')
  const variants = {
    A: a,
    B: applyMaterialCalibration(a, fitA),
    C0: applyMaterialCalibration(c, fitA),
    C1: applyMaterialCalibration(c, fitC),
  }
  for (const [variant, candidate] of Object.entries(variants)) {
    const beforeCalibration = variant.startsWith('C') ? c : a
    const report = compareMaterial(ref, candidate, { beforeCalibration, heightRangeM: [0, 0.006000001] })
    if (
      report.status !== 'incomplete' ||
      report.emss !== null ||
      !report.reasons.includes('height.missing')
    )
      throw Error(JSON.stringify(report))
    const { colorQ, roughnessQ, angleQ, normalQ, normalEnergyTV, lumaEnergyTV, colorTV } =
      report.diagnostics
    const specularMAE =
      response(candidate).reduce((sum, x, i) => sum + Math.abs(x - specularReference[i]), 0) /
      angles.length
    rows.push({
      seed,
      variant,
      geometrySHA256: hash(candidate.normal!, candidate.heightM!),
      colorQ,
      roughnessQ,
      angleQ,
      normalQ,
      normalEnergyTV,
      lumaEnergyTV,
      colorTV,
      specularMAE,
      frequencyScore: report.scores[1],
      colorScore: report.scores[2],
    })
  }
}

const development = rows.filter((row) => row.seed !== 7)
const means = Object.fromEntries(
  ['A', 'B', 'C0', 'C1'].map((variant) => {
    const values = development.filter((row) => row.variant === variant)
    const keys = [
      'colorQ',
      'roughnessQ',
      'angleQ',
      'normalQ',
      'normalEnergyTV',
      'lumaEnergyTV',
      'colorTV',
      'specularMAE',
    ] as const
    return [
      variant,
      Object.fromEntries(
        keys.map((key) => [key, values.reduce((sum, x) => sum + x[key]!, 0) / values.length]),
      ),
    ]
  }),
)
const report = {
  version: 1,
  protocol: 'EMSS v1, CPU map diagnostics only',
  status: 'incomplete',
  emss: null,
  unavailable: [
    'reference displacement and physical datum',
    'reference metallic map',
    'matched GPU captures',
  ],
  replay:
    'TSX_TSCONFIG_PATH=examples/rendering/tsconfig.joint.json node --import tsx examples/rendering/materials/compare.ts <verified-JPEG-directory> ' +
    side,
  node: process.version,
  decoder: execFileSync('ffmpeg', ['-version'], { encoding: 'utf8' }).split('\n')[0],
  reference: wallReference,
  grid,
  pitchM: extentM[0] / side,
  specularProbe: { angles, dielectricF0: 0.04, reference: specularReference },
  calibration: { seed: 7, AtoB: fitA, CtoC1: fitC },
  repeatedSeed7Exact: true,
  developmentMeans: means,
  rows,
}
console.log(JSON.stringify(report, null, 2))
