import { bridge as desktop, type Bridge } from './import'
import { readers } from './readers'
import type { Report, DecisionRow } from '../records/types'
export { isDesktop, createImport } from './import'

export type TimelineRow = Omit<DecisionRow, 'before' | 'event'> & {
  event: Pick<DecisionRow['event'], 'seed' | 'action'> & {
    point: { reward: number; ticks?: number; reason?: string }
  }
}
export type SelectionReport = Report & {
  timeline?: TimelineRow[]
  advice?: { bundleId: string; ask: (key: string, signal: AbortSignal) => Promise<number> }
  detail?: (key: string, signal: AbortSignal) => Promise<DecisionRow>
}
export type WorldFrame = {
  slot: string
  episode: number
  generation: number
  decision: number
  sequence: number
  scene: unknown
}
type FrameReply = {
  instance: string
  runId: string
  attemptId: string
  slot: string
  frame?: WorldFrame
}
export type Run = {
  worldView?: { kind: string; slots: string[] }
  id: string
  preset?: string
  attemptId: string
  phase: string
  revision: number
  version: number
  generation: number
  steps: number
  buffered: number
  updates: number
  pending?: string
  error?: string
  canControl: boolean
}
export type Preset = { id: string; title: string }
export type State = {
  instance?: string
  presets?: Preset[]
  runs: Run[]
  owner: boolean
  connected: boolean
  skipped: number
  error?: string
}
type Summary = State & { instance: string; epoch: string; seq: number; revision: number }
type Receipt = { runId: string; status: string }
export type Connection = {
  worldFrame?: (
    run: Run,
    slot: string,
    after: number,
    signal: AbortSignal,
  ) => Promise<WorldFrame | undefined>
  claim: (code: string) => Promise<void>
  start: (preset?: string) => Promise<string>
  command: (run: Run, op: 'pause' | 'resume' | 'stop') => Promise<void>
  select: (run: Run, listener: (r: SelectionReport) => void, invalidate?: () => void) => () => void
  close: () => void
}

