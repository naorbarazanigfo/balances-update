"use strict";
// Every row is one account and date. Nothing typed here, and nothing that came from the bank, is stored or sent to a server.
const TAG = "balances-update";
const $ = id => document.getElementById(id);
const make = (tag, props = {}, ...inside) => { const node = Object.assign(document.createElement(tag), props); node.append(...inside); return node; };
const NAMES = { waiting: "ממתין", working: "בהורדה…", saved: "ירד", unsaved: "לא ירד", check: "לבדיקה" };

let bank = BANKS[0], extension = null, taught = {}, failed = {}, connected = false, site = "", running = false, learning = null;
let rows = [], drawnSide = "";
const results = new Map(); // what came from the bank, for the combined Excel
const jobs = new Map(); // job id -> { rows, report, bank, account, date }. One file may serve many rows
const WHOLE = "כל החשבונות";
let reading = Promise.resolve(); // files that are now being read into the combined Excel

// ---- The extension
const asked = new Map();
function ask(type, more = {}, limit = 60000) {
  const id = crypto.randomUUID();
  window.postMessage({ ...more, type, id, tag: TAG, from: "site" }, location.origin);
  return new Promise(done => { asked.set(id, done); setTimeout(() => { if (asked.delete(id)) done({ error: "התוסף לא ענה. מרעננים את הדף ומנסים שוב." }); }, limit); });
}
window.addEventListener("message", e => {
  if (e.source !== window || e.data?.tag !== TAG || e.data.from !== "extension") return;
  const m = e.data;
  if (m.type === "answer") { asked.get(m.id)?.(m); asked.delete(m.id); }
  if (m.type === "job") jobNews(m);
  if (m.type === "file") store(m);
  if (m.type === "done") reading.then(finish);
  if (m.type === "taught") {
    learning = null;
    const { title } = REPORTS.find(r => r.id === m.report);
    say(m.error ?? `"${title}" נלמד. כדאי לנסות אותו עכשיו עם חשבון אחר, ולבדוק את הקובץ.`
      + (m.dated ? "" : "\nלא נבחר תאריך בלימוד, ולכן אפשר להוריד אותו רק להיום.")
      + (m.listed || m.whole ? "" : "\nהחשבון לא נבחר מרשימה, ולכן אי אפשר לטעון את כל החשבונות ביוזר.")
      + (m.checked ? "" : "\nהבנק לא הציג את מספר החשבון לפני ההורדה, ולכן כל קובץ יסומן לבדיקה."), Boolean(m.error) || !m.dated || !m.checked);
    refresh();
  }
});
async function refresh() {
  if (!extension || bank.soon) return drawSide();
  const at = bank, answer = await ask("status", { bank: at.id });
  if (at !== bank || answer.error) return;
  ({ taught, connected, failed = {}, site = "" } = answer);
  if (answer.teaching !== undefined) learning = answer.teaching;
  drawSide();
}
let first = true;
async function connect() {
  const answer = await ask("hello", {}, 5000);
  extension = answer.version ?? null;
  learning = answer.teaching ?? null;
  const old = extension && extension !== LATEST;
  $("extension-state").textContent = !extension ? "התוסף לא מותקן. בלעדיו אי אפשר להוריד." : old ? `מותקנת גרסה ${extension}, ויש גרסה ${LATEST}. צריך לעדכן.` : `מותקן, גרסה ${extension}.`;
  $("extension-state").className = !extension || old ? "warn" : "";
  if (extension || first) $("how-install").open = !extension;
  first = false;
  $("manage").hidden = !extension;
  refresh();
  if (!extension) setTimeout(connect, 3000);
}
addEventListener("focus", () => { if (extension) refresh(); });

// ---- The table
const isoDay = d => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
const reports = () => bank.reports.filter(r => !r.soon);
const emptyRow = (date = "") => ({ account: "", date, want: Object.fromEntries(REPORTS.filter(r => !r.soon).map(r => [r.id, true])), state: {} });
const goodAccount = text => /^\d+([ /-]\d+)*$/.test(text) && text.replace(/\D/g, "").length >= 5;
function readDate(text) {
  const m = text.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/), iso = m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : text.trim();
  return /^\d{4}-\d\d-\d\d$/.test(iso) && !isNaN(Date.parse(iso)) && new Date(iso).toISOString().startsWith(iso) ? iso : "";
}
function say(text, bad = false) { $("status").textContent = text; $("status").classList.toggle("warn", bad); }

