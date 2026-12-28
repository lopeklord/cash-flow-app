// Reads one short money line ("lunch 10") and works out the amount and where it goes.
// A line-for-line port of fp_parser.py and fp_rules.py from the monthly finance folder, so the
// app and the folder agree. The sorting rules themselves are data: they are loaded, not written here.
const Engine = (() => {
  const LRM = /\u200e/g;
  const NUM = /\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+/y;
  const WORD = /[A-Za-z][A-Za-z0-9]*/y;
  const TIMES = /\s*[xX×]\s*(?=[\d(.])/y;
  const FOREIGN = /[¥￥£€$฿₩]|(?<![A-Za-z])(?:rmb|cny|yuan|renminbi|kuai|gbp|usd|sgd|eur|euros?|thb|baht|idr|rupiah|jpy|yen)(?![A-Za-z])/i;
  const PART_PAID = /\((?=[^()]*\bpaid\b)(?=[^()]*\d)[^()]*\)/i;
  const CURRENCY = /(?<![a-z])(?:rmb|cny|yuan|renminbi|kuai|gbp|usd|sgd|eur|euros?|thb|baht|idr|rupiah|jpy|yen|myr|ringgit|rm(?=\s*[\d.]))(?![a-z])/g;
  const INFLOW = new Set(['Other Cash Inflow', 'Receivables Received', 'Variable Allowance', 'Claimable Work Expenses', 'Investment Withdrawals']);
  const STOP = new Set(['me', 'for', 'and', 'n', 'with', 'the', 'at', 'to', 'from', 'my', 'of', 'x', 'w', 'a', 'in', 'on']);
  const OWED = 'Receivables Owed (New)';

  const at = (re, s, i) => { re.lastIndex = i; return re.exec(s); };
  const squash = s => s.split(/\s+/).filter(Boolean).join(' ');

  // ---- exact arithmetic on fractions, so 10.6*1.06 rounds the way a calculator does
  const gcd = (a, b) => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a || 1n; };
  const frac = (n, d) => { if (d < 0n) { n = -n; d = -d; } const g = gcd(n, d); return { n: n / g, d: d / g }; };
  const num = t => { const [w, f = ''] = String(t).split('.'); return frac(BigInt((w || '0') + f), 10n ** BigInt(f.length)); };
  const add = (a, b) => frac(a.n * b.d + b.n * a.d, a.d * b.d);
  const neg = a => ({ n: -a.n, d: a.d });
  const mul = (a, b) => frac(a.n * b.n, a.d * b.d);
  const cents = a => { const m = a.n < 0n ? -a.n : a.n, c = (m * 200n + a.d) / (2n * a.d); return Number(a.n < 0n ? -c : c); };
  const money = a => cents(a) / 100;

  function calc(expr) {
    const clean = expr.replace(/,/g, ''), toks = clean.match(/\d+(?:\.\d+)?|\.\d+|[-+*/()]/g) || [];
    if (toks.join('') !== clean.replace(/\s+/g, '')) throw new Error('not plain arithmetic');
    let pos = 0;
    const factor = () => {
      const t = toks[pos];
      if (t === undefined) throw new Error('unexpected end');
      if (t === '+' || t === '-') { pos++; const v = factor(); return t === '-' ? neg(v) : v; }
      if (t === '(') { pos++; const v = total(); if (toks[pos] !== ')') throw new Error('missing )'); pos++; return v; }
      if (t === '*' || t === '/' || t === ')') throw new Error('unexpected ' + t);
      pos++; return num(t);
    };
    const term = () => {
      let v = factor();
      while (toks[pos] === '*' || toks[pos] === '/') {
        const op = toks[pos++], r = factor();
        if (op === '/' && r.n === 0n) throw new Error('division by zero');
        v = op === '*' ? mul(v, r) : frac(v.n * r.d, v.d * r.n);
      }
      return v;
    };
    const total = () => {
      let v = term();
      while (toks[pos] === '+' || toks[pos] === '-') { const op = toks[pos++], r = term(); v = add(v, op === '+' ? r : neg(r)); }
      return v;
    };
    const out = total();
    if (pos !== toks.length) throw new Error('left over');
    return out;
  }

  // ---- one line into tokens, then into sums
  function tokens(s) {
    const out = [];
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (/\s/.test(ch)) { i++; continue; }
      const prev = out.length ? out[out.length - 1][0] : null;
      let m;
      if ((prev === 'NUM' || prev === 'RP') && (m = at(TIMES, s, i))) { out.push(['OP', '*']); i += m[0].length; continue; }
      if ((m = at(WORD, s, i))) { out.push(['WORD', m[0]]); i += m[0].length; continue; }
      if ((m = at(NUM, s, i))) {
        const j = i + m[0].length;
        if (j < s.length && /\p{L}/u.test(s[j]) && !at(TIMES, s, j)) { const w = at(/[A-Za-z0-9]+/y, s, i); out.push(w ? ['WORD', w[0]] : ['SEP', '.']); i += w ? w[0].length : 1; continue; }
        if (s[j] === '%') { out.push(['SEP', '%']); i = j + 1; continue; }
        out.push(['NUM', m[0].replace(/,/g, '')]); i = j; continue;
      }
      const kind = { '+': 'OP', '-': 'OP', '*': 'OP', '/': 'OP', '×': 'OP', '(': 'LP', ')': 'RP', '=': 'EQ', '?': 'QM' }[ch] || 'SEP';
      out.push([kind, ch === '×' ? '*' : ch]); i++;
    }
    return out;
  }

  function sums(toks) {
    const groups = [];
    let run = [], before = null;
    const flush = () => { if (run.some(t => t[0] === 'NUM')) groups.push({ toks: run, before }); run = []; };
    for (const t of toks) {
      const [kind] = t;
      if (kind === 'NUM' || kind === 'OP' || kind === 'LP' || kind === 'RP') {
        if (run.length) {
          const last = run[run.length - 1][0];
          if ((last === 'NUM' || last === 'RP') && (kind === 'NUM' || kind === 'LP')) { flush(); before = 'NUM'; }
        }
        run.push(t);
      } else { flush(); before = kind; }
    }
    flush();
    const isOp = (t, s) => t && t[0] === 'OP' && s.includes(t[1]);
    const merged = [];
    for (const g of groups) {
      let t = [...g.toks];
      const joinsNext = isOp(t[t.length - 1], '+');
      while (t.length && t[t.length - 1][0] === 'OP') t.pop();
      while (t.length && isOp(t[0], '*/')) t.shift();
      if (!t.some(x => x[0] === 'NUM')) continue;
      const plus = isOp(t[0], '+');
      if (plus) t = t.slice(1);
      const it = { expr: t.map(x => x[1]).join(''), toks: t, plus, afterQ: g.before === 'QM', joinsNext };
      const prev = merged[merged.length - 1];
      if (prev && prev.joinsNext) { prev.expr += '+' + it.expr; prev.toks = [...prev.toks, ['OP', '+'], ...it.toks]; prev.joinsNext = it.joinsNext; }
      else merged.push(it);
    }
    return merged;
  }

  const isProgress = g => { const t = g.toks; return t.length === 3 && t[0][0] === 'NUM' && t[1][0] === 'OP' && t[1][1] === '/' && t[2][0] === 'NUM' && /^\d+$/.test(t[0][1]) && /^\d+$/.test(t[2][1]) && +t[0][1] > 0 && +t[0][1] <= +t[2][1]; };

  function parseLine(raw, day = null) {
    let text = raw.replace(LRM, '').trim();
    const ln = { text, day, amount: null, expr: null, inflow: false, tags: [], unsure: text.includes('?'), problems: [], foreign: null };
    const fo = text.replace(/(?<![A-Za-z0-9])f[.:]o\.?(?![A-Za-z])/gi, ' for others ');
    if (fo !== text) ln.text = text = squash(fo);
    const four = text.replace(/\bfor\s+(?=\d[\d.,]*\s*$)/gi, 'for others ');
    if (four !== text) ln.text = text = four;
    if (/^my50$/i.test(text)) { ln.amount = 50; ln.unsure = true; return ln; }
    text = text.replace(/(?<![A-Za-z0-9.])(?:RM\s?)?(\d[\d,]*(?:\.\d+)?)[kK](?![A-Za-z0-9])/g, (_, n) => {
      ln.unsure = true;
      const v = mul(num(n.replace(/,/g, '')), num('1000'));
      return v.d === 1n ? v.n.toString() : String(Number(v.n) / Number(v.d));
    });
    text = text.replace(/(?<![A-Za-z0-9])(?:RM|MYR)\s?(?=\.?\d)/gi, '')
      .replace(/(?<=\d)(?=(?:rmb|cny|yuan|kuai|gbp|usd|sgd|eur|euros?|thb|baht|rm|myr)(?![A-Za-z]))/gi, ' ');
    let work = text, times = null;
    for (const m of text.matchAll(/\(([^()]*)\)/g)) {
      const mx = /^\s*[xX]\s*(\d+)\s*$/.exec(m[1]);
      if (mx) { times = +mx[1]; work = work.replace(m[0], () => ' ; '); continue; }
      if (/[A-Za-z]/.test(m[1].replace(/(?<=\d)\s*[xX]\s*(?=\d)/g, ''))) {
        const tag = squash(m[1].toLowerCase().replace(/[^a-z ]/g, ' '));
        if (tag) ln.tags.push(tag);
        work = work.replace(m[0], () => ' ; ');
      }
    }
    const toks = tokens(work), eq = toks.findIndex(t => t[0] === 'EQ');
    const lhs = sums(eq < 0 ? toks : toks.slice(0, eq)), rhs = eq < 0 ? [] : sums(toks.slice(eq + 1));
    const value = g => { try { return calc(g.expr); } catch { ln.problems.push(`cannot work out "${g.expr}"`); return null; } };
    let amounts = [...lhs], progress = null;
    if (lhs.length + rhs.length > 1) for (const g of lhs) {
      if (isProgress(g) && progress === null) { progress = g.expr; amounts = amounts.filter(x => x !== g); }
      else if (isProgress(g) && g.expr === progress) amounts = amounts.filter(x => x !== g);
    }
    let chosen = null;
    if (rhs.length) {
      const stated = value(rhs[0]), worked = amounts.length === 1 ? value(amounts[0]) : null;
      chosen = worked || stated;
      ln.expr = worked ? amounts[0].expr : rhs[0].expr;
      if (worked && stated) {
        const gap = add(worked, neg(stated)), size = gap.n < 0n ? -gap.n : gap.n;
        if (size * 1000n > 11n * gap.d) ln.problems.push(`"${amounts[0].expr}" works out to ${money(worked)}, but the note says ${money(stated)}; using ${money(worked)}`);
      }
    } else if (amounts.length) {
      chosen = value(amounts[0]); ln.expr = amounts[0].expr;
      if (amounts.length > 1) ln.problems.push('several amounts on one line: ' + amounts.map(g => g.expr).join(', '));
    }
    if (!chosen && !ln.problems.length) ln.problems.push('no amount found');
    ln.inflow = [...amounts, ...rhs].some(g => g.plus && !g.afterQ);
    if (times === null && /\beach\b/i.test(text)) {
      const head = text.split(/[\d(=]/)[0];
      const items = head.trim().split(/\s*(?:,|&|\band\b|\bn\b)\s*/).filter(w => w.trim());
      if (items.length >= 2 && head.includes(',')) times = items.length;
    }
    if (times === null && /\b(each|sorang|seorang)\b/i.test(text)) ln.problems.push("says 'each': check the amount covers everyone");
    if (chosen && times) { chosen = mul(chosen, num(String(times))); ln.expr = `(${ln.expr})*${times}`; ln.problems.push(`amount multiplied by ${times} because of "(x${times})"`); }
    const f = FOREIGN.exec(text);
    if (f) { ln.foreign = f[0].toLowerCase(); ln.problems.push(`foreign currency "${f[0]}": give the RM amount`); }
    if (/[-+*/]\s*\d+(?:\.\d+)?\s*%/.test(text)) ln.problems.push('a percentage in the sum: give the final amount');
    if (PART_PAID.test(text)) ln.problems.push('the bracket says somebody paid part of it: check the amount');
    if (chosen) {
      if (chosen.n < 0n) { ln.problems.push('negative amount'); chosen = neg(chosen); }
      ln.amount = money(chosen);
    }
    return ln;
  }

  // ---- a whole month of notes: "1126E", then a block per day that opens with the day number
  const HEADER = /^\d{4}[A-Za-z]$/, DAY = /^(\d{1,2})(?:\s+(\S.*))?$/;
  // openDays: the app also opens a day whose first line has no amount ("2 lunch"), unless a later day shows it was not one
  function parseNotes(text, openDays = false) {
    const rows = text.replace(LRM, '').split(/\r\n|[\r\n\u2028\u2029]/).map(r => r.trim());
    const body = [...rows];
    while (body.length && (!body[0] || HEADER.test(body[0]))) body.shift();
    while (body.length && !body[body.length - 1]) body.pop();
    const hasBlank = body.some(r => !r), lines = [];
    let day = 0, prevBlank = true;
    const startsLater = (i, d) => { for (let j = i + 1; j < rows.length; j++) { const m = !rows[j - 1] && DAY.exec(rows[j]); if (m && +m[1] >= 1 && +m[1] <= 31 && (m[2] === undefined || parseLine(m[2]).amount !== null)) return +m[1] > d; } return true; };
    for (const [i, s] of rows.entries()) {
      if (!s) { prevBlank = true; continue; }
      if (day === 0 && !lines.length && HEADER.test(s)) { prevBlank = true; continue; }
      const m = DAY.exec(s), d = m ? +m[1] : 0;
      let opened = false;
      if (m && d >= 1 && d <= 31 && d > day && (prevBlank || !hasBlank)) {
        if (m[2] === undefined) { day = d; prevBlank = false; continue; }
        const cand = parseLine(m[2], d);
        if (cand.amount !== null || (openDays && prevBlank && (hasBlank || day === 0) && /[A-Za-z]/.test(m[2]) && startsLater(i, d))) { day = d; opened = true; lines.push(cand); }
      }
      if (!opened) {
        const ln = parseLine(s, day || null);
        if (day === 0) ln.problems.push('line appears before any day number');
        else if (m && prevBlank && hasBlank && d > day && d <= 31) ln.problems.push('starts a block but does not look like a day line');
        else if (m && !prevBlank && hasBlank && d > day && d <= 31 && m[2] && /^[A-Za-z]/.test(m[2]) && parseLine(m[2], day).amount !== null)
          ln.problems.unshift(`looks like the start of day ${d}, but there is no empty line above it`);
        lines.push(ln);
      }
      prevBlank = HEADER.test(s);
    }
    return lines;
  }

  // ---- words
  const norm = text => (text.toLowerCase().replace(/\(added.*?\)/g, ' ').replace(CURRENCY, ' ').match(/[a-z]+[0-9]*/g) || []).join(' ');
  const has = (text, term) => (' ' + text + ' ').includes(' ' + term + ' ');
  function oneEdit(a, b) {
    if (a === b || Math.abs(a.length - b.length) > 1) return false;
    if (a.length === b.length) {
      const d = [...a].map((c, i) => c !== b[i] ? i : -1).filter(i => i >= 0);
      return d.length === 1 || (d.length === 2 && d[1] === d[0] + 1 && a[d[0]] === b[d[1]] && a[d[1]] === b[d[0]]);
    }
    if (a.length > b.length) [a, b] = [b, a];
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    return a.slice(i) === b.slice(i + 1);
  }

  // pack: { rules, tags, typos, categories, history: [[words, 'in'|'out', 'YYYY-MM', category], ...] }
  class Sorter {
    // folder: judge typos the way the connected finance folder does, which also knows the words in its 'book to' marks
    constructor(pack, folder = false) {
      this.pack = pack;
      this.rules = pack.rules;
      this.typos = pack.typos || {};
      this.groups = pack.categories;
      this.labels = new Set(Object.values(pack.categories).flat());
      this.rows = new Set(Object.entries(pack.categories).flatMap(([g, l]) => g === 'income' ? l.filter(c => c === 'Variable Allowance') : l));
      this.tags = { ...(folder ? Object.fromEntries([...this.rows].map(c => ['book to ' + plainLabel(c), c])) : {}), ...pack.tags };
      this.ruleWords = new Set(STOP);
      for (const r of this.rules) for (const k of ['all', 'any', 'and_any', 'none', 'exact'])
        for (const term of [r.match[k] || []].flat()) term.split(' ').forEach(w => this.ruleWords.add(w));
      for (const t of Object.keys(this.tags)) if (folder || !t.startsWith('book to ')) t.split(' ').forEach(w => this.ruleWords.add(w));
      this.history = new Map();
      this.firstSeen = new Map();
      for (const [key, sign, month, cat] of pack.history || []) this.learn(key, sign, month, cat);
      this.hints = {};
      for (const [g, labels] of Object.entries(pack.categories)) for (const lab of labels)
        if ((g !== 'income' || lab === 'Variable Allowance') && lab !== 'Shopping') this.hints[plainLabel(lab)] = lab;
    }
    learn(key, sign, month, cat) {
      const id = sign + ' ' + key;
      if (!this.history.has(id)) this.history.set(id, []);
      this.history.get(id).push([month, cat]);
      for (const w of key.split(' ')) if (month < (this.firstSeen.get(w) || '9999-99')) this.firstSeen.set(w, month);
    }
    words(raw) { return norm(raw).split(' ').filter(Boolean).map(w => Object.hasOwn(this.typos, w) ? this.typos[w] : w).join(' '); }
    known(w, before) { return this.ruleWords.has(w) || (this.firstSeen.has(w) && (!before || this.firstSeen.get(w) < before)); }
    guess(text, before) {
      const guesses = [];
      const out = text.split(' ').filter(Boolean).map(w => {
        if (w.length < 5 || this.known(w, before)) return w;
        const near = [...this.ruleWords].filter(t => t.length >= 5 && t[0] === w[0] && oneEdit(w, t));
        if (near.length !== 1) return w;
        guesses.push([w, near[0]]);
        return near[0];
      });
      return [out.join(' '), guesses];
    }
    matching(text, sign, amount, month) {
      return this.rules.filter(r => {
        const m = r.match;
        if ((r.valid_from || '0000-00') > month || (r.valid_to || '9999-99') < month) return false;
        if (r.sign && r.sign !== sign && !r.inflow) return false;
        if (r.amount_eq !== undefined && (amount === null || Math.abs(amount - r.amount_eq) > 0.005)) return false;
        if (r.amount_lt !== undefined && (amount === null || amount >= r.amount_lt)) return false;
        if (m.exact !== undefined && text !== m.exact) return false;
        if (m.all && !m.all.every(x => has(text, x))) return false;
        if (m.any && !m.any.some(x => has(text, x))) return false;
        if (m.and_any && !m.and_any.some(x => has(text, x))) return false;
        return !(m.none && m.none.some(x => has(text, x)));
      });
    }
    fromRules(rules, sign) {
      const top = Math.max(...rules.map(r => r.priority)), best = rules.filter(r => r.priority === top);
      const outcomes = [...new Set(best.map(r => r.category || 'NOT_BOOKED'))].sort();
      if (outcomes.length > 1) return place(null, 'unmapped', { why: 'disagree', options: outcomes.filter(c => c !== 'NOT_BOOKED'), inflow: sign === 'inflow' });
      const r = best[0], inflow = sign === 'inflow' || !!r.inflow || (INFLOW.has(r.category) && r.sign === 'inflow');
      if (r.status === 'not_booked') return place(null, 'high', { source: 'rule', rule: r, status: 'not_booked', inflow });
      const conf = r.confidence || 'high';
      return place(r.category, conf, { source: 'rule', rule: r, inflow, why: conf !== 'high' ? 'confirm' : null });
    }
    // where the words alone would go
    wordsOnly(line, text, month, opt) {
      const sign = line.inflow ? 'inflow' : 'outflow', inflow = line.inflow;
      for (const tag of line.tags) {
        if (Object.hasOwn(this.tags, tag)) return place(this.tags[tag], 'high', { source: 'tag', inflow });
        const label = this.hints[tag.trim().replace(/^(?:go to|goto|to|put in|book to)\s+/, '')];
        if (label) {
          const strong = text ? this.matching(text, sign, line.amount, month).filter(r => r.priority >= 90) : [];
          if (strong.length) {
            const p = this.fromRules(strong, sign);
            if (p.category && p.category !== label) return { ...p, confidence: 'medium', why: 'bracket', options: [label] };
          }
          return place(label, 'medium', { source: 'tag', why: 'bracket', inflow });
        }
      }
      if (!text) return line.unsure ? place('Unknown', 'medium', { source: 'rule', inflow }) : place(null, 'unmapped', { why: 'nowords', inflow });
      const rules = this.matching(text, sign, line.amount, month);
      const exact = rules.filter(r => r.amount_eq !== undefined || r.amount_lt !== undefined);
      if (exact.length) return this.fromRules(exact, sign);
      if (rules.length) {
        const top = this.fromRules(rules, sign);
        if (top.rule?.always_ask) return { ...top, confidence: 'medium', why: 'always' };
      }
      if (opt.history !== false) {
        const past = (this.history.get((inflow ? 'in ' : 'out ') + text) || []).filter(([m]) => (!opt.before || m < opt.before) && (!opt.upto || m <= opt.upto));
        if (past.length) {
          const latest = past.map(p => p[0]).sort().pop(), cats = [...new Set(past.filter(p => p[0] === latest).map(p => p[1]))];
          if (cats.length === 1) {
            const newer = rules.filter(r => (r.valid_from || '0000-00') > latest);
            if (newer.length) { const top = this.fromRules(rules, sign); if (newer.includes(top.rule) && top.category !== cats[0]) return top; }
            return place(cats[0], 'high', { source: 'history', inflow });
          }
        }
      }
      if (rules.length) {
        const p = this.fromRules(rules, sign);
        if (p.rule?.unknown_words === 'review' && p.confidence === 'high') {
          const strangers = text.split(' ').filter(w => w.length > 1 && !/^x\d+$/.test(w) && !this.known(w, opt.before));
          if (strangers.length) return { ...p, confidence: 'medium', why: 'stranger', strangers };
        }
        return p;
      }
      return place(null, 'unmapped', { why: 'new', inflow });
    }
    classify(line, month, opt = {}) {
      const [text, guesses] = this.guess(this.words(line.text), opt.before);
      let p = this.wordsOnly(line, text, month, opt);
      if (line.inflow && p.status === 'booked' && p.confidence === 'high' && p.category && !INFLOW.has(p.category)) {
        const row = p.category;
        p = { ...p, confidence: 'medium', why: 'moneyin', row };
        if (!/\d.*\+/.test(line.text)) { p.category = this.groups.investments.includes(row) ? 'Investment Withdrawals' : 'Other Cash Inflow'; p.inflow = true; }
      }
      p.wordsConfidence = p.confidence;
      p.guesses = p.category ? guesses : [];
      if (line.amount === null && p.status === 'booked') p.confidence = p.category === null ? 'unmapped' : 'medium';
      if ((p.guesses.length || line.unsure || line.problems.length) && p.confidence === 'high') p.confidence = 'medium';
      p.text = text;
      return p;
    }
    // categories of past lines that share words with this one, closest first
    similar(raw, inflow, k = 3) {
      const own = t => new Set(t.split(' ').filter(w => w.length > 1 && !STOP.has(w)));
      const words = own(this.words(raw)), score = new Map();
      if (!words.size) return [];
      for (const [id, hits] of this.history) {
        const [sign, ...rest] = id.split(' ');
        if ((sign === 'in') !== inflow) continue;
        const other = own(rest.join(' ')), common = [...words].filter(w => other.has(w)).length;
        if (!common) continue;
        const cat = [...hits].sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1).pop()[1];
        score.set(cat, Math.max(score.get(cat) || 0, common / (words.size + other.size - common)));
      }
      return [...score].sort((a, b) => b[1] - a[1]).slice(0, k).map(x => x[0]);
    }
  }
  const place = (category, confidence, more) => ({ category, confidence, source: null, rule: null, status: 'booked', why: null, inflow: false, ...more });
  const plainLabel = lab => squash(lab.toLowerCase().replace(/[^a-z ]/g, ' '));

  // ---- a line as the app shows it: the note, plus whatever was settled by hand
  // e = { d: '2026-12-26', t: 'lunch 10', c?: category, n?: 1 (not counted), a?: ringgit amount, r?: ringgit per foreign unit }
  const MOST = 1e9;                                                             // more than this is a slip of the finger
  const dec = r => { const s = String(r); return /e/i.test(s) ? Number(r).toFixed(15).replace(/0+$/, '') : s; };       // 3e-7 as 0.0000003
  // what the finance folder would book without a word, but should be asked about
  function doubts(line) {
    const out = [], t = line.text, eq = t.indexOf('=');
    if (/%/.test(t) && !line.problems.some(p => p.includes('percentage')) && (/%.*(?<![a-z])(?:off|less|disc|discount|diskaun)(?![a-z])/i.test(t) || /\d(?!\d*\.?\d*\s*%).*\d\s*%/.test(t))) out.push('a percentage on the line: give the final amount');
    if (eq > 0 && line.amount !== null && !line.problems.length) {
      const left = sums(tokens(t.slice(0, eq).replace(/\([^()]*[A-Za-z][^()]*\)/g, ' ; '))).filter(g => !isProgress(g));
      if (left.length > 1) { let all = null; try { all = money(calc(left.map(g => g.expr).join('+'))); } catch {} if (all === null || Math.abs(all - line.amount) > 0.011) out.push('several amounts before the total'); }
    }
    return out;
  }
  function look(e, sorter) {
    const month = e.d.slice(0, 7), line = parseLine(e.t, +e.d.slice(8));
    if (line.amount !== null && !(line.amount < MOST)) { line.amount = null; line.expr = null; line.problems.push('no amount found'); }
    line.problems.push(...doubts(line));
    const p = sorter ? sorter.classify(line, month, { upto: month }) : place(null, 'unmapped', { why: 'loading', guesses: [], text: norm(line.text) });
    const v = { line, p, category: p.category, counted: p.status === 'booked', amount: line.amount, placeOpen: false, amountOpen: false };
    const chosen = e.c !== undefined && (!sorter || sorter.rows.has(e.c));       // a row the workbook doesn't have is asked about again
    if (chosen) { v.category = e.c; v.counted = true; }
    if (e.n) { v.category = null; v.counted = false; }
    const settled = chosen || !!e.n;
    if (e.a !== undefined) v.amount = e.a;
    else if (e.r !== undefined && line.expr && line.foreign) { try { v.amount = Math.abs(money(mul(calc(line.expr), num(dec(e.r))))); } catch { v.amount = null; } }
    if (v.amount !== null && !(v.amount < MOST)) v.amount = null;
    v.amountOpen = v.counted && (v.amount === null || (e.a === undefined && !(e.r !== undefined && line.foreign && line.problems.length === 1) && line.problems.length > 0));
    v.placeOpen = !settled && v.counted && (p.wordsConfidence !== 'high' && p.confidence !== 'high' || p.guesses.length > 0 || line.unsure);
    v.open = v.placeOpen || v.amountOpen;
    v.inflow = INFLOW.has(v.category) || (!v.category && line.inflow);
    return v;
  }

  // tidy what was typed before it is kept: no hidden marks, no line breaks, and '.5lunch' and '1000yen' get their space
  const HIDDEN = /[\u200b\u200e\u200f\u2060\ufeff]/g;
  const clean = t => squash(t.replace(HIDDEN, '').replace(/(^|[^\d])(\.\d+)(?=[A-Za-z])/g, '$1$2 ').replace(/(?<=\d)(?=(?:renminbi|idr|rupiah|jpy|yen)(?![A-Za-z]))/gi, ' '));

  // ---- the month as notes for the finance folder
  const fix = n => String(Math.round(n * 100) / 100);
  const plainWords = text => norm(text).split(' ').filter(w => w && !['each', 'sorang', 'seorang'].includes(w)).join(' ') || 'line';
  function writeLine(e, v, plain) {
    if (v.open) { const t = /^\d{1,2}$/.test(e.t.trim()) ? `RM${e.t.trim()}` : e.t; return [t, `${t} ?`, `• ${t}`, `• ${t} ?`]; }   // '?' has the folder ask, '•' keeps a leading number from reading as a day
    const mark = v.counted ? `(book to ${plainLabel(v.category)})` : '(exclude from cash flow)', words = plainWords(v.line.text);
    const out = [e.t, `${e.t} ${mark}`];
    if (e.r !== undefined && v.line.expr) { const sum = /^[\d.]+$/.test(v.line.expr) ? v.line.expr : `(${v.line.expr})`; out.push(`${words} ${sum}*${dec(e.r)}`, `${words} ${sum}*${dec(e.r)} ${mark}`); }
    out.push(`${words} ${fix(v.amount ?? 0)} ${mark}`, `${v.counted ? 'line' : 'not counted'} ${fix(v.amount ?? 0)} ${mark}`);
    return plain ? out.slice(plain) : out;
  }
  const agrees = (line, p, v) => (v.counted ? p.confidence === 'high' && p.status === 'booked' && p.category === v.category && line.amount !== null && Math.abs(line.amount - v.amount) < 0.005 : p.status === 'not_booked');
  // a line that is still open has to be asked about in the folder too, never booked quietly
  const asked = p => p.confidence !== 'high' && p.status === 'booked';
  // base: a Sorter with the folder's own rules only, so a line the app learned to place by itself still gets its mark
  function exportMonth(entries, month, sorter, base) {
    const items = entries.map(e => ({ e, v: look(e, sorter) })).sort((a, b) => a.e.d < b.e.d ? -1 : a.e.d > b.e.d ? 1 : (a.e.o || 0) - (b.e.o || 0));
    for (const it of items) {
      it.options = writeLine(it.e, it.v);
      it.at = it.options.findIndex(t => { const ln = parseLine(t, 1), p = base.classify(ln, month); return it.v.open ? asked(p) : agrees(ln, p, it.v); });
      if (it.at < 0) it.at = it.options.length - 1;
    }
    const head = month.slice(5) + month.slice(2, 4) + 'E';
    const build = () => {
      const days = new Map();
      for (const it of items) { const d = +it.e.d.slice(8); if (!days.has(d)) days.set(d, []); days.get(d).push(it.options[it.at].trim()); }
      return head + '\n\n' + [...days].map(([d, ls]) => [d, ...ls].join('\n')).join('\n\n') + '\n';
    };
    // read the finished text back the way the folder will, and reword any line that comes out differently
    let text, bad;
    for (let round = 0; round < 8; round++) {
      text = build();
      const back = parseNotes(text);
      bad = back.length === items.length ? items.filter((it, i) => {
        const ln = back[i];
        if (ln.day !== +it.e.d.slice(8)) return true;
        const p = base.classify(ln, month);
        return it.v.open ? !asked(p) : !agrees(ln, p, it.v);
      }) : items;
      const next = bad.filter(it => it.at < it.options.length - 1);
      if (!next.length) break;
      next.forEach(it => it.at++);
    }
    return { text, lines: items.length, open: items.filter(it => it.v.open).length, bad: bad.length };
  }

  return { parseLine, parseNotes, norm, Sorter, look, exportMonth, plainLabel, plainWords, calc, money, clean, dec, HIDDEN, num, INFLOW, OWED };
})();
if (typeof module !== 'undefined') module.exports = Engine;
