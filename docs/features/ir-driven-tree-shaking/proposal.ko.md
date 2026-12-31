# Everlight IR-driven Tree Shaking

**[05 Ultra 최종 교차 검증](final.ko.md) · 2027-01-01**　[통합 설계](contract.ko.md) · [근거와 재현](design-evidence.ko.md) · [개발 계획](development.ko.md) · [사용 가이드](usage.ko.md) · [03 검증](progress.ko.md) · [04 측정 결과](results.ko.md)

기린이 풀을 뜯다가 뛰어오른다. 입이 풀에 닿기 직전이면 풀은 남고, 닿은 직후라면 그 한입만큼 자란다. 두 순간을 같은 입력으로 다시 재생했을 때 작은 HTML과 전체 엔진의 결과가 같아야 한다. 점프를 한 번도 하지 않은 플레이 기록으로 빌드해도 다음 플레이어는 뛸 수 있어야 한다.

**개발자는 같은 함수를 합성한다. 빌드는 그 선언이 실행될 수 있는 범위를 따라가 필요한 구현을 고르고, 무엇을 왜 남겼는지 설명한다.** 사용자 결정은 [독립 기술로 기획하고 패키지별 Subpath Exports를 함께 다루는 것](../../records/history.ko.md#ir-driven-tree-shaking)이다. [01 분석](analysis.ko.md)과 [02 경계 실험](design-evidence.ko.md#factor)을 거쳐 **독립 공개 경로와 기존 실행기의 정적 연결**을 채택했다. 새 경로와 빌드 API를 03에서 구현했다.

<a id="idea"></a>

## Tailwind CSS가 떠오르는 이유

사용자가 작은 표현을 조합하면 빌드가 그 조합에 필요한 결과를 준비한다는 경험이 닮았다. 다음 기술들은 서로 다른 질문에 답한다.

| 기술 | 무엇을 확인하는가 | Everlight에서 가져올 점 |
| --- | --- | --- |
| [Tailwind CSS의 클래스 탐지](https://tailwindcss.com/docs/detecting-classes-in-source-files) | 소스를 텍스트로 읽어 완전한 클래스 후보를 찾고 유효한 유틸리티의 CSS를 생성한다. 동적으로 조립한 이름은 놓칠 수 있다. | 평소처럼 작성하고 필요한 결과만 배포한다. 정적으로 안 보이는 사용처는 명시할 수 있다. |
| [Unity의 코드 제거](https://docs.unity3d.com/6000.0/Documentation/Manual/managed-code-stripping.html) | 빌드 시점의 코드를 분석해 실행 중 도달할 수 없는 영역을 찾는다. | 나중에 불릴 수 있는 실행 경로와 빌드 시점에 모르는 경로를 구분한다. |
| [Node.js의 Subpath Exports](https://nodejs.org/api/packages.html#subpath-exports) | 패키지가 소비자에게 허용하는 진입점을 정한다. | 특정 기능을 무거운 초기화 코드와 분리해 직접 가져올 수 있게 한다. |
| [esbuild의 트리 셰이킹](https://esbuild.github.io/api/#tree-shaking) | JS 선언의 사용 관계와 부수 효과를 보고 불필요한 코드를 지운다. | 엔진이 고른 구현을 정적 ESM 참조로 전달하고 최종 번들과 실제 실행을 검사한다. |

Everlight가 추가로 아는 사실은 **어느 선언이 어떤 연산을 호출하고, 어떤 사건이 다른 규칙을 깨우며, 어떤 결과와 실패가 외부에 보이는가**다. 같은 JS 로더에 서로 다른 JSON을 넣어도 게임마다 필요한 구현은 다르다. 이 차이를 중간 표현(IR)에서 알아내는 것이 이 기술의 역할이다.

<a id="evidence"></a>

## 기획 시점의 근거와 후속 검산

기획 당시 기준 판은 `383247ca`다. 이후 [01 소스와 설치본](baseline.ko.md#bundles), [02 설치본](design-evidence.ko.md#install)을 따로 측정했다. 아래는 [재현 가능한 탐색 측정](development.ko.md#probe)이다. 앞의 두 행만 동일한 연산의 진입점 비교다. 나머지 행은 각자 다른 기능의 출발 비용이다.

| 브라우저에서 노출한 기능 | 최소화한 JS | gzip | 출력에 기여한 파일 |
| --- | ---: | ---: | ---: |
| `@everlight/trajectory`에서 위치 예측 | 469,097 B | 99,053 B | 101 |
| `@everlight/trajectory/predict`에서 같은 예측 | 526 B | 285 B | 2 |
| `@everlight/locomotion`에서 `gait.stance` | 1,133,323 B | 265,567 B | 129 |
| 실행 중 임의의 Operation 문서 컴파일 | 875,587 B | 212,129 B | 175 |
| 고정된 `2 × sin(t)` 선언을 컴파일하고 표본 계산 | 876,927 B | 212,681 B | 176 |
| 실행 중 게임 문서를 받아 실행 시작 | 763,672 B | 195,779 B | 189 |

- **작은 진입점의 효과가 이미 보인다.** [궤적 루트](../../../packages/trajectory/src/index.ts)와 [독립 진입점](../../../packages/trajectory/src/predict.ts)은 같은 함수를 쓴다. 반면 [접지 중인 발을 고르는 함수](../../../packages/locomotion/src/index.ts)만 호출한 번들에는 접촉·궤적 모듈도 남았다.
- **선언을 아는 빌드가 할 일이 남는다.** 고정된 사인 식의 번들에도 곡선·표면·메시 구현이 들어갔다. [Operation 컴파일러](../../../packages/engine/src/operation/plan.ts)가 [기본 구현 목록](../../../packages/engine/src/operation/kernels.ts)을 통합해 연결한다. 임의 문서를 받는 진입점은 이 범위를 유지해야 한다. 고정 문서라면 더 좁게 연결할 여지가 있다.
- **설명용 요약만으로 제거하면 틀린다.** `length(vec2(t, 4))`에서 `t = 3`이면 결과는 5다. 실제 문서에는 `model_vector_vec2`와 `model_vector_length`가 있으나 `plan.explain().ports`는 빈 배열이다. 해당 목록은 [의존 자원 읽기](../../../packages/engine/src/composition/record-plan.ts)를 반영한다. [벡터 연산](../../../packages/engine/src/operation/vector.ts)이 [공통 등록 함수](../../../packages/engine/src/operation/kernel.ts)를 통해 등록한 두 호출은 여전히 필요하다.
- **기린은 좋은 검증 대상이다.** [행동 빌드](../../../examples/giraffe-spin/abilities.ts)는 엔진을 실행해 51개 상태에서 9개 이벤트를 평가한다. [바람 빌드](../../../examples/giraffe-spin/wind.ts)는 세 식에서 JS와 GLSL을 만든다. 전자는 유한 상태의 사전 계산이고 후자는 코드 생성이다. 둘 다 이번 분석의 비교 대상으로 쓴다. [기존 HTML의 용량 감소](../../../examples/giraffe-spin/play.ko.md)는 주로 정점 압축에서 왔다.

<a id="composition"></a>

## 개발자가 쓰는 코드

기존 연산의 호출 방식을 유지한다. 다음은 현재 공개 API로 실행한 JavaScript다. `operation.partial`은 앞 인수를 고정한다. 커링은 인수 두 개를 받도록 지정했다.

```js
import * as operation from 'everlight-engine/operation'
import { z } from 'zod'

const inputs = { t: z.number() }
const { t } = operation.inputs(inputs)
const wave = operation.math.sin(t)

const direct = operation.math.multiply(2, wave)
const twice = operation.partial(operation.math.multiply, 2)
const piped = operation.pipe(wave, twice)
const curried = operation.curry(operation.math.multiply, 2)(2)(wave)

const lifted = operation.math.add(piped, 1)
```

세 표현의 정규 문서는 같다. `t = π/2`에서 처음 세 식은 2, 다시 합성한 `lifted`는 3이다. 하나를 JSON으로 저장해 다시 읽을 때도 같은 입력 스키마를 연결한다. 결과가 같다는 사실 하나로 임의의 두 함수를 같다고 추론하지 않는다. 정규 문서, 바인딩과 관찰 가능한 의미를 함께 비교한다.

첫 버전에서 저자가 바꿀 것은 **빌드에 건넬 출력과 실행 범위**다. 예를 들어 바람의 세 출력 중 `sway`만 공개한 빌드와 세 출력 모두를 공개한 빌드를 만든다. 같은 식을 먹기 판정과 셰이더가 공유하면 두 소비자를 모두 고려한다. 마지막 소비자가 빠진 뒤에만 대응 구현을 제외할 수 있다.

아래는 [02에서 정한 빌드 API](contract.ko.md#api)의 사용 예다. `source`는 위 입력 스키마와 실제로 가져올 모듈을 연결한다. `target`은 기존 호스트와 허용하는 변경 범위다. `catalog`는 빌드가 실제 설치와 등록에서 얻는다.

```js
import * as bundle from 'everlight-engine/bundle'
import * as result from 'everlight-engine/result'

const field = bundle.operation('wind', piped, source)
const height = bundle.operation('height', lifted, source)
const release = result.pipe(
  bundle.combine(field, height),
  result.flatMap(part => bundle.plan(part, target, catalog)),
  result.flatMap(plan => bundle.emit(plan)),
)
```

작품은 입력·출력과 기존 규칙을 재사용한다. 빌드 도구는 검증 결과를 기존 `Result`로 다루고, 성공한 계획에서 의존 이유를 조회하거나 번들러에 넘길 진입 모듈을 만든다. 이름이 다른 출력을 합칠 때도 동일한 구현은 한 번만 연결한다. `bundle.combine`의 결과에 `bundle.game`으로 준비한 게임을 그대로 합칠 수 있다. 두 조각이 새 이벤트로 연결될 수 있으므로 원본과 연결 근거에서 다시 분석한다. 이미 잘라낸 파일끼리 합치면 놓치는 경로가 있다.

<a id="pipeline"></a>

## 엔진에서 처리할 순서

> 선언과 배포 조건 → 기존 검증·연결 → 필요한 연산과 효과 추적 → 공개 진입점 선택 → ESM 번들 → 결과 대조

| 단계 | 재사용할 원자료 | 이번에 추가할 책임 |
| --- | --- | --- |
| 선언을 읽는다 | [함수와 부분 적용](../../../packages/engine/src/composition/functional.ts), [Operation 정규화](../../../packages/engine/src/operation/normal.ts), [게임 컴파일](../../../packages/engine/src/composition/simulation.ts) | 원본 경로를 보존하고 선언·스키마·입력 범위·호스트 계약을 한 빌드 입력으로 식별한다. 검증에 실패한 선언을 가지치기로 숨기지 않는다. |
| 의미를 추적한다 | [게임 링크 정보](../../../packages/engine/src/composition/plan.ts), [설명](../../../packages/engine/src/composition/explanation.ts), [기존 최적화](../../../packages/engine/src/composition/optimization.ts), [수치 연산](../../../packages/engine/src/composition/algebra.ts) | 실제로 연결된 호출·바인딩·이벤트·상태·실패 경로를 수집한다. 페이지 단위 설명이나 소스 문자열만 읽어 제거하지 않는다. |
| 구현을 고른다 | [패키지 공개 경로 수집](../../../packages/capability/src/workspace.ts), [배포용 코어](../../../scripts/core-package.mjs), [모션 패키지 설치 시험](../../../scripts/motion-packages.mjs) | 의미상 필요한 구현을 대상 환경에서 가져올 수 있는 공개 모듈과 연결한다. 공개 API 색인은 후보를 찾는 데 쓰고 실행 의미는 링커에서 얻는다. |
| 결과를 확인한다 | [기린 빌드](../../../examples/giraffe-spin/build.mjs), [행동 대조](../../../examples/giraffe-spin/abilities.test.mjs), [실제 화면 검사](../../../examples/giraffe-spin/verify.mjs) | 기대한 구현 목록과 실제 JS·청크·외부 의존성의 차이, 원본과의 동작 차이를 함께 보고한다. |

예를 들어 `2 × sin(t)`의 빌드에서 저작용 `operation.math.sin`은 이미 문서를 만들었다. 실행에는 숫자 입력 검사, 곱셈, `math.sin` 버전 1의 계산과 오류 처리가 필요하다. 선택한 구현을 정적 모듈로 연결해도 실행기가 전역 목록을 다시 가져오면 크기는 줄지 않는다. **어떤 구현이 필요한가**와 **실제 파일에서 분리할 수 있는가**를 각각 검사하는 이유다.

실패 경로도 실제 사용처다. [Operation 계획](../../../packages/engine/src/operation/plan.ts)은 일부 순수 식에서 오류가 나면 원본 위치를 찾기 위해 순서를 보존한 평가기를 뒤늦게 연결할 수 있다. 정상 입력만 관찰하면 [이 경로](../../../packages/engine/src/operation/session.ts)를 놓친다.

공통 분석기는 선언을 다시 실행하는 가상 머신을 만들지 않는다. 기존 컴파일러가 확보하는 사실을 모아 **왜 필요하고 무엇과 연결되는지**를 기록한다. 버전이 있는 수치 연산, 기본 명령, 이름으로 연결되는 질의 포트는 각각의 기존 식별 방식을 유지한다. 게임 전용 이름이나 패키지 내부 파일명을 공통 코어의 분기 조건에 넣지 않는다.

<a id="policy"></a>

## 무엇을 지울 수 있는가

1. **시작점을 모은다.** 공개 출력·진입 이벤트·시작과 종료·시간 경과·구독·효과·저장 및 복원·외부 관찰·명시적으로 보존할 기능을 합친다. 공개 범위를 좁히지 않은 기존 게임의 입력과 관찰 범위는 그대로 유지한다.
2. **더 필요한 것이 없을 때까지 따라간다.** 값에서 읽는 데이터와 생산자로, 사건에서 수신자와 후속 사건으로, 효과에서 실패·복구·정리로 이어 간다. 공유 계산, 순환 이벤트와 뒤늦은 연결도 포함한다. 미리 정한 입력 한 번의 실행 기록은 회귀 시험에 쓴다.
3. **안전할 때만 제외한다.** 도달할 수 없고 관찰 가능한 부수 효과도 없을 때 제거한다. 런타임에 달라지는 분기의 양쪽, 난수 소비 순서, 호출 시점의 오류, 자동 등록과 초기화를 보존한다. 선언의 값 검증과 제약도 실행 의미에 포함한다.
4. **불명확한 의존성의 처리 범위를 결정한다.** 가능한 공급자가 유한하면 해당 후보 전체를 유지한다. 범위를 모르면 기존의 완전한 실행 경로를 유지하고 위치와 사유를 알린다. 대상 환경에서 그 경로가 불가능하거나 필수 구현이 없으면 배포를 거부한다. 선택적으로 엄격한 빌드는 불확실성 자체를 오류로 보고한다.

| 사용 환경 | 예시 | 기대 동작 |
| --- | --- | --- |
| 선언이 고정된 배포 | 오프라인 HTML에서 시간과 이동 방향은 매번 달라진다. | 값은 계속 받는다. 알려진 문서에 필요한 연산만 담는다. 허용한 사건은 모두 작동한다. |
| 범위가 정해진 확장 | 기존 바람 계수 변경과 허용한 두 수식 교체 | 두 수식 의존성을 합친다. 범위 밖의 변경은 적용 전에 알려 주고 마지막 정상 상태를 유지한다. |
| 열린 실행 | [Live Runtime](../../../packages/engine/src/live/session.ts), [Progressive Composition](../progressive-composition/usage.ko.md)에서 새 함수·부품이 계속 도착한다. | 이후 선언을 받을 수 있는 전체 경로를 유지한다. 확정본을 내보낼 때 해당 판을 새로 분석한다. |

**설명 예시**　`바람 출력 → 곱셈 → math.sin@1 → 수치 구현`은 유지한다. `model_vector_length`는 벡터 출력이 추가되면 유지한다. `@everlight/trajectory/predict`는 [게임 코드](../../../examples/giraffe-spin/athletics.js)가 직접 가져온다. 게임 IR에서 궤적 연산이 발견되지 않아도 이 참조가 남아 있으면 번들에서 사라지지 않는다. 보고서는 이 세 이유를 구별하고, 최종 결과물에 실제로 무엇이 남았는지 따로 표시한다.

<a id="packages"></a>

## 패키지별 Subpath Exports

`383247ca`에서 루트 `everlight-engine`의 [exports](../../../package.json)는 96개 키를 가진다. `packages/*/package.json` 41개 중 29개는 `.`만 공개하고 9개는 그 밖의 경로를 포함한다. 3개는 `exports`가 없다. 이는 조사 대상을 정한 집계다. 모든 패키지에서 함수마다 경로를 추가할 이유는 없다.

[패키지별 조사표](baseline.ko.md#packages)의 마지막 열에서 43개 패키지 전체의 02 결정을 확인할 수 있다. [신규 경로별 계약](contract.ko.md#exports)은 아래와 같다.

| 대상 | 02 결정 |
| --- | --- |
| [trajectory](../../../packages/trajectory/package.json) | 기존 `@everlight/trajectory/predict`를 양성 대조군으로 쓴다. 루트와 같은 함수·타입·오류를 보장한다. |
| [locomotion](../../../packages/locomotion/src/index.ts) | `@everlight/locomotion/gait`와 `everlight-engine/time/interval`을 신설한다. 위상과 접지 판정만 쓰는 소비자에게 접촉 잠금·궤적 구현이 따라오지 않도록 실제 모듈을 분리한다. 점프 규칙은 게임에 둔다. |
| [Operation](../../../packages/engine/src/operation/index.ts)과 [Composition](../../../packages/engine/src/composition/index.ts) | 전체 문서를 받는 기존 공개 API를 유지한다. `everlight-engine/bundle`의 빌드 함수와 하위 경로의 실행기·표준 연산·커널을 분리한다. 선택된 모듈이 전체 등록소를 다시 가져오지 않도록 검사한다. |
| [motion](../../../packages/motion/package.json), [motion-inspect](../../../packages/motion-inspect/package.json), [motion-policy](../../../packages/motion-policy/package.json) | `/markers`, `/trace`, `/numeric`에서 각각 마커 구간 조회, 저장 계획 추적, 정책 수치 계산을 제공한다. |
| [contact](../../../packages/contact/package.json)와 나머지 패키지 | 잠금만 격리해도 공간 수학이 남아 접촉은 기존 경로를 유지한다. 그 밖의 패키지는 기존 호스트·장치·도구 경계를 보존한다. |

하위 경로는 같은 구현을 가리키게 한다. 루트를 거쳐 다시 내보내기만 해서 불필요한 초기화가 남는 경우를 검출한다. `exports`·타입 선언·소스 별칭·설치본·도구 색인의 관계를 함께 검사한다. `sideEffects: false`의 일괄 지정이나 비공개 파일 경로 노출을 피한다. JS 전송량, 설치 의존성, 타입 참조는 따로 집계한다.

<a id="scope"></a>

## 첫 버전의 완료 모습

- 기존 함수 합성, 직렬화한 선언, 사용자 제공 연산에서 같은 절차로 필요한 구현을 찾는다. 기린 외에 독립적인 수치·벡터 식과 시간·실패를 포함하는 게임에서 재사용한다.
- 개발자가 보고서에서 원본 선언까지 따라가 기능 하나를 추가·제거·복원할 수 있다. 사용한 적 없는 기능이 들어갔다면 호스트 참조, 공용 코드, 보수적 유지 등 원인을 밝힌다.
- 설치한 패키지와 독립 HTML에서 최소 경로가 실제로 작아지고, 전체 엔진과 대조해 의미 보존을 확인한다. [실행별 인수 시험](contract.ko.md#tests)과 [04 예산](contract.ko.md#budget)으로 판정한다.

입력 장치 선언과 매핑은 사용자가 별도로 기획한다. 기존 기린 조작을 그대로 쓴다. 신규 번들러 제작, 임의 JavaScript의 전역 정적 분석, 상태 전수 조사나 셰이더 코드 생성의 범용화, 에셋 압축·화질 변경, 열린 Live 세션에서의 자동 코드 다운로드는 이 피처의 범위에서 제외한다.
