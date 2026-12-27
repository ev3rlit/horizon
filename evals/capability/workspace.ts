/** Isolated copies of one commit. Paths and processes only: nothing here
 * knows about tasks or agents. macOS only (APFS clones and sandbox-exec). */
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

/** Answers, hidden cases and the plan that describes them. */
const withheld = [
  'evals',
  'docs/features/capability-discovery',
  'docs/features/api-document/v2',
  'packages/capability/tests',
  'tests/capability-eval.test.ts',
  'tests/api-document-eval.test.ts',
  'tests/api-example-gameplay.test.ts',
]
/** Files that may link to them. Only the linking lines are dropped. */
const mentions = [
  'docs/features/README.md',
  'docs/features/api-document/README.md',
  'docs/features/api-document/proposal.ko.md',
  'docs/features/engine-skills/proposal.ko.md',
  'package.json',
]
const leak = /capability-discovery|evals\/capability|capability-eval/
const judging = ['tasks.ts', 'judge.ts', 'judge-main.ts']

export const run = (cwd: string, file: string, ...args: string[]) =>
  execFileSync(file, args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
/** clonefile(2) copies a whole directory at once and shares its blocks until
 * they change. cp -c clones file by file, which took 17 times as long for
 * node_modules. Python ships with the same developer tools as git. */
const clonefile = `import ctypes, os, sys
libc = ctypes.CDLL(None, use_errno=True)
if libc.clonefile(sys.argv[1].encode(), sys.argv[2].encode(), 0):
    sys.exit(os.strerror(ctypes.get_errno()))`
const clone = (from: string, to: string) => run('/', '/usr/bin/python3', '-c', clonefile, from, to)

export type Lab = {
  repo: string
  root: string
  commit: string
  /** Hash of everything a condition added, or null for the plain commit. */
  overlay: string | null
  /** What an agent starts from. */
  base: string
  /** The same commit with the hidden cases, never shown to an agent. */
  judge: string
}

/** Files laid over the commit, so conditions share one engine and differ only
 * in what the agent can look up. */
export type Overlay = {
  /** Copied whole from the working tree. */
  copies: readonly string[]
  /** Existing files receive only their uncommitted lines. */
  patches: readonly string[]
  /** Revision the uncommitted lines are compared with. */
  against: string
  /** Withhold real calls from the function index. */
  examples: boolean
}
function applyOverlay(repo: string, base: string, { copies, patches, against, examples }: Overlay) {
  for (const path of copies) {
    rmSync(join(base, path), { recursive: true, force: true })
    mkdirSync(dirname(join(base, path)), { recursive: true })
    clone(join(repo, path), join(base, path))
  }
  // A file added after the revision under test has nothing to patch there.
  const changed = run(repo, 'git', 'diff', '--name-only', '-z', against, '--', ...patches)
    .split('\0')
    .filter((path) => path && existsSync(join(base, path)))
  const patch = changed.length ? run(repo, 'git', 'diff', against, '--', ...changed) : ''
  const file = join(dirname(base), 'overlay.patch')
  writeFileSync(file, patch)
  // Any rejected hunk fails the command, so a condition is never half applied.
  if (patch) run(base, '/usr/bin/patch', '-p1', '--forward', '--batch', '-V', 'none', '-i', file)
  return () => {
    run(base, process.execPath, '--import', 'tsx', 'packages/capability/src/main.ts')
    if (examples) return
    const output = join(base, 'dist/core/api.json')
    const index = JSON.parse(readFileSync(output, 'utf8'))
    const members = index.types.flatMap((type: { members: object[] }) => type.members)
    for (const item of [...index.functions, ...members]) item.examples = []
    writeFileSync(output, JSON.stringify(index))
  }
}

export function openLab(repo: string, revision: string, overlay?: Overlay): Lab {
  if (process.platform !== 'darwin') throw Error('The evaluation sandbox requires macOS')
  const commit = run(repo, 'git', 'rev-parse', '--verify', revision + '^{commit}').trim()
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'lab-')))
  try {
    const base = join(root, 'base')
    mkdirSync(base)
    const archive = join(root, 'source.tar')
    run(repo, 'git', 'archive', '-o', archive, commit)
    run(base, 'tar', '-xf', archive)
    rmSync(archive)
    const buildIndex = overlay && applyOverlay(repo, base, overlay)
    for (const path of withheld) rmSync(join(base, path), { recursive: true, force: true })
    for (const path of mentions.filter((path) => existsSync(join(base, path)))) {
      const text = readFileSync(join(base, path), 'utf8')
      const kept = text.split('\n').filter((line) => !leak.test(line))
      writeFileSync(join(base, path), kept.join('\n'))
    }
    run(base, 'git', 'init', '-q')
    // Clones keep size and modification time but not inode or change time.
    // Comparing those would make every git status read the whole tree again.
    run(base, 'git', 'config', 'core.checkStat', 'minimal')
    run(base, 'git', 'config', 'core.trustctime', 'false')
    // Most of the bytes are images, so compressing them again only costs time.
    run(base, 'git', '-c', 'core.compression=0', 'add', '-A')
    const identity = [
      '-c',
      'user.name=eval',
      '-c',
      'user.email=eval@localhost',
      '-c',
      'commit.gpgsign=false',
    ]
    run(base, 'git', ...identity, 'commit', '-qm', 'Start')
    let found = ''
    try {
      found = run(base, 'git', 'grep', '-lIE', leak.source.replaceAll('\\/', '/'))
    } catch (error) {
      // Only a successful negative search can clear the workspace.
      if ((error as { status?: number }).status !== 1) throw error
    }
    if (found) throw Error('The agent workspace still mentions the evaluation:\n' + found)
    clone(join(repo, 'node_modules'), join(base, 'node_modules'))
    run(base, process.execPath, 'node_modules/typescript/bin/tsc', '-p', 'tsconfig.core.json')
    buildIndex?.()
    const added = overlay
      ? createHash('sha256')
          .update(readFileSync(join(root, 'overlay.patch')))
          .update(readFileSync(join(base, 'dist/core/api.json')))
          .digest('hex')
      : null
    const judge = join(root, 'judge')
    clone(base, judge)
    rmSync(join(judge, '.git'), { recursive: true })
    const target = join(judge, 'evals/capability')
    mkdirSync(target, { recursive: true })
    for (const name of judging) clone(join(repo, 'evals/capability', name), join(target, name))
    return { repo, root, commit, overlay: added, base, judge }
  } catch (error) {
    rmSync(root, { recursive: true, force: true })
    throw error
  }
}
export const closeLab = (lab: Lab) => rmSync(lab.root, { recursive: true, force: true })

