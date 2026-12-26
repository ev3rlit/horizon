# 기존 도구로 확인한 범위

[벤치마크 개요](README.md) · [첫 실험](spellimals.ko.md) · [개발 계획](development.ko.md)

2026-12-26, `31c3b7b82293` 기반 작업 트리, Apple M1 Max, macOS arm64, Node.js 24.18.0. 저장소 루트에서 기존 의존성으로 실행했다. 헌법·이력 등에는 기존 미커밋 변경이 있었다. AI 실행기의 격리 점검만 커밋의 파일을 따로 풀어 사용한다.

| 검사 | 직접 확인한 결과 |
| --- | --- |
| 채점·선언형 테스트·반복 실험·재생·월드·집계·CLI 대조 | 76개 통과 |
| API 목록·검색·CLI 조회 | 39개 통과 |
| Spellimals | 54개 통과. 추가로 저장 복원과 전투 기록 재계산을 확인했다. |
| AI 실행기 | 계획 출력 성공. 가짜 에이전트 자체 점검은 작업 공간 준비 중 중단 |
| 실험 범위 | 실제 AI 세션, 한파 구현, 브라우저·GPU, 다른 엔진 비교는 실행하지 않았다. ATTQ·EFR 기준값은 아직 없다. |

## 1. 판정이 오답을 검출하는지 확인하기

```sh
node --import tsx --test --test-reporter=tap tests/capability-*.test.ts tests/testing-*.test.ts tests/composition-trials.test.ts tests/composition-replay.test.ts tests/multi-world-example.test.ts tests/operation-baseline.test.ts packages/cli/tests/testing-parity.test.ts
node --import tsx --test --test-reporter=tap packages/capability/tests/*.test.ts packages/cli/tests/functions.test.ts
```

첫 묶음은 검증용 풀이와 일부러 틀린 풀이, 사건 시점, 실패와 취소, SDK·CLI 보고서 일치 등을 검사한다. 두 번째 묶음은 [실제 공개 함수와 목록의 대조](../../../packages/capability/tests/engine.test.ts)와 [CLI 조회](../../../packages/cli/tests/functions.test.ts)를 포함한다. AI가 처음 보는 과제에서 적합한 함수를 골랐는지는 별도로 측정해야 한다.

```sh
dir=docs/features/testing-framework/examples
node --import tsx packages/cli/src/main.ts run test -f "$dir/health.tests.yaml" --json
node --import tsx packages/cli/src/main.ts run test -f "$dir/wrong-hit.tests.yaml" --json
```

[정상 입력](../testing-framework/examples/health.tests.yaml)은 종료 코드 0, 두 사례 모두 통과했다. [결함 입력](../testing-framework/examples/wrong-hit.tests.yaml)은 의도대로 종료 코드 1이었다. `test.mismatch`가 `hit`의 500,000 µs, 입력 커서 1에서 체력 기대 70, 실제 80을 가리켰다. CLI 결과를 수집할 때 성공의 `value`와 실패 시 존재하는 `observed`를 모두 읽고, 실행 오류만 있는 경우 보고서 부재를 기록한다.

## 2. AI 실행기의 첫 장애 재현

아래 두 명령은 모델을 호출하지 않는다. 첫 명령의 `dry-run`은 계획 출력용 모델 이름이다. 실제 실행을 막는 조건은 유료 에이전트에 `--allow-ai`를 주지 않은 것이다.

```sh
(cd evals && node --import tsx capability/run.ts --agent codex --model dry-run --repeats 1 --timeout 600)
(cd evals && node --import tsx capability/self-test.ts)
```

- 첫 명령은 조건 A, 8과제 × 1회, 회당 600초를 출력했다. 격리·빌드·채점은 시작하지 않는다.
- 두 번째 명령은 macOS에서 `openLab`의 사전 검사에 걸렸다. `The agent workspace still mentions the evaluation`과 함께 [Engine Skills 제안서](../engine-skills/proposal.ko.md)가 표시됐다. 원래 커밋의 7행과 416행에 평가 문서 링크가 있다. 이 실패는 게임 과제 결과나 모델 실패로 집계할 수 없다.

