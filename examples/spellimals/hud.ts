import type { Observation, VisualPlan } from './presentation'
import { skills, passives, contracts, slotLabel, shieldRules, wardRank } from './grimoire'
import type { Battle, Fighter } from './battle'
import { champion } from './battle'
import {
  cards,
  formTrait,
  preview,
  recruit,
  requiresTarget,
  sides,
  trait,
  type Card,
  type PickCard,
  type Side,
} from './cards'
import { castIntervals, hz } from './gas'
import { elementName, motionName, nodeCount, spellName, triggerName } from './spell'
import { icon } from './icons'
import { face, illustration, specimen } from './plates'
import { habitats, places, type HabitatId } from './habitats'
import { kindOf } from './herd'
import { coatOf, species, speciesOf } from './species'
import type { viewport } from './view'
import type { Journey } from './journey'

export const byId = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export const pad = (n: number) => String(n).padStart(2, '0')
export const teamName = { dawn: '아침 무리', dusk: '저녁 무리' }
export const title = { dawn: '승리', dusk: '패배', draw: '무승부' }
export const teamTag = (side: Side) => icon(side === 'dawn' ? 'sun' : 'moon') + teamName[side]

export function portrait(u: Fighter) {
  return `<i class="face ${u.side} ${u.elite ? 'elite' : ''}"><img alt="" src="${face(kindOf(u), coatOf(u.animal, u.side))}"></i>`
}
export function board(fight: Battle, view: Awaited<ReturnType<typeof viewport>>) {
  byId('round').textContent = pad(fight.round)
  byId('round').classList.toggle('long', fight.round >= 100)
  byId('roundBadge').classList.toggle(
    'guardian',
    fight.teams.dusk.some((u) => u.elite),
  )
  for (const side of sides)
    byId(side + 'Ward').textContent = fight.rally?.side === side ? '연패 방벽 +' + fight.rally.barrier : ''
  byId('seed').textContent = String(fight.seed)
  byId('roster').innerHTML = fight.teams.dawn
    .map(
      (u) =>
        `<button class="hero" data-unit="${u.body.actor.id}" title="${u.animal.name} · ${species[kindOf(u)].name} · ${spellName(u.animal.spell[0])} · ${skills[u.animal.skill].title} · ${passives[u.animal.passive].title}">${portrait(u)}<span>${u.animal.name}</span><small>${skills[u.animal.skill].title}</small></button>`,
    )
    .join('')
  byId('roster').scrollLeft = 0
  const members = byId('roster').querySelectorAll('button')
  const crowd = fight.fighters.length
  byId('bars').classList.toggle('crowded', crowd > 12)
  byId('numbers').classList.toggle('crowded', crowd > 12)
  const bars = fight.fighters.map((u) => {
    const button = document.createElement('button')
    button.className = 'life ' + u.side + (u.elite ? ' elite' : '')
    button.dataset.unit = String(u.body.actor.id)
    button.setAttribute('aria-label', teamName[u.side] + ' ' + u.animal.name + ' 마법 보기')
    button.innerHTML = '<span><u hidden></u><b></b><i></i><em></em></span><small></small><strong></strong>'
    return {
      u,
      button,
      barrier: button.querySelector('u')!,
      ward: button.querySelector('b')!,
      status: button.querySelector('small')!,
      cast: button.querySelector('strong')!,
      health: button.querySelector('i')!,
      mana: button.querySelector('em')!,
    }
  })
  byId('bars').replaceChildren(...bars.map((b) => b.button))
  // One rolling damage, healing and absorption total per fighter. The HUD
  // reuses these elements and only shows the largest bursts in a crowd.
  const labels = fight.fighters.flatMap((target) =>
    ['hit', 'heal', 'ward'].map((kind) => ({
      target,
      el: document.createElement('strong'),
      frame: -100,
      last: -100,
      amount: 0,
      kind,
    })),
  )
  const totals = new Map<number, (typeof labels)[number]>()
  for (const l of labels) {
    l.el.className = l.kind + ' ' + l.target.side
    l.el.hidden = true
    totals.set(l.target.body.actor.id * 3 + (l.kind === 'ward' ? 2 : Number(l.kind === 'heal')), l)
  }
  byId('numbers').replaceChildren(...labels.map((l) => l.el))
  function step() {
    for (const c of fight.events) {
      if ((!['hit', 'heal'].includes(c.kind) && c.ward !== 'absorb') || !c.amount) continue
      const l = totals.get(c.unit * 3 + (c.kind === 'ward' ? 2 : Number(c.kind === 'heal')))!
      if (fight.frame - l.frame > 23) {
        l.frame = fight.frame
        l.amount = 0
      }
      l.last = fight.frame
      l.amount += c.amount
    }
  }
  function update(calm: boolean, after: number, visual: VisualPlan, observation: Observation) {
    const seconds = Math.floor(fight.frame / hz)
    const stamp = pad(Math.floor(seconds / 60)) + ':' + pad(seconds % 60)
    if (byId('clock').textContent !== stamp) byId('clock').textContent = stamp
    for (const side of sides) {
      const label = byId(side + 'Count'),
        count = String(fight.active(side).length)
      if (label.textContent !== count) label.textContent = count
      byId(side + 'HP').style.transform = 'scaleX(' + fight.remaining(side) + ')'
    }
    const occupied: { x: number; y: number }[] = []
    const narrow = window.innerWidth < 720
    const gap = crowd > 12 ? (narrow ? 22 : 36) : narrow ? 41 : 62
    for (const { u, button, health, mana, ward, barrier, status, cast } of bars) {
      const selected = observation.mode === 'focus' && observation.actor === u.body.actor.id
      button.classList.toggle('observed', selected)
      if (u.side === 'dawn') members[u.animal.id].classList.toggle('observed', selected)
      if (u.side === 'dawn') members[u.animal.id].classList.toggle('fallen', !u.hp)
      const p = view.project(u, view.top(u) + 0.42)
      button.hidden = !p.visible || !u.hp
      if (button.hidden) continue
      // Resolve only near collisions. Keep the label anchored to its owner.
      for (
        let tries = 0;
        tries < 2 && occupied.some((o) => Math.abs(p.x - o.x) < gap && Math.abs(p.y - o.y) < 17);
        tries++
      )
        p.y -= 18
      occupied.push(p)
      button.style.transform = `translate(${Math.round(p.x)}px,${Math.round(p.y)}px) translate(-50%,-62%)`
      health.style.transform = 'scaleX(' + u.hp / u.maxHp + ')'
      const actor = u.body.actor
      mana.style.transform = 'scaleX(' + actor.read('Mana') / actor.read('Reservoir') + ')'
      const shield = actor.read('Ward')
      barrier.hidden = !actor.read('Barrier')
      barrier.style.transform = 'scaleX(' + actor.read('Barrier') / 45 + ')'
      ward.style.transform = 'scaleX(' + shield / actor.read('WardLimit') + ')'
      const end = u.skillEnd || u.release
      cast.hidden = !end
      if (end)
        cast.style.transform = 'scaleX(' + Math.max(0, 1 - (end - fight.frame) / Math.max(u.wind, 1)) + ')'
      const left = u.skillEnd - fight.frame
      const title =
        u.stun > fight.frame
          ? '기절'
          : u.silence > fight.frame
            ? '침묵'
            : left > 0
              ? skills[u.animal.skill].title + (left > 60 ? ' ' + (left / hz).toFixed(1) : '')
              : u.channel > fight.frame
                ? '집중 중'
                : u.noticeEnd > fight.frame
                  ? u.notice
                  : u.cursed > fight.frame
                    ? '저주'
                    : u.blessed > fight.frame
                      ? '축복'
                      : ''
      if (status.textContent !== title) status.textContent = title
      status.hidden =
        !title ||
        (crowd > 12 && !selected && !visual.analysis && !button.classList.contains('tracked') && left < 90)
      status.classList.toggle('breaking', u.shattered + 45 > fight.frame)
      button.title =
        u.animal.name + ' · 보호막 ' + shield + ' · 체력 ' + u.hp + ' · 방벽 ' + actor.read('Barrier')
    }
    let shown = 0
    const limit = Math.min(narrow ? 7 : 24, visual.labels)
    for (const { target, el, last, amount, kind } of labels.sort((a, b) => b.amount - a.amount)) {
      const life = (fight.frame + after - last) / (visual.analysis ? 52 : 38)
      el.hidden = life >= 1 || shown >= limit || (kind === 'ward' && !visual.analysis)
      if (el.hidden) continue
      const text = (kind === 'heal' ? '+' : '') + amount
      if (el.textContent !== text) el.textContent = text
      const p = view.project(target, view.top(target) + 0.45)
      if (!p.visible) {
        el.hidden = true
        continue
      }
      const x = p.x + (kind === 'ward' ? 0 : kind === 'heal' ? -1 : 1) * (crowd > 12 ? 12 : 18)
      let y = p.y - (calm ? 48 : 37 + life * 32)
      for (
        let tries = 0;
        tries < 3 && occupied.some((o) => Math.abs(x - o.x) < gap + 8 && Math.abs(y - o.y) < 24);
        tries++
      )
        y -= 25
      if (y < 24 || occupied.some((o) => Math.abs(x - o.x) < gap + 8 && Math.abs(y - o.y) < 24)) {
        el.hidden = true
        continue
      }
      occupied.push({ x, y })
      shown++
      el.style.transform = `translate(${Math.round(x)}px,${Math.round(y)}px) translate(-50%,-100%)`
      el.style.opacity = String(Math.min(1, (1 - life) * 2.75))
    }
  }
  return { step, update }
}

