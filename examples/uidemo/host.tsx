import {
  Children,
  useState,
  useLayoutEffect,
  useSyncExternalStore,
  type ReactNode,
  type ComponentProps,
} from 'react'
import { presentation } from 'everlight-engine/ui'
import {
  Mail,
  Ticket,
  Coins,
  NotebookPen,
  Stamp,
  Flower2,
  Send,
  Coffee,
  Droplet,
  Medal,
} from 'lucide-react'
import { crew, items, type Item } from './content'
import {
  prefs,
  create,
  slot,
  save,
  restore,
  nav,
  current,
  top,
  go,
  back,
  popup,
  step,
  warn,
  type State,
} from './model'
export const s = create()
const store = presentation(0)
const settingsKey = slot + '.settings'
export let saved = false
try {
  saved = !!localStorage.getItem(slot)
  const options = localStorage.getItem(settingsKey)
  if (options) s.g.settings = prefs.parse(JSON.parse(options))
} catch {
  s.error = '저장 공간을 열 수 없어요.'
}
export function write() {
  try {
    const raw = save(s)
    if (raw) {
      localStorage.setItem(slot, raw)
      saved = true
    }
    localStorage.setItem(settingsKey, JSON.stringify(s.g.settings))
    s.error = ''
  } catch {
    s.error = '저장하지 못했어요. 저장 공간을 확인해 주세요.'
  }
}
function replace(next: State) {
  store.invalidate()
  s.engine?.dispose()
  const revision = s.revision
  Object.assign(s, next, { revision })
}
export function fresh() {
  const next = create(undefined, 2)
  next.g.settings = s.g.settings
  replace(next)
}
export function load() {
  try {
    const raw = localStorage.getItem(slot)
    if (!raw) throw Error()
    const next = restore(raw)
    next.g.settings = { ...s.g.settings }
    replace(next)
    if (!s.h.windows.length) popup(s, 11)
  } catch {
    warn(s, '저장을 읽을 수 없어요. 원본은 보존됩니다. 이어하기로 다시 시도하거나 새 게임을 선택하세요.')
  }
}
let ctx: AudioContext | undefined
function sound(note: number) {
  if (!s.g.settings.volume || !window.AudioContext) return
  try {
    ctx ??= new AudioContext()
    if (ctx.state === 'suspended') void ctx.resume()
    const t = ctx.currentTime
    for (const [i, f] of (note === 6 ? [523, 659, 784] : note === 7 ? [880, 1175] : [note]).entries()) {
      const o = ctx.createOscillator(),
        gain = ctx.createGain(),
        start = t + i * 0.08
      o.type = note < 250 ? 'triangle' : 'sine'
      o.frequency.value = f
      gain.gain.setValueAtTime(s.g.settings.volume * 0.001, start)
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.18)
      o.connect(gain).connect(ctx.destination)
      o.start(start)
      o.stop(start + 0.2)
    }
  } catch {
    /* Audio is optional on restricted file hosts. */
  }
}
export function publish() {
  store.publish(++s.revision)
}
export function act(fn: () => void, click = true) {
  const previous = nav.top(s.h),
    oldToast = s.toast
  fn()
  if (previous !== nav.top(s.h) && previous.route.page !== current(s).page && s.toast === oldToast)
    s.toast = ''
  if (click)
    sound(top(s).id === 'U06' ? 6 : top(s).id === 'U07' ? 7 : previous === nav.top(s.h) ? 480 : 660)
  write()
  publish()
}
export function useHost() {
  useSyncExternalStore(store.subscribe, store.read)
  const entry = nav.top(s.h),
    toast = s.toast,
    route = entry.route
  useLayoutEffect(() => {
    const root = document.querySelector<HTMLElement>('[data-active="true"]')
    if (!root) return
    const target =
      root.querySelector<HTMLElement>(
        '[data-key="' + CSS.escape(entry.focus ?? '') + '"]:not(:disabled)',
      ) ??
      root.querySelector<HTMLElement>('[data-primary]:not(:disabled),button:not(:disabled),input,select')
    const panel = root.querySelector<HTMLElement>('[data-scroll]')
    if (panel) panel.scrollTop = entry.scroll ?? 0
    target?.focus({ preventScroll: true })
    if (target && panel && panel.contains(target)) target.scrollIntoView({ block: 'nearest' })
    if (route.layer === 'transition') {
      const timer = setTimeout(
        store.guard(() => {
          if (nav.top(s.h) === entry) act(() => s.h.windows.pop(), false)
        }),
        s.g.settings.reduced ? 50 : 380,
      )
      return () => clearTimeout(timer)
    }
  }, [entry, route.layer])
  useLayoutEffect(() => {
    if (!toast) return
    const timer = setTimeout(
      store.guard(() => {
        s.toast = ''
        publish()
      }),
      1900,
    )
    return () => clearTimeout(timer)
  }, [toast])
  return store.subscribers
}
const focusables = () =>
  Array.from(
    document.querySelectorAll<HTMLElement>('[data-active=true] :is(button,input,select):not(:disabled)'),
  ).filter((e) => e.getClientRects().length)
