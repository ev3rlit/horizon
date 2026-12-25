# TA-20 · GPU 중심 렌더링

[피처 목록](README.md) / GPU-Driven Rendering

시점에 실제로 보이는 지형과 식생에 제출 비용을 집중하고, 가려진 개체가 많을 때와 넓게 열린 전망에서의 차이를 측정한다.

## 현재 구현과 경계

[공간 분할](../../../src/three/partition.ts), [풀 배치](../../../src/three/foliage.ts)와 [렌더러](../../../src/three/renderer.ts)는 인스턴스와 배치 단위의 가시성 검사를 쓴다. 실험용 지형 구간은 CPU에서 경계 상자와 절두체를 검사한다. WebGL 2와 WebGPU의 공통 경로에 모든 컴퓨트 기법이 제공되지는 않는다.

WebGPU는 [풀의 생육 값](../../../src/three/grass-growth.ts)을 뿌리마다 계산해 정점과 그림자에 공유한다. WebGL 2는 정점 계산을 쓴다. [같은 경로의 성능 실험](../../../examples/studio/tests/alpine.mjs)에서 컬링과 계산 공유를 각각 끌 수 있다. [초지 실험과 측정값](alpine-guide.ko.md)에서 범위와 한계를 확인한다.

## 입력과 출력

개체별 경계, 원점 기준 좌표, 시야와 깊이 정보에서 가시 ID 목록과 드로우 인수를 만든다. 그림자와 반사 뷰는 각각 가시성을 판정한다. 지원되지 않는 장치에서는 기존 인스턴스 경로를 유지한다.

## 기술 키워드

### 제출과 가시성

카메라 급회전과 전 프레임 깊이의 불일치를 고려한다. 가시 개체를 놓치지 않는 보수적 경계를 사용한다.

`GPU-driven Rendering` · `Compute Shader` · `Indirect Drawing` · `Multi Draw Indirect` · `GPU Instancing` · `GPU Culling` · `Frustum Culling` · `Occlusion Culling` · `Hierarchical Z-Buffer (Hi-Z)` · `Meshlet Culling` · `Cluster Culling` · `Backface Cone Culling` · `GPU LOD Selection`

### 명령 생성과 메모리

목록 압축, 메모리 대역폭, 깊이 선행 패스와 비동기 실행의 실제 비용을 단계별로 분리한다.

`GPU Instance Compaction` · `Prefix Sum / Scan` · `Bindless Resources` · `Mesh Shaders` · `Visibility Buffer` · `Persistent GPU Buffers` · `Async Compute` · `Depth Pre-pass` · `Early-Z` · `Overdraw Reduction` · `Wave Intrinsics` · `GPU Occupancy` · `Memory Coalescing`

## 수용 기준

1. `npm --prefix examples/studio run bench:partition`에서 드로우 수와 제출 삼각형을 대조한다. 컬링을 끈 기준 화면과 비교해 누락 영역을 찾는다.
2. 개방된 원경, 밀집 초지와 반사 뷰에서 CPU 제출과 GPU 완료 시간을 분리한다. 지원되지 않는 타이머에 0을 넣지 않는다.

관련 피처 · [TA-10 자연물 배치](10-scattering.ko.md) · [TA-11 식생과 생태계](11-vegetation.ko.md) · [TA-19 초대형 월드 렌더링](19-large-world.ko.md) · [TA-26 렌더링 검증](26-validation.ko.md)
