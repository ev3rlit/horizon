import type { Host } from './host'
import { uid, mark, hint, line, row, stack, escape } from './flow'
import {
  openEncounter,
  openReplay,
  tactics,
  type Order,
  prepareSortie,
  restoreEncounter,
  type EncounterRun,
  type Practice,
} from '../encounters'
import { same } from '../encounters/input'
import type { Seat, Member, Encounter, Sortie, BattleRecord, Active } from '../campaign/types'
import type { BattleMoment } from '../encounters/types'
import { chapterOrder, objective, reported } from '../content/quests'
import { wildAt, type Wild } from '../content/wild'
import { passives } from '../grimoire'
import { habitats } from '../habitats'
import { scenario } from '../encounters/catalog'
import { destination } from './journey'
import { spellName } from '../spell'

const encounters = {
  mill: ['방앗간의 소동', '토끼 두 마리 진정'],
  R1: ['길을 막는 라마', '앞발을 두 번 구른 뒤 직선 광선'],
  R2: ['갈대섬의 파수꾼', '보리와 호위 둘 모두 진정'],
  R3: ['속 빈 나무', '모찌 본체 진정 · 그림자는 회복 역전 반복'],
  R4: ['모래 신호탑', '남은 충전이 가장 긴 동료 발밑에 모래 고리'],
  R5: ['마지막 경보', '광선과 잔향이 겹침 · 잔향에 맞으면 침묵'],
  practice: ['연습장', '마법 시험'],
}
const endings = {
  won: '진정 성공',
  wipe: '무리 전멸',
  mutual: '동시 전멸',
  timeout: '시간 초과',
  retreat: '후퇴',
  practice: '연습 결과',
}
const hazardNames = {
  line: '길막기 광선',
  dash: '호위 돌진',
  echo: '경보의 잔향',
  ring: '모래 고리',
  curse: '회복 역전',
  poke: '견제',
}
const seconds = (n: number) => (n / 60).toFixed(1) + '초'
const title = (input: Sortie) =>
  input.purpose === 'wild' ? wildAt(input.encounter).name : encounters[input.encounter][0]
