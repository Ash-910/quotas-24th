import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_KEY, EMAIL_DOMAIN, GANG_TAG, GANG_NAME, GANG_LOGO, GATE_IMAGE, GANG_MOTTO } from "./config.js?v=11";
document.title = `${GANG_TAG} ${GANG_NAME} · Quotas`;

const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: "gang-quotas-auth" },
});
const app = document.getElementById("app");
const KEYS = ["barils", "atm", "cambriolages", "vols", "conteneurs", "gofast", "pochons"];
const SHORT = { barils: "Barils", atm: "ATM", cambriolages: "Cambrio.", vols: "Vols", conteneurs: "Conteneurs", gofast: "Go fast", pochons: "Pochons" };

const state = {
  session: null,
  me: null,           // profile row
  activities: [],     // [{key,label,quota,sort}]
  profiles: [],       // chef only: all profiles
  entries: [],        // own entries (member) or all entries (chef)
  proofs: [],         // proof screenshots metadata, same visibility as entries
  week: mondayISO(new Date()),
  dirty: false,
  gateError: null,
};

/* ------------------------------------------------------------------ helpers */

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") el.setAttribute("style", v);
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

const ICONS = {
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  lock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  unlock: '<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/>',
  out: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  minus: '<path d="M5 12h14"/>',
  key: '<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
  copy: '<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2"/>',
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/>',
  crown: '<path d="M11.56 3.27a.5.5 0 0 1 .88 0l2.95 5.6a1 1 0 0 0 1.52.29l4.27-3.66a.5.5 0 0 1 .82.52l-2.83 10.24a1 1 0 0 1-.96.74H5.79a1 1 0 0 1-.96-.74L2 5.98a.5.5 0 0 1 .82-.52l4.27 3.66a1 1 0 0 0 1.52-.29z"/><path d="M5 21h14"/>',
  dice: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M8 8h.01"/><path d="M16 16h.01"/><path d="M12 12h.01"/>',
  image: '<rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  calendar: '<rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/>',
  user: '<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
  trophy: '<path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6"/><path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18"/><path d="M4 22h16"/><path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22"/><path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  sliders: '<path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M2 14h4"/><path d="M10 8h4"/><path d="M18 16h4"/>',
  power: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>',
  box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  up: '<path d="m18 15-6-6-6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
};
function icon(name) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("class", "svg");
  s.setAttribute("aria-hidden", "true");
  s.innerHTML = ICONS[name];
  return s;
}

function pad(n) { return String(n).padStart(2, "0"); }
function toISO(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function fromISO(s) { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); }
function mondayISO(date) {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return toISO(d);
}
function addWeeks(iso, n) { const d = fromISO(iso); d.setDate(d.getDate() + 7 * n); return toISO(d); }
const fmtDay = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short" });
const fmtShort = new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit" });
const fmtTime = new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" });
function weekTitle(iso) {
  const a = fromISO(iso); const b = fromISO(addWeeks(iso, 1)); b.setDate(b.getDate() - 1);
  return `Du ${fmtDay.format(a).replace(".", "")} au ${fmtDay.format(b).replace(".", "")}`;
}
function thisWeek() { return mondayISO(new Date()); }
function weekNote(iso) {
  const diff = Math.round((fromISO(thisWeek()) - fromISO(iso)) / (7 * 864e5));
  if (diff === 0) return { text: "Semaine en cours", now: true };
  if (diff === 1) return { text: "Semaine dernière" };
  if (diff > 1) return { text: `Il y a ${diff} semaines` };
  return { text: "À venir" };
}

function quotaOf(key) { return state.activities.find((a) => a.key === key)?.quota ?? 1; }
function evalEntry(e) {
  if (!e) return { filled: false, hits: 0, progress: 0, ok: false };
  let hits = 0, sum = 0;
  for (const k of KEYS) {
    const q = quotaOf(k); const v = Number(e[k] || 0);
    if (v >= q) hits++;
    sum += Math.min(v / q, 1);
  }
  return { filled: true, hits, progress: sum / KEYS.length, ok: hits === KEYS.length };
}
// what a member did above the quota, e.g. ["+60 barils", "+1 ATM"]
function surplusOf(e) {
  if (!e) return [];
  return KEYS.flatMap((k) => { const d = Number(e[k] || 0) - quotaOf(k); return d > 0 ? [`+${d.toLocaleString("fr-FR")} ${(SHORT[k] || k).toLowerCase().replace("atm", "ATM")}`] : []; });
}
function hasExtra(e) { return !!e && (surplusOf(e).length > 0 || !!(e.extra || "").trim()); }
// floor, so a sheet missing one unit never reads 100 %
function pct(p) { return Math.floor(p * 100 + 1e-9); }

function seasonStats(entries) {
  const byWeek = new Map(entries.map((e) => [e.week_start, e]));
  const evals = entries.map(evalEntry);
  const filled = evals.length;
  const valid = evals.filter((x) => x.ok).length;
  const avg = filled ? evals.reduce((s, x) => s + x.progress, 0) / filled : null;
  // current streak: walk back from this week; an empty current week does not break it
  let streak = 0; let w = thisWeek();
  if (!byWeek.has(w)) w = addWeeks(w, -1);
  while (byWeek.has(w) && evalEntry(byWeek.get(w)).ok) { streak++; w = addWeeks(w, -1); }
  // best streak
  let best = 0, run = 0, prev = null;
  for (const e of [...entries].sort((a, b) => a.week_start.localeCompare(b.week_start))) {
    const ok = evalEntry(e).ok;
    run = ok ? (prev && addWeeks(prev, 1) === e.week_start && run > 0 ? run + 1 : 1) : 0;
    best = Math.max(best, run); prev = e.week_start;
  }
  const totals = Object.fromEntries(KEYS.map((k) => [k, entries.reduce((s, e) => s + Number(e[k] || 0), 0)]));
  const extras = entries.filter(hasExtra).length;
  return { filled, valid, avg, streak, best, totals, extras };
}

function stamp(ev, locked) {
  if (!ev.filled) return h("span", { class: "stamp" }, "Rien rempli");
  return h("span", { class: ev.ok ? "stamp ok" : "stamp ko" },
    ev.ok ? icon("check") : null, ev.ok ? "Validé" : `Manquant · ${KEYS.length - ev.hits}`,
    locked ? icon("lock") : null);
}

let toastTimer;
function toast(msg) {
  let t = document.querySelector(".toast");
  if (!t) { t = h("div", { class: "toast", role: "status" }); document.body.append(t); }
  t.replaceChildren(icon("check"), msg);
  requestAnimationFrame(() => t.classList.add("show"));
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
}

function errorText(e) {
  const m = e?.message || String(e);
  if (/Invalid login credentials/i.test(m)) return "Pseudo ou mot de passe incorrect.";
  if (/Failed to fetch|NetworkError/i.test(m)) return "Pas de connexion au serveur. Vérifie ta connexion et réessaie.";
  if (/JWT|session/i.test(m)) return "Ta session a expiré. Reconnecte-toi.";
  return m;
}

function setBusy(btn, busy) { btn.disabled = busy; btn.classList.toggle("loading", busy); }

/* theme: dark by default, remembered per device */
function theme() { return document.documentElement.dataset.theme === "light" ? "light" : "dark"; }
function themeButton(cls) {
  const b = h("button", { type: "button", class: cls });
  const paint = () => {
    const dark = theme() === "dark";
    b.replaceChildren(icon(dark ? "sun" : "moon"));
    b.setAttribute("aria-label", dark ? "Passer en mode clair" : "Passer en mode sombre");
    b.title = dark ? "Mode clair" : "Mode sombre";
  };
  b.addEventListener("click", () => {
    const next = theme() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("theme", next); } catch { /* private mode */ }
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", next === "dark" ? "#0b0b0b" : "#0e0e0e");
    paint();
  });
  paint();
  return b;
}

/* gang mark: the logo from config.js, or the tag's number set as a badge */
function emblem(cls = "emblem") {
  if (GANG_LOGO) return h("img", { class: `${cls} logo`, src: GANG_LOGO, alt: "" });
  return h("span", { class: cls, "aria-hidden": "true" }, (GANG_TAG.match(/\d+/) || [GANG_TAG.slice(0, 2)])[0]);
}

