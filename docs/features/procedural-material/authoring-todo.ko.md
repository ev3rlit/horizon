# 머티리얼 제작 TODO

2026-12-27 · [기존 구현 기록](progress.ko.md) · [설계](contract.ko.md) · [실행 결과와 검증 범위](#verification)

일반 에디터의 캔버스에서 작업한다. 사용자가 배치한 각 패널은 같은 선언을 읽는다. 함수 노드와 연결선은 캔버스에 직접 표시한다. 함수를 옮겨도 선언은 유지되고, 포트를 연결하면 재질을 다시 계산한다. 제안한 패널, 그래프 오브젝트, 위젯과 연산을 원래 분류에 따라 추적한다.

<a id="canvas"></a>

## 캔버스에 직접 배치하기

**표면 합성**은 라이브러리와 미리보기를 양쪽에 놓은 일반 캔버스 배치다. 다른 공간 캔버스에도 **함수 라이브러리**를 추가하면 그 캔버스에서 합성할 수 있다. 함수마다 도구 창을 만들지 않는다. 노드와 패널은 같은 카메라와 미니맵을 쓴다.

| 하고 싶은 일 | 조작 |
| --- | --- |
| 원하는 위치에 함수 놓기 | 빈 곳을 두 번 클릭하거나 우클릭하고 이름을 입력한 뒤 Enter를 누른다. 라이브러리에서 직접 끌어와도 된다. |
| 연결하면서 다음 함수 만들기 | 출력에서 빈 곳으로 드래그한다. 호환되는 함수와 입력을 골라 연결한다. 예를 들어 `crack.mask`에서 끌면 `moss.mask`와 `moss.amount`를 구별할 수 있다. |
| 기존 함수를 연결하거나 끊기 | 출력에서 입력으로 드래그하거나 두 포트를 차례로 누른다. 선을 두 번 누르면 해제된다. |
| 이동과 확대 | 빈 곳을 드래그하고 휠로 확대한다. 캔버스에 포커스를 두고 0을 누르면 노드와 도구가 모두 보인다. |
| 여러 노드 옮기기 | Shift를 누른 채 빈 곳에서 영역을 그리거나 노드 제목을 차례로 선택한다. 선택한 노드의 제목을 끈다. Alt를 누르면 스냅을 일시 해제한다. |
| 노드 검색과 자동 배치 | 캔버스를 클릭하고 ⌘/Ctrl + F로 이름을 찾는다. 검색창 아래 **자동 배치**를 누르면 직접 지정한 위치를 초기화한다. |
| 재질 편집 취소 | 캔버스에서 ⌘/Ctrl + Z를 누른다. Shift를 함께 누르면 다시 실행한다. 노드 이동은 재질 편집 이력에 추가되지 않는다. |

[캔버스 조작 구현](../../../packages/editor/src/MaterialPlane.tsx) · [포트 검색](../../../packages/editor/src/MaterialPicker.tsx) · [배치와 가시 영역](../../../packages/editor/src/material-spatial.ts) · [예전 패널 배치 변환](../../../packages/editor/src/model/material-migration.ts)

![균열 출력에서 빈 곳으로 끌어 이끼 함수의 호환 입력을 고르는 모습](verification/canvas-connect.png)

## 처음부터 새 표면 만들기

저장소 루트에서 `npm --prefix packages/editor run dev`를 실행한다. [표면 합성 캔버스](http://127.0.0.1:5743/?sample=materials)는 일반 에디터의 월드 탭 옆에 열린다. 다른 프로젝트에서는 캔버스 라이브러리의 **표면 합성** 또는 탐색기의 **머티리얼**에서 같은 배치를 연다. **도구**로 패널을 하나씩 추가하거나 복제할 수도 있다.

1. **함수 라이브러리 → 새로 만들기 · 예제 → 빈 머티리얼**을 고른다. 간단한 바탕만 필요하면 **기본 PBR**을 선택한다.
2. 캔버스 빈 곳을 두 번 누르고 `brick@1`을 검색해 Enter로 추가한다. **함수 속성**에서 `widthM`을 32 cm, `mortarM`을 6 mm로 넣는다. 단위 목록에서 cm와 mm를 먼저 고른다.
3. `noise@1`과 `crack@1`을 추가한다. 노이즈의 오른쪽 `value`를 누른 뒤 균열의 왼쪽 `mask`를 누른다. 선을 두 번 누르면 연결이 끊긴다. 속성의 참조 선택 목록에는 연결할 수 있는 출력만 보인다.
4. **노드 미리보기**에서 `crack.mask`를 고정한다. **표면 미리보기**는 최종 출력으로 둔다. 균열의 크기와 깊이를 바꿔 차이를 본다.
5. `crack.mask`를 빈 곳으로 끌고 `moss@1`의 `mask` 입력을 선택한다. 이끼의 `amount`와 색을 바꾼다. 줄눈까지 합친 사례는 [갈라진 벽돌과 이끼](../../../examples/rendering/materials/moss-wall.source.json)의 `grooves`에 있다.
6. `wet@1`을 추가한다. 기존 표면이 `from`으로 들어가고 새 표면이 최종 출력이 된다. **제작 도구 열기 → 시간과 날씨**에서 `weather.rain` 값을 바꾸거나 강우 이벤트를 기록한 뒤 **환경 입력 반영**을 누른다. **표면 미리보기**를 복제해 거칠기와 수분을 따로 본다.
7. **머티리얼 자산**에 `벽/이끼`로 등록한다. 작업공간에 등록된 자산은 **자산 포함 작업공간 저장**으로 보관한다. 라이브러리의 다운로드 아이콘은 선언과 사용자 함수만 저장한다. 다시 열었을 때 직접 배치한 위치까지 유지하려면 자산으로 등록해 작업공간을 저장한다. **월드 저장**은 게임 월드를 저장한다.
8. **제작 도구 열기 → 표면 할당**에서 **건물 입면**을 고른다. 외벽을 누르고 **파트에 할당**을 누른다. 면을 다시 누른 뒤 **원본 함수 찾기**로 돌아간다. **빈 창·창틀·기단에 예제 재질 채우기**는 직접 할당한 파트를 보존한다. 형상·할당·브러시는 별도 모델 JSON으로 저장할 수 있다.
9. 그래프에서 이끼를 선택하고 **함수 추출**에서 `amount`를 노출한다. 이름을 `MyMoss`로 정해 추출한 다음 **머티리얼 자산**에 저장한다. 외부 마스크와 바탕은 입력 포트로 승격된다.
10. `rock` 또는 `wood` 예제를 연다. 저장한 자산 아래 **이 자산의 함수 가져오기**를 누른다. `MyMoss@1`을 추가하고 노이즈를 새 마스크 입력에 연결한다. 강도를 0으로 줄이면 바탕이 다시 나타난다.
11. **AI 제안**에서 겨울 변형을 검토한다. 로컬 **겨울 변형**은 고정된 함수 조합이다. AI 응답 파일을 시험하려면 수정하지 않은 **갈라진 벽돌과 이끼**를 다시 열고 [겨울 응답](../../../examples/rendering/materials/winter-wall.proposal.json)을 불러온다. **변경 검토**에서 두 화면과 변경 명령을 확인하고 **변경 적용**을 누른다. `weather.snow`로 눈의 양을 바꾼다. 기준 판이 다르면 적용이 거절된다.

## 완료 표시와 검증 방법

체크는 소스에 해당 기능이 있고 연결 지점이나 재현 시험을 확인했다는 의미다. 별도 확인이 필요한 항목은 아래 검증 기록에 남긴다. 같은 기능을 여러 관점에서 추적하는 줄도 있어 줄 수를 기능 수로 사용하지 않는다.

## 2.1 탐색과 시작

[탐색기](../../../packages/editor/src/ui/Explorer.tsx) · [자산과 템플릿](../../../packages/editor/src/MaterialAssets.tsx) · [검색과 문서](../../../packages/editor/src/MaterialGraph.tsx) · [리소스](../../../packages/editor/src/MaterialPaint.tsx)

- [x] 2.1.1 프로젝트 탐색기 · 생성 이동 복제 삭제
- [x] 2.1.2 에셋 브라우저 · 검색 썸네일 드래그
- [x] 2.1.3 함수 라이브러리 · 검색 추가
- [x] 2.1.4 함수 문서 · 입출력 단위 예제
- [x] 2.1.5 사용자 머티리얼 라이브러리
- [x] 2.1.6 템플릿 · 빈 선언 기본 PBR 다층
- [x] 2.1.7 리소스 · 이미지 HDRI 마스크 메시
- [x] 2.1.8 즐겨찾기

## 2.2 합성 오브젝트

[캔버스](../../../packages/editor/src/MaterialPlane.tsx) · [입력과 레이어](../../../packages/editor/src/MaterialControls.tsx) · [선언 편집](../../../packages/editor/src/MaterialAssets.tsx) · [브라우저 시험](../../../packages/editor/tests/material.mjs)

- [x] 2.2.1 캔버스에 직접 배치하는 함수 그래프 · 생성 연결 해제 삭제 교체
- [x] 2.2.2 미리보기가 있는 함수 노드
- [x] 2.2.3 입력 포트 · 값 호환 후보
- [x] 2.2.4 다중 출력 포트
- [x] 2.2.5 연결선
- [x] 2.2.6 함수 인스펙터
- [x] 2.2.7 합성 트리
- [x] 2.2.8 레이어 스택 · 순서 비활성화
- [x] 2.2.9 마스크 편집
- [x] 2.2.10 최종 출력 편집
- [x] 2.2.11 함수 그룹
- [x] 2.2.12 함수 추출
- [x] 2.2.13 함수 인터페이스
- [x] 2.2.14 의존성 뷰
- [x] 2.2.15 선언 편집 · JSON YAML 양방향
- [x] 2.2.16 내비게이터 · 미니맵 검색
- [x] 2.2.17 주석

## 2.3 공통 입력

[입력 타입에 맞는 위젯](../../../packages/editor/src/MaterialControls.tsx) · [레벨과 채널](../../../packages/editor/src/MaterialPaint.tsx) · [히스토그램](../../../packages/editor/src/MaterialPreview.tsx)

- [x] 2.3.1 숫자 입력
- [x] 2.3.2 슬라이더
- [x] 2.3.3 범위 슬라이더
- [x] 2.3.4 색상 선택
- [x] 2.3.5 그라디언트 편집
- [x] 2.3.6 커브 편집
- [x] 2.3.7 레벨 편집
- [x] 2.3.8 히스토그램
- [x] 2.3.9 벡터 편집
- [x] 2.3.10 변환 기즈모
- [x] 2.3.11 시드 조절
- [x] 2.3.12 열거형 선택
- [x] 2.3.13 텍스처 슬롯
- [x] 2.3.14 참조 선택
- [x] 2.3.15 파라미터 바인딩
- [x] 2.3.16 단위 입력

## 2.4 독립적으로 고정 가능한 관찰 도구

[패널 정의](../../../packages/editor/src/panels/material.ts) · [2D](../../../packages/editor/src/MaterialPreview.tsx) · [3D](../../../packages/editor/src/MaterialModel.tsx) · [독립 고정과 재개 시험](../../../packages/editor/tests/material-canvas.test.ts)

- [x] 2.4.1 임의 출력 2D 프리뷰
- [x] 2.4.2 3D 뷰포트
- [x] 2.4.3 채널 뷰어
- [x] 2.4.4 다중 채널 뷰어
- [x] 2.4.5 노드 프리뷰
- [x] 2.4.6 반복 타일 프리뷰
- [x] 2.4.7 UV 뷰어
- [x] 2.4.8 높이 뷰어
- [x] 2.4.9 픽셀 검사
- [x] 2.4.10 머티리얼 비교
- [x] 2.4.11 조명 · HDRI 방향 노출
- [x] 2.4.12 형상 · 구 평면 원통 사용자 메시
- [x] 2.4.13 거리별 프리뷰
- [x] 2.4.14 동적 프리뷰

## 2.5 장면과 연결

[표면 할당](../../../packages/editor/src/material-model.ts) · [모델 재개 시험](../../../packages/editor/tests/procedural-domain-model.test.ts) · [상태와 브러시](../../../packages/editor/src/MaterialPaint.tsx)

- [x] 2.5.1 머티리얼 슬롯
- [x] 2.5.2 오브젝트 파트 면 할당
- [x] 2.5.3 3D 표면 선택에서 원본 추적
- [x] 2.5.4 형상 속성 · 높이 경사 곡률 두께 방향
- [x] 2.5.5 매핑 · UV 평면 삼면 월드
- [x] 2.5.6 머티리얼 인스턴스
- [x] 2.5.7 변형 편집
- [x] 2.5.8 환경 바인딩
- [x] 2.5.9 게임플레이 · 체력 GAS 이벤트
- [x] 2.5.10 표면 페인팅

## 2.6 검증과 배포

[진단과 검토](../../../packages/editor/src/MaterialReview.tsx) · [채널 교환과 품질](../../../packages/editor/src/MaterialExchange.tsx) · [교환 시험](../../../packages/editor/tests/material-exchange.test.ts)

- [x] 2.6.1 프로파일러 · CPU GPU 메모리
- [x] 2.6.2 실행 계획
- [x] 2.6.3 캐시 검사
- [x] 2.6.4 진단
- [x] 2.6.5 이력
- [x] 2.6.6 베이크 관리자
- [x] 2.6.7 내보내기 · PNG EXR KTX2 GLB MaterialX
- [x] 2.6.8 Poly Haven 참조 뷰어
- [x] 2.6.9 품질 분석
- [x] 2.6.10 파라미터 탐색
- [x] 2.6.11 AI 보조
- [x] 2.6.12 AI 변경 검토

## 4.1 선언과 명령

[호출 명령과 초안](../../../packages/rendering/src/features/material/graph.ts) · [포트와 스키마](../../../packages/rendering/src/features/material/graph-catalog.ts) · [그래프 시험](../../../packages/rendering/tests/material-graph.test.ts) · [CLI 시험](../../../packages/cli/tests/material-graph.test.ts)

- [x] 4.1.1 함수 합성
- [x] 4.1.2 머티리얼 선언
- [x] 4.1.3 함수 레지스트리
- [x] 4.1.4 함수 스키마
- [x] 4.1.5 타입 포트
- [x] 4.1.6 그래프 편집
- [x] 4.1.7 불완전 초안
- [x] 4.1.8 그래프 투영
- [x] 4.1.9 선언과 그래프 양방향
- [x] 4.1.10 함수 추출
- [x] 4.1.11 파라미터 노출
- [x] 4.1.12 함수 검색
- [x] 4.1.13 버전 관리
- [x] 4.1.14 통합 명령 API

## 4.2 재사용할 기본 연산

[함수](../../../packages/rendering/src/features/material/operators.ts) · [기본 선언](../../../packages/rendering/src/features/material/primitives.ts) · [필터](../../../packages/rendering/src/features/material/image-filter.ts) · [획과 분포](../../../packages/rendering/src/features/material/painting.ts) · [이미지 시험](../../../packages/rendering/tests/procedural-domain-image.test.ts)

- [x] 4.2.1 수학 · Add Multiply Divide Power Remap Smoothstep
- [x] 4.2.2 노이즈 · Value Gradient Simplex FBM Ridged Worley Gabor
- [x] 4.2.3 패턴 · Brick Tile Checker Weave Stripes Hexagon
- [x] 4.2.4 분포 · Scatter Poisson Disk Jitter Density Random Placement
- [x] 4.2.5 좌표 · UV Object World Polar Cylindrical Spherical
- [x] 4.2.6 변환 · Rotate Scale Translate Warp Twist Repeat
- [x] 4.2.7 거리장 · Shape Union Subtract Intersect Smooth
- [x] 4.2.8 색 · Gradient Map HSV Curve Levels Color Balance
- [x] 4.2.9 혼합 · Multiply Screen Overlay Height Blend Alpha Blend
- [x] 4.2.10 필터 · Blur Gaussian Directional Sharpen
- [x] 4.2.11 고급 필터 · Slope Blur Nonuniform Blur Vector Warp
- [x] 4.2.12 형태 · Dilate Erode Open Close Outline
- [x] 4.2.13 영역 · Flood Fill Connected Components Distance Transform
- [x] 4.2.14 디테일 · Height→Normal Curvature AO Cavity
- [x] 4.2.15 이미지 · Sampling Resampling Channel Packing
- [x] 4.2.16 타일 · Seamless Make It Tile Stochastic
- [x] 4.2.17 드로잉 · Shape Splatter Path Curve Stamp Tile Sampler

## 4.3 펼쳐서 바꾸고 다시 쓰는 표면 함수

[표면 함수](../../../packages/rendering/src/features/material/collection.ts) · [프로젝트 레시피](../../../examples/rendering/materials/recipes.ts) · [전수 베이크 및 MyMoss](../../../packages/rendering/tests/procedural-collection.test.ts) · [MyRust 재사용](../../../packages/editor/tests/material-review.test.ts)

- [x] 4.3.1 Base Surface Coating Paint Substrate
- [x] 4.3.2 Grain Pore Aggregate Fiber Micro Scratch
- [x] 4.3.3 Crack Fracture Chipping Peeling
- [x] 4.3.4 Weathering Aging Fading Oxidation
- [x] 4.3.5 Rust Corrosion Brushing Anodizing · Rust를 펼쳐 MyRust로 재사용
- [x] 4.3.6 Dust Dirt Stain Mud Fingerprint
- [x] 4.3.7 Moss Lichen Organic Growth
- [x] 4.3.8 Wetness Puddle Water Flow Drying
- [x] 4.3.9 Snow Ice Frost Sand Deposition
- [x] 4.3.10 Strata Sediment Erosion Mineral Vein
- [x] 4.3.11 Annual Ring Knot Fiber Bark
- [x] 4.3.12 Weave Thread Fuzz Stitch
- [x] 4.3.13 Brick Mortar Concrete Plaster Tile

## 4.4 모델링 연동

[형상 속성과 변위](../../../packages/rendering/src/features/material/geometry.ts) · [거리](../../../packages/rendering/src/features/material/geometry-distance.ts) · [모델 연결](../../../packages/rendering/src/features/material/exchange-static.ts) · [왕복 시험](../../../packages/rendering/tests/procedural-exchange.test.ts)

- [x] 4.4.1 메시 파트 면 할당
- [x] 4.4.2 UV 차트와 좌표
- [x] 4.4.3 월드 삼면 투영
- [x] 4.4.4 곡률 경사 높이 마스크
- [x] 4.4.5 두께 거리
- [x] 4.4.6 모델링 속성 → 함수
- [x] 4.4.7 모델링 연산 결과 입력
- [x] 4.4.8 모서리 마모와 홈 오염
- [x] 4.4.9 지형 접촉
- [x] 4.4.10 선언형 브러시 재생
- [x] 4.4.11 높이에 따른 실제 형상 변위

## 4.5 평가와 렌더링

[실행 계획](../../../packages/rendering/src/features/material/planning.ts) · [공통 연산과 중간값](../../../packages/rendering/src/features/material/graph-evaluation.ts) · [워커 시험](../../../packages/editor/tests/material-worker.test.ts) · [GPU 표면 검증](../../../packages/rendering/tests/gpu/procedural-material.test.ts) · [페이지 검증](../../../packages/rendering/tests/gpu/procedural-runtime.test.ts)

- [x] 4.5.1 렌더 그래프 컴파일
- [x] 4.5.2 CPU WebGPU WebGL2 일치 · 벽 시편과 가상 페이지의 수치 허용 오차 기준
- [x] 4.5.3 직접 평가 베이크 혼합
- [x] 4.5.4 캐시
- [x] 4.5.5 가상 페이지
- [x] 4.5.6 임의 중간값
- [x] 4.5.7 변경 후속 연산만 재평가
- [x] 4.5.8 저해상도 → 고해상도
- [x] 4.5.9 여러 뷰 공유
- [x] 4.5.10 공통 부분식 제거
- [x] 4.5.11 함수별 시간과 메모리
- [x] 4.5.12 비동기 취소 마지막 유효 결과
- [x] 4.5.13 해상도별 필터링
- [x] 4.5.14 장치 한도

## 4.6 물리와 시간

[이벤트 리플레이](../../../packages/rendering/src/features/material/environment.ts) · [GAS 옵서버](../../../packages/rendering/src/features/material/environment-attributes.ts) · [질량과 손상 시험](../../../packages/rendering/tests/procedural-domain-state.test.ts)

- [x] 4.6.1 확산 건조
- [x] 4.6.2 침식 퇴적
- [x] 4.6.3 손상 균열
- [x] 4.6.4 질량 보존과 복원
- [x] 4.6.5 게임 이벤트
- [x] 4.6.6 날씨
- [x] 4.6.7 GAS 속성
- [x] 4.6.8 시간 재생
- [x] 4.6.9 오브젝트 간 전이
- [x] 4.6.10 광학 모델 연동

## 4.7 자산과 외부 교환

[작업공간 저장](../../../packages/editor/src/model/package.ts) · [인스턴스 재연결](../../../packages/editor/src/MaterialAssets.tsx) · [외부 파일과 측정](../../../packages/editor/src/MaterialExchange.tsx) · [제안 검토](../../../packages/editor/src/MaterialReview.tsx)

- [x] 4.7.1 프로젝트 자산
- [x] 4.7.2 사용자 함수 라이브러리 영속화
- [x] 4.7.3 의존성
- [x] 4.7.4 인스턴스 변형
- [x] 4.7.5 채널 베이크
- [x] 4.7.6 PNG EXR KTX2 GLB MaterialX
- [x] 4.7.7 외부 PBR 맵 입력
- [x] 4.7.8 공유 재연결
- [x] 4.7.9 품질 평가
- [x] 4.7.10 역최적화
- [x] 4.7.11 AI 생성과 변경 검토

## 5 기존 엔진에서 재사용할 계약

[프로젝트 호스트](../../../examples/rendering/materials/tool.ts) · [패널 등록](../../../packages/editor/src/model/registry.ts) · [캔버스 선언](../../../packages/editor/src/panels/recipes.ts) · [공용 명령](../../../packages/cli/src/material.ts)

- [x] 5.1 composition.library
- [x] 5.2 defineFeature
- [x] 5.3 rendering.source
- [x] 5.4 Field와 Surface
- [x] 5.5 compileContexts
- [x] 5.6 applyMaterialVariant
- [x] 5.7 PanelRegistry와 declarePanel
- [x] 5.8 Workspace와 Canvas
- [x] 5.9 Project Explorer
- [x] 5.10 API 검색
- [x] 5.11 Modeling
- [x] 5.12 Render Graph
- [x] 5.13 CLI
- [x] 5.14 Result와 EngineIssue

## 6 코드 없이 재현할 제작 흐름

[조작 시험](../../../packages/editor/tests/material.mjs) · [함수 재사용과 변경 검토](../../../packages/editor/tests/material-canvas.test.ts) · [건물과 모델](../../../packages/editor/tests/procedural-domain-model.test.ts)

- [x] 6.1 빈 선언 생성
- [x] 6.2 벽돌 추가
- [x] 6.3 치수와 줄눈 조절
- [x] 6.4 노이즈와 균열 합성
- [x] 6.5 중간 마스크 확인
- [x] 6.6 홈에 이끼 배치
- [x] 6.7 weather.rain 연결
- [x] 6.8 건물 적용
- [x] 6.9 이끼 함수 추출
- [x] 6.10 바위와 목재에서 재사용
- [x] 6.11 AI 겨울 변형 제안 검토

## 7 구현 우선순위

[기존 P0~P4 구현 기록](progress.ko.md) · [제작 도구 진입점](../../../packages/editor/src/material.tsx)

- [x] 7.1 범용 함수 그래프
- [x] 7.2 에디터 오브젝트와 위젯
- [x] 7.3 레지스트리와 검색
- [x] 7.4 중간 미리보기
- [x] 7.5 함수 라이브러리
- [x] 7.6 기본 연산
- [x] 7.7 모델링과 월드
- [x] 7.8 점진 평가
- [x] 7.9 동적 물리
- [x] 7.10 품질과 AI

<a id="verification"></a>

## 제작 도구 확장 후 검증

2026-12-27에 202개 추적 항목을 각 항목의 시험 범위에서 확인했다. **4.5.2는 아래의 작은 시편으로 확인했다.** 엔진과 프로젝트를 합쳐 함수 라이브러리에 110개가 보인다. [제작 도구 40종](../../../packages/editor/src/panels/material.ts)에 [비의 공방 플레이 탭](courtyard.ko.md)을 추가했다. 그래프, 선언, 함수 속성, CLI가 같은 명령으로 같은 원본을 수정한다.

| 브라우저에서 만든 재질 | 건물에 적용한 결과 |
| --- | --- |
| ![벽돌에서 균열과 이끼를 합성하고 빗물을 최종 출력으로 연결한 캔버스](verification/canvas-authoring.png) | ![직접 지정한 창턱을 유지하면서 빈 파트에 예제 재질을 할당한 건물](verification/04-facade.png) |
| [저장한 그래프 열기](verification/04-authored.material.json) | [형상과 파트별 할당 복원용 모델](verification/04-facade.json) |

**브라우저에서 확인한 순서**는 빈 선언, 폭 0.32 m의 벽돌, 균열, 이끼와 빗물이다. 균열의 마스크를 이끼의 입력에 직접 연결하고 중간 결과를 관찰했다. 그래프를 내보낸 뒤 자산이 포함된 작업공간에도 같은 선언이 들어 있는지 확인했다. 건물의 한 파트를 클릭해 그 재질을 지정하고 빈 파트를 채운 뒤 모델로 저장했다. 표면 할당 패널의 **모델 선언 열기**에서 위 파일을 읽을 수 있다. 별도의 빈 모델로 이 파일을 다시 열어 재질 5개, 기본값을 포함한 할당 39개, 선택한 파트의 그래프와 재렌더링한 화면의 선택을 확인했다. 앞의 11단계 중 노이즈 추가와 함수 추출 및 재사용은 별도 기능 시험에 포함된다.

| 검사 | 결과 |
| --- | --- |
| 엔진, 프로젝트 예제, CLI, 편집기 전체 단위 시험과 API 카탈로그 | 비의 공방 레벨·식물·표면 34개를 포함해 330개 통과. 실패, 취소, 건너뜀 0개 |
| 저장소 빌드, 편집기 프로덕션 빌드, 렌더링·CLI·편집기 타입 검사 | 통과. API 색인 생성 시 기존 `@everlight/compose#aggregation` 경고가 남는다. |
| [제작 도구 브라우저 조작](../../../packages/editor/tests/material.mjs) | 이전 Chromium 159 시험에서 위 제작 흐름, 잘못된 값 거절, 이전 판 복원, 마감별 값 보존, 겨울 변경안 검토·적용·실행 취소, 390 px 가로 넘침 검사를 통과했다. 추가로 3D 조명 전환을 포함해 다시 실행했을 때 2D 이전 판의 화면 캡처 파일이 일치하지 않았다. 검사 대상을 캔버스 RGBA 원본으로 변경했고, 공용 GPU가 다른 작업에 예약돼 새 검사는 미확인 상태다. |
| [비의 공방 브라우저 조작](courtyard.ko.md) | 8종 빌드에서 이동, 시점 전환, 날씨와 채널 비교, 캔버스에서 벽돌 폭 편집과 레벨 원복을 통과했다. 16종 빌드는 CPU 렌더와 편집기 단위 시험까지 확인했다. [측정 기록](verification/courtyard-checks.json) |
| [겨울 변경안](../../../examples/rendering/materials/winter-wall.proposal.json) | 원본이 바뀌면 거절한다. CLI에서 아래 명령으로 `valid: true`를 확인했다. 적용 후에는 눈의 양이 표본에 반영된다. |
| 공개 API 분류 검사 | 실패. 변경 전과 같은 87행의 오류가 남아 있다. 별도 검사인 API 카탈로그 시험은 통과했다. |
| 장치 대조 | [벽 굽기·복원](../../../packages/rendering/tests/gpu/procedural-material.test.ts)과 [가상 페이지·광학](../../../packages/rendering/tests/gpu/procedural-runtime.test.ts)을 WebGPU와 WebGL 2에서 재실행해 4개 통과. [수치 기록](verification/courtyard-device.tap)에서 CPU 대조와 각 허용 오차를 확인할 수 있다. 안뜰 전체의 WebGPU 출력이나 모든 함수 조합의 일치를 측정한 결과로 해석하지 않는다. |

### 캔버스 조작 시험

[브라우저 시험](../../../packages/editor/tests/material-plane.mjs)에서 더블클릭 추가, 라이브러리 드래그, 마스크 출력에서 새 함수 생성, 포트 변경과 한 번의 실행 취소를 확인했다. 선택한 두 노드가 같은 거리만큼 이동했고 이동 전후에 저장한 재질 JSON이 일치했다. 건물 파트의 **원본 함수 찾기**로 해당 함수를 선택한 상태의 캔버스로 돌아왔다.

[측정값](verification/canvas-gestures.json)과 [화면](verification/canvas-many.png)은 1530×980 브라우저에서 서로 독립적인 함수 200개를 불러와 마지막 항목을 검색한 결과다. 이 시점에 미니맵은 200개를 표시했고 작업 영역에는 12개의 노드 요소가 있었다. [별도 단위 시험](../../../packages/editor/tests/material-spatial.test.ts)에서 합성한 노드 1만 개와 연결선 9,999개의 배치 계산도 검사했다. 이 시험은 실제 머티리얼 컴파일이나 1만 개 노드의 브라우저 성능을 측정하지 않는다.

[이전 작업공간 시험](../../../packages/editor/tests/material-migration.test.ts)은 기본 배치의 가운데 그래프 영역을 해제하고 저장한 좌표를 캔버스 기준으로 옮긴다. 직접 바꾼 패널 배치는 유지한다. 같은 이름의 호출이라도 마감별로 위치를 보존한다.

### 재현 명령

워크트리 루트에서 실행한다. 전용 GPU 시험은 장치를 독점할 수 있을 때 순서대로 실행한다.

```sh
node --import tsx --test --test-concurrency=3 \
  packages/rendering/tests/procedural*.test.ts packages/rendering/tests/material-graph.test.ts \
  examples/rendering/materials/*.test.ts packages/cli/tests/material*.test.ts \
  packages/editor/tests/*.test.ts packages/capability/tests/catalog.test.ts
node --import tsx examples/rendering/materials/cli.ts author material \
  -f examples/rendering/materials/moss-wall.source.json --finish wall \
  --proposal examples/rendering/materials/winter-wall.proposal.json --dry-run --json
npm --prefix packages/editor run build
PRODUCTION=1 SOFTWARE_GPU=1 node --import tsx packages/editor/tests/material.mjs
PRODUCTION=1 SOFTWARE_GPU=1 node --import tsx packages/editor/tests/material-plane.mjs

PRODUCTION=1 MATERIAL_GL=1 SOFTWARE_GPU=1 node --import tsx packages/editor/tests/material.mjs
node --import tsx --test --test-concurrency=1 \
  packages/rendering/tests/gpu/procedural-material.test.ts \
  packages/rendering/tests/gpu/procedural-runtime.test.ts
```

### 현재 적용 범위

- **저장과 적용**. 자산과 사용자 함수는 작업공간에 들어간다. 모델 파일에는 형상, 재질 할당과 브러시가 들어간다. 외부 HDRI는 다시 불러온다. 미리보기에서 편집한 할당이 실행 중인 게임 월드에 자동으로 기록되지는 않는다.
- **입력과 내보내기**. 정적 GLB는 미리보기에서 가장 긴 변을 1 m로 맞춘다. 선언을 정적 PBR로 내보낼 때는 함수와 동적 입력의 손실을 승인해야 한다. MaterialX는 상수, 곱, 혼합과 표준 표면을 포함한 지원 부분집합만 처리하며 미지원 노드를 거절한다. 마스크 입력과 참조용 PBR 원본의 해상도는 구분한다.
- **미리보기와 측정**. 워커가 32×32에서 112×112로 미리보기를 갱신한다. 이 화면은 원본 크기의 베이크나 성능 측정에 사용할 수 없다. GPU 시간을 얻지 못하면 측정값을 비워 둔다. [기존 콘크리트 실험](progress.ko.md)은 새 함수 전체의 실사 품질을 증명하지 않는다.
- **AI**. [등록 함수](../../../packages/editor/src/MaterialReview.tsx)로 호스트가 공급자를 연결하거나 요청과 응답 파일을 교환할 수 있다. 이번 시험에서는 실제 변경 명령이 든 응답 파일을 사용했다. 실시간 외부 모델 호출은 시험하지 않았다. 내장 겨울 변형은 정해진 명령으로 만든다.
