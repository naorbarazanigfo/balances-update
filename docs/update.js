// On entry: if a newer version of the site was published, reload once to get it.
// The browser may keep the old page for up to 10 minutes; this replaces the need for Ctrl+F5.
(function () {
  const find = (text) => Number((/update\.js\?v=(\d+)/.exec(text) || [])[1]) || 0;
  const mine = find(document.currentScript.src);
  const KEY = "balances-update-updated-to";

  // Never reload under someone who has already started working
  let busy = false;
  const mark = () => { busy = true; };
  ["pointerdown", "keydown"].forEach((name) => addEventListener(name, mark, { once: true, capture: true }));

  async function check() {
    const answer = await fetch(`${location.pathname}?check=${Date.now()}`, { cache: "no-store" });
    if (!answer.ok) return;
    const latest = find(await answer.text());
    // Once per version, so a page that stays old cannot reload forever
    if (latest <= mine || sessionStorage.getItem(KEY) === String(latest)) return;
    if (busy) return;
    sessionStorage.setItem(KEY, String(latest));
    location.replace(`${location.pathname}?v=${latest}`); // a new address, so no old copy of it is kept anywhere
  }
  check().catch(() => {}); // no network: keep working with the page we have
})();