/* countdown to Monday 00:00, when the new week starts */
let resetTimer;
function resetText() {
  const ms = fromISO(addWeeks(thisWeek(), 1)) - Date.now();
  const m = Math.max(0, Math.floor(ms / 60000));
  const d = Math.floor(m / 1440), hh = Math.floor((m % 1440) / 60), mm = m % 60;
  return { text: d ? `${d} j ${hh} h` : hh ? `${hh} h ${pad(mm)}` : `${mm} min`, soon: ms < 864e5 };
}
function resetChip() {
  const el = h("span", { class: "reset" });
  const paint = () => {
    const r = resetText();
    el.className = r.soon ? "reset soon" : "reset";
    el.replaceChildren(icon("clock"), h("span", { class: "lbl" }, "Renouvellement dans"), h("span", { class: "lbl-s" }, "Renouv. dans"), h("b", null, r.text));
  };
  paint();
  clearInterval(resetTimer);
  resetTimer = setInterval(() => { if (!el.isConnected) return clearInterval(resetTimer); paint(); }, 30000);
  return el;
}

async function adminCall(action, payload) {
  const { data: { session } } = await sb.auth.getSession();
  const res = await fetch(`${SUPABASE_URL}/functions/v1/admin`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: SUPABASE_KEY,
      Authorization: `Bearer ${session?.access_token ?? SUPABASE_KEY}`,
    },
    body: JSON.stringify({ action, ...payload }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || body.error) throw new Error(body.error || `Erreur ${res.status}`);
  return body;
}

function makePassword() {
  const chars = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const buf = new Uint32Array(12); crypto.getRandomValues(buf);
  const s = Array.from(buf, (n) => chars[n % chars.length]).join("");
  return `${s.slice(0, 4)}-${s.slice(4, 8)}-${s.slice(8)}`;
}

function confirmLeave() {
  if (!state.dirty) return true;
  const ok = confirm("Tu as des chiffres pas enregistrés. Les abandonner ?");
  if (ok) state.dirty = false;
  return ok;
}
window.addEventListener("beforeunload", (e) => { if (state.dirty) { e.preventDefault(); e.returnValue = ""; } });

/* ------------------------------------------------------------------ data */

async function loadAll() {
  const [{ data: me, error: e1 }, { data: acts, error: e2 }] = await Promise.all([
    sb.from("profiles").select("*").eq("id", state.session.user.id).maybeSingle(),
    sb.from("activities").select("*").order("sort"),
  ]);
  if (e1) throw e1;
  if (!me || !me.active) throw new Error("Ce compte n'a pas accès. Demande au chef.");
  if (e2) throw e2;
  state.me = me; state.activities = acts;
  await Promise.all([reloadEntries(), reloadProofs()]);
  if (me.role === "chef") await reloadProfiles();
}
async function reloadEntries() {
  const { data, error } = await sb.from("entries").select("*").order("week_start", { ascending: false });
  if (error) throw error;
  state.entries = data;
}
async function reloadProofs() {
  const { data, error } = await sb.from("proofs").select("*").order("created_at");
  if (error) throw error;
  state.proofs = data;
}
async function reloadProfiles() {
  const { data, error } = await sb.from("profiles").select("*").order("display_name");
  if (error) throw error;
  state.profiles = data;
}
function entryOf(memberId, week) { return state.entries.find((e) => e.member_id === memberId && e.week_start === week); }
function entriesOf(memberId) { return state.entries.filter((e) => e.member_id === memberId); }
// Everyone owes quotas, chefs included.
function members() { return state.profiles; }
function proofsOf(memberId, week) { return state.proofs.filter((p) => p.member_id === memberId && p.week_start === week); }

/* ------------------------------------------------------------------ gate */

async function renderGate() {
  let setup = false;
  try { const { data } = await sb.rpc("setup_open"); setup = data === true; } catch { /* offline: show login */ }
  const err = h("div", { class: "notice error", role: "alert", hidden: true });
  const showErr = (m) => { err.replaceChildren(icon("alert"), m); err.hidden = false; };
  const user = h("input", { class: "input", name: "username", autocomplete: "username", required: true, autocapitalize: "none", spellcheck: "false", placeholder: "ex. javari" });
  const pass = h("input", { class: "input", name: "password", type: "password", autocomplete: setup ? "new-password" : "current-password", required: true, minlength: setup ? "8" : null });
  const nameIn = setup ? h("input", { class: "input", name: "display_name", required: true, placeholder: "ex. Javari Liamson" }) : null;
  const btn = h("button", { class: "btn", type: "submit" }, setup ? "Créer le compte chef" : "Entrer");

  const form = h("form", {
    novalidate: true,
    onsubmit: async (ev) => {
      ev.preventDefault(); err.hidden = true;
      const u = user.value.trim().toLowerCase();
      if (!/^[a-z0-9._-]{3,24}$/.test(u)) return showErr("Pseudo : 3 à 24 caractères, minuscules, chiffres, point, tiret.");
      if (!pass.value) return showErr("Mets ton mot de passe.");
      setBusy(btn, true);
      try {
        if (setup) {
          if (pass.value.length < 8) throw new Error("Mot de passe : 8 caractères minimum.");
          await adminCall("bootstrap", { username: u, display_name: nameIn.value, password: pass.value });
        }
        const { error } = await sb.auth.signInWithPassword({ email: `${u}@${EMAIL_DOMAIN}`, password: pass.value });
        if (error) throw error;
      } catch (e) { showErr(errorText(e)); setBusy(btn, false); }
    },
  },
    h("div", null,
      h("h2", { class: "display" }, setup ? "Premier lancement" : "Connexion"),
      h("p", { class: "hint" }, setup
        ? "Personne n'a encore réclamé l'appli. Crée le compte chef : c'est lui qui créera ensuite les comptes des membres."
        : "Pseudo et mot de passe donnés par le chef.")),
    setup ? h("label", { class: "field" }, h("span", null, "Nom RP"), nameIn) : null,
    h("label", { class: "field" }, h("span", null, "Pseudo"), user),
    h("label", { class: "field" }, h("span", null, "Mot de passe"), pass),
    err, btn);
  if (state.gateError) { showErr(state.gateError); state.gateError = null; }

  const bill = state.activities.length ? state.activities : null;
  app.replaceChildren(h("main", { class: "gate" },
    GATE_IMAGE
      // the artwork sits whole in the middle, its edges faded into the black side
      ? h("section", { class: "gate-side has-art", "aria-label": "Quotas" },
        h("div", { class: "gate-mark" }, h("span", null, "Quotas de la semaine", h("small", null, "Accès réservé au gang"))),
        h("div", { class: "gate-art" },
          h("h1", { class: "sr" }, `${GANG_TAG} ${GANG_NAME}`),
          h("img", { src: GATE_IMAGE, alt: `Logo ${GANG_TAG} ${GANG_NAME}`, decoding: "async", fetchpriority: "high" })),
        h("div", { class: "gate-foot" },
          resetChip(),
          h("p", null, "Chacun voit sa fiche, rien que la sienne. Le chef voit tout le monde, corrige et verrouille les semaines terminées.")))
      : h("section", { class: "gate-side", "aria-label": "Quotas" },
        h("div", { class: "gate-mark" }, emblem("emblem"), h("span", null, "Quotas de la semaine", h("small", null, "Accès réservé au gang"))),
        h("h1", { class: "display gate-title" }, GANG_TAG, h("br"), h("span", null, GANG_NAME), GANG_MOTTO ? h("small", { class: "motto" }, GANG_MOTTO) : null),
        h("div", { class: "gate-foot" },
          resetChip(),
          h("p", null, "Chacun voit sa fiche, rien que la sienne. Le chef voit tout le monde, corrige et verrouille les semaines terminées."),
          bill ? h("dl", { class: "gate-bill" }, bill.map((a) => h("div", null, h("dt", null, a.label), h("dd", null, a.quota)))) : null)),
    h("section", { class: "gate-form" }, themeButton("theme-btn gate-theme"), form)));
  user.focus();
}

/* ------------------------------------------------------------------ shell */

