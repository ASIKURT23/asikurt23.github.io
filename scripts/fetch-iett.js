#!/usr/bin/env node
/**
 * İETT'den planlı sefer saatlerini çekip saatler.json dosyasına yazar.
 * Kurallar (yeni hat eklenmez, makullük denetimi, not koruma) otobus/index.html içindeki
 * kodla BİREBİR aynıdır: o kod buraya yüklenip kullanılır.
 */
const fs = require('fs');
const path = require('path');

const KOK = process.cwd();
const html = fs.readFileSync(path.join(KOK, 'otobus', 'index.html'), 'utf8');
const bloklar = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const veriBlogu = bloklar.find((b) => b.includes('const BUS_DATA'));
const kuralBlogu = bloklar.find((b) => b.includes('const GUNCELLEME'));
if (!veriBlogu || !kuralBlogu) { console.error('HATA: index.html içinde veri/kural bloğu bulunamadı'); process.exit(1); }

const xmlCoz = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
class DOMParser {
  parseFromString(metin) {
    const m = metin.match(/<(?:\w+:)?GetPlanlananSeferSaati_jsonResult[^>]*>([\s\S]*?)<\/(?:\w+:)?GetPlanlananSeferSaati_jsonResult>/);
    return { getElementsByTagName: () => (m ? [{ textContent: xmlCoz(m[1]) }] : []) };
  }
}
const bos = () => {};
const fn = new Function('localStorage', 'document', 'window', 'navigator', 'location', 'DOMParser',
  veriBlogu + '\n' + kuralBlogu + '\nreturn { BUS_DATA, iettSorgula, iettAdaylari };');
const { BUS_DATA, iettSorgula, iettAdaylari } = fn(
  { getItem: () => null, setItem: bos },
  { addEventListener: bos, getElementById: () => null },
  { addEventListener: bos },
  { onLine: true },
  { protocol: 'node:' },
  DOMParser);

(async () => {
  const cikis = path.join(KOK, process.env.CIKTI || 'saatler.json');
  const paket = {};
  let yanit = 0, ilkHata = null, ornekYazildi = false;
  const kodlar = Object.keys(BUS_DATA);

  for (const kod of kodlar) {
    try {
      const kayitlar = await iettSorgula(kod);
      yanit++;
      if (!ornekYazildi && kayitlar.length) { console.log('Örnek kayıt:', JSON.stringify(kayitlar[0])); ornekYazildi = true; }
      const aday = iettAdaylari(kod, kayitlar);
      const liste = Object.values(aday).reduce((n, g) => n + Object.keys(g).length, 0);
      if (liste) paket[kod] = aday;
      console.log(`${kod}: ${kayitlar.length} kayıt, kabul edilen liste: ${liste}`);
    } catch (e) {
      ilkHata = ilkHata || e;
      console.log(`${kod}: HATA ${e.message}`);
    }
  }

  if (!yanit) { console.error('HATA: hiçbir hat için yanıt alınamadı:', ilkHata && ilkHata.message); process.exit(1); }

  if (!Object.keys(paket).length) {
    console.log('Uyarı: hiçbir liste makullük denetimini geçmedi; mevcut saatler.json korunuyor.');
    process.exit(0);
  }
  const sonuc = { versiyon: new Date().toISOString().slice(0, 10), hatlar: paket };
  fs.writeFileSync(cikis, JSON.stringify(sonuc));
  console.log(`Yazıldı: ${path.basename(cikis)} (${Object.keys(paket).length}/${kodlar.length} hat)`);
})();
