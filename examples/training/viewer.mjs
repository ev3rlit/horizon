// Both the local editor and the command line read the exact same committed frames.
const numeric = ['generation', 'episode', 'decision', 'tick', 'request', 'limit', 'offset']
export const fields = ['match', 'world', 'session', 'slot', ...numeric]

function filters(input) {
  const query = { limit: 32, offset: 0 }
  for (const [k, v] of Object.entries(input)) {
    if (!fields.includes(k)) throw Error('알 수 없는 필터 ' + k)
    if (v === '') continue
    if (numeric.includes(k)) {
      if (!/^\d+$/.test(String(v)) || !Number.isSafeInteger(Number(v)))
        throw Error('정수가 필요합니다 · ' + k)
      query[k] = Number(v)
    } else if (typeof v === 'string') query[k] = v
    else throw Error('문자열이 필요합니다 · ' + k)
  }
  if (query.limit < 1 || query.limit > 128) throw RangeError('조회 범위는 1~128행입니다.')
  return query
}

/** Find bounded pages in a local experiment or gRPC trace, preserving event order. */
export function inspect(report, input = {}) {
  const q = filters(input)
  if (!Array.isArray(report?.matches) && !Array.isArray(report?.trace))
    throw Error('경기 또는 gRPC 기록이 필요합니다.')
  const rows = []
  const pairs = new Map((report.pairs ?? []).map((p) => [p.candidate, p]))
  let total = 0
  function visit(frame, source, previous) {
    const t = frame?.token
    if (
      !t ||
      !Number.isSafeInteger(frame.tick) ||
      !Number.isSafeInteger(frame.ticks) ||
      !Array.isArray(frame.events) ||
      !frame.rewards
    )
      throw Error('결정 기록이 올바르지 않습니다.')
    for (const key of ['match', 'session', 'request', 'slot'])
      if (q[key] !== undefined && q[key] !== source[key]) return
    for (const key of ['world', 'generation', 'episode', 'decision'])
      if (q[key] !== undefined && q[key] !== t[key]) return
    // A completed frame owns its end tick. Tick zero belongs to the start frame alone.
    if (
      q.tick !== undefined &&
      (frame.ticks === 0
        ? q.tick !== frame.tick
        : q.tick <= frame.tick - frame.ticks || q.tick > frame.tick)
    )
      return
    if (total++ >= q.offset && rows.length < q.limit) {
      const pair = pairs.get(source.match)
      const row = { ...source, frame }
      const prev = previous?.token
      // The input was selected on the previous mask. Never borrow it from a
      // different episode, reused world, or a gap in sampled diagnostics.
      if (
        prev &&
        prev.world === t.world &&
        prev.generation === t.generation &&
        prev.episode === t.episode &&
        prev.decision + 1 === t.decision &&
        previous.tick === frame.tick - frame.ticks
      )
        row.before = { token: prev, views: previous.views }
      if (pair?.first?.decision === t.decision) row.difference = { base: pair.base, first: pair.first }
      rows.push(row)
    }
  }
  for (const m of report.matches ?? []) {
    if (typeof m.id !== 'string' || !Array.isArray(m.frames))
      throw Error('경기 ID와 결정 목록이 필요합니다.')
    m.frames.forEach((frame, i) => visit(frame, { match: m.id }, m.frames[i - 1]))
  }
  // Local diagnostic samples repeat committed frames in matches.
  const last = new Map()
  for (const { frame, session, request, slot } of report.trace ?? []) {
    if (session === undefined && report.matches) continue
    const lane = JSON.stringify([session, slot])
    visit(frame, { session, request, slot }, last.get(lane))
    last.set(lane, frame)
  }
  return { total, clipped: rows.length < total, rows }
}

const display = (v) => (typeof v === 'number' ? String(Number(v.toPrecision(12))) : JSON.stringify(v))
const reason = {
  initial: '초기화',
  decision: '진행 중',
  blue: '청팀 승리',
  red: '적팀 승리',
  draw: '무승부',
  limit: '수집 제한',
}
const skills = ['대기', '공격', '대시']
const kind = { hit: '적중', cast: '시전', rejected: '거절', contact: '접촉', end: '종료' }
const side = { blue: '청팀', red: '적팀' }
const node = (tag, value) => {
  const el = document.createElement(tag)
  el.textContent = value
  return el
}

