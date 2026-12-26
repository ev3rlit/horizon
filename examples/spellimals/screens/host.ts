import './rpg.css'
import { memoryStore, type SaveStore } from 'everlight-engine/persistence'
import { indexedDBStore } from 'everlight-engine/persistence/indexeddb'
import { campaign } from '../campaign'
import type { Action, Travel, Slot, Member } from '../campaign/types'
import { level, objective } from '../content/quests'
import { createField } from '../field'
import { sound } from '../sound'
import { habitats } from '../habitats'
import { UI, uid, escape, hint, line, mark, row, stack } from './flow'
import { controls } from './input'
import { Adventure } from './journey'
import { Notebook } from './book'
import { Matches } from './battle'

type SlotView = { slot: Slot; travel?: Travel; revision: number; error?: string }
const messages: Record<string, string> = {
  'field.range': '대상 가까이 다가가세요.',
  'route.locked': '아직 열린 길이 아니에요.',
  'quest.step': '수첩의 목표를 먼저 확인하세요.',
  'puzzle.hint': '다른 흔적과 한 번 더 비교해 보세요.',
  'name.invalid': '이름은 한 글자부터 열두 글자까지 쓸 수 있어요.',
  'shop.sold': '이미 가진 물건이에요.',
  'shop.funds': '은화가 부족해요.',
  'save.conflict': '다른 창에서 기록이 바뀌었습니다. 최신 기록을 다시 열어 주세요.',
  'save.unresolved': '저장 여부를 확인할 수 없습니다. 기록을 다시 읽어 주세요.',
  'save.write': '저장하지 못했어요. 선택은 그대로 남아 있어요.',
  'escort.range': '세 마리가 모이도록 표식에 조금 더 다가가세요.',
  'edit.capacity': '아직 사용할 수 없는 칸이에요.',
  'edit.incompatible': '이 마법에는 연결할 수 없어요.',
  'party.duplicate': '서로 다른 세 동물을 골라 주세요.',
  'story.locked': '아직 이 이야기를 시작할 수 없어요.',
}
const prefKey = 'spellimals.rpg.options'
function preferences() {
  const defaults = {
    audio: true,
    ambience: 70,
    effects: 85,
    large: false,
    calm: matchMedia('(prefers-reduced-motion:reduce)').matches,
    captions: false,
    hints: true,
  }
  try {
    const saved = JSON.parse(localStorage.getItem(prefKey) ?? '{}')
    for (const k of Object.keys(defaults) as (keyof typeof defaults)[]) {
      const v = saved[k]
      if (typeof v === typeof defaults[k] && (typeof v !== 'number' || (v >= 0 && v <= 100)))
        Object.assign(defaults, { [k]: v })
    }
  } catch {
    /* Preferences are optional. */
  }
  return defaults
}
export class Host {
  ui = new UI()
  prefs = preferences()
  audio = sound(this.prefs.audio, () => this.ui.toast('이 기기에서 소리를 켤 수 없어요.'))
  saves: ReturnType<typeof campaign>
  matches = new Matches(this)
  adventure = new Adventure(this)
  notebook = new Notebook(this)
  slots: SlotView[] = []
  current: Slot = 'A'
  input = controls(this)
  elapsed = 0
  last = 0
  idle = 0
  moved = false
  ending = 0
  private active = false
  constructor(
    readonly field: Awaited<ReturnType<typeof createField>>,
    store: SaveStore,
    readonly temporary: boolean,
  ) {
    this.saves = campaign(store)
    this.ui.base = () => this.render()
    this.ui.onBack = () => (this.ui.scene === 'Ending' ? this.finishEnding() : this.settings())
    this.ui.onGesture = () => this.audio.unlock()
    this.applyPrefs()
    document.addEventListener('visibilitychange', () => {
      this.last = 0
      if (document.hidden && this.active && !this.ui.busy) this.ui.run(() => this.save(true))
    })
  }
  get t() {
    return this.saves.read()!
  }
  get btn() {
    return this.ui.btn
  }
  face(m: Pick<Member, 'species' | 'coat'>) {
    return `<img class="r-portrait" alt="" src="${this.field.photograph(m.species, m.coat)}">`
  }
  book() {
    this.notebook.open()
  }
  map() {
    this.adventure.map()
  }
  interact() {
    this.adventure.interact()
  }
  togglePause() {
    this.matches.pause()
  }
  async init() {
    this.audio.settle(habitats.farm)
    await this.readSlots()
    this.field.draw(0, 'title', this.prefs.calm)
    this.ui.reset('Title')
    document.getElementById('loading')!.hidden = true
    requestAnimationFrame(this.frame)
  }
  async readSlots() {
    this.slots = await Promise.all(
      (['A', 'B', 'C'] as const).map(async (slot) => {
        const result = await this.saves.peek(slot)
        return result.ok
          ? { slot, travel: result.value?.travel, revision: result.value?.revision ?? 0 }
          : { slot, error: result.error.code, revision: 0 }
      }),
    )
  }
  async lock(task: () => Promise<void>, keepClock = false) {
    if (this.ui.busy) return
    this.ui.pending(true)
    try {
      await task()
    } finally {
      this.ui.pending(false)
      if (!keepClock) this.last = 0
    }
  }
  async send(action: Action, then: () => void = () => {}, request: string = uid()) {
    await this.lock(
      async () => {
        const position = this.t.active ? undefined : this.field.place()
        const result = await this.saves.dispatch({ ...action, trip: this.t.trip, request, position })
        if (!result.ok) {
          const code = result.error.code
          if (
            code.startsWith('save.') ||
            code.startsWith('snapshot.') ||
            ['report.duplicate', 'shop.sold', 'attempt.closed'].includes(code)
          ) {
            const block =
              action.kind === 'finish' ||
              action.kind === 'retreat' ||
              code === 'save.unresolved' ||
              code === 'save.conflict' ||
              code === 'report.duplicate' ||
              code === 'shop.sold' ||
              code === 'attempt.closed'
            this.ui.show(
              'Error',
              '여행 기록 확인',
              () =>
                hint(messages[code] ?? '기록을 저장하지 못했어요.') +
                row(
                  this.btn(
                    'retry',
                    '다시 시도',
                    () => {
                      this.ui.pop()
                      return this.send(action, then, request)
                    },
                    'main',
                    block && code !== 'save.write',
                  ),
                  this.btn('reload', '저장된 기록 열기', () => this.load(this.current)),
                  this.btn('title', '타이틀로', () => this.title()),
                ),
              'compact',
              block ? () => this.ui.toast('기록을 읽거나 타이틀로 돌아가세요.') : undefined,
            )
          } else this.ui.toast(messages[code] ?? '지금은 할 수 없어요. ' + code)
          return
        }
        this.moved = false
        if (!this.t.active && this.ui.scene !== 'Battle') this.sync()
        then()
      },
      action.kind === 'save' && this.ui.page === 'Field',
    )
  }
  sync() {
    this.field.sync(this.t)
    this.audio.settle(habitats[this.t.position.region])
  }
  save(automatic = false) {
    if (!this.active || !this.saves.read() || this.ui.busy) return
    if (this.t.active) return this.matches.checkpoint()
    if (this.ui.scene === 'Field' && (!automatic || this.moved))
      return this.send(
        { kind: 'save', payload: null },
        () =>
          !automatic && this.ui.toast(this.temporary ? '이번 실행만 기억해요.' : '여행을 저장했어요.'),
      )
  }
  async title() {
    await this.lock(async () => {
      this.active = false
      this.matches.clear()
      await this.readSlots()
      this.audio.settle(habitats.farm)
      this.ui.reset('Title')
    })
  }
  private render() {
    const b = this.btn
    if (this.ui.scene === 'Title') {
      const last = this.slots
        .filter((s) => s.travel)
        .sort((a, b) => b.travel!.savedAt - a.travel!.savedAt)[0]
      return `<div class="r-intro"><div class="r-logo"><h1>Spellimals</h1></div>
     <div class="r-menu">${this.temporary ? hint('저장소를 열 수 없습니다. 창을 닫으면 여행이 사라집니다.') : ''}
     ${last ? b('continue', '이어하기' + mark('play'), () => this.load(last.slot), 'main') : ''}
     ${b('new', this.temporary ? '임시 여행' : '새 여행', () => this.slotsPage(true), last ? '' : 'main')}
     ${b('slots', '여행 기록', () => this.slotsPage(false))}
     </div><div class="r-utilities">${b('settings', mark('settings') + '<span class="sr">설정</span>', () => this.settings(), 'circle')}${b('credits', '<span aria-hidden="true">ⓘ</span><span class="sr">제작진</span>', () => this.credits(), 'circle')}</div></div>`
    }
    if (this.ui.scene === 'Field') return this.adventure.hud()
    if (this.ui.scene === 'Battle') return this.matches.hud()
    return `<div class="r-ending">${this.ending < 7 ? '' : '<div>Spellimals</div>'}
     ${b('end', this.ending < 7 ? '건너뛰기' : '목장으로', () => this.finishEnding())}</div>`
  }
  slotsPage(fresh: boolean) {
    this.ui.show('Slots', fresh ? '새 여행' : '여행 기록', () =>
      stack(
        ...this.slots.map((s) => {
          const t = s.travel
          const label = t
            ? this.face(t.members.find((m) => m.id === t.leader)!) +
              line(
                s.slot + ' · ' + escape(t.keeper) + '  Lv.' + level(t),
                habitats[t.position.region].name +
                  ' · ' +
                  escape(objective(t)) +
                  '<br>' +
                  new Date(t.savedAt).toLocaleString('ko-KR'),
              )
            : line(
                s.slot + ' · ' + (s.error ? '읽을 수 없는 기록' : '빈 자리'),
                s.error ? '원본 보존' : '',
              )
          return this.btn(
            'slot-' + s.slot,
            label,
            () => (fresh || !t ? this.name(s) : this.load(s.slot)),
            'tile',
            !!s.error,
          )
        }),
      ),
    )
  }
  name(slot: SlotView) {
    this.ui.show(
      'Name',
      '여행 이름',
      () =>
        '<label><input aria-label="여행 이름" value="하루" id="keeper" maxlength="12" autofocus></label>' +
        this.btn(
          'begin',
          slot.travel ? '새로 시작' : '여행 시작',
          () => {
            const keeper = document.querySelector<HTMLInputElement>('#keeper')!.value.trim()
            if (!keeper) {
              this.ui.toast('이름을 입력해 주세요.')
              return
            }
            const start = () =>
              this.lock(async () => {
                const res = await this.saves.create(slot.slot, slot.revision, {
                  trip: uid(),
                  request: uid(),
                  keeper,
                  seed: 47341,
                })
                if (!res.ok) {
                  this.ui.toast(messages[res.error.code] ?? '여행을 시작하지 못했어요.')
                  return
                }
                this.enter(slot.slot)
              })
            if (slot.travel)
              this.ui.ask(
                '기존 기록 덮어쓰기',
                slot.slot + ' · ' + escape(slot.travel.keeper) + '의 여행이 사라집니다.',
                '새로 시작',
                start,
              )
            else return start()
          },
          'main',
        ),
      'compact',
    )
  }
  async load(slot: Slot) {
    await this.lock(async () => {
      const res = await this.saves.load(slot)
      if (!res.ok) {
        this.ui.toast('기록을 읽을 수 없습니다. 다른 자리를 골라 주세요.')
        return
      }
      this.enter(slot)
    })
  }
  enter(slot: Slot) {
    this.active = true
    this.current = slot
    this.moved = false
    this.matches.clear()
    this.adventure.clear()
    this.sync()
    this.ui.reset('Field')
    if (this.t.active) this.matches.resume(this.t.active)
    else if (this.t.ending === 'parade') this.parade()
  }
  parade() {
    this.ending = 0
    this.ui.reset('Ending')
  }
  finishEnding() {
    if (this.t.ending === 'home') this.ui.reset('Field')
    else return this.send({ kind: 'endParade', payload: null }, () => this.ui.reset('Field'))
  }
  returnField() {
    this.sync()
    this.ui.reset('Field')
  }
  private applyPrefs() {
    this.ui.root.classList.toggle('large', this.prefs.large)
    this.ui.root.classList.toggle('calm', this.prefs.calm)
    this.audio.volumes(this.prefs.ambience / 100, this.prefs.effects / 100)
    try {
      localStorage.setItem(prefKey, JSON.stringify(this.prefs))
    } catch {
      /* Optional */
    }
  }
  credits() {
    this.ui.show(
      'Credits',
      '제작진',
      () =>
        hint('Spellimals · Everlight Engine') +
        '<details><summary>모델 · 환경음 · 오픈소스 출처</summary><pre>' +
        escape(
          (document.getElementById('licenses') as HTMLTemplateElement)?.content.textContent ??
            'art/NOTICE.txt · studio/assets/field-audio/NOTICE.txt',
        ) +
        '</pre></details>',
    )
  }
  settings() {
    this.ui.show('Settings', '설정', () => {
      const toggle = (k: 'audio' | 'large' | 'calm' | 'captions' | 'hints', label: string) =>
        this.btn(
          k,
          label + '  ' + (this.prefs[k] ? '켜짐' : '꺼짐'),
          () => {
            this.prefs[k] = !this.prefs[k]
            if (k === 'audio') this.audio.toggle()
            this.applyPrefs()
            this.ui.refresh()
          },
          this.prefs[k] ? 'selected' : '',
        )
      const volume = (k: 'ambience' | 'effects', label: string) =>
        row(
          label,
          this.btn(k + 'minus', '−', () => changeBy(this, k, -10)),
          String(this.prefs[k]),
          this.btn(k + 'plus', '+', () => changeBy(this, k, 10)),
        )
      function changeBy(host: Host, k: 'ambience' | 'effects', n: number) {
        host.prefs[k] = Math.min(100, Math.max(0, host.prefs[k] + n))
        host.applyPrefs()
        host.ui.refresh()
      }
      return stack(
        row(toggle('audio', '소리'), toggle('captions', '조사 기록')),
        volume('ambience', '자연 소리'),
        volume('effects', '마법 효과'),
        row(toggle('large', '큰 글자'), toggle('calm', '효과 줄이기'), toggle('hints', '목표 표시')),
        this.active
          ? row(
              this.btn(
                'save',
                '저장하기',
                () => this.save(),
                'main',
                this.temporary || this.matches.preview,
              ),
              this.btn('title', '타이틀로', () => this.title()),
            )
          : '',
      )
    })
  }
  private frame = (ms: number) => {
    const dt = this.last ? Math.min(0.12, Math.max(0, (ms - this.last) / 1000)) : 0
    this.last = ms
    const { ui, field, prefs } = this
    const { x, z, running } = this.input(dt)
    if (!document.hidden) {
      if (!ui.held && !ui.busy) {
        this.elapsed += dt
        if (ui.scene === 'Field') {
          const before = field.place()
          if (x || z) this.adventure.clear()
          field.step(x, z, running ? dt * 1.7 : dt)
          const p = field.place()
          if (p.region !== before.region) {
            this.moved = true
            this.idle = 0
            ui.run(() => this.send({ kind: 'save', payload: null }, ui.refresh))
          } else if (p.x !== before.x || p.z !== before.z) {
            this.moved = true
            this.idle = 0
          } else if (this.moved && (this.idle += dt) > 1) {
            this.idle = 0
            ui.run(() => this.save(true))
            this.moved = false
          }
        } else if (ui.scene === 'Battle') this.matches.step(dt)
        else if (ui.scene === 'Ending') {
          const old = this.ending
          this.ending += dt
          if (old < 7 && this.ending >= 7) ui.paint()
          if (this.ending >= 14) ui.run(() => this.finishEnding())
        }
      }
      if (!ui.held) {
        if (ui.scene === 'Battle') this.matches.draw()
        else {
          field.draw(
            this.elapsed,
            ui.scene === 'Title' ? 'title' : ui.scene === 'Ending' ? 'ending' : 'field',
            prefs.calm,
          )
          if (ui.scene === 'Field') this.adventure.update()
        }
      }
    }
    requestAnimationFrame(this.frame)
  }
}

export async function bootRpg() {
  document.title = 'Spellimals'
  document.querySelector('#loading span')!.textContent = ''
  const canvas = document.querySelector<HTMLCanvasElement>('#world')!
  canvas.setAttribute('aria-label', '들판')
  const game = document.getElementById('game')!
  game.replaceChildren(canvas)
  game.inert = false
  const [field, database] = await Promise.all([createField(canvas), indexedDBStore('SpellimalsRPG')])
  const host = new Host(field, database.ok ? database.value : memoryStore(), !database.ok)
  window.addEventListener('pagehide', (e) => {
    if (e.persisted) return
    host.matches.clear()
    host.saves.dispose()
    field.dispose()
    if (database.ok) database.value.close()
  })
  await host.init()
}
