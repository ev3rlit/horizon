# Graphics v3 01 · 움직이는 원경과 시간축 복원

[전체 시스템 분석](analysis.ko.md) · [재질과 점유율](analysis-appearance.ko.md) · [기하 선택과 제출](analysis-geometry.ko.md) · [현재 엔진 대조 기록](analysis-verification.ko.md)

10km 밖의 작은 수관이 이전 프레임에는 복셀, 지금은 임포스터라고 하자. 둘의 깊이가 거의 같아도 한쪽은 잎 사이로 보인 하늘을 포함할 수 있다. 가장 가까운 점의 깊이와 속도만으로는 두 표본을 섞어도 되는지 판단하기 어렵다. **화면에 투영된 같은 영역에서 무엇을 관측했는지**를 가시성 선택에서 복원 단계까지 전달해야 한다.

<a id="area-7"></a>
## 7. 시간축 안정화 및 복원 · 10개 기술

번호는 [추가 자료](sources/technologies.ko.md)의 순서다. P1은 원문의 목표 우선순위다. 마지막 열은 이후 단계에서 사용할 반례다.

| 번호 | 기술 | 현재 경로와 한계 | 도입할 합성 및 실패 판정 |
| --- | --- | --- | --- |
| 7.01 | Temporal Anti-Aliasing (TAA) | [temporalResolve](../../../../packages/rendering/src/features/temporal/resolve.ts#L24)가 지터·준비·누적·선명화를 묶는다. [복원 교체 예](../../../../examples/rendering/water/shore.ts#L42)처럼 기존 출력을 교체해야 한다. | 뷰마다 최종 색 복원자를 하나 선택하고 1:1 지터 좌표를 사용한다. 철망을 천천히 옆으로 이동해 첫 화면, 정지 수렴, 이동 중의 선 두께를 고표본 기준과 비교한다. |
| 7.02 | Temporal Accumulation | **P1**. [색·표면 이력](../../../../packages/rendering/src/features/temporal/resolve.ts#L101)은 이전 한 판을 읽어 평균과 유효 무게를 갱신한다. [별도 신호 누적](../../../../packages/rendering/src/features/common/accumulate.ts#L10)도 있다. | 색, 투과율, 반사 추정량별로 단위와 신뢰도, 어느 단계가 누적하는지를 선언한다. 조명 이력과 최종 색에서 같은 느린 변화가 두 번 지연되는지 구름 통과 직후의 광량으로 본다. |
| 7.03 | Temporal Reprojection | [카메라 역투영과 표면 이동](../../../../packages/rendering/src/features/common/temporal.ts#L141), [이전 UV 조회](../../../../packages/rendering/src/features/temporal/resolve.ts#L340)를 쓴다. 여러 깊이층이 한 속도를 공유할 수 있다. | 결정론적 표면에는 같은 물질점의 전후 위치를, 집합에는 보장되는 깊이 구간과 유효 면적을 제공한다. 먼 산 앞의 나뭇잎이 가로질러 갈 때 배경에 잎의 이동이 남으면 실패다. |
| 7.04 | Temporal Super Resolution (TSR) | [여러 배율과 이력 전이](../../../../packages/rendering/src/features/temporal/policy.ts#L7)를 지원한다. [native 검사](../../../../packages/rendering/src/host/view.ts#L393)가 축소 요청을 거부한다. | 1:1에서 유효한 표본 재구성만 공유한다. 축소·확대는 비교 제외 경로로 둔다. FHD·4K에서 준비·이력·출력의 실제 격자를 확인하고 ⅔ 요청 거절 후 직전 제출이 유지되는지 본다. |
| 7.05 | Motion Vector | [메시](../../../../packages/rendering/src/features/geometry/draw.ts#L185)와 [지형](../../../../packages/rendering/src/features/terrain/draw.ts#L291)은 공통 운동식을 쓴다. [임포스터](../../../../packages/rendering/src/features/geometry/impostors.ts#L452)는 재구성한 메시 위치를 이전 변환에 넣는다. | 좌표는 지터를 뺀 현재 UV − 이전 UV로 통일한다. 형상·바람·원점 변경 전후 위치를 보존하고 대응 불가 시 무효를 전파한다. 정지 물체를 둔 채 기준 셀만 바꿨을 때 가짜 움직임이 생기면 실패다. |
| 7.06 | History Rejection | [준비 단계](../../../../packages/rendering/src/features/temporal/resolve.ts#L173)가 움직임·가는 특징·선택적 반응 마스크를 분류한다. [누적 단계](../../../../packages/rendering/src/features/temporal/resolve.ts#L345)는 화면 경계·깊이·색·이력 유효성을 본다. 원본 판을 저장하는 필드는 없다. | 뷰 전체의 절단과 국소 교체를 구분한다. 같은 깊이·속도로 나무가 교체되면 변경된 표본과 필터가 걸치는 이웃만 무효화한다. 무관한 능선의 수렴이 매번 풀리거나 이전 잎이 남으면 실패다. |
| 7.07 | Variance Clipping | [이웃 평균과 편차](../../../../packages/rendering/src/features/temporal/resolve.ts#L388)로 과거 색을 제한한다. 압축한 밝기의 변동과 재질의 법선 분산은 단위가 다르다. | 점유율, 실제 조명 변화, 추정 오차를 분리해 허용 폭을 고른다. 노출을 고정하고 희소한 강한 반사점의 상위 분위수·누적 광량과 가림 해제 잔상을 함께 본다. |
| 7.08 | Stochastic LOD Transition | [단계 선택](../../../../packages/rendering/src/scene/cull.ts#L89)은 거리·오차·이전 상태에 의존하고 [표본 위상](../../../../packages/rendering/src/features/common/temporal.ts#L7)은 시간 누적이 없으면 0이다. | 부모와 자식이 같은 범위를 대표할 때만 전환 확률을 정하고 동일 표본에서 한쪽 소유자를 고른다. 정지 시 시드를 바꿔도 기대 면적·깊이 순서가 보존되고 반복 재생이 일치해야 한다. |
| 7.09 | Dithered LOD Crossfade | [현재 디더](../../../../packages/rendering/src/features/common/culling.ts#L109)는 128단계와 64위상 주기의 interleaved gradient noise를 쓴다. [알파와 전환](../../../../packages/rendering/src/features/geometry/draw.ts#L162)은 별도 기각 조건이다. | 겹친 영역의 두 표현에는 상보 마스크를 적용한다. 잎의 물리 점유율 시험은 별도 표본 차원을 쓴다. 두 실루엣이 다르면 배경이 샐 수 있어 단독 영역의 유효 표본을 먼저 확보한다. 양쪽 모두 기각되거나 같은 빛을 두 번 더하면 실패다. |
| 7.10 | Geomorphing | [인접 레벨 제약](../../../../packages/rendering/src/features/terrain/levels.ts#L12)과 [정점 이동](../../../../packages/rendering/src/features/terrain/draw.ts#L163)이 지형 경계를 맞춘다. 임의의 HLOD·복셀에는 정점 대응이 없다. | 대응이 있는 표면만 위치를 보간하고 이전 프레임의 이동률도 모션 산출에 쓴다. 대응이 없으면 7.08~09의 영역 전환을 검토한다. 링 모서리의 양방향 이동·줌에서 균열, 법선 도약, 가짜 모션을 찾는다. |

## 합성할 때 보존할 값

1. **표본의 세 가지 기준을 분리한다.** 배치 시드와 월드 위치가 어느 잎인지를 정한다. 적분의 표본 순번과 차원이 어느 광선·방향·재질층을 읽는지 정한다. 카메라 지터는 어느 화면 위치를 관찰하는지 정한다. [현행 슬롯 구현](../../../../packages/rendering/src/features/temporal/resolve.ts#L150)은 `view.frame`과 `view.jitter`를 제공한다. 새 표본열은 뷰별로 수락한 프레임을 기준으로 진행하고, 재시도·취소·다른 뷰 렌더 횟수가 결과를 바꾸지 않게 한다.
2. **대표가 바뀐 이유를 파악한다.** 유효한 원본 범위, 판, 깊이 범위, 투영 면적, 모션의 신뢰도를 가시성 결과에 연결한다. 같은 원본을 더 정밀하게 교체하면 겹치는 영역만 재검증한다. 실제 편집·가림 해제·슬롯 재사용은 영향을 받은 표본을 새로 시작한다. 카메라 회전으로 임포스터의 방향 타일만 바뀌어도 깊이 대응이 깨질 수 있다. 모든 페이지 설치를 전역 카메라 컷으로 바꾸면 고속 이동 중 한 번도 수렴하지 못한다.
3. **재사용 가능성과 색 제한을 순서대로 적용한다.** 먼저 유효하지 않은 과거를 배제하고, 남은 값만 이웃 범위·시간 분포로 제한한다. `scene.reactive`는 변화량의 전달 후보이고 ID·깊이 이력의 대용으로는 부족하다. [기존 선택 옵션](../../../../packages/rendering/src/features/temporal/resolve.ts#L50)의 배경·하이라이트·분기 운동 처리는 기본적으로 꺼져 있다. 옵션을 켰다는 사실만으로 새 기하에서의 가림 해제 해결을 인정하지 않는다.
4. **채택한 프레임을 기준으로 상태를 전진시킨다.** [historyStep](../../../../packages/rendering/src/features/temporal/policy.ts#L54)에서 시간 역전·범위 및 투영 방식 변경·컷·탐색·월드 교체는 초기화한다. 연속 인계는 조건부 유지다. [영수증 검사](../../../../packages/rendering/src/host/temporal.ts#L152)와 [직접 뷰의 절단 조건](../../../../packages/rendering/src/host/view.ts#L684)을 구분한다. 같은 월드 ID의 부분 편집을 직접 뷰가 자동으로 분류한다고 가정할 수 없다.

## 다음 검증에서 가장 먼저 볼 좌표

[v2 D01의 기존 기록](../v2/execution-implementation.ko.md#pixels)에서 FHD (422, 138)의 현재 선형 빨강은 양쪽 1005.5였고 복원 후 2128과 2368로 갈렸다. 표시값은 125와 130이었다. 기존 원자료의 판정은 [이번에 다시 계산](analysis-verification.ko.md#old)했다. 이 좌표의 현재 입력 일치는 이전 프레임과 이웃까지 같았다는 증거가 아니다.

최초 차이 프레임까지 역순으로 `scene.resolved` → 선명화 전 `temporal.color` → 이전 UV와 유효 무게 → 주변 깊이·색·`temporal.marks` → 선택된 원본과 대표 판을 추적한다. 정지 후 첫 이동, 숲 뒤의 하늘 노출, 같은 위치의 편집, 급회전 후 재방문을 분리한다. [8개 표본열 비교](evaluation.ko.md#quality)에서 동일 시드의 결정성, 다른 시드 간 평균 편향, 실제 광원 변화에 따른 반짝임을 별도로 판정한다. 새 이력 채널의 크기와 국소 무효화 범위는 02에서 결정한다.
