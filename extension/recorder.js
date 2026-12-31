"use strict";
// Teaching: remembers what the user presses in the bank's page until a file is downloaded.
// Only the account number and the date that were given in the site are recognized, and they are kept as "account" and "date".
// Any other typed value is refused and is never sent on. Passwords are not read.
(async () => {
  if (globalThis.bankRecorder) return;
  globalThis.bankRecorder = true;
  const P = BankPage, info = await chrome.runtime.sendMessage({ type: "teaching?" }).catch(() => null);
  if (!info) { globalThis.bankRecorder = false; return; }
  const { account, date, title, whole } = info;
  let on = true, bar = null, typed = null, last = null;
  // Nothing that moves money may be repeated by the extension
  const MONEY = /העבר(ה|ות|ת)|תשלום|לתשלום|שלם|קני(י)?ה|מכירה|הפקד(ה|ת)|משיכ(ה|ת)|הלווא(ה|ת)|(^|\s)(בצע|ביצוע)(\s|$)|חתימה|אישור הוראה|מחיקה/;

  // For finding out why teaching failed: only how many digits there were in each number that was pressed, never the digits
  const lengths = el => (P.textOf(el).match(/\d+/g) ?? []).slice(0, 6).map(part => part.length).join("-");
  const send = step => chrome.runtime.sendMessage({ type: "step", step: { frame: P.here(), sees: P.sees({ account, date }), ...step } }).catch(() => {});
  const refuse = text => { on = false; chrome.runtime.sendMessage({ type: "refuse", text }).catch(() => {}); };
  const digits = text => text.replace(/\D/g, "");

  function flush() {
    if (!typed || !on) return;
    const el = typed; typed = null;
    const text = P.tidy(el.value), at = P.describe(el);
    if (!text) return;
    const format = P.formatOf(text, date);
    if (format) return send({ do: "type", at, value: "date", format, leave: true });
    // Typing may stop in the middle of the number, when the page already offers the account
    if (P.hasAccount(text, account) || (digits(text).length >= 3 && digits(account).includes(digits(text)) && !/[^\d\s/-]/.test(text))) return send({ do: "type", at, value: "account" });
    refuse("הוקלד ערך שאינו מספר החשבון או התאריך שנכתבו באתר, ולכן הלימוד נעצר. צריך להקליד בדיוק אותם.");
  }

  const real = e => { let el = e.composedPath()[0]; if (el instanceof SVGElement) el = e.composedPath().find(node => node instanceof HTMLElement); return e.isTrusted && on && el instanceof Element && !(bar && e.composedPath().includes(bar)) ? el : null; };
  addEventListener("input", e => {
    const el = real(e);
    if (!el) return;
    if (el.matches("input[type=password]")) return refuse("קודם מתחברים לבנק, ורק אחר כך מתחילים ללמד. שום דבר מההתחברות לא נשמר.");
    if (!el.matches("textarea,input:not([type=checkbox]):not([type=radio])")) return;
    if (typed && typed !== el) flush();
    typed = el;
  }, true);
  addEventListener("change", e => {
    const el = real(e);
    if (!el) return;
    if (!el.matches("select")) return flush();
    if (el.closest("ngb-datepicker")) return;
    const text = P.tidy(el.selectedOptions[0]?.text), at = P.describe(el), format = P.formatOf(text, date) ?? P.partOf(text, date);
    if (P.hasAccount(text, account)) return send({ do: "select", at, value: "account", form: P.formOf(text, account) });
    if (format === "unclear") return refuse("היום והחודש בתאריך שבחרתם זהים, ואי אפשר לדעת מה נבחר. צריך ללמד עם תאריך אחר.");
    if (format) return send({ do: "select", at, value: "date", format });
    if (P.MONTHS.includes(text) || /^\d{1,4}$/.test(text)) return refuse("נבחר בבנק תאריך שונה מזה שנכתב באתר, ולכן הלימוד נעצר.");
    send({ do: "select", at, value: "text", text });
  }, true);
  addEventListener("keydown", e => {
    const el = real(e);
    if (!el || e.key !== "Enter" || !el.matches("input")) return;
    flush();
    if (on) send({ do: "enter", at: P.describe(el) });
  }, true);
  addEventListener("click", e => {
    const inner = real(e), numbers = inner ? lengths(P.target(inner)) : "";
    if (!inner) return;
    flush();
    if (!on) return;
    // The known calendar. Moving between its months is not kept, because the month is chosen by the date
    const picker = inner.closest("ngb-datepicker"), day = P.dayOf(inner);
    if (picker && day !== null) return P.isDay(day, date) ? send({ do: "day", tag: "ngb-datepicker", path: P.path(picker) }) : refuse("נבחר בלוח השנה תאריך שונה מזה שנכתב באתר, ולכן הלימוד נעצר.");
    if (inner.closest("ngb-datepicker-navigation,.ngb-dp-header")) return;
    // A day in a calendar may sit inside a line of a list, so it is looked for first
    if (/^\d{1,2}$/.test(P.textOf(inner))) {
      const calendar = P.calendarOf(inner);
      if (calendar) return send({ do: "click", calendar: true, tag: inner.localName, role: P.roleOf(inner), outline: P.outline(calendar, inner) });
    }
    const el = P.target(inner);
    if (el.matches("select,option,textarea,input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]):not([type=image])") && !el.readOnly) return;
    // A press on a label also presses its field
    if (last?.el.localName === "label" && last.el.control === el && e.timeStamp - last.time < 300) return;
    last = { el, time: e.timeStamp };
    const text = P.textOf(el), short = text.length <= 60, tag = el.localName, role = P.roleOf(el);
    if (short && MONEY.test(text || el.value || el.getAttribute("aria-label") || "")) return refuse(`נלחץ "${text || el.value || "כפתור"}". התוסף לא לומד לחיצות שיכולות לבצע פעולה בחשבון.`);
    const format = P.formatOf(text, date);
    if (format) return send({ do: "click", pick: "date", format, tag, role, shape: P.shape(el) });
    if (/^\d{1,2}$/.test(text) || P.MONTHS.includes(text)) return refuse("התאריך נבחר מלוח שנה. צריך להקליד אותו בשדה, כי לוח שנה נראה אחרת בכל חודש.");
    const opens = el.matches("[aria-haspopup],[aria-expanded],[role=combobox]");
    if (!opens && text.length <= 200 && P.hasAccount(text, account)) return send({ do: "click", pick: "account", box: P.afterPress(el) !== undefined || undefined, tag, role, shape: P.shape(el), form: P.formOf(text, account) });
    // A press inside the line of the account: the name of the client, or a small button
    const row = el.closest(P.ROW);
    if (!opens && row && row !== el && P.hasAccount(P.textOf(row), account)) return send({ do: "click", pick: "account", tag: row.localName, role: P.roleOf(row), shape: P.shape(row), form: P.formOf(P.textOf(row), account), inner: P.path(el, row) });
    // A press on an empty place only closes what is open, so a run goes on without it when the place is not found
    const soft = !el.closest(P.pressable) && Boolean(el.firstElementChild);
    const every = /^\S*\s?(את )?כל החשבונות( ?\(?\d+\)?)?$/.test(text), want = P.afterPress(el);
    send({ do: "click", at: P.describe(el), numbers, soft, want, every, near: every && want === undefined ? P.outline(el.parentElement ?? el, el) : undefined });
  }, true);

  chrome.runtime.onMessage.addListener(message => { if (message.type === "teaching-over") { on = false; bar?.remove(); globalThis.bankRecorder = false; } });
  if (window !== top) return;
  const show = () => {
    bar = document.createElement("div");
    const root = bar.attachShadow({ mode: "closed" });
    root.innerHTML = `<style>div{position:fixed;z-index:2147483647;bottom:16px;left:50%;transform:translateX(-50%);display:flex;gap:12px;align-items:center;max-width:92vw;padding:10px 16px;direction:rtl;font:15px/1.4 "Segoe UI",Arial,sans-serif;color:#fff;background:#18181c;border:2px solid #d4181f;border-radius:6px;box-shadow:0 6px 24px rgb(0 0 0/.4)}button{font:inherit;padding:4px 12px;color:#fff;background:#3b3c42;border:1px solid #77797f;border-radius:4px;cursor:pointer}</style><div role="status"><span></span><button type="button" id="came">הקובץ ירד</button><button type="button" id="cancel">ביטול</button></div>`;
    root.querySelector("span").textContent = `התוסף לומד: ${title}. ${whole ? "" : `בוחרים את חשבון ${account}, `}מקלידים את התאריך ומורידים קובץ אקסל. הלימוד אמור להסתיים לבד.`;
    root.querySelector("#came").addEventListener("click", () => chrome.runtime.sendMessage({ type: "came" }).catch(() => {}));
    root.querySelector("#cancel").addEventListener("click", () => refuse("הלימוד בוטל."));
    document.documentElement.append(bar);
  };
  if (document.body) show(); else addEventListener("DOMContentLoaded", show, { once: true });
})();
