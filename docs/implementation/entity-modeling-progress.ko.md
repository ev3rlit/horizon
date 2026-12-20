# 엔티티 모델링 리팩토링 진행 기록

## EML-1~10 · 공개 API 실행 결과

Node.js 24.18.0과 npm 11.16.0으로 저장소 루트에서 `npm run test:entities`를 실행했다. [검사](../features/entity-modeling-language/examples/verify.test.ts)는 공개 패키지만 가져오고, 여섯 사례를 각각 판정한다. 재현할 때도 이 명령으로 시작하면 된다. 명령별 증거와 관찰값은 `artifacts/entity-modeling/20261220T122405/verification.json`과 같은 디렉터리의 로그에 있다.

| 실행한 선언 | 성공과 거부 결과 |
| --- | --- |
| [A · Encounter](../features/entity-modeling-language/examples/character/encounter.ts) | TypeScript·JSON·YAML의 의미 IR과 실행 흔적이 일치했다. 8개 선언 중 4개 배치. Rowan 120→100, Gate 100→0 순서로 Damaged 2회. 추가 피해·체력 없는 Stone·음수 입력은 각각 거부했고 Mass 10, Mira 150을 유지했다. Living은 Mira, Rowan 순이다. |
| [B · 인벤토리](../features/entity-modeling-language/examples/inventory/inventory.ts) | 가득 찬 B에 양도 실패 후 소유·장착·역참조·알림이 그대로였다. 빈칸 확보 후 소유자 B, Transferred 1회. 같은 리비전 재시도 거부. 수량 6/9에서 4개 이전은 예약과 발행 없이 거부하고 1개 이전은 5/10으로 확정했다. |
| [C · 장비](../features/entity-modeling-language/examples/equipment/equipment.ts) | 방패를 든 상태의 양손 도끼 장착과 중복 장착 거부. 교체 후 도끼를 삭제하자 슬롯과 역참조가 함께 사라졌다. |
| [D · 길드](../features/entity-modeling-language/examples/guild/guild.ts) | 5m 경계의 Rowan만 선택했다. 이중 가입과 중복 습득을 거부했다. 복원과 길드 해산 후 가입은 0건, 두 기사의 숙련도와 단계는 0.7/2와 0/0을 유지했다. |
| [E · 함선](../features/entity-modeling-language/examples/spaceship/spaceship.ts) | 같은 배에서 동일 좌석을 거부하고 다른 배에서는 허용했다. A의 Damage로 One의 체력이 0이 됐다. One 삭제 후 Ana와 Bea가 남았다. |
| [F · 공장](../features/entity-modeling-language/examples/factory/factory.ts) | A→B→C→A 순회가 종료됐다. B 삭제 후 C→A만 남았고 같은 시점의 A.output↔B.output 순환은 컴파일에서 거부했다. |

### 변경과 검증 범위

