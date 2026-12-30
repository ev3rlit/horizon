# Everlight IR-driven Tree Shaking 개발 계획

[기획안](proposal.ko.md) · [모드별 요청](prompt.ko.md) · [인수 시험](#cases) · [측정과 중단](#measure) · [현재 판 검산](#probe)

**현재는 기획 단계다.** 아래의 수치와 공개 단위는 설계 후보이며 기능 전체의 01 분석과 02 설계에서 확인한다. 기존 API와 동작을 유지한 채 기능의 포함 이유를 설명하고, 실제 설치해서 더 작은 실행 파일을 얻는 것이 목표다.

## 작업 순서와 완료 근거

[개발 모드](../../../rules/development-mode/README.md)는 피처 전체에 적용한다. P0~P6은 03의 구현 순서와 시험·재개 지점이다. 03은 한 요청으로 전부 연결한다.

| 모드 | 시작할 때 확인할 것 | 종료할 때 남길 것 |
| --- | --- | --- |
| 01 Ultra | 이 문서의 검산, 현재 배포 명령과 엔진 진입점 | `analysis.ko.md`에 재현한 원인·반례·현행 기능과 공백, `baseline.ko.md`에 판·명령·입력과 패키지별 조사표 |
| 02 Max | 01 근거, 모든 인수 시험과 미확정 사항 | `contract.ko.md`에 후보 비교·채택 이유·데이터와 오류 계약·실행 순서·기대값·예산을 확정하고 이 계획과 프롬프트를 동기화 |
| 03 Ultra | 확정 설계, P0 원본과 현재 변경, 기존 진행 기록 | P0~P6 구현과 회귀 결과, 사용자 경로, `progress.ko.md`에 각 시험의 판·결과·재개점 |
| 04 Persistent | 03 통합본, 동일 입력과 누적 실험량 | `results.ko.md`에 원자료, 04A 기준 측정과 04B 변경별 증감, 보존한 동작, 종료 이유 |
| 05 Ultra | 고정한 통합본과 배포 패키지, 독립 기대값 | `final.ko.md`에 깨끗한 설치 재현, 인수 시험별 판정, 미검증 범위와 재개점 |

01과 02는 각각 다음 질문에 답한다.

- **01**　`exports`가 넓은가, 특정 기능이 루트로 역참조하는가, 컴파일러가 모든 구현을 등록하는가, 호스트가 직접 사용 중인가? 명령·IR·연결 정보·실제 출력 파일을 나란히 둔다. 이미 존재하는 가지 제거와 중복 계산 공유가 어디까지 작동하는지도 기록한다.
- **02**　① 패키지 경로만 분리, ② 기존 실행기와 선택한 구현 목록을 정적 연결, ③ 일부 식을 전용 코드로 생성하는 방식을 같은 입력·반례·용량·빌드 비용으로 비교한다. ②와 필요한 ①의 조합을 우선 검토한다. ③은 상태·오류·수치 의미를 별도로 검증해야 한다. 첫 버전의 필수 경로는 ③ 없이도 성공할 수 있게 한다.

<a id="phases"></a>

## 03에서 이어서 구현할 페이즈

| 순서와 의존성 | 구현과 산출물 | 다음으로 넘어갈 조건 |
| --- | --- | --- |
| P0 · 변경 전 | 기준 판, 의존성 잠금 파일, 원본 선언·입력·시드·정답, 소스 및 설치본의 번들 목록, 필수 실패 대조군을 보존한다. | T01·T02의 원본 재현과 T12의 고의 누락 검출을 확인한다. 원본에 있던 실패를 구별한다. |
| P1 · P0 | 패키지별 공개 경로와 타입·배포 파일을 대조한다. 궤적 경로를 유지하고 보행 위상과 지지 판정의 독립 경로를 만든다. | T03·T04. 두 경로의 동작은 같고 좁은 경로에서 불필요한 모듈이 빠진다. |
| P2 · P0 | Operation 정규화와 게임 링크 단계에서 실제 연산 식별자·버전·제공자·원본 경로·읽기·쓰기·발행·실패 의존성을 얻는다. 의미별 수집 함수를 합성한다. | T01·T02·T05. 설명의 페이지 크기를 바꿔도 수집 결과가 일정하다. 외부 포트를 호출하지 않는다. |
| P3 · P2 | 대상별 시작점을 합치고, 새 의존성이 나오지 않을 때까지 계산한다. 불명확한 경로와 제외 근거를 기록한다. | T05~T08. 순환·공유·늦은 구독·열린 입력·실패 처리에서 필요한 구현이 사라지지 않는다. |
| P4 · P1·P3 | 기존 실행기에 필요한 구현만 공급하도록 연결한다. 번들러가 읽을 정적 ESM 진입 파일과 포함 근거 보고서를 만든다. | T02~T04·T08~T10. 실제 산출물과 예상 목록이 맞고 새 선언을 받을 수 있는 대상도 실행된다. |
| P5 · P4 | 기린의 고정 행동·바람, 별도 수치·벡터 입력, 이벤트와 시간에 반응하는 독립 게임, 외부 패키지까지 같은 경로로 검사한다. | T05~T12. 추가·제거·복원, 닫힌 배포와 열린 편집, 헤드리스와 브라우저의 결과를 대조한다. |
| P6 · P5 | 기존 빌드 절차·CLI 및 공개 색인에서 선택 이유와 원본 선언을 찾게 한다. 설치 예제, API별 코드·제약·오류 복구, 최적화 해제 방법과 회귀 시험을 묶는다. | T01~T12와 관련 회귀를 새 소비자에서 재현한다. 04가 재측정할 입력과 명령을 넘긴다. |

P1과 P2는 P0의 같은 기준점에서 독립적으로 검증할 수 있다. P0의 T12는 기존 소비자에서 필수 import를 누락시키거나 무거운 루트로 되돌려 검사 자체가 실패를 발견하는지 확인한다. P4 이후 같은 결함을 새 선택 결과에 주입한다. 첫 실패의 원인을 고치고 영향받는 시험을 재실행한다. 한 경로의 외부 의존성이 막히면 나머지 구현과 검증을 계속한다. 필수 증거가 없으면 미완료로 기록한다.

## 02에서 확정할 세 가지 경계

**배포 계약.** 공개된 이벤트·상태 읽기·효과·저장 및 재생·향후 선언 범위를 누가 제공하는지 정한다. 현재 API가 모든 선언 이벤트를 허용하면 전부 시작점이다. 명시적 계약으로 좁힌 소비자만 더 줄일 수 있다. 정상적인 입력 거부와 지원 범위를 벗어난 새 선언의 거부를 구별한다.

**연결과 합성.** 원본 문서, 공유된 뷰, 전개된 함수, 직접 연산, 버전이 있는 호출, 질의 포트, 효과와 실제 구현 사이의 관계를 기존 링크 시점에 수집한다. 같은 식을 여러 곳에서 쓰면 원본 위치를 모두 남긴다. 입력 순서를 바꿔도 독립적인 요구사항 집합은 같아야 하며, 실행 순서가 의미를 가지는 효과는 순서를 유지한다. 구현 식별자가 같아도 계약·버전·바인딩이 다르면 임의로 합치지 않는다.

**배포와 진단.** 어떤 단위에서 전체 경로를 보존할지 정한다. 선언의 판, 입력 검증, 제공자와 버전, 대상 조건, 허용된 동적 범위, 번들러 옵션이 달라지면 영향을 받는 결과를 무효화한다. [Live 편집](../../../packages/engine/src/live/session.ts)과 [구조 변경 시 재연결](../../../packages/engine/src/composition/structure.ts)을 고려한다. 실패한 빌드는 마지막 정상 결과를 교체하지 않는다. 소스 경로를 포함하는 상세 보고서는 배포 파일 밖에 둔다.

패키지 조사표는 루트와 모든 `packages/*/package.json`을 대상으로 한다. 각 행에 대상 환경, 현재 진입점, 타입, 초기화 효과, 필요 의존성과 실제 전이 의존성, 독립 사용처, 전후 크기, 유지·분리·대상 외 결정과 근거를 둔다. 루트 호환성과 함수 동일성을 검사하고, 환경별 조건과 원래 의존성 계약을 깨는 분리는 보류 사유를 남긴다. 한 패키지의 모든 내부 파일을 와일드카드로 공개하지 않는다.

<a id="cases"></a>

## 인수 시험

| ID | 입력 또는 조작 | 독립적인 기대 결과 |
| --- | --- | --- |
| T01 | `2 × sin(t)`을 직접 호출·파이프·부분 적용·커링·직렬화 복원으로 만들고 1을 더해 재합성한다. | 같은 정규 문서와 같은 의미의 구현 집합이다. π/2에서 2, 다시 합성하면 3이다. 잘못된 입력의 코드와 원본 위치도 보존한다. |
| T02 | 같은 로더에 사인 문서만, 사인과 벡터 길이 문서, 다시 사인 문서만 준다. 호출명처럼 보이는 설정 문자열도 넣는다. | 벡터 출력이 있는 판에서만 두 벡터 연산이 필요하다. (3, 4)의 길이는 5다. 읽기 자원 목록이 비어도 누락되지 않는다. 설정 문자열은 실행 간선을 만들지 않는다. 복원한 구현 집합과 산출물이 처음과 같다. |
| T03 | 소스 별칭 없이 설치한 궤적 패키지에서 루트와 `/predict`를 각각 호출한다. | 같은 함수를 가리킨다. 위치 0, 초속 4, 가속도 −6, 1초 뒤 높이 1이다. 음수 시간은 `trajectory.horizon`이다. 하위 경로에는 루트와 곡선 구현이 없다. |
| T04 | 보행 주파수 1 Hz, 위상 0, 지지 비율 0.5인 한 발을 루트와 하위 경로에서 검사한다. | 0초에는 지지하고 0.5초에는 들며 1초에는 다시 지지한다. 잘못된 위상은 같은 오류다. 접촉 잠금·궤적 구현이 좁은 출력에 없어야 한다. |
| T05 | 두 독립 선언을 합친 뒤 A의 사건으로 B를 깨운다. B가 다음 틱에 공용 상태를 읽고 A에 응답한다. A는 첫 응답을 받으면 종료한다. 출력 하나를 제거한 뒤 마지막 소비자도 제거한다. | 분석은 순환에서 종료한다. 요청과 응답은 이 순서로 각 1회만 처리한다. 공용 구현은 마지막 소비자와 관찰 가능한 효과가 모두 사라져야 제거된다. 50개를 넘는 규칙에서도 같다. |
| T06 | 상수 조건과 런타임 조건을 각각 시험한다. 미실행 분기의 잘못된 선언, 실패 시 순서 보존 평가기로 연결되는 0 나눗셈, 원자적 실패, 복구·정리, 지연·취소, 난수와 저장·복원을 넣는다. | 원본이 거부하는 문서는 같은 단계에서 거부한다. 호출 시점에만 나는 오류를 앞당기지 않는다. 상태·오류 경로·호스트 호출 순서·사건·다음 난수·복원 뒤 결과가 같다. |
| T07 | 열린 편집 중 미사용 함수를 추가하고 뒤늦게 호출한다. 제한된 대상에는 허용 목록 안팎의 변경과 이전 판 복원을 보낸다. | 열린 실행은 새 함수를 받는다. 한정된 배포는 허용된 구현을 보존하며, 범위 밖 변경은 적용 전에 진단한다. 실패 뒤 기존 세션을 계속 쓸 수 있다. |
| T08 | 외부 패키지의 사용자 연산, 부수 효과가 있는 모듈 초기화, 사용자 입력 검증, 중복 ID, 버전 불일치, 필수 제공자 누락을 주입한다. | 필요한 초기화는 한 번 실행된다. 분석이 호스트 동작을 대신 실행하지 않는다. 불확실성은 이유와 함께 보존하거나 엄격 모드에서 거부한다. 해결 불가능한 필수 연결은 언제나 실패한다. |
| T09 | 한 함수의 사용처를 두 개로 늘린 뒤 직접 JS 참조만 남긴다. 같은 이름의 다른 패키지, 조건부 exports, 타입 전용 참조와 동적 청크를 검사한다. | 각 사용처에서 정확한 공개 진입점까지 따라간다. 직접 참조가 남으면 번들에도 남는다. 타입 전용 참조는 런타임 코드로 세지 않는다. 쪼갠 청크·외부화는 제거량에 넣지 않는다. |
| T10 | 같은 선언으로 두 실행을 열고 한쪽에서만 값을 바꾼다. 입력 스키마·제공자 버전·대상·허용 범위를 한 번씩 교체하고 복원한다. | 세션별 상태·타이머·구독이 독립적이다. 다른 계약의 선택 결과를 재사용하지 않는다. 같은 판을 깨끗하게 다시 빌드하면 경로를 정규화한 보고서와 배포 파일이 재현된다. |
| T11 | [기린](../../../examples/giraffe-spin/play.ko.md)의 전체 엔진, 기존 표, 새 빌드에 같은 사건을 준다. 접촉 시각 1.26초 앞뒤 1ms에 뛰고 4.2초를 한 번에 진행한다. 성장 횟수를 8→4→8로 바꾼다. | 8회 설정은 51상태 × 9사건 중 허용 171·거부 288이다. 접촉 직전 점프는 0회, 직후 점프는 1회, 건너뛴 정상 먹기는 1회다. 성체 도달과 회귀, 바람에 흔들리는 잎과 입의 접촉, 조작·카메라·화질을 보존한다. |
| T12 | 선택 결과에서 필요한 구현을 하나 빼고, 별도 대조군에는 불필요한 전체 등록소를 다시 포함한다. | 첫 오류는 연결 검사 또는 동작 대조로, 둘째는 모듈 기여량·예산 검사로 반드시 적발한다. 두 대조군을 원복해야 전체가 통과한다. |

검증자는 최적화 결과물에서 기대값을 생성하지 않는다. 독립 수치와 원본 엔진의 상태·사건 이력을 함께 쓴다. [기린의 검증 코드](../../../examples/giraffe-spin/verify.mjs)는 실제 WebGL 2 잎 끝과 CPU 위치의 차이를 여섯 표본에서 0.0001m 미만으로 검사한다. 이 허용 오차는 해당 좌표 비교에만 적용한다.

<a id="measure"></a>

## 04 Persistent 측정과 개선

아래 목표는 제안값이다. 02에서 01의 실측에 근거해 확정한 뒤 04 비교 도중 바꾸지 않는다.

### 04A · 기준 측정

1. 같은 장치·Node·패키지 잠금·번들러·대상·시드·입력·품질을 고정한다. 압축 전 최소화 JS와 파일별 gzip 9 합계를 구한다. 초기 로드, 이후 도달할 수 있는 고유 청크 전체, 외부 의존성과 에셋을 나눠 남긴다. 임의 문서 로더와 고정 문서는 따로 비교한다.
2. 보행은 동일한 호출에서 루트와 하위 경로만 바꾼다. 고정 사인 식은 A 기존 전체 실행, B 새 배포 경로에서 모든 지원 구현을 강제로 포함, C B에서 IR 선택만 활성화한 세 판을 만든다. B와 C는 같은 검증·실행 방식과 동일한 패키지 구조를 쓴다. 코드 생성·사전 계산은 끈다. B를 부풀리는 가짜 호출이나 데이터는 금지한다.
3. 판별 새 프로세스 5회로 시작 순서를 순환한다. 매회 깨끗한 빌드 시간과 크기를 기록하고, 생성된 실행물을 새로 열어 첫 결과 시간과 예열 100회 뒤 1,000회 평가의 p95(오름차순 950번째)를 잰다. 각 지표의 5회 중앙값과 범위를 보고한다. 브라우저 실행과 Node 실행을 따로 기록한다.
4. 기린은 같은 모델·셰이더·압축 설정·뷰포트·카메라·시각으로 비교한다. [기존 배포](../../../examples/giraffe-spin/index.html)의 176,629바이트는 참고값이다. 기존 압축 이익을 이번 성과에 더하지 않는다. 기존 HTML이 이미 별도 사전 계산을 사용하므로 일반 실행기 전체와의 차이를 절감량으로 보고하지 않는다.

### 04B · 완료 및 중단

- **동작**　T01~T12와 필수 회귀의 실패·미실행 0건, 제거한 필수 구현 0건, 설명되지 않은 런타임 의존성 0건이다.
- **패키지**　보행 하위 경로의 전체 JS와 gzip은 각각 동일 루트의 25% 이하이며 T03·T04의 불필요한 구현이 없다.
- **IR**　고정 사인 식 C에서 표면·메시·곡선 구현을 제외한다. 전체 JS와 gzip 각각이 B보다 10% 이상 작고 A를 넘지 않는다. 벡터를 추가하면 동작하고 제거하면 원래 크기로 돌아온다.
- **회귀 한도**　기린의 단일 HTML은 같은 입력의 P0 대비 1.02배 이하다. 사인 식 C의 깨끗한 빌드 시간, 첫 결과 시간과 평가 p95의 중앙값은 각각 A의 1.20배, 1.10배, 1.10배 이하다. 원본과 같은 동작·화질·오프라인 실행을 유지한다.
- **종료**　04A에서 모두 충족하면 추가 변경 없이 끝낸다. 미달이면 원인 한 가지씩 바꾸고 동일 비교를 반복한다. 04A의 기준 측정을 포함해 누적 120분 또는 04B 변경안 4개 중 먼저 도달한 한도에서 멈춘다. 연속 두 변경안에서 새로 통과한 필수 조건이 없고 현재 미달한 주 지표의 최선값 개선도 매번 1% 미만이면 일찍 멈춘다. 필수 미달·미실행이 남으면 미완료로 기록한다. 재개할 때 시간과 횟수를 합산한다.

<a id="probe"></a>

## 기획 단계에서 재현한 검산

`383247ca`의 소스와 기존 의존성을 사용했다. macOS arm64, Node 24.18.0, esbuild 0.28.2, Zod 4.6.7, zlib 1.3.1-e00f703에서 확인했다. 같은 판의 별도 복사본에서 의존성이 준비된 상태로 저장소 루트에서 실행한다. 현재 작업을 덮어쓸 필요가 없다.

### 선언과 실제 호출

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { z } from 'zod'
import * as operation from 'everlight-engine/operation'
import { bakeAbilities } from './examples/giraffe-spin/abilities.ts'

const inputs = { t: z.number() }
const { t } = operation.inputs(inputs)
const wave = operation.math.sin(t)
const direct = operation.math.multiply(2, wave)
const piped = operation.pipe(wave, operation.partial(operation.math.multiply, 2))
const curried = operation.curry(operation.math.multiply, 2)(2)(wave)

function link(expr) {
  const result = operation.compile(expr, { inputs })
  if (!result.ok) throw Error(JSON.stringify(result.error))
  return result.value
}
function check(plan, t, value) {
  assert.deepEqual(operation.execute(plan, { inputs: { t } }), { ok: true, value })
}
const plan = link(direct)
for (const expr of [direct, piped, curried, JSON.parse(JSON.stringify(plan.document))]) {
  const linked = link(expr)
  assert.deepEqual(linked.document, plan.document)
  check(linked, Math.PI / 2, 2)
}
check(link(operation.math.add(piped, 1)), Math.PI / 2, 3)
const division = link(operation.math.divide(1, t))
check(division, 2, 0.5)
const failed = operation.execute(division, { inputs: { t: 0 } })
assert.equal(failed.ok, false)
assert.equal(failed.error.code, 'operation.failed')
assert.equal(failed.error.phase, 'runtime')
assert.deepEqual(failed.error.path, [])
const vector = link(operation.vector.length(operation.vector.vec2(t, 4)))
check(vector, 3, 5)
console.log(plan.document.value, vector.document.value, vector.explain().ports)
const table = bakeAbilities()
const cells = Object.values(table.edges).flat()
console.log(table.targets.length, cells.length, cells.filter(id => id < 0).length)
JS
```

직접·파이프·커링·JSON 복원의 정규 문서가 같았다. 사인은 `math.sin` 버전 1, 벡터는 `model_vector_length`와 `model_vector_vec2`를 사용하며 벡터의 읽기 자원은 `[]`였다. 이 판에서 `1 / t`는 입력 2에서 0.5를 내고 0에서 `runtime` 단계의 `operation.failed`를 반환했다. 마지막 줄은 `51 459 288`이다. 세부 결과까지 대조하려면 [행동 시험](../../../examples/giraffe-spin/abilities.test.mjs)을 사용한다.

### 번들 대조

```sh
node --input-type=module <<'JS'
import { build, version } from 'esbuild'
import { gzipSync } from 'node:zlib'
import { resolve } from 'node:path'
const calls = {
  root: "import {trajectory} from '@everlight/trajectory'; globalThis.predict = (p,v,t)=>trajectory.predict(p,v,t,[0,-9.80665,0])",
  subpath: "import * as trajectory from '@everlight/trajectory/predict'; globalThis.predict = (p,v,t)=>trajectory.predict(p,v,t,[0,-9.80665,0])",
  gait: "import {gait} from '@everlight/locomotion'; globalThis.stance = (g,t)=>gait.stance(g,t)",
  operation: "import * as operation from 'everlight-engine/operation'; globalThis.link = (doc,inputs)=>operation.compile(doc,{inputs})",
  wave: "import { z } from 'zod'; import * as operation from 'everlight-engine/operation'; const inputs = {t:z.number()}; const {t} = operation.inputs(inputs); const r = operation.compile(operation.math.multiply(2,operation.math.sin(t)),{inputs}); globalThis.sample = t=>r.ok?operation.execute(r.value,{inputs:{t}}):r",
  game: "import * as composition from 'everlight-engine/composition'; globalThis.start = doc=>composition.compileGame(doc).create()",
}
console.log(process.version, version)
for (const [name, contents] of Object.entries(calls)) {
  const result = await build({
    stdin:{contents, loader:'ts', resolveDir:resolve('examples/giraffe-spin')},
    tsconfig:resolve('tsconfig.json'), platform:'browser', target:'es2021', format:'iife',
    bundle:true, minify:true, treeShaking:true, metafile:true, write:false, logLevel:'silent',
  })
  const bytes = result.outputFiles[0].contents
  const contributors = Object.values(result.metafile.outputs)
    .flatMap(output => Object.entries(output.inputs))
    .filter(([path, info]) => path !== '<stdin>' && info.bytesInOutput > 0)
  console.log(name, bytes.length, gzipSync(bytes, { level: 9 }).length, contributors.length)
  const paths = contributors.map(([file]) => file)
  if (name === 'wave' || name === 'gait') {
    console.log(paths.filter(p => /geometry-mesh|surface-kernel|curve-kernel|modifier-mesh|contact\/src|trajectory\/src/.test(p)))
  }
}
JS
```

[기획안의 표](proposal.ko.md#evidence)는 이 출력에서 전역 진입 코드를 포함해 바이트를 세고, 기여 파일 수에서는 `<stdin>`을 제외했다. 소스 별칭이 적용된 측정이므로 실제 설치본은 01·03에서 따로 확인한다. 공개 경로 수는 해당 판의 [루트 매니페스트](../../../package.json)와 `git ls-tree -r --name-only 383247ca packages` 중 `packages/한폴더/package.json`에 해당하는 파일을 읽어 집계했다.

### 관련 회귀와 설치 검증

다음은 03과 05에서 수행할 기존 검사다. 새 구현의 검사 명령은 02에서 함께 정한다. 빌드 결과와 색인을 쓰는 명령은 다른 작업과 분리된 검증본에서 실행한다.

```sh
npm run build:core
npm run check:public-api
npm run package:core
npm run build:motion
npm run test:motion
npm run test:live
node --import tsx --test tests/operation-*.test.ts tests/composition-optimization.test.ts tests/composition-explanation.test.ts
node --import tsx packages/cli/src/main.ts get api --module @everlight/trajectory/predict
node --import tsx examples/giraffe-spin/build.mjs
node --import tsx --test examples/giraffe-spin/*.test.mjs
node examples/giraffe-spin/verify.mjs
```

설치 시험은 저장소의 경로 별칭을 끈 별도 소비자에서 타입 검사, 런타임 가져오기, 브라우저 번들 생성과 실행을 모두 확인한다. 같은 설치본에서 의도한 비공개 경로 접근이 거부되는지도 확인한다. 명령 종료만으로 미사용 코드가 빠졌다고 판정하지 않는다.
