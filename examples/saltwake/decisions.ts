import { rows as r } from 'everlight-engine/composition'
import {
  add,
  attr,
  cases,
  channel,
  concat,
  credit,
  fleet,
  lamp,
  lte,
  mul,
  phase,
  point,
  pulse,
  spec,
  spell,
  spot,
  sub,
  towers,
} from './expressions'

const {
  read: v,
  get,
  op,
  view,
  select,
  eq,
  not,
  all,
  any,
  choose,
  when,
  each,
  bind,
  patch,
  invoke,
  letIn,
} = r
const input = v('input'),
  action = v('input.op'),
  lane = v('input.lane'),
  site = v('input.spot')
const ring = eq(action, 'ring'),
  build = eq(action, 'build'),
  upgrade = eq(action, 'upgrade'),
  priority = eq(action, 'priority')
const t = v('tower'),
  lens = v('lens'),
  gun = v('gun')
const isLens = (row: r.Value) => eq(get(row, 'kind'), 'lens')
const overlaps = (a: r.Value, b: r.Value) =>
  lte(
    op('hypot', sub(get(spot(a), 'x'), get(spot(b), 'x')), sub(get(spot(a), 'y'), get(spot(b), 'y'))),
    attr(get(a, 'id'), 'Reach'),
  )
const activeTower = view('towerAt', site)
const trade = choose(build, concat('Build.', v('input.kind')), concat('Upgrade.', v('tower.kind')))
const bell = v('data.bellSlot')
const purchase = op('activation', 'Beacon', trade, null)
const sound = op('activation', 'Beacon', bell, lane)
const validIdentity = all(t, eq(v('tower.id'), v('input.id')))
const invested = get(v('data.emplacements'), v('tower.kind'))
const refund = mul(
  -1,
  op('floor', mul(add(get(invested, 'cost'), mul(get(invested, 'upgrade'), v('tower.tier'))), 0.65)),
)
const charged = (plan: r.Value, key: string) =>
  letIn('cost', get(plan, 'payment', 'base', key), choose(v('cost'), v('cost'), 0))
const price = letIn(
  'tower',
  activeTower,
  cases(
    0,
    [ring, charged(sound, 'Echo')],
    [any(build, all(upgrade, validIdentity)), charged(purchase, 'Silver')],
    [all(eq(action, 'sell'), validIdentity), refund],
  ),
)
const denied = (code: string) =>
  select('some', v('check.failures'), 'failure', eq(v('failure.code'), code))
const bellReason = cases(
  null,
  [eq(phase, 'plan'), '함대가 진입하면 종을 울릴 수 있어요'],
  [not(select('some', fleet, 'ship', eq(v('ship.lane'), lane))), '이 물길에는 배가 없어요'],
  [
    true,
    letIn(
      'check',
      sound,
      cases(
        null,
        [
          denied('InsufficientResource'),
          concat('종소리 ', charged(v('check'), 'Echo'), '개가 필요해요'),
        ],
        [denied('Cooldown'), '종이 아직 울리고 있어요'],
        [not(v('check.allowed')), '종을 울릴 수 없어요'],
      ),
    ),
  ],
)
const towerReason = letIn(
  'tower',
  activeTower,
  cases(
    null,
    [all(build, t), '이미 건물이 있어요'],
    [all(not(build), not(validIdentity)), '이미 사라진 건물입니다'],
    [all(upgrade, v('tower.tier')), '최고 단계입니다'],
    [all(priority, isLens(t)), '집광경은 포대를 지원합니다'],
    [
      any(build, upgrade),
      letIn(
        'check',
        purchase,
        cases(
          null,
          [
            denied('InsufficientResource'),
            concat('은화 ', sub(charged(v('check'), 'Silver'), lamp('Silver')), '개 부족'),
          ],
          [not(v('check.allowed')), '구매할 수 없어요'],
        ),
      ),
    ],
  ),
)
const parsed = op('parseOrder', input)
export const decisionViews = {
  quote: letIn(
    'command',
    parsed,
    choose(
      v('command'),
      r.fields({
        command: v('command'),
        price: view('price', v('command')),
        reason: view('reason', v('command')),
      }),
      r.fields({ command: v('command'), price: 0, reason: '명령 형식이 올바르지 않습니다' }),
    ),
  ),
  towerAt: select('find', towers, 'row', eq(v('row.spot'), input)),
  projections: select(
    'filter',
    towers,
    'lens',
    all(isLens(lens), not(isLens(input)), overlaps(lens, input)),
  ),
  terminal: any(eq(phase, 'loss'), eq(phase, 'victory')),
  cooldown: letIn(
    'lock',
    get(op('cooldown', 'Beacon', bell), 0),
    choose(v('lock'), v('lock.remaining'), 0),
  ),
  price,
  reason: cases(
    null,
    [view('terminal'), '이미 끝난 항해입니다'],
    [ring, bellReason],
    [true, towerReason],
  ),
}

