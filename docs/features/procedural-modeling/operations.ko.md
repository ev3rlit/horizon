# 모델 선언과 연산을 어디서 연결할까

[01 Ultra 분석](analysis.ko.md) · [제안서 원문](proposal.ko.md) · [레시피 복원 실험](authoring.ko.md) · [재현 코드](operations.probe.mts)

이 문서는 초기 연결 실험을 기록한다. 공개 API로 단면부터 형상 검사까지 합성하는 예는 [선언형 형상 연산](geometry-operations.ko.md)에서 확인할 수 있다.

**지금도 크기를 바꾸는 모델을 데이터로 저장할 수 있다.** 기존 연산으로 형상 선언과 배치 목록을 계산하고, 모델링이 그 결과를 검증하고 배치한다. 44절의 상자를 만들 때 새로 필요한 부분은 편집 가능한 면을 읽고, 선택한 영역을 실제로 바꾸고, 바뀐 면의 속성과 출처를 잇는 일이다.

## 상자 길이를 10 m에서 18 m로 바꾸기

[실험 1](operations.probe.mts#L28-L50)에서 `box.size[0]`에 아직 평가하지 않은 연산을 직접 넣으면 `compileModelResult`가 `schema.invalid`를 반환했다. [model3d v1](../../../packages/engine/src/modeling/schema.ts)은 세 길이에 양수를 요구한다. 아래처럼 [기존 연산](../../../packages/engine/src/operation/index.ts)으로 모델 선언 전체를 만들면 두 언어의 검증 규칙을 모두 유지할 수 있다.

```ts
const sizes = { length: z.number().positive() }
const { length } = inputs(sizes)
const hull = fields({
  kind: 'model3d', version: 1, unit: 'm', angle: 'rad',
  parts: list(fields({ kind: 'box', size: list(length, 4, 6) })),
})
```

1. `compile(hull, { inputs: sizes })`의 성공 값에서 `plan.document`를 JSON으로 저장했다. 다시 읽을 때 **입력 스키마를 별도로 제공**해 같은 계획을 복원했다. [저장 형식](../../../packages/engine/src/operation/normal.ts)은 `kind`, `version`, `value`, `views`를 담는다. [연산 결과의 TypeScript 타입](../../../packages/engine/src/composition/record-language.ts)은 저장되지 않는다.
2. 복원한 계획에 `execute`로 10과 18을 각각 넣고 성공 값을 `compileModel`로 검증했다. 두 계획의 `ir`은 `model(box([10, 4, 6]))`, `model(box([18, 4, 6]))`와 각각 일치했다. 두 번째 실행 후에도 첫 번째 선언이 유지됐다.
3. **14·23·24절 보강안**. 고정된 부품은 [`defineFeature`와 `compose`](../../../packages/engine/src/composition/dsl.ts#L54-L81)로 조합한다. 편집할 생성식은 전개된 모델과 함께 원래 레시피 참조·버전, 매개변수 스키마 참조와 입력을 보존한다. [`lambda`·`partial`·`invoke`](../../../packages/engine/src/composition/functional.ts)는 계산을 데이터로 합성하는 데 쓸 수 있다. 전개 후에는 레시피 호출의 이름과 편집 위치를 자동으로 복원할 수 없다. 원문 24.3절의 `/parameters/length`가 어느 저장 문서에 속하는지 정해야 한다.

## 같은 선택에서 수량과 배치가 다르게 갱신된다

[실험 2](operations.probe.mts#L52-L108)에서는 상자의 여섯 면을 나타내는 **시험용 행을 직접 입력**했다. 각 행에는 면 ID, 역할, 중심 좌표, 로컬 단위 법선의 Y 성분이 있다. `role == 'armor'`이고 `ny > 0.99`인 면을 골라 중심보다 0.1 m 위에 두께 0.2 m의 장갑판을 놓았다. [`instancesFrom`](../../../packages/engine/src/modeling/compile.ts)은 원형의 `shapes`를 공유했고, 배치 ID는 `top`, 위치는 `[0, 2.1, 0]`이었다.

윗면의 역할만 `window`로 바꾼 뒤 같은 계획을 열어 둔 세션을 비교했다.

| 입력과 연산 | 결과 변화 | 세션에서 관측한 처리 |
| --- | --- | --- |
| 추적표 → filter → count | 1 → 0 | `incremental`, 누적 `scanned` 6 → 7 |
| 같은 추적표 → filter → map | 배치 하나 → 빈 목록 | `full`, `evaluations` 1 → 2 |
| 별도 스냅샷 → 같은 배치 계획 | 배치 하나 유지 | 추적표 변경의 영향을 받지 않음 |

[`compileIndex`](../../../packages/engine/src/composition/materialized.ts#L120-L193)는 지원하는 집계 형태와 행 내부 의존성을 검사한다. 배치 목록은 집계가 없어 전체 평가를 택했다. `scanned`는 모든 기하 연산의 작업량을 세는 지표가 아니다. [`plan.explain()`](../../../packages/engine/src/operation/plan.ts)에서 가능한 전략을, [`session.mode`](../../../packages/engine/src/operation/session.ts)에서 실제 선택을 확인한다. 동일한 수량을 유지하며 선택된 면만 바뀌는 경우에도 배치 결과는 갱신해야 한다.

**8·12·26절 보강안**. 행으로 표현한 속성 조건, 투영, 집계는 `everlight-engine/operation`의 [`collection`](../../../packages/engine/src/operation/collection.ts)으로 처리한다. 원문 12.3절의 `collection.filter(predicate)` 예시는 현행 호출 규약과 다르다. 현재 [`pipe`](../../../packages/engine/src/result.ts#L112-L127)는 값을 먼저 받고 `pipe(sites, source => collection.filter(source, predicate))`처럼 쓴다. [`jitteredGrid`](../../../packages/engine/src/modeling/placement.ts)는 이 연산들과 `math.keyedRandom`으로 평면 배치를 만들며, [숲 분할 시험](../../../tests/operation-domains.test.ts)은 지표를 읽고 구역 분할 전후 배치 ID와 위치를 비교한다. 곡면의 면적 가중 분포, 법선 방향 정렬, 면 인접 관계와 편집 후 ID 대응은 별도 의미를 정의해야 한다. 이번 실험은 실제 상자에서 면을 추출하거나 형상을 돌출하지 않았다.

## 표의 버전이 일치해도 이전 길이가 남을 수 있다

[실험 3](operations.probe.mts#L110-L170)은 `길이 / 행 수`로 입력의 갱신 시점을 드러낸다. 같은 월드 세대의 두 커밋을 직접 구성하고, 행 수는 6으로 고정한 채 길이를 12에서 18로 바꿨다. 두 입력이 같은 커밋을 반영하면 결과는 2에서 3으로 바뀐다.

| 같은 계산을 읽는 방법 | 관찰 결과 |
| --- | --- |
| `bindWorldOperation`에 고정 배열과 현재 길이를 읽는 함수를 연결 | 표 판 확인 함수 유무에 관계없이 2 → 3, 두 번 평가 |
| 배열 대신 추적표를 연결하고 정확한 표 판 0 → 0 제공 | 2 → 2, 한 번 평가 |
| 두 번째 월드 커밋을 읽기 전에 윗면 역할만 바꾸고 정확한 표 판 0 → 1 제공 | 2 → 2, 두 번 평가 |
| 추적표의 판 확인 함수를 생략하거나 잘못된 판을 제공 | 첫 읽기에서 `world.revision` |
| 같은 추적표와 길이 함수를 `plan.open`에 직접 제공 | 최초 `read()` 2, 길이 변경 뒤 `read()` 2, 명시적 `refresh()` 3 |

[`bindWorldOperation`](../../../packages/engine/src/worlds/operation.ts#L42-L65)은 추적표가 있으면 판을 확인한 뒤 기존 값을 읽는다. 표가 없을 때만 새 커밋마다 `refresh()`를 호출한다. [추적표의 전체 재평가](../../../packages/engine/src/operation/session.ts#L225-L239)는 표 변경을 준비하는 시점에 일어난다. 위 순서에서는 아직 첫 커밋의 길이가 보인다. 이 반례의 범위는 **별도로 변하는 입력을 한 세션에 섞은 경우**다. [기존 월드 시험](../../../tests/multi-world-execution.test.ts#L167-L208)은 독립적인 두 경로를 다룬다.

**26·28·29절 보강안**. 최초 구현은 각 평가에 필요한 표와 파라미터를 같은 시점의 스냅샷으로 묶는다. 추적표는 한 표의 변경만으로 갱신해도 되는 경우에 쓴다. [세션](../../../packages/engine/src/operation/session.ts)은 독립된 변경표 둘을 거부한다. [두 표를 묶는 실험](../../../packages/engine/src/operation/linked-tables.ts)은 공개 API에 속하지 않는다. 혼합 갱신을 도입할 때는 위 두 순서에서 모두 3을 얻거나 서로 다른 판을 명시적으로 거부해야 한다.

## 02 Max에서 결정할 경계

| 원문 | 기존 기반 | 설계에서 답할 질문 |
| --- | --- | --- |
| 3·24·25절 | [연산 정규화와 공통 부분 공유](../../../packages/engine/src/operation/normal.ts), [숫자 연산 등록](../../../packages/engine/src/composition/algebra.ts) | 매개변수 계산과 모델 선언 생성은 어디서 끝나는가? 순수 숫자 연산 등록으로 표현할 수 없는 위상 변경의 입력·출력, 실패와 원본 경로를 어떻게 기록하는가? |
| 25·26절 | [모델 계획](../../../packages/engine/src/modeling/compile.ts)의 동일 도형 공유, [게임 규칙 재컴파일 보고서](../../../packages/engine/src/composition/incremental.ts)의 재사용 사유 | 원본 경로와 편집 후에도 유지할 ID를 어떻게 구별하는가? 같은 개수의 다른 면, 커널 버전 변경, 오래된 참조를 넣었을 때 재생성한 결과가 전체 재평가와 일치하는가? |
| 28·29절 | [Execution의 트리거와 호스트 계약](../../../packages/engine/src/execution/types.ts), [실행 세션](../../../packages/engine/src/execution/session.ts) | 일회성 생성은 월드 없이 실행한다. 반복 미리보기와 비동기 생성에는 `change`·`request`와 `prepare/commit/discard`를 쓸 수 있다. 결과를 게시할 때 어느 세대·입력 판을 확인하고 늦은 결과의 버퍼는 누가 해제하는가? |

Execution의 티켓은 준비 요청을 식별한다. 새 편집으로 해당 산출물이 여전히 유효한지, 어떤 CPU·GPU 자원을 보존할지는 모델링 호스트에서 따로 검증할 사항이다. [기존 프로파일러](../../../packages/engine/src/operation/profile.ts)는 새 연산 세션을 여는 시간을 재므로, 41절의 미리보기 지연은 입력 확정부터 화면 반영까지 별도로 측정해야 한다.

## 재현

2026-12-26 · `91235e0b` 기준으로 재실행했다. Node.js 22.16.0으로 저장소 루트에서 실행한다.

```sh
node --import tsx docs/features/procedural-modeling/operations.probe.mts
node --import tsx --test tests/operation.test.ts tests/operation-domains.test.ts tests/execution-clock.test.ts tests/multi-world-execution.test.ts
node_modules/.bin/tsc --ignoreConfig --noEmit --target ES2023 --module ESNext --moduleResolution bundler --skipLibCheck --strict --types node --allowImportingTsExtensions docs/features/procedural-modeling/operations.probe.mts
```

기존 시험 45개와 재현 코드 타입 검사가 통과했다. 실험 3은 기대값과 다른 두 경우를 `STALE`로 출력한다. 이 경고는 관측 결과이며, 스크립트 종료 코드만으로 혼합 갱신의 정확성을 판단할 수 없다. 메시 커널 성능, GPU 처리와 실제 미리보기의 지연은 측정하지 않았다.
