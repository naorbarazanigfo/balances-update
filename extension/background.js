"use strict";
// Teaching a report, and downloading it again for other accounts and dates.
// What was taught is kept in this browser only. Everything the extension does in the bank is a repetition of the user's own presses.
const SITE = "https://naorbarazanigfo.github.io/balances-update/";
const BANKS = {
  hapoalim: { name: "פועלים", host: "bankhapoalim.co.il", entry: "https://login.bankhapoalim.co.il/ng-portals/auth/he/" },
};
const FOLDER = "דוחות בנקים"; // inside Chrome's download folder
const FIND = 25000, LOAD = 45000, FILE = 90000, POLL = 300;

const wait = ms => new Promise(done => setTimeout(done, ms));
const today = () => { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-"); };
const plain = url => { const { origin, pathname, hash } = new URL(url); return origin + pathname + hash.split("?")[0]; }; // without details of the visit
const ofBank = (url, bank) => { try { const { protocol, hostname } = new URL(url.replace(/^blob:/, "")); return protocol === "https:" && (hostname === BANKS[bank].host || hostname.endsWith("." + BANKS[bank].host)); } catch { return false; } };
const signedOut = url => /\/auth\b/i.test(new URL(url).pathname);
const key = (bank, report) => `taught:${bank}:${report}`;

async function tell(message) {
  for (const tab of await chrome.tabs.query({ url: SITE + "*" })) chrome.tabs.sendMessage(tab.id, message).catch(() => {});
}
async function bankTab(bank, start) {
  const tabs = (await chrome.tabs.query({ url: `https://*.${BANKS[bank].host}/*` })).filter(tab => !signedOut(tab.url) && !/^www\./.test(new URL(tab.url).hostname));
  tabs.sort((a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0));
  // The bank has more than one site, such as the one of the capital market. A report runs where it was taught.
  return (start && (tabs.find(tab => plain(tab.url) === start) ?? tabs.find(tab => new URL(tab.url).origin === new URL(start).origin))) || tabs[0];
}
const front = tabId => chrome.tabs.update(tabId, { active: true }).catch(() => {});

// Every run starts from the same page, freshly loaded, exactly as when the report was taught
async function restart(tabId, url) {
  let started = false, finish;
  const loaded = new Promise(done => { finish = done; });
  const listen = (id, change) => {
    if (id !== tabId) return;
    if (change.status === "loading") started = true;
    if (change.status === "complete" && started) finish(true);
  };
  chrome.tabs.onUpdated.addListener(listen);
  const now = await chrome.tabs.get(tabId);
  if (plain(now.url) !== url) {
    await chrome.tabs.update(tabId, { url });
    await wait(300);
  }
  if (!started) await chrome.tabs.reload(tabId);
  const ok = await Promise.race([loaded, wait(LOAD).then(() => false)]);
  chrome.tabs.onUpdated.removeListener(listen);
  return ok;
}

const firstAccount = steps => steps.find(s => s.pick === "account" || s.value === "account");
// A report that was taught with "all the accounts" marked can come down for one account: that box is replaced by the box of the account
const WHOLE = "כל החשבונות";
const isEvery = s => s.want === true && Boolean(s.at?.text?.includes(WHOLE));
const canSplit = taught => Boolean(taught.whole && taught.steps.some(isEvery));
function splitSteps(taught) {
  const at = taught.steps.findIndex(isEvery);
  // The presses before it depend on what the bank shows as chosen now, so one that is not found is passed over
  return taught.steps.map((s, i) => (i > at ? s : i < at ? { ...s, soft: true } : { do: "click", pick: "account", split: true, opener: taught.steps.slice(0, at).find(o => o.at?.role === "combobox")?.at, tag: s.at.tag, at: s.at, frame: s.frame, wait: s.wait }));
}

// ---- Teaching. Kept in the session storage, because Chrome stops this worker while the user looks for the report
let line = Promise.resolve();
const inTurn = work => (line = line.then(work, work));
const teaching = async () => (await chrome.storage.session.get("teaching")).teaching;

async function teach({ bank, report, title, account, date, whole }, siteTab) {
  if (running) return { error: "קודם מחכים שההורדות יסתיימו." };
  if (await teaching()) return { error: "כבר מלמדים דוח. מסיימים אותו או מבטלים." };
  const tab = await bankTab(bank);
  if (!tab) return { error: `לא נמצאה לשונית מחוברת לבנק ${BANKS[bank].name}. פותחים את הבנק, מתחברים וחוזרים לכאן.` };
  const start = plain(tab.url);
  await front(tab.id);
  await restart(tab.id, start);
  const now = await chrome.tabs.get(tab.id);
  if (!ofBank(now.url, bank) || signedOut(now.url)) return { error: "הבנק ניתק את החיבור כשהדף נטען מחדש. מתחברים שוב ומנסים מהדף הראשי של הבנק." };
  await chrome.storage.session.set({ teaching: { bank, report, title, account: whole ? "" : account, date, whole: Boolean(whole), start, tabId: tab.id, siteTab, steps: [], last: Date.now() } });
  const files = ["page.js", "recorder.js"];
  await chrome.scripting.unregisterContentScripts().catch(() => {});
  await chrome.scripting.registerContentScripts([{ id: "recorder", matches: [`https://*.${BANKS[bank].host}/*`], js: files, allFrames: true, runAt: "document_start", persistAcrossSessions: false }]);
  await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files });
  return { ok: true };
}

