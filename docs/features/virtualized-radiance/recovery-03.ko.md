# 03 · T09 장치 손실과 복구

**WebGPU와 WebGL 2에서 각각 세 번 장치를 잃은 뒤 직접광·GI·거울 관측을 복구했다.** 이전 완료와 손실 도중의 읽기를 게시하면 두 장치에서 모두 `render.deviceLost`가 발생했다. 복구 중 정전 편집을 반영한 새 장치의 첫 GI 관측은 직접광과 간접광 모두 0이었다.

## 소유권과 게시

[openFieldView](../../../packages/rendering/src/radiance/recovery.ts)는 장치 생성 함수, 뷰 선언과 Field 패스를 받는다. Field의 판과 권한은 호출자가 보유한다. 뷰는 [기존 렌더러의 복구](../../../packages/rendering/src/host/renderer.ts)를 통해 같은 백엔드의 새 장치를 얻는다. 렌더러가 이전 월드별 자원과 읽기 결과를 비우고 뷰를 다시 만드는 동안 `ready()`는 새 실행 계획을 기다린다. 장치를 교체해도 시뮬레이션 시간을 진행시키지 않는다.

- `capture`는 제출할 때와 읽기 완료 때 원천의 `guard`를 실행한다. 소비자가 완료를 보관했다면 게시 직전에 결과의 `guard()`도 호출한다. 새 장치에서 제출 번호가 1부터 다시 시작해도 이전 장치나 다른 세대의 완료는 거부한다.
- `replay: true`이면 손실 중이던 읽기를 같은 원천과 프레임 입력으로 한 번만 다시 제출한다. 교체 중 원천이 변경되거나 권한이 만료되면 재사용할 수 없다. `dispose()`는 뷰와 소유 장치를 닫는다.
- [두 창 예제](../../../examples/rendering/radiance-band/scene.ts)는 에디터와 독립 실행 양쪽에서 이 API를 쓴다. 읽는 도중 손실이 발생하면 한 번 다시 그린다. 유휴 상태에서 잃은 출력은 다음 그리기 요청에서 채운다.

## 재현

```sh
node --import tsx --test packages/rendering/tests/gpu/radiance-recovery.test.ts
```

[실기 진입점](../../../packages/rendering/tests/gpu/radiance-recovery.entry.ts)이 Chrome Metal의 독립된 1920×1080 캔버스 두 개에 [기존 G03 입력](../../../packages/rendering/tests/gpu/radiance-receiver.entry.ts)을 연결했다. 같은 ID와 같은 관측 판을 사용하는 GI 수신면 뷰와 거울 뷰를 서로 다른 장치에 두었다. WebGPU에서는 실제 `GPUDevice.destroy()` 후 `GPUDevice.lost.reason`이 `destroyed`인 것을 확인했다. WebGL 2에서는 `WEBGL_lose_context`로 손실을 유발해 `webglcontextlost`와 `isContextLost()`를 확인하고, 20 ms 후 복구를 요청한 뒤 `webglcontextrestored`와 컨텍스트 상태를 확인했다. 같은 캔버스의 WebGL 컨텍스트가 돌아오면 새로운 Everlight 장치와 자원을 만든다.

[시험](../../../packages/rendering/tests/gpu/radiance-recovery.test.ts) 두 건이 통과했다. 아래는 첫 실행에서 손실 요청부터 새 뷰 준비까지의 단일 측정값이다. WebGL 2의 20 ms 대기 시간을 포함하며 장면 렌더와 결과 읽기 시간을 제외했다.

| 대상 | 장치 세대 | WebGPU ms | WebGL 2 ms | 새 장치 첫 전송 표본 |
| --- | --- | ---: | ---: | ---: |
| GI 수신면의 같은 판 재제출 | 1 → 2 | 6.930 | 37.150 | 22 |
| 거울의 진행 중 요청 재시도 | 1 → 2 | 7.005 | 40.350 | 8 |
| GI 복구 중 정전 편집 | 2 → 3 | 6.065 | 42.455 | 22 |

첫 GI 손실 중에도 독립 거울 장치는 세대 1과 값 3을 유지했고 8개 표본을 재사용해 새 전송량은 0이었다. 거울 손실 때에는 기존 GI 관측의 권한이 유지됐다. 복구 뒤 이전 판의 거울 관측을 정전 판에 게시하면 `Stale band submission`으로 거부됐다.