// The editor session creates this connection on explicit attach. All active tools
// in the session share its stream, command receipts and scoped source readers.
export function connect(onChange: (s: State) => void, bridge: Bridge | undefined = desktop): Connection {
  let csrf = '',
    closed = false,
    retries = 0,
    instance = '',
    revision = 0,
    epoch = '',
    last = -1
  let presets: Preset[] = []
  let state: State = { runs: [], owner: false, connected: false, skipped: 0 }
  let socket: WebSocket | undefined,
    timer: ReturnType<typeof setTimeout> | undefined,
    unsubscribe: (() => void) | undefined
  const scope = new AbortController()
  const commands = new Map<string, Promise<Receipt>>()
  const publish = (next: Partial<State>) => {
    state = { ...state, ...next }
    if (!closed) onChange(state)
  }
  const sources = readers(request, () =>
    publish({ error: '상세 조회가 끊겼습니다. 기록을 다시 선택하세요.' }),
  )
  async function request<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
    const guard = AbortSignal.any([scope.signal, AbortSignal.timeout(5000), ...(signal ? [signal] : [])])
    guard.throwIfAborted()
    const { status, value } = await (async () => {
      if (bridge) {
        const requestId = crypto.randomUUID()
        const cancel = () => void bridge.run({ kind: 'cancel', requestId }).catch(() => {})
        guard.addEventListener('abort', cancel, { once: true })
        try {
          const result = await bridge.run({ kind: 'request', path, body, csrf, requestId })
          if (!result) throw Error('로컬 실행 관리자를 연결할 수 없습니다.')
          return result as { status: number; value: unknown }
        } finally {
          guard.removeEventListener('abort', cancel)
        }
      }
      const res = await fetch('/rl/v1' + path, {
        method: body ? 'POST' : 'GET',
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'error',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'x-rl-csrf': csrf },
        signal: guard,
      })
      if (!res.headers.get('content-type')?.includes('application/json'))
        throw Error('연결할 수 없습니다.')
      if (path.includes('/frame?')) {
        const size = Number(res.headers.get('content-length'))
        if (!Number.isSafeInteger(size) || size < 1 || size > 1048576) {
          await res.body?.cancel()
          throw Error('잘못된 관전 응답입니다.')
        }
      }
      return { status: res.status, value: await res.json() }
    })()
    guard.throwIfAborted()
    if (status >= 400)
      throw Object.assign(
        Error(
          status === 409
            ? '상태가 바뀌었습니다. 다시 확인하세요.'
            : status === 403
              ? '실행 권한이나 연결 코드를 확인하세요.'
              : '요청을 처리하지 못했습니다.',
        ),
        { status },
      )
    return value as T
  }
  function disconnected() {
    if (closed || timer !== undefined) return
    publish({
      connected: false,
      owner: false,
      presets: [],
      error: '로컬 실행 관리자에 연결되지 않았습니다.',
    })
    if (!instance) return
    timer = setTimeout(
      () => {
        timer = undefined
        void open()
      },
      Math.min(4000, 250 * 2 ** retries++),
    )
  }
  function receive(message: Summary | null) {
    if (!message) return disconnected()
    if (
      closed ||
      message.instance !== instance ||
      (epoch && message.epoch !== epoch) ||
      message.seq <= last
    )
      return
    epoch = message.epoch
    last = message.seq
    revision = message.revision
    retries = 0
    sources.update(message.runs)
    publish({
      instance,
      runs: message.runs,
      presets,
      owner: message.owner,
      connected: true,
      error: undefined,
      skipped: state.skipped + message.skipped,
    })
    if (closed) return
    const ack = { kind: 'ack', type: 'ack', epoch, seq: last }
    if (bridge) void bridge.run(ack).catch(disconnected)
    else if (socket?.readyState === 1) socket.send(JSON.stringify(ack))
  }
  async function open() {
    try {
      const session = await request<{
        instance: string
        csrf: string
        major: number
        presets?: Preset[]
      }>('/session')
      if (closed || session.major !== 1) return
      if (instance && instance !== session.instance) {
        sources.update([])
        publish({
          connected: false,
          owner: false,
          presets: [],
          runs: [],
          instance: session.instance,
          skipped: 0,
        })
      }
      if (closed) return
      instance = session.instance
      csrf = session.csrf
      presets = session.presets ?? []
      last = -1
      epoch = ''
      if (bridge) {
        unsubscribe?.()
        unsubscribe = bridge.subscribe((m) => receive(m as Summary | null))
        await bridge.run({ kind: 'stream' })
      } else {
        const ws = (socket = new WebSocket(location.origin.replace(/^http/, 'ws') + '/rl/v1/summary'))
        ws.onopen = () =>
          ws.send(
            JSON.stringify({
              type: 'subscribe',
              major: 1,
              minMinor: 0,
              maxMinor: 0,
              required: ['history'],
            }),
          )
        ws.onmessage = (e) => {
          if (socket === ws) receive(JSON.parse(e.data))
        }
        ws.onclose = () => {
          if (socket === ws) disconnected()
        }
      }
    } catch {
      disconnected()
    }
  }
  if (bridge || (globalThis.location?.protocol === 'http:' && location.hostname === '127.0.0.1'))
    void open()
  else queueMicrotask(disconnected)

  function submit(args: object) {
    if (!state.owner || !state.connected || closed) throw Error('관리자 연결과 소유 권한을 확인하세요.')
    const key = JSON.stringify([instance, args])
    const previous = commands.get(key)
    if (previous) return previous
    const pending = issue(args, instance).finally(() => commands.delete(key))
    commands.set(key, pending)
    return pending
  }
  async function issue(args: object, manager: string) {
    const commandId = crypto.randomUUID()
    const body = { ...args, commandId }
    try {
      return await request<Receipt>('/commands', body)
    } catch (err) {
      if (closed || manager !== instance || (err as { status?: number }).status) throw err
      // The response may be lost after a successful mutation. Reconcile first.
      try {
        return await request<Receipt>('/commands/' + commandId)
      } catch (lookup) {
        if (
          closed ||
          manager !== instance ||
          !state.connected ||
          !state.owner ||
          (lookup as { status?: number }).status !== 404
        )
          throw lookup
        return request<Receipt>('/commands', body)
      }
    }
  }
  return {
    async worldFrame(run, slot, after, signal) {
      const manager = instance,
        stream = epoch
      const supports = () =>
        !closed &&
        state.connected &&
        manager === instance &&
        stream === epoch &&
        state.runs.some(
          (r) =>
            r.id === run.id &&
            r.attemptId === run.attemptId &&
            r.worldView?.kind === run.worldView?.kind &&
            r.worldView?.slots.includes(slot),
        )
      signal.throwIfAborted()
      if (!supports() || !Number.isSafeInteger(after) || after < 0)
        throw Error('관전할 실행과 월드를 다시 선택하세요.')
      const path =
        '/runs/' +
        encodeURIComponent(run.id) +
        '/frame?attempt=' +
        encodeURIComponent(run.attemptId) +
        '&slot=' +
        encodeURIComponent(slot) +
        '&after=' +
        after
      const reply = await request<FrameReply>(path, undefined, signal)
      if (
        !supports() ||
        reply?.instance !== manager ||
        reply.runId !== run.id ||
        reply.attemptId !== run.attemptId ||
        reply.slot !== slot
      )
        throw Error('관전 대상이 변경됐습니다.')
      const { frame } = reply
      if (frame === undefined) return
      const positive = (value: number) => Number.isSafeInteger(value) && value > 0
      if (
        frame?.slot !== slot ||
        !positive(frame.sequence) ||
        frame.sequence <= after ||
        !positive(frame.episode) ||
        !positive(frame.generation) ||
        !Number.isSafeInteger(frame.decision) ||
        frame.decision < 0 ||
        !frame.scene ||
        typeof frame.scene !== 'object' ||
        Array.isArray(frame.scene)
      )
        throw Error('관전 프레임을 확인할 수 없습니다.')
      return frame
    },
    select(run, show, invalidate) {
      const current = state.runs.find((r) => r.id === run.id && r.attemptId === run.attemptId)
      if (closed || !current || current.generation !== run.generation) {
        invalidate?.()
        return () => {}
      }
      return sources.select(current, show, invalidate)
    },
    async claim(code) {
      if (!state.connected) throw Error('실행 관리자를 먼저 연결하세요.')
      const manager = instance
      await request('/claim', { code: code.trim() })
      if (!state.connected || instance !== manager) throw Error('관리자 연결이 변경됐습니다.')
      publish({ owner: true })
    },
    async start(preset = presets.length === 1 ? presets[0].id : undefined) {
      if (!preset || !presets.some((p) => p.id === preset)) throw Error('실행할 프리셋을 선택하세요.')
      return (await submit({ op: 'start', expectedRevision: revision, preset })).runId
    },
    async command(run, op) {
      const current = state.runs.find((r) => r.id === run.id && r.attemptId === run.attemptId)
      if (!current?.canControl || current.pending || current.revision !== run.revision)
        throw Error('실행 대상이 바뀌었습니다. 다시 확인하세요.')
      await submit({ op, runId: run.id, attemptId: run.attemptId, expectedRevision: run.revision })
    },
    close() {
      if (closed) return
      closed = true
      clearTimeout(timer)
      sources.close()
      commands.clear()
      scope.abort()
      unsubscribe?.()
      socket?.close()
      if (bridge) void bridge.run({ kind: 'disconnect' }).catch(() => {})
    },
  }
}