function events(input: Sortie, moments: BattleMoment[]) {
  const name = (key: string) => escape(input.units.find((u) => u.key === key)?.name ?? '동물')
  const notes = moments.filter(
    (m) =>
      m.kind === 'order' ||
      m.kind === 'goal' ||
      m.kind === 'interrupt' ||
      m.kind === 'fall' ||
      (m.castId && !m.castId.includes('poke') && ['start', 'hit', 'release'].includes(m.kind)),
  )
  return stack(
    ...notes.map((m) => {
      const time = seconds(m.frame)
      if (m.kind === 'order') {
        const hit = m.hits[0]
        return m.tactic === 'guard'
          ? line(time + '　방벽', m.targets.map(name).join(' · '))
          : line(
              time + '　지원 공격',
              name(hit.unit) + ' · 흡수 ' + hit.absorbed + ' · 피해 ' + hit.damage,
            )
      }
      if (m.kind === 'goal')
        return line(
          time + '　종료',
          m.targets.length ? '남은 목표 · ' + m.targets.map(name).join(' · ') : '남은 목표 없음',
        )
      if (m.kind === 'fall') return line(time + '　' + m.targets.map(name).join(' · '), '전투 불능')
      const detail = m.hits.length
        ? m.hits.map((h) => name(h.unit) + ' · 흡수 ' + h.absorbed + ' · 피해 ' + h.damage).join('<br>')
        : m.kind === 'interrupt'
          ? (m.by ? name(m.by) + '의 방해 전파 · ' : '') + '충전 중단'
          : m.kind === 'start'
            ? '충전 시작'
            : '발사'
      return line(time + '　' + name(m.actor), detail)
    }),
  )
}
export class Matches {
  constructor(private g: Host) {}
  run?: EncounterRun
  private source?: BattleRecord
  private restore?: () => void
  private paused = false
  private accumulated = 0
  private speed = 1
  private lastAlert = -100
  get preview() {
    return !!this.restore || this.run?.input.purpose === 'wild'
  }
  clear() {
    this.run?.dispose()
    this.run = undefined
    this.restore = undefined
    this.source = undefined
  }
  gate(encounter: Encounter, rematch = false) {
    const { ui, btn: b } = this.g
    const { foes, limit } = scenario(encounter)
    ui.show('Gate', encounters[encounter][0], () =>
      stack(
        row(...foes.map((u) => this.g.face(u) + escape(u.name))),
        hint(
          encounters[encounter][1] + ' · ' + limit / 60 + '초' + (rematch ? ' · 재도전 보상 없음' : ''),
        ),
        row(
          b('team', '동료', () => this.g.notebook.team()),
          b('ready', '출전 준비', () => this.g.notebook.party(encounter, rematch), 'main'),
        ),
      ),
    )
  }
  wild(animal: Wild) {
    const { ui, btn: b } = this.g
    const skill = passives[animal.passive]
    const challenge = () =>
      this.g.send({ kind: 'save', payload: null }, () => {
        const { t } = this.g
        this.play(openEncounter(prepareSortie(t, animal.encounter, t.lineup, uid(), 'wild')))
      })
    ui.show(
      'Gate',
      animal.name,
      () =>
        stack(
          row(
            this.g.face(animal),
            line(
              (this.g.t.seen.includes(animal.id) ? '배움' : '첫 승') + ' · ' + skill.title,
              skill.detail,
            ),
          ),
          row(
            b('party', '편성', () => this.g.notebook.party()),
            b('duel', '겨루기', challenge, 'main'),
          ),
        ),
      'compact',
    )
  }
  tower() {
    const { t, btn: b, ui } = this.g
    ui.show('Archive', '레이드 재도전', () =>
      stack(
        ...chapterOrder
          .filter((q) => q.encounter && q.encounter !== 'mill' && reported(t, q.id))
          .map((q) => b('rematch-' + q.encounter, q.name, () => this.gate(q.encounter!, true))),
        b('records', '기록', () => {
          ui.pop()
          this.archive()
        }),
      ),
    )
  }
  archive() {
    const { ui, t, btn: b } = this.g
    ui.show('Archive', '기록', () =>
      stack(
        row(
          ...t.members.map((m) =>
            b('member-' + m.id, this.g.face(m) + escape(m.name), () => this.g.notebook.member(m.id)),
          ),
        ),
        t.signs.length
          ? hint('이정표 · ' + t.signs.map((place) => habitats[place].name).join(' · '))
          : '',
        ...t.history.toReversed().map((r, i) =>
          b(
            'record-' + i,
            line(
              encounters[r.input.encounter][0] + ' · ' + endings[r.end],
              seconds(r.frame) +
                '　' +
                r.input.units
                  .filter((u) => u.side === 'dawn')
                  .map((u) => escape(u.name))
                  .join(' · '),
            ) + mark('next'),
            () => this.record(r),
            'tile',
          ),
        ),
        !t.history.length ? hint('전투 기록 없음') : '',
      ),
    )
  }
  private record(r: BattleRecord) {
    const { ui, btn: b } = this.g
    ui.show('Record', encounters[r.input.encounter][0], () =>
      stack(
        row(
          b(
            'replay',
            mark('replay') + '다시 보기',
            () => {
              try {
                this.play(openReplay(r), r)
              } catch {
                ui.toast('재생 불가 · 요약만 표시')
              }
            },
            'main',
          ),
          endings[r.end] + ' · ' + seconds(r.frame),
        ),
        ...r.units.map((u, i) =>
          line(
            escape(r.input.units[i].name) + ' · ' + spellName(r.input.units[i].spell[0]),
            `피해 ${u.damage}　회복 ${u.healing}　공격 ${u.attacks}회　남은 체력 ${u.hp}`,
          ),
        ),
        events(r.input, r.moments),
      ),
    )
  }
  practice(draft?: Member) {
    const { ui, btn: b, t } = this.g
    let original = false
    const train = (layout: Practice['layout']) => {
      const seats: Seat[] = draft ? [{ member: draft.id, cell: 'FC' }] : t.lineup
      const input = prepareSortie(t, 'practice', seats, uid(), 'practice', {
        layout,
        draft: original ? undefined : draft,
      })
      this.play(openEncounter(input))
    }
    ui.show('Practice', '연습장', () =>
      stack(
        hint('15초 · 저장 안 함'),
        draft
          ? b('compare', escape(draft.name) + (original ? ' · 장착' : ' · 편집 중') + ' ⇄', () => {
              original = !original
              ui.refresh()
            })
          : '',
        row(
          b('line', '일렬 표적', () => train('line')),
          b('pair', '흩어진 표적', () => train('pair')),
        ),
        row(
          b('charge', '충전 인형', () => train('charge')),
          b('miss', '피하는 인형', () => train('miss')),
        ),
      ),
    )
  }
  async start(encounter: Encounter, seats: Seat[], rematch: boolean) {
    const request = uid()
    const input = prepareSortie(this.g.t, encounter, seats, request, rematch ? 'rematch' : 'story')
    let prepared: EncounterRun | undefined = openEncounter(input)
    try {
      await this.g.send(
        { kind: 'depart', payload: input },
        () => {
          const active = this.g.t.active
          if (active && active.input.attempt === input.attempt)
            this.play(prepared ?? openEncounter(input))
        },
        request,
      )
    } finally {
      if (this.run !== prepared) {
        prepared?.dispose()
        prepared = undefined
      }
    }
  }
  resume({ input, frame }: Active) {
    try {
      this.play(restoreEncounter(input, frame, this.g.t), undefined, true)
    } catch {
      const { ui, btn: b } = this.g
      ui.show(
        'Error',
        '전투 복원 실패',
        () =>
          hint('타이틀로 돌아가면 저장 기록이 유지됩니다.') +
          row(
            b('cancel', '타이틀로', () => this.g.title()),
            b(
              'recover',
              '전투 취소 후 입구로',
              () => this.g.send({ kind: 'cancel', payload: input.attempt }, () => this.g.returnField()),
              'main',
            ),
          ),
        'compact',
        () => void this.g.title(),
      )
    }
  }
  private play(run: EncounterRun, source?: BattleRecord, resume = false) {
    const { ui } = this.g
    if (source || run.input.purpose === 'practice') this.restore = ui.suspend()
    this.run = run
    this.source = source
    this.speed = 1
    this.paused = resume
    this.accumulated = 0
    this.lastAlert = -100
    this.g.last = 0
    this.g.ui.toast('')
    this.g.field.stop()
    ui.reset('Battle')
  }
  checkpoint() {
    const active = this.g.t.active,
      r = this.run
    if (!active || !r || r.finished() || this.preview || active.frame >= r.frame) return
    const orders = r.orders()
    return this.g.send({
      kind: 'checkpoint',
      payload: { attempt: active.input.attempt, frame: r.frame, ...(orders.length ? { orders } : {}) },
    })
  }
  pause() {
    this.paused = !this.paused
    this.g.ui.refresh()
    if (this.paused) return this.checkpoint()
  }
  private issue(tactic: Order['tactic']) {
    const r = this.run
    if (!r || this.source || this.paused || this.g.ui.busy || this.g.ui.held) return
    if (r.order(tactic)) this.tacticState(r)
  }
  private tacticState(r: EncounterRun) {
    if (this.source) return
    const status = document.getElementById('r-tactic-time')
    if (!status) return
    const remaining = r.cooldown()
    const disabled = this.paused || r.finished() || remaining > 0
    for (const el of status.parentElement!.querySelectorAll('button')) el.disabled = disabled
    const last = r.lastOrder()
    const shield = last?.tactic === 'guard' ? last.frame + tactics.duration - r.frame : 0
    const text =
      shield > 0 ? '방벽 ' + seconds(shield) : remaining > 0 ? '대기 ' + seconds(remaining) : ''
    if (status.textContent !== text) status.textContent = text
  }
  hud() {
    const { ui, btn: b } = this.g
    const r = this.run!
    const disabled = this.paused || r.cooldown() > 0
    const commands = this.source
      ? ''
      : '<div class="r-tactics">' +
        b('strike', '지원 공격', () => this.issue('strike'), '', disabled) +
        b('guard', '방벽', () => this.issue('guard'), '', disabled) +
        '<span id="r-tactic-time" role="status"></span></div>'
    return `${commands}<div class="r-score">${title(r.input)}　<b id="r-time">${seconds(r.input.limit - r.frame)}</b></div>
   <div id="r-threat" role="status"></div><div id="r-hp">${r.fighters.map((u) => `<div class="${u.side}"><span>${escape(u.animal.name)}</span><meter min="0" max="${u.maxHp}" value="${u.hp}"></meter></div>`).join('')}</div>
   <div class="r-controls">${b('pause', mark(this.paused ? 'play' : 'pause') + (this.paused ? '재개' : '정지'), () => this.pause(), 'main')}
   ${b('speed', this.speed + '×', () => {
     this.speed = this.speed === 4 ? 1 : this.speed * 2
     ui.refresh()
   })}
   ${b('history', '기록', () => ui.show('Record', '전투 기록', () => events(r.input, r.moments) + hint(seconds(r.frame))))}
   ${b('stop', this.restore ? '종료' : '후퇴', () =>
     this.restore
       ? this.finish(true)
       : ui.ask(
           '후퇴',
           r.input.purpose === 'wild' ? '겨루기를 그만둘까요?' : '입구로 돌아갈까요?',
           '후퇴',
           () => {
             ui.pop()
             return this.finish(true)
           },
         ),
   )}</div>`
  }
  draw() {
    const r = this.run
    if (!r) return
    this.g.field.battle(r, r.frame / 60, this.g.prefs.calm)
    this.tacticState(r)
    document.getElementById('r-time')!.textContent = seconds(r.input.limit - r.frame)
    const threat = document.getElementById('r-threat')!
    const warning = r.hazards().filter((h) => h.kind !== 'poke')
    threat.textContent =
      r.frame - this.lastAlert < 55
        ? '충전 중단'
        : warning.map((w) => hazardNames[w.kind] + ' ' + seconds(w.release - r.frame)).join('　')
    const hp = document.getElementById('r-hp')!.children
    r.fighters.forEach((u, i) => {
      const el = hp[i] as HTMLElement
      const { x, y, visible } = this.g.field.projectBattle(u)
      el.hidden = !visible || u.hp <= 0
      el.style.transform = `translate(${x}px,${y}px) translate(-50%,-100%)`
      ;(el.lastElementChild as HTMLMeterElement).value = u.hp
    })
  }
  step(dt: number) {
    const r = this.run
    if (!r || this.paused) return
    this.accumulated += dt * 60 * this.speed
    while (this.accumulated >= 1) {
      if (this.source && r.frame === this.source.frame) {
        this.finish(this.source.end === 'retreat')
        return
      }
      const count = r.moments.length
      if (!r.tick()) {
        this.finish()
        return
      }
      this.accumulated--
      this.g.field.tick(r)
      if (!this.source) this.g.audio.step(r)
      for (let i = count; i < r.moments.length; i++)
        if (r.moments[i].kind === 'interrupt') this.lastAlert = r.frame
      if (r.finished()) {
        this.finish()
        return
      }
      if (!this.preview && (r.frame % 300 === 0 || r.lastOrder()?.frame === r.frame)) {
        this.g.ui.run(() => this.checkpoint())
        return
      }
    }
  }
  private finish(retreat = false) {
    const r = this.run!
    this.paused = true
    const result = r.record(retreat)
    if (!this.source && result.input.purpose === 'wild') {
      const animal = wildAt(result.input.encounter)
      this.clear()
      this.g.returnField()
      if (result.end === 'won' && !this.g.t.seen.includes(animal.id)) {
        this.g.ui.run(() =>
          this.g.send(
            { kind: 'tame', payload: result },
            () => {
              this.g.ui.refresh()
              this.g.ui.toast(passives[animal.passive].title + ' 습득')
            },
            result.input.attempt.split('/')[2],
          ),
        )
      } else this.g.ui.toast(animal.name + ' · ' + (result.end === 'won' ? '승리' : endings[result.end]))
      return
    }
    if (this.restore) {
      const restore = this.restore,
        original = this.source
      this.clear()
      restore()
      if (original) {
        if (!retreat || result.frame === original.frame)
          this.g.ui.toast(same(original, result) ? '기록 일치' : '기록 불일치')
      } else {
        const count = result.moments.filter(
          (m) => m.kind === 'cast' && m.node && m.element === 'bolt',
        ).length
        const interrupted = result.moments.some((m) => m.kind === 'interrupt')
        const split = result.input.units.some(
          (u) => u.side === 'dawn' && u.spell.some((node) => node.via?.card === 'split'),
        )
        const damage = result.units.filter((u) => u.side === 'dawn').reduce((n, u) => n + u.damage, 0)
        this.g.ui.toast(
          [split ? '분열 탄 ' + count + '발' : '', interrupted ? '충전 중단' : '', '피해 ' + damage]
            .filter(Boolean)
            .join(' · '),
          4500,
        )
      }
      return
    }
    this.g.ui.run(() =>
      this.g.send({ kind: retreat ? 'retreat' : 'finish', payload: result }, () => {
        this.clear()
        this.g.returnField()
        this.result(result)
      }),
    )
  }
  private result(r: BattleRecord) {
    const { btn: b, ui, t } = this.g
    const won = r.end === 'won',
      again = r.input.purpose === 'rematch'
    const missed =
      r.input.goal.kind === 'calm'
        ? r.input.goal.targets.filter((key) => r.units.some((u) => u.key === key && u.hp > 0)).length
        : 0
    const cause = r.moments.find(
      (m) => m.kind === 'interrupt' || (m.kind === 'hit' && m.shape?.kind === 'line'),
    )
    ui.show('Result', endings[r.end], () =>
      stack(
        hint(encounters[r.input.encounter][0] + ' · ' + seconds(r.frame) + (again ? ' · 재도전' : '')),
        !won ? hint('남은 목표 ' + missed + '마리 · ' + encounters[r.input.encounter][1]) : '',

        cause ? events(r.input, [cause]) : '',
        row(
          b('record', '기록', () => this.record(r)),
          b('field', won ? '현장으로' : '입구로', ui.back),
        ),
        !won
          ? row(
              b('adjust', '배치 수정', () => this.g.notebook.party(r.input.encounter, again)),
              b('retry', '다시 도전', () => this.start(r.input.encounter, t.lineup, again), 'main'),
            )
          : !again
            ? b(
                'follow',
                escape(objective(t)) + mark('next'),
                () => this.g.adventure.go(destination(t)),
                'main',
              )
            : '',
      ),
    )
  }
}