// What was recognized, without names, numbers or texts of the bank, so that the user can send it for a repair
const trailOf = steps => steps.map((s, i) => [`${i + 1}. ${{ click: "לחיצה", type: "הקלדה", select: "בחירה ברשימה", enter: "Enter", day: "תאריך בלוח השנה" }[s.do]}`, s.pick === "account" || s.value === "account" ? "חשבון" : s.pick === "date" || s.value === "date" ? `תאריך ${s.format}` : "",
  s.every && "כל החשבונות", s.want === true && "לסמן", s.want === false && "להוריד סימון", s.every && s.want === undefined && "מצב הסימון לא ידוע", s.calendar && "יום בלוח שנה", s.tag ?? s.at?.tag, s.role || s.at?.role, s.numbers && `ספרות ${s.numbers}`, s.at && (["text", "id", "aria", "name", "title", "hint"].filter(k => s.at[k]).join("+") || "לפי מיקום"), s.soft && "לא חובה", s.frame !== "top" && "במסגרת", s.sees?.account && "החשבון מוצג", s.sees?.date && "התאריך מוצג"].filter(Boolean).join(", "));
async function endTeaching(state, message) {
  const failed = `failed:${state.bank}:${state.report}`;
  if (message.ok) await chrome.storage.local.remove(failed);
  else await chrome.storage.local.set({ [failed]: { text: message.error, trail: [...trailOf(state.steps), ...state.steps.filter(s => s.calendar).slice(-1).flatMap(s => ["", "מבנה לוח השנה:", ...s.outline]), ...state.steps.filter(s => s.near).slice(-1).flatMap(s => ["", "מבנה התיבה:", ...s.near])] } });
  await chrome.storage.session.remove("teaching");
  await chrome.scripting.unregisterContentScripts().catch(() => {});
  chrome.tabs.sendMessage(state.tabId, { type: "teaching-over" }).catch(() => {});
  await front(state.siteTab);
  await tell({ type: "taught", bank: state.bank, report: state.report, ...message });
}

const addStep = step => inTurn(async () => {
  const state = await teaching();
  if (!state) return;
  const now = Date.now();
  // The user waited until the page was ready, so the same time is waited in every run
  state.steps.push({ ...step, wait: Math.min(5000, Math.max(500, now - state.last)) });
  state.last = now;
  await chrome.storage.session.set({ teaching: state });
});

