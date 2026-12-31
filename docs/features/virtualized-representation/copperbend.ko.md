# Copperbend · 수관 위를 가로지르는 15초

[새 장면 · 강 건너의 풀밭에서 이삭까지](meadow.ko.md) · [03 구현 기록](implementation.ko.md) · [원래 인수 조건](acceptance.ko.md) · [장면 선언](../../../examples/rendering/copperbend/scene.ts) · [관측에 따른 표현](../../../examples/rendering/copperbend/forest.ts)

**04 Persistent · 2026-12-31.** 가까운 전나무 가지 사이로 출발한다. 능선 너머로 물길이 드러나고 비탈의 숲이 설산 아래까지 이어진다. 사용자가 요청한 것은 수십만 그루가 자라는 듯한 풍경이다. 배치한 모든 나무를 독립 메시로 그리고 싶다는 뜻으로 해석하지 않았다. 이 예제의 개선 실험과 [기존 Valley 인수 시험](acceptance.ko.md#measure)은 입력과 규모의 정의가 다르다.

**후속 식생판.** 새 시점 `8`에서 `Space`로 강변 초원까지 내려간다. `V`로 원경의 풀을 켜고 끄면 같은 시각의 차이를 볼 수 있다. [풀과 나무의 표현, 거리별 검증과 성능](meadow.ko.md)은 새 경로의 기록이다. 아래 04A와 04B1은 이 변경 전에 완료한 첫 판의 실험이다.

**유역 실험.** `9`에서 [강 수위와 물길, 침수 이력, 숲의 빈틈](copperbend-fields.ko.md#experiment)을 바꾼다. `npm run build:copperbend`가 만드는 `artifacts/copperbend/watershed.html`은 이 시점으로 바로 열린다. 아래의 성능 기록은 필드 도입 전의 측정이다.

**숲의 형성.** `0`에서 [씨앗이 들판에 도착한 뒤 50년 동안 생긴 숲](copperbend-fields.ko.md#formation)을 살펴본다. 같은 빌드의 `artifacts/copperbend/forest.html`로 바로 열 수 있다. 모든 시점의 나무 수와 위치, 수종과 키는 이 과정에서 정해진다.

## 한 장면을 여는 방법

Node.js 24에서 저장소 루트를 기준으로 실행한다.

- `npm run build:copperbend`로 `artifacts/copperbend/index.html`과 `grassland.html`을 만든다. 각각 코드를 내장하므로 Chrome에서 직접 열 수 있다. 후자는 8번 경로를 자동으로 재생한다.
- `npm run demo:graphics`를 실행하고 [그래픽 갤러리](http://127.0.0.1:5198/rendering/demos/)의 **D23 COPPERBEND**를 고른다. [독립 경로](http://127.0.0.1:5198/rendering/copperbend/)에서도 같은 장면을 연다.
- `npm --prefix packages/editor run dev`를 실행하고 출력된 주소에서 `/?project=open`을 열어 **COPPERBEND**를 고른다. 직접 열 때는 `/?sample=copperbend`를 쓴다. 두 진입점 모두 [같은 뷰어](../../../examples/rendering/copperbend/viewer.ts)를 사용한다.

| 조작 | 결과 |
| --- | --- |
| `Space` | 15초 경로를 재생하거나 일시 정지한다. |
| `1` · `2` · `3` · `4` | 강의 굽이, 물가, 능선의 침엽수, 상공으로 이동한다. |
| `5` · `6` · `7` · `8` | 들꽃 비탈, 물가 산책길, 강둑 숲길, 강변 초원 하강을 고른다. |
| `0` · `9` | 숲을 처음부터 기르는 실험과 그 숲의 강변을 하루씩 바꾸는 실험 사이를 오간다. |
| `V` | 화면을 고정하고 원경 풀 무늬와 대표 포기를 함께 켜고 끈다. |
| 드래그, 방향키, `WASD`, `Q/E`, `Shift` | 시선을 바꾸고 자유 비행한다. |
| 숲 클릭 · `I` | 카메라와 시간을 고정하고 선택 구역과 원본 선언을 연다. 나무 밀도, 풀과 들꽃, 원경의 풀, 잔가지와 어린잎을 바꾸고 원복·재적용할 수 있다. |
| `G` · `H` · `R` | 측정 창을 열거나 도구 모음을 숨기거나 현재 시점을 초기화한다. |

`?api=webgpu&h=2160&view=2`로 4K 강변, `?api=webgl2&h=1080&play=1`로 FHD 비행을 연다. `seed=941`처럼 다른 양의 정수로 다른 산림을 시험할 수 있다. 시드 703을 위해 카메라 경로를 설계했다. 브라우저의 창 크기와 관계없이 출력은 지정한 16:9 해상도를 유지한다. CSS가 창에 맞춰 표시한다.

## 무엇을 보고 만들었나

[Snake River Overlook의 실제 풍경 사진](https://daytripnomad.com/best-scenic-drives-in-usa-parks/)에서 물길과 함께 휘어지는 밝은 활엽수 띠, 뒤쪽 침엽수의 어두운 밀도와 청회색 산의 겹침을 살폈다. [관찰한 사진](https://daytripnomad.com/wp-content/uploads/2023/04/Grand-Teton-and-Yellowstone-Tours-1024x683.jpg)은 정지 구도와 색 분포를 비교하는 데만 썼다. 원본의 자산과 좌표를 사용하지 않았다. 비행 경로와 속도는 이 장면에서 설계했다. 실제 드론 움직임이나 식물 생태를 실측한 결과는 아니다.

1. [지형과 식생](../../../examples/rendering/copperbend/basin.ts)은 위치별 높이·경사·하천 거리·햇빛을 구하고, 시드별 군락으로 나무의 크기와 종류를 정한다. 1,025 × 1,025 격자의 외곽을 넓힐 때 긴 변으로 표현할 수 없는 주파수는 짧은 변에서도 걸러 낸다. 나무 뿌리의 높이는 지형 삼각형과 동일한 대각선에서 보간한다.
2. 위치·높이·종류·빛을 [두 개의 32비트 정수](../../../examples/rendering/copperbend/packing.ts)에 넣는다. 한 그루에 8 B다. 그림자를 만드는 나무와 시야에 들어오는 나무를 따로 고른다. 화면 밖 수관도 강변에 그림자를 드리울 수 있다. 자갈과 관목은 기준 나무 수에 더하지 않는다.
3. `observation.pin`으로 고정한 표현 처방에 `representation.query`를 적용한다. 원근 투영과 수직 해상도로 거리 구간을 정하고 묶음의 가까운 쪽을 기준으로 [실행 경로](../../../examples/rendering/copperbend/selection.ts)를 고른다. 0.91 rad 렌즈의 FHD에서 경계는 약 117 m와 3,158 m다. 4K에서 약 235 m와 6,317 m로 이동한다. 2 px는 이 장면에 허용한 **추정 오차**다. 모든 실루엣에 대한 수학적 보장은 없다.
4. [근접 메시](../../../examples/rendering/copperbend/trees.ts)는 줄기·12단의 방사형 가지와 휘어진 수관으로 구성된다. 중간 거리는 점마다 크기와 개별 수관을 투영한다. 멀어지면 색과 피복을 면적 가중한 [통계 밉](../../../examples/rendering/copperbend/materials.ts)을 읽는다. 원경에도 위치 표본과 두 삼각형은 남는다. 피복을 합쳐 빈터를 채우거나 군락 전체를 하나의 메시로 단순화하지 않는다.
5. [조사 도구](../../../examples/rendering/copperbend/probe.ts)는 클릭 광선에 가장 가까운 수관 표본의 중심과 지지 반경으로 구역을 고른다. 픽셀에 기여한 잎의 ID를 확정하지 않는다. 그 구역의 나무로 3.625 m 복셀에 타원체와 가정한 소광계수 0.239 m⁻¹를 놓는다. 256개 수직 광선을 독립 적분하고 면적 가중 평균 투과율을 표시한다. 이 측정은 클릭하거나 편집할 때만 실행한다. 장면의 실제 그림자는 별도 깊이 맵에서 계산한다.
6. [물과 대기](../../../examples/rendering/copperbend/light.ts)는 같은 화면의 깊이와 색을 따라 반사 위치를 찾는다. 화면 밖 자료는 하늘과 먼 수면색으로 보충한다. 화면 가장자리의 반사 단절, 극근접 잎의 평면 단면, 고도에 따라 달라지는 단순 안개는 이 접근의 한계다.

## 04A 이전에 고정한 실험

[실행기](../../../examples/rendering/copperbend/measure.mjs)는 이 장면 전용 기준판과 최대 두 후보를 각각 별도 디렉터리에 보존한다. 장치·브라우저·전원·화면, 독립 HTML 해시와 실제 위치·시각열 지문을 남긴다. 고정한 입력은 시드 703, 밀도 1, [단일 비행 경로](../../../examples/rendering/copperbend/route.ts)의 0~15초다. 25 ms 간격으로 601개 카메라를 뽑는다. 브라우저의 601회 표시 요청 경계에서 측정하므로 실시간 15초 재생과 소요 시간이 다를 수 있다. 별도 검증에서 1배속 연속 영상과 밀도 편집, 다른 시점도 확인한다.

- 04A는 가시 구역의 순서가 달라지면 해당 인스턴스 배열 전체를 다시 보내는 버전이다. 예비 이동 검사에서 보존할 수관까지 전송하는 비용이 드러났다. 고정 경로의 **표시 요청당 전송량 p95**를 개선 대상으로 삼는다. 회차 한도는 처음부터 16 MiB다. 이번 지형에서 이동이 잦아도 1 MiB 이내를 목표로 한다. 원본 저해상도화와 사전 전송은 허용하지 않는다.
- Chrome 한 프로세스에서 WebGPU FHD·4K, WebGL 2 FHD·4K 순서를 3회 반복한다. 각 실행은 독립 페이지에서 첫 표시와 예열 120장을 분리한다. 600개 간격의 570번째 값과 세 반복의 중앙값을 기록한다. 대기 시간이나 디스플레이 실표시 시각은 추산하지 않는다. 제출 번호에 대응하는 GPU 시간이 600개 모두 있어야 한다. 동시 실행을 막는 엔진 장치 잠금을 사용한다.
- 목표는 FHD 요청 간격 p95 16.67 ms 이하, 4K 33.33 ms 이하, 기준판 대비 전송량 p95 중앙값 10% 이상 감소다. 4K의 16.67 ms 달성 여부도 구분한다. CPU 제출과 GPU 실행은 개선 대상과 따로 공개한다. 시간과 비교할 화면은 별도 실행에서 두 API와 두 해상도로 판독한다. 같은 화면에서 수관 소실이나 중복이 없어야 한다. 출력의 채널별 절대차가 8을 넘는 픽셀 비율을 0.01% 이하로 제한하고 배치 집합도 검사한다.
- 정식 예약부터 합산해 04A 12묶음, 04B 후보마다 같은 12묶음, 최대 36묶음이다. 목표에 도달한 첫 버전에서 멈춘다. 장치 상실·유효 측정 유실·다른 입력·잔여 한도 부족이면 재시도로 수치를 고르지 않고 미완료로 남긴다. `calibrate`는 80간격으로 타임스탬프·장치 제약과 실행기만 점검한다. 기준이나 후보 측정값에 섞지 않는다.

이 검사는 한 장면에서 전송과 화면 보존을 다룬다. 원래 Valley에서 요구하는 1억 배치, A~D 구간별 원본 ID 기여, 보조 뷰, 광학 정답·모션 마스크와 장치 전체 메모리 상한 검사를 대체하지 않는다.

## 첫 판의 측정 결과와 채택한 변경

**04A → 04B1에서 목표에 도달해 24/36묶음으로 종료했다.** 장면의 밀도, 그림자, 표현을 바꾸는 경계와 모든 셰이더를 그대로 유지했다. 이동할 때 살아남은 구역의 자료를 그대로 쓰고, 떠나는 구역의 빈자리에 마지막 레코드를 옮겼다. 새 구역과 자리가 바뀐 범위만 보낸다. [D22의 고정 크기 슬롯](../../../examples/rendering/basalt/residency.ts)에서 사용한 원리와 기존 `changedWords`를 재사용했다. D22의 두 `vec4f`와 개체별 반경 검사 대신 길이가 다른 불변 페이지 단위로 출입을 관리하고 바뀐 블록만 비교한다.

공통 [`representation.instancePage`와 `instanceBuffer`](../../../packages/rendering/src/representation/instances.ts)는 한 레코드의 32비트 워드 수와 최대 개수를 입력받는다. 페이지를 만들 때 한 번 복사해 발행 후 변경을 차단한다. 뷰와 대상 버퍼마다 작성기 하나를 둔다. `HostContext.afterSubmit`에서만 새 상태를 확정하고 제출 실패나 버퍼 교체 다음에는 활성 구간 전체를 복구한다. 현재 그리는 개수 밖의 꼬리는 읽지 않는다. 순서와 `instance_index`는 바뀔 수 있어 투명도 정렬이나 고정 식별자 용도로 쓸 수 없다. 보존하는 레코드 사본·슬롯 역참조의 CPU 메모리 비용이 있다. 줄어든 값은 **엔진이 계상한 업로드 바이트**다. 실제 메모리 버스 사용량, 장치 상주량 또는 메모리 절감률을 측정하지 않았다.

### 숲의 규모

시드 703의 기준 배치는 **517,556개**다. 같은 위치의 첫 파노라마에서도 해상도가 올라가면 더 먼 나무까지 개별 수관을 그린다. 깊이 검사, 가림, 수관의 빈 픽셀을 통과해 최종 색에 기여한 개체 수는 계측하지 않았다.

| 첫 파노라마 | 입체 가지 | 점 기반 수관 | 피복·색 통계 | 색 패스에 제출한 합계 | 그림자 전용 제출 |
| --- | ---: | ---: | ---: | ---: | ---: |
| FHD | 263 | 182,984 | 148,318 | **331,565** | 31,984 |
| 4K | 349 | 330,964 | 0 | **331,313** | 31,984 |

그림자용 레코드는 추가 나무로 세지 않는다. 구역을 세분하는 거리에서 시야 바깥을 더 잘라 내므로 두 해상도의 합계에는 약간의 차이가 있다. 임의로 구성한 외곽 산지까지 숲의 면적이나 개체 밀도로 외삽하지 않는다.

### 동일 장치에서 고정 경로로 비교

Apple M1 Max, 메모리 32 GiB, Darwin 25.2.0, AC 전원에서 Chrome 159.0.8154.113을 화면 없는 모드로 구동했다. `--enable-webgpu-developer-features`로 시간 질의를 허용하고 격리된 로컬 페이지에서 테스트했다. 렌더와 출력 크기는 FHD 1,920 × 1,080과 4K 3,840 × 2,160으로 동일하다. 시드와 비행 시각, 위치·회전·렌즈가 모두 일치했다. GPU 예약 전 다른 작업이 장치를 사용하던 두 번은 실행기에 들어가지 못했다. 이미 예약한 측정의 재실행이나 누락은 없다.

다음 표는 각 600간격에서 얻은 p95 세 개의 중앙값이다. GPU 열의 괄호에는 그 세 값의 최솟값과 최댓값을 적었다. 각 셀은 기준판에서 개선판으로의 변화다.

| API · 출력 | 전송량 B | CPU 제출 ms | GPU 실행 ms | 표시 요청 간격 ms |
| --- | ---: | ---: | ---: | ---: |
| WebGPU FHD | 2,685,984 → **24,640** | 2.225 → 0.885 | 5.741 (5.689~6.037) → 6.384 (4.950~6.475) | 16.67 → 16.67 |
| WebGPU 4K | 2,800,968 → **20,056** | 2.400 → 0.885 | 10.043 (9.747~10.732) → 8.697 (6.708~11.214) | 16.67 → 16.67 |
| WebGL 2 FHD | 2,685,984 → **24,640** | 1.225 → 0.805 | 7.806 (7.630~8.085) → 7.242 (5.571~7.769) | 16.67 → 16.67 |
| WebGL 2 4K | 2,800,968 → **20,056** | 1.275 → 0.855 | 11.164 (10.086~11.985) → 9.002 (8.290~9.829) | 16.67 → 16.67 |

- **전송 목표 통과.** 네 조합에서 전송량 p95 반복 편차는 0 B다. FHD 99.08%, 4K 99.28% 감소했다. 개선판의 이동 중 단일 최댓값은 각각 46,152 B와 35,160 B다. 600간격 누적량은 FHD 360,023,648 → 3,991,168 B, 4K 478,191,520 → 3,131,384 B다. 기준판과 같은 양을 보내는 최초 비행 시점은 따로 집계했다. FHD 15,193,292 B, 4K 15,187,092 B로 16 MiB 한도 안이다.
- **시간 목표 통과.** 두 해상도 모두 요청 시각 p95가 16.67 ms였다. 콜백에 진입한 실제 벽시계 간격 p95 중앙값은 개선판에서 표 순서대로 17.295, 16.830, 17.325, 17.365 ms다. 디스플레이의 실표시 빈도와 입력 지연은 확인하지 않았다. CPU 제출 시간은 모두 줄었고 WebGPU FHD의 GPU 시간 중앙값은 **0.643 ms 증가**했다. 특히 GPU 측정값의 범위가 서로 겹친다. 일괄적인 GPU 가속이나 다른 기기의 프레임률을 보장할 근거는 없다.
- **화면과 자료 보존 통과.** API·해상도마다 비행 0, 1, 4, 6.5, 10, 15초와 고정 시점 1·2·4를 같은 조건으로 캡처했다. 36쌍 모두 PNG 해시가 같고 RGB 차이가 있는 픽셀은 0개다. [레코드 시험](../../../examples/rendering/copperbend/scene.test.ts)은 이동·밀도 변경·제거·재생성 여덟 상태에서 표현별 레코드 집합과 중복을 검사한다. [페이지 시험](../../../packages/rendering/tests/representation-instances.test.ts)은 임의 삽입·제거, 순서, 실패와 복구를 포함한다.
- **측정 무결성 통과.** 24개 실행에서 14,400개 제출과 GPU 시간 응답을 대응시켰다. 장치 세대 변경, 미확인 시간, 유실·중복·고아 응답이 없었다. 매 시점의 제출 수관과 표현별 개수, 지형 타일 수, 삼각형 수와 그리기 호출 수가 같은 해상도에서 일치했다. 매 구간 전체 개체의 가시성을 개별 픽셀로 역추적한 결과는 아니다.

### 재현 방법

Node.js 24와 저장소 의존성, 로컬 Chrome을 사용한다. 영상 저장에만 H.264 인코더가 포함된 FFmpeg가 추가로 필요하다. 다음 명령은 저장소 루트에서 실행한다. [장치 보호](../../../examples/rendering/copperbend/browser.mjs)는 같은 GPU를 쓰는 다른 작업이 끝나기를 기다린다. 잠금이나 측정 파일을 지워서 자리를 확보하지 않는다.

```sh
npm run build:copperbend
npm run build:graphics
npm --prefix packages/editor run build
npm run test:graphics
node_modules/.bin/tsc -p examples/rendering --noEmit
npm --prefix packages/editor run check
npm --prefix packages/rendering run check
node --import tsx --test --test-concurrency=3 packages/rendering/tests/*.test.ts
node --import tsx --test packages/rendering/tests/gpu/representation.test.ts
node --import tsx examples/rendering/copperbend/applications.mjs
node --import tsx examples/rendering/copperbend/verify.mjs webgpu 1080 live realtime
node --import tsx examples/rendering/copperbend/verify.mjs webgl2 1080 live realtime-gl
node --import tsx examples/rendering/copperbend/verify.mjs webgpu 1080 1,2,3,4 seed941 941
node --import tsx examples/rendering/copperbend/movie.mjs
```

정식 실행의 기록은 `artifacts/copperbend/measurements/`에 있다. `runs.jsonl`에 예약과 완료가 남는다. 각 판의 `environment.json`, `index.html`과 12개 실행 JSON을 유지해야 [재집계기](../../../examples/rendering/copperbend/report.mjs)가 입력과 제출을 재확인할 수 있다. 화면 비교 원본은 `04B1/images/`에 있다. 해당 파일은 로컬 산출물로 Git에 넣지 않는다.

```sh
node examples/rendering/copperbend/report.mjs
node --import tsx examples/rendering/copperbend/compare.mjs 04B1 --archived
```

위 첫 명령은 저장한 관측을 읽어 `measured.json`을 재작성한다. 두 번째 명령은 `first-edition/index.html`에 보관한 첫 판을 두 설정으로 실행해 기존 화면과 비교하고 `first-edition-check.json`에 남긴다. 당시의 배포 확인 파일은 `release.json`이다. `--release`는 현재 소스를 빌드하므로 같은 외관의 판을 검증할 때만 사용한다. 별도 측정 환경에서 처음부터 재현할 때만 아래 순서로 관측 파일을 만든다. 이번 실험의 남은 후보를 쓰거나 점수가 좋은 회차를 고르는 절차가 아니다.

```sh
node --import tsx examples/rendering/copperbend/measure.mjs 04A
node --import tsx examples/rendering/copperbend/measure.mjs 04B1
node --import tsx examples/rendering/copperbend/compare.mjs 04B1
node examples/rendering/copperbend/report.mjs
```

당시 04A는 기존 전체 전송 코드로 빌드했다. 이후의 소스에서 그 동작을 재현하는 스위치는 `?transfer=full`이고 기본값은 `pages`다. 두 명령이 각각 스위치를 명시한다. 당시의 HTML과 현재 재현용 HTML은 빌드 해시가 다르다. 이 검증은 그림의 동등성과 실행 경로를 대조한다. 다른 시점의 시간을 당시 측정값과 합치지 않는다.

## 첫 판에서 확인한 것

| 항목 | 판정 | 관측 및 한계 |
| --- | --- | --- |
| 처음 보는 관객의 경험 | 미실행 | 전나무 사이를 빠져나오며 숲의 규모와 물길을 발견하는 경험을 의도했다. 제작에 참여하지 않은 관객의 응답은 확보하지 않았다. 독립 관람 평가를 포함한 기술 데모 최종 판정은 남아 있다. |
| 화면·촬영 | 통과 | [비행](../../../examples/rendering/copperbend/route.ts)은 0초 가지 사이에서 시작해 1~3초에 설산의 윤곽, 4~6초에 능선 아래 숲과 물길을 드러낸다. 후반부에는 물길이 프레임 중앙 쪽으로 들어온다. 정지 화면과 연속 영상에서 강 건너 수목 띠, 가까운 가지, 반사, 지면과의 접점을 확인했다. 가파른 사선의 잎, 일부 평면 수관과 화면 밖 반사는 위에 적은 근사로 남는다. |
| 소리 | 해당 없음 | 의도한 정속 무음 비행이다. |
| 엔진 기여와 재사용 | 통과 | [편집기와 갤러리](../../../examples/rendering/copperbend/applications.mjs)에서 같은 `forest.ts`의 `planting.density`를 1 → 0.25로 바꿨다. 첫 시점의 화면 좌표 (0.42, 0.68)에서 고른 58 m 구역은 35 → 9그루, 추정 투과율은 76.8 → 92.6%로 변했다. 복원·재적용·0%·100%, 상공의 다른 구역, 단축키와 드래그 후 재설정도 [실제 입력](../../../examples/rendering/copperbend/exercise.mjs)으로 검사했다. 두 진입점 모두 복원·재적용 후 비교 화면과 RGB 차이 0픽셀이다. 시드 941의 네 시점에서는 519,161개 기준 배치에 같은 함수를 적용했다. |
| 동작·성능 | 통과 | 위 24묶음의 대상 지표와 화질을 통과했다. FHD로 `Space`를 눌러 진행한 별도 실시간 확인은 WebGPU 약 15.017초, WebGL 2 약 15.017초였다. 각각 브라우저에서 902회 관찰했다. [검토용 영상](../../../examples/rendering/copperbend/movie.mjs)은 WebGPU에서 1/30초 간격으로 뽑은 FHD 450장을 15초 MP4에 담았다. 오프라인 인코딩으로 실시간 성능을 판단하지 않는다. |
| 회귀 | 통과 | 그래픽 예제 173건, 렌더링 패키지 1,100건, 별도 실기 표현 시험 3건을 통과했다. 렌더링 예제·패키지와 에디터 타입 검사, 독립 HTML·갤러리·편집기 빌드를 확인했다. 이전 [03의 저장소 전체 회귀 결과](implementation.ko.md#03-검증-기록)와 구분한다. |
| Valley·기본 활성화 | 미실행 | 기존 1억 배치의 A~D, 다른 장치의 비용과 기본 정책 활성화는 이번 실험에서 판정하지 않았다. 이 장면의 경계 선택은 선언된 투영 오차에 따른다. 자동 비용 전환을 켜지 않았다. |
