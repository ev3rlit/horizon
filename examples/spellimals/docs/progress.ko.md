# Spellimals RPG 개발 기록

[자유 탐험과 전술](#자유-탐험과-전술) · [Max 통합 설계 결과](#max-통합-설계) · [Ultra 통합 구현 결과](#ultra-통합-구현) · [단계별 완료 조건](development.ko.md#모드별-완료-조건) · [재사용 조사](reuse.ko.md)

## P0-01 Ultra

2026-12-26 · **분석 완료** · [설계 반영 결과](#max-통합-설계)

기존 전투의 시전·충돌·복원은 재사용할 수 있다. 가장 먼저 분리할 곳은 **전투를 열 때 카드 후보를 만드는 지점**과 **판이 끝나면 양쪽 무리를 성장시키는 지점**이다. 현재 방식으로는 방앗간에서 이긴 뒤 종줄을 줍지 않고 귀환한 상태를 표현할 수 없다.

[기존 조사](reuse.ko.md#이번에-재현한-결과)의 결과는 이번 사본에서도 같았다. 추가로 두 시드의 96틱을 고정해 비교하고 종료 판정, 동료의 진영 전환, 저장 응답 유실을 재현했다. 아래의 **필요한 변화**는 [P0 합격 기준](development.ko.md#p0-여행과-한-판)이며 구현 전이다.

| 항목 | 이번 사본의 관측 | 필요한 변화 |
| --- | --- | --- |
| P0-A · 데모 보존 | 시험 54개와 복원 두 시드 통과. 정식 빌드는 두 번째 출처 파일을 읽을 때 실패 | 두 출처를 정식 산출물에 포함하고 기존 명령·저널 v2·첫 판 결과 유지 |
| P0-B · 동료 | 번호를 건너뛰면 좌표가 깨지고, 번호를 압축하면 종이 달라진다. 진영·이름 변경도 털색에 영향을 준다 | 동료 ID와 외형을 보존하고 진영별 출전 번호로 배치한다. 결과에서 원래 동료를 찾을 수 있어야 한다 |
| P0-C · 한 판 | 상대가 모두 살아도 시간 만료에 승리할 수 있다. 패배 후에도 카드로 양쪽이 성장한다 | [Q01](features/content/README.md#q01-빈-우리) 수락 후 3 대 2로 싸운다. 유효한 승리로 물레 조사만 열고 종줄을 얻어 목장에 보고한다 |
| P0-D · 저장 | 96틱 복원과 축소한 여행 후보의 저장·충돌은 재현됐다. 같은 저장 오류가 나도 실제 잔액은 달랐다 | 보고 전 0에서 첫 보고로 20은화와 무리 경험치 100을 함께 확정한다. 재개·재시도로 중복 지급하지 않는다 |

### P0-A 데모와 배포본

[데모 시험](../package.json) 54개가 모두 통과했다. 실패와 생략은 없었다. [복원 도구](../restore.mjs)로 같은 사본의 연속 실행과 복원을 각 5라운드 비교했다. 96틱과 자동 선택 저널은 각각 별도 실험이다. 피해 순서는 새벽·저녁이다.

| 시드 | 첫 판 승자 / 틱 / 피해 | 복원 비교 / 저장 / 투사체 비행 중 저장 | 96틱 투사체 수 | 자동 선택 저널 5판 재생 |
| --- | --- | --- | --- | --- |
| 47341 | `dusk / 1662 / [338,439]` | 106 / 48 / 31 | 4 | 총 8,560틱 · 판정 일치 |
| 47342 | `dusk / 1499 / [303,387]` | 90 / 40 / 30 | 3 | 총 5,965틱 · 판정 일치 |

- **정식 빌드 실패**. Vite 묶음 생성 후 [단일 파일 빌더 67행](../../../scripts/standalone-game.mjs#L67)이 `ENOENT`로 종료했다. [패키지](../package.json)의 `localNotices`에서 [미술 출처](../art/NOTICE.txt)는 존재한다. 음원 경로 `../../assets/field-audio/NOTICE.txt`는 저장소 루트의 `assets`를 찾는다. [실제 음원 출처](../../studio/assets/field-audio/NOTICE.txt)는 [sound.ts](../sound.ts)가 참조하는 `../studio/assets/field-audio/` 아래에 있다.
- **경로 대조 통과**. [빌더에 두 경로를 직접 전달](reuse.ko.md#단일-html-빌드의-선행-수정)한 임시 `Spellimals.html`(9,278,692바이트)에 두 원문이 HTML 이스케이프되어 있고 `THIRD-PARTY-NOTICES.txt`에도 원문이 모두 있었다. 두 실행 모두 청크 크기 경고가 있었다. 정식 경로 수정과 재검증은 P0-03에 남겼다.

### P0-B 동료가 달라지는 첫 지점

| 입력 | 관측과 원인 |
| --- | --- |
| 47341 새벽 명단 `[0,1,3]` | [배치](../battle.ts#L123)에서 세 칸짜리 `order[3]`이 `undefined`다. [formation 호출](../battle.ts#L160) 직후 셋째의 첫 좌표가 `(NaN, NaN)`이다 |
| 같은 빛 탄 사용자, 새벽 번호 `5 → 0` | [speciesOf](../species.ts#L125)가 형태별 목록에서 번호를 5로 나눈 몫과 진영으로 종을 고른다. 사슴이 토끼로 바뀌었다 |
| 바람 광선을 쓰는 찐빵, 저녁 → 새벽 → 단팥빵으로 개명 | 종은 계속 라마다. [coatOf](../species.ts#L129)가 계산한 털색 번호는 `3 → 2 → 3`이다. 진영과 이름만 바꾼 모의 입력이다 |

[동료 번호 반례](reuse.ko.md#동료-번호-반례)에서 첫 판 인절미는 여전히 `freeze / guardian`이었다. 기획의 초기 기술 `dome / mercy`를 데모의 시드만으로 얻을 수 없다. [결과](../battle.ts#L711)는 진영과 전투 번호를 제공한다. 편성 변경 뒤에도 출전 당시 대응표로 동명이인을 구별해야 한다.

### P0-C 전투와 성장이 묶이는 경로

1. [session](../session.ts#L15)이 [open](../journey.ts#L32)으로 연패 방벽을 반영한 판을 열고 즉시 `offer`로 보상 후보를 만든다. [battle](../battle.ts#L105)은 5라운드마다 저녁 선봉을 강화한다. 의뢰 전투에 그대로 연결하면 이 세 규칙까지 따라온다.
2. [gas.ts](../gas.ts#L123)는 `AbilityRuntime.processor()`가 연결된 `arenaPlan`을 공유한다. `openWorld(seed)`가 전투마다 실행을 하나씩 만들고 `enlist`로 동물을 등록한다. [60 Hz 틱](../battle.ts#L687)은 GAS 시간 전진 → 이전 사건 비우기 → 기술·지연 효과 → 생존자 명령 → 예약 시전·지속 효과·투사체 → 양쪽 정리 → 판정 순이다. 중간 사건을 보존하려면 다음 틱 전에 읽어야 한다.
3. [결과 전환](../main.ts#L629)은 마지막 틱에 `result`로 전환하고 그 틱의 체크포인트를 저장한다. 일반 진행은 1.15초 뒤 `draft`, 자동은 2초 뒤 [afterResult](../main.ts#L304)에서 자동 선택한다. [apply](../main.ts#L259) → [next](../journey.ts#L47)가 승패에 관계없이 양측 카드를 적용하고 다음 판을 시작한다. 재생은 원본을 보관하고 여행 저장을 막으며 종료 시 원래 세션으로 돌아간다.
4. [dispose](../gas.ts#L209)는 판의 실행을 해제한다. [simulate](../journey.ts#L62)의 `finally`, [세션 교체](../main.ts#L224), [복원 실패](../session.ts#L70)에서 호출한다. `openWorld` 이후 전투 객체를 반환하기 전 예외는 이 정리 경로 밖에 있다. 생성 도중의 해제 책임은 확인이 필요하며 누수를 측정하지는 않았다.

**종료 판정 반례**. 47341 첫 판의 시전을 2,101틱까지 미루고 저녁 체력만 절반으로 내렸다. 2,100틱에 저녁 세 마리의 체력이 `[68,66,59]`인데 새벽이 이겼다. 양측 체력을 처음부터 0으로 둔 별도 입력은 1틱에 `draw`였다. 데모는 전멸 또는 제한 시간에 양측의 남은 체력 비율을 비교한다. [의뢰 규칙](features/raids/README.md)은 마지막 틱의 효과까지 처리한 뒤 아군 생존과 토끼 둘 진정을 함께 요구한다. 시간 만료 시 미달, 동시 전멸, 후퇴에는 조사 권한이 생기지 않는다.

**이전 결과 반례**. 기존 시험은 다른 시드·라운드를 거절한다. 같은 시드·라운드의 새 여행을 만들고 첫 동료를 둘째와 같은 이름으로 바꿔 앞선 판의 결과와 자동 선택을 넘기자 두 시드 모두 2라운드로 진행했다. `next`는 시드와 라운드만 대조한 뒤 카드 선택을 검증한다. 별도의 시도 ID는 없다. 같은 시드로 재도전했을 때 이전 시도나 재생 결과가 현장 목표를 바꾸지 못해야 한다.

### P0-D 복원과 보고

[세션 저장](../session.ts#L61)은 저널·틱·시작 여부·선택·다시 뽑기 횟수를 기록한다. [resume](../journey.ts#L56)이 선택 이력으로 명단을 만든 뒤 `restore`가 저장 틱까지 재실행한다. 두 시드 모두 96틱에 복원하면 `paused`에서 틱이 멈췄고 좌표·체력·마나·쿨다운·투사체·장판 중심과 완주 결과가 일치했다. `result`에서 저장하면 `draft`로 복원됐다. RPG에는 당시 출전 입력, 전장별 제한 틱과 승리 후 조사·보고 단계가 필요하다. 데모의 체크포인트와 저널은 모두 2,100틱이 상한이다.

[데모 저장 코드](../main.ts#L22)는 `spellimals.v1.journey` 읽기 예외에 빈 칸과 같은 `null`을 돌려준다. 세션 교체 시 이전 판을 해제한 뒤 저장하고 쓰기 실패는 알림으로 처리한다. [여행 후보 실험](reuse.ko.md#여행-후보와-저장-충돌)에서는 `records`·`rows.rules`로 `paid`와 `silver`만 선언하고 `plan.restore(live.snapshot())`으로 복제했다. [저장 구현](../../../packages/engine/src/persistence/index.ts#L64)과 [memoryStore](../../../packages/engine/src/persistence/store.ts#L23)를 사용했다.

| 입력 | 호출 결과 | 다시 읽은 칸 A |
| --- | --- | --- |
| 빈 칸, 보고한 후보를 예상 리비전 0으로 저장 | 첫 보고 허용, 후보에서 재보고 거부, 원본 0 유지 | 리비전 1 · 20은화, 재보고 거부 |
| 위 저장 직후 원본을 예상 리비전 0으로 쓰기 | `save.conflict` | 리비전 1 · 20은화 유지 |
| 새 저장소의 A에 0은화를 먼저 저장하고 후보 쓰기 직전에 예외 | `save.write` | 리비전 1 · 0은화 |
| 같은 초기 조건에서 쓰기 성공 직후 응답을 버리고 예외 | `save.write` | 리비전 2 · 20은화 |

마지막 두 경우 모두 메모리의 원본은 0, 후보는 20이었다. **오류 코드만으로 지급 여부를 알 수 없다.** 같은 칸을 다시 읽어 이번 보고가 포함됐는지 확인할 근거가 필요하다. 이 실험은 단독 여행 실행을 다룬다. [멀티 월드 복원](../../../packages/engine/src/worlds/snapshot.ts#L62)에는 외부 프로세서에 대한 별도 제한이 있다.

### P0-01에서 남긴 설계 질문

1. **A** · 기존 `battle` 호출과 저널 v2를 보존할 입력 경계, 정식 출처 경로 수정 담당, 두 시드 회귀 기대값을 어디에 고정할까?
2. **B** · 영구 ID·외형과 진영별 번호의 대응을 언제 고정하고, 중복 ID·빠진 출전 대상·잘못된 배치를 어느 시점에 거절할까?
3. **C** · 출전 목적·시도·명단·배치·행동·목표·제한 틱을 어떻게 전달할까? 마지막 틱의 승리, 후퇴, 늦은 결과와 생성 중 예외에서 어떤 상태와 실행을 남길까?
4. **D** · 조사와 보고를 구별하는 키, 원본을 후보로 교체하는 시점, 충돌·응답 유실·재조회 실패 후 재시도 조건, 96틱 재계산 중 억제할 효과를 어떻게 정할까?

위 질문은 [통합 설계](contract.ko.md)에 반영했다. **P0-01 당시 미실행** 항목은 실제 Q01 전투와 보상 일괄 저장, IndexedDB, 브라우저·장치·사람의 첫 플레이, 변경 전후 사본 비교다. P0-04 실험은 시작하지 않았다. [해당 모드의 목표와 중단 조건](prompt.ko.md#p0-04-persistent)은 그대로 둔다.

### 실행 환경과 재현 자료

- 기준 커밋 `86c6b7576a0c5388d6bdb8caa3c3fbf1a5ecf134`, macOS arm64, Node.js 24.18.0, npm 11.16.0, Vite 8.4.2. 시작 시 다른 작업과 기존 기획을 포함해 `git status --short --untracked-files=all` 195행. 예제의 기존 변경은 README와 기획 문서였다. 예제 준비 스크립트가 만든 로컬 엔진을 사용했다.
- 이번 변경은 `docs/progress.ko.md`와 [목차](README.md)다. 게임 코드·패키지·기존 저장·배포본은 변경하지 않았다.
- 로컬 증거는 저장소 루트의 `artifacts/spellimals-rpg/p0-01.3Pc5r0/`에 있다. Git 제외 경로다. `worktree-start.txt`, CLI 조회 결과, `test.log`, `restores.log`, `build.log`, `notices.log`, `identity.log`, `edges.log`, `candidate.log`, `loss.log`, `balance.log`, `verify.log`와 `records/{47341,47342}.json`을 남겼다.

아래 명령은 루트에서 실행한다. [동료 번호](reuse.ko.md#동료-번호-반례)·[후보 저장](reuse.ko.md#여행-후보와-저장-충돌)·[출처 경로 대조](reuse.ko.md#단일-html-빌드의-선행-수정)는 링크의 셸 블록을 그대로 실행했다. 정식 빌드는 이 사본에서 종료 코드 1을 반환한다.

```sh
unset EVERLIGHT_BASELINE
node --import tsx packages/cli/src/main.ts get guide
node --import tsx packages/cli/src/main.ts get api
node --import tsx packages/cli/src/main.ts get api --module composition
node --import tsx packages/cli/src/main.ts get api --module gameplay
node --import tsx packages/cli/src/main.ts get api --module persistence
node --import tsx packages/cli/src/main.ts describe api records,rows.rules,compileGame,GamePlan.restore --module composition
node --import tsx packages/cli/src/main.ts describe api AbilityRuntime.processor --module gameplay
node --import tsx packages/cli/src/main.ts describe api compilePersistence,memoryStore,SaveStore.write --module persistence
npm --prefix examples/spellimals test
npm --prefix examples/spellimals run restores -- 47341 2
out=$(mktemp -d) && GAME_OUT="$out" npm --prefix examples/spellimals run build
```

자동 선택 원본은 `P0`를 이번 증거 폴더의 절대 경로로 두고 `SPELLIMALS_RECORDS="$P0/records" npm --prefix examples/spellimals run balance -- 47341 5 2`로 만들었다. 이후 검증에는 아래 재생 명령만 쓴다. 기존 기록이 없는 사본에서는 변경 전 사본에서 먼저 원본을 확보한다.

```sh
P0="$PWD/artifacts/spellimals-rpg/p0-01.3Pc5r0"
npm --prefix examples/spellimals run verify -- "$P0"/records/*.json
```

<details>
<summary>동료 외형, 96틱 복원, 과거 결과 수락과 종료 판정 재현</summary>

첫 두 전투는 정상 입력이다. 마지막 반복문은 종료 판정만 분리해서 보려고 데모의 체력과 시전 틱을 직접 설정한다.

```sh
(
cd examples/spellimals || exit 1
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { start, open, next, verdict } from './journey.ts'
import { session, restore } from './session.ts'
import { define } from './spell.ts'
import { speciesOf, coatOf } from './species.ts'

const a = { ...start(47341).party.dawn.units[0], name: '찐빵', spell: define('beam','wind') }
for (const [name, side] of [['찐빵','dusk'], ['찐빵','dawn'], ['단팥빵','dawn'], ['우유','dawn']]) {
  const u = { ...a, name }
  console.log(name, side, speciesOf(u,side), coatOf(u,side))
}
const state = f => ({
  frame: f.frame,
  units: f.fighters.map(u => [u.x,u.z,u.hp,u.skillReady,u.passiveReady,u.nextAttack,
    u.body.actor.read('Mana'),u.body.ready()]),
  shots: f.missiles.map(m => [m.id,m.x,m.y,m.z,m.age,m.heading]),
  fields: f.fields.map(a => a.center)
})
for (const seed of [47341,47342]) {
  const s = session(start(seed),true)
  let copy, done
  try {
    for (let i=0; i<96; i++) assert.ok(s.tick())
    copy = restore(s.save())
    assert.equal(copy.phase,'paused')
    assert.equal(copy.tick(),false)
    assert.deepEqual(state(s.fight),state(copy.fight))
    const shots = copy.fight.missiles.length
    copy.toggle()
    while (s.tick()) {}
    while (copy.tick()) {}
    const report = s.fight.result()
    assert.deepEqual(report,copy.fight.result())
    done = restore(s.save())
    const other = start(seed)
    other.party.dawn.units[0].name = other.party.dawn.units[1].name
    console.log(seed,shots,verdict(report),s.phase,done.phase,next(other,report,s.auto()).round)
  } finally { for (const r of [s,copy,done]) r?.fight.dispose() }
}
for (const wipe of [false,true]) {
  const f = open(start(47341))
  try {
    for (const u of f.fighters) {
      u.release = 2101
      u.hp = wipe ? 0 : u.side === 'dusk' ? Math.floor(u.maxHp/2) : u.maxHp
      u.body.life(u.hp)
    }
    while (f.tick()) {}
    console.log(wipe,f.frame,f.outcome,f.teams.dusk.map(u => u.hp))
  } finally { f.dispose() }
}
JS
)
```

</details>

<details>
<summary>쓰기 전 실패와 응답 유실 재현</summary>

출력 순서는 실제 쓰기 여부, 오류 코드, [리비전, 원본 잔액, 후보 잔액, 다시 읽은 잔액]이다. 두 실험은 각각 빈 저장소에서 시작한다.

```sh
(
cd examples/spellimals || exit 1
node --import tsx --input-type=module <<'JS'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { compileGame, records, rows as r } from 'everlight-engine/composition'
import { compilePersistence, persistence, memoryStore } from 'everlight-engine/persistence'

const book = r.rules(records('Travel', 1, z.strictObject({ paid: z.boolean(), silver: z.int() })))
const plan = compileGame(book.declare({ paid: false, silver: 0 }, {
  data: {}, views: { balance: r.read('state.silver') },
  guards: { report: r.not(r.read('state.paid')) },
  commands: { report: [r.set('paid', true), r.set('silver', r.op('add', r.read('state.silver'), 20))] }
}), { processors: [book] })
for (const after of [false,true]) {
  const base = memoryStore()
  const schema = persistence('Travel',1)
  const normal = compilePersistence(schema,base)
  const live = plan.create()
  const candidate = plan.restore(live.snapshot())
  let run
  try {
    assert.deepEqual(await normal.save('A',live,0),{ok:true,value:1})
    assert.equal(candidate.processor(book).command('report'),true)
    const faulty = compilePersistence(schema,{ read: base.read, async write(...args) {
      if (after) await base.write(...args)
      throw Error('lost')
    }})
    const result = await faulty.save('A',candidate,1)
    assert.equal(result.error.code,'save.write')
    const loaded = await normal.resume('A',plan)
    run = loaded.value.run
    const balance = r => r.processor(book).read('balance')
    const values = [loaded.value.revision,balance(live),balance(candidate),balance(run)]
    assert.deepEqual(values,after ? [2,0,20,20] : [1,0,20,0])
    console.log(after,result.error.code,values)
  } finally { for (const r of [live,candidate,run]) r?.dispose() }
}
JS
)
```

</details>

## Max 통합 설계

2026-12-26 · **P0-02와 P1~P6 설계 완료** · 설계 당시에는 P1 이후의 구현·실험·교차 검증을 수행하기 전이었다. [후속 구현 결과](#ultra-통합-구현)를 참조한다.

| P0-01의 질문 | 이번에 정한 처리 | 구현 후 대조할 값 |
| --- | --- | --- |
| A · 데모 보존 | [래퍼와 공용 실행](contract.ko.md#공용-전투)을 분리하고 변경 전 저널을 고정한다 | 두 저널의 전 판 결과, 데모 저장 키와 정식 빌드의 출처 두 건 |
| B · 동일성과 배치 | [여행 ID와 출전 번호](contract.ko.md#변환할-데이터)를 따로 둔다. 명단과 배치를 검증한 뒤 전투 실행을 연다 | 불연속·동명·재도전에서 외형과 전투 기록의 주인 |
| C · 승리와 귀환 | [시도별 결과와 종료 우선순위](contract.ko.md#한-틱과-결과의-우선순위)를 정한다. 승리 → 조사 → 보고를 분리한다 | 제한 틱 승리, 동시 전멸, 이전 시도 거절과 실행 해제 |
| D · 저장과 재개 | [원본과 후보, 영수증과 재조회](contract.ko.md#저장과-복원)를 사용한다. 전투는 고정한 입력에서 마지막 저장 틱까지 재계산한다 | 지급 0회 또는 1회, 저장 실패 시 초안 유지, 96틱과 이후 매 틱의 동일성 |

후속 범위는 [U01~U20](contract.ko.md#탐험과-화면), [장비와 마법](contract.ko.md#동료와-성장), [11개 의뢰와 7개 일화](contract.ko.md#의뢰와-지역), [레이드 5종](contract.ko.md#레이드-행동), [두 경로의 엔딩과 배포 검사](contract.ko.md#두-번의-전체-플레이)까지 정리했다. 별도 Max 단계를 다시 요청할 필요가 없다.

### 현재 사본에서 확인한 결과

기준 커밋 `86c6b7576a0c5388d6bdb8caa3c3fbf1a5ecf134`, 시작 당시 다른 작업을 포함한 상태 목록 205행, Node.js 24.18.0. 루트에서 `EVERLIGHT_BASELINE`을 해제하고 [재현 절차의 첫 블록](contract.ko.md#재현-절차)과 아래 빌드를 실행했다.

| 실행 | 실제 관측 | 검증 경계 |
| --- | --- | --- |
| 데모 `test`와 `restores -- 47341 2` | 54개 성공, 실패·건너뜀 0. 복원 106+90회, 저장 48+40회, 비행 중 31+30회 | 같은 사본의 연속 실행과 복원 |
| [저널 47341](fixtures/demo-47341.json)·[47342](fixtures/demo-47342.json) `verify` | 각각 5판, 8,560틱·5,965틱. 첫 판 `dusk`, 1,662틱·1,499틱 | P0-01 원본을 복사해 보존했다. 구현 후에도 같은 파일로 대조한다 |
| [대조 실험](contract.probe.mjs) · 방앗간 | 첫 틱 전에 배치만 설정했다. 두 시드 96틱의 투사체 4·3개. 각각 809·965틱에 새벽 승리, 아군 체력 [120,105,128]·[120,125,128] | 기존 `battle`에 수동 명단을 준 결과다. 새 출전 경로의 독립 기대값이다 |
| 광선과 이동 | 두 시드 모두 240틱에 곶감 선택, 360틱 A는 곶감과 식빵, B는 곶감만 접촉. 울타리 정면에서 x=−0.35에 멈추고 양옆 경유로 모두 물레 도착 | 표적 행동을 정지한 기하 시험과 별도 이동 시험이다. 보스의 실전 공격·차단·승패, 동료 추종은 구현 후 확인한다 |
| 마법 편집 | 식빵 충전/마나가 40/8 → 43/9 → 46/9 → 50/10, 재사용 114틱. 전격 자식 3발과 메아리 지연 18틱 | 기존 `casting`·`prepare`에 조립 결과를 넣었다. 새 편집 UI와 실제 적중은 미실행이다 |
| 축소한 보고 명령 | 쓰기 전 실패는 리비전 1, 은화·경험치·기술·영수증 모두 0. 성공과 쓰기 후 응답 유실은 리비전 2, 은화 20·경험치 100·방해 전파·영수증 1건. 중복 보고와 오래된 쓰기 거절, 다른 칸 비어 있음 | 공개 `records`·`rows.rules`와 `memoryStore`에서 확인했다. 세 칸의 IndexedDB와 실제 화면 복구는 미실행이다 |
| 정식 `build` | **실패**. `assets/field-audio/NOTICE.txt`를 찾지 못해 `ENOENT`, 종료 코드 1 | [실제 파일](../../studio/assets/field-audio/NOTICE.txt)을 가리키도록 예제 패키지를 고친 뒤 정식 빌드로 재검증한다 |

```sh
out=$(mktemp -d) && GAME_OUT="$out" npm --prefix examples/spellimals run build
```

이전 CLI 조회에 더해 `persistence/indexeddb`·`ui`·`physics`의 공개 목록과 상세 설명을 조회했다. 검증과 관련된 상세 조회는 다음과 같다.

```sh
node --import tsx packages/cli/src/main.ts describe api records,rows.rules,rows.insert,rows.set,rows.patch,rows.fields,compileGame,GamePlan.restore --module composition
node --import tsx packages/cli/src/main.ts describe api indexedDBStore --module persistence/indexeddb
node --import tsx packages/cli/src/main.ts describe api linkFlow,FlowRun.back,FlowRun.send --module ui
node --import tsx packages/cli/src/main.ts describe api controller,ControllerPlan.move,compileController --module physics
```

로컬 증거 폴더는 `artifacts/spellimals-rpg/max.Ez82cF/`다. `status`, CLI 조회 결과, `test.log`, `restores.log`, `verify.log`, `contract.log`와 `build.log`를 보관했다. Git 제외 폴더 없이도 위 저널과 대조 실험으로 재실행할 수 있다.

이번 변경은 설계·기획 목차·개발 계획·프롬프트·개발 기록·결정 이력과 검증 자료에 한정했다. 게임 실행 코드·패키지·배포본은 유지했다. RPG 전체 플레이, 브라우저·GPU·실기, 사람의 첫 플레이는 미실행이다. Persistent 실험 예산은 모든 단계에서 0세트·0분 사용했다.

## Ultra 통합 구현

2026-12-26 · [플레이 파일](../SpellimalsRPG.html) · [실행법](../README.md#rpg) · [실제 화면 흐름](features/ui-ux/README.md) · [계약](contract.ko.md)

**본편을 구현했고 자동 검증에서 두 여행 모두 후일담에 도달했다.** 실제 휴대폰·게임패드와 처음 플레이하는 사람의 관찰은 남아 있어 정식 배포 판정은 보류한다.

기준 커밋은 `86c6b7576a0c5388d6bdb8caa3c3fbf1a5ecf134`이다. 작업 중인 기획과 다른 엔진 변경이 있던 사본에서 실행했다. Node 24.18.0, macOS, Apple M1 Max, Chrome 159, WebGL 2, ANGLE Metal에서 확인했다. 아래 증거 경로의 기준은 저장소의 `artifacts/spellimals-rpg/ultra-01/`이다. `changes`와 `summary.json`은 사본과 실행 요약이다.

### 게임에서 바뀐 점

- [진입](../main.ts)에서 에디션을 한 번 선택한다. [기존 데모](../demo.ts)는 라운드 규칙, `spellimals.v1.journey`와 저널 v2를 유지한다. [빌드](../edition.mjs)는 두 출처를 확인하며 파일마다 `data-edition` 한 곳만 다르다. 기존 예제의 `Spellimals.html`은 보존했다.
- [여행](../campaign/commands.ts)은 Everlight의 records와 rows.rules로 갱신할 필드를 제한한다. [저장](../campaign/save.ts)은 후보가 예상 리비전에 기록된 뒤 확정한다. [의뢰](../content/quests.ts), [일화](../content/stories.ts), [상점](../content/shop.ts), [동료](../content/animals.ts)가 성장의 원본이다.
- [공용 전투](../battle.ts)의 행동과 [레이드 목표](../encounters/director.ts)를 분리했다. [출전 입력](../encounters/input.ts)이 당시 동료와 마법을 동결한다. 과거 기록은 그 입력으로 재생하고 종탑 재도전은 현재 편성을 쓴다.
- [걷기](../field/walk.ts), [충돌](../field/model.ts), [장면](../field/index.ts), [화면 전환](../screens/flow.ts)을 연결했다. [타이틀](../screens/host.ts)에는 Spellimals만 표시한다. 튜토리얼과 사람을 제거했다. [목장 종](../screens/journey.ts)에서 수락과 보고를 한다. 수레와 건초 더미도 현장에서 조사한다. 레벨과 은화는 [수첩](../screens/book.ts)에서 확인한다.
- 기존 동물 털·자연물·조명에 [신규 소품 8종](../art/hamlet.glb)을 더했다. [Blender 원본](../art/source/hamlet.py)을 5.2.4 LTS에서 생성했다. 정점 색이 흰색으로 나온 첫 GLB는 `Tint`를 직접 지정해 수정했다. 장식구와 외형은 탐험과 행렬에서 표시한다. 전투와 재생은 당시 능력치·종·털색을 쓴다. 착용 소품 자체는 전투 화면에 나오지 않는다.

### 관측과 재현

| 구분 | 대조한 결과 | 증거 |
| --- | --- | --- |
| P0 | 출처 상대 경로를 고쳤다. 저널 두 건은 5판씩 8,560·5,965틱으로 일치했다. 방앗간은 시드 47341·47342에서 96틱 복원 후 809·965틱에 승리했다. 승리와 종줄 조사에서 잔액 0, 보고 뒤 20이었다. 응답 유실과 중복 쓰기가 두 번 지급되지 않았다 | `final-verify.log`, `final-probe.log`, `unit.log` |
| P1 | 물가·큰길을 걸어 도달했다. 빈 우리 선조사, 수락 보류, 중단 전투의 정지 상태, 물레 앞·종줄 회수 후·보고 후의 재접속을 확인했다. 파일에서는 브라우저를 다시 열었고 Vite에서는 C 생성 후 새로고침과 기본 데모 진입을 확인했다 | `final/inputs.json`, `final-dev.log` |
| P2 | 장비 없는 Lv.2에서 첫 광선은 A 곶감·식빵, B 곶감, C 인절미 차단이다. 239·269·359틱 재개와 1·2·4배속을 매 틱 비교했다. 삼중 분열은 적중 3발, 빗나감 0발이었다 | `combat/r1-restarts.json`, `final-check.log`, `unit.log` |
| P3 | 20 → 목도리 구매 5 → 다음 보고 35. 시험 초안 취소와 적용, 장비 이동, 재생과 재도전을 확인했다. 세 칸·덮어쓰기 취소와 확정·브라우저 재기동·실제 두 탭 충돌·쓰기 중단 주입과 재시도·DB 버전 변경 시 임시 여행까지 7건이 통과했다 | `final-slots/storage.json`, `final-slots/inputs.json` |
| P4 | Q03~08의 각 지역을 통과했다. 무구매 보고 잔액은 70·100·120·150·170·200이었다. R2 호위 생존, R3 그림자만 제거, R2~5 아군 전멸의 미달 조건은 단위 시험으로 구분했다 | `rpg-combat.test.ts`, `final-check.log`, `final/` |
| P5 | Q09에서 처음 이정표만 등록된 탓에 첫 발자국의 입력이 거절됐다. 명부 조사와 등록을 같은 명령으로 묶었다. Q10 바람막이 뒤 재시작, 정상 지름길, Q11 분류 오답 수정, 행렬 보기와 건너뛰기 후 재접속이 통과했다 | 수정 전 `journeys/failed.png`, 수정 후 `final.log`와 `final/*-ending.png` |
| P6 | 데모 24시드 2,176회 비교·968회 복원, 6시드 36판씩 재계산. 시드 1005, 31판 319틱에 투사체 184·장판 6. 데모 오프라인·가독성·실시간 자동 플레이가 통과했다 | `combat/restores.log`, `combat/verify-final.log`, `combat/demo-round31.json`, `final-smoke/`, `final-readability/`, `final-playtest/` |

두 브라우저 여행은 서로 다른 칸에서 기본 시드 47341로 만들었다. 게임에 완료 상태를 주입하지 않았다. Chrome의 UI를 통해 이동과 전투를 실행하며 프레임 시계를 제어했다. 무화면 시험은 별도 프로세스에서 경로별 47341·47342를 사용했다.

| 여행 | 보고 | 일화 | 구매 | 경험치 | 레벨 | 동료 | 은화 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| A | 11 | 0 | 0 | 1,100 | 12 | 7 | 250 |
| B | 11 | 7 | 5 | 1,100 | 12 | 7 | 60 |

초기 종료 시점에는 이미 닫은 저장을 다시 쓰려 했다. 호스트 해제 뒤 저장 요청을 막고 같은 탭 종료 검사를 다시 통과했다. 한 차례 Chrome이 재기동 중 로컬 프레임워크 로드에 실패해 임시 프로필에서 순차 실행했다. `final/inputs.json`에 재기동을 포함한 13회 열기와 두 경로의 입력을 남겼다.

### 화면과 파일

| 화면 | 실제 입력에서 확인한 장면 |
| --- | --- |
| U01~05 | 타이틀, 기록 선택, 필드, 의뢰 수락, 보고 보상 |
| U06~10 | 수첩, 지역 지도, 의뢰, 동료, 마법 편집 |
| U11~15 | 편성, 연습, 수선집, 과거 기록 목록, 출전 준비 |
| U16~20 | 전투, 결과, 사건 기록, 설정, 행렬 |

`portable/inputs.json`에서 이 20종과 이름·주변·동료 목록·확인·퍼즐을 합쳐 25개 화면을 1280×800, 390×844, 844×390에서 검사했다. 버튼마다 스크롤한 뒤 중앙의 실제 입력 대상과 가로 넘침을 확인했다. 75건에서 가려진 조작은 0건이었다. 키보드는 브라우저 입력, 터치는 Chrome 모사, 패드는 표준 Gamepad API의 모의 버튼이다. 큰 글자·효과 감소·음소거·되돌아가기도 검사했다. `portable-ui/`에 입력과 캡처를 남겼다.

첫 검사에서 390px 세로 화면의 전투 조작 글자가 두 줄로 접혔다. 버튼 묶음이 필요한 폭을 차지하도록 고쳤고 높이 검사도 추가했다. `screens/Battle-390.png`와 `portable/Battle-390.png`로 비교할 수 있다. 두 엔딩·저장 장애·데모 검사는 이 CSS 조정 전 동일 실행 코드로 수행했다. 최종 두 HTML은 스타일 외 바이트가 이전 판과 일치했다. 예제에 복사한 최종 파일로 무구매 여행을 엔딩까지 다시 실행하고 세 크기와 입력을 재검증했다.

| 파일 | 바이트 | SHA-256 |
| --- | ---: | --- |
| `artifacts/spellimals/Spellimals.html` | 11,385,287 | `54decab7871a825154d14d80760281c721b2c1c313a491ad6198f915367ab3d8` |
| [SpellimalsRPG.html](../SpellimalsRPG.html) | 11,385,286 | `06f7ab0d4cc66968b57452dcc7a2afd09a7dbe077e857d996ebeeff2e351b1bd` |

새 출력 디렉터리와 기본 출력 경로의 결과가 같고 두 출처를 HTML과 `THIRD-PARTY-NOTICES.txt`에서 모두 확인했다. 오프라인 실행 기록의 외부 요청과 오류는 0건이다. 단일 번들 크기에 대한 Vite 경고가 있다.

Blender 출력은 8개 메시·공유 재질 1개·17,816삼각형이다. 종탑 3,332, 목장 종 2,100, 가판대 2,948, 집 5,104, 이정표 220, 과녁 744, 수차 2,324, 방울 1,044개다. 각 크기는 `blender` 로그에 m 단위로 남겼다. 겹친 면과 UV를 수정한 뒤 `qa.json` 8건 모두 오류·경고 0건이었다. `props-random.png`, `props-wire.png`와 실제 WebGL 화면에서 형태를 확인했다.

### 명령과 남은 검증

[재현 절차](contract.ko.md#재현-절차)와 [데모 회귀 명령](development.ko.md#기존-회귀-명령)을 사용했다. 예제 디렉터리에서 실행한 주요 명령은 아래와 같다. `tsc`와 자동 시험 92건이 통과했고 실패와 생략은 0건이다.

```sh
../../node_modules/.bin/tsc -p tsconfig.json --noEmit
npm test
node --import tsx docs/contract.probe.mjs
npm run verify -- "$PWD"/docs/fixtures/demo-*.json
npm run restores -- 47341 2
npm run rpg:check -- P0
npm run rpg:check -- P6
npm run build
npm run rpg:smoke -- P6
npm run rpg:storage
npm run smoke
npm run readability
npm run playtest
GAME_HTML="$PWD/SpellimalsRPG.html" npm run rpg:smoke -- screens
GAME_HTML="$PWD/SpellimalsRPG.html" npm run rpg:ui
```

이번 작업은 Ultra 통합 구현과 교차 검증으로 진행했다. 별도 Persistent 04 회차는 시작하지 않았다. P0~P6의 별도 회차 기록은 각 0세트·0분이다. 위 구현 중 재현한 결과를 다음 실험의 기준으로 보존한다. [단계별 누적 상한과 중단 조건](development.ko.md#persistent-완료와-중단)을 따른다. 이미 합격한 자동 시험은 변경이 없으면 반복하지 않는다.

첫 미검증 항목은 실제 터치·패드의 입력 전환과 처음 접한 이용자의 길 찾기다. 실기와 관찰 참여자가 준비되면 같은 파일의 빈 칸에서 시작해 [관찰 질문](acceptance.ko.md#처음-플레이하는-사람에게-확인할-것)을 사용한다. 자동 검사로 조작감·난이도·재미를 판정하지 않았다.

## 자유 탐험과 전술

2026-12-26 · [오프라인 실행 파일](../SpellimalsRPG.html) · [의뢰 조건](features/content/README.md#여행-지도) · [입력](features/ui-ux/README.md#입력과-접근성)

- 우클릭한 곳까지 기존 이동 판정으로 걸어간다. 도착해도 자동으로 조사하거나 전투에 들어가지 않는다. 다른 곳을 우클릭하면 경로가 바뀌고 직접 조작하면 경로가 취소된다.
- 목장·초원·강변이 처음부터 열린다. 목장 종과 현지에서 의뢰를 선택하고 수첩에서 미루거나 교체한다. 단서·퍼즐·전투 뒤의 행동을 의뢰별로 보관한다.
- 꽃밭 세 곳에서 의뢰 없이 패시브를 배운다. 연습장도 바로 쓸 수 있다. 첫 보고가 초원이나 강변이면 레벨 2부터 편집 한 칸에 배운 기술을 넣는다.
- 전투와 연습에서 지원 공격과 방벽을 지시할 수 있다. 전투 중 저장과 재생에 실행된 지시의 시점을 포함한다. 기존 여행은 읽을 때 메모리에서 변환하고 다음 저장이 성공하면 버전 2로 기록한다.

시험 자료는 저장소의 `artifacts/spellimals-rpg/ultra-01/roam/`에 두었다. 최종 HTML의 SHA-256은 `bc05d662a1a76f0834f3b7a6047f4fae19a953974b19693b981f14eabdcdf4ce`다. 아래 명령은 예제 디렉터리에서 실행한다.

| 확인 방법 | 확인한 결과 |
| --- | --- |
| `npm run build`, TypeScript `--noEmit`, `npm test` | 빌드와 타입 검사 성공, 105건 통과. [의뢰 분기](../rpg-branches.test.ts)에서 목장을 열 번째로 마치고 엔딩까지 도달했다 |
| `npm run rpg:smoke -- free` | 목장 꽃밭 장착 → 연습 → 강변 매듭 하나 → 초원 레이드 도중 복원 → 첫 보고 → 삼중 분열 장착과 이전 전투 재생 → 강변 두 번째 매듭. `final-free/` |
| `npm run rpg:ui` | 실제 우클릭, 이동 중 목적지 변경, 창이 열린 동안 이동 차단, 회전·확대 후 위치 일치, 키보드와 모의 패드·터치 검사 통과. `final-ui/` |
| `npm run rpg:storage` | 세 칸, 덮어쓰기, 재시작, 두 탭 충돌, 쓰기 실패 후 재시도 등 7건 통과. `final-storage/` |

모찌의 고유 패시브와 꽃밭에서 배운 능력이 겹칠 때 선택지 하나만 남기는 마지막 수정 전에도 배포 파일을 검사했다. `npm run rpg:smoke -- P6`에서 두 여행 모두 엔딩, `npm run rpg:smoke -- screens`에서 25개 화면을 1280×800·390×844·844×390으로 검사했고 가려진 조작이 없었다. 이전 HTML로 저장한 방앗간 출전 직전 기록을 새 HTML에서 읽고 의뢰를 미룬 다음 재시작해 같은 단계로 복원했다. 기존 라운드 데모의 `npm run smoke`도 통과했다. 해당 기록은 `release-main/`, `screens/`, `migration/`, `demo/`에 있다.

실제 모바일 기기와 물리 게임패드, 첫 이용자의 선택 경향과 난이도는 별도 관찰 대상이다.

## 오픈 필드

2026-12-26~27 · [실행 파일](../SpellimalsRPG.html) · [지역과 야생 동물](features/content/README.md#여행-지도) · [조작과 지도](features/ui-ux/README.md#입력과-접근성)

여섯 지역을 한 필드에 놓았다. [전역 좌표](../field/world.ts)를 기준으로 무리의 발자취와 카메라가 이어지고, 지형에 그린 길과 [여행 지도](../screens/atlas.ts)는 [같은 길 데이터](../field/roads.ts)를 쓴다. 지역 경계에서 현재 위치를 저장해도 걷던 경로가 이어진다. 이정표를 직접 발견하면 의뢰보다 먼저 바로 이동할 수 있다. 본편 의뢰를 받는 조건과 마지막 의뢰에 필요한 열 건의 보고는 유지했다.

[야생 동물](../content/wild.ts) 여섯 마리와의 겨루기는 첫 승에만 패시브를 가르친다. 전투는 기존 전투 화면에서 진행하고, 승패와 후퇴에 관계없이 현장으로 돌아온다. 야생전 중 종료하면 겨루기를 시작한 위치에서 이어진다. 레이드의 전투 중 저장과 재개 규칙은 유지한다.

오프라인 실행 파일의 SHA-256은 `46b49c2e73a33adae464272f6205b4128f0214a6c9711896734451c4a263c8ab`이다. Node 24.18.0과 Chrome 159 WebGL 2에서 아래 항목을 확인했다. 재현 자료는 `artifacts/spellimals-rpg/open-field/roam/`에 있다.

| 검사 | 확인 결과 | 기록 |
| --- | --- | --- |
| `npm run build` · `npm test` | 타입 검사와 빌드 성공, 117개 통과. 두 울타리 상태에서 일곱 지역 경계의 통행, 저장과 첫 승 보상을 포함한다. | `build.log` · `units-final.log` |
| `npm run rpg:smoke -- open` | 도보로 강변 진입, 우클릭으로 목장 복귀, 지도에서 목적지 변경, 초원을 거쳐 설원으로 이동, 서리 라마와 겨루기, 저장 위치 복원과 온기 장착, 사막·가을 숲·강변·목장 순회와 초원 의뢰 추적 | `release-open/` |
| `npm run rpg:ui` | 1280×800, 390×844, 844×390에서 지도와 화면 조작 확인. 터치 스틱을 누른 채 경계 통과 후 손을 떼면 정지한다. | `touch/` |
| `npm run rpg:smoke -- free` | 꽃밭 능력 장착, 강변 퍼즐과 초원 의뢰 병행, 전술·재생·의뢰 복원 통과 | `release-free/` |
| `npm run rpg:storage` | 세 칸 분리, 덮어쓰기, 두 탭 충돌, 실패 후 재시도와 임시 여행 등 7건 통과 | `release-storage/` |
| `npm run rpg:smoke -- P6` | 두 여행 모두 열한 건 보고, 동료 일곱 마리, 레벨 12와 후일담 복원 확인. 한 여행은 동료 일화 없이, 다른 여행은 일곱 건 모두 완료했다. | `release-main/` |
| `npm run smoke` | 공용 렌더러를 쓰는 기존 라운드 데모의 오프라인 검사 통과 | `demo/` |
| 이전 실행 파일 교체 | 이전 v1과 v2에서 각각 방앗간 출전 직전까지 저장하고 같은 경로에 새 HTML을 복사했다. 의뢰를 미룬 뒤 재시작해 출전 단계 복원을 확인했다. | `from-legacy/` · `from-previous/` |

터치와 게임패드는 브라우저에서 모의 입력으로 검사했다. 실제 휴대폰과 물리 패드에서의 조작감은 확인하지 않았다.