[평가 도구](../../../evals/)의 `capability/workspace.ts`는 평가 자료를 제외하고, 지정된 일부 파일에서만 링크가 든 줄을 제거한 뒤 전체 사본을 검사한다. 위 문서는 두 목록 밖에 있었다. [첫 단계](development.ko.md#p0-실행-전제와-판정-고정)에서 **평가용 사본을 만드는 규칙**을 고치고 자체 점검을 다시 실행한다. 원본 문서나 누출 검사를 지우면 평가 조건이 달라진다.

## 3. 집계 결과와 측정 단위 확인

```sh
node --import tsx tests/operation-bench.mjs --rows 20000 --batch 1 --warmup 2 --samples 5
```

[집계 벤치마크](../../../tests/operation-bench.mjs)는 시드 73의 20,000행 중 19,813행을 채택하고 187행을 제외해 16그룹을 만들었다. 한 행씩 50회 변경했고 실제 변경과 통지가 각각 50건이었다. 전체 계산과 갱신 결과를 [독립 계산](../../../tests/support/operation-benchmark.ts)에 대조했다. 한 프로세스에서 출력 형식을 확인한 짧은 실행이어서 성능 합격선은 정하지 않았다.

## 4. Spellimals의 저장과 재생 검증

예제의 준비 스크립트가 [현재 코어의 공개 패키지](../../../scripts/prepare-engine.mjs)를 예제 전용 폴더에 만들었다. 기존 외부 설치본이나 심볼릭 링크가 있으면 이 스크립트가 유지하므로 새 비교 실험에서는 실제로 읽은 패키지의 위치와 버전을 확인한다.

```sh
npm --prefix examples/spellimals test
npm --prefix examples/spellimals run restores -- 47341 1
replays=$(mktemp -d)
SPELLIMALS_RECORDS="$replays" npm --silent --prefix examples/spellimals run balance -- 1001 5 2
npm --silent --prefix examples/spellimals run verify -- "$replays/1001.json" "$replays/1002.json"
```

- `47341`의 다섯 라운드에서 저장 48회, 상태 비교 106회를 확인했다. 비교 대상은 같은 버전의 중단 없는 실행이었다.
- `1001`과 `1002`는 각 다섯 라운드, 합계 10전이었다. 재계산한 종료 틱의 합은 각각 6,592와 8,046이다. `balance`가 한 스레드에서 두 전장을 번갈아 진행했다.
- 다음 검사는 앞 명령이 남긴 파일을 메모리로 읽어 첫 라운드 피해만 1 높였다. [명단 복원](../../../examples/spellimals/journey.ts)은 성공하고 전투를 다시 계산한 검사는 첫 라운드에서 거절했다. 원본 파일은 유지한다.

```sh
node --import tsx --input-type=module - "$replays/1001.json" <<'JS'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { replay, resume } from './examples/spellimals/journey.ts'

const log = JSON.parse(readFileSync(process.argv[2], 'utf8'))
assert.deepEqual(replay(log), resume(log))
log.turns[0].damage[0] += 1
assert.doesNotThrow(() => resume(log))
assert.throws(() => replay(log), /Replay diverged at round 1/)
JS
```

## 5. 한파를 넣기 전의 보호막 대조군

[기존 회복 검사](../../../examples/spellimals/rites.test.ts)의 전투 조건으로 첫 실험에 필요한 경계 틱을 더 관측했다. 위 예제 테스트로 패키지를 준비한 뒤 실행한다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { battle } from './examples/spellimals/battle.ts'
import { start } from './examples/spellimals/journey.ts'
import { define } from './examples/spellimals/spell.ts'

const { party } = start(1)
for (const team of [party.dawn, party.dusk]) {
  const unit = team.units[0]
  team.units = [{
    ...unit, spell: define('beam', 'wind'), skill: 'morph', passive: 'battery',
    stats: { ...unit.stats, power: 14, health: 500, mana: 90, resist: 0, pace: 0 },
  }]
}
const fight = battle(52, 1, party)
try {
  for (const unit of fight.fighters) unit.first = unit.skillReady = 9999
  fight.teams.dawn[0].release = 60
  const target = fight.teams.dusk[0]
  const observed = []
  for (const frame of [60, 299, 300, 360, 419, 420, 600, 720]) {
    while (fight.frame < frame) assert.ok(fight.tick())
    assert.equal(target.lastHit, 60)
    assert.equal(target.received, 0)
    assert.equal(target.body.actor.read('Ward'), target.recharged)
    observed.push(target.recharged)
  }
  assert.deepEqual(observed, [0, 0, 3, 6, 6, 9, 16, 16])
  console.log(observed)
} finally {
  fight.dispose()
}
JS
```

8개 관측값과 지원 소모량 0을 확인했다. [첫 실험의 한파 적용 열](spellimals.ko.md)은 이 대조군과 요구사항으로부터 정한 기대값이다.

## 6. 실제 여정에서 회복이 일어나는 시점

첫 다섯 라운드에서 아침 무리의 보상을 `autoDraft`로 선택해 300·360틱에 각 동물의 누적 자연 회복량이 늘었는지 살폈다. 시드 47341과 1002에서는 없었고, 1001에서는 2·3라운드의 360틱에 한 번씩 있었다. 따라서 기본 시드만으로는 이 구간의 한파 누락을 검출하기 어렵다.

다음은 **시드 1001의 2라운드**를 다시 관측하는 명령이다. 359틱에 멈춘 직후 저장하고 원래 실행과 복원한 실행을 나란히 한 틱 진행한다. 두 실행 모두 저녁 무리의 ID 1인 동물의 마지막 피격은 103틱이었다. 누적 자연 회복량이 0에서 3으로, 개인 보호막이 6에서 9로 바뀌었고 사건 목록도 일치했다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { start, simulate, next } from './examples/spellimals/journey.ts'
import { autoDraft } from './examples/spellimals/cards.ts'
import { session, restore } from './examples/spellimals/session.ts'

const first = start(1001)
const pick = autoDraft(1001, 1, 'dawn', first.party.dawn)
const second = next(first, simulate(first), pick)
const run = session(second, true)
const read = s => {
  const u = s.fight.teams.dusk.find(unit => unit.animal.id === 1)
  return [s.fight.frame, u.lastHit, u.recharged, u.body.actor.read('Ward')]
}
let copy
try {
  while (run.fight.frame < 359) assert.ok(run.tick())
  run.toggle()
  copy = restore(run.save())
  for (const item of [run, copy]) {
    assert.deepEqual(read(item), [359, 103, 0, 6])
    assert.equal(item.tick(), false)
    item.toggle()
    assert.ok(item.tick())
    assert.deepEqual(read(item), [360, 103, 3, 9])
  }
  assert.deepEqual(copy.fight.events, run.fight.events)
} finally {
  run.fight.dispose()
  copy?.fight.dispose()
}
JS
```
