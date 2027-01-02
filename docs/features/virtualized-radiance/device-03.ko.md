# Virtualized Radiance · 03 장치와 편집 환경 검증

**두 창의 점등을 교체하면 평균은 5를 유지하고 거울은 10에서 0으로 바뀐다.** 같은 선언으로 에디터와 독립 실행을 열어 WebGPU와 WebGL 2에서 확인했다. [선형 수치와 제출별 계측](device-03.json)에 CPU 기준값과 GPU 읽기 결과를 함께 남겼다.

## 선언과 실행

1. [두 창의 선언](../../../examples/rendering/radiance-band/scene.ts)은 500~600 nm 대역, 패널 기저, 두 발광장과 한 가림막을 갖는다. 매 편집은 같은 월드·세대에서 새 판을 고정하고 [compileFieldScene](../../../packages/rendering/src/radiance/field-program.ts)으로 읽는다.
2. [bandPass](../../../packages/rendering/src/radiance/device.ts)는 필드 자료와 관측 목록으로 렌더링 문서와 호스트를 만든다. 장면의 기하와 관측에서 얻은 방향 가중치·투영 입체각을 CPU에서 준비하고, 발광량과 가중치의 곱을 GPU에서 관측별로 합산한다. 왼쪽 창, 오른쪽 창, 먼 시점과 거울은 W/(m²·sr), 벽은 W/m²다. 막대그래프는 값 10을 각 축의 최대 높이로 표시한다. 단위 사이의 변환은 없다.
3. `update`는 입력과 검증을 모두 처리한 뒤 새 판을 게시한다. 기하가 고정되면 응답 행렬을 유지하고 발광 자료의 변경 범위만 기존 Field 업로드 경로로 전송한다. 가림막이 움직이면 행렬을 재계산한다. 최소 저장량을 예산에 대조하고 다른 세대, 시간 역행, 동일 시점·판의 다른 자료, 대역과 기저 불일치, 지원량 변경을 거부한다. 비동기 자료를 소비하기 전 `guard`로 제출한 관측이 여전히 유효한지 확인한다.
4. [두 호스트가 공유하는 조작부](../../../examples/rendering/radiance-band/viewer.ts)에서 점등 위치 교체, 가림막, 정전, 원복을 선택한다. 그래프와 숫자는 GPU 선형 출력에서 읽는다. 기존 에디터의 예제 목록에 항목을 추가했다. 서울 장면이나 기존 장면의 소품은 사용하지 않는다.

## 재현

워크트리 루트에서 다음 명령으로 각 호스트를 실행할 수 있다. 기본 장치는 WebGPU다. WebGL 2를 선택하려면 독립 실행 URL에 `?api=webgl2`, 에디터 URL에 `&api=webgl2`를 붙인다.

```sh
npm run demo:graphics
# http://127.0.0.1:5198/rendering/radiance-band/
npm run dev --prefix packages/editor
# http://127.0.0.1:5743/?sample=radiance-band
```

다음 시험은 저장소 GPU 잠금을 사용하므로 순차 실행한다.

```sh
node --import tsx --test --test-concurrency=1 packages/rendering/tests/gpu/radiance-band.test.ts packages/rendering/tests/gpu/radiance.test.ts packages/rendering/tests/gpu/radiance-gi.test.ts
node --import tsx packages/rendering/tools/radiance-band-hosts.ts
node_modules/.bin/tsc -p packages/rendering --noEmit
node_modules/.bin/tsc -p packages/editor --noEmit
node_modules/.bin/tsc -p examples/rendering/tsconfig.joint.json --noEmit
```

첫 GPU 실행은 격리 환경에서 프로세스 확인이 거부됐다. GPU 잠금과 로컬 브라우저 권한으로 재실행했다. 독립 호스트에서 누락됐던 cinematic/data 진입 경로를 [공통 소스 매핑](../../../examples/rendering/tsconfig.joint.json)에 추가한 뒤 두 호스트의 브라우저 오류도 검사했다.

## 결과

- [GPU 시험](../../../packages/rendering/tests/gpu/radiance-band.test.ts)과 기존 T03·G02·G03 총 7건 통과. 타입 검사 세 건 통과.
- [실제 호스트 재생](../../../packages/rendering/tools/radiance-band-hosts.ts)은 Chrome 159.0.8154.113에서 2개 호스트 × 2개 장치 조합을 통과했다. 각 조합에서 초기 상태, 점등 교체와 원복 20쌍, 가림막 개폐, 정전과 원복을 합쳐 총 45개 판의 표시 숫자를 검사했다. 클릭 후 소수 넷째 자리까지 대조했다.
- 1920×1080 진단 화면에서 장치별 7회 제출, 제출마다 선형 관측 5개를 읽었다. 벽의 CPU 값 3.7613734422705374와 GPU 값 3.761373519897461의 차이가 두 장치 모두 최대 절대 오차 약 7.76×10⁻⁸ W/m²였다. 다른 네 관측은 이 입력에서 일치했다. 가림과 정전 시 벽과 거울의 잔여값은 0이었다.
- 단일 대역 자료는 두 입력 래스터와 출력 텍스처를 합쳐 136 B다. 매 제출의 업로드 표본 수는 14, 2, 12, 11, 1, 0, 1로, float32 페이로드 합계 164 B였다. 총 98개 중 57개 표본을 재사용했다. 전체 뷰의 렌더링 자원 추정치는 24,883,928 B다. 드라이버의 실제 상주량과 버스 패딩은 미측정이다.
- 기존 측광 경로 T03은 발광면 1·4·64개와 순서 반전에서 가린 결과가 기준 대비 1이었고, 그림자 64개가 누락된 대체 경로도 1이었다. GI v1의 별도 96×96 회귀에서는 두 장치에서 지원 픽셀 8,086개, 잘못된 소유자 0개, 합계 오차 0.000488162, 연결 제거와 복구 시 직접광 차이 0이었다.

| 진단 화면 7개 표본의 중앙값 (ms) | WebGPU | WebGL 2 |
| --- | ---: | ---: |
| 관측 준비 및 편집 | 0.310 | 0.325 |
| 렌더러 CPU | 0.765 | 1.740 |
| 전체 GPU | 0.393 | 0.801 |
| 대역 적분 패스 GPU | 0.066 | 개별 타이머 없음 |
| 렌더 호출부터 결과 읽기까지 | 2.435 | 7.000 |

GPU 시간은 제출 판에 대응한 기존 렌더러 타이머다. WebGPU의 양자화된 0 ms 표본은 연산이 없었다는 의미가 아니다. 진단용 결과 읽기를 포함하므로 이 수치로 표시율을 판정할 수 없다.

## 경계

이 두 창 시험은 투명한 공기 중 고정 관측 목록의 직접 기여를 대상으로 한다. GPU가 전체 가림을 독립적으로 재계산하거나 10만 광원을 한 번에 합산하지 않는다. 입력 래스터의 각 축 한도는 8,192이며 기본 자원 한도는 64 MiB다. [대규모 집계](device-scale-03.ko.md), [매질](device-transport-03.ko.md)과 [GI의 방사량 경로](device-receiver-03.ko.md)를 동일 GPU 프레임에 연결한 품질과 성능은 미검증이다. 04의 구간별 720개 표시, 세 세션 반복, 입력 지연과 60초 정지 관측, 독립적인 05 교차 검증은 남아 있다.