function shell(active, content) {
  const chef = state.me.role === "chef";
  const tabs = chef ? [["semaine", "Semaine", "calendar"], ["moi", "Ma fiche", "user"], ["classement", "Classement", "trophy"], ["membres", "Membres", "users"], ["quotas", "Quotas", "sliders"], ["coffre", "Coffre", "box"]] : [];
  document.body.classList.toggle("has-nav", chef);
  return h("div", null,
    h("header", { class: "topbar" },
      h("a", { class: "brand", href: chef ? "#/semaine" : "#/" }, emblem("emblem sm"), h("b", null, GANG_TAG, h("span", null, GANG_NAME))),
      chef ? h("nav", { class: "tabs", "aria-label": "Sections" },
        tabs.map(([id, label, ic]) => h("a", { href: `#/${id}`, "aria-current": active === id ? "page" : null }, icon(ic), h("span", null, label)))) : null,
      h("div", { class: "who" },
        h("span", { class: "role" }, state.me.is_owner ? "Chef principal" : chef ? "Chef" : "Membre"),
        h("span", { class: "nm-top" }, state.me.display_name),
        themeButton("theme-btn"),
        h("button", { type: "button", onclick: async () => { if (confirmLeave()) await sb.auth.signOut(); } }, icon("out"), "Sortir"))),
    h("main", { class: "page" }, content));
}

function weekbar(onChange, { maxWeek = thisWeek() } = {}) {
  const note = weekNote(state.week);
  const prev = h("button", { class: "icon-btn", type: "button", "aria-label": "Semaine précédente", onclick: () => { if (confirmLeave()) { state.week = addWeeks(state.week, -1); onChange(); } } }, icon("left"));
  const next = h("button", { class: "icon-btn", type: "button", "aria-label": "Semaine suivante", disabled: state.week >= maxWeek, onclick: () => { if (confirmLeave()) { state.week = addWeeks(state.week, 1); onChange(); } } }, icon("right"));
  return h("div", { class: "weekbar" }, prev,
    h("div", { class: "wk" }, h("b", null, weekTitle(state.week)), note.now ? h("small", { class: "now" }, resetChip()) : h("small", null, note.text)), next);
}

/* ------------------------------------------------------------------ sheet (member view + chef detail) */

function renderSheet(member, { asChef, own = false }) {
  const rerender = () => renderSheet(member, { asChef, own });
  const entry = entryOf(member.id, state.week);
  const locked = !!entry?.locked;
  const cur = thisWeek();
  const inWindow = state.week <= cur && state.week >= addWeeks(cur, -2);
  const canEdit = asChef || (inWindow && !locked);
  const values = Object.fromEntries(KEYS.map((k) => [k, entry ? Number(entry[k]) : 0]));
  let extra = entry?.extra || "";
  const rows = {};
  state.dirty = false;

  const pctEl = h("span", { class: "pct" });
  const stampSlot = h("span");
  const saveState = h("span", { class: "state" });
  const saveBtn = h("button", { class: "btn", type: "button", disabled: !canEdit }, "Enregistrer la semaine");

  function refresh() {
    const ev = evalEntry({ ...values });
    const shown = entry || state.dirty ? ev : { filled: false, hits: 0, progress: 0, ok: false };
    pctEl.replaceChildren(String(pct(shown.progress)), h("small", null, "%"));
    stampSlot.replaceChildren(stamp(shown, locked));
    for (const k of KEYS) {
      const r = rows[k]; const q = quotaOf(k); const v = values[k];
      const met = v >= q;
      r.li.classList.toggle("met", met);
      r.bar.style.width = `${Math.min(v / q, 1) * 100}%`;
      r.delta.replaceChildren(...(met ? [icon("check"), v > q ? `+${v - q}` : "OK"] : [`−${q - v}`]));
    }
    const plus = surplusOf(values);
    surplusEl.replaceChildren(...(plus.length
      ? [h("span", null, "Au-dessus du quota"), ...plus.map((t) => h("b", null, t))]
      : [h("span", null, "Rien au-dessus du quota pour l'instant.")]));
    if (plus.length && extraBox.hidden && (canEdit || entry)) openExtra(false);
    countEl.textContent = `${extra.length} / 500`;
    if (state.dirty) { saveState.className = "state dirty"; saveState.replaceChildren(icon("alert"), "Pas encore enregistré"); }
    else if (entry) { saveState.className = "state"; saveState.replaceChildren(`Enregistré le ${fmtShort.format(new Date(entry.updated_at))} à ${fmtTime.format(new Date(entry.updated_at))}`); }
    else { saveState.className = "state"; saveState.replaceChildren(canEdit ? "Rien d'enregistré pour cette semaine." : "Rien d'enregistré pour cette semaine."); }
    saveBtn.disabled = !canEdit || (!state.dirty && !!entry);
  }

  const surplusEl = h("p", { class: "extra-auto" });
  const countEl = h("small", { class: "count" });
  const extraTa = h("textarea", {
    class: "input extra-ta", rows: "3", maxlength: "500", readonly: !canEdit,
    placeholder: "ex. 60 barils en plus pour le stock, aidé Soa sur un go fast…",
    oninput: () => { extra = extraTa.value; state.dirty = true; refresh(); },
  });
  extraTa.value = extra;
  const extraBox = h("section", { class: "extra", hidden: true, "aria-label": "Extra de la semaine" },
    h("div", { class: "extra-head" },
      h("h2", { class: "display" }, "Extra"),
      h("span", { class: "hint" }, asChef && !own ? "Ce que le membre a fait en plus du quota." : "Ce que t'as fait en plus du quota. Le chef le voit.")),
    surplusEl,
    h("label", { class: "field" }, h("span", null, "En plus, cette semaine"), extraTa, countEl));
  const extraBtn = h("button", {
    class: "btn ghost extra-btn", type: "button", hidden: !canEdit,
    onclick: () => openExtra(true),
  }, icon("plus"), "Ajouter un extra");
  function openExtra(focus) {
    extraBox.hidden = false; extraBtn.hidden = true;
    if (focus) extraTa.focus();
  }
  if (extra.trim()) { extraBox.hidden = false; extraBtn.hidden = true; }

  const tape = h("ol", { class: "tape" }, state.activities.map((a) => {
    const k = a.key;
    const input = h("input", {
      type: "number", inputmode: "numeric", min: "0", max: "100000", step: "1", value: values[k],
      "aria-label": a.label, readonly: !canEdit,
      oninput: () => { values[k] = Math.max(0, Math.floor(Number(input.value) || 0)); state.dirty = true; refresh(); },
      onfocus: () => input.select(),
    });
    const step = (d) => { if (!canEdit) return; values[k] = Math.max(0, values[k] + d); input.value = values[k]; state.dirty = true; refresh(); };
    const big = a.quota >= 50 ? 10 : 1;
    const bar = h("i");
    const delta = h("span", { class: "delta" });
    const li = h("li", null,
      h("span", { class: "act" }, a.label, h("small", null, big > 1 ? "± par 10" : "par semaine")),
      h("div", { class: canEdit ? "stepper" : "stepper readonly" },
        h("button", { type: "button", tabindex: "-1", "aria-label": `Moins ${a.label}`, disabled: !canEdit, onclick: () => step(-big) }, icon("minus")),
        input,
        h("button", { type: "button", tabindex: "-1", "aria-label": `Plus ${a.label}`, disabled: !canEdit, onclick: () => step(big) }, icon("plus"))),
      h("div", { class: "track", role: "presentation" }, bar),
      h("span", { class: "quota" }, "quota", h("b", null, a.quota)),
      delta);
    rows[k] = { li, bar, delta };
    return li;
  }));

  saveBtn.addEventListener("click", async () => {
    setBusy(saveBtn, true);
    try {
      const row = { member_id: member.id, week_start: state.week, ...values, extra: extra.trim().slice(0, 500) };
      const { error } = await sb.from("entries").upsert(row, { onConflict: "member_id,week_start" });
      if (error) throw error;
      await reloadEntries();
      state.dirty = false;
      toast("Semaine enregistrée");
      rerender();
    } catch (e) { setBusy(saveBtn, false); alertBox.replaceChildren(icon("alert"), errorText(e)); alertBox.hidden = false; }
  });

  const alertBox = h("div", { class: "notice error", role: "alert", hidden: true });
  let lockNote = null;
  if (!asChef && locked) lockNote = h("div", { class: "notice" }, icon("lock"), "Semaine verrouillée par le chef. Pour corriger, vois avec lui.");
  else if (!asChef && !inWindow) lockNote = h("div", { class: "notice" }, icon("lock"), state.week > cur ? "Cette semaine n'a pas encore commencé." : "Trop ancienne : tu peux remplir la semaine en cours et les 2 d'avant.");
  else if (!entry && canEdit) lockNote = h("p", { class: "hint", style: "margin:14px 0 0" }, asChef && !own ? "Ce membre n'a rien enregistré cette semaine. Tu peux remplir à sa place." : "Tape tes chiffres de la semaine, puis enregistre. Tu peux revenir les modifier jusqu'à ce que le chef verrouille.");

  const lockBtn = asChef ? h("button", {
    class: "btn ghost", type: "button",
    onclick: async (ev) => {
      if (!confirmLeave()) return;
      setBusy(ev.currentTarget, true);
      const { error } = await sb.from("entries").upsert({ member_id: member.id, week_start: state.week, locked: !locked }, { onConflict: "member_id,week_start" });
      if (error) { setBusy(ev.currentTarget, false); alertBox.replaceChildren(icon("alert"), errorText(error)); alertBox.hidden = false; return; }
      await reloadEntries(); toast(locked ? "Semaine déverrouillée" : "Semaine verrouillée"); rerender();
    },
  }, icon(locked ? "unlock" : "lock"), locked ? "Déverrouiller" : "Verrouiller") : null;

  const s = seasonStats(entriesOf(member.id));
  const hist = [...entriesOf(member.id)].sort((a, b) => b.week_start.localeCompare(a.week_start)).slice(0, 12);
  const side = h("aside", { class: "side" },
    h("section", null,
      h("h2", { class: "display" }, "Saison"),
      h("dl", { class: "facts" },
        h("div", null, h("dt", null, "Moyenne par semaine"), h("dd", null, s.avg == null ? "—" : `${pct(s.avg)} %`)),
        h("div", null, h("dt", null, "Semaines à 100 %"), h("dd", null, s.filled ? `${s.valid} sur ${s.filled}` : "—")),
        h("div", null, h("dt", null, "Série en cours"), h("dd", null, `${s.streak} sem.`)),
        h("div", null, h("dt", null, "Meilleure série"), h("dd", null, `${s.best} sem.`)),
        h("div", null, h("dt", null, "Semaines avec extra"), h("dd", null, `${s.extras}`)),
        h("div", null, h("dt", null, "Barils livrés"), h("dd", null, s.totals.barils.toLocaleString("fr-FR"))),
        h("div", null, h("dt", null, "Pochons vendus"), h("dd", null, s.totals.pochons.toLocaleString("fr-FR"))))),
    h("section", null,
      h("h2", { class: "display" }, "Historique"),
      hist.length ? h("ul", { class: "history" }, hist.map((e) => {
        const ev = evalEntry(e);
        return h("li", null, h("button", {
          type: "button", "aria-current": e.week_start === state.week ? "true" : null,
          onclick: () => { if (confirmLeave()) { state.week = e.week_start; rerender(); } },
        },
          h("span", { class: "d" }, fmtShort.format(fromISO(e.week_start))),
          h("span", { class: "track" }, h("i", { class: ev.ok ? "full" : "", style: `width:${pct(ev.progress)}%;${ev.ok ? "background:var(--ink)" : ""}` })),
          h("span", { class: "p" }, `${pct(ev.progress)}%`),
          h("span", { class: "s", title: ev.ok ? "Validé" : "Manquant" }, h("i", { class: ev.ok ? "ok" : "ko" }))));
      })) : h("p", { class: "empty-state" }, "Aucune semaine enregistrée pour l'instant.")));

  const head = h("div", { class: "sheet-head" },
    h("div", null,
      h("h1", { class: "display" }, member.display_name),
      h("div", { class: "handle" }, `@${member.username}`, asChef && !own ? " · fiche vue par le chef" : "")),
    h("div", { class: "score" }, stampSlot, pctEl));

  const content = h("div", null,
    h("div", { class: "page-head" },
      asChef && !own ? h("a", { href: "#/semaine", class: "btn ghost sm", onclick: (e) => { if (!confirmLeave()) e.preventDefault(); } }, icon("left"), "Toute la semaine") : h("span"),
      weekbar(rerender)),
    h("div", { class: "sheet" },
      h("section", null, head, tape,
        extraBtn, extraBox,
        proofSection(member, state.week, { canEdit, asChef: asChef && !own }),
        lockNote, alertBox,
        h("div", { class: "savebar" }, saveState, h("div", { class: "actions" }, lockBtn, saveBtn))),
      side));
  app.replaceChildren(shell(own ? "moi" : asChef ? "semaine" : "", content));
  refresh();
}

