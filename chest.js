// "Coffre — Dépôts & Sorties": who puts what in the gang chest and who takes it out,
// from the Discord "VIZU | Chest Logs" channel pasted by a chef. Chefs only (RLS).
import { parseChestLogs, withOccurrenceUids } from "./chest-parser.js?v=11";
import {
  DEFAULT_CHEST_SETTINGS, normSettings, isCash, isAmmo, sortEvents, objectChains, outstanding,
  memberStats, groupedWithdrawals, cashTimeline, keyFigures, toCSV, playersIndex,
} from "./chest-core.js?v=11";

const chest = {
  loaded: false, loading: null, events: [], settings: normSettings(DEFAULT_CHEST_SETTINGS),
  filters: { from: "", to: "", coffre: "" },
  journal: { member: "", action: "", cat: "", item: "", q: "", limit: 200 },
  sort: { key: "dehors", dir: -1 },
  lastImport: null,
  bot: null,          // bot status (never the token)
  unparsed: [],       // channel messages the bot could not read
  loadedAt: 0,
  timer: null,
};

let ctx; // { h, icon, shell, sb, toast, setBusy, errorText, app, DEMO }

/* ------------------------------------------------------------------ formatting */

const pad = (n) => String(n).padStart(2, "0");
const fmtWhen = (iso) => { const d = new Date(iso); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} à ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtDay = (iso) => { const d = new Date(iso); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; };
const money = (n) => `${n < 0 ? "−" : ""}${Math.abs(n).toLocaleString("fr-FR")} $`;
const num = (n) => `${n < 0 ? "−" : n > 0 ? "+" : ""}${Math.abs(n).toLocaleString("fr-FR")}`;
function fmtDur(ms) {
  const m = Math.max(0, Math.floor(ms / 60000));
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  if (d) return `${d} j ${h} h`;
  if (h) return `${h} h ${pad(mm)}`;
  return `${mm} min`;
}
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const kindOf = (c) => (c.weapon ? "Arme" : c.itemName.toLowerCase() === "bproof" ? "Gilet" : "Objet");

/* ------------------------------------------------------------------ data */

function fromRow(r) {
  return {
    uid: r.uid, dupKey: r.dup_key, coffreId: r.coffre_id, horodatage: new Date(r.ts).toISOString(), pos: r.pos,
    action: r.action, joueur: { nomRP: r.player_name, idUnique: r.player_id, discord: r.player_discord },
    item: { nom: r.item_name, label: r.item_label, categorie: r.item_category }, quantite: r.quantity,
    metadata: r.metadata, objetId: r.object_id, munitions: r.ammo, importeLe: r.imported_at,
  };
}
function toRow(e) {
  return {
    uid: e.uid, dup_key: e.dupKey, coffre_id: e.coffreId, ts: e.horodatage, pos: e.pos, action: e.action,
    player_id: e.joueur.idUnique, player_name: e.joueur.nomRP, player_discord: e.joueur.discord,
    item_name: e.item.nom, item_label: e.item.label, item_category: e.item.categorie, quantity: e.quantite,
    metadata: e.metadata, object_id: e.objetId, ammo: e.munitions,
  };
}

async function loadChest() {
  if (ctx.DEMO) {
    if (!chest.loaded) {
      const { events } = parseChestLogs(demoText(), new Date());
      chest.events = withOccurrenceUids(events).map((e) => ({ ...e, importeLe: new Date().toISOString() }));
      chest.bot = { has_token: true, channel_id: "1300000000000000000", enabled: true, last_sync_at: new Date(Date.now() - 70e3).toISOString(), last_added: 3, last_error: null, since: null };
      chest.loaded = true;
    }
    chest.loadedAt = Date.now();
    return;
  }
  const all = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await ctx.sb.from("chest_events").select("*").order("ts").range(from, from + 999);
    if (error) throw error;
    all.push(...data);
    if (data.length < 1000) break;
  }
  chest.events = all.map(fromRow);
  const { data: st, error: e2 } = await ctx.sb.from("chest_settings").select("settings").eq("id", 1).maybeSingle();
  if (e2) throw e2;
  chest.settings = normSettings({ ...DEFAULT_CHEST_SETTINGS, ...(st?.settings || {}) });
  await loadBot();
  chest.loaded = true;
  chest.loadedAt = Date.now();
}

async function loadBot() {
  if (ctx.DEMO) return;
  const [{ data: bot, error: e1 }, { data: bad, error: e2 }] = await Promise.all([
    ctx.sb.rpc("chest_bot_status"),
    ctx.sb.from("chest_unparsed").select("*").order("posted_at", { ascending: false }).limit(50),
  ]);
  if (e1) throw e1;
  if (e2) throw e2;
  chest.bot = bot || {};
  chest.unparsed = bad || [];
}

async function readNow() {
  if (ctx.DEMO) { chest.bot = { ...chest.bot, last_sync_at: new Date().toISOString(), last_added: 0 }; return { added: 0, linked: 0, unread: 0 }; }
  const { data, error } = await ctx.sb.functions.invoke("chest-sync", { body: {} });
  if (error) {
    let msg = error.message;
    try { const j = await error.context.json(); msg = j.error || msg; } catch { /* keep the generic message */ }
    throw new Error(msg);
  }
  if (!data?.ok) throw new Error(data?.error || "La lecture a échoué.");
  await loadChest();
  return data;
}

async function saveBot({ token, channel, since, enabled }) {
  if (ctx.DEMO) { chest.bot = { ...chest.bot, channel_id: channel, since: since || null, enabled, has_token: chest.bot.has_token || !!token }; return; }
  const { error } = await ctx.sb.rpc("chest_bot_save", { p_token: token || null, p_channel: channel || null, p_since: since || null, p_enabled: enabled });
  if (error) throw error;
  await loadBot();
}

async function importText(text, refDay) {
  const ref = new Date(`${refDay}T12:00:00`);
  const { events, errors } = parseChestLogs(text, ref);
  const withUids = withOccurrenceUids(events);
  let added = 0;
  if (ctx.DEMO) {
    const have = new Set(chest.events.map((e) => e.uid));
    for (const e of withUids) if (!have.has(e.uid)) { chest.events.push({ ...e, importeLe: new Date().toISOString() }); added++; }
  } else {
    const rows = withUids.map(toRow);
    for (let i = 0; i < rows.length; i += 400) {
      const { data, error } = await ctx.sb.from("chest_events").upsert(rows.slice(i, i + 400), { onConflict: "uid", ignoreDuplicates: true }).select("uid");
      if (error) throw error;
      added += data.length;
    }
    await loadChest();
  }
  chest.lastImport = { added, dupes: withUids.length - added, errors };
}

