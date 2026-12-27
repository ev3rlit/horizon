import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { z } from 'zod'
import { type Files, submissions } from '../../submissions.js'
import { limits, publicTask, solutionFile, type Task } from '../tasks.js'
import { compile, type Copy } from './build.mts'
import { selfTest } from './judge.mts'
import { windowTokens } from './codex.mts'

const operations = z.object({
  op: z.enum(['list', 'search', 'read', 'cli', 'write', 'remove', 'check', 'test', 'finish']),
  path: z.string().max(500).optional(),
  query: z.string().min(1).max(512).optional(),
  args: z.array(z.string().max(1024)).max(30).optional(),
  text: z.string().max(500_000).optional(),
  line: z.number().int().positive().optional(),
  count: z.number().int().positive().max(500).optional(),
  offset: z.number().int().nonnegative().optional(),
})
export type Action = z.infer<typeof operations>
export function parse(text: string | null) {
  try {
    return z
      .object({ actions: z.array(operations).min(1).max(16) })
      .parse(JSON.parse((text ?? '').trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))).actions
  } catch {
    return []
  }
}

const manual = `Everlight 프로젝트에서 아래 과제를 독립적으로 수행하세요. 과제와 starter는 처음부터 끝까지 동일합니다.
호스트가 실행할 행동만 {"actions":[...]} JSON 한 개로 답하세요. 다른 도구 호출·셸·웹·설명은 실행되지 않습니다.
한 응답에 1~16개 행동을 순서대로 처리합니다. 다음 요청에 해당 행동과 관측 결과를 제공합니다. 작업이 끝나면 finish를 보내세요.
- {"op":"list","path":"상대 경로 접두어","query":"파일명 부분 문자열"} 파일 목록. 두 조건은 선택 사항입니다.
- {"op":"search","query":"문자열","path":"경로 접두어"} 대소문자를 구별하지 않는 본문 검색. path 생략 시 소스와 문서에서 찾습니다.
- {"op":"read","path":"파일","line":1,"count":160} 줄 번호는 1부터 시작합니다. 목록·검색도 line과 count를 받습니다. 최대 500줄입니다.
- {"op":"cli","args":["--help"]} 프로젝트에 제공된 everlight 읽기 전용 CLI입니다. 실행 파일을 제외한 인자를 문자열 배열로 씁니다. 조회와 도움말만 허용합니다.
- {"op":"write","path":"solution/파일","text":"파일의 전체 내용"} 또는 {"op":"remove","path":"solution/파일"}. 제출 루트는 프로젝트 바로 아래입니다. 파일명은 영숫자, _, - 조합입니다.
- {"op":"check"} 제출한 JSON 구문과 과제 진입 파일의 TypeScript 번들 빌드를 확인합니다. 타입 검사나 실행은 하지 않습니다.
- {"op":"test"} 직접 쓴 solution/test.ts의 export function test()를 격리 실행하여 반환한 JSON 값을 받습니다. 파일 접근, Node 모듈, 외부 통신은 없습니다. 공개 모듈과 상대 경로 정적 import를 사용할 수 있습니다.
- {"op":"finish"} 작성된 파일 전체를 최종 제출합니다. 이 뒤에는 행동이 없습니다.
각 관측은 14000자 단위로 잘리므로 원래 행동에 offset(문자 인덱스)을 추가하면 뒤를 읽을 수 있습니다. 오래된 관측은 생략될 수 있습니다.
claims.json은 객체이며 각 needs에 대응하는 주장을 claims 배열에 넣습니다. value는 참·거짓이면 JSON boolean, 미확인일 때 "unknown"입니다. 각 refs는 파일#심볼 문자열의 배열입니다.
제한에 도달하기 전에 직접 제출하세요. 남은 시간과 다음 요청에 필요한 보수적 예약량을 확인하세요. `
export type Exchange = { action: Action | null; response: string }
export function prompt(task: Task, log: Exchange[], ms: number, spent: number) {
  let history = ''
  for (const pair of log.toReversed()) {
    const item = JSON.stringify(pair) + '\n'
    if (Buffer.byteLength(item + history) > 165_000) break
    history = item + history
  }
  return [
    manual,
    JSON.stringify(publicTask(task)),
    '이전 행동과 관측 (오래된 순)',
    history,
    JSON.stringify({
      remainingMs: limits.wallMs - ms,
      remainingTokens: limits.tokens - spent,
      requiredBeforeEachRequest: windowTokens,
    }),
    '다음 actions JSON만 응답하세요.',
  ].join('\n')
}