/** One disposable directory per run, holding its own repository and home. */
export function openDesk(lab: Lab) {
  const root = mkdtempSync(join(lab.root, 'desk-'))
  const desk = { root, repo: join(root, 'horizon'), home: join(root, 'home'), tmp: join(root, 'tmp') }
  for (const path of [desk.home, desk.tmp]) mkdirSync(path, { recursive: true })
  clone(lab.base, desk.repo)
  return desk
}
export type Desk = ReturnType<typeof openDesk>
export const closeDesk = (desk: Desk) => rm(desk.root, { recursive: true, force: true })

export type Access = { reads?: string[]; writes: string[]; network?: boolean }
/** Later rules win, but only for the operation they name: a wildcard does not
 * reopen what a specific operation closed. The user's home, the original repository and temporary
 * files (including other runs) stay closed unless listed. Names remain visible
 * through metadata because path resolution needs it. */
export function sandboxProfile(repo: string, { reads = [], writes, network = false }: Access) {
  const paths = (list: string[]) =>
    [...new Set(list)].map((path) => `(subpath ${JSON.stringify(realpathSync(path))})`).join(' ')
  const node = dirname(dirname(realpathSync(process.execPath)))
  return [
    '(version 1)',
    '(allow default)',
    ...(network ? [] : ['(deny network*)']),
    '(deny file-write*)',
    `(deny file-read-data ${paths([homedir(), repo, '/private/tmp', tmpdir()])})`,
    `(allow file-read* file-read-data ${paths([node, ...reads])})`,
    `(allow file-read* file-read-data file-write* ${paths(writes)})`,
    '(allow file-write* (subpath "/dev"))',
  ].join('\n')
}

export type Command = {
  file: string
  args: string[]
  cwd: string
  env: Record<string, string>
  input?: string
}
export type Finished = {
  code: number | null
  timedOut: boolean
  ms: number
  stdout: string
  stderr: string
}

/** The whole process group dies at the time limit, so a stuck tool cannot
 * outlive its run. The environment is exactly what the caller lists. */
export function runSandboxed(profile: string, command: Command, seconds: number): Promise<Finished> {
  const { file, args, cwd, env, input = '' } = command
  return new Promise((resolve, reject) => {
    const started = performance.now()
    const child = spawn('/usr/bin/sandbox-exec', ['-p', profile, file, ...args], {
      cwd,
      env,
      detached: true,
    })
    const out: Buffer[] = [],
      err: Buffer[] = []
    let timedOut = false
    const kill = () => {
      try {
        process.kill(-child.pid!, 'SIGKILL')
      } catch {
        // The group has already exited.
      }
    }
    const timer = setTimeout(() => {
      timedOut = true
      kill()
    }, seconds * 1000)
    process.once('exit', kill)
    child.stdout.on('data', (data) => out.push(data))
    child.stderr.on('data', (data) => err.push(data))
    child.stdin.on('error', () => {})
    child.stdin.end(input)
    child.on('error', reject)
    child.on('close', (code) => {
      clearTimeout(timer)
      process.off('exit', kill)
      kill()
      const text = (data: Buffer[]) => Buffer.concat(data).toString('utf8')
      const ms = Math.round(performance.now() - started)
      resolve({ code, timedOut, ms, stdout: text(out), stderr: text(err) })
    })
  })
}

export function environment(desk: Pick<Desk, 'home' | 'tmp'>, passed: readonly string[] = []) {
  const env: Record<string, string> = {
    HOME: desk.home,
    TMPDIR: desk.tmp,
    PATH: [
      dirname(process.execPath),
      '/opt/homebrew/bin',
      '/usr/bin',
      '/bin',
      '/usr/sbin',
      '/sbin',
    ].join(':'),
    LANG: 'en_US.UTF-8',
  }
  for (const name of passed) if (process.env[name]) env[name] = process.env[name]
  return env
}

export function resolveBinary(name: string) {
  for (const folder of (process.env.PATH ?? '').split(':'))
    if (folder && existsSync(join(folder, name))) return realpathSync(join(folder, name))
  throw Error(name + ' is not installed')
}
