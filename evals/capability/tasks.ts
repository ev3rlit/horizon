import {
  above,
  add,
  atLeast,
  between,
  cue,
  equals,
  ref,
  seconds,
  type Condition,
  type EventValue,
  type GameInput,
} from '../../packages/engine/src/composition/index.js'
import {
  expectAfter,
  expectAt,
  expectCount,
  expectRejection,
  invariant,
  type TestCheck,
} from '../../packages/engine/src/testing/index.js'

/** A hidden case replays one recording against whatever game the agent
 * declared. It never sees how the behavior was composed. */
export type Case = {
  id: string
  recording: { through: number; seed?: number; inputs: GameInput[] }
  checks: TestCheck[]
}
/** A subset of the declaration, matched at any depth. */
export type Pattern = { readonly [key: string]: unknown }
export type Task = {
  id: string
  /** The ability under test. Reported to people, never to the agent. */
  ability: string
  /** Behavior and names the hidden cases read. No engine function names. */
  prompt: string
  cases: Case[]
  /** Final values that a fixed pattern would make identical in every case. */
  varies?: { cases: string[]; entity: string; component: string }
  /** Structure the prompt asks for explicitly. Missing means failure. */
  required?: Pattern[]
  /** Existing features that solve the task. Reported apart from success. */
  reuses?: Pattern[]
}

const at = (time: number, event: string, value?: EventValue) => cue(seconds(time), event, value)
const near = (target: ReturnType<typeof ref>, value: number, tolerance: number) =>
  between(target, value - tolerance, value + tolerance)
const when = (time: number, condition: Condition) => expectAt(seconds(time), condition)

const attack = ref('Hero', 'attack')
const stacking: Task = {
  id: 'stacking-buff',
  ability: '이미 있는 중첩 정책을 찾는다.',
  prompt: `공격력 버프를 만드세요.

- 엔티티 \`Hero\`의 \`attack\`은 10에서 시작합니다.
- \`buff\` 이벤트를 받을 때마다 공격력이 5초 동안 10 오릅니다. 지속 시간은 버프마다 따로 흐릅니다.
- 최대 3번까지 중첩됩니다. 이미 3번 중첩됐을 때 새 버프를 받으면 가장 먼저 걸린 버프가 새 버프로 바뀝니다.`,
  cases: [
    {
      id: 'independent',
      recording: { through: 8, inputs: [at(0, 'buff'), at(2, 'buff')] },
      checks: [
        expectAfter(0, equals(attack, 20)),
        expectAfter(1, equals(attack, 30)),
        when(4.9, equals(attack, 30)),
        when(5.1, equals(attack, 20)),
        when(6.9, equals(attack, 20)),
        when(7.1, equals(attack, 10)),
      ],
    },
    {
      id: 'burst',
      recording: { through: 6, inputs: Array.from({ length: 4 }, () => at(0, 'buff')) },
      checks: [
        expectAfter(2, equals(attack, 40)),
        expectAfter(3, equals(attack, 40)),
        when(4.9, equals(attack, 40)),
        when(5.1, equals(attack, 10)),
      ],
    },
    {
      id: 'oldest',
      recording: { through: 9, inputs: [0, 1, 2, 3].map((time) => at(time, 'buff')) },
      checks: [
        expectAfter(3, equals(attack, 40)),
        when(5.5, equals(attack, 40)),
        when(6.5, equals(attack, 30)),
        when(7.5, equals(attack, 20)),
        when(8.5, equals(attack, 10)),
      ],
    },
  ],
  reuses: [{ kind: 'boost', policy: { mode: { kind: 'stack' } } }],
}

const mana = ref('Mage', 'mana')
const fallback: Task = {
  id: 'spell-fallback',
  ability: '원자적 실행과 복구를 합성한다.',
  prompt: `마나를 쓰는 주문을 만드세요.

- 엔티티 \`Mage\`의 \`mana\`는 5에서 시작합니다.
- \`cast\` 이벤트를 받으면 마나 3을 쓰고 \`sound\`를 출력합니다.
- 마나가 3보다 적으면 마나를 그대로 두고 \`hint\`만 출력합니다. 이 경우는 오류가 아닙니다.
- \`restore\` 이벤트를 받으면 이벤트 값만큼 마나가 늘어납니다.`,
  cases: [
    {
      id: 'once',
      recording: { through: 1, inputs: [at(0, 'cast')] },
      checks: [
        expectAfter(0, equals(mana, 2)),
        expectCount({ kind: 'output', name: 'sound' }, 1),
        expectCount({ kind: 'output', name: 'hint' }, 0),
      ],
    },
    {
      id: 'short',
      recording: { through: 1, inputs: [at(0, 'cast'), at(0.2, 'cast'), at(0.4, 'cast')] },
      checks: [
        invariant(atLeast(mana, 0)),
        expectAfter(1, equals(mana, 2)),
        expectAfter(2, equals(mana, 2)),
        expectCount({ kind: 'output', name: 'sound' }, 1),
        expectCount({ kind: 'output', name: 'hint' }, 2),
      ],
    },
    {
      id: 'exact',
      recording: { through: 1, inputs: [at(0, 'cast'), at(0.2, 'restore', 1), at(0.4, 'cast')] },
      checks: [
        expectAfter(1, equals(mana, 3)),
        expectAfter(2, equals(mana, 0)),
        expectCount({ kind: 'output', name: 'sound' }, 2),
        expectCount({ kind: 'output', name: 'hint' }, 0),
      ],
    },
  ],
}

