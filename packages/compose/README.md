# @everlight/compose

Everlight의 공개 선언을 합성하는 독립 ESM 패키지입니다. 엔진과 Zod는 소비자가 제공하는 피어 의존성입니다. 저장소에서 개발 중인 비공개 패키지이며 npm 레지스트리에 배포하지 않았습니다.

## 규칙을 조립하고 파생하기

`@everlight/compose`는 상수, 질의, 실행 조건이 있는 명령, 단계, 불변식을 이름으로 조립합니다. [물 공급과 수확 예제](tests/compose.test.mjs)는 GAS 없이 실행됩니다.

```ts
import { rows } from 'everlight-engine/composition'
import {
  compose, command, stage, increment, every, state, insertStage, lower,
} from '@everlight/compose'

const irrigation = compose(
  command('open', rows.not(state('open')), rows.set('open', true)),
  stage('before', 'Irrigate', increment('water', 2)),
)
const garden = compose(
  irrigation,
  stage('after', 'Harvest', every(state('water'), 4, increment('yield'))),
)
const rainy = insertStage(garden, 'before', 'Harvest', 'Rain', increment('water'))
const program = lower(rainy, { interval: 1_000_000, active: state('open') })
```

- `compose`는 조각과 모듈을 순서대로 결합합니다. `replace(module, kind, id, ...parts)`는 같은 위치에서 교체하며 빈 목록이면 삭제합니다. `insertStage`는 기준 단계와 같은 시계 구간에서 앞이나 뒤에 삽입합니다. 결과를 다시 합성할 수 있고 원본은 유지됩니다.
- `moduleSchema`는 버전 1 JSON을 검사합니다. 같은 종류의 중복 이름, 존재하지 않는 편집 대상과 잘못된 시계는 오류입니다. 단계의 실행 순서는 초기화, 각 간격의 before, 엔진 시간 갱신, after입니다.
- `lower`의 결과는 엔진의 `rows.Program`입니다. 상태 스키마와 외부 연산 포트를 선언한 `rows.rules`에 연결하고 `compileGame`으로 실행합니다. 포트 구현과 세션은 JSON에 포함되지 않습니다. 다른 환경에서는 같은 의미의 포트가 필요합니다.

## 도메인에 독립적인 조합

[배송과 정산 예제](tests/schedule.test.mjs)는 물품 입고 시각을 선언하고 같은 잔액을 기준으로 여러 수령인의 정산 금액을 확정합니다.

- `series(count, start, step, payload)`는 지정한 간격으로 데이터 행을 생성합니다. `at`는 예약된 시각 필드입니다. `sorted`로 정렬한 뒤 `due`에 현재 시각과 저장되는 커서 필드를 전달하면 도래한 행마다 한 번씩 효과를 실행합니다. 목록은 처리 중에 순서가 바뀌지 않아야 합니다.
- `project`, `where`, `first`, `some`은 질의의 입력과 결과를 연결합니다. `batch`는 쓰기 전에 질의 결과 전체를 계산합니다. 계산한 수치는 고정되며 행 참조는 원래 대상을 가리킵니다. 효과는 순서대로 실행합니다.
- `crosses(previous, current, threshold)`는 값이 기준 미만에서 기준 이상으로 바뀔 때 참입니다.
- `speculate(open, inspect)`는 실행 측에서 동기적으로 비교할 분기를 열고 검사 종료 시 모두 해제합니다. 저장본과 분기 생성 함수는 호출자가 제공합니다. 이 함수는 실행 선언에 포함되지 않습니다.
- `path`와 `pointAt`은 평면상의 곡선을 누적 거리로 조회합니다. 어떤 객체가 어떤 속도로 움직일지는 호출자가 결정합니다.

## 저장소에서 검증하기

```sh
npm --prefix packages/compose test
npm --prefix packages/compose run test:package
```

두 번째 명령은 npm tarball을 저장소 밖에 풀고 공개 진입점만 사용하는 TypeScript 코드를 엄격 모드로 검사합니다. 같은 폴더에서 두 예제의 테스트를 다시 실행합니다. 패키지 제작에는 저장소의 TypeScript와 엔진 준비 스크립트를 사용합니다.

## GAS와 레코드 함께 쓰기

[제작소와 전력망 예제](tests/gameplay.test.mjs)는 공개 GAS 포트를 이용합니다.

- `attributes('Stock', { Ore: { base: 5, min: 0 } })`는 GAS의 `attributeSet`을 만들고 그 이름으로 `at(owner).Ore`, `write`, `credit`, `spawn`을 제공합니다. `at`은 효과가 반영된 현재값을 읽습니다. 영구 증감인 `credit`의 기준과 선택적 상한은 기본값입니다. [일시 효과와 저장 복원 테스트](tests/credit.test.mjs)를 참고하세요.
- `refs(schema, alias)`는 객체 스키마의 필드명을 레코드 식으로 펼칩니다. `activation(owner, grant, target)`은 같은 부여 슬롯에서 비용, 거부 사유, 재사용 대기와 실행을 얻습니다. `decision`에는 변환 없이 입력을 검증하는 식과 가격, 거부 사유, 오류 문구, 실행 효과를 전달합니다. 유효한 명령은 객체처럼 참으로 평가되고 거부 사유가 없을 때는 null이어야 합니다.
- `effectRelation`에서 출처와 대상, 연결 조건, 효과와 회수 태그를 선언합니다. 출처를 추가하면 `attach`, 대상을 추가하면 `receive`를 호출합니다. 변경 전에는 `detach`로 출처와 태그가 일치하는 효과를 한 번 회수합니다. `selection`은 GAS 대상 질의에 행과 위치를 연결합니다.
- `scenario`는 명시한 상태 스키마, 포트, 시계, 규칙 모듈과 GAS 콘텐츠를 함께 컴파일합니다. `bindings`의 입출력 타입은 호스트 계약입니다. 외부 입력의 런타임 검증은 선언된 포트에서 수행합니다. `forecast`의 동기 콜백이 비교를 요청하면 두 분기를 같은 횟수만큼 진행하고, 종료 시 예외가 발생해도 모두 해제합니다.
- `upgradeProgram`은 호출자가 지정한 구버전 정적 프로그램만 교체합니다. 길이와 두 다항식 값은 버전 식별용입니다. 저장본의 신뢰성을 보증하지 않으며 반드시 엔진 복원 검증을 거쳐야 합니다.