/* ------------------------------------------------------------------ proofs (screenshots) */

const PROOF_BUCKET = "preuves";
const urlCache = new Map(); // path -> { url, exp }
let pasteHandler = null;

async function proofUrls(list) {
  const now = Date.now();
  const need = list.filter((p) => !p.demoUrl && !(urlCache.get(p.path)?.exp > now + 60e3)).map((p) => p.path);
  if (need.length) {
    const { data, error } = await sb.storage.from(PROOF_BUCKET).createSignedUrls(need, 3600);
    if (error) throw error;
    for (const d of data || []) if (d.signedUrl) urlCache.set(d.path, { url: d.signedUrl, exp: now + 3600e3 });
  }
  return (p) => p.demoUrl || urlCache.get(p.path)?.url || "";
}

// Shrinks a screenshot to 1600 px max, WebP (JPEG fallback). A 4K PNG goes from ~8 MB to ~200 KB.
async function shrinkImage(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  let blob = await new Promise((r) => c.toBlob(r, "image/webp", 0.82));
  if (blob && blob.type === "image/webp") return { blob, type: "image/webp", ext: "webp" };
  blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
  return { blob, type: "image/jpeg", ext: "jpg" };
}

function proofLabel(p) { return p.activity ? (SHORT[p.activity] || p.activity) : "Général"; }

