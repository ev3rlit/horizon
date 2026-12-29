import { z } from 'zod'
import { freeze } from '../../ir/data'
import { fault } from '../../ir/fault'

const label = z.string().trim().min(1)
const textMap = z.record(label, label)
const split = z.enum(['development', 'validation', 'holdout', 'regression', 'extreme'])
const positive = z.number().positive()

/** Reference-only data. A crop or resample must keep the original asset ID in origin. */
export const materialReferenceSchema = z
  .strictObject({
    assetId: label,
    origin: label,
    sourceURL: z.url(),
    sourceRevision: label.nullable(),
    fileDigests: z.record(label, z.string().regex(/^[a-f0-9]{64}$/)),
    license: label,
    credit: label,
    split,
    family: label,
    extentM: z.tuple([positive, positive]).nullable(),
    crop: z
      .tuple([z.int().nonnegative(), z.int().nonnegative(), z.int().positive(), z.int().positive()])
      .nullable(),
    rotation: z.number().nullable(),
    basis: label.nullable(),
    channels: textMap,
    channelUnits: textMap,
    encodings: textMap,
    heightDatum: label.nullable(),
    heightScale: positive.nullable(),
    confidence: z.record(label, z.number().min(0).max(1)),
    missing: textMap,
  })
  .superRefine((item, context) => {
    const error = (key: string, message: string) =>
      context.addIssue({ code: 'custom', path: [key], message })
    for (const [key, value] of Object.entries(item))
      if (value === null && !Object.hasOwn(item.missing, key))
        error(key, 'Record the reason for an unknown measurement.')
    if (!Object.keys(item.channels).length) error('channels', 'Expected at least one reference channel.')
    for (const [key, file] of Object.entries(item.channels)) {
      if (!Object.hasOwn(item.fileDigests, file)) error('fileDigests', 'Missing digest for ' + file)
      for (const field of ['channelUnits', 'encodings', 'confidence'] as const)
        if (!Object.hasOwn(item[field], key)) error(field, 'Missing ' + key + ' metadata.')
    }
  })

/** Provenance and interpretation of a scan. No pixels are accessible through this declaration. */
export type MaterialReference = z.infer<typeof materialReferenceSchema>

/** Check split isolation by origin, asset ID and content digest before any candidate is opened.
 * Report absent independent development, validation and holdout scans instead of fabricating rows. */
export function materialReferences(rows: readonly MaterialReference[], families: readonly string[]) {
  const owners = new Map<string, string>()
  const seen = new Set<string>()
  const references = rows.map((row, index) => {
    const result = materialReferenceSchema.safeParse(row)
    if (!result.success) {
      const first = result.error.issues[0]
      throw fault('materialReference', [index, ...first.path.map(String)], first.message)
    }
    const item = result.data
    const keys = ['asset/' + item.assetId, 'asset/' + item.origin, ...Object.values(item.fileDigests)]
    for (const key of keys) {
      const owner = owners.get(key)
      if (owner && owner !== item.split)
        throw fault('materialSplit', [index, 'split'], 'The same original cannot span two splits.', {
          owner,
          key,
        })
      owners.set(key, item.split)
    }
    if (seen.has(item.assetId))
      throw fault('materialReference', [index, 'assetId'], 'Duplicate asset ID.')
    seen.add(item.assetId)
    return item
  })
  const missing = []
  for (const family of new Set(families))
    for (const split of ['development', 'validation', 'holdout'] as const) {
      if (!references.some((item) => item.family === family && item.split === split))
        missing.push({ family, split })
    }
  return freeze({ references, missing, originals: new Set(references.map((item) => item.origin)).size })
}

/** Compare the evaluation host's per-file digests with the frozen manifest before using decoded samples. */
export function verifyMaterialReference(
  reference: MaterialReference,
  observed: Readonly<Record<string, string>>,
) {
  const {
    references: [item],
  } = materialReferences([reference], [])
  const missing: string[] = [],
    unexpected: string[] = [],
    changed: string[] = []
  for (const [file, digest] of Object.entries(item.fileDigests)) {
    if (!Object.hasOwn(observed, file)) missing.push(file)
    else if (observed[file] !== digest) changed.push(file)
  }
  for (const file of Object.keys(observed))
    if (!Object.hasOwn(item.fileDigests, file)) unexpected.push(file)
  const status: 'invalid' | 'incomplete' | 'verified' =
    changed.length || unexpected.length ? 'invalid' : missing.length ? 'incomplete' : 'verified'
  return { status, missing, unexpected, changed }
}
