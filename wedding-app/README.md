# OWD · Our Wedding Day — 우리 둘의 원앱 (2차)

가계부 · 결혼 D-DAY · 결혼 자금 · **배드민턴 대회 기록** · **우리 게시판**을 한 앱에서. 폰 홈 화면에 앱처럼 설치되는 웹앱(PWA)입니다.

```
wedding-app/
  web/                  ← 앱 그 자체. 이 폴더만 올리면 배포 끝 (빌드 과정 없음)
    index.html, sw.js, manifest.webmanifest, icons/
    src/config.js       ← Supabase 주소·키를 넣는 곳 (비우면 체험 모드)
    src/lib/            ← 돈·날짜·저축 계산 (원 단위 정수, 한국 시간)
    src/data/           ← 체험 저장소 / Supabase 저장소
    src/ui/             ← 화면
  supabase/migrations/  ← DB 표·권한 SQL
  tests/                ← unit(계산·저장소), sql(권한), e2e(폰 두 대 시나리오)
  docs/  design/
```

## 1. 지금 바로 체험해 보기 (설치 없음)

```bash
cd wedding-app/web
python3 -m http.server 8000
```
브라우저에서 http://localhost:8000 → **예시 데이터로 체험하기**.
탭을 하나 더 열고 위쪽 띠의 **재민으로 바꾸기**를 누르면, 탭 두 개가 폰 두 대처럼 서로의 기록을 바로 봅니다.
체험 모드는 이 브라우저에만 저장돼요.

> `index.html` 을 더블클릭해서 열면 동작하지 않아요(브라우저 보안 규칙). 꼭 위처럼 주소로 여세요.

## 2. 둘이 진짜로 같이 쓰기 (Supabase 연결, 약 15분)

1. https://supabase.com 에서 무료 프로젝트를 만든다 (지역은 Seoul 추천).
2. 왼쪽 **SQL Editor** → `supabase/setup_all.sql` 내용을 통째로 붙여 넣고 **Run** (처음 한 번만).
   이 파일은 `supabase/migrations/` 의 0001~ 을 이어 붙인 것이에요. 나중에 새 migrations 파일이 생기면 그것만 실행하세요.
   migrations 를 고쳤다면 `python3 tools/make_setup.py` 로 다시 만드세요.
   스크린샷 자동 채우기는 기본이 **무료**(폰 안에서 Tesseract 글자 인식)라 따로 할 일이 없어요.
   (선택) 더 정확한 AI 읽기: Edge Functions → Secrets 에 `ANTHROPIC_API_KEY` 추가 → `supabase/functions/read-screenshot/index.ts` 를 이름 `read-screenshot` 으로 배포 → `config.js` 의 `screenshotAI` 를 `true` 로.
3. **Authentication → Sign In / Providers → Email** 이 켜져 있는지 확인.
   둘만 쓰는 앱이라 **Confirm email 을 끄면** 가입 즉시 로그인돼서 편해요. 켜 두면 메일의 확인 링크를 누른 뒤 로그인하면 됩니다.
4. **Project Settings → API** 에서 `Project URL` 과 `anon public` 키를 복사해 `web/src/config.js` 에 넣는다.
   ⚠️ `service_role` 키는 절대 넣지 마세요. 그 키는 모든 권한을 가진 관리자 키입니다.
5. 아래 3번 방법으로 배포한다.
6. 한 사람이 가입 → **우리 공간 만들기** → 초대 코드를 짝꿍에게 보냄. 짝꿍은 가입 → **초대 코드로 들어가기**.
   코드는 24시간 동안 한 번만 쓸 수 있어요. 공간에는 딱 두 사람만 들어올 수 있어요.

## 3. 배포 (정적 파일 호스팅이면 어디든)

`web/` 폴더만 올리면 됩니다. 폰 설치(PWA)는 https 주소에서만 되니 아래 중 하나를 쓰세요.

- **Netlify Drop**: https://app.netlify.com/drop 에 `web` 폴더를 끌어다 놓기 → 바로 주소가 생김
- **Cloudflare Pages / Vercel**: 저장소를 연결하고 출력 폴더를 `web` 으로, 빌드 명령은 비워 두기

파일을 고쳐 다시 배포할 때는 `web/sw.js` 맨 위 `VERSION` 숫자를 올려 주세요. 그래야 폰의 앱도 새 버전으로 바뀝니다.

## 4. 폰에 설치

- **아이폰**: Safari 로 주소 열기 → 공유 버튼 → **홈 화면에 추가**
- **안드로이드**: Chrome 으로 주소 열기 → ⋮ → **앱 설치** 또는 **홈 화면에 추가**

## 5. 백업

두 사람의 기록은 Supabase 에 있어요. 한 달에 한 번쯤 **Table Editor** 에서 `transactions`, `savings_entries`, `savings_goal`, `couples` 를 CSV 로 내려받아 두면 안전합니다.
Supabase 요금제별 자동 백업 범위는 Supabase 요금 안내에서 확인해 주세요.

## 6. 검사 돌리기

```bash
node --test tests/unit/*.test.mjs                         # 돈·날짜·저축·점수·대회 통계, 저장소 규칙 (42개)
PGHOST=... PGPORT=... PGUSER=postgres tests/sql/run.sh    # 로컬 Postgres 16 에서 권한·참가비 연동 85개 검사
python3 tests/e2e/couple_flow.py                          # 1차: 탭 두 개 = 폰 두 대 (40개)
python3 tests/e2e/owd_flow.py                             # 2차: 게시판·공지·대회·참가비 연동 (33개)
node --test tests/ocr/ocr-read.test.mjs                   # 무료 스크린샷 읽기 (실제 스크린샷 2장, tesseract 필요)
```

## 지켜야 할 규칙 (고칠 때도 유지)

- 금액은 **원 단위 정수**. 소수·문자열로 계산하지 않는다 (`src/lib/money.js`).
- "오늘"은 **한국 시간** 기준 (`src/lib/dates.js` 의 `today()`). 폰이 해외 시간대여도 D-DAY 가 같다.
- 고칠 때는 **version 이 같을 때만** 저장. 아니면 "짝꿍이 먼저 고쳤어요" 안내.
- 지우기는 `deleted_at` 표시만. 되돌리기 가능.
- 화면에 넣는 사용자 글자는 모두 `esc()` 를 거친다.
- 대회는 `save_tournament()` 하나로만 저장 → 대회 · 종목 · 가계부 참가비가 한꺼번에 저장되거나 하나도 안 됨.

## 실제 앱 주소

GitHub Pages: https://kimmy-628.github.io/owd-our-wedding-day/ — `main` 에 올라오면 자동으로 새 버전이 올라가요 (`.github/workflows/pages.yml`).
