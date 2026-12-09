"""2차 브라우저 검사 (체험 모드, 탭 2개 = 폰 2대): 게시판·공지·댓글·새 글 점, 대회 기록·점수·참가비→가계부, 충돌, 지우기·되돌리기

실행:  python3 tests/e2e/owd_flow.py     (CHROME=/경로/크롬 로 브라우저 지정 가능)
"""
import os, sys, re, threading, functools, datetime
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from zoneinfo import ZoneInfo
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
SHOTS = Path(os.environ.get("SHOTS", "/tmp/owd-shots")); SHOTS.mkdir(parents=True, exist_ok=True)
PORT = int(os.environ.get("PORT", "8766"))
problems = []
def check(ok, msg):
    print(("OK   " if ok else "FAIL ") + msg)
    if not ok: problems.append(msg)

class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = ThreadingHTTPServer(("127.0.0.1", PORT), functools.partial(Quiet, directory=str(ROOT / "web")))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://127.0.0.1:{PORT}/"
today = datetime.datetime.now(ZoneInfo("Asia/Seoul")).date().isoformat()

def plus(page, pick):
    page.wait_for_timeout(550)
    page.locator(".tabbar .plus").click()
    page.locator(f'[data-pick="{pick}"]').click()

LEDGER_BADMINTON = """async () => {
  const s = window.__app.store; const sp = await s.loadSpace();
  const cat = sp.categories.find(c => c.name === '배드민턴').id;
  const txs = (await s.listTransactions('2000-01-01', '2100-01-01')).filter(t => t.category_id === cat);
  const ts = await s.listTournaments();
  const fees = ts.flatMap(t => t.entries).filter(e => e.link_ledger && e.fee > 0).reduce((a, e) => a + e.fee, 0);
  return { ledger: txs.reduce((a, t) => a + t.amount, 0), fees, memos: txs.map(t => t.memo) };
}"""

