# TA-28 · 핵심 연구 과제 15개

[피처 목록](README.md) / Research Priorities

순위는 표현에 미치는 중요도다. 개발 순서는 [공유 데이터와 검증 의존성](29-architecture.ko.md)을 따른다. 이 표는 구현 완료 목록으로 사용하지 않는다.

| 순위 | 연구 과제 | 해결할 문제 | 판정할 자료 |
|---:|---|---|---|
| 1 | [Multi-scale Terrain Synthesis](01-terrain.ko.md) | 지형의 규모와 구조 | 거리별 단면과 능선 투영 |
| 2 | [Geological Erosion Simulation](03-mountains.ko.md) | 인공적인 산맥과 지형 | 절개 전후의 유로·퇴적 단면 |
| 3 | [Terrain Analysis & Environmental Masks](04-analysis.ko.md) | 자연물 사이의 인과관계 | 경사·사면향·곡률·집수·바람 노출 지도 |
| 4 | [Photogrammetry & De-lighting](05-acquisition.ko.md) | 실사 수준의 자연물과 재질 | 기준자와 반대 방향 조명 비교 |
| 5 | [Physically Based Atmosphere](12-atmosphere.ko.md) | 거대한 공간감과 원근감 | 거리별 투과율과 대비 |
| 6 | [Global Illumination](14-lighting.ko.md) | 자연스러운 명암과 빛의 연결 | 그늘과 직접광의 휘도 비율 |
| 7 | [Terrain-to-Mesh Blending](07-blending.ko.md) | 지형과 암석의 일체감 | 바위 주위 360° 접점 검사 |
| 8 | [Stochastic Texture Synthesis](08-anti-tiling.ko.md) | 광활한 환경의 반복성 | 주기별 자기상관과 색 분산 |
| 9 | [Hierarchical Procedural Scattering](10-scattering.ko.md) | 설득력 있는 자연물 분포 | 기반암에서 떨어진 거리별 파편 분포 |
| 10 | [Multi-scale Surface Displacement](09-surface.ko.md) | 가까이에서 느껴지는 입체감 | 실루엣과 접지 높이 오차 |
| 11 | [Volumetric Clouds & Cloud Shadows](13-clouds.ko.md) | 살아 움직이는 거대한 풍경 | 구름 이동과 지표 그림자의 일치 |
| 12 | [GPU-driven Terrain & Geometry LOD](19-large-world.ko.md) | 광대한 세계의 실시간 렌더링 | 삼각형·가시성·점유율과 화면 오차 |
| 13 | [Temporal Stability](22-temporal.ko.md) | 이동 중 시각적 완성도 | 횡이동과 급회전 시 잔상·깜빡임 |
| 14 | [Traversal-driven Composition](24-composition.ko.md) | 걷는 과정에서 발견하는 장면 | 가시 구간과 역방향 이동 영상 |
| 15 | [Path-traced Reference Validation](26-validation.ko.md) | 실시간 렌더에서 부족한 요소 발견 | 동일 조건의 기준 렌더와 차이 영상 |

## 개발 진행 상황

[사막·산맥 실측](landscape-guide.ko.md)에서 1·2·3·7·9번의 초기 결과를 연결했다. 11·12·13번은 구름 표본 분배, 지형 구간 제외와 시간적 안정성을 실기에서 비교했다. 구간 제외는 실험 옵션으로 유지한다.

3번 지형 분석부터 시작한다. 기존 표고·메시와 배수 계산을 재사용할 수 있고, 1·2·7·9번에 필요한 마스크를 아티스트가 검토할 수 있다. 지도에서 얻은 값은 관찰 범위와 표본 간격에 의존한다. [배치와 제작 도구](analysis-guide.ko.md)에서는 월드 좌표와 표본 간격을 고정한다. 국소 경사처럼 이웃 몇 곳만 필요한 값은 배치 시점에 직접 계산하고, 집수처럼 유역 전체가 필요한 값은 영역 단위로 미리 계산한다.

15번의 기준 렌더를 준비하기 전에도 합성 지형의 수학적 정답, 확정 메시와 기존 캡처를 이용해 퇴행을 검사한다. 기준 영상이 없는 경우에는 누락으로 기록한다.
