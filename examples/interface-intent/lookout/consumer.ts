import { Screen, type UINode } from 'everlight-engine/ui'
import { createCueReceiver, projectMarkers, type CueChannel } from 'everlight-engine/interface'
import { z } from 'zod'
import { mountValley } from './scene.js'

// A consumer owns the layout, never the player's identity, snapshots or approval tickets.
const layout = z.strictObject({
  version: z.literal(1),
  panel: z.literal('comparison'),
  widget: z.enum(['meter', 'number']),
  reverse: z.boolean(),
  behind: z.boolean(),
  muted: z.boolean(),
  reducedMotion: z.boolean(),
})
type Layout = z.infer<typeof layout>
type Unit = {
  id: string
  name: string
  slot: number
  target: string
  basis: string
  hp: number
  maxHp: number
  ratio: number
}
type Report = {
  units: Unit[]
  comparison?: {
    id: string
    basis: string
    goal: number
    throughUs: number
    potions: number
    mana: number
    allowed: boolean
    applied: boolean
    spent: number
    selected?: string
    rows: { id: string; hp: number; reason?: string; potions: number; mana: number }[]
  }
}
export type LookoutClient = {
  read(reverse: boolean): Report
  execute(basis: string): Promise<boolean>
  observeOnly(): void
  onInvalidate(clear: () => void): () => void
}

type Widget = (unit: Unit) => UINode
const widgets: Record<Layout['widget'], Widget> = {
  meter: ({ hp, maxHp }) => ({
    kind: 'progress',
    id: 'healthView',
    label: '현재 체력',
    value: hp,
    max: maxHp,
  }),
  number: ({ hp, maxHp }) => ({ kind: 'text', id: 'healthView', value: hp + ' / ' + maxHp }),
}
const key = 'everlight.lookout.v1'
const byId = (id: string) => document.getElementById(id)!
const button = (id: string) => byId(id) as HTMLButtonElement
const field = (id: string) => byId(id) as HTMLInputElement
function text(parent: HTMLElement, tag: string, value: string) {
  const e = document.createElement(tag)
  e.textContent = value
  parent.append(e)
  return e
}
function identify(e: HTMLElement, unit: Unit) {
  e.dataset.id = unit.id
  e.dataset.basis = unit.basis
  e.dataset.target = unit.target
  e.dataset.slot = String(unit.slot)
}
const labels = ['정찰병', '파인', '게일']
const icons = {
  potion: 'M9 3h6M10 3v6a7 7 0 1 0 4 0V3M6 14h12M9 17h1',
  spell: 'M14 2 4 14h7l-1 8 10-13h-7Z',
}
function icon(method: string) {
  const ns = 'http://www.w3.org/2000/svg'
  const e = document.createElementNS(ns, 'svg')
  e.setAttribute('viewBox', '0 0 24 24')
  e.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', method === 'potion' ? icons.potion : icons.spell)
  e.append(path)
  return e
}