// Where a file came from: the bank may keep its files at another address
const sourceOf = item => { try { const url = new URL((item.finalUrl || item.url).replace(/^blob:/, "")); return url.protocol + url.hostname; } catch { return ""; } };
const fileTaught = item => inTurn(async () => {
  const state = await teaching();
  if (!state) return;
  // Any file that comes soon after a press in the bank is the report
  if (item && Date.now() - state.last > 180000) return;
  // Several presses on one box: only how it was left matters
  const steps = state.steps.filter((s, i, list) => !(s.want !== undefined && list.slice(i + 1).some(later => later.want !== undefined && JSON.stringify(later.at) === JSON.stringify(s.at)))), bad = text => endTeaching(state, { error: text });
  for (let i = steps.length - 1, seen = false; i >= 0; i--) if (steps[i].box) { if (seen) steps.splice(i, 1); seen = true; }
  const chosen = steps.some(s => s.pick === "account" || s.value === "account"), whole = state.whole || (!chosen && steps.some(s => s.every));
  const picks = steps.filter(s => s.pick === "account" && !s.inner).length;
  if (!steps.length || !["click", "enter"].includes(steps.at(-1).do)) return bad("הקובץ ירד בלי לחיצה שהתוסף זיהה, ולכן הדוח לא נלמד.");
  const last = steps.findLast(s => s.every);
  if (whole && last && last.want === undefined && last.at.tag === "label") return bad("לא הצלחנו לקרוא אם \"כל החשבונות\" מסומן, ולכן הדוח לא נלמד. המבנה של התיבה נשמר כאן, כדי להוסיף תמיכה.");
  if (whole && last?.want === false) return bad("בסוף הלימוד \"כל החשבונות\" לא היה מסומן, ולכן הדוח לא נלמד. לוחצים עליו עד שהוא מסומן.");
  if (!whole && !chosen) return bad("לא נראתה בחירה של החשבון, ולכן הדוח לא נלמד. צריך לבחור או להקליד את מספר החשבון בתוך הלימוד, גם אם הוא כבר מוצג. אם הקובץ כולל את כל החשבונות יחד, מסמנים את זה בחלון הלימוד.");
  if (picks > 1) return bad("החשבון נלחץ יותר מפעם אחת, ולכן הדוח לא נלמד. כדאי ללמד עם חשבון שונה מזה שמוצג בבנק כרגע.");
  const dated = steps.some(s => s.pick === "date" || s.value === "date" || s.do === "day");
  const sees = whole ? { ...steps.at(-1).sees, account: false } : steps.at(-1).sees;
  if (steps.some(s => s.calendar)) return bad("התאריך נבחר מלוח שנה, והתוסף עוד לא יודע לבחור בו תאריך אחר. המבנה של הלוח נשמר כאן, כדי להוסיף תמיכה.");
  if (!item) return bad("כרום לא דיווח על קובץ שירד מהבנק, ולכן הדוח לא נלמד. זה קורה כשהקובץ נפתח בלשונית או נשמר דרך חלון ההדפסה. מה קרה אצלכם?");
  await chrome.storage.local.set({ [key(state.bank, state.report)]: { source: sourceOf(item), whole, start: state.start, steps: steps.map(({ sees: _, numbers, every, near, ...s }) => s), sees, dated, on: today() } });
  await endTeaching(state, { ok: true, dated, checked: whole || sees.account, whole, listed: Boolean(firstAccount(steps)?.form) });
});
chrome.tabs.onRemoved.addListener(tabId => inTurn(async () => {
  const state = await teaching();
  if (state?.tabId === tabId) await endTeaching(state, { error: "לשונית הבנק נסגרה והלימוד נעצר." });
}));

