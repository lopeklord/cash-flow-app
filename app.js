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
const parseMoney = s => { const t = s.replace(/,/g, '').replace(/^\s*RM\s*/i, '').trim(); if (!t) return null; try { const v = Engine.money(Engine.calc(t)); return v >= 0 ? v : NaN; } catch { return NaN; } };

const VERSION = '1.2';
const LEFT_OUT = '-';
let view = 'lines', month = today().slice(0, 7), day = null, dayPickedAt = 0;   // day null: today
let base = null, sorter = null, problem = '';
let lastAdded = null, sheetId = null, splitting = false, touched = {};

// ---------------------------------------------------------------- keeping things on this device
// cf.lines.2026-12 { id: line }, cf.rules, cf.learned { path: answer }, cf.rates { yuan: 0.6 }, cf.sent { month: { at, mark } }, cf.backup { at }
const store = {
  get(k) {
    let raw = null;
    try { raw = localStorage.getItem(k); return raw === null ? null : JSON.parse(raw); }
    catch { try { if (raw !== null) localStorage.setItem(`${k}.unreadable`, raw); } catch {} return null; }       // never overwrite what could not be read
  },
  set(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; }
    catch { problem = 'This device would not save that. Free some space, then save a backup before you close the app.'; return false; }
  },
  keys() { try { return Object.keys(localStorage); } catch { return []; } },
};
const months = new Map();                                                      // month -> Map of id -> line, read once
const linesOf = m => { if (!months.has(m)) months.set(m, new Map(Object.entries(store.get(`cf.lines.${m}`) || {}))); return months.get(m); };
const savedMonths = () => [...new Set([...store.keys().map(k => /^cf\.lines\.(\d{4}-\d{2})$/.exec(k)?.[1]).filter(Boolean), ...months.keys()])].sort();
let pack = store.get('cf.rules'), rates = store.get('cf.rates') || {}, sent = store.get('cf.sent') || {};
let learned = new Map(Object.entries(store.get('cf.learned') || {}));
const pathOf = (id, e) => `${e.d.slice(0, 7)}/${id}`;

