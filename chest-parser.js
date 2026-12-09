// Parser for the Discord "VIZU | Chest Logs" messages, copied from the channel.
// Pure and DOM-free: the page uses it today, and a Discord bot (V2) can reuse it
// server-side by sending each message's text to the same function.
//
//   parseChestLogs(text, referenceDate) -> { events, errors }
//
// events: [{ coffreId, horodatage (ISO), action: "depot"|"sortie",
//            joueur: { nomRP, idUnique, discord }, item: { nom, label, categorie },
//            quantite, metadata, objetId, munitions, pos, raw }]
// errors: [{ raw, reason }]   every block that could not be read, kept whole.
//
// Relative dates ("Hier à 21:52") are resolved against referenceDate in the
// local time zone of the machine running the parser (the channel shows French time).

const MARKER = /VIZU\s*\|\s*Chest\s*Activity/i;
const FOOTER = /VIZU\s*•\s*Chest\s*Logs\s*•\s*(.+)$/i;
const DAYS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

function clean(text) {
  return String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u00a0\u2007\u202f]/g, " ")
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u200b-\u200d\ufeff]/g, "");
}

const stripTicks = (v) => v.trim().replace(/^`+|`+$/g, "").trim();

function atTime(day, hh, mm) {
  const d = new Date(day.getFullYear(), day.getMonth(), day.getDate(), Number(hh), Number(mm), 0, 0);
  return Number.isNaN(d.getTime()) || Number(hh) > 23 || Number(mm) > 59 ? null : d;
}

// "Aujourd'hui à 21:52", "Hier à 21:52", "lundi à 21:52", "08/12/2026 21:52", "08/12/2026 à 21:52"
export function parseChestTime(raw, referenceDate) {
  const s = clean(raw).trim().toLowerCase();
  const ref = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  if (Number.isNaN(ref.getTime())) return null;
  const day0 = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate());
  let m = s.match(/^aujourd'hui\s*(?:à|a)?\s*(\d{1,2})[:h](\d{2})/);
  if (m) return atTime(day0, m[1], m[2]);
  m = s.match(/^hier\s*(?:à|a)?\s*(\d{1,2})[:h](\d{2})/);
  if (m) { const d = new Date(day0); d.setDate(d.getDate() - 1); return atTime(d, m[1], m[2]); }
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})\s*(?:à|a)?\s*(\d{1,2})[:h](\d{2})/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    const d = new Date(y, Number(m[2]) - 1, Number(m[1]));
    if (d.getMonth() !== Number(m[2]) - 1) return null;
    return atTime(d, m[4], m[5]);
  }
  m = s.match(/^(dimanche|lundi|mardi|mercredi|jeudi|vendredi|samedi)\s*(?:dernier)?\s*(?:à|a)?\s*(\d{1,2})[:h](\d{2})/);
  if (m) {
    // most recent such weekday strictly before the reference day
    const d = new Date(day0);
    do { d.setDate(d.getDate() - 1); } while (DAYS[d.getDay()] !== m[1]);
    return atTime(d, m[2], m[3]);
  }
  return null;
}

function parseMeta(v) {
  const s = stripTicks(v);
  if (!s || /^aucun/i.test(s)) return null;
  try { const o = JSON.parse(s); return o && typeof o === "object" ? o : { valeur: o }; }
  catch { return { brut: s }; }
}

