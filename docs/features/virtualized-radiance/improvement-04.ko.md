# Virtualized Radiance 04B · 근거가 있는 변경의 검증

[기준과 판정 기준](progress-04.ko.md) · [입력과 비용 경계](method-04.ko.md) · [기존 인수 조건](acceptance.ko.md) · [실행 스크립트](../../../packages/rendering/tools/radiance-04/run.sh)

기준 엔진은 `6885f6bc`이며 계측 도구와 기준 원장까지 포함한 재현 지점은 `fed96abc`다. 전역 오차와 화면 해상도, 대역 단위, GI 책임과 종료 판정을 고정했다. 같은 원천을 각기 다른 단위로 재해석하거나 다른 방향·판의 관측을 재사용하지 않는다. 측정자와 실행 장소에 따라 새로운 시각과 시간이 나오므로 저장된 수치의 검산과 장치에서 다시 측정하는 과정을 구분한다.

## 1/4 · 이동 계층의 편집 경로

[기존 CPU 원장](04/cpu.json.gz) · [동일 입력의 새 원장](04/choice-b.json.gz) · [독립 실행과 선택 시간](04/choice-b.json) · [실사용 가이드](../../guides/rendering/radiance.ko.md)

### 병목과 변경

고정 기하의 Field 편집은 변경 수와 비용을 확인할 수 있었다. 이동 계층에 직접 요청한 전체 정전은 매번 11만 개의 변경 자료부터 조립했다. 준비와 중복 검사, 수치 저장소 갱신, 조상 재계산에 드는 비용 때문에 전체 교체보다 느렸다. **가설은 같은 판의 자료를 만들기 전에 게시 방법을 고르면 큰 편집의 비용 역전을 줄일 수 있다는 것이다.**

- [경로 결정](../../../packages/rendering/src/radiance/hierarchy-plan.ts)에 기존 `EditCosts` 정책을 한 번 정의했다. [단일 대역 계층](../../../packages/rendering/src/radiance/hierarchy.ts)의 `planEdit`이 기준 판과 경로를 돌려준다. [고정 기하 Field](../../../packages/rendering/src/radiance/scale.ts)도 실제 바뀐 셀 수로 이 정책을 쓴다. 이전의 측정 기반 결정식과 기존 `edit`·`update`·`replace` 호출을 유지했다.
- 자료가 맞고 교체가 더 빠르며 임시 숫자 저장소를 확보할 수 있을 때만 교체한다. 표본이 없거나 프로필·전체 수·변경 수가 다르면 부분 갱신을 유지한다. 요청한 예산에 부분 갱신도 안 들어가면 게시 전에 거부한다. 임시 예산은 JS 객체나 GPU 물리 메모리 전체를 제한하는 값과 구분한다.
- [이동 입력](../../../packages/rendering/tools/radiance-04/movement.ts)은 같은 틱의 위치·면적·대역값으로 선택한 자료만 만든다. 정전 중에도 위치는 계속 변한다. 기존 뷰가 연결되어 있으므로 새 트리만 생성하고 다른 뷰에 옛 자료를 남기는 대조군은 선택 대상에서 제외했다. 기존 판과 같은 상태를 다시 읽는 재사용은 위치나 시각을 변경해야 하는 입력에 적용하지 않는다.
- [CPU 비교](../../../packages/rendering/tools/radiance-04/motion.ts)와 [브라우저 전경](../../../packages/rendering/tools/radiance-04/foreground.ts)에 같은 선언을 연결했다. 프로필은 각 실행에서 따로 측정한다. 엔진에 장치명, 특정 원천 수, 변경 비율 경계나 소요 시간을 고정하지 않았다. 03의 원본 이동 측정기는 당시 대조군을 위해 그대로 유지한다.

### CPU 동작별 판정

전환별 고정 부분·고정 교체·새 소유자·자동 경로의 24개 순열을 모두 재생한 뒤 독립 프로세스 3회의 중앙값을 구했다. 측정 전 준비와 보정에는 별도 표본을 썼다. 표의 시간은 ms이며 왼쪽은 420틱, 오른쪽은 480틱이다. 선택기, 입력 투영, 게시, 상주 준비 및 첫 방향 질의를 포함한다.