function draw() {
  $("head").replaceChildren(make("tr", {}, make("th", { className: "num", textContent: "שורה" }), ...["מספר חשבון", "תאריך", ...reports().map(r => r.title)].map(textContent => make("th", { scope: "col", textContent }))));
  $("body").replaceChildren(...rows.map((row, r) => {
    const field = (key, props) => {
      const input = make("input", { value: row[key], autocomplete: "off", disabled: running, ...props });
      input.addEventListener("input", () => { row[key] = input.value.trim(); input.removeAttribute("aria-invalid"); if (Object.keys(row.state).length) { row.state = {}; drawStates(row, r); } });
      input.addEventListener("paste", e => paste(e, r));
      return make("td", {}, input);
    };
    const remove = make("button", { type: "button", className: "icon", textContent: "×", title: `מחיקת שורה ${r + 1}`, disabled: running });
    remove.setAttribute("aria-label", remove.title);
    remove.addEventListener("click", () => { rows.splice(r, 1); if (!rows.length) rows.push(emptyRow()); draw(); });
    const account = field("account", { dir: "ltr", inputMode: "numeric" }), date = field("date", { type: "date", max: isoDay(new Date()) });
    account.firstChild.setAttribute("aria-label", `מספר חשבון, שורה ${r + 1}`);
    date.firstChild.setAttribute("aria-label", `תאריך, שורה ${r + 1}`);
    return make("tr", {}, make("th", { className: "num", scope: "row" }, `${r + 1} `, remove), account, date, ...reports().map(report => make("td", { id: `at-${r}-${report.id}` })));
  }));
  rows.forEach(drawStates);
  $("run").disabled = $("all").disabled = $("all-date").disabled = running;
  $("all-date").max = isoDay(new Date());
  drawFolder();
  $("stop").hidden = !running;
  $("add").disabled = $("clear").disabled = running;
}
function drawStates(row, r) {
  for (const report of reports()) {
    const td = $(`at-${r}-${report.id}`), now = row.state[report.id];
    if (!td) continue;
    td.className = "check " + (now?.state === "check" ? "check-it" : now?.state ?? "");
    td.title = now?.text ?? now?.file ?? "";
    const box = make("input", { type: "checkbox", checked: row.want[report.id], disabled: running });
    box.setAttribute("aria-label", `${report.title}, שורה ${r + 1}`);
    box.addEventListener("change", () => { row.want[report.id] = box.checked; });
    td.replaceChildren(box, now ? " " + NAMES[now.state] : "");
  }
}
// Lines from Excel: an account and a date
function paste(e, r) {
  const lines = e.clipboardData.getData("text").replace(/\r/g, "").replace(/\n$/, "").split("\n").map(line => line.split("\t"));
  if (lines.length < 2 && lines[0].length < 2) return;
  e.preventDefault();
  lines.forEach(([account, date = ""], i) => {
    while (rows.length <= r + i) rows.push(emptyRow(rows.at(-1).date));
    const row = rows[r + i];
    row.account = account.trim(); row.state = {};
    if (date.trim()) row.date = readDate(date);
  });
  draw();
}

// ---- Every account of the user. They only fill the table, and the user starts the download
$("all").addEventListener("click", async () => {
  const date = $("all-date").value;
  if (!extension) return say("קודם מתקינים את התוסף.", true);
  if (learning) return say("קודם מסיימים את הלימוד, או מבטלים אותו.", true);
  if (!date || date > isoDay(new Date())) return say("בוחרים תאריך לכל החשבונות, עד היום.", true);
  await refresh();
  const known = reports().filter(report => taught[report.id] && (!taught[report.id].whole || taught[report.id].split)), whole = reports().filter(report => taught[report.id]?.whole && !taught[report.id].split);
  if (!known.length && whole.length) {
    rows = [{ ...emptyRow(date), want: Object.fromEntries(reports().map(r => [r.id, whole.includes(r)])) }];
    draw();
    return say(`${whole.map(r => r.title).join(", ")}: הקובץ כולל את כל החשבונות, ולכן מספיקה שורה אחת עם תאריך. לוחצים "הורדה מהבנק".`);
  }
  if (!known.length) return say(`קודם מלמדים את: ${reports().map(r => r.title).join(", ")}.`, true);
  if (rows.some(row => row.account) && !confirm("החשבונות שבטבלה יוחלפו בכל החשבונות ביוזר. להמשיך?")) return;
  running = true; draw(); drawSide();
  say("קוראים את רשימת החשבונות בבנק. לא נוגעים בלשונית הבנק.");
  const answer = await ask("accounts", { bank: bank.id, reports: known.map(r => r.id), date }, 300000);
  running = false;
  if (answer.error) { draw(); drawSide(); return say(answer.error, true); }
  const all = [...new Set(known.flatMap(r => answer.lists[r.id].accounts))];
  rows = all.map(account => ({ ...emptyRow(date), account, want: Object.fromEntries(reports().map(r => [r.id, whole.includes(r) || Boolean(answer.lists[r.id]?.accounts.includes(account))])) }));
  draw(); drawSide();
  const unread = Math.max(...known.map(r => answer.lists[r.id].unread)), untaught = reports().filter(r => !taught[r.id]);
  say(`נמצאו ${all.length} חשבונות. בודקים שזה המספר שמופיע בבנק, ולוחצים "הורדה מהבנק".`
    + (unread ? `\nב-${unread} שורות ברשימה של הבנק לא זוהה מספר חשבון, והן לא נכנסו.` : "")
    + (untaught.length ? `\nעוד לא נלמד, ולכן לא סומן: ${untaught.map(r => r.title).join(", ")}.` : ""), Boolean(unread));
});

