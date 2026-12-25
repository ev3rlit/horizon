# 엔진 로드맵 검증 기록

## 2026-12-20 KST · 오류의 근거와 복구 범위

`3a87d53`의 `reason`에서 실패 시점의 수치를 남기고 `cad66c6`의 진단과 `07e8b0a`의 `reported`에서 같은 값을 읽는다. [복구 범위 검사](../../tests/composition-recovery-flow.test.ts)는 저장된 처리기와 병렬 분기를 서로 바꾼 경우를 포함한다. `82f5a69`에서 복원할 때 선언이 허용하는 경로와 대조한다. 저장 데이터의 작성자를 인증하는 기능은 별도다.

| 검증 범위 | 확인한 결과 | 경계 |
| --- | --- | --- |
| 1·3 · 오류와 효과 | [전투 모델](../../tests/composition-combat-model.test.ts)에서 거부 2,675회의 수치를 독립 계산과 대조했다. [처리기 검사](../../tests/composition-reported.test.ts)에서 원자적 취소와 대기 후에도 관측값을 읽었다. | `reported`는 가장 안쪽 처리기가 잡은 오류의 수치를 읽는다. |
| 2·6 · 선언 검사 | `611c931`의 [참조 검사](../../tests/composition-reference-report.test.ts)에서 4,096개 개체와 3,100개 위치를 검사했다. [언어 서버](../../tests/language-protocol.mjs)는 243개 위치 중 200개를 보내고 나머지 개수를 알렸다. | 참조 연결이 실패한 경우에만 추가로 조사한다. 코드 실행과 추측을 통해 진단을 보충하지 않는다. |
| 6 · 원문 편집 | `0120276`의 처리기 연결과 [Studio 검사](../../examples/studio/tests/studio-source.mjs)에서 도구가 선택한 원문을 대조했다. 쓰기에 실패한 세 개체를 두 사유로 구분했다. | 같은 사유는 대표 개체와 개수로 표시한다. |

## 2026-12-20 KST · 대상이 있는 능력과 재사용 대기

`db91c3f`의 수신자 지정과 `6c60b61`의 자원·시간·피해 효과를 `d15abc9`의 [전투 플러그인](../guides/gameplay/gameplay.ko.md)에서 조합했다. 같은 시나리오를 플러그인이 없는 설치에서도 재생했다.

| 검증 범위 | 확인한 결과 | 경계 |
| --- | --- | --- |
| 1·3 · 전투와 시간 | [정수 모델](../../tests/composition-combat-model.test.ts)에서 3명의 공격 6종에 입력 4,608개를 보냈다. 명중 466회와 거부 2,675회의 결과 및 동시 만료 55회가 일치했다. | 체력·에너지·방패를 이산 열에 보관하고, 한 사수는 하나의 대기 시각을 공유한다. |
| 3 · 충돌과 행동 | [가장 가까운 표적을 고르는 검사](../../tests/composition-combat.test.ts)에서 방패가 막으면 비용·재사용 예약·소리·섬광 없이 거부했다. 봇은 방패와 에너지 부족에 다른 행동으로 대응했다. | 구 궤적의 첫 접촉을 확인한다. 팀과 자해 판정은 게임이 정한다. |
| 3·4 · 복원과 동기화 | JSON 체크포인트 240회와 기록 재생을 대조했다. [HTTP 검사](../../tests/network-gameplay.test.ts)에서 첫 명중 응답을 버리고 방을 재개한 후에도 화살 두 발의 피해와 지출만 남았다. | 메모리 저장소를 유지한 채 방을 닫고 다시 열었다. 관전자에게는 체력만 복제했다. |
| 5 · 저작과 검사 | [Studio](../../examples/studio/tests/studio-gameplay.mjs)와 CLI에서 `Lost`, `1ns`, `8`, `250ms`를 선택해 수정했다. [언어 서버](../../tests/language-protocol.mjs)에서 에너지가 있는 사수를 완성하고 정의로 이동했다. | 언어 서버는 선택된 스키마와 같은 목록의 원문으로 후보를 만들며, 시나리오의 입력은 Studio와 CLI가 실행한다. |

`npm run test:composition`, `npm run test:network`, `npm run test:language`, `npm --prefix examples/studio run test:studio:source`, `npm run test:consumer`로 재현한다. `artifacts/engine`의 `combat-model.log`, `combat-suite.log`와 `combat-{ui,gl,asar}/result.json`에 관측 결과를 남겼다.

## 2026-12-20 KST · 보행과 접촉

`0619090`의 구 충돌 계산과 `d3c4e21`의 [평면 이동](../guides/gameplay/physics.ko.md)을 [갑판 투영](../../examples/studio/polar-relay/clearance.ts)에 연결했다. 벽과 기둥의 근사 방식은 장면이 정하고, 원판이 실제로 움직일 수 있는 구간은 엔진이 구한다.