// ---- The user's folder. An extension cannot write to it, so the site does.
// The download is held before Chrome gives it a place, because Chrome may be set to ask where to save every file.
// Once the site has written the very same number of bytes, the download is cancelled. If the bytes cannot be read again,
// the file comes down as usual, and its copy is deleted from Chrome's folder only after the site has written it.
const watchFiles = () => {
  if (globalThis.bankFiles) return;
  const files = globalThis.bankFiles = new Map(), make = URL.createObjectURL;
  URL.createObjectURL = thing => { const url = make.call(URL, thing); if (thing instanceof Blob) files.set(url, thing); return url; };
};
const readFile = async url => {
  const blob = globalThis.bankFiles?.get(url) ?? (url.startsWith("blob:" + location.origin) ? await fetch(url).then(r => r.blob()).catch(() => null) : null);
  if (!blob || blob.size > 40e6) return null;
  return new Promise(done => { const reader = new FileReader(); reader.onload = () => done(reader.result.split(",")[1] ?? ""); reader.onerror = () => done(null); reader.readAsDataURL(blob); });
};
async function bytesOf(item, tabId) {
  if (item.url.startsWith("blob:")) {
    const found = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, world: "MAIN", func: readFile, args: [item.url] });
    return found.find(r => r.result)?.result ?? null;
  }
  const answer = await fetch(item.finalUrl || item.url, { credentials: "include" });
  if (!answer.ok) return null;
  const bytes = new Uint8Array(await answer.arrayBuffer());
  if (bytes.length > 40e6) return null;
  let text = "";
  for (let at = 0; at < bytes.length; at += 32768) text += String.fromCharCode(...bytes.subarray(at, at + 32768));
  return btoa(text);
}
// The content of the file that came down, or null when the same bytes cannot be read again
async function contentOf(item, tabId) {
  const data = await bytesOf(item, tabId).catch(() => null);
  return data && atob(data).length === item.fileSize ? data : null;
}
async function toSite(name, data, siteTab, own) {
  const answer = await Promise.race([chrome.tabs.sendMessage(siteTab, { type: "file", id: crypto.randomUUID(), name, data, ...own }), wait(60000)]).catch(() => null);
  return answer ?? {};
}
// True when the site has the file and Chrome has nothing left to save
async function straight(item, wanted, name) {
  const data = await bytesOf(item, wanted.tabId).catch(() => null);
  if (!data) return false;
  const size = atob(data).length;
  // Chrome waits about 15 seconds for a name, so the check has to end well before that
  for (let i = 0; ; i++, await wait(200)) {
    const [now] = await chrome.downloads.search({ id: item.id });
    if (!now || now.state === "interrupted" || i > 30) return false;
    if (now.bytesReceived === size && (now.totalBytes <= 0 || now.totalBytes === size)) break;
  }
  // The site looks inside the file, and does not write one that belongs to another account
  const { name: kept, wrong } = await toSite(name.split("/").pop(), data, wanted.siteTab, wanted.account && { account: wanted.account, date: wanted.date, again: wanted.again });
  if (!kept && !wrong) return false;
  wanted.done = { data, file: kept, wrong };
  await chrome.downloads.cancel(item.id).catch(() => {});
  await chrome.downloads.erase({ id: item.id }).catch(() => {});
  return true;
}
async function toFolder(item, data, siteTab) {
  try {
    const answer = await toSite(item.filename.split(/[\\/]/).pop().replace(/ \(\d+\)(?=\.[^.]*$|$)/, ""), data, siteTab);
    if (!answer.name) return null;
    await chrome.downloads.removeFile(item.id).catch(() => {});
    await chrome.downloads.erase({ id: item.id }).catch(() => {});
    return answer.name;
  } catch { return null; } // the file stays in Chrome's folder
}

// ---- Downloading
// Chrome stops a site that brings several files, or opens a window for a file, without a press of the user.
// Both are allowed for the bank only, and only during a run.
const LIMITS = [chrome.contentSettings.automaticDownloads, chrome.contentSettings.popups];
const forbidMany = () => Promise.all(LIMITS.map(limit => limit.clear({}).catch(() => {})));
const allowMany = bank => Promise.all(LIMITS.map(limit => limit.set({ primaryPattern: `https://*.${BANKS[bank].host}/*`, setting: "allow" }).catch(() => {})));
forbidMany(); // if the last run was cut in the middle
let running = false, stopping = false;
let expected = null; // { bank, name, id, file }: the file that the last press should bring
class Problem extends Error { constructor(text, more = {}) { super(text); Object.assign(this, more); } }

async function inPage(tabId, func, args, frameIds) {
  const target = frameIds ? { tabId, frameIds } : { tabId, allFrames: true };
  await chrome.scripting.executeScript({ target, files: ["page.js"] });
  return (await chrome.scripting.executeScript({ target, func, args })).filter(r => r.result != null);
}
async function checkTab(tabId, bank) {
  if (stopping) throw new Problem("נעצר לפי בקשתכם.");
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab) throw new Problem("לשונית הבנק נסגרה.", { fatal: true });
  if (tab.url && (!ofBank(tab.url, bank) || signedOut(tab.url))) throw new Problem("החיבור לבנק נסגר. מתחברים שוב ומורידים את מה שנשאר.", { fatal: true });
  return tab;
}