function hint(u: Fighter, c: Card) {
  const change = preview(u.animal, c)
  if (c.id === 'shield') {
    const rank = wardRank(u.animal.spell)
    return change
      ? '보호막 ' + rank + ' → ' + (rank + 1) + ' / ' + shieldRules.levels
      : '최대 강화 ' + rank + ' / ' + shieldRules.levels
  }
  if (!change) return c.action.kind === 'stat' ? '이미 최대치' : '호환 마법 없음'
  if (change.kind === 'edit') {
    const { nodes } = change
    if (nodes.length > 1) return nodes.length + '곳 중 무작위'
    return nodes[0] === 0
      ? '기본 마법에 합성'
      : '#' + (nodes[0] + 1) + ' ' + spellName(u.animal.spell[nodes[0]])
  }
  if (change.kind === 'equip') {
    const current = change.before ? cards.get(change.slot + '-' + change.before)?.title : '없음'
    return slotLabel[change.slot] + ' · ' + current + ' → ' + c.title
  }
  const { stat, before, after } = change
  const labels = { health: '체력', mana: '에너지', power: '위력', resist: '저항', pace: '속도', haste: '대기' }
  const amount = (n: number) =>
    stat === 'haste' ? (castIntervals[n] / hz).toFixed(2) + '초' : n + (stat === 'resist' ? '%' : '')
  return labels[stat] + ' ' + amount(before) + ' → ' + amount(after)
}

