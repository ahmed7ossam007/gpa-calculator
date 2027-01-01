// اختبارات سقوف التخزين: الواجهة ما تسمحش بحاجة أكبر من اللي بتتحمّل بعد
// التحديث، واللي اتحمّل ناقص من نسخة أكبر بيتقال للمستخدم بدل ما يختفي.
// التشغيل: node test/limits.test.mjs
//
// بنشغّل سكريبت الصفحة نفسه جوه DOM مصغّر، زي restore.test.mjs.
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

/* ---------- DOM مصغّر ---------- */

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
    parentNode: null,
    setAttribute(k, v) { this.attrs[k] = v; },
    getAttribute(k) { return this.attrs[k]; },
    appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
    removeChild(c) { this.children = this.children.filter((x) => x !== c); c.parentNode = null; return c; },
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
      if (id === 'app' || id === 'steps') {
        if (!root['__' + id]) root['__' + id] = makeNode('div');
        return root['__' + id];
      }
      // عناصر الشاشة الحالية (زي cf-cw) بندور عليها في شجرة #app
      const found = root['__app'] ? findByAttr(root['__app'], 'id', id) : null;
      return found;
    },
    querySelector: () => null,
    querySelectorAll: () => []
  };
}

function makeStorage(initial, opts) {
  const map = new Map(Object.entries(initial || {}));
  const o = opts || {};
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => {
      if (o.full) throw new Error('QuotaExceededError');
      map.set(k, String(v));
    },
    removeItem: (k) => { map.delete(k); },
    clear: () => map.clear(),
    dump: () => Object.fromEntries(map)
  };
}

const instrumented = script[1].replace(
  /\}\)\(\);\s*$/,
  `globalThis.__gpa = {
     applyData: applyData, load: load, getState: function () { return S; },
     setState: function (v) { S = v; }, render: render,
     saveCurrentTerm: saveCurrentTerm, termLimitHit: function () { return termLimitHit; },
     courseCapReached: courseCapReached, termCapReached: termCapReached, scaleCapReached: scaleCapReached,
     droppedWarningText: droppedWarningText, blankState: blankState,
     save: save, storageFailed: function () { return storageFailed; },
     bodyChildCount: function () { return document.body.children.length; },
     MAX_COURSES: MAX_COURSES, MAX_TERMS: MAX_TERMS, MAX_SCALE_ROWS: MAX_SCALE_ROWS
   };
})();`
);
if (instrumented === script[1]) {
  console.error('مش لاقي آخر السكريبت عشان أحقن المقبض');
  process.exit(1);
}