async function saveSettings(next) {
  chest.settings = normSettings(next);
  if (ctx.DEMO) return;
  const { error } = await ctx.sb.from("chest_settings").upsert({ id: 1, settings: chest.settings, updated_at: new Date().toISOString() });
  if (error) throw error;
}

async function wipeAll() {
  if (ctx.DEMO) { chest.events = []; return; }
  const { error } = await ctx.sb.from("chest_events").delete().gte("ts", "1900-01-01");
  if (error) throw error;
  chest.events = [];
}

function download(name, type, body) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/* ------------------------------------------------------------------ views */

// Events in the chests shown (settings), then the period filter for counts and lists.
function scoped() {
  const st = chest.settings;
  const f = chest.filters;
  const inChest = chest.events.filter((e) => (!st.coffres.length || st.coffres.includes(e.coffreId)) && (!f.coffre || e.coffreId === f.coffre));
  const period = inChest.filter((e) => (!f.from || e.horodatage >= new Date(`${f.from}T00:00:00`).toISOString()) && (!f.to || e.horodatage <= new Date(`${f.to}T23:59:59`).toISOString()));
  return { inChest, period };
}

function who(j, { link = true } = {}) {
  const { h } = ctx;
  return h("span", { class: "c-who" },
    link ? h("a", { href: `#/coffre/membre/${encodeURIComponent(j.idUnique)}` }, j.nomRP || `#${j.idUnique}`) : h("b", null, j.nomRP || `#${j.idUnique}`),
    h("small", null, `${j.discord || "—"} · ID ${j.idUnique}`));
}

function badge(text, tone = "", title = null) { return ctx.h("span", { class: `c-badge ${tone}`, title }, text); }

function outCard(c, now) {
  const { h, icon } = ctx;
  const o = c.last;
  return h("li", { class: c.late ? "late" : "" },
    h("div", { class: "c-out-main" },
      h("span", { class: "c-kind" }, kindOf(c)),
      h("b", { class: "c-label" }, c.label),
      h("span", { class: "c-tech" }, `${c.itemName} · ${c.id}`)),
    h("div", { class: "c-out-who" }, h("span", { class: "hint" }, "Sorti par"), who(o.joueur)),
    h("div", { class: "c-out-when" },
      h("b", null, fmtWhen(o.horodatage)),
      h("span", null, `dehors depuis ${fmtDur(now - new Date(o.horodatage))}`),
      o.munitions != null ? h("span", null, `${o.munitions} munition${o.munitions > 1 ? "s" : ""} à la sortie`) : null),
    h("div", { class: "c-out-owner" },
      h("span", { class: "hint" }, "Propriétaire présumé"),
      c.owner ? who(c.owner) : h("span", { class: "hint" }, "Inconnu (stock antérieur)"),
      c.perso ? badge("Arme perso", "ink") : null),
    h("div", { class: "c-out-sev" }, c.late ? badge("En retard", "red", `Plus de ${chest.settings.toleranceHours} h`) : badge("À rendre", "orange"),
      c.late ? icon("alert") : null));
}

function chainCard(c) {
  const { h } = ctx;
  const badges = [];
  if (c.out) badges.push(badge("Dehors", "red"));
  if (c.handovers.length) badges.push(badge(`Passation${c.handovers.length > 1 ? ` ×${c.handovers.length}` : ""}`, "ink",
    c.handovers.map((x) => `Sorti par ${x.out.joueur.nomRP}, rendu par ${x.back.joueur.nomRP}`).join("\n")));
  if (c.priorStock) badges.push(badge("Stock antérieur", "", "La première trace est une sortie : l'objet était déjà dans le coffre."));
  if (c.renamed) badges.push(badge("Renommé", "", c.labels.join(" → ")));
  for (const a of c.ammoUsed) badges.push(badge(`Munitions consommées −${a.diff}`, "orange", `${a.out.munitions} à la sortie, ${a.back.munitions} au retour`));
  if (c.flashes.length) badges.push(badge("Aller-retour éclair", "", "Dépôt et sortie par le même membre dans la même minute"));
  return h("li", { class: "c-chain", id: `obj-${c.id}` },
    h("div", { class: "c-chain-head" },
      h("div", null, h("span", { class: "c-kind" }, kindOf(c)), h("b", { class: "c-label" }, c.label),
        h("span", { class: "c-tech" }, `${c.itemName} · ${c.id}`),
        c.renamed ? h("span", { class: "c-tech" }, `Noms : ${c.labels.join(" → ")}`) : null),
      h("div", { class: "c-badges" }, badges)),
    h("ol", { class: "c-steps" }, c.events.map((e) => h("li", { class: e.action },
      h("span", { class: "c-act" }, e.action === "depot" ? "Déposé" : "Sorti"),
      h("span", null, "par ", h("a", { href: `#/coffre/membre/${encodeURIComponent(e.joueur.idUnique)}` }, e.joueur.nomRP)),
      h("span", { class: "c-t" }, fmtWhen(e.horodatage)),
      e.munitions != null ? h("span", { class: "c-t" }, `${e.munitions} mun.`) : null,
      e.item.label !== c.label ? h("span", { class: "c-t" }, `« ${e.item.label} »`) : null))));
}

function groupCard(g) {
  const { h } = ctx;
  const names = playersIndex(chest.events);
  const backN = g.items.filter((x) => x.back).length;
  return h("li", { class: "c-group" },
    h("div", { class: "c-chain-head" },
      h("div", null, h("span", { class: "c-kind" }, `Coffre #${g.coffreId}`),
        h("b", { class: "c-label" }, `${fmtWhen(g.start)} → ${g.end.slice(0, 16) === g.start.slice(0, 16) ? "même minute" : fmtWhen(g.end).slice(-5)}`),
        h("span", { class: "c-tech" }, `${g.items.length} armes · ${g.members.length} membres · ${backN}/${g.items.length} revenues`)),
      h("div", { class: "c-badges" }, h("span", { class: "c-tech" }, g.members.map((id) => names.get(id)?.nomRP || id).join(", ")))),
    h("div", { class: "board-wrap" }, h("table", { class: "board c-mini" },
      h("thead", null, h("tr", null, h("th", null, "Arme"), h("th", null, "Sortie par"), h("th", null, "Heure"), h("th", null, "Retour"))),
      h("tbody", null, g.items.map(({ out, back }) => h("tr", null,
        h("td", null, h("a", { href: out.objetId ? `#obj-${out.objetId}` : null, onclick: jump(out.objetId) }, out.item.label), h("small", null, ` ${out.objetId || ""}`)),
        h("td", null, out.joueur.nomRP),
        h("td", null, fmtWhen(out.horodatage).slice(-5)),
        h("td", { class: back ? "" : "under" }, back ? `${back.joueur.nomRP} · ${fmtWhen(back.horodatage)}` : "Pas revenue")))))));
}