async function locate(tabId, step, values, bank, needs) {
  const until = Date.now() + (step.soft ? 3000 : FIND);
  let most = 0, unseen = false;
  while (Date.now() < until) {
    const tab = await checkTab(tabId, bank);
    if (tab.status === "complete") {
      const found = await inPage(tabId, (s, v) => BankPage.look(s, v), [step, values]).catch(() => []); // the page is being replaced
      const fits = found.filter(r => r.result.count > 0), count = fits.reduce((sum, r) => sum + r.result.count, 0);
      if (count === 1) {
        const { sees } = fits[0].result;
        if ((!needs?.account || sees.account) && (!needs?.date || sees.date)) return fits[0].frameId;
        unseen = true;
      }
      most = count;
    }
    await wait(POLL);
  }
  if (unseen) throw new Problem("לפני ההורדה הבנק לא הציג את החשבון או את התאריך שביקשתם, ולכן הקובץ לא הורד.");
  const what = step.pick === "account" ? "החשבון" : step.do === "day" ? "לוח השנה" : step.at?.text ? `"${step.at.text}"` : "השדה או הכפתור";
  throw new Problem(most > 1 ? `${what} מופיע במסך יותר מפעם אחת, והתוסף לא מנחש.` : `${what} לא נמצא במסך של הבנק.${step.pick === "account" ? " בודקים את המספר." : " אם הבנק שינה את המסך, מלמדים את הדוח מחדש."}`);
}

// The press that was taught does not always open the calendar again
async function prepareDay(tabId, step, values, bank) {
  for (let i = 0; i < 6; i++, await wait(POLL)) {
    await checkTab(tabId, bank);
    const found = await inPage(tabId, (s, v) => BankPage.look(s, v), [step, values]).catch(() => []);
    if (found.some(r => r.result.count === 1)) return "open";
  }
  const [answer] = await inPage(tabId, (s, v) => BankPage.openCalendar(s, v), [step, values]).catch(() => []);
  return answer?.result ?? null;
}

// The date is chosen once. For the next account only the account is changed on the same page, and the file is asked for again:
// the presses until the date is opened, and the last one. null when the taught presses cannot be parted this way.
function nextSteps(steps) {
  const pick = steps.findIndex(s => s.split || s.box), day = steps.findIndex(s => s.do === "day" || s.pick === "date" || s.value === "date");
  if (pick < 0 || day < pick) return null;
  const field = steps[day].value === "date", open = field ? day : steps.findLastIndex((s, i) => i > pick && i < day && s.at?.role === "combobox");
  return open < 0 ? null : [...steps.slice(0, open), steps.at(-1)].map((s, i, list) => ({ ...s, wait: i === list.length - 1 ? 2500 : Math.min(s.wait, 1200) }));
}

const clean = text => text.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "-").replace(/[. ]+$/, "").trim();

