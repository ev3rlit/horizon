# Procedural World · TALUS 붉은 고원

2026-12-28 · 03 Ultra · 기준 `main@4cf4777a` · [설계](architecture.ko.md) · [인수 기준](acceptance.ko.md) · [주행 검산](verification/trip.ko.md) · [편집 산출물](verification/author-result.json)

## 직접 확인하는 순서

저장소 루트에서 Node 24와 워크스페이스 의존성을 사용한다.

```sh
npm run play:red-mesa
# 별도 터미널에서 에디터를 여는 경우
npm --prefix packages/editor run dev
```

독립 앱은 `http://127.0.0.1:4185/`다. 에디터에서는 시작 목록의 **TALUS · 붉은 고원** 또는 `?sample=red-mesa`를 연다. 두 호스트 모두 [같은 화면](../../../examples/procedural-world/red-mesa/project.tsx)과 [월드 원본](../../../examples/procedural-world/red-mesa/red-mesa.world.json), 기존 [TALUS v5 모델](../../../examples/procedural-modeling/pickup/talus.model.json)을 사용한다. `api=webgpu` 또는 `api=webgl2`로 장치를 지정할 수 있다. 장치가 선택되면 하드웨어 가속 여부를 확인한다.

1. **12초 재생**을 누른다. 고개에서 오른쪽 바퀴가 갓길을 밟았다가 돌아온다. **갓길**로 바꾸면 같은 입력의 전륜과 후륜을 낮은 시점에서 본다. 이때 12초는 물리 시계의 길이다. 장치가 느려도 틱을 건너뛰지 않는다.
2. **출발점**을 누른 뒤 **굽이**로 바꾼다. 화면 중앙 본선을 눌러 **첫 굽이 이동**을 0에서 12m로 바꾼다. 전망과 옆길, 첫 굽이의 모양과 점선 위상을 살펴본다. 되돌리기로 이전 경로를 다시 본다.
3. **정비소**에서는 왼쪽 건물의 첫 문을 선택한다. **추적**에서는 트럭을 선택해 적재함 길이를 1,580에서 2,080mm로 바꾼다. 한 항목씩 변경하고 원복한다. 변경한 월드를 **저장**한 뒤 다른 호스트의 **열기**로 전달한다. `차체 무광`과 시점은 표시 설정으로만 유지한다.
4. W/A/S/D 또는 방향키로 가속·조향·제동한다. Space로 정차한 뒤 R로 기어를 바꾼다. C로 시점을 순환하고 H로 화면 조작부를 숨기거나 다시 보인다. **왕복 시승** 중에도 직접 운전할 수 있다. 주행 중에는 지형·차량 편집을 막는다.
5. **기록 저장**으로 같은 출발점에서 진행한 운전을 보관한다. 같은 내용의 월드에서 **열기**로 그 파일을 읽으면 시작 속도와 틱별 제어만 재생한다. 코스를 도중에 고쳤다면 **출발점**부터 새 기록을 만든다. 월드 파일과 주행 입력은 서로 다른 파일이다.

## 어떤 계산을 재사용했나

