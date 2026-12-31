# Everlight Unified Path Tracing 구현 기록

<a id="native"></a>
## 03 Ultra · 성능 P0~P7 · 2026-12-30

[진행 기록](progress.ko.md) · [공개 사용법](../../../guides/rendering/tracing.ko.md) · [측정 재검산](evidence/03-native/verify.mjs) · [원본 크기](fixtures/02/native.json)

**실시간 표시와 독립 필름이 같은 관측과 광선 커널을 사용한다.** 화면에는 새 1 SPP와 이력 복원을, 검토에는 16 SPP를, 제작에는 256 SPP와 8회 산란·공간 3단을 지정한다. 제작 필름은 이전 프레임을 읽지 않는다. 이력 길이와 경로 수를 분리한다. 속도 목표는 아직 미달이다.

| 촬영 | 1 SPP 화면 | 16 SPP 검토 · 184번 | 256 SPP 제작 · 184번 |
| --- | --- | --- | --- |
| 거대 구조물 · 1280×1920 | [실시간 경로](evidence/03-native/screen/scan-webgpu-1-base.png) | [검토 PNG](evidence/03-native/review/structure.png) | [제작 PNG](evidence/03-native/production/structure.png) · [629,145,600경로](evidence/03-native/production/structure.json) |
| 검은 사막 · 2582×1080 | [실시간 경로](evidence/03-native/screen/scan-webgpu-2-base.png) | [검토 PNG](evidence/03-native/review/desert.png) | [제작 PNG](evidence/03-native/production/desert.png) · [713,871,360경로](evidence/03-native/production/desert.json) |
| 사막 근접 · 1400×1960 | [실시간 경로](evidence/03-native/screen/scan-webgpu-3-base.png) | [검토 PNG](evidence/03-native/review/detail.png) | [제작 PNG](evidence/03-native/production/detail.png) · [702,464,000경로](evidence/03-native/production/detail.json) |

실시간 열은 재생 전 첫 복원 화면이다. 검토와 제작 두 열은 동일한 184/24초를 사용했다. [두 장면의 합성 함수](../../../../examples/rendering/spatial-scan/trace-policy.ts)와 [실행 소스 목록](evidence/03-native/sources.sha256)을 함께 남긴다.

### 무엇을 조립하는가

아래는 [워커](../../../../examples/rendering/spatial-scan/trace.worker.ts)의 공개 호출을 줄인 예다. `frame`은 같은 시각에 고정한 `scanFrame`이다. `device`, `canvas`와 `view`는 호출자가 유지한다. `canvas`는 요청과 두 변이 같은 오프스크린 캔버스다.

```ts
const master = scanTracePolicy(256)
const options = render.compose(
  tracing.reservoir({ layer: 'direct' }),
  tracing.reservoir({ layer: 'indirect' }),
  tracing.nativeResolve(),
)
const trial = render.define('scan.trial', tracing.interactive(master),
  render.override(tracing.rasterPrimary()), options)
const editable = render.parse(render.serialize(trial))
const noGI = render.define('scan.noGI', editable, render.remove('output.reuseIndirect', 'feature'))
const plan = tracing.prepare(frame, noGI, { device })
const graph = tracing.execution(plan, 'screen')
await tracing.present(plan, { view, canvas })
tracing.redisplay(view, { raw: true })
const print = await tracing.run(tracing.prepare(frame, master, { device }))
```

위 비교판의 혼합 첫 적중과 후보 재사용은 WebGPU 전용이다. 두 웹 장치의 공통 시작점은 `tracing.interactive(master)`다. `execution`은 의존성 검사 문서로, 드라이버가 한 번에 실행하는 동작도 의미별로 표시한다. 필름·표시 소비자를 섞거나 지원하지 않는 장치를 지정하면 거부한다. `session.dispose()`와 `reset(view)`가 자원 및 이력 수명을 닫는다.

| 단계 | 실제 경로 | 검증 범위 |
| --- | --- | --- |
| P0 | [16구간 SAH와 중점 분할](../../../../packages/rendering/src/tracing/packing/placement-tree.ts), [장치 제출](../../../../packages/rendering/src/tracing/device.ts), [타일 누적](../../../../packages/rendering/src/tracing/film.ts) | 잎 2·8, 동일 표본 주소와 합산 순서. WebGPU에서 계산당 8 SPP 이하, 제출당 계산 4개 이하. 검사·저장 경계 유지. 카메라 변경 시 바뀐 앞부분만 갱신하고, 사막 파일은 `develop`에서 지정한 표시 변환을 한 번만 수행 |
| P1 | [세션과 뷰](../../../../packages/rendering/src/tracing/runtime.ts), [상주 층](../../../../packages/rendering/src/tracing/resident.ts) | 필름과 보조층을 뷰가 소유한다. 동일 배치에서 이전 판을 보존하고 제출 검증과 승인 후에 교체한다. 웹 장치 오류, 크기 미달, 취소를 거부한다. 일반 화면 경로에서 필름 읽기 0, 계측 시 별도 64바이트. 브라우저 검산용 PNG 읽기는 제외 |
| P2 | [재투영 입력](../../../../packages/rendering/src/tracing/denoise/resident-state.ts), [WebGPU](../../../../packages/rendering/src/tracing/denoise/resident.ts), [WebGL 2](../../../../packages/rendering/src/tracing/denoise/resident-gl.ts) | 카메라·깊이·법선·재질·인스턴스와 반응 마스크가 이력 수용을 제한한다. 시간 역행, 컷과 관측 변경에서 초기화한다. 같은 표본에서 필터만 바꾸면 원본을 다시 복원하며 이력을 두 번 더하지 않는다 |
| P3 | [표시 패스](../../../../packages/rendering/src/tracing/screen.ts), [공통 수식](../../../../packages/rendering/src/tracing/present-shader.ts) | 노출·대기·블룸·인화·색 변환 후 ImageBitmap 전달. 원본과 복원 사이 전환, 밝기와 필터 변경은 재추적 없이 처리한다. CSS 표시 크기와 센서 크기는 독립이다 |
| P4 | [첫 적중](../../../../packages/rendering/src/tracing/primary.ts) | 래스터 후보를 실제 삼각형과 대조한다. 후속·가림은 광선 경로다. 지원하지 않는 렌즈를 거부한다. 경계 피복과 비용의 최종 채택 판정은 보류 |
| P5 | [표본 가중치](../../../../packages/rendering/src/tracing/reservoir.ts), [DI와 GI 재사용](../../../../packages/rendering/src/tracing/kernel/reuse.ts) | 직접·간접을 독립적으로 조립한다. 매우 어두운 간접광의 휘도 또는 목표 밀도가 f32 정상 범위 아래면 현재 광량을 보존하고 저장 후보만 비운다. 가시성을 다시 검사한다. 8시드 편향과 차폐 후 잔상 미판정 |
| P6 | [1:1 처리](../../../../packages/rendering/src/tracing/denoise/resident-wgsl.ts) | 이력 판정을 한 번 공유하고 윤곽에서 기여를 제한한다. 배율은 1만 유효하다. 화소별 장기 잔상과 깜빡임의 수치 검증이 남았다 |
| P7 | [고정 장면 연결](../../../../packages/rendering/tools/offline/metal/scene.mjs), [Metal 호스트](../../../../packages/rendering/tools/offline/metal/host.mjs), [교차 셰이더](../../../../packages/rendering/tools/offline/metal/intersection.metal) | 별도 네이티브 기하 질의다. Apple M1 Max에서 실제 빌드·최근접/가시성·재맞춤·재질의·해제를 실행했다. 브라우저 전체 경로는 소프트웨어 BVH를 쓴다. Metal의 화면 조명 통합과 Vulkan RT·DXR 실행은 지원하지 않는다 |

### 대조 결과와 재현

분할 방식에 따른 **구조물 가이드 불일치**를 [수정 전 기록](evidence/03-native/before/webgpu.structure.partition.1280.1920.1.-1.1.all.1306.json)으로 보존했다. 가속 구조의 경계 상자 검사에만 상대 여유 `2⁻¹⁷ × max(1, |farT|)`를 두었다. 삼각형 적중 거리, 물체 ID 동률 처리와 광선 구간은 유지한다. [수정 후 구조물](evidence/03-native/offline/webgpu.structure.partition.1280.1920.1.-1.1.all.1306.json)과 [사막](evidence/03-native/offline/webgpu.desert.partition.2582.1080.1.-1.1.all.1306.json)에서 네 조합의 방출·직접·간접광, 깊이, 물체 ID, 경로 수와 RGB 해시가 각각 같았다. 경로 키의 알고리즘 판을 `trace.mis.f32.2`로 올렸다. 수정 전 184번 타일에는 이어 쓰지 않는다.

| WebGPU 독립 필름 1 SPP | 중점 8 | 중점 2 | SAH 8 | SAH 2 |
| --- | ---: | ---: | ---: | ---: |
| 구조물 추적·회수·누적 시간(ms) | 6,304.5 | 3,922.3 | 3,332.2 | 2,806.4 |
| 사막 추적·회수·누적 시간(ms) | 1,045.8 | 1,149.1 | 946.7 | 971.6 |