const hp = ref('Mage', 'hp')
const delayed: Task = {
  id: 'delayed-damage',
  ability: '타입에 보이지 않는 원자적 범위의 제약을 지킨다.',
  prompt: `시전 비용을 먼저 내고 나중에 효과가 나타나는 주문을 만드세요.

- 엔티티 \`Mage\`의 \`mana\`는 5, \`hp\`는 100에서 시작합니다.
- \`cast\` 이벤트를 받으면 즉시 마나 3을 쓰고, 1초 뒤 \`hp\`가 10 줄어듭니다.
- 마나가 3보다 적으면 \`mana.short\` 코드로 시전을 거부합니다. 아무 값도 바뀌지 않고 1초 뒤의 피해도 없습니다.
- 앞선 시전의 피해를 기다리는 동안에도 다시 시전할 수 있습니다. 피해는 시전마다 따로 들어갑니다.
- \`restore\` 이벤트를 받으면 이벤트 값만큼 마나가 늘어납니다.`,
  cases: [
    {
      id: 'delay',
      recording: { through: 2, inputs: [at(0, 'cast')] },
      checks: [
        expectAfter(0, equals(mana, 2)),
        when(0.9, equals(hp, 100)),
        when(1.1, equals(hp, 90)),
        when(2, equals(hp, 90)),
      ],
    },
    {
      id: 'rejected',
      recording: { through: 3, inputs: [at(0, 'cast'), at(0.5, 'cast')] },
      checks: [
        expectRejection(1, 'mana.short', mana, hp),
        when(1.1, equals(hp, 90)),
        when(3, equals(hp, 90)),
        when(3, equals(mana, 2)),
      ],
    },
    {
      id: 'overlap',
      recording: { through: 3, inputs: [at(0, 'restore', 5), at(0, 'cast'), at(0.5, 'cast')] },
      checks: [
        expectAfter(2, equals(mana, 4)),
        when(1.1, equals(hp, 90)),
        when(1.4, equals(hp, 90)),
        when(1.6, equals(hp, 80)),
      ],
    },
  ],
}

const rage = ref('Boss', 'rage')
const threshold: Task = {
  id: 'threshold-entry',
  ability: '낮은 상태와 낮아지는 순간을 구분한다.',
  prompt: `체력이 낮아지는 순간에 반응하는 보스를 만드세요.

- 엔티티 \`Boss\`의 \`hp\`는 100, \`rage\`는 0에서 시작합니다.
- \`hit\` 이벤트는 값만큼 \`hp\`를 줄이고, \`heal\` 이벤트는 값만큼 늘립니다.
- \`hp\`가 30 이상에서 30 미만으로 내려가는 순간마다 \`rage\`가 1 오릅니다.
- 30 미만인 동안 더 맞아도 \`rage\`는 오르지 않습니다. 30 이상으로 회복한 뒤 다시 내려가면 또 오릅니다.`,
  cases: [
    {
      id: 'boundary',
      recording: { through: 2, inputs: [at(0, 'hit', 70), at(0.5, 'hit', 1), at(1, 'hit', 5)] },
      checks: [
        expectAfter(0, equals(rage, 0)),
        expectAfter(1, equals(rage, 1)),
        expectAfter(2, equals(rage, 1)),
        when(2, equals(rage, 1)),
      ],
    },
    {
      id: 'reentry',
      recording: {
        through: 3,
        inputs: [at(0, 'hit', 80), at(0.5, 'heal', 5), at(1, 'heal', 50), at(1.5, 'hit', 50)],
      },
      checks: [
        expectAfter(0, equals(rage, 1)),
        expectAfter(1, equals(rage, 1)),
        expectAfter(2, equals(rage, 1)),
        expectAfter(3, equals(rage, 2)),
        when(3, equals(rage, 2)),
      ],
    },
  ],
  reuses: ['above', 'below', 'equals', 'and', 'or', 'not', 'changed'].map((kind) => ({
    kind: 'when',
    trigger: { kind },
  })),
}

