# Everlight Engine

**빛으로 시간과 날씨를 느낄 수 있는 풍경을 만듭니다.** Everlight는 광활한 월드를 직접 걷고, 마음에 드는 자리에 카메라를 세워 포토리얼한 장면으로 담는 데스크톱 그래픽스 엔진입니다.

[실행](#실행) · [레퍼런스 패스 트레이서 개발 계획](TODO.md) · [월드와 촬영 가이드](GUIDE.md) · [실시간 렌더링 기록](REALTIME.md)

## 첫 목표 장면 · Polar Relay

![푸른 눈보라 속 통신 기지. 왼쪽 건물의 작업등이 눈 덮인 통로를 밝히고 오른쪽 연결교 너머로 통신탑이 희미하게 보인다.](docs/references/polar-relay.png)

*사용자 제공 레퍼런스 원본 · 1620 × 929 · 구도와 빛을 연구하기 위한 이미지입니다. 엔진으로 제작한 화면은 아래에 따로 표시했습니다.*

카메라는 눈 쌓인 통로 위에 멈춰 있습니다. 왼쪽 문 옆의 따뜻한 작업등이 철제 계단 아래와 눈 위를 비춥니다. 바람이 불 때마다 오른쪽 연결교가 안개에 잠기고, 멀리 남은 붉은 항공등으로 탑의 높이를 짐작할 수 있습니다.

첫 작품은 앰비언트 사운드 영상처럼 **한 구도를 오래 바라볼 수 있는 겨울 기지**입니다. 가까운 난간에서 들리는 바람, 건물 안쪽의 낮은 기계음, 간헐적으로 철판을 스치는 눈발이 거리감을 만듭니다. 먼저 정지 화면 한 장에서 빛과 공간을 맞추고, 그 위에 천천히 변하는 날씨와 소리를 더합니다.

## 같은 장면을 세 가지 방식으로

| 경로 | 용도 | 현재 상태 |
| --- | --- | --- |
| **Reference** | 카메라와 시간을 고정하고 광선 경로를 누적해 재질과 조명을 검증 | [CPU 패스 트레이서](docs/reference.ko.md)로 독립 통로 장면 촬영 가능 |
| **Realtime** | Studio에서 월드를 편집하고 Player로 걷거나 촬영 | WebGPU와 WebGL 2 기반으로 실행 가능 |
| **Cinematic** | 기준 화면에 가까운 빛을 유지하며 안정적인 영상과 공간음을 출력 | 향후 개발. 현재는 기존 실시간 경로로 시퀀스 촬영 가능 |

월드, 카메라, 시각, 광원과 재질의 의미를 세 경로가 공유하는 것이 목표입니다. Reference에서 작업등을 끈 뒤 눈 위에 남는 빛을 측정하면, 실시간 간접광이 같은 조건에서 얼마나 밝거나 어두운지 판단할 수 있습니다. [첫 구현과 합격 기준](TODO.md#첫-마일스톤)을 정리했습니다.

## 작업등 하나로 검증한 간접광

| 직접광만 | 다중 반사 |
| --- | --- |
| ![직접광만 켜 선반 아래가 검게 보이는 통로](docs/stills/reference/direct.png) | ![반사광으로 선반 아래가 밝아진 통로](docs/stills/reference/path.png) |

*Everlight Reference · 320 × 180 · 픽셀당 1,024표본 × 8개 시드의 선형 평균 · 동일 노출*

작업등을 가린 선반 아래에 주목하세요. 전체 경로를 추적하면 벽이 밝아집니다. 64표본 대조 실험에서 바닥만 검게 바꾸자 그 부분의 평균 휘도가 **98.8%** 줄었습니다. [간접 반사 횟수별 비교와 Cycles 검증](docs/reference.ko.md)에 장면 구성과 측정 방법을 기록했습니다.

## 실시간으로 탐색할 수 있는 장면

![현재 실시간 렌더러로 촬영한 롬스달렌의 여울과 암석](docs/stills/cinematic-run.jpg)

*Romsdalen · 기존 실시간 렌더링 결과 · [월드 JSON](worlds/08-romsdalen.json) · [촬영 조건](GUIDE.md#다섯-기능을-함께-켠-롬스달렌)*

지금은 실제 표고 기반 지형, 스캔 암석, 식생, 강물, 대기와 시간에 따른 카메라 경로를 다룰 수 있습니다. 롬스달렌은 앞으로 젖은 바위와 물의 반사·굴절, 대규모 지형을 검증할 두 번째 장면입니다. Polar Relay 월드 제작과 기존 월드를 Reference로 불러오는 작업은 R4와 R5에서 진행합니다.

## 실행

Node.js 24와 npm을 준비하고 저장소 루트에서 실행하세요. Reference는 그래픽 디스플레이나 GPU 없이 실행할 수 있습니다.

```sh
npm ci
npm run test:reference
npm run reference -- --scene=walkway --mode=direct
npm run reference -- --scene=walkway --mode=path
```

렌더가 끝나면 터미널에 출력 경로가 표시됩니다. `preview.png`로 구도를 보고, `radiance.pfm`으로 선형 광량을 측정하세요. Blender는 외부 교차 검증에서만 사용합니다.

Studio와 Player는 그래픽 디스플레이와 WebGPU 또는 WebGL 2가 필요합니다.

```sh
npm run build
npm run play:romsdalen -- --bookmark=stones --paused --gate
```

Player에서 **WASD**로 걷고 왼쪽 드래그로 둘러봅니다. **B**로 북마크를 옮기고 **Space**로 경로를 재생합니다. 같은 월드를 Studio에서 편집하려면 창을 닫은 뒤 다음 명령을 실행하세요.

```sh
npm run dev -- --world=08-romsdalen.json --bookmark=stones --gate
```

- [첫 촬영](GUIDE.md#첫-촬영)과 [전체 실행 옵션](GUIDE.md#실행)에서 PNG 저장, 독립 실행 파일, GPU 없는 Linux 환경을 안내합니다.
- [월드 제작](docs/worlds.ko.md)과 [독립 코어](docs/core.ko.md)에서 JSON과 TypeScript 사용법을 다룹니다. 단위 검사는 `npm test`, 타입 검사와 번들 생성은 `npm run build`입니다.
- [렌더링 구조](docs/architecture.ko.md) · [기능별 수용 기준과 연구 자료](REALTIME.md) · [기존 실험 기록](docs/terrain-verification.ko.md) · [의존성과 자산 고지](docs/dependencies.ko.md)

### 이전 버전에서 옮기기

Astra Engine에서 Everlight Engine으로 이름을 변경했습니다. 저장소 경로는 `ev3rlit/horizon`을 유지합니다. 기존 월드 JSON은 그대로 사용합니다. 로컬 패키지를 다시 빌드한 뒤 import를 `everlight-engine/core`로 바꾸세요. 외부 실행 스크립트는 `EVERLIGHT_EXECUTABLE`과 [새 산출물 이름](GUIDE.md#실행)을 사용합니다. [최초 명세](Astra-Engine-Kickoff.ko.md)와 과거 배포·측정 자료에는 당시 이름이 남아 있습니다.
