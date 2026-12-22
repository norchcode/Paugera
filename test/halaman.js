// Menjalankan skrip index.html yang asli di Node dengan DOM tiruan yang sangat kecil,
// supaya alur "kirim pertanyaan sampai jawaban tersimpan" bisa diuji tanpa peramban.
'use strict';
const fs = require('node:fs');
const vm = require('node:vm');

function elemen() {
  const kelas = new Set();
  const e = {
    value: '', innerHTML: '', textContent: '', outerHTML: '', hidden: false, title: '', placeholder: '',
    style: {}, dataset: {}, scrollHeight: 0, scrollTop: 0, clientHeight: 0, isConnected: true,
    classList: {
      add: (...x) => x.forEach((k) => kelas.add(k)),
      remove: (...x) => x.forEach((k) => kelas.delete(k)),
      contains: (k) => kelas.has(k),
      toggle(k, on) {
        const jadi = on === undefined ? !kelas.has(k) : !!on;
        if (jadi) kelas.add(k);
        else kelas.delete(k);
        return jadi;
      },
    },
    lastElementChild: null, children: [],
    querySelector: () => null, querySelectorAll: () => [], closest: () => null, contains: () => false,
  };
  for (const n of ['setAttribute', 'removeAttribute', 'addEventListener', 'focus', 'click', 'after', 'append', 'remove', 'scrollIntoView', 'setSelectionRange', 'select']) e[n] = () => {};
  return e;
}

// berkas: isi index.html; dasar: alamat server Paugera; simpanan: isi awal localStorage
function bukaHalaman(html, dasar, simpanan = {}, ekspor = []) {
  const toko = new Map(Object.entries(simpanan).map(([k, v]) => [k, JSON.stringify(v)]));
  const el = new Map(), dengar = {};
  const document = {
    querySelector: (s) => el.get(s) || el.set(s, elemen()).get(s),
    querySelectorAll: () => [],
    addEventListener: (n, f) => (dengar[n] = dengar[n] || []).push(f),
    createElement: elemen, head: elemen(), body: elemen(), activeElement: null, hidden: false,
  };
  const ctx = {
    document,
    localStorage: {
      getItem: (k) => (toko.has(k) ? toko.get(k) : null),
      setItem: (k, v) => void toko.set(k, String(v)),
      removeItem: (k) => void toko.delete(k),
      key: (i) => [...toko.keys()][i] ?? null,
      get length() { return toko.size; },
    },
    fetch: (u, o) => fetch(new URL(u, dasar), o),
    location: { hash: '' }, history: { pushState() {} }, navigator: {},
    matchMedia: () => ({ matches: false }), addEventListener() {}, innerWidth: 1200, innerHeight: 800,
    requestAnimationFrame: (f) => setTimeout(f, 0),
    setInterval: () => 0, setTimeout, clearTimeout,
    console: { ...console, warn() {} },
    crypto, structuredClone, Blob, URL, TextEncoder, TextDecoder, AbortController, Intl,
  };
  ctx.window = ctx.globalThis = ctx;
  const skrip = html.match(/<script>\n([\s\S]*)\n\}\n<\/script>/);
  if (!skrip) throw new Error('skrip index.html tidak ditemukan');
  vm.runInNewContext(`${skrip[1]}\nglobalThis.__uji={${ekspor.join(',')}}\n}`, ctx, { filename: 'index.html' });

  const isi = () => {
    const k = [...toko.keys()].filter((x) => x.startsWith('paugera:isi/')).at(-1);
    return k ? JSON.parse(toko.get(k)) : null;
  };
  return {
    uji: ctx.__uji,
    isi,
    // Pilih berkas teks lewat tombol lampiran
    async lampirkan(nama, teks) {
      for (const f of dengar.change) f({ target: { id: 'berkasIn', files: [{ name: nama, size: teks.length, text: async () => teks }] } });
      await new Promise((r) => setTimeout(r, 30));
    },
    // Kirim pesan lewat formulir yang sama dengan pengguna, lalu tunggu jawabannya tersimpan
    async kirim(teks) {
      const n = isi()?.m.length || 0;
      document.querySelector('#q').value = teks;
      for (const f of dengar.submit) f({ target: { id: 'form' }, preventDefault() {} });
      for (let i = 0; i < 400; i++) {
        await new Promise((r) => setTimeout(r, 15));
        const m = isi()?.m;
        if (m && m.length >= n + 2) return m.at(-1);
      }
      throw new Error('jawaban tidak datang untuk: ' + teks);
    },
  };
}

const bacaHtml = (berkas) => fs.readFileSync(berkas, 'utf8');
module.exports = { bukaHalaman, bacaHtml };
