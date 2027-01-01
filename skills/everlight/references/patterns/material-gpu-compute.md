---
id: patterns/material-gpu-compute
kind: pattern
parent: patterns
title: GPU Compute로 재질 생성과 공간 관측 반복하기
summary: 필요한 출력에 따라 물리 평면과 채널 집계를 선택하고 입력 변경 때 계획과 셰이더를 재사용하는지 검산한다.
keywords: [GPU Compute, GPU material bake, WebGPU material, materialPairBake, materialSeedHost, planMaterial, shader recompilation, 셰이더 재컴파일, 시드 변경, 실행 계획 재사용, GPU 머티리얼]
related: [guides/procedural-material, guides/spatial-analysis, verification/material-reconstruction, verification/gpu-frames]
guideRefs: [rendering/material#compute, rendering/material#observe]
tests: [packages/rendering/tests/material-compute.test.ts, tests/everlight-skill-material.test.mjs]
---

## 필요한 결과부터 정하기

`@everlight/rendering/material`의 호출을 구분한다. `surface`는 검증한 그래프의 `read().plan.surface`이고 `grid`에는 `width`, `height`, `extentM`과 선택한 `samples`가 있다.

| 필요한 결과 | 경로와 제약 |
|---|---|
| CPU 기준값 | `bakeMaterial(surface, grid)`로 같은 좌표에서 CPU 표본을 얻는다. |
| 물리 채널 전체 | `planMaterial`에 실제 장치 역량과 예산을 준다. `mode: 'baked'`에서 `compute: 'prefer'`는 대체 경로를 허용하고 `'require'`는 불가능하면 거부한다. `materialBake`를 직접 쓰는 경우는 `mode: 'bake', compute: true`다. |
| 화면 미리보기 | `materialPreviewBake`는 16 B/텍셀이다. 표시용 거칠기에는 미해상 기울기 분산이 들어가므로 물리 거칠기를 관측할 때는 원래 채널을 쓴다. |
| 두 채널 상관만 | `materialPairBake`가 생성과 집계를 합친다. 마지막 `plane`만 캡처하고 `decode`한다. 전체 맵을 CPU로 가져오는 작업은 생략한다. |

물리 평면 네 장의 출력 크기는 `full`에서 64 B/텍셀, `half`에서 32 B/텍셀이다. 512²라면 각각 16 MiB와 8 MiB다. 이 계산에는 임시 버퍼, 행 정렬, 드라이버, 전송 복사본과 호스트 메모리가 빠져 있다.

## 값을 바꿀 때

아래는 장치를 만든 뒤에 쓸 구성 예다. `surface`에 들어 있는 동적 대상의 초기 시드가 모두 7 이상인 경우다.

```js
const pixels = grid.width * grid.height
const bake = m.planMaterial('probe', surface, {
  ...grid, mode: 'baked', capabilities: device.capabilities,
  frames: 1, visiblePixels: pixels, budgetBytes: pixels * 64,
  precision: 'full', compute: 'require', retain: true,
  seed: { input: 'probe.seed', base: 7 }
})
let seed = 7
const host = m.materialSeedHost(bake.seedBinding, () => seed)
```

`bake.feature`를 렌더 문서에, `host`를 렌더러 모듈에 넣는다. 같은 뷰에서 `seed`만 바꿔 렌더한다. 동적 시드는 `fractal`과 `cells`에 원래 시드 간격을 보존하며 적용된다. 입력은 0부터 `seedBinding.maximum`까지 정수다. 다른 상수까지 바뀐다고 가정하지 않는다. 일반 수치 입력은 `field.input`과 요청의 `inputs`, 호스트 입력 이름을 일치시킨다. 정적 계산은 `once`, 선언한 입력이 있으면 `onChange`를 확인한다.

그래프 구조, 격자, 정밀도나 장치 제약이 바뀌면 계획을 다시 확인한다. 장치가 쓸 수 있는 저장 텍스처 수에 따라 한 번의 생성이 여러 패스로 나뉜다. 잘못된 계획을 조용히 CPU 결과로 대체해 GPU 성능으로 보고하지 않는다.

## WebGPU에서 값 변경과 재사용 확인

```sh
node --import tsx skills/everlight/scripts/material.mjs gpu
```

로컬 Chrome과 WebGPU가 필요하다. [실행 코드](../../scripts/material-device.mjs)는 [CPU 시편](../../scripts/material.mjs)과 같은 `a.request(profile, ['response'])`를 받는다. 32²에서 시드 7 → 7 → 11 → 7을 제출한다. 두 단계 집계가 2 → 0 → 2 → 2회 실행되고, 처음과 마지막 평균이 같으며 각 결과가 CPU 허용 오차 안에 들어야 한다. `view.inspect()`로 패스 실행을 보고 `device.idle()` 후 `view.capture`로 값을 읽는다. 종료 시 렌더러를 해제한다.

이 집계는 전체 격자에서 같은 위치의 `correlation(pair(...))` 하나를 지원한다. 슬롯은 `height`, `roughness`, `metallic`, `normalX/Y/Z` 중 고르며 높이는 m, 나머지는 정규화 값이다. 표본 수 상한은 2²⁴ 텍셀, 최종 데이터는 RGBA32F 두 텍셀 32 B다. 중간 단계와 실제 전송량은 별도다. `empty`와 `constant`에서 상관은 `null`이다. 조건부 분석·분포·정식 Descriptor는 [분석 계획](../guides/spatial-analysis.md)에서 확인한다.

패스 생략만으로 컴파일 횟수를 알 수 없다. 재컴파일을 조사할 때는 같은 장치에서 셰이더 모듈과 파이프라인 생성 횟수를 기록하고 첫 준비, 변경 실행, 동일 입력, 캡처 시간을 구분한다. 장치·해상도·표본 수와 함께 [측정 조건](../verification/gpu-frames.md)을 남긴다.
