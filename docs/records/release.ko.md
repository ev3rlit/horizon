# 원경과 구도 찾기를 추가한 Astra Engine 0.2.0

[엔진 코드 fa93a6b](https://github.com/ev3rlit/horizon/commit/fa93a6bcf3d694b7f6b6af59aae8931a027ab7dd)에서 새로 추출한 소스로 `npm ci`부터 다시 실행했다. [사진으로 구도 찾기](../guides/world/finder.ko.md), [눈높이 경로](../guides/world/ground.ko.md), [설산 횡단](../guides/world/crossing.ko.md)은 별도의 제작 도구와 월드 파일이다. 런타임과 설치 경로, 자원 소유권은 [아키텍처](../guides/architecture/architecture.ko.md)에 설명했다. 초기 구현과 캡처 수정 과정의 수치 및 원인 분석은 [이전 측정](terrain-verification.ko.md)에 남겼다.

## 파일 하나를 추가해 같은 화면으로 돌아오는가

[독립 앱에서 수행한 검사](../measurements/v0.2.0/startup/roundtrip.json)에서 새로 만든 외부 월드의 카메라를 옮기고 빛을 바꾼 다음 편집한 파일을 따로 저장했다. 독립 Player가 이 파일의 240프레임을 열었을 때 **2,592×1,080 Studio 출력과 Player 출력의 SHA-256이 같았다.** 편집기 UI와 위치 표시를 제외한 3D 화면이다. 재빌드 없이 같은 앱에서 파일을 교체했다.

| 확인한 상태 | 내려받은 자료 속 PNG | Studio와 Player의 SHA-256 앞 12자리 |
|---|---|---|
| [해무 분지](../measurements/v0.2.0/startup/roundtrip.json) 240 F | `proof/studio-reference.png`, `proof/player-reference.png` | `7531609c1582` |
| [Krossá 강둑](../measurements/v0.2.0/startup/field-test.json) 192 F | `studio.png`, `player.png` | `d90064acb69d` |
| [사진에서 이끼색을 고른 강둑](../measurements/v0.2.0/startup/swatch.json) 0 F | `Astra-Replay`의 `04-autumn-0000` 두 파일 | `1d7656371ca1` |

`Astra-Replay-0.2.0.zip`에는 월드와 촬영 결과를 함께 묶었다. 저장한 `worlds/edited.json`과 처음 만든 `worlds/new-world.json`을 비교하고 같은 파일로 두 실행 모드를 열어 본다. 압축을 푼 `Astra-Replay` 폴더가 프로젝트 루트에 있을 때의 예다.

```sh
npm ci
npm run build
npm start -- --open=./Astra-Replay/worlds/edited.json --frame=240 --gate
npm run player -- --open=./Astra-Replay/worlds/edited.json --frame=240 --gate
```

[지형 단면 24개](../guides/world/sections.ko.md)와 [좌표 원점 전환 4곳](../guides/world/crossing.ko.md), [지형의 정밀 구간 편집](../guides/studies/rendering/fit-terrain.ko.md), [80 km 원경](../guides/studies/rendering/surround.ko.md)과 [높은 곳의 구름](../guides/studies/rendering/altitude.ko.md)에는 각각 별도의 검사 방법과 원시 측정 파일이 있다.

## 빌드와 측정 장치

- Debian 13, Linux 6.18.64 x64, AMD EPYC 7763. CPU 한도 4코어, 메모리 한도 16 GiB인 클라우드 VM이다. 전원 모드를 제어할 수 없다.
- Node.js 24.22.3, npm 11.19.1, Electron 45.7.0, Three.js r187. 데스크톱은 Xvfb와 ANGLE SwiftShader WebGL 2에서 검사했다. Chromium 156.0.8078.79에서도 같은 소프트웨어 렌더러로 검사했다.
- 별도 테스트 전용 소프트웨어 WebGPU는 WGSL과 실행 경로를 점검하는 용도다. [옵션과 적용 범위](terrain-verification.ko.md#실행-조건)를 참고한다. 앱의 기본 설정으로 WebGPU가 선택된다는 의미는 없다.
- [소프트웨어 검증](../measurements/v0.2.0/startup/verification.json)은 순수 로직 122건을 포함한 26단계를 모두 통과했다. 단계 시간의 합은 1,431.328초다. `app.asar`는 42,282,322바이트이며 실행 폴더 전체는 329,702,945바이트다. [보관 파일 해시](../measurements/v0.2.0/startup/comparison.json)의 `archive`는 앱 내부의 `app.asar`, `core`는 엔진 코어의 npm 패키지다.

## 편집과 처음 실행하는 시간

[독립 프로세스 실행](../measurements/v0.2.0/startup/standalone.json)은 `01-boreal.json`의 240프레임을 1,200×500에서 열었다. 두 모드를 번갈아 세 번씩 시작했다. 아래 값은 중앙값이다. 첫 화면은 프로세스를 시작해 화면 일부의 합성 결과를 읽은 시각이다. PNG는 앱에서 저장한 뒤 결과를 받은 시각이며 둘 다 시작 시각부터 잰다. 사용 메모리는 그때 Electron이 보고한 프로세스별 작업 집합을 더했다. 공유하는 메모리가 중복될 수 있다.

| 모드 | 첫 화면 확인 | PNG 회수 | 작업 집합 합계 |
|---|---:|---:|---:|
| Player | 3,508.52 ms | 4,778.03 ms | 663.46 MiB |
| Studio | 4,038.73 ms | 5,333.12 ms | 690.14 MiB |

[실행 중의 변경](../measurements/v0.2.0/startup/latency.json)은 같은 월드 216프레임에서 내부 474×274로 측정했다. 각 변경을 두 번 예열하고 8번 측정했다. [검사 코드](../../examples/studio/tests/latency.mjs)가 파일을 쓰거나 슬라이더를 채운 때부터 바뀐 영역이 스크린샷에 잡힐 때까지다. 브라우저 합성과 자동화 대기, 이미지 복사도 포함한다. 입력에서 화면이 바뀌기까지의 상한에 가깝고, 이 표본 수에서 p95는 가장 큰 표본이다.

| 조작 | p50 | p95 |
|---|---:|---:|
| 노출 조절 | 437.9 ms | 499.0 ms |
| 월드의 연무 계수 저장 | 429.6 ms | 520.5 ms |
| React UI 코드 저장 | 108.7 ms | 264.0 ms |
| TSL 셰이더 코드 저장 | 1,291.4 ms | 1,371.5 ms |

[교체와 종료](../measurements/v0.2.0/startup/lifetime.json) 검사에서 여섯 월드를 네 차례 순회하고 연속 교체 및 중단도 실행했다. 워커는 총 31개를 시작했으며 동시에 가장 많았을 때는 하나였다. 종료 뒤 워커, 렌더 콜백, 호스트 콜백, 관찰자, 추적한 이벤트 리스너가 모두 0이었다. GPU 드라이버의 프로세스 밖 메모리는 확인하지 못했다.

## 이전 빌드에서 달라진 픽셀

[원본 대조표](../measurements/v0.2.0/startup/comparison.json)는 `74ed18f`와 `fa93a6b`의 소프트웨어 출력 269쌍을 비교한다. API, 기기, 렌더 크기, 카메라와 프레임이 같은 항목끼리 비교했다. 두 API 사이의 오차와 구분한다.

| 형식 | 비교 파일 | 바이트 일치 | RGB가 달라진 픽셀 / 총 픽셀 | 달라진 채널 수 | 가장 큰 채널 차이 |
|---|---:|---:|---:|---:|---:|
| 직접 출력 PNG | 264 | 245 | 22 / 319,119,360 | 22 | 1 |
| 구면 투영 JPEG | 5 | 2 | 78 / 167,772,160 | 182 | 3 |

`delta.changes`의 각 행은 왼쪽 위를 (0,0)으로 한 [x, y, 이전 RGB, 이후 RGB]다. 8비트로 디코딩한 영상끼리 비교했다. [재촬영 기준](../../tests/pixels.mjs)은 평균 절대 오차 0.5 이하와 채널 오차 99백분위 3 이하다. 모든 쌍에서 p99가 0이어서 이 기준만으로는 드물게 바뀌는 픽셀을 찾을 수 없다. 그래서 가장 큰 차이와 바뀐 위치도 함께 기록했다. JPEG는 8×8 블록의 주파수 계수를 양자화하므로 작은 입력 변화가 디코딩한 이웃에 퍼질 수 있다.

- 표준 2,592×1,080 Stokksnes 화면은 WebGL 2의 (1,920, 527)과 테스트용 WebGPU의 (2,352, 455)에서 각각 한 채널이 한 단계 달라졌다. 같은 해안의 수면 전이 실험과 반사 비교도 표에 포함한다.
- [촬영 지도 31곳](../measurements/v0.2.0/startup/locations.json)과 [Player에서 다시 연 31곳](../measurements/v0.2.0/startup/visits.json)의 PNG는 모두 이전 빌드와 같았다. [참고 사진을 바꿔 다시 저장한 3곳](../measurements/v0.2.0/startup/bindings.json)에서도 두 실행 모드를 비교했다.
- [파노라마 제작](../measurements/v0.2.0/startup/panorama-results.json)에서 5곳을 2,048² 면 여섯 개씩 촬영해 8,192×4,096으로 재투영했다. 2·3·4번 JPEG가 이전 빌드와 달랐다. [회전 후 북마크 내보내기](../measurements/v0.2.0/startup/panorama-checks.json)와 [독립 앱 재촬영](../measurements/v0.2.0/startup/panorama.json)에서 현재 앱끼리 비교한 다섯 쌍은 모두 일치했다.

앞 표는 지형 원경과 구름 표본 배치가 달라진 뒤에도 기존 월드가 유지되는지 측정한 결과다. 새로 `surround`를 켜고 `cloudBase`를 올린 월드는 [구름 안에서의 오차](../guides/studies/rendering/altitude.ko.md)와 [월드 가장자리의 높이](../guides/studies/rendering/surround.ko.md)를 별도로 시험했다.

## 세 지역의 1,920×800 프레임 시간

[원시 표본](../measurements/v0.2.0/startup/terrain-checkpoint/results.json)과 [월드 생성, 첫 제출, 첫 PNG를 구분한 표](../measurements/v0.2.0/startup/terrain-checkpoint/summary.ko.md)를 함께 본다. 각 월드의 기본 렌더 조건에서 반전 깊이, 4× MSAA를 사용했다. 초기화와 로드가 끝난 후 여섯 프레임을 예열했다. 0~690프레임을 30프레임 간격으로 24번 측정했다. 총시간에는 다음 애니메이션 콜백과 렌더 완료 대기가 들어간다. 평균 FPS는 평균 총시간의 역수로 계산한다. 마지막 열은 별도로 실행한 타이머 쿼리 네 개의 중앙값이다.

| 월드 | 평균 ms | 총시간 p50 ms | 총시간 p95 ms | 평균 FPS | CPU 제출 p50 ms | 소프트웨어 GPU 쿼리 p50 ms |
|---|---:|---:|---:|---:|---:|---:|
| Krossá | 9,134.13 | 8,137.6 | 13,211.2 | 0.109 | 6.7 | 7,723.57 |
| Stokksnes | 8,789.45 | 8,222.2 | 11,395.9 | 0.114 | 3.9 | 7,643.84 |
| Landmannalaugar | 5,039.39 | 4,954.7 | 5,941.6 | 0.198 | 2.4 | 5,302.22 |

![24개의 카메라 시점마다 측정한 세 지형의 소프트웨어 프레임 시간](../measurements/v0.2.0/startup/terrain-checkpoint/frames.svg)

| 월드 | 드로우콜 p50 | 제출 삼각형 p50 | 이전 빌드 대비 같은 시점의 시간 변화율 p50 |
|---|---:|---:|---:|
| Krossá | 65 | 4,162,694 | +7.13% |
| Stokksnes | 47 | 2,582,103 | +5.83% |
| Landmannalaugar | 31 | 1,195,449 | +2.20% |

[이전 경로](../measurements/v0.2.0/terrain-checkpoint/results.json)와 같은 시점 72곳을 비교했다. 매 시점의 드로우콜과 제출 삼각형 수는 모두 일치했다. 변화율은 각 시점에서 `100 × (새 총시간 / 이전 총시간 − 1)`을 먼저 계산했다. 카메라, 시드와 제출량은 같아도 클라우드의 실행 시간은 달라진다. 이번 회차에서 59개 시점의 시간이 늘었다. 한 번씩 실행한 두 결과만으로 처리량 차이를 특정 셰이더의 영향이라고 단정할 수 없다.

**이 소프트웨어 환경에서 33.3 ms를 넘었다.** SwiftShader도 CPU를 사용한다. 짧은 CPU 제출 시간으로 실기에서의 전체 프레임 시간을 예상하거나 총시간에서 제출 시간을 빼서 GPU 실행 시간으로 보고하지 않는다. [Apple Silicon 검증 절차](terrain-verification.ko.md#apple-silicon에서-확인할-것)를 먼저 실행한다. macOS와 Windows의 실제 GPU 결과는 아직 없다.

```sh
npm ci
npx playwright install chromium
npm run verify:mac
```

VM에서 다음과 같은 조건으로 이번 기준 측정을 재현한다. 환경 변수 문법은 POSIX 셸을 기준으로 한다. 창을 표시할 디스플레이나 Xvfb를 사용한다.

```sh
npm run verify:software
SOFTWARE_GPU=1 GL=1 CASES=base WARMUP=6 QUERIES=4 FRAMES=24 STRIDE=30 \
  WIDTH=1920 HEIGHT=800 WORLDS=03-krossa,04-stokksnes,05-landmannalaugar \
  POWER_STATE='cloud VM, unmanaged' OUT=artifacts/terrain-checkpoint npm run profile
node scripts/profile-plot.mjs artifacts/terrain-checkpoint
```

## 다음 실험

[같은 경로에서 한 가지 조건씩 바꾼 기록](terrain-verification.ko.md#강둑부터-상공까지-한-번에-한-조건씩-바꾸기)에서는 Krossá의 체적 구름과 대기 합성이 소프트웨어 프레임 시간에 크게 영향을 줬다. [긴 구간의 지형 오차](../guides/studies/rendering/fit-terrain.ko.md)에서는 같은 삼각형 예산을 이동 경로에 집중하면 능선의 어긋남을 줄일 수 있었다. 현재의 정밀 구간은 미리 지정해야 한다.

두 문제를 분리해 검증할 수 있다. 실기에서는 동일한 카메라로 구름 적분 해상도만 절반씩 낮추고, 깊이 경계를 반영해 보간한 뒤 실루엣의 번짐과 별도 GPU 시간을 함께 잰다. 지형은 [움직일 구간의 삼각형을 미리 고르는 실험](../guides/studies/rendering/lod.ko.md)에서 기존 고정 메시와 비교했다. 1픽셀 기준으로 평균 삼각형 수는 34.44% 줄었다. 구간이 바뀔 때마다 평균 4,800개 정점의 사용 여부가 달라진다. 실제 프레임 시간과 표면의 연속성은 별도 검증 대상이다.
