-- 봉제 라인 일정 + 일생산량. SQLite 파일 하나로 운영한다.
CREATE TABLE factory (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, name_en TEXT, -- 영어 화면에 보일 이름
  time_zone TEXT NOT NULL,                      -- 생산일은 공장 현지 날짜
  country TEXT NOT NULL DEFAULT 'MM',           -- 처음 기준값과 휴일. public/country.js의 이름
  closed_on TEXT                                -- 운영을 끝낸 날. 기록은 남고 계정은 들어올 수 없다
) STRICT;
-- INPUT: 공장 입력 / PLAN: 공장 일정 담당 / HQ: 본사. PLAN과 HQ는 할 수 있는 일이 같고 대상 공장만 다르다.
CREATE TABLE app_user (
  id INTEGER PRIMARY KEY, login TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password TEXT NOT NULL,
  role TEXT NOT NULL, factory_id INTEGER REFERENCES factory(id),
  disabled INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0,1)),
  must_change INTEGER NOT NULL DEFAULT 0 CHECK (must_change IN (0,1)), -- 임시 비밀번호라 처음 들어올 때 바꿔야 함
  CHECK ((role IN ('INPUT','PLAN') AND factory_id IS NOT NULL) OR (role = 'HQ' AND factory_id IS NULL))
) STRICT;
CREATE TABLE session (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES app_user(id), expires_at INTEGER NOT NULL) STRICT;
CREATE TABLE line (
  id INTEGER PRIMARY KEY, factory_id INTEGER NOT NULL REFERENCES factory(id), name TEXT NOT NULL,
  sort_order INTEGER NOT NULL, closed_on TEXT,
  outside INTEGER NOT NULL DEFAULT 0 CHECK (outside IN (0,1)), -- 외주. 하루 생산량 대신 보낸 날, 받을 날, 받은 수량만 적는다
  plan_version INTEGER NOT NULL DEFAULT 1       -- 이 반의 일정이 저장될 때마다 증가. 동시 수정 확인용
) STRICT;
-- 공장과 본사가 함께 쓰는 오더 목록. 공장은 맡은 공장이 자기이거나 자기 반에 배정된 오더만 본다
CREATE TABLE style_order (
  id INTEGER PRIMARY KEY, file_no TEXT, style_no TEXT NOT NULL, buyer TEXT, qty INTEGER CHECK (qty > 0), memo TEXT,
  wash INTEGER NOT NULL DEFAULT 0 CHECK (wash IN (0,1)), -- 워싱 있음
  after_days INTEGER CHECK (after_days >= 0),   -- 봉제 뒤 출고까지 필요한 날. 비우면 기준값으로 계산
  version INTEGER NOT NULL DEFAULT 1,
  tentative INTEGER NOT NULL DEFAULT 0 CHECK (tentative IN (0,1)), -- 확정 전. 자리만 잡아 둔 오더
  factory_id INTEGER REFERENCES factory(id),    -- 맡은 공장. 비어 있으면 아직 안 정함(본사만 보임)
  UNIQUE (file_no, style_no)
) STRICT;
CREATE TABLE delivery (
  order_id INTEGER NOT NULL REFERENCES style_order(id), seq INTEGER NOT NULL, qty INTEGER CHECK (qty > 0),
  exf TEXT, etd TEXT, due TEXT, PRIMARY KEY (order_id, seq)
) STRICT;
CREATE TABLE ship (
  id INTEGER PRIMARY KEY, order_id INTEGER NOT NULL REFERENCES style_order(id), ship_date TEXT NOT NULL, qty INTEGER NOT NULL CHECK (qty > 0)
) STRICT;
-- 봉제 전에 끝나야 하는 준비. 원단, 부자재, 재단이 기본이고 이름은 자유롭게 추가한다.
CREATE TABLE prep (
  order_id INTEGER NOT NULL REFERENCES style_order(id), name TEXT NOT NULL, due TEXT, done_on TEXT,
  version INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (order_id, name), CHECK (due IS NOT NULL OR done_on IS NOT NULL)
) STRICT;
-- 보드의 막대. 완료일과 밀린 시작일은 저장하지 않고 public/schedule.js가 계산한다.
CREATE TABLE block (
  id INTEGER PRIMARY KEY, line_id INTEGER NOT NULL REFERENCES line(id), start_date TEXT NOT NULL,
  peak INTEGER CHECK (peak > 0),                -- 하루 최고 생산량. 비우면 과거 실적으로 추정
  opening INTEGER NOT NULL DEFAULT 0, memo TEXT, source_text TEXT,
  back_on TEXT,                                 -- 외주에서 받기로 한 날
  base_start TEXT, base_end TEXT                -- 처음 계획. 배정할 때 계산한 시작일과 완료일
) STRICT;
CREATE TABLE block_item (
  block_id INTEGER NOT NULL REFERENCES block(id) ON DELETE CASCADE, pos INTEGER NOT NULL,
  order_id INTEGER NOT NULL REFERENCES style_order(id), qty INTEGER NOT NULL CHECK (qty > 0), PRIMARY KEY (block_id, pos)
) STRICT;
CREATE TABLE output (
  block_id INTEGER NOT NULL REFERENCES block(id), work_date TEXT NOT NULL, qty INTEGER NOT NULL CHECK (qty >= 0),
  reason TEXT,                                  -- 예상보다 크게 적었던 이유
  version INTEGER NOT NULL DEFAULT 1, PRIMARY KEY (block_id, work_date)
) STRICT;
-- 기준 근무시간과 다른 날과 공휴일만 기록. line_day는 그 반만 다를 때 쓴다
CREATE TABLE work_day (
  factory_id INTEGER NOT NULL REFERENCES factory(id), work_date TEXT NOT NULL, hours REAL NOT NULL CHECK (hours BETWEEN 0 AND 24), name TEXT,
  PRIMARY KEY (factory_id, work_date)
) STRICT;
CREATE TABLE line_day (
  line_id INTEGER NOT NULL REFERENCES line(id), work_date TEXT NOT NULL, hours REAL NOT NULL CHECK (hours BETWEEN 0 AND 24),
  PRIMARY KEY (line_id, work_date)
) STRICT;
-- 공장이 바꾼 기준값. 기본값과 근거는 public/schedule.js의 STD에 있다
CREATE TABLE standard (factory_id INTEGER NOT NULL REFERENCES factory(id), key TEXT NOT NULL, value REAL NOT NULL, PRIMARY KEY (factory_id, key)) STRICT;
CREATE TABLE change_log (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, user_id INTEGER NOT NULL REFERENCES app_user(id),
  factory_id INTEGER REFERENCES factory(id),
  message TEXT NOT NULL, -- {t: 원문, a: 값}. 화면이 보는 사람의 언어로 바꿔 보여 준다
  before_data TEXT, after_data TEXT
) STRICT;
