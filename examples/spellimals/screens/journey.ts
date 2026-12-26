import type { Host } from './host'
import type { Travel, QuestId, Action } from '../campaign/types'
import {
  angles,
  crossing,
  escort,
  level,
  reported,
  availableQuests,
  questProgress,
  questStarts,
  type Quest,
  objective,
  quests,
  radios,
  signals,
  unlocked,
} from '../content/quests'
import { stories, type Story } from '../content/stories'
import { habitats, type HabitatId } from '../habitats'
import { completed, distance, places, spotsFor, type Spot } from '../field/model'
import { regions, toWorld } from '../field/world'
import { wildlife } from '../content/wild'
import { atlas, moveOnMap, pickMap } from './atlas'
import { mark, hint, row, line, stack, escape } from './flow'
import { techName } from './book'
import { springs, type Spring } from '../content/springs'
import { passives } from '../grimoire'
import { initialMember } from '../content/animals'
import type { Icon } from '../icons'

const details: Record<string, string> = {
  pen: '빈 우리 · 열린 빗장',
  mud: '방앗간 쪽으로 난 발자국',
  driver: '수레에 묻은 토끼 털',
  wheel: '종줄을 찾았다.',
  fence: '한 줄로 그을린 울타리',
  scarecrow: '불에 타지 않은 건초',
  tracks: '새끼들의 발자국',
  chime: '저녁 종소리',
  post: '오래된 소인에 묻은 붉은 흙',
  rack: '나룻배 악보',
  tree: '갈라진 나무 문양',
  well: '동 → 남 → 서',
  mirror: '북쪽 눈사면',
  shelter: '토끼 둘 · 양 하나',
  rescue: '세 마리 구조',
}
const symbols = {
  Q02: '새끼의 방울',
  Q04: '나룻배',
  Q06: '갈라진 나무',
  Q08: '북쪽 빛',
  Q09: '눈사면',
  Q10: '대피소',
}
const waypoint = (region: HabitatId) => (region === 'snowfield' ? 'shelter' : 'sign')
export function destination(t: Travel): string {
  const region = t.position.region
  const q = t.quest ? quests[t.quest] : null
  if (!q) {
    if (region === 'farm') return t.ending === 'home' ? 'tower' : 'sodam'
    return waypoint(region)
  }
  if (t.step === 'report')
    return region === 'farm'
      ? 'sodam'
      : radios.includes(q.id) && q.region === region
        ? region === 'snowfield'
          ? 'shelter'
          : 'sign'
        : 'home'
  if (q.region !== region) return q.region === 'farm' || region === 'snowfield' ? 'home' : 'exit'
  if (t.step === 'ready') return q.encounter!
  const v = t.puzzle?.values ?? []
  if (t.step === 'after') return q.id === 'Q10' ? escort[v.length] : q.after!
  switch (q.id) {
    case 'Q01':
      return 'mud'
    case 'Q02':
      return t.clues.includes('fence') ? 'tracks' : 'fence'
    case 'Q03':
      return v.length < 2 ? 'knots' : crossing[v.length]
    case 'Q05':
      return v.length ? 'red' : 'post'
    case 'Q07':
      return v.length ? 'panel' + (angles.findIndex((a, i) => a !== v[i]) + 1) : 'well'
    case 'Q09':
      return v.length ? 'print' + (v.findIndex((s) => !s) + 1) : 'shelter'
    case 'Q11':
      return 'summit'
    default:
      return q.encounter!
  }
}
// Give the map, journal and field marker the same physical destination.
export function goalSpot(t: Travel) {
  const region = t.position.region
  const target = destination(t)
  if (target !== 'exit' && target !== 'home') return { region, id: target }
  if (t.step === 'report') return { region: 'farm' as const, id: 'sodam' }
  const to = quests[t.quest!].region
  return { region: to, id: destination({ ...t, position: { ...t.position, region: to } }) }
}

