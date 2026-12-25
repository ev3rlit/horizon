import { spawn } from 'node:child_process'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { walkway } from '../../packages/reference/src/fixtures'
import { levels, seeds, size, validation } from './protocol'
import { record } from './record'

// Each process owns a complete, independent seed. Never reduce path sums across workers.
const seed = Number(process.argv[2])
if (process.argv.length > 2) {
  if (!seeds.includes(seed)) throw new Error('Unknown validation seed')
  await record(
    walkway(),
    { ...size, mode: 'path', seed },
    levels,
    0,
    join(validation, 'everlight', String(seed)),
  )
} else {
  const jobs = Number(process.env.JOBS ?? Math.min(6, Math.max(1, availableParallelism() - 1)))
  if (!Number.isInteger(jobs) || jobs < 1 || jobs > seeds.length) throw new Error('JOBS must be 1 to 8')
  const queue = [...seeds]
  async function worker() {
    while (queue.length) {
      const next = queue.shift()!
      await new Promise<void>((resolve, reject) => {
        const child = spawn(process.execPath, ['--import', 'tsx', process.argv[1], String(next)], {
          stdio: 'inherit',
        })
        child.on('error', reject)
        child.on('exit', (code) =>
          code === 0 ? resolve() : reject(new Error('Seed ' + next + ' failed')),
        )
      })
    }
  }
  await Promise.all(Array.from({ length: jobs }, worker))
}
