# Procedural Modeling v5 · TALUS 전체 모델 통합 아키텍처

2026-12-28 · 02 Max 설계 확정 · `main` `01d3d246`의 엔진과 예제 기준 · [기술 제안](proposal-v5.ko.md) · [공통 계약](contract-v5.ko.md) · [CPU 비교와 기준 지문](verification/v5/design.ko.md)

**목표는 픽업트럭 예제 코드가 없는 환경에서 차량 전체의 제작 방법을 열어 고치는 것이다.** 적재함을 500 mm 늘리면 앞바퀴는 제자리에 있고 뒤 차축·적재함·테일게이트가 움직인다. 타이어 파일에서 56구간을 48구간으로 바꾸면 트레드 392개가 336개가 되고 네 바퀴가 함께 바뀐다. 첫 조작은 배치 재사용, 두 번째는 형상 함수 자체의 이식성을 판별한다.

## 03 Ultra 통합 구현 요청

> 03 Ultra로 Procedural Modeling v5의 [공통 계약](contract-v5.ko.md), 이 아키텍처와 [인수 시험](acceptance-v5.ko.md)에 따라 P0부터 P4까지 한 번에 구현하고 통합해주세요. 기준 자료를 먼저 보존하고 현행 Operation·Collection·Execution·모델 문서·공용 CPU 분할을 재사용해주세요. 독립 앱과 에디터에서 같은 전달본을 수정·저장하고 예제 코드 없는 프로세스에서도 재생해주세요. 각 구간의 시험을 거쳐 다음 구간으로 이어 가고 작업 단위마다 커밋해주세요. 실기는 장치 사용 지침을 지키고 실제 무광 비교 화면을 공유해주세요. 미실행·실패와 재개 조건을 기록하고 04의 반복 최적화는 분리해주세요.

**현재 상태** · [03 통합 구현과 실기 결과](execution-v5.ko.md)에 구현 경계와 재현 방법을 기록했다. 아래는 02에서 결정한 설계다. 기존 바닥과 나머지 25개 그룹은 [TALUS 프로젝트](../../../examples/procedural-modeling/pickup/talus/project.yaml)로 옮겼다.

## 1. 네 가지 결정

| 쟁점 | 비교한 대안 | 결정과 이유 |
| --- | --- | --- |
| 원본의 범위 | `modeling.source`의 문법을 바꾸기, 차량 전용 정의 설치, 앞단에 파일 연결기 두기 | **독립 프로젝트와 모듈을 연결한다.** v1 원본과 도구에서 기존 모델을 여는 동작을 보존한다. 원본을 한 파일로 묶을 때도 함수와 파일 위치를 남긴다. |
| 표현과 실행 | 최적화된 연산 그래프를 직접 편집하기, 별도 식 평가기 만들기, 기존 계산으로 컴파일하기 | **저작 이름과 위치만 따로 보존하고 Operation으로 컴파일한다.** 도구가 함수 호출을 찾아도 최적화·지역 이름 변경에 영향을 받지 않는다. 내장 솔리드는 현행 모델 컴파일러에서 검사한다. |
| 곡면과 출력 | `geometry.sheet`에 점 배열 전달, 경계 포함 배열, 컴파일한 표본식을 공용 커널에서 읽기 | **표본식을 직접 읽고 기존 분할·병합 버퍼를 채택한다.** 네 격자에서 기준과 일치했다. 세 실제 부품의 메시 형식 왕복은 속성 순서와 접선을 보존하지 못했다. |
| 편집과 저장 | 섹션별로 결과를 바로 반영하기, 문서와 캐시를 함께 확정하기 | **완성된 후보 하나만 Execution에서 확정한다.** 문서 확정, 프레임 확인, 파일 교체는 서로 다른 사건이다. 여러 원본은 한 세대로 준비하며 원자적 교체가 불가능하면 단일 파일로 내보낸다. |

## 2. 소유권과 데이터 흐름

```text
JSON/YAML 원본들 ─┐
                  ├─ 파일 스냅샷 → 참조·타입·단위·비용 확인 → ProjectPlan
단일 JSON 묶음 ───┘                                      │
                                          입력 후보 + 품질 + 세션
                                                        │
       Operation의 치수·단면·반복 ──┬─ workshop@4 솔리드 ──┤
                                   ├─ 공용 CPU 형상 출력 ──┼─ 후보 조립
                                   └─ 배치·마감·선택표 ───┘     │
                                               Execution에서 확정
                                                    ├─ 표시 및 선택
                                                    └─ 저장 또는 내보내기
```

