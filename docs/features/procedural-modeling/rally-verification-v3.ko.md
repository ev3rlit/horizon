# Rally 07 · 03 Ultra 도면과 곡면 실기 검증

2026-12-27 · 제품 판 `8403d266` · [이전 구현 기록](implementation-v3.ko.md) · [고정 도면과 촬영표](reference-v3.ko.md) · [CPU 판정](verification/v3/rally-03/prepare.json) · [실기 재검증](verification/v3/rally-03/replay.json)

닫힌 기본형의 네 방향 윤곽과 지정한 접합부, 움직임, 저장 및 실기 제출 경로를 확인했다. **아트 승인은 보류한다.** 주등 위쪽에 좁게 몰리는 반사 띠와 시트 솔기가 남아 있다. 04 성능 측정과 05 최종 교차 검증은 별도다.

| WebGL 2 · Bfront · 무광 | WebGL 2 · Bfront · 스튜디오 |
| --- | --- |
| [![무광](verification/v3/rally-03/clay.png)](verification/v3/rally-03/clay.png) | [![도장](verification/v3/rally-03/front.png)](verification/v3/rally-03/front.png) |

같은 기본형과 카메라의 장치 출력이다. [1차 판독](verification/v3/rally-03/inspection-first.ko.md)에서 확인한 창틀 끝단과 안개등 주변을 다시 가공해 [최종 화면](verification/v3/rally-03/inspection.ko.md)에서 대조했다. 도면의 기준, 마스크에 포함되는 부품과 허용치는 유지했다. 도장을 포함한 재질 정의와 공통 셰이더, 카메라와 조명도 변경하지 않았다.

## 도면 A

검사기는 3,840 × 2,160 화면에서 전장 3,000px의 공통 축척으로 삼각형 합집합을 직교 투영한다. 두 방향에서 각각 재고 큰 값을 쓴다. p95는 2px 이하, 최대값은 5px 이하다. SVG의 기준선과 실제 투영선은 [기준 데이터](verification/v3/design/datum.json)와 독립적으로 제작한 차체를 비교한다. SVG는 GPU 화면과 분리했다.

이전 수치는 [기존 구현 판](verification/v3/implementation/prepare.json)에서 가져왔다. 아래 표의 단위는 px이다.

| 도면 | 이전 p95 | 현재 p95 | 이전 최대 | 현재 최대 | 판정 |
| --- | ---: | ---: | ---: | ---: | --- |
| [측면](verification/v3/rally-03/side.svg) | 12.89 | 1.25 | 28.33 | 4.71 | 통과 |
| [평면](verification/v3/rally-03/plan.svg) | 14.25 | 1.88 | 23.23 | 4.93 | 통과 |
| [정면](verification/v3/rally-03/front.svg) | 9.21 | 1.96 | 14.87 | 3.41 | 통과 |
| [후면](verification/v3/rally-03/rear.svg) | 9.21 | 1.96 | 14.87 | 3.41 | 통과 |

[구간별 오차 진단](../../../examples/procedural-modeling/rally/residuals.ts)은 기존 비교기의 표본을 차량 좌표로 묶는다. 이전 차체로 두 측정 경로의 결과가 일치하는 것을 확인했고 [회귀 시험](../../../examples/procedural-modeling/rally/compare.test.ts)은 이제 네 방향 중 하나라도 기준을 넘으면 실패한다. 정면과 후면은 대칭 기본형의 같은 외곽을 반대 방향에서 본다.

## 모델링과 재질의 경계

