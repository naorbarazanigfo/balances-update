"use strict";
// Makes an Excel file in the browser, so nothing is sent anywhere.
// Xlsx.read(bytes): the sheets of a file of the bank, as [{ name, lines }], or null when it is not a kind that can be read here.
// Xlsx.make([{ name, head, lines }]): a cell is text, a number, or { date: "yyyy-mm-dd" }. Returns a Blob.
const Xlsx = (() => {
  const bytes = text => new TextEncoder().encode(text);
  // eslint-disable-next-line no-control-regex
  const safe = text => String(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  const crc = data => { let c = ~0; for (const b of data) c = table[(c ^ b) & 255] ^ (c >>> 8); return ~c >>> 0; };
  const number = (size, value) => Array.from({ length: size }, (_, i) => (value >>> (8 * i)) & 255);

  // An uncompressed zip, which is what an xlsx file is
  function zip(files) {
    const parts = [], index = [];
    let at = 0;
    for (const [path, text] of Object.entries(files)) {
      const name = bytes(path), data = bytes(text);
      const info = [...number(2, 20), ...number(2, 0x800), ...number(2, 0), ...number(2, 0), ...number(2, 0x21),
        ...number(4, crc(data)), ...number(4, data.length), ...number(4, data.length), ...number(2, name.length), ...number(2, 0)];
      const head = new Uint8Array([...number(4, 0x04034b50), ...info, ...name]);
      index.push(...number(4, 0x02014b50), ...number(2, 20), ...info, ...number(2, 0), ...number(2, 0), ...number(2, 0), ...number(4, 0), ...number(4, at), ...name);
      parts.push(head, data);
      at += head.length + data.length;
    }
    const count = Object.keys(files).length;
    parts.push(new Uint8Array([...index, ...number(4, 0x06054b50), ...number(4, 0), ...number(2, count), ...number(2, count), ...number(4, index.length), ...number(4, at), ...number(2, 0)]));
    return new Blob(parts, { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  }

  const column = n => (n >= 26 ? column(Math.floor(n / 26) - 1) : "") + String.fromCharCode(65 + n % 26);
  function cell(value, at, style = 0) {
    if (value === "" || value == null) return "";
    if (value.date) return `<c r="${at}" s="2"><v>${Date.parse(value.date) / 864e5 + 25569}</v></c>`;
    if (typeof value === "number") return `<c r="${at}" s="${style || (Number.isInteger(value) ? 0 : 3)}"><v>${value}</v></c>`;
    return `<c r="${at}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${safe(value)}</t></is></c>`;
  }
  const shown = value => value?.date ?? String(value ?? "");

  function make(sheets) {
    const xml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
    const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", pack = "http://schemas.openxmlformats.org/package/2006";
    const kind = "application/vnd.openxmlformats-officedocument.spreadsheetml.";
    const files = {
      "[Content_Types].xml": `${xml}<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${kind}sheet.main+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${kind}worksheet+xml"/>`).join("")}<Override PartName="/xl/styles.xml" ContentType="${kind}styles+xml"/></Types>`,
      "_rels/.rels": `${xml}<Relationships xmlns="${pack}/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
      "xl/workbook.xml": `${xml}<workbook ${ns} xmlns:r="${office}"><sheets>${sheets.map(({ name }, i) => `<sheet name="${safe(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`,
      "xl/_rels/workbook.xml.rels": `${xml}<Relationships xmlns="${pack}/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${office}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length + 1}" Type="${office}/styles" Target="styles.xml"/></Relationships>`,
      // Cell styles: 0 plain, 1 head, 2 date, 3 number
      "xl/styles.xml": `${xml}<styleSheet ${ns}><numFmts count="1"><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF17375E"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="4"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="164" applyNumberFormat="1"/><xf numFmtId="4" applyNumberFormat="1"/></cellXfs></styleSheet>`,
    };
    for (const [i, { head, lines }] of sheets.entries()) {
      const all = [head, ...lines], end = column(head.length - 1) + all.length;
      const widths = head.map((_, c) => Math.min(45, all.reduce((most, line) => Math.max(most, shown(line[c]).length + 3), 10)));
      files[`xl/worksheets/sheet${i + 1}.xml`] = `${xml}<worksheet ${ns}><sheetViews><sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>${all.map((line, r) => `<row r="${r + 1}">${line.map((value, c) => cell(value, column(c) + (r + 1), r ? 0 : 1)).join("")}</row>`).join("")}</sheetData>${lines.length ? `<autoFilter ref="A1:${end}"/>` : ""}</worksheet>`;
    }
    return zip(files);
  }
  async function unzip(file) {
    const data = new Uint8Array(await file.arrayBuffer()), view = new DataView(data.buffer);
    let end = data.length - 22;
    while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
    if (end < 0) throw new Error("Not an xlsx file");
    const found = {};
    for (let n = view.getUint16(end + 10, true), at = view.getUint32(end + 16, true); n > 0; n--) {
      const [size, name, extra, note] = [view.getUint32(at + 20, true), ...[28, 30, 32].map(i => view.getUint16(at + i, true))];
      const start = view.getUint32(at + 42, true), packed = view.getUint16(at + 10, true);
      const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
      found[new TextDecoder().decode(data.subarray(at + 46, at + 46 + name))] = async () => {
        const part = new Blob([data.subarray(from, from + size)]);
        return packed ? new Response(part.stream().pipeThrough(new DecompressionStream("deflate-raw"))).text() : part.text();
      };
      at += 46 + name + extra + note;
    }
    return found;
  }

  const tags = (node, name) => [...node.getElementsByTagNameNS("*", name)];
  const isDate = code => /[dmy]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, ""));
  const dayText = serial => new Date(Math.floor(serial - 25569) * 864e5).toISOString().slice(0, 10).split("-").reverse().join("/");
  async function readXlsx(data) {
    const files = await unzip(new Blob([data]));
    const open = async path => new DOMParser().parseFromString(await files[path](), "application/xml");
    const book = await open("xl/workbook.xml"), links = tags(await open("xl/_rels/workbook.xml.rels"), "Relationship");
    const texts = node => tags(node, "t").filter(t => t.parentNode.localName !== "rPh").map(t => t.textContent).join("");
    const shared = files["xl/sharedStrings.xml"] ? tags(await open("xl/sharedStrings.xml"), "si").map(texts) : [];
    const styles = files["xl/styles.xml"] ? await open("xl/styles.xml") : null, dates = new Set();
    if (styles) {
      const codes = Object.fromEntries(tags(styles, "numFmt").map(f => [f.getAttribute("numFmtId"), f.getAttribute("formatCode") ?? ""]));
      [...(tags(styles, "cellXfs")[0]?.children ?? [])].forEach((xf, i) => { const id = xf.getAttribute("numFmtId") ?? "0"; if ((+id >= 14 && +id <= 17) || id === "22" || (codes[id] && isDate(codes[id]))) dates.add(String(i)); });
    }
    const found = [];
    for (const sheet of tags(book, "sheet").filter(s => !/hidden/i.test(s.getAttribute("state") ?? ""))) {
      const id = [...sheet.attributes].find(a => a.localName === "id" && a.prefix).value, target = links.find(r => r.getAttribute("Id") === id).getAttribute("Target");
      if (/chartsheet/.test(target)) continue;
      const lines = tags(await open(target.startsWith("/") ? target.slice(1) : "xl/" + target), "row").map(row => {
        const line = [];
        for (const c of tags(row, "c")) {
          const letters = c.getAttribute("r")?.match(/^[A-Z]+/)?.[0];
          const at = letters ? [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : line.length;
          const type = c.getAttribute("t"), v = tags(c, "v")[0]?.textContent ?? "";
          line[at] = type === "inlineStr" ? texts(c) : type === "s" ? shared[+v] ?? "" : type === "b" ? (v === "1" ? "כן" : "לא")
            : type === "e" || v === "" ? "" : type === "str" ? v : dates.has(c.getAttribute("s")) ? dayText(+v) : Number(v);
        }
        return Array.from(line, value => value ?? "");
      });
      found.push({ name: sheet.getAttribute("name"), lines });
    }
    return found;
  }
  // Many banks give a page or an XML file with the name of an Excel file
  function decode(data) {
    if (data[0] === 0xff && data[1] === 0xfe) return new TextDecoder("utf-16le").decode(data);
    const start = new TextDecoder("latin1").decode(data.subarray(0, 2000)), named = start.match(/(?:charset|encoding)\s*=\s*["']?([\w-]+)/i)?.[1];
    try { return new TextDecoder(named ?? "utf-8", { fatal: true }).decode(data); } catch { return new TextDecoder("windows-1255").decode(data); }
  }
  const tidy = text => text.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " ").trim();
  function readPage(text) {
    if (/<(\w+:)?Workbook[\s>]/.test(text)) {
      const book = new DOMParser().parseFromString(text, "application/xml");
      return tags(book, "Worksheet").map(sheet => ({ name: sheet.getAttribute("ss:Name") ?? "", lines: tags(sheet, "Row").map(row => {
        const line = [];
        for (const c of tags(row, "Cell")) {
          const at = c.getAttribute("ss:Index"), node = tags(c, "Data")[0], type = node?.getAttribute("ss:Type"), value = node?.textContent ?? "";
          line[at ? at - 1 : line.length] = type === "Number" && value !== "" ? Number(value) : type === "DateTime" ? value.slice(0, 10).split("-").reverse().join("/") : tidy(value);
        }
        return Array.from(line, value => value ?? "");
      }) }));
    }
    if (!/<table[\s>]/i.test(text)) return null;
    const page = new DOMParser().parseFromString(text, "text/html"); // it is only read: nothing in it runs or loads
    return [...page.querySelectorAll("table")].filter(t => !t.querySelector("table")).map(t => ({ name: "", lines: [...t.rows].map(row => [...row.cells].flatMap(c => [tidy(c.textContent), ...Array(Math.max(0, Math.min(c.colSpan, 100) - 1)).fill("")])) }));
  }
  async function read(data) {
    if (data[0] === 0x50 && data[1] === 0x4b) return readXlsx(data);
    if (data[0] === 0xd0 && data[1] === 0xcf) return null; // the old binary Excel
    return readPage(decode(data));
  }
  return { make, read };
})();
