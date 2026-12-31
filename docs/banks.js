"use strict";
// The menu. To add a bank: here, and in BANKS and the addresses of the extension. To add a report: only here.
// soon: shown, but not ready yet.
const REPORTS = [
  { id: "balances", title: "ריכוז יתרות" },
  { id: "portfolio", title: "שווי תיק" },
  { id: "transactions", title: "תנועות", soon: true },
];
const BANKS = [
  { id: "hapoalim", name: "פועלים", reports: REPORTS },
  { id: "leumi", name: "לאומי", soon: true },
  { id: "mizrahi", name: "מזרחי", soon: true },
];
