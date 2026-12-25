# TA-04 · 지형 분석과 환경 데이터

[피처 목록](README.md) / Terrain Analysis

같은 좌표와 같은 표본 간격에서 지형을 읽은 도구와 생성기가 동일한 환경값을 얻도록 한다. 먼저 아티스트가 경사와 배수 경로를 지도에서 확인할 수 있어야 한다.

## 현재 구현과 경계

[배수망](../../../packages/engine/src/drainage.ts)은 D8 최급강하를 사용하고 [잔설 차폐](../../../packages/engine/src/shelter.ts)는 마주 보는 지점 쌍의 높이를 사용한다. [분석 코어](../../../packages/engine/src/analysis.ts)는 확정된 지형을 다시 표본화해 아래의 일부 채널을 계산한다. 눈의 차폐값은 풍향별 노출도와 별도다.

[지도](../../../examples/studio/app/ReliefMap.tsx)와 [16비트 마스크](../../../examples/studio/scripts/bake-masks.mjs)는 같은 격자 계산을 사용한다. [사구의 풀 배치](../../../packages/engine/src/meadow.ts)는 후보 위치에서 같은 풍상 노출 공식을 사용한다. 배치 표본의 간격은 0.7 m로 고정해 지도 확대나 화면 해상도가 뿌리 위치에 영향을 주지 않게 한다.

`terrainProbe`의 `shelter`, `runoff`, `windShadow`는 32 km 원본 표고에서 계산해 메시 정점에 저장한다. 지도 레이어의 국소 노출도와 집수 셀 수는 현재 범위에서 확정 지면을 재표본화한 값이다. [두 분석의 차이](landscape-guide.ko.md)를 확인하고 같은 삼각형의 재질과 배치를 검토한다.

## 입력과 출력

미터 단위 정사각 격자, 표본 간격과 진행 방위를 입력한다. 배열은 북서쪽에서 동쪽으로 읽고 다음 행은 남쪽이다. 픽셀의 중심 좌표와 분석 범위를 함께 보관한다. [사용법과 계산 정의](analysis-guide.ko.md)를 따른다.

## 기술 키워드

### 형태

표고, 경사각, 최대 하강 방향, 주변 대비 볼록·오목함을 구한다. 미분의 공간 간격을 결과와 함께 전달한다.

`Elevation Map` · `Slope Map` · `Aspect Map` · `Curvature Map` · `Convexity / Concavity`

### 물과 침식

하류 셀과 집수량으로 유로를 찾는다. 습윤도·침식량·퇴적량을 구하려면 각각 별도의 가정과 단위가 필요하다.

`Flow Direction Map` · `Flow Accumulation Map` · `Wetness Map` · `Topographic Wetness Index` · `Sediment Map` · `Erosion Map` · `Deposition Map`

### 바람과 빛

국소 사면의 바람 노출, 원거리 능선의 차폐, 시간 누적 일사와 하늘 가시성을 분리한다.

`Wind Exposure Map` · `Wind Shelter Map` · `Solar Irradiance Map` · `Sky Visibility Map` · `Ambient Occlusion Map`

### 재질과 서식지

해안·절벽과의 거리, 토심, 생태 구역과 암종을 자연물 배치와 재질 혼합에서 공통으로 참조한다.

`Distance Field` · `Soil Depth Map` · `Biome Map` · `Geological Material Map`

## 후속 활용 예시

- 절벽 아래에는 암석 파편을, 급사면에는 드러난 기반암을 배치한다.
- 바위 뒤쪽의 모래 퇴적은 국소 경사에 상류 장애물 차폐를 더해 판정한다.
- 물이 모이는 곳에서는 토심과 배수까지 확인해 식생 종류와 밀도를 바꾼다. 수분이 남는 암면에는 이끼를 배치한다.
- 국소 경사에 멀리 있는 능선의 차폐를 더해 바람에 노출된 능선과 계곡 안쪽의 식생을 구분한다.

## 수용 기준

1. 평지의 경사는 0이고 하강 방향과 하류가 없어야 한다. 기울기를 아는 평면에서 방위와 각도를 검증한다.
2. 오목한 분지와 볼록한 봉우리의 부호가 반대여야 한다. 모든 종착 셀의 집수량 합계는 전체 셀 수와 일치해야 한다.
3. 실제 해안과 산악 월드에서 분석 레이어를 바꾸고 카메라·월드 편집 상태가 보존되는지 확인한다.

관련 피처 · [TA-01 대규모 지형 생성](01-terrain.ko.md) · [TA-02 사막과 모래 지형](02-sand.ko.md) · [TA-07 지형 재질 혼합](07-blending.ko.md) · [TA-10 자연물 배치](10-scattering.ko.md) · [TA-11 식생과 생태계](11-vegetation.ko.md) · [TA-16 강, 계곡, 물](16-water.ko.md) · [TA-17 설산과 빙하](17-snow.ko.md) · [TA-29 TA 아키텍처와 개발 순서](29-architecture.ko.md)
