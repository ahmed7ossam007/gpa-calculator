/* =====================================================================
   استيراد المواد من صورة أو PDF — قراءة على الجهاز فقط
   الملف ده مستقل عن الصفحة: بيصدّر window.GPAImport
   (وبيشتغل في Node كمان عشان الاختبارات)
   ===================================================================== */
(function (global) {
  'use strict';

  var GRADES = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C-', 'C', 'D+', 'D-', 'D', 'F', 'P', 'W', 'I'];
  var CODE_RE = /^([A-Za-z]{1,4})\s*-?\s*(\d{2,4})$/;
  var NUM_RE = /^\d{1,3}(\.\d{1,2})?$/;
  var TYPE_LETTERS = { C: 'C', E: 'E', M: 'M', R: 'R', O: 'O' };

  function nfkc(s) {
    s = String(s == null ? '' : s);
    try { s = s.normalize('NFKC'); } catch (e) { /* متصفح قديم */ }
    return s
      .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
      .replace(/[\uFB50-\uFDFF\uFE70-\uFEFF]/g, function (ch) {
        try { return ch.normalize('NFKC'); } catch (e) { return ch; }
      })
      .replace(/[\u0660-\u0669]/g, function (d) { return String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)); })
      .replace(/\u0640/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function compactGrade(s) {
    return String(s).replace(/[\s\u200e\u200f]/g, '').toUpperCase();
  }

  function isGrade(s) {
    return GRADES.indexOf(compactGrade(s)) !== -1;
  }

  function isCode(s) { return CODE_RE.test(String(s).replace(/\s+/g, ' ').trim()); }

  function canonCode(s) {
    var m = String(s).replace(/\s+/g, ' ').trim().match(CODE_RE);
    return m ? (m[1].toUpperCase() + ' ' + m[2]) : '';
  }

  function gradePoints(grade, scale) {
    var g = compactGrade(grade);
    for (var i = 0; i < (scale || []).length; i++) {
      if (compactGrade(scale[i].grade) === g) {
        var p = Number(scale[i].points);
        return isFinite(p) ? p : null;
      }
    }
    return null;
  }

  function gradePercent(grade, scale) {
    var g = compactGrade(grade);
    for (var i = 0; i < (scale || []).length; i++) {
      if (compactGrade(scale[i].grade) === g) {
        var lo = Number(scale[i].min), hi = Number(scale[i].max);
        if (isFinite(lo) && isFinite(hi)) return (lo + hi) / 2;
        if (isFinite(lo)) return lo;
      }
    }
    return null;
  }

  /* ------------------------------------------------------------------
     صف واحد من خلايا الجدول (PDF فيه طبقة نص: كل خلية عنصر بإحداثيات)
     ترتيب الأعمدة في البيانات المصرية (من اليمين): كود | اسم | نوع | وحدات | تقدير
     ------------------------------------------------------------------ */
  function rowFromCells(cells) {
    var list = cells.map(function (c) {
      return { s: nfkc(c.s), x: Number(c.x) || 0, used: false };
    }).filter(function (c) { return c.s; });

    var row = { code: '', name: '', weight: '', grade: '', type: '', flags: [] };

    // الكود: أول عنصر من اليمين شكله كود
    for (var i = list.length - 1; i >= 0; i--) {
      if (isCode(list[i].s)) { row.code = canonCode(list[i].s); list[i].used = true; break; }
    }
    // التقدير: أول عنصر من الشمال شكله تقدير
    for (var j = 0; j < list.length; j++) {
      if (list[j].used) continue;
      if (isGrade(list[j].s)) { row.grade = compactGrade(list[j].s); list[j].used = true; break; }
    }
    // الوحدات: أول رقم صغير غير مستخدم
    for (var k = 0; k < list.length; k++) {
      if (list[k].used) continue;
      if (NUM_RE.test(list[k].s)) { row.weight = String(Number(list[k].s)); list[k].used = true; break; }
    }
    // النوع (اختياري/إجباري): حرف واحد غير مستخدم
    for (var m = 0; m < list.length; m++) {
      if (list[m].used) continue;
      var up = list[m].s.toUpperCase();
      if (up.length === 1 && TYPE_LETTERS[up]) { row.type = up; list[m].used = true; break; }
    }
    // الباقي: اسم المادة
    row.name = list.filter(function (c) { return !c.used; }).map(function (c) { return c.s; }).join(' ').trim();

    return finishRow(row);
  }

  /* ------------------------------------------------------------------
     صف من سطر نصي (نتيجة OCR): ترتيب الكلمات غير مضمون
     ------------------------------------------------------------------ */
  function rowFromLine(line) {
    var text = nfkc(line);
    var row = { code: '', name: '', weight: '', grade: '', type: '', flags: [] };
    if (!text) return null;

    // الكود
    var codeMatch = text.match(/\b([A-Za-z]{1,4})\s?-?\s?(\d{2,4})\b/);
    if (codeMatch) {
      row.code = canonCode(codeMatch[1] + ' ' + codeMatch[2]);
      text = text.replace(codeMatch[0], ' ');
    }

    // التقدير: لو فيه أكتر من واحد، فضّل اللي فيه +/- أو F/P
    var found = [];
    var gradeRe = /(?:^|\s)(A\+|A-|B\+|B-|C\+|C-|D\+|D-|A|B|C|D|F|P)(?=\s|$)/g;
    var gm;
    while ((gm = gradeRe.exec(text)) !== null) {
      found.push({ g: gm[1], raw: gm[0], idx: gm.index });
    }
    var strong = found.filter(function (f) { return /[+\-]/.test(f.g) || f.g === 'F' || f.g === 'P'; });
    var chosen = strong.length ? strong[0] : found[0];
    var afterGrade = text;
    if (chosen) {
      row.grade = chosen.g;
      afterGrade = text.slice(0, chosen.idx);
      text = text.slice(0, chosen.idx) + ' ' + text.slice(chosen.idx + chosen.raw.length);
    }

    // الوحدات: الرقم اللي قبل التقدير مباشرة، ولو فيه أرقام تانية نعلّم إنها محتاجة مراجعة
    var numsBefore = (afterGrade.match(/\b\d{1,2}\b/g) || []);
    if (numsBefore.length) {
      row.weight = String(Number(numsBefore[numsBefore.length - 1]));
      if (numsBefore.length > 1) row.flags.push('weightcheck');
      var usedNum = false;
      text = text.split(/\s+/).filter(function (tok) {
        if (!usedNum && /^\d{1,2}$/.test(tok) && String(Number(tok)) === row.weight) { usedNum = true; return false; }
        return true;
      }).join(' ');
    }

    // حرف النوع
    var rest = text.split(/\s+/).filter(Boolean);
    var nameParts = [];
    for (var i = 0; i < rest.length; i++) {
      var w = rest[i];
      if (!row.type && /^[CEMRO]$/.test(w) && (found.length > 1 || row.grade)) { row.type = w; continue; }
      if (/^[A-Za-z]{1,2}$/.test(w) && !isGrade(w)) continue; // شوشرة OCR
      if (/^\d{1,2}$/.test(w)) continue;
      nameParts.push(w);
    }
    row.name = nameParts.join(' ').trim();
    return finishRow(row);
  }

  function finishRow(row) {
    if (!row.code) row.flags.push('nocode');
    if (!row.grade) row.flags.push('nograde');
    if (row.weight === '' || row.weight == null) row.flags.push('noweight');
    if (!row.name) row.flags.push('noname');
    if (row.grade === 'P') row.flags.push('pass');
    row.ok = !!(row.grade && (row.code || row.name));
    return row;
  }

  /* ------------------------------------------------------------------
     تجميع عناصر PDF في صفوف حسب الإحداثي الرأسي
     ------------------------------------------------------------------ */
  function rowsFromTextItems(items, opts) {
    opts = opts || {};
    var tol = opts.tolerance || 3.2;
    var cells = [];
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it || !it.str || !String(it.str).trim()) continue;
      var x = it.transform ? it.transform[4] : it.x;
      var y = it.transform ? it.transform[5] : it.y;
      if (!isFinite(x) || !isFinite(y)) continue;
      cells.push({ s: it.str, x: x, y: y, w: it.width || 0 });
    }
    cells.sort(function (a, b) { return b.y - a.y; });

    var groups = [];
    for (var c = 0; c < cells.length; c++) {
      var cell = cells[c];
      var g = null;
      for (var gi = groups.length - 1; gi >= 0 && gi >= groups.length - 4; gi--) {
        if (Math.abs(groups[gi].y - cell.y) <= tol) { g = groups[gi]; break; }
      }
      if (!g) { g = { y: cell.y, cells: [] }; groups.push(g); }
      g.cells.push(cell);
    }

    var rows = [];
    for (var gi2 = 0; gi2 < groups.length; gi2++) {
      var grp = groups[gi2];
      if (grp.cells.length < 2) continue;
      var row = rowFromCells(grp.cells);
      if (row.ok) rows.push(row);
    }
    return rows;
  }



  function fuzzyGrade(s) {
    var raw = String(s || '').replace(/[\s\u200e\u200f.,،]/g, '');
    if (!raw) return '';
    var up = raw.toUpperCase();
    if (GRADES.indexOf(up) !== -1) return up;
    if (/^[ABCD][+-]$/.test(up)) return up;
    if (/^[ABCD][CETX]$/.test(up)) return up.charAt(0);
    if (/^[ABCDFP]$/.test(up)) return up;
    if (up === '0' || up === 'O') return 'D';
    if (raw === 'م') return 'P';
    if (/^[ABCD][+-][A-Z]$/.test(up)) return up.slice(0, 2);
    return '';
  }

  // صف من خلايا مرتبة من اليمين للشمال (OCR): العمود الأخير شمالاً هو التقدير
  function rowFromOrderedCells(cells) {
    var list = cells.map(function (c) {
      return { s: nfkc(c.s), x: Number(c.x) || 0, used: false };
    }).filter(function (c) { return c.s; }).sort(function (a, b) { return b.x - a.x; });

    var row = { code: '', name: '', weight: '', grade: '', type: '', flags: [] };
    if (!list.length) return finishRow(row);

    // الكود: أقصى اليمين، ممكن يكون كلمتين (CS 306)
    if (isCode(list[0].s)) {
      row.code = canonCode(list[0].s);
      list[0].used = true;
    } else if (list.length > 1 && !list[1].used && isCode(list[0].s + ' ' + list[1].s)) {
      row.code = canonCode(list[0].s + ' ' + list[1].s);
      list[0].used = true;
      list[1].used = true;
    }

    // من أقصى الشمال: تقدير، وحدات، نوع
    var fromLeft = [];
    for (var i = list.length - 1; i >= 0; i--) if (!list[i].used) fromLeft.push(list[i]);

    for (var j = 0; j < fromLeft.length && j < 3; j++) {
      var cell = fromLeft[j];
      if (!row.grade) {
        var g = fuzzyGrade(cell.s);
        if (g) { row.grade = g; cell.used = true; continue; }
      }
      if (row.weight === '' && NUM_RE.test(cell.s) && Number(cell.s) <= 12) {
        row.weight = String(Number(cell.s));
        cell.used = true;
        continue;
      }
      if (!row.type && /^[CEMRO]$/.test(cell.s.toUpperCase()) && cell.s.length === 1) {
        row.type = cell.s.toUpperCase();
        cell.used = true;
        continue;
      }
      break;
    }

    row.name = list.filter(function (c) { return !c.used; }).map(function (c) { return c.s; }).join(' ').trim();
    return finishRow(row);
  }

  /* ------------------------------------------------------------------
     صفوف من كلمات OCR بإحداثياتها (أدق من السطور النصية)
     ------------------------------------------------------------------ */
  function rowsFromOcrWords(words) {
    var cells = [];
    for (var i = 0; i < (words || []).length; i++) {
      var w = words[i];
      if (!w || !w.text || !String(w.text).trim()) continue;
      var bb = w.bbox || {};
      if (!isFinite(bb.x0) || !isFinite(bb.y0)) continue;
      var conf = typeof w.confidence === 'number' ? w.confidence : 100;
      if (conf < 25) continue;
      cells.push({
        s: w.text,
        x: (bb.x0 + bb.x1) / 2,
        y: (bb.y0 + bb.y1) / 2,
        h: Math.max(1, bb.y1 - bb.y0)
      });
    }
    if (!cells.length) return [];

    // ارتفاع السطر التقريبي = الوسيط
    var hs = cells.map(function (c) { return c.h; }).sort(function (a, b) { return a - b; });
    var lineH = hs[Math.floor(hs.length / 2)] || 12;
    var tol = Math.max(4, lineH * 0.55);

    cells.sort(function (a, b) { return b.y - a.y; });
    var groups = [];
    for (var c = 0; c < cells.length; c++) {
      var cell = cells[c];
      var g = null;
      for (var gi = groups.length - 1; gi >= 0 && gi >= groups.length - 5; gi--) {
        if (Math.abs(groups[gi].y - cell.y) <= tol) { g = groups[gi]; break; }
      }
      if (!g) { g = { y: cell.y, cells: [] }; groups.push(g); }
      g.cells.push(cell);
      g.y = (g.y * (g.cells.length - 1) + cell.y) / g.cells.length;
    }

    var rows = [];
    for (var gi2 = 0; gi2 < groups.length; gi2++) {
      var grp = groups[gi2];
      if (grp.cells.length < 2) continue;
      var row = rowFromOrderedCells(grp.cells);
      if (row.ok) rows.push(row);
    }
    return rows;
  }

  function rowsFromOcrText(text) {
    var lines = String(text || '').split(/\r?\n/);
    var rows = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i].trim();
      if (!line) continue;
      // لازم يكون فيه على الأقل كود أو تقدير + رقم
      if (!isCode(line.match(/[A-Za-z]{1,4}\s?-?\s?\d{2,4}/) ? line.match(/[A-Za-z]{1,4}\s?-?\s?\d{2,4}/)[0] : '')
          && !/\b(A\+|A-|B\+|B-|C\+|C-|D\+|D-|A|B|C|D|F|P)\b/.test(line)) continue;
      var row = rowFromLine(line);
      if (row && row.ok) rows.push(row);
    }
    return rows;
  }

  /* ------------------------------------------------------------------
     دمج المكرر (إعادة المادة): نحتفظ بأفضل تقدير
     ------------------------------------------------------------------ */
  function dedupe(rows, scale) {
    var groups = {}, order = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      var key = r.code || ('name:' + r.name.toLowerCase());
      if (!groups[key]) { groups[key] = []; order.push(key); }
      groups[key].push(r);
    }
    var out = [];
    for (var k = 0; k < order.length; k++) {
      var list = groups[order[k]].slice();
      if (list.length === 1) { list[0].duplicate = false; list[0].checked = true; out.push(list[0]); continue; }
      list.sort(function (a, b) {
        var pa = gradePoints(a.grade, scale), pb = gradePoints(b.grade, scale);
        if (pa == null) pa = -1;
        if (pb == null) pb = -1;
        if (pb !== pa) return pb - pa;
        return (Number(b.weight) || 0) - (Number(a.weight) || 0);
      });
      for (var j = 0; j < list.length; j++) {
        list[j].duplicate = list.length > 1;
        list[j].checked = j === 0;
        list[j].duplicateOf = list.length - 1;
        out.push(list[j]);
      }
    }
    return out;
  }

  function toCourse(row, scale, system) {
    var course = {
      code: row.code || '',
      name: row.name || row.code || 'مادة',
      weight: row.weight === '' || row.weight == null ? '' : String(row.weight),
      status: 'done',
      grade: row.grade || '',
      percent: '',
      cwScore: '',
      cwMax: '',
      finalMax: ''
    };
    if (system === 'pct') {
      var pct = gradePercent(row.grade, scale);
      course.percent = pct == null ? '' : String(Math.round(pct * 10) / 10);
    }
    return course;
  }

  function summary(rows) {
    var total = rows.length, ok = 0, dup = 0, flagged = 0, checked = 0;
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].ok) ok++;
      if (rows[i].duplicate) dup++;
      if (rows[i].checked) checked++;
      if (rows[i].flags.length) flagged++;
    }
    return { total: total, ok: ok, duplicates: dup, flagged: flagged, checked: checked };
  }

  var api = {
    GRADES: GRADES,
    nfkc: nfkc,
    isGrade: isGrade,
    isCode: isCode,
    canonCode: canonCode,
    gradePoints: gradePoints,
    gradePercent: gradePercent,
    rowFromCells: rowFromCells,
    rowFromOrderedCells: rowFromOrderedCells,
    fuzzyGrade: fuzzyGrade,
    rowFromLine: rowFromLine,
    rowsFromTextItems: rowsFromTextItems,
    rowsFromOcrText: rowsFromOcrText,
    rowsFromOcrWords: rowsFromOcrWords,
    dedupe: dedupe,
    toCourse: toCourse,
    summary: summary
  };

  global.GPAImport = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
