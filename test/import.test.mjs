// اختبارات import.js: استخراج الأسماء والتقديرات من نص الـ PDF و OCR،
// وحدود أمان الصور. التشغيل: node test/import.test.mjs
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const require = createRequire(import.meta.url);
const here = dirname(fileURLToPath(import.meta.url));
const api = require(join(here, '..', 'import.js'));

const {
  nfkc, isCode, canonCode, isGrade, fuzzyGrade, rowFromCells, rowFromOrderedCells,
  rowFromLine, rowsFromTextItems, dedupe, toCourse, summary, parseImageSize,
  targetSize, imageTooBig, gradePoints, gradePercent
} = api;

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
  if (!Object.is(a, e)) throw new Error((label || '') + ' متوقع ' + JSON.stringify(expected) + ' وطلع ' + JSON.stringify(actual));
}

function ok(cond, label) {
  if (!cond) throw new Error(label || 'الشرط مش متحقق');
}

const scale = [
  { grade: 'A+', points: 4, min: 96, max: 100 },
  { grade: 'A', points: 3.7, min: 92, max: 96 },
  { grade: 'B+', points: 3.2, min: 84, max: 88 },
  { grade: 'B', points: 3, min: 80, max: 84 },
  { grade: 'C', points: 2.4, min: 68, max: 72 },
  { grade: 'F', points: 0, min: 0, max: 50 }
];

/* ---------------- تنظيف النص ---------------- */

check('nfkc بيحوّل الأرقام العربية', () => eq(nfkc('٣'), '3'));
check('nfkc بيشيل علامات الاتجاه', () => eq(nfkc('CS\u200f306'), 'CS306'));
check('nfkc بيشيل التطويل', () => eq(nfkc('محـــاسبة'), 'محاسبة'));
check('nfkc بيوحّد المسافات', () => eq(nfkc('  أ  ب  '), 'أ ب'));
check('nfkc بيستحمل null', () => eq(nfkc(null), ''));

/* ---------------- الأكواد والتقديرات ---------------- */

check('isCode بيقبل CS306', () => ok(isCode('CS306')));
check('isCode بيقبل CS-306', () => ok(isCode('CS-306')));
check('isCode بيرفض كلمة عادية', () => ok(!isCode('Math')));
check('canonCode بيوحّد الشكل', () => eq(canonCode('cs-306'), 'CS 306'));
check('canonCode بيرفض غير الكود', () => eq(canonCode('CS'), ''));
check('isGrade بيقبل A+', () => ok(isGrade('a+')));
check('isGrade بيرفض X', () => ok(!isGrade('X')));

check('fuzzyGrade: صفر = D', () => eq(fuzzyGrade('0'), 'D'));
check('fuzzyGrade: م = P', () => eq(fuzzyGrade('م'), 'P'));
check('fuzzyGrade: A+ مع حرف زيادة', () => eq(fuzzyGrade('A+C'), 'A+'));
check('fuzzyGrade: نص فاضي', () => eq(fuzzyGrade('  '), ''));

/* ---------------- صفوف PDF ---------------- */

check('rowFromCells: صف كامل', () => {
  const row = rowFromCells([
    { s: 'CS306', x: 500 }, { s: 'بناء الحاسب', x: 350 },
    { s: '3', x: 180 }, { s: 'A', x: 60 }
  ]);
  eq(row.code, 'CS 306');
  eq(row.weight, '3');
  eq(row.grade, 'A');
  ok(row.name.indexOf('بناء الحاسب') !== -1, 'الاسم: ' + row.name);
  ok(row.ok, 'الصف المفروض يبقى صالح');
});

check('rowFromCells: كود ملزوق في الاسم بيتفصل', () => {
  const row = rowFromCells([
    { s: 'CS306 بناء الحاسب', x: 400 }, { s: '3', x: 180 }, { s: 'B+', x: 60 }
  ]);
  eq(row.code, 'CS 306');
  eq(row.name, 'بناء الحاسب');
  eq(row.grade, 'B+');
});