| 책임과 위치 | 재사용 | 03에서 추가하는 경계 |
| --- | --- | --- |
| 저작 도구와 파일 호스트 | [원본 위치](../../../packages/engine/src/diagnostics.ts), [언어 도구](../../../packages/engine/src/language/index.ts), [ProjectHost](../../../packages/editor/src/host/project-host.ts) | 논리 파일 묶음, 모듈 참조, 전체 의존성의 정체성·내용 검사, 변경 미리보기와 저장 |
| 엔진 `modeling` | [source](../../../packages/engine/src/modeling/source.ts), [evaluate](../../../packages/engine/src/modeling/evaluate.ts), [의존 분석](../../../packages/engine/src/modeling/dependencies.ts) | 모델 프로젝트 타입, 함수·원형 연결, 부분 평가, 일반 메시의 소유·출처 표 |
| 공용 계산 | [함수](../../../packages/engine/src/composition/functional.ts), [정규화](../../../packages/engine/src/operation/normal.ts), [계획](../../../packages/engine/src/operation/plan.ts), [세션](../../../packages/engine/src/operation/session.ts) | 저작 어휘의 타입·비용 명세와 기존 식으로의 변환, 검증한 표본식의 내부 실행 경로 |
| 형상 | [CPU 분할](../../../packages/engine/src/geometry/tessellation/shapes.ts), [솔리드 출력](../../../packages/engine/src/modeling/artifact.ts), [반복 배치](../../../packages/engine/src/modeling/instance-set.ts) | `Press`가 사용하던 공용 처리의 입력을 데이터로 받는다. 엔진에서 렌더러·React·Three.js·픽업 모듈을 가져오지 않는다. |
| 실행과 표시 | [편집 계획](../../../packages/engine/src/modeling/editing-plan.ts), [문서 발행](../../../packages/engine/src/modeling/publication.ts), [표면 재선택](../../../packages/engine/src/modeling/repick.ts) | 조립 전체와 캐시의 소유권, 편집 후보와 화면 판의 연결, 일반 메시의 선택 검증 |
| 호스트 | [CLI 모델](../../../packages/cli/src/model.ts), [인스펙터](../../../packages/editor/src/ui/ModelInspector.tsx), [공용 픽업 화면](../../../examples/procedural-modeling/pickup/project.tsx) | 같은 검사·편집·저장 경로를 호출한다. 앱은 보기·조작, 그래픽은 [마감과 촬영](../../../examples/procedural-modeling/pickup/studio.ts)을 소유한다. |

### 공용 진입점

아래는 03에서 공개할 **의미와 시그니처**다. `Result`, `Scope`, `SourcePath`, `ModelArtifact`, `ModelHit`와 `ResourceLease`는 현행 타입을 쓴다. 파일의 텍스트·span은 저작 측에 두고 런타임은 위치 ID를 통해서만 조회한다. CPU는 DOM이나 파일 API 없이 실행한다.

```ts
// everlight-engine/authoring
readModelProject(snapshot: ProjectSnapshot): Promise<Result<ProjectSource>>
packModelProject(source: ProjectSource): Result<string>

// everlight-engine/modeling
compileModelProject(source: ProjectSource, limits?: ProjectLimits): Result<ProjectPlan>
openModelProject(plan: ProjectPlan, options: ProjectOpen): Result<ProjectDocument>
```

- `ProjectSnapshot`은 `{entry,files}` 또는 `{packageText}`다. `files`는 [계약의 파일 목록](contract-v5.ko.md)이다. 파일 I/O와 실제 경로·정체성 검사, SHA-256 계산은 호스트와 저작 계층에서 끝낸다. `readModelProject`는 텍스트를 먼저 고정하고 [기존 CLI의 해시 방법](../../../packages/cli/src/functions.ts)으로 각 내용과 전체 묶음의 판을 검증한다. 비동기 계산 중 원본이 교체되면 호스트에서 저장 판을 다시 비교한다. 검증되지 않은 텍스트와 호출자가 주장한 해시 쌍을 그대로 신뢰하지 않는다.
- `ProjectSource`는 루트·모듈·원본별 위치표와 검증한 내용 판을 소유한다. `packModelProject`는 확정된 원본만 받는다. `ProjectPlan`은 입력 계약, 정규화한 계산, 그룹 순서, 공용 어휘 판, 상한, 읽기 의존성과 위치 ID를 담는 불변 실행 계획이다. `explain()`은 정규화 전후 경로, 비용과 각 그룹의 형상·배치·마감 입력을 보여 준다.
- `ProjectOpen`은 `{scope,fileRevision?,validateCandidate?}`다. 동일 계획으로 두 문서를 열어도 리비전·구독·Execution 티켓·캐시·프레임 대여·이력이 공유되지 않는다. 기존 `openModelDocument`의 타입을 넓혀 모든 사용처에 분기문을 전파하지 않는다. 기존 문서 내부의 예약·검증·확정·취소·표시·저장 절차를 공용으로 추출하고 기존 솔리드 문서와 프로젝트 문서에 각각 타입이 정해진 어댑터를 둔다.
- `ProjectDocument`의 `read, stage, stageSource, undo, redo, present, invalidate, retain, pick, save, dispose`는 아래 전이를 따른다. `read()`에는 확정한 원본과 입력, 리비전, 계산 결과, 편집 중인 값, 최근 표시 프레임, 저장 판, 오류가 따로 있다. `inspect(address?)`는 표시 이름·설명·단위·눈금·현재 허용 범위·원본 위치·예상 영향 경로를 준다. 모델링을 쓰는 앱과 도구는 이 결과로 슬라이더와 원본 이동을 구성한다.