| 단계 | 구현 경계와 재현 근거 |
| --- | --- |
| P0 | [문서](../../../packages/procedural-world/src/authoring/document.ts)와 [계획](../../../packages/procedural-world/src/authoring/plan.ts)이 JSON·YAML, 잠긴 모델 의존성, 입력 범위와 원본 위치를 검증한다. Execution의 author 요청에서 의존 키와 캐시 재사용을 정하고, 예제 컨트롤러가 후보의 지형과 모델을 동기 생성한다. [운동](../../../packages/procedural-world/src/runtime/vehicle.ts)은 sim 120Hz에 조향·구동·제동으로 전진한다. [차량 리그](../../../examples/procedural-world/red-mesa/rig.ts)는 원본 면을 차체·조향·차륜·링크로 나눠 매 틱 자세만 바꾼다. |
| P1 | [유역](../../../packages/procedural-world/src/terrain/basin.ts)에서 전체 8,192m 분지에 침식·배수 함수를 적용한다. [노선](../../../packages/procedural-world/src/terrain/roads.ts)과 [단면](../../../packages/procedural-world/src/terrain/grade.ts)이 포장·측구·절성토와 접지를 공유한다. 4m 간격 바탕 위에 125mm 창을 옮기고 겹치는 표본을 재사용한다. 포장 메시의 최종 부동소수점 정점과 인덱스로 13,488개 삼각형 무게중심에서 높이를 대조했다. 최대 오차는 0.370mm, 타일 경계 대조 64건이다. 전체 픽셀·모든 접점 오차 상계와 구분한다. |
| P2 | [필지와 모듈](../../../packages/procedural-world/src/terrain/parcel.ts), [배치](../../../packages/procedural-world/src/terrain/placement.ts)는 건물·회차장·금지구역을 먼저 판정한다. 큰 후보는 Operation·Collection과 모델링의 분포 규칙을 쓰고 작은 풀과 자갈은 기존 scatter에서 이웃 경쟁 전에 적격 마스크를 검사한다. [건축](../../../examples/procedural-world/red-mesa/objects.ts)은 문별 키와 공용 메시를 쓰며 [원경 노두](../../../examples/procedural-world/red-mesa/cliffs.ts)는 지층과 시드에서 얻은 시각용 메시다. 원경 암벽은 주행 장애물에 넣지 않는다. |
| P3 | [컨트롤러](../../../examples/procedural-world/red-mesa/drive.ts)는 정차·새 지면·차량 지지를 먼저 확인한다. [선택](../../../examples/procedural-world/red-mesa/hit.ts)은 마지막 확인 판의 인스턴스 변환과 메시 삼각형, 차량의 원본 면과 건물 모듈 키를 사용한다. 지형 가림은 높이 표본으로 검사한다. 광선 판정은 원본 메시 기준이며 GPU의 거리별 축소와 알파 투과를 그대로 계산하지 않는다. 미리보기에서는 선택과 저장을 차단한다. 네 가지 단일 편집의 전달본을 별도 프로세스에서 공개 패키지로 다시 읽어 지형·모델·1,440틱을 비교했다. |
| P4 | [지역 방문](../../../packages/procedural-world/src/runtime/stream.ts)은 기존 스트리밍과 저장소를 쓰며 앱의 방문 기록은 세션 메모리에 머문다. [표시](../../../packages/procedural-world/src/host.ts)는 linkRendering, fieldHost, openPresentation으로 같은 승인 판의 기후와 지면을 묶고 장치 대기 후 프레임을 확인한다. [장면](../../../examples/procedural-world/red-mesa/scene.ts)은 기존 지형·대기·구름·그림자·재질·인스턴스 경로를 조합한다. 전체 분지 바탕과 도로 원본은 메모리에 유지하고 상세 창과 장식물의 표시 집합, 접촉·방문 셀을 갱신한다. |

## 바뀐 입력이 바꾼 결과

- [기준 T](verification/drive-input.json)의 아홉 제어로 오른쪽 앞·뒤 바퀴가 342·370틱에 자갈로 넘어갔고 665·689틱에 돌아왔다. 왼쪽은 포장을 유지했다.
- 굽이 하나를 12m 옮기면 본선 길이가 약 2,058.508m에서 2,065.802m로 늘어난다. 변경 전 조향을 쓰면 4,310틱에서 왼쪽 앞바퀴가 자갈로 넘어갔다. 새 조향에서는 60초간 포장을 유지했다. 원복 뒤 7,200틱 전부가 이전 기록과 일치했다.
- 시드 731·941과 두 가지 `shelf` X 좌표, 축거 3.4·3.9m 조합의 [왕복 결과](verification/trip-result.json)는 자동 시승의 제어 입력으로 얻었다. 양 끝 회차와 옆길·정비소를 포함한다. 사람이 직접 완주한 자료와 실차 계측은 아직 없다.

## 검증과 인계

