(() => {
  'use strict';

  const config = window.APP_CONFIG;
  const limits = { html: 1024 * 1024, json: 512 * 1024, project: 1024 * 1024, logo: 5 * 1024 * 1024, payload: 3 * 1024 * 1024 };
  const selected = { html: null, json: null, project: null, logo: null };
  const iconPng = { blob: null };
  let latestRunUrl = '';
  const ui = {
    apiUrl: document.querySelector('#api-url'),
    accessKey: document.querySelector('#access-key'),
    appName: document.querySelector('#app-name'),
    packageName: document.querySelector('#package-name'),
    build: document.querySelector('#build-button'),
    bar: document.querySelector('#progress-bar'),
    error: document.querySelector('#error-box'),
    success: document.querySelector('#success-box'),
    download: document.querySelector('#download-button'),
    runLink: document.querySelector('#run-link')
  };
  let downloadUrl = '';

  const formatBytes = (size) => {
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / (1024 * 1024)).toFixed(2)} MB`;
  };

  const setProgress = (percent, activeStage, completed = []) => {
    ui.bar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
    document.querySelectorAll('.steps li').forEach((item) => {
      item.classList.toggle('active', item.dataset.stage === activeStage);
      item.classList.toggle('done', completed.includes(item.dataset.stage));
    });
  };

  const showError = (message, runUrl = '') => {
    ui.error.replaceChildren();
    const text = document.createElement('span');
    text.textContent = message;
    ui.error.append(text);
    ui.error.hidden = false;
    ui.success.hidden = true;
    if (runUrl && /^https:\/\/github\.com\/[^/]+\/[^/]+\/actions\/runs\/\d+$/.test(runUrl)) {
      ui.runLink.href = runUrl;
      ui.runLink.hidden = false;
    } else {
      ui.runLink.hidden = true;
    }
  };

  const clearMessages = () => {
    ui.error.hidden = true;
    ui.success.hidden = true;
    ui.runLink.hidden = true;
    ui.download.hidden = true;
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    downloadUrl = '';
  };

  const clearLogoPreview = () => {
    const preview = document.querySelector('.logo-preview');
    if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
    delete preview.dataset.objectUrl;
    preview.removeAttribute('src');
    preview.hidden = true;
  };

  const extensionOf = (name) => {
    const match = /\.([a-z0-9]+)$/i.exec(name);
    return match ? match[1].toLowerCase() : '';
  };

  const safeSvgBlob = async (file) => {
    const source = await file.text();
    if (source.length > limits.logo) throw new Error('SVG logo dosyası 5 MB sınırını aşıyor.');
    const documentXml = new DOMParser().parseFromString(source, 'image/svg+xml');
    if (documentXml.querySelector('parsererror') || documentXml.documentElement.localName.toLowerCase() !== 'svg') {
      throw new Error('SVG dosyası geçerli bir görsel değil.');
    }
    const forbiddenElements = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed']);
    for (const element of documentXml.querySelectorAll('*')) {
      if (forbiddenElements.has(element.localName.toLowerCase())) {
        throw new Error('SVG içinde izin verilmeyen etkin içerik var.');
      }
      for (const attribute of [...element.attributes]) {
        const key = attribute.name.toLowerCase();
        const value = attribute.value.trim();
        if (key.startsWith('on')) element.removeAttribute(attribute.name);
        else if ((key === 'href' || key.endsWith(':href')) && value && !value.startsWith('#')) {
          element.removeAttribute(attribute.name);
        } else if (key === 'style' && /url\s*\(|@import/i.test(value)) {
          element.removeAttribute(attribute.name);
        } else if (/url\s*\(\s*['"]?(?!#)/i.test(value)) {
          element.removeAttribute(attribute.name);
        }
      }
    }
    for (const style of documentXml.querySelectorAll('style')) {
      if (/url\s*\(|@import/i.test(style.textContent || '')) style.remove();
    }
    return new Blob([new XMLSerializer().serializeToString(documentXml)], { type: 'image/svg+xml' });
  };

  const rasterizeLogo = async (file) => {
    if (!file || file.size > limits.logo) throw new Error('Logo dosyası en fazla 5 MB olabilir.');
    const extension = extensionOf(file.name);
    if (!['png', 'jpg', 'jpeg', 'svg', 'webp'].includes(extension)) {
      throw new Error('Logo PNG, JPG, SVG veya WebP olmalı.');
    }
    const source = extension === 'svg' ? await safeSvgBlob(file) : file;
    const objectUrl = URL.createObjectURL(source);
    try {
      const image = new Image();
      image.src = objectUrl;
      await image.decode();
      if (!image.naturalWidth || !image.naturalHeight || image.naturalWidth > 12000 || image.naturalHeight > 12000) {
        throw new Error('Logo görsel boyutları geçersiz veya çok büyük.');
      }
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 512;
      const context = canvas.getContext('2d');
      if (!context) throw new Error('Logo görseli işlenemedi.');
      const scale = Math.min(1, 448 / Math.max(image.naturalWidth, image.naturalHeight));
      const width = Math.max(1, Math.round(image.naturalWidth * scale));
      const height = Math.max(1, Math.round(image.naturalHeight * scale));
      context.drawImage(image, (512 - width) / 2, (512 - height) / 2, width, height);
      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob((result) => result ? resolve(result) : reject(new Error('Logo PNG biçimine çevrilemedi.')), 'image/png');
      });
      return blob;
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  };

  const inspectProjectZip = async (file) => {
    if (!window.JSZip) throw new Error('ZIP kütüphanesi yüklenemedi; sayfayı yenileyip tekrar dene.');
    const archive = await JSZip.loadAsync(file);
    const entries = Object.values(archive.files).filter((entry) => !entry.dir);
    if (entries.length > 200) throw new Error('Proje ZIP’i en fazla 200 dosya içerebilir.');
    let total = 0;
    for (const entry of entries) {
      const name = entry.name.replaceAll('\\', '/');
      if (name.startsWith('/') || name.split('/').includes('..')) throw new Error('ZIP içinde güvenli olmayan dosya yolu var.');
      const size = entry._data && entry._data.uncompressedSize;
      if (Number.isFinite(size)) total += size;
      if (total > 10 * 1024 * 1024) throw new Error('Proje ZIP’inin açılmış boyutu 10 MB sınırını aşıyor.');
    }
  };

  const fileLabel = (kind, file) => {
    const card = document.querySelector(`.upload-card[data-kind="${kind}"]`);
    const info = card.querySelector('.file-info');
    info.replaceChildren();
    if (!file) {
      info.hidden = true;
      card.classList.remove('has-file');
      return;
    }
    const name = document.createElement('span');
    name.className = 'file-name';
    name.textContent = `${file.name} · ${formatBytes(file.size)}`;
    name.title = file.name;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove-file';
    remove.textContent = 'Kaldır';
    remove.setAttribute('aria-label', `${file.name} dosyasını kaldır`);
    remove.addEventListener('click', () => {
      selected[kind] = null;
      if (kind === 'logo') {
        iconPng.blob = null;
        clearLogoPreview();
      }
      card.querySelector('input[type=file]').value = '';
      fileLabel(kind, null);
      clearMessages();
    });
    info.append(name, remove);
    info.hidden = false;
    card.classList.add('has-file');
  };

  const acceptFile = async (kind, file) => {
    clearMessages();
    const ext = extensionOf(file.name);
    const accepted = {
      html: ['html'],
      json: ['json'],
      project: ['zip'],
      logo: ['png', 'jpg', 'jpeg', 'svg', 'webp']
    };
    if (!accepted[kind].includes(ext)) throw new Error('Bu dosya türü kabul edilmiyor.');
    if (file.size > limits[kind]) throw new Error(`${file.name}: dosya boyutu ${formatBytes(limits[kind])} sınırını aşıyor.`);
    if (kind === 'json') {
      try {
        JSON.parse(await file.text());
      } catch {
        throw new Error('JSON dosyası geçerli bir JSON belgesi değil.');
      }
    }
    if (kind === 'project') await inspectProjectZip(file);
    if (kind === 'logo') {
      iconPng.blob = await rasterizeLogo(file);
      const preview = document.querySelector('.logo-preview');
      if (preview.dataset.objectUrl) URL.revokeObjectURL(preview.dataset.objectUrl);
      preview.dataset.objectUrl = URL.createObjectURL(iconPng.blob);
      preview.src = preview.dataset.objectUrl;
      preview.hidden = false;
    }
    selected[kind] = file;
    fileLabel(kind, file);
  };

  const bindUpload = (card) => {
    const kind = card.dataset.kind;
    const input = card.querySelector('input[type=file]');
    input.addEventListener('change', async () => {
      const file = input.files[0];
      if (!file) return;
      try {
        await acceptFile(kind, file);
      } catch (error) {
        selected[kind] = null;
        if (kind === 'logo') {
          iconPng.blob = null;
          clearLogoPreview();
        }
        input.value = '';
        fileLabel(kind, null);
        showError(error.message);
      }
    });
    card.addEventListener('dragover', (event) => {
      event.preventDefault();
      card.classList.add('dragover');
    });
    card.addEventListener('dragleave', (event) => {
      if (!card.contains(event.relatedTarget)) card.classList.remove('dragover');
    });
    card.addEventListener('drop', async (event) => {
      event.preventDefault();
      card.classList.remove('dragover');
      const file = event.dataTransfer.files[0];
      if (!file) return;
      try {
        await acceptFile(kind, file);
      } catch (error) {
        showError(error.message);
      }
    });
  };

  const apiUrl = () => {
    const value = ui.apiUrl.value.trim().replace(/\/+$/, '');
    if (!value) throw new Error('Vercel API adresini bağlantı ayarlarına gir.');
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || (url.protocol === 'http:' && url.hostname !== 'localhost')) {
      throw new Error('Vercel API adresi HTTPS olmalı.');
    }
    if (url.username || url.password) throw new Error('API adresi kullanıcı bilgisi içeremez.');
    if (url.pathname !== '/' || url.search || url.hash) {
      throw new Error('Vercel API adresine yalnızca kök site adresini gir.');
    }
    return url.origin;
  };

  const apiRequest = async (path, accessKey, options = {}) => {
    const controller = new AbortController();
    const { timeoutMs = 25000, ...fetchOptions } = options;
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${apiUrl()}${path}`, {
        ...fetchOptions,
        signal: controller.signal,
        headers: {
          ...(options.headers || {}),
          'X-APK-Access-Key': accessKey
        },
        cache: 'no-store'
      });
      if (!response.ok) {
        let detail = '';
        try {
          const body = await response.json();
          detail = body.error || body.message || '';
        } catch { /* The API may return a plain-text error. */ }
        throw new Error(detail || `API isteği başarısız oldu (HTTP ${response.status}).`);
      }
      return response;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('Vercel API isteği zaman aşımına uğradı.');
      if (error instanceof TypeError) throw new Error('Vercel API’ye bağlanılamadı. API adresini ve CORS ayarını kontrol et.');
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  };

  const validateInputs = () => {
    for (const kind of ['html', 'json', 'project', 'logo']) {
      if (!selected[kind]) throw new Error('HTML, JSON, ZIP ve Logo dosyalarının dördünü de yükle.');
    }
    const appName = ui.appName.value.trim();
    if (!appName || appName.length > 40) throw new Error('Uygulama adı 1–40 karakter olmalı.');
    const packageName = ui.packageName.value.trim();
    if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName)) {
      throw new Error('Paket kimliği com.ornek.uygulama biçiminde olmalı.');
    }
    if (!ui.accessKey.value.trim()) throw new Error('Vercel APK_ACCESS_KEY gerekli. Bağlantı ayarlarını aç.');
    apiUrl();
    if (!window.JSZip) throw new Error('JSZip yüklenemedi. İnternet bağlantını kontrol edip sayfayı yenile.');
    return { appName, packageName, accessKey: ui.accessKey.value.trim() };
  };

  const createPayload = async (appName, packageName) => {
    const payload = new JSZip();
    const folder = payload.folder('payload');
    folder.file('index.html', await selected.html.arrayBuffer());
    folder.file('data.json', await selected.json.arrayBuffer());
    folder.file('project.zip', await selected.project.arrayBuffer());
    folder.file('icon.png', await iconPng.blob.arrayBuffer());
    folder.file('logo.png', await iconPng.blob.arrayBuffer());
    folder.file('metadata.json', JSON.stringify({
      app_name: appName,
      package_name: packageName,
      logo_name: selected.logo.name.slice(0, 180)
    }));
    return payload.generateAsync({
      type: 'blob',
      mimeType: 'application/zip',
      compression: 'DEFLATE',
      compressionOptions: { level: 1 },
      onUpdate: (meta) => setProgress(5 + Math.round(meta.percent * .1), 'prepare')
    });
  };

  const pollRun = async (buildId, accessKey) => {
    for (let attempt = 0; attempt < 60; attempt++) {
      const response = await apiRequest(`/api/build/status?buildId=${encodeURIComponent(buildId)}`, accessKey);
      const status = await response.json();
      setProgress(Math.max(35, Math.min(88, status.progress || 35)), 'build', ['prepare', 'upload']);
      ui.success.hidden = false;
      ui.success.textContent = status.message || 'GitHub Actions APK’yı derliyor…';
      if (status.runUrl) {
        latestRunUrl = status.runUrl;
        ui.runLink.href = status.runUrl;
        ui.runLink.hidden = false;
        ui.runLink.textContent = 'GitHub Actions çalıştırma günlüğünü aç';
      }
      if (status.status === 'completed') {
        if (status.conclusion !== 'success') {
          const error = new Error(status.message || 'GitHub Actions APK derlemesini başarısız tamamladı.');
          error.runUrl = status.runUrl;
          throw error;
        }
        return status;
      }
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    throw new Error('APK derlemesi 5 dakika içinde tamamlanmadı. Actions çalışma günlüğünü kontrol et.');
  };

  const downloadArtifact = async (buildId, accessKey) => {
    const response = await apiRequest(`/api/build/artifact?buildId=${encodeURIComponent(buildId)}`, accessKey, {
      timeoutMs: 120000
    });
    const archive = await JSZip.loadAsync(await response.arrayBuffer());
    const apkEntry = Object.values(archive.files).find((entry) => !entry.dir && entry.name.toLowerCase().endsWith('.apk'));
    if (!apkEntry) throw new Error('İndirilen Actions artifact’ında APK dosyası bulunamadı.');
    const apk = await apkEntry.async('blob');
    downloadUrl = URL.createObjectURL(new Blob([apk], { type: 'application/vnd.android.package-archive' }));
    const name = ui.appName.value.trim().replace(/[^a-z0-9._-]+/gi, '-').replace(/^-|-$/g, '').toLowerCase() || 'uygulama';
    ui.download.href = downloadUrl;
    ui.download.download = `${name}.apk`;
    ui.download.textContent = `${name}.apk dosyasını indir`;
    ui.download.hidden = false;
  };

  const runBuild = async () => {
    clearMessages();
    latestRunUrl = '';
    ui.build.disabled = true;
    setProgress(2, 'prepare');
    try {
      const { appName, packageName, accessKey } = validateInputs();
      ui.success.hidden = false;
      ui.success.textContent = 'Yükleme paketi hazırlanıyor…';
      const payload = await createPayload(appName, packageName);
      if (payload.size > limits.payload) throw new Error(`Hazırlanan paket ${formatBytes(payload.size)}; Vercel sınırı ${formatBytes(limits.payload)}. Daha küçük dosyalar seç.`);
      setProgress(18, 'upload', ['prepare']);
      ui.success.textContent = 'Payload GitHub deposuna güvenli şekilde aktarılıyor…';
      const configHeader = btoa(unescape(encodeURIComponent(JSON.stringify({
        appName,
        packageName,
        logoName: selected.logo.name.slice(0, 180)
      }))));
      const startResponse = await apiRequest('/api/build/start', accessKey, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/zip',
          'X-Build-Config': configHeader
        },
        body: payload
      });
      const { buildId } = await startResponse.json();
      if (!/^[0-9a-f]{32}$/.test(buildId || '')) throw new Error('Build servisi geçersiz bir işlem kimliği döndürdü.');
      setProgress(34, 'build', ['prepare', 'upload']);
      ui.success.textContent = 'GitHub Actions kuyruğu bekleniyor…';
      const result = await pollRun(buildId, accessKey);
      ui.success.textContent = 'APK artifact’ı indiriliyor ve doğrulanıyor…';
      await downloadArtifact(buildId, accessKey);
      setProgress(100, 'ready', ['prepare', 'upload', 'build', 'ready']);
      ui.success.textContent = 'APK hazır. İndirme bağlantısı aşağıda.';
      if (result.runUrl) {
        ui.runLink.href = result.runUrl;
        ui.runLink.hidden = false;
      }
    } catch (error) {
      const runUrl = error.runUrl || '';
      setProgress(0, '', []);
      showError(error.message || 'APK oluşturulurken beklenmeyen bir hata oluştu.', runUrl || latestRunUrl);
    } finally {
      ui.build.disabled = false;
    }
  };

  const configuredUrl = config.API_BASE_URL || localStorage.getItem('apk-maker-api-url') || '';
  ui.apiUrl.value = configuredUrl;
  ui.apiUrl.addEventListener('change', () => {
    const value = ui.apiUrl.value.trim().replace(/\/+$/, '');
    if (value) localStorage.setItem('apk-maker-api-url', value);
    else localStorage.removeItem('apk-maker-api-url');
  });
  document.querySelectorAll('.upload-card').forEach(bindUpload);
  ui.build.addEventListener('click', runBuild);
})();