export function rewards(
  fight: Battle,
  hand: Card[],
  picks: PickCard[],
  targeting: string | undefined,
  used: number,
) {
  const team = fight.party.dawn,
    { cardPickCount: limit, cardRerollCount: rerolls } = team.rules
  const selected = picks.filter((p) => p.target !== undefined || !requiresTarget(cards.get(p.card)!)).length
  const choosing = targeting ? cards.get(targeting) : undefined
  const done = selected === limit
  const cardsMarkup = hand
    .map((c, i) => {
      const pick = picks.find((p) => p.card === c.id)
      const hire =
        c.id === 'recruit' ? recruit(fight.seed, 'dawn', team.units.length, fight.round) : undefined
      const sub = hire
        ? hire.name +
          ' · ' +
          species[speciesOf(hire, 'dawn')].name +
          ' · ' +
          spellName(hire.spell[0]) +
          '<br>' +
          skills[hire.skill].title +
          ' · ' +
          passives[hire.passive].title
        : c.family === '습성'
          ? c.detail
              .split(' · ')
              .map((t, i) => '<span class="term' + i + '">' + t + '</span>')
              .join('')
          : c.detail
      return `<button class="card ${c.id === targeting ? 'current' : ''}" data-family="${c.family}" data-card="${c.id}" aria-pressed="${!!pick}" ${picks.length === limit && limit > 1 && !pick ? 'disabled' : ''}>
      ${hire ? specimen(speciesOf(hire, 'dawn'), coatOf(hire, 'dawn')) : illustration(c.id)}<small>${c.family}</small><strong>${c.title}</strong>
      <span class="detail">${sub}</span><span class="stamp">${pick ? icon('check') : '<kbd>' + ((i + 1) % 10) + '</kbd>'}${pick?.target !== undefined ? team.units[pick.target].name : pick ? (requiresTarget(c) ? '대상 선택' : '선택됨') : ''}</span>
    </button>`
    })
    .join('')
  const choices = fight.teams.dawn
    .map((u) => {
      const details = choosing ? hint(u, choosing) : '피해 ' + u.stats.damage + ' · 방어 ' + u.blocked
      return `<button class="candidate" ${choosing ? 'data-target="' + u.animal.id + '"' : 'data-unit="' + u.body.actor.id + '"'} ${choosing && !preview(u.animal, choosing) ? 'disabled' : ''}>
      ${portrait(u)}<span><b>${u.animal.name}</b> ${spellName(u.animal.spell[0])}<em>${details}</em></span>
    </button>`
    })
    .join('')
  const reset = rerolls
    ? `<button class="sub" data-action="reroll" ${used === rerolls ? 'disabled' : ''}>${icon('refresh')}새로 뽑기 ${rerolls - used}</button>`
    : ''
  return `<div class="rewardBody"><div class="rewardTop">
    <span class="outcome ${fight.outcome}">ROUND ${pad(fight.round)} · ${title[fight.outcome!]}</span>
    <div><button class="sub" data-action="review">${icon('replay')}다시 보기</button>
    <button class="sub" data-action="stats">${icon('book')}전투 기록</button>
    <button class="round" data-action="settings" aria-label="설정과 리플레이">${icon('settings')}</button></div>
    </div>
    <div class="headline"><h2>성장 카드 선택</h2>${hand.length > 3 ? '<small>제시 ' + hand.length + '장</small>' : ''}<b id="picked">${selected} / ${limit}</b></div>
    <div class="deck ${hand.length >= 5 ? 'many' : ''}" style="--cards:${Math.min(5, hand.length)}">${cardsMarkup}</div>
    <p class="prompt" role="status">${choosing ? `<b>${choosing.title}</b> · 강화할 동물을 선택하세요` : done ? '다음 전투에서 새 힘을 확인하세요.' : '성장 카드를 고르세요. 초상화를 누르면 마법을 볼 수 있습니다.'}</p>
    <div class="candidates">${choices}</div>
    <div class="apply">${reset}<button data-action="apply" id="apply" class="primary" ${done ? '' : 'disabled'}>적용하고 다음 전투 ${icon('next')}</button></div>
    </div>`
}

