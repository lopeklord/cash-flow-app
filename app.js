// The page: one line in, sorted at once, asked about only when unclear.
// Everything is kept in this device's own storage. Nothing is ever sent anywhere: the page's content policy forbids it.
{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const rm = n => n.toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dateOf = s => new Date(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
const today = () => iso(new Date());
const shift = (s, n) => { const d = dateOf(s); d.setDate(d.getDate() + n); return iso(d); };
const shiftMonth = (m, n) => iso(new Date(+m.slice(0, 4), +m.slice(5) - 1 + n, 1)).slice(0, 7);
const monthName = m => NAMES[+m.slice(5) - 1];
const parseMoney = s => { const t = s.replace(/,/g, '').replace(/^\s*RM\s*/i, '').trim(); if (!t) return null; try { const v = Engine.money(Engine.calc(t)); return v >= 0 && v < 1e9 ? v : NaN; } catch { return NaN; } };

// ringgit for 1 yuan: a plain number or a sum like 1/3
const parseRate = s => { const t = s.trim(); if (!t) return null; try { if (t.includes(',')) return NaN; const x = Engine.calc(t), v = Number((Number(x.n) / Number(x.d)).toPrecision(10)); return goodRate(v) ? v : NaN; } catch { return NaN; } };
const goodRate = r => typeof r === 'number' && r >= 1e-9 && r <= 1e6;
const goodDay = s => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(s) && iso(dateOf(s)) === s;
const goodMonth = s => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);
const plain = x => !!x && typeof x === 'object' && !Array.isArray(x);

const VERSION = '1.3';
const LEFT_OUT = '-';
let view = 'lines', month = today().slice(0, 7), day = null, dayPickedAt = 0;   // day null: today
let base = null, sorter = null, problem = '';
let lastAdded = null, sheetId = null, splitting = false, touched = {};

// ---------------------------------------------------------------- keeping things on this device
// cf.lines.2026-12 { id: line }, cf.rules, cf.learned { path: answer }, cf.rates { yuan: 0.6 }, cf.sent { month: { at, mark } }, cf.backup { at }
const store = {
  last: new Map(),                                                             // what this window last read or wrote, to notice another window
  elsewhere() { try { return [...this.last].some(([k, raw]) => k !== 'cf.draft' && localStorage.getItem(k) !== raw); } catch { return false; } },
  get(k) {
    let raw = null;
    try { raw = localStorage.getItem(k); this.last.set(k, raw); return raw === null ? null : JSON.parse(raw); }
    catch { this.aside(k); return null; }
  },
  aside(k) { try { const raw = localStorage.getItem(k); if (raw !== null) localStorage.setItem(`${k}.unreadable`, raw); } catch {} },       // never overwrite what could not be read
  set(k, v) {
    try { const raw = JSON.stringify(v); localStorage.setItem(k, raw); this.last.set(k, raw); return true; }
    catch { problem = 'This device would not save that. Free some space, then save a backup before you close the app.'; return false; }
  },
  keys() { try { return Object.keys(localStorage); } catch { return []; } },
};
const months = new Map();                                                      // month -> Map of id -> line, read once
const linesOf = m => {
  if (!months.has(m)) {
    const all = Object.entries(store.get(`cf.lines.${m}`) || {}), good = all.map(([id, e]) => [id, goodLine(e)]).filter(([, e]) => e);
    if (good.length < all.length) store.aside(`cf.lines.${m}`);
    months.set(m, new Map(good));
  }
  return months.get(m);
};
const savedMonths = () => [...new Set([...store.keys().map(k => /^cf\.lines\.(\d{4}-\d{2})$/.exec(k)?.[1]).filter(Boolean), ...months.keys()])].sort();
let pack = null, rates = {}, sent = {}, learned = new Map();
// Only what can be read back safely is used, so one damaged value can't stop the app
const goodRates = x => Object.fromEntries(Object.entries(plain(x) ? x : {}).map(([k, r]) => [k, typeof r === 'string' ? Number(r) : r]).filter(([, r]) => goodRate(r)));
const goodSent = x => Object.fromEntries(Object.entries(plain(x) ? x : {}).filter(([m, v]) => goodMonth(m) && plain(v) && goodDay(v.at)).map(([m, v]) => [m, { at: v.at, mark: String(v.mark) }]));
const goodLessons = x => new Map(Object.entries(plain(x) ? x : {}).filter(([p, v]) => /^learned\/(in|out)\../.test(p) && plain(v) && typeof v.k === 'string' && typeof v.c === 'string' && goodMonth(v.m))
  .map(([p, v]) => { const was = Array.isArray(v.was) ? v.was.filter(w => plain(w) && goodMonth(w.m) && typeof w.c === 'string').map(({ m, c }) => ({ m, c })) : []; return [p, { k: v.k, s: v.s === 'in' ? 'in' : 'out', m: v.m, c: v.c, ...(was.length ? { was } : {}) }]; }));
const ROWS = ['income', 'investments', 'fixed', 'variable', 'irregular', 'other_income', 'receivables'];
function packTrouble(p) {
  const words = x => Array.isArray(x) && x.every(w => typeof w === 'string'), dict = x => x === undefined || plain(x) && words(Object.values(x));
  if (!plain(p) || !plain(p.categories) || !Array.isArray(p.rules)) return true;
  if (!ROWS.every(g => words(p.categories[g])) || !Object.values(p.categories).every(words) || !dict(p.tags) || !dict(p.typos)) return true;
  if (!p.rules.every(r => plain(r) && plain(r.match) && Number.isFinite(r.priority) && Object.values(r.match).every(t => typeof t === 'string' || words(t)) && (!r.ask || Array.isArray(r.chips) && r.chips.every(Array.isArray)))) return true;
  if (p.history !== undefined && !(Array.isArray(p.history) && p.history.every(h => words(h) && h.length === 4))) return true;
  try { const s = new Engine.Sorter(p); s.classify(Engine.parseLine('lunch 10'), '2026-01'); s.similar('lunch', false); return false; } catch { return true; }
}
const fresh = () => { if (store.elsewhere()) readAll(); };
function readAll() {
  months.clear(); base = null;
  const p = store.get('cf.rules'); pack = p && !packTrouble(p) ? p : null;
  learned = goodLessons(store.get('cf.learned')); rates = goodRates(store.get('cf.rates')); sent = goodSent(store.get('cf.sent'));
  buildSorter();
}
const pathOf = (id, e) => `${e.d.slice(0, 7)}/${id}`;

function current(path) {
  if (path.startsWith('learned/')) return learned.get(path) || null;
  return linesOf(path.slice(0, 7)).get(path.slice(8)) || null;
}
function put(ops) {                                                            // [[path, document | null]]
  fresh();
  const touchedMonths = new Set(); let taught = false;
  problem = '';
  for (const [path, data] of ops) {
    if (path.startsWith('learned/')) { data ? learned.set(path, data) : learned.delete(path); taught = true; continue; }
    const m = path.slice(0, 7), id = path.slice(8);
    data ? linesOf(m).set(id, data) : linesOf(m).delete(id);
    touchedMonths.add(m);
  }
  let ok = true;
  for (const m of touchedMonths) ok = store.set(`cf.lines.${m}`, Object.fromEntries(linesOf(m))) && ok;
  if (taught) { ok = store.set('cf.learned', Object.fromEntries(learned)) && ok; buildSorter(); }
  if (!ok) problem ||= 'This device would not save that. Free some space, then save a backup before you close the app.';
  const b = store.get('cf.backup') || {}; if (!b.since) store.set('cf.backup', { ...b, since: Date.now() });        // first change that no backup holds
  paint();
  return ok;
}
function change(ops, words) {
  fresh();
  const back = ops.map(([p]) => [p, current(p)]);
  if (put(ops) && words) toast(words, () => put(back));
}
let toastTimer;
function toast(words, undo) {
  const t = $('toast'); t.firstElementChild.textContent = words; t.lastElementChild.hidden = !undo;
  t.lastElementChild.onclick = () => { t.hidden = true; undo?.(); };
  t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 7000);
}
function buildSorter() {
  if (!pack) { sorter = null; return; }
  base ||= new Engine.Sorter(pack, true);
  sorter = new Engine.Sorter(pack);
  for (const x of learned.values()) {
    const all = lessonsOf(x), id = `${x.s} ${x.k}`, kept = (sorter.history.get(id) || []).filter(([m]) => m < all[0].m);        // what was taught here wins over an older placement
    sorter.history.set(id, kept); for (const l of all) if (sorter.rows.has(l.c)) sorter.learn(x.k, x.s, l.m, l.c);
  }
}

