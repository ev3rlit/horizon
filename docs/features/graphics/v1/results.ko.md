# Graphics v1 · 04 Persistent 실기 결과

> 이 문서는 최초 04 측정이다. [05 이후의 04 재개 결과](recovery.ko.md)에서 WebGL 2 계측을 복구하고 두 API의 비용과 화면을 비교했다.

[비용과 화질을 함께 비교](measurements/report.html) · [1080p TAA 화면 확대](measurements/frames/index.html#taa) · [측정 조건과 재계산](measurement.ko.md) · [03 구현](implementation.ko.md) · [05 독립 검증과 미완료 항목](final.ko.md)

**WebGPU 8개 설정 중 3개가 이 장치의 기준을 모두 통과했다. 두 API에 공통으로 적용할 기본값 변경은 미완료다.** 5개 설정은 개선안 한도에 도달했고 WebGL 2는 유효한 GPU 시간을 얻지 못했다. 측정 결과에 맞춰 명시적으로 선택할 수 있는 옵션 세 개를 구현했다. 기존 호출의 동작과 기본값은 유지한다.

[테스트 장면](../../../../examples/rendering/graphics/scene.ts)은 1~4순위를 한 화면에 합성한다. 시속 165.6 km로 92 m를 이동하고 멈춘다. 도중에 바람의 방향과 세기를 바꾼다. [입력](measurements/input.json), 카메라, 노출, 정지·주행 구간과 측정 전 고정한 [선택 규칙](measurements/choices.ko.md)을 사용했다. Passage와 5~7순위는 변경하지 않았다.

## 이 장치에서 사용할 설정

Apple M1 Max 32 GiB, Chrome 159.0.8154.113, Metal에서 얻은 값이다. 표는 5회별 GPU p95의 중앙값을 ms로 나타낸다. 각 회차는 독립된 브라우저에서 60프레임 예열 뒤 240프레임을 측정했다. 화면 읽기는 별도 실행으로 분리했다.

| WebGPU 출력과 복원 | 최초 | 1차 | 2차 | 판정과 설정 |
| --- | ---: | ---: | ---: | --- |
| 1080p 원본 공간 | 19.349 | 16.338 | 종료 | **15.56% 감소**. 그림자 상한 |
| 1080p 원본 TAA | 21.660 | 21.442 | 18.395 | **15.07% 감소**. 이력 보정과 그림자 상한 |
| 720p 원본 공간 | 14.740 | 12.780 | 12.145 | **17.61% 감소**. 그림자 상한과 날씨 기울기 재사용 |
| 720p 원본 TAA | 16.359 | 11.884 | 12.854 | 기존 유지. 1차 정지 변동, 2차 순서 대조 미달 |
| 1080p ⅔ 공간 | 11.878 | 12.671 | 11.984 | 기존 유지. 두 후보 모두 비용 증가 |
| 1080p ⅔ 복원 | 12.557 | 12.564 | 12.484 | 기존 유지. 1차 이동 오차, 두 후보 비용 미달 |
| 720p ⅔ 공간 | 10.932 | 13.294 | 12.996 | 기존 유지. 두 후보 모두 비용 증가 |
| 720p ⅔ 복원 | 11.534 | 12.593 | 13.384 | 기존 유지. 1차 정지·이동 오차, 두 후보 비용 미달 |

공간 보간은 [그림자 상한](measurements/bounds-720.ko.md)을 먼저 켰다. 미달한 경우에만 [날씨 격자](measurements/weather.ko.md)를 추가했다. 시간축은 [다른 깊이의 이력 배제](measurements/surface.ko.md)를 먼저 적용했다. 화질 조건을 충족한 1080p 원본 TAA만 보정을 유지하고 상한을 추가했다. 나머지 시간축 설정의 두 번째 후보는 상한만 켰다.

[1080p에서 두 순서를 바꾼 대조](measurements/bounds-1080.ko.md)에서는 원본 공간의 유휴 p50이 각각 13.61%, 13.14%, 원본 TAA가 11.91%, 11.90% 감소했다. 720p 원본 공간에서는 7.37%, 7.16% 줄었으나 유휴 p95는 3.46%, 3.29% 증가했다. 기준 대비 최대 동시 할당 추정도 1080p 두 설정은 각각 130 KiB, 720p는 10.5 MiB와 130 KiB만큼 늘었다.

이 결과를 자유 재생 FPS, 실제 VRAM 상주량, 다른 장치에서의 보장값으로 해석할 수 없다. 본선 간 CPU 부하가 달랐다. 해상도 정책을 도중에 바꾸지 않았고 비율 전환 동작은 기록 장치로 따로 확인했다.

## 적용 위치

[도로 원본의 합성](../../../../examples/rendering/graphics/scene.ts)에서 하늘과 복원 선언을 선택한다. 아래 세 조합은 각각 한 뷰의 두 자리를 채운다. 호스트, 표면, 조명, 노출과 표시 변환은 유지한다. 해상도만으로 옵션을 자동 전환하지 않는다.

```ts
import * as f from '@everlight/rendering/features'

const native1080 = [
  f.skyLighting({ litBounds: true }),
  f.bilinearResolve(),
]

const taa1080 = [
  f.skyLighting({ litBounds: true }),
  f.temporalResolve({ rejectDivergentHistory: true }),
]

const native720 = [
  f.skyLighting({ litBounds: true, cacheWeatherGradients: true }),
  f.bilinearResolve(),
]
```

세 조합 모두 내부 비율은 1이다. 공간 보간에서는 지터를 끄고 TAA에서는 켠다. 하늘에는 512² 캐스케이드 2개를 사용했다. 제시한 [옵션](../../../../packages/rendering/src/features/lighting/sky.ts)을 쓰지 않는 호출에는 추가 지도가 생기지 않는다. 다른 카메라나 장치에 같은 효과가 있는지는 별도 증거가 필요하다.

## 1~4순위에서 확인한 것

1. **통합 깊이·HDR** 검사에서는 일반 인스턴스 414개와 광선 교차 구 2개, 지형을 같은 역깊이와 표면 첨부에 그렸다. [종류별 검사](measurements/groups.ko.md)에서 고정 표본의 깊이 오판이 없었다. 톤 매핑과 최종 출력은 프레임당 한 번이다. 표시 RGB와 표시 전 휘도는 따로 비교했다.
2. **근경 지형·재질** 검사에서는 0.25 m 간격의 상세 지형이 카메라를 따라 이동했다. 62.5 mm 높이의 띠가 모든 주행 프레임에서 관측됐다. 접점 최대 오차는 0.082 mm 미만이다. 경계 동률은 깊이 대조에서 제외했다. 재질과 산포의 기여는 함께 렌더링한 결과에 들어간다. 특정 재질의 물리적 정확도와 지형 셰이더만의 비용은 따로 입증하지 않았다.
3. **시간축·해상도** 조합 중 1080p TAA에서 정지 휘도 표준편차 평균은 6.8540 → 6.8259, 가림 해제 뒤 세 프레임의 선형 오차 p95는 70.4974 → 63.1336 cd/m²였다. 첫 프레임은 크게 개선됐지만 세 번째는 73.412 → 75.080으로 악화됐다. [최대 개선과 최대 악화](measurements/frames/index.html#taa)를 함께 공개했다. ⅔에서는 빠른 이동 중 참조와 다른 물체를 복원하는 문제가 남았다.
4. **대기·조명·그림자**의 갱신 기록을 보면 구름 그림자, 하늘, 돔, 환경광이 각각 32·32·32·8회 완성됐다. 150번의 바람 변경 이후 새 입력을 담은 첫 완성본은 151·153·155·155번이다. 이력과 갱신은 유지했다. [작은 광량 대조](measurements/probes.ko.md)에서 구름이 태양을 가릴 때 표면과 공중의 직접광은 40·50에서 10·12.5로 줄었다. 주행 성능에는 그림자 조회를 줄인 효과가 가장 뚜렷했다.

[WebGPU 720p](measurements/webgpu-720.ko.md) · [WebGPU 1080p](measurements/webgpu-1080.ko.md) · [WebGL 2 원본](measurements/webgl2.ko.md) · [WebGL 2 후보](measurements/webgl2-images.ko.md)

## 실기 종료와 재개 조건

- 720p와 1080p 원본·후보의 GPU 비용은 API별·설정별 독립 브라우저 최대 5회, 개선안은 최대 두 개로 끝냈다. WebGPU는 최초 40회, 후보 75회에서 예열을 뺀 GPU 시간 27,600개가 모두 유효했다. 목표를 충족한 조건은 즉시 끝냈다. 나머지는 상한을 소진했다.
- WebGL 2는 [소형 타이머 검사](measurements/probes.ko.md)에서 유효 표본 기준을 충족하지 못했다. 720p 기준 진단 20회의 경과 쿼리 4,800개 전부가 같은 요청의 벽시계에 0.35 ms를 더한 값을 넘었다. 별도 OpenGL 경로는 이 브라우저에서 컨텍스트를 생성하지 못해 필드 검사 시작 기록만 남았다. WebGL 2 개선안은 화면과 유휴 순서 진단에 한정했다. GPU 비용 본선과 1080p로 진행하지 않았다.
- 장치 손실이나 응답 시간 초과는 관측되지 않았다. 실행기가 다른 렌더러 또는 공유 잠금 때문에 브라우저를 시작하기 전에 보류한 일은 6건이었다. 소유자가 종료한 것을 확인한 뒤 진행했다. 새 장치를 열어 실패한 시간만 대체하거나, 누락된 GPU 시간을 CPU 값으로 치환하지 않았다.
- WebGPU의 마지막 [본선과 화면](measurements/webgpu-1080-spatial-weather.json.gz)은 1080p ⅔ 공간, `ecbc350e`, 299번까지다. 마지막 본선의 최대 할당 추정은 135,832,310바이트다. WebGL 2의 마지막 [기준 본선 진단](measurements/webgl2-720-taa-baseline.json.gz)은 720p TAA, `03eab09c`, 299번, 140,350,182바이트였다. 마지막 [화면 진단](measurements/webgl2-720-spatial-weather.json.gz)은 720p ⅔ 공간, `ecbc350e`, 299번까지다. 각 파일의 `runs[]` 또는 `capture`에서 `id`, `build`, `head`와 `data.start.hash`를 읽으면 브라우저 실행과 렌더러 판을 구분할 수 있다. 마지막 실기 요청은 [WebGL 2의 별도 순서 대조](measurements/webgl2-images.ko.md#실행-순서를-바꾼-유휴-대조) 239번까지다.

같은 입력의 실패한 조합을 다시 돌려 결과를 교체할 수 없다. WebGL 2는 동일 제출 구간을 측정하고 실제 경과를 넘지 않는 타이머 경로부터 확보해야 한다. 바뀐 경로는 필드, 소형 장면, 320×180, 720p 순서로 다시 자격을 확인한다. WebGPU ⅔ 복원에서는 지터 좌표와 가림 해제 경계의 참조 차이를 먼저 분리할 필요가 있다. ⅔ 공간에서는 구름 추적과 체적 적분이 느린 프레임에 겹치는 원인을 확인해야 한다. [작업 규칙](../../../../rules/development-mode/README.md)에 따라 재개하더라도 사용한 횟수를 합산한다. 05에서는 먼저 이 자료를 독립적으로 재계산한다.

## 검증 기록

WebGPU 5,520장, WebGL 2 2,880장으로 비용과 별도의 화면 8,400장을 비교했다. 독립 깊이 표본 1,168,638건 중 오판은 0건이었다. 접점 955,385건의 최대 오차는 0.081781 mm였다. 측정 뷰를 닫고 장치가 유휴 상태가 되면 두 API의 텍스처와 버퍼 개수가 0으로 돌아왔다. WebGPU 장치가 보관하는 레이아웃·샘플러 등과 실제 VRAM은 이 개수에 포함하지 않는다.

| 검사 | 확인한 범위 |
| --- | --- |
| 렌더링 패키지 | 테스트 508건 통과, 타입 검사 통과 |
| 주행과 계측 | 테스트 34건 통과, 렌더링 예제 타입 검사 통과 |
| [03 합성 검사](contract.check.mjs) | 두 기록 장치의 패스와 자원, 비율 전환과 컷 이력 통과 |
| [압축 기록 재계산](measurement.ko.md#보관-자료-재계산) | 화면과 비용 기록 35개, 순서 대조 8개 확인. 3개 설정이 이 장치의 WebGPU 기준 통과 |
| [측정판과 최종 소스](measurement.ko.md#최종-소스와-측정판-대조) | 23개 설정의 첫 프레임을 두 기록 장치로 대조했다. 원본 셰이더의 빈 줄·들여쓰기와 캐시 키 등을 제외하고 동일했다. |
| 비교 도구 | 비용 그래프는 320·390·1440 px, 화면 확대는 390·1440 px에서 로컬 Chrome으로 확인했다. PNG 12장의 모든 표시 채널을 캡처 지문과 대조했다. |

전체 문서 검사 6건 중 4건이 통과했다. 상대 링크와 색인 도달성 검사에서 보고한 끊긴 링크 139개, 미연결 문서 4개는 시작 커밋 `20e19c2d`와 목록까지 같았다. 아래 명령은 작업 사본의 루트에서 실행한다. 실기를 재시작하지 않는다.

```sh
npm --prefix packages/rendering run check
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.json
node --import tsx --test --test-concurrency=3 --test-reporter=spec packages/rendering/tests/*.test.ts
TSX_TSCONFIG_PATH=examples/rendering/tsconfig.json node --import tsx --test --test-concurrency=1 --test-reporter=spec examples/rendering/graphics/*.test.ts
node --import tsx docs/features/graphics/v1/contract.check.mjs
node --import tsx examples/rendering/graphics/recheck.ts
node --import tsx examples/rendering/graphics/verdict.ts
node --import tsx examples/rendering/graphics/report.ts
node --import tsx examples/rendering/graphics/relink.ts
node --import tsx --test --test-reporter=spec tests/docs.test.ts tests/ta-docs.test.mjs
```

입력과 수치 자료, 화면 지문과 두 쌍의 극값 비교용 PNG는 커밋했다. 전체 RGB와 실행별 원본은 같은 워크트리의 `artifacts/graphics-v1-04/`에 보관했다. 전체 RGB를 다시 비교하거나 새로운 원본 PNG를 추출하려면 로컬 원본이 필요하다.