function jump(id) {
  return (ev) => {
    if (!id) return;
    ev.preventDefault();
    document.getElementById(`obj-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
}

function cashBars(rows) {
  const { h } = ctx;
  const list = rows.filter((r) => r.cashIn || r.cashOut).sort((a, b) => b.cashNet - a.cashNet);
  if (!list.length) return h("p", { class: "empty-state" }, "Aucun mouvement de cash sur la période.");
  const max = Math.max(...list.map((r) => Math.abs(r.cashNet)), 1);
  return h("ul", { class: "c-bars", "aria-label": "Cash net par membre" }, list.map((r) => {
    const w = (Math.abs(r.cashNet) / max) * 50;
    return h("li", { title: `${r.nomRP} : déposé ${money(r.cashIn)}, retiré ${money(r.cashOut)}, net ${money(r.cashNet)}` },
      h("span", { class: "nm" }, r.nomRP),
      h("span", { class: "c-bar-track" }, h("i", { class: r.cashNet < 0 ? "neg" : "pos", style: r.cashNet < 0 ? `right:50%;width:${w}%` : `left:50%;width:${w}%` })),
      h("span", { class: "v" }, money(r.cashNet)));
  }));
}

function cashLine(points) {
  const { h } = ctx;
  if (points.length < 2) return h("p", { class: "empty-state" }, "Pas assez de mouvements de cash pour une courbe.");
  const W = 800, H = 220, L = 64, R = 12, T = 14, B = 28;
  const t0 = new Date(points[0].t).getTime(), t1 = new Date(points[points.length - 1].t).getTime() || t0 + 1;
  const vals = [0, ...points.map((p) => p.total)];
  const lo = Math.min(...vals), hi = Math.max(...vals);
  const span = hi - lo || 1;
  const x = (t) => L + ((new Date(t).getTime() - t0) / Math.max(t1 - t0, 1)) * (W - L - R);
  const y = (v) => T + (1 - (v - lo) / span) * (H - T - B);
  let d = `M${x(points[0].t)},${y(0)}`;
  for (const p of points) d += ` H${x(p.t).toFixed(1)} V${y(p.total).toFixed(1)}`;
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.setAttribute("class", "c-line"); svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `Cash dans le coffre, de ${money(points[0].total)} à ${money(points[points.length - 1].total)}`);
  const ticks = [];
  for (const v of [0, hi, lo]) if (ticks.every((t) => Math.abs(y(t) - y(v)) > 16)) ticks.push(v);
  svg.innerHTML =
    ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="${v === 0 ? "zero" : "grid"}"/><text x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${money(v)}</text>`).join("") +
    `<text x="${L}" y="${H - 8}">${fmtWhen(points[0].t)}</text><text x="${W - R}" y="${H - 8}" text-anchor="end">${fmtWhen(points[points.length - 1].t)}</text>` +
    `<path d="${d}" class="ln"/><line class="xh" y1="${T}" y2="${H - B}" x1="-10" x2="-10"/><circle class="dot" r="5" cx="-10" cy="-10" opacity="0"/>`;
  const tip = h("div", { class: "c-tip", hidden: true });
  const wrap = h("div", { class: "c-line-wrap" }, svg, tip);
  svg.addEventListener("mousemove", (ev) => {
    const r = svg.getBoundingClientRect();
    const px = ((ev.clientX - r.left) / r.width) * W;
    let best = points[0];
    for (const p of points) if (Math.abs(x(p.t) - px) < Math.abs(x(best.t) - px)) best = p;
    const bx = x(best.t), by = y(best.total);
    svg.querySelector(".xh").setAttribute("x1", bx); svg.querySelector(".xh").setAttribute("x2", bx);
    svg.querySelector(".dot").setAttribute("cx", bx); svg.querySelector(".dot").setAttribute("cy", by); svg.querySelector(".dot").setAttribute("opacity", "1");
    tip.hidden = false;
    tip.replaceChildren(h("b", null, money(best.total)), h("span", null, `${fmtWhen(best.t)} · ${best.e.joueur.nomRP} ${best.e.action === "depot" ? "+" : "−"}${best.e.quantite.toLocaleString("fr-FR")} $`));
    tip.style.left = `${(bx / W) * 100}%`;
    tip.style.top = `${(by / H) * 100}%`;
  });
  svg.addEventListener("mouseleave", () => { tip.hidden = true; svg.querySelector(".dot").setAttribute("opacity", "0"); svg.querySelector(".xh").setAttribute("x1", -10); svg.querySelector(".xh").setAttribute("x2", -10); });
  return wrap;
}

function membersTable(rows, rerender) {
  const { h, icon } = ctx;
  const cols = [
    ["nomRP", "Membre", "l"], ["depots", "Dépôts"], ["sorties", "Sorties"],
    ["armesSorties", "Armes sorties"], ["armesRedeposees", "Armes déposées"], ["dehors", "Dehors"],
    ["cashIn", "Cash déposé"], ["cashOut", "Cash retiré"], ["cashNet", "Cash net"],
    ["ammoIn", "Mun. déposées"], ["ammoOut", "Mun. retirées"], ["ammoNet", "Mun. net"], ["last", "Dernière activité"],
  ];
  const { key, dir } = chest.sort;
  const sorted = [...rows].sort((a, b) => {
    const va = a[key], vb = b[key];
    const c = typeof va === "number" ? va - vb : String(va || "").localeCompare(String(vb || ""), "fr");
    return c * dir || String(a.nomRP).localeCompare(String(b.nomRP), "fr");
  });
  return h("div", { class: "board-wrap" }, h("table", { class: "board c-members" },
    h("thead", null, h("tr", null, cols.map(([k, label, align]) => h("th", { scope: "col", class: align === "l" ? "l" : "", "aria-sort": key === k ? (dir > 0 ? "ascending" : "descending") : null },
      h("button", { type: "button", class: "c-sort", onclick: () => { chest.sort = { key: k, dir: key === k ? -dir : (k === "nomRP" ? 1 : -1) }; rerender(); } },
        label, key === k ? icon(dir > 0 ? "up" : "down") : null))))),
    h("tbody", null, sorted.map((r) => h("tr", { onclick: () => { location.hash = `#/coffre/membre/${encodeURIComponent(r.idUnique)}`; } },
      h("td", { class: "name l" }, h("span", { class: "c-flag" + (r.dehors ? " on" : ""), title: r.dehors ? "A quelque chose dehors" : null }), who(r)),
      h("td", null, r.depots), h("td", null, r.sorties),
      h("td", null, r.armesSorties), h("td", null, r.armesRedeposees),
      h("td", { class: r.dehors ? "red-cell" : "" }, r.dehors || "—"),
      h("td", null, money(r.cashIn)), h("td", null, money(r.cashOut)), h("td", { class: r.cashNet < 0 ? "neg" : "" }, money(r.cashNet)),
      h("td", null, r.ammoIn.toLocaleString("fr-FR")), h("td", null, r.ammoOut.toLocaleString("fr-FR")), h("td", { class: r.ammoNet < 0 ? "neg" : "" }, num(r.ammoNet)),
      h("td", null, r.last ? fmtWhen(r.last) : "—"))))));
}

function journal(events, rerender) {
  const { h } = ctx;
  const j = chest.journal;
  const names = playersIndex(events);
  const cats = [...new Set(events.map((e) => e.item.categorie))].sort();
  const items = [...new Set(events.map((e) => e.item.nom))].sort();
  const q = j.q.trim().toLowerCase();
  const list = sortEvents(events).reverse().filter((e) =>
    (!j.member || e.joueur.idUnique === j.member) && (!j.action || e.action === j.action) &&
    (!j.cat || e.item.categorie === j.cat) && (!j.item || e.item.nom === j.item) &&
    (!q || [e.objetId, e.item.label, e.item.nom, e.joueur.nomRP, e.joueur.discord, e.joueur.idUnique].some((v) => String(v || "").toLowerCase().includes(q))));
  const sel = (key, label, opts) => h("label", { class: "field" }, h("span", null, label),
    h("select", { class: "input", onchange: (ev) => { j[key] = ev.target.value; j.limit = 200; rerender(); } },
      h("option", { value: "" }, "Tous"), opts.map(([v, t]) => h("option", { value: v, selected: j[key] === v }, t))));
  const search = h("input", { class: "input", type: "search", placeholder: "ID d'objet, label, nom, Discord…", value: j.q });
  let t;
  search.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => { j.q = search.value; j.limit = 200; rerender({ keepFocus: "c-search" }); }, 250); });
  search.id = "c-search";
  return h("div", null,
    h("div", { class: "c-filters" },
      sel("member", "Membre", [...names].sort((a, b) => a[1].nomRP.localeCompare(b[1].nomRP, "fr")).map(([id, p]) => [id, p.nomRP])),
      sel("action", "Action", [["depot", "Dépôt"], ["sortie", "Sortie"]]),
      sel("cat", "Catégorie", cats.map((c) => [c, c || "—"])),
      sel("item", "Item", items.map((i) => [i, i])),
      h("label", { class: "field grow" }, h("span", null, "Recherche"), search)),
    h("p", { class: "hint" }, `${list.length} événement${list.length > 1 ? "s" : ""}`),
    list.length ? h("div", { class: "board-wrap" }, h("table", { class: "board c-journal" },
      h("thead", null, h("tr", null, ["Date", "Action", "Membre", "Item", "Qté", "Objet", "Mun.", "Coffre"].map((t, i) => h("th", { class: i < 4 ? "l" : "" }, t)))),
      h("tbody", null, list.slice(0, j.limit).map((e) => h("tr", null,
        h("td", { class: "l" }, fmtWhen(e.horodatage), h("small", null, ` ${fmtDay(e.horodatage).slice(-4)}`)),
        h("td", { class: "l" }, h("span", { class: `c-act-chip ${e.action}` }, e.action === "depot" ? "Dépôt" : "Sortie")),
        h("td", { class: "l" }, who(e.joueur)),
        h("td", { class: "l" }, h("b", null, e.item.label), h("small", null, ` ${e.item.nom} · ${e.item.categorie}`)),
        h("td", null, e.quantite.toLocaleString("fr-FR")),
        h("td", null, e.objetId ? h("a", { href: `#obj-${e.objetId}`, onclick: jump(e.objetId) }, e.objetId) : "—"),
        h("td", null, e.munitions ?? "—"),
        h("td", null, `#${e.coffreId}`)))))) : h("p", { class: "empty-state" }, "Aucun événement avec ces filtres."),
    list.length > j.limit ? h("button", { class: "btn ghost", type: "button", style: "margin-top:12px", onclick: () => { j.limit += 300; rerender(); } }, `Afficher plus (${list.length - j.limit} restants)`) : null);
}