check('rowFromCells: صف من غير تقدير بيتعلّم', () => {
  const row = rowFromCells([{ s: 'CS306', x: 500 }, { s: 'بناء الحاسب', x: 350 }, { s: '3', x: 180 }]);
  ok(row.flags.indexOf('nograde') !== -1, 'لازم يتعلّم nograde');
  ok(!row.ok, 'مش صالح من غير تقدير');
});

check('rowsFromTextItems: تجميع حسب الإحداثي الرأسي', () => {
  const items = [
    { str: 'CS306', transform: [1, 0, 0, 1, 500, 700] },
    { str: 'بناء الحاسب', transform: [1, 0, 0, 1, 350, 700] },
    { str: '3', transform: [1, 0, 0, 1, 180, 700] },
    { str: 'A', transform: [1, 0, 0, 1, 60, 700] },
    { str: 'CS202', transform: [1, 0, 0, 1, 500, 660] },
    { str: 'تحليل نظم', transform: [1, 0, 0, 1, 350, 660] },
    { str: '3', transform: [1, 0, 0, 1, 180, 660] },
    { str: 'B', transform: [1, 0, 0, 1, 60, 660] }
  ];
  const rows = rowsFromTextItems(items);
  eq(rows.length, 2);
  eq(rows[0].code, 'CS 306');
  eq(rows[1].grade, 'B');
});

check('rowFromOrderedCells: ترتيب من اليمين للشمال', () => {
  const row = rowFromOrderedCells([
    { s: 'CS306', x: 500 }, { s: 'بناء الحاسب', x: 350 },
    { s: '3', x: 180 }, { s: 'A-', x: 60 }
  ]);
  eq(row.code, 'CS 306');
  eq(row.grade, 'A-');
  eq(row.weight, '3');
});

check('rowFromLine: سطر OCR كامل', () => {
  const row = rowFromLine('CS306 بناء الحاسب 3 A');
  eq(row.code, 'CS 306');
  eq(row.grade, 'A');
  eq(row.weight, '3');
});

check('rowFromLine: سطر من غير كود', () => {
  const row = rowFromLine('بناء الحاسب 3 B+');
  eq(row.code, '');
  eq(row.grade, 'B+');
  ok(row.name.indexOf('بناء') !== -1, 'الاسم: ' + row.name);
});

/* ---------------- الدمج والتحويل ---------------- */

check('dedupe: بيحتفظ بأعلى تقدير ويعلّم المكرر', () => {
  const rows = dedupe([
    { code: 'CS 306', name: 'بناء الحاسب', grade: 'C', weight: '3', ok: true, flags: [] },
    { code: 'CS 306', name: 'بناء الحاسب', grade: 'A', weight: '3', ok: true, flags: [] }
  ], scale);
  eq(rows.length, 2);
  const chosen = rows.filter((r) => r.checked);
  eq(chosen.length, 1);
  eq(chosen[0].grade, 'A');
  ok(rows.every((r) => r.duplicate), 'الاتنين لازم يتعلّموا كمكررين');
});

check('dedupe: صف واحد مش مكرر', () => {
  const rows = dedupe([{ code: 'CS 306', name: 'بناء الحاسب', grade: 'A', weight: '3', ok: true, flags: [] }], scale);
  eq(rows.length, 1);
  eq(rows[0].duplicate, false);
  eq(rows[0].checked, true);
});

check('toCourse: بيحوّل التقدير لنسبة في نظام النسبة', () => {
  const c = toCourse({ code: 'CS 306', name: 'بناء الحاسب', weight: '3', grade: 'B' }, scale, 'pct');
  eq(c.percent, '82');
  eq(c.status, 'done');
  eq(c.weight, '3');
});