| 범위 | 검증 결과 | 한계 |
| --- | --- | --- |
| 1·3 · 연속 충돌 | [독립적인 거리 최소화](../../tests/composition-controller-oracle.test.ts)로 2,048개 이동 중 첫 접촉 904건과 3,082개 구간을 대조했다. | 한 평면 위의 정적 직사각형과 원을 대상으로 한다. |
| 3 · 보행 | [Polar Relay 검사](../../examples/studio/tests/polar-clearance.mjs)에서 배치물 2,751개의 꼭짓점을 변환해 장애물 128개를 대조했다. 40,035개 위치 중 통과 32,993개와 차단 7,042개가 일치했다. | 모델마다 세 축을 감싸는 상자를 보행 높이로 자른다. 사선 벽의 실제 삼각형까지 검사하지 않는다. |
| 2·3 · 화면 | 오프라인 페이지에서 오른쪽으로 여덟 번 이동했다. 다섯 번째부터 `x = 0.9495 m`에 머무르며 두 장애물 표면과의 거리 0.26 m를 유지했고 반대 키로 벗어났다. | 같은 배치의 R4 파일이 필요하다. 보행 중인 다른 인물은 없다. |

`npm --prefix examples/studio run test:physics:relay -- <폴더>`는 폴더 안의 `level.html`과 `level.json`을 사용한다. 기존 장면 제작 파일이 있는 작업 트리에서는 `npm --prefix examples/studio run reference:polar:level`로 생성한 `artifacts/reference/polar-relay`를 지정할 수 있다. 새로 만든 검사 페이지를 보관한 기본 폴더는 `artifacts/engine/relay-page`다. 장면 자료가 없는 경우에도 `npm run test:composition`에서 [작은 통로와 회전시킨 장애물](../../examples/studio/tests/composition-polar-clearance.test.ts)을 검사한다.

## 2026-12-20 KST · 충격 효과, 음악 전환과 원문 검사

한 번 확정한 출력에서 시각 효과와 음악 전환을 각각 계산한다. [기록을 편집한 뒤 재생하는 검사](../../examples/studio/tests/impact-vfx.mjs)와 [음악의 출력 순서 검사](../../tests/composition-music.test.ts)는 각각의 경계를 다룬다.

| 범위 | 확인한 동작 | 검증 경계 |
| --- | --- | --- |
| 3 · 입자 | `a9d4eb5`, `e921062`의 [입자](../guides/presentation/vfx.ko.md)를 [독립 수식](../../tests/composition-vfx-cone.test.ts)과 비교했다. 35,840개 입자와 215,040개 시각 표본에서 최대 위치 차이는 4.45×10⁻¹⁶ m 미만이었다. | 선언 시점과 발생 시드를 고정했다. 입자는 충돌 판정을 바꾸지 않는다. |
| 3 · Player | `f328917`의 [실제 플레이](../../examples/studio/tests/impact-player.mjs)에서 WebGPU, WebGL, 효과 끔과 패키징한 Electron을 비교했다. 경로마다 소리 7회와 체력 변화가 일치했다. 128방향 반경의 최대 차이는 Chrome 0.44 px, Electron 0.91 px였다. | 조준점에 투영한 충격파이며 전체 3D 장면의 깊이 가림을 검증한 수치가 아니다. |
| 3 · 음악 | `5e8f0d6`과 `9f9a86c`의 [게인과 PCM 혼합](../guides/presentation/audio.ko.md)을 [두 녹음](../../tests/music-recordings.mjs)으로 검증했다. FFmpeg의 독립 혼합과 스테레오 샘플 1,657,800개를 대조한 최대 차이는 2.99×10⁻⁸ 미만이었다. | 44.1 및 48 kHz의 9초 구간을 비교했다. 장치 지연은 측정하지 않았다. |
| 5 · 선언 편집 | `6dca407`과 `101240b`에서 [스키마 모음](../guides/language/schemas.ko.md)과 편집 순서를 공유한다. [고정 순서의 4층 그래프 64개](../../tests/composition-parts-language.test.ts)에서 제안한 후보 353개를 각각 다시 컴파일했다. | 신뢰한 검증기를 등록하고 선언에서 이름으로 선택한다. |
| 5 · 시점 검사 | `477786a`와 `712240f`의 [Studio](../../examples/studio/tests/studio-media.mjs), [음악](../../packages/cli/tests/music-review.test.ts) 및 [입자 CLI](../../packages/cli/tests/vfx-review.test.ts)가 실제 계산값과 원문을 공유한다. 방출 없이 얻은 [2,622개 표본](../../tests/composition-vfx-profile.test.ts)도 실제 실행과 일치했다. | 이전·다음 변화는 정수 마이크로초다. 한 시점에 동시에 발생한 출력과 방출은 별도 원문으로 연결한다. |

`npm --prefix examples/studio run test:ui:impact`, `npm run test:audio:mix`, `npm run test:language`, `npm --prefix examples/studio run test:studio:source`로 재실행한다. `artifacts/engine`의 `vfx-verified`, `music-field-first`, `vfx-ui-ordered`에 당시 관측값을 남겼다. 마지막 통합 검사에서 `npm test` 1,218건, `npm run test:composition` 798건, `npm run test:schemas` 49종과 분리 설치 검사가 통과했다.

