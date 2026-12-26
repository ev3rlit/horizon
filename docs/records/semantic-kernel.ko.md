# Semantic Kernel 구현과 검증 기록

[마일스톤](../roadmap/semantic-kernel.ko.md) · [설계 헌법](../../rules/constitution/README.md) · [성능 원자료](../measurements/semantic-kernel/baseline.json)

## SK-00 조사 기준

2026-12-21에 `5b2f5e3fdd28214fd2e78f16989e280bfd75993a` 위의 작업 트리를 복사해 측정했다. 기존 변경 중 코어 빌드에 포함된 항목은 장면·투영 선언, 월드·시간·스키마의 해당 연결과 `package.json`의 scene 내보내기다. 아래 기준 실행은 Semantic Kernel 구현을 적용하기 전이다. Node.js 24.18.0에서 `npm run check`와 `npm run test:composition`(981개)이 통과했다.

[독립 재현 기록](../measurements/semantic-kernel/reproduction/reproduction.ko.md)에는 원자료와 실제 출력, 성공·거부·미지원 분류가 있다. `node scripts/semantic-kernel-baseline.mjs`는 기준 커밋과 검사 파일 4개로 사본을 만든다. 최초 측정에 포함한 별도 개발 작업은 이 커밋에서 제외했다. 원래 장비에서 `node scripts/semantic-kernel-baseline.mjs artifacts/semantic-kernel/baseline-inputs`로 [입력 목록](../measurements/semantic-kernel/reproduction/manifest.sha256)에 맞는 사본을 지정하면 71개 해시까지 대조한다. 고정 패키지와 측정 자료는 당시 로컬 환경을 기록한 것이므로 깨끗한 체크아웃의 해시와 차이가 있다. 별도 AI 검증자가 같은 장비에서 코어를 다시 빌드하고 합성 검사 981건과 실험 A~C를 재현했다. 8,192개는 허용하고 8,193개는 거절하던 동작도 이 기준본에서 확인했다. 성능 재현은 60개 중 59개가 범위 안에 있었다. 엔티티 1,000개의 `publish` 중앙값이 0.081156 ms로 상한 0.079934 ms를 1.53% 넘었다. [비교 결과](../measurements/semantic-kernel/reproduction/compare.json)를 보존하고 허용 기준은 유지했다.

### 계약 차이와 구현 경계

| 조사 | 원문에서 실행까지 | 확인한 동작과 남은 차이 |
| --- | --- | --- |
| 게임 언어와 확장 | [Primitive](../../packages/engine/src/composition/algebra.ts) → call의 ID·버전·인자 → [식 컴파일](../../packages/engine/src/composition/calculation.ts) → 수치 또는 선언된 오류 | [테스트](../../tests/composition-algebra.test.ts)에서 호스트가 제공한 연산을 바인딩한다. [Feature](../../packages/engine/src/composition/library.ts)는 기존 선언으로 전개된다. 외부 함수의 이식성과 결정론을 이름만으로 가정할 수 없다. |
| EML과 상태 | [배치와 정의 수집](../../packages/engine/src/composition/assembly.ts) → [게임 스키마](../../packages/engine/src/composition/schema.ts) → [슬롯·관계·의존성](../../packages/engine/src/composition/plan.ts) → [실행과 구조 변경](../../packages/engine/src/composition/simulation.ts) | [구조 변경 검사](../../tests/composition-entity-relations.test.ts)에서 후보를 검증한 뒤 한 번에 교체한다. 이전 계획에서 독립적인 규칙을 얼마나 재사용했는지 보고하지 않는다. |
| Signal과 단위 | [연결 선언](../../packages/engine/src/signals/schema.ts) → [단위·좌표계·시계 변환](../../packages/engine/src/signals/transform.ts) → [제어 규칙과 원문 매핑](../../packages/engine/src/signals/index.ts) → 게임 슬롯 | [신호 테스트](../../tests/composition-signals.test.ts)가 변환의 필요성을 검증한다. 생성된 규칙에서 바인딩과 개별 변환 단계를 구분해야 한다. 단위가 있는 기존 포트 계약을 재사용한다. |
| 공간 필드 | [격자와 표본](../../packages/engine/src/field/index.ts) → `sampleAt` → 기본 연산 `field.sample` → 파생값 | [필드 검사](../../tests/composition-sample.test.ts)에서 같은 좌표계의 점만 허용한다. 공간을 모든 수치에 강제하지 않는다. |
| 실패와 외부 효과 | [규칙](../../packages/engine/src/composition/dsl.ts) → [실패 경로](../../packages/engine/src/composition/failure-paths.ts) → 단계 확정 → 구독자·출력 전달 | [전달 실패](../../tests/composition-commit.test.ts) 때 이미 확정한 상태를 유지한다. 개별 수신자에게 다시 전달할 때 상태 변경까지 재실행하지 않도록 구별해야 한다. |
| 제작과 관측 | [탐험자 원문](../../works/expedition.compose.yaml) → [확장](../../works/features.ts) → [CLI](../../packages/cli/src/component-inspection.ts)와 [검사 도구](../../scripts/inspect-game.ts) → `Scout.speed` | 5.5초에 보온 만료와 4 → 3.2를 확인했다. 정적 읽기 목록과 특정 실행 시점의 실제 피연산자를 구분해야 한다. [캔버스](../../packages/editor/PANELS.ko.md)의 정의·인스턴스·개인 세션 구분은 유지한다. |

### 고정 사례와 판정 범위

