#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const tool = fileURLToPath(new URL('../tools/game-data/', import.meta.url))
const args = process.argv.slice(2)
const test = args[0] === '--test'
const dir = test
  ? fileURLToPath(new URL('../artifacts/game-data/', import.meta.url))
  : mkdtempSync(join(tmpdir(), 'everlight-data-'))
const binary = join(dir, process.platform === 'win32' ? 'everlight-data.exe' : 'everlight-data')
const env = {
  ...process.env,
  GAME_DATA_GO_RUNTIME: process.env.GAME_DATA_GO_RUNTIME ?? join(tool, 'src/gamedata-go'),
}
function run(command, args, cwd) {
  const child = spawnSync(command, args, { env, stdio: 'inherit', cwd })
  if (child.error) throw child.error
  process.exitCode = child.status ?? 2
}
mkdirSync(dir, { recursive: true })
// Go's build cache tracks sources and modules. Invoke the resulting executable
// directly to preserve the tool's validation (1), I/O (2) and drift (3) codes.
try {
  run('go', ['build', '-mod=readonly', '-o', binary, './cmd/everlight-data'], tool)
  if (!process.exitCode && test) {
    for (const folder of ['.', 'src/gamedata-go', 'src/gamedata-go/gormdb']) {
      run('go', ['test', '-mod=readonly', '-count=1', ...args.slice(1), './...'], join(tool, folder))
      if (process.exitCode) break
    }
  } else if (!process.exitCode) run(binary, args)
} finally {
  if (!test) rmSync(dir, { recursive: true, force: true })
}
