import { execFileSync } from 'node:child_process'
import {
  closeSync,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const lockFile = join(tmpdir(), 'everlight-execution-gpu.lock')
const listProcesses = () => execFileSync('ps', ['-ax', '-o', 'pid=,args='], { encoding: 'utf8' })

/** Reserve the device before bundling or opening a browser. A stale lock needs human review. */
export async function withGpuLock<T>(
  work: () => Promise<T>,
  { path = lockFile, processes = listProcesses } = {},
) {
  let fd: number
  try {
    fd = openSync(path, 'wx', 0o600)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    let owner = 'unknown'
    try {
      const stat = lstatSync(path)
      if (stat.isFile() && stat.size <= 1024) owner = readFileSync(path, 'utf8').trim() || owner
    } catch {
      // Even an unreadable lock is held.
    }
    throw Error('GPU lock is held by ' + owner + ' at ' + path, { cause: error })
  }
  try {
    writeFileSync(fd, JSON.stringify({ pid: process.pid, started: new Date().toISOString() }))
    for (const line of processes().split('\n')) {
      const match = /^\s*(\d+)\s+(.+)$/.exec(line)
      if (!match || [process.pid, process.ppid].includes(Number(match[1]))) continue
      const command = match[2]
      if (
        /^(?:\S*\/)?node\s+.*(?:tests\/gpu\/|tools\/render\.ts)/.test(command) ||
        /^[^;]*?(?:chrome|chromium)[^;]*? --headless/i.test(command)
      )
        throw Error('A GPU test or headless browser is already in use, pid ' + match[1])
    }
    return await work()
  } finally {
    try {
      const held = fstatSync(fd)
      const current = lstatSync(path, { throwIfNoEntry: false })
      if (current && current.dev === held.dev && current.ino === held.ino) unlinkSync(path)
    } finally {
      closeSync(fd)
    }
  }
}

/** No retries: the caller closes its own browser as soon as this deadline fails. */
export async function within<T>(label: string, milliseconds: number, work: () => Promise<T>) {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(Error(label + ' exceeded ' + milliseconds + ' ms')),
          milliseconds,
        )
      }),
      work(),
    ])
  } finally {
    clearTimeout(timer)
  }
}