// ---------------------------------------------------------------- the month as it stands
const seen = new WeakMap();                                                     // a line is worked out once, until the rules change
function look(e) {
  const k = seen.get(e);
  if (k?.sorter === sorter) return k.v;
  const v = Engine.look(e, sorter);
  seen.set(e, { sorter, v });
  return v;
}
function entries(m = month) {
  return [...linesOf(m)].map(([id, e]) => ({ id, e, v: look(e) }))
    .sort((a, b) => a.e.d < b.e.d ? 1 : a.e.d > b.e.d ? -1 : (a.e.o || 0) - (b.e.o || 0));
}
const find = id => entries().find(x => x.id === id);

// A month that was copied is compared with what it holds now, so a later fix is not forgotten
const markOf = m => { const t = entries(m).map(({ id, e, v }) => [id, e.d, e.t, v.open ? '?' : v.counted ? v.category : '-', v.amount].join('|')).sort().join('\n'); let h = 5381; for (let i = 0; i < t.length; i++) h = (h * 33 ^ t.charCodeAt(i)) >>> 0; return `${t.length}.${h}`; };
const changedSince = m => !!(sorter && sent[m] && sent[m].mark !== markOf(m));
const markSent = m => { sent = { ...sent, [m]: { at: today(), mark: markOf(m) } }; store.set('cf.sent', sent); };
const keyOf = v => sorter.words(v.line.text);
// One word can be taught again later. Each answer counts from its own month, so months before it stay as they were.
const lessonsOf = x => x ? [...(x.was || []), { m: x.m, c: x.c }].sort((a, b) => a.m < b.m ? -1 : a.m > b.m ? 1 : 0) : [];
const taughtBy = (path, m) => lessonsOf(learned.get(path)).filter(l => l.m <= m).pop();
const learnPath = (sign, key) => `learned/${sign}.${key.replace(/ /g, '_')}`;