- 기존 `entity`·`game`·`spawn`은 선언과 배치를 분리하고, `compileGame`에서 공통 타입과 입력 출처를 해석한다. 숫자 잎은 기존 계산·보정과 슬롯을 사용하며 문자열·배열·맵 등은 같은 실행에서 `value`로 조회한다. `withInitial`은 원본 사본을 편집한다. `edit`는 저장 필드, 관계, 입력·예약·이벤트를 한 번에 확정한다. [검증 위치와 명령](../features/entity-modeling-language/development.ko.md#실행과-증거)에 단계별 근거를 정리했다.
- `packages/cli/src/core-references.ts`와 CLI의 중복 기반 해석·저장 열 탐색·스키마 정규식 치환을 제거했다. 기존 단일 수치의 범위 보정과 명명된 단일 연결의 의미는 유지했다. 별도 실행기·호환 계층·마이그레이션을 만들지 않았다. 엔진, CLI, 편집기 의존성과 잠금 파일은 변경하지 않았다(`audit-complete.json`).
- **5eaeb28 시점의 미커밋 변경 포함 사본**에서 코어 빌드, 루트·CLI·편집기 타입 검사와 기준선 엔진 26개, CLI 7개, 패널 5개가 통과했다. 합성 980개, 언어 169개, UI 45개, 편집기 107개와 프로젝트 65개가 통과했다. 엔티티 전용 41개는 합성 검사에 포함된다. 스키마 51개 재생성 일치, 승인 60개와 거부 117개, 정적 데이터 36행과 월드 11개 통과(`complete-runtime.txt`, `complete-schema-check.log`).
- `npm --prefix packages/cli test` 883/883, 실패·취소·건너뜀 0. CLI 스키마 1,069개, 승인 1,697개·거부 1,873개. `test:models`, `test:encounter`와 엔진·CLI의 `test:consumer` 모두 통과했다. 설치본의 안내서 TypeScript 10개, 예제 README 6개, CLI 명령 블록 189개와 SDK 블록 3개를 실행했다. 소스·설치본과 CLI의 여섯 결과가 일치했다(`complete-cli.txt`, `complete-consumers.txt`, `complete-cli-consumer.json`, `comparison.log`).
- 재시작 120, 최신 적용 110, 원래 실행 사본 복원 100. 소유자는 Rowan의 현재값 100과 최대값 150을 받고 관전자는 최대값 150만 받았다. 독립 앱에서 다른 프로젝트의 Hull 100→80, 편집·저장·재기동 후 115→95, 비대상 100을 확인했다(`desktop-panels.txt`, `panels-complete/`).
- **고정 입력 계측**. Apple M1 Max, Darwin 25.2.0 arm64, 32 GiB. `node --expose-gc docs/features/entity-modeling-language/examples/measure.ts`로 4개체와 수치 열 5개를 측정했다. 최초 컴파일 3.959 ms. 100회 예열 후 500회 p50/p95(µs)는 컴파일 232/422.208, 생성 2.667/6.542, 피해 4.458/11.375, 복원 150.417/318.292였다. 실행 1,024개 유지 시 GC 전후 차이로 추정한 실행당 힙 약 3,819 B, ArrayBuffer 208 B. 압축 전 선언 JSON 2,820 B, 피해 후 저장 3,402 B. 이 표본으로 다른 기기나 대규모 월드의 성능을 보장하지 않는다(`measure-complete.json`).

### 공유 작업본의 검증 경계

전체 검사 이후 다른 세션이 CLI에 규칙 접근 계약, 필드 연산, 관계 조건과 질의 작성을 추가했다. b2ce946 시점 사본에서 CLI 타입 검사, 관련 37개, `test:models`, `test:encounter`, `test:schemas`가 통과했다. 스키마 1,077개, 승인 1,703개와 거부 1,885개였다(`latest-extra.txt`). 이후 원본 위치 시험을 작성 중인 사본은 비어 있는 질의 조건으로 예상 진단에 도달하지 못했다(21/22). 해당 세션에서 Health 요구와 읽기 선언을 추가한 뒤 CLI 타입, 원본·작성 관련 22개와 `test:models`를 재검사했다. 모두 통과했고 A~F는 앞선 설치본과 일치했다(`origins-extra.log`, `origins-2-extra.log`, `origins-2-models.log`).

**9eddde4 시점의 미커밋 변경 포함 사본**에서 `npm run test:entities` 6/6과 `npm run package:core`가 통과했다. `npm --prefix packages/cli run test:consumer -- --models-only`로 두 패키지를 새로 설치했다. 엔진 패키지의 SHA-256과 설치에 사용한 파일의 값이 같았고, 소스와 설치본의 A~F 관찰값은 각각 앞선 전체 검사와 일치했다. `npm --prefix packages/cli run test:schemas`에서 스키마 1,077개, 승인 1,703개와 거부 1,885개가 통과했다(`handoff-refresh.txt`, `comparison-handoff.log`, `verification.json`의 `handoff`).

후속 CLI 변경에는 전체 883개와 안내서 192개 블록을 반복 실행하지 않았다. 9eddde4 이후 다른 세션에서 작업한 CLI 자동 완성 예시와 관계 작성 명령 등은 설치 검사에 포함되지 않는다. 최종 대조에서 검토한 147개 경로 중 위 사본과 다른 파일은 이 진행 기록뿐이었다(`handoff-audit-scope.json`). 엔진은 관계 순회문의 줄바꿈 정리 후 동일 동작을 확인했다(`whitespace-compare.txt`, `guard-final.log`, `delta-field.log`). 별도의 렌더링·편집 기능과 구버전 세이브는 검증 대상에서 제외했다. 시작 전 685행의 변경 목록과 동시 작업을 유지했다. 이 작업에서 스테이징·커밋·푸시·배포는 하지 않았다.

## 단계별 기록 · 최신순

## EML-4·5·6·8·9 · 경로 통합과 독립 대조

- `composition/index.ts`에서 기존 `referenceSchema`를 공개했다. CLI 필터·정렬·투영의 별도 경로 규격을 제거하고 컴포넌트 검사와 설명에서 같은 `fieldRef`를 사용한다. `node --import tsx --test packages/cli/tests/{component-inspection,entity-fields,field-query,long-fields}.test.ts` 12/12. 32개 토큰 허용, 33개와 빈 토큰 거부를 대조했다(`field-contract.log`).
- 5eaeb28 시점의 작업 트리를 격리했다(`complete.status`, `complete.diffstat`, `complete.delta`). 6개 공개 예제, 전용 41개와 `complete-runtime.txt`의 14개 명령이 통과했다. `npm run test:consumer`에서 임시 프로젝트의 TypeScript 엄격 검사, 안내서 10개, A~F와 README 6개가 모두 통과했다. 앞 사본의 `npm --prefix packages/cli run test:consumer`도 설치된 패키지 두 개로 A~F와 명령 187개, SDK 블록 3개를 실행했다(`verified-cli-consumer.json`).
- [예제](../features/entity-modeling-language/examples/) 디렉터리에서 `node --input-type=module < "$LOGDIR/check-serialization.mjs"`로 A~F 각각 JSON·YAML을 출력하고 읽었다. 12개 모두 의미 IR, 명령 결과, 실행 관측과 저장값이 일치했다(`roundtrip.log`, `roundtrip/`). A의 수기 작성본 세 개에 대한 검사와 별도다. 여기서 `LOGDIR`은 저장소 루트의 `artifacts/entity-modeling/20261220T122405` 절대 경로다.
- 같은 위치에서 `node --input-type=module < "$LOGDIR/extra-checks.mjs"` 실행. 시드 20261220으로 B의 이전 240건 중 111건 성공·129건 거부, 111건 재전송 거부, 저장 복원 18회, 발행 222건, 잔액 5/10, 대기 0건을 대조했다. F의 연결 180회 변경 후 전수 순회와 정·역방향 1,080회, 이름 있는 질의 180회가 일치했다(`extra-checks.log`).
- 동일 소스의 독립 앱, 브라우저와 4개 별도 프로필에서 패널 검사 4개 통과(`desktop-panels.txt`, `panels-complete/`). 다음 명령은 동일 사본에서 `npm --prefix packages/cli run test:consumer`, `test:models`, `test:encounter`, `test:schemas`, `npm --prefix packages/cli test`와 최종 계측이다.

## EML-4·6·8 · 역방향 소유권 검사와 전체 회귀

- 사례 B의 `requireLink('S', 'inventory', 'S')`가 잘못 통과했다(`inverse-red.log`). `composition/{relations,structure}.ts`에서 순회와 변경 조건이 같은 방향의 끝점을 확인하게 했다. 이전 후 B는 허용하고 A와 S는 거부한다. `node --import tsx --test tests/composition-entity-relations.test.ts` 7/7과 `npm run test:entities` 6/6 통과(`inverse-source-2.log`, `inverse-public-1.log`). 별도 복사본의 YAML에서 Rowan 120만 121로 바꿨을 때 고정 기대값은 동일하고 A만 실패했다. 종료 코드 1을 확인했다(`mutation-check.txt`).
- 앞 사본의 `npm --prefix packages/cli test`는 875/875였다(`final-cli-all.log`). 다른 세션의 CLI 변경을 포함한 e0fcba3 시점 작업본과 격리 사본을 파일 내용으로 비교했다(`verified.delta`). `npm run schema` 재생성본 51개가 일치하고, 전용 시험 41/41과 `npm run test:composition` 980/980이 통과했다. 엔진·CLI·편집기 타입과 빌드, 기준선 26/7/5, 스키마와 월드, 언어·UI·편집기 및 프로젝트의 결과는 `verified-runtime.txt`에 있다.
- 설치된 엔진에서 안내서 TypeScript 10개와 README 6개, A~F가 통과했다. 다음 명령은 `npm run test:consumer` 완료 확인 후 `npm --prefix packages/cli run test:consumer`와 CLI의 모델·스키마·전체 회귀다.

## EML-2·5·7~10 · 중첩 필드의 소비자와 실행 문서

- `node --import tsx --test tests/composition-entity-*.test.ts` 40/40. `animation/playhead`와 `streaming/contacts`가 같은 개체에 속한 서로 다른 필드의 변경·기한과 공간 범위를 구별한다. 관련 시험 18/18, CLI의 숫자와 구조체 원본 위치, 언어 도구와 오류 일치 3/3(`addresses-red.log`, `addresses-1.log`, `source-red.log`, `source-1.log`, `final-field.log`).
- 격리 사본에서 루트·CLI·편집기 타입, 코어 빌드, 엔진 26개·CLI 7개·패널 5개, 합성 977개, 언어 169개, UI 45개, 편집기 107개·프로젝트 65개와 스키마·월드 통과(`release-runtime.txt`). 전용 캐시로 `npm run test:consumer`도 통과했다(`consumer-5.log`).
- `npm run package:desktop`과 편집기 `test:panel-launcher`, `test:entity-fields`, `test:authoring-responsive`, `test:library-browser`를 다시 통과했다. 다른 프로젝트의 Hull 100→80과 저장·재기동 후 115→95, 브라우저의 Rowan 120→100→120→110→90을 확인했다(`app-panels.txt`, `panels-final/`).
- CLI 두 번째 전체 검사 851/856에서 스키마 차이 4개와 90초 시간 초과 1개가 있었다. 중복 기동한 격리 실행을 중단하고 단독으로 다시 검사한다. 다른 세션의 워커 시험 추가 도중 사본에 `tsx` 사전 등록이 빠져 실패했으나 갱신된 `npm --prefix packages/cli run test:models`에서 A~F와 두 워커를 통과했다(`final-cli-models-2.log`).
- `node --test docs/features/entity-modeling-language/examples/verify.test.ts` 6/6. Elite 단독 배치와 Sol의 체력 83→65, 마나 100을 추가했다(`cases-supplement.log`). 다음 명령은 `npm --prefix packages/cli test`의 결과 확인과 프롬프트 6절 회귀, 안내서 TypeScript 6개 블록을 포함한 `npm run test:consumer`다.

## EML-1~3·5·6·8 · 생성과 구조 변경 경계 재검증

- `npm run schema && npm run test:composition`에서 968/969. 기존 계산값 검사는 통과했으나 두 증감의 읽기 목록에서 `Store.sent`가 빠져 있었다. 두 잔액의 읽기·쓰기와 실제 결과를 함께 검사했다. 생성 직후 분리한 컴포넌트가 재등장하는 문제, 가려진 기반값 충돌과 두 교체 오류를 재현하고 고쳤다(`layers-red.log`, `layers-1.log`).
- `composition/{assembly,structure,model,properties,plan}.ts`에서 game과 spawn의 정의 수집을 공유하고 분리된 컴포넌트의 기반값이 재부착에 남지 않게 했다. `node --import tsx --test tests/composition-entity-*.test.ts tests/composition-{ecs,local,signals,ports,port-edits}.test.ts` 74/74. 5,000단계 기반과 미배치 선언의 타입·중복을 검사했다. `npm run check` 통과(`definitions-1.log`, `check-13.log`).
- `node --import tsx --test tests/composition-entity-relations.test.ts` 6/6. 길드원이 없는 질의도 공간과 단위를 검사하며 추가·삭제 후 5m 경계와 정렬·제한을 지킨다(`space-red.log`, `space-1.log`).
- CLI 스키마·중첩 경로 네 회귀 통과(`cli-paths-3.log`). 설치형 소비자는 여섯 문서 예제를 실행한 뒤 Go 기본 캐시 쓰기에서 중단되어 전용 캐시로 재검사 중이다. 다음 명령은 격리한 사본에서 `npm run test:entities`, `npm run test:composition`, `npm --prefix packages/cli test`와 프롬프트 6절의 전체 회귀다.

## EML-2·5·6·7·8·9·10 · 필드 경로와 선언 검증 보강

- `npm --prefix packages/cli run test:models`에서 공개 함수와 CLI 세션으로 A~F를 대조했다(`models-cli-1.log`). 실행 가능한 여섯 README로 교체했다. 격리한 `npm run test:consumer`에서 라이브러리 타입을 생략하지 않고 검사한 다음 여섯 사례와 README의 여섯 블록을 그대로 실행했다. 다른 소비자 회귀는 아직 진행 중이다.
- `node --import tsx --test tests/composition-entity-consumers.test.ts tests/composition-{plugins,signals,ports,signal-observation,port-edits,entity-fields}.test.ts` 49개, `npm run test:ui` 45개 통과. 신호·상태 바인딩과 저장 트리거의 중첩 경로를 유지한다. 패널의 원본 조회와 언어 도구는 같은 선언 경로 탐색을 사용한다.
- `node --import tsx --test tests/composition-entity-*.test.ts tests/composition-snapshot*.test.ts` 32개와 선언·효과 회귀 68개 통과(`empty-1.log`, `access-1.log`). 빈 질의·관계의 오타, 가려진 잘못된 입력, 중복 열거값, 미신고 증감 읽기·관계 집계와 정적 불변값을 바꾼 저장본을 거부한다.
- CLI 재실행 중 직접 생성한 스키마와 CLI 전용 정규식 치환이 다름을 발견했다. 엔진 식별자 규칙에 Go에서 컴파일되는 동일 범위의 패턴을 두고 CLI 치환을 제거했다. `npm --prefix packages/cli run test:schemas` 1,051개 컴파일, 승인 1,676개, 거부 1,838개 통과(`cli-schemas-3.log`). 다음 명령은 `npm run schema && npm run test:composition`이다. 갱신한 접근 계약과 전체 CLI를 재검증한다.

## EML-10 · 실행 비용과 재현 확인, 소비자 회귀 중

- `npm run test:entities` 6/6과 `npm run test:language` 169/169 통과. 같은 배치의 분리된 초기값, 충돌 두 위치와 직접 교체, 생성 요청 출처를 추가 검증했다(`inputs-red.log`, `inputs-1.log`). `saveOnChange`에서 중첩 필드를 같은 키로 오인하던 문제를 수정했다. 저장·상태 시험 13/13 통과(`persistence-1.log`).
- Node 24.18.0, Darwin 25.2.0 arm64, M1 Max, 32 GiB에서 `node --expose-gc docs/features/entity-modeling-language/examples/measure.ts` 실행. 4개체와 수치 열 5개, 최초 컴파일 3.789 ms, 100번 예열 뒤 500번 측정한 p50/p95(µs)는 컴파일 246.041/491.209, 생성 2.875/9.625, Rowan 피해 20 처리 5.292/14.292, 복원 158.541/308.542였다. 실행 1,024개 유지 전후 GC를 거친 힙 차이는 실행당 약 3,818 B, ArrayBuffer 차이는 208 B였다. 압축하지 않은 JSON은 선언 2,820 B, 피해 후 저장 3,402 B였다(`measure-3.json`). 이 고정 예제의 환경별 측정값이다.
- 첫 전체 CLI 회귀는 848/850. 중첩 경로가 허용되므로 `deadlines`와 `effect-authoring`에서 세 토큰 허용과 빈 토큰 거부를 구분했다. 다음 명령은 `npm --prefix packages/cli test`다. 변경된 소비자와 스키마를 반영한 현재 사본에서 전부 다시 확인한다.

## EML-9 · 패널과 독립 앱 통과, EML-10 · 저장 필드 시험

- `packages/editor/src/{panels,ui}`와 `vitals.library.yaml`을 엔진의 필드 정보, 초기값 편집, 실행 관측에 연결했다. `npm --prefix packages/editor test` 107개, `npm --prefix packages/editor run test:project` 65개 통과.
- 격리한 프로젝트에서 `npm --prefix packages/editor run test:entity-fields`, `test:authoring-responsive`, `test:library-browser` 통과. Elite 편집 후 Rowan 120과 Mira 130, 피해 100, 재시작 120, 최신 적용 110, 추가 피해 90을 확인했다. 소프트웨어 렌더링에서 클릭 지연과 첫 시험의 버튼 위치 오류를 확인하고 기본 브라우저 설정과 실제 사용자 패널의 재시작 버튼으로 재검증했다.
- `npm run package:desktop` 후 `npm --prefix packages/editor run test:panel-launcher`에서 Hull과 impact로 재연결하고 100→80, 파일 저장·앱 재시작 후 115→95, 다른 대상 100을 확인했다. 실행 증거는 `panels/`, `launcher-1.log`, `browser-*-2.log`에 있다.
- `node --import tsx --test tests/composition-entity-*.test.ts` 18개 통과. 저장 값의 조건부 교체와 동시 실패, 재생성, 새 체크포인트 복원을 검증했다(`storage-1.log`). 첫 언어 서버 검사는 생성 스키마 불일치와 시험의 변수 중복으로 실패했다. 중복 수정 후 표준 입출력의 필드 정의·오류 위치 시험 통과.
- 다음 명령은 `npm run schema && npm run test:language`다. 새 저장 계약과 중첩 신호의 생성 스키마를 확인한다. 전체 CLI 실행에서 확인한 낡은 두 경로 검사도 새 형식으로 다시 실행한다.

## EML-7~8 · 공개 패키지와 CLI, EML-10 상태 검증

- `npm run schema && npm run test:composition` 재검증 948/948. `npm run test:schemas`는 스키마 51개, 승인 60개, 거부 117개 통과. `npm run worlds:check`는 별도 Go 캐시에서 36행과 월드 11개 통과(`comp-2.log`, `contracts-1.log`, `worlds-2.log`).
- `npm run test:consumer`에서 임시 프로젝트에 공개 패키지 하나만 설치하고 A~F 타입 검사·실행과 언어 서버 검증을 마쳤다(`consumer-2.log`). `node --import tsx packages/cli/tests/encounter.mjs`는 YAML·JSON에서 같은 IR, 실시간 값, 이벤트, 거부와 체크포인트를 확인했다(`encounter-cli.log`).
- `composition/{model,plan,simulation,references,reference-report}.ts`, 언어 도구와 CLI가 토큰 경로와 기원, `withInitial` 편집 계약을 공유한다. `node --import tsx --test packages/cli/tests/{entity-fields,typed-components,stored-fields}.test.ts` 7개, 언어·참조 31개 통과(`cli-fields-1.log`, `language-1.log`). CLI에서 별도 참조 스키마와 저장 필드 탐색을 제거했다.
- `node --import tsx --test tests/composition-entity-*.test.ts tests/composition-network.test.ts tests/composition-targeted.test.ts` 29개 통과(`state-1.log`). 물리 열 순서를 변경한 흔적이 같고 재시작·복원 표의 여섯 행이 일치했다. 복제 키 제약 때문에 중첩 필드 수신이 실패해 공통 키 스키마를 적용했다. 소유자는 120→100, 관전자는 maximum 150만 수신했다.
- 다음 명령은 `node --import tsx --test packages/editor/tests/entity-fields.test.ts`다. 초기값 편집·공통 기반·다른 프로젝트·실행 관측을 확인한다. 전체 CLI 회귀와 비용 계측은 진행 중이다.

## EML-4~6 · A~F 첫 실행 통과, EML-7~9 소비자 연결 중

- `composition/{schema,plan,relations,structure,simulation,data}.ts`, `collections.ts`와 `examples/*`를 연결했다. `node --test docs/features/entity-modeling-language/examples/verify.test.ts`에서 공개 진입점 6개와 독립 기대값 대조가 통과했다(`cases-1.log`). 이전 실패 시 잔고 6/9와 대기 0, 성공 시 5/10, 소유자 B와 알림 한 번, 해산 후 길드원 0, 조종사 둘 생존, 공장 순환 A/B/C를 확인했다.
- 첫 전체 `npm run test:composition`은 948개 중 941개 통과. 생성 스키마, 필드 후보, 입력 거부 진단, 참조 우선순위와 연결 오류 중복을 확인했다(`comp-1.log`). 루트·편집기 타입 검사 통과, CLI 기록기의 명령 분기 누락 1건(`check-*-1.log`). 작업 중 다른 세션이 CLI 커밋을 추가했다. 해당 변경을 유지하고 실제 연동 검증에 사용한다.
- 다음 명령은 `npm run schema && npm run test:composition`과 `npm --prefix packages/cli run check`다. 참조 보고서의 첫 오류와 생성 스키마 일치를 먼저 재검증한다.

## EML-1~3 · A 통과, 관계 작업 시작

- `src/engine/composition`의 선언, 스키마, 조합, 링커, 계산식, 검증, 실행, 구조 변경을 수정했다. 필드 6개 시험이 통과했다(`field-order.log`, `inheritance.log`). 기준선 엔진과 첫 4개 시험도 함께 통과했다(`fields-2.log`).
- 현재 작업본의 격리 사본에서 `npm run build:core && node --test docs/features/entity-modeling-language/examples/verify.test.ts` 통과. 별도 작성한 세 선언에서 두 확정 이벤트와 세 거부 사유, Living, 두 번째 프로젝트를 대조했다(`encounter.log`). `tsc --ignoreConfig --strict --noEmit --types node --skipLibCheck --target es2023 --module NodeNext --allowImportingTsExtensions docs/features/entity-modeling-language/examples/verify.test.ts` 통과.
- 다음 검사에서 B~F 관계, 재고 이전과 장착을 검증한다. CLI·패널·저장·전체 회귀는 아직 확인 중이다.

## EML-1~3 · 첫 재현

- Node.js 24.18.0, npm 11.16.0, 시작 HEAD c11d49c. 실행 기록은 `artifacts/entity-modeling/20261220T122405/`에 둔다. 시작 전 상태 685행, 스테이징 없음.
- 사례 A의 두 비교 예제와 프롬프트 6절의 엔진 26개, CLI 7개, 편집 패널 5개가 통과했다. 각각 `baseline*.log`에 기록했다.
- `node --import tsx --test tests/composition-entity-fields.test.ts`로 Character → Elite 합성 중 숫자 전용 `components[0].initial` 거부를 재현했다(`first-failure.log`). 같은 명령에서 Rowan 120/150, Mira 150을 확인하는 것이 다음 단계다.
