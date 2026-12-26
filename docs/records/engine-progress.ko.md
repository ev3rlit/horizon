# Everlight 엔진 개발 기록

## 2026-12-20 KST · 개발 일시 정지 · 저장과 복원에서 0의 부호 일치

- 사용자 요청에 따라 진행 중인 수치 수정과 검증을 마치고 개발을 멈췄다. [시나리오와 1~7번의 구현 범위, 엔티티·컴포넌트 검토 지점, 재개 순서](engine-checkpoint.ko.md)를 정리했다. 엔티티와 컴포넌트 개편 및 인벤토리 구현은 시작하지 않았다.
- `artifacts/engine/signed-zero-before.log`와 `zero-red.log`에서 사용자 연산이 메모리 복원과 JSON 복원에서 다른 부호를 읽던 현상을 확인했다. 입력·상태·출력·연산 인자와 옵션·대기 중인 값에서 0의 표현을 통일했다. 기존 산술식 대조에서 발견한 차이를 바로잡아 단독 `plan.formula`의 산술 결과와 일반 원문 작성기의 `-0` 표기는 유지했다. [회귀 검사](../../tests/composition-zero.test.ts)와 기존 무작위 수식 검사를 함께 실행했다.
- `zero-current.log`에서 `npm run check`, 코어 빌드와 스키마 생성, 스키마 51개와 유효 60건·무효 117건, 현재 월드 11개, 합성 939건 및 벤치마크 실행을 확인했다. `zero-full.log`에서 `npm test` 1,361건 통과, 실패·건너뜀 0건이다. 두 집계는 겹친다. 변경한 TypeScript 파일의 Prettier 검사도 통과했다. 성능 개선은 판정하지 않았다.
- `ability-installed.log`에서 `55766b3`과 `675d88a`, `zero-installed.log`에서 `cf455c0`과 마지막 수치 변경을 포함한 격리 사본의 `npm run test:consumer`가 통과했다. 마지막 수치 변경 뒤 화면 검사는 다시 실행하지 않았다.
- 기존 미추적 파일 `src/level/{walk,browser}.ts`와 `src/studio/RuleEditor.tsx`의 연동 부분은 원래 작업과 섞이지 않도록 커밋에서 제외했다. 변경분은 로컬 `artifacts/engine/relay-integration.patch`와 `artifacts/engine/locals-rule-editor.patch`에도 보관했다. 인벤토리의 수량 불일치는 `artifacts/engine/inventory-before.log`에 재현했다. 다음 논의는 엔티티 식별, 컴포넌트 정의와 값, v1 저장 호환 범위다.

## 2026-12-20 KST · 수량·위치·시각에 재사용할 정수 조건

- `675d88a`의 독립 설치 검사는 `ability-installed.log`에서 진행 중이다. `src/engine/composition/{algebra,index}.ts`에 표준 등록 규격으로 `math.isSafeInteger@1`을 등록하고 `equals`와 합성한 공개 조건 `isSafeInteger`를 추가했다. 정수 여부만 판단하고 양수·개수 제약은 사용하는 쪽에서 합성한다.
- `tests/composition-numeric.test.ts`에서 지수 0~64 경계, 부호와 소수 등 536개를 나머지와 BigInt 범위 비교로 독립 검사했다. `integer-boundaries.log`의 관련 8건, `integer-iso.log`의 격리 타입·코어 빌드·월드 9개·합성 913건, `integer-guide.log`의 `docs/guides/language/algebra.ko.md` 예제가 통과했다. 설치 검사는 다음 수치 변경과 함께 진행한다.
- `inventory-integer.log`에서 0에 -0을 쓰면 변화가 없다는 기존 수치 비교를 확인했다. 별도로 `signed-zero-before.log`에서 3을 -0으로 교체해 저장한 뒤 사용자 연산이 메모리 복원에서는 -1, JSON 복원에서는 1을 반환했다. 다음은 원문 작성기의 무손실 쓰기를 유지하면서 게임의 계산·입력·저장 수치에서 이 차이를 없애는 회귀 검사다. 이후 `inventory-before.log`의 보존 실패를 검증한다.

## 2026-12-20 KST · 공격 한 번에 비용과 피해 수식을 한 번씩 평가