// Is this answer about the words (keep it for next time) or about this one line?
function worthKeeping(v, cat, m) {
  if (!sorter || !cat || cat === 'Unknown' || cat === Engine.OWED || !keyOf(v)) return false;
  const p = v.p, known = taughtBy(learnPath(Engine.INFLOW.has(cat) ? 'in' : 'out', keyOf(v)), m);
  if (known) return known.c !== cat;
  if (p.rule?.always_ask) return false;
  if (p.category === null) return true;
  if (p.category === cat) return p.source === 'rule' && p.wordsConfidence !== 'high';
  return p.wordsConfidence !== 'high';
}
function lesson(v, cat, date) {
  const s = Engine.INFLOW.has(cat) ? 'in' : 'out', k = keyOf(v), path = learnPath(s, k), m = date.slice(0, 7);
  const all = [...lessonsOf(learned.get(path)).filter(l => l.m !== m), { m, c: cat }].sort((a, b) => a.m < b.m ? -1 : 1), last = all.pop();
  return [path, { k, s, ...last, ...(all.length ? { was: all } : {}) }];
}
const bare = v => Engine.plainWords(v.line.text);

function settle(id, how) {
  fresh();
  if (!find(id)) return paint();
  const { e, v } = find(id), next = { ...e };
  if (how.n) { next.n = 1; delete next.c; } else if (how.c) { next.c = how.c; delete next.n; }
  if (how.a !== undefined) next.a = how.a;
  if (how.r !== undefined) next.r = how.r;
  const ops = [[pathOf(id, e), next]];
  let words = how.n ? 'Left out of the count' : how.c ? `Goes to ${how.c}` : 'Amount settled';
  if (how.c && worthKeeping(v, how.c, e.d.slice(0, 7))) { const l = lesson(v, how.c, e.d); ops.push(l); words = `“${bare(v)}” goes to ${how.c} ` + (l[1].m > e.d.slice(0, 7) ? `in ${monthName(e.d.slice(0, 7))}` : 'from now on'); }
  change(ops, words);
}

// ---------------------------------------------------------------- what to ask
function question(e, v) {
  const p = v.p, chips = [], add = (text, how) => { if (!chips.some(c => c.text === text)) chips.push({ text, how }); };
  let q = '';
  if (v.placeOpen) {
    const near = () => sorter.similar(e.t, v.line.inflow).filter(c => sorter.labels.has(c)).forEach(c => add(c, { c }));
    const guess = p.category;
    if (!sorter) return { q: '', chips };
    if (p.rule?.ask && (p.why === 'always' || p.why === 'confirm')) { q = p.rule.ask; (p.rule.chips || []).forEach(([t, c]) => add(t, c ? { c } : { n: 1 })); }
    else if (p.why === 'stranger') { q = `Is “${p.strangers.join(' ')}” a person or something you bought?`; add('A person: For Others', { c: 'For Others' }); add(`Bought: ${guess}`, { c: guess }); }
    else if (p.why === 'disagree') { q = 'It fits two rows. Which one?'; p.options.forEach(c => add(c, { c })); }
    else if (p.why === 'moneyin') { q = `Money in, but it reads like ${p.row}. Which is it?`; add(guess, { c: guess }); if (p.row !== guess) add(`I paid: ${p.row}`, { c: p.row }); }
    else if (p.why === 'bracket') { q = 'You named a row in the brackets. Is it this one?'; add(guess, { c: guess }); (p.options || []).forEach(c => add(c, { c })); }
    else if (p.guesses.length) { q = `Did you mean “${p.guesses.map(g => g[1]).join(' ')}”?`; if (guess) add(`Yes: ${guess}`, { c: guess }); near(); }
    else if (guess) { q = v.line.unsure && e.t.includes('?') ? 'You put a question mark on this one. Where does it go?' : v.line.unsure && v.amount !== null ? `I read this as RM ${rm(v.amount)}. Does it go to ${guess}?` : `Does this go to ${guess}?`; add(guess, { c: guess }); near(); }
    else { q = 'This is new. Where does it go?'; near(); if (!chips.length) (v.line.inflow ? ['Other Cash Inflow', 'Receivables Received'] : ['Food', 'Transport', 'Shopping', 'For Others']).forEach(c => sorter.labels.has(c) && add(c, { c })); }
    if (chips.length > 4) chips.length = 4;
    if (!v.amountOpen) return { q, chips };
  }
  if (v.amountOpen && !v.placeOpen) {
    const f = v.line.foreign, rate = f && rates[unit(f)];
    if (v.line.amount === null) q = 'How much was it?';
    else if (f) {
      q = `How many ringgit was ${/[a-z]/.test(f) ? `${rm(v.line.amount)} ${f}` : f + rm(v.line.amount)}?`;
      if (rate && v.line.problems.length === 1) add(`RM ${rm(Engine.look({ ...e, r: rate }, sorter).amount)}, at ${Engine.dec(rate)}`, { r: rate });
    } else { q = why(v.line); add(`RM ${rm(v.line.amount)} is right`, { a: v.line.amount }); }
  } else if (v.amountOpen) q += v.line.amount === null ? ' It also has no amount.' : ' The amount needs a look too.';
  return { q, chips, amount: true };
}
const unit = f => /yuan|rmb|cny|kuai|renminbi|¥|￥/i.test(f) ? 'yuan' : f.toLowerCase();
function why(line) {
  const t = line.problems.join(' ');
  if (t.includes('works out to')) return `The sum comes to RM ${rm(line.amount)}, not what the line says. Which is right?`;
  if (t.includes('several amounts')) return 'There is more than one amount here. How much was it?';
  if (t.includes("'each'") || t.includes('multiplied')) return `Is RM ${rm(line.amount)} the total for everyone?`;
  if (t.includes('percentage')) return 'I left the percentage out. How much was it in the end?';
  if (t.includes('somebody paid')) return 'Someone paid part of it. How much was yours?';
  return `Is RM ${rm(line.amount)} right?`;
}