function settingsPanel(rerender) {
  const { h, toast, setBusy, errorText } = ctx;
  const st = chest.settings;
  const coffres = [...new Set(chest.events.map((e) => e.coffreId))].sort();
  const csv = (a) => a.join(", ");
  const inp = (val, attrs = {}) => h("input", { class: "input", value: val, ...attrs });
  const cats = inp(csv(st.trackCategories)), items = inp(csv(st.trackItems)), excl = inp(csv(st.excludedItems));
  const tol = inp(st.toleranceHours, { type: "number", min: "0", step: "0.5" });
  const gmin = inp(st.groupMin, { type: "number", min: "2", step: "1" });
  const gwin = inp(st.groupMinutes, { type: "number", min: "0", step: "1" });
  const boxes = coffres.map((c) => h("label", { class: "c-check" }, h("input", { type: "checkbox", value: c, checked: !st.coffres.length || st.coffres.includes(c) }), `#${c}`));
  const err = h("div", { class: "notice error", hidden: true });
  const save = h("button", { class: "btn", type: "submit" }, "Enregistrer les réglages");
  const split = (v) => v.split(/[,;\n]/).map((x) => x.trim()).filter(Boolean);
  return h("form", {
    class: "panel c-settings", novalidate: true,
    onsubmit: async (ev) => {
      ev.preventDefault(); err.hidden = true; setBusy(save, true);
      const picked = boxes.map((b) => b.querySelector("input")).filter((i) => i.checked).map((i) => i.value);
      try {
        await saveSettings({
          trackCategories: split(cats.value), trackItems: split(items.value), excludedItems: split(excl.value),
          toleranceHours: tol.value, groupMin: gmin.value, groupMinutes: gwin.value,
          coffres: picked.length === coffres.length ? [] : picked,
        });
        toast("Réglages enregistrés"); rerender();
      } catch (e) { setBusy(save, false); err.replaceChildren(errorText(e)); err.hidden = false; }
    },
  },
    h("h2", { class: "display" }, "Réglages"),
    h("label", { class: "field" }, h("span", null, "Catégories à rendre"), cats, h("small", { class: "hint" }, "Séparées par des virgules. Ex. weapon")),
    h("label", { class: "field" }, h("span", null, "Items à rendre en plus"), items, h("small", { class: "hint" }, "Nom technique. Ex. bproof (gilet)")),
    h("label", { class: "field" }, h("span", null, "Items exclus du suivi"), excl, h("small", { class: "hint" }, "Ex. weapon_crowbar (pied de biche)")),
    h("div", { class: "c-row3" },
      h("label", { class: "field" }, h("span", null, "Alerte rouge après (h)"), tol),
      h("label", { class: "field" }, h("span", null, "Sortie groupée : armes"), gmin),
      h("label", { class: "field" }, h("span", null, "… en minutes"), gwin)),
    coffres.length ? h("fieldset", { class: "c-coffres" }, h("legend", null, "Coffres affichés"), boxes) : null,
    err, save);
}

