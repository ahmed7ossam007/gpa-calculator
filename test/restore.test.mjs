// اختبارات الاستعادة والبيانات المحفوظة: مفتاح جدول غريب أو نسخة مش من
// الحاسبة مايوقفوش الصفحة، والتقدير اللاتيني مايتقلبش في النص العربي.
// التشغيل: node test/restore.test.mjs
//
// بنشغّل سكريبت الصفحة نفسه جوه DOM مصغّر، عشان نختبر load/applyData الحقيقية
// مش نسخة منها.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'index.html'), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/);
if (!script) {
  console.error('مفيش سكريبت في index.html');
  process.exit(1);
}

/* ---------- DOM مصغّر: قد ما الصفحة بتحتاج بالظبط ---------- */

function makeNode(tag) {
  const node = {
    tagName: String(tag).toUpperCase(),
    children: [],
    attrs: {},
    style: {},
    listeners: {},
    isConnected: true,
    selected: false,
    checked: false,
    disabled: false,
    value: '',
    files: null,
    width: 0,
    height: 0,
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k]; },
    appendChild(c) { this.children.push(c); return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); return c; },
    addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); },
    removeEventListener() {},
    focus() {},
    blur() {},
    click() {},
    setSelectionRange() {},
    getContext() { return null; },
    toBlob() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
    scrollIntoView() {},
    classList: { add() {}, remove() {}, toggle() {} }
  };
  Object.defineProperty(node, 'textContent', {
    get() { return this._text || ''; },
    set(v) { this._text = String(v); this.children = []; }
  });
  Object.defineProperty(node, 'innerHTML', {
    get() { return ''; },
    set() {}
  });
  return node;
}

function makeDocument() {
  const root = makeNode('html');
  return {
    documentElement: root,
    body: makeNode('body'),
    head: makeNode('head'),
    baseURI: 'https://example.test/',
    createElement: makeNode,
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
    getElementById: (id) => {
      // الصفحة بتاخد #app و #steps في البداية
      if (id === 'app' || id === 'steps') {
        if (!root['__' + id]) root['__' + id] = makeNode('div');
        return root['__' + id];
      }
      return null;
    },
    querySelector: () => null,
    querySelectorAll: () => []
  };
}

function makeStorage(initial) {
  const map = new Map(Object.entries(initial || {}));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
    clear: () => map.clear(),
    dump: () => Object.fromEntries(map)
  };
}

/* بنحقن مقبض للاختبار جوه السكريبت قبل ما يقفل */
const instrumented = script[1].replace(
  /\}\)\(\);\s*$/,
  `globalThis.__gpa = {
     applyData: applyData, load: load, presetOf: presetOf, presetRows: presetRows,
     backupShapeError: backupShapeError, gradeDirText: gradeDirText, presetKeyFor: presetKeyFor,
     getState: function () { return S; }, setState: function (v) { S = v; }, render: render
   };
})();`
);
if (instrumented === script[1]) {
  console.error('مش لاقي آخر السكريبت عشان أحقن المقبض');
  process.exit(1);
}