## 2026-12-20 KST · 경사면 보행과 도구 합성

`e8d592e`와 `158f2af`의 [지면](../guides/world/field.ko.md)을 `453a487`의 [발목 보정](../guides/presentation/animation.ko.md#경사진-지면에서-발바닥-맞추기)에 사용했다. `45d3f0e`에서는 접점을 선택하면 원래 간격 선언으로 이동한다.

| 범위 | 확인한 동작 | 검증 경계 |
| --- | --- | --- |
| 3 · 지면 | [R16 조사](../../tests/field-survey.mjs)에서 6개 지형의 24구역과 835,584개 표본으로 높이·법선을 대조했다. | 격자 간격과 지정 반경에 따라 측정하는 기울기가 달라진다. |
| 3 · 자세 | [두 발 검사](../../tests/field-footing.mjs)에서 발목 목표 12,048개의 최대 오차가 2.73×10⁻¹² m였다. [분석식 검사](../../tests/composition-placement.test.ts)에서 시간 역행과 실패 후 재시도도 확인했다. | 한 발의 접점 하나를 맞춘다. 마찰이나 몸 전체의 균형은 계산하지 않는다. |
| 5 · 편집 | [Studio](../../examples/studio/tests/studio-source.mjs)에서 목표·법선·간격과 원문을 WebGPU·WebGL·ASAR 세 환경에서 대조했다. [언어 서버](../../tests/language-protocol.mjs)는 모든 속도에서 길이 단위로 제공되는 채널만 추천한다. | 표본은 컴파일된 지면의 좌표계를 따른다. |
| 5 · 도구 | `16c61c2`와 `78d2b57`에서 기본 [검사 도구](../guides/tools/inspection.ko.md)의 행을 빼거나 교체했다. [편집 조합 검사](../../tests/composition-inspector.test.ts)에서 1,296개 순서와 중간 원문 위치를 대조했다. | 텍스트와 스칼라 경로만 평가하며 장치 함수는 실행하지 않는다. |

`npm run test:field:survey`, `npm run test:language` 99건, `npm run test:composition` 718건, `npm --prefix examples/studio run test:studio:source`와 독립 설치 검사가 통과했다. 측정 자료는 `artifacts/engine/placement-reference/report.json`과 `artifacts/engine/placement-web/footing.png`에 남겼다.

## 2026-12-20 KST · 두 마디 제약과 목표 확인

`4e2be58`에서 [역운동학](../guides/presentation/animation.ko.md#두-마디-팔로-움직이는-손잡이-잡기)을 추가했다. 어깨·팔꿈치·손목과 목표를 지정하면 컴파일러가 그 아래에 붙은 물체까지 계산 순서를 정한다.

| 범위 | 재현한 결과 | 검증 경계 |
| --- | --- | --- |
| 1–3 · 자세 계산 | [접선과 독립 수학 검사](../../tests/composition-ik-matrix.test.ts)에서 정확히 접거나 편 팔 1,800건의 오거부 281건을 모두 해결했다. 3,600프레임에서 도달 1,631건과 제한 1,969건을 Three.js로 비교했다. | 위치 차이는 2.14×10⁻¹⁴ m 이내였다. 두 마디 해석해이며 전신 동역학과 충돌을 고려하지 않는다. |
| 1 · 부분 실패 | [손잡이와 두 손](../../tests/composition-ik.test.ts)에서 앞선 손이 움직인 뒤 다음 손이 실패하면 출력 버퍼가 전부 보존되고 재탐색 결과가 같다. | 입력 시각의 동작에서 매번 다시 계산한다. 움직임 사이의 연속성 제약은 없다. |
| 5 · 제작 환경 | [언어 서버](../../tests/language-protocol.mjs)에서 순환하는 목표를 찾아 허용되는 관절로 교체했다. [Studio](../../examples/studio/tests/studio-source.mjs)에서 목표가 3 m 떨어졌을 때 손목의 x 좌표 2 m와 남은 거리 1 m를 확인하고 해당 목표의 참조를 선택했다. | Chrome WebGPU·WebGL과 Electron ASAR에서 각각 원문 선택 32건과 검사 워커 62개 종료를 확인했다. 검사 결과는 기본 응답과 분리해 요청할 수 있다. |

`npm run test:language` 85건, `npm test` 1,100건이 통과했다. `npm --prefix examples/studio run test:frame-pipeline`에서 Rime과 Romsdalen의 복원 차이는 두 렌더러 모두 0이었다. ASAR Player로 11개 월드의 재생과 복원을 검사했다.

## 2026-12-20 KST · 관절 계층과 동작 연결

`813fe92`와 `39fa678`의 [동작 연결](../guides/presentation/animation.ko.md#이동-속도에서-발끝까지-한-번에-계산하기)을 Studio와 언어 서버까지 대조했다.

| 범위 | 확인한 동작 | 검증 경계 |
| --- | --- | --- |
| 3 · 순방향 운동학 | [기준 행렬 비교](../../examples/studio/tests/composition-skeleton-matrix.test.ts)에서 보행 2,400프레임과 512개 관절의 역순 계층을 계산했다. Three.js와 비교한 29,088개 관절의 위치 차이는 최대 1.71e-13 m 이내였다. | 고정 길이·이동·회전의 합성이다. 스키닝, 동적 충돌과 지면 보정은 포함하지 않았다. |
| 1–3 · 동작 실행 | [연결 검사](../../tests/composition-rig.test.ts)에서 클립·속도별 혼합·관절 결과가 직접 연결과 일치했다. 중간 계산 실패 시 출력 버퍼도 유지됐다. | [벤치마크](../../tests/animation-rig-bench.mjs)는 17관절, 14채널, 3,600프레임에서 위치와 회전 전체를 대조한다. 실제 장면 렌더링 비용은 재지 않는다. |
| 5 · 편집과 진단 | [언어 서버](../../tests/language-protocol.mjs)가 순환할 부모 후보를 빼고 같은 채널을 공급하는 모든 클립으로 이동했다. [Studio](../../examples/studio/tests/studio-source.mjs)에서 5 m/s·0.5초의 오른쪽 무릎 위치를 삼각함수 계산과 대조하고 YAML 원문의 해당 이름을 선택했다. | Chrome WebGPU·WebGL 2와 Electron ASAR에서 각각 진단 선택 32건, 워커 60개 실행 후 잔존 0개를 확인했다. 390×790 창 크기 변경은 Chrome에서 확인했다. |

`npm run test:language` 80건, `npm run test:composition` 669건, `npm test` 1,086건이 통과했다. `npm run bench:rig`와 `npm --prefix examples/studio run test:studio:source`로 재현한다. Studio 그림과 입력·결과는 `artifacts/engine/rig-ui-resize`, `rig-review-gl`, `rig-review-asar`에 기록했다.

## 2026-12-20 KST · 명중, 피해, 재생과 소리

`dd411ca`의 [값 변경](../guides/language/algebra.ko.md)과 `80b2330`의 [신호 관찰](../guides/language/signals.ko.md)을 [선택형 피격 규칙](../../src/plugins/impact.ts)에 연결했다. `artifacts/engine/ui-direction-webgpu`·`ui-direction-webgl`·`ui-angular-asar` 아래 `play.json`은 상태와 소리, `angles.json`은 각 조준점의 측정치다.

| 목표 | 재현한 동작 | 검증 경계 |
| --- | --- | --- |
| 0–1 · 반응과 오류 | [변경 전후](../../tests/composition-transitions.test.ts)를 한 전파 단계마다 기록했다. 실패한 원자적 피해가 바꾼 값·예약·출력·재생 위치가 함께 복구된다. | 변화 관찰은 이산 열에 적용한다. 연속 신호는 표본 시각을 명시한다. |
| 2 · UI와 표시 실패 | [메모리 화면](../../tests/ui-signal.test.tsx)이 같은 열을 한 번만 읽고 화면을 갱신한다. 읽기 실패는 이전 표시를 유지하고 장치 실패는 확정된 화면의 버튼과 포커스를 유지한다. | 화면 아이콘의 중심 회전이다. 월드 공간 스켈레톤과 스키닝은 별도다. |
| 3 · 입력과 연출 | [발사 12단계](../../examples/studio/tests/impact-player.mjs)에서 충돌·체력·노출·효과음·조준점 회전과 재시작을 비교했다. 명목상 목표 각도 12개와 실제 픽셀의 차이는 Chrome 두 경로에서 최대 0.28도 이내, Electron에서 0.24도 이내였다. | 로컬 구형 표적, Web Audio 출력 전 분석기, 화면 UI를 검사했다. 조준점의 네 방향 대칭을 고려해 90도 주기로 비교한다. |
| 3 · 교체 가능성 | [게임과 표시 분리](../../tests/ui-impact.test.tsx) 검사에서 재생 시계·발광·노출을 빼고 음을 교체하거나 꺼도 충돌 시각·판정·오류와 체력이 같았다. | 게임 판정 비교는 헤드리스에서 실행했다. 장치별 음질을 판정하지 않는다. |

`npm run test:ui` 43건과 `npm run test:composition` 648건이 통과했다. `npm --prefix examples/studio run test:ui:impact`, `GL=1 npm --prefix examples/studio run test:ui:impact`, 패키징 후 `ASAR=artifacts/everlight-engine-0.2.0.asar npm --prefix examples/studio run test:ui:impact`로 재현한다. 기본 Player도 선택형 HUD를 로드하지 않고 11개 월드를 열었다.

## 2026-12-20 KST · 정수 시계, 예약 교체와 재생 효과

`51865e6` 이후 `e6af825`까지의 코어와 Studio의 예약 검사 결과를 추가한다.

| 목표 | 실행 근거 | 검증 경계 |
| --- | --- | --- |
| 0 · 오류와 합성 | [연산 설정과 인수](../../tests/composition-feature-source.test.ts)의 원인·원문 위치를 보존하고 마커가 제어 명령 앞에 추가돼도 JSON·YAML의 해당 필드로 이동했다. | 원문 추적에 필요한 입력 사본은 제작 환경에만 둔다. |
| 1 · 시계와 복원 | [정수 게임 시각](../../tests/composition-game-time.test.ts)으로 상한 부근의 인접한 4,096틱을 구별했다. [ECS 예약](../../tests/composition-deadline.test.ts)은 97개 행에서 변경 4,096건을 독립 정렬 목록과 대조했다. | 동적으로 만든 예약이 한 번의 진행 한도에 도달하면 이미 확정한 상태를 보존하고 다음 실행 직전 멈춘다. |
| 3 · 애니메이션 이벤트 | [재생 시계](../../tests/composition-playhead.test.ts)와 [마커](../../tests/composition-markers.test.ts)에 4,096단계의 입력과 중간 복원을 적용했다. 조기 정지·조작 오류·같은 시각의 거부 이후에도 출력 시각과 순서가 정수 기준 모델과 일치했다. | 재생 시계에 놓은 절대 위치다. 트랙의 반복 구간과 독립적이다. |
| 5 · 검사 도구 | [Studio](../../examples/studio/tests/studio-source.mjs)에서 도착 직전 0.875초부터 예약 버튼으로 1초와 1.25초에 이동해 도착음·문 열기 순서를 확인했다. WebGPU·WebGL 2·ASAR 각각 검사 워커 54개를 실행하고 모두 종료했다. | 미리보기는 현재의 다음 예약과 최근 출력 최대 8건을 표시한다. 나중에 교체할 예약을 예측하지 않는다. |

`npm test` 1,040건, `npm run test:composition` 632건, `npm run test:language` 72건, 설치 SDK, 카탈로그·월드 11개 검사와 패키지 Player를 확인했다. 테스트 묶음 간 집계는 겹친다. `npm --prefix examples/studio run test:frame-pipeline`의 Rime·Romsdalen 내보내기와 복원 영상 대조에서 WebGPU의 채널별 최대 차이는 각각 0·8, WebGL 2는 모두 0이었다.

## 2026-12-20 KST · 여러 채널의 자세와 속도별 혼합

`7c16b85` 이후 `c1b9672`의 [블렌드 트리](../guides/presentation/animation.ko.md)와 Studio의 축 탐색을 검증했다.

| 목표 | 실행 근거 | 검증 경계 |
| --- | --- | --- |
| 0 · 단위와 합성 | [속도 환산](../../tests/composition-units.test.ts)으로 10.8 km/h를 3 m/s에 연결하고 [시계·단위 계약](../../tests/composition-blend-tree.test.ts)을 원문과 실행 계획에서 다시 검사했다. | 자동 단위 변환을 하지 않는다. |
| 3 · 애니메이션 | 정지·걷기·달리기를 0·3·7 m/s에 놓고 JSON과 YAML 각각 512틱의 자세를 독립 수식과 대조했다. 128개 기준점도 채널당 한 연산으로 연결된다. | 한 축의 수치 채널이다. 여러 관절의 계층과 지면 경사 보정은 별도다. |
| 5 · 원문 검사 | [언어 서버](../../tests/language-protocol.mjs)에서 첫 클립의 채널로 이동하고 [Studio](../../examples/studio/tests/studio-source.mjs)에서 속도와 선택 채널을 옮겼다. 미리보기와 재생을 88개 조합에서 비교했다. | 지정한 시각을 고정한다. 시각을 바꾸면 다시 검사한다. |

작업 트리에서 `npm test` 968건, `npm run test:composition` 560건, `npm run test:language` 60건과 설치 SDK가 통과했다. 세 집계는 일부 겹친다. WebGPU와 WebGL 2의 Rime·Romsdalen 내보내기 및 복구, ASAR의 Studio 진단 25건과 Player의 월드 11개를 확인했다. [비교 측정](../../tests/animation-blend-bench.mjs)은 Node.js와 CPU에서 같은 값을 출력한 두 신호 그래프만 비교한다.

## 2026-12-20 KST · 지형 위의 접촉과 시간에 따른 값

`996e79c` 이후 `7c16b85`까지의 코어와 트랙 검사 도구를 확인했다.

| 목표 | 실행 근거 | 검증 경계 |
| --- | --- | --- |
| 0 · 물리량과 좌표 | [스칼라 필드](../../tests/composition-fields.test.ts)와 [두 좌표 신호](../../tests/composition-lookup.test.ts)에서 좌표계·단위·시계가 맞을 때만 표본을 사용한다. | 평면의 정규 격자다. 좌표 변환은 선언에 명시한다. |
| 1 · 시계 의존성 | [시뮬레이션 시각](../../tests/composition-game-time.test.ts)을 읽는 효과와 시각이 바뀔 때마다 갱신할 식을 분리했다. | `gameTime()`은 게임 초를 나타낸다. 실제 벽시계와 독립적이다. |
| 3 · 지형과 물리 | [원본 고도 여섯 개](../../tests/field-survey.mjs)에서 표본 786,432개를 대조하고, [수직 낙하](../../tests/composition-surface.test.ts)의 접촉 시점과 충돌 속도를 확인했다. 지형·주기 조합 432건에서 한 틱 늦는 접촉이 없었다. | 직전 위치와 속도에서 한 주기 동안 일정한 중력을 적용한다. 지면의 높이는 틱마다 읽는다. |
| 3 · 애니메이션 | [키프레임](../../tests/composition-animation.test.ts) 513개를 불균일하게 배치하고 24,576번의 임의 접근을 정수 시각·선형 검색과 대조했다. | 단위가 있는 수치 한 개를 다룬다. 뼈대 자세는 범위 밖이다. |
| 5 · 제작과 진단 | [Studio 검사](../../examples/studio/tests/studio-source.mjs)에서 키를 선택하거나 시간축을 움직여 값을 확인했다. 잘못된 키의 위치를 [언어 서버](../../tests/language-protocol.mjs)·CLI와 대조했다. | 그래프는 첫 구간을 표시한다. 반복·왕복 입력 시각은 먼저 구간 안의 위치로 변환한다. |

작업 트리에서 `npm test` 934건과 `npm run test:composition` 526건, 독립 설치본 검사가 통과했다. `npm --prefix examples/studio run test:frame-pipeline`으로 Rime·Romsdalen의 WebGPU와 WebGL 2에서 각각 내보낸 프레임과 복구한 화면을 비교했다. 이 두 장면의 채널별 최대 차이는 0이었다. 패키징한 Player로 11개 월드를 열고 잘못된 파일에서 복구했다.

## 2026-12-20 KST · 단위와 시계를 포함하는 도메인 합성

`a9db9f7` 이후 `996e79c`의 구현과 실제 배포본 검사 결과를 추가한다. 번호는 아래와 같이 기존 로드맵 단계를 따른다.

| 목표 | 실행 근거 | 검증 경계 |
| --- | --- | --- |
| 0 · 합성과 오류 | [부품 조립](../../tests/composition-assembly.test.ts)에서 잘못된 입력의 원인을 유지한다. [월드 재생](../../tests/composition-playback.test.ts)에서 이미 소비한 거부가 그다음 입력을 막지 않는다. | 컴파일 실패나 아직 소비하지 않은 입력에서의 중단은 구분한다. |
| 0 · 단위와 신호 | [단위가 있는 계산](../../tests/composition-units.test.ts)과 [주기·좌표 변환](../../tests/composition-signals.test.ts)으로 같은 함수를 다른 원천에 적용했다. [입출력 조건](../../tests/composition-ports.test.ts)은 구조 변경과 복원 때 다시 검사한다. | 등록한 수치 단위와 1차원 좌표 변환을 지원한다. 한 연결 안의 연쇄 표본화는 거부한다. |
| 1 · 시간 | [주파수](../../tests/composition-frequency.test.ts)와 [관측 주기](../../tests/composition-observation-rate.test.ts)로 예약한 시점, 같은 시점의 순서와 중간 복원을 비교했다. | 정수 시계의 예약 시점이 대상이다. 장치의 실시간 지연은 측정하지 않는다. |
| 3 · 음향과 물리 | [시나리오](../../tests/composition-scenario-wiring.test.ts)에서 음량으로 중력을 제어했다. [두 녹음의 FFmpeg 대조](../../tests/audio-motion.mjs)에서 진폭 950개와 5,700틱 뒤의 높이를 확인했다. | PCM의 RMS·peak와 수직 등가속도 구간이 대상이다. 장치에서 녹음하거나 지면과 충돌하는 과정은 범위 밖이다. |
| 5 · 제작 도구 | [표준 입출력 언어 서버](../../tests/language-protocol.mjs)의 자동 완성과 수정, [Studio](../../examples/studio/tests/studio-source.mjs)의 원문 선택 18건을 CLI와 대조했다. WebGPU, WebGL, Electron에서 각각 검사 작업자 32개가 모두 종료됐다. | 독립 음량계는 입력이 없어 진폭이 0이다. 녹음 신호는 엔진 입력으로 검사했다. |

재실행에는 `npm run test:composition`, `test:domains:audio`, `test:language`, `test:studio:source`를 사용한다. `996e79c`의 작업 트리에서 합성 458건, 언어 39건, 전체 866건과 설치 소비자가 통과했다. [작업 기록](../records/engine-progress.ko.md)에 패키징 및 렌더러별 재검사 결과를 남겼다.

## 2026-12-20 KST · 추가로 확인한 범위

`32d3d43` 이후 `a9db9f7`까지의 검증이다. 아래 범위는 그 시점의 원래 조사표에 추가한다. 각 행은 개별 사용 사례를 가리킨다.

| 목표 | 실행 근거 | 검증 경계 |
| --- | --- | --- |
| 0–1 · 오류와 재생 | [입력 기록](../../tests/composition-recording.test.ts)을 떼어 보관하고 분기와 되감기를 대조했다. [오류 관찰](../guides/language/algebra.ko.md)에서 규칙의 확정 여부와 예약된 작업의 소비 여부를 분리했다. | 실패한 외부 장치의 작업을 시뮬레이션이 되돌리지는 않는다. |
| 1 · 타입별 이벤트 버퍼 | [수치 필드](../../tests/composition-fields.test.ts), [묶음](../../tests/composition-buffer.test.ts), [직접 전송 대조](../../tests/event-buffer-mix.mjs)에서 64개 시드, 24,164개 입력과 2,048개 중간 시점이 일치했다. | 유한한 수치와 이름이 있는 수치 필드가 대상이다. 큐의 대기 항목은 게임 저장과 별도다. |
| 1 · 작업 분할과 수명 | [독립 실행](../guides/tools/trials.ko.md)을 Node와 Chrome 작업자에 분배했다. 중단·시간 초과·응답 유실 후 종료를 관찰했다. [구독 해제](../../tests/subscription-lifetime.mjs)와 [버퍼 해제](../../tests/event-buffer-lifetime.mjs)를 검사했다. | 한 게임 안의 시스템은 정해진 순서로 실행한다. 하드웨어에 따른 속도 향상은 별도 측정 대상이다. |
| 3 · 명령과 물리 | [주문](../../tests/composition-network-orders.test.ts)의 단가가 로컬·AI·접촉·구역에서 유지됐다. [첫 접촉](../../tests/composition-streaming-contacts.test.ts)은 구역 경계와 이동하는 신호를 고려한다. | 구체와 선분을 이용한 질의다. 일반 강체 해석은 포함하지 않는다. |
| 4 · 지속되는 서버 방 | [HTTP 응답 유실과 SQLite 재시작](../../tests/network-order-http.test.ts), [WebSocket·WebRTC 및 IndexedDB 재개](../../tests/network-browser.mjs) 후 잔액과 단일 배송을 확인했다. | 로컬 호스트와 로컬 피어를 사용했다. 보관 기한을 지난 명령의 영수증과 외부 결제 서비스까지의 중복 방지는 범위 밖이다. |
| 4 · 구역 스트리밍 | [구역 이동](../../tests/composition-streaming-route.test.ts)과 [Chrome의 중단·재시도·저장소 재개](../../tests/streaming-browser.mjs)를 확인했다. | 독립적인 게임 구역이 대상이다. 경계를 넘어 엔티티를 이관하는 검사는 남았다. |
| 5 · 원문과 편집 | [이벤트 필드와 명령](../../tests/composition-field-review.test.ts)을 자동 완성하고 같은 문서의 정의로 이동했다. [설치한 표준 입출력 서버](../../tests/language-protocol.mjs)에서 수정과 닫기를 보냈다. | 여러 파일을 함께 바꾸는 이름 변경과 함수가 생성한 내부 규칙 탐색은 미검증이다. |

재실행은 `npm run test:buffer`, `test:trials`, `test:trials:browser`, `test:streaming`, `test:streaming:browser`, `test:network`, `test:network:browser`, `test:language`를 사용한다. `a9db9f7`의 작업 트리에서 `npm run check`, 합성 377건, 언어 33건, 전체 783건, 11월드와 설치 소비자를 확인했다. 각각의 실행 조건과 로그는 [작업 기록](../records/engine-progress.ko.md)에 있다.

## 2026-12-20 KST · 초기 검증

2026-12-20 KST · `32d3d43`까지의 엔진과 당시 작업 트리에서 확인한 내용이다. 12월 19일 `phases.ko.md`의 42개 목표 중 새 근거가 생긴 항목을 아래에 적었다. 원래 조사표와 집계는 유지한다. 각 단계는 서로 다른 규모의 작업을 포함한다. 596개 후보의 구현률은 계산하지 않는다.

## 어떤 동작을 확인했나

| 단계와 목표 | 재현한 동작 | 남은 범위 |
| --- | --- | --- |
| 0 · 기본 연산과 IR | [등록한 연산](../../tests/composition-algebra.test.ts)의 이름과 버전으로 식을 재구성한다. [시나리오](../../tests/composition-scenario.test.ts)는 표의 행을 검증하고 조합해 같은 게임 IR을 만든다. | 등록된 수치 연산의 구현은 호스트에 있어야 한다. 렌더 패스와 오디오 전체를 게임 IR로 실행하지 않는다. |
| 0–1 · 오류와 확정 | [순차·원자적 실행](../../tests/composition-error.test.ts)에서 0 나눗셈 뒤 마나는 각각 7과 10이다. 확정된 경우에만 구독과 소리가 한 번씩 진행된다. [병행 실패](../../tests/composition-parallel-time.test.ts)와 [복구 경로](../../tests/composition-failure-paths.test.ts)를 추적한다. | 복구 가능성을 보수적으로 표시한다. 특정 입력이 해당 분기를 실행할지는 재생으로 확인한다. |
| 1 · ECS와 스케줄러 | [생성·제거·구성 변경](../../tests/composition-ecs.test.ts) 후 오래된 핸들과 예약을 구별한다. [효과](../../tests/composition-effects.test.ts)의 소유자와 수명, [중단점 복원](../../tests/composition-generative.test.ts)과 [재생 차이](../../tests/composition-verifier.test.ts)를 대조한다. | 구조 변경은 재연결 비용을 수반한다. 게임 시스템의 멀티코어 분배와 범용 메모리 추적은 미검증이다. |
| 2 · 선언형 UI | [게임 HUD](../guides/presentation/game-ui.ko.md)의 구름 값과 실제 Boreal 프레임을 입력·되감기·월드 교체 전후에 비교했다. 기본 Player에 HUD 런타임이 로드되지 않는지도 확인했다. | 패드 논리 입력까지 확인했다. 실물 컨트롤러와 다양한 기기에서의 접근성 검증이 남았다. |
| 3 · 충돌·전투·음향 | [피격 흐름](../../examples/studio/tests/impact-player.mjs)에서 실제 클릭, 충돌, 체력·HUD, 음향과 재시작을 확인했다. 보호막이 막은 공격은 피해와 소리를 만들지 않았다. | 선택형 훈련 규칙과 [도메인 합성](../guides/language/domains.ko.md)의 범위다. 완성 게임이나 범용 물리·애니메이션 시스템을 판정하지 않았다. |
| 3 · AI와 내비게이션 | [행동 선택](../../tests/composition-behavior.test.ts)이 HUD와 같은 거부 코드를 처리한다. [경로 탐색](../../tests/composition-navigation.test.ts)을 독립적인 최단 거리 계산과 대조했다. | 선언한 그래프에서의 탐색이다. 메시 자동 구축과 군중 회피는 미검증이다. |
| 4 · 네트워크 | [서버 권한과 보정](../guides/gameplay/network.ko.md), [HTTP 응답 유실](../../tests/network-http.test.ts), [플러그인 복제 조건](../../tests/composition-network-contract.test.ts)을 검사했다. Chrome의 WebSocket과 WebRTC에서 예측 8이 서버값 5로 보정됐다. | 로컬 통신까지 검증했다. 공개망 인증과 서버 재시작을 가로지르는 명령 처리는 별도 문제다. |
| 4 · 저장과 복원 | [저장소](../guides/gameplay/persistence.ko.md)에서 SQLite의 동시 쓰기와 중단, IndexedDB의 여러 탭 경합과 다시 열기를 확인했다. | 게임 전체의 체크포인트를 복원한다. 한 월드에서 독립된 구역만 내리고 다시 불러오는 검사는 남아 있다. |
| 4 · 컴파일러 최적화 | [상수 계산](../../tests/composition-fold.test.ts)이 단락 평가와 오류 위치를 지키는지 검사했다. | 산술·조건식에 한정된다. 루프 융합과 여러 실행 대상용 코드 생성은 미확인이다. |
| 5 · 에디터와 언어 서버 | [Studio](../../examples/studio/tests/studio-source.mjs)에서 원인과 원문 위치를 선택했다. [설치한 언어 서버](../guides/tools/language-server.ko.md)에 문서 변경을 보내 진단과 자동 완성을 확인했다. | JSON·YAML 및 로컬 표준 입출력 범위다. 여러 문서에 걸친 리팩터링은 미검증이다. |
| 5 · 플러그인·AI·패키지 | [로컬 레지스트리](../guides/language/plugins.ko.md)로 의존성·권한을 검사하고 과수원에 같은 기능을 조합했다. [목표 탐색](../guides/language/intent.ko.md)은 후보를 재생하고 원상 복구할 수 있는 변경을 반환한다. [외부 소비자](../../tests/consumer.mjs)가 패키지를 설치한다. | 원격 패키지 배포·검색, 범용 장르 모음과 자동 생성 모델은 미검증이다. |

## 재실행

검사 수는 현재 트리의 데이터와 테스트 파일에 따라 달라진다. 개별 검사와 전체 검사는 겹친다. 아래 결과를 합산하지 않는다. 원본 로그는 이 체크아웃의 `artifacts/engine/`에 둔다.

- Node 24에서 `npm run check`, `npm run test:composition` 249건, `npm run test:ui` 32건, `npm run test:language` 13건, `npm run test:time` 19건과 6건, `npm run test:game-data`의 Go·SDK·TypeScript 및 월드 검사가 통과했다. `roadmap-engine.log`와 [시간 및 게임 데이터 가이드](../guides/language/time-and-data.ko.md)를 참조한다.
- 루프백 수신을 허용한 환경에서 `npm run test:network` 17건과 `npm test` 652건이 통과했다. `roadmap-net.log`에 별도 집계가 있다.
- Chrome에서 `npm run test:network:browser`, `npm run test:persistence:browser`와 `npm run test:time:browser`가 통과했다. `roadmap-channels.log`와 `roadmap-channels/results.json`, `roadmap-idb/results.json`에 채널별 보정, 저장 취소 후 상태, 세 시간대 결과를 보존했다.
- 앞선 각 구현의 `npm --prefix examples/studio run test:ui:player`, `npm --prefix examples/studio run test:ui:impact`, `npm --prefix examples/studio run test:studio:source`, `npm run package`, `npm --prefix examples/studio run test:player` 및 `npm run test:consumer`의 실행 시점과 실패 후 수정 내역은 [개발 기록](../records/engine-progress.ko.md)에 있다. 화면 재현에는 Chrome 또는 패키징한 Player가 필요하다.
