import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { arch, cpus, platform, release } from 'node:os'
import { createHash } from 'node:crypto'

function run(cmd, args) {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return null
  }
}
export function environment(command) {
  const status = run('git', [
    'status',
    '--porcelain',
    '-uall',
    '--',
    'packages/engine/src/observation',
    'packages/rendering/src',
    'tests/spatial-analysis',
  ])
  const files =
    status
      ?.split('\n')
      .map((s) => s.trim().split(' ').at(-1))
      .filter(Boolean) ?? []
  const inputDigest = createHash('sha256')
  for (const name of files.sort()) {
    try {
      inputDigest.update(name).update(readFileSync(name))
    } catch {
      inputDigest.update('missing')
    }
  }
  return {
    command,
    at: new Date().toISOString(),
    node: process.version,
    platform: platform(),
    release: release(),
    arch: arch(),
    cpu: cpus()[0]?.model,
    logicalCPUs: cpus().length,
    commit: run('git', ['rev-parse', 'HEAD']),
    changes: files,
    changesDigest: inputDigest.digest('hex'),
    power: run('pmset', ['-g', 'batt']),
    concurrent: 'one request per route, independent processes may share this host',
    warmup: 4,
    samples: 21,
    seed: 73,
  }
}
export function save(result) {
  const output = process.argv.indexOf('--output')
  if (output < 0) console.log(JSON.stringify(result))
  else {
    const path = process.argv[output + 1]
    writeFileSync(path, JSON.stringify(result) + '\n')
    console.log(
      JSON.stringify({
        path,
        backend: result.backend,
        device: result.device,
        checks: result.checks,
        summary: result.trials.map(({ n, summary }) => ({ n, summary })),
      }),
    )
  }
}
