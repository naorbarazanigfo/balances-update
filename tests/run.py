"""End to end: the site and the extension in a real hidden Chrome, against an invented bank (bank.html).
py tests/run.py [name of one test] [folder for screenshots]. Needs Chrome and openssl (comes with Git for Windows).
Every address is sent to this computer, so the real bank is never contacted."""
import functools, http.server, json, msvcrt, os, shutil, ssl, subprocess, sys, tempfile, threading, time, zipfile
from pathlib import Path
from urllib.parse import urlsplit

root = Path(__file__).resolve().parent.parent
sys.stdout.reconfigure(encoding="utf-8")
CHROME = next(p for p in (Path(os.environ.get(v, "")) / "Google/Chrome/Application/chrome.exe" for v in ("ProgramFiles", "ProgramFiles(x86)", "LocalAppData")) if p.exists())
OPENSSL = shutil.which("openssl") or r"C:\Program Files\Git\usr\bin\openssl.exe"
SITE = "https://naorbarazanigfo.github.io/balances-update/"
BANK = "https://biz2.bankhapoalim.co.il/home"
args = sys.argv[1:]
only = args.pop(0) if args and args[0] in ("menu", "refuse", "balances", "portfolio_in_frame", "folder", "folder_new_window", "folder_whole", "folder_unreadable", "all_accounts", "long_list", "file_from_elsewhere", "file_in_new_window", "no_file", "whole_report", "calendar", "bank_calendar", "each_account", "calendar_by_picture", "calendar_by_typing", "unknown_account", "signed_out") else None
shots = Path(args[0]) if args else None

# In these tests Chrome is set to ask where to save every file
ASKS = ("each_account", "folder", "folder_new_window", "folder_whole")

class Handler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args): pass
    def translate_path(self, path):
        path = urlsplit(path).path
        if "github.io" not in self.headers.get("Host", ""): return str(root / "tests/bank.html")
        return str(root / "docs" / (path.removeprefix("/balances-update/") or "index.html"))

    def do_GET(self):
        if not self.path.startswith("/attachment"): return super().do_GET()
        from urllib.parse import unquote
        body = unquote(self.path.split("?", 1)[1]).encode()
        self.send_response(200)
        for name, value in (("Content-Disposition", 'attachment; filename="report.xls"'), ("Content-Type", "application/vnd.ms-excel"), ("Content-Length", str(len(body)))): self.send_header(name, value)
        self.end_headers(); self.wfile.write(body)