function tree(u: Fighter, round: number, eligible: number[] = []) {
  const spell = u.animal.spell
  function row(index: number): string {
    const g = spell[index],
      m = u.meters[index]
    const link = g.via
    const name = link ? triggerName[link.when] + ' · ' + cards.get(link.card)!.title : '기본 마법'
    const effects = [...g.parts, ...g.wraps]
      .map((p) => {
        const source = cards.get(p.card)!
        return `<li class="${p.round === round - 1 ? 'new' : ''}" title="${source.detail}">R${p.round} · ${source.title}</li>`
      })
      .join('')
    const children = spell.flatMap((child, i) => (child.via?.parent === index ? [row(i)] : [])).join('')
    return `<div class="branch"><div class="glyph ${eligible.includes(index) ? 'eligible' : ''}">
      <div class="spellTitle">${illustration(g.element)}
      <div><small>#${index + 1} · ${name}${link ? ' · R' + link.round : ''}</small>
      <strong>${spellName(g)} ${link && link.count > 1 ? '×' + link.count : ''}
      ${eligible.includes(index) ? '<i>합성 후보</i>' : link?.round === round - 1 ? '<i>새 마법</i>' : ''}</strong></div></div>
      <p>발동 ${m.activations}　피해 ${m.damage}　회복 ${m.healing}　처치 ${m.kills}</p>
      ${effects ? '<ul>' + effects + '</ul>' : ''}
      <div class="traits">${formTrait[g.form]}<br>${u.plan[index].elements.map((e) => elementName[e] + ' · ' + trait[e]).join('<br>')}
      ${['beam', 'field'].includes(g.form) ? '' : '<br>궤적 · ' + u.plan[index].paths.map((p) => motionName[p]).join(' + ')}</div></div>${children}</div>`
  }
  return row(0)
}
export function panel(title: string, body: string, actions = '') {
  return `<div class="panelHead"><h2 id="panelTitle">${title}</h2>${actions}<button class="round" data-action="close" aria-label="닫기">${icon('close')}</button></div>${body}`
}
export function report(fight: Battle, member: Fighter, j: Journey, choosing?: Card, replaying = false) {
  const totals = j.log.turns.map((t) => t.outcome)
  if (fight.outcome) totals.push(fight.outcome)
  const { name, spell, pact } = member.animal
  const skill = skills[member.animal.skill],
    passive = passives[member.animal.passive],
    actor = member.body.actor
  const sm = member.meters[member.plan.length],
    pm = member.meters[member.plan.length + 1]
  const rows = fight.teams[member.side].slice().sort((a, b) => b.stats.damage - a.stats.damage)
  const peak = Math.max(1, ...rows.map((u) => u.stats.damage))
  const target = choosing && member.side === 'dawn' ? choosing : undefined
  const change = target && preview(member.animal, target)
  return panel(
    '전투 기록',
    `
    <div class="recap"><b>ROUND ${pad(fight.round)}　${fight.outcome ? title[fight.outcome] : fight.frame ? '전투 중' : '전투 준비'}</b>
    누적　${totals.filter((s) => s === 'dawn').length}승　${totals.filter((s) => s === 'dusk').length}패　${totals.filter((s) => s === 'draw').length}무</div>
    ${fight.denied ? `<p class="recap">연쇄·동시 발동 한도에 도달해 마법 ${fight.denied}회가 생략됐습니다.</p>` : ''}
    <div class="report"><section>
    <div class="tabs">${sides.map((s) => `<button data-side="${s}" class="${s}" aria-pressed="${member.side === s}">${teamTag(s)}</button>`).join('')}</div>
    <div class="leaders">${rows
      .map(
        (u) => `
    <button class="row" data-inspect="${u.body.actor.id}" aria-pressed="${u === member}">${portrait(u)}
      <span><b>${u.animal.name} ${u.elite ? '· 우두머리' : ''}</b><em>피해 ${u.stats.damage} · 발동 ${u.stats.activations} · 처치 ${u.stats.kills}</em>
      <i class="amount ${u.side}" style="width:${(100 * u.stats.damage) / peak}%"></i></span>
    </button>`,
      )
      .join('')}</div></section>
    <section class="tree"><div class="treeHead"><h3>${name} <small>${species[kindOf(member)].name} · <i lang="la">${species[kindOf(member)].latin}</i></small></h3>
    ${!fight.outcome && member.hp ? `<button class="sub" data-focus="${member.body.actor.id}" aria-label="${name} 가까이 보기">${icon('camera')}추적</button>` : ''}</div>
    <p class="note">${species[kindOf(member)].note}</p>
    <p>체력 ${member.hp}/${member.maxHp}　<span class="wardText">보호막 ${actor.read('Ward')}/${actor.read('WardLimit')}</span>　방벽 ${actor.read('Barrier')}　에너지 ${actor.read('Mana')}/${actor.read('Reservoir')}</p>
    <p class="wardRecord">보호막 강화 ${wardRank(spell)}/${shieldRules.levels}　받은 보호 ${member.received}/${shieldRules.supportLimit}　자연 회복 ${member.recharged}/${actor.read('WardLimit')}</p>
    <p>위력 ${actor.read('Power')}　저항 ${actor.read('Resist')}%　막은 피해 ${member.blocked}　보호 부여 ${member.warded}　에너지 전달 ${member.manaGiven}</p>
    ${
      target
        ? `<p class="preview">${target.title} · ${hint(member, target)}
      ${change ? `<button class="sub" data-target="${member.animal.id}">${name} 선택</button>` : ''}</p>`
        : ''
    }
    <div class="loadout">
     <article><b>기본 마법</b><strong>${spellName(spell[0])}</strong><em>${member.attacks}회</em><p>충전 ${(member.profile.wind / hz).toFixed(2)}초 · 대기 ${(member.profile.rest / hz).toFixed(2)}초 · 에너지 ${member.profile.mana}${['spring', 'purify', 'channel'].includes(member.animal.skill) ? '<br>동료가 있고 아군 체력이 55% 미만이면 공격 대신 회복합니다.' : ''}</p></article>
     <article><b>스킬</b><strong>${skill.title}</strong><em>${sm.activations}회</em><p>${skill.detail}</p><p>충전 ${skill.wind}초 · 대기 ${skill.rest}초 · 에너지 ${skill.cost} · 피해 ${sm.damage} · 회복 ${sm.healing}</p></article>
     <article><b>패시브</b><strong>${passive.title}</strong><em>${pm.activations}회</em><p>${passive.detail} ${passive.rest < 60 ? '대기 ' + passive.rest + '초' : ''}</p></article>
     ${pact ? '<article><b>습성</b><strong>' + contracts[pact].title + '</strong><p>' + contracts[pact].detail + '</p></article>' : ''}
    </div>
    <h3>마법 계통도 <small>${nodeCount(spell)} 노드</small></h3>
    ${tree(member, fight.round, change?.kind === 'edit' ? change.nodes : [])}</section></div>`,
    !replaying && j.log.turns.length
      ? '<button class="sub" data-page="0">' + icon('replay') + '지난 전투</button>'
      : '',
  )
}

