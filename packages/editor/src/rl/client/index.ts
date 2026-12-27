import { bridge } from './import'
import type { Report, DecisionRow } from '../records/types'
export { isDesktop, openFiles, openDesktop, verifyOffline, closeImport } from './import'

export type TimelineRow = Omit<DecisionRow, 'before' | 'event'> & {
  event: Pick<DecisionRow['event'], 'seed' | 'action'> & { point: { reward: number } }
}
export type SelectionReport = Report & {
  timeline?: TimelineRow[]
  advice?: { bundleId: string; ask: (key: string, signal: AbortSignal) => Promise<number> }
  detail?: (key: string, signal: AbortSignal) => Promise<DecisionRow>
}
export type Run = {
  id: string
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
type State = { runs: Run[]; owner: boolean; connected: boolean; skipped: number; error?: string }
type Summary = State & { instance: string; epoch: string; seq: number; revision: number }
type Receipt = { runId: string; status: string }
type Part<T> = { items: T[]; next: number | null; total: number; version: number }
export type Connection = {
  claim: (code: string) => Promise<void>
  start: () => Promise<string>
  command: (run: Run, op: 'pause' | 'resume' | 'stop') => Promise<void>
  select: (run: Run, listener: (r: Report) => void) => () => void
  close: () => void
}

export function connect(onChange: (s: State) => void): Connection {
  let csrf = '',
    closed = false,
    retries = 0,
    instance = '',
    revision = 0,
    epoch = '',
    last = -1
  let state: State = { runs: [], owner: false, connected: false, skipped: 0 }
  let socket: WebSocket | undefined, timer: number | undefined, unsubscribe: (() => void) | undefined
  let update: ((r: Run[]) => void) | undefined, release: (() => void) | undefined
  const publish = (next: Partial<State>) => {
    state = { ...state, ...next }
    if (!closed) onChange(state)
  }
  async function request<T>(path: string, body?: object, signal?: AbortSignal): Promise<T> {
    const { status, value } = await (async () => {
      if (bridge)
        return (await bridge.run({ kind: 'request', path, body, csrf })) as {
          status: number
          value: unknown
        }
      const res = await fetch('/rl/v1' + path, {
        method: body ? 'POST' : 'GET',
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'error',
        cache: 'no-store',
        headers: { 'content-type': 'application/json', 'x-rl-csrf': csrf },
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(5000)])
          : AbortSignal.timeout(5000),
      })
      if (!res.headers.get('content-type')?.includes('application/json'))
        throw Error('연결할 수 없습니다.')
      return { status: res.status, value: await res.json() }
    })()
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
    publish({ connected: false })
    if (!instance) return
    timer = window.setTimeout(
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
    publish({
      runs: message.runs,
      owner: message.owner,
      connected: true,
      error: undefined,
      skipped: state.skipped + message.skipped,
    })
    update?.(state.runs)
    const ack = { kind: 'ack', type: 'ack', epoch, seq: last }
    if (bridge) void bridge.run(ack).catch(disconnected)
    else if (socket?.readyState === 1) socket.send(JSON.stringify(ack))
  }
  async function open() {
    try {
      const session = await request<{ instance: string; csrf: string; major: number }>('/session')
      if (closed || session.major !== 1) return
      instance = session.instance
      csrf = session.csrf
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
  if (bridge || (location.protocol === 'http:' && location.hostname === '127.0.0.1')) void open()

  async function submit(args: object) {
    const commandId = crypto.randomUUID()
    const body = { ...args, commandId }
    try {
      return await request<Receipt>('/commands', body)
    } catch (err) {
      if ((err as { status?: number }).status) throw err
      // The response may be lost after a successful mutation. Reconcile first.
      try {
        return await request<Receipt>('/commands/' + commandId)
      } catch (lookup) {
        if ((lookup as { status?: number }).status !== 404) throw lookup
        return request<Receipt>('/commands', body)
      }
    }
  }
  function select(run: Run, show: (r: Report) => void) {
    release?.()
    let cached: SelectionReport | undefined,
      generation = -1,
      version = 0,
      loading = false,
      requested = run,
      alive = true
    const ctrl = new AbortController()
    const details = new Map<string, { row: DecisionRow; size: number }>()
    let bytes = 0
    async function detail(key: string, signal: AbortSignal) {
      const hit = details.get(key)
      if (hit) {
        details.delete(key)
        details.set(key, hit)
        return hit.row
      }
      const at = version,
        source = generation
      const result = await request<{ version: number; row: DecisionRow }>(
        '/runs/' +
          run.id +
          '/detail?attempt=' +
          encodeURIComponent(run.attemptId) +
          '&version=' +
          at +
          '&key=' +
          encodeURIComponent(key),
        undefined,
        AbortSignal.any([signal, ctrl.signal]),
      )
      if (
        !alive ||
        signal.aborted ||
        generation !== source ||
        result.version !== at ||
        result.row.key !== key
      )
        throw Error('만료된 조회')
      const size = new TextEncoder().encode(JSON.stringify(result.row)).byteLength
      details.set(key, { row: result.row, size })
      bytes += size
      while (bytes > 8 * 1024 * 1024 || details.size > 32) {
        const [old, item] = details.entries().next().value!
        bytes -= item.size
        details.delete(old)
      }
      return result.row
    }
    async function fetchLatest() {
      if (loading || !alive || !requested.version || requested.version === version) return
      loading = true
      const target = requested
      const path = '/runs/' + target.id
      const query = '?attempt=' + encodeURIComponent(run.attemptId) + '&version=' + target.version
      const get = <T>(section: string) => request<T>(path + section + query, undefined, ctrl.signal)
      async function pages<T>(section: string, previous: T[]) {
        const all = previous.slice()
        do {
          const page = await request<Part<T>>(
            path + section + query + '&summary=1&offset=' + all.length,
            undefined,
            ctrl.signal,
          )
          if (!alive || page.version !== target.version) throw Error('이전 요청')
          all.push(...page.items)
          if (page.next === null) return all
          if (page.next !== all.length || !page.items.length) throw Error('잘못된 페이지')
        } while (true)
      }
      try {
        type Model = { task: string; bundleId: string; specSha256: string }
        const { policy, ...header } = await get<Omit<Report, 'rows' | 'trainer'> & { policy?: Model }>(
          '/report',
        )
        const prior = generation === target.generation ? cached : undefined
        const [rows, trainer] = await Promise.all([
          pages('/rows', prior?.timeline ?? []),
          pages('/events', prior?.trainer ?? []),
        ])
        if (!alive || header.runId !== target.id || requested.generation !== target.generation) return
        if (!prior) {
          details.clear()
          bytes = 0
        }
        generation = target.generation
        version = target.version
        const advice = policy && {
          bundleId: policy.bundleId,
          async ask(key: string, signal: AbortSignal) {
            const at = target.version
            const requestId = crypto.randomUUID()
            const guard = AbortSignal.any([signal, ctrl.signal, AbortSignal.timeout(2000)])
            const answer = await request<
              Model & { requestId: string; key: string; version: number; action: number }
            >(
              '/advice',
              {
                requestId,
                runId: target.id,
                attemptId: target.attemptId,
                version: at,
                key,
                bundleId: policy.bundleId,
              },
              guard,
            )
            const input = details.get(key)?.row.before?.point
            if (
              !alive ||
              guard.aborted ||
              requested.version !== at ||
              requested.generation !== target.generation ||
              answer.key !== key ||
              answer.version !== at ||
              answer.requestId !== requestId ||
              answer.task !== policy.task ||
              answer.bundleId !== policy.bundleId ||
              answer.specSha256 !== policy.specSha256 ||
              !Number.isInteger(answer.action) ||
              input?.mask[answer.action] !== true
            )
              throw Error('현재 결정과 일치하지 않는 추천입니다.')
            return answer.action
          },
        }
        cached = { ...header, rows: [], timeline: rows, detail, trainer, advice }
        show(cached)
      } catch {
        if (alive && requested.version === target.version)
          publish({ error: '상세 조회가 끊겼습니다. 기록을 다시 선택하세요.' })
      } finally {
        loading = false
        if (alive && requested.version !== target.version) void fetchLatest()
      }
    }
    update = (runs) => {
      const current = runs.find((r) => r.id === run.id && r.attemptId === run.attemptId)
      if (current) {
        requested = current
        void fetchLatest()
      }
    }
    const dispose = () => {
      if (alive) {
        alive = false
        ctrl.abort()
        update = undefined
        release = undefined
      }
    }
    release = dispose
    void fetchLatest()
    return dispose
  }
  return {
    select,
    async claim(code) {
      await request('/claim', { code: code.trim() })
      publish({ owner: true })
    },
    async start() {
      return (await submit({ op: 'start', expectedRevision: revision, preset: 'spellimals-smoke' }))
        .runId
    },
    async command(run, op) {
      await submit({ op, runId: run.id, attemptId: run.attemptId, expectedRevision: run.revision })
    },
    close() {
      closed = true
      window.clearTimeout(timer)
      release?.()
      unsubscribe?.()
      socket?.close()
      if (bridge) void bridge.run({ kind: 'disconnect' }).catch(() => {})
    },
  }
}
