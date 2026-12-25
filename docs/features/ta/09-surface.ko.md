# TA-09 · 표면의 입체감

[피처 목록](README.md) / Surface Geometry

실루엣과 실제 접촉에 영향을 주는 구조를 구분해 화면에서 의미 있는 크기만큼 입체감을 배정한다.

## 현재 구현과 경계

[지형 메시](../../../packages/engine/src/terrain.ts)와 [바위](../../../src/three/rocks.ts)는 기하를 사용한다. [툰드라](../../../src/three/tundra.ts)와 [사막](../../../src/three/desert.ts)의 작은 모래 물결은 기울기로 표현하므로 보행 높이에는 영향을 주지 않는다.

[이끼 표면](../../../src/three/turf-material.ts)은 6.25cm 격자의 둔덕, 카메라 바로 앞의 7.8125mm 격자와 끝순 교차점을 사용한다. 9겹 셸도 같은 위치에서 비교할 수 있다. 바깥 윤곽은 지지 메시를 따른다. [초지 실험과 측정값](alpine-guide.ko.md)에서 범위와 한계를 확인한다.

## 입력과 출력

표면 높이 범위(m), 화면 점유율과 시선 입사각을 받는다. 윤곽을 바꾸는 상세에는 실제 메시, 작은 요철에는 기울기나 시차 표현을 선택한다. 변위가 있을 때는 컬링 경계와 그림자 표면도 함께 갱신한다.

## 기술 키워드

### 실제 형태

거리와 투영 오차를 사용해 분할량을 정한다. 경계에서 이웃과 같은 높이를 사용한다.

`Geometry Displacement` · `Heightmap Displacement` · `Vector Displacement` · `Hardware Tessellation` · `Adaptive Tessellation` · `Micropolygon Rendering` · `Virtualized Geometry` · `Micro Mesh` · `Geometry Amplification` · `Mesh Shader`

### 시차와 미세 차폐

윤곽, 히트 테스트와 실제 그림자에 반영되는 범위를 기록한다. 비스듬한 시점의 비용을 따로 잰다.

`Parallax Occlusion Mapping (POM)` · `Relief Mapping` · `Self-shadowed Parallax` · `Screen-space Displacement` · `Normal Mapping` · `Detail Normal Mapping` · `Horizon Mapping` · `Contact Shadows`

## 크기별 우선 검토

| 대상 | 우선 검토 기술 |
|---|---|
| 산맥 | 실제 지형 지오메트리 |
| 절벽 | 고밀도 메시 |
| 바위 | 스캔 메시 및 LOD |
| 돌과 자갈 | GPU Instancing |
| 모래 물결 | Displacement / POM |
| 작은 균열 | Height / Normal |
| 모래 입자 | Micro Normal / Glints |

## 수용 기준

1. 근접 촬영과 지면 높이 측정에서 실제 변위량과 접촉 오차를 분리해 남긴다.
2. 거리 전환 구간에서 경계 틈과 그림자의 갑작스러운 이동을 확인한다.

관련 피처 · [TA-03 산맥과 암석 형성](03-mountains.ko.md) · [TA-08 텍스처 반복 제거](08-anti-tiling.ko.md) · [TA-19 초대형 월드 렌더링](19-large-world.ko.md) · [TA-22 움직이는 화면의 안정성](22-temporal.ko.md)