// ---------------------------------------------------------------- drawing
const chosenDay = () => day || today();
function dayWords(d) {
  const t = today(), name = d === t ? 'Today, ' : d === shift(t, -1) ? 'Yesterday, ' : '';
  const x = dateOf(d);
  return `${name}${WEEK[x.getDay()]} ${x.getDate()} ${NAMES[x.getMonth()].slice(0, 3)}`;
}
function paintDay() { $('dayText').textContent = dayWords(chosenDay()); $('day').value = chosenDay(); }
function paintPreview() {
  const t = Engine.clean($('line').value), out = $('preview');
  if (!t) { out.textContent = ''; return; }
  if (!sorter) { out.textContent = 'You can add it now. It gets sorted once your rules are loaded.'; return; }
  const v = Engine.look({ d: chosenDay(), t }, sorter), amount = v.amount === null ? 'no amount yet' : v.line.foreign ? `${rm(v.amount)} ${v.line.foreign}` : `RM ${rm(v.amount)}`;
  const where = !v.counted ? 'Not counted' : v.placeOpen ? (v.category ? `${v.category}?` : 'I’ll ask where it goes') : v.category;
  out.innerHTML = `<b>${esc(where)}</b>, ${esc(amount)}`;
}
const dayShort = s => `${+s.slice(8, 10)} ${monthName(s.slice(0, 7)).slice(0, 3)}`;
function paintStatus() {
  const now = today().slice(0, 7), late = sorter ? Object.keys(sent).filter(m => m < now && changedSince(m)).sort() : [];
  const b = store.get('cf.backup') || {}, days = b.since ? Math.floor((Date.now() - b.since) / 86400000) : 0;
  let words = problem, to = null;
  if (!words && late.length) { words = `${monthName(late[0])} has changed since you copied it. Copy it again for your workbook.`; to = late[0]; }
  else if (!words && days >= 14) { words = `Your newest lines have had no backup for ${days} days. Save one now.`; to = month; }
  $('status').hidden = !words; $('status').textContent = words; $('status').disabled = !to;
  $('status').onclick = () => { if (!to) return; go(to); view = 'month'; paint(); if (!late.length) $('backup').scrollIntoView({ block: 'center' }); };
}
const lastMonth = () => [shiftMonth(today().slice(0, 7), 1), ...savedMonths().filter(m => linesOf(m).size)].sort().pop();
function paint() {
  const all = entries(), open = all.filter(x => x.v.open), now = today().slice(0, 7);
  $('title').textContent = monthName(month) + (month.slice(0, 4) === now.slice(0, 4) ? '' : ' ' + month.slice(0, 4));
  $('next').disabled = month >= lastMonth();
  $('tabLines').setAttribute('aria-pressed', view === 'lines'); $('tabMonth').setAttribute('aria-pressed', view === 'month');
  $('lines').hidden = view !== 'lines'; $('month').hidden = view !== 'month';
  paintDay(); paintPreview(); paintStatus();

  $('setup').hidden = !!sorter; $('ask').hidden = !open.length || !sorter;
  if (sorter) {
    $('askTitle').textContent = open.length === 1 ? '1 line needs an answer' : `${open.length} lines need an answer` + (open.length > 3 ? ', 3 at a time' : '');
    // lines with the same words are asked about once, because the answer places them all
    const cards = [], alike = new Map();
    for (const x of [...open].sort((a, b) => (b.e.o || 0) - (a.e.o || 0))) {
      const k = x.v.placeOpen && !x.v.amountOpen && worthKeeping(x.v, x.v.p.category || 'any', month) ? `${x.v.line.inflow} ${keyOf(x.v)}` : null;
      if (k && alike.has(k)) { alike.get(k).more++; continue; }
      const card = { ...x, more: 0 }; if (k) alike.set(k, card); cards.push(card);
    }
    $('cards').innerHTML = cards.slice(0, 3).map(({ id, e, v, more }) => {
      const { q, chips, amount } = question(e, v);
      return `<div class="q" data-id="${esc(id)}"><div class="what"><span>${esc(e.t)}</span><span class="rm">${+e.d.slice(8)} ${monthName(e.d.slice(0, 7)).slice(0, 3)}</span></div><p>${esc(q)}${more ? ` Your answer also covers ${more} more like it.` : ''}</p><div class="chips">`
        + chips.map(c => `<button type="button" data-how="${esc(JSON.stringify(c.how))}">${esc(c.text)}</button>`).join('')
        + `<button type="button" class="quiet" data-more>${amount && !v.placeOpen ? 'Type the amount' : 'Something else'}</button></div></div>`;
    }).join('');
  }

  const days = [...new Set(all.map(x => x.e.d))];
  $('lines').innerHTML = days.map(d => {
    const xs = all.filter(x => x.e.d === d), out = xs.reduce((s, { v }) => s + (v.counted && !v.inflow && !v.open ? v.amount : 0), 0);
    return `<div class="d"><div><div class="num">${+d.slice(8)}</div><div class="sub">${WEEK[dateOf(d).getDay()]}<br><span class="rm">${rm(out)}</span></div></div><div>`
      + xs.map(({ id, e, v }) => `<button type="button" class="row${v.open ? ' open' : ''}${v.inflow && v.counted ? ' in' : ''}${v.counted ? '' : ' off'}${id === lastAdded ? ' new' : ''}" data-id="${esc(id)}"><span class="t">${esc(e.t)}</span><span class="rm">${v.amount === null ? '?' : v.amountOpen && v.line.foreign ? rm(v.amount) + ' ' + esc(v.line.foreign) : rm(v.amount)}</span><span class="c">${esc(!sorter ? 'Not sorted yet' : v.open ? 'Needs an answer' : v.counted ? v.category : 'Not counted')}</span></button>`).join('') + '</div></div>';
  }).join('') || `<p class="empty">Nothing for ${monthName(month)} yet. Type a line the way you do in Notes, like “lunch 10” or “toll 2.5+3”. If the month is already in Notes, paste it in under Month and copy.</p>`;
  lastAdded = null;
  paintMonth(all, open);
}
const GROUPS = { fixed: 'Fixed', variable: 'Variable', irregular: 'Irregular', investments: 'Investments', receivables: 'Owed back to you', income: 'Money in', other_income: 'Money in' };
function paintMonth(all, open) {
  const tot = new Map(); let out = 0, inn = 0;
  for (const { v } of all) if (v.counted && !v.open && v.amount) { tot.set(v.category, (tot.get(v.category) || 0) + v.amount); v.inflow ? inn += v.amount : out += v.amount; }
  $('out').textContent = rm(out); $('in').textContent = rm(inn);
  $('copy').textContent = `Copy ${monthName(month)} for Claude Code`; $('copy').disabled = $('file').disabled = !all.length || !sorter;
  $('changed').hidden = !changedSince(month); $('changed').textContent = sent[month] ? `Changed since you copied it on ${dayShort(sent[month].at)}. Copy it again.` : '';
  const b = store.get('cf.backup') || {};
  $('backupNote').textContent = (b.at ? `Last backup: ${dayShort(b.at)}.` : 'No backup yet.') + ' Your lines are only on this device, so save one to iCloud Drive now and then.';
  if (!$('copyNote').dataset.done) $('copyNote').textContent = !all.length ? 'There is nothing to copy yet.'
    : `${all.length} ${all.length === 1 ? 'line' : 'lines'}. ` + (open.length ? `${open.length} still ${open.length === 1 ? 'needs' : 'need'} an answer, and Claude Code will ask about ${open.length === 1 ? 'it' : 'them'}. ` : '') + `Copy it, then type /month ${monthName(month)} in Claude Code on your MacBook. If the MacBook doesn’t pick up the copy, send the file with AirDrop.`;
  if ($('seen').open) $('copied').value = sorter ? monthText().text : '';
  if (!sorter) { $('cats').innerHTML = ''; return; }
  const top = Math.max(1, ...tot.values()), groups = {};
  for (const [g, labels] of Object.entries(sorter.groups)) for (const c of labels) if (tot.has(c)) (groups[Engine.INFLOW.has(c) ? 'Money in' : GROUPS[g]] ||= []).push([c, tot.get(c)]);
  $('cats').innerHTML = ['Fixed', 'Variable', 'Irregular', 'Investments', 'Owed back to you', 'Money in'].filter(g => groups[g]).map(g => {
    const rows = groups[g].sort((a, b) => b[1] - a[1]);
    return `<div class="group"><span>${g}</span><span class="rm">${rm(rows.reduce((s, r) => s + r[1], 0))}</span></div>` + rows.map(([c, n]) => `<div class="cat"><span>${esc(c)}</span><span class="rm">${rm(n)}</span><i style="width:${Math.max(0.5, n / top * 100).toFixed(1)}%"></i></div>`).join('');
  }).join('') + (tot.size && pack.note ? `<p class="hint">${esc(pack.note)}</p>` : '') || '<p class="hint">Nothing sorted yet.</p>';
}

