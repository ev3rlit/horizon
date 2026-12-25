# TA-01 · 대규모 지형 생성

[피처 목록](README.md) / Terrain Generation

지평선에서 읽히는 주능선과 가까운 골을 같은 지형에서 만든다. 시점을 이동해도 골짜기가 이어지고 지형을 직접 밟을 수 있어야 한다.

## 현재 구현과 경계

[표고 디코더](../../../packages/engine/src/elevation.ts)가 원자료를 복원한다. [지형 생성기](../../../packages/engine/src/terrain.ts)는 절차적 고산·대지와 실측 표고 기반 툰드라·사막를 지원한다. 배수망을 따라 제한된 절개를 더한다. 지질 시대의 침식 전 과정을 계산하지는 않는다. [사구 생성기](../../../packages/engine/src/aeolian.ts)는 표고에 남은 두 비탈의 기울기에서 능선 정점을 보정한다.

## 입력과 출력

표고 격자와 수평 범위(m), 기준면, 기울기, 시드, 세부 중심을 받는다. 원본과 가공층을 분리하고 메시 정점과 인덱스를 생성한다. 표본 간격보다 짧은 파장의 기여를 줄인다. 카메라와 산란기는 확정된 삼각형에서 높이를 읽는다.

## 기술 키워드

### 지형 원천 데이터

좌표계, 수평·수직 단위와 해상도를 기록한다. 수목이 포함된 표고와 지표면 표고의 차이를 확인한다.

`Digital Elevation Model (DEM)` · `Digital Terrain Model (DTM)` · `LiDAR Point Cloud` · `Satellite Imagery` · `Geographic Information System (GIS)` · `Photogrammetric Reconstruction` · `Heightfield` · `Terrain Stamping` · `Terrain Compositing` · `Multi-resolution Heightmap`

### 절차적 지형 생성

큰 능선을 정하고 지류를 연결한 후 파장별로 디테일을 더한다. 축에 평행한 패턴은 회전시켜 검사한다.

`Procedural Terrain Generation` · `Fractal Brownian Motion (fBm)` · `Ridged Multifractal Noise` · `Hybrid Multifractal Noise` · `Domain Warping` · `Voronoi Noise` · `Erosion Noise` · `Spectral Terrain Synthesis` · `Terrain Synthesis by Example` · `Procedural Mountain Generation` · `Ridge Line Generation` · `Valley Network Generation` · `Multi-scale Terrain Synthesis`

### 지질학적 지형 시뮬레이션

수력 침식, 사면 붕괴, 바람, 빙하와 하천을 구분한다. 물질 이동을 시뮬레이션할 경우 유입·유출과 퇴적량을 따로 기록한다.

`Hydraulic Erosion` · `Thermal Erosion` · `Aeolian Erosion` · `Glacial Erosion` · `Fluvial Erosion` · `Sediment Transport` · `Sediment Deposition` · `Stream Power Law` · `Drainage Basin` · `Watershed Analysis` · `Flow Accumulation` · `Tectonic Uplift` · `Geological Stratification` · `Differential Erosion` · `Talus Formation`

## 수용 기준

1. 같은 표고·시드·설정에서 정점과 인덱스가 재현되고 경계에 틈이 없어야 한다.
2. Krossá에서 절개량만 바꿔 유로와 평지를 비교한다. `npm --prefix examples/studio run bench:sampling`으로 높이 오차를 거리별로 보고한다.
3. 주능선은 [전망점 검사](../../guides/world/scouting.ko.md)에서 정밀도 변경 전후의 화면 오차를 남긴다.

관련 피처 · [TA-03 산맥과 암석 형성](03-mountains.ko.md) · [TA-04 지형 분석과 환경 데이터](04-analysis.ko.md) · [TA-19 초대형 월드 렌더링](19-large-world.ko.md)