/* ------------------------------------------------------------------ pages */

export async function renderChest(c, sub) {
  ctx = c;
  const { h, app, shell, errorText } = ctx;
  if (!chest.loaded) {
    app.replaceChildren(shell("coffre", h("div", { class: "page-head" }, h("h1", { class: "display" }, "Coffre"), h("p", null, "Chargement des logs…"))));
    try { chest.loading = chest.loading || loadChest(); await chest.loading; }
    catch (e) { chest.loading = null; app.replaceChildren(shell("coffre", h("div", { class: "notice error" }, errorText(e)))); return; }
    chest.loading = null;
  }
  const [kind, id] = (sub || "").split("/");
  if (kind === "membre" && id) renderMember(decodeURIComponent(id));
  else renderMain();
  if (Date.now() - chest.loadedAt > 30e3) refresh();
  clearInterval(chest.timer);
  chest.timer = setInterval(() => { if (!location.hash.startsWith("#/coffre")) { clearInterval(chest.timer); return; } refresh(); }, 60e3);
}

// Re-reads the data and redraws only when something changed and nobody is typing.
async function refresh() {
  const before = `${chest.events.length}|${chest.bot?.last_sync_at}|${chest.unparsed.length}`;
  try { await loadChest(); } catch { return; }
  const after = `${chest.events.length}|${chest.bot?.last_sync_at}|${chest.unparsed.length}`;
  const busy = document.activeElement?.matches?.("input, textarea, select") || document.querySelector(".c-paste")?.value;
  if (before === after || busy || !location.hash.startsWith("#/coffre")) return;
  const y = scrollY;
  const [, , kind, id] = location.hash.split("/");
  if (kind === "membre" && id) renderMember(decodeURIComponent(id)); else renderMain();
  scrollTo(0, y);
}

function ago(iso) {
  if (!iso) return "jamais";
  const m = Math.round((Date.now() - new Date(iso)) / 60000);
  return m < 1 ? "à l'instant" : `il y a ${fmtDur(m * 60000)}`;
}

function botLine() {
  const { h } = ctx;
  const b = chest.bot || {};
  const ready = b.has_token && b.channel_id;
  const state = !ready ? ["off", "Lecture auto pas réglée"] : b.last_error ? ["err", "Lecture auto en erreur"] : !b.enabled ? ["off", "Lecture auto coupée"] : ["on", `Lecture auto · ${ago(b.last_sync_at)}`];
  return h("a", { class: `c-botline ${state[0]}`, href: "#c-bot", onclick: (e) => { e.preventDefault(); document.getElementById("c-bot")?.scrollIntoView({ behavior: "smooth" }); } },
    h("i"), state[1]);
}

function botPanel(rerender) {
  const { h, icon, toast, setBusy, errorText } = ctx;
  const b = chest.bot || {};
  const token = h("input", { class: "input", type: "password", autocomplete: "off", spellcheck: "false", placeholder: b.has_token ? "Enregistré. Laisse vide pour le garder." : "Colle le token du bot" });
  const channel = h("input", { class: "input", inputmode: "numeric", value: b.channel_id || "", placeholder: "ex. 1301234567890123456" });
  const since = h("input", { class: "input", type: "date", value: b.since || "" });
  const on = h("input", { type: "checkbox", checked: b.enabled !== false });
  const err = h("div", { class: "notice error", hidden: true });
  const save = h("button", { class: "btn", type: "submit" }, "Enregistrer");
  const now = h("button", { class: "btn ghost", type: "button", disabled: !(b.has_token && b.channel_id) }, icon("download"), "Lire maintenant");
  now.addEventListener("click", async () => {
    err.hidden = true; setBusy(now, true);
    try {
      const r = await readNow();
      toast(`${r.added} nouveau${r.added > 1 ? "x" : ""} mouvement${r.added > 1 ? "s" : ""}${r.unread ? `, ${r.unread} message${r.unread > 1 ? "s" : ""} illisible${r.unread > 1 ? "s" : ""}` : ""}`);
      rerender();
    } catch (e) { setBusy(now, false); try { await loadBot(); } catch { /* keep the old status */ } err.replaceChildren(errorText(e)); err.hidden = false; }
  });
  const status = !(b.has_token && b.channel_id)
    ? h("p", { class: "hint" }, "Pas encore réglé. Suis les 4 étapes, puis enregistre.")
    : h("dl", { class: "c-botstat" },
      h("div", null, h("dt", null, "Dernière lecture"), h("dd", null, ago(b.last_sync_at))),
      h("div", null, h("dt", null, "Ajoutés à la dernière lecture"), h("dd", null, b.last_added ?? "—")),
      h("div", null, h("dt", null, "État"), h("dd", { class: b.last_error ? "bad" : "" }, b.last_error || (b.enabled === false ? "Coupée" : "Lit le salon toutes les 2 min"))));
  const bad = chest.unparsed.length ? h("div", { class: "c-unparsed" },
    h("h3", { class: "c-sub" }, "Messages du salon non reconnus", h("span", null, chest.unparsed.length)),
    chest.unparsed.slice(0, 10).map((u) => h("details", { class: "c-bad" },
      h("summary", null, `${u.posted_at ? fmtWhen(u.posted_at) : ""} · ${u.reason}`), h("pre", null, u.raw))),
    h("button", { class: "btn ghost sm", type: "button", onclick: async (ev) => {
      if (!confirm("Effacer la liste des messages non reconnus ?")) return;
      setBusy(ev.currentTarget, true);
      if (!ctx.DEMO) { const { error } = await ctx.sb.from("chest_unparsed").delete().neq("msg_id", ""); if (error) { setBusy(ev.currentTarget, false); alert(errorText(error)); return; } }
      chest.unparsed = []; rerender();
    } }, "Effacer la liste")) : null;
  return h("section", { id: "c-bot", class: "c-sec" },
    h("h2", { class: "display" }, "Lecture automatique"),
    h("p", { class: "hint" }, "Le bot du gang lit le salon des logs du coffre toutes les 2 minutes. Plus besoin de coller les messages."),
    h("div", { class: "c-bot" },
      h("form", { class: "panel c-botform", novalidate: true, autocomplete: "off",
        onsubmit: async (ev) => {
          ev.preventDefault(); err.hidden = true;
          const ch = channel.value.trim();
          if (!/^\d{15,22}$/.test(ch)) { err.replaceChildren("L'ID du salon, c'est seulement des chiffres (clic droit sur le salon > Copier l'identifiant)."); err.hidden = false; return; }
          if (!b.has_token && !token.value.trim()) { err.replaceChildren("Colle le token du bot."); err.hidden = false; return; }
          setBusy(save, true);
          try { await saveBot({ token: token.value.trim(), channel: ch, since: since.value, enabled: on.checked }); toast("Bot enregistré"); rerender(); }
          catch (e) { setBusy(save, false); err.replaceChildren(errorText(e)); err.hidden = false; }
        } },
        status,
        h("label", { class: "field" }, h("span", null, "Token du bot"), token, h("small", { class: "hint" }, "Gardé sur le serveur. Personne ne peut le relire, même pas un chef.")),
        h("label", { class: "field" }, h("span", null, "ID du salon des logs"), channel),
        h("label", { class: "field" }, h("span", null, "Lire depuis le"), since, h("small", { class: "hint" }, "Vide = les 7 derniers jours. Changer la date relit depuis cette date, sans doublons.")),
        h("label", { class: "c-check" }, on, "Lecture automatique active"),
        err,
        h("div", { class: "c-row-btns" }, save, now)),
      h("ol", { class: "panel c-steps-howto" },
        h("li", null, h("b", null, "Crée le bot. "), "Sur discord.com/developers/applications : New Application, puis onglet Bot. Clique « Reset Token » et copie le token."),
        h("li", null, h("b", null, "Active la lecture des messages. "), "Toujours dans l'onglet Bot, active « Message Content Intent », puis enregistre."),
        h("li", null, h("b", null, "Invite-le sur le serveur. "), "Onglet OAuth2, URL Generator : coche « bot », puis « View Channels » et « Read Message History ». Ouvre le lien et choisis le serveur du gang."),
        h("li", null, h("b", null, "Copie l'ID du salon. "), "Discord, Paramètres, Avancés : active le mode développeur. Clic droit sur le salon des logs du coffre, « Copier l'identifiant du salon »."))),
    bad);
}

