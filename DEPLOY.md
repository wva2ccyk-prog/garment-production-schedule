# 서버에 올리기

## 필요한 것

- 리눅스 서버 한 대(메모리 1GB 이상). [Docker Engine과 Compose](https://docs.docker.com/engine/install/)를 설치한다.
- 접속할 주소(도메인). 주소의 DNS A 레코드를 서버 IP로 맞춘다.
- 서버 방화벽에서 80, 443 포트를 연다. 4310은 열지 않는다.

서버를 고를 때는 공장(미얀마)과 본사(한국) 양쪽에서 잘 열리는지 먼저 확인한다.

## 처음 올리기

이 컴퓨터에서 폴더를 보낸다. `data` 폴더는 보내지 않는다.

```bash
rsync -a --exclude data --exclude .env ./ 사용자@서버:schedule/
```

서버에서 주소를 넣고 켠다.

```bash
cd schedule && cp .env.example .env && nano .env
```

```bash
docker compose up -d --build
```

첫 계정을 확인한다. 아이디는 `admin`이고 임시 비밀번호는 한 번만 나온다.

```bash
docker compose logs app | grep "첫 계정"
```

`https://주소`로 들어가 새 비밀번호를 정하고, `관리`에서 사람마다 계정을 만든다. 시험 계정(`input`, `plan`, `hq`)은 서버에서 쓸 수 없다.

처음 데이터는 폴더에 있는 `seed.local.json`이다. 이 파일이 없으면 공장, 반, 공휴일만 넣고 오더는 비운 채 시작한다. 이 컴퓨터에서 쓰던 내용을 가져가려면 본사 계정으로 `관리 → 지금 내려받기`를 누른 뒤, 그 파일로 아래 "백업으로 되돌리기"를 한다.

## 새 버전으로 바꾸기

폴더를 다시 보내고 서버에서 같은 명령을 실행한다. 데이터는 그대로 남는다. 데이터 구조가 바뀌는 버전이면 바꾸기 전 파일을 `/data/app.db.before-v번호`로 먼저 남긴다.

```bash
docker compose up -d --build
```

## 백업

- 매일 한 번 `/data/backup/app-날짜.db`에 저장하고 30개를 보관한다.
- 이 백업은 같은 서버 안에 있다. 서버가 통째로 고장 날 때를 대비해 본사 계정으로 `관리 → 지금 내려받기`를 정기적으로 눌러 회사 컴퓨터에도 둔다.

목록 보기:

```bash
docker compose exec app ls /data/backup
```

## 백업으로 되돌리기

내려받은 파일을 쓸 때만 먼저 서버 안으로 넣는다. 서버의 자동 백업과 이름이 겹치지 않게 다른 이름으로 넣고, 아래 되돌리기 명령의 파일 자리에 `/data/from-pc.db`를 쓴다.

```bash
docker compose cp app-2027-01-05.db app:/data/from-pc.db
```

프로그램을 끄고, 되돌리고, 다시 켠다. 되돌리기 전 파일은 `/data/app.db.replaced-시각`으로 남는다.

```bash
docker compose stop app
```

```bash
docker compose run --rm app node server.mjs restore /data/backup/app-2027-01-05.db
```

```bash
docker compose start app
```

## 문제가 생겼을 때

| 상황 | 할 일 |
|---|---|
| 본사 비밀번호를 모두 잊음 | `docker compose exec app node server.mjs reset-password admin` |
| 화면이 안 열림 | `docker compose ps`, `docker compose logs --tail 50` |
| 인증서 오류 | 주소가 서버 IP를 가리키는지, 80과 443이 열려 있는지 확인 |

`docker compose down -v`는 데이터까지 지운다. 쓰지 않는다.
