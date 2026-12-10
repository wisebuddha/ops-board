# 운영 보드

용석님 담당 고객사만 보는 업무판 + 고객사별 상세판. 화면: https://wisebuddha.github.io/ops-board/

- 화면: 이 저장소(GitHub Pages, 공개). **데이터 · 요금 · 체크리스트는 여기에 없다** — 화면 코드에 넣지 않는다.
- 데이터: 회사 구글 계정 시트 「운영 보드 데이터」에 붙은 Apps Script 웹앱(`backend/`). 구글 로그인 → 시트 「허용 명단」에 있는 계정만 읽고 쓴다. 뒷단을 고치면 `clasp push` 후 새 버전 배포(yongseok.lee@ 로그인).
- 세션(Claude) 읽기 · 쓰기: `python tools/board.py ...` (키는 `private/`, 저장소에 안 올라감).
- 이 PC 시험: `python tools/dev.py <데이터 폴더>` → http://localhost:4190 (쓰기는 메모리에만).

## 화면

- **내 할 일**(맨 위): 담당 고객사에서 공이 「나」인 열린 일, 마감 순. 줄마다 「내 일 맞음 / 아님 / 모르겠음」을 한 번 눌러 확정한다. 확정 전에는 「확인 필요」. 「아님」은 맨 아래 접힌 칸으로 빠지고, 공이 남이어도 「맞음」을 누르면 내 할 일에 들어온다.
- **고객사 단계**: 세 칸 — 1 제로톡 이관 및 데이터 검토 · 2 데이터 검토 이후 대기 · 3 계약 후 질문지 생성. 카드에 다음 할 일 · 고객 약속일 · 막힌 것. 카드 오른쪽 위에서 단계를 바꾸고, 카드를 누르면 상세판.
- **연동 준비**(12/10~, 보기만): 연동 준비 페이지 숫자를 운영 보드 뒷단이 대신 받아 온다(op `ob`, 30초 캐시, 저장 안 함). 고객사 문서 `ob.id`(연동 준비 고객사 id)로 짝짓는다. 카드에 한 줄(받음 · 확인 대기 · 다시 요청 · 질문 답), 상세판에 「연동 준비」 칸(숫자 · 계약 후 계정 · 연동 준비 화면 열기 · 고객사 링크 복사 · 짝 잇기/끊기), 내 할 일 맨 위에 계산 줄(「고객이 보낸 것 확인 N건」 · 「다시 요청 N건 기다림」). 연동 준비 주소 · 내부 키는 뒷단 스크립트 속성에만 있다(`backend/Code.js` 의 `obSetup` 위 설명).
- **담당 아님 고객사**: 맨 아래 접힘. 지우지 않고 숨겨 둔 곳. 여기서 「담당으로」 단계를 고르면 위로 올라온다.

## 데이터 모양

- `customers/<id>`: name · ord · **stage**(1·2·3 = 담당, 없으면 담당 아님) · **ob**(`{id}` 연동 준비 고객사 짝) · flag · co · brands · entity · noname · client · talk · ours · svc · cond · sched · recv · notes · dec · lines · links · log · chk
- `tasks/<id>`: cust · title · owner · due · pr · status · doneAt · note · created · **mine**(y 맞음 · n 아님 · u 모르겠음, 없으면 확인 필요) · mineAt
- `meta/info.asOf`, `meta/playbook`(단계별 체크리스트)
- 쓰기: `python tools/board.py write ops.json` — ifVersion 필수, update 는 깊은 합치기(배열은 통째로 바뀜).

**판에서 용석님이 누른 값이 정본이다.** `stage` · `ob` · `mine` · `mineAt` 은 최신화가 절대 쓰지 않는다(`apply_refresh.py` 가 빼 버림). 그밖의 칸도 기준 dump 뒤 판에서 고친 문서는 통째로 건너뛴다.

## 「최신화해줘」 한 마디로 도는 순서

세션은 아래를 차례로 한다. 판에 쓰는 건 7번 하나뿐이다.

1. **기준 내려받기(백업 겸)** — `python tools/board.py dump private/now` (이전 것은 `private/bak/<날짜>` 로 옮겨 둔다). `meta/info.asOf` 를 보고 기준 시각을 정한다.
2. **담당 확인** — `private/now/customers.json` 에서 `stage` 가 1·2·3 인 곳만 읽는다(지금 7곳). 다른 고객사는 손대지 않는다.
3. **일꾼 띄우기** — 담당 고객사를 2~3곳씩 묶어 일꾼(서브에이전트)에게 `private/refresh_brief.md` 를 그대로 주고, 맨 위에 기준 시각 · 지금 시각 · 맡은 id · 출력 폴더(스크래치)를 붙인다. 일꾼은 슬랙 · 카톡 S3 · 세션 기록을 **읽기만** 해서 `out_<묶음>.json` 을 낸다.
4. **검사(안 씀)** — `python tools/apply_refresh.py private/now <출력 폴더>/out_*.json`. 담당 아님 · 판에서 고친 문서 · 판 전용 칸(stage · mine)은 알아서 빠진다. 「문제」가 있으면 해당 out 을 고치거나 버린다.
5. **용석님께 요약** — 고객사별로 바뀌는 것 한두 줄, 새 할 일, 「단계 바꿀 만함」 제안(evidence 에 적힌 것)을 보여 준다. 단계는 용석님이 판에서 바꾼다.
6. **OK 받기** — 용석님이 「넣어」라고 하면 다음으로.
7. **넣기** — 같은 명령에 `--go`. 그 뒤 `meta/info` 의 asOf 를 지금 시각으로 고친다(`board.py write`, ifVersion 맞춰).

## 배포

- 화면: `main` 에 push → GitHub Pages 가 자동으로 바뀐다.
- 뒷단(`backend/`)을 바꿨을 때만: `cd backend && clasp push` → `clasp deploy -i <배포 ID>` (가끔 `clasp login` 재로그인 필요).
