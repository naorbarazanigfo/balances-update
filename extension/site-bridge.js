"use strict";
// Connects the site to the extension. The site sends { type, id, ... } and gets back { type: "answer", id, ... }.
(() => {
  const TAG = "balances-update";
  const post = message => window.postMessage({ ...message, tag: TAG, from: "extension" }, location.origin);
  const saving = new Map(); // files that the site is now writing to the user's folder
  chrome.runtime.onMessage.addListener((message, sender, respond) => {
    post(message);
    if (message.type !== "file") return false;
    saving.set(message.id, respond);
    return true;
  });
  window.addEventListener("message", async e => {
    if (e.source !== window || e.data?.tag !== TAG || e.data.from !== "site") return;
    const { tag, from, id, ...message } = e.data;
    if (message.type === "stored") { saving.get(id)?.({ name: message.name, wrong: message.wrong }); saving.delete(id); return; }
    let answer;
    try { answer = await chrome.runtime.sendMessage(message); }
    catch { answer = { error: "התוסף עודכן. צריך לרענן את הדף." }; }
    post({ ...answer, type: "answer", id });
  });
})();
