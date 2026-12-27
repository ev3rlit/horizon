# Procedural Modeling v4 · 접합부가 매끄러워도 반사가 몰리는 이유

2026-12-27 · 01 Ultra · `main` `0e21e824` 기준 · [공동 기준](../graphics/v2/verification/rally-07.ko.md)

**현행 엔진에는 곡률을 검사하는 기능이 있다.** 주된 공백은 어느 경계가 한 장의 외판인지 선언하고, 편집 전후의 단면을 그 요건에 맞게 만드는 과정이다. [v3에서 통과한 시험](rally-verification-v3.ko.md)은 계속 유지한다.

## 실제 펜더에서 요구 조건 하나만 바꿔 본 결과

[펜더 원본](../../../examples/procedural-modeling/rally/fender.ts)의 `wingSource`가 만든 `surface.network@1`에 `surface.offset@1`의 가중 변위를 적용했다. 각 접합을 한 번에 하나씩만 G1에서 G2로 올렸다. 위치, 제어점, 다른 접합과 분할 수는 그대로 뒀다. [실행 코드](verification/v4/continuity.probe.mts)와 [원시 표본](verification/v4/continuity.json)을 함께 보존했다.

| 기준면과 변위 | 원래 G1 망 · 미리보기와 확정 | G2로 올린 접합 중 거절 | 아치 립 v=0에서 곡률 차이 범위 (m⁻¹) | v=0.5에서 한계 초과 |
| --- | --- | ---: | ---: | ---: |
| 앞 · 0mm | 통과 | 3/3 | 1.186~7.688 | 3/3 |
| 뒤 · 0mm | 통과 | 5/5 | 0.652~58.944 | 3/5 |
| 앞 · +12mm | 통과 | 3/3 | 1.163~4.329 | 3/3 |

- 고유 경계 8개에 앞쪽 편집 후 재검사 3건을 더했다. 모두 `model.continuity`에서 최초 실패 위치가 `t=0`이었다. 각 경계의 내부 매개변수 `v=0.5`에서도 9건이 한계를 넘었다. 이 위치는 호 길이의 절반과 다를 수 있다. 정규화된 두 법선의 벡터 차는 그 지점에서 모두 10⁻¹²보다 작았다.
- [미분 검사](../../../packages/engine/src/modeling/surface-differential.ts)는 표시 법선을 섞기 전에 수행한다. `crease`는 위치 0.05mm, G1은 법선 각도 0.25°까지, G2는 추가로 경계 접선·직교 방향·그 사이 방향에서 잰 **법곡률 차이의 최댓값** 0.05m⁻¹까지 허용한다. 표의 값은 평균 곡률이나 주곡률이 아니다.
- 반대 방향으로 연결한 [기존 G2 대조 원본](verification/v3/design/joint.source.json)은 같은 검사에서 256면을 만들었다. 따라서 모든 G2 요청이 거절되는 현상은 아니다. 현재 펜더는 선언한 G1 요건을 만족한다. 강화 실험의 거절을 기존 제품 결함 수로 세지 않는다.

## C-42는 어느 부품인가

[![주등 옆 반사 띠](verification/v3/rally-03/C-42.png)](verification/v3/rally-03/inspection.ko.md)

[픽셀에서 부품을 찾는 검사](verification/v3/rally-03/stripe.mjs)는 스윕 카메라의 광선을 삼각형에 쏘고 보간한 법선에서 반사 방향을 계산한다. `LeftNose`의 x=625~665, y=669~670 다섯 점에서 가로 1px당 반사 고도 변화는 0.556~1.111°였다. `BonnetWrap-1`의 다른 네 점은 0.015~0.027°다. [경계 계측](verification/v3/rally-03/angles.mjs)의 네 코너 각 73개 대응점에서는 위치 차이 0mm, 최대 법선 차이는 앞 0.063°, 뒤 0.092°다. 두 검사를 `845fdcf5`에서 다시 실행해 빌드 ID를 제외한 [화면 좌표 결과](verification/v3/rally-03/stripe.json)와 [경계 결과](verification/v3/rally-03/angles.json)가 이전 기록과 일치함을 확인했다.