## 선형 수치

지오메트리 판은 7로 유지했다. 두 장치의 최초와 복구 후 관측값이 같았다. GI 합계의 CPU 기준은 2.7150775768529125 W/m², 장치값은 2.7150774002075195 W/m²로 절대 오차는 1.77×10⁻⁷ W/m² 이하였다. 직접광과 간접광은 각각 W/m², 거울은 W/(m²·sr)다.

| 관측 시각 | 장치 직접광 | 장치 간접광 | 수신 지지율 | 거울 |
| ---: | ---: | ---: | ---: | ---: |
| 4 · 손실 전과 복구 후 | 2.25682402 | 0.45825350 | 1 | 3 |
| 7 · 정전 | 0 | 0 | 1 | 0 |
| 8 · 재점등 | 2.25682402 | 0.45825350 | 1 | 3 |

실제 API로 요청한 장치 손실과 복구를 검증했다. 물리적 GPU 분리, 운영체제 재시작, 복수 창 전체의 동시 장치 중단, 수십만 광원의 복구 시간은 이 시험에 포함하지 않았다. 04에서는 재전송량과 복구 비용을 반복 측정하고 05에서는 복구 중 권한 철회 및 대규모 장면의 재현을 독립 검증해야 한다.

## 예제 회귀

```sh
node --import tsx --test --test-concurrency=1 packages/rendering/tests/gpu/radiance-band.test.ts packages/rendering/tests/gpu/radiance-recovery.test.ts
node --import tsx packages/rendering/tools/radiance-band-hosts.ts
node_modules/.bin/tsc -p packages/rendering --noEmit --pretty false
node_modules/.bin/tsc -p examples/rendering/tsconfig.joint.json --noEmit --pretty false
```

복구 경로를 예제에 연결한 뒤 두 창 3건과 T09 2건을 함께 다시 실행해 5건 모두 통과했다. 타입 검사 두 건과 변경한 TypeScript 네 파일의 서식 검사도 통과했다. Chrome 159.0.8154.113에서 [호스트 재생](../../../packages/rendering/tools/radiance-band-hosts.ts)은 에디터·독립 실행과 WebGPU·WebGL 2의 네 조합에서 각각 45개 판의 표시값을 확인했다. 호스트 재생의 범위는 일반적인 점등 교체, 가림막, 정전과 원복이며 강제 손실은 위의 독립 T09 시험에서 실행했다.

### 뷰 생성 전 실패

호스트 모듈 ID가 중복되면 렌더러 생성이 뷰를 열기 전에 실패한다. 이때 이미 연 장치를 반납하도록 정리 범위를 넓혔다. [초기화 실패 회귀](../../../packages/rendering/tests/radiance/recovery.test.ts)는 같은 ID를 주고 장치 해제 1회를 확인한다. `node --import tsx --test packages/rendering/tests/radiance/recovery.test.ts`로 1건 통과했다.

## FHD 원천과 화면 전체의 재생성

위 T09에 [전체 수광면](screen-03.ko.md)을 추가해 같은 명령으로 다시 실행했다. `node --import tsx --test packages/rendering/tests/gpu/radiance-recovery.test.ts`의 기존 2건과 새 2건이 통과했다. 각 장치에서 131,072셀·45개 GI 주소를 가진 화면을 1세대에서 읽었다. 두 번의 실제 API 손실로 2세대와 3세대를 새로 열고, 두 번째 장치를 교체하는 중에 전원을 껐다.

| 입력 | WebGPU와 WebGL 2의 선형 출력 검사 | Field 전송 B |
| --- | --- | ---: |
| 처음 열기 | 점등 지점 합계 7.42855930 W/(m²·sr) | 526,776 |
| 첫 복구 | 이전 완료는 `render.deviceLost`. 8,294,400개 성분의 최대 절대 차이 0 | 526,776 |
| 두 번째 복구 | 첫 유효 소등 화면에서 0이 아닌 성분 0개 | 526,776 |
| 복전 | 8,294,400개 성분의 최초 대비 최대 절대 차이 0 | 32 |

표는 전체 판의 수치 복원과 전송량을 다룬다. 손실이나 복구 시간에 대한 반복 성능 시험은 아니다. 같은 시각의 표면을 다시 열었을 때 계수와 원천 판, GI 주소에 잘못된 이전 장치의 결과가 섞이지 않아야 한다.