function boot(initialStorage) {
  const doc = makeDocument();
  const storage = makeStorage(initialStorage);
  const win = { alert() {}, confirm: () => true, document: doc, localStorage: storage };
  const run = new Function(
    'window', 'document', 'localStorage', 'Blob', 'URL', 'navigator', 'requestAnimationFrame',
    'globalThis', instrumented
  );
  run(win, doc, storage, function Blob() {}, { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    { userAgent: 'node' }, (f) => f(), globalThis);
  return { gpa: globalThis.__gpa, storage, doc };
}

/* ---------- عدّاد الاختبارات ---------- */

let passed = 0;
const failures = [];
function check(name, fn) {
  try {
    fn();
    passed++;
  } catch (err) {
    failures.push(name + ': ' + err.message);
  }
}
function eq(actual, expected, label) {
  if (!Object.is(actual, expected)) {
    throw new Error((label || '') + ' متوقع ' + JSON.stringify(expected) + ' وطلع ' + JSON.stringify(actual));
  }
}
function ok(cond, label) {
  if (!cond) throw new Error(label || 'الشرط مش متحقق');
}

/* ---------- مفاتيح جداول التقديرات ---------- */

check('presetOf بترجع الجدول الشائع لمفتاح مش من عندنا', () => {
  const { gpa } = boot();
  eq(gpa.presetOf('__proto__').title, gpa.presetOf('std4').title);
  eq(gpa.presetOf('constructor').title, gpa.presetOf('std4').title);
  eq(gpa.presetOf('toString').title, gpa.presetOf('std4').title);
  eq(gpa.presetOf(undefined).title, gpa.presetOf('std4').title);
  eq(gpa.presetOf({}).title, gpa.presetOf('std4').title);
});

check('presetOf بترجع الجداول الحقيقية زي ما هي', () => {
  const { gpa } = boot();
  eq(gpa.presetOf('hti').title.indexOf('العاشر من رمضان') !== -1, true);
  eq(gpa.presetOf('pct').rows.length, 5);
});

check('presetRows بمفتاح غريب مابتوقعش', () => {
  const { gpa } = boot();
  ok(gpa.presetRows('__proto__').length > 0);
  ok(gpa.presetRows('constructor').length > 0);
});

/* ---------- تحميل بيانات محفوظة تالفة ---------- */

check('نسخة محفوظة بمفتاح __proto__ مابتوقفش الصفحة', () => {
  const { gpa } = boot({ 'gpa-eg.v1': JSON.stringify({ preset: '__proto__', system: 'credit' }) });
  const S = gpa.getState();
  eq(S.preset, 'std4');
  ok(S.scale.length > 0, 'لازم جدول تقديرات جاهز');
  eq(S.system, 'credit');
});

check('نسخة محفوظة مش JSON بترجع لحالة فاضية', () => {
  const { gpa } = boot({ 'gpa-eg.v1': 'not json at all' });
  eq(gpa.getState().preset, 'std4');
  eq(gpa.getState().courses.length, 0);
});

check('نسخة محفوظة مصفوفة بترجع لحالة فاضية', () => {
  const { gpa } = boot({ 'gpa-eg.v1': '[1,2,3]' });
  eq(gpa.getState().courses.length, 0);
});

check('applyData بتقص القوايم الطويلة', () => {
  const { gpa } = boot();
  gpa.applyData({
    courses: new Array(5000).fill({ code: 'CS1', name: 'x', weight: '3', grade: 'A' }),
    terms: new Array(500).fill({ id: 't', value: 3, weight: 30, system: 'credit' })
  });
  eq(gpa.getState().courses.length, 200);
  eq(gpa.getState().terms.length, 40);
});

check('applyData بتحمي من نص طويل في الأسماء', () => {
  const { gpa } = boot();
  gpa.applyData({ courses: [{ name: 'x'.repeat(500), code: 'y'.repeat(90), weight: '3', grade: 'A' }] });
  eq(gpa.getState().courses[0].name.length, 80);
  eq(gpa.getState().courses[0].code.length, 20);
});

check('applyData بتقرا نسخة سليمة زي ما هي', () => {
  const { gpa } = boot();
  gpa.applyData({
    step: 3, uni: 'جامعة القاهرة', system: 'units', preset: 'hti', goal: '3.4', minGpa: '2.2',
    courses: [{ id: 'c1', code: 'CS1', name: 'مادة', weight: '3', status: 'done', grade: 'A' }]
  });
  const S = gpa.getState();
  eq(S.uni, 'جامعة القاهرة');
  eq(S.system, 'units');
  eq(S.goal, '3.4');
  eq(S.minGpa, '2.2');
  eq(S.courses.length, 1);
});

/* ---------- التحقق من شكل النسخة الاحتياطية ---------- */

check('backupShapeError بترفض مش-object', () => {
  const { gpa } = boot();
  ok(gpa.backupShapeError(null));
  ok(gpa.backupShapeError('hello'));
  ok(gpa.backupShapeError(42));
  ok(gpa.backupShapeError([1, 2, 3]));
  ok(gpa.backupShapeError({}));
  ok(gpa.backupShapeError({ foo: 'bar' }));
});

check('backupShapeError بتقبل حالة فيها أي حقل من حقولنا', () => {
  const { gpa } = boot();
  eq(gpa.backupShapeError({ courses: [] }), '');
  eq(gpa.backupShapeError({ scale: [] }), '');
  eq(gpa.backupShapeError({ terms: [] }), '');
  eq(gpa.backupShapeError({ system: 'credit' }), '');
});

/* ---------- اتجاه التقدير ---------- */

check('gradeDirText بتعزل التقدير اللاتيني', () => {
  const { gpa } = boot();
  eq(gpa.gradeDirText('B+'), '\u2066B+\u2069');
  eq(gpa.gradeDirText('A-'), '\u2066A-\u2069');
});

check('gradeDirText بتسيب التقدير العربي زي ما هو', () => {
  const { gpa } = boot();
  eq(gpa.gradeDirText('جيد جداً'), 'جيد جداً');
  eq(gpa.gradeDirText('امتياز'), 'امتياز');
});

check('gradeDirText بتستحمل الفاضي', () => {
  const { gpa } = boot();
  eq(gpa.gradeDirText(null), '\u2066\u2069');
  eq(gpa.gradeDirText(undefined), '\u2066\u2069');
});

/* ---------- الرسم بعد بيانات غريبة ---------- */

check('الرسم بيكمل بعد استعادة نسخة بمفاتيح غريبة', () => {
  const { gpa } = boot();
  gpa.applyData({ preset: 'constructor', system: 'pct', scale: [{ grade: '', points: '', min: '', max: '' }] });
  gpa.render();
  ok(true);
});

if (failures.length) {
  console.error('فشل ' + failures.length + ' اختبار:');
  failures.forEach((f) => console.error(' - ' + f));
  process.exit(1);
}
console.log('نجح ' + passed + ' اختبار');