async function runJob(job, tabId, siteTab, { again = false, same = false } = {}) {
  const taught = (await chrome.storage.local.get(key(job.bank, job.report)))[key(job.bank, job.report)];
  if (!taught) throw new Problem("הדוח עוד לא נלמד.");
  if (!taught.dated && job.date !== today()) throw new Problem("הדוח נלמד בלי בחירת תאריך, ולכן אפשר להוריד אותו רק להיום.");
  tabId = (await bankTab(job.bank, taught.start))?.id ?? tabId;
  await front(tabId);
  const split = canSplit(taught) && job.account !== WHOLE, full = split ? splitSteps(taught) : taught.steps, short = same ? nextSteps(full) : null, steps = short ?? full;
  if (same && !short) same = false;
  const alone = split || steps.some(s => s.box), checked = Boolean(split || taught.whole || taught.sees.account);
  const values = { account: taught.whole && !split ? "" : job.account, date: job.date };
  await checkTab(tabId, job.bank);
  if (!same && !await restart(tabId, taught.start)) throw new Problem("הדף של הבנק לא נטען.");
  let tables = [];
  for (const [i, step] of steps.entries()) {
    const last = i === steps.length - 1;
    await wait(step.wait + (last && again ? 5000 : 0));
    if (step.do === "day" && await prepareDay(tabId, step, values, job.bank) === "typed") continue;
    let frame;
    try { frame = await locate(tabId, step, values, job.bank, last && taught.sees); }
    catch (e) {
      if (step.soft && !last && e instanceof Problem && !e.fatal && !stopping) continue;
      if (e instanceof Problem && !e.fatal && !stopping) e.message = `שלב ${i + 1} מתוך ${steps.length}: ${e.message}`;
      if (step.split) await keepOutline(tabId, step, job);
      throw e;
    }
    if (last) {
      tables = (await inPage(tabId, () => BankPage.tables(), []).catch(() => [])).flatMap(r => r.result);
      const [y, m, d] = job.date.split("-");
      await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, world: "MAIN", func: watchFiles }).catch(() => {});
      expected = { again, date: job.date, tabId, siteTab, account: alone ? job.account : undefined, folder: job.folder, bank: job.bank, source: taught.source, name: `${FOLDER}/${clean(`${job.account} - ${d}-${m}-${y}${job.report === "balances" ? "" : ` - ${job.title}`}`)}` };
    }
    const [done] = await inPage(tabId, (s, v) => BankPage.act(s, v), [step, values], [frame]).catch(e => { if (last) return [{ result: true }]; throw e; });
    if (done?.result?.error) throw new Problem(done.result.error);
    if (!done?.result) throw new Problem(step.value === "date" ? "הבנק לא קיבל את התאריך." : "הבנק לא קיבל את מספר החשבון או את הבחירה.");
  }
  const until = Date.now() + FILE;
  while (Date.now() < until) {
    if (expected.done?.wrong) throw new Problem("הקובץ שהבנק הוריד הוא של חשבון אחר או של תאריך אחר, ולכן לא נשמר.", { retry: true });
    if (expected.done) return { content: /\.(xlsx?|html?|xml)$/i.test(expected.done.file) ? expected.done.data : null, file: expected.done.file, outside: false, tables, checked, alone };
    if (expected.holding) { await wait(100); continue; }
    if (expected.id != null) {
      const [item] = await chrome.downloads.search({ id: expected.id });
      if (item?.state === "complete") {
        const data = await contentOf(item, tabId), kept = job.folder && data && await toFolder(item, data, siteTab);
        return { content: /\.(xlsx?|html?|xml)$/i.test(item.filename) ? data : null, file: kept || item.filename.split(/[\\/]/).pop(), outside: Boolean(job.folder && !kept), tables, checked, alone };
      }
      if (!item || item.state === "interrupted") throw new Problem("ההורדה נקטעה.");
    } else await checkTab(tabId, job.bank);
    await wait(POLL);
  }
  throw new Problem(expected.id != null ? job.folder ? "ההורדה לא הסתיימה. ייתכן שכרום מחכה בחלון שמירה: לא הצלחנו לקרוא את הקובץ כדי לשמור אותו ישר בתיקייה שבחרתם." : "ההורדה לא הסתיימה. ייתכן שכרום מחכה בחלון שמירה. כשבוחרים תיקייה באתר, הקובץ נשמר בה בלי החלון." : "נלחץ כפתור ההורדה, אבל לא התקבל קובץ.", { state: "check" });
}

async function keepOutline(tabId, step, job) {
  const [found] = await inPage(tabId, s => BankPage.listOutline(s), [step]).catch(() => []);
  if (found) await chrome.storage.local.set({ [`list:${job.bank}:${job.report}`]: found.result });
}

