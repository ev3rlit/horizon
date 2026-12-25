# TA-10 · 자연물 배치

[피처 목록](README.md) / Procedural Scattering

노출된 기반암 주변에 파편이 모이고 흙과 자갈이 낮은 곳을 메우도록 배치한다. 아티스트가 영역을 수정해도 무관한 군집은 고정한다.

## 현재 구현과 경계

[바위 배치](../../../packages/engine/src/rocks.ts)와 [초지 배치](../../../packages/engine/src/meadow.ts)는 월드 시드와 생성기 ID로 후보를 만들고 실제 지면을 조회한다. `talusBias`와 `windwardThinning`은 각자 독립된 난수 채널을 사용한다. 재질이 쓰는 정점값을 보행 지면의 삼각형에서 보간해 후보를 선별한다. 물리 낙석, 개체 간 충돌과 생태 천이는 별도 과제다.

## 입력과 출력

영역 중심·반지름·후보 수와 환경 마스크를 받는다. 후보 ID와 난수 채널을 선택 전에 정한다. 선택 결과는 ID, 위치, 회전, 크기와 생성기 소속이다. 제외 사유를 수분, 경사, 충돌, 밀도로 분리해 조사한다.

## 기술 키워드

### 분포와 군집

전체 밀도와 국소 군집을 따로 조절한다. 개별 점의 최소 간격이 자연물 크기에 맞는지 검사한다.

`Procedural Content Generation (PCG)` · `Procedural Placement` · `Poisson Disk Sampling` · `Blue Noise Sampling` · `Variable Density Sampling` · `Clustered Distribution` · `Hierarchical Scattering` · `Ecological Distribution` · `Rule-based Placement` · `Mask-driven Placement` · `Density Field`

### 상관관계와 접지

큰 바위의 방향, 아래쪽 경사와 파편 거리로 분포를 제한한다. 표면 법선과 매립량을 별도 속성으로 둔다.

`Exclusion Mask` · `Attraction / Repulsion` · `Spatial Correlation` · `Parent–Child Distribution` · `Size-frequency Distribution` · `Rockfall Simulation` · `Gravity-based Placement` · `Terrain Conforming` · `Surface Normal Alignment` · `Object Burial` · `Collision-aware Placement`

### 재현과 수정

타일 처리 순서가 달라져도 같은 ID가 같은 결과를 갖는지 확인한다. 수동 보정은 별도 레이어로 보존한다.

`Deterministic Random Seed` · `Artist Override` · `GPU Scattering`

## 기반암 한 곳의 배치 규칙 예시

- 분리된 중형 암석 주변에 작은 파편과 자갈을 둔다.
- 그늘과 수분이 유지되는 면에는 이끼와 낮은 식생을 둔다.
- 바람이 차단되는 곳에는 모래와 흙이 쌓일 여지를 둔다.
- 지표수의 흐름이 바뀌는 곳에서는 침식과 물웅덩이를 검토한다.

## 수용 기준

1. 같은 시드에서 같은 결과를 얻고 하나의 군집 수를 바꿔도 다른 생성기 소속의 후보가 바뀌지 않아야 한다.
2. 중심점이 지형 범위를 벗어나거나 허공에 뜬 사례를 센다. 평지와 절벽 아래의 크기별 최근접 거리와 군집 밀도를 비교한다.

관련 피처 · [TA-03 산맥과 암석 형성](03-mountains.ko.md) · [TA-04 지형 분석과 환경 데이터](04-analysis.ko.md) · [TA-11 식생과 생태계](11-vegetation.ko.md) · [TA-20 GPU 중심 렌더링](20-gpu.ko.md)