with sync_playwright() as pw:
    kw = {"args": ["--no-sandbox"]}
    if os.environ.get("CHROME"): kw["executable_path"] = os.environ["CHROME"]
    browser = pw.chromium.launch(**kw)
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, locale="ko-KR")
    errors, dialogs = [], []
    def watch(p, who):
        p.on("pageerror", lambda e: errors.append(f"{who}: {e}"))
        p.on("console", lambda m: errors.append(f"{who}: {m.text}") if m.type == "error" else None)
        p.on("dialog", lambda d: (dialogs.append(d.message), d.dismiss()))

    A = ctx.new_page(); watch(A, "A")
    A.goto(URL); A.get_by_text("예시 데이터로 체험하기").click(); A.wait_for_selector('[data-test="dday"]')
    check("OWD" in A.title() and "OWD" in A.locator(".appbar .brand").inner_text(), "앱 이름 OWD")
    check("다가오는 대회" in A.locator(".view").inner_text(), "홈에 다가오는 대회 카드")
    B = ctx.new_page(); watch(B, "B")
    B.goto(URL + "#home"); B.wait_for_selector('[data-test="dday"]')
    B.locator(".banner [data-act=switch-user]").click(); B.wait_for_timeout(300)

    # ── 게시판: 민이 공지 글 ──
    plus(A, "post")
    A.locator(".sheet [data-topic=decide]").click()
    A.locator(".sheet [name=title]").fill("웨딩홀 투어 <b>날짜</b>")
    A.locator(".sheet [name=body]").fill("이번 달 안에 두 군데 보자\n<script>alert(1)</script>")
    A.locator(".sheet [name=notice]").check()
    A.locator(".sheet [data-save]").click()
    A.wait_for_selector('[data-test="post-body"]')
    check(A.url.split("#")[1].startswith("post-"), "글을 올리면 그 글로 이동")
    check("<script>alert(1)</script>" in A.locator('[data-test="post-body"]').inner_text() and not dialogs, "본문의 <script> 는 글자로만")
    A.goto(URL + "#home"); A.wait_for_selector('[data-test="dday"]')      # 민은 글을 닫고 홈으로
    B.goto(URL + "#board"); B.wait_for_selector('[data-test="board-list"]')
    first = B.locator(".post").first
    check("웨딩홀 투어 <b>날짜</b>" in first.inner_text() and "공지" in first.inner_text(), "재민 화면: 새 공지 글이 맨 위")
    check("new" in (first.get_attribute("class") or ""), "재민 화면: 새 글에 빨간 점")
    check(B.locator(".appbar .more.dot-new").count() == 1, "오른쪽 위 ··· 에 새 글 빨간 점")
    first.click(); B.wait_for_selector('[data-test="post-body"]'); B.wait_for_timeout(400)
    check(B.locator("[data-act=edit-post]").count() == 0, "짝꿍 글에는 수정·지우기 버튼 없음")
    B.locator("form[data-form=comment] textarea").fill("토요일 오전 어때? 대회 없는 주로!")
    B.locator("form[data-form=comment] [type=submit]").click()
    B.wait_for_selector("text=토요일 오전 어때?")
    B.goto(URL + "#board"); B.wait_for_selector('[data-test="board-list"]')
    check("new" not in (B.locator(".post").first.get_attribute("class") or ""), "읽은 글은 빨간 점이 사라짐")
    A.goto(URL + "#board"); A.wait_for_selector('[data-test="board-list"]')
    A.wait_for_function("document.querySelector('.post').className.includes('new')", timeout=5000)
    check(True, "민 화면: 재민 댓글이 달린 글에 빨간 점")
    A.locator(".post").first.click(); A.wait_for_selector("text=토요일 오전 어때?")
    A.locator("form[data-form=decide] [name=decision]").fill("12월 19일 토요일 오전")
    A.locator("form[data-form=decide] [type=submit]").click()
    A.wait_for_selector(".decision.done")
    B.goto(URL + "#board"); B.wait_for_selector('[data-test="board-list"]')
    check("정했어요" in B.locator(".post").first.inner_text() and "→ 12월 19일 토요일 오전" in B.locator(".post").first.inner_text(), "재민 화면: 정했어요 + 결론 한 줄")
    B.locator(".post").first.click(); B.wait_for_selector("[data-act=toggle-notice]")
    B.locator("[data-act=toggle-notice]").click(); B.wait_for_timeout(300)
    check(B.locator("article .pill.pin").count() == 0, "공지 내리기는 짝꿍도 가능")
    B.locator(".chip", has_text="정한 것").count()
    B.goto(URL + "#board"); B.locator("[data-act=board-filter][data-id=decided]").click()
    check(all("정했어요" in t for t in B.locator(".post").all_inner_texts()) and B.locator(".post").count() == 2, "정한 것만 모아 보기 (2개)")
    A.screenshot(path=str(SHOTS / "board.png"))

    # ── 배드민턴: 민이 대회 기록 ──
    A.goto(URL + "#badminton"); A.wait_for_selector('[data-test="fee-sum"]')
    before = A.evaluate(LEDGER_BADMINTON)
    medals_before = A.locator('[data-test="medals"]').inner_text()
    plus(A, "tourney")
    A.wait_for_selector(".sheet.full")
    A.locator('.sheet [data-f=name]').fill("봄맞이 <i>혼복</i> 대회")
    A.locator('.sheet [data-f=start_date]').fill(today)
    for a in ["10", "20", "30"]: A.locator(f'.sheet [data-act=age][data-e="0"][data-v="{a}"]').click()
    check(A.locator('[data-test="age-label"]').inner_text() == "→ 10·20·30대 통합", "연령대 여러 개 고르면 통합 부 (10·20·30대)")
    A.locator('.sheet [data-f=grade][data-e="0"]').fill("C")
    A.locator('.sheet [data-act=add-match][data-e="0"]').click()
    A.locator('.sheet [data-f=club][data-e="0"][data-m="0"]').fill("스매시클럽")
    A.locator('.sheet [data-f=score][data-e="0"][data-m="0"]').fill("25 - 21")
    check(A.locator('.sheet [data-wl="0-0"]').inner_text() == "승", "점수를 치면 바로 승/패 표시 (25 - 21 → 승)")
    A.locator('.sheet [data-act=add-match][data-e="0"]').click()
    A.locator('.sheet [data-f=score][data-e="0"][data-m="1"]').fill("21:19 18:21 15:21")
    check(A.locator('.sheet [data-wl="0-1"]').inner_text() == "패", "3세트 1:2 → 패")
    check(A.locator('.sheet [data-act=event]').count() == 0 and A.locator('.sheet [data-act=add-entry]').count() == 0, "종목은 혼복 고정 (여복·남복·종목 추가 없음)")
    A.locator('.sheet [data-f=group_no][data-e="0"]').fill("3")
    A.locator('.sheet [data-act=grank][data-e="0"][data-v="1"]').click()
    A.locator('.sheet [data-act=result][data-e="0"][data-v=third]').click()
    A.locator('.sheet [data-f=fee][data-e="0"]').fill("40000")
    check(A.locator('.sheet [data-f=fee][data-e="0"]').input_value() == "40,000", "참가비 콤마 자동")
    A.locator('.sheet [data-f=prize][data-e="0"]').fill("셔틀콕 1타")
    A.locator(".sheet [data-act=save]").click()
    msg = A.locator(".sheet [data-error]").inner_text()
    check("2번째 경기: 상대 클럽명" in msg, f"상대 클럽명 없으면 저장 막고 어디인지 알려 줌: {msg}")
    A.locator('.sheet [data-f=club][data-e="0"][data-m="1"]').fill("드롭샷")
    check(A.locator('.sheet [data-f=fee][data-e="0"]').input_value() == "40,000" and A.locator('.sheet [data-f=group_no][data-e="0"]').input_value() == "3",
          "오류가 나도 입력한 값은 그대로")
    A.screenshot(path=str(SHOTS / "tform.png"))
    A.locator(".sheet [data-act=save]").click()
    A.wait_for_selector('[data-test="tourney-name"]')
    check(A.locator('[data-test="tourney-name"]').inner_text() == "봄맞이 <i>혼복</i> 대회", "대회명 HTML 은 글자로만")
    ev = A.locator(".entry-view").first.inner_text()
    check("2전 1승 1패" in ev and "기타 · 상품: 셔틀콕 1타" in ev and "예선 3조 · 조 1위" in ev, "전적 1승 1패 · 예선 3조 · 조 1위 · 상품은 기타로")
    after = A.evaluate(LEDGER_BADMINTON)
    check(after["ledger"] - before["ledger"] == 40000, f"가계부에 혼복 참가비 40,000원 (+{after['ledger'] - before['ledger']:,})")
    check(after["ledger"] == after["fees"], f"돈계산 검사: 가계부 배드민턴 합계 {after['ledger']:,} = 연동 참가비 합계 {after['fees']:,}")
    check("봄맞이 <i>혼복</i> 대회 · 혼복 참가비" in after["memos"], "가계부 메모: 대회명 · 혼복 참가비")
    A.screenshot(path=str(SHOTS / "tourney.png"))

    B.goto(URL + "#badminton"); B.wait_for_selector('[data-test="fee-sum"]')
    check("봄맞이" in B.locator(".view").inner_text(), "재민 화면에도 새 대회")
    mb = [int(x) for x in re.findall(r"\d+", medals_before)]
    ma = [int(x) for x in re.findall(r"\d+", B.locator('[data-test="medals"]').inner_text())]
    check(ma[2] == mb[2] + 1 and ma[:2] == mb[:2], f"동메달 +1 ({medals_before} → {B.locator('[data-test=medals]').inner_text()})")
    B.screenshot(path=str(SHOTS / "badminton.png"))

    # ── 동시 수정: 민이 수정 폼을 연 사이 재민이 참가비를 45,000 으로 ──
    tid = A.url.split("tourney-")[1]
    A.locator("[data-act=edit-tourney]").click(); A.wait_for_selector(".sheet.full")
    B.goto(URL + f"#tourney-{tid}"); B.wait_for_selector("[data-act=edit-tourney]")
    B.locator("[data-act=edit-tourney]").click(); B.wait_for_selector(".sheet.full")
    B.locator('.sheet [data-f=fee][data-e="0"]').fill("45000")
    B.locator(".sheet [data-act=save]").click(); B.wait_for_selector('[data-test="tourney-name"]')
    check(B.evaluate(LEDGER_BADMINTON)["ledger"] == after["ledger"] + 5000, "재민이 참가비 고침 → 가계부도 45,000 으로 (새로 만들지 않고 고침)")
    A.locator('.sheet [data-f=memo]').fill("민 메모")
    A.locator(".sheet [data-act=save]").click()
    A.wait_for_selector(".sheet [data-error]:not([hidden])")
    check("짝꿍이 먼저 수정했어요" in A.locator(".sheet [data-error]").inner_text(), "늦게 저장한 민은 충돌 안내 (덮어쓰지 않음)")
    A.keyboard.press("Escape")
    check(A.evaluate(LEDGER_BADMINTON)["ledger"] == after["ledger"] + 5000, "충돌 뒤에도 가계부는 재민이 고친 값")

    # ── 대회 지우기 → 되돌리기 ──
    A.goto(URL + f"#tourney-{tid}"); A.wait_for_selector("[data-act=del-tourney]")
    A.locator("[data-act=del-tourney]").click()
    A.wait_for_selector("#toast.show")
    check(A.evaluate(LEDGER_BADMINTON)["ledger"] == before["ledger"], "대회를 지우면 가계부 참가비도 같이 빠짐")
    A.locator("#toast button").click(); A.wait_for_timeout(400)
    r = A.evaluate(LEDGER_BADMINTON)
    check(r["ledger"] == before["ledger"] + 45000 and r["ledger"] == r["fees"], "되돌리면 대회·참가비가 같이 돌아옴 (합계 일치)")

    # ── 해 넘기기 ──
    A.goto(URL + "#badminton"); A.wait_for_selector('[data-test="year"]')
    prev = A.locator('[data-act=year][data-step="-1"]')
    years = A.evaluate("new Set(window.__app.state.data.tournaments.map(t => t.start_date.slice(0, 4))).size")
    if years > 1:
        prev.click(); check(A.locator('[data-test="year"]').inner_text() != today[:4], "이전 해로 이동")
    else:
        check(prev.is_disabled() and A.locator('[data-act=year][data-step="1"]').is_disabled(), "기록이 올해뿐이면 해 넘기기 버튼은 꺼져 있음")

    # ── 전체 ──
    A.goto(URL + "#all"); A.wait_for_selector(".tile")
    check(A.locator(".tile.soon").count() == 0 and A.locator("a.tile[href=\"#album\"]").count() == 1 and A.locator("a.tile[href=\"#calendar\"]").count() == 1 and "배드민턴" in A.locator(".grid3").nth(2).inner_text(), "전체: 앨범 · 캘린더 열림, 배드민턴은 취미")
    A.screenshot(path=str(SHOTS / "all.png"))
    A.goto(URL + "#home"); A.wait_for_selector('[data-test="dday"]')
    A.screenshot(path=str(SHOTS / "home.png"))


    # ── 체험 이름: 민 · 재민 ──
    check("지금: 민" in A.locator(".banner.demo").inner_text() and "지금: 재민" in B.locator(".banner.demo").inner_text(), "체험 모드 이름 = 민 · 재민")

    # ── 분류 추가 (+ 추가 → 운동) ──
    plus(A, "expense")
    A.locator(".sheet [data-addcat]").click()
    A.locator(".sheet [name=newcat]").fill("운동")
    A.locator(".sheet [data-savecat]").click()
    A.wait_for_selector('.sheet [data-cat].on:has-text("운동")')
    check(True, "+ 추가로 '운동' 분류를 만들면 바로 골라짐")
    for k in ["1", "5", "0", "0", "0"]: A.locator(f'.sheet [data-key="{k}"]').click()
    A.locator(".sheet [name=memo]").fill("헬스장 일일권")
    A.locator(".sheet [data-save]").click(); A.wait_for_selector(".sheet-wrap", state="detached")
    A.goto(URL + "#ledger"); A.wait_for_selector('[data-test="ledger-list"]')
    check("운동" in A.locator('[data-test="ledger-list"]').inner_text(), "가계부에 운동 15,000원 기록")
    A.locator(".tabbar .plus").click(); A.wait_for_timeout(100)
    plus(B, "expense")
    check(B.locator('.sheet [data-cat]:has-text("운동")').count() == 1, "짝꿍 입력 화면에도 '운동' 분류")
    B.locator(".sheet [data-addcat]").click(); B.locator(".sheet [name=newcat]").fill("운동"); B.locator(".sheet [data-savecat]").click()
    check("이미 있는 분류" in B.locator(".sheet [data-error]").inner_text(), "같은 이름 분류는 막음")
    B.keyboard.press("Escape")
    A.keyboard.press("Escape")

    # ── 정기적금 · 예금 ──
    A.goto(URL + "#savings"); A.wait_for_selector('[data-test="prod-total"]')
    total_before = int(re.sub(r"\D", "", A.locator('[data-test="prod-total"]').inner_text()))
    A.locator(".section-row [data-act=add-product]").click(); A.wait_for_selector(".sheet [name=name]")
    A.locator(".sheet [name=name]").fill("테스트 적금")
    A.locator(".sheet [name=amount]").fill("500000")
    A.locator(".sheet [name=rate]").fill("3.5")
    A.locator(".sheet [name=start]").fill(today)
    A.locator('.sheet [data-term="12"]').click()
    check(A.locator('[data-test="preview-total"]').inner_text() == "6,096,233원", "월 50만·3.5%·12개월 → 만기 6,096,233원 (세후 예상) 바로 계산")
    A.locator(".sheet [data-save]").click(); A.wait_for_selector(".sheet-wrap", state="detached"); A.wait_for_timeout(300)
    total_after = int(re.sub(r"\D", "", A.locator('[data-test="prod-total"]').inner_text()))
    check(total_after - total_before == 6_096_233, f"만기 합계에 6,096,233원 더해짐")
    card = A.locator(".product", has_text="테스트 적금")
    days = (datetime.date.fromisoformat(today).replace(year=int(today[:4]) + 1) - datetime.date.fromisoformat(today)).days
    check(f"D-{days}" in card.inner_text() and "세금 17,517" in card.inner_text(), f"만기까지 D-{days}, 이자·세금 표시")
    A.screenshot(path=str(SHOTS / "savings.png"), full_page=True)
    card.click(); A.wait_for_selector(".sheet [data-delete]")
    A.locator(".sheet [data-delete]").click(); A.wait_for_selector("#toast.show")
    check(A.locator(".product", has_text="테스트 적금").count() == 0, "적금 지우기")
    A.locator("#toast button").click(); A.wait_for_timeout(400)
    check(A.locator(".product", has_text="테스트 적금").count() == 1, "되돌리기")

    # ── 배드민턴 탭 · 회고 · 연습 과제 ──
    A.goto(URL + "#home"); A.wait_for_selector(".tabbar")
    A.locator(".tabbar a", has_text="배드민턴").click(); A.wait_for_selector('[data-test="practice"]')
    check(A.url.endswith("#badminton"), "아래 탭에 배드민턴 (바로 이동)")
    open_before = int(re.search(r"(\d+)개", A.locator('[data-test="practice"] b').inner_text()).group(1))
    A.locator(".trn", has_text="구청장배").first.click(); A.wait_for_selector('[data-test="retro"]')
    A.locator("form[data-form=retro] input[value=try]").check()
    A.locator("form[data-form=retro] textarea").fill("뒤 커버할 때 콜 크게 하기")
    A.locator("form[data-form=retro] [type=submit]").click()
    A.wait_for_selector("text=뒤 커버할 때 콜 크게 하기")
    tid2 = A.url.split("tourney-")[1]
    B.goto(URL + f"#tourney-{tid2}"); B.wait_for_selector("text=뒤 커버할 때 콜 크게 하기")
    row = B.locator(".ri", has_text="뒤 커버할 때 콜 크게 하기")
    check(row.locator("[data-act=del-retro]").count() == 0, "짝꿍 회고는 지우기 버튼 없음")
    B.goto(URL + "#badminton"); B.wait_for_selector('[data-test="practice"]')
    check("뒤 커버할 때 콜 크게 하기" in B.locator('[data-test="practice"]').inner_text(), "개선할 점이 연습 과제에 모임 (짝꿍 화면)")
    check("기억할 것" in B.locator(".trn.upcoming").first.inner_text(), "다가오는 대회에 '기억할 것' 리마인드")
    A.goto(URL + "#badminton"); A.wait_for_selector('[data-test="practice"]')
    mine = A.locator('[data-test="practice"] .pt', has_text="뒤 커버할 때")
    check(mine.locator("[data-act=cheer]").count() == 0 and "짝꿍 확인 0/3" in mine.inner_text(), "내가 쓴 과제는 내가 못 누름 (짝꿍 확인 0/3)")
    cheer = lambda: B.locator('[data-test="practice"] .pt', has_text="뒤 커버할 때").locator("[data-act=cheer]")
    cheer().click(); B.wait_for_timeout(400)
    check("좋아졌어요 1/3" in cheer().inner_text() and "c1" in cheer().get_attribute("class"), "짝꿍 1번 → 1/3, 글자 색 1단계")
    cheer().click(); B.wait_for_timeout(400)
    check("c2" in cheer().get_attribute("class"), "2번 → 글자 색 2단계")
    cheer().click(); B.wait_for_timeout(400)
    check("뒤 커버할 때 콜 크게 하기" not in B.locator('[data-test="practice"]').inner_text(), "3번 → 연습 과제에서 빠짐")
    A.goto(URL + "#badminton"); A.wait_for_selector('[data-test="practice"]')
    check(int(re.search(r"(\d+)개", A.locator('[data-test="practice"] b').inner_text()).group(1)) == open_before, "연습 과제 수 원래대로")
    A.screenshot(path=str(SHOTS / "practice.png"), full_page=True)
    check(not errors, f"콘솔 에러 없음 {errors[:3]}")
    browser.close()
srv.shutdown()
print("\n문제", len(problems), problems)
sys.exit(1 if problems else 0)