| 증상 | 이번 처리와 확인 방법 | 한계 |
| --- | --- | --- |
| 차폭과 아치, 보닛 높이 | [기존 네트워크와 오프셋](../../../examples/procedural-modeling/rally/fender.ts)으로 앞뒤와 안팎의 제어 단면을 나누고 아치 립은 평가한 경계에서 말았다. 편집형은 왼쪽 앞 펜더만 12mm 넓힌다. | A 수치는 닫힌 기본형에 적용한다. 평면 최대 오차는 한도에 가깝다. |
| 펜더와 코너 사이의 틈 | [코너 연결면](../../../examples/procedural-modeling/rally/flank.ts)은 16칸과 72칸을 한 줄의 삼각형으로 연결한다. 단면의 가로 방향과 경계 방향을 이용해 외판을 이어 붙이고, 속도가 다른 두 구간은 안쪽 곡면에서 보간한다. | [검사](../../../examples/procedural-modeling/rally/flank.test.ts)는 제출 메시의 위치·법선·면 방향과 경계에 한정된다. 차체 전체가 G2 연속이라는 근거는 없다. |
| 유리 하단과 기둥 사이의 개구, 힌지 돌출 | [캐빈](../../../examples/procedural-modeling/rally/cabin.ts)은 헤더·기둥·어깨·뒤판의 경계를 공유하고 기존 관의 끝을 타원 단면으로 마감한다. 힌지와 문틀은 외피 안쪽에 둔다. | 몰딩과 창틀의 만나는 모양은 추가 검수 대상이다. |
| 램프 아래의 톱니, 떠 있던 배기구 | [앞뒤 외판](../../../examples/procedural-modeling/rally/nose.ts)은 동심 단면으로 주등 시트를 가공하고 보조등 주위 굽힘을 분산한다. 배기구는 소음기와 행거로 차체에 연결했다. | 코너의 반사선이 좁아지는 현상은 두 패널의 접선 일치만으로 없어지지 않는다. |
| 유리의 투과, 가죽의 결, 도장 광택 | [재질](../../../examples/procedural-modeling/rally/paint.ts)과 [장면](../../../examples/procedural-modeling/rally/scene.ts)을 고정하고 무광·반사 띠·스튜디오를 함께 검수했다. | 가죽과 렌즈의 광학 표현은 별도 개선 대상으로 남긴다. 시트의 눌림과 솔기 접촉은 형상 항목이다. |

### 접합부를 다시 잰 결과

- [접합부 검사기](verification/v3/rally-03/angles.mjs)로 [1차](verification/v3/rally-03/angles-before.json)와 [최종](verification/v3/rally-03/angles.json)에서 네 코너 각 73개 지점의 좌표를 대조했다. 위치 오차는 0mm였다. 외판과 만나는 경계의 최대 법선 차이는 앞 0.484°에서 0.063°, 뒤 1.192°에서 0.092°로 줄었다. 별도로 앞뒤 고정판의 17개 대응 정점을 기본형과 펜더 편집형에서 확인했다.
- 안개등 중심에서 135mm 이내인 면의 대각선을 기준으로 인접한 두 삼각형의 각도를 쟀다. p95는 왼쪽 62.18°에서 19.23°, 오른쪽 68.83°에서 17.93°로 줄었다. 이 값은 한 셀 안의 굽힘이다. 서로 잇는 두 패널의 법선 차이와 단위만 같다.
- [기본형](verification/v3/rally-03/base-seams.json)과 [편집형](verification/v3/rally-03/edited-seams.json)의 보닛 틈은 양쪽 128단면씩 3.495~3.500mm, 최대 단차 0.190mm였다. 두 조립 각각 앞바퀴 240·뒷바퀴 48·도어 54개 자세에서 충돌과 한계 근접은 0건이다. 검사한 자세 사이의 모든 연속 운동을 보장하지는 않는다.

### 실기에서 확인한 곡면과 반사

[반사선 C-42](verification/v3/rally-03/C-42.png)의 같은 화면 좌표에서 [뷰어의 선택 함수](../../../examples/procedural-modeling/rally/viewer.ts)로 부품을 찾았다. [13개 기준점](verification/v3/rally-03/stripe.json)에서 픽셀 중심을 지나는 광선을 삼각형과 교차시키고 보간한 법선으로 입사 방향을 반사했다. [계산기](verification/v3/rally-03/stripe.mjs)의 `changes`는 오른쪽과 아래쪽 1px 순서다. `angle`은 법선 사이 각도, `deltaEl`은 반사 방향의 고도 변화다. 단위는 도(°)다.