| 변경 수 | 04A 부분 | 이번 부분 | 이번 교체 | 자동 | 자동 ÷ 최소 | 선택 |
| ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 10,000 | 5.638 / 5.768 | 5.525 / 5.565 | 13.747 / 12.862 | 5.586 / 5.676 | 101.1 / 102.0% | 부분 |
| 11,000 | 6.517 / 5.992 | 6.106 / 5.993 | 13.774 / 12.867 | 5.884 / 5.869 | 96.4 / 97.9% | 부분 |
| 55,000 | 25.720 / 23.868 | 26.038 / 26.086 | 13.531 / 12.843 | 13.018 / 12.950 | 96.2 / 100.8% | 교체 |
| 110,000 | 53.418 / 49.723 | 57.449 / 47.947 | 13.625 / 12.841 | 13.268 / 13.091 | 97.4 / 101.9% | 교체 |

**목표 충족 8/8**. 한 회차 안에서 구한 최대 비율도 104.6% 이내였다. 1,000회씩 묶은 51개 별도 표본의 호출당 중앙값은 0.016~0.074 µs다. 전체 소등의 자동 시간이 고정 교체보다 약간 작은 차이는 변동으로 본다. 근거는 전체 소등과 복전에서 기존 부분 경로 대비 각각 약 75.2%와 73.7%의 총 시간 절감이다. 이 두 사건의 절감을 일반 프레임 속도로 환산하지 않는다.

[자동 검산](../../../packages/rendering/tools/radiance-04/choice-replay.ts)에서 기존 입력·전수 기준값·방향·활성 수·시각과 게시 판, 기존 뷰 상주 한도 8 MiB를 확인했다. 복사조도 최대 차이는 0.000971 W/m² 이내다. 모든 결과가 해당 질의 경계와 기존 공차를 만족했다. [경로 시험](../../../packages/rendering/tests/radiance/edit-plan.test.ts) 4건은 구현 전 모두 실패했고 구현 후 주변 회귀와 함께 23/23 통과했다. 비용을 읽을 때 판이 바뀌는 시험도 포함한다. [기존 행을 준비할 때 발생하는 덮어쓰기](04/generation-b.json)는 12/18로 그대로이며 별도 가설에 남겼다.

```sh
S=packages/rendering/tools/radiance-04
F=docs/features/virtualized-radiance
D=$(mktemp -d)
node --import tsx --test packages/rendering/tests/radiance/{edit-*,scale,persistent,hierarchy}.test.ts
bash "$S/run.sh" choice "$D/raw"
bash "$S/run.sh" generation "$D/raw"
node --import tsx "$S/choice-replay.ts" "$F/04/choice-b.json.gz" > "$D/choice.json"
cmp "$D/choice.json" "$F/04/choice-b.json"
```

### 사용 경로

`npm run build:core`가 성공했다. 공개 색인에서 세 API와 새 가이드가 서로 연결되어 있다. CLI 예제 시험은 4/4 통과했다. 기존 소스에서 비용을 제공하지 않고 직접 `update`를 호출하는 사용자는 계속 부분 갱신을 요청한다. 전체 원본을 준비할 수 있는 호출자가 `planEdit`을 선택적으로 사용한다.

```sh
npm run build:core
EVERLIGHT_TEST_INDEX=dist/core/api.json node --import tsx --test packages/cli/tests/example.test.ts
node --import tsx packages/cli/src/main.ts describe api '@everlight/rendering/radiance#bandHierarchy,@everlight/rendering/radiance#tiledBandHierarchy,@everlight/rendering/radiance#EditCosts'
node --import tsx packages/cli/src/main.ts describe guide 'rendering/radiance#edit'
```

### 고정 기하와 원경 회귀

[편집 순서 교차](04/edits-b.json) · [고정 예산 대조](04/paired-b.json) · [정지 방향별 대조](04/static-b.json) · [이동·페이지·캐시](04/cpu-b.json) · [CPU 표집](04/profile-b.json)

`44e1d61f`의 엔진 지문은 `ea0cee31…d3dc`다. 첫 선택·판 시험은 제품 소스를 바꾼 뒤 커밋 전에 수행했다. 그 원장의 Git 기준점은 `fed96abc`이고 실제 소스 지문은 커밋 후 실행과 같다. 원본·변경안의 입력 지문은 일치했다.