// Every account of the user: the taught presses are repeated until the list is open, and then it is only read
async function listAccounts(job, tabId) {
  const taught = (await chrome.storage.local.get(key(job.bank, job.report)))[key(job.bank, job.report)];
  if (!taught) throw new Problem("הדוח עוד לא נלמד.");
  const steps = canSplit(taught) ? splitSteps(taught) : taught.steps, step = firstAccount(steps), values = { account: "", date: job.date };
  if (!step) throw new Problem("מלמדים את הדוח שוב, ובוחרים את החשבון מהרשימה.");
  tabId = (await bankTab(job.bank, taught.start))?.id ?? tabId;
  await front(tabId);
  if (!step.form && !step.split) throw new Problem(step.do === "type" ? "בלימוד החשבון הוקלד ולא נבחר מרשימה. מלמדים את הדוח שוב ובוחרים את החשבון מהרשימה." : "מלמדים את הדוח שוב, ובוחרים את החשבון מהרשימה.");
  await checkTab(tabId, job.bank);
  if (!await restart(tabId, taught.start)) throw new Problem("הדף של הבנק לא נטען.");
  for (const before of steps.slice(0, steps.indexOf(step))) {
    await wait(before.wait);
    if (before.do === "day" && await prepareDay(tabId, before, values, job.bank) === "typed") continue;
    let frame;
    try { frame = await locate(tabId, before, values, job.bank); }
    catch (e) { if (before.soft && !e.fatal && !stopping) continue; throw e; }
    const [done] = await inPage(tabId, (s, v) => BankPage.act(s, v), [before, values], [frame]);
    if (!done?.result || done.result.error) throw new Problem("הבנק לא קיבל את אחת הבחירות שלפני רשימת החשבונות.");
  }
  await wait(step.wait);
  const until = Date.now() + FIND;
  let last = "";
  while (Date.now() < until) {
    await checkTab(tabId, job.bank);
    const [found] = await inPage(tabId, s => BankPage.accounts(s, {}), [step]).catch(() => []);
    // Read until two readings are the same, because the list may still be loading
    if (found && JSON.stringify(found.result) === last) return found.result;
    last = JSON.stringify(found?.result);
    await wait(700);
  }
  if (step.split) await keepOutline(tabId, step, job);
  throw new Problem("רשימת החשבונות לא נמצאה במסך של הבנק. אם הבנק שינה את המסך, מלמדים את הדוח מחדש.");
}
async function accountsOf({ bank, reports, date }, siteTab) {
  const tab = await bankTab(bank);
  if (!tab) return { error: `לא נמצאה לשונית מחוברת לבנק ${BANKS[bank].name}. פותחים את הבנק, מתחברים וחוזרים לכאן.` };
  running = true; stopping = false;
  try {
    await front(tab.id);
    const lists = {};
    for (const report of reports) lists[report] = await listAccounts({ bank, report, date }, tab.id);
    return { lists };
  } catch (e) { return { error: e instanceof Problem ? e.message : "תקלה לא צפויה: " + e.message }; }
  finally { running = false; await front(siteTab); }
}

async function run(jobs, siteTab) {
  const tab = await bankTab(jobs[0].bank);
  if (!tab) return { error: `לא נמצאה לשונית מחוברת לבנק ${BANKS[jobs[0].bank].name}. פותחים את הבנק, מתחברים וחוזרים לכאן.` };
  running = true; stopping = false;
  // Whatever went wrong on the page that was left open, the account is tried once more from the beginning
  const attempt = (job, same) => runJob(job, tab.id, siteTab, { same }).catch(e => {
    if (stopping || e.fatal || !(e instanceof Problem) || !(e.retry || same)) throw e;
    expected = null;
    return runJob(job, tab.id, siteTab, { again: true });
  });
  (async () => {
    await forbidMany();
    await allowMany(jobs[0].bank);
    await front(tab.id); // Chrome does not draw a hidden tab, and some pages wait for that
    let over = "";
    let failures = 0; // in a row
    let before = null; // the last report that came down, while its page is still open
    for (const job of jobs) {
      if (over) { await tell({ type: "job", id: job.id, state: "unsaved", text: over }); continue; }
      await tell({ type: "job", id: job.id, state: "working" });
      try { await tell({ type: "job", id: job.id, state: "saved", ...await attempt(job, before?.report === job.report && before.date === job.date) }); before = job; failures = 0; }
      catch (e) {
        before = null; failures++;
        const known = e instanceof Problem;
        await tell({ type: "job", id: job.id, state: e.state ?? "unsaved", text: known ? e.message : "תקלה לא צפויה: " + e.message });
        if (e.fatal || stopping) over = stopping ? "נעצר לפי בקשתכם." : e.message;
        else if (failures >= 2) over = "נעצר אחרי שני כישלונות ברצף, כדי לא ללחוץ בבנק לחינם.";
      }
      expected = null;
    }
    await forbidMany();
    running = false;
    await front(siteTab);
    await tell({ type: "done" });
  })();
  return { ok: true };
}

