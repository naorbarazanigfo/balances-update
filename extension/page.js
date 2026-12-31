"use strict";
// Runs inside the bank's page, both while a report is being taught and while it is downloaded.
// It describes the elements the user used, and finds them again. An element is used only when exactly one fits.
globalThis.BankPage ??= (() => {
  const tidy = text => String(text ?? "").replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();
  const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];

  // "600-123456" fits "12-600-123456" and "600 / 123456", but not "1600-1234567"
  function hasAccount(text, account) {
    if (!account) return false; // while the list of accounts is being read
    const parts = account.match(/\d+/g).map(part => part.replace(/^0+(?=\d)/, ""));
    return new RegExp(`(?<!\\d)0*${parts.join("[^0-9]{0,3}0*")}(?!\\d)`).test(tidy(text));
  }
  // How the bank writes an account, learned from the one the user picked: the lengths of its parts, and how many of them the user wrote
  const TOKENS = [/\d+(?: ?[-/] ?\d+)*/g, /\d+(?: ?[-/ ] ?\d+)*/g];
  const groups = text => text.match(/\d+/g);
  function formOf(text, account) {
    for (const [spaced, pattern] of TOKENS.entries()) {
      const found = (tidy(text).match(pattern) ?? []).filter(token => hasAccount(token, account));
      if (found.length !== 1) continue;
      const all = groups(found[0]), typed = groups(account), tail = all.slice(-typed.length);
      const same = typed.every((part, i) => tail[i]?.replace(/^0+/, "") === part.replace(/^0+/, ""));
      return { spaced, lengths: all.map(part => part.length), keep: same ? typed.length : all.length };
    }
    return undefined;
  }
  function readAccount(text, { spaced, lengths, keep }) {
    const found = new Set((tidy(text).match(TOKENS[spaced]) ?? []).map(groups).filter(all => all.length === lengths.length && all.every((part, i) => part.length === lengths[i] || (i > 0 && i === lengths.length - 1 && part.length >= 4 && Math.abs(part.length - lengths[i]) <= 2))).map(all => all.slice(-keep).join("-")));
    return found.size === 1 ? [...found][0] : null;
  }

  // The only account in a text, such as 12-600-123456 or 600-123456, as branch and number
  function accountIn(text) {
    const found = tidy(text).match(/(?<!\d)(?:\d{1,2} ?[-/] ?)?\d{3} ?[-/ ] ?\d{4,9}(?!\d)/g) ?? [];
    return found.length === 1 ? groups(found[0]).slice(-2).join("-") : null;
  }

  // The ways to write a date. iso: yyyy-mm-dd
  function written(iso) {
    const [y, mm, dd] = iso.split("-"), d = String(+dd), m = String(+mm), yy = y.slice(2);
    return { "dd/mm/yyyy": `${dd}/${mm}/${y}`, "dd.mm.yyyy": `${dd}.${mm}.${y}`, "dd-mm-yyyy": `${dd}-${mm}-${y}`, "yyyy-mm-dd": iso, "dd/mm/yy": `${dd}/${mm}/${yy}`,
      "dd.mm.yy": `${dd}.${mm}.${yy}`, "d/m/yyyy": `${d}/${m}/${y}`, "d.m.yyyy": `${d}.${m}.${y}`, "d/m/yy": `${d}/${m}/${yy}`, "ddmmyyyy": dd + mm + y, "ddmmyy": dd + mm + yy };
  }
  // The parts of a date, for a page with a list of days, of months and of years
  function parts(iso) {
    const [y, mm, dd] = iso.split("-");
    return { yyyy: y, mm, dd, month: MONTHS[+mm - 1], m: String(+mm), d: String(+dd) };
  }
  const formatOf = (text, iso) => Object.entries(written(iso)).find(([, value]) => value === tidy(text))?.[0];
  function partOf(text, iso) {
    const found = Object.entries(parts(iso)).filter(([, value]) => value === tidy(text)).map(([name]) => name);
    const kinds = new Set(found.map(name => ({ mm: "m", month: "m", dd: "d" })[name] ?? name));
    return kinds.size > 1 ? "unclear" : found[0];
  }
  const dateText = (iso, format) => written(iso)[format] ?? parts(iso)[format];

  function* all(root = document) {
    for (const el of root.querySelectorAll("*")) {
      yield el;
      if (el.shadowRoot) yield* all(el.shadowRoot);
    }
  }
  const visible = el => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && el.getClientRects().length > 0;
  const textOf = el => tidy(el.innerText ?? el.textContent);
  const roleOf = el => el.getAttribute("role") ?? "";
  // An id or a label with digits may be made anew in every visit, or belong to one account
  const steady = value => (value && !/\d/.test(value) ? tidy(value) : undefined);

  const up = el => el.parentElement ?? (el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null);
  const place = el => {
    const same = el.parentElement ? [...el.parentElement.children].filter(other => other.tagName === el.tagName) : [];
    return el.localName + (same.length > 1 ? `:${same.indexOf(el) + 1}` : "");
  };
  function path(el, top = null) {
    const found = [];
    for (let at = el; at && at !== top && at !== document.body; at = up(at)) {
      if (at !== el && !top && steady(at.id)) { found.unshift("#" + at.id); break; }
      found.unshift(place(at));
    }
    return found.join(">");
  }
  const shape = el => path(el).replace(/:\d+/g, "");

  const KEYS = {
    id: el => steady(el.id), name: el => steady(el.getAttribute("name")), aria: el => steady(el.getAttribute("aria-label")),
    title: el => steady(el.getAttribute("title")), hint: el => steady(el.getAttribute("placeholder")),
    // The text of a field, or of a button that opens a list, is a value that changes
    text: el => (el.matches("input,select,textarea,[aria-haspopup],[aria-expanded],[role=combobox]") || textOf(el).length > 60 ? undefined : steady(textOf(el))),
  };
  function describe(el) {
    const found = { tag: el.localName, role: roleOf(el), path: path(el) };
    for (const [key, get] of Object.entries(KEYS)) { const value = get(el); if (value) found[key] = value; }
    return found;
  }

  const ROW = "tr,li,[role=row],[role=option],[role=listitem],[role=menuitem]";
  const innermost = list => list.filter(el => !list.some(other => other !== el && el.contains(other)));
  function find(step, { account, date }) {
    const seen = list => { const shown = list.filter(visible); return shown.length ? shown : list; };
    if (step.split) return splitList(step).filter(el => hasAccount(textOf(el), account));
    if (step.pick) {
      const fits = el => (step.pick === "account" ? hasAccount(textOf(el), account) : textOf(el) === dateText(date, step.format));
      let found = [...all()].filter(el => el.localName === step.tag && roleOf(el) === step.role && visible(el) && fits(el));
      found = innermost(found);
      if (found.length > 1) found = found.filter(el => shape(el) === step.shape);
      if (!step.inner || found.length !== 1) return found;
      return [...all(found[0])].filter(el => path(el, found[0]) === step.inner);
    }
    if (step.do === "day") {
      const found = [...all()].filter(el => el.localName === "ngb-datepicker" && visible(el));
      return found.length > 1 ? found.filter(el => path(el) === step.path) : found;
    }
    const { at } = step, keys = Object.keys(KEYS).filter(key => at[key]);
    let found = seen([...all()].filter(el => el.localName === at.tag && roleOf(el) === at.role && keys.every(key => KEYS[key](el) === at[key])));
    if (found.length > 1 || !keys.length) found = found.filter(el => path(el) === at.path);
    return found;
  }

  // What is really shown now: without the values that a list only offers
  function shownText() {
    const found = [];
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const el = walk.currentNode.parentElement;
      if (walk.currentNode.data.trim() && !el.closest("select,script,style,noscript") && visible(el)) found.push(tidy(walk.currentNode.data));
    }
    for (const el of all()) {
      if (el.matches("input:not([type=password]):not([type=hidden])") && visible(el)) found.push(el.value);
      if (el.matches("select") && visible(el)) found.push(el.selectedOptions[0]?.text ?? "");
    }
    return found.join("\n");
  }
  function sees({ account, date }) {
    const text = shownText();
    const dates = Object.entries(written(date)).filter(([format]) => /[^a-z]/.test(format)).map(([, value]) => value);
    const digits = value => value.replace(/[.]/g, "\\.");
    return { account: hasAccount(text, account), date: dates.some(value => new RegExp(`(?<!\\d)${digits(value)}(?!\\d)`).test(text)) };
  }

  const pressable = "button,a,input,select,textarea,label,option,[role=button],[role=link],[role=tab],[role=option],[role=menuitem],[role=treeitem],[onclick]";
  // A press inside a long line of a list, such as one that holds a calendar, is repeated at its own place and not on the whole line
  const target = el => { const found = el.closest(pressable); return !found || (found !== el && textOf(found).length > 60) ? el : found; };

  // The calendar of ng-bootstrap: a list of months, a list of years, and the whole date written on every day
  const pause = ms => new Promise(done => setTimeout(done, ms));
  const dayOf = el => { const cell = el.closest(".ngb-dp-day"); return cell && cell.closest("ngb-datepicker") ? tidy(cell.getAttribute("aria-label")) : null; };
  const isDay = (label, iso) => ["d/m/yyyy", "dd/mm/yyyy", "d.m.yyyy", "dd.mm.yyyy"].some(format => label === dateText(iso, format));
  // When the calendar is closed: the only date field on the screen, then the picture beside it, and at last typing.
  // A button with words is never pressed here. The file still comes down only when the bank shows the date.
  async function openCalendar(step, values) {
    if (here() !== step.frame) return null;
    const open = () => find(step, values).length === 1;
    if (open()) return "open";
    const fields = [...all()].filter(el => el.matches("input:not([type=hidden])") && visible(el) && /^d{1,2}[/.-]m{1,2}[/.-]y{2,4}$/i.test(tidy(el.placeholder)));
    if (fields.length !== 1) return null;
    const [field] = fields;
    let box = up(field);
    const pictures = () => [...all(box)].filter(el => el instanceof HTMLElement && el !== field && visible(el) && !textOf(el) && (el.matches("button,a,i,img,[role=button]") || el.querySelector(":scope > svg")));
    for (let i = 0; i < 2 && !pictures().length && up(box); i++) box = up(box);
    for (const el of [field, ...innermost(pictures()).slice(0, 3)]) {
      el.focus?.({ preventScroll: true });
      el.click();
      await pause(600);
      if (open()) return "open";
    }
    if (field.readOnly || field.disabled) return null;
    const text = dateText(values.date, tidy(field.placeholder).toLowerCase());
    if (!text) return null;
    field.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, text);
    for (const type of ["input", "change"]) field.dispatchEvent(new Event(type, { bubbles: true }));
    field.blur();
    await pause(400);
    return tidy(field.value) === text ? "typed" : null;
  }
  async function pickDay(step, values) {
    const [y, m] = values.date.split("-"), month = MONTHS[+m - 1], none = { error: "לוח השנה של הבנק לא מאפשר לבחור את התאריך הזה." };
    const choose = async (of, fits) => {
      const [picker] = find(step, values), list = picker && [...picker.querySelectorAll("select")].find(of);
      const found = list ? [...list.options].filter(fits) : [];
      if (found.length !== 1 || found[0].disabled) return false;
      if (list.value !== found[0].value) { list.value = found[0].value; list.dispatchEvent(new Event("change", { bubbles: true })); await pause(400); }
      return true;
    };
    const years = list => [...list.options].every(option => /^\d{4}$/.test(tidy(option.text)));
    // The year first, because the months that are offered depend on it
    if (!await choose(years, option => tidy(option.text) === y)) return none;
    if (!await choose(list => !years(list), option => [tidy(option.text), tidy(option.getAttribute("aria-label"))].includes(month))) return none;
    for (let i = 0; i < 10; i++, await pause(200)) {
      const [picker] = find(step, values);
      const cells = picker ? [...picker.querySelectorAll(".ngb-dp-day")].filter(cell => isDay(tidy(cell.getAttribute("aria-label")), values.date) && visible(cell)) : [];
      if (cells.length !== 1) continue;
      if (cells[0].matches(".disabled,[aria-disabled=true]") || cells[0].querySelector(".disabled,.text-muted")) return none;
      const target = cells[0].firstElementChild ?? cells[0];
      for (const type of ["mousedown", "mouseup"]) target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
      target.click();
      return true;
    }
    return none;
  }

  // A box to mark. The bank may remember it from the last visit, so what is kept is how it should be, and not that it was pressed
  const BOX = "input[type=checkbox],input[type=radio],[role=checkbox],[role=radio],[role=switch]";
  function boxOf(el) {
    if (el.matches(BOX)) return el;
    if (el.control?.matches(BOX)) return el.control;
    const inside = [...all(el)].filter(node => node.matches(BOX));
    if (inside.length) return inside.length === 1 ? inside[0] : null;
    const near = el.parentElement ? [...all(el.parentElement)].filter(node => node.matches(BOX)) : [];
    return el.localName === "label" && near.length === 1 ? near[0] : null;
  }
  function marked(box) {
    if (box.matches("input")) return box.indeterminate ? "mixed" : box.checked;
    const value = box.getAttribute("aria-checked");
    return value === "true" ? true : value === "false" ? false : value === "mixed" ? "mixed" : null;
  }
  // How the box will be after the press that is now happening
  function afterPress(el) {
    const box = boxOf(el), now = box ? marked(box) : null;
    if (now === null) return undefined;
    return box.matches("[type=radio],[role=radio]") || now === "mixed" ? true : !now;
  }
  async function mark(step, values) {
    const state = () => { const [el] = find(step, values), box = el && boxOf(el); return box ? marked(box) : null; };
    for (let i = 0; i < 3; i++) {
      const now = state();
      if (now === null) return { error: "אי אפשר לדעת אם התיבה בבנק מסומנת, ולכן לא המשכנו." };
      if (now === step.want) return true;
      find(step, values)[0].click();
      await pause(400);
    }
    return state() === step.want ? true : { error: "הבנק לא קיבל את הסימון של אחת התיבות." };
  }

  // A report that was taught with "all the accounts" can also come down for one: the boxes beside it in the same list
  const splitList = step => innermost([...all()].filter(el => el.localName === step.tag && visible(el) && accountIn(textOf(el)) && boxOf(el)));
  const EVERY = /^\S*\s?(את )?כל החשבונות( ?\(?\d+\)?)?$/;
  // Marks one account and nothing else. The bank remembers the marks of the last visit, so every other box is looked at too.
  async function onlyThis(step, values) {
    const items = () => alike(step).filter(boxOf), mine = el => hasAccount(textOf(el), values.account);
    const every = () => {
      const found = step.split ? find({ do: "click", at: step.at }, values) : innermost([...all()].filter(el => visible(el) && EVERY.test(textOf(el)) && boxOf(el)));
      return found.length === 1 ? found[0] : null;
    };
    const walk = async visit => {
      const box = items().map(scroller).find(Boolean);
      if (box) { box.scrollTop = 0; await pause(250); }
      for (let i = 0; i < 400; i++) {
        if (await visit() || !box || box.scrollTop + box.clientHeight >= box.scrollHeight - 2) return;
        box.scrollTop += box.clientHeight * .8;
        await pause(250);
      }
    };
    // Presses, and waits until the mark has changed. The list may be drawn again, so the line is looked for each time
    const press = async get => {
      const el = get(), before = el && marked(boxOf(el));
      if (!el) return false;
      el.click();
      for (let i = 0; i < 12; i++) { await pause(100); const now = get(); if (now && marked(boxOf(now)) !== before) { await pause(300); return true; } }
      return false;
    };
    const steps = []; // counts only, for finding out what the bank did
    // The bank may close the list after a press. It is given time to come back by itself, and then it is opened again
    const ensure = async () => {
      for (let i = 0; i < 8 && !items().length; i++) await pause(250);
      if (items().length || !step.split) return;
      const found = step.opener ? find({ do: "click", at: step.opener }, values) : [];
      if (found.length !== 1) return void steps.push("הרשימה נסגרה");
      steps.push("נפתחה שוב");
      found[0].click();
      for (let i = 0; i < 16 && !items().length; i++) { await pause(250); if (i > 2) openList(step); }
      await pause(300);
    };
    const read = async () => {
      await ensure();
      const on = new Set(), seen = new Set();
      await walk(async () => { for (const el of items()) { const text = textOf(el); seen.add(text); if (marked(boxOf(el)) !== false) on.add(text); else on.delete(text); } });
      const all = every(), state = { all: all ? marked(boxOf(all)) : null, mine: [...on].filter(text => hasAccount(text, values.account)).length, others: [...on].filter(text => !hasAccount(text, values.account)) };
      steps.push(`${seen.size}/${on.size}/${state.mine}/${{ true: "כן", false: "לא", mixed: "חלקי", null: "אין" }[state.all]}`);
      return state;
    };
    const markMine = () => walk(async () => {
      const get = () => { const found = items().filter(mine); return found.length === 1 ? found[0] : null; };
      if (!get()) return false;
      if (marked(boxOf(get())) !== true) steps.push(`סימון ${await press(get) ? "נקלט" : "לא נקלט"}, ${items().length} שורות`);
      return true;
    });
    for (let round = 0; round < 6; round++) {
      const now = await read();
      if (now.mine === 1 && !now.others.length && now.all !== true) return true;
      // Many marks are cleared together, and a few one by one. The account is marked before the last one is cleared,
      // because the bank may not agree to a list with no account
      if (now.all === true || now.others.length > 3) { for (let i = 0; i < 2 && every() && marked(boxOf(every())) !== false; i++) if (!await press(every)) break; await markMine(); continue; }
      // After marking, the list is read again: the bank may have cleared the other account by itself
      if (!now.mine) { await markMine(); continue; }
      for (const text of now.others) await walk(async () => {
        const get = () => items().find(el => textOf(el) === text) ?? null;
        if (!get()) return false;
        if (marked(boxOf(get())) !== false) steps.push(`הורדה ${await press(get) ? "נקלטה" : "לא נקלטה"}, ${items().length} שורות`);
        return true;
      });
    }
    await read();
    return { error: `לא הצלחנו לסמן בבנק רק את החשבון הזה, ולכן הקובץ לא הורד. (שורות/מסומנות/שלי/כולם: ${steps.join(" , ")})` };
  }
  // The list may be closed under "choose an account". It is opened once in a while, and never when accounts are shown
  let opened = 0;
  function openList(step) {
    if (splitList(step).length || Date.now() - opened < 4000) return;
    const found = innermost([...all()].filter(el => visible(el) && /^בחר(ו|י|\/י)? חשבון( ספציפי)?$/.test(textOf(el))));
    if (found.length !== 1) return;
    opened = Date.now();
    found[0].click();
  }
  // Its structure without names and numbers, for a repair when the accounts were not found
  function listOutline(step) {
    if (here() !== step.frame) return null;
    const [el] = find({ do: "click", at: step.at }, {});
    if (!el) return null;
    let root = el;
    for (let i = 0; i < 6 && up(root) && up(root) !== document.body && !root.matches("ul,[role=listbox]"); i++) root = up(root);
    return outline(root, el);
  }

  function act(step, { account, date }) {
    if (step.split || step.box) return onlyThis(step, { account, date });
    if (step.want !== undefined) return mark(step, { account, date });
    if (step.do === "day") return pickDay(step, { account, date });
    const [el] = find(step, { account, date });
    el.scrollIntoView({ block: "center" });
    const send = (type, Kind = Event, more = {}) => el.dispatchEvent(new Kind(type, { bubbles: true, composed: true, cancelable: true, ...more }));
    const value = step.value === "account" ? account : step.value === "date" ? dateText(date, step.format) : step.text;
    if (step.do === "click") {
      for (const type of ["pointerover", "pointerdown"]) send(type, PointerEvent, { pointerType: "mouse", isPrimary: true });
      send("mouseover", MouseEvent); send("mousedown", MouseEvent);
      el.focus?.({ preventScroll: true });
      send("pointerup", PointerEvent, { pointerType: "mouse", isPrimary: true }); send("mouseup", MouseEvent);
      if (el.click) el.click(); else send("click", MouseEvent);
    }
    if (step.do === "type") {
      el.focus();
      const kind = el.localName === "textarea" ? HTMLTextAreaElement : HTMLInputElement;
      Object.getOwnPropertyDescriptor(kind.prototype, "value").set.call(el, value);
      send("input", InputEvent, { data: value, inputType: "insertText" }); send("change");
      if (step.leave) el.blur();
      return tidy(el.value) === value || (step.value === "account" && hasAccount(el.value, account));
    }
    if (step.do === "select") {
      const found = [...el.options].filter(option => (step.value === "account" ? hasAccount(option.text, account) : tidy(option.text) === value));
      if (found.length !== 1) return false;
      el.value = found[0].value;
      send("input"); send("change");
    }
    if (step.do === "enter") for (const type of ["keydown", "keypress", "keyup"]) send(type, KeyboardEvent, { key: "Enter", code: "Enter", keyCode: 13, which: 13 });
    return true;
  }

  // The tables now on the screen, for the combined Excel: [{ title, head: [...], lines: [[...]] }]
  function tables() {
    const found = [], cells = "th,td,[role=cell],[role=gridcell],[role=columnheader],[role=rowheader]";
    const nodes = [...all()].filter(el => el.matches("table,[role=table],[role=grid],[role=treegrid]") && visible(el));
    for (const node of innermost(nodes)) {
      const table = { title: "", head: [], lines: [] };
      for (const row of [...all(node)].filter(el => el.matches("tr,[role=row]") && visible(el))) {
        const inside = [...all(row)].filter(el => el.matches(cells));
        const line = inside.flatMap(el => [textOf(el), ...Array(Math.max(0, (el.colSpan || 1) - 1)).fill("")]);
        if (!line.some(Boolean)) continue;
        if (!table.lines.length && !table.head.length && inside.every(el => el.matches("th,[role=columnheader]"))) table.head = line;
        else table.lines.push(line);
      }
      const before = [...all()].filter(el => el.matches("h1,h2,h3,h4,h5,[role=heading]") && visible(el) && (el.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING));
      table.title = tidy(node.querySelector("caption")?.innerText ?? node.getAttribute("aria-label") ?? "") || (before.length ? textOf(before.at(-1)) : "");
      // Some pages keep the headings in a table of their own, above the lines
      const last = found.at(-1);
      if (last && !last.lines.length && !table.head.length && table.lines[0]?.length === last.head.length) last.lines = table.lines;
      else found.push(table);
    }
    return found.filter(t => t.lines.length && Math.max(...t.lines.map(line => line.length)) > 1);
  }

  // A long list draws only the lines that are in view
  function scroller(el) {
    for (let at = up(el); at && at !== document.body; at = up(at)) if (at.scrollHeight > at.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(at).overflowY)) return at;
    return null;
  }
  const alike = step => step.split ? splitList(step) : [...all()].filter(el => el.localName === step.tag && roleOf(el) === step.role && visible(el) && shape(el) === step.shape);
  function further(step) {
    const box = alike(step).map(scroller).find(Boolean);
    if (box) box.scrollTop = box.scrollTop + box.clientHeight >= box.scrollHeight - 2 ? 0 : box.scrollTop + box.clientHeight * .8;
  }
  // Every account in the list from which the user picked one. unread: lines whose account number was not recognized
  async function accounts(step, values) {
    if (here() !== step.frame) return null;
    if (step.split) openList(step);
    const found = new Set(), unread = new Set();
    const take = texts => { for (const text of texts) { const account = step.split ? accountIn(text) : readAccount(text, step.form); if (account) found.add(account); else if (/\d/.test(text)) unread.add(text); } };
    if (step.do === "select") {
      const list = find(step, values);
      if (list.length !== 1) return null;
      take([...list[0].options].map(option => option.text));
    } else {
      const box = alike(step).map(scroller).find(Boolean);
      if (box) { box.scrollTop = 0; await pause(250); }
      for (let i = 0; i < 400; i++) {
        take(alike(step).map(textOf));
        if (!box || box.scrollTop + box.clientHeight >= box.scrollHeight - 2) break;
        box.scrollTop += box.clientHeight * .8;
        await pause(250);
      }
      if (box) box.scrollTop = 0;
    }
    return found.size ? { accounts: [...found], unread: unread.size } : null;
  }

  // The calendar around a pressed day: the smallest part of the page with the days of a month, and with its heading when it is near
  function calendarOf(el) {
    const days = node => new Set([...all(node)].filter(n => !n.firstElementChild).map(textOf).filter(text => /^([1-9]|0[1-9]|[12]\d|3[01])$/.test(text)).map(Number)).size;
    let at = el, found = null;
    for (let i = 0; at && at !== document.body && i < 12; i++, at = up(at)) if (days(at) >= 28) { found = at; break; }
    for (let i = 0; found && i < 3 && !/(?<!\d)20\d\d(?!\d)/.test(textOf(found)) && up(found) !== document.body; i++) found = up(found);
    return found;
  }
  // Its structure, for writing support for it. Any text that is not a day, a year, a month or a day's name is hidden.
  function outline(root, chosen) {
    const lines = [], words = new Set([...MONTHS, ..."ראשון שני שלישי רביעי חמישי שישי שבת א ב ג ד ה ו ש א' ב' ג' ד' ה' ו' ש' הבא הקודם חודש שנה כל החשבונות בחר חשבון".split(" ")]);
    const hide = text => tidy(text).slice(0, 40).split(" ").map(w => (words.has(w) || /^(\d{1,2}|20\d\d|\d{1,2}[/.-]\d{1,2}([/.-](20)?\d\d)?)$/.test(w) ? w : w.replace(/\p{L}/gu, "x").replace(/\d/g, "9"))).join(" ");
    const sign = el => [el.localName, el.getAttribute("role"), (el.getAttribute("class") ?? "").split(/\s+/).slice(0, 4).join("."), el.getAttribute("type")].filter(Boolean).join(" ");
    (function walk(el, depth) {
      if (lines.length >= 150 || depth > 14) return;
      const own = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.data).join(" ").trim(), label = el.getAttribute("aria-label");
      lines.push(" ".repeat(depth) + sign(el) + (label ? ` [${hide(label)}]` : "") + (own ? ` "${hide(own)}"` : "") + (el === chosen ? "  <--" : "") + (el.disabled ? " disabled" : "") + (visible(el) ? "" : " hidden"));
      const inside = [...el.children, ...(el.shadowRoot?.children ?? [])];
      let same = 0, last = "";
      for (const child of inside) {
        if (["svg", "style", "script"].includes(child.localName)) continue;
        same = sign(child) === last ? same + 1 : 0; last = sign(child);
        if (same < 2 || child.contains(chosen)) walk(child, depth + 1); else if (same === 2) lines.push(" ".repeat(depth + 1) + "...");
      }
    })(root, 0);
    return lines;
  }

  const here = () => (window === top ? "top" : location.origin + location.pathname);
  function look(step, values) {
    if (here() !== step.frame) return null;
    const count = find(step, values).length;
    if (!count && step.split) openList(step);
    if (!count && step.pick === "account") further(step);
    return { count, sees: sees(values) };
  }
  return { tidy, hasAccount, formatOf, partOf, MONTHS, describe, path, shape, textOf, roleOf, target, visible, sees, tables, here, look, act, formOf, accounts, listOutline, calendarOf, outline, dayOf, isDay, openCalendar, afterPress, ROW, pressable };
})();