// ---- The folder
let folder = null;
function drawFolder() {
  $("folder").hidden = !Saver.supported;
  $("folder").disabled = running;
  $("folder").textContent = folder ? "החלפת תיקייה" : "בחירת תיקייה";
  $("folder-name").textContent = folder ? `שומרים בתיקייה: ${folder.name}` : 'לא נבחרה תיקייה. הקבצים יישמרו בהורדות של כרום, בתיקייה "דוחות בנקים".';
}
$("folder").addEventListener("click", async () => {
  try { folder = await Saver.pick(); } catch { return; } // the picker was closed
  Saver.remember(folder).catch(() => {});
  drawFolder();
});
if (Saver.supported) Saver.recall().then(handle => { if (handle && !folder) { folder = handle; drawFolder(); } }).catch(() => {});
const split = name => { const m = name.match(/^(.*)\.([^.]+)$/); return m ? [m[1], m[2]] : [name, "bin"]; };
async function store(m) {
  let name = null;
  if (m.account) {
    const sheets = await Xlsx.read(Uint8Array.from(atob(m.data), c => c.charCodeAt(0))).catch(() => null);
    // A file without the date is refused only at first. The second time it comes down, and the line says to look at it.
    if (Combine.whose(sheets ?? [], m.account) === "other" || (!m.again && sheets && !Combine.hasDate(sheets, m.date))) return window.postMessage({ type: "stored", id: m.id, name, wrong: true, tag: TAG, from: "site" }, location.origin);
  }
  try { name = await Saver.save(folder, ...split(m.name), new Blob([Uint8Array.from(atob(m.data), c => c.charCodeAt(0))])); }
  catch { /* the file stays in Chrome's folder, and the row says so */ }
  window.postMessage({ type: "stored", id: m.id, name, tag: TAG, from: "site" }, location.origin);
}

