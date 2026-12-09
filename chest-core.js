// Analysis of chest events: what is still out, per-member totals, weapon chains,
// grouped withdrawals, cash over time. Pure functions, no DOM, so the acceptance
// test can run them in Node.

export const DEFAULT_CHEST_SETTINGS = {
  trackCategories: ["weapon"],        // categories that must come back
  trackItems: ["bproof"],             // extra items that must come back
  excludedItems: ["weapon_crowbar"],  // never tracked (crowbar)
  toleranceHours: 2,                  // past this, an item still out turns red
  groupMin: 5,                        // grouped withdrawal: at least N weapons…
  groupMinutes: 3,                    // …out of one chest within M minutes
  coffres: [],                        // chests shown; empty = all
};

export function normSettings(s) {
  const d = DEFAULT_CHEST_SETTINGS;
  const list = (v, def) => (Array.isArray(v) ? v : def).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
  const num = (v, def, min) => (Number.isFinite(Number(v)) && Number(v) >= min ? Number(v) : def);
  return {
    trackCategories: list(s?.trackCategories, d.trackCategories),
    trackItems: list(s?.trackItems, d.trackItems),
    excludedItems: list(s?.excludedItems, d.excludedItems),
    toleranceHours: num(s?.toleranceHours, d.toleranceHours, 0),
    groupMin: Math.round(num(s?.groupMin, d.groupMin, 2)),
    groupMinutes: num(s?.groupMinutes, d.groupMinutes, 0),
    coffres: (Array.isArray(s?.coffres) ? s.coffres : []).map(String),
  };
}

const lc = (v) => String(v || "").toLowerCase();
export const isCash = (e) => lc(e.item.nom) === "cash";
export const isAmmo = (e) => lc(e.item.nom).startsWith("balle_");
export const isWeapon = (e) => lc(e.item.categorie) === "weapon";
export function isTracked(e, st) {
  const n = lc(e.item.nom);
  if (st.excludedItems.includes(n) || st.excludedItems.includes(lc(e.item.label))) return false;
  return st.trackCategories.includes(lc(e.item.categorie)) || st.trackItems.includes(n);
}
export const signed = (e) => (e.action === "depot" ? e.quantite : -e.quantite);

// Chronological order; events of the same minute keep their order in the paste.
export function sortEvents(events) {
  return [...events].sort((a, b) =>
    a.horodatage.localeCompare(b.horodatage) || String(a.importeLe || "").localeCompare(String(b.importeLe || "")) || (a.pos ?? 0) - (b.pos ?? 0));
}

const MIN = 60e3;
const sameMinute = (a, b) => Math.abs(new Date(a.horodatage) - new Date(b.horodatage)) < MIN;

// One chain per tracked object id (metadata.id), with badges.
export function objectChains(events, st) {
  const by = new Map();
  for (const e of sortEvents(events)) {
    if (!e.objetId || !isTracked(e, st)) continue;
    if (!by.has(e.objetId)) by.set(e.objetId, []);
    by.get(e.objetId).push(e);
  }
  const chains = [];
  for (const [id, evs] of by) {
    const first = evs[0], last = evs[evs.length - 1];
    const labels = [];
    for (const e of evs) if (!labels.includes(e.item.label)) labels.push(e.item.label);
    const firstDeposit = evs.find((e) => e.action === "depot");
    const owner = firstDeposit ? firstDeposit.joueur : null;
    const handovers = [], ammoUsed = [], flashes = [];
    for (let i = 0; i < evs.length; i++) {
      const e = evs[i];
      if (e.action !== "sortie") continue;
      const back = evs.slice(i + 1).find((x) => x.action === "depot");
      if (back && back.joueur.idUnique !== e.joueur.idUnique) handovers.push({ out: e, back });
      if (back && e.munitions != null && back.munitions != null && back.munitions < e.munitions) ammoUsed.push({ out: e, back, diff: e.munitions - back.munitions });
    }
    for (let i = 1; i < evs.length; i++) {
      const a = evs[i - 1], b = evs[i];
      if (a.joueur.idUnique === b.joueur.idUnique && a.action !== b.action && sameMinute(a, b)) flashes.push({ a, b });
    }
    chains.push({
      id, events: evs, first, last,
      label: last.item.label, labels, itemName: last.item.nom, categorie: last.item.categorie,
      weapon: isWeapon(last),
      out: last.action === "sortie",
      owner,
      perso: last.action === "sortie" && owner && owner.idUnique === last.joueur.idUnique,
      priorStock: first.action === "sortie",
      renamed: labels.length > 1,
      handovers, ammoUsed, flashes,
    });
  }
  return chains;
}

