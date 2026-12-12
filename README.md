# Astra Engine · v0.1.1

데스크톱에서 자연환경과 대형 인공 구조물을 생성하고 카메라로 탐색하는 시네마틱 엔진입니다. **같은 런타임에서 JSON만 교체하면 지형, 구조물, 환경, 카메라 경로, 렌더링 설정이 함께 바뀝니다.** 에디터와 독립된 ESM 코어를 별도로 빌드할 수 있습니다.

| [Boreal Reach](worlds/01-boreal.json) · 30초 | [Solace Basin](worlds/02-solace.json) · 26초 |
|---|---|
| ![설산과 호수 위로 교량과 고리가 이어진 풍경](docs/stills/01-boreal-0.jpg) | ![협곡의 석양과 탑들이 드리운 긴 그림자](docs/stills/02-solace-0.jpg) |
| 수면 반사와 안개를 지나 고리 안쪽으로 접근합니다. | 교량과 탑 사이로 하강한 뒤 계곡을 내려다봅니다. |

두 이미지는 엔진이 직접 그린 0초 프레임입니다. 외부 모델이나 사전 렌더링한 배경을 사용하지 않습니다.

v0.1.1에서는 월드 JSON을 저장해도 인스펙터와 카메라 편집을 유지합니다. 카메라·노출·안개만 바꿀 때는 기존 지형을 재사용합니다. [편집 충돌 처리](docs/worlds.ko.md#파일-작업과-인스펙터를-함께-쓸-때)와 [반복 편집 실험](docs/verification.ko.md#반복-편집-실험)에서 동작과 측정 방법을 확인할 수 있습니다.

## 시작하기

Node.js 24 LTS와 npm을 권장합니다. 첫 실행 시 현재 OS에 맞는 Electron 바이너리를 내려받습니다. 그래픽 디스플레이와 WebGPU 또는 WebGL 2가 필요합니다.

```sh
git clone https://github.com/ev3rlit/horizon.git
cd horizon
npm ci
npm run dev
```

로컬 Vite 서버와 Electron 창이 함께 시작됩니다. 개발 서버는 127.0.0.1의 5173 포트를 사용합니다. 배포 빌드는 아래 명령으로 실행합니다.

```sh
npm run build
npm start
```

소스 없이 실행할 때는 `npm run package`가 생성한 `artifacts/astra-engine-0.1.1.asar`를 내려받아 해당 폴더에서 다음 명령을 실행합니다. ASAR에는 데스크톱 코드와 두 월드가 들어 있고 Electron 본체는 별도로 설치합니다.

```sh
npx --yes electron@45.7.0 ./astra-engine-0.1.1.asar
```

Linux x86-64의 가상 디스플레이에서는 Electron의 소프트웨어 WebGL 2 대체 경로를 검증했습니다. WebGPU 검증은 별도 Chromium과 SwiftShader에서 진행했습니다. Windows와 macOS, 실제 하드웨어 GPU의 프레임 예산과 배포 서명은 아직 검증하지 않았습니다.

### GPU가 없는 테스트 장비

그래픽 드라이버와 WebGPU 또는 WebGL 2를 지원하는 데스크톱에서는 위의 기본 명령을 사용합니다. 이 프로젝트를 검증한 GPU 없는 Xvfb 머신에서는 기본 실행 시 두 API 모두 차단됐습니다. 이런 환경에서는 신뢰하는 로컬 코드와 월드에 한해 다음 중 하나를 사용합니다.

```sh
npm run dev:software
npm run start:software
npx --yes electron@45.7.0 --enable-unsafe-swiftshader ./astra-engine-0.1.1.asar
```

세 명령은 각각 개발 빌드, 이미 빌드한 앱, ASAR 단독 실행에 대응합니다. Chromium의 `--enable-unsafe-swiftshader`는 CPU 렌더링을 허용하면서 보안 보장 수준을 낮춥니다. 신뢰할 수 없는 콘텐츠에 사용하지 마세요. 일반 실행에는 이 옵션을 적용하지 않습니다.

## 첫 촬영

1. 상단 월드 이름을 눌러 두 장면을 번갈아 엽니다. 카메라는 각 월드의 0초에서 시작합니다.
2. Space로 재생합니다. 타임라인을 끌거나 이전·다음 키 버튼으로 촬영 지점을 찾습니다.
3. 화면을 드래그해 자유 카메라로 바꾸고 움직입니다. **Set key**를 누르면 현재 위치와 시선, 시야각을 타임라인에 기록합니다. 기존 키에서 누르면 구도를 교체합니다.
4. I로 Inspector를 열고 태양 고도, 안개, 구름, 노출과 블룸을 조절합니다. 구도 탐색 중 느리면 Quality preset을 Draft로 바꾸고 촬영 전에 Full로 되돌립니다.
5. P로 UI가 빠진 PNG를 저장합니다. PNG 크기는 현재 뷰포트와 Render scale에 따릅니다. H로 UI를 숨기면 창 전체를 촬영 영역으로 쓸 수 있습니다.
6. **Export world**로 편집한 JSON을 저장합니다. 다른 월드를 둘러보는 동안 편집본은 메모리에 유지됩니다. 개발 중 파일을 저장하면 [편집값을 병합](docs/worlds.ko.md#파일-작업과-인스펙터를-함께-쓸-때)합니다. Reload source나 앱 종료 전에는 내보내세요. JSON을 창에 끌어놓거나 Import JSON으로 다시 열 수 있습니다.

| 입력 | 동작 |
|---|---|
| Space · ←/→ · R | 재생과 정지, 1/24초 단위 이동, 처음으로 복귀 |
| F · 드래그 · 휠 | 자유 카메라 전환, 시선 회전, 수직 시야각 조절 |
| WASD · Q/E · Shift | 전후좌우, 하강과 상승, 4배 속도 |
| I · H · Esc · P | 인스펙터, 화면 정리, UI 복구, PNG 저장 |
| 상단 백엔드 이름 | 프레임 간격 기반 FPS, CPU 제출 시간, 드로 호출과 삼각형 수 |

## 개발자용 진입점

```sh
npm run sample
```

[헤드리스 예제](examples/headless.mjs)는 코어만 빌드한 뒤 같은 Runtime에 두 월드를 로드하고 0초와 8초의 카메라, 태양 방향, 구조물 수를 출력합니다. Three.js나 Electron을 초기화하지 않습니다.

다른 프로젝트에서 코어만 사용하려면 `npm run package:core`로 `artifacts/astra-engine-0.1.1.tgz`를 생성합니다. [독립 패키지 사용법](docs/core.ko.md)에서 설치와 기본 예제를 확인할 수 있습니다. `npm run test:consumer`는 별도 임시 프로젝트에 패키지를 설치하고 런타임 의존성과 두 월드 실행을 검사합니다.

| 위치 | 책임 |
|---|---|
| [src/engine](src/engine/index.ts) | 월드 검증, 생성, 카메라와 시간 평가, 수명 관리, 렌더러 계약 |
| [src/three](src/three/renderer.ts) | Three.js 리소스와 TSL 그래프, GPU 제출, 반사와 후처리 |
| [src/studio](src/studio/controller.ts) | 입력과 편집 세션, 워커, 타임라인, 핫 리로드 |
| [desktop](desktop/main.cjs) | Electron 창과 권한 경계 |
| [worlds](worlds) | 실행할 월드 데이터 |

- [코어 설계와 그래픽스 수학](docs/architecture.ko.md)
- [새 월드 제작 실습과 필드 설명](docs/worlds.ko.md)
- [검증 방법과 성능 측정 원본](docs/verification.ko.md)
- [첫 개발 범위와 남은 결정](docs/scope.ko.md)
