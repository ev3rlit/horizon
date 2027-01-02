import { readFileSync } from 'node:fs'

// These frozen versions are shared by replay, comparisons and the conditional edit checks.
export const assetPath = (group, id) =>
  'libraries/materials/reconstructions/' + group + '/' + id + '.json'
export const asset = (group, id) => JSON.parse(readFileSync(assetPath(group, id), 'utf8'))
