import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Api } from './measure-evidence'
import { p2Statistics, type P2Frame } from './p2-reader'

type Trial = {
  api: Api
  seed: 42 | 43
  build: string
  status: string
  frames: P2Frame[]
}

/** One shared output root is the ledger for these four attempts. Even an empty
 * directory is a reservation, e.g. if the process was killed before its first write. */
export function reserveP2(root: string, target: Pick<Trial, 'api' | 'seed' | 'build'>) {
  mkdirSync(root, { recursive: true })
  const previous: Trial[] = []
  for (const api of ['webgl2', 'webgpu'] as const)
    for (const seed of [42, 43]) {
      const slot = join(root, api + '-' + seed)
      if (!existsSync(slot)) continue
      const file = join(slot, 'report.json')
      if (!existsSync(file)) throw Error('Interrupted reservation: ' + slot)
      const run: Trial = JSON.parse(readFileSync(file, 'utf8'))
      if (
        run.status !== 'complete' ||
        run.api !== api ||
        run.seed !== seed ||
        run.build !== target.build
      )
        throw Error('Check prior build or interrupted trial: ' + file)
      const summary = p2Statistics([run])
      if (
        summary.failed.length ||
        summary.components.some((c) => c.count !== 64 || c.max === null || c.max > c.limit)
      )
        throw Error('Previous sample failure: ' + file)
      previous.push(run)
    }
  const dir = join(root, target.api + '-' + target.seed)
  mkdirSync(dir)
  return { dir, previous }
}