function boot(initialStorage, opts) {
  const doc = makeDocument();
  const storage = makeStorage(initialStorage, opts);
  const win = { alert() {}, confirm: () => true, document: doc, localStorage: storage };
  const run = new Function(
    'window', 'document', 'localStorage', 'Blob', 'URL', 'navigator', 'requestAnimationFrame',
    'globalThis', instrumented
  );
  run(win, doc, storage, function Blob() {}, { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    { userAgent: 'node' }, (f) => f(), globalThis);
  return { gpa: globalThis.__gpa, storage, doc };
}

function findByAttr(node, attr, value) {
  if (!node) return null;
  if (node.attrs && node.attrs[attr] === value) return node;
  for (const c of node.children || []) {
    const hit = findByAttr(c, attr, value);
    if (hit) return hit;
  }
  return null;
}

function findByText(node, text) {
  if (!node) return null;
  if (node.tagName === 'BUTTON' && String(node.textContent).trim() === text) return node;
  for (const c of node.children || []) {
    const hit = findByText(c, text);
    if (hit) return hit;
  }
  return null;
}

function findByClass(node, cls) {
  if (!node) return null;
  if (node.className === cls) return node;
  for (const c of node.children || []) {
    const hit = findByClass(c, cls);
    if (hit) return hit;
  }
  return null;
}

function fire(node, type) {
  const fns = (node.listeners && node.listeners[type]) || [];
  if (!fns.length) throw new Error('مفيش مستمع ' + type + ' على ' + node.tagName);
  fns.forEach((f) => f({ target: node }));
}

/* ---------- عدّاد ---------- */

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

const course = (i) => ({ id: 'c' + i, code: 'CS' + i, name: 'مادة ' + i, weight: '3', status: 'done', grade: 'A' });
const term = (i) => ({ id: 't' + i, name: 'ترم ' + i, value: 3, weight: 30, system: 'credit', courses: [] });

/* ---------- applyData بترجّع اللي اترمى ---------- */

check('applyData بتقول كام مادة اترمت فوق السقف', () => {
  const { gpa } = boot();
  const dropped = gpa.applyData({ courses: new Array(250).fill(0).map((_, i) => course(i)) });
  eq(dropped.courses, 50);
  eq(dropped.terms, 0);
  eq(gpa.getState().courses.length, gpa.MAX_COURSES);
});

check('applyData بتقول كام ترم اترمى فوق السقف', () => {
  const { gpa } = boot();
  const dropped = gpa.applyData({ terms: new Array(45).fill(0).map((_, i) => term(i)) });
  eq(dropped.terms, 5);
  eq(gpa.getState().terms.length, gpa.MAX_TERMS);
});

check('applyData بتقول كام صف تقدير اترمى فوق السقف', () => {
  const { gpa } = boot();
  const rows = new Array(45).fill(0).map((_, i) => ({ grade: 'G' + i, points: '3', min: '60', max: '70' }));
  const dropped = gpa.applyData({ scale: rows });
  eq(dropped.scale, 5);
  eq(gpa.getState().scale.length, gpa.MAX_SCALE_ROWS);
});

check('applyData من غير زيادة مابترميش حاجة', () => {
  const { gpa } = boot();
  const dropped = gpa.applyData({ courses: [course(1), course(2)], terms: [term(1)] });
  eq(dropped.courses, 0);
  eq(dropped.terms, 0);
  eq(dropped.scale, 0);
  eq(gpa.getState().courses.length, 2);
});

/* ---------- التحميل بيقول للمستخدم ---------- */

check('تحميل نسخة فيها مواد زيادة بيطلّع تحذير بالمضبوط', () => {
  const stored = { courses: new Array(260).fill(0).map((_, i) => course(i)) };
  const { gpa } = boot({ 'gpa-eg.v1': JSON.stringify(stored) });
  const warn = gpa.droppedWarningText();
  ok(warn.indexOf('60 مادة') !== -1, 'التحذير لازم يقول 60 مادة: ' + warn);
  eq(gpa.getState().courses.length, gpa.MAX_COURSES);
});

check('تحميل نسخة جوه السقف مابيطلّعش تحذير', () => {
  const stored = { courses: [course(1), course(2)], terms: [term(1)] };
  const { gpa } = boot({ 'gpa-eg.v1': JSON.stringify(stored) });
  eq(gpa.droppedWarningText(), '');
});

check('التحذير بيغطي الترمات وجدول التقديرات كمان', () => {
  const stored = {
    terms: new Array(42).fill(0).map((_, i) => term(i)),
    scale: new Array(44).fill(0).map((_, i) => ({ grade: 'G' + i, points: '3', min: '60', max: '70' }))
  };
  const { gpa } = boot({ 'gpa-eg.v1': JSON.stringify(stored) });
  const warn = gpa.droppedWarningText();
  ok(warn.indexOf('2 ترم') !== -1, 'لازم يقول 2 ترم: ' + warn);
  ok(warn.indexOf('4 تقدير') !== -1, 'لازم يقول 4 تقدير: ' + warn);
});

/* ---------- السقوف في الواجهة ---------- */

check('courseCapReached بتفصل عند السقف بالظبط', () => {
  const { gpa } = boot();
  const S = gpa.getState();
  S.courses = new Array(gpa.MAX_COURSES - 1).fill(0).map((_, i) => course(i));
  eq(gpa.courseCapReached(), false);
  S.courses.push(course(999));
  eq(gpa.courseCapReached(), true);
});

check('termCapReached بتفصل عند السقف بالظبط', () => {
  const { gpa } = boot();
  const S = gpa.getState();
  S.terms = new Array(gpa.MAX_TERMS - 1).fill(0).map((_, i) => term(i));
  eq(gpa.termCapReached(), false);
  S.terms.push(term(999));
  eq(gpa.termCapReached(), true);
});

check('scaleCapReached بتفصل عند السقف بالظبط', () => {
  const { gpa } = boot();
  const S = gpa.getState();
  S.scale = new Array(gpa.MAX_SCALE_ROWS - 1).fill({ grade: 'X', points: '3', min: '60', max: '70' });
  eq(gpa.scaleCapReached(), false);
  S.scale.push({ grade: 'Y', points: '3', min: '60', max: '70' });
  eq(gpa.scaleCapReached(), true);
});

/* ---------- حفظ الترم ---------- */

check('حفظ ترم جديد والسجل مليان بيرفض ويقول السبب', () => {
  const { gpa } = boot();
  const S = gpa.getState();
  S.terms = new Array(gpa.MAX_TERMS).fill(0).map((_, i) => term(i));
  S.courses = [course(1), course(2)];
  S.termId = '';
  S.termName = 'ترم جديد';
  eq(gpa.saveCurrentTerm(), false);
  eq(gpa.termLimitHit(), true);
  eq(S.terms.length, gpa.MAX_TERMS);
});

check('حفظ ترم جديد والسجل مش مليان بينجح', () => {
  const { gpa } = boot();
  const S = gpa.getState();
  S.terms = new Array(gpa.MAX_TERMS - 1).fill(0).map((_, i) => term(i));
  S.courses = [course(1), course(2)];
  S.termId = '';
  S.termName = 'ترم جديد';
  eq(gpa.saveCurrentTerm(), true);
  eq(gpa.termLimitHit(), false);
  eq(S.terms.length, gpa.MAX_TERMS);
});

check('تحديث ترم محفوظ شغال حتى لو السجل مليان', () => {
  const { gpa } = boot();
  const S = gpa.getState();
  S.terms = new Array(gpa.MAX_TERMS).fill(0).map((_, i) => term(i));
  S.courses = [course(1), course(2)];
  S.termId = 't3';
  S.termName = 'اسم متعدل';
  eq(gpa.saveCurrentTerm(), true);
  eq(S.terms.length, gpa.MAX_TERMS);
  eq(S.terms[3].name, 'اسم متعدل');
});

check('ترم من غير مواد ليها تقدير مابيتحفظش', () => {
  const { gpa } = boot();
  const S = gpa.getState();
  S.courses = [];
  S.termId = '';
  eq(gpa.saveCurrentTerm(), false);
  eq(gpa.termLimitHit(), false);
});

/* ---------- امتلاء التخزين ---------- */

check('لما التخزين يرفض الحفظ بيطلع شريط تحذير فوق الصفحة', () => {
  const { gpa } = boot({}, { full: true });
  gpa.save();
  eq(gpa.storageFailed(), true);
  eq(gpa.bodyChildCount(), 1);
});

check('الشريط بيتشال أول ما الحفظ يرجع يشتغل', () => {
  const { gpa, storage } = boot({}, { full: true });
  gpa.save();
  eq(gpa.bodyChildCount(), 1);
  // نفضّي مكان في التخزين ونحفظ تاني
  storage.setItem = (k, v) => { storage.dump()[k] = v; };
  gpa.save();
  eq(gpa.storageFailed(), false);
  eq(gpa.bodyChildCount(), 0);
});

check('الشريط مابيتكررش مع كل حفظ', () => {
  const { gpa } = boot({}, { full: true });
  gpa.save();
  gpa.save();
  gpa.save();
  eq(gpa.bodyChildCount(), 1);
});

check('الرسم شغال والتخزين واقع من غير ما يرمي استثناء', () => {
  const { gpa } = boot({}, { full: true });
  gpa.getState().courses = [course(1), course(2)];
  gpa.render();
  gpa.save();
  eq(gpa.storageFailed(), true);
});

/* ---------- إضافة مادة من الواجهة ---------- */

function bootStep3(seedCourses) {
  const { gpa, doc } = boot();
  const S = gpa.getState();
  S.step = 3;
  S.courses = seedCourses;
  gpa.render();
  return { gpa, doc, S };
}

function fillAndSubmit(doc, name) {
  findByAttr(doc.getElementById('app'), 'id', 'cf-name').value = name;
  findByAttr(doc.getElementById('app'), 'id', 'cf-weight').value = '3';
  const grade = findByAttr(doc.getElementById('app'), 'id', 'cf-grade');
  if (grade) grade.value = 'A';
  const btn = findByText(doc.getElementById('app'), 'أضف المادة');
  fire(btn, 'click');
}

check('إضافة مادة والسقف وصل بيرفض برسالة واضحة', () => {
  const seed = new Array(200).fill(0).map((_, i) => course(i));
  const { gpa, doc, S } = bootStep3(seed);
  fillAndSubmit(doc, 'مادة زيادة');
  eq(S.courses.length, 200);
  const err = findByClass(doc.getElementById('app'), 'err');
  ok(err && err.textContent.indexOf('200') !== -1, 'رسالة الخطأ لازم تذكر السقف: ' + (err && err.textContent));
});

check('إضافة مادة تحت السقف بتعدي عادي', () => {
  const seed = new Array(199).fill(0).map((_, i) => course(i));
  const { gpa, doc, S } = bootStep3(seed);
  fillAndSubmit(doc, 'مادة جديدة');
  eq(S.courses.length, 200);
  eq(S.courses[199].name, 'مادة جديدة');
});

check('اللي بيتضاف تحت السقف بيفضل بعد إعادة التحميل', () => {
  const seed = new Array(199).fill(0).map((_, i) => course(i));
  const { gpa, doc } = bootStep3(seed);
  fillAndSubmit(doc, 'مادة هتفضل');
  // نفس المسار اللي بيحصل في أول تحميل
  const dropped = gpa.applyData(JSON.parse(JSON.stringify(gpa.getState())));
  eq(dropped.courses, 0);
  eq(gpa.getState().courses.length, 200);
  eq(gpa.getState().courses[199].name, 'مادة هتفضل');
});

/* ---------- النتيجة ---------- */

console.log('');
if (failures.length) {
  console.log('فشل ' + failures.length + ' اختبار من ' + (passed + failures.length) + ':');
  failures.forEach((f) => console.log('  - ' + f));
  process.exit(1);
} else {
  console.log('نجح ' + passed + ' اختبار');
}
