# TA-19 · 초대형 월드 렌더링

[피처 목록](README.md) / Large World Rendering

근접 지면의 접지와 수십 km 밖의 능선이 긴 이동 경로에서 동시에 안정적이어야 한다.

## 현재 구현과 경계

[적응형 메시](../../../packages/engine/src/adaptive.ts)는 미리 정한 세부 중심에 정점을 배분한다. [원경 확장](../../guides/studies/rendering/surround.ko.md)은 중앙 32km 바깥을 80km까지 잇는다. [LOD 실험](../../guides/studies/rendering/lod.ko.md)과 실제 런타임의 채택 여부를 구분한다. 이동에 따라 타일을 계속 교체하지 않는다. [지형 구간 가시성 검사](../../../src/three/terrain-ranges.ts)는 고정된 인덱스 배열의 일부만 제출한다. 추가 드로와 일부 경계 픽셀 차이를 고려해 `terrainCulling`의 기본값은 꺼짐이다.

## 입력과 출력

월드 좌표, 타일 경계, 렌즈와 출력 픽셀 수, 삼각형 예산을 받아 가시 패치와 세부 단계를 정한다. 논리 위치는 월드 공간에 두고 GPU에 가까운 원점 기준 위치를 전달한다.

## 기술 키워드

### 지형 분할과 전환

오차가 큰 패치를 우선 세분한다. 이웃의 공유 경계와 한 단계 전환 중 접지 위치를 유지한다.

`Geometry Clipmaps` · `Terrain Quadtree` · `Continuous Distance-Dependent LOD (CDLOD)` · `Chunked LOD` · `Geomipmapping` · `Terrain Patch Rendering` · `Camera-centered Terrain` · `Adaptive Mesh Refinement` · `Screen Space Error` · `Geomorphing` · `Seam Stitching` · `Crack-free Terrain` · `Hierarchical LOD (HLOD)` · `Virtualized Geometry` · `Meshlet Rendering` · `GPU-driven Terrain`

### 대규모 좌표계

긴 이동에서 CPU 좌표와 GPU 좌표의 오차, 원점 전환과 깊이 정밀도를 따로 측정한다.

`Large World Coordinates` · `Floating Origin` · `Origin Rebasing` · `Camera-relative Rendering` · `Double Precision Coordinates` · `High / Low Position Encoding` · `Reversed-Z` · `Infinite Far Plane` · `Depth Precision`

### 원거리 지형

실루엣과 간접광을 보존하는 대체물을 검토한다. 반사 뷰에도 원경이 필요한지 별도로 판정한다.

`Far-field Terrain` · `Horizon Mesh` · `Distant Landscape Proxy` · `Terrain Impostor` · `Hierarchical Heightfield` · `Distant Material Baking` · `Far-field Lighting` · `Horizon Culling`

## 수용 기준

1. `npm --prefix examples/studio run test:origin`과 [정밀도 실험](../../guides/studies/rendering/precision.ko.md)에서 원점 변경 시 돌과 지표의 상대 이동을 잰다.
2. [21km 비행](../../guides/world/crossing.ko.md)에서 최대 높이 오차와 능선의 픽셀 오차를 기록한다. 타일 경계의 균열과 전환 직전·직후 팝인을 따로 검사한다.

관련 피처 · [TA-01 대규모 지형 생성](01-terrain.ko.md) · [TA-09 표면의 입체감](09-surface.ko.md) · [TA-20 GPU 중심 렌더링](20-gpu.ko.md) · [TA-21 스트리밍과 리소스 관리](21-streaming.ko.md) · [TA-22 움직이는 화면의 안정성](22-temporal.ko.md)