function parseBlock(lines, referenceDate) {
  const ev = { joueur: {}, item: {} };
  let section = "";
  let summaryQty = null, summaryCoffre = null, footer = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const f = line.match(FOOTER);
    if (f) { footer = f[1].trim(); continue; }
    if (/Chest\s*Logs\s*APP/i.test(line)) continue;              // Discord post header (time of the post, not of the action)
    if (/^\d+\.\s*$/.test(line)) continue;                          // "12." list numbers
    let rest = line;
    const act = line.match(/^(.+?)\s+a\s+(ajouté|ajoute|retiré|retire)\s*:?\s*(.*)$/i);
    if (act) {
      ev.action = /^aj/i.test(act[2]) ? "depot" : "sortie"; ev.acteur = act[1].trim();
      rest = act[3].trim();                                       // the item can follow on the same line
      if (!rest) continue;
    }
    const sum = rest.match(/^`?(.+?)\s+x(\d+)`?\s+dans le coffre\s*#?\s*(\S+)/i);
    if (sum) { summaryQty = Number(sum[2]); summaryCoffre = sum[3].replace(/`/g, ""); continue; }
    const head = line.replace(/^[^\p{L}]+/u, "").toLowerCase();
    if (head === "joueur") { section = "joueur"; continue; }
    if (head === "item") { section = "item"; continue; }
    if (head === "coffre") { section = "coffre"; continue; }
    const kv = line.match(/^([^:]+?)\s*:\s?(.*)$/);
    if (!kv) continue;
    const key = kv[1].trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const val = kv[2];
    if (section === "joueur") {
      if (key === "nom") ev.joueur.nomRP = val.trim();
      else if (key === "id unique") ev.joueur.idUnique = stripTicks(val);
      else if (key === "discord") ev.joueur.discord = val.trim();
    } else if (section === "item") {
      if (key === "nom") ev.item.nom = stripTicks(val);
      else if (key === "label") ev.item.label = stripTicks(val);
      else if (key === "categorie") ev.item.categorie = stripTicks(val).toLowerCase();
      else if (key === "quantite") ev.quantite = Number.parseInt(stripTicks(val).replace(/\s/g, ""), 10);
      else if (key === "metadata") ev.metadata = parseMeta(val);
    } else if (section === "coffre") {
      if (key === "id") ev.coffreId = stripTicks(val);
    }
  }
  if (!Number.isInteger(ev.quantite) && summaryQty != null) ev.quantite = summaryQty;
  if (!ev.coffreId && summaryCoffre) ev.coffreId = summaryCoffre;
  if (!ev.joueur.nomRP && ev.acteur) ev.joueur.nomRP = ev.acteur;

  const missing = [];
  if (!ev.action) missing.push("action (a ajouté / a retiré)");
  if (!ev.joueur.idUnique) missing.push("ID unique du joueur");
  if (!ev.item.nom) missing.push("nom de l'item");
  if (!Number.isInteger(ev.quantite)) missing.push("quantité");
  if (!ev.coffreId) missing.push("ID du coffre");
  let when = null;
  if (!footer) missing.push("horodatage (ligne « VIZU • Chest Logs• … »)");
  else { when = parseChestTime(footer, referenceDate); if (!when) missing.push(`horodatage illisible « ${footer} »`); }
  if (missing.length) return { error: `Manque : ${missing.join(", ")}` };

  const meta = ev.metadata ?? null;
  return {
    event: {
      coffreId: String(ev.coffreId),
      horodatage: when.toISOString(),
      action: ev.action,
      joueur: { nomRP: ev.joueur.nomRP || "", idUnique: String(ev.joueur.idUnique), discord: ev.joueur.discord || "" },
      item: { nom: ev.item.nom, label: ev.item.label || ev.item.nom, categorie: ev.item.categorie || "" },
      quantite: ev.quantite,
      metadata: meta,
      objetId: meta && meta.id != null && meta.id !== "" ? String(meta.id) : null,
      munitions: meta && Number.isFinite(Number(meta.ammo)) && meta.ammo !== null && meta.ammo !== "" ? Number(meta.ammo) : null,
    },
  };
}

export function parseChestLogs(text, referenceDate = new Date()) {
  const lines = clean(text).split("\n");
  const events = [], errors = [];
  let block = null;
  const flush = () => {
    if (!block) return;
    const raw = block.join("\n").trim();
    const r = parseBlock(block, referenceDate);
    if (r.event) events.push({ ...r.event, pos: events.length, raw });
    else errors.push({ raw, reason: r.error });
    block = null;
  };
  const before = [];
  for (const line of lines) {
    if (MARKER.test(line)) { flush(); block = []; continue; }
    if (block) block.push(line); else before.push(line);
  }
  flush();
  // Text before the first marker is noise, unless it looks like a log that lost its marker.
  const lead = before.join("\n").trim();
  if (lead && /a\s+(ajouté|retiré)\s*:/i.test(lead)) errors.unshift({ raw: lead, reason: "Texte avant le premier « 📦 VIZU | Chest Activity »" });
  return { events, errors };
}

// Duplicate key: same chest, minute, player, action, item, quantity and object.
export function chestDupKey(e) {
  return [e.coffreId, e.horodatage, e.joueur.idUnique, e.action, e.item.nom, e.quantite, e.objetId || ""].join("|");
}

// Numbers each event by its occurrence of the key inside one paste: the 2nd identical
// withdrawal of the same minute gets "#2". Re-pasting the same text yields the same uids.
export function withOccurrenceUids(events) {
  const seen = new Map();
  return events.map((e) => {
    const k = chestDupKey(e);
    const n = (seen.get(k) || 0) + 1;
    seen.set(k, n);
    return { ...e, dupKey: k, uid: `${k}#${n}` };
  });
}
