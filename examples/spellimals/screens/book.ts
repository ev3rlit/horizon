import type { Host } from './host'
import { hint, mark, escape, line, row, stack } from './flow'
import type { Member, MemberId, EditChoice, Encounter, Seat, Cell } from '../campaign/types'
import {
  editCapacity,
  compileMember,
  initialMember,
  removeEdit,
  validateEdits,
} from '../content/animals'
import { level, objective, chapterOrder, reported, unlocked } from '../content/quests'
import { stories } from '../content/stories'
import { products } from '../content/shop'
import { species } from '../species'
import { habitats } from '../habitats'
import { spellName } from '../spell'
import { casting, passives, skills, contracts, type Passive } from '../grimoire'
import { places } from '../field/model'

const edits = { split: '삼중 분열', pierce: '관통', echo: '메아리', nova: '잔류 에너지' }
const details = {
  split: '적중 시 탄 3발',
  pierce: '관통 +3',
  echo: '18틱 뒤 65%로 반복',
  nova: '만료 시 장판',
}
export const techName = (id: string) =>
  edits[id as keyof typeof edits] ?? passives[id as Passive]?.title ?? contracts.stride.title
const cells: Cell[] = ['FL', 'FC', 'FR', 'BL', 'BC', 'BR']
const labels = ['왼쪽', '가운데', '오른쪽']
const inventory = [...products, { id: 'keeperBell', name: '귀가 방울', effect: '기념 외형' }]
const itemName = (key: string | null) => inventory.find((i) => i.id === key)?.name ?? '없음'
const heldBy = (m: Member, key: string) => m.gear === key || m.look === key
export function passiveChoices(id: MemberId, learned: readonly string[]) {
  const known = learned.filter((key): key is Passive => Object.hasOwn(passives, key))
  return [...new Set([initialMember(id).passive, ...known])]
}
export function seatAt(seats: Seat[], member: MemberId, cell: Cell) {
  const from = seats.find((s) => s.member === member)
  const to = seats.find((s) => s.cell === cell)
  if (!from && !to) return false
  if (from) {
    if (to) to.cell = from.cell
    from.cell = cell
  } else if (to) to.member = member
  return true
}
export class Notebook {
  constructor(private g: Host) {}
  private get t() {
    return this.g.t
  }
  private find(id: MemberId) {
    return this.t.members.find((m) => m.id === id)!
  }
  open() {
    const { ui, btn: b } = this.g
    ui.show('Journal', '수첩', () => {
      const t = this.t
      return (
        hint('Lv.' + level(t) + '　·　경험치 ' + t.xp + '　·　' + t.silver + ' 은화') +
        b('quests', line('의뢰', escape(objective(t))) + mark('next'), () => this.quests(), 'tile') +
        '<div class="r-grid">' +
        b('team', mark('paw') + '동료', () => this.team()) +
        b('party', mark('swords') + '출전 편성', () => this.party()) +
        b('bag', '가방', () => this.shop(true)) +
        b('map', '지도', () => this.g.map()) +
        b('records', '기록', () => this.g.matches.archive()) +
        b('practice', '연습장', () => this.g.matches.practice()) +
        '</div>' +
        row(
          b('home', '목장으로', () => this.g.adventure.travel('farm')),
          b('settings', mark('settings') + '설정', () => this.g.settings()),
        )
      )
    })
  }
  quests() {
    const { ui, btn: b } = this.g
    ui.show('Quest', '의뢰', () => {
      const t = this.t
      const available = stories.filter(
        (s) => t.members.some((m) => m.id === s.id) && unlocked(t, s.region),
      )
      return stack(
        this.g.adventure.offers('journal'),
        b('map', mark('map') + '지도', () => this.g.map()),
        available.length ? '<h3>동료 일화</h3>' : '',
        ...available.map((s) => {
          const run = t.stories.find((r) => r.id === s.id)
          const id = s.spots[run?.stage ?? 0]
          const label = escape(this.find(s.id).name) + ' · ' + s.name
          if (!id) return line('✓ ' + label, s.reward)
          return b(
            'story-' + s.id,
            line(
              label,
              habitats[s.region].name + ' · ' + places[s.region].find((p) => p.id === id)!.name,
            ),
            () => this.g.adventure.go(id, s.region),
            'tile',
          )
        }),
        ...chapterOrder
          .filter((q) => reported(t, q.id))
          .map((q) =>
            row('<b>✓ ' + q.name + '</b>', q.tech ? '<small>' + techName(q.tech) + '</small>' : ''),
          ),
      )
    })
  }
  team() {
    const { ui, btn: b } = this.g
    ui.show('Team', '동료', () =>
      stack(
        ...this.t.members.map((m) => {
          const a = compileMember(m, level(this.t))
          return b(
            'animal-' + m.id,
            this.g.face(m) +
              line(
                escape(m.name) +
                  ' · ' +
                  species[m.species].name +
                  (this.t.leader === m.id
                    ? '　대표'
                    : this.t.lineup.some((s) => s.member === m.id)
                      ? '　출전'
                      : ''),
                spellName(a.spell[0]) + ' · ' + passives[m.passive].title + ' · 체력 ' + a.stats.health,
              ) +
              mark('next'),
            () => this.member(m.id),
            'tile',
          )
        }),
      ),
    )
  }
  member(id: MemberId) {
    const { ui, btn: b } = this.g
    let draft = structuredClone(this.find(id))
    let parent = 'root'
    const changed = () => JSON.stringify(draft) !== JSON.stringify(this.find(id))
    const close = () =>
      changed()
        ? ui.ask('편집 취소', '변경 사항을 버릴까요?', '버리기', () => {
            ui.pop()
            ui.pop()
          })
        : ui.pop()
    const apply = () =>
      this.g.send(
        {
          kind: 'equip',
          payload: { member: id, passive: draft.passive, pact: draft.pact, edits: draft.edits },
        },
        () => {
          draft = structuredClone(this.find(id))
          ui.pop()
          ui.toast('적용 완료')
        },
      )
    const actions = () =>
      row(
        b('test', '연습', () => this.g.matches.practice(draft)),
        b('apply', '적용', apply, 'main', !changed()),
      )
    const summary = (inEditor = false) => {
      const current = compileMember(this.find(id), level(this.t)),
        a = compileMember(draft, level(this.t)),
        c = casting(a),
        before = casting(current)
      const delta = (from: number, to: number) => (from === to ? String(to) : from + ' → ' + to)
      return row(
        this.g.face(draft),
        line(
          (inEditor ? escape(draft.name) + ' · ' : '') + spellName(a.spell[0]),
          `체력 ${a.stats.health}　위력 ${a.stats.power}　에너지 ${a.stats.mana}<br>충전 ${delta(before.wind, c.wind)}틱　비용 ${delta(before.mana, c.mana)}　재사용 ${c.rest}틱`,
        ),
      )
    }
    const edit = () =>
      ui.show('Edit', '마법 조립', () => {
        const nodes = [
          { id: 'root', name: '기본 마법' },
          ...draft.edits
            .filter((e) => ['split', 'nova'].includes(e.tech))
            .map((e) => ({ id: e.id, name: edits[e.tech] })),
        ]
        const options = (Object.keys(edits) as EditChoice['tech'][]).filter(
          (k) => this.t.learned.includes(k) && !draft.edits.some((e) => e.tech === k),
        )
        return stack(
          summary(true),
          '<h3>편집 칸　' + draft.edits.length + ' / ' + editCapacity(level(this.t)) + '</h3>',
          ...draft.edits.map((e) =>
            b(
              'remove-' + e.id,
              line(
                (nodes.find((n) => n.id === e.parent)?.name ?? '') + ' → ' + edits[e.tech],
                details[e.tech],
              ) + '제거',
              () => {
                const keep = removeEdit(draft.edits, e.id)
                const removed = draft.edits.filter((item) => !keep.includes(item))
                ui.ask('연결 해제', removed.map((r) => edits[r.tech]).join(' · '), '제거', () => {
                  draft.edits = keep
                  parent = 'root'
                  ui.pop()
                })
              },
              'tile',
            ),
          ),
          nodes.length > 1
            ? row(
                ...nodes.map((n) =>
                  b(
                    'node-' + n.id,
                    n.name,
                    () => {
                      parent = n.id
                      ui.refresh()
                    },
                    parent === n.id ? 'selected' : '',
                  ),
                ),
              )
            : '',
          ...options.map((tech) => {
            const next = { ...draft, edits: [...draft.edits, { id: tech, tech, parent }] }
            let reason = ''
            try {
              validateEdits(next, level(this.t), this.t.learned)
            } catch (err) {
              reason =
                err instanceof Error && err.message === 'edit.capacity' ? '빈칸 없음' : '연결 불가'
            }
            return b(
              'add-' + tech,
              line('＋ ' + edits[tech], reason || details[tech]),
              () => {
                draft = next
                ui.refresh()
              },
              'tile',
              !!reason,
            )
          }),
          actions(),
        )
      })
    ui.show(
      'Member',
      this.find(id).name,
      () => {
        const m = this.find(id)
        const canEdit = this.t.learned.some((key) => Object.hasOwn(edits, key))
        const choices = passiveChoices(id, this.t.learned)
        return stack(
          summary(),
          line(skills[m.skill].title, skills[m.skill].detail),
          '<h3>패시브' +
            (m.passive !== draft.passive
              ? '　' + passives[m.passive].title + ' → ' + passives[draft.passive].title
              : '') +
            '</h3>',
          '<div class="r-grid">' +
            choices
              .map((k) =>
                b(
                  'passive-' + k,
                  passives[k].title,
                  () => {
                    draft.passive = k
                    ui.refresh()
                  },
                  draft.passive === k ? 'selected' : '',
                ),
              )
              .join('') +
            '</div>',
          hint(passives[draft.passive].detail),
          this.t.learned.includes('stride')
            ? b(
                'stride',
                line(contracts.stride.title, contracts.stride.detail),
                () => {
                  draft.pact = draft.pact ? null : 'stride'
                  ui.refresh()
                },
                draft.pact ? 'selected' : '',
              )
            : '',
          b(
            'edit',
            line(
              '마법 조립',
              draft.edits.map((e) => edits[e.tech]).join(' · ') ||
                (canEdit ? '빈칸 ' + editCapacity(level(this.t)) : '삼중 분열 또는 관통 필요'),
            ),
            edit,
            'tile',
            !canEdit,
          ),
          actions(),
          m.gear || m.look ? hint([m.gear, m.look].filter(Boolean).map(itemName).join(' · ')) : '',
          row(
            b(
              'rename',
              '이름 변경',
              () =>
                ui.show(
                  'Rename',
                  '이름 변경',
                  () =>
                    '<input id="animal-name" autofocus maxlength="12" value="' +
                    escape(m.name) +
                    '">' +
                    b(
                      'renameApply',
                      '저장',
                      () =>
                        this.g.send(
                          {
                            kind: 'rename',
                            payload: {
                              member: id,
                              name: document.querySelector<HTMLInputElement>('#animal-name')!.value,
                            },
                          },
                          () => {
                            ui.pop()
                            ui.pop()
                            this.member(id)
                          },
                        ),
                      'main',
                    ),
                  'compact',
                ),
              '',
              changed(),
            ),
            b(
              'lead',
              this.t.leader === id ? '대표' : '대표 지정',
              () =>
                this.g.send({ kind: 'leader', payload: id }, () => {
                  ui.toast('대표 변경')
                  ui.pop()
                }),
              '',
              changed() || !this.t.lineup.some((s) => s.member === id),
            ),
          ),
        )
      },
      'wide',
      close,
    )
  }
  shop(bag = false) {
    const { ui, btn: b } = this.g
    ui.show(bag ? 'Bag' : 'Shop', bag ? '가방' : '수선집', () => {
      const t = this.t
      const items = bag ? inventory.filter((it) => t.owned.includes(it.id)) : products
      return stack(
        hint(t.silver + ' 은화'),
        ...items.map((item) => {
          const id = item.id,
            owner = t.members.find((m) => heldBy(m, id))
          const locked = 'unlock' in item && !reported(t, item.unlock)
          const price = 'price' in item ? item.price : 0
          const buy = () =>
            ui.ask(
              item.name + ' 구매',
              price + ' 은화 · 잔액 ' + (t.silver - price) + ' 은화',
              '구매',
              () =>
                this.g.send({ kind: 'buy', payload: id }, () => {
                  ui.pop()
                  ui.toast(item.name + ' 구매 완료')
                }),
            )
          const label = bag
            ? owner
              ? escape(owner.name) + ' 착용'
              : '장착'
            : locked
              ? '입고 전'
              : t.owned.includes(id)
                ? '구매 완료'
                : price + ' 은화'
          return b(
            'item-' + id,
            line(item.name, item.effect) + label,
            bag ? () => this.wear(id, item.name) : buy,
            'tile',
            !bag && (locked || t.owned.includes(id) || price > t.silver),
          )
        }),
        !items.length ? hint('빈 가방') : '',
        bag ? '' : b('bag', '가방', () => this.shop(true), 'main'),
      )
    })
  }
  wear(id: string, title: string) {
    const { ui, btn: b, t } = this.g
    ui.show('Team', title, () =>
      stack(
        ...t.members.map((m) => {
          const owner = t.members.find((a) => heldBy(a, id)),
            off = owner === m
          const slot = ['scarf', 'bell', 'knot'].includes(id) ? 'gear' : 'look'
          const next = off ? null : id
          const a = compileMember({ ...m, [slot]: next }, level(t))
          return b(
            'wear-' + m.id,
            this.g.face(m) +
              line(
                escape(m.name) + ' · ' + (off ? '해제' : '장착'),
                `체력 ${a.stats.health} · 에너지 ${a.stats.mana} · 위력 ${a.stats.power}`,
              ),
            () => {
              ui.ask(
                title,
                owner
                  ? escape(owner.name) + (off ? ' 착용 해제' : ' → ' + escape(m.name))
                  : escape(m.name) + ' 장착',
                '확인',
                () =>
                  this.g.send({ kind: 'equip', payload: { member: m.id, [slot]: next } }, () => {
                    ui.pop()
                    ui.pop()
                  }),
              )
            },
            'tile',
          )
        }),
      ),
    )
  }
  party(encounter?: Encounter, rematch = false) {
    const { ui, btn: b } = this.g
    const start = structuredClone(this.t.lineup)
    let seats = structuredClone(start),
      selected: MemberId | undefined
    const assign = (c: Cell) => {
      if (selected === undefined) selected = seats.find((s) => s.cell === c)?.member
      else if (seatAt(seats, selected, c)) selected = undefined
      else ui.toast('교체할 동료 선택')
      ui.refresh()
    }
    ui.show(
      'Party',
      '출전 편성',
      () => {
        const choose = (id: MemberId) => {
          selected = selected === id ? undefined : id
          ui.refresh()
        }
        const tile = (m: Member) =>
          b(
            'choose-' + m.id,
            this.g.face(m) + escape(m.name),
            () => choose(m.id),
            selected === m.id ? 'selected' : '',
          )
        return stack(
          row(...this.t.members.map(tile)),
          '<div class="r-seats">' +
            cells
              .map((c, i) => {
                const s = seats.find((s) => s.cell === c)
                return b(
                  'cell-' + c,
                  line(
                    (c.startsWith('F') ? '전열' : '후열') + ' · ' + labels[i % 3],
                    s ? escape(this.find(s.member).name) : '빈자리',
                  ),
                  () => assign(c),
                  s && s.member === selected ? 'selected' : '',
                )
              })
              .join('') +
            '</div>',
          row(
            b('reset', '초기화', () => {
              seats = structuredClone(start)
              selected = undefined
              ui.refresh()
            }),
            b('inspect', '상세', () => this.member(selected ?? seats[0].member)),
            b(
              'deploy',
              encounter ? '출전' : '저장',
              () =>
                encounter
                  ? this.g.matches.start(encounter, seats, rematch)
                  : this.g.send({ kind: 'arrange', payload: seats }, () => ui.pop()),
              'main',
            ),
          ),
        )
      },
      'wide',
    )
    ui.root.ondragstart = (e) => {
      const key = (e.target as Element).closest<HTMLButtonElement>('[data-go]')?.dataset.go
      if (key?.startsWith('choose-')) e.dataTransfer?.setData('text/plain', key)
    }
    ui.root.ondragover = (e) => {
      if (ui.page === 'Party') e.preventDefault()
    }
    ui.root.ondrop = (e) => {
      if (ui.page !== 'Party') return
      const key = (e.target as Element).closest<HTMLButtonElement>('[data-go]')?.dataset.go
      const id = e.dataTransfer?.getData('text/plain').split('-')[1]
      const animal = this.t.members.find((m) => String(m.id) === id)
      if (key?.startsWith('cell-') && animal) {
        selected = animal.id
        assign(key.slice(5) as Cell)
      }
    }
  }
}
