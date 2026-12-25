# TA-03 · 산맥과 암석 형성

[피처 목록](README.md) / Mountain & Rock Formation

산맥의 큰 흐름이 절벽의 지층과 산기슭의 파편까지 이어지게 한다. 멀리서 본 봉우리에 접근하면 처음 보았던 비대칭과 골이 남아야 한다.

## 현재 구현과 경계

[Landmannalaugar](../../../examples/studio/worlds/05-landmannalaugar.json)는 표고와 [지층 셰이딩](../../../src/three/tundra.ts)을 결합한다. [바위 메시](../../../src/three/rocks.ts)는 별도로 생성한다. `gullyDepth`는 해상도가 충분한 비탈에만 국소 침식골을 더한다. `talusBias`는 집수와 오목도, 삼각형 경사에 따라 너덜을 남긴다. [대조 화면](landscape-guide.ko.md)에서 골짜기의 눈과 바위 배치를 확인한다. 높이장만으로는 돌출부 아래나 동굴을 표현할 수 없다.

## 입력과 출력

입력은 봉우리·고개·유역, 암종, 층의 주향과 기울기, 파쇄 방향이다. 출력은 주능선 높이장, 돌출부 메시, 노출 암반과 너덜 퇴적 후보 영역이다. 큰 절벽과 작은 파편은 지질 방향을 공유한다.

## 기술 키워드

### 산맥 구조

주봉과 지맥, 산줄기 사이의 고개를 배치한다. 빙식곡과 하천 골짜기는 단면 형태로 구별한다.

`Mountain Range Morphology` · `Mountain Ridge Network` · `Ridgeline Extraction` · `Ridge Hierarchy` · `Mountain Massif` · `Valley Carving` · `U-shaped Valley` · `V-shaped Valley` · `Glacial Cirque` · `Mountain Saddle` · `Mountain Spur` · `Alluvial Fan` · `Scree Slope` · `Talus Cone` · `Cliff Formation` · `Escarpment`

### 암석의 지질학적 구조

절리·단층·주상절리, 용암과 퇴적층의 파손 양상을 구분한다. 암종마다 노출면과 파편 크기의 범위를 둔다.

`Rock Stratification` · `Geological Layering` · `Rock Fracturing` · `Joint System` · `Fault System` · `Columnar Basalt` · `Volcanic Rock Formation` · `Lava Field` · `Rock Weathering` · `Exfoliation` · `Sedimentary Layering` · `Rock Porosity` · `Rock Fragmentation`

### 암석 지오메트리 생성

돌출부의 실루엣을 메시로 보존한다. 단순화 전후에는 경계, 틈과 지면 접촉을 비교한다.

`Procedural Rock Generation` · `Voronoi Fracturing` · `Signed Distance Field (SDF)` · `Voxel-based Modeling` · `Volume-to-Mesh` · `Boolean Rock Modeling` · `Vector Displacement` · `Adaptive Subdivision` · `Mesh Decimation` · `Photogrammetric Rock Assets` · `Modular Cliff Assembly` · `Rock Kitbashing` · `Silhouette Preservation`

## 관찰 규모

| 수평 규모 | 확인할 구조 |
|---|---|
| 10~100km | 산맥의 전체 흐름 |
| 1~10km | 주봉, 능선, 거대한 계곡 |
| 100m~1km | 절벽, 침식 구조, 지층 |
| 10~100m | 암벽과 암석 군집 |
| 1~10m | 개별 바위와 노출된 기반암 |
| 1cm~1m | 자갈, 파편, 균열 |
| 1cm 이하 | 광물 입자와 표면 거칠기 |

제작 시 관찰 범위를 나누는 기준이다. 현재 월드의 이동 범위와는 별개다.

## 수용 기준

1. [능선 맞추기](../../guides/world/ridge.ko.md)로 봉우리와 고개의 좌우 순서, 투영 높이 오차를 확인한다.
2. 같은 암벽을 정면·측면·역광에서 살펴보고 절벽 밑의 파편 방향과 크기 분포를 확인한다.

관련 피처 · [TA-01 대규모 지형 생성](01-terrain.ko.md) · [TA-05 실사 데이터 획득](05-acquisition.ko.md) · [TA-09 표면의 입체감](09-surface.ko.md) · [TA-10 자연물 배치](10-scattering.ko.md)