function proofSection(member, week, { canEdit, asChef }) {
  const box = h("section", { class: "proofs", "aria-label": "Preuves de la semaine" });
  const err = h("div", { class: "notice error", role: "alert", hidden: true });
  const showErr = (m) => { err.replaceChildren(icon("alert"), m); err.hidden = false; };
  let busy = 0;

  const actSel = h("select", { class: "input", "aria-label": "C'est une preuve pour" },
    h("option", { value: "" }, "Général"),
    state.activities.map((a) => h("option", { value: a.key }, a.label)));
  const fileIn = h("input", { type: "file", accept: "image/png,image/jpeg,image/webp", multiple: true, hidden: true,
    onchange: () => { addFiles([...fileIn.files]); fileIn.value = ""; } });
  const addBtn = h("button", { class: "btn ghost", type: "button", onclick: () => fileIn.click() }, icon("upload"), "Ajouter des captures");
  const grid = h("ul", { class: "proof-grid" });

  async function addFiles(files) {
    err.hidden = true;
    const imgs = files.filter((f) => /^image\//.test(f.type));
    if (!imgs.length) return showErr("Ce fichier n'est pas une image.");
    const room = 40 - proofsOf(member.id, week).length;
    if (room <= 0) return showErr("Maximum 40 preuves par semaine.");
    const batch = imgs.slice(0, Math.min(10, room));
    const activity = actSel.value || null;
    busy += batch.length; draw();
    let ok = 0;
    for (const f of batch) {
      try {
        const { blob, type, ext } = await shrinkImage(f);
        const path = `${member.id}/${week}/${crypto.randomUUID()}.${ext}`;
        if (DEMO) {
          state.proofs.push({ id: path, member_id: member.id, week_start: week, activity, path, created_at: new Date().toISOString(), demoUrl: URL.createObjectURL(blob) });
        } else {
          const up = await sb.storage.from(PROOF_BUCKET).upload(path, blob, { contentType: type, upsert: false });
          if (up.error) throw up.error;
          const { error } = await sb.from("proofs").insert({ member_id: member.id, week_start: week, activity, path });
          if (error) { await sb.storage.from(PROOF_BUCKET).remove([path]); throw error; }
        }
        ok++;
      } catch (e) { showErr(errorText(e)); }
      busy--;
    }
    if (!DEMO) { try { await reloadProofs(); } catch (e) { showErr(errorText(e)); } }
    draw();
    if (ok) toast(ok > 1 ? `${ok} preuves ajoutées` : "Preuve ajoutée");
    if (imgs.length > batch.length) showErr(`Seulement ${batch.length} images ajoutées d'un coup. Ajoute le reste ensuite.`);
  }

  async function removeProof(p) {
    if (!confirm("Supprimer cette preuve ?")) return false;
    if (DEMO) { state.proofs = state.proofs.filter((x) => x !== p); }
    else {
      const { error } = await sb.from("proofs").delete().eq("id", p.id);
      if (error) { showErr(errorText(error)); return false; }
      await sb.storage.from(PROOF_BUCKET).remove([p.path]);
      await reloadProofs();
    }
    toast("Preuve supprimée"); draw(); return true;
  }

  function openViewer(list, start, urlOf) {
    let i = start;
    const img = h("img", { alt: "" });
    const info = h("span");
    const count = h("b");
    const dlg = h("dialog", { class: "lightbox", "aria-label": "Preuve" });
    const show = () => {
      const p = list[i];
      img.src = urlOf(p); img.alt = `Preuve ${i + 1} sur ${list.length} · ${proofLabel(p)}`;
      count.textContent = `${i + 1} / ${list.length}`;
      info.textContent = `${proofLabel(p)} · ajoutée le ${fmtShort.format(new Date(p.created_at))} à ${fmtTime.format(new Date(p.created_at))}`;
    };
    const go = (d) => { i = (i + d + list.length) % list.length; show(); };
    const close = () => dlg.close();
    dlg.addEventListener("close", () => dlg.remove());
    dlg.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft") go(-1); if (e.key === "ArrowRight") go(1); });
    dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.classList.contains("lb-stage")) close(); });
    const many = list.length > 1;
    dlg.append(h("div", { class: "lb" },
      h("div", { class: "lb-top" }, count, info,
        h("div", { class: "sp" },
          h("a", { class: "lb-btn", href: "#", onclick: (e) => { e.preventDefault(); window.open(urlOf(list[i]), "_blank", "noopener"); } }, "Ouvrir en grand"),
          canEdit ? h("button", { class: "lb-btn danger", type: "button", onclick: async () => { if (await removeProof(list[i])) close(); } }, icon("trash"), "Supprimer") : null,
          h("button", { class: "lb-btn", type: "button", "aria-label": "Fermer", onclick: close }, icon("x")))),
      h("div", { class: "lb-stage" },
        many ? h("button", { class: "lb-btn nav", type: "button", "aria-label": "Précédente", onclick: () => go(-1) }, icon("left")) : h("span"),
        img,
        many ? h("button", { class: "lb-btn nav", type: "button", "aria-label": "Suivante", onclick: () => go(1) }, icon("right")) : h("span"))));
    document.body.append(dlg);
    show(); dlg.showModal();
  }

  async function draw() {
    const list = proofsOf(member.id, week);
    const items = [];
    for (let n = 0; n < busy; n++) items.push(h("li", { class: "up" }, h("span", { class: "spin" }), "Envoi…"));
    grid.replaceChildren(...items);
    countEl.textContent = list.length ? `${list.length} capture${list.length > 1 ? "s" : ""}` : "";
    if (!list.length && !busy) { grid.append(h("li", { class: "none" }, canEdit ? "Aucune preuve pour cette semaine. Ajoute tes captures d'écran." : "Aucune preuve pour cette semaine.")); return; }
    let urlOf;
    try { urlOf = await proofUrls(list); } catch (e) { showErr(errorText(e)); return; }
    grid.append(...list.map((p, idx) => h("li", null,
      h("button", { type: "button", "aria-label": `Voir la preuve ${idx + 1} · ${proofLabel(p)}`, onclick: () => openViewer(list, idx, urlOf) },
        h("img", { src: urlOf(p), alt: "", loading: "lazy", decoding: "async" }),
        h("span", { class: p.activity ? "tag act" : "tag" }, proofLabel(p))))));
  }

  const countEl = h("span", { class: "hint" });
  box.append(
    h("div", { class: "extra-head" },
      h("h2", { class: "display" }, "Preuves"),
      countEl),
    h("p", { class: "hint", style: "margin:0 0 14px" }, asChef
      ? "Les captures d'écran envoyées par le membre pour cette semaine. Elles sont effacées le lundi matin suivant."
      : `Tes captures d'écran de la semaine (barils livrés, ATM, go fast…).${member.role === "chef" ? "" : " Le chef les voit."} Elles sont effacées chaque lundi matin, au renouvellement.`),
    canEdit ? h("div", { class: "proof-tools" },
      h("label", { class: "field" }, h("span", null, "C'est pour"), actSel),
      addBtn, fileIn,
      h("span", { class: "hint drop-hint" }, "ou colle une capture (Ctrl+V), ou glisse-la ici")) : null,
    grid, err);

  if (canEdit) {
    box.addEventListener("dragover", (e) => { e.preventDefault(); box.classList.add("drag"); });
    box.addEventListener("dragleave", (e) => { if (!box.contains(e.relatedTarget)) box.classList.remove("drag"); });
    box.addEventListener("drop", (e) => { e.preventDefault(); box.classList.remove("drag"); addFiles([...(e.dataTransfer?.files || [])]); });
  }
  if (pasteHandler) document.removeEventListener("paste", pasteHandler);
  pasteHandler = canEdit ? (e) => {
    if (!box.isConnected) return;
    const files = [...(e.clipboardData?.files || [])].filter((f) => /^image\//.test(f.type));
    if (!files.length) return;
    e.preventDefault(); addFiles(files);
  } : null;
  if (pasteHandler) document.addEventListener("paste", pasteHandler);

  draw();
  return box;
}

/* ------------------------------------------------------------------ chef: week board */