```sh
npm run check
npm run build:core
npm --prefix packages/editor run check
npm --prefix packages/editor run build
npm --prefix packages/procedural-world run check
npx --no-install tsc -p examples/procedural-world/red-mesa
npm run build:red-mesa
npm run test:red-mesa
npm run test:pickup
```

[02의 기존 회귀 명령 두 묶음](verification/design.ko.md)은 193건과 34건, 기존 픽업트럭 시험은 56건 통과했다. 중복 파일이 있어 합산하지 않는다. `verification/contract.check.mts` 출력은 독립 기댓값과 바이트로 일치했다. 예제 선언과 제어 입력도 고정 원본과 각각 `cmp`로 대조했다. 빌드 때 번들 크기 경고와 기존 `@everlight/compose#aggregation` 색인 경고가 있다.

[메모리 계측](../../../packages/procedural-world/src/host/budget.ts)은 같은 장치에서 활성·대기 중인 화면의 소유권을 공유한다. `course.test.ts`의 400×225 기록 장치에서 편집·취소·4회 원복·주행과 입력 파일 재생을 거쳐 보유 이진 자산과 업로드 중 CPU 최대 90,238,864바이트, 월드 장치 예약 71,327,508바이트, 공용 장치 예약 74,318,678바이트를 관측했다. 종료 시 세 계수와 핸들·소유자 수는 모두 0이었다. 이 값은 논리 할당량이다. 생성 도중의 임시 작업 공간, JS 객체, 드라이버 내부 메모리와 장시간 실기 측정은 포함하지 않는다.

[촬영 도구](../../../examples/procedural-world/red-mesa/capture.ts)는 빌드된 호스트 하나를 기존 `withGpuPage`에서 연다. 새 출력 디렉터리를 지정한다. `check`는 일반 조작 화면, 고개·전망·정비소·굽이, 네 편집, 저장, 가속·제동과 재생을 검사한다. `drive`는 무광 추적, `uhd`는 갓길에서 실시간 캔버스를 녹화한다. `scout`는 첫 화면과 구도만 본다. 마지막 선택 인수로 다른 호스트가 저장한 월드 파일을 넘길 수 있다.

```sh
node --import tsx examples/procedural-world/red-mesa/capture.ts example webgpu artifacts/red-mesa/example-gpu check
```

장치·호스트·시나리오는 한 번에 하나씩 실행한다. GPU 충돌, 소실, 표시 제한 시간 초과 시 해당 실행의 `report.json`, 마지막 정상 판과 콘솔을 보존한다. 자동 반복하지 않는다. 다른 호스트의 종료, 공유 잠금 반납과 헤드리스 프로세스 부재를 확인하고 새 판에서 재개한다. 이 작업의 첫 진입은 다른 헤드리스 브라우저 PID 37663으로, 이후에는 다른 카탈로그 작업 PID 47213이 다음 묶음에서 잠금을 다시 획득해 브라우저 실행 전에 중단됐다.

### 03 판정 범위

- **엔진 재사용과 동작**. 제어 기록과 네 편집, 두 축거, 네 코스, 전달본 재실행을 CPU에서 확인했다. 실기 결과는 아래의 장치 기록으로 한정한다.
- **표현 품질**. 별도 CPU 형상 확인에서 좁은 하류 절개와 지면 위에 떠 보이던 돌, 창고의 잘못된 예외 마감을 수정했다. Blender로 만든 점검 화면은 엔진의 대기·지형 셰이더나 화면 성능을 검증하지 않는다. 배경용 이미지 합성은 사용하지 않는다. 음향은 무음 비교 조건으로 해당 없음이다.
- **관객 경험**. 사용자는 터레인과 텍스처 기능이 준비되면 두 기능의 도입을 검토하겠다고 했고, 현재 결과에 대해 “일단 지금 상태에서 만족합니다.”라고 답했다. 장면의 차이나 다시 보고 싶은 순간을 직접 설명한 답은 없어서 독립 관찰자 인지 기준은 미판정이다.
- **후속 단계**. 그래픽 개선과 절차적 텍스처 추가가 모두 끝난 뒤에 주행 예제 작업을 재개한다. 재개 시 [인수 문서](acceptance.ko.md)에 남은 증거를 먼저 확보한다. 04의 준비·반복 측정과 05의 교차 판정은 별도다. 측정 전에는 목표 프레임 시간 달성이나 최종 기술 데모 완성을 선언하지 않는다.

