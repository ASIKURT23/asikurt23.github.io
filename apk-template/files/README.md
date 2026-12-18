# GitHub Actions APK projesi

## APK oluşturma

1. ZIP dosyasını bilgisayarında aç.
2. GitHub'da yeni bir depo oluştur ve bu klasörün içindeki dosyaları deponun köküne yükle.
   `.github/workflows/build-apk.yml` dosyasının da yüklendiğinden emin ol. GitHub CLI veya
   GitHub Desktop, gizli `.github` klasörünü yüklemek için en kolay yoldur.
3. Dosyaları `main` dalına gönder. **Actions → APK derle** iş akışı otomatik çalışır.
   İstersen Actions sayfasından **Run workflow** ile elle de başlatabilirsin.
4. Başarılı çalıştırmayı aç, **Artifacts → APK** bölümünden APK'yı indir.

Uygulama adı, paket kimliği, renk ve başlangıç adresi `apk-config.json` içindedir.
`app/src/main/assets/index.html` yerel, tek dosyalı HTML uygulamasıdır. Başlangıç adresi
boşsa bu HTML açılır; HTTPS adresi verilirse APK o web sitesini açar. HTML'nin yanındaki
resim, CSS veya JavaScript dosyaları ZIP'e dahil edilmez.

`icon.png` başlatıcı ikonudur. Proje derlenirken farklı Android ikon boyutları üretilir.
Debug APK'sı Play Store dağıtımı için imzalı değildir.
