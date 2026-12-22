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