| 원천 수 | 고정 예산 충족 / 미달 / 미판정 | 순서 교차 충족 / 미달 / 미판정 |
| ---: | ---: | ---: |
| 1천 | 12 / 0 / 0 | 11 / 1 / 0 |
| 1만 | 12 / 0 / 0 | 7 / 5 / 0 |
| 10만 | 11 / 1 / 0 | 10 / 2 / 0 |
| 11만 | 12 / 0 / 0 | 8 / 2 / 2 |
| 100만 | 12 / 0 / 0 | 2 / 0 / 10 |
| 1천만 | 12 / 0 / 0 | 1 / 1 / 10 |
| 합계 | 71 / 1 / 0 | 39 / 11 / 22 |

- **개선 효과 불확실**. 고정 예산에서 10만 개 중 한 셀 소등은 부분 0.149125 ms, 교체 41.738959 ms, 자동 0.165542 ms로 111.01%다. 3회 모두 더 빠른 부분 갱신을 선택했다. 회차별 비율은 91.6 · 102.3 · 111.6%로 분산됐다. 04A의 미달 4건은 이 입력과 다르다. 선택식은 보존했으므로 충족 수 차이를 최적화 효과로 보지 않는다.
- **측정 불가능**. 순서 교차에서 메모리 사전 검사로 자동과 부분 경로를 실행할 수 없는 경우가 44회 있었다. 3회 중앙값이 없는 22개 칸에는 합격이나 비용을 부여하지 않았다. 예를 들어 1천만 규모를 여는 시점의 OS 여유 메모리는 593 · 3,300 · 582 MiB였다. 이 값은 실행 중 계속 변한다. 같은 입력의 고정 예산 결과는 별도 원장으로 남겼다.
- **고정 예산의 전체 전환 목표 충족**. 11만 소등의 부분·교체·자동 시간은 각각 51.854 · 45.475 · 46.298 ms, 복전은 51.609 · 45.251 · 45.695 ms다. 1천만 소등에서는 각각 13.866 · 4.589 · 4.505초다. 고정 예산 모든 과정의 프로세스 최고 RSS는 6.14 GiB였다. 기하가 움직이는 11만 원천의 실측과 다른 입력이다.
- **원경·전수 복귀 목표 충족**. 원천 131,072개 단순 가림의 전수 23.6310 ms, 계층 0.2544 ms, 자동 0.4239 ms이며 개별 평가 32개, 생략 131,040개다. 교차 차폐는 9.0391→7.3764 ms였지만 코드가 같은 04A에서는 10%에 미달했다. 이 시간 차이는 변경안에 귀속할 수 없다. 다섯 정지 관측 모두 기준과 개별 평가 수·생략 구간·방문 수·오차·경계가 같다. 원천마다 차폐를 다르게 한 별도 입력에서 10만·100만·1천만은 9회 모두 전수로 복귀했다. 1천만의 계층은 1,504.99 ms, 전수는 1,155.72 ms다.
- **페이지 회귀 목표 충족**. 1천만 원천의 이동·편집·재진입 복사는 57,120 → 0 → 15,040 → 56,960 → 0 B였다. 별도 캐시는 매회 적중률 50%, 퇴거 23번, 해제 전후 별도 버퍼 차이 0 B였다.
- **CPU 회귀 목표 충족**. 세 프로세스에서 각각 322건 모두 통과했다. 에디터·렌더링·예제·결합 예제의 타입 검사 네 가지와 기존 원장 재생도 통과했다.

```sh
for series in profile archives motion travel cache static edits; do
  bash "$S/run.sh" "$series" "$D/raw"
done
bash "$S/run.sh" paired "$D/paired"
node_modules/.bin/tsc --noEmit --pretty false -p packages/rendering
node_modules/.bin/tsc --noEmit --pretty false -p packages/editor
node_modules/.bin/tsc --noEmit --pretty false -p examples/rendering/tsconfig.json
node_modules/.bin/tsc --noEmit --pretty false -p examples/rendering/tsconfig.joint.json
```