// ---- Downloading
const filled = row => row.account || (row.date && onlyWhole(row));
const onlyWhole = row => { const wanted = reports().filter(r => row.want[r.id]); return wanted.length > 0 && wanted.every(r => taught[r.id]?.whole); };
function problem() {
  if (!extension) return "קודם מתקינים את התוסף.";
  if (learning) return "קודם מסיימים את הלימוד, או מבטלים אותו.";
  const used = rows.filter(filled);
  if (!used.length) return "צריך למלא לפחות שורה אחת.";
  for (const row of used) {
    const r = rows.indexOf(row), mark = c => $("body").rows[r].cells[c].firstChild.setAttribute("aria-invalid", "true");
    if ((row.account || !onlyWhole(row)) && !goodAccount(row.account)) { mark(1); return `שורה ${r + 1}: מספר החשבון צריך לפחות 5 ספרות. אפשר גם עם סניף, למשל 600-123456.`; }
    if (!row.date) { mark(2); return `שורה ${r + 1}: חסר תאריך.`; }
    if (row.date > isoDay(new Date())) { mark(2); return `שורה ${r + 1}: התאריך עוד לא הגיע.`; }
  }
  const wanted = reports().filter(report => used.some(row => row.want[report.id]));
  if (!wanted.length) return "צריך לסמן לפחות דוח אחד.";
  const missing = wanted.filter(report => !taught[report.id]);
  if (missing.length) return `קודם מלמדים את: ${missing.map(m => m.title).join(", ")}.`;
  return "";
}
$("run").addEventListener("click", async () => {
  // First, because Chrome shows its question only right after a press
  if (folder && !await Saver.allowed(folder).catch(() => false) && !await Saver.allow(folder).catch(() => false)) return say("אין הרשאה לשמור בתיקייה. לוחצים שוב ומאשרים, או בוחרים תיקייה אחרת.", true);
  await refresh();
  const wrong = problem();
  if (wrong) return say(wrong, true);
  jobs.clear();
  const list = [], seen = new Map();
  for (const row of rows.filter(filled)) for (const report of reports().filter(x => row.want[x.id])) {
    const account = taught[report.id].whole && !(taught[report.id].split && row.account) ? WHOLE : row.account, same = [account, row.date, report.id].join("|");
    if (row.state[report.id]?.state === "saved") continue; // only what is still missing
    row.state[report.id] = { state: "waiting" };
    if (seen.has(same)) { seen.get(same).push(row); continue; }
    const id = crypto.randomUUID(), served = [row];
    seen.set(same, served);
    jobs.set(id, { rows: served, report, bank, account, date: row.date });
    list.push({ id, bank: bank.id, report: report.id, title: report.title, account, date: row.date, folder: Boolean(folder) });
  }
  if (!list.length) return say("הכול כבר ירד. כדי להוריד שוב, משנים את השורה או מנקים את הטבלה.");
  running = true;
  draw(); drawSide();
  say(`מורידים ${list.length} דוחות. לא נוגעים בלשונית הבנק עד הסוף.`);
  const answer = await ask("run", { jobs: list });
  if (answer.error) {
    for (const job of jobs.values()) for (const row of job.rows) delete row.state[job.report.id];
    running = false; draw(); drawSide();
    say(answer.error, true);
  }
});
$("stop").addEventListener("click", () => { ask("stop"); say("עוצרים…"); });
function jobNews(m) {
  const job = jobs.get(m.id);
  if (!job) return;
  const { report } = job, sure = m.state !== "saved" || m.checked;
  for (const row of job.rows) row.state[report.id] = { state: sure ? m.state : "check", file: m.file, text: sure ? m.text ?? (m.outside ? `לא הצלחנו להעביר לתיקייה שבחרתם. הקובץ בהורדות של כרום, בתיקייה "דוחות בנקים".` : undefined) : `${m.file}: הבנק לא הציג את מספר החשבון לפני ההורדה. פותחים את הקובץ ובודקים.` };
  if (m.state === "saved") {
    reading = reading.then(async () => {
      // The file itself is better than the screen, which may show only a part
      const sheets = m.content ? await Xlsx.read(Uint8Array.from(atob(m.content), c => c.charCodeAt(0))).catch(() => null) : null;
      // The report was asked for one account, so the file itself has to say that it is of this account only
      const whose = m.alone ? Combine.whose(sheets ?? [], job.account) : "same";
      if (whose !== "same") for (const row of job.rows) { row.state[report.id] = { state: "check", file: m.file, text: whose === "other" ? `${m.file}: בקובץ מופיע חשבון אחר, ולכן הוא לא נכנס לאקסל.` : `${m.file}: לא מצאנו בקובץ את מספר החשבון. פותחים אותו ובודקים.` }; drawStates(row, rows.indexOf(row)); }
      if (whose === "other") return;
      if (m.alone && whose === "same" && !Combine.hasDate(sheets, job.date)) for (const row of job.rows) { row.state[report.id] = { state: "check", file: m.file, text: `${m.file}: התאריך שביקשתם לא מופיע בתוך הקובץ. פותחים אותו ובודקים.` }; drawStates(row, rows.indexOf(row)); }
      const inside = Combine.fromSheets(sheets ?? []), fromFile = inside.length > 0;
      results.set([job.bank.id, job.account, job.date, report.id].join("|"), { bank: job.bank.name, account: job.account, date: job.date, report: report.title, file: m.file, fromFile, tables: fromFile ? inside : m.tables ?? [] });
      drawExcel();
    });
  }
  for (const row of job.rows) drawStates(row, rows.indexOf(row));
}
async function finish() {
  running = false;
  draw(); refresh();
  const all = [...jobs.values()].map(({ rows: served, report }) => ({ r: rows.indexOf(served[0]) + 1, report, ...served[0].state[report.id] }));
  const lines = [`ירדו ${all.filter(j => j.file).length} מתוך ${all.length} דוחות.`];
  for (const j of all) if (j.text) lines.push(`שורה ${j.r}, ${j.report.title}: ${j.text}`);
  const bad = lines.length > 1;
  if (folder && all.some(j => j.file)) {
    try { lines.push(`האקסל המרוכז נשמר בתיקייה: ${await Saver.save(folder, excelName(), "xlsx", book())}`); }
    catch { lines.push('האקסל לא נשמר בתיקייה. אפשר להוריד אותו בכפתור "הורדת אקסל".'); }
  }
  say(lines.join("\n"), bad);
}

