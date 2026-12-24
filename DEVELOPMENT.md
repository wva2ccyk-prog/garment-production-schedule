# 개발 지도

코드를 고치기 전에 읽는 문서다. 쓰는 법은 [README.md](README.md), 서버에 올리는 법은 [DEPLOY.md](DEPLOY.md)에 있다.

## 한눈에 보기

```
브라우저  public/app.js ──저장(POST /api/이름)──▶ server.mjs ──▶ data/app.db (SQLite)
             ▲    │                                  │
             │    └─ public/schedule.js ◀── 함께 씀 ─┘
             └────── "바뀌었음" 알림 (GET /api/events) → GET /api/state 다시 받기
```

- 서버는 **입력한 값만** 저장한다. 완료일, 밀린 날짜, 출고 가능일은 저장하지 않고 화면이 `schedule.js`로 매번 계산한다.
- 저장이 성공하면 열려 있는 모든 화면에 알림이 가고, 각 화면이 전체 상태를 다시 받는다.
- 설치할 패키지와 빌드 과정이 없다. Node.js 24 이상의 기본 기능만 쓴다.

## 어디를 고치나

| 하려는 일 | 고칠 곳 |
|---|---|
| 기준값의 처음 숫자, 새 기준 | `schedule.js`의 `STD` |
| 완료일 계산, 상승 속도 | `schedule.js`의 `planLine`, `impliedPeak`, `CURVE` |
| 출고 가능일, 늦음 판단 | `schedule.js`의 `planOrder`, `afterDays` |
| 자재 권장일과 최소 여유 | `schedule.js`의 `prepOf` |
| 근무시간 규칙 | `schedule.js`의 `hoursOn` |
| 저장 기능과 권한 | `server.mjs`의 `createApp` 안 `api` 객체 |
| 로그인, 쿠키, 보안 머리글 | `server.mjs`의 `http.createServer` 부분 |
| 백업, 되돌리기, 데이터 구조 업데이트 | `server.mjs`의 `backupDaily`, `restoreDb`, `openDb` |
| 켤 때 하는 일, 명령줄 명령 | `server.mjs`의 `import.meta.main` 부분 |
| 영어 문구 | `en.js` |

화면은 `app.js`에 함수 하나씩 있다.

| 화면 | 함수 |
|---|---|
| 일정 보드, 끌어서 옮기기, 옆 창 | `board`, `drag`, `side` |
| 받을 수 있나 보기 | `tryForm` |
| 생산량 입력 | `entry` |
| 자재 준비 | `prep`, `prepBox` |
| 오더, 출고 기록 | `orders`, `orderForm`, `shipForm` |
| 근무시간 | `dayForm` |
| 기준, 변경 기록, 관리 | `std`, `log`, `manage` |
| 로그인, 새 비밀번호 | `login`, `mustChange`, `passwordForm` |

## 데이터

| 표 | 내용 |
|---|---|
| `factory`, `line` | 공장과 반 |
| `app_user`, `session` | 계정과 로그인 |
| `style_order`, `delivery`, `ship` | 오더, 차수별 납기, 출고 기록 |
| `block`, `block_item` | 보드의 막대와 그 안의 오더별 수량 |
| `output` | 막대의 하루 생산량과 적은 이유 |
| `prep` | 원단, 부자재, 재단 같은 준비 항목 |
| `work_day`, `line_day` | 기준과 다른 근무시간 (공장 전체, 반별) |
| `standard` | 공장이 바꾼 기준값 |
| `change_log` | 누가 언제 무엇을 바꿨는지 |

자세한 칸은 `schema.sql`에 있다.

## 지켜야 할 규칙

1. **권한은 서버에서 막는다.** 화면에서 단추를 숨기는 것만으로는 부족하다. 새 저장 기능에는 `canPlan`이나 `manage`, 그리고 `lineOf`나 `inFactory`를 넣는다. `PLAN`과 `HQ`는 할 수 있는 일이 같고 대상 공장만 다르다. 예외는 본사 계정 만들기와 백업 내려받기다.
2. **동시 수정은 덮어쓰지 않는다.** 일정은 반의 `plan_version`(`claim`), 오더·생산량·준비는 `version`, 기준은 이전 값으로 확인하고 다르면 409를 보낸다. 근무시간, 이유, 메모는 나중 값이 남는다.
3. **모든 변경은 기록한다.** `log(…, M('문구 {0}', 값), 전, 후)`를 부른다.
4. **문구는 한국어 원문이 열쇠다.** 화면은 `tr('…')`, HTML 안에서는 `th('…')`, 서버는 `need(…, '…')`나 `M('…')`로 쓰고 `en.js`에 영어를 넣는다. 빠뜨리면 시험이 실패한다.
5. **사용자가 넣은 글은 `esc()`나 `th()`를 거쳐** HTML에 넣는다.
6. **날짜는 `YYYY-MM-DD` 글자다.** 오늘은 공장의 `time_zone`으로 정한다.
7. **실제 회사 자료는 저장소에 올리지 않는다.** `seed.local.json`, `data/`, `.env`는 `.gitignore`가 막는다. 시험과 예시에는 지어낸 값만 쓴다.

## 자주 하는 작업

**저장 기능 추가**: `api`에 `이름(u, 데이터)` 함수를 넣으면 `POST /api/이름`이 된다. 한 요청이 한 트랜잭션이라 중간에 실패하면 모두 취소된다. 읽기 기능이면 `reads`에도 이름을 넣는다. 화면에서는 `save('이름', 데이터)`로 부른다.

**화면 파일 추가**: `server.mjs`의 `files`에 등록해야 열린다.

**데이터 구조 바꾸기**: `schema.sql`을 고치고, 이미 쓰던 파일을 바꾸는 SQL을 `MIGRATIONS` 끝에 하나 더한다. 이미 있는 항목은 고치지 않는다. 두 곳의 결과가 같아야 한다. 바꾸기 전 파일은 자동으로 복사된다.

## 확인

```bash
node --test test.mjs
```

시험은 `seed.json`과 2026년 12월 24일을 기준으로 돈다. `seed.json`의 숫자를 바꾸면 시험도 함께 고쳐야 한다. 화면의 끌기와 배치는 자동 시험에 없으므로 브라우저에서 두 언어와 휴대폰 너비(375px)로 직접 본다.

Docker, HTTPS(Caddy) 구성은 작성만 했고 아직 실제로 돌려 보지 않았다.