// ---------------------------------------------------------------- adding
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
function go(m) { if (m === month) return; month = m; delete $('copyNote').dataset.done; paint(); }
$('composer').onsubmit = ev => {
  ev.preventDefault();
  const t = Engine.clean($('line').value);
  if (!t) { $('line').focus(); return; }
  const d = chosenDay(), id = newId(), e = { d, t, o: Date.now() };
  $('line').value = ''; store.set('cf.draft', ''); delete $('copyNote').dataset.done;
  go(d.slice(0, 7)); lastAdded = id;
  put([[pathOf(id, e), e]]);
  const v = Engine.look(e, sorter);
  $('preview').innerHTML = sorter ? `Added to <b>${esc(v.open ? 'the list, with a question below' : v.counted ? v.category : 'the list, not counted')}</b>` : 'Added';
  $('line').focus();
};
$('line').oninput = () => { paintPreview(); store.set('cf.draft', $('line').value); };
$('line').onpaste = ev => {
  const t = ev.clipboardData?.getData('text') || '';
  if (t.trim().split(/[\r\n]+/).length > 1) { ev.preventDefault(); view = 'month'; $('paste').value = t; paint(); paintPaste(); $('paste').scrollIntoView({ block: 'center' }); }
};
const setDay = d => { day = d === today() ? null : d; dayPickedAt = Date.now(); paintDay(); paintPreview(); };
$('dayBack').onclick = () => setDay(shift(chosenDay(), -1));
$('dayOn').onclick = () => setDay(shift(chosenDay(), 1));
$('day').onchange = () => { if ($('day').value) setDay($('day').value); else paintDay(); };
$('day').onclick = () => { try { $('day').showPicker?.(); } catch {} };
$('prev').onclick = () => go(shiftMonth(month, -1));
$('next').onclick = () => go(shiftMonth(month, 1));
$('tabLines').onclick = () => { view = 'lines'; paint(); };
$('tabMonth').onclick = () => { view = 'month'; paint(); };
$('cards').onclick = ev => {
  const b = ev.target.closest('button'), id = b?.closest('.q').dataset.id;
  if (!b) return;
  if ('more' in b.dataset) openSheet(id, !find(id).v.placeOpen); else settle(id, JSON.parse(b.dataset.how));
};
$('lines').onclick = ev => { const b = ev.target.closest('.row'); if (b && sorter) openSheet(b.dataset.id); else if (b) toast('Load your sorting rules first, then you can change lines.'); };