`LeftNose`는 [flank.ts](../../../examples/procedural-modeling/rally/flank.ts)가 펜더의 16분할과 프레스 패널의 72분할을 잇는 별도 곡면이다. 위 G2 반례는 펜더 원본 내부를 측정했다. **서로 다른 부위다.** 코너의 반사 밀집이 펜더 접합 탓이라는 결론은 낼 수 없다. 이 지점은 코너 내부의 단면 변화, 삼각 분할과 보간, [그래픽스의 띠 필터](../graphics/v2/photographic-output.ko.md)를 차례로 바꿔 판별한다.

## 재사용 지도와 반례

| 현재 근거 | 재사용할 부분 | v4에서 검증할 공백 |
| --- | --- | --- |
| [패치 배치](../../../packages/engine/src/modeling/surface-layout.ts)와 [메시 생성](../../../packages/engine/src/modeling/surface-network.ts) | 4×4 제어망, 공유 키와 역방향, 연결 축 분할 수 동기화, 차트 분리. 축별 2의 거듭제곱 ≤ 256, 망당 패치 256·접합 512·삼각형 131,072 한도 | 72분할을 그대로 넣을 수 없다. 기존 16↔72 연결을 보존한 채 공통 경계로 재표본화한 결과를 따로 비교한다. |
| [조립과 국소 변경](../../../examples/procedural-modeling/rally/car.ts), [부품과 관절](../../../examples/procedural-modeling/rally/parts.ts) | `changeWing`은 왼쪽 앞의 세 부품만 교체한다. 조향·구름·도어는 기존 자세 계층을 쓴다. | 새 절곡부가 의존하는 경계를 명시해야 한다. 현재 넓은 림 변경은 조립을 다시 만드는 별도 경로다. |
| [편집 저장](../../../examples/procedural-modeling/rally/editing.ts)과 [문서 발행](../../../packages/engine/src/modeling/publication.ts) | 프로젝트의 제어망·역할·미러·휠 자산을 판과 함께 저장한다. | 장식과 캐빈 등은 예제 함수가 조립한다. 편집 원본만으로 현행 차체 전체를 임의 편집할 수 있다고 가정하지 않는다. |
| [조립 측정](../../../examples/procedural-modeling/rally/seams.ts), [간섭](../../../examples/procedural-modeling/rally/clearance.ts) | 보닛 틈·주등 깊이·아치 립, 기본형과 편집형 각 342자세 | 유리 하단 패킹·시트·타이어 접지는 별도 단면이 필요하다. 유한한 자세 표본은 연속 궤적의 완전한 증명이 아니다. |
| [선택과 재표본화](../../../packages/engine/src/modeling/repick.ts), [속성 이전](../../../packages/engine/src/modeling/transfer.ts) | 원본 표면 주소, 다시 선택, UV·코너 정보, 상세도 선택 | 직접 만든 메시에서도 원본 경로와 방향이 이어지는지 확인한다. 모호한 수정 요청을 가까운 삼각형에 임의로 붙이지 않는다. |

## 재현

저장소 루트에서 실행한다. CLI가 원본과 다른 결과를 내면 프로젝트 색인을 먼저 확인한다. 이번 조사에서는 기존 색인의 `api.missing`이 `npm run build:core` 뒤 해소됐다. 공개 함수 검색 결과와 자동차의 실제 호출을 따로 확인했다.

```sh
npm run build:core
node --import tsx packages/cli/src/main.ts describe api 'everlight-engine/modeling#surfaceNetworkSolid' --json
node --import tsx --test tests/modeling-network.test.ts
node --import tsx docs/features/procedural-modeling/verification/v4/continuity.probe.mts
node --import tsx docs/features/procedural-modeling/verification/v3/rally-03/angles.mjs
node --import tsx docs/features/procedural-modeling/verification/v3/rally-03/stripe.mjs
```

네트워크 시험 6개가 통과했다. 강화 반례는 현행 원본의 변화를 감지하는 비교 도구다. 개선 후에는 보존된 입력에서 반례를 재현하고 새 원본의 목표를 별도 시험으로 검증한다. 검사를 약화시키거나 개선된 형상에 기존 실패를 강요하지 않는다.
