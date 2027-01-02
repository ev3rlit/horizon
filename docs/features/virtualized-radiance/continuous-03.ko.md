# 연속 제출과 정지 관측 도구

[인수 시험 §4](acceptance.ko.md#budget)의 독립 실행 측정을 위한 03 Ultra 도구다. 독립 합성 장면을 사용한다. 서울 장면의 품질과 기본 도시 규모의 성능은 이 시험으로 판정할 수 없다.

## 실행과 재검산

저장소 루트에서 실행한다. 같은 폴더에는 동일한 브라우저와 동일한 렌더러 번들의 한 묶음만 둔다. GPU 실행끼리 겹치지 않도록 공용 잠금을 사용한다. 각 호출은 다른 브라우저 프로필에서 시작하며 준비 프레임을 버리지 않는다.

```sh
node --import tsx packages/rendering/tools/radiance-continuous.ts all all artifacts/radiance-continuous both
node --import tsx packages/rendering/tools/radiance-continuous-replay.ts artifacts/radiance-continuous
```

`both`는 WebGPU와 WebGL 2 각각 동작 3회, 정지 1회를 직렬 실행한다. 실행 중 일부가 실패하면 빠진 회차만 별도로 실행할 수 있다. 다음 명령은 각각 WebGPU 첫 동작, WebGL 2 정지, WebGPU 진단 한 회의 예다. 한 페이지의 측정 제한은 90초다. 진단은 처리량 통계에서 제외한다.

```sh
node --import tsx packages/rendering/tools/radiance-continuous.ts webgpu 1 artifacts/radiance-partial motion
node --import tsx packages/rendering/tools/radiance-continuous.ts webgl2 1 artifacts/radiance-partial still
node --import tsx packages/rendering/tools/radiance-continuous.ts webgpu 1 artifacts/radiance-partial trace
```

- `radiance-continuous.ts`가 `withGpuPage`로 `tests/gpu/radiance-screen.entry.ts`를 열고 시드 703, 60 Hz의 고정 입력으로 `draw(tick)`을 실행한다. 카메라와 광원을 바꾸는 동작은 tick 0~719다. 정전 전 0~419, 정전 420~449, 복전 후 450~719를 분리한다. 정지는 tick 719를 첫 RAF부터 최소 60초 동안 반복한다.
- 세션별 `<api>-<회차>-<종류>-<UUID>.json`은 입력 순서, 원천 판, 제출 번호, RAF 시각, 호출 전후 시각, CPU와 GPU 타이머, 전송량과 메모리 원장이다. 번들 SHA-256, tick 배열 SHA-256, Git HEAD, 브라우저·GPU·전원 정보와 CSS 크기를 함께 남긴다. 실행 환경에서 얻지 못한 정보는 null이다. Git HEAD는 커밋 전 변경을 포함하지 않으므로 번들 지문을 함께 확인한다.
- `*.summary.json`은 원장 SHA-256과 통계를 담는다. `radiance-continuous-replay.ts`는 GPU 없이 원장으로부터 요약을 다시 만들고 저장한 요약과 대조한다. 입력·원천 판·제출 누락, 숨은 화면, 1920×1080 이외의 버퍼와 뷰포트, 잘못된 시계나 GPU 귀속, 혼합 빌드, 중복 세션을 거절한다. 빠진 회차가 있으면 `missing`에 남기고 종료 코드 1을 반환한다. 재검산 성공은 원장 일관성에 대한 결과다.

## 해석과 한계

- `browserSetupMs`는 번들 생성과 브라우저 준비를 포함한다. `openMs`는 장면 열기, `openToFirstSubmitMs`는 열기 시작부터 첫 그리기 호출 반환까지다. `firstSubmitMs`는 문서 시간축의 첫 반환 시각이다. 첫 유효 조명이 표시되는 시각은 별도로 측정해야 한다.
- `raf`와 `submit`은 각각 브라우저 콜백 시각과 그리기 호출 반환 시각을 사용한다. 동작 회차는 719개 간격으로 초당 빈도, 간격 분산, 두 주기 초과 횟수를 구한다. p50·p95·p99는 오름차순에서 표본 수와 비율을 곱해 올림한 순위다. 719개 간격의 p95는 684번째다.
- GPU 타이머가 늦게 도착하면 `gpuFrame`으로 원래 제출에 귀속한다. 중복 보고는 한 번만 집계하고 누락 수를 공개한다. 구간별 GPU 시간은 유효한 표본의 분포다. 장치가 계산한 프레임 내 패스 시간의 합집합을 사용한다. GPU 완료의 절대 시각과 여러 프레임에 걸친 합집합은 이 API에서 얻지 못한다.
- `estimatedBytes`는 렌더러 추정치이며 실제 장치 상주량이나 교체 최고점을 보증하지 않는다. JS 힙은 60회마다 얻은 표본으로 측정 원장 자체도 포함한다. 처음과 끝의 차이만으로 누수 여부를 단정할 수 없다. 시간 분산은 제출 간격 기준이다. 픽셀의 시간 분산과 참조 대비 잔상은 읽기 전용 진단에서 별도로 검증한다.
- `trace`는 별도 세션에서 브라우저 성능 표식과 CDP의 합성·교환·표시 관련 이벤트, 추적 손실 여부를 기록한다. 헤드리스 환경에서는 제출과 물리 화면의 고유 표시를 일대일로 대응시킬 수 없어 `display.unknown`을 유지한다. 실제 60 fps, 고유 표시의 간격 p95 ≤ 1/60초, 누락·반복 0건 및 편집 입력→표시 지연은 미판정이다. 화면마다 검증된 표시 번호·시각이 별도로 제공될 때만 `inspectSubmissions`에서 표시 간격을 판정할 수 있다.

## 검증기 시험

```sh
node --import tsx --test packages/rendering/tests/radiance/continuous.test.ts
node_modules/.bin/tsc -p packages/rendering --noEmit --pretty false
```

CPU 검증기 시험 5건과 렌더링 패키지 타입 검사를 통과했다. 지연·중복 GPU 표본, 손상된 원장, 별도의 표시 시각, 60초 경계, 혼합 빌드와 누락 회차를 인공 입력으로 검증했다. 이 결과에 GPU 실행 성능은 포함되지 않는다.

## 2027-01-01 · 03 실측

[압축한 제출 원장과 요약](continuous-03.json.gz) · [회차별 결과](continuous-03.json) · [광량과 가림 검산](screen-03.ko.md)

Apple M1 Max, 외부 전원, Chrome 159.0.8154.113, ANGLE Metal 26.2, Node 22.16.0에서 두 API의 회차 8개를 각각 새 세션으로 실행했다. 화면 경로는 `600c81cf`, 측정 번들 SHA-256은 `0b6aa002f55f0d8f5c749ef7a95fc3247c46911b20759f4cc348a856ff39e878`이다. 같은 판의 표면 좌표로 적분하고 진단 화면의 표시 이득은 1/8이다. 별도 매질 패스와 진단 읽기는 제외했다. 이 측정은 합성 장면에서 연속 제출을 확인한 결과다. 일부 WebGPU 동작 구간에 CPU 회귀 시험도 진행했으므로 백엔드 순위와 최적화 효과를 판정하는 비교군으로 사용하지 않는다.

| 장치 | 구간 | 제출 수 | RAF Hz | 제출 반환 Hz | CPU p95 ms | GPU p95 ms | GPU 표본 누락 | 열기→첫 반환 ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| WebGPU | 동작 1 | 720 | 59.919 | 59.992 | 0.630 | 6.775 | 1 | 382.890 |
| WebGPU | 동작 2 | 720 | 60.002 | 60.129 | 0.700 | 6.560 | 3 | 108.335 |
| WebGPU | 동작 3 | 720 | 60.002 | 60.051 | 0.640 | 5.921 | 3 | 102.750 |
| WebGPU | 정지 | 3,602 | 60.002 | 60.012 | 0.585 | 6.452 | 2 | 104.765 |
| WebGL 2 | 동작 1 | 720 | 59.836 | 60.146 | 0.605 | 6.692 | 5 | 268.025 |
| WebGL 2 | 동작 2 | 720 | 60.002 | 60.158 | 0.620 | 7.357 | 5 | 125.230 |
| WebGL 2 | 동작 3 | 720 | 59.919 | 60.092 | 0.700 | 7.457 | 4 | 130.455 |
| WebGL 2 | 정지 | 3,602 | 60.002 | 60.027 | 0.575 | 7.711 | 6 | 121.750 |

총 11,524회 제출 중 GPU 표본 29건이 없다. 시각 귀속이 가능한 표본만 집계했다. 각 회차의 RAF 간격 p95는 16.67 ms였다. 60초 정지는 두 장치에서 각각 3,602회 제출했고 최초 전송 526,776 B 이후 Field 업로드는 0 B였다. 동작은 719번의 노출 변경에 매번 32 B를 더해 549,784 B였다. 렌더러 추정 메모리는 58,590,036 B로 일정했지만 정지 중 JS 힙의 최초·최후 표본 차이는 각각 +9,718,914 B, +16,283,863 B다. 측정 원장 할당과 GC 영향이 분리되지 않았다. 메모리 누수 부재나 표시율 달성은 판정할 수 없다.

동작 입력은 초당 60틱이다. 180~209틱은 GI를 끄고 300~539틱은 좌우 점등을 교체한다. 정전은 420~449틱이고 카메라와 차폐판은 매틱 이동한다. 입력이 달라도 소등 구간의 선형 출력은 동일한 0일 수 있다. 서로 다른 제출 번호를 고유 표시 수로 세지 않는다.

### 저장본 검산

별도 GPU 없이 원시 기록으로부터 각 회차의 통계를 재계산하고 저장한 해시와 요약을 대조한다. 실행 폴더와 압축 저장본의 재검산 출력이 일치했고 누락 회차는 없었다.

```sh
node --import tsx packages/rendering/tools/radiance-continuous-replay.ts docs/features/virtualized-radiance/continuous-03.json.gz > /tmp/radiance-03-cohort.json
cmp /tmp/radiance-03-cohort.json docs/features/virtualized-radiance/continuous-03.json
```

새 실행의 원장은 첫 번째 인수에 원본 폴더를 넣고 두 번째 인수에 새 `.json.gz` 경로를 지정해 저장한다. 모든 회차가 있어야 하며 기존 파일은 덮어쓰지 않는다.

### 독립 합성 진단

`node --import tsx packages/rendering/tools/radiance-continuous.ts all 1 artifacts/radiance-trace trace`로 두 백엔드를 추가 실행했다. Chrome 추적이 보고한 자료 손실은 없었다. 각각 720개의 입력 표식이 있었지만 WebGPU의 DrawFrame과 Display::DrawAndSwap 이벤트는 각각 722·727개, WebGL 2에서는 721·728개였다. 어느 쪽에서도 물리 표시 완료와 원천 판을 하나씩 대응할 수 없었다. 이 두 실행은 위 8개 성능 원장에 포함하지 않았다.