## 3. 파일에서 계산까지

1. 읽기·연결은 [공통 계약](contract-v5.ko.md)을 따른다. 기존 원본 파일을 열 때는 [modelWorkshop](../../../packages/engine/src/modeling/request.ts)과 현재 경로를 그대로 쓴다. `modeling.module` 단독 편집에서는 공개 정의를 검사할 수 있지만 조립을 표시하려면 명시된 루트가 필요하다.
2. `input`을 검사한 값에 연결한다. `let`은 `rows.letIn`, 필드는 `fields`와 `lookup`, 행은 `collection`으로 낮춘다. 함수의 자유 변수는 인수와 가져온 정의로만 채운다. 값의 단위·좌표계·행 상한을 검사한 뒤 기존 DSL의 `lambda`·`partial`·`invoke`를 적용할 수 있는 본문에는 그대로 쓴다. 원형·출력 같은 도메인 결과는 모델 연결기가 입출력 슬롯을 잇고 그 안의 수식만 Operation으로 보낸다. 새 산술 평가기를 만들지 않는다.
3. [내장 커널](../../../packages/engine/src/operation/kernels.ts)만 등록된 `compile`로 계산을 연결한다. `views`는 공유 최적화 결과다. 원본 위치는 함수 전개·인수 바인딩·정규화의 각 단계에서 앞선 위치 ID를 이어서 얻는다. 한 노드가 여러 호출을 대신하면 호출별 경로를 모두 보존한다. 출력 원소의 주소로부터 원본과 구체적인 입력까지 역추적한다.
4. 공용 솔리드의 `compose`는 옵션 값이 정해지면 v1 호출로 조립해 `compileModelSource`에 전달한다. 수치와 배치 행에는 기존 `length.operation@1`과 `part.instances@1`을 사용한다. 함수의 반환값을 전부 JSON 바인딩으로 전달해 타입 검사를 잃지 않게 상위 계층에서 검증을 끝낸다. `modelDefinitions`에 프로젝트별 실행 함수를 설치하지 않는다.
5. 한 번의 `execute`로 만든 전체 결과를 독립 기준으로 둔다. 연속 평가에서는 정적 계획을 재사용한다. [제한된 행 단위 증분 평가](../../../packages/engine/src/composition/materialized.ts)의 적용 범위 밖에서는 영향받은 계산만 다시 실행한다. 일반 입력에 `refresh`를 호출하면 어떤 곡면도 자동 증분화된다고 가정하지 않는다.

### 의존성과 캐시

| 구분 | 동일성 판단에 들어갈 값 | 바뀌면 할 일 |
| --- | --- | --- |
| 함수 계획 | 이름을 해석한 본문·의존 정의·타입·어휘 판과 연산 정책 | 영향받은 함수를 다시 연결한다. 주석·행 번호만 바뀌면 위치표를 갱신한다. |
| 원형 | 해당 정의와 실제로 읽는 지역 치수·단면·시드·품질·출력 정책 | 바뀐 섹션만 분할한다. 바닥의 `evaluateModelCandidate.next`는 마지막 성공한 후보에서만 이어 간다. |
| 배치 | 상위 변환, 개별 `site`의 위치·회전·배율과 배치 경로 | 기존 메시·정점·면 주소를 유지하고 행렬과 배치 정보만 교체한다. |
| 역할·선택 | 역할로의 분류, 마감 참조, 요소 경로·토폴로지와 출력 순서 | 외관 참조만 바뀌면 형상을 유지한다. 역할 분류가 바뀌면 해당 묶음을 다시 병합한다. 순서가 바뀌면 선택표도 재생성한다. |

**입력의 영향 범위와 이번 편집의 실제 계산량은 다르다.** 정적 분석은 조건 분기의 가능한 입력을 포함하되 레코드의 필드별·행별로 추적한다. 예를 들어 `sites`의 전륜 행은 고정된 `front`에, 후륜 행은 `rear`에 연결한다. 양쪽에 모든 행의 의존성을 붙이지 않는다. 어느 행에 영향을 줄지 확정할 수 없으면 보수적으로 다시 계산하고 최종 지역 값과 키가 같을 때만 메시를 공유한다. `flare`가 큰 아치에서만 효과를 내도 인스펙터에서 사라지지 않아야 한다.

