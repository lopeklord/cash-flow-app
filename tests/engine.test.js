// node tests/engine.test.js   (no installs needed)
const assert = require('assert'), fs = require('fs'), E = require('../engine.js');
const pack = JSON.parse(fs.readFileSync(__dirname + '/sample-rules.json')).rules, S = new E.Sorter(pack);
const see = (t, extra) => { const v = E.look({ d: '2026-12-26', t, ...extra }, S); return [v.category, v.amount, v.open]; };
const same = (a, b) => assert.deepStrictEqual(a, b);
same(see('lunch 10'), ['Food', 10, false]);
same(see('toll 2.5+3'), ['Toll', 5.5, false]);
same(see('dinner (10+5)*1.06 = 15.9'), ['Food', 15.9, false]);
same(see('groceries 1,250.50'), ['Groceries', 1250.5, false]);
same(see('fuel 0.1+0.2'), ['Fuel', 0.3, false]);
same(see('lunch zubaidah 5'), ['Food', 5, true]);
same(see('clinic 85'), ['Medical', 85, true]);
same(see('kayak 40'), [null, 40, true]);
same(see('shares +500'), ['Investment Withdrawals', 500, true]);
same(see('lunch 45 yuan', { r: 0.6 }), ['Food', 27, false]);
same(see('wallet 300'), [null, 300, false]);
// a copied month reads back exactly as it was settled
const es = [{ t: 'lunch 10' }, { t: 'kayak 40', c: 'Holiday' }, { t: 'lunch 45 yuan', r: 0.6 }, { t: 'dinner 80', c: 'Gifts' }, { t: 'bus 3 5', c: 'Transport', a: 8 }, { t: '12 lunch 10', a: 10 }, { t: 'rent 900', n: 1 }].map((e, i) => ({ d: `2026-12-${10 + (i >> 1)}`, o: i, ...e }));
const out = E.exportMonth(es, '2026-12', S, S), back = E.parseNotes(out.text);
same([out.lines, out.open, out.bad, back.length], [7, 0, 0, 7]);
back.forEach((ln, i) => { const p = S.classify(ln, '2026-12'), v = E.look(es[i], S); same([ln.day, v.counted ? p.category : null, v.counted ? ln.amount : null], [+es[i].d.slice(8), v.counted ? v.category : null, v.counted ? v.amount : null]); });
console.log('all good');
