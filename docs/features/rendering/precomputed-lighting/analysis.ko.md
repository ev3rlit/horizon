# Precomputed Lighting & Hybrid Rendering · 01 Ultra 전체 시스템 분석

2026-12-30 · [제안서](../precomputed-lighting.ko.md) · [개발 계획](development.ko.md) · [분석 요청](prompt.ko.md#analysis) · [02 Max 통합 설계](prompt.ko.md#design)

**먼저 고칠 곳은 빛을 바꿀 때마다 같은 부유체의 표면을 다시 세분화하는 경로다.** FHD 사막에서 WebGPU로 해 방향을 뒤집으면 첫 변경 결과까지 9.37초가 걸렸다. 그중 8.89초가 래스터 입력을 다시 만드는 시간이다. 여기에 조명 캐시만 붙이면 편집 지연이 남는다.

두 API에서 기존 래스터의 120개 구간 모두 초당 60장 이상을 처리했다. 25개 구간에서 완료 알림 간격 p95가 16.67 ms를 넘었다. 실험에 쓴 래스터에는 물체가 드리우는 태양 그림자가 빠져 있다. **이 결과로 하이브리드 화질과 실제 60 fps 표시를 판정할 수 없다.**

- **현재 화면과 기준 영상의 입력을 맞춘다.** 검은 사막의 라이브 셰이더, 촬영용 래스터, 경로 추적은 하늘과 광원을 다르게 평가한다. 관측 키가 같아도 같은 빛을 계산한다는 보장이 없다.
- **형상과 조명의 재사용 조건을 분리한다.** 광량이 변해도 그대로인 메시가 있는 한편, 광량 입력 하나가 고리의 피복까지 바꾼다. 전체 월드 해시나 `revision` 하나로 두 경우를 가를 수 없다.
- **첫 화면에서 계산을 미룰 수 있어야 한다.** 현재 하늘의 첫 주기는 예산이 0이어도 실행된다. 한 면씩 나누는 반사 프로브는 갱신 도중 바뀐 빛을 한 세트에 섞을 수 있다.

[비교 대상](#paths) · [실기 측정](#device) · [편집 비용](#edit) · [두 호스트](#hosts) · [캐시와 합성](#probes) · [기준 영상 R](#reference) · [H0~H7 판단](#handoff) · [재현](#replay)

<a id="paths"></a>
## 1. 현재 장면 하나에 출력 경로가 네 개 있다

[에디터](../../../../packages/editor/src/main.tsx)의 `sample=spatial-scan`과 [독립 실행본](../../../../examples/rendering/spatial-scan/main.tsx)은 같은 [SpatialScan](../../../../examples/rendering/spatial-scan/project.tsx)을 연다. 어느 경로를 A로 택했는지 지정해야 같은 검사를 반복할 수 있다.

| 경로 | 입력에서 화면까지 | 비교할 수 있는 것 |
| --- | --- | --- |
| 기본 라이브 | [`scans`](../../../../examples/rendering/spatial-scan/scans.ts)의 `scan.world(false)`와 `scan.document` → [`bindings(signal)`](../../../../examples/rendering/spatial-scan/render.ts) → `scan.geometry` → 하이라이트와 렌즈 | 기존 연출의 움직임과 비용. 직접 작성한 셰이더가 조명까지 계산하며 월드 광원은 0개다. |
| `quality=film` | `scan.world(true)`와 [`scan.film`](../../../../examples/rendering/spatial-scan/film.ts) → 전용 그림자·재질과 정지 누적 | 광원 방향 반전과 필름 연출. 기본 라이브와 같은 관측으로 취급하면 안 된다. |
| `quality=path&renderer=raster` | [`scan.scanFrame`](../../../../examples/rendering/spatial-scan/offline.ts) → [`offline.output(frame, offline.realtime())`](../../../../packages/rendering/src/offline/index.ts) → [PrintView](../../../../examples/rendering/spatial-scan/print-view.tsx)에서 새 장치·뷰 → 한 번 그린 뒤 `device.idle()` | 제작용 원본 기하·피복·신호를 가진 래스터. **이번에 측정한 A의 출발점**이다. 화면 자체는 정지 촬영용이며 값 변경 시 장치도 재생성한다. |
| 기준 R | 같은 동결 입력 → [전달 계산](../../../../packages/rendering/src/offline/frame.ts) → 경로별 발광·직접광·간접광 → 필름 | 조명 기여와 오차의 비교 기준. 표본을 누적한 영상은 평가에만 쓴다. |

[입력 실측](evidence/01/inputs/observations.jsonl)에서 각 셀은 **인스턴스 수 / 가리기 전 삼각형 합**이다. 그리기 호출이나 실제 처리한 삼각형 수와 구분한다.

| 장면 | 라이브 | 필름 | 동결한 장면 | 변위 적용 후 래스터 |
| --- | ---: | ---: | ---: | ---: |
| 거대 구조물 | 2,503 / 39,504 | 3,947 / 87,168 | 3,946 / 87,156 | 3,946 / 2,220,264 |
| 검은 사막 | 194 / 453,558 | 1,594 / 1,980,498 | 1,593 / 1,980,486 | 1,593 / 2,278,970 |

- `scan.scanFrame`은 대기·하늘 대용 메시를 빼고 방향광 하나와 물리 재질 14개 또는 7개를 연결한다. 구조물은 격자·난간·고리 등 6종, 사막은 눈금 3종에 피복 판정이 있다. [기본 사막](../../../../examples/rendering/spatial-scan/desert.ts)의 주광 방향은 셰이더 상수다. 주광 방향을 바꾸는 키 L은 필름에서만 작동하고 고정 틈의 `seam` 조절은 촬영 화면에 있다.
- 라이브는 CSS 면적 기준 260만 픽셀, 필름은 900만 픽셀 상한을 둔다. DPR 1에 원본 크기의 CSS 영역을 주면 사막 전경은 2493×1043, 근접은 1363×1908로 줄어든다. 아래 실험은 요청한 크기로 렌더 뷰와 캔버스를 직접 열었다.
- [`scan.scanPlayback`](../../../../examples/rendering/spatial-scan/offline.ts)은 프레임 번호가 있고 월드 입력이 같을 때 [`offline.reframeFrame`](../../../../packages/rendering/src/offline/frame.ts)을 쓴다. 프레임 번호 60의 기본 시각은 2.5초다. `time: 60 / 60`을 지정하면 1초다. 7.68초 고정 촬영은 프레임 번호 없이 `travel: 0`으로 따로 요청한다.
- **하늘 반례** · 구조물의 `options.sky`만 검게 바꾸면 두 관측 키가 바뀌지만 래스터가 받는 장면 전체와 시각은 깊은 동등 비교를 통과한다. 래스터는 [대기 모듈](../../../../packages/rendering/src/features/atmosphere/index.ts)을 쓰고 `offline.prepareTrace`는 지평선·천정 휘도를 보간한다. 두 경로의 공통 하늘 공급자와 직접 태양 기여를 먼저 고정해야 한다.

<a id="device"></a>
## 2. 해상도를 유지한 래스터 A를 얼마나 빨리 그릴 수 있나

**실험 경계** · 제품의 촬영용 래스터에는 연속 재생이 없다. [계측 전용 어댑터](evidence/01/raster/entry.mjs)에서 현행 `scan.scanFrame`과 `offline.output`으로 장면을 만들고 `renderer.view`를 유지했다. 구간마다 같은 [카메라 함수](../../../../examples/rendering/spatial-scan/scans.ts)에 `t = i / 60`, `travel = sin(πt/12)`를 넣고 `view.update({ camera })`와 `view.render`를 호출한다. 두 편집 경계에서만 제작용 장면을 다시 만들어 같은 뷰에 넘긴다. 하이브리드 캐시·별도 베이크·디스크 복구·사전 재생은 없다. 현재 경로의 첫 실행과 재방문 차이를 새 조명 캐시의 효과로 해석할 수 없다.

Apple M1 Max 32 GiB, 전원 연결, Darwin 25.2.0, Chrome 159.0.8154.113 헤드리스, ANGLE Metal이다. WebGPU와 WebGL 2를 명시하고 소프트웨어 장치를 거부했다. 같은 장치에서 한 작업씩 90초 이내로 제한했다. [원시 자료](evidence/01/raster/raw)와 [구간별 전체 표](evidence/01/raster/timings.csv)에 실행 시각과 환경, 제출·완료 관측, 프레임별 타이머, 격자, 첫 패스와 자원 목록, 대기와 실패를 구분했다.

두 API × 다섯 구도 × 새 세션 세 번을 측정했다. 매번 같은 뷰에서 처음 재생하고 같은 경로를 다시 돈 뒤, 한 항목만 바꾸고 원복했다. 구조물은 고리 광량 1 → 0 → 1, 사막 전경은 주광 방향 +1 → −1 → +1, 근접은 틈의 광량 6500 → 0 → 6500 순이다.

표의 네 처리량 열은 **초당 완료 통지 수의 세 회 중앙값**이다. 뒤 두 열은 새 장치 생성 전부터 첫 완료까지와 편집 시작부터 첫 변경 완료까지의 중앙값이다. 단위는 ms다. 간격은 해당 행 12개 구간의 p95 중 가장 긴 값이고 괄호는 16.67 ms를 넘긴 구간 수다.

| 구도 | API | 처음 | 재방문 | 편집 | 원복 | 최장 p95 (초과/12) | 첫 완료 | 편집 첫 완료 |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 구조물 1080×1920 | WebGPU | 109.0 | 109.6 | 109.7 | 108.5 | 23.08 (12/12) | 1,899 | 186 |
| 구조물 1080×1920 | WebGL 2 | 108.5 | 110.8 | 110.7 | 110.0 | 14.29 (0/12) | 1,324 | 178 |
| 사막 1920×1080 | WebGPU | 211.4 | 213.8 | 210.5 | 213.9 | 9.75 (0/12) | 9,206 | 9,369 |
| 사막 1920×1080 | WebGL 2 | 147.3 | 147.6 | 148.1 | 147.6 | 12.36 (0/12) | 8,936 | 9,517 |
| 구조물 1280×1920 | WebGPU | 100.8 | 101.3 | 102.0 | 101.1 | 20.52 (12/12) | 1,884 | 186 |
| 구조물 1280×1920 | WebGL 2 | 105.1 | 107.0 | 106.4 | 105.4 | 15.62 (0/12) | 1,445 | 171 |
| 사막 2582×1080 | WebGPU | 198.9 | 201.9 | 200.2 | 201.4 | 10.32 (0/12) | 9,274 | 9,328 |
| 사막 2582×1080 | WebGL 2 | 139.4 | 141.0 | 140.2 | 140.5 | 15.39 (0/12) | 8,802 | 9,490 |
| 근접 1400×1960 | WebGPU | 159.0 | 159.8 | 160.1 | 146.5 | 25.12 (1/12) | 9,159 | 9,534 |
| 근접 1400×1960 | WebGL 2 | 131.1 | 133.5 | 133.6 | 132.7 | 10.81 (0/12) | 8,535 | 9,797 |

- **86,400건을 완료했다.** 120개 구간의 처리량 범위는 초당 94.7~214.4장이다. 60장 미만은 0개, 완료 알림 간격 p95가 1,000/60 ms를 넘긴 구간은 25개다. [전체 회차](evidence/01/raster/timings.csv)와 [중앙값·최소·최대](evidence/01/raster/summary.txt)를 함께 본다.
- FHD 사막 WebGPU에서 재방문 첫 완료는 9.6 ms다. 해를 바꾼 첫 완료는 9.37초, 그중 래스터 입력을 만드는 `offline.output`만 8.89초다. 표의 편집 처리량에는 이 대기가 빠져 있다.
- 간격 기준을 초과한 25개 구간 중 24개는 WebGPU의 구조물 두 구도 전체다. 나머지 하나는 WebGPU 근접 3회차 첫 구간이다. 해당 구간의 p95는 25.12 ms, p99는 35.15 ms였다. 통지 간격에서 보인 편차가 실제 표시에도 나타나는지는 별도 확인이 필요하다.
- API마다 43,200장을 제출했다. GPU 시간은 WebGPU에서 전부, WebGL 2에서 6,598개만 유효했다. WebGL 2에서 36,572개는 `range`로 기각됐고 30개는 기록 종료 시점까지 타이머 결과가 없었다. [타이머](../../../../packages/rendering/src/device/webgl2/timer.ts)가 개별 패스의 중첩을 감지하면 프레임 전체만 측정하므로 패스 시간을 임의로 나누지 않았다.
- 구간 첫 화면의 `render.resource.allocated.bytes`는 WebGPU 106.4~204.1 MiB, WebGL 2 101.0~197.0 MiB였다. 기존 장면과 화면 버퍼를 포함한 보고값이다. 새 조명 캐시의 추가 할당량이나 장치 전체 최고점으로 해석할 수 없다.

### 처리량과 표시를 어떻게 구별했나

- 구간마다 720개 고유 입력을 연속 제출하고 미완료는 최대 두 개로 제한했다. 카메라·시각은 60 Hz이며 처리량을 재는 동안 실제 12초로 재생 속도를 제한하지 않았다. 첫 구간에서 깊이·G버퍼·화면 조명·합성·표시 자원의 격자를 확인했고, 구간마다 렌더·출력 크기와 캔버스를 검사했다. 프레임마다 모든 패스의 실제 유효 영역을 읽지는 않았다. `features.bilinearResolve`의 입력과 출력은 같은 크기다. 별도의 블룸 피라미드만으로 화면이 축소되었다고 보지 않았다.
- [원시 배열](evidence/01/raster/summarize.mjs)은 구간 내 번호, 카메라 갱신 전·후, 렌더 제출 후, 완료 통지를 받은 시각 순이다. 브라우저 시계의 ms를 사용한다. 처리량은 `719000 / (마지막 완료 − 첫 완료)`, 간격 p95는 719개 차이를 정렬한 684번째다. 입력 준비·첫 화면 대기는 이 분모 밖에 있으므로 위 표에서 분리했다.
- [WebGPU](../../../../packages/rendering/src/device/webgpu/device.ts)의 `idle`은 큐와 진행 중인 작업을 기다린다. [WebGL 2](../../../../packages/rendering/src/device/webgl2/device.ts)는 펜스로 완료를 관측한다. 호출 반환 시각, GPU 내부 작업 종료, 모니터에 표시된 시각은 서로 다르다. 예를 들어 세로 FHD WebGPU 첫 회차의 첫 구간에서는 인접한 통지 719쌍 중 330쌍이 같은 시각이었다. 동일 시각을 지우거나 둘로 나눠 성능 기준을 맞추지 않았다.
- WebGL 2의 GPU 시간은 누락되거나 장치가 신뢰 범위 밖으로 표시한 표본이 많다. `gpuCount`와 오류 사유를 보존하고, 두 API의 공통 처리량은 같은 방식으로 관측한 완료 통지로 계산했다. [구간별 표](evidence/01/raster/timings.csv)의 `p95submitToDone`·`p99submitToDone`은 제출 후 지연이다. `uploadBytes`와 파이프라인 계수는 각 구간 첫 화면의 보고값이며 누적 계수는 변화량으로 읽어야 한다.
- 헤드리스 Chrome에서 원본 렌더 타깃과 캔버스 픽셀을 확인했다. 물리 화면의 주사율, 실제 표시 시각·반복·누락과 입력부터 표시까지의 지연은 미측정이다. **이번 수치는 처리량 진단에만 쓴다.**

### 기존 라이브 장면은 얼마나 다른가

[별도 10회](evidence/01/raster/live)에서는 `scan.document`와 `scan.world(false)`를 그대로 사용했다. 위와 같은 크기·카메라 이동·초당 60개 입력으로 API와 구도당 새 세션 한 번씩만 측정했다. 표는 **처음 / 재방문** 구간에서 관측한 초당 완료 통지 수다.

| 구도 | WebGPU | WebGL 2 |
| --- | ---: | ---: |
| 구조물 1080×1920 | 355.9 / 410.4 | 216.8 / 205.2 |
| 사막 1920×1080 | 337.6 / 361.1 | 223.1 / 215.2 |
| 구조물 1280×1920 | 365.9 / 386.3 | 207.6 / 211.4 |
| 사막 2582×1080 | 262.2 / 280.5 | 191.3 / 180.3 |
| 근접 1400×1960 | 318.5 / 330.8 | 207.3 / 193.2 |

[총 28개 구간](evidence/01/raster/live.csv)에서 구조물의 `gain`은 현재 신호 입력만 고쳤다. 세로 FHD 편집 첫 완료는 WebGPU 4.65 ms, WebGL 2 11.36 ms였다. 사막 세 구도는 같은 의미의 `sunSide`와 `seam`이 없어 편집·원복 구간을 제외했다. 전용 셰이더와 단순한 메시를 쓰는 이 경로의 속도를 제작용 재질과 조명까지 계산하는 A의 성능으로 쓰지 않는다.

<a id="edit"></a>
## 3. 편집 지연의 원인은 같은 형상을 다시 만드는 일이다

[현행 촬영 경로](../../../../examples/rendering/spatial-scan/print-view.tsx)는 값 하나가 달라질 때도 장면을 다시 동결하고 미리보기용 월드를 만든다. 기존 장치와 뷰까지 유지한 위 실험에서도 사막 편집의 대부분은 `offline.output`에 걸렸다. 다음 분해 검사는 그 안에서 무엇을 다시 해야 하는지 따진다.

1. [`freezeFrame`](../../../../packages/rendering/src/offline/frame.ts)이 월드를 복제하고 유효성·소스 키를 구한다. `scan.scanPlayback`은 같은 월드 입력에서 카메라와 시간만 바꿀 때 이를 재사용한다. `gain`·`sunSide`·`seam`을 바꾸면 이 경로를 벗어난다.
2. [`preview`](../../../../packages/rendering/src/offline/index.ts)가 재질에 높이 함수가 있는지 검사하고 `linkFrame` → [`displaceWorld`](../../../../packages/rendering/src/offline/geometry.ts) → `structuredClone`을 실행한다. [`refine`](../../../../packages/rendering/src/offline/geometry/displace.ts)은 원본 메시와 높이 객체의 동일성, 변 길이와 ID를 검사한다. 원본을 새로 동결하거나 높이 연산을 새로 연결하면 내용이 같아도 이 조건을 만족하지 않을 수 있다.
3. 두 장면의 `bindHeight`는 `curvatureBound`가 없으므로 현재 `spacing`은 `maxEdgeM`을 사용한다. 따라서 이번 고정 입력은 뷰 이동에 같은 절단을 유지했다. 카메라에 따라 세분화가 달라지는 선언에 이 결론을 적용하면 안 된다.

[CPU 분해 검사](evidence/01/raster/cut.mjs)에서 원본 세 구도의 메시 배열과 인스턴스를 편집 전후로 비교했다. 위치·법선·인덱스·UV·색·접선과 배치 데이터의 지문이 각 쌍에서 일치했다. 사막은 전경과 근접도 일치했다. 부유체 서쪽과 동쪽만 각각 156,878개, 142,934개 삼각형으로 다시 나뉘었다.

| 원본에서 한 가지 변경 | 입력 생성 | 재질 연결 | 변위 월드 구성 | 복제 | 같은 절단과 높이 객체로 재호출 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 구조물 `gain` 1 → 0 | 49.41 | 0.74 | 130.03 | 7.88 | 3.43 |
| 사막 전경 `sunSide` +1 → −1 | 300.86 | 0.68 | 11,988.41 | 16.57 | 36.15 |
| 부유체 `seam` 6500 → 0 | 512.24 | 0.54 | 11,619.69 | 18.45 | 38.87 |

단위는 ms다. [Node 단일 실행 원시값](evidence/01/raster/cut.ndjson)이며 다른 로컬 작업이 병행된 구간이 있다. 마지막 열은 이미 만든 월드와 **같은 높이 바인딩을 그대로** 재사용하는 대조군이다. 실제 편집 때 이 속도가 나온다는 주장이 아니다. 브라우저 수치와 합산하지 않는다.

**무효화의 최소 반례** · 세 편집 모두 동결 월드의 `revision`은 3이고 되돌리면 키는 복원되지만 메시 배열은 새 객체다. `gain`의 경우 `sourceKey`마저 같다. 재질을 합성한 시험점에서 고리의 알파가 1 → 0, 발광 B가 420 → 0으로 바뀐다. 반대로 `seam`은 `sourceKey`가 바뀌어도 틈의 알파는 1이고 R 발광만 6500 → 0이 된다. `sunSide`는 태양 방향 x가 −0.76 → +0.76으로 바뀐다. `viewKey`에는 카메라와 시각도 들어간다. 어느 한 키도 모든 계산의 적절한 무효화 단위가 아니다.

**02에서 정할 경계** · 형상은 실제 높이 입력·세분화 조건·배치가 달라질 때까지 유지한다. 재질의 피복, 광원과 환경은 각각 실제로 읽는 계산에 연결한다. 값만 고칠 때는 기존 [`view.update`](../../../../packages/rendering/src/host/view.ts)의 월드·카메라 변경 경로를 먼저 시험한다. `document`까지 넘기면 다시 계획을 준비한다. 직접광·노출만 바꾸는 편집이 새 셰이더나 새 메시를 요구하는지 검사해야 한다.

<a id="hosts"></a>
## 4. 실제 에디터와 독립 실행본에서 보인 차이

[두 호스트 검사](evidence/01/raster/hosts.mjs)는 각 제품 빌드를 열고 7.68초의 원본 크기에서 **열기 → 버튼으로 편집 → 같은 버튼으로 원복**을 했다. 오른쪽 도구 패널 폭 334px을 더해 캔버스의 CSS 크기·버퍼 크기·캡처 크기를 모두 원본과 맞췄다. 장면과 다른 프레임 키가 나오면 기다리도록 했다. 처음에 편집 키를 프레임 0으로 생성해 대기가 만료된 사례가 있어, UI와 같은 프레임 번호 없는 정지 관측을 별도 생성하고 다시 확인했다.

| WebGPU 원본 캡처 | 실제 버튼 | 첫 화면 확인 범위 | 편집 확인 범위 | 변한 픽셀 수 |
| --- | --- | ---: | ---: | ---: |
| [거대 구조물](evidence/01/raster/screen/scan-webgpu-0-open.png) | 스캔 끄기 | 1.21~2.47초 | 0.28~0.40초 | 385,168 |
| [검은 사막](evidence/01/raster/screen/scan-webgpu-1-open.png) | 해 반전 | 8.98~9.44초 | 9.06~9.68초 | 2,189,587 |
| [부유체 근접](evidence/01/raster/screen/scan-webgpu-2-open.png) | 틈 끄기 | 9.02~9.55초 | 9.38~9.79초 | 221,030 |

범위는 각 구도의 두 호스트와 두 API, 총 네 실행을 포함한다. 탐색 또는 클릭 시작부터 해당 관측의 `canvas.dataset.rendered`를 확인할 때까지 잰 시간이다. 브라우저 자동화 비용이 포함된다. [원시 기록](evidence/01/raster/screen)에서 12건 모두 원복 후 RGB가 처음과 같았다. 같은 API에서 두 호스트는 세 상태의 RGB가 모두 같았다. API 사이에는 픽셀별 채널 차이 절댓값 합이 최대 1이었다.

**화면에서 확인한 한계** · 두 장면 모두 하늘과 표면이 밝고, 다리 밑과 부유체 아래쪽의 명암 구분이 약하다. [9영역 비교](evidence/01/raster/screen/pixels.ndjson)에서 8비트 RGB 차이 절댓값 합이 12를 초과한 픽셀을 셌다.

- 구조물의 고리는 731/1,681, 벽은 138/961, 다리는 0/1,681이었다. 화면에서 사라지는 신호와 주변에 전달되는 빛을 별도로 봐야 한다.
- 해 반전 시 사막 어깨는 616/616, 모래는 1,853/1,892, 파면은 912/1,936이었다. 법선과 빛의 관계가 바뀌어도 물체가 드리우는 그림자의 정확성은 별도 검사가 필요하다.
- 틈을 끄자 틈은 929/1,369, 왼쪽과 오른쪽 면은 각각 0/1,300이었다. 양옆 최대 차이는 3과 2였다. 이후 블룸을 끈 선형 화면에서 인접 면에 전달된 광량을 따로 측정해야 한다.

후처리한 RGB는 조도의 대용으로 사용하지 않는다. 정지 화면에서의 원복은 이동 중 잔상이 없다는 증거가 아니다.

<a id="probes"></a>
## 5. 조명 슬롯은 교체할 수 있다. 갱신과 게시는 따로 검증해야 한다

### 현재 셰이더가 실제로 읽는 값

[원본 문서 컴파일 결과](evidence/01/raster/slots.ndjson)에서 원본 세 구도 × 두 장치 조건 모두 `sky.radiance`와 `sun.radiance`를 대기 모듈이 공급한다. `sun.visibility`·`sky.irradiance`·`probe.irradiance`·`environment.probes`에 별도 공급자가 없고 `lighting.ambient`가 선택적으로 읽는 `lighting.indirect`의 생산자도 없다.

1. [기본 슬롯](../../../../packages/rendering/src/features/lighting/slots.ts)에서 태양 가시성은 1, 하늘 조도는 법선 방향 휘도에 π를 곱한 값으로 대체된다. [직접광 패스](../../../../packages/rendering/src/features/lighting/deferred.ts)가 물체 사이의 태양 차폐를 알 수 없다. 화면 깊이로 가려진 물체를 빼는 처리와 광원에서 본 그림자를 구별해야 한다.
2. [표면 평가](../../../../packages/rendering/src/features/lighting/shade.ts)는 입력한 간접광의 유효분을 먼저 쓰고 남는 비율을 프로브와 하늘로 채운다. 다시 `around.visible`에서 얻은 차폐와 확산색을 적용한 후 π로 나눈다. 이미 하늘과 가림을 포함한 조도를 더하거나 같은 차폐를 한 번 더 적용하면 오차가 생긴다.
3. [프로브 캡처](../../../../packages/rendering/src/features/lighting/probes.ts)는 알파가 0.5보다 작은 표면을 버리고 조명과 자체 발광을 더한다. [SH 투영](../../../../packages/rendering/src/features/lighting/sphere.ts) 후 기존 프로브 조회의 알파는 **하늘이 차단된 비율**이다. 반환 시 RGB를 해당 비율로 나누며 표면에서 하늘과 섞는다. 시간에 따른 표본 신뢰도, 벽 너머 이웃의 가시성은 별도 의미가 필요하다.
4. [기존 조립 예](../precomputed-lighting.ko.md#proof)는 `render.compose`로 추가한 IBL과 반사 중 `render.override`로 `irradiance`만 끌 수 있다. 컴퓨트 사용 시 92패스, 미사용 시 57패스로 교체 전후가 같다. [한 역할 교체 대조군](evidence/01/probes/check.mjs)에서도 15프레임 동안 기록한 항목이 모두 같다. 슬롯의 사용을 끄면 SH 생산비까지 사라진다는 가정은 틀린다.

### 무엇이 다음 프레임까지 남는가

- [프로브 리소스](../../../../packages/rendering/src/features/lighting/probes.ts)의 `probes.cube`는 촬영 중인 큐브 한 개, `probes.maps`는 거칠기별 반사, `probes.harmonics`는 프로브마다 계수 아홉 개를 보존한다. 세 리소스 모두 `rgba16float`와 `render.lifetime.persistent()`를 쓴다. 큐브의 RGB는 cd/m², SH의 RGB는 lx다. 여섯 면의 깊이 버퍼에는 장기 보존을 선언하지 않는다. 현재 조회 경로는 거리 분포를 제공하지 않는다.
- [호스트 뷰](../../../../packages/rendering/src/host/view.ts)의 `build`는 준비 중 더 새 요청이 들어오면 늦은 계획을 해제한다. `replace`는 새 공유 자원과 풀을 확보하고 기존 뷰를 넘긴 뒤 `retire`에서 이전 소유권을 반납한다. 같은 월드와 장치에서는 주기 상태가 이어질 수 있다. 이 순서를 셀 갱신에도 활용할 수 있지만 계획 번호로 여섯 면의 입력 일치까지 보장할 수는 없다.
- [프로브 진행 상태](../../../../packages/rendering/src/features/lighting/probe-host.ts)는 월드 ID, 맵의 할당 세대, 프로브 수가 달라지면 행을 비운다. 기존 행을 유지할 때는 태양 방향·광량, 광원·표면 객체의 동일성과 근처 정적 차폐물 변경을 본다. 같은 객체 내부에서 달라지는 시간 입력과 외부 발광 신호는 이 목록에 없다.

### 첫 화면과 두 뷰

[두 뷰의 기록 장치 결과](evidence/01/probes/result.ndjson)는 1920×1080 시험실에서 동일 월드의 카메라 두 개를 한 그룹으로 제출한 기록이다. 명령 수는 실행 시간으로 환산하지 않았다.

| 입력 | 관측 | 설계에 미치는 영향 |
| --- | --- | --- |
| 첫 프레임 `cycleBudget: 0` | 하늘 IBL 명령은 뷰당 67개, 합계 134개다. 각 뷰의 로컬 프로브도 한 면씩 그린다. | [스케줄러](../../../../packages/rendering/src/compile/schedule.ts)는 첫 주기를 완주한다. [하늘](../../../../packages/rendering/src/features/lighting/environment.ts)의 분할 수만 늘려서는 첫 화면을 보장할 수 없다. |
| 뷰 두 개, 같은 월드 | 기하 버퍼는 공유하지만 로컬 맵과 SH가 별도다. | [프로브 호스트](../../../../packages/rendering/src/features/lighting/probe-host.ts)는 `context.state('view')`에서 진행한다. [월드 공유](../../../../packages/rendering/src/host/shared.ts)에는 호환되는 자원과 생산 주기가 필요하다. 여러 프레임에 걸쳐 뷰·월드 자원을 함께 쓰는 한 주기는 `mixedScope`로 거부된다. |
| 한 뷰 ISO 100 → 200 | 새 파이프라인 0개, `scene.*` 버퍼 쓰기 0바이트 | 노출은 뷰에 남겨 둔다. |
| 벽 거칠기 1 → 0.5 | 계획 재사용, 새 파이프라인 0개, `scene.*` 쓰기 112바이트와 뷰당 한 면 재촬영 | 같은 표면이 수신과 다른 위치의 캡처에 어떤 영향을 주는지 구별한다. |

[세 원본 입력의 최소 편집](evidence/01/probes/scene.ndjson)에서는 제작용 래스터에 시험 프로브 한 개와 IBL을 붙였다. 장면별 최적 위치를 찾는 시험은 아니다. 기존 배열을 유지한 채 [`view.update`](../../../../packages/rendering/src/host/view.ts)에 바뀐 입력만 건넸다.

| 한 가지 변경 | 계획과 새 파이프라인 수 | 변경 직후의 생산 |
| --- | --- | --- |
| `gain` 1 → 0 | 유지, 양쪽 0개 | 알파와 발광이 함께 바뀌는데 프로브 0면, 준비 상태 유지 |
| `sunSide` +1 → −1 | 유지, 양쪽 0개 | 하늘 명령 67개와 프로브 1면, 이전 준비 상태 유지 |
| `seam` 6500 → 0 | 문서 교체, 컴퓨트 허용 4개·미허용 3개 | 고정 리터럴 변경에 프로브 0면, 준비 상태 유지 |

세 변경 모두 `scene.*` 버퍼 쓰기는 0바이트다. 균일값과 기타 장치 전송까지 0이라는 뜻은 아니다. 고정 틈의 광량은 기존 `survey.gain`처럼 값으로 받을 후보지만, `gain` 사례가 보여 주듯 입력을 값으로 바꾼 뒤에도 피복·발광의 영향을 구독해야 한다.

실제 GPU에서 프로브를 추가하지 않은 A도 확인했다. 첫 회차의 FHD 사막 WebGPU에서는 구간 첫 화면의 `render.streaming.upload.bytes`가 처음 41,769,252바이트에서 재방문·해 반전·원복 모두 1,380바이트로 줄고 파이프라인 미스 누계는 43으로 일정했다. 해를 바꿀 때 수 초가 걸리는 원인을 GPU의 전체 재업로드로 설명하기 어렵다. 근접 구도에서 틈 광량을 편집하고 원복하면 미스가 WebGPU 43 → 46 → 49, WebGL 2는 26 → 28 → 30으로 늘었다. 위 기록 장치의 프로브 포함 계획과 구별한다.

### 실제 GPU에서 이전 빛이 남는 최소 반례

[시험실 코드](evidence/01/raster/room.mjs)에서 한 번 반사하고 프레임당 한 면을 그린다. 0~2번은 주광 90,000 lx, 3번 직전에 12,345 lx로 바꿨다. 동일한 카메라에서 처음부터 12,345 lx인 두 대조군과 비교했다. [WebGPU](evidence/01/raster/room/room-1-webgpu-42-0.json.gz)와 [WebGL 2](evidence/01/raster/room/room-1-webgl2-42-0.json.gz) 모두 같은 결과였다.

| 조건 | 6번의 첫 SH 계수 R | 6번의 화면 중앙 평균 Y | 41번의 화면 중앙 평균 Y |
| --- | ---: | ---: | ---: |
| 처음부터 낮은 광량, 두 번 재현 | 6,376 | 2,070.36 | 2,070.36 |
| 세 면 이후 광량 변경 | 17,856 | 2,309.95 | 2,309.95 |
| 처음부터 높은 광량 | 46,272 | 10,315.08 | 10,315.08 |

`scene.color` 중앙 32×32의 선형 휘도는 41번에도 **11.57% 높다**. [현재 진행 규칙](../../../../packages/rendering/src/features/lighting/probe-host.ts)은 변경 시 필요한 횟수를 올려도 진행 중인 큐브의 면 번호를 되감지 않는다. 5번에 서로 다른 시각의 여섯 면을 투영한다. 기본 두 번 반사하는 설정에서도 기록 장치상 6번에 첫 묶음이 준비되고 11번에 다음 SH를 쓴다. 위 오차의 크기와 지속 시간은 한 번 반사한 시험실 조건에만 적용한다.

**비용 분리** · 원본 A에는 해당 프로브 갱신이 없다. 시험실에서 같은 장치와 조명으로 12~41번의 프레임별 GPU 시간 중앙값을 따로 비교했다. 갱신을 끝낸 두 대조군은 WebGPU 5.47·5.70 ms, WebGL 2 5.05·5.12 ms였다. `always`로 매 프레임 한 면씩 더 그렸을 때는 3.70·5.31 ms였다. WebGPU에서 오히려 짧아졌지만 반복 반사로 영상도 달라졌다. 이 차이로 갱신 2 ms 예산을 입증할 수 없다.

### 같은 화면에서 프로브를 재촬영하는 비용

[추가 실험](evidence/01/raster/cost.mjs)은 같은 시험실 뷰 하나에서 주광을 12,345 lx로 고정했다. 물리량을 보존하면서 광원 객체를 같은 값으로 복사하면 `probeHost`가 재촬영을 요청한다. 이 동작으로 생산 유무를 제어했다. 비용 분리용으로 24번의 여섯 면 촬영을 먼저 실행했다. 이 반복은 첫 화면과 본 장면 처리량에 포함하지 않았다.

이후 여섯 프레임을 한 묶음으로 **유지 → 재촬영 → 재촬영 → 유지** 순서를 여덟 번 실행했다. 매 묶음이 끝날 때 중앙 32×32 선형 픽셀과 SH 아홉 계수를 읽었다. 두 API 모두 32번의 중앙 픽셀 지문이 같았다. 첫 재촬영 뒤 SH 36개 성분 중 세 개가 각각 −2, −0.015625, +0.125만큼 달라지고 두 번째 뒤 모두 원복했다. 따라서 **묶음의 양 끝**을 비교했다. 모든 픽셀이 같거나 중간 계수까지 불변이라는 주장은 할 수 없다.

| FHD 시험실 | 유지 96장 | 재촬영 96장 | 여섯째 유지 16장 | 여섯째 촬영과 투영 16장 | 4묶음당 평균 차이의 중앙값 |
| --- | ---: | ---: | ---: | ---: | ---: |
| WebGPU | 6.06 | 6.06 | 6.13 | 7.47 | −0.003 |
| WebGL 2 | 4.11 | 4.48 | 3.45 | 6.60 | +0.576 |

[원시 기록](evidence/01/raster/cost)에서 프레임 전체 GPU 시간의 중앙값을 ms로 표시했다. 마지막 열은 한 순서에서 두 재촬영 묶음의 합에서 두 유지 묶음의 합을 빼고 12로 나눈 값 여덟 개의 중앙값이다. [검산](evidence/01/raster/compare.mjs)은 장치 완료까지의 경과 시간도 따로 출력한다. 측정 중 GPU 작업은 매 프레임 하나씩 완료시켰고 캡처 제출은 제외했다.

**여섯째 면에 비용이 몰린다.** 이때 큐브 축소·반사 필터·SH 투영이 한꺼번에 실행된다. WebGL 2의 여섯째 프레임 중앙값 차이는 3.15 ms로, 주기 전체의 평균만 보면 드러나지 않는다. WebGPU의 음수 차이는 절감 근거로 쓸 수 없다. 새 셀 갱신의 2 ms 제한은 이 작은 시험실로 판정할 수 없다. 02에서 촬영과 투영을 나누고 각 작업의 최악 지연을 확인해야 한다.

<a id="reference"></a>
## 6. 256 SPP 기준 영상 중 정말 같은 시각인 것은 무엇인가

[검산 코드](evidence/01/reference/check.mjs)는 촬영 시각, 관측 키, 격자·표본 수, 영역과 시드를 확인한다. 원본과 복원 영상을 구분했다.

| 자료 | 확인한 범위 | 허용할 비교 |
| --- | --- | --- |
| [기존 제작본](../offline-path-tracing/evidence/03-native/production)과 로컬 필름 3장 | `gpu-export.mjs`의 `loadFrame`으로 경로 수·기여층·복원·RGB 지문 확인. 184/24초, 시드 1306. 원본과 같은 소스 키, 다른 시점 키 3건 | 기존 촬영의 표본 수 검증. 정확한 7.68초에 대입할 수 없다. |
| [기존 GPU 영역 기록](../offline-path-tracing/evidence/03-native/metrics) | 7.68초·이동량 0에서 API 2개 × 영역 9개 × 시드 8개로 144건 일치 | 원본·복원 결과의 지문과 지표. 기여별 전체 화면 픽셀은 제공하지 않는다. |
| [이번 CPU 영역 검산](evidence/01/reference/results.json) | 원본 3개, 9영역 12,736픽셀에 시드 1306·1879 각각 256 SPP, 6,520,832경로 | 같은 입력에서 표본이 만든 차이와 기여 분리 |
| [독립 기준 재검산](evidence/01/reference/oracle.json) | 같은 영역의 기존 f64 참조 두 벌, 시드 50111·50123 각각 8,192 SPP | 영역별 잡음 수준과 간접광 비중. 광원 편집이나 이동 경로의 정답으로 쓸 수 없다. |

두 시드의 간접광 차이는 `Σ|Y₁−Y₂| / max(Σ((Y₁+Y₂)/2), 0.01×N)`이다. 간접광 비중은 독립 기준의 전체 선형 휘도 합에 대한 비율이다. 아래 숫자는 **기준끼리의 차이**다. A나 새 캐시의 오차는 아직 평가할 수 없다.

| 원본 영역 | 간접광 비중 | 256 SPP 두 시드 차이 | 8,192 SPP 두 시드 차이 |
| --- | ---: | ---: | ---: |
| structure · wall | 5.44% | 42.33% | 4.66% |
| structure · ring | 0.66% | 40.37% | 3.88% |
| structure · bridge | 63.98% | 41.40% | 3.64% |
| desert · shoulder | 6.65% | 13.34% | 0.55% |
| desert · sand | 0.74% | 42.99% | 3.70% |
| desert · front | 0.26% | 71.42% | 5.92% |
| detail · left | 6.24% | 15.32% | 0.73% |
| detail · right | 2.33% | 18.38% | 0.85% |
| detail · seam | 2.03% | 11.06% | 0.65% |

**다리 아래의 밝기와 스캔 선의 위치는 따로 본다.** 다리는 간접광 비중이 커서 조명 검증에 유용하지만 256 SPP 두 시드 차이가 41%를 넘는다. 사막 파면은 간접광 비중이 0.3%에도 못 미친다. 02에서는 다리·부유체 어깨·근접 왼쪽을 간접광 후보로 두고 고리·파면은 피복과 잔상 판정에 배정할 것을 권한다. 전체 9영역은 계속 보고한다.

[CPU 전달 계산](../../../../packages/rendering/src/offline/native/transport.hpp)과 [GPU 전달 계산](../../../../packages/rendering/src/tracing/kernel/transport.ts)에서 카메라가 바로 본 하늘은 E, 첫 표면에서 본 하늘은 D, 이후 반사는 I에 포함된다. 하늘까지 포함한 하이브리드 조도를 그대로 I와 비교하면 잘못된 20% 개선 수치가 나온다. 02에서 동일한 광경로 항 또는 한 광원만 바꾼 차영상을 정의해야 한다. 이 단계에서는 전체 화면 2시드 256 SPP 원본과 기여별 동일 조건이 아직 없다. [기존 기준 입력](../offline-path-tracing/evidence/03-native/stratified)만으로 확인할 수 있는 범위를 위에 구분했다.

<a id="handoff"></a>
## 7. H0~H7에서 재사용할 것과 02 Max가 결정할 것

| 단계 | 기존 선언·실행 경계 | 01에서 확인한 반례 | 02에서 고정할 계약과 판정 |
| --- | --- | --- | --- |
| H0 입력 | `scan.scanPlayback`, `offline.reframeFrame`, `tracing.verifyGrid` | 시각을 생략하면 24 Hz다. 하늘 키가 달라도 같은 래스터 입력이 나온다. | 하늘·태양·피복·모션을 포함한 동등성 검사. 어긋난 A를 새 B의 기준으로 채택하지 않는다. |
| H1 첫 화면 | [`render.defineFeature`](../../../../packages/rendering/src/ir/feature.ts), [`render.compose`·`render.define`·`render.override`·`render.remove`](../../../../packages/rendering/src/ir/compose.ts), 슬롯의 기본값 | 현재 A에서는 `sun.visibility`가 항상 1이다. 단순히 첫 IBL을 연기하면 필요한 직접 그림자도 빠질 수 있다. | 비어 있는 월드 조명에서 허용할 기본 하늘·직접 그림자·조작, 선택적 생산자의 실행 시점과 역할 중복 거부 |
| H2 공유 | [`render.lifetime`](../../../../packages/rendering/src/ir/build.ts), [공유 진행 상태](../../../../packages/rendering/src/host/shared.ts), 그룹 실행 | 같은 월드에서도 두 뷰의 프로브·하늘이 두 번 실행된다. | 장치 세션·월드 세대·주소·할당 세대, 읽기 판과 쓰기 판, 마지막 독자 해제, 주소 재사용과 늦은 게시 거부 |
| H3 입사광 | `features.imageBasedLighting`, `features.reflectionProbes`, [SH 투영](../../../../packages/rendering/src/features/lighting/sphere.ts) | 캡처 도중 광량이 바뀌어도 혼합된 6면이 게시된다. 현재 조회로 벽 반대편 거리를 알 수 없다. | 면마다 같은 입력 판인지 확인하고 다르면 폐기한다. 거리 통계의 저장 단위와 미관측 방향을 규정한다. |
| H4 합성 | `probe.irradiance`, `environment.probes`, `lighting.indirect`, `around.visible` | 하늘 차폐율과 신뢰도는 다르다. 발광이 캡처에도 들어가며 현재는 틈 바깥 면의 반응이 약하다. | 하늘 포함 여부, 차폐 귀속, 시간에 따라 움직이는 신호의 제외, 블룸을 끈 선형 광량 시험 |
| H5 편집 | 불변 관측·장면 입력·`view.update`·메시 절단 재사용 | `gain`은 소스 키가 같아도 피복이 바뀐다. `seam`에 새 파이프라인이 생긴다. | 기하·피복·광량의 의존성, 원복 시 판정, 동일 형상 재세분화 0회와 값 편집 시 파이프라인 생성 0개 |
| H6 예산 | `render.cycle`, `render.update`, [기기 시간 관측](../../../../packages/rendering/src/device/observe.ts) | 초기 주기와 프로브 한 면은 예산 0에도 실행된다. 완료 알림이 묶여 도착한다. | 첫 생산 전 예산 검사, 처리량과 표시 분리, 갱신 지연·메모리 최고점·타이머 누락·부하 해소 후 수렴 |
| H7 제품 | 두 진입점의 `SpatialScan`, 출력 선택과 기존 편집 버튼 | 라이브와 정지 출력의 입력 항목이 다르고 정지 편집마다 장치가 바뀐다. | 같은 관측과 유지되는 뷰로 재생·편집·원복. 픽셀에서 기여·셀·판·폐기 사유까지 추적하고 기존 출력 복귀를 검증한다. |

**권장 순서** · 제작용 관측에서 카메라·형상·빛의 변경을 분리한 뒤, 직접 그림자와 하늘을 공통으로 구성해 A를 다시 잰다. 그 위에 유효한 조도만 제공하는 부품과 별도 갱신을 합성한다. 01에서 새 코어 연산의 필요성은 확정되지 않았다. [조명 정책 예시](../precomputed-lighting.ko.md#composition)의 `lighting.*`는 여전히 제안이다.

**남은 검증** · 현재 실기 자료로는 하이브리드 출력의 표시 60 fps, 콜드 스타트 추가 지연, 조명 갱신 2 ms, 128 MiB, 수렴과 20% 화질 개선을 판정할 수 없다. 두 장면의 이동 중 누광·잔상 최악 시각과 관객 반응도 미검증이다. 실제 태양 차폐와 같은 하늘이 있는 비교 입력, 디스플레이의 표시 시각, 조명 기여·이전 판·거부 이유가 연결된 측정이 필요하다. 02에서 이 입력과 관측 방법을 정해야 한다.

<a id="replay"></a>
## 8. 재현 절차와 자료의 범위

저장소 루트에서 Node 22.16.0과 설치된 의존성을 사용했다. 01은 제품 코드를 수정하지 않았다. 수집을 시작한 HEAD는 `bc2cfd4f31cc56ad2ca5bf5a3882e65afcfe8255`다. 당시에 [호스트 소스 5개](evidence/01/raster/host-source.sha256)에 기존 작업이 있었다. HEAD만으로 같은 실행본을 보장할 수 없다. 수집 도중 다른 예제의 커밋으로 HEAD가 바뀌어도 이미 번들한 코드는 바뀌지 않는다. 각 기록의 `host.head`와 `hash`를 확인한다. 제작용 래스터 번들의 SHA-256은 `5126d45e36bd79c3241b9cbedc585d100b72df383accc9bbe3db14cb2ed414f0`이다.

### 저장된 결과 검산과 CPU 시험

[개발 계획의 두 코드 블록](development.ko.md#checks)과 [제안서 부록](../precomputed-lighting.ko.md#proof)을 실행했다. [실행 요약](evidence/01/existing.txt)은 기존 시험 55개 통과·건너뜀 0개, 원본 3개와 영역 9개, 서로 다른 입력 3,600건과 잘못된 격자 거부 2건, 조립 계획 12개다. 공개 CLI에서 가이드 11건과 `features.reflectionProbes` 서명을 찾고 [구현](../../../../packages/rendering/src/features/lighting/probes.ts)과 대조했다. CLI 색인은 `dist/core/api.json`을 읽으므로 작업본과 다를 수 있다.

```sh
p=docs/features/rendering/precomputed-lighting
e="$p/evidence/01"
r="$e/raster"
shasum -a 256 -c "$r/host-source.sha256"
node "$r/verify.mjs"
node "$r/reject.mjs"
node "$r/compare.mjs"
node --import tsx packages/cli/src/main.ts find guide 'reflectionProbes' --limit 3
node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/features#reflectionProbes'
node --import tsx "$e/inputs/check.mjs"
node --import tsx "$e/probes/check.mjs"
node --import tsx "$e/probes/scene.mjs"
node --import tsx "$r/slots.mjs"
node --import tsx "$r/cut.mjs"
node --import tsx "$e/reference/check.mjs"
node --import tsx "$e/reference/check.mjs" --oracle
```

[저장 기록 검사](evidence/01/raster/verify.mjs)는 GPU 없이 원시 자료에서 CSV를 다시 만들고, 격자·프레임 순서·시각·입력·원복·프로브 대조군을 검사한다. 새 측정과 저장된 측정의 시간이 같을 필요는 없다. [기준 영상 검사](evidence/01/reference/check.mjs)의 기본 실행에는 네이티브 CPU 실행기가 필요하다. `--published`는 이 장치의 `artifacts/pt-release/exports`까지 확인한 별도 검사다. 해당 필름 전체는 이 폴더에 복사하지 않았다.

[거부 검사](evidence/01/raster/reject.mjs)는 수집한 원본 한 건을 검산한 뒤 임시 복사본에 프레임 번호 중복·높이 1픽셀 축소·제출보다 이른 완료·구간 중단·다른 장면 키를 하나씩 넣는다. 다섯 경우를 모두 거부했다. 같은 시각에 도착한 서로 다른 제출의 완료 알림은 중복 번호와 구분한다.

### GPU로 다시 측정하기

전원에 연결한 상태에서 다른 GPU 시험을 중지하고 로컬 Chrome과 5194번 포트를 사용할 수 있는 환경에서 순서대로 실행한다. `d`는 매번 새로 만든다. 같은 디렉터리를 지정하면 기존 파일이 있는 작업은 건너뛴다. 장치 잠금을 얻은 뒤 작업 하나에 최대 90초를 허용한다. 76초를 넘겨 중단된 구간은 완주한 구간에 합치지 않는다.

```sh
d=$(mktemp -d)
node --import tsx "$r/run.mjs" "$d/full" preview 720 webgpu,webgl2 0,1,2,3,4 3
node "$r/summarize.mjs" "$d/full" > "$d/timings.csv"
node --import tsx "$r/run.mjs" "$d/live" live 720
node "$r/summarize.mjs" "$d/live" > "$d/live.csv"
node --import tsx "$r/run.mjs" "$d/room" room 42 webgpu,webgl2 1
node --import tsx "$r/run.mjs" "$d/cost" cost 336 webgpu,webgl2 1
node "$r/compare.mjs" "$d/cost"
node_modules/.bin/vite build --config examples/rendering/spatial-scan/vite.config.ts --outDir "$d/scan"
node_modules/.bin/vite build --config packages/editor/vite.config.ts --outDir "$d/editor"
node --import tsx "$r/hosts.mjs" "$d" scan
node --import tsx "$r/hosts.mjs" "$d" editor
node "$r/pixels.mjs" "$d"
```

- [실행기](evidence/01/raster/run.mjs)의 구도 번호 0~4는 [계획의 표](development.ko.md#matrix) 순서다. [호스트 검사](evidence/01/raster/hosts.mjs)의 번호 0~2는 원본 세 개만 가리킨다. 날짜와 시각은 원시 기록에서 UTC다.
- [픽셀 검사](evidence/01/raster/pixels.mjs)는 새로 캡처한 PNG 36장을 비교한다. 저장한 자료는 각 상태의 해시와 차이, 독립 실행본의 처음 WebGPU 원본 3장이다. 모든 원본으로 비교를 다시 하려면 두 호스트 검사를 먼저 실행한다.
- [시험실](evidence/01/raster/room.mjs)에서는 계수와 픽셀을 읽는 제출을 따로 센다. 고정 광량 대조군의 검산은 이 장치에서 나타난 두 가지 SH 계수 배열을 그대로 확인한다. 다른 장치나 변경한 엔진에서 동일성 검사가 실패하면 조명 차이를 먼저 확인한다. 본 장면 처리량 구간에서는 화면을 읽지 않았다.