check('toCourse: بيحوّل للجدول العادي من غير نسبة', () => {
  const c = toCourse({ code: 'CS 306', name: 'بناء الحاسب', weight: '3', grade: 'B' }, scale, 'credit');
  eq(c.percent, '');
});

check('toCourse: صف من غير وزن', () => {
  const c = toCourse({ code: 'CS 306', name: 'بناء الحاسب', weight: '', grade: 'B' }, scale, 'credit');
  eq(c.weight, '');
});

check('summary: بيعدّ الصالح والمكرر والمعلّم', () => {
  const s = summary([
    { ok: true, duplicate: false, checked: true, flags: [] },
    { ok: false, duplicate: true, checked: false, flags: ['nograde'] }
  ]);
  eq(s.total, 2);
  eq(s.ok, 1);
  eq(s.duplicates, 1);
  eq(s.flagged, 1);
});

check('gradePoints و gradePercent', () => {
  eq(gradePoints('B', scale), 3);
  eq(gradePoints('Z', scale), null);
  eq(gradePercent('B', scale), 82);
});

/* ---------------- حدود أمان الصور ---------------- */

function pngHeader(w, h) {
  const b = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('IHDR', 12);
  b.writeUInt32BE(w, 16);
  b.writeUInt32BE(h, 20);
  return new Uint8Array(b);
}

function jpegHeader(w, h) {
  const b = Buffer.alloc(30);
  Buffer.from([0xff, 0xd8, 0xff, 0xc0, 0x00, 0x11, 0x08]).copy(b, 0);
  b.writeUInt16BE(h, 7);
  b.writeUInt16BE(w, 9);
  return new Uint8Array(b);
}

check('parseImageSize: PNG', () => {
  const info = parseImageSize(pngHeader(1654, 2339));
  eq(info.format, 'png');
  eq(info.width, 1654);
  eq(info.height, 2339);
});

check('parseImageSize: JPEG', () => {
  const info = parseImageSize(jpegHeader(4000, 3000));
  eq(info.format, 'jpeg');
  eq(info.width, 4000);
  eq(info.height, 3000);
});

check('parseImageSize: ملف مش صورة', () => eq(parseImageSize(new Uint8Array(64)), null));
check('parseImageSize: بايتات قصيرة', () => eq(parseImageSize(new Uint8Array(4)), null));

check('targetSize: صورة كبيرة بتصغر ومش بتعدي السقف', () => {
  const t = targetSize(1599, 60000);
  ok(t.w * t.h <= api.IMAGE_LIMITS.maxPixels, 'المساحة: ' + t.w * t.h);
  ok(Math.max(t.w, t.h) <= api.IMAGE_LIMITS.maxSide, 'الضلع: ' + Math.max(t.w, t.h));
});

check('targetSize: صورة عادية 12 ميجابكسل', () => {
  const t = targetSize(4000, 3000);
  eq(t.w, 2600);
  eq(t.h, 1950);
});

check('targetSize: صورة صغيرة بتتكبّر', () => {
  const t = targetSize(800, 600);
  eq(t.w, 2200);
  eq(t.h, 1650);
});

check('imageTooBig: بيوقف الأبعاد المستحيلة', () => {
  ok(imageTooBig(1599, 60000), '1599×60000 المفروض يترفض');
  ok(imageTooBig(12000, 12000), '12000×12000 المفروض يترفض');
  ok(!imageTooBig(4000, 3000), 'صورة موبايل عادية المفروض تعدي');
  ok(!imageTooBig(1654, 2339), 'صفحة A4 المفروض تعدي');
});

/* ---------------- الحدود قبل فك التشفير (checkImageSize) ---------------- */

