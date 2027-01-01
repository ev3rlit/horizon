# Virtualized Radiance · 기준값과 인수 시험

[설계](contract.ko.md) · [실행과 오차](runtime.ko.md) · [GI의 면적과 조도](virtualized-gi.ko.md#blend) · [페이즈별 구현](development.ko.md) · [첫 리뷰의 검산](verification.ko.md)

**아래 T·G·S·R은 인수 기준이다.** [설계 시점의 검산](#probe)과 [03 실행 결과·미완료 범위](progress-03.ko.md#acceptance)를 분리했다. 수치 허용치는 02에서 제안한 초기 판정 기준이며 측정 결과와 구분한다. 비교 전에 입력·허용치·마스크를 고정하고 변경하면 새 실험으로 구분한다.

<a id="field-checks"></a>

### Field 통합 선행 시험

[단위 결정과 가림 재현 조건](proposal.ko.md#review-gates)에 따른 추가 시험이다. 아래 기존 cd·lx 수치는 측광 호환 경로에서만 비교한다.

| 시험 | 통과 조건 |
| --- | --- |
| F01 대역과 적분 | 한 대역에서 전방 반구가 균일한 1 W/(m²·sr)이면 복사조도는 π W/m²다. 서로 겹치지 않는 두 대역으로 같은 에너지를 분할했다가 합쳐도 총량이 같다. 보정 정보가 없는 측광 입력은 거부한다 |
| F02 가림 | 소등 패널을 앞에 둔 완전 가림은 입사광과 복사조도가 모두 0이다. 전·후면의 입력 순서를 바꿔도 같다. 절반을 좌우 대칭으로 가리면 총량은 절반이다 |
| F03 방향 보존 | 두 창을 교대로 켜서 평균은 같고 거울은 달라진다. 방향 구간 순서를 바꾸면 대응표로 보정하거나 거부한다. 이전 세대의 기저와 오차 자료는 재사용하지 않는다 |
| F04 매질과 GI | 무발광·무산란 경로의 광학 두께 ln 2에서 투과율은 ½이다. 구간 분할과 GI 전환으로 직접광이 달라지지 않는다. 미지원과 영값을 분리한다 |

<a id="band-results"></a>

### 2027-01-01 · 단일 대역 CPU 기준 시험

[기준 장면과 전수 비교](../../../packages/rendering/tests/radiance/band.test.ts) · [측광 가림 회귀](../../../packages/rendering/tests/radiance/field.test.ts) · [광원 표본 추출](../../../packages/rendering/tests/radiance/sampling.test.ts)

[compileBand](../../../packages/rendering/src/radiance/band.ts)는 기하·대역·그룹을 고정한다. 관측마다 `observe`로 각 패널의 가중치를 구하고, 한 번의 `emit`으로 확정한 패널 값과 요약을 여러 관측에서 재사용한다. `evaluate`는 허용 오차를 생략하면 개별 항을 모두 계산한다. 허용 오차를 주면 아래 상한을 검사하고, 초과하면 원본을 읽는다. 다른 기하에서 만든 관측은 거부한다. [Field의 방향별 가중합](../../../packages/engine/src/field/laws-coupling.ts#L240)을 개별 계산과 집계 계산에 공통으로 쓴다.

- **F01**　다섯 면이 앞쪽 반구를 채우고 복사휘도가 모두 1 W/(m²·sr)이면 복사조도는 π W/m²다. 0.4와 0.6으로 나눈 두 대역의 합도 이 값에 일치했다. 대역 이름은 호출자가 지정하며 분광 보정은 수행하지 않는다.
- **F02**　수정 전 실패한 면 적분과 표본 추출 회귀가 통과했다. 소등·뒤집힘·기울기·교차·입력 순서와 부분 가림을 검사했다.
- **F03**　원점에서 z=4 m에 놓인 좌우 2×4 m 창을 본다. 500~600 nm 대역의 좌·우 값을 (10, 0)에서 (0, 10)으로 교체했다. 동일 가중 픽셀은 5, 벽은 3.761373 W/m²를 유지했다. 왼쪽 창을 보는 거울은 10에서 0으로, 3 대 1 가중 픽셀은 7.5에서 2.5로 변했다. 마지막 픽셀은 절대 오차 2.5를 허용하면 5로 집계하고 2.49를 허용하면 원본으로 복귀했다.

그룹별 원본을 Lᵢ, 가중치를 wᵢ라 한다. 집계값은 평균 L에 가중치 합을 곱한다. 그룹 내 L의 편차 합이 0이므로 잔차는 `Σ(Lᵢ−평균 L)(wᵢ−평균 w)`다. 그룹마다 `max|Lᵢ−평균 L| × Σ|wᵢ−평균 w|`를 더해 전체 집계 오차를 제한한다. 이 상한은 주어진 가중치에 대한 집계 오차만 다룬다. 기하 오차와 부동소수점 반올림은 별도다.

**8개 창의 256가지 점등 조합**을 전수 비교했다. 각 창은 0 또는 1 W/(m²·sr)이며 왼쪽부터 네 개씩 묶었다. 관측 가중치 1~8을 합 36으로 나눴다. 아래 오차는 W/(m²·sr) 단위다.

| 허용 절대 오차 | 집계 선택 횟수 | 최대 절대 오차 | 가중합 항 수 합계 |
| --- | ---: | ---: | ---: |
| 개별 계산 고정 | 0 | 반올림 수준 | 2,048 |
| 0 | 4 | 반올림 수준 | 2,536 |
| 0.09 | 60 | 0.055556 | 2,200 |
| 0.12 | 96 | 0.111111 | 1,984 |
| 0.14 | 192 | 0.111111 | 1,408 |
| 0.17 | 256 | 0.111111 | 1,024 |

가중합 항 수에는 상한 검사까지 포함했다. 균등 가중 64창에서는 합산이 64항에서 1항으로 줄었고, 반을 가리면 상한 검사 1항과 개별 계산 64항을 사용했다. 따라서 오차가 엄격한 비균등 관측에서는 집계 시도가 더 비쌀 수 있다. 기하 준비, 가림 검사, 평균·편차 생성, 분기 비용은 이 수치에서 제외했다. 특히 벽의 가림 준비는 패널 쌍을 순회한다. 다음 비교에서는 준비 비용을 포함해 재사용 횟수에 따른 손익을 측정한다.

재현은 워크트리 루트에서 다음 명령으로 한다.

```sh
node_modules/.bin/tsc -p packages/rendering --noEmit
node --import tsx --test --test-concurrency=2 packages/rendering/tests/radiance/*.test.ts tests/virtualized-field/{laws-coupling,graph,transfer}.test.ts
```

이 결과의 범위는 고정된 기하와 투명한 공기에서 단일 대역을 계산하는 CPU 기준 경로다. F04 매질·GI 연결과 실제 GPU 화면, 대규모 도시 성능은 검증하지 않았다.

<a id="matrix"></a>

## 1. 기능과 거부 사례

| ID | 고정 입력과 바꿀 것 | 예상 결과 |
| --- | --- | --- |
| T01 원천과 합성 | 직사각형 2×4 m, 정면 80 cd, 색과 단위가 맞는 균일한 두 삼각형 10 cd/m². 구성 순서, 직렬화, 외부 공급자로 교체 후 원복 | 정면 광도가 같다. 각도와 거리가 다른 수광면에서는 같은 면 적분에 수렴한다. 중복 지분, 미지 단위, 시간·좌표계 불일치와 순환은 위치를 짚어 거절한다 |
| T02 두 창 | 같은 넓이, 왼쪽·오른쪽을 `(10,0)`에서 `(0,10)`으로 바꾼다. 두 창이 한 픽셀을 채운다. 오른쪽 절반을 검은 판으로 가리거나 왼쪽만 보는 이상적 거울을 쓴다 | 원경 5→5, 가림 5→0, 거울 10→0. 가림 결과 2.5는 실패다. [256가지 조합](verification.ko.md#covariance)의 잘못된 단순 근사 172건과 상한으로 허용한 60건의 위반 0건을 재현한다 |
| T03 분할과 가림 | 동일 면을 1·4·64개로 분할하고 순서를 뒤집는다. 다른 빛 1, 완전히 가려진 기여 0.125. 다음에는 일부 그림자 타일을 제거한다 | 정밀 경로는 항상 1이다. 1.125는 [기존 생략 분기](verification.ko.md#shadow)의 반례다. 타일이 없으면 재평가하거나 미확인으로 남긴다. 원천 수 255·256·257, 1,023·1,024·1,025에서도 뒷부분이 사라지지 않는다 |
| T04 화면 밖 조명 | 창·벽·셔터·기상 고정, 벽과 창이 함께 보이다가 벽만 보이도록 카메라를 돌린다. 다음에는 그 창을 끈다 | 벽의 같은 지점의 입사 조도는 회전에 불변이다. 소등하면 그 창의 기여만 0이 된다. 시선에 따라 변하는 출사광과 조도를 혼동하면 실패다 |
| T05 집계와 교체 | 오차 상한 0.08인 두 항에 합계 0.1 요청. 부모 10을 7·3으로 교체하면서 한쪽 게시를 늦춘다. 하나의 지분을 중복 제출한다 | 두 항의 동시 생략은 거부한다. 유효한 부모 10 → 두 자식의 합 10으로 전환한다. 17·20·빈틈, 중복 지분과 검증되지 않은 상한은 실패다 |
| T06 시간·이력 | 1초 주기 중 처음 0.25초만 12인 신호를 1초 셔터로 관측한다. 끈 상태에 이전 프레임의 밝은 계산이 늦게 도착한다 | 셔터 평균은 3이다. 순간 신호는 시작 시 12, 0.25초 경계는 0이다. 소등 뒤의 새 셔터에서 옛 빛이 살아나지 않는다. 노출만 바꾸면 선형 값은 같다 |
| T07 반사·가림 | 창 → 젖은 길 → 눈의 같은 성분을 해석 직접광, 화면 반사, 방향 질의가 각각 공급하게 한다. 창을 화면 밖에 두고 버스를 통과시킨다 | 같은 경로를 한 번만 합산한다. 원천의 화면 이탈만으로 반사가 사라지지 않는다. 가림 구간에는 끊어지고 실제로 다시 열린 방향에서 복귀한다 |
| T08 매질과 미세광 | 앞뒤 구간 `(C,T)=(2,0.5),(4,0.25)`를 교환한다. 동일 구간에 겹친 매질, ¼픽셀 폭 발광선을 ⅛픽셀씩 옮기는 별도 입력도 쓴다 | 정순 `(4,0.125)`, 역순 `(4.5,0.125)`다. 겹친 구간은 공동 적분과 대조한다. 경계 밖 손실이 없는 창에서 선형 적분값이 유지된다 |
| T09 생명주기 | 같은 ID를 가진 두 월드·두 뷰에서 한 월드만 정전한다. 권한 철회·원점 변경·슬롯 재사용·퇴거·장치 손실·편집 취소를 완료 전후에 주입한다 | 다른 월드의 값은 불변이다. 오래된 쓰기·잘못된 좌표·되살아난 권한이 없다. 재생성한 원천과 활성 상태는 같은 시각의 원본과 일치한다 |
| T10 규모·부분 갱신 | [규모 사다리](#budget)에서 창 하나, 층 전체, 구역 정전, 차량 이동을 분리한다. 같은 순간 원본에서 다시 계산한다 | 변경과 재계산이 일치하고 영역 밖 재사용 근거가 있다. 원천·방문·평가·그림자·재계산·복사·전송·최고점이 구분된다. 전수 갱신을 부분 갱신으로 세지 않는다 |
| G01 수신면 | [GI의 네 입력](virtualized-gi.ko.md#blend)을 같은 네 모서리에서 읽는다. 얇은 벽 앞뒤와 잘못된 면 ID도 넣는다 | 지지율 0·0.5·0.75·1, 화면 보충 전 조도 2·4·6.5·0 lx, 부분 지지에 화면 ¼ 보충 시 9.875 lx다. 반대편 면은 거부한다 |
| G02 게시 | 타이머 사용, 대기 0, 작업 0.5 ms, 주 화면 14·13 ms로 바꾼다. 도중 정전·조기 완료·두 뷰 읽기를 주입한다 | 기존 허용량은 각각 0·2다. 허용은 게시와 구분한다. 여섯 면과 필수 투영·필터가 끝나지 않았거나 입력이 바뀌면 게시하지 않는다. 두 뷰가 같은 경계에서 같은 결과를 본다 |
| G03 교체와 복귀 | A·B·V와 필드 경로를 비교한다. 필드 경로에서 GI만 연결·제거·복구한다. 무광 벽과 거친 반사, 화면 밖 창을 고정한다 | 발광·직접광은 불변이다. 간접광은 허용된 지분만 바뀐다. 같은 광량의 이중 가산과 유효한 암실에 하늘이 새는 현상은 실패다. 실제 게시·기여가 있는 사례와 0인 사례를 모두 남긴다 |
| R01 연구 | 같은 관측의 고정 선택과 자동 선택을 냉시작·재방문·급이동에서 비교한다. 손상된 영속 페이지와 다른 분기의 완료 통지를 넣는다 | 잘못된 자료를 버리고 공통 경로로 복귀한다. 품질을 지키고 비용 우위가 반복될 때만 후보를 채택한다. 지원되지 않은 장치와 미평가 후보는 구분한다 |

[원문 §30](proposal.ko.md#L1102)의 선언·표현 분리는 T01~T02, 비용과 확장성은 T05·T10·R01, 정적·동적 공존과 전환·갱신은 T03~T09·G01~G03, 같은 도시와 재사용·진단은 S01~S03과 원장으로 판정한다.

<a id="scene"></a>

## 2. 한 블록에서 도시까지

| ID | 재생과 편집 | 판정 근거 |
| --- | --- | --- |
| S01 연속 12초 | 0~3초는 건물과 젖은 길이 함께 보이는 고정 구도, 3초에 창의 점등 위치 교환, 4~8초 버스 통과, 8~12초 골목으로 이동한다. 반사는 실제 기하가 가린 시간 동안만 끊긴다 | 원본 상태와 반사 위치를 프레임별로 대조한다. 무음·정속·무표시로 처음 본 사람이 어느 변화와 원인을 알아보고 다시 보고 싶어 했는지 그대로 적는다. 제작자 추측은 제외한다 |
| S02 같은 도시 | 정지 야경 → 하강 → 지상 → 자유 이동 → 원경 복귀를 고정 입력과 사용자 조작으로 각각 재생한다. 에디터에서 원본 창의 활동 시각만 바꾸고 취소·재적용한다 | 두 호스트에서 원천 ID·시각·이동 순서·변경 경계가 같다. 원경에만 존재하는 가짜 창, 하강 중 재배치, 편집 취소 뒤 남은 조명은 실패다 |
| S03 다른 사용처 | 다른 건물에 같은 규칙을 붙이고 낮의 실내 전시장에 같은 발광·조도 질의를 쓴다. 한 차례 외부 공급자로 교체한다 | 도시 이름과 카메라 경로에 종속된 코드 없이 같은 공개 합성으로 동작한다. 조도 범위가 문턱을 가로지르면 판정을 보류한다 |

사용자가 제공한 [서울 야경 원본](references/seoul-panorama.png)은 [정지 원경의 구도와 인상 비교](seoul-space.ko.md#checks)에 쓴다. 촬영 조건과 실제 지리 좌표는 확인되지 않았다. 별도 실측 자료가 생기면 출처·사용 범위·렌즈·시각·날씨·비교 영역을 기록한다. [데모 규칙](../../../rules/technical-demos/README.md)에 따라 관객 반응, 표현 품질, 엔진 기여, 실행 결과를 따로 판정한다.

## 3. 어느 값을 기준으로 비교하는가

1. **수치 기준.** T01~T08의 축소 입력은 폐쇄형 해와 배정밀도 전수 적분으로 먼저 계산한다. 이산 원천 ID·지분·버전·권한·사건 순서는 정확히 일치해야 한다. 표의 작은 무채색 산술은 CPU 절대 오차 10⁻⁹, 실기 선형 버퍼는 `max(0.001, 0.002 × |기준|)` 이내로 제안한다. T02의 이상 거울과 실제 도로의 거친 반사를 같은 수치로 채점하지 않는다.
2. **기준 필름.** [오프라인 경로](../../../packages/rendering/src/offline/)에서 동일 시각·렌즈·셔터·원천·매질·허용 경로를 고정한다. 직접 계산할 수 있는 장면은 전수 기준을 우선한다. 복잡한 장면은 독립 시드 1306·1879로 각 256 spp부터 시작한다. 두 필름의 차이로 잡음 규모를 따로 기록한다. 기준 불확실성이 허용치보다 크면 표본을 늘리거나 미판정한다. 지원하지 않는 체적·경로는 해석 가능한 별도 장면과 대조한다.
3. **단계별 차이.** 전수 → 집계 → GI → 시간 재사용 → 광학 효과를 순서대로 한 항씩 바꾼다. 각 단계의 목표 경로가 달라지면 기준도 그 경로로 제한한다. 고정된 원본 마스크에서 발광·직접광·환경·간접·정반사·매질을 겹치지 않게 분해하고 별도로 계산한 전체와 맞춘다. 표시 결과에서 다른 층을 빼서 만든 잔차로 같은 합계를 입증하지 않는다.
4. **선형 품질.** 창, 벽, 반사선, 가림 가장자리, 하늘의 고정 영역마다 휘도 상대 합오차 `Σ|Y−Yref| / Σ|Yref|`와 RGB 채널별 절대 오차 p95·최댓값을 쓴다. 1차 표시 목표는 밝은 각 영역 상대 합오차 5% 이하, 같은 경로의 표현 교체 전후 총 휘도 차이 2% 이하, 반사 밝기 중심 이동 오차 1픽셀 이하다. 이동 오차는 기준의 같은 시각에 대해 잰다. 면적·필터가 다르면 공통 측도로 변환한다.
5. **어둠과 시간.** 직접 우회광이 없는 시험에서 닫힌 차폐면 뒤와 완전 소등 뒤의 잔여 신호는 각각 해당 열린 상태·점등 상태 대비 1% 이하다. 다른 광원을 뺀 같은 위치의 전후 차이를 쓴다. 기준 신호가 0에 가깝거나 잡음과 구분되지 않으면 비율을 쓰지 않는다. 절대 오차와 미판정 이유를 남긴다. 첫 유효한 변경 셔터부터 낡은 경로의 기여가 없어야 한다. 정지 시의 시간 분산, 이동 중 참조를 뺀 프레임 간 차이와 가장 긴 잔상도 보고한다.

보장 경로는 반환한 모든 값이 스스로 제시한 상한 안에 있어야 한다. 위의 표시 허용치가 더 넓어도 계약 위반은 실패다. 동일 영역의 두 시드 차이는 통계적 보장 상한으로 쓰지 않는다. 화면의 평균으로 개별 보호 영역의 실패를 덮지 않는다.

<a id="budget"></a>

## 4. 04 기본 판정 세트와 연구 목표

**고정 입력 제안.** 시드 703, 22시 시작, 시뮬레이션 60 Hz, 네이티브 1920×1080, 같은 카메라·노출·기하·배광·기상과 동일한 장치 설정을 쓴다. 열기 전부터 초기 생성과 빈 캐시 첫 표시까지 기록한다. 표시용 정밀도와 자동 노출 실험은 따로 실행한다.

| 세트 | 입력·변경 | 판정 |
| --- | --- | --- |
| 기본 기능 | 두 창 기준, 한 블록 S01과 정전·복전, 실내 S03, 두 월드와 두 뷰 | T01~T09·G01~G03·S01~S03의 해당 조건. 무효 자료 게시와 중복 지분은 0건 |
| 기본 규모 | 도시 10 km², 건물 5천, 발광 원천 10만, 차량 1만 대를 선언한 고정 배치. 정지·하강·급회전·구역 정전과 복전을 별도 구간으로 재생 | 정밀 기준과 비교 가능한 고정 영역에서 품질 유지. 원경에서 상대적으로 적은 개별 원천만 읽는 지점과 다시 분할하는 지점을 모두 확인한다 |
| 확장성 | 발광 원천을 1천·1만·10만·100만·1천만으로 늘린다. 정적 면, 이동 광원, 그림자 대상 비율을 한 축씩 바꾼다 | 10만까지는 기본 세트에 포함한다. 더 큰 경우에는 최초 한계와 이유도 결과다. 범위 증가와 밀도 증가를 분리한다 |
| 연구 | [원문 §26](proposal.ko.md#L907)의 1440p 60 fps와 도시 100 km² 이상·건물 5만 이상·발광 요소 1천만·차량 10만·4K 120 fps | 실제 동시 조건이 맞은 결과만 해당 목표에 귀속한다. 1천만 개 주소를 발급한 결과와 1천만 개의 동적 그림자를 구분한다 |

- **기능과 실기.** 에디터와 독립 실행에서 같은 입력을 검증한다. 기본 성능은 독립 실행의 WebGPU와 WebGL 2 각각 새 세션 3회, 구간마다 720개의 새 화면으로 판정한다. 에디터 비용은 별도 보고한다. 60초 정지 관측을 추가해 무효화·누수·정체를 검사한다. 동적 축소·업스케일·생성 프레임·사전 조명 베이크·준비된 영상을 사용하지 않는다.
- **완료.** 기본 기능과 규모에서 제안한 품질과 [기존 하이브리드 목표](../../records/history.ko.md#렌더링)를 함께 지킨다. 각 실행·구간에서 고유한 실제 표시의 `719 / (마지막 시각−첫 시각) ≥ 60 fps`, 간격 p95 ≤ 1/60초, 누락·반복 0건을 제안한다. 시각은 초 단위다. 편집과 원복을 각각 20회 반복해 직접 반응은 첫 변경 화면에서, 입력→표시 p95는 두 프레임 이내에 확인한다. 필수 근거가 없으면 달성으로 보고하지 않는다.
- **집계의 효과.** 같은 카메라·정확도·전경 부하에서 전수와 계층의 CPU 준비, GPU 조명과 전송을 따로 재고 병목 구간을 먼저 고정한다. 10만 정적 원천의 정지 원경에서 개별 평가 수가 감소하고 3회 중앙 병목 시간이 전수 대비 10% 이상 줄어야 개선을 주장한다. 전수가 실행 불가능하면 공통으로 실행한 최대 규모에서만 비율을 보고하고 10만 개선은 미판정이다. 최악의 경우 전수까지 내려간 결과도 남긴다.
- **원장.** 빌드·입력 지문, 장치·브라우저·전원·배율, 백엔드, 세션·뷰·원천 판·제출·완료·고유 표시 ID와 시각을 남긴다. 원천과 수신면별 요구·허용·게시·경로·오차·실제 기여 픽셀, CPU/GPU 구간 p50·p95·p99, 첫 유효 조명, 미지원 면적, 전송량·상주량·교체 최고점과 한도를 남긴다. 겹친 GPU 시간은 구간의 합집합으로 센다. 표본과 표시 간격을 얻지 못하면 항목별 미측정이다.
- **진단과 원복.** 장면에서 지분을 선택하면 원본 ID, 선택 및 거부 사유, 손실 채널, 오차 구간, 최근 갱신, 대기 사유, 변경 전후 경로가 연결된다. 발광 복잡도·가림·반사·간접광 지지·페이지 나이를 독립 표시한다. 읽기와 디버그 패스가 붙은 실행은 처리량에서 제외한다. [04 변경안 한도](development.ko.md#measure)에 도달한 뒤 목표를 낮춰 통과시키지 않는다.

<a id="probe"></a>

## 5. 설계 단계에서 실행한 검산

2027-01-01 KST, 로컬 `main` HEAD `5d271bee7a3e`의 작업 폴더와 Node 22.16.0을 사용했다. 기존 변경이 있는 작업 폴더에서 실행했다. 아래 명령은 저장소 루트에서 실행한다.

**같은 판에서 다른 표현 선택.** 첫 검사는 설계의 JSON을 읽고 계산을 수행하지 않는 임시 공급자로 의존 관계만 확인한다. 두 번째 검사는 고정 배열 인덱스 0·1을 왼쪽·오른쪽 창의 ID로 쓴다. `study.mean@1`은 아래 검산이 직접 등록하는 순수 공급자다. `representation.query`가 원경은 평균, 거울은 원본을 고르는지 검사한다. 거울의 방향과 검은 판의 면적, 조도의 혼합은 독립 산술이다. 권한 철회 뒤 읽기 거절, 부모 교체 지연, 실제 GI 허용량, 관측 JSON과 구간 순서도 확인했다. 결과는 `[5,5,10]`, `[5,0,0]`이다.

```sh
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { readFileSync } from 'node:fs'
import * as observation from 'everlight-engine/observation'
import * as representation from '@everlight/rendering/representation'
import * as lighting from '@everlight/rendering/lighting'

const doc = readFileSync('docs/features/virtualized-radiance/runtime.ko.md', 'utf8')
const fence = '`'.repeat(3)
const design = readFileSync('docs/features/virtualized-radiance/contract.ko.md', 'utf8')
const declaration = JSON.parse(design.split(fence + 'json')[1].split(fence)[0])
assert.equal(representation.schema.parse(declaration).offers.length, 3)
const sources = ['facade', 'activity', 'geometry', 'air', 'eye', 'wall']
const noExecution = () => { throw Error('dependency check only') }
const graph = representation.compile(declaration,
  Object.fromEntries(sources.map(k => [k, { provides: [k] }])), {
    'radiance.emit@1': representation.provider(
      z.strictObject({ unit: z.literal('cd/m2'), side: z.literal('front') }),
      () => ({ provides: ['emission'] }), noExecution),
    'radiance.integrate@1': representation.provider(
      z.strictObject({ measure: z.enum(['pixelMean', 'normalCosine']) }),
      ({ measure }) => ({ provides: [measure === 'pixelMean' ? 'luminance.cd-m2' : 'illuminance.lx'] }),
      noExecution),
  })
assert.deepEqual(graph.affected(['eye']), ['facadeView'])
assert.deepEqual(graph.affected(['activity']), ['emission', 'facadeView', 'wallLight'])
const input = JSON.parse(doc.split(fence + 'json')[1].split(fence)[0])
const demand = observation.requirementSchema.parse(input)
const offered = {
  provides: demand.requires, conditions: demand.conditions,
  bounds: { 'radiance.maxChannelAbs.cd-m2': { value: 0.08, proof: 'bound' } },
}
assert(observation.match(demand, offered).ok)
assert(!observation.match(demand, offered, 1).ok)
const interval = (M, lo, hi) => [M * (lo + hi) / 2, M * (hi - lo) / 2]
const [mid, radius] = interval(8, 0.20, 0.22)
assert(Math.abs(mid - 1.68) < 1e-12 && Math.abs(radius - 0.08) < 1e-12)
assert(radius <= 0.1 && 2 * radius > 0.1)
const front = { id: 'a', light: 2, transmission: 0.5 }
const back = { id: 'b', light: 4, transmission: 0.25 }
assert.deepEqual(representation.statistics.over([front, back]), { light: 4, transmission: 0.125 })
assert.deepEqual(representation.statistics.over([back, front]), { light: 4.5, transmission: 0.125 })

const channels = { provides: ['pair', 'sourceId'] }
const parent = representation.provider(
  z.strictObject({}),
  () => ({ provides: ['mean'], lost: ['sourceId'], conditions: { aperture: 'both' } }),
  (_, [[l, r]]) => (l + r) / 2,
)
const program = representation.compile({
  version: 1, subject: 'office',
  offers: [
    { id: 'raw', from: 'windows', use: 'source.direct@1', options: {} },
    { id: 'area', from: 'raw', use: 'study.mean@1', options: {} },
  ],
  demands: [
    { id: 'far', requires: ['mean'], conditions: { aperture: 'both' } },
    { id: 'mirror', requires: ['pair', 'sourceId'] },
  ],
}, { windows: channels }, { ...representation.standard, 'study.mean@1': parent })
const routes = [{ offer: 'area' }, { offer: 'raw' }]
const consumers = ['far','mirror'].map(id => ({ id, demand: id, routes }))
const grant = observation.authorize({
  id: 'read', scope: 'block', generation: 1, fields: ['windows'], span: [0, 3],
})
function inspect(revision, windows) {
  const pin = observation.pin({
    scope: 'block', generation: 1, source: 'live', revision,
    at: revision, committedThrough: revision, values: { windows },
  }, grant)
  assert(pin.ok)
  const q = representation.query(program, pin.value, consumers, { deviceBytes: 0 })
  assert.deepEqual(q.decision.current.choices.map(c => c.offer), ['area', 'raw'])
  const left = q.value('mirror')[0]
  return { q, result: [q.value('far'), left / 2, left] }
}
const first = inspect(1, [10, 0])
const second = inspect(2, [0, 10])
assert.deepEqual(first.result, [5, 5, 10])
assert.deepEqual(second.result, [5, 0, 0])
grant.revoke()
assert.throws(() => second.q.value('far'))

const roots = [{ id: 'floor', parts: [0, 1], value: 10 }]
const add = [7, 3].map((value, i) => ({ id: 'w' + i, parts: [i], value }))
for (const ready of [false, true]) {
  const change = { remove: ['floor'], add, ready, boundaries: true, materials: true }
  const { parts } = representation.replace([0, 1], roots, [change])
  assert.equal(parts.length, ready ? 2 : 1)
  assert.equal(parts.reduce((s, p) => s + p.value, 0), 10)
}
const credit = mainMs => lighting.allowance({ mainMs, pending: 0, timer: true, jobMs: 0.5 })
assert.deepEqual([credit(14), credit(13)], [0, 2])
const env = (shares, h = 0) =>
  h * 20 + (1 - h) * shares.reduce((sum, e) => sum + (e ?? 2) / 4, 0)
const partial = [4, 8, 12, null]
assert.deepEqual([
  env([null, null, null, null]), env([4, 8, null, null]),
  env(partial), env([0, 0, 0, 0]), env(partial, 0.25),
], [2, 4, 6.5, 0, 9.875])
console.log(first.result, second.result, 'OK')
JS
```

**현재 구현의 회귀.** 첫 명령에서 91건, 두 번째에서 3건이 통과했다. 과거 [첫 리뷰에서 선택한 38건](verification.ko.md#tests)과 겹치는 시험이 있어 두 기록의 건수를 합산하지 않는다. 아래는 CPU와 기록 장치 시험이다. 새 필드 수송, 서울 장면, 브라우저·GPU 성능을 입증하지 않는다.

```sh
node --import tsx --test --test-concurrency=1 \
  packages/rendering/tests/representation-{contract,planner,session,domains-statistics}.test.ts \
  packages/rendering/tests/virtualized-gi/*.test.ts \
  packages/rendering/tests/{lighting,far-surface-light}.test.ts

node --import tsx --test --test-concurrency=1 --test-name-pattern='direct area-light MIS|multiple analytic sources|native two-pixel emissive line' \
  packages/rendering/tests/offline-transport.test.ts \
  packages/rendering/tests/tracing-resident-denoise.test.ts
```