각 실행은 `그룹 경로, 품질, 입력 경로, reuse/evaluate/place/rebind, 새 메시 수, 샘플 수, 바이트`를 남긴다. 형상이 같은지 검증하기 위해 매 프레임 전체 버퍼를 해시하지 않는다. 지문과 캐시 없는 재평가는 비교 시험에서만 수행한다. 해상도별로 마지막 확정 결과와 현재 드래그가 소유한 최근 미리보기를 구분한다. 전역에서 이전 차량 형태를 쌓아 두지 않는다.

## 4. 형상을 만드는 경로

### 표면과 원형

[분할 비교](verification/v5/design.ko.md)에서 72×30칸의 간단한 곡면은 직접 읽기 1.9407 ms, 전체 배열 2.6490 ms였다. **표면 한 장에 한 번 연결해 연 순수 질의**를 [sheetMesh](../../../packages/engine/src/geometry/tessellation/shapes.ts)의 표본 함수로 사용한다. 이 함수는 내부 어댑터만 만든다. 파일에는 형식이 검사된 `point` 식과 명시적 인수만 들어간다.

1. `compile`의 입력·자유 변수·어휘 검사와 오류 경로를 통과한 계획에서 내부 읽기 경로를 제공한다. [linkQuery](../../../packages/engine/src/composition/record-query.ts)의 읽기 전용 실행을 열어 고정 인수와 `u,v`만 바꾼다. 원시 YAML을 곧바로 `linkQuery`에 넘기지 않는다. 표본 하나마다 `compile`·`execute`·Zod 입력 파싱을 반복하지 않는다. 행 단위 검사는 표본의 좌표·유한성·출력 형식에 한정한다.
2. `C×R`칸은 `i=-1…C+1`, `j=-1…R+1`에서 행 우선으로 `P(i/C,j/R)`를 계산한다. 경계 고정이 필요한 함수만 내부에서 clamp를 선언한다. `flipU` 뒤에도 표시 UV는 `(i/C,j/R)`다. 법선은 `normalize(dv × du)`, 대각선·감김은 기존 분할기와 같다. 비유한 결과와 방향을 결정할 수 없는 퇴화는 위치와 표본 번호를 붙여 거절한다. 외부 평가 함수가 허용하지 않는 정의역을 임의로 연장하지 않는다.
3. [외판](../../../examples/procedural-modeling/pickup/body.ts)과 [도어 절곡](../../../examples/procedural-modeling/pickup/closures.ts)은 같은 폭·숄더 함수를 호출한다. 일반 미리보기는 8열·6행을 넘는 축만 `max(하한,round(0.4×칸 수))`로 줄인다. 문은 양 끝 절곡을 별도로 유지한다. 상세는 `6+24+6`열과 `30+6`행, 미리보기는 단면 인덱스 `[0,2,4,5]`를 이용한 `4+10+4`열과 `12+4`행이다. 두 격자 모두 정수 표본식으로 경계를 고정한다.
4. [캐빈](../../../examples/procedural-modeling/pickup/cab.ts)과 [와이퍼](../../../examples/procedural-modeling/pickup/fittings.ts)는 같은 앞유리 함수를 쓴다. 유리와 프레임의 오프셋을 분리하고 `±0.0001`에서 중앙 차분한 `dv × du`의 정규화 방향을 따른다. 단위 방향의 부호를 검사한다. `abs(dot)`만으로 통과시키지 않는다. 기준의 단위 변환과 벡터 연산 순서를 유지한다.
5. 부품 성격에 맞는 [Curve](../../../packages/engine/src/operation/curve.ts)·[Surface](../../../packages/engine/src/operation/surface.ts)·[수정](../../../packages/engine/src/operation/modifier.ts)·[분석](../../../packages/engine/src/operation/analysis.ts) 연산은 기존 호출을 사용한다. `surface.network@1`의 기존 연속성 판정은 해당 원본에서 유지한다. 식으로 정의된 표면을 강제로 재근사하지 않는다. 열린 판에서 부피·포함 판정을 실행하지 않는다.

### 제작과 배치

