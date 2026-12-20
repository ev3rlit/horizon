# 사례 A · 두 기사와 다리

[TypeScript 선언](encounter.ts) · [JSON](encounter.game.json) · [YAML](encounter.model.yaml) · [고정 기대값](expected.json) · [재시작과 복원](../../entities-and-templates.ko.md)

Node.js 24에서 저장소 루트의 `npm run test:entities`를 실행하면 엔진을 빌드하고 [A~F 검사](../verify.test.ts)를 실행한다. `npm --prefix packages/cli run test:models`는 같은 선언을 CLI 세션에 전달한다.

## 같은 기반에서 개별 체력 지정하기

아래와 다른 사례의 JavaScript 블록은 빌드 후 `docs/features/entity-modeling-language/examples`에서 실행한다. 각 블록을 `node --input-type=module`의 표준 입력으로 전달할 수 있다. 임시 프로젝트에서 `everlight-engine`을 설치하고 이 예제 폴더를 복사해도 같다.

```js
import assert from 'node:assert/strict'
import { compileGame, entity, game, ref, values } from 'everlight-engine/composition'
import { Health, Damage, Living } from './character/encounter.ts'

const Character = entity('Character', Health)
const Elite = entity('Elite', Character, values(Health, { current: 150, maximum: 150 }))
const Rowan = entity('Rowan', Elite, values(Health, { current: 120 }))
const Mira = entity('Mira', Elite)
const plan = compileGame(game(Rowan, Mira, Damage, Living))
const run = plan.create()
const hp = ref('Rowan', 'Health', 'current')
assert.equal(run.read(hp), 120)
assert.equal(run.send('hit', { amount: 20 }, 'Rowan')[0].name, 'Damaged')
assert.equal(run.read(hp), 100)
assert.equal(run.read(ref('Mira', 'Health', 'current')), 150)
assert.equal(plan.create().read(hp), 120)
assert.equal(plan.withInitial({ target: hp, value: 110 }).create().read(hp), 110)
assert.equal(plan.restore(run.snapshot()).read(hp), 100)
assert.equal(compileGame(game(Elite)).create().read(ref('Elite', 'Health', 'current')), 150)
```

`resource(name)`는 `current`, `maximum`, 읽기 전용 `ratio`와 상한 제약을 합성한다. Health는 여기에 `regeneration`을 추가한다. `ref('Health', ['current'])`는 규칙을 적용하는 개체의 경로다. `ref('Rowan', 'Health', 'current')`는 개체까지 지정한다. `plan.sourceOf(hp)`에서 타입 정의와 Elite, Rowan의 입력 위치를 확인할 수 있다.

## 네 개체에 다섯 번 입력하기

전체 선언은 Character, Elite, Bridge, Rock을 재사용하고 Rowan, Mira, Gate, Stone만 배치한다. 세 입력 형식의 의미 IR과 다음 실행 결과를 대조한다. 각 입력 후 비대상 값과 원본 선언도 확인한다.

| 대상 | 피해량 | 결과 | 확정 이벤트 또는 거부 코드 |
| --- | ---: | --- | --- |
| Rowan | 20 | 120 → 100 | Damaged 100 |
| Gate | 110 | 100 → 0 | Damaged 0 |
| Gate | 1 | 0 유지 | `target.depleted` |
| Stone | 20 | Mass 10 유지 | `input.component` |
| Mira | −1 | 150 유지 | `input.field` |

Living은 Mira, Rowan 순이다. 같은 Damage와 Living을 두 번째 게임의 Sol에 적용하면 83에서 18을 차감해 65가 된다. 같은 `resource`로 만든 Mana는 현재값 100과 비율 1을 유지한다. 기대 파일은 시험에서 읽기만 한다.