const focus = (target: r.Value, source: r.Value) =>
  invoke('apply', get(target, 'id'), concat('Focus.T', get(source, 'tier')), get(source, 'id'))
const detach = when(isLens(t), [
  each(
    towers,
    'gun',
    when(not(isLens(gun)), [invoke('retract', v('gun.id'), v('tower.id'), 'Lens.Active')]),
  ),
])
const configure = r.stage(
  'Configure',
  invoke('base', v('tower.id'), 'Power', spec(t, 'power')),
  invoke('base', v('tower.id'), 'Reach', spec(t, 'range')),
  when(isLens(t), [each(towers, 'gun', when(all(not(isLens(gun)), overlaps(t, gun)), [focus(gun, t)]))]),
)
const buildTower = r.stage(
  'Build',
  invoke('activate', 'Beacon', concat('Build.', v('input.kind')), null, null),
  r.capture('owner', 'spawn', 'Defense'),
  bind(
    'tower',
    r.fields({ id: v('owner'), spot: site, kind: v('input.kind'), tier: 0, priority: 'near', tally: 0 }),
  ),
  r.insert('towers', t),
  when(not(isLens(t)), [
    invoke('grant', v('tower.id'), spell(t)),
    each(view('projections', t), 'lens', focus(t, lens)),
  ]),
  configure,
)
const changeTower = r.stage(
  'Change',
  bind('tower', activeTower),
  when(
    priority,
    [patch('towers', t, { priority: choose(eq(v('tower.priority'), 'near'), 'strong', 'near') })],
    [
      when(
        upgrade,
        [
          invoke('activate', 'Beacon', trade, null, null),
          detach,
          patch('towers', t, { tier: 1 }),
          configure,
        ],
        [
          detach,
          r.remove('towers', t),
          invoke('retire', v('tower.id')),
          credit('Silver', sub(0, v('price'))),
        ],
      ),
    ],
  ),
)
const soundBell = r.stage(
  'Sound',
  invoke('activate', 'Beacon', bell, lane, null),
  each(
    select(
      'filter',
      fleet,
      'candidate',
      all(eq(v('candidate.hull'), 'whale'), eq(v('candidate.lane'), lane)),
    ),
    'ship',
    invoke('apply', v('ship.id'), v('data.exposed'), 'Beacon'),
    pulse('crown', point(v('ship')), { target: v('ship.id') }),
  ),
  r.set('bells', add(v('state.bells'), 1)),
  r.emit(
    'Pulse',
    r.fields({ kind: 'ring', lane, p: op('pointAt', channel(lane), get(channel(lane), 'length')) }),
  ),
)
export const guards = {
  start: eq(phase, 'plan'),
  pause: any(eq(phase, 'sailing'), eq(phase, 'paused')),
  order: all(parsed, not(view('reason', input))),
}
export const commands = {
  start: [
    r.set('phase', 'sailing'),
    r.set('departure', v('tick')),
    pulse('launch', v('data.beacon'), { value: add(v('state.watch'), 1) }),
  ],
  pause: [r.set('phase', choose(eq(phase, 'sailing'), 'paused', 'sailing'))],
  order: [
    when(
      ring,
      [soundBell],
      [
        bind('price', view('price', input)),
        when(build, [buildTower], [changeTower]),
        when(not(priority), [pulse(action, get(v('data.reefs'), site), { value: v('price') })]),
      ],
    ),
  ],
}
