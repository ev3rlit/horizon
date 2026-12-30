# Everlight Unified Path Tracing

2026-12-30 · **실시간과 오프라인 경로 추적의 통합 설계** · [렌더링](README.md) · [결정 이력](../../records/history.ko.md#렌더링) · [진행 기록](offline-path-tracing/progress.ko.md)

**이번 개선** · [5~7 fps의 원인](#bottlenecks) · [내부부터 출력까지 FHD 이상](#native-resolution) · [성능 P0~P7](#performance) · [개발 순서](offline-path-tracing/development.ko.md#performance) · [03 Ultra](offline-path-tracing/prompt.ko.md#implementation)

**현재 구현** · [03 통합 기록](offline-path-tracing/implementation.ko.md)에서 P5~P8의 실행 경로와 실기 결과를 확인한다. 기존 CPU·래스터와 GPU 추적 결과를 구분한다. [인수 시험 현황](offline-path-tracing/progress.ko.md)에 미달·미실행 범위를 남긴다.

**설계 읽기** · [여섯 영역의 합성](#composition) · [공유할 GPU 계산과 디노이징](#shared) · [실행 가능한 출력 선언](#outputs) · [인수 시험](#acceptance) · [측정과 중단 조건](offline-path-tracing/development.ko.md#measure)

**장면 읽기** · [공통 파동](#wave) → [재질과 장면 조립](#assembly) → [형상 합성](#shapes) → [거대 구조물](#structure) · [검은 사막](#desert) → [조립 검사](#probe)


검은 사막의 부유체를 가까이서 본다. 해를 반대편으로 옮기면 닳아 드러난 금속의 하이라이트가 반대쪽으로 넘어간다. 도장이 깨진 자리와 그 안에 쌓인 모래는 그대로다. 중앙 금빛 틈을 끄면 바로 옆 절단면에서 따뜻한 빛이 사라진다. 카메라를 뒤로 빼도 금이 사라졌다 다시 생기거나 스캔 선이 지면과 벌어져서는 안 된다.

**제작자는 이 장면을 한 번만 만든다.** 에디터에서 보던 프레임을 멈추고 출력할 때 렌더러만 고른다. 두 결과에서 같은 판을 선택하면 같은 인스턴스, 같은 마모 함수, 같은 입력값으로 돌아간다. 차이는 어떤 빛의 경로를 계산했고 표면을 얼마나 정밀하게 근사했는지로 설명할 수 있어야 한다.

**그 약속을 스캔 반경 한 값으로 시험한다.** 사막에서 반경을 64 m에서 80 m로 늘린다. 같은 7.68초에 금빛 선은 40.96 m에서 51.2 m로 옮겨 간다. 같은 지점의 눈금은 더 일찍 켜지고 금속에 반사된 선도 함께 이동한다. 모래 언덕과 외장판의 흠집은 움직이지 않는다. 거대 구조물에서는 거리 계산을 바꿔 같은 파동이 돌출된 교량과 움푹 팬 벽을 차례로 훑게 한다.

| 현재 고화질 정지 화면 · 오른쪽 사광 | 같은 카메라 · 왼쪽 사광 |
| --- | --- |
| ![부유체 오른쪽 외장판이 밝은 기존 래스터 캡처](../examples/spatial-fui/scans/renders/film/02-detail.png) | ![부유체 왼쪽 외장판이 밝은 기존 래스터 캡처](../examples/spatial-fui/scans/renders/film/02-detail-sun.png) |

[기존 캡처와 조작법](../examples/spatial-fui/scans/film.ko.md)에서 따온 **래스터 기준 화면**이다. 이미 광원 방향에 반응한다. 여기서 더 확인할 것은 실루엣을 파고드는 손상, 외장판 아래의 가림, 발광 틈에서 이웃 면으로 돌아오는 빛이다. 아래에서 현재 API로 조립해 검사한 예와 앞으로 추가할 경로 추적 계약을 구분한다.

## 1. 제작자가 바꾸는 한 가지

**한 시점에서 실시간 경로 추적을 멈추고 최종 출력을 누른다.** 실시간에 보던 교량의 가는 난간과 부유체의 흠집은 그 자리에 남고, 어두운 면의 밝은 점과 움직일 때의 깜빡임이 줄어야 한다. 두 장면 모두 같은 표면과 광원을 쓴다. 바뀌는 것은 한 프레임에 쓸 경로 수, 반사 깊이, 이전 프레임의 사용 여부와 결과를 전달하는 방법이다.

| 선택 | 계산과 복원 | 결과의 용도 |
| --- | --- | --- |
| 기존 실시간 래스터 | 기존 WebGPU·WebGL 2 문서의 가시성·조명·표시 | 기존 게임과 편집 화면을 유지하고 구도·조작 회귀를 확인한다. |
| **실시간 경로 추적** | 공통 GPU 추적, 프레임당 1 SPP·최대 3회 산란부터 측정. 신뢰할 수 있는 이전 표본을 재투영하고 공간 필터를 적용 | 카메라와 스캔이 움직여도 잔상 없이 읽히는지 확인한다. |
| **오프라인 경로 추적** | 같은 GPU 추적, 같은 시점에 256 SPP·최대 8회 산란. 원본을 저장하고 같은 공간 필터로 출력본을 파생 | 스틸과 영상 각 프레임의 원본·복원본을 대조하고 중간에 멈춰도 이어 만든다. |
| CPU 경로 추적 | 기존 Float64 실행기로 같은 시점과 조건을 다시 계산 | 수치 대조와 명시적 CPU 출력을 지원한다. 확산 기준기와 고표본 독립 검산도 유지한다. |

SPP는 **픽셀당 한 셔터 시각에 실제로 추적한 경로 수**다. 이전 프레임에서 가져온 값, 필터가 읽은 이웃과 보간한 픽셀은 세지 않는다. 위 수치는 통합판의 검증 설정이다. 16 SPP는 빠른 검토용으로 남긴다. 256 SPP 표기에는 모든 픽셀·시점의 개수 검증이 필요하며, 화질은 별도로 판정한다.


같은 장면의 기준은 **원본의 동일성과 관측 가능한 일치**다. 물체가 사라지거나 각인이 옮겨지거나 광원의 세기가 바뀌면 실패다. 간접광이나 미세한 그림자까지 두 영상의 픽셀 값이 같을 필요는 없다. 원인 분리를 위해 형상까지 같은 **대조 조건**과 각 렌더러의 오차 예산을 허용하는 **제작 조건**을 모두 둔다.

<a id="baseline"></a>
## 2. 지금 어디까지 되는가

<a id="bottlenecks"></a>
### 2.1 왜 1 SPP에서도 5~7 fps였나

**구조물은 교차 탐색, 사막은 추적 뒤의 복원과 표시부터 봐야 한다.** Apple M1 Max, Chrome 159, WebGPU에서 [실제 재생](offline-path-tracing/evidence/03-unified/runtime.json)의 연속 25장 사이 24구간은 각각 **5.02 / 7.42 fps**였다. 아래는 별도 [병목 실험](offline-path-tracing/evidence/03-unified/profile.json)이다. 1 SPP, 최대 3회 산란, 이력 8, 공간 3단, 시드 1306으로 182~193번 중 앞 2장을 뺀 10장 평균이다. 시계와 표본이 달라 이 합계의 역수로 화면 fps를 계산하지 않는다.

| 프레임당 ms | 구조물 160×240 | 사막 344×144 | 해석 |
| --- | ---: | ---: | --- |
| GPU 표면 정보 + 광량 추적 | 16.34 + 104.29 | 9.00 + 21.71 | GPU 타임스탬프. 두 패스가 각각 교차를 구한다 |
| 추적의 나머지 | 27.83 | 35.78 | 제출·대기·회수와 필름 처리 포함. 순수 전송 시간은 미분리 |
| 움직임·시간·공간 복원 | 20.14 | 18.90 | CPU 재투영과 GPU 공간 필터 사이에도 화면을 이동한다 |
| 표시와 색 변환 | 14.85 | 40.41 | 사막은 기본 변환 19.13 후 별도 룩 21.28 |
| 준비 등 나머지 | 8.83 | 11.21 | 장면 준비와 기타 호스트 비용 |
| **전체 경과** | **192.28** | **137.01** | 룩까지 측정. 해시·화면 게시 제외. 반올림 차이 있음 |

- **픽셀당 한 표본에도 광선은 여러 개다.** 별도 182~185번 계수에서 표면 정보와 본 추적을 합해 픽셀당 교차 질의는 5.07 / 2.69회, 배치·메시 BVH 노드 방문은 약 2015 / 199회, 삼각형 시험은 115 / 28회다. [배치 트리](../../../packages/rendering/src/tracing/packing/bvh.ts)의 분할 비용을 먼저 줄일 근거다. 정적 메시를 매번 다시 만드는 상황과 [배치 바이트 복사](../../../packages/rendering/src/tracing/packing/index.ts)는 구분한다.
- **작은 화면도 동기화가 많다.** 128픽셀 타일 4 / 6개 × 가이드·본 추적 두 번으로 [결과 대기](../../../packages/rendering/src/tracing/device.ts)가 8 / 12번 생긴다. [필름](../../../packages/rendering/src/tracing/film.ts)의 배열 검사·누적 뒤 [공간 필터](../../../packages/rendering/src/tracing/denoise/gpu.ts) 결과도 다시 읽는다. 할당 바이트와 실제 왕복 바이트를 별도로 센다.
- **같은 크기에서 바꿔 본 것.** 배치 트리만 표면적 휴리스틱(SAH) 16구간·잎당 최대 2개로 바꾸자 GPU 추적 중앙값은 119.90 → 56.95 / 28.84 → 22.45 ms였다. 한 묶음 제출, 유한값 검사 루프, 사용하지 않는 기본 표시 생략을 함께 적용한 실험의 전체 중앙값은 **190.35 → 93.40 / 132.45 → 67.60 ms**였다. 각각 최종 RGB 해시 12/12가 같았다. 각 실험은 자기 대조군과 비교한다. 효과를 더하지 않는다.
- **호스트 비용도 따로 줄었다.** 같은 유한값 검사를 인덱스 순회로 바꾸자 검사 중앙값은 14.45 → 1.60 / 17.95 → 2.10 ms였다. 타일을 한 묶음으로 처리한 별도 실험의 전체 중앙값은 189.80 → 154.60 / 133.50 → 106.95 ms였다. FHD에서는 장치 한도에 맞춘 묶음의 크기를 다시 측정한다.
- **남은 검증.** 이 실험 변경은 제품에 미적용이다. 선형 광량·ID·시간 안정성, 새 UI fps, WebGL 2와 FHD 성능은 미확인이다. 3회에서 1회로 산란을 줄인 실험은 RGB가 달라 제외했다. 저해상도에서 얻은 배율을 FHD에 곱해 달성 가능 속도로 제시하지 않는다. [집계기와 원본 지문](offline-path-tracing/evidence/03-unified/profile.mjs)으로 측정 범위를 확인한다.

<a id="native-resolution"></a>
### 2.2 해상도는 비용 조절 변수가 아니다

**실시간·검토·제작 모두 요청한 크기로 처음부터 끝까지 렌더링한다.** 유효 화상의 짧은 변 ≥ 1080, 긴 변 ≥ 1920인 정수 격자를 매 프레임 보장한다. 1920×1080과 1080×1920 모두 허용한다. 4K 요청을 FHD로 내리는 것도 실패다. CSS 크기, 여백과 레터박스, 내보내기 파일의 바깥 치수로 하한을 채울 수 없다.

| [고정 촬영안](offline-path-tracing/fixtures/02/native.json) | 실시간 = CPU 대조 = GPU 제작 | 한 시점에 1 SPP로 새로 평가할 픽셀 |
| --- | ---: | ---: |
| 거대 구조물 | 1280×1920 | 2,457,600 |
| 검은 사막 전경 | 2582×1080 | 2,788,560 |
| 검은 사막 근접 | 1400×1960 | 2,744,000 |

현재 [실시간 뷰](../../../examples/rendering/spatial-scan/print-view.tsx)의 크기 표와 [장면 관측](../../../examples/rendering/spatial-scan/offline.ts)의 기본 크기는 서로 다르고 둘 다 하한에 미달한다. 두 호스트와 [제작 도구](../../../examples/rendering/spatial-scan/gpu-export.mjs)는 같은 촬영 선언을 읽고, 실제 크기가 달라지면 해당 단계에서 실패해야 한다.

기존 자세와 수직 화각을 고정하고 화면비를 보존하는 짝수 크기로 잡았다. 사막 전경의 반올림 차이는 가로 0.5픽셀 이내다. [관측과 비용 계약](offline-path-tracing/contract.ko.md#native)은 이 크기에서 비교 영역과 기준 영상을 다시 만든다. 7.68초 스틸과 184/24초 영상 프레임은 다른 관측이다.

관측 → 첫 표면·광량 → 이력·공간 복원 → 표시·파일의 **유효 격자는 1:1**이다. 동적 축소, 반해상도 조명·복원, 격자 교대 추적, 이전 픽셀이나 생성 프레임으로 빈칸 채우기, 저해상도 확대는 제외한다. 타일과 작업 묶음은 같은 격자를 빠짐없이 나누는 수단이다. 시간이 넘으면 지연과 미달을 기록하고, 자원이 부족하면 요청·계획·실제 크기와 실패 단계를 보고한다. 과거 측정과 교차 하나를 검증하는 단위 시험은 제품 프레임으로 세지 않는다.

### 2.3 종전 CPU·래스터 기준선

[03의 두 영상](offline-path-tracing/evidence/03-resume/sequences.json)은 카메라가 움직이는 24 fps·12초·16 SPP 검토본이다. [04 측정](offline-path-tracing/measurements.ko.md)에서 256 SPP 스틸 한 장의 누적 시간 중앙값은 구조물 364.29초, 사막 전경 69.90초였다. 구조물에서 17.8억 개의 광선을 추적했다. 같은 256 SPP에서도 교량의 영역 오차는 0.18964로 벽의 0.02678보다 크다. 이 수치는 표시 전 정규화 오차다. 스틸의 비용·오차 기준만으로 영상의 노이즈와 깜빡임을 판정할 수 없다.

이전 장면 전용 영상은 고정 시점에서 구조물 48 SPP, 사막 64 SPP로 계산한 조명을 재사용했다. 하늘과 간접광에 깊이·법선·표면 구분을 이용한 필터를 적용하고 일부 반사 기여에 상한도 뒀다. 범용 CPU판에서는 프레임마다 경로를 다시 뽑으며 이 필터가 빠졌다. 두 영상은 카메라·조명·표본 수도 달라서 화질 개선 폭을 직접 비교할 수 없다. **같은 원시 광량에서 복원만 켜고 끄는 시험**과 **같은 관측을 CPU와 GPU에서 추적하는 시험**으로 나눈다.

### P0 이전의 출발점

아래는 `93df1ede`와 당시 공간 스캔에서 확인한 이관 전 상태다. 현재 구현은 [실행 예제와 검증 범위](offline-path-tracing/implementation.ko.md)를 기준으로 읽는다.


| 근거 | 그대로 쓸 것 | 연결할 부분 |
| --- | --- | --- |
| [선언과 합성](../../../packages/rendering/src/render.ts) · [합성 규칙](../../../packages/rendering/src/ir/compose.ts) | `render.define/compose/extend/override`, 문서 검증·직렬화, 계획 설명과 비교 | 어떤 선언이 물리적 입력을 제공하고 어떤 패스를 다른 계산으로 대체할 수 있는지 기록 |
| [장면과 카메라](../../../packages/rendering/src/scene/types.ts) · [시네마틱 연결](../../../packages/rendering/src/integration/cinematic.ts) | `RenderWorld`의 메시·인스턴스·재질 행·조명·환경, `ViewCamera`, 관측 시각과 권한 확인 | 호스트에서 읽은 값과 자산을 고정하고 화면 밖 반사체까지 같은 판에서 공급 |
| [재질 생성](../../../packages/rendering/src/features/material/define.ts) · [연산 기록](../../../packages/rendering/src/features/material/operation.ts) | `defineMaterial`이 셰이더와 `SurfaceGraph`를 함께 만든다. `defineMaterialOperation`은 입력과 출력을 검사한다. | 그래프가 없는 사용자 모듈, `material.expression@1`, 화면 미분에 의존하는 연산의 처리 |
| [형상](../../../packages/rendering/src/features/geometry/index.ts) · [정점 이동](../../../packages/rendering/src/features/geometry/draw.ts) | `geometry.displacement`가 `material.offset`의 이동량을 제한하고 가림 검사 경계를 넓힌다. | 기존 정점 사이까지 세분화하고 공유 모서리와 광선 교차를 일치시킬 계획 |
| [조명 기능](../../../packages/rendering/src/features/lighting/index.ts) · [CPU 기준기](../../../packages/reference/README.md) | 실시간 BRDF·환경 조명·반사 프로브, 비공개 CPU의 BVH·광원 표본화·다중 반사·선형 누적 | 동일 원본에서 두 계산을 준비하고, 금속·거칠기·하늘·발광 메시까지 처리 |
| [제작 출력](../../../packages/cinematic-production/src/render.ts) | `OutputJob`, 셔터 표본과 가중치, 프레임 공급, 취소와 입력 식별 | 한 시점의 경로 누적, 부분 재개, 선형 부가 영상과 공통 표시 변환 |

### 이관 전 공간 스캔의 F 전환이 대조군이 되기 어려운 이유

[장면 선택](../../../examples/rendering/spatial-scan/scans.ts)과 [뷰 갱신](../../../examples/rendering/spatial-scan/project.tsx)을 보면 `F`는 `scan.world(film)`, 렌더 문서, 카메라 노출 설정을 함께 바꾼다. [고화질 문서](../../../examples/rendering/spatial-scan/film.ts)는 태양 원판과 시점 표본을 바꿔 래스터 결과를 누적한다. 여기에 표본을 더 쌓아도 새로운 반사 경로가 생기지는 않는다.

| 장면 | 일반 → 고화질 인스턴스 | 좌우 외장 메시 `west + east`의 삼각형 | 두 모드의 `world.lights` |
| --- | ---: | ---: | ---: |
| [검은 사막](../../../examples/rendering/spatial-scan/desert.ts) | 194 → 1,594 | 144 → 1,328 | 0개 |
| [거대 구조물](../../../examples/rendering/spatial-scan/structure.ts) | 2,503 → 3,947 | 12 → 12 | 0개 |

두 예제의 `survey` 재질에는 `graph`가 없다. [표면 셰이더](../../../examples/rendering/spatial-scan/filmSurfaces.ts)가 재질, 일광, 가시성, 주변광과 발광을 합친 색을 돌려준다. `lights`가 비어 있어도 빛이 보이는 이유다. 이 색을 반사율로 넘기면 조명이 이중 적용되고, 반대로 월드의 광원 표만 옮기면 태양을 잃는다.

[기존 D06 실험](../../../examples/rendering/demos/reference/report.ko.md)은 좋은 출발점이다. [변환 코드](../../../examples/rendering/demos/reference/compare.ts)가 데모의 실제 메시·변환·기본색·카메라를 읽고 사각 광원은 별도로 지정한다. [CPU 입력](../../../packages/reference/src/scene.ts)은 삼각형·확산 반사율·일정한 환경색·직사각형 광원·투시 카메라로 제한된다. 이 범위의 수치 대조는 유지하고, 작품마다 광원과 장면을 다시 적는 부분을 공통 컴파일러로 옮긴다.

### 두 영상을 만든 CPU 실험에서 남은 중복

로컬 실험 `artifacts/scan-pt/`에서는 `export.mts`가 두 장면의 `world(true)`와 카메라를 읽었다. 구조물은 1024×1536·48 SPP, 사막은 1920×804·64 SPP로 고정 시점의 경로를 계산했다. 12초 동안 파면과 반사 기여는 저장한 교차 위치와 거리별 가중치로 갱신했다. 이 산출물은 Git 추적 대상에서 제외돼 있다. 아래 수치 검사는 이 파일 없이 실행할 수 있다.

| 한 값을 고칠 때 드러난 문제 | 이관 후 값의 소유자 |
| --- | --- |
| [사막](../../../examples/rendering/spatial-scan/desert.ts)의 `rangeMetres`와 `trace.cpp`의 `/64.f`가 따로 있다. 눈금은 미리 나눈 거리를 `extra`에 보관한다. | 예제 함수 `desertSweep`이 지면과 눈금의 거리 입력을 받는다. 눈금은 위치를 보관한다. |
| [구조물 표면](../../../examples/rendering/spatial-scan/filmSurfaces.ts)의 중심·세로 비율·거리와 C++의 `sand` 분기가 같은 계산을 반복한다. | 공간 필드가 거리를 정의한다. 실행기는 필드의 연산과 값만 읽는다. |
| 해의 방향, 발광 틈, 철망 구멍과 `display.h`의 신호 합성이 셰이더와 별개다. | 광원과 물리 채널, 정보 표시의 가림·광량 기여를 원본에 저장한다. |

거리별 반사 보간은 고정 시점용 근사다. 재질·차폐체·카메라가 바뀌거나 광원 이동으로 경로 가중치가 달라질 때 재사용 근거가 사라진다. 엄격한 출력은 각 시점의 발광과 가시성을 다시 평가한다. 근사를 선택하면 같은 시점의 전체 재계산과 비교해 오차를 남긴다.

### 기준 영상이 같아도 이전 누적을 그대로 이어 쓸 수 있을까

D06에서 실제로 차이가 났다. `compare.ts --verify`는 저장된 [PNG](../../../examples/rendering/demos/reference/comparison.png)를 재현했지만 [기록 JSON](../../../examples/rendering/demos/reference/reference.json)과의 바이트 비교에서 실패했다. 사진에 보이는 변화와 계산 입력의 변경을 따로 판정해야 하는 이유다.

기록을 작성한 `32c5c601`의 구·원기둥 생성 함수와 [현재 메시 생성 함수](../../../packages/engine/src/geometry/tessellation/meshes.ts)를 **메모리에서만** 바꿔 끼웠다. Node.js 24.18.0에서 현행 `compare.ts`의 `geometry`까지 실행해 붉은 벽·회백색 벽·채광창 닫힘의 세 조건을 비교했다. 아래는 각 조건에서 현행 입력과 달라진 월드 정점의 좌표 성분 수와 저장된 장면 해시 일치 건수다.

| 구 생성 | 원기둥 생성 | 달라진 성분 수 | 저장한 장면과 일치 |
| --- | --- | ---: | ---: |
| 현행 | 현행 | 0 | 0/3 |
| 이전 | 현행 | 43 | 0/3 |
| 현행 | 이전 | 22 | 0/3 |
| 이전 | 이전 | 65 | 3/3 |

이음매의 좌표 차이는 최대 약 `2.22 × 10⁻¹⁶ m`였다. 장면 해시가 달라진 원인은 이 비교로 좁혔다. **재개**는 실제 입력과 실행기 판이 같은 경우에만 허용한다. **품질 비교**는 위치·광량·색 오차와 표시 영상을 별도로 대조한다. 좌표를 임의로 반올림해 해시를 맞추거나 기록을 덮어쓰지 않는다.

저장소 루트에서 다음 명령으로 기존 검사를 재현할 수 있다. 앞의 두 묶음은 각각 21건, 11건이 통과했다. 마지막 명령은 위 기록 차이를 드러내는 검사다. 이 결과는 새 렌더러의 인수 결과와 구분한다.

```sh
npm run test:reference
node --import tsx --test examples/rendering/spatial-scan/*.test.ts
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx examples/rendering/demos/reference/compare.ts --verify
```

### 재질 하나를 만들어 본 결과

아래 조각은 **현재 API**만으로 실행된다. 새 표면을 만드는 함수는 다시 `Surface`를 받거나 돌려준다. `defineMaterial`은 마지막에 한 번만 호출한다. 저장소 루트의 Node.js 22.16.0에서 실행한 작은 검사다. `panel-test`는 재질 기록만 검사하므로 그릴 패스가 없다.

```sh
node --import tsx --input-type=module <<'JS'
import { render } from '@everlight/rendering'
import { field, mask, surface, layer, defineMaterial } from '@everlight/rendering/material'

const metal = surface.of({ color: [0.24, 0.21, 0.18], metallic: 1, roughness: 0.34 })
const paint = surface.of({ color: [0.045, 0.038, 0.03], metallic: 0, roughness: 0.8 })
const sand = surface.of({ color: [0.16, 0.11, 0.07], roughness: 0.92 })
const worn = surface.layers(paint, layer(metal, mask.curvature(0.02)))
const dusty = s => surface.settle(s, sand, field.input('weather.dust'))
const panel = defineMaterial('plate', dusty(worn))
const doc = render.define('panel-test', render.compose(panel))
const restored = render.parse(render.serialize(doc))
console.log(render.hash(doc) === render.hash(restored),
  panel.graph.steps.length, [...new Set(panel.graph.steps.map(s => s.op))])
JS
```

결과는 `true 28 [ 'material.expression@1' ]`이다. 저장 후 다시 읽은 문서의 해시는 같다. 하지만 이 조합의 28개 단계는 모두 표현식으로 기록된다. 예컨대 [곡률 계산](../../../packages/rendering/src/features/material/shaders/field.ts)은 화면의 이웃 픽셀에서 위치와 법선의 미분을 읽는다. 그림자나 반사 광선에는 그 픽셀 이웃이 없다. **저장 가능성과 다른 실행기에서 평가할 수 있는 능력은 따로 검증해야 한다.**

<a id="contract"></a>
## 3. 동일성을 지키는 경계

`RenderScene`에서 읽은 한 시점의 `FixedFrame`과 출력용 `Document`를 연결한다. 출력 정책은 다시 합성할 수 있는 값이다. 출력 수를 늘려도 시뮬레이션의 시계와 사건은 한 번만 진행한다.

```text
Signal · Field · Geometry · Material · Light → 고정한 장면과 관측
  ├─ 기존 래스터 문서 → WebGPU / WebGL 2
  └─ 경로 추적 문서 → 교차면 · 피복 · 산란 · 광원 표본 · 선형 층
        ├─ CPU Float64 → 대조용 원본과 제작 출력
        └─ 공통 GPU 실행 계획 → 실시간 또는 오프라인 표본 예산
              ├─ 실시간 → 현재 원본 + 검증한 이전 값 → 시간축 복원 ┐
              └─ 오프라인 → 같은 시점의 누적·저장 → 원본 복사본 ───┤
                                                            ↓
                                         공통 공간 필터 → 표시 또는 파일
```


### 선언, 계획, 실행을 분리한다

1. **선언을 연결한다.** `Instance.surface → Surface.id → Surface.program → Material.id`를 해석한다. [문서의 Feature·Material](../../../packages/rendering/src/ir/types.ts)에 이미 있는 입력·모듈·슬롯·연산 참조를 쓴다. 부족한 경우에만 버전 있는 물리 연산과 출력 역할을 추가한다. 명시적 `override`와 `extend`가 만든 출처는 양쪽에서 남긴다. 이름이 같아도 구현이 다른 사용자 모듈을 내장 연산으로 간주하지 않는다.
2. **입력을 한 번 읽는다.** 호스트가 `at(frame)`, 관측 판, 시간·환경 입력, 변형 결과, 텍스처와 메시의 실제 바이트를 확정한다. `at`과 `HostModule`의 콜백은 이 경계에서 끝난다. 가변 버퍼는 복사하거나 수명이 보장된 읽기 전용 판을 빌린다. 세션·세대·판을 확인한 뒤에만 게시한다. 준비 중 판이 바뀌면 이전 결과를 보존하고 새 요청으로 분리한다.
3. **필요한 연산만 따라간다.** 선형 색, 깊이, 선택 ID 등 요청한 출력에서 거꾸로 추적한다. 재질·형상·광원·가시성은 양쪽에 필요하다. 그림자 맵과 프로브 갱신은 래스터의 빛 계산에 속한다. 경로 추적에서는 대응하는 광선 검사가 같은 역할을 맡는다. 표시 단계는 선형 영상 뒤에서 한 번만 실행한다. 어느 역할인지 모르는 필수 패스가 있으면 컴파일을 중단한다.
4. **실행 방법을 고른다.** 장치 역량으로 동등한 구현을 고르는 [기존 구현 선택](../../../packages/rendering/src/ir/compose.ts)은 각 계획 안에서 유지한다. 사용자가 요청한 적분 방식과 장치 선택은 독립적이다. WebGL 2에서 보던 장면도 CPU로 출력할 수 있다. CPU를 그래픽 장치인 것처럼 등록하거나 컴퓨트 지원 여부에 따라 몰래 적분 방식을 바꾸지 않는다.
5. **근거를 돌려준다.** 지금의 `render.inspect/explain/diff`에 대응하는 조회에서 원본 경로, 선택한 계산, 근사 오차와 누락 이유를 확인한다. 에디터의 한 픽셀에서 `인스턴스 → 표면 → 연산 → 입력 → 실행한 단계`까지 이동한다. 같은 중간값은 표본 위치·좌표계·미분 범위·입력 판이 같을 때 공유한다.

<a id="composition"></a>
### 여섯 영역이 교환하는 값

**시각은 Signal이 정하고, 위치는 Field가 받는다.** Geometry가 정한 실제 표면점에서 Material이 두 값을 읽는다. Light는 어느 면이 얼마만큼의 빛을 내는지 뜻한다. Renderer는 카메라에 도달하는 빛을 구하는 방법을 고른다. 예컨대 표면에서 2 cm 떨어진 공중의 눈금과 그 뒤 벽에 그려진 선은 같은 파동을 읽어도 가려지는 위치가 다르다.

| 영역 | 작성자가 합성하는 값 | 같은 결과를 다시 쓰는 곳 | 실행기에서 결정할 것 |
| --- | --- | --- | --- |
| **Signal · 시간 신호** | 관측 시각(s) → 주기·위상·세기. 주기나 강도를 교체한 결과도 신호다. | 한 위상으로 파면, 통과 흔적, 눈금의 점등을 구한다. | 필요한 시각마다 한 번 읽고 모든 픽셀과 반사가 공유한다. |
| **Field · 공간 필드** | 위치(m)와 신호 → 거리(m) → 정규화한 차이 → 파면·잔광. 두 거리 함수 모두 같은 연산에 들어간다. | 지표면, 벽의 적중점, 측정 기둥의 밑점에서 같은 필드를 평가한다. | 위치와 표본 폭이 맞으면 직접 평가하거나 허용한 오차 안에서 굽는다. |
| **Geometry · 형상** | 원본 메시·배치와 변위 전 속성 → 높이(m)와 상하한 → 표면. 분할한 결과도 교차·배치의 입력이다. | 외장판 결손이 실루엣과 자기 그림자에 함께 나타난다. 최종 지면에 눈금을 붙인다. | 공유 모서리의 세분화, 인스턴스 공유, 검색 구조와 메모리 배치를 정한다. |
| **Material · 재질** | 표면 → 도막·금속·퇴적층을 쌓은 표면 → 피복과 발광이 추가된 표면. 마지막에 ID를 붙인다. | 난간과 외장에 같은 마모 함수를 쓰고 교량 철망에만 구멍을 낸다. | 필요한 채널, 적중점의 필터 폭, 베이크 범위를 고른다. |
| **Light · 빛** | 방향광(lx)·환경·발광 표면(cd/m²)을 합친 광원 집합. 강도 또는 방향을 바꿔 다시 합칠 수 있다. | 발광 틈의 실제 면을 카메라와 수광면에서 함께 본다. 스캔을 꺼도 틈은 남는다. | 광원 선택, 가시성 검사, 직접·간접 경로의 표본 배분을 정한다. |
| **Renderer · 관측 방법** | 가시성·산란·표본·기록에 복원과 전달을 합성한다. | 같은 경로 추적과 공간 필터를 두 정책에 넣고 표본 수나 시간축 복원만 교체한다. | 장치별 패스와 메모리 배치를 선택하고 뷰별 이력·누적·취소를 격리한다. |

**코드로 쓴 함수를 어디까지 저장할까.** `sweep`처럼 선언을 만드는 함수는 작성할 때 전개한다. 재사용할 정의에는 인수·본문·이름 있는 출력과 호출 위치를 남긴다. 각 연결에는 원본 경로, 연산 ID와 판, 선행 참조 또는 리터럴, 값 종류·단위·범위·좌표 기준·평가 시점, 읽는 자산과 외부 입력을 기록한다. 같은 출력의 여러 소비자는 하나의 참조를 받는다. 문서를 다시 열 때 원래 JavaScript 클로저나 장면별 C++ 분기를 실행할 필요가 없어야 한다.

- **기존 표현을 연결한다.** [공간 필드 기록](../../../packages/rendering/src/ir/field-record.ts)은 위치와 값 참조를, [재질 연산 기록](../../../packages/rendering/src/features/material/operation.ts)은 표면 계산을 담당한다. 지금의 `fields.time()`은 시간 입력을 읽는 공간 필드다. 위치 의존성이 없는 계산을 시간 신호로 분리할 수 있다. `field.slot`으로 받은 값에는 공급자의 좌표·단위와 적중 위치를 연결한다. 모든 스칼라의 단위를 기존 엔진이 이미 검사한다고 가정하지 않는다.
- **변환을 드러낸다.** `world-xz` 거리도 3차원 위치에서 높이를 무시해 쓸 수 있다. 반대 방향에는 높이가 필요하다. 예를 들어 `fields.drape(volume, terrainHeight)`로 지면을 고른다. 마모는 변위 전 물체 좌표, 등고선은 변위 후 월드 높이에서 평가한다. 밝기 배수는 무차원이며 색과 휘도를 결합한 뒤에만 발광 입력이 된다.
- **읽기와 효과를 구분한다.** 눈금의 밝기는 임의의 시각에서 다시 계산할 수 있다. 게임에서 도착 사건까지 원하면 시뮬레이션이 직전·현재 시각 사이의 교차를 찾아 주기와 대상별로 한 번 발행한다. 표본 추가, 되감기 미리보기와 파일 재개에서는 발행하지 않는다. 파일 쓰기·작업 취소·결과 게시 권한은 출력 호스트가 갖는다.
- **교체와 거부를 관찰한다.** 같은 이름의 다른 정의는 `override`로만 교체한다. 필요한 공급자를 `remove`로 지우거나 높이 계산이 자기가 변위한 표면을 읽으면 소비자의 경로와 함께 거부한다. 예를 들어 `railMesh → emissive → survey.front`의 공급자가 없으면 해당 참조를 표시한다. 파생 문서가 실패해도 원본과 진행 중인 다른 뷰의 누적은 보존한다.

위 조건을 기존 [합성 연산](../../../packages/rendering/src/ir/compose.ts)과 [제작 함수의 등록·전개](../../../packages/rendering/src/ir/feature.ts)에 적용한다. `render.compose`는 조각을 묶고 `render.define`은 문서를 만든다. `extend`는 한 기능 내부를 바꾸며 `override`는 같은 ID의 선언을 교체한다. 메시와 광원은 `RenderWorld`에, 재질과 필드는 `Document`에 둔다. 두 값의 참조를 함께 검증하는 지점이 `RenderScene`을 고정할 때다.

### 합성한 결과를 다시 합성한다

예를 들어 [두 장면의 마모 함수](#outputs)에서 결손이 0이면 표면이 그대로이고 1이면 해당 부분이 4 mm 들어간다. 마모를 한 번 선언하고 그 출력을 금속 노출과 변위에 연결한다. 먼지만 바꾸면 높이와 가속 구조를 재사용한다. 결손이나 두께를 바꾸면 관련 면과 가속 구조, 양쪽의 빛 계산을 갱신한다. 간접광 때문에 영향이 다른 물체까지 퍼질 수 있으므로 가림과 경로 의존성을 증명하지 못한 경우 해당 프레임의 빛 누적은 전체를 비운다.

| 편집할 값 | 다시 계산할 것 | 유지할 것 |
| --- | --- | --- |
| 신호 주기 또는 반경 | 파면과 눈금의 도착, 발광 분포·반사와 해당 시각의 누적 | 고정된 원본 메시·가속 구조와 도막 무늬 |
| 해의 방향 | 직접광, 반사, 하늘과 그림자 | 표면의 결손과 계측선 좌표 |
| 시점과 렌즈 | 카메라 광선·표본 폭, 필요한 분할 수준과 종속 자료 | 물체 좌표의 무늬와 동일한 시각의 신호 |
| 표시용 블룸 강도 | 선형 결과 이후의 표시 단계 | 선형 합과 광선 수, 장면과 관측 판 |

발광의 세기만 바꿔도 주변 면이 받는 빛이 달라진다. 발광이 기하 변위나 구멍 모양까지 구동한다면 표에 가정한 독립성이 깨진다. 이때는 실제 읽기 관계를 따라 무효화 범위를 넓힌다.

이 연결은 [기존 기능 생성 규칙](../../../packages/rendering/src/ir/feature.ts)을 따른다. 함수는 호출 시 검사 가능한 데이터로 펼치고 새 연산에는 버전과 입출력 서명을 둔다. 예컨대 물체 공간 높이의 출력은 `위치·표면 속성 → 유한한 m 단위 변위와 보수적인 범위`다. 이 정보를 `Feature`의 선택적 의미 기록으로 보존하도록 스키마·파서·직렬화를 함께 확장한다. `Feature.implementations`에는 장치별 실행 대안을 둔다. 생성 함수가 사라진 뒤에도 문서를 다시 열어 양쪽 계획을 만들 수 있어야 한다.

기존 [영역 전파와 재사용](../../../packages/rendering/src/features/field/raster.ts)의 `propagate/planReuse`는 구운 필드의 변경 구간에, [소비자별 가시성](../../../packages/rendering/src/scene/cull.ts)의 `selectVisible`은 실시간 카메라·그림자·반사 대상 선정에 쓴다. 카메라 화면 안의 목록만 가져와 경로 추적의 전체 교차 대상으로 삼으면 화면 밖의 반사체가 사라진다.

### 무엇을 저장하고 무엇을 다시 계산할까

| 식별 대상 | 포함할 값 | 변경 시 행동 |
| --- | --- | --- |
| 원본 장면 | 합성 원본과 연산 버전, 메시·인스턴스·재질·광원·환경·자산의 내용, 제작 시드 | 영향받은 표면·형상·광원 자료와 해당 장면의 누적을 무효화 |
| 관측한 프레임 | 원본, 해상도·화면비, 카메라 자세·투영·렌즈, 시각과 컷, 변형·외부 입력 판 | 양쪽의 관측 식별값이 같아야 비교 가능. 시점만 바뀌면 고정 재질은 재사용하고 세분화는 재평가 |
| 계산과 누적 | 관측값, 실제 형상·베이크 판, 적분·난수열 버전과 시드, 산란 제한, 정밀도와 수치 실행 환경 | 다른 키의 표본 혼합 금지. 목표 SPP와 타일 순서는 표본열을 바꾸지 않을 때만 제외 |
| 전달 결과 | 누적 키, 실제 표본 범위, 표시용 노출·색 변환·후처리, 파일 규격 | 표시 노출만 바꾸면 선형 누적을 재사용한다. 빛의 경로나 셔터 시각이 바뀌면 새로 계산한다. |

`world.id/revision`은 세션 안에서 변경을 찾는 단서다. 다른 작업에서 같은 숫자를 써도 자산이 다를 수 있다. 문서 해시만으로는 외부 입력을 설명하지 못한다. 호스트는 [제작 입력 식별](../../../packages/cinematic-production/src/render.ts)의 `source/edit/plan/assets/renderer`에 실제 내용을 연결하고, 작업 전체의 식별값과 재사용할 수 있는 부분 누적 키를 구분한다.

### 지원 여부를 출력 전에 보여 준다

- **직접 평가**는 등록된 버전과 입출력 규격이 맞고 대상 실행기에 구현이 있을 때 선택한다. [공간 필드](../../../packages/rendering/src/features/field/index.ts)의 `evaluateField`는 호환되는 공간 연산에 활용한다. 재질의 `field` 전체를 이 함수가 평가한다고 가정하지 않는다.
- **베이크**는 고정된 공간·UV·시각에서 평가할 수 있고 해상도·필터·경계·오차가 명시된 경우에 한한다. 같은 베이크를 두 렌더러가 읽을 수 있다. 장치에서만 생성 가능한데 저장한 판이 없으면 CPU 단독 작업은 실패한다.
- **명시한 근사**는 선언이 허용한 출력에만 적용하고 원본 경로와 차이를 기록한다. 무조건 화면에 얹을 그래픽은 별도 표시 레이어로 표시한다. 그 레이어를 표면 반사나 그림자에 쓰지 않는다.
- **미지원**은 엄격한 출력의 기본 동작이다. 예컨대 이관 전 `survey`는 `materials.survey → material.surface → 물리 채널 없음`으로 진단한다. `dpdx`가 남은 변위, 빠진 가상 메시 페이지, 알 수 없는 WGSL, 시점 이력이 필요한 필수 효과를 회색 재질이나 빈 공간으로 바꾸지 않는다. 기존 실시간 문서는 계속 열 수 있다.

## 4. 네 기술이 같은 표면에서 만나는 방법

### 4.1 절차적 머티리얼 · Procedural Material System

절차적 머티리얼 통합 설계에서 제안한 대로 [재질을 만드는 함수](../../../packages/rendering/src/features/material/surface.ts)와 [함수가 기록한 계산 단계](../../../packages/rendering/src/features/material/operation.ts)를 연결한다. 기존 제작법 위에 광선에서 필요한 평가 방법을 추가한다. 그 설계의 제품 구현 여부는 통합할 때 다시 확인한다.

**검은 사막의 외장판 하나**를 다음 순서로 만든다.

1. 모서리의 실제 두께, 이음매까지 거리, 볼록·오목 곡률과 가림 정도를 **변위 전** 표면에서 구한다. 평평한 삼각형의 법선만으로 날카로운 모서리를 찾기 어려우면 제작자가 준 모서리 속성이나 인접 면을 쓴다. 형상이 닳은 뒤 그 곡률이 다시 마모량을 키우는 순환은 막는다.
2. 부품에 붙은 좌표와 고정 시드로 도막 결손을 만든다. 월드의 바람 방향, 위를 향한 정도, 쌓인 먼지량을 별도 입력으로 합성한다. 카메라 이동은 무늬의 위치를 바꾸지 않는다. 시간에 따른 퇴적은 월드가 보관한 상태를 읽는다. 렌더 표본을 더 뽑는 동안 먼지가 더 쌓이지 않는다.
3. 하나의 결손 마스크를 도막 두께, 바탕 금속의 노출, 거칠기, 색과 높이에 함께 쓴다. 도막이 남은 곳은 거칠고 전도성이 낮다. 드러난 금속은 좁은 부분에서만 하이라이트를 만든다. 깊은 홈은 먼지가 채워 반사를 넓힌다. 이 규칙의 수치와 조합은 `examples/`에 둔다.
4. `surface.layers/with/settle`이 돌려준 표면을 다른 합성에 넘긴다. 제작 호출에서 연산 ID·버전, 리터럴·입력 참조, 좌표와 단위, 필요한 이웃과 필터 폭을 보존한다. 색·거칠기·금속성·발광·피복률·높이·잔여 기울기를 필요한 소비자만 읽는다. [기존 그래프 스키마](../../../packages/rendering/src/ir/execution-record.ts)의 선행 참조 검사와 [재질 그래프 분할](../../../packages/rendering/src/features/material/node.ts)을 활용한다.

**광선에서의 필터링**은 카메라 광선의 미분 또는 광선이 덮는 폭을 기준으로 한다. 레이어 아래의 값, 반복 경계, 텍스처의 sRGB 색과 선형 데이터, UV 이음매를 일치시킨다. 화면 미분으로 추정한 곡률과 메시에서 계산한 곡률은 다를 수 있다. 비교 모드에서는 두 렌더러가 같은 기하 속성을 읽는다. 연산자별 검증은 최종 색에 앞서 같은 삼각형·무게중심 좌표·표본 폭에서 각 채널을 비교한다.

**우선 지원할 연산**은 상수·입력·오브젝트 좌표·텍스처·산술·마스크·레이어·퇴적·금속성·거칠기·피복·발광이다. `standardMaterial`은 [표준 채널의 의미](../../../packages/rendering/src/features/material/define.ts)를 명시한 내장 변환을 제공한다. 그래프가 없는 사용자 모듈을 이 표준으로 추측하지 않는다. [기존 재질 모델](../../../packages/rendering/src/features/material/contract.ts) 중 코팅·이방성·표면하 산란·얇은 투과는 각 산란 평가와 표본화가 검증될 때까지 지원 범위에서 구분한다.

### 4.2 적응형 변위 · Adaptive Displacement

큰 판의 분할, 모따기, 틈의 두께는 [기존 외장 모델](../../../examples/rendering/spatial-scan/emitter.ts)처럼 원본 메시가 책임진다. 중간 크기의 패임과 모래 능선은 실제로 면을 움직인다. 픽셀보다 작은 결은 법선과 거칠기에 남긴다. 평평한 판에 표본 수만 늘려서는 가장자리와 자기 그림자가 달라지지 않는다.

- **높이의 뜻을 먼저 고정한다.** 기존 `surface.of({ relief, depth })`의 요철을 자동으로 메시 이동으로 바꾸면 이전 장면이 바뀐다. 변위로 연결한 높이만 `h(m) = (relief − 기준 높이) × depth(m)`로 해석한다. 방향, 좌표 공간, 최솟값과 최댓값을 함께 선언한다. 높이는 미세 분할 횟수나 시선에 의존하지 않는다.
- **카메라가 요구하는 정밀도를 계산한다.** 원근 투영에서 깊이 `z`인 점의 세로 방향 1픽셀은 대략 `2 z tan(fovY / 2) / 출력 높이` m다. 직교 투영은 `카메라 세로 범위 / 출력 높이`다. 이를 초기값으로 삼고 실제 투영에서 가장자리와 내부의 높이 오차 상한, 곡률, 실루엣과 근평면 교차를 검사한다. 중점 하나로 좁은 홈을 놓치지 않도록 범위 피라미드나 보수적 기울기 한계를 사용한다.
- **같은 경계를 한 번 만든다.** 인접 패치의 공유 변마다 더 정밀한 분할을 선택한다. UV가 나뉘어도 같은 기하 경계는 동일한 위치를 쓴다. 두 면의 높이 규칙이 충돌하면 명시한 접합 방식이나 실제로 벌어진 틈인지 확인한다. 셔터 구간은 최대 요구량을 공유하고, 연속 샷에서는 고정 기준 카메라나 단계 전환 여유를 써서 깜박임을 줄인다. 화면 밖 물체에도 반사와 그림자를 위한 별도 정밀도가 필요하다. [Blender Cycles의 세분화 기준](https://docs.blender.org/manual/en/3.6/render/cycles/render_settings/subdivision.html)
- **교차 전에 형상을 확정한다.** 인스턴스 변환과 음수·비균일 축척을 반영해 위치와 법선을 계산한다. 변위 한계로 경계를 먼저 넓히고 분할된 면을 포함하도록 최종 가속 구조를 만든다. 카메라·그림자·반사 광선은 같은 결과를 읽는다. 이미 형상에 들어간 높이의 기울기를 범프에 다시 더하지 않는다. [기존 변형 검사](../../../packages/rendering/src/host/view.ts)처럼 변형된 CPU 표본에 적용한 변위는 중복 실행하지 않는다.
- **비용을 제한한다.** 먼저 CPU에서 유한한 삼각형을 만들어 양쪽에서 공유한다. 화면 밖까지 가장 촘촘하게 나눈 대조군과 비교한 후 패치별 지연 생성과 재사용을 검토한다. 최대 분할·메모리 한도를 넘기면 어느 패치가 요구 오차를 넘었는지 보고한다. 엄격한 작업에서는 그 상태로 최종본을 게시하지 않는다.

### 4.3 물리 기반 전역 조명 · Physically Based Global Illumination

**빛을 내는 면과 빛을 받는 면을 같은 공간에 둔다.** 틈의 빛이 옆면을 바로 비춘 값은 직접광이다. 그 옆면이나 모래에서 한 번 더 반사돼 그늘에 도달한 값이 간접광이다. 금빛 선 주위의 화면 번짐은 두 값과 별도로 본다.

| 입력 | 두 계획이 지킬 의미 |
| --- | --- |
| 태양과 하늘 | `direction`은 빛이 가는 방향이다. 방향광의 조도(lux), 각반경, 환경의 방향별 선형 밝기를 보존한다. 하늘에 태양 원판이 포함되면 별도 광원과 기여를 중복하지 않는다. |
| 사각 광원과 틈의 발광 | [Light와 Surface](../../../packages/rendering/src/scene/types.ts)의 광도(cd), 크기(m), 발광 휘도(cd/m²), 방출 방향과 범위를 보존한다. 균일한 단면 사각 광원은 정면 광도를 면적으로 나눠 휘도로 옮긴다. 전역 단위와 선형 RGB 변환은 하나의 기준표로 보정한다. |
| 외장과 모래 | 기하 법선은 실제 앞뒷면·광선 시작점을, 셰이딩 법선은 미세한 반사 분포를 정한다. 확산과 거친 금속·유전체 반사의 평가값, 방향 표본, 확률밀도(PDF)가 같은 재질과 거칠기 규약을 쓴다. 기본 산란 모델과 교체한 슬롯은 출처까지 기록한다. |
| 피복과 가림 | 절단 구멍은 1차·그림자·반사 광선에서 같은 피복 판정을 쓴다. 반투명 혼합을 유리로 추측하지 않는다. 프로브, 화면 공간 가림, 손으로 넣은 주변광은 해당 빛을 실제 추적한 경로에 다시 곱하거나 더하지 않는다. |

경로 추적기는 광원에서 방향을 고르는 직접광 표본과 표면의 산란 분포에서 방향을 고르는 표본을 결합한다. 광원 선택 확률을 포함해 같은 입체각 단위로 비교하고 다중 중요도 표본화(MIS)로 가중한다. 한쪽만 가능한 방향과 델타 광원은 따로 처리한다. 반사가 깊어지면 생존 확률로 보정하며 일부 경로를 종료한다. 고정 깊이로 잘라 생기는 편향은 설정과 함께 남긴다. [PBRT 4판의 경로 추적 적분기](https://pbr-book.org/4ed/Light_Transport_I_Surface_Reflection/A_Better_Path_Tracer)

[현재 기준 적분기](../../../packages/reference/src/integrator.ts)의 분류를 이어 쓴다. 카메라가 곧장 본 광원과 배경은 `emission`, 산란 한 번은 `direct`, 두 번 이상은 `indirect`다. `radiance = emission + direct + indirect`를 노출 전 선형 값으로 검산한다. 금속·확산 등의 추가 분해는 같은 빛을 다른 축에서 본 것이므로 위 합계에 더하지 않는다.

<a id="shared"></a>
### 4.4 실시간과 오프라인이 공유하는 경로 추적

두 경로가 [같은 출력 역할](../../../packages/rendering/src/offline/policy.ts)에서 광선을 만들고, 같은 변위 삼각형·피복·광원 분포·산란 함수를 읽는다. [CPU 제품 실행기](../../../packages/rendering/src/offline/index.ts)는 Float64 기준을 유지한다. [별도 확산 기준기](../../../packages/reference/src/render.ts)와 해석 가능한 시험으로 공통 구현의 오류도 찾아낸다.


1. **준비** · 고정된 형상과 변위 경계에서 공간을 빠르게 검색할 BVH를 만든다. 메시 내부 구조와 인스턴스 배치를 나누고, 서로 다른 변위·변형의 인스턴스는 해당 변형 판까지 같을 때만 공유한다. 화면 밖 광원과 차폐체도 포함한다. [PBRT 4판의 BVH 구성과 순회](https://pbr-book.org/4ed/Primitives_and_Intersection_Acceleration/Bounding_Volume_Hierarchies)
2. **표본 생성** · 프레임·셔터 시점·픽셀·표본 번호·반사 단계·용도·시드로 난수 차원을 고정한다. 타일이나 작업자 순서에 의존하지 않는다. `accumulate(16)` 뒤 `accumulate(64)`는 총 64개다. 누적 중에는 시간·바람·스캔 위상이 멈춘다.
3. **중간 저장** · 타일별로 완료된 연속 표본 구간, 각 선형 합과 개수, 필요하면 분산 통계, 누적 키와 형식 버전을 보존한다. 완료 표시와 데이터가 함께 확정된 타일만 인정한다. 중단된 구간은 재계산하고 중복·누락·손상·다른 키는 거부한다. 목표를 낮추면 더 긴 누적을 짧은 결과로 위장하지 않는다.
4. **표시와 전달** · 원본 선형 영상과 부가 영상(AOV)을 보존한다. 깊이·기하 법선·재질 및 인스턴스 ID는 중앙 표본 기준으로 별도 기록한다. 표본 수와 분산을 같이 보여 준다. 노출, 블룸, 톤 매핑과 표시 인코딩은 공통 순서로 한 번만 적용한다. 디노이즈는 선택한 파생본에만 적용한다. 초기 검증에는 원본을 쓴다.

**GPU에서 공유할 것.** 메시별 BVH와 배치별 BVH, 광선 교차, 가림, 거친 표면의 산란, 광원과 반사 방향의 다중 중요도 표본화(MIS), 선형 필름 갱신을 같은 연산으로 만든다. [장치별 계획](offline-path-tracing/contract.ko.md#gpu)은 WebGPU에서 컴퓨트 패스, WebGL 2에서 텍스처와 화면 패스를 선택한다. 한 뷰의 실행 기록에서 선택한 구현과 비용을 확인한다. 공통 커널을 써도 두 뷰가 쓰는 누적 버퍼는 분리한다.

**두 출력에서 같은 디노이저 쓰기.** 직접광과 간접광을 나눠 밝기 분산과 주변 표면의 깊이·법선·반사율을 보고 섞는다. 고리와 눈금의 직접 보이는 발광은 보존한다. 실시간만 앞단에 움직임 보정과 이력 검사를 합성한다. 스캔이 떠난 뒤 이전 선이 남거나 철망 뒤 빛이 난간으로 번지면 실패다. 필터 강도나 표시용 노출을 바꾸면 저장한 원본으로 다시 만든다. [복원 순서와 이력 폐기 조건](offline-path-tracing/contract.ko.md#denoise)을 따른다.

**제작 출력과의 연결.** `@everlight/cinematic-production`의 `OutputJob.samples`는 현재 1개 또는 4개의 셔터 시각을 뜻한다. 경로 수를 여기에 넣지 않는다. 예컨대 셔터 4시점 × 64 SPP이면 픽셀당 경로 256개를 평가하고, 각 시점의 선형 평균에 기존 셔터 가중치를 한 번씩 곱한다. 컷, 중앙 시각의 보조 데이터와 오디오는 기존 출력기가 관리한다. 부분 재개가 시뮬레이션 사건이나 소리를 다시 발행해서는 안 된다.

[제작 출력](../../../packages/cinematic-production/src/render.ts)의 기존 프레임 공급자에 선형 층과 표시 결과를 넘긴다. 원본, 복원한 선형 결과, 표시용 RGB를 구분해 저장하고 톤 매핑과 인코딩을 중복 적용하지 않는다. 스틸은 같은 시점 평가기로 직접 출력한다.

<a id="performance"></a>
### 4.5 성능 P0~P7에서 유지할 합성 경계

**장면 함수는 그대로 두고, 빛을 계산하는 방법과 결과를 소비하는 방법을 따로 고른다.** [여섯 영역](#composition)에서 시간·필드·형상·재질·빛이 만든 관측 하나를 [출력 문서](#policies) 여러 개가 읽는다. [예제](../../../examples/rendering/spatial-scan/offline.ts)의 `scanPlayback`이 고정한 원본은 관측이 바뀔 때 `reframeFrame`으로 재사용한다. [정책](../../../packages/rendering/src/tracing/policy.ts)은 데이터로 남고 [실행기](../../../packages/rendering/src/tracing/runtime.ts)가 장치와 세션을 결합한다.

| 성능 단계 | 선언에서 표현하는 선택 | 컴파일러·실행기가 맡는 일 |
| --- | --- | --- |
| P0 · 교차와 호스트 | 기존 출력 그대로 | SAH 배치 트리, 제출 묶음, 복사·검사와 중복 표시 축소 |
| P1 · GPU 상주 | 뷰에 표시할지, 선형 층·파일을 요청할지 | 정적 자원·뷰별 필름의 수명, 명시한 경계에서만 회수 |
| P2 · 복원 | 기존 `guides + temporal + spatial` 또는 `guides + spatial` | 움직임·이력 검사·공간 필터를 GPU에서 연결 |
| P3 · 표시 | 노출·번짐·표시 변환 한 벌 | 선형 결과에서 캔버스까지 한 번만 변환 |
| P4 · 첫 표면 | 광선 또는 래스터 첫 적중을 명시 | 같은 표면 정보를 만들고 가림·반사·간접광 광선은 유지 |
| P5 · 광원 표본 재사용 | 직접광·간접광의 재사용을 각각 선택 | ReSTIR 후보의 가중치, 재검사, 시공간 저장소 격리 |
| P6 · 원본 크기 시간축 안티앨리어싱 | 1:1 격자에서 윤곽 안정화 선택 | 새 표본과 검증한 이력을 결합해 가는 선의 끊김·잔상을 줄임 |
| P7 · 장치 가속 | 같은 교차 계약과 명시적 실행 대상 | WebGPU·WebGL 2 경로 유지, 선택 장치에서 하드웨어 교차 명령 검증 |

아래는 **성능 P4~P6 제안 코드**다. `rasterPrimary` 등은 등록할 역할의 가칭이다. 각 함수가 기존 렌더 문서를 받고 다시 렌더 문서를 반환하므로 한 단계씩 바꿔 원인을 대조할 수 있다. 예제는 [실행 가능한 공통 정책](#policies) 뒤에 잇는다.

```ts
const withFirstSurface = doc => render.define('scan.hybrid', doc,
  render.override(rasterPrimary({ coverage: 'exact' })))
const withReuse = (doc, layer) => render.define('scan.reuse.' + layer, doc,
  reservoir({ layer, visibility: 'retest' }))
const stabilize = doc => render.define('scan.native', doc,
  nativeResolve({ scale: 1 }))

const traced = tracing.interactive(review)
const hybrid = withFirstSurface(traced)
const direct = withReuse(hybrid, 'direct')
const indirect = withReuse(direct, 'indirect')
const candidate = stabilize(indirect)
const comparisons = [traced, hybrid, direct, indirect, candidate, master]
```

첫 표면은 `output.visibility` 하나를 교체한다. 직접광과 간접광은 서로 다른 ID를 갖고 공통 필름을 읽는다. `nativeResolve`는 기존 시간 필터의 가중치·거부 마스크를 공유해 같은 이력을 두 번 누적하지 않는다. 등록 시 타입·판·읽기와 쓰기·선행 역할을 검증한다. 중복 쓰기, 순환, 없는 보조층, 제작 정책에 섞인 시간축 재사용은 실행 전에 원본 경로와 함께 거부한다.

P0~P3의 자원 배치나 P7의 장치 핸들은 저장 문서에 들어가지 않는다. [S·O·K·D](offline-path-tracing/contract.ko.md#keys)를 대조해 같은 원본과 관측에서 누적 정책이 바뀌었는지, 표시만 바뀌었는지 설명한다. 장치·세션·뷰와 이전 시각의 상태는 실행기가 소유한다. 두 장면 이름을 검사하는 분기나 필름을 복사하는 별도 라이브 렌더러를 추가하지 않는다.

## 5. 기존 두 장면을 어떻게 옮길까

[공간 스캔 연출안](../examples/spatial-fui/scans/plan.ko.md)의 두 구도와 [실행 기록](../examples/spatial-fui/scans/results.ko.md)을 사용한다. 연출 시안은 구도 참고용으로만 두고, 검증은 엔진이 출력한 선형 영상·기하 자료·실행 기록으로 한다.

<a id="wave"></a>
### 5.1 파동을 한 번 만들고 거리를 바꾼다

**아래 `js` 블록은 현재 공개 API로 실행되는 한 파일이다.** 순서대로 이어서 [검사](#probe)할 수 있다. `ts` 블록은 제안 API다. 두 장면은 상세 메시와 카메라를 유지하고 발광·피복·신호를 분리한 **축소 예제**다. 기존 영상의 모든 셰이더나 오프라인 적분기를 재현하지는 않는다.

[원래 셰이더의 `scan_field`](../../../examples/rendering/spatial-scan/render.ts)를 [공간 필드 연산](../../../packages/rendering/src/features/field/fields.ts)으로 옮긴다. `front`는 이동하는 선, `passed`는 지나간 자리의 측정값, `halo`는 선 주위의 감쇠다. 이 세 값을 색으로 합치기 전까지 재질과 정보 표시가 따로 읽을 수 있다.

```js
import assert from 'node:assert/strict'
import { scans } from './examples/rendering/spatial-scan/scans.ts'
import { rangeMetres } from './examples/rendering/spatial-scan/desert.ts'
import { render } from '@everlight/rendering'
import { fields as F, declareField, evaluateField } from '@everlight/rendering/features'

const tower = scans.find(s => s.id === 'structure')
const basin = scans.find(s => s.id === 'desert')
const loop = duration => F.fract(F.divide(F.time(), duration))
const gain = F.input('survey.gain')
const density = F.input('survey.density')

function sweep(distance, reachM, phase, strength = gain) {
  if (!(Number.isFinite(reachM) && reachM > 0)) throw Error('reachM')
  const fade = F.multiply(strength, F.smooth(phase, 0, 0.026), F.smooth(phase, 1, 0.86))
  const gap = F.subtract(phase, F.divide(distance, reachM))
  const d = F.absolute(gap)
  return {
    front: F.multiply(fade, F.smooth(d, 0.0035, 0.00045)),
    passed: F.multiply(fade, F.smooth(gap, -0.002, 0.016)),
    halo: F.multiply(fade, F.exponential(F.multiply(-63, d))),
  }
}

const shaft = F.length(F.join(
  F.distance(0, -60), F.multiply(F.subtract(F.altitude(), 72), 0.66),
))
const ground = F.distance(0, 0)
const towerWave = sweep(shaft, 108, loop(tower.duration))
const desertPhase = loop(basin.duration)
const desertSweep = distance => sweep(distance, rangeMetres, desertPhase)
const sandWave = desertSweep(ground)

function contours(level, perMetre, passed, lineDensity = density) {
  const u = F.multiply(level, perMetre, lineDensity)
  const offset = F.absolute(F.subtract(F.fract(F.add(u, 0.5)), 0.5))
  return F.multiply(passed, F.smooth(offset, 0.08, 0.02))
}

function waveParts(wave) {
  return render.compose(...Object.entries(wave).map(([name, value]) =>
    declareField('survey.' + name, value, {
      slot: true, space: 'world', range: [0, 1.5], unit: '1', version: 1,
    }),
  ))
}
```

`gap = 위상 − 거리 / 최대 거리`다. 0이면 파면의 중심, 음수면 도착 전, 양수면 통과 후다. 페이드와 부드러운 경계는 밝기에만 적용한다. 정확한 도착 시각을 찾을 때는 밝기 임계값 대신 `gap = 0`을 쓴다. 최초 한 주기 밖의 점은 도착 판정에서 제외한다.

- 구조물은 중심 `(0, 72, −60)`에서 세로 차이를 0.66배 한 거리다. 7.68초에는 수평으로 69.12 m, 중심의 바로 위에서는 약 104.73 m까지 닿는다.
- 사막은 원점에서의 수평 거리다. 모래가 높아져도 같은 XZ의 도착 시각은 같다. 등고선만 월드 높이에 따라 달라진다. 밀도 1에서 높이 간격은 `1 / 10.5` m다.
- 양쪽 모두 입력 범위는 강도 0~1.5, 선 밀도 0.5~2다. `world` 슬롯은 세 좌표를 받으므로 사막의 거리도 표면에서 읽을 수 있다. `F.time()`은 [호스트의 `time.seconds`](../../../packages/rendering/src/host/scene.ts)를 읽는다. 오프라인 누적 중에도 관측 시각을 고정한다.

<a id="assembly"></a>
### 5.2 표면을 만들고 장면에 연결한다

`F`는 공간 필드, `M`은 [재질을 만드는 필드](../../../packages/rendering/src/features/material/field.ts)다. `declareField`가 이름 있는 월드 좌표 슬롯을 공급하고 `M.slot`이 현재 표면점에서 읽는다. `dusty(worn)`에 `scanned`를 한 번 더 적용해도 결과는 같은 종류의 표면이다. `lit`은 여기서 발광 채널을 **교체**한다. 기존 발광에 더할 때는 두 기여를 더해 한 번 전달한다.

```js
import { sceneData } from '@everlight/rendering/host'
import * as fx from '@everlight/rendering/features'
import {
  surface, layer, field as M, point, color, defineMaterial,
} from '@everlight/rendering/material'

const paint = surface.of({ color: [0.045, 0.038, 0.03], roughness: 0.8 })
const metal = surface.of({ color: [0.24, 0.21, 0.18], metallic: 1, roughness: 0.34 })
const ash = surface.of({ color: [0.051, 0.044, 0.039], roughness: 0.86 })
const loss = M.smooth(M.fbm({ at: point.object(), size: 0.17, seed: 31 }), 0.55, 0.8)
const exposeMetal = (coat, wear) => surface.layers(coat, layer(metal, wear))
const worn = exposeMetal(paint, loss)
const dusty = base => surface.settle(base, ash, M.input('weather.dust'))
const lit = (base, rgb, power) =>
  surface.with(base, { emissive: color.scale(rgb, power) })
const read = name => M.slot('survey.' + name)
const scanned = (base, rgb) => lit(base, rgb, M.add(
  M.multiply(480, read('front')), M.multiply(35, read('halo')),
  M.multiply(90, read('lines')),
))
```

기존 [장면 목록](../../../examples/rendering/spatial-scan/scans.ts)에서 형상과 배치만 가져온다. 이전 하늘·대기용 대형 면은 빼고 대기 기능을 사용한다. 나머지 인스턴스의 `surface` 이름마다 재질을 정확히 하나 연결한다. 누락과 철자 오류는 조립할 때 거부한다. `source`를 직접 수정하지 않으므로 기존 샘플을 그대로 열 수 있다.

```js
const display = render.compose(
  fx.bloom({ intensity: 0.105, spread: 0.81, levels: 6, steady: false }),
  render.extend(fx.toneMapping({ dither: false }), fx.toneCurve.agx()),
  fx.present(),
)
const base = render.compose(
  sceneData({ textureSize: 4 }), fx.frame(), fx.environmentSlots(), fx.surfaces(),
  fx.geometry(), fx.lightingSlots(), fx.surfaceShading(), fx.deferredLighting(),
  fx.skySlots(), fx.atmosphere(), fx.skyComposite(), fx.bilinearResolve(),
)

function sceneFrom(shot, source, { size, proxy, lights, signals, finishes }) {
  const id = 'survey.' + shot.id
  const instances = source.instances.filter(i => i.surface !== proxy)
  const ids = [...new Set(instances.map(i => i.surface))]
  assert.deepEqual(new Set(ids), new Set(Object.keys(finishes)))
  const materials = ids.map(key =>
    defineMaterial(key, finishes[key], { doubleSided: true }))
  return {
    size,
    camera: { ...shot.camera(size[0] / size[1]), aperture: 2, iso: 120, shutter: 1 / 32 },
    world: {
      ...source, id, revision: source.revision + 1, instances,
      surfaces: ids.map(id => ({ id, program: id })),
      lights,
      environment: { 'survey.gain': 1, 'survey.density': 1, 'weather.dust': 0.18 },
    },
    document: render.define(id, base, waveParts(signals), materials, display),
  }
}
```

`sceneFrom`은 예제 함수다. [기존 `RenderScene`](../../../packages/rendering/src/host/types.ts)의 `world`, `camera`, `document`, `size`를 돌려준다. `base`는 현재의 실시간 기능 구성이다. 경로 추적에서 어느 계산을 대체할지는 [출력 계약](#outputs)으로 분리한다. 여기서 `revision + 1`은 처음 구성한 한 판에만 쓴다. 편집 후에는 새 판을 발행한다.

<a id="shapes"></a>
<details>
<summary>형상까지 펼쳐 보기 · 같은 함수로 구조물의 원호와 사막의 지면 만들기</summary>

[구조물의 첫 번째 원호](../../../examples/rendering/spatial-scan/structure.ts)와 [사막 지면](../../../examples/rendering/spatial-scan/desert.ts)을 두 단계로 나눈다. `domain`이 격자를 각도·반지름 또는 XZ로 바꾸고 `place`가 그 점을 3차원에 놓는다. 합성 결과는 이름을 받으면 메시를 만드는 함수다. 같은 원호를 다른 반지름으로 만들거나, 지면의 높이 함수만 바꿀 수 있다.

```js
import { sheetMesh } from '@everlight/rendering/host'
import { duneHeight } from './examples/rendering/spatial-scan/desert.ts'

const patch = (columns, rows, domain, place) => id => sheetMesh(id, {
  columns, rows, at: (u, v) => place(...domain(u, v)),
})
const arc = (radius, start, stop, width) => patch(384, 1,
  (u, v) => [start + (stop - start) * u, radius + width * (v - 0.5)],
  (angle, r) => {
    const x = Math.cos(angle) * r
    const y = Math.sin(angle) * r
    return [x * 0.863 + y * 0.237, 72 - x * 0.324 + y * 0.952, -60 - x * 0.387 - y * 0.186]
  },
)
const spread = t => t * 42 + Math.pow(t, 7) * 305
const groundSheet = height => patch(824, 692,
  (u, v) => [spread(2 * u - 1), 24 + spread((v - 0.56) * 1.8)],
  (x, z) => [x, height(x, z), z],
)
const firstArc = arc(34, -0.756, 1.1, 1.28)
const dunes = groundSheet(duneHeight)
```

지금은 [`sheetMesh`](../../../packages/rendering/src/host/index.ts)를 호출할 때 두 함수를 실행한다. 아래 검사에서는 완성된 메시를 원본과 대조한다. 편집 가능한 원본을 보존하려면 각도 범위·폭·좌표 변환·높이 함수의 버전과 입력도 저장해야 한다. 람다 본문을 복구할 수 없는 경우 정적 메시로 지원 범위를 명시한다. 제작형에서는 `duneHeight`를 바꾸면 바위와 눈금의 접지점도 같은 높이에서 다시 구한다.

</details>

<a id="structure"></a>
### 5.3 01 거대 구조물 · 교량 너머로 번지는 파면

[구조물 원본](../../../examples/rendering/spatial-scan/structure.ts)의 기울어진 원호, 세로 측정선, 통로와 부유체를 쓴다. 아래에서 올려다보면 벽과 교량의 단차가 파면을 가른다. 가까운 철망의 구멍 사이로만 뒤쪽 선이 이어져야 한다.

```js
const ice = [0.66, 0.97, 1]
const amber = [1, 0.57, 0.238]
const wall = scanned(surface.of({ color: [0.08, 0.09, 0.1], roughness: 0.78 }), ice)
const rail = scanned(dusty(worn), ice)
const power = M.input('survey.gain')
const dial = lit(surface.with(paint, { alpha: M.clamp(M.multiply(1000, power)) }),
  ice, M.add(M.multiply(190, power), M.multiply(230, read('passed'))))

function grate(u, v, hole) {
  const uv = point.uv()
  const cutoff = -Math.cos(2 * Math.PI * hole)
  const bar = (axis, n) => M.smooth(
    M.sine(M.add(M.multiply(M.coordinate(axis, uv), n), 0.25)),
    cutoff - 0.01, cutoff + 0.01,
  )
  return surface.with(rail, { alpha: M.maximum(bar('x', u), bar('y', v)) })
}

const building = sceneFrom(tower, tower.world(true), {
  size: [1280, 1920], proxy: 'atmosphere',
  lights: [{
    id: 'sun', kind: 'directional', direction: [0.039, -1, 0.155],
    color: [0.92, 0.975, 1], illuminance: 9000, angularRadius: 0.048,
  }],
  signals: { ...towerWave, lines: contours(shaft, 0.256, towerWave.passed) },
  finishes: {
    basalt: wall, pier: wall, recess: wall, steel: rail, sill: rail,
    deck: grate(1560, 34, 0.331), railMesh: grate(2510, 10, 0.449),
    sodium: lit(metal, amber, 1800), filament: lit(metal, amber, 5500),
    aperture: worn, scale: dial, minor: dial, beam: dial, relay: dial,
  },
})
```

`grate`는 원래 UV 격자의 반복 수와 구멍 반폭으로 피복을 만든다. 사인에 ¼주기를 더하면 셀 경계에서 최대가 된다. 중앙 구멍은 두 축 모두 막대 밖일 때만 열린다. `survey.gain=0`이면 계측선의 피복과 벽 스캔이 사라진다. 통로등 `sodium`과 중앙 `filament`는 독립적으로 켜져 있다.

<a id="desert"></a>
### 5.4 02 검은 사막 · 부유체에서 지표까지

[외장판](../../../examples/rendering/spatial-scan/emitter.ts)의 모따기, 두 판 사이의 `arcLamp`, [모래와 바위](../../../examples/rendering/spatial-scan/desert.ts)를 유지한다. 눈금의 밑점에서 파동을 읽어 기둥 전체를 켠다. 표면점에서 읽으면 폭이 있는 기둥의 왼쪽과 오른쪽이 서로 다른 시각에 켜질 수 있다.

```js
const landscape = basin.world(true)
const marks = landscape.instances.filter(i => i.mesh === 'scale')
const arrival = Object.fromEntries(marks.map(({ surface, position: [x, , z] }) =>
  [surface, desertSweep(Math.hypot(x, z)).passed],
))

function ruler(key, height) {
  const uv = point.uv()
  const x = M.absolute(M.subtract(M.coordinate('x', uv), 0.5))
  const y = M.multiply(M.invert(M.coordinate('y', uv)), height)
  const stem = M.smooth(x, 0.009, 0.005)
  const tick = M.multiply(M.smooth(x, 0.2, 0.18),
    M.smooth(M.sine(M.add(M.multiply(y, 4.75), 0.25)), 0.965, 0.99))
  const alpha = M.multiply(M.maximum(stem, tick), M.smooth(read(key), 0, 0.05))
  return lit(surface.with(paint, { alpha }), amber, M.multiply(340, read(key)))
}
const rulers = Object.fromEntries(marks.map(m => [m.surface, ruler(m.surface, m.scale[1])]))

const desert = sceneFrom(basin, landscape, {
  size: [2582, 1080], proxy: 'sky',
  lights: [{
    id: 'sun', kind: 'directional', direction: [-0.76, -0.24, 0.65],
    color: [1, 0.78, 0.52], illuminance: 22000, angularRadius: 0.038,
  }],
  signals: {
    ...sandWave, ...arrival,
    lines: contours(F.altitude(), 10.5,
      F.multiply(sandWave.passed, F.smooth(ground, 13, 27))),
  },
  finishes: {
    dunes: scanned(ash, amber), stone: scanned(paint, amber),
    obsidian: dusty(worn), seam: lit(metal, amber, 6500), ...rulers,
  },
})
```

`marks`는 기존 세 기둥의 위치와 높이를 읽는다. 예제의 정적 배치에서는 제작 시 `hypot(x,z)`를 한 번 구한다. 움직이는 기둥이라면 같은 위치 판의 변환을 따르는 거리 필드로 바꾼다. 기존 `extra[1]`의 도착 비율은 가져오지 않는다. 반경은 [`rangeMetres`](../../../examples/rendering/spatial-scan/desert.ts) 한 곳에서 바뀐다. 외장 `obsidian`에는 난간과 같은 도막과 퇴적을 적용하고 틈 `seam`은 별도 발광면으로 둔다.

**빛만 바꾸는 연습.** 기존 `L` 조작처럼 태양 방향의 X 성분만 뒤집는다. `Light.direction`은 광원에서 표면으로 향하므로 기존 셰이더가 표면에서 해를 향해 쓴 벡터의 부호를 뒤집어 선언했다. 현행 [광원 패킹](../../../packages/rendering/src/scene/pack.ts)에서 방향을 정규화한다.

```js
function reverseSun(scene) {
  const { world } = scene
  const lights = world.lights.map(light => {
    if (light.kind !== 'directional' || light.id !== 'sun') return light
    const [x, y, z] = light.direction
    return { ...light, direction: [-x, y, z] }
  })
  return { ...scene, world: { ...world, lights, revision: world.revision + 1 } }
}

const leftSun = reverseSun(desert)
assert.equal(leftSun.world.lights[0].direction[0], 0.76)
assert.equal(leftSun.document, desert.document)
assert.equal(leftSun.world.meshes, desert.world.meshes)
assert.deepEqual(reverseSun(leftSun).world.lights, desert.world.lights)
```

**표현 범위.** 색과 휘도·조도는 조립을 확인하기 위한 예시값이다. 위 코드는 각진 판의 정밀 형상과 원호 배치를 살리되 벽면의 물기, 구름과 모래먼지, 눈금마다 다른 점멸을 단순화했다. 실시간 문서에 발광 채널을 기록하는 것과 주변 벽으로 빛을 전달하는 것은 별도 검사다.

<a id="outputs"></a>
### 5.5 두 장면의 출력 방법을 바꾼다

아래 형상 예시는 이관 당시의 설계 표기다. 실행하는 두 장면은 [예제의 `scanFrame`](../../../examples/rendering/spatial-scan/offline.ts)을 사용한다. 화면 미분과 대기의 방향별 밝기 같은 연산은 [지원 판정](#contract)을 거친다. 빠진 연산은 해당 재질과 연산 경로에서 진단한다.

**형상과 재질.** 변위 전 모서리까지의 거리와 물체에 붙은 무늬를 결합하고 그 위에 먼지를 올린다. `rest.edgeDistance()`는 변위 전 표면의 모서리 거리(m)를 읽고 `rest.sample`은 평가 영역과 물리적 표본 폭을 고정한다. `displacement`는 높이와 유효 범위를 재질 ID에 연결하는 기능이다. `Surface`와 `Field`는 `@everlight/rendering/material`의 제작 타입이다.

```ts
function clad(scene: RenderScene, id: string, coat: Surface, wear: Field) {
  const patch = render.compose(
    render.override(defineMaterial(id, coat, { doubleSided: true })),
    displacement(id, {
      height: M.invert(wear), zero: 1, depth: 0.004,
      bounds: [-0.004, 0], direction: 'rest-normal',
    }),
  )
  return { ...scene, document: render.define(scene.document.id + '.clad', scene.document, patch) }
}

const edge = M.smooth(rest.edgeDistance(), 0.012, 0)
const wear = rest.sample(M.clamp(M.add(loss, M.multiply(0.7, edge))), { widthM: 0.0005 })
const skin = dusty(exposeMetal(paint, wear))
const structureShot = clad(building, 'steel', scanned(skin, ice), wear)
const desertShot = clad(desert, 'obsidian', skin, wear)
```

`wear`는 각 인스턴스의 모서리와 좌표에서 0.5 mm 폭으로 평가한다. 현재의 [픽셀 폭에 따른 보정](../../../packages/rendering/src/features/material/shaders/field.ts)을 그대로 변위에 사용하면 시점에 따라 형상이 바뀐다. 고정 폭으로 평가할 구현이나 검증된 베이크가 없으면 엄격한 모드에서 거부한다. 두 외장판은 `obsidian` 재질을 공유한다. 왼쪽 판만 바꾸려면 `west` 메시를 쓰는 인스턴스의 표면 참조만 파생 재질에 연결한다. 이미 정점에 반영한 높이는 다음 경로에서 다시 더하지 않는다.

**빛과 신호.** 위 두 장면에서는 `surface.with(..., { emissive })`로 연결한 스캔이 실제 광원이다. 발광면 목록은 해당 재질을 쓰는 면에서 파생한다. 틈과 같은 자리에 가짜 점광원을 더하지 않는다. 시각에 따라 발광이나 피복이 바뀌면 광원 선택 분포와 가시성 자료도 유효한지 다시 확인한다. 정보만 보이는 버전은 깊이와 가림을 읽는 표시 단계로 명시적으로 옮긴다. 이 경우 그 선은 선형 광량·반사·그림자·광원 선택에 기여하지 않는다.

<a id="policies"></a>
#### 한 번 조립한 추적과 복원을 두 장면에 쓰기

**아래 `js`는 현재 엔진에서 실행하는 선언 검산이다.** [기존 출력 역할](../../../packages/rendering/src/offline/policy.ts)을 그대로 사용한다. [공개 GPU 역할](../../../packages/rendering/src/tracing/policy.ts)은 같은 `render.defineFeature`로 매개변수와 버전을 검사한다. 현행 CPU 실행기는 이 GPU 문서를 거부해야 한다.

```js
import * as offline from '@everlight/rendering/offline'

import * as tracing from '@everlight/rendering/tracing'
```

공통 조각에 교차와 빛 전달, 선형 필름, 표면 정보와 공간 필터를 넣는다. 실시간에만 움직임과 이전 프레임을 연결한다. 검토본에서 최종본으로 갈 때는 표본 정책 하나만 교체한다.

```js
const transport = render.compose(
  offline.rayVisibility(), offline.pathIntegral({ maxBounces: 8 }),
  offline.lightGroups({ sky: 1, lights: 6, emitters: 1 }),
)
const reconstruction = render.compose(tracing.guides(), tracing.spatial())
const budget = spp => offline.pathSamples({ spp, seed: 1306 })
const shared = render.compose(transport, tracing.film(), budget(16), reconstruction)

const interactive = render.define('scan.interactive', shared,
  render.override(budget(1)),
  render.override(offline.pathIntegral({ maxBounces: 3 })),
  render.override(tracing.guides({ motion: true })),
  tracing.primary({ stable: true }), tracing.temporal({ frames: 8 }),
)
const review = render.define('scan.review', shared)
const master = render.define('scan.master', review, render.override(budget(256)))
const unfiltered = render.define('scan.raw', master, render.remove('output.spatial', 'feature'))
const reference = render.define('scan.cpu', transport, offline.linearFilm(), budget(256))
```

등록한 역할의 의존성이 실행 순서를 정한다. `output.temporal`을 마지막에 적어도 공간 필터가 **재투영 결과**를 읽는다. 시각과 장면, 카메라가 같은 정지 구간에서는 각 공간 복원본을 한 번씩 평균한다. 두 복원 단계가 없으면 원시 층을 표시한다. 아래 검사는 다섯 정책을 저장하고 다시 읽는다. 검토본에서 표본 수만 바꿨는지, 최종본에서 뺀 필터를 원래대로 돌릴 수 있는지 확인한다.

```js
const setting = (doc, id) => doc.features.find(part => part.id === 'output.' + id)
for (const policy of [interactive, review, master, unfiltered, reference]) {
  assert.deepEqual(render.parse(render.serialize(policy)), policy)
}
const value = (doc, id, key) => setting(doc, id).parameters[key].value
assert.equal(value(interactive, 'samples', 'spp'), 1)
assert.equal(value(interactive, 'transport', 'maxBounces'), 3)
assert.equal(value(interactive, 'guides', 'motion'), true)
assert.equal(value(interactive, 'temporal', 'frames'), 8)
assert.equal(tracing.readPolicy(interactive).stable, true)
assert.deepEqual(setting(interactive, 'spatial'), setting(master, 'spatial'))
assert.equal(value(review, 'samples', 'spp'), 16)
assert.equal(value(master, 'samples', 'spp'), 256)
assert.equal(value(master, 'transport', 'maxBounces'), 8)
assert.equal(setting(master, 'temporal'), undefined)
const toReview = render.define('scan.review', master, render.override(budget(16)))
assert.deepEqual(toReview.features, review.features)
assert.equal(setting(unfiltered, 'spatial'), undefined)
const restoredOutput = render.define('scan.restored', unfiltered, tracing.spatial())
assert.deepEqual(restoredOutput.features, master.features)
assert.equal(offline.readPolicy(reference).spp, 256)
assert.deepEqual([interactive, review, master, unfiltered].map(d => tracing.readPolicy(d).spp), [1, 16, 256, 256])
assert.deepEqual(tracing.readPolicy(interactive).steps.slice(-2), ['output.temporal', 'output.spatial'])
assert.equal(tracing.readPolicy(unfiltered).iterations, undefined)
assert.throws(() => offline.readPolicy(master), error =>
  error.data?.code === 'render.policy.unknown' && error.data.path[1] === 'output.film')
```

**해상도와 출력의 합성 검사** · 아래 함수는 이 문서의 입력 검사다. 현재 엔진 전체에 하한이 적용됐다는 뜻은 아니다. 촬영 크기를 먼저 정하면 출력 정책을 바꿔도 관측이 유지된다.

```js
const nativeSize = (w, h) => {
  if (![w, h, w * h].every(Number.isSafeInteger) ||
      Math.min(w, h) < 1080 || Math.max(w, h) < 1920)
    throw new RangeError('native frame below FHD')
  return Object.freeze([w, h])
}
const scanSizes = [nativeSize(1280, 1920), nativeSize(2582, 1080), nativeSize(1400, 1960)]
const atSize = size => output => ({ size: nativeSize(...size), output })
const fromReview = tracing.interactive(review)
for (const size of scanSizes) {
  const requests = [fromReview, review, master].map(atSize(size))
  assert.deepEqual(requests.map(r => tracing.readPolicy(r.output).spp), [1, 16, 256])
  for (const r of requests) assert.deepEqual(r.size, size)
}
for (const size of [[1920, 1080], [1080, 1920], [3840, 2160]])
  assert.deepEqual(nativeSize(...size), size)
for (const size of [[1280, 720], [2560, 900], [1080, 1919], [1920.5, 1080]])
  assert.throws(() => nativeSize(...size), RangeError)

// 같은 해상도의 이름만 믿지 않고 실제 단계별 유효 크기를 대조하는 예
const verifyGrid = requested => ([w, h]) => {
  nativeSize(...requested)
  if (w !== requested[0] || h !== requested[1]) throw new RangeError('native grid mismatch')
}
const uhd = nativeSize(3840, 2160)
const active = [uhd, uhd, uhd, uhd] // 가이드, 광량, 복원, 표시
active.forEach(verifyGrid(uhd))
for (const pass of active.keys())
  assert.throws(() => active.with(pass, [1920, 1080]).forEach(verifyGrid(uhd)), RangeError)
```

**실행 예시** · [세션](../../../packages/rendering/src/tracing/runtime.ts)과 [가이드](../../guides/rendering/tracing.ko.md)를 참고한다. `scan.scanFrame`은 현행 예제 함수다. 장치와 저장소는 실행할 때만 주입한다. 두 요청에서 같은 자세와 크기를 고정하고 시간 진행은 호스트가 맡는다.

```ts
import * as scan from './examples/rendering/spatial-scan/offline.ts'

for (const shot of [0, 1] as const) {
  const frame = scan.scanFrame(shot, { time: 7.68, travel: 0, size: scanSizes[shot] })
  const view = tracing.view('camera.' + shot)
  const store = offline.memoryFilmStore()
  const preview = tracing.prepare(frame, interactive, { device })
  const final = tracing.prepare(frame, master, { device })
  await tracing.run(preview, { view, signal })
  await tracing.run(final, { store, signal })
}
```

실시간 재생 중에는 뷰가 연속된 관측의 이력을 소유한다. 한 장만 열면 이력이 비어 있다. 같은 메시·교차면과 장치 세대에서는 가속 구조를 공유한다. 두 정책의 반사 한도와 표본열이 다르면 광량을 섞지 않는다. `review`의 16개 표본은 [누적 키와 저장 구간](offline-path-tracing/contract.ko.md#keys)이 맞고 재개를 요청했을 때만 `master`의 앞부분이 된다.


**12초 영상.** 컷이 없다면 `n = 0…287`에서 `time = n / 24`로 같은 함수를 반복한다. 셔터 시각마다 하나의 관측을 공유하고 아직 게시되지 않은 프레임은 취소할 수 있다. 7.68초는 별도 비교 스틸이다. 영상에서 가장 가까운 184번 프레임은 약 7.667초로 사막 파면의 반경도 약 40.889 m다. 마지막에 12초 프레임을 덧붙이면 첫 프레임이 중복된다.

<a id="probe"></a>
### 5.6 지금 실행할 수 있는 검사

저장소 루트에서 아래 명령으로 이 문서의 `js` 블록만 순서대로 실행한다. 파동, 형상, 현재 렌더 문서와 [출력 정책의 합성·복원](#policies)을 검산한다. `ts` 목표 호출과 GPU 광선 추적은 실행하지 않는다.

```sh
awk '/^```js$/{code=1; next} /^```$/{code=0} code' \
  docs/features/rendering/offline-path-tracing.ko.md | node --import tsx --input-type=module
```

| Node.js 22.16.0에서 확인한 범위 | 거대 구조물 | 검은 사막 |
| --- | --- | --- |
| 하늘·대기 대체 후 인스턴스 / 재질 | 3,946 / 14 | 1,593 / 7 |
| 합성으로 다시 만든 위치·인덱스·법선·UV | 첫 번째 원호의 모든 성분 일치 | 모래 지면의 모든 성분 일치 |
| CPU에서 파면 중심 확인 | 중심 위 `69.12 / 0.66` m | 40.96 m → 반경 변경 후 51.2 m |
| 문서 저장·복원, 블룸만 변경·복원 | 통과 | 통과 |
| 출력 정책 다섯 개 저장·복원, 1·16·256 SPP와 공간 필터 제거·복구 | 통과 | 통과 |
| FHD 하한, 정책별 크기 불변, 4K 요청 중 단계별 FHD 축소 거부 | 통과 | 통과 |
| 복원한 문서를 WGSL·GLSL 기록 장치에 제출 | 양쪽 통과 | 양쪽 통과 |

기록 장치에서는 명령 제출까지만 확인했다. 새 코드를 실제 GPU에서 그린 결과, 각 채널의 광량, 경로 추적 출력, 움직이는 장면의 체감 품질은 미실행이다. [기존 영상](../examples/spatial-fui/scans/results.ko.md)은 이 예시의 검증 화면으로 세지 않는다.

<details>
<summary>검사 코드 펼치기 · 형상, 파면, 좌표 오류, 세 눈금, 직렬화, 교체와 렌더 명령</summary>

```js
function sameMesh(world, surfaceId, build) {
  const key = world.instances.find(i => i.surface === surfaceId).mesh
  const source = world.meshes.find(m => m.id === key)
  const rebuilt = build(key)
  for (const name of ['positions', 'indices', 'normals', 'uvs']) {
    const a = source[name], b = rebuilt[name]
    assert(a.length === b.length && a.every((value, i) => value === b[i]), key + '.' + name)
  }
}
sameMesh(building.world, 'scale', firstArc)
sameMesh(desert.world, 'dunes', dunes)

const at = (field, t = 7.68, strength = 1) =>
  evaluateField(field, { inputs: { 'time.seconds': t, 'survey.gain': strength } })

assert.equal(at(towerWave.front)(0, 72 + 69.12 / 0.66, -60), 1)
assert.equal(at(sandWave.front)(40.96, 5, 0), 1)
assert.equal(at(sandWave.passed)(41.96, 5, 0), 0)
assert.equal(at(sandWave.front, 7.68, 0)(40.96, 5, 0), 0)
assert.equal(at(sandWave.front, 12)(0, 0, 0), 0)
const wider = sweep(ground, 80, desertPhase)
assert.equal(at(wider.front)(40.96, 5, 0), 0)
assert.equal(at(wider.front)(51.2, 5, 0), 1)
assert.equal(at(sandWave.front, 6)(32, 0, 0), 1)
assert.equal(at(wider.front, 4.8)(32, 0, 0), 1)
assert.throws(() => sweep(ground, 0, desertPhase), /reachM/)
assert.throws(() => declareField('bad', shaft, { range: [0, 200], space: 'world-xz' }),
  /depends on the height/)
assert.equal(marks.length, 3)
for (const { surface: key, position: [x, y, z] } of marks) {
  const t = 12 * Math.hypot(x, z) / 64
  assert.equal(at(arrival[key], t - 0.25)(0, 0, 0), 0)
  assert.equal(at(arrival[key], t + 0.25)(0, 0, 0), 1)
  assert(Math.abs(at(arrival[key], t)(0, 0, 0) - at(sandWave.passed, t)(x, y, z)) < 1e-9)
  assert.equal(at(sandWave.front, t)(x, y, z), 1)
}

import { createRenderer } from '@everlight/rendering/host'
import { createRecordingDevice } from '@everlight/rendering/device'

const softer = render.override(
  fx.bloom({ intensity: 0.04, spread: 0.81, levels: 6, steady: false }),
)
for (const scene of [building, desert]) {
  const { document: doc, world } = scene
  const saved = render.parse(render.serialize(doc))
  assert.equal(render.hash(doc), render.hash(saved))
  const variant = render.define(doc.id + '.soft', saved, softer)
  assert.deepEqual(variant.materials, doc.materials)
  const other = d => d.features.filter(f => f.id !== 'bloom')
  assert.deepEqual(other(variant), other(doc))
  const glow = d => d.features.find(f => f.id === 'bloom')
  assert.notDeepEqual(glow(variant), glow(doc))
  const restored = render.define(doc.id, variant, render.override(glow(doc)))
  assert.deepEqual(restored.features, doc.features)
  for (const language of ['wgsl', 'glsl']) {
    const device = createRecordingDevice({ language, compute: language === 'wgsl' })
    const renderer = createRenderer({ device })
    try {
      const view = await renderer.view({ ...scene, document: saved, id: 'test' })
      view.render({ time: 7.68, delta: 0, cut: true })
      assert(device.commands.some(c => c.kind === 'raster' && c.label === 'bloom.apply'))
    } finally {
      renderer.dispose()
      device.dispose()
    }
  }
  console.log(world.id, world.instances.length, doc.materials.length, 'OK')
}
```

</details>


### 5.7 이관 순서와 책임

**먼저 검은 사막의 외장판 한 장을 끝까지 연결한다.**

1. 기존 상세 형상에서 `west` 한 장, 맞은편 판, `arcLamp`와 가까운 모래를 **같은 원본의 선택**으로 가져온다. 선택은 두 경로에 동일하게 적용한다. 부분 시험을 통과한 뒤 선택을 풀어 사막 전체로 확장한다. `world(film)`은 이관 중 비교용으로만 두고 제작 원본은 상세 형상 하나로 정한다.
2. `survey.extra`의 숫자 분기를 재질·발광·피복·신호 입력으로 분해한다. `sunSide`는 하나의 방향광을 움직인다. 하늘 상자는 환경의 방향별 밝기를 공급한다. 복사한 상자 메시가 모든 탈출 광선을 가로막지 않도록 한다. 얇은 틈은 실제 면적을 가진 발광부로 선언하고, 표면에 직접 그려 두었던 주황색 보정은 해당 물리 경로에서 제거한다.
3. `duneHeight`와 변위의 기준 좌표를 지면·눈금·스캔 선이 함께 읽는다. 지형 위 선은 최종 적중 위치에서 높이와 반경을 평가한다. 최대 반경이 64 m라면 위상 0.64에서 스캔 선의 중심은 수평면상 원점에서 **40.96 m** 떨어져 있다. 앞에 선 바위 뒤로 가려져야 한다. 멀리서 선 폭을 필터링해도 중심은 같은 곳을 지난다.
4. 현재의 `G`는 신호를 끈다. 발광 틈은 별도 조절값으로 둔다. `L`에 해당하는 태양 반전, 신호 on/off, 틈의 휘도 변경을 각각 단독으로 수행한다. 비교마다 카메라와 다른 두 값을 원상 복구한다. 시점·표본별 `survey.disc/offset/sample`은 계산 계획으로 옮긴다.

**같은 합성을 거대 구조물의 통로에 쓴다.**

같은 도막 손상과 퇴적 함수를 난간과 교량에 다시 적용한다. `sodium`과 `filament`는 조명에 기여하는 발광으로, 교량 철망은 구멍이 있는 피복으로 선언한다. 스캔 링과 세로 눈금은 공간에 놓인 원본 형상을 유지한다. 신호를 켰을 때 난간 앞과 뒤에서 보이는 구간이 달라져야 한다. 신호가 벽을 실제로 비출지, 가림만 받는 정보 표시일지는 **같은 원본에서 한 번** 선택한다. 어느 쪽이든 렌더러 전환으로 바뀌지 않는다.

먼지와 안개가 필요한 경우 두 경로에서 공유할 수 있는 깊이 기반 표시 효과의 범위를 먼저 정한다. 이를 체적 산란이라고 보고하지 않는다. 현재의 시선 의존 효과를 옮기지 못했다면 해당 화면은 부분 지원이다. 필수 표현을 뺀 화면으로 원본 전체가 지원된다고 판정하지 않는다.

**엔진과 예제의 경계**

| 위치 | 맡을 일 |
| --- | --- |
| `@everlight/rendering`과 기존 `/material`, `/features`, `/host` | 한 선언의 의미·단위·검증, 프레임 고정, 공통 형상·재질 평가와 출력 역할, 실시간 계획의 연결 |
| 선택적으로 로드할 경로 추적 실행기 | 공통 표면·교차·복원 역할을 GPU 계획으로 내린다. CPU 제품 실행기, 네이티브 컴파일과 파일 저장소는 제작 경계에 유지한다. |
| `@everlight/cinematic-production`과 파일을 소유한 호스트 | 셔터 시각, 작업 승인·취소, 파일 저장·복원과 최종 전달. 새 제작 의존성이 게임 실행에 유입되지 않게 분리 |
| `packages/reference`와 `scripts/reference` | 확산 수치 기준, 독립 비교와 기록. 공개 제품 경로에서 비공개 소스를 직접 가져오지 않는다. |
| `examples/rendering/spatial-scan` | 외장판·모래·금속·통로의 조합과 수치, 카메라, 조작, 비교 장면. 엔진에는 특정 작품의 이름이나 분기를 넣지 않는다. |

**선택지.** 작품마다 기준기용 장면을 따로 변환하는 방식은 D06처럼 작은 수치 시험에 적합하지만 원본을 편집할 때 누락을 감지하기 어렵다. 모든 셰이더를 CPU에서 해석하는 방식은 `survey`처럼 이미 조명을 합친 색에서 반사율과 방출을 구분해 주지 못한다. 공통 선언에서 물리적 의미를 보존하는 방식은 최초 이관 비용이 든다. 그 비용을 감수하고 이후의 렌더러 전환과 재편집을 한 곳에서 검증하는 안을 추천한다.

<a id="acceptance"></a>
## 6. 무엇을 보여 주면 성공인가

A~J는 [기존 통합 설계](offline-path-tracing/contract.ko.md#accept)의 회귀 기준이다. 통합판에는 아래 [K~O](#gpu-acceptance)를 함께 적용한다. [그래픽 실행 검증](../graphics/v2/execution-implementation.ko.md)과 [기술 데모 규칙](../../../rules/technical-demos/README.md)을 따른다.

**[기준 촬영](#native-resolution)** · 검은 사막 근접 1400×1960, 전경 2582×1080, 거대 구조물 1280×1920. 첫 스틸은 12초 주기의 7.68초, 위상 0.64, `travel=dx=dy=0`, `zoom=gain=density=sunSide=1`로 둔다. 근접은 `detail=1`이다. 두 렌더러의 자세·화각·클리핑, 표시 노출(f/2, ISO 120, 1/32초), 시드 1306을 고정한다. 핀홀·단일 시각으로 먼저 비교한다. 렌즈 흐림과 셔터 적분은 따로 켠다.

| 시험 | 조작과 비교 | 통과 근거 |
| --- | --- | --- |
| A. 렌더러만 전환 | 고정 프레임 하나를 WebGPU, WebGL 2, CPU에 전달한 뒤 원래 뷰로 복귀 | 원본·관측 식별값과 입력 목록 일치. 동일 삼각형·중앙 광선, 같은 가림 조건에서 경계 1px을 제외한 불투명 인스턴스 ID 불일치 0건. 깊이는 광선 거리(m)로 환산해 비교 |
| B. 마모와 퇴적 | 회전과 확대 뒤 같은 표면점을 조회하고 `weather.dust`만 증가·복원 | 결손 위치 고정. 같은 필터 폭에서 색·금속성·거칠기의 채널별 절대 오차 ≤ 0.001. 먼지량 복원 시 원본과 채널 복원. 난간에서도 같은 함수 사용 |
| C. 실제 변위 | 높이만 0으로 만든 뒤 복원. 근접·원경·비스듬한 각도에서 균일 고분할 대조군과 비교 | 실루엣과 자기 그림자가 함께 변한다. 목표 실루엣 오차 최대 0.5px, 공유 경계 틈 0건. 반사에만 보이는 면도 검사하고 삼각형 수·최대 메모리를 병기 |
| D. 빛 전달 | D06의 벽만 교체하고 채광창을 닫는다. 사막에서는 태양 방향, 틈 휘도, 차폐판을 각각 변경 | D06의 직접광 불변과 간접광 R/G 순서 재현. 틈이 직접 보이지 않는 수광면에서 반사 경로를 막으면 간접광만 감소. 블룸을 꺼도 선형 값에 차이가 남음 |
| E. 합과 수렴 | 상수 환경·흑색 방·단일 광원과 거친 금속을 검사. 서로 다른 시드 8개로 16·64·256 SPP를 비교 | 비유한 값 0건. Float64 기준기의 선형 분해 최대 오차 ≤ 10⁻¹². 독립 고표본 기준 영상 대비 256 SPP의 영역별 평균제곱근오차 중앙값이 16 SPP보다 감소. 평균 밝기의 편향도 별도로 기록 |
| F. 재개와 격리 | CPU에서 64 SPP 일괄, 16→64, 역순 타일, 중간 종료 후 복원, 동시 두 뷰를 비교 | 고정 빌드·정밀도·픽셀별 합산 순서에서 각 선형 층과 표본 수가 바이트 단위로 일치. 손상·자산 교체·시드 변경은 재개 거부. 표시 노출만 편집했을 때 새 광선 0개 |
| G. 실패와 회귀 | 미지원 `survey`, 누락 텍스처, 불완전한 가상 형상, 예산 초과, 작업 취소를 주입 | 원본 경로와 원인·필요 능력이 표시된다. 완료본 오염 0건. 기존 실시간 전용 문서는 각 원래 장치에서 계속 실행 |
| H. 제작 경험 | 에디터와 독립 실행본에서 같은 샘플을 열고 한 판을 선택해 원본 수정 → 재출력 → 원복 | 편집과 결과가 같은 선언으로 이어진다. 12초 연속 구간에서 표면 무늬·가림·선의 이동을 본다. 제작에 참여하지 않은 관객에게 먼저 설명 없이 보여 주고 알아본 변화와 다시 보고 싶은 순간을 기록 |
| I. 신호와 공간 | 사막 반경 64 → 80 → 64 m, 구조물의 세로 가중치 0.66 → 1 → 0.66을 각각 바꾼다. 순차 재생·직접 탐색·역순 프레임에서 비교 | 7.68초의 중심 거리는 사막 40.96 → 51.2 → 40.96 m, 구조물 수직 방향 104.727… → 69.12 → 104.727… m. 선형 광량과 별도로 파면 위치 오차 ≤ 1 mm. 세 눈금의 도착 시각은 `12 × 수평 거리 / 반경`과 일치. 표본 수를 늘려도 시각·사건 수 불변 |
| J. 합성의 독립성 | 공통 파동에 다른 거리 함수를 넣고 문서를 저장·복원한다. 장면 ID와 등록 순서를 바꾸고 렌더러를 수정하지 않은 채 두 장면을 다시 출력한다. | 위치·광량·가림이 같은 입력에서 유지된다. 거리·색·광원에 장면명 분기 0건. 단위 불일치, 순환 변위, 누락 슬롯, 미등록 적분 정책은 원본 경로와 함께 실행 전에 거부. 이전 출력 유지 |

D의 검사는 벽과 수광면 사이의 차이를 선형 영상의 **같은 내부 픽셀 집합**에서 측정한다. 두 조건에 같은 난수열을 쓰고, 여러 시드의 짝 차이와 신뢰구간을 남긴다. E의 독립 기준은 확산 부분에서 비공개 기준기와 해석 가능한 장면을, 금속 부분에서 물성·광량·카메라를 맞춘 별도 적분 결과를 쓴다. 판정할 근거가 없으면 미실행으로 남긴다.

<a id="gpu-acceptance"></a>
### 두 출력이 실제로 같은 기능을 쓰는가

| 시험 | 확인할 차이 |
| --- | --- |
| K · 선언과 공유 | 두 장면에서 표본 수·필터만 교체하고 원복한다. 장치별 실제 패스와 원본 연산을 연결하고 같은 장치·입력에서 BVH를 다시 만들지 않는다. |
| L · GPU 광량 | 동일 조건의 GPU 원본과 CPU·독립 기준에서 가림, 직접광, 간접광, 발광, 편향을 대조한다. 각 장치의 실행 여부를 따로 기록한다. |
| M · 공간 복원 | 같은 원본에서 필터만 바꿔 교량의 밝은 점과 사막 외장판의 얼룩을 줄인다. 철망의 구멍, 발광 틈, 마모와 스캔 선은 보존한다. |
| N · 시간 안정성 | 이동 카메라, 정지, 스캔 소등, 가림 해제와 컷에서 깜빡임·잔상을 검사한다. 두 뷰 사이에 이전 색이 섞이면 실패다. |
| O · 제작과 비용 | 16 SPP 검토본과 256 SPP 제작본을 따로 표시한다. 양쪽 장치의 실제 경로 수, 필터·파일 비용, 취소·재개와 12초 전 구간을 확인한다. |

수치, 비교 영상과 재현 방법은 [통합 설계의 K~O](offline-path-tracing/contract.ko.md#tests)에서 관리한다. 실시간 래스터의 속도나 디노이징한 화면으로 GPU 원본의 오차를 대신 판정하지 않는다.

## 7. 개발 순서와 종료 조건

[기존 통합 P0~P8](offline-path-tracing/development.ko.md#phases)과 [성능 P0~P7](offline-path-tracing/development.ko.md#performance)은 번호를 구분한다. **[03 Ultra 한 번](offline-path-tracing/prompt.ko.md#implementation)**으로 기존 미완료와 성능 개선을 통합한다. 매 단계 정상·거부·통합 시험 후 다음으로 이어 간다. A~O에 [성능 시험 R0~R7](offline-path-tracing/contract.ko.md#performance-tests)을 더한다. 공통 선결 조건은 전체 픽셀과 프레임을 새로 계산한 FHD 이상 관측이다.

- **04 Persistent** · 같은 입력·장치에서 준비 1회와 본측정 3회로 기준을 잡는다. A~O·R0~R7과 [시간·자원·화질 조건](offline-path-tracing/development.ko.md#measure)을 만족하면 종료한다. 비용 미달은 항목별 중앙값을 20% 이상 개선해 한도 안에 넣고, 품질 미달은 해당 시험을 통과해야 한다. 기존 사용량을 포함해 후보 6개 또는 누적 8시간 중 먼저 닿는 한도에서 멈춘다. 남은 조건이 있으면 미완료다.
- **05 Ultra** · 빈 캐시에서 독립 검산과 실제 출력을 재현한다. 처음 보는 관객의 반응, 화면 품질, 엔진 재사용, 동작·비용을 구별한다.

참여 매질의 다중 산란, 분광·양방향 적분, 분산 렌더 농장과 특정 업체의 학습 모델 연동은 필수 범위에서 제외한다. GPU 가속과 공통 디노이징은 이번 통합 범위에 포함한다.
