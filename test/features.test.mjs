// اختبارات المزايا الجديدة: الهدف، التراكمي من الترمات، و«على الحركرك».
// التشغيل: node test/features.test.mjs
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'index.html'), 'utf8');
const block = html.split('/* pure-calc-start */')[1]?.split('/* pure-calc-end */')[0];
if (!block) {
  console.error('لم أجد بلوك الحساب داخل index.html');
  process.exit(1);
}

const api = new Function(
  block + '\nreturn { weightedAverage, goalProgress, requiredTermAverage, computeAverage, neededFinalMark };'
)();

const { weightedAverage, goalProgress, requiredTermAverage, computeAverage, neededFinalMark } = api;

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
  const a = typeof actual === 'number' ? Math.round(actual * 1e6) / 1e6 : actual;
  const e = typeof expected === 'number' ? Math.round(expected * 1e6) / 1e6 : expected;
  if (!Object.is(a, e)) throw new Error((label || '') + ' متوقع ' + expected + ' وطلع ' + actual);
}

function ok(cond, label) {
  if (!cond) throw new Error(label || 'الشرط مش متحقق');
}

/* ---------------- المتوسط الموزون ---------------- */

check('weightedAverage بيوزن الأجزاء بالوزن', () => {
  const r = weightedAverage([{ value: 2, weight: 3 }, { value: 4, weight: 1 }]);
  eq(r.value, 2.5);
  eq(r.weight, 4);
  eq(r.counted, 2);
});

check('weightedAverage بيتجاهل الوزن الصفر والسالب', () => {
  const r = weightedAverage([
    { value: 3, weight: 0 },
    { value: 2, weight: -5 },
    { value: 4, weight: 2 }
  ]);
  eq(r.value, 4);
  eq(r.weight, 2);
  eq(r.counted, 1);
});

check('weightedAverage بيتجاهل القيمة اللي مش رقم', () => {
  const r = weightedAverage([{ value: NaN, weight: 3 }, { value: 3, weight: 3 }]);
  eq(r.value, 3);
});

check('weightedAverage من غير أجزاء = مفيش قيمة', () => {
  const r = weightedAverage([]);
  eq(r.value, null);
  eq(r.weight, 0);
});

check('weightedAverage بيستحمل null', () => {
  eq(weightedAverage(null).value, null);
});

check('weightedAverage بيقرا الوزن كنص', () => {
  const r = weightedAverage([{ value: 3, weight: '3' }, { value: 1, weight: '1' }]);
  eq(r.value, 2.5);
});

/* ---------------- التقدم نحو الهدف ---------------- */

check('goalProgress تحت الهدف', () => {
  const p = goalProgress(2, 2.5);
  eq(p.ratio, 0.8);
  eq(p.gap, 0.5);
  ok(!p.reached);
  ok(p.valid);
});

check('goalProgress وصل الهدف', () => {
  const p = goalProgress(3, 2.5);
  eq(p.ratio, 1);
  eq(p.gap, -0.5);
  ok(p.reached);
});

check('goalProgress بيقفل الشريط عند 100%', () => {
  eq(goalProgress(10, 2.5).ratio, 1);
});

check('goalProgress من غير هدف = مش صالح', () => {
  ok(!goalProgress(3, '').valid);
  ok(!goalProgress(3, '0').valid);
  ok(!goalProgress(3, 'abc').valid);
  ok(!goalProgress(NaN, 3).valid);
});

/* ---------------- على الحركرك ---------------- */

check('requiredTermAverage: محتاج 1.00 في الباقي', () => {
  // تراكمي قديم 3.00 على 30 وحدة، والباقي 30 وحدة من غير تقدير، والحد 2.00
  const r = requiredTermAverage(2, 90, 30, 0, 0, 30, 4);
  eq(r.needed, 1);
  eq(r.totalWeight, 60);
  eq(r.worst, 1.5);
  eq(r.best, 3.5);
  ok(!r.safe);
  ok(!r.impossible);
});

check('requiredTermAverage: مطمّن حتى لو جاب صفر', () => {
  const r = requiredTermAverage(2, 216, 60, 0, 0, 30, 4);
  eq(r.needed, -1.2);
  eq(r.worst, 2.4);
  ok(r.safe);
  ok(!r.impossible);
});

check('requiredTermAverage: بقى مستحيل', () => {
  const r = requiredTermAverage(3.5, 120, 60, 0, 0, 30, 4);
  eq(r.needed, 6.5);
  eq(r.best, 2.666667);
  ok(r.impossible);
  ok(!r.safe);
});

check('requiredTermAverage: صعب بس مش مستحيل', () => {
  const r = requiredTermAverage(2.6, 120, 60, 0, 0, 30, 4);
  eq(r.needed, 3.8);
  ok(!r.impossible);
  ok(!r.safe);
});

check('requiredTermAverage بيحسب مواد الترم اللي خلصت', () => {
  // 12 ساعة بتقدير 3.00 في الترم ده + 18 ساعة لسه
  const r = requiredTermAverage(2.5, 0, 0, 36, 12, 18, 4);
  eq(r.needed, (2.5 * 30 - 36) / 18);
});

check('requiredTermAverage من غير مواد باقية = null', () => {
  eq(requiredTermAverage(2, 90, 30, 0, 0, 0, 4), null);
});

check('requiredTermAverage من غير حد أدنى صالح = null', () => {
  eq(requiredTermAverage('', 90, 30, 0, 0, 30, 4), null);
});

check('requiredTermAverage بنظام النسبة بيمشي على 100', () => {
  const r = requiredTermAverage(60, 3900, 60, 0, 0, 40, 100);
  eq(r.needed, 52.5);
  eq(r.best, 79);
});

/* ---------------- التراكمي من الترمات ---------------- */

check('التراكمي بيجمع الترمات المحفوظة مع الترم الحالي', () => {
  const terms = [
    { value: 3, weight: 30 },
    { value: 2, weight: 30 }
  ];
  const current = computeAverage(
    [
      { status: 'done', weight: '15', grade: 'A', percent: '' },
      { status: 'progress', weight: '15', grade: '', percent: '' }
    ],
    [{ grade: 'A', points: 4, min: 90, max: 100 }],
    'gpa'
  );
  eq(current.value, 4);
  const total = weightedAverage(terms.concat([{ value: current.value, weight: current.weight }]));
  eq(total.value, (3 * 30 + 2 * 30 + 4 * 15) / 75);
  eq(total.weight, 75);
});

check('neededFinalMark بيدي الدرجة المطلوبة للدرجة المستهدفة', () => {
  const need = neededFinalMark({ cwScore: '32', cwMax: '40', finalMax: '60' }, 84);
  eq(need.mark, 52);
  eq(need.max, 60);
  eq(need.percent, (52 / 60) * 100);
});

/* ---------------- النتيجة ---------------- */

if (failures.length) {
  console.error('فشل ' + failures.length + ' اختبار:');
  failures.forEach((f) => console.error(' - ' + f));
  process.exit(1);
}
console.log('نجح ' + passed + ' اختبار');
