# 한 장면에서 GPU 실시간 경로 추적과 제작 출력을 바꾸기

[공간 스캔](../../../examples/rendering/spatial-scan/print-view.tsx)에서 움직이는 고리나 모래 위의 파면을 멈추고 **원본**과 **복원**을 번갈아 봅니다. 같은 시각에서 **GPU 오프라인**을 선택하면 픽셀마다 더 많은 경로를 추적합니다. 실시간의 연속 관측 수와 한 시점에서 추적한 실제 표본 수(SPP)는 따로 표시합니다.

저장소 루트에서 `node_modules/.bin/vite -c examples/rendering/spatial-scan/vite.config.ts`를 실행합니다. [구조물](http://127.0.0.1:5191/?quality=path&renderer=live&view=1), [사막 전경](http://127.0.0.1:5191/?quality=path&renderer=live&view=2&look=amber), [부유체 근접](http://127.0.0.1:5191/?quality=path&renderer=live&view=2&detail=1&still=1&look=amber) 중 하나를 엽니다. 에디터에서는 같은 쿼리에 `sample=spatial-scan`을 추가합니다.

| 바꿀 것 | 주소에 넣을 값 |
| --- | --- |
| 장치 | `api=webgpu` 또는 `api=webgl2`. 경로 추적 워커의 기본값은 WebGPU입니다. |
| 재생 | `renderer=live`는 1 SPP로 재생합니다. `still=1`은 처음에 멈춰 둡니다. |
| 고정 관측 | `renderer=gpu&spp=16`은 검토, `renderer=gpu&spp=256`은 제작입니다. `renderer=cpu`로 CPU 기준을 봅니다. |
| 사막 인화 | `look=amber`는 [사막 인화 설정](../../../examples/rendering/spatial-scan/print-look.ts)과 −4 EV를 적용합니다. |

[활성 크기](../../../examples/rendering/spatial-scan/native.ts)는 구조물 **1280×1920**, 사막 전경 **2582×1080**, 근접 **1400×1960**입니다. 일반 GPU 관측에서 `tracing.nativeSize(width, height)`는 짧은 변 1080, 긴 변 1920 이상을 요구합니다. `tracing.verifyGrid(frame.size, width, height, 'canvas')`는 요청과 실제 픽셀 수를 축별로 대조합니다. CSS 크기는 이 검사에 쓰지 않습니다.

## 같은 관측으로 출력 정책 조립하기
<!-- everlight {"key":"policy","keywords":["path tracing","offline","WebGPU","WebGL2","denoise","SPP"]} -->

```ts
import { render } from '@everlight/rendering'
import * as offline from '@everlight/rendering/offline'
import * as tracing from '@everlight/rendering/tracing'

export const review = render.define('scan.review', tracing.path(16),
  offline.lightGroups({ sky: 1, lights: 6, emitters: 1 }))
export const live = tracing.interactive(review)
export const master = render.define('scan.master', review,
  render.override(offline.pathSamples({ spp: 256, seed: 1306 })))
export const raw = render.define('scan.raw', master, render.remove('output.spatial', 'feature'))
export const passes = tracing.readPolicy(live).steps
```

`tracing.path()`는 시드 1306, 16 SPP, 최대 8회 산란, GPU f32 필름과 공간 필터 3단을 조립합니다. `tracing.interactive(review)`는 광원 그룹을 유지하고 1 SPP, 최대 3회 산란, 움직임 가이드와 최대 8프레임 이력을 사용합니다. 기본 `tracing.primary({ stable: true })`는 픽셀 안의 첫 광선 위치를 유지합니다. 조명·산란에는 매 프레임 새 표본을 씁니다. `render.remove('output.primary', 'feature')`로 첫 광선 표본열을 바꾸면 원본 누적 키도 달라집니다.

`tracing.spatial({ iterations: 3 })`은 1~5단, `tracing.temporal({ frames: 8 })`은 1~32프레임을 허용합니다. 시간 복원은 `tracing.guides({ motion: true })`가 필요합니다. 시간축을 끄려면 실시간 문서에서 `output.temporal`을 제거합니다. 이력 상한 1은 현재 관측만 사용합니다.

## 작업과 이력의 수명
<!-- everlight {"key":"session","keywords":["present","redisplay","OffscreenCanvas","history","motion vectors","BVH"]} -->

[예제 워커](../../../examples/rendering/spatial-scan/trace.worker.ts)처럼 장치와 뷰를 한 번 열고 관측마다 `tracing.prepare`를 호출합니다. `offline.freezeFrame`에 넣는 `time`은 초, `frame`은 연속된 정수입니다. 아래 함수에 호스트가 소유한 `GPUDevice` 또는 전용 `WebGL2RenderingContext`를 넘깁니다. WebGL 2는 그 컨텍스트를 만든 `OffscreenCanvas`에 표시합니다.

```ts
import * as offline from '@everlight/rendering/offline'
import * as tracing from '@everlight/rendering/tracing'

export function preview(gpu: tracing.Device, canvas: OffscreenCanvas) {
  const device = tracing.session(gpu)
  const view = tracing.view('inspection')
  const policy = tracing.interactive()
  const look = { exposure: 1 / 128 }
  return {
    draw(frame: offline.FixedFrame, cut = false) {
      const plan = tracing.prepare(frame, policy, { device })
      return tracing.present(plan, { view, canvas, cut, look })
    },
    showRaw(raw: boolean) {
      return tracing.redisplay(view, { ...look, raw })
    },
    async close() {
      tracing.reset(view)
      await device.dispose()
    },
  }
}
```

- `const previewHandle = preview(gpu, canvas)`로 시작합니다. `await previewHandle.draw(frame)` 뒤에 `previewHandle.showRaw(true)`를 호출하면 같은 원본을 새 경로 0개로 다시 표시합니다. `tracing.redisplay`에는 매번 원하는 전체 `ScreenLook`을 넘깁니다. `exposure`는 선형 배율입니다. 노출·인화·안개·블룸만 바꿀 때 이력을 유지합니다.
- `tracing.present`는 **전체 화면 1 SPP**를 받아 GPU에서 추적·복원·표시합니다. 새 관측의 `paths`는 가로×세로입니다. 같은 장치·뷰·캔버스에서 원본 키가 같고 컷이 없으면 필터 설정을 바꿔 다시 제출해도 `paths`는 0입니다. 이 경우 기존 광량과 가이드를 재사용하고 이력은 새로 시작합니다.
- 연속 재생에는 같은 뷰 핸들을 사용합니다. 이전 프레임 번호에서 1씩 증가하고 시간이 뒤로 가지 않으며 이력 키가 같아야 합니다. 탐색이나 컷에는 `cut: true`를 넘깁니다. 변화 영역을 아는 경우 `reactive`에 픽셀당 한 바이트인 `Uint8Array`를 넣으면 0이 아닌 위치에서 이전 관측을 버립니다.
- `tracing.reset(view)`는 진행 중인 게시를 무효화하고 화면과 이력을 해제합니다. 세션 종료를 기다린 뒤 호스트가 장치를 해제합니다. 여러 뷰에서 같은 세션의 메시 가속 구조를 공유할 수 있습니다.

## 실시간 옵션 한 가지씩 비교하기
<!-- everlight {"key":"options","keywords":["hybrid primary visibility","reservoir","native resolve","temporal reconstruction"]} -->

[경로 추적 옵션](../../../examples/rendering/spatial-scan/trace-policy.ts)은 기본적으로 꺼져 있습니다. 먼저 같은 시각에 기준 화면을 저장한 다음 한 항목만 켜서 윤곽, 가려진 빛, 시간 변화와 비용을 비교합니다.

| 화면에서 선택 | 문서에 합성할 값 | 조건 |
| --- | --- | --- |
| 래스터 첫 표면 · `visibility=raster` | `render.override(tracing.rasterPrimary())` | WebGPU. 핀홀 또는 직교 카메라와 결정적인 피복이 필요합니다. 이후 광선은 원래 장면을 추적합니다. |
| 직접광 재사용 · `reuse=direct` | `tracing.reservoir({ layer: 'direct' })` | WebGPU. 후보를 다시 평가합니다. |
| 간접광 재사용 · `reuse=indirect` | `tracing.reservoir({ layer: 'indirect' })` | WebGPU. `reuse=both`는 두 역할을 함께 넣습니다. |
| 1:1 윤곽 안정화 · `resolve=native` | `tracing.nativeResolve()` | 두 웹 API. 재투영한 이력의 가중치를 경계에서 제한합니다. 배율은 1입니다. |

예를 들어 `render.define('scan.edges', live, tracing.nativeResolve())`로 윤곽 안정화만 추가합니다. 네 옵션은 모두 1 SPP, 시간·공간 복원, 움직임 가이드와 `tracing.present`를 요구합니다. 실험별 품질·편향·속도 판정은 [검증 기록](../../features/rendering/offline-path-tracing/progress.ko.md)을 확인합니다. 지원하지 않는 조합은 자동으로 다른 렌더러로 전환하지 않습니다.

## 원본 회수와 16 → 256 SPP 재개
<!-- everlight {"key":"delivery","keywords":["checkpoint","resume","film","production","trace-sequence"]} -->

```ts
import * as tracing from '@everlight/rendering/tracing'
import * as offline from '@everlight/rendering/offline'

export async function print(frame: offline.FixedFrame, device: tracing.Session) {
  const store = offline.memoryFilmStore()
  const plan = (spp: number) => tracing.prepare(frame, tracing.path(spp), { device })
  await tracing.run(plan(16), { store })
  return tracing.run(plan(256), { store, resume: true })
}
```

`tracing.run`은 원시 `film`, 복원한 `restored`, 표시용 `rgb`와 통계를 CPU에 돌려줍니다. `film.counts`로 픽셀별 확정 표본 수를 확인합니다. 시간 이력을 켜면 `view`가 필요하고 `store`·`resume`은 사용할 수 없습니다. 독립 관측마다 저장소를 구분하고 시드·장치·산란 한도·카메라가 같은 원본만 이어서 계산합니다. `tracing.restore`와 `tracing.restoreGpu`는 회수한 원본에서 새 광선 없이 필터를 비교합니다.

브라우저 비교 화면의 저장소는 메모리에 있습니다. 파일에 남기려면 저장소 루트에서 [시퀀스 도구](../../../packages/rendering/tools/offline/trace-sequence.mjs)를 사용합니다. 다음 예는 실제 GPU와 Chrome을 사용해 사막 184번 프레임을 한 번의 제한된 작업으로 시도합니다.

```bash
out=artifacts/scan-production
node --import tsx packages/rendering/tools/offline/trace-sequence.mjs "$out" desert webgpu 1 184 185
node examples/rendering/spatial-scan/gpu-export.mjs status "$out" desert webgpu 2582 1080 256
```

끝 번호 185는 포함하지 않습니다. `1`은 이번 호출에서 허용한 작업 횟수입니다. `complete: false`이면 같은 명령으로 확정한 타일부터 이어갑니다. 구조물에는 `structure`와 `1280 1920`을 사용합니다. [상태 조회](../../../examples/rendering/spatial-scan/gpu-export.mjs)는 전체 288프레임의 완료·누락 목록과 남은 저장량을 보여 줍니다. 전편이 준비된 뒤 `status`를 `mux`로 바꾸면 FFmpeg로 묶고 다시 디코딩해 검증합니다.

## 제출 시간과 진단 읽기
<!-- everlight {"key":"diagnostics","keywords":["GPU counters","readback","resolution","capability","submission"]} -->

`tracing.readPolicy(document).steps`에서 역할 순서를 확인합니다. `tracing.execution(plan, 'screen')`은 화면의 논리적 패스와 이전 프레임 의존성을, `tracing.execution(plan, 'film')`은 타일 실행 문서를 돌려줍니다. 기본값은 `'film'`입니다. 실시간 전용 옵션을 넣을 때는 `'screen'`을 선택합니다. `render.inspect(render.compile(document, hardware.capabilities))`로 각 문서의 자원과 패스를 살펴봅니다.

세션의 배치 트리 기본값은 `partition: { split: 'weighted-sah', leaf: 2 }`입니다. 메시의 크기와 내부 교차 검사 비용을 추정해 배치를 나눕니다. `leaf`는 한 리프에 담는 배치 수의 상한입니다. 큰 메시 옆의 작은 물체를 자주 검사할 때는 상한보다 일찍 나눌 수 있습니다. 장면과 출력 문서를 그대로 두고 새 세션에서 개수 기준 `{ split: 'sah', leaf: 2 }`나 중점 기준 `{ split: 'midpoint', leaf: 8 }`과 비교할 수 있습니다. 장면에 따라 평균 시간과 느린 프레임의 결과가 다르므로 두 수치를 함께 확인합니다.

`tracing.present`의 `stats.submissionMs`는 제출 구간의 시간입니다. 실제 표시 간격은 완성된 화면 사이에서 따로 측정합니다. `stats.bytes`는 명시적으로 할당한 자원의 추정량이고 `stats.readbackBytes`는 진단용 회수량입니다. WebGPU의 `counters: true` 또는 예제의 `counters=1`은 계측 시 64바이트를 읽습니다. `stats.historyFrames`는 연속 관측 수이고 픽셀마다 실제 채택한 이력은 다를 수 있습니다.

| 진단 | 확인할 입력 |
| --- | --- |
| `render.trace.resolution` | 센서와 캔버스의 활성 픽셀 수, 최소 크기, 배율 1 |
| `render.trace.guide` | 움직임·표면 가이드, 반응 마스크 길이 |
| `render.trace.policy` | 1 SPP와 전체 격자, 시간 이력과 저장소의 조합, 표시할 뷰의 이전 제출 |
| `render.trace.capability` | 장치·저장 버퍼 한도, WebGL 2 부동소수점 출력, 실험 옵션과 카메라의 지원 범위 |
| `render.trace.overflow` | 유효하지 않은 추적 결과나 표본 가중치. 실패한 결과를 제작본에 합치지 않습니다. |

작은 단위 시험은 `tracing.session(gpu, { diagnostic: true })`와 `tracing.run`으로 분리합니다. `tracing.prepare`의 `region`은 원래 센서 안에서 읽을 영역을 지정합니다. 영역 시험이나 소형 시험은 전체 화면의 성능·화질 측정에서 제외합니다.
