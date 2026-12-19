import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TestContext } from 'node:test'
import { cli, expedition, replay, root } from './process.js'

export async function project(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'everlight-session-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await copyFile(root + expedition, join(dir, 'game.yaml'))
  await copyFile(root + replay, join(dir, 'inputs.json'))
  const flags = ['--project', dir]
  const call = (args: string[], status = 0, input?: string) => cli([...args, ...flags], status, input)
  const session = ['--session', 'summit']
  const create = [
    'create',
    'session',
    'summit',
    '-f',
    'game.yaml',
    '--replay',
    'inputs.json',
    '--at',
    '5s',
  ]
  const path = join(dir, '.everlight.session.summit.json')
  const content = () => readFile(path, 'utf8')
  return { dir, flags, session, create, path, call, content }
}
export const pin = (revision: string) => ['--expected-revision', revision]
