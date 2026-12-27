import { createHash } from 'node:crypto'
import { canonical } from './canonical.js'

export const hashContent = (value: unknown) =>
  'sha256:' + createHash('sha256').update(canonical(value)).digest('hex')