class Chrome:
    def __init__(self, folder, port):
        prefs = folder / "profile/Default"; prefs.mkdir(parents=True)
        (folder / "downloads").mkdir()
        (prefs / "Preferences").write_text(json.dumps({"download": {"default_directory": str(folder / "downloads"), "prompt_for_download": only in ASKS}}))
        read_in, write_in = os.pipe(); read_out, write_out = os.pipe()
        for fd in (read_in, write_out): os.set_inheritable(fd, True)
        handles = [msvcrt.get_osfhandle(fd) for fd in (read_in, write_out)]
        for handle in handles: os.set_handle_inheritable(handle, True)
        self.process = subprocess.Popen([str(CHROME), "--headless=new", "--remote-debugging-pipe", f"--remote-debugging-io-pipes={handles[0]},{handles[1]}",
            "--enable-unsafe-extension-debugging", f"--user-data-dir={folder / 'profile'}", "--no-first-run", "--window-size=1500,1000", "--ignore-certificate-errors",
            f"--host-resolver-rules=MAP * 127.0.0.1:{port}", "--disable-background-networking", "about:blank"], close_fds=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        os.close(read_in); os.close(write_out)
        self.out, self.inp, self.count, self.answers, self.events = write_in, os.fdopen(read_out, "rb", 0), 0, {}, []
        threading.Thread(target=self.listen, daemon=True).start()
    def listen(self):
        data = b""
        while chunk := self.inp.read(65536):
            data += chunk
            while b"\0" in data:
                one, data = data.split(b"\0", 1)
                message = json.loads(one)
                if "id" in message: self.answers[message["id"]] = message
                else: self.events.append(message)
    def call(self, method, session=None, **params):
        self.count += 1; me = self.count
        os.write(self.out, json.dumps({"id": me, "method": method, "params": params, **({"sessionId": session} if session else {})}).encode() + b"\0")
        until = time.time() + 30
        while me not in self.answers:
            if time.time() > until: raise TimeoutError(method)
            time.sleep(.01)
        answer = self.answers.pop(me)
        if "error" in answer: raise RuntimeError(f"{method}: {answer['error']}")
        return answer["result"]

class Tab:
    def __init__(self, chrome, url):
        self.c = chrome
        self.id = chrome.call("Target.createTarget", url=url)["targetId"]
        self.s = chrome.call("Target.attachToTarget", targetId=self.id, flatten=True)["sessionId"]
        self.go("Runtime.enable"); self.go("Page.enable")
        self.wait("document.readyState === 'complete' && location.href !== 'about:blank'")
    def go(self, method, **params): return self.c.call(method, self.s, **params)
    def js(self, code):
        answer = self.go("Runtime.evaluate", expression=code, awaitPromise=True, returnByValue=True)
        if "exceptionDetails" in answer: raise RuntimeError(answer["exceptionDetails"]["exception"].get("description"))
        return answer["result"].get("value")
    def wait(self, code, seconds=20):
        until = time.time() + seconds
        while time.time() < until:
            try:
                if self.js(f"Boolean({code})"): return
            except RuntimeError: pass
            time.sleep(.1)
        raise AssertionError(f"Not reached: {code}\nstatus: {self.js('document.getElementById(`status`)?.textContent')}")
    # Real presses, because the extension ignores the ones made by a script
    def click(self, find):
        self.wait(f"(() => {{ const e = {find}; return e && e.getClientRects().length; }})()")
        x, y = self.js(f"(() => {{ const e = {find}; e.scrollIntoView({{block:'center'}}); let r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2; for (let w = e.ownerDocument.defaultView; w !== window; w = w.parent) {{ const f = w.frameElement.getBoundingClientRect(); x += f.x; y += f.y; }} return [x, y]; }})()")
        for kind in ("mousePressed", "mouseReleased"): self.go("Input.dispatchMouseEvent", type=kind, x=x, y=y, button="left", clickCount=1)
        time.sleep(.25)
    def type(self, find, text):
        self.click(find); self.go("Input.insertText", text=text); time.sleep(.1)
    def shot(self, name):
        if shots:
            import base64
            shots.mkdir(parents=True, exist_ok=True)
            (shots / f"{name}.png").write_bytes(base64.b64decode(self.go("Page.captureScreenshot")["data"]))

def fill(site, rows):
    site.js(f"(() => {{ const d = new DataTransfer(); d.setData('text', {json.dumps(chr(10).join(chr(9).join(r) for r in rows))}); document.querySelector('#body input').dispatchEvent(new ClipboardEvent('paste', {{ clipboardData: d, bubbles: true, cancelable: true }})); }})()")

def teach(site, bank, report, doc, account="600-222222", typed="31/12/2025", stop_at=None):
    site.wait("!learning && [...document.querySelectorAll('.report button')].every(b => !b.disabled && b.textContent !== 'ביטול הלימוד')")
    site.click(f"[...document.querySelectorAll('.report')][{report}].querySelector('button')")
    site.js(f"document.getElementById('teach-account').value = '{account}'; document.getElementById('teach-date').value = '2025-12-31'")
    site.click("document.querySelector('#teach .primary')")
    site.wait("!document.getElementById('teach').open")
    if stop_at == "pay": return bank.click("document.getElementById('pay')")
    bank.click(f"document.getElementById('{'to-portfolio' if report else 'to-balances'}')")
    if report: bank.wait("document.querySelector('iframe')?.contentDocument?.getElementById('picker')")
    bank.click(f"{doc}.getElementById('picker')")
    bank.click(f"{doc}.querySelectorAll('li')[1].querySelector('b')")
    bank.type(f"{doc}.getElementById('day')", typed)
    bank.click(f"{doc}.getElementById('show')")
    if stop_at: return
    bank.click(f"{doc}.querySelector('#export span')"); bank.click(f"{doc}.getElementById('file')")

STATUS = "document.getElementById('status').textContent"
FRAME = "document.querySelector('iframe').contentDocument"
def run(site, rows):
    fill(site, rows)
    site.js("document.getElementById('run').click()")

def test_menu(folder, chrome, site, bank):
    site.shot("start")
    run(site, [["600-111111", "30/11/2025"]])
    site.wait(f"{STATUS}.includes('קודם מלמדים')")
    values = site.js("['1,234.50-', '(1,234)', '₪ 5.5', '0123', '1234567890123', '3.2%', '-', ''].map(Combine.value)")
    assert values == [-1234.5, -1234, 5.5, "0123", "1234567890123", "3.2%", "-", ""], values
    # An Excel file that is read again: numbers, dates and codes stay what they were
    back = site.js("""(async () => { const blob = Xlsx.make([{ name: 'א', head: ['חשבון', 'יום', 'סכום', 'קוד'], lines: [['600-1', { date: '2025-11-30' }, -1234.5, '012'], ['600-2', { date: '2025-01-02' }, 123456, 'x']] }]);
      return Combine.sheets([{ bank: 'ב', account: 'ח', date: '2025-01-01', report: 'ד', file: 'f', tables: Combine.fromSheets(await Xlsx.read(new Uint8Array(await blob.arrayBuffer()))) }])[0]; })()""")
    assert back["head"][4:] == ["חשבון", "יום", "סכום", "קוד"] and [l[4:] for l in back["lines"]] == [["600-1", {"date": "2025-11-30"}, -1234.5, "012"], ["600-2", {"date": "2025-01-02"}, 123456, "x"]], back
    # The sheet of Hapoalim for all the accounts: sums first, then lines of accounts, with the kind written only once
    made = site.js("""(async () => {
      const day = { date: '2025-11-30' }, note = ['מספר חשבון  12-600-111111,12-600-222222  תאריך הפקה  30.11.2025'];
      const lines = [['חשבונות'], note, ['סוג', 'נכון ליום', 'מסגרת', 'יתרה בשח'], ['עו"ש', day, '', 30], ['סה"כ', '', '', 30], ['אשראי'], note, ['סוג', 'נכון ליום', 'יתרה בשח'], ['הלוואה', day, -5], ['סה"כ', '', -5],
        ['פירוט חשבונות'], ['  תאריך הפקה  30.11.2025  '], ['סוג', 'מספר חשבון', 'יתרה בשח', 'יתרה במטבע', 'מטבע'], ['עו"ש ש"ח', '12-600-111111', 10], ['', '12-600-222222', ''], ['עו"ש מט"ח', '12-600-111111', 20, 5, 'דולר'], ['', '12-600-222222', 0, 0, 'אירו'],
        ['פירוט אשראי'], ['  תאריך הפקה  30.11.2025  '], ['סוג', 'מספר חשבון', 'יתרה בשח'], ['הלוואה', '12-600-222222', -5]];
      const blob = Xlsx.make([{ name: 'א', head: ['חשבונות'], lines: lines.slice(1) }]);
      return Combine.sheets([{ bank: 'ב', account: 'כל החשבונות', date: '2025-11-30', report: 'ר', file: 'f', tables: Combine.fromSheets(await Xlsx.read(new Uint8Array(await blob.arrayBuffer()))) }]); })()""")
    day = {"date": "2025-11-30"}
    assert [x["name"] for x in made] == ["טבלה מרכזת", "ר", "ר - סיכומים", "קבצים"], made
    assert made[0]["head"] == ["מספר חשבון", "שקל", "דולר", "אירו", "תאריך"] and made.pop(0)["lines"] == [["12-600-111111", 10, 5, "", day], ["12-600-222222", "", "", 0, day]], made
    assert made[0]["head"] == ["בנק", "מספר חשבון", "תאריך", "טבלה", "סוג", "יתרה בשח", "יתרה במטבע", "מטבע"], made[0]
    assert made[0]["lines"] == [["ב", "12-600-111111", day, "פירוט חשבונות", 'עו"ש ש"ח', 10, "", ""], ["ב", "12-600-222222", day, "פירוט חשבונות", 'עו"ש ש"ח', "", "", ""], ["ב", "12-600-111111", day, "פירוט חשבונות", 'עו"ש מט"ח', 20, 5, "דולר"],
        ["ב", "12-600-222222", day, "פירוט חשבונות", 'עו"ש מט"ח', 0, 0, "אירו"], ["ב", "12-600-222222", day, "פירוט אשראי", "הלוואה", -5, "", ""]], made[0]
    assert [l[3:5] + l[-1:] for l in made[1]["lines"]] == [["חשבונות", 'עו"ש', 30], ["חשבונות", 'סה"כ', 30], ["אשראי", "הלוואה", -5], ["אשראי", 'סה"כ', -5]], made[1]
    for theme in ("light", "blossom"): site.js(f"Theme.set('{theme}')"); site.shot(theme)
    site.js("document.querySelectorAll('.banks button')[1].click()"); site.shot("leumi")

def test_refuse(folder, chrome, site, bank):
    teach(site, bank, 0, "document", stop_at="pay")
    site.wait(f"{STATUS}.includes('לא לומד לחיצות')")
    teach(site, bank, 0, "document", typed="01/01/2025", stop_at="show")
    site.wait(f"{STATUS}.includes('הוקלד ערך')")
    assert not site.js("Object.keys(taught).length")

def download(folder, site, bank, report, title, doc):
    other = "portfolio" if report == "balances" else "balances"
    teach(site, bank, int(report == "portfolio"), doc)
    site.wait(f"taught.{report}?.dated && taught.{report}.checked")
    site.js(f"rows = [['600-111111', '2025-11-30'], ['333333', '2025-10-15']].map(([account, day]) => ({{ ...emptyRow(day), account }})); for (const r of rows) r.want.{other} = false; draw(); document.getElementById('run').click()")
    site.wait("running"); site.wait("!running", 50)
    states = site.js(f"rows.map(r => r.state.{report}.state)")
    assert states == ["saved", "saved"], [states, site.js(STATUS)]
    # Every file holds its own account and date
    extra = "" if report == "balances" else f" - {title}"
    files = {p.name: p.read_text() for p in (folder / "downloads/דוחות בנקים").iterdir()}
    assert files == {f"600-111111 - 30-11-2025{extra}.xls": "12-600-111111|30/11/2025", f"333333 - 15-10-2025{extra}.xls": "12-601-333333|15/10/2025"}, files
    sheets = site.js("Combine.sheets([...results.values()])")
    assert [x["name"] for x in sheets] == [title, "קבצים"], sheets
    assert sheets[0]["head"] == ["בנק", "מספר חשבון", "תאריך", "טבלה", "סוג", "מטבע", "יתרה"], sheets[0]
    assert sheets[0]["lines"][3] == ["פועלים", "333333", {"date": "2025-10-15"}, "פירוט", "פיקדון", "USD", -3007.25], sheets[0]

def test_balances(folder, chrome, site, bank):
    download(folder, site, bank, "balances", "ריכוז יתרות", "document")
    site.shot("done")
    site.click("document.getElementById('excel')")
    until = time.time() + 10
    while not (book := next((folder / "downloads").glob("*.xlsx"), None)) and time.time() < until: time.sleep(.2)
    assert zipfile.ZipFile(book).testzip() is None and "xl/worksheets/sheet2.xml" in zipfile.ZipFile(book).namelist()
    if shots: shutil.copy(book, shots / "combined.xlsx")

def test_portfolio_in_frame(folder, chrome, site, bank):
    download(folder, site, bank, "portfolio", "שווי תיק", FRAME)

def test_folder(folder, chrome, site, bank):
    # The browser's private folder stands for the one the user picks
    site.js("window.showDirectoryPicker = () => navigator.storage.getDirectory()")
    site.click("document.getElementById('folder')"); site.wait("folder")
    teach(site, bank, 0, "document"); site.wait("taught.balances")
    site.js("rows = [['600-111111', '2025-11-30'], ['333333', '2025-10-15']].map(([account, day]) => ({ ...emptyRow(day), account })); for (const r of rows) r.want.portfolio = false; draw(); document.getElementById('run').click()")
    site.wait("running"); site.wait(f"!running && {STATUS}.includes('האקסל')", 50); site.shot("folder")
    saved = site.js("(async () => { const all = {}; for await (const [name, file] of folder) all[name] = name.endsWith('xlsx') ? '' : await (await file.getFile()).text(); return all; })()")
    book = [name for name in saved if name.endswith(".xlsx")]
    assert len(book) == 1 and saved == {"600-111111 - 30-11-2025.xls": "12-600-111111|30/11/2025", "333333 - 15-10-2025.xls": "12-601-333333|15/10/2025", book[0]: ""}, [saved, site.js(STATUS)]
    nothing_in_chrome(folder)

# Chrome makes this folder only when it gives a file its place, so without it no window to save could have opened
def nothing_in_chrome(folder):
    assert not (folder / "downloads/דוחות בנקים").exists() and not [p for p in (folder / "downloads").iterdir() if p.suffix != ".tmp"], [p.name for p in (folder / "downloads").rglob("*")]
SAVED = "(async () => { const all = {}; for await (const [name, file] of folder) all[name] = name.endsWith('xlsx') ? '' : await (await file.getFile()).text(); return all; })()"
def pick(site):
    site.js("window.showDirectoryPicker = () => navigator.storage.getDirectory()")
    site.click("document.getElementById('folder')"); site.wait("folder")
def one_row(site):
    site.js("rows = [{ ...emptyRow('2025-11-30'), account: '600-111111' }]; rows[0].want.portfolio = false; draw(); document.getElementById('run').click()")
    site.wait("running"); site.wait(f"!running && {STATUS}.includes('האקסל')", 40)
    return {name: text for name, text in site.js(SAVED).items() if not name.endswith("xlsx")}

def test_folder_new_window(folder, chrome, site, bank):
    pick(site); bank.go("Page.navigate", url="https://biz2.bankhapoalim.co.il/popup"); bank.wait("location.pathname === '/popup' && document.readyState === 'complete'")
    teach(site, bank, 0, "document"); site.wait("taught.balances")
    saved = one_row(site)
    assert saved == {"600-111111 - 30-11-2025.xls": "12-600-111111|30/11/2025"}, [saved, site.js(STATUS)]
    nothing_in_chrome(folder)

def test_folder_whole(folder, chrome, site, bank):
    pick(site); bank.go("Page.navigate", url="https://biz2.bankhapoalim.co.il/whole"); bank.wait("location.pathname === '/whole' && document.readyState === 'complete'")
    site.click("document.querySelector('.report button')"); site.click("document.getElementById('teach-whole')")
    site.js("document.getElementById('teach-date').value = '2025-12-31'"); site.click("document.querySelector('#teach .primary')"); site.wait("!document.getElementById('teach').open")
    bank.type("document.getElementById('day')", "31/12/2025"); bank.click("document.getElementById('show')"); bank.click("document.getElementById('file')")
    site.wait("taught.balances?.whole && taught.balances.dated")
    saved = one_row(site)
    assert list(saved) == ["כל החשבונות - 30-11-2025.xls"] and "30/11/2025" in saved[list(saved)[0]], [saved, site.js(STATUS)]
    assert len(site.js("Combine.sheets([...results.values()])")[0]["lines"]) == 3
    nothing_in_chrome(folder)

# A file that cannot be read again still comes down as usual, and the row says where it is
def test_folder_unreadable(folder, chrome, site, bank):
    pick(site); bank.go("Page.navigate", url="https://biz2.bankhapoalim.co.il/far"); bank.wait("location.pathname === '/far' && document.readyState === 'complete'")
    teach(site, bank, 0, "document"); site.wait("taught.balances")
    site.js("rows = [{ ...emptyRow('2025-11-30'), account: '600-111111' }]; rows[0].want.portfolio = false; draw(); document.getElementById('run').click()")
    site.wait("running"); site.wait("!running", 40)
    files = {p.name: p.read_text() for p in (folder / "downloads/דוחות בנקים").iterdir()}
    assert files == {"600-111111 - 30-11-2025.xls": "12-600-111111|30/11/2025"}, files
    assert "לא הצלחנו להעביר" in site.js("JSON.stringify(rows[0].state)"), site.js("rows[0].state")

def test_file_from_elsewhere(folder, chrome, site, bank):
    bank.go("Page.navigate", url="https://biz2.bankhapoalim.co.il/far"); bank.wait("location.pathname === '/far' && document.readyState === 'complete'")
    download(folder, site, bank, "balances", "ריכוז יתרות", "document")

def test_file_in_new_window(folder, chrome, site, bank):
    bank.go("Page.navigate", url="https://biz2.bankhapoalim.co.il/popup"); bank.wait("location.pathname === '/popup' && document.readyState === 'complete'")
    download(folder, site, bank, "balances", "ריכוז יתרות", "document")

def test_no_file(folder, chrome, site, bank):
    bank.go("Page.navigate", url="https://biz2.bankhapoalim.co.il/none"); bank.wait("location.pathname === '/none' && document.readyState === 'complete'")
    teach(site, bank, 0, "document"); time.sleep(1); bank.shot("bar")
    assert site.js("learning?.report") == "balances"
    # The bar is closed to scripts, so its button is found by its place
    size = bank.js("[innerWidth, innerHeight]"); reached = False
    for x in range(int(size[0] / 2), int(size[0] / 2) - 460, -25): # from the text to the first button
        for kind in ("mousePressed", "mouseReleased"): bank.go("Input.dispatchMouseEvent", type=kind, x=x, y=size[1] - 40, button="left", clickCount=1)
        time.sleep(.3)
        if site.js("!learning"): reached = True; break
    assert reached and "לא דיווח" in site.js(STATUS), site.js(STATUS)
    site.wait("document.querySelector('.report pre')"); site.js("document.querySelector('.report details').open = true"); site.js("document.querySelector('.report').scrollIntoView()"); site.shot("why")
    trail = site.js("document.querySelector('.report pre').textContent")
    assert "חשבון" in trail and "dd/mm/yyyy" in trail and not any(secret in trail for secret in ("222222", "2025", "לקוח")), trail

def test_whole_report(folder, chrome, site, bank):
    bank.go("Page.navigate", url="https://biz2.bankhapoalim.co.il/whole"); bank.wait("location.pathname === '/whole' && document.readyState === 'complete'")
    site.click("document.querySelector('.report button')"); site.click("document.getElementById('teach-whole')"); site.shot("teach")
    site.js("document.getElementById('teach-date').value = '2025-12-31'"); site.click("document.querySelector('#teach .primary')")
    site.wait("!document.getElementById('teach').open")
    bank.type("document.getElementById('day')", "31/12/2025"); bank.click("document.getElementById('show')"); bank.click("document.getElementById('file')")
    site.wait("taught.balances?.whole && taught.balances.dated")
    load = "document.getElementById('all-date').value = '2025-11-30'; document.getElementById('all').click()"
    site.js(load); site.wait(f"{STATUS}.includes('מספיקה שורה אחת')")
    site.js("rows.push({ ...emptyRow('2025-11-30'), account: '600-111111', want: { balances: true } }); draw(); document.getElementById('run').click()")
    site.wait("running"); site.wait(f"!running && {STATUS}.includes('ירדו 1 מתוך 1')", 40)
    files = {p.name: p.read_text("utf-8") for p in (folder / "downloads/דוחות בנקים").iterdir()}
    assert list(files) == ["כל החשבונות - 30-11-2025.xls"] and "30/11/2025" in files[list(files)[0]], files
    sheet = site.js("Combine.sheets([...results.values()])")[0]
    assert sheet["head"][4:] == ["מטבע", "יתרה"] and sheet["lines"][0] == ["פועלים", "12-600-111111", {"date": "2025-11-30"}, "ריכוז יתרות נכון ל-30/11/2025", "ILS", 1000.75] and len(sheet["lines"]) == 3, sheet

def test_calendar(folder, chrome, site, bank):
    bank.go("Page.navigate", url="https://biz2.bankhapoalim.co.il/calendar"); bank.wait("location.pathname === '/calendar' && document.readyState === 'complete'")
    for calendar in (True, False): # the box in the site is not marked: "all the accounts" is recognized by the press
        site.wait("!learning && document.querySelector('.report button').textContent !== 'ביטול הלימוד'")
        site.click("document.querySelector('.report button')")
        site.js("document.getElementById('teach-account').value = '600-222222'; document.getElementById('teach-date').value = '2025-12-31'"); site.click("document.querySelector('#teach .primary')")
        site.wait("!document.getElementById('teach').open")
        bank.click("document.getElementById('every')")
        if calendar: bank.click("document.querySelectorAll('.day')[30]")
        else: bank.type("document.getElementById('day')", "31/12/2025")
        bank.click("document.getElementById('show')"); bank.click("document.getElementById('file')")
        if calendar:
            site.wait("failed.balances?.text.includes('לוח שנה')")
            trail = "\n".join(site.js("failed.balances.trail"))
            assert "כל החשבונות" in trail and "דצמבר 2025" in trail and "<--" in trail and "סודי" not in trail and "777" not in trail and not site.js("taught.balances"), trail
    site.wait("taught.balances?.whole && taught.balances.dated && !failed.balances")

def test_bank_calendar(folder, chrome, site, bank):
    bank.go("Page.navigate", url="https://biz2.bankhapoalim.co.il/ngb"); bank.wait("location.pathname === '/ngb' && document.readyState === 'complete'")
    def start():
        site.wait("!learning && document.querySelector('.report button').textContent !== 'ביטול הלימוד'")
        site.click("document.querySelector('.report button')")
        site.js("document.getElementById('teach-whole').checked || document.getElementById('teach-whole').click(); document.getElementById('teach-date').value = '2026-11-30'"); site.click("document.querySelector('#teach .primary')")
        site.wait("!document.getElementById('teach').open")
        for find in ("#who", "#every", "#every", "#who", "#when", "#open-cal", ".ngb-dp-arrow-btn"): bank.click(f"document.querySelector('{find}')")
        time.sleep(.3)
    # The mark is on already, so one press takes it off, and that is refused
    site.click("document.querySelector('.report button')")
    site.js("document.getElementById('teach-whole').click(); document.getElementById('teach-date').value = '2026-11-30'"); site.click("document.querySelector('#teach .primary')")
    site.wait("!document.getElementById('teach').open")
    bank.click("document.getElementById('who')"); bank.click("document.getElementById('every')"); bank.click("document.getElementById('file')")
    site.wait("failed.balances?.text.includes('לא היה מסומן')"); bank.js("localStorage.all = '1'")
    start(); bank.click("document.querySelector('[aria-label=\"29/11/2026\"] .rb-day')")
    site.wait(f"{STATUS}.includes('תאריך שונה')")
    start()
    bank.click("document.querySelector('[aria-label=\"30/11/2026\"] .rb-day')"); bank.click("document.getElementById('ok')")
    bank.click("document.getElementById('show')"); bank.click("document.getElementById('file')")
    site.wait("taught.balances?.whole && taught.balances.dated")
    site.js("rows = ['2025-02-28', '2026-12-01', '2024-06-30'].map(emptyRow); for (const r of rows) r.want.portfolio = false; draw(); document.getElementById('run').click()")
    site.wait("running"); site.wait("!running", 45)
    files = {p.name: p.read_text("utf-8") for p in (folder / "downloads/דוחות בנקים").iterdir()}
    assert sorted(files) == [f"כל החשבונות - {d}.xls" for d in ("01-12-2026", "28-02-2025")], [list(files), site.js(STATUS)]
    assert "01/12/2026" in files["כל החשבונות - 01-12-2026.xls"] and "28/02/2025" in files["כל החשבונות - 28-02-2025.xls"], files
    assert "לא מאפשר לבחור את התאריך" in site.js(STATUS), site.js(STATUS)
    bank.js("localStorage.all = '0'") # and now it is off
    site.js("rows = [emptyRow('2025-03-31')]; rows[0].want.portfolio = false; draw(); document.getElementById('run').click()")
    site.wait("running"); site.wait("!running", 30)
    assert site.js("rows[0].state.balances.state") == "saved" and bank.js("localStorage.all") == "1", site.js(STATUS)

def closed_calendar(folder, site, bank, way):
    bank.go("Page.navigate", url=f"https://biz2.bankhapoalim.co.il/ngb-{way}"); bank.wait(f"location.pathname === '/ngb-{way}' && document.readyState === 'complete'")
    site.click("document.querySelector('.report button')")
    site.js("document.getElementById('teach-whole').click(); document.getElementById('teach-date').value = '2026-11-30'"); site.click("document.querySelector('#teach .primary')")
    site.wait("!document.getElementById('teach').open")
    for find in ("#who", "#every", "#every", "#who", "#when", "#open-cal", ".ngb-dp-arrow-btn"): bank.click(f"document.querySelector('{find}')")
    bank.click("document.querySelector('[aria-label=\"30/11/2026\"] .rb-day')"); bank.click("document.getElementById('ok')")
    bank.click("document.getElementById('show')"); bank.click("document.getElementById('file')")
    site.wait("taught.balances?.whole && taught.balances.dated && taught.balances.trail.length > 5")
    site.js("rows = [emptyRow('2026-11-17')]; rows[0].want.portfolio = false; draw(); document.getElementById('run').click()")
    site.wait("running"); site.wait("!running", 40)
    files = [p.read_text("utf-8") for p in (folder / "downloads/דוחות בנקים").iterdir()] if (folder / "downloads/דוחות בנקים").exists() else []
    assert len(files) == 1 and "17/11/2026" in files[0], [files, site.js(STATUS)]
def test_calendar_by_picture(folder, chrome, site, bank): closed_calendar(folder, site, bank, "icon")
def test_calendar_by_typing(folder, chrome, site, bank): closed_calendar(folder, site, bank, "type")

# Taught once with "all the accounts", and then every account comes down alone, although the bank remembers the marks
def test_each_account(folder, chrome, site, bank):
    pick(site); bank.go("Page.navigate", url="https://biz2.bankhapoalim.co.il/ngb-accounts"); bank.wait("location.pathname === '/ngb-accounts' && document.readyState === 'complete'")
    site.click("document.querySelector('.report button')")
    site.js("document.getElementById('teach-whole').click(); document.getElementById('teach-date').value = '2026-11-30'"); site.click("document.querySelector('#teach .primary')")
    site.wait("!document.getElementById('teach').open")
    for find in ("#who", "#every", "#every", "#who", "#when", "#open-cal", ".ngb-dp-arrow-btn"): bank.click(f"document.querySelector('{find}')")
    bank.click("document.querySelector('[aria-label=\"30/11/2026\"] .rb-day')"); bank.click("document.getElementById('ok')")
    bank.click("document.getElementById('show')"); bank.click("document.getElementById('file')")
    site.wait("taught.balances?.split")
    bank.js("localStorage.marks = JSON.stringify(['12-601-333333', '12-600-222222']); localStorage.stale = '1'; localStorage.strict = '1'") # left from a visit of the user
    site.js("document.getElementById('all-date').value = '2026-11-17'; document.getElementById('all').click()"); site.wait("running"); site.wait("!running", 30)
    assert site.js("rows.map(r => [r.account, r.date])") == [[a, "2026-11-17"] for a in ("600-111111", "600-222222", "601-333333")], [site.js("rows"), site.js(STATUS)]
    site.js("for (const r of rows) r.want.portfolio = false; document.getElementById('run').click()")
    site.wait("running"); site.wait(f"!running && {STATUS}.includes('האקסל')", 55)
    saved = {name: text for name, text in site.js(SAVED).items() if not name.endswith("xlsx")}
    assert sorted(saved) == [f"{a} - 17-11-2026.xls" for a in ("600-111111", "600-222222", "601-333333")], [list(saved), site.js(STATUS)]
    for name, text in saved.items(): assert "17/11/2026" in text and [a for a in ("600-111111", "600-222222", "601-333333") if a in text] == [name[:10]], [name, text]
    book = site.js("Combine.sheets([...results.values()])")
    assert book[0]["name"] == "טבלה מרכזת" and book[0]["head"] == ["מספר חשבון", "שקל", "דולר", "אירו", "תאריך"] and [l[:2] for l in book[0]["lines"]] == [["12-600-111111", 99], ["12-600-222222", 99], ["12-601-333333", 99]], book[0]
    # The page was loaded for teaching, for the list, for the first account, and once more after a file of another account
    assert bank.js("localStorage.loads") == "5" and bank.js("localStorage.days") == "3", [bank.js("localStorage.loads"), bank.js("localStorage.days")]
    nothing_in_chrome(folder)

def load_all(site):
    site.js("document.getElementById('all-date').value = '2025-11-30'; document.getElementById('all').click()")
    site.wait("running"); site.wait("!running", 40)

def test_all_accounts(folder, chrome, site, bank):
    teach(site, bank, 0, "document"); site.wait("taught.balances?.listed")
    load_all(site); site.shot("all")
    assert site.js("rows.map(r => [r.account, r.date, r.want.balances, r.want.portfolio])") == [[a, "2025-11-30", True, False] for a in ("600-111111", "600-222222", "601-333333")], site.js(STATUS)
    assert not (folder / "downloads/דוחות בנקים").exists(), "nothing comes down before the user approves"
    site.js("document.getElementById('run').click()")
    site.wait("running"); site.wait("!running", 60)
    files = {p.name: p.read_text() for p in (folder / "downloads/דוחות בנקים").iterdir()}
    assert files == {f"{a} - 30-11-2025.xls": f"12-{a}|30/11/2025" for a in ("600-111111", "600-222222", "601-333333")}, files

def test_long_list(folder, chrome, site, bank):
    bank.go("Page.navigate", url="https://biz2.bankhapoalim.co.il/long"); bank.wait("location.pathname === '/long' && document.readyState === 'complete'")
    teach(site, bank, 0, "document"); site.wait("taught.balances?.listed")
    load_all(site)
    assert site.js("rows.map(r => r.account)") == ["600-111111", "600-222222", "601-333333"] + [f"700-{500000 + i}" for i in range(1, 30)], [site.js("rows.map(r => r.account)"), site.js(STATUS)]
    site.js("rows = rows.slice(-1); draw(); document.getElementById('run').click()") # one that is far down the list
    site.wait("running"); site.wait("!running", 40)
    assert [p.read_text() for p in (folder / "downloads/דוחות בנקים").iterdir()] == ["12-700-500029|30/11/2025"], site.js(STATUS)

def test_unknown_account(folder, chrome, site, bank):
    teach(site, bank, 0, "document"); site.wait("taught.balances")
    site.js("rows[0].want.portfolio = false; draw()")
    run(site, [["999999", "15/10/2025"]])
    site.wait("running"); site.wait("!running", 60)
    assert site.js("rows[0].state.balances.state") == "unsaved" and "החשבון לא נמצא" in site.js(STATUS), site.js(STATUS)
    assert not (folder / "downloads/דוחות בנקים").exists()

def test_signed_out(folder, chrome, site, bank):
    teach(site, bank, 0, "document"); site.wait("taught.balances")
    run(site, [["600-111111", "30/11/2025"], ["600-222222", "30/11/2025"]][:1])
    site.wait(f"{STATUS}.includes('קודם מלמדים את: שווי תיק')")
    site.js("rows = ['600-111111', '600-222222'].map(account => ({ ...emptyRow('2025-11-30'), account })); for (const r of rows) r.want.portfolio = false; draw(); document.getElementById('run').click()")
    site.wait("rows[0].state.balances?.state === 'working'")
    bank.go("Page.navigate", url="https://login.bankhapoalim.co.il/ng-portals/auth/he/")
    site.wait("!running", 60)
    assert site.js("rows.every(r => r.state.balances.state === 'unsaved')") and "החיבור לבנק נסגר" in site.js(STATUS), site.js(STATUS)

def main(test, folder, port):
    chrome, tabs = Chrome(folder, port), []
    try:
        shutil.copytree(root / "extension", folder / "extension")
        chrome.call("Extensions.loadUnpacked", path=str(folder / "extension"))
        Tab(chrome, "https://login.bankhapoalim.co.il/ng-portals/auth/he/")
        site = Tab(chrome, SITE); tabs.append(site)
        site.wait("extension && !document.getElementById('open-bank').disabled")
        assert not site.js("connected"), "the sign-in page is not a connected bank"
        bank = Tab(chrome, BANK); tabs.append(bank)
        site.js("refresh()"); site.wait("connected")
        test(folder, chrome, site, bank)
        errors = [e["params"] for e in chrome.events if e["method"] == "Runtime.exceptionThrown"]
        assert not errors, errors
    except Exception:
        for tab in tabs: print(tab.js("location.href + ' ' + document.body.innerText.slice(0, 1500) + (document.querySelector('iframe')?.contentDocument?.body?.innerHTML.slice(0, 500) ?? '')"))
        raise
    finally:
        chrome.process.kill(); chrome.process.wait()

class Server(http.server.ThreadingHTTPServer):
    def handle_error(self, *args): pass # Chrome drops connections when it is closed

TESTS = {name[5:]: value for name, value in list(globals().items()) if name.startswith("test_")}
if not only: # every test in a process and a Chrome of its own, six at a time
    from concurrent.futures import ThreadPoolExecutor
    def alone(name):
        process = subprocess.Popen([sys.executable, __file__, name, *sys.argv[1:2]], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8", env={**os.environ, "PYTHONUTF8": "1"})
        try: text = process.communicate(timeout=60)[0]
        except subprocess.TimeoutExpired:
            subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"], capture_output=True) # with its Chrome
            text = "stopped after 60 seconds\n" + process.communicate()[0]
        print("FAIL" if process.returncode else "ok  ", name, "\n" + text if process.returncode else "", flush=True)
        return process.returncode
    with ThreadPoolExecutor(6) as pool: sys.exit(any(list(pool.map(alone, TESTS))))

with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as temp:
    temp = Path(temp)
    subprocess.run([OPENSSL, "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "2", "-subj", "/CN=test", "-keyout", str(temp / "k.pem"), "-out", str(temp / "c.pem")], check=True, capture_output=True)
    server = Server(("127.0.0.1", 0), Handler)
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); context.load_cert_chain(temp / "c.pem", temp / "k.pem")
    server.socket = context.wrap_socket(server.socket, server_side=True, do_handshake_on_connect=False)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    main(TESTS[only], temp, server.server_port)
