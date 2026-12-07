# 운영 보드

고객사 운영 업무판 + 고객사별 상세판.

- 화면: 이 저장소(GitHub Pages). **데이터는 여기에 없다.**
- 데이터: 회사 구글 계정 시트 「운영 보드 데이터」에 붙은 Apps Script 웹앱(`backend/`). 구글 로그인 → 시트 「허용 명단」에 있는 계정만 읽고 쓴다.
- 세션(Claude) 갱신: `python tools/board.py ...` (키는 `private/`, 저장소에 안 올라감).
- 이 PC 시험: `python tools/dev.py <데이터 폴더>` → http://localhost:4190