// ---------------------------------------------------------------- the sheet for one line
function options(first, chosen) {
  const names = { fixed: 'Fixed', variable: 'Variable', irregular: 'Irregular', investments: 'Investments', other_income: 'Money in', receivables: 'Owed back to you' };
  const opt = (v, t) => `<option value="${esc(v)}"${v === chosen ? ' selected' : ''}>${esc(t)}</option>`;
  return opt('', first) + ['variable', 'irregular', 'fixed', 'receivables', 'other_income', 'investments'].map(g =>
    `<optgroup label="${names[g]}">${[...(g === 'other_income' ? ['Variable Allowance'] : []), ...sorter.groups[g]].map(c => opt(c, c)).join('')}</optgroup>`).join('') + opt(LEFT_OUT, 'Don’t count this line');
}
let sheetWas = '', sheetRead = '';
const readOf = t => { const l = Engine.parseLine(Engine.clean(t)); return `${l.amount} ${l.foreign}`; };        // the money in the words
function openSheet(id, amount) {
  const x = find(id); if (!x) return;
  sheetId = id; sheetWas = JSON.stringify(x.e); sheetRead = readOf(x.e.t); splitting = false; touched = {};
  $('sText').value = x.e.t; $('sDay').value = x.e.d; $('sRate').value = x.e.r ? Engine.dec(x.e.r) : ''; $('sheetNote').textContent = '';
  $('pAmount').value = ''; $('pCat').innerHTML = options('Choose a row', '');
  sheetFill(x.e.c || (x.e.n ? LEFT_OUT : ''));
  if (!$('sheet').open) $('sheet').showModal();
  const f = !amount ? $('sheetTitle') : x.v.line.foreign ? $('sRate') : $('sAmount');        // no keyboard over the sheet unless a number is wanted
  f.focus(); f.select?.();
}
// what the sheet would save, and the same line as the rules alone see it
function sheetLine() {
  const old = find(sheetId)?.e || {}, t = Engine.clean($('sText').value), same = t === old.t;
  const auto = { d: $('sDay').value || old.d || today(), t, o: old.o || Date.now() };
  const r = parseRate($('sRate').value); if (r > 0 && Engine.parseLine(t).foreign) auto.r = r;
  return { old, same: same || readOf(t) === readOf(old.t || ''), auto, v: Engine.look(auto, sorter) };        // same: the money in the words has not changed
}
function sheetFill(cat) {
  const { old, same, auto, v } = sheetLine();
  const chosen = cat ?? $('sCat').value;
  $('sCat').innerHTML = options(v.placeOpen ? (v.category ? `${v.category}?` : 'Choose a row') : v.counted ? `${v.category} (sorted for you)` : 'Not counted (sorted for you)', chosen);
  $('rateBox').hidden = !v.line.foreign;
  if (v.line.foreign) {
    $('rateLabel').textContent = `Ringgit for 1 ${unit(v.line.foreign)}`;
    if (!touched.rate && !auto.r && rates[unit(v.line.foreign)] && !$('sRate').value) { $('sRate').value = Engine.dec(rates[unit(v.line.foreign)]); return sheetFill(chosen); }
  }
  if (!touched.amount) $('sAmount').value = same && old.a !== undefined ? old.a.toFixed(2) : v.amount === null || (v.line.foreign && !auto.r) ? '' : v.amount.toFixed(2);
  const keep = chosen && chosen !== LEFT_OUT && !splitting && keyOf(v);
  $('keepBox').hidden = !keep;
  if (keep) { $('keepText').textContent = `Always put “${bare(v)}” in ${chosen}`; if (!touched.keep) $('sKeep').checked = chosen !== old.c && worthKeeping(v, chosen, auto.d.slice(0, 7)); }
  $('splitBox').hidden = !splitting; $('sSplit').hidden = splitting;
  if (splitting) { const a = parseMoney($('sAmount').value), b = parseMoney($('pAmount').value); $('splitNote').textContent = a && b && b < a ? `The first part becomes RM ${rm(a - b)}.` : 'The first part is what is left of the amount above.'; }
}
$('sText').oninput = () => { const now = readOf($('sText').value); if (now !== sheetRead) { sheetRead = now; delete touched.amount; } sheetFill(); };        // the row and the amount stay, unless the money in the words changes
$('sCat').onchange = () => { touched.cat = 1; sheetFill(); };
$('sRate').oninput = () => { touched.rate = 1; delete touched.amount; sheetFill(); };
$('sAmount').oninput = () => { touched.amount = 1; sheetFill(); };
$('pAmount').oninput = () => sheetFill();
$('sKeep').onchange = () => { touched.keep = 1; };
$('sSplit').onclick = () => { splitting = true; sheetFill(); $('pAmount').focus(); };
$('sCancel').onclick = () => $('sheet').close();
$('sheet').onclose = () => { sheetId = null; };
$('sDelete').onclick = () => { fresh(); const x = find(sheetId); $('sheet').close(); if (x) change([[pathOf(x.id, x.e), null]], `Deleted “${x.e.t}”`); };
$('form').onsubmit = ev => {
  ev.preventDefault();
  const x = find(sheetId), stop = t => { $('sheetNote').textContent = t; };
  if (!x) { $('sheet').close(); return; }
  fresh();
  if (JSON.stringify(find(sheetId)?.e) !== sheetWas) return stop('This line was changed in another window. Cancel and open it again.');
  const { old, auto, v } = sheetLine(), cat = $('sCat').value, typed = parseMoney($('sAmount').value);
  if (!auto.t) return stop('The line is empty. Delete it if you don’t need it.');
  if (Number.isNaN(typed)) return stop('Type the amount as a number, like 12.50.');
  if (v.line.foreign && Number.isNaN(parseRate($('sRate').value))) return stop('Type the rate as a number, like 0.6012.');
  const e = { ...auto }; let extra = null;
  if (cat === LEFT_OUT) e.n = 1; else if (cat) e.c = cat;
  if (typed !== null && (v.amount === null || Math.abs(typed - v.amount) > 0.004 || (v.amountOpen && !(v.line.foreign && !auto.r)) || (v.line.foreign && !auto.r))) e.a = typed;
  const ops = [];
  if (splitting) {
    const b = parseMoney($('pAmount').value), to = $('pCat').value, first = cat || (v.placeOpen ? '' : v.category);
    if (!typed || !b || !(b < typed)) return stop('The second part has to be smaller than the whole amount.');
    if (!to || !first) return stop('Choose a row for both parts.');
    const words = Engine.plainWords(v.line.text), a = Math.round((typed - b) * 100) / 100;
    const part = (n, c, o) => ({ d: auto.d, t: `${words} ${n}`, o, ...(c === LEFT_OUT ? { n: 1 } : { c }), a: n });
    Object.keys(e).forEach(k => delete e[k]); Object.assign(e, part(a, first, auto.o)); extra = part(b, to, auto.o + 0.5);
  }
  ops.push([pathOf(x.id, e), e]);
  if (old.d.slice(0, 7) !== e.d.slice(0, 7)) ops.push([pathOf(x.id, old), null]);
  if (extra) ops.push([pathOf(newId(), extra), extra]);
  if (!splitting && !$('keepBox').hidden && $('sKeep').checked) ops.push(lesson(v, cat, e.d));
  if (auto.r && v.line.foreign && rates[unit(v.line.foreign)] !== auto.r) { rates[unit(v.line.foreign)] = auto.r; store.set('cf.rates', rates); }
  $('sheet').close(); delete $('copyNote').dataset.done;
  change(ops, 'Saved');
};