function renderMain(opts = {}) {
  const { h, icon, app, shell, setBusy, toast, errorText } = ctx;
  const rerender = (o) => { const y = scrollY; renderMain(o); scrollTo(0, y); };
  const st = chest.settings;
  const now = Date.now();
  const { inChest, period } = scoped();
  const chains = objectChains(inChest, st);
  const out = outstanding(chains, st, now);
  const fig = keyFigures(period, chains);
  const rows = memberStats(period, objectChains(period, st));
  const groups = groupedWithdrawals(period, chains, st);
  const chainsShown = [...chains].sort((a, b) => (b.out - a.out) || b.last.horodatage.localeCompare(a.last.horodatage));
  const coffres = [...new Set(chest.events.map((e) => e.coffreId))].sort();

  // import form
  const ta = h("textarea", { class: "input c-paste", rows: "8", spellcheck: "false", placeholder: "Colle ici les messages copiés depuis le salon Discord « VIZU | Chest Logs »…" });
  const refIn = h("input", { class: "input", type: "date", value: todayISO(), required: true });
  const impBtn = h("button", { class: "btn", type: "submit" }, icon("upload"), "Importer");
  const impErr = h("div", { class: "notice error", hidden: true });
  const li = chest.lastImport;
  const report = li ? h("div", { class: "c-report" },
    h("div", { class: "summary" },
      h("div", null, h("b", null, li.added), h("span", null, "événements ajoutés")),
      h("div", null, h("b", null, li.dupes), h("span", null, "doublons ignorés")),
      h("div", { class: li.errors.length ? "warn" : "" }, h("b", null, li.errors.length), h("span", null, "blocs non reconnus"))),
    li.errors.map((e, i) => h("details", { class: "c-bad", open: i < 3 }, h("summary", null, `Bloc non reconnu ${i + 1} · ${e.reason}`), h("pre", null, e.raw)))) : null;
  const botReady = chest.bot?.has_token && chest.bot?.channel_id;
  const importer = h("details", { class: "c-import", open: (!chest.events.length && !botReady) || !!li },
    h("summary", null, icon("upload"), h("span", null, botReady ? "Importer à la main (secours)" : "Importer des logs Discord à la main")),
    h("form", {
      novalidate: true,
      onsubmit: async (ev) => {
        ev.preventDefault(); impErr.hidden = true;
        if (!ta.value.trim()) { impErr.replaceChildren("Colle d'abord les messages du salon."); impErr.hidden = false; return; }
        if (!refIn.value) { impErr.replaceChildren("Mets la date du copier-coller."); impErr.hidden = false; return; }
        setBusy(impBtn, true);
        try { await importText(ta.value, refIn.value); toast(`${chest.lastImport.added} événement${chest.lastImport.added > 1 ? "s" : ""} ajouté${chest.lastImport.added > 1 ? "s" : ""}`); renderMain(); }
        catch (e) { setBusy(impBtn, false); impErr.replaceChildren(errorText(e)); impErr.hidden = false; }
      },
    },
      ta,
      h("div", { class: "c-import-row" },
        h("label", { class: "field" }, h("span", null, "Date du copier-coller"), refIn),
        h("p", { class: "hint" }, "Sert à convertir « Hier » et « Aujourd'hui » en vraies dates. Recoller les mêmes messages n'ajoute rien."),
        impBtn),
      impErr),
    report);

  const nav = h("nav", { class: "c-nav", "aria-label": "Sections du coffre" },
    [["c-rendre", `À rendre${out.length ? ` (${out.length})` : ""}`], ["c-membres", "Membres"], ["c-armes", "Armes"], ["c-groupees", "Sorties groupées"], ["c-cash", "Cash"], ["c-journal", "Journal"], ["c-bot", "Lecture auto"], ["c-reglages", "Réglages"]]
      .map(([id, t]) => h("a", { href: `#${id}`, onclick: (e) => { e.preventDefault(); document.getElementById(id)?.scrollIntoView({ behavior: "smooth" }); } }, t)));

  const filters = h("div", { class: "c-filters c-period" },
    h("label", { class: "field" }, h("span", null, "Du"), h("input", { class: "input", type: "date", value: chest.filters.from, onchange: (e) => { chest.filters.from = e.target.value; rerender(); } })),
    h("label", { class: "field" }, h("span", null, "Au"), h("input", { class: "input", type: "date", value: chest.filters.to, onchange: (e) => { chest.filters.to = e.target.value; rerender(); } })),
    coffres.length > 1 ? h("label", { class: "field" }, h("span", null, "Coffre"),
      h("select", { class: "input", onchange: (e) => { chest.filters.coffre = e.target.value; rerender(); } },
        h("option", { value: "" }, "Tous"), coffres.map((c) => h("option", { value: c, selected: chest.filters.coffre === c }, `#${c}`)))) : null,
    chest.filters.from || chest.filters.to ? h("button", { class: "btn ghost sm", type: "button", onclick: () => { chest.filters.from = chest.filters.to = ""; rerender(); } }, "Toute la période") : null);

  const weaponsOut = out.filter((c) => c.weapon), othersOut = out.filter((c) => !c.weapon);
  const outList = (list, title) => list.length ? h("div", null, h("h3", { class: "c-sub" }, title, h("span", null, list.length)), h("ul", { class: "c-out" }, list.map((c) => outCard(c, now)))) : null;

  const content = h("div", { class: "chest" },
    h("div", { class: "page-head" },
      h("div", null, h("h1", { class: "display" }, "Coffre — Dépôts & Sorties"),
        h("p", null, "Qui dépose et qui sort quoi, d'après les logs Discord. Toute arme sortie doit être redéposée, même l'arme perso."),
        botLine()),
      filters),
    h("div", { class: "summary" },
      h("div", null, h("b", null, fig.count), h("span", null, "événements")),
      h("div", null, h("b", null, fig.members), h("span", null, "membres actifs")),
      h("div", { class: fig.weaponsOut ? "red" : "" }, h("b", null, fig.weaponsOut), h("span", null, "armes dehors")),
      h("div", { class: fig.othersOut ? "warn" : "" }, h("b", null, fig.othersOut), h("span", null, "gilets dehors")),
      h("div", null, h("b", null, money(fig.cashNet)), h("span", null, "cash net"))),
    nav,
    h("section", { id: "c-rendre", class: out.length ? "c-alert" : "c-alert ok" },
      h("h2", { class: "display" }, out.length ? "À rendre" : "Tout est rentré"),
      out.length
        ? h("p", { class: "hint" }, `Dernier mouvement = une sortie. Orange : sorti depuis moins de ${st.toleranceHours} h. Rouge : plus de ${st.toleranceHours} h.`)
        : h("p", { class: "hint" }, chest.events.length ? "Aucune arme ni aucun gilet dehors." : "Importe des logs pour commencer."),
      outList(weaponsOut, "Armes"), outList(othersOut, "Gilets et équipement")),
    importer,
    h("section", { id: "c-membres", class: "c-sec" }, h("h2", { class: "display" }, "Par membre"),
      rows.length ? membersTable(rows, rerender) : h("p", { class: "empty-state" }, "Aucun membre sur la période.")),
    h("section", { id: "c-armes", class: "c-sec" }, h("h2", { class: "display" }, "Traçabilité par objet"),
      h("p", { class: "hint" }, `${chains.length} objet${chains.length > 1 ? "s" : ""} suivi${chains.length > 1 ? "s" : ""} par leur ID. Un objet renommé reste le même.`),
      chainsShown.length ? h("ul", { class: "c-chains" }, chainsShown.map(chainCard)) : h("p", { class: "empty-state" }, "Aucune arme ni aucun gilet dans les logs.")),
    h("section", { id: "c-groupees", class: "c-sec" }, h("h2", { class: "display" }, "Sorties groupées"),
      h("p", { class: "hint" }, `Au moins ${st.groupMin} armes sorties du même coffre en ${st.groupMinutes} min. Souvent une sortie avant une action.`),
      groups.length ? h("ul", { class: "c-chains" }, groups.map(groupCard)) : h("p", { class: "empty-state" }, "Aucune sortie groupée sur la période.")),
    h("section", { id: "c-cash", class: "c-sec" }, h("h2", { class: "display" }, "Cash"),
      h("div", { class: "c-cash" },
        h("div", null, h("h3", { class: "c-sub" }, "Cash net par membre"), cashBars(rows)),
        h("div", null, h("h3", { class: "c-sub" }, "Cash dans le coffre"), h("p", { class: "hint" }, "Calculé à partir des mouvements importés, en partant de 0."), cashLine(cashTimeline(period))))),
    h("section", { id: "c-journal", class: "c-sec" }, h("h2", { class: "display" }, "Journal complet"), journal(period, rerender)),
    botPanel(rerender),
    h("section", { id: "c-reglages", class: "c-sec c-end" },
      settingsPanel(rerender),
      h("div", { class: "panel" },
        h("h2", { class: "display" }, "Données"),
        h("p", { class: "hint" }, `${chest.events.length} événements enregistrés.`),
        h("div", { class: "c-row-btns" },
          h("button", { class: "btn ghost", type: "button", disabled: !chest.events.length, onclick: () => download(`coffre-${todayISO()}.csv`, "text/csv;charset=utf-8", toCSV(chest.events)) }, icon("download"), "Export CSV"),
          h("button", { class: "btn ghost", type: "button", disabled: !chest.events.length, onclick: () => download(`coffre-${todayISO()}.json`, "application/json", JSON.stringify(sortEvents(chest.events).map(({ raw, dupKey, ...e }) => e), null, 2)) }, icon("download"), "Export JSON")),
        h("button", {
          class: "btn danger", type: "button", disabled: !chest.events.length,
          onclick: async (ev) => {
            const typed = prompt(`Effacer les ${chest.events.length} événements du coffre ? C'est définitif.\nTape EFFACER pour confirmer.`);
            if (typed !== "EFFACER") return;
            setBusy(ev.currentTarget, true);
            try { await wipeAll(); chest.lastImport = null; toast("Logs du coffre effacés"); renderMain(); }
            catch (e) { setBusy(ev.currentTarget, false); alert(errorText(e)); }
          },
        }, icon("trash"), "Tout effacer"))));
  app.replaceChildren(shell("coffre", content));
  if (opts.keepFocus) { const el = document.getElementById(opts.keepFocus); if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }
}

