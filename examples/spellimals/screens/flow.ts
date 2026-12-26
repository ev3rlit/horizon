import { flow, layer, screen, start, linkFlow, on, open, input } from 'everlight-engine/ui'
import { icon, type Icon } from '../icons'

export type Scene = 'Title' | 'Field' | 'Battle' | 'Ending'
const groups = {
  sheet: [
    'Slots',
    'Name',
    'Talk',
    'Reward',
    'Journal',
    'Quest',
    'Map',
    'Team',
    'Member',
    'Edit',
    'Party',
    'Practice',
    'Bag',
    'Archive',
    'Gate',
    'Result',
    'Record',
    'Settings',
    'Credits',
    'Shop',
    'Trail',
    'Puzzle',
    'Rename',
  ],
  confirm: ['Confirm', 'Error'],
} as const
type Page = (typeof groups)[keyof typeof groups][number]
type Sheet = { title: string; body: () => string; style: string; back?: () => void }
type Action = () => unknown
export const uid = () => crypto.randomUUID()
export const escape = (s: string) =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
export const mark = (kind: Icon) => icon(kind)
export const row = (...items: string[]) => '<div class="r-row">' + items.join('') + '</div>'
export const stack = (...items: string[]) => '<div class="r-stack">' + items.join('') + '</div>'
export const line = (label: string, detail: string) =>
  `<span class="r-line"><b>${label}</b><small>${detail}</small></span>`
export const hint = (s: string) => `<p class="r-hint">${s}</p>`

export function screens(scene: Scene) {
  return linkFlow(
    flow(
      layer('World', { order: 0 }),
      screen(scene, { layer: 'World' }),
      start(scene),
      ...Object.entries(groups).flatMap(([id, pages], index) => [
        layer(id, { order: 10 + index * 20, hold: true, input: 'exclusive' }),
        ...pages.flatMap((p) => [
          screen(p, { layer: id }),
          input('Show' + p),
          on('Go' + p, 'Show' + p, open(p)),
        ]),
      ]),
    ),
  )
}
export class UI {
  root = document.createElement('div')
  flash = document.createElement('div')
  nav = screens('Title')
  scene: Scene = 'Title'
  private sheets = new Map<number, Sheet>()
  private actions = new Map<string, Action>()
  private timer = 0
  busy = false
  base: () => string = () => ''
  onChange = () => {}
  onBack = () => {}
  onGesture = () => {}
  constructor() {
    this.root.id = 'rpg'
    this.flash.id = 'r-note'
    this.flash.setAttribute('role', 'status')
    document.body.append(this.root, this.flash)
    this.root.addEventListener('click', (event) => {
      const btn = (event.target as Element).closest<HTMLButtonElement>('button[data-go]')
      if (btn && this.root.contains(btn) && !btn.disabled) this.act(btn.dataset.go!)
    })
  }
  act(id: string) {
    if (this.busy) return
    this.onGesture()
    const action = this.actions.get(id)
    if (action) this.run(action)
  }
  run(action: Action) {
    try {
      const result = action()
      if (result instanceof Promise) void result.catch((e) => this.error(e))
    } catch (e) {
      this.error(e)
    }
  }
  private error(e: unknown) {
    console.error(e)
    this.toast('실행 중 문제가 생겼어요. ' + (e instanceof Error ? e.message : String(e)))
  }
  get held() {
    return this.nav.read().held
  }
  get page() {
    return this.nav.top().screen
  }
  get focus() {
    return (document.activeElement as HTMLElement)?.dataset.go
  }
  buttons() {
    return [...this.root.querySelectorAll<HTMLButtonElement>('button[data-go]:not(:disabled)')].filter(
      (el) => el.offsetWidth,
    )
  }
  cycle(n: number) {
    const list = this.buttons()
    const i = list.indexOf(document.activeElement as HTMLButtonElement)
    list[(i < 0 ? 0 : i + n + list.length) % list.length]?.focus()
  }
  btn = (id: string, body: string, fn: Action, style = '', disabled = false) => {
    this.actions.set(id, fn)
    return `<button type="button" data-go="${escape(id)}" class="${style}" ${disabled ? 'disabled' : ''}>${body}</button>`
  }
  show(page: Page, title: string, body: () => string, style = '', back?: () => void) {
    const step = this.nav.send('Show' + page, undefined, { from: this.nav.top().key, focus: this.focus })
    if (!step.ok) throw Error(step.error.code)
    this.sheets.set(this.nav.top().key, { title, body, style, back })
    this.paint()
  }
  suspend() {
    const { nav, scene, sheets, focus } = this
    this.sheets = new Map()
    return () => {
      this.nav = nav
      this.scene = scene
      this.sheets = sheets
      this.paint(focus)
    }
  }
  reset(scene: Scene = this.scene) {
    this.scene = scene
    this.nav = screens(scene)
    this.sheets.clear()
    this.paint()
  }
  back = () => {
    if (this.busy) return
    const top = this.sheets.get(this.nav.top().key)
    if (top?.back) top.back()
    else if (top) this.pop()
    else this.onBack()
  }
  pop() {
    this.sheets.delete(this.nav.top().key)
    this.nav.back()
    this.paint(this.nav.read().focus)
  }
  ask(title: string, msg: string, yes: string, commit: Action) {
    this.show(
      'Confirm',
      title,
      () => hint(msg) + row(this.btn('cancel', '취소', this.back), this.btn('yes', yes, commit, 'main')),
      'compact',
    )
  }
  refresh = () => this.paint(this.focus)
  paint(focus?: string) {
    this.flash.textContent = ''
    const sheet = this.sheets.get(this.nav.top().key)
    this.root.dataset.scene = this.scene
    this.root.dataset.screen = this.page
    this.root.classList.toggle('shade', !!sheet)
    this.actions.clear()
    this.root.innerHTML = sheet
      ? `<section class="r-sheet ${sheet.style}" role="dialog" aria-modal="true" aria-label="${escape(sheet.title)}">
     <div class="r-top"><h2>${escape(sheet.title)}</h2>${this.btn('back', icon('close') + '<span class="sr">닫기</span>', this.back, 'circle')}</div>
     <div class="r-body">${sheet.body()}</div></section>`
      : this.base()
    this.onChange()
    const buttons = this.buttons()
    const el =
      buttons.find((b) => b.dataset.go === focus) ??
      this.root.querySelector<HTMLElement>('[autofocus]') ??
      (sheet ? buttons.find((b) => b.dataset.go !== 'back') : undefined)
    if (el) el.focus()
  }
  pending(value: boolean) {
    this.busy = value
    this.root.setAttribute('aria-busy', String(value))
  }
  toast(text: string, ms = 2700) {
    clearTimeout(this.timer)
    this.flash.textContent = text
    this.timer = window.setTimeout(() => (this.flash.textContent = ''), ms)
  }
}
