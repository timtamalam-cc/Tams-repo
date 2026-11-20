/* global classify, DEFAULT_CATEGORIES, PURGE_DEFAULT */
const $ = (id) => document.getElementById(id);
const store = {
  get: (defaults) => new Promise((r) => chrome.storage.local.get(defaults, r)),
  set: (obj) => new Promise((r) => chrome.storage.local.set(obj, r)),
};

let state = { pubs: [], categories: DEFAULT_CATEGORIES, purge: PURGE_DEFAULT, template: null };
let stopRequested = false;

// ---------- running code inside a logged-in substack.com tab ----------
async function getSubstackTab() {
  const tabs = await chrome.tabs.query({ url: "https://substack.com/*" });
  if (tabs.length) return tabs[0].id;
  const tab = await chrome.tabs.create({ url: "https://substack.com/home", active: false });
  await new Promise((resolve) => {
    const listener = (id, info) => {
      if (id === tab.id && info.status === "complete") {
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(listener);
  });
  return tab.id;
}

async function runInSubstack(func, args = []) {
  const tabId = await getSubstackTab();
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", func, args });
  return res.result;
}

// ---------- 1. scan ----------
function pageFetchJson(path) {
  return fetch(path, { credentials: "include" }).then(async (r) => ({
    status: r.status,
    body: r.ok ? await r.json() : (await r.text()).slice(0, 300),
  }));
}

function parseSubscriptions(body) {
  const pubById = new Map();
  for (const p of body.publications || []) pubById.set(p.id, p);
  const out = [];
  const seen = new Set();
  const subs = body.subscriptions || [];
  for (const s of subs) {
    const p = s.publication || pubById.get(s.publication_id);
    if (!p || seen.has(p.id)) continue;
    seen.add(p.id);
    out.push(toPub(p, s));
  }
  for (const p of pubById.values()) if (!seen.has(p.id)) out.push(toPub(p, null));
  return out;
}

function toPub(p, s) {
  const state = (s && (s.membership_state || s.type)) || "";
  return {
    id: p.id,
    name: p.name || p.subdomain,
    subdomain: p.subdomain,
    customDomain: p.custom_domain || null,
    url: p.custom_domain ? `https://${p.custom_domain}` : `https://${p.subdomain}.substack.com`,
    description: [p.hero_text, p.description, p.copyright].filter(Boolean).join(" "),
    paid: /paid|subscribed|founding|comp/i.test(state) && !/free/i.test(state),
    membership: state,
    postTitles: [],
  };
}

async function fetchPostTitles(pub) {
  const hosts = [pub.customDomain, `${pub.subdomain}.substack.com`].filter(Boolean);
  for (const host of hosts) {
    try {
      const r = await fetch(`https://${host}/api/v1/archive?sort=new&limit=12`);
      if (!r.ok) continue;
      const posts = await r.json();
      return posts.map((x) => [x.title, x.subtitle].filter(Boolean).join(" — "));
    } catch (e) {
      /* custom domains are outside this extension's permissions; fall through */
    }
  }
  return [];
}

async function scan() {
  $("scan").disabled = true;
  $("scanStatus").textContent = "Reading your subscriptions…";
  try {
    const res = await runInSubstack(pageFetchJson, ["/api/v1/subscriptions"]);
    if (res.status === 401 || res.status === 403) throw new Error("Not logged in. Log in at substack.com and try again.");
    if (res.status !== 200) throw new Error(`Substack returned ${res.status}: ${res.body}`);
    const pubs = parseSubscriptions(res.body);
    if (!pubs.length) throw new Error("Found no subscriptions in Substack's response. Its format may have changed.");
    if ($("withPosts").checked) {
      let done = 0;
      const queue = [...pubs];
      const worker = async () => {
        while (queue.length) {
          const p = queue.shift();
          p.postTitles = await fetchPostTitles(p);
          $("scanStatus").textContent = `Reading recent posts… ${++done}/${pubs.length}`;
        }
      };
      await Promise.all([worker(), worker(), worker(), worker()]);
    }
    state.pubs = pubs;
    relabel(true);
    await store.set({ pubs: state.pubs });
    $("scanStatus").textContent = `Found ${pubs.length} subscriptions.`;
  } catch (e) {
    $("scanStatus").textContent = `Scan failed: ${e.message}`;
  } finally {
    $("scan").disabled = false;
  }
}

// ---------- 2. review ----------
function relabel(resetTicks) {
  for (const p of state.pubs) {
    const c = classify(p, state.categories);
    p.label = c.label;
    p.scores = c.scores;
    p.hits = c.hits;
    if (resetTicks || p.checked === undefined) p.checked = state.purge.includes(c.label) && !p.paid;
  }
  render();
}

function render() {
  const filter = $("filter").value;
  const rows = state.pubs
    .slice()
    .sort((a, b) => Number(b.checked) - Number(a.checked) || a.label.localeCompare(b.label) || a.name.localeCompare(b.name))
    .filter((p) => filter === "all" || (filter === "checked") === !!p.checked);
  const tbody = $("rows");
  tbody.textContent = "";
  for (const p of rows) {
    const tr = document.createElement("tr");
    const cb = document.createElement("input");
    cb.type = "checkbox";
    cb.checked = !!p.checked;
    cb.onchange = () => { p.checked = cb.checked; store.set({ pubs: state.pubs }); counts(); };
    const td0 = document.createElement("td"); td0.append(cb);
    const td1 = document.createElement("td");
    const a = document.createElement("a"); a.href = p.url; a.target = "_blank"; a.textContent = p.name;
    td1.append(a);
    if (p.paid) { const s = document.createElement("div"); s.className = "paid"; s.textContent = "Paid subscription: cancel billing separately"; td1.append(s); }
    const td2 = document.createElement("td");
    const tag = document.createElement("span"); tag.className = `tag ${p.label}`; tag.textContent = p.label; td2.append(tag);
    const td3 = document.createElement("td"); td3.className = "why";
    td3.textContent = Object.entries(p.hits || {}).filter(([, h]) => h.length).map(([c, h]) => `${c}: ${h.slice(0, 6).join(", ")}`).join(" · ") || "no keyword matches";
    tr.append(td0, td1, td2, td3);
    tbody.append(tr);
  }
  counts();
}

function counts() {
  const by = {};
  for (const p of state.pubs) by[p.label] = (by[p.label] || 0) + 1;
  const ticked = state.pubs.filter((p) => p.checked).length;
  $("counts").textContent = `${state.pubs.length} total · ` + Object.entries(by).map(([k, v]) => `${k} ${v}`).join(" · ") + ` · ${ticked} ticked`;
}

function renderKeywordEditors() {
  const box = $("kwEditors");
  box.textContent = "";
  for (const [cat, words] of Object.entries(state.categories)) {
    const wrap = document.createElement("div");
    const h = document.createElement("b"); h.textContent = cat;
    const ta = document.createElement("textarea"); ta.dataset.cat = cat; ta.value = words.join("\n");
    wrap.append(h, ta);
    box.append(wrap);
  }
  const pt = $("purgeTopics");
  pt.textContent = "";
  for (const cat of [...Object.keys(state.categories), "Mixed"]) {
    const l = document.createElement("label");
    const cb = document.createElement("input"); cb.type = "checkbox"; cb.value = cat; cb.checked = state.purge.includes(cat);
    l.append(cb, ` ${cat} `);
    pt.append(l);
  }
}

async function saveKeywords() {
  const cats = {};
  document.querySelectorAll("#kwEditors textarea").forEach((ta) => {
    cats[ta.dataset.cat] = ta.value.split("\n").map((s) => s.trim()).filter(Boolean);
  });
  state.categories = cats;
  state.purge = [...document.querySelectorAll("#purgeTopics input:checked")].map((i) => i.value);
  await store.set({ categories: state.categories, purge: state.purge });
  relabel(true);
  await store.set({ pubs: state.pubs });
}

// ---------- 3. teach ----------
async function toggleTeach() {
  const { teaching } = await store.get({ teaching: false });
  if (!teaching) {
    await store.set({ teaching: true, captures: [] });
    $("teach").textContent = "Stop teaching";
    $("teachStatus").textContent = "Recording. Now unsubscribe from one publication in another tab, then come back.";
    return;
  }
  await store.set({ teaching: false });
  $("teach").textContent = "Start teaching";
  const { captures } = await store.get({ captures: [] });
  const tpl = buildTemplate(captures);
  if (!tpl) {
    $("teachStatus").textContent = captures.length
      ? `Recorded ${captures.length} request(s), but none mentioned a publication from your scan. Scan first, then teach again.\n` + captures.map((c) => `${c.method} ${c.url}`).join("\n")
      : "Nothing was recorded. Make sure you unsubscribed while teaching was on.";
    return;
  }
  state.template = tpl;
  await store.set({ template: tpl });
  showTemplate();
}

function buildTemplate(captures) {
  for (const c of captures) {
    const text = `${c.url}\n${c.body || ""}`;
    const pub = state.pubs.find(
      (p) => new RegExp(`(^|[^0-9])${p.id}([^0-9]|$)`).test(text) || (p.subdomain && text.includes(`${p.subdomain}.substack.com`)) || (p.customDomain && text.includes(p.customDomain))
    );
    if (!pub) continue;
    const sub = (s) => {
      if (s == null) return s;
      let out = s;
      if (pub.customDomain) out = out.split(pub.customDomain).join("{{host}}");
      out = out.split(`${pub.subdomain}.substack.com`).join("{{host}}");
      out = out.replace(new RegExp(`(^|[^0-9])${pub.id}(?=[^0-9]|$)`, "g"), "$1{{id}}");
      return out;
    };
    return { method: c.method, url: sub(c.url), body: sub(c.body), learnedFrom: pub.name };
  }
  return null;
}

function showTemplate() {
  const t = state.template;
  $("teachStatus").textContent = t ? `Learned from unsubscribing "${t.learnedFrom}". It will repeat this request for each ticked publication:` : "";
  $("template").textContent = t ? `${t.method} ${t.url}\n${t.body || "(no body)"}` : "";
}

// ---------- 4. apply ----------
function requestFor(pub) {
  const t = state.template;
  const host = t.url.includes("{{host}}") || (t.body || "").includes("{{host}}") ? `${pub.subdomain}.substack.com` : "";
  const fill = (s) => (s == null ? s : s.split("{{id}}").join(String(pub.id)).split("{{host}}").join(host));
  let body = fill(t.body);
  const headers = {};
  if (body) {
    try {
      const parsed = JSON.parse(body);
      if (parsed && parsed.__form) {
        body = new URLSearchParams(Object.entries(parsed.__form).flatMap(([k, vs]) => vs.map((v) => [k, v]))).toString();
        headers["Content-Type"] = "application/x-www-form-urlencoded";
      } else headers["Content-Type"] = "application/json";
    } catch (e) {
      headers["Content-Type"] = "application/x-www-form-urlencoded";
    }
  }
  return { method: t.method, url: fill(t.url), body, headers };
}

function pageSend(req) {
  return fetch(req.url, { method: req.method, headers: req.headers, body: req.body || undefined, credentials: "include" })
    .then(async (r) => ({ status: r.status, text: (await r.text()).slice(0, 200) }))
    .catch((e) => ({ status: 0, text: String(e) }));
}

async function send(req) {
  if (new URL(req.url).host === "substack.com") return runInSubstack(pageSend, [req]);
  return pageSend(req); // publication subdomain: send from the extension with your cookies
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (s) => { $("log").textContent += s + "\n"; $("log").scrollTop = 1e9; };

async function apply(dry) {
  const targets = state.pubs.filter((p) => p.checked);
  if (!state.template) return alert("Teach it first (step 3).");
  if (!targets.length) return alert("Nothing is ticked.");
  if (!dry && !confirm(`Unsubscribe from ${targets.length} publications?`)) return;
  stopRequested = false;
  $("log").textContent = "";
  const { removed } = await store.get({ removed: [] });
  let ok = 0;
  for (const p of targets) {
    if (stopRequested) { log("Stopped."); break; }
    const req = requestFor(p);
    if (dry) { log(`${p.name}: ${req.method} ${req.url} ${req.body || ""}`); continue; }
    const res = await send(req);
    const good = res.status >= 200 && res.status < 300;
    log(`${good ? "✓" : "✗"} ${p.name} (${res.status}${good ? "" : ": " + res.text})`);
    if (good) {
      ok++;
      p.checked = false;
      p.removed = true;
      removed.push({ name: p.name, url: p.url, label: p.label, at: new Date().toISOString() });
      await store.set({ removed, pubs: state.pubs });
    }
    await sleep(1500 + Math.random() * 1500); // human pace
  }
  if (!dry) {
    log(`Done: ${ok}/${targets.length} unsubscribed.`);
    state.pubs = state.pubs.filter((p) => !p.removed);
    await store.set({ pubs: state.pubs });
    render();
  }
}

async function exportRemoved() {
  const { removed } = await store.get({ removed: [] });
  const csv = ["name,url,label,removed_at", ...removed.map((r) => [r.name, r.url, r.label, r.at].map((v) => `"${String(v).replace(/"/g, '""')}"`).join(","))].join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  a.download = "substack-removed.csv";
  a.click();
}

// ---------- init ----------
(async () => {
  const saved = await store.get({ pubs: [], categories: DEFAULT_CATEGORIES, purge: PURGE_DEFAULT, template: null, teaching: false });
  Object.assign(state, { pubs: saved.pubs, categories: saved.categories, purge: saved.purge, template: saved.template });
  $("teach").textContent = saved.teaching ? "Stop teaching" : "Start teaching";
  renderKeywordEditors();
  if (state.pubs.length) relabel(false);
  showTemplate();
  $("scan").onclick = scan;
  $("filter").onchange = render;
  $("selectPurge").onclick = () => { state.pubs.forEach((p) => (p.checked = state.purge.includes(p.label) && !p.paid)); render(); store.set({ pubs: state.pubs }); };
  $("selectNone").onclick = () => { state.pubs.forEach((p) => (p.checked = false)); render(); store.set({ pubs: state.pubs }); };
  $("saveKw").onclick = saveKeywords;
  $("resetKw").onclick = async () => { state.categories = DEFAULT_CATEGORIES; state.purge = PURGE_DEFAULT; renderKeywordEditors(); await saveKeywords(); };
  $("teach").onclick = toggleTeach;
  $("dryRun").onclick = () => apply(true);
  $("apply").onclick = () => apply(false);
  $("stop").onclick = () => { stopRequested = true; };
  $("exportRemoved").onclick = exportRemoved;
})();