- [Press](../../../examples/procedural-modeling/pickup/forming.ts)의 `panel, pad, spin, pads`는 선언 모듈로 옮긴다. `geometry.roundOutline`은 기존 단면 연산을 쓴다. 판재의 주름은 0.65, 모서리 단계는 미리보기 2·상세 4, 미리보기 베벨은 0이다. `pad`의 반경·베벨이 모두 0이거나 미리보기 반경이 22 mm 이하면 상자를 사용한다. 관의 미리보기는 최대 5분할이다. 회전체는 주름 0.8, 기본 Z 회전 −π/2, 미리보기에서 24분할 이상이면 `ceil(n/8)×4`다. 이 수치들은 차량 모듈의 데이터다.
- `make`는 이미 [geometry](../../../packages/engine/src/operation/geometry.ts)와 [형상 공용 코드](../../../packages/engine/src/geometry/tessellation/meshes.ts)가 공유하는 분할기를 선택하는 출력 명세다. 편집용 Geometry가 필요한 구간에서만 코너 표현을 만든다. 원래 분할 결과를 표시할 때는 `indexed → materialize`로 되돌리지 않는다. 신규 수학 커널이나 두 번째 메시 생성기를 만들지 않는다.
- 같은 `emit` 원형에서 역할은 첫 출현 순서로, 각 역할 안의 요소는 선언 순서로 유지한다. 같은 크기의 모서리를 둥글게 처리하지 않은 블록만 같은 묶음 안에서 원시 상자를 공유한다. 명시한 회전이 없고 위치가 0인 단일 메시의 원본 버퍼를 유지하고 나머지는 기존 `mergeMeshes`로 병합한다. XYZ 오일러를 기존 [배치](../../../packages/engine/src/modeling/compile.ts)와 동일한 사원수로 변환한다. 엔진의 공용 계산으로 분리하고 단위·순서를 시험한다.
- 조립은 그룹 → 배치 행 → 마감 순으로 기록한다. 좌우 대칭은 배치의 X축 부호로 표현한다. 기하에 한 번 더 반사를 적용하지 않는다. 행렬식에 따른 감김·법선·접선 및 선택 광선을 모두 확인한다. [combineAssembly](../../../packages/engine/src/modeling/assembly.ts)는 앵커·강체 연결과 평행 원통 간격에 적용한다. 형상이 다른 간섭을 이 검사로 통과시키지 않는다.
- 한 `ModelArtifact` 안에서 `SolidPart`와 열린 출력의 메시 목록을 합친다. 기존 `mesh.vertices, mesh.faces`는 기준과 동일한 표시 요소 키를 보존한다. 원본 반복 키·면 소유자·삼각형 구간은 별도 표에 둔다. 정점·면 수가 같아도 반복 ID, 단면 표본 대응, 감김 또는 인덱스 연결이 바뀌면 토폴로지 판을 바꾼다. `liner`가 한 리브에서 두 구간으로 갈라지면 자동으로 둘 중 하나를 선택하지 않는다. 유일한 대응이 없으면 상위 부품과 사유를 표시한다.

## 5. 한 번의 편집 계약

### 요청과 후보

기존 [ModelRequest](../../../packages/engine/src/modeling/request.ts)의 `scope, edit, before, unit, affects, expectedFileRevision, contentId`를 유지한다. 프로젝트의 제어값 편집에서는 `edit.document`와 `edit.call`이 루트 ID, `edit.field`가 제어 ID다. `unit="data"`와 `before, edit.value = {value,unit}`로 표시 단위와 정확한 값을 보낸다. 단위 없는 입력은 내부의 `unit`에 문자열 `1`을 쓴다. 바깥쪽 `unit`은 `data`로 고정한다. `edit.revision`은 기준 문서 판이다. `affects`는 배치 주소의 정규 JSON 문자열을 정렬한 집합이다. `contentId`는 정의·잠금·어휘의 판, `expectedFileRevision`은 파일 호스트의 마지막 확인 판이다. 수신 측에서 이전 값·단위·실제 영향 집합을 다시 계산한다. 구형 요청 의미와 검사기는 그대로 둔다.

입력들의 일괄 편집은 같은 기준 리비전을 가리키며 중복 필드는 거절한다. 공유 함수·정의 변경은 입력 편집으로 위장하지 않는다. 별도의 `{scope,revision,expectedFileRevision,changes:[{path,beforeDigest,text}]}`를 검증하고, 바뀐 함수의 모든 호출과 파일 차이를 보여 준 뒤 새 계획으로 같은 후보 절차를 탄다. 이때 루트의 변경된 잠금 정보도 동일한 변경 세트에 포함한다.

**호스트와 문서 사이의 결합 규칙**은 다음과 같다. 모든 입력·상태·결과는 불변 스냅샷으로 전달한다.

