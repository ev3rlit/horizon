# 01 Ultra · 무엇을 재현했고 어디까지 입증했는가

[전체 결론](analysis.ko.md) · [기존 검산](verification.ko.md) · [실행과 비용](analysis-runtime.ko.md) · [피처 개요](README.md)

2027-01-01에 HEAD `24a12e1fe050`와 미커밋 자료가 있는 작업 트리에서 실행했다. Node.js 22.16.0, Darwin 25.2.0 arm64, Apple M1 Max다. 패키지 이름으로 가져온 모듈은 이 저장소의 `tsx` 해석 경로를 따른다. 배포본 호환성은 확인하지 않았다. 아래에서 **엔진**은 실제 구현 호출, **대조**는 실험에만 넣은 법칙·경계·재시도 처리, **계산**은 기기와 무관한 식을 뜻한다. 통과는 해당 입력에 한정한다.

<a id="run"></a>

## 재현 순서

의존성이 설치된 저장소 루트에서 실행한다. [기존 검산 명령](verification.ko.md)의 실행 블록을 추출해 똑같이 실행한 다음, 아래 새 검산으로 조건을 바꾼다. 마지막 명령은 자체 측정 결과를 표준 출력에 쓴다. [기록된 21개씩의 원시 표본](analysis-cost.json)은 비교용으로 남긴다.

```bash
d=docs/features/virtualized-field
python3 - <<'PY'
import pathlib, re, subprocess
text = pathlib.Path('docs/features/virtualized-field/verification.ko.md').read_text()
blocks = re.findall(r'^`{3}bash\n(.*?)^`{3}', text, re.M | re.S)
assert sum(b.count('--input-type=module') for b in blocks) == 4
for block in blocks:
    subprocess.run(['bash', '-e', '-c', block], check=True)
PY
node --import tsx "$d/analysis-probe.mjs"
node --import tsx "$d/analysis-worlds.mjs"
node --import tsx "$d/analysis-storage.mjs"
node --import tsx "$d/analysis-cost.mjs"
```

검산에는 [연속장·표본·타일·구름](analysis-probe.mjs), [월드·전달·복원](analysis-worlds.mjs), [비용 측정과 규모 계산](analysis-cost.mjs)을 사용했다. 각각 입력과 기대값을 단언한다. 소요 시간 자체는 합격 조건으로 쓰지 않는다. [연산별 추가 반례](analysis-algebra.ko.md)와 [환경·구름의 추가 대조](analysis-domains.ko.md)에는 재현 방법이 별도로 있다.

<a id="field"></a>

## 1·2. 값이 같을 때 축과 미분도 같은가