function renderWeek() {
  const ms = members().filter((m) => m.active);
  const rowsData = ms.map((m) => ({ m, e: entryOf(m.id, state.week) })).map((x) => ({ ...x, ev: evalEntry(x.e) }));
  const valid = rowsData.filter((x) => x.ev.ok).length;
  const late = rowsData.filter((x) => x.ev.filled && !x.ev.ok).length;
  const none = rowsData.filter((x) => !x.ev.filled).length;
  const filled = rowsData.filter((x) => x.ev.filled);
  const gang = filled.length ? filled.reduce((s, x) => s + x.ev.progress, 0) / filled.length : null;
  rowsData.sort((a, b) => (b.ev.filled - a.ev.filled) || (b.ev.progress - a.ev.progress) || a.m.display_name.localeCompare(b.m.display_name));
  const allLocked = rowsData.length > 0 && rowsData.every((x) => x.e?.locked);
  const err = h("div", { class: "notice error", role: "alert", hidden: true });

  const lockAll = h("button", {
    class: "btn ghost sm", type: "button", disabled: !rowsData.length,
    onclick: async (ev) => {
      const target = !allLocked;
      if (target && !confirm("Verrouiller la semaine pour tout le monde ? Ceux qui n'ont rien rempli seront comptés à zéro.")) return;
      setBusy(ev.currentTarget, true);
      const payload = rowsData.map((x) => ({ member_id: x.m.id, week_start: state.week, locked: target }));
      const { error } = await sb.from("entries").upsert(payload, { onConflict: "member_id,week_start" });
      if (error) { setBusy(ev.currentTarget, false); err.replaceChildren(icon("alert"), errorText(error)); err.hidden = false; return; }
      await reloadEntries(); toast(target ? "Semaine verrouillée" : "Semaine déverrouillée"); renderWeek();
    },
  }, icon(allLocked ? "unlock" : "lock"), allLocked ? "Tout déverrouiller" : "Verrouiller la semaine");

  const table = h("table", { class: "board" },
    h("thead", null, h("tr", null,
      h("th", { scope: "col" }, "Membre"),
      state.activities.map((a) => h("th", { scope: "col", title: a.label }, SHORT[a.key] || a.label, h("small", null, a.quota))),
      h("th", { scope: "col" }, "Progression"),
      h("th", { scope: "col", style: "text-align:left" }, "Extra"),
      h("th", { scope: "col", style: "text-align:left" }, "Preuves"),
      h("th", { scope: "col", style: "text-align:left" }, "Statut"),
      h("th", { scope: "col" }, h("span", { class: "sr" }, "Verrou")))),
    h("tbody", null, rowsData.map(({ m, e, ev }) => {
      const go = () => { location.hash = `#/membre/${m.id}`; };
      const lockBtn = h("button", {
        class: e?.locked ? "icon-btn on" : "icon-btn", type: "button",
        "aria-label": e?.locked ? `Déverrouiller ${m.display_name}` : `Verrouiller ${m.display_name}`,
        title: e?.locked ? "Verrouillée" : "Ouverte",
        onclick: async (evt) => {
          evt.stopPropagation(); lockBtn.disabled = true;
          const { error } = await sb.from("entries").upsert({ member_id: m.id, week_start: state.week, locked: !e?.locked }, { onConflict: "member_id,week_start" });
          if (error) { lockBtn.disabled = false; err.replaceChildren(icon("alert"), errorText(error)); err.hidden = false; return; }
          await reloadEntries(); renderWeek();
        },
      }, icon(e?.locked ? "lock" : "unlock"));
      return h("tr", { class: ev.filled ? "" : "nothing", onclick: go },
        h("td", { class: "name" }, h("a", { href: `#/membre/${m.id}`, onclick: (x) => x.stopPropagation() }, m.display_name)),
        KEYS.map((k) => {
          if (!e) return h("td", { class: "empty" }, "·");
          const v = Number(e[k]);
          return h("td", { class: v < quotaOf(k) ? "under" : "" }, v.toLocaleString("fr-FR"));
        }),
        h("td", { class: "prog" }, ev.filled
          ? h("div", { class: "mini" }, h("span", { class: "track" }, h("i", { class: ev.ok ? "full" : "", style: `width:${pct(ev.progress)}%` })), h("span", null, `${pct(ev.progress)}%`))
          : h("span", { style: "color:var(--muted);font-weight:500" }, "—")),
        h("td", { class: "ex" }, hasExtra(e)
          ? h("span", { class: "chip-extra", title: [surplusOf(e).join(" · "), (e.extra || "").trim()].filter(Boolean).join("\n") }, icon("plus"), "Extra")
          : null),
        h("td", { class: "pv" }, (() => { const n = proofsOf(m.id, state.week).length; return n ? h("span", { class: "chip-proof", title: `${n} capture${n > 1 ? "s" : ""}` }, icon("image"), n) : h("span", { class: "none" }, "—"); })()),
        h("td", { class: "st" }, stamp(ev, false)),
        h("td", { class: "lk" }, lockBtn));
    })));

  const mvp = [...filled].sort((a, b) => (b.ev.progress - a.ev.progress) || (surplusOf(b.e).length - surplusOf(a.e).length) || a.m.display_name.localeCompare(b.m.display_name))[0];
  const mvpBand = mvp ? h("a", { class: "mvp", href: `#/membre/${mvp.m.id}` },
    icon("trophy"),
    h("span", { class: "k" }, "MVP de la semaine"),
    h("b", null, mvp.m.display_name),
    h("span", { class: "v" }, `${pct(mvp.ev.progress)} %`, surplusOf(mvp.e).length ? ` · ${surplusOf(mvp.e).slice(0, 2).join(" · ")}` : "")) : null;

  const cards = h("ul", { class: "board-cards" }, rowsData.map(({ m, e, ev }) => {
    const missing = e ? KEYS.filter((k) => Number(e[k]) < quotaOf(k)).map((k) => `${SHORT[k]} −${(quotaOf(k) - Number(e[k])).toLocaleString("fr-FR")}`) : [];
    const n = proofsOf(m.id, state.week).length;
    return h("li", { class: ev.filled ? "" : "nothing" },
      h("a", { href: `#/membre/${m.id}` },
        h("span", { class: "nm" }, m.display_name),
        h("span", { class: "pc" }, ev.filled ? `${pct(ev.progress)}` : "—", ev.filled ? h("small", null, "%") : null),
        h("span", { class: "track" }, h("i", { class: ev.ok ? "full" : "", style: `width:${pct(ev.progress)}%` })),
        h("span", { class: "row" }, stamp(ev, !!e?.locked),
          hasExtra(e) ? h("span", { class: "chip-extra" }, icon("plus"), "Extra") : null,
          n ? h("span", { class: "chip-proof" }, icon("image"), n) : null),
        missing.length ? h("span", { class: "miss" }, "Manque : ", missing.join(" · ")) : null));
  }));

  const content = h("div", null,
    h("div", { class: "page-head" },
      h("div", null, h("h1", { class: "display" }, "Toute la semaine"), h("p", null, "Clique sur un membre pour ouvrir sa fiche et corriger. Les preuves sont effacées chaque lundi matin : vérifie-les avant.")),
      weekbar(renderWeek)),
    h("div", { class: "summary" },
      h("div", null, h("b", null, `${valid}/${ms.length}`), h("span", null, "validés")),
      h("div", { class: late ? "warn" : "" }, h("b", null, late), h("span", null, "en retard")),
      h("div", { class: none ? "warn" : "" }, h("b", null, none), h("span", null, "rien rempli")),
      h("div", null, h("b", null, gang == null ? "—" : `${pct(gang)}%`), h("span", null, "progression du gang")),
      h("div", { class: "tools" }, lockAll)),
    mvpBand,
    err,
    ms.length ? h("div", null, h("div", { class: "board-wrap" }, table), cards)
      : h("p", { class: "empty-state" }, h("b", null, "Aucun membre pour l'instant. "), "Va dans ", h("a", { href: "#/membres" }, "Membres"), " pour créer les comptes du gang."));
  app.replaceChildren(shell("semaine", content));
}

/* ------------------------------------------------------------------ chef: ranking */

function renderRanking() {
  const list = members().filter((m) => m.active).map((m) => ({ m, s: seasonStats(entriesOf(m.id)) }));
  list.sort((a, b) => ((b.s.avg ?? -1) - (a.s.avg ?? -1)) || (b.s.valid - a.s.valid) || a.m.display_name.localeCompare(b.m.display_name));
  const top = list.filter((x) => x.s.filled).slice(0, 3);
  const podium = top.length === 3 ? h("ol", { class: "podium", "aria-label": "Podium" },
    top.map(({ m, s }, i) => h("li", { class: `p${i + 1}` },
      h("span", { class: "place" }, i === 0 ? icon("trophy") : null, `${i + 1}`, h("sup", null, i ? "e" : "er")),
      h("a", { class: "nm", href: `#/membre/${m.id}` }, m.display_name),
      h("span", { class: "avg" }, `${pct(s.avg)}`, h("small", null, "%")),
      h("span", { class: "sub" }, `${s.valid} sem. à 100 % · série ${s.streak}`)))) : null;
  const rest = podium ? list.slice(3) : list;
  const offset = podium ? 3 : 0;
  const content = h("div", null,
    h("div", { class: "page-head" },
      h("div", null, h("h1", { class: "display" }, "Classement de la saison"),
        h("p", null, "Trié par moyenne sur toutes les semaines remplies, puis par semaines à 100 %."))),
    podium,
    rest.length ? h("ol", { class: "rank", start: offset + 1 }, rest.map(({ m, s }, j) => { const i = j + offset; return h("li", { class: s.filled ? "" : "none" },
      h("span", { class: "n" }, pad(i + 1)),
      h("span", { class: "who-r" }, h("a", { href: `#/membre/${m.id}` }, m.display_name), h("small", null, s.filled ? `${s.filled} semaine${s.filled > 1 ? "s" : ""} remplie${s.filled > 1 ? "s" : ""}${s.extras ? ` · ${s.extras} avec extra` : ""}` : "Rien rempli")),
      h("div", { class: "mini" }, h("span", { class: "track" }, h("i", { class: s.avg >= 1 ? "full" : "", style: `width:${pct(s.avg || 0)}%` })), h("span", { style: "font-weight:700" }, s.avg == null ? "—" : `${pct(s.avg)}%`)),
      h("span", { class: "num valid" }, h("b", null, `${s.valid}`), h("small", null, "sem. à 100 %")),
      h("span", { class: "num serie" }, h("b", null, `${s.streak} sem.`), h("small", null, "série"))); }))
      : podium ? null : h("p", { class: "empty-state" }, "Pas encore de membres."));
  app.replaceChildren(shell("classement", content));
}

/* ------------------------------------------------------------------ chef: members */