function renderMember(id) {
  const { h, app, shell } = ctx;
  const st = chest.settings;
  const { inChest } = scoped();
  const mine = sortEvents(inChest.filter((e) => e.joueur.idUnique === id));
  const p = playersIndex(inChest).get(id);
  const chains = objectChains(inChest, st);
  const outNow = outstanding(chains, st).filter((c) => c.last.joueur.idUnique === id);
  const r = memberStats(inChest, chains).find((x) => x.idUnique === id);
  const content = h("div", { class: "chest" },
    h("div", { class: "page-head" }, h("a", { href: "#/coffre", class: "btn ghost sm" }, ctx.icon("left"), "Tout le coffre")),
    p ? h("div", { class: "sheet-head" },
      h("div", null, h("h1", { class: "display" }, p.nomRP), h("div", { class: "handle" }, `${p.discord || "—"} · ID unique ${id}`)),
      h("div", { class: "score" }, outNow.length ? h("span", { class: "stamp ko" }, `${outNow.length} dehors`) : h("span", { class: "stamp ok" }, "Rien dehors"))) : h("p", { class: "empty-state" }, "Membre introuvable dans les logs."),
    r ? h("div", { class: "summary" },
      h("div", null, h("b", null, r.depots), h("span", null, "dépôts")),
      h("div", null, h("b", null, r.sorties), h("span", null, "sorties")),
      h("div", null, h("b", null, money(r.cashNet)), h("span", null, "cash net")),
      h("div", null, h("b", null, num(r.ammoNet)), h("span", null, "munitions net"))) : null,
    outNow.length ? h("section", { class: "c-alert" }, h("h2", { class: "display" }, "Encore dehors"), h("ul", { class: "c-out" }, outNow.map((c) => outCard(c, Date.now())))) : null,
    h("section", { class: "c-sec" }, h("h2", { class: "display" }, "Tous ses mouvements"),
      mine.length ? h("ol", { class: "c-steps c-timeline" }, [...mine].reverse().map((e) => h("li", { class: e.action },
        h("span", { class: "c-act" }, e.action === "depot" ? "Déposé" : "Sorti"),
        h("b", null, `${e.item.label}${e.quantite > 1 ? ` ×${e.quantite.toLocaleString("fr-FR")}` : ""}`),
        h("span", { class: "c-t" }, `${e.item.nom}${e.objetId ? ` · ${e.objetId}` : ""}${e.munitions != null ? ` · ${e.munitions} mun.` : ""}`),
        h("span", { class: "c-t" }, `${fmtWhen(e.horodatage)} · coffre #${e.coffreId}`)))) : null));
  app.replaceChildren(shell("coffre", content));
  scrollTo(0, 0);
}