**엔진.** `F=x+2y+3z`를 1 m 간격 2³ 꼭짓점에 저장하고, 같은 식을 렌더링 그래프로 만들었다. 중심의 두 값은 3이다. [3D 보간](../../../packages/engine/src/field/volume.ts#L56)의 미분은 (1,2,3), [기존 그래프 검산](verification.ko.md#meaning)의 간격 0.25인 수평 미분은 (1,3)이다. 여기에 [2D 평면](../../../packages/engine/src/field/index.ts#L64)으로 y=0.5인 단면 [1,2,4,5] K를 따로 구성했다. 중앙은 3 K다. 동일한 XZ에서 원래 3D의 y를 0, 0.5, 1로 바꾸면 2, 3, 4 K가 된다.

**판정.** 수평 미분에는 수직 성분을 복구할 정보가 없다. 축과 좌표계, 단면을 고정한 후 값 또는 투영한 성분끼리 비교할 수 있다. 2D에 0을 덧붙이는 변환은 이 선형장에서도 틀린다.

<a id="fog"></a>

## 3. 끝점 하나가 달라지면 안개 판정도 달라진다

**엔진과 해석식.** [기존 조건](verification.ko.md#fog)은 소광계수 `σ(x)=2x`, 단위 길이, 양의 X축, `T(s)=exp(−s²)`이다. [중심 표본과 구간 적분](../../../packages/rendering/src/representation/voxel.ts#L124)으로 한 셀 전체에서는 0.36787944가 일치한다. 0.5 m에서는 0.60653066 대 해석값 0.77880078로 `T ≥ 0.7` 판단이 갈린다. 두 셀의 0.25 m에서는 0.88249690 대 0.93941306이다. kg/m³를 직접 복셀화하는 시도도 거절됐다.

**계산.** 완전한 각 셀은 선형식의 중점 적분이 정확하다. 폭 h의 마지막 셀에서 시작점 a부터 u만큼 지나면 근사 광학 깊이는 `(2a+h)u`, 정확한 값은 `2au+u²`이다. 차이는 `u(h−u) ≤ h²/4`다. 음이 아닌 광학 깊이에서 지수 감쇠의 기울기 절댓값은 1 이하여서 이 값은 투과율 오차도 제한한다. 이 식은 지정한 기울기와 정렬된 광선에 대한 증명이다. 임의 밀도장으로 일반화하지 않는다.

| 축당 셀 | 끝점 256개에서 최대 절대 오차 | 위 식의 상한 | 0.7 판정 불일치 수 |
| ---: | ---: | ---: | ---: |
| 1 | 0.181859 | 0.25 | 61 |
| 2 | 0.057131 | 0.0625 | 6 |
| 4 | 0.015263 | 0.015625 | 3 |
| 8 | 0.003883 | 0.00390625 | 0 |

**표본과 보장의 차이.** 끝점은 `s=k/256`, k=1…256이다. 여덟 셀에서 오판이 0건이어도 연속적인 모든 끝점의 판정까지 보장하지 않는다. [공급 검증](../../../packages/engine/src/observation/match.ts#L54)은 추정치 사용의 명시적 허용을 요구한다. [구간 판정](../../../packages/engine/src/observation/match.ts#L100)에서 [0.60,0.78]은 0.7을 가로질러 결과가 `null`이었다. 정밀 관측 또는 판정 보류가 필요한 경우다.

<a id="transport"></a>

## 4. 스칼라 이류, 보존, 분포 정확도를 따로 검사한다

[기존 3×2×2 시험](verification.ko.md#transport)과 같은 초기 연속 분포를 썼다. X=0…2 m, 단면적 1 m², `ρ₀(x)=1−abs(x−1)` kg/m³, 시간에 고정된 속도장의 수치 `u(x)=ρ₀(x)/2` m/s, 기간 1초, 양 끝 유량 0이다.

- **엔진.** [역추적](../../../packages/engine/src/field/volume.ts#L141)에서 이탈은 0이다. 시각과 판을 지정한 기존 검산에서는 0과 A가 유지됐다. [영역 적분](../../../packages/engine/src/field/volume.ts#L165)으로 구한 왼쪽·오른쪽 질량이 0.25·0.25 kg이다. `Dρ/Dt=0`인 수동 값과 `∂tρ+∂x(uρ)=0`인 밀도는 발산이 있는 곳에서 달라진다. 이 결과를 일반 손실률로 쓸 수 없다.
- **독립 해석식.** 왼쪽에서 특성은 `dx/dt=x/2`이다. 1초 뒤 x=1에 도달하는 시작점은 `exp(−1/2)`다. 그 왼쪽 초기 질량 `∫₀^{exp(−1/2)} x dx = exp(−1)/2`가 남는다. 오른쪽은 1에서 이 양을 뺀 값이다.
- **독립 대조.** 각 절반을 n셀로 나눠 초기 셀 적분을 중점값×폭으로 정확히 정했다. 시간 간격과 셀 폭의 수치는 1/n이고 최대 Courant 수는 0.5다. 매번 직전 상태에서 상류 셀 밀도×면속도×단면적×시간으로 면당 한 양을 구해 양쪽에 반대 부호로 적용했다. 모든 단계에서 음수 없음과 총량 오차 10⁻¹² kg 미만을 확인했다.

| n | 왼쪽 kg | 오른쪽 kg | 왼쪽 절대 오차 kg |
| ---: | ---: | ---: | ---: |
| 1 | 0.250000 | 0.750000 | 0.066060 |
| 2 | 0.203125 | 0.796875 | 0.019185 |
| 4 | 0.191925 | 0.808075 | 0.007985 |
| 8 | 0.187624 | 0.812376 | 0.003684 |
| 16 | 0.185713 | 0.814287 | 0.001773 |
| 32 | 0.184810 | 0.815190 | 0.000871 |
| 해석식 | 0.183940 | 0.816060 | 0 |

첫 줄부터 보존되지만 위치 오차는 남는다. 이 대조는 1D의 시간에 고정된 비음수 속도장에 한정한다. 엔진의 [표면 간 질량 이전](../../../packages/rendering/src/features/material/environment.ts#L211)과 [퇴적 계산](../../../packages/rendering/src/features/material/environment.ts#L262)에도 양쪽 수지를 계산할 선례가 있다. 이 두 함수로 임의 3D 흐름을 산출했다는 의미는 없다.

<a id="sand"></a>

## 5·7·11. 1 kg 모래, 관측 독립성, 격리와 복원

[모래 검산](analysis-worlds.mjs)은 [실행 월드](../../../packages/engine/src/worlds/execution.ts#L111)에 실험용 정수 g 상태와 합계 검증 스키마를 넣는다. 실제 압력으로 부유량을 예측하지 않는다. 동일한 A·B 칸을 가진 east, west 두 월드에서 한쪽만 먼저 전진시켜 다른 쪽의 배열과 진행 위치가 그대로임을 확인했다.

| 시각 | A 지표 | A 공중 | B 공중 | B 지표 | 원인 |
| --- | ---: | ---: | ---: | ---: | --- |
| 0 ms | 1,000 | 0 | 0 | 0 | 한 원천 |
| 50 ms | 900 | 100 | 0 | 0 | 100 g 부유 |
| 100 ms | 900 | 0 | 100 | 0 | B로 이동, JSON 저장 |
| 150 ms | 900 | 0 | 70 | 30 | 30 g 퇴적 |
| 200 ms | 900 | 0 | 70 | 30 | 같은 퇴적 요청 재수신, ID로 제외 |
| 재수신을 그대로 반영한 대조군 | 900 | 0 | 40 | 60 | 총량 검사는 통과하나 위치별 양이 틀림 |

- **표시 변경.** B 공중을 1 m³, 질량 소광계수 1 m²/kg으로 가정했다. 100 ms에서 1³·4³ 복셀의 1 m 투과율이 각각 0.9048374167이었다. 각 관측 전후 저장본 전체가 같았다. 관측 없이 200 ms까지 한 번에 실행한 west와 관측한 east, 관측 없이 이어 간 복원본의 최종 도메인 상태가 같다. 이 시험은 CPU의 읽기와 스케줄 분리를 확인한다. 실제 카메라·캐시·장치 교체는 포함하지 않는다.
- **재개와 격리.** [스냅숏](../../../packages/engine/src/worlds/execution.ts#L261)을 같은 ID의 다음 세대에 넘겼고 다른 ID로 열면 `world.generation`이었다. 저장본은 전진 후에도 변하지 않았다. 같은 기준에서 중복 처리 규칙만 바꾼 독립 실행은 위 대조군처럼 갈렸다. 이 비교는 임의 ID로 복제하는 엔진 분기 기능이나 물리 상태 전체의 자동 직렬화를 가정하지 않는다.
- **실패.** 150 ms에 출발지만 차감하게 했다. [월드의 단계별 검사](../../../packages/engine/src/worlds/execution.ts#L184)에서 실험 스키마가 거절해 이전 도메인 상태가 남았다. `advance`의 바깥 결과는 성공이고 내부 `notices[0].receipt`가 `failed / schema.invalid`였다. 재시도 ID·상태 합계 검증은 실험이 공급했다. 외부 저장소나 다른 월드까지 원자적으로 되돌리는 시험은 수행하지 않았다.

<a id="loss"></a>

## 6. 재생성·통계·이력은 서로 다른 조건이다

[발사 시드](../../../packages/engine/src/vfx/emitter.ts#L22) 42, 같은 층과 시각 0.15초에서 8개를 두 번 만들고 64개의 첫 8개와 비교했다. 위치·속도가 같았고 43에서는 달랐다. [피복 통계](../../../packages/rendering/tests/representation-domains-statistics.test.ts#L13)에 가중치 1씩으로 [1,0]과 [0,1]을 넣으면 평균 0.5와 인코딩 바이트가 같았다. 같은 부분을 다시 합치면 거절된다. 첫 위치의 피복은 두 입력에서 다르다.

**대조.** 두 입자의 위치별 개수가 [1,1]이어도 두 ID를 교환하면 a의 위치는 0과 1로 다르다. 또 각각 0.5 kg인 두 입자의 속도가 (−1,+1)과 (0,0) m/s라면 둘 다 질량 1 kg, 총운동량 0이지만 운동에너지는 0.5 J와 0 J다. 질량과 평균 속도로 재생성하는 과정에서 사라지는 정보다. 이 예는 에너지 회계에 속도의 2차 모멘트나 다른 에너지 저장 항목이 필요한 이유를 보인다.

<a id="rates"></a>

## 8. 전송량과 사건의 도착 시점

[기존 연결 검사](verification.ko.md#time)에서 대조한 `hold`와 `windowOf` 중 `windowOf`를 실제 실행했다. 이 경로는 직전 소비 시각을 제외하고 이번 시각에 준비한 사건까지 포함한다. [구간 선택](../../../packages/engine/src/execution/lane.ts#L238)과 [출력 표식 생성](../../../packages/engine/src/worlds/execution.ts#L185)을 사용했다. 같은 sim 시계에서 60 Hz로 여섯 번 발생시켰다. **한 사건당 1 g은 대조 규칙**이다. 실제 실행 표식에는 시각과 판 등이 있다.

| 소비 주기 | 50 ms 저장 때 아직 미소비한 사건 | 100 ms까지 소비한 판의 묶음 |
| ---: | ---: | --- |
| 10 Hz | 3 | [1,2,3,4,5,6] |
| 20 Hz | 0 | [1,2,3] [4,5,6] |
| 30 Hz | 1 | [1,2] [3,4] [5,6] |
| 60 Hz | 0 | [1] [2] [3] [4] [5] [6] |

전 구간 한 번, 50 ms씩 두 번, 중간 저장 후 새 세대에서 재개한 경우의 최종 상태를 모두 비교했다. 같은 시각의 마지막 사건까지 총 6 g이다. 마지막 표식 한 건만 쓰면 10 Hz에서 1 g이고, 이미 적분한 6 g에 0.1초를 곱하면 단위부터 틀린다. 별도 시계의 이벤트 창은 기존 검사에서 `execution.clock`으로 거절됐다. 임의 시계 사이의 보존은 미입증이다.

<a id="tiles"></a>

## 9. 원본이 없으면 재방문만으로 복구되지 않는다

[기존 하중 조건](verification.ko.md#meaning)에서 시간 진행 없이 x=0.16과 0.48 m에 두 번 가압했다. [퇴출 코드](../../../packages/terrain-deformation/src/field.ts#L113)의 한 타일 제한에서는 첫 위치 높이가 −0.0214800281 m에서 0으로 돌아갔다. 두 타일이면 유지됐다. 독립적으로 보존한 하중 둘을 JSON으로 왕복해 **두 타일**의 새 인스턴스에 다시 적용하면 첫 위치의 값이 정확히 돌아온다. 이것은 동일한 초기값·시간·순서와 충분한 재생 공간이 있는 대조다. 한 타일의 자동 복원이나 별도 영속 계층은 확인되지 않았다.

<a id="storage"></a>

### 두 셀을 따로 저장하면 살아 있는 세션과 새 세션이 같은 상태를 읽는가

[장애 주입 검산](analysis-storage.mjs)은 [기존 재시도 시험](../../../tests/composition-streaming.test.ts#L219)의 저장소를 응용했다. `memoryStore` 안에 출발 1,000 g, 도착 0 g을 먼저 저장하고 100 g을 옮긴다. 두 셀의 변경 직후 상태가 900·100 g임을 확인한 다음 [두 번째 셀의 저장](../../../packages/engine/src/streaming/session.ts#L196)만 `disk.full`로 거절했다. 다음 표의 단위는 g이다.

| 먼저 저장한 셀 | 실패 직후 살아 있는 세션 | 저장소를 새로 연 세션 | 새 세션 합계 | 기존 세션에서 저장 재시도 후 다시 열기 |
| --- | --- | --- | ---: | --- |
| 출발 | 900·100 | 900·0 | 900 | 900·100 |
| 도착 | 900·100 | 1,000·100 | 1,100 | 900·100 |

기존 세션은 승인된 셀 판을 보존했고 재시도가 성공했다. 하지만 그 전에 저장소만으로 읽은 두 값은 서로 다른 시점의 조합이었다. **한 턴에서 바뀐 상태가 저장 매체에서도 한꺼번에 보인다는 추론은 성립하지 않는다.** 이 대조는 셀별 저장 계약을 지킨 결과다. 실제 디스크 고장이나 프로세스 종료는 발생시키지 않았다. 별도로 `node --import tsx --test tests/composition-streaming.test.ts` 8개도 통과했다.

<a id="cloud"></a>

## 10. 구름 이동과 그림자의 광학적 일관성

[기존 일정 바람 시험](verification.ko.md#cloud)에 [투영 좌표 검사](../../../packages/rendering/src/features/cloud/inspect.ts#L16)와 [복셀 적분](../../../packages/rendering/src/representation/voxel.ts#L124)을 연결한 대조를 더했다. 원점에서 태양 방향 (0.6,0.8,0), 구름 하단 100 m, 상단 150 m, 주기 100 m다. 하단 교점은 X=75 m다. 캡처 중심 75 m이면 75, 0이면 반복한 −25 m를 읽는다.

폭 8 m인 **비주기** 광학 마스크의 중심을 65에서 75 m로 이동시켰다. 안쪽에서 1/m, 바깥에서 0인 균일한 1 m 광로를 별도로 적분했다. 동일한 이동과 위치를 참조한 시선과 그림자는 둘 다 0.36787944였다. 과거 중심 65, 두 번 이동한 중심 85, 반복된 다른 위치는 각각 1이었다. 반복 가능한 원본이면 같은 반례가 성립하지 않는다. 실제 구름 두께를 따른 경사 광선이나 GPU 영상 차이를 계산한 결과로 해석할 수 없다.

<a id="cost"></a>

## 12. VFX와 Field의 CPU 비용

[측정 코드](analysis-cost.mjs)는 입력·버퍼를 준비한 뒤 같은 계산을 5묶음 예열하고 21묶음을 시간순으로 저장한다. `performance.now()` 경과를 각 묶음의 호출 수로 나누었다. 오름차순 11번째와 20번째 값이 중앙값과 p95다. 단위는 **묶음 안 호출당 ms**다. 개별 프레임 지연이나 전체 시뮬레이션 비용이 아니다. VFX는 한 층, 시드 42, 0.15초의 [readInto](../../../packages/engine/src/vfx/frame.ts#L178)를 호출한다. 내부 작업 버퍼에서 출력 버퍼로 복사하는 시간이 포함된다. 표의 바이트 수는 출력 버퍼 하나다. Field는 축당 n개 점, 1 m 간격, X 선형 밀도, +X 방향 0.25 m/s, 1초, clamp다. 한 번마다 같은 입력에서 시작한다.

| 경로 | 크기 | 호출/묶음 | 중앙값 ms | p95 ms | 함께 확인한 값 |
| --- | ---: | ---: | ---: | ---: | --- |
| VFX | 256 | 256 | 0.005441 | 0.005915 | 버퍼 12,312 B |
| VFX | 2,048 | 32 | 0.042504 | 0.043768 | 98,328 B |
| VFX | 16,384 | 4 | 0.340281 | 0.361448 | 786,456 B |
| 적분 | 8³ | 8 | 0.473047 | 0.497229 | 343셀 |
| 적분 | 16³ | 1 | 5.037416 | 5.328833 | 3,375셀 |
| 적분 | 32³ | 1 | 44.072166 | 44.714500 | 29,791셀 |
| 이류 | 8³ | 1 | 3.437416 | 3.613458 | 밖 64점 |
| 이류 | 16³ | 1 | 30.380916 | 31.338291 | 밖 256점 |
| 이류 | 32³ | 1 | 262.913084 | 270.139875 | 밖 1,024점 |

[컴파일 경계](verification.ko.md#particles)는 두 층 합계 16,384 허용, 16,385에서 `vfx.capacity`다. [이류 반환](../../../packages/engine/src/field/volume.ts#L161)은 새 격자와 적분 차이 계산을 포함한다. [실제 버퍼와 가상 입자 규모의 구별](analysis-runtime.ko.md#scale)을 참고한다. 한 프로세스의 짧은 측정이며 GC·발열·다른 프로그램의 간섭을 통제하지 않았다. CPU 측정을 GPU 처리량으로 외삽하지 않는다.

<a id="tests"></a>

## 회귀 범위와 검증하지 못한 부분

[기존 두 명령](verification.ko.md#tests)에서 145개와 42개, [구름·대기](verification.ko.md#cloud) 17개가 통과했다. 아래 추가 명령은 46개로 네 묶음 합계 250개, 실패·취소·건너뜀 0개다. 이 묶음은 뒤의 통합 재실행에 포함된다.

```bash
node --import tsx --test --test-concurrency=2 tests/execution-batch.test.mjs tests/execution-worker-reply.test.mjs packages/rendering/tests/offline-transport.test.ts packages/rendering/tests/offline-material.test.ts packages/rendering/tests/device-recording.test.ts
```

[Node CPU 풀](../../../tests/execution-batch.test.mjs#L9)과 [워커 응답](../../../tests/execution-worker-reply.test.mjs), [오프라인 광수송](../../../packages/rendering/tests/offline-transport.test.ts)·[재질](../../../packages/rendering/tests/offline-material.test.ts), [기록 장치](../../../packages/rendering/tests/device-recording.test.ts)를 구분했다. 워커 통신·기존 배치가 동작해도 새 수송식의 병렬 효율은 알 수 없다.

### 회귀 시험을 한 번에 재실행

아래 명령은 Bash 또는 Zsh의 중괄호 확장을 사용한다. 엔진·연산·도메인 분석에서 겹치는 시험 파일을 한 번씩만 넣었다. **42개 파일에서 352개 통과, 실패·취소·건너뜀 0개**였다. 현재 미추적 파일인 `tests/physics-program-domains.test.ts`를 포함한다. 로컬 작업본이 없는 체크아웃은 같은 시험 구성을 제공하지 않는다.

```bash
node --import tsx --test --test-concurrency=2 \
  tests/composition-field-{batch,surface}.test.ts tests/composition-{vfx-profile,streaming}.test.ts \
  tests/motion-{composition,extended-sampling}.test.ts tests/deformation.test.ts \
  tests/execution-clock.test.ts tests/execution-{batch,worker-reply}.test.mjs \
  tests/operation-{domains,execution,opening,projection,v3-baseline}.test.ts tests/progressive.test.ts \
  tests/multi-world-{execution-restore,execution-inputs,fork,workers,resident}.test.ts \
  tests/physics-program-domains.test.ts examples/rendering/copperbend/ecology.test.ts \
  packages/rendering/tests/{field-program,field,cloud,atmosphere,water,device-recording}.test.ts \
  packages/rendering/tests/representation-{contract,stream,domains-statistics,domains-voxel,planner,residency,session}.test.ts \
  packages/rendering/tests/{procedural-runtime-fields,procedural-domain-state,procedural-runtime-state}.test.ts \
  packages/rendering/tests/offline-{transport,material}.test.ts packages/rendering/tests/virtualized-gi/p0.test.ts
```

### 미커밋 상태인 인접 피처의 추가 증거

로컬의 미추적 Matter 검산도 별도로 재실행했다. 아래는 해당 작업본이 있어야 한다. `transfer.test.mjs`의 미소비 3건 복원, 여섯 번째 차감 실패, 성분 교환·중복 ID 검사 3개가 통과했다. `flux-reference.mjs`의 개방 경계 대조에서 잔류 145.3125 kg과 유출 4.6875 kg의 합은 초기 150 kg이다. `micro-world.probe.mjs`는 시간 측정 옵션 없이 완료했다. 이 코드는 해당 피처의 실험이다.

```bash
d=docs/features/virtualized-multi-scale-matter/verification
node --import tsx "$d/micro-world.probe.mjs"
node --import tsx "$d/flux-reference.mjs"
node --import tsx --test "$d/transfer.test.mjs"
```

로컬 `node --import tsx docs/features/spatial-analysis/probe.mjs`도 실행했다. 축당 표본 4·8·16·32개에서 전체 높이 평균은 0.5 m로 같았고, 북쪽 평균은 축을 뒤집자 0.375 m에서 0.625 m가 됐다. 빈 표본의 총면적은 0, 평균은 `null`이었다. 전체 평균만으로 좌표 대응을 검사할 수 없는 또 다른 반례다.

### 문서와 수치 대조

[구조 검사](analysis-check.mjs)는 원문 해시, 31개 장과 참고 주소, P0~P4, 원문·개정안·연산표의 §8 이름 70개와 순서, 내부 링크·행 범위·앵커·표 열 수, 원시 표본에서 다시 계산한 9개 중앙값·p95와 5개 규모의 산술을 검사한다. [저장소 문서 시험](../../../tests/docs.test.ts)은 별도로 문서 배치와 상대 경로, 각 목차에서 페이지까지의 도달 여부를 검사한다. 외부 참고 주소 전체의 가용성은 검사하지 않는다.

```bash
node docs/features/virtualized-field/analysis-check.mjs
node --import tsx --test tests/docs.test.ts
```

**미실행.** 장치 테스트는 기록 장치와 코드 경로에 한정했다. 공통 필드의 통합 GPU 실행기가 없고 이번 측정에는 그래픽 컨텍스트를 열지 않았다. 실제 WebGPU·WebGL 2 렌더링, 장치 유실·재개, SIMD 대 워커 가속비, 브라우저와 오프라인의 같은 광로 오차, 10만~10억 개 실부하와 VRAM 최고점은 미측정이다. 접촉으로부터 부유량을 도출하거나 상변화·다중산란·강결합 수렴을 검증할 통합 모델도 아직 없다. 여기에 적은 수치로 그 항목을 통과 처리할 수 없다.
