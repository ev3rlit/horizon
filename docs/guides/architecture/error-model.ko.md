# 오류 데이터와 복구 연산

[설계 헌법 제6장](../../../rules/constitution/README.md) · [공통 합성 연산](../../roadmap/language.ko.md#오류-처리) · [단계별 검증](../../roadmap/phases.ko.md#오류-처리를-단계별로-검증하는-방법)

**2026-12-20 결정** — 엔진은 모든 도메인에 오류 처리를 공통 합성 연산으로 제공한다. 오류는 원인과 맥락을 가진 데이터다. 실패를 처리한 선언은 다시 다른 선언의 일부가 될 수 있다. 아래 타입, 함수 이름과 세부 실행 정책은 설계안이다.

## 결과와 오류

연산의 결과에는 성공 값이나 실패 정보가 담긴다. 실패를 전달하는 계층은 자신의 맥락을 덧붙이고 최초 원인을 보존한다. 예를 들어 월드 로더는 어떤 월드를 여는 중이었는지, 에셋 로더는 어떤 파일을 읽지 못했는지 각각 기록한다.

| 정보 | 의미 |
| --- | --- |
| `kind` | 규칙 거부, 실행 실패, 취소, 엔진 불변식 위반을 구별한다. |
| `code` | 도메인이 소유하는 안정적인 식별자다. 복구 규칙은 종류와 코드로 분기한다. |
| `phase`, `path` | 선언 검증, 컴파일, 실행, 외부 효과 중 어느 단계에서 어떤 선언을 처리했는지 기록한다. |
| `context` | 엔티티, 규칙, 틱, 자원 ID 등 해당 상황을 재현할 수 있는 구조화된 값이다. |
| `cause` | 하위 작업의 원인 오류다. 순환 참조를 허용하지 않는다. |
| `message` | 사람이 읽는 설명이다. 번역이나 문구 수정이 실행 결과에 영향을 주지 않는다. |

```json
{
  "ok": false,
  "error": {
    "kind": "failure",
    "code": "world.loadFailed",
    "phase": "effect",
    "path": ["worlds", 0],
    "context": { "world": "Boreal" },
    "cause": {
      "kind": "failure",
      "code": "assets.unavailable",
      "phase": "effect",
      "path": ["worlds", 0, "textures", 2],
      "context": { "asset": "snow" }
    }
  }
}
```

호스트는 언어별 예외를 공통 오류로 변환한다. 공개 데이터는 스키마로 검증하고 직렬화할 수 있어야 한다. 스택, 장치 객체, 콜백은 로컬 진단에만 보관한다. 네트워크에서는 수신자에게 공개한 코드와 필드만 전송한다.

## 결과를 합성하는 법

`ok(value)`와 `err(error)`는 결과 데이터다. `map`은 성공 값에만 함수를 적용한다. 다음 함수도 결과를 반환하면 `flatMap`으로 연결해 결과가 중첩되지 않게 한다. 두 연산 모두 앞에서 실패하면 다음 함수를 호출하지 않고 같은 오류를 전달한다.

```ts
const plan = pipe(
    readDeclaration(source),
    flatMap(validateReferences),
    flatMap(buildPlan),
    map(summarizePlan),
)
```

읽기에 실패하면 참조 검사와 계획 생성을 건너뛴다. 참조 검사에서 실패하면 읽기를 반복하지 않는다. 오류에 작업 맥락을 추가할 때는 `cause`로 기존 오류를 연결한다. 이 예시의 함수 이름은 제안이다.

## 복구 규칙의 합성

다음은 목표 문법이다. 마나가 부족할 때는 시전을 거부하고, 호출자가 그 거부에 어떻게 반응할지 정한다.

```ts
const cast = atomic(sequence(
    ensure(atLeast(ref('mana'), 3), 'combat.insufficientMana'),
    increment('mana', -3),
    set('damage', divide(10, payload())),
    emit('castSound'),
))

const playerCast = recover(
    cast,
    onError('combat.insufficientMana', emit('showManaHint')),
)

const playerRule = when(event('cast'), playerCast)
```

- `ensure`가 거짓이면 지정한 코드로 거부한다. 조건이 거짓일 때 본문만 건너뛰는 `guard`와 구별한다.
- `recover`는 일치한 처리기의 결과를 반환한다. 처리기가 실패하면 원래 오류를 원인으로 연결해 바깥으로 전달한다. 위 예시에서 0으로 나눈 오류는 마나 부족 처리기를 지나 상위로 전달된다.
- 선언 오류는 실행 전에 보고한다. 독립적인 검증 오류는 원본 경로별로 모은다. 엔진 불변식 위반은 해당 실행을 중단하고 진단하며 일반 대체 행동으로 숨기지 않는다.
- 취소 시 정리를 실행하고 자동 재시도를 중단한다. 재시도는 허용한 일시적 오류에 한해 횟수와 시간을 제한한다. 외부 쓰기는 중복 실행을 막을 수 있을 때만 재시도한다.

## 상태와 출력의 확정

| 실행 범위 | 실패했을 때의 제안 |
| --- | --- |
| `sequence` | 실패한 단계에서 멈춘다. 앞서 확정한 단계의 상태와 출력은 유지하고 구독자에게 최종 확정값을 알린다. |
| `parallel` | 분기별 결과와 완료 여부를 구별한다. 같은 순간 여러 분기가 실패하면 선언 순서로 원인을 기록한다. 전체 취소와 원자성이 필요한 경우 각각 명시한다. |
| `atomic` | 성공할 때까지 변경과 출력을 보류한다. 실패 시 범위 안의 변경과 미전달 출력을 폐기한 뒤 바깥 복구 규칙을 실행한다. |
| 외부 효과 | 확정 후에만 사운드 재생이나 패킷 전송을 요청한다. 전달 실패는 별도 결과로 기록하고, 이미 확정한 행동 전체를 자동으로 반복하지 않는다. |

첫 `atomic`은 같은 시뮬레이션 단계 안에서 끝나는 수치 변경과 출력 예약부터 지원한다. 대기, 외부 입출력, 난수 소비, 타이머 등 복원할 수 없는 연산은 간접 호출까지 검사해 지원 범위를 벗어나면 컴파일 때 거부한다. 구독자나 출력 수신기가 던진 예외는 확정 이후의 전달 실패로 구분한다.

## 첫 구현 과제

현재 [실행기](../../../packages/engine/src/composition/simulation.ts)는 순차 실행 중 앞 단계의 상태를 갱신한다. 뒤에서 예외가 발생하면 `send`가 `flush`를 건너뛰고 `end`에서 대기 중인 알림과 출력을 지운다. [기존 0 나눗셈 테스트](../../../examples/studio/tests/composition-lab.test.ts)는 실패한 출력이 다음 입력으로 새지 않는지 검사한다. 앞서 확정한 값과 구독 알림의 일치도 검사해야 한다.

저장소 루트에서 다음 명령으로 현재 동작을 재현할 수 있다. 이 예제는 기존 API만 사용한다.

```sh
node --import tsx --input-type=module <<'JS'
import {
  compileGame, game, entity, component, rule, when, event, sequence,
  increment, emit, set, divide, payload, ref,
} from './packages/engine/src/composition/index.ts'

const changes = [], outputs = []
const cast = rule('cast', when(event('cast'), sequence(
  increment('mana', -3),
  emit('sound'),
  set('damage', divide(10, payload())),
)))
const sim = compileGame(game(entity('Player',
  component('mana', 10), component('damage', 0), cast,
))).create({ onEmit: output => outputs.push(output.name) })
const mana = ref('Player', 'mana')
sim.subscribe(mana, value => changes.push(value))
try { sim.send('cast', 0) } catch (error) { console.log(error.message) }
console.log({ mana: sim.read(mana), changes, outputs })
JS
```

| 같은 초기 상태에서 실행 | 마나 | 마나 변경 알림 | 사운드 출력 |
| --- | ---: | --- | --- |
| 현재 `sequence`, 입력 0으로 실패 | 7 | 없음 | 없음 |
| 목표 `sequence`, 입력 0으로 실패 | 7 | 7 한 번 | 앞 단계에서 확정한 `sound` 한 번 |
| 목표 `atomic(sequence(…))`, 입력 0으로 실패 | 10 | 없음 | 없음 |
| 목표 `atomic(sequence(…))`, 입력 2로 성공 | 7 | 7 한 번 | `sound` 한 번 |

1. 위 사례를 회귀 테스트로 옮긴다. [컴파일러](../../../packages/engine/src/composition/plan.ts)가 검출하는 상수 0과 실행 시 들어오는 0을 구별하고, 오류 코드와 원본 경로를 검사한다.
2. 일반 순차 실행에서 확정된 변경과 출력의 전달을 보장한다. 실패 직후 정상 입력을 보내 이전 알림이나 출력이 중복되지 않는지 확인한다.
3. 원자적 실행과 선택적 복구를 추가한다. 같은 입력을 직접 전달한 경우와 기록에서 재생한 경우의 상태, 출력 순서, 오류 원인을 대조한다.