function renderMembers(flash) {
  const err = h("div", { class: "notice error", role: "alert", hidden: true });
  const showErr = (m) => { err.replaceChildren(icon("alert"), m); err.hidden = false; };
  const nameIn = h("input", { class: "input", required: true, placeholder: "ex. Akram Black" });
  const userIn = h("input", { class: "input", required: true, autocapitalize: "none", spellcheck: "false", placeholder: "ex. akram" });
  const pwIn = h("input", { class: "input secret", required: true, value: makePassword() });
  nameIn.addEventListener("input", () => {
    if (!userIn.dataset.touched) userIn.value = nameIn.value.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").split(/\s+/)[0]?.replace(/[^a-z0-9._-]/g, "") || "";
  });
  userIn.addEventListener("input", () => { userIn.dataset.touched = "1"; });
  const createBtn = h("button", { class: "btn", type: "submit" }, icon("plus"), "Créer le compte");

  const form = h("form", {
    class: "panel", novalidate: true,
    onsubmit: async (ev) => {
      ev.preventDefault(); err.hidden = true;
      const username = userIn.value.trim().toLowerCase();
      if (nameIn.value.trim().length < 2) return showErr("Mets le nom RP du membre.");
      if (!/^[a-z0-9._-]{3,24}$/.test(username)) return showErr("Pseudo : 3 à 24 caractères, minuscules, chiffres, point, tiret.");
      if (pwIn.value.length < 8) return showErr("Mot de passe : 8 caractères minimum.");
      setBusy(createBtn, true);
      try {
        await adminCall("create_member", { username, display_name: nameIn.value.trim(), password: pwIn.value });
        const pw = pwIn.value;
        await reloadProfiles();
        renderMembers({ name: nameIn.value.trim(), username, pw });
      } catch (e) { setBusy(createBtn, false); showErr(errorText(e)); }
    },
  },
    h("h2", { class: "display" }, "Nouveau membre"),
    h("label", { class: "field" }, h("span", null, "Nom RP"), nameIn),
    h("label", { class: "field" }, h("span", null, "Pseudo de connexion"), userIn),
    h("label", { class: "field" }, h("span", null, "Mot de passe"),
      h("div", { class: "pw-row" }, pwIn, h("button", { class: "icon-btn", type: "button", "aria-label": "Générer un autre mot de passe", title: "Générer", onclick: () => { pwIn.value = makePassword(); } }, icon("dice")))),
    h("p", { class: "hint" }, "Donne le pseudo et le mot de passe au membre en privé. Il ne verra que sa fiche."),
    err, createBtn);

  const credCard = (title, f) => h("div", { class: "notice ok", style: "display:grid;gap:8px" },
    h("strong", null, title),
    h("span", null, "Pseudo : ", h("b", { class: "secret" }, f.username)),
    h("span", null, "Mot de passe : ", h("b", { class: "secret" }, f.pw)),
    h("div", null, h("button", {
      class: "btn sm", type: "button", style: "background:var(--orange);border-color:var(--orange);color:var(--on-orange)",
      onclick: async () => { await navigator.clipboard.writeText(`Pseudo : ${f.username}\nMot de passe : ${f.pw}\nSite : ${location.origin}${location.pathname}`); toast("Copié"); },
    }, icon("copy"), "Copier pour l'envoyer")),
    h("small", { style: "color:var(--on-ink-muted)" }, "Ce mot de passe ne sera plus affiché. Copie-le maintenant."));

  const list = h("ul", { class: "list" }, state.profiles.map((p) => {
    const isMe = p.id === state.me.id;
    const rowErr = h("div", { class: "notice error", hidden: true, style: "grid-column:1/-1" });
    const fail = (e) => { rowErr.replaceChildren(icon("alert"), errorText(e)); rowErr.hidden = false; };
    const acts = isMe ? [h("span", { class: "hint" }, "C'est toi")] : p.is_owner ? [h("span", { class: "hint" }, "Chef principal")] : [
      h("button", {
        class: "btn ghost sm", type: "button",
        onclick: async (ev) => {
          const promote = p.role !== "chef";
          if (!confirm(promote
            ? `Donner les perms chef à ${p.display_name} ? Il verra tout le gang, pourra corriger, verrouiller les semaines et gérer les membres.`
            : `Retirer les perms chef à ${p.display_name} ? Il ne verra plus que sa fiche.`)) return;
          setBusy(ev.currentTarget, true);
          if (DEMO) p.role = promote ? "chef" : "membre";
          else {
            const { error } = await sb.from("profiles").update({ role: promote ? "chef" : "membre" }).eq("id", p.id);
            if (error) { setBusy(ev.currentTarget, false); return fail(error); }
            await reloadProfiles();
          }
          toast(promote ? `${p.display_name} est chef` : `${p.display_name} redevient membre`); renderMembers();
        },
      }, icon("crown"), p.role === "chef" ? "Retirer chef" : "Passer chef"),
      h("button", {
        class: "btn ghost sm", type: "button",
        onclick: async (ev) => {
          const pw = makePassword();
          if (!confirm(`Nouveau mot de passe pour ${p.display_name} ? L'ancien ne marchera plus.`)) return;
          setBusy(ev.currentTarget, true);
          try { await adminCall("reset_password", { user_id: p.id, password: pw }); renderMembers({ name: p.display_name, username: p.username, pw, reset: true }); }
          catch (e) { setBusy(ev.currentTarget, false); fail(e); }
        },
      }, icon("key"), "Nouveau mot de passe"),
      h("button", {
        class: "btn ghost sm", type: "button",
        onclick: async (ev) => {
          setBusy(ev.currentTarget, true);
          const { error } = await sb.from("profiles").update({ active: !p.active }).eq("id", p.id);
          if (error) { setBusy(ev.currentTarget, false); return fail(error); }
          await reloadProfiles(); toast(p.active ? "Accès coupé" : "Accès rendu"); renderMembers();
        },
      }, icon("power"), p.active ? "Couper l'accès" : "Rendre l'accès"),
      h("button", {
        class: "btn danger sm", type: "button",
        onclick: async (ev) => {
          if (!confirm(`Supprimer ${p.display_name} et TOUTES ses semaines ? C'est définitif.`)) return;
          setBusy(ev.currentTarget, true);
          try { await adminCall("delete_member", { user_id: p.id }); await Promise.all([reloadProfiles(), reloadEntries()]); toast("Membre supprimé"); renderMembers(); }
          catch (e) { setBusy(ev.currentTarget, false); fail(e); }
        },
      }, icon("trash"), "Supprimer"),
    ];
    return h("li", { class: p.active ? "" : "off" },
      h("div", null, h("div", { class: "nm" }, p.display_name),
        h("div", { class: "meta" }, h("span", null, `@${p.username}`), p.is_owner ? h("span", { class: "chef" }, "Chef principal") : p.role === "chef" ? h("span", { class: "chef" }, "Chef") : null, p.active ? null : h("span", null, "Accès coupé"))),
      h("div", { class: "acts" }, acts), rowErr);
  }));

  const content = h("div", null,
    h("div", { class: "page-head" }, h("div", null, h("h1", { class: "display" }, "Membres"),
      h("p", null, `${members().length} membre${members().length > 1 ? "s" : ""} dans le gang. Un chef voit tout le monde et gère les membres. Couper l'accès garde ses semaines ; supprimer efface tout.`))),
    flash ? h("div", { style: "margin-bottom:24px;max-width:520px" }, credCard(flash.reset ? `Nouveau mot de passe pour ${flash.name}` : `Compte créé pour ${flash.name}`, flash)) : null,
    h("div", { class: "grid-2" }, list, form));
  app.replaceChildren(shell("membres", content));
}

/* ------------------------------------------------------------------ chef: quotas */

