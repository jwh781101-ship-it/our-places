import json, sys, time
from playwright.sync_api import sync_playwright

CHROME = "/workspace/.cache/puppeteer/chrome/linux-158.0.8127.91/chrome-linux64/chrome"
URL = "https://jwh781101-ship-it.github.io/our-places/"
GEO = {"latitude": 36.604900, "longitude": 128.573050, "accuracy": 12}

logs, errors = [], []

with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=CHROME, args=["--no-sandbox", "--use-fake-ui-for-media-stream"])
    ctx = browser.new_context(
        viewport={"width": 390, "height": 844},
        device_scale_factor=2,
        is_mobile=True,
        has_touch=True,
        locale="ko-KR",
        timezone_id="Asia/Seoul",
        geolocation=GEO,
        permissions=["geolocation"],
        user_agent="Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1",
    )
    page = ctx.new_page()
    page.on("console", lambda m: logs.append(f"{m.type}: {m.text}"))
    page.on("pageerror", lambda e: errors.append(str(e)))

    page.goto(URL, wait_until="networkidle", timeout=60000)
    page.wait_for_timeout(4000)

    # 지도 SDK·핀 확인
    try:
        page.wait_for_selector(".pin", timeout=15000)
    except Exception as e:
        print("PIN TIMEOUT", e)

    info = page.evaluate("""() => ({
      pins: document.querySelectorAll('.pin').length,
      pinTags: [...document.querySelectorAll('.pin')].map(p => p.textContent.trim()),
      cards: [...document.querySelectorAll('.card b.nm')].map(b => b.textContent.trim()),
      kakao: typeof kakao !== 'undefined',
      mapType: (window.kakao && window.kakao.maps) ? 'ok' : 'no',
      mapH: document.querySelector('#map').getBoundingClientRect().height,
      tiles: document.querySelectorAll('#map img').length,
      inputFs: getComputedStyle(document.querySelector('#q')).fontSize,
      gps: document.querySelector('#gpsLine').textContent
    })""")
    print("INFO", json.dumps(info, ensure_ascii=False))

    page.screenshot(path="/workspace/downloads/our-places-kakao-390.png", full_page=False)
    page.screenshot(path="/workspace/downloads/our-places-kakao-390-full.png", full_page=True)

    # 스카이뷰 전환
    page.click(".maptype button[data-type='sky']")
    page.wait_for_timeout(3500)
    sky = page.evaluate("""() => ({on: document.querySelector(".maptype button[data-type='sky']").classList.contains('on'), tiles: document.querySelectorAll('#map img').length})""")
    print("SKY", json.dumps(sky, ensure_ascii=False))
    page.screenshot(path="/workspace/downloads/our-places-sky-390.png")

    # 일반지도로 복귀 후 묘소 핀 클릭(증조부) → 상세 팝업
    page.click(".maptype button[data-type='road']")
    page.wait_for_timeout(1200)
    btns = page.query_selector_all(".card .nm")
    print("CARDS", [b.text_content() for b in btns])
    page.click(".card >> nth=0")
    page.wait_for_timeout(1500)
    sheet = page.evaluate("""() => {
      const s = document.querySelector('#sheet');
      return {visible: !s.hidden, text: s.innerText.slice(0,400)};
    }""")
    print("SHEET", json.dumps(sheet, ensure_ascii=False))
    page.screenshot(path="/workspace/downloads/our-places-popup-390.png")

    # 방향 안내 클릭
    try:
        page.click("#sheet [data-act='target']")
    except Exception as e:
        print("TARGET CLICK FAIL", e)
    page.wait_for_timeout(2500)
    bearing = page.evaluate("""() => {const b=document.querySelector('#bearing'); return {visible: !b.hidden, name: document.querySelector('#bName').textContent, info: document.querySelector('#bInfo').textContent};}""")
    print("BEARING", json.dumps(bearing, ensure_ascii=False))
    page.screenshot(path="/workspace/downloads/our-places-bearing-390.png")

    # 검색
    page.fill("#q", "안동 만운리")
    page.click(".searchbar button")
    page.wait_for_timeout(3000)
    res = page.evaluate("""() => {const r=document.querySelector('#searchResults'); return {hidden: r.hidden, text: r.innerText.slice(0,300)};}""")
    print("SEARCH", json.dumps(res, ensure_ascii=False))
    page.screenshot(path="/workspace/downloads/our-places-search-390.png")

    print("CONSOLE", json.dumps(logs[-15:], ensure_ascii=False))
    print("ERRORS", json.dumps(errors[:10], ensure_ascii=False))
    browser.close()