function current(path) {
  if (path.startsWith('learned/')) return learned.get(path) || null;
  return linesOf(path.slice(0, 7)).get(path.slice(8)) || null;
}
function put(ops) {                                                            // [[path, document | null]]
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
  if (!pack) return;
  base ||= new Engine.Sorter(pack);
  sorter = new Engine.Sorter(pack);
  for (const x of learned.values()) {
    const id = `${x.s} ${x.k}`, kept = (sorter.history.get(id) || []).filter(([m]) => m < x.m);        // what was taught here wins over an older placement
    sorter.history.set(id, kept); sorter.learn(x.k, x.s, x.m, x.c);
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
const learnPath = (sign, key) => `learned/${sign}.${key.replace(/ /g, '_')}`;

// Is this answer about the words (keep it for next time) or about this one line?
function worthKeeping(v, cat) {
  if (!sorter || !cat || cat === 'Unknown' || cat === Engine.OWED || !keyOf(v)) return false;
  const p = v.p, known = learned.get(learnPath(Engine.INFLOW.has(cat) ? 'in' : 'out', keyOf(v)));
  if (known) return known.c !== cat;
  if (p.rule?.always_ask) return false;
  if (p.category === null) return true;
  if (p.category === cat) return p.source === 'rule' && p.wordsConfidence !== 'high';
  return p.wordsConfidence !== 'high';
}
function lesson(v, cat, date) {
  const s = Engine.INFLOW.has(cat) ? 'in' : 'out', k = keyOf(v);
  return [learnPath(s, k), { k, s, m: date.slice(0, 7), c: cat }];
}
const bare = v => Engine.plainWords(v.line.text);

function settle(id, how) {
  const { e, v } = find(id), next = { ...e };
  if (how.n) { next.n = 1; delete next.c; } else if (how.c) { next.c = how.c; delete next.n; }
  if (how.a !== undefined) next.a = how.a;
  if (how.r !== undefined) next.r = how.r;
  const ops = [[pathOf(id, e), next]];
  let words = how.n ? 'Left out of the count' : how.c ? `Goes to ${how.c}` : 'Amount settled';
  if (how.c && worthKeeping(v, how.c)) { ops.push(lesson(v, how.c, e.d)); words = `“${bare(v)}” goes to ${how.c} from now on`; }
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
    if (p.rule?.ask && (p.why === 'always' || p.why === 'confirm')) { q = p.rule.ask; p.rule.chips.forEach(([t, c]) => add(t, c ? { c } : { n: 1 })); }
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
      if (rate && v.line.problems.length === 1) add(`RM ${rm(Engine.look({ ...e, r: rate }, sorter).amount)}, at ${rate}`, { r: rate });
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
function paint() {
  const all = entries(), open = all.filter(x => x.v.open), now = today().slice(0, 7);
  $('title').textContent = monthName(month) + (month.slice(0, 4) === now.slice(0, 4) ? '' : ' ' + month.slice(0, 4));
  $('next').disabled = month >= shiftMonth(now, 1);
  $('tabLines').setAttribute('aria-pressed', view === 'lines'); $('tabMonth').setAttribute('aria-pressed', view === 'month');
  $('lines').hidden = view !== 'lines'; $('month').hidden = view !== 'month';
  paintDay(); paintPreview(); paintStatus();

  $('setup').hidden = !!sorter; $('ask').hidden = !open.length || !sorter;
  if (sorter) {
    $('askTitle').textContent = open.length === 1 ? '1 line needs an answer' : `${open.length} lines need an answer` + (open.length > 3 ? ', 3 at a time' : '');
    // lines with the same words are asked about once, because the answer places them all
    const cards = [], alike = new Map();
    for (const x of [...open].sort((a, b) => (b.e.o || 0) - (a.e.o || 0))) {
      const k = x.v.placeOpen && !x.v.amountOpen && worthKeeping(x.v, x.v.p.category || 'any') ? `${x.v.line.inflow} ${keyOf(x.v)}` : null;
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
function openSheet(id, amount) {
  const x = find(id); if (!x) return;
  sheetId = id; splitting = false; touched = {};
  $('sText').value = x.e.t; $('sDay').value = x.e.d; $('sRate').value = x.e.r ?? ''; $('sheetNote').textContent = '';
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
  const r = parseFloat($('sRate').value); if (r > 0 && Engine.parseLine(t).foreign) auto.r = r;
  return { old, same, auto, v: Engine.look(auto, sorter) };
}
function sheetFill(cat) {
  const { old, same, auto, v } = sheetLine();
  const chosen = cat ?? $('sCat').value;
  $('sCat').innerHTML = options(v.placeOpen ? (v.category ? `${v.category}?` : 'Choose a row') : v.counted ? `${v.category} (sorted for you)` : 'Not counted (sorted for you)', chosen);
  $('rateBox').hidden = !v.line.foreign;
  if (v.line.foreign) {
    $('rateLabel').textContent = `Ringgit for 1 ${unit(v.line.foreign)}`;
    if (!touched.rate && !auto.r && rates[unit(v.line.foreign)] && !$('sRate').value) { $('sRate').value = rates[unit(v.line.foreign)]; return sheetFill(chosen); }
  }
  if (!touched.amount) $('sAmount').value = same && old.a !== undefined ? old.a.toFixed(2) : v.amount === null || (v.line.foreign && !auto.r) ? '' : v.amount.toFixed(2);
  const keep = chosen && chosen !== LEFT_OUT && !splitting && keyOf(v);
  $('keepBox').hidden = !keep;
  if (keep) { $('keepText').textContent = `Always put “${bare(v)}” in ${chosen}`; if (!touched.keep) $('sKeep').checked = chosen !== old.c && worthKeeping(v, chosen); }
  $('splitBox').hidden = !splitting; $('sSplit').hidden = splitting;
  if (splitting) { const a = parseMoney($('sAmount').value), b = parseMoney($('pAmount').value); $('splitNote').textContent = a && b && b < a ? `The first part becomes RM ${rm(a - b)}.` : 'The first part is what is left of the amount above.'; }
}
$('sText').oninput = () => { delete touched.amount; sheetFill(touched.cat ? undefined : ''); };
$('sCat').onchange = () => { touched.cat = 1; sheetFill(); };
$('sRate').oninput = () => { touched.rate = 1; delete touched.amount; sheetFill(); };
$('sAmount').oninput = () => { touched.amount = 1; sheetFill(); };
$('pAmount').oninput = () => sheetFill();
$('sKeep').onchange = () => { touched.keep = 1; };
$('sSplit').onclick = () => { splitting = true; sheetFill(); $('pAmount').focus(); };
$('sCancel').onclick = () => $('sheet').close();
$('sheet').onclose = () => { sheetId = null; };
$('sDelete').onclick = () => { const x = find(sheetId); $('sheet').close(); if (x) change([[pathOf(x.id, x.e), null]], `Deleted “${x.e.t}”`); };
$('form').onsubmit = ev => {
  ev.preventDefault();
  const x = find(sheetId), stop = t => { $('sheetNote').textContent = t; };
  if (!x) { $('sheet').close(); return; }
  const { old, auto, v } = sheetLine(), cat = $('sCat').value, typed = parseMoney($('sAmount').value);
  if (!auto.t) return stop('The line is empty. Delete it if you don’t need it.');
  if (Number.isNaN(typed)) return stop('Type the amount as a number, like 12.50.');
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
const say = t => { $('copyNote').dataset.done = 1; $('copyNote').textContent = t; };
$('copy').onclick = () => {
  const x = monthText(), m = month, tail = x.open ? ` ${x.open} still open, so Claude Code will ask.` : '';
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
  const m = month; if (await hand(`${m}.txt`, monthText().text, 'text/plain')) { markSent(m); paint(); say(`Sent as ${m}.txt. In Claude Code, type /month ${monthName(m)} and say where the file is.`); }
};
$('seen').ontoggle = () => { if ($('seen').open && sorter) $('copied').value = monthText().text; };

// ---------------------------------------------------------------- backup, and bringing a backup or the sorting rules in
$('backup').onclick = async () => {
  const at = Date.now(), all = { app: 'cash-flow', v: 1, saved: today(), rules: pack, learned: Object.fromEntries(learned), rates, sent, months: Object.fromEntries(savedMonths().map(m => [m, Object.fromEntries(linesOf(m))])) };
  if (!await hand(`Cash flow backup ${today()}.json`, JSON.stringify(all), 'application/json')) return;
  const b = store.get('cf.backup') || {}; store.set('cf.backup', { at: today(), since: b.since > at ? b.since : 0 }); paint();
};
const plain = x => x && typeof x === 'object' && !Array.isArray(x);
function goodLine(e) {
  if (!plain(e) || !/^\d{4}-(0[1-9]|1[0-2])-\d{2}$/.test(e.d) || iso(dateOf(e.d)) !== e.d || typeof e.t !== 'string' || !Engine.clean(e.t)) return null;
  const out = { d: e.d, t: Engine.clean(e.t).slice(0, 400), o: Number.isFinite(e.o) ? e.o : 0 };
  if (typeof e.c === 'string') out.c = e.c; else if (e.n) out.n = 1;
  if (Number.isFinite(e.a) && e.a >= 0) out.a = e.a;
  if (Number.isFinite(e.r) && e.r > 0) out.r = e.r;
  return out;
}
function bringIn(text) {
  let x; try { x = JSON.parse(text); } catch { return 'That file isn’t a backup or a rules file from this app.'; }
  if (!plain(x) || x.app !== 'cash-flow') return 'That file isn’t a backup or a rules file from this app.';
  const told = [];
  if (x.rules) {
    try { const s = new Engine.Sorter(x.rules); s.classify(Engine.parseLine('lunch 10'), '2026-01'); s.similar('lunch', false); } catch { return 'The sorting rules in that file can’t be read, so nothing was changed.'; }
    if (!store.set('cf.rules', x.rules)) return problem;
    pack = x.rules; base = null; told.push('sorting rules loaded');
  }
  if (plain(x.learned)) { for (const [p, v] of Object.entries(x.learned)) if (/^learned\/(in|out)\./.test(p) && plain(v) && typeof v.k === 'string' && typeof v.c === 'string' && /^\d{4}-\d{2}$/.test(v.m) && !learned.has(p)) learned.set(p, { k: v.k, s: v.s === 'in' ? 'in' : 'out', m: v.m, c: v.c }); store.set('cf.learned', Object.fromEntries(learned)); }
  if (plain(x.rates)) { for (const [k, r] of Object.entries(x.rates)) if (r > 0 && !rates[k]) rates[k] = +r; store.set('cf.rates', rates); }
  if (plain(x.sent)) { for (const [m, v] of Object.entries(x.sent)) if (/^\d{4}-\d{2}$/.test(m) && plain(v) && /^\d{4}-\d{2}-\d{2}$/.test(v.at) && !sent[m]) sent[m] = { at: v.at, mark: String(v.mark) }; store.set('cf.sent', sent); }
  buildSorter();
  const ops = [];
  if (plain(x.months)) for (const lines of Object.values(x.months)) if (plain(lines)) for (const [id, raw] of Object.entries(lines)) {
    const e = goodLine(raw);
    if (e && /^[\w-]{1,60}$/.test(id) && !current(pathOf(id, e))) ops.push([pathOf(id, e), e]);
  }
  if (ops.length) { put(ops); told.push(`${ops.length} ${ops.length === 1 ? 'line' : 'lines'} added`); }
  else if (plain(x.months) && Object.keys(x.months).length) told.push('its lines are here already');
  if (!told.length) told.push('there was nothing new in it');
  paint();
  const t = told.join(', '); return t[0].toUpperCase() + t.slice(1);
}
for (const id of ['rulesFile', 'restore']) $(id).onchange = async ev => {
  const f = ev.target.files[0]; ev.target.value = '';
  if (f) toast(bringIn(await f.text()));
};

function readPaste() {
  const text = $('paste').value, head = /^\s*(\d{2})(\d{2})[A-Za-z]\s*(?:[\r\n]|$)/.exec(text);
  const m = head && +head[1] >= 1 && +head[1] <= 12 ? `20${head[2]}-${head[1]}` : month, last = +shift(shiftMonth(m, 1) + '-01', -1).slice(8);
  const lines = text.trim() ? Engine.parseNotes(text) : [];
  return { m, good: lines.filter(l => l.day && l.day <= last), lost: lines.filter(l => !l.day || l.day > last) };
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
  go(m);
  const started = Date.now(), have = new Map(), ops = []; let skipped = 0;
  for (const { e } of entries()) have.set(e.d + e.t, (have.get(e.d + e.t) || 0) + 1);
  good.forEach((l, i) => {
    const e = { d: `${m}-${String(l.day).padStart(2, '0')}`, t: Engine.clean(l.text), o: started + i }, k = e.d + e.t, n = have.get(k) || 0;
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
  if (day && Date.now() - dayPickedAt > 30 * 60000) day = null;                // back after a while: today again
  if (shownDay !== today()) { if (month === shownDay.slice(0, 7)) month = today().slice(0, 7); shownDay = today(); }
  paint();
});
addEventListener('storage', () => {                                            // the app is open twice on this device
  months.clear(); pack = store.get('cf.rules'); base = null; learned = new Map(Object.entries(store.get('cf.learned') || {}));
  rates = store.get('cf.rates') || {}; sent = store.get('cf.sent') || {}; buildSorter(); paint();
});
$('version').textContent = `Version ${VERSION}`;
if (navigator.standalone === false) { document.body.classList.add('install'); $('install').hidden = false; }      // iPhone browser: the icon has its own storage, so nothing is typed here
else {
  $('line').value = store.get('cf.draft') || '';
  buildSorter(); paint();
  navigator.storage?.persist?.().catch(() => {});
}
navigator.serviceWorker?.register('sw.js').catch(() => {});
}