// ---------------------------------------------------------------- the month, out and in
const monthText = () => Engine.exportMonth(entries().map(i => i.e), month, sorter, base);
const doubt = x => x.bad ? ` ${x.bad} ${x.bad === 1 ? 'line' : 'lines'} may be read differently there, so check the summary it shows you.` : '';
const say = t => { $('copyNote').dataset.done = 1; $('copyNote').textContent = t; };
$('copy').onclick = () => {
  const x = monthText(), m = month, tail = (x.open ? ` ${x.open} still open, so Claude Code will ask.` : '') + doubt(x);
  $('copied').value = x.text;
  const failed = () => { $('seen').open = true; $('copied').focus(); $('copied').select(); say('The copy was blocked here. Select the text below and copy it yourself.'); };
  try { navigator.clipboard.writeText(x.text).then(() => { markSent(m); paint(); say(`Copied ${x.lines} ${x.lines === 1 ? 'line' : 'lines'}. Now type /month ${monthName(m)} in Claude Code on your MacBook.${tail}`); }, failed); } catch { failed(); }
};
// the share sheet offers AirDrop and Save to Files; a browser without one downloads the file
async function hand(name, text, type) {
  const f = new File([text], name, { type });
  if (navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f] }); return true; } catch (err) { if (err?.name === 'AbortError') return false; } }
  const a = document.createElement('a'); a.href = URL.createObjectURL(f); a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  return true;
}
$('file').onclick = async () => {
  const m = month, x = monthText(); if (await hand(`${m}.txt`, x.text, 'text/plain')) { markSent(m); paint(); say(`Sent as ${m}.txt. In Claude Code, type /month ${monthName(m)} and say where the file is.${doubt(x)}`); }
};
$('seen').ontoggle = () => { if ($('seen').open && sorter) $('copied').value = monthText().text; };