export function historyPage(j: Journey, page: number) {
  const turns = j.log.turns
  const size = 8,
    total = Math.ceil(turns.length / size),
    end = turns.length - page * size
  const rows = turns
    .slice(Math.max(0, end - size), end)
    .reverse()
    .map((turn, i) => {
      const round = end - i
      const summary = turn.choice.picks
        .map((p) => {
          const target = p.target === undefined ? '' : j.party.dawn.units[p.target].name + ' · '
          return target + cards.get(p.card)!.title
        })
        .join('　')
      return `<button class="chapter" data-review="${round}" aria-label="${round}라운드 다시 보기">
      <span class="outcome ${turn.outcome}"><b>R${pad(round)}</b> ${title[turn.outcome]}${champion(round) ? ' <em class="boss">우두머리</em>' : ''}</span>
      <span class="historyBody">${(turn.frame / hz).toFixed(1)}초　피해 ${turn.damage[0]} 대 ${turn.damage[1]}
        <small>${summary}</small></span>${icon('play')}</button>`
    })
    .join('')
  return panel(
    '지난 전투',
    `
    <div class="historyList"><p>라운드를 눌러 그 전투만 다시 볼 수 있습니다.</p>${rows}</div>
    <div class="pager"><button class="sub" data-page="${page - 1}" ${page <= 0 ? 'disabled' : ''}>최신 전투</button>
    ${page + 1} / ${total}<button class="sub" data-page="${page + 1}" ${page + 1 >= total ? 'disabled' : ''}>이전 전투</button></div>`,
    '<button data-action="watch" class="sub">' + icon('replay') + '전체 재생</button>',
  )
}