아래 세 사례는 [공개된 과제](../roadmap/semantic-kernel.ko.md#sk-08-emergence-verification)로, 변경 전 복사본에서도 세 테스트가 모두 통과했다. 실험 D의 독립 검증 근거로 쓰지 않는다.

- [A](../../tests/semantic-kernel-music.test.ts) — 진폭 0~1 및 주파수 0~256 Hz의 PCM에서 RMS와 양의 방향 영점 통과 횟수를 각각 구한다. 4 Hz로 낙하하는 입자는 등가속도 식으로, 8 Hz의 노출과 갈대 각도는 선형 변환으로 대조한다. 같은 시각에는 타이머가 입력보다 먼저 실행된다. 각도와 프레임 설정값을 비교하며 최종 렌더링 픽셀은 검사하지 않는다.
- [B](../../tests/semantic-kernel-worlds.test.ts) — 범람, 자원 부족, 같은 리비전의 두 요청, 철거를 확인한다. 후보를 만들고 `edit`를 제출하는 주체는 호스트다. 확정된 다리의 형상을 읽어 별도로 구한 도달성과 내비게이션 결과를 대조한다.
- [C](../../tests/semantic-kernel-worlds.test.ts) — 격자 중심에서 강수량만 변경한다. 토양 수분은 `rain × day / 2`, 누적 성장은 `3 × rain × day × (day + 1) / 16`이다. 성장량 3에서 AI 행동이 바뀌며 2일차 저장 전후 결과가 일치한다.

의미 비교 대상은 버전 1 게임·신호 선언과 여기서 생성하는 게임 IR이다. TypeScript로 조합한 데이터, JSON, YAML을 비교한다. 시간은 정수 마이크로초, 입력은 같은 시각에도 원래 순서를 유지하며 동일한 런타임과 시드에서 비교한다. 호스트 연산·외부 시계·장치 입력은 구현과 입력을 고정한 경우만 포함한다. 주요 오류 표본은 참조 누락, 단위·시계·좌표 불일치, 등록되지 않은 연산과 버전 불일치, 분모 0, 불변식 위반, 병행 거부, 확정 후 수신자 실패다. 제작 도구 인수 작업은 [SK-07의 네 가지](../roadmap/semantic-kernel.ko.md#sk-07-unified-authoring)로 고정한다.

```sh
npm run check
npm run test:composition
node --import tsx --test tests/semantic-kernel-*.test.ts
npm run -s game:inspect -- works/expedition.compose.yaml --replay=works/expedition.replay.json --at=5.5 --trace
```

### 성능 기준선

변경 전에는 단일 문서의 엔티티 한도가 8,192개였다. [벤치마크](../../tests/semantic-kernel-bench.mjs)의 `--regions`가 이 측정을 재현한다. 서로 참조하지 않는 최대 2,000개 단위의 지역을 전부 메모리에 올린다. 10만 개는 50개 게임을 순차 처리한 합계다. 각 실행에서 컴파일을 한 번, 각 동작을 두 번 예열한다. 시간 측정 바깥에서 모든 개체의 결과를 검사하고 별도 실행에서 V8 할당량을 표본 추정한다. 최대 RSS는 프로파일링을 포함한 프로세스 전체 수치다.

세 번의 독립 프로세스에서 얻은 중앙값의 중앙값이며 단위는 ms다. 전체 갱신은 모든 개체의 값을 바꾸고, 일부 갱신은 지역별 한 개체의 값을 바꾼다. 출력은 개체별 사건을 한 번 생성하고, 관계 편집은 지역별 연결 하나를 추가해 구조를 다시 검증한다.

| 개체 | 지역 | 전체 컴파일 | 전체 갱신 | 일부 갱신 | 출력 | 관계 편집 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 1 | 3.024 | 0.031 | 0.000294 | 0.0148 | 3.080 |
| 1,000 | 1 | 26.817 | 0.126 | 0.000264 | 0.0727 | 25.676 |
| 10,000 | 5 | 234.827 | 4.146 | 0.001052 | 1.778 | 217.557 |
| 100,000 | 50 | 2,293.107 | 101.781 | 0.020632 | 38.950 | 2,508.788 |

[비교기](../../tests/semantic-kernel-compare.mjs)는 동일한 환경에서 전체 세 번을 한 묶음으로 판정한다. 각 지표의 기준 중앙값에 세 실행의 최대 절대 편차 두 배를 더해 변동을 허용한다. 최소 허용 폭은 중앙값·RSS·할당량에서 10%, p95에서 20%다. 표본 할당량은 표본 간격과 배치 크기에 따른 추정 오차도 반영한다. 이는 이번 측정의 회귀 판정 규칙이다. 다른 장비나 Node 버전은 별도 기준선이 필요하다. 편차가 큰 경우 실패 원자료를 남기고 같은 조건에서 세 번 모두 다시 측정한다. 기존 경로에 없는 증분 컴파일과 워커 비용은 별도로 측정한다.

```sh
npm run build:core
out=$(mktemp -d)
for i in 1 2 3; do
  node tests/semantic-kernel-bench.mjs --regions > "$out/run-$i.json" || exit 1
done
node tests/semantic-kernel-compare.mjs --regions "$out"/run-*.json
```

## 단일 게임의 엔티티 수

선언, 조각 합성, 런타임 구조 편집, 스냅샷과 저장 파일에서 개체 수에 고정 상한을 두지 않는다. [선언 검증](../../packages/engine/src/composition/game-tree.ts)은 엔티티와 스냅샷 열의 각 행마다 펼친 값 25만 개를 허용한다. 순환 참조, 접근자, 배열의 누락과 깊이는 전체 경로에서 검사한다. 복원 시 세대와 열 길이는 실제 게임 배치와 대조한다. 게임을 전개할 때는 시스템·조인 작업 수에 `max(250000, 128 × 엔티티 수)` 예산을 적용한다. 개체당 컴포넌트·관계 수, 한 편집의 명령 수, 시간 이동당 타이머 발동 횟수 등 작업별 제한은 유지한다. 실제 규모는 메모리와 선언 복잡도에 의존한다.

[경계 회귀 검사](../../tests/composition-population.test.ts)는 8,192 → 8,193번째 생성, 대상별 갱신, 복원, 큰 조각의 조립과 오류 원본 위치를 확인한다. [대형 통합 검사](../../tests/semantic-kernel-scale.mjs)는 하나의 27,777,819바이트 JSON 선언을 빌드된 CLI에 파일과 표준 입력으로 전달한다. 기본 읽기 한도에서 큰 파일이 거부되고 명시한 한도에서는 둘 다 10만 개를 인식한다. 컴포넌트와 파생값을 합친 30만 슬롯을 직렬화·복원하고 마지막 핸들과 파생값을 대조한다. 별도로 빈 엔티티 250,001개를 담은 조각을 재합성해 마지막 핸들과 세대 열 전체를 확인했다.

### 단일 게임 첫 측정

[원자료](../measurements/semantic-kernel/single-game.json)는 개체 수 상한을 제거한 직후의 첫 세 실행이다. 기존 지역 분할 측정과 구별하며 게임별로 대상 한 개와 관계 한 개만 변경한다. 각 하위 프로세스의 V8 old space 한도는 8 GiB다. 중앙값은 ms이며 최대 RSS 열은 각 프로세스 최대치의 중앙값을 MiB로 표시한다.

| 개체 | 전체 컴파일 | 전체 갱신 | 대상 갱신 | 출력 | 관계 편집 | 최대 RSS |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 3.150 | 0.031 | 0.000309 | 0.014 | 2.976 | 118 |
| 1,000 | 28.641 | 0.134 | 0.000261 | 0.080 | 26.249 | 310 |
| 10,000 | 289.515 | 3.865 | 0.000308 | 2.103 | 261.981 | 1,651 |
| 100,000 | 2,892.567 | 75.805 | 0.000358 | 32.858 | 3,801.643 | 6,076 |

```sh
npm run build:core
npm --prefix packages/cli run build
node --max-old-space-size=8192 tests/semantic-kernel-scale.mjs
out=$(mktemp -d)
for i in 1 2 3; do
  node tests/semantic-kernel-bench.mjs > "$out/run-$i.json" || exit 1
done
node tests/semantic-kernel-compare.mjs "$out"/run-*.json
```

## SK-01 공통 의미와 비교

[직접 연결 검사](../../packages/engine/src/composition/ports.ts)의 `checkConnection({source, target})`은 엔티티를 만들기 전에 공개 포트의 방향, 숫자 범위, 단위, 좌표계, 표본 시계를 검사한다. 출력 범위는 입력 범위의 부분집합일 수 있다. 단위·좌표·시간 변환은 각각 `convert` 또는 `remap`, `reframe`, `atTick`으로 선언한다. 독립 검사와 [신호 컴파일러](../../packages/engine/src/signals/transform.ts)는 같은 연결 검사를 사용한다. EML의 저장형 데이터, 필드 보간과 행동 규칙은 각 계약으로 남겨 둔다.

[정규화](../../packages/engine/src/composition/semantics.ts)는 같은 버전과 연산 레지스트리를 사용해 컴파일한 **게임**을 비교한다. 신호 선언은 `compileSignals(doc).game`으로 내린 결과를 사용한다. 링크 단계의 EML 정의 수집과 숫자 0 정규화 뒤, 선택 사항인 빈 목록·정의와 `allowEmpty: false`를 정리하고 구체적인 개체의 지역 참조를 소유자 ID로 한정한다. 시스템·템플릿의 소유자는 실행 대상을 바인딩할 때 정한다. 연산 옵션과 필드 순서, 사건, 실패, 효과의 순서를 바꾸지 않는다. `compareGames`는 첫 차이의 의미 경로를 준다. 정규화한 구조가 다르다는 판정만으로 두 프로그램의 모든 실행 결과가 다르다고 결론 내릴 수는 없다.

`declarationSource`가 파일별 위치를 보관하고 `SignalPlan.sourcePath`와 기능 전개 기록이 원본 경로를 찾는다. [동등성 및 반례](../../tests/composition-semantics.test.ts)에서는 TypeScript·JSON·YAML의 게임과 신호를 비교하고, 사건 순서를 바꾼 반례와 단위·표본화 누락의 위치를 검사한다.

```sh
node --import tsx --test tests/composition-{semantics,ports,signals,units,fields,algebra}.test.ts
```

## SK-02 외부 기능 등록과 교체

[독립 패키지](../../tests/fixtures/semantic-kernel-plugin/index.mjs)는 공개 진입점에서 `primitive`로 순수 수치 연산 `weather.calibrate@2`를 등록한다. 이름·버전·매개변수 순서·옵션 스키마·실패 목록은 `algebra(...).catalog()`로 읽는다. 인수와 결과는 유한한 숫자다. 연산은 상태나 장치에 접근할 권한이 없다. 실제 코드를 신뢰할 수 있는지는 호스트가 확인해야 한다. 선언은 연산의 식별자, 버전, 옵션, 인수만 저장한다.

`defineFeature`는 검증된 옵션을 게임 조각으로 전개한다. `plugin`과 `provides`에서 패키지 버전, 의존성, 입력 스키마, 출력 형식과 허용된 읽기·쓰기·발행·오류를 공개한다. `registry`로 선택한 버전을 고정하고 전개한 조각 전체의 접근을 검사한다. 실행 구현과 원본 경로 매핑 함수는 등록한 호스트에 남는다.

| 합성 대상 | 입력과 결과 | 순서와 실패, 재합성 |
| --- | --- | --- |
| `compose`, `composeResult` | 조각 또는 조각 목록 → 순서가 있는 목록 | 한 단계씩 펼친다. 실패한 결과는 원인을 전달하며 성공한 목록은 다시 조합할 수 있다. |
| `pipe`, `map`, `flatMap` | 값 또는 `Result` → 다음 함수의 값 또는 `Result` | 왼쪽부터 적용한다. 결과용 연산은 앞의 실패를 그대로 전파한다. 선언 생성 시점의 함수는 IR에 넣지 않는다. |
| `signal`, `atTick`, `remap`, `bind` | 값의 참조 → 변환한 신호 → 연결 | 순서대로 시계와 단위를 검증한다. 변환한 신호를 다음 변환에 전달할 수 있다. |
| `when`, `guard`, `matching`, `every` | 사건·판정·쿼리·시간 → 규칙과 효과 | 조건을 만족한 행과 시각에만 실행한다. 일치한 행은 계획의 순서를 따른다. |
| `sequence`, `parallel`, `atomic` | 여러 효과 → 효과 | 단계 순서, 논리적 합류, 묶음 확정의 차이는 아래 SK-03을 따른다. |
| `after`, `wait`, `recover`, `onError` | 시간·효과·오류 선택자 → 대기 또는 복구를 포함한 효과 | 대기 뒤 남은 순서를 재개한다. 일치하지 않는 오류는 상위에 전달한다. 발행 재시도는 별도 수신자 계약에 속한다. |
| `derive`, `override`, `detach`, `despawn` | 식 → 파생 컴포넌트, 이름 있는 대상 → 교체 또는 구조 편집 | 기존 선언에 조각을 추가할 수 있다. 교체는 같은 ID의 한 자리만 유지한다. 제거는 편집 묶음에서 참조·수명·관계 제약을 다시 검사한다. |

[전개 이력 검사](../../tests/composition-history.test.ts)의 `expandGameWithHistory(features, document)`는 게임 IR과 직렬화 가능한 이력을 분리한다. 엔티티와 시스템에 대해 `history.steps`의 `change.previous`가 같은 위치의 직전 전개를 가리킨다. `sourceOf(path)`는 마지막 선언을, `sourceOf(path, step)`는 교체 전 원본을 찾는다. 세부 매핑이 실패하면 호출 옵션 위치와 `source.invalidProjection`을 함께 반환한다. 한 기능의 내부에서 이미 합친 조각과 중간 계산은 이 이력의 대상에서 제외된다.

[소비자 검사](../../tests/semantic-kernel-extension.mjs)는 임시 프로젝트에 코어 배포본과 풍속계 패키지를 설치한다. 내장 곱셈 → 외부 보정 → 내장 곱셈을 별도 문서로 저장하고 JSON·YAML에서 다시 읽는다. 입력 0.25와 계수 1·2·2에서 0.25초의 가속도는 각각 6.5·11·11이다. 미등록 연산, 연산·패키지 버전, 쓰기 권한 누락의 오류 코드와 경로도 검사한다.

```sh
node --import tsx --test tests/composition-{algebra,plugins,history,signals}.test.ts
npm run test:consumer
```

## SK-03 확정과 외부 전달

[실행기](../../packages/engine/src/composition/simulation.ts)의 스테이지마다 입력 검증, 후보 계산, 충돌·파생값 검증, 확정을 거친다. 순차 단계가 이미 확정한 쓰기와 출력은 다음 단계의 실패 후에도 남는다. `atomic`은 지원하는 동기 단계 묶음을 한꺼번에 되돌린다. 대기, 보정 수명 등 취소할 수 없는 연산은 이 범위에서 컴파일 오류다. 논리적 병행 분기는 단계의 입력 상태에서 읽고 충돌·합류·실패 규칙을 적용한다. [확정 검사](../../tests/composition-commit.test.ts)와 [병행 검사](../../tests/composition-parallel.test.ts)에서 검증한다.

[발행 포트](../../packages/engine/src/composition/publication.ts)는 호스트가 `plan.create({publishers})`에 연결한다. 각 수신자는 고유한 `stream`을 지정한다. 확정된 보정의 수명 사건과 출력은 전달 묶음 번호 `batch`, 순번 `index`, 논리 틱, 구조 리비전과 함께 발행한다. 한 묶음에 앞서 확정된 순차 단계가 여럿 포함될 수 있다. `stream.batch.index`는 해당 포트 수명 동안 고유하다. 재전달해도 키와 내용은 같다. 수신자는 동기적으로 `ok(null)` 또는 오류를 돌려준다.

- `once`와 기존 콜백은 실패해도 자동으로 다시 호출하지 않는다. `delivery.failed`의 `committed: true`, 실패 수, 다시 전달할 수 있는 수와 첫 원인을 확인한다.
- `idempotent` 수신자는 키를 기준으로 중복을 억제해야 한다. 응답이 유실된 경우에도 `pending()`에서 실패한 항목을 찾아 `retry(key)`로 재전달한다. 이미 성공한 수신자와 게임 입력을 다시 실행하지 않는다. 메모리 보관 한도를 초과하면 이전 항목을 밀어내지 않고 새 실패에 `full: true`를 표시한다. `discard(key)`는 보관만 해제한다.
- 포트는 게임 상태와 분리된 호스트 소유다. 복원 후에도 같은 포트를 넘기면 묶음 번호가 이어진다. 다른 포트 인스턴스에는 새 스트림 ID를 사용한다. 프로세스 재시작 뒤에도 재전달이 필요한 경우 외부 저장소가 필요하다. [네트워크 룸](../../packages/engine/src/network/room-state.ts)의 영속 대기열과 중복 수신 처리는 기존 계약을 사용한다. 기록 재생기는 별도 기록 수신자에만 전달한다.

[저장·복제·재생 결합 검사](../../tests/composition-publication.test.ts)에서는 원자적 취소 직후 패킷과 저장 상태가 바뀌지 않는다. 다음 입력 후 0·0.5·1초의 재생 결과를 매번 복원한 상태와 대조한다. 공개한 `Kiln.level`만 전송하고 내부 보정 `Kiln.heat`는 전송하지 않는다. 복원·재생을 거쳐도 실시간 수신자는 적용, 출력, 만료를 각각 한 번만 받는다.

```sh
node --import tsx --test tests/composition-{commit,parallel,publication,buffer}.test.ts
```

## SK-04 실행 계획 설명

`GamePlan.explain({topic, unit, offset, limit})`는 이미 연결한 계획에서 [버전 1 보고서](../../packages/engine/src/composition/explanation.ts)를 만든다. 기본값은 `plan`, 0부터 50개이며 한 번에 최대 200개다. 규칙, 파생값, 저장 열, 시계에 같은 식별자를 쓴다. 리소스별 읽기·쓰기 개수와 각각 최대 8개 예시를 표시한다. 읽기·쓰기 겹침은 함께 실행될 경우의 충돌 가능성이다. 실제 실행이나 동시 발생을 추정하지 않는다. 반응형 규칙은 위상 순서에도 있지만 한 번만 센다. 제어 흐름과 후보 쓰기·합류·대기·발행 위치는 원래 명령 경로를 가리킨다. `failurePaths`는 각 규칙에서 간접 실패와 복구 경로를 추가로 확인할 때 사용한다.

엔진 외부 연산이 있으면 보수적으로 전체 프로그램을 `host-dependent`, `unknownAccess: true`로 표시한다. 분석은 이미 바인딩된 연산을 다시 실행하지 않는다. [SDK 검사](../../tests/composition-explanation.test.ts)와 [CLI 검사](../../packages/cli/tests/plan-explanations.test.ts)가 페이지, 같은 식별자와 리소스, 원문 위치, 관측 전용 계약을 검사한다.

```sh
node --import tsx --test tests/composition-explanation.test.ts packages/cli/tests/{plan-explanations,failures}.test.ts
for topic in plan dependencies effects optimization; do
  node --import tsx packages/cli/src/main.ts explain "$topic" works/expedition.compose.yaml --unit Scout.speed --locations --json
done
```

### 증분 컴파일과 최적화

`createGameCompiler()`가 성공한 직전 버전 하나를 보관한다. `compile(source, options)`는 새 `plan`과 `report`를 반환한다. `tryCompile`의 오류는 직전 캐시를 바꾸지 않는다. `clear()`로 참조를 해제할 수 있다. [증분 검사](../../tests/composition-incremental.test.ts)에서 독립 규칙 편집, 참조·경로 변경, 시스템 대상, 패키지와 공유 계약 변경을 확인한다.

- 저장 열과 쿼리, 의존성 그래프를 다시 검증한다. 같은 규칙 ID에서 바인딩 경로·규칙 원문·나머지 선언 구조·연산 레지스트리·컴파일 옵션이 같고 작업 예산을 넘지 않으면 정적 사건·타이머의 연결한 명령과 연산 정보를 재사용한다.
- 구조 변경은 열 배치가 달라질 수 있어 전체를 무효화한다. 반응형 규칙, 외부 연산, 원자적 저장 집합과 효과 정책을 참조한 규칙도 다시 연결한다. 보고서의 `reused`, `compiled[].reason`, `removed`와 건수로 구분한다.
- 실행 중에는 실제로 바뀐 값에서 위상 순서로 종속 노드를 갱신한다. 편집 때 사용하는 규칙 캐시와 별도다. [최적화 검사](../../tests/composition-optimization.test.ts)는 네 스위치의 16개 조합에서 전체·증분 계획의 체크포인트, 난수, 복구와 첫 오류 경로를 비교한다.

[첫 비용 측정](../measurements/semantic-kernel/compiler.json)의 단위는 ms 중앙값이다. [실험 코드](../../tests/semantic-kernel-compiler.mjs)는 매번 한 규칙을 바꾸고 입력을 실행해 첫 행과 끝 행을 확인한다. 전체 빌드와 증분 빌드는 예열 2회 후 각각 5회 측정했다.

| 엔티티 | 전체 | 증분 | 재사용 | 다시 연결 |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 4.913 | 4.502 | 99 | 1 |
| 1,000 | 39.120 | 31.666 | 999 | 1 |
| 10,000 | 354.172 | 308.012 | 9,999 | 1 |
| 100,000 | 4,118.426 | 3,660.716 | 99,999 | 1 |

1,024개 엔티티에 입력 128번을 보낸 13회 중앙값은 모든 최적화를 껐을 때 79.439ms, 상수 접기 62.725ms, 상수 접기와 불필요한 판정 제거 54.314ms였다. 상수 접기에 같은 순수 피연산자 재사용을 더하면 62.740ms, 곱셈과 덧셈의 중간 검사를 유지하면서 합치면 64.424ms, 네 가지를 모두 켜면 56.601ms였다. 이 표본에서 추가 이득이 분명한 앞의 두 최적화만 기본으로 켠다. `reuseOperands`와 `fuseArithmetic`은 명시적으로 선택할 수 있다. 실행되지 않을 항의 스키마와 참조도 검사하고 외부 연산, 난수와 조건부 오류의 순서를 유지한다.

```sh
npm run build:core
node --import tsx --test tests/composition-{incremental,optimization,explanation}.test.ts
node tests/semantic-kernel-compiler.mjs
```

## SK-05 독립 실행의 분할과 구조 변경

[스케줄러](../../packages/engine/src/trials/schedule.ts)는 여러 녹음을 독립 실행으로 나누거나, 독립성을 증명한 단일 녹음의 엔티티를 구간별로 나눈다. `compileTrials(source)`의 `select`가 선택 근거를, `schedule`이 같은 결정과 실행 결과를 제공한다. 실행마다 별도의 상태·난수·예약·기록 공간을 둔다. 각 워커는 읽기 전용 선언과 배정된 입력만 받는다. `jobs[].runs`가 쓸 수 있는 결과 위치다. [합류 검사](../../packages/engine/src/trials/dispatch.ts)는 응답의 ID, 길이, 시간, 입력 커서, 출력, 실패와 전체 크기를 확인하고 선언 순서로 한 번에 공개한다. 한 시뮬레이션 안에서 상태를 공유하는 단계와 논리적 `parallel`은 기존 확정 순서를 유지한다.

- `serial`은 같은 계획을 로컬에서 실행한다. `parallel`도 분할할 수 없는 단일 실행, 워커 부재, 등록한 외부 연산 등 안전성을 입증할 수 없는 경로에서는 순차로 돌아간다. 워커 장애가 이미 발생했다면 실패를 보고한다. 암묵적으로 같은 입력을 재실행하지 않는다.
- `auto`는 연결된 사건별 시행 규칙 수를 방송·특정 엔티티 입력별로 합산한다. 반응형 연쇄와 타이머의 이득은 추정에서 제외한다. 기준값은 `20,000 + 예상 표본 수 × (2 + 신호 수) × 4`다. 워커에 같은 계획이 준비되지 않은 경우 `3,000,000 + 256 × 엔티티 수`를 더한다. 기준값 이상이면 독립 시행들을 워커에 나눈다. 이는 아래 장비의 관측에 근거한 보수적 추정이며 일반적인 최적값은 아니다.
- [Node 워커 풀](../../packages/engine/src/trials/node.ts)은 요청이 있을 때 스레드를 만들고 각 슬롯에 최근 계획 하나만 보관한다. 같은 호스트에서 검증하고 동결한 동일 분할만 재사용한다. 중첩 작업은 거부한다. 작업을 취소하면 처리 중인 워커를 종료하고 종료를 확인한다. 사용 후 `await pool.close()`로 남은 워커도 정리한다.
- `plan.edit(sim, project, options)`는 모든 워커의 응답을 확인한 뒤 순수 호스트 함수가 실행별 구조 변경 명령을 생성한다. 시작 리비전을 첫 명령으로 넣어 선언 순서대로 `sim.edit`를 한 번 호출한다. 실패·취소·불완전한 기록·과거 리비전은 확정하지 않는다. 리비전은 구조의 세대다. 일반적인 수치 상태가 달라지지 않았다는 보장은 없으므로 편집 직전의 게임 조건은 게임 규칙으로 검사한다. 콜백의 외부 부작용을 엔진이 되돌릴 수 없으므로 콜백은 명령 데이터만 반환한다.

[초기 보정](../measurements/semantic-kernel/scheduler-calibration.json)에서 1,000행에 입력 512회씩 네 시행을 준비된 두 워커에서 처리하면 112.221ms가 걸렸다. 처음부터 준비하면 284.678ms로 순차 224.562ms보다 길었다. 초기 워커 준비 비용에 해당하는 기준값을 100만에서 300만으로 조정하고 입력 1,536회를 별도로 추가했다.

[재측정](../measurements/semantic-kernel/scheduler.json)에서 네 시행의 상태 표본과 커서, 사건, 효과와 오류를 순차 결과와 대조했다. 시간은 ms다. 처음 열은 새 풀에서 한 번 측정했다. 준비 후 시간은 각 5회 중앙값이며 실행 순서를 번갈아 바꿨다. 효율은 순차 시간 ÷ (강제 병렬 시간 × 2)이다. 1을 넘는 관측도 그대로 표시한다. GC, 런타임의 코드 최적화와 캐시 상태가 다를 수 있다.

| 엔티티 | 시행당 입력 | 첫 자동 선택과 시간 | 첫 강제 병렬 | 순차 | 준비 후 자동 선택과 시간 | 준비 후 강제 병렬 | 효율 |
| ---: | ---: | --- | ---: | ---: | --- | ---: | ---: |
| 100 | 8 | 순차 5.46 | 126.17 | 4.27 | 순차 4.00 | 1.36 | 1.57 |
| 1,000 | 512 | 순차 224.51 | 305.72 | 222.30 | 병렬 117.23 | 114.74 | 0.97 |
| 10,000 | 16 | 순차 182.66 | 657.12 | 176.64 | 병렬 140.13 | 144.68 | 0.61 |
| 100,000 | 4 | 순차 2,240.91 | 6,183.08 | 1,983.79 | 병렬 889.29 | 913.35 | 1.09 |
| 1,000 | 1,536 | 병렬 534.89 | 513.57 | 622.32 | 병렬 338.53 | 335.90 | 0.93 |

100행에서는 준비된 워커가 더 빠른데도 자동 선택은 순차를 택했다. 한 번의 측정에 맞춰 작은 작업 분할을 강제하지 않는다. [실제 스레드 검사](../../tests/trials-pool.mjs)와 [역순·실패 검사](../../tests/composition-trial-schedule.test.ts)는 스레드 2개·4개, 재사용, 완료 순서, 강제 종료, 타임아웃, 취소, 충돌과 예약 유출을 다룬다.

### 녹음 하나를 여러 워커로 실행하기

[행 분할 검사](../../packages/engine/src/trials/rows.ts)는 같은 아키타입의 엔티티가 수치 입력에 반응하고 자기 행에만 쓰며 파생값도 로컬로 계산하는 경우를 다룬다. 중간 계산이 유한한지 보수적으로 확인한다. 대상 지정, 교차 참조, 구조 변경, 시간 규칙, 출력이나 외부 호출이 필요하면 순차로 실행한다. 각 작업은 `jobs[].rows`의 시작 행부터 끝 행 직전까지만 보유한다. [합류 테스트](../../tests/composition-trial-rows.test.ts)는 시각과 입력 커서가 다른 결과를 거절하고 응답 순서와 무관하게 원래 신호 순서를 보존하는지 검사한다.

`node tests/semantic-kernel-scheduler.mjs --single`로 측정한 [여섯 사례](../measurements/semantic-kernel/scheduler-single.json) 중 엔티티 100,000개와 입력 4개에서 워커를 처음 시작한 병렬 실행은 2,725.09 ms였다. 자동 선택은 첫 실행에서 순차를 택했다. 워커가 준비된 뒤 중앙값은 순차 556.14 ms, 자동 병렬 238.31 ms였다. 반면 엔티티 100개와 입력 8개의 첫 자동 실행은 순차로 2.65 ms가 걸렸고 강제 병렬은 123.59 ms가 걸렸다. 비용에는 분할과 결과 합류도 포함한다.

### 배치 대조

[저장소 비교](../../tests/semantic-kernel-layout.mjs)는 숫자 열 두 개, 25%에만 있는 추가 값, ID와 단일 관계를 사용한다. 삽입과 삭제는 각각 전체의 10%이고 관계 변경도 10%다. 배치별 별도 프로세스에서 예열 8회와 13회 측정을 거치고 논리 ID별 값과 관계를 대조한다. [원자료](../measurements/semantic-kernel/layout.json)에 네 규모를 기록했다. 10만 행의 중앙값은 아래와 같다. 스키마·컴파일·게임 제약 검사와 이름 테이블을 뺀 저장소 모형이므로 엔진 실행 시간과 직접 비교할 수 없다.

| 배치 | 생성 ms | 순회 ms | 삭제 ms | 삽입 ms | 관계 변경 ms | 열에서 복사 ms |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 열 저장 | 1.071 | 0.096 | 0.136 | 0.162 | 0.060 | 2.532 |
| 256행 청크 | 1.870 | 0.100 | 0.252 | 0.308 | 0.124 | 3.152 |
| 두 아키타입 | 1.477 | 0.098 | 0.297 | 0.327 | 0.218 | 2.867 |

[기존 열 저장](../../packages/engine/src/composition/plan.ts)을 유지한다. 아키타입은 쿼리 분류와 설명에 계속 사용한다. 논리적 순서를 보존하며 추가 복사·재배치를 상쇄할 근거가 이 표본에는 부족하다.

```sh
npm run test:trials
node tests/semantic-kernel-scheduler.mjs
node tests/semantic-kernel-layout.mjs
```

## SK-06 실행 원인과 수집 비용

[실행 기록](../../packages/engine/src/composition/telemetry.ts)은 `telemetryReportSchema`와 `causeReportSchema` 버전 1을 사용한다. `compileGame`과 `compileSignals`의 `telemetry` 옵션을 정하면 `sim.telemetry()`로 집계와 기록을, `sim.explainCause(ref(...))`로 해당 시점의 값을 만든 단계를 조회한다. 기록은 사본이며 조회가 원래 연산을 다시 호출하지 않는다. 규칙·필드 ID, 선언 경로, 틱, 단계, 기록 순번을 사용한다.

- `candidate`는 검사 중인 후보, `discarded`는 취소된 변경, `committed`는 확정된 변경이다. 실패·복구와 전달 결과는 `observed`로 남는다. 원인 보고서에서 취소된 변경은 제외한다. 시간 흐름을 건너뛰는 연결은 실제 이어진 대기, 읽기, 직전 확정값에 한한다. 같은 단계에 들어 있는 다른 항목은 문맥이며 모두가 직접 원인이라는 뜻은 아니다.
- 표본을 뽑아 기록하면 누락된 쓰기를 추정하지 않는다. 용량 초과, 표본 추출과 복원·편집·롤백 이후의 기록은 `partial`로 구분한다. `origin`은 기록의 시작점이다. 수집을 끄면 `disabled`, 집계만 요청하면 `summary`를 표시한다. 기존 리플레이의 입력·시드·시계를 고정하면 동일 실행을 다시 관찰할 수 있다.
- [원문 대조](../../tests/composition-kernel-diagnostics.test.ts)는 JSON과 YAML의 실제 오프셋에서 SK-00의 오류 표본을 검증한다. 병행 실패는 분기별 원문을 보존한다. 수신자 실패는 같은 규칙에서 출력 이름이 유일하면 `emit`을, 모호하면 규칙을 가리킨다. 실제 호스트 내부 오류에는 게임 원문 위치가 없을 수 있다.
- [탐험자 검사](../../tests/composition-telemetry.test.ts)의 2.5초 대피는 3초간 보온을 적용한다. 5.5초에 보온이 만료되어 `heat=40`, `insulation=0`, `warmth=40`을 읽고 `4 × min(1, 40 × 0.02) = 3.2`를 얻었다. [CLI 대조](../../packages/cli/tests/telemetry.test.ts)는 SDK와 같은 결과를 원본 위치와 함께 읽는다. 음악 신호의 `math.remap`은 실제 인수 0.5, 결과 11과 원본 변환 단계를 보존한다.

[비용 측정](../../tests/semantic-kernel-observation.mjs)은 128개 엔티티에 입력 256번, 같은 시드 42와 출력 수신자를 사용한다. 수준별로 프로세스를 분리해 예열 3회 후 13회 측정했다. 저장 상태와 출력 건수·합계의 해시가 모두 같다. 아래는 [중앙값과 누락 기록](../measurements/semantic-kernel/observation.json)이다. 실행과 조회 시간은 ms, 보고서 크기는 UTF-8 바이트다. 메모리는 수집 시작 전과 조회 직전 강제 GC 후의 힙 차이라 작은 값에 오차가 있다.

| 수준 | 실행 | 보고서 조회 | 보관 | 누락 | 보고서 크기 | 힙 차이 B |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 끄기 | 9.776 | 0.008 | 0 | 집계 안 함 | 229 | 728 |
| 요약 | 25.314 | 0.028 | 0 | 360,960 | 260 | 136 |
| 상세 64단계마다 | 27.223 | 7.937 | 5,888 | 355,072 | 1,069,695 | 907,240 |
| 상세 8,192개 보관 | 32.026 | 11.447 | 8,192 | 352,768 | 1,508,344 | 1,287,464 |

```sh
npm run build:core
node tests/semantic-kernel-observation.mjs
node --import tsx --test tests/composition-{telemetry,kernel-diagnostics}.test.ts packages/cli/tests/telemetry.test.ts
node --import tsx packages/cli/src/main.ts explain cause Scout.speed works/expedition.compose.yaml --replay works/expedition.replay.json --at 5.5s --locations --json
```

[표준 스키마](../guides/language/schemas.ko.md#semantic-kernel의-공통-자료형)는 확장·연결, 신호 편집, 컴파일과 실행 분할, 전달과 관측에 쓰는 형식 11개를 포함한다. [SDK 표본](../../tests/semantic-kernel-schemas.mjs)을 직렬화해 등록한 검증기와 별도 JSON Schema 구현으로 대조한다. [월드 조회 검사](../../packages/cli/tests/world-telemetry.test.ts)는 `tryPlayToTick`을 사용해 녹음의 정수 시각을 유지하고 월드 안의 `simulation.game` 원문까지 경로를 연결한다. 외부 수집기는 별도 에디터 상태 없이 같은 JSON을 읽을 수 있다. 오류 경로 및 관측 비교는 아래 제작 검사에서 함께 수행한다.

## SK-07 제작 도구 간 왕복

[브라우저 검사](../../packages/editor/tests/semantic-kernel.mjs)를 개발 서버와 프로덕션 빌드에서 모두 실행했다. [환경](../measurements/semantic-kernel/authoring/environment.json)은 Node 24.18.0과 Chromium 159의 헤드리스 세션 두 개이며 소프트웨어 그래픽을 요청했다. 다음 자료는 프로덕션 실행에서 저장했다.

| 인수 작업 | 판정과 증거 |
| --- | --- |
| 신호 입력 변경 | [저장한 선언](../measurements/semantic-kernel/authoring/edited.signals.yaml)과 [CLI 편집 결과](../measurements/semantic-kernel/authoring/from-cli.signals.json)를 다시 읽었다. `Body.gravity`가 선택한 입력에 따라 15.5와 11을 반환한다. 다른 연결과 변환 단계는 유지됐다. |
| 단위 진단 후 수정 | [변환을 생략한 파일](../measurements/semantic-kernel/authoring/invalid.signals.yaml)의 `unit.mismatch` 코드, 의미 경로와 원문 `m/s2`의 시작·끝을 대조했다. [진단 및 수정](../measurements/semantic-kernel/authoring/repair.json)은 GUI 없이 기계 판독한 경로에 `remap`을 추가해 11을 복구한 기록이다. 진단을 사용하는 클라이언트 동작을 자동화했다. |
| 규칙 생성과 재생 | [CLI 규칙](../measurements/semantic-kernel/authoring/from-cli.world.json)의 `Pilot#wound` 계수를 에디터에서 −20에서 −15로 수정하고 [월드](../measurements/semantic-kernel/authoring/flight.world.json)와 [녹음](../measurements/semantic-kernel/authoring/recording.json)을 다시 열었다. [일곱 확인 시점](../measurements/semantic-kernel/authoring/roundtrip.json)의 체력은 100, 100, 85, 85, 70, 55, 55다. [계획](../measurements/semantic-kernel/authoring/plan.json), [원인](../measurements/semantic-kernel/authoring/cause.json), [기록](../measurements/semantic-kernel/authoring/telemetry.json)을 SDK 및 CLI와 대조했다. |
| 파생 캔버스 | [모델 검사](../../packages/editor/tests/semantic-kernel.test.ts)는 `analysisCanvas`의 지표 패널을 외부 `vitals`로 교체한다. 내보낸 키트의 버전·핀·기본 캔버스 의존성을 확인하고 두 프로젝트의 `Pilot.Health`와 `Boat.Hull`에 각각 연결한다. 배치 변경 전후의 게임과 기록, 편집 권한을 확인한다. |

```sh
npm --prefix packages/cli run build
npm --prefix packages/editor test
SOFTWARE_GPU=1 npm --prefix packages/editor run test:semantic-kernel
npm --prefix packages/editor run build
SOFTWARE_GPU=1 PRODUCTION=1 npm --prefix packages/editor run test:semantic-kernel
```

## SK-08 공개 패키지 합성

### 실험 A~C

[실행기](../../tests/semantic-kernel-experiments.mjs)는 [입력과 선언 세 개](../../tests/fixtures/semantic-kernel-worlds)를 코어만 설치한 임시 프로젝트에서 읽는다. Node 파일 읽기 권한은 설치 디렉터리로 제한한다. 각 선언의 원본과 JSON·YAML 왕복본을 처리하고, 시드 17에서 중간 저장과 복원, 관측 근거 및 최종 상태를 [기록](../measurements/semantic-kernel/experiments.json)과 비교한다.

- [음악](../../tests/fixtures/semantic-kernel-worlds/music.json)은 진폭과 주파수를 따로 바꾸며 표본 시각별 중력과 시각 효과를 계산한다.
- [건설](../../tests/fixtures/semantic-kernel-worlds/bridge.json)은 자원 부족, 같은 부지의 요청과 이전 리비전, 철거를 실행해 관계와 별도 경로 탐색 결과를 비교한다.
- [생태계](../../tests/fixtures/semantic-kernel-worlds/orchard.json)는 강수량만 달리해 토양, 성장량과 행동의 변화를 독립 식에 대조한다.

세 사례 모두 SK-00의 변경 전 실행부터 통과했다. 추가한 사례별 로직은 검사와 입력에 있다. 필요한 기능은 기존 신호·필드와 구조 편집, 관측·저장 계약으로 표현했다.

### 실험 D

[엔진·패키지·문서 고정 기록](../measurements/semantic-kernel/freeze.json)을 남긴 뒤 대화 이력을 공유하지 않은 독립 평가자와 구현자에게 각각 별도 폴더와 같은 설치본을 제공했다. 두 역할은 작업 경로와 접근 규칙을 분리한 AI 에이전트다. 파일 시스템은 같은 장비를 사용했다. 평가자가 [요구사항](../../tests/fixtures/semantic-kernel-blind/requirements.ko.md)과 [판정 코드](../../tests/fixtures/semantic-kernel-blind/judge.mjs)를 먼저 확정했다. 구현자에게는 요구사항을 전달하고 [제출물](../../tests/fixtures/semantic-kernel-blind/submit.mjs)과 [자체 검사](../../tests/fixtures/semantic-kernel-blind/proof.test.mjs) 해시를 받은 뒤 제출물만 평가자에게 전달했다. [해시와 인계 시각](../measurements/semantic-kernel/blind.json), [채점 원문](../measurements/semantic-kernel/blind-result.txt)을 보관한다.

표 한 장마다 효력이 개별적으로 만료된다. 정각에는 해당 시각에 만료된 표를 제외하고 새 표가 도착하기 전에 발행을 심사한다. 평가자는 시드 17에서 잔여 득표 차, 발행 건수, 인쇄 부수와 모든 출력의 순서를 시간 구간 합으로 독립 계산했다. 직접 실행, JSON 왕복 후 입력 재생, 마지막 시각으로 한 번에 이동한 결과가 **7개 시나리오, 538개 관측에서 일치**했다. 구현자 자체 검사 26건도 통과했다. 공개 `everlight-engine/composition`의 수치 보정, 주기와 조건, 로컬 계산과 출력으로 선언했다. 이 과제에서 공통 기본 연산이나 엔진을 추가할 이유는 없었다. 요구 범위 밖의 입력과 무제한 활성 보정은 시험하지 않았다.

```sh
npm run test:consumer
node --test tests/fixtures/semantic-kernel-blind/proof.test.mjs
node tests/fixtures/semantic-kernel-blind/judge.mjs
```

`test:consumer`는 고정된 자료 네 개의 해시도 대조한다. 최초 평가 후 이 공개 검사를 반복하면 기존 계약의 회귀를 확인할 수 있다. 새로운 블라인드 평가에는 새 과제와 별도의 사전 고정이 필요하다.

## 최종 회귀 판정

### 비교 방법과 리비전

블라인드 채점 전후에 공개 패키지의 파일 1,322개와 문서 90개, 개발 트리의 엔진·빌드 입력 272개 해시가 일치했다. [고정 명세](../measurements/semantic-kernel/freeze.json)의 `engine`은 `src/engine` 아래의 파일, `scripts/core-package.mjs`, `package.json`, `package-lock.json`, `tsconfig.core.json`을 포함한다. `contents`는 설치된 패키지 전체, `publicDocs`는 그 안의 `docs`와 `README.md`다. 각 목록은 상대 경로 순으로 정렬한 `sha256sum` 형식의 행을 LF로 연결해 SHA-256을 계산했다.

채점 후 성능 측정에서 방송 처리 중 반복자 할당과 수신자 없는 호출에서의 함수 할당을 확인했다. [시뮬레이션](../../packages/engine/src/composition/simulation.ts)은 핸들러를 인덱스로 순회하고 수신자 처리가 필요할 때만 전달 함수를 만든다. 단일 출력도 단계 확정 후에 전달한다. [구조 변경](../../packages/engine/src/composition/structure.ts)은 맵 구성 중 임시 배열을 줄이고 초기화·생성이 없으면 키를 분해하지 않는다. [최종 설치본 명세](../measurements/semantic-kernel/candidate.json)는 변경된 소스 두 개와 빌드 결과 다섯 개를 열거한다. 공개 문서 해시는 같았다. 별도 사본에서 [고정본 복원용 차이](../measurements/semantic-kernel/to-frozen.patch)를 적용해 두 파일이 앞서 채점한 패키지의 소스와 바이트 단위로 일치함을 확인했다. 이 변경은 실험 D에서 요청한 동작에 의존하지 않는다.

앞에서 정한 비교기, 시드와 표본 수, 장비를 유지했다. 두 경로에서 각각 전체 규모를 세 번 실행했다. 각 자료의 `meta`는 공통 실행 환경이고 `runs`의 각 배열은 한 번의 실행에서 얻은 `data`다. `comparison`은 60개 지표에 대한 개별 판정이다. 프로세스 시간과 메모리 수치는 호스트 부하의 영향을 받는다. 최초 분할 측정 중에는 패키지 소비자 검사도 실행 중이었다. 재측정 중에는 다른 장시간 검사를 순차로 분리했다. 배경 프로세스와 온도는 통제하지 않았다.

| 경로 | 기준 자료 | 채점 직후 | 할당 수정 후 |
| --- | --- | ---: | ---: |
| 2,000개 단위의 지역 분할 | [변경 전](../measurements/semantic-kernel/baseline.json) | [47/60](../measurements/semantic-kernel/initial-regions.json) | [56/60](../measurements/semantic-kernel/final-regions.json) |
| 단일 게임 | [개수 제한 제거 직후](../measurements/semantic-kernel/single-game.json) | [56/60](../measurements/semantic-kernel/initial-single.json) | [59/60](../measurements/semantic-kernel/final-single.json) |

분할 경로에서 10,000개 방송 입력의 틱당 표본 할당량 중앙값은 180,018바이트에서 4,290바이트로 줄었다. 100,000개 대상 지정 입력은 4,806바이트에서 113바이트로 줄었다. 표본 할당량이 0인 실행은 표본이 잡히지 않은 경우를 포함한다. 실제로 할당이 전혀 없었다고 해석할 수 없다.

### 허용 범위를 넘은 항목

| 경로 | 엔티티 수 | 지표 | 기준 | 허용 상한 | 재측정 |
| --- | ---: | --- | ---: | ---: | ---: |
| 지역 분할 | 1,000 | `broadcast.medianMs` | 0.126385 | 0.1390235 | 0.144802 |
| 지역 분할 | 100,000 | `broadcast.medianMs` | 101.78059 | 111.95865 | 119.6618 |
| 지역 분할 | 100,000 | `broadcast.p95Ms` | 127.18356 | 152.62027 | 166.06971 |
| 지역 분할 | 100,000 | `connect.medianMs` | 2508.7876 | 2759.6664 | 2871.0395 |
| 단일 게임 | 100 | `publish.p95Ms` | 0.017052 | 0.0204624 | 0.023958 |

시간 단위는 ms다. 성능 허용 범위를 넘은 항목이 남아 SK-05와 최종 인수는 보류한다. 이 표의 지표 수는 기능 시험 수와 별개다.

### 기능과 대형 선언의 최종 대조

2026-12-21, Node.js 24.18.0에서 위 [최종 설치본](../measurements/semantic-kernel/candidate.json)의 소스와 빌드를 사용했다. 코어 패키지는 렌더러 프로젝트의 캐시와 의존성이 포함되지 않게 독립 실행용 예제 네 개를 명시한다. 패키지 문서의 실행 예시는 내용으로 찾도록 수정해 다른 장의 예제가 추가되어도 같은 코드가 실행되는지 확인했다.

| 검사 | 결과 |
| --- | --- |
| 루트와 CLI·에디터 `npm run check` | 세 프로젝트 모두 통과 |
| `npm test` | 1,470건 통과 |
| `npm run test:consumer` | 별도 설치본에서 A~D, 외부 기능 등록, 공개 예제와 선언 안내서 검사 통과 |
| `npm run test:schemas` | 64개 스키마 컴파일, 정상 76건 수락, 잘못된 자료 140건 거부 |
| `npm --prefix packages/editor test` 및 프로덕션 브라우저 검사 | 111건과 제작 왕복 시나리오 통과. 마지막 일시 정지 시점은 실행마다 달라질 수 있어 녹음과 동일 틱에서 대조했다. |
| CLI | 개발 중 전체 939건 통과. 마지막 변경 뒤에는 실행 원인·월드·신호·계획·스키마 관련 16건을 다시 실행했다. 빌드한 CLI에서 안내서 예시의 15.5와 55도 확인했다. |
| `node --max-old-space-size=8192 tests/semantic-kernel-scale.mjs` | 250,001개 빈 행 합성, 단일 선언의 100,000개 엔티티를 파일·표준 입력에서 검증하고 300,000개 슬롯 복원 |
| Node와 브라우저 워커 | [Node 분할](../../tests/trials-node.mjs), [상주 워커](../../tests/trials-pool.mjs), [브라우저 작업자](../../tests/trials-browser.mjs) 통과. 2개·3개 상주 워커로 단일 녹음의 분할 결과를 순차 실행과 대조했다. |

```sh
npm run check
npm test
npm run test:schemas
npm --prefix packages/cli run check
npm --prefix packages/editor run check
node --import tsx --test packages/cli/tests/{telemetry,world-telemetry,signal-edit,signals,plan-explanations,schema-sets}.test.ts
npm run test:trials
npm run test:trials:browser
```

브라우저 워커 검사는 `CHROMIUM_PATH`에 로컬 Chrome 실행 파일을 지정했다. 제작 왕복, 설치본과 대형 선언의 재현 명령은 각각 SK-07, SK-08, [단일 게임 첫 측정](#단일-게임-첫-측정)에 있다.
