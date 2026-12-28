# 모션·리깅·형상 변형 · Motion, Rigging & Deformation

[피처 목록](../README.md) · [설계 근거](analysis.ko.md) · [패키지](packages.ko.md) · [함수 사전](catalog.ko.md) · [예제 월드 상세 기획](demo-world.ko.md) · [설계 사례 12개](demos.ko.md) · [검증과 진행](verification.ko.md) · [결정 이력](../../records/history.ko.md#모션리깅형상-변형)

[예제 열기와 조작](../../../examples/motion-deformation/README.md) · [예제 03 통합 구현과 실기](demo-world-03.ko.md)

**엔진 04 Persistent · 2026-12-27 · 미완료** · [CPU 개선 채택](performance.ko.md#cpu) · [두 API의 전송량과 시간](performance.ko.md#results) · [실기 54번째 중단](performance.ko.md#stop) · [03 구현 범위와 인수 근거](progress.ko.md)

한 사람이 상자를 들어 움직이는 갑판 위의 로봇에게 넘긴다. 사람의 두 손은 한 몸의 균형을 지켜야 하고, 로봇은 다른 관절 구조와 힘의 한도를 갖는다. 상자의 손잡이는 양쪽이 함께 읽지만 상자 위치를 두 번 확정할 수 없다. 배가 기울면 상자에 남은 손과 갑판에 남은 발이 각각 다른 기준에서 움직인다. 바람에는 옷·머리카락·깃발이 함께 반응한다.

**이 피처가 다루는 단위는 움직이는 대상과 그 관계다.** 사람이 없어도 로봇·기계·식물에 쓸 수 있다. 골격이 없어도 구부러지는 표면과 천을 다룬다. 재생할 클립이 없어도 목적지·접촉 계획·관절 제한에서 보행을 만들 수 있다.

### 03 Ultra 통합 구현 요청

> 이 확장 설계와 [기존 A~G](../character-animation/contract-verification.ko.md)를 함께 기준으로 [P0~P4](verification.ko.md#phases) 전체를 한 번의 03 Ultra로 구현하세요. 현행 코드와 검산 자료를 대조하고 첫 미완료 경계부터 독립 작업을 나눠 진행하세요. 패키지의 실제 공개 함수·조합·계산 구현·위임을 사전의 원문 행과 연결하고 각 단계에서 정상·실패·회귀를 시험한 뒤 다음 단계로 이어 가세요. 절차적 모델링 원본, 외부 파일, 상태와 권한, 도구, 두 장치의 실제 표시까지 연결하세요. 실기 보호와 데모 선행 조건을 유지하고 A~U별 판·명령·결과·미실행·재개 위치를 남기세요. 막힌 범위만 분리하고 필수 증거가 빠지면 전체 완료로 처리하지 마세요.

### 무엇을 먼저 읽을까

| 질문 | 문서 |
| --- | --- |
| 기존 엔진에서 어디까지 해결되는가 | [두 첨부와 소스, 기술 원자료 대조](analysis.ko.md) |
| 첨부에서 보았던 기술을 어떤 함수로 만드는가 | [기술 135개와 우선순위·상위 조합 대응표](trace.ko.md) |
| 무엇을 함께 배포하고 따로 설치하는가 | [선택 설치 후보 28개와 엔진 하위 모듈 9개](packages.ko.md) |
| 제시한 함수는 무엇을 받고 무엇을 돌려주는가 | [37개 영역·628행 사전과 예시 이름 대조](catalog.ko.md) |
| 어떤 순서로 계산하고 어디서 실패하는가 | [원본·리그·시각·변형·피드백 계약](semantics.ko.md) |
| 두 문서에서 더 넓힐 부분은 무엇인가 | [성장과 파괴, 캡처와 교환, 공동 조작, 모션 생성과 학습](extensions.ko.md) |
| 에디터에서 어떤 장치를 직접 만져 볼 수 있는가 | [예제 프로젝트 진입과 일곱 구역](demo-world.ko.md#map) · [조립대에서 재사용](demo-world.ko.md#z07) · [원본 수정과 재실행](demo-world.ko.md#edit) |
| 완성되면 무엇을 볼 수 있는가 | [숲·거미·여행자와 9개 대조 사례](demos.ko.md) |
| 모션 기술 데모를 무엇으로 판단하는가 | [실패 원인과 검증의 한계](one-beat-ahead-retrospective.ko.md) · [다음 예제에서 먼저 볼 것](one-beat-ahead-retrospective.ko.md#review) |
| 다른 사람이 결과를 재현할 수 있는가 | [인수 조건·검산 명령·04와 05 요청](verification.ko.md) |

<a id="composition"></a>

## 1. 일곱 가지 합성 규칙

| 축 | 다시 조립할 수 있는 결과 | 관계가 끊기는 지점 |
| --- | --- | --- |
| 골격 | 같은 공간의 조각을 조립하고 역할·소켓을 붙인 새 골격 | 부모나 기준축을 바꾸면 영향을 받는 바인딩과 자세를 다시 연결한다. |
| 자세 | 완전한 로컬 자세에 패치·변화량·해결된 보정을 적용한 로컬 자세 | `forward` 뒤에는 누적 자세다. 다시 편집할 때는 명시적으로 로컬로 복원한다. |
| 모션 | 시각을 바꾸거나 여러 움직임을 섞어 새 시각 함수 생성 | 표본을 읽는 것과 재생 구간을 통과해 사건을 확정하는 일을 구분한다. |
| 제약 | 목표·허용 범위·관계의 목록을 결합한 문제 | 같은 관절을 따로 덮어쓰지 않는다. 공유 변수를 가진 문제는 한 번에 푼다. |
| 형상 변형 | 같은 원본 키를 갖는 다음 단계의 형상 | 위상이 바뀌면 대응표와 새 원본 판을 요구한다. |
| 장 | 위치와 시각을 입력으로 받는 새 장 | 풍속에서 힘·길이·각도로 가는 물리적 또는 작품별 변환은 소비자가 선언한다. |
| 해결기 | 문제와 방법에서 얻은 해·잔차·상태 후보 | 가능한 해를 찾는 것과 그 결과를 월드에 확정하는 일은 별도다. |

`Skeleton → Pose → Geometry`는 이 관계 중 한 경로다. 아래 세 갈래에서는 필요한 출력부터 따라가며 관련된 작업만 고른다.

```mermaid
flowchart LR
  I["의도 · 조작 · 관측"] --> T["궤적 · 검색 · 생성"]
  C["클립 · 캡처 · 신호"] --> P["로컬 자세"]
  T --> P
  T --> M["이동 요청"]
  M --> W["충돌과 배치 후보"]
  W --> Q["접촉과 제약 문제"]
  P --> Q
  Q --> S["선택한 해결기"]
  S --> G["관절과 소켓"]
  G --> L["등불 · 도구 · 손잡이"]
  G --> D["스킨 · 보정 · 표면"]
  B["모델링 · 외부 자산"] --> D
  F["바람 · 장"] --> V["천 · 가닥 · 후속 변위"]
  D --> V
  B --> V
  V --> R["경계 · 선택 · 뷰별 표시"]
  S --> E["게임 확정과 사건"]
  W --> E
```

그림은 선택 가능한 의존 관계다. 게임에 필요한 표면은 확정 전에 검사하고 표시 전용 연산은 확정본만 읽는다. 물리가 몸을 주도하면 `이동 요청 → 배치` 부분을 목표와 구동기·적분으로 교체한다. 앞 틱의 상태는 시계를 가진 데이터 입력이다. 임의의 그래프 순환으로 피드백을 만들지 않는다.

<a id="foot"></a>

## 2. 발 고정을 만든 뒤 다른 작품에서 바꾸는 법

발 고정은 한 장면에서 만든 기능을 다른 장면에 다시 쓸 수 있는지 확인하기 좋은 사례다. 고정 지면은 기존 `readSurface`를 제공하고 움직이는 갑판은 `geometry.raycast`로 면과 지지체의 판을 제공한다. 두 경로 모두 표면의 위치·법선·유효 시간과 로컬 부착점을 건넨다.

```ts
// 03 제안 문법. 작성 시 호출이 생성하는 값은 참조 가능한 선언이다.
const target = contact.project('sole', predictedFoot, support)
const lock = contact.lock('plant', target, supportOwner)
const position = constraint.position('position', footPoint, lock.point)
const level = constraint.rotation('level', ankle, soleOrientation)
const rules = compose(position, level, jointLimits)
const problem = kinematics.fullBody('legs', mobileAxes, rules, bounds)
const ready = solver.initial('start', walk, problem)
const solved = solver.solve('feet', method, ready)
const sockets = pose.forward('placed', solved.value)
```

`support`·`supportOwner`·`soleOrientation`는 같은 지면 표본에서 나온다. `rig.footPlant`는 앞 네 줄의 조합을 `defineFeature`로 등록한 레시피다. 여러 발이 있으면 각자 범위 아래에서 이를 전개하고 문제 하나에 조건을 모은다. 발판 공급자만 바꾸거나, 발을 그리퍼로 바꾸거나, 한 팔의 독립 사슬에만 해석적 방법을 지정할 수 있다. 손·발의 일부만 그려도 필수 접촉과 게임 사건은 유지한다.

**재사용의 기준**. 새 기능을 다른 작성 함수로 표현할 수 있으면 이름 있는 조합으로 둔다. 해결 방법의 차이는 커널로, 갱신 빈도와 묶음 처리의 차이는 실행 계획으로 둔다. 새 정보가 사라지는 경우에만 기본 자료를 늘린다. 예를 들어 부분 자세에서 ‘값 0’과 ‘값 없음’, 가중치에서 ‘점 키’와 ‘표시 코너’, 전달에서 ‘관절 역할’과 ‘배열 행’은 별도 정보다. [기본 연산의 일곱 기준](../../../rules/constitution/README.md#51-기본-연산의-설계-원칙)과 [실행의 독립성](../../../rules/constitution/README.md#142-실행의-독립성과-합성-composable-execution)을 적용한다.

## 3. 이전 계약과 새 범위

[캐릭터 5순위 원안](../character-animation/proposal.ko.md) → [제안서 v2](../character-animation/proposal-v2.ko.md) → [01 Ultra 분석](../character-animation/analysis.ko.md) → [기반 경로 02](../character-animation/contract.ko.md)는 기존 위치에 보존한다. **현재 피처의 시작점은 이 문서다.** 이전 제안에서 후속으로 뒀던 리타기팅·동작 검색·물리 인형·고급 가중치는 확장 설계의 필수 시험으로 옮겼다. Graphics 5순위의 통합 책임은 유지한다.

| 이어받는 계약 | 확장 후 의미 |
| --- | --- |
| [원본과 공개 출력](../character-animation/contract-source.ko.md) | `animation.source`와 `program.version=1`을 유지한다. 선택 패키지가 제공한 새 호출은 등록한 정확한 판으로 해석한다. |
| [골격·자세](../character-animation/contract-pose.ko.md) | 두 마디 해와 로컬 자세를 보존한다. 다중 목표·전신·동역학은 문제와 방법을 명시한다. |
| [형상·바인딩](../character-animation/contract-geometry.ko.md) | 기본 `deform.skin@1`은 LBS다. 사전의 `method`를 직접 받는 호출은 `deform.skin@2`로 분리한다. 기존 문서의 결과를 바꾸지 않는다. |
| [실행](../character-animation/contract-execution.ko.md) | 기존 세대·표식·확정 규칙을 리그, 움직이는 발판, 제어권과 모델 응답에 적용한다. |
| [표시](../character-animation/contract-rendering.ko.md) | 두 장치에서 현재·직전 표면과 그림자·모션을 대조한다. 새 변형의 CPU 기준이 먼저이며 강제한 GPU 경로의 결측은 별도 실패다. |
| [절차적 모델링](../procedural-modeling/development.ko.md#p4-고급-형상) | 형상 편집과 시간 표본을 구분하고 성장·파괴는 새 위상과 상태 전이로 확장한다. |

### 현재 상태

P0~P4의 실제 선언과 설치본을 연결했다. [함수별 시험표](acceptance.tsv)는 원문 628행을 소스와 설치본에서 실행한 근거다. [장치 기록](gpu-evidence.json)은 두 API의 세 뷰 모션, 분할 그림자, 절차적 식물의 선택 결과를 담는다. [03 통합 기록](progress.ko.md)에서 적용 범위와 재현 명령을 확인할 수 있다. 후보 시그니처와 실제 호출법이 다를 때는 배포 타입과 해당 시험을 따른다. WebGL 2의 [장치 경과 시간](progress.ko.md#timing)은 유효 1/71로 성능 판정에 사용할 수 없다. 이 결과로 04의 성능 채택이나 05의 독립 검증을 완료 처리하지 않는다.
