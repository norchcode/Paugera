// Uji fungsi kecil di index.html yang membaca jawaban read_law dari Pasal.id.
// Fungsi diambil dari baris bertanda /*uji:nama*/ supaya tetap satu berkas HTML.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function ambil(nama) {
  const m = html.match(new RegExp('/\\*uji:' + nama + '\\*/const ' + nama + '=(.*);\\n'));
  if (!m) throw new Error('fungsi ' + nama + ' tidak ditemukan di index.html');
  return new Function('return (' + m[1] + ')')();
}
const noPasal = ambil('noPasal');
const pilihSel = ambil('pilihSel');

let pass = 0, fail = 0;
function check(name, ok, info) {
  if (ok) { pass++; console.log('PASS  ' + name); }
  else { fail++; console.log('FAIL  ' + name + (info !== undefined ? '  ' + JSON.stringify(info) : '')); }
}

// Bentuk nyata jawaban read_law (Desember 2026): tanpa pasal_number, nomor hanya ada di label.
const nyata = {
  law: { law_id: 1920, citation: 'PP 36/2021', source: { verified: false } },
  sections: [
    { kind: 'bab', node_id: 54070438, label: 'BAB V', number: 'V', heading: 'UPAH MINIMUM' },
    { kind: 'pasal', node_id: 54070440, label: 'Pasal 23', content_text: '(1) Upah minimum merupakan Upah bulanan terendah ...' },
    { kind: 'pasal', node_id: 54070444, label: 'Pasal 24', content_text: '(1) Upah minimum sebagaimana dimaksud dalam Pasal 23 ayat (1) ...' },
  ],
  truncated: false,
};
const nomor = nyata.sections.map((s) => noPasal(s, false));
check('label "Pasal 23" -> "23" without pasal_number', nomor[1] === '23' && nomor[2] === '24', nomor);
check('BAB section has no pasal number', nomor[0] === '', nomor);
const diminta = new Set(['23', '24']);
const dapat = nyata.sections.map((s) => noPasal(s, false)).filter((n) => diminta.has(n));
check('both requested pasal are found, so none is reported missing', dapat.length === 2, dapat);
check('letter suffix is upper-cased like the request list', noPasal({ label: 'Pasal 27a' }, false) === '27A');
check('KUHPerdata keeps lower case', noPasal({ label: 'Pasal 1365a' }, true) === '1365a');
check('pasal_number still wins when present', noPasal({ pasal_number: '156', label: 'Pasal 99' }, false) === '156');
check('label "Penjelasan Pasal 5" is not read as Pasal 5', noPasal({ label: 'Penjelasan Pasal 5' }, false) === '');

const items = (sel) => sel.split(',').length;
let sel = pilihSel(['73', '74', '75', '76', '77', '78', '79', '80', '115', '140'], false);
check('UU 27/2026 request stays as ranges', sel === 'pasal 73-80, pasal 115, pasal 140', sel);
sel = pilihSel(['4', '5', '6', '8', '12', '14', '15', '26', '28', '31'], false);
check('PP 35/2021 request fits in 6 items (was 7)', items(sel) <= 6, sel);
const covered = [];
for (const part of sel.split(', ')) {
  const m = part.match(/pasal (\d+)(?:-(\d+))?/);
  for (let i = +m[1]; i <= +(m[2] || m[1]); i++) covered.push(String(i));
}
check('merged selector still covers every requested pasal', ['4', '5', '6', '8', '12', '14', '15', '26', '28', '31'].every((n) => covered.includes(n)), sel);
sel = pilihSel(['1', '3', '5', '7', '9', '11', '13', '15', '17', '19', '21', '23', '25', '27', '29', '31'], false);
check('16 scattered pasal still fit in 6 items', items(sel) <= 6, sel);
sel = pilihSel(['5', '27A', '27B'], false);
check('letter-suffixed pasal are kept', sel === 'pasal 5, pasal 27A, pasal 27B', sel);
sel = pilihSel(['1', '2', '3', '4', '5', '6', '7', '8'], true);
check('omnibus mode lists single pasal, at most 6', items(sel) === 6 && !sel.includes('-'), sel);

// Pesan lanjutan
const LANJUT_RE = ambil('LANJUT_RE');
const YA_RE = ambil('YA_RE');
const sambung = ambil('sambung');
for (const t of ['lanjutkan', 'Lanjutkan', 'baik, lanjutkan', 'Baik, lanjutkan.', 'ya lanjut', 'oke teruskan', 'lanjutkan jawabannya', 'continue', 'tolong lanjutkan dong', 'sambung'])
  check(`"${t}" is a continuation`, LANJUT_RE.test(t));
for (const t of ['Lanjutkan ke pasal 5 dong apa isinya?', 'Bagaimana kalau saya terus bekerja?', 'baik', 'apa itu pesangon'])
  check(`"${t}" is not a bare continuation`, !LANJUT_RE.test(t));
check('"ya" alone counts only after a cut-off answer', YA_RE.test('ya') && YA_RE.test('Baik.') && !YA_RE.test('ya, tapi bagaimana dengan PHK?'));
check('joining adds a space between words', sambung('dan besarnya', 'dihitung dari') === 'dan besarnya dihitung dari');
check('joining keeps punctuation tight', sambung('masa kerja', '. Lalu') === 'masa kerja. Lalu');
check('joining keeps an existing space or newline', sambung('besarnya ', 'dihitung') === 'besarnya dihitung' && sambung('akhir.\n', 'Baru') === 'akhir.\nBaru');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
