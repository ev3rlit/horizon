# Virtualized Field System · 05 Ultra 최종 교차 검증

**2027-01-01**　[인수 기준](acceptance.ko.md#stop) · [진행 기록](progress.ko.md#final) · [저장 경계](#boundary) · [A0~A4](#coverage) · [화질](#optics) · [재현](#replay)

**05 통과.** 32개 인수 조건을 검증했다. 최종 소스는 매회 78건의 시험을 통과했고 여섯 경로의 절대 예산과 이전 상대 회귀 기준을 모두 충족했다. CPU 수송 포함 틱 p95는 2.0877 ms였다.

별도 워크트리 `.worktrees/virtualized-field-03`의 `24a12e1fe050` 위에 있던 미커밋 구현을 검증했다. [첫 수정 후 5회](evidence/05/first.json)와 [최종 수정 후 5회](evidence/05/c3.json)를 분리했다. 각 계열은 처음부터 끝까지 같은 소스로 측정했다. 기존 04 성능 후보 3개는 소진된 상태를 유지했다. 두 수정은 저장·복구의 정확성에 한정했고 측정 입력과 허용치는 유지했다.

04D와 최종본의 입력 1,374개를 비교했다. 변경된 파일은 `field/checkpoint.ts`와 `field/transfer-link.ts` 두 개다. 기존 10개 실행 파일의 해시와 인수 조건은 동일하고, 시험 목록에 저장 경계 시험 파일을 추가했다. 최초 미커밋 경로 125개가 모두 남아 있으며 04 증거·첨부 원문·제안서·인수 입력의 해시 19개를 다시 확인했다.

<a id="timing"></a>

## 동일 조건 5회

Apple M1 Max arm64, macOS 26.2, 외부 전원, Node 22.16.0, Chrome 159.0.8154.113, WebGPU Apple Metal 3, WebGL 2 ANGLE Metal에서 실행했다. [고정 부하](acceptance.ko.md#budget)는 시드 42, 120프레임 예열 후 초기화, 매회 600프레임이다. CPU·Worker는 32³ 활성 셀과 32×32 광로, 장치는 1280×720 전체 출력이다. WebGL 2는 두 물리 틱마다 제출하므로 매회 1,200틱이다. 기기 시간은 완료 대기를 포함하며 화면 표시 간격은 측정하지 않았다. 아래 단위는 ms다.

| 경로 | p95 예산 | 04A p95 | 04D p95 | 05 p95 | 05 p99 | 최장 | 예산 초과 표본 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| CPU | 16.67 | 28.0362 | 1.8908 | 1.8796 | 2.2218 | 7.0443 | 0/3,000 |
| Worker 2개 | 16.67 | 28.2669 | 2.3766 | 2.4163 | 2.5701 | 4.7202 | 0/3,000 |
| CPU 수송 포함 틱 | 8 | 30.2254 | 2.0831 | 2.0877 | 2.3725 | 4.5598 | 0/1,000 |
| WebGPU | 16.67 | 12.8400 | 8.0550 | 8.1050 | 8.4950 | 19.6450 | 5/3,000 |
| WebGL 2 | 33.34 | 14.8750 | 10.0300 | 10.0000 | 11.5800 | 36.9400 | 6/3,000 |
| 명시 입자 10만 | 16.67 | 2.2127 | 1.4728 | 1.4613 | 1.5237 | 2.8620 | 0/3,000 |

[독립 검산 결과](evidence/05/audit.json)의 회차별 순위와 예산 초과 건수가 [04 판정기](../../../tests/virtualized-field/score.mjs)와 일치했다. 매회 CPU의 세 번째 틱부터 세 틱마다 200개를 추려 수송 포함 시간을 구했다. 이 p95는 2.0406·2.1791·2.0877·2.0273·2.1479 ms였다. **GPU 초과 11건 모두 타일 재진입 직후**였다. WebGPU 301틱과 WebGL 2 각 주기 302틱이며 유효 표시까지는 모두 1프레임이었다. 매 프레임 예산을 보장하지 않는다.

### 상대 개선의 재현성

- [04A](evidence/04/base.json) 대비 CPU·Worker·수송 포함 p95는 각각 93.30%·91.45%·93.09% 단축됐다. 각 항목이 5회 모두 기존 중앙값보다 빨랐다. [C1](evidence/04/c1.json)의 수송 포함 16.7221 ms 대비 87.52% 단축됐다. 기존 통과 경로의 p95와 전체 p99 증가 한도 5%도 충족했다.
- [C2](evidence/04/c2.json) 대비 CPU 타일 편집 p95는 4.3204 → 1.0823 ms로 **74.95% 단축**, 5/5회 개선됐다. 수송 포함 틱은 60.41% 단축됐다. 여섯 경로 중 가장 큰 증가율은 WebGPU의 p95 +1.25%, p99 +1.37%였다. [04D의 기존 표본](evidence/04/c3.json)도 독립 재계산에서 원래의 04A·C1·C2 기준을 모두 통과했다.
- **첫 수정본의 반례**　첫 5회에는 모든 절대 예산을 충족했지만 10만 명시 입자 p99 중앙값이 1.8412 ms로 C2의 1.5992 ms보다 15.13% 길었다. 다른 상대 조건은 충족했다. [첫 영상 검사](evidence/05/first-optics.jsonl)와 모든 회차를 보존했다. 이후 확인한 [참여자 교체 오류](#boundary) 때문에 77건에서 78건으로 시험을 늘리고 새 소스의 5회를 전부 다시 측정했다. 최종 입자 p99는 1.5237 ms다. 저장 수정과 독립 입자 루프의 시간 차이 사이에 인과를 부여할 근거는 없다.

### 자원과 복구

| 항목 | 최악 상주량 / 한도 (MiB) | 최대 전송량 / 한도 | 기타 |
| --- | ---: | ---: | --- |
| CPU | 63.794 / 128 | 0 B / 0 B | 통합 질량 잔차 최대 5.99×10⁻¹⁰ kg |
| Worker | 122.717 / 160 | 524,638 B / 4 MiB | 회차마다 400회 호출, 확정 상태와 표시 해시 동일 |
| WebGPU | 162.707 / 256 | 611,072 B / 4 MiB | 시간 측정 중 전량 판독 0회 |
| WebGL 2 | 167.380 / 192 | 1,091,072 B / 8 MiB | 시간 측정 중 전량 판독 0회 |
| 오프라인 | 214.933 / 512 | 해당 없음 | 고정·비대칭 각 5장, 최장 55.222 ms / 30초 |

상주량은 [정의된 소유 할당량](acceptance.ko.md#budget)이다. CPU·Worker·오프라인 전체 프로세스 최대 RSS는 각각 224.094·459.188·377.625 MiB다. 드라이버 내부 메모리는 측정하지 못한다. SQLite 저장 최대 49.771 ms, 새 프로세스의 준비된 저장소에서 64페이지와 100 ms 상태를 복구하는 데 최대 33.126 ms가 걸렸다. 프로세스 시작부터 종료까지는 최대 583.567 ms였다. 500 ms 기준은 저장소 복구 구간에 적용한다.

10억은 대표 10,000개로 관측한 논리적 분포다. 150틱에 표시 5,000개를 체적으로 전환했다. 명시적 10만은 6.4 MB 이중 버퍼로 매회 600틱, 100만은 64 MB로 1틱을 실행했다. 1천만·1억·10억 명시적 상태는 할당 전에 `field.capacity`로 거절했다. GPU에서 10억 입자의 충돌을 계산한 결과로 해석할 수 없다.

### 타일 편집과 변경 영역

| 대조 | p95 중앙값 | 해석 |
| --- | ---: | --- |
| 공식 고정 배열 편집 | 1.0823 ms | 위 5회 수송 틱 안의 편집 구간 |
| [별도 편집 계측](evidence/05/c3-write.json) | 일반 1.1246 ms, 계측 1.1579 ms | 셀 수집 0.6743 ms, 중복 판정 0.2459 ms. 각 구간의 p95는 서로 더할 수 없다 |
| 매 판 내용과 상위 요약 조회 | C2 4.1668 → 3.9749 ms | 첫 내용 조회 2.8585 ms, 캐시 재조회 0.000875 ms. 지연한 비용을 포함하면 개선 폭은 4.60%다 |
| [배열과 직접 수송](evidence/05/c3-direct.json) | 반복 입력 1.2044 → 0.1153 ms, 서로 다른 입력 3.0127 → 2.9104 ms | 첫 요약 포함. 반복 무늬에서만 단계당 검사량이 32,768 → 512셀로 줄어든다. 고유 입력은 양쪽 모두 32,768셀이다 |

[CPU 변경 영역 25종](evidence/05/c3-delta-cpu.json)과 [두 장치의 변경 영역 25종씩](evidence/05/c3-delta-gpu.json)을 대조했다. 두 API 모두 무변경 0 B, 인접 1% 328셀 1,312 B, 전체 131,072 B였다. 경계의 216셀은 정렬과 범위 병합에 따라 8,208~8,352 B였다. 장치 최대 오차는 1.63×10⁻⁷이었다. 같은 셀 수라도 배치가 전송량을 바꾼다.

<a id="boundary"></a>

## 두 차례의 저장 경계 수정

1. **판 번호가 같은 다른 장부**　60 Hz로 1 g씩 발생하고 10 Hz로 소비하는 월드의 0 ms 읽기 함수를 보관했다. 50 ms에 저장하면 판 번호는 양쪽 모두 0이지만 월드는 3건을 기다리고 장부에는 0건이 남는다. [수정 전 실제 저장본](evidence/05/mixed-before.json)은 정상 검사값을 갖는다. [시간·월드·세대·분기별 재현](evidence/05/probe-before.json)에서 매번 페이지와 루트가 한 번씩 써졌다. 판 번호와 내용이 모두 같아도 별개의 분기를 구별해야 한다.
2. **수집 중 다음 항목 교체**　첫 수정 뒤 선행 참여자의 `read`가 뒤쪽 `history` 항목을 바꾸면 최종 기록의 네 번째 ID가 `inventory`가 됐다. 복구 중에도 앞의 `prepare`가 뒤의 ID를 바꿀 수 있었다. [추가 회귀 시험](../../../tests/virtualized-field/final-boundary.test.ts)에서 잘못된 ID로 실패하는 것을 확인한 뒤, 저장과 복구 모두 진입 시점에 ID·형식·메서드를 고정하고 원래 객체를 메서드 호출 대상으로 유지했다. 임의 코드의 부수 효과까지 되돌리지는 않는다.

[발급자](../../../packages/engine/src/field/transfer-link.ts)는 내장 장부 읽기 함수와 확정 객체를 약한 키로 연결한다. [저장·복구](../../../packages/engine/src/field/checkpoint.ts)는 쓰기 전에 같은 객체를 가리키는지, 수집 도중 월드가 전진하지 않았는지 확인한다. 복구 시 장부 수신자가 값을 변환하기 전에 새 월드의 원본과 비교한다. 현재 [저장 계약 및 호환성](runtime.ko.md#save)에 공개 함수나 저장 형식의 추가는 없다. `field.inventory.v1` 읽기를 임의 함수로 감싼 호출자는 연결에서 발급한 함수를 그대로 전달해야 한다. 불일치하는 옛 파일을 자동으로 합치지 않는다.

[월드 검산](../../../tests/virtualized-field/final-world.mjs)과 [결과](evidence/05/world.json)에서 두 저장소 모두 네 반례를 `execution.bundle.revision`으로 거절하고 쓰기는 각각 0회였다. 옛 혼합 루트는 `execution.bundle.restore`로 거절했고 수신자 호출 0회, 원본 불변이었다. 정상 저장은 얕은 복사와 메서드 호출 대상을 보존했다. 정상 장부의 내용 비교로 구형 파일의 생성 객체까지 식별할 수는 없다.

<a id="coverage"></a>

## 32개 인수 조건과 독립 대조

[02 입력](acceptance.cases.json)에서 계산했다. [독립 수치 계산과 공개 API 호출](../../../tests/virtualized-field/final-numeric.mjs)은 같은 스크립트 안에서 기대값 계산과 실행 결과 비교를 나눴다. [수치 기록](evidence/05/numeric.json)과 월드 기록은 설치본에서도 동일했다. 실제 렌더링과 실행 시간은 별도 재생으로 측정했다.

| 범위 | 실제 검사와 독립 기준 | 확인 결과 |
| --- | --- | --- |
| [P0 · A0.1~5](acceptance.ko.md#a0) | [선언·합성·IR](../../../tests/virtualized-field/graph.test.ts), 외부 연산, JSON 재연결, 오류 경로, 단위와 단면 | 2·3·4 K, XYZ 기울기 (1,2,3), XZ (1,3), 2 kg, 소광 0.3 m⁻¹. 잘못된 연결과 순환 거절 |
| [P1 · A1.1~4](acceptance.ko.md#a1) | 안개 `exp(−s²)`와 부분 셀 오차, VFX 시드·접두열, [화면 수](../../../tests/virtualized-field/display.test.ts), [실제 매질](../../../packages/rendering/tests/virtualized-field/medium.test.ts) | 1,024개 끝점의 1·2·4·8셀 오판 61·6·3·0건, 정밀화 후 각각 0건. 표시 비율 전환에도 기여 중복 없음 |
| [P2 · A2.1~7](acceptance.ko.md#a2) | [보존 수송](../../../tests/virtualized-field/laws-transport.test.ts), 충격·각운동량, [복구](../../../tests/virtualized-field/transfer-checkpoint.test.ts), 초과 청구와 응답 유실 | 수송 셀의 유리수 기준 대비 최대 1.39×10⁻¹⁷, 연속해 대비 마지막 오차 약 0.000871 kg. 여섯째 청구 실패 시 앞선 5건 유지. 50 ms 미소비 3·0·1·0건이 10·20·30·60 Hz에서 복구 후 각각 총 6 g |
| [P3 · A3.1~10](acceptance.ko.md#a3) | [접촉·물질·입자·체적·구름·방사](../../../tests/virtualized-field/laws-coupling.test.ts), 방향별 응답, [열·물 수지](../../../tests/virtualized-field/laws-physical.test.ts) | 1 N·s로 100 g 부유, 30 g 퇴적, 네 칸 900·0·70·30 g. 먼지 투과율 0.904837 → 0.932394, 구름 통과 직달광 0.466197. 3,000 J 흡수, 현열 1,000 J, 증발 1 g. 시각 분할 오차 감소 |
| [P4 · A4.1~6](acceptance.ko.md#a4) | [상주와 전환](../../../tests/virtualized-field/residency.test.ts), [규모와 한도](../../../tests/virtualized-field/scale.test.ts), 실제 Worker와 두 그래픽 API, 오프라인 | 한 월드 600틱 동안 다른 월드 변화 0건. 200회 수송의 6,553,600개 셀을 이항 전개와 대조해 최대 오차 4.23×10⁻¹⁶. 최종 상태 SHA-256 `8ad6d059…` 일치 |

**회귀와 배포**　별도 워크트리에서 기존 통합 시험 340건과 관측·멀티코어 등 95건이 통과했다. 01 당시의 물리 시험 파일 하나와 관련 모듈은 이 워크트리에 없어 단독 복사 시 `ERR_MODULE_NOT_FOUND`가 발생했다. 메인 작업 폴더의 해당 시험과 물리 관련 경로 7개를 임시 설정으로 연결한 **혼합 환경**에서 12건이 통과했다. 이 12건은 앞의 435건과 구분한다. 01 검산 세 종류와 코어 빌드, 두 TypeScript 검사, 공개 API 204개 검사, 공식 CLI 조회, 저장소 밖의 0.2.0 설치·실행도 통과했다. 시험한 tarball의 npm shasum은 `fd82325e09757067124e3ebcb8960198bf742a6e`다.

<a id="optics"></a>

## 영상과 선형 출력

[광학 검산기](../../../tests/virtualized-field/final-optics.mjs)는 초기 X열의 밀도 합과 픽셀 중심으로 기대 투과율을 계산한다. 그림자 경계는 구름 고도, 광선 방향, 가속도와 폭으로 다시 구한다. [톤 매핑 전 압축 배열](evidence/05/linear-planes.json)과 [선형 비교](evidence/05/linear.json)는 시간 측정과 분리했다. 최종 수정 후 별도 캡처에서 장치 점유 검사로 한 차례 중단돼 단독으로 재실행했다. 두 캡처의 압축 배열은 동일했고 기록 시각만 달랐다. 1280×720의 오프라인 4장과 WebGPU·WebGL 2 각각 10장에서 투과율과 RGB 직달광을 검사했다.

| 경로 | 투과율 최대 / 최악 평균 | 직달광 최대 / 최악 평균 |
| --- | ---: | ---: |
| 오프라인 | 1.10×10⁻⁸ / 4.10×10⁻⁹ | 1.10×10⁻⁸ / 4.10×10⁻⁹ |
| WebGPU | 1.34×10⁻⁷ / 4.27×10⁻⁸ | 0.000473 / 0.000183 |
| WebGL 2 | 1.34×10⁻⁷ / 4.27×10⁻⁸ | 0.000473 / 0.000183 |
| 허용치 | 0.005 / 0.001 | 0.005 / 0.001 |

[최종 PNG 검산](evidence/05/optics.jsonl)은 회차별 108장, 복구 전후 40쌍이다. 5회 총 540장의 해시를 04A의 대응 이미지와 대조했다. 그림자는 [400,720)에서 [480,800)으로 80픽셀 이동했다. 8비트 표시 변환 오차와 위 선형 오차를 구분한다. 기기 손실은 제어된 손실 시험이며, 실제 외부 전원 단절이나 여러 제조사의 GPU에 관한 보장은 없다.

<a id="replay"></a>

## 재현 순서

저장소 루트에서 Node 22.16.0, Python 3과 설치된 프로젝트 의존성을 쓴다. [05 실행기](../../../tests/virtualized-field/final-run.mjs)는 04의 파일을 수정하지 않고 측정·검산 모듈의 입출력 경로만 로드 시 바꾼다. 자식 프로세스의 시험·재생 코드와 인수 입력은 동일하다. `c3`는 기존 측정 프로토콜의 식별자다. `04/c3.json`과 `05/c3.json`은 서로 다른 측정이다.

### 기록만으로 대조

`--source`는 해당 판의 실제 소스가 있을 때만 붙인다. [독립 검산기](../../../tests/virtualized-field/final-check.py)는 엔진과 공식 판정기를 가져오지 않는다. 정수 순위로 p95와 p99를 구하고 그 다섯 값의 중앙값을 사용한다. `absoluteIssues`는 시간·자원·오차 예산 위반, `missed`는 과거 및 새 측정에서 재계산한 상대 미달 목록이다. 장치 실행을 재현하지 않아도 다음 명령으로 수치와 선형 영상을 다시 확인할 수 있다.

```bash
proof=docs/features/virtualized-field/evidence/05
node tests/virtualized-field/check-writes.mjs
python3 -B tests/virtualized-field/final-check.py --first
python3 -B tests/virtualized-field/final-check.py
node tests/virtualized-field/final-optics.mjs --planes "$proof/linear-planes.json"
node tests/virtualized-field/final-run.mjs check-delta --source
node tests/virtualized-field/final-run.mjs check-writes --source
```

### 실제 실행과 패키지

패키지 빌드 중 기존 `tsconfig.json`의 `@everlight/rendering` 관련 별칭 여섯 개가 중복이라는 경고가 나왔다. 같은 경로를 가리키며 04D에서도 동일한 설정을 사용했다. SQLite 검증에는 Node 22의 실험적 `node:sqlite` 모듈을 사용했다. `everlight-engine/persistence/sqlite`는 소스 실행에서도 공개 빌드 출력을 참조한다. 새 사본에서는 장치 시험과 이전 반례 재현에 앞서 코어를 빌드한다.

[회귀 실행 파일](../../../tests/virtualized-field/final-regression.sh)에 대상 파일과 공개 설치 절차가 있다. `installed`는 패키지 빌드 후 npm 캐시로 임시 디렉터리에 설치한다. `adjacent`는 해당 로컬 물리 자료가 있는 작업 폴더를 명시할 때만 별도로 실행한다.

```bash
proof=docs/features/virtualized-field/evidence/05
npm run build:core
node_modules/.bin/tsc -p tests/virtualized-field --pretty false
node_modules/.bin/tsc -p packages/rendering --noEmit --pretty false
node --import tsx --test --test-concurrency=2 tests/virtualized-field/*.test.ts packages/rendering/tests/virtualized-field/*.test.ts
node --import tsx tests/virtualized-field/final-world.mjs | cmp - "$proof/world.json"
node --import tsx tests/virtualized-field/final-numeric.mjs | cmp - "$proof/numeric.json"
bash tests/virtualized-field/final-regression.sh regression
bash tests/virtualized-field/final-regression.sh installed
# 이 워크트리에서 ../../ 가 물리 시험을 가진 메인 작업 폴더다.
bash tests/virtualized-field/final-regression.sh adjacent ../..
node docs/features/virtualized-field/analysis-check.mjs
node --import tsx --test tests/docs.test.ts
```

### 장치와 5회 측정

**커밋 이후 재현**　이전 커밋에서 만든 로컬 `artifacts`를 섞지 않는다. 새 HEAD의 일회용 재현 사본에서 04A부터 다시 측정할 때는 이 문서와 [04 복원 순서](progress.ko.md#replay-c2)의 모든 소스 복원 패치에 `git apply --index`, 역방향에는 `git apply --index -R`을 사용한다. 측정기는 Git 색인과 미추적 파일로 입력 목록을 만든다. 작업 파일만 삭제하면 색인에 남은 경로에서 측정이 중단된다. 각 단계에서 HEAD는 그대로 유지한다. 보관 JSON과 선형 배열의 검산에는 소스 복원이 필요 없다.

두 번째 저장 오류만 재현하려면 임시 사본의 최종본에서 `git apply --include=packages/engine/src/field/checkpoint.ts docs/features/virtualized-field/evidence/05/restore-first.patch`로 이전 저장 구현만 적용한다. `node --import tsx --test tests/virtualized-field/final-boundary.test.ts`의 네 번째 시험에서 `history` 대신 `inventory`가 관측된다. 같은 패치에 `-R`과 같은 `--include`를 적용해 되돌린 뒤 네 건 모두 통과해야 한다. 첫 오류는 아래 04D 소스 복원 직후 `node --import tsx tests/virtualized-field/final-world.mjs --probe`로 확인한다.

기존 원자료를 보존한 **별도 재현 사본**에서 실행한다. 04의 `artifacts`가 없다면 [05 → 04D 복원 패치](evidence/05/restore-c3.patch)를 `git apply`로 적용하고 [04D 재현 순서](progress.ko.md#writes)의 04A부터 C3까지를 마친다. 그 뒤 같은 패치를 `git apply -R`로 되돌린다. 05부터 04A까지 임시 사본에서 왕복 적용하고 40개 파일을 바이트 대조했다. 이전 저장 경계만 대조하려면 별개로 [첫 측정 소스 복원](evidence/05/restore-first.patch)을 최종본에 적용한다. 두 패치를 중첩하지 않는다.

공식 측정 중에 다른 부하 시험을 병행하지 않는다. 04A와 C2의 측정 이력, 원래 HEAD와 동일한 10개 실행 입력이 필요하다. 완료 표식이 있는 디렉터리에서는 같은 소스의 미완료 단계만 이어진다. `--raw`는 무시된 로컬 산출물에서 CPU·Worker 각 구간, 입자 및 두 API의 실제 틱·대표 수·업로드·시간을 다시 읽어 보관본과 대조한다.

```bash
proof=docs/features/virtualized-field/evidence/05
node tests/virtualized-field/final-run.mjs series
node tests/virtualized-field/final-run.mjs evidence
python3 -B tests/virtualized-field/final-check.py --raw
node tests/virtualized-field/final-optics.mjs artifacts/virtualized-field/05/boundary/c3/{1..5}
node --import tsx tests/virtualized-field/final-optics.mjs --capture "$proof/new-planes.json"
node --import tsx tests/virtualized-field/write-profile.mjs c3 all "$proof/c3-write.json"
node --import tsx tests/virtualized-field/write-direct.mjs "$proof/c3-direct.json"
node --import tsx tests/virtualized-field/delta-cpu.mjs "$proof/c3-delta-cpu.json"
node tests/virtualized-field/delta-gpu.mjs "$proof/c3-delta-gpu.json"
```

마지막에 위의 기록 대조 명령을 실행한다. 전체 PNG·추적 로그는 로컬 `artifacts/virtualized-field/05/boundary/c3`의 회차별 `completed.json`이 가리킨다. 첫 수정의 로컬 기록은 `artifacts/virtualized-field/05/c3`다. 원본 PNG를 배포하지 않아도 요약본에 프레임별 시간, 이미지 해시와 기기 정보가 남는다. 별도 선형 캡처는 배열을 포함한다.