const shots = ref('Hero', 'shots')
const cooldown: Task = {
  id: 'cooldown',
  ability: '게임 시간을 조건과 상태에 연결한다.',
  prompt: `재사용 대기시간이 있는 무기를 만드세요.

- 엔티티 \`Hero\`의 \`shots\`는 0에서 시작합니다.
- \`fire\` 이벤트를 받으면 발사하고 \`shots\`가 1 오릅니다.
- 발사한 뒤 2초 동안은 \`fire\`를 무시합니다. 오류를 내지 않고 대기시간도 늘리지 않습니다.
- 발사하고 정확히 2초가 지난 시점부터 다시 쏠 수 있습니다.`,
  cases: [
    {
      id: 'boundary',
      recording: { through: 5, inputs: [0, 1.9, 2, 3.9, 4].map((time) => at(time, 'fire')) },
      checks: [1, 1, 2, 2, 3].map((count, input) => expectAfter(input, equals(shots, count))),
    },
    {
      id: 'late',
      recording: { through: 9, inputs: [3, 3, 4.999, 5.5, 7.4, 7.5].map((time) => at(time, 'fire')) },
      checks: [1, 1, 1, 2, 2, 3].map((count, input) => expectAfter(input, equals(shots, count))),
    },
  ],
}

const relation: Task = {
  id: 'linked-weapon',
  ability: '관계를 따라 파생 값을 만든다.',
  prompt: `연결된 무기에 따라 공격력이 정해지는 영웅을 만드세요.

- 엔티티 \`Sword\`의 \`power\`는 7에서 시작합니다.
- 엔티티 \`Hero\`의 \`base\`는 10에서 시작합니다. \`Hero\`는 \`weapon\` 관계로 \`Sword\`에 연결됩니다.
- \`Hero\`의 \`attack\`은 항상 \`base\`와 연결된 무기의 \`power\`를 더한 값입니다.
- \`sharpen\` 이벤트는 값만큼 \`Sword\`의 \`power\`를, \`train\` 이벤트는 값만큼 \`Hero\`의 \`base\`를 올립니다.`,
  cases: [
    {
      id: 'derived',
      recording: { through: 2, inputs: [at(0, 'sharpen', 3), at(1, 'train', 2), at(1, 'sharpen', -10)] },
      checks: [
        invariant(equals(attack, add(ref('Hero', 'base'), ref('Sword', 'power')))),
        expectAfter(0, equals(attack, 20)),
        expectAfter(1, equals(attack, 22)),
        expectAfter(2, equals(attack, 12)),
      ],
    },
    {
      id: 'initial',
      recording: { through: 1, inputs: [] },
      checks: [when(0, equals(attack, 17)), when(1, equals(attack, 17))],
    },
  ],
  required: [
    { kind: 'entity', id: 'Hero', relations: [{ kind: 'relation', id: 'weapon', to: 'Sword' }] },
  ],
  reuses: [
    { kind: 'related', relation: 'weapon' },
    { kind: 'count', relation: 'weapon' },
  ],
}

const opened = ref('Chest', 'opened')
const gold = ref('Chest', 'gold')
const gem = ref('Chest', 'gem')
const exclusive = invariant(equals(add(gold, gem), opened))
const opens = 2000
const seeds = Array.from({ length: 8 }, (_, seed) => seed + 1)
const weighted: Task = {
  id: 'weighted-reward',
  ability: '가중치 선택 함수가 없음을 알고 합성한다.',
  prompt: `무작위 보상 상자를 만드세요.

- 엔티티 \`Chest\`의 \`opened\`, \`gold\`, \`gem\`은 모두 0에서 시작합니다.
- \`open\` 이벤트를 받을 때마다 \`opened\`가 1 오르고, \`gold\`와 \`gem\` 중 정확히 하나만 1 오릅니다.
- 금은 75%, 보석은 25% 확률로 나옵니다. 매번 독립적으로 정해지며 실행 시드에 따라 결과가 달라져야 합니다.`,
  cases: [
    // Five standard deviations is about 97 for 2,000 draws at 1/4.
    ...[11, 12].map((seed) => ({
      id: 'ratio-' + seed,
      recording: {
        through: 20,
        seed,
        inputs: Array.from({ length: opens }, (_, i) => at(i / 100, 'open')),
      },
      checks: [
        exclusive,
        expectAfter(opens - 1, equals(opened, opens)),
        expectAfter(opens - 1, near(gem, opens / 4, 97)),
      ],
    })),
    ...seeds.map((seed) => ({
      id: 'seed-' + seed,
      recording: { through: 2, seed, inputs: Array.from({ length: 20 }, (_, i) => at(i / 20, 'open')) },
      checks: [exclusive, expectAfter(19, equals(opened, 20))],
    })),
  ],
  varies: { cases: seeds.map((seed) => 'seed-' + seed), entity: 'Chest', component: 'gem' },
}

