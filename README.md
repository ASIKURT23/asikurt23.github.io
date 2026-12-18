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
proxy (Nginx/Caddy) veya Node destekli barındırma platformu üzerinde yayınla. Özel hostta `APP_ORIGIN`
ile `GOOGLE_REDIRECT_URI` değerlerini HTTPS adreslerine çevir; Render `RENDER_EXTERNAL_URL` değerini
otomatik kullanır.

APK Studio için GitHub Pages tek başına yeterli değildir; statik site POST API isteklerini
işleyemez. Render dağıtımı için kökteki `render.yaml` Blueprint'ini kullan. Servis Node uygulamasını
ve statik sayfaları aynı HTTPS adresinde sunar; `RENDER_EXTERNAL_URL` OAuth callback adresini
otomatik belirler. APK Studio sayfasını `asikurt23.github.io` yerine Render servis adresinden aç.
SQLite oturumları için Blueprint 1 GB kalıcı disk ve ücretli `0.5c-512mb` planı tanımlar.
GitHub OAuth uygulamasının callback adresi `https://<render-servis-adı>.onrender.com/auth/github/callback`
olmalı; `GITHUB_OAUTH_CLIENT_ID`, `GITHUB_OAUTH_CLIENT_SECRET`, `ALLOWED_GITHUB_USER`,
`GITHUB_OWNER`, `GITHUB_REPO` ve `GITHUB_TOKEN` değerlerini Render panelinde tanımla.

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

[aSiKuRT APK Studio](https://asikurt23.github.io/apk-maker/) ayrı HTML ve logo dosyalarını, isteğe
bağlı ek varlıklar için ZIP'i, uygulama ayarlarını ve isteğe bağlı açılış sesini alır; yalnızca
yapılandırılan GitHub OAuth hesabı için aynı-origin Node API üzerinden GitHub Actions'da gerçek
debug APK derler.
GitHub Pages yalnızca statik ön yüzdür ve APK API isteklerini yanıtlayamaz. Üretimde sayfayı ve
GitHub OAuth korumalı Node API'sini aynı HTTPS origin'de çalıştır; Render Blueprint'i bu düzeni sağlar.

### Güvenli kurulum

1. **Ayrı ve private bir backend deposu oluştur.** Örneğin `apk-builder-backend`. Site deposu
   herkese açık kalabilir; yüklenen dosyaları taşıyan backend deposu mutlaka private olmalıdır.
2. Bu depoya aşağıdaki yolları aynı yapıyla ekle ve `main` dalına gönder:
   - `.github/workflows/build-apk.yml`
   - `scripts/build-apk.py`
   - `apk-template/manifest.json`
   - `apk-template/files/` içindeki tüm dosyalar
3. GitHub Developer Settings → OAuth Apps bölümünde bir OAuth uygulaması oluştur. Callback URL
   `https://alan-adin.example/auth/github/callback` biçiminde olmalıdır.
4. Node barındırma ortamında aşağıdaki değerleri tanımla. `GITHUB_OWNER` ve `GITHUB_REPO`,
   site reposunu değil **private backend reposunu** göstermelidir.

   | Değişken | Değer |
   | --- | --- |
   | `GITHUB_OWNER` | Backend deposunun sahibi |
   | `GITHUB_REPO` | Private backend deposunun adı |
   | `GITHUB_BRANCH` | `main` |
   | `GITHUB_WORKFLOW_FILE` | `build-apk.yml` |
   | `GITHUB_TOKEN` | Sadece private backend deposuna erişebilen fine-grained token |
   | `GITHUB_OAUTH_CLIENT_ID` | GitHub OAuth client ID |
   | `GITHUB_OAUTH_CLIENT_SECRET` | GitHub OAuth client secret |
   | `GITHUB_OAUTH_REDIRECT_URI` | OAuth callback HTTPS adresi |
   | `ALLOWED_GITHUB_USER` | İzin verilen tek GitHub login adı |

5. Fine-grained GitHub token'ını yalnızca private backend deposuna sınırla; **Contents: Read and
   write** ile **Actions: Read and write** izinlerini ver. Vercel değişkenlerini kaydettikten
   sonra projeyi yeniden deploy et.
6. APK Studio sayfasında **GitHub ile Giriş** seçeneğini kullan. Sunucu oturumdaki GitHub login
   değerini `ALLOWED_GITHUB_USER` ile karşılaştırır. API, derleme ve artifact uçları bu kontrol
   olmadan çalışmaz. GitHub secretleri ön yüzde yer almaz.

Backend, yükleme öncesi GitHub deposunun private olduğunu doğrular ve public depoyu reddeder.
Payload, build için private depoda geçici bir `apk-build-<id>` dalına eklenir; workflow tamamlanınca
dal silinir. Private repo erişim token'ı bu akışın yetki sınırıdır. HTML/JSON/ZIP dosyalarını yalnızca
bu özel backend'de işlemeyi kabul ediyorsan yükle.

### Test

1. UTF-8 kodlu bir HTML dosyası oluştur (ör. `<h1>Merhaba APK</h1>`) ve PNG/JPG/WebP logo hazırla.
   İsteğe bağlı olarak geçerli bir `data.json` oluştur (ör. `{"mesaj":"Merhaba"}`).
2. `project.zip` içine uygulamanın ek statik dosyalarını koy; ör. `images/kapak.png` veya
   `css/style.css`. ZIP içindeki içerikler uygulama varlığı olarak kopyalanır; build script,
   JavaScript, Gradle veya başka ZIP içeriğini komut olarak çalıştırmaz.
3. HTML dosyasını ve logoyu ayrı ayrı yükle; varsa ek statik dosyaların ZIP'ini de yükle.
   ZIP'teki `index.html` kullanılmaz; açılış sayfası ayrı yüklenen HTML'dir.
   İsteğe bağlı JSON ve açılış sesi de ekleyebilirsin. Uygulama adı ve `com.ornek.uygulama`
   biçiminde Android paket kimliği gir, **APK Oluştur** seç.
   Sayfa işlemi izler; başarılı olunca `.apk` indirme bağlantısı gösterir.
   Başarısız derlemede GitHub Actions günlüğü bağlantısı verilir.

Her yükleme boyut sınırına tabidir; ZIP içindeki en fazla 200 dosya ve 10 MB açılmış içerik kabul
edilir. `compileSdk` ve `targetSdk` 34, `minSdk` 24'tür. Bu proje GitHub'a push veya commit yapmaz;
Vercel ve GitHub ayarları yönetici tarafından bir kez yapılandırılmalıdır.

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
