import { useLayoutEffect, useSyncExternalStore } from 'react'
import { presentation } from 'everlight-engine/ui'
import {
  prefs,
  create,
  slot,
  save,
  restore,
  nav,
  current,
  top,
  back,
  step,
  popup,
  warn,
  type State,
} from '../../model'

export function createHost(window: Window, s = create(), persist = false) {
  const { document, navigator } = window
  const store = presentation(0)
  const settingsKey = slot + '.settings'
  let saved = false
  if (persist)
    try {
      saved = !!window.localStorage.getItem(slot)
      const options = window.localStorage.getItem(settingsKey)
      if (options) s.g.settings = prefs.parse(JSON.parse(options))
    } catch {
      s.error = '저장 공간을 열 수 없어요.'
    }
  function write() {
    if (!persist) return
    try {
      const raw = save(s)
      if (raw) {
        window.localStorage.setItem(slot, raw)
        saved = true
      }
      window.localStorage.setItem(settingsKey, JSON.stringify(s.g.settings))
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
  function fresh() {
    const next = create(undefined, 2)
    next.g.settings = s.g.settings
    replace(next)
  }
  function load() {
    if (!persist) return
    try {
      const raw = window.localStorage.getItem(slot)
      if (!raw) throw Error()
      const next = restore(raw)
      next.g.settings = { ...s.g.settings }
      replace(next)
      if (!s.h.windows.length) popup(s, 11)
    } catch {
      warn(
        s,
        '저장을 읽을 수 없어요. 원본은 보존됩니다. 이어하기로 다시 시도하거나 새 게임을 선택하세요.',
      )
    }
  }
  let ctx: AudioContext | undefined
  function sound(note: number) {
    if (!s.g.settings.volume || !persist || !globalThis.AudioContext) return
    try {
      ctx ??= new AudioContext()
      if (ctx.state === 'suspended') void ctx.resume()
      const t = ctx.currentTime
      for (const [i, f] of (note === 6
        ? [523, 659, 784]
        : note === 7
          ? [880, 1175]
          : [note]
      ).entries()) {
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
  function publish() {
    store.publish(++s.revision)
  }
  function act(fn: () => void, click = true) {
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
  function useHost() {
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
        root.querySelector<HTMLElement>(
          '[data-primary]:not(:disabled),button:not(:disabled),input,select',
        )
      const panel = root.querySelector<HTMLElement>('[data-scroll]')
      if (panel) panel.scrollTop = entry.scroll ?? 0
      if (persist || document.hasFocus()) target?.focus({ preventScroll: true })
      if (persist && target && panel && panel.contains(target))
        target.scrollIntoView({ block: 'nearest' })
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
      document.querySelectorAll<HTMLElement>(
        '[data-active=true] :is(button,input,select):not(:disabled)',
      ),
    ).filter((e) => e.getClientRects().length)
  function move(dir: number) {
    const all = focusables(),
      i = all.indexOf(document.activeElement as HTMLElement)
    all[(i + dir + all.length) % all.length]?.focus()
  }
  function install() {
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
      const pad = persist && navigator.getGamepads?.()?.[0]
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
      if (e.isComposing || (!persist && e.key === 'Tab')) return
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

  return {
    s,
    act,
    load,
    fresh,
    get saved() {
      return saved
    },
    install,
    useHost,
  }
}
export type Host = ReturnType<typeof createHost>