/* ------------------------------------------------------------------ demo (localhost only) */

export function demoText() {
  const blk = (who, id, disc, act, nom, label, cat, q, meta, when) => `📦 VIZU | Chest Activity
${who} a ${act === "d" ? "ajouté" : "retiré"} :
\`${label} x${q}\` dans le coffre #466
👤 Joueur
Nom : ${who}
ID Unique : \`${id}\`
Discord : ${disc}
Item
Nom : \`${nom}\`
Label : ${label}
Catégorie : ${cat}
Quantité : \`${q}\`
MetaData : \`${meta ? JSON.stringify(meta) : "Aucun"}\`
📁 Coffre
ID : \`466\`
VIZU • Chest Logs•${when}`;
  const P = { jav: ["Javari Liamson", "8557", "@Javari"], ave: ["Avery Borden", "3679", "@Chucky"], akr: ["Akram Black", "2758", "@Ash"], eli: ["Elijah Borden", "4410", "@Eli"], san: ["Santiago Restrepo", "5120", "@Santi"], jac: ["Jace Borden", "6021", "@Jace"] };
  const L = [];
  const add = (p, ...r) => L.push(blk(...P[p], ...r));
  add("jav", "d", "WEAPON_SNS_VIZU", "Glock U", "weapon", 1, { id: "9C134792", ammo: 0 }, "Hier à 00:56");
  add("ave", "d", "WEAPON_GLOCK22S", "Chucky", "weapon", 1, { id: "910A0E78", ammo: 12 }, "Hier à 17:22");
  add("ave", "s", "cash", "Cash", "misc", 100, null, "Hier à 17:23");
  add("ave", "s", "cash", "Cash", "misc", 100, null, "Hier à 17:24");
  add("akr", "d", "cash", "Cash", "misc", 5000, null, "Hier à 18:10");
  add("san", "d", "WEAPON_PISTOL", "Glock 17", "weapon", 1, { id: "32D279C3", ammo: 30 }, "Hier à 19:00");
  const out = [["ave", "WEAPON_GLOCK22S", "Chucky", "910A0E78", 12], ["eli", "WEAPON_PISTOL", "Beretta", "1A22DB15", 24], ["san", "WEAPON_PISTOL", "Santi", "32D279C3", 30], ["san", "WEAPON_PISTOL", "Colt", "F51C922A", 18], ["eli", "WEAPON_SMG", "Uzi", "8EB909A5", 40], ["jav", "WEAPON_SNS_VIZU", "Glock U", "9C134792", 0], ["akr", "WEAPON_PISTOL", "Deagle", "AA11BB22", 7], ["akr", "WEAPON_PISTOL", "Five", "CC33DD44", 20], ["akr", "WEAPON_KNIFE", "Lame", "EE55FF66", 0]];
  out.forEach(([p, n, l, id, a], i) => add(p, "s", n, l, "weapon", 1, { id, ammo: a }, `Hier à 21:5${2 + (i > 5 ? 1 : 0)}`));
  add("akr", "s", "bproof", "Gilet pare-balles", "clothing", 1, { id: "0E022E0E", shield: 100 }, "Hier à 21:52");
  add("ave", "s", "bproof", "Gilet pare-balles", "clothing", 1, { id: "764D948E", shield: 100 }, "Hier à 21:53");
  add("san", "s", "bproof", "Gilet pare-balles", "clothing", 1, { id: "E33937D3", shield: 100 }, "Hier à 21:52");
  add("akr", "d", "WEAPON_PISTOL", "Beretta", "weapon", 1, { id: "1A22DB15", ammo: 10 }, "Aujourd'hui à 01:10");
  add("jac", "d", "WEAPON_PISTOL", "Santi", "weapon", 1, { id: "32D279C3", ammo: 12 }, "Aujourd'hui à 01:12");
  add("jac", "d", "WEAPON_PISTOL", "Colt", "weapon", 1, { id: "F51C922A", ammo: 18 }, "Aujourd'hui à 01:12");
  add("jac", "d", "WEAPON_SMG", "Uzi", "weapon", 1, { id: "8EB909A5", ammo: 3 }, "Aujourd'hui à 01:13");
  add("jav", "d", "WEAPON_SNS_VIZU", "Glock U", "weapon", 1, { id: "9C134792", ammo: 0 }, "Aujourd'hui à 01:20");
  add("akr", "d", "WEAPON_PISTOL", "Deagle", "weapon", 1, { id: "AA11BB22", ammo: 7 }, "Aujourd'hui à 01:21");
  add("akr", "d", "WEAPON_PISTOL", "Five", "weapon", 1, { id: "CC33DD44", ammo: 20 }, "Aujourd'hui à 01:22");
  add("jac", "d", "bproof", "Gilet pare-balles", "clothing", 1, { id: "E33937D3", shield: 40 }, "Aujourd'hui à 01:23");
  add("akr", "d", "WEAPON_KNIFE", "Lame", "weapon", 1, { id: "EE55FF66", ammo: 0 }, "Aujourd'hui à 01:22");
  add("eli", "d", "balle_pistol", "Balles 9mm", "misc", 120, null, "Aujourd'hui à 02:00");
  add("san", "s", "cash", "Cash", "misc", 1500, null, "Aujourd'hui à 11:40");
  return L.join("\n");
}
