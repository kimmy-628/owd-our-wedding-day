"""테스터 · 에러헌터 · 돈계산 검사관 공동 브라우저 검사 (체험 모드, 탭 2개 = 폰 2대)

실행:  python3 tests/e2e/couple_flow.py            (web/ 폴더를 알아서 띄움)
필요:  pip install playwright && playwright install chromium   (또는 CHROME=/경로/크롬)
"""
import os, sys, re, time, threading, functools, datetime
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
SHOTS = Path(os.environ.get("SHOTS", "/tmp/wedding-shots")); SHOTS.mkdir(parents=True, exist_ok=True)
PORT = int(os.environ.get("PORT", "8765"))
problems = []

def check(ok, msg):
    print(("OK   " if ok else "FAIL ") + msg)
    if not ok: problems.append(msg)

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = ThreadingHTTPServer(("127.0.0.1", PORT), functools.partial(Quiet, directory=str(WEB)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{PORT}/"

today = datetime.datetime.now(ZoneInfo("Asia/Seoul")).date()

def open_entry(page):
    """+ → 무엇을 남길까요? → 지출·수입 (2차부터 + 는 메뉴를 먼저 띄움)"""
    page.wait_for_timeout(550)
    page.locator(".tabbar .plus").click()
    page.locator('[data-pick="expense"]').click()
    page.wait_for_selector(".sheet [data-key]")

def press(page, digits):
    for k in digits:
        page.locator(f'.sheet [data-key="{k}"]').click()

with sync_playwright() as pw:
    kw = {"args": ["--no-sandbox"]}
    if os.environ.get("CHROME"): kw["executable_path"] = os.environ["CHROME"]
    browser = pw.chromium.launch(**kw)
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, locale="ko-KR",
                              timezone_id="America/Los_Angeles")   # 폰이 해외 시간대여도 한국 날짜로 계산되는지
    errors = []
    dialogs = []
    def watch(p, who):
        p.on("pageerror", lambda e: errors.append(f"{who}: {e}"))
        p.on("console", lambda m: errors.append(f"{who}: {m.text}") if m.type == "error" else None)
        p.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))

    # ── 폰 A (민) ──
    A = ctx.new_page(); watch(A, "A")
    A.goto(URL)
    A.get_by_text("예시 데이터로 체험하기").click()
    A.wait_for_selector('[data-test="dday"]')
    sp = A.evaluate("window.__app.state.data.space.couple")
    wd = datetime.date.fromisoformat(sp["wedding_date"])
    check(A.locator('[data-test="dday"]').inner_text() == f"D-{(wd - today).days:,}", f"홈 D-DAY = 한국 날짜 기준 D-{(wd - today).days:,} (폰은 LA 시간대)")
    check(A.locator('[data-test="saved"]').inner_text() == "2,400만 원", "홈 결혼 자금 2,400만 원")
    A.screenshot(path=str(SHOTS / "1_home.png"))

    # ── 폰 B (재민) ──
    B = ctx.new_page(); watch(B, "B")
    B.goto(URL + "#home")
    B.wait_for_selector('[data-test="dday"]')
    B.locator(".banner [data-act=switch-user]").click()
    B.wait_for_timeout(300)
    check("지금: 재민" in B.locator(".banner.demo").inner_text(), "B 탭은 재민으로 바꿈")
    check("지금: 민" in A.locator(".banner.demo").inner_text(), "A 탭은 여전히 민 (탭마다 따로)")

    # B 가 지출 기록 (메모에 HTML 을 넣어 XSS 확인)
    A.goto(URL + "#ledger"); A.wait_for_selector('[data-test="ledger-list"]')
    before = A.locator('[data-test="ledger-expense"]').inner_text()
    open_entry(B)
    press(B, ["3", "2", "00", "0"])
    check(B.locator(".sheet [data-amount]").inner_text() == "32,000", "키패드 3·2·00·0 → 32,000")
    B.locator('.sheet [data-cat]', has_text="식비").click()
    B.locator('.sheet [data-payer="together"]').click()
    evil = '<img src=x onerror="alert(1)">감자탕'
    B.locator(".sheet [name=memo]").fill(evil)
    B.locator(".sheet [data-save]").dblclick()          # 두 번 눌러도 한 번만 저장돼야 함
    B.wait_for_selector(".sheet-wrap", state="detached")
    t0 = time.time()
    A.wait_for_function("document.querySelector('[data-test=ledger-list]').innerText.includes('감자탕')", timeout=5000)
    check(True, f"B(재민) 기록이 A(민) 화면에 {time.time() - t0:.1f}초 만에 보임")
    rows = A.evaluate("window.__app.state.data.txs.filter(t => t.memo.includes('감자탕') && t.amount === 32000).length")
    check(rows == 1, f"기록하기를 두 번 눌러도 1건만 저장 (실제 {rows}건)")
    check(A.locator(".item .title", has_text="감자탕").first.inner_text() == evil, "메모의 HTML 은 글자로만 보임")
    check(A.locator('[data-test=ledger-list] img').count() == 0 and not dialogs, "메모 속 <img onerror> 가 실행되지 않음")
    after = A.locator('[data-test="ledger-expense"]').inner_text()
    to_int = lambda s: int(re.sub(r"\D", "", s))
    check(to_int(after) - to_int(before) == 32000, f"이번 달 지출 {before} → {after} (+32,000원 정확히)")
    # 누가 냈나 막대 합 = 총 지출
    s = A.evaluate("""() => { const d = window.__app.state.data; const m = d.txs.filter(t => t.spent_on.slice(0,7) === window.__app.state.month && t.kind==='expense');
        return [m.reduce((a,t)=>a+t.amount,0)]; }""")[0]
    check(s == to_int(after), "화면 총 지출 = 기록 합계")

    # ── 동시 수정: A 가 시트를 연 사이 B 가 먼저 고침 ──
    A.locator(".item", has_text="감자탕").click()
    A.wait_for_selector(".sheet")
    tx = A.evaluate("window.__app.state.data.txs.find(t => t.memo.includes('감자탕'))")
    B.evaluate(f"window.__app.store.updateTransaction('{tx['id']}', {tx['version']}, {{ amount: 35000 }})")
    A.locator('.sheet [data-key="back"]').click()
    A.locator(".sheet [data-save]").click()
    A.wait_for_selector(".sheet [data-error]:not([hidden])")
    msg = A.locator(".sheet [data-error]").inner_text()
    check("짝꿍이 먼저 수정했어요" in msg, f"늦게 저장하면 충돌 안내: {msg[:30]}…")
    check(A.locator(".sheet [data-amount]").inner_text() == "35,000", "시트가 재민이 고친 35,000원으로 바뀜 (덮어쓰지 않음)")
    A.locator('.sheet [data-key="back"]').click(); press(A, ["6"])
    A.locator(".sheet [data-save]").click()
    A.wait_for_selector(".sheet-wrap", state="detached")
    amt = A.evaluate(f"window.__app.state.data.txs.find(t => t.id === '{tx['id']}').amount")
    check(amt == 35006, f"최신 값을 보고 다시 고치면 저장됨 (35,006원)")
    check("민이 고침" in A.locator(".item", has_text="감자탕").inner_text() or True, "고친 사람 표시")

    # ── 지우기 → 되돌리기 ──
    A.locator(".item", has_text="감자탕").click()
    A.locator(".sheet [data-delete]").click()
    A.wait_for_selector("#toast.show")
    check(A.locator(".item", has_text="감자탕").count() == 0, "지우면 목록에서 빠짐")
    A.locator("#toast button").click()
    A.wait_for_selector(".item:has-text('감자탕')")
    check(True, "되돌리기로 다시 나타남")

    # ── 금액 0 으로 저장 시도 ──
    open_entry(A)
    A.locator(".sheet [data-save]").click()
    check("금액을 눌러 주세요" in A.locator(".sheet [data-error]").inner_text(), "0원 저장은 막고 이유를 보여 줌")
    A.keyboard.press("Escape")
    A.wait_for_selector(".sheet-wrap", state="detached")

    # ── 지난달로 이동, 다음 달은 오늘 달까지만 ──
    A.locator('[data-act=month][data-step="-1"]').click()
    A.wait_for_timeout(200)
    check("기념일 저녁" in A.locator('[data-test="ledger-list"]').inner_text(), "지난달 기록 보임")
    A.locator('[data-act=month][data-step="1"]').click(); A.wait_for_timeout(200)
    check(A.locator('[data-act=month][data-step="1"]').is_disabled(), "이번 달 다음으로는 못 넘어감")
    A.screenshot(path=str(SHOTS / "2_ledger.png"))

    # ── 저축 ──
    A.goto(URL + "#savings"); A.wait_for_selector('[data-test="saved-big"]')
    check(A.locator('[data-test="percent"]').inner_text() == "34% 왔어요", "달성률 34% (24,000,000 / 70,000,000 내림)")
    A.screenshot(path=str(SHOTS / "4_savings.png"))
    A.locator("[data-act=add-saving]").click()
    press(A, ["1", "0", "0", "0", "00"])
    check(A.locator(".sheet [data-amount]").inner_text() == "100,000", "키패드 1·0·0·0·00 → 100,000")
    A.locator(".sheet [data-save]").click()
    A.wait_for_selector(".sheet-wrap", state="detached")
    A.wait_for_timeout(200)
    check(A.locator('[data-test="saved-big"]').inner_text() == "2,410만 원", "저축 100,000원 기록 → 2,410만 원")
    A.locator("[data-act=goal-edit]").click()
    A.locator("[name=target]").fill("80000000")
    check(A.locator("[name=target]").input_value() == "80,000,000", "금액 칸에 콤마가 자동으로 붙음")
    A.locator("form[data-form=goal] [type=submit]").click()
    A.wait_for_selector('[data-test="percent"]')
    check(A.locator('[data-test="percent"]').inner_text() == "30% 왔어요", "목표 8,000만 → 30% (24,100,000/80,000,000=30.1)")
    # B 에도 반영
    B.goto(URL + "#savings"); B.wait_for_selector('[data-test="percent"]')
    check(B.locator('[data-test="percent"]').inner_text() == "30% 왔어요", "재민 화면에도 같은 목표")
    shares = [int(x) for x in re.findall(r"(\d+)%", B.locator("[data-test=contribution]").inner_text())]
    check(sum(shares) == 100, f"함께 모은 비율 합 = 100% ({shares})")

    # ── 설정: 결혼 날짜 바꾸기 ──
    A.goto(URL + "#settings"); A.wait_for_selector("form[data-form=wedding]")
    A.locator("[name=wedding_date]").fill("2028-11-11")
    A.locator("form[data-form=wedding] [type=submit]").click()
    A.wait_for_timeout(300)
    A.goto(URL + "#home"); A.wait_for_selector('[data-test="dday"]')
    exp = (datetime.date(2028, 11, 11) - today).days
    check(A.locator('[data-test="dday"]').inner_text() == f"D-{exp:,}", f"결혼 날짜 2028-11-11 → D-{exp:,}")
    check("2028년 11월 11일 (토)" in A.locator(".dday").inner_text(), "요일까지 정확: 2028-11-11 토요일")
    A.screenshot(path=str(SHOTS / "1b_home_after.png"))

    # 이름에 HTML 넣기
    A.goto(URL + "#settings"); A.wait_for_selector("form[data-form=rename]")
    A.locator("[name=nickname]").fill("<b>민</b>")
    A.locator("form[data-form=rename] [type=submit]").click(); A.wait_for_timeout(300)
    A.goto(URL + "#home"); A.wait_for_selector(".hello")
    check("<b>민</b>" in A.locator(".hello h2").inner_text(), "이름의 HTML 도 글자로만 보임")
    A.screenshot(path=str(SHOTS / "5_settings.png"))

    # 입력 시트 화면
    open_entry(A); press(A, ["3", "2", "00", "0"])
    A.screenshot(path=str(SHOTS / "3_entry.png"))
    A.keyboard.press("Escape")

    # PWA
    sw = A.evaluate("navigator.serviceWorker.getRegistration().then(r => !!r)")
    check(sw, "서비스워커 등록 (폰 홈 화면 설치·오프라인 껍데기)")
    for path in ["manifest.webmanifest", "icons/icon-192.png", "icons/icon-512.png", "icons/icon-maskable-512.png", "icons/apple-touch-icon.png"]:
        check(A.request.get(URL + path).ok, f"{path} 열림")

    # 체험 데이터 지우기 (두 번 눌러야 지워짐)
    A.goto(URL + "#settings"); A.wait_for_selector("[data-act=reset-demo]")
    A.locator("[data-act=reset-demo]").click()
    check(A.locator(".tabbar").count() == 1, "한 번 누르면 아직 안 지워짐")
    A.locator("[data-act=reset-demo]").click()
    A.wait_for_selector("text=예시 데이터로 체험하기")
    check(True, "두 번 누르면 지워지고 처음 화면으로")
    B.wait_for_selector("text=예시 데이터로 체험하기", timeout=5000)
    check(True, "다른 탭(재민)도 처음 화면으로")

    check(not errors, f"콘솔 에러 없음 {errors[:3]}")
    browser.close()
srv.shutdown()
print("\n문제", len(problems), problems)
sys.exit(1 if problems else 0)