## 실제 장치 결과와 종료 위치

[실기 기록과 원본 해시](verification/device-result.json) · `ae7c0d1e`와 동일 빌드를 사용한 `7610e860` · M1 Max 32GiB, macOS 26.2, AC 전원, Metal 4, Chrome 159.0.8154.113 헤드리스, 배율 1. 실제 패널 주사율은 수집되지 않았다. 아래 경로는 이 워크트리의 `artifacts/red-mesa/03/` 하위이며 PNG·WebM과 세션별 `report.json`은 로컬 보관한다.

| 호스트 | WebGPU | WebGL 2 |
| --- | --- | --- |
| 독립 앱 | `gpu8`, 갓길 관측 422틱, 에디터 전달본 열기 | `gl8`, 410틱, 기본 A에서 동일 시점 굽이 전후 |
| 에디터 | `editGPU8`, 409틱, 앱 전달본 열기 | `editGL8`, 418틱, 앱 전달본 열기 |

- **기본 코스 동작 통과**. 네 조합에서 1920×1080 출력·타깃, 네 편집과 원복, 키보드 가속·제동, 저장, 고정 입력 1,440틱을 확인했다. 갓길에서 오른쪽 두 바퀴만 자갈, 마지막에 네 바퀴가 포장이었다. 표의 틱은 촬영 시점이다. 네 저장 결과는 346,826바이트로 같고 해시도 일치한다. `varAppGPU`에서는 B·C·D 원본도 새로 열어 키보드 가속·정차와 T 진입·복귀를 확인했다.
- **실패와 수정**. 처음 WebGL 2에서 `lighting.skyReflection`이 `u` 미선언으로 실패했다. [GLSL 변환](../../../packages/rendering/src/shader/glsl.ts)에서 묵시적 혼합·유효성·축척 변수만 읽는 단계에도 유니폼 블록을 선언했다. 수정 전 재현 후 셰이더·조명 시험 72건과 렌더링 타입 검사가 통과했다. 두 앱의 WebGL 2 실기는 수정한 빌드다. 표시마다 8틱만 처리해 밀리던 문제도 호스트 회차당 8틱을 유지하며 표시 사이에 남은 입력을 이어 처리하도록 고쳤다. 변경 후 월드 시험 71건 통과, 실패·취소·건너뜀 0건이다.
- **연속 표시 미달**. `film8/drive.webm`은 FHD 무광 추적 40프레임, 마지막 영상 시각 12.683초다. `uhd8/drive.webm`은 3840×2160 갓길 27프레임, 마지막 영상 시각 9.956초다. 두 영상은 독립 앱의 실제 WebGPU 캔버스를 기록했으며 보간·배속을 적용하지 않았다. FFprobe로 크기와 디코딩 프레임 수를 확인했다. 물리 틱 완료와 부드러운 재생은 별개다. 녹화 중 관찰 간격은 04의 무녹화 측정값으로 사용하지 않는다.
- **표현 품질 미달**. 참고 이미지에 비해 각진 갓길 경계와 성긴 식생, 멀리까지 강한 산맥 대비, 약한 타이어 접지 그림자와 반복적인 사암층이 남는다. 작업을 재개할 때 같은 시드의 `gl8/before.png`·`after.png`와 `uhd8/pass1.png`를 고정해 지면 형상과 표면을 각각 대조할 수 있다.
- **종료**. 사용자가 현재 상태에 만족한다고 알려 추가 개선과 대기 중이던 추가 조합 검사를 종료했다. B~D의 나머지 세 호스트·API 조합, 실기 전 코스 왕복과 직접 운전 완주, 04 무녹화 성능 시험과 05 교차 검증은 미실행이다. 전 코스 왕복의 근거는 CPU 자동 시승이다.