- 왼쪽 앞 코너 `LeftNose`의 (625, 669)부터 (665, 670)까지 다섯 점에서 오른쪽 한 픽셀당 고도 변화의 절댓값은 0.556~1.111°였다. 같은 방식으로 잰 보닛 `BonnetWrap-1` 상단 네 점은 0.015~0.027°였다. 코너에서 조명 계산 전부터 반사가 빠르게 바뀐다. 이 위치는 면 내부의 단면과 법선 변화를 더 다듬을 대상이다. 화면 공간의 각도 변화량은 물리적 곡률 반경과 다르다.
- 삼각형 모양이 보이는 `LeftFrontFender` 세 점의 반사 고도는 53.7~54.4°다. [반사선 조명](../../../examples/procedural-modeling/rally/scene.ts)은 12°마다 띠를 반복하며 54°에서 다음 띠가 시작한다. 분할과 법선 보간, 띠 경계의 필터링을 분리해 대조할 필요가 있다. 상단의 톱니도 현재 표본으로 원인을 확정하지 않았다.
- 최종 WebGL 2 화면 8장에서 관찰한 17개 국소 항목 중 8개가 통과했고 7개는 수정이 필요하며 2개는 판정할 수 없었다. [편집형 WebGPU](verification/v3/rally-03/edited.png)의 창틀과 앞유리 하단 몰딩, 시트의 솔기와 쿠션 접촉을 모델링 항목으로 분류한다. 주등의 리브 재질 배정, 커버의 경면 반사와 투과, 가죽 결은 소재와 셰이더 항목으로 분리한다.

## 실기 B~F와 편집 검증

앞서 [동시 사용으로 중단한 기록](verification/v3/implementation/device-blocked.json)을 보존했다. 잠금 반납과 기존 작업 종료를 확인하고 동일한 [독점 절차](development-v3.ko.md#실기-공통-조건)를 사용했다. 1차 `4b8982e3`과 보정 후 `8403d266`에서 각각 WebGL 2를 닫고 잠금과 다른 작업을 확인한 뒤 WebGPU를 실행했다. [1차 재검증](verification/v3/rally-03/replay-first.json)과 [보정 후 재검증](verification/v3/rally-03/replay.json)을 분리했다.

브라우저는 Chromium 159.0.8154.113이다. 최종 판의 각 API에서 3,840 × 2,160 화면 32장과 1,920 × 1,080 화면 1,327장을 저장했다. 두 개의 압축 보고서는 원본 JSON을 gzip으로 묶었다. 압축을 푼 바이트의 SHA-256이 재검증 기록과 일치한다.

| 실기 원자료 | 어댑터 | 차량 최대 동시 바이트 | 공유 자원 최대 바이트 | 반납 완료 장면 |
| --- | --- | ---: | ---: | ---: |
| [WebGL 2](verification/v3/rally-03/webgl2-report.json.gz) | ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Max, Unspecified Version) | 27,258,520 | 1,098,007,484 | 10/10 |
| [WebGPU](verification/v3/rally-03/webgpu-report.json.gz) | apple metal-3 | 27,258,520 | 1,098,032,124 | 10/10 |

각 API에서 선택한 상주 장면의 최초 정점·인덱스 쓰기는 14,632,456바이트였다. 조향·중립·도장·복원에서는 새 원형 메시가 없었고 정점·인덱스 쓰기는 각각 0바이트였다. 배치와 표면에는 별도 쓰기가 있었다. 펜더 편집의 미리보기는 87,424바이트, 정밀본은 284,032바이트를 썼다. 차량과 공유 자원은 별도 최댓값이다. 이 합계를 실기 전체 메모리로 해석하지 않는다.

기본형과 편집형의 원형 메시 수는 각각 471개, 배치는 1,361개, 배치 후 삼각형은 857,980개다. 이전 판 758,648개에서 삼각형이 99,332개 늘었다. 형상 개선의 비용은 04에서 측정해야 한다. 편집형은 왼쪽 앞 펜더를 12mm 넓히고 오른쪽 미러를 5mm 옮겼다. 림 교체, 조향 0.48rad, 구름 π/2, 왼쪽 문 65° 개방, 도장 변경과 점등을 적용했다. 저장 후 정적 GLB는 기본형 20,135,548바이트, 편집형 20,156,544바이트다.

[자세별 선택과 외곽](verification/v3/rally-03/motion.json)은 600쌍에서 27,000개 광선이 모두 일치했고 축약 단계 201장, 최대 외곽 차이는 1px이었다. [오프라인 검사](verification/v3/rally-03/offline.mjs)는 각 API의 C 120장과 F 정밀·자동 각 600장의 해시, 크기와 순서를 확인한 뒤 CPU에서 디코딩했다. 수치는 표시용 RGB8 채널별 절댓값 차이다. C는 카메라가 달라진 인접 화면이고 F는 동일 자세에서 정밀 단계와 자동 단계를 비교한다. p99가 0이어도 국소 차이가 남는다. 이 계산으로 선형 광량과 반사선의 동작 안정성까지 판정할 수 없다.

