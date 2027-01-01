# 03 공간 관측의 실행 검증

[판정 기준](acceptance.ko.md#a17) · [창과 쌍](../../../tests/spatial-analysis/p0/windows.test.ts) · [청크·증분·작업자](../../../tests/spatial-analysis/p2/execution.test.ts) · [분할 실행](../../../tests/spatial-analysis/p2/partition.test.ts) · [장치 검산](../../../tests/spatial-analysis/device-case.mjs)

**현재 기본 실행은 CPU다.** 1,024² 이진 계수의 WebGPU 상주 입력은 중앙값 1.7 ms였고, 입력 복사와 업로드를 포함하면 5.4 ms였다. 같은 브라우저의 CPU는 5.1 ms였다. 작업자와 장치를 명시적으로 요청할 수 있다. 같은 서명에서 독립된 두 차례의 종단 개선이라는 자동 전환 기준을 충족하지 않았다.

## 재현

작업 트리 루트에서 실행한다. 장치 명령은 Playwright와 로컬 Chrome 실행 권한이 필요하다. 두 장치 모두 실제 브라우저와 엔진의 장치 계층을 사용한다. 출력 경로를 생략하면 원시 JSON을 표준 출력으로 보낸다. 보관된 측정과 나란히 비교하려면 새 파일을 지정한다.

```sh
node --import tsx --test tests/spatial-analysis/p0/windows.test.ts tests/spatial-analysis/p2/execution.test.ts
node --import tsx --test tests/spatial-analysis/p2/partition.test.ts
PH04=../procedural-material-03/artifacts/catalog/04 node --import tsx --test tests/spatial-analysis/p3/perception.test.ts
node --import tsx --test tests/spatial-analysis/p3/gameplay-physics.test.ts
node --import tsx tests/spatial-analysis/cost.mjs --output docs/features/spatial-analysis/evidence-03/cost.json
node --import tsx tests/spatial-analysis/device.mjs webgpu --output docs/features/spatial-analysis/evidence-03/webgpu.json
node --import tsx tests/spatial-analysis/device.mjs webgl2 --output docs/features/spatial-analysis/evidence-03/webgl2.json
```

원시 기록은 [Node](evidence-03/cost.json), [WebGPU](evidence-03/webgpu.json), [WebGL 2](evidence-03/webgl2.json)에 있다. 2027-01-01 06:02 UTC 기준 `b1eaeeae7ecdc332a0b20b7a2a8b9d2f70955173` 위의 03 작업본이다. 각 로그의 `environment`에 계측 시각·변경 대상과 요약값을 남겼다. Apple M1 Max, arm64, 논리 CPU 10개, AC 전원, Darwin 25.2.0, Node v22.16.0, Chrome 159.0.8154.113이었다. WebGPU는 apple metal-3, fallback=false, WebGL 2는 ANGLE Metal Apple M1 Max다. 드라이버 세부 버전은 미노출이다. 경로별 동시 요청은 하나이고 같은 호스트의 다른 작업은 통제하지 않았다.

## A05 · 경계와 소유권

[`windows`](../../../packages/engine/src/observation/analysis/windows.ts)는 첫 축이 가장 빠른 반열린 격자에서 기준점의 소유 영역과 이웃을 포함한 읽기 영역을 분리한다. `valid`는 전체 경계에서 읽기 영역을 자르고 `repeat`와 `clamp`는 바깥 좌표를 실제 셀에 대응시킨다. 내부 경계에서 이웃이 제공되지 않으면 부족한 창을 진단한다.

64²를 x=27에서 나눠 +1 수평 이웃을 독립 좌표 집합과 대조했다. 왼쪽 내부 1,664쌍, 경계 64쌍, 오른쪽 내부 2,304쌍으로 valid는 4,032쌍이고 repeat는 마지막 열 64쌍까지 4,096쌍이다. x=26 또는 27의 한 점을 제외하면 각각 4,030·4,094쌍, x=63은 4,031·4,094쌍이었다. 두 필드의 같은 평균 0.5에서 공분산 부호가 ±0.25로 갈린다. 물리 간격·가중치·3D 끝 조각도 대조했다.

## A17 · 청크와 재개

[`stream.open`](../../../packages/engine/src/observation/analysis/stream.ts)의 257×256, v=x 입력에 폭 64의 다섯 창을 적용했다. 마지막 열 256칸이 미도착이면 알려진 65,536개만 사용해 평균 127.5를 얻고 수평 256쌍도 미정으로 남긴다. 재개할 때 조각 4와 이웃 3을 다시 읽고 이미 검증된 2·1·0을 재사용했다. 결과는 유효 65,792개, 평균 127.99999999999989, valid 65,536쌍이다. 중복 소유와 훼손을 거부하고 직전 게시값을 보존했다. 미상과 미도착은 별도 상태다.

계획상 창·마스크·쌍 작업 배열의 최대 합은 693,248 B다. 1 B 부족하면 대여 전에 거부한다. 전체 사례에서 읽기 18회와 반납 18회, 입력 대여 6회와 반납 6회가 대응했다. 이 한도는 호스트 RSS 전체를 제한하지 않는다. 일반 `analysis.execute`의 분할 시험은 가중치·마스크가 있는 같은 크기 입력의 통계와 히스토그램을 64×32, 32×16 창으로 비교한다.

## A18 · 변경의 범위

- [기여 교체](../../../packages/engine/src/observation/analysis/incremental.ts)에서 8행 중 하나를 바꾸니 기존 행 그룹 집계의 누적 검사량은 8→9, 순서 의존 fold는 8→16이었다. 기여 트리는 잎 하나와 조상 2·1을 교체해 히스토그램 [2,1,2,3]을 얻었다. 판 계보·마스크 변경을 확인할 수 없을 때 전역 재평가한다.
- [래스터 실행](../../../packages/rendering/src/features/material/runtime-raster.ts)의 16² 중앙 한 칸을 바꾸면 반경 2 Gaussian 중간 창은 9², 이어지는 X 미분 창은 7²였다. 모든 셀을 별도 정식으로 다시 계산했다. 분기와 변경 이력 만료 시에는 16² 전체가 호출됐다.
- 높이 한 표본을 1.5에서 12로 옮기면 상·하위 두 집단의 차이가 −0.8→−0.4로 바뀐다. 8² 임펄스는 직류 이외의 모든 주파수를 직접 DFT와 비교했다. 5²의 연결점 삭제는 2×2 타일의 모서리와 반복 경계까지 4·8연결을 대조했다. 순위·DFT·성분 분할은 전역 의존으로 처리한다.

## A19 · 소유권과 작업자

[`batch.prepare`](../../../packages/engine/src/observation/analysis/batch.ts)는 후보별 대여 판을 확인해 사본을 전송한다. 세 작업자의 완료 순서는 c,b,a였고 응답 순서는 a,b,c였다. b만 취소되어 게시되지 않았다. 작업자 하나가 종료 코드 17로 끝난 경우 유효한 후보만 CPU에서 한 번 재시도하고 동료 결과를 유지했다. 원본 20 B의 분리는 0회, 대여 반납 5회, 종료 시 점유 0 B였다. 작업 배열 40 B가 필요한 경로에 39 B만 주면 실행 전에 거부했다. 권한 철회·판 불일치에는 재시도하지 않는다.

## A20 · 장치 판독과 실패 처리

[`spatialCounter`](../../../packages/rendering/src/device/spatial-analysis.ts)는 이진 u32 값 0·1과 제외값 2를 지원한다. 256개 단위의 유효 개수와 1의 개수를 각각 16비트에 담아 한 u32로 판독한다. 한 요청의 한도는 65,535개 묶음이다. 네 크기에서 기본 입력·첫 값 반전·마지막 값 반전·11개마다 제외를 각각 CPU 전수 계수와 맞췄다. 1,024²는 0이 748,982개, 1이 299,594개였다. 4,194,304 B를 올려 부분합 16,384 B를 읽었다.

- WebGPU에서 제출 중 권한 철회 시 33,088 B를 완료까지 유지했다. 장치 손실은 실제 장치 객체의 `destroy()`로 유발해 복구 가능한 요청만 CPU로 한 번 재시도했다. 물리 장치 장애는 재현하지 않았다.
- WebGL 2는 기본 CPU 실행이고 강제 GPU 요청에는 지원 불능을 반환했다. 명시적인 장치 상주 입력은 버퍼를 CPU로 되읽어 계산한다.
- 두 장치에서 철회 후 신규 읽기·재시도·게시가 각각 0회이고, 조기 반납도 0회였다. 대여 장부의 최대 예약은 WebGPU 16,842,752 B, WebGL 2 25,165,824 B였고 종료 후 모두 0 B였다. CPU 사본과 임시 버퍼가 포함된 예약량이다. 물리 VRAM은 미측정이다.

## A25 · 공통 유효 창과 패치

[`materialLocalFeatures`](../../../packages/rendering/src/features/material/spatial-perception.ts)는 두 캡처의 밝기 범위와 조명·해상도를 확인한다. 선형 [0,1] 휘도에서 두 마스크가 모두 유효한 완전한 11×11 창을 한 칸씩 옮긴다. σ=1.5의 가우시안 가중 모집단 평균·분산·공분산에 0.01²·0.03² 상수를 적용하고 모든 완전한 창의 SSIM을 산술평균한다. 8×8 비중첩 패치는 [평균 휘도, 내부 112개 수평·수직 변의 절대 휘도차 평균]을 보존한다. 두 특징의 외적 평균이 2×2 Gram 행렬이다. 두 행렬의 Frobenius 거리와 특징별 5% 단위 분위수 차이의 평균을 보고한다. 완전한 창이나 패치가 하나도 없으면 부족한 관측을 보류하고 계산 가능한 값은 남긴다. 기존 `materialPerception`의 16·32 패치 및 EMSS 계산은 유지한다.

[검산 6건](../../../tests/spatial-analysis/p3/perception.test.ts)에서 13×12 양 모서리 마스크의 유효 창 4개를 독립적인 2회 순회 식과 대조했다. 17×16 계단과 검정의 차이는 창 42개에서 SSIM 0.0001893141, 패치 4개에서 Gram 거리 0.312757599였다. 계단의 양쪽을 교환하면 패치 거리·Gram 거리는 0이고 SSIM만 변했다. PH04 분석 자료 경로는 `PH04`로 지정했다. 높이 영점만 바꾼 평면과 구에서 변위 없는 세 조명의 84,840픽셀은 그대로였고 두 기본 조명의 SSIM은 각각 1이었다. 이 결과나 모의 투표는 사람의 선호를 입증하지 않는다.

## A28 · 실제 월드의 이동과 제약

[검산 3건](../../../tests/spatial-analysis/p3/gameplay-physics.test.ts)에서 [`gameplay.within`](../../../packages/engine/src/observation/analysis/gameplay.ts)을 Operation의 count와 합성해 JSON 왕복 후 컴파일했다. 월드의 XM·ZM 성분을 `simulation.track`으로 구독하고 West의 x를 −1 m에서 1.5 m로 옮겼다. 반열린 구역 [0,2)×[−2,0) m 안의 개체 수는 증분 세션에서 1→2가 됐다. 별도 `simulation.select`와 `gameplay.survey`로 같은 이동을 읽은 밀도는 0.25→0.5개/m²였다.

별도의 세 칸에서 접근 가능한 면적은 4 m², 노출 시간은 1 s다. 같은 사건을 중복하고 접근 불가·미확정 사건을 더해도 집계는 1회, 빈도는 0.25회/(m²·s)다. 노출이 없으면 빈도는 미정이고, 확정이 1초 늦으면 빠진 1초를 따로 보존한다. 이동 비용·가시선 수·체류 시간은 공급자가 같은 관측 조건으로 준비한다. 이 검산은 접근 가능 비율, 거리 감쇠, 자원 수와 양, 시야, 활동량과 구역 간 편차를 확인한다. 플레이 결과와 승률은 평가하지 않았다.

[`physics.residuals`](../../../packages/engine/src/observation/analysis/physics.ts)는 [기존 제약식](../../../packages/engine/src/constraints/index.ts)의 부호 있는 성분과 크기를 사용한다. 거리 범위 [0,1] m 밖의 두 잔차 −0.25·+0.25 m에서 부호 평균 0, 평균 크기 0.25 m, 위반율 1을 얻었다. 비활성 제약은 제외 이유만 남기고 분모에서 뺐다. 허용 오차와 같은 0.25 rad는 별도 집단에서 위반율 0이었다.

## 종단 시간과 메모리

[입력과 순서](../../../tests/spatial-analysis/series.mjs)는 i mod 7이 2 미만이면 1인 u32 배열과 시드 73으로 고정했다. 마지막 사례는 257×256−1개로 마지막 묶음이 255개다. 첫 호출을 분리하고 경로마다 4회 예열 후 21쌍의 순서를 섞었다. 아래는 요청부터 소비 가능한 시점까지의 **중앙값 / p95**(11·20번째, ms)다. 각 브라우저 CPU는 같은 세션에서 잰 대조군이다. 0은 브라우저 타이머 분해능에 걸린 값이다. 상주 열은 최초 준비를 제외한다.

| u32 개수 | Node CPU | Worker 1개 | WebGPU 세션 CPU | WebGPU 준비 포함 | WebGPU 상주 | GL 세션 CPU | GL 준비·되읽기 | GL 상주·되읽기 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 4,096 | 0.0242 / 0.0515 | 0.2458 / 0.9284 | 0 / 0.1 | 1.0 / 1.2 | 0.8 / 1.1 | 0 / 0.1 | 14.4 / 15.3 | 9.9 / 10.5 |
| 65,536 | 0.2147 / 0.5749 | 0.5556 / 1.6850 | 0.3 / 0.4 | 1.4 / 1.6 | 0.9 / 1.1 | 0.3 / 0.3 | 15 / 16 | 9.8 / 10.7 |
| 1,048,576 | 2.9363 / 5.2453 | 5.9028 / 8.9020 | 5.1 / 5.4 | 5.4 / 6.3 | 1.7 / 2.0 | 3.9 / 4.2 | 21.2 / 22.1 | 13.5 / 14.3 |
| 65,791 | 0.2271 / 1.1787 | 0.9904 / 4.8444 | 0.4 / 0.4 | 1.5 / 1.7 | 0.9 / 1.0 | 0.3 / 0.3 | 15 / 15.9 | 10 / 10.7 |

1,024²의 독립 계측을 보면 다음과 같다. 구간별 중앙값의 합은 종단 중앙값과 다를 수 있다.

- [Node 측정](../../../tests/spatial-analysis/cost.mjs)은 크기별 별도 프로세스에서 했다. 작업자 시작 216.3293 ms, 복사 0.3007 ms, 왕복 5.2665 ms, 작업자 계산 2.6699 ms, 통신·스케줄링 2.3686 ms였다. 작업자 26회 반납 후 점유 0 B다. 입력 준비 1.3477 ms, 256개 블록 하나 교체 0.0062 ms, Map 적중 0.0004 ms, 바이트 직렬화·복원 0.2904 ms는 호스트 대조군이다. 영속 저장소의 조회 시간은 측정하지 않았다.
- 자식 프로세스 최대 RSS는 261,242,880 B다. 주 격리 환경에서 표본별 최대 힙 사용량 11,889,104 B, 외부 57,005,717 B, 배열 버퍼 67,134,585 B를 기록했다. 각 지표의 범위와 시점이 달라 합산하지 않는다. 시험 입력 보유량 8,388,608 B, 작업자 최대 예약 12,582,912 B, 직렬화 중 겹치는 배열 16,777,216 B다.
- WebGPU 최초 상주 준비에서 복사 2.5 ms, 업로드 1.1 ms를 썼다. 상주 판독 대기 1.1 ms, 결과 읽기 0.5 ms, 장치 타임스탬프 중앙값과 p95는 모두 0.262144 ms였다. WebGL 2 상주 판독은 읽기 12.1 ms, CPU 계산 1.5 ms였다.

이 결과의 범위는 이진 개수와 두 구간 합이다. 임의 히스토그램·FFT·전체 재질 분석의 GPU 성능, SIMD/WASM, 원격 실행, 다중 작업자의 처리량은 여기서 검증하지 않았다.
