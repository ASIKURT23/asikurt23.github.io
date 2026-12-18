# aSiKuRT

Ana sayfa ve araçlar sitesi.

## API & Cloud Storage Merkezi

Bu proje Google OAuth 2.0, Google Drive API v3, sunucu tarafında AES-256-GCM şifreleme,
SQLite kalıcı kayıt ve CSRF korumalı oturum yönetimi sağlar.

### 1. Google Cloud kurulumu

1. [Google Cloud Console](https://console.cloud.google.com/) üzerinden proje oluştur.
2. **Google Drive API** ve **Google People API / OAuth2** servislerini etkinleştir.
3. OAuth consent screen aç, kullanıcı türünü seç ve test kullanıcılarına hesabını ekle.
4. Credentials altında **OAuth 2.0 Client ID** oluştur; Application type **Web application** olsun.
5. Authorized redirect URI alanına yerel veya üretim callback adresini ekle:
   - `http://localhost:3000/auth/google/callback`
   - `https://alan-adin.example/auth/google/callback`

### 2. Ortam değişkenleri

`.env.example` dosyasını `.env` olarak kopyala ve gerçek Google bilgilerini gir:

```env
GOOGLE_CLIENT_ID=...apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=...
GOOGLE_REDIRECT_URI=http://localhost:3000/auth/google/callback
APP_ENCRYPTION_KEY=<32 byte base64 veya 64 karakter hex>
APP_ORIGIN=http://localhost:3000
PORT=3000
```

64 karakterlik şifreleme anahtarı üretmek için:

```bash
openssl rand -hex 32
```

`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` ve `APP_ENCRYPTION_KEY` sunucu ortamında tanımlı
olmadan OAuth bağlantısı açıkça çalışmaz. Kimlik bilgileri tarayıcıya veya repoya eklenmez.

### 3. Çalıştırma

```bash
npm install
npm start
```

Uygulama `http://localhost:3000` adresinde çalışır. Üretimde Node sunucusunu bir HTTPS reverse
proxy (Nginx/Caddy) veya Node destekli barındırma platformu üzerinde yayınla ve `APP_ORIGIN`
ile `GOOGLE_REDIRECT_URI` değerlerini HTTPS adreslerine çevir.

### Veri ve klasörler

- SQLite veritabanı: `data/app.sqlite`
- Drive ana klasörü: `API_YONETIM_MERKEZI`
- Alt klasörler: `API_KEYS`, `CONFIGURATION`, `BACKUPS`, `LOGS`
- OAuth refresh/access tokenları ve API secretleri AES-256-GCM ile veritabanında şifrelenir.

## V4 dijital kontrol merkezi

Ana menüde dosya, PDF, dönüştürücü, güvenlik, bulut, not, geçmiş, ayar ve destek sayfaları
eklidir. Dosyalar IndexedDB'de; favoriler, son kullanılanlar, notlar ve işlem geçmişi
tarayıcı yerel depolamada kalıcı tutulur.

- Dosya Merkezi: gerçek dosya yükleme, önizleme, indirme, yeniden adlandırma, ZIP oluşturma/açma, boyut ve SHA-256 tabanlı yinelenen dosya analizi
- PDF Araçları: pdf-lib ve PDF.js ile birleştirme, sayfa çıkarma, resim oluşturma, resimleri PDF yapma, döndürme ve nesne optimizasyonu
- Dönüştürücüler: JSON/XML/Base64/URL, metin farkı, sayaç, tarih, birim, renk ve QR
- Güvenlik: parola üretimi/gücü, SHA-256, dosya hash ve tarayıcı destekliyorsa QR okuma
- Bulut Deposu: gerçek Drive listeleme, yükleme, indirme, klasör oluşturma ve OAuth senkronizasyonu
## Ulaşım Merkezi

Hat ve durak verileri, sağlanan otobüs/raylı sistem dosyalarından referans modülüne alınmıştır.
Bu veriler canlı resmi tarife değildir; resmî saatler için IETT, Metro İstanbul, Marmaray ve
İBB Açık Veri bağlantıları gösterilir.

## APK Oluşturucu

APK Oluşturucu, uygulama adı, Android paket kimliği, başlangıç HTTPS adresi veya yerel HTML
içeriği ve yüklenen logodan Actions ile APK derleyen bir Android proje ZIP'i hazırlar. ZIP
kullanıcının kendi GitHub deposuna yüklenir; `Actions → APK derle` workflow'u APK'yı artifact
olarak yayınlar. Site GitHub kimlik bilgisi istemez ve depoya otomatik dosya göndermez.

## Otobüs Saatleri

[Otobüs Saatleri uygulaması](https://asikurt23.github.io/otobus/) İstanbul otobüs hatlarını,
güzergahları ve sefer saatlerini ayrı bir sayfa olarak sunar. GitHub Actions'taki
`Saatleri güncelle` iş akışı her gün saatleri `saatler.json` dosyasına aktarır.

Gerçek canlı API bağlantısı için `.env` dosyasında:

```env
IBB_IETT_API_URL=
IBB_IETT_API_KEY=
METRO_ISTANBUL_API_URL=
METRO_ISTANBUL_API_KEY=
```

## LG webOS uygulamaları

Hava Durumu ve Namaz Vakitleri uygulamalarının özellikleri, kurulum bilgileri ve indirilebilir IPK paketleri:

- [Tanıtım ve indirme sayfası](https://asikurt23.github.io/webos/)
- [Namaz Vakitleri uygulama sayfası](https://asikurt23.github.io/webos/namaz-vakitleri-ipk/)
- [Hava Durumu uygulama sayfası](https://asikurt23.github.io/webos/hava-durumu-ipk/)
- [Namaz Vakitleri Release — v1.1.0](https://github.com/ASIKURT23/asikurt23.github.io/releases/tag/webos-namaz-v1.1.0)
- [Hava Durumu Release — v1.1.0](https://github.com/ASIKURT23/asikurt23.github.io/releases/tag/webos-hava-v1.1.0)
- [Hava Durumu manifesti](https://asikurt23.github.io/downloads/webos/com.asikurt.webos.hava.manifest.json) — `com.asikurt.webos.hava`
- [Namaz Vakitleri manifesti](https://asikurt23.github.io/downloads/webos/com.asikurt.webos.namaz.manifest.json) — `com.asikurt.webos.namaz`

Uygulamaların yaklaşık konum bilgisi ve hava/vakit verileri için çevrim içi servislere erişmesi gerekir. Uyumluluk TV modeline ve webOS sürümüne göre değişebilir.
