# 캐릭터와 애니메이션 · 01 Ultra 전체 시스템 분석

[피처 목록](../README.md) · [제안서 v2](proposal-v2.ko.md) · [원안](proposal.ko.md) · [절차적 모델링](../procedural-modeling/development.ko.md) · [02에서 결정할 사항](#next) · [재현](#evidence)

**2026-12-27 · 01 분석 완료 · 02 통합 설계 전**

**여행자의 팔과 바람에 휘는 줄기에 같은 골격 계산과 가중치 연산을 쓸 수 있다.** 식물의 풍속을 기존 함수로 관절 회전과 세 점의 좌표로 바꾸고, 같은 점과 관절 영향을 가진 외부 스킨의 독립 계산과 비교했다. 두 팔레트 순서에서 36회 모두 위치 차이가 `10⁻⁶ m` 미만이었다. 손잡이의 XYZ도 기존 두 마디 해법에 넣으면 요청과 손목 사이의 오차를 정확히 구할 수 있었다. 두 실험 모두 시험 코드가 단계 사이를 연결했다.

가장 먼저 풀 문제는 **다음 함수가 입력의 의미를 구별할 수 있게 하는 것**이다. 같은 수 5가 높이여도 풍속처럼 45°를 만들었다. 구운 메시가 완전히 같은 두 표면도 한쪽은 이어지고 다른 쪽은 갈라져야 했다. 뷰가 프레임을 건너뛰면 카메라 이력은 유효해도 그때 보인 정점의 위치를 잃었다. 각각 단위, 원본 정점 관계, 뷰가 수락한 표본이 사라진 지점이다.

| 우선 읽을 근거 | 01에서 얻은 결과 | 02에서 필요한 판단 |
| --- | --- | --- |
| [선언 합성](#composition) | 제안 JSON의 다섯 호출을 기존 라이브러리로 전개했다. 로컬 자세를 최종 자세 자리에 꽂아도 정렬은 성공했다. | 조각의 공개 출력, 공간, 원본 위치와 버전을 누가 검사하는가 |
| [골격·자세·목표](rig-analysis.ko.md) | 기존 공개 FK와 내부 IK를 재사용했다. 구동축 하나로 목표를 대신하면 5 m 요청에서 잔차 1 m가 사라졌다. | 관절별 로컬 자세, 외부 입력과 제약 결과를 어떻게 다시 합성하는가 |
| [가져오기·바인딩](import-analysis.ko.md) | 같은 GLB에서 정적 생략 진단과 독립적인 동적 결과를 분리했다. 메시 노드만 이동해도 정적 위치와 스킨 위치가 갈렸다. | 어떤 단계에서 원본 계층·역바인드·모프를 보존하는가 |
| [모델링·가중치](modeling-analysis.ko.md) | 가중치 검사·보간·바람 연산은 기존 함수로 구성했다. 펼친 정점만으로 UV 이음새와 분리된 부품을 구별할 수 없었다. | 편집과 표시를 거쳐 누가 원본 대응을 유지하는가 |
| [실행·사건](#execution) | 주기가 있는 작업끼리 `same`을 연결했다. 재시도·복원과 이전 세대 완료를 격리했다. | 입력 시점, 이동 권한과 게시 책임을 어떻게 나누는가 |
| [표면·이력](rendering-analysis.ko.md) | 두 기록 장치에서 뷰 A만 본 위치가 B와 C의 이전 위치에도 들어갔다. | 월드가 공유할 자료, 뷰가 따로 보유할 자료와 장치별 한도는 무엇인가 |

## 여행자와 식물이 공유하는 계산

아래는 [v2가 제안한 흐름](proposal-v2.ko.md#deformation)이다. 두 작품은 자세를 만드는 입력과 기준 형상을 얻는 방법이 다르다. 손목이나 마디에 물건을 붙이는 작업과 표면 전체를 움직이는 작업은 같은 관절 변환에서 갈라진다.

```text
여행자   보행 + 팔 동작 + 손잡이 → 로컬 자세와 목표
식물     바람 + 마디별 휨       → 로컬 자세

골격 + 로컬 자세 + 목표 → FK와 제약 → 관절 변환
                                      ├─ 부착점 → 등불 · 잎
                                      └─ 스키닝 ← 바인딩 + 모프를 적용한 기준 형상
                                            ↓
                                         후속 변위 → 표면과 경계
```

| 합성 결과 | 현행 연산으로 확인한 범위 | 합성을 이어 가려면 보존할 정보 |
| --- | --- | --- |
| Skeleton → Skeleton | [조각 결합](../../../packages/engine/src/animation/joint.ts)과 [부모 우선 계산](../../../packages/engine/src/animation/skeleton.ts#L85)이 부모를 나중에 받아도 같은 관절별 결과를 냈다. | 반복한 팔·가지의 호출 경로와 관절 키, 외부 노드 인덱스, 부모 우선 행, 스킨별 팔레트 행을 구분한다. 정렬 순번이나 이름을 영구 키로 쓰면 교체 시 연결이 바뀐다. |
| Pose → Pose | [R1~R4](rig-analysis.ko.md#조각에서-자세까지)에서 수치 혼합, 가산, 클립 표본과 FK를 재사용했다. 하나의 구동값을 쓰는 두 관절은 함께 움직였다. | 로컬 변환과 부모가 누적된 결과를 구분한다. 생략한 성분, 레이어 기준과 마스크, 회전의 곱 순서가 필요하다. 해결 뒤 어깨가 바뀌면 손목 접촉도 다시 검사할 수 있어야 한다. |
| Geometry → Geometry | [D1~D5](modeling-analysis.ko.md)에서 행 집계로 영향 검증·보간과 특정 점의 가중합을 계산했다. [외부 대조군](import-analysis.ko.md)도 같은 기댓값을 냈다. | 형상·골격·바인드 기준의 키와 판, 입력과 출력의 공간, 바뀐 속성과 경계를 남긴다. 변형 후에도 다음 변형과 선택이 같은 점을 찾을 수 있어야 한다. |

[현재 RigBinding](../../../packages/engine/src/animation/rig.ts#L116)이 연결하는 대상은 구동 채널과 관절의 사용 위치다. 정점별 영향과 역바인드는 형상마다 달라진다. 몸과 외투는 한 자세를 읽어도 바인딩은 둘이고, 등불은 손목 변환 하나면 된다. 같은 원형에서 자란 두 식물은 바람이 다르면 자세가 달라진다. 공유 범위는 이 차이를 기준으로 판단해야 한다.

또한 [골격의 기본 자세](../../../packages/engine/src/animation/skeleton.ts#L188)는 구동값을 0으로 둔 결과다. 특정 형상을 관절에 연결한 시점의 자세나 클립의 첫 키와 같다는 보장은 없다. 절차적 모델이 기본 자세에서 만들어졌다면 그 사실을 선언할 수 있고, 파일에 역바인드가 있으면 그 관계를 사용한다. 기본 자세와 바인드 기준을 따로 두면 골격을 다시 만들지 않고 장비만 교체할 수 있다.

<a id="composition"></a>

## 선언에서 재사용할 것

[제안 JSON](proposal-v2.ko.md#source)을 문서에서 직접 읽었다. [A1~A3](composition.probe.mts#L91)의 등록 이름은 실험용이다. `plant.chain@1`만 실제 두 관절 골격을 만들고 나머지 네 조각은 엄격하게 검사한 인수와 종류를 반환한다. 이 범위에서 전개와 연결을 따로 관찰했다.

1. **작성과 저장.** [defineFeature·compose](../../../packages/engine/src/composition/dsl.ts#L54), [pipe](../../../packages/engine/src/result.ts#L112), [라이브러리](../../../packages/engine/src/composition/library.ts#L163)로 직접 만든 골격과 문서의 첫 조각이 같았다. 전개한 조각을 다시 묶은 레시피도 같은 목록을 냈다. [JSON·YAML](../../../packages/engine/src/authoring.ts)로 전체 자료를 왕복했다. 전체 `animation.source`를 바로 전개하면 실패하고 `program`만 넘기면 성공한다. 외부 입력과 공개 출력은 별도 해석이 필요하다.
2. **의존성.** 시험에서 참조를 찾아 만든 간선 표에 [executionOrder](../../../packages/engine/src/composition/graph.ts#L8)를 적용했다. 원순서는 `axis → bent → binding → placed → flex`, 역순 입력은 `axis → binding → bent → placed → flex`였다. 두 결과의 키별 선언과 간선은 같다. 독립 호출 간의 순서를 캐시 키나 의미로 삼으면 안 된다. 관절의 변환 열, 레이어·변형 순서는 결과를 바꾸므로 그대로 보존한다.
3. **실패 위치.** `segments = 0`은 `compose[0].options.segments`에서 실패했다. 없는 생산자와 자기 순환은 그래프가 거절했다. 반면 동일 호출을 복제하면 전개한 6개가 Map에서 5개로 줄었다. 중복은 Map 구성 전에 찾아야 한다. `flex.pose`를 `placed.resolved`에서 `bent.local`로 바꿔도 전개와 정렬은 모두 성공했다. 전개 콜백의 원본 인덱스를 사용한 시험 쪽 검사만 `program.compose[4].options.pose.output`을 찾았다. 역순이면 0번이다.
4. **조회와 도구.** [declares·refersTo·symbols](../../../packages/engine/src/composition/symbols.ts)는 호출 ID와 참조 역할을 `search`와 `catalog`의 입력 스키마에 남겼다. [기존 스키마 등록](../../../packages/engine/src/schemas/index.ts#L148)에는 트랙·클립·트리·재생기·골격·리그가 있다. 새 출력의 공간·골격·판과 공개 여부를 입력 메타데이터만으로 판단할 수 없다. [게임의 원본 추적](../../../packages/engine/src/composition/library.ts#L99)은 엔티티·시스템에 맞춰져 있다. 원본 호출에서 관절·정점 진단까지 이어지는 경로를 같은 방식으로 검토한다.
5. **수치 입력.** [D5의 바람 표본](modeling-analysis.ko.md#식물을-바람에-구부리는-최소-경로)은 `sampleField`가 숫자를 내보낸 뒤 단위 차이를 잃었다. 그 전에 [checkConnection](../../../packages/engine/src/composition/ports.ts#L46)에 풍속 0~10 m/s, Ground, 2 Hz를 양쪽에 선언하면 성공했다. 한쪽만 m, Body, 1 Hz로 바꾼 세 경우는 각각 단위·공간·시계에서 거절됐다. 이 검사를 재사용하려면 실제 필드의 선언에서 포트를 만들어야 한다. 시험은 포트를 직접 공급했다.

따라서 작성에 쓴 함수는 호스트에 두고, 문서에는 등록한 호출과 데이터, 연결의 근거를 남기는 방식이 가능하다. [Operation](../../../packages/engine/src/operation/plan.ts)으로 수치·행 식을 처리하고, 회전·관절·형상처럼 별도 의미가 필요한 지점에만 연산을 추가하는 방향이 타당하다. 예를 들어 같은 끝 방향인 −170°와 +190°를 +170°에서 출발한 스칼라 트랙에 넣으면 중간 손목 X가 각각 +1 m와 −1 m다. 바퀴의 누적 각도와 관절의 최단호를 같은 규칙으로 처리할 수 없다.

## 절차적 모델링과 어디서 만나는가

[모델링 P0~P4](../procedural-modeling/development.ko.md#공통-구현-경계)는 구현 전 계획이다. [현행 모델링 API](../../../packages/engine/src/modeling/index.ts)는 부품과 정적 표면을 다룬다. P4의 완료를 기다리지 않고도 두 관절과 지정한 원본 점으로 바인딩 계산을 검증할 수 있다. 다만 편집 후에 같은 점을 다시 찾는 문제는 모델링과 함께 풀어야 한다.

| 시점 | 제작자가 알고 있는 정보 | 애니메이션과 공유할 이유 |
| --- | --- | --- |
| [P0 원본과 조회](../procedural-modeling/development.ko.md#p0-원본과-조회) | 어느 호출의 어느 출력인지, 같은 원형의 어느 배치인지 | 식물의 마디 길이와 부모를 한 번 선언해 형상과 관절을 함께 만든다. 외부 자산에서는 자산 판과 노드·도형 인덱스가 이에 대응한다. |
| [P1 형상 변경](../procedural-modeling/development.ko.md#p1-형상-변경과-조립) | 살아남은 점, 새 점의 부모와 보간 비율 | [D3](modeling.probe.mts#L102)에서 새 점의 영향은 (0.875, 0.125)다. 부모 하나를 빼면 합이 0.75다. 이때 재정규화하면 누락이 가려진다. 부모·모프·필수 속성의 유효성을 먼저 확인한다. |
| [P2 표면](../procedural-modeling/development.ko.md#p2-디테일과-표면)과 [P3 배포](../procedural-modeling/development.ko.md#p3-제작과-배포) | 원본 점과 코너, UV·법선 이음새, 표시 삼각형과 LOD | [D4](modeling.probe.mts#L128)에서 구운 결과가 같은 코너 둘이 한 경우에는 모두 (1,0)에 남고 다른 경우에는 하나가 (0,1)로 움직였다. 정적 베이크 전에 이 관계를 보관해야 스키닝과 피킹이 같은 점을 찾는다. |
| [P4-C~E 조각과 바람](../procedural-modeling/development.ko.md#L123) | 국부 편집 범위, 마디 양끝과 비율 `u`, 배치별 바람 | 생성 시 `(1−u,u)`를 만들고 고정한 수동 목록과 구분한다. 풍속만 변할 때는 기준 형상을 재사용한다. 위치를 편집하면 위치 의존 가중치와 이웃 법선, 관절 기준까지 바뀌면 역바인드도 재검토한다. |

[가중치 검사](modeling-analysis.ko.md#기존-함수로-구성한-검사와-보간)에서는 `difference`로 빠진 키를 찾고 `groupBy`와 `count·sum`으로 중복과 합을 따로 봤다. **생성 중인 점수와 완성된 영향 목록은 처리 순서가 다르다.** 1과 3을 정규화하면 0.25·0.75다. 이미 바인딩된 0.2·0.2는 합 0.4로 보고해야 한다. 가져온 원자료는 인코딩 제약과 보정 전후를 보존해야 이 두 경우와 구별할 수 있다.

외부 스킨과 식물이 공유한 것은 `(1,0,0)`의 자식 영향 0·½·1, 원점 회전과 항등 역바인드 조건이다. [D5](modeling-analysis.ko.md#식물을-바람에-구부리는-최소-경로)는 XZ 필드에서 0·5·10 m/s를 읽어 0·45·90°로 바꾸고, 기존 FK로 회전한 점을 구해 가중합과 경계를 계산했다. [동일 입력의 GLB](triangle.mts)는 시간 0·0.5·1초에서 같은 회전을 냈다. 90°에서 세 점은 `(1,0,0)`, `(0.5,0.5,0)`, `(0,1,0)`이다. [별도 이동·모프 사례](import-analysis.ko.md)에서는 1초에 `(1.1,1.5,0)`, 공통 부모 X +10에서 `(11.1,1.5,0)`을 얻었다. 두 조건을 함께 써야 원점 전용 계산이나 팔레트 순서 오류를 구별할 수 있다.

<a id="execution"></a>

## 실행과 사건의 소유자

[Passage의 승차 셰이더](references.ko.md#passage)는 어깨·손잡이·팔 길이와 시간 곡선을 함께 평가한다. 이 중 치수와 접근 타이밍은 작품이 바꿀 값이다. 게임이 확정한 몸과 바이크의 변환으로 목표를 몸 공간에 옮기고 나면, [R7](rig-analysis.ko.md#손잡이-위치를-어디에서-넣는가)에서 검증한 기존 FK·IK 경로에 XYZ를 넣을 수 있다. R7은 내부 함수로 수행했다. 공개 리그의 단일 블렌드 축을 외부 목표로 사용하면 축의 끝에서 먼저 잘려 IK가 실제 요청의 잔차를 알 수 없다.

[실행 재현 코드](execution.probe.mts)는 기존 `compileExecution`으로 2 Hz 생산 작업과 동작 작업을 열었다. 고정한 시각의 `Stamp`를 주고받으며 시험용 소유자가 게시 횟수를 셌다. 실제 자세·접지 자료를 발행하는 게임은 포함하지 않았다.

| 실험 | 관찰 | 해석 |
| --- | --- | --- |
| [E2 · 직접 연결](execution.probe.mts#L171) | 외부 `source`에 바로 `same`을 연결하면 `execution.cadence`다. [연결 검사](../../../packages/engine/src/execution/link.ts#L86)는 생산 주기가 소비 시점을 포함하는지 확인한다. | 몸·손잡이에 같은 시각을 요구하려면 이를 만족할 생산 작업이 필요하다. 외부 수신을 작업으로 감싸도 오래된 원본에 현재 시각을 찍어서는 안 된다. |
| [E1 · 같은 시각과 보유](execution.probe.mts#L115) | 같은 생산 작업의 500,000 µs 출력 두 개는 판이 3과 7이어도 함께 선택됐다. 손잡이를 빼면 `execution.missing`이며 게시한 출력은 없다. 바람의 첫 값이 없으면 대기했다. 100,000 µs의 값은 복원 후 1,000,000 µs에도 선택됐다. | [선택기](../../../packages/engine/src/execution/lane.ts#L238)는 시점과 읽기 방식을 다룬다. `hold`는 이 실험에서 0.9초 된 값도 허용했다. 바람의 최대 나이와 초기값, 위치·지면의 판과 좌표 기준을 검사할 주체를 정해야 한다. |
| E1 · 실패와 복원 | 250,000 µs에 디딤 하나를 넣었다. 첫 `commit` 거절 때 폐기 1회·게시 0회, 두 번째 시도에서 같은 입력으로 게시 1회였다. 같은 요청을 반복해도 새 통지는 없었다. 다음 세대로 복원한 첫 구간의 디딤은 0개였다. | [재시도와 확정](../../../packages/engine/src/execution/lane.ts#L432) 및 [시계 저장](../../../packages/engine/src/execution/snapshot.ts#L27)을 재사용한다. 읽은 표식과 커서 외에 실제 재생 상태, 루트 기준, 접촉·천의 상태, 에셋 판은 각 소유자가 저장해야 한다. |
| [F1 · 세대](execution.probe.mts#L196) | 같은 계획으로 두 실행을 열었다. 세대 1의 대기 티켓으로 세대 2를 완료하려 하자 `execution.staleCompletion`이며 게시 0회였다. 원래 티켓으로 세대 2만 게시했다. | [티켓 대조](../../../packages/engine/src/execution/session.ts#L151)와 [리그 출력 보호](rig.probe.mts#L147)는 별도 검사다. 준비 단계에서 게시 버퍼를 덮어쓰거나 실제 효과를 먼저 내면 티켓 거절로 복구할 수 없다. |
| [E3 · 루트 이동](execution.probe.mts#L222) | 0~1초 스칼라 트랙의 차가 1 m였다. 반지름 0.4 m인 몸을 X 1 m의 벽으로 이동시키면 [XZ 컨트롤러](../../../packages/engine/src/physics/index.ts#L149)가 `blocked`와 X 0.6 m를 냈다. | 0.6 m가 다음 접지와 손잡이 변환의 기준이다. 표시에서 1 m나 잔차 0.4 m를 더하면 충돌 결과가 깨진다. 루프·탐색과 로컬 루트 제거는 아직 연결하지 않았다. |

[playhead](../../../packages/engine/src/animation/playhead.ts#L203)는 게임의 재생 시계와 마커 규칙을 전개한다. E1은 이미 만들어진 사건을 읽었다. 반복마다 어느 발이 닿았는지 판정하고 [접촉 키](references.ko.md#contact)를 발행하는 일, 승하차 조작권을 한 번만 바꾸는 일은 별도다. [지면 질의](../../../packages/engine/src/field/operations.ts#L21)는 위치와 법선을 함께 제공한다. [Graphics의 지면 판](references.ko.md#contact)을 선택하고 몸 공간으로 옮겨 발바닥 여유를 법선 방향으로 적용하는 검사가 필요하다.

[목도리의 바람과 시간](references.ko.md#passage)은 작품 연출의 예다. 이전 상태가 필요한 천은 `before`의 초기값과 고정 간격·반복 상한, 탐색 시 재개 기준을 명시해야 한다. 표시용 천이나 승차 보정을 꺼도 충돌로 확정한 위치와 게임 사건은 같아야 한다. 양쪽을 따로 켜고 끄는 통합 시험은 남아 있다.

## 게임의 확정과 뷰의 수락

[기록 장치 두 설정의 결과](rendering-analysis.ko.md#같은-월드를-세-뷰로-읽은-결과)에서 10번 위치는 0 m, 11번은 0.25 m, 12번은 0.5 m였다. 11번은 A만 수락하고 B는 제출 직전에 거절됐으며 C는 쉬었다. 12번의 이전 위치로 A는 0.25 m, B와 C는 0 m가 필요하다. 실제 월드의 인스턴스 버퍼에는 세 뷰 모두 0.25 m가 들어갔다. 특히 C는 카메라 이력도 유효했다. **월드가 마지막으로 계산한 시점과 뷰가 마지막으로 본 시점은 다르다.**

1. 월드에서 동일한 입력의 자세·변형과 경계를 공유할 여지가 있다. 소켓 조회는 정점 계산 없이 가능해야 한다. 그림자도 본체와 같은 표면을 사용하고, 뿌리가 고정돼도 팔이나 가지가 움직이면 전후 경계로 그림자 갱신을 요청해야 한다.
2. [현행 정점 경로](rendering-analysis.ko.md#선언과-실행이-만나는-곳)는 현재 정점을 이전 배치에도 사용한다. 모프만 바뀐 경우를 재구성하려면 이전 형상 또는 재평가할 입력과 당시 투영이 필요하다. [뷰별 수락 규칙](references.ko.md#history)에서 거절·생략·컷과 대응 소실을 나눠야 한다. 뷰의 재시도는 게임의 이동이나 디딤을 다시 실행할 이유가 없다.
3. [장치 선택 실험](rendering-analysis.ko.md#두-구현을-선택할-때)에서 기능으로 구현을 고른 뒤 자원 한도를 넘기면 `render.limit`로 끝났다. 후순위 구현을 선언하는 것만으로 대체 실행을 보장할 수 없다. CPU에서 형상을 교체하는 경로, 정점 단계에서 읽는 경로, 미리 계산한 버퍼를 여러 패스가 읽는 경로를 비교할 때 이전 표본의 메모리와 장치 사용 중인 자원까지 포함해야 한다.

<a id="next"></a>

## 02 Max에서 결정할 사항

**먼저 한 정점이 어느 골격과 형상의 어느 판에 속하며 어느 시각의 자세를 읽는지 명시한다.** 그래야 손목 하나만 읽는 조회, 몸과 외투의 동시 변형, 편집으로 대응이 바뀐 줄기를 같은 규칙으로 판정할 수 있다. 아래 순서는 [A~G 인수 조건](proposal-v2.ko.md#tests) 전체를 한 번에 설계할 때의 의존 순서다. 01의 반례가 재현됐어도 해당 인수 조건은 아직 열려 있다.

| 인수 조건 | 02에서 비교하고 정할 내용 | 01 이후 남은 판정 |
| --- | --- | --- |
| A · 선언 | 조각을 전개할 때와 전개 후 연결할 때의 검사 책임, 공개 출력과 원본 경로, 참조·호출 키 | 중첩 레시피의 비공개 출력, 공간·판 불일치와 중복을 생산자·소비자 원본 위치에서 진단한다. |
| B · 자세 | 로컬 성분의 존재 표시, 시간·단위와 회전 보간, 마스크·가산 기준, 제약 뒤 재계산 | 상체 동작을 꺼도 하체가 보행 단독과 같고 `add(delta(r,p),1,r)`가 원래 자세를 복원하는지 확인한다. |
| C · 바인딩 | 정적 로더와 공유할 읽기 범위, 외부 키와 팔레트 대응, 형식별 지원·거절·손실 보고 | 엔진의 동적 경로가 [108개 참조 위치](import-analysis.ko.md)와 일치하고 잘못된 관절과 잘린 역바인드를 거절해야 한다. |
| D · 모델링 | 원본 점·코너·표시 정점 간 대응과 편집 후 전이, 전체 재평가와 부분 갱신의 동등성 | P4-C의 실제 조각을 D·E로 넘기고 다른 장면에서 다시 열어 한 마디만 편집한다. 이음새, 범위 밖 키와 부착점, 경계·선택을 비교한다. |
| E · 이동과 효과 | 외부 생산 주기·원본 시점, 루트 기준·충돌·승차와 접지의 순서, 사건 키·저장 책임 | 두 체형과 두 경사에서 손발 잔차를 측정한다. 0·1·2뷰와 저장·복원에서 디딤과 조작권 인계가 각각 한 번이어야 한다. |
| F · 격리 | 실행별 작업 공간, 세대·원본 판, 실패 시 폐기할 출력과 재사용할 마지막 결과 | 0합·잘못된 합·번호·특이 변환·필수 속성 소실과 늦은 완료를 한 경로에 주입한다. 실패 후보의 게시와 효과는 0건이며 다른 실행은 유지돼야 한다. |
| G · 표시 | 변형별 지원표와 장치 한도, 뷰별 수락·반납과 대체 경로, 허용 오차 | 10~13번을 실제 바인딩 교체까지 재현한다. WebGPU와 WebGL 2에서 정점·그림자·모션 부호와 무효 표식, 카메라만 또는 모프만 바뀐 경우를 CPU와 비교한다. |

[개발 모드](../../../rules/development-mode/README.md)에 따라 다음은 **02 Max 통합 설계**다. 구현 요청 시에는 03 Ultra 한 번으로 전체 경로를 연결하고 각 경계에서 회귀와 인수 시험을 실행한다. 04 Persistent의 측정·중단 한도와 05 Ultra의 독립 검증은 [v2의 피처 전체 검증 순서](proposal-v2.ko.md#피처-전체의-검증-순서)를 유지한다. 실기 한쪽이라도 빠지면 최종 완료로 판정할 수 없다.

<a id="evidence"></a>

## 재현과 한계

2026-12-27 KST, 기준 HEAD `7a650d61`과 당시 작업 트리의 소스에서 확인했다. Node.js 22.16.0, TypeScript 7.0.2, Three.js r187을 썼다. CLI에서 가이드와 API를 찾고 공개 진입점, 내부 계산, 기존 시험과 대조했다. 아래는 의존성이 설치된 저장소 루트에서 실행하는 명령이다. 회귀 명령의 중괄호는 zsh 또는 bash가 펼친다.

```sh
node --import tsx packages/cli/src/main.ts find guide 관절
node --import tsx packages/cli/src/main.ts get api --module execution
node --import tsx packages/cli/src/main.ts describe api compileRig
node --import tsx --test docs/features/character-animation/*.probe.mts

node_modules/.bin/tsc --ignoreConfig --noEmit --strict --noUnusedLocals --noUnusedParameters \
  --target ES2024 --module ESNext --moduleResolution Bundler --allowImportingTsExtensions \
  --skipLibCheck --types node,vite/client --lib ES2024,DOM,DOM.Iterable \
  docs/features/character-animation/*.probe.mts

node --import tsx --test --test-concurrency=4 \
  tests/composition-{skeleton,rig,rig-review,ik,ik-matrix,projection,constraint-review}.test.ts \
  tests/composition-{animation,animation-review,clip,blend-tree,playhead,playhead-review,functional}.test.ts \
  tests/composition-{authoring,feature-source,ports,controller,controller-oracle,field-surface}.test.ts \
  tests/{operation-domains,operation-execution,execution-clock,modeling}.test.ts \
  packages/rendering/tests/{scene-gltf,scene-pack,shadow-host,group}.test.ts
```

| 실행 | 결과 |
| --- | --- |
| [선언](composition.probe.mts) · [골격](rig.probe.mts) · [가져오기](skin.probe.mts) · [모델링](modeling.probe.mts) · [실행](execution.probe.mts) · [표시](rendering.probe.mts) | 파일 6개 모두 통과. Node 시험 집계 21건은 이름 붙인 시험 19건과 파일 단위로 집계한 가져오기·표시 각 1건이다. [GLB 생성기](triangle.mts)는 두 검사에서 공유한다. |
| 엄격 타입 검사 | 분석용 코드와 불러오는 소스를 위 옵션으로 검사했다. 오류 0건이다. |
| 기존 회귀 | 28개 파일 239건 통과, 실패·취소·건너뜀 0건이다. 세부 문서의 렌더링 39건도 이 집합에 포함된다. |

**검증 범위**는 현재 공개 진입점의 소스, 명시한 내부 함수, CPU 독립 계산과 기록 장치다. 분석 코드는 현재의 거절과 정보 손실도 기대값으로 검사한다. 향후 기능을 구현하면 정적 호환성 검사는 보존하고 동적 인수 시험을 별도로 추가해야 한다. 전체 빌드·배포본, Passage 교체, 브라우저·실제 GPU와 성능은 검사하지 않았다.
