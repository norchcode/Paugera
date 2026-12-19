// Uji fungsi kecil di index.html yang membaca jawaban read_law dari Pasal.id.
// Fungsi diambil dari baris bertanda /*uji:nama*/ supaya tetap satu berkas HTML.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
function ambil(nama, deps = {}) {
  const m = html.match(new RegExp('/\\*uji:' + nama + '\\*/const ' + nama + '=(.*);\\n'));
  if (!m) throw new Error('fungsi ' + nama + ' tidak ditemukan di index.html');
  return new Function(...Object.keys(deps), 'return (' + m[1] + ')')(...Object.values(deps));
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

// Cadangan dan pemulihan riwayat
const buatCadangan = ambil('buatCadangan');
const cekCadangan = ambil('cekCadangan');
const toko = {
  'chat/abc1': { j: 'Hak pesangon PHK', u: 2, b: 1, n: 2 },
  'isi/abc1': { m: [{ r: 'u', t: 'Saya di-PHK' }, { r: 'a', t: 'Anda berhak [[1]].', p: ['advokat'], src: [], l: [], j: [] }] },
  'chat/yatim': { j: 'Tanpa isi', u: 1 },
  'simpanan/101_156': { id: 101, c: 'UU 13/2003', p: '156', t: '(1) Dalam hal terjadi PHK ...', at: 1 },
  'atur/x': { apiKey: 'sk-rahasia' },
};
const daftar = (l) => Object.entries(toko).filter(([k]) => k.startsWith(l + '/')).map(([k, v]) => [k.slice(l.length + 1), v]);
const cad = buatCadangan(daftar, Date.UTC(2026, 11, 19));
const teks = JSON.stringify(cad);
check('backup has app, kind, version and date', cad.app === 'paugera' && cad.jenis === 'riwayat' && cad.versi === 1 && cad.dibuat.startsWith('2026-12-19'), cad);
check('backup holds the chat, its messages and saved pasal', !!cad.chat.abc1 && cad.isi.abc1.m.length === 2 && !!cad.simpanan['101_156'], cad);
check('backup never holds settings or keys', !teks.includes('sk-rahasia') && !teks.includes('apiKey') && !('atur' in cad), teks);
check('chat index without messages is left out', !cad.chat.yatim, cad.chat);
let hasil = cekCadangan(JSON.parse(teks), new Set());
check('restore check accepts its own backup', !hasil.err && hasil.baru.join() === 'abc1' && hasil.sim.length === 1, hasil);
hasil = cekCadangan(JSON.parse(teks), new Set(['abc1']));
check('existing chats are skipped, not overwritten', !hasil.err && hasil.baru.length === 0 && hasil.lewat.join() === 'abc1', hasil);
check('a foreign JSON file is refused', /bukan cadangan/.test(cekCadangan({ hello: 1 }, new Set()).err || ''));
check('a newer version is refused', /Versi/.test(cekCadangan({ ...cad, versi: 2 }, new Set()).err || ''));
check('a damaged file is refused', /rusak/.test(cekCadangan({ ...cad, chat: [] }, new Set()).err || ''));
const aneh = JSON.parse(teks);
aneh.chat['../atur'] = { j: 'x' };
aneh.isi['../atur'] = { m: [] };
aneh.isi.abc1.m.push({ r: 'system', t: 'x' });
hasil = cekCadangan(aneh, new Set());
check('odd ids and malformed messages are ignored', !hasil.err && !hasil.baru.includes('../atur') && !hasil.baru.includes('abc1'), hasil);

// Sektor usaha
const kenaliSektor = ambil('kenaliSektor', { SEKTOR: ambil('SEKTOR') });
const cariPT = ambil('cariPT');
let sek = kenaliSektor('pertambangan batubara', 'Perjanjian kerja waktu tertentu operator alat berat di site tambang, roster 10/4, lembur');
check('mining is recognised from the planner name', sek && sek.n === 'pertambangan', sek);
check('mining gets its own search terms plus sector working time', sek.k.includes('keselamatan kerja pertambangan') && sek.k.includes('waktu kerja sektor usaha tertentu'), sek);
sek = kenaliSektor('', 'PT Contoh Tambang. Pekerja ditempatkan di tambang nikel dan smelter. Upah dibayar bulanan.');
check('sector is found in the document when the planner gives none', sek && sek.n === 'pertambangan', sek);
check('oil and gas is recognised', kenaliSektor('minyak dan gas bumi', '').n === 'minyak dan gas bumi');
check('electricity is recognised', kenaliSektor('pembangkit listrik', '').n === 'ketenagalistrikan');
check('"energi" alone gets both energy sub-sectors', kenaliSektor('energi', '').k.includes('minyak gas bumi'));
sek = kenaliSektor('perkebunan sawit', 'pekerja kebun');
check('an unlisted sector keeps its name and the sector working-time search', sek.n === 'perkebunan sawit' && sek.k.join() === 'waktu kerja sektor usaha tertentu', sek);
check('no sector for a plain question', kenaliSektor('', 'Apa bedanya wanprestasi dan perbuatan melawan hukum?') === null);
check('one passing mention in a document is not enough', kenaliSektor('', 'Pembayaran lewat transfer, listrik kantor ditanggung pemberi kerja.') === null);
check('company name is read from the document', cariPT('Perjanjian ini dibuat antara PT Bara Nusantara Jaya, berkedudukan di Samarinda, dan pekerja.') === 'PT Bara Nusantara Jaya', cariPT('Perjanjian ini dibuat antara PT Bara Nusantara Jaya, berkedudukan di Samarinda, dan pekerja.'));
check('no company name when none is written', cariPT('Saya bekerja di tambang.') === '');

// Sambungan putus di tengah jawaban
const bisaSambung = ambil('bisaSambung');
check('a dropped stream is retried', bisaSambung({ code: 'putus', text: 'abc' }) && bisaSambung({ code: 'putus', text: '' }));
check('a restarting server or proxy gateway error is retried', bisaSambung({ code: 'server_mati' }) && bisaSambung({ code: 'http_502' }) && bisaSambung({ code: 'http_504' }));
check('a provider cut after some text is retried', bisaSambung({ code: 'upstream', text: 'sebagian' }));
check('a provider error before any text is not retried', !bisaSambung({ code: 'upstream', text: '' }));
check('auth, refusal and rate limits are not retried', !bisaSambung({ code: 'auth' }) && !bisaSambung({ code: 'refused', text: 'x' }) && !bisaSambung({ code: 'rate_limited' }));
const potongKata = ambil('potongKata');
check('a half word at the cut is dropped', potongKata('Menurut Pasal 77 ayat (2), waktu kerja') === 'Menurut Pasal 77 ayat (2), waktu ');
check('text that ends on a space or full stop is kept whole', potongKata('Selesai. ') === 'Selesai. ' && potongKata('Selesai.') === 'Selesai.');
check('a half citation at the cut is dropped', potongKata('lihat [[3') === 'lihat ');

// Undang-undang omnibus (stand-in data from Pasal.id's real answer for UU 6/2023)
const TABRAK_85 = [
  { selector: 'pasal 34 > pasal 85', container: 'Pasal 34 (BAB III — PENINGKATAN EKOSISTEM INVESTASI DAN KEGIATAN BERUSAHA)' },
  { selector: 'pasal 37 > pasal 85', container: 'Pasal 37 (BAB III — PENINGKATAN EKOSISTEM INVESTASI DAN KEGIATAN BERUSAHA)' },
  { selector: 'pasal 58 > pasal 85', container: 'Pasal 58 (BAB III — PENINGKATAN EKOSISTEM INVESTASI DAN KEGIATAN BERUSAHA)' },
  { selector: 'pasal 68 > pasal 85', container: 'Pasal 68 (BAB III — PENINGKATAN EKOSISTEM INVESTASI DAN KEGIATAN BERUSAHA)' },
  { selector: 'bab V > pasal 85', container: 'BAB V — KEMUDAHAN, PELINDUNGAN, DAN PEMBERDAYAAN KOPERASI, USAHA MIKRO, KECIL, DAN MENENGAH' },
];
const TABRAK_77 = [
  { selector: 'pasal 77', container: 'BAB III — PENINGKATAN EKOSISTEM INVESTASI DAN KEGIATAN BERUSAHA' },
  { selector: 'pasal 34 > pasal 77', container: 'Pasal 34 (BAB III — PENINGKATAN EKOSISTEM INVESTASI DAN KEGIATAN BERUSAHA)' },
  { selector: 'pasal 81 > pasal 77', container: 'Pasal 81 (BAB IV — KETENAGAKERJAAN)' },
  { selector: 'bab V > pasal 77', container: 'BAB V — KEMUDAHAN, PELINDUNGAN, DAN PEMBERDAYAAN KOPERASI, USAHA MIKRO, KECIL, DAN MENENGAH' },
];
const pilihWadah = ambil('pilihWadah');
const tanyaKerja = 'Berapa jam kerja maksimal dan apakah saya dapat upah lembur? waktu kerja lembur';
let wd = pilihWadah(TABRAK_77, tanyaKerja);
check('UU 6/2023 Pasal 77: a labour question picks the Pasal 81 (Ketenagakerjaan) container', wd && wd.sel === 'pasal 81 > pasal 77' && /KETENAGAKERJAAN/.test(wd.w), wd);
check('UU 6/2023 Pasal 85: no container fits a labour question', pilihWadah(TABRAK_85, tanyaKerja) === null);
check('a cooperative question picks the BAB V container', (pilihWadah(TABRAK_85, 'Bagaimana aturan koperasi dan UMKM?') || {}).sel === 'bab V > pasal 85');
check('"Cipta Kerja" in the question alone does not mean labour', pilihWadah(TABRAK_77, 'Apa isi UU Cipta Kerja tentang perizinan bangunan gedung?') === null);
check('no list, no container', pilihWadah(undefined, tanyaKerja) === null);
const selWadah = ambil('selWadah');
check('container label becomes a scoped selector for the amending article', selWadah('Pasal 81 (BAB IV — KETENAGAKERJAAN)') === 'bab IV > pasal 81');
check('a chapter-level container has no amending article', selWadah('BAB V — KEMUDAHAN, PELINDUNGAN') === '');
const indukTeks = ambil('indukTeks');
check('base law is read from the amending article', indukTeks('Beberapa ketentuan dalam Undang-Undang Nomor 13 Tahun 2003 tentang Ketenagakerjaan (Lembaran Negara Republik Indonesia Tahun 2003 Nomor 39) diubah sebagai berikut:') === 'UU 13/2003');
check('a Perppu or PP base law is named as such', indukTeks('Ketentuan dalam Peraturan Pemerintah Pengganti Undang-Undang Nomor 1 Tahun 2020 diubah') === 'PERPPU 1/2020' && indukTeks('Ketentuan dalam Peraturan Pemerintah Nomor 35 Tahun 2021 diubah') === 'PP 35/2021');
check('no base law named, nothing returned', indukTeks('Pasal ini mengatur hal lain.') === '');
const ketWadah = ambil('ketWadah');
check('source note names the container and the base law', ketWadah('Pasal 81 (BAB IV — KETENAGAKERJAAN)', 'UU 6/2023', 'UU 13/2003') === 'Di dalam Pasal 81 UU 6/2023 (BAB IV — KETENAGAKERJAAN), yang mengubah UU 13/2003');
check('scoped selectors pass through for omnibus laws', ambil('pilihSel')(['pasal 81 > pasal 77', '85'], true) === 'pasal 81 > pasal 77, pasal 85');

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
