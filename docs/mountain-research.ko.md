# 실제 산맥을 닮은 사막 지형 생성

2026-12-15 조사 · Horizon / Astra · Technical Art · [Zotero용 BibTeX 25건](references/mountains.bib)

산맥이 수학적으로 보이면 먼저 재질을 끄고 능선과 계곡을 본다. 봉우리 사이의 낮은 고개가 일정하게 반복되는지, 지류가 큰 물길에 합쳐지는지, 평탄면까지 비슷한 깊이로 패이는지가 판단의 출발점이다.

이 사막에는 실측 표고로 굵은 산세를 정하고, 시드에 따라 능선과 계곡이 함께 이동하도록 변형한 뒤, 바뀐 지형에서 배수와 퇴적을 다시 계산하는 방식을 권한다. 암석 노출·자갈 피복·모래 공급·노출된 세립토를 따로 제어한다.

## 먼저 볼 여덟 편

- **산맥의 골격**　봉우리와 안부의 높이 차이, 분수계, 주계곡 출구를 기준 지형에서 읽는다. [Argudo 외 2019](https://hal.science/hal-02326472v1/file/2019-orometry.pdf#page=10) · [Génevaux 외 2013](https://cs.purdue.edu/homes/bbenes/papers/Genevaux13ToG.pdf#page=4)

- **여러 크기의 골**　큰 물길을 보전하고 해상도를 높이며 작은 골을 복원한다. 경사가 꺾이는 지점에서 퇴적을 분리한다. [Schott 외 2024](https://hal.science/hal-04565030v1/file/2024-MultiScaleHydro-Author.pdf#page=11) · [Jain 외 2024](https://www-sop.inria.fr/reves/Basilic/2024/JBC24/2024_Siggraph_Debris_Flow_Author_Version.pdf#page=8)

- **산기슭의 입자**　모래가 덮은 면적과 남은 자갈의 지름을 따로 바꾼다. 현재 수로와 오래된 면을 구별한다. [Stock 외 2008](https://web.gps.caltech.edu/~mpl/Ge126_Reading_List/Stock_et_al_alluvial_fans.pdf#page=8) · [Brooke 외 2018](https://insu.hal.science/insu-02919845/document#page=12)

- **검증**　같은 축척의 경사·거칠기, 합류·출구를 확인하고 같은 렌즈로 단색과 최종 재질을 비교한다. [Argudo 외 2025](https://hal.science/hal-05246144/document#page=21) · [Rajasekaran 외 2022](https://www.cs.purdue.edu/cgvlab/www/resources/papers/Rajasekaran-2022-TAP-Perceived_Terrain_Realism_Metric.pdf#page=19)

## 입력과 목적에 따른 선택

ACM TOG·SIGGRAPH, Computer Graphics Forum·Eurographics, IEEE TVCG, CVF, JGR와 USGS에서 산맥 합성, 배수·퇴적, 실측 검증에 직접 쓰일 자료를 골랐다. 사진 한 장의 복원, 타일 연속성, 침식의 물리적 일관성은 평가 대상이 달라 단일 SOTA 순위로 묶지 않았다.

| 작업 | 제어할 입력 | 얻는 결과 | 확인할 위험 | 원문 |
|---|---|---|---|---|
| 실측형 산맥의 변주 | 실제 DEM, 안부·분수계 | 같은 지형군의 다른 능선과 사면 | 강한 변형이 고개나 경사를 훼손 | [Argudo 외 2019](https://hal.science/hal-02326472v1/file/2019-orometry.pdf#page=10) · [Huftier 외 2026](https://hal.science/hal-05608822/document#page=9) |
| 완전히 새 산맥 | 융기 지도, 분지·출구 | 큰 골과 분수계를 처음부터 합성 | 대규모 유역 계산, 고정 지점 처리 | [Cordonnier 외 2016](https://cs.purdue.edu/homes/bbenes/papers/Cordonier16CGF.pdf#page=9) · [Tzathas 외 2024](https://www-sop.inria.fr/reves/Basilic/2024/TGSC24/Analytical_Terrains_EG.pdf#page=11) |
| 작은 골과 퇴적 | 거친 표고, 경사, 유량 | 침식·퇴적의 크기별 분리 | 경계 누락, 과도한 절개 | [Schott 외 2024](https://hal.science/hal-04565030v1/file/2024-MultiScaleHydro-Author.pdf#page=11) · [McDonald · Cordonnier 2026](https://erosiv.studio/assets/geotransport/2026_siggraph_geomorphological_transport.pdf#page=8) |
| 스케치에 맞는 산 | 능선·계곡 스케치, 예시 | 하나의 산지 스타일로 새 후보 생성 | 정확한 고도, 패치 사이 물길 | [Liu · Benes 2025](https://cs.purdue.edu/homes/bbenes/papers/Liu25CGF.pdf#page=11) · [Lochner 외 2023](https://diglib.eg.org/server/api/core/bitstreams/7c487a7c-ab6a-4b25-a3c7-4cb07addc89c/content#page=12) |
| 사진의 역설계 | 한 장의 지상 사진 | 한 시점에서 보이는 능선 복원 | 가려진 면과 카메라 추정 | [Jain 외 2026](https://www-sop.inria.fr/reves/Basilic/2026/JGC26/pixels2peaks.pdf#page=15) |
| 무한 월드 | 좌표, 시드, 학습된 분포 | 타일 순서와 무관한 연속 생성 | 첫 요청 비용, 별도의 수문 검증 | [Goslin 2026](https://arxiv.org/pdf/2512.08309#page=6) |
| 절벽의 빈 공간 | 사암 결합·응력, 3D 입자 | 아치와 돌출부가 있는 근접 지형 | 비용, 암종 제약, 메시 통합 | [Yang 외 2025](https://www-sop.inria.fr/reves/Basilic/2025/YJCCWB25/2025_SIGGRAPH_Arenite_Author_Version.pdf#page=8) |

첫 실험에서는 지형과 재질을 분리한다. 지형의 임의성을 늘리기 전에 변형량 0인 기준본과 다른 시드의 변형본을 같은 광원에서 대조한다. 새 지형군 전체를 만들어야 할 때 융기·배수 기반 합성으로 범위를 넓힌다. 학습 모델은 스케치나 사진처럼 구체적인 입력이 있을 때 별도 후보로 둔다.

## 현장에서 먼저 재는 것

데스밸리 블랙마운틴 서쪽에서 같은 동서 단면을 따라 512 m 정사각형 세 곳을 골랐다. 분지 바닥과 산지의 경사 중앙값은 각각 0.57°와 38.02°다. 산지에서 필요한 요철을 평지까지 같은 세기로 이어 붙이면 이 차이가 사라진다.

![USGS 3DEP의 같은 광원과 축척으로 본 분지 바닥, 완경사 퇴적면, 암릉과 골짜기](references/black-reference.png)

| 1 m 격자 | 기준 x (m) | 고저차 | 경사 중앙값 | 경사 90백분위 | 국소 요철 |
|---|---:|---:|---:|---:|---:|
| 분지 바닥 | -900 | 1.4 m | 0.57° | 1.43° | 0.26° |
| 완경사 퇴적면 | 1,120 | 49.4 m | 3.62° | 7.91° | 0.63° |
| 암릉과 골짜기 | 3,056 | 306.3 m | 38.02° | 58.71° | 4.87° |

북위 36.375°, 서경 116.855°를 중심으로 한 방위정거도법(AEQD)에서 동쪽이 +x, 남쪽이 +z다. 세 구역의 중심 격자는 모두 z = −2,496 m다. x와 z 각각 중심−256부터 중심+255까지 1 m 간격이다.

USGS 1 m DEM을 면적 평균으로 재투영했다. 중심 차분으로 경사를 구하고 5 × 5 표본에서 경사각의 모집단 표준편차를 냈다. 각 지표는 512²개 값으로 요약했다. 요철은 그 표준편차의 중앙값이다. 외곽에는 계산용 3 m를 더 읽었다. 선택한 세 구역의 관측값이다. 산맥 전체의 합격선이나 암종·입도 실측치로 볼 수 없다. 저해상도 결과와 비교하려면 먼저 원자료도 같은 격자로 낮춘다.

[USGS 3DEP](https://www.usgs.gov/3d-elevation-program/about-3dep-products-services) · [조사 메타데이터](https://www.fisheries.noaa.gov/inport/item/79867) · [원본 GeoTIFF · 365 MB](https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/1m/Projects/CA_FEMAR9Southeast_D24/TIFF/USGS_1M_11_x51y403_CA_FEMAR9Southeast_D24.tif) · [광역 Copernicus DEM](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM)

[측정 스크립트](../scripts/mountain-survey.mjs)로 재현할 수 있다. Node와 GDAL을 준비한 뒤 `node scripts/mountain-survey.mjs --measure-only`를 실행한다. 처음에 위 365 MB 타일을 받아 SHA-256을 검사한다. 내려받은 파일이 있으면 `RELIEF_CACHE`에 그 디렉터리를 지정한다. 결과는 `artifacts/relief/black-reference.json`과 `black-reference.png`에 쓴다.

[미국 국립공원청의 지질 기록](https://www.nps.gov/deva/learn/nature/geologicformations.htm)에는 블랙마운틴의 변성암부터 분지 퇴적물까지 다양한 단위가 나온다. 모든 암벽을 같은 사암으로 처리하거나 평탄면 전체를 모래로 분류하지 않는다.

[Blair 1999의 출판사 초록](https://doi.org/10.1046/j.1365-3091.1999.00261.x)은 데스밸리의 인접 선상지에서 상류 기반암과 퇴적 양상이 달랐다고 보고한다. 경사 하나로 네 재질을 고정하는 대신, 유역별로 굵은 입자와 고운 입자의 공급량을 조절할 근거다.

## 조사 범위와 읽는 법

원문을 직접 열어 그림·표·한계와 DOI 서지를 대조한 목적 표집이다. 2007~2026년 그래픽스·비전 20편에는 2026년 4편과 CVPR 워크숍 1편이 들어간다. 현장 논문 3편과 USGS 보고서 1편을 별도로 보았다. 출판사 초록만 본 Blair와 제작진 자료는 이 24건에서 제외했다.

쪽수는 연결한 PDF의 표지부터 센다. 출판사 판본과 다를 수 있다. InfiniteDiffusion은 학회 제목과 저자 공개본을 연결했다. 링크한 코드 12곳은 공개 프로젝트 페이지를 확인했다. 각 논문의 학습과 시뮬레이션을 이 엔진에서 재현했다는 뜻은 아니다.

## 산맥의 골격

어디에 봉우리를 세우고 물길을 통과시킬까?

### 01. 봉우리의 높이보다 안부와의 차이를 먼저 본다

**Orometry-based terrain analysis and synthesis**<br>
Argudo 외 (2019) · ACM TOG · SIGGRAPH Asia<br>
[PDF 10쪽](https://hal.science/hal-02326472v1/file/2019-orometry.pdf#page=10) · 그림 15~17 · [DOI 10.1145/3355089.3356535](https://doi.org/10.1145/3355089.3356535) · [공개 코드](https://github.com/oargudo/orometry-terrains)

Argudo 등은 봉우리와 안부를 잇는 분수계 트리에서 돌출도와 고립도 같은 특징을 추출했다. 같은 트리에서 돌출도 분포만 바꾼 그림 16이 특히 유용하다.

- **TA 적용**　능선을 따라 큰 봉우리와 어깨, 낮은 안부가 나타나는 순서를 표시한다. 시드를 바꿔도 기준 산맥의 돌출도 분포가 유지되는지 대조한다.
- **한계**　그림 23에서는 같은 트리도 다른 사면을 가질 수 있다. 계곡 단면과 경사 분포를 함께 확인한다.

### 02. 골짜기가 합쳐지는 순서로 지형을 설계한다

**Terrain generation using procedural models based on hydrology**<br>
Génevaux 외 (2013) · ACM TOG · SIGGRAPH<br>
[PDF 4쪽](https://cs.purdue.edu/homes/bbenes/papers/Genevaux13ToG.pdf#page=4) · 4.2절 · 그림 4~5 · [DOI 10.1145/2461912.2461996](https://doi.org/10.1145/2461912.2461996)

Génevaux 등은 배수망을 그래프로 성장시킨 뒤 강과 산지 패치를 조립해 높이장을 만든다. 하천 유형에 따른 경로 차이는 그림 13에서 볼 수 있다.

- **TA 적용**　마른 물길도 분기와 합류가 이어져야 한다. 산지 출구를 TA가 고정하고 하류의 선상지가 퍼지는 방향을 정한다.
- **한계**　물로 깎인 지형을 전제한다. 내륙 소금 분지를 관통하는 출구를 자동으로 만들면 데스밸리의 지형과 맞지 않는다.

### 03. 융기와 침식의 균형으로 큰 산줄기를 만든다

**Large Scale Terrain Generation from Tectonic Uplift and Fluvial Erosion**<br>
Cordonnier 외 (2016) · Computer Graphics Forum · Eurographics<br>
[PDF 9쪽](https://cs.purdue.edu/homes/bbenes/papers/Cordonier16CGF.pdf#page=9) · 그림 14 · [DOI 10.1111/cgf.12820](https://doi.org/10.1111/cgf.12820)

Cordonnier 등은 융기 지도와 하천 그래프를 연결하고 집수 면적과 경사를 이용해 하천 침식량을 계산했다. 그림 14에서 프랙털 지형을 침식 전후로 비교한다.

- **TA 적용**　새 산맥을 설계할 때 그릴 대상은 융기 축과 기반 고도다. 분수계 전체를 먼저 풀고 촬영 구역을 잘라낸다.
- **한계**　원하는 산봉우리의 최종 위치가 자동으로 보장되지는 않는다. 저자들도 육안 비교 중심의 검증을 한계로 적었다.

### 04. 실제 DEM에서 지형의 단면을 가져온다

**Terrain Synthesis from Digital Elevation Models**<br>
Zhou 외 (2007) · IEEE TVCG<br>
[PDF 6쪽](https://faculty.cc.gatech.edu/~turk/my_papers/terrain_synth_tvcg.pdf#page=6) · 그림 7 · 14쪽 그림 16 · [DOI 10.1109/TVCG.2007.1027](https://doi.org/10.1109/TVCG.2007.1027)

Zhou 등은 산등성이와 계곡의 특징선을 추출하고 직교 단면이 맞는 실제 지형 조각을 찾는다. 겹침 영역의 경계와 높이 차이는 그래프 컷과 포아송 편집으로 조정한다.

- **TA 적용**　같은 사막 안에서도 능선, 계류, 선상지를 분리한다. 사면 방향과 단면이 맞는 영역에서만 세부 요철을 얻는다.
- **한계**　패치 이음새가 매끈하더라도 물길이 이어진다는 보장은 없다. 합류점 전후의 배수 방향을 확인한다.

### 05. 등고선을 당겨 고개와 절벽의 위치를 고친다

**Terrain Synthesis and Authoring based on Iso-Contours**<br>
Huftier 외 (2026) · Computer Graphics Forum<br>
[PDF 9쪽](https://hal.science/hal-05608822/document#page=9) · 그림 17 · 12쪽 그림 25 · [DOI 10.1111/cgf.70389](https://doi.org/10.1111/cgf.70389) · [공개 코드](https://github.com/Arches-Team/Contours)

Huftier 등은 중첩된 등고선 구조를 편집하고 높이장으로 복원한다. 그림 17은 곡선을 따라 지형을 변형하는 방식을 보여 준다.

- **TA 적용**　길에서 꼭 보여야 하는 산봉우리와 고개를 잠그고 주위 등고선을 함께 이동시킨다. 화면 구성과 지형 생성의 제어점을 분리한다.
- **한계**　등고선 사이의 잔골과 퇴적은 추가 모델이 필요하다. 변형 뒤 경사와 뒤집힘을 다시 검사한다.

## 침식과 퇴적

왜 암벽 아래는 거칠고 분지 바닥은 평평할까?

### 06. 저해상도 지형의 물길을 유지하며 확대한다

**Terrain Amplification using Multi Scale Erosion**<br>
Schott 외 (2024) · ACM TOG · SIGGRAPH<br>
[PDF 11쪽](https://hal.science/hal-04565030v1/file/2024-MultiScaleHydro-Author.pdf#page=11) · 그림 22~23 · 12쪽 표 3 · [DOI 10.1145/3658200](https://doi.org/10.1145/3658200) · [공개 코드](https://github.com/H-Schott/MultiScaleErosion)

Schott 등은 해상도를 높이며 하천 침식, 사면 안정화, 퇴적을 적용한다. 그림 22는 256² 입력을 2048²로 확대해 학습·절차 노이즈·희소 합성 방식과 견준다.

- **TA 적용**　먼저 주능선과 출구를 잠근다. 단계마다 물길을 다시 구하고, 작은 골의 세기는 암석 저항과 경사에 따라 달리한다. 5.1절이 높이 복원의 핵심이다.
- **한계**　표 3은 배수에 필요한 절개량을 비교한다. 실제 폐쇄 분지까지 전부 절개하면 원형을 잃는다. 타일을 나누면 경계의 상류 기여량도 넘겨야 한다.

### 07. 급경사 낙석과 완경사 퇴적의 모양을 가른다

**Efficient Debris-flow Simulation for Steep Terrain Erosion**<br>
Jain 외 (2024) · ACM TOG · SIGGRAPH<br>
[PDF 8쪽](https://www-sop.inria.fr/reves/Basilic/2024/JBC24/2024_Siggraph_Debris_Flow_Author_Version.pdf#page=8) · 그림 6~10 · [DOI 10.1145/3658213](https://doi.org/10.1145/3658213) · [공개 코드](https://gitlab.inria.fr/landscapes/debrisflow)

Jain 등은 유수와 토석류에 의한 침식·퇴적의 차이를 비교했다. 그림 9에서는 산기슭의 부채꼴 퇴적을, 그림 10에서는 파편이 골짜기 밑을 채우는 효과를 분리했다.

- **TA 적용**　암벽의 하단에는 각진 바위와 굵은 자갈을 모은다. 경사가 꺾인 뒤에는 고운 입자의 이동 거리를 늘리고, 산지 출구에서 퇴적 폭을 넓힌다.
- **한계**　시간 간격이 크거나 땅이 갑자기 변하면 함몰지 계산이 늦게 수렴할 수 있다. 자갈 크기의 실측 분포를 제공하는 연구는 아니다.

### 08. 흐름의 관성을 살려 격자 방향의 골을 줄인다

**Stochastic geomorphological transport for terrain erosion simulation**<br>
McDonald · Cordonnier (2026) · ACM TOG · SIGGRAPH<br>
[PDF 8쪽](https://erosiv.studio/assets/geotransport/2026_siggraph_geomorphological_transport.pdf#page=8) · 그림 3~4 · 10쪽 그림 9 · [DOI 10.1145/3811336](https://doi.org/10.1145/3811336) · [공개 코드](https://github.com/erosiv/geotransport)

McDonald와 Cordonnier는 물과 퇴적물, 낙석의 이동을 확률적 입자로 근사한다. 그림 9는 관성 보존을 뺀 결과에서 격자 방향 흔적이 나타나는 현상을 비교한다.

- **TA 적용**　경사만 따라 한 칸씩 꺾이는 골이 보이면 방향 히스토그램을 점검한다. 입자의 이동 방향을 유지하는 방식을 별도 베이크 후보로 둔다.
- **한계**　운반 시간이 지형 변화보다 충분히 짧다는 가정이 있다. 개별 홍수나 산사태의 실시간 재현에는 그대로 적용하기 어렵다.

### 09. 지질 시간을 바꾸며 여러 산세를 빠르게 탐색한다

**Physically-based analytical erosion for fast terrain generation**<br>
Tzathas 외 (2024) · Computer Graphics Forum · Eurographics<br>
[PDF 11쪽](https://www-sop.inria.fr/reves/Basilic/2024/TGSC24/Analytical_Terrains_EG.pdf#page=11) · 그림 7~10 · 7.4절 · [DOI 10.1111/cgf.15033](https://doi.org/10.1111/cgf.15033) · [공개 코드](https://gitlab.inria.fr/landscapes/analytical-terrains)

Tzathas 등은 하천 경로를 따라 스트림 파워 법칙의 해를 구해 융기와 침식의 균형을 탐색한다. 그림 10은 한계 경사가 절벽 모양에 주는 영향을 보여 준다.

- **TA 적용**　새 산맥의 큰 형태를 탐색할 때 융기율과 침식 경과를 조절한다. 선택한 상태를 고정하고 표면 재질과 자갈을 후속 단계에서 계산한다.
- **한계**　시간 매개변수를 움직이면 골짜기가 이동할 수 있다. 연속 애니메이션과 임의의 퇴적 법칙에는 제약이 있다.

### 10. 해상도를 높일 때 물길 계산 비용을 분리한다

**FastFlow: GPU Acceleration of Flow and Depression Routing for Landscape Simulation**<br>
Jain 외 (2024) · Computer Graphics Forum · Pacific Graphics<br>
[PDF 5쪽](https://www-sop.inria.fr/reves/Basilic/2024/JKGFC24/FastFlowPG2024_Author_Version.pdf#page=5) · 그림 3 · 12쪽 그림 17 · [DOI 10.1111/cgf.15243](https://doi.org/10.1111/cgf.15243) · [공개 코드](https://gitlab.inria.fr/landscapes/fastflow)

Jain 등은 하천 트리에서 잎을 제거하고 단일 가지를 압축하는 병렬 알고리즘과 함몰지 연결법을 비교했다. 그림 17은 함몰지를 처리하는 두 방법의 비용을 보여 준다.

- **TA 적용**　전체 배수망 계산과 카메라 주변 메시 갱신을 독립시킨다. 생성 시간이 병목이 된 경우에만 GPU 단계로 옮기고 같은 입력으로 처리량을 재측정한다.
- **한계**　가속하는 대상은 유량 누적과 함몰지 처리다. 물길을 열어야 할지 보존해야 할지는 별도의 지형 규칙이 결정한다.

## 지형을 새로 만드는 모델

같은 지형군 안에서 결과를 다양하게 만들려면?

### 11. 한 장의 표고 자료로 특정 산지의 형태를 학습한다

**Single-Shot Example Terrain Sketching by Graph Neural Networks**<br>
Liu · Benes (2025) · Computer Graphics Forum<br>
[PDF 11쪽](https://cs.purdue.edu/homes/bbenes/papers/Liu25CGF.pdf#page=11) · 그림 14~17 · 6절 · [DOI 10.1111/cgf.15281](https://doi.org/10.1111/cgf.15281)

Liu와 Benes는 하나의 DEM에서 능선과 골짜기 스케치를 추출하고 그래프 신경망을 학습시킨다. 그림 17은 그랜드캐니언을 여러 축척에서 비교한다.

- **TA 적용**　서로 다른 산지의 예시를 한데 섞기 전에, 한 산지에서 배운 형태가 새로운 스케치에서도 유지되는지 먼저 평가한다.
- **한계**　원문의 구현은 큰 영역을 작은 패치로 나눠 생성한다. 연결해야 하는 상류가 패치 밖에 있는 경우 유역 검사가 별도로 필요하다.

### 12. 어느 순서로 접근해도 타일 경계를 이어 준다

**InfiniteDiffusion: Bridging Learned Fidelity and Procedural Utility for Open-World Terrain Generation**<br>
Goslin (2026) · SIGGRAPH Conference Papers<br>
[PDF 6쪽](https://arxiv.org/pdf/2512.08309#page=6) · 표 2 · 7쪽 표 3 · [DOI 10.1145/3799902.3811080](https://doi.org/10.1145/3799902.3811080) · [공개 코드](https://github.com/xandergos/terrain-diffusion)

Goslin의 InfiniteDiffusion은 중첩 창에서 추론 중간값을 섞고 대륙부터 세부 지형까지 단계적으로 생성한다. 표 2의 FID는 단순 타일 연결 74.44, T가 2인 방식 14.78이다.

- **TA 적용**　같은 시드의 좌표를 다른 탐색 순서로 요청해 경계 일치와 재현성을 확인한다. 첫 타일과 다음 타일의 시간을 분리한다.
- **한계**　FID는 이 논문 안의 분포 비교다. 산줄기마다 배수가 정확하다는 근거나 현재 기기의 실시간 성능으로 해석할 수 없다.

### 13. 사진의 실루엣과 보이지 않는 사면을 구분한다

**Pixels2Peaks: Converting Terrain Images to Heightmaps**<br>
Jain 외 (2026) · ACM TOG · SIGGRAPH<br>
[PDF 15쪽](https://www-sop.inria.fr/reves/Basilic/2026/JGC26/pixels2peaks.pdf#page=15) · 그림 21 · 7.5절 · [DOI 10.1145/3811288](https://doi.org/10.1145/3811288) · [공개 코드](https://gitlab.inria.fr/landscapes/pixels2peaks)

Jain 등은 카메라와 보이는 지형을 사진에서 추정한 뒤 확산 모델로 가려진 부분을 채운다. 유도 조건에 지형 형태, 배수와 입력 시점 일치를 포함한다.

- **TA 적용**　기준 사진의 수평선과 능선 각도를 맞추는 용도로 사용하고 뒤쪽은 추가 관측점 또는 실제 DEM으로 검증한다.
- **한계**　그림 21에 평탄한 지형과 경사 추정 오류의 실패 사례가 있다. 마른 호수 바닥은 사진 한 장으로 고도를 확정하지 않는다.

### 14. 같은 스케치에서 산세의 스타일만 바꿔 본다

**Interactive Authoring of Terrain using Diffusion Models**<br>
Lochner 외 (2023) · Computer Graphics Forum · Pacific Graphics<br>
[PDF 12쪽](https://diglib.eg.org/server/api/core/bitstreams/7c487a7c-ab6a-4b25-a3c7-4cb07addc89c/content#page=12) · 그림 17 · 6.4절 · [DOI 10.1111/cgf.14941](https://doi.org/10.1111/cgf.14941)

Lochner 등은 스케치와 지형 스타일을 조건으로 확산 모델을 사용한다. 그림 17은 한 스케치가 서로 다른 지형으로 생성되는 예를 보여 준다.

- **TA 적용**　주능선, 길과 분지 경계를 동일하게 둔 채 형태 후보를 만든다. 화면에서 봉우리 높이와 길의 통과 가능성을 먼저 대조한다.
- **한계**　저자들은 정확한 고도 제약에서 한계를 보고한다. 확정된 카메라와 길의 높이를 출력 그대로 신뢰하지 않는다.

### 15. 능선·하천 스케치를 고도장으로 바꾼 기반 연구

**Interactive example-based terrain authoring with conditional generative adversarial networks**<br>
Guérin 외 (2017) · ACM TOG · SIGGRAPH Asia<br>
[PDF 9쪽](https://perso.liris.cnrs.fr/egalin/Articles/2017-deep-terrains.pdf#page=9) · 그림 16 · 11쪽 7.4절 · [DOI 10.1145/3130800.3130804](https://doi.org/10.1145/3130800.3130804)

Guérin 등은 실제 지형에서 훈련용 입력과 출력을 만들고 조건부 GAN을 이용해 스케치 합성, 증폭과 침식 같은 저작 작업을 학습시켰다.

- **TA 적용**　산맥의 윤곽을 그리는 작업과 이미 정해진 산을 세밀하게 만드는 작업을 서로 다른 입출력 계약으로 설계한다.
- **한계**　과제마다 별도의 학습이 필요하다. 새로운 스케치 기호나 지형군을 추가할 때 재학습 비용을 고려한다.

## 표면과 검증

암석과 모래를 구분하고 결과를 판정하려면?

### 16. 어떤 수치가 지형의 차이를 설명하는지 고른다

**Terrain descriptors for landscape synthesis, analysis and simulation**<br>
Argudo 외 (2025) · Computer Graphics Forum · Eurographics STAR<br>
[PDF 21쪽](https://hal.science/hal-05246144/document#page=21) · 그림 47~49 · 23~24쪽 표 1~2 · [DOI 10.1111/cgf.70080](https://doi.org/10.1111/cgf.70080) · [공개 코드](https://github.com/oargudo/terrain-descriptors)

Argudo 등은 지형 분석에 쓰이는 높이, 경사, 곡률, 수문, 능선 등 다양한 지형 분석 지표를 정리한다. 그림 47은 능선 추출법에 따라 검출 결과가 달라지는 예다.

- **TA 적용**　같은 투영, 같은 격자 간격과 필터 반경에서 경사 분위수·상대 고도·분수계·배수망을 함께 본다. 사면과 평지는 따로 집계한다.
- **한계**　해상도나 계산 반경을 바꾸면 지표값이 달라진다. 여러 지표가 상관되어 있어 합산한 단일 점수는 근거가 약하다.

### 17. 수치와 화면의 사실감을 따로 검증한다

**PTRM: Perceived Terrain Realism Metric**<br>
Rajasekaran 외 (2022) · ACM Transactions on Applied Perception<br>
[PDF 19쪽](https://www.cs.purdue.edu/cgvlab/www/resources/papers/Rajasekaran-2022-TAP-Perceived_Terrain_Realism_Metric.pdf#page=19) · 그림 13 · 9쪽 실험 설계 · [DOI 10.1145/3514244](https://doi.org/10.1145/3514244)

Rajasekaran 등은 실제 지형과 합성 지형을 같은 촬영 조건에서 비교하고 지형 형태의 분포와 지각 평가의 관계를 분석했다. 9쪽의 쌍대비교 실험에는 70명이 참여했다.

- **TA 적용**　암회색 단일 재질로 실제와 합성 결과의 순서를 가린 뒤 비교한다. 다음에 같은 렌즈와 빛으로 네 재질을 켜고 형태가 여전히 읽히는지 본다.
- **한계**　국소 형태의 비율은 큰 골짜기의 배치를 설명하지 못한다. 이번 엔진 검증에는 논문과 같은 참가자 실험이나 PTRM 학습 결과가 없다.

### 18. 사암의 침식은 응력과 결합 상태를 함께 본다

**Arenite: A Physics-based Sandstone Simulator**<br>
Yang 외 (2025) · ACM TOG · SIGGRAPH<br>
[PDF 8쪽](https://www-sop.inria.fr/reves/Basilic/2025/YJCCWB25/2025_SIGGRAPH_Arenite_Author_Version.pdf#page=8) · 그림 7 · 4~7절 · [DOI 10.1145/3731201](https://doi.org/10.1145/3731201)

Yang 등은 사암 입자의 결합과 응력, 바람과 물에 의한 침식, 퇴적을 결합해 아치와 돌기둥 같은 3차원 형태를 합성한다.

- **TA 적용**　깎여 들어간 절벽과 돌출부는 근접용 별도 메시를 고려한다. 암석 재질마다 같은 절리 패턴을 반복하지 않는다.
- **한계**　특정 암종을 다룬다. 블랙마운틴 전체를 사암으로 가정할 수 없고 높이장 하나로 아치 아래의 빈 공간을 표현하기 어렵다.

### 19. 바위 뒤 모래 자국은 바람과 장애물에 따라 달라진다

**Windblown sand around obstacles - simulation and validation of deposition patterns**<br>
Rosset 외 (2024) · Proceedings of the ACM on Computer Graphics and Interactive Techniques<br>
[PDF 9쪽](https://www-sop.inria.fr/reves/Basilic/2024/RDBC24/WindblownSand.pdf#page=9) · 그림 8~9 · 11쪽 한계 · [DOI 10.1145/3651284](https://doi.org/10.1145/3651284) · [공개 코드](https://gitlab.inria.fr/nrosset/windblown_sand)

Rosset 등은 장애물 주변 모래 침식과 퇴적 패턴을 모사하고 직육면체 배치를 바꾼 실측 사례와 대조했다.

- **TA 적용**　돌의 풋프린트에 바람 방향과 폭을 적용한다. 풍하측의 쌓임과 풍상측의 노출을 동일한 마스크에서 검사한다.
- **한계**　국소 장애물 실험의 결과를 산맥 전체로 확대할 수 없다. 엔진의 바람 그늘은 시각 근사이며 해당 유동 해석을 구현한 것은 아니다.

### 20. 텍스트로 광역 지형 후보를 탐색한다

**MESA: Text-Driven Terrain Generation Using Latent Diffusion and Global Copernicus Data**<br>
Borne--Pons 외 (2025) · CVPR Workshops · MORSE<br>
[PDF 6쪽](https://openaccess.thecvf.com/content/CVPR2025W/MORSE/papers/Borne--Pons_MESA_Text-Driven_Terrain_Generation_Using_Latent_Diffusion_and_Global_Copernicus_CVPRW_2025_paper.pdf#page=6) · 표 2~4 · [DOI 10.1109/CVPRW67362.2025.00289](https://doi.org/10.1109/CVPRW67362.2025.00289) · [공개 코드](https://github.com/PaulBorneP/MESA)

Borne--Pons 등은 전 지구 Copernicus DEM과 관측 자료를 바탕으로 지형의 텍스트 조건을 학습했다. 표 2는 같은 설명에 시드만 달라지는 예다.

- **TA 적용**　작업 초기에 기후·지역·토지 형태별 후보를 만드는 데 활용한다. 선택한 후보는 고도와 배수 방향, 일광에 대한 반응을 따로 점검한다.
- **한계**　워크숍 연구다. 지명 조건을 주어 얻은 출력이 특정 촬영지의 측량 자료를 재현한다고 볼 수 없다.

## 실측과 지형학

데스밸리에서는 거리·경사·입도가 어떻게 어긋날까?

### 21. 모래가 늘어도 자갈 크기는 한동안 비슷하다

**Controls on alluvial fan long-profiles**<br>
Stock 외 (2008) · GSA Bulletin<br>
[PDF 8쪽](https://web.gps.caltech.edu/~mpl/Ge126_Reading_List/Stock_et_al_alluvial_fans.pdf#page=8) · 그림 6 · 1쪽 초록 · [DOI 10.1130/B26208.1](https://doi.org/10.1130/B26208.1)

Stock 등은 미국 서부 네 선상지의 활동 수로를 조사했다. 상류 쪽 길이의 60~80%에서는 자갈 지름 중앙값이 일관되게 작아지지 않았다. 하류에서 모래가 덮은 면적은 늘었다.

- **TA 적용**　모래의 피복률과 남은 자갈의 크기를 별도 값으로 제어한다. 자갈이 드문 모래밭에도 간혹 굵은 돌이 남도록 한다.
- **한계**　유수가 자갈을 옮기는 수로에 대한 관측이다. 토석류가 우세한 다른 선상지에 같은 피복률을 강제할 수 없다. 발행연도는 학술지 서지 기준이다.

### 22. 현대 수로와 오래된 퇴적면을 나눠 본다

**Quantifying Sediment Transport Dynamics on Alluvial Fans From Spatial and Temporal Changes in Grain Size, Death Valley, California**<br>
Brooke 외 (2018) · JGR · Earth Surface<br>
[PDF 12쪽](https://insu.hal.science/insu-02919845/document#page=12) · 그림 3 · 15~16쪽 그림 4~5 · [DOI 10.1029/2018JF004622](https://doi.org/10.1029/2018JF004622)

Brooke 등은 데스밸리 북부 세 유역의 표면 12곳을 조사했다. 후기 플라이스토세로 분류된 표면의 평균 입도가 현재 활동면이나 홀로세 표면보다 30~50% 컸다.

- **TA 적용**　그림 3의 사진으로 오래된 면과 새 물길을 나란히 본다. 지표별 입도 분포와 피복률을 기록하고 퇴적 이력에 따라 타일의 색과 바위 밀도를 바꾼다.
- **한계**　다른 장소에 동일 비율을 대입하지 않는다. 활동 수로와 오래된 퇴적면을 함께 평균하면 Stock 등의 수로 관측과 비교할 수 없다.

### 23. 거칠기를 측정할 때 관찰 크기를 고정한다

**Characterizing arid region alluvial fan surface roughness with airborne laser swath mapping digital topographic data**<br>
Frankel · Dolan (2007) · JGR · Earth Surface<br>
[PDF 6쪽](https://calm.geo.berkeley.edu/ncalm/pdf/Frankel_Dolan_2007_JGR.pdf#page=6) · 그림 5 · 8쪽 그림 7~8 · [DOI 10.1029/2006JF000644](https://doi.org/10.1029/2006JF000644)

Frankel과 Dolan은 데스밸리 북부 두 선상지에서 5 m × 5 m 창의 경사 표준편차를 계산했다. 퇴적면이 오래될수록 처음에는 매끈해지다가 이후에는 다시 거칠어졌다.

- **TA 적용**　해상도 1 m의 높이장에서 경사 편차 지도를 만들고 사진과 대조한다. 매끈한 오래된 면과 거칠게 패인 옛 수로를 모두 남겨 둔다.
- **한계**　지형의 높이 변화와 셰이더의 미세면 거칠기는 물리량이 다르다. 30 m 격자에서 5 m 창의 효과를 재현할 수도 없다.

### 24. 자갈 포장면과 마른 물길의 경계를 읽는다

**Alluvial fans in the Death Valley region, California and Nevada**<br>
Denny (1965) · USGS Professional Paper 466<br>
[PDF 22쪽](https://pubs.usgs.gov/pp/0466/report.pdf#page=22) · 그림 8 · 23~24쪽 그림 10~11 · [DOI 10.3133/pp466](https://doi.org/10.3133/pp466)

Denny의 현장 보고서는 바트산 선상지의 현 수로, 버려진 수로, 사막 포장면을 횡단면으로 기록했다. 높이가 미세하게 다른 곳에 풍화 정도가 다른 자갈이 놓인다.

- **TA 적용**　퇴적면 전체에 균열을 뿌리지 않는다. 자갈이 덮은 평탄면과 그 옆을 파고드는 물길을 나란히 배치하고, 노출된 미세퇴적층에만 건조 균열을 제한한다.
- **한계**　미국 지질조사국의 현장 조사 보고서다. 지질도와 단면은 저작 기준으로 쓸 수 있지만 현재 촬영 구역의 표층 조사와 같지 않다.

## 제작진이 공개한 자료

- [Frostbite · Johan Andersson, 2007](https://media.contentapi.ea.com/content/dam/eacom/frostbite/files/chapter5-andersson-terrain-rendering-in-frostbite.pdf#page=5)　경사·고도와 재질 그래프를 다루는 4~6쪽에서 조건 결합과 아티스트 입력을 본다. 현재 엔진의 사양을 설명하는 자료로 쓰지 않는다.

- [Guerrilla · Jaap van Muijden, GDC 2017](https://www.guerrilla-games.com/media/News/Files/GDC2017_VanMuijden_GPUBasedProceduralPlacementInHorizonZeroDawn.pdf#page=14)　Horizon Zero Dawn 발표의 14·23·24·32쪽을 본다. 배치 후보와 밀도 제어를 분리하고 같은 위치에서 재생성해도 배치가 유지되는지 확인한다.

- [Kojima Productions · 환경 아티스트 인터뷰](https://www.kojimaproductions.jp/en/Staff-interview-06)　실제 암석의 관찰과 스캔을 근접 자산 제작의 기준으로 삼는다. 인터뷰에 없는 산맥 생성법이나 내부 구현을 추정하지 않는다.

## 생성기 대조 실험

아래는 검증 계획이다. [블랙마운틴 실습과 대조 결과](mountains.ko.md)에 이 중 직접 검사한 내용과 남은 한계를 정리했다.

1. **형태 분리**　동일한 카메라·광원·수직 배율로 원자료, 기존 방식, 새 시드들을 단색으로 찍는다. 능선의 안부와 골이 실제로 이동하고 간격이 반복되지 않는지 본다.

2. **수문과 경계**　상류가 합쳐지는 지점부터 산지 출구까지 물길을 추적한다. 내륙 폐쇄 분지를 보존하고 경계·격자 방향의 인공적인 골과 절단면을 표시한다.

3. **표면과 물질수지**　암석·자갈·모래·마른땅 마스크의 합과 쏠림을 확인한다. 제거한 양과 퇴적·잔류·영역 밖 이동량을 대조한다. 바위가 떠 있거나 경계에서 갑자기 나타나는지도 본다.

4. **보류 표본**　조정에 쓰지 않은 구역과 시드에서 경사 분위수·국소 요철·봉우리 돌출도·지평선 각도를 다시 비교한다. 역광과 측광에서 단색과 재질을 따로 검사한다.

5. **작업 비용**　생성 시간과 렌더 시간을 구분해 기록한다. 원거리 타일 전환과 근거리 자갈 이동 중의 프레임 지연도 별도로 잰다.