function move(dir: number) {
  const all = focusables(),
    i = all.indexOf(document.activeElement as HTMLElement)
  all[(i + dir + all.length) % all.length]?.focus()
}
export function install() {
  let last = performance.now(),
    acc = 0,
    previous = '',
    nextChange = 0,
    clock = 0,
    raf = 0
  function frame(now: number) {
    const dt = Math.min(250, now - last)
    last = now
    const f = s.g.fight
    if (f && current(s).page === 18 && !nav.inspect(s.h).held && !document.hidden) {
      acc += dt * f.speed
      if (acc >= 250) {
        acc -= 250
        act(() => step(s), false)
        if (top(s).id === 'U06') sound(6)
        else if (f.tick % 4 === 0) sound(f.tick % 20 === 16 ? 125 : 210)
      }
    } else acc = 0
    if (now - clock > 1000) {
      clock = now
      const time = Date.now()
      const boundary = Math.min(
        (Math.floor(time / 86400000) + 1) * 86400000,
        ...[s.g.eventEnd, ...s.g.mail.map((m) => m.expiry)].filter((t) => t > time),
      )
      if (nextChange && time >= nextChange) publish()
      nextChange = boundary
    }
    const pad = navigator.getGamepads?.()?.[0]
    const key = pad
      ? ([0, 1, 12, 13, 14, 15].find((i) => pad.buttons[i]?.pressed)?.toString() ?? '')
      : ''
    if (key && key !== previous) {
      if (key === '0') (document.activeElement as HTMLElement)?.click()
      else if (key === '1') act(() => back(s))
      else move(key === '12' || key === '14' ? -1 : 1)
    }
    previous = key
    raf = requestAnimationFrame(frame)
  }
  function keyboard(e: KeyboardEvent) {
    if (e.isComposing) return
    if (e.key === 'Escape') {
      e.preventDefault()
      if (!e.repeat) act(() => back(s))
      return
    }
    if (
      e.key === 'Tab' ||
      (e.key.startsWith('Arrow') && !['INPUT', 'SELECT'].includes((e.target as HTMLElement).tagName))
    ) {
      e.preventDefault()
      move(e.shiftKey || ['ArrowUp', 'ArrowLeft'].includes(e.key) ? -1 : 1)
    }
    if (e.repeat && ['Enter', ' '].includes(e.key)) e.preventDefault()
    if (top(s).page === 18 && top(s).id === 'P18' && /^[123]$/.test(e.key))
      document.getElementById('skill' + (+e.key - 1))?.click()
  }
  window.addEventListener('keydown', keyboard)
  window.addEventListener('pagehide', write)
  raf = requestAnimationFrame(frame)
  return () => {
    cancelAnimationFrame(raf)
    window.removeEventListener('keydown', keyboard)
    window.removeEventListener('pagehide', write)
    s.engine?.dispose()
    store.dispose()
    void ctx?.close()
  }
}
export const art = import.meta.glob('./art/*.webp', {
  eager: true,
  query: '?inline',
  import: 'default',
}) as Record<string, string>
export const src = (name: number | string) => art['./art/' + name + '.webp']
export function Portrait({ id, full = false }: { id: number; full?: boolean }) {
  return (
    <span className={full ? 'figure' : 'portrait'}>
      <img alt={crew[id].name} draggable={false} src={src(id)} />
    </span>
  )
}
const menuLabels: Record<string, string> = {
  '새 게임': 'New Game',
  이어하기: 'Continue',
  설정: 'Settings',
  대원: 'Crew',
  모집: 'Recruit',
  우편함: 'Mail',
  출격: 'Depart',
  게시판: 'News',
  가방: 'Bag',
  상점: 'Shop',
  임무: 'Missions',
  출석: 'Check in',
  이벤트: 'Event',
  '레벨 업': 'Level up',
  돌파: 'Ascend',
  '스킬 강화': 'Skill',
  '장비 관리': 'Gear',
  호감도: 'Bond',
  저장: 'Save',
  적용: 'Apply',
  취소: 'Cancel',
  확인: 'Confirm',
  닫기: 'Close',
  '기본값 복원': 'Defaults',
  다음: 'Next',
  건너뛰기: 'Skip',
  재개: 'Resume',
  재시작: 'Restart',
  퇴장: 'Exit',
  '역 상세로 복귀': 'Back to station',
  '육성으로 복귀': 'Back to training',
  획득처: 'Sources',
  강화하기: 'Level up',
  '출격 준비': 'Prepare',
  '출격 확정': 'Depart',
  '큰 글자': 'Large text',
  '동작 줄이기': 'Reduce motion',
  '고화질 효과': 'High detail',
}
export function B({
  doit,
  children,
  className = '',
  label,
  ...props
}: ComponentProps<'button'> & { doit: () => void; label?: string }) {
  const owner = nav.top(s.h)
  return (
    <button
      type="button"
      {...props}
      aria-label={label}
      data-key={props.id ?? label ?? (typeof children === 'string' ? children : undefined)}
      className={'btn ' + className}
      onClick={() => {
        if (owner === nav.top(s.h)) {
          owner.focus = props.id ?? label ?? (typeof children === 'string' ? children : owner.focus)
          act(doit)
        }
      }}
    >
      {s.g.settings.english
        ? Children.map(children, (child) =>
            typeof child === 'string' ? (menuLabels[child.trim()] ?? child) : child,
          )
        : children}
    </button>
  )
}
export function Link({
  to,
  children,
  cls = '',
  dot = false,
}: {
  to: number
  children: ReactNode
  cls?: string
  dot?: boolean
}) {
  return (
    <B id={'to' + to} className={cls} doit={() => go(s, to)}>
      {children}
      {dot && <Dot />}
    </B>
  )
}
export const Dot = () => <i className="dot" data-ui="U15" aria-label="새 소식" />
export function Tabs({ list, dots = [] }: { list: string[]; dots?: boolean[] }) {
  const r = current(s)
  return (
    <div className="tabs">
      {list.map((x, i) => (
        <B
          key={x}
          id={'tab' + i}
          className={(r.tab ?? 0) === i ? 'on' : ''}
          doit={() => {
            r.tab = i
          }}
        >
          {x}
          {dots[i] && <Dot />}
        </B>
      ))}
    </div>
  )
}
export function ItemIcon({ item }: { item: Item }) {
  const Icon =
    {
      ticket: Ticket,
      coin: Coins,
      ink: Droplet,
      stamp: Stamp,
      book: NotebookPen,
      invite: Send,
      tea: Coffee,
      seal: Medal,
      flower: Flower2,
    }[item] ?? Mail
  return <Icon aria-hidden />
}
export function Resource({ item }: { item: Item }) {
  return (
    <B label={items[item]} className="resource" doit={() => popup(s, 3, { item })}>
      <ItemIcon item={item} />
      {s.g.bag[item]}
    </B>
  )
}

// Bounded window for long journals. Row height follows the player's text size.
export function Journal({ lines }: { lines: string[] }) {
  const [start, setStart] = useState(0)
  return (
    <div
      className="journal"
      tabIndex={0}
      onScroll={(e) => {
        const el = e.currentTarget
        setStart(
          Math.max(0, Math.floor(el.scrollTop / (2 * parseFloat(getComputedStyle(el).fontSize))) - 2),
        )
      }}
    >
      <div style={{ height: lines.length * 2 + 'em', paddingTop: start * 2 + 'em' }}>
        {lines.slice(start, start + 12).map((line) => (
          <p key={line}>{line}</p>
        ))}
      </div>
    </div>
  )
}