| 채널 차이 원자료 | C 인접 119쌍 평균 / p99 | F 다른 쌍 / 600 | F 평균 / p99 / 최대 | F 최대 프레임 · 좌표 · 채널 |
| --- | ---: | ---: | ---: | --- |
| [WebGL 2](verification/v3/rally-03/webgl2-rgb.json) | 9.768 / 70 | 200 | 0.000011869 / 0 / 135 | 356 · (1011, 623) · R |
| [WebGPU](verification/v3/rally-03/webgpu-rgb.json) | 9.768 / 70 | 200 | 0.000011867 / 0 / 135 | 356 · (1011, 623) · R |

두 API의 최대 차이는 356번 화면의 같은 지점이었다. 정밀 자세에서 [기존 뷰어](../../../examples/procedural-modeling/rally/viewer.ts)의 `pickPart`에 픽셀 중심 (1011.5, 623.5)을 1,920 × 1,080으로 정규화해 넣으면 [오른쪽 앞 타이어 돌기](../../../examples/procedural-modeling/rally/wheels.ts) `RightFrontLug16s1`이 선택된다. 이 값은 정밀 단계와 축약 단계가 달라지는 국소 사례다.

## 재현과 미완료 항목

- 제품 판에서 [기존 회귀 999건](verification/v3/rally-03/regression.txt)과 예제 타입 검사, 편집기·카메라 8개 확인, 공개 SDK 시험 7건을 통과했다. [추가 PNG 판독 시험](verification/v3/rally-03/offline.test.mjs)은 별도 1건이다. 1차에서 실행한 공통 패키지와 CLI 빌드 뒤로 예제와 검사 자료만 수정했다.
- `npm run check:public-api`는 기존 51개 분류 오류로 실패했다. 1차 출력은 [기존 기록](verification/v3/implementation/public-api.txt)과 바이트 단위로 같았다. `@everlight/compose#aggregation` 색인 경고도 남았다. 01의 구형 기준 측정기는 당시 퇴화 UV 160개를 기대한다. 현재 0개이므로 이전 판 재현에는 해당 기준 판 `0c5528c0`을 사용했다.
- 실기 재검증의 `complete`는 [검사기](../../../examples/procedural-modeling/rally/verify.ts)가 확인하는 자동 항목에 적용한다. 04 비용 측정은 **0/18회**다. 05 독립 재현과 외부 아트 승인은 받지 않았다. 이 상태에서 프레임 속도나 AAA급 완성도를 확정하지 않는다.

Node.js 24.18.0과 제품 판 `8403d266`에서 저장소 루트를 기준으로 실행한다. 실행기는 현재 Git 판과 증거의 판이 같은지 확인한다. 별도의 빈 출력 경로를 사용한다. 아래 명령은 각 단계의 성공을 확인한 뒤 하나씩 실행한다. 장치 잠금 충돌, 동시 사용, 시간 초과 또는 장치 손실 시 후속 장치 실행도 중단한다.

```sh
A=examples/procedural-modeling/rally
out="$(mktemp -d)/rally07"
node --import tsx "$A/verify.ts" --prepare "$out"
# 잠금 반납과 단독 사용을 확인한다.
node --import tsx "$A/verify.ts" --functional "$out" webgl2
# WebGL 2가 닫히고 잠금이 반납됐는지 다시 확인한다.
node --import tsx "$A/verify.ts" --functional "$out" webgpu
node --import tsx "$A/verify.ts" --verify "$out"
```

별도 검사 스크립트는 이 기록과 함께 추가했다. 제품 판에서 같은 경로로 검사 스크립트만 복사해 실행할 수 있다. `offline.mjs`와 그 시험은 FFmpeg의 PNG 디코더가 필요하다. 수치 비교용 원본과 두 장치의 전체 촬영 폴더는 로컬 `artifacts/rally07-8403d266-raw`에 보존했다. Git에는 선별한 원본 화면과 측정 기록을 넣었다.

```sh
Q=docs/features/procedural-modeling/verification/v3/rally-03
node --import tsx "$Q/angles.mjs"
node --import tsx "$Q/stripe.mjs"
node --test "$Q/offline.test.mjs"
node "$Q/offline.mjs" "$out/webgl2" "$out/webgl2-rgb.json"
node "$Q/offline.mjs" "$out/webgpu" "$out/webgpu-rgb.json"
```
