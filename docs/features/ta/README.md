# Everlight · 자연환경 TA 피처

[프로젝트](../../../README.md) · [키워드 찾아보기](keywords.ko.md) · [개발 구조](29-architecture.ko.md) · [지형 분석 실습](analysis-guide.ko.md) · [환경별 비교](27-comparison.ko.md) · [연구 우선순위](28-priorities.ko.md) · [사막·산맥 렌더 및 성능 검증](landscape-guide.ko.md)

Frostbite 작품의 사막과 데스 스트랜딩 시리즈의 산맥을 관찰 기준으로 삼는다. 사구에서 모래알까지, 산맥에서 돌과 이끼까지 같은 장소의 빛·물·바람이 어떻게 연결되는지 검증한다.

**29개 피처 문서** 중 TA-01~26은 기술 영역이다. 키워드 792개 항목은 같은 용어가 여러 영역에 쓰이는 경우도 그대로 보존했다. 완전히 같은 표기를 합치면 779종이다. TA-27~29는 비교표 21행, 연구 과제 15개와 전체 아키텍처를 담는다.

각 문서의 **현재 구현과 경계**는 저장소 코드 기준이다. **입력과 출력**, **기술 키워드**, **수용 기준**에는 앞으로 비교할 후보와 목표도 포함한다. 목록에 있는 모든 기법을 특정 작품이 사용했다거나 Everlight가 구현했다고 해석하지 않는다.

## 스위스와 노르웨이의 초지

[고산 지표 실습과 실측](alpine-guide.ko.md)에서 같은 자리의 광물 바탕, 낮은 피복, 실제 둔덕, 9겹 셸, 끝순 교차 추적과 개별 잎을 비교한다. 시작점은 [스위스 목초지](../../../examples/studio/worlds/07-jungfrau.json)와 [노르웨이 협곡](../../../examples/studio/worlds/08-romsdalen.json)이다. [비교 조건](../../../examples/studio/tests/alpine-cases.mjs)과 [거리별 픽셀 기록](../../measurements/ta/alpine/evidence.json)을 함께 보관한다.

## 피처 목록

| ID | 피처 | 영역 | 키워드 수 |
|---|---|---|---:|
| TA-01 | [대규모 지형 생성](01-terrain.ko.md) | Terrain Generation | 38 |
| TA-02 | [사막과 모래 지형](02-sand.ko.md) | Desert & Sand Simulation | 41 |
| TA-03 | [산맥과 암석 형성](03-mountains.ko.md) | Mountain & Rock Formation | 42 |
| TA-04 | [지형 분석과 환경 데이터](04-analysis.ko.md) | Terrain Analysis | 21 |
| TA-05 | [실사 데이터 획득](05-acquisition.ko.md) | Photogrammetry & Asset Acquisition | 23 |
| TA-06 | [물리 기반 재질](06-materials.ko.md) | Physically Based Materials | 40 |
| TA-07 | [지형 재질 혼합](07-blending.ko.md) | Terrain Material Blending | 23 |
| TA-08 | [텍스처 반복 제거](08-anti-tiling.ko.md) | Texture Synthesis & Anti-Tiling | 24 |
| TA-09 | [표면의 입체감](09-surface.ko.md) | Surface Geometry | 18 |
| TA-10 | [자연물 배치](10-scattering.ko.md) | Procedural Scattering | 25 |
| TA-11 | [식생과 생태계](11-vegetation.ko.md) | Vegetation & Ecosystem | 41 |
| TA-12 | [대기와 공간의 깊이](12-atmosphere.ko.md) | Atmospheric Scattering | 28 |
| TA-13 | [하늘과 입체 구름](13-clouds.ko.md) | Sky & Volumetric Clouds | 27 |
| TA-14 | [자연광과 간접광](14-lighting.ko.md) | Global Illumination | 26 |
| TA-15 | [그림자와 접지감](15-shadows.ko.md) | Shadows & Occlusion | 25 |
| TA-16 | [강, 계곡, 물](16-water.ko.md) | Water & Hydrology | 34 |
| TA-17 | [설산과 빙하](17-snow.ko.md) | Snow & Ice | 20 |
| TA-18 | [날씨와 환경 효과](18-weather.ko.md) | Weather & Environmental VFX | 31 |
| TA-19 | [초대형 월드 렌더링](19-large-world.ko.md) | Large World Rendering | 33 |
| TA-20 | [GPU 중심 렌더링](20-gpu.ko.md) | GPU-Driven Rendering | 26 |
| TA-21 | [스트리밍과 리소스 관리](21-streaming.ko.md) | Streaming & Memory | 25 |
| TA-22 | [움직이는 화면의 안정성](22-temporal.ko.md) | Temporal Stability | 24 |
| TA-23 | [시네마틱 카메라와 색채](23-camera.ko.md) | Cinematic Camera & Color Science | 36 |
| TA-24 | [환경 구도와 공간 연출](24-composition.ko.md) | Environmental Composition | 29 |
| TA-25 | [환경 제작 파이프라인](25-pipeline.ko.md) | Technical Art Pipeline | 37 |
| TA-26 | [렌더링 검증](26-validation.ko.md) | Rendering Validation | 55 |
| TA-27 | [두 환경의 기술 비교](27-comparison.ko.md) | Reference Matrix | — |
| TA-28 | [핵심 연구 과제 15개](28-priorities.ko.md) | Research Priorities | — |
| TA-29 | [TA 아키텍처와 개발 순서](29-architecture.ko.md) | TA Architecture | — |

## 어디에서 시작할까

- 아티스트는 [사구](02-sand.ko.md)와 [산맥](03-mountains.ko.md)의 관찰 규모를 정한다. [실습](analysis-guide.ko.md)에서 두 월드의 바람과 유로를 읽고, 사구의 풀 밀도를 조정하고, 16비트 마스크를 내보낸다.
- 엔진 개발자는 [아키텍처](29-architecture.ko.md)에서 데이터 소유권과 갱신 조건을 확인한다. 코어, 생성 워커, 렌더러와 편집기의 경계를 유지한다.
- 검증자는 [측정 항목](26-validation.ko.md)과 [기존 실험](../../records/terrain-verification.ko.md)을 참고한다. 정지 화면, 이동 화면과 측정값을 구분한다. [두 월드 비교](landscape-guide.ko.md)에서 원본 PNG와 개별 프레임 시간을 다시 검증할 수 있다.

기술 용어를 수정할 때는 해당 피처와 [찾아보기](keywords.ko.md)를 함께 갱신한다. `node --test tests/ta-docs.test.mjs`는 두 곳의 용어 표기와 연결된 피처를 대조하고 비교표, 우선순위와 저장소 안의 링크를 검사한다.