// ---- The combined Excel
function drawExcel() {
  const items = [...results.values()], none = items.filter(item => !item.tables.length), screen = items.filter(item => item.tables.length && !item.fromFile);
  $("excel").disabled = !items.length;
  $("excel-note").textContent = !items.length ? "אחרי ההורדה אפשר להוריד כאן קובץ אחד עם כל החשבונות: גיליון לכל דוח, ובו שורות לפי חשבון."
    : `באקסל יש ${items.length} דוחות. הנתונים נשמרים כאן רק עד סגירת הדף.`
      + (screen.length ? ` לא הצלחנו לקרוא את הקובץ, ולכן השורות נלקחו מהמסך של הבנק, ואולי הן חלקיות: ${screen.map(i => `${i.account} ${i.report}`).join(", ")}.` : "")
      + (none.length ? ` לא נמצאה טבלה בקובץ או במסך עבור: ${none.map(i => `${i.account} ${i.report}`).join(", ")}. לאלה יש רק את הקובץ של הבנק.` : "");
}
const book = () => Xlsx.make(Combine.sheets([...results.values()]));
const excelName = () => `דוחות בנקים ${isoDay(new Date()).split("-").reverse().join("-")}`;
$("excel").addEventListener("click", () => {
  const link = make("a", { href: URL.createObjectURL(book()), download: excelName() + ".xlsx" });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
});

// ---- The side: the bank and teaching
function drawSide() {
  if (bank.soon) return;
  $("bank-state").textContent = !extension ? "צריך קודם להתקין את התוסף." : connected ? "יש לשונית פתוחה של הבנק" + (site ? `, בכתובת ${site}.` : ".") : "אין לשונית מחוברת. פותחים את הבנק ומתחברים.";
  $("bank-state").className = extension && !connected ? "warn" : "";
  $("open-bank").disabled = !extension;
  $("open-bank").textContent = connected ? "מעבר לבנק" : "פתיחת הבנק";
  // Only when something changed: a button that is replaced during a press loses it
  const now = JSON.stringify([bank.id, taught, failed, learning, running, extension]);
  if (now === drawnSide) return;
  drawnSide = now;
  $("reports").replaceChildren(...bank.reports.map(report => {
    const known = taught[report.id], now = learning?.bank === bank.id && learning.report === report.id;
    const text = report.soon ? "בהמשך." : now ? "בלימוד עכשיו, בלשונית הבנק." : !known ? "עוד לא נלמד." : `נלמד ב-${known.on.split("-").reverse().join("/")}.` + (known.split ? " כל חשבון בקובץ נפרד, או כולם יחד." : known.whole ? " כל החשבונות בקובץ אחד." : "") + (known.dated ? "" : " רק להיום.");
    const box = make("div", { className: "report" }, make("b", { textContent: report.title }), make("p", { textContent: text, className: !report.soon && !known && !now ? "warn" : "" }));
    if (report.soon) return box;
    const why = failed[report.id];
    if (why && !now) box.append(make("p", { className: "warn", textContent: "הלימוד האחרון לא נשמר: " + why.text }),
      make("details", {}, make("summary", { textContent: "מה התוסף זיהה" }), make("div", {}, make("p", { textContent: "בלי שמות, מספרים וסכומים. אפשר להעתיק ולשלוח לתיקון." }), make("pre", { textContent: `גרסה ${extension}\n` + (why.trail.join("\n") || "שום לחיצה") }))));
    // How it was taught, without any text of the bank: for finding out where a run stopped
    if (known?.trail && !now) box.append(make("details", {}, make("summary", { textContent: "השלבים שנלמדו" }), make("div", {}, make("pre", { textContent: `גרסה ${extension}\n${known.trail.join("\n")}` }))));
    const button = make("button", { type: "button", textContent: now ? "ביטול הלימוד" : known ? "לימוד מחדש" : "לימוד", disabled: !extension || running || Boolean(learning && !now) });
    button.addEventListener("click", () => (now ? ask("cancel") : openTeach(report)));
    box.append(button);
    return box;
  }));
}
$("open-bank").addEventListener("click", async () => { const { error } = await ask("open", { bank: bank.id }); if (error) say(error, true); });
$("manage").addEventListener("click", () => ask("manage"));

