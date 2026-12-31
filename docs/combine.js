"use strict";
// Puts the tables that the bank showed into one Excel: a sheet for every report, and in it the lines of all the accounts.
const Combine = (() => {
  // "1,234.50-" and "₪ -1,234.50" are numbers. A long number, or one that starts with 0, is an account or a code.
  function value(text) {
    if (typeof text !== "string") return text;
    const bare = text.replace(/[₪$€£\s]|ש"ח|ש״ח/g, "").replace(/[−–]/g, "-");
    const m = bare.match(/^([-+]?)(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(-?)$/) ?? bare.match(/^()\((\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(\))$/);
    if (!m || (m[1] && m[4]) || (/^0\d/.test(m[2])) || (!m[3] && !m[2].includes(",") && m[2].length > 9)) {
      const date = text.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{4}|\d{2})$/);
      if (!date || +date[1] > 31 || +date[2] > 12 || !+date[1] || !+date[2]) return text;
      return { date: `${date[3].length === 2 ? "20" + date[3] : date[3]}-${date[2].padStart(2, "0")}-${date[1].padStart(2, "0")}` };
    }
    const size = Number(m[2].replaceAll(",", "") + (m[3] ?? ""));
    return m[1] === "-" || m[4] ? -size : size;
  }

  // A sheet of the bank usually opens with a few lines of details, and then the headings
  function fromSheets(sheets) {
    const full = line => line.filter(v => v !== "").length;
    return sheets.flatMap(({ name, lines }) => {
      const used = lines.filter(full), most = Math.max(0, ...used.map(full));
      if (most < 2) return [];
      const at = used.findIndex(line => full(line) >= Math.max(2, most * .6) && line.filter(v => v !== "").every(v => typeof value(v) === "string"));
      const before = used.slice(0, Math.max(at, 0)).map(line => line.filter(v => v !== "").join(" ")).join(" · ");
      const table = { title: (before || name).slice(0, 200), head: at < 0 ? [] : used[at].map(String), lines: used.slice(at + 1) };
      return table.lines.length ? [table] : [];
    });
  }

  // items: [{ bank, account, date, report, file, tables }]
  function sheets(items) {
    const FIXED = ["בנק", "מספר חשבון", "תאריך"], made = [];
    const fixed = item => [item.bank, item.account, { date: item.date }];
    for (const report of new Set(items.map(item => item.report))) {
      const head = [...FIXED, "טבלה"], lines = [];
      for (const item of items.filter(i => i.report === report)) for (const table of item.tables) {
        // The same heading twice in one table is two columns
        const used = {}, width = Math.max(table.head.length, ...table.lines.map(line => line.length));
        const places = Array.from({ length: width }, (_, c) => {
          const name = table.head[c] || `עמודה ${c + 1}`;
          used[name] = (used[name] ?? 0) + 1;
          const full = used[name] > 1 ? `${name} (${used[name]})` : name;
          let at = head.indexOf(full, FIXED.length + 1);
          if (at < 0) at = head.push(full) - 1;
          return at;
        });
        for (const from of table.lines) {
          const line = [...fixed(item), table.title];
          from.forEach((text, c) => { line[places[c]] = value(text); });
          lines.push(line);
        }
      }
      if (lines.length) made.push({ name: report, head, lines: lines.map(line => Array.from({ length: head.length }, (_, c) => line[c] ?? "")) });
    }
    made.push({ name: "קבצים", head: [...FIXED, "דוח", "קובץ שירד", "שורות באקסל", "מקור השורות"], lines: items.map(item => [...fixed(item), item.report, item.file, item.tables.reduce((sum, t) => sum + t.lines.length, 0), item.tables.length ? (item.fromFile ? "הקובץ" : "המסך") : ""]) });
    return made;
  }
  return { sheets, value, fromSheets };
})();