- `stage(batch, intent) → Result<ProjectJob>`에서 `batch`는 비어 있지 않은 `ModelRequest` 목록이다. `intent`는 `{kind:"preview",drag}` 또는 `{kind:"detail",drag?}`다. `drag`는 세션 안에서 재사용하지 않는 양의 정수다. 유효한 미리보기만 다음 미리보기의 계산을 도울 수 있다. `detail`은 확정본 기준으로 검증한다. 같은 값으로 놓으면 미리보기만 철회한다.
- `stageSource(changeSet) → Promise<Result<ProjectJob>>`는 원문과 잠금이 함께 바뀌는 상세 요청이다. 비동기 읽기 전에 번호를 예약한다. 전이 의존성까지 다시 확인한 뒤에도 그 번호가 최신이어야 한다. 값 변경은 루트 값 구간의 교체 기록으로 보존한다. 매 포인터 이동마다 모든 파일을 다시 직렬화하거나 지문을 계산하지 않는다. 전달·저장 전에 확정한 변경을 적용해 다시 검증한다.
- `ProjectJob`은 기존 `ModelJob`의 `request, ticket, complete, cancel`을 따른다. `complete()`는 `Result<{kind,request,revision,evaluation}>`을 반환한다. `kind`는 `preview, committed, unchanged` 중 하나다. 미리보기와 무변경에서는 확정 리비전·평가 번호가 증가하지 않는다. 미리보기의 정체성은 `scope,drag,request`로 따로 확인한다. `undo(revision)`·`redo(revision)`는 상세 확정과 같은 결과를 반환한다.
- `present(target)`의 `submit`은 조립 전체와 취소 신호를 받아 기존 `ResourceLease<ModelArtifact>`와 `confirmed: Promise<number>`를 돌려준다. 확인된 `ModelFrame`에 미리보기일 때만 `{drag,request}`가 추가된다. `retain, invalidate, pick, dispose`는 현행 문서의 대여·장치·프레임 규약을 공유한다. `pick`에서 일반 메시의 결과에는 원형·배치·요소 경로가 포함된다.

| 사건 | 확인할 것 | 변경해도 되는 상태 |
| --- | --- | --- |
| 열기 | 읽기·연결·초기 조립·검사 전부 성공 | 새 세대의 확정본 0. 교체에 실패하면 이전 문서를 유지한다. |
| `stage` | 단일 요청 번호를 먼저 예약하고 기준 문서와 입력 스냅샷을 묶는다. | 후보 전용 입력, 계산 체인, 형상과 비교 치수, 배치·선택표, 예상 자원량만 바꾼다. |
| 미리보기 | 최신 드래그·세대·요청, 해상도와 전체 조립 검사 | 임시 화면과 그 화면의 읽기 전용 선택 정보만 바꾼다. 원본 저장과 이력 추가는 0건이다. |
| 놓기·직접 입력 | 상세 후보가 준비되어 있고 `scope, request, base, contentId`가 유효하다. 외부 입력이 있으면 승인한 동일 시점의 유효한 전체 입력도 확인한다. | `complete`의 Execution 확정 한 곳에서 원본·평가·캐시·비교 치수·바인딩을 교체하고 이력 한 건을 확정한다. |
| 실패·취소·오래된 완료 | 현재 후보만 오류를 보고한다. 중복 완료는 거절한다. | 후보 자원을 한 번 반납한다. 확정본·파일·이력은 그대로 둔다. 임시 화면이 떠 있으면 정상 상세본을 다시 표시한다. |
| 실행 취소·재실행 | 같은 문서의 성공한 원본 이력으로 다시 계산한다. | 성공하면 새 리비전으로 발행하고 이력 커서를 옮긴다. 실패하면 커서를 유지한다. |
| 종료·세대 변경 | 대기 중인 입력과 화면 제출을 취소한다. | 각 대여자가 반납한 뒤만 자원을 해제한다. 늦은 완료는 현 세대에 영향을 주지 않는다. |

[현행 조립](../../../examples/procedural-modeling/pickup/assembly.ts)은 바닥 문서를 먼저 확정한다. 새 경로에서는 [validateCandidate](../../../packages/engine/src/modeling/publication.ts)의 초기·편집·되돌리기 검사에 조립 검사를 연결한다. 이 함수의 `Result<void>`는 검사 결과만 담는다. 조립 데이터와 캐시는 요청별 후보가 소유한다. `openModelMaterializer`가 개별 성공 때 즉시 이전 캐시를 교체하므로 내부 `previous/next` 단계를 분리해 `prepare → commit/discard`로 쓴다. 기존 단일 호출 API는 성공 시 곧바로 확정하는 어댑터로 유지한다.

`commit`은 실패할 수 있는 계산이나 외부 쓰기를 호출하지 않는다. 모든 검사를 끝낸 불변 상태 참조를 한 번 교체한다. 현재 [ModelJob](../../../packages/engine/src/modeling/publication.ts)이 성공 뒤에도 정리를 호출하는 점에 맞춰 채택한 자원을 먼저 확정본으로 이전한다. 취소·완료·예외·폐기에서 반납이 겹쳐도 이전한 버퍼는 해제되지 않아야 한다. 후보를 만드는 도중 다른 요청이 들어오면 이전 후보가 새 캐시의 기준이 되지 않는다.