// Objects whose last event is a withdrawal, oldest first.
export function outstanding(chains, st, now = Date.now()) {
  return chains.filter((c) => c.out).map((c) => {
    const since = now - new Date(c.last.horodatage).getTime();
    return { ...c, since, late: since > st.toleranceHours * 3600e3 };
  }).sort((a, b) => a.last.horodatage.localeCompare(b.last.horodatage));
}

// Latest RP name / Discord per unique id.
export function playersIndex(events) {
  const m = new Map();
  for (const e of sortEvents(events)) m.set(e.joueur.idUnique, { ...e.joueur });
  return m;
}

export function memberStats(events, chains) {
  const names = playersIndex(events);
  const rows = new Map();
  const row = (id) => {
    if (!rows.has(id)) rows.set(id, { ...names.get(id), idUnique: id, depots: 0, sorties: 0, armesSorties: 0, armesRedeposees: 0, dehors: 0, dehorsItems: [], cashIn: 0, cashOut: 0, ammoIn: 0, ammoOut: 0, last: "" });
    return rows.get(id);
  };
  for (const e of events) {
    const r = row(e.joueur.idUnique);
    if (e.action === "depot") r.depots++; else r.sorties++;
    if (isWeapon(e)) { if (e.action === "depot") r.armesRedeposees++; else r.armesSorties++; }
    if (isCash(e)) { if (e.action === "depot") r.cashIn += e.quantite; else r.cashOut += e.quantite; }
    if (isAmmo(e)) { if (e.action === "depot") r.ammoIn += e.quantite; else r.ammoOut += e.quantite; }
    if (e.horodatage > r.last) r.last = e.horodatage;
  }
  for (const c of chains) if (c.out) { const r = row(c.last.joueur.idUnique); r.dehors++; r.dehorsItems.push(c); }
  return [...rows.values()].map((r) => ({ ...r, cashNet: r.cashIn - r.cashOut, ammoNet: r.ammoIn - r.ammoOut }));
}

// At least groupMin tracked weapons withdrawn from one chest within groupMinutes.
export function groupedWithdrawals(events, chains, st) {
  const outs = sortEvents(events).filter((e) => e.action === "sortie" && isWeapon(e) && isTracked(e, st));
  const byChest = new Map();
  for (const e of outs) { if (!byChest.has(e.coffreId)) byChest.set(e.coffreId, []); byChest.get(e.coffreId).push(e); }
  const chainOf = new Map(chains.map((c) => [c.id, c]));
  const groups = [];
  const win = st.groupMinutes * MIN;
  for (const [coffreId, list] of byChest) {
    let i = 0;
    while (i < list.length) {
      const t0 = new Date(list[i].horodatage).getTime();
      let j = i;
      while (j + 1 < list.length && new Date(list[j + 1].horodatage).getTime() - t0 <= win) j++;
      const n = j - i + 1;
      if (n >= st.groupMin) {
        const items = list.slice(i, j + 1).map((out) => {
          const chain = out.objetId ? chainOf.get(out.objetId) : null;
          const idx = chain ? chain.events.indexOf(out) : -1;
          const back = idx >= 0 ? chain.events.slice(idx + 1).find((x) => x.action === "depot") : null;
          return { out, back };
        });
        groups.push({ coffreId, start: list[i].horodatage, end: list[j].horodatage, items, members: [...new Set(items.map((x) => x.out.joueur.idUnique))] });
        i = j + 1;
      } else i++;
    }
  }
  return groups.sort((a, b) => b.start.localeCompare(a.start));
}

// Cash in the chest over time, relative to 0 at the first imported event.
export function cashTimeline(events) {
  let total = 0;
  return sortEvents(events).filter(isCash).map((e) => { total += signed(e); return { t: e.horodatage, total, e }; });
}

export function keyFigures(events, chains) {
  const out = chains.filter((c) => c.out);
  return {
    count: events.length,
    members: new Set(events.map((e) => e.joueur.idUnique)).size,
    weaponsOut: out.filter((c) => c.weapon).length,
    othersOut: out.filter((c) => !c.weapon).length,
    cashNet: events.filter(isCash).reduce((s, e) => s + signed(e), 0),
  };
}

const csvCell = (v) => { const s = v == null ? "" : String(v); return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function toCSV(events) {
  const head = ["uid", "coffre", "horodatage", "action", "nom_rp", "id_unique", "discord", "item", "label", "categorie", "quantite", "objet_id", "munitions", "metadata", "importe_le"];
  const rows = sortEvents(events).map((e) => [e.uid, e.coffreId, e.horodatage, e.action, e.joueur.nomRP, e.joueur.idUnique, e.joueur.discord, e.item.nom, e.item.label, e.item.categorie, e.quantite, e.objetId, e.munitions, e.metadata ? JSON.stringify(e.metadata) : "", e.importeLe]);
  return "﻿" + [head, ...rows].map((r) => r.map(csvCell).join(";")).join("\n");
}
