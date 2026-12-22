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

## 경로 방어 게임

선택 진입점 `@everlight/compose/defense`는 경로별 출현, 이동, 건설, 지원 효과, 표적 선택, 동시 사격, 보상과 승패를 조합합니다. [단일 도로 예제](tests/defense.test.mjs)와 [Saltwake](../../examples/saltwake/game.ts)의 맵, 유닛, 능력, 비용과 문구는 각 게임이 소유합니다.

1. `path`와 `group`으로 경로와 대열을 만듭니다. `satisfies Defense`와 `defaultKeys` 또는 리터럴 키를 쓰면 주문에 허용되는 경로와 건물 이름이 추론됩니다. `defenseSchema`가 JSON 입력도 검사합니다.
2. `defense(config, loadout)`에 공격 목록, 효과 목록과 경로 능력을 전달합니다. 기본 포격은 GAS의 `impact` 계약을 사용합니다. 기본 규칙은 기지 하나, 건물 두 단계, 경로 능력 한 슬롯을 전제로 합니다.
3. `scenario(config)`는 편집 가능한 모듈을 만듭니다. 단계 추가나 교체 후 `defense(config, loadout, edited)`로 별도 게임을 만듭니다. 설정 자체가 바뀌면 새 설정으로 모듈을 다시 생성하세요. 다른 장르는 루트 조합 함수에서 시작할 수 있습니다.
4. `open(game, snapshot?, seed?)`이 실행을 열고 `forecast(session, order, steps)`는 같은 계획의 복제본만 진행합니다. 사용이 끝나면 `session.run.dispose()`를 호출합니다. 저장본은 실행 계획에 결합되므로 게임 버전 간 변환은 해당 게임이 명시합니다.

## 저장소에서 검증하기

```sh
npm --prefix packages/compose test
npm --prefix packages/compose run test:package
```

두 번째 명령은 npm tarball을 저장소 밖에 풀고 공개 진입점만 사용하는 TypeScript 코드를 엄격 모드로 검사합니다. 같은 폴더에서 두 예제의 테스트를 다시 실행합니다. 패키지 제작에는 저장소의 TypeScript와 엔진 준비 스크립트를 사용합니다.
