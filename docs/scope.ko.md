# v0.1의 개발 범위

## 출발점

Astra Engine은 크로스 플랫폼 데스크톱에서 자연환경과 초대형 구조물을 탐색하고 촬영하기 위한 재사용 가능한 엔진입니다. 첫 수용 기준은 단일 런타임에서 서로 다른 두 월드를 데이터 교체만으로 실행하는 것입니다.

이 버전은 대화에서 직접 확인한 개발 요구사항을 바탕으로 구현했습니다. 지정된 `Astra-Engine-Kickoff.ko.md` 원문은 작업 환경에서 확인되지 않았습니다. 원문을 입수하면 이 문서보다 우선해서 설계·검증 기준·로드맵을 대조해야 합니다. 아래의 후속 검토 사항은 구현 과정에서 발견한 기술 과제입니다.

## 첫 수용 기준

| 확인하려는 것 | 증거 |
|---|---|
| 한 런타임에서 두 세계를 교체한다 | [두 JSON](../worlds)과 [동일 캔버스 전환 테스트](../tests/smoke.mjs) |
| 엔진 코어를 재사용할 수 있다 | 독립 ESM 빌드, 타입 선언, [GPU 없는 예제](../examples/headless.mjs) |
| 새 파일이나 셰이더 변경 때 창을 유지한다 | [Vite HMR 테스트](../tests/hmr.mjs)에서 잘못된 입력을 복구하고 9초 시점, 자유 카메라, 캔버스 동일성을 확인 |
| 아티스트가 탐색하고 촬영한다 | 자유 비행, 키 저장, 시간 탐색, 환경 조정, PNG와 JSON 내보내기 |
| 최적화 비용을 측정한다 | [검증 기록](verification.ko.md)과 [원시 프레임 샘플](measurements) |
| 실제 데스크톱에서 작동한다 | Linux Electron과 ASAR에서 SwiftShader 기반 WebGL 2 실행. Windows와 macOS 검증은 남아 있음 |

## 레퍼런스 해석

[Astra — The Second Horizon](https://github.com/ev3rlit/astra-second-horizon/tree/6f1ca0cd5e5691dd7630c1733b4490ba9bc77e2c)의 대표 프레임, README와 지형·교량·하늘·입자 구현 일부를 읽기 전용으로 검토했습니다. 기존 프로젝트는 Embree와 OpenMP를 활용하는 오프라인 CPU 렌더러입니다.

- [지형](https://github.com/ev3rlit/astra-second-horizon/blob/6f1ca0cd5e5691dd7630c1733b4490ba9bc77e2c/src/film/terrain.h)의 능선과 표본 간격 개념에서 출발해 시드 기반 격자와 셰이더 디테일을 조합했습니다.
- [교량](https://github.com/ev3rlit/astra-second-horizon/blob/6f1ca0cd5e5691dd7630c1733b4490ba9bc77e2c/src/common/road.h)의 반복되는 교각과 가느다란 조명을 관찰하고 JSON 경로와 재질별 인스턴스 생성기로 구현했습니다.
- [하늘](https://github.com/ev3rlit/astra-second-horizon/blob/6f1ca0cd5e5691dd7630c1733b4490ba9bc77e2c/src/film/sky.h)의 역광과 원경 분리를 실시간 화면에서 구현하기 위해 방향광 그림자, 높이 안개, 절차적 하늘을 조합했습니다.

기존 저장소의 소스나 에셋을 빌드 의존성에 넣지 않았습니다. 이 저장소의 스틸과 영상은 현재 월드 데이터에서 생성합니다.

## 다음 검증 과제

1. 실제 GPU에서 해상도, 드라이버, 전원 모드와 백엔드를 고정하고 CPU 제출과 GPU 패스 시간을 구분해 기록합니다. 60fps라면 프레임당 16.67ms, 30fps라면 33.33ms가 필요합니다. 제품의 목표 장치와 합격선은 아직 열려 있습니다.
2. 원점 근처에 밀도가 집중된 지형을 멀리서 촬영할 때의 손실을 측정합니다. 카메라 중심 타일, 부동 원점, 화면 오차 기반 LOD는 문제가 재현되는 범위에서 비교할 후보입니다.
3. 구름이 가까워졌을 때의 깊이 부족, 단일 그림자 맵 외곽, 반사 패스의 추가 기하 비용을 분리해서 살펴봅니다.
4. Windows와 macOS에서 동일한 월드 로드, 키 기록, GPU 초기화, PNG 저장과 서명·패키징을 검증합니다.