export class Adventure {
  constructor(readonly g: Host) {}
  target = ''
  private pins = new Map<string, { spot: Spot; region: HabitatId }>()
  clear() {
    this.target = ''
  }
  private get t() {
    return this.g.t
  }
  hud() {
    const { btn: b, t, prefs } = this.g
    const region = t.position.region
    const target = goalSpot(t)
    const field = this.g.field
    const label =
      target.region === region ? objective(t) : habitats[target.region].name + ' · ' + objective(t)
    const goal = t.quest
      ? b(
          'goal',
          mark('next') + (prefs.hints ? escape(label) : '<span class="sr">목표</span>'),
          () => this.go(target.id, target.region),
          'goal',
        )
      : ''
    const chart = b(
      t.quest ? 'atlas' : 'goal',
      atlas(t, field.place(), field.angle(), field.destination(), true) +
        '<span>' +
        mark('map') +
        habitats[region].name +
        '</span>',
      () => this.map(),
      'mini-map',
    )
    this.pins.clear()
    const points = new Map<string, Icon>()
    if (prefs.hints) {
      if (t.quest) points.set(target.id, 'next')
      const wild = wildlife.find((a) => a.region === region)
      if (wild) points.set(wild.id, t.seen.includes(wild.id) ? 'check' : 'swords')
      if (region === 'farm') {
        points.set('sodam', 'bell')
        points.set('practice', 'swords')
        if (t.silver) points.set('shop', 'star')
      } else points.set(waypoint(region), 'bell')
      const spring = springs.find((s) => s.region === region && !t.seen.includes(s.id))
      if (spring) points.set(spring.id, 'star')
      for (const s of stories) {
        if (s.region !== region || !t.members.some((m) => m.id === s.id)) continue
        const spot = s.spots[t.stories.find((r) => r.id === s.id)?.stage ?? 0]
        if (spot && !points.has(spot)) points.set(spot, 'paw')
      }
      for (const q of availableQuests(t)) {
        if (q.region !== region || q.id === t.quest || q.id === 'Q01') continue
        const start = questStarts[q.id][0]
        if (!points.has(start)) points.set(start, q.encounter && !q.clues.length ? 'swords' : 'eye')
      }
      if (!points.has('exit')) points.set('exit', 'map')
    }
    const pins = [...points]
      .map(([id, icon]) => {
        const to = id === target.id ? target.region : region
        const spot = (to === region ? field.spots() : places[to]).find((s) => s.id === id)
        if (!spot) return ''
        const active = t.quest && target.id === id
        const key = id === target.id ? 'marker' : 'point-' + id
        this.pins.set(key, { spot, region: to })
        const button = b(
          key,
          '<i>' + mark(active ? 'next' : icon) + '</i>',
          () => this.go(id, to),
          active ? 'pin tracked' : 'pin',
        )
        return '<div class="r-anchor">' + button + '<span>' + spot.name + '</span></div>'
      })
      .join('')
    return `<div class="r-objective">${chart}${goal}</div>
 <div class="r-tools">${b('trail', mark('eye') + '<span class="sr">주변</span>', () => this.trail(), 'circle')}${b('book', mark('book') + '<span class="sr">수첩</span>', () => this.g.book(), 'circle')}${b('pause', mark('settings') + '<span class="sr">설정</span>', () => this.g.settings(), 'circle')}</div>
 ${this.g.temporary ? '<div class="r-location">임시 여행</div>' : ''}
 <div class="r-stick" aria-hidden="true"><i></i></div>
 ${pins}
 <div class="r-verb">${b('use', '주변 둘러보기', () => this.interact(), 'main')}</div>`
  }
  update() {
    const f = this.g.field,
      root = this.g.ui.root
    moveOnMap(root, f.place(), f.angle(), f.destination())
    const taken: { x: number; y: number }[] = []
    for (const pin of root.querySelectorAll<HTMLElement>('.pin')) {
      const key = pin.dataset.go!
      const { spot, region } = this.pins.get(key)!
      const id = spot.id
      const anchor = pin.parentElement!
      if (pin.dataset.target !== id) {
        pin.dataset.target = id
        pin.setAttribute('aria-label', spot.name)
      }
      anchor.hidden = region === f.place().region && !!f.nearby(id)
      if (anchor.hidden) continue
      const p = f.project(spot, region)
      const tracked = pin.classList.contains('tracked')
      const x = tracked ? Math.min(innerWidth - 50, Math.max(50, p.x)) : p.x
      const y = tracked ? Math.min(innerHeight - 112, Math.max(115, p.y - 66)) : p.y - 66
      if (
        x < 28 ||
        x > innerWidth - 28 ||
        y < 36 ||
        y > innerHeight - 88 ||
        (y < 112 && (x < innerWidth * 0.48 || x > innerWidth - 208)) ||
        (x < 208 && y < (this.t.quest ? 250 : 172)) ||
        (y > innerHeight - 220 && x < 165 && !tracked) ||
        taken.some((p) => Math.abs(p.x - x) < 50 && Math.abs(p.y - y) < 50)
      ) {
        anchor.hidden = true
        continue
      }
      taken.push({ x, y })
      anchor.style.left = x + 'px'
      anchor.style.top = y + 'px'
      anchor.style.setProperty(
        '--label-shift',
        (x < 75 ? 75 - x : Math.min(0, innerWidth - x - 75)) + 'px',
      )
    }
    const now = this.closest()
    const btn = root.querySelector<HTMLButtonElement>('[data-go="use"]')!
    btn.hidden = !now && !f.walking()
    const label = !now ? '멈추기' : now.name + ' · ' + now.verb
    if (label !== btn.textContent) btn.textContent = label
  }
  private closest() {
    const f = this.g.field
    if (f.walking()) return
    return (this.target && f.nearby(this.target)) || f.nearby()
  }
  go(id: string, region = this.t.position.region) {
    const here = this.t.position.region
    const p = (here === region ? this.g.field.spots() : spotsFor(this.t, region)).find(
      (p) => p.id === id,
    )
    if (!p) return this.map()
    if (this.g.ui.page !== 'Field') this.g.ui.reset('Field')
    this.target = id
    // Stop in front of the challenger instead of putting two animals in the same spot.
    const approach = id.startsWith('wild-') ? { x: p.x, z: p.z + 1 } : p
    if (!this.g.field.walkTo(approach, region)) this.g.ui.toast('조금 더 가까이 다가가세요.')
  }
  pointMap(x: number, y: number) {
    const point = pickMap(x, y)
    const symbol = [...wildlife, ...springs.filter((s) => !this.t.seen.includes(s.id))].find(
      (s) => distance(toWorld(s.region, s), point) <= 1.65,
    )
    if (symbol) return this.go(symbol.id, symbol.region)
    this.clear()
    this.g.ui.reset('Field')
    this.g.field.aimWorld(point)
  }
  follow() {
    const { id, region } = goalSpot(this.t)
    this.go(id, region)
  }
  trail() {
    const { ui, btn: b, field } = this.g
    ui.show(
      'Trail',
      habitats[this.t.position.region].name,
      () =>
        '<div class="r-grid">' +
        field
          .spots()
          .map((p) =>
            b(
              'walk-' + p.id,
              p.name,
              () => this.go(p.id),
              this.t.quest && p.id === destination(this.t) ? 'main' : '',
            ),
          )
          .join('') +
        '</div>' +
        row(
          b('map', '지도', () => this.map()),
          this.t.position.region !== 'farm' ? b('home', '목장으로 귀환', () => this.travel('farm')) : '',
        ),
    )
  }
  travel(region: HabitatId) {
    return this.g.send({ kind: 'travel', payload: region }, () => {
      this.clear()
      this.g.returnField()
    })
  }
  map(atExit = false) {
    const { ui, t, btn: b, field } = this.g
    const here = t.position.region
    // Registering a sign on foot opens its shortcut independently of the story.
    const quick = regions.filter((r) => r !== here && (r === 'farm' || t.signs.includes(r)))
    ui.show(
      'Map',
      atExit ? '나들목' : '여행 지도',
      () => {
        const labels = regions
          .map((region) => {
            const direct = atExit && unlocked(t, region) && region !== here
            const caption = direct ? mark('play') : ''
            return b(
              'region-' + region,
              caption + habitats[region].name,
              () => {
                if (direct) return this.travel(region)
                if (region === here) return this.trail()
                this.go(region === 'farm' ? 'sodam' : waypoint(region), region)
              },
              region === here ? 'main' : '',
            )
          })
          .join('')
        return stack(
          '<div class="r-atlas">' +
            atlas(t, field.place(), field.angle(), field.destination()) +
            '<div class="r-regions">' +
            labels +
            '</div></div>',
          !atExit && quick.length
            ? row(
                '<small>바로 이동</small>',
                ...quick.map((region) =>
                  b('quick-' + region, habitats[region].name, () => this.travel(region)),
                ),
              )
            : '',
        )
      },
      'wide',
    )
  }
  interact() {
    const f = this.g.field
    if (f.walking()) {
      f.stop()
      this.clear()
      return
    }
    const p = this.closest()
    if (!p) return this.trail()
    const { t, ui, btn: b } = this.g
    const id = p.id
    const story = stories.find(
      (s) =>
        s.region === t.position.region &&
        s.spots[t.stories.find((o) => o.id === s.id)?.stage ?? 0] === id &&
        t.members.some((m) => m.id === s.id),
    )
    if (story) {
      const body = () =>
        stack(
          hint(story.name + ' · ' + escape(t.members.find((m) => m.id === story.id)!.name) + '의 부탁'),
          ...(id === 'bead' ? ['돌', '쇠', '나무'] : ['함께하기']).map((s, i) =>
            b('story-' + i, s, () => this.story(story, id, ['stone', 'metal', 'wood'][i])),
          ),
          b(
            'inspect',
            p.verb,
            () => {
              ui.pop()
              return this.use(p)
            },
            'main',
          ),
        )
      ui.show('Talk', p.name, body, 'compact')
    } else return this.use(p)
  }
  story(story: Story, spot: string, choice: string) {
    if (spot === 'bead' && choice !== 'wood') {
      this.g.ui.toast('조금 더 가벼운 구슬을 찾아보세요.')
      return
    }
    return this.g.send(
      { kind: 'story', payload: { member: story.id, spot, ...(spot === 'bead' ? { choice } : {}) } },
      () => {
        const stage = this.t.stories.find((s) => s.id === story.id)!.stage
        const next = this.g.field.spots().find((s) => s.id === story.spots[stage])
        this.g.returnField()
        this.g.ui.toast(next ? '다음 장소 · ' + next.name : story.reward)
      },
    )
  }
  private use(p: Spot) {
    const { t, btn: b, ui } = this.g
    const id = p.id,
      q = t.quest
    const spring = springs.find((s) => s.id === id)
    if (spring) {
      if (t.seen.includes(id)) return this.flower(spring)
      return this.g.send({ kind: 'discover', payload: id }, () => {
        this.g.audio.pick()
        this.g.returnField()
        this.flower(spring)
      })
    }
    const sign = id === 'sign' || id === 'shelter'
    if (id === 'exit') return this.map(true)
    const challenger = wildlife.find((a) => a.id === id && a.region === t.position.region)
    if (challenger) return this.g.matches.wild(challenger)
    if (id === 'arrow2' && completed(t, 5)) return this.travel('woodland')
    if (id === 'shelter' && reported(t, 'Q10') && q === 'Q11' && t.step !== 'report')
      return ui.show(
        'Trail',
        '대피소',
        () => b('summit', '정상 지름길', () => this.travel('snowfield'), 'main'),
        'compact',
      )
    if (id === 'shop') return this.g.notebook.shop()
    if (id === 'practice') return this.g.matches.practice()
    if (id === 'tower') return this.g.matches.tower()
    if (id === 'sodam') return this.bell(false)
    if (id === 'sign' && t.position.region === 'farm') return this.map()
    // Inspecting the shelter also registers its waypoint in the same save.
    const readList = id === 'shelter' && q === 'Q09' && t.step === 'investigate'
    if (sign && !readList && !t.signs.includes(t.position.region))
      return this.g.send({ kind: 'discover', payload: id }, () => {
        this.g.returnField()
        this.bell(true)
      })
    if (sign && !readList && !(id === 'shelter' && q === 'Q10' && t.step === 'after'))
      return this.bell(true)
    const local = availableQuests(t).find(
      (other) =>
        other.region === t.position.region && other.id !== q && questStarts[other.id].includes(id),
    )
    if (local) {
      const offer = () => ui.show('Talk', p.name, () => this.offers('field', id), 'compact')
      if ((local.clues.includes(id) || id === 'pen') && !t.seen.includes(id))
        return this.g.send({ kind: 'discover', payload: id }, () => {
          this.g.returnField()
          offer()
        })
      return offer()
    }
    if (id === 'mill' || /^R[1-5]$/.test(id)) {
      if (!q || quests[q].encounter !== id || t.step !== 'ready') {
        const gate = Object.values(quests).find((quest) => quest.encounter === id)!
        if (reported(t, gate.id)) return ui.toast('진정 완료')
        return ui.toast(
          q === gate.id
            ? objective(t)
            : (availableQuests(t).find((quest) => quest.region === t.position.region)?.name ?? p.name),
        )
      }
      return this.g.matches.gate(quests[q].encounter!)
    }
    const inspect = (choice?: string) => {
      const action: Action = choice
        ? { kind: 'solve', payload: { spot: id, choice } }
        : { kind: 'inspect', payload: id }
      return this.g.send(action, () => {
        this.g.returnField()
        const v = this.t.puzzle?.values
        if (id.startsWith('panel') && v) ui.toast(['북', '동', '남', '서'][+v[+id.slice(-1) - 1]] + '쪽')
        else if (
          details[id] &&
          (this.g.prefs.captions ||
            !this.g.prefs.hints ||
            ['pen', 'post', 'well', 'shelter'].includes(id))
        )
          ui.toast(details[id])
      })
    }
    if (q === 'Q03' && t.step === 'investigate' && id === 'knots')
      return ui.show(
        'Puzzle',
        '닻을 묶은 매듭',
        () =>
          row(
            b('outer', '바깥 줄', () => inspect('outer')),
            b('inner', '안쪽 줄', () => inspect('inner')),
          ),
        'compact',
      )
    if (q === 'Q09' && id.startsWith('print') && !t.puzzle?.values.length)
      return ui.toast('대피소 · 귀가 명부')
    if (q === 'Q09' && t.step === 'investigate' && id.startsWith('print'))
      return ui.show(
        'Puzzle',
        '눈 위의 흔적',
        () =>
          hint(id === 'print3' ? '발굽이 둘로 갈라져 있다.' : '작은 발이 한 쌍씩 나란히 찍혀 있다.') +
          row(
            b('rabbit', '토끼', () => inspect('rabbit')),
            b('sheep', '양', () => inspect('sheep')),
          ),
        'compact',
      )
    if (q === 'Q11' && t.step === 'investigate' && id === 'summit') return this.signals()
    // Looking at another animal's clue must never attempt the selected puzzle.
    const canSolve =
      q &&
      quests[q].region === t.position.region &&
      ((t.step === 'after' && (quests[q].after === id || (q === 'Q10' && escort.includes(id)))) ||
        (t.step === 'investigate' &&
          (quests[q].clues.includes(id) ||
            (q === 'Q03' && (id === 'left' || id === 'right')) ||
            (q === 'Q05' && ['post', 'dry', 'red'].includes(id)) ||
            (q === 'Q07' && (id === 'well' || id.startsWith('panel'))) ||
            readList)))
    if (!canSolve) {
      if (!t.seen.includes(id))
        return this.g.send({ kind: 'discover', payload: id }, () => {
          this.g.returnField()
          ui.toast(details[id] ?? p.name)
        })
      return ui.toast(details[id] ?? p.name)
    }
    return inspect()
  }
  signals() {
    const { ui, btn: b } = this.g
    ui.show(
      'Puzzle',
      '저녁 여섯 시',
      () =>
        hint('집으로 돌아오는 신호와 산사태 경보') +
        stack(
          ...(Object.keys(symbols) as (keyof typeof symbols)[]).map((k) => {
            const v = this.t.puzzle?.values.find((x) => x.startsWith(k + ':'))?.split(':')[1]
            return row(
              line(
                symbols[k],
                v && v !== signals[k]
                  ? '다시 살피기 · ' + quests[k].name
                  : v
                    ? '기록 일치'
                    : quests[k].name,
              ),
              ...(['home', 'danger'] as const).map((s) =>
                b(
                  k + '-' + s,
                  s === 'home' ? '집' : '산사태',
                  () =>
                    this.g.send(
                      { kind: 'solve', payload: { spot: 'summit', choice: k + ':' + s } },
                      () => {
                        if (this.t.step === 'report') {
                          this.g.returnField()
                          ui.toast('신호 분리 완료')
                        } else ui.refresh()
                      },
                    ),
                  s === v ? 'selected' : '',
                ),
              ),
            )
          }),
        ),
    )
  }
  private switchQuest(id: QuestId | null) {
    const action: Action =
      !id || questProgress(this.t, id) ? { kind: 'focus', payload: id } : { kind: 'accept', payload: id }
    return this.g.send(action, () => {
      this.clear()
      this.g.field.stop()
      this.g.returnField()
    })
  }
  private request(q: Quest) {
    if (this.g.field.nearby('sodam')) return this.bell(false)
    return this.go(questStarts[q.id][0], q.region)
  }
  offers(where: 'journal' | 'bell' | 'sign' | 'field', spot?: string) {
    const { t, btn: b } = this.g
    const journal = where === 'journal'
    const list = availableQuests(t).filter(
      (q) =>
        (journal || where === 'bell' || q.region === t.position.region) &&
        (!spot || questStarts[q.id].includes(spot)),
    )
    const canReport =
      t.quest &&
      t.step === 'report' &&
      (where === 'bell' ||
        (where === 'sign' && quests[t.quest].region === t.position.region && radios.includes(t.quest)))
    const current = t.quest
    return stack(
      canReport && current
        ? b('report', quests[current].name + ' · 보고', () => this.report(current), 'main')
        : '',
      journal && current
        ? row(
            b('track', line(quests[current].name, objective(t)), () => this.follow(), 'main'),
            b('untrack', '잠시 미루기', () => this.switchQuest(null)),
          )
        : '',
      ...list
        .filter((q) => q.id !== current)
        .map((q) => {
          const paused = questProgress(t, q.id)
          const prize = [
            q.join !== null ? initialMember(q.join).name + ' 합류' : '',
            q.tech ? techName(q.tech) : '귀가 방울',
          ]
            .filter(Boolean)
            .join(' · ')
          const label = paused
            ? paused.step === 'report'
              ? '보고 준비'
              : '이어하기'
            : journal
              ? '찾아가기'
              : '수락'
          return b(
            (paused ? 'focus-' : journal ? 'find-' : 'accept-') + q.id,
            line(q.name, habitats[q.region].name + ' · ' + prize) + label,
            () => (journal && !paused ? this.request(q) : this.switchQuest(q.id)),
            'tile',
          )
        }),
    )
  }
  bell(remote: boolean) {
    const { t, btn: b, ui } = this.g
    ui.show(
      'Talk',
      remote ? (t.position.region === 'snowfield' ? '대피소' : '이정표') : '목장 종',
      () =>
        this.offers(remote ? 'sign' : 'bell') +
        row(
          remote ? b('map', '지도', () => this.map()) : '',
          t.ending === 'home' && !remote ? b('parade', '행렬 다시 보기', () => this.g.parade()) : '',
          b('journal', '의뢰 수첩', () => this.g.notebook.quests()),
          b('later', '닫기', ui.back),
        ),
      'compact',
    )
  }
  private flower(s: Spring) {
    const { ui, btn: b, t } = this.g
    const skill = passives[s.passive]
    ui.show(
      'Reward',
      skill.title,
      () =>
        stack(
          hint(skill.detail),
          ...t.members.map((m) =>
            b(
              'teach-' + m.id,
              this.g.face(m) +
                line(escape(m.name), passives[m.passive].title) +
                (m.passive === s.passive ? '장착 중' : '장착'),
              () =>
                this.g.send({ kind: 'equip', payload: { member: m.id, passive: s.passive } }, () => {
                  this.g.returnField()
                  ui.toast(m.name + ' · ' + skill.title)
                }),
              'tile',
              m.passive === s.passive,
            ),
          ),
          b('later', '나중에', ui.back),
        ),
      'compact',
    )
  }
  report(id: QuestId) {
    const { ui, btn: b } = this.g
    return this.g.send({ kind: 'report', payload: id }, () => {
      const t = this.t,
        q = quests[id]
      this.g.audio.pick()
      if (id === 'Q11') return this.g.parade()
      this.g.returnField()
      ui.show(
        'Reward',
        q.name,
        () =>
          stack(
            `<div class="r-award">${mark('star')} 무리 Lv.${level(t)}<small>경험치 +100　·　은화 +${q.silver}</small></div>`,
            q.join !== null
              ? row(
                  this.g.face(t.members.find((m) => m.id === q.join)!),
                  escape(t.members.find((m) => m.id === q.join)!.name) + ' 합류',
                )
              : '',
            q.tech ? hint('마법 · ' + techName(q.tech)) : '',
            row(
              b(
                'learn',
                q.join !== null
                  ? escape(t.members.find((m) => m.id === q.join)!.name)
                  : id === 'Q01'
                    ? escape(t.members.find((m) => m.id === 2)!.name)
                    : '동료 살펴보기',
                () => {
                  ui.pop()
                  this.g.notebook.member(q.join ?? (id === 'Q01' ? 2 : 0))
                },
                'main',
              ),
              b('later', '확인', ui.back),
            ),
          ),
        'compact',
      )
    })
  }
}