export function settings(
  j: Journey,
  calm: boolean,
  bloom: boolean,
  audio: boolean,
  replaying: boolean,
  chosen: HabitatId | undefined,
) {
  const option = (id: string, label: string, on: boolean) =>
    `<label><input type="checkbox" id="${id}" ${on ? 'checked' : ''}>${label}</label>`
  const count = j.log.turns.length
  return panel(
    '설정과 리플레이',
    `
  <section class="prefs">
    <h3>서식지</h3>
    <div class="habitats" role="group" aria-label="서식지 선택">${[undefined, ...places]
      .map(
        (id) =>
          `<button data-habitat="${id ?? 'auto'}" aria-pressed="${chosen === id}" title="${id ? habitats[id].note : '세 라운드마다 다음 서식지로 옮겨 갑니다.'}">${id ? habitats[id].name : '자동 순환'}</button>`,
      )
      .join('')}</div>
    <h3>화면과 소리</h3>
    <div class="options">${option('bloom', '마법 광채', bloom)}${option('calm', '움직임 줄이기', calm)}${option('sound', '소리', audio)}</div>
    <p>드래그로 회전하고 휠이나 두 손가락으로 확대합니다. 초상화나 체력 막대를 눌러 동물을 추적하고, 카메라 버튼으로 전체 전장으로 돌아옵니다. 스페이스로 전투를 시작하거나 멈춥니다.</p>
    <details><summary>전투와 성장 규칙</summary>
    <p>기본 마법과 스킬은 에너지를 공유하며, 충전과 대기 시간은 서로 다릅니다. 노란 막대가 차면 충전이 끝납니다. 패시브는 조건에 맞을 때 자동으로 발동합니다. 초상화로 상세 정보를 확인하세요.</p>
    <p>하늘색 보호막은 ${shieldRules.wait}초간 맞지 않으면 매초 ${shieldRules.recovery}씩 회복합니다. 자연 회복 총량은 한 전투에 보호막 한 칸입니다. 피해는 추가 방벽, 보호막, 체력 순으로 받습니다.</p>
    <h3>성장 규칙</h3>
    <p>보호막 강화는 동물당 ${shieldRules.levels}회까지 가능합니다. 기본 ${shieldRules.base}에서 한 번에 ${shieldRules.step}씩 늘어납니다. 한 전투에서 마법과 스킬, 패시브로 받는 보호막과 방벽은 합쳐서 최대 ${shieldRules.supportLimit}입니다. 35초가 되면 남은 체력 비율이 높은 진영이 승리합니다.</p>
    <p>스킬과 패시브는 각각 하나씩 교체합니다. 습성은 강점과 약점을 함께 부여하며 한 개만 장착합니다. 다른 습성을 고르면 기존 습성이 해제됩니다.</p>
    <p>습성은 기본 마법에 적용됩니다. 일부 습성은 동물 자신의 체력이나 에너지도 변경합니다.</p>
    <p>승패와 관계없이 보상을 받습니다. 동물을 지정하면 마법의 호환되는 위치에 무작위로 합성됩니다. 같은 시전의 연속 피해는 점차 약해집니다.</p>
    <p>세 라운드마다 규칙 카드가 우선 등장하며, 다섯 라운드마다 저녁 무리의 우두머리가 나타납니다. 2연패부터 다음 전투에만 방벽을 15씩 추가합니다. 최대 45까지 쌓입니다.</p>
    </details>
    <div class="rules">${[
      ['제시', j.party.dawn.rules.cardOfferCount + '장'],
      ['선택', j.party.dawn.rules.cardPickCount + '장'],
      ['새로 뽑기', j.party.dawn.rules.cardRerollCount + '회'],
      ['보유', j.party.dawn.units.length + ' / ' + j.party.dawn.rules.unitCapacity],
    ]
      .map(([name, value]) => `<span>${name}<b>${value}</b></span>`)
      .join('')}</div>
    ${
      replaying
        ? '<button data-action="exit" class="sub">리플레이 종료</button>'
        : `
    <h3>리플레이 <small>보상 적용 완료 ${count}회</small></h3>
    <div class="options">
    <button class="sub" data-action="watch" ${!count ? 'disabled' : ''}>${icon('replay')}전체 재생</button>
    <button class="sub" data-page="0" ${!count ? 'disabled' : ''}>${icon('book')}지난 전투</button>
    <button class="sub" data-action="export">${icon('save')}저장</button>
    <button class="sub" data-action="import">${icon('open')}불러오기</button>
    <input type="file" hidden id="file" accept="application/json,.json">
    </div>
    <p>시드와 선택 기록을 JSON으로 저장합니다. 재생이 끝나면 원래 전투로 돌아옵니다.</p>
    <h3>새 게임</h3>
    <form id="newGame">
    <input id="newSeed" aria-label="시드 번호" inputmode="numeric" required type="number" min="0" max="4294967295" step="1" value="${j.log.seed}">
    <button type="button" class="round" data-action="random" aria-label="새 시드 뽑기" title="새 시드 뽑기">${icon('dice')}</button>
    <button type="submit" class="sub">새 게임 시작</button></form>
    <p>새 게임을 시작하면 이 기기에 저장된 현재 진행 상황을 덮어씁니다.</p>`
    }
    <p id="warning" role="alert"></p>
  </section>`,
  )
}
