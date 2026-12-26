# Collections v3 단계별 구현 계획

**구현 계획 · 2026-12-26** · [기술 계약](proposal.ko.md) · [실행 가능한 기준식](verification.ko.md) · [v2 기록](../v2/progress.ko.md)

## 배포 단위

첫 배포의 사용자는 기존 함대 질의에서 표시할 열을 고르고 생존 여부를 판정한다. AI와 HUD가 따로 작성한 건수·합계·최댓값이 같은 입력을 읽으면 한 묶음으로 갱신한다. 다음 배포에서 목록 변환과 키 기반 조회를 확장한다. 단계 번호는 이 문서 안에서만 쓴다. M0부터 M8.4까지의 [구현 기록](progress.ko.md)과 [M6 측정](measurements.ko.md), [최초 실행 실험](m8-results.ko.md)을 함께 읽는다.

| 단계 | 선행 | 산출물 | 완료 증거 |
| --- | --- | --- | --- |
| M0 | v2 | 의미·오류·실행 비용의 대조군 | 두 프로젝션의 문서 일치와 세 지표 실행 차이 재현 |
| M1 | M0 | `project`, `every`와 기존 `some`의 타입·범위 규칙 | 공개 함수와 펼친 식의 동등성 |
| M2 | M0·M1 | 독립 지표 자동 통합 | 두 작성법 모두 최초 20,000건, 변경 한 행 재투영 |
| M3 | M1 | `partition`, `chunk`, `zip` | 입력 평가 횟수·순서·길이·재합성 검사 |
| M4 | M1 | `union`, `intersection`, `difference` | 중복과 키 동등성에 대한 수동 대조 |
| M5 | M0·M1 | `keyBy`와 동적 키 구성 방식 결정 | 조회·충돌·저장 호환성·실패 경로 검사 |
| M6 | M2–M5 중 채택한 연산 | 반복 순회와 중간값 최적화 | 규칙별 전환 비교, 오류·알림 불변성 |
| M7 | 배포 대상 단계 | 적용 범위, 사용 예와 실측 보고서 | 두 도메인, 두 월드, 설치한 패키지에서 검증 |
| M8.0–M8.4 | M7 | [최초 실행 비용 최적화](initial-open.ko.md) | [기준 측정](initial-open-baseline.ko.md) · [단계별 구현과 성능 판정](m8-results.ko.md) |

M0–M2가 첫 배포 단위다. M3·M4는 각각 준비되면 적용한다. M5의 저장 형식이 미정이면 해당 기능만 보류한다. M6의 후보는 측정 기준을 통과한 것만 켠다. M7의 공통 검사는 각 배포 전에 반복한다. 각 단계의 계약 테스트, 구현, 기록을 함께 검토할 수 있게 커밋한다.

## M0. 의미와 실패를 먼저 고정한다

**시작 위치** · [기준 테스트](../../../../tests/operation-baseline.test.ts), [집계 통합](../../../../tests/operation-combine.test.ts), [투영](../../../../tests/operation-projection.test.ts), [분포 생성기](../../../../tests/support/operation-benchmark.ts)

1. [재현 실험](verification.ko.md)을 자동 테스트로 옮긴다. 정상 결과와 특정 버전의 실행 방식 기대값을 분리한다. 원래 구현에서 `full`이었던 사실이 새 최적화를 막지 않게 한다.
2. 대조군을 세 종류로 둔다. 작은 배열의 수동 반복문, 기존 공개 식을 푼 전체 스냅숏, 변경 표를 연 세션이다. 전체 계산에는 같은 버전의 배열을 제공한다. `fuse/fold/share`를 모두 꺼도 v2의 집계·열 선택 규칙은 독립적이므로 내부 진단 전환을 함께 기록한다.
3. 최적화 전후의 값, 결과 순서, 오류 코드·원본 경로·행 위치, 포트 호출 순서, 변경 버전과 알림 이력을 수집한다. 데이터를 읽는 추적 포트는 순수 연산의 평가 횟수 측정에 쓰지 않는다.
4. 저장한 v1 문서와 현재 정규 문서의 JSON·YAML 왕복, 빌더 변수명만 바꾼 경우, 같은 이름이 다른 범위에 묶인 경우를 고정한다.