// JPEG حقيقي ممكن يكون فيه مقاطع APP طويلة (EXIF/ICC) قبل SOF. الهيدر
// مكانه مش أول 64 كيلو، فالقراءة لازم تغطي أكتر من كده وتفشل بأمان لو مش لاقياه.
function jpegWithSofAt(offset, w, h) {
  const b = Buffer.alloc(offset + 30);
  b[0] = 0xff; b[1] = 0xd8;
  let i = 2;
  while (i + 30 < offset) {
    const len = Math.min(65533, offset - i - 2);
    b[i] = 0xff; b[i + 1] = 0xe2;
    b.writeUInt16BE(len + 2, i + 2);
    i += 2 + len + 2;
  }
  b[i] = 0xff; b[i + 1] = 0xc0; b.writeUInt16BE(17, i + 2);
  b[i + 4] = 8; b.writeUInt16BE(h, i + 5); b.writeUInt16BE(w, i + 7);
  return new Uint8Array(b);
}

function blobOf(bytes) {
  return new Blob([bytes]);
}

async function checkAsync(name, fn) {
  try {
    await fn();
    passed++;
  } catch (err) {
    failures.push(name + ': ' + err.message);
  }
}

async function rejectMessage(blob) {
  try {
    await api.checkImageSize(blob);
    return null;
  } catch (err) {
    return { message: err.message, guard: err.guard };
  }
}

await checkAsync('checkImageSize: JPEG بيقرا SOF بعد أول 64 كيلو', async () => {
  const bytes = jpegWithSofAt(100 * 1024, 12000, 12000);
  eq(parseImageSize(bytes.subarray(0, 65536)).width, 0);
  const info = parseImageSize(bytes);
  eq(info.width, 12000);
  eq(info.height, 12000);
  const refused = await rejectMessage(blobOf(bytes));
  ok(refused, 'المفروض يترفض');
  eq(refused.guard, true);
});

await checkAsync('checkImageSize: JPEG مقدرناش نقرا أبعاده بيترفض (fail closed)', async () => {
  const broken = new Uint8Array(200);
  broken[0] = 0xff; broken[1] = 0xd8;
  for (let i = 2; i < 200; i++) broken[i] = 0x00;
  const refused = await rejectMessage(blobOf(broken));
  ok(refused, 'JPEG من غير SOF المفروض يترفض قبل فك التشفير');
  eq(refused.guard, true);
  ok(refused.message.indexOf('أبعاد') !== -1, refused.message);
});

await checkAsync('checkImageSize: PNG بهيدر مش IHDR بيترفض', async () => {
  const b = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b, 0);
  b.writeUInt32BE(13, 8);
  b.write('JUNK', 12);
  b.writeUInt32BE(10, 16);
  b.writeUInt32BE(10, 20);
  const info = parseImageSize(new Uint8Array(b));
  eq(info.width, 0);
  const refused = await rejectMessage(blobOf(b));
  ok(refused && refused.guard, 'المفروض يترفض');
});

await checkAsync('checkImageSize: PNG 64 ميجابكسل بيترفض', async () => {
  const refused = await rejectMessage(blobOf(pngHeader(8000, 8000)));
  ok(refused, '8000×8000 فوق سقف 40 ميجابكسل');
  eq(refused.guard, true);
});

await checkAsync('checkImageSize: صورة موبايل عادية بتعدي', async () => {
  const info = await api.checkImageSize(blobOf(pngHeader(1654, 2339)));
  eq(info.width, 1654);
  eq(info.height, 2339);
});

await checkAsync('checkImageSize: أبعاد مستحيلة بتترفض', async () => {
  const refused = await rejectMessage(blobOf(pngHeader(0x7fffffff, 0x7fffffff)));
  ok(refused && refused.guard, 'المفروض يترفض');
});

await checkAsync('checkImageSize: نوع مش معروف بيرجع null (التحقق بعده)', async () => {
  const info = await api.checkImageSize(blobOf(new Uint8Array(200).fill(7)));
  eq(info, null);
});

console.log('نجح ' + passed + ' اختبار');
if (failures.length) {
  console.log('فشل ' + failures.length + ':');
  failures.forEach((f) => console.log(' - ' + f));
  process.exit(1);
}