- `55766b3` 다음으로 `src/engine/gameplay/ability.ts`의 지출과 피해를 공개 합성 연산으로 구성했다. `artifacts/engine/ability-cost-before.log`와 `ability-quote-red.log`에서 같은 수식이 세 번과 두 번 호출되던 입력을 재현했다. 비용은 자원 검사 전에, 피해는 대상 생존을 확인한 뒤 `withValue`로 계산한다. 상수와 이미 붙잡은 값은 그대로 쓴다. 같은 이름의 호출자 변수는 초기값과 바깥 효과에서 원래 선언을 읽는다.
- `tests/composition-ability.test.ts`에서 첫 명중의 연산 등록 위치가 8개에서 2개, 실행 횟수는 각각 1회로 바뀌었다. 부족·음수·사망 판정의 값과 미실행, 원자적 취소도 확인했다. `docs/guides/gameplay/gameplay.ko.md`에 가격과 피해가 에너지의 절반을 함께 쓰는 예제를 추가했다. `ability-guide.log`에서 세 예제가 실행됐다.
- `ability-quote.log`와 `ability-iso.log`의 관련 21건, `ability-live.log`의 `npm run check`·`build:core`·`worlds:check` 11개·`test:composition` 932건, `ability-net.log`의 실제 HTTP 응답 유실·재시작·관전자 검사가 통과했다. `ability-installed.log`는 두 커밋의 독립 설치와 플러그인 제거 검사가 진행 중이다.
- 다음은 [인벤토리 저장·접속 복구](../roadmap/state.ko.md#검증-예시)다. `inventory-before.log`에서 일반 증가 연산의 범위 제한 때문에 4개 차감 후 1개만 입고, 부족한 재고 2개로 4개 입고, 안전한 정수 한도와 소수 단위 사례를 확인했다. 정수 조건과 수량 일치 검사를 합성해 실패 시 두 열 모두 원상태가 되고 소유자에게만 수량이 보이는지 검증한다.

## 2026-12-20 KST · 지역 이름이 가리키는 원문과 오류 위치 연결

- `e6348db`의 독립 설치 `artifacts/engine/locals-installed.log`가 통과했다. `locals-lsp-red.log`에서 JSON과 YAML의 가장 가까운 선언으로 이동하지 못하던 경우를 확인했다.
- `src/engine/language/{links,recovery-links}.ts`에서 규칙의 본문·초기값을 구분해 `local.id` 제안과 정의 이동을 연결했다. 입력 필드와 복구 처리기도 같은 본문 판정을 쓴다. `tests/composition-language.test.ts`에서 중첩된 같은 이름, 형제 분기, 빈 질의, 월드와 저장 파일 등의 원문을 대조했다. `tests/language-protocol.mjs`에서 잘못된 `quo` 한 토큰을 자동 완성으로 교정하고, 진단 해제와 두 선언의 주소·처리기 후보를 검사했다. `docs/guides/tools/language-server.ko.md`에 사용 방법을 추가했다.
- `locals-lsp-protocol.log` 언어 169건과 타입, `local-language-iso.log` 격리 코어 빌드·월드 9개·타입·언어 169건과 합성 911건을 통과했다. 다른 작업과 CPU 경합을 줄이기 위해 이 격리본은 `node --import tsx --test --test-concurrency=3 tests/composition*.test.ts`로 실행했다. 공개 API, 설치된 언어 서버와 문서 예제는 다음 전투 변경과 함께 한 번 더 설치해서 확인한다.
- 다음은 `ability-cost-before.log`에서 비용을 세 번, 피해를 두 번 평가하던 동작이다. `ability-quote-red.log`에서 재현하고 `ability-quote.log`에서 각각 한 번과 거부 시 미실행을 확인했다. `src/engine/gameplay/ability.ts`, `tests/composition-ability.test.ts`, `docs/guides/gameplay/gameplay.ko.md`를 따로 검증하고 커밋한다.

## 2026-12-20 KST · 한 번 계산한 값을 대기와 복구를 넘어 공유

- `ea340ab` 이후 `src/engine/composition/{dsl,schema,index,calculation,plan,access,failure-paths}.ts`에 `withValue`와 `local`을 구현했다. `quote-before.log`의 50·25와 같은 식의 동작은 그대로 두고 명시적으로 공유한 경우 50·50을 확인했다. 이름은 컴파일하면서 선언의 깊이로 바꾼다. `graph.rules[].bindings`에서 이름·선언·사용 경로를 읽는다. 이름이 없으면 `binding.scope`와 위치를 반환한다. `locals-dormant-before.log`와 `locals-dormant-red.log`로 확인한 빈 ECS 시스템의 오류도 개체 생성 전에 보고한다. `reported`에도 같은 기준을 적용했다.
- `simulation.ts`는 진입할 때 한 번 계산하고 `continuation.ts`·`suspension.ts`는 대기 중인 선언의 위치·값·소유 범위를 검증한다. 이전 스냅샷에는 추가 필드를 요구하지 않는다. 복원은 값의 계산 이력을 증명하지 않는다. `src/engine/language/recovery-links.ts`는 공유 범위 안의 오류도 탐색한다. `docs/guides/language/algebra.ko.md`의 예제, 생성 스키마 14개와 `tests/{consumer,schema-contracts}.mjs`에 외부 계약을 추가했다. 공유 파일의 기존 월드 변경은 제외했다.
- `tests/composition-local{,-model}.test.ts`에서 9건의 경로·소유 범위 손상과 빈 경로·비유한 수, 동시 주문, 의미 보존, 원자적 취소, 미실행 분기, 플러그인 권한을 확인했다. `artifacts/engine/locals-invoices.log`에서 정수 모델 128개·주문 512건·복원 841번·출력 4,160건이 일치했다. `locals-live.log`에서 첫 7개 검사와 합성 925건, 언어 165건, 11개 월드, 스키마 51개를 확인했다. 추가 변경 뒤 `locals-lexical.log`에서 관련 36건·타입, `local-schema.log`에서 격리 빌드·스키마·월드 9개·타입·언어 165건·합성 907건이 통과했다. `locals-installed.log`의 독립 설치는 진행 중이다.
- `npm run bench:composition` 전후 결과는 `locals-pre.log`와 `locals-lexical.log`에 남겼다. 교차 실행 `locals-abba.log`에서 4,096개 개체에 8,192건을 보낸 중앙값은 45.864와 45.602ms였다. 개별 표본의 변동이 커서 성능 변화로 판단하지 않는다.
- 미추적 `src/studio/RuleEditor.tsx`는 새 효과 표시와 상수 입력만 맞췄다. 원본은 `artifacts/engine/locals-before`, 차이는 `locals-rule-editor.patch`에 보관하고 파일 전체를 스테이징하지 않았다. `node artifacts/engine/locals-ui.mjs`의 `locals-gpu`·`locals-gl`에서 실제 월드 사본의 강도 변경, JSON 내보내기와 실행 취소를 확인했다. `locals-gl.log`에서 기존 Studio와 프레임 검사도 통과했다. WebGPU Romsdalen 복원 RGB 차이 평균 0.000752·99백분위 0·최대 10, 나머지 세 조합은 전부 0이었다. `locals-package.log`의 패키지 생성과 `locals-player.log`의 Electron Player 11개 월드·정확한 시각 이동·파일 복구가 통과했다.
- 다음은 `locals-installed.log`의 최종 확인, 편집기의 `local` 이름 제안과 정의 이동을 별도로 검증하고 커밋하는 것이다.

## 2026-12-20 KST · Studio에서 실패한 참조와 개체를 구분

- `611c931`의 격리 설치 `artifacts/engine/references-installed.log`가 통과했다. `src/studio/{SourceInspector.tsx,source-inspector.css}`에서 같은 위치에 영향을 받는 개체 수와 사유별 대표 개체를 표시한다. `tests/studio-source.mjs`에서 없는 열 두 건과 읽기 전용 한 건을 함께 검사했다. `docs/{algebra.ko,roadmap/verified-engine.ko}.md`를 갱신했다.
- `npm run test:studio:source`의 `refs-address-gpu`와 `references-gl`, `npm run package` 후 `references-asar`에서 CLI와 일치하는 `coins`·`wallet` 원문 선택, 복구 후 잔여 작업자 0명·오류 0건을 확인했다. `references-gl/checkout-narrow.png`에서 390px 화면의 줄바꿈을 검토했다. `references-asar.log`의 패키지 Player 11개 월드, `references-pipeline.log`의 `test:composition:studio`와 `test:frame-pipeline` 양쪽 장치 복원 차이 0, `refs-full.log`의 `npm test` 1,340건이 통과했다.
- 다음은 언어 로드맵의 값 범위다. `quote-before.log`에서 재고 절반을 두 번 계산해 50개 차감 후 25개만 발송했다. 기존 수식은 사용 시점에 계속 계산한다. 명시적으로 한 번 계산해 공유하는 `withValue`·`local`로 50개씩 남고, 대기와 복원·중첩·오류 처리 뒤에도 값 범위가 보존되는지 검증한다.

## 2026-12-20 KST · 여러 참조 오류를 원문 위치별로 진단

- `0120276`의 격리 설치 `reported-links-installed.log`가 통과했다. `artifacts/engine/references-before.log`에 없는 컴포넌트 두 개 중 첫 번째만 보이던 사례를 기록했다. `references-guard-red.log`에서는 일부만 검사한 경우와 잘못된 보고서의 처리가 실패했다.
- `src/engine/composition/{plan,access,references,reference-report,index}.ts`와 `src/engine/plugins/access.ts`가 동일한 구문 순회기와 슬롯 조회를 사용한다. 연결이 실패한 경우에만 별도로 참조를 살핀다. 기존 첫 오류와 단일 읽기·쓰기의 맥락을 유지하고 `referenceReport`로 실패한 위치와 개체 수, 사유별 대표 개체를 반환한다. 없는 관계 대상은 `to`에서만 보고한다. 스키마·중복 이름 등 다른 종류가 먼저 실패하면 그 오류를 유지한다.
- `src/engine/diagnostics.ts`와 `scripts/language-server.ts`의 첫 200개 한도와 작업 한도는 별개다. `tests/composition-reference-report.test.ts`에서 3,100개 위치·4,096개 개체, 다중 참조, 원문 투영 실패, 연산 미실행을 확인했다. `tests/language-protocol.mjs`에서 243개 중 생략 43개와 수리 후 0개를 확인했다. `docs/{algebra,language-server}.ko.md`에 공개 예제와 한계를 기록했다.
- `references-links.log` 타입과 표준 입출력 언어 서버, `references-live.log` 언어 165건·합성 918건·코어 빌드·월드 11개, `refs-iso.log` 격리 타입·언어 165건·합성 898건·월드 9개가 통과했다. `tests/consumer.mjs`는 외부 타입과 CLI 검사만 추가했다. 다른 월드 검사는 보존했다. `references-installed.log`의 독립 설치는 진행 중이다.
- 다음은 `src/studio/SourceInspector.tsx`, `source-inspector.css`와 `tests/studio-source.mjs`의 개체별 사유 표시다. 타입 검사가 통과했다. `references-ui.log`에서 CLI와 원문 선택을 대조하고 화면을 검토한 뒤 별도로 커밋한다.

## 2026-12-20 KST · 오류 코드와 관측값의 작성 위치로 이동

- `82f5a69`의 `flow-installed.log` 격리 설치가 통과했다. 편집 중인 JSON·YAML의 `reported.id`와 `handlers[i].code`에서 자동완성과 정의 찾기가 비어 있던 다섯 사례를 `artifacts/engine/reported-links-red.log`에 남겼다.
- `src/engine/language/{links,recovery-links}.ts`는 가장 가까운 처리기의 보호 본문에서 직접 적은 오류와 수치의 원문을 찾는다. `handlerIndex`로 이전 처리기와 안쪽 처리기가 받은 오류를 걸러 내고, 안쪽에서 다시 발생시킨 오류는 바깥에 전달한다. 같은 이름의 모든 원문을 반환한다. 불완전한 버퍼에서 플러그인의 옵션 내부를 해석하지 않는다. 계산이나 연쇄 반응의 가상 실행도 하지 않는다.
- `tests/composition-language.test.ts`와 `tests/language-protocol.mjs`에서 격리된 버퍼, 중간 편집과 실제 표준 입출력의 `st` → `stock` 완성 및 `shop.low` 정의 위치를 대조했다. `docs/guides/tools/language-server.ko.md`에 범위를 기록했다. `npm run check`, `test:language`, `test:composition`, `build:core`, `worlds:check`는 `reported-links-live.log`에서 165건·908건·11개, `reported-links-iso.log`에서 165건·888건·9개를 통과했다. 격리 설치는 진행 중이다.
- 다음은 잘못된 여러 참조를 하나씩만 알려 주는 컴파일러 개선이다. 기존의 첫 오류와 단일 오류 형식을 지키면서 독립적인 위치, 여러 ECS 행의 영향 범위와 항목 수 한도를 검사한다.

## 2026-12-20 KST · 처리기 경로를 확인하고 대기 복원

- `07e8b0a`의 격리 설치 `reported-installed.log`가 통과했다. `tests/composition-recovery-flow.test.ts`에서 오류 코드·종류와 분기 경로를 바꾸거나 복구 연결을 제거했을 때 잘못된 경로를 재개하는 문제를 재현했다. `artifacts/engine/flow-scope-red.log`에서 11건이 실패했다.
- `src/engine/composition/{reason,simulation,failure-paths}.ts`가 첫 일치 처리기를 고르는 규칙을 공유한다. `continuation.ts`와 `suspension.ts`는 대기 중인 규칙의 계획에서 이어받을 단계, 보호 본문, 처리기와 병렬 분기를 찾아 저장된 오류에 맞는 대기만 허용한다. 실행이나 저장 형식 변경 없이 검사한다. 전파된 오류의 원래 선언 위치는 다른 규칙이거나 ECS 행 이동 전일 수 있다. 이 검사는 저장 파일의 이력이나 수치의 진위를 보증하지 않는다. `docs/guides/language/algebra.ko.md`에 범위를 기록했다.
- `node --import tsx --test tests/composition-{recovery-flow,generative,reported,snapshot,integrity,reason}.test.ts` 55건이 통과했다. 1,200개 생성 선언, 처리기 연결 변조 거부, 실패한 롤백 뒤의 원본 실행, 같은 코드의 여러 정상 합류, 행 이동과 재복원을 포함한다. `npm run check`, `test:composition`, `build:core`, `worlds:check`는 `flow-check.log`에서 합성 903건·11개 월드, `flow-iso.log`에서 합성 883건·9개 월드를 통과했다. 격리 설치는 진행 중이다.
- 다음은 `reported`의 `id`에서 일치하는 `detail` 선언을 자동 완성하고 정의로 이동하는 검사다. JSON·YAML의 편집 버퍼와 설치한 언어 서버에서 중첩 처리기가 가로챈 코드나 무관한 분기를 제안하지 않아야 한다.

## 2026-12-20 KST · 복구 식에서 거부된 순간의 값 읽기

- `cad66c6`의 독립 설치가 통과했다. `tests/composition-reported.test.ts`는 새 식을 내보내기 전 `artifacts/engine/reported-red.log`에서 실패했다. `src/engine/composition/{schema,dsl,plan,calculation,simulation}.ts`의 `reported(id, fallback?)`는 가장 가까운 처리기의 수치만 읽는다. `src/engine/result.ts`는 검증한 불변 오류에서만 수치 투영을 재사용한다. 처리기 밖은 `recovery.scope`, 필수 값 누락은 `recovery.missingDetail`이며 기존 오류를 원인으로 보존한다.
- 거부된 두 주문의 처리기는 50 ms 차이로 250 ms 대기한다. 재고를 바꾸고 체크포인트로 복원하고 ECS 행을 옮긴 뒤에도 부족분 3·4와 원래 주문량 10·12, 현재 재고 30을 구분했다. 중첩 처리기, 원자적 되돌리기, 동시 병렬 대기, 부분 오류, 원문 위치, 빈 쿼리의 플러그인 권한도 검사했다. `reported-lang-red.log`에서 본문에 나온 잘못된 자동완성을 `src/engine/language/suggest.ts`와 스키마의 `x-everlight-binds`·`x-everlight-requires`로 고쳤다.
- `npm run schema`, `test:schemas`, `worlds:check`, `check`, `test:language`, `test:composition` 순으로 실행했다. `reported-live.log`는 51종·58개 수락·113개 거부·월드 11개·언어 160건·합성 891건, `reported-schema.log`는 격리한 9개 월드·언어 160건·합성 871건을 통과했다. `docs/{algebra,language-server}.ko.md`, `tests/{consumer,schema-contracts}.mjs`와 생성 스키마 14종을 갱신했다. 작업 중인 다른 월드와 CLI는 제외했다. `reported-full.log`의 `npm test` 1,313건도 통과했다. 격리 설치는 진행 중이다.
- 다음은 `flow.nodes`의 `catch.cause.code`를 다른 처리기의 코드로 바꿔도 복원이 허용되는 문제다. 저장한 처리기 경로와 실제 선택 경로가 다르면 기존 실행을 건드리지 않고 `runtime.continuation`을 반환해야 한다.

## 2026-12-20 KST · 관측한 값으로 전투 거부 사유 설명

- `3a87d53`의 설치 검사 `reason-installed.log`가 통과했다. `ability-detail-red.log`에서 보유량·필요량과 남은 시간이 사라지는 사례를 재현한 후 `src/engine/gameplay/{ability,combat}.ts`에 수치식을 선언했다. `result.ts`와 `composition/schema.ts`에서 관측 수 한도를 공유하며 `errorDetails`는 숫자와 식별자로 구성된 작은 기록만 읽는다. `diagnostics.ts`·`scripts/language-server.ts`·`src/studio/{SourceInspector.tsx,source-inspector.css}`는 각 진단에서 이 값만 표시한다.
- `tests/composition-{ability,combat,combat-model,reason}.test.ts`와 `tests/network-gameplay.test.ts`에서 로컬 판정과 기록 재생의 거부 2,675건을 수치까지 대조했다. 방패·대기·잔액 정보를 원격 응답에 싣지 않는지 확인했다. `ability-detail-{first,oracle,net,cli}.log`에 전투 12건·정수 모델과 오류 11건·네트워크 45건·별도 CLI 사격 3건이 통과했다. `tests/gameplay-consumer.mjs`와 `docs/guides/gameplay/gameplay.ko.md`도 확장했다.
- `tests/studio-gameplay.mjs`에서 CLI와 WebGPU·WebGL·ASAR의 결과를 대조했다. `artifacts/engine/reason-{ui,gl,asar}/result.json`은 모두 비용 8에 잔액 7, 249 ms 발사에 남은 1,000틱을 표시하고 원문 수정 뒤 수치를 지웠다. `reason-ui/range-cost.png`에서 해당 값과 선택 위치를 확인했다. `reason-ui.log`에서 프레임 복원과 Studio 실행 취소·반복 차이는 0이다. `npm run package`와 패키징된 Player 11개 월드가 통과했다.
- `reason-ability-iso.log`는 격리 타입·언어 160건·합성 863건·월드 9개·Go 스키마 51종을 통과했다. 독립 설치는 진행 중이다. 다음은 `onError` 안에서 기록한 값을 수치식으로 읽는 연산이다. 중첩 복구·원자적 실행·대기 후 복원에서도 서로 다른 실패의 값이 섞이지 않아야 한다.

## 2026-12-20 KST · 실패 시점의 수치와 원인을 오류 데이터에 기록

- `d5cfcaf`의 설치 검사와 Player 11개 월드 검사가 종료 코드 0으로 끝났다. `src/engine/composition/{dsl,schema,index,plan,reason,simulation,failure-paths}.ts`의 `reason(code, ...detail)`을 `ensure`·`reject`·`fail`에 사용할 수 있다. 성공 경로는 수치를 평가하지 않는다. 실패 경로에서는 그 시점의 수치를 `context.details`에 담고, 원자적 취소나 후속 대기·복구 실패 뒤에도 보존한다. 읽는 열을 권한과 구조 변경에 반영하며, 반응을 일으키거나 정렬을 바꾸지 않는다.
- `plugins/access.ts`, `tests/composition-{reason,language}.test.ts`, `tests/schema-contracts.mjs`, `tests/consumer.mjs`, `docs/guides/language/algebra.ko.md`와 관련 스키마 13개를 갱신했다. `reason-red.log`의 연산 부재, `reason-first.log`의 원인 중첩·던지는 조립 API에 대한 검사 가정, `reason-zero-red.log`의 음수 0을 확인했다. 원래 연산의 원인 사슬도 보존하고 검사에서는 `gameResult`로 조립한다. 수치는 JSON에서 같은 0을 쓴다. `reason-third.log`에서 9건 통과.
- `artifacts/engine/reason-live.log`의 타입·합성 882건·전체 1,304건이 통과했다. `reason-final.log`의 격리 빌드·타입·합성 862건·언어 160건과 9개 월드도 통과했다. `npm run schema`와 `npm run test:schemas`에서 Go 스키마 51종, 격리 허용 56건·거부 110건, 작업 트리 허용 58건·거부 110건과 11개 월드가 일치했다. `world.schema.json`은 격리 재생성 결과만 반영했다. 신규 설치 검사는 `reason-installed.log`에서 진행 중이다.
- 다음은 `ability-detail-red.log`에서 실패한 비용·대기 등 5건을 연결하고 Studio에서 원문과 함께 관측값을 확인하는 일이다. 네트워크 재전송에는 값이 포함되지 않아야 한다.

## 2026-12-20 KST · 플러그인 옵션 간 참조와 시나리오 수정 경로

- `d15abc9`의 격리 설치와 CLI 가이드 167개가 `role-installed.log`에서 통과했다. 잘못된 사수 이름을 편집하면 올바른 원문에 밑줄은 생겼지만 자동 완성 후보가 비었다(`combat-lsp-red.log`). `src/engine/composition/symbols.ts`의 `symbols(declares(...))`와 `symbols(refersTo(...))`, `language/{feature-links,index,links}.ts`를 통해 플러그인의 이름과 기능을 모르는 편집기도 같은 목록의 후보와 원문 정의를 찾는다. `gameplay/combat.ts`가 이 방식을 사용한다.
- `tests/composition-language.test.ts`에서 복수 이름 공간·별칭·중복 정의·중첩·누락·잘못된 힌트를 대조했다. `tests/language-{server.test,protocol}.mjs`와 `tests/consumer.mjs`에서 1ns·잘못 쓴 이름을 고치고 `Ranger`로 이동한다. `docs/{plugins,language-server}.ko.md`의 방앗간 예제와 기존 가이드의 JS 4개가 `symbols-docs.log`에서 통과했다. `symbols-iso.log`는 독립 체크아웃에서 타입·언어 160건·합성 853건·월드 9개·코어 빌드를 통과했다.
- `tests/studio-{source,gameplay}.mjs`에서 문서 YAML을 직접 열고 잘못된 발사 비용·사수·대기·재발사를 검사했다. `artifacts/engine/combat-{ui,gl,asar}/result.json` 세 환경 모두 CLI와 원문 범위가 같고, 창을 닫고 남은 검사 워커와 페이지 오류는 0이다. `combat-gl.log`의 프레임 복원 최대 차이 0, Studio 합성, `combat-package.log`의 패키징, `combat-asar.log`의 Player 11개 월드도 확인했다. `docs/roadmap/verified-engine.ko.md`에 독립 관측과 경계를 기록했다.
- 설치형 소비자 재검사 `symbols-installed.log`는 진행 중이다. 다음 작업은 `reason-red.log`에서 재현한 `detail` 연산 부재를 해결하는 것이다. 비용 거부 순간의 수치, 원자적 취소 후 실제 값과 유실 응답 재시도를 대조한다. 일반 계산 실패가 기존 거부 사유를 가리지 않고, 취소·불변식 위반은 반드시 전파되어야 한다.

## 2026-12-20 KST · 선택한 전투 규칙을 배포하고 재시도·복원·리플레이 대조

- `src/engine/gameplay/{combat,index}.ts`와 `works/plugins.ts`에 선택형 `gameplay.abilities@1`을 추가했다. `combatant`와 `strike`는 편집 가능한 `vitality`·`energyPool`·`ability` 등으로 펼친다. 공통 코어와 실행기는 전투 명칭을 모른다. `docs/{gameplay,plugins}.ko.md`의 두 YAML과 JS 예제, `scripts/core-package.mjs` 및 독립 설치 검사를 함께 바꿨다. 같은 등록을 위한 `packages/cli/build.mjs`의 한 줄은 병행 작업 커밋 `736e7e1`에 들어갔다. `tests/consumer.mjs`의 기존 월드 변경은 별도 보존했다.
- `combat-alias-red.log`에서 방패 이벤트 하나를 편집하면 이후 생성한 개체의 값 범위까지 변했다. 필드 생성을 각 `vitality` 호출로 옮겼다. `tests/composition-combat.test.ts`에서 사망, 방패, 공유 대기, 충돌·봇, 원문 편집을 검증했다. `tests/composition-combat-model.test.ts`의 정수 모델은 3명·공격 6종의 입력 4,608개, 동시 만료 55회, JSON 복원 240회를 대조한다. `combat-model.log`에서 발사 466회와 거부 2,675회의 상태·출력·오류 순서가 리플레이와 일치했다.
- `tests/network-gameplay.test.ts`는 실제 HTTP로 방패, 대상 위조, 응답 유실, 방 재개와 재확인을 거쳤다. 화살 두 발로 체력 10→0, 에너지 7→1, 공개 체력만 관전자에게 전달했다. 방 저장소는 메모리이며 서버 프로세스 재시작은 이 검사 범위 밖이다. `artifacts/engine/combat-suite.log`의 `npm run test:network` 45건, `npm test` 1,291건과 `combat-live.log`의 타입·합성 870건·월드 11개가 통과했다. 독립 모델은 이후 추가해 단독 실행과 타입 검사를 통과했다.
- `role-iso.log`에서 격리 합성 850건, 언어 157건을 확인했다. `role-installed.log`의 독립 설치는 플러그인 디렉터리를 제거한 뒤 새 프로세스에서 동일한 시나리오·보행을 재실행해 통과했다. 별도 CLI 설치 가이드 검사는 진행 중이다. 다음 검증은 Studio·언어 서버에서 두 파일을 연결해 잘못된 비용과 시간의 원문 선택 및 수정 결과를 대조하는 것이다.

## 2026-12-20 KST · 규칙 안의 잘못된 참조를 원문 토큰과 연결

- 공격자를 `Absent`로 잘못 입력하면 공격 이름 `arrow`가 선택되었다. `artifacts/engine/combat-first.log`와 `ref-red.log`에 JSON·YAML 편집과 중첩 읽기·쓰기 실패를 재현했다. `src/engine/composition/{calculation,plan}.ts`는 규칙 전체로 뭉치던 참조 경로를 `entity`·`component`·`relation`에서 끝내고, 컴파일 오류의 기존 코드와 새 `context.entity`·`subject`·`access`·`reason`을 돌려준다. 한 시스템을 여러 개체에 연결할 때 실패한 행도 구분된다.
- `docs/guides/language/algebra.ko.md`와 `tests/composition-reference-source.test.ts`를 추가·갱신하고 `composition-{signals,transitions,replay}.test.ts`의 경로 기대값을 잘못 입력한 단어까지 좁혔다. `ref-check.log`의 유일한 실패는 CLI가 이전 상위 경로를 기대한 경우였다. `ref-cli.log`에서 해당 JSON 문자열을 원문에서 다시 읽는 검사도 통과했다.
- `ref-final.log`의 격리 타입·합성 843건·언어 157건, `ref-installed.log`의 독립 설치, `ref-live.log`의 작업 트리 타입·합성 869건·월드 11개가 통과했다. `ref-first.log`에서는 공격자·비용·간격의 원문 연결을 포함해 63건을 대조했다. 별도 관찰식의 `observation.reference` 경로는 유지했다.
- 다음은 `gameplay.abilities`의 선택 파일로 작성한 동일한 시나리오를 설치형 도구와 확장 코드가 빠진 코어에서 실행하고 온라인 재시도까지 확인하는 것이다.

## 2026-12-20 KST · 선택형 게임플레이 효과와 기존 피격 경로

- `src/engine/gameplay/{ability,index}.ts`와 `docs/guides/gameplay/gameplay.ko.md`에서 `ability`를 `atomic(sequence(...))`로, `spend`·`cooldown`·`damage`를 일반 조건과 쓰기로 구성했다. 재사용 시각은 사용자에게 속한 정수 마이크로초 열이다. `ready`, `affords`, `remainingTicks`는 AI와 표시가 읽는 식이다. 잔액과 체력에는 일시 효과를 씌우지 않고 비용·피해 수식으로 합성하는 계약이다. `src/plugins/impact.ts`에 적용하면서 기존 판정 순서를 보존했다.
- `tests/composition-ability.test.ts`에서 출입 게이트와 관련 계좌, 표적 교체, 1µs 경계, 대기 중 복원, 연쇄 반응·예약을 만든 뒤의 실패와 동일 입력 재생을 비교했다. `artifacts/engine/ability-live.log`의 합성 859건과 월드 11개, `ability-iso.log`의 독립 타입·빌드·월드 9개·UI 44건·능력 4건, `ability-installed.log`의 `npm run test:consumer`가 통과했다. `scripts/core-package.mjs`와 `package.json` 수출 경로, `tests/consumer.mjs`의 설치 검사만 반영한다.
- `ability-impact-gpu.log`의 WebGPU·WebGL 2와 `ability-asar.log`의 설치형 `npm run test:ui:impact`에서 실제 12단계 입력 각각을 헤드리스와 대조했다. 조준점 최대 차이는 브라우저 0.276도, Electron 0.233도 이내였다. `npm run package` 후 `test:player`도 11개 월드에서 통과했다.
- 다음은 `src/engine/gameplay/combat.ts`, `tests/composition-combat.test.ts`에서 준비 중인 선택형 등록이다. 비용과 대기 오류에서 원문으로 돌아가고 플러그인 없이 전개된 결과를 다시 실행하는 것까지 검증한다.

## 2026-12-20 KST · 한 개체를 지정해야 하는 입력 계약

- 기존 전체 전송에서 대상이 두 개이고 화살이 하나면 첫 체력이 줄고 두 번째에서 `bow.empty`가 났다. 두 발이면 양쪽이 맞았다. `artifacts/engine/target-before.log`에 기록했다. `targeted(event(...))`는 발신 시 `entity`가 없으면 첫 규칙 전에 `input.targetRequired`를 반환한다. 일반 이벤트는 계속 전체 전송할 수 있다. 같은 개체의 여러 규칙은 별도 실행하며 원자성은 `atomic`으로 선언한다.
- `src/engine/composition/{dsl,schema,plan,fields,input,frame,simulation}.ts`, `src/engine/{domains/execution,scenario}.ts`에 계약을 연결했다. 대상이 필수면 전체 수신 목록을 보관하지 않는다. `docs/guides/language/algebra.ko.md`, `tests/composition-targeted.test.ts`, `tests/schema-contracts.mjs`와 생성한 스키마 13개를 갱신했다. `world.schema.json`은 별도 격리 생성한 8줄만 포함했다.
- `artifacts/engine/target-routed.log`에서 입력·버퍼·도메인 34건, 타입, 합성 855건과 월드 11개가 통과했다. `target-route-iso.log`는 격리한 타입, Go 스키마 51종(허용 55·거부 105), 언어 157건과 입력 34건이다. `target-route-installed.log`에서 `npm run test:consumer`가 설치본의 예제까지 통과했다. 같은 머신의 `npm run bench:composition`에서 4,096개체 8,192회 중앙값은 5.678→5.718 ms였다. `target-{before,after}-bench.log`의 편차가 커 성능 개선을 주장하지 않는다. 앞 단계에서 대기 중이던 격리 CLI 검증도 `controller-review-installed.log`의 가이드 165개가 끝까지 통과했다.
- 다음은 `src/engine/gameplay/ability.ts`에 시도한 비용·대기·피해 조합을 독립 설치와 실제 기존 발사 경로에서 확인하는 것이다. 현재 별도 작업 파일의 첫 테스트 4건과 타입이 통과했다.

## 2026-12-20 KST · Studio의 이동 경로와 장애물 원문 연결

- `src/studio/{SourceInspector,ControllerPlot,ControllerMap}.tsx`와 `controller-plane.ts`, `controller-plot.css`에서 같은 비율의 평면도와 좌표 입력, 이동 구간, 접촉 법선, 장애물 변경 이력을 연결했다. 거부된 출발점도 남겨 두고 선택으로 고친다. 시간차로 도착한 이전 결과는 버린다. 큰 좌표에서도 반지름에 비해 표시 오차가 크면 유효 자릿수를 유지한다. `docs/guides/gameplay/physics.ko.md`와 `tests/{studio-controller,studio-source}.mjs`, `tests/composition-controller-plane.test.ts`에 예와 회귀를 남겼다.
- `artifacts/engine/controller-plot-iso.log`의 격리한 타입·컨트롤러 24건·월드 9개, `controller-plot-check.log`의 작업 트리 타입·합성 849건과 `controller-all.log`의 `npm test` 1,269건이 통과했다. `controller-ui-gpu.log`의 원문 검사, 합성 Studio, 프레임 검사에서 WebGPU와 WebGL 2 두 월드 복원 오차는 0이었다. `controller-ui-first`는 WebGL 2, `controller-ui-gpu`는 WebGPU의 사진이다. `npm run package` 후 `controller-view-asar.log`에서 설치형 원문 검사와 Player 11개 월드를 확인했다. 별도 CLI 설치 검사는 계속 중이다.
- 다음은 3단계의 선택형 능력 조합이다. 발사 주체의 자원·대기 시각을 대상의 체력과 함께 확정하고, 방어 중이거나 자원이 부족하면 효과·예약을 남기지 않는지 확인한다. 같은 코어에서 전투 선언을 제거한 경로도 비교한다.

## 2026-12-20 KST · 검사기와 CLI가 이동의 접촉·편집 위치를 공유

- `src/engine/{review,review-controller}.ts`가 이동 기록의 원문 범위와 형상·구간 스키마를 제공한다. `packages/cli/src/{controller-plan,core,review}.ts`에서 기존 도구의 중복 조립을 없앴다. `preview source --move`와 `explain controller --input`이 같은 결과를 낸다. `controller.overlap`은 입력 파일의 출발점과 장애물의 원문을 모두 표시한다. 입력에만 있는 오류는 장면 파일로 전가하지 않는다.
- `tests/composition-controller-review.test.ts`와 `packages/cli/tests/controller-review.test.ts`, `tests/consumer.mjs`에 결과 동등성, 이모지·CRLF, 입력 재시도와 설치 계약을 넣었다. `docs/guides/gameplay/physics.ko.md`에 사용법을 더했다. 이번 커밋에는 `src/studio/SourceInspector.tsx`의 선언 이름만 포함한다. 같은 시각 진행한 CLI 장애물 명령 및 브라우저 SDK 변경은 분리했다.
- `artifacts/engine/controller-review-parity.log`에서 CLI 10건, `controller-review-iso.log`에서 격리한 코어·CLI 타입, 월드 9개, 언어 157건, 합성 827건과 `controller-review-installed.log`에서 코어 독립 설치가 통과했다. 별도 CLI 설치본의 전체 가이드 검사는 진행 중이다. `controller-ui-first.log`의 WebGL 2 원문 검사에서 평면도와 거부 후 재시도도 확인했다.
- 다음은 `src/studio/Controller{Map,Plot}.tsx`에서 평면도와 좌표 입력을 완성하고 새 UI가 포함된 WebGPU와 패키징한 Studio/Player를 검증하는 일이다.

## 2026-12-20 KST · Polar Relay의 보행을 연속 이동으로 대조

- `d3c4e21`을 `src/level/clearance.ts`에서 사용한다. 실제 갑판의 난간 여유, 보행 높이와 반전한 깊이 축을 투영한다. 기존 작업 트리의 미추적 `src/level/{walk,browser}.ts`에는 접촉 경로 연결과 발자국 처리만 반영했다. 기존 사용자의 파일을 새로 추적하지 않았다. 두 파일의 변경 전 사본은 `artifacts/engine/relay-before/`, 차이는 `relay-integration.patch`에 남겼다. 기존 공식 페이지와 장면 자산은 덮어쓰지 않았다.
- `tests/composition-polar-clearance.test.ts`와 `tests/polar-clearance.mjs`, `package.json`의 `test:physics:relay`와 `docs/roadmap/verified-engine.ko.md`를 추가·갱신했다. `artifacts/engine/relay-compare.mjs`로 40,035개 위치의 기존 판정과 대조했다. `relay-viewer-build.log`에서 `scripts/reference/polar/level.ts`로 24,899,255바이트 오프라인 페이지를 별도 생성했다. `relay-viewer-check.log`의 관련 10건·타입·합성 842건, `relay-isolated.log`의 관련 20건·타입·월드 9개와 `relay-viewer-play.log`의 `npm run test:polar-level -- artifacts/engine/relay-page`가 통과했다.
- 원래 페이지에서는 오른쪽 다섯 번째 입력의 X가 0.912212로 0.9495에 못 미쳤다(`relay-legacy-viewer.log`). 새 페이지의 8회 이동과 이탈은 `relay-contact.log`, `relay-isolated-ui.log`와 `relay-verified.log`에서 모두 통과했다. `relay-verified/relay-{check.json,slide.png}`에서 확인할 수 있다. 격리 검사는 별도 생성한 장면 파일을 입력으로 사용했다.
- 다음은 `reviewer.preview`에서 시작·목표를 주어 Studio와 CLI가 동일한 장애물 원문과 구간을 가리키는지 검증하는 일이다. 별도 작업에서 `8ba52c9`로 도입한 CLI의 전용 이동 질의도 확인했다.

## 2026-12-20 KST · 원판의 이동·정지·미끄러짐 선언과 원문 검사

- `0619090`의 선분 연산을 `src/engine/physics/{schema,geometry,index}.ts`의 `controller`에 연결했다. `block`, `post`, `enclosure`와 중첩 묶음의 제거·교체를 편집한 순서대로 해석하고, 공간과 반경·울타리 교집합을 확인한 뒤 정적 인덱스를 만든다. `open/cast/move`의 성공·거부·실패가 데이터로 남는다. 속도, 시간, 높이와 게임 규칙은 소유하지 않는다. `docs/guides/gameplay/physics.ko.md`에 계약과 한계를 적었다.
- `src/engine/{schemas,language}`, `scripts/{inspect-game.ts,core-package.mjs}`, `package.json`, `docs/schemas/controller.schema.json`과 `tests/{consumer,schema-contracts}.mjs`를 연결했다. `tests/composition-{controller,controller-oracle,parts-language}.test.ts`에서 장거리와 극소 좌표, 접선, 복수 벽, YAML·JSON 자동완성과 정의 위치를 재현했다. 기존 월드 스키마 331줄 추가·1줄 삭제, 공유 패키지 스크립트와 설치 검사의 추가 월드 두 개는 스테이징에서 제외했다.
- `artifacts/engine/controller-{scale-red,double-red,parallel-red,bound-red,edit-red}.log`가 실패 사례다. 수정 뒤 `controller-bounds.log`에서 독립적인 Three.js 거리 검사 2,048건, 접촉 904건, 경로 3,082구간과 축척별 64,000회 연속 이동을 확인했다. `npm run check`, 합성 839건, 스키마 51종·승인 54·거절 104, 언어 152건, 월드 11개, `npm test` 1,259건이 통과했다. `controller-final.log`에서 격리한 타입·관련 검사 31건과 월드 9개, `controller-final-installed.log`에서 `npm run test:consumer`를 검증했다.
- 다음은 실제 Polar Relay의 갑판 투영을 독립 모듈로 연결하고 기존 통과 판정 40,035건에 이어 배포 형태의 오프라인 페이지에서 보행을 시험하는 일이다. `relay-compare.mjs`의 첫 비교에서 통과 판정 차이는 0건이었다.

## 2026-12-20 KST · 긴 선분의 접촉점과 법선 보존

- Polar Relay의 기존 평면 이동을 조사하면서 공용 `sweepSphere`가 긴 선분의 충돌 비율을 먼저 반올림해 스치는 각도를 잃는 사례를 재현했다. `src/engine/domains/{physics,segment}.ts`에서 중심 기준 좌표를 보정하고 현과 법선을 구한다. `docs/guides/language/domains.ko.md`와 `tests/composition-domain.test.ts`에 축 방향과 3:4 대각선 검사를 추가했다. 타 도메인과 공유하므로 이 수정부터 분리한다.
- `artifacts/engine/sphere-oblique-red.log`와 `sphere-oblique-precision-red.log`가 수정 전 차이를 보인다. `sphere-local.log`에서 기존 Door의 비율이 한 자리 달라져 최종 나눗셈을 한 번만 하도록 바꿨다. `sphere-roundtrip.log`에서 관련 58건, `npm run check`, 합성 831건(개발 중인 이동 검사 포함), 월드 11개와 코어 빌드가 통과했다. `sphere-iso.log`의 격리된 47건·타입·월드 9개와 `sphere-installed.log`의 독립 설치 검사도 통과했다.
- 다음은 `src/engine/physics`에서 원판의 이동과 미끄러짐을 선언하고 TS·JSON·YAML, Go 스키마 및 독립 거리 검사로 대조하는 일이다. `artifacts/engine/relay-baseline.mjs`에서 2,751개 배치물과 기존 위치 판정 40,035건을 기록했다. `src/level/walk.ts` 등 기존 장면 파일은 변경하지 않았다.

## 2026-12-20 KST · 오디오 경로와 목표값을 원문에서 확인하기

- `326973f`의 녹음이나 장치 없이 `reviewer.validate/preview`에서 합성한 오디오 그래프의 연결, 단계별 입력 원문, 교체된 최종 출력과 미사용 선언을 읽는다. `src/engine/review-audio.ts`의 `audioGraphReviewSchema`를 `packages/cli/src/{core,review}.ts`와 공유한다. `preview source --controls`가 목표값을 검증한다. 별도 작업의 CLI 오디오 명령과 예제 파일은 건드리지 않았다.
- `src/studio/{AudioPlot,SourceInspector}.tsx`와 `source-inspector.css`에서 제어값을 입력해 확인하고 같은 키를 공유하는 각 경로의 원문을 개별 선택할 수 있다. 범위 중앙값은 편집 초깃값으로만 표시한다. 검사한 뒤 파일을 바꾸면 이전 입력을 지운다. `docs/guides/presentation/audio.ko.md`와 `tests/{studio-source,studio-audio}.mjs`에 사용 예와 좁은 화면 회귀 검사를 더했다.
- `artifacts/engine/bus-review-verify.log`의 언어 150개, 스키마 50종·승인 53·거절 100, `bus-ui-check.log`의 타입·합성 818개·11개 월드, `bus-review-iso.log`의 기준 9개 월드·CLI와 코어 타입·관련 20개가 통과했다. `npm run schema`의 기존 월드 차이 331줄 추가·1줄 삭제는 유지했다. `bus-ui-final.log`에서 Chrome WebGPU·WebGL 2의 원문 선택과 입력, `bus-review-lab.log`에서 Studio와 프레임 파이프라인, `bus-verified-asar.log`에서 패키징한 Studio와 11개 월드 Player가 통과했다. `bus-ui-final/audio-{controls,routes,narrow}.png`에 화면을 남겼다. `bus-review-consumer.log`의 독립 설치에서는 타입 계약과 문서 코드를 실행했다.
- 다음은 `src/level/walk.ts`에서 축별 이동을 나누는 방식의 한계를 실제 장면과 연속 기하 계산으로 확인하고, 좌표계·반경·미끄러짐을 조립할 수 있는 이동 선언을 구현하는 일이다. 작업 트리에만 있는 기존 장면 코드는 별도로 보존한다.

## 2026-12-20 KST · 선언을 Web Audio와 Player로 실행하고 장치 실패를 데이터로 보고

- `7babbb4`의 계획을 `src/engine/audio/{device,playback}.ts`의 `connectAudio`로 실행한다. 시간·제어값·표본율·음원 사전 검증을 통과한 뒤에만 해당 장치 작업을 진행한다. 부분 실행 실패 시에도 소유한 모든 노드를 해제할 기회를 주고 원인·실패한 작업·시작한 음원 수·정리 실패 수를 남긴다. `src/player/ambience.ts`에서 초지에 물소리를 합성하고 디코딩 완료 전에 닫힌 세션은 연결하지 않는다. `src/player/main.ts`, `tests/consumer.mjs`, `package.json`은 이번 수정만 분리했다.
- `artifacts/engine/playback-{edge,contract}.log`에서 개별 효과 실패 주입, 잘못된 종료 시간의 JS 형변환 회귀, 브라우저의 4,096개 출력값과 도중 취소, 잘못된 좌우 제어를 확인했다. `test:audio:ambience`의 `air-reference-{before,after}/comparison.json` 두 파일이 일치했다. 바람과 바람+물 각각 44.1·48 kHz의 52.5초 전 구간 19,341,000개 표본에서 최대 오차 0이다.
- `npm run package:desktop`, `test:alpine-sound`에서 로컬 서명 앱 2개 월드의 M 키, 음원 지연 로드, 51·37초 스테레오 루프, 음소거·재시작·월드 이동을 확인했다. `playback-alpine/sound.json`은 실제 스피커 전송을 차단하고 내부 신호를 계측했다. `test:player`는 ASAR 11개 월드, `test:composition:studio`, `test:frame-pipeline`은 WebGPU와 WebGL 2에서 통과했다.
- `playback-full.log`에 타입, 합성 815개, 11개 월드, 전체 1,235개가 통과했다. 설치용 타입 예제의 변수 `clip`과 애니메이션 함수가 충돌해 `windBuffer`로 바꾸고 `playback-v2.log`에서 타입·관련 15개·9개 월드, `playback-consumer.log`에서 독립 소비자와 `docs/guides/presentation/audio.ko.md`의 재생 예제를 타입 검사했다. 다음은 장치 없이 Studio와 CLI에서 실제 연결·매개변수·미사용 선언을 원문과 함께 검사하는 일이다.

## 2026-12-20 KST · 편집 가능한 오디오 그래프와 제어 입력

- `555a631`의 오프라인 기준에 맞춰 `src/engine/audio/{routing,automation,graph,forms}.ts`에서 음원·버스·믹스·최종 출력을 합성한다. 교체와 제거를 적용한 뒤 전체 연결을 검사하고 최종 출력에 닿는 버스와 제어값만 실행 계획에 넣는다. `src/engine/language`, `scripts/inspect-game.ts`, `src/engine/schemas`와 `docs/{audio.ko.md,audioGraph.schema.json}`도 같은 형식과 순서를 읽는다.
- `tests/composition-audio-graph*.test.ts`의 독립 행렬 대조에서 버스 4개의 자기 연결 없는 방향 그래프 4,096개 중 543개 실행, 3,553개 순환 판정이 일치했다. 깊이 4,096의 역순 연결, 단위·범위가 다른 제어 입력과 편집 시 생길 순환도 검사했다. `artifacts/engine/bus-core.log`에서 타입·언어 147·합성 809·월드 11개, `bus-schema-go.log`에서 스키마 50종·승인 53·거절 100, `bus-guide.log`에서 문서 6개가 통과했다.
- 외부 설치 검사에서 문서 예제 순서와 제어 파일 위치의 잘못된 가정을 재현했다. `tests/consumer.mjs`가 출력의 `kind`로 그래프를 고르며 `controls.side`를 별도 YAML의 `side`로 투영한 위치가 5행 7열 한 글자 `2`까지 맞는지 확인한다. 기존 월드·공유 파일의 다른 작업을 제외한 `bus-v3.log`에서 타입·관련 21개·스키마·월드 9개가 통과했다. `bus-installed-v3.log`의 `npm run test:consumer`도 독립 설치에서 통과했다. `validate` 스크립트가 없어 실제 `worlds:check`로 확인했다.
- 다음 단위는 Web Audio 연결과 Player 적용이다. 장치 효과는 코어의 선언과 분리한다. `test:audio:ambience`의 기존 대조 파일과 바이트 단위로 비교하고, 부분 재생 실패·디코딩 중 취소와 패키지에서의 월드 이동을 확인한다.

## 2026-12-20 KST · 환경음의 기존 신호 경로와 반복 경계를 비교 기준으로 보존

- `712240f`까지 확인한 충격 효과·음악·선언 편집의 근거와 한계를 `docs/roadmap/verified-engine.ko.md`에 정리했다. `tests/ambience-reference.mjs`와 `package.json`의 `npm run test:audio:ambience`는 `src/player/ambience.ts`를 독립적으로 연결한 오프라인 Web Audio 노드와 비교한다. 원본 `assets/field-audio`와 `sound-field.ts`의 이음매 처리만 공유한다.
- `artifacts/engine/air-reference-{before,run}/comparison.json`에서 44.1·48 kHz, 바람과 바람+물 각각 52.5초의 두 채널 19,341,000개 값과 처음·끝 무음을 대조했다. 매 경우 510번 제어값을 갱신했다. 실행마다 직접 연결과의 차이가 0이었고 두 번 생성한 보고서가 바이트 단위로 일치했다. 스피커나 오디오 장치 지연을 시험한 수치는 아니다.
- 다음은 시간 상수·게인·좌우 배치·차단 주파수와 명시적 소스를 합성하는 음향 그래프다. 기존 회귀 기준을 유지하고 단위가 다른 제어 입력, 잘못된 의존성과 장치 자원 해제를 확인한다.

## 2026-12-20 KST · 방출 기록의 활성 구간과 실제 입자 수 대조

- `477786a` 뒤 `src/engine/vfx/{frame,compile,index,schema}.ts`에 방출 없이 층의 나이, 크기, 불투명도, 입자 수만 샘플링하는 `sample`을 추가했다. `src/engine/{review-media,review,language/index}.ts`와 `packages/cli/src/{core,review}.ts`에서 방출·시각·편집 후 남은 층의 원문을 연결한다. 음악과 입자에 같은 `window`를 사용한다. 방출마다 모든 시점을 만들지 않고 층의 경계별로 이웃하는 방출을 찾는다. `scripts/inspect-game.ts`의 `--profile`은 원래의 `--emission`과 구분한다. `docs/{vfx,audio}.ko.md`에 예제와 단위를 기록했다.
- `tests/composition-{vfx-profile,vfx-review,music-review}.test.ts`에서 방출과 열 버퍼의 2,622표본, JSON·YAML의 0.19초 빈 구간과 동시 방출·종료·자정 경계를 대조했다. `artifacts/engine/vfx-review-first.log`의 테스트 타입 추론, `vfx-cli-review-red.log`의 자동 YAML 별칭, `vfx-cli-review-response-red.log`의 응답 누락을 수정했다. `packages/cli/tests/vfx-review.test.ts`는 같은 발생 객체도 선언 저장기로 분리된 원문 위치에 내보낸다. `fx-cli-verify.log` 타입과 CLI 47건, `fx-profile-cli-red.json`의 미인식 옵션에서 `fx-profile-cli.json`의 정상 조회로 바뀐 것을 확인했다.
- `src/studio/{SourceInspector,MediaTimeline,MusicPlot,VfxPlot}.tsx`와 `source-inspector.css`, `tests/studio-{source,media}.mjs`를 연결했다. `vfx-studio-red.log`의 누락 이후 `vfx-studio-first.log`에서 활성 5개와 예약 15개가 구분됐다. 번호 혼동을 막으려 그리기 순서와 실행 순서의 선택을 추가했다. `vfx-ui-ordered.log`에서 Chrome WebGPU·WebGL, `fx-ui-asar.log`에서 패키지 Studio와 Player 11월드가 통과했다. `vfx-ui-ordered/bursts{,-narrow}.png`에 화면을 남겼다.
- `fx-check.log` 타입, 언어 145건, 합성 798건, 11월드, `fx-schema.log` 재생성 전후 무차이, Go 49종·52허용·95거부, 빌드와 패키징, `fx-full.log` 전체 1,218건 통과. `tests/consumer.mjs`의 다른 변경을 보존하고 `fx-iso.log`에서 38건과 9월드, `fx-installed.log`에서 `npm run test:consumer`의 설치 후 예제·공개 타입·CLI가 통과했다.
- 다음은 `src/player/ambience.ts`의 바람·강물, 필터와 좌우 배치, 음량 동작을 그래프로 추출한다. 기존 녹음의 반복 경계까지 독립적인 오프라인 재생과 대조하고 장치 실패를 데이터로 보존한다.

## 2026-12-20 KST · 전환을 만든 출력에서 음악 정의까지 추적

- `101240b` 뒤 `artifacts/engine/music-review-red.log`에서 JSON·YAML 음악이 게임으로 분류돼 `music.target`과 정확한 원문 위치를 잃는 등 8개 사례를 재현했다. `src/engine/{review,review-media,language/index,diagnostics,authoring}.ts`와 `audio/{envelope,soundtrack}.ts`에서 전환 규칙과 실제 출력을 구별하고 게인을 동일하게 읽는다. `musicReviewSchema`, `sourceSpanSchema`로 응답을 검사하며 `packages/cli/src/{core,locations,review}.ts`에서도 같은 범위를 사용한다. `docs/guides/presentation/audio.ko.md`에 24시간 1초의 예제를 추가했다.
- `tests/composition-music-review.test.ts`와 `packages/cli/tests/music-review.test.ts`로 전환 도중의 재전환과 교체된 대상, 같은 틱의 두 출력을 검증했다. `music-review-first.log`의 읽기 전용 배열 타입과 `music-review-cli-red.log`의 다음날 시각 오류, `music-review-cli-first.log`의 테스트 응답 범위 오류를 수정했다. `music-review-cli-shape.log`에서 타입과 실제 CLI 직렬화 검사를, `music-cli-all.log`에서 CLI 검사 35건을 통과했다. `music-review-shared.log`에서 언어 137건, 합성 788건, 11월드를 확인했다.
- `src/studio/{SourceInspector,MediaTimeline,MusicPlot}.tsx`와 `source-inspector.css`, `tests/studio-{source,media}.mjs`에 원문 이동과 시점 탐색을 추가했다. `music-studio-red.log`로 계기 부재를 확인하고 `music-studio-first/music.png`에서 0.5, 0.5, 0.7071을 확인했다. `music-regression.log`에서 WebGL 선언 검사, Studio 합성, 프레임 파이프라인이 통과했다. `music-package.log`·`music-ui-asar.log`에서 패키지 Studio와 Player 11월드도 통과했다. `tests/consumer.mjs`의 이번 검사만 포함한 `music-iso.log`와 `music-installed.log`에서 분리 빌드, 25건, 9월드와 실제 설치가 통과했다. 검사기는 전환 계수를 보여 주며 스피커를 열지 않는다.
- 다음은 같은 도구가 입자 효과의 수명과 실제 방출 시점들을 원문에 연결하게 한다. `vfx-profile-red.log`의 실패 후 `vfx-profile-first.log`에서 2,622개 비순차 표본이 실행값과 일치했다. `vfx-review-red.log`의 실패 사례부터 연결을 완성한다.

## 2026-12-20 KST · 부분 선언의 편집 순서를 언어 도구와 컴파일러가 공유

- `6dca407` 뒤 `artifacts/engine/parts-language-red.log`에서 음악, 입자, 검사 도구, 문서 형식의 삭제·교체·최종 참조 등 6건을 재현했다. `src/engine/composition/overrides.ts`의 같은 편집 연산을 `audio`·`vfx`·`inspection`·`schemas`의 `forms.ts`와 컴파일러, `language/{index,links,part-links}.ts`가 사용한다. 삭제와 교체는 직전 정의로, 효과의 순서와 전환은 최종 정의로 연결한다. `docs/guides/tools/language-server.ko.md`에 사용법을 기록했다.
- `tests/composition-parts-language.test.ts`에서 YAML 항목 경계를 키로 읽던 문제와 의미 검사 누락을 확인했다. `parts-language-first.log`·`parts-check-red.log`의 실패 뒤 `parts-language-yaml.log` 12건, `parts-check-semantic.log` 27건, `tests/language-protocol.mjs` 실제 표준 입출력 5건이 통과했다. `parts-language-graphs.log`에서 4층 실행 순서에 맞는 그래프 64개와 위치 256개에 대해 순환·중복을 제외한 독립 기대 집합과 후보가 같았고 353개를 전부 적용해 다시 컴파일했다.
- `parts-verify.log`에서 포맷, 타입, `npm run test:language` 129건, `npm run test:composition` 780건, 11월드를 확인했다. `package.json`의 이 검사 등록만 분리한 `parts-isolated.log`에서 코어 빌드, 58건과 9월드, `parts-installed.log`에서 `npm run test:consumer`가 통과했다. 다른 CLI·편집기 변경은 보존했다.
- 다음은 음악과 입자의 선언·기록을 검사기에 연결해 정적 검사와 지정 시각 관측을 분리하고 Studio와 CLI의 값 및 원문 범위를 대조한다.

## 2026-12-20 KST · 스키마 생성·패키징·CLI·언어 서버가 같은 모음을 사용

- `9f9a86c` 뒤 `artifacts/engine/document-types-red.log`에서 음악, 재생 기록, 입자, 방출 기록, 검사 도구의 JSON·YAML 진단과 빈 파일 자동완성 13건을 재현했다. `src/engine/schemas/{schema,compile,index}.ts`에 [스키마 모음](../guides/language/schemas.ko.md)을 도입했다. 검증기 이름, `kind`와 파일 확장자, 원문 경로를 데이터로 선언하고 내장·사용자 모음을 추가·삭제·교체한다. 실제 실행 코드는 호스트에서만 등록한다. `scripts/{schema.mjs,core-package.mjs,inspect-game.ts,language-server.ts}`와 `src/engine/language/index.ts`가 이를 공유한다.
- `schemas-set-first.log`에서 Zod의 비열거형 `~standard`를 포착했다. 내보낼 속성만 복사한 뒤 순수 데이터 검사를 적용했다. `schemas-lang-first.log`와 `tests/composition-{document-types,schema-set}.test.ts`에서 기존 스키마 48개가 바이트까지 일치했고 관련 24건이 통과했다. `schemas-stdio.log`에서 `tests/language{,-server,-protocol}*.mjs` 중 실제 프로토콜과 서버 검사가 별칭, 등록 오류와 UTF-16 위치를 확인했다. `docs/guides/tools/language-server.ko.md`와 `docs/schemas/schemaSet.schema.json`을 갱신했다.
- `tests/{schema-contracts,consumer}.mjs`를 통해 Go 유효성 검사와 설치 검사를 연결했다. `schemas-link.log` 스키마 49종·52허용·95거부, 타입, 언어 119건·합성 770건·11월드, `schemas-guide.log` 예제 2건, `schemas-isolated.log` 분리 빌드와 기본 9월드, `schemas-installed.log` 임시 npm 설치와 CLI·LSP 검사가 통과했다. `package.json`·설치 테스트의 다른 수정과 지형 월드 스키마는 보존했다.
- 다음은 `parts-language-red.log`의 미해결 6건이다. 구성 요소를 교체하거나 제거할 때 바로 앞 상태를 찾고, 연결 대상은 최종 구성을 기준으로 탐색한다. JSON·YAML의 원문 이동과 제안 적용을 실제 결과와 대조한다.

## 2026-12-20 KST · 실제 두 녹음의 PCM 혼합, 실패 원자성과 외부 신호 비교

- `5e8f0d6`의 [음악 기록](../guides/presentation/audio.ko.md#재생-기록을-pcm으로-듣기)에 `mixInto`를 연결했다. `src/engine/audio/{pcm,envelope,soundtrack,index}.ts`에서 주파수별 첫 프레임과 남은 소수 시각을 분리해 전환을 읽는다. 입력은 ±1 이내의 채널별 f32, 출력 과부하는 거부·제한·그대로 보존 중 선택한다. 각 블록은 모든 샘플의 검사를 통과한 뒤 한 번만 게시한다. 장치와 파일 객체가 IR에 들어가지 않는다.
- `tests/composition-music-pcm.test.ts`, `artifacts/engine/music-pcm-{red,first,check}.log`에서 미구현을 거쳐 8~384 kHz, 마이크로초 전환, 마지막 틱, 같은 샘플 안의 두 신호, 분할·탐색, 과부하·분리·겹침·재진입을 검사했다. BigInt 기준 163,536개 프레임과 최대 차이는 2.981×10⁻⁸ 미만이다. `npm run check`, 음악 16건, 합성 752건, 11월드와 `music-pcm-guide.log` 예제 4건이 통과했다.
- `tests/music-recordings.mjs`와 `npm run test:audio:mix`에서 기존 `assets/field-audio/{wind,water}.ogg`를 9초씩 사용했다. `music-field-first/comparison.json`에 44.1/48 kHz 스테레오 1,657,800개 샘플과 FFmpeg 8.0.1의 독립 혼합 결과가 있다. 최대 차이는 약 2.98×10⁻⁸, 100 ms 단위 ECS 계측 180회의 최대 차이는 5.0×10⁻⁷ dB 이하였다. 같은 경로에 WAV와 입력 JSON을 남겼다. 기기 재생 지연은 측정하지 않았다. `music-pcm-isolated.log`에서 분리된 검사와 9개 월드, `music-pcm-installed.log`에서 설치된 소비자 검사 통과. 공유 `package.json`과 `tests/consumer.mjs`에는 해당 검사만 추가했다.
- 다음은 음악과 입자 선언이 언어 서버에서 게임 문서로 분류되는 문제를 재현한다. 스키마 생성·설치·CLI·편집 도구가 같은 등록 선언을 공유하고, 사용자 스키마를 추가·제거·교체하는 경로를 검증한다.

## 2026-12-20 KST · 게임의 확정 출력에서 적응형 음악 전환을 재생

- `f328917` 뒤 [오디오 가이드](../guides/presentation/audio.ko.md)와 `src/engine/audio/{schema,music,soundtrack,envelope,index}.ts`에 첫 음원·발신자·경로 편집과 재생 기록을 구현했다. `when`, `emit`, `onEmit`은 그대로 사용한다. `src/engine/composition/overrides.ts`가 음원과 신호 이름을 구분하고 `chrono/ticks.ts`의 같은 시각 검색을 `vfx/sequence.ts`와 공유한다. 도중에 전환하면 현재의 모든 게인에서 출발한다. `seconds(0)`은 즉시 전환하며 같은 신호를 다시 받아도 도착을 미루지 않는다. 음원 최대 32개·출력 최대 4,096개 범위다.
- `artifacts/engine/music-red.log`에서 미구현을 확인했다. `music-first.log`와 `music-types.log`에서 동작 6건과 타입 오류 2건을 분리하고 `music-correct.log`에서 수정했다. `tests/composition-music{,-oracle}.test.ts`와 `music-reference.log`에서 JSON·YAML의 일반/원자적 실패, 5,120개 신호와 무작위 조회 14,387건을 확인했다. 정규화한 두 벡터의 합으로 각을 이등분한 기준과 최대 게인 차이 및 게인 제곱합 오차가 각각 5.56×10⁻¹⁶ 미만이었다. 500번 편집 후 2,500개 시각은 전체 재컴파일과 같았다.
- `scripts/{schema.mjs,core-package.mjs,inspect-game.ts}`와 `docs/{music,soundtrack}.schema.json`, `tests/{schema-contracts,consumer}.mjs`, `package.json`의 공개 경로를 갱신했다. `music-schema.log` 스키마 48종·51허용·91거부, `music-guide.log` 예제 3건, `music-check.log` 타입·합성 745건·11월드, `music-isolated.log` 분리 빌드·타입·스키마·44건·9월드, `music-installed.log` 설치된 패키지와 CLI의 시간·경로·편집 조회가 통과했다. 공용 파일의 다른 변경은 제외했다.
- 다음은 게인에서 실제 PCM 출력으로 이어간다. 샘플 시계와 게임 시계 정합, 블록 분할·탐색, 실패 시 출력 불변, 바람·물 녹음과 FFmpeg 독립 비교를 완료 기준으로 둔다.

## 2026-12-20 KST · 표적의 명중·거부·되감기를 Player 화면에서 재현

- `e921062`의 기록을 `src/game-ui/{impact.tsx,presentation.ts,vfx.ts}`의 선택형 화면에 연결했다. `src/engine/{composition/frame.ts,runtime.ts}`에서 새 명령이 기록되는 시점을 `recordingRevision`으로 알린다. 과거에서 같은 길이의 입력으로 덮어쓰거나 방어막에 거절돼도 미래 입자를 자른다. `desktop/main.cjs`는 Player의 `--vfx=off`를 전달한다. [사용법과 투영 한계](../guides/presentation/game-ui.ko.md) 및 [도메인](../guides/language/domains.ko.md)을 갱신했다. 기존 지형, 실행 인자와 작업 트리의 다른 변경은 그대로 뒀다.
- `tests/{runtime.test.ts,impact-player.mjs,impact-vfx.mjs}`와 `artifacts/engine/{take-revision-red,vfx-ui-red,vfx-branch}.log`에서 누락된 분기, 화면과 포커스 동작을 확인했다. `vfx-verified.log` Chrome WebGPU·WebGL·효과 끔, `vfx-impact-asar.log` Electron 켬·끔에서 각 12개 입력과 7개 분기·오류 관측의 체력과 7회 소리가 일치했다. 128방향 충격파 반경의 최대 오차는 Chrome 0.44 px, Electron 0.91 px였다. `arc` 실패를 주입했을 때 `presentation.vfx`가 확정 여부와 원인을 알렸고 다음 화면은 소리나 발사 재시도 없이 복원됐다. 각 실행의 `bursts.json`과 `branch.json`에 기록했다.
- `vfx-ui-links.log` 타입·UI 44건·합성 736건·11월드, `vfx-ui-isolated.log` 분리된 타입·UI·9월드·코어 빌드, `vfx-ui-installed.log` 임시 설치, `vfx-verified.log` Studio·프레임 파이프라인, `vfx-ui-package.log` 패키징, `vfx-impact-asar.log` Player, `vfx-ui-global.log` 전체 1,154건 통과. `take-revision-{before,first}.log`의 8,192개 대상 입력 중앙값은 5.624/6.025 ms였다. 이 경로는 녹화 편집을 측정하지 않는다.
- 다음은 [오디오](../roadmap/motion.ko.md#audio) 전환을 게임 출력에 연결한다. 이미 전환 중인 세 음원의 연속성, 출력이 사라지는 원자적 실패, 탐색과 블록 분할, 실측 녹음에 대한 독립 검사를 완료 기준으로 둔다.

## 2026-12-20 KST · 연속 명중 기록의 합성·탐색과 부분 편집

- `a9d4eb5` 뒤 `src/engine/vfx/{sequence,contact,compile,index}.ts`에 [충돌 출력과 방출 기록](../guides/presentation/vfx.ko.md#충돌-판정과-연결하기)을 연결했다. `onContact`가 충돌 대상의 출력 시각, 충돌점과 법선을 결합한다. `branch`는 현재 시각까지의 불변 발생 기록을 재사용하고 미래만 교체한다. 한 번에 16,384개 슬롯 이내로 제한하고 활성 구간의 초속만 보관한다. 전체 기록은 4,096회까지 받는다.
- `artifacts/engine/vfx-sequence-red.log`의 미구현과 `vfx-edit-red.log`의 이력 재복사 실패를 재현했다. `vfx-edit-review.log`에서 효과 18건과 기존 기록을 재컴파일한 결과를 확인했다. 무작위 200회 편집·800개 시각을 단순 목록과 대조했다. 사격 입력 9개에 전체 효과·두 층 제거·소리만 적용한 경우 충돌·체력·오류·반동 시각이 일치했고 성공 4회에 효과음이 4회 나갔다.
- `npm run bench:vfx`와 `tests/vfx-bench.mjs`에서 매번 전체 선언을 재검사한 버전과 이미 확인한 구간의 정수 시계·최대 슬롯·남은 노드 수를 재사용한 버전을 비교했다. `vfx-edit-abba.log` 및 `vfx-edit-abba/*.json`의 6쌍·각 30회 중앙값은 64개 순차 편집 9.680→0.982 ms, 256개 107.701→3.596 ms였다. 같은 출력 확인을 거친 로컬 Node 24 결과이며 화면 렌더링 비용은 별도다.
- `scripts/{schema.mjs,core-package.mjs,inspect-game.ts}`와 `docs/schemas/vfxSequence.schema.json`을 갱신했다. `vfx-sequence-schema.log` 46종·49허용·83거부, `vfx-sequence-guide.log` 6건, `vfx-sequence-types.log` 타입·합성 736건·11월드, `vfx-sequence-isolated.log` 분리된 타입·스키마·18건·9월드, `vfx-sequence-installed.log` 임시 설치와 CLI 24시간 이후 조회가 통과했다. 공유 패키지·설치 테스트의 다른 변경은 보존했다.
- 다음은 Player의 시각 효과를 실제 명령 결과에 연결하고 `tests/impact-player.mjs`로 충격파 반경·되감기 픽셀·비활성 시 음향·수명 정리를 확인한다.

## 2026-12-20 KST · 충격 효과를 합성하고 발생 기록에서 직접 탐색하기

- `1ca6a8e` 뒤 `src/engine/vfx/`에 [충격 효과 선언](../guides/presentation/vfx.ko.md)과 `everlight-engine/vfx`를 추가했다. 스키마·공개 합성·편집 출처·의존 순서·배치·위치 계산을 분리했다. `impactVfx()`는 사용자가 조립하는 것과 같은 다섯 층이며 `after`는 모든 선행 층의 종료를 기다린다. `direction.ts`에 기존 관절 축 정규화를 옮겨 방출 법선에도 사용한다. 렌더러나 시뮬레이션을 실행하지 않아도 위치·속도·불투명도와 반경을 구할 수 있다.
- `artifacts/engine/vfx-graph-red.log`의 경로 미구현 후 `vfx-graph-first.log`에서 JSON·YAML과 편집 테스트 6건이 통과했다. `vfx-atomic-first.log`에서 외부 버퍼 분리·후반 오버플로·재시도, `vfx-cone-reference.log`에서 총 11건을 확인했다. [독립 계산](../../tests/composition-vfx-cone.test.ts)으로 법선 7종·반각 5종, 입자 35,840개의 215,040개 시각 표본을 비교했다. 최대 위치 차 4.44×10⁻¹⁶ m, 속도 차 0. 다른 런타임의 삼각함수까지 비트가 같다고 가정하지 않는다.
- `scripts/{schema.mjs,core-package.mjs,inspect-game.ts}`, `docs/{vfx,emission}.schema.json`, `tests/{consumer,schema-contracts}.mjs`에 두 규격을 추가했다. `vfx-schema-first.log`에서 Go 검사기 45종·정상 48·거부 79건, `vfx-guide-first.log`의 덧셈 순서에 따른 5.55×10⁻¹⁷ m 차이는 물리식 비교에 10⁻¹⁵ m 허용 오차를 명시했다. `vfx-guide.log`에서 문서 4건 통과.
- `vfx-core-main.log`에서 타입·합성 729건·11월드 통과. `vfx-core-isolated.log`에서 독립 빌드·타입·스키마 45종(정상 46·거부 79)·9월드, `vfx-installed.log`에서 `npm run test:consumer` 설치 후 타입·CLI·문서·정확한 원문 파일 진단 통과. 기존 월드 스키마·추가 월드·별도 명령은 보존했다.
- 다음은 확정된 사격 결과의 충돌점·법선과 같은 대상의 출력 시각을 연결한다. 방어막·실패가 입자를 만들지 않는지, 다른 시각으로 이동하거나 표시를 끈 뒤에도 판정과 소리가 같은지 헤드리스와 Player에서 검증한다.

## 2026-12-20 KST · 시각 효과와 공유할 편집 연산과 난수 순서

- `45d3f0e` 다음으로 `src/engine/composition/overrides.ts`에 중첩 목록과 추가·교체·제거의 순서, 이전 선언 위치를 모았다. `inspection/index.ts`는 검사 행 해석만 공급한다. `random.ts`의 순수 정수 연산을 `composition/simulation.ts`가 가져오며 난수 상태는 개별 실행에 남는다. 지면부터 발목 검사까지 [로드맵 근거](../roadmap/verified-engine.ko.md)를 갱신했다.
- 변경 전 `tests/composition-replay.test.ts`에 Chest#0·시드 1234의 첫 7개 표본을 32비트 정수로 기록했다. `artifacts/engine/vfx-stream-{oracle,after}.log`에서 변경 전후 재생·행 편집 16건이 같다. 작업 트리 타입·합성 718건·11월드, `vfx-merge-{isolated,suite,consumer}.log`에서 별도 트리의 타입·코어·9월드·`npm test` 994건과 임시 설치 검사가 통과했다.
- `npm run bench:composition`의 변경 전후 4,096개 중앙값 2.970/6.019 ms에 실행 부하가 달라 별도 빌드에서 8쌍을 교대로 실행했다. `vfx-stream-abba.log`에서 각 40회씩 64·1,024·4,096개 중앙값 2.729/2.777, 2.612/2.740, 5.598/5.696 ms. 입력 8,192개와 최종 상태를 확인했다. 이 벤치는 난수를 쓰지 않으며 속도 개선을 주장하지 않는다.
- 다음은 `vfx-graph-red.log`에 기록한 충격 효과 선언을 정수 시계와 애니메이션 곡선으로 컴파일하고, 독립 수식·실제 설치·CLI에서 재생 결과와 실패 후 출력 보존을 검증한다.

## 2026-12-20 KST · 발목 접점에서 선언 원문으로 이동

- `453a487` 뒤 `src/engine/{review,language/links}.ts`, `src/studio/{JointPlot.tsx,source-inspector.css}`, `packages/cli/src/review.ts`를 연결했다. 발목의 목표와 실제 지면 표본, 법선과 간격을 같은 자세 그림에서 비교하고 접점으로 해당 간격 선언을 선택한다. 블렌드 모든 구간에 길이 단위로 존재하는 채널만 완성 후보로 쓴다. [사용 예](../guides/presentation/animation.ko.md)와 [언어 지원](../guides/tools/language-server.ko.md)을 갱신했다.
- `artifacts/engine/placement-{review-data,cli-source-red,view-red}.log`에 표본·정의 누락, CLI 응답 거절, 접점 0개를 재현했다. `placement-cli-verified.log` CLI 타입과 10건, `placement-review-types.log` 타입·원문 99건·합성 718건·11월드 통과. `placement-view-isolated.log`와 `placement-view-consumer.log`에서 다른 변경을 분리한 임시 트리의 9월드와 설치 검사도 통과했다.
- `npm run test:studio:source` WebGPU·WebGL·패키징된 Studio에서 모두 선택 33회·잔여 작업자 0명·오류 0건. 경사 0.25와 간격 0.155 m 확인. `artifacts/engine/placement-{web,gl,ui-asar}/{footing.png,result.json}`, `placement-view-package.log`, `placement-ui-asar.log`에 화면과 Player 11월드 결과를 남겼다. 다음은 충격 효과 그래프에서 레이어를 제거하거나 시각을 되돌려도 남은 입자가 같은 궤적을 따르는지 검증한다.

## 2026-12-20 KST · 지면을 읽어 두 마디 자세와 발바닥 방향 맞추기

- `78d2b57` 뒤 `src/engine/animation/{projection,constraints,joint,rig,skeleton,index}.ts`, `scripts/inspect-game.ts`와 `docs/schemas/rig.schema.json`을 갱신했다. [보행 예제](../guides/presentation/animation.ko.md#경사진-지면에서-발바닥-맞추기)의 `footIK`는 공개 `alignToNormal(projectOn(...), axis)`의 합성이다. 같은 공간의 지면을 표본으로 읽고 발목 간격을 클립 또는 블렌드 트리의 길이 채널로 구동한다. `trace.contacts`에 표본·법선·목표를 기록하고 자세·버퍼는 후속 제약 실패에도 부분 노출하지 않는다. 단일 접점 보정이며 마찰·균형과 발바닥 전체 충돌은 포함하지 않는다.
- `artifacts/engine/placement-red.log`의 미구현 이후 `placement-one.log`에서 프레임 ID를 바꾸는 테스트가 공유 객체를 통해 골격과 지면을 동시에 바꿨다. 저장한 데이터의 한 경로만 수정하도록 고쳤다. `placement-edges.log`에서 분석식과 Three.js로 속도 3종·불연속 탐색 303회, 누락·음수·범위·기준축·제약 충돌과 재시도, 타입·합성 714건·11월드를 확인했다.
- `tests/{field-footing,field-survey}.mjs`는 `src/meridian/main.ts`의 이동폭 0.34 m·들림 0.162 m를 참고한다. `OUT=artifacts/engine/placement-reference npm run test:field:survey`에서 원본 R16 여섯 곳과 24구역 양발 12,048건(지지 6,096·들림 5,952, 모두 도달)을 비교했다. 최대 위치 오차 2.73×10⁻¹² m, 길이 1.73×10⁻¹² m, 위쪽 축 6.42×10⁻¹⁶ 미만. `placement-reference/{report.json,portable.mjs}` 및 `placement-remote-points.log`에서 6개 보행 파일을 CLI로 125 ms에 재생해 추적 유무의 결과를 대조했다. 과도한 거리에 대한 제한과 거부는 별도 합성 테스트로 확인했다.
- `placement-schema.log`에서 `npm run schema && npm run test:schemas` 43개·정상 46·거부 70, `placement-guide.log` 예제 17개, `placement-isolated.log` 별도 트리 타입·28건·9월드, `placement-consumer.log`의 임시 설치 CLI·시간·타입·원문 검사 통과. 다른 월드와 CLI 작업은 보존했다.
- 다음은 `placement-review-data.log`의 접점 요약·채널 완성을 구현한다. Studio에서 기준 관절과 실제 보정 목표를 구분하고 접점에서 간격 선언으로 이동할 수 있어야 한다.

## 2026-12-20 KST · Studio에서 검사 도구를 독립적으로 편집하고 공유

- `16c61c2` 뒤 `src/studio/{ReadoutPanel,SourceInspector,inspect-rows,declaration-file,review-task,review.worker}`와 스타일, [검사 도구 사용법](../guides/tools/inspection.ko.md#studio에서-검사-결과-바꾸기), [필드 가이드](../guides/world/field.ko.md)를 갱신했다. JSON·YAML 도구를 복제해 행 출처와 직전 정의를 선택하고 다시 적용할 수 있다. 창 안에서 필드·지면별 마지막 성공 도구를 구분하고 읽기 실패 시 기존 표시와 월드 원문을 보존한다.
- `artifacts/engine/rows-{studio-red,red-web,missing-web,web,alias,crlf-red}.log`에서 미구현과 테스트 변수 충돌, 일반 YAML이 중복 선택자에 만든 별칭, CRLF 선택 위치를 확인했다. `src/engine/inspection/spatial.ts`는 선택자를 행마다 만든다. 표준 YAML 별칭 차단은 유지했다. `rows-gl/tool-narrow.png`에서 선택한 편집기가 좁은 화면 위로 사라진 문제를 고치고 `rows-visible/tool-narrow.png`에서 확인했다.
- `rows-unit-all.log`의 `npm test` 1,123건 통과 후 CRLF 검사를 추가했다. `rows-crlf.log`의 타입·합성 707건·코어 빌드, `rows-all.log`의 11월드, `rows-isolated.log`의 별도 트리 타입·15건·9월드와 `rows-installed.log`의 별도 설치 통과. `rows-gl.log`에서 `test:composition:studio`, `test:frame-pipeline` WebGPU·GL 각각 두 월드 픽셀 차이 0. `rows-visible-package.log`에서 `npm run check && npm run package`, `rows-visible-asar.log`에서 Player 11월드 통과. `test:studio:source`의 `{rows-visible,rows-compact-gl,rows-visible-asar}/result.json`에서 각각 원문 선택 33건, 수정한 0.125 미터 표시, 워커 69개 생성·잔여 0과 오류 0을 확인했다.
- 다음은 `tests/composition-placement.test.ts`의 `placement-red.log`를 해결한다. 지면 표본을 두 관절 도달 목표로 변환하고 발의 로컬 축을 법선에 맞춘다. 경사면에서 속도별 높이와 길이, 실패 시 직전 프레임 보존을 독립 검증한다.

## 2026-12-20 KST · 검사 도구를 공개 선언으로 파생·교체·추적

- `158f2af` 뒤 `src/engine/inspection/{schema,index,spatial}.ts`, `scripts/{schema,core-package,inspect-game}`, `docs/schemas/inspector.schema.json`과 [검사 도구 가이드](../guides/tools/inspection.ko.md)를 추가했다. 헌법 3.9~3.12에 따라 기본 필드 도구도 `readout`과 `valueAt`으로 만들고, 지면은 같은 도구에 반경 한 행만 추가한다. `valuesOf<T>()`로 입력 타입에 맞는 선택자를 만들 수 있다. `plan.rows`의 입력 경로와 `plan.steps`의 원본·이전 경로로 편집 내역을 추적한다. 텍스트 읽기는 게임을 실행하지 않는다.
- `artifacts/engine/inspector-red.log`의 미구현에서 시작했다. `inspector-check.log`에서 타입·합성 698건·11월드 통과. `inspector-edits.log`에서 검사 도구 9건과 타입 통과. 두 행에 네 연산을 적용한 1,296개 조합의 최초 실패, 최종 순서와 원문 역참조를 별도 배열 구현으로 대조했다. 잘못된 값이나 접근자, 표시 크기 초과에서 부분 출력이 남지 않는지도 확인했다.
- `inspector-schema.log` 및 `inspector-iso.log`의 `npm run schema && npm run test:schemas`로 Go에서 43개 스키마와 유효 45·거부 66개를 확인했다. `inspector-guide.log`에서 문서 예제 2개, `inspector-consumer.log`에서 별도 9월드 트리의 `npm run test:consumer`로 설치한 TypeScript, CLI의 `--input`·`--inspector` 오류 파일과 원문 위치를 확인했다. 공유 패키지와 소비자 파일은 해당 변경만 분리했다.
- 다음은 Studio의 필드·지면 요약에서 같은 도구를 실행하고 다운로드·재적용·교체 내역과 실패 시 마지막 성공 결과 보존을 검증한다.

## 2026-12-20 KST · 지면 선언을 CLI와 언어 서버, Studio에서 검사

- `e8d592e` 뒤 `src/engine/{review,field/index,language/index}.ts`, `packages/cli/src/{core,review}.ts`, `src/studio/SourceInspector.tsx`에 `surface` 분류와 `surfaceSummarySchema`를 연결했다. 표본값 전체를 복제하지 않고 공간·범위·단위와 반경을 표시한다. [필드](../guides/world/field.ko.md)와 [언어 서버](../guides/tools/language-server.ko.md) 문서에 예시를 남겼다.
- `artifacts/engine/{slope-review-red,slope-cli-envelope-red}.log`의 분류 누락과 CLI 응답 거부를 재현했다. `slope-review-types.log`에서 타입, 언어 프로토콜 89건, 합성 692건, 11월드 통과. `slope-cli-ready.log`의 CLI 타입과 신규 계약 검사, `slope-review-isolated.log`의 별도 트리 9월드·언어·CLI, `slope-review-consumer.log`의 별도 설치 통과.
- `slope-studio.log`에서 정적 지면에 재생 시각을 보낸 검사 입력을 교정했다. `npm run test:studio:source`의 Chrome WebGPU·GL과 `npm run package` 이후 Studio 세 환경에서 반경 0.125 m 표시, 원문 선택 33회, 워커 64개 생성 후 잔여 0, 오류 0을 확인했다. `artifacts/engine/{slope-studio-static,slope-studio-gl,slope-release-asar}/result.json` 및 `slope-release-asar.log`의 패키지 Player도 확인했다.
- 다음은 헌법 3.9~3.12에 맞춰 필드·지면 검사 행을 공개 연산으로 구성하고 변경 출처와 실패한 선택 경로를 보존한다. `inspector-red.log`에 첫 재현을 기록했다.

## 2026-12-20 KST · 높이 필드에서 위치와 지면 법선 구하기

- `674d81f` 뒤 `src/engine/field/{surface,points,index}.ts`와 [필드 가이드](../guides/world/field.ko.md#지면-높이와-기울기를-함께-읽기), 스키마·배포·검사 스크립트를 갱신했다. `surface(field,radius)`는 기존 필드를 수평 축과 같은 단위의 높이로 사용한다. `src/engine/terrain.ts`의 양방향 차분에서 격자 끝의 표본 간 실제 거리를 반영했다. `readMany`는 높이와 XYZ 법선을 연속 배열로 반환한다. 형식이 잘못된 경우와 길이 단위·격자 관계가 잘못된 경우를 구분한다.
- `artifacts/engine/surface-field-red.log`의 미구현, `surface-field-one.log`에서 최소 표본 수 오류와 형상 오류를 구분하지 못한 테스트, `surface-schema.log`의 검증 파일 이름 충돌을 각각 수정했다. `surface-diff.log`에서 필드 26건과 `OUT=artifacts/engine/slope-reference npm run test:field:survey` 통과. R16 지형 6개, 구역 24개, 반경 36 m·0.1 m에서 835,584개 법선을 지형 원본으로 만든 두 벡터의 외적과 대조해 최대 차이 4.01×10⁻¹⁶ 미만. `slope-field-cli.log`에서 `node artifacts/engine/slope-reference/cli.mjs`로 6개 실측 지점도 Three.js와 비교했다.
- `surface-schema2.log`의 Go 검사 42개 스키마·유효 44·거부 63, 타입·합성 688·11월드 통과. `surface-guide.log`의 예제 6개, `slope-isolated.log`의 별도 트리 타입·스키마·26건·9월드와 `slope-consumer.log`의 임시 설치, `--point` JSON·YAML 및 잘못된 좌표 파일 위치 검사를 확인했다. 기존 월드 스키마와 소비자 테스트의 다른 변경은 유지했다.
- 다음은 `slope-review-red.log`와 `slope-cli-envelope-red.log`의 지면 검사 실패를 해결한다. 일반 필드와 지면의 요약을 같은 규격으로 화면에 배치하고, 실제 CLI·언어 서버·Studio에서 반경과 단위 오류 원문을 검증한다.

## 2026-12-20 KST · Studio에서 제약 원문과 도달 거리 확인

- `4e2be58`에 이어 `src/engine/review.ts`의 선택적 `traceConstraints`와 `language/links.ts`, `src/studio/{source-review,JointPlot,source-inspector.css}`, [가이드](../guides/presentation/animation.ko.md#손목과-목표-사이의-거리-확인하기)를 갱신했다. 기준 자세·기본 검사 응답은 보존했다. 작업 당시 변경된 [설계 헌법](../../rules/constitution/README.md) 전문 779행을 다시 확인했다. 신규 3.9–3.12는 기본 제공 기능과 도구를 같은 공개 규격으로 합성하고 탐색·편집하도록 요구한다. 진행 중인 별도 CLI·Editor 작업을 건드리지 않았다.
- `artifacts/engine/constraint-review-red.log`의 4건과 `rig-channel-red.log`의 누락된 채널 제안을 재현하고 수정했다. `constraint-lsp.log`의 언어 85건·타입·빌드, `constraint-recheck.log`의 합성 682건·11월드, `constraint-all.log`의 전체 1,100건 통과. 마지막 혼합 채널 회귀 검사는 개별 언어와 전체 모음에 포함했다. `constraint-guide.log`에서 예제 13개, `constraint-isolated.log`와 `constraint-consumer.log`에서 분리한 9월드·언어·패키지 설치와 CLI를 확인했다.
- `constraint-review-gpu/grip.png`에서 점선, 1 m 남음과 목표 원문 80행을 확인했다. `constraint-review-gl.log`, `constraint-package.log`, `constraint-release-asar.log`의 Studio 합성, 두 렌더러 프레임 복원, ASAR 및 Player 검사가 통과했다. [검증 범위](../roadmap/verified-engine.ko.md)를 갱신했다.
- 다음은 `src/engine/terrain.ts`의 양방향 높이 차분을 `Field`의 공개 합성 연산으로 만들고 평면과 원본 R16의 높이·법선으로 대조한다. 이어 사용자가 직접 조합·교체할 수 있는 목표 투영과 방향 정렬로 `footIK`를 구성한다. 기본 보정 선언과 검사 도구의 출처·변경 관계를 보존한다.

## 2026-12-20 KST · 두 마디 역운동학과 도달 정책

- `4f9fb35` 이후 `src/engine/animation/{rig,rigid,constraints,two-bone}.ts`에 `constrain(rig, reach(twoBone(...), target))`을 추가했다. 굽힘 방향은 선언 좌표계의 방향 벡터다. 길이와 부착물을 보존하고 의존 순서대로 해결한다. `reject`와 `clamp`의 차이, 기준 자세와 출력 버퍼의 확정 시점, `--trace` 사용법은 [애니메이션 가이드](../guides/presentation/animation.ko.md#두-마디-팔로-움직이는-손잡이-잡기)에 있다. `scripts/inspect-game.ts`와 `docs/schemas/rig.schema.json`을 갱신했다. 기존 요약과 자세 형식, 별도 CLI와 편집기 변경, 기존 월드 변경을 보존했다.
- `artifacts/engine/two-bone-red.log`에서 미구현을, `ik-matrix-red.log`에서 회전 후 완전 접힘·펼침 1,800건 중 281건 거부와 최대 상대 오차 6.05×10⁻⁸을 재현했다. 길이에 비례한 허용 오차 적용 후 거부 0건, 최대 1.72×10⁻¹⁵. `ik-atomic.log`의 `node --import tsx --test tests/composition-ik*.test.ts` 9건과 타입 검사를 통과했다. Three.js로 3,600프레임을 대조해 최대 위치 차이 2.14×10⁻¹⁴ m, 회전 기저 차이 2.79×10⁻¹³, 길이 오차 4.45×10⁻¹⁶ m 미만을 확인했다. 뒤쪽 제약이 실패할 때도 외부 버퍼가 유지된다.
- `ik-schema.log`의 스키마 41개·유효 43·거부 59·코어 빌드, `ik-doc.log`의 예제 10개, `ik-composition.log`의 합성 677건과 11월드, `ik-isolated.log`의 별도 트리 21건·타입·스키마·9월드, `ik-consumer.log`의 설치한 SDK·CLI·타입 검사가 통과했다. 마지막 버퍼 회귀 테스트는 합성 모음 뒤에 추가했다. `ik-bench.log`는 제약 없는 17관절 3,600프레임의 전후 네 차례 검사합이 같다. 부하에 따라 시간이 흔들려 속도 개선을 주장하지 않는다.
- 다음은 `tests/composition-constraint-review.test.ts`와 `constraint-review-red.log`의 실패 4건부터 처리한다. Studio와 언어 서버에서 목표 원문을 선택하고 제약의 남은 거리를 표시하되 기본 검사 응답은 유지한다. 이어 지면의 높이와 경사를 구해 발목을 보정한다.

## 2026-12-20 KST · Studio에서 자세와 관절 원문 확인

- `39fa678` 뒤 `src/engine/{diagnostics,authoring,review}.ts`에서 정확한 위치 `span`, 선언 순서의 관절 원문과 실행 자세를 연결했다. `language/{index,links}.ts`는 부모 순환과 채널 단위를 고려한다. `JointPlot.tsx`와 `SourceInspector.tsx`는 선택과 방향을 유지하며 이동·회전과 원문을 표시한다. [사용법](../guides/presentation/animation.ko.md#studio에서-보행-자세-확인하기)과 [언어 서버](../guides/tools/language-server.ko.md#관절에서-선언-위치로-이동하기)를 갱신했다.
- `artifacts/engine/rig-review-red.log`의 실패 7건, `rig-ui-red.log`의 관절 0개와 `rig-ui-first/rig-narrow.png`의 선택 행 이탈을 재현하고 수정했다. `rig-review-types.log`의 타입·언어 80건·빌드, `rig-review-composition.log`의 합성 669건·월드 11개, `rig-review-all.log`의 전체 1,086건이 통과했다. `rig-review-isolated.log`에서 별도 트리의 타입·언어·월드 9개와 `rig-review-consumer.log`에서 설치한 패키지의 언어 서버·타입·가이드·CLI를 확인했다.
- [검증 기록](../roadmap/verified-engine.ko.md)과 `rig-ui-resize`, `rig-review-gl`, `rig-review-asar`의 결과에 세 환경의 원문 선택 32건과 검사 워커 60개씩 종료를 기록했다. `rig-review-gl.log`에서 Studio 합성·Rime과 Romsdalen 프레임 복원 차이 0, `rig-review-package.log`와 `rig-review-asar.log`에서 ASAR·Player 11월드 통과. 다른 작업의 편집기, CLI와 월드 추가는 그대로 유지했다.
- 다음은 `src/meridian/main.ts`의 보폭 0.84 m·상하 이동 0.162 m와 `walker.ts` 치수를 참고해 두 마디 역운동학을 구현한다. 목표·관절 길이·굽힘 방향·부착물·도달 불가 정책을 수식 및 다른 수학 라이브러리로 대조하고, 실패 때 버퍼가 보존되어야 한다.

## 2026-12-20 KST · 클립·속도 혼합에서 관절 버퍼까지 직접 연결

- `813fe92`의 독립 소비자 재검사도 `artifacts/engine/skeleton-verified-consumer.log`에서 통과했다. 이어서 `src/engine/animation/{rig,clip,tree,skeleton,rigid}.ts`, [관절과 동작 예제](../guides/presentation/animation.ko.md#이동-속도에서-발끝까지-한-번에-계산하기), 스키마·검사기·SDK를 연결했다. `rig`는 재생 전에 각 기준점에서 실제 채널 위치·단위와 관절 사용처를 대조한다. `readInto`는 계획별로 소유한 두 배열에 최종 위치와 회전을 한 번에 쓴다. 이전 출력은 실패 후에도 유효하다.
- `rig-red.log`에서 미구현 API를 확인했다. `tests/composition-rig.test.ts`에서 역순·순간 이동·단위·잘못된 버퍼·산술 넘침을 검사하고 2,400프레임을 기존 두 단계와 대조했다. `rig-schema.log`의 타입 주석 위치는 `rig-check2.log`에서 수정 검증했다. 타입·합성 662건·월드 11개와 `rig-guide.log`의 문서 9개, `rig-consumer.log`의 설치·타입·CLI 및 `rig-isolated.log`의 별도 트리 스키마 41개·정상 42개·거부 53개·타입·관련 19건·월드 9개가 통과했다. `package.json`과 소비자 검사는 변경 부분만 포함했다.
- `npm run bench:rig`로 Apple M1 Max, Node 24.18.0에서 17관절·14채널·3,600프레임 전체를 대조한 뒤 정순·역순 측정했다. `rig-bench1.log`와 `rig-in-order.log`의 4회 실행에서 각 8개 표본의 중앙값 범위는 별도 호출 196.88~283.87 ms, `read` 86.63~101.32 ms, `readInto` 18.34~46.91 ms다. 부하 편차가 크며 렌더링은 포함하지 않는다. 기존 혼합 비교도 `rig-blend-original.log`와 `rig-bench1.log`에서 일치했다.
- 다음은 `rig-review-red.log`에서 실패한 정상 원문 탐색·검증·자세 미리보기 7건을 고치고, Studio에서 부모와 자식, 회전된 발끝을 확인한다. 언어 서버는 순환을 만들 부모를 제외하고 단위가 맞는 채널을 제안해야 한다.

## 2026-12-20 KST · 외부 자세 입력과 관절의 순방향 운동학

- `cace734` 뒤 `src/engine/animation/{joint,skeleton,rigid}.ts`에 [관절 계층](../guides/presentation/animation.ko.md)을 넣고 좌표계 이름과 길이는 공간 필드와 `space.ts`를 공유한다. 자식이 먼저 나와도 부모부터 실행하고, 클립이나 혼합 트리의 자세를 이름·단위로 받는다. 관절별 위치와 단위 쿼터니언은 이전 프레임을 바꾸지 않는다. 조각을 합칠 때 잘못된 버전이 소실된 사례와 외부 자세 파일이 루트로 표시된 사례를 `skeleton-parts-red.log`, `pose-source-red.log`에서 재현했다. 조립 전 검증과 `diagnostics.ts`의 입력 경로 변환으로 고쳤다.
- `artifacts/engine/skeleton-observed.log`에서 작업 중인 `src/meridian/walker.ts`의 다리 네 구간을 직접 관찰해 여섯 관절의 기준 위치와 대조했다. 최대 차이 1.39e-16 m. 장면은 변경하지 않았다. `node --import tsx --test tests/composition-skeleton*.test.ts`에서 Three.js 행렬과 2,400프레임의 보행 및 역순 512관절을 대조했다. 29,088개 관절의 최대 위치 차이 1.71e-13 m, 회전 기저 차이 3.04e-14 이내다. 발의 접지는 아직 보정하지 않는다.
- `skeleton-parts-fixed.log`에 Go 스키마 40개·정상 40건·거부 50건, `skeleton-guide.log`에 예제 8개, `pose-source-fixed.log`에 진단 47건을 기록했다. `skeleton-consumer.log`는 외부 설치·타입 검사·잘못된 YAML의 2행 31열을 확인했다. 조각 검증 보강 후 `skeleton-validation.log`에서 스키마 재생성·타입·합성 658건·월드 11개, `skeleton-isolated.log`에서 별도 트리의 스키마 일치·타입·20건·월드 9개를 확인했다. 동일 트리에서 최종 소비자 재검사 중이다. `tests/consumer.mjs`의 기존 월드 두 건과 다른 작업의 편집기·CLI 변경을 제외했다.
- 다음은 클립·혼합 트리와 관절 입력을 컴파일 시점에 연결한다. 잘못된 단위를 실행 전에 원본 위치로 돌려주고, 재사용하는 숫자 버퍼와 기존 두 단계 실행의 오차 및 실패 중 부분 쓰기를 검증한다.

## 2026-12-20 KST · 화면 회전, 오류 복구와 실제 피격 재생

- `80b2330` 뒤 [화면 바인딩](../guides/presentation/game-ui.ko.md#회전과-상태를-같은-프레임에서-읽기)과 `src/plugins/impact.ts`를 연결했다. `ui/bindings.ts`가 프레임·열을 먼저 읽고 `ui/index.ts`가 모두 성공했을 때만 표시를 갱신한다. `game-ui/react.tsx`는 장치가 실패해도 확정된 화면의 핸들을 보존한다. `game-ui/canvas.ts`에서 장식용 회전에만 동작 줄이기를 적용한다. 체력이 실제로 감소하면 게임의 재생 시계가 0부터 시작하고 UI 쪽 트랙이 이 시간을 읽는다.
- `artifacts/engine/ui-signal-red.log`의 미구현 4건과 `ui-host-red.log`의 첫 표시 누락·포커스 소실·부분 갱신 3건을 재현 후 수정했다. `ui-visual-free.log`에 UI 43건과 타입 검사, `ui-direction-schema.log`에 Go 39개 스키마, `ui-angular-engine.log`에 합성 648건·월드 11개, `ui-angular-all-final.log`에 전체 1,065건 통과를 기록했다. `ui-angular-installed.log`에서 설치한 SDK로 새 가이드도 실행했다.
- [검증 기록](../roadmap/verified-engine.ko.md)에 실제 피격·되감기·실패·교체 결과를 추가했다. `ui-direction-pipeline.log`에서 Studio·프레임 복원·날씨 19건과 Chrome WebGPU·WebGL, `ui-angular-package.log` 및 `ui-angular-asar.log`에서 패키징·Electron 실제 피격·날씨 11건과 기본 Player 11개 월드를 확인했다. `ui-angular-isolated.log`에서 별도 트리의 UI 스키마 일치·타입·20건·월드 9개를 대조했다. 소비자 파일은 추가분만 선택하고 다른 작업의 월드·CLI·편집기 변경은 보존했다.
- 다음은 `src/meridian/walker.ts`의 엉덩이·무릎·발목과 `docs/roadmap/motion.ko.md`의 보행 검증에 필요한 관절 계층을 구현한다. 속도에 따라 혼합한 각도와 길이를 조합해 전체 자세를 구하고 독립적인 행렬 계산 및 바닥 접촉과 대조한다. 기존 장면 파일 자체는 보존한다.

## 2026-12-20 KST · 표시기에서 같은 ECS 신호 읽기

- `dd411ca` 뒤 `signals/{observe,transform,index}.ts`에 [observeSignal](../guides/language/signals.ko.md#쓰기-없이-신호-읽기)을 추가했다. 출력 계약과 읽기 전용 수식을 연결하고 분기별로 중복되는 원본을 평가당 한 번만 읽는다. 표본을 유지할 상태가 필요한 `atTick`은 중첩 위치에서 거부한다. 복원된 게임이 연결 당시와 다른 단위를 공개하면 `observation.stale`에 원래 오류를 붙인다.
- `artifacts/engine/observation-signal-red.log`에서 미구현, `observation-host-red.log`에서 외부 객체 최상위만 고정하고 내부 단위를 변경한 뒤에도 성공하던 문제를 확인했다. `composition/plan.ts`가 검증한 계약만 재사용한다. `observation-host-fix.log`에서 관련 14건·타입·코어 빌드, `observation-guide.log`에서 예제 6개, `observation-engine.log`에서 합성 648건·월드 11개, `observation-installed.log`에서 외부 ESM 설치·타입·예제가 통과했다. 소비자 파일에서는 이번 API 검사만 분리했다.
- 다음은 `tests/ui-signal.test.tsx`의 `ui-signal-red.log` 실패 4건을 메모리·Canvas 모두에서 해결하고 `src/plugins/impact.ts`에서 체력이 내려간 시각을 0으로 삼는 동작을 연결한다. 표시 실패 뒤 이미 확정한 게임 명령이 다시 실행되어서는 안 된다.

## 2026-12-20 KST · 유효 값의 변화와 피격 시계

- `ff354b9` 뒤 [changed·increased·decreased](../guides/language/algebra.ko.md)를 추가했다. `composition/{dsl,fields,plan,simulation,continuation}.ts`는 관찰하는 이산 열의 전파 전후를 한 쌍으로 전달한다. 같은 단계의 상쇄와 초기화는 제외하고 `sequence`는 각 단계로 나눈다. 원자적 거부 시 연쇄된 재생·예약·출력을 함께 되돌린다. `language/links.ts`, 플러그인 접근 검사와 `animation/playhead.ts`에도 같은 참조를 사용한다.
- `artifacts/engine/transitions-red.log`의 미구현, `transitions-snapshot-red.log`의 뒤집힌 감소 기록 복원, `transitions-lsp-red.log`의 자동 완성 누락을 재현했다. `transitions-checked.log`에서 타입·합성 643건·언어 73건, `transitions-schema.log`에서 Go 스키마 대조, `transitions-all.log`에서 `npm test` 1,051건, `transitions-installed.log`에서 격리 설치한 SDK 검사가 통과했다. `transitions-bench.log`의 11개 월드와 `transitions-isolated.log`의 별도 체크아웃 9개도 통과했다.
- `transitions-abba.log`에서 변경 감지를 쓰지 않는 8,192개 입력을 구성당 40회씩 교차 측정했다. 64·1,024·4,096개 행의 중앙값은 2.117→1.962, 2.768→2.817, 6.316→6.247ms다. 편차가 커서 성능 개선으로 해석하지 않는다. 월드 스키마와 소비자 검사는 이번 변경만 분리했다.
- 다음은 `tests/composition-signal-observation.test.ts`의 `observation-signal-red.log`부터 이어 간다. 공개한 출력 신호를 상태 변경 없이 읽고 피격 시계로 조준점을 움직인다. 실제 Player에서 거부·고장 시 화상과 소리가 새로 시작되지 않아야 한다.

## 2026-12-20 KST · 다음 타이머와 실제 출력 검사

- `e6af825` 뒤 `composition/schedule.ts`·`simulation.ts`에 [timerQueue](../guides/language/time-and-data.ko.md#ecs-값으로-예약-시각-바꾸기)를 추가했다. 규칙마다 다음 예약 한 건을 실행 순서대로 반환한다. 대기 작업·입력·효과 만료는 `nextTick`으로 확인한다. `review.ts`와 `SourceInspector.tsx`에서 다음 마커 위치와 게임 시각을 구별하고 예약 시각 버튼으로 다시 실행한다. 최근 출력은 8개까지 보존한다.
- `artifacts/engine/timer-queue-red.log`의 5건이 `marker-review-first.log`에서 해결됐다. `marker-ui-types.log`의 타입 및 언어 도구 72건, `marker-queue-suite.log`의 합성 632건·월드 11개, `marker-queue-all.log`의 전체 1,040건, `marker-queue-installed.log`의 SDK 격리 설치 검사가 통과했다.
- `marker-ui`·`marker-ui-gl`·`marker-packed-asar`의 `arrival.png`·`result.json`에서 같은 예약을 선택하고 각각 워커 54개 실행 후 잔류 0개를 확인했다. `marker-studio-regression.log` 합성·프레임 검사와 `marker-package.log`·`marker-packed-asar.log`의 패키지 생성·Player 월드 11개 검사가 통과했다. [검증 기록](../roadmap/verified-engine.ko.md)을 갱신했다.
- 다음은 `tests/composition-transitions.test.ts`의 `changed` 미구현(`transitions-red.log`)부터 진행한다. 유효 값의 전후를 전달하고, 취소된 피해가 재생·출력·예약을 남기지 않도록 피격 플러그인까지 연결한다. 다른 작업의 CLI·편집기·월드 변경은 보존했다.

## 2026-12-20 KST · 재생 시계에 효과 선언하기

- `6471c4f`의 예약으로 [재생 마커](../guides/presentation/animation.ko.md#재생-위치에-효과-놓기)를 구현했다. `animation/{marker,playhead,track,index}.ts`와 `chrono/ticks.ts`, `composition/{dsl,frequency,library,schema}.ts`를 갱신했다. 마커는 같은 위치의 제어 명령보다 먼저 실행한다. 정지·탐색은 미래 예약을 다시 계산하고, 탐색으로 건너뛴 지점은 실행하지 않는다. 마커에 `wait`를 이미 걸었다면 시계를 멈춰도 이어진다. 직접 자기 시계를 고치는 효과와 소수 마이크로초는 원본에서 거부한다.
- `artifacts/engine/markers-red.log`에서 API 부재, `markers-origin-red.log`에서 기능 확장 뒤 JSON·YAML 오류가 `controls`를 가리키는 문제를 확인했다. 원문을 추적할 때 `library`가 입력 설정을 호출당 한 번 복사·동결해 `sourcePath`에 넘긴다. `domains/features.ts`와 `tests/composition-feature-source.test.ts`에서 시스템 앞에 신호 연결이 추가되는 경우와 작성자 데이터가 바뀌는 경우를 확인했다.
- `tests/composition-markers.test.ts`의 독립 BigInt 모델은 재생·탐색·정지 4,096단계, 위치 8개, 매 59번째 단계 저장과 복원을 대조한다. `markers-integration.log`에서 집중 54건·타입·합성 627건·월드 11개, `markers-schema.log`에서 스키마 39종에 정상 37건·거부 37건을 확인했다. `markers-guide.log` 애니메이션 문서 7개 예제와 `markers-installed.log` 설치 SDK의 `everlight-inspect` 마커 IR·출력·저장 검사 통과. 기존 월드 스키마와 소비자 검사의 추가 월드 둘은 보존했다.
- 다음은 타이머 목록을 읽기 전용 데이터로 공개하고 Studio에서 다음 마커 위치·예약 시각·실제 출력을 구별해 검사한다. 마커는 시계의 절대 위치에 한 번씩 배치한다. 개별 트랙의 반복과 왕복에는 자동 적용하지 않는다.

## 2026-12-20 KST · ECS의 예약 시각 교체와 취소

- `370825d` 이후 [예약 예제](../guides/language/time-and-data.ko.md#ecs-값으로-예약-시각-바꾸기)처럼 `when(deadline(ref('due')), …)`를 추가했다. `composition/{schema,dsl,plan,schedule,simulation,snapshot,failure-paths}.ts`와 플러그인 권한, 재생 제어 충돌, 스키마 13종을 갱신했다. 미래의 절대 마이크로초를 한 번 예약하고 원자적 쓰기가 실패하면 예약을 보존한다. 같은 틱의 아직 처리하지 않은 형제만 복원한다. `schedule.deadline`은 쓰기 실패 경로에 나타나며, `schedule.continuous`는 연속 시각 의존성을 컴파일 단계에서 막는다.
- `artifacts/engine/deadline-red.log`에서 API 부재, `deadline-focus-1.log`에서 구조 변경 뒤 다른 계획에 덮어쓰려는 테스트를 확인했다. `snapshot.plan` 거부를 검사하고 저장된 계획에서 복원하도록 수정했다. `tests/composition-deadline.test.ts`는 97개 행의 변경 4,096회와 독립 정렬 목록을 대조하고, 10만 건 실행 한도에서 재개, 같은 틱 실패·연속 열·효과 만료·대기·중첩 트랜잭션을 검사한다.
- `deadline-final.log`에서 타입·합성 617건·월드 11개·독립 스키마 39종, `deadline-all.log`의 `npm test` 1,025건, `deadline-installed.log`의 `npm run test:consumer`와 시간·데이터 문서 6개 예제가 통과했다. `deadline-isolated.log`에서 원래 인덱스와 엔진 변경으로 만든 9개 월드도 통과했다. 이 격리본의 월드 스키마로 기존 지형·추가 월드 변경을 분리했다. `primitive-pack-asar.log`는 이전 연산 오류 변경의 ASAR Studio와 Player 검사 통과 기록이다.
- Apple M1 Max·Node 24.18.0. `node tests/deadline-bench.mjs`에서 4,096개 행 중 하나의 예약을 2회 교체하고 바로 실행하는 과정을 8,192번 반복했다. 1 kHz 타이머를 함께 실행하고 전체 카운터와 남은 시각을 확인했다. 실행 순서를 교대해 각각 40개 표본을 얻었다. 매 단계 힙 전체를 검사할 때 중앙값 85.856 ms, 시각이 늦은 하위 트리를 건너뛸 때 9.940 ms(`deadline-mixed-abba.log`). `--alarms-only`는 113.867 ms와 21.650 ms(`deadline-abba.log`). 장치 부하가 달랐으므로 각 실험 내 비교로 한정한다. `deadline-composition.log`에 기존 명령 벤치마크도 남겼다.
- 다음은 재생 시계에 효과를 놓고 일시정지·재개·탐색·저장 직후의 경계에서 중복이나 누락이 없는지 검증한다.

## 2026-12-20 KST · 연산의 설정·인수 오류 위치와 외부 입력 검증

- `4ee9c6c` 뒤 `src/engine/composition/algebra.ts`에서 매개변수 한 개를 가리키는 실행 실패의 인수 번호를 `context.argument`로 공개한다. `diagnostics.ts`에서 원래 호출 경로와 상대 원인 경로를 유지하면서 실제 인수·설정값을 선택한다. `operation.options`의 설정 오류도 처음 200건과 남은 수를 보존한다. `tryBind`는 접근자·비공개 속성을 실행하기 전에 거부한다. [펌프 예제](../guides/language/algebra.ko.md#설정과-실행-단계에서-서로-다른-오류-다루기)와 `tests/composition-{feature-source,sample}.test.ts`, `tests/studio-source.mjs`를 갱신했다.
- `artifacts/engine/primitive-origin-red.log`의 7건은 하위 원인이 문서 전체를 선택했다. `primitive-options-red.log`에서는 214개 설정 위반 중 1개만 전달됐고 getter도 실행됐다. `primitive-options-fix.log` 집중 검사 75건·타입 검사, `primitive-all.log`의 `npm test` 1,010건, `primitive-integration.log`에서 합성 602건·월드 11개·`bench:composition`, `primitive-installed.log`의 격리 설치 검사 통과.
- `primitive-abba-{first,final,reverse}.log`에서 Apple M1 Max·Node 24.18.0의 256×256 필드 컴파일을 번갈아 각 10회 측정했다. 전체 트리를 재검사하면 최초 기준 22.58 ms와 수정본 31.68 ms였다. 컴파일러가 데이터 형식을 검사한 뒤 연산 스키마만 읽도록 바꾼 새 측정은 기준 22.27 ms와 수정본 22.68 ms였다. `node tests/primitive-options-bench.mjs`의 같은 선언에서 외부 바인더 33.48 ms와 내부 23.20 ms(`primitive-options-bench.log`). 동일 표본 검증을 포함한 로컬 관측값이다.
- `primitive-studio.log`에서 Studio 합성·프레임 파이프라인과 WebGPU·WebGL 원문 검사 통과. `primitive-studio`·`primitive-gl`의 `weight.playhead.json.png`와 `result.json`에 잘못된 세 번째 인수 선택과 워커 각 50회 실행 후 0개 잔류를 남겼다. 다른 CLI·월드 변경은 보존했다.
- 다음은 패키징한 Studio·Player를 확인하고 마이크로초 시각을 정하는 동적 타이머를 구현하는 일이다. 멈춤·탐색으로 재예약하거나 같은 시각에 실패 후 복원해도 애니메이션 효과가 중복되지 않아야 한다.

## 2026-12-20 KST · 등록 이름이 바뀐 재생 시계의 필드 완성과 원문 이동

- `399f258` 뒤 `src/engine/domains/features.ts`에서 재생 시계 옵션 스키마에 `x-everlight-kind`를 담았다. `src/engine/language/{index,links}.ts`가 카탈로그에서 등록 이름과 선언 종류를 매핑해 `compose`의 탐색 필드를 완성한다. 같은 이름을 가진 임의 기능이나 연산의 비공개 옵션으로 범위를 넓히지 않는다. [언어 서버](../guides/tools/language-server.ko.md)에 반영했다.
- `tests/composition-playhead-review.test.ts`의 별칭과 동명 기능 실험은 `artifacts/engine/feature-playhead-names-red.log`에서 두 형식 모두 후보가 비어 있었다. 수정 후 등록 함수를 실행하지 않고 해당 이벤트의 필드만 찾았다. `feature-link-language.log`에서 `tests/language-protocol.mjs` 포함 언어 검사 68건, 타입 검사 통과. `npm run test:studio:source`의 `feature-source-studio/misplaced.scenario.json.png`에서 제어기를 삽입한 시나리오의 199행 24열 `otherTime`을 CLI와 같이 선택했다. 49개 워커가 모두 종료했다. 이 변경 뒤 ASAR 및 설치 검사는 다음 통합 때 실행한다.
- 다음은 등록한 산술 연산의 오류 원인에 저장된 상대 경로를 검사하는 것이다. 바깥쪽 연산과 하위 인수 위치를 분리하고 JSON과 YAML에서 실제 선택 범위를 검증한다.

## 2026-12-20 KST · 배포용 실행 경로를 유지하면서 기능 옵션까지 오류 위치 추적

- `0d62df4`에서 `defineFeature`와 `defineFeatureResult`에 선택적인 `sourcePath(path, part)`를 추가했다. `src/engine/composition/{assembly,dsl,library}.ts`에서 조각 내부의 번호와 소속을 기록하고 `scenario.ts`에서 조회로 늘어난 행과 신호 제어기 삽입을 반영한다. `plugins/{schema,access}`의 권한 검사도 이 함수를 유지한다. `animation/playhead`와 `domains/{features,motion}`, `diagnostics.ts`·`origin.ts`, Studio·LSP에 연결했다. [점포 두 곳의 예제](../guides/language/algebra.ko.md#합성한-기능의-옵션으로-이동하기)를 실행했다.
- `artifacts/engine/feature-source-red.log`의 8건은 모두 `options`에서 위치가 끊겼다. `feature-origin-fault-red.log`와 `feature-origin-link-red.log`에서는 위치 함수가 던진 예외가 원래 거부와 컴파일 실패를 가렸다. 이제 `source.invalidProjection`을 부가 정보로 남기고 원래 오류를 보존한다. `feature-clock-red.log`에서 주기 충돌을 중력으로 오인하던 진단을 수정했다. `tests/composition-feature-source.test.ts` 12건과 타입 검사 통과(`feature-source-clocks.log`). JSON·YAML, 플러그인, 쿼리 행, 교체와 복수 조각, 추적 전후 및 배포본 오류 동등성을 검증했다.
- `feature-source-regression.log` 합성 592건·언어 66건·월드 11개·코어 빌드 통과(마지막 주기 검사 2건 추가 전). `feature-map-installed.log`의 `npm_config_offline=true npm run test:consumer`가 설치 패키지의 타입과 예제, 합성한 시계의 입력 필드 원문을 검증했다. `tests/consumer.mjs`의 이번 검사만 분리하고 다른 CLI와 월드 작업은 보존했다.
- 다음은 `playhead`를 다른 이름으로 등록한 경우에도 편집기에서 이벤트 필드만 제안하고, 무관한 기능의 옵션을 실행하지 않는지 검사하는 일이다.

## 2026-12-20 KST · 재생 시계의 선언 검사와 미리보기

- `bbe0e54`의 재생 시계를 `src/engine/review.ts`, `language/{index,links}.ts`와 `src/studio/SourceInspector.tsx`에 연결했다. 정적으로는 시간 진행 없이 시계 ID와 명령 수를 반환한다. 실행한 뒤에만 `state.position`(정수 µs)과 `state.playing`을 읽는다. 탐색 식에서 같은 이벤트의 필드를 완성하고 그 원문으로 이동한다. [Studio](../guides/presentation/animation.ko.md#studio에서-구간-탐색하기)와 [언어 서버](../guides/tools/language-server.ko.md)에 사용법을 적었다.
- `tests/composition-playhead-review.test.ts`의 JSON·YAML 6건 실패는 `artifacts/engine/head-review-red.log`에 있다. 새 통신 검사의 중복 지역 변수도 수정했다. `head-language-fixed.log`에 `tests/language-protocol.mjs`를 포함한 언어 66건과 타입 검사 통과를 기록했다. `tests/studio-source.mjs`가 게임 0.5초와 재생 위치 0.25초를 구별하고 잘못된 탐색 필드를 CLI와 대조한다.
- `npm run test:studio:source`와 `npm run package` 뒤 ASAR 검사 통과. `head-studio`·`head-asar` 각각 `playhead.png`와 `result.json`에서 48개 워커 중 0개 남음, 화면 오류 없음. ASAR Studio를 닫는 데 약 90초 걸렸고 강제 종료 없이 끝났다. `head-asar.log`에 Player의 11개 월드·탐색·파일 열기·오류 복구 통과. 다른 CLI·데스크톱·월드 변경은 보존했다.
- 다음은 `compose` 안에서 생성한 엔티티가 신호 제어기 추가로 밀려도 탐색 위치 식의 하위 필드까지 추적하는 것이다. 단독 선언, 시나리오와 플러그인에서 같은 오류 위치를 대조한다.

## 2026-12-20 KST · 게임 전체를 멈추지 않고 동작별로 시간을 제어하는 재생 시계

- `44e3123` 뒤 `src/engine/animation/playhead.ts`에서 선언 합성과 `Result`를 지원한다. `playWhen`·`pauseWhen`·`resumeWhen`·`stopWhen`·`seekWhen`이 일반 ECS 규칙으로 변환된다. `gameTick` 기준 시작 시각과 누적 위치, 재생 여부만 기록한다. `durationTicks`는 잘못된 탐색을 `time.duration`으로 거부한다. `domains/features.ts`·[사용 예](../guides/presentation/animation.ko.md#동작-하나만-멈추고-이어서-재생하기)·`scripts/{schema,core-package,inspect-game}`과 코어에 포함했다.
- `artifacts/engine/playhead-clocks-red.log`에서 `frequency(2)`와 0.5초 주기가 각각 실행된 문제를 재현했다. 정수 마이크로초 주기의 기약 분수가 같으면 `animation.controlConflict`로 거부한다. `tests/composition-playhead.test.ts`에서 JSON과 YAML 각각 4,096회 탐색·재생·정지를 정수 모델과 비교하고 네 번 복원했다. 시나리오와 배포용 게임은 승강대 바닥 높이가 9개 시점에서 일치했다. 원래 재생 중이던 시계에 음수 탐색을 전달해도 원점과 위치가 유지된다.
- `playhead-suite.log`에서 CLI 카탈로그 항목 누락으로 1건 실패했다. `tests/composition-replay.test.ts`에서 새 이름과 위치까지 검사해 `playhead-catalog.log` 합성 576건 통과. 뒤이어 도입한 편집기 테스트 6건은 먼저 실패했고 `head-language-fixed.log`에서 언어 검사 66건과 `npm run check`가 통과했다. `playhead-schema.log`의 `npm run schema`, `test:schemas`(39종, 수용·거부 각 34건), `worlds:check` 11개, `playhead-guide.log` 예제 6개 통과. `playhead-installed.log`에서 `npm_config_offline=true npm run test:consumer`로 설치한 패키지의 타입, CLI 재생과 새 스키마를 검증했다. 편집기 통합 전 빌드다.
- 기존 월드·패키지·다른 CLI 변경은 보존하고 `tests/consumer.mjs`의 시계 검사 부분만 분리했다. 다음은 `reviewer`·언어 서버·Studio에서 탐색 입력의 원본 필드와 정지된 위치가 일치하는지 검증하고 기록하는 일이다.

## 2026-12-20 KST · 초 단위에서 겹치는 실행 시각과 실패한 방 저장 수정

- `51865e6` 뒤 `src/engine/chrono/ticks.ts`와 `composition/{schema,dsl,calculation,plan,input,simulation,snapshot,observation,recording,frame}.ts`, `plugins/access.ts`에서 `gameTick()`과 `run.tick`으로 정수 마이크로초를 읽는다. `advanceToTick`과 `tryAdvanceToTick`, [수식과 재생](../guides/language/algebra.ko.md#정수-시각으로-두-사건의-간격-재기), [서버와 저장 방](../guides/gameplay/network.ko.md)에 연결했다. `network/{server,room}.ts`에서 호스트 거부가 상태나 출력에 영향을 주지 않을 때 저장하지 않는다. 원격 거부의 수신증과 실제로 소비한 예약은 저장한다.
- `artifacts/engine/clock-roundtrip-red.log`에서 9007112854740989와 9007112854740990이 같은 초로 변환됐다. `tick-precision-first.log`에서 `wait`의 기존 1 ms 하한을 확인하고 1,001 µs 예약의 마지막 1 µs에 복원했다. `tick-revisions-red.log`에서 변경 없는 거부 3건에 쓰기 3건이 더 생겼고 `tick-invalid-port-red.log`에서는 문자열 시각을 허용했다. `tests/composition-{game-time,network-room}.test.ts`가 상한 직전 연속 4,096틱, 타이머·입력·부분 확정·수신증·저장 복구를 검증한다.
- `tick-hardening.log` 타입·코어·합성 567건, `tick-all.log` 전체 975건, `tick-network.log` 44건, `tick-network-browser.log` WebSocket·WebRTC·IndexedDB, `tick-results.log` 11개 월드 검증을 통과했다. `tick-consumer.log`는 설치 SDK와 문서 예제 통과이며 마지막 외부 관측 포트 타입 보강 전의 패키지다. `clock-micros-isolated.log`에서 별도 체크아웃의 스키마 38개·정상/오류 각 32건과 월드를 확인했다. `tick-isolated-final.log`에 최신 포트 보강 포함 17건과 타입을 남겼다. `docs/schemas/world.schema.json`에는 별도 생성한 13줄만 담고 기존 변경을 보존했다.
- `tick-baseline.log`와 `tick-results.log`에서 이벤트 벤치마크의 편차가 컸다. `tick-abba.log`는 이전 커밋과 현재를 교차로 50회씩 측정했다. 4,096개체의 8,192회 이벤트 처리 시간은 각각 2.44~182.03 ms와 2.79~166.01 ms였다. 두 집단의 분산이 커 속도 변화는 판단하지 않는다.
- 다음은 `tests/composition-playhead.test.ts`의 `playhead-red.log`로 시작한 독립 재생 시계다. 4,096번의 명령과 복원, 접촉 에지의 신호 출력을 대조한다.

## 2026-12-20 KST · 고정 시각에서 속도별 자세 비교

- `c1b9672` 뒤 `src/engine/animation/{profile,tree,blend,index}.ts`의 `preview`로 해석한 단위와 채널별 값만 복사한다. `review.ts`·`language/{links,index}.ts`에서 첫 클립의 채널을 제안하고 정의로 이동한다. `src/studio/{SourceInspector,SourceCurve,BlendPlot,TrackPlot}.tsx`와 `source-inspector.css`에서 탐색 중 새 작업자를 만들지 않는다. [애니메이션](../guides/presentation/animation.ko.md)과 [언어 도구](../guides/tools/language-server.ko.md), [검증 기록](../roadmap/verified-engine.ko.md)을 갱신했다.
- `tests/composition-animation-review.test.ts`·`tests/language-protocol.mjs`·`tests/studio-source.mjs`에 회귀 검사를 추가했다. `artifacts/engine/tree-review-first.log`의 언어 서버 진단 누락과 `tree-review-checked.log`의 테스트 변수명 충돌을 수정했다. `tree-studio.log`의 별칭 입력은 스키마 전에 차단돼 중복 속도를 가진 두 개의 독립 클립으로 검사한다. `tree-studio-axis/blend-narrow.png`에서 아래로 밀리던 채널 버튼을 `tree-studio-fit/blend-narrow.png`에 그래프와 함께 표시했다.
- `tree-review-protocol.log` 언어 도구 60건, `tree-ui-type.log` 타입·코어·11개 월드, `tree-full.log` 전체 968건, `tree-release.log` 패키징·합성 560건, `tree-review-sdk.log` 설치 소비자 통과. `tree-studio-fit.log` Studio 원문과 합성 편집·WebGPU·WebGL 2, `tree-asar.log` 패키징한 Studio와 Player 통과. `tree-studio-fit/result.json`은 CLI 진단 25건과 일치, 작업자 46개 시작·잔류 0개다.
- 다음은 애니메이션의 독립 시각이다. 재생·정지·재개·탐색을 선언하고 ECS 생성·스냅샷 복원과 독립 정수 시계의 결과가 같은지 검증한다. 외부 게임 코드는 수정하지 않는다.

## 2026-12-20 KST · 여러 클립을 속도 축 하나로 합성

- `bb8ff93` 이후 `src/engine/animation/{tree,blend,clip,index}.ts`와 `signals/{schema,transform}.ts`, `composition/algebra.ts`, `language/links.ts`에 단위가 있는 `blendAt`·`blendTree`와 `animation.blend` 연산을 추가했다. 채널 이름·단위를 검사하고 최초 클립 순서로 출력한다. 비교에 쓰는 축과 트랙 시간은 독립적인 스칼라 입력이고 시계가 같아야 한다. `scripts/{schema.mjs,core-package.mjs,inspect-game.ts}`, [사용 예제](../guides/presentation/animation.ko.md), 스키마 4개와 `tests/{consumer,schema-contracts}.mjs`를 갱신했다. 공유 파일의 다른 변경과 `docs/schemas/world.schema.json`은 제외한다.
- `artifacts/engine/tree-size-red.log`에서 정확히 걷기 속도에 도달하면 채널 순서가 바뀌고 합성 단계 한도를 넘던 문제를 재현했다. `tests/composition-blend-tree.test.ts`는 JSON·YAML 각각 512틱의 독립 수식과 ECS 복구·오류 위치·배포된 IR 변조를 검사한다. 128개 기준점도 채널당 한 호출이다. `tree-contracts.log`에 스키마 38개와 정상·오류 각 31건, `tree-checked.log`에 11개 월드, `tree-closed.log`에 타입·합성 554건, `tree-guide.log`에 문서 예제 5개, `tree-portable.log`에 별도 설치 SDK·검사기 통과를 남겼다. 잘못된 NaN 입력은 스키마가 먼저 거부해 `schema.invalid`와 `driver.value`를 검사한다.
- `npm run bench:animation`은 8개 기준점·4개 채널·3,600틱의 모든 결과를 기존 합성과 비교한다. `tree-linked-types.log`에서 M1 Max, Node 24.18, 예열 후 ABBA 순으로 각 8회 측정했다. 이 입력에서 한 틱의 효과 64→12개, 실행 중앙값 38.108→5.653 ms였다. `npm run bench:composition`의 별도 기준선·실행은 `tree-bench-before.log`와 `tree-linked-types.log`에 있다.
- 다음은 Studio와 언어 서버의 블렌드 트리 지원이다. `tree-review-red.log`에서 현재 미지원인 원문 진단·채널 탐색·자세 미리보기 5개를 먼저 실패시켰다. 시각을 고정하고 축을 옮길 때 선언을 다시 컴파일하지 않고 같은 자세를 얻어야 한다.

## 2026-12-20 KST · 경계값에서 거부되던 속도 변환 수정

- `a6c5953` 뒤 `src/engine/units/{catalog,index}.ts`와 `signals/transform.ts`에서 측정식·신호 구간·실행기가 같은 환산 비율과 연산 순서를 쓰게 했다. 기준 속도는 km/h이고 m/s와의 비율은 3.6이다. 더 큰 눈금으로 바꿀 때는 비율로 직접 나눈다. [단위 문서](../guides/language/units.ko.md)에 기존 산술 명령과 다시 컴파일한 선언의 반올림 차이를 기록했다.
- `tests/composition-{units,signals}.test.ts`와 `artifacts/engine/speed-red.log`에 1 m/s가 3.5999999999999996 km/h로 나오고, 10.8 km/h 상한이 3 m/s 포트에서 거부되며, 1.5 m/s 자세가 한 단계 달라지는 세 실패를 남겼다. `speed-common.log`에서 세 건을 포함한 63건, `speed-core.log` 타입·코어·11개 월드, `speed-parity.log` 26건과 타입 통과. 11종 변환×8개 입력에 대해 측정식·신호와 실행값을 대조했다. 10.800000000000002 km/h는 여전히 거부한다.
- 다음은 구현 중인 `animation/tree.ts`의 3개 이상 클립을 속도 축에 연결하는 작업이다. 키와 키 사이·범위 밖에서 채널 순서가 달라도 같은 자세를 읽고, 구간 수가 늘어날 때 신호 연결 비용을 잰다.

## 2026-12-20 KST · 속도에 따라 두 자세를 혼합하는 신호

- `a3bbf85` 뒤 `src/engine/interval.ts`·`animation/curve.ts`·`composition/{algebra,index}.ts`에 0~1 사이를 다루는 `math.blend`를 추가했다. 기존 `math.interpolate`와 `animation.sample` 계산 순서는 보존했다. `signals/{schema,transform}.ts`에 `clamp`·`blend`, `language/links.ts`에 두 추가 신호의 원본 이동, `signals`·`scenario`·`intent`에 재귀 선언 스키마를 추가했다. [사용법](../guides/language/signals.ko.md#속도에-따라-걷기와-달리기-섞기)과 [산술 연산](../guides/language/algebra.ko.md)을 갱신했다.
- `tests/composition-blend.test.ts`와 `artifacts/engine/blend-red.log`에서 함수 누락을 재현했다. `blend-formula.log`에서 4,097개 정수 산술 비교, 이벤트 거부와 복구, 240틱×두 형식의 채널 두 개, 잘못된 입력에서 자세 유지와 다음 틱 복구를 확인했다. `blend-live.log` 합성 545건·언어 54건·11개 월드, `blend-build.log` Go 스키마 37개·수락 29건·거부 27건 통과. `blend-schema.log`의 타입 선언 내보내기 실패를 재귀 인터페이스로 해결했다. `blend-dts-{before,after}.log`에서 172개 공개 타입 선언의 합계 3,001,498→1,808,119바이트, `scenario.d.ts` 634,455→111,804바이트. 이 측정은 파일 크기다. `blend-export.log`에서 새 타입·스키마·언어 54건·연결 36건, `blend-portable.log` 설치본의 잘못된 단위와 시계 거부·CLI 0.5초에 발 높이 0.2 m 통과. `tests/consumer.mjs` 기존 월드 변경은 분리했다.
- 다음은 대기·걷기·달리기 전환이다. `tree-first.log`에서 10.8 km/h를 3.0000000000000004 m/s로 변환해 1.5 m/s에서 발 높이가 0.06249999999999999 m가 된다. 측정식·신호에서 같은 변환이 사용되는지 확인하고 3 m/s에서 키가 정확히 선택되는지 재검사한다.

## 2026-12-20 KST · 클립의 시각·단위와 채널 오류를 도구에서 확인

- `b63221b` 뒤 `src/engine/{review,language/index}.ts`, `src/studio/SourceInspector.tsx`에서 클립 정적 진단과 시각별 자세 조회를 연결했다. [애니메이션](../guides/presentation/animation.ko.md)과 [언어 서버](../guides/tools/language-server.ko.md)에 사용법을 추가했다. `tests/{composition-animation-review.test.ts,language-protocol.mjs,studio-source.mjs}`에서 중복 이름·키 시각 선택과 수정 후 진단 제거를 검사한다.
- `artifacts/engine/clip-review-red.log`의 일반 스키마 오진 4건에서 `clip-review.log`의 9건 통과로 바뀌었다. `clip-language.log` 타입과 28건, `clip-compilation.log` 언어 서버 54건·전체 947건, `clip-server-install.log` 설치본 통과. `clip-studio/clip.png`에서 0.5초 높이 4 m와 각도 −5°를 확인했다. `clip-studio.log`에서 24개 오류의 CLI 원문 일치, 44개 작업자 종료, 합성 편집기와 두 백엔드의 프레임 복구 검사 통과. `clip-release.log` 패키징, `clip-asar.log` Electron Studio와 Player 11개 월드·잘못된 파일 복구 통과.
- 다음은 속도로 걷기와 달리기의 발 높이와 각도를 섞는 공통 신호 연산이다. `1e16`에서 `−1`까지 가중치 `1−2⁻⁵³`을 적용하는 입력에서 기존 `math.interpolate`는 2를 반환한다. 이전 게임을 재생할 때 계산 결과를 유지하면서 새 연산을 정수 산술 기준과 대조한다.

## 2026-12-20 KST · 여러 트랙으로 구성한 자세와 채널별 신호

- `ed1957e` 뒤 `src/engine/animation/{clip,index,track}.ts`에 `clip`·`channel`·`clipResult`·`compileClipResult`를 추가했다. 채널별 길이, 단위, 순서와 재생 조건을 유지한 채 시각을 한 번만 반올림한다. `signals`로 선택한 출력을 기존 포트에 연결한다. `scripts/{schema.mjs,core-package.mjs,inspect-game.ts}`에서 [스키마](../schemas/clip.schema.json)와 [발 높이·관절 회전 예제](../guides/presentation/animation.ko.md#발-높이와-관절-각도를-함께-읽기)를 배포한다.
- `tests/composition-clip.test.ts`는 `artifacts/engine/clip-red.log`에 미구현 채널을 확인하고, `clip-first.log`에서 15건 통과했다. 독립 트랙 4개×513시각×세 형식의 값을 대조하고, 시계별 연결, 저장·복구, 오류 경로를 검사했다. `clip-schema.log` 타입·코어 빌드 및 Go 검사기 37개·수락 28·거부 24건, `clip-live.log` 합성 535건과 11개 월드, `clip-apply.log` 가이드 4개, `clip-install.log` 설치본의 채널별 타입·CLI 250 ms에서 발 높이 0.16 m와 회전 5° 확인. `tests/consumer.mjs`는 관련 단락만 추가했다.
- 다음은 Studio에서 같은 시각의 모든 채널과 단위를 확인하고 채널 중복·키 시각을 CLI와 언어 서버가 같은 경로로 표시하도록 한다.

## 2026-12-20 KST · 트랙을 신호로 연결해 물리 입력 제어

- `1778d48` 뒤 `src/engine/signals/{schema,transform}.ts`·`animation/track.ts`에 `animate(track, time)`을 추가했다. 스칼라 초를 받고 시계를 보존한다. 모든 키의 범위로 입력을 검사하며, 스키마는 `signals`·`scenario`·`intent` 3종을 갱신했다. [움직이는 바닥](../guides/presentation/animation.ko.md#움직이는-바닥과-물체-연결하기)과 [변환](../guides/language/signals.ko.md)에 설치본 예제를 넣었다.
- `tests/composition-animated-signal.test.ts`는 `artifacts/engine/animate-red.log`에서 내보내기 누락을 재현했다. `animate-first.log`의 음량 페이지와 YAML 별칭을 확인해 `inputs`와 엔진 작성기를 사용했다. 5건에서 4 Hz의 승강대와 낙하체, PCM 진폭을 키 위치로 지정한 중력, 두 트랙의 시간 역전, 잘못된 시간 경로와 복원 검증. `animate-schema.log`에서 타입, 코어 빌드와 Go 검사기 36개 스키마·수락 27·거부 22건. `animate-scoped.log`에서 독립 변경분의 타입·9개 월드·합성 511건, 재생성한 스키마 3개와 기준 월드의 바이트 일치 확인. `animate-live.log`에서 11개 월드와 합성 531건, `animate-guide.log` 가이드 7개, `animate-install.log` 설치한 CLI의 1.25초 바닥 3.375 m, 물체 3.75 m 확인. `tests/consumer.mjs`는 신규 타입 검사와 CLI만 분리하고 기존 월드 검사를 보존했다.
- 다음은 `src/meridian/light.wgsl`에서 보폭·발 높이·자세를 함께 읽는 요구를 여러 단위의 트랙으로 표현한다. 한 시각에서 독립 트랙과 결과가 같고, 클립을 재합성한 뒤 개별 채널을 시계에 연결할 수 있어야 한다.

## 2026-12-20 KST · 트랙을 원문으로 추적하고 Studio에서 탐색

- `7c16b85` 뒤 `src/engine/animation/{curve,track,index}.ts`에 실행기와 검사기가 함께 쓰는 보간식과 직렬화 가능한 검사용 열을 추가했다. `review.ts`·`language/index.ts`·`src/studio/{SourceInspector,TrackPlot}.tsx`와 CSS, [트랙 안내](../guides/presentation/animation.ko.md)·[언어 서버 안내](../guides/tools/language-server.ko.md)와 [검증 기록](../roadmap/verified-engine.ko.md)을 갱신했다. 시각을 탐색할 때 계산을 의뢰하는 작업자를 추가로 생성하지 않는다.
- `artifacts/engine/track-review-red.log`에 미구현 미리보기 5건, `track-lsp-filter.log`에 `tests/composition-animation-review.test.ts`와 `tests/language-protocol.mjs` 등 50건 통과를 남겼다. `track-studio/track-narrow.png`에서 390px 화면의 끝 눈금이 잘려 CSS를 고치고 `tests/studio-source.mjs`에 경계 검사를 추가했다. `track-display/track-narrow.png`에서 수정 결과를 확인했다.
- `track-integration.log` 타입·합성 526건·11개 월드·전체 934건, `track-display-install.log` 설치본, `track-display.log` Studio·합성 편집기·프레임, `track-gl.log` WebGL 2 Studio, `track-release.log` 패키징, `track-asar.log` Electron Studio와 Player 통과. Studio 원문 진단 23개를 CLI와 대조하고 작업자가 모두 종료됨을 확인했다. 동시 작업 중인 `packages/cli` 변경은 별도다.
- 다음은 트랙을 입력 시각 신호와 합성한다. 물리 시계에서 움직이는 바닥 높이와 음량에 따른 중력을 읽고, 단위와 시계 오류를 원래 입력까지 추적한다.

## 2026-12-20 KST · 단위가 있는 키프레임 트랙과 공통 시각 샘플링

- `52a7cba` 뒤 `src/engine/animation/{track,index}.ts`와 `composition/algebra.ts`에 `track` 합성, 3개 재생 모드, 3개 구간 보간, 시간·단위 검증, 열 기반 이진 탐색과 `animation.sample`을 추가했다. 측정식은 링크할 때 한 번 계산하고 키 시각은 정수 마이크로초다. 실행 상태에 마지막 조회 위치를 보관하지 않는다. `scripts/{schema.mjs,core-package.mjs,inspect-game.ts}`에서 [독립 선언](../schemas/track.schema.json)·[사용법](../guides/presentation/animation.ko.md)·`--at`와 `--ir`을 제공한다. `package.json`·`tests/consumer.mjs`는 해당 기능만 분리했다.
- `artifacts/engine/animation-red.log`에는 공개 모듈이 없었다. `tests/composition-animation.test.ts`의 `animation-oracle.log`에서 513개 불균일 키를 8,192개 시각과 3개 재생 모드로 조회해 BigInt와 선형 탐색으로 대조했다. 착지 이후 나이 계산·스냅샷·오류 경로·극값 포함 6건 통과. `animation-public.log`에서 타입·스키마·합성 520건·월드 11개 통과. `animation-schemas.log` Go 검사기 36개 스키마, 26건 수락과 20건 거부. `animation-clean.log`에서 독립 스키마 재생성 비교, 타입·기존 월드 9개·집중 26건, `animation-install.log`에서 설치본의 타입·가이드·CLI 250 ms에 0.625 m 조회가 통과했다.
- 다음은 `reviewer`, 언어 서버와 Studio의 트랙 검사다. 물리 제약이나 트랙 식을 중복 실행하지 않으면서 시각을 직접 탐색하고 잘못된 키를 원문으로 추적한다.

## 2026-12-20 KST · 반응을 깨우는 입력과 순간에 읽는 값의 구분

- `a4f716c` 뒤 `src/engine/composition/plan.ts`는 조건 진입에 필요한 `watches`와 전체 `reads`를 구분한다. 실행 순서는 모든 읽기·쓰기로 계산하면서 조건 갱신과 원자적 복원·간접 실패는 조건의 실제 의존성으로 분석한다. `gameTime()`은 `$time`에서 마이크로초 정밀도의 경과 초를 읽는다. `{calculation,dsl,schema}.ts`, `plugins/access.ts`와 생성 스키마 13개, [대수](../guides/language/algebra.ko.md)에 반영했다. `world.schema.json`은 독립 실행에서 생성한 13행만 커밋한다.
- `artifacts/engine/watch-red.log`에는 순간의 파형을 읽는 효과가 거부되고, 무관한 입력이 난수·대기의 원자성 제약이나 나눗셈 실패 경로를 물려받는 실패 3건이 있다. `watch-focused.log`에서 40건 통과. `clock-source-red.log` 뒤 `tests/composition-game-time.test.ts`와 `tests/composition-watch.test.ts`에서 전진 간격·대기와 재개·복원·역할을 확인했다. `watch-proof.log`의 타입과 합성 515건, `watch-install.log`의 설치본과 문서 예제, `clock-checked.log`의 월드 11개·Go 스키마 35개 검증(24개 수락·17개 거부)이 통과했다. `clock-isolated.log`는 독립 복사본에서 스키마 12개 일치·타입·월드 9개·집중 검사 17건을 확인했다.
- `npm run bench:composition`의 4,096개 행 측정은 `pre-watch-bench.log`와 `clock-source.log`에서 중앙값 3.58와 2.31 ms다. 이 벤치는 조건 규칙이 없어 효과 크기를 추정하지 않는다. 별도 `node artifacts/engine/watch-counts.mjs`는 처음 256개 선언이 행당 128개 상한으로 거부돼 120개로 측정했다. 1,024회 효과 입력만 바꾼 ABBA 순서, 준비 2회 제외 각 10회 중앙값 8.27와 0.25 ms, 조건 평가 122,880회와 0회. 실제 진입 시 양쪽 모두 최신 값 1,024로 120개 출력이 일치했다. 호출 수는 테스트로 고정했다.
- 다음은 `tests/composition-animation.test.ts`의 실패를 시작으로 키프레임의 시각·단위·구간·왕복 재생을 선언하고 착지 순간에 연결한다.

## 2026-12-20 KST · 수직 운동의 지면 제약과 접촉 신호

- `3199b4b` 뒤 `src/engine/domains/motion.ts`의 `withFloor(body, floorAt(height, accepts, impact))`가 기존 ECS 규칙으로 정지·재낙하·선택한 속력 출력을 만든다. 도메인 기능과 독립 문서에 같은 옵션이 적용된다. `src/engine/review.ts`와 [가이드](../guides/language/domains.ko.md), `motion.schema.json`을 갱신했다. 기존 자유 낙하는 그대로다. 지면은 스텝 단위로 고정한다. 하강 시 끝에서 0.5 µs 미만의 잔여 시간까지 해당 스텝으로 본다. 발판의 수평 이동과 반발은 범위 밖이다.
- `artifacts/engine/surface-red.log`에는 새 조합이 없었다. `tests/composition-surface.test.ts`는 192가지 초기 조건·주기의 해석해와 하강·상승·지면 교체·복원·신호 동시 읽기를 대조했다. `surface-oracle.log`의 `OUT=artifacts/engine/surface-oracle npm run test:field:survey`에서 실제 지형 6개·12곳·6주기 모두 1초에 한 번 착지하고 2초까지 정지했다. 최악의 속력 오차는 5.48×10⁻¹³ m/s다. `tests/composition-scenario-wiring.test.ts`에서 녹음 입력에 따른 중력 변화 후 6.5 m/s 착지와 선택한 톤·섬광의 독립성을 확인했다.
- `surface-preview-red.log`의 누락된 두 열은 `tests/composition-part-review.test.ts`와 `tests/language-protocol.mjs`에서 진단과 함께 확인했다. `surface-preview.log` 언어 45건·월드 11개, `surface-scenario.log`의 빈 배열 단언으로 좁혀진 타입을 고친 뒤 `surface-checked.log`에서 타입·합성 507건·`tests/schema-contracts.mjs`의 Go 스키마 35개 수락 23건 거부 16건 통과. `surface-install.log` 설치본·문서 예제, `tests/studio-source.mjs`의 `surface-studio/result.json`과 `landing.png`에 0.5초·99.5 m·속도 0과 원문 선택 22건, 종료 작업자 40개를 확인했다. 별도 작업의 `world.schema.json`·CLI·추가 월드를 보존했다.
- 다음은 현재 시각을 데이터 의존성으로 표현하고, 재생 시각에 따라 키프레임과 접촉 반응을 계산할 수 있는 공통 연산을 검증한다. 묶음 통합 때 전체 검사와 패키지·그래픽 경로를 다시 실행한다.

## 2026-12-20 KST · 표현 범위를 벗어나는 산술의 복구와 제곱근

- `8a5b93d` 뒤 `src/engine/composition/{algebra,index}.ts`의 `magnitude`가 유한한 값으로 길이를 계산하다 범위를 넘으면 `math.nonFinite`로 복구할 수 있게 했다. `interpolate`는 양 끝값을 그대로 반환하고 중간 차나 곱이 넘으면 스케일을 조정한다. `squareRoot`는 음수에서 `math.negativeRoot`와 원인을 반환한다. [대수](../guides/language/algebra.ko.md)에 합성 예제를 추가했다.
- `tests/composition-numeric.test.ts`의 실패를 `artifacts/engine/numeric-{overflow,root}-red.log`에 기록했다. `numeric-root.log`에서 집중 19건, 타입·코어·합성 498건·월드 11개가 통과했다. 작업 트리에서 직접 실행한 문서의 16번째 예제는 설치 후에만 제공하는 `everlight-engine/worlds`를 참조한다. `numeric-install.log`에서 실제 설치본의 예제를 포함한 `test:consumer`가 통과했다. 직전 `lookup-browser.log`의 Studio·합성 편집기·WebGL 2·WebGPU 깊이 비교도 통과했다.
- 다음은 `verticalBody`가 연결된 지면의 높이를 읽고 착지 여부와 충돌 속도를 발행하도록 표준 ECS 연산으로 합성해 검증한다.

## 2026-12-20 KST · 두 위치 신호가 같은 순간의 공간 필드를 읽는 규칙

- `dd65887` 뒤 `signals/{schema,transform,index}.ts`의 `lookup(field,x,z)`은 프레임·길이·시계·조회 구간을 두 축에서 각각 검사한다. 결과는 필드 단위의 스칼라 신호이므로 다시 변환하거나 좌표로 쓸 수 있다. 시계당 입력 검사와 쓰기를 합쳐 64개까지 동시에 적용한다. `language/links.ts`는 중첩 입력도 제안하고 정의로 이동한다. [신호](../guides/language/signals.ko.md)·[필드](../guides/world/field.ko.md)·[언어 서버](../guides/tools/language-server.ko.md)와 생성 스키마 3개를 갱신했다. 타인의 지형·CLI·추가 월드 부분은 제외했다.
- `artifacts/engine/lookup-first.log`의 0.5초 불일치는 같은 시각에 예약 입력이 타이머 다음에 온다는 규칙으로 확인했다. 잘못된 양쪽 포트는 기존처럼 출처를 먼저 보고한다. `lookup-lsp-red.log`에서 중첩된 Z의 원문 위치가 비어 있었다. `tests/language-protocol.mjs`의 새 검사에서 같은 변수명과 잘못된 전체 편집 메시지를 수정했고 `lookup-stdio-edits.log`의 stdio 포함 43건이 통과했다. `tests/composition-lookup.test.ts` 포함 `lookup-lsp.log`에서 합성 495건, 타입 통과.
- `npm run test:schemas`는 `tests/{schema-contracts.mjs,check-schemas.go}`로 고정된 Go 검증기를 호출한다. 공개 스키마 35개, 수락 21건과 거부 13건. `lookup-clean.log`의 별도 복사본은 재생성한 스키마 3개가 일치했고 9개 월드·36건·고도 6개가 통과했다. `lookup-survey.log`와 `lookup-cli-survey.log`에서 이동하는 좌표를 원본 5,760회와 대조하고 CLI 재생 6개가 각 481프레임, 출력 240개, 오류 0개로 끝났다.
- `lookup-integrated.log`의 `npm test` 903건, `lookup-install.log`의 설치본과 예제, `lookup-package.log`의 패키징 통과. `lookup-studio-resume.log`와 `lookup-asar.log`에서 Chrome·Electron 모두 0.5초에 1.5 °C를 표시했다. 원문 21개 선택 대조, 작업자 38개 중 잔류 0개, Player의 11개 월드·재개·잘못된 데이터 복구 통과. GL·합성 편집기·프레임 검사는 별도 실행 중이다.
- 다음은 수직 운동과 고도 신호의 접촉 제약이다. `node artifacts/engine/pre-surface/baseline.mjs`에서 지형 6개·위치 12개·주기 6개를 대조했다. 2 m 높이, 중력 4 m/s²로 1초 후 432개 중 140개가 최대 4.55×10⁻¹³ m 높게 남아, 단순 비교라면 한 틱 늦어진다. 자유 낙하의 기존 동작을 유지하면서 선택한 경우만 지면까지의 접촉 속도를 한 번 전달하고 정지시킬 것이다.

## 2026-12-20 KST · 함께 움직이는 좌표와 연산별 오류 종류

- `f30d40c` 이후 `composition/{algebra,index,failure-paths}.ts`에 `coordinates`, `sampleAt`, 기본 연산 `field.sample`을 연결했다. `primitive`의 `bind`가 함수·`ok`·`err`을 모두 받는다. 설정 오류는 호출 원본과 옵션 경로를 이어 붙인다. 코드에 `kind`를 함께 선언하면 분석과 실행 모두 그 종류를 지킨다. 잘못된 종류는 `operation.contract`이다. 기존 문자열 선언은 네 종류로 분석한다.
- `tests/composition-{sample,algebra}.test.ts`와 `docs/{algebra,field}.ko.md`, `tests/consumer.mjs`의 관련 예제만 변경했다. `artifacts/engine/operation-sample-red.log`는 연산 부재, `operation-kind-red.log`는 `field.outside`의 가짜 미처리 경로를 포함한 실패 세 건이다. 외부 JSON·YAML 오류가 기온 −304 °C를 가리키며, 동적 영역 이탈은 복구·원자 취소·저장·복원을 거친다.
- `operation-kind.log` 32건과 타입, `operation-kind-core.log`의 합성 488건, 월드 11개와 `bench:composition`, `operation-source-clean.log`의 분리본 빌드·9개 월드, `operation-sample-install.log`의 설치본 통과. `op-binding-guard.log`에서 고도 6개와 대조했다. 8,192개 이벤트의 4,096행 중앙값은 준비 1회에서 3.063→3.252 ms, 재측정 2.444→2.790 ms였다. 연산을 호출하지 않는 경로라 같은 상대 경로·준비 8회·측정 20회×4로 대조했다. `bench-field-op-steady.log`에서 64/1,024/4,096행은 각각 1.123→1.129, 1.779→1.717, 2.644→2.671 ms였다. 초기 편차 원인은 특정하지 않았다.
- 다음은 `tests/composition-lookup.test.ts`의 두 좌표 신호를 단위·주기·공간 검사와 함께 내리고 두 번째 입력의 오류도 원문에 표시하는 것이다. `lookup-red.log`에서 공개 함수 부재를 확인했다.

## 2026-12-20 KST · 실제 지형과 같은 높이를 돌려주는 독립 구역

- `a39bf20` 뒤 `src/engine/elevation{,-frame}.ts`와 `field/{grid,scalar,index,elevation}.ts`에서 원본 격자와 `window`를 분리했다. `elevationPatch`는 원본의 한 겹 이웃을 포함하고 실제 조회 영역의 범위만 게시한다. 보간 뒤 물길까지 계산하는 부작용은 없다. [필드 문서](../guides/world/field.ko.md)와 스키마 3개, `tests/composition-elevation.test.ts`·`tests/field-survey.mjs`·패키지 검사 예제를 추가했다.
- `artifacts/engine/elevation-patch-initial.log`의 (500, −400) 지점에서 높이가 4.44×10⁻¹⁶ m 달랐다. 전체 격자의 실수 좌표를 기준으로 놓고 정수 배열 주소만 옮겼다. `field-resolution-red.log`는 시작점 10¹⁶에서 이웃한 두 내부 좌표가 겹친 경우다. `field.resolution`으로 거부한다. `test:field`가 기존 자료집 명령임을 확인해 새 명령은 `test:field:survey`로 분리했다. 기존 명령도 Electron에서 통과했다(`existing-field-guide.log`).
- `elevation-window.log`의 기존 지형 786,432회 대조와 별도로, `OUT=artifacts/engine/elevation-window npm run test:field:survey`에서 원본 6개를 24개 구역으로 저장·재개했다. 원본 정수 51,480개 및 `readElevation`과 786,432개 보간값이 일치했다. 2 m 위에서 출발해 1초 후 높이 오차는 최대 4.55×10⁻¹³ m, 24회 모두 중간 복원과 같은 스냅샷이다. 충돌 반응은 제외했다.
- `field-window-core.log`에서 집중 17건, 타입, 합성 483건, 월드 11개 통과. `survey-isolated.log`는 분리본의 스키마 3개, 9개 월드, 집중 17건과 지형 6개 일치. `survey-install.log`의 설치본도 통과했다. 다음은 움직이는 좌표에 동적으로 응답하는 `field.sample`을 공개 연산으로 만들어 범위 오류를 복구하고 같은 상태로 재생하는 것이다.

## 2026-12-20 KST · 두 좌표 열로 공간 필드 일괄 조회

- `f64c8cc`에서 이어진 `artifacts/engine/field-install.log`의 설치 소비자와 언어 서버가 통과했다. `src/engine/field/{index,scalar,grid,buffer}.ts`에 `readMany(space, x, z)`를 구현했다. 입력 배열과 반환 배열의 수명을 분리했다. 전송으로 분리된 버퍼와 공유 메모리, 길이와 좌표 오류는 데이터로 보고한다. `['z', 2]`의 한 지점이 실패하면 부분 결과를 공개하지 않는다.
- `tests/composition-field-batch.test.ts`·[필드 예제](../guides/world/field.ko.md)를 추가했다. `scalar-batch-red.log`의 누락을 수정하고, `batch-validated.log`에서 직사각 격자 64개·65,536개 정수 가중합과 비교했다. 접근자를 실행하지 않는지도 검사했다. 집중 11건, 타입, 빌드, 전체 합성 477건과 월드 11개 통과.
- `node artifacts/engine/field-batch.mjs`로 128×128 격자를 준비하고 8,192개 지점을 비교했다. 최초 대조군끼리도 편차가 컸다. `scalar-batch-abba.log`에서 같은 입력으로 각 방식을 번갈아 20회씩 측정한 4회차 중앙값은 기존 단건 반복 7.895~8.214 ms, 일괄 1.132~1.371 ms였다. 매번 전체 결과 배열을 대조했다. 기준점은 한 장비와 입력 한 종류다. 다음은 실제 압축 고도 자료의 일부를 이웃 한 칸과 함께 꺼내 이 API와 `readElevation`으로 경계 양쪽을 검증하는 것이다. 설치 검사는 두 기능을 묶어 수행한다.

## 2026-12-20 KST · 공간 필드 검사와 좌표 진단을 Studio·CLI·언어 서버에서 통일

- `9608d8e` 뒤 `src/engine/{language/index,review}.ts`·`src/studio/SourceInspector.tsx`·`packages/cli/src/{core,review}.ts`에 필드 요약을 연결했다. `tests/composition-spatial-review.test.ts`, `packages/cli/tests/spatial-review.test.ts`, `tests/{language-protocol,studio-source}.mjs`와 [언어 도구 문서](../guides/tools/language-server.ko.md)를 갱신했다. CLI의 공통 내보내기는 한 줄만 분리했다.
- `artifacts/engine/field-{editor-red,cli-red}.log`에서 문서 종류 미인식과 응답 스키마 거부를 재현했다. CLI 테스트의 파일명 누락을 고쳤다. `field-studio.log`의 수정 검사 실패는 마지막으로 연 파일이 JSON이고 수정 본문은 YAML이기 때문이었다. 형식 선택을 명시하고 기존 검사를 유지했다. `field-{both,lsp,edit-iso}.log`에서 두 타입 검사, CLI 16건, 언어 43건, 합성 473건 통과. 분리본에서도 타입, CLI 1건, 필드 7건, 월드 9개 통과.
- `field-studio2`·`field-gl`·`field-studio-asar`의 `field.png`·`station.png`·`result.json`에서 3×2 격자, −10~8 °C, 관측점 1.5 °C를 확인했다. 렌더러마다 CLI와 원문 선택 20건이 일치하고 작업자 36개 모두 종료. `test:composition:studio`와 `test:frame-pipeline`, `npm run package` 및 Player 11개 월드 통과. `field-integrated.log`의 `npm test` 881건 통과. `field-install.log`에서 표준 입출력 서버 수정 검사를 추가한 설치본을 재검사 중이다. 다음은 고도 격자의 일부를 꺼내 실제 좌표를 일괄 조회하고 보간 결과를 기존 지형과 비교하는 것이다.

## 2026-12-20 KST · 공간 필드의 표본을 단위가 있는 계산식에 합성

- `c5f3d36` 뒤 `src/engine/field/{scalar,index}.ts`·`units/index.ts`를 연결하고 좌표계와 ECS 식별자의 공통 규격을 `identifier.ts`에 두었다. `axis`·`lattice`·`scalarField`·`point`·`sample`로 같은 (5, 2) m에서 높이 150 m와 기온 1.5 °C를 읽는다. 결과는 `difference`나 `convert`로 이어 갈 수 있다. `compileFieldResult`는 여러 번 읽는 수치 배열을 한 번만 준비한다. 표본이 전부 32비트에 정확히 들어갈 때만 그 정밀도를 사용한다.
- `scripts/{schema,core-package}.mjs`·`scripts/inspect-game.ts`·`package.json`과 [필드 문서](../guides/world/field.ko.md), 단위 문서, 필드·계산식·운동 스키마를 갱신했다. `tests/composition-spatial.test.ts`·`tests/consumer.mjs`의 해당 변경만 포함한다. `artifacts/engine/scalar-{red,initial,focus}.log`에서 모듈 누락, 스키마의 최소 길이와 격자 크기 불일치의 구별, 일반 YAML 작성기의 별칭을 확인했다. `declarationWriter`를 사용해 −300 °C 표본 위치까지 검사했다.
- `scalar-{source,schema,isolated,consumer}.log`에서 타입, 코어, 월드 11개, 합성 469건, 언어 39건, 설치 패키지의 예제·타입·검사기가 통과했다. 분리본에서 9개 월드, 31건, 스키마 3개가 일치했다. `node artifacts/engine/scalar-oracle.mjs`의 직사각 격자 128개·위치 65,536개는 정수 가중합과 일치했다. 인라인 크기는 65,536개로 제한한다. 다음 작업은 `field-editor-red.log`에서 드러난 필드 단독 문서의 오진을 고치고 Studio와 별도 CLI에서 동일하게 검증하는 것이다.

## 2026-12-20 KST · 높이와 기온에 공통으로 쓰는 직사각 격자 보간

- `60d6003` 다음 단계로 `src/engine/elevation.ts`의 단조 3차 보간을 `src/engine/field/grid.ts`로 옮겼다. 축 단위와 영역 정책은 호출자가 결정한다. 최근접과 쌍선형 보간, 가로·세로의 표본 수가 다른 격자와 두 정밀도를 지원한다. `tests/composition-grid.test.ts`의 평면, 절벽, 바깥 좌표, 별도 물길 표본, 극단적인 수치를 대조했다.
- `artifacts/engine/field-grid-red.log`와 `field-extreme-red.log`에서 공통 모듈 누락과 두 유한수의 차가 넘치는 `NaN`을 확인했다. 64비트 값은 중심 기울기에 대한 비율로 계산한다. 32비트 지형에는 기존 계산 순서를 유지했다. `field-grid-wide.log`의 재귀 반환 타입을 명시했고, `field-grid-wide2.log`에서 위치마다 정밀도 분기를 둔 경우 131,072회 읽기의 중앙값이 22.60→23.47 ms였다. 보간기를 미리 선택한 `field-grid-bind.log`에서는 23.03→22.93 ms였다. 각각 같은 프로세스에서 30회씩 측정했다. 속도 향상을 단정하지 않는다.
- `node artifacts/engine/field-terrain.mjs`에서 6개 고도 자료의 786,432개 좌표 및 격자 꼭짓점의 값이 이전 빌드와 정확히 일치했다. 코어 빌드, 지형과 격자 9건, `field-grid-core.log`의 `npm run check`·합성 466건·11개 월드가 통과했다. 패키지 설치는 다음 공개 API와 함께 검사한다. 다음은 같은 `sample` 식을 두 공간 필드에 적용하여 단위와 좌표계를 보존하고 계산식과 재합성하는 것이다.

## 2026-12-20 KST · 기온과 변화량을 구분하는 단위 식 및 ECS 신호

- `93d73a4` 이후 헌법 6장의 공통 공간 필드 준비로 `src/engine/units/{catalog,index,range}.ts`와 `signals/{schema,transform}.ts`를 변경했다. [NIST 8.5절](https://www.nist.gov/pml/special-publication-811/nist-guide-si-chapter-8)의 기준점 이동을 `convert` 한 곳에서 정의한다. 측정값 `celsius`·`kelvin`을 빼면 `temperatureDelta`가 된다. 온도차는 부호와 배율을 허용한다. 측정값 + 측정값은 `unit.operation`, 절대 영도 미만의 측정값·구간은 `unit.absoluteZero`이다.
- `tests/composition-{units,signals}.test.ts`에서 최초 `artifacts/engine/temp-red.log`의 누락을 재현했다. `temp-initial.log`에서 같은 시각의 입력 순서를 거꾸로 예상한 검사 한 건을 확인했다. 기존 순서를 유지하고 원본 값과 다음 틱의 환산값을 함께 대조했다. 정수 0.01 K 기준 2,163쌍과 JSON·YAML·내보낸 ECS에서의 경계값을 확인했다.
- `docs/{units,signals}.ko.md`·스키마 15개·`tests/consumer.mjs`를 갱신했다. 월드 스키마와 설치 소비자의 다른 편집은 제외했다. `temp-{focus,check,compose,core-only,consumer}.log`에서 `npm run schema`와 코어 빌드, 엔진·CLI 타입, 11개 월드, 합성 462건, 언어 39건, 별도 CLI 18건, 설치 소비자 통과. 분리한 사본에서도 월드 9개, 회귀 20건, 공통 스키마 14개 일치. 다음은 `artifacts/engine/field-terrain.mjs`와 `field-baseline.log`의 6개 높이 자료로 공통 보간 함수 추출 전후 수치와 비용을 비교하는 것이다.

## 2026-12-20 KST · 음량과 운동 선언을 실제 언어 서버·Studio·Player에서 확인

- `996e79c`의 기능을 `tests/language-protocol.mjs`·`tests/studio-source.mjs`에서 검증했다. 표준 입출력 언어 서버는 `pe`를 `peak`로 완성하고, 잘못된 질량 0을 3으로 바꾸면 나눗셈 오류를 지운다. 첫 실행에서 중복된 테스트 지역 변수 이름을 고쳤다. `artifacts/engine/part-lsp2.log`에서 `npm run test:language` 39건 통과.
- `part-{studio,gl,studio-asar}/result.json` 및 `motion.png`에서 0.5초의 높이 99.5 m와 속도 −2 m/s, 신호 연결 뒤 중력 11 m/s²를 검사했다. CLI와 원문 오류 선택 18건 일치. WebGPU·WebGL·패키징한 Electron에서 각각 연 검사 작업자 32개가 모두 종료됐다. `part-gl.log`에서 `test:composition:studio`와 `test:frame-pipeline`도 통과했다.
- `part-{package,player,consumer,full}.log`에서 `npm run package`, 설치 소비자, 패키징한 Player 11개 월드와 데이터 복구, `npm test` 866건 통과. `docs/roadmap/verified-engine.ko.md`에 검증한 범위와 한계를 추가했다. 다음 작업은 헌법 6장의 공간 필드를 위해 섭씨와 켈빈의 기준점, 온도차와 절대 영도 검사를 단위 식과 신호에서 공유하는 것이다.

## 2026-12-20 KST · 음량계와 수직 운동 선언을 검사기·언어 도구·Studio·CLI에서 공유

- `f49dafd` 이후 `src/engine/{domains/motion,language/index,review}.ts`·`scripts/inspect-game.ts`·`src/studio/SourceInspector.tsx`에 `meter`와 `verticalBody` 원문 검사를 연결했다. 정적 검사에서는 시계와 분석 방식만 확인하고 재생한 뒤에만 단위가 있는 값을 읽는다. 소리 입력이 없으면 진폭은 초깃값 0이다. 운동 중 산술 한계가 발생하면 원문의 높이나 속도에 연결한다.
- `artifacts/engine/part-review-red.log`에서 두 원문 타입이 누락됐고 `part-cli-red.log`에서 별도 CLI가 결과를 거부했다. `packages/cli/src/{core,review}.ts`에 엔진의 `partSummarySchema`를 연결했다. 공개 내보내기 한 줄만 별도 패치로 분리하고 다른 CLI 작업은 범위에서 제외했다. `tests/composition-part-review.test.ts`, `packages/cli/tests/part-review.test.ts`와 `docs/guides/tools/language-server.ko.md`를 갱신했다.
- `part-{review-core,types,cli,compose,isolated}.log`에서 타입·코어 빌드, JSON·YAML 6건, 별도 CLI 15건, 합성 458건 통과. 분리본에서도 두 타입 검사, 콘솔과 엔진 8건, 월드 9개 통과. 다음 작업은 실제 `everlight-lsp`와 Studio 작업자를 열고 원문, 오류 위치, 수정 후 재실행과 작업자 해제를 검사하는 것이다. 설치 패키지와 전체 검사는 이 통합 뒤 실행한다.

## 2026-12-20 KST · 배포 후에도 연결 조건을 지키는 ECS 구조 편집

- `a3b4455` 뒤 `src/engine/composition/{plan,ports,schema,structure}.ts`와 `signals/{index,ports,schema}.ts`를 수정했다. `requiresPorts`와 `requiresPortsResult`가 규칙이 사용하는 공개 포트의 조건을 데이터로 남긴다. 신호 컴파일러는 사용 방향별로 중복을 제거해 규칙에 기록한다. 일반 게임 컴파일러가 실제 읽기·쓰기와 대조하므로 별도 연결 원문 없이 교체를 검사한다. 공급자가 별도로 공개하지 않은 칸의 동작은 그대로 유지했다.
- `artifacts/engine/port-swap.mjs`에서 중력 11이 1로 잘리고 높이가 95.75 m가 됐다. 수정 후 `ports-relink-live.log`에서 `signal.unpublished`가 `changes[1].component.port`를 가리켰다. 원본 스냅샷을 유지하고 다음 시각의 중력과 높이는 11 m/s², 94.5 m다. `tests/composition-port-edits.test.ts`에서 교체와 재생성, 원본 요청 순번, 구독 유지, 호환되는 파생 값 교체, 연결 제거 및 복원을 검사한다. 잘못된 초깃값도 원래 명령으로 연결했다.
- `docs/guides/language/signals.ko.md`·생성 스키마 12개·`tests/consumer.mjs` 갱신. `swap-{tests,fix,cli,isolated,full,consumer}.log`에서 `check`·`schema`·`build:core`·월드 11개·합성 452건·CLI 22건·실제 녹음 2개·전체 860건·설치 소비 검사 통과. 초깃값 경로까지 수정한 후 회귀 44건, 분리본에서 48건·월드 9개와 공통 스키마 11개의 바이트 일치 확인. 월드 스키마와 소비 테스트의 별도 작업 및 동시 CLI 작업 보존.
- `npm run bench:composition` 전후 및 `ports-runtime-abba.log`에서 4,096개 엔티티의 8,192회 전송 중앙값 5.568→5.197 ms를 관측했다. 변동이 커 속도 개선으로 단정하지 않는다. `ports-typed-abba.log`에서 32쌍의 [조립, 연결, 10초 실행] 중앙값(ms)은 조건 도입 전 [1.820, 5.310, 37.546], 직전 [5.108, 6.924, 33.054], 이번 [3.300, 7.026, 28.226]이다. 별도 스키마를 한 번 만들어 재사용했다. 초기 검사 비용은 남는다. 다음은 `meter`·`verticalBody` 원문을 Studio와 언어 서버에서 검사하고 CLI와 값을 대조하는 작업이다.

## 2026-12-20 KST · ECS 컴포넌트의 입출력 조건을 기능과 함께 직렬화

- `1ea011e` 뒤 `src/engine/composition/{ports,schema,plan}.ts`, `signals/{ports,schema,index,transform}.ts`, `domains/{audio,motion}.ts`, `language/links.ts`에 조건 검사를 연결했다. `expose`·`exposeResult`로 칸의 입출력 방향, 범위, 단위, 좌표계, 시계를 공개한다. 음량계와 수직 운동이 같은 API를 쓰며 시계 이름이 타입 추론에도 남는다. 직접 작성한 규칙의 내부 대입을 제한하는 권한 정책과는 별개다.
- `tests/composition-ports.test.ts`·`tests/consumer.mjs`·`docs/guides/language/signals.ko.md`와 생성 스키마 12개를 갱신했다. `artifacts/engine/forged-port.mjs`에서 진폭을 중력에 그대로 대입하던 연결은 `unit.mismatch`로, 시계와 방향 변경은 `signal.clock`과 `signal.direction`으로 거부된다. `ports-{red,types,suggest-red}.log`에서 공개 함수 부재, 시계 이름 소실, 자동 완성 방향 오류를 확인한 뒤 고쳤다.
- `ports-{focused,types2,complete,suite,audio,isolated,full,consumer}.log`에서 `check`·`build:core`·`schema`·월드 11개, `test:composition` 447건, 자동 완성 추가 후 포트 6건과 언어 도구 33건, 실제 음원 2개, `npm test` 857건, `test:consumer` 통과. 분리본은 타입·월드 9개·45건 통과. 공통 스키마 11개의 바이트가 일치한다. 월드 스키마는 분리본의 포트 항목만 반영해 다른 지형 변경과 CLI 작업을 보존했다.
- 다음 재현은 `artifacts/engine/port-swap.mjs`다. `port-swap-red.log`에서 이미 연결된 중력 칸을 0~1인 칸으로 바꾸면 상태가 달라졌다. `tests/composition-port-edits.test.ts`에 실패 기대값을 먼저 썼다. 컴파일한 규칙에 필수 입출력을 기록하고 교체 거부 후 스냅샷·구독·다음 물리 틱이 대조군과 같은지 확인한다. `bench-ports.mjs`와 `ports-first-bench.log`에는 32쌍의 기능을 조립·연결·실행한 기초 관측이 있다.

## 2026-12-20 KST · 기능 확장 뒤 신호를 연결하는 시나리오와 단독 배포본

- `0990724`에서 이어 `src/engine/{scenario,diagnostics,review,composition/library,signals/schema,units/index,domains/{features,index,motion}}.ts`, `works/features.ts`, `scripts/inspect-game.ts`, 시나리오·의도 스키마, `docs/guides/language/time-and-data.ko.md`와 관련 테스트 3개를 갱신했다. CLI와 월드 파일, 소비 테스트의 다른 월드 두 줄은 보존했다. `wireResult`와 `scenarioResult`가 전달받은 실패를 보존한다. 기존 다섯 기능 순서를 유지하고 음량계와 수직 운동을 등록했다.
- `tests/composition-scenario-wiring.test.ts`에서 YAML·JSON 원문, 등록된 라이브러리와 독립 라이브러리, 배포본의 재생·복원 및 오류 위치를 대조했다. 실행 0.5초에 들어온 진폭은 다음 60 Hz 물리 틱에서 반영됐다. 1초의 중력은 11 m/s², 높이는 97.875 m였다. 연결 규칙은 게임 IR로 내려가며 원문과 호스트 함수는 배포본에 들어가지 않는다.
- `artifacts/engine/{scenario-wire-red,wire-result-red,wire-tests,wire-cases,wire-cli}.log`에 새 함수 부재, 생성 스키마와 목록 갱신 누락, 별도 CLI의 기존 응답 스키마가 추가 필드를 거부한 기록이 있다. 공개 응답 모양을 유지했다. `wire-{schemas,comp,cli2,isolated,full,consumer}.log`에서 `check`, `build:core`, `schema`, `worlds:check` 11개, `test:composition` 443건, CLI 타입 검사와 관련 19건, `npm test` 851건과 `test:consumer` 통과. 분리본에서 두 스키마 일치, 타입, 월드 9개와 회귀 32건 통과.
- 다음 작업은 `artifacts/engine/forged-port.mjs`의 잘못된 연결 3개를 컴파일 단계에서 거부하는 것이다. `forged-port-before.log`에서 연결 양쪽이 서로 맞더라도 실제 기능의 단위·시계·방향과 어긋날 수 있었다. 중력에 진폭 0.5가 그대로 들어가 높이가 94.5 m 대신 99.75 m가 된다. 기능의 포트 계약을 직렬화해 비교하고 정상 재생을 보존한다.

## 2026-12-20 KST · PCM 진폭과 수직 운동을 신호로 연결하고 실제 녹음으로 대조

- `0c7a70e` 이후 `src/engine/domains/{audio,motion,index}.ts`에 `audioMeter`와 `verticalBody`를 추가했다. RMS 또는 피크로 1~32채널의 정규화 PCM을 분석하고 ECS 입력으로 기록한다. 잘못된 블록은 스트림 상태에 반영하지 않는다. 한 물리 단계에서 높이와 속도가 같은 초기값을 읽는다. 자유 낙하만 다루며 지면 접촉과 공기 저항은 포함하지 않는다. 원음과 처리 중인 구간은 호스트가 소유한다.
- `scripts/{schema.mjs,core-package.mjs,inspect-game.ts}`, `package.json`, `docs/{domains.ko.md,meter.schema.json,motion.schema.json}`, `tests/{consumer.mjs,composition-meter.test.ts,composition-motion.test.ts,audio-motion.mjs}` 갱신. 관련 없는 지형 작업과 별도 CLI 커밋은 보존했다. `artifacts/engine/{meter-red,motion-red}.log`에서 새 공개 함수 부재를 확인한 뒤 반대 위상·잘못된 입력·주기·분할·복원·산술 실패를 테스트했다.
- `OUT=artifacts/engine/recordings npm run test:domains:audio`로 저장소의 48 kHz 스테레오 물소리 40초와 바람 55초를 처리했다. `recordings/comparison.json`의 950개 진폭은 FFmpeg astats의 표시값과 최대 0.0000005 dB 이내, 5,700개 틱의 최종 높이는 별도 음량값으로 계산한 결과와 0.000001 m 이내였다. 비정규 블록 4,464개, 중간 저장·복원과 CLI 재생은 한 번에 처리한 결과와 일치했다.
- `check`, `build:core`, `schema`, `test:composition` 438건, `worlds:check` 11개, `npm test` 846건, `test:consumer` 통과. 분리본에서 스키마 일치, 타입 검사, 9개 월드, 회귀 19건과 실제 음원 검사 통과. `artifacts/engine/{motion-initial,meter-audio,motion-schema,motion-full,motion-consumer,motion-isolated}.log` 참조.
- 다음은 시나리오의 기능 조합에 신호 연결을 추가하는 것이다. 작성 시점에 컴포넌트·단위·주기 오타를 원문에 대응시키고 배포 시점에는 원래의 게임·시계·입력만으로 같은 결과를 실행할 수 있어야 한다.

## 2026-12-20 KST · Studio와 언어 서버에서 단위 계산 및 신호 연결 검사

- `effb3a9` 이후 `src/engine/{review.ts,language/index.ts,language/links.ts,language/suggest.ts}`와 `src/studio/SourceInspector.tsx`에 제작 파일의 단위·연결 검증과 미리보기를 추가했다. 입력은 파생값을 포함하고 출력은 쓸 수 있는 값만 제안한다. 구간 판단과 실행은 같은 컴파일러를 사용한다. Studio는 현재 수신값을 처음 8개까지 보여 준다.
- `tests/{composition-signal-authoring.test.ts,language-protocol.mjs,studio-source.mjs}`, `docs/{language-server,algebra}.ko.md` 갱신. `artifacts/engine/signal-editor-red.log`의 편집기 6개 실패를 수정했고, `signal-lsp.log`의 테스트 지역 변수 충돌은 `signal-lsp2.log`에서 해결을 확인했다. 실제 언어 서버를 stdio로 열어 분모의 kg→s 교체로 진단이 사라지는지, 신호 원문 이동과 좌표 오류를 확인했다.
- `npm run check`, `build:core`, `test:composition` 430건, `worlds:check` 11개, CLI 타입과 오류 4건, `npm test` 838건, `test:consumer`, 분리 검사 26건 통과. `test:studio:source`는 Chrome WebGPU·WebGL 및 `npm run package` 결과인 Electron ASAR에서 모두 단위 20 m/s와 0.5초 기준 30회 출력·중력 11 m/s², 오류 선택 일치와 워커 0개를 확인했다. `test:composition:studio`, `test:frame-pipeline` 두 그래픽 경로, `test:player` 11개 월드 통과. `artifacts/engine/signal-{editor-all,editor-isolated,editor-full,editor-consumer,studio,studio-asar,studio-gl,player}.log`와 `signal-studio/gravity.png` 참조.
- 다음은 48 kHz 스테레오 원본 `assets/field-audio/{water,wind}.ogg`에서 구간별 진폭을 계산해 60 Hz 수직 운동의 중력에 공급한다. 입력을 여러 크기로 잘라 보내도 같은 결과가 나고, 스냅샷 복원과 독립 거리 계산이 일치하도록 검증한다.

## 2026-12-20 KST · 단위·시계·좌표를 검사하는 신호를 기존 ECS 규칙으로 컴파일

- `e4019ee` 이후 헌법 3.8의 진폭 또는 긴장도 → 물리 틱 → 중력 가속도 크기 연결을 `src/engine/signals/{schema,transform,index}.ts`, `src/engine/{interval,diagnostics}.ts`, `composition/{dsl,algebra,index}.ts`, `units/{index,range}.ts`로 구현했다. 신호 1개당 16단계, 한 주기당 연결 32개, 최대 128개 주기이며 좌표 변환은 단일 축이다. 동일 주기 연결은 쓰기 전 값을 함께 읽는다. 선언과 별도 보관하는 `sourcePath`와 `diagnoseWith`로 실행 오류를 원본에 연결한다. `diagnose`는 배열의 콜백 인덱스를 받지 않도록 단항으로 유지했다.
- `scripts/{schema.mjs,core-package.mjs,inspect-game.ts}`, `package.json`, `tests/{composition-signals.test.ts,consumer.mjs}`, `docs/{signals.ko.md,signals.schema.json,algebra.ko.md}` 갱신. 별도 CLI·월드 작업은 보존했다. `artifacts/engine/signal-{red,initial,cadence,clock-red}.log`에 모듈 부재, 외부 파일 대신 공유 객체를 수정했던 테스트, YAML 별칭, 같은 시계 이름의 상충하는 주기 사례를 기록했다. `gravity.signals.yaml`과 `gravity-cli.json`의 60개 출력, `level-diagnostic.json`의 실행·원문 경로를 대조했다.
- 초당 7개 입력에 대한 60 Hz 1,200틱 대조와 `node artifacts/engine/transfer-oracle.mjs`의 32개 연결·131,104회 계산 비교, 100회 저장 복원 통과. `schema`, `build:core`, `check`, `test:composition` 424건, `worlds:check` 11개, `npm test` 832건, `test:consumer` 통과. 마지막 단항 분리 뒤에는 분리본의 스키마 일치, 타입·CLI 타입, 9개 월드, 단위·신호·위치 26건을 확인했다. `artifacts/engine/signal-{corrected,oracle,consumer,full,unary}.log` 참조.
- 다음은 `tests/composition-signal-authoring.test.ts`의 제작 파일 검사·자동 완성과 Studio 검사 결과를 연결하고 패키지 설치와 전체 테스트를 재검증하는 것이다. 이후 실제 음원 샘플과 낙하 운동을 연결한다.

## 2026-12-20 KST · 단위 있는 식, 명시적 변환과 제작 파일 진단

- `50466c3` 이후 `src/engine/units/{catalog,index,meters,range}.ts`에 같은 단위의 덧셈·뺄셈, 단위별 곱셈·나눗셈, 변환·구간 매핑과 `measureResult`를 추가했다. `streaming/schema.ts`와 양의 거리 타입을 공유한다. `scripts/{core-package.mjs,schema.mjs,inspect-game.ts}`, `package.json`, `tests/{composition-units.test.ts,consumer.mjs}`, `docs/{units.ko.md,time-and-data.ko.md,measure.schema.json}` 갱신. 별도 CLI·월드 작업은 보존했다.
- `artifacts/engine/measure-red.log`에서 모듈 부재, `measure-ts.log`에서 연산 구성의 타입 오류를 확인하고 검증된 조합에서만 결과 단위를 부여했다. TS·JSON·YAML에서 100 m ÷ 5 s = 20 m/s와 966개 변환 왕복, 부호 있는 0과 잘못된 단위·0 나눗셈을 확인했다. 패키지 설치 후 `everlight-inspect`도 `zero.yaml`의 분모를 3행 8열로 보고한다. 곱셈·나눗셈은 문서에 명시한 관계로 한정한다.
- `schema`, `build:core`, `check`, `test:composition` 413건, `test:streaming` 14건과 수명 검사, `worlds:check` 11개, `npm --prefix packages/cli run check`, `npm test` 821건, `test:consumer` 통과. 분리본에서 스키마 재생성 일치와 타입, 월드 9개, 단위 테스트 5건 확인. `artifacts/engine/measure-{check,full,isolated,consumer}.log` 참조.
- 다음은 `tests/composition-signals.test.ts`를 기준으로 신호의 단위·도달 범위·축·시간 기준을 검증하고 ECS로 컴파일하는 것이다. 같은 틱의 연결은 모두 이전 값을 읽고 함께 적용하며, 잘못된 입력은 원본 경로로 진단하고 다음 틱에 회복해야 한다.

## 2026-12-20 KST · 월드 재생 시 이미 소비한 거부와 실패 이후의 입력 보존

- `1061b75` 이후 `src/engine/composition/{frame,playback,input,simulation,index}.ts`, `src/engine/{runtime,subscription}.ts`에서 0초 로드와 재생 중 소비한 입력·예약·이어진 작업의 실패 뒤로 진행한다. 진행 불가·불변식·장치 전달 실패·취소는 자동 반복하지 않는다. `timeline.tryPlayTo`, `subscribeError`, `Runtime.subscribeSimulationError`와 `inspectSimulation().diagnostics`에서 처리 여부와 현재 이력의 최근 200건을 읽는다. 과거 탐색은 조용히 다시 계산하고 앞으로 재생하면 실시간 기록의 출력도 전달한다. 시각과 수신기 재진입은 월드·입력·시계를 바꾸기 전에 검사한다. `runtime.ts`의 별도 해안선 변경은 분리했다.
- `tests/composition-playback.test.ts`, `tests/{runtime.test.ts,subscription-lifetime.mjs,ui-player.mjs}`, `docs/{algebra,game-ui,domains}.ko.md` 갱신. `artifacts/engine/transport-{before,red,rewind-red,dispose-red}.log`로 문제를 재현했다. `transport-fuzz.mjs`의 1,200개 게임에서 재생과 헤드리스 15,145프레임·오류 3,181개·출력 4,027개가 일치했다. `transport-weak.mjs`로 해제 함수를 잡고 수거한 결과 프레임 수신기·런타임과 출력 수신기 각각 128/128 생존에서 모두 0/128로 바뀌었다. `transport-weak-{before,mid,after}.log` 참조.
- `check`, `build:core`, `worlds:check`, `test:streaming` 14건과 수명 검사, `test:composition` 408건, `test:ui` 34건, `npm test` 816건, `test:consumer`, 커밋 대상 분리 검사 모두 통과. `test:composition:studio`, `test:frame-pipeline` WebGPU·WebGL, `package`와 `test:player` 11개 월드, Chrome과 Electron ASAR의 `test:ui:impact` 각각 12개 입력, `test:ui:player` 각각 19개와 11개 픽셀 비교 통과. 오류 뒤 정상 입력의 구름량은 되감아도 59.5%→72%였다. `transport-{final,isolated,studio,full,package,asar,consumer}.log`와 `transport-{ui,asar}/measurements.json` 참조.
- 다음은 헌법 3.8과 14장에 맞게 신호의 단위·범위·시간 기준·좌표를 검사하는 교차 도메인 합성이다. 음악 진폭과 긴장도에 같은 변환을 적용해 물리 틱에 중력 가속도를 공급하고, 잘못 연결한 값은 위치와 원인을 갖는 데이터로 거부한다.

## 2026-12-20 KST · 게임 규칙과 재생 관측의 주기 맞추기

- `7332141` 이후 `src/engine/composition/{schema,dsl,index,plan,frequency,schedule,recording}.ts`에서 `step: frequency(60)`과 구간당 횟수를 표현할 수 있다. 게임 타이머와 관측이 같은 정수 나머지 계산을 쓰고 `trials/dispatch.ts`는 독립 커서로 작업자 응답에서 필수 시각 누락을 확인한다. 숫자 간격의 119프레임은 기존대로, 같은 원점의 60Hz 빈도는 1초당 0초 포함 61프레임이다. `result.ts`는 스칼라와 레코드 중 레코드만 맞을 때 상세 경로를 돌려주고 여럿이 가능하면 부모 위치를 유지한다.
- `tests/composition-{observation-rate,diagnostic-limits}.test.ts`, `tests/trials-{fixture,node}.mjs`, `tests/consumer.mjs`와 `docs/{algebra,trials}.ko.md`, 기록 및 실험 스키마 갱신. `npm run schema`, `check`와 CLI 검사, `test:composition` 400건, `test:language` 33건, `worlds:check`, `test:trials` 9건과 Node 작업자 23개 전부 종료, `test:trials:browser` Chrome 11개 전부 종료, `npm test` 806건, `test:consumer` 통과. 별도 추출 트리에서 36건·타입·기존 월드·스키마 해시도 통과했다. `artifacts/engine/step-{before,red,path-red,verify,isolated,full,consumer,browser}.log` 참조.
- `step-oracle.mjs`로 1,500가지 구간·횟수의 79,178시각을 독립 BigInt 산술과 대조하고 `step-legacy.mjs`로 1,200개 게임의 15,145프레임과 오류 3,181개·출력 4,027개를 변경 전과 비교했다. 모두 일치했다. M1 Max / Node 24.18.0에서 6만 회 빈도 타이머를 36쌍 측정한 중앙값은 5.397→5.400ms다. `bench:composition`과 후속 실행은 편차가 컸다. 같은 프로세스 안에서 4,096개 엔티티와 8,192개 입력 80쌍의 변경 후/전 비율 중앙값 1.038, 단축 39쌍. `step-{base,measure,pair,numeric-paired}.log`, `step-paired.json` 참조.
- 다음은 `transport-before.log`에서 재현한 월드 실행 중단이다. 같은 시각의 `closed`, `load`를 헤드리스에서는 거부 후 계속 처리하지만 화면 타임라인은 0초 초기화 또는 1초 탐색에서 멈춘다. 소비한 명령과 예약은 한 번만 적용하고 처리 결과를 관측하게 한다. 진행하지 못한 시계와 외부 전달 실패를 자동으로 반복하지 않는다.

## 2026-12-20 KST · 부품 조립에서 호스트까지 실패를 데이터로 전달하기

- `aa76cee` 이후 `src/engine/composition/{parts,assembly,dsl,index,batch,world}.ts`와 `domains`, `network`의 선언 조립에 `composeResult`, `entityResult`, `systemResult`, `gameResult`, `batchResult`, `worldResult`, `domainResult`, `networkResult`를 추가했다. `declarations.ts`에서 데이터 검사에 성공한 부품 순서대로 결과를 풀어 첫 번째 실패를 전달한다. 이후 접근자나 잘못된 선언이 앞선 오류를 가리지 않으며, 성공한 선언에는 결과 포장이 남지 않는다. 이미 인수 평가에서 던지는 호출은 `attempt` 경계가 필요하다.
- `composition/library.ts`, `scenario.ts`, `diagnostics.ts`가 잘못된 교체의 원인과 원래 조회 행을 함께 보존한다. `tests/composition-{assembly,locations}.test.ts`로 첫 실패, 잘못된 결과 형식, 조립 순서, 도메인과 네트워크에 섞인 부품 순번, JSON·YAML 행을 대조했다. `docs/guides/language/algebra.ko.md`와 설치 소비자 타입 검사에 실사용 예제를 추가했다. `tests/consumer.mjs`의 별도 두 월드 검사는 커밋에서 분리했다.
- `npm run check`, `build:core`, `test:composition` 394건, `test:language` 33건, `worlds:check`, `schema` 전후 전체 파일 해시 일치, `test:network` 42건, `npm test` 800건, `test:consumer` 통과. 커밋 대상만 추출해 코어 빌드·타입·월드 검사와 조립 및 위치 18건도 통과했다. `artifacts/engine/assembly-{short-red,parts-red,map,wide,isolated,schema,network,full,consumer}.log` 참조.
- 다음은 `step-before.log`의 재생 관측 오차다. 60Hz 타이머와 `step: 1/60`을 합치면 반올림한 간격과 타이머의 절대 시각이 어긋나 1초간 119프레임이 생긴다. 숫자 간격을 보존하면서 `step: frequency(60)`에서 0초 포함 61프레임으로 맞추고 작업자 응답도 같은 기준으로 검사한다.

## 2026-12-20 KST · 정해진 구간에서 정확한 횟수로 실행하기

- `a9db9f7` 이후 `src/engine/composition/{frequency,dsl,schema,plan,schedule,simulation,snapshot}.ts`와 `plugins/access.ts`에 `when(frequency(60), ...)`, `frequency(60000, duration('1001s'))`를 추가했다. `every`는 기존의 정수 간격을 유지한다. 컴파일 시 구간과 횟수를 검사하고 실행 중 정수 나머지를 누적한다. 처음 활성화된 시각, 다음 예약 시각으로 복원 시 위상을 다시 계산한다. 정수 마이크로초로 표현할 수 없는 구간·실행 한도 초과·손상된 저장의 위치까지 검사한다. 횟수에 소수를 썼을 때 `trigger`로 뭉쳐지던 오류는 `trigger.count`를 가리킨다.
- `tests/composition-frequency.test.ts`에서 80가지 횟수와 구간의 정수 산술, 장기 저장 시각 129회, 같은 시각 순서, 중간 실패와 재개, ECS 참여 변경, 10만 회 제한을 비교했다. `tests/chrono-browser.mjs`, `tests/trials-fixture.mjs`, `docs/{algebra,time-and-data}.ko.md`와 11개 스키마 갱신. `docs/schemas/world.schema.json`은 별도 추출한 커밋 대상에서 생성해 해안 변경을 분리했다. 작업 트리의 별도 CLI·Studio 편집기 변경은 보존했다.
- `npm run check`와 CLI 검사, `schema`, `test:composition` 385건, `test:time` 19+6건, `test:trials` 9건과 실제 작업자, Chrome `test:time:browser` 3개 시간대와 `test:trials:browser` 11개 작업자 해제, `worlds:check` 현 트리 11개와 분리한 트리 9개, `npm test` 791건, `test:consumer` 통과. `artifacts/engine/ticks-{location-red,final,long,workers,browser,isolated,full,consumer}.log` 참조.
- `tick-{before,after}.log`에서 5분 동안 240Hz가 71,994회에서 72,000회로 맞았다. M1 Max / Node 24.18.0에서 6만 회 타이머를 순서를 바꿔가며 각각 36회 측정한 중앙값은 이전 고정 간격 5.006ms, 변경 후 고정 간격 5.204ms, 새 빈도 5.527ms였다. `bench:composition`과 별도 실행한 `ticks-pair.log`의 편차 때문에 같은 프로세스에서 재검사했다. 4,096개 엔티티·8,192개 입력 80쌍의 변경 후/전 비율 중앙값 1.013, 단축 40쌍. `ticks-{base,measure,numeric-paired}.log` 참조.
- 다음은 잘못된 횟수로 `game(...)`을 구성할 때 `compileGameResult`를 부르기 전에 예외가 나오는 경로다. 엔티티·게임 조립의 실패도 함수 합성에 바로 연결하고 중복·교체·선언 오류의 코드와 원래 위치를 유지한다.

## 2026-12-20 KST · 이벤트 필드와 명령의 자동 완성과 정의 이동

- `f749603` 이후 `src/engine/language/{index,links}.ts`, `src/engine/source-text.ts`, `scripts/language-server.ts`에서 자동 완성과 정의 이동에 같은 선언 경로를 사용한다. `payload`가 속한 규칙, 명령의 공개 필드와 기본값, 게임을 포함한 입력 기록, 권한, 관측 신호를 찾는다. 시스템이 여러 대상에 적용돼도 원본은 한 번만 나타난다. 충돌 레이어에서 수신할 수 없는 두 이벤트를 제안하던 문제를 재현하여 모든 물체가 수신할 수 있는 이벤트만 남겼다.
- `tests/composition-field-review.test.ts`, `tests/language-protocol.mjs`와 `docs/guides/tools/language-server.ko.md`에 BOM·CRLF·이스케이프·주석·같은 이름의 구역·닫힌 문서·실제 편집 후 이동 검사를 추가했다. 묶음·전달 결과·실패 경로 자료형도 검사한다. 완성은 임시 입력을 쓸 수 있고 정의 이동은 엄격하게 읽은 같은 문서 안에서만 작동한다. 원격 자료와 등록되지 않은 함수는 불러오지 않는다.
- `npm run test:language` 33건, `check`, `test:composition` 377건, `build:core`, `worlds:check` 11월드, `npm test` 783건, `test:consumer`의 설치한 언어 서버와 예제 통과. `artifacts/engine/field-links-{red,batch-red,full,consumer}.log`, `field-sweep-{red,green}.log` 참조.
- 다음은 `artifacts/engine/tick-before.log`에 재현한 주기 오차다. 기존 `every(seconds(1/60))`은 첫 1초에 59회 실행된다. 초당 횟수를 명시하면 정수 마이크로초로 처리하더라도 1초 경계에서 60회 실행되어야 한다. ECS 추가·제거, 중간 실패, 같은 시각의 입력 순서, 재생과 복원도 대조한다.

## 2026-12-20 KST · 명령별로 외부에 허용할 이벤트 필드 제한

- `17b3588` 이후 `src/engine/domains/{parameters,schema,execution}.ts`와 `composition/fields.ts`에 `recordInput(...field)`을 추가했다. 명령의 기본값 전체와 사용자가 바꿀 수 있는 범위를 컴파일할 때 검사한다. 생략 시 기본값을 쓰고 일부만 쓰거나 임의로 고정 필드를 덧붙인 요청은 상태 변경 전에 거부한다. `ai`, `streaming`, `network`가 같은 검사와 공개 규격을 사용한다. `remote.send`에 전달한 접근자가 호출되던 문제를 재현하고 수정했다. 재전송·확인은 키 순서와 무관하게 같은 값을 식별한다.
- `tests/network-order.ts`, `tests/composition-network-orders.test.ts`, `tests/network-order-http.test.ts`, `tests/network-browser.mjs`에서 상점 단가 7, 수량 3, 배송료 2.5를 적용했다. 로컬·AI·접촉·구역의 실행 스냅샷 일치. HTTP 응답 유실과 SQLite 재시작, Chrome의 WebSocket·WebRTC 재전송과 재접속, IndexedDB 재개 후에도 첫 주문의 잔액 26.5와 배송 1건을 확인했다. 허용한 거부 사유와 비공개 사유도 따로 검사했다.
- `npm run schema`로 행동·도메인·네트워크·프로토콜·방 5종을 갱신했다. 기존 월드와 병행 중인 CLI 변경은 제외했다. `check`, `test:composition` 371건, `test:network` 42건, `test:network:browser`, `test:streaming` 14건 및 수명 검사, `test:streaming:browser`, `worlds:check` 11월드, `npm test` 777건, `test:consumer`의 설치 예제까지 통과했다. 별도 CLI 타입 검사의 수치 전용 타입 3곳은 병행 변경 `c88adb5`에서 해소됐다. `artifacts/engine/order-{transport-before,projected,full,consumer,final-browser,browser,cli-refresh}.log` 참조.
- 다음은 편집기가 같은 이벤트의 수신 규칙과 명령을 찾아 필드의 이름·형식·범위를 제안하고 원래 정의로 이동하는지 JSON·YAML, 실제 표준 입출력 언어 서버와 설치 패키지에서 검사한다.

## 2026-12-20 KST · 선언한 이벤트 묶음을 같은 틱에서 순서대로 처리

- `da16a1c` 이후 `src/engine/composition/{batch,buffer,event-pages,simulation,input,index}.ts`에 `batch(message(...), ...)`와 `cues(seconds(2), orders)`, `run.eventBuffer(capacity)`를 추가했다. `append`는 묶음 전체를 검사한 후 원래 순서를 유지하는 원형 큐와 이벤트별 1 KiB 숫자 열에 넣는다. 대상 세대를 확인하고 전체 전송은 실행 시점에 대상을 찾는다. 구조가 바뀌면 다시 연결한다. 대기 중인 행은 `pending`으로 별도 저장하며 롤백·폐기는 큐와 실행의 연결을 끊는다.
- `drain`은 한 건씩 확정하고 이전 단계의 출력과 오류를 함께 반환한다. 기본 중단과 `onError:'continue'`, `maxItems`, 취소를 지원한다. 처리 중 재진입을 거절한다. 불변식 위반에 진단 콜백 실패가 겹치면 남은 1건을 소비하던 현상을 재현해 실행기의 중단 상태로 판단하도록 고쳤다. `tests/composition-buffer.test.ts`, `tests/event-buffer-{mix,lifetime,bench}.mjs`, `docs/guides/language/algebra.ko.md`와 `batch`·`delivery` 스키마, 생성·검사·패키지 스크립트와 설치 소비자를 갱신했다. 공용 파일에서 기존 월드와 그래픽 스크립트 변경을 제외했다.
- `npm run test:buffer` 22건, 64개 시드·24,164명령·6,986오류·2,048시점의 직접 전송 대조, 256개 버퍼를 보관한 GC 검사 384대상 잔존 0개. `schema`, 두 `everlight-inspect --schema` 파일 대조, `check`, `test:composition` 365건, `worlds:check` 11월드, `npm test` 770건, `test:consumer` 통과. `artifacts/engine/buffer-{declared,corners,budget-before,budget,regression,full,consumer,mix-final}.log` 참조.
- `bench:buffer`의 같은 불변 묶음 4,096건을 M1 Max / Node 24.18.0에서 교대로 64회씩 측정했다. 중간 구현 대비 반복 `append`와 소비 중앙값 6.611→1.112ms, 직접 전송 1.874ms, 개별 `push`와 소비 2.716ms. 숫자 페이지 57,344바이트 재사용. 이동 가능한 JSON은 매번 읽는다. `bench:composition`의 숫자 입력은 별도 프로세스에서 편차가 커서 같은 프로세스에서 시나리오별 전후 80쌍을 재검사했다. `artifacts/engine/buffer-{repeat-abba,abba,numeric-paired}.log` 참조.
- 다음은 도메인 명령에서 여러 필드의 기본값과 외부 입력 허용 범위를 분리하는 작업이다. 사용자가 수량을 바꿔도 호스트의 지정 단가를 바꿀 수 없는지 로컬과 실제 통신에서 대조하고, 재전송·확인·방 복원 때 같은 영수증만 관측하는지 검증한다.

## 2026-12-20 KST · 여러 수치 필드를 갖는 이벤트와 입력 기록의 보존

- `06d228a` 이후 `src/engine/composition/{argument,fields,dsl,schema,calculation,plan,input,recording,simulation,frame,continuation,snapshot,index}.ts`와 `src/engine/{declarations,scenario,runtime}.ts`를 갱신했다. `event('receive', field('quantity', integerInput(1,80)), field('price', numberInput(0,100)))`을 `payload('quantity')` 등으로 읽는다. 같은 이벤트의 수신자가 이름과 범위에 동의하는지 연결할 때 검사한다. 순서는 무관하다. 숫자 한 개는 기존 기본값 1을 유지한다. 시나리오는 시간순 정렬 전에 조회 행과 필드 경로를 보존한다. 대기 중인 입력과 병렬 합류·복구는 기록을 분리하고 부모와 내용까지 대조한다.
- `src/engine/{network/{link,room,server},streaming/{contacts,session},domains/{schema,execution}}.ts`가 호스트 입력을 받고 단일 숫자 전용 전송 경로의 오연결을 거부한다. `tests/composition-fields.test.ts`에서 초기 5개 실패와 비동기 방에서 수량 3, 단가 2.5가 전송 직후 변경된 단가 33을 읽어 금액이 99가 되는 현상을 재현했다. 입장 전에 값을 복사하도록 고친 후 7.5로 복원되고 잘못된 새 명령이 저장 버전을 올리지 않는다. 순환 신호와 누락된 카탈로그 버전은 테스트 설정을 수정했다. `tests/composition-integrity.test.ts`는 기존 변조 전에 숫자임을 단언한다. `docs/guides/language/algebra.ko.md`의 예제와 `tests/consumer.mjs` 타입 검사, 생성 스키마 15개를 갱신했다. 지형 변경과 추가 월드 검사는 분리했다.
- `npm run check`, `schema`, `test:composition` 353건, `worlds:check` 11월드, `test:trials` 9건과 작업자 종료, `test:network` 35건, `npm test` 758건, `test:consumer` 통과. 별도 인덱스 복사본에서 `schema`를 다시 만들고 타입·9월드·새 검사 10건 통과. `node artifacts/engine/old-new-recording.mjs`의 숫자 입력 1,200게임 15,145프레임이 이전과 일치했다. M1 Max · Node 24.18.0에서 `bench:composition`과 같은 8,192회 입력을 교대 측정했다. 4,096개 엔티티 중앙값은 전후 4.554/3.573ms로 나왔으나 병행 부하가 있어 속도 향상으로 해석하지 않는다. `artifacts/engine/typed-{declared,wide-red,regression,network,full,consumer,isolated,numeric-oracle,abba}.log` 참조.
- 다음은 현재 틱에서 서로 다른 형식의 명령을 순서대로 소비하는 [이벤트 버퍼](../roadmap/execution.ko.md#runtime)다. 일반 호출과 상태·알림·오류를 대조하고, 중간 실패 또는 중단 후 이미 소비한 입력을 반복하지 않는지 검사한다.

## 2026-12-20 KST · 실험과 구역을 원문에서 검사하고 게임에 연결된 이름 제안

- `2f71414` 이후 `src/engine/{review,diagnostics,language/index,language/links,streaming/index,streaming/inspection,trials/index,trials/schema}.ts`에서 실험과 구역을 일반 게임으로 잘못 읽던 문제를 고쳤다. `until(seconds(0.5))`은 각 기록의 끝만 제한해 미래 명령의 연결 검사를 유지한다. `reviewer().validate`는 규칙을 실행하지 않는다. 미리보기의 미처리 오류는 실제 입력이나 실행과 원인 규칙을 연결한다. `plan.inspect()`는 구역을 연결하고 `plan.inspect(1)`은 인라인 게임만 독립적으로 진행한다. 저장소와 로더는 열지 않는다. 구역별 병행 분기와 원인은 같은 게임 안에서 찾는다.
- `src/studio/SourceInspector.tsx`, `scripts/inspect-game.ts`, `docs/{language-server,streaming,trials}.ko.md`와 `tests/{composition-batch-review.test.ts,language-protocol.mjs,studio-source.mjs}`를 갱신했다. `package.json`과 `tests/consumer.mjs`는 관련 경로만 포함했다. CLI 패키지와 지형의 기존 변경을 보존했다. 언어 서버의 값 제안은 실험이나 물체의 바깥 참조를 편집할 때 완성된 게임만 연결하고 실제 컴포넌트·대상 규칙·시스템 열을 사용한다.
- 첫 7개 실패, 별도 자동 완성 실패 2개, 구역 CLI의 `schema.invalid`를 재현했다. YAML 중복 객체를 별칭 없이 쓰고 실패한 병행 그룹을 바깥 복구 규칙으로 받는 사례로 검사했다. `npm run test:language` 27건, `check`, `test:composition` 343건, `worlds:check` 11월드, `npm test` 748건 통과. `test:consumer`는 임시 설치 후 LSP 수정·완성, 시간 제한을 둔 두 작업자 실행과 외부 구역 검사, 문서 예제를 확인했다.
- Chrome과 `npm run package` 후 Electron 양쪽의 `test:studio:source`가 실험 0.5초 성공 → 1초 오류 입력·복구·거부 선택, 구역 3개 중 실행 2개와 외부 에셋 1개, 원문 이동과 작업자 21개 해제 후 잔존 0개를 확인했다. `test:composition:studio`와 `test:frame-pipeline`의 WebGPU·WebGL 2, ASAR `test:player` 11월드 통과. `artifacts/engine/batch-{review-first,route-before,inspect-before,review-more,review-scenes,review-desktop,review-consumer,review-full}.log`와 `batch-review-web/{coast,trial-cause}.png` 참조.
- 다음은 [런타임의 타입별 이벤트 일괄 처리](../roadmap/execution.ko.md#runtime)다. 한 시각의 여러 입력과 앞서 확정한 출력, 중간 거부, 원자적 실패를 일반 실행과 대조한다. 타입별로 보관하되 시간순·선언순을 보존하고 버퍼 재사용·한도·재진입 시의 상태를 확인한다.

## 2026-12-20 KST · 같은 실험을 Node와 브라우저의 여러 작업자에서 실행

- `70542c4`의 순차 계획에 `plan.dispatch(nodeWorkers(4))`와 `webWorkers(4)`를 연결했다. `src/engine/trials/{index,dispatch,capture,node,node-worker,web,web-worker}.ts`에서 독립 기록을 1~16개 작업자에 나누며 각 작업자가 한 게임 계획을 재사용한다. 작업 정책으로 기한·재시도·취소·해제를 적용하고, 응답을 원본 ID·시간표·커서·열·사건에 맞춰 확인한 뒤 선언 순서로 게시한다. 개별 한도 오류의 실행 번호도 원본으로 돌린다. 한 게임 안의 명령 간 병렬 처리는 범위 밖이다. `scripts/{inspect-game.ts,core-package.mjs}`의 `--workers`와 `docs/guides/tools/trials.ko.md`, `package.json`, `tests/consumer.mjs`의 관련 부분만 반영했다. 별도 `packages/cli` 작업은 수정하지 않았다.
- `tests/composition-{trial-workers,inspect}.test.ts`, `tests/trials-{fixture,node,browser,bench}.mjs`를 추가·갱신했다. 첫 미구현과 재현 로그는 `artifacts/engine/trial-{jobs-red,node-before,web-before,cli-before,overflow-before}.log`다. 표준 입력의 `--input-type` 상속에 의한 파일 작업자 실패를 고쳤다. 27개 고밀도 기록에서 먼저 온 두 작업자의 400만 값 초과를 늦은 실패가 덮던 문제를 재현하고 즉시 `trial.reportLimit`으로 종료하는지 검사했다.
- `npm run test:trials`에서 Node 작업자 23개·최대 동시 4개, 취소·기한·강제 종료와 재실행 후 잔존 0개다. `npm run test:trials:browser` Vite 배포 빌드와 Chrome에서 로딩 중 취소·503·응답 손상 후 재실행을 확인했다. 최종 `node tests/trials-browser.mjs`에서도 관측한 작업자 11개 모두 종료됐다. `npm run check`, `worlds:check`, `test:composition` 332건, 별도 CLI의 trials·recordings 10건, `test:consumer`의 임시 설치 후 스레드 실행·IR·문서 예제가 통과했다. `node artifacts/engine/trial-jobs-fuzz.mjs`로 1,200게임·3,600실행·35,422프레임의 순차/분할 보고서와 일반 재생 열을 대조했다. `artifacts/engine/trial-{overflow-done,jobs-core,jobs-consumer,web-final,jobs-fuzz}.log` 참조.
- `npm run bench:trials`와 수정 후 `node tests/trials-bench.mjs` 각 ABBA 3회, M1 Max·Node 24.18.0에서 작업자 4개 시작·해제 포함. 최종 1,024회 갱신은 순차 0.51ms, 병렬 83.31ms, 8,388,608회는 순차 756.00ms, 병렬 404.25ms가 중앙값이었다. 큰 입력을 새 프로세스로 각각 1회 실행했을 때 최대 상주 메모리 134,720KiB와 366,864KiB. 총 할당 바이트는 측정하지 않았다. `artifacts/engine/trial-bench-{first,final}.log`에 원표본을 남겼다. 자동 분할은 하지 않는다.
- 다음은 선언 검사와 언어 서버에서 실험과 구역 선언을 연결한다. 규칙을 실행하지 않는 검증과 실제 미리보기를 구분하고, 두 번째 실행 또는 구역에서 난 오류와 원인을 정확한 원문에 대응시킨다.

## 2026-12-20 KST · 여러 재생의 선택 열과 사건 기록

- `d19c655`에서 이어 `src/engine/trials/{index,schema,capture}.ts`에 `trials(game, ref(...), seeds(...), trial(...))`과 `compileTrialsResult`를 추가했다. 각 시드와 입력은 독립적인 실행기를 가지며 `ticks`, 다음 입력 위치, 선택한 열에 대응하는 판정·출력·효과·처리 여부가 있는 오류를 순서대로 보존한다. `src/engine/composition/{recording,events,simulation,modifiers}.ts`와 `src/engine/network/room-state.ts`가 동일한 시간 순회와 사건 스키마를 공유한다. `src/engine/declarations.ts`의 순회 잔량으로 실행당 25만 값, 전체 400만 값의 한도를 검사한다. 한 실행의 초과는 해당 행의 `trial.captureLimit`으로 남겨 뒤 실행을 계속한다.
- `scripts/{schema.mjs,inspect-game.ts,core-package.mjs}`, `docs/{trials.ko.md,trials.schema.json,trialReport.schema.json}`, `tests/composition-{trials,inspect}.test.ts`와 패키지·소비자 검사의 관련 부분만 포함했다. 기존 별도 CLI 작업, 지형·월드 변경은 유지했다. 최초 미구현 실행계획과 이후 검사 증거는 `artifacts/engine/trials-{no-plan,first,schema,consumer,full,equivalence}.log`에 있다.
- 관련 11건, `npm run check`, `schema`와 기존 월드 스키마 바이트 비교, `worlds:check` 11월드, `test:composition` 326건, `test:network` 35건, `npm test` 731건 통과. `test:consumer`가 코어 빌드·임시 설치 후 문서 예제와 `everlight-inspect`의 파일 실행·IR·스키마를 대조했다. `node artifacts/engine/old-new-recording.mjs`의 1,200게임·15,145프레임에서 재생 차이 없음. `node tests/composition-recording-bench.mjs`와 `npm run bench:composition` 완료.
- 다음은 `tests/composition-trial-workers.test.ts`에 먼저 정의한 역순 완료, 취소, 재시도, 응답 손상 시나리오를 실제 Node와 브라우저 작업자까지 연결한다. 동일 선언으로 순차 보고서와 매 행을 대조하고 종료 후 잔존 작업자가 없는지 검사한다.

## 2026-12-20 KST · 재사용 가능한 입력 기록과 독립 재생

- `742d46b` 이후 `src/engine/composition/{recording,verifier,input,simulation,frame}.ts`, `src/engine/{scenario,intent/index}.ts`에서 `plan.withInputs({seed, inputs})` 다음에 `replay({through, step, samples})`를 합성하거나 `plan.replay(spec)`로 함께 검사할 수 있다. 시나리오와 Player의 되감기는 검증된 명령을 재사용한다. 각 실행은 상태·커서·관찰자·난수·예약을 공유하지 않는다. AI 의도 평가는 연결한 계획을 재사용하고 `verifyReplay`는 여전히 독립적으로 두 번 컴파일한다. `scripts/{schema.mjs,core-package.mjs,inspect-game.ts}`, `docs/{algebra.ko.md,time-and-data.ko.md,recording.schema.json}`, `tests/consumer.mjs`의 관련 부분만 반영했다.
- `tests/composition-recording.test.ts`의 최초 4건 및 후속 3건 실패에서 재생 중 getter 2회 호출과 편집기 변경으로 실행 중 기록 3이 35로 바뀌는 문제를 확인했다. 55건, 타입 검사, `npm run schema`와 CLI 출력 대조, 11월드, 합성 321건, CLI 관련 18건 통과. 이전 빌드와 새 전체·부분 합성 양쪽을 `node artifacts/engine/old-new-recording.mjs`로 대조했다. 생성한 1,200개 게임의 15,145프레임에서 오류 3,181건·출력 4,027건·동일 시각의 추가 프레임 577개를 포함해 일치했다.
- `node tests/composition-recording-bench.mjs`는 M1 Max, 4,096개 엔티티와 개별 입력 4,096개, ABBA 순서 각 16회에 매번 모든 결과를 검사한다. 1회 연결 11.99ms. 같은 새 빌드에서 매번 검증하는 준비 3.60ms와 재사용 0.25ms가 중앙값이다. `npm run bench:composition`, `package`, `test:consumer`, `test:composition:studio`와 `test:frame-pipeline` 통과. Chrome HUD 15건, ASAR 11월드 및 HUD 7건·피격 12입력 통과. `artifacts/engine/record-{before,first,bind-before,linked,core,baseline,measure,player,studio,consumer,cli}.log`와 `record-measure.json` 참조.
- 다음은 [병렬 실행 검증](../roadmap/execution.ko.md#검증-예시)이다. 서로 독립인 재생 작업을 명시적으로 선언하고, 실행 환경에 따라 같은 순차 계획과 실제 여러 작업자의 결과를 선언 순서로 비교한다. 작업 취소나 일부 실패에서 자원 반환과 다른 결과의 일관성을 검증한다.

## 2026-12-20 KST · 선언·재생·원인 데이터를 검사하는 공통 순회

- `d7eee94` 이후 `src/engine/{declarations,writing,result,composition/input,chrono/composition,game-data/catalog,world}.ts`의 객체 입력을 검사했다. 접근자와 숨겨진 값, 비어 있는 배열 위치, 순환과 한도를 데이터 경로로 보고한다. 공유 객체는 펼쳐진 횟수만큼 세고 독립된 카탈로그 행과 시뮬레이션은 별도 한도를 갖는다. 오류 원인은 분리한 뒤 결합하고 동결한다. `docs/{algebra,time-and-data}.ko.md` 갱신. `world.ts`는 `defineWorld` 검사와 import 두 줄만 커밋하며 그래픽·해안·다른 작업자의 CLI 변경은 보존한다.
- `tests/composition-declaration-boundaries.test.ts`로 기존 4건과 추가 3건 실패를 확인했다. 순환 오류의 기존 `RangeError`와 깊이 안내를 지켜야 한다는 회귀 1건을 수정했다. 56/57단계의 원인, 합친 오류 한도, 126,000개 값이 담긴 독립된 두 행, 4,294,967,295칸을 주장하는 희소 배열을 검증했다. `artifacts/engine/data-tree-{base,before,first,compat,wider-before,wider}.log` 참조.
- `npm run check`, 관련 63건, `test:composition` 314건, `test:game-data` Go·SDK 및 15건, 11개 월드, `test:time` 19건과 6건, `test:network` 35건, `npm test` 719건, `test:consumer` 통과. `data-tree-net-full.log`와 `data-tree-consumer.log` 참조.
- `npm run bench:composition`과 별도 재측정 `node --expose-gc artifacts/engine/measure-declarations.mjs`에서 양쪽 상태를 검사했다. M1 Max, 4,096개 엔티티, ABBA 순서 각 16회 중앙값. 원시 객체 컴파일 123.01 → 150.81ms, 입력 4,096개 준비 2.77 → 5.38ms, 입력 8,192회 전달 15.20 → 15.98ms. `data-tree-metrics.json`은 같은 프로세스에서 GC를 요청하고 검사를 포함한 비교다. `data-tree-abba.log`의 별도 프로세스 결과와 절대 시간을 섞지 않는다.
- 다음은 `GamePlan`에서 한 번 검사한 입력과 시간 격자를 독립된 재생에 공유하는 것이다. 재생 명세의 접근자부터 차단하고, 동시·교차 실행과 기존 `replayFrames`에서 오류·결정·출력·상태 순서가 같은지 검사한 뒤 준비 비용을 재측정한다.

## 2026-12-20 KST · 대량 스키마 오류와 선언 검사 작업의 수명

- `0e47d3c` 이후 `src/engine/{result,diagnostics,diagnostic-page,authoring,composition/input}.ts`에서 검증별 오류 상세를 첫 200건으로 제한하고 생략 수를 첫 항목에 보존한다. 재생의 각 빨간 표시가 `inputs` 아래 원본을 가리킨다. `scripts/{inspect-game,language-server}.ts`, `src/studio/SourceInspector.tsx`와 `docs/{algebra,language-server}.ko.md`에 반영했다. 호스트가 던진 엔진 오류 흉내 객체에서 getter를 실행하거나 예외를 재발생시키지 않는다.
- `tests/composition-{diagnostic-limits,inspect}.test.ts`, `tests/language-protocol.mjs`, `tests/studio-source.mjs`에서 36,000건, 경계값, 중첩 원인 수, 243건 중 200건과 마지막 원문 `199`를 검증했다. WebGL2에서 중지 검사 중 작업이 먼저 완료되는 경합 및 같은 버튼 재사용을 재현했다. 실행·중지 DOM 요소를 구분하고 같은 이벤트 턴에서 실제 작업을 취소한다. SwiftShader 재현은 창 열기 중 시간 초과했다. 실제 Chrome 기본 경로와 `GL=1` 및 ASAR에서 검사 작업자 17개를 각각 관찰했고 닫은 뒤 모두 0개였다.
- `npm run check`, `test:language` 13건, `test:composition` 305건, `worlds:check`, `package`, `test:consumer`, `test:studio:source`, `test:composition:studio`, `test:frame-pipeline`(두 경로), `test:player`(11월드), `npm test` 710건 통과. `artifacts/engine/error-{size-post,host-before,host-green,size-asar,size-consumer}.log`와 `errors-{studio,studio-race,studio-actions,studio-fixed,full}.log` 참조.
- 다음 작업은 컴파일·출력·입력에 같은 데이터 경계를 적용하는 것이다. `tests/composition-declaration-boundaries.test.ts` 별도 4건 실패. 컴파일과 재생에서 getter 호출 2회·1회, 순환 원인 연결의 무한 반복과 호출자 객체의 동결을 `data-tree-{before,base}.log`로 확인했다. 이 테스트는 앞의 710건 이후에 추가했다.

## 2026-12-20 KST · 오류 관찰 결과와 예약 작업 소비 여부

- `87fa940` 이후 `src/engine/composition/{input,simulation,schedule}.ts`, `src/engine/{streaming/session,persistence/watch}.ts`, `docs/{algebra,streaming}.ko.md`에 처리된 오류와 미처리 오류를 구분했다. `onError(error, handling)`의 두 번째 값은 `handled` 또는 `unhandled`다. `tryPrepare`, `tryCreate`, `tryRead`, `trySnapshot`을 추가했다. 입력·수명·자원 제한의 오류 코드, 작업별 `committed`, 타이머·대기 작업의 `consumed`와 재생 위치 `replayCursor`를 제공한다.
- `tests/composition-error-boundaries.test.ts` 첫 5건 실패. 실시간과 재생 여부를 오류에 넣었더니 같은 행동의 진단이 달라져 기존 2건이 실패했다. 입력 종류는 동일하게 유지하고 소비 위치는 실행기에서 분리했다. 오류가 생긴 재생 명령 전체를 선택하고, 저장 정책의 잘못된 참조에서 `save.unknownReference`와 원인 `ecs.component`를 함께 보존했다. `tests/composition-autosave.test.ts`에 원인 검사를 추가했다.
- 관련 21건, `npm run check`, `test:composition` 298건, `worlds:check`, `bench:composition`, `test:consumer` 통과. `artifacts/engine/error-boundaries-{red,first,check,green}.log`, `errors-consumer.log` 참조.
- 다음으로 진단 개수가 큰 입력을 처리한다. `tests/composition-diagnostic-limits.test.ts` 첫 4건 실패. 36,000개 형식 오류를 담으려다 `compileGameResult`가 예외를 던지는 문제를 `artifacts/engine/error-size-{repro,before}.log`에 재현했다. 상세 진단을 200건으로 제한하고 생략 수와 세부 입력 경로를 보존한다.

## 2026-12-20 KST · 구역 경계의 첫 접촉과 동적 위치의 공간 인덱스

- `a640c9c` 이후 도메인의 `sphere`와 `sweep`을 `src/engine/streaming/{schema,index,contacts,session}.ts`의 `probe`와 `act`로 연결했다. 구역 좌표에서 월드 좌표로 옮기고 `src/engine/domains/spatial.ts`로 레이어별 후보를 좁힌다. 비활성 구역의 물체가 앞설 수 있으면 `stream.unloaded`로 거부한다. 활성 구역의 실시간 신호를 읽고 한 대상에만 입력한다. 동적 수평 위치는 영역 내의 상·하한이 필요하고, 물체 자체의 이동 궤적은 계산하지 않는다. `docs/guides/gameplay/streaming.ko.md`의 예제를 설치 검사에서 실행했다.
- `tests/composition-streaming-contacts.test.ts` 5건 실패 후 독립적인 이차방정식 전수 계산 2,400경로와 대조했다. `src/engine/domains/physics.ts`의 작은 거리에서 제곱값이 0이 되거나 역수가 발산하던 문제도 재현했다. `tests/composition-domain.test.ts`는 최솟값까지 동일한 접촉 비율 0.5를 확인한다. `tests/streaming-browser.mjs`에서 Chrome 요청의 1/3 지점에 경계를 넘어 만난 부두가 재시작 후 한 번만 응답했다.
- `npm run bench:streaming`은 Apple M1 Max, Node 24.18.0, 4,096개 물체와 25개 활성 구역, 높이 신호를 사용하는 고정 경로 512건이다. 전체 경계 폭과 중심 분포를 기준으로 공간을 나누는 두 방식을 번갈아 각각 16회 측정해 중앙값 49.029ms와 1.935ms를 얻었다. 전수 검색과 모두 335건의 접촉 정보가 일치했다. 특정 입력의 질의 시간이며 로딩과 컴파일은 제외했다.
- `npm run check`, `schema`, `worlds:check`, `test:streaming` 14건과 수명 검사, `test:streaming:browser`, `bench:composition`, `test:composition` 293건, `test:ui` 32건, `test:network` 35건, `npm test` 698건, `test:consumer` 통과. `artifacts/engine/{sweep-scale-before,sweep-scale,stream-contacts-red,stream-abba,stream-contact-regression,stream-contact-consumer,stream-integration}.log`와 `stream-contact-browser/results.json` 참조. 이전 월드 스키마와 다른 스크립트는 보존했다.
- 다음은 오류 경계다. `onError` 관찰자가 받은 미처리 실패가 `world.drain()`에서 복구된 오류로 표시되지 않게 구분하고, 알려지지 않은 이벤트·시드·시간·재진입의 안정적인 오류 코드와 확정 여부를 검증한다.

## 2026-12-20 KST · 월드 구역 선택과 엔티티의 해제·재방문

- `58a3982` 이후 `src/engine/streaming/{schema,index,session}.ts`에서 `streaming`, `grid(meters(64), 1)`, `chunk`, `asset`을 `everlight-engine/streaming`으로 공개했다. 선택한 구역만 로드하고 방문 중의 로컬 시계·규칙·효과·난수·대기 상태를 구역 단위로 보관한다. `src/engine/persistence/index.ts`의 `find`는 슬롯 부재와 저장소 오류를 구분한다. 새 구역에 실패하면 이전 실행기를 보존하고 대기 중인 새 출력을 폐기한다. 이미 확정한 쓰기는 `context.saved`에 남는다. 각 구역의 게임은 독립적이며 시간은 호스트가 진행한다. `docs/{streaming,persistence}.ko.md`에 예제와 한계를 기록했다.
- `tests/composition-streaming*.test.ts`는 모듈 미구현과 첫 실행 실패의 확정 여부 누락을 먼저 재현했다. ES2023 타입 검사에 맞게 테스트의 비동기 도구와 배열 유형을 정리했다. SQLite 파일을 세 번 닫았다 열어 50개 구역을 125회 이동하며 전수 검색과 별도 거래·시간 장부를 대조했다. `tests/streaming-lifetime.mjs`에서 128회 방문 중 활성 리스너 한 개, 정지 후 0개. `tests/streaming-browser.mjs`는 HTTP 취소·503 재시도·404와 탭 재시작을 검사했다. IndexedDB에서 750000틱에 재개한 배가 2초에 한 번 도착했다.
- `npm run test:streaming` 9건과 수명 검사, `test:streaming:browser`, `check`, `schema`, `worlds:check`, `test:composition` 287건, `test:consumer` 통과. `scripts/{core-package.mjs,schema.mjs,inspect-game.ts}`와 설치 검사에 스키마를 포함했다. `--schema=streaming`이 생성 파일과 일치한다. 기존 월드 스키마, 두 월드 이름 검사와 다른 실행 스크립트는 커밋에서 제외했다. `artifacts/engine/stream-{initial,first,routes,core,publish-before,final,consumer,browser}.log`와 `stream-browser/results.json` 참조.
- 다음으로 구역을 건너는 연속 충돌 질의를 기존 물리 연산과 연결한다. 미방문 구역을 통과로 오인하지 않고 같은 경로를 전부 불러온 상태와 대조한다.

## 2026-12-20 KST · 구독 해제 후 실행기와 리스너 수명

- `a756fcc` 이후 구역을 떠나도 해제 함수를 보관하면 콜백 128개와 실행기가 남는 문제를 재현했다. 이전 해제 함수를 다시 호출하면 동일 함수의 새 구독까지 제거했다. `src/engine/composition/simulation.ts`에서 구독별로 한 번만 동작하는 해제 함수를 공유하고, 슬롯 삭제·롤백·폐기에서도 연결을 끊는다. 유효한 구조 편집으로 옮겨 간 구독은 유지한다. `docs/guides/language/algebra.ko.md`에 동작을 기록했다.
- `tests/composition-ecs.test.ts`에서 재등록 후 알림을 기대한 [7,17] 대신 [7]만 받던 실패를 고쳤다. `npm run build:core && node --expose-gc tests/subscription-lifetime.mjs`로 이전 코드의 롤백 후 참조 잔존과 수정 후 롤백·삭제·폐기·직접 해제 네 경로의 콜백 및 실행기 회수를 대조했다. `npm run check`, 구역 변경을 포함한 `test:composition` 287건, `test:ui` 32건 통과. `npm run bench:composition`과 전후 교차 측정에서 표본별 증감 방향이 달랐다. 일반 이벤트 처리의 속도 차이는 결론 내리지 않는다. `artifacts/engine/{subscribers-before,pre-subscription,subscribers-abba,subscribers-ui,stream-lifetime}.log` 참조.
- 진행 중인 구역 API와 설치 소비자 검사를 다음 커밋으로 분리한다. `npm run test:streaming`, `npm run test:consumer`에서 재방문과 문서 예제를 확인한다.

## 2026-12-20 KST · 서버 저장 파일의 읽기 전용 진단과 공개 상태 확인

- `5d10f97` 이후 `src/engine/network/{room,room-state,link,room-inspect,index}.ts`, `review.ts`, 언어 도구·진단, `scripts/inspect-game.ts`, `src/studio/SourceInspector.tsx`를 연결했다. 호스트 전용 `archive()`, `inspectRoom`, `projectRoom`을 추가했다. 분리된 실행기에서 검증하고 조회한 시점까지 진행한다. 저장된 미전달 출력과 새 출력은 구분하고 외부 전달과 저장은 수행하지 않는다. 원본은 권한과 비공개 상태가 포함된 운영 자료다. `docs/guides/gameplay/network.ko.md`에 경계를 기록했다.
- `tests/composition-room-review.test.ts`는 공개 함수가 없어 실패한 뒤 3건 통과. `tests/studio-source.mjs`로 WebGPU·WebGL·패키징한 Studio에서 market 저장의 미전달 1건, 새 출력 0건을 확인했다. 손상된 번호 259는 331행 25열로 이동한다. `tests/consumer.mjs`의 설치한 도구도 검증했다. 기존 두 월드 이름의 단언은 커밋에서 제외했다.
- `npm run check`, `test:language` 13건, `test:composition` 277건, `worlds:check`, `test:studio:source`, `test:composition:studio`, `test:frame-pipeline`, `package`, `test:player` 11개 월드, `test:consumer` 통과. `artifacts/engine/room-{review-before,review-core,studio,asar,review-consumer}.log`와 `room-{studio,gl,asar}/result.json` 참조.
- 다음으로 엔티티가 있는 구역을 불러오고 해제한 뒤 돌아와 재개한다. 시간·효과·대기 작업·난수와 저장 실패 시 기존 구역 보존을 연속 실행과 대조한다.

## 2026-12-20 KST · 서버 재시작을 견디는 명령 처리와 미전달 출력

- `e496406` 이후 `src/engine/network/{room-state,room}.ts`와 서버·HTTP·채널에 `plan.rooms(store).create/resume`을 연결했다. 새 입력은 격리된 실행기에서 처리하고 저장소의 조건부 쓰기로 게임·권한·최근 처리 결과·출력을 확정한다. 부정확한 쓰기 응답과 경합은 더 이상 서비스하지 않고 재개 후 조회한다. `outbox`와 `acknowledge`로 외부 전달을 분리했다. 한 저장 번호의 출력 전체가 전달돼야 확인한다. 알림 대상은 슬롯·저장 번호·출력 순서로 중복을 구별해야 한다. 모든 입력마다 상태를 복제하므로 고빈도 위치 갱신의 성능은 보장하지 않는다.
- `tests/composition-network-room.test.ts`, `tests/network-room-http.test.ts`, 채널과 브라우저 검사, `docs/{room.schema.json,network.ko.md}`, 생성·배포·검사 스크립트와 설치 검사를 추가했다. 첫 실행 6건 실패 뒤 구현했다. ES2023 호환 오류를 고쳤다. 초기 비동기 채널 검사가 종료되지 않아 해당 테스트 프로세스를 정리했다. 늦은 접속도 해제하고 3초 한도를 설정했다. 브라우저의 WebRTC 주문을 IndexedDB 재시작 후 대조했다. 별도 프로세스를 SQLite 확정 직후 종료하고 새 HTTP 서버에서 기존 응답과 잔액 12·수량 2를 찾아 DB 행과 대조했다. 출력 4096건을 넘는 요청은 새 번호나 상태를 소비하지 않았다.
- `npm run check`, `build:core`, `schema`, `worlds:check`, `test:composition` 274건, `test:network` 35건, `test:network:browser`, `npm test` 679건과 `test:consumer` 통과. `artifacts/engine/room-{initial,linked,http-before,http,pressure,core,suite,integration,consumer}.log`와 `room-browser/results.json` 참조. `--schema=room` 출력 일치. 기존 월드 두 개의 소비자 검사와 월드 스키마는 커밋 대상에서 제외했다.
- 다음으로 저장 파일을 데이터베이스에 쓰지 않고 검사한다. 처리 기록·대기 출력 개수와 향후 출력을 구분하고, 권한·손상된 영수증의 원본 위치를 Studio 및 설치한 검사기에서 확인한다.

## 2026-12-20 KST · 재접속 후 명령 재실행 없이 원래 처리 결과 조회

- `d64b6b7` 다음으로 `src/engine/network/{server,client,schema,transport}.ts`에 `replica.confirm`과 `remote.confirm`을 추가했다. 최근 64개 요청의 응답을 상대별로 보관해 연결을 다시 열어도 조회한다. 외부 조회는 현재 세대, 안쪽 응답은 원본 세대와 번호를 검사한다. 미처리·다른 요청·만료·권한 오류를 구분한다. 이전 접속의 입력을 `send`로 실행하지 않는다.
- `tests/composition-network-confirm.test.ts` 3건을 먼저 실패시켰다. 테스트에서 입력 배열의 타입 추론 오류를 해결하고 `check`, `schema`와 `build:core`, `worlds:check`, `test:composition` 266건, `test:network` 26건, `test:network:browser` 및 새 가이드의 `test:consumer` 통과. 실제 HTTP에서 앞서 처리한 입력이 전송 제한 후 조회됐고 Chrome WebSocket과 WebRTC에서 접속 세대 2가 1의 결과를 확인했다. `artifacts/engine/confirm-{before,matched,check,final,http,consumer}.log` 및 `confirm-browser/results.json` 참조. 프로토콜 스키마와 `docs/guides/gameplay/network.ko.md`를 갱신했다.
- 새 서버에 게임만 넘기는 `plan.resume`은 종전대로 입력 기록을 복원하지 않는다. 다음으로 저장소에 게임·처리 기록·미전달 출력을 한 번에 기록하는 선택형 서버를 구현한다. 응답을 잃은 시점에 종료해도 주문을 추가로 실행하지 않고 원래 결과를 조회하며 경합과 저장 실패 시 임시 상태가 공개되지 않아야 한다.

## 2026-12-20 KST · 함수 합성으로 공유한 값을 다시 읽을 수 있는 선언 출력

- `5afe283` 검증에서 가격 수식 재사용 시 일반 YAML 출력이 별칭을 만들어 엄격한 읽기가 실패했다. `src/engine/writing.ts`의 `declarationWriter(format)`을 `everlight-engine/authoring`에 공개했다. `flatMap`에 연결하고 동일 객체의 여러 위치를 독립적으로 진단할 수 있다. 순환과 실행 가능한 속성, 빈 배열 원소, 크기·깊이 오류를 경로와 함께 반환한다. `docs/guides/language/composition.ko.md`의 패키지 예제를 갱신했다.
- `tests/composition-writing.test.ts`가 새 함수 도입 전 실패했다. 최초 구현 뒤 YAML의 첫 U+FEFF가 사라져 문자열을 따옴표로 감쌌다. `constructor` 키를 가진 서로 다른 테스트 객체 간 타입 추론 충돌을 수정했다. `artifacts/engine/writer-{before,first,quotes,typed,consumer}.log`에 기록했다. 관련 검사 16건과 `npm run check`, `build:core`, `worlds:check`, `test:composition` 263건, `test:consumer` 통과. 27개 월드·작품·데이터 파일을 두 형식으로 왕복해 54회 일치했다. 출력기로 다시 만든 `orders-tree.yaml`의 `--peer=Ada`와 `--peer=Bo` 투영도 일치했다.
- 다음 단계는 재접속 후 원래 승인·거부 결과를 명령 재실행 없이 확인하는 `remote.confirm`이다. `tests/composition-network-confirm.test.ts`에서 응답을 3회 잃은 주문·거부된 주문과 65건의 재접속을 검사한다.

## 2026-12-20 KST · 서버 전용 상태에 허용한 도메인 명령 연결

- `907f4b5`의 범위 검사를 `src/engine/network`에 연결했다. `domains/execution.ts`로 명령과 충돌 실행을 분리해 로컬·서버가 같은 게임 계획을 쓴다. `grant`, `replica.actions`, `replica.act`는 권한을 명령별로 정하고 원격 상대에게 입력 범위와 허용한 거부 코드만 보낸다. 필드와 행동이 같은 번호로 두 번 실행되지 않는다. 필드 입력과 명령이 같은 이벤트를 열면 `network.actionConflict`로 거부한다. `docs/guides/gameplay/network.ko.md`와 network·protocol 스키마를 갱신했다.
- `action-schema-only.log`에서 5건 실패 후 `npm run check`, `npm run schema`와 코어 빌드, `worlds:check`, `test:composition` 258건, `test:network` 23건, `test:network:browser`, `test:consumer` 통과. `artifacts/engine/action-{clients,http,consumer}.log`와 `action-browser/results.json` 참조. HTTP 앞 두 응답을 끊고 동일 본문을 3회 전송해 20 → 8과 물품 3개·출력 1회 확인. Chrome WebSocket과 WebRTC에서 2개 주문 중복 전송 뒤 각각 12와 2로 확인했다. 기존 무플러그인 위치 보정도 유지했다.
- `scripts/inspect-game.ts --peer`에서 `orders.yaml`은 공통 가격 수식을 YAML 별칭으로 바꿔 읽기가 거부됐다. 별칭 없이 출력한 `orders-tree.yaml`에서 Ada에게만 권한과 잔액이 보였다. `action-{ok-,}{Ada,Bo}.json` 확인. 다음에 `everlight-engine/authoring`의 JSON·YAML 쓰기 함수를 추가해 공유 수식을 내보내고 두 원문 경로를 다시 읽도록 한다. 이후 저장 도중 응답을 잃고 서버를 재시작한 경우 명령의 기존 결과를 조회하는 동작을 구현한다.

## 2026-12-20 KST · 도메인과 AI가 공유하는 명령 인수

- `b50d1c4`에 이어 `src/engine/{domains,ai}/{schema,index}.ts`에 `integerInput`·`numberInput`, `act(id, value?)`, `perform(id, value?)`를 연결했다. 기본값과 닫힌 범위를 컴파일 시 확인하고, 고정 명령 값 재지정과 범위 밖 수치는 충돌 검사와 상태 변경 전에 거부한다. AI 판단 기록에 명시한 값을 보존했다. `docs/{domains,ai}.ko.md`와 도메인·행동 스키마를 갱신했다.
- `tests/composition-command-input.test.ts` 4건은 선언만 넣었을 때 모두 실패했다. 이후 관련 검사 16건, `npm run check`, `npm run schema`와 내부 `build:core`, `npm run worlds:check`, `npm run test:composition` 253건, `npm run test:consumer`를 통과했다. `artifacts/engine/command-{schema-only,linked,core,consumer}.log` 참조. 기존 월드 스키마 변경은 이전 사본과 일치했다.
- 다음으로 `tests/composition-network-actions.test.ts`와 `tests/network-counter.ts`의 구매·이동·충돌을 `network`에 연결한다. `action-before.log`에서 `grant` 공개 전 실패를 확인했다. 명령과 허용한 거부 코드만 공개하고, 같은 요청 번호가 중복 실행되지 않아야 한다.

## 2026-12-20 KST · 12월 19일 로드맵과 후속 검증 비교

- `32d3d43`까지 [엔진 로드맵 검증 기록](../roadmap/verified-engine.ko.md)에 0–5단계의 변경 근거와 미검증 경계를 적었다. 본문 상대 링크 26개를 파일과 대조했다. 기존 조사표와 사용자가 편집 중인 로드맵 원문은 유지했다.
- `artifacts/engine/roadmap-engine.log`에 `npm run check`와 `test:composition` 249건, `test:ui` 32건, `test:language` 13건, `test:time` 19건과 6건, `test:game-data` 통과를 남겼다. `roadmap-net.log`에서 `npm run test:network` 17건과 `npm test` 652건이 통과했다. 실제 Chrome `test:network:browser`, `test:persistence:browser`와 `test:time:browser`도 통과했다. `roadmap-channels.log` 참조.
- 다음으로 `src/engine/network`에서 서버 전용 필드에 대한 행동 요청을 선언한다. 현재 `clientInput`으로는 규칙이 쓰는 모든 값을 같은 상대에게 위임해야 한다. 서버만 정하는 가격을 클라이언트에 보내지 않고 구매를 요청하며, 잘못된 수량과 권한은 차감 없이 거부하고 실제 HTTP 응답 유실 후 같은 명령을 재시도해도 잔액과 수량이 한 번만 바뀌는지 검증한다.

## 2026-12-20 KST · 실행 전 오류 전달과 복구 경로 분석

- `62bd943`에 이어 `src/engine/composition/failure-paths.ts`와 `plan.failurePaths(rule?)`를 추가했다. 선언·수식 오류와 처리기를 원본 경로 및 종류로 연결하고, 쓰기에서 파생값과 즉시 반응으로 이어지는 경로는 `via`에 남긴다. 처리기 내부 오류는 바깥 경계로 전달하고, 불변식 위반은 복구에서 제외한다. 특정 입력의 도달 가능성은 판정하지 않는다. 단일 분기와 병행 실패의 경우가 함께 나올 수 있다. 외부 전달 실패와 시간 경과에 따른 보정 만료는 개별 게임 규칙의 분석 대상에서 제외했다.
- `scripts/inspect-game.ts`의 `--failures [--rule=…]`와 `docs/schemas/failures.schema.json` 및 `docs/guides/language/algebra.ko.md`로 공개했다. 과수원, 네트워크, 도메인, 월드와 시각 0에 실패하는 규칙을 설치한 검사기로 확인했다. 200개 규칙에서 각각 계기 500개로 전파되는 경우 전체 분석은 한도로 중지되고 특정 행 조회는 500개 경로를 반환한다. 별도 분석 요청 때만 계산한다.
- `tests/composition-failure-paths.test.ts` 9건 통과. 최초 5건 실패 뒤 구현했고, 이후 압력을 0으로 바꿔 연쇄 실행을 일으킨 원자적 범위에서 대기열의 오류를 놓치는 사례를 추가 재현했다. 외곽 원자적 범위가 그 후속 단계까지 처리함을 확인하고 보완했다. `npm run check`, `npm run test:composition` 249건, `npm run build:core`, `npm run worlds:check` 11개, `npm run schema`, `npm run test:consumer` 통과. `artifacts/engine/failure-{routes-before,routes-atomic,analysis,bounded,consumer}.log` 참조. 기존 월드 스키마와 소비 테스트의 추가 월드 검사는 구분했다.
- 다음으로 2026-12-19 기준 로드맵에서 달라진 항목을 날짜, 재현 명령, 검증 범위와 함께 별도 문서로 정리한다. 실제로 확인한 기능과 여전히 필요한 개발을 구분한 뒤 다음 의존성을 구현한다.

## 2026-12-20 KST · 공통 산술·조건식 상수 계산과 분모 검증

- `src/engine/composition/{calculation,plan,observation}.ts`가 모든 피연산자를 아는 산술과 조건을 미리 계산하고 `graph.folded`와 관찰 계획의 `folded`에 수를 기록한다. 분모에 `6 + (-2 × 3)`을 넣으면 리터럴 0과 같은 원래 나눗셈 위치에서 `math.divideByZero`가 난다. 피연산자를 재배치하거나 등록한 연산을 미리 실행하지 않는다. 유한 범위 초과는 실제 그 분기가 실행될 때 실패한다. 원본 IR과 중첩 복구를 지켰다.
- `tests/composition-fold.test.ts`에서 수정 전 두 건 실패, 수정 후 다섯 건 통과. 512개 산술 트리와 뒤따르는 조건을 직접 계산 및 모든 값을 슬롯으로 읽는 비교군과 대조했다. `npm run check`, `npm run build:core`, `npm run test:composition` 239건(생성 검사 추가 전), `npm run worlds:check` 11개, `npm test` 643건과 `npm run test:consumer`의 외부 설치 예제까지 통과(`constant-consumer.log`). `artifacts/engine/constant-{red,green,generated,full}.log` 참조. `docs/guides/language/algebra.ko.md`에 사용법과 범위를 적었다.
- M1 Max, Node 24.18.0, 동일 입력과 변경 전 `pre-constant/core`. `npm run bench:composition`과 별도 `node tests/composition-fold-bench.mjs`에서 모든 실행의 계산 결과 검증. 주문 65,536건의 상수식 24개와 조건 4개를 미리 계산했을 때 ABBA 두 번 각 28표본 중앙값 20.083 → 9.183ms. 기존 이벤트 8,192건은 측정 변동이 있어 두 측정군을 합쳐 각 40표본으로 봤다. 64·1,024·4,096개에서 1.583 → 1.443, 2.188 → 1.986, 3.334 → 3.300ms. 일반화하지 않는다. `artifacts/engine/{constant-before-bench,constant-after-bench,fold-bench,constant-events,constant-events-repeat}.log` 참조.
- 다음은 컴파일러의 오류 경로 분석이다. 지금은 실패 코드와 처리기가 각각 나열되어 어느 범위의 처리기가 어떤 오류를 받는지 알기 어렵다. 같은 코드의 거부와 실행 실패, 처리기 내부 실패, 비동기 분기의 실제 실행 결과와 정적 분석을 대조한다.

## 2026-12-20 KST · Studio와 검사기에서 플러그인 선택·원인 위치 대조

- `9905597`에 이어 `src/engine/review.ts`가 요청마다 별도 선택 파일을 검사한다. 파일명이 같아도 어느 원문이 문제인지 식별한다. `src/studio/SourceInspector.tsx`에 선택 파일 열기, 두 원문 동시 드롭, 탭 이동과 연결 해제를 추가했다. 기본 월드와 원본 파일은 보존한다. `works/plugins.ts`의 초기 나무 수 초과를 `grove.capacity` 거부 데이터로 표현했다. `docs/{plugins,algebra}.ko.md`에서 사용과 재검사 방법을 설명한다.
- `artifacts/engine/review-plugin-before.log`에서 선택 없이 해석해 실패한 두 사례를 고정했다. `npm run check`, `npm run build:core`, `npm run test:composition` 235건, `npm run worlds:check` 11개, `npm run test:language` 13건, 별도 `node --import tsx --test tests/game-data/authoring.test.ts tests/composition-{inspect,review,plugins}.test.ts` 18건 통과. `npm run test:studio:source`로 3초에 출력 2개와 버전 3개, 연결을 끊은 뒤 호출 거부, 다른 탭의 5행 선택과 10행의 20 선택을 검사했다. 오류 1건과 원인 1건을 구분하여 센다. 390px에서 65px 넘치던 현상은 그리드의 최소 너비를 수정한 뒤 390·686·830px에서 사라졌다.
- WebGPU, WebGL, `npm run package` 후 ASAR에서 각각 검사 워커 15개 생성 뒤 잔여 0개, CLI와 진단 범위 일치. 세 결과 파일도 동일하다. `npm run test:consumer`로 외부 설치본에서 새 `reviewer` 예제까지 통과했다(`studio-plugin-consumer.log`). `npm run test:composition:studio`, `npm run test:frame-pipeline`, ASAR `npm run test:player` 11개 통과. `artifacts/engine/studio-plugin-{narrow,fit,gl,packaged}.log`와 `studio-plugin-fit/{result.json,rejected.png,narrow.png}` 참조.
- 다음은 공통 계산기가 상수로만 구성된 분모를 식별하도록 개선한다. IR·단락 평가·동적 실패의 복구 시점과 원본 경로를 지키고, 직접 작성한 표현식과 여러 형식의 선언을 대조한다. 변경 전 `npm run bench:composition`과 빌드는 `artifacts/engine/constant-before-bench.log`와 `pre-constant`에 보관했다.

## 2026-12-20 KST · 플러그인 계약, 선택 파일과 버전 해석

- `src/engine/plugins`에서 등록한 구현의 입력·출력, 읽기·쓰기, 출력 이벤트와 명시적 오류를 검사한다. `resolve`는 버전을 고정하고 누락·충돌·순환을 확장 전에 원본 요청 및 의존 경로로 보고한다. 빈 동적 시스템과 복구 분기에 숨긴 접근도 거부한다. `works/plugins.ts`의 성장과 수확을 엔진 바깥에서 조립했다. 신뢰한 호스트 함수를 등록하며 코드 격리와 온라인 설치·배포는 범위 밖이다. `docs/guides/language/plugins.ko.md`에 계약과 설치본 사용법을 적었다.
- `scripts/inspect-game.ts`, `language-server.ts`와 `src/engine/language`에서 선택한 기능 목록으로 실행하고 자동 완성한다. `npm run worlds:check`가 과수원의 기능을 찾지 못해 `scripts/compose-catalog.ts`의 발행 전 검사에 같은 이름의 선택 파일을 연결했다. `tests/game-data/authoring.test.ts`가 선택 파일 삭제·중복, 누락된 의존성, 잘못된 기능 사용 시 기존 카탈로그의 바이트 보존을 확인했다. 선택 없이 쓰는 월드는 기존대로 동작한다.
- `tests/composition-plugins.test.ts`의 개체별 나이 모형과 성장만 있는 숲, 두 번 수확한 과수원, 등록 없이 재생한 IR을 48계절 대조했다. 3초에 성목 6, 묘목 4, 열매 8과 6을 각각 관측했다. `npm run schema`, `npm run check`, `npm run test:composition` 233건, `npm run test:language` 11건, `npm run worlds:check` 11개와 데이터 36행, `npm test` 636건, `npm run test:consumer`에서 설치한 검사기·언어 서버와 문서 예제 통과. `artifacts/engine/plugin-{contract-before,link-before,live,catalog,import,full,consumer}.log`, `orchard.json` 참조. 월드 스키마는 기존 파일과 일치했다. 스테이징한 25개 코드·예제·문서의 별도 사본에서도 타입 검사, 9개 월드와 24건, 패키지 생성 통과(`artifacts/engine/plugin-only.log`). 공유 명령과 두 월드의 개별 변경은 제외했다.
- 다음은 같은 선택 선언을 Studio의 선언 검사에 적용하는 일이다. 두 문서 중 잘못된 원본을 선택해 원인까지 이동하고, 선택 해제 후 이전 기능이 남지 않는지 브라우저와 패키지에서 확인한다.

## 2026-12-20 KST · 언어 서버와 스키마 기반 자동 완성

- `4fd3cbe`의 `reviewer`에 이어 `src/engine/language/{index,cursor,suggest}.ts`에서 `languageTools({features,data})`를 제공한다. 편집 중인 토큰을 임시로 표시해 스키마 경로를 찾고 등록된 옵션, 열거형, 중첩 효과를 제안한다. 실제 검사는 원문으로만 수행한다. `scripts/language-server.ts`는 표준 입출력, UTF-16 범위, 증분 편집, 문서 버전별 진단과 닫기를 지원한다. 파일 URI에서 코드를 가져오지 않는다. 배포본의 `everlight-lsp`는 동봉한 기능과 카탈로그를 사용한다. 별도 편집기 확장 설치와 원격 플러그인 검색은 포함하지 않는다.
- `npm run test:language` 9건, `npm run check`, `npm run build:core`, `npm run test:composition` 223건, `npm run worlds:check` 11개 통과. `tests/language-protocol.mjs`가 두 문서에서 이모지·한글 뒤의 선택, 수정·해제, 늦은 변경을 별도 프로세스와 대조했다. 최초 단독 패키징은 캐시 권한으로 중단됐다. 캐시 접근을 허용한 `npm run test:consumer`에서 재빌드와 설치, 실행 파일, 원문 예제, MIT 고지와 런타임 의존성 4개 유지를 확인했다. `artifacts/engine/lsp-{combined,pack,consumer}.log` 참조. `docs/guides/tools/language-server.ko.md`에 사용법을 적고 기존 의존성 문서, 월드와 명령의 다른 변경은 보존했다.
- 다음은 선택형 플러그인의 버전 및 의존성 해석이다. 시뮬레이션 기능만 요청한 숲과 여러 기능을 조합하는 장르를 준비한다. 빠진 기능, 버전 충돌과 순환을 원본 경로와 함께 보고하고, 성공한 구성을 언어 도구와 실행기에서 동일하게 사용한다.

## 2026-12-20 KST · 공통 문서 검사와 실행 미리보기 분리

- `src/engine/review.ts`에서 `reviewer({features,data})`를 공개한다. `validate`는 초기 상태와 참조까지 확인하되 시각 0에 예약한 행동도 진행하지 않는다. `preview`만 지정한 시각까지 실행한다. Studio는 같은 엔진 API에 동봉한 라이브러리와 데이터만 주입한다. `docs/guides/language/algebra.ko.md`에 설치 예제가 있다.
- `tests/composition-review.test.ts`의 0초 규칙은 검사 시 정상이고 실행 시 `lift.stopped`가 된다. 호스트가 등록한 플러그인이 거부한 값 -9의 원문 선택과 원인을 확인했다. `npm run build:core`, `npm run check`, `npm run test:composition` 217건, `npm run worlds:check` 11개, `npm run test:consumer`, `npm run test:studio:source` 통과. `artifacts/engine/review-api-screen/result.json`이 `review-save-screen/result.json`과 동일하다. `review-api-{test,all,screen,consumer}.log` 참조.
- 다음은 이 검사기를 사용하는 stdio 언어 서버다. 개발 의존성 `vscode-languageserver`와 `vscode-languageserver-textdocument`를 추가했으며 잠금 파일은 임시 폴더에서 생성한 예상치와 일치한다. 해당 변경은 언어 서버와 함께 별도로 커밋한다.

## 2026-12-20 KST · Studio에서 저장 지점과 원본 오류 확인

- `886fc38` 이후 `src/studio/{source-review.ts,SourceInspector.tsx,source-inspector.css}`가 원시 스냅샷과 저장 파일을 구분하고 게임 ID, 버전, 슬롯과 저장 번호를 표시한다. 검사 시각이 비어 있으면 저장된 시각을 사용한다. `src/engine/diagnostics.ts`가 내부 오류를 원문에 연결하고 `composition/simulation.ts`는 잘못된 시각을 `runtime.time`과 `context.currentTick`으로 반환한다. 기존 예외 방식의 `advanceTo`도 이 경우 `EngineFault`를 던진다. `docs/{algebra,persistence}.ko.md` 참조.
- 최초 두 실패는 `artifacts/engine/review-save-before.log`에 남겼다. `tests/composition-studio-source.test.ts`와 `tests/studio-source.mjs`로 0.5초 저장본을 1초까지 진행해 45행 실패와 36행 원인을 선택하고 별도 YAML의 39행 커서 값 77을 선택했다. Chrome WebGPU·WebGL 2 및 Electron ASAR에서 CLI 문자열과 같고 워커 11개 모두 종료했다. `artifacts/engine/review-save-{screen,gl,asar}/result.json`과 `saved.png` 참조.
- `npm run check`, `npm run test:composition` 215건, `npm run worlds:check` 11개, `npm run test:composition:studio`, `npm run test:frame-pipeline`, `npm run package`, `npm run test:player` 11개, `npm run test:consumer` 통과. `artifacts/engine/review-save-{check,gl,package,asar,consumer}.log` 참조.
- 다음은 언어 서버다. 게임을 실행하지 않고 JSON·YAML 변경 후 같은 오류의 UTF-16 위치를 게시한다. 새 문서 버전에서 오류가 고쳐지면 지우고, 등록된 기능과 입력 옵션을 편집 중에도 자동 완성할 수 있게 한다.

## 2026-12-20 KST · 브라우저의 오프라인 저장과 독립된 탭 간 쓰기

- `src/engine/persistence/indexeddb.ts`의 `indexedDBStore`로 전용 DB를 연다. 저장 번호 조회와 쓰기를 같은 트랜잭션에서 처리하고 완료 이벤트 이후에만 성공으로 반환한다. 스키마는 `store.ts`에서 공유한다. `get`으로 읽으면 손상된 `undefined` 행을 비어 있다고 판단해 덮어썼던 문제는 커서로 구분했다. `docs/guides/gameplay/persistence.ko.md`의 브라우저 TypeScript 예제와 새 하위 경로를 `tests/consumer.mjs`에서 컴파일한다. 외부 의존성은 추가하지 않았다.
- `npm run test:persistence:browser`로 Chrome 159에서 두 탭을 오프라인으로 전환해 같은 슬롯에 쓰고 한 건만 성공함을 확인했다. 요청 성공 뒤 트랜잭션을 중단해도 1초 저장본이 유지된다. 두 탭을 닫고 세 번째 탭에서 6초까지 실행하자 2초의 도착 이벤트만 받았고 연속 실행과 전체 스냅샷이 같았다. 잘못된 레이아웃, 여는 중 취소, 버전 변경, 손상된 행도 검사했다. `artifacts/engine/idb-corrupt-before.log`와 `idb-offline/results.json` 참조. 사이트 데이터 삭제 후 복구나 전원 차단 시 내구성은 검증 범위 밖이다.
- `npm run build:core`, `npm run check`, `npm run test:composition` 213건, `npm run worlds:check` 11개와 `npm run test:consumer` 통과. `artifacts/engine/idb-{verify,consumer}.log`가 근거다. 기존 명령과 추가 월드 검사 변경은 보존했다.
- 다음은 저장 파일과 스냅샷을 Studio에서 검증한다. 기본 시각은 저장 시각으로 두고 이후에 발생한 출력만 관찰한다. 손상된 입력 커서와 재개 중 실패가 난 규칙의 원문을 각각 CLI와 같은 범위로 선택해야 한다.

## 2026-12-20 KST · 확정된 수치 변경을 구독해 자동 저장

- `8b6759c`에 이어 `src/engine/persistence/{schema,index,watch}.ts`의 `saveOnChange`와 `watch`가 지정된 구성 요소의 확정 알림을 모은다. 변경이 없으면 쓰지 않는다. 진행 중인 쓰기가 끝날 때까지 대기하고 `close` 시점의 스냅샷을 보존한다. 롤백·폐기·재생성 뒤 아직 캡처하지 않은 변경은 `save.detached`로 종료한다. 쓰기를 시작한 스냅샷은 완료될 수 있다. 어댑터와 버전 변환 결과도 공통 Result 스키마로 검사한다.
- `tests/composition-autosave.test.ts`로 한 번의 실패 알림에서 재시도가 2회 쓰기로 이어진 사례를 재현했다. 알림 처리 중에는 현재 시도의 결과를 돌려준다. `artifacts/engine/watch-reentrant-before.log` 참조. `node --import tsx --test tests/composition-{autosave,persistence}.test.ts` 20건, `npm run check`, `npm run schema`, `npm run test:composition` 213건, `npm run worlds:check` 11개, `npm run test:consumer`의 설치 예제 통과. `artifacts/engine/watch-{core,consumer}.log` 참조. 기존 월드 스키마 변경은 생성 전과 동일하다.
- 다음은 IndexedDB다. 오프라인의 두 탭이 같은 슬롯에 쓰면 한 탭만 성공해야 한다. 요청이 성공해도 트랜잭션이 중단된 쓰기는 실패로 보고하고 새 탭에서 원래 저장 내용을 복원한다.

## 2026-12-20 KST · 게임 저장, 버전 변환과 서버 재시작

- `src/engine/persistence`의 `persistence`, `migrate`로 버전과 변환 단계를 선언한다. `save`는 슬롯별 저장 번호가 일치할 때만 쓰며 `load`는 원본을 유지한 채 변환한다. `resume`은 실행 내부 참조까지 검사한다. `network`의 호스트는 연결과 응답 이력을 제외한 상태를 저장하고 새 세션 ID로 복원한다. `scripts/inspect-game.ts`, 두 스키마 및 `docs/guides/gameplay/persistence.ko.md`에 설치 예제를 연결했다. 재시작 전후 외부 거래의 중복 제거는 호스트 책임이다.
- `tests/composition-persistence.test.ts` 9건에서 한 슬롯에 쓴 6개 독립 프로세스 중 한 건만 성공했다. SQLite 외부 트랜잭션에서 미확정 저장을 성공으로 보고한 사례를 재현해 `save.transaction`으로 거부한다. 트리거로 쓰기를 중단한 뒤 원본을 확인했다. 다른 프로세스에서 1초 상태를 복원해 3초까지 진행하면 예정된 보충 출력 하나만 발행한다. `artifacts/engine/save-{race-before,race}.log` 참조.
- `npm run check`, `npm run build:core`, `npm run schema`, `npm run worlds:check` 11개, `npm run test:composition` 202건, `npm test` 602건 통과. 첫 소비자 검사에서 중복 변수 선언을 고친 뒤 `npm run test:consumer` 통과. `artifacts/engine/save-{all,integration,consumer-2}.log` 참조. `package.json`의 기존 명령과 소비자 검사의 추가 월드 두 개는 이번 커밋에서 제외했다.
- 다음은 `saveOnChange`다. 일반 순차 실패 전 확정한 값은 저장하고 원자적 실패는 건너뛴다. 동시 저장을 직렬화하고 롤백 또는 컴포넌트 교체 직후 이전 구독이 새 분기를 덮지 않아야 한다.

## 2026-12-20 KST · 네트워크 플러그인의 복제 요구사항

- `src/engine/network/{schema,contracts,index}.ts`에 `replicationContract`, `localOnly`, `replicatedFields`를 추가했다. 계약을 붙여도 전송 필드는 자동 등록되지 않는다. 컴파일 시 공개 범위와 쓰기 권한 및 요청 정책을 검사한다. 충돌 시 호스트의 원문 위치를 `path`에, 원인이 된 계약을 `cause`에 남긴다. Studio와 CLI가 동일한 위치를 보고한다. `docs/guides/gameplay/network.ko.md`, `docs/schemas/network.schema.json`과 `docs/guides/language/algebra.ko.md` 참조.
- `npm run test:network` 17건 통과. `tests/composition-network-contract.test.ts`의 누락, 충돌, 비공개, 재접속과 플러그인 제거를 검사했다. `tests/network-http.test.ts`의 실제 루프백 응답에서 상대방에게 수량이 없고, 양쪽 모두 일련번호와 계약 정보를 받지 않음을 확인했다. `npm run test:network:browser`의 WebSocket 및 로컬 WebRTC, `npm run test:studio:source` Chrome과 ASAR의 호스트·계약 위치 선택(22행과 36행), `npm run schema`, `npm run worlds:check` 11개, `npm run package`, `npm run test:composition` 193건, `npm run test:consumer` 통과. `artifacts/engine/contract-{loopback,view,package,consumer,asar}.log`와 `contract-view/result.json`이 근거다.
- 다음은 저장과 재시작이다. 같은 저장 슬롯에 동시 쓰기가 발생할 때 이전 진행을 덮어쓰지 않고, 다른 프로세스에서 실행을 복원해 재접속하면 기존 상태와 예정된 작업을 한 번씩만 관찰할 수 있어야 한다.

## 2026-12-20 KST · Studio 원문 검사와 사본 저장

- `bbd7f1d`의 저작 위치 API를 `src/studio/App.tsx`, `SourceInspector.tsx`와 `source-review.ts`에 연결했다. 현재 월드의 사본 또는 JSON/YAML 파일을 별도 Worker에서 검사하고 성공하면 규칙·엔티티·복구·출력 수를 표시한다. 원인 선택 시 원문을 선택하고 행 번호를 맞춘다. `review-task.ts`의 `using`과 `timeout`으로 중단·실패·성공 모두 자원을 정리한다. `docs/guides/language/algebra.ko.md`에 사용법과 한도를 적었다. Studio는 동봉 카탈로그를 사용한다.
- `tests/studio-source.mjs`로 선택 문자열, 행·열과 줄 번호의 화면 위치, 편집 후 저장, 빠른 취소와 월드 보존을 검사했다. 최초 검사에서 로딩 전 이름을 읽고, 스크롤 직후 이전 행 번호가 남는 문제를 확인해 수정했다. Chrome WebGPU, WebGL 2, ASAR 모두 통과했다. `artifacts/engine/source-studio-{align,webgl,asar}/result.json`과 `gate.json.png`가 근거다. `npm run test:composition:studio`, `npm run test:frame-pipeline`, `npm run package` 후 `npm run test:player` 11개 월드, `npm run check`, `npm run test:composition` 188건 통과. 기존 편집기·패키지의 다른 변경은 보존했다.
- 다음은 네트워크 확장이다. 플러그인이 외부에 보낼 필드와 요구 권한을 선언하고, 호스트에서 복제 설정을 빠뜨린 경우 원본 위치를 보고하며 소유자만 볼 수 있는 상태는 다른 클라이언트로 나가지 않도록 검증한다.

## 2026-12-20 KST · 원문 위치와 CLI 오류 대조

- `src/engine/{authoring,source-text,diagnostics}.ts`에 `declarationSource`를 추가했다. `trace`가 게임 조립 과정에서 여러 엔티티·시스템, 교체, 카탈로그 행을 작성 위치와 연결한다. `diagnose`는 원래 오류를 그대로 두고 UTF-16 범위, 원인과 병행 분기별 위치를 돌려준다. `scripts/inspect-game.ts`의 `locations`는 원문, 리플레이와 행동 파일을 구분한다. `docs/guides/language/algebra.ko.md`에 공개 예제를 실었다.
- `tests/composition-{locations,inspect,plugin}.test.ts` 17건 통과. 중첩 병행에서 실패한 분기가 하나일 때 바깥쪽에 승격된 코드와 일치하는 하위 오류까지 빠지던 사례를 `artifacts/engine/locations-proxy-before.log`로 재현하고 고쳤다. `npm run check`, `npm run build:core`, `npm run test:composition` 185건, `npm run worlds:check` 11개, `npm run test:consumer` 통과. `tests/consumer.mjs`의 기존 월드 2개 관련 변경은 보존했다. 로그는 `artifacts/engine/{locations-pass,inspect-types,locations-consumer}.log`.
- 다음은 Studio에서 같은 검사를 실행한다. 원인 항목을 선택하면 CLI 범위와 같은 실제 문자열이 선택되고, 검사나 취소가 열려 있는 월드에 영향을 주지 않아야 한다.

## 2026-12-20 KST · 플러그인의 Result 계약과 원인 보존

- `src/engine/composition/library.ts`의 `defineFeatureResult`와 `expandResult`는 등록한 기능이 직접 실패를 반환할 수 있게 한다. `feature.expand`에 기능 이름과 호출 경로, `cause`에 원래 오류를 담는다. 스택, 순환 참조, 잘못된 형태는 `feature.invalidResult`로 차단한다. `src/engine/scenario.ts`에서 쿼리로 펼친 호출을 다시 원본 호출과 행 번호로 연결한다. 예제는 `docs/guides/language/algebra.ko.md`를 참고한다.
- `tests/composition-plugin.test.ts` 5건을 추가했다. 에러를 반환하는 선언, 구식 예외, 쿼리 두 번째 행의 거부, 유효하지 않은 결과, 여러 옵션 오류와 호출 횟수를 검사했다. `npm run check`, `npm run test:composition` 173건, `npm run worlds:check` 11개, `npm run build:core`, `npm run test:consumer` 모두 통과했다. 근거는 `artifacts/engine/plugin-{before,core,cross,consumer}.log`.
- 다음은 함수로 생성된 엔티티와 시스템에서 런타임 오류가 발생해도 원본 호출까지 돌아갈 위치 정보를 저작 단계에서 수집하고, 원본 JSON과 YAML에서 일치하는 범위를 찾는 일이다.

## 2026-12-20 KST · AI 경로 탐색과 행동 선택

- `src/engine/ai/{schema,navigation,path,index}.ts`에 방향이 있는 통로, 동적 비용과 개방 조건, 재탐색을 추가했다. `compileNavigation`은 경로와 총비용, `navigate`는 현재 시점의 첫 명령을 제공한다. 도달 불가는 거부로 처리하며 잘못된 위치와 비용은 원본 경로가 있는 오류로 보존한다. 게임에서 노드와 통로를 선언한다. 지형 자동 분석은 범위 밖이다.
- `tests/composition-navigation.test.ts`에서 새 API 부재를 먼저 재현했다. 센서와 관계 변화, 복원, 두 대상의 행동, 64개 그래프 4,096쌍의 별도 Floyd–Warshall 계산과 대조까지 5건 통과했다. `npm run check`, `npm run test:composition` 168건, `npm run schema`, `npm run worlds:check` 11개, `npm run test:consumer` 통과. `docs/guides/gameplay/ai.ko.md`와 `docs/schemas/behavior.schema.json`을 갱신했고 월드 스키마는 작업 전 사본과 일치한다. 근거는 `artifacts/engine/navigation-{before,oracle,consumer}.log`에 있다.
- 이어서 선언 원문을 보존해 Studio와 CLI에서 오류 데이터의 원인과 선언 위치를 동일하게 안내하는지 검사한다.

## 2026-12-20 KST · Phase 2–3 · UI와 게임 AI가 같은 거부를 처리

`0c6be3e` 이후 `src/engine/ai`가 `behavior`, `selector`, `consider`, `perform`, `onRejection`을 선언으로 컴파일한다. 도메인의 명령과 관찰식만 사용한다. 조건이 거짓이면 다음 후보를 검사하고, 확정된 작업이 없는 일치한 거부만 대체한다. 실패한 대체 행동은 원래 거부를 원인으로 남긴다. `docs/guides/gameplay/ai.ko.md`, `docs/schemas/behavior.schema.json` 및 `everlight-inspect <domain> --behavior=driver.yaml --trace` 참조.

`tests/composition-behavior.test.ts`의 TS·JSON·YAML과 직접 조작 기록은 1·2·4·5초에 체력 75·50·25·0으로 같은 출력과 스냅샷을 남겼다. `tests/ui-impact.test.tsx`에서 동일한 `target.shielded` 오류에 실제 HUD의 안내 문자열을 표시하고 AI는 방어막을 내렸다. `src/game-ui/impact*.tsx`의 메시지 연결을 공유했다. Chrome의 `test:ui:impact`는 플레이어 입력 12건을 헤드리스 상태, 픽셀과 Web Audio에 대조했다. 자동 선택기는 메모리와 헤드리스에서 검증했다. `artifacts/engine/behavior-ui-browser/play.json` 참조.

`behavior-hud.log`의 `npm run check`, `test:composition` 163건, `test:ui` 32건, `schema`, `worlds:check` 11개, `behavior-consumer.log`의 `test:consumer` 설치 가이드와 CLI 승강기 예제 통과. 기존 지형 스크립트와 다른 월드용 소비자 검사, 별도 CLI 패키지 변경은 제외했다. 다음은 같은 선택기로 드론과 경비병을 운용한다. 열려 있는 통로와 이동 비용을 읽고 바뀐 상태에서 다시 길을 찾는지 독립적인 최단 거리와 대조한다.

## 2026-12-20 KST · 관찰용 식과 게임 계산식의 공통 컴파일러

`b30966c` 다음에 `composition/{calculation,plan,observation,schema,index,simulation}.ts`에서 산술식과 조건식의 컴파일러를 공유했다. `plan.formula`와 `plan.predicate`는 현재 실행이나 호스트의 `read`만 사용한다. 시간은 명시한 초 또는 같은 실행의 시계에서 온다. 상대 참조가 달라진 그래프는 `observation.stale`로 재연결을 요구한다. 게임의 작업량 한도와 관찰식의 선언 검사를 유지했다. `docs/guides/language/algebra.ko.md` 예제 참조.

`tests/composition-observation.test.ts`에서 등록한 거리 연산, 두 실행의 독립성, 단락 평가, 손상된 관계와 시각을 검사했다. `artifacts/engine/observation-{1,check}.log`에서 `npm run check`, `test:composition` 159건, `bench:composition`과 `worlds:check` 11개 통과. `observation-consumer.log`에서 `test:consumer`의 설치 예제도 통과했다. 짧은 벤치가 실행별로 흔들려 65,536건, 준비 4회, 40표본씩 교차 실행했다. 같은 장비의 `bench-observations-v2.log`에서 64개 8.188→8.057ms, 1,024개 14.450→14.558ms, 4,096개 25.350→22.522ms였다. 별도 CLI 작업은 유지했다.

다음은 `selector`, 조건 분기와 명시적 거부 처리를 도메인 명령에 연결한다. UI가 방어막 안내를 표시하는 것과 동일한 거부를 AI가 읽고, 지불이 남은 입력·취소·수신기 실패는 반복하지 않아야 한다.

## 2026-12-20 KST · 입력별 확정 여부와 대체 행동의 조건

`170a350` 뒤 AI나 플레이어가 대체 행동을 선택하기 전 기존 입력의 영향이 남았는지 알 수 없었다. `composition/simulation.ts`가 여러 수신자의 쓰기, 출력, 대기, 난수 소비를 같은 입력 범위에서 기록한다. 바깥 단계의 확정과 안쪽 원자적 롤백을 구분한다. `domains/index.ts`에서 공간 질의가 빗나간 경우도 명시적으로 `committed: false`를 보고한다. `docs/guides/language/algebra.ko.md` 참조.

`tests/composition-receipts.test.ts`의 10건은 관찰자 유무와 리플레이 여부를 교차한다. `artifacts/engine/commit-status-before.log`에서는 전부 실패했다. 새 파일명과 겹쳤던 기존 `composition-commit.test.ts`는 원본과 동일함을 `git diff --exit-code`로 확인했다. `commit-status-both.log`에서 두 파일을 포함해 관련 34건, `npm run check`, `test:composition` 156건이 통과했다. `commit-status-1.log`에서 코어 빌드와 벤치, 월드 11개도 통과했다. 다음은 게임 조건식을 동일한 의미의 읽기 전용 관찰로 컴파일해 AI의 선택기와 연결하는 것이다.

## 2026-12-20 KST · 저장된 실행 경로의 검증

`c0b4424` 이후 `tests/composition-integrity.test.ts`가 저장 문서의 잘못된 연결 18개가 승인되는 것을 재현했다. `composition/{plan,continuation,snapshot}.ts`는 원본 명령에서 경로, 대기 소유자·시간·합류 수, 효과 정책, 타이머 주기와 난수 사용을 검사한다. 초기 그래프 이후 새로 추가된 타이머의 시작 오프셋과 대상이 유지하는 효과에는 원래 규칙이 사라질 수 있다. 이 검사는 과거 입력의 진위를 보장하지 않는다. `simulation.ts`에서 불변식 위반 뒤 시각을 그대로 요청해도 중단 오류를 보존한다.

`artifacts/engine/integrity-before.log`, `integrity-flow.log`, `integrity-invariant-before.log` 참조. `tests/composition-generative.test.ts`의 고정 시드 41847로 1,200개 선언을 만들어 3,304개 중간 저장을 검증했다. `flow-fuzz-1.log`와 `integrity-final.log`에서 연속 실행과 복원 후의 상태, 출력, 오류와 판정이 같았다. `npm run check`, `test:composition` 146건, `build:core`, `worlds:check` 11개, `test:consumer` 통과. `docs/guides/language/algebra.ko.md`에 검사 범위를 설명했다. 기존 샘플과 별도 CLI 변경은 유지했다.

다음은 Phase 2–3의 동일 거부 처리다. 헤드리스 AI가 Player와 같은 명령의 거부를 관찰하여 대체 행동을 고르고, 실패나 확정된 쓰기에서는 재시도하지 않는지 검증한다.

## 2026-12-20 KST · 같은 틱의 합류와 복구 범위

`4cc13f1` 뒤 `tests/composition-parallel-time.test.ts`의 1초 공기 잠금장치 실험에서 실패 둘이 다른 프레임이 되거나 하나가 사라졌다. `composition/{plan,simulation,continuation,parallel,schedule}.ts`에 분기와 합류의 공유 참조를 보존했다. 같은 틱에 깨어나는 형제 분기는 선언 순서로 실패를 모은다. 다른 입력은 소비하지 않는다. 앞선 성공과 뒤에 실행할 분기는 보존하고 일치하는 복구가 대체한 작업은 정리한다. 별도 조건 진입 규칙의 지연 작업은 호출자의 완료 뒤에 그 복구를 재사용하지 않는다. `docs/guides/language/algebra.ko.md`와 추가된 `docs/schemas/snapshot.schema.json`의 두 노드 형식 참조. 기존 저장 형태도 읽는다.

`artifacts/engine/parallel-time-before.log` 4건과 `parallel-time-edge-before.log` 2건의 재현 실패를 수정했다. `parallel-oracle.log`에서 성공·거부·실패가 발생하는 27가지 조합을 틱마다 JSON으로 왕복 후 별도 기대값과 대조했다. `npm run check`, `test:composition` 126건, `schema`, `worlds:check` 11개, `npm test` 525건 통과. `test:consumer`의 독립 설치도 통과했다. `parallel-time-final.log`, `parallel-aggregate-full.log`, `parallel-time-consumer.log` 참조. 월드 스키마는 작업 직전 파일과 바이트 단위로 동일했고 커밋 범위에서 제외한다.

다음은 저장된 분기와 대기 연결이 원본 선언과 다른 경우를 주입한다. 잘못된 복원이 라이브 상태나 구독을 교체하지 않아야 한다.

## 2026-12-20 KST · 병행 준비 단계의 독립 오류

`d3ab447`의 독립 설치 검증은 `artifacts/engine/stability-consumer.log`에서 통과했다. 이어 `tests/composition-parallel.test.ts`에서 첫 분기의 거부가 뒤의 실패와 잘못된 호스트 연산을 가리는 현상을 재현했다. `parallel-before.log`의 5건 중 4건이 실패했다. `composition/{parallel,simulation,plan,index,dsl}.ts`에서 여러 분기가 동시에 준비에 실패하면 `parallel.failed`와 선언 순서의 `parallelReport`를 돌려준다. 하나만 실패하면 그 코드와 경로가 유지된다. 불변식 위반 이후 분기는 실행하지 않는다. 면역 검사는 본문보다 먼저 실행한다.

`parallel-deep-before.log`에서 13겹부터 진단이 허용 깊이를 초과했다. 중첩 보고서를 평탄화한 후 20겹 선언의 복구를 기다리는 동안 저장·복원해 원인을 추적했다. `npm run check`, `test:composition` 119건, `build:core`, `worlds:check` 11개, `test:consumer`에서 설치한 `docs/guides/language/algebra.ko.md`의 코드 예제 통과. `parallel-deep.log`, `parallel-consumer.log` 참조. CLI 등 별도 변경은 제외했다.

다음은 서로 다른 대기에서 같은 틱에 재개한 분기의 실패 결과를 저장 전후 대조한다. 한 번 확정한 성공과 실패 처리기의 횟수, 뒤에 예약된 독립 분기의 수명까지 검사한다.

## 2026-12-20 KST · 반응형 단계의 확정과 재생

`89798a8` 뒤 `tests/composition-stability.test.ts`로 일반 단계 안의 파생값 계산 실패를 재현했다. 속도가 0인데 도착 시간이 2로 남고 모터 소리가 전달됐다. `artifacts/engine/stability-before.log`, `stability-2-before.log`, `stability-pulse-before.log`에 연쇄 조건, 만료 순서, 범위 제한으로 가려진 넘침까지 남겼다. `composition/{simulation,plan,verifier}.ts`는 바뀐 슬롯, 조건, 효과와 합류 횟수만 역순으로 복구하고 안정화된 뒤에만 대기를 등록한다. 시각 진행 실패는 직전 시각에 머물며 재생은 실패 프레임에서 끝난다. 앞서 확정한 단계의 출력은 한 번만 전달한다. `docs/guides/language/algebra.ko.md` 참조. 기존 월드와 CLI 변경은 제외했다.

`npm run check`, `test:composition` 112건(새 검사 7건), `bench:composition`과 `worlds:check` 11개 통과. `stability-pulse.log` 참조. 첫 구현은 입력 지연이 커져 단일 변경의 버퍼와 빈 배열 초기화를 줄였다. `bench-stable.log`의 Apple M1 Max, Node 24, 엔티티별 입력 총 8,192건, 변경 전후 교차 실행 20회씩의 중앙값은 64개 4.035→1.770ms, 1,024개 4.259→2.072ms, 4,096개 5.561→2.722ms였다. 매번 전체 값도 비교했다. 이 수치는 한 가지 직접 입력 패턴에 한한다.

다음은 `parallel`의 같은 시각에 여러 분기가 실패할 때 원인이 하나만 남는지 대조하고, 선언 순서와 복구 범위를 검증하는 것이다.

## 2026-12-20 KST · 7 · 메시지 채널과 연결 해제

`0661250` 이후 `src/engine/network/channel.ts`가 열린 WebSocket과 RTCDataChannel을 공통 전송 함수에 연결한다. `ws`는 테스트 서버용 개발 의존성이다. `npm run dependencies`의 추가 항목을 대조했다. 기존 문서 편집은 유지했다. `npm run test:network:browser`에서 Chrome과 로컬 WebSocket 서버 및 브라우저 WebRTC 피어 사이에 241개 필드가 각각 세 조각으로 도착했다. 예측값 8은 서버값 5로 보정됐고 종료 후 대기 0건이었다. `artifacts/engine/channels-first/results.json` 참조. 실제 인터넷 회선, 인증과 WebTransport는 이 결과에 포함되지 않는다.

`tests/composition-network-channel.test.ts`에서 역순·중복·손실, 취소와 타임아웃, 64건 동시 해제와 이전 연결이 늦게 닫히는 경우를 검사했다. `channels-suite.log`에서 타입 검사, 네트워크 12건, 합성 105건, 코어 빌드와 월드 11개가 통과했다. 다음은 오류 데이터의 확정 경계로 돌아가 파생값 계산 도중 일반 단계가 깨질 때 쓰기와 출력을 어떻게 관측하는지 회귀 검사한다.

## 2026-12-20 KST · 7 · 권한과 복제, 로컬 실제 통신

`044b6cd` 다음으로 `src/engine/network`와 `docs/guides/gameplay/network.ko.md`에 서버·클라이언트·프로토콜을 추가했다. `replicate`가 쓰기 경로, 공개 대상, 전송 빈도, 양자화와 보간을 선언한다. 인증 주체는 호스트가 별도로 공급한다. 접속 전에는 연결을 열지 않는다. 서버는 게임플레이 없이도 위치를 복제하고 수신자별로 필드를 선별한다. 커서가 일치할 때 차이만 보내고 재접속 때 이전 세대 패킷을 거부한다.

모의 전송인 `tests/composition-network.test.ts`에서 20 Hz 발행, 지연·손실·재정렬 뒤 틱 100000에 두 복제본이 10.01, 서버는 10.006이었다. `network-window.log`에서 타이머 콜백이 입력을 소비하던 결함을 고쳤다. `tests/network-http.test.ts`는 실제 TCP 루프백이다. 서버 적용 직후 응답을 끊어 재전송해도 한 번만 반영했다. 3회 한도 후 재접속으로 예측 12를 5로 보정했다. 64개 이전 요청은 재실행하지 않는다. 공개망·계정 인증은 범위 밖이다.

`artifacts/engine/network-suite.log`의 `npm run test:network` 9건과 `check`, `test:composition` 102건, `net-build.log`의 `schema`와 `worlds:check`, `network-consumer.log`의 `test:consumer` 통과. `--peer`는 게임 IR을 노출하지 않고 대상 상태만 출력한다. CLI 패키지의 별도 작업은 유지했다. 다음은 WebSocket과 WebRTC 데이터 채널에서 요청 상관관계, 취소, 유실 복구와 정리를 비교하는 것이다.

## 2026-12-20 KST · 6 · 목표로부터 선언 생성과 수정

`3c89530` 다음에 `src/engine/intent`, `composition/{library,verifier}.ts`, `scenario.ts`, `scripts/inspect-game.ts`와 공개 패키지를 연결했다. 등록한 기능의 이름, 설명, 옵션에서 검색한다. `intent`가 상태, 출력, 중단의 기대값을 모은다. `solveIntent`는 원본과 변경 필드가 적은 순으로 후보를 실행하고 처음 성공한 시나리오, 역편집, 독립 재생 대조를 반환한다. 명시한 선택지의 스칼라 옵션만 바꾼다. 임의 코드, 외부 모델 호출과 파일 저장은 포함하지 않는다.

`tests/composition-intent.test.ts`에서 외부 회복 기능의 0.999999초 50, 1초 55, 3초 65 및 출력, 동일 틱 오류 2건, 잘못된 타입 교정, 한도 초과와 역편집 충돌을 대조했다. `npm run game:inspect -- works/scout.intent.yaml`은 목표 65에 실제 71로 종료 코드 1, `--solve`는 네 번째 후보에서 65와 8초 추위 신호 1건으로 종료 코드 0이었다. `artifacts/engine/intent-{original,solved}.json`과 `intent-{core,consumer}.log` 참조. `npm run check`, `test:composition` 95건, `schema`, `worlds:check` 11개 월드, `test:consumer`의 설치된 예제·CLI·역편집 통과. 별도 `packages/cli` 변경은 건드리지 않았다.

다음은 7번이다. 게임 규칙 없이 서버만 쓸 수 있는 위치를 두 헤드리스 클라이언트에 복제하고 지연·중복·손실, 재접속과 권한 검사를 모의 전송, 실제 통신으로 나눠 검증한다.

## 2026-12-20 KST · 5 · 재질 변경과 타임라인 수명

`fd68f40` 이후 `tests/runtime.test.ts`에서 노출만 편집한 뒤 1이 0으로 초기화되는 문제를 재현했다. `src/engine/runtime.ts`에서 같은 시드와 같은 실행 선언의 보존 모드에 활성 타임라인을 재사용한다. 실패한 시험 그리기는 기존 타임라인을 해제하지 않는다. 시나리오가 바뀌면 새 세대를 알린다.

`artifacts/engine/hot-live-before.log` 실패 후 `hot-live.log`의 런타임 25건, 합성 91건, 타입 검사와 `hot-live-studio.log`의 `npm run test:composition:studio`, `test:frame-pipeline`, `GL=1 npm run test:ui:impact`를 통과했다. 기존 해안 변경은 유지했다.

다음은 6번이다. 등록한 기능을 탐색하고 기대 상태와 이벤트를 충족하는 옵션을 찾은 뒤 독립적인 두 실행과 역편집으로 검증한다.

## 2026-12-20 KST · 5 · 선택형 피격 규칙과 실제 장치 경계

`b0874a9` 위에 `src/plugins/impact.ts`, `src/game-ui/{impact,impact-hud,presentation,canvas}`, `src/player/main.ts`의 분기와 접근성 상태 표시를 추가했다. `tests/ui-impact.test.tsx`, `tests/impact-player.mjs`는 방어막 거부, 고장 중 원자적 복원, 소진, 재시작과 교체 뒤 해제를 다룬다. 사격장은 로컬 좌표의 구형 표적을 쓴다. 기존 월드의 지형 자체에 탄도 판정을 넣지는 않았다.

`npm run test:ui` 30건, `npm run test:composition` 91건, `npm test` 487건, `npm run check`, `schema`, `package` 통과. `npm run test:ui:impact`는 Chrome과 ASAR 각각 12입력에서 헤드리스 체력과 열, 막대 픽셀, 출력 횟수와 220Hz 발진기의 신호를 대조했다. `artifacts/engine/impact-live/play.json`과 `impact-v8/play.json` 참조. Chrome에서 체력 50일 때 고장 전후 모두 125/250픽셀, 소리 2회였다. 장면 밝기는 초기 150.3, 파괴 133.6, 재시작 150.3이었다. `impact-v8.log`에는 날씨 7프레임과 기본 Player 11월드 검사도 포함한다. V8 모듈 기록에서 규칙은 훈련을 켠 경우에만 로드된다.

다음은 재질만 고친 같은 월드에서 입력 기록과 장치 구독이 사라지는지 재현한다. 이어서 6번의 등록 기능 탐색, 선언 생성, 검증과 수정으로 진행한다.

## 2026-12-20 KST · 5 · 도메인 합성과 실시간 입력

`src/engine/domains`, `composition/frame.ts`, `runtime.ts`와 `docs/guides/language/domains.ko.md`를 연결했다. 구의 연속 충돌 질의는 게임을 불러오지 않고도 계산한다. 좌표는 상수나 ECS 신호다. `domain` 조각의 참조, 레이어, 입력과 출력은 컴파일 때 검사한다. 동일 시각에는 월드 큐를 먼저 처리한다. 유효한 실시간 입력은 거부와 실패까지 저장하며 되감은 뒤 새 명령을 보내면 실시간 미래 기록만 교체한다. 과거 미리보기에서는 장치 출력을 다시 내지 않는다.

`artifacts/engine/live-before.log`, `live-output-before.log`, `domain-before.log`는 구현 전 누락 경로다. `tests/runtime.test.ts` 24건과 `npm run test:composition` 91건, `npm run check`, `npm run schema`, `npm run worlds:check` 11개 월드, `npm run test:consumer` 설치 후 예제와 스키마가 통과했다. `domain-core.log`, `domain-consumer.log`와 `live-output.log` 참조. 기존 해안 지형 변경과 별도 CLI 작업은 유지했다.

다음은 `--ui=impact`의 피격, 체력, 출력, 거부, 실패, 재시작을 헤드리스 결과와 Player의 클릭, 픽셀, 오디오 신호로 대조하는 것이다.

## 2026-12-20 KST · 5 · Player의 실제 게임 UI

`4de4353`의 메모리 UI 위에 `src/game-ui/{canvas.ts,game-hud.tsx}`, `src/player/main.ts`, `desktop/main.cjs`, `src/host/viewport.ts` 연결을 추가했다. 선택한 경우에만 커스텀 렌더러를 불러오고 확정된 프레임으로 패널 영역을 그린다. 입력은 기존 카메라보다 먼저 판정한다. `tests/ui-player.mjs`에서 5초에 기본 83/188픽셀, sunbreak 57/188픽셀을 측정했다. 8초에는 둘 다 구름량 0.3425였다. 일시 정지, 되감기, 창 크기, 교체 실패·성공, 반복 입력과 해제도 검사했다.

`artifacts/engine/hud-first/measurements.json`은 Chrome 15건, `hud-with/measurements.json`은 ASAR 7건이다. `npm run package`, `test:composition:studio`, `test:frame-pipeline`의 WebGPU·WebGL, `test:player`의 11월드, `test:ui:player`와 독립 코어 소비자가 통과했다. `hud-bundles.log`에서 file URL 리소스 목록이 실제 로드를 놓쳤다. `tests/player-modules.mjs`로 V8의 실제 모듈을 대조했다. `artifacts/engine/{hud-with,hud-v8}/modules.json` 중 UI를 켠 경우에만 game-hud와 jsx-runtime이 있다.

다음은 같은 타임라인으로 물리 접촉·반응·체력·출력·재시작을 묶고 헤드리스와 플레이 기록을 대조하는 것이다. 전투 선언과 호스트 연출을 공통 런타임에서 분리한다.

## 2026-12-20 KST · 5 · React TSX 화면과 프레임 전달

직전 `969a6b3`에서 비동기 처리까지 커밋했다. `artifacts/engine/tasks-consumer.log`에서 설치된 코어의 파일 읽기 예제 및 스키마 대조도 통과했다. [렌더러 설계](../features/ui/react-renderer.ko.md)를 읽고 React 19.3.1, react-reconciler 0.34.0을 고정했다. `src/engine/ui`의 노드·배치·입력은 DOM 없이 사용한다. `src/game-ui/{react,weather}.tsx`에서 어댑터와 HUD를 구현했다. `Runtime.subscribeFrame`은 커밋한 드로우와 동일한 객체를 발행한다. 월드 교체 실패 시 이전 세대를 유지한다. `src/engine/composition/frame.ts`는 되감기에서 이전 시뮬레이션을 정리한다.

`tests/ui-renderer.test.tsx`와 `tests/runtime.test.ts`에서 키 이동·버튼 상태·Context·구독 수·해제·오류 격리·키보드와 패드 입력 및 5초 → 0초 → 5초 표시 재현을 검사했다. `artifacts/engine/ui-core-gate.log`에서 `npm run test:ui` 27건, 타입·스키마·합성 88건·11월드 통과. UI 스키마와 패키지 내보내기, [사용 예](../guides/presentation/game-ui.ko.md)를 추가했다.

다음은 선택형 Player 화면이다. 같은 Boreal 및 sunbreak 입력에서 실제 캔버스 픽셀과 프레임을 5초와 8초에 비교하고 월드 교체, 일시 정지 중 버튼 및 해제를 확인한다.

## 2026-12-20 KST · 4 · 비동기 작업과 첫 커밋

로컬 커밋 `96c78a5`에 시나리오·합성 엔진·시간·Go 데이터 도구·검사기와 기반 월드 변경을 담았다. 시작 전에 섞여 있던 렌더러, 재질, 추가 대형 월드와 샘플 변경은 분리했다. Git 인덱스에서 꺼낸 246개 파일 대조 완료. 그 사본의 타입·스키마·합성 64개·시간 25개·게임 데이터 15개 및 Go 패키지·9월드·외부 패키지 검사가 통과했다. `artifacts/engine/partition-{core,gamedata,install}.log`. 전체 작업 트리 11월드와 구분한다. 푸시하지 않았다.

`src/engine/{tasks,authoring}.ts`, `scripts/{schema,core-package}.mjs`, `scripts/inspect-game.ts`, `package.json`, `tests/{composition-tasks.test.ts,runtime-http.test.ts,consumer.mjs}`를 수정했다. 기한이 있는 재시도·취소·늦은 해제와 원인 전달을 구현했다. 로컬 HTTP에서 503·404·크기 초과·중단과 소켓 종료를, 파일 열기에서 성공·실패·취소·기한 및 동일 요청 ID의 중복 쓰기 방지를 검사했다. 샌드박스 수신 제한 때문에 루프백 검사는 외부에서 실행했다. `artifacts/engine/tasks-gate.log`에서 타입·스키마·합성 88건·11월드, `integration-runtime.log`에서 `npm run test:tasks` 5건과 `npm test` 475건 통과.

다음은 5단계다. `docs/features/ui/react-renderer.ko.md`에 따라 메모리에서 노드 이동과 구독 해제를 검증한 다음 Player의 실제 프레임에 연결한다. React 19.3.1과 호환되는 렌더러만 선택 경로에 고정한다.

## 2026-12-20 KST · 4 · 저장과 재생

`src/engine/composition/{snapshot,simulation,verifier,index}.ts`와 `src/engine/declarations.ts`에서 정수 마이크로초 기반 스냅샷·복원·되감기와 두 독립 재생의 스트리밍 대조를 구현했다. 저장 시점의 공유 합류 노드, 복구 경로, 효과와 난수를 유지한다. `plan.prepare`로 시각 0 실패도 재현한다. CLI와 생성 스키마는 `scripts/{inspect-game.ts,schema.mjs,core-package.mjs}`에 반영했다. 두 재생이 같아도 실행 오류가 없다는 뜻은 아니다.

`tests/composition-{snapshot,verifier}.test.ts`와 `tests/consumer.mjs`에서 0초 실패 후 후속 입력, 선언이 바뀐 첫 틱과 필드, 저장 데이터 손상, IR 일치 검사와 구독 해제를 확인했다. `artifacts/engine/snapshot-gate.log`에 `npm run check`, `schema`, `test:composition` 84건, `worlds:check` 통과. 외부 소비자에서 복구 진단과 중단을 구분해야 한다는 점을 발견해 `errors` 2와 `interruptions` 1을 별도로 검증했다. `snapshot-consumer2.log`의 `npm run test:consumer` 통과.

다음은 실제 비동기 자원 처리다. 취소·실패·성공 시 한 번만 해제하며 일시적 오류만 기한 안에서 재시도하고, 중복 방지 없는 쓰기는 차단한다. 이후 5단계에서 동일 프레임의 UI와 실제 입력을 검증한다.

## 2026-12-20 KST · 3 · 기간 효과와 확정 경계

`src/engine/composition/{modifiers,dsl,schema,plan,simulation,index}.ts`에서 중첩·대체·갱신, 발생자별 취소와 전체 해제, 세대별 소유권, 면역 거부, 확정 후 `onEffect`를 연결했다. 같은 대상·이름에 다른 정책은 `effect.conflict`다. 여러 쓰기를 준비한 뒤 유한성 검사까지 끝나야 적용한다. `scripts/inspect-game.ts`, Studio 규칙 편집기, [가이드](../guides/language/algebra.ko.md)와 생성한 스키마에 반영했다.

`tests/composition-effects.test.ts` 6건 통과 후 타입 검사에서 `limit` 분기 오류를 찾아 해결했다. `artifacts/engine/effects-verify.log`에서 `npm run check`, `npm run schema`, `npm run test:composition` 76건, `npm run worlds:check` 11월드 통과. 패키지 소비자에 추가한 가이드 실행은 다음 통합에서 검증한다.

다음은 4단계다. 합류 대기·복구 중인 작업, 타이머, 난수, 구조 세대와 기간 효과가 들어간 스냅샷을 다른 인스턴스에 복원한다. 입력 재실행 없이 원본과 결과를 비교하고 재생 차이 진단과 자원 정리를 연결한다.

## 2026-12-20 KST · 2 · 동적 ECS

`src/engine/composition/{structure,plan,schema,continuation,schedule,simulation}.ts`가 변경 묶음을 검증해 후보 그래프를 한 번 다시 연결한다. `sim.edit`은 생성·제거·컴포넌트·관계 변경을 합성하여 `Result`로 반환한다. 아키타입별 행 목록과 숫자 SoA를 사용한다. 개별 편집마다 완성된 그래프를 다시 연결하므로 대규모 변경은 일괄 적용한다. 새 엔티티의 타이머 원점은 생성 시각이며 이전 엔티티는 값·예약·난수·기존 구독을 유지한다. 대기 작업은 규칙 ID, 상대 경로, 공유 합류 카운터로 저장한다. `src/engine/composition/index.ts`, 생성 스키마와 CLI에도 반영했다.

`tests/composition-ecs.test.ts`가 첫 구현에서 이름 충돌을 찾았다. 오류 처리기와 엔티티 핸들 조회의 내부 이름을 분리했다. `artifacts/engine/ecs-fixed.log`에서 5개 신규 검사, `npm run check`, `npm run schema`, `npm run test:composition` 70개, `npm run worlds:check` 통과. 외부 소비자는 다음 통합 때 다시 실행한다.

다음은 3단계다. 같은 보정의 중첩과 갱신, 면역, 취소, 만료 및 소유자 제거 시점을 명시하고 재생과 실제 값으로 대조한다.

## 2026-12-20 KST · 1 · Game Algebra 기본 연산과 오류

`src/engine/result.ts`에 오류 종류·코드·단계·선언 경로·맥락·원인과 `Result` 합성을 추가했다. `src/engine/composition/{schema,dsl,plan,simulation,schedule,algebra}.ts`의 `ensure/reject/fail/atomic/recover/onError`는 일반 단계 확정과 원자적 범위를 분리한다. 컴파일러가 연쇄 의존성을 따라 복원할 값과 조건을 구하고 대기·난수·기간 보정을 원본 위치에서 거부한다. `primitive`, `algebra`는 순수 수치 연산과 버전·인수·실패 계약을 등록한다. `scripts/inspect-game.ts`, `scripts/{schema,core-package}.mjs`, Studio 규칙 편집기, [가이드](../guides/language/algebra.ko.md)와 외부 소비자를 함께 수정했다.

`tests/composition-{error,algebra,commit}.test.ts`에서 일반 실패 7/0 및 소리 한 번, 원자 실패 10/0 및 출력 없음, 원자 성공 7/5 및 소리 한 번을 확인했다. `npm run check`, `npm run schema`, `npm run test:composition` 65개, `npm run worlds:check`, `npm run test:consumer` 통과. `artifacts/engine/{errors-one,ops-gate}.log`. Studio 화면과 대규모 통합은 이후 검증한다. `bench:composition` 단일 회차 4,096행 중앙값이 6.14 ms에서 9.65 ms로 증가해 동조건 교차 재측정한다. 일반 실행 예외가 수치 쓰기 적용 중 발생하는 경우도 추가 점검한다.

다음은 2단계 동적 ECS다. 구조 변경을 선언으로 묶어 완성된 계획이 유효할 때만 교체한다. 기존 행의 값, 난수와 타이머 위상, 지연 작업의 대상, 구독과 삭제 후 같은 이름을 재사용하는 경우를 대조한다.

## 2026-12-20 KST · 시나리오 검증과 일반 순차 실행

[시나리오 컴파일러](../../packages/engine/src/scenario.ts)와 [시계](../../packages/engine/src/chrono/composition.ts)는 다른 기간 표기까지 정규화한다. [패키지 소비자](../../tests/consumer.mjs)는 간접 조회를 포함한 원본과 내보낸 IR의 재생을 대조한다. [테스트](../../tests/composition-scenario.test.ts)와 [가이드](../guides/language/time-and-data.ko.md)에 재현 방법이 있다. `npm run check`, `npm run schema`, `npm run worlds:check` 36행·11월드, `npm run test:composition` 50개, `npm run test:consumer` 통과. 근거는 `artifacts/engine/scenario-{check2,consumer}.log`.

일반 실행은 [회귀 5건](../../tests/composition-commit.test.ts)이 모두 실패한 뒤 통과했다. `src/engine/composition/simulation.ts`에서 한 단계의 쓰기·출력·지연 예약을 구분하고 실패 후 다음 실행 시각을 복구한다. 전송 도중 구독자 하나가 실패해도 나머지를 전달한다. `artifacts/engine/commit-{red,first}.log`, `repro-after.log`에 `{ mana: 7, changes: [7], outputs: ['sound'] }`가 남았다.

다음은 [오류 모델](../guides/architecture/error-model.ko.md)의 `Result` 데이터와 원자적 실행·선택적 복구다. 같은 실패를 직접 입력과 기록에서 재현해 원본 경로, 원인, 구독자와 출력의 일치 여부를 확인한다. 이전 428개와 구분해 통합 후 전체 검사를 실행한다.

## 2026-12-20 KST · 재개 위치

시나리오 컴파일러의 최종 검증을 진행한다. 첫 결함은 순차 실행의 뒤 단계가 실패하면 앞서 반영한 값과 구독자가 받은 값이 달라지는 것이다. 실패한 단계 자체의 출력은 확정하지 않는다. 직접 입력, 정해진 입력의 재생, 지연 실행과 구독자 오류를 구분한다.

다음은 `tests/composition-commit.test.ts`에서 재현하고 `src/engine/composition/simulation.ts`의 단계별 확정과 전달을 수정하는 일이다. `npm run test:composition`에서 마나 7, 알림 7 한 번과 sound 한 번을 확인한다. 시나리오 IR의 단독 재생과 패키지 소비를 검증하고 공통 오류 데이터와 원자적 복구로 확장한다.

## 시작 상태

- `AGENTS.md`, [개발 지침](../roadmap/engine-prompt.ko.md), [헌법](../../rules/constitution/README.md), [오류 정책](../guides/architecture/error-model.ko.md), [도메인](../roadmap/domains.ko.md), [단계](../roadmap/phases.ko.md), [합성](../guides/language/composition.ko.md)을 확인했다. 진행 기록은 없었다.
- HEAD `c9c1d0f`. `git status --short` 389줄, 추적 파일 98개 변경, 스테이징 0건. 원래 월드·렌더러·작품·문서와 앞선 합성/시계/게임 데이터 작업을 보존한다. 시작 시점의 파일 목록과 통계, 코어 일부 사본은 로컬 `artifacts/engine/{status.before,diff.before,index.before,start/}`에 있다. 커밋, 푸시, 배포, 자동화는 하지 않는다.
- Node 24.18.0, macOS arm64, Apple M1 Max. `npm run test:composition` 42개 통과. `npm run bench:composition`의 대상 지정 입력 8,192개 중앙값은 관측소 64/1,024/4,096개에서 각 3.95/4.69/6.14 ms. `artifacts/engine/baseline.log`. 한 번의 계측이므로 성능 결론에 쓰지 않는다.
- [오류 모델의 재현 명령](../guides/architecture/error-model.ko.md#첫-구현-과제) 관측값은 `{ mana: 7, changes: [], outputs: [] }`. `artifacts/engine/repro-before.log`. 시나리오 소스와 IR의 기존 수동 재생은 `artifacts/composition/expedition{,-take}.json`. 이전 전체 428개 통과는 시나리오 추가 전 결과다.

## 진행 순서

시나리오 → Game Algebra와 오류 합성 → 동적 ECS → 효과 수명 → 스냅샷과 롤백 → 도메인 합성 및 선택형 React 게임 UI → AI 제작 도구 → 네트워크. 의존성이 먼저 필요한 경우 이유를 기록한다. 이후 [로드맵](../roadmap/README.md)을 따라 범용 엔진 기반을 우선한다.