### 화면과 조작

[편집 입력](../../../examples/procedural-modeling/pickup/edits.ts), [최근 입력 큐](../../../examples/procedural-modeling/pickup/queue.ts)와 [이력](../../../packages/editor/src/model/history.ts)을 활용한다. 슬라이더를 잡은 때의 확정값을 기준으로 중간값을 합친다. 누름과 놓기의 값이 같거나 Esc로 취소하면 이력 0건이다. `finish`가 호출된 직후 이력을 쓰지 않고 상세 후보가 채택될 때 기록한다. 기존 이력의 64건 상한을 유지하며 모듈 변경은 변경 원문을 참조하는 판과 루트 값만 저장한다. 외부 변경을 덮어쓰는 과거 파일 쓰기를 재실행하지 않는다.

- 문서 판, 평가 요청 번호, `displayRevision`, 장치 세대, 파일 판을 독립 추적한다. `present`는 품질 전환마다 새 `displayRevision`을 받고 `artifact.revision`이 정확히 일치해야 한다. 제출 완료와 실제 프레임 확인을 나눈다. 보이는 화면과 선택표는 확인 후 함께 교체한다. 같은 평가에서 상세가 확인되면 뒤늦은 미리보기를 거절한다.
- 미리보기 토큰에는 드래그 ID와 후보 번호를 포함한다. 미리보기 선택은 확인한 해당 후보만 참조하며 영속 편집의 근거로 쓸 때는 상세에서 다시 선택한다. 같은 세대·화면·평가인지 확인한 뒤 [pickModelFace](../../../packages/engine/src/modeling/artifact.ts)를 호출한다. 솔리드는 기존 `owner.solid.faces`, 일반 메시는 출력의 소유자·면 키 표를 확인한다. 투과 선택은 [기존 광선 규칙](../../../examples/procedural-modeling/rally/picking.ts)을 유지한다.
- 장치가 사라지면 `invalidate`로 그 세대의 표시와 선택을 거절한다. 성공한 CPU 편집을 롤백하지 않는다. 화면 갱신 실패·저장 실패를 구별해 표시한다. 에디터와 앱이 같은 `ProjectPlan`을 쓰더라도 `ProjectDocument`는 각각 연다. 장치별 리소스나 이력 스택을 전역 공유하지 않는다.

## 6. 편집본을 파일로 확정하는 절차

### 내용 판과 저장 판

재현에 쓰는 **내용 판**은 [전달본](contract-v5.ko.md)의 바이트로 정한다. 편집 요청의 `contentId`는 같은 규칙으로 정렬한 `{library,lock}`의 지문이다. 루트 입력을 바꿔도 설치된 정의와 모듈 구성은 그대로다. 루트 내 함수 호출과 식의 변경은 문서 리비전과 전체 내용 판으로 검출한다. 파일을 교체할 권한은 **저장 판**에 묶는다. 저장 판은 호스트가 읽어 둔 루트와 모든 전이 의존성의 정규 경로·파일 정체성·내용 지문·세대에 대응하는 불투명한 값이다. 똑같은 바이트로 교체된 다른 파일도 충돌로 친다.

1. `save(revision, expectedFileRevision, write)`는 표시 중인 프레임과 별개로 해당 리비전의 확정 원본만 받는다. 한 문서에서 동시 저장은 한 건이다. 대상 판의 원본 구간 교체 기록을 한 번만 반영하고 다시 읽어 잠금·타입·위치와 편집 결과를 검증한다. 모듈 변경은 해당 모듈과 루트 잠금표를 함께 만든다. 전달본은 내부 원본을 고친 뒤 하나로 다시 묶는다.
2. 호스트는 변경 대상과 읽었던 의존성을 모두 포함해 조건부 교체를 준비한다. 원본의 삭제·대체·이동·잠금 불일치를 확인한다. [현행 guard](../../../packages/engine/src/modeling/publication.ts)로 세대·현재 리비전·저장 판을 교체 직전에 다시 확인한다. 파일 감시 알림은 조기 경고에만 쓴다. 읽기와 쓰기 사이의 변경까지 막는 조건부 갱신이 있어야 원본을 교체한다.
3. 입력값만 바꾸면 루트 하나를 교체한다. 여러 원본은 호스트의 원자적 묶음 쓰기나 **불변 세대 디렉터리와 진입점 한 개**를 쓴다. 후자의 물리적 진입점은 호스트가 관리한다. 논리 경로와 묶음에는 세대 이름을 넣지 않는다. 새 세대는 모든 쓰기·동기화·재독·검증이 끝난 뒤에만 이전 판을 조건으로 가리키게 한다. 독자는 열기 시 고정한 한 세대에서만 읽는다.
4. 교체 전 중단하면 이전 세대, 교체 후에는 완전한 새 세대가 보인다. 교체 결과를 받기 전에 중단하면 두 판의 지문과 호스트의 기록으로 재개 때 판정한다. 미참조 임시 세대만 정리한다. 이 보장이 없으면 원본 여러 개를 순서대로 덮어쓰지 않는다. 확정한 문서를 **새 경로의 단일 전달본**으로 내보내고 기존 저장 판과 미저장 표시를 유지한다.
5. 성공 영수증은 요청한 리비전에만 귀속한다. 대기 중 다음 편집이 채택되었으면 그 편집은 여전히 미저장 상태다. 충돌·권한·용량 오류는 메모리의 정상 편집을 보존한다. 바뀐 경로, 두 판, 영향 부품과 다시 열기·별도 내보내기 선택을 제공한다. 충돌 뒤 자동으로 덮어쓰지 않는다.

