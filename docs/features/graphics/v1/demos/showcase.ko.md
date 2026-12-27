# Graphics v1 · 실시간 데모 20종과 화면 평가

**[실행 중인 갤러리 열기](http://127.0.0.1:5198/rendering/demos/) · [오프라인 전후 비교](compare.html) · [외부 자산과 출처](../../../../../examples/rendering/demos/sources.ko.md)**

처음에는 [해질녘 수면](frames/sunset.png)이 열린다. 숫자 1로 능선으로 올라가고 6으로 낮으로 바꾼 뒤 8로 물가까지 자동 이동한다. 9로 저녁 구도로 돌아온다. 실시간 캔버스에서 직접 저장한 1280 × 720 화면이다.

![D08 해질녘 물가](frames/sunset.png)

실행 중인 서버가 없으면 이 브랜치의 루트에서 Node.js 24와 설치한 저장소 의존성으로 실행한다. 첫 실행에 코어 빌드가 없으면 먼저 `node_modules/.bin/tsc -p tsconfig.core.json`을 실행한다.

```sh
npm run demo:graphics
```

위 명령은 127.0.0.1의 5198 포트를 사용한다. 마우스나 숫자 키로 실험을 바꾼다. Space로 일시정지하고 R로 초기화한다. **실행 기록**에서 좌표·입력·렌더 계획·표시 간격을 확인하거나 PNG, JSON을 저장하고 입력을 다시 재생한다. 처음 18,000프레임까지 기록한다. D13은 별도 입력과 카메라를 가진 원본 Passage를 연다.

## 화면부터 볼 장면

장면 이름은 로컬 실행 링크다. 번호는 서버가 없어도 열리는 WebGPU 캡처다. 이전·다음은 현재 목록 안에서 순환한다. 렌더링 비교와 엔진 기능 시험은 다른 목록으로 열어야 한다.

| 화면 | 실행 | 해볼 일과 평가 |
| --- | --- | --- |
| [D08](frames/D08.jpg) | [산맥에서 물가까지](http://127.0.0.1:5198/rendering/demos/?d=08) | 절차적으로 만든 하구에 시에라네바다 표고 131,072개를 축소·재배치했다. 물길을 지면과 별도로 등록해 파고·반사·유속을 연결했다. 가까운 사면과 강둑에는 매끈한 경계가 남는다. |
| [D06](frames/D06.png) | [채광창과 붉은 벽](http://127.0.0.1:5198/rendering/demos/?d=06) | WASD와 방향키로 이동한다. 1로 채광창을 [닫고](frames/D06-closed.jpg) 2로 가벽을 옮긴다. 구 중심에서 반사를 포착해 자기 반사를 줄였다. [같은 카메라의 스캔 끔](frames/D06-plain.png)과 켬을 비교한다. |
| [D01](frames/D01.jpg) | [절벽의 틈과 돌계단](http://127.0.0.1:5198/rendering/demos/?d=01) | 풍화된 주상절리 옆에 glTF 암벽과 돌을 놓았다. 2로 상세 슬롯을 비우고 4로 색을 확인한다. 페이지 선택은 절차적 기둥의 CPU 실험이다. |
| [D05](frames/D05.jpg) | [재질 진열대](http://127.0.0.1:5198/rendering/demos/?d=05) | 금속·도장·이끼·암석에 젖음과 광택을 적용한다. 7로 저장하고 8로 복구한다. 구와 기물의 젖음 경계가 UV에 의존한다. |
| [D13](frames/D13.jpg) | [잠시, 이곳에](http://127.0.0.1:5198/rendering/demos/?d=13) | 기존 Passage의 인트로·도보·바이크 시점을 연다. 캔버스를 누르고 W로 이동한다. 원본의 셰이더와 자산을 유지했다. |
| [D19](frames/D19.jpg) | [검은 모래 지형 주행](http://127.0.0.1:5198/rendering/demos/?d=19) | 1로 자동 운전, WASD로 직접 운전한다. 두 물길을 지나 정지하고 E로 채집한다. 물가의 젖음과 타이어 흔적은 볼 수 있다. 차체와 바퀴는 기구학적 근사다. |
| [D20](frames/D20.jpg) | [산 위에서 항구 창고 안까지](http://127.0.0.1:5198/rendering/demos/?d=20) | 1로 자동 왕복한다. 수문을 피해 27번 창고에서 장갑판을 교환하고 산길로 돌아온다. 반복되는 숲과 건물의 윤곽, 수면에 빠진 선박·건물 반사가 두드러진다. |

## 렌더링을 비교하는 여섯 장면

| 화면 | 실행 | 비교할 조건 |
| --- | --- | --- |
| [D04](frames/D04.jpg) | [두 카메라의 하늘](http://127.0.0.1:5198/rendering/demos/?d=04) | 두 번째 뷰를 한 번 거절하고 복구 횟수, 양쪽 프레임 번호와 구름 갱신을 비교한다. |
| [D07](frames/D07.jpg) | [역광 철망과 회전 바퀴](http://127.0.0.1:5198/rendering/demos/?d=07) | 내부 배율, 컷, 시간축 복원을 바꾼다. 철망을 가렸다가 다시 드러내 잔상을 관찰한다. |
| [D02](frames/D02.jpg) | [타일 벽화와 젖은 바닥](http://127.0.0.1:5198/rendering/demos/?d=02) | 표시 타일을 비우고 젖음 값이 남는지 확인한다. 타일은 CPU에서 합쳐 게시한다. |
| [D09](frames/D09.jpg) | [소나기가 훑고 간 초지](http://127.0.0.1:5198/rendering/demos/?d=09) | 바람, 강수와 식생 밀도를 전환한다. 격자 수분과 발자국의 변화를 비교한다. |
| [D10](frames/D10.jpg) | [하중을 받는 부교](http://127.0.0.1:5198/rendering/demos/?d=10) | 과적과 일반 하중을 바꾼다. 파편을 감춰도 물리 상태가 유지되는지 확인한다. |
| [D16](frames/D16.jpg) | [장갑판 제작대](http://127.0.0.1:5198/rendering/demos/?d=16) | 윗면을 선택해 돌출·폭·도장을 바꾼다. CPU에서 다시 만든 메시와 색인 페이지를 센다. |

## 엔진 기능 시험 일곱 장면

아래 장면은 상호작용과 상태 보존을 확인한다. 단순한 형상을 유지하며 그래픽 품질 심사에서 분리했다.

| 화면 | 실행 | 검증 범위 |
| --- | --- | --- |
| [D03](frames/D03.jpg) | [섬과 다리](http://127.0.0.1:5198/rendering/demos/?d=03) | 셀 활성화, 카메라 이동, 상자 저장과 복귀 |
| [D11](frames/D11.jpg) | [계단을 오르는 운반인](http://127.0.0.1:5198/rendering/demos/?d=11) | 두 관절 역운동학으로 발 접촉 비교. 분리된 강체 부품 사용 |
| [D12](frames/D12.jpg) | [닫힌 수문의 순찰대](http://127.0.0.1:5198/rendering/demos/?d=12) | 수문·동료·장비 상태에 따른 경로 재평가 |
| [D14](frames/D14.jpg) | [물자 상점과 공간 안내판](http://127.0.0.1:5198/rendering/demos/?d=14) | 서로 다른 구매 입력과 중복 주문 |
| [D15](frames/D15.jpg) | [두 구조대의 재접속](http://127.0.0.1:5198/rendering/demos/?d=15) | 한 프로세스의 서버와 복제본 두 개에 지연·손실 주입 |
| [D17](frames/D17.jpg) | [돌의 두 판본](http://127.0.0.1:5198/rendering/demos/?d=17) | 메모리 내 패치 중단·충돌·복구 |
| [D18](frames/D18.jpg) | [빗속의 돌만 더 어둡게](http://127.0.0.1:5198/rendering/demos/?d=18) | 미리 작성한 편집 기록과 수동 선택 비교. 외부 AI 호출 없음 |

[형상과 제작](../../../../../examples/rendering/demos/studio/guide.ko.md) · [전시실](../../../../../examples/rendering/demos/reference/showcase.ko.md) · [지형과 물](../../../../../examples/rendering/demos/inlet/guide.ko.md) · [플레이 시험](../../../../../examples/rendering/demos/life/guide.ko.md) · [주행과 왕복](../../../../../examples/rendering/demos/expedition/guide.ko.md)

## 평가 방법과 결과

Chrome 159.0.8154.113의 [WebGPU Metal](checks/webgpu/D01.json)과 [WebGL 2 ANGLE Metal](checks/webgl2/D01.json)에서 각각 20개 장면을 열었다. 전자는 720p, 후자는 360p 설정으로 시작했다. 각 장면의 대표 조작 후 제출과 브라우저 오류를 검사했다. D13은 원래 게임의 도보 위치가 변하는지 확인했다. JPEG는 브라우저가 표시한 영역을 캡처해 크기가 내부 렌더 해상도와 다를 수 있다. 전후 사진은 1차 540p와 개선판 720p를 같은 표시 영역에 담았고 구도·장면·해상도도 함께 바꿨다. [전시실 재질 비교](compare.html)의 첫 항목만 같은 카메라와 해상도에서 재질 적용을 전환한다.

전시실의 [별도 CPU 경로 추적 실험](../../../../../examples/rendering/demos/reference/report.ko.md)에서 벽의 색을 바꿔도 직접광은 같았고 흰 구의 간접광 R/G는 붉은 벽 1.628, 회백색 벽 1.557이었다. 램버트 확산면과 면광원으로 한정했다. 실시간 반사의 정확도, 동적 GI의 수렴이나 누출의 합격 기준은 남아 있다.

### 완주와 재생

두 API 모두 D19에서는 두 수로와 채집 지점을 지나 능선에 돌아왔고 D20에서는 수문을 우회해 장갑판을 교환하고 산길에 복귀했다. 브라우저가 저장한 총 4,153프레임의 입력을 Node로 재생했다. 143개 기록 지점에서 계기 표시가 일치했고 시점·주시점의 좌표 차이는 최대 7.11 × 10⁻¹⁵ m였다. 브라우저와 Node 환경의 삼각함수 반올림 오차를 고려해 허용 범위는 10⁻⁹ m로 두었다. 사람의 조작 난이도와 화면 픽셀의 동일성은 시험하지 않았다.

| 경로 | WebGPU 입력 / 대조 지점 | WebGL 2 입력 / 대조 지점 | 진행 중 화면 |
| --- | --- | --- | --- |
| D19 | [654 / 23](trips/webgpu/D19.json) | [775 / 27](trips/webgl2/D19.json) | [물길 통과](trips/webgpu/D19-ford.jpg) |
| D20 | [1,164 / 40](trips/webgpu/D20.json) | [1,560 / 53](trips/webgl2/D20.json) | [27번 창고](trips/webgpu/D20-seal.jpg) |

### 720p 표시 간격

[측정 코드](../../../../../examples/rendering/demos/focus.mjs)는 브라우저에서 30프레임을 건너뛰고 120개의 연속된 requestAnimationFrame 시간 간격을 기록한다. 아래 값은 95번째 백분위수이며 단위는 ms다. 값이 작을수록 긴 멈춤이 짧다. GPU 명령 시간이나 화면에 실제로 나타난 시각은 측정하지 않았다. 각 조합은 한 번씩 순서대로 실행했다. 같은 장치에서 다시 측정해도 편차가 있을 수 있다.

| 장면 | WebGPU 채택 | WebGPU 매 프레임 대기점 | WebGL 2 기존 | WebGL 2 채택 |
| --- | ---: | ---: | ---: | ---: |
| D06 전시실 | 16.7 | 16.7 | 16.7 | 16.7 |
| D08 해질녘 | 50.0 | 83.3 | 133.3 | 66.7 |
| D08 능선 | 50.0 | 66.7 | 133.3 | 66.7 |
| D19 출발 | 50.0 | 50.0 | 83.3 | 33.3 |
| D20 출발 | 50.0 | 50.0 | 50.0 | 33.3 |

WebGL 2는 프레임별로 완료 신호를 걸고 세 번째 제출부터 가장 오래된 신호만 기다린다. WebGPU는 세 프레임 단위로 기다리는 기존 방식을 유지했다. D08 해질녘에서 120개 간격을 합산한 평균 처리율은 WebGPU 약 35.1 fps, WebGL 2 약 21.5 fps다. 빠른 이동과 60 fps 유지에는 추가 최적화가 필요하다. [WebGPU 채택](focus/webgpu/sunset.json) · [WebGPU 대안](schedule/webgpu-each/sunset.json) · [WebGL 2 기존](schedule/webgl2-batch/sunset.json) · [WebGL 2 채택](focus/webgl2/sunset.json)

### 재현

```sh
npm run test:graphics
npm --prefix examples/passage test
node_modules/.bin/tsc --noEmit -p examples/rendering/tsconfig.json
npm run build:graphics
node docs/features/graphics/v1/demos/check.mjs
```

[기록 재검사](check.mjs)는 저장한 40건의 장면 검사, 표시 간격, 전시실과 해질녘 PNG를 확인하고 D19·D20의 네 입력을 새 시뮬레이션에서 재생한다. 아래 명령은 서버가 실행 중일 때 브라우저로 다시 측정한다. 결과는 `artifacts/demo-qa` 아래에 남는다. 정적 빌드는 `artifacts/demos`를 HTTP로 제공하고 `DEMO_BASE`에 해당 서버의 `/rendering/demos/`까지 지정할 수 있다.

```sh
node examples/rendering/demos/verify.mjs webgpu '' 720
node examples/rendering/demos/verify.mjs webgl2 '' 360
node examples/rendering/demos/focus.mjs webgpu
node examples/rendering/demos/focus.mjs webgl2
node examples/rendering/demos/expedition/trips.mjs webgpu
node examples/rendering/demos/expedition/trips.mjs webgl2
```

이 기록은 시각 선호도 조사, 모든 장면의 포토리얼리즘 승인, 실제 기기 전반의 성능 보증을 포함하지 않는다. D13의 기존 대용량 오디오 번들에 대해 Vite가 청크 크기 경고를 출력한다.
