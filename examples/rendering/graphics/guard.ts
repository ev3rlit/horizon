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

const shared = join(tmpdir(), 'everlight-execution-gpu.lock')

/** Do not print other sessions' arguments. No stale-owner override. */
export function competingPids(
  processes = execFileSync('ps', ['-ax', '-o', 'pid=,args='], { encoding: 'utf8' }),
) {
  return processes.split('\n').flatMap((line) => {
    const [, pid, args] = line.match(/^\s*(\d+)\s+(.+)$/) ?? []
    if (!args || Number(pid) === process.pid) return []
    const headless = /(?:chrom(e|ium)|headless[_ -]shell).*--headless/i.test(args)
    const recordingOnly =
      /graphics\/run\.ts\s+(?:compare|cross|prior|freeze)(?:\s|$)/.test(args) ||
      /execution\/measure\/(?:dependencies\.ts(?:\s|$)|run\.ts\s+(?:record|cells|mock)(?:\s|$))/.test(
        args,
      )
    const rendering =
      !recordingOnly &&
      /(?:^|\/)(?:node|bun)\s/.test(args) &&
      /(?:tests\/gpu\/|tools\/render\.ts|execution\/measure\/|graphics\/(?:recovery\/)?run\.ts|gpu-page|gpu-guard|bench:execution)/.test(
        args,
      )
    return headless || rendering ? [Number(pid)] : []
  })
}

/** A conflict fails before browser setup. Only remove our own inode after the browser exits. */
export async function exclusive<T>(run: () => Promise<T>, path = shared, peers = competingPids) {
  let fd: number
  try {
    fd = openSync(path, 'wx', 0o600)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
    throw Error('GPU occupied ' + readFileSync(path, 'utf8').slice(0, 256))
  }
  try {
    writeFileSync(
      fd,
      JSON.stringify({ pid: process.pid, started: new Date().toISOString(), job: 'graphics-v1-04' }),
    )
    const busy = peers()
    if (busy.length) throw Error('Other renderers active ' + busy.join(','))
    return await run()
  } finally {
    const own = fstatSync(fd)
    closeSync(fd)
    const current = lstatSync(path, { throwIfNoEntry: false })
    if (current && current.ino === own.ino && current.dev === own.dev) unlinkSync(path)
  }
}

export const limits = { small: 25000, scene: 55000, frame: 15000 } as const

/** The host enforces the deadline, even when a synchronous driver call blocks the page. */
export async function bounded<T>(name: string, work: () => Promise<T>, ms: number = limits.frame) {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      new Promise<never>((_, fail) => {
        timer = setTimeout(() => fail(Error(name + ' timed out after ' + ms + ' ms')), ms)
      }),
      work(),
    ])
  } finally {
    clearTimeout(timer)
  }
}
