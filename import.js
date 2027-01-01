/* =====================================================================
   استيراد المواد من صورة أو PDF — قراءة على الجهاز فقط
   الملف ده مستقل عن الصفحة: بيصدّر window.GPAImport
   (وبيشتغل في Node كمان عشان الاختبارات)
   ===================================================================== */
(function (global) {
  'use strict';

  /* اللغة: نفس قاموس الصفحة. لو مش موجود (تشغيل في Node) النص بيفضل زي ما هو. */
  function T(s){ return (typeof global.__gpaT === 'function') ? global.__gpaT(s) : s; }

  var GRADES = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C-', 'C', 'D+', 'D-', 'D', 'F', 'P', 'W', 'I'];
  var CODE_RE = /^([A-Za-z]{1,4})\s*-?\s*(\d{2,4})$/;
  var NUM_RE = /^\d{1,3}(\.\d{1,2})?$/;
  var TYPE_LETTERS = { C: 'C', E: 'E', M: 'M', R: 'R', O: 'O' };

  /* حدود أمان للصور: صورة واحدة بأبعاد غريبة كانت بتوقّع التاب على الموبايل
     (كانفاس 2200×82560). بنرفض الأبعاد المستحيلة قبل فك التشفير، وبنصغّر
     أي صورة كبيرة لمساحة آمنة قبل ما تتقرا.
     لو مقدرناش نقرا أبعاد صورة معروفة (JPEG مثلاً) بنرفضها بدل ما نفكها
     بالحجم الكامل ونتحقق بعدها: فك التشفير نفسه هو اللي بياكل الذاكرة. */
  var IMAGE_LIMITS = {
    maxSide: 8000,          // أقصى ضلع بعد التصغير
    maxPixels: 16000000,    // أقصى مساحة بعد التصغير (16 ميجابكسل)
    rejectSide: 16000,      // أقصى ضلع في الملف الأصلي
    rejectPixels: 40000000, // أقصى مساحة في الملف الأصلي (40 ميجابكسل)
    rejectRatio: 12,        // أقصى نسبة بين الطول والعرض
    headerBytes: 1048576    // بنقرا أول ميجا من الملف عشان نلاقي هيدر الصورة
  };

  /* أبعاد الصورة من أول بايتات الملف، من غير فك تشفير كامل */
  function parseImageSize(bytes) {
    if (!bytes || bytes.length < 24) return null;
    function u16(o) { return (bytes[o] << 8) | bytes[o + 1]; }
    function u32(o) {
      return ((bytes[o] << 24) | (bytes[o + 1] << 16) | (bytes[o + 2] << 8) | bytes[o + 3]) >>> 0;
    }
    // PNG: لازم أول شانك يكون IHDR بطول 13، وإلا الأبعاد مش موثوقة
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
      var ihdr = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
      if (ihdr !== 'IHDR' || u32(8) !== 13) return { format: 'png', width: 0, height: 0 };
      return { format: 'png', width: u32(16), height: u32(20) };
    }
    // GIF
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) {
      return { format: 'gif', width: bytes[6] | (bytes[7] << 8), height: bytes[8] | (bytes[9] << 8) };
    }
    // BMP
    if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
      return { format: 'bmp', width: u32(18), height: Math.abs(u32(22) | 0) };
    }
    // JPEG: بنمشي على المقاطع لحد ما نلاقي SOFn
    if (bytes[0] === 0xff && bytes[1] === 0xd8) {
      var i = 2;
      while (i + 9 < bytes.length) {
        if (bytes[i] !== 0xff) { i++; continue; }
        var marker = bytes[i + 1];
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue; }
        var len = u16(i + 2);
        if (len < 2) break;
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
          return { format: 'jpeg', width: u16(i + 7), height: u16(i + 5) };
        }
        i += 2 + len;
      }
      return { format: 'jpeg', width: 0, height: 0 };
    }
    // WebP
    if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
        bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) {
      var chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
      if (chunk === 'VP8X') {
        return {
          format: 'webp',
          width: 1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16)),
          height: 1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16))
        };
      }
      if (chunk === 'VP8 ') {
        return { format: 'webp', width: (bytes[26] | (bytes[27] << 8)) & 0x3fff, height: (bytes[28] | (bytes[29] << 8)) & 0x3fff };
      }
      if (chunk === 'VP8L') {
        var b0 = bytes[21], b1 = bytes[22], b2 = bytes[23], b3 = bytes[24];
        return {
          format: 'webp',
          width: 1 + (((b1 & 0x3f) << 8) | b0),
          height: 1 + (((b3 & 0xf) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6))
        };
      }
      return { format: 'webp', width: 0, height: 0 };
    }
    return null;
  }

  function imageTooBig(w, h) {
    return w * h > IMAGE_LIMITS.rejectPixels || Math.max(w, h) > IMAGE_LIMITS.rejectSide;
  }

  function tooBigMessage(w, h) {
    return T('أبعاد الصورة ') + w + '×' + h + T(' أكبر من اللي ينفع يتقرا على الجهاز. صغّرها أو صوّر الجدول لوحده.');
  }

  function unknownSizeMessage() {
    return T('مش قادر أتأكد من أبعاد الصورة دي، فمش هفتحها. حوّلها لـ JPG أو PNG عادي وجرب تاني.');
  }

  /* أخطاء الحدود دي رسالتها للمستخدم جاهزة: الصفحة بتعرضها زي ما هي
     بدل ما تلفها في «مش عارف أقرا الملف» */
  function guardError(message) {
    var err = new Error(message);
    err.guard = true;
    return err;
  }

  /* بنقرا أبعاد الملف قبل فك التشفير. لو الأبعاد مستحيلة، بنرفض بهدوء
     بدل ما المتصفح يحاول يفك صورة بمئات الميجابايت ويقع.
     صورة معروفة النوع ومقدرناش نقرا أبعادها = بنرفضها كمان (fail closed)،
     لأن فك التشفير هو الخطوة اللي بتاكل الذاكرة، ومينفعش نأجل التحقق لبعدها. */
  function checkImageSize(blob) {
    if (!blob || typeof blob.slice !== 'function') return Promise.resolve(null);
    var head = Math.min(blob.size || 0, IMAGE_LIMITS.headerBytes);
    return blob.slice(0, head).arrayBuffer().then(function (buf) {
      var info = parseImageSize(new Uint8Array(buf));
      if (!info) return null;
      if (!info.width || !info.height) throw guardError(unknownSizeMessage());
      if (imageTooBig(info.width, info.height)) throw guardError(tooBigMessage(info.width, info.height));
      var ratio = info.width / info.height;
      if (ratio > IMAGE_LIMITS.rejectRatio || ratio < 1 / IMAGE_LIMITS.rejectRatio) {
        throw guardError(T('الصورة أبعادها غريبة (') + info.width + '×' + info.height + T(') — صوّر صفحة الترانزكريبت عادية.'));
      }
      return info;
    });
  }

  /* المقاس اللي هنشتغل عليه: نفس منطق التكبير/التصغير القديم، وبعده سقف أمان */
  function targetSize(w0, h0) {
    w0 = Math.max(1, Math.round(w0 || 0));
    h0 = Math.max(1, Math.round(h0 || 0));
    var scale = 1;
    if (w0 < 1600) scale = Math.min(3, 2200 / w0);
    else if (w0 > 3200) scale = 2600 / w0;
    var w = Math.max(1, Math.round(w0 * scale)), h = Math.max(1, Math.round(h0 * scale));
    var side = Math.max(w, h);
    if (side > IMAGE_LIMITS.maxSide) {
      var f = IMAGE_LIMITS.maxSide / side;
      w = Math.max(1, Math.round(w * f)); h = Math.max(1, Math.round(h * f));
    }
    var px = w * h;
    if (px > IMAGE_LIMITS.maxPixels) {
      var f2 = Math.sqrt(IMAGE_LIMITS.maxPixels / px);
      w = Math.max(1, Math.round(w * f2)); h = Math.max(1, Math.round(h * f2));
    }
    return { w: w, h: h, scale: w / w0 };
  }

  function nfkc(s) {
    s = String(s == null ? '' : s);
    try { s = s.normalize('NFKC'); } catch (e) { /* متصفح قديم */ }
    return s
      .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
      .replace(/[\uFB50-\uFDFF\uFE70-\uFEFF]/g, function (ch) {
        try { return ch.normalize('NFKC'); } catch (e) { return ch; }
      })
      .replace(/[\u0660-\u0669]/g, function (d) { return String(T('٠١٢٣٤٥٦٧٨٩').indexOf(d)); })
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

    // لو كود المادة اتجمع مع الاسم بسبب تقارب أعمدة الـ PDF، افصله من الاسم
    if (!row.code && row.name) {
      var gluedCode = row.name.match(/\b([A-Za-z]{1,4})\s?-?\s?(\d{2,4})\b/);
      if (gluedCode) {
        row.code = canonCode(gluedCode[1] + ' ' + gluedCode[2]);
        row.name = row.name.replace(gluedCode[0], ' ').replace(/\s+/g, ' ').trim();
      }
    }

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
    if (raw === T('م')) return 'P';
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
      name: row.name || row.code || T('مادة'),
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

  /* =====================================================================
     مسار الصور: تحضير الصورة ثم قراءتين (إنجليزي للتقديرات والأكواد،
     عربي للأسماء) ثم تجميع الكلمات في أعمدة وصفوف بثقة لكل خانة.

     ملاحظات مبنية على قياس فعلي (مش تخمين):
     - قراءة الصفحة بـ eng+ara مع بعض بتحوّل الأكواد والتقديرات اللاتينية
       لأرقام عربية (BS 101 تبقى "85 1")، فبنقرا مرتين كل مرة بلغة.
     - تحويل الصورة لأبيض وأسود قبل القراءة بيقلل الدقة (جربنا Otsu
       وSauvola على صور مصورة: الأكواد نزلت من 68/72 لـ 57 و50).
       فبنقرا الصورة رمادي، والتحويل الثنائي بيستخدم بس في تحليل الميل
       وكشف حدود الجدول.
     - تعديل الميل (deskew) هو اللي بيفرق فعلاً في الصور المصورة بإيد.
     ===================================================================== */

  function median(arr) {
    if (!arr || !arr.length) return 0;
    var a = arr.slice().sort(function (x, y) { return x - y; });
    var m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  function hasArabic(s) {
    return /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(String(s == null ? '' : s));
  }

  function stripMarks(s) {
    return String(s == null ? '' : s).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim();
  }

  function normWord(w) {
    var bb = (w && w.bbox) || {};
    var x0 = Number(bb.x0), x1 = Number(bb.x1), y0 = Number(bb.y0), y1 = Number(bb.y1);
    if (!isFinite(x0) || !isFinite(y0) || !isFinite(x1) || !isFinite(y1)) return null;
    var t = stripMarks(w.text);
    if (!t) return null;
    return {
      t: t,
      conf: typeof w.confidence === 'number' ? w.confidence : 0,
      x0: x0, x1: x1, y0: y0, y1: y1,
      cx: (x0 + x1) / 2, cy: (y0 + y1) / 2,
      h: Math.max(1, y1 - y0)
    };
  }

  function wordsFromBlocks(blocks) {
    var out = [];
    (blocks || []).forEach(function (b) {
      (b.paragraphs || []).forEach(function (p) {
        (p.lines || []).forEach(function (l) {
          (l.words || []).forEach(function (w) {
            var n = normWord(w);
            if (n) out.push(n);
          });
        });
      });
    });
    return out;
  }

  /* ---------- صفوف (شرائط أفقية) ---------- */

  function groupBands(words, tolFactor) {
    var list = (words || []).slice().sort(function (a, b) { return a.cy - b.cy; });
    if (!list.length) return [];
    var tol = Math.max(4, median(list.map(function (w) { return w.h; })) * (tolFactor || 0.85));
    var bands = [];
    for (var i = 0; i < list.length; i++) {
      var w = list[i], band = null;
      for (var j = bands.length - 1; j >= 0 && j >= bands.length - 5; j--) {
        if (Math.abs(bands[j].cy - w.cy) <= tol) { band = bands[j]; break; }
      }
      if (!band) { band = { cy: w.cy, words: [] }; bands.push(band); }
      band.words.push(w);
      band.cy = (band.cy * (band.words.length - 1) + w.cy) / band.words.length;
    }
    bands.forEach(function (b) {
      b.y0 = Math.min.apply(null, b.words.map(function (w) { return w.y0; }));
      b.y1 = Math.max.apply(null, b.words.map(function (w) { return w.y1; }));
    });
    return bands;
  }

  /* ---------- خلايا الصف ثم أعمدة ----------
     الخطوة الأولى: كل صف (شريط) بيتقسم لخلايا حسب الفراغات بين الكلمات.
     ده أدق من تجميع الكلمات كلها مع بعض، لأن كلمة عربي مقروءة غلط ممكن
     تكون عريضة وتخرب تقسيم الأعمدة على مستوى الصفحة كلها.
     ------------------------------------------------------------ */

  function splitBandCells(band, tolFactor) {
    var ws = (band.words || []).slice().sort(function (a, b) { return a.x0 - b.x0; });
    if (!ws.length) return [];
    var h = median(ws.map(function (w) { return w.h; })) || 12;
    // الفصل بين الخلايا بالفراغ بين حواف الكلمات، مش بمراكزها
    var gap = Math.max(h * (tolFactor || 0.95), 6);
    var cells = [], cur = null, prevX1 = null;
    ws.forEach(function (w) {
      if (cur && (w.x0 - prevX1) <= gap) { cur.words.push(w); prevX1 = Math.max(prevX1, w.x1); }
      else { cur = { words: [w] }; cells.push(cur); prevX1 = w.x1; }
    });
    cells.forEach(function (c) {
      c.rtl = c.words.some(function (w) { return hasArabic(w.t); });
      c.words.sort(function (a, b) { return c.rtl ? b.cx - a.cx : a.cx - b.cx; });
      c.text = joinCell(c.words, c.rtl);
      c.conf = Math.round(c.words.reduce(function (s, w) { return s + w.conf; }, 0) / c.words.length);
      c.x0 = Math.min.apply(null, c.words.map(function (w) { return w.x0; }));
      c.x1 = Math.max.apply(null, c.words.map(function (w) { return w.x1; }));
      c.cx = c.words.reduce(function (s, w) { return s + w.cx; }, 0) / c.words.length;
      c.h = median(c.words.map(function (w) { return w.h; }));
      c.width = Math.max(1, c.x1 - c.x0);
    });
    return cells;
  }

  function clusterCellCenters(cellLists, tolFactor) {
    var all = [];
    (cellLists || []).forEach(function (cells, bandIdx) {
      (cells || []).forEach(function (c) {
        c.band = bandIdx;
        all.push(c);
      });
    });
    if (!all.length) return [];
    var h = median(all.map(function (c) { return c.h; })) || 12;
    var tol = Math.max(h * (tolFactor || 1.1), 10);
    all.sort(function (a, b) { return a.cx - b.cx; });
    var cols = [], cur = null, prevCx = null;
    all.forEach(function (c) {
      if (cur && (c.cx - prevCx) <= tol) cur.cells.push(c);
      else { cur = { cells: [c] }; cols.push(cur); }
      prevCx = c.cx;
    });
    cols.forEach(function (col) {
      col.x0 = Math.min.apply(null, col.cells.map(function (c) { return c.x0; }));
      col.x1 = Math.max.apply(null, col.cells.map(function (c) { return c.x1; }));
      col.cx = col.cells.reduce(function (s, c) { return s + c.cx; }, 0) / col.cells.length;
      var seen = {};
      col.cells.forEach(function (c) { seen[c.band] = 1; });
      col.bands = Object.keys(seen).length;
      col.width = Math.max(1, col.x1 - col.x0);
    });
    return cols;
  }

  function scoreColumn(col) {
    var st = { n: 0, grade: 0, code: 0, num: 0, letter: 0, arabic: 0, bands: col.bands || 0, width: col.width };
    col.cells.forEach(function (c) {
      if (!c.text) return;
      st.n++;
      if (fuzzyGrade(c.text)) st.grade++;
      if (isCode(c.text) || /[A-Za-z]{1,4}\s?-?\s?\d{2,4}/.test(c.text)) st.code++;
      if (/^\d{1,2}$/.test(c.text) && Number(c.text) > 0 && Number(c.text) <= 12) st.num++;
      if (c.text.length === 1 && /^[CEMRO]$/i.test(c.text)) st.letter++;
      if (hasArabic(c.text)) st.arabic++;
    });
    return st;
  }

  /* اختيار الأعمدة: التقدير أولاً (أوضح بصمة)، وبعده الكود، وبعده الوزن */
  function pickLatinRoles(cols, stats, nBands, pageWidth) {
    var roles = { grade: -1, code: -1, weight: -1 };
    var used = {};
    var minHits = Math.max(2, Math.ceil(nBands * 0.3));
    var maxWidth = pageWidth * 0.28;

    function best(key, min) {
      var idx = -1, score = 0;
      stats.forEach(function (s, i) {
        if (used[i]) return;
        if (s.width > maxWidth) return;
        var v = s[key];
        if (v > score) { score = v; idx = i; }
      });
      return (idx >= 0 && score >= min) ? idx : -1;
    }

    roles.grade = best('grade', minHits);
    if (roles.grade >= 0) used[roles.grade] = 1;
    roles.code = best('code', minHits);
    if (roles.code >= 0) used[roles.code] = 1;
    roles.weight = best('num', minHits);
    if (roles.weight >= 0) used[roles.weight] = 1;
    return roles;
  }

  function cleanGradeCell(s) {
    var raw = stripMarks(s);
    if (!raw) return '';
    var g = fuzzyGrade(raw);
    if (g) return g;
    var parts = raw.split(/\s+/);
    for (var i = 0; i < parts.length; i++) {
      var p = fuzzyGrade(parts[i]);
      if (p) return p;
    }
    return '';
  }

  function cleanCodeCell(s) {
    var raw = stripMarks(s);
    if (!raw) return '';
    if (isCode(raw)) return canonCode(raw);
    var m = raw.match(/([A-Za-z]{1,4})\s?-?\s?(\d{2,4})/);
    return m ? canonCode(m[1] + ' ' + m[2]) : '';
  }

  function cleanWeightCell(s) {
    var raw = stripMarks(s);
    if (!raw) return '';
    var m = raw.match(/\d{1,2}/);
    if (!m) return '';
    var n = Number(m[0]);
    return n > 0 && n <= 12 ? String(n) : '';
  }

  /* ---------- دمج القراءتين في صفوف ---------- */

  function rowsFromPasses(engWords, araWords, opts) {
    opts = opts || {};
    var dbg = opts.debug || null;
    var engBands = groupBands(engWords);
    var araBands = groupBands(araWords);
    if (!engBands.length) return [];

    var engCells = engBands.map(function (b) { return splitBandCells(b); });
    var araCells = araBands.map(function (b) { return splitBandCells(b); });

    var pageW = 0;
    (engWords || []).forEach(function (w) { if (w.x1 > pageW) pageW = w.x1; });
    (araWords || []).forEach(function (w) { if (w.x1 > pageW) pageW = w.x1; });

    var cols = clusterCellCenters(engCells);
    var stats = cols.map(scoreColumn);
    var roles = pickLatinRoles(cols, stats, engBands.length, pageW || 1);

    if (dbg) {
      dbg.engWords = (engWords || []).length;
      dbg.araWords = (araWords || []).length;
      dbg.engBands = engBands.length;
      dbg.araBands = araBands.length;
      dbg.cols = stats.map(function (s, i) {
        return { i: i, x0: Math.round(cols[i].x0), x1: Math.round(cols[i].x1),
                 bands: s.bands, grade: s.grade, code: s.code, num: s.num,
                 arabic: s.arabic, width: Math.round(s.width) };
      });
      dbg.roles = roles;
    }

    // ربط شريط العربي بأقرب شريط إنجليزي (أكبر تداخل رأسي)
    function matchAraBand(engBand) {
      var best = -1, bestOverlap = 0;
      for (var i = 0; i < araBands.length; i++) {
        var a = araBands[i];
        var ov = Math.min(engBand.y1, a.y1) - Math.max(engBand.y0, a.y0);
        if (ov > bestOverlap) { bestOverlap = ov; best = i; }
      }
      var minH = engBand.y1 - engBand.y0;
      return bestOverlap > Math.max(3, minH * 0.35) ? best : -1;
    }

    function cellForRole(cells, role) {
      if (role < 0) return null;
      var col = cols[role];
      var hit = null, bestDist = Infinity;
      cells.forEach(function (c) {
        var pad = c.h * 0.5;
        if (c.cx >= col.x0 - pad && c.cx <= col.x1 + pad) {
          var d = Math.abs(c.cx - col.cx);
          if (d < bestDist) { bestDist = d; hit = c; }
        }
      });
      return hit;
    }

    function inLatinColumn(word, cells) {
      for (var r = 0; r < 3; r++) {
        var role = [roles.grade, roles.code, roles.weight][r];
        if (role < 0) continue;
        var col = cols[role];
        if (word.cx >= col.x0 - word.h * 0.5 && word.cx <= col.x1 + word.h * 0.5) return true;
      }
      return false;
    }

    var rows = [];
    for (var bi = 0; bi < engBands.length; bi++) {
      var e = engCells[bi];
      var ai = matchAraBand(engBands[bi]);
      var a = ai >= 0 ? araCells[ai] : null;
      var row = { code: '', name: '', weight: '', grade: '', type: '', flags: [], conf: {} };

      var gCell = cellForRole(e, roles.grade);
      var cCell = cellForRole(e, roles.code);
      var wCell = cellForRole(e, roles.weight);
      if (cCell && !cleanCodeCell(cCell.text)) cCell = null;
      if (gCell) { row.grade = cleanGradeCell(gCell.text); row.conf.grade = gCell.conf; }
      if (cCell) { row.code = cleanCodeCell(cCell.text); row.conf.code = cCell.conf; }
      if (wCell) { row.weight = cleanWeightCell(wCell.text); row.conf.weight = wCell.conf; }

      // شبكة أمان: لو خانة فاضية، دوّر في خلايا نفس الصف
      if (!row.grade || !row.code || !row.weight) {
        e.forEach(function (cell) {
          if (!row.grade && fuzzyGrade(cell.text)) { row.grade = cleanGradeCell(cell.text); row.conf.grade = cell.conf; }
          else if (!row.code) { var cc = cleanCodeCell(cell.text); if (cc) { row.code = cc; row.conf.code = cell.conf; } }
          else if (!row.weight && /^\d{1,2}$/.test(cell.text) && !row.weight) {
            var wv = cleanWeightCell(cell.text);
            if (wv) { row.weight = wv; row.conf.weight = cell.conf; }
          }
        });
      }

      // الاسم: الكلمات العربي في الصف اللي مش داخلة في أعمدة الكود/الوزن/التقدير
      var nameWords = [], nameConf = 0;
      if (a) {
        a.forEach(function (cell) {
          cell.words.forEach(function (w) {
            if (!hasArabic(w.t)) return;
            if (inLatinColumn(w, e)) return;
            nameWords.push(w);
          });
        });
      }
      if (nameWords.length) {
        nameWords.sort(function (p, q) { return q.cx - p.cx; });
        row.name = joinCell(nameWords, true);
        nameConf = Math.round(nameWords.reduce(function (s, w) { return s + w.conf; }, 0) / nameWords.length);
        row.conf.name = nameConf;
      } else if (e.length) {
        // ترانزكريبت إنجليزي أو القراءة العربية فشلت: أطول خلية مش مستخدمة
        var longest = null;
        e.forEach(function (cell) {
          if (!cell.text) return;
          if (cell === gCell || cell === cCell || cell === wCell) return;
          if (isCode(cell.text) || fuzzyGrade(cell.text)) return;
          if (!longest || cell.text.length > longest.text.length) longest = cell;
        });
        if (longest) { row.name = longest.text; row.conf.name = longest.conf; }
      }

      rows.push(withConfidence(finishRow(row)));
    }

    // شبكة أمان أخيرة: مفيش أعمدة مفهومة → الطريقة القديمة
    if (!rows.filter(function (r) { return r.ok; }).length) {
      var legacy = [];
      engBands.forEach(function (band) {
        if (band.words.length < 2) return;
        legacy.push(withConfidence(rowFromOrderedCells(band.words.map(function (w) {
          return { s: w.t, x: w.cx };
        }))));
      });
      if (legacy.filter(function (r) { return r.ok; }).length > rows.filter(function (r) { return r.ok; }).length) {
        rows = legacy;
      }
    }

    var final = dropNonCourses(rows);
    if (dbg) dbg.rows = final.length;
    return final;
  }

  function joinCell(words, rtl) {
    var s = '', prev = null;
    for (var i = 0; i < words.length; i++) {
      var w = words[i];
      if (!prev) { s = w.t; prev = w; continue; }
      var gap = rtl ? (prev.x0 - w.x1) : (w.x0 - prev.x1);
      var tight = gap < Math.max(2, (prev.h || 12) * 0.3);
      if (tight && /^[+\-]$/.test(w.t)) s += w.t;
      else s += ' ' + w.t;
      prev = w;
    }
    return s.trim();
  }

  var HEADER_RE = /المجموع|المعدل|الفصل|الطالب|الجامعة|المعهد|كود المادة|اسم المادة|الوحدات|التقدير|الساعات|الرمز|الدرجة/;

  function dropNonCourses(rows) {
    return rows.filter(function (r) {
      var looksHeader = HEADER_RE.test(r.name || '') && !r.grade;
      if (looksHeader) return false;
      if (!r.code && !r.grade && !r.weight) return false;
      return true;
    });
  }

  function withConfidence(row) {
    var thresholds = { grade: 55, code: 55, weight: 55, name: 45 };
    ['grade', 'code', 'weight', 'name'].forEach(function (f) {
      var conf = row.conf && row.conf[f];
      if (!row[f] || conf == null) return;
      if (conf < thresholds[f]) row.flags.push('low' + f);
    });
    row.lowConfidence = row.flags.some(function (f) { return f.indexOf('low') === 0; });
    return row;
  }

  /* =====================================================================
     تحضير الصورة في المتصفح: رمادي، تعديل ميل، كشف حدود الجدول
     ===================================================================== */

  function loadImageEl(source) {
    return new Promise(function (resolve, reject) {
      var url = typeof source === 'string' ? source : URL.createObjectURL(source);
      var img = new Image();
      img.onload = function () {
        if (typeof source !== 'string') URL.revokeObjectURL(url);
        resolve(img);
      };
      img.onerror = function () {
        if (typeof source !== 'string') URL.revokeObjectURL(url);
        reject(new Error(T('الصورة مش مقروءة')));
      };
      img.src = url;
    });
  }

  function loadBitmap(source, plan) {
    if (typeof createImageBitmap === 'function' && typeof Blob !== 'undefined' && source instanceof Blob) {
      // فك التشفير بالمقاس النهائي على طول: الصورة الكبيرة مش بتتحجز كاملة في الذاكرة
      var opts = (plan && plan.w > 0 && plan.h > 0)
        ? { resizeWidth: plan.w, resizeHeight: plan.h, resizeQuality: 'high' }
        : undefined;
      return createImageBitmap(source, opts).catch(function () { return loadImageEl(source); });
    }
    return loadImageEl(source);
  }

  function grayFromCanvas(canvas) {
    var ctx = canvas.getContext('2d');
    var w = canvas.width, h = canvas.height;
    var data = ctx.getImageData(0, 0, w, h).data;
    var out = new Float32Array(w * h);
    for (var i = 0, p = 0; i < out.length; i++, p += 4) {
      out[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
    }
    return out;
  }

  function otsuArray(gray) {
    var hist = new Uint32Array(256);
    var i;
    for (i = 0; i < gray.length; i++) {
      var v = gray[i] < 0 ? 0 : (gray[i] > 255 ? 255 : gray[i] | 0);
      hist[v]++;
    }
    var total = gray.length, sum = 0;
    for (i = 0; i < 256; i++) sum += i * hist[i];
    var sumB = 0, wB = 0, best = -1, thr = 128;
    for (i = 0; i < 256; i++) {
      wB += hist[i];
      if (!wB) continue;
      var wF = total - wB;
      if (!wF) break;
      sumB += i * hist[i];
      var mB = sumB / wB, mF = (sum - sumB) / wF;
      var v2 = wB * wF * (mB - mF) * (mB - mF);
      if (v2 > best) { best = v2; thr = i; }
    }
    return thr;
  }

  function grayStats(gray) {
    var hist = new Uint32Array(256);
    for (var i = 0; i < gray.length; i++) {
      var v = gray[i] < 0 ? 0 : (gray[i] > 255 ? 255 : gray[i] | 0);
      hist[v]++;
    }
    var total = gray.length, acc = 0, p2 = 0, p98 = 255, medianV = 128;
    var seen = false;
    for (var g = 0; g < 256; g++) {
      acc += hist[g];
      if (!seen && acc >= total * 0.02) { p2 = g; seen = true; }
      if (acc >= total * 0.5 && medianV === 128) medianV = g;
      if (acc >= total * 0.98) { p98 = g; break; }
    }
    return { p2: p2, p98: p98, median: medianV };
  }

  function shearScore(bin, w, h, t) {
    var off = t < 0 ? Math.ceil(-t * w) : 0;
    var size = h + Math.ceil(Math.abs(t) * w) + 2;
    var prof = new Float32Array(size);
    for (var y = 0; y < h; y++) {
      var row = y * w;
      for (var x = 0; x < w; x++) {
        if (!bin[row + x]) continue;
        var yy = y + Math.round(t * x) + off;
        if (yy >= 0 && yy < size) prof[yy]++;
      }
    }
    var mean = 0, i;
    for (i = 0; i < size; i++) mean += prof[i];
    mean /= size;
    var v = 0;
    for (i = 0; i < size; i++) { var d = prof[i] - mean; v += d * d; }
    return v / size;
  }

  /* زاوية الميل بالدرجات (موجب = عكس عقارب الساعة)، زي rotate بتاعة PIL */
  function estimateSkew(gray, w, h) {
    var step = Math.max(1, Math.round(w / 500));
    var sw = Math.floor(w / step), sh = Math.floor(h / step);
    if (sw < 60 || sh < 30) return 0;
    var small = new Float32Array(sw * sh);
    for (var y = 0; y < sh; y++) {
      for (var x = 0; x < sw; x++) small[y * sw + x] = gray[(y * step) * w + (x * step)];
    }
    var thr = otsuArray(small);
    var bin = new Uint8Array(sw * sh);
    for (var i = 0; i < small.length; i++) bin[i] = small[i] < thr ? 1 : 0;

    var maxT = Math.tan(10 * Math.PI / 180);
    var coarse = maxT / 20;
    var bestT = 0, bestScore = -1, t;
    for (t = -maxT; t <= maxT + 1e-9; t += coarse) {
      var s = shearScore(bin, sw, sh, t);
      if (s > bestScore) { bestScore = s; bestT = t; }
    }
    for (t = bestT - coarse; t <= bestT + coarse + 1e-9; t += coarse / 4) {
      var s2 = shearScore(bin, sw, sh, t);
      if (s2 > bestScore) { bestScore = s2; bestT = t; }
    }
    var deg = Math.atan(bestT) * 180 / Math.PI;
    return Math.abs(deg) < 0.35 ? 0 : deg;
  }

  /* دوران الصورة عكس عقارب الساعة بـ ccwDeg */
  function rotateCanvas(canvas, ccwDeg) {
    var rad = -ccwDeg * Math.PI / 180; // canvas rotate موجب = مع عقارب الساعة
    var w = canvas.width, h = canvas.height;
    var cos = Math.abs(Math.cos(rad)), sin = Math.abs(Math.sin(rad));
    var out = document.createElement('canvas');
    out.width = Math.ceil(w * cos + h * sin);
    out.height = Math.ceil(w * sin + h * cos);
    var ctx = out.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.translate(out.width / 2, out.height / 2);
    ctx.rotate(rad);
    ctx.drawImage(canvas, -w / 2, -h / 2);
    return out;
  }

  /* حدود الجدول: صفوف فيها خط أفقي طويل. بترجع null لو مفيش جدول واضح. */
  function detectTableBox(gray, w, h) {
    var thr = otsuArray(gray);
    var minLen = Math.round(w * 0.22);
    var ruleRows = [];
    for (var y = 0; y < h; y++) {
      var row = y * w, run = 0, best = 0;
      for (var x = 0; x < w; x++) {
        if (gray[row + x] < thr) { run++; if (run > best) best = run; }
        else run = 0;
      }
      if (best >= minLen) ruleRows.push(y);
    }
    if (ruleRows.length < 3) return null;
    var groups = [], cur = [ruleRows[0]];
    var joinGap = Math.max(2, Math.round(h * 0.012));
    for (var i = 1; i < ruleRows.length; i++) {
      if (ruleRows[i] - cur[cur.length - 1] <= joinGap) cur.push(ruleRows[i]);
      else { groups.push(cur); cur = [ruleRows[i]]; }
    }
    groups.push(cur);
    if (groups.length < 3) return null;
    var top = groups[0][0], bottom = groups[groups.length - 1][groups[groups.length - 1].length - 1];
    if (bottom - top < h * 0.08) return null;

    var minX = w, maxX = 0;
    for (var yy = top; yy <= bottom; yy++) {
      for (var xx = 0; xx < w; xx++) {
        if (gray[yy * w + xx] < thr) {
          if (xx < minX) minX = xx;
          if (xx > maxX) maxX = xx;
        }
      }
    }
    if (maxX <= minX) return null;
    var mx = Math.round(w * 0.02), my = Math.round(h * 0.01);
    var box = {
      x: Math.max(0, minX - mx),
      y: Math.max(0, top - my),
      w: Math.min(w, maxX + mx) - Math.max(0, minX - mx),
      h: Math.min(h, bottom + my) - Math.max(0, top - my)
    };
    var areaFrac = (box.w * box.h) / (w * h);
    if (areaFrac < 0.12 || areaFrac > 0.94) return null;
    return box;
  }

  function canvasToBlob(canvas) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (b) { b ? resolve(b) : reject(new Error(T('مش قادر أجهّز الصورة'))); }, 'image/png');
    });
  }

  function preprocess(source, progress) {
    progress = progress || function () {};
    var isBlob = typeof Blob !== 'undefined' && source instanceof Blob;
    return (isBlob ? checkImageSize(source) : Promise.resolve(null)).then(function (info) {
    var plan = (info && info.width && info.height) ? targetSize(info.width, info.height) : null;
    return loadBitmap(source, plan).then(function (img) {
      var w0 = img.width || img.naturalWidth, h0 = img.height || img.naturalHeight;
      if (!w0 || !h0) throw new Error(T('الصورة مش مقروءة'));
      if (!plan) {
        // نوع مش معروف قبل فك التشفير (HEIC مثلًا): بنتحقق بعد ما نعرف الأبعاد
        if (imageTooBig(w0, h0)) throw new Error(tooBigMessage(w0, h0));
        plan = targetSize(w0, h0);
      }

      var scale = plan.scale;
      var cw = plan.w, ch = plan.h;

      var canvas = document.createElement('canvas');
      canvas.width = cw; canvas.height = ch;
      var ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, cw, ch);
      ctx.drawImage(img, 0, 0, cw, ch);

      var gray = grayFromCanvas(canvas);
      var stats = grayStats(gray);
      var contrast = false, brightened = false;
      // تمديد التباين بحذر: بس لما الصورة فعلاً باهتة (فرق الأطراف ضيق)
      if (stats.median < 120 && stats.p98 > 40) {
        // صورة ضلمة: نرفع الإضاءة بجاما قبل أي حاجة
        var gamma = stats.median < 60 ? 0.55 : 0.75;
        for (var gi = 0; gi < gray.length; gi++) {
          var gv = gray[gi] / 255;
          gray[gi] = Math.pow(gv > 0 ? gv : 0, gamma) * 255;
        }
        stats = grayStats(gray);
        brightened = true;
      }
      // تمديد تباين خفيف جداً وبس للصور الباهتة فعلاً (فرق الأطراف < 60)
      if (stats.p98 - stats.p2 < 60 && stats.p98 > stats.p2 + 10) {
        var lo = stats.p2, hi = stats.p98;
        for (var i = 0; i < gray.length; i++) {
          var v = 8 + (gray[i] - lo) * 239 / (hi - lo);
          gray[i] = v < 0 ? 0 : (v > 255 ? 255 : v);
        }
        contrast = true;
      }

      var gcanvas = document.createElement('canvas');
      gcanvas.width = cw; gcanvas.height = ch;
      var gctx = gcanvas.getContext('2d');
      var id = gctx.createImageData(cw, ch);
      for (var j = 0, p = 0; j < gray.length; j++, p += 4) {
        var g = gray[j] < 0 ? 0 : (gray[j] > 255 ? 255 : gray[j] | 0);
        id.data[p] = id.data[p + 1] = id.data[p + 2] = g;
        id.data[p + 3] = 255;
      }
      gctx.putImageData(id, 0, 0);

      // estimateSkew بيرجع زاوية الميل نفسها، فالتصحيح دوران عكسها
      var skewGray = gray;
      if (!contrast) {
        var sStats = grayStats(gray);
        if (sStats.p98 > sStats.p2 + 10) {
          skewGray = new Float32Array(gray.length);
          var sLo = sStats.p2, sHi = sStats.p98;
          for (var k = 0; k < gray.length; k++) {
            var sv = (gray[k] - sLo) * 255 / (sHi - sLo);
            skewGray[k] = sv < 0 ? 0 : (sv > 255 ? 255 : sv);
          }
        }
      }
      var angle = estimateSkew(skewGray, cw, ch);
      var deskewed = gcanvas;
      if (angle !== 0 && Math.abs(angle) <= 12) {
        deskewed = rotateCanvas(gcanvas, -angle);
      }

      progress(0.08, T('بجهّز الصورة'));
      var box = null;
      var dw = deskewed.width, dh = deskewed.height;
      // لو مفيش ميل، الكانفاس الرمادي هو نفسه اللي اتقري منه: من غير قراءة تانية
      var dgray = (deskewed === gcanvas) ? gray : grayFromCanvas(deskewed);
      box = detectTableBox(dgray, dw, dh);

      var finalCanvas = deskewed;
      if (box) {
        // عدّ الحبر في لفة واحدة بدل لفتين على الصورة كلها
        var totalInk = 0, boxInk = 0;
        for (var by = 0; by < dh; by++) {
          var inBoxRow = by >= box.y && by < box.y + box.h;
          var rowStart = by * dw;
          var xStart = inBoxRow ? box.x : 0;
          var xEnd = inBoxRow ? Math.min(dw, box.x + box.w) : dw;
          for (var bx = 0; bx < dw; bx++) {
            if (dgray[rowStart + bx] >= 140) continue;
            totalInk++;
            if (bx >= xStart && bx < xEnd) boxInk++;
          }
        }
        if (totalInk && boxInk / totalInk < 0.6) box = null;
      }
      if (box) {
        var c2 = document.createElement('canvas');
        c2.width = box.w; c2.height = box.h;
        c2.getContext('2d').drawImage(deskewed, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h);
        finalCanvas = c2;
      }

      var meta = {
        brightened: brightened,
        angle: Math.round(angle * 100) / 100,
        cropped: !!box,
        contrast: contrast,
        size: cw + 'x' + ch,
        scale: Math.round(scale * 100) / 100
      };

      return Promise.all([canvasToBlob(finalCanvas), canvasToBlob(gcanvas)]).then(function (blobs) {
        return { blob: blobs[0], rawBlob: blobs[1], meta: meta };
      });
    });
    });
  }

  /* ---------- تشغيل القراءة ---------- */

  function readPass(getWorker, lang, blob, psm) {
    return Promise.resolve(getWorker()).then(function (w) {
      var oem = (typeof Tesseract !== 'undefined' && Tesseract.OEM && Tesseract.OEM.LSTM_ONLY) || 1;
      var prep = (typeof w.reinitialize === 'function') ? w.reinitialize(lang, oem, {}) : Promise.resolve();
      return prep.then(function () {
        return w.setParameters({ tessedit_pageseg_mode: String(psm), preserve_interword_spaces: '1' });
      }).then(function () {
        return w.recognize(blob, {}, { text: true, blocks: true });
      }).then(function (res) {
        var d = (res && res.data) || {};
        return { words: wordsFromBlocks(d.blocks), text: d.text || '' };
      });
    });
  }

  function readBoth(getWorker, blob, psm, progress) {
    progress = progress || function () {};
    var out = {};
    return readPass(getWorker, 'eng', blob, psm).then(function (eng) {
      out.eng = eng;
      progress(null, T('بقري الأكواد والتقديرات'));
      return readPass(getWorker, 'ara', blob, psm);
    }).then(function (ara) {
      out.ara = ara;
      return out;
    });
  }

  function photoRows(source, opts) {
    opts = opts || {};
    var getWorker = opts.getWorker;
    var progress = opts.onProgress || function () {};
    if (typeof getWorker !== 'function') return Promise.reject(new Error(T('محرك القراءة مش متاح')));

    var dbgInfo = opts.debug ? {} : null;
    // كل محاولة = قراءتين (إنجليزي + عربي). على موبايل بطيء الخمس محاولات
    // ممكن تعدّي دقيقتين، فبنحط سقف وقت وبنرجّع أحسن نتيجة وصلناها.
    var budgetMs = typeof opts.budgetMs === 'number' && opts.budgetMs > 0 ? opts.budgetMs : 75000;
    var startedAt = Date.now();
    var timedOut = false;
    return preprocess(source, progress).then(function (prep) {
      var attempts = [
        { blob: prep.blob, psm: 6 },
        { blob: prep.rawBlob, psm: 6 },
        { blob: prep.blob, psm: 4 },
        { blob: prep.rawBlob, psm: 4 },
        { blob: prep.rawBlob, psm: 3 }
      ];
      var best = null, i = 0;
      function next() {
        if (i >= attempts.length) return Promise.resolve(best || { rows: [], meta: prep.meta });
        if (best && Date.now() - startedAt > budgetMs) {
          timedOut = true;
          return Promise.resolve(best);
        }
        var at = attempts[i++];
        return readBoth(getWorker, at.blob, at.psm, progress).then(function (res) {
          var rows = rowsFromPasses(res.eng.words, res.ara.words, { debug: dbgInfo });
          var okCount = rows.filter(function (r) { return r.ok; }).length;
          if (!best || okCount > best.okCount) {
            best = { rows: rows, okCount: okCount, meta: prep.meta };
            if (dbgInfo) best.meta.debug = dbgInfo;
          }
          if (okCount >= 6) return best;
          return next();
        });
      }
      return next();
    }).then(function (b) {
      var meta = b.meta || {};
      if (timedOut) meta.timedOut = true;
      return { rows: b.rows, meta: meta };
    });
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
    summary: summary,
    /* مسار الصور */
    wordsFromBlocks: wordsFromBlocks,
    groupBands: groupBands,
    splitBandCells: splitBandCells,
    clusterCellCenters: clusterCellCenters,
    pickLatinRoles: pickLatinRoles,
    rowsFromPasses: rowsFromPasses,
    estimateSkew: estimateSkew,
    detectTableBox: detectTableBox,
    preprocess: preprocess,
    photoRows: photoRows,
    parseImageSize: parseImageSize,
    targetSize: targetSize,
    checkImageSize: checkImageSize,
    imageTooBig: imageTooBig,
    IMAGE_LIMITS: IMAGE_LIMITS
  };

  global.GPAImport = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);