// ---------------------------------------------------------------- backup, and bringing a backup or the sorting rules in
$('backup').onclick = async () => {
  const at = Date.now(), all = { app: 'cash-flow', v: 1, saved: today(), rules: pack, learned: Object.fromEntries(learned), rates, sent, months: Object.fromEntries(savedMonths().map(m => [m, Object.fromEntries(linesOf(m))])) };
  if (!await hand(`Cash flow backup ${today()}.json`, JSON.stringify(all), 'application/json')) return;
  const b = store.get('cf.backup') || {}; store.set('cf.backup', { at: today(), since: b.since > at ? b.since : 0 }); paint();
};
function goodLine(e) {
  if (!plain(e) || !goodDay(e.d) || typeof e.t !== 'string' || e.t.length > 5000 || !Engine.clean(e.t)) return null;
  const out = { d: e.d, t: Engine.clean(e.t), o: Number.isFinite(e.o) ? e.o : 0 };
  if (typeof e.c === 'string' && e.c) out.c = e.c; else if (e.n) out.n = 1;
  if (Number.isFinite(e.a) && e.a >= 0 && e.a < 1e9) out.a = e.a;
  if (goodRate(e.r)) out.r = e.r;
  return out;
}
function bringIn(text) {
  fresh();
  let x; try { x = JSON.parse(text); } catch { return 'That file isn’t a backup or a rules file from this app.'; }
  if (!plain(x) || x.app !== 'cash-flow') return 'That file isn’t a backup or a rules file from this app.';
  const told = [];
  if (x.rules) {
    if (packTrouble(x.rules)) return 'The sorting rules in that file can’t be read, so nothing was changed.';
    if (!store.set('cf.rules', x.rules)) return problem;
    pack = x.rules; base = null; told.push('sorting rules loaded');
  }
  for (const [p, v] of goodLessons(x.learned)) if (!learned.has(p)) learned.set(p, v);
  rates = { ...goodRates(x.rates), ...rates }; sent = { ...goodSent(x.sent), ...sent };
  if (!store.set('cf.learned', Object.fromEntries(learned)) || !store.set('cf.rates', rates) || !store.set('cf.sent', sent)) return problem;
  buildSorter();
  const ops = [], ids = new Set(savedMonths().flatMap(m => [...linesOf(m).keys()])); let known = 0, broken = 0;        // a line that was moved to another month is still here
  if (plain(x.months)) for (const lines of Object.values(x.months)) if (plain(lines)) for (const [id, raw] of Object.entries(lines)) {
    const e = goodLine(raw);
    if (!e || !/^[\w-]{1,60}$/.test(id)) broken++; else if (ids.has(id)) known++; else { ids.add(id); ops.push([pathOf(id, e), e]); }
  }
  if (ops.length) { if (!put(ops)) return problem; told.push(`${ops.length} ${ops.length === 1 ? 'line' : 'lines'} added`); }
  else if (known) told.push('its lines are here already');
  if (broken) told.push(`${broken} damaged ${broken === 1 ? 'line' : 'lines'} left out`);
  if (!told.length) told.push('there was nothing new in it');
  paint();
  const t = told.join(', '); return t[0].toUpperCase() + t.slice(1);
}
for (const id of ['rulesFile', 'restore']) $(id).onchange = async ev => {
  const f = ev.target.files[0]; ev.target.value = '';
  if (f) toast(bringIn(await f.text()));
};

function readPaste() {
  const text = $('paste').value.replace(Engine.HIDDEN, ''), head = /^\s*(\d{2})(\d{2})[A-Za-z]\s*(?:[\r\n]|$)/.exec(text);
  const m = head && +head[1] >= 1 && +head[1] <= 12 ? `20${head[2]}-${head[1]}` : month, last = +shift(shiftMonth(m, 1) + '-01', -1).slice(8);
  const lines = text.trim() ? Engine.parseNotes(text, true) : [], fits = l => l.day && l.day <= last && l.text.length <= 5000;
  return { m, good: lines.filter(fits), lost: lines.filter(l => !fits(l)) };
}
function paintPaste() {
  const { m, good, lost } = readPaste();
  $('pasteNote').textContent = !$('paste').value.trim() ? '' : !good.length ? 'I can’t find any days in this. Each day should start with its number.'
    : `${good.length} lines for ${monthName(m)} ${m.slice(0, 4)}, day ${good[0].day} to ${good[good.length - 1].day}.` + (lost.length ? ` ${lost.length} without a day will be left out: “${lost[0].text}”.` : '');
}
$('paste').oninput = paintPaste;
$('bring').onclick = () => {
  const { m, good } = readPaste();
  if (!good.length) { paintPaste(); if (!$('paste').value.trim()) $('paste').focus(); return; }
  fresh();
  go(m);
  const same = e => `${e.d} ${Engine.clean(Engine.parseLine(e.t).text)}`;        // 'lunch f.o. 10' and 'lunch for others 10' are one line
  const started = Date.now(), have = new Map(), ops = []; let skipped = 0;
  for (const { e } of entries()) have.set(same(e), (have.get(same(e)) || 0) + 1);
  good.forEach((l, i) => {
    const e = { d: `${m}-${String(l.day).padStart(2, '0')}`, t: Engine.clean(l.text), o: started + i }, k = same(e), n = have.get(k) || 0;
    if (n) { have.set(k, n - 1); skipped++; return; }
    ops.push([pathOf(newId() + i, e), e]);
  });
  $('paste').value = ''; $('pasteNote').textContent = '';
  if (ops.length) { view = 'lines'; change(ops, `Added ${ops.length} ${ops.length === 1 ? 'line' : 'lines'}` + (skipped ? `, skipped ${skipped} already here` : '')); scrollTo(0, 0); }
  else toast('Those lines are all here already');
};

// ---------------------------------------------------------------- start, and coming back
let shownDay = today();
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  fresh();
  if (day && Date.now() - dayPickedAt > 30 * 60000) day = null;                // back after a while: today again
  if (shownDay !== today()) { if (month === shownDay.slice(0, 7)) month = today().slice(0, 7); shownDay = today(); }
  paint();
});
addEventListener('storage', () => {                                            // the app is open twice on this device
  if (store.elsewhere()) { readAll(); paint(); }
});
$('version').textContent = `Version ${VERSION}`;
if (navigator.standalone === false) { document.body.classList.add('install'); $('install').hidden = false; }      // iPhone browser: the icon has its own storage, so nothing is typed here
else {
  $('line').value = store.get('cf.draft') || '';
  readAll(); paint();
  navigator.storage?.persist?.().catch(() => {});
}
navigator.serviceWorker?.register('sw.js').catch(() => {});
}