// The bank's file gets a name with the account, the report and the date
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  const from = bank => [item.url, item.finalUrl, item.referrer].some(url => url && ofBank(url, bank)) || item.url.startsWith("data:");
  if (expected && expected.id == null && (from(expected.bank) || sourceOf(item) === expected.source)) {
    expected.id = item.id;
    const ending = item.filename.match(/\.[a-z0-9]{1,5}$/i)?.[0] ?? "";
    const wanted = expected, name = wanted.name + ending, usual = () => suggest({ filename: name, conflictAction: "uniquify" });
    if (!wanted.folder) { usual(); return false; }
    wanted.holding = true;
    straight(item, wanted, name).catch(() => false).then(saved => { if (!saved) usual(); wanted.holding = false; });
    return true; // the name comes later
  }
  return false;
});
chrome.downloads.onCreated.addListener(item => { if (!running) setTimeout(() => fileTaught(item), 400); }); // after the press itself was written down

// ---- Messages
const FROM_SITE = {
  hello: async () => {
    const state = await teaching();
    return { version: chrome.runtime.getManifest().version, running, teaching: state ? { bank: state.bank, report: state.report } : null };
  },
  status: async ({ bank }) => {
    const all = await chrome.storage.local.get(null), taught = {}, failed = {};
    for (const [name, value] of Object.entries(all)) if (name.startsWith(`failed:${bank}:`)) failed[name.split(":")[2]] = value;
    for (const [name, value] of Object.entries(all)) if (name.startsWith(`taught:${bank}:`)) taught[name.split(":")[2]] = { on: value.on, dated: value.dated, checked: value.whole || value.sees.account, whole: Boolean(value.whole), split: canSplit(value), listed: Boolean(firstAccount(value.steps)?.form), trail: [...trailOf(value.steps), ...(all[name.replace("taught:", "list:")] ? ["", "מבנה רשימת החשבונות:", ...all[name.replace("taught:", "list:")]] : [])] };
    const state = await teaching(), tab = await bankTab(bank);
    return { taught, failed, teaching: state ? { bank: state.bank, report: state.report } : null, connected: Boolean(tab), site: tab ? new URL(tab.url).hostname : "" };
  },
  open: async ({ bank }) => {
    const tab = await bankTab(bank);
    if (tab) await front(tab.id); else await chrome.tabs.create({ url: BANKS[bank].entry });
    return { ok: true };
  },
  teach: (message, tab) => teach(message, tab.id),
  cancel: async () => { const state = await teaching(); if (state) await inTurn(() => endTeaching(state, { error: "הלימוד בוטל." })); return { ok: true }; },
  run: ({ jobs }, tab) => (running ? { error: "כבר מורידים דוחות." } : run(jobs, tab.id)),
  accounts: (message, tab) => (running ? { error: "כבר מורידים דוחות." } : accountsOf(message, tab.id)),
  stop: () => { stopping = running; return { ok: true }; },
  manage: async () => { await chrome.tabs.create({ url: "chrome://extensions/?id=" + chrome.runtime.id }); return { ok: true }; },
};
chrome.runtime.onMessage.addListener((message, sender, respond) => {
  const url = sender.url ?? "";
  if (url.startsWith(SITE) && Object.hasOwn(FROM_SITE, message.type)) {
    if (message.bank && !Object.hasOwn(BANKS, message.bank)) { respond({ error: "הבנק הזה עוד לא נתמך." }); return false; }
    Promise.resolve(FROM_SITE[message.type](message, sender.tab)).then(respond, e => respond({ error: "תקלה בתוסף: " + e.message }));
    return true;
  }
  if (["teaching?", "step", "refuse", "came"].includes(message.type)) {
    (async () => {
      const state = await teaching();
      if (!state || state.tabId !== sender.tab?.id || !ofBank(url, state.bank)) return null;
      if (message.type === "teaching?") return { account: state.account, date: state.date, title: state.title, whole: state.whole };
      if (message.type === "step") await addStep(message.step);
      else if (message.type === "came") await fileTaught(null);
      else await inTurn(() => endTeaching(state, { error: String(message.text) }));
      return null;
    })().then(respond, () => respond(null));
    return true;
  }
  return false;
});
chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: SITE }));
