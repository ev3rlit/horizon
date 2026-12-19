# 의도에서 검증된 시나리오까지

`everlight-engine/intent`는 사람과 제작 도구가 같은 기능 등록소, 시나리오, 검사 조건을 공유하도록 한다. 도구는 `library.search`로 입력 스키마를 검색하고 기존 기능을 합성한다. `evaluateIntent`는 현재 결과를 관측한다. `solveIntent`는 선언한 후보를 실제 엔진에서 실행하고 목표를 모두 만족하는 수정안을 반환한다. 네트워크나 모델 호출은 필요하지 않다.

```js
import assert from 'node:assert/strict'
import {z} from 'zod'
import {defineFeature, library, component, entity, when, every, sequence,
  increment, emit, ref, seconds} from 'everlight-engine/composition'
import {clock, instant} from 'everlight-engine/time'
import {scenario, compileScenario} from 'everlight-engine/scenario'
import {intent, expectValue, expectOutput, vary, solveIntent, editScenario} from 'everlight-engine/intent'

const hp = ref('Scout', 'hp')
const features = library({
  pulse: defineFeature(
    z.strictObject({amount: z.number().min(0).max(10)}).describe('Recover health'),
    ({amount}) => entity('Scout', component('hp', 50),
      when(every(seconds(1)), sequence(increment('hp', amount), emit('healed', hp)))),
  ),
})
assert.equal(features.search('health')[0].use, 'pulse')
const start = clock(instant('2026-12-19T00:00:00Z'))
const initial = scenario({clock: start}, features.use('pulse', {amount: 3}))
const timing = intent(initial,
  expectValue(seconds(0.999999), hp, 50),
  expectValue(seconds(1), hp, 55),
  expectValue(seconds(3), hp, 65),
)
const request = intent(timing,
  expectOutput(seconds(3), 'healed', {entity: 'Scout', value: 65}),
  vary(0, 'amount', [2, 4, 5, 8]),
)
const result = solveIntent(request, {features})
assert.ok(result.ok)
const {source, change, undo, report, ir} = result.value
assert.equal(change.edits.length, 1)
assert.deepEqual(report.outputs.map(e => e.time), [1, 2, 3])
assert.deepEqual(editScenario(source, undo).value, initial)
const run = compileScenario(ir).create()
run.advanceTo(3)
assert.equal(run.read(hp), 65)
run.dispose()
```

## 선택과 검증 규칙

1. `intent`는 시나리오나 기존 의도에 목표와 선택지를 더한다. `vary`의 번호는 `source.compose`의 0부터 시작하는 인덱스다. 기능 이름과 옵션명, 설명에서 공백으로 구분한 검색어를 모두 찾는다. `library.catalog()`에서 전체 입력 스키마를 읽는다. 위 예제처럼 등록한 함수만 호스트가 실행한다.
2. 원본부터 실행한 뒤 변경한 옵션의 수가 적은 후보를 먼저 시도한다. 같은 개수면 선언한 선택지 순서를 따른다. 한 번에 전체 조합을 메모리에 만들지 않는다. `vary`는 직접 지정한 옵션의 숫자·문자열·참거짓·null만 다룬다. 카탈로그에서 조회한 행은 수정하지 않는다. 잘못된 기존 값은 올바른 후보로 교정할 수 있다.
3. 시간은 시나리오와 같은 단위, 달력 또는 초 단위를 쓴다. 각 목표 시각을 마이크로초 단위로 맞추고 타이머와 입력 경계도 방문한다. 같은 틱에 실패한 입력이 여러 개면 모두 소비한 뒤 상태를 검사한다. `expectIssue(at, code, kind, count)`로 명시한 중단만 허용한다. 복구한 문제는 진단 기록에서 볼 수 있다. 불변식 위반은 성공으로 판정하지 않는다.
4. 목표를 충족하면 같은 입력·시드·관측 시각으로 두 실행을 대조한다. `ir`은 등록소 없이 재생 가능하다. 별도로 등록한 수치 연산을 사용했다면 해당 대수도 제공한다. `change`와 `undo`는 수정 대상의 기능명·필드·기존 값이 일치해야 적용된다. 없는 옵션과 명시한 null을 구분한다. `editScenario`는 원본을 건드리지 않으며 결과를 실행하기 전 컴파일한다.
5. `intent.unsatisfied`는 충족한 조건이 가장 많은 후보에서 처음 어긋난 경로와 실제 값을 알린다. 후보 128개, 후보들에서 관측한 프레임 32,768개가 기본 한도다. 세 번째 인수 `{candidates, frames}`로 조정한다. 한도 도달은 `intent.budget`이다. 출력·변경·진단은 종류별 64건까지 표시하며 목표 판정에는 전체를 사용한다.

## CLI

```sh
npm run game:inspect -- --search=cooling
npm run game:inspect -- --schema=intent
npm run game:inspect -- works/scout.intent.yaml --solve
npm run game:inspect -- works/scout.intent.yaml --solve --ir
```

`works/scout.intent.yaml`은 여행자의 열과 바람을 합성한다. 3초에 열 65, 8초에 추위 신호가 한 번 나오는 조건에서 `cooling`을 3에서 5로 바꾼다. `--solve`를 빼면 처음 선언을 평가하며 목표가 어긋날 때 종료 코드는 1이다. `everlight-inspect source.json --edit=change.json`은 수정 결과를 컴파일한 뒤 표준 출력으로 돌려준다. 자동 저장은 하지 않는다.
