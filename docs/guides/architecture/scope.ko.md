# Everlight Engine의 개발 범위

## 지형으로 확장한 v0.2.0

첫 릴리스의 재사용성 검증 후 자연 지형을 우선했습니다. [참고 사진 156장](../../references/README.md)에서 고른 관찰 항목을 바탕으로 같은 런타임에 아이슬란드의 세 지형을 추가했습니다. 중앙 지형과 [80 km 원경](../studies/rendering/surround.ko.md)을 연결하고, [비행 경로](../world/crossing.ko.md)에 맞춰 정밀한 부분을 다시 배치했습니다. [지형 제작과 수학](../world/terrain.ko.md), [실행 및 측정 기록](../../records/terrain-verification.ko.md)을 참고하세요.

## 출발점

Everlight Engine은 크로스 플랫폼 데스크톱에서 자연환경과 초대형 구조물을 탐색하고 촬영하기 위한 재사용 가능한 엔진입니다. 첫 수용 기준은 단일 런타임에서 서로 다른 두 월드를 데이터 교체만으로 실행하는 것입니다.

[Astra Engine 개발 시작 프롬프트](../../../examples/studio/docs/Astra-Engine-Kickoff.ko.md)를 최초 기술 명세로 사용합니다. 개발자가 비공개 저장소를 `ev3rlit/horizon`으로 생성한 뒤 루트에 원문을 추가했습니다. 제품명은 Everlight Engine입니다. 최초 태그 `v0.1.0`은 원문 업로드 전의 프로토타입입니다. 원문이 추가된 커밋은 `9a5baba`이며 v0.1.1 검증에는 명세의 A~D 기준을 적용했습니다.

첫 번째 실기 검증 장비는 macOS Apple Silicon입니다. 내부 1920×800에서 30fps, 프레임 예산 33.3ms가 1차 목표입니다. 후속 목표는 60fps와 2592×1080 고품질 미리보기입니다. Linux 소프트웨어 렌더링에서는 기능, 데이터와 실행 경로를 검사할 수 있습니다.

## 첫 수용 기준

| 확인하려는 것 | 증거 |
|---|---|
| 한 런타임에서 자연·건축 월드를 교체한다 | [예제 월드](../../../examples/studio/worlds)와 [단일 Player의 전환 검사](../../../examples/studio/tests/player.mjs) |
| 엔진 코어를 재사용할 수 있다 | 독립 ESM 빌드, 타입 선언, [GPU 없는 예제](../../../examples/headless.mjs) |
| 새 파일이나 셰이더 변경 때 창을 유지한다 | [Vite HMR 테스트](../../../examples/studio/tests/hmr.mjs)에서 잘못된 입력을 복구하고 9초 시점, 자유 카메라, 캔버스 동일성을 확인 |
| 아티스트가 탐색하고 촬영한다 | 자유 비행, 북마크, 키 저장, 시간 탐색, 환경 조정, PNG와 JSON 내보내기 |
| 최적화 비용을 측정한다 | [지형 검증 기록](../../records/terrain-verification.ko.md)과 [원시 프레임 표본](../../measurements/v0.2.0) |
| 참고 사진을 제작에 사용한다 | [사진 156장과 권리 정보](../../references/README.md), [색 적용과 조명 비교](../world/photo-worlds.ko.md), [같은 시점의 화면 검사](../studies/rendering/capture.ko.md) |
| 실제 데스크톱에서 작동한다 | Linux 독립 실행 폴더와 ASAR에서 소프트웨어 WebGL 2 실행. Windows와 macOS 검증은 남아 있음 |

## 레퍼런스 해석

[Astra — The Second Horizon](https://github.com/ev3rlit/astra-second-horizon/tree/6f1ca0cd5e5691dd7630c1733b4490ba9bc77e2c)의 대표 프레임, README와 지형·교량·하늘·입자 구현 일부를 읽기 전용으로 검토했습니다. 기존 프로젝트는 Embree와 OpenMP를 활용하는 오프라인 CPU 렌더러입니다.

- [지형](https://github.com/ev3rlit/astra-second-horizon/blob/6f1ca0cd5e5691dd7630c1733b4490ba9bc77e2c/src/film/terrain.h)의 능선과 표본 간격 개념에서 출발해 시드 기반 격자와 셰이더 디테일을 조합했습니다.
- [교량](https://github.com/ev3rlit/astra-second-horizon/blob/6f1ca0cd5e5691dd7630c1733b4490ba9bc77e2c/src/common/road.h)의 반복되는 교각과 가느다란 조명을 관찰하고 JSON 경로와 재질별 인스턴스 생성기로 구현했습니다.
- [하늘](https://github.com/ev3rlit/astra-second-horizon/blob/6f1ca0cd5e5691dd7630c1733b4490ba9bc77e2c/src/film/sky.h)의 역광과 원경 분리를 실시간 화면에서 구현하기 위해 방향광 그림자, 높이 안개, 절차적 하늘을 조합했습니다.

[외부 월드 왕복 검사](../../../examples/studio/tests/roundtrip.mjs)는 패키징 후 생성한 새 파일로 탐색, 태양과 구조물 편집, 저장, 재개방, Player 재생과 기준 PNG의 RGB 비교를 수행합니다.

기존 저장소의 소스나 에셋을 빌드 의존성에 넣지 않았습니다. 이 저장소의 스틸은 엔진과 월드 데이터에서 생성합니다.

지형 연구에서는 [Death Stranding Director’s Cut 소개 이미지](https://store.steampowered.com/app/1850570/DEATH_STRANDING_DIRECTORS_CUT/)에서 바위, 풀, 안개와 먼 능선의 크기와 대비를 관찰했습니다. 촬영 자료는 별도로 사용 조건을 확인한 현장 사진, Copernicus 지표 표고와 Poly Haven 재질을 사용합니다. [세 지형](../world/terrain.ko.md)은 각각 자체 카메라와 환경, 강과 초지 생성 규칙을 가집니다.

## 다음 검증 과제

1. 실제 GPU에서 해상도, 드라이버, 전원 모드와 백엔드를 고정하고 CPU 제출과 GPU 패스 시간을 구분해 기록합니다. 60fps라면 프레임당 16.67ms, 30fps라면 33.33ms가 필요합니다. 1차 목표는 Apple Silicon에서 33.3ms입니다.
2. [21 km 촬영 경로](../world/crossing.ko.md)와 [정적 지형 배치](../studies/rendering/fit-terrain.ko.md)를 기준으로, 자유 비행 중 카메라를 따라가는 타일과 화면 오차 기반 LOD를 비교합니다. [8,192m 간격의 원점 이동](../studies/rendering/precision.ko.md)을 유지하고 지표 높이, 능선의 화면 오차와 바위의 흔들림을 따로 기록합니다.
3. [구름 속 가로줄을 줄인 방식](../studies/rendering/altitude.ko.md)의 긴 구간 안정성과 원점 중심의 광역 그림자 맵 외곽, 원경을 켤 때 반사 패스의 추가 기하 비용을 분리해서 살펴봅니다.
4. Windows와 macOS에서 동일한 월드 로드, 키 기록, GPU 초기화, PNG 저장과 서명·패키징을 검증합니다.