let toTeach = null;
function openTeach(report) {
  toTeach = report;
  $("teach-title").textContent = `לימוד: ${report.title}`;
  $("teach-error").textContent = "";
  $("teach-date").max = isoDay(new Date());
  drawTeach();
  $("teach-site").textContent = site ? ` עכשיו זו הלשונית בכתובת ${site}, האחרונה שהייתה פתוחה מולכם.` : "";
  $("teach").showModal();
}
function drawTeach() {
  const whole = $("teach-whole").checked;
  $("teach-account-box").hidden = $("teach-pick").hidden = whole;
  $("teach-account").required = !whole;
}
$("teach-whole").addEventListener("change", drawTeach);
$("teach-cancel").addEventListener("click", () => $("teach").close());
$("teach").addEventListener("submit", async e => {
  e.preventDefault();
  const account = $("teach-account").value.trim(), date = $("teach-date").value, error = text => { $("teach-error").textContent = text; };
  const whole = $("teach-whole").checked;
  if (!whole && !goodAccount(account)) return error("מספר החשבון צריך לפחות 5 ספרות. אפשר גם עם סניף, למשל 600-123456.");
  const [start] = $("teach").getElementsByClassName("primary");
  start.disabled = true;
  const answer = await ask("teach", { bank: bank.id, report: toTeach.id, title: toTeach.title, account, date, whole }, 90000);
  start.disabled = false;
  if (answer.error) return error(answer.error);
  learning = { bank: bank.id, report: toTeach.id };
  $("teach").close();
  drawSide();
});

// ---- The menu and the header
function drawBanks() {
  $("banks").replaceChildren(...BANKS.map(b => {
    const button = make("button", { type: "button", disabled: running }, b.name, ...(b.soon ? [make("small", { textContent: "בהמשך" })] : []));
    if (b === bank) button.setAttribute("aria-current", "page");
    button.addEventListener("click", () => { if (running) return; bank = b; show(); });
    return button;
  }));
}
function show() {
  drawBanks();
  $("soon").hidden = !bank.soon;
  $("ready").hidden = Boolean(bank.soon);
  if (bank.soon) { $("soon").querySelector("h2").textContent = "בנק " + bank.name; return; }
  $("bank-title").textContent = "בנק " + bank.name;
  draw(); drawExcel(); refresh();
}
function drawHeader() {
  const svg = document.querySelector(".logo svg");
  svg.setAttribute("viewBox", Logo.viewBox);
  svg.firstElementChild.setAttribute("d", Logo.path);
  const list = $("theme-list"), toggle = $("themes").querySelector("button");
  const open = on => { list.hidden = !on; toggle.setAttribute("aria-expanded", on); };
  for (const { id, label, colors } of Theme.LIST) {
    const swatch = make("span", { className: "swatch" }, ...colors.map(color => { const i = make("i"); i.style.background = color; return i; }));
    const choice = make("button", { type: "button" }, swatch, label);
    choice.setAttribute("aria-pressed", id === Theme.current());
    choice.addEventListener("click", () => {
      Theme.set(id);
      for (const other of list.children) other.setAttribute("aria-pressed", other === choice);
    });
    list.append(choice);
  }
  toggle.addEventListener("click", () => open(list.hidden));
  document.addEventListener("pointerdown", e => { if (!$("themes").contains(e.target)) open(false); });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && !list.hidden) { open(false); toggle.focus(); } });
}
$("add").addEventListener("click", () => { rows.push(emptyRow(rows.at(-1).date)); draw(); $("body").lastChild.querySelector("input").focus(); });
$("clear").addEventListener("click", () => { if (rows.some(row => row.account) && !confirm("לנקות את הטבלה?")) return; rows = [emptyRow()]; draw(); say(""); });
addEventListener("beforeunload", e => { if (running) e.preventDefault(); });

rows = [emptyRow()];
drawHeader();
show();
connect();