같은 장치에서 조합마다 별도 세션으로 한 번씩 관측했다. 표의 `traceMs`에는 타일 읽기와 CPU 누적이 들어간다. 장면 구성·트리 구축·복원·표시와 구별한다. 실시간 FPS 추정에 쓸 수 없다. 03 당시의 기본값인 SAH 2는 구조물에서 가장 짧았고 사막에서는 SAH 8이 조금 짧았다. [04 실시간 측정 이후의 기본값](measurements.ko.md#native-live)은 메시별 비용을 가중한 `weighted-sah`에 리프 상한 2다. [수정 전 구조물 검토](evidence/03-native/before/webgpu.structure.print.1280.1920.16.184.1.all.1306.json)는 900회 계산을 225회에, [사막 검토](evidence/03-native/before/webgpu.desert.print.2582.1080.16.184.1.all.1306.json)는 1,134회를 284회에 제출했다.

### 실제 화면과 독립 필름

[고정 측정 도구](../../../../packages/rendering/tools/offline/native-screen.mjs)는 같은 정지 관측에서 복원 → 원본 → 복원 → 1:1 안정화 변경 → 원복을 실행한다. 첫 출력 후 네 번 모두 추가 경로는 0, 두 원복의 PNG는 처음과 바이트 단위로 같다. 이후 연속 시각 세 개가 서로 다른 관측 키를 가지며 이력 길이는 1·2·3이다. 첫 재생은 정지 화면과 전환이 겹치므로 아래 표는 그 다음 두 번만 사용한다.

| 호스트와 API | 구조물 표시 대기(ms) | 사막 표시 대기(ms) |
| --- | ---: | ---: |
| 예제 WebGPU | [1,782 · 1,749](evidence/03-native/screen/scan-webgpu-1-base.json) | [218 · 216](evidence/03-native/screen/scan-webgpu-2-base.json) |
| 예제 WebGL 2 | [2,333 · 2,318](evidence/03-native/screen/scan-webgl2-1-base.json) | [319 · 232](evidence/03-native/screen/scan-webgl2-2-base.json) |
| 에디터 WebGPU | [1,600 · 1,598](evidence/03-native/screen/editor-webgpu-1-base.json) | [199 · 183](evidence/03-native/screen/editor-webgpu-2-base.json) |
| 에디터 WebGL 2 | [2,358 · 2,342](evidence/03-native/screen/editor-webgl2-1-base.json) | [273 · 252](evidence/03-native/screen/editor-webgl2-2-base.json) |

예제와 에디터의 번들은 별도로 빌드했다. API와 장면이 같은 네 쌍에서 정지 관측 키와 첫 복원 PNG의 SHA-256이 각각 일치했다.

Chrome 159.0.8154.113, Apple M1 Max에서 장치 검사는 한 번에 하나씩 진행했다. 브라우저의 캔버스 교체를 기다린 시간이므로 워커·스케줄링·호스트 비용이 포함된다. 별도 CPU 기준 적분도 진행 중이었다. 표본 수가 작아 대표 FPS나 GPU 단독 시간으로 쓰지 않는다. 30 FPS의 예산 33.3 ms는 충족하지 못했다. 일반 재생의 전체 필름 회수는 없는 구조지만 장치 내부 복사·기다림을 모두 없앴다고 단정할 근거는 없다.

### 계측을 켠 경로끼리 비교

[비교기](../../../../packages/rendering/tools/offline/compare-native.mjs)의 [화면 차이 기록](evidence/03-native/display.json) 중 `matchedCounters`를 사용했다. 계측 전후의 광선 기준만 비교해도 구조물 333픽셀, 사막 14픽셀에서 최대 1단계 차이가 있었다. 아래는 같은 장치에서 양쪽 모두 64바이트 계측을 켠 결과다. 픽셀 차이는 **이력이 없는 첫 정지 화면**의 8비트 RGB 중 가장 큰 채널 차이다. 시간과 광선 수는 각각 두 번째·세 번째 재생 대기와 세 번째 재생의 계수다.

| 장면·정책 | 대기(ms) | 가림 광선 | 후속 광선 | 첫 화면 변경 픽셀 / 최대 차이 |
| --- | ---: | ---: | ---: | ---: |
| [구조물 광선](evidence/03-native/screen/scan-webgpu-1-measured.json) | 1,748 · 1,765 | 2,371,373 | 5,148,204 | 기준 |
| [구조물 혼합](evidence/03-native/screen/scan-webgpu-1-hybrid.json) | 2,300 · 2,283 | 2,371,356 | 5,148,169 | 1,280 / 36 |
| [사막 광선](evidence/03-native/screen/scan-webgpu-2-measured.json) | 216 · 228 | 984,923 | 935,810 | 기준 |
| [직접광만](evidence/03-native/screen/scan-webgpu-2-direct.json) | 223 · 235 | 1,052,682 | 935,810 | 0 / 0 |
| [간접광만](evidence/03-native/screen/scan-webgpu-2-indirect.json) | 225 · 205 | 1,015,298 | 999,956 | 11,279 / 89 |
| [둘 다](evidence/03-native/screen/scan-webgpu-2-both.json) | 241 · 219 | 1,083,052 | 999,956 | 11,279 / 89 |
| [윤곽 안정화만](evidence/03-native/screen/scan-webgpu-2-edges.json) | 220 · 218 | 984,923 | 935,810 | 0 / 0 |
| [혼합·직접·간접·안정화](evidence/03-native/screen/scan-webgpu-2-combined.json) | 218 · 200 | 1,083,005 | 999,892 | 6,427 / 153 |

구조물 혼합판은 2,457,600개 1차 광선을 래스터 후보로 대체해도 후속·가림 광선 수가 거의 같았고 표시 대기는 길어졌다. 사막에서 직접·간접을 함께 켰을 때 세 번째 재생에서 과거 표본이 각각 47,839회, 27,754회 선택됐다. 간접광은 과거 후보가 0인 첫 프레임에서도 기준과 차이가 났다. 광선의 최초 차이 지점은 미확인이다. 시드별 선형 오차, 장기 잔상, 경계 누락은 이 검사만으로 판정할 수 없어 기본 정책에 채택하지 않았다. [사막 근접](evidence/03-native/screen/scan-webgpu-3-base.json)은 WebGPU에서 2,744,000픽셀을 새로 추적했으며 연속 대기는 311 · 216 ms였다.

### M · 정지 관측의 공간 복원

7.68초에 카메라를 고정하고 세 촬영의 9개 영역을 각각 8시드 × 16·256 SPP로 추적했다. 센서의 원래 주소에서 필터 반경 14픽셀까지 포함해 계산하고 해당 영역 중앙만 채점했다. 이 시험의 소요 시간은 전 화면 속도에서 제외한다. WebGL 2의 256 SPP 계산은 표본을 하나씩 누적한다. 세 영역의 합이 90초를 넘을 수 있어 각 영역에서 새 장치 세션과 별도 시간 제한을 사용한다. 같은 촬영을 나눠 실행하면 번들·어댑터·브라우저 일치도 검사한다.

[공간·시간 복원 검산](evidence/03-native/score.mjs)으로 API별 144쌍을 재집계했다. [전체 측정표](evidence/03-native/scores.json)에서 실험별 번들 식별자를 확인할 수 있다. 아래 값은 독립 기준에 대한 선형 RGB 정규화 제곱평균제곱근 오차(NRMSE)의 8시드 중앙값이다. 화살표 앞은 원본, 뒤는 공간 3단 적용값이다.

| 관측 영역 | WebGPU 16 SPP | WebGL 2 16 SPP | WebGPU 256 SPP | WebGL 2 256 SPP |
| --- | ---: | ---: | ---: | ---: |
| 구조물 교량 | 0.58370 → 0.37853 | 0.58371 → 0.37853 | 0.18609 → 0.14095 | 0.18608 → 0.14095 |
| 사막 근접 왼쪽 판 | 0.22309 → 0.12287 | 0.22309 → 0.12287 | 0.05614 → 0.05098 | 0.05614 → 0.05098 |

두 API 모두 16 SPP의 두 지정 영역에서 원본 오차의 80% 이하였다. 전체 9영역에서 평균 밝기 편향의 절댓값은 WebGPU 최대 1.95%, WebGL 2 최대 1.95%였다. 두 장치의 모든 영역에서 256 SPP 복원 오차 중앙값은 원본보다 작았다. 세부 선과 가림, 움직이는 피사체의 보존 여부는 별도 시험이다.

### N · 고정 카메라

카메라를 7.68초에 고정하고 `scanPlayback()`이 보관한 월드에서 프레임 번호만 바꿨다. 각 프레임은 1 SPP와 3회 산란이다. 64장 중 처음 8장을 제외한 56장에서 픽셀별 선형 휘도 표준편차를 RMS로 합산했다. 공간 필터만 적용한 경우를 100%로 두면 시간축 복원 후 교량은 양쪽 모두 23.04%, 왼쪽 판은 양쪽 모두 22.80%였다. 해당 영역의 평균 휘도 변화는 각각 0.47%, 0.14% 이내였다. 두 API × 9영역 × 64장에 새 표본을 사용했다. 각 64장의 키와 표시 RGB 지문은 모두 달랐다. 전체 18개 조합의 휘도 흔들림은 공간 복원만 적용했을 때의 21.4~24.4%였다. 이 시험의 번들은 고정 월드 재사용을 추가한 뒤 별도로 빌드했다. 고정 카메라 시험은 이동 시의 꼬리나 재투영 누락을 판정하지 않는다. 이 검사는 같은 표본의 두 복원 경로를 비교하는 독립 필름 검사다. 상주 화면의 속도나 장기 품질 점수로 사용하지 않는다.

### 184번 제작과 복구

두 장면 모두 `trace.mis.f32.2`에서 별도 필름으로 시작했다. 구조물은 [17타일](evidence/03-native/production/structure-first.json)과 [136타일](evidence/03-native/production/structure-resume.json)을 거쳐 150타일, 사막은 [109타일](evidence/03-native/production/desert-first.json)과 [162타일](evidence/03-native/production/desert-second.json)을 거쳐 189타일을 완성했다. 근접 촬영도 [81타일](evidence/03-native/production/detail-first.json), [128타일](evidence/03-native/production/detail-resume.json), 176타일 순으로 저장했다. 마지막 보고서의 시간은 마지막 실행 구간만 나타낸다. [필름 읽기](../../../../examples/rendering/spatial-scan/gpu-export.mjs)로 원본 방출·직접·간접광, 경로 수, 복원 결과, RGB를 다시 열었다. 모든 픽셀이 256 SPP였고 [무손실 출력 검사](../../../../packages/rendering/tools/offline/native-print.mjs)에서 PNG 디코딩 결과와 제출 RGB가 바이트 단위로 일치했다.

검토와 제작의 룩 비교에서 [사막 검토본](evidence/03-native/before/desert-review-agx.json)이 기본 AgX를 쓰던 오류를 재현했다. 검토도 제작과 동일하게 앰버 −4 EV를 사용하고, 출력 검사에서 잘못된 룩을 거부한다. 실시간의 룩 선택과 독립적이다. 검토 도구 분기 변경 전후의 번들 해시를 분리해 기록한다. 두 장면의 검토본을 다시 실행해 수정 전후 선형 세 층 평균과 관측·광선·가이드 키가 같음을 확인했다. [구조물 검토](evidence/03-native/review/structure.json)는 RGB도 같고 [사막 검토](evidence/03-native/review/desert.json)는 표시 RGB가 달라졌다. 검토와 제작은 같은 룩과 광선 키를 사용한다. 16 SPP에서 구조물은 계산 900회와 제출 225회, 사막은 계산 1,134회와 제출 284회였다.

### 선택 장치

[구조물 Metal](evidence/03-native/metal/structure.json)에서 원시 거리 581개 중 2개가 허용 오차를 넘었다. 원래 면의 평면식을 상위·잔차 두 묶음으로 저장해 장치에서 거리를 재계산했다. 물체·가시성·거리 오차 초과는 빌드와 재맞춤 모두 0개였다. [사막](evidence/03-native/metal/desert.json)과 [D06](evidence/03-native/metal/room.json), [장면 연결 후 재실행](evidence/03-native/metal/room-linked.json)도 같은 검사에 통과했다. 센서 좌표에서 뽑은 제한된 기하 질의이며 알파 재질과 전체 프레임의 조명 판정은 포함하지 않는다.

저장소 루트에서 실행한다. 한 번에 한 장치 검사만 허용한다. 마지막 두 명령은 `artifacts/pt-native`가 비어 있는 최초 실행용이다. 검산기는 문서에 봉인된 `stratified`를 우선한다. 로컬에서 재생성한 경우 두 `sealed.json`의 내용도 대조한다. 기존 실행을 검증할 때는 같은 입력 디렉터리와 새 결과 경로에 `check`를 쓴다. `wait`는 두 반쪽의 모든 파일이 완성될 때까지 기다린다. 분할 오차가 기준을 넘으면 최종 경로로 게시하지 않는다.

```sh
set -e
p=docs/features/rendering/offline-path-tracing
t=packages/rendering/tools/offline
s=examples/rendering/spatial-scan
r=artifacts/pt-release
node "$p/fixtures/02/check-native.mjs"
node "$p/evidence/03-native/verify.mjs"
node "$p/evidence/03-native/score.mjs" | cmp - "$p/evidence/03-native/scores.json"
shasum -a 256 -c "$p/evidence/03-native/sources.sha256"
shasum -a 256 -c "$p/evidence/03-native/stratified/sources.sha256"
shasum -a 256 -c "$p/evidence/03-native/stratified/estimates.sha256"
node_modules/.bin/vite build --config "$s/vite.config.ts" --outDir "$PWD/$r/scan"
node_modules/.bin/vite build --config packages/editor/vite.config.ts --outDir "$PWD/$r/editor"
for api in webgpu webgl2; do
  for id in 1 2; do
    for host in scan editor; do
      node --import tsx "$t/native-screen.mjs" "$r" "$api" "$id" base "$host"
    done
  done
done
node --import tsx "$t/native-screen.mjs" "$r" webgpu 3 base
for mode in measured hybrid; do
  node --import tsx "$t/native-screen.mjs" "$r" webgpu 1 "$mode"
done
for mode in measured direct indirect both edges combined; do
  node --import tsx "$t/native-screen.mjs" "$r" webgpu 2 "$mode"
done
node "$t/compare-native.mjs" "$r"
for shot in structure desert; do
  node --import tsx "$t/trace.mjs" "$r/exports" webgpu "$shot" partition original 1
  node --import tsx "$t/trace.mjs" "$r/exports" webgpu "$shot" print original 16 184 1
  node "$t/native-print.mjs" "$r/exports" "$shot" webgpu 184 16
  node --import tsx "$t/trace-sequence.mjs" "$r/exports" "$shot" webgpu 16 184 185
  node "$t/native-print.mjs" "$r/exports" "$shot" webgpu 184 256
done
node --import tsx "$t/trace.mjs" "$r/exports" webgpu detail print original 16 184 1
node "$t/native-print.mjs" "$r/exports" detail webgpu 184 16
# 근접 촬영은 한 구간씩 실행한다. paused가 true이면 전진한 경로 수를 확인하고 같은 명령을 반복한다.
node --import tsx "$t/trace.mjs" "$r/exports" webgpu detail export original 256 184 1
# 확정된 프레임에만 실행한다.
node "$t/native-print.mjs" "$r/exports" detail webgpu 184 256
node --import tsx "$t/metal/probe.mjs" structure "$r/metal"
for api in webgpu webgl2; do
  for shot in structure desert detail; do
    for spp in 16 256; do
      node --import tsx "$t/trace.mjs" "$r/metrics" "$api" "$shot" metrics original "$spp"
    done
  done
done
for api in webgpu webgl2; do
  for zone in wall ring bridge; do
    node --import tsx "$t/trace.mjs" "$r/metrics" "$api" structure flicker original 1 0 64 "$zone"
  done
  for zone in shoulder sand front; do
    node --import tsx "$t/trace.mjs" "$r/metrics" "$api" desert flicker original 1 0 64 "$zone"
  done
  for zone in left right seam; do
    node --import tsx "$t/trace.mjs" "$r/metrics" "$api" detail flicker original 1 0 64 "$zone"
  done
done
node --import tsx "$t/trace.mjs" "$r/metrics" webgpu room room original 256
for mode in red white closed; do
  node --import tsx "$t/trace.mjs" "$r/metrics" webgl2 room room original 256 -1 1 "$mode"
done
for api in webgpu webgl2; do
  node "$t/trace-room-score.mjs" "$r/metrics"/"$api".room.room*.json
done
node "$p/evidence/03-native/score.mjs" "$r/metrics"
node "$t/oracle/native.mjs" artifacts/pt-native/oracle artifacts/pt-native/stratified produce
node "$t/trace-metrics.mjs"
cmp "$p/evidence/03-native/stratified/sealed.json" artifacts/pt-native/stratified/sealed.json
```

### 회귀 및 인수 상태

`node --import tsx --test --test-concurrency=2 packages/rendering/tests/*.test.ts examples/rendering/spatial-scan/*.test.ts examples/rendering/spatial-scan/gpu-export.test.mjs packages/rendering/tools/offline/metal/host.test.mjs`로 렌더링 패키지, 예제와 저장 도구를 함께 검사한다. Node 22.16에서 X03의 첫 대기 중 실패 메시지 자동 생성이 이벤트 루프를 막았다. 폴링의 단언에 설명을 지정해 조건과 제한 시간을 유지했다. 별도 Node 24.24에서는 X03이 통과했으나 해당 실행 파일 옆에 Node-API 헤더가 없어 CPU 네이티브 시험 4개를 실행할 수 없었다. 최종 Node 22.16.0 실행에서 **1,055개 통과, 실패·생략 0개**를 확인했다. 로컬 헤더가 있는 Node 24.18.0에서도 X03과 네이티브 시험 4개가 통과했다. 캡처 도구에서 조작 확인 중 창을 축소하던 동작을 제거한 후 추적·예제·Metal 호스트 시험 88개를 다시 실행해 통과했다.

[기존 래스터 예제의 원본 크기 회귀](evidence/03-native/raster.json)는 두 API × 두 장면에서 성공했다. `node --import tsx examples/rendering/spatial-scan/capture.mjs webgpu artifacts/pt-release/raster http://127.0.0.1:5195/ full 1`의 API와 장면 번호를 바꿔 한 번에 하나씩 실행했다. 처음, 한 단계 이동, 신호 끄기 세 PNG의 SHA-256과 RGB 차이 합이 12를 넘는 픽셀 수를 보관했다. 이동과 끄기를 각각 원복하자 픽셀 차이가 사라졌다. 래스터 회귀는 GPU 경로 추적의 성능 집계와 분리한다.

`npm run test:reference` 21개, `npm run build:core`, 렌더링·예제 타입 검사, 두 Vite 빌드, 공개 CLI의 `tracing#present` 조회와 가이드 검색, 구판 장치 기록 29건의 검산을 통과했다. [D06 재검사](evidence/03-native/d06-verify.txt)는 `reference.json` 불일치로 실패했다. [두 런타임에서 입력 대조](evidence/03-native/d06-probe.json) 결과 저장 PNG와 광량은 같고 차이는 세 조건의 `scene` 해시로 한정됐다. [기존 해시 차이 분석](evidence/01/d06.ko.md)을 보존했으며 기대 파일을 다시 쓰지 않았다. 과거 저해상도 독립 기준은 새 관측을 채점할 때 사용하지 않는다.

독립 f64 적분의 관측은 7.68초다. 184번 필름과 구분한다. [구조물](evidence/03-native/stratified/structure.input.json) 4,323픽셀에서 [두 시드](evidence/03-native/stratified/estimates.sha256)를 각 8,192 SPP로 적분했다. 두 표본 집합 사이의 정규화 오차와 절대 편향은 벽 0.00252 · 0.0000044, 고리 0.00085 · 0.000064, 다리 0.01641 · 0.00166으로 분할 허용치 0.03 · 0.005 이내였다. 이는 기준 자체의 안정성 점검이다. [독립 기준](evidence/03-native/stratified/sealed.json)에 세 촬영의 9영역과 D06 마스크를 봉인했다. 모든 영역에서 분할 허용치와 소스·입력 해시, 픽셀 주소, 표본 수를 확인했다.

[GPU 확산광 대조](../../../../packages/rendering/tools/offline/trace-room-score.mjs)는 D06의 기존 128×72 과학용 대조군에서 같은 78픽셀을 선택한다. 제품 화면과 성능 집계에서 제외한다. 붉은 벽·흰 벽·채광창 닫힘을 각각 8시드 × 256 SPP로 측정했다. 표에서 간접광은 붉은 벽과 흰 벽의 간접광 R/G 차이의 95% 신뢰구간 하한이다. 두 장치 모두 양수였다. 기준기의 기존 JSON 직렬화 검사와 별도로 계산했다.

| API | 붉은 벽 NRMSE 중앙값 | 평균 밝기 편향 | 간접광 하한 | 창 닫힘 최대 광량 |
| --- | ---: | ---: | ---: | ---: |
| [WebGPU](evidence/03-native/metrics/webgpu.room.room.128.72.256.-1.1.all.1306.json) | 0.045468 | +0.000686 | 0.08231 | 0 |
| WebGL 2 [붉은 벽](evidence/03-native/metrics/webgl2.room.room.128.72.256.-1.1.red.1306.json) · [흰 벽](evidence/03-native/metrics/webgl2.room.room.128.72.256.-1.1.white.1306.json) · [닫힘](evidence/03-native/metrics/webgl2.room.room.128.72.256.-1.1.closed.1306.json) | 0.045469 | +0.000687 | 0.08232 | 0 |

아래는 과거 센서와 구판 실행의 보존 기록이다. 현재 제품 경로에서는 FHD 미만의 과거 예시 명령과 결과물을 사용할 수 없다.

<a id="unified"></a>
## 03 Ultra · P5~P8 · 2026-12-29

[진행 상태](progress.ko.md) · [사용 가이드](../../../guides/rendering/tracing.ko.md) · [원본 해상도 사막 184번](evidence/03-unified/desert-184-full.png) · [검산기](evidence/03-unified/verify.mjs) · [기존 CPU와 래스터](#baseline)

**에디터와 독립 실행본에서 같은 장면을 멈추고 GPU 출력을 바꿀 수 있다.** [두 장면](../../../../examples/rendering/spatial-scan/offline.ts)이 고정한 월드·재질·카메라를 [예제 정책](../../../../examples/rendering/spatial-scan/trace-policy.ts)과 [실행 세션](../../../../packages/rendering/src/tracing/runtime.ts)에 넘긴다. 재생 중에는 1 SPP, 검토에는 16 SPP, 제작에는 셔터 시점당 256 SPP를 사용한다. 이력 길이와 표본 수를 더하지 않는다. 이번 실기 기록은 아래의 스틸·영역·구간에 한정된다. 두 편의 제작 영상과 관객 시험은 남아 있다.

![WebGPU 검은 사막 184번 프레임, 1939×811, 실제 256 SPP](evidence/03-unified/desert-184-full.png)

[거대 구조물](evidence/03-unified/structure-184-320.png) · [검은 사막 축소](evidence/03-unified/desert-184.png) · [외장판 근접](evidence/03-unified/detail-184.png)은 각각 320×480, 576×240, 240×336이다. [처음 저장한 구조물](evidence/03-unified/structure-184.png)은 160×240이다. 모두 184/24초와 시드 1306에서 렌더한 256 SPP다. 평가는 선형 광량을 사용한다. 화면은 구조물에 AgX, 사막에 예제의 황갈색 표시 변환을 적용했다. 확대하면 사막의 단색 하늘과 부유체의 각진 외곽이 남아 있다. 이번 작업은 같은 원본으로 빛과 복원을 비교하도록 유지했다.

### P5 · 선언과 호스트

```ts
import { render } from '@everlight/rendering'
import * as offline from '@everlight/rendering/offline'
import * as tracing from '@everlight/rendering/tracing'
import { scanFrame } from './examples/rendering/spatial-scan/offline'
import { scanTracePolicy } from './examples/rendering/spatial-scan/trace-policy'

const review = scanTracePolicy(16)
const live = tracing.interactive(review)
const master = render.define('scan.final', review,
  render.override(offline.pathSamples({ spp: 256, seed: 1306 })))
const raw = render.define('scan.raw', master, render.remove('output.spatial', 'feature'))

async function compare(device: tracing.Session, shot: 0 | 1) {
  const frame = scanFrame(shot, { frame: 184, size: shot ? [192, 80] : [128, 192] })
  const plan = (doc: typeof review) => tracing.prepare(frame, doc, { device })
  const view = tracing.view('camera')
  const store = offline.memoryFilmStore()
  const preview = await tracing.run(plan(live), { view })
  const proof = await tracing.run(plan(review), { store })
  const final = await tracing.run(plan(master), { store, resume: true })
  const original = await tracing.run(plan(raw), { store, resume: true })
  return { preview, proof, final, original }
}
```

- [출력 역할](../../../../packages/rendering/src/tracing/policy.ts)은 기존 `render.defineFeature`로 정의한다. `render.compose`로 묶은 추적·광원 그룹에 GPU 필름과 복원 역할을 조립한다. [제안서 §5.5](../offline-path-tracing.ko.md#policies)도 같은 공개 함수로 왕복과 의존 순서를 검산한다. CPU v1의 f64 저장본과 GPU v2의 f32 보정 합은 분리한다.
- [계획 검사](../../../../packages/rendering/src/tracing/execution.ts)는 `tracing.execution(plan)`을 기존 렌더 문서로 돌려준다. `render.compile`과 `render.inspect`로 장면 버퍼나 텍스처, 가이드와 표본, 시간 처리와 공간 패스의 읽기·쓰기 관계를 확인한다. 여기서 host는 전용 장치 드라이버와 읽기 작업을 묶는 경계다. 이 검사는 실제 장치 제출과 구분한다.
- 장치 수명은 호스트가 관리한다. 세션은 장치별 작업을 직렬화하고 메시를 재사용한다. 같은 이름으로 만든 뷰도 이력과 취소 세대가 다르다. 원시 키에는 장치·산술 판·표본열·산란·관측·영역을 넣는다. 노출과 복원, 이전 프레임은 별도로 추적한다. 16→256 재개 시 경로 번호 16부터 진행한다. 저장한 원본의 표시만 바꾸면 가이드는 다시 계산할 수 있고 추가 광량 경로는 0개다.
- [공통 워커](../../../../examples/rendering/spatial-scan/trace.worker.ts)는 전용 장치와 세션을 연다. 브라우저 저장소는 메모리다. [파일 호스트](../../../../packages/rendering/tools/offline/trace-store.mjs)는 다른 프로세스로 넘어갈 때도 필름 키·타일 주소·개수·SHA-256을 검증한다. 완료한 제작 프레임을 게시한 뒤 임시 타일만 정리한다. 검토용 16 SPP는 별도로 보존한다.

### P6 · 두 그래픽 API에서 실행한 경로

[형상 준비](../../../../packages/rendering/src/tracing/packing/index.ts)가 기존 변위와 교차면을 읽고 메시와 배치의 BVH를 만든다. [공통 커널](../../../../packages/rendering/src/tracing/kernel/index.ts)이 중앙 광선, 적중점 재질·피복, 직접 조명과 BSDF의 다중 중요도 표본 추출, 반사를 계산한다. [장치 코드](../../../../packages/rendering/src/tracing/device.ts)는 WebGPU에서 8×8 스레드 그룹, WebGL 2에서 네 개의 RGBA32F 색상 출력을 사용한다. [필름](../../../../packages/rendering/src/tracing/film.ts)은 방출 E·직접 D·간접 I, 두 휘도 모멘트, 보정 합과 개수를 저장한다. GPU가 반환한 묶음 사이의 합산과 체크포인트는 호스트가 담당한다.

| 같은 대조용 방, 64×36, 16 SPP | CPU 대비 선형 RGB 상대 L2 | 중앙 ID 차이 | GPU 공간 필터와 CPU 필터의 상대 L2 |
| --- | ---: | ---: | ---: |
| WebGPU | 0.00464 | 0 / 2,304 | 1.10×10⁻⁷ |
| WebGL 2 | 0.00450 | 0 / 2,304 | 1.11×10⁻⁷ |

초기 WebGL 2 실행에서는 여러 경로를 한 드로에 넣은 뒤 셰이더 연결 및 프레임버퍼 오류를 관측했다. 드로당 한 경로로 제한하고 읽기 실패를 검사하자 위 시험이 통과했다. 장치 내부 원인은 확정하지 않았다. WebGPU는 한 번에 최대 8개까지 묶는다. WebGPU와 WebGL 2의 D06은 각각 붉은 벽·흰 벽·차폐 3조건 × 8개 시드에서 78픽셀과 256 SPP로 직접광·간접광 변화·차폐 기준을 통과했다. WebGL 2는 90초 제한을 지키기 위해 조건별로 분리하고 같은 번들과 장치의 결과를 묶어 채점했다. [장치 기록](evidence/03-unified/receipts.json)에 브라우저·어댑터·번들 지문과 결과를 보존한다.

### P7 · 원본 위에서 복원만 비교하기

[공간 필터](../../../../packages/rendering/src/tracing/denoise/pass.ts)는 렌더 기능과 이미지 패스로 선언한다. 두 API가 간격 1·2·4 px로 D와 I를 복원한다. 직접 보이는 E는 그대로 둔다. [시간축 처리](../../../../packages/rendering/src/tracing/denoise/temporal.ts)는 CPU에서 이전 카메라로 재투영하고 거리·법선·인스턴스·재질과 변화 마스크를 검사한다. 현재는 변형이나 배치가 바뀌어 대응을 보장할 수 없으면 이력을 폐기한다.

| WebGPU, 고정 영역 | 16 SPP 원본 → 복원 NRMSE | 256 SPP 원본 → 복원 NRMSE | 1 SPP 공간만 → 시간 포함 깜빡임 RMS | 평균 휘도 변화 |
| --- | ---: | ---: | ---: | ---: |
| 구조물 교량 | 0.7090 → 0.4363 | 0.1912 → 0.1208 | 11.5991 → 2.5973 | +0.78% |
| 사막 근접 왼쪽 판 | 0.2225 → 0.1317 | 0.0563 → 0.0562 | 14.8583 → 3.2133 | −0.03% |

[공간 비교 144건](evidence/03-unified/spatial.json)은 기존 고표본 기준의 9개 영역 × 2개 표본 수 × 8개 시드다. 실제 원본 크기의 카메라를 쓰고 주변을 포함한 타일 안쪽만 채점했다. 최대 절대 평균 편향은 0.97% 이하다. 시간 비교는 두 영역에서 64프레임 중 처음 8장을 제외한다. 교량의 첫 버전은 13.74 → 13.60으로 거의 변하지 않았다. 첫 광선의 표본 위치를 고정해도 분산에 민감한 필터를 누적 평균에 적용하면 밝기가 13.81% 증가했다. 정지 시 각 공간 복원본을 한 번씩 평균하고 이동용 모멘트는 따로 유지해 위 결과를 얻었다. 매 프레임 조명·산란 표본을 새로 계산한다.

### P8 · 편집과 출력

[비교 화면](../../../../examples/rendering/spatial-scan/print-view.tsx)은 두 호스트에서 같은 코드를 쓴다. 1 SPP → 16 SPP → 원본과 복원 전환 → 세로 가중치 또는 반경 편집 → 원복 → 1 SPP 순으로 관측·필름 키를 비교했다. [실기 재개 시험](../../../../packages/rendering/tools/offline/trace-contract.mjs)은 두 장면과 두 장치 조합에서 새 뷰, 형제 뷰 원복, 역순 탐색, 정책 교체 시 BVH 생성·업로드 0회, 표시 변경 시 추가 경로 0개, 16→32 취소 후 64 재개와 일괄 64의 원시 결과 일치를 확인했다.

구조물 원본 184번은 96타일 중 7타일에서 일시정지했다. 축소 320×480은 7타일을 재사용해 12타일, 39,321,600경로를 완성했다. 사막 원본 184번은 첫 작업에서 70/112타일과 279,314,432경로를 확정했다. 다음 작업은 이를 다시 읽고 402,567,424경로를 채웠다. [셔터 보조 시험](../../../../examples/rendering/spatial-scan/trace-shutter.ts)은 16×24 구조물과 48×20 사막에서 각각 0번·184번·184번 컷을 검사했다. 시점당 256 SPP로 일반 4시점, 첫 프레임과 컷에서는 경계 안쪽 2시점의 가중치를 정규화했다. 중앙 깊이와 ID용 관측을 제작 SPP에 포함하지 않는다. [게시 도구](../../../../examples/rendering/spatial-scan/gpu-export.mjs)는 288개 프레임이 모두 검증돼야 무손실 영상과 무음 PCM을 게시한다. 합성 12×8 시험에서 288장의 재디코딩과 PCM 비교를 확인했다.

**한계.** 두 API의 실제 추적과 공간 필터를 검증했다. 전송 커널은 전용 장치 코드로 제출하고 공간 필터에 기존 렌더 패스와 셰이더 연결기를 사용한다. 전용 장치 내부 임시 자원의 개별 추적과 GPU 상주 누적, 일반 텍스처·변위 뒤 재질 덧씌우기, 변형 메시의 정밀 재투영은 남아 있다. 정지 구간 수치로 이동 중 잔상이나 마모의 시각 품질을 판정할 수 없다. 182~185번 1 SPP의 초기 WebGPU 실행은 첫 프레임 이후 구조물 128×192에서 105~123 ms, 사막 192×80에서 38~60 ms였다. 계획 준비·화면 게시를 제외한 `stats.totalMs`다. 원본 해상도 실시간 성능은 입증하지 않았다.

### 재현 절차

Node v22.16.0, FFmpeg 8.0.1, Chrome 159.0.8154.113, Apple M1 Max에서 실행했다. 증거는 작업 중 실행한 각 번들 지문별로 구분한다. GPU 작업은 장치 잠금과 90초 제한을 적용한다. 아래 장치 명령은 저장소 루트에서 한 번에 하나씩 실행한다.

```sh
p=docs/features/rendering/offline-path-tracing
t=packages/rendering/tools/offline
s=examples/rendering/spatial-scan
v=artifacts/unified-tracing
node "$p/evidence/03-unified/verify.mjs"
node --import tsx "$t/trace.mjs" "$v" webgl2 room check 64x36 16
node --import tsx "$t/trace.mjs" "$v" webgpu room room original 256
node "$t/trace-room-score.mjs" "$v"/webgpu.room.room*.json
for variant in red white closed; do
  node --import tsx "$t/trace.mjs" "$v" webgl2 room room original 256 -1 1 "$variant" || break
done
node "$t/trace-room-score.mjs" "$v"/webgl2.room.room*.json
node --import tsx "$t/trace.mjs" "$v" webgpu structure contract 16x24 64 182 1
node --import tsx "$t/trace.mjs" "$v" webgpu desert contract 48x20 64 182 1
node --import tsx "$t/trace.mjs" "$v" webgpu structure metrics original 16
node --import tsx "$t/trace.mjs" "$v" webgpu structure metrics original 256 -1 1 bridge
node --import tsx "$t/trace.mjs" "$v" webgpu structure flicker original 1 0 64 bridge
node --import tsx "$t/trace.mjs" "$v" webgpu detail flicker original 1 0 64 left
node --import tsx "$t/trace.mjs" "$v" webgpu desert shutter 48x20 256
node --import tsx "$t/trace.mjs" "$v" webgpu structure shutter 16x24 256
node_modules/.bin/vite build --config "$s/vite.config.ts" --outDir "$PWD/$v/scan"
node_modules/.bin/vite build --config packages/editor/vite.config.ts --outDir "$PWD/$v/editor"
node --import tsx "$t/trace-ui.mjs" "$v" scan webgpu 1
node --import tsx "$t/trace-ui.mjs" "$v" scan webgpu 2
node --import tsx "$t/trace-ui.mjs" "$v" editor webgpu 1
node --import tsx "$t/trace-ui.mjs" "$v" editor webgpu 2
node "$t/trace-sequence.mjs" "$v" desert webgpu 3 184 185
node "$s/gpu-export.mjs" status "$v" desert webgpu 1939 811 256
```

나머지 영역과 장치 입력은 [공간 비교](evidence/03-unified/spatial.json)의 `source`와 [장치 기록](evidence/03-unified/receipts.json)의 `options`에서 확인한다. `trace-sequence.mjs DIR SHOT API SLICES FIRST END`는 끝 번호를 제외한다. 범위를 생략하면 0~287번에서 빠진 프레임부터 진행하고 모두 있을 때 영상을 검산한다. 작업 횟수 기본값은 1이다. 완전히 확정한 타일이 늘어난 경우에만 다음 작업을 허용한다. 오류·시간 초과·잠금 실패에는 중단한다. 대용량 원본과 재개 파일은 로컬 `artifacts/unified-tracing`에 있고 저장소 증거에는 지문과 결과 PNG만 보존한다.

<a id="baseline"></a>
## 한 장면을 미리 보고 CPU로 촬영하기

**03 Ultra · 2026-12-29 · P0~P4 통합 검증 · 관객 검토 별도**

이 기록의 실시간 장치는 래스터를 실행하고, 광선 경로는 CPU가 추적한다. 두 시퀀스는 16 SPP 검토본이다. [Everlight Unified Path Tracing](../offline-path-tracing.ko.md)의 [P5~P8](development.ko.md#p5)의 GPU 추적·공통 디노이징과 256 SPP 영상은 아래 결과에 포함되지 않는다.

[설계와 수치 기준](contract.ko.md#accept) · [진행 기록](progress.ko.md) · [첫 통합 기록](evidence/03/checks.txt) · [재현 절차](evidence/03-resume/reproduce.sh) · [새 수치 검산](evidence/03-resume/verify-core.mjs)

[거대 구조물과 검은 사막](../../../../examples/rendering/spatial-scan/offline.ts)은 같은 마모 함수 `erode`와 파동 함수 `sweep`를 쓴다. 사막에서 해를 반대편으로 옮기면 한쪽 어깨가 밝아지고 다른 쪽이 어두워진다. 틈의 발광을 끄거나 차폐판을 넣으면 모래가 받는 간접광이 줄어든다. 이 차이는 노출과 블룸을 적용하기 전의 [광량](evidence/03-resume/radiance-review.json)에서 확인했다. 아래에서는 같은 원본에 표본 수, 실행기, 표시 방식을 각각 바꿔 본다.

## 직접 써 보기

저장소 루트에서 `node_modules/.bin/vite -c examples/rendering/spatial-scan/vite.config.ts`를 실행한다. [부유체 근접 화면](http://127.0.0.1:5191/?quality=path&view=2&detail=1&spp=1) 또는 [구조물](http://127.0.0.1:5191/?quality=path&view=1&spp=1)을 연다. 에디터에서는 `?sample=spatial-scan&quality=path&view=2&detail=1&spp=1`을 쓴다. 기존 재생 화면에서도 **패스 트레이싱 비교**를 선택할 수 있다. 기존 재생 모드의 F와 비교 화면의 F는 별도 기능이다.

1. 비교 화면에서 **해 반전**을 누른다. 사막에서는 양쪽 어깨를, 구조물에서는 교량과 벽을 본다. **먼지**와 **마모 깊이 0**을 각각 바꿔 색과 실루엣을 구별한다.
2. **F**로 같은 관측을 CPU 워커에 보낸다. 경로 수는 픽셀당 목표 표본 수다. 완성 전에는 마지막 CPU 화면을 유지한다. 다른 관측을 선택하면 이전 워커를 종료한다.
3. CPU 표시 노출을 0에서 −4 EV로 옮겨 밝은 사막의 판과 모래를 본다. 사막의 **따뜻한 발광**은 발광 층에서 따뜻한 성분을 분리해 대비와 강도를 높인다. **안개**는 중앙 광선의 거리로 대기색을 합성한다. 두 조작 모두 같은 워커 안의 선형 필름을 다시 표시하며 조명과 산란은 바꾸지 않는다. **F**로 실시간에 돌아가고 **R**로 장면 조작과 노출 보정을 초기화한다. `api=webgpu` 또는 `api=webgl2`를 명시하면 해당 장치의 오류를 드러낸다.
4. 실시간 화면에서 **스캔 끄기**로 파동과 원래 표면을 비교한다. 반경 64 → 80 → 64 m 또는 세로 가중치 0.66 → 1 → 0.66을 선택한다. 7.68초에서 각 파면은 40.96 → 51.2 → 40.96 m, 104.727… → 69.12 → 104.727… m를 지난다.

### 고정 카메라에서 하나씩 바꾸기

[열 장의 촬영 기록](evidence/03-resume/edits.json)은 7.68초, 핀홀, 시드 1306, 64 SPP다. 구조물은 1024×1536, 사막은 1939×811, 부유체 근접은 950×1330이다. [촬영 도구](../../../../packages/rendering/tools/offline/edit-plates.mjs)가 각 원본에서 설정 하나만 바꿨다. 표의 색 변화는 구조물 0 EV와 사막 −4 EV에서 RGB 코드 하나 이상이 달라진 픽셀 수다. 거리와 법선은 각 픽셀의 중심을 지나는 광선으로 따로 비교했다.

| 촬영과 변경 | 색 변화 | 첫 물체 변경 | 거리 변화 | 법선 변화 |
| --- | ---: | ---: | ---: | ---: |
| 근접 해의 X 방향 반전 | 558,303 | 0 | 0 | 0 |
| 근접 먼지 0.18 → 0.60 | 181,116 | 0 | 0 | 0 |
| 근접 마모 4 mm → 0 mm | 79,231 | 198 | 70,333 | 131,839 |
| 근접 틈 발광 6,500 → 0 | 246,151 | 0 | 0 | 0 |
| 근접 원복 | 0 | 0 | 0 | 0 |
| 구조물 스캔 끄기 | 1,552,313 | 66,002 | 66,002 | 55,484 |
| 사막 스캔 끄기 | 355,530 | 1,491 | 1,491 | 1,491 |

- 어깨의 좌우 평균 선형 휘도는 75.11과 214.46에서 752.92와 63.53으로 달라졌다. 마모 깊이를 0으로 줄였을 때만 부유체의 삼각형이 바뀌었다. 마모가 없더라도 모서리의 도막과 노출 금속을 정하는 무늬는 남는다. 거리 변화에는 경사면과 가림 경계의 영향이 있으므로 그 최댓값을 마모 깊이로 해석할 수 없다.
- [첫 검사](evidence/03-resume/edits-initial.json)에서 스캔을 꺼도 관측 ID가 같아야 한다고 가정했다가 구조물에서 실패했다. 고리와 눈금의 알파도 세기 입력을 읽으므로 같은 삼각형이 남아 있어도 뒤의 표면이 드러난다. 수정한 검사는 분할 결과의 일치, ID와 거리의 변화, 고리와 지표 파면 영역의 발광 휘도 133.15 → 0과 50.00 → 0을 각각 요구한다. 근접 틈 발광은 컴파일된 재질의 상수다. 0으로 바꾸면 생성한 프로그램의 지문도 바뀐다.
- [유지된 조명](evidence/03-resume/stable-lights.json)은 [광선 표본](../../../../packages/rendering/tools/offline/stable-lights.mjs)으로 확인했다. 한 픽셀에서 1,800을 55번, 5,500을 18번 합친 값은 같다. 평균 밝기로 광원을 구분하면 잘못 셀 수 있다. 같은 물체와 표면이 보이는 픽셀에서 같은 표본 번호의 방출 RGB가 둘 다 선언값에 맞고 전후가 정확히 같은지 확인했다. 통로 조명 1,837픽셀에서 101,592개, 구조물 중심 558픽셀에서 29,761개, 부유체 틈 1,013픽셀에서 57,412개가 일치했다.
- `recovery` 단계가 만드는 [비교 화면](evidence/03-resume/inspect-edits.mjs) `compare.html`에는 PNG를 그대로 넣었다. 부유체의 마모는 크기를 키워 판 모서리에서 확인한다. 사막 두 화면 모두 따뜻한 발광을 적용한 인화본을 보여 준다. 표시 보정은 위 표와 [선형 광량 검산](evidence/03-resume/radiance-review.json)에 반영하지 않는다.

[공개 CLI의 16 SPP 스틸](evidence/03-resume/stills.json)은 별도 [파일 검사](../../../../packages/rendering/tools/offline/published-stills.mjs)를 거쳤다. `verifyFilm`으로 세 장의 게시를 다시 열고, 아홉 비교 영역의 6,690픽셀에서 방출·직접·간접광의 RGB를 순서대로 읽었다. 1306번 시드로 영역만 따로 추적한 16 SPP 자료와 바이트가 같았다. 전체 화면의 중심 물체·거리·법선은 64 SPP와 같았다. [이전 게시](evidence/03-resume/clips/legacy-stills.json)의 30개 데이터 파일과 세 PNG도 새 게시의 각 파일과 같았다. 식별 규약이 바뀌었으므로 이전 체크포인트를 새 누적에 연결할 수는 없다.

### 렌더러와 표본 수만 바꾸기

아래 예는 루트에서 `node --import tsx --input-type=module`의 표준 입력으로 실행할 수 있다. 임의의 `RenderScene`에는 `freezeFrame(scene, { time: 7.68, size: [48, 20] })`을 쓴다. 실시간 출력은 기존 호스트가 소비할 장면을 돌려준다. [비교 화면](../../../../examples/rendering/spatial-scan/print-view.tsx)이 `renderer.view`에 이 장면을 전달하고 `view.render`에 동일한 시각을 넣는다.

```js
import assert from 'node:assert/strict'
import { render } from '@everlight/rendering'
import {
  output, realtime, pathTrace, pathSamples, memoryFilmStore, deliver,
} from '@everlight/rendering/offline'
import { scanFrame } from './examples/rendering/spatial-scan/offline.ts'

const frame = scanFrame(1, { time: 7.68, size: [48, 20], radius: 64, travel: 0 })
const preview = await output(frame, realtime())
const draft = pathTrace(16, 1306)
const final = render.define('print', draft,
  render.override(pathSamples({ spp: 64, seed: 1306 })))
const checkpoint = memoryFilmStore()
await output(frame, draft, { checkpoint })
const { film, viewKey } = await output(frame, final, { checkpoint, resume: true })
assert.equal(preview.viewKey, viewKey)
assert.equal(film.paths, 48 * 20 * (64 - 16))
const dimmer = deliver(film, 1 / 2048)
console.log({ viewKey, newPaths: film.paths, bytes: dimmer.rgb.length })
```

`pathTrace`는 [가시성·광수송·표본·기록 네 역할](../../../../packages/rendering/src/offline/policy.ts)을 기존 `render.compose`와 `render.define`으로 묶는다. 재조합한 출력 문서는 `render.serialize / parse`로 저장하고 다시 읽을 수 있다. 역할의 누락, 중복, 버전 불일치와 화면 밖 형상 제거는 실행 전에 거부한다. CPU의 빛 전달은 표면 MIS다. [제작 예제의 표본 정책](../../../../examples/rendering/spatial-scan/sampling.ts)은 하늘·분석 광원·발광 삼각형에 각각 1·6·1의 상대 가중치를 준다. 같은 광원을 BSDF로 맞혔을 때도 선택 확률을 적용한다. 광원 수와 장면 이름을 호출부에서 검사할 필요가 없다.

아래 예는 위 코드에 이어 선택한 Node 실행기와 브라우저에서도 쓰는 실행기에 **같은 출력 문서**를 전달한다. 8개 작업자의 CPU 경로에는 로컬 C++20 컴파일러와 Node-API 헤더가 필요하다. 컴파일과 메모리 수명은 파일 호스트가 소유한다.

```js
import { nativeExecutor } from '@everlight/rendering/offline/node'
import { scanPolicy } from './examples/rendering/spatial-scan/sampling.ts'

const policy = scanPolicy(4, 1306)
const cpu = nativeExecutor({ workers: 8 })
try {
  const portable = await output(frame, policy)
  const production = await cpu.output(frame, policy)
  assert.equal(portable.viewKey, production.viewKey)
  assert.equal(production.viewKey, preview.viewKey)
  assert.equal(production.film.paths, 48 * 20 * 4)
  console.log(production.report.cut, production.report.workers)
} finally {
  cpu.close()
}
```

[선택 실행기](../../../../packages/rendering/src/offline/native/index.ts)는 지원하는 재질·필드 연산을 C++로 낮추고, 같은 교차면을 메시와 인스턴스 단위의 BVH에서 찾는다. 방향광·하늘·발광면과 두 장면의 절차적 재질을 지원한다. 이 경로에서 처리할 수 없는 광원과 텍스처 등은 실행 전에 거부한다. 기본 TypeScript 실행기는 별도로 사용할 수 있다. [두 실행기 교차 검사](evidence/03-resume/cross.json)는 경로별 수치 차이를 재며 실행기 사이에 체크포인트를 공유하지 않는다.

### 스틸과 영상 파일

출력 폴더는 작업마다 새로 지정한다. [제작 실행기](../../../../examples/rendering/spatial-scan/offline-export.ts)의 `still`은 PNG와 선형 층을, `sequence`는 선형 층·프레임·무음 PCM과 제작 기록을 남긴다. `--mux`는 FFmpeg로 영상을 묶는다. `--samples`는 셔터 시점 수, `--spp`는 각 시점의 픽셀당 경로 수다. 첫 프레임과 컷은 노출 창을 줄인다.

```sh
out="$(mktemp -d)"
cli=examples/rendering/spatial-scan/offline-export.ts
node --import tsx "$cli" still detail "$out" --size 150x210 --spp 1 --checkpoint
node --import tsx "$cli" still detail "$out" --size 150x210 --spp 4 --resume
node --import tsx "$cli" sequence both "$out" --frames 2 --size 40x30 --samples 4 --spp 1 --mux
node --import tsx "$cli" sequence both "$out" --frames 2 --size 40x30 --samples 4 --spp 1 --mux --resume
```

`--size`를 생략하면 [고정 촬영 규격](fixtures/02/shots.json)을 쓴다. 스틸은 7.68초, 이동량 0이다. 시퀀스는 n/24초에 사인 곡선을 따라 카메라가 움직인다. 7.68초는 정수 프레임에 속하지 않는다. `--start 184 --frames 1 --samples 4 --cuts 184`로 컷에서의 노출 창을 확인할 수 있다. `--focus 25.610604698442053`는 센서 높이 24 mm의 얇은 렌즈를 켠다. 기본 촬영은 핀홀이다.

```sh
# 별도의 빈 출력 폴더를 사용한다.
out="$(mktemp -d)"
cli=examples/rendering/spatial-scan/offline-export.ts
node --import tsx "$cli" still detail "$out" --native --spp 16 --checkpoint
node --import tsx "$cli" still detail "$out" --native --spp 64 --resume
node --import tsx "$cli" sequence structure "$out" --native --spp 16 --review --mux
node --import tsx "$cli" sequence desert "$out" --native --spp 16 --review --mux --proof=-4
```

시퀀스의 기본 모드는 프레임마다 선형 원본과 보조층을 저장한다. [검토 모드](../../../../examples/rendering/spatial-scan/review.ts) `--review`는 무손실 PNG, 시각·가중치, 무음 PCM, 9개 층의 바이트 해시를 보존한다. 검토본에서 선형 채널을 역산할 수 없으므로 이후 재현상이 필요하면 기본 모드를 쓴다. `--proof=-4`는 검토본에 노출만 내린 `.proof.png`와 대비·발광을 추가로 조정한 `.look.png`를 더한다. 기준 PNG와 FFV1은 고정 노출 1/128을 유지한다.

## 한 선언에서 어디까지 공유하는가

| 영역 | 재사용한 선언과 03의 연결 | 현재 경계 |
| --- | --- | --- |
| 시간 | [고정과 복구](../../../../packages/rendering/src/offline/frame.ts)가 정수 `scene.at`을 한 번 호출한다. 월드·카메라·문서·자산 바이트를 복사하고 `time.seconds`를 한 곳에서 공급한다. | `captureFrame / restoreFrame`은 구조화 복사 가능한 데이터다. 임의 호스트 콜백과 미해결 변형은 거부한다. |
| 공간 필드 | `fields.time`의 12초 위상과 `sweep(distance, reachM)`을 합성한다. 사막은 XZ 거리, 구조물은 높이 가중 타원 거리를 쓴다. GPU 필드 모듈에 기록한 프로그램을 CPU 적중점에서도 해석한다. | 월드 공간 무차원 스칼라 슬롯을 지원한다. 화면 미분이 필요한 곡률은 거부한다. |
| 재질 | `materialSource`로 푼 도막과 `surface.layers`를 같은 `erode`에 넣는다. 한 결손 마스크가 금속 노출과 −4 mm 깊이를 결정한다. [physicalMaterial](../../../../packages/rendering/src/offline/material.ts)이 기존 그래프에 평가 연산·판·피연산자·입력과 가능한 원본 위치를 남긴다. | [기존 격자 평가기](../../../../packages/rendering/src/features/material/sample.ts)에 실제 3D 점·법선·UV·변위 전 좌표를 공급한다. 표준 텍스처는 기본색, 금속도·거칠기, 발광에 기존 밉과 선형 보간을 쓴다. 임의 셰이더와 투명 혼합은 지원하지 않는다. |
| 형상 | [변위와 교차](../../../../packages/rendering/src/offline/geometry.ts)가 변위 전 경계 거리와 고정 폭 0.5 mm를 읽는다. 공유 변을 분할하고 법선을 갱신한 삼각형을 실시간과 CPU에 제공한다. CPU는 메시·인스턴스 BVH를 쓴다. | 연속 높이 함수에 곡률 상한을 주면 `refinementViews`로 여러 시점의 분할 조건을 합친다. 난간과 외장판에는 각각 최대 변 0.2·0.25 m를 명시했다. 임의의 불연속 함수에 대한 오차 보장은 없다. |
| 빛 | [적분기](../../../../packages/rendering/src/offline/transport.ts)가 직접광·BSDF 표본을 결합하고 확산·거친 금속·방향광·점광·스폿·사각광·발광 삼각형을 계산한다. | 각 장면에서 미리보기와 CPU가 같은 태양과 표면 선언을 읽는다. 미리보기에는 기존 대기와 지연 조명, CPU에는 수평선·천정 복사휘도와 다중 반사를 쓴다. 발광체가 주변을 비추는 결과까지 실시간과 같다고 보장하지 않는다. |
| 기록 | [선형 필름](../../../../packages/rendering/src/offline/film.ts)은 32×32 타일·4경로 단위로 확정한다. [Node 저장소](../../../../packages/rendering/src/offline/film/node.ts)가 검증한 타일과 완성본을 게시한다. [시네마틱 제작](../../../../packages/cinematic-production/src/render.ts)은 선형 가중 평균 뒤 한 번 표시한다. | 뷰마다 기록 저장소를 분리한다. 브라우저는 워커 한 개, Node 실행기는 선택한 수의 작업 스레드를 쓴다. 시점별로 타일을 분리하고 완성 뒤 게시한다. |

**최소 추가 요소.** 기존 XY 베이크만으로는 같은 XY에서 Z가 다른 세 점을 구별하거나 메시의 원본 경계까지 거리를 읽을 수 없었다. 그래서 `rest.edgeDistance()`와 `bindHeight`를 추가하고 기존 연산의 적중점 입력을 확장했다. [마모 시험](../../../../packages/rendering/tests/offline-material.test.ts)과 [텍스처 시험](../../../../packages/rendering/tests/offline-texture.test.ts)이 저장·복구와 지원 거부를 포함한다.

**키와 재개.** S는 장면 이름을 제외한 문서의 재질·필드, 자산 바이트, 배치와 조명 등을 묶는다. O는 S에 시간·카메라·입력·해상도를 더한다. 실제 렌즈를 켜면 조리개도 포함한다. K는 O에 교차면과 변위 전 좌표의 [서명](../../../../packages/rendering/src/offline/geometry/identity.ts), 적분기·표본 정책·시드·산란 한도, 산술 환경과 구현 판을 더한다. Node 실행기에는 컴파일러 판·플래그·플랫폼·생성 코드와 자체 소스의 지문이 들어간다. 목표 SPP와 작업 순서는 제외한다. D는 노출·표시 설정, 9개 층과 표시 바이트를 구별한다. [정규화](../../../../packages/rendering/src/offline/identity.ts)는 UTF-8 키 정렬과 유한 binary64 LE 수치를 쓰고 자산은 형식·길이·실제 바이트를 식별한다.

`film.tile.2`와 `film.output.2`는 새 누적 보정값과 서명을 검증한다. 이전 형식은 원래 판에서 열어야 한다. [실제 파일 시험](../../../../packages/rendering/tests/offline-film-files.test.ts)은 다른 깊이·표시 파일로 교체한 경우, [원본 시험](../../../../packages/rendering/tests/offline-source.test.ts)은 입력·시드·텍스처·표시 노출을 구별한다. [렌즈 시험](evidence/03-resume/lens.json)은 같은 원본에서 초점면 오차와 핀홀 복귀를 측정한다.

## 첫 통합에서 남긴 비교 화면

시각 7.68초, 이동 0, 시드 1306, 4 SPP, 최대 산란 8회다. 아래 세 화면은 첫 통합 단계의 CPU 축소 스틸이다. 현재 판의 수치와 구별한다. 오른쪽의 노출 보정은 같은 선형 층에서만 계산했다. 기존 기준 이미지와 별도로 보관했다.

| 화면 | 고정 노출 1/128 | 노출 보정 −4 EV | 경로 수와 삼각형 수 |
| --- | --- | --- | --- |
| [거대 구조물](evidence/03/structure.json) | ![구조물 원본](evidence/03/structure.png) | 해당 없음 | 160×240 · 153,600경로 · 2,220,264면 |
| [검은 사막](evidence/03/desert.json) | ![사막 원본](evidence/03/desert.png) | ![사막 보정](evidence/03/desert-display.png) | 344×144 · 198,144경로 · 2,278,970면 |
| [외장판 근접](evidence/03/detail.json) | ![근접 원본](evidence/03/detail.png) | ![근접 보정](evidence/03/detail-display.png) | 150×210 · 126,000경로 · 2,278,970면 |

### 장치별 확인

[실기 검사](evidence/03-resume/device.mjs)는 프로덕션 빌드를 Chrome 159.0.8154.113, ANGLE Metal Apple M1 Max에서 열었다. 에디터와 독립 실행본의 원본·관측·화면 해시가 같은지 대조했다. 해 반전 → CPU 워커 1 SPP → −6 EV → 실시간 복귀 → 원복을 한 창에서 연속 실행했다. 안개와 따뜻한 발광을 켜고 끌 때는 새 워커가 생기지 않았고, 복귀한 화면은 최초 편집과 일치했다. 파동 교체는 S와 O, 스캔 끄기는 O, 노출·안개·발광 보정은 표시만 바꿨다.

| 호스트 | WebGPU | WebGL 2 |
| --- | --- | --- |
| 독립 실행본 | [구조물](evidence/03-resume/scan-webgpu-1.json) · [사막 전환](evidence/03-resume/scan-webgpu-2.json) · [파면](evidence/03-resume/scan-webgpu-2-controls.json) | [구조물](evidence/03-resume/scan-webgl2-1.json) · [사막 전환](evidence/03-resume/scan-webgl2-2.json) · [파면](evidence/03-resume/scan-webgl2-2-controls.json) |
| 에디터 | [구조물](evidence/03-resume/editor-webgpu-1.json) · [사막 전환](evidence/03-resume/editor-webgpu-2.json) · [파면](evidence/03-resume/editor-webgpu-2-controls.json) | [구조물](evidence/03-resume/editor-webgl2-1.json) · [사막 전환](evidence/03-resume/editor-webgl2-2.json) · [파면](evidence/03-resume/editor-webgl2-2-controls.json) |

WebGL 2 사막의 [첫 독립 실행](evidence/03-resume/scan-webgl2-2-initial.json)은 실시간 복귀 뒤 90초 제한에 걸렸다. 두 API 모두 사막의 파면·신호 토글과 그 원복을 독립된 작업으로 나눴다. 두 작업의 최초 프레임이 일치해야 한다. 브라우저별 잠금과 시간 상한은 유지했다. 호스트 편집 검사는 축소 비교 화면에서, 중앙 광선과 [움직이는 실시간 재생](evidence/03-resume/moving.json)은 정해진 전체 해상도에서 수행했다.

[재빌드 대조](evidence/03-resume/rebuilt.json)에서는 메인의 프로브 캡처 변경 전후로 WebGPU와 WebGL 2의 총 40개 작업과 8개 호스트 조합을 다시 실행했다. 번들 지문과 준비·처리 시간을 제외한 [검사](evidence/03-resume/compare-builds.mjs)에서 장치, 입력, 프레임 시각, 카메라, 읽어 온 버퍼와 편집 결과가 일치했다. 공개 API 설명을 보강한 뒤에도 [장치 번들과 ID·거리 버퍼](evidence/03-resume/post-comment.json)의 지문은 같았다.

**검산 중 발견한 불일치.** 첫 사막 시도에서 브라우저 S는 `588010b9…`, Node S는 `e013bbd4…`였다. [비교기](evidence/03/parity.mjs)로 대조하니 지형의 법선·접선 배열과 배치 숫자 479개가 달랐다. 배치 차의 최댓값은 약 3.55×10⁻¹⁵였다. [지형 함수](../../../../examples/rendering/spatial-scan/desert.ts)에 표본 정밀도를 주입해 법선을 만들기 전에 격자 위치를 Float32로 확정했다. 생성한 바위 배치에도 같은 정밀도를 적용했다. 기존 화면은 원래 정밀도를 유지한다. 해시 비교 규칙은 그대로다. 같은 비교기의 수정 후 차이는 0개다.

### 인수 시험 A~J

[02 고정 입력](fixtures/02/shots.json)과 [허용 오차](fixtures/02/criteria.json)를 사용했다. [초기 판](evidence/03/verified.json)과 [재개 판](evidence/03-resume/core.json)을 구분한다. H의 관객 검토는 제작자 관찰과 별개다.

| 시험 | 실측과 판정 근거 |
| --- | --- |
| A · 동일 관측 | [중앙 광선](evidence/03-resume/central-visibility.json) 통과. 네 카메라의 독립 ID 경계에서 8방향 1 px를 제외했다. CPU·WebGPU·WebGL 2 각각 3,943,986픽셀에서 ID·미적중·거리 위반 0건이다. 거리 차의 최댓값은 해당 허용치의 4.49% 미만이다. |
| B · 표면 | [두 재질과 Z 구별](evidence/03-resume/channels.json) 통과. 폭 0.5 mm, 재질당 64점, 먼지 0.18 → 0.6 → 0.18이다. 형상 고정, 색·거칠기·금속도 복원, 최대 채널 차 2.614×10⁻⁷ 미만이다. Z만 다른 세 점은 양 장치와 CPU에서 0.25·0.5·0.75다. |
| C · 실제 변위 | [패널](evidence/03-resume/panel-motion.json)과 [격자](evidence/03-resume/holes-again.json) 통과. 거리 0.75·3·12 m와 각도 0·60·80°의 9조합에서 4096²·8192² 독립 균일 기준에 대한 최대 윤곽 차 0.00159 px, 그림자 차 0.00114 px 이하다. 공유 변 틈 0, 높이 제거 시 최대 12.72·8.00 px 변화, 4+6 m 반사 위치 차 4.45×10⁻¹⁶ m 미만이다. 장치별 577,760점 중 철망 구멍 78,140개를 포함해 오판 0건이다. |
| D · 직접광과 간접광 | [D06](evidence/03-resume/d06-mask.json), [별도 확산 기준기](evidence/03-resume/room-control.json), [해석해와 대조한 5개 시험](evidence/03-resume/transport.json), [사막](evidence/03-resume/light/effects.json) 통과. 아래의 광량 구간은 8개 시드의 짝 차이로 계산했다. |
| E · 분해와 수렴 | [독립 기준](evidence/03-resume/stratified/sealed.json)과 [층별 재검산](evidence/03-resume/radiance-review.json) 통과. 256 SPP의 9개 영역 모두 중앙 NRMSE ≤ 0.20, 평균 상대 편향 절댓값 ≤ 0.03이고 16 SPP보다 RMSE가 작다. |
| F · 중단과 재개 | [전 해상도 두 뷰](evidence/03-resume/recovery.json)와 [셔터 6건](evidence/03-resume/shutter.json) 확인. 64 일괄, 16+48, 역순, 첫 32²×4 표본 확정 뒤 프로세스 종료와 동시 복구에서 방출·직접·간접·합산·깊이·법선·ID·개수·분산 9개 배열의 바이트가 모두 같았다. 두 파일 저장소 사이에 확정 순서가 46,894회 교차했다. 표시 노출 편집은 추가 광선 0개다. |
| G · 실패 격리 | [23가지 변형](evidence/03-resume/refusals.json) 통과. [시험용 연결 코드](../../../../packages/rendering/tools/offline/control.mjs)가 축약 입력을 실제 자산·분할 페이지·16경로 타일로 확장하고 하위 진단을 원본 위치로 연결한다. 거부 코드·경로·필요 능력, 이전 게시와 형제 뷰 보존을 확인했다. 이 축약형은 제품의 공개 장면 파일 형식과 구별한다. |
| H · 경험 | 8개 호스트 조합의 편집·전환·원복 통과. [12초 촬영 기록](evidence/03-resume/sequences.json)과 관객 검토를 분리한다. **제작에 참여하지 않은 관객의 반응은 미실행**이다. |
| I · 시각과 거리 | [순차·역순·직접 탐색](evidence/03-resume/waves.json), [파면 관측](evidence/03-resume/sensors.json), [실제 카메라의 눈금](evidence/03-resume/rulers.json) 통과. 파면 최대 오차 0.0221 mm, 시각 0.754 µs 미만이다. 64 m에서 눈금의 첫 도달 프레임은 117·52·151, 80 m에서 93·42·121이다. 16·64·256 SPP와 반경 복구 때도 일치했다. |
| J · 재조합 | [이름·등록 순서 교체](../../../../packages/rendering/tools/offline/recompose.mjs) 뒤 [A](evidence/03-resume/reopened-visibility.json)·[B](evidence/03-resume/reopened-channels.json)·[D06](evidence/03-resume/reopened-d06-mask.json)·[모래](evidence/03-resume/light-reopened/effects.json)·[파동](evidence/03-resume/wave-rays-reopened.json)이 유지됐다. [모듈 경계](evidence/03-resume/bundle.json)에서 기존 진입점에 새 제작 코드가 섞이지 않고 제품이 비공개 기준기에 의존하지 않음을 확인했다. |

**어떤 깊이를 쟀는가.** 최초 [하드웨어 래스터](evidence/03-resume/raster-initial.json)에서는 정밀도와 겹친 면의 선택이 달랐다. [중앙 관측 기능](../../../../packages/rendering/src/offline/geometry/observe.ts)은 같은 변위 삼각형을 CPU에서 투영해 후보 사각형과 모서리 식을 만든다. 실제 GPU가 픽셀 중심의 피복·UV·알파·거리를 평가하고 두 번째 패스에서 같은 깊이의 원본 순서를 결정한다. [재등록 뒤 첫 오판](evidence/03-resume/reopened-initial.json)도 보존했다. A의 일치는 이 관측 패스에 한정한다. 일반 실시간 색상 패스의 화면 픽셀과 CPU의 다중 반사 색이 같다는 보장은 없다.

**기하와 움직임.** 1 m 연속 마모 패널에 인접 시각과 셔터 시점을 포함한 같은 분할 조건을 적용했다. 24개 이동 시점 사이에서 분할이 바뀐 세 곳의 최대 불연속은 윤곽 0.000248 px, 그림자 0.000632 px 이하다. [독립 균일 분할](../../../../packages/rendering/tools/offline/uniform-panel.mjs)은 두 해상도를 스트리밍한다. 광량 대조의 입력에는 이미 분할한 삼각형을 쓰므로 이 검사가 별도로 필요하다.

**빛이 닿는 곳.** D06의 78픽셀 × 8시드 × 256 SPP × 3변형은 실행기별로 479,232경로다. 벽을 바꿀 때 직접광의 채널별 짝 차이는 0, 간접 R/G 차이의 95% 구간은 제품 [0.082121, 0.092303], 별도 기준기 [0.080385, 0.087266]이다. 채광창을 닫으면 둘 다 0이다.

사막은 실제 모래의 [0, 1.699768, 8] m 부근 폭 0.413 mm 이내의 16² 표본에 256 SPP씩 적용했다. 발광만 끌 때 간접 휘도 감소의 95% 하한은 0.002221, 차폐만 할 때 0.002215 이상이다. 가린 채로 발광을 꺼도 추가 변화는 0이다. 직접 휘도 차이는 두 경우 모두 +0.346~0.413%다. RGB 각각도 ±1% 범위다. 기본 해에서 X 방향을 반전한 값을 뺀 근접 어깨 휘도 구간은 왼쪽 [−681.40, −679.75], 오른쪽 [151.18, 151.52]다. 기준은 선형 층이며 사후의 발광 강조는 이 수치에 들어가지 않는다.

### 독립 기준과 표본 정책의 선택

[별도 적분기](../../../../packages/rendering/tools/offline/oracle/estimate.cpp)는 원본 수치와 고정 삼각형에서 BVH·교차·피복·재질·BSDF와 난수열을 따로 계산한다. 첫 두 반쪽의 [교량 NRMSE 0.03905](evidence/03-resume/oracle/sealed.json)가 0.03을 넘었다. 8,192 SPP와 두 시드 50111·50123을 유지하고 첫 산란 표본의 방위각을 네 구간으로 층화했다. 안정화한 두 반쪽의 최댓값은 0.02027 미만이다. 입력과 구현, 반쪽과 평균의 해시를 제품 대조 전에 고정했다. 이후 식별 규약을 바꾸면서 [삼각형 입력](evidence/03-resume/triangles/structure.input.json)의 실제 바이트가 그대로인지 확인했다.

여러 발광 선이 한 장면에 있을 때 후보를 균등하게 고르면 해를 뽑기 어렵다. 균등 선택은 벽·교량·모래·파면·오른쪽 어깨의 5개 영역에서 미달했다. 하늘·분석 광원·발광면의 선택 확률을 나눈 뒤 양쪽 MIS 가중치에 반영했다. [재검산기](evidence/03-resume/verify-radiance.mjs)는 저장한 각 영역의 방출·직접·간접 RGB 아홉 수치를 읽어 이 표를 재구성한다. 경로별 독립 합과 성분의 합은 반올림 오차를 별도로 누적한 뒤 비교한다. 내보내는 합산 RGB는 세 선형 평균의 합이다. 보정 전 단순 덧셈 오차 `maxRoundingError`와 보정 후 독립 잔차 `maxPassError`를 함께 남긴다. 10⁻¹² 한도는 후자에 적용한다.

아래 앞 네 수치 열은 8시드 NRMSE 중앙값이다. 굵은 수치는 균등 선택에서 미달한 영역이다. 벽은 0.20 안에 있지만 16 SPP의 0.08836에서 오히려 커져 감소 조건을 충족하지 못했다.

| 영역 | 균등 256 | 그룹 16 | 그룹 64 | 그룹 256 | 그룹 256 평균 편향 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 구조물 벽 | **0.12601** | 0.09527 | 0.04806 | 0.02438 | -0.001124 |
| 구조물 고리 | 0.02898 | 0.07518 | 0.03833 | 0.01928 | 0.000140 |
| 구조물 교량 | **2.33238** | 0.70902 | 0.42295 | 0.19117 | 0.001892 |
| 사막 어깨 | 0.17196 | 0.20621 | 0.10179 | 0.05104 | -0.000130 |
| 사막 모래 | **1.19660** | 0.13020 | 0.06481 | 0.03239 | 0.000628 |
| 사막 파면 | **0.98326** | 0.08653 | 0.04279 | 0.02148 | 0.000051 |
| 근접 왼쪽 | 0.16777 | 0.22249 | 0.11353 | 0.05630 | -0.001611 |
| 근접 오른쪽 | **1.20538** | 0.11762 | 0.06041 | 0.02935 | 0.000562 |
| 근접 틈 | 0.03007 | 0.09595 | 0.04960 | 0.02521 | 0.000931 |
| D06 마스크 | 0.04562 | 0.18939 | 0.08986 | 0.04562 | 0.000989 |

### 촬영과 외부 검토

실시간은 장치마다 같은 288시각에서 카메라를 옮긴다. 각 장면에서 8개 시점의 색상 버퍼를 별도로 읽었다. CPU 제작은 24 fps·12초·16 SPP, 한 시각씩, 음향 없이 촬영한다. [프레임 재구성](../../../../packages/rendering/tools/offline/clip-keys.mjs)은 149프레임씩 건너뛰며 각 카메라를 다시 만든다. [시퀀스 검산](evidence/03-resume/verify-sequences.mjs)에서 촬영한 576개 관측의 키와 두 실시간 장치의 카메라 위치, 눈금 전후의 실제 경로 키, 표본 개수와 시간을 대조한다. [파일 검산](../../../../packages/rendering/tools/offline/reel.mjs)은 매 프레임의 PNG와 FFV1을 각각 RGB로 디코딩하고 48 kHz 스테레오 16 bit PCM도 원본과 비교한다. 프레임당 채널별 오디오 표본은 2,000개다.

[두 편의 검산 결과](evidence/03-resume/sequences.json)에서 구조물 7,247,757,312경로와 사막 7,246,213,632경로의 출력은 각각 288프레임 모두 무손실 복호화 결과와 같았다. CPU와 실시간의 카메라 위치 차이는 최대 4.45×10⁻¹⁶ m 이하다. 사막의 눈금 도착 전후 18프레임을 두 장치에서 대조했다. 구조물은 [파일 식별 방식 변경 전후](evidence/03-resume/clips/comparison.json)에 다시 촬영해 PNG 288개·선형 레이어 2,592개와 복호화한 RGB를 대조했다. 재생용 A.mp4도 바이트가 같다. 사막의 [세 가지 표시본](evidence/03-resume/copies-desert.json)은 같은 촬영에서 만들었다.

- **관객 경험**은 미실행이다. [검토 페이지](evidence/03-resume/screening.html)는 `screening` 폴더의 두 MP4 옆에서 연다. 한 편씩 재생이 끝나면 두 질문을 보여 주고, 답변은 관객이 직접 저장하거나 복사할 수 있다. 페이지에서 외부로 답변을 보내지 않는다. [자동 재생 검사](evidence/03-resume/viewer-ui.json)에서는 무음·정속 재생과 질문 표시 순서만 확인했다. 처음 보는 사람에게 두 편을 제목·설명·표시 없이 무음·정속으로 보여 준다. 알아본 변화와 다시 보고 싶은 순간을 묻고 답변을 그대로 남긴다. 답을 듣기 전에 표현 의도나 조작을 설명하지 않는다.
- **표현 품질**은 제작자가 실제 출력에서 확인했다. 구조물은 97번 프레임 부근에 양쪽 벽의 원호가 보이고, 145번에서 벽면을 따라 여러 선으로 퍼진다. 사막은 시작할 때 지표가 어둡고, 151번에서는 바위에 가려진 파면과 세 번째 눈금, 230번에서는 전경의 등고선이 보인다. 287번에서는 지표가 다시 어두워진다. 구조물의 사선 교량 앞뒤로 빛이 끊기고 고리와 가는 선이 겹친다. 16 SPP에서 어두운 면의 밝은 점이 보인다. 사막의 고정 노출은 하늘과 지표가 밝아 경계가 약하다. −4 EV와 [인화 설정](../../../../examples/rendering/spatial-scan/print-look.ts)으로 판과 발광 틈을 분리할 수 있지만 하늘의 세부와 외장판의 재질 차이가 작다. 인화본과 고정 노출의 수치 판정을 섞지 않는다.
- **엔진 기여와 재사용**은 같은 시간 함수·마모·출력 정책을 바꿔 검증했다. 거리와 재질은 예제가 선택하고 적분·분할·복원·표시를 엔진과 제작 호스트가 수행한다. 스캔을 끄거나 해를 반전한 뒤 같은 출력에서 원복할 수 있다.
- **동작과 성능**은 별도 판정한다. 같은 장면을 수정하고 두 장치와 워커에서 원복하는 동작은 재현했다. 편집 검사와 영상의 단발 시간은 [04의 예열 후 3회 측정](measurements.ko.md)에 넣지 않았다.

## 검산과 재현

[공개 API 목록](evidence/03-resume/catalog.json)은 `npm run build:core`로 다시 만들었다. 두 오프라인 진입점의 함수·메서드 35개와 `surfaceObservation`의 설명과 시그니처를 확인했다. `node --import tsx packages/cli/src/main.ts describe api freezeFrame,observeCenters,nativeExecutor,pathSamples,readPolicy`로 대표 호출을 조회할 수 있다.

아래는 저장소 루트에서 실행한다. [환경](evidence/03-resume/environment.txt), [시험 목록](evidence/03-resume/regression.json)과 소스 지문을 함께 본다. 과거 [첫 실패](evidence/03/transport.json)와 실험 당시의 소스 차이는 지우지 않는다. 기존 증거만 검산하는 경로는 브라우저나 C++ 컴파일러가 필요 없다.

```sh
d=docs/features/rendering/offline-path-tracing/evidence/03-resume
shasum -a 256 -c "$d/sources.sha256"
node "$d/verify-radiance.mjs"
node "$d/verify-core.mjs"
node "$d/verify-sequences.mjs"
```

새로 만들 때는 별도 출력 폴더를 유지하고, 성공한 단계 뒤에만 다음 명령으로 진행한다. `basis`가 기준 광량을 만들고 양쪽 반쪽의 안정성을 검사한 뒤 제품의 `light` 대조로 넘어간다. `devices`와 `hosts`는 실제 GPU와 Chrome이 필요하다. 장치 잠금이 있거나 90초를 넘기면 멈추며 자동으로 재시도하지 않는다. `sequence`는 전체 규격의 두 편을 만든다. `screening/A.mp4`는 구조물, `B.mp4`는 사막 인화본이다. `B-default.mp4`와 `B-exposure.mp4`는 각각 고정 노출과 −4 EV다. H.264 4:2:0 호환을 위해 사막 재생본의 오른쪽과 아래에만 1 px씩 덧댄다. 원본 프레임과 FFV1은 1939×811이다. 검토본과 중간 파일을 보관할 디스크 여유 공간을 먼저 확인한다.

```sh
d=docs/features/rendering/offline-path-tracing/evidence/03-resume
out="$(mktemp -d)"
for stage in basis light recovery regression devices hosts sequence check
do
  bash "$d/reproduce.sh" "$out" "$stage" || break
done
```
