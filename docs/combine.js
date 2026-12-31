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

  // One sheet may hold several tables, one under the other: a line or more of details, headings, and lines.
  // Headings are words only, right under a line with one cell.
  const filled = line => line.filter(v => v !== "");
  function sections(used) {
    const single = line => filled(line).length === 1, words = line => filled(line).every(v => typeof v === "string" && !/\d/.test(v));
    const heads = used.flatMap((line, i) => filled(line).length > 1 && words(line) && i > 0 && single(used[i - 1]) ? [i] : []);
    if (heads.length < 2) return null;
    const starts = heads.map(at => { let from = at; while (from > 0 && single(used[from - 1])) from--; return from; });
    return heads.map((at, n) => ({ title: String(filled(used[starts[n]])[0]).trim().slice(0, 200), head: used[at].map(String), lines: used.slice(at + 1, starts[n + 1] ?? used.length) })).filter(table => table.lines.length);
  }

  // A sheet of the bank usually opens with a few lines of details, and then the headings
  function fromSheets(sheets) {
    const full = line => line.filter(v => v !== "").length;
    return sheets.flatMap(({ name, lines }) => {
      const used = lines.filter(full), most = Math.max(0, ...used.map(full));
      if (most < 2) return [];
      const several = sections(used);
      if (several) return several;
      const at = used.findIndex(line => full(line) >= Math.max(2, most * .6) && line.filter(v => v !== "").every(v => typeof value(v) === "string"));
      const before = used.slice(0, Math.max(at, 0)).map(line => line.filter(v => v !== "").join(" ")).join(" · ");
      const table = { title: (before || name).slice(0, 200), head: at < 0 ? [] : used[at].map(String), lines: used.slice(at + 1) };
      return table.lines.length ? [table] : [];
    });
  }

  // In a file of all the accounts together, a line that names its account belongs to that account, and the rest are sums of the bank
  const WHOLE = "כל החשבונות";
  function apart(items) {
    const own = [], all = [];
    for (const item of items) for (const table of item.tables) {
      const at = item.account === WHOLE ? table.head.findIndex(name => /^(מספר |מס' )?חשבון$/.test(name.trim())) : -1;
      const isAccount = line => /^\d[\d\-\/ ]{3,}$/.test(String(line[at] ?? "").trim());
      if (at < 0 || !table.lines.some(isAccount)) { all.push({ item, table }); continue; }
      const without = line => line.filter((_, c) => c !== at), head = without(table.head), accounts = [], lines = [], rest = [];
      let before = []; // the bank writes the kind once, and leaves it empty in the next lines
      for (const line of table.lines) {
        if (!isAccount(line)) { rest.push(line); before = []; continue; }
        const same = line.slice(0, at).every(v => v === "");
        if (!same) before = line.slice(0, at);
        accounts.push(String(line[at]).trim());
        lines.push(without(same ? [...before, ...line.slice(before.length)] : line));
      }
      own.push({ item, table: { ...table, head, lines }, accounts });
      if (rest.length) all.push({ item, table: { ...table, lines: rest } });
    }
    return { own, all };
  }

  // items: [{ bank, account, date, report, file, tables }]
  function sheets(items) {
    const FIXED = ["בנק", "מספר חשבון", "תאריך"], made = [];
    const fixed = item => [item.bank, item.account, { date: item.date }];
    for (const report of new Set(items.map(item => item.report))) {
      const { own, all } = apart(items.filter(i => i.report === report));
      put(report, own);
      put(own.length ? `${report} - סיכומים` : report, all); // apart, so that no sum is counted twice
    }
    function put(name, tables) {
      const head = [...FIXED, "טבלה"], lines = [];
      for (const { item, table, accounts } of tables) {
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
        for (const [n, from] of table.lines.entries()) {
          const line = [...fixed(item), table.title];
          if (accounts) line[1] = accounts[n];
          from.forEach((text, c) => { line[places[c]] = value(text); });
          lines.push(line);
        }
      }
      if (lines.length) made.push({ name, head, lines: lines.map(line => Array.from({ length: head.length }, (_, c) => line[c] ?? "")) });
    }
    made.push({ name: "קבצים", head: [...FIXED, "דוח", "קובץ שירד", "שורות באקסל", "מקור השורות"], lines: items.map(item => [...fixed(item), item.report, item.file, item.tables.reduce((sum, t) => sum + t.lines.length, 0), item.tables.length ? (item.fromFile ? "הקובץ" : "המסך") : ""]) });
    return made;
  }
  return { sheets, value, fromSheets };
})();