function renderQuotas() {
  const err = h("div", { class: "notice error", role: "alert", hidden: true });
  const inputs = {};
  const saveBtn = h("button", { class: "btn", type: "submit" }, "Enregistrer les quotas");
  const form = h("form", {
    novalidate: true,
    onsubmit: async (ev) => {
      ev.preventDefault(); err.hidden = true;
      const rows = state.activities.map((a) => ({ key: a.key, label: inputs[a.key].label.value.trim(), quota: Math.floor(Number(inputs[a.key].quota.value)) }));
      const bad = rows.find((r) => !r.label || !(r.quota >= 1));
      if (bad) { err.replaceChildren(icon("alert"), "Chaque activité a besoin d'un nom et d'un quota d'au moins 1."); err.hidden = false; return; }
      setBusy(saveBtn, true);
      try {
        for (const r of rows) {
          const { error } = await sb.from("activities").update({ label: r.label, quota: r.quota }).eq("key", r.key);
          if (error) throw error;
        }
        const { data } = await sb.from("activities").select("*").order("sort");
        state.activities = data; toast("Quotas enregistrés"); renderQuotas();
      } catch (e) { setBusy(saveBtn, false); err.replaceChildren(icon("alert"), errorText(e)); err.hidden = false; }
    },
  },
    h("ul", { class: "qset" }, state.activities.map((a) => {
      const label = h("input", { class: "input", value: a.label, "aria-label": `Nom de l'activité ${a.label}`, maxlength: "40" });
      const quota = h("input", { class: "input", type: "number", min: "1", step: "1", value: a.quota, "aria-label": `Quota ${a.label}`, style: "text-align:right;font-weight:700" });
      inputs[a.key] = { label, quota };
      return h("li", null, label, quota);
    })),
    h("p", { class: "hint", style: "margin:16px 0" }, "Changer un quota recalcule tout : semaines passées, classement et statuts."),
    err, saveBtn);
  const content = h("div", null,
    h("div", { class: "page-head" }, h("div", null, h("h1", { class: "display" }, "Quotas par semaine"), h("p", null, "Une semaine est validée quand les 7 quotas sont atteints."))),
    form);
  app.replaceChildren(shell("quotas", content));
}

/* ------------------------------------------------------------------ router */

function loading() {
  app.replaceChildren(h("div", null,
    h("div", { class: "topbar" }, h("span", { class: "brand" }, h("i"), h("b", null, GANG_TAG, h("span", null, GANG_NAME)))),
    h("div", { class: "page" },
      h("div", { class: "sk", style: "height:56px;width:46%;margin-bottom:28px" }),
      ...Array.from({ length: 7 }, () => h("div", { class: "sk", style: "height:52px;margin-bottom:14px" })))));
}

function route() {
  if (!state.session || !state.me) return;
  const [, page, id] = (location.hash || "#/").split("/");
  const chef = state.me.role === "chef";
  if (!chef) return renderSheet(state.me, { asChef: false });
  if (page === "membre" && id) {
    const m = state.profiles.find((p) => p.id === id);
    if (m) return renderSheet(m, { asChef: true });
  }
  if (page === "moi") return renderSheet(state.me, { asChef: true, own: true });
  if (page === "classement") return renderRanking();
  if (page === "membres") return renderMembers();
  if (page === "quotas") return renderQuotas();
  if (page === "coffre") {
    const sub = (location.hash || "").split("/").slice(2).join("/");
    return import("./chest.js?v=11")
      .then((m) => m.renderChest({ h, icon, shell, sb, toast, setBusy, errorText, app, DEMO }, sub))
      .catch((e) => app.replaceChildren(shell("coffre", h("div", { class: "notice error" }, errorText(e)))));
  }
  if (page !== "semaine") { history.replaceState(null, "", "#/semaine"); }
  return renderWeek();
}

let lastHash = location.hash;
window.addEventListener("hashchange", () => {
  if (state.dirty && !confirm("Tu as des chiffres pas enregistrés. Les abandonner ?")) {
    history.replaceState(null, "", lastHash); return;
  }
  state.dirty = false; lastHash = location.hash; route();
});

async function boot(session) {
  state.session = session;
  if (!session) { state.me = null; state.dirty = false; return renderGate(); }
  loading();
  try { await loadAll(); route(); }
  catch (e) {
    state.gateError = errorText(e);
    await sb.auth.signOut();
  }
}

const DEMO = ["localhost", "127.0.0.1"].includes(location.hostname) && new URLSearchParams(location.search).get("demo");
function demoData(role) {
  const names = ["Javari Liamson", "Akram Black", "Avery Borden", "Elijah Borden", "Ace Borden", "Santiago Restrepo", "Alia Black", "Azael Voss", "Chris Lowray", "Kingston Parks", "Soa Voss", "Tariq Wallace", "Zaire Foster"];
  const quotas = { barils: 240, atm: 6, cambriolages: 2, vols: 4, conteneurs: 4, gofast: 3, pochons: 100 };
  const labels = { barils: "Barils radioactifs", atm: "Perçages ATM", cambriolages: "Cambriolages", vols: "Vols de véhicules", conteneurs: "Conteneurs du port", gofast: "Go fast", pochons: "Pochons vendus" };
  state.activities = KEYS.map((k, i) => ({ key: k, label: labels[k], quota: quotas[k], sort: i + 1 }));
  const chef = { id: "chef", username: "chef", display_name: "Le Chef", role: "chef", active: true, is_owner: true };
  state.profiles = [chef, ...names.map((n, i) => ({ id: `m${i}`, username: n.split(" ")[0].toLowerCase(), display_name: n, role: i === 1 ? "chef" : "membre", active: true }))];
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  state.entries = [];
  names.forEach((n, i) => {
    for (let w = 0; w < 5; w++) {
      if (w === 0 && i % 4 === 3) continue;
      const e = { member_id: `m${i}`, week_start: addWeeks(thisWeek(), -w), locked: w > 1, updated_at: new Date().toISOString() };
      for (const k of KEYS) e[k] = Math.max(0, Math.round(quotas[k] * (0.55 + rnd() * 0.7)));
      e.extra = (i + w) % 5 === 0 ? "Aidé sur un go fast en plus, 2 caisses d'armes livrées au QG." : "";
      state.entries.push(e);
    }
  });
  const demoImg = (label, hue) => "data:image/svg+xml;utf8," + encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='1600' height='900'><defs><linearGradient id='g' x1='0' y1='0' x2='1' y2='1'><stop offset='0' stop-color='hsl(${hue},30%,22%)'/><stop offset='1' stop-color='hsl(${hue + 40},25%,10%)'/></linearGradient></defs><rect width='1600' height='900' fill='url(#g)'/><rect x='60' y='720' width='520' height='110' fill='rgba(0,0,0,.55)'/><text x='90' y='792' font-family='Arial' font-weight='700' font-size='56' fill='#fff'>${label}</text></svg>`);
  state.proofs = [];
  [["barils", "+40 barils livrés", 200], ["atm", "ATM percé", 20], [null, "Go fast terminé", 120], ["pochons", "Vente pochons", 280]].forEach(([act, label, hue], j) => {
    for (const mid of ["m0", "m2", "m5"]) state.proofs.push({ id: `p${mid}${j}`, member_id: mid, week_start: thisWeek(), activity: act, path: `${mid}/${j}`, created_at: new Date().toISOString(), demoUrl: demoImg(label, hue) });
  });
  state.session = { user: { id: role === "chef" ? "chef" : "m0" } };
  state.me = state.profiles.find((p) => p.id === state.session.user.id);
}

let booted = false;
if (DEMO && DEMO !== "gate") { demoData(DEMO); route(); }
else if (DEMO === "gate") { renderGate(); }
else
sb.auth.onAuthStateChange((event, session) => {
  if (event === "TOKEN_REFRESHED") { state.session = session; return; }
  if (event === "INITIAL_SESSION" || event === "SIGNED_IN" || event === "SIGNED_OUT") {
    if (event === "SIGNED_IN" && booted && state.me) return;
    booted = true;
    setTimeout(() => boot(session), 0);
  }
});

// GitHub Pages lets browsers keep index.html for 10 minutes. Check for a newer
// version when the tab comes back and every 5 minutes; reload when nothing is being typed.
const APP_VERSION = (document.querySelector('script[src*="app.js?v="]')?.getAttribute("src").match(/v=(\d+)/) || [])[1];
async function checkUpdate() {
  if (DEMO || !APP_VERSION) return;
  try {
    const html = await (await fetch(`./index.html?check=${Date.now()}`, { cache: "no-store" })).text();
    const live = (html.match(/app\.js\?v=(\d+)/) || [])[1];
    const busy = state.dirty || document.activeElement?.matches?.("input, textarea, select") || document.querySelector(".c-paste")?.value;
    if (live && live !== APP_VERSION && !busy) location.reload();
  } catch { /* offline: try again later */ }
}
setInterval(checkUpdate, 5 * 60e3);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") checkUpdate(); });
