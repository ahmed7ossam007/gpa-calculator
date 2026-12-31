// اختبارات دوال الحساب المستخرجة من index.html مباشرة.
// التشغيل: node test/calc.test.mjs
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
  block + '\nreturn { toNum, weightOf, gradeRow, courseValue, computeAverage, averageWithOverride, gradeForPercent, neededFinalMark, maxPossiblePercent };'
)();

const { toNum, weightOf, computeAverage, averageWithOverride, gradeForPercent, neededFinalMark, maxPossiblePercent } = api;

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

// الجدول الموثّق: المعهد التكنولوجي العالي بالعاشر من رمضان
const hti = [
  { grade: 'A+', points: 4, min: 96, max: 100 },
  { grade: 'A', points: 3.7, min: 92, max: 96 },
  { grade: 'A-', points: 3.4, min: 88, max: 92 },
  { grade: 'B+', points: 3.2, min: 84, max: 88 },
  { grade: 'B', points: 3, min: 80, max: 84 },
  { grade: 'B-', points: 2.8, min: 76, max: 80 },
  { grade: 'C+', points: 2.6, min: 72, max: 76 },
  { grade: 'C', points: 2.4, min: 68, max: 72 },
  { grade: 'C-', points: 2.2, min: 64, max: 68 },
  { grade: 'D+', points: 2, min: 60, max: 64 },
  { grade: 'D', points: 1.5, min: 55, max: 60 },
  { grade: 'D-', points: 1, min: 50, max: 55 },
  { grade: 'F', points: 0, min: 0, max: 50 }
];

const course = (over) => Object.assign({ id: 'x', status: 'done', weight: '3', grade: 'A', percent: '', cwScore: '', cwMax: '40', finalMax: '60' }, over);

check('toNum يقبل الفاصلة العربية', () => eq(toNum('3,5'), 3.5));
check('toNum يقبل الأرقام العربية', () => eq(toNum('٤'), 4));
check('toNum يرفض الفاضي', () => ok(Number.isNaN(toNum('')), 'المفروض NaN'));
check('toNum يرفض النص', () => ok(Number.isNaN(toNum('abc')), 'المفروض NaN'));

check('الوزن الصفري بيتجاهل', () => eq(weightOf({ weight: '0' }), 0));
check('الوزن السالب بيتجاهل', () => eq(weightOf({ weight: '-3' }), 0));

check('معدل مادتين بأوزان مختلفة', () => {
  const r = computeAverage([course({ id: 'a', grade: 'A', weight: '3' }), course({ id: 'b', grade: 'B', weight: '2' })], hti, 'gpa');
  eq(r.value, (3.7 * 3 + 3 * 2) / 5);
  eq(r.weight, 5);
  eq(r.counted, 2);
});

check('المواد قيد الدراسة مش بتدخل الحساب', () => {
  const r = computeAverage([course({ id: 'a', grade: 'A', weight: '3' }), course({ id: 'b', status: 'progress', weight: '3' })], hti, 'gpa');
  eq(r.value, 3.7);
  eq(r.counted, 1);
});

check('تقدير مش موجود في الجدول بيتجاهل', () => {
  const r = computeAverage([course({ id: 'a', grade: 'Z', weight: '3' }), course({ id: 'b', grade: 'A', weight: '1' })], hti, 'gpa');
  eq(r.value, 3.7);
  eq(r.counted, 1);
});

check('مفيش مواد = مفيش معدل', () => {
  const r = computeAverage([], hti, 'gpa');
  eq(r.value, null);
  eq(r.weight, 0);
});

check('متوسط النسبة في نظام النسبة المئوية', () => {
  const r = computeAverage([course({ id: 'a', percent: '80', weight: '2' }), course({ id: 'b', percent: '90', weight: '4' })], hti, 'pct');
  eq(r.value, (80 * 2 + 90 * 4) / 6);
});

check('التقدير من النسبة: 96 = A+', () => eq(gradeForPercent(hti, 96).grade, 'A+'));
check('التقدير من النسبة: 91.9 = A-', () => eq(gradeForPercent(hti, 91.9).grade, 'A-'));
check('التقدير من النسبة: 92 = A', () => eq(gradeForPercent(hti, 92).grade, 'A'));
check('التقدير من النسبة: 49 = F', () => eq(gradeForPercent(hti, 49).grade, 'F'));
check('التقدير من النسبة: 100 = A+', () => eq(gradeForPercent(hti, 100).grade, 'A+'));

check('الدرجة المطلوبة في الفاينل', () => {
  const c = course({ cwScore: '32', cwMax: '40', finalMax: '60' });
  const need = neededFinalMark(c, 80); // B
  eq(need.mark, 48);
  eq(need.percent, 80);
  eq(need.max, 60);
});

check('الدرجة المطلوبة أقل من الصفر = مضمونة', () => {
  const c = course({ cwScore: '58', cwMax: '60', finalMax: '40' });
  ok(neededFinalMark(c, 50).mark < 0, 'المفروض سالب');
});

check('الدرجة المطلوبة أكبر من الفاينل = مستحيلة', () => {
  const c = course({ cwScore: '10', cwMax: '40', finalMax: '60' });
  ok(neededFinalMark(c, 92).mark > 60, 'المفروض أكبر من 60');
});

check('الفاينل صفر = مفيش حساب', () => {
  eq(neededFinalMark(course({ finalMax: '0' }), 80), null);
});

check('أعلى نسبة ممكنة', () => {
  eq(maxPossiblePercent(course({ cwScore: '32', cwMax: '40', finalMax: '60' })), 92);
});

check('أعلى تقدير ممكن من النسبة', () => {
  const c = course({ cwScore: '32', cwMax: '40', finalMax: '60' });
  eq(gradeForPercent(hti, maxPossiblePercent(c)).grade, 'A');
});

check('إعادة مادة بتغيّر المعدل', () => {
  const courses = [course({ id: 'a', grade: 'A', weight: '3' }), course({ id: 'b', grade: 'B', weight: '2' })];
  const after = averageWithOverride(courses, hti, 'gpa', 'a', 2.4); // A -> C
  eq(after, (2.4 * 3 + 3 * 2) / 5);
});

check('إعادة مادة لتقدير أعلى', () => {
  const courses = [course({ id: 'a', grade: 'C', weight: '3' })];
  eq(averageWithOverride(courses, hti, 'gpa', 'a', 4), 4);
});

check('إعادة مادة مش موجودة مابتغيّرش حاجة', () => {
  const courses = [course({ id: 'a', grade: 'C', weight: '3' })];
  eq(averageWithOverride(courses, hti, 'gpa', 'zzz', 4), 2.4);
});

check('الجدول الموثّق 13 تقدير و A+ أعلى نقطة', () => {
  eq(hti.length, 13);
  eq(Math.max(...hti.map((r) => r.points)), 4);
  eq(hti[hti.length - 1].grade, 'F');
});

console.log('نجح ' + passed + ' اختبار');
if (failures.length) {
  console.log('فشل ' + failures.length + ':');
  failures.forEach((f) => console.log(' - ' + f));
  process.exit(1);
}