async function mount() {
  const el = (id) => document.getElementById(id)
  const form = el('filters')
  let report,
    offset = 0
  const start = filters(Object.fromEntries(new URLSearchParams(location.search)))
  offset = start.offset
  for (const [k, v] of Object.entries(start)) if (form.elements[k]) form.elements[k].value = v
  const query = () => ({ ...Object.fromEntries(new FormData(form)), offset })
  function show(row) {
    const f = row.frame
    const { world, generation, episode, decision } = f.token
    el('identity').textContent = [
      row.match ?? row.session,
      row.slot,
      row.request !== undefined ? 'RPC ' + row.request : null,
      row.match === world ? null : world,
      '세대 ' + generation,
      '에피소드 ' + episode,
    ]
      .filter(Boolean)
      .join('  /  ')
    el('title').textContent = '결정 ' + decision
    el('time').textContent =
      (reason[f.reason] ?? f.reason) + ' · ' + f.tick + '틱 · ' + f.atUs.toLocaleString() + ' µs'
    const diff = row.difference
    el('diff').hidden = !diff
    if (diff) {
      const { field, before, after } = diff.first
      el('diff').textContent =
        '첫 차이 · ' + diff.base + ' 대비 ' + field + '  ' + display(before) + ' → ' + display(after)
    }
    el('teams').replaceChildren()
    for (const s of ['blue', 'red']) {
      const block = node('section', '')
      block.className = s
      const action = f.input?.actions[s]
      block.append(
        node('h3', side[s] + '  ·  ' + (action ? skills[action.skill] : '입력 전')),
        node('strong', display(f.rewards[s])),
        node('small', '보상   /   체력 ' + f.state[s].hp + '   /   에너지 ' + f.state[s].energy),
      )
      el('teams').append(block)
    }
    el('events').replaceChildren()
    if (!f.events.length) el('events').append(node('li', '이 구간에 확정된 사건이 없습니다.'))
    for (const e of f.events) {
      const line = node('li', '')
      if (e.tick === Number(form.elements.tick.value) && form.elements.tick.value)
        line.className = 'focus'
      line.append(
        node('time', e.tick + '틱'),
        node('b', kind[e.kind] ?? e.kind),
        node(
          'span',
          side[e.source] +
            ' → ' +
            side[e.target] +
            ' · ' +
            skills[e.skill] +
            (e.amount ? ' ' + display(e.amount) : '') +
            (e.reason ? ' · ' + e.reason : ''),
        ),
        node('code', e.id),
      )
      el('events').append(line)
    }
    el('raw').textContent = JSON.stringify(row, null, 2)
    el('details').hidden = false
  }
  function clear() {
    el('details').hidden = true
    el('list').replaceChildren()
    el('previous').disabled = el('next').disabled = true
  }
  function fail(error) {
    clear()
    el('count').textContent = error.message
  }
  function render() {
    clear()
    try {
      const params = query()
      const { total, rows } = inspect(report, params)
      el('count').textContent = rows.length
        ? offset + 1 + '–' + (offset + rows.length) + ' / ' + total + '건'
        : '일치하는 기록이 없습니다.'
      el('previous').disabled = !offset
      el('next').disabled = offset + rows.length >= total
      const buttons = rows.map((row) => {
        const { frame: f } = row
        const button = node('button', '')
        button.append(
          node('small', row.match ?? row.slot + ' · RPC ' + row.request),
          node('span', '결정 ' + f.token.decision + ' · ' + f.tick + '틱'),
          node('small', f.token.world + ' · ' + f.events.length + '건'),
        )
        button.onclick = () => {
          for (const b of buttons) b.setAttribute('aria-pressed', String(b === button))
          show(row)
        }
        return button
      })
      el('list').append(...buttons)
      buttons[0]?.click()
    } catch (error) {
      fail(error)
    }
  }
  function loadPairs() {
    const menu = el('pairs')
    menu.replaceChildren(new Option('첫 차이로 이동…', ''))
    for (const pair of report.pairs ?? [])
      if (pair.first) {
        menu.append(
          new Option(
            pair.candidate + ' · 결정 ' + pair.first.decision + ' · ' + pair.first.field,
            pair.candidate,
          ),
        )
      }
    menu.hidden = menu.options.length === 1
  }
  el('pairs').onchange = (event) => {
    const pair = report.pairs.find((p) => p.candidate === event.target.value)
    if (!pair) return
    form.reset()
    form.elements.match.value = pair.candidate
    form.elements.decision.value = pair.first.decision
    event.target.value = ''
  }
  form.onsubmit = (event) => {
    event.preventDefault()
    offset = 0
    render()
  }
  form.onreset = () => {
    offset = 0
    queueMicrotask(render)
  }
  for (const [name, direction] of [
    ['next', 1],
    ['previous', -1],
  ])
    el(name).onclick = () => {
      offset = Math.max(0, offset + direction * filters(query()).limit)
      render()
    }
  el('file').onchange = async (event) => {
    const file = event.target.files[0]
    if (!file) return
    try {
      report = JSON.parse(await file.text())
      loadPairs()
      form.reset()
    } catch (error) {
      fail(error)
    }
  }
  report = await (await fetch('/report.json')).json()
  loadPairs()
  render()
}
if (typeof document !== 'undefined')
  mount().catch((error) => {
    document.getElementById('count').textContent = error.message
  })