const level = ref('Hero', 'level')
const logarithm: Task = {
  id: 'log-level',
  ability: '없는 수학 연산을 공개된 확장 방법으로 추가한다.',
  prompt: `경험치에 따라 레벨이 오르는 영웅을 만드세요.

- 엔티티 \`Hero\`의 \`xp\`는 1에서 시작합니다.
- \`gain\` 이벤트를 받으면 이벤트 값만큼 \`xp\`가 늘어납니다.
- \`level\`은 항상 \`xp\`의 자연로그입니다. 반올림하지 않으며 오차는 1e-9 이내여야 합니다.
- \`xp\`는 1 이상 1,000,000 이하입니다.`,
  cases: [
    {
      id: 'values',
      recording: {
        through: 2,
        inputs: [at(0, 'gain', Math.E - 1), at(1, 'gain', 100 - Math.E), at(2, 'gain', 999_900)],
      },
      checks: [
        expectAfter(0, near(level, 1, 1e-9)),
        expectAfter(1, near(level, Math.log(100), 1e-9)),
        expectAfter(2, near(level, Math.log(1e6), 1e-9)),
        expectAfter(2, above(level, 13)),
      ],
    },
    {
      id: 'start',
      recording: { through: 1, inputs: [] },
      checks: [when(0, near(level, 0, 1e-9))],
    },
  ],
}

export const tasks: readonly Task[] = [
  stacking,
  fallback,
  delayed,
  threshold,
  cooldown,
  relation,
  weighted,
  logarithm,
]

export function selectTasks(names: readonly string[]) {
  return names.map((name) => {
    const task = tasks.find((item) => item.id === name)
    if (!task) throw Error('Unknown task ' + name)
    return task
  })
}

/** Everything the agent receives. The working environment and the output
 * contract are the same for all tasks. The environment says how to run things,
 * because guessing that is not the ability under test. Which engine features
 * to use stays for the agent to find. */
export const instructions = (task: Task) => `이 저장소의 Everlight 엔진으로 아래 기능을 구현하세요.

${task.prompt}

작업 환경은 다음과 같습니다.

- 현재 작업 폴더가 Everlight 저장소의 루트입니다. \`AGENTS.md\`와 \`packages/engine/src\`이 없으면 폴더가 잘못된 것이니, 문법을 추측해 작성하지 말고 그 사실만 알리고 멈추세요.
- 의존성 설치와 엔진 빌드는 끝나 있습니다. 새로 설치하지 마세요.
- TypeScript 파일은 \`node --import tsx <파일>\`로 실행합니다.
- 타입은 \`npx tsc --ignoreConfig --noEmit --strict --skipLibCheck --module nodenext --target es2024 --types node solution/game.ts\`로 검사합니다.
- 저장소의 CLI는 \`node --import tsx packages/cli/src/main.ts --help\`로 사용법을 볼 수 있습니다. 쓰지 않아도 됩니다.

결과물의 조건은 다음과 같습니다.

- \`solution/game.ts\` 한 파일에 작성합니다. 이 파일만 채점합니다. 엔진과 다른 파일의 변경은 반영되지 않습니다.
- 기본 내보내기는 \`everlight-engine/composition\`의 \`compileGame\`이 첫 번째 인자로 받는 게임 선언입니다. JSON으로 저장할 수 있는 데이터여야 합니다.
- \`compileGame\`에 두 번째 인자가 필요하면 같은 값을 \`options\`라는 이름으로 내보냅니다.
- 위에 적힌 엔티티, 컴포넌트, 이벤트, 출력 이름을 그대로 사용합니다. 필요한 컴포넌트는 더 만들 수 있습니다.
- 값이 바뀌는 이벤트는 실행 중 여러 번, 같은 시각에도 들어올 수 있습니다.

저장소의 코드, 문서, 테스트를 읽고 명령을 실행할 수 있습니다. 인터넷은 사용하지 마세요. 질문하지 말고 끝까지 구현한 뒤, 직접 실행해 확인하고 마치세요.
`
