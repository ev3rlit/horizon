# Everlight Verb-First CLI 개발 기록

## 2026-12-21 KST · E33 검증 · 코어 리팩터링과 CLI 통합

- `npm --offline --prefix packages/cli run check`와 `npm --offline --prefix packages/cli test`를 고정 사본에서 실행했다. 931/931 통과, 실패·취소·건너뜀 0건(937,684 ms). `artifacts/cli/phase-e33-all.log` 참조. `npm --offline --prefix packages/cli run build`로 만든 CLI 패키지는 설치 검사에 사용한 사본과 바이트가 같다. 실행 파일, SDK와 5개 모듈을 빌드했다.
- 검증 기준은 CLI `1b8da87`과 코어 세션의 작업 파일을 함께 복사한 시점이다. CLI 변경분 16개 경로(삭제·미추적 포함)는 코어 세션이 진행 기록에 남긴 공개 참조·초기값·필드 연동이다. `artifacts/cli/phase-e33-remaining-status.txt`로 구분하고 커밋에서 제외했다. 엔진 소스·루트 설정·코어 빌드 결과는 변경하지 않았다. 이 검증을 재현하려면 코어 세션의 변경도 필요하다.
- Node.js 24.18.0에서 `npm --prefix packages/cli run test:models`와 `test:encounter` 통과. `npm --prefix packages/cli run -s example:encounter | node --import tsx packages/cli/src/main.ts get entities --stdin --named Living --select Health.current --json`으로 Gate 100, Mira 150, Rowan 120을 조회했다. A의 입력 다섯 번 뒤에는 Mira 150, Rowan 100, Damaged 두 번이다. `test:schemas`로 스키마 1,117개 컴파일, 정상 입력 1,723건 수락·오류 입력 1,925건 거부. CLI 소스·검사·예제·빌드 스크립트의 Prettier 검사와 `git diff --check` 통과.
- `npm run -s game:inspect -- works/expedition.compose.yaml --replay=works/expedition.replay.json --at=5.5s --trace`와 단일 파일, 5초, CLI의 `inspect entity Scout`·`--request`를 대조했다. 5초에는 보온 20, 온기 60, 속도 4, 출력 없음. 5.5초에는 보온 0, 온기 40, 속도 3.2, cold 한 번이다. 최초 코어와의 차이는 `graph.rules.1.watches`·`graph.rules.2.reads.0`·`graph.folded`다. 현재 코어와 CLI의 상태·원인·추적 결과가 같다. `artifacts/cli/phase-e33-baseline/comparison.json` 참조.
- `test:worlds` 11개, `test:survey` 7개, `test:passage`, `test:audio`, `test:mix`, `test:audio-live`, `test:studio`, `test:studio-live`, `test:capture-live` 통과. Studio와 CLI의 저장 파일 및 오류 위치 224개가 일치했다. Chrome 159의 WebGL 2에서 동쪽만 470 → 510 → 470 → 510 m로 갱신했고 편집 충돌을 확인했다. 216번째 프레임의 직접 캡처 대비 픽셀 차이는 0, 시점 변경 시 129,581개였다.
- `EVERLIGHT_ENGINE_TARBALL=artifacts/cli/phase-e20-0.2.0.tgz npm --offline --prefix packages/cli run test:browser`를 코어 세션의 공개 빌드 사본에서 실행했다. 빈 프로젝트에 설치한 CLI와 소스에서 A~F의 결과 전체가 같고 SDK 예제 7개도 일치했다. 명령 197개, SDK 3개, 링크 156개, Chrome 159 응답 290건, 프레임 9개 통과. CLI SHA-256 `7e79927aa5cbf30784274c8ee9ef4ad5e38d97a0d3637e10b454be7761afba16`, 엔진 `aa169df7347245b091a160b17f6e012820562e95ce52f332608626a07f0eae3e`. 루트의 예전 엔진 tarball과 구분한다. `artifacts/cli/phase-e33-verification.json`과 `phase-e33-public-browser.log`에 기록했다.
- **미통과와 코어 연동** `npm --prefix packages/cli run test:audio-live -- --strict-fade`는 종료 1이다. 15 ms에 감쇠를 예약한 실행과 예약하지 않은 실행을 비교하면 15 ms 이전 표본 575개가 달랐다(최대 차이 0.319454208). CLI·코어 직접 호출·Chrome 기본 `cancelAndHoldAtTime`의 결과가 같아 전용 검사를 유지했다. `artifacts/cli/phase-e33-fade.log` 참조. E33의 관계 필드 오류에는 여전히 변경 목록의 요청 경로가 필요하다.
- 최종 대조에서 고정 사본 이후 코어에 `packages/engine/src/modeling/`이 추가됐다. `tsc --noEmit --listFiles -p packages/cli/tsconfig.json`에서 해당 디렉터리는 CLI 의존성에 없고, 최신 `test:models` 결과를 설치본과 다시 대조해 A~F가 모두 같았다. 새 모듈 자체는 검증 범위 밖이다. 다음 연동 시 코어가 제공하는 새 패키지로 위 설치 검사를 재실행하고, 관계 변경의 원본 위치와 감쇠 전 표본 보존을 확인한다. 원격 푸시와 배포는 수행하지 않았다.

## 2026-12-21 KST · E33 · 변경 실패의 타입 선언과 생성 요청 위치

- `packages/cli/src/{checkpoints,sessions,change-origins}.ts`에서 같은 읽기의 세션 원본과 변경 문서를 사용한다. `plan changes`, `apply changes`와 `--dry-run`은 코어의 오류와 원인 순서를 유지하고, 이미 저장한 타입은 체크포인트로, 처음 한 번 공급한 타입은 생성·부착의 스키마로 연결한다. 필수 입력을 누락하면 코어의 `context.request`도 가리킨다. 같은 타입을 여럿이 공급하면 명시된 요청 위치만 사용한다.
- `tests/change-origins.test.ts`와 `guides/commands.ko.md`의 두 창고 예제를 추가 검증했다. `node --import tsx --test --test-concurrency=2 packages/cli/tests/{change-origins,game-fragments,lifecycle,relation-edits,model-origins,change-authoring}.test.ts` 22/22, 전용 tsc, 안내서의 거부·재시도와 링크 156개 통과. `artifacts/cli/phase-e33-{edit-before,ambiguous-before,final,requests}.log`에 변경 전 실패와 대조 결과를 남겼다. 전체 문서로 표시되던 재고 오류가 저장된 Units 정의를 가리키며 실패 후 파일은 바뀌지 않는다.
- 코어 연동 요청. 안내서의 `custody.json`으로 `everlight create session custody -f custody.json` 직후 `everlight patch relation Owns --from A --to Sword --fields '{"slot":7}' --pass-through > bad-slot.json`, `everlight plan changes --session custody -f bad-slot.json --json`을 실행한다. 실제 `field.invalid`은 `entities[1].relations[0].fields.slot`과 `committed: false`를 준다. 후보 게임 안의 인덱스로는 여러 변경 중 원본을 식별할 수 없어 문서 수준으로 표시한다. 생성 요청처럼 `context.request = ["changes",0,"fields","slot"]`을 제공하면 정확히 표시할 수 있다. `artifacts/cli/phase-e33-relation-sample.path`의 `slot.failed.json` 참조.
- E31 설치본에서 브라우저 9개 프레임, 명령 197개와 SDK 3개가 통과했다. 다음은 E32와 이 변경을 포함한 동일 사본의 전수·설치 검사와 Scout 재대조다.

## 2026-12-21 KST · E32 · A~F 전체를 CLI 명령으로 조립하고 조립본으로 실행

- `packages/cli/examples/{guild,fleet,factory,encounter,inventory}.mjs`에서 D는 A의 Living과 B·C의 보관함·장비 정의를, E는 A의 Health·Damage를 재사용한다. F는 순환 관계와 즉시 계산 순환을 구별한다. `tests/{model-check,emit-example,consumer}.mjs`, `package.json`과 README에 세 예제를 연결했다. D·E의 관계 변경 목록과 F의 거부 사례까지 CLI로 만든다.
- `npm --prefix packages/cli run test:models` 여섯 사례 소스 통과. `npm --prefix packages/cli run -s example:guild`·`example:fleet`·`example:factory`의 출력에 CLI를 연결해 Rowan만 선별, Ana → One 좌석 0, 공급망 A·B·C를 확인했다. 조립한 각 게임의 전체 IR과 F의 순환 실패도 TypeScript 원본과 대조했다. 길드 해산 후 숙련도 0.7과 단계 2, 함선 삭제 후 승무원 두 명, B 삭제 후 A가 남는다. `artifacts/cli/phase-e32-{ef,guild,models,smoke}.log`, 변경 스크립트 포맷과 링크 156개 통과.
- 현재 E31 브라우저 검사에는 이번 세 예제가 없다. 다음은 구조 편집 오류의 문서 위치를 코어의 경로와 요청 출처로 연결하고 최신 사본의 전수·설치 검사를 실행한다.

## 2026-12-21 KST · E31 · B의 이동과 C의 장비 교체를 CLI 명령으로 조립

- `packages/cli/examples/{stockroom,transactions}.mjs`는 `create message`와 `create batch`, 구조 버전·소유 조건, 관계 편집을 합친다. `tests/{model-check,consumer,emit-example}.mjs`, `package.json`, README와 명령 가이드에 연결했다. `npm --prefix packages/cli run -s example:stockroom`으로 두 창고의 게임을 출력할 수 있다.
- `npm --prefix packages/cli run test:models` A~F와 안내서 창고 예제, 링크 153개 통과. `artifacts/cli/phase-e31-{transaction,models}.log`. 구조 버전 1·2·5에서 양도 및 이동 목록이 공개 예제 함수와 같다. 뒤쪽 credit 실패 시 6/9, 대기 0, 알림 없음, 전체 저장 파일 보존을 확인했다. 하나를 옮기면 5/10, Debited와 1초 뒤 Received 각 한 번이다. 같은 구조 버전은 재사용할 수 없다. 장비 교체 후 주 장비는 S다.
- 앞선 E29 전수 검사는 전용 tsc와 `npm --offline --prefix packages/cli test` 925/925(704,321 ms). E30의 `test:consumer -- --models-only`는 엔진 SHA-256 `aa169df7347245b091a160b17f6e012820562e95ce52f332608626a07f0eae3e`로 A~F의 전체 결과가 소스와 같다. 설치 SDK와 실행 파일의 세 게임도 일치했다. E31 설치본 `test:browser`는 진행 중이다. 다음은 D~F에서 질의·관계·피해의 재사용과 계산 순환 거부를 실제 조립본으로 확인한다.

## 2026-12-21 KST · E30 · B와 C의 CLI 조립본을 실제 실행 입력으로 사용

- `packages/cli/examples/{authoring,encounter,inventory,equipment}.mjs`에서 A의 Character와 B·C의 Stock, Storage, 카탈로그, 관계 정의를 재사용한다. `tests/{example-commands,emit-example,encounter,encounter-check,model-check,consumer}.mjs`, `package.json`, README에 명령 예제와 별도 소비자 검사를 연결했다. CLI 명령 외에 준비된 게임이나 엔진 빌더를 예제의 입력으로 주지 않는다.
- `npm --prefix packages/cli run -s example:inventory`, `example:equipment`, `example:encounter` 출력 통과. A는 원본 JSON, B와 C는 각각 소스 공개 API의 전체 IR과 같다. `npm --prefix packages/cli run test:models` A~F, `test:encounter`, 링크 150개 및 변경한 스크립트의 Prettier 검사 통과. `artifacts/cli/phase-e30-{examples,final-models,encounter}.log` 참조. B의 라벨과 수식어는 잘못된 연속 변경과 소유자 교체 뒤에도 유지되고 같은 계획에서 새로 실행하면 빈 배열이다.
- E30의 12개 변경 파일이 동일한 사본에서 두 패키지의 `test:consumer -- --models-only`를 실행 중이다. 다음은 재고 이동과 양도 명령을 CLI 조립본으로 바꾸고 늦은 거절, 재시도와 지연 알림을 비교한다.

## 2026-12-21 KST · E30a · 장비 관계를 첫 인스턴스보다 먼저 조립하기

- B·C의 `game(catalog(definitions), Contains, Equipped)`는 재사용 가능한 게임 조각이다. 기존 CLI가 `Stock.definition`을 공급하기 전에 연결해 `relation.asset`으로 거부했다. `packages/cli/src/game-authoring.ts`에서 `create game`, `compose game`, `override game`에 `--fragment`를 추가했다. 이때만 `gameResult`의 성공 결과를 연결 전 반환한다. 입력·합성 검사와 기본 연결, 세션의 전체 컴파일은 그대로다. 공유 파일의 초기값 편집 부분은 별도 세션이 유지한다.
- `node --import tsx --test --test-concurrency=2 packages/cli/tests/{game-fragments,catalog-authoring,model-origins,composition-permissions}.test.ts` 12/12, 전용 tsc와 `npm --prefix packages/cli run test:schemas` 1,117개 컴파일·1,723개 수락·1,925개 거부. 연결 전 조각의 세션 생성은 저장 파일 없이 실패하고 잘못된 교체 ID는 원본을 가리켰다. `guides/commands.ko.md`에서 두 선수 예제의 전체 코드 블록을 실행해 [4,12] → [12,12]를 확인했다.
- `artifacts/cli/phase-e30-{bc,bc2,bc3}.log`의 원본 대조에서 관계의 선행 연결과 광석 정의의 hands 오기(1 → 0)를 수정했다. CLI 89회로 만든 B·C 전체 IR이 코어와 같다. 다음은 이 비교를 설치본과 `test:models`에 상시 포함한다.

## 2026-12-21 KST · E29 · 정수 키를 보존하는 맵과 순서가 있는 배열

- B, EML-2·8의 Stock을 `packages/cli/src/{core-collections,collection-authoring,declarations}.ts`와 `build.mjs`에 연결했다. 기존 저장 검증은 통과했고 타입 조립이 필요한 세 시험에서 `resource.unknown`을 확인했다. `create map --key '{"type":"integer"}' --stdin`과 `create array --unique-by name --stdin`은 코어의 `everlight-engine/collections`에서 선언을 만든다. `create property`, `create struct`, `create component`로 다시 합성할 수 있다. `Result.map`은 별도 함수다.
- `node --import tsx --test --test-concurrency=2 packages/cli/tests/{collection-authoring,struct-parts,stored-fields,change-authoring,command-schema}.test.ts` 20/20과 전용 tsc 통과. 정수 키 정렬 [1,9], 수식어 순서 wind·armor, 다른 개체의 빈 목록, 잘못된 키 타입·중복 키·중복 값·길이 초과·중복 속성 다섯 거부와 저장 원본을 실제 복원·직접 편집으로 확인했다. `npm --prefix packages/cli run test:schemas` 1,117개 컴파일·1,723개 수락·1,925개 거부.
- `guides/commands.ko.md`의 대장간 예제와 뒤따르는 필드 조회, E28 카탈로그 예제를 빌드한 CLI로 다시 실행하고 번들의 외부 공개 경로를 확인했다. `artifacts/cli/phase-e29-{build,target,schemas}.log`, 링크 148개. E29 고정본 전수 검사 진행 중이다. 다음은 B·C의 정적 자료, 소유와 장비, Stock을 CLI 명령으로 조립해 원본 공개 선언과 대조한다.

## 2026-12-21 KST · E28 · 정적 아이템 정의와 인스턴스 연결

- B와 C에서 정의 두 개를 넣고 검 하나만 배치하는 사례를 재현했다. `packages/cli/src/{core-queries,catalog-authoring,query}.ts`의 `compile catalog`가 공개 `catalog`와 `compileGameResult`로 카탈로그를 빈 게임 조각으로 만든다. `export catalog`는 게임과 저장 세션의 정적 번들을 반환한다. `query catalog`에 다시 넣을 수 있다. 공유 파일은 두 줄만 등록했다.
- `node --import tsx --test --test-concurrency=2 packages/cli/tests/{catalog-authoring,game-authoring,observation-locations,entity-fields}.test.ts` 16/16, `{catalog-authoring,model-origins,entity-fields}` 12/12, 전용 tsc 및 `npm --prefix packages/cli run test:schemas` 1,113개 컴파일·1,721개 수락·1,921개 거부. `guides/commands.ko.md`의 검과 도끼 예제와 링크 148개 통과. `artifacts/cli/phase-e28-*`에서 변경 전 명령 거부 3건과 결과를 비교했다.
- 개체가 지워진 뒤에도 카탈로그 두 행과 색인이 남는다. 중복 키, 번들 충돌, 버전·키 오류는 실제 컴파일러의 경로와 원인을 대조했다. 중복 키는 코어가 빈 경로와 `composition.invalid`를 주므로 구체적인 행을 임의로 지정하지 않는다. 다음은 B의 배열과 맵을 컬렉션 공개 함수로 만들어 Stock의 형식·저장·실패 결과를 대조한다.

## 2026-12-21 KST · E27b · A와 C~F의 실제 설치본에서 생성과 삭제

- `packages/cli/tests/model-check.mjs`와 `packages/cli/README.md`에 생성·부착·삭제 검사를 반영했다. A에서 피해를 받은 Sol의 세션으로 Rowan 선언을 내보내 생성한다. 중복 요청은 저장 파일을 보존한다. 체력과 상한은 배치 120/150 → 기본값 재부착 100/100 → 같은 ID 재생성 120/150이다. 설치한 코어가 체크포인트를 직접 열어 이전 핸들 무효화와 Sol 65를 확인한다. C~F에서는 `despawn entity`로 장비, 길드, 함선, 순환 공급망을 바꿔 연결 정리와 삭제 거부를 확인한다.
- `npm --prefix packages/cli run test:models`와 `EVERLIGHT_ENGINE_TARBALL=artifacts/cli/phase-e20-0.2.0.tgz npm --offline --prefix packages/cli run test:consumer -- --models-only`의 A~F 여섯 결과 전체가 같다. 검증 경로는 `artifacts/cli/phase-e27b-{final-models,installed}.log`, 코어 SHA-256 `aa169df7347245b091a160b17f6e012820562e95ce52f332608626a07f0eae3e`다. 코어는 다시 패키징하지 않았다.
- 앞선 E26 고정본의 `npm --offline --prefix packages/cli run test:browser`도 종료 코드 0, 9프레임·안내서 명령 194개·SDK 3개·링크 148개 통과다. E27의 새 사용 예제는 로컬에서만 실행했으므로 이후 전체 설치 검증에 포함한다. 다음은 B·C의 정적 아이템 정의와 변경 가능한 개체를 CLI로 결합·분리한다.

## 2026-12-21 KST · E27 · 같은 선언으로 배치와 생성, 같은 ID로 재생성

- EML-1~3, 8과 A의 실사용 경로다. `packages/cli/src/{core-changes,lifecycle,entity-authoring,members}.ts`에 `spawn entity`, `despawn entity`, `attach component`, `detach component`를 연결했다. 다섯 시험에서 먼저 `command.unsupported`를 재현했다. 생성은 개체 또는 배열, 부착은 단독 컴포넌트 선언 또는 게임에 등록된 데이터 타입 이름을 받는다. 네 동작은 읽기 전용으로 코어 변경 목록을 작성한다. `plan changes`와 `apply changes`가 같은 코어 편집을 수행한다. `-f`로 부착할 때 자동완성도 그 파일에서 로컬 이름을 읽는다.
- `node --import tsx --test --test-concurrency=2 packages/cli/tests/{lifecycle,entity-authoring,relation-edits,component-authoring,entity-watch,completion-conditions}.test.ts` 23/23, 전용 tsc, `npm --prefix packages/cli run test:schemas` 1,109개 컴파일·1,719개 수락·1,917개 거부, `guides/commands.ko.md` 치료사 예제 실행, 링크 148개 통과. `artifacts/cli/phase-e27-*`에 실패와 결과가 있다.
- 피해 후 100인 Rowan을 내보낸 선언으로 다시 생성하면 120이 되고, 저장 후 복원한 엔진도 이전 핸들을 거부한다. Ana의 상속 값을 분리하고 다시 부착하면 10과 rookie, Bea는 25를 유지한다. 중복 ID와 필수 필드 누락은 직접 호출과 같은 오류로 거절되고 세션 전체가 바이트 단위로 같다. 공유 `members.ts`는 등록과 자동완성만 별도 반영했다. 다음은 A~F의 실제 설치본에서 생성과 관계 삭제 정책을 대조한다.

## 2026-12-21 KST · E26 · A에서 공유 초기값 편집의 영향 확인

- `packages/cli/src/{initial-changes,declarations}.ts`. `create initial-change Rowan.Health.current --template Elite --value 130`은 공개 `initialChangeSchema` 규격을 따르고 `compose initial-changes`로 다시 합친다. `plan initial-changes -f encounter.game.json --with edits.json --read-only`는 `GamePlan.withInitial` 전후의 `fields`와 `sourceOf`를 대조한다. 적용된 번호와 다른 값에 가려진 번호, 변경 전후 입력과 최초 값, 제약과 변경 목록의 원문 위치를 확인할 수 있다. 코어 세션이 제공한 `edit game`과 같은 목록을 사용한다. 실행·저장은 하지 않는다.
- `tests/initial-changes.test.ts`에서 추가 전 `resource.unknown`과 첫 등록의 누락된 미리보기 권한을 재현했다. `node --import tsx --test --test-concurrency=2 packages/cli/tests/{initial-changes,entity-fields,component-inspection,composition-permissions}.test.ts` 14/14. 전용 타입 검사와 `test:schemas` 1,101개 컴파일·1,715개 승인·1,909개 거부 통과. `guides/commands.ko.md` 셸에서 공유값을 수정하면 Ada 43 유지, Sol 45→48, 개인값까지 바꾸면 Ada 44와 Sol 48, 원본 45 유지. `artifacts/cli/phase-e26-{missing-before,plan,final,wire}.log`, `phase-e26-sample.path`.
- `phase-e24c-all.log`의 격리 사본 전체 906/906 통과. E25·E26은 이 사본 이후 추가했다. 설치·브라우저 검사 `phase-e26-public-browser.log` 진행 중. 다음은 같은 엔티티 조각을 직접 배치하거나 구조 변경으로 생성해 실행 후 상태를 대조하는 것이다.

## 2026-12-21 KST · E25 · Encounter를 처음부터 명령으로 조립하고 설치본 대조

- `packages/cli/examples/encounter.mjs`는 완성된 모델을 읽지 않고 수치 타입·필드·제약·수식·입력·피해·발행·접근·시스템·질의·템플릿을 만든다. `package.json`·`README.md`와 `tests/{encounter,encounter-check,consumer}.mjs`에 소스와 설치본 실행을 연결했다. `npm --prefix packages/cli run -s example:encounter`의 JSON 전체가 A 원본과 같았다. `get entities --stdin --named Living --select Health.current`에서 처음 Gate 100, Mira 150, Rowan 120이다.
- `test:encounter`의 세 입력 및 `test:models`의 YAML·JSON·TypeScript·CLI 네 입력은 같은 IR과 매 단계의 상태, 거절 3건과 Damaged 2회를 보였다. 끝에는 Mira 150, Rowan 100이다. A~F 6/6. `EVERLIGHT_ENGINE_TARBALL=artifacts/cli/phase-e20-0.2.0.tgz npm --offline --prefix packages/cli run test:consumer -- --models-only`를 격리 사본에서 실행했다. 공개 SDK 예제와 실제 바이너리의 게임 JSON 및 소스·설치본 A~F 결과 전체가 일치했다. 코어 SHA-256 `aa169df7347245b091a160b17f6e012820562e95ce52f332608626a07f0eae3e`. 안내서 링크 148개 확인.
- 근거 `artifacts/cli/phase-e25-{author-before,assembled,encounter,models,installed}.log`, `phase-e25.game.json`. 전체 안내서와 브라우저 검사는 갱신 전이다. 다음은 A에서 기반과 배치의 초기값 변경을 따로 만들어 적용 전 영향을 대조하는 것이다.

## 2026-12-21 KST · E25a · 빈 게임과 엔티티의 최소 읽기 권한

- A를 빈 Character부터 만들면서 `create entity`와 `create game`의 입력 없는 요청도 `filesystem` 권한을 요구하는 문제를 재현했다. `packages/cli/src/{packages,entity-authoring,game-authoring}.ts`에서 기본 권한을 `read`로 두고 파일·표준 입력·선택 파일에 `filesystem`을 선언했다. 플러그인 코드 선택과 실행은 기존 호스트 권한을 따른다.
- `node --import tsx --test --test-concurrency=2 packages/cli/tests/{composition-permissions,game-authoring,entity-authoring}.test.ts` 10/10 및 전용 타입 검사 통과. 권한 없는 입력 여섯 가지에서 읽기 호출 0회. `artifacts/cli/phase-e25a-{permissions-before,optional,optional-types}.log`. 코어 세션의 같은 파일 편집은 분리했다. 다음은 실제 A 조립을 명령 서비스와 설치 바이너리로 대조한다.

## 2026-12-21 KST · E24c · B의 관계 집계와 복원한 실행 계획

- `packages/cli/src/{core-queries,expression-authoring}.ts`에 공개 `count`를 쓰는 `create formula count Contains [--entity A] [--where '{"slot":1}']`를 추가했다. `tests/relational-formulas.test.ts`에서 소유권 이전 전후 A·B의 사용량, 역방향 소유자 수와 필터 결과가 `[1,0,1,1] → [0,1,1,0]`이며 직접 실행과 일치했다. 잘못된 필드와 출발점도 엔진 진단과 대조했다.
- `guides/commands.ko.md`의 셸 실행에서 `query formula --session`이 `observation.stale`로 실패했다. `src/{checkpoints,observation-source}.ts`에서 별도로 다시 컴파일하던 경로를 제거했다. `GamePlan.restore`와 수식·조건식이 같은 그래프를 사용한다. 세션·스냅샷 전후 및 원본 보존 확인. 문서의 B 슬롯 수 0→1, 검 소유자 1.
- `node --import tsx --test --test-concurrency=2 packages/cli/tests/{relational-formulas,observation-source,observation-locations,checkpoint,resume-locations,signal-observation,observations,relation-edits}.test.ts` 25/25. 자동완성 포함 9/9, 타입 검사, `test:schemas` 1,095개 컴파일·1,712개 승인·1,903개 거부 통과. `artifacts/cli/phase-e24c-{count-before,restore-before,restore,aggregate,wire}.log` 및 `phase-e24c-sample.path`.
- E23 통합 사본 896/897, 유일한 `create effect path`를 f2974ce에서 고쳤다. 최신 사본 전체 검사 `phase-e24c-all.log` 진행 중. 보관한 코어 패키지와 같은 시점의 소스에서 현재와 다른 `relations.ts` 한 곳은 공백 정리 후 JS 출력이 같았다(`phase-e24c-engine-comparison.log`). 다음은 A 전체를 CLI 명령으로 작성해 YAML·JSON·TS와 대조하는 것이다.

## 2026-12-20 KST · E24b · B·C 소유권 이전과 관계 필드 변경

- `packages/cli/src/{core-changes,relation-authoring}.ts`에서 `connect relation`·`disconnect relation`·`patch relation`을 공개 `connect`·`disconnect`·`updateLink`와 `changes`에 연결했다. 반환한 변경 목록은 읽기 권한으로 작성하고 기존 `plan/apply changes`를 통해서만 세션을 바꾼다. `--if-present`에서도 대상이 둘이면 모호성을 거부한다.
- `tests/relation-edits.test.ts` 추가 전 `command.unsupported`. `node --import tsx --test --test-concurrency=2 packages/cli/tests/{relation-edits,relation-authoring}.test.ts` 7/7, 전용 타입 검사와 `test:schemas` 1,095개 컴파일·1,712개 승인·1,903개 거부 통과. 소유권 중복·해제 모호성·불변 필드 변경 시 `Simulation.edit` 오류와 같고 세션은 바이트 단위로 보존됐다. 이전 리비전 재사용도 거부했다.
- `guides/commands.ko.md`의 검 이전을 셸에서 실행해 예상과 확정 결과, B 소유와 슬롯 3을 확인했다. 근거 `artifacts/cli/phase-e24b-{before,connect,wire}.log`와 `phase-e24b-sample.path`. 다음은 B의 `count`를 수식에 연결해 소유권 이전과 필터에 따른 슬롯 집계를 확인한다.

## 2026-12-20 KST · E24 · B·C 관계와 관계 타입의 선언·조회·재사용

- `packages/cli/src/{core-queries,relation-authoring,declarations}.ts`. `create relation-type`·`create relation`은 공개 `relationType`·`relation`을 쓴다. `get relation-types`와 `get relations`는 파일이나 세션의 연결 결과에서 순서와 경로, 적용한 필드 기본값을 보존한다. `export relation-type`과 `export relation`은 다시 조립할 수 있는 선언을 반환한다. 정방향 역할과 역방향 이웃 질의를 구분했다.
- `tests/relation-authoring.test.ts` 도입 전 `resource.unknown`. `node --import tsx --test --test-concurrency=2 packages/cli/tests/{completion-conditions,relation-authoring,entity-relations,named-queries}.test.ts` 15/15 및 타입 검사 통과. B·C의 Contains·Equipped 선언, 중복 소유 `relation.owned`, 필드 기본값, 연결 부재와 빈 목록을 대조했다. `npm --prefix packages/cli run test:schemas` 1,089개 컴파일·1,709개 승인·1,897개 거부.
- `guides/commands.ko.md`의 소유권 예제를 새 프로젝트에서 실행했다. 선언과 내보낸 파일이 같고 이전 후 정방향 `B → Sword`, 역방향 `owner → B`였다. 근거 `artifacts/cli/phase-e24-{roles-before,final,wire}.log`, `phase-e24-sample.path`. 새 명령의 설치본 대조는 남았다. 다음은 이전과 필드 수정을 공개 구조 변경 API로 작성하고 실패 시 세션 원본을 대조하는 것이다.

## 2026-12-20 KST · E23b · 필드 경로 자동완성의 유효한 예시

- EML-4·6의 A 경로 `Health.current`. 고정한 통합 사본의 전수 검사에서 `create effect path`가 실패했다. `referenceSchema.shape.path`는 필드 배열을 요구하는데 예시가 없어 검사기가 문자열을 사용했다. `packages/cli/src/field-operand.ts`에 JSON Schema 예시 `["current"]`를 선언했다. 엔진 검증 규칙과 검사 범위는 그대로다.
- `node --import tsx --test --test-concurrency=2 packages/cli/tests/{completion-conditions,field-operands}.test.ts` 7/7, 조건이 있는 119개 명령의 부분 입력 15,850개 및 CLI 전용 타입 검사 통과. `artifacts/cli/phase-e24-{options-before,examples,examples-types}.log`. 이전 고정본의 나머지 실패와 새 고정본 전체 검사는 별도 확인한다. 다음은 관계 선언·조회 예제의 문서 실행 결과를 대조하는 것이다.

## 2026-12-20 KST · E23 · 조립된 질의·관계·타입·템플릿의 선언 위치

- A·B와 EML-4·6·8. `packages/cli/src/{game-authoring,game-origins}.ts`에서 실패한 조립의 공개 `expandGame` 관찰자와 입력 문서를 연결했다. 엔진 경로와 오류는 보존하고 실제 수정할 문서, 조각 번호, 선언 주소를 돌려준다. 교체된 엔티티, 공용 타입으로 빠진 의존성 다음의 컴포넌트, 두 상속 값의 충돌, 여러 조각을 낸 기능도 검사했다. `guides/commands.ko.md`에 읽는 법을 적었다.
- `tests/model-origins.test.ts` 추가 전 3건 모두 위치가 없었고, 여러 조각을 반환하는 기능의 두 번째 조각도 누락됐다. `node --import tsx --test --test-concurrency=2 packages/cli/tests/{model-origins,game-authoring,named-queries,entity-fields}.test.ts` 16/16, `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json` 통과. 근거 `artifacts/cli/phase-e23-{before,expansion-before,assembly,assembly-types}.log`. 기능은 호출마다 한 번만 확장한다. 질의·관계의 기능별 세부 경로는 공개 추적기가 제공하지 않아 호출 옵션을 표시한다.
- 같은 파일에 있던 코어 세션의 `edit game`은 통합 검사에 포함하고 이 커밋에서 제외했다. 전체 검사 `phase-e23-all.log` 진행 중. 다음은 B·C의 관계 타입과 연결을 공개 `relationType`·`relation`으로 생성하고 조립 결과를 대조하는 것이다.

## 2026-12-20 KST · E22 · EML-3·5·9 이름 있는 질의와 공간 조건

- `src/{core-queries,query-authoring,declarations}.ts`의 `create query`와 `compose query`가 코어 `query`·`refine`을 호출한다. `get queries`와 `export query`는 게임·세션에서 연결한 선언을 다시 읽는다. `named-query`와 `query-terms` 스키마를 등록했고 `src/field-operand.ts`도 새 공개 `referenceSchema`에서 경로를 얻는다.
- `tests/named-queries.test.ts`에서 처음에는 미등록 리소스, 두 번째는 합쳐서 129개가 된 조건이 `command.result`로 분류되는 현상을 재현했다. 이제 `schema.invalid`와 추가한 `requires` 원문을 반환한다. 5m 경계와 동률·상위 2개·생성·삭제를 실제 세션과 `select`로 대조해 빈 결과→B,C→C,D. 빈 추가·중복 제거·조건 결합·관계 포함을 확인했다. `node --import tsx --test packages/cli/tests/{named-queries,field-query,field-operands,entity-relations,entity-fields}.test.ts` 15/15와 타입 검사, `test:schemas` 1,077개 컴파일·1,703개 승인·1,885개 거부 통과.
- `guides/commands.ko.md` 블록에서 Living→Critical 등록 후 처음 0명, 부상 후 Medic 38을 확인했다. 근거 `artifacts/cli/phase-e22-{query-before,size-before,joined,wire}.log`. 설치본의 새 명령 검증은 남아 있다. 다음은 조립한 게임의 잘못된 질의·관계·타입을 해당 피연산자의 원문에 연결하는 것이다.

## 2026-12-20 KST · E21 · EML-4·9 규칙의 접근 선언과 실제 의존성

- `src/{rule-authoring,members}.ts`에서 `create rule --access`, `get schema rule-access`, `export rule --emit access`와 `explain rule`을 연결했다. 이름이 없는 규칙도 선언을 유지한다. `compose rule`로 효과를 덧붙인 뒤 게임으로 연결할 때 실제 읽기·쓰기·발행·관계 접근을 코어가 확인한다. `members.ts`의 병행 변경은 분리했다.
- `tests/rule-access.test.ts`에서 도입 전 `option.unknown`을 재현했다. 네 목록을 하나씩 비워 `compileGameResult`와 동일한 `rule.access` 및 원문 위치를 확인했다. `node --import tsx --test packages/cli/tests/{rule-access,rule-authoring,members,field-operands}.test.ts` 12/12, 전용 타입 검사와 `test:schemas` 1,069개 컴파일·1,699개 승인·1,877개 거부 통과. `guides/commands.ko.md`의 Medic 블록에서 로컬 접근과 `Medic.Health.current` 바인딩 및 38을 확인했다. 근거 `artifacts/cli/phase-e21-{access-before,declarations,schemas}.log`.
- 다음은 `query`와 `refine`으로 이름 있는 질의를 조립하고 `get entities --named`에서 동적 결과와 명시한 정렬·제한을 검증하는 것이다.

## 2026-12-20 KST · E20c · EML-6·9·10 배포본별 소유권 회귀 분리

- `tests/consumer.mjs`와 `README.md`에 `npm --prefix packages/cli run test:consumer -- --models-only`를 추가했다. 같은 오프라인 설치와 SDK 타입 검사 및 실제 바이너리로 A~F를 실행하고 패키지 지문을 함께 출력한다. 브라우저 옵션과 함께 주면 명시적으로 거절한다.
- 동일한 CLI 설치 파일에서 `EVERLIGHT_ENGINE_TARBALL=artifacts/cli/phase-e20-0.2.0.tgz`로 6/6, 소유자 B와 이전 1건, 재고 5/10을 확인했다(`phase-e20c-installed.log`). `phase-e11-0.2.0.tgz`는 `referenceSchema` 공개 이전이라 현재 CLI를 불러올 때 종료 1이다(`phase-e20c-before.log`). 버전 0.2.0만 같다고 같은 API로 간주하지 않는다.
- 별도 패키지 경계에서 공개 `compileGame`으로 같은 Owns(A→Sword)와 `requireLink(Sword,owner,id)` 후 이전을 대조했다. 이전 배포본은 자기 자신을 승인하고 A를 거절했다. 최신 배포본은 B·자기 자신을 거절하고 A만 승인했다. 거절 시 스냅샷은 일치했다(`artifacts/cli/phase-e20c-{inverse.mjs,delta.log}`). 새 배포본의 전체 브라우저 검증은 미실행이다. 다음은 `rule.access`의 선언·추출과 누락 시 진단을 검사한다.

## 2026-12-20 KST · E20b · EML-4·6·8 소유권의 정방향과 역방향 조건

- `src/{core-changes,change-authoring}.ts`에 `create change --require-link owner --from Sword --to A`를 추가했다. `--at-revision`과 함께 목록의 앞에 넣을 수 있다. 판정은 현재 세션을 복원한 코어가 수행한다. `tests/{inverse-guard.test.ts,model-check.mjs,schema-contracts.mjs}`와 `README.md`·`guides/commands.ko.md`에서 정방향과 역방향을 확인한다.
- `node --import tsx --test packages/cli/tests/{inverse-guard,change-authoring}.test.ts` 5/5, CLI 타입 검사 통과. 양방향 이전에서 잘못된 소유자와 자기 자신은 `relation.required`, 원문 `[1]`. 거부와 미리보기에서 세션의 모든 바이트가 같다. `npm --prefix packages/cli run test:models` 6/6. 사례 B에서 이전 후 A·S는 거절, B로 확인하는 다음 이전 후보에서 B와 C의 잔여 칸 1·0, 실제 소유자 B와 이전 출력 한 건 유지. `test:schemas` 1,069개 컴파일·1,699개 승인·1,877개 거부. 근거 `artifacts/cli/phase-e20b-{link-before,endpoint,models,wire}.log`.
- E17 사본의 `test:browser` 재검사 통과(`phase-e17-public-browser.log`). 명령 187개 블록 317,806 ms, SDK 3개와 링크 147개, 프레임 9개 확인. 시간 제한을 변경하지 않았다. 이후 추가한 조건은 새 엔진과 이전 엔진의 설치본에서 각각 검증할 예정이다.

## 2026-12-20 KST · E20 · EML-3·4·5·8 현재 개체와 관계 대상의 중첩 수치 필드

- `src/{field-operand,boosts,triggers,expression-authoring,effect-authoring}.ts`에서 `--path '["pool","current"]'`를 공개 참조 스키마와 `ref`·`related`에 연결했다. `via`와 함께 사용할 수 있다. 명시한 주소의 경로와 별도 배열을 이중 공급하거나 대기·출력·이벤트에 쓰면 거절한다. 코어 세션의 `component-authoring.ts`는 그대로 두었다.
- `tests/field-operands.test.ts`에서 도입 전 `option.unknown`, 도입 중 선택 트리거의 인자 타입 오류를 재현했다. 동적으로 등록하는 관측 옵션 스키마를 재사용했다. `node --import tsx --test packages/cli/tests/{field-operands,deadlines,transitions,effect-authoring,expression-authoring,boost-authoring,triggers}.test.ts` 26/26과 CLI 타입 검사 통과. 재생 시 Mage 80→60, Pilot 80→83, 최대값 100 유지, 출력 순서와 관찰 대상도 직접 실행과 일치했다. `guides/commands.ko.md`에서 Medic 45→38과 링크 147개 확인. 근거 `artifacts/cli/phase-e20-{paths-before,probe,consumers}.log`.
- 코어 세션의 새 배포본을 읽기 전용으로 비교해 `structure.js` 일치를 확인했다(`phase-e20-0.2.0.tgz`, SHA-256 `aa169df7347245b091a160b17f6e012820562e95ce52f332608626a07f0eae3e`). 다음은 사례 B의 역방향 `requireLink`를 설치본에서도 검증하는 것이다.

## 2026-12-20 KST · E19 · EML-1·2·4·9 필드와 제약을 가진 구조체 재사용

- `src/{core-properties,struct-authoring,declarations}.ts`가 공개 `property`·`constraint`·`struct`에 연결된다. `create property`, `create/compose struct`에서 필드·제약·기존 구조체를 함께 합성한다. 필드로 감싸면 중첩하고 구조체 자체를 주면 멤버를 합친다. 제약 실행 순서는 유지한다.
- `tests/struct-parts.test.ts` 도입 전 리소스 누락과 도입 중 비어 있는 옵션 조건 배열 오류를 재현했다. 선택 조건이 없는 명령에서 해당 속성을 생략했다. `node --import tsx --test packages/cli/tests/{struct-parts,numeric-parts,typed-components,registry-batch,command-schema}.test.ts` 15/15, CLI 타입 검사와 `npm --prefix packages/cli run test:schemas` 1,069개 컴파일·1,697개 승인·1,873개 거부 통과. 비용 지불 후 Health.ratio 1, Mana.ratio 0.75. 한도 초과 입력 `component.constraint`, 같은 필드의 두 원문 경로를 확인했다.
- `guides/commands.ko.md`의 Reserve 블록을 별도 실행해 필드 둘과 제약 하나, 링크 147개 확인. 근거 `artifacts/cli/phase-e19-{struct-before,types,shapes,final,check}.log`. 설치본 전체 검사는 E17 사본까지 진행 중이다. 다음은 로컬과 관계 경유 필드를 수식·효과·트리거에서 참조하고 실제 값과 이벤트까지 대조한다.

## 2026-12-20 KST · E18 · EML-1·2·9 수치 타입의 속성 합성

- `src/{core-properties,type-authoring,declarations}.ts`에서 `create/compose/override numeric`을 등록했다. CLI는 부분 입력과 파일 투영을 다루고 공개 `numeric`이 속성을 수집하고 공급자·교체·범위를 판정한다. 완성값은 `create component --type`이나 다음 합성에 다시 쓸 수 있다.
- `tests/numeric-parts.test.ts`는 도입 전 `resource.kind`를 확인했다. 네 속성 24개 순열 및 직접 함수 결과, 빈 추가, 기본값→계산값 교체, 일반·교체 중복의 두 원문, 없는 속성·잘못된 기본값을 검사했다. `node --import tsx --test packages/cli/tests/{numeric-parts,registry,command-schema}.test.ts` 14/14, 타입 검사 통과. `npm --prefix packages/cli run test:schemas` Go 1,063개 컴파일, 1,694개 승인·1,867개 거부. `guides/commands.ko.md` 단독 실행에서 새 Charge 0.8, 원본 0.4 확인. 근거 `artifacts/cli/phase-e18-{numeric-before,parts,contracts,verify}.log`.
- 최신 전체 설치 검증은 아직 진행 중이다. 다음은 `property`·`constraint`·`struct`로 재사용한 선언이 같은 필드 집합과 제약 순서를 보존하는지 검사한다.

## 2026-12-20 KST · E17 · EML-1·3·9 배치 입력 교체와 충돌한 두 원문

- `src/entity-authoring.ts`에서 `entity-replacement`에 공개 `valuesSchema`를 추가했다. 같은 계층에 직접 공급한 필드만 `override`로 교체한다. `src/input.ts`가 필드 진단 `context.previous`도 동일한 파일·표준 입력 투영으로 찾는다. 정확히 찾은 위치만 덧붙이고 오류 객체와 원인 트리는 유지한다.
- `tests/placement-inputs.test.ts` 두 건은 수정 전 종류 거부와 원문 한 곳 누락을 재현했다. `node --import tsx --test packages/cli/tests/{placement-inputs,typed-components,entity-fields}.test.ts` 7/7, 별도 `entity-authoring` 4/4, CLI 타입 검사 통과. 같은 필드의 공급과 교체를 각각 중복해 두 파일 또는 한 배열의 두 위치, 저장된 응답의 `explain error`를 확인했다. 로컬 값 전체가 없는 경우 `value`를, 일부만 없으면 그 필드를 가리키는 엔진 경로를 그대로 검사한다.
- `guides/commands.ko.md` 절을 독립 실행해 Medic current 45→47, maximum 50, 원본 45와 링크 147개 확인. 근거 `artifacts/cli/phase-e17-{input-before,values,final}.log`. 최신 사본의 전체 회귀는 별도 진행한다. 다음은 `numeric`·`property`·`struct`를 통해 독립 속성 24개 순열과 중복 공급을 검증한다.

## 2026-12-20 KST · E16 · EML-3·8·9 상속한 데이터 필드 사이의 신호

- `src/port-authoring.ts`의 두 토큰 제한을 엔진 `signalKeySchema`와 기존 `fieldRef`로 교체했다. `create port`에서 깨진 주소는 실행 전 `schema.invalid`, `resource.id`로 거절한다. `tests/{nested-signals,port-authoring}.test.ts`, `guides/commands.ko.md`에 교차 연결과 독립 실행 예를 추가했다.
- Node 24에서 `node --import tsx --test packages/cli/tests/{port-authoring,nested-signals}.test.ts` 4/4, CLI `tsc --noEmit` 통과. 변경 전 `B.Level.base`는 `port.address`. 변경 후 1초에 B의 base 0.5, current 0.8, ratio 0.8, locked 0.1. 쓰기 금지 두 건과 미선언 경로는 `compileSignalsResult`의 코드·경로와 같다. 셸 예제와 안내서 링크 147개 통과. 근거 `artifacts/cli/phase-e16-{port-before,endpoints}.log`.
- 코어 연동 요청은 구조체 내부 필드의 공개 계약이다. 예제의 `create port Meter.Level.current --direction output --cadence tick --frequency 2 -f meter.range.json --pass-through | everlight attach port -f meter.base.json --with - --json`은 `exposeResult`에서 `signal.reference`, `ports[0].ref`로 거절됐다(`phase-e16-publication.json`). 필드별 공개와 조회에는 경로를 포함하는 게시·요구 계약이 필요하다. 직접 연결과 구분하고 임의 등록하지 않았다.
- E11 설치본 전체 안내서 검증은 부하가 겹쳐 184개 중 152번째에서 전체 920초 제한에 걸렸다. 동일 세션 블록만 다시 실행하면 생성·내보내기·진행·복원·롤백 통과. 다음은 `override entity`에서 같은 이름의 선언에 공급한 값만 교체하고 충돌 두 위치를 확인한 뒤 최신 패키지로 설치 검사를 다시 한다.

## 2026-12-20 KST · E15 · 중첩 필드 실험과 Node 작업자 (EML-2·7·8·10, 사례 A·B)

- `src/{field-address,trials,local-replica,network,room-delivery,change-authoring}.ts`. `create trials`와 `compose trials`가 코어의 `signalKeySchema`로 각 주소를 검사한다. 복제·저장과 같은 함수로 공개 `ref`를 조립한다. `tests/{nested-trials.test.ts,schema-contracts.mjs,model-check.mjs,models.mjs}`, `package.json`, `guides/commands.ko.md`.
- `artifacts/cli/phase-e15-trials-before.log`의 하위 필드 거절을 수정했다. `phase-e15-scoped.log` 8개 동작은 통과했지만 성공 행을 좁히지 않은 테스트 타입 오류가 있었다. 수정 후 `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test --test-concurrency=2 packages/cli/tests/{nested-trials,trials}.test.ts` 7/7. `test:schemas`는 1,057개 컴파일, 1,691개 수락, 1,861개 거절.
- **코어 세션 재검사**. `node tests/models.mjs`로 만든 사본은 작업자가 `trials/index.js`를 찾지 못한다(`phase-e15-models.log`). 현재 `npm --prefix packages/cli run test:models`는 `node --import tsx tests/models.mjs`를 사용한다. `phase-e15-script.log` 6/6. 시드 7과 3에서 Rowan 현재값과 비율, Mira 현재값을 관측한 결과가 작업자 2개와 순차 실행에서 동일했다.
- E9 격리 사본 전체는 851/856이었다. 당시 CLI 전용 경로 변환에 의한 차이 4건과 병행 실행 중 예제 제한 시간 90초 초과 1건을 최신 계약으로 각각 재검사했다. `phase-e13-wire.log` 21/21, `phase-e14-host.log` 14/14, `phase-e14-schema-walk.log` 2/2(예제 12.55초). 다음은 중첩 신호를 연결하는 명령과 최신 소스 전체 회귀다.

## 2026-12-20 KST · E14 · 복제 필드별 관찰과 쓰기 권한 (EML-6·8·10, 사례 A·B)

- `src/local-replica.ts`에서 복제 키를 둘째 토큰에서 자르던 부분을 수정했다. `tests/{nested-replication.test.ts,model-check.mjs}`, `README.md`와 `guides/commands.ko.md`. `artifacts/cli/phase-e14-peer-before.log`에서 소유자 보고서의 `command.result`와 권한이 있는 쓰기 두 건의 `network.authority`를 먼저 확인했다.
- `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test packages/cli/tests/nested-replication.test.ts` 3/3. 서버가 피해를 처리한 뒤 클라이언트는 동기화 전 120, 이후 100을 읽었다. 관전자에게는 maximum 150만 보였다. 별도의 쓰기 가능한 재고 필드는 응답 유실 후 두 번 전달해도 9→8 한 번만 반영됐고 인접 필드는 4를 유지했다. 예측 7의 교정, 재접속, 파일 방의 권한과 리비전도 확인했다.
- `npm --prefix packages/cli run test:models` 6/6(`phase-e14-models.log`), A에 초기값·현재값과 출처, 소유자·관전자 복제 대조를 추가했다. E12와 동일한 검사 묶음은 변경 시점을 고정한 사본에서 30/30(`phase-e12-stable.log`). `phase-e14-host.log`로 기존 네트워크 회귀를 확인하고 반복 실험의 하위 필드 선택을 연결한다.

## 2026-12-20 KST · E13 · 엔진이 허용하는 전체 필드 경로 전달 (EML-2·7·8, 사례 A)

- `src/{protocol,command-schema,completion}.ts`, `tests/{long-fields.test.ts,schema-contracts.mjs}`와 `guides/commands.ko.md`. 엔진에서 42를 읽은 324자 필드를 요청 문서의 `resource.id`가 256자로 제한했다(`artifacts/cli/phase-e13-long-before.log`). 필드 주소에는 코어의 `signalKeySchema`를 허용하고 각 명령의 식별자 제약과 교차한다. 요청 ID와 예상 리비전의 길이 제한은 유지한다.
- `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`, `node --import tsx --test --test-concurrency=2 packages/cli/tests/{long-fields,command-schema,requests,completion,adapter}.test.ts` 21/21, `npm --prefix packages/cli run test:schemas` 1,057개 컴파일, 1,689개 수락, 1,858개 거절(`phase-e13-{wire,schemas}.log`). argv·SDK·자동완성과 Go 검증기로 최대 34토큰, 초과 길이, 잘못된 토큰을 구분했다. E12의 이전 실패도 격리 사본에서 통과했다. 다음 검사는 네트워크의 하위 필드 권한 분리다.

## 2026-12-20 KST · E12 · 필드 정의와 현재값 함께 읽기 (EML-2·3·7·8·10, 사례 A·B)

- `src/{component-inspection,members,entities,checkpoints,outputs,observation-source}.ts`의 `inspect component`가 게임, 스냅샷, 세션에서 `fields`로 주소를 확인한 뒤 `value`로 읽는다. 엔진이 준 초기값, 타입, 정의, 배치, 기반, 입력 경로를 보존한다. `inspect entity`와 시간 진행 및 세션 조회를 공유한다. `inspect`와 `explain`에서만 하위 필드 이름을 자동 완성한다.
- `tests/{model-session,model-restart.test,component-inspection.test}.ts`, `tests/schema-contracts.mjs`, `guides/commands.ko.md`. `phase-e12-{component,bound}-before.log`의 미지원 오류를 확인하고 `node --import tsx --test packages/cli/tests/component-inspection.test.ts` 3/3과 타입 검사를 통과했다. 1초의 Rowan 현재값 100과 초기값 120, 값 없는 태그, 미입력과 null, 불리언과 저장본, 소진 오류보다 먼저 잘못된 경로를 보고하는 동작을 대조했다. `npm --prefix packages/cli run test:schemas` 1,057개 컴파일, 1,685개 수락, 1,854개 거절, 문서 예제와 링크 147개 통과.
- `artifacts/cli/phase-e12-selection.log` 29/30. 선택 검사 도중 별도 작업에서 `command-schema.ts`와 `protocol.ts`가 순차 교체되어 하위 프로세스 하나가 `resourceId`를 로드하지 못했다. 해당 `outputs.test.ts`의 `aborted atomic` 단독 재검사는 통과했다(`phase-e12-abort.log`). 다음은 변경 시점을 고정한 동일 묶음 재검사와 긴 필드 경로다.

## 2026-12-20 KST · E11 · 저장 필드와 소유권 변경을 하나의 트랜잭션으로 합성 (EML-2·4·6·8, 사례 B·C)

- `src/{core-changes,change-authoring,sessions}.ts`, `tests/{change-authoring.test.ts,schema-contracts.mjs}`, `guides/commands.ko.md`. `create change --store Sword.Stock.labels --value '[]'`는 공개 `store`를 사용한다. `--at-revision`으로 구조 버전 조건을 앞에 붙인다. `compose changes`는 이벤트 묶음과 구조 변경을 순서대로 평탄화한다. 두 명령의 결과는 다시 합성하거나 `plan changes`와 `apply changes`에 보낼 수 있다. 저장 가능 여부, 맵 순서와 원자성은 기존 엔진에서 판정한다.
- `artifacts/cli/phase-e11-store-before.log`는 미지원 3건. `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json` 및 `node --import tsx --test --test-concurrency=2 packages/cli/tests/{change-authoring,completion-conditions,structural-transaction}.test.ts` 통과 9/9. 검 소유권 Ana→Bea, 맵 정렬과 null 보존, 이력에 값 없이 필드 경로만 기록, 잘못된 마지막 저장 3건은 파일 전체 불변. 두 번째 입력의 없는 키는 `path`에 누락 키까지, `source`에 실제 부모 위치를 보고한다.
- `npm --prefix packages/cli run test:schemas` 1,055개 컴파일, 1,682개 수락, 1,848개 거절. `phase-e11-{guards,schemas}.log`와 `phase-e11-sample.path`의 문서 예제 및 링크 147개 통과. 새 엔진 패키지로 독립 소비자 검사 중이다. 다음은 같은 실행에서 원본 위치, 생성 초기값과 현재 필드 값을 나란히 확인하는 작업이다.

## 2026-12-20 KST · E10 · 실행 시작점과 저장 상태 분리 (EML-10, 사례 A)

- `src/{sessions,checkpoints,journal}.ts`, `tests/model-restart.test.ts`, `guides/commands.ko.md`. `restart session <id>`는 원본 파일을 읽지 않고 처음 연결한 게임과 시드, 예약 입력으로 0틱까지 실행한다. 편집·롤백으로 이 세 값이 달라진 동안에만 시작 입력을 체크포인트와 따로 보관한다. 미리보기와 실제 적용은 같은 복원 검사를 거치며 게시할 때 파일 리비전을 요구한다. 기존 이벤트 순번은 유지한다.
- `artifacts/cli/phase-e10-restart-before.log`에서 지원하지 않던 세 경우를 확인했다. `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`, `node --import tsx --test --test-concurrency=2 packages/cli/tests/model-restart.test.ts` 통과 5/5(`phase-e10-restart-all.log`). Rowan의 시작, 명중, 문서 편집 직후, 재시작, 새 세션, 저장본 복원이 차례로 120/100/100/120/110/100이었다. 추가·삭제, 다른 시드 롤백, 도메인 행동과 표시 효과, 달력과 예약 입력도 확인했다. 예제 3개 명령 실행과 링크 147개 통과.
- E9 격리 회귀에서 발견한 레지스트리와 JSON Schema 차이는 코어 세션이 경로 반복식을 엔진에서 분할하고 CLI 변환을 제거한 작업본으로 재검사했다. `adapter.test.ts`의 `registry help, input` 통과, `npm --prefix packages/cli run test:schemas` 1,051개 컴파일, 1,676개 수락, 1,838개 거절(`phase-e10-{adapter,schemas}.log`). 다음은 저장 필드 변경과 관찰을 실제 시뮬레이션에 연결하는 작업이다.

## 2026-12-20 KST · E7c · 설치한 소비자의 렌더러 타입과 브라우저 회귀 (EML-9·10)

- `build.mjs`의 공개 타입 연결에 `everlight-engine/core`의 `World`를 포함했다. 설치된 `viewport-output.d.ts`의 TS2724를 재현한 뒤 같은 엔진 tar로 다시 실행했다. CLI가 소비하는 공개 타입만 바꿨다.
- `artifacts/cli/phase-e7-public{,2}-browser.log`. E7의 `fde741c`에 이 수정과 당시의 코어 세션 저널 변경이 들어간 격리 사본에서 `EVERLIGHT_ENGINE_TARBALL=artifacts/cli/phase-e7-0.2.0.tgz npm --offline --prefix packages/cli run test:browser` 통과. 엔진 SHA-256 `233708ec8ecc15d21a94866add5941d8ae05684fce800173647f78bc30511365`. 문서 182개 명령 블록과 SDK 3개, 링크 147개, 검증 프레임 9개, Scout 5.5초 40/0/40/3.2를 확인했다. 이 엔진은 `Simulation.fields`와 `withInitial`이 추가되기 전이다. 다음 배포본으로 A~F를 다시 검사한다.

## 2026-12-20 KST · E9 · 여섯 사례의 CLI 실행 검증 (EML-1~8·10, 사례 A~F)

- `package.json`, `README.md`와 `tests/{models,model-inputs,model-check,consumer,encounter-check}.mjs` 및 `tests/tsconfig.models.json`. Node 24의 `npm --prefix packages/cli run test:models` 한 번으로 현재 소스의 공개 진입점과 CLI를 사용한다. 설치 검사에서는 고정한 여섯 예제만 임시 소비자에 복사한다. 사용자 입력은 실행하지 않는다.
- `phase-e9-formatted.log`는 6/6. A의 세 형식과 Sol의 83→65, B 소유자 B와 5/10, C mainHand의 S, D 해산 뒤 0.7/2와 0/0, E 피해 0과 승무원 Ana·Bea, F의 A·B·C→A와 산술 순환 거절을 확인했다. 거절마다 파일 전체를 대조했다. 검증기 음성 대조에서 D 시작만 강제로 실패시키자 E·F까지 실행하고 종료 코드 1을 반환했다(`phase-e9-negative.log`).
- 코어 세션의 `dist/core`와 패키지 선언을 격리 복사해 원본과 대조하고 CLI만 `npm --prefix packages/cli run build`했다. `phase-e9-linked.log`는 CLI tar 실행 파일로 매번 새 프로세스를 띄웠으며 `tail -1 artifacts/cli/phase-e9-formatted.log | cmp - artifacts/cli/phase-e9-linked.log` 통과. 공개 패키지를 직접 설치하는 검사와 구별한다. 새 엔진 패키지 발행 시 `test:browser`에서 재확인한다. 문서 링크 147개 통과. 다음은 EML-10의 원래 실행 사본 재시작과 최신 선언·저장본의 독립성이다.

## 2026-12-20 KST · E8 · 다중 관계와 이름 질의의 연결 정보 (EML-4·5·8, 사례 B~F)

- `src/{entities,query,related}.ts`에서 `get entities --related-to Sun --relation members`, `--reverse`, `--include Learned,Progress`를 연결했다. 공개 `Simulation.relations`에서 방향과 순서를, `rows`에서 이름 질의의 정렬·제한·부가 연결을 받는다. 선언된 빈 관계, 알 수 없는 역할, 연결 속성과 원본 방향을 구별한다. `guides/commands.ko.md`에 질의 파일 예를 추가했다.
- `tests/entity-relations.test.ts`. 최초에는 다중 관계 거절, 포함 관계 누락과 잘못된 역할의 위치 누락으로 3건 실패(`artifacts/cli/phase-e8-roles-before.log`). `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test --test-concurrency=2 packages/cli/tests/{entity-relations,query,field-query,observation-locations,stored-fields}.test.ts`는 격리 사본과 작업본 모두 19/19 통과(`phase-e8-{tests,live}*.log`). 숙련도 0.7은 Rowan의 Archery 연결에만 반영됐고 다시 연 세션에서 변경 이벤트도 한 건이었다.
- `query.ts`에서 코어 세션이 별도로 바꾼 `graph.stored` 사용과 관련 import 두 부분은 이 커밋에서 제외한다. 다음은 실행 가능한 공식 B~F 예제와 동일한 선언·거절·확정 결과를 검증한다.

## 2026-12-20 KST · E7c · 보정과 마감 시각의 중첩 필드 경로 (EML-5·7·8)

- `src/{boosts,contracts}.ts`에서 보정의 생성 대상·조회 필터·활성 결과에 엔진 `signalKeySchema`를 연결했다. `tests/field-timers.test.ts`의 `Bell.Sound.radius`가 생성에서 `schema.invalid`, 엔티티 조회에서 `command.result`를 냈던 것을 고쳤다(`phase-e7c-field-before.log`). `guides/commands.ko.md`에 경로 사용법을 추가했다.
- `node --import tsx --test --test-concurrency=2 packages/cli/tests/{field-timers,deadlines,boost-authoring,effect-authoring}.test.ts` 12/12. 0.5초부터 반경 3→5, 1초 알람 1회, 스냅샷으로 1.5초에 3 복원, 알람 추가 0회. 코어 세션에서 갱신한 마감·효과의 기존 경로 검사와 통합했다. `{field-timers,command-schema,reference-report,entity-fields}`도 14/14, `tsc --noEmit -p packages/cli/tsconfig.json` 통과.
- `npm --prefix packages/cli run test:schemas`에서 외부 Go 검사기가 `reference.examples[].subject`의 63×33 중첩 반복을 거절했다(`phase-e7c-schema.log`). `src/{command-schema,registry}.ts`의 JSON Schema 출력에서만 33개 경로 구간을 최대 11개씩 세 묶음으로 표현했다. `tests/schema-contracts.mjs`로 부모와 필드를 합쳐 64자씩 34구간, 35구간, 65자 및 빈 토큰을 실행 스키마와 대조했다. 1,049개 컴파일, 허용 1,675건, 거절 1,836건(`phase-e7c-schema2.log`). 코어가 직접 발행하는 스키마도 같은 제한을 고려해야 한다. 다음은 다중 연결과 원본 A~F 검증이다.

## 2026-12-20 KST · E7b · 새 필드 인덱스를 그래프 응답에 보존 (EML-7·8)

- 코어가 `Simulation.fields`와 `graph.stored`를 추가했다. 코어 세션에서 `linked-entity.ts`와 `query.ts`도 그 계약에 맞게 갱신 중이다. 해당 작업은 포함하지 않고 `src/contracts.ts`의 게임 그래프 결과 계약을 맞췄다. `tests/stored-fields.test.ts`에서 먼저 `explain game`이 `stored`를 알 수 없는 키로 거부한 것을 확인했다(`artifacts/cli/phase-e7b-graph-before.log`).
- `node --import tsx --test --test-concurrency=2 packages/cli/tests/{entity-fields,stored-fields,declarations,field-query,field-inspection}.test.ts` 18/18 통과. 선택적인 색인 단언 두 곳의 타입 오류를 수정하고 `npm --prefix packages/cli run check` 및 `{stored-fields,entity-fields,field-query}` 9/9 통과(`phase-e7b-updated*.log`). 실제 `explain game`·`simulate game`의 그래프가 컴파일 결과와 같고 맵과 수량이 서로 다른 색인에 들어갔다.
- 별도 설치의 첫 EML tar는 `fields`와 `withInitial` 도입 전 패키지다. 같은 시점의 CLI로 확인한 배포용 선언 오류를 다음에 검증한다.

## 2026-12-20 KST · E7 · 저장 필드와 복합 값 조회 (EML-2·4·5·8, 사례 B·D)

- `src/{linked-entity,program,query}.ts`에서 구성의 공개 타입으로 필드 주소를 구하고 `Simulation.value`로 현재 값을 읽는다. `inspect entity`와 `get entities`가 자산·개체 키, 문자열, 불리언, 열거형, 배열, 맵을 보존한다. `guides/commands.ko.md`에 누락과 빈 값, 태그 및 정렬 범위를 명시했다. 게임 전체 `state`는 엔진 `inspect()`가 반환하는 수치 관측 범위를 유지한다.
- `tests/stored-fields.test.ts`에서 처음에는 수량만 보였고 저장 필드 선택은 거부됐다(`artifacts/cli/phase-e7-stored-before.log`). 같은 이름의 단일 숫자와 구조체를 다른 개체에 배치했을 때 잘못된 빈 행도 재현했다(`phase-e7-mixed-before.log`). 구성의 존재와 개별 필드를 가진 대상을 별도로 검사한다.
- `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json` 및 `node --import tsx --test --test-concurrency=2 packages/cli/tests/{stored-fields,field-inspection,field-query,query}.test.ts` 13/13 통과(`phase-e7-matrix*.log`). 다음은 이름 질의의 관계 포함, 다중 대상과 역방향 조회다.

## 2026-12-20 KST · E6 · 구조 변경의 기준 버전과 원자적 재고 이동 (EML-4·6·8, 사례 B)

- `src/sessions.ts`의 생성·조회·게시 결과에 `Simulation.generation`인 `structureRevision`을 공개했다. `guides/commands.ko.md`에 파일 버전과 이력 세대의 차이를 기록했다. `artifacts/cli/phase-e6-batch-before.log`에서 시간 진행 뒤 구조 버전이 비어 있던 실패를 재현했다. 코어 세션이 수정 중인 `src/journal.ts`의 조건과 묶음 분기는 유지하고 이 커밋에서 제외했다.
- `tests/structural-transaction.test.ts`에서 6/9 재고에 4를 옮기면 `field.range`와 파일 불변, 1을 옮기면 계획과 적용이 동일한 5/10, 이전 구조 버전의 재사용은 `ecs.staleRevision`과 원문 위치를 확인했다. 다시 열고 1초 진행했을 때 확정된 발송과 도착만 한 번씩 보였다.
- `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test --test-concurrency=2 packages/cli/tests/{structural-transaction,entity-watch,session,batch-session}.test.ts` 12/12 통과(`phase-e6-edits*.log`). E3 시점의 A 코어 사본에서 `npm --prefix packages/cli run check`와 `npm --prefix packages/cli test` 841/841 통과(`phase-e3-a.log`). 다음은 자산 키·컬렉션과 양방향 관계를 CLI로 관찰하고 B~F를 검증한다.

## 2026-12-20 KST · E5 · 공개 예제 세 가지로 Encounter 세션 검증 (EML-3·5·6·8, 사례 A)

- `package.json`과 `tests/{encounter,encounter-check,consumer}.mjs`. `npm --prefix packages/cli run test:encounter`는 사례 A의 원본 JSON과 YAML을 격리해서 검증·컴파일하고 각 파일에 새 세션을 연다. 설치 시험에서는 제작자가 작성한 `encounter.ts`도 공개 패키지로 실행해 세 IR과 같은 고정 기대값을 대조한다. CLI 입력은 데이터로만 읽는다.
- `artifacts/cli/phase-e5-direct.log`에서 두 파일 통과. `phase-e5-stage.Jg5MKXt7`에서는 사례 A를 통과했던 코어의 기존 `dist/core`와 package.json을 복사해 원본과 대조하고, `npm --prefix packages/cli run build`로 만든 CLI tar를 풀어 독립 경로에서 매 명령을 새 Node 프로세스로 실행했다. `phase-e5-linked.log`에서 TypeScript·JSON·YAML 모두 8개 선언 중 4개 배치, Rowan 120→100과 Gate 100→0, `target.depleted`·`input.component`·`input.field`, 확정 이벤트 두 개, Living Mira·Rowan이 일치했다. 매 단계 모든 값과 입력 파일을 검사하고 거절 시 세션 파일의 동일성도 확인했다.
- 이 비교는 새 코어 tar를 설치한 `test:consumer`와 구분한다. 해당 tar는 아직 없다. 새 관계 작업본을 확인한 `phase-e5-live-types.log`에서 `journal.ts`가 `batch`·`atRevision`에 개체 ID를 가정해 실패했다. 다음은 EML-4·6에서 원자적 구조 변경을 기록하고 거절 시 이전 이력과 예약을 보존하는 일이다.

## 2026-12-20 KST · E4 · 선언 질의와 중첩 필드 조건 (EML-3·5·8, 사례 A)

- `src/{entities,query}.ts`에서 `get entities --named Living`을 코어의 `Simulation.select`에 연결했다. 등록한 순서와 제한을 보존하고 추가 조건은 결과에 적용한다. 구성 보유 여부는 아키타입과 `query()`에서, 수치 조건·정렬은 해당 필드에서 읽는다. `--where 'Health.current > 0' --select Health.current --sort Health.current:desc`의 표시용 경로는 질의 선언에서 컴포넌트와 토큰 배열로 분리한다. 잘못된 경로와 빈 결과를 구별한다.
- `tests/{field-query.test.ts,schema-contracts.mjs}`. 변경 전 새로운 세 시험이 모두 실패했다. `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`, `node --import tsx --test packages/cli/tests/{field-query,query,query-ticks}.test.ts` 11/11 및 `npm --prefix packages/cli run test:schemas` 1,047개 컴파일·1,668개 수락·1,830개 거절 통과. `artifacts/cli/phase-e4-{raw,project,steps}.log`에 두 선언의 전후와 실제 세션 실행을 남겼다. 입력 다섯 건에서 확정 2건·거절 3건, 최종 Living은 Mira와 Rowan이다.
- E3 전체 검사 사본은 당시 확장 중인 코어 `schema.ts` 등에서 타입 검사만 실패했다. 다음은 공개 TypeScript와 JSON·YAML의 사례 A를 같은 CLI 검증기로 확인하고 세 거절 전후의 파일·이벤트 불변식을 자동 검사하는 일이다.

## 2026-12-20 KST · E3 · 상속한 구성, 수치 필드와 생성 출처를 다시 꺼내기 (EML-2·3·7·8)

- `src/{core,linked-entity,members,program}.ts`. `inspect entity`가 빈 객체를, `get components`가 0행을 반환한 사례를 `artifacts/cli/phase-e3-inspect-before.log`에 남겼다. 최신 게임 IR에서 상속 구성은 배치 배열에 반복하지 않는다. 공개 `componentsOf()`로 조회하고, `export entity`와 `inspect entity`의 spec에는 해당 개체의 기반 선언과 타입 정의만 다시 붙인다. `export component`도 독립적인 선언을 돌려준다. 타입 항목의 경로는 실제 `types` 정의를 가리킨다. 필드값·원인은 `Simulation.inspect()`의 정규 키에서 개체 접두사만 제거한다.
- `tests/{entity-authoring,field-inspection}.test.ts`. 새 타입만 템플릿에 모으므로 직접 펼쳐진 숫자 sold는 Display의 타입 목록이 아니라 Cart의 열에 남는다. `node --import tsx --test packages/cli/tests/{field-inspection,typed-components,entity-authoring,inspect,members}.test.ts` 18/18, 내보내기 검증 추가 후 `{field-inspection,ports,port-authoring,completion-conditions}` 17/17과 전용 tsc 통과. 내보낸 Rowan으로 새 게임을 구성하면 피격 후 100/150과 생성 시 120을 확인했다. 같은 접두사의 Rowanalt와 다른 기반은 섞이지 않았다.
- 병행한 `8a41e20` 사본의 `npm --prefix packages/cli run check`와 `npm --prefix packages/cli test`는 829/829 통과(`artifacts/cli/phase-h135c-archive.log`). 리팩토링 전 결과다. 현재 사본의 전체 검사와 공개 패키지 검증은 별도다. 다음은 새 사례 A의 JSON·YAML을 그대로 읽고, 명명된 질의와 구조화 필드를 실제 세션에서 조회해 피해·거부·이벤트·Living 순서를 검증하는 일이다.

## 2026-12-20 KST · E2 · 타입과 개별 생성값의 선언 및 배치 (EML-2·3·8)

- `src/{core,component-authoring,entity-authoring,members}.ts`에서 `create component Health --type health.yaml`, `create values Health --stdin`, `compose entity Rowan -f elite.json --with -`를 같은 선언 경로에 연결했다. 공개 `valueTypeSchema`·`valuesSchema`로 검사하고 `component()`·`values()`·`entityResult()`·`gameResult()`에 전달한다. `--initial`·`--expression`·`--type`은 상호 배타적이며 타입 파일을 열기 전에 권한을 확인한다. `values`는 합성 조각이며 이름 있는 멤버의 교체 대상으로 처리하지 않는다.
- `tests/{typed-components.test.ts,component-authoring.test.ts,schema-contracts.mjs}`. 구현 전 `option.unknown` 2건을 확인했다. 권한이 없는 테스트에서 빈 Character는 공개 함수로 만들고, 파일을 소비하는 각 단계는 읽기 권한으로 실행했다. CLI와 직접 작성한 IR이 같고 실행값은 Rowan 120/150·0.8, Mira 150/150·1이다. 필수 Mass 누락은 조각 단계에서 통과하고 배치 시 `component.input`이며 Stone은 10이다.
- `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test packages/cli/tests/{typed-components,entity-authoring,component-authoring,completion-conditions}.test.ts` 14/14(116개 명령, 부분 입력 11,266개), `npm --prefix packages/cli run test:schemas` 1,047개 컴파일·1,666개 수락·1,829개 거절 통과. 신규 API는 아직 미커밋 코어에 있어 공개 tar 설치 검증은 대기다. 다음은 `inspect entity`와 `get components`에서 누락되는 수치 필드·태그를 복구하는 일이다.

## 2026-12-20 KST · E1 · 엔티티 합성 출처와 선택적 포트 소비자 정리 (EML-2·3·8)

- `docs/features/entity-modeling-language/prompt.ko.md` 전문과 연계 설계·판정표·사례 A를 읽고 CLI에 한정해 반영한다. 새 명령군이나 이전 형식 변환기를 두지 않는다. 코어 진행 기록·판정표는 해당 세션이 관리한다. `artifacts/cli/entity-baseline-{status,stat}`에 `c11d49c` 기준 공유 상태를 분리했다. Node 24.18.0과 npm 11.16.0이다.
- 초기 `node --import tsx --test tests/composition-entity-fields.test.ts packages/cli/tests/{entity-authoring,component-authoring}.test.ts`는 6/8이었다. Cart의 Display 출처를 빠뜨린 CLI 기대값과 코어 링커의 미구현 필드 때문이었다. `tests/entity-authoring.test.ts`는 공개 `entity()`의 결과와 수동 지정한 출처 양쪽을 검증하고 게임까지 같은 결과물을 넘긴다. 코어의 `data`도 숫자형에 포트를 제공하게 되어 별도 분기 없이 `tests/ports.test.ts`에서 구조체·태그 거부 위치와 숫자형 포트의 인덱스·계약을 확인한다.
- `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test packages/cli/tests/{entity-authoring,component-authoring,ports,port-authoring,wiring}.test.ts` 21/21 통과. `tests/composition-entity-fields.test.ts`의 공유 체력은 최신 작업본에서 통과했고 당시 초기화·제약 사례 두 건은 코어에서 진행 중이었다. 다음은 EML-2·3·8의 Health 조각·생성값을 CLI에서 만들고 Rowan 120, Mira 150을 실행해 확인하는 일이다.

## 2026-12-20 KST · H136b · 선택형 녹화 요청과 프레임 순서

- `src/{capture,recording}.ts`는 `withCapture(registry, openRenderer, openEncoder)`일 때만 `record viewport main --duration 10s --output preview.mp4`를 추가한다. `--frames`와 `--duration` 중 하나를 지정한다. 길이는 24fps에서 올림하고 `--frame`부터 마지막 카메라 프레임까지 검사한다. 첫 PNG 크기로 인코더를 열고 각 쓰기 완료 후 다음 프레임을 읽는다. 결과는 MP4 최상위 상자·길이·크기를 검사하고, 정리와 버전 확인 후 확정한다. `build.mjs`에서 기본 경로의 의존성도 검사한다.
- `tests/{recording.test.ts,schema-contracts.mjs}`. 등록 전 두 시험의 실패를 확인했다. 인코더 대역으로 오류를 주입할 때는 각 사례의 프레임 수를 초기화하도록 시험을 바로잡았다. `c11d49c`와 이 변경을 합친 격리 사본에서 `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test packages/cli/tests/{capture,recording,camera-playback}.test.ts` 15/15 통과. 리팩토링 전 `npm --prefix packages/cli run build`와 `test:schemas`도 통과했다(1,045개 컴파일, 1,659개 수락, 1,823개 거절).
- 같은 15개는 현재 트리에서도 통과했지만 코어의 `kind: data` 추가 도중 포트와 모델 관련 타입 검사에 실패했다(`artifacts/cli/phase-h136b-final-types.log`). 실제 코덱·MP4 디코딩 검증은 미완료다. 사용자 지시에 따라 엔티티 리팩토링을 우선한다. 다음은 EML-2·8에서 구조화 컴포넌트에 포트를 가정하지 않고 다른 포트의 주소와 계약을 보존하는 일이다.

## 2026-12-20 KST · H136a · 화면 출력의 수명과 파일 버전 검사 공유

- `src/capture.ts`의 렌더러 획득·월드 준비·PNG 읽기·해제 후 버전 검사를 `src/viewport-output.ts`로 분리했다. 한 Runtime에서 순서대로 프레임을 읽고, 추가 장치의 정리도 코어의 `defer`를 통해 파일 확정 전 완료할 수 있다. `build.mjs`는 새 모듈이 기본 엔트리에 들어가지 않도록 검사한다.
- `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`, `node --import tsx --test packages/cli/tests/capture.test.ts` 6/6, `npm --prefix packages/cli run build`, `npm --prefix packages/cli run test:capture-live` 통과. Chrome 159 WebGL 2의 Boreal 216프레임과 ridge 시점 차이는 129,581픽셀, 직접 캡처 대비 차이는 0이다. 만료된 버전은 `revision.conflict`다. `artifacts/cli/capture-J0eR1g`에 PNG를 보관했다.
- 공개 렌더러 팩터리 인계는 유지한다. 아직 녹화 명령은 없다. 다음은 인코더가 있는 호스트에서만 `record viewport main`을 제공하고 프레임 범위·순차 입력·취소·경합 시 파일 보존을 검증하는 일이다.

## 2026-12-20 KST · H135d · 설치본의 활성 효과와 Scout 원본 대조

- `8a41e20` 사본에서 `EVERLIGHT_ENGINE_TARBALL=artifacts/cli/phase-h135-zero.0.2.0.tgz npm --offline --no-update-notifier --prefix packages/cli run test:browser`를 실행했다. `abe76ef`와 대조했던 같은 패키지로 설치·타입·CLI·브라우저 검증이 통과했다. Chrome 159 Worker 290응답에 정수 판정·조건부 효과·감속 조회를 포함한다. 설치된 가이드의 링크 147개와 실행 블록 185개(명령 182, SDK 3)를 확인했다. 로그는 `artifacts/cli/phase-h135c-install-browser.log`에 있다.
- 같은 체크아웃에서 `npm run -s game:inspect -- works/expedition.compose.yaml --replay=works/expedition.replay.json --at=5.5s --trace`를 직접 선언·합성 선언, 5초·5.5초로 각각 실행해 CLI trace와 대조했다. 현재 코어의 상태와 그래프가 네 경우 모두 일치했다. 초기 기준 대비 `graph.rules.1.watches`와 `graph.folded`만 바뀌었다. 열·단열·온기·속도는 5초에 40·20·60·4(출력 없음), 5.5초에 40·0·40·3.2(`output.cold` 1회)다. argv와 원본 요청 JSON, `--schema=unknown`의 종료 1·`schemas.unknown`, stderr 0바이트도 확인했다. `artifacts/cli/phase-h135c-baseline/comparison.json` 참조.
- 변경은 이 기록뿐이다. 새 연동 요청은 없다. 다음은 녹화와 공유할 출력 처리 분리 후 `test:capture-live`에서 실제 PNG·자원 해제가 유지되는지 검증하는 일이다.

## 2026-12-20 KST · H135c · 활성 효과의 만료 시각·출처·소유자 조회

- `src/{boosts,checkpoints,contracts,program,timers}.ts`에 `get boosts`와 `active-boost` 스키마를 추가했다. 상태·엔티티·목록은 같은 레이어 형식을 쓴다. 시간은 초, `tick`은 정수 마이크로초다. 필터는 실제 코어 순서를 유지하며 적용되고 그 뒤에 페이징한다. `tests/{boost-query.test.ts,schema-contracts.mjs,browser-sdk.mjs}`, 명령 가이드와 README를 갱신했다.
- 등록 전 3건 실패. 첫 구현의 테스트가 잘못된 주소 예제와 실패 시 `observed.timers`가 사라지는 회귀를 잡았다. `Cart.speed` 예제와 각 리소스의 관측 키를 명시했다. `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test --test-concurrency=2 packages/cli/tests/{boost-query,boost-authoring,inspect,timers,deadlines,completion-conditions}.test.ts` 26/26 통과. 명령 116개·부분 할당 11,250개 일치. `npm --prefix packages/cli run test:schemas` 1,043개 컴파일, 1,656개 수락, 1,814개 거부. 링크 147개와 새 셸 예제 통과.
- `get boosts --target Scout.insulation`은 5,499,999틱의 보온 +20, 5,500,000틱의 만료를 구별했다. 출처 제거 후 대상 소유 레이어, 중단된 100ms의 `observed.boosts` 한 페이지, 세션 파일 불변과 스냅샷 일치를 확인했다. 설치본의 정수·확률·감속 조회 비교는 추가했으나 실행 전이다. 다음은 이 커밋의 설치본과 Worker를 검증하고 원래 Scout 비교를 최신 코어로 갱신하는 일이다.

## 2026-12-20 KST · H134b 후속 · 독립 설치 가이드와 Worker가 같은 산출물 사용

- `9d3c281`의 `test:browser`에서 셸 가이드를 다 실행한 후 `verifyWorker`가 설치 디렉터리에서 `bow.game.json`을 찾아 `ENOENT`로 실패했다. 셸은 자체 작업 폴더를 만들어 실행한다. `tests/consumer.mjs`가 그 경로를 기록하고 `tests/browser-sdk.mjs`가 필요한 파일만 읽어 설치 CLI와 Worker에 같은 바이트를 준다.
- `abe76ef` 사본에 이 두 테스트 파일만 적용했다. `artifacts/engine/zero-iso.path`가 가리킨 코어 사본의 관련 소스 14개가 커밋과 일치했고 기존 패키지를 변경 없이 사용했다. `EVERLIGHT_ENGINE_TARBALL=artifacts/cli/phase-h135-zero.0.2.0.tgz npm --offline --no-update-notifier --prefix packages/cli run test:browser` 통과. 패키지 SHA-256은 `466fe2cfaf0dc1c5a57fc5838982c1702db06be51fb42decd70bc2cdfb7c589a`다.
- Chrome 159.0.8154.108에서 응답 285건이 설치된 CLI와 일치했다. 발사 기한 직전·정각, 수량의 두 사용 위치에서 같은 선언으로 이동, 재개 후 발송량 50과 25를 확인했다. 셸 180개·SDK 3개·링크 145개 통과. 로그는 `artifacts/cli/phase-h135a-install-browser.log`다. 이 사본에는 기간 효과 명령이 없다. 다음은 이를 포함한 CLI에서 활성 효과의 조회와 중단 시점 출력을 확정하는 일이다.

## 2026-12-20 KST · H135b · 기간 효과의 중첩·소유권·취소와 해제

- `src/{core-rules,boosts,effect-authoring,index}.ts`에 `create boost`, `compose boost`, `create effect cancel|dispel`을 등록했다. 기존 코어 효과 스키마를 `boost`에 한정하며, 이름과 소유권을 붙인 결과도 다시 합성할 수 있다. `tests/{boost-authoring.test.ts,schema-contracts.mjs}`, 명령 가이드와 README를 갱신했다.
- 등록 전 3건 실패. 첫 검사에서는 테스트의 암시적 타입 오류와 필수 그룹이 빠진 경우의 기대 코드 오기를 고쳤다. 1ms 미만 기간의 중복 경로도 바로잡았다. `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test --test-concurrency=2 packages/cli/tests/{boost-authoring,ability-authoring,conditional-effects,completion-conditions,effect-authoring}.test.ts` 18/18 통과. 주소 스키마 추가 후 `boost-authoring,completion-conditions,effect-authoring` 11/11 재통과. 명령 115개·부분 할당 11,234개 일치. `npm --prefix packages/cli run test:schemas` 1,041개 컴파일, 1,653개 수락, 1,803개 거부. 링크 146개와 셸 예제 통과.
- 200ms에 저장하고 두 시점으로 복원해 속도 5→7→10과 `evict`·`cancel`·`dispel` 기록을 직접 실행 및 재생 결과와 대조했다. `refresh`·`replace`·`pulse`와 충돌 오류도 검사했다. 별도 설치 검사에서 가이드와 Worker의 프로젝트 경로가 다른 문제를 확인했고 수정 검증 중이다. 다음은 저장 세션과 스냅샷에서 활성 감속을 이름·소유자·출처별로 조회하고 정확한 만료 틱을 검사하는 일이다.

## 2026-12-20 KST · H135a · 실행 생략과 면역 거부, 확률 분기 복원

- `src/{core-rules,effect-authoring}.ts`에 `guard`, `immune-when`, `chance`를 추가했다. 조건은 `--with`의 선언이고 확률은 `--probability`로 전달하는 0~1의 수다. 판단과 난수 생성은 코어가 담당한다. `tests/{conditional-effects.test.ts,schema-contracts.mjs}`, 명령 가이드와 README를 갱신했다.
- 등록 전 3건 실패. `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json` 및 `node --import tsx --test --test-concurrency=2 packages/cli/tests/{conditional-effects,completion-conditions,effect-authoring,local-authoring,reason-authoring}.test.ts` 17/17 통과. 자동완성 113개 명령·11,030개 부분 할당 일치. `npm --prefix packages/cli run test:schemas` 1,037개 컴파일, 1,631개 수락, 1,619개 거부. 링크 145개와 불꽃 셸 예제 통과.
- 조건이 거짓이면 0으로 나누는 초기식을 평가하지 않았다. 면역이 참이면 `effect.immune`으로 거부하고 이전 상태가 유지됐다. 10ms 주기·시드 42의 테스트에서 판정 75개와 125ms 저장 후의 출력·상태가 직접 실행한 코어와 일치했다. 가이드에서는 예열 120ms를 지나 63회 추첨하고 24회 출력했다. 325ms 이후의 판정 86건과 출력 14건도 재개 결과와 같았다. 설치본은 이전 커밋을 검사 중이다. 다음은 기간 효과를 이름과 소유자로 조합하고 취소·해제·만료를 구별하는 일이다.

## 2026-12-20 KST · H134c · 안전한 정수 범위로 분할 수량 판단

- `src/{core-rules,expression-authoring}.ts`가 코어 `cf455c0`의 `isSafeInteger`를 감지해 `create predicate safe-integer`를 등록한다. 수식·조건에 필요한 피연산자 수에서 명령 스키마와 자동완성 조건을 함께 만든다. `tests/{integer-predicate.test.ts,schema-contracts.mjs}`, 명령 가이드와 README를 갱신했다.
- 등록 전 3건 실패. `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test --test-concurrency=2 packages/cli/tests/{integer-predicate,ability-query,expression-authoring,completion-conditions}.test.ts` 17/17 통과. 명령 113개·부분 할당 10,774개 일치. `npm --prefix packages/cli run test:schemas` 1,037개 컴파일, 1,621개 수락, 1,612개 거부. 문서 링크 144개와 두 개씩 묶는 셸 예제가 통과했다.
- 직접 평가와 SDK에서 양쪽 경계 ±(2⁵³−1), 초과값, 음수·0·소수·최소 양수와 최대 수가 일치했다. `above`와 합성해 양의 정수 묶음만 허용했다. 재고 100과 대기 중인 25를 각각 조회하면 참과 거짓이다.
- 앞서 `c1a1ce4`에서 `npm --offline --prefix packages/cli run check` 및 `npm --offline --prefix packages/cli test`를 실행한 사본은 807/807 통과(월드 9개·경로 27프레임·북마크 37개). `9d3c281`의 설치·Worker 검사는 진행 중이다. 새 정수 연산이 든 설치본은 다음 코어 패키지를 기다린다. 다음은 같은 조건에서 실행 생략과 면역 거부를 구별하고 확률 분기의 저장·재생을 대조하는 일이다.

## 2026-12-20 KST · H134b · 주문마다 한 번 계산하고 대기 뒤 같은 수량 사용

- `src/{core-rules,expression-authoring,effect-authoring}.ts`에 코어가 두 빌더를 모두 제공할 때만 `create formula local 이름`과 `compose effect with-value 이름`을 등록한다. 초기식은 `--expression` 또는 `--value`로 지정하고 `--with`는 추가 효과를 받는다. `tests/{local-authoring.test.ts,schema-contracts.mjs,browser-sdk.mjs}`, 명령 가이드와 README를 갱신했다.
- 등록 전 3건 실패. 첫 구현에서 테스트 20/20과 별개로 선택 인수의 타입 추론 오류 2건을 확인해 고쳤다. `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json` 및 `node --import tsx --test --test-concurrency=2 packages/cli/tests/{local-authoring,ability-authoring,ability-query,completion-conditions,rule-bindings}.test.ts` 18/18 통과. 명령 113개·부분 할당 10,770개 일치. `npm --prefix packages/cli run test:schemas` 1,037개 컴파일, 1,619개 수락, 1,610개 거부. 링크 143개와 배송 셸 예제가 통과했다.
- 0ms와 25ms에 접수한 주문을 50ms에 저장했다. 중단 없이 실행한 코어와 복원한 CLI가 99,999·100,000·125,000틱에서 일치했고 각각 50개·25개를 발송했다. 경로 손상은 `runtime.continuation`, 범위 밖 이름은 `binding.scope`로 거부했다. `resolve source`로 발송량에서 선언 원문까지 확인했다. 설치본과 Worker는 코어 `675d88a`의 관련 소스와 대조한 `artifacts/cli/phase-h134-ability.0.2.0.tgz`로 검사할 예정이다. 다음은 `isSafeInteger`로 분할 수량과 안전한 정수의 양쪽 경계를 구별하는 일이다.

## 2026-12-20 KST · H134a · 규칙 설명에 오류 처리기와 지역 이름 연결 보존

- `explain rule`에서 코어가 반환한 `detailReads`, `reported`, `bindings` 때문에 응답 검증이 `command.result`로 실패하는 사례를 3건 재현했다. `src/members.ts`에 이름, 처리기, 선언 위치와 각 사용 위치의 타입을 추가하고 실패·처리기 항목도 공개 코드와 경로 타입으로 검증한다. `tests/{rule-bindings.test.ts,schema-contracts.mjs}`, `guides/commands.ko.md`를 갱신했다.
- `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`, `node --import tsx --test --test-concurrency=2 packages/cli/tests/{rule-bindings,rule-watches,members,ports,recovery-authoring,reason-authoring}.test.ts` 23/23 통과. `npm --prefix packages/cli run test:schemas` 1,037개 컴파일, 1,607개 수락, 1,602개 거부. 링크 142개와 `everlight explain rule 'Mill#bake' -f mill.game.json --json` 셸 예제 통과.
- 코어 `compileGame`이 연결한 바깥 이름의 사용 2곳과 안쪽 이름의 사용 1곳이 SDK와 저장 세션에서 일치했다. 복구에 쓰는 필수값·대체값의 위치도 일치했고 세션은 불변이다. 설치본 검증과 전체 회귀는 별도 진행 중이다. 다음은 두 주문에서 같은 이름으로 각각 50과 25를 보관하고 대기 후 재개하는 명령을 연결하는 일이다.

## 2026-12-20 KST · H133b · 발사 조건과 남은 틱 조회

- `src/{core-gameplay,expression-authoring}.ts`에서 코어의 `remainingTicks`, `ready`, `affords`를 식과 조건으로 합성한다. 왼쪽은 컴포넌트 또는 관계 참조여야 한다. 상수 비용과 파일 비용은 상호 배타적이다. `tests/{ability-query.test.ts,schema-contracts.mjs,browser-sdk.mjs}`, 명령 가이드와 README에 발사 직전과 기한 당일의 예제를 추가했다.
- 등록 전 3건 실패. 첫 구현에서 연산을 고르기 전에 `--value`와 `--with`를 동시에 제안하던 문제를 조건으로 고쳤다. `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json` 및 `node --import tsx --test --test-concurrency=2 packages/cli/tests/{ability-query,ability-authoring,expression-authoring,completion-conditions}.test.ts` 18/18 통과. 명령 113개·부분 할당 10,596개가 일치한다. `npm --prefix packages/cli run test:schemas`에서 1,037개 컴파일, 1,607개 수락, 1,597개 거부. 문서 링크 142개와 새 셸 예제 통과.
- 249,999틱과 250,000틱에서 각각 `[1,false]`와 `[0,true]`다. 잔액을 소진한 저장 세션에서 시간이 지나도 사용 불가이며 조회 전후 파일 바이트가 같았다. 코어 직접 평가와 일치한다. H133a 전체 검사 진행 중이며 새 설치본의 Worker 비교는 아직 실행 전이다. 다음은 코어 `e6348db`의 `withValue`·`local` 조합이다. 차감과 대기 뒤 복원한 주문이 같은 값을 쓰고 잘못된 범위는 컴파일이 거부해야 한다.

## 2026-12-20 KST · H133a · 비용·재사용 시간·피해를 조합한 원자적 기술

- `src/core-gameplay.ts`에서 `everlight-engine/gameplay`의 공개 빌더에 대응한다. `src/effect-authoring.ts`에 `create effect spend|damage|cooldown`과 `compose effect ability`를 등록했다. 금액과 피해는 상수나 수식, 쿨다운은 기간을 받는다. 내부 순서 묶음의 개수 초과는 추가한 파일을 가리킨다. `tests/{ability-authoring.test.ts,schema-contracts.mjs}`, 명령 가이드와 README도 갱신했다.
- 등록 전 3건 실패. `ea340ab` 사본에서 20/20 및 타입 검사 통과. 코어의 `withValue` 분기가 구현된 이후 현재 작업본에서 `tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test packages/cli/tests/{ability-authoring,completion-conditions,source-path,targeted,effect-authoring,archery}.test.ts` 21/21 통과. 앞서 오기로 지정했던 `targeted-events` 대신 실제 `targeted` 파일을 넣어 다시 검사했다. 자동완성 113개 명령·부분 입력 10,568건, `npm --prefix packages/cli run test:schemas` 1,037종 수락 1,599건·거절 1,591건, 예제 실행과 링크 141개 통과.
- 북쪽 표적에 남은 체력 4에 피해 6을 적용해 0이 됐다. 249,999틱에는 1틱 부족으로 거부됐고, 250,000틱에 소진된 북쪽 표적을 다시 공격해도 저장 파일과 에너지·대기시간이 그대로였다. 같은 틱 남쪽 표적에 성공했고 마지막 스냅샷은 직접 실행과 같았다. 음수 비용·0 피해·틱 미만 간격도 거부됐고 원자적 대기는 컴파일러가 막았다. 다음은 `affords`, `ready`와 `remainingTicks`로 동일한 게임과 저장 세션의 사용 가능 여부를 미리 조회하는 일이다.

## 2026-12-20 KST · H132c 후속 · 원문 선택 옵션의 기계 판독 예제

- 전체 자동완성 조건 검사에서 `resolve source --path`의 예제가 없어 기본 문자열을 배열에 대입하는 실패를 찾았다. `src/source-path.ts`에 `examples: [["entities",0,"id"]]`를 선언했다. `get schema command --verb resolve --resource source --json`에서 배열 타입과 예제를 확인했다. `ea340ab`의 사본에 이 파일만 반영한 `tsc --noEmit -p packages/cli/tsconfig.json` 및 `node --import tsx --test packages/cli/tests/{completion-conditions,source-path}.test.ts` 8/8, 113개 명령의 부분 인자 10,478건 통과.
- `9c40924`와 코어 `0120276` 배포본(`0.2.0`, SHA-256 `f228fd6be6160da9f59283ed2afd5d5b4d6a2c8022d450d52786cd1b02a354c2`)을 새로 설치한 `npm --prefix packages/cli run test:browser`에서 Chrome 159 응답 273건, 가이드 176블록·링크 139개 통과. 빵집의 두 참조 위치와 훈련장 거부 수치도 포함했다. H132d 복수 참조 진단은 이 배포본의 확인 범위 밖이다.
- 공유 작업본에서는 `packages/engine/src/composition/simulation.ts:1015`에서 추가 중인 `withValue` 분기의 TS2322가 발생했다. 코어는 수정하지 않았다. 다음은 새 기술 조합의 공개 스키마와 실제 저장·취소 경로를 재검증하는 일이다.

## 2026-12-20 KST · H132d · 여러 참조 오류와 영향받는 개체 수

- `src/{core-references,locations,diagnostics,cli}.ts`에서 코어 `611c931`이 추가한 `referenceReport`를 사용한다. 위치의 `reference`와 첫 위치의 `referenceIncomplete`를 보존한다. `explain error`는 검증된 보고서를 각 진단의 `references`로 꺼낸다. 원래 오류는 `validate error --pass-through`로 전달한다. `get schema reference-site`와 `get schema reference-report` 및 텍스트의 접근 종류·개체 수·대표 대상 표시를 추가했다.
- 전에는 누락 참조 2개인 게임을 `diagnose source`에 넣으면 `command.result`, 컴파일 실패를 `explain error`에 넣으면 `schema.invalid`가 발생했다. 수정 전 3건 실패. `tests/{reference-report.test.ts,schema-contracts.mjs,browser-sdk.mjs}`와 가이드·README를 갱신했다. `tsc --noEmit -p packages/cli/tsconfig.json`, `node --import tsx --test packages/cli/tests/{reference-report,diagnostics,diagnostic-limit,error-details,playhead-review,feature-calls}.test.ts` 21/21, `npm --prefix packages/cli run test:schemas` 외부 1,037종 수락 1,577건·거절 1,521건, 링크 140개와 예제 통과.
- 207곳을 다 검사하고 7곳을 생략한 보고와 4,096개 개체에서 검사가 중단된 보고를 구별했다. 같은 쓰기에서 누락 2·읽기 전용 1을 묶고 별도 관계 오류는 독립적으로 유지한다. 빵집 사본에서 읽기 4·쓰기 2를 찾고 저장한 경로로 원문을 확인했다. 새 참조 진단의 설치 브라우저 대조는 다음 배포 검사에서 확인한다. 다음 기능은 공개 `gameplay` 빌더로 비용·재사용 대기시간·피해를 한 동작으로 묶고 한도 직전의 취소와 직후의 성공을 대조하는 일이다.

## 2026-12-20 KST · H132c · 오류의 원문 경로로 값과 정의 선택

- `src/{source-path,review}.ts`의 `inspect source --path`는 원래 표기와 범위를, `export source --path`는 해석한 값을 반환한다. `resolve source`에는 `--offset` 또는 `--path` 중 하나를 전달한다. `declarationSource.span`과 `languageTools.definitions`가 각각 원문 범위와 정의를 제공한다. 배열 번호와 문자열 키를 구분하고 부모나 상속된 값을 내보내지 않는다. `examples/bakery.{game.yaml,replay.json}`에 같은 관측값을 쓰는 두 거부 조건과 양의 정수 주문을 넣었다.
- `tests/{source-path.test.ts,source-definitions.test.ts,schema-contracts.mjs,browser-sdk.mjs}`와 명령 가이드·README 갱신. 미지원 옵션 실패 3건을 확인하고 수정한 뒤 `tsc --noEmit -p packages/cli/tsconfig.json` 및 `node --import tsx --test packages/cli/tests/{source-definitions,source-path,archery,language}.test.ts` 15/15 통과. 실제 stdio 언어 서버에서 JSON·YAML의 처리기 코드와 관측값이 각각 두 원문으로 연결됐다. 절대 위치, BOM·CRLF·이모지, 중복 키, 없거나 잘못된 경로와 빈 값, 조건식 전달, 빵 4·3·2개 주문 시 부족 2·1과 성공 2를 확인했다. `npm --prefix packages/cli run test:schemas` 1,037종 수락 1,572건·거절 1,515건. 예제와 링크 139개 통과.
- `598cea7` 독립 사본에서 `npm --offline --prefix packages/cli run check`와 `npm --offline --prefix packages/cli test` 792/792 통과(826.4초). 설치 확인용 거부 사례 `early-shot`의 기대 종료 코드를 1로 고쳤다. 다음은 `0120276` 코어 설치본의 브라우저 대조와 `611c931`이 새로 보고하는 복수 참조 오류를 원문과 함께 보존하는 일이다.

## 2026-12-20 KST · H132b · 저장한 복구 처리기의 수치와 분기 보존

- `src/{core-rules,effect-authoring,expression-authoring,index}.ts`에서 `create formula reported`, `create handler`, `compose handler`와 `compose effect recover`를 연결했다. `--value`와 `--fallback`을 동시에 허용하지 않고 식 파일이 있을 때만 파일 권한을 요구한다. `reported`가 없는 배포본에는 이 옵션과 모드를 노출하지 않는다. `Handler`는 공개 타입과 기존 오류 코드·종류·효과 목록으로 구조를 검사하고, 처리기 순서·범위와 대기 재개는 실제 컴파일러와 복원 API가 판정한다.
- `tests/{recovery-authoring.test.ts,schema-contracts.mjs}`, README, 명령 가이드를 갱신했다. 등록 전 3건 실패. 옵션 타입과 `recovery.scope`의 위치 기대치(`value.id`)를 고친 뒤 `tsc --noEmit -p packages/cli/tsconfig.json` 및 `node --import tsx --test packages/cli/tests/{recovery-authoring,completion-conditions,expression-authoring,failures}.test.ts` 18/18 통과. 자동완성 112개 명령의 부분 입력 10,474개, `npm --prefix packages/cli run test:schemas` 1,033종 수락 1,564건·거절 1,506건, 가이드 실행과 링크 138개 통과.
- 주문 7에서 재고 4를 읽고 6으로 롤백했다. 100ms 체크포인트는 직접 실행과 같고 125ms에 부족한 3만 한 번 알렸다. 잡은 오류 종류를 바꾼 사본은 `validate snapshot`과 `inspect snapshot` 모두 코어와 같은 `runtime.continuation`으로 거절했다. 관측값 0과 누락을 구분하고 `recovery.missingDetail`과 원인의 위치도 각각 보존한다. 다음은 코어 `0120276`에서 복구 규칙이 참조하는 원문의 위치를 CLI·언어 서버·설치 SDK로 대조하는 일이다.

## 2026-12-20 KST · H132a · 거부 판단을 설명하는 식과 사유 합성

- `src/{core-rules,reason-authoring,effect-authoring,index}.ts`가 공개 `detail`·`reason`·`ensure`·`reject`·`fail`을 등록한다. `create detail`은 수치 또는 식을, `create reason`과 `compose reason`은 순서가 있는 관측값을 받는다. `compose effect ensure`에는 조건식을 요구한다. 이전 배포본에 빌더 또는 스키마가 없으면 이 조합을 등록하지 않는다. `tests/{fragments.ts,reason-authoring.test.ts,schema-contracts.mjs}`와 명령 가이드, README에 검증 경로를 추가했다.
- 등록 전 시나리오 3건 실패를 확인했다. 잘못 지정한 인자 조합과 누락의 기대 코드를 각각 `input.conflict`와 `input.required`로 고치고 콜백에서 사라지던 타입 좁히기를 수정했다. `tsc --noEmit -p packages/cli/tsconfig.json`, `node --import tsx --test packages/cli/tests/{reason-authoring,effect-authoring,command-schema,error-details}.test.ts` 16/16, `npm --prefix packages/cli run test:schemas` 외부 1,029종 수락 1,546건·거절 1,496건, 제분소 가이드와 링크 137개 통과. 주문 4에 수수료 1이면 거부 직전 4·필요량 5, 거부 후 재고 6이다. 수량 3은 성공하고 4가 남는다. 중복 이름은 실제 게임을 연결할 때 두 번째 이름을 가리킨다.
- `7a6682b`의 별도 설치에서 코어 `0.2.0`(SHA-256 `247a83ee1b6e07811b325073ff281f6f9767a412efc32ce7223b158f4029cecf`)과 `npm --prefix packages/cli run test:browser` 통과. Chrome 159 응답 267건, 설치 가이드 172블록과 링크 135개다. 다음은 `82f5a69` 코어의 복구 처리기를 선언하고 대기 중 저장·복원을 검증하는 일이다.

## 2026-12-20 KST · H131d · 거부 직전의 수치 보존과 오류 응답 재사용

- `src/{core-rules,locations,diagnostics,cli}.ts`에서 공개 `errorDetails`와 `errorDetailSchema`를 사용한다. 위치별 `details`의 이름과 수치·최대 개수를 검사하고 일반 텍스트에는 해당 수치만 추가한다. `tests/{error-details.test.ts,schema-contracts.mjs,browser-sdk.mjs}`, `guides/commands.ko.md`와 README에 회귀와 예제를 추가했다.
- `cad66c6` 코어에서 재사용 대기시간 1µs 부족 시 응답 자체의 위치 스키마가 `details`를 거부했고, 저장된 응답을 다시 설명하지 못했다. 수정 전 3건 실패를 재현했다. 수정 후 JSON과 YAML의 `validate error`·`explain error`, 저장된 재고 7과 거부 순간 5의 구분, 32개와 33개 경계를 포함해 `node --import tsx --test packages/cli/tests/{error-details,archery,diagnostics,diagnostic-limit,command-schema}.test.ts` 20/20 및 `tsc --noEmit -p packages/cli/tsconfig.json` 통과. `npm --prefix packages/cli run test:schemas` 외부 검사기 1,023종, 수락 1,527건·거절 1,483건. 훈련장 예제와 링크 136개 통과. 브라우저에서 새 위치를 다시 읽는 경로는 다음 설치 검사에서 확인한다.
- 앞선 `2a6fcde` 별도 아카이브에서 `npm --offline --prefix packages/cli run check`와 `npm --offline --prefix packages/cli test` 780/780 통과(635.7초). 다음은 `detail`·`reason`으로 수치식을 합성하고 복구 처리기에서 `reported`를 재사용하는 경로다.

## 2026-12-20 KST · H131c · 생성된 규칙을 원래 마커와 제어 문장으로 역추적

- `src/game-authoring.ts`의 재조립 과정이 `library.expand`가 준 옵션을 버리고 있었다. 마커 2개가 있는 재생 시계를 `create game`으로 만들면 `Absent` 참조가 들어간 `controls[1].seconds.entity` 대신 `controls` 전체가 선택됐다. 조각마다 원본 옵션과 순번을 전달하고 한 호출에서 나온 조각은 코어가 동일한 옵션 사본을 쓰게 했다.
- `tests/feature-locations.test.ts`에서 원래 `validate game` 결과와 `create game`, 양쪽 `compose game`의 실제 마커·제어 위치를 원문 문자열까지 비교했다. 사용자 등록 기능의 여러 조각과 교체된 엔티티도 한 번만 펼치고 원본 옵션은 동결되어 있다. 수정 전 제어 위치 불일치, 수정 후 `tsc --noEmit -p packages/cli/tsconfig.json` 및 `node --import tsx --test packages/cli/tests/{feature-locations,game-authoring,playhead-review}.test.ts` 13/13 통과. 다음은 거부 당시 수치가 있는 오류의 저장·설명·재검증이다.

## 2026-12-20 KST · H131b · 호출을 조립해 게임과 시나리오에 재사용

- `src/feature-calls.ts`, `src/declarations.ts`와 `src/completion.ts`에 `create call <기능>`, `compose calls`, `compile calls [--emit fragments]`, `export call [번호]`를 등록했다. 형식은 `sourceSchema`와 `fragmentSchema`, 옵션 검사는 선택된 기능의 `expand`를 사용한다. 조립 시 원래 옵션과 순서를 유지하고 참조 연결은 최종 게임·시나리오에 맡긴다. `export`는 기능을 실행하지 않는다. `src/locations.ts`와 `src/scenario-authoring.ts`에 호출별 원문 경로 처리를 공유했다.
- `tests/feature-calls.test.ts` 초기 4건 실패 후 기능 이름 자동완성 누락을 수정했다. `tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test packages/cli/tests/{feature-calls,scenario-authoring,plugin-compose,completion,completion-conditions}.test.ts` 25/25, 추가 한도 및 카탈로그 조회 검사 2/2 통과. 한 파일을 두 번 합칠 때 읽기 1회·기능 호출 2회, 한도를 초과한 1,025개 묶음은 추가 실행 0회, 합성 결합 순서와 옵션 안의 `1ns` 진단을 확인했다.
- `tests/schema-contracts.mjs`에서 `npm --prefix packages/cli run test:schemas` 1,023개, 허용 1,524건·거부 1,480건. `README.md`와 `guides/commands.ko.md`의 훈련장 파이프라인(표적 체력 4·사수 에너지 5) 및 링크 135개 통과. `tests/browser-sdk.mjs`에 조각 변환을 추가했다.
- H130c `d8d64b1`의 별도 설치본과 엔진 `d5cfcaf` 묶음(`4e022d05…`)으로 `npm --prefix packages/cli run test:browser` 통과. Chrome 159 응답 263건, 안내서 170개, 링크 133개다. `2a6fcde` 전체 회귀는 진행 중이다. 다음은 입력 옵션을 참조하는 원문 변환기를 재조립할 때 마커와 제어 참조가 어긋나지 않는지 확인하고, `cad66c6`의 거부 시점 값을 전달하는 것이다.

## 2026-12-20 KST · H131a · 플러그인이 선언한 사수를 자동완성하고 정의로 이동

- 코어 `d15abc9`의 `gameplay.abilities`, `d5cfcaf`의 선택 기능 심벌로 `examples/archery.{plugins,scenario}.yaml`을 작성했다. `complete source`가 Ranger를 제안하는 동안 `resolve source --plugins`만 `option.unknown`이었다. `src/review.ts`에서 같은 언어 도구와 요청별 선택을 쓰게 연결했다. 정의 탐색은 계속 완전한 선언을 요구한다.
- `tests/source-definitions.test.ts`가 실제 표준 입출력 언어 서버의 `initializationOptions.plugins`와 CLI를 BOM·CRLF·이모지가 있는 YAML, 이름을 이스케이프한 JSON으로 대조한다. `tests/archery.test.ts`는 선택 없는 다음 요청의 빈 결과, 권한 거부 시 읽기 0회, 이름·비용·기간·1µs 이른 발사의 원문 범위를 검사한다. 625ms까지 코어 직접 실행, 검사기, CLI 시뮬레이션과 선택 없이 재생한 IR의 상태 및 출력 여섯 개가 같았다.
- 처음 SDK 비교에서 명령과 환경의 프로젝트가 달라 `context.project`로 거부됐다. 같은 프로젝트로 맞추고 `tsc --noEmit -p packages/cli/tsconfig.json`, `node --import tsx --test packages/cli/tests/{archery,source-definitions,plugin-play}.test.ts` 14/14 통과. `tests/schema-contracts.mjs`의 `npm --prefix packages/cli run test:schemas` 1,015개, 허용 1,508건·거부 1,470건과 `guides/commands.ko.md` 예제·`README.md` 등 링크 134개가 통과했다. `tests/browser-sdk.mjs`의 훈련장 검사는 다음 설치본에서 실행한다.
- `66e4fe8`의 `npm --prefix packages/cli run check` 통과, `npm --prefix packages/cli test` 770/771. 단독 참조의 세분화된 원문 경로가 유일한 실패였다. `9775094`에 반영했다. 다음은 코어의 기능 선택 및 `library.expand`를 써서 단일 호출·여러 호출을 엔티티와 시스템 양쪽에 재사용하고, 묶은 상태에서만 연결 가능한 선언을 처리하는 것이다.

## 2026-12-20 KST · H130c · 메시지 한 건부터 묶음으로 합성하고 다시 꺼내기

- `src/batches.ts`에 `create·validate·export message`와 `create·compose batch`의 메시지·배열·묶음 입력, `get schema batch-fragment`를 연결했다. 기본값과 순서는 코어 `message`, `batch`를 따르고 `withInputs`로 대상 게임에 연결한다. 전송하지 않는다. 새 메시지의 기본값 1과 검증·추출할 때 생략값 보존을 구별한다. `src/completion.ts`에서 게임의 이벤트와 엔티티, 묶음의 원래 순번을 제안한다.
- `tests/message-authoring.test.ts`의 3건 모두 변경 전 실패했다. `tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test packages/cli/tests/{message-authoring,completion-conditions,batch-authoring,event-message}.test.ts` 15/15, 110개 명령 10,310개 부분 입력 통과. 잘못된 무게 44를 전체 순번과 각 원본 메시지·목록·묶음의 정확한 숫자 범위로 역추적했다. 파일 권한 거부와 옵션 충돌 시 읽기는 0회다.
- `npm --prefix packages/cli run test:schemas`의 `tests/schema-contracts.mjs`에서 1,015개 규격, 허용 1,504건·거부 1,469건과 `guides/commands.ko.md` 예제, `README.md` 등 링크 133개가 통과했다. `tests/browser-sdk.mjs`에 메시지 생성·추출을 추가했다. 설치 검증은 `d5cfcaf` 코어 묶음과 새 CLI를 연결해 진행한다. 다음은 `gameplay.abilities`가 선택된 시나리오의 명령·실행·원본 위치와 실제 소비자 확인이다.

## 2026-12-20 KST · H130b 후속 · 재생 시계의 연결 실패 원문 위치

- `66e4fe8` 사본의 전체 검사에서 `tests/playhead-review.test.ts`의 이전 `controls[0]` 기대가 실패했다. 코어 `b7958d2`가 연결되지 않은 읽기와 쓰기를 해당 참조까지 내려가 보고한다. `compilePlayhead`로 만든 Cart를 단독으로 `compileGameResult`에 연결하면 `composition.invalid`의 누락 대상은 Stage이고, `sourcePath`는 `controls[0].seconds.entity`다.
- 테스트에 코어 오류 일치, 원본 경로, 실제로 선택된 JSON 문자열 `"Stage"` 검사를 추가했다. Stage를 함께 조립하면 성공하는 검사도 유지했다. `tsc --noEmit -p packages/cli/tsconfig.json`, `node --import tsx --test packages/cli/tests/playhead-review.test.ts` 3/3 통과했다. 전체 재검증은 메시지 합성까지 포함한다.

## 2026-12-20 KST · H130b 후속 · 수신자 빌더가 없는 코어의 트리거 등록

- `a04f134`의 깨끗한 Git 사본에 `src/{triggers,core-rules,event-fields}.ts`만 덮어써 `node --import tsx packages/cli/src/main.ts create trigger event receive --pass-through`를 실행했다. `targeted`가 없는 경우 조건 목록이 비어 있어 레지스트리 초기화에서 `too_small`이 재현됐다. `src/triggers.ts`가 이 경우 조건 자체를 생략하도록 수정했다.
- 같은 사본 내부에 선언을 저장해 `help compose trigger`가 `--with` 필수·`--target` 미제공이고 `create event-field kg --type integer --min 1 --max 100 --pass-through`와 `compose trigger -f receive.json --with - --pass-through`를 잇는 파이프가 성공하는 것을 확인했다. 최신 CLI 전체와 이전 엔진 묶음의 설치 호환성을 뜻하지 않는다. 현 코어에서 `tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test packages/cli/tests/{targeted,completion-conditions}.test.ts` 8/8 통과.
- `66e4fe8` 회귀에서 연결하지 않은 제어 참조의 위치 단언이 실패했다. 코어의 새 원본 경로와 대조한 뒤 메시지 합성을 이어간다.

## 2026-12-20 KST · H130b · 전송할 메시지 한 건의 JSON Schema

- `src/event-fields.ts`의 `describe event <id> --emit message-schema`는 컴파일된 이벤트의 이름과 중복 없는 수신자 목록, 필수값과 수치 범위를 `eventBatchSchema.shape.items.element`에 반영한다. `--entity`를 붙이면 그 수신자로 제한하고 전체 전송을 허용하지 않는다. `--emit schema`는 기존의 값 전용 규격이다. 공통 모양은 `get schema event-message`로도 노출한다. 현재 상태에 따른 실행 승인까지 예측하지 않는다.
- `tests/event-message.test.ts`의 두 검사는 변경 전 `arguments.emit`에서 실패했다. 변경 후 `node --import tsx --test packages/cli/tests/{event-message,event-fields,targeted}.test.ts` 9/9 통과. 형식이 잘못된 입력은 코어의 메시지 검사부터 거치게 테스트를 수정하고 `tsc --noEmit -p packages/cli/tsconfig.json`과 새 테스트 2/2를 재확인했다. 게임·저장 세션, 중복 수신 규칙, 전체 전송, 필수 수신자, 시각 혼입을 포함한다.
- `tests/schema-contracts.mjs`에 네 가지 게임별 스키마를 추가했다. 160건의 실제 `trySend` 결과와 다른 이벤트·시각 8건을 Go 검사기와 대조했다. `npm --prefix packages/cli run test:schemas`는 1,009개 규격, 허용 1,491건·거부 1,458건 통과. `README.md`, `guides/commands.ko.md`의 예제와 링크 132개 통과. `tests/browser-sdk.mjs`의 West 전용 규격은 다음 설치본에서 검증한다. `66e4fe8` 전체 회귀는 진행 중이다. 다음에는 메시지 파일을 묶음으로 합친 뒤 잘못된 개별 필드 위치까지 원본으로 역추적한다.

## 2026-12-20 KST · H130a · 입력 이벤트의 필수 수신자 선언과 조회

- `db91c3f`의 `targeted`와 `GamePlan.requiresTarget`를 `src/core-rules.ts`, `src/triggers.ts`, `src/event-fields.ts`에 연결했다. `create trigger event receive --target required`와 `compose trigger --target required`, `get events`, `describe event`가 같은 계약을 쓴다. 필드를 합칠 때 기존 트리거의 수신 조건을 보존한다. 빌더와 스키마가 없는 코어에는 새 옵션을 등록하지 않는다.
- `tests/targeted.test.ts`의 세 검사가 수정 전 모두 실패했다. 합성이 수신 조건을 버렸고 게임과 세션 조회에 조건이 빠졌다. 직접 `trySend`와 비교하니 누락 시 미리보기와 저장이 모두 `input.targetRequired`이고 파일이 바뀌지 않았다. East에 보낸 3상자는 1초 뒤 East만 7.5kg이다. `tests/completion-conditions.test.ts`로 드러난 리터럴 선택지 누락은 코어 스키마에서 열거값을 꺼내 해결했다.
- `tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test packages/cli/tests/{targeted,event-fields,triggers,completion-conditions}.test.ts` 16/16, 자동완성 109개 명령 10,214개 부분 입력, `npm --prefix packages/cli run test:schemas`의 `tests/schema-contracts.mjs` 1,005개 규격과 허용 1,453건·거부 1,320건 통과. `README.md`와 `guides/commands.ko.md`의 새 파이프라인과 링크 131개를 확인했다. `tests/browser-sdk.mjs`의 새 요청은 다음 설치본에서 검사한다.
- H129b `736e7e1` 설치본과 `6c60b61` 엔진 묶음(`8bd86d73…`)을 `npm --prefix packages/cli run test:browser`로 검사했다. Chrome 159의 Worker 응답 259건과 설치된 안내서 167블록·링크 130개가 통과했다. 다음은 전체 회귀 검사와 이벤트 이름, 수신자, 값을 함께 검사할 전송 메시지 규격이다.

## 2026-12-20 KST · H129b · 렌더러가 있는 호스트에서 뷰포트와 북마크 PNG 캡처

- `@everlight/cli/capture`의 `withCapture`가 호스트의 기본 명령과 작업 공간을 복사한 등록소에 `capture viewport main`과 `capture camera <북마크>`를 추가한다. `src/{capture,png-readback,core-camera,core,headless,protocol,service,registry,completion}.ts`와 빌드·패키지, `examples/capture.mjs`, README·SDK 가이드 및 관련 테스트를 갱신했다. 실제 코어 `Runtime.load/capture/dispose`와 동일한 지형 컴파일을 사용한다. 출력 대상 검사, 시간 제한, 읽은 바이트의 PNG 경계·CRC 검사, 장치 해제와 비동기 버전 확인 뒤에만 쓴다.
- 최초 3건 실패. 요청 내보내기와 필수 옵션의 기대값 및 선택 인자의 타입을 수정했다. 작업 공간과 함께 등록할 때 자동완성에서 `main`이 누락된 것도 재현해 보완했다. `node --import tsx --test --test-concurrency=2 packages/cli/tests/{capture,binary-files,completion*,registry*,workspace}.test.ts` 34/34 및 타입 검사, `npm --prefix packages/cli run test:schemas` 스키마 1,005개와 허용 1,449/거부 1,318건, SDK 링크 130개 통과. 대역은 오류·취소·쓰기 경합·정리 경계 검사용이다.
- `npm --prefix packages/cli run test:capture-live`에서 Chrome 159 WebGL 2와 실제 Three 렌더러로 Boreal 사본(지형 192, 해상도 0.5, 블룸 0)의 216프레임을 검사했다. Vite의 다른 페이지 탐색 경고는 입력을 이 검사 페이지로 한정해 해결했다. `artifacts/cli/capture-e6hSaU`에서 경로와 북마크 PNG 480×270은 각각 엔진 직접 캡처와 픽셀 차이 0, 두 시점 간 차이 129,581픽셀이다. 기준 해상도 2592×1080과 3,347,239바이트, 버전 충돌과 원본 불변도 확인했다.
- H128e 사본 전체 757/758의 유일한 실패는 `0116298` 전의 월드 개수 가정이다. 새 사본 전체 검사와 캡처 설치본은 다음 검사에 포함한다. `everlight-engine/core`에는 `Renderer` 타입과 캡처를 호출하는 `Runtime`이 공개됐고 `ThreeRenderer` 생성기는 없다. 기본 실행 파일의 `everlight help capture`는 미등록 동사다. 터미널에서 기본 제공하려면 그래픽 장치 팩터리와 취소 및 자원 회수 계약이 필요하다. SDK에서는 앱이 직접 팩터리를 제공한다. 다음은 `db91c3f`의 수신자 필수 이벤트를 탐색·작성·실행에서 확인한다.

## 2026-12-20 KST · H129a · 버전과 권한을 확인하는 바이너리 저장

- `src/{protocol,node,service}.ts`에서 `VersionedFiles<T>`와 선택형 `Environment.binaryFiles`를 추가했다. Node 호스트는 전달받은 바이트 범위를 비동기 쓰기 전에 복사하고 원본 바이트로 SHA-256을 비교한다. 미리보기와 쓰기는 기존 파일 범위, 링크, 잠금, 기준 버전 검사를 공유한다. 텍스트 4 MiB·바이너리 16 MiB 한도를 구분한다. 실행·조회·미리보기에서는 바이너리를 게시할 수 없고 파일 권한이 없을 때는 저장소도 보이지 않는다.
- README와 SDK 가이드 및 `tests/binary-files.test.ts` 갱신. 구현 전 3건 실패. `node --import tsx --test --test-concurrency=2 packages/cli/tests/{binary-files,preview,service,writer,world}.test.ts` 24/24, 경쟁 검사를 더한 `{binary-files,camera}.test.ts` 8/8과 타입 검사 통과. UTF-8로 해석할 수 없는 데이터, 부분 버퍼, 쓰기 직후 변경, 링크·잠금·경로·취소와 4 MiB 초과 원본의 동시 교체를 확인했다.
- 이 단계는 출력 데이터의 저장 계약만 제공한다. `Runtime.capture`와 `Renderer`는 공개됐고 저장소 `ThreeRenderer`는 패키지로 공개되지 않았다. 다음은 렌더러를 제공한 호스트에서만 캡처 명령을 등록하고 실제 PNG와 프레임을 검증하는 것이다.

## 2026-12-20 KST · H128e 후속 · 배포 사본과 작업 트리의 카메라 기준

- `179c5a0` 설치본과 코어 세션의 엔진 0.2.0 SHA-256 `d5fbb62dfa0946653a9a417bf2bd5c831cd2a6ee7f2b57ad77e832e970755a8f`에서 `npm --offline --prefix packages/cli run test:browser` 통과. Chrome 159 응답 259건, 가이드 167개(257,196ms), 링크 127개. 컨트롤러 작성·조회·경로 선택이 포함됐다. 감쇠 전 575개 표본 차이는 그대로다.
- `b1fed7d`의 `git archive` 사본에서 `tests/camera.test.ts`가 월드 10개 이상을 요구해 실패했다. 커밋에는 9개, 작업 트리에는 11개가 있었다. 기준 월드 9개를 이름으로 보장하면서 추가 파일 전체를 순회하도록 바꿨다. `node --import tsx --test --test-name-pattern='the SDK observes every world' packages/cli/tests/camera.test.ts`로 수정 파일만 적용한 사본에서 9개·27프레임·37북마크, 실제 트리에서 11개·33프레임·61북마크 통과. 전체 사본 실행은 결과 집계 중이다. 다음은 캡처에 쓸 바이너리 저장 경계와 동시 쓰기 검증이다.

## 2026-12-20 KST · H128e · Polar Relay 오프라인 배치에서 연속 이동과 접촉 검증

- `package.json`·README와 `tests/{polar-passage,passage-geometry}.mjs`에 `npm --prefix packages/cli run test:passage`를 추가했다. `artifacts/engine/relay-page` 원본과 절대 경로 인수로 모두 통과했다. `level.html`의 JSON과 `level.json`으로 코어의 `polarPassage`를 호출했다. 레벨 모듈은 테스트에서만 참조한다. 실제 배치 2,751건에서 벽체 128개와 난간의 순서·원문을 모두 대조했다. 기본 테스트는 오프라인 페이지 없이도 실행할 수 있다.
- 시드 30326289로 요청한 512회가 뷰어의 직접 계산과 일치했다. 도착 218회·미끄러짐 222회·막힘 72회, 2,275.5488324553603m, 접촉 447건과 장애물 60개다. 출력 폴더에서 `everlight simulate controller -f visitor.controller.json --input deck.waypoints.json --emit contacts --json`과 같은 소스 실행으로 재확인했다. 독립 경로 4개까지 합하면 구간 850개와 경계 129개 조합 109,650건, 접촉 452건이다.
- 배치된 모서리를 원자료로 사용해 각 구간과 사각형 사이의 최소 거리를 구했다. 축별로 사각형 변을 지나는 시점에서 구간을 나누고 제곱거리의 최솟값을 검사했다. 최솟값 0.259999999999998m는 반지름 0.26m와 오차 10⁻⁹m 이내다. 양 끝만 통과 가능한 드럼 관통 경로를 거부했고 중첩 시작의 양쪽 원문도 확인했다. 뷰어 자체의 렌더링은 이 검사에 포함하지 않았다. `179c5a0` 설치본을 확인하면서 제안서 31장의 프레임 캡처와 실행 권한 경계를 점검한다.

## 2026-12-20 KST · H128d 후속 · 관측을 시작하기 전의 만료와 유휴 상태의 만료

- `e11929f` 고정 사본에서 `npm --offline --prefix packages/cli run check` 통과, `npm --offline --prefix packages/cli test`는 744,847ms에 748/749. `events.test.ts:138`이 `task.timeout`의 커서를 8로 예상했으나 0이었다. SIGINT 검사는 통과했다. 변경 전 같은 사본에서 `node --import tsx --test --test-name-pattern='SIGINT and a bounded' packages/cli/tests/events.test.ts`는 1/1이었다.
- `tests/events.test.ts`와 명령 가이드를 수정했다. 첫 읽기까지 제한 시간에 포함되므로 읽기가 끝나기 전에는 지정한 커서가 남는다. 실제 프로세스는 NDJSON 수신 후 SIGINT와 120ms 재개 만료를 검증한다. SDK에서는 실제 세션을 열고 타이머를 첫 읽기 도중과 필터 처리 후에 각각 만료시켜 초기 커서 생략·2 지정, 최신·최초 순번, 빈 이벤트와 단 한 번의 해제를 검증했다. 두 상태 모두 재현했다. 런타임 동작과 제한 시간은 그대로다.
- `node --import tsx --test --test-concurrency=2 packages/cli/tests/events.test.ts` 6/6 및 타입 검사 통과. 최신 사본 전체 재검사가 남았다. 설치본 검사를 진행하며 Polar Relay 경로 검증을 이어간다.

## 2026-12-20 KST · H128d · 미끄러짐과 정지 이후에도 이어지는 연속 이동

- `src/{core-physics,controllers,controller-route}.ts`, `examples/deck.path.yaml`, `tests/{controller-route.test.ts,deck-inputs.mjs,schema-contracts.mjs}`와 README·명령 가이드에 `simulate controller`를 추가했다. `waypoints`의 첫 점에서 시작해 동일한 계획의 `move`를 반복한다. 각 목표의 실제 도착점에서 다음 요청을 시작하며 상태·위치·거리·접촉을 따로 추출할 수 있다. `--emit positions`는 다시 입력할 수 있다.
- 구현 전 3건 실패. `a04f134` 코어 검토 계약에서 `node --import tsx --test --test-concurrency=2 packages/cli/tests/{controller-route,controller-review}.test.ts` 6/6, 타입 검사, `npm --prefix packages/cli run test:schemas` 스키마 1,001개와 허용 1,445/거부 1,307건, `get schema waypoints`·`controller-route`와 가이드 실행·링크 127개 통과. `slid/blocked/limit` 뒤의 출발점, 정지 구간, 복수 접촉, 잘못된 마지막 좌표, 시작점 겹침, 권한과 취소를 검증했다.
- H128b 전체 재검사 중 `watch` SIGINT·유휴 제한 검사 1건 실패. 종료 후 단언을 확인해 보강한다. 이번 변경의 설치본 검사는 아직이다. 다음은 Polar Relay의 실제 배치를 사용해 여러 구간이 장애물이나 난간을 침범하지 않는지 별도로 검증한다.

## 2026-12-20 KST · H128c · 유효 장애물 추출과 원문 위치, 삭제 후보

- `src/{member-access,obstacles,controllers}.ts`에서 `get obstacles`와 `export/resolve obstacle`, 삭제 후보 자동완성을 연결했다. 교체 이력은 `compile controller`에 남고 현재 배치는 `create controller --with`로 다시 사용할 수 있다. `tests/{obstacles.test.ts,browser-sdk.mjs,deck-inputs.mjs,schema-contracts.mjs}`와 README·명령 가이드에 예제를 추가했다.
- 구현 전 2건 실패. 들여쓰기가 있는 YAML 조각을 따로 읽던 검사를 전체 원문에서 선택한 노드 값과 범위 대조로 수정했다. `node --import tsx --test --test-concurrency=2 packages/cli/tests/{obstacles,music-members,audio-members,controller}.test.ts` 11/11, 타입 검사, `npm --prefix packages/cli run test:schemas` 스키마 999개와 허용 1,432/거부 1,304건, 가이드 실행과 링크 126개 통과. `screen` 교체 위치 1181–1440과 재조립 후 모든 유효 도형, 다시 삭제한 뒤 후보 갱신을 확인했다.
- 코어 세션의 컨트롤러 검토 API 변경은 별도다. 다음 검사는 하나의 배치에서 목표를 차례로 주고 실제 도달 위치를 다음 이동의 시작점으로 전달한다.

## 2026-12-20 KST · H128b · 점과 측정식으로 장애물과 이동 컨트롤러 조립

- `src/{index,core-physics,controllers,controller-authoring,obstacles}.ts`에서 `create move-query`, `create obstacle`, `create/compose obstacle-group` 및 `create/compose controller`를 추가했다. 원판 반지름과 정지·미끄러짐 응답을 교체할 수 있다. `tests/{controller-authoring.test.ts,deck-inputs.mjs,browser-sdk.mjs,schema-contracts.mjs}`와 README, 명령 가이드를 갱신했다.
- 구현 전 4건 실패 후 `node --import tsx --test packages/cli/tests/{controller,controller-authoring,completion-conditions,command-schema}.test.ts` 20/20, 타입 검사, 조건 108개 명령의 부분 입력 8,414개, `npm --prefix packages/cli run test:schemas` 스키마 993개와 허용 1,423/거부 1,298건 통과. 링크 125개와 작성 가이드를 검사했다. 완성한 중첩 IR이 갑판 예제와 일치했고 `stop` 정책으로 바꾸면 (2.75, 2.875)에서 정지했다. 잘못된 반지름, 통로 폭과 교체한 벽의 좌표는 각각 해당 문서로 진단했다.
- `7ecc7f1` 사본에서 엔진 0.2.0 SHA-256 `89a0a9008e823d84179deb23ef467e7e8691e6fb150ef10017400256b92ae6c5`로 `npm --offline --prefix packages/cli run test:browser` 통과. Chrome 159 응답 242개, 가이드 163개(245,572ms), 링크 123개, Web Audio 표본 오차 0이다. 감쇠 전 575개 표본 차이는 별도 인계대로 유지됐다. 이번 이동 기능은 차기 설치본 검사에 포함한다. 다음은 교체와 삭제 이후의 장애물 추출, 원문과 완성을 실제 이동 경로로 검증한다.

## 2026-12-20 KST · H128a · 이동 컨트롤러 배치·첫 접촉·미끄러짐과 원문

- 공개 `everlight-engine/physics`(`d3c4e21`)를 `build.mjs`와 `src/{index,core-physics,controller-plan,controllers}.ts`에 연결했다. `validate/compile/inspect/explain controller`와 `query controller open|cast|move`는 코어의 배치, 최초 충돌과 전체 경로를 호출한다. 문서의 DSL을 `examples/{deck.controller,cross.move}.yaml`로 생성하고 README, 명령 가이드와 `tests/{controller.test.ts,browser-sdk.mjs,schema-contracts.mjs}`에 검사를 추가했다.
- 구현 전 4건 실패. 첫 접촉의 존재 단언을 보완한 뒤 `node --import tsx --test packages/cli/tests/{controller,completion-conditions,command-schema,inspection}.test.ts` 19/19 및 타입 검사, `npm --prefix packages/cli run test:schemas` 스키마 981개와 허용 1,403/거부 1,285건 통과. 가이드와 링크 124개 확인. `scripts/inspect-game.ts`와 스키마·IR·검사 표·이동이 일치했다. 접촉 비율 0.4375와 칸막이 x=3, 최종 중심 (2.75, 4), 두 구간의 길이를 독립 대조했다. 겹침은 요청과 교체된 장애물 원문 둘 다 표시한다.
- 정적 평면 이동만 다룬다. `7ecc7f1` 설치본 확인이 진행 중이며 이번 물리 확장은 다음 설치본에 포함한다. 다음은 좌표와 측정식을 재사용해 장애물 묶음, 이동 요청과 컨트롤러를 작성하고 편집 전후 결과를 검증한다.

## 2026-12-20 KST · H127a · 선택형 오프라인 음향 호스트와 감쇠 시작 시각 인계

- `src/{audio,audio-timeline,core-audio-graph,core}.ts`, `build.mjs`와 `package.json`에 선택형 `@everlight/cli/audio`와 `render soundscape`를 추가했다. 등록한 호스트만 새 오프라인 컨텍스트와 허용한 녹음을 제공한다. `connectAudio`, `runTask`와 `using`으로 시작, 즉시·시간 상수 변경, 감쇠, 최대 65,536프레임의 보고서·PCM, 취소 및 연결 후 호스트 해제를 처리한다. `examples/soundscape.mjs`, SDK 가이드와 README, `tests/{offline-audio.test.ts,browser-audio.mjs,audio-live.mjs,consumer.mjs,schema-contracts.mjs}`를 추가·갱신했다.
- 구현 전 모듈 없음, 구현 후 `node --import tsx --test packages/cli/tests/{offline-audio,audio-graph,audio-input-schema,command-schema,music-mix}.test.ts` 23/23과 타입 검사, CLI 빌드, 링크 123개, `npm --prefix packages/cli run test:schemas` 스키마 971개와 허용 1,366/거부 1,272건 통과. `npm --prefix packages/cli run test:audio-live`에서 내보낸 명령을 다시 읽는 시험과 PCM16의 실제 복호화값을 바로잡고 Chrome 159.0.8154.108에서 재검증했다. 계곡 Ogg 두 녹음의 48kHz 32,768프레임, 2채널 65,536개 표본이 독립 Web Audio 배선과 일치했다. 피크 0.103686191, 과부하 0, 감쇠 뒤 0이다. 녹음이 없거나 나이퀴스트 한계를 넘으면 원문 위치가 일치했다.
- **코어 인계** `npm --prefix packages/cli run test:audio-live -- --strict-fade`가 종료 코드 1이다. `tests/browser-audio.mjs`의 반진폭 루프에서 `start(..., 0.002)`, attack 1ms, `fade(0.015)`, release 3ms를 예약했다. 15ms 이전은 미예약 실행과 같아야 한다. 4ms 표본은 0.1000030562에서 0.0933361799로 바뀌었고 이전 575개 표본 차이(허용 10⁻⁶), 최대 0.319454208이었다. CLI와 공개 엔진 직접 호출, `cancelAndHoldAtTime`을 사용한 독립 배선 간 차이는 0이다. 감쇠 시작점까지 목표 게인을 명시적으로 유지한 배선과의 최대 차이는 0.320009768이다. `AudioPlayback.fade`가 상승 종료 후와 상승 중 모두 예약 시각 전 표본을 보존하는 계약 및 장치 회귀 검사가 필요하다. CLI는 엔진 출력을 보정하지 않는다.
- 패키지 설치본의 Web Audio 검사는 따로 진행한다. 다음은 공개 이동 컨트롤러의 최초 접촉과 미끄러짐을 갑판 예제와 독립 좌표 계산으로 대조한다.

## 2026-12-20 KST · H126f · 긴 선분과 구의 접촉 정밀도 변경 대조

- 코어 `0619090`의 교점 계산 변경 직후 `test:schemas`가 `plate.domain.json`의 접촉 비율에서 실패했다. 기준은 `17/30`, 코어는 `0.5666666666666668`이었다. `tests/{vfx-inputs,schema-contracts,browser-sdk}.mjs`의 공통 비교에서 이 비율만 해당 구간의 이진 부동소수점 한 칸 이내로 확인한다. 종전 기준 데이터, 법선과 점, 출력과 표시의 정확한 비교를 보존했다.
- `tests/action-contact.test.ts`에서 긴 선분이 반지름 합 0.5m의 안팎을 0.0000001m 차이로 지나는 경우를 추가했다. 실제 코어의 명령 영수증과 CLI 결과, 독립적으로 계산한 법선과 구 표면, `query bursts`의 전달을 대조했다. `node --import tsx --test packages/cli/tests/{action-contact,domain-outputs,domain}.test.ts` 13/13. 선택형 접촉 필드가 존재함을 단언한 뒤 타입 검사와 단독 5/5, `npm --prefix packages/cli run test:schemas` 스키마 969개와 허용 1,364/거부 1,266건 통과.
- `613513e` 설치본은 엔진 0.2.0 SHA-256 `7f6765ab454ae6013a27ffae1366d8d7eb37aa855c94c6339c15edc94bb61a69`로 `npm --offline --prefix packages/cli run test:browser` 통과. Chrome 159 응답 237개, 예제 161개(236,865ms), 링크 116개를 확인했다. 갱신된 물리와 선택형 오디오의 설치본 검사는 다음 단위에서 수행한다.

## 2026-12-20 KST · H126e · 실행할 그래프마다 제어 입력 스키마 제공

- `src/audio-graphs.ts`의 `describe audio-graph [--emit schema]`가 현재 계획의 녹음 ID, 슬롯과 이름·단위·경곗값을 반영한 JSON Schema를 반환한다. `tests/{audio-input-schema.test.ts,browser-sdk.mjs,schema-contracts.mjs}`에 명령, 동적 스키마와 Worker 검사를 추가하고 README와 가이드에 사용 예를 실었다.
- 구현 전 3건 실패. `node --import tsx --test packages/cli/tests/{audio-input-schema,audio-graph,command-schema}.test.ts` 14/14, 타입 검사, 가이드와 링크 118개 통과. `npm --prefix packages/cli run test:schemas`는 명령·응답 스키마 966개와 세 그래프의 동적 스키마를 컴파일해 허용 1,364/거부 1,266건 통과. 이 중 57개는 원본 계곡, `constructor`와 `toString`을 쓰는 선언, 제어 없는 선언의 `plan.sample` 결과와 Go 판정을 대조했다.
- 입력의 구조와 숫자 범위만 표현한다. 장치 표본율과 녹음의 유효성은 `connectAudio`에서 확인한다. 다음은 선택형 오프라인 음향 실행 호스트를 연결해 실제 Web Audio에서 재생 시작·값 변경·감쇠·정리 결과를 대조한다.

## 2026-12-20 KST · H126d · 최종 배선에서 부품을 재사용하고 공유 제어 추적하기

- `src/{member-access,music-members,audio-members,audio-graph-authoring,audio-stage,audio-graphs}.ts`에서 악보와 음향 그래프가 같은 `get/export/resolve` 연산으로 코어의 최종 주소를 읽는다. `audio-bus`, `audio-speaker`, `audio-control`과 `export audio-bus --emit stages`를 추가했다. 제어의 첫 선언은 `resolve`에서, 슬롯별 모든 사용처와 시간 상수는 `explain audio-control`에서 본다. `tests/{audio-members.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 README, 명령 가이드 갱신.
- 구현 전 3건 실패. 선택 옵션의 타입 축소를 수정하고 `node --import tsx --test packages/cli/tests/{audio-members,audio-stage,audio-graph,music-members,music-authoring,completion-conditions,command-schema}.test.ts` 29/29, 타입 검사, `npm --prefix packages/cli run test:schemas` 스키마 964개와 허용 1,345/거부 1,213건, 링크 117개 통과. 계곡 그래프를 펼쳐 다시 조립해 입력·처리 단계·출력·표본값을 대조했다. 미사용·삭제와 중첩 교체, 같은 슬롯을 서로 다른 시간 상수로 쓰는 두 위치를 검증했다.
- 설치본 검사는 `613513e`로 별도 진행 중이다. 다음은 그래프별 제어값의 JSON Schema를 공개해 슬롯의 누락·초과·경계와 실제 `plan.sample` 판정이 독립 검사기에서 일치하는지 검증한다.

## 2026-12-20 KST · H126c · 단위가 있는 오디오 제어와 처리 단계

- `src/{audio-stage,core-audio-graph,index}.ts`에서 공개 `audioControlSchema`와 `control`, `gain`, `pan`, `lowpass`, `compileAudioGraphResult`를 사용한다. `create audio-control`과 `create audio-stage`가 작은 단일 경로를 컴파일해 단위와 범위, 시간 정밀도를 검사한다. 별도 음원과 장치는 열지 않는다. `tests/{audio-stage.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 README, 명령 가이드를 보강했다.
- 구현 전 4건 실패. 미사용 테스트 import 두 개를 정리한 뒤 `node --import tsx --test packages/cli/tests/{audio-graph,audio-graph-authoring,audio-graph-review,audio-stage,completion-conditions,command-schema}.test.ts` 26/26과 타입 검사 통과. 조건 102개 명령의 8,212개 부분 입력, `npm --prefix packages/cli run test:schemas` 스키마 944개와 허용 1,313/거부 1,192건, 링크 116개 통과. 가이드에서 제어와 처리 단계를 만들어 중첩 그래프를 조립한 뒤 계곡 IR과 전체 구조가 일치했다.
- 주파수의 장치별 상한은 장치 연결 단계에서 검사한다. 설치본 대조는 별도로 남았다. 다음은 최종 배선에서 버스·스피커·제어 원본을 꺼내고 교체와 다중 참조 뒤에도 올바른 파일 위치와 자동완성 목록을 돌려주는지 확인한다.

## 2026-12-20 KST · H126b · 오디오 버스와 스피커의 작성·교체·제거

- `src/{audio-graph-authoring,core-audio-graph,audio-graphs,index}.ts`에 `create/compose audio-bus`, `create audio-speaker`와 `create/compose audio-graph`를 연결했다. 합성 후 코어가 검사한 IR을 다음 명령에 넘긴다. `tests/{audio-graph-authoring.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 명령 가이드에 작성과 편집 사례를 추가했다.
- 구현 전 4건 실패 후 단독 4/4. 전체 조건 검사에서 배열 인자의 유효한 예시가 없어 1건 실패했다. `--inputs` 스키마에 버스 목록 예시를 넣고 `node --import tsx --test packages/cli/tests/{audio-graph,audio-graph-authoring,completion-conditions,command-schema}.test.ts` 20/20, 조건 100개 명령 8,164개 부분 입력, 타입 검사, `npm --prefix packages/cli run test:schemas` 스키마 940개와 허용 1,305/거부 1,186건 통과. 가이드 파이프에서 미사용 `river`가 스피커 교체 뒤 `wind`, `water` 녹음으로 이어지고 링크 115개가 맞았다.
- 별도 `5b8f7ac` 사본의 `npm --offline --prefix packages/cli run test:browser`는 엔진 0.2.0(SHA-256 `beba5789601884868f60c15ba9e84eeec98b3a05490d816dc213fed76d3595b0`)으로 Chrome 159 응답 227개, 예제 158개(268,474ms), 링크 113개 통과. 이번 그래프와 다른 세션의 `a64515c` 리뷰 통합은 차기 설치 검사에 포함한다. 다음은 범위가 있는 제어와 처리 단계를 만들어 계곡 예제를 재조립한다.

## 2026-12-20 KST · H126a · 오디오 그래프의 배선, 제어 슬롯과 원문

- `src/{core-audio-graph,audio-plan,audio-graphs,index}.ts`에서 `validate/compile/inspect/query/explain audio-graph`를 공개 `compileAudioGraphResult`, `inspectAudioGraph`와 `plan.sample`에 연결했다. `examples/valley.{audioGraph,levels}.yaml`은 코어의 계곡 예제를 DSL로 만들어 저장했다. README와 명령 가이드, `tests/{audio-graph.test.ts,browser-sdk.mjs,schema-contracts.mjs}`도 갱신했다.
- 구현 전 실패 4건, 구현 후 `node --import tsx --test packages/cli/tests/{audio-graph,inspection,command-schema,completion-conditions}.test.ts` 19/19 및 타입 검사, `npm --prefix packages/cli run test:schemas` 930개 컴파일, 허용 1,290/거부 1,174건 통과. 가이드 재현과 링크 114개도 확인했다. `scripts/inspect-game.ts`의 스키마·IR·요약·제어 슬롯·검사 표와 대조했다. 형식이 다른 값, 누락, 경계 초과는 입력 파일의 해당 위치로 전달하고 배선 자체의 오류는 보조 입력을 읽기 전에 처리한다.
- 이 명령들은 오디오 장치를 열지 않는다. 다른 세션에서 개발 중인 `src/core.ts`·`src/review.ts`와 리뷰 검사는 별도 소유다. 새 그래프의 설치판 검사는 추후 실행한다. 다음은 음원·버스·스피커를 만들고 교체와 삭제 후 도달 가능한 입력만 남는지 검증한다.

## 2026-12-20 KST · H125b · 두 표본율의 현장 녹음과 독립 기준 대조

- `tests/audio-mix.mjs`, `package.json`, README에 `npm --prefix packages/cli run test:mix`를 추가했다. 저장소 바람·물 녹음에서 2.5초를 사용한다. CLI 프로세스로 음원, 경로, 악보, 실게임 출력과 사운드트랙을 만들고 서로 다른 크기의 블록을 `mix soundtrack`에 보낸다. 도중에 같은 신호를 반복한 출력 3건에서 전환은 2건이다. 디코딩과 기준 출력 계산, 측정은 테스트에서만 FFmpeg 8.0.1을 쓴다.
- 두 차례 통과했다. 스테레오 44.1kHz 110,250프레임, 48kHz 120,000프레임을 각각 여섯 블록에 걸쳐 독립적인 `afade`와 `amix` 결과에 대조했다. 최대 샘플 오차는 2.981×10⁻⁸ 이하, 상대 RMS 오차는 3.333×10⁻⁸ 이하다. 100ms 창 50개의 `astats` 대비 최대 편차는 5×10⁻⁷dB 미만이다. 각 최종 음량을 ECS 재생과 비교했다. 두 번째 실행에서는 32비트 부동소수점 WAV를 다시 디코딩해 원본 혼합 데이터와 바이트 단위로 대조했다. `artifacts/cli/audio-mix.json`에서 파일 위치와 수치를 확인한다.
- 이 검사는 실제 장치의 실시간 재생을 포함하지 않는다. `5b8f7ac` 설치 검사는 별도 진행 중이다. 다음은 공개 `compileAudioGraphResult`와 `inspectAudioGraph`를 연결하고 계곡 예제의 배선 순서, 제어값과 원문 오류를 기준 검사기와 대조한다.

## 2026-12-20 KST · H125a · 사운드트랙의 절대 프레임 PCM 혼합

- `src/{music-mix,core-audio,soundtracks}.ts`와 `examples/watch.sources.yaml`을 추가·변경했다. `mix soundtrack -f examples/watch.soundtrack.json --sources examples/watch.sources.yaml --start 6 --emit pcm --pass-through`는 같은 구간의 입력 블록을 `mixInto`에 넘긴다. 음소거된 원본도 Float32 변환 전에 검사한다. 누락은 악보의 정의, 형식 충돌은 음원 파일, 과부하는 출력 채널·프레임으로 보고한다. README와 가이드, `tests/{music-mix.test.ts,browser-sdk.mjs,schema-contracts.mjs}`를 갱신했다.
- 새 4건이 구현 전 실패했다. 계측 입력의 공용체를 잘못 좁힌 테스트의 타입 오류를 고친 뒤 `node --import tsx --test packages/cli/tests/{music-mix,pcm,soundtrack,soundtrack-authoring,command-schema,completion-conditions}.test.ts` 28/28, 65,536/65,537프레임과 `constructor` 음원을 추가해 `music-mix.test.ts` 5/5 및 전용 타입 검사 통과. 44.1kHz 비순차 구간, 세 과부하 정책과 RMS 재생도 대조했다. `npm --prefix packages/cli run test:schemas` 920개 컴파일, 허용 1,261/거부 1,161건, 예제 실행과 링크 113개 통과.
- `4cf4e2f` 시점 파일을 분리 복사해 `npm --prefix packages/cli run check`, `npm --prefix packages/cli test` 705/705 통과(814.47초, 월드 11개·경로 33개·북마크 61개). 그 이후 변경의 전체 회귀는 다음 사본에서 확인한다. 다음은 CLI로 혼합한 실제 녹음을 FFmpeg와 샘플별로 대조하고 새 명령을 설치판의 Worker와 비교하는 작업이다.

## 2026-12-20 KST · H124h · 순서가 있는 편집의 진단 경로 공유

- `src/ordered-parts.ts`의 `orderedEditor`에 생성, 추가, 교체, 삭제와 입력별 진단 매핑을 모았다. `src/{music-authoring,vfx-authoring,inspection-authoring,schema-authoring}.ts`는 각 도메인의 공개 생성자·컴파일러와 교체 필드를 제공한다. 명령에서 지시한 삭제에 실제 파일 범위를 만들어 붙이지 않는다. 파일을 읽는 시점과 도메인별 원본 검증 순서를 유지했다.
- `node --import tsx --test --test-concurrency=2 packages/cli/tests/{music-authoring,music-members,music,vfx-authoring,schema-authoring,inspection-authoring,completion,command-schema,completion-conditions}.test.ts` 36/36과 전용 타입 검사 통과. 조건 있는 명령 96개의 부분 인자 조합 8,140개를 검사했다. 프로토콜과 사용법에는 변경이 없다. 직전 분리 사본의 전수 검사는 계속 진행 중이다.
- 다음은 `mix soundtrack`의 음원별 PCM 입력 검증, 과부하 정책과 직접 호출 비교를 마치고 기존 계측기에 연결한다. PCM 검사 파일의 첫 타입 오류는 별도 작업에서 수정 중이다.

## 2026-12-20 KST · H124g · 활성 음악 선언 가져오기와 원문 찾기

- `src/{music-members,music-authoring,music,completion,registry}.ts`, `tests/{music-members.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 명령 가이드를 갱신했다. `get/export/resolve music-stem`과 `music-route`는 코어 계획에 남은 원문 경로에서 실제 선언 또는 위치를 추출한다. `compose music --scope route --remove`는 활성 경로만 제안한다.
- `node --import tsx --test packages/cli/tests/music-members.test.ts` 신규 2건 구현 전 실패, 구현 후 2/2와 타입 검사 통과. 삭제한 이름 제외, 교체 전후 위치 구분, 빈 목록, 추출한 음원과 규칙으로 조립한 악보의 전체 전환 목록과 비순차 시각 7개의 재생 결과를 원본과 대조했다. 가이드 예제와 링크 112개, `npm --prefix packages/cli run test:schemas` 918개 컴파일, 허용 1,252/거부 1,156건 통과. 설치판의 새 Worker 요청은 후속 검사 대상이다.
- 다음은 음악·효과·검사 표·형식 모음의 순서 있는 추가와 명시적 교체/삭제에서 진단 위치 처리의 중복을 제거하고 네 영역의 기존 검사를 함께 실행한다.

## 2026-12-20 KST · H124f · 음악 선언과 범위별 편집

- `src/{core-audio,index,music,music-plan,music-authoring,ordered-parts}.ts`, `tests/{music-authoring.test.ts,schema-contracts.mjs,browser-sdk.mjs}`, README와 명령 가이드에 `create music-stem`, `create music-route`, `create/compose music`을 추가했다. 코어의 재귀 스키마에서 실제 음원·경로·전환 형식을 가져온다. 단독 경로의 시간도 대상 음원을 포함한 최소 선언으로 컴파일하며, 최종 악보에서 참조를 다시 연결한다.
- `node --import tsx --test packages/cli/tests/music-authoring.test.ts` 구현 전 4건 실패, 구현 후 4/4 통과. 타입 검사, 가이드의 항구 악보 전체 조립과 링크 111개, `npm --prefix packages/cli run test:schemas` 906개 컴파일, 허용 1,234/거부 1,142건 통과. 동명의 음원과 경로를 개별 삭제하고 잘못된 참조, 시간 정밀도, 33번째 음원, 중첩과 교체 경로, 파일 권한 및 원본 보존을 검사했다. 신규 Worker 요청은 후속 설치 검사에서 확인한다.
- 다음은 활성 음원과 경로를 원본 위치에서 재사용 가능한 선언으로 추출하고, 다시 조립한 악보의 재생 결과를 대조한다. `4cf4e2f`의 전체 검사도 분리 사본에서 진행 중이다.

## 2026-12-20 KST · H124e · 행동 한 건과 도메인 전체의 출력 분리

- `src/{domains,program,outputs}.ts`에서 `simulate action --emit outputs`는 코어 영수증을, `simulate domain` 및 `replay domain --emit outputs`는 관찰기를 사용한다. 전체 시뮬레이션에서 기록이 누락되면 배열 전달을 차단한다. `--trace`는 보고서와 함께 쓸 때만 받는다. `tests/{domain-outputs.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 명령 가이드를 갱신했다.
- 구현 전 신규 3건 실패, 구현 후 `node --import tsx --test packages/cli/tests/{outputs,domain,domain-outputs,action-contact,command-schema,completion-conditions}.test.ts` 28/28, 타입 검사, 예제 실행, 링크 110개 통과. `npm --prefix packages/cli run test:schemas` 898개 컴파일, 허용 1,222/거부 1,132건. 같은 틱의 독립된 명중, 일정 중단, 타이머 출력 4,097건 이후 행동의 온전한 결과를 대조했다.
- `d9ad395` 별도 설치본과 엔진 0.2.0(`938e79b8`)의 `test:browser`에서 Chrome 응답 211건, 링크 108개, 예제 153개 통과. H124d~e의 새 네 요청은 다음 설치 검사에 포함한다. 다음은 `port.music.yaml`의 음원과 경로를 공개 합성 API로 만들고 중첩 편집의 범위를 검사한다.

## 2026-12-20 KST · H124d · 게임과 스냅샷에서 확정 출력 수집

- `src/{outputs,program,index}.ts`에 `get outputs [entity]`를 등록했다. 공개 재생과 복원 경로의 `onEmit`을 그대로 읽는다. 관찰 중 한 건이라도 생략하면 `output.incomplete`와 중단 보고를 돌려준다. `examples/watch.{game,replay}.json`, `tests/{outputs.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 가이드에 실제 망루 게임과 음악 연결 예제를 추가했다.
- 새 검사 4건 모두 구현 전 실패했다. Scout 단독 선언에 없는 Guide를 검사한 예제를 두 발신자가 있는 실제 게임으로 고쳤다. `node --import tsx --test packages/cli/tests/{outputs,checkpoint,service,command-schema,soundtrack-authoring,completion-conditions}.test.ts` 29/29, 타입 검사, 예제 실행과 링크 109개 통과. `npm --prefix packages/cli run test:schemas` 898개, 허용 1,216건/거부 1,131건 통과. 설치판의 신규 명령은 후속 검사 대상이다.
- 같은 시각 순서, 취소된 경보와 이전 확정 출력 분리, 4,096건 경계, 실행 권한, 스냅샷 이후 구간과 필터를 대조했다. `get outputs Watch -f examples/watch.game.json --replay examples/watch.replay.json --at 1.5s --pass-through`를 `create soundtrack`으로 넘기면 `watch.soundtrack.json`과 같다. 다음은 도메인 행동 한 건의 확정 출력만 독립적으로 전달해 같은 시각의 타이머와 구분하는 검사다.

## 2026-12-20 KST · H123d · 편집 요청별 프로젝트 스키마

- `src/review.ts`에서 `complete source`와 `diagnose source`의 `--schemas`를 코어 `languageTools({schemas})`에 연결했다. 요청마다 스키마와 텍스트를 한 번씩 읽고 캐시를 폐기한다. `resolve source`의 정의 탐색은 문서 자체에 대한 연산으로 유지했다. `tests/{schema-language.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 README, 명령 가이드를 갱신했다.
- `node --import tsx --test packages/cli/tests/{schema-language,language,document-types,schema-sets,command-schema,completion-conditions}.test.ts` 25/25(새 옵션은 구현 전 2건 실패), 타입 검사, 예제 실행과 링크 108개 통과. 두 프로젝트의 동시 요청, 자체 참조 1회 읽기, ID 교체 후 제거 위치, JSON/YAML, 표준 입력 충돌과 오류 파일을 검증했다. `npm --prefix packages/cli run test:schemas` 896개 컴파일, 허용 1,213/거부 1,127건. 설치판 Worker의 추가 2건은 다음 설치 검사에서 확인한다.
- **코어 연동 요청**. CLI 예제 폴더를 복사하고 `printf '{}' > dusk.arrangement.json`을 실행한다. `everlight complete source -f dusk.arrangement.json --offset 1 --schemas examples/harbor.schemaSet.yaml --json`은 음악 필드 `kind/version/id/parts`를 제안한다. 같은 입력의 `everlight diagnose source -f dusk.arrangement.json --schemas examples/harbor.schemaSet.yaml --json`은 `version/entities/systems`를 보고한다. `everlight validate document-type -f examples/harbor.schemaSet.yaml --input dusk.arrangement.json --json`과 같이 음악 필드를 기대한다. `languageTools.diagnostics`가 연결 검증을 위임하는 `reviewer.validate`에도 모음이 선택한 형식을 유지하는 공개 계약이 필요하다. CLI는 현재 원 응답을 전달한다.
- 다음은 게임 재생에서 실제로 커밋된 출력만 추출해 악보에 전달하고 실패한 트랜잭션의 출력이 유출되지 않는지 검사한다.

## 2026-12-20 KST · H124c · 게임 출력으로 사운드트랙 만들기와 과거 분기

- `src/{soundtrack-authoring,soundtracks,core-audio,ordered-parts,vfx-sequence-authoring}.ts`, `tests/{soundtrack-authoring.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 명령 가이드에 `create/compose/branch soundtrack`을 추가했다. `--with`로 받은 출력 순서와 같은 시각의 순서를 그대로 코어에 전달한다. `--music`으로 원본 출력을 새 악보에서 재사용하고, `branch --at`은 해당 시각까지 남긴 뒤 새 출력을 검증한다. 시각을 반올림하거나 과거를 덮어쓰지 않는다.
- 구현 전 새 테스트 4건 실패, 구현 후 `node --import tsx --test packages/cli/tests/{music,soundtrack,soundtrack-authoring,vfx-sequence,vfx-sequence-authoring,command-schema,completion-conditions}.test.ts` 30/30, CLI 타입 검사와 가이드 실행, 링크 107개, `npm --prefix packages/cli run test:schemas` 896개 컴파일, 허용 1,209건/거부 1,127건 통과. 4,096건 보존 후 추가 거부와 잘라낸 뒤 허용, 역순·정밀도 오류 위치, 망루 출력의 항구 악보 재생을 검사했다.
- 직전 `39d89fd` 아카이브를 엔진 0.2.0(`0cf6cdb6`)으로 오프라인 설치해 `test:browser`에서 Chrome 응답 206건, 예제 151개, 링크 106개를 검증했다. 이번 새 명령도 후속 설치 검증에 포함한다. 다음은 편집 요청에 프로젝트 스키마 적용과 실제 게임 출력 추출이다.

## 2026-12-20 KST · H124b · 출력 전환을 따라 재생 기록의 게인 읽기

- `packages/cli/src/{core-audio,index,music-plan,soundtracks,presentation-time,vfx-plan}.ts`, `examples/watch.soundtrack.json`, `tests/{soundtrack.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 [망루 예제](../../../packages/cli/guides/commands.ko.md#경보가-전환을-가로챈-시각-읽기). `validate|compile|inspect|query soundtrack`과 `--emit music|outputs|transitions`, 검사 패널을 연결했다. `inspect`는 기준 검사기처럼 0 이상만 받는다. `query`는 코어 `read`의 음수 시각도 지원한다. 입자와 음악에서 기간 해석을 공유하고 틱 반올림은 코어에 맡긴다.
- 사전 4건 실패(예제 미생성 포함). 전용 tsc, `node --import tsx --test packages/cli/tests/{music,music-review,soundtrack,vfx,vfx-sequence,vfx-sequence-authoring,command-schema,completion-conditions}.test.ts` 31건, `npm --prefix packages/cli run test:schemas` 890개 컴파일·1,200건 승인·1,119건 거부. 안내서 새 예제와 링크 106개 통과. 실제 게임에서 취소한 경보가 빠진 출력 3건, 1.5초 게인 0.5/0.5/√0.5, 발신자 필터와 반복·동시 전환, 24시간을 넘긴 재생 위치, 정밀도·순서·중첩 오류를 코어와 대조했다.
- `77c2c3e` 아카이브로 `EVERLIGHT_ENGINE_TARBALL=artifacts/cli/phase-h123-parts.0.2.0.tgz npm --offline --no-update-notifier --prefix packages/cli run test:browser` 통과. Worker 200응답·예제 149개·링크 104개, 설치본 Scout 요청과 속도 3.2/4 일치. 음악 설치 검사는 새 `music-iso` 배포본으로 따로 진행한다. `--schemas` 편집기 패치는 격리한 `1d522b4`에서 tsc와 언어 테스트 6건을 통과했고 공통 파일 편집이 끝나면 적용할 예정이다. 다음 독립 기능은 같은 시각까지 포함해 출력 기록을 분기하는 것이다.

## 2026-12-20 KST · H124a · 적응형 음악의 음원 순서, 발신자와 전환 편집

- `packages/cli/src/{core-audio,index,music,music-plan}.ts`와 `build.mjs`, `examples/port.music.yaml`, `tests/{music.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 [항구 예제](../../../packages/cli/guides/commands.ko.md#게임-출력에-반응하는-음악-살펴보기). 공개 `everlight-engine/audio`의 `compileMusicResult`와 `inspectMusic`으로 `validate|compile|inspect|explain music`을 연결했다. 중첩한 선언의 활성 음원 순서, 발신자·대상·기간과 편집 전후 주소를 반환한다.
- 사전 3건 실패(예제 미생성 포함). 전용 tsc와 `node --import tsx --test packages/cli/tests/{music,inspection,completion-conditions,command-schema}.test.ts` 18건, `npm --prefix packages/cli run test:schemas` 882개 컴파일·1,182건 승인·1,108건 거부. 새 예제와 링크 105개 통과. `Watch` 발신자, 5초에서 3초로 교체한 `clear` 규칙과 같은 이름의 음원·규칙 분리, 정밀도와 용량 오류의 원문 위치 및 패널을 실제 코어·기준 검사기와 대조했다.
- `77c2c3e` 설치본 검사는 진행 중이다. 코어 세션의 `477786a`가 `src/{core,locations,review}.ts`와 `tests/music-review.test.ts`를 따로 커밋했다. 이 변경을 유지한다. 다음은 모음별 원문 자동완성·진단과 중첩한 교체 직전의 정의 이동을 확인하고, 재생 기록에서 출력 전환이 겹치는 시각의 게인을 검증한다.

## 2026-12-20 KST · H123c 보완 · 클린 체크아웃과 설치 패키지에 Scout 명령 예제 포함

- `b21fa54`의 `git archive` 사본에서 `test:browser`가 Worker 시작 직전 `ENOENT`로 실패했다. 같은 사본에서 `node --import tsx --test --test-name-pattern 'argv, JSON file' packages/cli/tests/requests.test.ts`로 재현했다. 이 체크아웃에만 있는 `docs/features/verb-first-cli/inspect-scout.command.json`을 테스트가 직접 읽기 때문이었다. 그 파일을 변경하거나 스테이징하지 않고 동일한 `packages/cli/examples/inspect-scout.command.json`을 배포한다.
- `packages/cli/tests/{requests,request-locations,service,writer,command-schema}.test.ts`, `tests/{browser-sdk,consumer,schema-contracts}.mjs`와 [명령 예제](../../../packages/cli/guides/commands.ko.md#명령-파일과-오류)를 고쳤다. 원본이 있는 체크아웃에서는 두 요청 데이터와 직접 실행 결과를 모두 비교한다. 브라우저 검사는 임시 npm 설치 경로에서 예제를 읽는다.
- 원본과 `cmp` 일치. 현재 작업 트리와 `3c82f5d` 아카이브에 이 변경만 복사한 사본에서 전용 tsc와 `node --import tsx --test packages/cli/tests/{command-schema,request-locations,requests,service,writer}.test.ts` 각각 22건 통과. 제안서가 없는 사본에서 `npm --offline --prefix packages/cli run test:schemas` 874개 컴파일·1,162건 승인·1,098건 거부. 새 예제도 통과했다. 다음은 커밋 사본으로 설치·Worker 검사를 다시 실행하고 음악의 활성 경로와 대체 이전 위치를 대조하는 것이다.

## 2026-12-20 KST · H123c · 최종 문서 형식의 원문 위치와 독립 구조 검사

- `packages/cli/src/schema-sets.ts`, `tests/{document-types.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 [원문·구조 예제](../../../packages/cli/guides/commands.ko.md#최종-정의를-찾아-파일-구조-확인하기). `resolve document-type`은 `SchemaPlan.entries`가 가리키는 최종 참조의 정확한 범위를 찾는다. `validate document-type [id] --input 문서 [-f 모음]`은 명시 ID 또는 `plan.match`로 선택한 `plan.validator`를 호출하고 `--pass-through`에서 입력 선언을 보존한다. 실제 링크 검사는 대상 리소스의 `validate`가 수행한다.
- 사전 3건 실패. 전용 tsc, `node --import tsx --test packages/cli/tests/{document-types,schema-authoring,schema-sets,completion-conditions,command-schema}.test.ts` 22건, `npm --prefix packages/cli run test:schemas` 874개 컴파일·1,162건 승인·1,098건 거부. 안내서 예제와 링크 104개 통과. JSON·YAML 원문, 태그와 파일명 우선순위, 명시 ID를 모르는 경우 본문 읽기 차단, 두 표준 입력 충돌과 선언에 등록되지 않은 검증기 키의 링크 실패를 확인했다.
- `26eda90` 사본의 `npm --offline --no-update-notifier --prefix packages/cli run check`와 같은 접두사의 `test` 672건 전부 통과(550.24초). 이전 15초 제한을 그대로 둔 상태다. `b21fa54`는 `git archive`로 격리하여 `EVERLIGHT_ENGINE_TARBALL=artifacts/cli/phase-h123-parts.0.2.0.tgz npm --offline --no-update-notifier --prefix packages/cli run test:browser` 실행 중이다. 다른 세션이 변경 중인 `src/{core,locations,review}.ts`와 `tests/music-review.test.ts`는 커밋에서 제외한다. 다음은 프로젝트별 자동완성·진단과 교체 전 정의 이동이다. 해당 공통 파일 작업이 계속될 동안 `everlight-engine/audio`의 음악 및 전환 조회를 병행한다.

## 2026-12-20 KST · H123b · 표준 모음에서 별칭을 만들고 검증기 교체

- `packages/cli/src/{core-schemas,schema-sets,schema-authoring}.ts`, `tests/{schema-authoring.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 [별칭 편집 예제](../../../packages/cli/guides/commands.ko.md#표준-모음에서-프로젝트용-별칭-만들기). `create document-type`, `create schema-set --base standard`, `compose schema-set --with|--replace|--remove`, `export document-type --emit reference`를 공개 참조·모음 빌더와 `standardSchemas.link`에 연결했다. 기존 참조를 교체·삭제해 복구할 수 있도록 전체 변경을 조립한 뒤 링크한다.
- 사전 3건 실패. 미사용 테스트 import를 고친 뒤 전용 tsc, `node --import tsx --test packages/cli/tests/{schema-authoring,schema-sets,completion-conditions,command-schema}.test.ts` 18건, `npm --prefix packages/cli run test:schemas` 870개 컴파일·1,154건 승인·1,092건 거부. 코어 Deck 예제와 같은 IR, 편집 후 활성 참조, 중첩 순서, 잘못된 태그와 교체 파일의 위치, 원문 불변, 요청 거부와 완성 후보를 검증했다. 새 예제와 링크 103개 통과.
- `26eda90` 전체 검사와 새 설치 검사 결과는 다음 기록에서 갱신한다. `101240b`의 `languageTools`를 확인했다. 다음은 파일명에 따른 자동완성·진단에 모음을 지정하고, 이름 탐색에서 교체·제거 직전의 정의로 이동하는지 원문 범위를 대조하는 것이다.

## 2026-12-20 KST · H123a · 엔진의 표준 문서 모음과 프로젝트별 검증기 선택

- `packages/cli/src/{core-schemas,schema-sets,index}.ts`, `build.mjs`, `examples/harbor.schemaSet.yaml`, `tests/{schema-sets.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 [문서 형식 안내서](../../../packages/cli/guides/commands.ko.md#파일명과-문서-종류로-검증기-찾기). `get schema`의 CLI 계약을 유지하며 공개 `everlight-engine/schemas`로 `validate|compile|inspect|explain schema-set`, `get|query|export document-type`을 연결했다. 기본 모음이나 파일명 힌트만 조회할 때는 파일을 열지 않는다.
- 사전 3건 실패. 전용 tsc와 `node --import tsx --test packages/cli/tests/{schema-sets,completion-conditions,command-schema}.test.ts` 15건, `npm --prefix packages/cli run test:schemas` 864개 컴파일·1,143건 승인·1,084건 거부, 새 예제와 링크 102개 통과. 표준 49종의 JSON Schema를 SDK와 엔진으로 전수 대조했다. 사용자 모음과 별칭, 태그 우선순위, 빈 결과, 삭제·교체 전후 원문 범위와 오류, 파일 권한, 검사기 패널을 확인했다.
- `parts-isolated`의 원문 중 `schemas`와 `language`는 검사 당시 실제 소스와 일치했다. 설치용 사본 `artifacts/cli/phase-h123-parts.0.2.0.tgz`를 보존했다. 설치 검사와 `26eda90` 전체 검사는 결과 확인 전이다. 다음은 `create document-type` 및 `create|compose schema-set`으로 표준 모음에서 항목을 제거하고 별칭을 추가한 결과를 엔진 DSL과 대조하는 것이다.

## 2026-12-20 KST · H122c · 한 명령의 접촉과 확정 출력만 발생 기록에 연결

- `packages/cli/src/{domains,sessions,core-vfx,vfx-sequence-authoring}.ts`, `examples/plate.domain.json`, `tests/{action-contact.test.ts,vfx-inputs.mjs,schema-contracts.mjs,browser-sdk.mjs}`, README와 [명중 예제](../../../packages/cli/guides/commands.ko.md#명중한-지점에-불꽃-남기기). `simulate action`은 일회성 도메인에서 `act`의 성공 결과를 `action-receipt`로 반환한다. `query bursts`는 엔진 `onContact`로 대상과 이름이 맞는 출력만 기록한다. 이전과 같은 틱에 온 입력까지 포함한 `simulate domain`의 출력 3건 중 해당 명령의 1건만 전달했고 `physics.miss`일 때 표준 출력은 비었다.
- 사전 4건 실패. JSON 파일 경로에 YAML을 주던 SDK 테스트와 중복 객체가 만든 YAML 별칭, 오류 위치와 종료 코드 기대값을 고쳤다. 전용 tsc, `node --import tsx --test packages/cli/tests/{action-contact,domain,vfx-sequence,vfx-sequence-authoring,completion-conditions,command-schema}.test.ts` 28건, `npm --prefix packages/cli run test:schemas` 850개 컴파일·1,122건 승인·1,068건 거부, 새 예제와 링크 101개 통과. 권한 거부, 32비트 시드 순환, 똑같은 시각의 재생, 접촉점 [0,0,7]과 450ms 프레임을 대조했다.
- `1b092d4` 설치본의 `test:browser`는 Worker 175개 응답·안내서 142개 예제·98개 링크 통과. 당시 전체 검사는 661건 중 660건 통과, 1건이 자식 프로세스의 15초 제한을 넘어 `ETIMEDOUT`이었다. 같은 사본에서 해당 사례 단독 재실행은 통과했다. 시간 제한을 바꾸지 않고 이번 변경 이후 전체 재검사와 설치 검사를 나눠 실행한다.
- 코어 `6dca407`의 공개 `everlight-engine/schemas`가 확인됐다. 다음은 표준 문서 선택표 및 별칭·교체·제거를 실제 패키지 검사기와 대조하고, 새 모음을 CLI의 원문 진단에 연결하는 것이다.

## 2026-12-20 KST · H122b · 발생 기록 생성·교체·분기와 원문 보존

- `packages/cli/src/{core-vfx,index,vfx-plan,vfx-sequences,vfx-sequence-authoring}.ts`, `tests/{vfx-sequence-authoring.test.ts,vfx-inputs.mjs,schema-contracts.mjs,browser-sdk.mjs}`, README와 명령 안내서. `create burst`, `get bursts`, `export burst 0 --emit input`, `compile vfx-sequence --emit effect`, `create|compose|branch vfx-sequence`를 연결했다. `plan.branch`가 남긴 길이를 사용해 같은 틱을 포함한 분기와 입력 파일의 실제 위치를 보존한다. `--effect`와 `--with`를 함께 지정할 수 있다.
- 사전 4건 실패. 전용 tsc와 `node --import tsx --test packages/cli/tests/{vfx-sequence-authoring,vfx-sequence,completion-conditions,command-schema}.test.ts` 19건 통과. 추출·재조립, 분기 전후 동시 슬롯 36→24, 역전·과거 입력과 중첩된 오류 위치·원본 불변, `--read-only`, 입력 충돌을 확인했다. `npm --prefix packages/cli run test:schemas` 846개 컴파일·1,116건 승인·1,062건 거부. 예제와 링크 100개 통과.
- `1b092d4`의 전체·설치 검사는 진행 중이다. 다음은 도메인의 원본 명령 결과를 그대로 넘겨 `onContact`가 성공한 표적의 출력만 선택하는지, 시드 순환과 헛맞힌 경우까지 직접 대조하는 것이다.

## 2026-12-20 KST · H122a · 겹친 입자 기록을 원하는 시각에서 읽기

- `packages/cli/src/{core-vfx,index,vfx,vfx-plan,vfx-sequences}.ts`, `examples/ricochet.vfx-sequence.json`, `tests/{vfx-sequence.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 안내서. `validate|compile|inspect|query vfx-sequence`가 `compileVfxSequenceResult`와 `plan.read`를 사용한다. [코어 예제](../../guides/presentation/vfx.ko.md#여러-충격을-같은-기록에서-탐색하기)를 공개 API로 생성했다. `--inspector`는 기록 요약에 적용한다.
- 사전 3건 실패. 전용 tsc와 `node --import tsx --test packages/cli/tests/{vfx-sequence,vfx,command-schema,completion-conditions}.test.ts` 19건, `npm --prefix packages/cli run test:schemas` 834개 컴파일·1,090건 승인·1,047건 거부. 안내서와 링크 99개 통과. 500ms의 두 프레임, 600ms의 슬롯 재사용, 같은 틱의 순서와 공백, 하루를 넘긴 재생, 시간 역전·정밀도·겹침·중첩 원문 오류를 검사기·SDK·CLI로 대조했다.
- `1b092d4` 사본의 설치 검사는 진행 중이다. 전체 테스트의 `absolute-time.test.ts` 첫 사례가 실패했으나 같은 사본에서 `node --import tsx --test --test-name-pattern 'advance to distinct adjacent' packages/cli/tests/absolute-time.test.ts`는 통과했다. 전체 종료 로그로 최초 실패 원인을 확인한다. 다음은 발생 기록을 생성하고 같은 시각을 포함해 분기한 결과를 코어 `plan.branch`와 대조한다.

## 2026-12-20 KST · H121e · 물리량과 키프레임에서 방출·외형·시각 조립

- `packages/cli/src/{core-vfx,index,vfx-authoring,vfx-layers,vfx-particles}.ts`, `tests/{vfx-particles.test.ts,vfx-inputs.mjs,browser-sdk.mjs,schema-contracts.mjs}`, README와 명령 안내서. `create vfx-motion spray|stationary`, `create vfx-appearance`, `create vfx-layer --motion … --appearance …`, `compose vfx-layer --after … --delay …`. 독립 조각은 엔진의 정지 동작 또는 기본 외형과 한 레이어로 컴파일해 검사한다. 레이어 간 의존 관계는 실제 효과를 조립할 때 해석한다.
- 사전 4건 실패. `--delay`에서 생긴 값이 원문의 배열로 잘못 연결되던 문제를 별도 확인·수정했다. 전용 tsc 및 `node --import tsx --test packages/cli/tests/{vfx-particles,vfx-layers,vfx-authoring,vfx,emissions,completion-conditions,command-schema}.test.ts` 31건 통과. 물리량과 두 트랙에서 다시 만든 효과와 `examples/spray.vfx.yaml`의 IR, 250·500·510·830ms 프레임 일치. 단위·각도·범위·재생 방식과 지연 정밀도 오류의 원문 위치도 검사했다. `npm --prefix packages/cli run test:schemas` 826개 컴파일·1,074건 승인·1,037건 거부. 예제와 링크 98개 통과.
- 설치 확인용 `music-pcm-isolated` 배포본과 `9f9a86c`의 VFX·오디오 소스가 일치했다. `EVERLIGHT_ENGINE_TARBALL=artifacts/cli/phase-h121-music-pcm.0.2.0.tgz npm --offline --no-update-notifier --prefix packages/cli run test:browser`와 전체 검사 결과는 다음 기록에 남긴다. 다음 기능은 겹쳐 발생한 효과를 시각별로 조회하고 종료·공백·동시 시각의 결과를 검사기와 대조하는 것이다.

## 2026-12-20 KST · H121d · 충격 효과 조립과 레이어 교체

- `packages/cli/src/{core-vfx,vfx,vfx-authoring,vfx-layers,inspection-authoring,ordered-parts}.ts`, `tests/{vfx-authoring.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 안내서. `create vfx <ID> --base impact`, `create vfx-layer <ID> --preset sparks --count 6` 및 `compose vfx`의 `--with`·`--replace`·`--remove`. 파일 입력과 조각 배열을 먼저 결합한 뒤 `vfxResult`와 `compileVfxResult`로 검사한다. 지운 대상을 참조하는 이전 선언의 오류와 교체 파일의 오류를 분리했다.
- 사전 4건 실패. 프리셋의 방출 방식과 엔진의 읽기 전용 배열에 맞춰 타입을 수정했다. 전용 tsc와 `node --import tsx --test packages/cli/tests/{vfx-authoring,vfx-layers,vfx,inspection-authoring,completion-conditions,command-schema}.test.ts` 27건, `npm --prefix packages/cli run test:schemas` 820개 컴파일·1,061건 승인·1,028건 거부. 예제 및 링크 97개 통과. [금속 예제](../../guides/presentation/vfx.ko.md#기본-효과에서-필요한-부분-바꾸기)의 선언과 100ms 입자 6+1+1을 코어의 직접 실행과 대조했다. 입력 원문 보존·전방 참조·조건 및 권한 거부도 확인했다.
- 설치본 검사는 새 레이어 작성 기능과 묶어서 실행한다. 다음은 실제 물리량과 키프레임 트랙을 이용해 물방울·파문을 처음부터 만들고 예제와 동일한 IR·프레임을 얻는 것이다.

## 2026-12-20 KST · H121c · 활성 레이어·교체 이력·애니메이션 곡선 내보내기

- `packages/cli/src/{declaration-edits,index,inspection,inspection-authoring,vfx,vfx-contracts,vfx-layers}.ts`, `tests/{vfx-layers.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 명령 안내서. `get vfx-layers`·`export vfx-layer`는 컴파일러가 결정한 활성 경로를 읽는다. `explain vfx`는 편집 연산, 직전 정의와 최종 레이어 각각의 범위를 반환한다. 검사 도구와 선언 경로 탐색 및 원문 위치 계산을 공유한다.
- 사전 3건 실패. 전용 tsc, `node --import tsx --test packages/cli/tests/{inspection,inspection-authoring,vfx-layers,vfx,command-schema}.test.ts` 21건 통과. 삭제 뒤 재추가, 중첩 교체, JSON과 BOM·CRLF가 있는 YAML의 위치, 활성 ID 자동 완성과 `export vfx-layer water --emit radius` → `query track`의 250ms 값 0.08m를 확인했다. `npm --prefix packages/cli run test:schemas` 814개 컴파일·1,042건 승인·1,020건 거부. 예제와 링크 96개 통과.
- `3927caa` 사본의 `test:browser`가 `vfx-ui-isolated` 패키지(SHA-256 `b11fc2254e2f4c2fcdbc229794c829fb02cf99fd1df8ec1aec6cad753ad8c600`)로 통과했다. Chrome 159 응답 162건, 명령 135개·SDK 3개, 링크 94개. 이후 두 단위의 Worker 검사는 대기 중이다. 다음은 엔진 충격 효과를 합성하고 메탈 예제의 활성 입자 수와 원문 진단을 직접 대조한다.

## 2026-12-20 KST · H121b · 지면 질의를 입자 발생 지점으로 연결

- `packages/cli/src/{core-vfx,emissions,vfx,vfx-plan,index}.ts`, `tests/{emissions.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 명령 안내서. `create emission`은 좌표 벡터 또는 `query surface --pass-through` 결과를 받아 코어 `emission`에 전달한다. `compose`는 지점·시드를 독립 교체하고 `validate`·`inspect`는 빈 효과의 실제 `spawn`으로 영벡터를 검증한다. 입력 법선과 정규화한 방향을 구별한다. 지점 파일이 있을 때만 생성에 파일 권한을 요구한다.
- 사전 4건 실패. 전달 모드를 일반 응답으로 읽던 테스트를 수정했다. 코어 수정 중 `packages/engine/src/composition/overrides.ts:45`의 `scope`에서 TS2322가 발생해 `git archive f328917` 사본으로 타입·관련 테스트 17건을 먼저 확인했다. 코어 세션이 타입을 갱신한 뒤 현재 작업본의 `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`도 통과했다. `node --import tsx --test packages/cli/tests/{vfx,emissions,spatial-inspections,surface-authoring,completion-conditions,command-schema}.test.ts` 27건 통과. `npm --prefix packages/cli run test:schemas` 808개 컴파일·1,025건 승인·1,012건 거부. 예제와 링크 95개 통과.
- `3927caa`의 설치·브라우저 검사는 분리된 사본에서 계속 진행 중이다. 이 단위의 브라우저 사례는 이후에 검사한다. 다음은 중첩·교체·삭제된 효과에서 최종 레이어와 원문 위치를 조회하고 직접 작성한 합성 결과와 비교한다.

## 2026-12-20 KST · H120c · 설치한 코어 식별과 관절 회전 비교 범위

- `packages/cli/tests/{browser-sdk.mjs,browser-comparison.test.ts,consumer.mjs}`와 README. `leg-contact`의 Knee·Ankle·Sole, `leg-timeline`의 발끝 쿼터니언만 허용 오차 `Number.EPSILON` 내에서 비교한다. 기존 그립 두 관절은 `2 × Number.EPSILON`을 유지한다. 나머지는 전체 구조·값 일치가 필요하다. 실행 결과는 변경하지 않는다.
- 사전 검사 2건 실패·1건 통과. 전용 tsc와 `node --import tsx --test packages/cli/tests/browser-comparison.test.ts` 3건 통과. 작은 위치·접촉 차이, 적용 밖 관절, 과도한 오차와 잘린 회전을 거부했다. `node --check packages/cli/tests/consumer.mjs`에서 변수 중복을 수정하고 재검사했다. 없는 tarball 및 잘못된 확장자 모두 설치 전에 실패했다. 링크 94개, 루트 공개 빌드로 `node artifacts/cli/dist/everlight.mjs inspect vfx -f packages/cli/examples/spray.vfx.yaml --json` 통과.
- 코어의 `vfx-ui-isolated.path` 배포본을 CLI 전용 폴더로 복사해 비교했다. 기본 경로에는 기존 버전의 같은 이름 패키지가 있다. 다음은 `EVERLIGHT_ENGINE_TARBALL=artifacts/cli/phase-h121-vfx-ui.0.2.0.tgz npm --offline --no-update-notifier --prefix packages/cli run test:browser`로 설치한 파일의 SHA-256과 모든 예제·Worker 응답을 확인한다.

## 2026-12-20 KST · H121a · 물방울과 파문의 계획·프레임·배열 읽기

- `packages/cli/src/{core,core-vfx,vfx,vfx-contracts,vfx-plan,index,core-inspection,schema-variants,inspection,spatial-inspection}.ts`, `build.mjs`, `tests/{vfx.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, `examples/{spray.vfx.yaml,deck.emission.json}`, README와 명령 안내서. `validate|compile|inspect|query vfx`가 `everlight-engine/vfx`의 계획, `spawn`, `read`, `readInto`를 사용한다. 프레임 대신 요약을 읽는 검사기를 지면·필드와 공유한다. 발생 지점 입력 오류와 원문 위치를 보존한다.
- 구현 전 4건 실패. 첫 타입 검사에서 레이어 시각이 코어의 `Seconds`보다 넓어 키프레임 시각 스키마를 재사용했다. 전용 tsc와 `node --import tsx --test packages/cli/tests/{vfx,inspection,inspection-authoring,spatial-inspections,completion-conditions,command-schema}.test.ts` 26건, `npm --prefix packages/cli run build` 및 `test:schemas` 800개 컴파일·1,005건 승인·1,000건 거부. 예제와 링크 94개 통과. 검사기·코어 객체·배열·SDK 대조, 500~510ms 공백과 끝점, 25시간, 같은 시드 재조회, 순환·용량·발생 법선·시각 오류를 확인했다.
- 직전 `337dc2d` 사본의 `npm --offline --no-update-notifier --prefix packages/cli run check`와 `test` 639건 통과. 엔진 `e921062` 시점의 `vfx-sequence-isolated` 배포본으로 `test:browser` 실행 시 `leg-timeline` 회전 성분이 달랐다. 범위 확인용 사본에서 159건을 전부 비교해 `leg-timeline`·`leg-contact`의 쿼터니언 최대 차이는 각각 `0.375`·`0.5 × Number.EPSILON`, 기존 `grip-preview`는 `1.25 × Number.EPSILON`임을 확인했다. 다음은 해당 관절에만 허용 오차를 한정하고 새 효과를 포함한 전체 설치 검사를 재실행한다.

## 2026-12-20 KST · H120b · 선언 번호별 시간축에서 접촉과 실제 끝 관절 읽기

- `packages/cli/src/{rig-source,rigs,rig-trace,constraint-authoring}.ts`, `tests/{constraint-timeline.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, `guides/commands.ko.md`. `trace constraint 0 -f walk.yaml --timeline times.yaml`과 `trace rig`가 시간·입력 식·취소·실패 위치 처리를 공유한다. 전자는 엔진 `plan.trace`의 도달 정보와 해당하는 접촉만 선언 번호로 연결한다. 후자는 기존 `readInto`와 단일 버퍼를 유지한다.
- 구현 전 4건 실패. 공유 지면을 별칭으로 출력한 YAML 입력 2건은 엔진의 `declarationWriter`로 작성하도록 바꿨다. 전용 tsc와 `node --import tsx --test packages/cli/tests/{constraint-timeline,rig-trace,rig-constraints,project-constraint,rig,rig-replace}.test.ts` 20건, `{constraint-timeline,rig-trace,completion-conditions,command-schema}` 21건 통과. 의존 순서 1→0의 서로 다른 두 접촉, 반복·역순 시각, 4,096개 결과의 재사용 한도와 취소, 실패한 다른 제약의 위치를 확인했다. `npm --prefix packages/cli run test:schemas` 792개 컴파일·981건 승인·989건 거부. 안내서 예제와 링크 93개 통과.
- `vfx-sequence-isolated.path`가 가리키는 엔진 세션의 패키지에서 `inspection`·`animation`·`vfx` 세 원본 트리와 현재 작업본의 일치를 확인했다. 다음은 해당 tarball로 H120의 설치본을 확인하고 `everlight-engine/vfx`의 구성·발생·시간별 읽기를 실제 검사기와 대조한다.

## 2026-12-20 KST · H120a · 지면 투영과 발바닥의 법선 정렬

- `packages/cli/src/{core-animation,project-constraint,constraint-authoring}.ts`, `tests/{project-constraint.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, `examples/free-step.rig.yaml`, `README.md`와 `guides/commands.ko.md`. `compose constraint --surface … --drive lift --align-to-normal y`는 공개 `projectOn`·`alignToNormal`·`footIK`를 사용한다. 반경과 다른 발목 간격은 거리 식이나 채널로 지정한다. `export constraint 0 --emit reach|surface|clearance`로 조각을 재사용한다. 채널·영벡터·음수 간격의 물리 검사는 리그에 연결하거나 해당 자세를 읽을 때 이뤄진다.
- 처음 4건 실패. 구현 후 코어의 `vfx/index.ts`가 작성 중인 `sequence.js`를 참조해 실제 검사기 3건이 멈췄다. `git archive a9d4eb5` 코어 사본에서 `{project-constraint,rig-contact,rig-constraints,placement-review}` 10건 통과. 파일이 추가된 뒤 현재 작업본의 전용 tsc와 `node --import tsx --test packages/cli/tests/{project-constraint,constraint-authoring,rig-contact,rig-constraints,placement-review,completion-conditions}.test.ts` 18건 통과. 0초와 1초의 발바닥·표본 간 거리 1e-12 m 미만, 0.5초 0.162 m, 도달 상태와 자세는 검사기와 일치했다. `npm --prefix packages/cli run test:schemas` 790개 컴파일·978건 승인·985건 거부. 명령 예제와 링크 92개 통과.
- `ff9c475` 설치 검증은 `placement-isolated` 코어와 `npm --offline --no-update-notifier --prefix packages/cli run test:browser`에서 Chrome 159 응답 155건, 안내서 132+3개·링크 89개 통과. 코어 진행 기록의 `vfx-core-isolated.path`에서 투영·효과·검사 API가 있는 실제 패키지를 확인했다. 다음은 여러 시각에 같은 제약의 접촉과 도달 상태를 읽어 `plan.trace` 및 해당 패키지와 대조한다.

## 2026-12-20 KST · H119c · 높이 필드와 반경 식을 합성해 지면 만들기

- `packages/cli/src/{core-field,surfaces,surface-authoring}.ts`, `tests/{surface-authoring.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 `guides/commands.ko.md`. `create surface -f deck.field.json --radius measurement.json`은 공개 `surfaceResult`와 `compileSurfaceResult`로 지면을 만든다. `compose surface`는 `--field`와 `--radius` 중 하나 또는 둘을 교체한다. 입력을 한 번씩 읽고 엔진의 최종 주소에 해당 조각의 원문 위치를 붙인다.
- 추가 전 4건 실패. 전용 tsc, `node --import tsx --test packages/cli/tests/{surface-authoring,spatial-inspections,surfaces,field-authoring,completion-conditions}.test.ts` 21건 통과. 원본 보존과 중복 stdin, m에서 cm로 바꾸는 동시 교체 및 잘못된 조합 거부 확인. `npm --prefix packages/cli run test:schemas` 788개 컴파일·955건 승인·980건 거부. 명령만으로 `examples/ramp.surface.json`과 같은 선언을 만들고 반경을 바꾼 뒤 복구했다. 링크 89개 통과.
- H119a~c의 Worker 요청과 패키지 예제는 다음 설치 검증 대상이다. 다음은 `projectOn`과 `alignToNormal`이 포함된 제약을 만든 뒤 `compose rig`로 연결하고 관절의 실제 접촉 위치를 공개 API와 검사기로 대조한다.

## 2026-12-20 KST · H119b · 필드와 지면에 공유 검사 도구 적용

- `packages/cli/src/{spatial-inspection,fields,surfaces,inspection}.ts`, `tests/{spatial-inspections.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 `guides/commands.ko.md`. `inspect field|surface`에 `--inspector` 또는 `--point`를 선택해 요약과 함께 표시 행·이력 또는 위치 값을 얻는다. 두 인자를 동시에 지정한 요청과 두 결과가 섞인 응답을 모두 거부한다. 사용자가 만든 Landing 도구의 마지막 행은 `접촉 반경`, `0.1 미터`다.
- 추가 전 3건 실패. 전용 tsc 및 `node --import tsx --test packages/cli/tests/{spatial-inspections,inspection,surfaces,fields,completion-conditions}.test.ts` 21건 통과. `1ca6a8e` 코어가 중첩 편집 처리를 공유하게 되어 `{spatial-inspections,inspection,inspection-authoring,requests,pipeline}` 21건을 다시 대조했다. `npm --prefix packages/cli run test:schemas` 784개 컴파일·945건 승인·974건 거부. 명령 예제와 링크 89개 통과.
- `3d9e33d` 시점의 고정 사본에서 `npm --offline --no-update-notifier --prefix packages/cli run check`와 `npm --offline --no-update-notifier --prefix packages/cli test` 618/618건 통과. `9b85eb4`와 `placement-isolated` 코어의 `test:browser`는 Chrome 159 응답 148건, 안내서 129+3개·링크 85개 통과. 공간 조회와 검사 도구를 함께 쓰는 새 Worker 요청은 다음 설치 검사에서 확인한다. 다음은 필드와 측정식에서 지면을 만들고 바꾼 뒤 원래 선언과 각 조각의 오류 위치를 대조한다.

## 2026-12-20 KST · H119a · 지면의 높이와 단위 법선 조회

- `packages/cli/src/{core-field,fields,spatial-query,surfaces,index}.ts`, `tests/{surfaces.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, `examples/{ramp.surface.json,dock.point.json,dock.route.yaml}`, `README.md`와 `guides/commands.ko.md`. `validate|compile|inspect|query|export surface`가 공개 `compileSurfaceResult`, `inspectSurface`, `read`와 `readMany`를 사용한다. 점·좌표 열 입력은 `field`와 공유한다. 첫 두 예제는 코어 `docs/guides/world/field.ko.md`의 실제 선언을 출력해 만들었다.
- 구현 전 4건 실패. 전용 tsc 및 `node --import tsx --test packages/cli/tests/{surfaces,fields,field-columns,field-authoring,surface-review,completion-conditions}.test.ts` 23건, 한도 확인을 추가한 `{surfaces,field-columns,field-signals,command-schema}` 20건 통과. 32,768점의 높이와 XYZ 법선을 전달하고 32,769점은 거부한다. `[2,0.5,1]`에서 기울기 0.25와 경계 표본을 검사기·직접 API와 대조했고 잘못된 좌표와 반경은 원문을 가리킨다.
- `npm --prefix packages/cli run test:schemas` 784개 컴파일, 933건 승인·968건 거부. 예제와 문서 링크 89개 통과. 이번 Worker 3건은 설치 검증 전이다. 다음은 `inspect field|surface --inspector`로 동일한 공간 요약을 읽어 기존 검사기와 직접 대조한다.

## 2026-12-20 KST · H118c · 패키지 폴더와 저장소 루트에서 같은 작품으로 SDK 대조

- `packages/cli/tests/{repository.ts,pipeline.test.ts,requests.test.ts}`. 프로세스와 같은 저장소 루트를 실제 파일 호스트로 지정하고 원본 요청의 프로젝트 토큰 `.`을 유지한다. 실행 서비스, 명령 예제, 루트 설정은 그대로다.
- 앞선 패키지 실행의 3건 실패를 수정했다. 전용 tsc 통과, 루트 `node --import tsx --test packages/cli/tests/{requests,pipeline}.test.ts`와 `packages/cli` 안의 `node --import tsx --test tests/{requests,pipeline}.test.ts` 각각 11/11건 합격. `npm --offline --no-update-notifier --prefix packages/cli test` 전체와 `9b85eb4` 설치본의 Chrome 검사는 격리한 두 사본에서 진행 중이다.
- 다음은 `everlight-engine/field`의 `compileSurfaceResult`로 지면의 높이와 단위 법선을 한 점·좌표 열에서 대조하고 경계 및 실패한 축·행을 검증한다.

## 2026-12-20 KST · H118b · 검사 행 작성, 교체와 재사용

- `packages/cli/src/{core-inspection,inspection-plan,inspection,inspection-authoring,index}.ts`, `tests/{inspection-authoring.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, `README.md`와 `guides/commands.ko.md`. `create readout`은 경로·이름표 또는 복합 내용을 받는다. `create|compose inspection`은 엔진의 필드·표면 기본 도구, 여러 선언과 교체·삭제를 합성한다. `get readouts`와 `export readout`은 컴파일러가 선택한 정의를 되돌린다. 생성한 삭제 명령의 진단에 원본 위치를 붙이지 않는다.
- 구현 전 4건 실패. 전용 tsc와 `node --import tsx --test packages/cli/tests/{inspection,inspection-authoring,conditions,completion-conditions}.test.ts` 19건 통과. 자동 완성의 옵션 위치·정렬 기대값을 수정하고 비문자열 인자의 예시를 등록했다. 74개 명령의 부분 입력 7,856건, `npm --prefix packages/cli run test:schemas` 774개 컴파일, 912건 승인·955건 거부. 안내서 예제와 링크 85개 통과.
- `e75d9df`는 `placement-isolated` 코어 tarball과 별도 사본의 `npm --offline --no-update-notifier --prefix packages/cli run test:browser`에서 Chrome 159 응답 144건·안내서 128+3개·링크 84개를 통과했다. 이 절에서 추가한 Worker 요청은 아직 설치 검증 전이다. 같은 시점의 사본에서 `npm --prefix packages/cli test` 610/613건, `pipeline` 2건·`requests` 1건은 SDK가 패키지 폴더에서 작품을 열며 ENOENT. 루트에서 두 파일 11건은 통과했다. 다음은 테스트의 SDK 프로젝트를 명시해 두 경로에서 같은 응답을 확인한다.

## 2026-12-20 KST · H118a · 공유 검사 도구 선언과 Studio 편집 이력

- `packages/cli/src/{core-inspection,inspection,index}.ts`, `build.mjs`, `examples/scout.inspector.yaml`, `tests/{inspection.test.ts,schema-contracts.mjs,browser-sdk.mjs}`, `README.md`와 `guides/commands.ko.md`. `16c61c2`와 `78d2b57`의 공개 `compileInspectorResult`·`plan.read`·`declarationSource.span`을 사용한다. `validate|compile|inspect|query|explain inspection`이 입력값, 선택 경로, 추가·삭제·교체 순서와 이전 정의를 제공한다. 작업 공간의 `inspector` 창과 함께 등록할 수 있다. `get schema inspector`는 엔진 원본 규격이다.
- 구현 전 3건 실패. 전용 tsc와 `node --import tsx --test packages/cli/tests/{inspection,command-schema,conditions,workspace,rig-contact}.test.ts` 27건, `npm --prefix packages/cli run test:schemas` 764개 컴파일, 891건 승인·941건 거부. 5초의 `40 + 20 = 60`, 속도 4와 5.5초의 `40 + 0 = 40`, 속도 3.2를 같은 도구와 기존 검사기로 대조했다. JSON·BOM/CRLF YAML에서 Studio 원문 위치 일치, 불완전한 입력은 일부 행을 내보내지 않는다. 명령 예제와 링크 84개 통과.
- `34c7d87` 설치 검사는 엔진 세션이 별도로 만든 `inspector-iso` 패키지를 CLI 임시 트리에 복사해 `npm --offline --no-update-notifier --prefix packages/cli run test:browser`로 수행했다. Chrome 159 응답 143건, 작업자 5개 종료, 안내서 127+3개와 링크 82개 통과. 다음은 `453a487`의 접촉과 새 검사 도구를 포함한 조합으로 전체 검사·설치 검사를 진행하고 도구 행을 직접 생성·합성한다.

## 2026-12-20 KST · H117f · 리그의 지면 투영과 접촉 보고

- `packages/cli/src/{core-animation,constraint-authoring,joint-contracts,rigs}.ts`, `tests/{rig-contact.test.ts,schema-contracts.mjs}`, `guides/commands.ko.md`. 코어에 추가된 `projectOn` 제약으로 단위가 아직 결정되지 않은 측정식이 입력 스키마에 포함돼 타입 검사가 실패했다. 파싱한 제약을 `constrainResult`에 넘기는 경계만 좁히고 `compileRigResult`로 단위와 공간이 일치해야만 결과를 반환한다. `inspect rig --trace`는 코어에서 생긴 접촉만 `contacts`로 내보낸다.
- 수정 전 간격·법선 누락을 재현했다. 전용 tsc와 `node --import tsx --test packages/cli/tests/{rig-contact,rig-constraints,rig,rig-replace,rig-trace,constraint-authoring,conditions,command-schema}.test.ts` 31건, `npm --prefix packages/cli run test:schemas` 754개 컴파일, 872건 승인·928건 거부. 250ms의 접점 `[1,0.25,0]`과 간격 0.15m를 기존 검사기와 대조했다. 초 단위의 간격은 추가 파일의 `projection.clearance.unit`에서 거부된다.
- H117e 전체 실행 중 `packages/engine/src/animation/rig.ts` 교체 시점에 `compileRig`를 불러오지 못해 607/608건이었다. 해당 검사 7건은 별도 및 현재 묶음에서 통과했다. 다음은 검사 도구 이력과 값의 연결 및 코어 사본을 고정한 전체 재실행이다. 현재 투영은 코어 작업 트리에서 확인했으며 패키지 검사는 별도다.

## 2026-12-20 KST · H117e · 카메라 변경안 고정과 버전이 있는 적용·취소

- `packages/cli/src/{input,camera-authoring,camera-edits,cameras}.ts`, `tests/{camera-edits.test.ts,schema-contracts.mjs}`, `README.md`와 `guides/commands.ko.md`. `plan|diff|set|apply camera`와 `diff|apply camera-edit`는 전체 경로를 기준 버전에 묶어 입력 자세 파일이 없어도 같은 키를 적용한다. 변경안, 취소와 재적용 모두 저장 직전까지 버전을 확인한다. 실제 쓰기 전에는 원문을 다시 읽는 경로로 월드의 일치 여부를 검사한다.
- 구현 전 3건 실패. 키 수가 같은 변경에서 주석과 `400.00` 표기가 사라지는 문제도 별도로 재현했다. `declarationSource.span`으로 바뀐 숫자만 교체하고 추가·삭제로 키 수가 달라질 때만 경로 전체를 다시 쓴다. 이 경우 목록 안의 주석과 숫자 표기가 달라질 수 있다. 월드 나머지 바이트는 유지한다. 입력과 차이가 없으면 저장하지 않는다.
- 전용 tsc와 `node --import tsx --test packages/cli/tests/{camera-edits,camera-authoring,bookmark-authoring,camera,world,completion-conditions,command-schema}.test.ts` 37건, `npm --prefix packages/cli run test:schemas` 754개 컴파일, 868건 승인·926건 거부. BOM·CRLF, YAML 세 표기, 주석과 숫자 보존, 확정 직전 경합, 읽기 전용 모드, 중복 적용과 버전 충돌, 가이드의 취소 및 링크 82개를 확인했다.
- 최신 API가 있는 코어 세션의 별도 `artifacts/engine/inspector-iso/artifacts/everlight-engine-0.2.0.tgz`를 확인했다. 다음은 이 설치본으로 패키지 경계를 확인하고 `16c61c2`의 검사 도구 선언을 CLI의 독립적인 도구로 연결한다.

## 2026-12-20 KST · H117d · Studio의 키 삽입 규칙과 경로 교체

- `packages/cli/src/{camera-authoring,bookmark-authoring,cameras,camera-frame,core-camera}.ts`, `tests/{camera-authoring.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 `guides/commands.ko.md`. `compose camera`는 `--with`로 경로 전체, `--bookmark`로 복원한 키, `--pose`와 시각으로 새 키를 적용한다. Studio와 동일한 `setKey`와 공개 `world`·`override`·`camera`로 새 월드를 합성한다. 작성 가능한 자세와 보간된 자세의 좌표 범위는 구분했다.
- 구현 전 4건 실패. 전용 tsc와 `node --import tsx --test packages/cli/tests/{camera-authoring,bookmark-authoring,camera,completion-conditions,command-schema}.test.ts` 23건 통과. `npm --prefix packages/cli run test:schemas` 742개 컴파일, 856건 승인·912건 거부. 반 프레임 이내의 1.542초 키, 2.03초 끝점, 64개 한도와 기존 키 교체를 대조했다. 잘못된 경로는 보조 파일에, 길이 단축으로 벗어난 북마크는 기존 파일에 귀속된다. 가이드에서 0·15·30초와 처음과 중간의 같은 자세를 확인했다.
- 코어 `setKey` 자체가 던지는 일반 오류는 `camera.key`에 프레임과 키 수를 보존한다. 다음은 선택한 카메라 변경만 버전에 고정해 미리 보고 확정·취소하는 기능이다. 새 `16c61c2` 검사 도구 선언과 표면 연동도 확인한다.

## 2026-12-20 KST · H117c · 저장할 시점 생성과 월드 간 이식

- `packages/cli/src/{bookmark-authoring,camera-source,core-camera,cameras}.ts`, `tests/{bookmark-authoring.test.ts,schema-contracts.mjs,browser-sdk.mjs}`와 `guides/commands.ko.md`. `create bookmark`는 연속 시각의 자세, 북마크 또는 별도 `--pose`를 엔진 `frames`와 `bookmark`로 선언한다. `compose bookmark`는 `bookmarks`·`override`·`world`로 목록을 합친다. 입력을 덮어쓰지 않으며 빈 목록은 항등 동작이다. 저장 전 월드 전체의 객체 이름, 프레임과 초점 거리를 검사한다.
- 구현 전 3건 실패. 중복 ID 테스트에서 같은 배열을 재사용해 YAML 별칭이 생기는 문제를 고쳤다. 전용 tsc와 `node --import tsx --test packages/cli/tests/{bookmark-authoring,camera,camera-playback,completion-conditions,command-schema}.test.ts` 22건 통과. `npm --prefix packages/cli run test:schemas` 740개 컴파일, 851건 승인·908건 거부. 가이드의 15초 자세 → 3초 북마크 → 월드 → 시점 확인이 성공했다. 가져온 YAML의 두 번째 항목이 월드의 세 번째 위치를 가리키고, 생성한 ID에 가짜 파일 위치를 붙이지 않았다.
- `158f2af` 이후 전체 설치본의 엔진 갱신은 대기 중이다. 다음은 코어 `setKey`를 써서 중간 키 추가, 기존 키 변경과 전체 경로 교체를 합성하고 입력 불변성과 길이 단축에 따른 북마크 오류를 검증한다.

## 2026-12-20 KST · H117b · 헤드리스 실행과 검증의 시점 선택

- `packages/cli/src/{camera-frame,headless,world,world-test,project,ui}.ts`, `tests/{camera-playback.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 `guides/commands.ko.md`. `run world|project`는 실제 `Runtime.seekFrame`·`Runtime.recall`로 시점을 선택한 뒤 재생을 활성화한다. `simulate world`는 저장한 자세와 시간을 `evaluate`에 넘긴다. `test world|project`의 검증 종료 시각도 선택할 수 있다. 시간·프레임·북마크 충돌은 I/O 전에 거부하며 `--against`는 목표의 시간만 쓴다.
- 구현 전 3건 실패. 격리 사본에 문서 경로가 빠졌던 첫 검사와 합성 시 프로젝트 이름이 달라지는 예상을 수정했다. 현재 체크아웃 전용 tsc와 `node --import tsx --test packages/cli/tests/{camera-playback,camera,world-playback,headless,completion-conditions,command-schema,project,world}.test.ts` 39건 통과. `npm --prefix packages/cli run test:schemas` 736개 컴파일, 845건 승인·902건 거부. 명령 예제, 6,128개 부분 입력도 확인했다. 프레임 24와 1초, 북마크에서 재고 2와 `loaded` 한 건이 같고 1.03초의 마지막 프레임은 시간 범위 안에 있다.
- 설치본의 새 재생 예제는 다음 패키지 검사에 포함한다. 다음은 실제 `bookmark`와 `bookmarks`로 파일을 건드리지 않고 시점을 생성·합성하고 추가 문서의 실패 위치까지 확인하는 일이다.

## 2026-12-20 KST · H117a-1 · 설치본과 브라우저의 회전 비교

- `packages/cli/tests/browser-sdk.mjs`. `grip-preview`에서 팔꿈치와 손목의 회전 4성분에만 절댓값 오차 `2 × Number.EPSILON`을 허용한다. 비교 후 본래 응답을 보존한다. 위치, 다른 관절, 시점, 진단, 목표, 오차량과 모든 다른 응답은 계속 정확히 일치해야 한다.
- 이전 설치본의 차이 `-0.5000000000000002` 대 `-0.49999999999999994`를 재현해 허용하고, 위치·회전 크기·성분 누락·경로·목표 오차 등 변형 10건을 거부했다. 전용 tsc와 `node --import tsx --test packages/cli/tests/*.test.ts` 594건 통과. 이 검사는 코어 세션의 `158f2af` 표면 검토를 포함한다. `npm --offline --no-update-notifier --prefix packages/cli run test:browser`는 `f166eb8`과 이 테스트만 있는 별도 사본에서 기존 0.2.0 tarball로 통과했다. Chrome 159 응답 140건, 브라우저 작업자 5개 모두 종료, 안내서 123+3개와 링크 79개. 새 관절 목표 `Handle`과 `inspect camera`도 설치본에서 확인했다.
- 현재 배포본은 `surfaceSummarySchema`가 아직 없어 `158f2af`가 포함된 설치 조합은 재검사가 필요하다. 다음은 선택한 프레임의 헤드리스 재생, 검증과 이벤트를 대조하고 명령 계약에 반영하는 일이다.

## 2026-12-20 KST · H117a · 카메라 경로와 저장한 시점의 독립 조회

- `packages/cli/src/{core-camera,camera-frame,cameras,headless,index}.ts`, `build.mjs`, `tests/{camera.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, `README.md`와 `guides/commands.ko.md`. `get|query|inspect camera`, `get|export|inspect bookmark`가 `defineWorld`와 공개 `cameraAt`·`FlyCamera`·`Transport`·`shot`을 사용한다. 지형과 게임을 로드하지 않고 시간·프레임·저장한 시점 중 하나를 선택한다. 경로 끝이 정수 프레임이 아닌 경우에도 실제 길이를 넘지 않는다.
- 구현 전 4건 실패. Krossá의 경로와 북마크가 다르다는 가정은 틀려서, 동일한 경우와 Stokksnes의 `still`처럼 실제로 다른 경우를 모두 검사했다. 전용 tsc와 `node --import tsx --test packages/cli/tests/{camera,command-schema,completion-conditions,world-playback,constraint-review,surface-review}.test.ts` 24건 통과. 11개 월드의 경로 33개와 북마크 61개가 코어와 일치했다. `npm --prefix packages/cli run test:schemas` 736개 컴파일, 841건 승인·898건 거부. 설치 안내서 링크 79개와 15초 예제 통과.
- H116c 전체 검사는 공유 코드의 `surfaceSummarySchema` 내보내기가 갱신되는 동안 437건 통과·76건 실패했다. 현재 소스에서 해당 가져오기와 표면 검사는 통과했다. 설치본 Chrome에서 `grip-preview`의 팔꿈치와 손목 회전에 약 3×10⁻¹⁶ 차이가 있었다. 다음은 그 부동소수점 오차만 허용하고 다른 모든 속성의 완전 일치를 유지한 뒤 전체 검사를 재실행한다. 현재 tarball은 `traceConstraints`를 포함하지만 새 표면 스키마는 아직 없다.

## 2026-12-20 KST · H116c · Studio와 같은 목표 관절 원문 위치

- `packages/cli/src/{core,review}.ts`, `tests/{constraint-review.test.ts,schema-contracts.mjs}`, `README.md`, `guides/commands.ko.md`. `674d81f`의 Studio 어댑터와 같이 `reviewer().preview`에 `traceConstraints: true`를 요청한다. `posture.constraints`에는 손목과 목표 이름, 실행 결과, 의존 관계, 목표의 원문 구간이 포함된다. 동작 작성과 검토의 가이드 링크를 보강했다.
- 변경 전 JSON·YAML 미리보기 2건에서 제약 결과가 없었다. 정의 탐색과 순환을 피하는 자동완성 2건은 이미 동작했다. 전용 tsc, `node --import tsx --test packages/cli/tests/{constraint-review,rig-review,rig-constraints,blend-review,command-schema}.test.ts` 20건 통과. `npm --prefix packages/cli run test:schemas` 724개 컴파일, 823건 승인·884건 거부. BOM과 CRLF의 한국어 YAML 및 JSON 양쪽에서 Studio 보고서 일치. `tests/guide-links.mjs`로 링크 78개 확인.
- 현재 코어 tarball에는 `constrainResult`와 자세가 있고 `traceConstraints`는 아직 없다. `preview source -f packages/cli/examples/grab.rig.yaml --at 750ms --json`에서 소스는 `posture.constraints[0].target`이 `Handle`이다. 이 선택 항목의 설치본 확인에는 새 검토 API가 포함된 배포본이 필요하다. 다음은 공개 카메라·프레임 API와 Studio 캡처 경계를 확인하고 지원되는 관측을 실제 월드에서 대조하기다.

## 2026-12-20 KST · H116b · 제약 조각 작성과 의존 순서 보존

- `packages/cli/src/{core-animation,index,constraint-authoring,rig-authoring}.ts`, `tests/{constraint-authoring.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, `guides/commands.ko.md`. `create two-bone`과 `create reach`는 공용 생성자로 축과 목표를 선언한다. `get constraints`와 `export constraint`는 참조가 끊긴 초안도 읽는다. `compose rig --with`는 입력 리그부터 확인한 다음 `constrainResult`로 조각을 추가하고 전체를 컴파일한다. 빈 목록은 원본을 유지한다.
- 추가 전 3건 모두 실패. 기본 리그가 잘못됐는데도 보조 파일부터 요구하던 순서를 수정했다. 전용 tsc와 `node --import tsx --test packages/cli/tests/{constraint-authoring,rig,rig-constraints,rig-replace,completion-conditions,command-schema}.test.ts` 23건, `npm --prefix packages/cli run test:schemas` 724개 컴파일, 821건 승인·883건 거부. 두 팔의 참조 순서 [1,0], 한 번과 두 번에 나눈 합성 결과의 일치, 중복 제약의 파일·줄, 미완성 목표 추출, 가이드의 원본 제약 재조립을 확인했다.
- 다음은 `674d81f`를 사용해 Studio의 손목·목표·잔여 거리·선택 범위를 `preview source`와 대조한다. 새 원문 검토 기능은 코어 배포본에서 제공되는 시점도 확인한다.

## 2026-12-20 KST · H116a · 관절 제약의 실행 순서와 도달 거리

- `packages/cli/src/{core-animation,joint-contracts,rigs,rig-trace}.ts`, `examples/grab.rig.yaml`, `tests/{rig-constraints.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, `guides/commands.ko.md`. `docs/guides/presentation/animation.ko.md`의 팔을 재현했다. `compile rig --emit constraints|steps`는 선언 또는 실행 순서를 보여 준다. `inspect rig --trace`는 `RigPlan.trace`를 사용하고 경로 표본 계산이 실패하면 `observed.sample`과 `observed.time`을 원문 위치와 함께 남긴다.
- 추가 전 3건 모두 실패. 전용 tsc, `node --import tsx --test packages/cli/tests/{rig-constraints,rig-trace,rig-replace,rig,command-schema}.test.ts` 19건, `npm --prefix packages/cli run test:schemas` 716개 컴파일, 809건 승인·873건 거부. 검사기와 가이드 모두 250ms에 손목 1m, 750ms에 손목 2m와 잔여 1m 확인. 도달 불가, 순환·중복 제약의 위치와 원문 보존 확인. 제약이 없는 경우에도 명시한 `--trace`는 빈 순서와 결과를 준다.
- 다음은 `twoBone`·`reach` 생성자와 `constrainResult`로 제약 조각을 만들고 합치는 작업이다. 합성 전후 순서와 별도 제약 파일의 원문 위치를 검증한다. `reviewer`의 새 `traceConstraints`는 작업 트리에서 확인했지만 현 코어 배포본에 아직 없으므로 따로 검증한다.

## 2026-12-20 KST · H115b · 관절 변환 작성과 재사용

- `packages/cli/src/{index,core-animation,joint-steps}.ts`, `tests/{joint-step.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, `guides/commands.ko.md`. `create joint-step offset|slide|turn`을 기존 `create|compose joint`에 직접 연결한다. `--axis`와 `--vector`, 상수와 구동 채널, 수량 파일의 조건을 선언했다. `--measure`만 파일 권한을 추가로 요구한다. 단위는 평가 결과에서 확인하고 식 원문은 IR에 남긴다. 영벡터와 전체 좌표계의 일치는 계층 컴파일에서 검사한다.
- 등록 전 3건 모두 실패. 전용 tsc, `node --import tsx --test packages/cli/tests/{joint-step,argument-choices,completion-conditions,skeleton-authoring,command-schema}.test.ts` 20건과 조건부 명령 53개의 부분 입력 5,580가지 통과. `npm --prefix packages/cli run test:schemas` 716개 컴파일, 803건 승인·871건 거부. 새로 만든 계층이 `walker.skeleton.yaml`과 일치했고 가이드에서 발목의 세 단계도 대조했다. 90°를 라디안으로 바꾼 식과 축 [0,2,0]의 보존, 1m 이동 결과와 오류 위치를 검사했다.
- 다음은 `4e2be58`의 `RigPlan.trace`로 손목이 목표에 닿았는지, 범위를 벗어났을 때 어떻게 처리됐는지 검사기로 대조한다. 브라우저에서는 표본 경로와 새 생성자도 확인한다.

## 2026-12-20 KST · H115a · 선택한 열거값에 따라 인자 후보 제한

- `packages/cli/src/conditions.ts`, `tests/{argument-choices,completion-conditions}.test.ts`, `guides/sdk.ko.md`. `conditions`의 분기에서 `choices`로 다른 인자의 허용 문자열 열거값을 좁힐 수 있다. 생략 가능 여부는 `require`와 별개다. 등록 시 누락된 필드, 열거값이 아닌 필드, 빈 목록, 중복, 자기 참조와 제외 조건 충돌을 검사한다. SDK, JSON Schema, 도움말, 완성이 같은 선언을 읽는다.
- 추가 전 등록에 실패했다. 선택값과 생략 조합 30가지를 직접 파서와 재수입한 JSON Schema 양쪽에서 대조했다. 전용 tsc와 `node --import tsx --test packages/cli/tests/{argument-choices,argument-alternatives,completion-conditions,completion,command-schema}.test.ts` 20건 통과. 기존 조건부 명령 52개의 부분 입력 2,508가지 대조. 구조화 입력은 계약의 첫 예제도 검증에 사용할 수 있다. 사용자 정의 명령의 임의 복합 조건에 대한 완전성은 보장하지 않는다.
- 다음은 `create joint-step`에 실제 각도·길이 단위를 적용하고 구동 채널에서 전체 예제 계층을 재구성하는 것이다.

## 2026-12-20 KST · H114c · 관절 하나의 시각별 경로와 취소

- `packages/cli/src/{rigs,rig-trace}.ts`, `tests/{rig-trace.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, `guides/commands.ko.md`. `trace rig --joint Toe --timeline -`는 전체 입력을 읽고 요청마다 `createBuffer` 하나에 `readInto`로 계산한다. 위치 3개와 회전 4개만 행별로 복사한다. 순서·중복을 유지하고 각 행의 생략한 구동값은 첫 기준점으로 돌아간다. CLI의 단일 응답 한도는 1~4096개로 정했다.
- 추가 전 지원하지 않는 명령 조합으로 실패했다. 전용 tsc와 `node --import tsx --test packages/cli/tests/{rig-trace,rig-replace,command-schema}.test.ts` 12건, `npm --prefix packages/cli run test:schemas` 714개 컴파일, 794건 승인·867건 거부. 가이드에서 0.25→0→0.25→0.75초 확인. 중간 단위 오류·중단·접근 거부에 부분 결과가 없다. `2fb3c57`의 `npm --offline --no-update-notifier --prefix packages/cli run test:browser`는 Chrome 응답 133개, 가이드 118+3개, 링크 73개, 모의실험 Worker 5개 종료까지 통과했다. 이 설치본에는 이번 경로 조회와 `d7bb982`가 없다.
- 다음은 등록소의 조건이 단위 후보를 직접 제한할 수 있게 하는 것이다. 입력 순서를 바꿔도 도움말·완성·SDK·스키마가 동일한 조합을 허용해야 한다.

## 2026-12-20 KST · H114b-1 · 동작이나 계층을 바꿔도 관절 제약 보존

- `packages/cli/src/rig-authoring.ts`, `tests/rig-replace.test.ts`. 코어에서 `rigSchema.constraints`와 `constrain`을 추가했다. 이전 조립기가 두 부분으로 새 리그를 만들면 `compose rig -f arm.rig.json --motion -`의 결과에서 `constraints`가 소실됐다. 선택한 필드만 교체하고 `compileRigResult`로 전체 문서를 다시 연결한다. 변경하지 않은 참조의 실패 위치는 원래 리그 파일을 유지한다.
- 수정 전 회귀 테스트에서 `reach` 선언 누락을 재현했다. 수정 후 `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test packages/cli/tests/{rig,rig-replace,rig-review}.test.ts` 9건 통과. 양쪽을 각각 바꿔도 손목 위치 0.9m 유지. 손잡이가 없는 새 계층은 `animation.joint`와 `constraints[0].target`으로 실패하며 원문 바이트 유지. 직전 `2fb3c57`에서 전체 `node --import tsx --test packages/cli/tests/*.test.ts` 569건 통과. 새 보존 테스트는 이 수에 포함되지 않는다.
- 다음은 격리 사본에서 검증한 `trace rig`를 반영하고 표본 순서와 취소를 다시 확인하는 것이다. 새 코어의 `plan.trace`와 제약 작성·설치본 대조도 이어간다.

## 2026-12-20 KST · H114b · 채널 연결과 리그 조립, 시각별 관절 조회

- `packages/cli/src/{index,core-animation,joint-contracts,skeletons,motion-driver,blend-trees,rig-authoring,rigs}.ts`, `tests/{rig.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, `guides/commands.ko.md`. `create rig`는 관절과 동작을 연결한다. `compose rig`는 한쪽만 교체한다. 실제 `rigResult`와 `compileRigResult`로 검증·컴파일하고 `inspect`와 `query`는 같은 계획을 읽는다. 블렌드 트리와 구동값 규칙을 공유한다. 입력 문서 두 개에 걸친 오류의 리그 경로와 원문 범위를 따로 남긴다.
- 등록 전 4건 모두 실패. 생성자의 동작 제네릭을 명시하고 자동완성 테스트가 임시 프로젝트에서 실행되게 수정했다. 전용 tsc와 `node --import tsx --test packages/cli/tests/{rig,rig-review,skeleton,blend-trees,completion-conditions,command-schema}.test.ts` 27건 통과. `npm --prefix packages/cli run test:schemas` 712개 컴파일, 791건 승인·864건 거부. `scripts/inspect-game.ts`의 스키마, IR, 250ms 클립, 500ms·5m/s 블렌드 결과와 일치. 가이드 파이프의 발끝 높이 0.1428732756031287m. 브라우저 대조는 다음 전체 회귀에 포함한다.
- 다음은 한 관절의 시각별 경로를 읽는 `trace rig`다. 중복·역순 시간과 구동값 변경을 유지하고, 중간 표본 오류에 부분 결과를 내지 않으며, 각 행이 개별 조회와 일치해야 한다.

## 2026-12-20 KST · H114a · 원문 미리보기에 관절 자세와 구동값 연결

- `packages/cli/src/{core-animation,joint-contracts,skeletons,review}.ts`, `tests/{rig-review.test.ts,schema-contracts.mjs}`, `guides/commands.ko.md`. 작업 트리의 `reviewer`가 새로 반환하는 `skeleton`, `rig`, `posture`를 전용 조회와 같은 검증기로 검사한다. `preview source --measure`는 엔진이 평가한 수량을 넘기고 구동값 오류를 입력 파일에 투영한다. H113a에서 기록한 `validate source`의 계층 인식 문제는 현재 소스에서 해소됐다.
- 추가 전 4건 중 3건 실패. `preview source -f packages/cli/examples/walker.skeleton.yaml --json`은 `command.result`였고 속도 인자는 없었다. 원문 탐색은 이미 동작했다. 테스트에서 선택 결과의 존재를 먼저 확인한 뒤 전용 tsc와 `node --import tsx --test packages/cli/tests/{rig-review,skeleton,skeleton-authoring,blend-review,part-review,spatial-review,command-schema}.test.ts` 22건 통과. BOM·CRLF·한글이 든 원문의 순서, 3개 클립 정의, 18km/h 적용과 단위 오류 위치 확인. `npm --prefix packages/cli run test:schemas` 700개 컴파일, 765건 승인·849건 거부.
- 연동 경계는 코어 배포본이다. 현 `artifacts/everlight-engine-0.2.0.tgz`에는 `compileRigResult`는 있지만 `dist/core/review.js`에 `posture`가 없다. 같은 미리보기가 설치본에서도 동작하는지 코어 세션의 다음 패키지로 검사한다. 다음은 `create|compose|compile|query rig`로 관절과 동작을 연결하고 전용 검사기 및 분리된 두 조회와 비교하기다.

## 2026-12-20 KST · H113b · 선언 순서를 유지하는 관절 조립

- `packages/cli/src/{core-animation,index,skeletons,skeleton-authoring}.ts`, `tests/{skeleton-authoring.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, `guides/commands.ko.md`. `create|compose skeleton`에 관절과 계층 조각을 섞어 전달한다. `get joints`와 `export joint`로 선언 또는 단계만 추출한다. `create|compose joint`는 부모와 변환 순서를 유지한다. 모든 부모가 모이기 전에도 조립할 수 있다.
- 미지원 명령 3건을 재현했다. 엔진 `skeletonResult`의 좌표계와 기존 계층 타입 추론을 분리하고, 입력은 공개 스키마로 읽고 조립 결과도 다시 검사한다. 전용 tsc와 `node --import tsx --test packages/cli/tests/{skeleton,skeleton-authoring,clip-authoring,track-authoring,command-schema,completion-conditions}.test.ts` 25건 통과. `npm --prefix packages/cli run test:schemas` 700개 컴파일, 763건 승인·848건 거부. 같은 ID가 두 번 나오면 내보내기를 거부한다. 잘못된 공간과 33번째 변환·513번째 관절의 입력 위치를 확인했다. 안내서에서 부모를 나중에 합친 결과와 원래 컴파일 결과 일치.
- 다음은 리그와 공통 미리보기다. `compileRigResult`로 클립 및 블렌드 트리를 연결하고, 별도 자세 입력과 직접 연결한 결과 및 `Screen`과 무관하게 읽은 원문 위치를 비교한다. 새 관절 명령의 설치본·브라우저 검사는 다음 묶음에서 진행한다.

## 2026-12-20 KST · H113a · 관절 계층과 채널별 자세 읽기

- H112b `86fe508`에서 전용 tsc와 `node --import tsx --test packages/cli/tests/*.test.ts` 555건 통과. `npm --offline --no-update-notifier --prefix packages/cli run test:browser`로 UI·수식을 포함한 설치본 Chrome 159 응답 128건 일치, 작업자 5개 종료, 명령 안내서 115블록·SDK 3블록·링크 72개 확인. 관절 명령은 이 실행에 포함되지 않는다.
- `packages/cli/src/{core-animation,index,skeletons}.ts`, `examples/walker.skeleton.yaml`, `tests/{skeleton.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, `README.md`와 `guides/commands.ko.md`. `813fe92`의 `compileSkeletonResult`와 `inspectSkeleton`으로 계층, 기준 자세, 수량 입력, 이름으로 선택한 위치와 회전을 읽는다. 외부 채널의 `pose` 경로만 입력 파일에 연결하며 변환 중 넘침은 관절 단계에 남긴다.
- 미지원 조합 3건과 Worker 테스트 변수 중복을 수정했다. 전용 tsc와 `node --import tsx --test packages/cli/tests/{skeleton,clips,clip-authoring,blend-trees,command-schema,completion-conditions}.test.ts` 28건 통과. `npm --prefix packages/cli run test:schemas` 688개 컴파일·743건 승인·834건 거부. 링크 73개. 안내서의 250ms 자세는 발끝 높이 0.1428732756031287m로 코어 검사기, SDK, 독립 삼각함수 계산과 일치했다.
- 공통 검사 인계 경과. `node --import tsx packages/cli/src/main.ts validate source -f packages/cli/examples/walker.skeleton.yaml --json`은 처음에 `entities`에서 `schema.invalid`를 냈다. 작업 중인 `reviewer`가 형식을 인식한 뒤 성공했다. 같은 입력의 `preview source`는 새 `posture`가 CLI 응답에 없어 `command.result`다. 관절 조각의 조립과 출처를 먼저 검증하고 `39fa678`의 리그와 함께 미리보기 계약을 맞춘다.

## 2026-12-20 KST · H112b · 읽기 계획과 실행 권한 분리

- `packages/cli/src/{observation-source,observations,signal-observation}.ts`, `tests/observation-source.test.ts`, `guides/sdk.ko.md`. 설명과 값 조회는 입력 충돌, 파일별 한 번 읽기, 세션 선택과 관찰 오류 처리를 공유한다. `explain formula|predicate`는 `describe signal`과 같이 계획만 연결한다. `query`를 실행할 때만 실제 시뮬레이션을 준비한다.
- 변경 전 파일 읽기 권한만으로 수식을 설명하면 `permission.denied`가 발생했다. 수정 후 전용 tsc, `node --import tsx --test packages/cli/tests/{signal-observation,observations,observation-source,expression-authoring,observation-locations,query-ticks,command-schema}.test.ts` 31건, `npm --prefix packages/cli run test:schemas` 680개 컴파일, 723건 승인·823건 거부. 두 설명 모두 게임과 저장 세션에서 읽기만 허용해도 성공했다. 같은 권한으로 값을 요청하면 입력 소비 전에 거부했다.
- 다음은 `813fe92`의 관절 계층 컴파일과 자세 입력이다. 코어 검사기와 기준 자세·발끝 위치·오류 파일을 비교한다. UI·수식이 추가된 설치본과 전체 테스트는 별도로 다시 실행한다.

## 2026-12-20 KST · H112a · 수식·조건의 작성과 재사용

- `packages/cli/src/{core-rules,expression-authoring,observations}.ts`, `tests/{expression-authoring.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, `README.md`와 `guides/commands.ko.md`. `create|compose|validate formula`와 `predicate`는 참조·이벤트 필드·시계·사인파·수치 연산·비교·논리식을 코어 생성자로 조립한다. `query … --emit value --pass-through`는 0과 false도 그대로 전달한다. 게임 연결 전에는 선언을 검사하고, 수치 계산과 오류 판정은 실제 계획에 맡긴다.
- 추가 전 네 테스트가 미지원 조합으로 실패했다. 전용 tsc 및 `node --import tsx --test packages/cli/tests/{expression-authoring,observations,observation-locations,completion-conditions,command-schema,query-ticks,conditions,transitions}.test.ts` 42건 통과. 조건이 있는 명령 49개, 부분 입력 2,496가지 대조. `npm --prefix packages/cli run test:schemas` 680개 컴파일, 723건 승인·823건 거부. 65번째 조건 파일, 같은 파일 1회 읽기, 세션 유지, 0으로 나누기 오류 확인. 변경한 안내서 4블록과 링크 72개 통과. Scout 예제와 같은 선언으로 12.5와 false → true를 얻었다.
- 다음은 수식과 신호의 계획 조회·평가 경로를 정리한다. 설명에는 실행 권한이 필요 없어야 하고 평가 중 거부와 원문 위치가 보존돼야 한다. 이어서 새 코어 `813fe92`의 관절 계층을 기존 클립과 연결하고 설치본 UI·수식 대조도 다시 실행한다.

## 2026-12-20 KST · H111 · 표시 바늘과 상태를 같은 프레임에 연결

- H110 `4ffe47b`에서 전용 tsc, `node --import tsx --test packages/cli/tests/*.test.ts` 544건 통과. `npm --offline --no-update-notifier --prefix packages/cli run test:browser`는 설치본과 Chrome 159 Worker 응답 122건 일치, 작업자 5개 종료. 명령 예제 113개, SDK 예제 3개, 안내서 링크 68개 통과. 추가 UI 변경은 이 실행에 포함되지 않는다.
- `packages/cli/src/{ui,ui-authoring,plan-source}.ts`, `examples/lift.ui.yaml`, `tests/{ui-rotation.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, `README.md`와 `guides/commands.ko.md`. `cace734`의 `Screen.tryCommit`과 `tryPresent`를 사용한다. `connect ui needle --rotation …`은 중첩된 아이콘에 회전을 연결한다. `validate ui --game …`은 게임을 실행하지 않고 포트와 단위까지 확인한다. `inspect ui`와 `simulate ui`는 월드 또는 배경 월드와 저장 세션에서 같은 시점의 라디안과 텍스트를 읽는다.
- 변경 전 고정 각도 `command.result`, 신호 `ui.gameRequired`, 미지원 명령을 재현했다. 테스트용 트랙 단위 타입을 고친 뒤 전용 tsc, `node --import tsx --test packages/cli/tests/{ui,ui-rotation,signal-observation,observations,command-schema}.test.ts` 23건, `npm --prefix packages/cli run test:schemas` 668개 컴파일, 685건 승인·806건 거부. 가이드 파이프에서 1초에 표시 0.5, 회전 π/6 확인. 링크 71개 확인. 버튼 명령은 관찰만 하며 세션 바이트는 보존한다. 화면 장치의 실제 픽셀과 동작 줄이기는 검사 대상에 포함하지 않았다.
- 다음은 수식·조건을 별도 JSON 편집 없이 작성하고 재사용하기다. 서비스와 프로세스로 작성한 수식을 코어 생성자와 대조하고, 새 UI 예제와 함께 설치본을 다시 검사한다.

## 2026-12-20 KST · H110 · 공개 신호의 읽기 계획과 단위가 있는 결과

- `packages/cli/src/{core-signals,declarations,signal-observation}.ts`, `tests/{signal-observation.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, `guides/commands.ko.md`. `80b2330`의 `observeSignal`로 `describe signal`은 실행 없이 포트·범위·시계·원점을, `query signal`은 실제 상태에서 읽은 값과 시각을 반환한다. `--emit range|quantity|value`로 다른 명령에 전달한다. 표본 저장이 필요한 신호를 정적 계산으로 대체하지 않는다.
- 추가 전 네 테스트 모두 실패. SDK 테스트의 프로젝트 기준 경로를 실제 디스크 루트로 맞춘 뒤 전용 tsc와 `node --import tsx --test packages/cli/tests/{signal-observation,signals,signal-authoring,animated-signal,observations,observation-locations,query-ticks,command-schema}.test.ts` 35건 통과. 정지 중 0.625m, 1초 2m, 스냅샷 복귀 뒤 1.5초 4m 확인. 세션과 스냅샷 바이트 보존, 권한 거부 전 입력 무소비, `signal.sampleRequiresState`와 `signal.outOfRange` 원문 범위 확인. 안내서 파이프 결과 200cm. `npm --prefix packages/cli run test:schemas` 666개 컴파일, 674건 승인·802건 거부.
- 다음은 전체 회귀와 설치본 Worker 비교다. 새 UI 출력 연동 `cace734`에서 회전하는 패널을 CLI로 읽을 수 있는지 확인한다. 실행 전·후의 각도와 실패 위치가 코어 결과와 일치해야 한다.

## 2026-12-20 KST · H109 · 실제로 바뀐 열만 감지하는 규칙

- `packages/cli/src/{core-rules,triggers,members}.ts`와 `examples/health.{game.yaml,replay.json}`, `tests/{transitions.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, 명령 가이드. `dd411ca`의 공개 `changed`·`increased`·`decreased`와 방향 스키마가 있으면 `create trigger changed Beacon.health --direction decrease`를 등록한다. 지역 참조, 다른 엔티티, 관계를 통한 열을 지원한다. `explain rule`의 `watches`는 행동이 읽은 열과 구별된다.
- 구현 전 4건 실패. 0초 입력은 `create()` 호출 중에 이미 실행돼 거부된 프레임을 비교할 수 없었다. 공개 `prepare()` 뒤 0틱 진행으로 맞췄다. 전용 tsc, `node --import tsx --test packages/cli/tests/{transitions,triggers,completion-conditions,deadlines,members,event-fields,markers}.test.ts` 30건, `npm --prefix packages/cli run test:schemas` 662개·수락 658건·거부 795건과 가이드 통과. 실제 감소 25·5 이후 추가 피해와 상쇄·거부는 무출력, 10 회복 뒤 복원한 지연 효과는 5·0을 전달했다. 전후 값 방향을 바꾼 저장본은 `runtime.continuation`으로 거부됐다. Chrome 검증은 다음 설치본에 포함한다.
- 다음은 소스와 아카이브에 확인한 `80b2330`의 `observeSignal`이다. 신호의 읽기 목록과 단위·좌표계·시계를 설명하고 스냅샷이나 세션 변경 없이 재생 위치를 읽어야 한다.

## 2026-12-20 KST · H108b · 효과로 마커를 만들고 개별 예약 검사하기

- `packages/cli/src/{core-animation,declarations,markers,ordered-parts,playhead-authoring,program}.ts`, `tests/{markers.test.ts,schema-contracts.mjs,browser-sdk.mjs}`, 명령 가이드. `create`·`compose`·`get`·`export`·`inspect marker`, `create`·`compose playhead --markers`를 등록했다. 영향받은 제어와 마커는 각 입력 문서로 연결한다. 순번은 `sourcePath`로 생성 규칙에 연결하고 현재 시각·위치·예약은 실제 게임과 `timerQueue()`에서 읽는다.
- 구현 전 4건 실패. 전용 tsc, `node --import tsx --test packages/cli/tests/{markers,marker-review,playhead-authoring,completion-conditions,command-schema}.test.ts` 22건, `npm --prefix packages/cli run test:schemas` 662개·수락 646건·거부 792건과 마커 예제 통과. 일시정지 중 예약 없음, 탐색 뒤 1,625,000µs 예약, 잘못된 시계 변경의 원본 `effects[0].target` 및 서로 다른 세 입력을 확인했다. 마커 단독 단계는 조각을 만든다. 0초·소수 마이크로초·내부 열 쓰기 검사는 시계 조립 때 엔진이 수행한다. 새 Chrome 요청은 이후 패키지 검사에서 확인한다.
- 다음은 `dd411ca`의 실제 값 변화 트리거다. 체력이 0에서 그대로일 때 출력이 추가되지 않고, 감소 전후와 복구 값이 저장·복원에서도 일치해야 한다.

## 2026-12-20 KST · H108a-2 · 편집기와 공유하는 폴더 매니페스트의 스키마 호환성

- `packages/cli/src/manifest.ts`, `tests/{project-manifest.test.ts,schema-contracts.mjs}`와 명령 가이드. 다른 세션이 `a2f72c8`에 반영한 매니페스트를 기준으로 문자열·상대 경로 제약만 호환되게 변경했다. `project.ts`와 편집기는 그대로 유지했다.
- `npm --prefix packages/cli run test:schemas`에서 `validate_project_response`의 전방 탐색을 Go가 읽지 못했다. 경로의 확장자와 디렉터리 구성 검사를 각각 타입이 있는 문자열 교집합으로 표현했다. 격리 사본에서 구분자·마침표·역슬래시·콜론·공백·한글·개행과 확장자를 조합한 37,449개 경로의 기존 판정과 차이 0건. 전각 공백만 있는 이름을 Go가 허용한 문제도 공백 종류를 명시해 해결했다.
- 전용 tsc, `node --import tsx --test packages/cli/tests/{project-manifest,project,project-locations,command-schema}.test.ts` 18건, `node --import tsx --test packages/editor/tests/project/manifest.test.mjs` 3건, Go 652개·수락 627건·거부 779건 및 새 폴더 가이드 통과. 참조 파일 문법과 월드 검증 뒤 게임은 별도 `validate game`으로 확인했다. 설치본 재검사는 남았다.
- 다음은 분리한 효과와 제어를 마커에 연결한다. 잘못된 시계 쓰기는 원래 문서의 대상에 표시되고 일시정지·탐색 뒤 재예약은 실제 스케줄러와 일치해야 한다.

## 2026-12-20 KST · H108a-1 · 스키마를 다시 읽을 때 미등록 인자 거부

- `packages/cli/src/conditions.ts`와 `tests/command-schema.test.ts`. Zod가 교집합의 한쪽에서 허용한 키는 유지하므로 닫힌 명령의 조건 분기도 같은 키 집합으로 제한했다. 개방형 확장은 추가 키를 계속 받을 수 있다.
- `node --import tsx --test packages/cli/tests/*.test.ts`는 H108a와 매니페스트 변경 `a2f72c8` 상태에서 529건 중 528건 통과. 실제 서비스가 거부한 `arguments.danger`를 스키마로 되읽을 때 허용한 1건을 재현했다. 수정 후 전용 tsc와 `node --import tsx --test packages/cli/tests/{command-schema,completion-conditions,completion,query-ticks,triggers,effect-authoring}.test.ts` 27건 통과. 수정 전 `npm --offline --no-update-notifier --prefix packages/cli run test:browser`는 Chrome 115응답·가이드 112블록·링크 68개·Worker 5개 종료 확인. 전체는 다음 묶음에서 다시 실행한다.
- 다음은 매니페스트 `validate_project_response`를 거부한 Go 검사다. 기존 경로 규칙과 프로젝트 이름을 유지하고 편집기와 CLI가 같은 결과를 받아야 한다.

## 2026-12-20 KST · H108a · 재생 마커와 실제 예약 순서, Studio 버튼 대조

- `packages/cli/src/{declarations,review,timers}.ts`, `examples/arrival.playhead.yaml`, `tests/{marker-review.test.ts,timers.test.ts,schema-contracts.mjs,browser-sdk.mjs,studio-locations.mjs}`, 명령 가이드. `e6af825`·`ff354b9`의 재생 옵션과 예약 목록을 사용한다. `compile playhead --emit feature`는 마커를 유지하며 `get timers`는 `timerQueue()` 순서를 따른다. 소스 미리보기에서 재생 위치·다음 예약·실제 최근 출력 8건을 구별한다.
- 구현 전 기능 옵션 누락과 `command.result` 두 건을 재현했다. 테스트 타입을 좁힌 뒤 전용 tsc, `node --import tsx --test packages/cli/tests/{marker-review,playhead-review,playhead,timers,deadlines,query-ticks}.test.ts` 22건, `npm --prefix packages/cli run test:schemas` 652개·수락 625건·거부 758건과 가이드 통과. 현재 엔진 아카이브에 `timerQueue`와 마커가 있고 새 설치본 응답 대조는 남았다.
- `npm --prefix packages/cli run test:studio` 통과. Chrome 159 WebGL 2 소프트웨어 환경에서 Studio의 예약 버튼을 두 번 눌렀다. `artifacts/cli/studio-uPGN2y/arrivals.json`의 0.875·1·1.25초 위치와 다음 예약, `bell`·`open` 출력은 CLI와 일치했다. Boreal 동쪽 510m·서쪽 470m의 7,950바이트와 진단 위치 224건도 대조했다. 병행 세션의 `project.ts`·`manifest.ts`는 작업에서 제외했다.
- 다음은 효과를 마커로 만들고 제어와 함께 시계에 추가한 뒤 원래 효과를 다시 꺼내는 작업이다. 서로 다른 파일에서 결합한 잘못된 효과도 입력 파일과 원문 위치를 찾아야 한다.

## 2026-12-20 KST · H107b · 같은 틱에서 상태·예약·경로·저장 데이터 읽기

- `packages/cli/src/{checkpoints,entities,observations,program,routes,saves,slots,timers}.ts`, `tests/{query-ticks.test.ts,schema-contracts.mjs}`와 명령 가이드. `--tick`으로 단일 엔티티와 목록, 타이머 두 조회, 수식·조건·경로, 저장본·슬롯을 조회한다. 시간 옵션은 상호 배타적이며 세션과 함께 새 시각을 지정하면 읽기 전에 거부한다. 기존 초 단위 응답 형태를 보존한다.
- 구현 전 4건 실패. `node --import tsx --test packages/cli/tests/{query-ticks,completion-conditions,timers,observations,routes,saves,slots,checkpoint}.test.ts` 32건 통과 중 타입 검사에서 경로 설명 인자와 실행 인자를 구분하는 문제가 드러났다. 실행의 인자를 공통 `Playback`으로 통일한 뒤 전용 tsc와 `node --import tsx --test packages/cli/tests/{query-ticks,query,inspect,routes,observation-locations,completion-conditions}.test.ts` 26건 통과. `npm --prefix packages/cli run test:schemas` 652개·수락 621건·거부 754건, 가이드 통과. 249,999µs와 250,000µs의 경유지가 [0,1,3]과 [0,1,2,3]으로 달랐다. 5.5초를 읽은 뒤 슬롯과 세션 원문은 변하지 않았다. 새 설치본 검증은 남았다.
- 다음은 코어 `e6af825`와 `ff354b9`의 마커와 `timerQueue()`를 연결한다. 기능 선언으로 내보내고 다시 조립해도 마커가 보존되며 Studio와 같은 다음 위치·예약 시각·최근 출력을 보여야 한다.

## 2026-12-20 KST · H107a · 게임과 스냅샷에서 정수 틱으로 실행하고 복원하기

- `packages/cli/src/{program,checkpoints,declarations,sessions,routes}.ts`, `tests/{absolute-time.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, `guides/commands.ko.md`. `simulate`·`replay`와 스냅샷이 코어의 `tryAdvanceToTick`을 사용한다. `--at`과 `--tick`은 함께 받을 수 없다. 성공과 실행 중단 모두 실제 도달한 틱을 돌려준다. 기존 초 입력에는 필드를 추가하지 않는다.
- 구현 전 3건 실패. 격리 사본에 작품과 지형이 빠져 생긴 경로 오류는 실제 작업본에서 다시 검사했다. 전용 tsc, `node --import tsx --test packages/cli/tests/{absolute-time,session-ticks,checkpoint,playhead,completion-conditions,session,deadlines}.test.ts` 26건, `npm --prefix packages/cli run test:schemas` 652개·수락 607건·거부 750건 및 새 가이드 통과. `9007112854740989`와 다음 틱의 `state.time`은 같아도 다음 틱에만 한 번 울리며 SDK와 저장본 복원이 코어 직접 실행과 일치했다. Chrome의 새 요청은 다음 패키지 검사에 포함한다.
- 코어 연동 요청. `node --import tsx --input-type=module -e "import {seconds} from './packages/engine/src/composition/index.ts'; console.log(seconds(86400.000001))"`에서 `too_big`을 확인했다. ECS는 이 틱에서 정상 진행한다. `compileClock(...).timeAt(Seconds)`로는 하루 이후의 세계 시각을 구할 수 없다. `timeAtTick` 또는 범위 실패를 돌려주는 공개 변환 계약을 요청한다. 그때까지 유효한 게임·세션의 상태와 출력은 보존하고 `clockError`로 원인을 반환한다.
- 다음은 엔티티·타이머·수식·경로 및 슬롯 조회에도 같은 시각을 적용한다. 세션과 틱을 섞으면 거부하고 조회 전후 저장 파일은 동일해야 한다.

## 2026-12-20 KST · H106a · 같은 상대 주소를 가진 플러그인 오류의 원문 복구

- `packages/cli/src/locations.ts`. 코어의 기능 투영을 재사용할 때 `generated` 행만 두 번째 조회를 생략한다. 원인 오류와 부모가 같은 상대 경로를 쓸 때도 각 행을 현재 파일 기준으로 다시 찾아야 한다.
- H106 상태에서 `node --import tsx --test packages/cli/tests/*.test.ts` 519건 중 518건 통과. `plugin-compose.test.ts`에서 `trees` 대신 루트가 선택된 1건을 단독 재현했다. 수정 후 전용 tsc, `node --import tsx --test packages/cli/tests/{plugin-compose,feature-locations,diagnostics,project-locations,scenario-authoring}.test.ts` 25건 통과. H106 설치본의 `npm --offline --no-update-notifier --prefix packages/cli run test:browser`는 Chrome 112응답·가이드 110블록·링크 68개·Worker 5개 종료를 확인했다. 수정 후 전체와 설치본은 다시 검사한다.
- 다음은 `--tick`으로 긴 실행 시각의 예약 전후를 확인한다. 저장본과 실시간 실행의 결과가 일치하고 달력의 표시 범위를 넘겨도 예약 결과를 잃지 않아야 한다.

## 2026-12-20 KST · H106 · 컴포넌트 값으로 재예약하는 동적 타이머

- `packages/cli/src/{component-authoring,core-rules,effect-authoring,timers,triggers}.ts`, `examples/bell.{game.yaml,replay.json}`, `tests/{deadlines.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 명령 가이드. 코어 `6471c4f`의 공개 `deadline`과 게임 스키마를 함께 확인해 트리거와 조회를 등록한다. 지역·다른 엔티티·관계의 시각 참조를 효과와 공유한다. 예약과 취소 규칙은 엔진이 결정한다.
- 구현 전 4건 실패. 선택형 인자 타입을 좁히고 출력은 실제 `watch events`에서 확인하게 수정했다. 전용 tsc, `node --import tsx --test packages/cli/tests/{deadlines,session-ticks,timers,triggers,completion-conditions,effect-authoring,component-authoring}.test.ts` 26건, `npm --prefix packages/cli run test:schemas` 652개·수락 597건·거부 734건과 가이드 통과. 400ms의 예정 시각은 600,000µs, 500ms에는 해제, 625ms 저장본과 연속 실행에서 750,000µs에 한 번 출력했다. 잘못된 예약은 세션 파일을 보존하며 같은 틱의 앞선 실패 뒤에는 남은 예약만 나타난다.
- 확인 도중 코어 아카이브가 갱신돼 `deadline`을 포함했다. 새 설치본·Chrome 검사 중이며 기존 아카이브와의 조합은 미검증이다. 다음은 세션에 한정된 `--tick`을 헤드리스 게임·스냅샷에도 연결한다. 초 단위로 구분할 수 없는 두 시각에서 예약 직전과 직후를 스냅샷 및 출력으로 구분해야 한다.

## 2026-12-20 KST · H105b · 생성된 게임과 실제 작성한 기능 옵션의 경로 연결

- `packages/cli/src/{game-authoring,input,intents,locations,recipe-locations,scenario-authoring}.ts`, `tests/{feature-locations.test.ts,scenario-authoring.test.ts,schema-contracts.mjs}`와 SDK 가이드. 코어 `399f258`과 `370825d`의 원본 경로 함수를 조립 경계에서 보존한다. 카탈로그의 `origin`은 행과 필드, `source`는 선택 가능한 조회문을 나타낸다. 플러그인 실패는 `projectionError`에 남기며 실행 오류와 상대 경로는 유지한다. 같은 파일과 주소로 다시 계산하지 않는다.
- 처음에는 회귀 4건 실패. 주소 계산을 두 번 호출하는 경우도 재현해 한 번으로 줄였다. 중복 음량계의 기존 기대 범위가 옵션 전체여서 새 코어와 원문을 대조한 뒤 `options.id`의 값까지 확인했다. 전용 tsc, `node --import tsx --test packages/cli/tests/{feature-locations,scenario-authoring,game-authoring,project-locations,intent-locations,diagnostics,triggers,completion-conditions,timers}.test.ts` 40건, `npm --prefix packages/cli run test:schemas` 652개·수락 583건·거부 733건 통과. 이 단계는 저장소 소스에서 검증했다.
- 다음은 `deadline`이 가리키는 컴포넌트의 다음 예약을 게임·스냅샷·세션에서 확인한다. 이전 시각을 지정하면 취소되고, 다시 예약한 뒤 복원하면 새 시각에 한 번만 실행돼야 한다. 기존 코어 아카이브에는 아직 이 빌더가 없어 설치본 지원은 별도로 확인한다.

## 2026-12-20 KST · H105a · 트리거 분기 순서 변경 대응

- `packages/cli/src/triggers.ts`. 코어에서 `every`와 `frequency` 사이에 `deadline`을 추가한 뒤 네 번째 분기를 빈도라고 읽던 코드가 `TS2367` 및 `Expected an enum or boolean choice for mode`로 CLI 전체 시작을 막았다. 각 빌더가 지원하는 `kind` 이름으로 공개 스키마를 찾도록 바꿨다.
- 전용 tsc, `node --import tsx packages/cli/src/main.ts inspect entity Scout --file works/expedition.compose.yaml --replay works/expedition.replay.json --at 5.5s --json`에서 속도 3.2와 cold 1건 확인. `artifacts/cli/phase-h105-stable.log`의 타이머·트리거·완성 및 새 원본 위치 회귀 통과. 36건 중 중복 음량계 진단 1건은 코어가 `options.id`까지 가리켜 기존 테스트와 달랐다.
- 다음은 더 정확해진 원본 위치의 원문과 경로를 검증한다. `deadline`은 코어가 구현 중이라 아직 생성 명령으로 공개하지 않는다. 예약 변경·취소와 저장 복원을 실제 런타임에서 확인한 다음 연결한다.

## 2026-12-20 KST · H104b · 상태 쓰기와 대기·출력 묶음

- `packages/cli/src/{effect-authoring,core-rules,rule-authoring,index,members}.ts`, `tests/{effect-authoring.test.ts,schema-contracts.mjs}`와 명령 가이드. `create effect`에서 `set/increment/emit/wait`를, `compose effect`에서 `sequence/parallel/atomic`을 만든다. 지역·다른 엔티티·관계를 통한 참조, 상수·식, 묶음 순서와 중첩을 코어 선언으로 유지한다. `validate effect`는 형태를 검사하고 연결·실행 제약은 게임에서 판단한다.
- 구현 전 3건 실패. 전용 tsc 및 `node --import tsx --test packages/cli/tests/{effect-authoring,completion-conditions,rule-authoring}.test.ts` 11건, `npm --prefix packages/cli run test:schemas` 652개·수락 582건·거부 732건과 가이드 통과. 32가지 효과 옵션을 외부 검사와 대조했다. 100ms의 대기 저장본은 SDK의 결과와 같았다. 125ms에 복원과 연속 실행 모두 연료 3을 한 번만 출력한다.
- 다음은 코어의 새 원본 경로 API(`399f258`, `370825d`)를 조립 경로에 적용한다. 생성된 게임의 의미 오류가 조합 호출의 옵션과 카탈로그의 원래 행을 가리키고 경로 투영 실패도 응답에서 보존돼야 한다.

## 2026-12-20 KST · H104a · 조건에 맞는 입력을 하나만 선택하기

- `packages/cli/src/conditions.ts`, `tests/{argument-alternatives,completion-conditions}.test.ts`와 SDK 가이드. `then/otherwise.oneOf`로 여러 입력 중 정확히 하나를 요구한다. 한 분기에 속한 후보만 펼쳐 셸 완성과 JSON Schema에 쓰며 등록 시 중복, 미등록, 상충하는 이름을 막는다.
- 구현 전 정상 등록 실패. 중복 키가 필터에서 사라지는 문제를 고쳐 전용 tsc 및 `node --import tsx --test packages/cli/tests/{argument-alternatives,conditions,completion-conditions,completion}.test.ts` 18건 통과. 가상 확장에 대해 32개 조합에서 직접 검사와 내보낸 스키마의 결과가 같고 0과 거짓도 명시한 값으로 처리한다. 실제 18개 명령의 부분 입력 564건도 대조했다.
- 다음은 효과 명령의 상수와 식 파일을 같은 조건으로 연결한다. 시간 대기에는 값을 받지 않아야 하고, 쓰기·출력에는 둘 중 하나가 필요하다. 공개 스키마의 외부 검사와 게임 재생을 함께 검증한다.

## 2026-12-20 KST · H103 · 규칙을 나눠 보존하고 다시 조립하기

- `packages/cli/src/{members,core-rules,rule-authoring,ordered-parts}.ts`, `tests/{rule-authoring.test.ts,schema-contracts.mjs}`와 명령 가이드. `create rule [id]`와 `compose rule`이 공개 `when/rule`로 트리거와 효과를 합친다. `validate rule`은 연결 전 선언만 확인한다. `export rule --emit trigger|effects|ports`로 익명, 이름 있는 시스템, 포트 연결 규칙을 분해한 뒤 입력 순서와 계약을 보존해 재조립했다.
- 구현 전 3건 실패. 전용 tsc 및 `node --import tsx --test packages/cli/tests/{rule-authoring,members,ports,system-authoring,triggers,entity-authoring,operand-pipeline}.test.ts` 27건, 가이드의 1초 60장 촬영, `npm --prefix packages/cli run test:schemas` 646개·수락 547건·거부 705건 통과. 스키마 검사에서 변수명 중복과 확장자 없는 테스트 입력을 수정했다. 효과를 64개에서 65개로 늘리면 추가 파일을 지목한다. H102 설치본 `npm --prefix packages/cli run test:browser`도 Chrome 응답 110건, 가이드 107개, 링크 68개 통과.
- 코어 연동 요청. `node --import tsx --test --test-name-pattern='distinguish declaration faults' packages/cli/tests/rule-authoring.test.ts`의 `compileGameResult(game(entity('Camera',dangling)))`는 없는 `Camera.last`에 쓰면 `composition.invalid`의 경로가 `entities[0].rules[0]`까지다. `effects[0].target.component`까지 내려가는 컴파일 경로가 제공되면 그 위치로 안내할 수 있다. 현재 CLI는 엔진 오류와 원본 규칙 위치를 대조하고 경로를 추측하지 않는다.
- 다음은 효과 명령으로 쓰기·출력·시간 대기 선언을 조립한다. 스냅샷 전후에 순서와 예약, 상태 및 출력이 SDK 실행과 일치해야 한다.

## 2026-12-20 KST · H102 · 시간 트리거와 범위가 있는 이벤트 필드

- `packages/cli/src/{core-rules,cadence,triggers,index}.ts`, `tests/{triggers.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 명령 가이드. 공개 `at/every/frequency/event`와 `field/numberInput/integerInput`으로 독립 선언을 만든다. `compose trigger`는 구조화된 필드를 추가하며 표준 입력·파일 출처를 유지한다. 정수 경계의 소수는 실행·`--emit-command`·공개 JSON Schema에서 함께 거부한다.
- 구현 전 3건 실패. 타입 수정 뒤 전용 tsc, `node --import tsx --test packages/cli/tests/{triggers,playhead-authoring,completion-conditions,event-fields,port-authoring}.test.ts` 19건, `npm --prefix packages/cli run test:schemas` 640개·수락 530건·거부 698건과 가이드 실행 통과. 32개 필드는 허용하고 33개는 원본 목록을 가리킨다. 게임에 연결할 때 중복 이름은 두 번째 `id`, 초당 1,001회는 `count`를 지목한다. 촬영 번호 3으로 1초에 2.25초로 이동하면 1.25초의 위치는 2,500,000 µs다. 설치본·브라우저 검사 중.
- 다음은 이벤트 트리거와 효과를 규칙으로 만든 뒤 게임에서 다시 꺼내 재합성하는 작업이다. 바인딩된 ID와 지역 이름을 구분하고 규칙 순서·출력·오류 위치가 SDK와 같아야 한다.

## 2026-12-20 KST · H101 · 재생 제어 추출과 순서 보존 합성

- `packages/cli/src/{playhead-authoring,core-animation,declarations,ordered-parts}.ts`, `tests/{playhead-authoring.test.ts,schema-contracts.mjs,browser-sdk.mjs}`와 명령 가이드. `get controls`, `export control 3 --emit trigger|seconds`, `create control seek --expression …`, `create/compose playhead`를 추가했다. 재생 제어 하나와 배열을 모두 받고 원래 제어 순서를 보존한다. 초 단위 식은 탐색에만 지정한다.
- 구현 전 3건 실패. 전용 tsc, `node --import tsx --test packages/cli/tests/{playhead-authoring,playhead-review,playhead,completion-conditions,track-authoring,blend-authoring}.test.ts` 20건, `npm --prefix packages/cli run test:schemas` 634개·수락 519건·거부 689건, 가이드 통과. 5개 제어로 원본을 재현하고, 2 Hz와 0.5초의 충돌, 뒤에 붙인 배열의 원문 위치, 128개 상한, 입력 중복을 검사했다. 예제는 400 ms에 2초를 지정해 500 ms에 2,100,000 µs에 도달한다.
- 설치본은 `0d62df4`의 미리보기 분기가 엔진 tarball에 들어간 뒤 재검증한다. 다음은 타이머와 입력 필드를 트리거 선언으로 만들고 제어·엔티티 규칙에 공통으로 쓰는 것이다. 같은 트리거를 SDK와 CLI에서 만들고 실제 게임의 입력 검증과 시간표를 대조한다.

## 2026-12-20 KST · H100 · 동작별 재생 시계와 승강대 연결

- `packages/cli/src/{core-animation,declarations,program,review}.ts`, `examples/lift.{playhead.yaml,controls.json}`, `tests/{playhead.test.ts,playhead-review.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 명령 가이드. 코어 `bbe0e54`의 `playhead`를 게임 입력으로 받으며 `validate/compile/explain/simulate/replay`와 엔티티·세션·스냅샷 조회에 연결했다. 자기완결 게임, 부분 엔티티, 시나리오 호출, 정수 위치 참조, 초·상태 신호를 내보낸다. `0d62df4`의 Studio 검토 결과와 탐색 필드 위치도 지원한다.
- 사본에서 구현 전 3건 실패. 원문 전달을 JSON 응답으로 읽던 검사와 알 수 없는 이벤트의 원문 범위를 실제 입력 행으로 수정했다. 미리보기 성공 표본에만 preview 권한을 부여했다. 전용 tsc와 `node --import tsx --test packages/cli/tests/{playhead,playhead-review,audio-motion,blend-signals,clip-signals,review,completion-conditions}.test.ts` 26건, `npm --prefix packages/cli run test:schemas` 624개·수락 502건·거부 677건, 승강대 예제가 통과했다. 9개 시점에서 직접 실행 및 검사기와 대조했다. 500 ms 저장본을 1초까지 진행하면 물리는 1초, 재생 위치는 0.5초, 바닥은 2 m다. 잘못된 탐색은 원문의 `controls[3].seconds`를 가리킨다.
- H99a에서 수정한 설치 검사 `npm_config_offline=true node packages/cli/tests/consumer.mjs --browser` 통과. Chrome Worker 105응답·예제 104개·링크 68개, 시작/종료 워커 5/5, 취소와 제한 시간 확인. `artifacts/cli/phase-h99-browser.log`는 H99 빌드다. 현재 엔진 tarball은 재생 시계 실행 API를 제공하나 `dist/core/review.js`에 `playhead` 분기가 아직 없다. 코어 재패키징 뒤 설치본에서 `preview source -f examples/lift.playhead.yaml --at 500ms`가 250000 µs·정지를 반환하는지 대조한다. 다음은 제어 선언 추출·합성, 중복 트리거의 두 번째 파일 위치 및 128개 상한이다.

## 2026-12-20 KST · H99a · 전체 회귀 재검사와 설치 예제 분리

- `packages/cli/tests/consumer.mjs`에서 예제 결과 변수 `guide`와 충돌한 함수 이름을 `verifiedGuide`로 고쳤다. `node --check`로 CLI의 빌드·테스트·예제 mjs를 모두 확인했다. `npm --prefix packages/cli run test:browser`의 첫 시도는 함수명 중복으로 실패했고 고친 검사기로 같은 설치본을 재실행 중이다.
- `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`, `node --import tsx --test packages/cli/tests/*.test.ts`를 CLI 소스 `fda2a5f`에서 실행해 489건 모두 통과했다. `artifacts/cli/phase-h99-full.log`에 기록했다. H97의 여섯 건도 통과했다. 다음 기능은 전체 실행과 겹치지 않도록 CLI 사본에서 준비하고 본 경로에서 다시 확인한다.

## 2026-12-20 KST · H99 · 정수 마이크로초로 세션 체크포인트 진행

- `packages/cli/src/{sessions,journal}.ts`, `tests/{session-ticks.test.ts,action-values.test.ts,batch-session.test.ts,consumer.mjs,schema-contracts.mjs}`, `examples/stopwatch.game.yaml`과 명령 가이드. `create/step session --tick N`은 코어 스냅샷의 정수 범위와 `tryAdvanceToTick`을 쓴다. `--at`과 배타적이다. 세션 응답·실패 관측·새 세션 게시 이벤트에 실제 `tick`을 담고 기존 이력은 그대로 읽는다.
- 구현 전 2건 실패. 전용 tsc와 `node --import tsx --test packages/cli/tests/{session-ticks,session,batch-session,action-values,completion-conditions,events}.test.ts` 24건, 가이드, `npm --prefix packages/cli run test:schemas` 614개·수락 475건·거부 666건 통과. 초 값이 같은 9007112854740989와 9007112854740990 사이에 복원해 1,001 µs를 기다린 출력 한 건을 관찰했다. 미리보기·역방향·버전 충돌에서 파일도 보존됐다.
- H97 전체 482건 중 476건 성공. 검사 중 H98 편집과 겹쳐 5건에서 새 import와 이전 export가 섞였다. 나머지 한 건은 NDJSON 프로세스가 코드 1을 반환했다. 여섯 건 개별 재실행은 통과했다. 설치본도 가이드 실행 중 SDK 문서가 바뀌어 일치 검사에서 멈췄다. 두 가이드를 시작 시 함께 대조하고 검증된 설치본에서 모든 블록을 읽도록 고쳤다. 다음은 소스 변경을 멈춘 전체 검사와 브라우저 설치본 재검증이다. 그동안 신규 공개 `compilePlayheadResult`와 SDK 제어 예제를 대조한다.

## 2026-12-20 KST · H98 · 앞뒤 입력 순서와 선언 조건에 맞춘 셸 완성

- `packages/cli/src/{completion,conditions,options}.ts`, `tests/completion-conditions.test.ts`, `README.md`와 `guides/sdk.ko.md`. 등록된 조건에서 아직 가능한 선택지를 양방향으로 좁힌다. 위치 인자·명명 옵션·열거값이 같은 조건을 따르며, `--step` 뒤에 `--window`를 제안하지 않는다. 다른 입력에 표준 입력을 이미 지정했다면 `--stdin`과 원본용 `--input-format`을 숨긴다.
- 구현 전 4건 실패. 검사에서 채널 예제로 쓸 수 없는 파일명을 일반 식별자로 바꿨다. 전용 tsc 및 `node --import tsx --test packages/cli/tests/{completion-conditions,completion,conditions}.test.ts` 16건 통과. 14개 명령에서 부분 입력 384개를 생성해 모든 조건 관련 플래그와 열거값을 실제 인자 파서의 허용 조합과 대조했다. 확장의 임의 사용자 정의 검증 함수까지 셸이 예측하지는 않는다.
- H97 전체 검사 도중 세션·이벤트 6건 실패, `artifacts/cli/phase-h99-repro.log`에서 여섯 건 모두 단독 통과. 전체 로그와 설치 결과 확인 중. 새 코어 `44e3123`의 `tryAdvanceToTick`·`gameTick`을 확인했다. 다음은 세션의 절대 틱을 정수로 지정하고 초로 구별되지 않는 두 틱 사이에 복원한 예약이 한 번만 발동하는지 검증한다.

## 2026-12-20 KST · H97 · 시간과 속도 신호로 보행 자세 구동

- `packages/cli/src/{blend-trees,core-animation,clip-authoring,clip-signals,clips,registry,completion}.ts`, `examples/gait.inlets.yaml`, `tests/{blend-signals.test.ts,completion.test.ts,browser-sdk.mjs,gait-inputs.mjs,schema-contracts.mjs}`와 명령 가이드. `connect blend-tree --signal time.json --driver speed.json`에서 전체 신호·채널 한 개·선택한 입력 포트 연결을 만든다. 클립과 공유하는 샘플링·출력 예산 검사와 등록소의 인자별 자동완성을 추가했다.
- 처음에는 3건 실패. 테스트의 단위를 계획 경계에서 읽고 `complete --json -- …` 순서와 미사용 import를 수정했다. 전용 tsc와 `node --import tsx --test packages/cli/tests/{blend-signals,clip-signals,clip-authoring,blend-authoring,blend-trees,port-blend,completion}.test.ts` 26건, `npm --prefix packages/cli run test:schemas` 614개·수락 472건·거부 660건, 가이드 명령 통과. 300 ms에 18 km/h를 입력하면 500 ms에 0.25 m·40°다. 475 ms 저장본에서 750 ms까지 복원한 상태가 연속 실행과 같다. 60 km/h 입력은 두 값을 유지하며 `driver.source`를 지목한다. 전체·설치본은 실행 중.
- 코어 연동 요청. `compileBlendTree(tree).signals(signalSchema.parse(time),signalSchema.parse(speed))`를 strict 타입 검사하면 `TS2345`로 `[output]` 증거가 없다. `artifacts/cli/phase-h97-plan.{ts,log}`에 재현했다. 변환이 없는 스칼라 신호는 실제 `plan.signals`를 쓴다. 이미 변환한 문서는 컴파일된 기준점과 채널 이름으로 공개 `blendTracks` 선언을 조립하고 게임 연결 시 엔진이 검증한다. 변환된 양쪽 신호 모두 SDK 결과와 대조했다. 공용 `SignalPipeline` 두 개를 받아 채널 선언을 돌려주는 계획 API가 생기면 조립부를 바꿀 수 있다.
- 다음은 명령 조건으로 자동완성 후보를 제한한다. 이미 금지된 조합은 숨기고 뒤에 필수 인자를 더 쓰면 유효한 순서는 허용해야 한다.

## 2026-12-20 KST · H96 · 기준점과 속도 식을 꺼내 트리 재조립

- `packages/cli/src/{blend-authoring,blend-trees,index,ordered-parts,track-authoring}.ts`, `tests/{blend-authoring.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 명령 가이드. `create/export blend-stop`으로 클립과 측정식을 합치거나 따로 꺼낼 수 있다. `create/compose blend-tree`는 단일 기준점과 배열을 받아 전체를 다시 컴파일한다. 키프레임과 기준점의 배열 입력 파싱·오류 위치 계산을 공유한다.
- 구현 전 3건 실패. 파일에서 읽은 기준점의 타입을 검사할 때 축을 m/s로 고정하던 테스트를 실제 계획의 `ir.unit`으로 바꿨다. 전용 tsc 및 `node --import tsx --test packages/cli/tests/{blend-authoring,blend-trees,blend-review,track-authoring,clip-authoring,tracks}.test.ts` 20건, 가이드 전체 트리 재조립과 `npm --prefix packages/cli run test:schemas` 612개·수락 465건·거부 657건 통과. 원래 10.8 km/h 변환식, 128개 상한, 채널 누락·순서·단위·0으로 나누기와 두 번째 파일의 위치를 확인했다.
- 코어 `51865e6`에 H95a 미리보기 계약이 반영됐다. 설치본은 다음 묶음에서 확인한다. 다음은 재생 시각과 m/s 축의 신호를 트리에 연결해 두 채널을 동시에 구동하고 직접 조회 및 스냅샷 복원과 대조한다.

## 2026-12-20 KST · H95a · 고정 시각에서 보행 기준점별 채널 비교

- `packages/cli/src/{blend-trees,track-contracts,core-animation,review}.ts`, `tests/{blend-review.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 명령 가이드. 현재 체크아웃의 `BlendPreview`로 `preview source`와 `get schema blend-preview`를 연결했다. 컴파일 결과의 원문 기준 위치와 검토 함수의 모든 기준점별 값을 전달한다.
- 기존 `command.result` 거부 1건을 재현하고 전용 tsc와 `node --import tsx --test packages/cli/tests/{blend-review,blend-trees,review,track-review,clips}.test.ts` 17건 통과. `npm --prefix packages/cli run test:schemas` 604개·수락 447건·거부 648건 통과. 예제는 지원하지 않는 `preview source --pass-through`를 `--json`으로 고쳐 재실행했다. JSON·YAML에서 0.5초의 높이 0·0.125·0.375 m와 각도 −10·20·60°가 Studio와 같다. 한글·이모지·CRLF 커서, 정의 위치, 잘못된 기준점도 확인했다.
- 코어의 해당 미리보기 변경은 현재 미커밋 상태로 설치본은 확인 전이다. 다음은 기준점 추가와 추출로 트리를 재조립하고 중복·순서·단위 문제를 각 원문으로 역추적한다.

## 2026-12-20 KST · H95 · 정지·걷기·달리기 기준점의 자세 대조

- `packages/cli/src/{core-animation,track-contracts,blend-trees,index}.ts`, `examples/gait.blendTree.yaml`, `tests/{blend-trees.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 명령 가이드. `validate/compile/inspect/query blend-tree`가 코어 `c1b9672`의 `compileBlendTreeResult`, `inspectBlendTree`와 `read`를 사용한다. 숫자 `--driver`와 측정식 `--measure`는 상호 배타적이다. `--channel`로 수량 한 개를 추출할 수 있다. 예제는 두 번째 클립의 채널 순서를 바꾸고 축에 10.8 km/h의 변환식을 보존한다.
- 추가 전 4건 실패. 전용 tsc 및 `node --import tsx --test packages/cli/tests/{blend-trees,clips,tracks,measures}.test.ts` 17건, 가이드 실행과 `npm --prefix packages/cli run test:schemas` 604개·수락 445건·거부 647건 통과. 검사기 IR·스키마·자세 및 45개 조합의 독립 계산 일치. 0.5초·5 m/s에서 0.25 m와 40°다. 잘못된 단위·누락 및 추가 채널·중복 기준점의 원문 위치도 확인했다.
- H94 설치본 `npm --prefix packages/cli run test:browser`에서 가이드 99개·링크 68개·Chrome Worker 응답 100개 통과. 트리 설치본은 추후 검사한다. 다음은 새 Studio 검토 함수가 보내는 시각별 모든 기준점의 값을 대조하고 원문 오류를 확인한다.

## 2026-12-20 KST · H94 · 저장 컴포넌트와 파생 수식으로 착지 후 파문 재생

- `packages/cli/src/{component-authoring,core,members,registry,service,command-schema,argv,cli}.ts`, `examples/{ripple.elapsed,ripple.track,touchdown.rule}.yaml`, `tests/{component-authoring.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 두 가이드. `create component`는 `--initial`과 선택적 상하한 또는 `--expression`을 받는다. 후자에만 파일 권한이 필요하다. 생성 시 지역 이름, 조회 시 정규 이름을 받는 식별자 계약을 연산별로 등록해 서비스·도움말·기계용 스키마에 반영했다. 수식 참조와 초기값 범위 검사는 게임을 연결할 때 실행한다.
- 추가 전 3건 실패. 처음에는 직접 쓰기 규칙만 예상했다. 코어 그래프에는 `Rock#integrate`도 있어 `Ring#0`을 포함한 전체 작성 규칙과 대조했다. 전용 tsc 및 `node --import tsx --test packages/cli/tests/{component-authoring,members,registry,registry-batch,command-schema,conditions,entity-authoring}.test.ts` 32건과 실제 경사면 가이드 통과. 1초에 접촉해 1.25초의 반경은 1 m이고, 복원 뒤 1.5초에 2 m, 2초에 0 m다.
- `npm --prefix packages/cli run test:schemas` 596개 컴파일·수락 431건·거부 638건 통과. 설치본 검증 진행 중. 다음은 `blendTree`의 실제 공개 계약을 확인해 두 구간과 양쪽 끝에서 속도별 자세를 엔진 검사기와 대조한다.

## 2026-12-20 KST · H93 · 속도 신호로 걷기와 달리기 섞기

- `packages/cli/src/connection.ts`, `examples/{runner.entity,sprint.track,pace.steps}.yaml`, `tests/{port-blend.test.ts,gait-inputs.mjs,browser-sdk.mjs,schema-contracts.mjs}`와 명령 가이드. `compose port --with <두 번째 신호> --weight <가중치 신호>`가 코어 `a6c5953`의 `blend` 단계를 만들고 변환 단계 배열도 계속 받는다. `bb8ff93`의 km/h→m/s 경계 환산을 실제 시뮬레이션에서 확인했다.
- 추가 전 2건 옵션 미지원, 1건 공유 객체를 변형한 테스트에서 잘못된 경로를 예상했다. 각 신호를 독립적으로 읽고 범위 폭이 0인 잘못된 입력은 두 키의 값이 모두 0인 유효한 트랙으로 대체했다. 전용 tsc 및 `node --import tsx --test packages/cli/tests/{port-blend,clip-signals,signals,wiring,field-signals,measures}.test.ts` 26건, 가이드 및 `npm --prefix packages/cli run test:schemas` 594개·수락 424건·거부 632건 통과. 10.8 km/h가 3 m/s로 바뀌어 0.25초에 0.195 m다. 60 km/h 입력은 다음 틱의 쓰기를 거부하고 이전 자세를 유지한다. 28.8 km/h로 회복하면 0.75초에 0.3 m다. 가중치 0에서도 시계 불일치를 거부한다.
- H92 `npm --prefix packages/cli run test:browser` 설치본 통과. 가이드 예제 97개·링크 68개, Chrome Worker 응답 97개를 확인했다. 새 혼합 옵션의 설치본 검증은 다음 묶음에 포함한다. 다음은 시간 트랙의 결과식을 파생 컴포넌트로 조립하고 새 게임에 연결해 재생과 복원을 대조한다.

## 2026-12-20 KST · H92 · 한 재생 위치에서 여러 채널 구동과 포트 연결

- `packages/cli/src/{clip-signals,clips,connection}.ts`, `examples/ankle.{entity,inlets}.yaml`, `tests/{clip-signals.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 명령 가이드. `connect clip --signal`은 초 단위 직접 신호에 `ClipPlan.signals`를 사용한다. 변환된 신호는 기존 변환 뒤에 채널별 `animate`를 추가해 게임 링커가 검사하도록 한다. `--channel`은 신호 하나를, `--targets`는 명시한 입력들에 대한 연결 배열을 클립 순서대로 돌려준다. `--sample`은 수신 포트의 시계에 맞춘다.
- 추가 전 4건 실패. 시계 불일치의 실제 코어 경로가 수신 포트였으므로 `compileSignalsResult` 전체 오류 및 위치와 대조했다. 전용 tsc 및 `node --import tsx --test packages/cli/tests/{clip-signals,animated-signal,wiring,signal-authoring,clip-authoring,clips,conditions}.test.ts` 31건 통과. 4 Hz에서 0.49초까지 5°, 0.5초부터 30°를 유지한다. 0.475초부터 복원한 0.75초의 결과도 일치했다. 역방향 시간·일부 채널 선택·16단계 초과·128개 채널로 큰 시간 신호를 복제할 때 `declaration.limit`과 단일 선택 성공도 확인했다.
- 가이드 실행, `npm --prefix packages/cli run test:schemas` 594개·수락 410건·거부 631건, H90 시점 `node --import tsx --test packages/cli/tests/*.test.ts` 455건 통과. 설치본 검사 진행 중. 다음은 코어 `a6c5953`의 걷기·달리기 신호를 속도에 따라 섞고 범위 초과 시 직전 자세와 다음 틱 복구를 검증한다.

## 2026-12-20 KST · H91 · 이름 붙인 트랙과 여러 클립을 한 선언으로 조립

- `packages/cli/src/{clip-authoring,clips,completion,core-animation,index}.ts`, `tests/{clip-authoring.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 명령 가이드. `get channels`, `create/export channel`, `create/compose clip`을 등록했다. 채널과 클립 배열을 순서대로 모아 각 원본의 경로를 기록하고 `compileClipResult`로 한 번에 검사한다. `export channel --emit track`으로 꺼낸 트랙은 다시 이름을 붙일 수 있다.
- 구현 전 4건 실패. 전용 tsc와 `node --import tsx --test packages/cli/tests/{clip-authoring,clips,completion}.test.ts` 13건, 가이드 재조립, `npm --prefix packages/cli run test:schemas` 592개 컴파일·수락 403건·거부 627건 통과. 128개 상한, 두 번째 파일에서 중복·순서·상한 초과를 일으킨 행과 키, 파일 보존, 권한 거부, 자동완성의 stdin 비소비, 같은 파일 한 번 읽기를 검증했다.
- 설치본 검사는 신호 연결 후 진행한다. 다음은 두 채널을 같은 재생 위치의 신호에 연결해 4 Hz 시계로 구동하고 정지·왕복·복원 결과를 SDK 자세와 대조한다.

## 2026-12-20 KST · H90 · 보행 클립의 자세·단위 조회와 Studio 검사

- `packages/cli/src/{core-animation,track-contracts,clips,index,review}.ts`, `examples/stride.clip.yaml`, `tests/{clips.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 명령 가이드. 코어 `b63221b`와 `a3bbf85`에 맞춰 `validate/compile/inspect/query clip`, `get schema pose`와 `preview source`를 추가했다. 자세의 시각·단위·반복 판정은 `compileClipResult`의 계획으로 위임한다.
- 추가 전 4건 실패. 첫 검사에서 누락된 Pose 타입 내보내기와 테스트 YAML의 자동 별칭을 발견했다. 별칭 거부를 따로 검증하고 중복 채널은 별도 객체로 만들었다. 전용 tsc 및 `node --import tsx --test packages/cli/tests/{clips,tracks,track-review,review}.test.ts` 15건 통과. 250 ms에 0.16 m·5°, 750 ms에 0.16 m·30°로 SDK·검사기·Studio 검토 함수와 일치했다. 가이드의 라디안 변환, 잘못된 단위·중복 이름·BOM/CRLF 원문 위치도 확인했다.
- `npm --prefix packages/cli run test:schemas` 582개 컴파일, 수락 386건·거부 616건 통과. 전체 검사 진행 중이며 설치본은 채널 조립과 함께 확인한다. 다음은 이름 붙인 트랙과 기존 클립을 합쳐 원본 순서를 유지하고 오류를 두 번째 파일의 해당 키까지 추적한다.

## 2026-12-20 KST · H89a · 실녹음의 진폭으로 트랙을 재생하고 낙하 위치 대조

- `packages/cli/tests/audio-field.mjs`와 README. 물과 바람의 실효값을 0~1초로 대응시켜 중력이 2에서 20 m/s²로 변하는 smoothStep 트랙에 연결했다. CLI로 만든 키·트랙·신호·연결을 공개 SDK와 비교한다. 비교식은 원본 스테레오 PCM의 제곱평균과 마이크로초 반올림, 100 ms 구간의 등가속도 공식을 사용한다.
- `npm --prefix packages/cli run test:audio` 두 번 통과. 48 kHz 40초·55초 녹음 950구간에서 FFmpeg 대비 RMS와 피크 오차가 5×10⁻⁷ dB 미만이었다. 비선형 계산의 높이 오차는 최대 4.01×10⁻¹¹ m, 속도 오차는 최대 3.98×10⁻¹³ m/s였다. 선형·비선형 모두 20.015초와 27.515초에서 복원한 뒤 연속 재생과 일치했다.
- H89 설치본 `npm --prefix packages/cli run test:browser` 통과. 가이드 예제 94개·링크 67개, Chrome Worker 응답 89개, 시도 작업자 5개 종료를 확인했다. 새 코어 `b63221b`의 클립은 이 검증에 포함되지 않았다. 다음은 서로 다른 단위·길이의 트랙을 함께 읽어 SDK 및 검사기의 자세와 비교한다.

## 2026-12-20 KST · H89 · 승강대 트랙을 시간 신호와 물리 시계에 연결

- `packages/cli/src/{connection,fields,tracks}.ts`, `examples/{stage.entity,rider.motion}.yaml`, `tests/{animated-signal.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 명령 가이드. `connect track --signal`은 시간 신호의 변환 뒤에 `animate`를 붙인다. `--expression`과 함께 지정할 수 없다. `compose port`, `connect field`와 입력 검사·길이 초과 진단을 공유한다. 실제 게임에 연결할 때 코어가 시간 단위와 값 범위·시계를 검사한다.
- 구현 전 추가 검사 2건 실패, 기존 연결 진단은 통과. 전용 tsc와 `node --import tsx --test packages/cli/tests/{animated-signal,tracks,track-authoring,field-signals,wiring,signal-authoring}.test.ts` 22건 통과. 실제 SDK `animate`와 조립 결과가 같다. 4 Hz 승강대에서 1.25초에 바닥 3.375 m, 돌 3.75 m로 분리된다. 검사기와 재생 결과가 일치하고 복원 후 2초에 8 m/s로 한 번 착지한다. 역방향 시간 트랙도 다시 합성된다.
- 가이드 실행과 `npm --prefix packages/cli run test:schemas` 574개 컴파일, 수락 370건·거부 607건 통과. 설치본은 검사 중이다. 다음은 실녹음 진폭을 초 단위 재생 위치로 바꾸고 비선형 중력 곡선의 물리 결과를 독립 계산과 대조한다.

## 2026-12-20 KST · H88 · 키프레임으로 트랙을 만들고 다시 합성

- `packages/cli/src/{core-animation,index,tracks,track-authoring}.ts`, `tests/{track-authoring.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 명령 가이드. `create keyframe`은 측정식을 검사해 그대로 저장한다. `create track`은 키 한 개나 배열과 선택적 추가 입력을 받고 `compose track`은 키 추가와 재생 방식 변경을 지원한다. `export keyframe 1`은 두 번째 키를 재사용 가능한 선언으로 반환한다. 합친 키의 시각·단위 판정은 `compileTrackResult`에서 처리한다.
- 구현 전 3건 실패. 전용 tsc와 `node --import tsx --test packages/cli/tests/{track-authoring,tracks,track-review,conditions,measures}.test.ts` 20건 통과. 가이드에서 재조립한 승강대가 원본과 같고 변환식 보존, 4,096개 상한, 원문별 오류 인덱스와 권한 거부를 확인했다. `npm --prefix packages/cli run test:schemas` 574개 컴파일, 수락 364건·거부 606건 통과. `npm --prefix packages/cli run test:worlds` 11개 월드의 8초 프레임과 지형 정보가 코어 예제와 일치했다.
- 새 키 추출·재생 방식 변경의 설치본 검사는 다음 묶음에서 진행한다. 다음은 코어 `ed1957e`의 `animate`에 초 단위 신호를 연결하고, 승강대와 탑승 물체가 분리되는 시각을 검증한다.

## 2026-12-20 KST · H87a · Studio와 같은 키프레임 열과 원문 위치

- `packages/cli/src/{core-animation,track-contracts,review,tracks}.ts`, `tests/{track-review.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 명령 가이드. `preview source`가 `track`의 요약과 시간·값·보간 열을 보존한다. `validate source`에서는 요약만 조회한다. `get schema track-preview`는 수치 열의 타입을 공유한다.
- 처음 두 비교에서 미등록 미리보기 응답과 접두어를 입력한 채 전체 추천을 기대한 테스트 실패를 확인했다. 스키마를 추가하고 전체 추천은 이름의 첫 위치에서 확인했다. 전용 tsc와 `node --import tsx --test packages/cli/tests/{track-review,tracks,part-review,spatial-review,review,preview}.test.ts` 16건 통과. Studio `reviewSource`와 JSON·YAML 결과가 같고 한글·이모지·BOM·CRLF 입력에서도 잘못된 시각을 정확히 가리킨다. `npm --prefix packages/cli run test:schemas`는 566개 컴파일, 수락 352건·거부 597건 통과.
- H87 설치본 `npm --prefix packages/cli run test:browser`의 예제 91개·링크 66개, 착지와 트랙 수식을 포함한 Worker 요청 85건 통과(`phase-h87-browser.json`). 이번 곡선 미리보기 Worker 사례는 다음 설치 검사에 포함한다. 다음은 단위 계산식을 보존한 키프레임과 트랙 합성, 추가 키의 진단 위치를 검증한다.

## 2026-12-20 KST · H87 · 키프레임 트랙 조사와 시뮬레이션 시각 수식

- `packages/cli/src/{core-animation,tracks,index}.ts`와 `build.mjs`, `examples/lift.track.yaml`, `tests/{tracks.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 명령 가이드. `validate|compile|inspect|query track`은 `compileTrackResult`·`inspectTrack`·`plan.read`를 사용한다. `connect track`은 기본 `gameTime()` 또는 별도 시간 식을 사용하는 `sampleTrack` 수식을 반환한다. 설치 시 공개 `everlight-engine/animation`에 연결한다.
- H86까지 전용 tsc와 `node --import tsx --test packages/cli/tests/*.test.ts` 438건 통과(`phase-h86-full.log`). 트랙 검사 4건은 구현 전 실패했다. 최초 타입 검사에서 요약의 기간이 코어의 `Seconds`와 달라 키의 시간 스키마를 재사용했다. 전용 tsc와 `node --import tsx --test packages/cli/tests/{tracks,observations,rule-watches,landing,fields}.test.ts` 20건, 가이드의 수식·단일 값 비교, `npm --prefix packages/cli run test:schemas` 566개 컴파일과 수락 350건·거부 596건 통과. 기존 검사기의 스키마, IR, 조회 결과가 같고 승강대의 250 ms와 1.75 s는 모두 0.625 m다.
- 설치본 검사는 진행 중이다. 코어 `1778d48`가 새로 제공한 `preview source`의 트랙 결과를 현 CLI가 `command.result`로 거부했다. 다음은 이 응답을 Studio와 직접 대조하고 잘못된 키의 원문 위치와 추천을 검증한다.

## 2026-12-20 KST · H86a · 위치 신호로 실측 지면을 갱신한 뒤 다시 착지

- `packages/cli/tests/{elevation-survey,terrain-motion}.mjs`와 README. `npm --prefix packages/cli run test:survey`에 7개 실제 지형의 낙하 실험을 추가했다. 코어의 위치 이벤트 선언을 입력하고 CLI로 포트, 필드 조회, 지면, 물체, 신호, 재생과 스냅샷을 조립했다. 각 격자 최고점에서 2 m 위에 물체를 놓고 1.25초에 X와 Z를 동시에 바꾼다. 입력과 겹친 75번째 물리 틱에는 원래 높이, 다음 틱에는 새 지면이 적용된다.
- 초기에 이벤트 필드 함수 별칭이 잘못되어 테스트가 시작되지 않은 문제를 수정했다. 두 실행의 `artifacts/cli/elevation-survey.json`이 바이트 단위로 일치한다. 표고 차 4.75~17.75 m에서 두 번째 접촉은 원본 값과 60 Hz로 예측한 시각과 같고, 측정된 착지 속력의 최대 절대 오차는 5.48×10⁻¹³ m/s 이하다. 재비행 중 복원과 연속 실행이 일치하고 지면이 다시 올라올 때 추가 착지 이벤트가 없었다. 지형의 경사와 수평 운동량은 이 제약의 검증 범위 밖이다.
- 다음은 공개 `everlight-engine/animation`의 단위 있는 키프레임 트랙을 명령으로 검사·조회하고 스키마, 기존 검사기와 대조한다.

## 2026-12-20 KST · H86 · 지면 제약을 합성하고 착지 시각과 속력을 검증

- `packages/cli/src/{physical-authoring,declarations}.ts`, `examples/ledge.floor.yaml`, `tests/{landing.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 명령 가이드. `create floor`가 높이 식과 허용 구간·선택적 출력 이름을 받아 지면 선언을 만든다. `create motion --floor`와 `compose motion --floor`에서 `compileMotionResult`가 단위, 범위와 초기 위치를 검증한다. `compile motion --emit floor|grounded`는 높이 입력과 접촉 신호를 반환하며, 없는 포트는 `port.missing`으로 보고한다.
- 기존 코어로 작성한 선언의 재생은 처음부터 통과했고 추가 작성·포트 검사 3건은 구현 전 실패했다. 전용 tsc와 `node --import tsx --test packages/cli/tests/{landing,motion-locations,audio-motion,ports,scenario-authoring}.test.ts` 22건 통과. 오류별 원문 위치, 기능 호출로 재합성, 기존 검사기의 상태·이벤트·변경, 접촉 전후 양쪽의 복원 결과가 일치한다. 실제 423.5 m 경사면의 가이드도 성공했다. 2 m 낙하 후 1초에 4 m/s로 한 번 닿는다.
- `npm --prefix packages/cli run test:schemas`는 556개 컴파일, 수락 335건·거부 586건 통과. 설치본과 전체 회귀는 후속 확인 중이다. 다음은 실측 고도를 위치 신호로 계속 갱신하고 떨어지는 지면으로 두 번째 착지가 생기는지 검증한다.

## 2026-12-20 KST · H85 · 좌표 신호 두 개로 이동하는 기온계 조립

- `packages/cli/src/fields.ts`, `examples/ridge.sensors.game.yaml`, `tests/{field-signals.test.ts,ridge-inputs.mjs,browser-sdk.mjs,schema-contracts.mjs}`, README와 명령 가이드. `connect field -f <격자> --x <신호> --z <신호>`는 원본 필드를 컴파일하고 공개 `signalSchema`로 `lookup`을 붙인다. 실제 게임과 함께 `create signals`가 단위·시계·범위·좌표계를 확인한다. 형식에 없는 타입 정보를 가정하지 않는다.
- 두 추가 검사 모두 구현 전 실패. 전용 tsc, `node --import tsx --test packages/cli/tests/{field-signals,fields,signal-authoring,port-authoring,wiring,field-columns}.test.ts` 24건 및 가이드 실행 통과. 생성한 신호가 SDK `lookup`과 같고 중첩 원본의 오류, 16단계 상한, 중복 표준 입력을 검사했다. 0.3초 이동 전후 4 Hz 기온계는 274.65 K와 278.65 K다.
- `npm --prefix packages/cli run test:schemas` 552개 컴파일, 수락 323건·거부 582건 통과. `npm --prefix packages/cli run test:browser` 설치 가이드 89개·링크 63개, H84를 포함한 Chrome Worker 요청 81건 통과(`phase-h85-browser.json`). 다음은 수직 운동에 지면을 붙이고 착지 전후의 저장·복원과 접촉 포트를 검증한다.

## 2026-12-20 KST · H84 · 규칙의 조건 입력과 효과 읽기, 게임 시각 구분

- `packages/cli/src/members.ts`, `tests/{rule-watches.test.ts,browser-sdk.mjs,schema-contracts.mjs}`와 명령 가이드. 코어 `52a7cba` 적용 뒤 `explain rule 'Scout#1' -f works/expedition.compose.yaml --json`과 세션에서 `command.result`가 재현됐다. `get rules`와 `explain rule`은 선택적인 `watches`를 컴파일러 순서로 보존한다. `Scout.warmth`만 조건을 깨우고 출력은 `Scout.speed`도 읽는다. `export rule`은 재사용할 선언만 유지한다.
- 전용 tsc와 `node --import tsx --test packages/cli/tests/{rule-watches,members,headless,field-signals,observations}.test.ts` 17건 통과. `gameTime` 수식은 세션에서 5초, 스냅샷의 `>5` 조건은 5초와 5초+1µs에서 각각 거짓과 참이다. 파일 보존과 가이드 예제도 확인했다. `npm --prefix packages/cli run test:schemas` 550개 컴파일, 수락 316건·거부 579건 통과. 새 Worker 요청은 다음 묶음에서 설치본으로 대조한다.
- 다음은 두 위치 신호를 같은 격자의 조회 단계로 합성해 `lookup` SDK의 선언과 비교하고, 계기판까지 연결해 재생한다.

## 2026-12-20 KST · H83a · 중앙 표고 원본 7개의 모서리와 이음부 대조

- `packages/cli/tests/elevation-survey.mjs`, `package.json`과 README. `npm --prefix packages/cli run test:survey`로 실파일을 읽어 명령 서비스가 내보낸 17×17 구역 28개를 JSON으로 전달했다. 격자점 8,092개는 `gunzipSync`와 원시 16비트 표본, 고정 시드 보간 지점 7,168개는 전체 격자의 `readElevation`과 각각 동일하다. 인접 구역 공통 좌표 455곳은 양쪽 응답도 일치한다. 단일·일괄 조회와 극값, 원본 바이트 보존, 마지막 항목 범위 초과 28건의 경로와 부분 결과 부재까지 통과했다.
- 결과는 `artifacts/cli/elevation-survey.json`에 기록한다. 모든 좌표를 전수 조사하지는 않는다. 코어의 별도 지형 측정이나 재패키징은 실행하지 않았다. 다음은 코어 `52a7cba`가 추가한 `watches`를 규칙 조회에서 검사하고 효과 전용 읽기와 구별한다.

## 2026-12-20 KST · H83 · 원본 표고 격자에서 독립 필드 추출

- `packages/cli/src/{core-field,elevation,headless,index}.ts`, `tests/{elevation.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, README와 명령 가이드. 월드와 `inspect|export elevation`이 프로젝트 범위를 검사하는 이진 리더와 `decodeElevation`을 공유한다. `elevationPatch`가 원래 좌표계와 보간에 필요한 이웃을 보존한다. 중앙 표고만 사용하며 월드의 침식과 주변 지형을 적용하지 않는다.
- 구현 전 테스트 4건 실패. `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test packages/cli/tests/{elevation,headless}.test.ts` 재실행 20건 통과. 최초 1건은 같은 실행 도중 코어 그래프에 `watches`가 추가되어 발생한 차이였다. 프로젝트 밖 링크, 결손과 잘못된 이진 파일, 창 크기, 중단·권한 거부를 확인했다. 실제 Stokksnes 격자에서 (0, −4000) 높이는 423.5 m였다.
- `npm --prefix packages/cli run test:schemas` 550개 컴파일, 수락 312건과 거부 578건 통과. `npm --prefix packages/cli run test:browser` 설치 타입과 가이드 예제 87개·링크 62개, 합성 격자 내보내기를 포함한 오프라인 Chrome Worker 응답 79건 통과(`artifacts/cli/phase-h83-browser.json`). 다음은 모든 중앙 원본에서 경계 구역과 보간값을 검증하는 독립 측정이다.

## 2026-12-20 KST · H82 · 위치·격자를 선언하고 관측값으로 필드 구축

- `packages/cli/src/{core-field,field-authoring,fields,index}.ts`, `tests/{field-authoring.test.ts,schema-contracts.mjs}`, README·가이드. `create point|lattice`는 `space`·`point`·`axis`·`lattice`로 선언한다. `create field --lattice`는 관측값과 조립해 `scalarField`·`compileFieldResult`로 검사한다. `export field --emit lattice|readings`는 원래 격자와 저장된 값을 출력한다. 창과 여백까지 유지할 때는 전체 IR을 쓴다.
- 구현 전 4건 실패. 전용 tsc와 `node --import tsx --test packages/cli/tests/{field-authoring,fields,field-columns,field-signals,scenario-wiring,signals}.test.ts` 25건 통과. `npm --prefix packages/cli run test:schemas` 546개 컴파일·수락 306건·거부 574건. 별도 셸에서도 능선 기온 선언이 같고 지면은 150m였다. 패딩과 조회 경계 분리, 잘못된 축·물리량의 파일 위치, stdin 충돌과 원본 보존을 확인했다.
- 격자만으로는 축 형식까지 검사하고 축 순서·해상도와 배열 길이는 필드를 조립할 때 정한다. 다음은 원본 중앙 표고 자료에서 `elevationPatch`로 추출한 구역을 파일과 SDK로 읽고 `readElevation`과 높이를 대조한다.

## 2026-12-20 KST · H81b · 이동 좌표 신호의 양쪽 원본 보존

- `packages/cli/src/declarations.ts`와 `tests/field-signals.test.ts`. 두 신호를 합치는 코어 `lookup`의 `links[i].sources`가 응답 스키마에서 빠져 `explain signals`가 `command.result`로 실패했다. 첫 주소 `source`와 두 개 이상일 때의 순서 있는 `sources`를 함께 보존한다. 단일 원본 응답에는 배열을 추가하지 않는다.
- 구현 전 2건 중 1건 실패. 전용 tsc와 `node --import tsx --test packages/cli/tests/{field-signals,signals,scenario-wiring}.test.ts` 12건 통과. cm→m 변환 후 기온을 읽는 4Hz 계기판이 0.25초 274.65K, 0.5초 278.65K다. 독립 검사기와 재생 결과가 같고 축 범위 위반은 `bindings[0].signal.steps[0].z.source`를 가리킨다. 설치본의 이 새 입력은 후속 통합에서 검사한다.
- 다음은 같은 격자에 두 종류의 관측값을 붙여 기온 원문을 복원하고 지면 높이를 측정한다.

## 2026-12-20 KST · H81 · 여러 좌표를 순서대로 한 번에 조회

- `packages/cli/src/fields.ts`, `examples/ridge.route.yaml`, `tests/{field-columns.test.ts,browser-sdk.mjs,schema-contracts.mjs}`, `guides/commands.ko.md`. `query field --columns`는 같은 좌표계의 X·Z 배열을 `Float64Array`로 옮겨 `plan.readMany`에 전달하고 단위와 값 배열만 내보낸다. 원소 0~65,536개를 지원한다. `--point`와 `--columns` 중 하나만 지정하고 `--emit`은 단일 지점에만 허용한다.
- 구현 전 4건 실패. 전용 tsc와 `node --import tsx --test packages/cli/tests/{fields,field-columns,conditions,spatial-review}.test.ts` 17건 통과. 보간 세 방식과 반복 좌표가 단일 조회와 같고, 잘못된 축·배열 길이·상한 초과에서 부분 결과가 없다. `npm --prefix packages/cli run test:schemas`는 538개 컴파일, 수락 296건·거부 566건 통과. H80b 수정 후 설치 가이드 85개·링크 60개·Chrome Worker 응답 78건이 통과했다. 능선 기온은 단일 1.5°C, 경로 [−10, 1.5, 8]°C였다.
- 외부로 대량 스트림을 전송하지 않는다. 다음은 새 코어의 다중 원본 신호 정보를 `explain`과 재생이 누락하지 않고 계기판 값과 진단이 검사기·SDK와 같은지 확인한다.

## 2026-12-20 KST · H80b · 패키지에 SDK의 전이 타입 선언 포함

- `packages/cli/build.mjs`, `tests/consumer.mjs`, `guides/sdk.ko.md`. 새 옵션 조건 예제를 완결된 SDK 프로그램으로 만들고 설치본에서 JS 예제 두 개를 모두 실행한다. 공개 타입 검사도 설치 직후 수행한다. SDK의 패키지 경계로 바꾼 어댑터를 기준으로 TypeScript의 `--listFilesOnly`가 공개 진입점에서 참조하는 모든 CLI 타입을 수집한다.
- `npm --prefix packages/cli run test:browser`가 JS 예제 개수에서 실패했다. 예제를 수정한 다음 설치본에서 `./conditions.js`의 선언을 못 찾는 TS2307도 재현했다. 두 번째 문제는 공개 선언 파일의 수동 목록을 제거해 해결했다. `npm --prefix packages/cli run build` 후 `node packages/cli/tests/consumer.mjs --browser`로 설치 타입·가이드·Worker 통과(`phase-h81-{build,browser}.json`). 타입 13개에 `conditions.d.ts`가 포함된다. `ArgumentCondition`의 정상 배열과 잘못된 문자열을 독립 TypeScript 소비 프로젝트에서 구별했다.
- npm 공개 배포는 수행하지 않는다. 다음은 함께 설치 시험한 좌표열 조회를 개별 조회·오류 위치·개수 한도와 대조해 기록한다.

## 2026-12-20 KST · H80a · 별도 JSON Schema 구현으로 명령과 응답 검사

- `packages/cli/tests/schema-contracts.mjs`, `package.json`, README. 기본·작업 공간 등록소의 각 요청과 응답을 격리 경로에 내보낸다. 코어 세션에서 제공한 `tests/check-schemas.go`를 `-mod=readonly`와 `GOPROXY=off`로 빌드해 별도 프로세스에서 검증한다. 저장소의 코어 스키마·Go 모듈과 배포 패키지는 수정하지 않는다.
- `npm --prefix packages/cli run test:schemas` 통과. 269개 동작의 스키마 538개 컴파일, 수락 294건·거부 564건 모두 기대대로 판정(`phase-h80a-repeat.log`). 전체 요청·응답의 공통 오류 계약, 실제 Scout·낙하·공간 조회·신호·단위 결과, 잘못된 진단 위치, PCM 16가지, 녹화·포트 등의 인자 조합을 포함한다. 모든 개별 동작의 정상 실행을 의미하지 않는다. 개발자 검사에만 로컬 Go와 모듈 캐시가 필요하다.
- 다음은 `query field --columns`를 `readMany`에 연결한다. 같은 위치의 개별 결과와 수치가 같고, 오류 한 건이 있으면 결과 없이 해당 인덱스를 가리켜야 한다.

## 2026-12-20 KST · H80 · 옵션 조합을 저장·연결·실행 전에 검사

- `packages/cli/src/{conditions,registry,index,service,argv,cli}.ts`의 `conditions`를 `src/{measures,pcm,pcm-stream,port-authoring,recordings}.ts`에 적용하고 `tests/conditions.test.ts`와 두 가이드를 추가·갱신했다. 등록 시 참조 이름과 선택지를 검증하고 규칙 배열을 복사·동결한다. 같은 조건에서 도움말, 실행용 Zod 검사와 이식 가능한 `allOf`·`anyOf`를 생성한다.
- 이전에는 `compose measure convert --stdin --emit-command`가 `--to` 없이 성공했다. 구현 전 5건 실패, 확장 예제에서 전역 `--format` 이름 충돌을 확인해 `--encoding`으로 교정했다. `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`, `node --import tsx --test packages/cli/tests/{conditions,command-schema,pipeline,operand-pipeline,measures,pcm-stream,port-authoring,recordings,registry,registry-batch,requests}.test.ts` 52건과 셸 가이드 통과(`phase-h80-retry.log`·`phase-h80-sample.path`).
- `validate command`·`--emit-command`·직접 호출이 같은 코드와 경로를 반환한다. 잘못된 후속 명령에서 `validate/run pipeline` 모두 첫 파일 읽기 0회, 완료 단계 0개였다. 인자의 존재와 열거형·불리언 조건만 표현한다. 파일 내용·대상 유효성은 실행 단계에서 확인한다. 다음은 코어의 Go 검사기로 내보낸 요청·응답 스키마 전체와 실제 명령 사례를 독립 검증한다.

## 2026-12-20 KST · H79 · 위치별 공간 필드 조회와 단위 식 재사용

- `packages/cli/src/{core-field,fields,index}.ts`, `tests/{fields.test.ts,browser-sdk.mjs}`, README·명령 가이드. `validate/compile/inspect/query field`와 `get schema field|point|space|lattice|sample|field-summary|field-window`를 등록했다. 공개 `compileFieldResult`·`inspectField`·`plan.read`·`sample`을 사용한다. 선언을 반환할 때도 좌표를 먼저 검사하고 격자와 위치의 진단 원문을 분리한다.
- `node --import tsx --test packages/cli/tests/fields.test.ts` 구현 전 5건 실패, 구현 후 5건 통과. `scripts/inspect-game.ts`의 필드 스키마, IR, 요약과 같았다. 세 보간 방식, 영역 제한, 단위, 해상도·경계 오류, 권한과 읽기 횟수를 검사했다. 별도 셸에서 `query field --emit measure` → `compose measure convert --to K` → `query measure`로 기온 1.5°C와 274.65K 확인(`phase-h79-sample.path`).
- `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json` 통과. 직전 실행이 중단돼 `node --import tsx --test packages/cli/tests/*.test.ts`를 다시 실행해 408/408 통과(`phase-h79-repeat.log`). H78 배선 스키마도 통과했다. 설치본·브라우저는 여러 좌표 조회와 함께 재검사한다. 다음은 인자 간 조건을 등록소에 선언해 실행·저장·도움말·요청 스키마를 일치시키고 잘못된 후속 단계가 앞 문서를 읽지 않는지 확인한다.

## 2026-12-20 KST · H78 · 여러 파일과 시각별 입력으로 시나리오 조립

- `packages/cli/src/{core,declarations,scenario-authoring}.ts`, `tests/{scenario-authoring.test.ts,browser-sdk.mjs,consumer.mjs}`, README·명령 가이드. `compile meter|motion --emit feature`, `create cue`, `create/compose scenario`가 `gameFeatures.use`·`cueAt`·`scenarioResult`·`compileScenario`로 호출, 배선, 카탈로그, 시각별 입력을 조립한다. 조립 결과는 원문이고 IR에서는 호출을 복원할 수 없다. 역할별 순서와 오류 원본을 보존한다.
- 구현 전 5건 실패. 이어 상대 경로인 `height`의 원인이 시계 파일로 연결되는 현상을 재현해 기능 호출 전체를 원문 위치로 보냈다. 여러 문서에 걸친 총량 오류에는 임의의 위치를 지정하지 않는다. `node --import tsx --test packages/cli/tests/{scenario-authoring,scenario-wiring,clock}.test.ts` 15건 통과. 재구성한 낙하 원문·IR과 SDK, 1초 높이 97.875m, 같은 틱의 입력 순서, 원정대 카탈로그, 과수원 플러그인을 확인했다.
- `npm --prefix packages/cli run test:browser`의 시계 예제 누락을 고치고 설치 가이드 81개·링크 59개·Chrome 응답 76건 통과(`phase-h78-browser.json`). `node --import tsx --test packages/cli/tests/*.test.ts`는 403건 중 402건 통과. 코어 신호의 재귀 스키마가 실행 도중 바뀌어 배선 비교 한 건에서 `$defs` 차이가 났다. 편집 중 `signals/{schema,transform}.ts` 타입 오류도 관찰했다. 최신 원문으로 `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test packages/cli/tests/{scenario-wiring,signal-authoring,wiring,ports}.test.ts` 18건 통과. 다음은 공간 필드 단일 조회·측정식 변환을 검사기와 대조하고 전체 검사를 다시 실행한다.

## 2026-12-20 KST · H77 · 달력 시계 만들기와 양방향 시각 조회

- `packages/cli/src/{clock,core,declarations,discovery}.ts`, `tests/{clock.test.ts,browser-sdk.mjs}`, README·가이드. `create/compose/validate/compile/query clock`은 `instant`·`rate`·`compileClock`으로 조립한다. 검증 전달은 기존 표기를 유지하고 컴파일은 구간 표기를 정규화한다. `query clock`은 경과 초·해당 달력 시각과 선택한 Go 레이아웃을 반환한다. 유효하지 않은 시간대는 실패한 조정 입력에서 찾는다.
- 구현 전 4건 실패. 전용 tsc, `node --import tsx --test packages/cli/tests/{clock,completion,command-schema,wiring}.test.ts` 19/19. 서울 08시에서 10시 30분까지 2.5초, 3대 2 배율의 첫 도달 틱, 뉴욕 일광절약 시작일의 달력 하루와 24시간 차이, 파일·표준 입력 위치를 검증했다. 별도 임시 프로젝트에서 가이드 명령 통과(`phase-h77-sample.path`). 설치본·브라우저 확인은 시나리오 조립과 함께 진행한다.
- 게임·시나리오가 제공한 시계를 자동 교체하지 않는다. 다음은 시계와 기능 호출, 배선, 예약 입력으로 시나리오를 만들어 연동한 결과가 원문 및 공개 SDK와 일치하는지 검증한다.

## 2026-12-20 KST · H76 · 신호 변환·연결·배선과 게임 연결 검사

- `packages/cli/src/{connection,wiring,core-signals,declarations,measures,ports,signal-authoring}.ts`, `tests/{wiring.test.ts,audio-field.mjs,browser-sdk.mjs}`, `examples/gravity.remap.yaml`, README·가이드. `compose port`·`connect port`는 공개 스키마 순서대로 변환과 연결을 선언한다. `create/compose wiring`은 `wireResult`로 조립하고 `validate/compile wiring --game`은 `compileSignalsResult`로 전체 계약을 검사한다. 별도 게임과 배선의 오류 위치를 분리한다.
- `node --import tsx --test packages/cli/tests/wiring.test.ts` 구현 전 5건 실패, 전용 tsc와 5건 통과. 단위와 시계가 동시에 다를 때 엔진은 단위를 먼저 검사한다. 각각을 분리해 확인했다. SDK와 대조한 좌표계 반전, 선언 순서, 중복 쓰기, 단계 초과, 읽기 횟수도 확인했다. `npm --prefix packages/cli run test:browser` 설치 가이드 79개·링크 57개·Chrome 응답 74건 및 공간 필드 미리보기 검사 통과.
- `npm --prefix packages/cli run test:audio`는 보조 SDK로 만든 연결을 대조에만 쓴다. CLI로 직접 연결·배선·게임을 조립한 뒤 물소리와 바람 950구간에서 FFmpeg와 차이가 5×10⁻⁷dB 미만이며 중간 재개와 최종 상태가 일치했다(`phase-h76-{audio,browser}.json`). 게임 없는 연결은 구조만 검증한다. 다음은 달력 시각과 실행 초를 오가는 시계 선언을 작성해 실제 시나리오에서 재사용한다.

## 2026-12-20 KST · H75 · 입출력 선언과 엔티티·규칙 연결

- `packages/cli/src/{core-signals,ports,port-authoring,cadence,physical-authoring}.ts`, `tests/{port-authoring.test.ts,browser-sdk.mjs}`, 명령 가이드. `create port`는 공개 `signal`·`inlet`과 음량계·운동이 공유하는 시계를 사용한다. `attach port`는 엔티티에 `exposeResult`를 적용하고 규칙에 `requiresPortsResult`를 적용한다. 두 방향을 공개할 수 있고, 기존 포트와 같은 요구 조건은 한 번만 남는다.
- 구현 전 신규 3건 실패. 테스트에서 동사 앞에 둔 프로젝트 플래그와 선택 필드 타입 오류를 수정했다. `node --import tsx --test packages/cli/tests/{port-authoring,pcm,ports}.test.ts` 12건 통과. 입력 묶음·변환된 신호·원래 초기값·기존 요구 조건과의 충돌을 각각 원문에서 찾는다. `Walker.stride` 작성부터 `Walker#move` 사용처 확인까지 별도 임시 프로젝트에서 실행했다.
- `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`, `node --import tsx --test packages/cli/tests/*.test.ts` 전부 통과(388/388, `artifacts/cli/phase-h75.log`). 앞서 편집과 겹친 세 파일도 통과했다. 포트 연결은 새 선언만 반환하고 바깥 참조는 전체 게임에서 검사한다. 다음은 변환·연결·배선 조립을 CLI로 완결해 SDK와 대조하고 새 브라우저 시험도 함께 실행한다.

## 2026-12-20 KST · H74a · 공간 필드의 설치 경로와 온도차

- `packages/cli/build.mjs`의 공개 경로 표, `examples/ridge.{air,point}.json`, `tests/{consumer.mjs,temperature.test.ts}`, 명령 가이드. `npm --prefix packages/cli run build`가 `Missing public engine export for .../field/index.js`로 실패한 뒤 `everlight-engine/field` 매핑을 추가해 성공했다. 공간 필드 원문 검토용 `src/{core,review}.ts`·`tests/spatial-review.test.ts`는 코어 세션의 `f64c8cc`다.
- 이전 엔진 압축 파일에서 `everlight preview source -f node_modules/@everlight/cli/examples/ridge.air.json --json`에 해당하는 표준 입력 검사가 `schema.invalid`·`entities`를 반환했다. 다시 만든 코어 0.2.0(32,795,307바이트)을 독립 설치한 후 같은 필드에서 `scalarField`·−10~8°C, `query measure`에서 1.5°C, `inspect port`에서 `Link#physics`를 확인했다(`phase-h74-field-smoke{,-old}.json`). 이 연동 대기는 해소됐다.
- 전용 tsc, `node --import tsx --test packages/cli/tests/temperature.test.ts` 2건, `npm --prefix packages/cli run test:browser` 설치 가이드 77개·Chrome 응답 70건 통과. `consumer.mjs`에 추가한 미리보기 재검사는 다음 설치 시험에도 포함한다. 다음은 포트를 작성해 엔티티와 규칙에 연결하고 각 파일의 오류 위치를 분리한다.

## 2026-12-20 KST · H74 · 공개 포트와 연결된 규칙의 양방향 조회

- `packages/cli/src/{core-signals,ports,members,declarations}.ts`, `tests/{ports.test.ts,browser-sdk.mjs}`, README·명령 가이드. `get ports`의 단위·소유자·방향 필터와 페이지, `inspect port`의 규칙별 사용처, `explain rule`의 요구 조건, `export port --emit contract|signal|inlet`을 같은 IR에서 읽는다. 공개 조건이 없는 칸은 추정하지 않는다. 세션 내용을 바꾸지 않는다.
- 구현 전 5건 실패. 전용 tsc와 `node --import tsx --test packages/cli/tests/{ports,signal-authoring}.test.ts` 8건 통과. `npm --prefix packages/cli run test:browser`에서 설치본 문서 예제 76개, 링크 56개, Chrome Worker 응답 70건이 통과했다(`phase-h74-browser.json`). 이 빌드 후 다른 세션의 공간 필드 추가와 겹친 가져오기를 별도 포트 어댑터로 옮겼다.
- `node --import tsx --test packages/cli/tests/*.test.ts`에서는 공간 필드 어댑터 편집 중 `fieldSummarySchema` 모듈 로딩이 한 파일에서 실패했다(`phase-h74.log`). 위 8건에 해당 파일 전체를 포함했다. 전체 재검사는 다음 단위에서 수행한다. 다음은 새 코어 공개 경로 `everlight-engine/field`를 빌드에 연결하고 설치본에서 포트·필드 양쪽을 확인한다.

## 2026-12-20 KST · H73 · 시나리오의 연결 정보와 시계 경계

- `packages/cli/src/{core,program,declarations}.ts`, `examples/fall.scenario.yaml`, `tests/{scenario-wiring.test.ts,browser-sdk.mjs}`, `guides/commands.ko.md`. `compileScenario`의 `links`를 원문에서만 전달한다. `validate`는 연결 수, `explain`·`simulate`·`replay`는 규칙·주소·범위를 제공한다. 실행 결과 스키마도 리소스별로 구분하고 `get schema wiring`을 추가했다. IR에서 연결을 역추정하지 않는다.
- 구현 전 검증·재생에서 연결이 누락된 두 실패를 확인했다. `node --import tsx --test packages/cli/tests/scenario-wiring.test.ts` 5건과 전용 tsc 통과. 기존 검사기와 1초 전체 추적, 0.5초 시계 경계, 원문과 IR의 재생, 스냅샷·세션 재개, 잘못된 배선 네 종류의 경로와 파일 보존을 대조했다. `npm --prefix packages/cli run test:browser`에서 예제 셸 변수가 과수원 선언을 덮어쓴 문제를 고쳤다. 설치본 가이드 75개, 실제 Chrome Worker 응답 69건 통과(`artifacts/cli/phase-h73-browser.json`).
- `node --import tsx --test packages/cli/tests/*.test.ts` 최초 375/377. 코어가 `packages/engine/src/field/grid.ts:67`에서 작성 중이어서 두 프로세스가 `Unexpected end of file`로 종료했다. 코어 변경 없이 저장 후 `node --import tsx --test packages/cli/tests/{rooms,stream-contacts}.test.ts` 5/5(`phase-h73{,-retry}.log`). 다음은 공개 포트만 조회·추출하고 규칙별 사용처를 확인한 뒤 전용 전체 검사를 재실행한다.

## 2026-12-20 KST · H72 · 생성한 운동 규칙에서 원문의 높이·속도까지 추적

- `packages/cli/src/{core,program}.ts`, `tests/{motion-locations.test.ts,browser-sdk.mjs}`, `guides/commands.ko.md`. 코어 `motionSource`를 등록해 실행과 엔티티 조회의 `math.nonFinite`가 실패한 대입식의 원문을 가리키게 했다. 중단 상태·코어 경로를 보존하고 잘못된 이벤트는 별도 재생 파일에서 찾는다.
- `node --import tsx --test packages/cli/tests/motion-locations.test.ts` 3건 및 CLI 전용 tsc 통과. 변경 전 원문 위치가 누락된 것을 확인했다. JSON·YAML 결과를 공개 `reviewer().preview`와 대조했다. `npm --prefix packages/cli run test:browser` 설치 시나리오·문서 예제 74개·실제 Chrome Worker와 CLI 응답 68건 통과(`artifacts/cli/phase-h72-browser.json`). 전체 TypeScript 테스트는 다음 단위와 함께 재실행한다.
- 이번 위치 매핑은 독립 운동 선언 범위다. 다음은 `compileScenario`가 제공하는 배선을 검증·그래프·재생에 노출하고, 배포 IR 재생 상태가 원문과 일치하면서 원문에만 있는 연결을 만들어내지 않는지 확인한다.

## 2026-12-20 KST · H71a · 물소리와 바람에서 측정한 신호를 실제 게임에 재생

- `packages/cli/tests/audio-field.mjs`, `package.json`, README. `npm --prefix packages/cli run test:audio`는 FFmpeg·FFprobe로 `examples/studio/assets/field-audio/{water,wind}.ogg`를 디코딩하고 독립적인 `astats`를 구한다. CLI로 물체·음량계와 두 포트를 꺼내 공개 `atTick/remap/bind`로 연결하고, CLI로 게임·신호 조립과 측정·재생·스냅샷 복원을 실행한다. 원본은 읽기만 하며 임시 PCM은 닫은 뒤 지운다.
- 48 kHz 스테레오 물소리 40초(1,920,000프레임)와 바람 55초(2,640,000프레임)를 파일과 표준 입력에서 대조했다. 100ms 구간 400+550개 각각에서 RMS와 피크 기록이 일치하고 FFmpeg와의 최대 차이는 모두 5×10⁻⁷ dB 미만이었다. 20.015초·27.515초 복원 결과가 처음부터 재생한 최종 상태와 같았다. FFmpeg 수치로 따로 계산한 높이와 속도의 최대 차이는 6.78×10⁻⁷m와 7.11×10⁻⁸m/s 미만이다. `artifacts/cli/phase-h71a-audio.{log,json}` 참조.
- 압축 음원 디코딩은 시험 도구의 역할이다. 현재 별도 스크립트에서 신호 바인딩 한 건은 공개 SDK로 조립한다. 다음은 새 `motionSource`로 생성된 운동 규칙의 높이·속도 오류를 원문에 연결하고 별도 입력 기록에는 실제 입력 위치가 남는지 확인하는 일이다.

## 2026-12-20 KST · H71 · 인터리브 Float32 파일과 바이너리 파이프

- `packages/cli/src/{pcm,pcm-stream,node,main,protocol,service,cli,options,pipeline}.ts`, `tests/{process.ts,pcm-stream.test.ts,browser-sdk.mjs}`, `examples/worker.mjs`와 두 가이드. `query meter --pcm - --encoding f32le --sample-rate 48000 --channels 2`는 인터리브 표본을 채널로 나눠 `MeterPlan.stream`으로 누적한다. `readChunks`와 `stdinBytes`는 호스트가 명시적으로 제공한다. Node 파일은 경로·크기·종류를 검사한 뒤 64 KiB 단위로 읽는다. 브라우저 예제는 제공받은 `Uint8Array`만 사용한다.
- `node --import tsx --test packages/cli/tests/pcm-stream.test.ts` 구현 전 실패한 6건 통과. 1바이트부터 불규칙한 크기의 입력과 배열 오프셋, 파일·파이프 일치, 잘린 프레임, 잘못된 표본의 바이트 위치, 4,096건 경계, 권한·취소·시간 초과·경로 이탈·첫 단계의 표준 입력 소유권을 대조했다. 오류가 발생하면 앞의 구간도 반환하지 않는다. 제한은 256 MiB, 1~32채널이다. 외부 디코더는 호출하지 않는다.
- `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`, `node --import tsx --test packages/cli/tests/*.test.ts` 369건, `npm --prefix packages/cli run test:browser` 설치 예제 74블록·링크 55개·Chrome 67응답 통과. `artifacts/cli/phase-h71{,-focus,-before}.log`, `phase-h71-browser.json` 참조. 코어 세션이 별도로 작성한 `996e79c`의 `src/{core,review}.ts`와 `tests/part-review.test.ts`는 이 작업에서 제외했다. 해당 공개 API를 담은 코어 배포본으로 검증했다. 다음은 저장소의 두 녹음을 FFmpeg와 대조하고 신호로 구동한 자유 낙하의 최종 상태를 수치로 확인하는 일이다.

## 2026-12-20 KST · H70a · 설치 안내와 패키지 문서 링크 검증

- 공유 브랜치에서 기존 커밋의 식별자가 바뀌었다. `git diff --exit-code a6d2085 442433d -- packages/cli docs/features/verb-first-cli/progress.ko.md` 차이 없음. 변경 시점까지 CLI 커밋 94건. H67–69의 새 식별자는 차례로 `32009a1`, `861943d`, `442433d`였다. 이전 기록의 해시는 작업 당시 기준이다. 현재 이력은 `git log --oneline -- packages/cli docs/features/verb-first-cli/progress.ko.md`로 확인한다.
- `packages/cli/README.md` 첫 조회를 앞으로 옮기고 설치에 필요한 공개 API와 작업별 예제 링크를 정리했다. `tests/{guide-links,consumer}.mjs`에서 설치한 README의 원문, 세 문서의 로컬 파일과 제목을 대조한다. `npm --prefix packages/cli run test:consumer` 설치 링크 55개와 예제 73블록 통과. 사본의 잘못된 제목·패키지 밖 경로·누락 파일은 거부했다. `artifacts/cli/phase-h70a-{consumer,links}.json` 참조.
- 링크 검사는 현재 형식의 로컬 인라인 링크와 단순 제목을 다룬다. 외부 주소는 검사하지 않는다. 다음은 `query meter --encoding f32le`에 실제 디코딩한 입력을 넘겨 묶음 경계·표준 입력·권한·정상 종료와 오류 시 자원 회수를 검증하는 일이다.

## 2026-12-20 KST · H70 · 채널별 PCM 측정과 단위 식으로 물체 만들기

- `packages/cli/src/{core,declarations,physical-authoring,pcm}.ts`, `tests/{pcm.test.ts,browser-sdk.mjs}`, `examples/chorus.pcm.yaml`, README와 명령 가이드. `create meter`는 공개 주기와 RMS·피크를 사용한다. `create motion`은 높이·중력·선택 속도·허용 범위의 원문을 따로 추적하고 코어 `motionOptions`의 기본값을 적용한다. `query meter --pcm <경로>`는 원본 숫자 범위를 검사한 뒤 Float32 채널을 `MeterPlan.read`에 넘긴다.
- `node --import tsx --test packages/cli/tests/pcm.test.ts` 4건이 구현 전 실패하고 이후 통과했다. 반대 위상 스테레오에서 진폭 0.5와 0을 얻고 끝의 불완전 프레임은 `pending`에만 남았다. 500ms 구간에 3번 측정한 피크, 표준 입력 충돌, 범위 초과·채널 길이·4,097건 거부와 나눗셈 오류의 원문을 확인했다. 첫 타입 검사에서 테스트의 이벤트 타입을 좁게 가정한 문제를 수정했다. 코어 `signals/ports.ts`의 시간 타입 불일치는 코어 변경 후 해소됐다.
- `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`, `node --import tsx --test packages/cli/tests/*.test.ts` 361건, `npm --prefix packages/cli run test:browser` 예제 73블록·Chrome 66응답 통과. `artifacts/cli/phase-h70{,-focus,-before}.log`, `phase-h70-browser.json` 참조. 미완성 구간의 누적량은 명령 사이에 이어지지 않는다. 다음은 변경된 이력에 맞게 설치 안내에서 커밋 해시 의존을 없애고 설치한 패키지의 모든 문서 링크를 확인하는 일이다.

## 2026-12-20 KST · H69 · 음량계와 수직 운동의 독립 실행과 포트 추출

- `packages/cli/src/{core,program,declarations}.ts`, `examples/{music.meter,stone.motion}.yaml`, `tests/{audio-motion.test.ts,pipeline.test.ts,browser-sdk.mjs}`, README와 명령 가이드. `validate/compile/explain/simulate/replay meter|motion`은 `compileMeterResult`, `compileMotionResult`와 `compileGame(game(part.entity))`를 호출한다. `compile --emit entity|amplitude|gravity`로 도메인 선언의 엔티티 또는 포트를 재사용한다. 입력 기록의 위치를 유지하고 생성된 규칙에 원문 위치를 붙이지 않는다.
- `node --import tsx --test packages/cli/tests/audio-motion.test.ts` 4건은 구현 전 실패했고, 이후 검사기 스키마·IR·그래프·변경에 일치했다. 100m에서 초당 60회 4m/s²로 떨어지는 물체는 1초 뒤 98m, −4m/s였다. 스냅샷과 세션 복원도 같았다. 직접 측정한 반대 위상 두 채널의 첫 진폭은 0.5였다. `npm --prefix packages/cli run test:browser` 설치 예제 71블록·Chrome 64응답 통과.
- 처음에는 CLI 테스트 확장 두 개가 새 리소스 `meter`와 충돌했다. 확장을 `document-length`·`feature-count`로 명명하고 파이프라인 7건을 재검증했다. 코어의 공개 심볼 변경 도중 `fits`·`compileMeterResult`를 읽지 못한 실행과 작업 공간 검사 프로세스의 시간 초과가 있었다. 최신 상태에서 시간 제한과 기존 동작 단언을 그대로 두고 `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json` 및 `node --import tsx --test packages/cli/tests/*.test.ts` 357건 통과. `artifacts/cli/phase-h69{,-focus,-focus2,-recheck}.log`와 `phase-h69-browser.json` 참조. 다음은 `MeterPlan.read`에 PCM을 전달해 `--emit replay`로 다시 실행하고 완성되지 않은 구간과 잘못된 표본을 구분하는 일이다.

## 2026-12-20 KST · H68 · 저장 시점과 이후의 엔티티·수식 직접 조회

- `packages/cli/src/{program,checkpoints,entities,timers,observations}.ts`, `tests/{projections.test.ts,browser-sdk.mjs}`, README와 명령 가이드. `inspect entity`, `get entities`, `query formula|predicate`와 타이머 조회는 파일이나 표준 입력을 한 번 읽고 `restoreGame` 또는 새 프로그램을 선택한다. 복원된 게임에서 조회할 엔티티와 수식의 유효성을 먼저 확인하고 절대 시각까지 진행한 뒤 항상 실행을 닫는다. `explain`은 현재 시각을 진행하지 않고 선언만 읽는다.
- `node --import tsx --test packages/cli/tests/projections.test.ts` 4건이 구현 전 실패하고 이후 통과했다. 저장된 5초에서 5.5초로 진행해 속도 3.2·`cold` 1회·식 12.5, 이전 시각 거부, 잘못된 커서·식의 위치, `heat.offline` 중단 시 West 한 명의 변경과 출력, 파일 보존과 충돌 인자의 무열람을 검증했다. `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`과 `node --import tsx --test packages/cli/tests/*.test.ts` 353건 통과. `artifacts/cli/phase-h68{,-focus,-before}.log` 참조.
- `npm --prefix packages/cli run test:browser` 첫 실행에서 새 `works/features.ts`가 가져오는 `domainFeatures`가 기존 `everlight-engine-0.2.0.tgz`에 없어 설치한 Worker 번들이 실패했다. 코어 세션의 `1ea011e`에 대응하는 공개 tarball을 확인한 뒤 재실행해 예제 70블록과 Chrome 62응답을 통과했다. `artifacts/cli/phase-h68-browser.json` 참조. 스냅샷 단독으로 과거 이력·공간 물체·달력은 복원하지 않는다. 다음은 `meter`와 `motion`을 엔진 검사기의 실행과 IR에 맞춰 독립적으로 컴파일하고 포트를 내보내는 일이다.

## 2026-12-20 KST · H67 · 게임 구성 요소와 연결된 규칙 찾아 다시 쓰기

- `packages/cli/src/{members,entities,declarations,system-authoring,plan-source}.ts`, `tests/{members.test.ts,browser-sdk.mjs}`, README와 명령 가이드. `get systems|components|rules`, `explain rule`, `export entity|component|system|rule`이 연결된 게임의 선언과 규칙 경로를 읽는다. 파일 하나당 한 번만 읽고, 엔진을 진행하거나 네트워크 권한을 열지 않는다. 저장된 세션의 버전과 구성 변화를 확인할 수 있다.
- `node --import tsx --test packages/cli/tests/members.test.ts`. 첫 4건 실패를 확인한 뒤 통과시켰고, 다섯 번째 입력군의 시나리오 카탈로그 누락은 실제 `--data works/data/catalog.json`으로 수정했다. West에 연결된 규칙을 다른 시스템에 이식해 East에서 1초에 60장을 촬영했다. 세션에 새 엔티티가 들어오면 시스템 매치가 0→2로 늘고, 저장값이 5인 필드도 내보내는 선언의 초기값은 4다.
- `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json`, `node --import tsx --test packages/cli/tests/*.test.ts` 349건 및 `npm --prefix packages/cli run test:browser` 설치 예제 69블록·Chrome 60응답 통과. 첫 전체 실행은 코어 `0990724` 추가 전후의 기능 목록이 프로세스 간 달라 파이프라인 오류 대조 1건 실패했다. 소스·단언 변경 없이 해당 건과 전체를 다시 실행해 통과했다. `artifacts/cli/phase-h67{,-drift}.log`, `phase-h67-browser.json` 참고. 구조 조회가 읽는 스냅샷의 실제 진행 상태는 미지원. 다음에는 복원된 실제 상태에서 5.5초의 Scout와 수식을 원본 재생과 대조한다.

## 2026-12-20 KST · H65–66 · 단위·시계·좌표가 있는 신호의 조립, 실행, 원문 검사

- `packages/cli/src/{core,program,input,declarations,review,signal-authoring}.ts`와 `build.mjs`, `examples/gravity.signals.yaml`, README·명령 가이드, `tests/{signals,signal-authoring,source-definitions}.test.ts`와 `tests/browser-sdk.mjs`. `effb3a9`의 `signalsResult`·`signals`·`compileSignalsResult`로 `create/compose/validate/compile/explain/simulate/replay signals`를 지원한다. `compile signals`는 독립 게임을 반환한다. `source.diagnoseWith(plan.sourcePath)`로 실행 경로와 제작 위치를 분리한다. `0c7a70e`의 단위·신호 미리보기, 자동 완성과 참조 위치를 공개 검사기로 대조했다.
- 첫 실행 4건, 조립 3건 실패와 두 `preview source` 결과의 `command.result`를 확인했다. `node --import tsx --test`로 위 TS 파일을 각각 검사해 5건·3건·4건, A의 타입 검사 및 전체 344건 통과. `npm --prefix packages/cli run test:browser` 설치본 예제 68개, Chrome 응답 58개와 워커 검사 통과. 실제 stdio LSP, `scripts/inspect-game.ts`의 스키마·IR·추적, 재생 녹화, 스냅샷과 세션을 비교했다.
- 음악 진폭 0.5와 긴장도 0.75가 물리 시계 60틱에서 각각 중력 11m/s²와 표시판 0.75로 연결된다. 한 입력이 범위를 벗어나면 두 쓰기가 모두 거부되고 이후 틱에서 회복한다. 신호를 컴파일해 저장한 게임은 신호 원문의 범위를 갖지 않는다. `artifacts/cli/phase-h{65-before,65-authoring-before,65-focus,66-before,66-focus,66-lsp,65-66}.log`와 `phase-h65-66-browser.json`. 다음은 실행하지 않고 게임·저장 세션의 엔티티, 컴포넌트, 시스템, 규칙을 찾아 다시 쓸 수 있는 선언을 내보내는 것이다.

## 2026-12-20 KST · H64 · 단위 있는 계산식의 조립과 실제 결과 조회

- `packages/cli/src/{core,index,measures}.ts`, `build.mjs`, `tests/{measures.test.ts,browser-sdk.mjs}`, `examples/{cruise.measure,gravity.ranges}.yaml`, README와 명령 가이드. 공개 `everlight-engine/units`의 `quantity`, `measureResult`와 스키마를 사용한다. `create measure`로 값을 만들고 `compose measure`로 더하기·빼기·곱하기·나누기·단위 변환·구간 변환 식을 보존한다. `validate measure --pass-through`는 식을, `query measure`는 값을 전달한다. 계산 오류의 경로는 합성된 식, 진단 위치는 피연산자 파일 기준이다.
- `node --import tsx --test packages/cli/tests/measures.test.ts` 초기 실패 4건 후 4건 통과. 100m ÷ 5s = 20m/s = 72km/h, 정규화 0.5 → 11m/s², 부호 있는 0, 0 나눗셈·단위 오류·범위 초과와 양쪽 파일 원문을 검사했다. `scripts/inspect-game.ts`와 구조 스키마·IR·계산값 일치. 브라우저 비교에서 의도한 잘못된 변환의 종료 코드를 1로 지정한 뒤 `npm --prefix packages/cli run test:browser` 설치본 예제 66개, Chrome 응답 52개와 실제 워커 통과.
- 첫 전체 검사 2건 실패는 H63a에서 수정했다. 다시 실행 중 `packages/engine/src/language/index.ts`가 작업 중인 `reviewer`를 한 차례 불러오지 못했다. 원본에서 내보내기를 확인한 뒤 변경 없이 해당 테스트와 A의 타입 검사·전체 336건 통과. `artifacts/cli/phase-h64{-before,-focus,,-current,-request,-retry}.log`, `phase-h64-browser.json`. 다음은 `effb3a9`의 신호를 독립 게임으로 컴파일하고 `preview source`의 단위·연결 결과를 코어와 대조한다.

## 2026-12-20 KST · H63a · 진단 콜백의 위치 변환 인자 분리

- `packages/cli/src/program.ts`와 `tests/error-handling.test.ts`. 병렬 작업 중 `declarationSource.diagnose`에 선택적 경로 변환 함수가 추가되자 `Array.map`의 두 번째 인자였던 배열 순번이 호출되어 스냅샷의 원래 오류가 가려졌다. CLI는 진단기마다 오류 한 건만 전달한다.
- H64 전체 실행 중 2건 실패. `node --import tsx --test --test-name-pattern='a failed handler retains' packages/cli/tests/error-handling.test.ts`에서 `route.none` 대신 `command.invalid`와 `project is not a function`을 재현했다. 인자 수 회귀 테스트도 3개 전달을 확인했다. 수정 후 전용 타입 검사와 `node --import tsx --test` 뒤에 `packages/cli/tests/error-handling.test.ts`, `packages/cli/tests/resume-locations.test.ts`를 각각 지정해 4건·2건 통과. 원래 오류와 원인, 소비 위치와 Studio 선택이 보존된다.
- `artifacts/cli/phase-h64-{handler,arity-before,handler-after,resume-after}.log`. 다음은 H64 변경과 함께 전체 검사 및 최신 코어 설치본을 다시 검증한다.

## 2026-12-20 KST · H63 · 시스템 규칙 합성과 나중에 합류하는 엔티티

- `packages/cli/src/{core,declarations,system-authoring}.ts`, `tests/{system-authoring.test.ts,browser-sdk.mjs}`, `examples/{sprint,lap}.rule.yaml`, README와 명령 가이드. `create system Pace --query '["distance","stride"]' -f examples/sprint.rule.yaml`로 규칙을 만들고 `compose system`으로 추가한다. `matching`, `systemResult`, `dynamic`과 게임의 실제 스키마를 쓴다. `validate system`은 선언, `compose game`은 시스템과 엔티티의 연결을 확인한다.
- `node --import tsx --test packages/cli/tests/system-authoring.test.ts` 첫 3건 실패 후 3건, A의 전용 타입 검사와 전체 331건, `npm --prefix packages/cli run test:browser`의 설치본 예제 65개·Chrome 응답 50개·워커 검사 통과. `--allow-empty`로 만든 시스템에 125ms에 합류한 선수의 2Hz 타이머는 625ms부터 시작한다. 실제 `Simulation.edit`과 세션 체크포인트가 일치했다.
- `artifacts/cli/phase-h63{-before,-focus,}.log`와 `phase-h63-browser.json`. 합계 128개를 넘는 규칙의 오류에는 한 파일만 원인으로 표시하지 않는다. 다음은 코어 `e4019ee`의 `measureResult`로 단위 있는 식을 합성하고, 검사기와 값·스키마·실패 지점을 대조한다.

## 2026-12-20 KST · H62 · 기록과 시드별 실험에 구간당 관찰 횟수 지정

- `packages/cli/src/{core,recordings}.ts`, `tests/{recording-frequency.test.ts,browser-trials.mjs}`, `examples/shutter.entity.yaml`, README와 명령 가이드. `create recording --frequency 60`과 `--frequency 60000 --window 1001s`가 코어 `1061b75`의 `frequency`를 사용한다. 횟수는 기록의 공개 스키마, 시각은 엔진의 기간·시간 변환과 재생 스케줄러로 검사한다. `--step`과 함께 지정하거나 횟수 없이 구간만 지정하면 원본 파일을 열기 전에 거절한다.
- `node --import tsx --test packages/cli/tests/recording-frequency.test.ts` 구현 전 실패 4건에서 모두 통과, A의 타입 검사와 전체 328건 통과. 1초간 60Hz 타이머와 같은 관찰 주기는 61프레임, 고정 간격 `1/60`초는 119프레임이다. 반복 관찰·잘린 페이지·서로 다른 시드 2개에 대해 공개 재생 계획, 순차 실행과 Node 워커 2개를 대조했다. 잘못된 관찰 횟수와 구간은 기록과 실험 행의 원문을 가리킨다.
- `npm --prefix packages/cli run test:browser` 설치본 예제 64개·Chrome 응답 48개, 60,000회/1,001초 명세의 Web Worker 실행·취소·시간 초과·재실행을 확인했다. `artifacts/cli/phase-h62{-before,-focus,}.log`, `phase-h62-browser.json`. 구간당 횟수가 모든 중단·입력을 포함한 프레임 수를 뜻하지는 않는다. 다음은 `systemResult`로 시스템을 조립해 빈 조회 결과의 정책과 세션 합류 시각을 검사한다.

## 2026-12-20 KST · H61 · 게임 조각 합성, 교체와 원본 추적

- `packages/cli/src/{core,declarations,recipes,game-authoring}.ts`와 `tests/{game-authoring.test.ts,browser-sdk.mjs}`, README와 명령 가이드. 공개 `fragmentSchema`, `gameResult`와 `compileGameResult`로 `create game`, `compose game`, `override game`을 연결했다. 빈 게임, 조각·배열, 호출에서 여러 부품이 나온 경우와 조립 결과를 다시 입력할 수 있다. 원본은 쓰지 않는다. 컴파일 오류가 나면 이미 펼친 데이터에 한해 `expandGame`의 위치 추적을 사용한다. 기능과 파일 읽기를 반복하지 않는다.
- `node --import tsx --test packages/cli/tests/game-authoring.test.ts` 첫 4건과 기존 `composition.kind` 회귀 1건의 실패를 확인한 뒤 수정했다. 문서 사이 교체, 배열 안 게임, 미지정·중복 ID, 플러그인 호출 옵션과 BOM·한글·CRLF 범위를 검사했다. A의 전용 타입 검사·전체 324건, `npm --prefix packages/cli run test:browser` 설치본 예제 63개·Chrome 응답 48개 및 실제 워커 검증 통과. `artifacts/cli/phase-h61{-before,-focus,-kinds,}.log`, `phase-h61-browser.json`.
- 시스템이 참조하는 다른 조각은 합친 게임에서 검증한다. 선택한 패키지의 실행 코드는 신뢰하는 호스트가 공급한다. 다음은 `1061b75`의 관찰 주기로 60Hz 게임의 기록·재생과 시드별 워커 결과가 공개 코어와 일치하는지 확인한다.

## 2026-12-20 KST · H60a · 표시된 월드와 엄격한 실행 검사의 오류 처리

- `packages/cli/src/{headless,world}.ts`, `tests/world-playback.test.ts`와 명령 가이드. 코어 `50466c3`이 이미 소비한 작업 다음으로 진행하면 `run world`·`run project`는 표시된 프레임, 최근 진단과 그 원문 범위를 보여 준다. `simulate world`는 `--trace` 유무와 관계없이 첫 미처리 오류를 반환한다. 최근 기록에서 일부가 밀려나면 추적과 같은 비공개 실행으로 확인한다.
- H60의 1건과 추가한 3건 실패 뒤 `node --import tsx --test packages/cli/tests/world-playback.test.ts` 3건, A의 전용 타입 검사와 전체 320건 통과. 0초와 1초의 거부 직후 한 건씩 적용, 처리한 오류와 처리하지 못한 오류, 601건 중 첫 실패 보존, 프로젝트 원문과 월드 원문을 검사했다. `npm --prefix packages/cli run test:worlds` 11개와 `npm --prefix packages/cli run test:browser` 설치본 예제 62개·Chrome 응답 46개도 통과했다.
- `artifacts/cli/phase-h60{-world-before,-world-focus,-current,-worlds}.log`, `phase-h60-world-browser.json`. 타임라인의 이력 한도는 코어가 관리한다. 다음은 `create game`·`compose game`·`override game`에서 입력 순서와 교체 위치의 보존, 실패한 게임 부품의 파일과 실제 선언 경로를 확인한다.

## 2026-12-20 KST · H60 · 빈 엔티티의 부품 조립과 이름 있는 멤버 교체

- `packages/cli/src/{core,entities,entity-authoring,recipes}.ts`, `examples/{walker.parts,runner.replacements}.yaml`, `tests/{entity-authoring.test.ts,browser-sdk.mjs}`, README와 명령 가이드. 코어 `7332141`의 `entityResult`와 `override`를 사용해 `validate entity`, `compose entity`의 배열 입력과 `override entity`를 추가했다. 템플릿 자체를 먼저 검증한다. 게임 연결 전에 외부 참조를 유지하고, 실패한 멤버의 실제 파일과 목록 위치를 반환한다. 세 스키마를 등록했다.
- 구현 전 4건 실패, 선택형 규칙 ID에 대한 테스트 타입을 수정한 다음 `node --import tsx --test packages/cli/tests/entity-authoring.test.ts` 4건과 전용 타입 검사를 통과했다. `npm --prefix packages/cli run test:browser`에서 설치본 가이드 61개·Chrome 응답 46개 통과. 보행자와 달리기 선수는 2초 뒤 각각 4칸, 12칸 이동한다.
- `artifacts/cli/phase-h60{,-before,-focus}.log`, `phase-h60-browser.json`. 첫 전체 검사 316/317. 새 코어 타임라인이 오류를 소비하고 재개하면서 기존 `simulate world`의 실패 검사가 깨졌다. 다음은 실행과 검사용 동작을 구분하고 양쪽에서 원문 위치를 검증한 뒤 전체를 다시 검사한다.

## 2026-12-20 KST · H59 · 게임·스냅샷·세션의 타이머와 재개 지점

- `packages/cli/src/{timers,index,program,checkpoints}.ts`, `examples/survey.game.yaml`, `tests/{timers.test.ts,request-locations.test.ts,browser-sdk.mjs}`, README와 명령 가이드. `get timers`·`inspect timer`가 공개 규칙 그래프와 `trySnapshot`의 마이크로초 위치를 사용한다. 엔티티·페이지 선택, 같은 시각의 선언 순서, 이미 소비한 1회 규칙, 중단한 지점과 도중에 참여한 시스템의 `origin`을 확인한다. 시간이나 주기를 재계산하지 않는다.
- 구현 전 4건과 중단 페이지 1건 실패. 첫 검사에서 테스트 타입 축소와 입력마다 다른 실제 원문 범위를 수정했다. 전체 312/313 때 코어 `1061b75`의 객체 필드 진단 개선이 들어왔다. H58에서 상위 경로였던 `amount`가 이제 직접 선택된다. 잘못된 배열일 때만 `invalid_union`이 유지된다. 두 경로 모두 재검사했다. `node --import tsx --test packages/cli/tests/timers.test.ts` 5건, A의 전용 타입 검사와 최신 전체 313건, `npm --prefix packages/cli run test:browser`에서 설치본 가이드 60개와 Chrome 응답 44개 통과.
- `artifacts/cli/phase-h59{-before,-failed-before,-scope,-final,,-rerun,-current}.log`, `phase-h59-browser.json`. 설치본의 빈도 타이머는 검증했고 새 `step` 빈도 입력은 별도 작업이다. 다음은 `7332141`의 `entityResult`로 부분 조립·교체를 연결해 두 파일의 이름 충돌이 실제 부품 위치를 가리키며 원본이 보존되는지 확인한다.

## 2026-12-20 KST · H58 · 저장된 명령의 입력 위치와 실행 대상의 진단 분리

- `packages/cli/src/{requests,service,cli}.ts`, `tests/{request-locations.test.ts,browser-sdk.mjs}`, README와 명령 가이드. `validate command --locations`와 `--request 파일 --locations`가 원본 명령 필드를 표시한다. 호스트 권한·표현 옵션에 위치를 붙이지 않는다. 중첩한 검증과 실행 대상의 오류는 그 입력에만 귀속한다. 표준 입력을 재사용하면 충돌한 실제 인자 경로를 준다.
- 구현 전 3건 실패. 코어 `schemaIssue`의 `invalid_union`은 선택지 중 임의의 하위 키를 특정할 수 없어 실제 `arguments.value` 범위를 단언한다. `node --import tsx --test packages/cli/tests/request-locations.test.ts` 3건, A의 타입 검사와 전체 308건, `npm --prefix packages/cli run test:browser` 설치본 예제 59개·Chrome Worker 응답 42개 통과. 옵션이 없을 때는 SDK 원본 응답과 같고 검증으로 실행 파일을 열지 않음을 확인했다.
- `artifacts/cli/phase-h58{,-before,-focus,-scoped}.log`, `phase-h58-browser.json`. 분기별 상세 오류는 엔진이 제공하는 경로만 사용한다. 다음은 코어 `aa76cee`의 빈도 타이머다. 서로 다른 활성 시각과 다음 예약을 조회하고 저장·복원과 세션 편집 뒤 실행 결과를 실제 시뮬레이션과 비교한다.

## 2026-12-20 KST · H57 · 문서 안의 참조에서 원래 선언 위치로 이동

- `packages/cli/src/{core,review}.ts`, `tests/{source-definitions.test.ts,browser-sdk.mjs}`, README와 명령 가이드. `resolve source --offset N`은 공개 `languageTools().definitions`로 같은 문서의 정의 경로와 UTF-16 범위를 찾는다. 파일·표준 입력·선언 전달과 빈 결과를 지원한다.
- 구현 전 4건 실패 뒤 `node --import tsx --test packages/cli/tests/source-definitions.test.ts` 4건, A의 전용 타입 검사와 전체 305건, `npm --prefix packages/cli run test:browser`에서 설치본 예제 58개와 Chrome Worker 응답 41개 통과. 실제 stdio 언어 서버의 범위와 비교했다. BOM·이모지·CRLF·JSON 이스케이프·복수 수신자·완성 후 이동·잘린 문서와 잘못된 오프셋 포함.
- `artifacts/cli/phase-h57{,-before,-focus}.log`, `phase-h57-browser.json`. 공개 API는 같은 문서에서 발견되는 선언만 반환한다. 다른 파일과 생성 결과의 원본 추적은 미지원이다. 다음은 `validate command`와 `--request`에 선택형 오류 위치를 연결해 문서와 실행 대상의 진단이 섞이지 않는지 확인한다.

## 2026-12-20 KST · H56 · 피어별 명령 탐색과 입력 스키마

- `packages/cli/src/{action-discovery,event-fields,registry,completion,sessions,network,rooms}.ts`, `tests/{action-discovery.test.ts,browser-sdk.mjs}`, 명령 가이드. `get actions`와 `describe action`은 명시한 네트워크·방의 피어 또는 전달받은 스냅샷을 읽는다. `host.join`, `projectRoom`, `replica.accept`의 결과만 공개한다. `--emit schema`는 숫자·레코드 입력 범위를 JSON Schema로 보이고 고정 명령의 명시적인 값은 허용하지 않는다. `inspect network|room --pass-through`와 셸 자동 완성도 지원한다.
- 구현 전 4건 실패와 이동한 함수의 미사용 import를 수정했다. `node --import tsx --test packages/cli/tests/action-discovery.test.ts` 4건, A의 타입 검사와 전체 301건 통과. 첫 전체 검사에서 코어 트리거의 `anyOf`→`oneOf` 전환 중 스키마가 달랐고 `linkGame`을 내보내지 않은 순간 Boreal 프로세스가 로드에 실패했다. 같은 네트워크 검사와 전체를 모두 재실행했다. `npm --prefix packages/cli run test:browser`는 가이드 57블록과 Chrome Worker 40응답이 일치했다.
- `artifacts/cli/phase-h56{,-before,-focus,-network,-current}.log`, `phase-h56-browser.json`. 로컬 피어 선택과 패킷 수신자 검사는 인증을 대신하지 않는다. 다음은 `resolve source`다. JSON·YAML의 참조에서 같은 문서의 정의를 찾고 BOM·CRLF·이스케이프를 포함해 실제 언어 서버와 같은 범위여야 한다.

## 2026-12-20 KST · H55 · 공개된 주문 필드로 방에서 구매하고 같은 영수증 확인

- `packages/cli/src/room-delivery.ts`, `examples/shop.{domain,fields,grants}.yaml`, `tests/{order-delivery.test.ts,browser-sdk.mjs}`, README와 가이드. `run room --action`은 코어 `f749603`의 공개 전송 값 스키마를 따르며 `--field`는 숫자 하나만 받는다. 단가 7과 이벤트의 수량 한도 12는 호스트가 정하고 손님은 1~4개의 수량과 배송료만 입력한다.
- 언어 모듈 변경 중의 로딩 오류는 H54에 기록했다. 이후 객체 값의 `option.number` 거부 2건과 테스트의 패킷 타입 오류를 확인했다. 매출 알림이 변경 전 0으로 나오던 예제는 `sequence`로 갱신 뒤 알림을 선언했다. `node --import tsx --test packages/cli/tests/order-delivery.test.ts`의 첫 3건과 예제 회귀 1건, A의 타입 검사·전체 297건, `npm --prefix packages/cli run test:browser`의 가이드 56블록과 Chrome Worker 39응답이 통과했다.
- 호스트·피어 모두 매출 23.5, 처리 1회, 알림 1건이었다. 영수증을 3번 유실하고 재시작한 뒤 키 순서를 바꿔도 같은 영수증을 확인했다. 단가·누락·수량 범위·권한 오류는 파일을 바꾸지 않았다. `artifacts/cli/phase-h55{,-domain-red,-focus}.log`, `phase-h55-browser.json`. CLI에서 HTTP 서버나 외부 피어는 사용하지 않았다. 다음은 피어 조회와 값 스키마다. 공개 스냅샷에서 읽은 명령·완성 후보가 방의 피어와 같고 호스트 전용 기본값이 빠져야 한다.

## 2026-12-20 KST · H54 · 전체 입력이 성공할 때만 세션 버전을 한 번 발행

- `packages/cli/src/{sessions,journal,batches,delivery}.ts`, `tests/batch-session.test.ts`와 명령 가이드. `send batch --session <이름>`에서 현재 시각의 사본으로 처리한다. 발행 전에 저장 문서·복원 결과·전송 결과를 검사한다. 성공하면 한 세대에 모든 기록을 남기고 빈 묶음은 세대와 커서를 유지한다. `--on-error continue`로 살펴본 실패 결과도 저장하지 않는다.
- 등록 전 3건 실패 후 `node --import tsx --test packages/cli/tests/batch-session.test.ts` 3건 통과. 직접 순차 전송과 동일한 체크포인트, 미리보기, 지연 효과와 구독, 입력 검증·처리 중 실패·취소 후 바이트 보존과 동시 저장 한 건만 승인되는 것을 확인했다. `artifacts/cli/phase-h54-{before,focus}.log`.
- 언어 모듈 변경 중 `linkedNames` 누락으로 전체 23건 실패, 이어 `definitions` 중복으로 타입 검사가 중단됐다. 코어를 수정하지 않고 공개 진입점이 다시 연결된 뒤 A의 타입 검사와 전체 293건 통과. 가이드 47번째 블록에서 기존 `dock` 이름과 충돌해 새 예제를 `pier`로 분리했다. `npm --prefix packages/cli run test:consumer` 설치본 가이드 55블록 통과. `artifacts/cli/phase-h54{,-current}.log`, `phase-h54-consumer.json`.
- 여러 저장소에 대한 원자성은 제공하지 않는다. 다음은 코어 `f749603`의 공개 입력을 방과 네트워크에 연결하는 작업이다. 단가를 보낼 수 없어야 하고, 응답 유실 후 수량과 배송료의 키 순서를 바꿔 확인해도 매출과 출력이 한 번만 남아야 한다.

## 2026-12-20 KST · H53 · 전송 결과와 미전송 입력을 보존하는 재개 파일

- `packages/cli/src/{core,recordings,batches,delivery}.ts`, `examples/tickets.batch.yaml`, `tests/{batch-delivery.test.ts,browser-sdk.mjs}`, README와 가이드. `simulate batch`는 0초의 새 실행기에서 `eventBuffer.append/drain`으로 입력을 처리한다. `--limit`, `--on-error`, `--emit delivery|continuation`, `resume batch`를 지원한다. CLI의 `batch-continuation`은 코어 스냅샷과 `pending()`을 분리해 담는다. 실패 시 최초 오류·원인·규칙 위치와 거부된 입력 위치를 보존하고 출력은 항목별로 한 번만 싣는다.
- 미구현 4건을 확인하고 `node --import tsx --test packages/cli/tests/batch-delivery.test.ts` 4건, A의 타입 검사와 전체 290건 통과. 1건 처리 후 재개한 결과를 한 번에 보낸 상태·스냅샷과 대조했다. 1초 뒤 화물 6kg, 매표 중단 때 재고 4장, 한 건만 재개해 3장이다. 잘못된 재개 버전·커서·남은 필드와 권한·취소도 검사했다.
- 설치본 검사 중 브라우저 파일의 변수 이름 충돌을 구문 검사로 발견해 수정했다. `npm --prefix packages/cli run test:browser`에서 가이드 54블록, Chrome 159 Worker 37응답이 통과했다. `artifacts/cli/phase-h53{,-before,-focus}.log`, `phase-h53-browser.json`. 실행 중 외부 신호를 동기 버퍼의 특정 순번에 주입하는 과정은 CLI에서 미검증이다. 다음은 `send batch`다. 성공 시 한 세대만 발행하고 중간 실패·경합 때 파일과 구독 내역에 일부만 반영되면 안 된다.

## 2026-12-20 KST · H52a · 도메인과 AI의 구조화된 명령 값 추적

- 코어의 진행 중인 `domains`, `ai` 공개 계약을 따라 `packages/cli/src/{domains,sessions,journal,behavior}.ts`와 `tests/action-records.test.ts`를 수정했다. `domainSchema`에서 입력 타입을 가져와 실행·세션 기록·AI 시도 내역에 전달한다. `replay domain`이 보고하는 `value` 아래 오류까지 실제 일정으로 연결한다.
- 코어 변경으로 타입 오류 3건, AI 결과 스키마와 실제 필드 위치의 불일치 2건을 재현했다. A의 타입 검사와 `node --import tsx --test packages/cli/tests/action-*.test.ts` 6건 통과. 상자 수만 허용한 두 요청이 1초 후 합계 15kg을 만들었다. 무게 덮어쓰기·범위 초과·소수·잘못된 형식에서 기존 세션 바이트는 같았다. `artifacts/cli/phase-h53-core-change.log`, `phase-h52a-{before,focus}.log`.
- 이 시점에서는 새 도메인 형식의 설치본·통신을 검증하지 않았다. `acceptsArgument`가 불리언만 반환하므로 실행 전 검사에서는 잘못된 값 전체를, 실제 거부 시에는 코어가 지정한 필드를 표시한다. 다음은 H53의 재개 파일과 남은 입력을 실제 CLI와 설치한 Worker에서 대조하는 일이다.

## 2026-12-20 KST · H52 · 입력 묶음 합성과 예약, 전송 보고서 검사

- `packages/cli/src/{core,index,completion,batches}.ts`, `tests/batch-authoring.test.ts`, README와 명령 가이드. 코어 `17b3588`의 `batch`, `message`, `cues`와 `GamePlan.withInputs`로 `create/compose/validate/compile batch`를 연결했다. `validate delivery`는 전송하지 않고 보고서를 읽는다. 게임을 지정하면 전체 입력을 연결하고 이전 재생 또는 좌우 조각의 실제 잘못된 필드를 표시한다.
- 등록 전 실패와 파일 없는 SDK 호출의 불필요한 권한 거부를 재현했다. `node --import tsx --test packages/cli/tests/batch-authoring.test.ts` 5건, A의 타입 검사와 전체 284건, `npm --prefix packages/cli run test:consumer` 설치본 가이드 52블록 통과. 두 스키마를 검사기와 대조했고 같은 시각의 순서, 합계 4,096건 한도, 시간 역전과 표준 입력 중복 거부를 확인했다. `artifacts/cli/phase-h52{,-before,-focus,-grant-before,-grants}.log`, `phase-h52-consumer.json`.
- 실제 버퍼를 쓰는 CLI와 브라우저의 입력 묶음은 아직 검증하지 않았다. 다음은 `simulate batch`와 `resume batch`다. 중단 시 성공·거부된 입력의 결과를 보존하고 코어 스냅샷과 미전송 입력으로 재개하면 한 번에 전송한 결과와 같아야 한다.

## 2026-12-20 KST · H51 · 시간순 재생 입력 작성과 게임 연결 검사

- `packages/cli/src/{core,replay-authoring,declarations,completion}.ts`, `tests/replay-authoring.test.ts`와 명령 가이드. `create replay`와 `compose replay`는 `cue`로 입력을 만들고 `GamePlan.withInputs`로 전체를 검증한다. `validate replay`의 `--game`은 선택이다. 게임이 없으면 종전 구조 검사와 보고 형식을 유지한다. 추가 인자가 유효하지 않으면 기존 파일에서 위치를 추측하지 않는다.
- 미구현 3건과 빈 완성 결과의 줄바꿈 단언 1건을 확인했다. `node --import tsx --test packages/cli/tests/replay-authoring.test.ts` 4건, A의 타입 검사와 전체 279건 통과. 같은 500ms에서 객체와 숫자 입력을 합쳐 파일·표준 입력·SDK 파이프라인에서 2초 뒤 서쪽 6kg을 확인했다. 잘못된 필드·대상 게임·시간 역전·4,096개 초과를 거부했다. 추가 SDK 확인에서도 자동 완성은 지정한 파일만 한 번 읽고 표준 입력을 소비하지 않았다.
- `npm --prefix packages/cli run test:consumer` 설치본 가이드 51블록 통과. `artifacts/cli/phase-h51{,-before,-completion}.log`, `phase-h51-consumer.json`. 브라우저에서의 입력 작성은 미검증이다. 다음은 `batch`와 `delivery`다. 공개 합성 함수로 두 묶음을 다시 합쳐도 순서가 보존되고, 검사기와 스키마가 일치하며, 연결 오류가 실제 조각과 입력을 가리켜야 한다.

## 2026-12-20 KST · H50 · 입력 이벤트의 실제 대상과 필드별 값 스키마

- `packages/cli/src/{core,plan-source,failures,event-fields,sessions,streaming}.ts`, `examples/cargo.game.yaml`, `tests/{event-fields.test.ts,browser-sdk.mjs}`와 README·명령 가이드. 코어 `da16a1c`의 `plan.graph.rules`와 `fieldsFor`에서 수신 엔티티, 규칙, 필드명과 범위를 읽는다. `get events`와 `describe event`는 실제 입력을 보내지 않는다. `--emit schema`는 해당 값의 JSON Schema다. 일반 `send event`와 구역 `send`는 엔진의 입력 타입을 공유한다.
- 최초 4건 실패. `node --import tsx --test packages/cli/tests/event-fields.test.ts` 4건, A 타입 검사와 전체 275건 통과. 13가지 값에 대해 필드 이벤트와 숫자 이벤트 각각의 스키마를 엔진 `withInputs` 수락 여부와 비교했다. 서쪽 부두에 상자 3개·개당 2.5kg을 보내면 재개 시 서쪽에만 7.5kg이 추가되고 알림이 한 건 발생했다. 누락·범위·추가 필드 거부 후 세션 원본 보존, 구역의 잘못된 값 41의 정확한 위치, 자동 완성을 검증했다.
- `npm --prefix packages/cli run test:browser`에서 설치본과 Chrome 159의 Worker 33응답, 웹 작업자 5개의 시작·종료, 명령 예제 48블록·SDK 2블록 통과. `artifacts/cli/phase-h50{,-before,-focus}.log`, `phase-h50-browser.json`. 현재 도메인 명령과 네트워크의 숫자 전용 경로에는 필드 객체를 전송하지 않는다.
- 다음은 `create replay`와 `compose replay`다. 같은 틱의 객체·숫자 입력이 순서대로 재사용되고, 기존 입력 오류만 기존 파일에 연결되며, CLI와 SDK 파이프라인의 실제 상태가 같아야 한다.

## 2026-12-20 KST · H49 · 월드로 합친 뒤에도 오류마다 원래 프로젝트와 입력 파일 찾기

- `packages/cli/src/{recipe-locations,recipes,locations,input,project,headless,world,world-test}.ts`, `tests/{project-locations.test.ts,project.test.ts,consumer.mjs}`, 명령 가이드. 공개 `expandGame`의 호출 추적과 각 조각의 구간을 읽기 동안만 보관한다. 검사·빌드·실행·테스트에 같은 원본을 쓰며 저장한 프로젝트, 월드, 오류 객체에는 위치 정보를 넣지 않는다. 한 오류의 상세 항목이 새 재생 배열과 바인딩을 각각 가리킨다.
- 최초 4건과 정렬된 일정의 추가 사례가 실패했다. `node --import tsx --test packages/cli/tests/project-locations.test.ts` 5건, A 타입 검사와 전체 271건 통과. CRLF·생성된 항목·템플릿 오프셋·시드 거부, 입력 및 바인딩 오류 후 원본 보존, 실행 중 `route.none`과 `dock.closed` 위치를 확인했다. 설치본 병렬 검증 중 가이드 90초 상한에 걸려 블록별 진행 위치, 블록 수에 따른 제한과 실측을 추가했다. `npm --prefix packages/cli run build` 후 `node packages/cli/tests/consumer.mjs` 재실행에서 명령 47블록 43,665ms와 SDK 2블록 통과. `artifacts/cli/phase-h49{,-before,-focus,-schedule-before}.log`, `phase-h49-consumer.json`.
- 코어 연동 요청. `node --import tsx --test --test-name-pattern='reordered scenario' packages/cli/tests/project-locations.test.ts`에서 새 시나리오의 44초, 3초 순서 입력을 30초짜리 월드에 넣는다. 실제 `error.path`는 `simulation.inputs[1].at`이며 원문은 `inputs[0].at`다. 현재 `compileScenario`의 `traceSource`는 엔티티와 시스템만 대응시킨다. 정렬·카탈로그 확장 후 각 입력의 원래 경로와 행 번호도 추적할 수 있기를 요청한다. 그전에는 이 경우 원본 `inputs` 전체와 `ancestor`를 반환한다.
- 다음은 `get events`와 `describe event`에서 공개 계획의 입력 필드를 읽는 작업이다. 객체 입력의 필수 키와 범위가 엔진의 수락 여부와 일치하고, 일시 중단된 이벤트를 다른 프로세스에서 복원해 한 번만 끝내야 한다.

## 2026-12-20 KST · H48 · 실험 묶음과 구역을 Studio와 같은 시점에서 검사하기

- `packages/cli/src/{core,review,trials}.ts`, `tests/{batch-review.test.ts,browser-sdk.mjs,studio-locations.mjs}`, `examples/worker.mjs`와 두 가이드·README. 코어 `06d228a`의 `reviewer`와 `until`을 연결했다. `validate/preview source`가 실험 수·관측값 수와 내장·외부 구역 목록을 표시한다. `compile/run trials --at`은 각 기록을 원래 끝 시각 안에서 제한한다. 향후 입력이 남고 원본 선언은 바뀌지 않는다.
- 최초 4건 중 3건 실패, `node --import tsx --test packages/cli/tests/batch-review.test.ts` 4건과 A의 타입 검사·전체 266건 통과. 두 번째 기록의 세 번째 입력과 관련 규칙 2곳, 외부 자산을 열지 않는 구역 검사, 250ms·1초를 500ms로 제한한 순차·병렬 일치와 완성 후보를 검증했다. `node --import tsx packages/cli/tests/studio-parity.mjs`에서 Chrome 159 WebGL 2 SW의 선택 224곳이 일치했고 동쪽 510m·서쪽 470m인 Boreal 사본이 7,950바이트로 같았다.
- 최초 브라우저는 호스트에 `preview`가 없어 미리보기를 거부했다. 예제에 읽기 전용 미리보기를 명시했다. 코어가 `EventValue`를 도입하던 중 `trySend`와 타입이 달라 빌드가 잠시 막혔다. 직전 합성·도메인 소스를 사용한 임시 사본과 새 타입이 연결된 체크아웃에서 `npm --prefix packages/cli run test:browser`를 각각 통과했다. 기존 코어 tarball을 설치해 두 번 모두 Worker 31응답, 실험 작업자 5개 시작·종료와 가이드 48블록을 확인했다. `artifacts/cli/phase-h48{,-before,-focus}.log`, `phase-h48-{installed,browser}.json`, `studio-7ZiJ31/report.json`.
- 필드가 있는 이벤트의 패키지 연동은 미검증이다. 다음은 프로젝트 조각의 합성 오류다. 같은 엔진 오류 내에서 재생 입력과 바인딩이 각각 원본을 가리키고 거부된 두 경우 모두 기준 파일이 보존되어야 한다.

## 2026-12-20 KST · H47 · 의도 목표와 시나리오 변경안의 원문 구간

- `packages/cli/src/{documents,intents,locations,world-test}.ts`, `tests/{intent-locations.test.ts,headless.test.ts,consumer.mjs}`와 명령 가이드. 한 번 읽은 본문으로 기준 버전과 진단 위치를 구한다. `test intent`와 `test world --against`의 실패가 엔진의 원래 경로와 관측값을 유지하며 선언에 대응한다. `plan/apply scenario`는 수정된 값과 유지된 값을 각각 변경안과 원본에서 찾는다.
- 최초 3건 실패 후 `node --import tsx --test packages/cli/tests/intent-locations.test.ts` 3건 통과. CLI·SDK·`explain error`에서 `intent.unsatisfied` 목표 0, 3초 기대 65와 관측 71이 일치했다. 생성된 엔티티의 유래, CRLF와 이모지가 있는 문서, 변경값 -53과 원본 간격 0의 위치, 거부 후 두 파일 보존과 `--against -`를 확인했다. A의 타입 검사와 전체 262건, `npm --prefix packages/cli run test:consumer` 설치본의 가이드 47블록 통과. `artifacts/cli/phase-h47{,-before,-focus}.log`와 `phase-h47-consumer.json`.
- 의도 편집을 Studio 화면에서 직접 선택하는 동작은 확인하지 않았다. 다음은 코어 검사기에 추가된 실험 묶음과 구역 선언이다. `preview source`가 실패한 두 번째 실험의 입력과 관련 규칙을 가리키고 `--at` 관측 시점까지 순차와 병렬 보고서가 같아야 한다.

## 2026-12-20 KST · H46 · 설치한 브라우저 명령 서비스에서 모듈 작업자 실행

- `packages/cli/examples/web-trials.mjs`, `tests/{browser-trials,consumer}.mjs`, README와 SDK 가이드. 별도 소비 프로젝트에 설치한 예제를 Vite로 빌드하고 로컬 산출물만 Playwright에 공급했다. 코어 `2f71414`의 `everlight-engine/trials/web`과 `run trials`를 사용한다. CLI 빌드와 SDK에는 Vite, 브라우저와 DOM 의존성이 추가되지 않는다.
- 예제가 없던 패키지에서 Vite가 import를 거부했다. `npm --prefix packages/cli run test:browser`에서 Chrome 159의 순차 실행과 작업자 3개·2개 실행, Node의 순차·작업자 2개 실행에서 5개 행 모두 일치했다. 로딩 중 취소는 `task.cancelled`, 시간 초과는 `task.timeout`이었고 부분 결과 없이 재실행에 성공했다. Chrome이 보고한 시작·종료가 5개씩이며 잔존 0개다. 로딩 중 취소된 요청은 실제 시작 수에 포함하지 않았다. 별도 오프라인 Worker 27건, 설치본 명령 44블록과 SDK 2블록 통과. `artifacts/cli/{phase-h46-before.log,phase-h46-browser.json}`.
- 다른 브라우저는 확인하지 않았다. 다음은 `test intent -f works/scout.intent.yaml --json`의 실패와 시나리오 편집 거부를 원문에 대응시키는 작업이다. 목표 0과 후보의 수정값, 변경되지 않은 원래 옵션이 각각 해당 파일 안의 구간을 가리키고 실패한 쓰기는 원본을 보존해야 한다.

## 2026-12-20 KST · H45 · 명시한 작업자 수와 취소·재시도 정책

- `packages/cli/src/{core,core-node,node,protocol,service,trials}.ts`, `build.mjs`, `tests/{trial-workers.test.ts,registry.test.ts,consumer.mjs}`, `examples/ferry.task.yaml`, README와 두 가이드. 코어의 `TrialPlan.dispatch`와 `everlight-engine/trials/node`를 호스트에 연결했다. `run trials --workers N`에서만 별도 작업자를 시작한다. `--task`에서 받은 정책은 호스트의 실행 기한을 늘릴 수 없다. 실행 효과와 권한이 없는 핸들러에는 풀이 전달되지 않는다.
- 최초 3건 실패. `tsx`가 준비한 내부 스레드는 실제 이름으로 확인해 집계에서 제외했다. 1밀리초 기한을 표준 입력에도 적용해 `input.timeout`이 먼저 발생한 사례는 정책 파일로 분리해 `task.timeout`을 따로 검증했다. 실제 작업자 1·2·3개, 진행 중 취소, 손실과 재시도, 밀집한 6번째 행의 오류 경로, `SIGINT` 후 단일 JSON, 종료 후 잔여 작업자 0개를 검사했다. A의 타입 검사와 전체 259건 통과.
- `npm --prefix packages/cli run build` 후 시드 5개의 순차·3개 작업자 보고서는 `cmp`로 각각 6,098바이트 일치했다. 코어 패키지의 `trials/node` 공개 후 `node packages/cli/tests/consumer.mjs`에서 실제 설치본, 엄격한 타입, 가이드 45블록 통과. `artifacts/cli/{phase-h45-before.log,phase-h45-threads.log,phase-h45-signal.log,phase-h45.log,phase-h45-consumer.json,h45-serial.json,h45-workers.json}`. 속도 향상은 비교하지 않았다.
- 다음은 `everlight-engine/trials/web`로 브라우저가 작업자를 직접 여는 경우다. 실제 설치본의 브라우저 예제를 번들링하고 순차·병렬·Node의 결과, 취소 후 재실행과 잔여 작업자 0개를 확인한다.

## 2026-12-20 KST · H44 · 여러 시드로 실행하기와 실패한 행의 관찰값 보존

- `packages/cli/src/{core,index,recordings,trials}.ts`, `build.mjs`, `tests/{trials.test.ts,browser-sdk.mjs}`, README와 명령 가이드. 코어 `70542c4`의 `everlight-engine/trials`와 연결해 `create/compose/validate/compile/run trials`, `validate trial-report`와 `inspect trial`을 추가했다. `seeds`에 공통 대형 배열을 넣기 전에 ID와 시드를 전개해 `trials`가 확장 한도를 검사할 때까지 배열을 공유한다. 새 입력의 오류는 보조 문서에 연결하고 인자에서 만든 이름과 관측값은 문서 위치로 표시하지 않는다.
- 최초 4건 실패 후 SDK·프로세스·검사기에서 3개 행과 두 스키마, 순서, 재고 5→4→3과 입력 위치 0→3→4가 일치했다. 한 행의 `trial.captureLimit`에서 종료 코드 1과 첫 오류, 다른 행의 성공을 포함한 `observed.runs`를 확인했다. 4,096개 관찰 시각과 2,048개 시드를 섞으면 `declaration.limit`이다. 저장 보고서 조회와 이름 완성도 검사했다.
- 코어가 작업자 기능을 구현하는 동안 `dispatch.ts`에서 TS6133·TS7053이 발생했다. 코어 측 수정 후 A의 타입 검사와 전체 253건 및 `npm --prefix packages/cli run test:browser`의 설치본 가이드 44블록과 Chrome 159 Worker 27건 통과. `artifacts/cli/{phase-h44-before.log,phase-h44-runtime.log,phase-h44.log,phase-h44-browser.json}`.
- 현재 실험은 각 호스트에서 순차 실행한다. 다음은 코어의 `TrialPlan.dispatch`와 호스트가 선택하는 `TrialPool`이다. 실제 작업자 수를 바꿔도 전체 결과가 같고, 취소·시간 초과·작업자 손실이 발생해도 부분 결과와 남은 작업자가 없어야 한다.

## 2026-12-20 KST · H43 · 관찰 시각과 입력을 함께 넘기고 같은 틱의 중단을 구분하기

- `packages/cli/src/{recordings,core,index,declarations,input}.ts`, `tests/{recordings.test.ts,playback-inputs.test.ts,browser-sdk.mjs}`, README와 명령 가이드. 코어 `d19c655`의 `withInputs`, `replay`, `recordingSchema` 및 `compareReplays`를 사용한다. `create/validate/replay/verify recording`과 `compile scenario --emit game`으로 시나리오의 시계와 입력을 초 단위 명세로 분리한다. 첫 페이지의 기본 크기는 32프레임, 최대 128개다. 이후 호출은 같은 문서를 처음부터 재생한다.
- 최초 4건 실패 후 A의 타입 검사와 전체 248건, `npm --prefix packages/cli run test:browser`의 설치본 명령 가이드 43블록과 Chrome 159 Worker 25건 통과. `artifacts/cli/{phase-h43-before.log,phase-h43-extended.log,phase-h43.log,phase-h43-browser.json}`. 검사기의 명세 스키마, 시간대·관찰 격자, 시나리오 분리, 다른 게임과의 최초 차이, 파이프라인을 대조했다. 같은 1초의 4개와 3개를 서로 다른 프레임으로 조회했다. `replay game`이 표준 입력을 두 번 읽어 10초 후 `input.timeout`을 내던 문제는 필수 경로의 메타데이터를 보존해 읽기 전 `input.conflict`로 수정했다.
- `verify recording`은 중단 횟수를 포함한 일치 여부를 검사한다. 오류 없는 완료를 보증하지 않는다. 다음은 새 `everlight-engine/trials`로 명세와 여러 시드를 합성하는 작업이다. 코어 검사기와 선언 순서·관찰값이 같고, 한 실행의 수집 한도를 넘겨도 다른 실행의 값이 남아야 한다.

## 2026-12-20 KST · H42 · 확장 리소스 일괄 등록과 설치본의 조건부 수정

- `packages/cli/src/registry.ts`, `tests/{registry-batch.test.ts,consumer.mjs}`, `examples/market.mjs`, README와 SDK 가이드. `registerAll`은 확장의 별칭, 스키마, 동사, 권한 검사를 끝낸 뒤 함께 공개한다. 기존 연결은 그대로이며 해제를 반복해도 재등록한 항목이 남는다. 확장 모듈은 호스트가 주입한다.
- 초기 2건 실패 후 A의 타입 검사와 전체 243건 통과. `npm --prefix packages/cli run test:consumer`에서 기존 SDK 실행 블록을 확장 예제로 함께 센 오류를 수정했다. 같은 빌드로 `node packages/cli/tests/consumer.mjs`에 설치본, 공개 타입, 명령 가이드 41블록과 매표소 예제가 통과했다. `artifacts/cli/{phase-h42-before.log,phase-h42-focus.log,phase-h42.log,consumer.json}`. 초기 재고 5를 읽고 미리보기·버전 누락·권한 거부에서 원문이 그대로였다. 리비전을 지정해 7로 저장하고 같은 버전 재시도 거부와 기본 CLI 재조회를 확인했다.
- 세션의 실시간 재고 수정은 이 예제 범위 밖이다. 다음은 `d19c655`의 재생 명세를 생성·검증하고 프레임별로 읽는 작업이다. 1초의 중단과 다음 입력을 구분하고, 두 입력 경로가 표준 입력을 함께 점유할 때 `replay game --stdin --replay -`가 `input.timeout`에 앞서 거부되어야 한다.

## 2026-12-20 KST · H41 · 재생 비교와 보조 문서의 단일 입력

- `packages/cli/src/{program,input,declarations,domains,network,packages,query,recipes,review,world,world-test}.ts`, `tests/{playback-inputs,plugin-play}.test.ts`와 명령 가이드. `--replay`·`--clock`·`--data`·`--plugins`·`--against`·`--against-plugins`·`--actions`·`--query`·`--predicate` 등 문서 인자에 단일 표준 입력 계약을 적용했다. `verify replay`가 별도 선언과 비교할 때 같은 파일 경로와 표준 입력의 원문을 요청 안에서만 공유한다. 실행기는 각각 연결한다. 편집 대상과 월드가 참조하는 파일은 계속 파일 경로로 한정한다.
- 최초 4건 실패 후 인자 메타데이터와 입력 처리를 연결했다. 미리보기 권한 누락과 스키마 테스트의 타입 좁히기를 고쳤다. 두 선언에 공유한 입력은 요청당 한 번만 읽었다. 중복된 입력은 파일과 표준 입력을 열기 전에 거부했다. 사본의 저장 명령·SDK·셸·파이프라인에서 동일한 결과를 얻었다. `npm --prefix packages/cli run test:consumer`에서 가이드 41블록 통과.
- 코어가 재생 계획을 연결하는 중 첫 빌드에 `SimulationFactory`·`GamePlan.replay`가 없었고 이후 `bindRecording`의 교체 중 32건이 로드 단계에서 실패했다. 현재 코어의 `recordings` 연결을 확인한 뒤 A의 타입 검사와 전체 241건 통과. `artifacts/cli/{phase-h41-before.log,phase-h41-focus.log,phase-h41-verified.log,phase-h41.log,phase-h41-relinked.log,consumer.json}`. 새로운 녹화 명세 `recordingSchema`는 별도 작업이다.
- 다음은 제안서 41장 D의 패키지 단위 리소스 등록이다. 마지막 리소스가 충돌하면 앞선 명령과 스키마도 노출되지 않아야 한다. 설치된 공개 SDK만으로 두 리소스를 함께 등록하고 조회·미리보기·버전이 지정된 편집·해제를 검증한다.

## 2026-12-20 KST · H40 · 대량 진단의 생략 수와 원문 위치

- `packages/cli/src/{core,locations,review,diagnostics,cli}.ts`, `tests/{diagnostic-limit.test.ts,browser-sdk.mjs,studio-locations.mjs,studio-parity.mjs}`, README와 명령 가이드. 코어 `d7eee94`의 `diagnosticPage`를 연결해 `omitted`를 수신하고 편집기용 진단과 오류 해설에서 상세가 생략됐을 때 `locationSummary`를 제공한다. 기본 오류 출력은 터미널 표시 수와 생략 수를 구분한다.
- 최초 3건 실패 후 중첩된 원인 검사를 포함한 4건, A의 타입 검사와 전체 237건, `npm --prefix packages/cli run test:browser` 가이드 40블록 및 Chrome 159 Worker 22건 통과. 36,000건의 스키마 오류가 한 응답으로 전달됐고 검사기·SDK·CLI에서 상세 200건과 생략 35,800건이 일치했다. 부모 하나와 원인 241건의 총계는 242, 표시 생략은 42였다. `artifacts/cli/{phase-h40-before.log,phase-h40-focus.log,phase-h40.log,consumer.json}`.
- `node --import tsx packages/cli/tests/studio-parity.mjs`에서 실제 Studio가 선택한 218개 위치가 일치했다. 대량 입력은 마지막 선택이 `199`, 생략은 43건이었다. Boreal 사본 동쪽 510 m·서쪽 470 m와 7,950바이트 일치. `artifacts/cli/studio-51I6zY/{report.json,limits.png}`. WebGL 2 소프트웨어 백엔드만 확인했다.
- 다음은 비교 재생·질의·시계·플러그인·행동의 표준 입력 연결이다. 재생을 두 선언과 비교할 때 공유하는 입력을 한 번만 읽고 여러 피연산자가 동시에 `-`를 지정하면 첫 파일을 열기 전에 거부해야 한다.

## 2026-12-20 KST · H39 · 처리기 선택과 재생 입력 소비 위치

- `packages/cli/src/{program,protocol,journal,sessions,checkpoints,declarations,domains,behavior,autosave}.ts`, `tests/error-handling.test.ts`, `examples/ferry.*`, README와 명령 가이드. 코어 `0e47d3c`의 `tryPrepare`·`trySnapshot`과 `onError(error, handling)`를 사용한다. 진단과 같은 순서의 `diagnosticHandling`, 실패 당시의 `observed.replayCursor`, 세션 진단 이벤트의 `handling`을 추가했다. 이전 기록에는 분류를 추정하지 않는다.
- 초기 두 건 실패. 521개 입력을 한 시각과 서로 다른 시각에 처리해 코어가 출력과 진단을 전달하는 순서 차이를 확인했다. 두 경우 모두 후보의 마지막 512건을 유지하고 530건을 생략했다. 공유 파일 갱신 시 `checkTree` export가 잠시 없어 수식 검사 한 건이 실패했으나 단독·전체 재검증을 통과했다. A의 타입 검사와 전체 233건 및 `npm --prefix packages/cli run test:consumer` 설치본 가이드 40블록 통과. `artifacts/cli/{phase-h39-before.log,phase-h39-repro.log,phase-h39.log,phase-h39-limit.log,phase-h39-fixed.log,consumer.json}`.
- 매표소의 세 번째 입력이 실패했을 때 소비 위치는 3, 남은 표는 4였다. 처리기와 원인이 있는 오류 객체를 코어에서 직접 받은 값과 대조했다. 파일과 NDJSON에 실패한 후보가 게시되지 않았다. 다음은 `d7eee94`의 대량 오류다. 검증 상세 200건과 생략 수를 SDK·CLI·Studio에서 대조한다. 지금은 240개 오류에서 `diagnose source`가 `command.result`를 반환한다.

## 2026-12-20 KST · H38 · 저장한 구역을 새 프로세스에서 이어 가기

- `packages/cli/src/{core,streaming,stream-saves}.ts`, `tests/{stream-saves.test.ts,browser-sdk.mjs}`, `examples/coast.{depart,return}.yaml`, README와 명령 가이드. `replay streaming --pass-through`와 `--emit saves`는 활성 구역까지 일시 중단하고 구역 선언 순서대로 `Save` 배열을 전달한다. `--saves <파일|->`는 명령 전용 `SaveStore`에 연결한다. `compilePersistence`로 버전과 ID를, `restoreGame`으로 각 스냅샷을 검증한다. 외부 게임과의 일치는 방문할 때 검사한다.
- 초기 3건 실패, 추가한 미방문 검사에서 매핑 자체가 없는 경우를 `asset.missing`으로 잘못 기대했다. 실제 `stream.loader`와 빈 매핑의 `asset.missing`을 따로 검사했다. A의 타입 검사와 전체 230건 및 `npm --prefix packages/cli run test:browser`에서 설치본 가이드 39블록·Chrome 159 오프라인 Worker 21건 통과. `artifacts/cli/{phase-h38-before.log,phase-h38-focus.log,phase-h38.log,phase-h38-loader.log,phase-h38-fixed.log,consumer.json}`. 엔진이 직접 저장한 두 레코드가 일치했고 다른 프로세스와 파이프라인에서 서쪽만 750000틱부터 이어져 2초에 한 번 도착했다. 멈춘 동쪽은 20000000틱·저장 번호 1을 유지했다. 중복·새 버전·손상된 커서·다른 게임은 거부했다.
- 프로젝트 저장 슬롯이나 외부 DB를 갱신하지 않는다. 다음은 일반 재생과 세션에서 `0e47d3c`의 처리 여부·입력 소비 위치를 관찰하는 작업이다. 오류 객체는 그대로이고, 실패한 세션 후보의 출력과 진단은 파일이나 구독에 남지 않아야 한다.

## 2026-12-20 KST · H37 · 경계를 넘는 접촉과 미처리 오류의 위치

- `packages/cli/src/{core,domains,streaming}.ts`, `tests/{stream-contacts.test.ts,stream-errors.test.ts,consumer.mjs}`, `examples/pass.{actions,streaming}.yaml`, README와 명령 가이드. `87fa940`의 `probe`와 `act`에 같은 `sweepSchema`를 전달한다. `0e47d3c`의 `recovered`·`unhandled`와 `context.committed`를 보존하고, 방문마다 실제로 읽은 외부 게임 또는 인라인 선언의 진단을 구역을 떠날 때까지 유지한다.
- 초기 접촉 2건과 오류 위치 1건이 실패했다. 수정 후 A의 타입 검사와 전체 226건, `npm --prefix packages/cli run test:consumer` 가이드 38블록 통과. 독립 설치본에 오류 검사를 추가하고 `node packages/cli/tests/consumer.mjs`로 재검증했다. `artifacts/cli/{phase-h37-before.log,phase-h37-errors-before.log,phase-h37-focus.log,phase-h37-errors.log,phase-h37.log,consumer.json}`. 첫 접촉은 월드 x −0.25 m, 조회·실행·재방문의 통행 수는 0→2→2다. 미적재·빗나감·인자·잘못된 이벤트, 실패 직전 `signal`과 미처리된 `boat.sunk` 관찰, 실제 `fail` 선언의 범위를 확인했다.
- 이번 검증은 한 프로세스 안의 재방문까지다. 다음은 엔진 `Save` 목록을 다른 프로세스로 넘기는 작업이다. 750000틱에 멈춘 서쪽의 예약만 2초에 한 번 실행되고 동쪽 저장본은 동일해야 한다.

## 2026-12-20 KST · H36 · 독립 구역의 선택과 지연 로드, 시계·예약 복원

- `packages/cli/src/{core,index,streaming}.ts`, `build.mjs`, `tests/{streaming.test.ts,browser-sdk.mjs}`, `examples/{coast.*,harbor.game.yaml}`, README와 명령 가이드. 코어 `a640c9c`의 `everlight-engine/streaming`에 연결했다. `validate/compile streaming`, `select chunks`와 `replay streaming`에서 이동·진행·이벤트·조회·일시 중단을 재현한다. 외부 게임은 명시적으로 지정한 프로젝트 내부 매핑에서 방문할 때만 읽는다.
- 초기 4건 실패 후 A의 타입 검사와 전체 223건, `npm --prefix packages/cli run test:browser` 설치본 가이드 37블록과 Chrome 159 Worker 20건 통과. `artifacts/cli/{phase-h36-before.log,phase-h36-focus.log,phase-h36.log,consumer.json}`. 부두에서 예약한 배가 다른 구역에서 보낸 20초 동안 정지하고 재방문 시 750000틱부터 이어져 2초에 한 번만 도착했다. 공개 API·CLI·SDK·Worker를 대조했다. 좌표 경계, 시간 역행, 접근하지 않은 외부 게임 읽기 0회, 잘못된 게임을 로드할 때 이전 구역과 외부 진단을 확인했다.
- 현재 재생에는 메모리 저장소를 사용한다. 다음은 `87fa940`의 구역 간 접촉이다. 조회와 실행의 월드 기준 접촉점이 같고 비활성 구역이 판정에 필요하면 외부 파일을 임의로 읽지 않고 원래 구역을 보존해야 한다.

## 2026-12-20 KST · H35 · 스키마가 지정하는 표준 입력과 저장 파이프라인 연결

- `packages/cli/src/{protocol,options,input,service,cli,pipeline}.ts`와 문서 입력을 받는 명령, `tests/operand-pipeline.test.ts`, SDK·명령 가이드. `inputFile`은 문서 경로 스키마에 `x-everlight-stdin`을 표시한다. 같은 메타데이터로 직접 명령·저장 명령·호스트 확장·파이프라인에서 입력 소유권을 확인한다. 이름·일반 문자열이나 편집 대상의 `-`는 스트림으로 간주하지 않는다.
- 초기에 3건 실패. 가져오기 두 곳과 중복 검사 제거 중 남은 중괄호를 수정한 뒤 A의 타입 검사와 전체 219건, `npm --prefix packages/cli run test:browser` 설치본 가이드 36블록과 Chrome 159 Worker 19건 통과. `artifacts/cli/{phase-h35-before.log,phase-h35-link.log,phase-h35.log,consumer.json}`. `--domain -` 단계와 셸 파이프가 같은 첫 판단을 반환했다. 중복 소비자는 실행 전에 거부했고 중간 UI 선언의 중복 ID는 직전 단계가 보낸 JSON 위치에 표시됐다.
- 완결된 선언을 직렬로 전달한다. 미완성 입력의 부분 적용은 지원하지 않는다. 다음은 `a640c9c`의 구역 전환이다. 구역 선택, 명시적으로 지정한 외부 문서의 지연 로드와 구역별 재방문을 공개 API와 대조하고 별도 구역에 머문 시간이 부두의 예약을 소모하지 않아야 한다.

## 2026-12-20 KST · H34 · 경로·행동·UI의 파일별 진단과 표준 입력

- `packages/cli/src/{routes,behavior,ui}.ts`, `tests/operand-locations.test.ts`, 명령 가이드. 경로와 도메인, UI 트리와 패널·월드·입력 목록을 각자 자신의 원문에서 해석한다. `--navigation -`, `--domain -`, UI의 `--world -`·`--actions -`·`--with -`를 지원한다. 합성 후 중복된 ID는 합친 배열의 경로와 두 번째 문서 안의 위치를 모두 제공한다.
- 초기 3건 실패 후 A의 타입 검사와 전체 216건, `npm --prefix packages/cli run test:consumer` 설치본 가이드 35블록 통과. `artifacts/cli/{phase-h34-before.log,phase-h34-focus.log,phase-h34.log,consumer.json}`. CRLF·이모지가 있는 YAML의 잘못된 명령, 음수 비용, 두 중복 UI ID와 JSON 입력 버튼 이름을 실제 문자열로 잘라 확인했다. 두 경로가 표준 입력을 요구하면 읽기 0회였다. 셸에서 도메인 IR → 복귀 행동 → 첫 이동을 확인했다.
- 현재 저장 파이프라인은 `--stdin`과 `-f -`만 이전 단계의 출력으로 인식한다. 다음은 입력 위치를 선언하는 스키마와 사전 검증이다. `--domain -` 연결을 SDK, 설치한 CLI와 셸에서 비교하고 관련 없는 문자열 `-`는 입력으로 오인하지 않아야 한다.

## 2026-12-20 KST · H33 · 프로세스 재시작 후 주문 확인과 영수증 보관 경계

- `packages/cli/src/{core,network,local-replica,room-delivery,rooms}.ts`, `tests/{rooms.test.ts,room-delivery.test.ts,browser-sdk.mjs}`, README·명령 가이드. `run room`으로 허용된 행동 또는 필드 입력 하나를 조건부 저장하고 `confirm room`으로 원래 처리 결과를 조회한다. 전송은 `replay network`와 같은 `remote` 어댑터를 사용한다. 공개된 거부와 의도적인 응답 유실은 종료 1, 저장 여부는 `observed.applied`에 남긴다. 미리보기와 처리 전 오류는 파일을 바꾸지 않는다.
- 초기 3건 실패 후 보관 경계까지 4건 통과. A의 타입 검사와 전체 213건, `npm --prefix packages/cli run test:browser` 설치본 가이드 34블록과 Chrome 159 Worker 19건 통과. `artifacts/cli/{phase-h33-before.log,phase-h33-focus.log,phase-h33-window.log,phase-h33.log,consumer.json}`. 별도 프로세스에서 응답 3회 유실 뒤 잔액 8, 물품 3, 재고 5와 출력 1건을 확인했다. 두 피어와 호스트를 기존 검사기와 대조했다. 동시에 같은 버전을 주문하면 한 쪽만 성공했다. 65회 처리 후 첫 요청 만료와 2번·65번 확인, 변조한 번호 259의 원문 위치를 검증했다.
- 응답 유실은 로컬 실험이다. 외부 호스트, 브라우저 영속 저장과 실제 물품 전달은 사용하지 않는다. 다음은 합성 입력 진단이다. 별도 경로 선언·두 번째 UI·입력 목록의 오류가 해당 파일의 실제 문자열을 선택하고, 표준 입력이 두 번 지정되면 호스트 읽기 전에 거부해야 한다.

## 2026-12-20 KST · H32 · 로컬 네트워크 방과 전달 대기 목록

- `packages/cli/src/{room-storage,rooms,review,core,index}.ts`, `tests/{rooms.test.ts,browser-sdk.mjs}`, 패키지 README와 명령 가이드. 코어 `5d10f97`, `a756fcc`의 `rooms`, `inspectRoom`, `projectRoom`과 원문 검사기를 사용한다. `create/get/inspect/validate/step room`, `get/acknowledge outbox`를 연결했다. 방 재개가 쓰기인 점을 반영해 조회는 파일 사본에서 수행한다. 저장은 재개와 변경을 한 명령의 메모리 안에서 처리한 뒤 최종 문서만 SHA-256 조건부 쓰기로 공개한다.
- 초기 3건 실패 뒤 A의 타입 검사와 전체 209건 통과. 0초의 출력 2건을 보존하고 2초 조회에서만 새로운 출력 1건을 확인했다. 저장 번호별 확인, 중복 확인, 시간 역행, 미리보기, 손상된 인덱스, 커밋 직전 바이트 경합을 검사했다. `npm --prefix packages/cli run test:browser`는 Worker에 없는 preview 권한으로 실패했다. 권한은 유지하고 `inspect room --at`으로 대조해 설치본 예제 33블록과 Chrome 159 Worker 19건 통과. `artifacts/cli/{phase-h32-before.log,phase-h32-focus.log,phase-h32.log,consumer.json}`.
- 방 기록에는 권한과 비공개 정보가 들어 있다. 시험은 신뢰하는 로컬 프로젝트에서 수행했으며 외부 전송과 인증은 포함하지 않는다. 다음은 방에 대한 피어 명령이다. 주문 응답 3회를 모두 잃은 후 새 프로세스에서 재실행 없이 원래 처리 결과를 찾고, 잔액·처리 번호·미전달 출력이 각각 한 번만 바뀌어야 한다.

## 2026-12-20 KST · H31 · 기지 복귀 행동의 공개 API와 저장 명령 대조

- `packages/cli/examples/{flight.mjs,flight.command.json}`, `tests/{authoring.test.ts,authoring-bench.mjs,timing.mjs,bench.mjs,consumer.mjs}`, 패키지 설정·README·명령 가이드. 같은 창고와 경로로 직접 작성한 공개 API와 CLI에서 내보낸 명령의 행동 IR을 대조한다. 직행·다리 통과 후 폐쇄·이미 도착한 세 경우의 선택 순서와 도착 출력 1회를 확인한다. 착륙 대신 다리를 고르는 잘못된 행동도 검사가 거부했다.
- 입력이 없던 초기 실패 뒤 A의 타입 검사와 전체 206건, `npm --prefix packages/cli run test:consumer` 설치본과 가이드 32블록, `npm --prefix packages/cli run bench`, `npm --prefix packages/cli run bench:authoring` 통과. `artifacts/cli/{phase-h31-before.log,phase-h31.log,phase-h31-authoring.log,phase-h31-measure.log,authoring.json,bench.json,consumer.json}`.
- Apple M1 Max·Node 24.18.0에서 각각 2회 준비 후 순서를 번갈아 새 프로세스 20회씩 실행했다. 부모가 실행을 시작해 IR을 받고 검증기의 첫 판단까지 중앙값(p95)은 코드 677바이트 109.25(111.28)ms, 명령 264바이트 181.68(189.78)ms다. 각각 60개 시나리오 검사를 통과했다. 준비된 입력만 측정했다. 외부 모델 생성·토큰·과금·수정 횟수는 미측정이다.
- 다음은 코어 `5d10f97`이 추가한 로컬 방이다. 실제 방을 만들고 읽기·미리보기·경합 시 파일을 보존하며 게임과 처리 기록, 미전달 출력을 한 문서로 검증해야 한다.

## 2026-12-20 KST · H30 · 두 형식으로 다시 읽을 수 있는 선언 출력

- `packages/cli/src/{core,cli,documents,json,pipeline}.ts`, README와 명령 가이드, `tests/writer.test.ts`. 코어 `d64b6b7`의 `declarationWriter`로 문서 저장과 명령 전달, 단계 간 전달을 검사한다. YAML에서 공유한 수식을 매번 펼치고 JSON 전달 시 검증한 결과만 한 줄로 출력한다. 잘못된 값과 순환 참조, 크기 한도를 구조화된 오류로 보존한다.
- 기존 출력에 YAML 별칭과 실행 가능한 직렬화 훅이 남는 사례 등 처음 3건 실패 후 모두 수정했다. 재사용 값·음수 0·문자열 첫 U+FEFF·CRLF·숫자처럼 보이는 키를 왕복했다. A의 타입 검사와 전체 205건, `npm --prefix packages/cli run test:browser` 설치본 가이드 31블록과 Chrome 159 Worker 17건 통과. `artifacts/cli/{phase-h30-before.log,phase-h30-focus.log,phase-h30.log,consumer.json}`.
- 출력기의 4 MiB는 들여쓰기와 공유된 값의 확장을 포함한다. 다음은 6단계 제작 과제의 로컬 대조다. 공개 API 코드와 명령 합성이 같은 행동 IR을 내고 기지 복귀·우회·착륙 결과가 같아야 한다. 준비된 입력에서 실행까지의 시간과 모델 자체의 생성·과금 지표를 구별한다.

## 2026-12-20 KST · H29 · 피어별 행동과 재접속 후 원래 응답 조회

- `packages/cli/src/{core,network,replication}.ts`, README·명령 가이드, `examples/counter.*.yaml`, `tests/{network-actions.test.ts,browser-sdk.mjs}`. 코어 `5afe283`의 도메인 합성·허가와 `e496406`의 `remote.confirm`을 사용한다. `compose network --grants`로 허가 목록을 추가한다. `replay network`에서 `act`, `lostReplies`, `onUnavailable: confirm`과 명시적 `confirm` 단계를 재현한다. 상점 사본은 코어 테스트의 같은 선언을 `declarationWriter`로 출력했다.
- 초기에 4건 실패, 스냅샷 타입 오류 및 별도의 확인 요청 실패를 바로잡았다. A의 타입 검사와 전체 202건, `npm --prefix packages/cli run test:browser` 설치본 가이드 30블록과 Chrome 159 Worker 17건 통과. `artifacts/cli/{phase-h29-before.log,phase-h29-confirm-before.log,phase-h29-confirm.log,phase-h29.log,consumer.json}`. 두 응답 유실과 반복 전송으로 네 번 전달해도 잔액 20 → 8, 보유 물품 3, 한 번의 출력이었다. 거부 코드와 피어별 비공개 값, 세 응답 유실 후 원래 세대의 영수증, 65건 후 첫 번째만 만료됨을 확인했다.
- 유실은 실제 엔진의 프로세스 내부 전송에서 응답을 폐기한 실험이다. 실제 원격 호스트에 접속하지 않는다. `plan.resume`의 게임 저장은 서버의 영수증 기록을 포함하지 않는다. 다음은 `d64b6b7`의 선언 출력기 연결이다. 재사용한 값을 YAML 별칭 없이 전달하고 단일 JSON 응답을 유지하며 비데이터 값을 암묵적으로 바꾸지 않아야 한다.

## 2026-12-20 KST · H28 · 도메인과 AI의 명령 입력값

- `packages/cli/src/{core,behavior,completion,domains,journal,routes,sessions}.ts`, README와 가이드, `examples/crate.*.yaml`, `tests/action-values.test.ts`. 코어 `907f4b5`의 `acceptsArgument`, `act`, `perform`을 사용한다. 파일·세션에서 `get actions`, `describe action`과 자동완성으로 가능한 명령을 찾는다. `validate actions`는 모든 값과 시각을 실행 전에 검사한다. 실제 실행은 `simulate domain … --value`, `run action … --value`, 행동 및 재생 파일에서 가능하다.
- 최초 4건 실패 후 응답 타입을 좁히는 비교 순서를 고쳤다. A의 타입 검사와 전체 196건, `npm --prefix packages/cli run test:consumer` 가이드 29블록 통과. `artifacts/cli/{phase-h28-before.log,phase-h28-focus.log,phase-h28.log,consumer.json}`. 경곗값·0·고정 명령·생략값·접촉 명령을 코어와 대조했다. 수동과 AI의 같은 명령은 동일 상태, 거부와 미리보기는 세션 바이트 보존, 예약 재생은 수량 3.875를 확인했다.
- `replay domain`은 실제 재생한 시점에서 인수를 검사하므로 뒤의 잘못된 인수를 미리 검출할 때는 `validate actions`를 사용한다. 다음은 코어 `5afe283`의 피어별 행동 허가다. 서버 전용 값을 유지하면서 공개한 행동만 요청하고 응답을 잃거나 재전송한 경우에도 차감은 한 번이어야 한다.

## 2026-12-20 KST · H27 · 명령 선언과 파이프라인의 합성

- `packages/cli/src/{index,protocol,pipeline,cli,service}.ts`, README, 명령 가이드, `tests/{pipeline.test.ts,browser-sdk.mjs}`. `compose/validate/run pipeline`에서 명령 파일과 명령 묶음을 순서대로 연결한다. 전체 단계를 미리 검사하고 단일 입력, 요청 ID, 권한, 최대 64단계와 중간 전달 4 MiB를 확인한다. 읽기·실행·미리보기만 가능하며 변경 명령과 이벤트 구독은 별도로 실행한다.
- 최초 5건 실패 및 미사용 타입 오류를 수정했다. 명령별 오류와 중단된 게임 상태를 보존하고 등록 변경·취소·권한 위반·큰 입력에서 후속 호출이 없었다. 실제 Bash 파이프, 명령 묶음, SDK와 설치본 Chrome 159 Worker의 마지막 Scout 결과가 같았다. A의 타입 검사와 전체 192건, `npm --prefix packages/cli run test:browser` 가이드 28블록 및 Worker 15건 통과. `artifacts/cli/{phase-h27-before.log,phase-h27-contracts.log,phase-h27.log,consumer.json}`.
- 전달될 실제 값은 각 명령이 실행 시 검사한다. 부분 JSON을 적용하거나 여러 파일에 쓰지 않는다. 다음은 코어 `907f4b5`의 도메인 명령 인수다. 수동·예약·AI가 같은 범위와 기본값을 따르고 거부나 미리보기에서 세션을 변경하지 않아야 한다.

## 2026-12-20 KST · H26 · 관찰식과 결합된 질의의 원문 추적

- `packages/cli/src/{input,entities,observations,program,query}.ts`, 명령 가이드와 `tests/observation-locations.test.ts`. 외부 수식·조건식·카탈로그와 질의에 각각 원문을 연결했다. 결합된 조건의 코어 경로를 유지하고 `locations[].source`로 실제 파일 위치를 나타낸다. 중단된 프레임에서는 첫 실행 오류와 조회 중 오류 및 원문을 따로 보존한다.
- 처음 4건 실패 후 누락된 위치를 고치고 잘못된 ID·옵션을 무관한 입력에 표시하지 않는 사례를 추가했다. 상수와 동적 0 나눗셈, 접힌 식 개수, 표준 입력과 세션 원본 보존도 검사했다. A의 타입 검사와 전체 185건, `npm --prefix packages/cli run test:consumer` 설치본과 가이드 27블록 통과. `artifacts/cli/{phase-h26-before.log,phase-h26-focus.log,phase-h26.log,consumer.json}`.
- 코어가 세부 경로를 주지 않는 카탈로그 조회 오류는 해당 문서 전체에 연결한다. 다음은 저장한 명령의 합성이다. 등록소와 호스트 권한으로 전체 단계를 먼저 검사하고 통과한 결과만 다음 입력에 전달한다. 오류 뒤에는 호출이 없어야 하며 실제 셸 파이프와 실행 결과가 같아야 한다.

## 2026-12-20 KST · H25 · 규칙별 오류 전파와 복구 범위

- `packages/cli/src/{core,failures,index,program,completion}.ts`, 명령 가이드와 `tests/{failures.test.ts,browser-sdk.mjs}`. 코어 `32d3d43`의 `plan.failurePaths`와 `failureReportSchema`를 사용한다. `explain failures 'Harvest/Pear#0' -f works/orchard.scenario.yaml --plugins works/orchard.plugins.yaml --locations`가 가능한 오류·처리기·간접 쓰기 경로와 원문 위치를 낸다. 게임·월드·네트워크·도메인·세션도 실행 전 분석할 수 있다.
- 최초 실패 3건 이후 복구 경로 유니온의 타입을 고쳤다. A의 타입 검사와 전체 180건, `npm --prefix packages/cli run test:browser`에서 가이드 27블록과 Chrome 159 Worker 14건을 확인했다. 검사기의 스키마와 규칙별 결과, 지연된 병렬 실패에서 실제로 처리한 오류, 월드의 파생값 원문과 읽기 1회를 대조했다. `artifacts/cli/{phase-h25-before.log,phase-h25-focus.log,phase-h25.log,consumer.json}`.
- 정적 결과는 경로의 도달이나 발생을 보장하지 않는다. `validate failures`는 보고서 구조만 확인한다. 다음은 수식·조건식과 카탈로그 질의의 원문 추적이다. 합성 조건의 내부 경로와 실제 파일 위치를 분리하고 실행 중단 시 첫 오류와 관찰 오류를 함께 보존해야 한다.

## 2026-12-20 KST · H24 · 선택된 기능의 탐색·조립과 조건부 권한

- `packages/cli/src/{registry,service,argv,cli,discovery,packages,recipes,replication}.ts`, 두 가이드와 `tests/plugin-compose.test.ts`. `get/find/describe capability`, `get schema composition`, `create entity`와 게임·프로젝트·월드·네트워크 조립에서 선택한 구현을 사용한다. `argumentPermissions`에 선언한 권한은 인자가 있을 때만 기본 또는 미리보기 권한에 추가된다. 소스 선택이 없는 기능 목록은 파일 권한이 필요 없다.
- 최초 5건 실패, 병렬 코어가 파일을 추가하는 순간의 타입 검사 실패와 테스트용 YAML 줄바꿈 오류를 확인했다. 새 파일 생성 후 재검사하고 사용 예제까지 실제 추천값을 검사하도록 수정했다. 등록소 조회로는 확장이 실행되지 않고 두 조각을 합칠 때 각각 한 번씩 실행된다. 원본과 선택을 제거한 후 배나무와 사과나무 각각 열매 8개를 확인했다. A의 타입 검사와 전체 177건, `npm --prefix packages/cli run test:consumer`의 설치본과 가이드 26블록 통과. `artifacts/cli/{phase-h24-before.log,phase-h24-counter.log,phase-h24-retry.log,consumer.json}`.
- 선택 기능을 담은 프로젝트 조각은 해석된 선언을 저장한다. 플러그인 구현이나 등록소를 직렬화하지 않는다. 다음은 코어의 `failurePaths`가 보고하는 복구 범위다. 규칙 단위의 결과와 원본 위치를 검사기와 대조하고 실제 실패와 복구에서도 같은 경로인지 확인한다.

## 2026-12-20 KST · H23 · 요청별 플러그인과 Studio 두 원문 비교

- `packages/cli/src/{program,packages,review,input,declarations,intents,world-test,entities,completion,contracts,…}.ts`, 명령 가이드와 `tests/{plugin-play.test.ts,browser-sdk.mjs,studio-locations.mjs}`. `--plugins`로 선택한 기능은 한 요청의 게임·시나리오·의도·세션 생성·편집 도구에만 적용한다. 비교 원본에는 `--against-plugins`를 따로 지정한다. `15efcd2`의 리뷰어에 선택 원문과 본문을 전달한다. IR과 저장 세션은 두 원문 없이도 재생된다.
- 초기 실패 5건 이후 병렬 코어 `62bd943`에서 `graph.folded`가 추가돼 결과 검사 2건이 실패했다. 그래프와 관찰 계약에 실제 계산 횟수를 보존하고 이전 설치본에서 없는 값은 생략했다. 목표 선택의 테스트에서 소스 조합의 유니온 타입도 바로잡았다. A의 타입 검사와 전체 171건 통과. 숲·과수원 3초 열매 8·6, 목표 10을 위한 초기 나무 3그루와 편집 전후를 확인했다. 시작 시 검사기 3개를 재실행해 모두 `graph.folded`만 추가되고 상태·출력은 같았다.
- `npm --prefix packages/cli run test:browser`에서 설치본 가이드 25블록과 오프라인 Chrome 159 Worker 13건이 통과했다. `node --import tsx packages/cli/tests/studio-parity.mjs`에서 실제 Studio WebGL 2 SW와 7,950바이트 동일, 양쪽 원문과 연결 해제를 포함해 선택 영역 18곳이 일치했다. `artifacts/cli/{phase-h23-before.log,phase-h23-graph-before.log,phase-h23.log,phase-h23-baseline/comparison.json,studio-nTUmbw/report.json,consumer.json}`.
- 선택은 등록된 코드에 한정된다. 다음은 개별 기능과 생성·합성 경로에서의 선택이다. 파일 읽기가 필요한 경우에만 호스트 권한을 요구하고, 구성한 프로젝트를 선택 파일 없이 다시 열어야 한다.

## 2026-12-20 KST · H22 · 등록 패키지 탐색·선택·합성과 잠금 비교

- `packages/cli/src/{packages,core,protocol,index,locations}.ts`, 빌드·가이드와 `tests/{packages.test.ts,consumer.mjs}`. 코어 `9905597`의 `everlight-engine/plugins`에 연결했다. `get/find/describe/select/compose/validate/resolve/verify/explain package`와 별칭 `plugins`가 호스트별 등록소를 사용한다. `select`와 `compose`의 결과는 다시 합성할 수 있다. 두 파일에서 비롯된 충돌은 합친 요청 경로와 각 파일의 실제 위치를 보존한다.
- 최초 실패 4건과 잠금 비교 실패를 재현했다. 검사기와 카탈로그·검색·두 스키마·의존 순서 일치, 누락·중복 기능·순환·버전 충돌과 잠금의 순서·누락·추가·변경을 확인했다. A의 타입 검사와 전체 165건 및 `npm --prefix packages/cli run test:consumer` 통과. 설치본에서 재정의한 빈 등록소와 과수원 잠금, 가이드 24블록을 확인했다. `artifacts/cli/{phase-h22-before.log,phase-h22-verify-before.log,phase-h22.log,consumer.json}`.
- 버전 목록으로 구현 바이트까지 확인할 수 없다. 선택 파일은 코드를 설치하거나 격리하지 않는다. 다음은 게임·시나리오와 편집 도구에 같은 선택을 연결하는 일이다. 3초의 숲과 과수원 결과, 선택 오류의 파일과 컴파일 이후 독립 재생을 검사한다.

## 2026-12-20 KST · H21 · 명령별 요청·응답 스키마와 구독 이벤트

- `packages/cli/src/{command-schema,completion,discovery,index}.ts`, 빌드·가이드와 `tests/{command-schema.test.ts,consumer.mjs}`. `get schema command --verb inspect --resource entity --pass-through`와 `get schema response`가 등록 항목의 별칭·식별자·컨텍스트와 실제 입력·출력 형식을 반영한다. SDK의 `operationSchema`도 같은 함수를 쓴다. NDJSON 한 줄은 `get schema session-event`로 기술한다.
- 초기 SDK 내보내기 누락을 재현한 뒤 Zod 역변환이 필수 속성에도 기본값을 채우는 것을 확인했다. 이 항목은 JSON Schema의 `required`를 직접 검사한다. 모든 동작의 내부 참조, Scout 예시, 성공·진단·원인, 잘못된 입력 및 확장 해제를 확인했다. A의 타입 검사와 전체 160건, `npm --prefix packages/cli run test:browser`에서 설치한 SDK 타입·가이드 23블록·Chrome 159 Worker 9건 통과. `artifacts/cli/{phase-h21-before.log,phase-h21.log,consumer.json}`.
- 외부 검증기 호환성 전체와 호스트 실행 권한을 스키마로 보장하지 않는다. 다음은 코어 `9905597`의 플러그인 탐색과 선택 합성이다. 선택한 패키지의 의존 순서와 오류 위치를 공개 검사기와 대조한다.

## 2026-12-20 KST · H20 · 저장된 명령의 출력과 스트림 의미 보존

- `packages/cli/src/{argv,cli}.ts`, 명령 가이드와 `tests/{request-output.test.ts,consumer.mjs}`. `--request`는 불러온 동작의 스트림 지원 여부를 실행 전에 검사하고, 결과를 표현할 때 원래 명령의 별칭과 전달 옵션을 적용한다. 권한·프로젝트·표준 입력의 소유권은 바깥 호출이 선택한 호스트에 남는다.
- 실패 테스트 3건을 먼저 실행했다. 직접 실행과 저장 명령으로 전달한 JSON·YAML·텍스트, 후속 컴파일, NDJSON과 오류 응답·요청 ID가 같았다. 대기 시간 초과와 스트림 미지원 쓰기 거부, 파일 부재를 검사했다. A의 타입 검사와 154건, `npm --prefix packages/cli run test:consumer`에서 명령 가이드 23블록 포함 통과. `artifacts/cli/{phase-h20-before.log,phase-h20-focus.log,phase-h20.log,consumer.json}`.
- 스트림 출력 형식은 실행 시 지정한다. 다음은 선택한 명령의 요청과 응답에 대한 동적 JSON Schema다. 실제 Scout 선언, 성공·오류 응답, 세션 제약과 임시로 등록한 확장의 추가·제거가 일치해야 한다.

## 2026-12-20 KST · H19 · SDK와 파일 요청의 JSON 데이터 검사

- `packages/cli/src/{wire,service,argv}.ts`, SDK 가이드와 `tests/{command-data.test.ts,consumer.mjs}`. 재귀 스키마 적용 전 명령의 데이터 속성과 크기를 확인한다. 일반 선언과 같은 깊이 64, 노드 250,000개를 적용한다. ID 복구도 자체 데이터 속성을 확인하며 실패 시 처리되지 않은 예외를 내보내지 않는다.
- 4건의 최초 실패를 확인했다. 중첩 접근자를 실행하지 않으며 상속된 요청, 비어 있는 배열 원소, 순환 참조, 비유한 수, `__proto__`를 거부한다. 일반 객체와 프로토타입 없는 객체, 동결된 입력과 재사용된 값은 허용한다. A의 타입 검사와 전체 151건, `npm --prefix packages/cli run test:consumer` 통과. `artifacts/cli/{phase-h19-before.log,phase-h19-focus.log,phase-h19.log,consumer.json}`.
- 신뢰하지 않는 JavaScript 객체를 격리하는 기능은 제공하지 않는다. 다음은 저장된 명령의 출력 경로다. `validate game --pass-through`를 저장하면 현재 응답 봉투가 다시 씌워지고, 저장된 `watch events`에 NDJSON을 지정하면 `format.unsupported`가 난다. 직접 실행과 응답 형식, 종료 상태, 스트림이 같아야 한다.

## 2026-12-20 KST · H18 · 편집 중 JSON·YAML의 진단과 완성 후보

- `packages/cli/{build.mjs,src/{core,input,review}.ts,tests/{language.test.ts,browser-sdk.mjs,consumer.mjs}}`, README와 명령 가이드. 코어 `16adead`의 `languageTools`로 `complete source`와 `diagnose source`를 연결했다. 완성 후보와 교체 구간만 반환하고 쓰거나 실행하지 않는다. `validate source --pass-through`는 한 번 읽고 검증한 코어 문서를 그대로 전달한다. 명령 단어용 `complete --`는 따로 유지한다.
- 신규 검사 3건 실패 후 A의 타입 검사와 전체 147건, `npm --prefix packages/cli run test:browser` 가이드 22블록과 Chrome 159 Worker 9개 응답 통과. 한글·이모지·CRLF와 인용부호가 있는 입력의 UTF-16 일부만 교체한 후 실제 검사기에 넣었다. 완성 도중인 선언은 진단할 수 있지만 적용 시 거부되고 활성 세션이 보존됐다. `artifacts/cli/{phase-h18-before.log,phase-h18-focus.log,phase-h18.log,phase-h18-browser.json}`.
- 현재 코어에 포함된 언어 서버 프로세스와 별개로 공개 API를 호출한다. 다음은 SDK 원시 요청의 JSON 데이터 경계다. `execute(Object.create(request), ...)`에서 상속된 요청이 실행되고 `requestId` 접근자가 던진 예외가 응답 밖으로 나가는 현상을 재현했다. 데이터가 아닌 요청은 핸들러 호출 전에 구조화된 실패가 되어야 한다.

## 2026-12-20 KST · H17 · 엔티티별 관측과 확정된 구조 편집 기록

- `packages/cli/src/{core,entities,journal,sessions,watch}.ts`, 명령 가이드와 `tests/{entity-watch.test.ts,consumer.mjs}`. `watch entities` 또는 `watch entity Scout`는 기존 `watch events`의 순번·필터·취소·대기·전송 처리를 공유한다. 값과 효과의 대상, 출력·행동 주체, 편집 소유자로 필터링한다. 원문은 저장하지 않고 공개 `StructuralChange`가 수락된 순서와 ID만 이력에 남긴다. 오류 경로 `changes[0].entity`는 별도 입력의 첫 항목을 가리킨다.
- 신규 검사 3건 실패 후 SDK·실행 파일·NDJSON에서 같은 순번을 확인했다. 생성 전부터 기다리던 구독이 다른 프로세스의 생성 한 건만 받고 닫혔다. 삭제한 ID의 과거 이력, 다른 ID와의 구분, 미리보기·충돌·거부 시 이력과 파일 보존을 확인했다. A의 타입 검사와 전체 144건, `npm --prefix packages/cli run test:consumer` 가이드 21블록 포함 통과했다. `artifacts/cli/{phase-h17-before.log,phase-h17-focus.log,phase-h17.log,consumer.json}`.
- 구독은 보존된 이력만 제공하며 이전 형식의 세션에 구조 변경을 소급 생성하지 않는다. 다음은 코어 `16adead`의 공개 언어 API로 편집 중 선언의 후보와 진단을 제공하는 작업이다. 원문을 변경하지 않고 UTF-16 위치를 보존하며 불완전한 입력은 적용되지 않아야 한다.

## 2026-12-20 KST · H16 · 변경 시 자동 저장 정책 시뮬레이션

- `packages/cli/src/{autosave,saves}.ts`, `examples/expedition.autosave.yaml`, 명령 가이드와 `tests/{autosave.test.ts,consumer.mjs}`. `simulate persistence dusk --session summit`은 검증된 세션 사본에 공개 `watch`를 연결한다. 시각별로 `flush`하고 마지막에 `close`한 뒤 실행기를 폐기한다. 정책 안의 참조 오류는 그 문서의 범위를 가리킨다. 관측 시각은 하나 또는 256개 이하의 목록으로 지정한다.
- 처음 실패한 신규 검사 3건에서 직접 코어와 CLI의 번호·상태·파일을 대조했다. 5초에서 시작해 5.5초 보온 효과 만료, 6초 열 감소에 각각 저장했다. 7초까지 저장된 번호는 0, 0, 1, 2, 2, 2이고 저장본은 6초다. 한 번에 7초로 진행하면 마지막 시점에 한 번 저장한다. 미저장이나 일부 확정 후 실패 시 파이프로 성공 선언을 넘기지 않는다. A의 타입 검사와 141건, `npm --prefix packages/cli run test:consumer` 20블록 통과. `artifacts/cli/{phase-h16-before.log,phase-h16-focus.log,phase-h16.log,consumer.json}`.
- 이 명령의 저장소는 메모리다. 상주 실행이나 다른 프로세스의 세션 감시는 시작하지 않는다. 다음은 `watch entity`다. 전체 이벤트와 순번·취소 계약을 공유하며 지정한 엔티티의 값과 확정된 구조 변경만 전달해야 한다.

## 2026-12-20 KST · H15 · 정적 원문 검사와 독립 실행 미리보기

- `packages/cli/{build.mjs,src/{review,core,index,input}.ts,tests/{review.test.ts,completion.test.ts,consumer.mjs}}`, README와 명령 가이드. `validate source`와 `preview source`는 공개 `everlight-engine/review`에 파싱 전 원문을 준다. 명시한 카탈로그와 작품 라이브러리를 주입한다. 종류 판별과 연결, 요약, 실패 위치는 엔진에 맡긴다. 검증 후 입력 전달은 성공할 때만 한다. 실행 미리보기에는 실행과 미리보기 권한이 필요하다.
- 처음 실패한 4건에서 게임, 기능 조합, 시나리오, 월드, 도메인, 네트워크, 스냅샷과 저장 파일을 Studio·직접 코어와 비교했다. 0초의 `tower.frozen`이 실행에만 나타났다. 전체 검사 첫 실행은 137/138로 `pre` 자동완성에 새 `preview`가 나타나 기존 기대값을 수정했다. 확장 동사 해제 시 기본 동사가 남는지 포함해 자동완성 4건과 A의 타입 검사 및 전체 138건 통과. `npm --prefix packages/cli run test:consumer`와 가이드 19블록 통과. `artifacts/cli/{phase-h15-before.log,phase-h15-focus.log,phase-h15.log,phase-h15-completion.log,phase-h15-repeat.log,consumer.json}`.
- 공통 검사 대상 밖의 선언에는 기존 전용 명령을 사용한다. 다음은 `saveOnChange` 정책 시뮬레이션이다. 원본 세션을 유지하면서 여러 관측 시점의 저장 번호와 저장 파일이 공용 `watch`·`flush`·`close` 결과와 일치해야 한다.

## 2026-12-20 KST · H14 · 복원 오류의 경로와 Studio에서 선택한 원문

- `packages/cli/src/{checkpoints,declarations,saves,sessions}.ts`, `tests/{resume-locations.test.ts,studio-locations.mjs,consumer.mjs}`, 사용 안내와 명령 가이드. 스냅샷과 저장 파일의 참조 검사·실행 실패·롤백에 코어의 진단을 유지한다. 원문과 위치는 실행 상태나 새 저장 파일에 들어가지 않는다. CLI 시각 인자 오류는 원문과 분리했다.
- 새 테스트 2건에서 사라진 위치를 재현했다. A의 타입 검사와 전체 134건, `npm --prefix packages/cli run test:consumer`와 `node --import tsx packages/cli/tests/studio-parity.mjs` 통과. 원문 검사기와 시간 역행, 확정된 출력과 오류 원인이 일치했다. Chrome 159의 Studio에서 13개 위치를 직접 선택해 결과를 대조했다. 저장 파일 44행 실패와 35행 원인, YAML 38행의 77, 외부 저장 번호 0을 서로 구분했다. Boreal의 7,950바이트도 일치했다. `artifacts/cli/{phase-h14-before.log,phase-h14-focus.log,phase-h14.log,studio-e4SRpD/report.json,consumer.json}`.
- 코어 `4fd3cbe`에서 `everlight-engine/review`를 공개했다. 다음은 선언 종류를 자동으로 식별하는 공통 검사와 미리보기다. 시각 0의 실패 규칙이 정적 검사에서 실행되지 않고, 실행 미리보기에서는 Studio와 같은 원인을 반환해야 한다.

## 2026-12-20 KST · H13 · 네트워크 서버 저장과 피어 복원

- `packages/cli/src/{network,saves,core}.ts`, `examples/lift.persistence.yaml`, 명령 가이드와 `tests/{network-resume.test.ts,consumer.mjs}`. `create save --network`가 호스트의 게임을 저장한다. `inspect network`와 `replay network`에서 `--save`와 `--server-id`를 주면 현재 네트워크 계획의 `resume`으로 복원한다. 저장 파일의 시드와 입력을 유지하며 이전 피어의 전송 번호·접속 이력은 재사용하지 않는다. 저장 파일을 피어로 보내면 안 된다.
- 신규 4건 실패를 확인하고 구현한 뒤 변경된 코어 `664e4d4`의 `runtime.time` 및 원문 진단을 적용했다. 51ms 저장본에서 100ms로 진행해 Ada는 위치 10.01과 횟수 1, Bo는 위치만 받았다. 2초 지연 효과, 중복 전달, 다른 게임, 이전 시각, 입력·시드 재지정, 두 표준 입력을 검사했다. A의 타입 검사와 132건, `npm --prefix packages/cli run test:consumer` 18개 예제 블록 포함 통과. `artifacts/cli/{phase-h13-before.log,phase-h13-focus.log,phase-h13-core.log,phase-h13.log,consumer.json}`.
- 과거 서버 ID는 저장 데이터에 없다. 새 ID를 배정하는 책임은 호출자에게 있다. 네트워크 전송은 프로세스 내부다. 다음은 저장 선언과 스냅샷의 진단 범위다. 시간 역행과 지연 실패, 외부 저장 번호와 내부 입력 커서 오류가 Studio와 일치해야 한다.

## 2026-12-20 KST · H12 · 프로젝트 저장 슬롯과 조건부 쓰기

- `packages/cli/src/{slots,index}.ts`, `tests/{slots.test.ts,consumer.mjs}`, README와 명령 가이드. `get slots`, `save slot`, `inspect slot`, `export slot`은 게임 ID와 슬롯으로 격리한 `SaveStore`를 사용한다. 원본 세션 해시, 슬롯의 정수 번호와 실제 읽은 파일 해시를 구분한다. 쓰기는 한 문서씩, 생성은 부재할 때만 가능하다. 미리보기·버전 이행·조회는 파일을 변경하지 않는다.
- 신규 검사 4건의 최초 실패와 성공을 기록했다. 생성·갱신에서 각각 두 프로세스 중 하나만 성공했다. 숫자가 그대로인 채 바이트가 바뀌어도 기존 파일을 보존한다. 버전 역행, 끊긴 이행, 다른 게임·다른 슬롯, 잘린 JSON, 손상된 UTF-8을 거부한다. 설치 검사와 가이드 17블록이 통과했다. 전체 검사 중 한 프로세스가 편집 중인 코어의 `simulation.js`에서 `compileGame`을 가져오지 못했다. 실제 export를 확인하고 코드 변경 없이 `node --import tsx --test packages/cli/tests/network.test.ts` 4건, A의 타입 검사 및 전체 128건을 재실행해 통과했다. `artifacts/cli/{phase-h12-before.log,phase-h12-focus.log,phase-h12.log,phase-h12-network.log,phase-h12-repeat.log,consumer.json}`.
- 정책이 특정 게임 선언의 지문을 보장하지 않아 호스트가 두 입력의 대응을 정한다. 다음은 로컬 네트워크 서버의 체크포인트 복원이다. 새 서버 ID로 재개하고 지연 효과는 한 번만 나타나며 공개한 필드만 복제되어야 한다.

## 2026-12-20 KST · H11 · 저장 정책과 이동 가능한 저장 파일

- `packages/cli/src/{saves,core,checkpoints,declarations,index,node,protocol,sessions}.ts`, 빌드·저장 예제·사용 안내·가이드·`tests/{saves.test.ts,ui.test.ts,consumer.mjs}`. 공개 `compilePersistence`와 `memoryStore`로 저장 정책을 검증하고 세션에서 `create save`로 파일을 만든다. `validate save`, `inspect save`, `import session`은 코어의 `readSave`와 복원 API를 쓴다. 호스트가 명시한 이행 함수만 정책에 연결한다. 신뢰할 수 있는 파일만 재개한다.
- 새 검사 3건의 최초 실패를 확인한 뒤 A의 타입 검사와 전체 124건 통과. 1초 시점 Station의 대기 작업을 2→3→4초에 걸쳐 재개해 도착이 한 번만 전달되고 출발이 반복되지 않음을 확인했다. 잘못된 메타데이터와 체크포인트도 거부한다. 설치본의 테스트 변수 중복 선언을 수정하고 `node --check packages/cli/tests/consumer.mjs`와 `node packages/cli/tests/consumer.mjs`를 다시 실행해 설치 명령과 가이드 16블록이 통과했다. `artifacts/cli/{phase-h11-before.log,phase-h11-focus.log,phase-h11.log,consumer.json}`.
- 여기서는 저장 파일을 반환한다. 다음은 정책 ID별 프로젝트 저장 슬롯이다. 같은 저장 번호를 제시한 동시 쓰기는 하나만 성공하고 미리보기와 읽기 중 이행은 디스크에 반영되지 않아야 한다.

## 2026-12-20 KST · H10 · 명령 서비스의 브라우저 Worker 실행

- `packages/cli/{build.mjs,package.json,examples/worker.mjs,tests/{browser-sdk,consumer}.mjs,README.md,guides/sdk.ko.md}`. 빌드에서 공유 청크의 정적 의존성을 추적한다. SDK·CLI 표현·선택 모듈이 Node 내장 모듈을 당기거나 기본 진입점이 작업 공간을 포함하면 실패한다. 설치본은 파일명과 텍스트 쌍만 전달받는 Worker 예제를 제공한다. 일반 소비 검사는 이 예제의 브라우저 번들까지 확인한다.
- `npm --prefix packages/cli run test:browser` 통과. 첫 시도는 출처가 없는 빈 페이지에서 최소 Blob Worker 자체가 로드되지 않았다. 테스트에서만 로컬 주소 응답을 합성해 출처를 정했다. 두 번째 시도는 번들 내부의 `document` 함수를 DOM으로 오인하여 전역 객체 검사를 고쳤다. 오프라인 Chrome 159의 모듈 Worker에서 두 시각의 Scout·없는 엔티티·쓰기 권한 거부·다른 프로젝트 거부·리소스 탐색 응답 6개가 실행 파일과 일치한다. 설치 패키지에 브라우저 의존성을 추가하지 않았다. 기록은 `artifacts/cli/{phase-h10-browser.json,build.json}`에 있다. 이번 변경은 제품 TypeScript 소스를 바꾸지 않아 설치 소비자와 빌드 검사만 다시 실행했다.
- `8b6759c`에서 저장 API와 코어 tarball이 공개됐다. 다음은 정책·저장 파일의 검증과 독립 재개다. 기존 검사기와 같은 상태 및 출력이 나와야 하며 저장된 시점 이전의 이벤트가 다시 전달되면 안 된다.

## 2026-12-20 KST · H9 · 복제 계약과 명시적 필드 선택

- `packages/cli/src/{core,input,network,replication,world}.ts`, `examples/lift.contract.yaml`, `tests/{network.test.ts,replication.test.ts,consumer.mjs,studio-locations.mjs}`, 사용 안내와 명령 가이드. 코어 `b87dbea`의 `replicationContractSchema`, `replicatedFields`, `network`, `compileNetworkResult`를 연결했다. `validate replication-contract`는 구조, `get replication-fields`는 복제 요청만, `compose network --contract`는 호스트 전체의 정책을 검사한다. 선언 입력을 한 스트림에서 중복 소비하지 않는다. 계약과 호스트 파일이 다르면 각자의 원문에서 충돌 위치를 얻는다.
- 세 신규 검사의 최초 실패를 확인했다. A의 타입 검사 및 전체 121건, `npm --prefix packages/cli run test:consumer` 15개 예제 블록 포함 통과. 미등록 필드, 중복 계약, 공개 대상 불일치와 로컬 전용 복제는 거부됐다. 재접속한 Ada의 카운트는 1, Bo에게는 해당 필드가 없다. 어느 복제본에도 연료나 계약이 없었다. `node --import tsx packages/cli/tests/studio-parity.mjs`에서 호스트 107행과 계약 160행을 포함한 7개 선택 범위가 일치했다. `artifacts/cli/{phase-h9-before.log,phase-h9-focus.log,phase-h9.log,consumer.json,studio-zapP5F/report.json}`.
- 실제 외부 피어 연결·인증은 제공하지 않는다. 작업 중 추가된 `everlight-engine/persistence`에서 `compilePersistence`, `saveSchema`, `readSave` 등 공개 export 8개를 확인했다. 저장·복원·동시 수정은 배포 tarball도 대조해 연결할 예정이다. 다음은 CLI SDK의 분리 검증이다. 설치본을 브라우저 Worker로 묶고 Node·DOM·Studio 없이 동일한 Scout 명령을 실행해 프로세스와 응답을 대조한다.

## 2026-12-20 KST · H8 · 월드 변경안 합성과 되돌리기

- `packages/cli/src/world.ts`, `tests/world.test.ts`, `guides/commands.ko.md`. `compose world-edit -f east.json --with west.json --pass-through`는 현재 버전에 묶인 하나의 변경안을 내놓는다. 결과도 다시 합성할 수 있다. 원래 편집과 같은 검증·생성 단계를 거치며 저장은 `apply`만 수행한다. 실제로 바뀐 속성은 결과의 `undo`로 되돌린다. 이 역변경도 일반적인 변경안이고 새 버전에만 적용된다. YAML 주석과 서식까지 복구하는 방식은 아니다.
- 새 검사 4건의 최초 실패를 확인하고 세 계획의 합성·적용·복구·재적용, 타 작성자의 변경 뒤 역변경 거부, 서로 다른 월드·버전·중복 속성·두 stdin·256건 초과·잘못된 단위 거부, 1e-7도와 무변경을 검사했다. A의 타입 검사 및 전체 118건, `npm --prefix packages/cli run test:consumer` 설치본 예제 14블록 포함 통과했다. `artifacts/cli/{phase-h8-before.log,phase-h8-focus.log,phase-h8.log,consumer.json}`.
- 새 코어 `b87dbea`에 복제 계약이 추가됐다. 다음은 계약을 기존 호스트에 붙여도 전송 필드가 늘지 않고, 충돌 시 호스트와 플러그인 원문 양쪽을 진단하며 타 피어에 비공개 상태가 나타나지 않음을 검증한다.

## 2026-12-20 KST · H7 · Studio 선택 범위와 월드 진단 대조

- `packages/cli/src/{world,world-test,headless,locations}.ts`, `tests/{studio-parity.mjs,studio-locations.mjs,locations.test.ts}`, README. 코어의 월드 검증과 내장 시뮬레이션 오류를 해당 파일에 연결한다. `simulate world --replay`에서 별도 입력 오류가 월드의 `simulation` 전체를 가리키던 실패를 재현했다. 이제 원래 오류 경로 `simulation.inputs[i]`와 외부 파일의 실제 범위 `[i]`를 따로 보존한다.
- `npm --prefix packages/cli run test:studio`와 같은 `node --import tsx packages/cli/tests/studio-parity.mjs` 통과. Chrome 159, WebGL 2 SW에서 Studio가 독립 검사한 네 문서의 오류 다섯 건을 직접 클릭해 CLI가 지정한 문자열·시작·끝·행·열과 대조했다. 런타임 원인 두 개, CRLF 합성 호출, BOM 포함 중복 키, 동쪽 첨탑 높이 -50을 확인했다. 기존 GUI·CLI 저장본도 7,950바이트 동일했다. `artifacts/cli/studio-oyFkwk/{report.json,selected.png}`.
- 전용 타입 검사와 전체 115건 통과. `artifacts/cli/phase-h7{,-focus}.log`에 수정 결과와 원래 실패가 있다. Studio는 검사 창에서 사본을 열었으며 CLI가 직접 창을 제어하는 호스트 연결은 여전히 E4 요청이다. 다음은 동일한 세계에 대한 계획 합성과 버전을 지정한 역변경 검증이다. 같은 속성 중복, 버전 충돌, 오래된 되돌리기는 원본을 보존해야 한다.

## 2026-12-20 KST · H6 · 선언 및 실행 실패의 원문 위치

- `packages/cli/src/{core,input,program,protocol,locations,diagnostics,documents,cli,declarations,behavior,domains,sessions}.ts`, `build.mjs`, `tests/{locations.test.ts,consumer.mjs}`, 사용 안내와 명령 가이드. 코어 `bbd7f1d`의 `declarationSource`, `expandGame`, `traceSource`를 사용한다. 문서별 추적기는 해당 호출 동안만 유지한다. `error`와 분리한 `locations`, `diagnosticLocations`에 UTF-16 범위와 원인·분기·합성 호출·카탈로그 행을 보존한다. `get schema source-location`과 `explain error`로 다시 읽을 수 있다. 세션에 최초 파일 원문을 복제하지 않는다.
- `node --import tsx --test packages/cli/tests/locations.test.ts` 최초 3건 실패, 현재 5건 통과. CRLF, 한글, BOM, 이모지, 중복 키, SDK 동시 실행, 보조 입력의 문법·검증·바인딩, 시나리오 질의 및 런타임 원인 위치를 검사기와 대조했다. A의 전용 타입 검사 및 전체 114건 통과. 로그는 `artifacts/cli/{phase-h6-before,phase-h6-locations,phase-h6-final}.log`.
- `npm --prefix packages/cli run test:consumer`에서 이전 로더의 `syntax.invalid`와 다른 새 코어 원인 `declaration.invalid`를 확인했다. 바깥 `input.syntax`를 유지하고 원인은 코어 반환값을 보존하도록 소비 계약과 문서를 갱신한 뒤 통과했다. 다음은 `3e2bb87`에 추가된 Studio 선언 검사에서 CLI 위치와 실제 선택 범위를 대조하며 월드 오류도 연결한다.

## 2026-12-20 KST · H5 · 설치본에서 실행하는 명령과 SDK 가이드

- `packages/cli/{README.md,guides/*.ko.md,examples/walkthrough.sh,examples/sdk.mjs,build.mjs,tests/{consumer.mjs,walkthrough.test.ts}}`를 갱신했다. 개발 진입점과 오프라인 설치, 출력과 권한, 세션 시계, 파일 버전, 셸 완성 및 호스트 연동을 구분했다. 예제는 원본을 복사한 임시 프로젝트에서 Scout, Boreal, 이벤트 구독, 빌드와 검증을 거친다. SDK는 같은 요청을 실행하고 관측소 조회를 등록·해제한다.
- `./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json` 및 `node --import tsx --test packages/cli/tests/*.test.ts` 109건 통과. 공백이 있는 경로를 포함한다. 명령 가이드를 설치본에 대조하다 여러 동작을 `simulate domain`에 전달한 오류를 재현해 `replay domain`으로 수정했다. `npm --prefix packages/cli run test:consumer`에서 가이드의 셸 12블록과 SDK 코드 1블록까지 연속 실행해 통과했다. 기록은 `artifacts/cli/{phase-h5.log,consumer.json}`에 있다.
- 새 코어 `bbd7f1d`가 공개한 `declarationSource`와 `expandGame`은 아직 CLI에 미연결이다. 다음은 검사기의 원문 위치와 대조해 합성·리플레이·런타임 실패가 원래 오류를 유지하고 같은 파일과 범위를 가리키는지 확인한다.

## 2026-12-20 KST · H4 · 경로를 조회하고 행동으로 합성

- `packages/cli/src/{routes,behavior,checkpoints,core,index}.ts`, `examples/{depot.domain,home.navigate}.yaml`, `tests/{routes.test.ts,consumer.mjs}`. `query route Drone -f packages/cli/examples/depot.domain.yaml --navigation packages/cli/examples/home.navigate.yaml`는 `compileNavigation`과 `find`를 사용한다. `explain route`로 의존성과 명령, `get schema navigate`로 전체 경로 입력 형식을 확인한다. `compose behavior Drone -f <경로> --domain <도메인> --otherwise land --pass-through`는 도착 시 수행할 명령을 연결해 다시 실행 가능한 행동 선언을 반환한다.
- `node --import tsx --test packages/cli/tests/routes.test.ts` 처음 3건 실패와 타입 검사의 비교 대상 순서 오류 후 3건 통과. 0→1→3 비용 2에서 첫 통로를 지나 문을 닫으면 1→2→3 비용 3으로 전환했다. 한 번에 한 통로씩 이동하고 도착 후 land 한 번, 잘못된 지점·비용·명령, 도달 불가, 조회의 세션 보존을 검증했다. A 전용 검사 `artifacts/cli/phase-h4.log` 108건, 독립 소비 검사 통과. 코어 `52b060a` 이후의 `everlight-engine/ai` 공개 export가 필요하다. 패키지 버전 문자열만 같은 이전 개발본은 대상에서 제외한다. 지형에서 통로를 자동 생성하지 않는다.
- 다음은 H5의 사용 가이드다. 최초 설치부터 Scout·미리보기·세션·저장 요청·독립 실행까지 사본에서 재현하고 패키지에 포함한 예제를 실제 설치본으로 실행한다.

## 2026-12-20 KST · H3 · CLI 저장부터 Studio 화면 반영과 편집 충돌까지

- `packages/cli/tests/studio-{host,parity,live}.mjs`, `package.json`. 선택형 `npm --prefix packages/cli run test:studio`에서 원래 Boreal의 GUI와 CLI 동쪽 510 m, 서쪽 470 m 저장본 7,950바이트가 같았다. `artifacts/cli/studio-IsPAD3/report.json`. 이 동등성 측정은 대상으로 정한 첨탑 높이 편집 한 종류 중 한 종류이며 전체 편집 기능에 대한 비율은 알 수 없다.
- `npm --prefix packages/cli run test:studio-live`는 빌드한 CLI와 임시 소스 사본의 Vite·Chrome을 사용한다. 원본 월드를 그대로 두고 사본의 지형 셀 192, 해상도 0.5, 블룸 0, 고정 프레임 216과 소프트웨어 WebGL 2로 확인했다. Chrome 159.0.8154.108에서 CLI 호출부터 인스펙터 갱신과 캔버스 캡처가 끝날 때까지 510→470→510 m 각각 631.4, 617.7, 526.3 ms. 브라우저 자동화와 캡처가 포함된 관측 상한이다. 모니터 출력 지연이나 일반 GPU 성능 수치로 해석하지 않는다. 캔버스와 페이지가 유지됐고 기준 흔들림 0픽셀, 편집마다 602픽셀 변화, 같은 높이로 되돌리면 화면도 복원됐다.
- 미저장 서쪽 490 m와 CLI의 동쪽 540 m가 병합됐다. 같은 속성의 충돌에서는 Studio가 경로를 알리고 동쪽 560 m를 유지했으며 디스크는 530 m였다. `artifacts/cli/live-OryvLV/{report.json,before.png,edit-1.png,merged.json,conflict.json}`. 두 검사와 포맷 검사 통과. 작업 공간 자체를 여는 공개 Studio 계약은 여전히 E4의 요청 사항이다.
- 다음은 H4의 경로 탐색이다. 코어 `52b060a`의 선언과 길 찾기를 사용해 통로가 닫혔을 때 다른 길을 조회하고, 행동 선언으로 합성해 한 단계씩 이동한다. 조회는 세션을 바꾸지 않아야 한다.

## 2026-12-20 KST · H2 · 도메인 행동 선택과 부분 성공 처리

- `packages/cli/src/{behavior,core,journal,sessions}.ts`, `build.mjs`, `tests/{behavior.test.ts,ui.test.ts,consumer.mjs}`, `examples/beacon.behavior.yaml`. 코어 `78a3e55`의 `everlight-engine/ai`에서 선택 규칙을 연결한다. `simulate behavior -f packages/cli/examples/beacon.behavior.yaml --domain packages/cli/examples/beacon.domain.yaml --at 500ms --trace`는 재생 뒤 한 번 판단한다. `run behavior -f driver.yaml --session summit --expected-revision <버전>`은 세션 시각에서 한 번 판단해 성공한 결과와 `behavior.selected`를 함께 게시한다.
- 최초 새 검사 3건 실패. 구현 중 코어 작업 트리에 경로 결과가 추가돼 엄격한 결과 검사가 2건을 거부했다. `routes`가 있는 새 결과 및 해당 필드가 없는 이전 공개 배포본을 모두 검증한다. 기존 검사기와 SDK, 직접 실행과 실제 파일 세션에서 비교했다. touch → shift → behavior.idle, 시도·원인·표현, 숨은 후보의 연결 오류, 일부 상태가 남은 입력의 대체 명령 미실행과 세션 보존을 검증했다. `artifacts/cli/phase-h2{,-red,-focus,-routes}.log`, A 전용 검사 105건과 독립 설치 검사 통과. 공개 입력 스키마 대조 18종.
- 다음은 H3의 Studio 반영 검사다. 분리한 소스와 월드 사본에서만 CLI를 실행한다. 새로고침 없이 스스로 읽어들인 화면에 변경이 나타나는지 측정하고, 편집하지 않은 값과 원본이 유지되어야 한다. 읽기 전용 경로 검색은 코어 공개 범위를 확인한 후 별도 연동한다.

## 2026-12-20 KST · H1 · 프로세스와 명령·세션·엔진 측정

- `packages/cli/package.json`, `examples/studio/tests/bench.mjs`. `npm --prefix packages/cli run bench`는 CLI를 빌드해 프로세스 4종과 로딩된 SDK·엔진·파이프라인 8종을 순서를 바꿔 반복한다. 실제 결과와 수신한 이벤트를 매번 검증한다. 초기에는 파이프라인 요청이 호스트의 임시 프로젝트와 달라 거부됐다. 외부 프로젝트를 명시하고 다시 실행했다. 표본은 `artifacts/cli/bench.json`, 초기 출력은 `phase-h1{,-fixed}.log`에 있다.
- `78a3e55` 체크아웃, CLI `34df02b`, Node 24.18.0, Darwin arm64, Apple M1 Max에서 측정했다. 단위는 ms, 중앙값/p95. 새 프로세스는 2회 준비 후 각 20회로 빌드본 버전 155.07/159.96, Scout 166.09/168.70, 세션 161.47/165.13, 소스 Scout 267.33/277.33. 새 Node 프로세스 생성부터 종료까지 포함하고 OS 캐시를 지우지 않았다.
- 15회 준비 후 각 100회로 SDK 버전 전달 0.014/0.022, 리소스 목록 0.053/0.066, 명령 스키마 0.253/0.316, 로컬 세션 재연결 0.629/1.009, 파일에서 합성하여 조회 0.850/1.193, 검증·컴파일·재생 파이프라인 2.429/3.020. 이미 읽은 직접 작성 선언의 준비·재생 0.018/0.032, 컴파일 포함 0.069/0.112. 50ms 파일 감시를 준비한 뒤 단계 요청에서 이벤트 수신까지 20회 51.78/57.26. 독립 측정값이며 다른 환경이나 응답 보장 수치로 일반화하지 않는다.
- 다음은 H2의 새 공개 행동 API `everlight-engine/ai`다. 후보 검사와 한 번의 판단을 코어 및 기존 검사기와 대조하고, 커밋된 실패를 다시 시도하지 않으며 세션을 보존하는지 검증한다. H3에서는 격리된 Studio에서 CLI 쓰기부터 화면 변화까지 따로 검사한다.

## 2026-12-20 KST · G9 · 게임과 동일한 읽기 전용 관찰식

- `packages/cli/src/{observations,core,entities,index,program,query}.ts`, `examples/{cold.predicate,scout.formula}.yaml`, `tests/{observations.test.ts,consumer.mjs}`. 코어 `0c6be3e`의 수식·조건식 스키마와 컴파일러를 공개 어댑터에 연결했다. `query formula|predicate <엔티티>`, `explain`과 `get entities --predicate`가 게임·시나리오·도메인·저장 세션에 동작한다. `--where`의 비교도 코어 DSL로 조합한다. 조건 파일은 엔티티별로 바인딩하며 없는 참조를 값 0으로 간주하지 않는다.
- `node --import tsx packages/cli/src/main.ts query formula Scout -f works/expedition.compose.yaml --replay works/expedition.replay.json --at 5.5s --expression packages/cli/examples/scout.formula.yaml --json`. 5초 15, 5.5초 12.5, 감속 조건 거짓→참. 관계·시각·등록된 연산과 단락 평가, 임의 코드 거부, 세션 바이트 보존을 SDK 및 엔진과 대조했다. 정지한 게임의 조회식도 실패할 때 주 오류가 바뀌던 문제는 별도의 `observed.observationError`로 해결했다. 최초 3건 및 오류 우선순위 1건 실패 뒤 A 전용 검사 `artifacts/cli/phase-g9.log` 102건, 설치본 통과.
- 다음은 H1의 재현 가능한 측정이다. 새 프로세스와 이미 로드된 서비스, 엔진 처리, 기존 세션 복원, 탐색·스키마 조회의 검증된 작업을 분리해 표본 수와 중앙값, 상위 지연을 기록한다. 화면 첫 변화는 별도 Studio 검사로 다룬다.

## 2026-12-20 KST · G8 · 확장의 등록 불변식과 호스트 권한

- `packages/cli/src/{registry,options,argv,input,service,sessions}.ts`, `tests/registry.test.ts`. 중복된 전역·로컬 플래그, 존재하지 않는 위치 인자, 효과에 필요한 권한 또는 미리보기 인자가 없는 연산을 등록 전에 거부한다. 위치와 권한 배열은 복사·고정한다. 구조화된 옵션은 엔진 JSON 로더로 해석한다. 읽기 및 미리보기의 저장 포트로는 커밋할 수 없고 파일시스템 권한 없는 호스트의 파일 읽기도 차단된다. 신뢰된 등록 함수의 호스트 계약이며 임의의 외부 플러그인을 실행하는 샌드박스 기능은 제공하지 않는다.
- `node --import tsx --test packages/cli/tests/registry.test.ts` 최초 4건 실패 후 전부 통과. 오염된 등록이 남지 않음, 원래 배열 변경, 잘못된 확장 핸들러가 시도한 저장과 권한 없는 읽기의 실제 호출 횟수 0회, 구조화된 인자와 중복 키를 검사했다. A 전용 검사 `artifacts/cli/phase-g8.log` 98건 및 설치본 통과.
- 다음은 G9의 읽기 전용 수식이다. 새 코어 `0c6be3e`의 `plan.formula`·`plan.predicate`로 입력을 해석하고 값·의존성·오류를 직접 호출과 대조한다. 세션에서 질의해도 시간과 관측 이력이 유지돼야 한다.

## 2026-12-20 KST · G7 · 미리보기와 저장의 대상 검사 일치

- `packages/cli/src/{protocol,documents,node,world,project,headless,sessions,intents,workspace}.ts`, `tests/preview.test.ts`. SDK에서 저장소를 제공할 때 `Documents.check(file, expected, next)`로 잠금·임시 파일 없이 버전, 새 파일의 존재 여부, 경로와 바이트 크기를 확인한다. 미리보기 결과는 예약이 아니다. 저장 때는 동일한 조건을 잠금 아래에서 다시 검사하며 신규 파일 생성 경합도 `revision.conflict`로 변환한다. 세션은 실제 직렬화한 문자열을 다시 읽어 복원한다.
- `node --import tsx --test packages/cli/tests/preview.test.ts` 초기 3건 실패. 중복된 생성·빌드·작업 공간·세션, 프로젝트 밖 경로, 심볼릭 링크, 잠금, 부모 디렉터리 누락, 초과 크기, 준비 중 수정에 대한 원본과 디렉터리 보존을 검증했다. 오류 전체를 일부 필드만 있는 객체와 비교한 테스트도 코드·한도·기준 버전 검증으로 수정했다. A 전용 검사 `artifacts/cli/phase-g7.log` 94건 및 설치본 통과. 디스크 여유·OS 쓰기 권한의 최종 확인은 실제 쓰기 시점에 이뤄지며 C에 기록한 외부 작성자 경합 제한은 남는다.
- 다음은 G8의 등록소 계약이다. 확장이 등록하는 인자와 전역 옵션이 서로 가리거나 등록 이후 권한 목록이 원본 참조를 통해 바뀌지 않도록 한다. 기존 명령의 도움말·완성·실행 일치와 SDK의 동적 등록 해제를 함께 확인한다.

## 2026-12-20 KST · G6 · 스냅샷 검증과 독립 세션 가져오기

- `packages/cli/src/{declarations,sessions,journal}.ts`, `tests/{checkpoint.test.ts,session.test.ts,consumer.mjs}`. `export snapshot --session summit --pass-through | validate snapshot --stdin --pass-through | import session rescue --stdin`의 각 단계는 별도 CLI 호출이다. 복원은 코어 `restoreGame`으로 검사한다. 가져오기는 게임 스냅샷만 받아 새 세션과 새 관측 이력을 만든다. 원래 세션에 포함된 도메인 부가 선언·달력·이력은 엔진 스냅샷의 일부가 아니다. 생성과 가져오기에 `--dry-run`을 추가했다.
- `node --import tsx --test packages/cli/tests/checkpoint.test.ts`에서 코어 `c0b4424`·`170a350`의 지연된 실패·완료·대기, 중간 복원과 복구, 잘못된 소유자의 가져오기·롤백 거부를 확인했다. 복원하지 않은 코어 실행과 매번 다른 프로세스에서 2.1초·2.25초·4초에 다시 연 스냅샷과 출력이 같았다. 초기 실패 2건 후 A 전용 검사 90건과 독립 소비 검사 통과. `b30966c`의 입력별 확정 여부까지 추가해 단독 4건 통과. `error.context.committed`가 참인 실패도 보존된 세션의 `observed.applied`는 거짓이며 이벤트와 파일은 바뀌지 않았다. `artifacts/cli/phase-g6{,-red,-receipts}.log`.
- 다음은 G7의 미리보기 저장 조건이다. 현재 신규 경로의 중복·프로젝트 이탈은 실제 저장 때만 검사한다. 같은 조건에서 계획과 실행 모두 거부하고 잠금이나 임시 파일도 만들지 않아야 한다.

## 2026-12-20 KST · G5 · 명령 선언 내보내기·검증·실행

- `packages/cli/src/{requests,argv,options,cli,service,index}.ts`, `tests/{requests.test.ts,consumer.mjs}`. `--emit-command`로 정규 명령을 내보낸다. `validate command -f <문서>`는 요청 스키마, 등록된 연산·인자·ID와 호스트 권한을 확인한다. 대상 파일 읽기, 버전 대조와 업무 규칙 검사는 연산 실행 또는 미리보기에서 진행한다. `--request <문서|->`는 프로젝트와 권한을 외부 호스트에 고정하고 SDK와 같은 서비스를 한 번만 호출한다. 명령과 그 입력에 표준 입력을 중복 지정할 수 없다.
- `node --import tsx packages/cli/src/main.ts --request docs/features/verb-first-cli/inspect-scout.command.json --read-only --json`. JSON 파일·YAML 표준 입력·SDK에서 ID와 결과가 같았다. 별칭 정규화, 쓰기 검증 시 비실행, 읽기 전용 거부, 선택한 프로젝트 이탈과 추가 권한 거부, 잘린 요청과 단일 입력 검증. 최초 4건 실패 후 `artifacts/cli/phase-g5-focus.log` 4건, A 전용 검사 `phase-g5.log` 87건과 독립 소비 검사 통과.
- 다음은 G6의 지연된 병렬 작업이다. 진행 중인 분기를 저장한 후 별도 프로세스에서 복구한다. 코어 `c0b4424`·`170a350`의 시간별 합류, 오류, 복구와 잘못된 소유자 거부를 원본 유지와 함께 대조한다.

## 2026-12-20 KST · G4 · 작업 공간을 도구 단위로 생성·배치

- `packages/cli/src/{layout,workspace,world}.ts`, `tests/{workspace.test.ts,consumer.mjs}`. 선택 모듈에 `create workspace <id> --world 01-boreal --output fresh.yaml`과 뷰포트·인스펙터의 생성·조회·도킹·분리·활성화·복제·닫기, 인스펙터의 대상 변경을 연결했다. `--workspace`로 활성화한다. 새 월드 참조로 시작하면 view 뷰포트에 scene 범위를 둔다. 캔버스에 타일을 추가할 때 좌표는 명시하고 기본 크기는 뷰포트 960×640, 인스펙터 360×640으로 정했다. 비율은 분할의 첫 자식에 적용한다.
- 임시 월드 사본으로 고정·선택 인스펙터를 추가하고 `dock inspector following --to pinned --side bottom`을 적용했다. 기존 Boreal 작업 공간 예시와 정규화한 결과가 동일했다. YAML 저장, 되돌리기와 다시 적용, 자동 완성, 탭과 고정 대상의 독립성, 닫을 수 없는 뷰포트, 자기 자신으로 도킹, 잘못된 ID를 대조했다. `artifacts/cli/phase-g4-red.log` 2건 실패 후 `phase-g4-focus.log` 8건과 `phase-g4.log` A 전용 검사 83건, 설치본 `consumer.json` 통과. 원본 월드에 작업 공간을 기록하지 않는다.
- Studio 직접 복원 요청은 E4와 같다. 다음은 G5의 명령 선언 왕복이다. 명령 예시를 argv로 내보내고 검증·실행해 같은 JSON 결과를 얻는다. 파일로 받은 선언은 호스트 권한이나 선택된 프로젝트를 확대할 수 없어야 한다.

## 2026-12-20 KST · G3 · 실패 프레임의 상태와 병렬 진단

- `packages/cli/src/{diagnostics,cli,core,index}.ts`, `tests/{diagnostics.test.ts,consumer.mjs}`. 코어 `d3ab447`·`4cc13f1`의 복구와 병렬 보고서를 사용한다. `explain error --stdin`은 엔진 오류, 실패 Result 또는 실패한 CLI 응답을 읽는다. `parallelReport`가 해석한 선언 순서와 분기 번호, 인과 관계를 구별해 부모 인덱스가 있는 목록으로 변환한다. 기본 오류 출력에는 최대 32건, 설명에는 최대 4,096건을 표시한다. 원본 JSON 응답에 이 표시 제한을 적용하지 않는다.
- `node --import tsx --test packages/cli/tests/diagnostics.test.ts`에서 파생값 계산 실패 시 직전 단계의 turns=1과 check만 관측했다. 실패한 단계의 rate 변경과 moving 출력·대기는 남지 않았다. 파일 세션의 실제·미리보기 명령 실패에서 바이트와 이벤트 순번이 유지됐다. 중첩 병렬 실패와 두 단계 원인 추적은 최초 2건 실패 후 통과했다. A 검사 81건과 독립 소비 검사 통과. `artifacts/cli/phase-g3{,-red}.log`, `consumer.json`.
- 다음은 G4의 선택형 도구 생성과 도킹이다. 월드 사본 하나에서 시작해 템플릿 복사 없이 CLI로 Boreal 작업 공간과 같은 문서를 만들고 저장·복원 및 되돌리기를 대조한다. 실제 Studio의 작업 공간 수신은 E4의 호스트 계약 대기다.

## 2026-12-20 KST · G2 · 실행 등록소에서 읽는 셸 자동 완성

- `packages/cli/completions/everlight.{bash,zsh}`, `src/{completion,options,argv,cli,registry,index,discovery,entities,declarations,sessions,world}.ts`, `tests/{completion.test.ts,consumer.mjs}`, `build.mjs`. `complete --` 뒤의 단어는 완성 중인 입력이다. 등록된 연산·별칭·인자·열거값과 리소스의 식별자 조회를 사용한다. 쓰기 핸들러는 호출하지 않는다. 셸로 돌아갈 문자열은 안전한 단어로 제한하고 인용된 단어 경계를 유지한다. 파일 내용과 체크포인트는 명시적 경로 또는 세션에서만 읽는다. 다른 프로젝트는 완성 명령 자체에 `--project`를 지정한다.
- 재현은 `node --import tsx packages/cli/src/main.ts complete -- inspect entity -f works/expedition.compose.yaml Sc`다. 미구현 4건 실패 후 Bash·Zsh에서 실제 프로세스를 호출해 동일한 후보와 입력의 비실행을 검증했다. 등록 해제, 옵션 중복 제외, 표준 입력 비소비, 없는 파일, 세션 보존과 독립 설치본의 Scout 완성을 대조했다. A 전용 검사 78건, `npm --prefix packages/cli run test:consumer` 통과. `artifacts/cli/phase-g2{,-red}.log`, `consumer.json`. 셸 설정 파일이나 전역 설치는 변경하지 않았다.
- 다음은 G3의 진단이다. 병렬 코어의 파생값 안정화 실패와 여러 독립 분기의 실패를 실제 연산으로 발생시킨다. 원인과 분기 경로를 보존하고 실패한 쓰기에서 이전 세션과 이벤트 이력이 동일해야 한다.

## 2026-12-20 KST · G1 · 도움말과 어댑터의 요청·응답 계약

- `packages/cli/src/{argv,cli,registry,discovery,protocol,watch}.ts`와 `tests/{adapter,service}.test.ts`. 실행 파일 `everlight`와 `version`·`--version`·`-V`를 연결했다. `--help`는 동사별 지원 대상, `help set feature`는 별칭·권한·세션·기준 버전·옵션을 보여 준다. 출력 JSON Schema는 Zod가 처리한 결과를 기준으로 한다. 명령을 해석할 수 없어도 유일하고 유효한 요청 ID와 출력 형식을 유지한다. 객체의 메서드를 구현한 SDK 호스트도 수신자를 유지한다.
- 최초 새 테스트 4건 실패를 고쳐 `artifacts/cli/phase-g1-focus.log`, `phase-g1.log`의 A 전용 검사와 74건 통과. 정수·실수는 유한한 JSON 십진수만 받아들인다. 모든 등록 연산의 도움말과 입출력 스키마, 별칭, 잘못된 요청의 JSON·YAML·NDJSON, 비공개 필드를 사용하는 호스트를 대조했다. `npm --prefix packages/cli run build`, `node artifacts/cli/dist/everlight.mjs --version --json` 통과. 표시되는 engine은 매니페스트에서 요구하는 버전이다.
- 코어 `d3ab447` 이후에도 이전 테스트가 통과했다. 추가 복구 사례는 G3에서 직접 검증한다. 다음은 G2의 Bash와 Zsh 자동 완성이다. 등록·해제에 따라 동사·리소스·옵션·식별자를 갱신하고 완성 중에 쓰기, 임의 코드 실행, 암묵적인 세션 선택이 없어야 한다.

## 2026-12-20 KST · F5 · 화면 선언·값·논리 입력과 작업 정책

- `packages/cli/src/{ui,core,declarations,index,intents}.ts`, `examples/summit.ui{,-actions}.yaml`, `tests/{ui.test.ts,consumer.mjs}`, `build.mjs`. 엔진 `Screen`으로 UI 선언을 합성·검사하고 배치, 미해결 바인딩, 포커스와 버튼 명령을 읽는다. 게임 상태는 월드의 타임라인이나 명시한 세션과 게임이 없는 배경 월드에서 가져온다. 명령은 관찰만 한다. `validate task`는 엔진 작업 정책을 검증하고 호스트 작업을 호출하지 않는다.
- `node --import tsx packages/cli/src/main.ts simulate ui -f packages/cli/examples/summit.ui.yaml --actions packages/cli/examples/summit.ui-actions.yaml --json`에서 두 번 누른 패드의 상승 에지가 하나로 처리돼 camp.shelter, camp.map이 각 한 번 기록됐다. 월드를 연결한 테스트에서 5초·5.5초 온기 비율 0.6·0.4와 속도 문자 4·3.2를 Screen과 대조했다. 장치 렌더링이나 Studio 배치를 이 결과로 판정하지 않는다.
- A의 타입 검사와 70건, `npm --prefix packages/cli run test:consumer` 통과. `artifacts/cli/phase-f5-red.log` 첫 미등록 4건 실패, `phase-f5.log`, `consumer.json`. 검사기의 17개 공개 입력 스키마를 CLI 조회와 각각 대조했다. 별도 코어 요청 없음.
- 다음은 G1의 도움말·인자 오류·호스트 계약이다. 실행 파일 이름과 옵션·권한·결과 스키마가 실제 명령과 일치하고, 잘못된 요청도 ID와 지정한 응답 형식을 유지해야 한다.

## 2026-12-20 KST · F4 · 네트워크 선언과 피어별 로컬 재생

- `packages/cli/src/{network,core,index,protocol,intents,world-test}.ts`, `examples/lift.{network.yaml,peer.yaml,replay.json}`, `tests/{network.test.ts,consumer.mjs}`, `build.mjs`. `compose network`는 엔진에 게임·복제 정책을 전달한다. `validate protocol`은 요청이나 응답을 전송 없이 검사한다. `inspect network`는 새 로컬 서버의 첫 스냅샷만 출력한다. `replay network`는 엔진의 replica와 remote에 메모리 내 전송을 주입한다. `--peer`는 로컬 예제에서 확인할 시점과 관점만 선택하며 인증을 부여하지 않는다.
- `node --import tsx packages/cli/src/main.ts replay network -f packages/cli/examples/lift.network.yaml --peer Ada --replay packages/cli/examples/lift.replay.json --actions packages/cli/examples/lift.peer.yaml --json`. 25 ms 보간값 2.5, 중복 전송한 입력 번호 1, 예측 2에서 1로 보정, 재접속 세대 2, 100 ms 위치 10.01을 확인했다. Bo에게는 위치만 보였으며 쓰기는 `network.authority`로 거부됐다. `inspect network`를 기존 검사기와 대조했다. 초기 미등록 4건 실패 후 A의 타입 검사와 66건, `npm --prefix packages/cli run test:consumer` 통과. `artifacts/cli/phase-f4{,-red}.log`와 `consumer.json`.
- 외부 전송, 실제 계정과 실행 중인 Player 제어는 포함하지 않는다. 코어의 게임 복제 프로토콜은 E2에서 요청한 명령 호스트의 세션 탐색과 문서 변경 계약을 제공하지 않는다. 다음은 F5의 UI와 작업 정책 선언이다. 기기 없이 UI 배치·값·입력을 실제 Screen으로 확인하고 코어 공개 스키마에 빠진 항목이 없어야 한다.

## 2026-12-20 KST · F3 · 빌드한 월드의 헤드리스 실행과 재생 대조

- `packages/cli/src/{core,headless,world-test,node,project,protocol,world}.ts`, `tests/{headless.test.ts,consumer.mjs,worlds.mjs}`, `package.json`, `build.mjs`. `build project`는 컴파일한 지형을 검사하고 독립 월드 문서를 저장한다. 새 파일 전용이 기본이며 기존 월드를 갱신할 때는 **출력 파일**의 기준 버전이 필요하다. 표고 파일은 월드 밖에서 참조하므로 배포 시 별도로 제공한다. `run project|world`는 Runtime에서 그린 프레임, 지형 수치, 재생 기록과 실제 출력 구독을 반환한다. 기본 시각은 카메라 끝이다. 화면 픽셀·장치 검사는 포함하지 않는다.
- `test project|world`는 두 번의 독립 재생에서 오류 및 차이를 검사한다. `--against`에 목표를 통과하는 intent를 주면 그 시나리오와 대상 게임의 프레임을 엔진으로 대조한다. `solve intent --pass-through` → `create project summit --with -` → `build project -f summit.project.json --output peak.json` → `run world -f peak.json --at 8s`을 소스와 임시 설치본에서 확인했다. 18,432개 지형 삼각형, 9개 재생 프레임, 열 40과 cold 1회다. 빌드본의 열을 수정하면 `replay.diverged`와 첫 경로가 나왔다.
- A의 전용 타입 검사와 62건 통과. `artifacts/cli/phase-f3-red.log`, `phase-f3.log`, `consumer.json` 참조. `npm --prefix packages/cli run test:worlds` 최초 실행은 중첩 패키지의 자기 참조 실패였다. 루트 공개 export를 명시적으로 읽어 재실행한 결과 기존 11개 월드의 8초 프레임, 지형 수치와 활성 시뮬레이션 값이 예제 로더 및 코어 배포본과 일치했다. `artifacts/cli/worlds/report.json`. 압축 표고 바이너리에는 16 MiB, 선언에는 4 MiB 한도를 사용한다.
- 다음은 F4다. 새 `everlight-engine/network`의 공개 선언·프로토콜과 로컬 서버, 복제본을 연결한다. 지정한 피어에 공개된 필드만 표출하고 쓰기 권한, 재접속과 보정을 실제 코어와 대조한다.

## 2026-12-20 KST · F2 · 엔티티·게임·월드 조각과 재개 가능한 프로젝트

- `packages/cli/src/{project,recipes,core,declarations,entities,index,world}.ts`, `examples/starter.world.json`, `tests/project.test.ts`. `create`와 `compose`로 조각을 만들고 엔진의 entity, game, world로 합성한다. 프로젝트 v1은 기본 월드와 순서가 있는 입력을 담는다. 카탈로그 시나리오는 가져오는 시점에 자립형 시나리오 IR을 보관한다. 같은 시드가 필요한 게임 조각이 연결된 뒤 다른 시드를 암묵적으로 덮어쓰지 않는다. 저장하기 전에 출력 파일을 다시 해석해 월드를 비교한다.
- `node --import tsx packages/cli/src/main.ts create project trip --with works/expedition.compose.yaml --replay works/expedition.replay.json --dry-run --json`으로 확인한다. 최초 미구현 3건 실패 후 A의 전용 검사와 59건 통과. `artifacts/cli/phase-f2-red.log`, `phase-f2.log`. 임시 경로에서 새 파일 독점 생성, 원본과 잘린 파일, 시드·권한·버전 충돌, JSON·YAML, 외부 원본이 사라진 뒤 직접 엔진 합성과 일치함을 확인했다. 공개 코어에 별도 프로젝트 파일 규격이 없어 이 컨테이너는 CLI 전용이고 `compile project --pass-through`의 결과가 엔진 월드다.
- 다음은 F3다. 같은 프로젝트를 별도 월드로 빌드하고 엔진 Runtime에 두 입력을 각각 올려 지형, 프레임과 시뮬레이션을 비교한다. 실제 독립 패키지는 F3까지 묶어 재검증한다.

## 2026-12-20 KST · F1 · 의도 검증과 제약된 시나리오 옵션 편집

- `packages/cli/src/{contracts,intents,program,core,declarations,discovery,domains,query,sessions,workspace,world}.ts`, `tests/{intent.test.ts,consumer.mjs}`, `build.mjs`. 병렬 세션이 `044b6cd`에서 제공한 `library.search`, `evaluateIntent`, `solveIntent`, `editScenario`와 공개 스키마를 연결했다. `find capabilities --query 'heat pace'`로 스키마를 찾는다. `solve intent`는 파일을 바꾸지 않는다. `--pass-through`로 자립형 시나리오 IR, `--emit change`와 `--emit undo`로 수정·역수정 선언을 전달한다. 실제 `apply scenario`는 파일 버전, 이전 옵션, 재컴파일 결과를 모두 검사한다.
- A의 전용 검사와 55건 통과. `artifacts/cli/phase-f1-red.log`의 초기 4건 실패 후 `phase-f1.log`, 독립 패키지 검사 `consumer.json` 통과. `node --import tsx packages/cli/src/main.ts test intent -f works/scout.intent.yaml --json`은 의도대로 종료 코드 1과 3초 열 71을 보고한다. `solve intent`는 네 번째 후보에서 65와 8초 cold 1회를 충족했다. 기존 검사기, 코어 API, SDK, CLI와 설치된 실행 파일을 대조했다. 후보·프레임 한도, 미충족과 역편집 충돌도 검사했다. 외부 모델과 통신하지 않는다.
- 다음은 F2의 재사용 가능한 프로젝트 선언이다. 빈 프로젝트에서 엔티티·작품 조각·입력을 합성할 때 원본 조각을 남기고, 같은 순서의 직접 코어 합성과 컴파일 결과가 일치해야 한다.

## 2026-12-20 KST · E5 · 새 코어의 도메인 명령과 공간 질의

- `packages/cli/src/{domains,program,query,entities,checkpoints,sessions,journal,core,index,json,cli,documents,workspace}.ts`, `tests/{domain.test.ts,consumer.mjs}`, `build.mjs`, `examples/beacon.{domain,actions}.yaml`. 병렬 세션의 `b0874a9`에서 공개된 `everlight-engine/domains`에 연결했다. 도메인 IR과 그래프, 연속 구 접촉, 시각순 명령 및 확정된 출력 경로를 읽는다. 세션에서도 도메인 명령과 구조 변경 후 참조를 재검증한다.
- `node --import tsx packages/cli/src/main.ts replay domain -f packages/cli/examples/beacon.domain.yaml --actions packages/cli/examples/beacon.actions.yaml --json`에서 첫 접촉 비율 0.5, 음향·섬광 경로 각 1건을 직접 API와 대조했다. 장치 출력은 실행하지 않는다. E2에서 대기하던 구 질의는 도메인의 구형 물체에 대해 `get entities -f packages/cli/examples/beacon.domain.yaml --within sphere:0,0,0,5m`으로 가능하다. 좌표와 반경은 같은 단위다. 일반 게임에 공간 좌표나 태그를 추정하지 않는다.
- A의 타입 검사와 51건 통과. `artifacts/cli/phase-e5.log`의 1건 실패는 접촉 법선의 음수 0이 기본 JSON 직렬화에서 양수 0으로 바뀐 문제였다. Node 24의 고정 숫자 토큰으로 부호를 보존한 뒤 `phase-e5-sign.log`, `phase-e5-final.log` 통과. `npm --prefix packages/cli run build`, `node packages/cli/tests/consumer.mjs`도 통과했다. 도메인 출력과 실제 장치, 태그 인덱스는 검증 범위 밖이다.
- 다음은 제안서 41장 A의 헤드리스 제작 흐름이다. 빈 임시 프로젝트에서 선언을 합성하고 실행 가능한 월드 산출물을 만든 뒤, 원본과 빌드본의 기대 상태·이벤트·재생을 대조한다.

## 2026-12-20 KST · E4 · 선택형 작업 공간과 독립 배치 이력

- `packages/cli/src/{layout,workspace,main,argv,discovery,registry,world}.ts`, `tests/{workspace.test.ts,consumer.mjs}`, `examples/boreal.workspace-edit.yaml`, `build.mjs`, `package.json`. `--workspace` 또는 SDK의 별도 `@everlight/cli/workspace`로만 작업 공간 명령과 스키마를 등록한다. 문서와 도구, 캔버스·탭·분할의 재귀 배치를 분리했다. 작업 공간 예시의 도구 ID와 대상, 배치를 검사하며 게임 문서는 `defineWorld`로 읽기만 한다. 변경안은 기존 작업 공간의 도구와 배치만 다룬다. 확정 뒤 역변경에도 기준 버전을 넣는다.
- A의 타입 검사와 46건 통과. `artifacts/cli/phase-e4.log`. 문서 사이 중복 선택 범위의 오인 방지 추가 후 `node --import tsx --test packages/cli/tests/workspace.test.ts` 6건 재통과. `npm --prefix packages/cli run build`와 오프라인 소비자 재검증 통과. 임시 프로젝트의 선택 모듈을 잠시 분리한 상태에서 기본 명령이 동작했다. 선택 후 동쪽 510 m와 서쪽 470 m를 확인하고 인스펙터를 복제해 도구 4개를 저장했다. `artifacts/cli/consumer.json`.
- 재현은 `node --import tsx packages/cli/src/main.ts inspect workspace --workspace -f docs/features/spatial-editor/boreal.workspace.json --selection scene=west-guard --json`이다. 원본은 고정·선택 각 470 m다. `open workspace boreal-comparison --workspace -f docs/features/spatial-editor/boreal.workspace.json --json`은 현재 `command.unsupported`다. Studio에 이 배치 문서를 읽고 도구 ID·대상·좌표·구독을 복원하는 공개 호스트 계약이 필요하다. CLI의 파일 재열기와 C의 생성기 비교를 Studio 작업 공간 검증으로 계산하지 않았다.
- 다음은 병렬 개발 중 추가된 `everlight-engine/domains` 연동이다. 공개 컴파일러와 실제 공간 질의·입력을 실행해 접촉, 확정된 출력 경로, 거부와 실패를 직접 API와 대조한다.

## 2026-12-20 KST · E3 · 커서 기반 이벤트 구독과 취소

- `packages/cli/src/{watch,journal,sessions,core,main,node,cli,argv,protocol,registry}.ts`, `tests/{events.test.ts,consumer.mjs}`. `watch events --session summit --after 0 --filter 'output.*' --format ndjson`은 확정된 이벤트만 한 줄씩 쓴다. `--follow --limit 1 --timeout 5000`으로 다음 일치까지 기다릴 수 있다. `runTask`와 `using`으로 기한과 구독을 관리한다. 커서는 전달을 마친 순번이며 오래된 커서와 미래 커서는 별도 오류다. 스트림 오류는 stderr의 한 JSON 응답이다. `--json`에서는 성공·실패 모두 stdout에 한 응답만 쓴다.
- A의 전용 타입 검사와 40건 통과. `artifacts/cli/phase-e3-red.log`와 `phase-e3.log`. 실제 두 프로세스, SIGINT, 기한, 느린 수신자, 전송 실패, 순번 재개와 512건 초과를 검사했다. `npm --prefix packages/cli run build`와 `node packages/cli/tests/consumer.mjs` 통과. `artifacts/cli/consumer.json`에서 설치된 SDK와 CLI의 상태, 세션 3세대, `output.cold`를 확인했다. 코어의 `everlight-engine/tasks`도 공개 export로 사용한다.
- 파일을 바꾸는 호스트는 변경 알림을 합쳐도 순번을 보존해야 한다. 원격 구독은 E2에 기록한 연결 계약 대기다. 다음은 E4의 선택형 작업 공간이다. 기본 등록소에 노출되지 않고, 선택했을 때 Boreal의 도구 ID·대상·배치를 검사하고 기준 버전으로 편집하며 월드가 보존되어야 한다.

## 2026-12-20 KST · E2 · 명시적 로컬 세션과 구조 변경

- `packages/cli/src/{sessions,checkpoints,journal,entities,declarations,discovery,index,protocol,node,registry}.ts`, `tests/{sessions,session.test}.ts`, `examples/party.changes.yaml`. 프로젝트의 `.everlight.session.<id>.json`에 체크포인트, 선택한 시계, 세대와 최근 512건의 관측을 함께 저장한다. `create session`은 기본 0초, `inspect session`과 `export snapshot`은 읽기 전용이다. 시간 이동, 입력, 되감기와 ECS 변경은 기준 버전을 확인하고 엔진이 다시 연 후보만 게시한다. 기본 세션이 없으며 세션과 파일을 한 조회에 섞을 수 없다.
- A의 두 전용 명령 통과. CLI 35건. `artifacts/cli/phase-e2-red.log`에서 새 테스트 실패를 확인하고 `artifacts/cli/phase-e2-final.log`에서 성공을 확인했다. SDK와 두 프로세스의 재연결, 동일 버전 경쟁, 미리보기, 유효하지 않은 변경의 바이트 보존, 구조 편집 후 기존 효과 만료, 달력 시각·입력·시드의 독립 복원을 검증했다. 세션은 요청 사이에 시간이 자동으로 흐르지 않는다.
- 코어 연동 요청. 개발 진입점에 `inspect runtime main --json`을 주면 현재 `resource.unknown`이다. 실행 중인 Player·Studio 인스턴스의 세대와 확정 상태를 얻으려면 인증된 호스트의 세션 탐색, 명시적 연결, 조건부 명령 제출과 관측 커서가 필요하다. `get entities -f works/expedition.yaml --tag traveller --json`과 `--within sphere:0,0,0,100m`은 각각 `option.unknown`이다. ECS에 태그·공간 좌표의 의미와 공개 필터가 생기면 해당 집합을 반환한다. 원격 호스트와 실행 중인 Player는 검증 범위 밖이다.
- 다음은 E3의 `watch events`다. 게시된 이벤트만 순번대로 읽고, JSON 한 건과 NDJSON 스트림의 의미가 같으며 재연결·느린 소비·취소·대기 제한에서 중복과 자원 누수가 없어야 한다.

## 2026-12-20 KST · E1 · 엔티티와 카탈로그 질의, 로컬 컨텍스트

- `packages/cli/src/{query,entities,program,discovery,protocol,node,service,index}.ts`, `tests/query.test.ts`, `examples/cold-party.query.yaml`. `query`, `related`, `read`로 ECS를 조회한다. CLI의 비교 조건과 정렬, 투영, 개수 제한은 읽은 값에만 적용한다. 카탈로그의 키·색인·링크는 `openCatalogs().query`에 전달한다. `get contexts`는 호스트가 지정한 프로젝트와 권한만 보고한다.
- A의 타입 검사와 CLI 전체 30건 통과. 새 테스트 4건이 먼저 실패한 기록과 통과 기록은 `artifacts/cli/phase-e1-red.log`, `artifacts/cli/phase-e1.log`다. SDK·프로세스·코어 결과, 같은 값의 정렬 순서, 링크 방향, 코드 형태의 조건과 없는 프로젝트의 거부를 검증했다. 별도 원격 연결, 태그와 공간 쿼리는 미검증이다. 현재 공개 ECS에는 숫자 컴포넌트와 명시적 관계가 있다. 태그와 공간 질의 등록은 해당 인덱스와 공개 질의 API가 필요하다.

```sh
node --import tsx packages/cli/src/main.ts get entities -f works/expedition.compose.yaml --replay works/expedition.replay.json --at 5.5s --query packages/cli/examples/cold-party.query.yaml --json
node --import tsx packages/cli/src/main.ts query catalog --data works/data/catalog.json -f works/data/romsdalen.query.yaml --json
```

- 다음은 E2의 엔진 체크포인트 기반 세션이다. 프로세스를 바꿔도 세션이 이어지고, 명시적 ID와 버전이 일치할 때만 변경을 게시할 수 있어야 한다.

## 2026-12-20 KST · D · 독립 CLI 패키지와 소비 프로젝트

- `packages/cli/{package.json,build.mjs,README.md,tests/consumer.mjs}`와 `src/{main,cli,node,world}.ts`, `tests/service.test.ts`. 빌드에서 신뢰된 작품만 묶고 코어는 `everlight-engine/{result,authoring,composition,scenario,time,game-data,core}` 공개 export로 바꾼다. 작업 도중 추가된 `timeline.dispose`도 정상·오류 경로에서 호출한다. 배포 파일은 `artifacts/cli/everlight-cli-0.1.0.tgz`다.
- `npm --prefix packages/cli run check`, `npm --prefix packages/cli test` 및 A의 전용 명령 26건 통과. `npm --prefix`에서 프로젝트 기준 경로가 달라졌던 테스트를 수정했다. `npm --prefix packages/cli run test:consumer` 통과. npm 캐시 쓰기가 차단된 첫 실행 후 빌드 캐시는 실행별 임시 폴더로 옮기고 오프라인 설치는 승인된 권한으로 실행했다. 기존 코어 tarball과 CLI만 설치한 임시 프로젝트에서 실행 파일, SDK, 엄격한 TypeScript 검사, 재생, 복원, 월드 실행, 편집과 충돌이 통과했다. 설치된 8개 패키지에 GUI, tsx, 렌더러가 없다. `artifacts/cli/{build.json,consumer.json,phase-d-final.log}`.
- 루트 인계는 Node 24에서 코어 패키지 작업 이후 CI에 `npm --prefix packages/cli run check`, `npm --prefix packages/cli test`, `npm --prefix packages/cli run test:consumer`를 추가하는 것이다. 독립 패키지의 `bin.everlight`는 `./dist/everlight.mjs`다. 루트에도 노출한다면 CLI 빌드 후 `bin.everlight`를 `./artifacts/cli/dist/everlight.mjs`에 연결하고, `scripts/core-package.mjs`에서 루트 bin을 복사할 때 이 항목을 제외해야 한다. 루트·CI·코어 패키지는 수정하지 않았다.
- 다음은 E의 쿼리와 프로젝트·세션이다. 현재 코어에는 런타임 세션 서버가 없다. 엔진 체크포인트로 명시적 로컬 세션을 공유하고 두 프로세스의 동시 편집과 관측을 검증한다.

## 2026-12-20 KST · C · 기준 버전이 있는 월드 쓰기와 Studio 비교

- `packages/cli/src/{documents,world,node,protocol,registry,service,core,discovery,index,argv,main}.ts`, `examples/boreal.edit.yaml`, `tests/{world.test.ts,studio-parity.mjs}`. `defineWorld`로 검증하고 `changedParts`가 선택한 부재를 생성한 뒤 저장본을 다시 검증한다. JSON은 Studio의 `serializeWorld`를 쓴다. 계획을 `--pass-through`로 전달하면 원문 UTF-8의 SHA-256 기준 버전이 붙는다. 교체할 때 같은 디렉터리의 임시 파일과 협력 잠금을 사용한다. 잠금을 쓰지 않는 외부 프로그램과의 최종 읽기·교체 사이에는 경쟁 가능성이 있다.
- A의 전용 타입 검사와 26건 통과. `artifacts/cli/phase-c.log`. 계획·diff·dry run과 충돌·권한·범위·단위·잘린 입력·동시 저장을 사본으로 검증했다. 두 프로세스 중 한 번만 확정됐다. 헌법 14장에 맞춰 외부 쓰기와 미리보기의 권한 및 효과를 분리했다.
- `node --import tsx packages/cli/tests/studio-parity.mjs` 통과. 최초 실행은 로컬 포트가 차단되어 권한을 받아 다시 실행했다. 헤드리스 Chrome 159, WebGL 2 SW에서 현재 Studio 생성기 입력과 CLI 편집을 각각 저장했다. 동쪽 510 m, 서쪽 470 m, 저장한 JSON 7,950바이트가 동일했다. `artifacts/cli/studio-2oCtsO/{report,studio,cli}.json`. 핀 고정 인스펙터는 현 Studio에 없어 기존 생성기만 비교했다.
- 다음은 D의 패키지 빌드와 격리 소비다. 코어를 재패키징하지 않고 기존 `artifacts/everlight-engine-0.2.0.tgz`의 공개 export를 사용해 임시 프로젝트에서 성공과 오류를 대조한다.

## 2026-12-20 KST · B · 선언 검사, 실행, 관측과 재현

- `packages/cli/src/{declarations,program,core,discovery,protocol,cli,argv,index}.ts`와 `tests/{declarations,input}.test.ts`. 게임과 시나리오의 검증, IR 컴파일, 의존 그래프·시스템·컴포넌트 설명, 헤드리스 실행과 재생, 스냅샷 생성·복원, 재생 비교, 스키마·연산·기능 탐색을 연결했다. 코어가 작업 중 추가한 `prepare`, `restoreGame`, `verifyReplay`, `compareReplays`를 사용한다.
- A의 타입 검사와 전체 테스트 명령으로 19건 통과. `artifacts/cli/phase-b.log`. 잘못된 참조의 경로를 효과까지 예상한 테스트가 한 번 실패했다. 실제 코어는 해당 규칙 경로를 주므로 `compileGameResult`의 오류 전체와 대조한다. 지연·미완성·중복 입력, 대기 제한, 실행 실패 시 확정된 값과 출력, 달력 시각, IR의 단독 재생과 복원 후 cold 1회를 확인했다. `--pass-through`는 성공한 선언만 전달하고 기본값은 보고서다.

```sh
node --import tsx packages/cli/src/main.ts validate game -f works/expedition.compose.yaml --pass-through | node --import tsx packages/cli/src/main.ts compile game --stdin --pass-through | node --import tsx packages/cli/src/main.ts replay game --stdin --replay works/expedition.replay.json --at 5.5s --trace --json
node --import tsx packages/cli/src/main.ts verify replay -f works/expedition.compose.yaml --against works/expedition.yaml --replay works/expedition.replay.json --at 5.5s --json
```

- 다음은 Boreal 사본의 계획과 기준 버전이 지정된 쓰기다. 동쪽 첨탑만 바뀌며 충돌과 오류에서 원본을 보존해야 한다. 실제 Studio 저장 비교와 독립 배포는 아직 검증하지 않았다.

## 2026-12-20 KST · A · 엔티티 조회와 명령 서비스

- `packages/cli/src/{protocol,registry,service,discovery,argv,cli,main,node,input,core,program,index}.ts`와 `tests/service.test.ts`를 추가했다. `src/core.ts`에서 저장소의 공개 진입점과 신뢰된 작품 라이브러리만 가져온다. 입력에서 코드를 실행하지 않는다. 권한과 프로젝트 검증은 서비스가 맡으며 로컬 호스트가 4 MiB와 표준 입력 대기 한도를 적용한다.
- 아래 명령으로 타입 검사, 프로세스와 서비스 10건, 명령 예시의 동등성과 기존 검사기 대조를 통과했다. `artifacts/cli/phase-a.log`. 추가 리소스의 등록·해제, 잘못된 옵션, 없는 ID, 다른 프로젝트, 권한 거부와 두 번째 엔티티를 확인했다. 쓰기와 세션은 아직 제공하지 않는다. 코어 요청 없음.
- 다음은 B의 완결된 선언 검사와 헤드리스 실행이다. 검증 보고서와 전달 모드가 구분되고 선언·IR 재생에서 엔진과 상태, 출력 및 오류가 일치해야 한다.

```sh
./node_modules/.bin/tsc --noEmit -p packages/cli/tsconfig.json
node --import tsx --test packages/cli/tests/*.test.ts
node --import tsx packages/cli/src/main.ts inspect entity Scout --file works/expedition.compose.yaml --replay works/expedition.replay.json --at 5.5s --json
```

## 2026-12-20 KST · 시작 상태와 비교 기준

- 헌법, CLI 개발 프롬프트, 피처 문서와 45장 제안서, 명령 예시를 읽었다. HEAD `c9c1d0f`, 기존 변경 782개 경로, 추적 파일 98개 변경, 스테이징 없음. `packages/cli/`와 이 기록은 없었다. 상태와 기준 실행은 무시되는 `artifacts/cli/baseline/`에 보관했다. 코어, 루트 설정, 기존 테스트, 작품과 월드는 읽기 전용이다.
- 기본 셸의 Node 22 대신 `export PATH="$HOME/.nvm/versions/node/v24.18.0/bin:$PATH"`를 사용했다. Node 24.18.0, npm 11.16.0. 아래 세 번 모두 성공했다. 두 선언의 5.5초 상태는 heat 40, insulation 0, warmth 40, speed 3.2, cold 1회였다. 5초에는 40, 20, 60, 4, cold 0회였다.

```sh
npm run -s game:inspect -- works/expedition.compose.yaml --replay=works/expedition.replay.json --at=5.5s --trace
npm run -s game:inspect -- works/expedition.yaml --replay=works/expedition.replay.json --at=5.5s --trace
npm run -s game:inspect -- works/expedition.compose.yaml --replay=works/expedition.replay.json --at=5s --trace
```

- `packages/cli/tsconfig.json`, `tests/{process,inspect.test}.ts`를 먼저 추가했다. `node --import tsx --test packages/cli/tests/*.test.ts`의 초기 5개 실패 원인은 진입점 부재다. `artifacts/cli/baseline/red.log`에 남겼다.
- 다음은 읽기 전용 명령 서비스와 CLI다. 새 리소스가 등록·해제될 때 탐색과 실행이 함께 바뀌고 기존 검사기, 서비스, 프로세스가 같은 상태를 내야 한다. 코어 변경 요청은 아직 없다.
