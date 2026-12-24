# 봉제공장 생산 일정

봉제공장과 본사가 엑셀 파일을 주고받는 대신 같은 화면에서 생산 일정을 함께 짜는 웹 프로그램입니다. 화면은 한국어와 영어로 볼 수 있습니다.

*A production schedule for garment factories: the factory and head office plan lines, enter daily output, and track materials and shipments on one shared screen. Korean and English UI. Needs only Node.js, with no packages to install.*

- 반별 일정을 끌어서 옮기고, 놓기 전에 완료일과 늦어지는 출고를 미리 봅니다.
- 하루 생산량만 넣으면 완료일과 출고 가능일이 다시 계산됩니다.
- 원단, 부자재, 재단이 언제까지 되어야 하는지 거꾸로 계산합니다.
- 새 오더를 받을 수 있는지 저장하지 않고 시험해 봅니다.
- 공장을 여러 개 추가하고, 본사는 총괄 화면에서 늦는 출고와 비는 반을 한눈에 봅니다. 한 오더를 여러 공장이 나눠 만들 수도 있습니다.
- 엑셀에서 오더 여러 줄을 복사해 붙이면 한 번에 등록합니다.
- 확정 전 오더로 자리를 잡아 두고, 처음 계획보다 며칠 밀렸는지 보고, 외주 보낸 일도 같은 보드에서 봅니다.
- 공장과 본사는 권한이 같고, 누가 무엇을 바꿨는지 모두 남습니다.

## 실행

Node.js 24 이상만 있으면 됩니다.

```bash
node server.mjs
```

브라우저에서 http://localhost:4310 을 엽니다. 들어 있는 오더, 바이어, 생산량은 **모두 지어낸 예시**이고 2026년 12월 24일을 기준으로 만들었습니다.

시험 계정은 이 컴퓨터에서만 되고, 서버에서는 자동으로 막힙니다.

| 역할 | 아이디 | 비밀번호 |
|---|---|---|
| 공장 입력 | input | input-test |
| 공장 일정 담당 | plan | plan-test |
| 공장 2(베트남) 일정 담당 | plan-vn | plan-vn-test |
| 한국 본사 | hq | hq-test |

처음 실행하면 `data/app.db`를 만듭니다. 처음 상태로 되돌리려면 서버를 끄고 `data` 폴더를 다른 곳으로 옮긴 뒤 다시 실행합니다.

## 회사 데이터로 시작하기

`seed.json`과 같은 모양으로 `seed.local.json`을 만들면 예시 대신 그 파일로 시작합니다. 이 파일과 `data/`, `.env`는 저장소에 올라가지 않도록 막아 두었습니다.

## 서버에 올리기

[DEPLOY.md](DEPLOY.md)를 봅니다. 시험은 `node --test test.mjs`로 돌립니다.

환경 변수: `PORT`, `HOST`, `DB`, `BACKUP_DIR`, `NODE_ENV=production`(시험 계정 차단, 보안 쿠키, 매일 백업)

## 고치기

코드 구조, 지켜야 할 규칙, 자주 하는 작업은 [DEVELOPMENT.md](DEVELOPMENT.md)에 있습니다.

## 파일

| 파일 | 역할 |
|---|---|
| `public/schedule.js` | 기준값(`STD`)과 완료일, 자재, 출고 가능일 계산. 서버와 화면이 함께 쓴다 |
| `public/country.js` | 나라별 휴일과 처음 기준값 (미얀마, 베트남) |
| `public/paste.js` | 엑셀에서 붙여 넣은 표를 오더로 읽기 |
| `server.mjs` | 로그인, 계정, 권한, 저장, 변경 기록, 실시간 갱신, 백업 |
| `schema.sql` | 데이터 구조 |
| `public/app.js`, `public/style.css` | 화면 |
| `public/lang.js`, `public/en.js` | 언어 바꾸기와 영어 문구. 새 문구는 코드에 한국어로 `tr('…')`(HTML 안에서는 `th('…')`)로 쓰고 `en.js`에 영어를 넣는다. 빠뜨리면 시험이 실패한다 |
| `seed.json` | 예시 데이터 |
| `Dockerfile`, `compose.yaml`, `caddy/`, `.env.example` | 서버 배포 |

기준값의 처음 숫자는 공장 한 곳의 1년치 기록과 업계 자료에서 나온 것입니다. 다른 공장에서는 `기준` 화면에서 바꿔 쓰세요.
