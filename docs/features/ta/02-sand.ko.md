# TA-02 · 사막과 모래 지형

[피처 목록](README.md) / Desert & Sand Simulation

낮은 사구의 비대칭 윤곽, 바위 뒤의 퇴적, 발밑 물결과 모래알의 반사가 서로 맞아야 한다.

## 현재 구현과 경계

[나미브 모래바다](../../../examples/studio/worlds/06-namib.json)는 내륙 사막이다. [사구 단면](../../../packages/engine/src/aeolian.ts)의 완만한 풍상면과 짧은 미끄럼면, [표면 셰이더](../../../src/three/desert.ts)의 두 계열 모래 물결이 `dunes.heading`을 공유한다. 마른 하상에서는 보조 사구가 낮아지고 점토 균열이 드러난다. 바람 반대편 31.25~500 m의 지형 차폐가 비산광과 풀의 밀도 감소를 완화한다.

[Stokksnes](../../../examples/studio/worlds/04-stokksnes.json)는 검은 해안 사구다. [툰드라 표면](../../../src/three/tundra.ts)에서 수면에 가까운 모래의 건조도와 잔물결을 다룬다. 두 환경 모두 모래의 질량 이동과 바위 개별 후류를 풀지는 않는다. [실제 화면과 측정](landscape-guide.ko.md)에서 차이를 확인한다.

[Studio 실습](analysis-guide.ko.md)에서 같은 방위로 풍상면과 풍하면을 구분하고 바람을 받는 쪽의 풀 밀도를 낮출 수 있다. 지도에서 방향만 바꾸면 월드의 사구와 식생은 유지된다.

## 입력과 출력

장기 우세풍과 단기 돌풍을 분리한다. 사구 방위·파장·높이, 모래 공급량, 장애물과 수분에서 사구 높이와 퇴적 마스크를 구한다. 장기장은 형상과 물결에, 단기장은 비산 효과에 쓴다. 방위는 북쪽 −Z에서 동쪽 +X로 증가하며 바람이 향하는 방향이다.

## 기술 키워드

### 사구의 형태

초승달형·횡사구·종사구·별 모양 사구의 바람 조건을 구분한다. 완만한 풍상면, 능선과 급한 풍하면을 횡단면에서 확인한다.

`Aeolian Geomorphology` · `Sand Dune Formation` · `Barchan Dunes` · `Transverse Dunes` · `Longitudinal Dunes` · `Star Dunes` · `Dune Crest Generation` · `Slip Face` · `Windward / Leeward Slope` · `Angle of Repose` · `Sand Accumulation` · `Sand Redistribution` · `Wind Shadow` · `Wind Vector Field` · `Sand Saltation` · `Granular Material Simulation`

### 모래 표면의 구조

풍향에 따른 잔물결, 서로 겹치는 파장, 입도와 다짐, 장애물 주변의 매립 깊이를 나눠 조절한다.

`Wind-driven Sand Ripples` · `Directional Ripple Mapping` · `Multi-scale Sand Ripples` · `Ripple Interference` · `Grain Size Distribution` · `Sand Grain Clustering` · `Sand Crust` · `Sand Compaction` · `Sand Drift` · `Rock Burial` · `Sand Accumulation Around Obstacles`

### 모래 셰이딩

입자보다 큰 픽셀에서는 반짝임을 필터링한다. 젖은 모래의 밝기와 반사 변화를 태양 고도별로 확인한다.

`Granular Material Rendering` · `Stochastic Glints` · `Microfacet Glints` · `Sand Sparkle` · `Grain-scale Normal Mapping` · `Rough Diffuse Reflection` · `Oren–Nayar BRDF` · `Multiple Scattering` · `Retroreflection` · `Subsurface Scattering Approximation` · `Micro-occlusion` · `Specular Anti-Aliasing` · `Normal Distribution Filtering` · `Distance-dependent Roughness`

## 관찰 순서

사구 → 모래 물결 → 모래 퇴적 → 비산 먼지 → 모래바람 순으로 같은 바람 축을 확인한다. [미국 국립공원관리청의 사구 단면 설명](https://home.nps.gov/slbe/learn/nature/sand-dune-geology.htm)과 [DICE의 타투인 표면 자료](https://media.gdcvault.com/gdc2016/Presentations/Brown_Kenneth_Hamilton_Andrew_PhotogrammetryStarWars.pdf#page=144)를 비교한다.

## 수용 기준

1. `dawn`에서 바람 축을 90° 바꾸면 사구의 장축과 잔물결이 같은 기준으로 회전해야 한다. 색만 바꾸면 정점은 그대로여야 한다.
2. `tide`에서 해안 전이와 수중 무늬를 비교하고 낮은 카메라를 횡이동해 반짝임, 모아레와 패턴 미끄러짐을 검사한다.
3. 바람을 뒤집어 퇴적 후보가 장애물 반대편으로 바뀌는지 확인한다. 실제 지형 재분배와 진단용 방향 마스크는 구분한다.

관련 피처 · [TA-04 지형 분석과 환경 데이터](04-analysis.ko.md) · [TA-06 물리 기반 재질](06-materials.ko.md) · [TA-18 날씨와 환경 효과](18-weather.ko.md) · [TA-22 움직이는 화면의 안정성](22-temporal.ko.md)