### 세 호스트가 만나는 지점

| 호스트 | 사용할 경로 | 요구 동작 |
| --- | --- | --- |
| CLI | [model](../../../packages/cli/src/model.ts)의 `inspect`·`edit`와 [문서 쓰기](../../../packages/cli/src/documents.ts) | 태그로 기존 문서와 프로젝트를 구별한다. `inspect`는 입력·원본·영향·한도·판을 포함한다. `edit --dry-run`은 같은 후보를 검사해 차이만 반환한다. 적용에는 `--expected-revision`을 확인한다. 새 `pack`은 검사한 원본을 단일 파일로 내보낸다. |
| 에디터 | [ProjectHost](../../../packages/editor/src/host/project-host.ts)의 `list/read/watch/write`와 인스펙터 | 현재 파일 포트 위에 전체 읽기 집합의 조건부 저장 능력을 별도 협상한다. `publish-library`를 프로젝트 저장으로 간주하지 않는다. 선택한 면에서 반복 키와 함수 정의·호출·실제 입력으로 이동한다. |
| 독립 앱 | [파일 열기와 저장](../../../examples/procedural-modeling/pickup/project.tsx), [독립 배포](../../../examples/procedural-modeling/pickup/standalone.mjs) | 번들에 들어가는 기본 차량도 같은 전달본이다. 브라우저 단독 실행에서는 파일로 내보내고 새 보관 키를 쓴다. 다른 출처와 세션의 저장 공간을 가정하지 않는다. |

마감은 역할 참조를 통해 기존 렌더링 경로에 연결한다. 모델이 카메라, 조명, 반사 또는 톤매핑 값을 바꾸지 않는다. 중립 마감에서 형상과 방향을 먼저 대조한다. 선택한 마감 라이브러리가 없으면 누락된 역할을 진단하고 사용자가 선택한 무광 검사만 허용한다. 정상 마감 재생 판정은 유보한다.

### 구형 파일의 이관

[기존 values 검사](../../../examples/procedural-modeling/pickup/source.ts)를 이관 경계에서 재현한다. `modeling.source@1`, `talus`, `talus@1`, m·rad, 시드 42, 프로그램 1, `talus.pickup@1` 한 호출과 `id=deck` 및 17개 값, 출력 `[deck]`을 엄격히 검사한다. 이 값에는 정의의 `talus/double-cab/1` 내용 ID나 앱 소스가 없다. 옛 버전을 추정해서 연결하지 않는다.

**명시적으로 선택한 `6493ad43` 대응 템플릿**만 허용한다. 이관 도구가 신뢰한 템플릿 ID·내용 지문과 구형 원본 지문, 대응한 필드, 불일치와 두 결과의 차이를 외부 보고서에 남긴다. 불일치가 있으면 쓰기 전에 멈춘다. 입력만 옮긴 뒤 새 경로에 저장하고 빈 프로세스에서 다시 연다. 원본·`everlight.pickup.document.1`을 건드리지 않는다. 템플릿과 임의의 TypeScript를 기본 로더에서 실행하지 않는다. 이관한 전달본은 템플릿 없는 표준 환경에서 계속 고칠 수 있어야 한다.

## 7. 다음 판정

[단계별 인수 시험과 04·05 요청](acceptance-v5.ko.md)에 구현 순서와 중단 조건을 고정했다. 핵심 선택을 바꿔야 할 때는 같은 입력·품질·계측 경계에서 재현한 반례, 영향을 받는 계약과 회귀 시험을 먼저 남긴다. 02의 CPU 관찰만으로 차량 전체의 선언형 실행 속도와 실기 품질을 판정할 수 없다.
