# Graphics v3 01 Ultra · 대규모 배치에서 최종 가시 표본까지

[전체 시스템 분석](analysis.ko.md) · [제안서의 일곱 기술](proposal.ko.md#seven) · [규모와 화질의 분모](evaluation.ko.md#scale) · [형상 14종](#area-4) · [GPU 10종](#area-6) · [재현 실험](#replay)

**먼 숲을 통째로 고를 시점은 `RenderWorld.instances`를 만들기 전이다.** 지금의 가상화는 이미 열거한 각 강체 배치 **안에서** 메시의 어느 페이지를 그릴지 고른다. 같은 나무 만 그루가 루트 메시 한 개를 공유해도 배치별 순회 범위와 노드는 여전히 만 벌이다. 잎이 1픽셀보다 작아지는 순간에 임포스터만 켜거나 페이지 예산만 줄여서는 이 비용과 수관 소실을 함께 해결하기 어렵다.

`9f386c7b`의 공용 렌더링 소스와 기존 테스트를 기준으로 삼았다. 1 HLOD, 2 Virtualized Voxel Geometry, 3 Depth Impostor와 4 지형·5 확률 표본·6 점유율·7 재질 통계의 접점을 다룬다. 아래 확장은 분석 후보이며 성능 수치나 새 공개 API를 확정하지 않는다.

## 1. 기존 경로에서 어디까지 비용을 냈는가

[갤러리 구성](../../../../examples/rendering/demos/scene.ts#L47)은 모드에 따라 가림, GPU 가상 형상, 전용 래스터를 따로 켠다. [플레이어](../../../../examples/rendering/demos/player.ts#L42)는 compute가 없을 때 CPU 선택으로 돌리고, 뷰별 실제 크기로 `stream.resolve`를 호출한 뒤 [피드백](../../../../examples/rendering/demos/player.ts#L183)을 전달한다. 기능 등록, 그 프레임의 선택, 최종 화면 기여를 각각 확인해야 한다.

같은 가상 자산을 반복한 경우 배치 수를 **N**, 자산당 전체 페이지를 **P**, 상주 페이지를 **R**, 전체 디렉터리에서 서로 다른 페이지 수를 **U**, 장면 슬롯 용량을 **S**라 하자. 자산 종류가 여럿이면 NP·NR 대신 배치별 합을 쓴다.

| 구간과 소스 | 이미 하는 일과 다시 계산하는 조건 | 대규모 월드에서 먼저 줄일 항목 |
| --- | --- | --- |
| [메시 생성](../../../../packages/rendering/src/virtual/builder.ts#L8), [디렉터리와 열기](../../../../packages/rendering/src/virtual/source.ts#L10) | 삼각형 무게중심을 긴 축으로 나눠 자식과 단순화한 상위를 만든다. 독립 트리의 참조를 검사하고 자산별 루트를 먼저 연다. 루트 메시 데이터는 배치가 공유한다. | 산림 전체를 새 메시 한 개로 만들면 한 그루 편집도 큰 자산에 영향을 준다. 셀의 배치 소유와 자산의 페이지 공유를 분리한다. 셀마다 독립 소스를 무제한 열면 루트 고정 비용도 커진다. |
| [월드 연결](../../../../packages/rendering/src/virtual/world.ts#L108), [후보 생성](../../../../packages/rendering/src/virtual/gpu.ts#L106) | 가상 형상은 강체를 전제로 검증한다. GPU 준비는 같은 월드·상주 집합·표면 매핑 객체를 재사용한다. 다시 만들면 배치마다 **P**개를 확인하고 상주한 **R**개만큼 장면 후보를 만든다. | 월드 배열을 매 프레임 새로 만들면 동일한 값에도 재사용 조건을 잃는다. 한 셀의 변경은 그 셀과 조상, 의존하는 배치에 한정한다. |
| [배치별 트리](../../../../packages/rendering/src/virtual/hierarchy.ts#L10), [호스트 매핑과 전송](../../../../packages/rendering/src/host/virtual.ts#L79) | 전위 순회로 **NP**개를 쓴다. `escape`는 서브트리 끝, `linked`는 다음 상주 노드다. 같은 계층과 슬롯 배치를 재사용하며 레이아웃이나 장치 버퍼 세대가 달라질 때 다시 전송한다. | 기하 데이터가 상주하지 않아도 노드 행은 남는다. 공간 선택 후 살아남은 배치만 연결하고, 불변 페이지 트리와 배치별 슬롯·이력을 분리하는 방법을 비교한다. |
| [GPU 선택](../../../../packages/rendering/src/features/geometry/hierarchy.ts#L118) | 뷰마다 64개 단위로 배치별 호출을 실행한다. 상주 슬롯 **NR**개를 연결 목록으로 비활성화하고, 투영 오차로 방문한 노드와 직계 자식 준비 상태를 검사한다. `active` 초기화 대상은 S다. | 가림 피라미드를 이 순회가 직접 읽지 않는다. 루트만 선택해도 N개 호출과 상주 슬롯 초기화는 남는다. `visited`에는 연결 목록 초기화와 자식 준비 검사가 들어가지 않는다. |
| [피드백](../../../../packages/rendering/src/virtual/gpu.ts#L72), [페이지 예산](../../../../packages/rendering/src/virtual/residency.ts) | 지연된 요청은 같은 세대에서 페이지별 최대 오차로 합친다. 보고서마다 U개를 확인한다. 통계 표본은 첫 유효 보고서에서 취한다. 고정 루트·형제와 전송 중 자료를 포함한 페이지 바이트를 관리한다. | 뷰 통계를 합산한 것으로 해석하지 않는다. 변경된 요청만 모으는 경로는 넘칠 때 완전 벡터로 돌아가야 한다. 전송 바이트 외에 디코드본·아틀라스·장치 버퍼를 별도로 센다. |
| [CPU 선택](../../../../packages/rendering/src/virtual/selection.ts#L54), [월드 재사용](../../../../packages/rendering/src/virtual/world.ts#L175) | 재선택 시 모든 입력 배치를 돌고, 각 노드에 대해 전달된 뷰의 최대 오차를 쓴다. 보이지 않는 경우도 그림자를 위해 상위 표현을 남길 수 있다. | WebGL 2도 같은 공간 선별을 먼저 거쳐야 한다. 원본 N개를 늘 순회하는 참조 경로는 작은 구역의 정답 대조용으로 한정한다. |

### 바이트와 인덱스의 경계

[패킹 배열](../../../../packages/rendering/src/virtual/hierarchy.ts#L19)에서 노드는 12워드, 범위는 2워드다. 비어 있지 않은 경우 CPU의 두 배열만 **48NP + 8N 바이트**다. [장치 선언](../../../../packages/rendering/src/features/geometry/hierarchy.ts#L13)에도 노드·범위, 노드별 이력 **8NP**, 장면 선택 **4S**, 피드백 **4(4+U)** 바이트가 있다. 장치별 정렬·공유·임시 복사·장면 본체와 페이지 본문은 이 식에 들어 있지 않다.

- [제안 규모](evaluation.ko.md#scale)인 1억 배치를 P=3인 단일 자산으로 그대로 펼친다면 CPU 노드 14.4GB와 범위 0.8GB, 장치 이력만 추가로 2.4GB가 필요하다는 산술 결과가 나온다. GB는 10⁹바이트다. 실제 할당을 시도하지 않았다.
- [일반 가시 목록](../../../../packages/rendering/src/scene/cull.ts#L354)과 [소비 셰이더](../../../../packages/rendering/src/features/common/culling.ts#L169)는 32비트 중 상위 8비트를 전환에 쓴다. `slot & 0xffffff`에 0과 16,777,216을 넣으면 둘 다 0이다. 이를 전역 원본 ID로 쓰면 같은 물체로 읽힌다. 지역 목록을 나누고 각 목록의 슬롯과 세대를 통해 원본을 찾는다. 이론상 인코딩 범위보다 장치 버퍼·명령 한도가 먼저 올 수 있다.
- [선택 삼각형 수](../../../../packages/rendering/src/features/geometry/hierarchy.ts#L155)는 부호 없는 32비트 덧셈이다. 예를 들어 1천만 배치 × 500개면 50억으로 32비트 한계를 넘는다. 구간별 합을 넓은 정수로 검산하고 초과를 보고해야 한다. 선택 수에는 최종 깊이에서 탈락한 표본도 포함된다.

## 2. 선언의 소유권부터 화면의 소유권까지

[선언 구성](../../../../packages/rendering/src/render.ts#L37)과 [합성기](../../../../packages/rendering/src/ir/compose.ts#L320)의 `render.define`, `render.compose`, `render.override`를 유지한다. [제안서의 group·coverage·appearance](proposal.ko.md#compose)는 아래 데이터 의존성을 설명하는 예시다. `render.defineFeature`에서 입력·읽기·쓰기와 효과를 드러내고 `render.implementation`은 동일한 출력 의미를 갖는 실행 경로를 고른다. 월드 편집·요청·전송을 셰이더의 숨은 부수 효과로 두지 않는다.

| 순수 연산을 합성하는 순서 | 입력에서 만드는 출력 | 저장·재사용·실패의 경계 |
| --- | --- | --- |
| 원본을 셀에 배정 | 안정 ID, 정수 셀과 지역 변환, 형상·표면 판, 최대 변위 → 소유 셀 하나와 보수적 경계 | 경계를 넘는 나무는 여러 셀의 가시 경계에 반영하되 소유자는 하나다. [산포](../../../../packages/rendering/src/features/scatter.ts#L116)는 셀과 여백 단위로 호출하고 절대 격자 ID로 중복을 제거한다. 경계에서 시드가 바뀌면 안 된다. |
| 셀을 상향 집계 | 자식의 원본 범위·개수·경계·재질별 면적 → 상위 대표 후보, 방향별 투과·깊이 범위·윤곽 오차, 별도로 남길 특징 | 정적 원본 판과 굽기 규칙을 키로 삼는다. 이동체·진동하는 잎의 시간 변화가 이 범위를 벗어나면 별도 동적 목록으로 넘기고 정적 집계에서 제외한다. |
| 소비자별 하향 선택 | 실제 뷰·광원·반사 투영, 이전 선택, 상주 상태, 특징별 한도 → 중복 없는 공간 선택과 부족한 자식 요청 | 완전히 배제 가능한 가지는 그 소비자에서만 건너뛴다. 오차를 만족한 부모에서는 원본을 열지 않는다. 자식 전체를 게시할 수 있을 때만 내려간다. 요청 합집합과 각 뷰의 가시 목록은 별개다. |
| 선택된 범위만 구체화 | 대표 또는 직접 그릴 원본, 상주 세대 → [장면 변경분](../../../../packages/rendering/src/scene/changes.ts#L76), 지역 슬롯, 메시 내부 페이지 선택 | [셀 상대 좌표](../../../../packages/rendering/src/scene/pack.ts#L361)를 유지한다. 셀 전체의 오차를 만족시킨 뒤 내부 메시의 단순화로 한도를 넘을 수 있으므로 합성 결과를 원본에 다시 대조한다. |
| 표면과 이력 게시 | 소유 원본 범위·표현 판, 깊이·점유·재질·이전 위치 → 공통 표면·모션과 이력 유효성 | 제출 성공 뒤에 선택과 슬롯 세대를 교체한다. 원본은 같아도 대표 전환에서 이전 위치를 복원할 수 없으면 그 표본의 이력을 거부한다. 잘못된 세대의 요청·완료는 폐기한다. |

**선택 비용의 목표**는 월드 구축 시 전체 배치를 한 번 분할하고, 정지 프레임에는 입력이 달라진 소비자만 재평가하는 것이다. 이동 시 방문한 공간 노드 C개, 펼친 원본 K개, 대표 A개라면 CPU 공간 검사와 후보 열거는 대략 C+K+A에 비례해야 한다. 이후 현재 준비 경로에 들어가는 페이지 검사량은 K와 A에 속한 가상 메시의 페이지 수 합이다. 모든 자식이 필요한 장면에서는 K가 N까지 커질 수 있다. C·K·A, 편집으로 다시 만든 조상 수, 원본 읽기 수, 할당·업로드 바이트를 함께 남겨 전체 스캔이 다른 단계로 옮겨갔는지 찾는다.

**편집 반례**로 두 셀 경계의 나무 한 그루를 베어 본다. 이전 부모에 나무가 남은 채 새 자식을 겹쳐 그리면 다시 멀어질 때 나무가 살아난다. 편집 판이 맞는 자식 집합 또는 갱신된 부모를 원자적으로 게시한다. 부모를 갱신할 동안은 해당 범위만 변경된 원본으로 유지한다. 전환 중 부모와 자식의 동일 표본은 상보적으로 배분하고, 별도 보존하는 외딴 나무는 집계에서 먼저 뺀다. [기존 상보 전환 시험](../../../../packages/rendering/tests/geometry.test.ts#L187)을 공간 범위와 그림자까지 확장할 이유다.

## 3. 같은 공간에서 어떤 대표를 쓸 것인가

**판정 순서**는 전체 집합의 기여 → 원본과의 차이 허용 여부 → 현재 상주 여부 → 통과 후보 중 실제 비용이다. 집합 전체가 시야 안에 있고 오차를 만족하는 대표가 없으면 더 세분한다. 배경을 완전히 가렸다는 증명이 없는 작은 물체들을 개별 크기만으로 누락시키지 않는다.

### 원본 격자에서 오차를 다시 계산한다

[일반 CPU](../../../../packages/rendering/src/scene/cull.ts#L89)·[GPU](../../../../packages/rendering/src/features/geometry/lod.ts#L68) 경로는 거리·최소 지름 제한을 먼저 검사한다. [기본값](../../../../packages/rendering/src/features/geometry/index.ts#L41)은 `minimumPixels=1`, `impostorPixels=0`, `pixelError=1`이다. 예를 들어 지름 0.8px인 잎이 100개 들어 있는 셀은 개별 검사에서 모두 사라질 수 있다. 같은 원형 잎의 투영이 겹치지 않으면 총 면적은 약 50.3px²다. 겹치는 경우는 가시선별 합성으로 다시 계산한다. 먼저 집합으로 선택한 원본이나 대체 표현을 후속 최소 지름 검사에서 또 버리지 않도록 선택 근거를 전달해야 한다.

[GPU 가상 페이지](../../../../packages/rendering/src/features/geometry/lod.ts#L103)는 이미 이 구분을 한다. 선택 상태가 2인 슬롯은 레벨 0으로, 1인 슬롯은 제외로 확정하고 일반 검사를 건너뛴다. 따라서 일반 메시에서 임포스터 임계값을 높여도 이 페이지들이 자동으로 임포스터가 되지 않는다. 군집의 임포스터 선택을 페이지 활성화 전에 하거나 대응하는 별도 소유 범위로 게시해야 한다.

[가상 페이지 CPU 선택](../../../../packages/rendering/src/virtual/selection.ts#L15)의 원근 투영 기준은 다음과 같다. e는 원본 공간의 단순화 오차, s는 축별 절대 배율의 최댓값, H는 **현재 뷰의 원본 픽셀 높이**, D는 카메라에서 변환된 경계구 중심까지의 거리, r은 원본 반지름이다.

`오차(px) = e × s × H / (2 × tan(수직 화각 / 2) × max(near, D − r × s))`

세분화는 문턱을 엄격히 초과할 때, 이미 세분한 가지는 문턱의 85%까지 유지한다. 0은 최상세 요청, 무한대는 루트 전용이다. 일반 LOD의 기본값과 가상 GPU [준비 경로](../../../../packages/rendering/src/virtual/gpu.ts#L157)의 생략값 2px가 다르므로 비교할 때 오차를 명시한다. UHD의 H가 두 배면 같은 배치의 오차도 두 배다. FHD 선택 결과를 그대로 복사할 수 없다. [호스트](../../../../packages/rendering/src/host/view.ts#L375)는 원본 모드에서 1:1을 검사하며 직교 투영의 임포스터 등은 거부한다. 직교 그림자에는 광원 투영의 텍셀 크기와 수광체에 미친 차이를 별도 기준으로 둔다.

오차 하나가 통과해도 구멍이 메워지거나 젖은 지붕의 반사가 사라질 수 있다. 방향별 외곽선 이동량, 빈터의 투과율, 깊이의 앞뒤 순서, 선형 HDR 반사 에너지를 독립 조건으로 둔다. 실루엣이 강한 돌출부와 얇은 다리는 메시를 유지하고, 작품에서 보호한 표식은 자체 범위로 내려간다.

### 복셀과 깊이 임포스터는 서로 다른 후보이다

- **희소 복셀**은 [기존 삼각형 페이지](../../../../packages/rendering/src/virtual/types.ts)를 확장할 후보이다. 먼저 빈 블록을 거른 뒤 방향별로 통과한 광선 수와 전체 표본 수, 깊이 구간, 재질별 면적과 법선 기울기 통계를 만든다. 정면에서 반쯤 찬 두 층의 구멍이 정렬되면 투과율은 1/2, 서로 보완하면 0이다. 독립으로 간주해 일률적으로 1/4로 두면 둘 다 틀린다. 조상은 가능한 한 같은 광선에 맞춰 원본에서 다시 집계한다. 방향 구간 내 편차가 크면 더 잘게 나누거나 메시를 유지한다.
- **블록 선택과 상주**는 공간 소유 범위, 해상 단계, 원본·굽기 판과 형식별로 구분한다. 기존 요청 우선순위·취소·형제 동시 게시를 빌리고 삼각형 디코더와 블록 해석기는 분리한다. 활성 블록만 모아 앞에서 뒤로 표본을 처리하고, 부분 점유는 공통 점유율 판정을 통과한 표본에만 깊이를 쓴다. 완전히 가리지 못한 블록 전면을 Hi-Z 차폐면으로 쓰지 않는다. 셀 한 변의 표본 수를 두 배로 늘리면 조밀 블록의 표본 수는 8배다. 유효 블록 수 × 블록당 표본 수 × 방향·재질을 포함한 표본 바이트와 인덱스·여백을 별도로 비교한다.
- **방향별 임포스터**는 [기존 구현](../../../../packages/rendering/src/features/geometry/impostors.ts#L21)이 있다. 메시·표면 쌍마다 8×8방향, 작은 투영은 한 장, 그 외는 세 방향을 써서 깊이와 교차를 찾는다. [변경 주기](../../../../packages/rendering/src/features/geometry/impostors.ts#L145)는 `scene.impostors.revision`에 묶인다. `mesh.impostor`와 양수 임계값을 만족해야 하며 [발광 표면](../../../../packages/rendering/tests/geometry.test.ts#L207)은 제외한다. [굽기](../../../../packages/rendering/src/features/geometry/impostors.ts#L233)·[복원](../../../../packages/rendering/src/features/geometry/impostors.ts#L445)의 고정 임계에서 얇은 잎이 사라지는지 따로 검사한다.
- **아틀라스 비용**은 켰을 때 기본 16쌍과 방향당 64²라면 한 변 4×8×64=2,048이다. 색 4, 법선 8, 재질 4, 깊이 4바이트로 네 장 합계 **80MiB**다. 두 출력 해상도에서 같은 자원 크기지만 4K에서 각 사진의 확대 오차가 더 커질 수 있다. 상위 집합을 굽는 경우 배치 구성과 표면 판을 키에 더하고 시차·역광·가림 오차가 큰 방향에만 메시를 유지한다. 수용량을 넘긴 쌍은 원래 형상을 그려야 한다.

지형 이동 창은 같은 절대 셀의 높이와 법선을 공급한다. 지형 경계가 변형되어도 나무 뿌리와 대표의 기준점은 같은 높이 변화에 따라야 한다. 대표에 저장한 점유율을 확률 표본에서 한 번만 적용하고, 법선 분포는 현재 광원과 재질에서 읽는다. 이 경계를 두면 밝기 변화와 실제 객체 소실을 구별할 수 있다.

## 4. GPU와 호스트가 나눠 맡는 실행

[geometry 합성](../../../../packages/rendering/src/features/geometry/index.ts#L169)은 기능 요구에 따라 호스트 목록과 compute 구현을 선택한다. 하이브리드는 compute와 indirect가 모두 필요하다. [두 단계 가림](../../../../packages/rendering/src/features/geometry/occlusion.ts#L21)은 전 프레임에서 가려진 후보를 이번 프레임 깊이로 재검사한다. [역방향 깊이 피라미드](../../../../packages/rendering/src/features/geometry/pyramid.ts#L79)의 최솟값은 가장 먼 쪽이다. **부모의 가장 가까운 지점까지도 가림 영역 전체의 가장 먼 깊이 뒤에 있을 때**만 자손을 생략한다. 빈 배경, 근평면 교차, 움직인 가림체, 부분 점유의 불확실성이 남으면 후보를 유지한다. 전 프레임 힌트만으로 이번 프레임의 유일한 부모를 지우면 급선회 때 구멍이 생긴다.

| 구분 | 현재 접점 | 공간 계층을 합성할 때 지켜야 할 차이 |
| --- | --- | --- |
| WebGPU | 뷰별 GPU 페이지 순회, 목록 압축, 간접 제출, 조건부 전용 래스터와 하드웨어 경로 | 셀 후보를 먼저 좁히고 선택한 범위에만 장면 슬롯을 준다. 장치에서만 결정한 목록을 매번 CPU로 회수해 다시 펼치면 동기 비용이 생긴다. 호스트는 상주 가능한 셀 묶음을 준비하고 장치는 그중 현재 뷰에 기여하는 목록을 만든다. |
| WebGL 2 | 호스트의 [CPU 선택](../../../../packages/rendering/src/virtual/selection.ts#L54)과 [배치 목록](../../../../packages/rendering/src/scene/cull.ts#L354), 일반 래스터 | 동일 원본·허용 오차로 CPU가 셀과 상주 페이지를 고른다. 검증된 차폐 근거가 없으면 남긴다. 블록 전용 경로가 없으면 같은 시험을 통과한 메시·임포스터로 대체한다. 이를 충족하지 못하면 해당 조합은 미지원으로 기록한다. |
| 다중 뷰와 그림자 | [메시 선택 결과 공유](../../../../packages/rendering/src/features/geometry/index.ts#L173), CPU의 눈별 최대 오차, GPU의 뷰별 선택과 수요 병합 | 카메라 밖의 건물이 화면 안에 그림자를 드리울 수 있다. 카메라·광원·반사별로 필요한 범위를 구하고 원본과 상주만 공유한다. 한 선택을 공유할 때는 가장 정밀한 소비자까지 만족하는지 확인한다. |

[전용 래스터 분류](../../../../packages/rendering/src/features/geometry/raster.ts#L105)는 슬롯 0~65,534, 삼각형 1~65,535개, 근평면을 넘지 않는 작은 투영 등에 한정된다. [후보 표면](../../../../packages/rendering/src/virtual/gpu.ts#L137)과 [호스트 검사](../../../../packages/rendering/src/host/virtual.ts#L20)는 표준 불투명 재질과 정점 변형 여부도 확인한다. 알파 절단 수관에는 이 경로의 이득을 가정할 수 없다. 배치 순서를 바꾸면 적격 슬롯 수가 달라질 수 있어 무작위 순서와 거리순을 모두 비교한다.

[타일 상한](../../../../packages/rendering/src/host/virtual.ts#L209)은 16×16픽셀 타일 수의 절반과 작업 예산 중 작은 값이다. 예산이 충분할 때 깊이·소유자 각 4바이트에 해당하는 논리 용량은 아래와 같다. 다른 버퍼와 정렬은 제외했다.

| 원본 화면 | 전체 타일 | 최대 활성 타일 | 최대 활성 × 256 × 8바이트 |
| --- | ---: | ---: | ---: |
| 1920×1080 | 120×68 = 8,160 | 4,080 | 8,355,840 |
| 3840×2160 | 240×135 = 32,400 | 16,200 | 33,177,600 |

[초과 처리](../../../../packages/rendering/src/features/geometry/raster.ts#L173)는 소프트웨어 경로를 비우고 하드웨어 목록으로 되돌린다. 임계 전후의 전체 프레임 시간과 최종 누락을 모두 본다. [표면 복원](../../../../packages/rendering/src/features/geometry/resolve.ts)이 읽는 타일 소유자는 그 경로에서의 승자다. 최종 기여한 실물 메시 수를 검증하려면 일반 드로·임포스터·복셀과의 깊이 경쟁이 끝난 후 표본별 표현 종류, 원본 ID와 세대를 기록해야 한다. 페이지가 여럿이어도 한 원본으로 세고, 집합 대표의 원본 수를 직접 기여한 메시 수에 더하지 않는다.

<a id="area-4"></a>
## 5. 분야 4 · 적응형 지오메트리 14종

‘미확인’은 링크한 공용 형상 경로에서 해당 기능을 찾지 못했다는 뜻이다. 시험 열은 도입 판단에 필요한 후속 검증이다.

| 번호 | 기술 | 현재 상태와 근거 | 도입할 합성 | 판별 시험 |
| --- | --- | --- | --- | --- |
| 4.01 | Continuous LOD (CLOD) | [지형](../../../../packages/rendering/src/features/terrain/levels.ts#L3)은 연속 변형, [일반 메시](../../../../packages/rendering/src/features/geometry/lod.ts#L68)는 이산 단계와 전환 | 동일 경계 위치를 공유하는 지형·연결된 메시에서 오차로 변형량을 정한다. 대응점이 없는 집합은 상보 전환을 쓴다. | 경계 양쪽을 서로 다른 단계로 두고 균열·윤곽 이동과 뿌리 높이 차이를 잰다. |
| 4.02 | Hierarchical LOD (HLOD) | [배치별 트리](../../../../packages/rendering/src/virtual/hierarchy.ts#L10)는 개별 메시 내부 단위다. | 여러 배치를 소유한 셀을 먼저 선택하고 필요한 범위만 입력으로 내린다. | 화면을 고정하고 먼 원본만 늘려 원본 열람 수·슬롯 수·편집 후 재생성 범위를 센다. |
| 4.03 | Cluster-based LOD | [분할기](../../../../packages/rendering/src/virtual/builder.ts#L38)가 삼각형을 나누고 [페이지 선택](../../../../packages/rendering/src/virtual/selection.ts#L66)이 세분한다. | 공간 대표 안의 일부 형상만 페이지 단위로 더 읽는다. 경계의 위치와 재질 이음매를 보존한다. | 한쪽 절벽만 확대해 반대편의 불필요한 요청, 경계 균열과 UV 이음을 본다. |
| 4.04 | Screen Space Error (SSE) | [CPU](../../../../packages/rendering/src/virtual/selection.ts#L15)·[GPU](../../../../packages/rendering/src/features/geometry/hierarchy.ts#L86)에 투영 오차가 있다. | 실제 뷰별 H·화각·크기·변환과 집합 윤곽·점유·광량 한도를 함께 적용한다. | 아래 150m 반례, 비균일 배율·화각 변화·여러 눈에서 경계와 이전 단계 유지를 대조한다. |
| 4.05 | Progressive Mesh | [기존 단순화](../../../../packages/rendering/src/features/geometry/simplify.ts#L19)는 단계별 인덱스를 만든다. 역순 분할 기록은 미확인이다. | 연속 표면에 한해 고정 기준점과 단계별 분할 기록을 비교 후보로 둔다. | 순간이동 시 임의 단계까지 선행 복호화한 바이트·대기와 독립 페이지의 차이를 잰다. |
| 4.06 | Virtualized Geometry | [상주 관리](../../../../packages/rendering/src/virtual/residency.ts)·[선택기](../../../../packages/rendering/src/virtual/selection.ts#L66)에 루트와 자식 집합 교체가 있다. | 셀 선택 뒤 요청을 자산별로 합치고 형식별 페이지 해석과 취소를 분리한다. | [도착 조합](../../../../packages/rendering/tests/virtual-selection.test.ts#L52)에 셀 편집·지연·세대 교체를 더해 빠짐과 중복을 센다. |
| 4.07 | Meshlet Rendering | [페이지](../../../../packages/rendering/src/virtual/builder.ts#L8)는 잎 목표 2,048삼각형이며 작은 고정 상한 묶음과 전용 제출은 미확인이다. | 저장 페이지 안에 정점·삼각형 한도를 둔 묶음을 만들고 일반 인덱스 드로 또는 compute로 소비한다. | 같은 형상의 중복 정점·가시 묶음·간접 명령·압축 비용을 함께 비교한다. |
| 4.08 | Octahedral Impostor | [방향 아틀라스](../../../../packages/rendering/src/features/geometry/impostors.ts#L21)가 메시·표면 쌍에 있다. | 상위 대표의 구성 판까지 굽기 키에 포함하고 시점 사이 오차가 큰 구간을 표시한다. | 극점과 접힘 경계·한 장/세 장 전환을 통과해 윤곽과 재생성 횟수를 본다. |
| 4.09 | Depth Impostor | [깊이 교차 복원](../../../../packages/rendering/src/features/geometry/impostors.ts#L445)은 기존 선택 기능이다. | 군집의 공통 깊이·이전 위치를 게시하고 복수 깊이가 필요한 각도는 원본으로 유지한다. | 겹친 가지 사이의 뒤쪽 물체, 근경 횡단, 반사 시점에서 앞뒤 순서·모션을 대조한다. |
| 4.10 | Sparse Voxel Octree (SVO) | [삼각형 디렉터리](../../../../packages/rendering/src/virtual/types.ts)에서 복셀 인덱스는 미확인이다. | 자식 점유 마스크와 블록 참조를 가진 트리를 평탄 희소 블록 표와 비교한다. | 빈 공간 비율을 바꿔 노드·탐색·갱신 바이트와 방향별 투과 오차를 잰다. |
| 4.11 | Point-based Rendering | [공용 드로](../../../../packages/rendering/src/features/geometry/draw.ts)에 원경 점 집합 복원 경로는 미확인이다. | 점 원본에 한해 투영 반경·깊이와 표본 신뢰도를 갖는 대표로 비교한다. | 확대와 측면 이동에서 빈 픽셀·앞면 번짐과 표면 재구성 비용을 잰다. |
| 4.12 | Surfel Rendering | [기존 표면 복원](../../../../packages/rendering/src/features/geometry/resolve.ts)에서 면적·방향을 가진 원반 표본은 미확인이다. | 위치·법선·면적·재질별 원반을 투영하고 중복 면적을 조절해 현재 조명에 연결한다. | 비스듬한 경사면의 구멍, 겹침으로 인한 밝기 증가와 재조명 오차를 본다. |
| 4.13 | Gaussian Splatting | [불투명 형상 합성](../../../../packages/rendering/src/features/geometry/index.ts)에서 가우시안 투과 합성은 미확인이다. | 촬영 기반 원경에 한해 방향별 색·공분산·투과율과 타일 정렬을 독립 후보로 둔다. | 역방향 시점·일몰·편집 후 정렬 오류, 남은 그림자와 메모리를 검사해 채택 여부를 정한다. |
| 4.14 | Aggregate Geometry | [산포](../../../../packages/rendering/src/features/scatter.ts#L116)는 배치를 제공한다. 집합별 보존량을 가진 대표는 새로 필요하다. | 불연속 잎·자갈의 외곽과 방향별 빈 공간·반사 분포를 같은 소유 범위에서 산출한다. | 개별 크기 1px 미만에서도 빈터·외딴 가지·젖은 띠가 보이는지 원본과 대조한다. |

<a id="area-6"></a>
## 6. 분야 6 · GPU 기반 최적화 10종

| 번호 | 기술 | 현재 상태와 근거 | 도입할 합성 | 판별 시험 |
| --- | --- | --- | --- | --- |
| 6.01 | GPU-driven Rendering | [GPU 준비](../../../../packages/rendering/src/virtual/gpu.ts#L106)와 [장치 순회](../../../../packages/rendering/src/features/geometry/hierarchy.ts#L118)가 나뉜다. | 호스트의 상주 후보와 장치의 뷰별 셀·페이지 선택을 잇고 지연 요청만 회수한다. | 급선회·늦은 보고서에서 같은 프레임의 드로가 과거 피드백에 매이지 않는지 본다. |
| 6.02 | GPU Instancing | [배치 목록](../../../../packages/rendering/src/scene/cull.ts#L354)과 [그리기](../../../../packages/rendering/src/features/geometry/draw.ts)가 있다. | 선택한 원본과 대표를 호환 형상·표면별로 모으고 지역 슬롯에서 안정 ID를 찾는다. | 같은 바위의 변환·색·세대를 섞어 명령 수, 직접 기여 ID와 슬롯 재사용 오류를 센다. |
| 6.03 | GPU Frustum Culling | [카메라 목록](../../../../packages/rendering/src/features/geometry/index.ts#L143)과 [페이지 투영](../../../../packages/rendering/src/features/geometry/hierarchy.ts#L86)이 경계를 검사한다. | 셀에 변위 여유를 포함하고 소비자별 절두체에서 안전하게 제외한 자손만 건너뛴다. | 시야 가장자리의 흔들리는 나무와 화면 밖 그림자 투사체를 포함해 잘못 제외한 수를 센다. |
| 6.04 | Hierarchical Occlusion Culling | [두 단계 가림](../../../../packages/rendering/src/features/geometry/occlusion.ts#L21)은 인스턴스 중심이다. | 확실히 가려진 셀부터 자손 열거를 줄이고 불확실한 셀을 현재 깊이로 재검사한다. | 문이 열리거나 능선을 넘는 첫 프레임의 누락과 실제 절약한 방문 수를 잰다. |
| 6.05 | Hierarchical Z-Buffer (Hi-Z) | [역방향 깊이 축소](../../../../packages/rendering/src/features/geometry/pyramid.ts#L79)가 있다. | 빈 픽셀과 부분 점유를 관통한 배경까지 고려해 보수적으로 비교한다. | 한 픽셀 틈, 홀수 크기 끝단, 근평면 교차가 거짓 차폐를 만들지 검사한다. |
| 6.06 | GPU LOD Selection | [일반 LOD](../../../../packages/rendering/src/features/geometry/lod.ts#L68)와 [가상 선택](../../../../packages/rendering/src/features/geometry/hierarchy.ts#L118)이 있다. | 셀과 내부 페이지의 허용 오차를 합성하고 뷰·원본·표현 판별로 이력을 분리한다. | 상주 조합·문턱 직전과 직후·슬롯 교체에서 동일 단일 뷰 CPU 기준과 대조한다. |
| 6.07 | Indirect Drawing | [목록 생성](../../../../packages/rendering/src/features/common/culling.ts#L221)과 [실행 요구](../../../../packages/rendering/src/features/geometry/index.ts#L169)가 있다. | 지역 목록마다 명령 범위와 상한을 명시하고 호스트 제출도 동일 소유 범위를 사용한다. | 빈 목록·경계 용량·초과에서 누락과 이전 프레임의 남은 명령을 검사한다. |
| 6.08 | Compute-based Rasterization | [조건부 삼각형 경로](../../../../packages/rendering/src/features/geometry/raster.ts#L105)가 있다. 복셀 처리는 새로 필요하다. | 작은 삼각형과 활성 블록을 각각 분류하고 공통 깊이·재질에 맞춰 복원한다. | 알파 수관·근평면·슬롯 한계·타일 초과에서 전체 비용과 하드웨어 대조 화질을 잰다. |
| 6.09 | Visibility Buffer | [전용 타일](../../../../packages/rendering/src/features/geometry/raster.ts#L173)과 [소유자 복원](../../../../packages/rendering/src/features/geometry/resolve.ts)은 일부 경로에 있다. | 경로 간 깊이 경쟁 후 표본의 소유자·세대·표현과 점유 여부를 기록한다. | 같은 원본의 여러 페이지, 임포스터와 겹친 실제 메시에서 직접 기여 수를 독립 검산한다. |
| 6.10 | GPU-driven Work Compaction | [목록 압축](../../../../packages/rendering/src/features/common/culling.ts#L221)과 [타일 모으기](../../../../packages/rendering/src/features/geometry/raster.ts#L142)가 있다. | 셀·블록·타일별 살아남은 항목과 넘친 원본 범위를 보존하고 조밀하면 직접 경로와 비교한다. | 비어 있음·희소·가득 참·초과에서 초기화와 압축을 포함한 시간, 누락·중복을 잰다. |

<a id="replay"></a>
## 7. 재현 실험과 근거의 한계

저장소 루트, Node.js 24.18.0과 설치된 `tsx`에서 실행했다. 동일한 위치에 배치한 합성 입력으로 패킹과 CPU 선택을 분리한다. 첫 반복에는 루트 슬롯만 제공한다. 두 번째 반복에서는 자식 b가 빠진 경우와 모두 있는 경우를 비교하고 매번 선택기를 새로 만들어 이전 이력을 배제한다.

```sh
cd packages/rendering
node --import tsx --input-type=module <<'JS'
import { packGeometryHierarchy } from './src/virtual/hierarchy.ts'
import { createPageSelector } from './src/virtual/selection.ts'
import { boxMesh } from './src/scene/meshes.ts'
const page = (id, children = []) => ({
  id, children, center: [0, 0, 0], radius: 1, error: children.length ? 0.1 : 0,
  triangles: 12, bytes: 1024, hash: 1
})
const pages = [page('r', ['a', 'b']), page('a'), page('b')]
const meshes = [{ id: 'r', root: 'r', pages }]
const placements = Array.from({ length: 10000 }, (_, i) => ({
  id: String(i), mesh: 'r', surface: 's', position: [0, 0, -150]
}))
for (const n of [1, 10000]) {
  const t = packGeometryHierarchy(meshes, placements.slice(0, n),
    (i, p) => p.id === 'r' ? Number(i.id) : undefined)
  console.log(n, t.nodeCount, t.nodes.byteLength, t.ranges.byteLength, t.feedbackWords)
}
const source = new Map(pages.map(p => [p.id, boxMesh(p.id, 1)]))
const camera = { position: [0, 0, 0], rotation: [0, 0, 0, 1], near: 0.1, fov: Math.PI / 3 }
for (const size of [[1920, 1080], [3840, 2160]]) {
  for (const missing of [false, true]) {
    const result = createPageSelector(meshes)([placements[0]], [{ camera, size }],
      id => missing && id === 'b' ? undefined : source.get(id), 1)
    console.log(size[0], missing, result.cuts.get('0').join('+'), result.fallbacks)
  }
}
JS
```

앞 두 행은 배치 수, 노드 수, 노드 바이트, 범위 바이트, 피드백 워드 수다. 뒤 네 행은 너비, b 누락 여부, 선택한 페이지, 상위 대체 횟수다.

```text
1 3 144 8 7
10000 30000 1440000 80000 7
1920 false r 0
1920 true r 0
3840 false a+b 0
3840 true r 1
```

루트만 상주해도 노드 수는 배치 수의 세 배이며, 동일한 세 페이지의 피드백은 7워드로 유지된다. 시야각 60°, 거리 150m, 반지름 1m, 오차 0.1m에서 약 0.628px와 1.255px가 나온다. 문턱 1px이면 4K에서 두 자식이 필요하다. b가 없을 때 루트만 유지해 빈틈은 막지만 **그 프레임은 목표 오차를 초과한다**. 대체 횟수 외에도 초과 픽셀·면적과 지속 시간을 별도 기록해야 한다.

기존 테스트는 저장소 루트에서 다음 다섯 파일을 실행했다.

```sh
cd packages/rendering && node --import tsx --test --test-concurrency=2 --test-reporter=tap tests/{geometry,virtual-selection,virtual-host,virtual-residency,virtual-world}.test.ts
```

37건 통과, 실패·취소·건너뜀 각 0건이었다. [부분 도착과 다중 뷰](../../../../packages/rendering/tests/virtual-selection.test.ts#L52), [세대와 수요](../../../../packages/rendering/tests/virtual-world.test.ts#L140), [호스트](../../../../packages/rendering/tests/virtual-host.test.ts#L100), [구성별 계획](../../../../packages/rendering/tests/geometry.test.ts#L349) 등을 확인한 범위다. 이 실험은 실제 월드 1억 배치, GPU 순회·화면, WebGL 2 실기, 복셀 품질, FHD·4K 성능을 검증하지 않는다. [기존 전용 래스터 시험](../../../../packages/rendering/tests/virtual-raster.test.ts#L91)과 [복원 시험](../../../../packages/rendering/tests/virtual-resolve.test.ts#L111)은 [별도 27파일 회귀 검사](analysis-verification.ko.md#6-재현-명령)에 포함했다.
