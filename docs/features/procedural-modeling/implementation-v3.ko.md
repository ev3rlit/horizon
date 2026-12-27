# Rally 07 · 모델링 v3 구현과 검증

[개발 계획](development-v3.ko.md) · [기준 도면](reference-v3.ko.md) · [편집 가이드](../../guides/presentation/modeling.ko.md#rally-07을-조작하고-다시-열기) · [예제 코드](../../../examples/procedural-modeling/rally) · [CPU 판정 원본](verification/v3/implementation/prepare.json)

**후속 검증 `8403d266`.** [도면과 실기 검증 기록](rally-verification-v3.ko.md)에서 네 방향 윤곽과 두 API의 기능 화면을 다시 판정했다. 아래에는 개선 이전의 수치와 실기 중단 경위를 보존한다.

**2026-12-27 · 03 Ultra · 구현 판 `b7b43aa5`.** 기본형과 변경형을 저장하고 다시 조립할 수 있다. 양쪽 모두 원형 메시 453개, 배치 1,342개, 배치 후 삼각형 758,648개다. **03 통합 승인은 보류**한다. 네 방향 차체 윤곽이 허용치를 넘었으며, 두 API의 기능 화면과 독립 아트 검수가 남았다. AAA급 적합성과 프레임 성능은 미판정이다.

## 직접 살펴보기

아래 그림은 [CPU 투영기](../../../examples/procedural-modeling/rally/proof.ts)가 실제 삼각형을 깊이 비교해 그린 1,280 × 720 진단 자료다. 재질은 간략하게 표현한다. 그림으로 실기 광학·그림자·프레임 비용을 판정할 수 없다.

| 기본형 · 소등 | 변경형 · 점등, 조향, 왼쪽 문 65° |
| --- | --- |
| ![앞쪽](verification/v3/implementation/Bfront.png) | ![변경형](verification/v3/implementation/edited.png) |

[뒤쪽](verification/v3/implementation/Brear.png) · [전조등](verification/v3/implementation/Dlamp.png) · [계기](verification/v3/implementation/Ddial.png) · [좌석](verification/v3/implementation/Dseat.png)

앞쪽 모서리에서 전조등을 감싸는 면과 펜더에 반사가 끊겨 보인다. 옆면에서도 문과 앞뒤 쿼터의 경계가 거칠다. 차량의 재질을 바꿔도 남는 형상 문제다. 다음 형상 수정은 아래 최대 오차 지점과 인접 단면부터 비교한다. 기준 도면은 조립 함수에 입력하지 않는다.

| A · 3,840 × 2,160 | 양방향 p95, px | 최대, px | 차체 표본 중 기준과 가장 먼 화면 위치 (x, y) |
| --- | ---: | ---: | --- |
| [측면](verification/v3/implementation/side.svg) | 12.89 | 28.33 | 3210, 935.5 |
| [평면](verification/v3/implementation/plan.svg) | 14.25 | 23.23 | 480, 500 |
| [정면](verification/v3/implementation/front.svg) | 9.21 | 14.87 | 1421, 606 |
| [후면](verification/v3/implementation/rear.svg) | 9.21 | 14.87 | 1421, 606 |

청록색은 기준 도면, 주황색은 닫힌 기본형의 외판·지붕·필러·범퍼·문·턱을 합친 결과다. 라이너·타이어·실내는 제외한다. 네 방향 모두 p95 2px, 최대 5px가 상한이다. 전후면의 투영 축은 서로 반대이며 깊이를 제거한 대칭 외곽이라 값이 같다. 비교기 단위 시험은 표본의 수와 판정식, 실패를 보고하는 동작을 확인한다. 이 시험의 통과만으로 차체를 승인할 수 없다.

## 20개 항목에서 확인한 범위

[공용 모델링](../../../packages/engine/src/modeling)에서 원본 v1과 기존 라이브러리 선택을 유지했다. [차량 조립](../../../examples/procedural-modeling/rally/car.ts)은 공용 패치·시트·관·회전체와 스켈레톤을 합성한다. 차량의 모든 형상이 선언 원본에 저장되지는 않는다. 펜더와 조작 인수는 편집 원본에 있고, 나머지 단면과 조립 규칙은 같은 판의 예제 코드에 있다.

| 항목 | 결과와 한계 |
| --- | --- |
| V0.1 | 구판 유지, `workshop@4` 선택, JSON·YAML·버전 충돌, [빌드한 SDK와 CLI](verification/v3/sdk.test.mjs)를 확인했다. |
| V0.2 | [역방향 패치와 두 번의 오프셋](../../../tests/modeling-network.test.ts)을 독립 식과 대조했다. 미리보기 64삼각형, 정밀본 256삼각형이다. |
| V0.3 | G0·G1·G2 오류, 주름과 차트 분리, [관 끝면의 UV](../../../tests/modeling-network-corners.test.ts)를 시험했다. 기존 차량의 영면적 UV 160개를 바로잡았다. |
| V0.4 | 분할이 달라진 표면의 매개좌표를 재선택하고 모호한 경계와 구판 요청은 거절했다. |
| V1.1 | [기본형 양쪽 128단면씩](verification/v3/implementation/base-seams.json)에서 보닛 틈 3.494~3.500mm, 최대 단차 0.199mm다. 램프 한쪽 73개, 아치 한쪽 18개 광선의 막힘은 0이다. 전체 외판의 반사선 연속성은 미판정이다. |
| V1.2 | [변경형](verification/v3/implementation/edited-seams.json)에서 왼쪽 앞 아치가 −920 → −932mm로 이동했다. 오른쪽은 +920mm다. 부분 계산으로 왼쪽 외판·립·되접힘 세 메시만 바꿨다. |
| V1.3 | 휠·브레이크·램프 안쪽과 코트, 불투명·투명 재질 경로를 검사했다. 실제 조명 아래의 소재 구별과 반사 품질은 미판정이다. |
| V1.4 | [기존 차 대조군](../../../examples/procedural-modeling/rally/control.ts)의 133개 배치와 14,020개 삼각형을 유지했다. [촬영표](../../../examples/procedural-modeling/rally/shots.ts)의 같은 시점 실기 비교가 남았다. |
| V2.1 | **미달**. 위 A 네 방향을 참조한다. 전 외판의 개방·교차·UV 결함 전수 판정도 남았다. |
| V2.2 | [기본형](verification/v3/implementation/base-clearance.json)·[변경형](verification/v3/implementation/edited-clearance.json) 각각 앞 240, 뒤 48, 문 54자세에서 금지 간섭 0건이다. 한계 근접 표본이 없어 추가 중점은 0개다. [주입한 충돌](../../../examples/procedural-modeling/rally/clearance.test.ts)에서 세분화를 확인했다. 모든 연속 시각에 대한 증명은 하지 않았다. |
| V2.3 | D·E의 12개 광선이 지정 부품에 닿았다. 운전자 시점에서 뒤집힌 계기 숫자와 바늘을 교정했다. 실제 가림·광량·표면 데이터의 화소 대조는 남았다. |
| V2.4 | [공통 투명 합성](../../../packages/rendering/src/features/glass.ts)과 첫 표면·유리 뒤 선택을 구현했다. 4층, 동률, 다섯 번째 층을 포함한 [실기 판독](../../../packages/rendering/tests/gpu/glass.scene.ts)은 미판정이다. |
| V3.1 | [Inspector와 CLI](../../../examples/procedural-modeling/rally/editing.test.ts)의 원본 주소·판과 3D 선택을 대조했다. 배포 빌드의 편집 제안까지 확인했다. |
| V3.2 | [편집 기록](verification/v3/implementation/edits.json)의 오른쪽 미러, 왼쪽 펜더, 도장, 자세, 림 교체와 취소·재적용을 검사했다. |
| V3.3 | [게시와 대여 수명](../../../tests/modeling-network-publication.test.ts), 부분 계산과 전체 결과, 기록 장치의 조향·도장 후 정점·인덱스 쓰기 0바이트를 확인했다. 실기 쓰기량은 미판정이다. |
| V3.4 | 다른 폴더에서 재편집하고 구판 파일, 자산 바꿔치기, 경로 이탈, 교체 직전 중단을 거절했다. 뷰어 설정 JSON은 조작값만 보존한다. |
| V4.1 | [600쌍 원자료](verification/v3/implementation/motion.json) 중 201개에서 타이어 요철 인덱스를 축약했다. 최대 외곽 차이 1px, 선택 27,000/27,000 일치다. 전사 검사는 양쪽 문 번호 524,288텍셀과 밉 0~3에 한정된다. 전체 차체 중거리 전사와 실기 영상 검수는 남았다. |
| V4.2 | [정적 PBR 내보내기](../../../examples/procedural-modeling/rally/export.ts)를 거쳐 기본형 소등과 변경형 점등을 저장했다. 편집 폴더, 실시간 장면, GLB와 손실표를 구분했다. |
| V4.3 | 두 파일을 저장한 뒤 같은 바이트를 Everlight와 Three.js GLTFLoader에 넣고 형태·포즈·PNG·접선·코트·투과·발광을 대조했다. 변조한 접선 부호를 검출했다. 별도 실기 뷰어 검수는 남았다. |
| V4.4 | [장부](../../../examples/procedural-modeling/rally/ledger.test.ts)에서 실패, 누락, 순서·빌드·자원 오류와 18회 상한을 확인했다. 양쪽 API의 기능 자료가 아직 없다. |

## 재현과 재개

Node.js 24.18.0에서 [검사 절차](development-v3.ko.md#구현-중과-통합-후)를 따른다. [변경 전 결과](verification/v3/baseline.json)는 `0c5528c0`에서 다시 생성한 파일과 바이트가 같았다. 구판 관 끝면 결함을 고정한 자료라 새 빌드에서 교체하지 않는다.

```sh
A=examples/procedural-modeling/rally
root="$(mktemp -d)/rally07"
node --import tsx "$A/serve.ts" --check
node --import tsx "$A/verify.ts" --prepare "$root"
node --import tsx "$A/verify.ts" --verify "$root"
```

출력 폴더는 처음에 존재하지 않아야 한다. `--prepare`는 원본·자산·GLB 두 벌과 검사 자료를 쓴다. `cpu`는 편집·조립·선택 등 사전 검사다. 도면까지 통과해야 `complete`가 참이 되며 미달하면 자료를 남기고 종료 코드 1을 돌려준다. `--verify`는 같은 구현 판에서 저장한 파일과 원자료를 다시 읽고 판정한다. 판이 달라졌다면 해당 구현 커밋을 별도 체크아웃하거나 새 경로에서 새 판의 자료를 준비한다. 이전 결과를 덮어쓰지 않는다.

## 실행 기록

- [진입점](../../../examples/procedural-modeling/rally/verify.ts)의 `--prepare`와 `--verify`가 각각 종료 코드 1을 냈다. [재판정](verification/v3/implementation/replay.json)의 `cpu=true`, `quality=false`, `missing=[webgl2,webgpu]`가 현재 상태다. 저장한 양쪽 GLB는 다시 생성한 바이트와 일치했다. 계기 교정 전 파일로 검증했을 때는 `Changed GLB`, 이전 촬영표를 재사용했을 때는 `Wrong schedule`을 확인했다.
- `npm run build`, `npm --prefix packages/cli run build`와 CLI·렌더링·장면·편집기·모델링·Foxglove의 TypeScript 검사를 통과했다. `node --test docs/features/procedural-modeling/verification/{p2-sdk,p34-sdk,v3/sdk}.test.mjs`는 7건을 통과했다. CLI로 `joint.source.json`을 조회했다. 뷰어의 `--check`는 브라우저 번들, 고정 카메라 8개, 설정 검증, 조작과 선택까지 오프라인으로 검사한다.
- [통합 회귀 명령](verification/v3/implementation/regression.zsh)은 모델링·Operation·Execution·장면·렌더링·편집기·CLI·Foxglove·구판 자료를 포함한다. B03의 손상 사본 검사 중 자식 프로세스 하나가 30초를 초과했고 단독 실행에서도 재현됐다. `TSX_DISABLE_CACHE=1`에서 B03 두 건이 단독으로 통과했다. 시간 제한과 검사 원본은 유지했다. 같은 설정으로 [전체 시험 979건](verification/v3/implementation/regression.txt)이 통과했다. 실패·건너뜀·취소는 0건이다.
- `npm run check:public-api`는 [51건](verification/v3/implementation/public-api.txt)으로 실패한다. 실행·월드·기존 렌더링 등 미분류 50건과 `@everlight/compose#aggregation` 목록 불일치 1건이다. 빌드 시에도 같은 색인 경고가 남는다. 이번에 추가된 곡면·유리·정적 GLB 관련 공개 항목 19개는 [공개 API 목록](../declaration-api/public-api.json)에 분류해 그 항목의 누락은 0건이다.
- [처음 실기 차단](verification/v3/implementation/device-blocked.json)은 `motion/measure.ts baseline` 동시 사용을 장치 열기 전에 검출했다. 자신이 잡은 잠금은 반납했다. 해당 작업 종료 후 `graphics-v1-04`가 배타 잠금을 이어 사용했다. 다른 소유자의 잠금은 보존했고 자동 재시도하지 않았다. 실기 화면·어댑터·전송량은 미수집이다.
- [공통 조건](development-v3.ko.md#실기-공통-조건)에 따라 잠금 정상 반납과 단독 사용을 확인한다. 준비와 같은 빌드·같은 루트에서 `node --import tsx "$A/verify.ts" --functional "$root" webgl2`로 한 API만 검사한다. 장치를 닫고 반납을 확인한 뒤 별도 호출에서 마지막 인수를 `webgpu`로 바꾼다. 중단된 폴더를 덮어쓰거나 실행을 반복하지 않는다. `--verify`가 두 보고서와 PNG, 광학 표본, 자원 반납과 편집 전송을 검사한다. C·F의 원본 PNG 순서를 보존하고 반사선 단절·조명·시간 변화는 별도 검수한다.
- **04 미진입, 사용 0/18회.** A의 도면 차이와 남은 실기·품질 항목을 해결한 뒤 같은 판에서 03 증거를 다시 확정한다. 이전 P0~P4의 실기 결과와 한도는 유지한다. 05의 별도 판독과 아트 검수는 남아 있다.