**통과** · 예제의 세 지표가 변경 전 `(20000, 80008, 12)`, 변경 후 `(19999, 79996, 4)`다. v2 독립식과 명시적 집계의 카운터를 각각 재현한다. 수동 결과가 다르면 이후 시간은 비교에서 제외한다.

## M1. 프로젝션과 조건식을 공개 합성으로 제공한다

**시작 위치** · [collection.ts](../../../../packages/engine/src/operation/collection.ts), [authoring.ts](../../../../packages/engine/src/operation/authoring.ts), [fields](../../../../packages/engine/src/operation/authoring.ts#L54), [logic.ts](../../../../packages/engine/src/operation/logic.ts), [rows.project](../../../../packages/engine/src/composition/aggregation.ts#L32)

- `project`에서 `fields`와 같은 열 타입을 받아 `map`으로 펼친다. `index.ts`는 이미 `collection`을 내보낸다. 순환 import를 피하려면 레코드 생성부만 하위 모듈로 옮겨 두 경로에서 쓰고 공개 export를 유지한다.
- `every`는 한 번 해석한 선택자 본문에 부정을 적용해 `some`과 조합한다. 기존 `some`이 받는 연산·빌더·람다 세 형태와 중첩 바인딩을 검사한다. `none`은 `not(some(...))` 예제로 먼저 제공한다.
- 상위 `not` 아래에서는 v2의 루트 전용 조기 종료가 적용되지 않을 수 있다. 이 단계는 의미를 확인하고 추가 순회 최적화는 M6에서 별도 검증한다.

**통과** · `rows.project`, `map + fields`, 새 `project`가 동일한 입력으로 같은 문서와 값을 만든다. 이름 변경·계산 열·상수 0과 1·중첩 레코드·빈 배열을 확인한다. `field<number>`가 숫자 출력으로 유지되고 잘못된 열 참조는 기존 경로로 실패한다. `some([]) = false`, `every([]) = true`다. 첫 행에서 판정이 끝나도 이미 평가해야 하는 앞 단계의 오류와 포트 횟수가 보존된다.

## M2. 동일한 입력의 독립 집계를 통합한다

**시작 위치** · [optimizer.ts](../../../../packages/engine/src/operation/optimizer.ts#L105), [plan.ts](../../../../packages/engine/src/operation/plan.ts), [materialized.ts](../../../../packages/engine/src/composition/materialized.ts), [편집 대조 테스트](../../../../tests/operation-pair-edits.test.ts)

1. 기존 두 필드 검사에서 지표 목록 수집을 분리한다. 각 지표에 원래 경로, 정규 입력, 필터, 행 바인딩, 그룹, 종류, 열과 실패 가능성을 기록한다. 공유 뷰를 따라갈 때 목록 바깥 소비자를 검사한다.
2. M0의 `count + sum + max`부터 전체 계산으로 통합한다. 원본 필드 이름·순서를 보존하고 결과를 새 문서로 저장하지 않는다. 통합된 물리 식 하나로 적격성 판정과 인덱스 생성을 수행한다.
3. `min`과 `avg`는 빈 그룹, 동점 삭제, 정확한 합과 반올림 검사를 통과한 경우에 추가한다. 필터가 다르거나 다른 입력·시계·포트를 읽는 경우, 임의 누적, 계산 열, 부분적으로만 호환되는 레코드는 기존 계획으로 보낸다.
4. 새 일반화 규칙만 끄면 기존 v2 두 지표 최적화가 남게 한다. 기존 3개 스위치의 8가지 조합에 일반화 켜기·끄기를 각각 적용한다.

| 변화 | 통과 조건 |
| --- | --- |
| 최초 열기와 한 척 침몰 | 독립식과 `summarize` 모두 증분 세션이다. 스냅숏은 각각 집계 입력 20,000건, 변경 후 재투영은 각각 1건이다 |
| 무관한 열 편집 | 올바른 변경의 재투영과 결과 알림은 0건이다. 잘못된 열은 스키마 검사에서 거부한다 |
| 삽입·삭제·같은 ID 재삽입·최대 동점 해소 | 매 확정 뒤 수동 계산, 전체 식과 조회 결과가 같다. 마지막 생존자가 사라지면 건수와 합계는 0, 최솟값·최댓값·평균은 `null`이다 |
| 합계 범위 초과 또는 다른 참여자의 거부 | 실패가 원본 경로로 보고되고 표 버전, 양쪽 세션의 값과 알림 이력이 그대로다 |
| 합계 입력을 `hp × 2`로 변경 | 첫 규칙은 보수적으로 제외한다. 안전성 확인 없이 연산의 순서와 오류를 바꾸지 않는다 |

**중단** · 차이가 하나라도 생기면 해당 지표 조합을 제외하고 기존 계획으로 돌아간다. 공개 타입 변경이나 저장 문서 재작성이 필요하면 이 단계에서 적용하지 않는다.

## M3. 분류와 위치 연산을 추가한다

**시작 위치** · [rows.facet과 단계 합성](../../../../packages/engine/src/composition/aggregation.ts#L112), [바인딩과 순회](../../../../packages/engine/src/composition/record-plan.ts), [기존 분기 테스트](../../../../tests/composition-aggregation.test.ts#L44)

- `partition`은 원본 행과 판정 결과를 먼저 묶어 `facet`에 전달한다. 두 분기가 서로 다른 이름으로 같은 행을 받아도 임시 이름이 사용자 열이나 외부 바인딩을 가리지 않아야 한다. `lookup(result, 'passed')`를 다시 `map`과 `groupBy`에 연결한다.
- `zip`은 두 입력을 `letIn`으로 한 번씩 바인딩한 뒤 짧은 길이의 `range`와 두 `lookup`으로 구성한다. `chunk`는 양의 정수 크기를 검증하고 묶음 시작 위치와 내부 구간을 계산한다. 임시 색인 목록의 한도와 비용을 기록한다.
- 출력 타입을 각각 `{ passed: T[], failed: T[] }`, `[A, B][]`, `T[][]`로 검사한다. 참조용 구현의 중간 객체를 새 공개 타입으로 노출하지 않는다.

**통과** · 빈 입력, 모두 통과·실패, 중복 원소, 가운데 행의 포트 오류를 포함한다. 정상 판정 횟수는 입력 길이와 같고 실패하면 해당 행까지만 판정한다. `flatMap(chunk(xs, n), identity)`가 원본과 같다. `zip`은 양쪽 길이가 0·1·3인 9조합과 실제 `null`을 확인한다. 크기 0·음수·소수·안전하지 않은 정수는 거부한다. 앞쪽 삽입이 모든 묶음과 쌍을 이동시키는 경우 전체 계산과 비교한다.

## M4. 스칼라 집합과 중복 보존 차이를 구분한다

**시작 위치** · [스칼라와 distinct](../../../../packages/engine/src/composition/aggregation-plan.ts), [비교](../../../../packages/engine/src/operation/compare.ts), [목록 구성](../../../../packages/engine/src/operation/index.ts)

1. 스칼라 정규화와 양쪽 입력 검증을 공통화한다. 객체는 ID 선택을 안내하고, 암묵적으로 문자열로 바꾸지 않는다. `some`이 일찍 끝나도 뒤쪽의 잘못된 키를 숨기지 않는다.
2. `union`은 이어 붙인 목록의 고유값, `intersection`은 왼쪽 고유값 중 오른쪽에 있는 값, `difference`는 왼쪽 원소 중 오른쪽에 없는 값으로 구성한다. 입력을 한 번씩 읽는 바인딩을 공통 사용한다.
3. 세 연산에 같은 테스트 데이터를 넣고 결과 순서까지 비교한다. 사용 예제에서는 출전 허가 목록과 실제 생존 ID를 교차하고, 창고에서는 보류 품목만 제외한다.

**통과** · [제안서의 예제](proposal.ko.md)와 빈 목록, 모두 동일한 값, 불리언·숫자·문자열·`null`, `0/-0`을 확인한다. `union(A,A) = distinct(A)`, `intersection(A,B)`에 오른쪽에 없는 값은 없다. `difference(A,[]) = A`다. 입력을 뒤집으면 첫 등장 순서도 달라질 수 있으므로 정렬 후 비교만으로 통과시키지 않는다. 한쪽 입력의 포트 읽기 횟수가 다른 쪽 길이에 비례해 증가하지 않아야 한다.

## M5. 동적 키가 필요한 최소 범위를 확정한다

**시작 위치** · [Value와 스키마](../../../../packages/engine/src/composition/record-language.ts), [트리 순회](../../../../packages/engine/src/composition/record-tree.ts), [문서 검증](../../../../packages/engine/src/operation/normal.ts), [데이터 검사](../../../../packages/engine/src/declarations.ts)

1. `fields`, `groupBy`, `valueFor`, `reduce`만으로 입력에 따라 출력 속성명이 달라지는 레코드를 만들 수 있는지 검토한다. 고정 키 조회와 전체 사전 생성을 분리해 결과와 반례를 남긴다.
2. 기존 합성으로 부족할 때만 `fromEntries` 후보를 제5.1절 기준으로 검토한다. 기존 `op` 표현을 쓸 수 있는지 먼저 살피고 미지원 판독기의 동작, 키 검증과 오류 경로를 정한다. 내부 전용 표기를 숨긴 채 `keyBy`만 공개하지 않는다.
3. `keyBy`를 키 선택과 사전 구성으로 펼친다. 입력 순서상 마지막 행이 남는 스냅숏 경로부터 적용한다. 중복 키별 순서를 유지하는 인덱스는 관련 편집 비용이 측정될 때까지 보류한다.

**통과** · 빈 사전, 없는 키 조회, 누락·비문자열·금지 키, 자체 속성, 키 이름 변경, 중복 행의 삭제와 재삽입, 조회 결과를 다음 식에 넣는 경우를 검사한다. 두 월드에 다른 행을 넣고 한쪽만 해제한다. 공개 사전이 내부 인덱스와 가변 객체를 공유하지 않아야 한다. 구버전 문서 로드와 미지원 기능의 명시적 거부를 입증하지 못하면 사전 기능은 배포하지 않는다.

## M6. 이득을 확인한 계산만 줄인다

**시작 위치** · [프로젝션](../../../../packages/engine/src/operation/projection.ts), [조기 종료](../../../../tests/operation-prefix.test.ts), [전략 비교 도구](../../../../tests/operation-strategy-bench.mjs)

| 후보 | 대조군 | 채택의 필수 증거 |
| --- | --- | --- |
| `every`의 부정 아래로 중단 전달 | 펼친 `not/some/not` | 첫 거짓에서 판정 1회, 모두 참이면 전체 판정. 검증·호스트 호출·원래 오류 유지 |
| `partition` 한 번 순회 | 표식 후 `facet` | 양쪽 순서 동일, 판정 1회씩, 중간 레코드 수 감소 |
| 집합 멤버십 인덱스 | 중첩 `some` | 원소별 결과와 실패 위치 일치, 구축 비용·메모리 포함 비교 |
| `zip/chunk` 직접 순회 | `range`와 색인 조회 | 중간 색인 배열 제거, 입력 평가 순서·길이·한도 오류 보존 |
| 필터 이동과 정렬 후 제한 | 원래 단계 순서 | 누락 열·나눗셈 오류·동점·공유 소비자 보존. 각 규칙을 따로 측정 |

`sortBy + limit` 등은 실험 후 보류할 수 있다. 앞 단계의 결과를 다른 소비자도 읽는 경우 전체 입력이 필요한 분기를 먼저 보호한다. 최적화 진단은 내부 전환으로 수집하고 진단 자체가 데이터를 읽지 않게 한다.

### 비교 실험 공통 규칙

- 규모 0·1·16·1,000·20,000·100,000행, 높은·낮은 통과율, 균일·편향 그룹, 고유 키·중복 집중, 편집 없음·한 행·1%·전체의 대표 조합을 정한다. 시드 73과 실패를 드러낸 최소 입력을 저장한다.
- 컴파일·열기·인덱스 구축·전체 갱신·변경 준비·설치·통지·읽기·해제를 나눈다. 한 행의 `commit + read`를 측정한 경우 세부 시간을 중복 합산하지 않는다. 처리한 행의 의미, 메모리 최고치와 보유 인덱스 크기를 구분한다.
- 독립 프로세스에서 한 규칙만 바꾸고 순서를 교차한다. 예열 20회, 표본 60회, 정방향·역방향을 각 2회부터 시작한다. 커밋, CPU, Node, 입력 통계, 중앙값·p95를 남긴다. 두 크기 이상에서 중앙값 범위가 반복해서 분리되고 p95·메모리 비용을 설명할 수 있어야 기본 채택한다. 이는 제안한 검토 기준이다.
- 결과·오류·구독 순서가 다르면 시간과 관계없이 제외한다. 성능 차이가 반복 변동 안에 있으면 기존 실행을 유지한다. 누적 변경에서 역전되는 지점도 기록한다.

## M7. 배포 전 공통 검사

아래 명령으로 공통 검사를 재현한다. Node 24에서 저장소 루트를 기준으로 실행한다. 새 테스트 이름은 `tests/operation-*.test.ts`에 포함한다.

```bash
npm run build:core
npm --prefix examples/saltwake run prepare-engine
node_modules/.bin/tsc --noEmit --project examples/saltwake/tsconfig.json
node --import tsx --test tests/operation*.test.ts \
  tests/composition-{aggregation,change-set,functional}.test.ts \
  examples/saltwake/operation.test.ts
node --import tsx packages/cli/src/main.ts get api --module operation
node --import tsx packages/cli/src/main.ts describe api collection.project,collection.every,collection.partition
node --import tsx packages/cli/src/main.ts describe api collection.chunk,collection.zip,collection.keyBy,collection.fromEntries
node --import tsx packages/cli/src/main.ts describe api collection.union,collection.intersection,collection.difference
node --expose-gc tests/operation-opening-lifetime.mjs
npm run check:public-api
npm run build
npm test
npm run test:consumer
```

- 새 공개 함수에 영문 JSDoc과 실제 예제를 작성한다. [공개 API 목록](../../declaration-api/public-api.json)을 검토하고 기존 진입점과 타입 호환성을 확인한다. 위 `describe`에는 해당 배포에서 채택한 함수만 넣는다.
- Saltwake의 항로별 전력과 별개 창고 입출고 규칙을 같은 기본 연산으로 작성한다. 표본 150회 이상의 고정 시드 편집에서 매 확정 결과를 전체 재계산과 비교한다. 첫 위치의 삽입, 거부, 구독자 예외, 재진입, 해제와 다른 월드의 독립성도 검사한다.
- 패키지 소비자가 공개 함수만 사용해 선언을 만들고 다시 불러오고 수정할 수 있어야 한다. 진단과 측정 상태는 저장 문서에 섞지 않는다. 자동으로 결합된 식의 오류는 처음 작성한 필드와 행을 가리켜야 한다.
- 각 배포의 적용 범위, 제외 사례, 재현 명령, 커밋과 실제 측정값을 별도 구현 기록에 남긴다. 활성화한 최적화는 규칙별로 해제할 수 있도록 하고, 되돌렸을 때 동일한 문서를 재실행한다. 새로운 저장 기능은 구버전 호환 정책을 확정하기 전까지 저장 경로에 넣지 않는다.