/** A custom panel composed entirely from published UI and Interface modules. */
export function mountLookout(client: LookoutClient) {
  let prefs: Layout = {
    version: 1,
    panel: 'comparison',
    widget: 'meter',
    reverse: false,
    behind: false,
    muted: true,
    reducedMotion: true,
  }
  const screen = new Screen()
  const valley = mountValley(document.querySelector('canvas')!)
  const receive = createCueReceiver()
  const scene = byId('scene'),
    use = button('use'),
    caption = byId('caption'),
    announce = byId('announce')
  let selected: string | undefined
  let epoch = 0,
    pending = false,
    disposed = false
  let sound: AudioContext | undefined
  let drawn = ''
  let camera = ''
  let projection: ReturnType<typeof valley.render>
  let delivery: { scope: string; key: string; epoch: number } | undefined
  function notify() {
    const cue = delivery
    if (!cue) return
    const message = '회복 완료 · 물약 1병을 사용했습니다.'
    const send = (channel: CueChannel) => {
      if (channel === 'caption') caption.textContent = message
      if (channel === 'speech') announce.textContent = message
      if (channel === 'flash') scene.animate([{ opacity: 0.68 }, { opacity: 1 }], { duration: 220 })
      if (channel === 'sound') {
        const ctx = (sound ??= new AudioContext())
        if (ctx.state !== 'running') return false
        const tone = ctx.createOscillator(),
          gain = ctx.createGain()
        tone.frequency.value = 660
        gain.gain.setValueAtTime(0.035, ctx.currentTime)
        gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.12)
        tone.connect(gain).connect(ctx.destination)
        tone.start()
        tone.stop(ctx.currentTime + 0.13)
      }
      return true
    }
    receive(cue.scope, cue.key, prefs, () => !disposed && cue.epoch === epoch, send)
  }
  async function submit(unit: Unit) {
    const from = epoch
    if (pending || disposed) return
    pending = true
    use.disabled = true
    if (!prefs.muted) {
      try {
        sound ??= new AudioContext()
        void sound.resume()
      } catch {
        /* Captions remain available. */
      }
    }
    try {
      const ok = await client.execute(unit.basis)
      if (from !== epoch || disposed) return
      if (ok) delivery = { scope: unit.id, key: unit.basis, epoch }
      else byId('notice').textContent = '계획을 다시 확인하세요.'
    } finally {
      if (from === epoch && !disposed) {
        pending = false
        draw()
      }
    }
  }
  function select(unit: Unit, from: number) {
    if (disposed || from !== epoch) return
    selected = unit.id
    draw()
    byId('name').focus({ preventScroll: true })
  }
  function draw() {
    if (disposed) return
    const from = epoch
    const { units, comparison } = client.read(prefs.reverse)
    const unit = units.find((u) => u.id === selected) ?? units[0]
    const width = scene.clientWidth,
      height = scene.clientHeight
    const slots = units.map((u) => u.slot)
    const frameKey = JSON.stringify([width, height, prefs.behind, slots])
    if (camera !== frameKey) {
      projection = valley.render(width, height, prefs.behind, slots)
      camera = frameKey
    }
    const frame = projectMarkers(
      units.map((u) => ({ ...u, clip: projection.get(u.slot)! })),
      { left: 0, top: 0, width, height },
    )
    byId('summary').textContent =
      '정찰대 ' + frame.total + '명   /   체력 20% 미만 ' + frame.below + '명'
    byId('facing').textContent = prefs.behind ? 'S · 남쪽' : 'N · 북쪽'
    // Keep native focus across a widget swap or resize, but never reuse a button
    // for a different observation. Invalidation removes every button before draw.
    const markers = byId('markers')
    for (const [index, command] of frame.commands.entries()) {
      const member = units.find((u) => u.id === command.id)!
      const previous = markers.children.item(index) as HTMLButtonElement | null
      let e = previous
      if (
        !e ||
        e.dataset.id !== command.id ||
        e.dataset.target !== command.target ||
        e.dataset.basis !== command.basis
      ) {
        e = document.createElement('button')
        identify(e, member)
        e.className = 'marker'
        e.setAttribute('aria-label', labels[member.slot] + ' 위치, 체력 ' + member.hp)
        text(e, 'span', labels[member.slot])
        text(e, 'b', Math.round(command.ratio * 100) + '%')
        e.onclick = () => {
          if (e?.isConnected) select(member, from)
        }
        if (previous) previous.replaceWith(e)
        else markers.append(e)
      }
      e.style.left = command.x + 'px'
      e.style.top = command.y + 'px'
      e.setAttribute('aria-pressed', String(member === unit))
    }
    while (markers.childElementCount > frame.commands.length) markers.lastElementChild!.remove()
    // Preserve the focused roster button on resize or a change of health presentation.
    const next = JSON.stringify([units, unit?.id, epoch])
    if (next !== drawn) {
      drawn = next
      byId('roster').replaceChildren(
        ...units.map((u) => {
          const e = document.createElement('button')
          identify(e, u)
          e.setAttribute('aria-pressed', String(u === unit))
          text(e, 'span', labels[u.slot])
          text(e, 'b', u.hp + ' / ' + u.maxHp)
          e.style.setProperty('--ratio', 100 * u.ratio + '%')
          e.onclick = () => {
            if (e.isConnected) select(u, from)
          }
          return e
        }),
      )
    }
    byId('turn').setAttribute('aria-pressed', String(prefs.behind))
    byId('turn').textContent = prefs.behind ? '정면으로' : '뒤돌아보기'
    byId('variant').setAttribute('aria-pressed', String(prefs.widget === 'number'))
    byId('variant').textContent = prefs.widget === 'number' ? '막대 보기' : '숫자 보기'
    byId('sort').setAttribute('aria-pressed', String(prefs.reverse))
    byId('sort').textContent = '예상 체력 ' + (prefs.reverse ? '↓' : '↑')
    field('mute').checked = prefs.muted
    field('reduce').checked = prefs.reducedMotion
    button('role').disabled = !comparison
    button('role').textContent = comparison ? '관전자 전환' : '관전 중'
    const review =
      unit && comparison?.id === unit.id && comparison.basis === unit.basis ? comparison : undefined
    byId('review').hidden = !review
    byId('rows').replaceChildren()
    byId('health').replaceChildren()
    byId('info').textContent = !unit
      ? '공개된 대상이 없습니다.'
      : review
        ? ''
        : '현재 체력만 조회할 수 있습니다.'
    byId('goal').textContent = ''
    byId('constraints').textContent = ''
    byId('status').textContent = review ? '회복 계획' : '관측 전용'
    use.textContent = ''
    if (!unit) {
      screen.clear()
      use.disabled = true
      byId('name').textContent = ''
      return
    }
    byId('name').textContent = labels[unit.slot]
    identify(byId('health'), unit)
    const widget = widgets[prefs.widget](unit)
    const children: UINode[] = [widget]
    const label = review?.applied ? '물약 사용 완료' : '동의하고 물약 사용'
    if (review)
      children.push({
        kind: 'button',
        id: 'admit',
        label,
        disabled: !review.allowed || pending,
        children: [],
      })
    screen.commit(
      [{ kind: 'panel', id: 'view', width: 310, children }],
      new Map([
        [
          'admit',
          () => {
            if (from === epoch && !disposed) void submit(unit)
          },
        ],
      ]),
    )
    const item = screen.item('healthView')!
    const health = byId('health')
    text(health, 'span', '현재 체력')
    if (widget.kind === 'progress') {
      text(health, 'b', unit.hp + ' / ' + unit.maxHp)
      const progress = document.createElement('progress')
      progress.setAttribute('aria-label', widget.label)
      progress.max = 1
      progress.value = item.ratio!
      health.append(progress)
    } else {
      const number = text(health, 'strong', item.text!)
      number.setAttribute('role', 'meter')
      number.setAttribute('aria-valuemin', '0')
      number.setAttribute('aria-valuemax', String(unit.maxHp))
      number.setAttribute('aria-valuenow', String(unit.hp))
      number.setAttribute('aria-label', '현재 체력')
    }
    if (!review) {
      use.disabled = true
      return
    }
    byId('goal').textContent = '목표 ' + review.goal + '% 이상  ·  ' + review.throughUs / 1e6 + '초 이내'
    for (const row of review.rows) {
      const e = document.createElement('div')
      e.className = 'candidate'
      e.dataset.method = row.id
      e.dataset.selected = String(row.id === review.selected)
      e.append(icon(row.id))
      const line = document.createElement('div')
      text(line, 'b', row.id === 'potion' ? '물약' : '마법')
      text(line, 'p', row.reason === 'limit' ? '마나 소비 금지' : row.potions + '병 사용')
      e.append(line)
      text(e, 'strong', row.hp + '%')
      byId('rows').append(e)
    }
    byId('constraints').textContent =
      '물약 ' + review.potions + '병 남음 · 마나 ' + review.mana + ' · 사용 ' + review.spent + '병'
    const action = screen.item('admit')!.node
    if (action.kind !== 'button') throw Error('button')
    use.textContent = action.label
    use.disabled = !!action.disabled
    notify()
  }
  function restore() {
    const data = localStorage.getItem(key)
    if (!data) {
      byId('notice').textContent = '저장된 배치가 없습니다.'
      return
    }
    try {
      prefs = layout.parse(JSON.parse(data))
    } catch {
      byId('notice').textContent = '저장된 배치를 읽을 수 없습니다.'
      return
    }
    draw()
    byId('notice').textContent = '배치를 불러왔습니다.'
  }
  function changeWidget() {
    prefs.widget = prefs.widget === 'meter' ? 'number' : 'meter'
    draw()
  }
  const shortcut = (event: KeyboardEvent) => {
    if (!event.repeat && !event.ctrlKey && !event.metaKey && !event.altKey && event.code === 'KeyV')
      changeWidget()
  }
  const abort = new AbortController()
  const options = { signal: abort.signal }
  const listen = (id: string, fn: () => void) => byId(id).addEventListener('click', fn, options)
  byId('name').tabIndex = -1
  listen('save', () => {
    localStorage.setItem(key, JSON.stringify(prefs))
    byId('notice').textContent = '배치를 저장했습니다.'
  })
  listen('restore', restore)
  listen('role', client.observeOnly)
  listen('sort', () => {
    prefs.reverse = !prefs.reverse
    draw()
  })
  listen('turn', () => {
    prefs.behind = !prefs.behind
    draw()
  })
  listen('variant', changeWidget)
  listen('mute', () => {
    prefs.muted = field('mute').checked
  })
  listen('reduce', () => {
    prefs.reducedMotion = field('reduce').checked
  })
  listen('use', () => screen.press('admit'))
  use.addEventListener('focus', () => screen.focus('admit'), options)
  document.addEventListener('keydown', shortcut, options)
  const stop = client.onInvalidate(() => {
    epoch++
    screen.clear()
    pending = false
    delivery = undefined
    for (const animation of scene.getAnimations()) animation.cancel()
    void sound?.close()
    sound = undefined
    selected = undefined
    caption.textContent = announce.textContent = byId('notice').textContent = ''
    for (const name of ['markers', 'roster', 'health', 'rows']) byId(name).replaceChildren()
    for (const name of ['id', 'target', 'basis', 'slot']) delete byId('health').dataset[name]
    draw()
  })
  const resize = new ResizeObserver(() => draw())
  draw()
  resize.observe(scene)
  return () => {
    disposed = true
    stop()
    abort.abort()
    resize.disconnect()
    screen.clear()
    valley.close()
    void sound?.close()
  }
}