const start = new Set(['get', 'describe', 'find'])
const resources = new Set(['api', 'guide', 'guides', 'function', 'functions', 'example', 'examples'])
const options = new Set([
  '--help',
  '-h',
  '--json',
  '--read-only',
  '--kind',
  '--module',
  '--api',
  '--limit',
  '--offset',
])
export function cli(copy: Copy, args: string[], timeout: number, reference = false) {
  if (
    !(args.length === 1 && ['-h', '--help', 'help'].includes(args[0])) &&
    !(start.has(args[0]) && (resources.has(args[1]) || args[1] === '--help')) &&
    !(args[0] === 'help' && start.has(args[1]) && (!args[2] || resources.has(args[2])))
  )
    throw Error('Only read-only reference queries and help are available')
  if (args.some((a) => a.includes('\0') || (a.startsWith('-') && !options.has(a.split('=')[0]))))
    throw Error('Unsupported option')
  const flags = args.includes('--read-only') ? [] : ['--read-only']
  const result = spawnSync(
    process.execPath,
    [
      '--permission',
      '--allow-fs-read=' + copy.root,
      'artifacts/cli/dist/everlight.mjs',
      ...args,
      ...flags,
      '--request-id',
      reference ? 'public' : 'trial',
    ],
    {
      cwd: copy.root,
      timeout,
      env: { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', HOME: copy.root, TMPDIR: copy.root },
      encoding: 'utf8',
      maxBuffer: 24 * 1024 * 1024,
      killSignal: 'SIGKILL',
    },
  )
  if (result.error) throw Error('Query did not complete')
  const raw = result.stdout + result.stderr
  return {
    text: raw.replaceAll(copy.root, reference ? '<root>' : '.'),
    bytes: Buffer.byteLength(raw),
    status: result.status,
  }
}
const related = {
  T1: /\bpassage\b|rendering\/water\/(?:shore|stage)/i,
  T2: /rendering\/water\/(?:shore|calm|stage)/i,
  T3: /deskwar\/(?:gather|battle\.ts)/i,
}
export function workspace(task: Task, copy: Copy, space: ReturnType<typeof submissions>) {
  const files: Files = new Map()
  const paths = Object.keys(copy.files)
  const values = (path: string) => {
    if (files.has(path)) return files.get(path)!.toString()
    if (!Object.hasOwn(copy.files, path)) throw Error('No such public file')
    return readFileSync(join(copy.root, path), 'utf8')
  }
  function retrieve(action: Action) {
    const { op, path = '', query, line = 1, count = 160 } = action
    const skip = line - 1
    if (op === 'read')
      return values(path)
        .split('\n')
        .slice(skip, skip + count)
        .map((s, i) => line + i + ' ' + s)
        .join('\n')
    const rows: string[] = []
    const term = query?.toLowerCase()
    if (op === 'search' && !term) throw Error('Expected a search string')
    for (const name of [...paths, ...files.keys()].sort()) {
      if (!name.startsWith(path)) continue
      if (op === 'list') {
        if (!term || name.toLowerCase().includes(term)) rows.push(name)
      } else {
        if (!path && /^(?:node_modules|dist|artifacts)\//.test(name)) continue
        for (const [n, s] of values(name).split('\n').entries()) {
          const i = s.toLowerCase().indexOf(term!)
          if (i !== -1) rows.push(name + ':' + (n + 1) + ' ' + s.slice(Math.max(0, i - 160), i + 320))
          if (rows.length >= skip + count) break
        }
      }
      if (rows.length >= skip + count) break
    }
    return rows.slice(skip, skip + count).join('\n') || '(empty)'
  }
  async function observe(action: Action, remaining: number) {
    const { op, path = '', offset = 0 } = action
    let rawBytes: number | null = null
    let status: number | null = null
    let accessed: string | null = null
    let raw: string
    try {
      if (op === 'cli') {
        const result = cli(copy, action.args ?? [], Math.max(1, Math.min(25_000, remaining)))
        raw = result.text
        rawBytes = result.bytes
        status = result.status
      } else if (op === 'list' || op === 'read' || op === 'search') {
        raw = retrieve(action)
        if (op === 'read' && Object.hasOwn(copy.files, path)) accessed = path
      } else if (op === 'write' || op === 'remove') {
        if (!solutionFile(path) || (op === 'write' && action.text === undefined))
          throw Error('Invalid solution file or content')
        const writer = space.writer()
        try {
          const value = op === 'write' ? action.text! : null
          writer.edit(path, value)
          if (value === null) files.delete(path)
          else files.set(path, Buffer.from(value))
        } finally {
          writer.close()
        }
        raw = op === 'write' ? 'written' : 'removed'
      } else if (op === 'test') {
        raw = JSON.stringify(await selfTest(copy, files, Math.min(12_000, remaining))) ?? 'undefined'
      } else if (op === 'check') {
        const answer = files.get('solution/claims.json')
        if (answer) JSON.parse(answer.toString())
        if (task !== 'T1') await compile(task, copy, files)
        raw = JSON.stringify({
          json: answer ? 'parsed' : 'absent',
          bundle: task === 'T1' ? 'not applicable' : 'compiled',
        })
      } else throw Error('Expected an action')
    } catch (error) {
      raw =
        'Error: ' +
        String(error)
          .replaceAll(process.cwd(), '.')
          .replaceAll(copy.root, '.')
          .replaceAll(/(?:\.\/)?evals\/[^\s]+/g, '<host>')
          .replaceAll(/(?:file:\/\/)?\/(?:Users|private|var|tmp)\/\S+/g, '<private>')
    }
    const response =
      raw.slice(offset, offset + 14000) +
      (raw.length > offset + 14000 ? '\n[more offset=' + (offset + 14000) + ']' : '')
    const match =
      op === 'read' || op === 'search' || (op === 'cli' && status === 0) || op === 'list'
        ? (((accessed ?? '') + '\n' + response).match(related[task])?.[0] ?? null)
        : null
    return { action, response, accessed, match, rawBytes, status, bytes: Buffer.byteLength(response) }
  }
  return { observe }
}
