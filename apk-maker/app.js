(() => {
  'use strict';

  const limits = {
    html: 1024 * 1024,
    json: 512 * 1024,
    project: 2 * 1024 * 1024,
    logo: 5 * 1024 * 1024,
    sound: 5 * 1024 * 1024,
    payload: 12 * 1024 * 1024
  };
  const selected = { html: null, json: null, project: null, logo: null, sound: null };
  let csrfToken = '';
  let downloadUrl = '';
  let latestRunUrl = '';
  const historyKey = 'asikurt-apk-history';

  const ui = {
    login: document.querySelector('#github-login'),
    account: document.querySelector('#account'),
    authNotice: document.querySelector('#auth-notice'),
    appName: document.querySelector('#app-name'),
    packageName: document.querySelector('#package-name'),
    build: document.querySelector('#build-button'),
    quickBuild: document.querySelector('#quick-build'),
    bar: document.querySelector('#progress-bar'),
    state: document.querySelector('#build-state'),
    error: document.querySelector('#error-box'),
    success: document.querySelector('#success-box'),
    download: document.querySelector('#download-button'),
    runLink: document.querySelector('#run-link'),
    systemBadge: document.querySelector('#system-badge')
  };

  const formatBytes = (size) => {
    if (size < 1024) return `${size} B`;
    if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
    return `${(size / (1024 * 1024)).toFixed(2)} MB`;
  };

  const extensionOf = (name) => {
    const match = /\.([a-z0-9]+)$/i.exec(name);
    return match ? match[1].toLowerCase() : '';
  };

  const setProgress = (percent, stage, done = []) => {
    ui.bar.style.width = `${Math.max(0, Math.min(100, percent))}%`;
    document.querySelectorAll('.steps li').forEach((item) => {
      item.classList.toggle('active', item.dataset.stage === stage);
      item.classList.toggle('done', done.includes(item.dataset.stage));
    });
  };

  const clearMessages = () => {
    ui.error.hidden = true;
    ui.success.hidden = true;
    ui.runLink.hidden = true;
    ui.download.hidden = true;
    if (downloadUrl) URL.revokeObjectURL(downloadUrl);
    downloadUrl = '';
  };

  const showError = (message, runUrl = '') => {
    ui.error.textContent = message;
    ui.error.hidden = false;
    ui.success.hidden = true;
    ui.state.textContent = 'Başarısız';
    if (runUrl) {
      ui.runLink.href = runUrl;
      ui.runLink.hidden = false;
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
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove-file';
    remove.textContent = 'Kaldır';
    remove.addEventListener('click', () => {
      selected[kind] = null;
      card.querySelector('input').value = '';
      if (kind === 'logo') {
        document.querySelector('#logo-preview').hidden = true;
        document.querySelector('#logo-placeholder').hidden = false;
        document.querySelector('#summary-logo').hidden = true;
        document.querySelector('#summary-placeholder').hidden = false;
      }
      if (kind === 'sound') {
        document.querySelector('#sound-preview').hidden = true;
        document.querySelector('#sound-preview').removeAttribute('src');
      }
      fileLabel(kind, null);
      updateSummary();
    });
    info.append(name, remove);
    info.hidden = false;
  };

  const inspectZip = async (file) => {
    if (!window.JSZip) throw new Error('JSZip yüklenemedi; sayfayı yenileyip tekrar dene.');
    const archive = await JSZip.loadAsync(file);
    const entries = Object.values(archive.files).filter((entry) => !entry.dir);
    if (entries.length > 200) throw new Error('ZIP en fazla 200 dosya içerebilir.');
    let total = 0;
    for (const entry of entries) {
      const name = entry.name.replaceAll('\\', '/');
      if (name.startsWith('/') || name.split('/').includes('..')) {
        throw new Error(`ZIP içinde güvenli olmayan yol var: ${name}`);
      }
      const size = entry._data && entry._data.uncompressedSize;
      if (Number.isFinite(size)) total += size;
      if (total > 10 * 1024 * 1024) throw new Error('ZIP açıldığında 10 MB sınırını aşamaz.');
    }
  };

  const rasterizeLogo = async (file) => {
    const extension = extensionOf(file.name);
    if (!['png', 'jpg', 'jpeg', 'webp'].includes(extension)) throw new Error('Logo PNG, JPG veya WebP olmalı.');
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      if (!image.naturalWidth || !image.naturalHeight || Math.max(image.naturalWidth, image.naturalHeight) > 12000) {
        throw new Error('Logo boyutları geçersiz veya çok büyük.');
      }
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 512;
      const context = canvas.getContext('2d');
      const scale = Math.min(448 / Math.max(image.naturalWidth, image.naturalHeight), 1);
      const width = Math.round(image.naturalWidth * scale);
      const height = Math.round(image.naturalHeight * scale);
      context.drawImage(image, (512 - width) / 2, (512 - height) / 2, width, height);
      return await new Promise((resolve, reject) => canvas.toBlob(
        (blob) => blob ? resolve(blob) : reject(new Error('Logo PNG olarak hazırlanamadı.')),
        'image/png'
      ));
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const acceptFile = async (kind, file) => {
    clearMessages();
    const ext = extensionOf(file.name);
    const accepted = {
      html: ['html', 'htm'],
      json: ['json'],
      project: ['zip'],
      logo: ['png', 'jpg', 'jpeg', 'webp'],
      sound: ['mp3', 'wav', 'ogg']
    };
    if (!accepted[kind].includes(ext)) throw new Error('Dosya türü bu bölüm için kabul edilmiyor.');
    if (file.size > limits[kind]) throw new Error(`${file.name}: dosya boyutu sınırı aştı (${formatBytes(limits[kind])}).`);
    if (kind === 'html') {
      const text = await file.text();
      if (!/<html|<!doctype|<body|<head/i.test(text) && text.length > 4096) {
        throw new Error('HTML dosyası geçerli bir WebView belgesi olarak okunamadı.');
      }
    }
    if (kind === 'json') {
      const text = await file.text();
      try {
        JSON.parse(text);
      } catch (error) {
        let line = '';
        const match = /position (\d+)/i.exec(error.message);
        if (match) {
          const position = Number(match[1]);
          line = ` · Satır ${text.slice(0, position).split('\n').length}`;
        }
        throw new Error(`JSON biçimi geçersiz${line}: ${error.message}`);
      }
    }
    if (kind === 'project') await inspectZip(file);
    if (kind === 'logo') {
      const png = await rasterizeLogo(file);
      const preview = document.querySelector('#logo-preview');
      preview.src = URL.createObjectURL(png);
      preview.hidden = false;
      document.querySelector('#logo-placeholder').hidden = true;
      document.querySelector('#summary-logo').src = preview.src;
      document.querySelector('#summary-logo').hidden = false;
      document.querySelector('#summary-placeholder').hidden = true;
      selected.logo = new File([png], 'logo.png', { type: 'image/png' });
    } else if (kind === 'sound') {
      selected.sound = file;
      document.querySelector('#sound-preview').src = URL.createObjectURL(file);
      document.querySelector('#sound-preview').hidden = false;
      document.querySelector('#sound-enabled').checked = true;
    } else {
      selected[kind] = file;
    }
    fileLabel(kind, selected[kind] || file);
    updateSummary();
  };

  document.querySelectorAll('.upload-card').forEach((card) => {
    const kind = card.dataset.kind;
    const input = card.querySelector('input[type=file]');
    if (!input) return;
    input.addEventListener('change', async () => {
      if (!input.files[0]) return;
      try { await acceptFile(kind, input.files[0]); }
      catch (error) {
        selected[kind] = null;
        input.value = '';
        fileLabel(kind, null);
        showError(error.message);
      }
    });
    card.addEventListener('dragover', (event) => {
      event.preventDefault();
      card.classList.add('dragover');
    });
    card.addEventListener('dragleave', () => card.classList.remove('dragover'));
    card.addEventListener('drop', async (event) => {
      event.preventDefault();
      card.classList.remove('dragover');
      const file = event.dataTransfer.files[0];
      if (!file) return;
      try { await acceptFile(kind, file); }
      catch (error) { showError(error.message); }
    });
  });

  const updateSummary = () => {
    const name = document.querySelector('#app-name').value.trim() || 'Yeni Uygulama';
    const packageName = document.querySelector('#package-name').value.trim();
    const source = selected.html
      ? selected.project ? 'HTML + ZIP varlıkları' : 'HTML dosyası'
      : 'kaynak bekliyor';
    document.querySelector('#summary-text').textContent = `${name} · ${packageName || 'paket adı eksik'} · ${source}`;
  };
  document.querySelectorAll('#app-name,#package-name').forEach((input) => input.addEventListener('input', updateSummary));

  const apiRequest = async (path, options = {}) => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), options.timeoutMs || 25000);
    try {
      const response = await fetch(path, {
        ...options,
        signal: controller.signal,
        headers: {
          ...(options.headers || {}),
          ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {})
        },
        cache: 'no-store'
      });
      if (!response.ok) {
        let detail = '';
        try { detail = (await response.json()).error || ''; } catch {}
        throw new Error(detail || `API isteği başarısız oldu (HTTP ${response.status}).`);
      }
      return response;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('İstek zaman aşımına uğradı. Ağ bağlantısını ve GitHub çalıştırmasını kontrol et.');
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  };

  const loadConfig = async () => {
    try {
      const response = await apiRequest('/api/apk/config');
      const config = await response.json();
      csrfToken = config.csrfToken || '';
      ui.authNotice.hidden = config.oauthConfigured;
      ui.systemBadge.textContent = config.oauthConfigured ? 'GitHub OAuth hazır' : 'OAuth yapılandırması eksik';
      if (config.authenticated) {
        const me = await apiRequest('/api/apk/me').then((result) => result.json());
        ui.login.hidden = true;
        ui.account.hidden = false;
        ui.account.textContent = `@${me.login}`;
      } else {
        ui.login.hidden = false;
        ui.account.hidden = true;
      }
    } catch (error) {
      ui.authNotice.hidden = false;
      ui.authNotice.textContent = error.message;
      ui.systemBadge.textContent = 'Sistem API’ye bağlanamadı';
    }
  };

  ui.login.addEventListener('click', () => { location.href = '/auth/github'; });

  const validateInputs = () => {
    if (!selected.html) throw new Error('HTML dosyası yüklenmeli.');
    if (!selected.logo) throw new Error('Uygulama logosu yüklenmeli.');
    if (selected.project && selected.project.name.toLowerCase().endsWith('.zip') === false) {
      throw new Error('ZIP kaynağı geçerli değil.');
    }
    const appName = document.querySelector('#app-name').value.trim();
    const packageName = document.querySelector('#package-name').value.trim();
    if (!appName || appName.length > 40) throw new Error('Uygulama adı 1-40 karakter olmalı.');
    if (!/^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/.test(packageName)) {
      throw new Error('Paket adı geçersiz. Örn. com.asikurt.uygulama');
    }
    const versionCode = Number(document.querySelector('#version-code').value);
    if (!Number.isInteger(versionCode) || versionCode < 1) throw new Error('Sürüm kodu pozitif bir tam sayı olmalı.');
    return {
      appName, packageName,
      versionName: document.querySelector('#version-name').value.trim() || '1.0',
      versionCode,
      minSdk: Number(document.querySelector('#min-sdk').value),
      orientation: document.querySelector('#orientation').value,
      internet: document.querySelector('#internet').value === 'true',
      fullscreen: document.querySelector('#fullscreen').value === 'true',
      statusbar: document.querySelector('#statusbar').value === 'true',
      splash: document.querySelector('#splash').value === 'true',
      description: document.querySelector('#description').value.trim()
    };
  };

  const createPayload = async (settings) => {
    if (!window.JSZip) throw new Error('ZIP kütüphanesi yüklenemedi.');
    const payload = new JSZip();
    const folder = payload.folder('payload');
    if (selected.html) folder.file('index.html', await selected.html.arrayBuffer());
    if (selected.json) folder.file('data.json', await selected.json.arrayBuffer());
    if (selected.project) folder.file('project.zip', await selected.project.arrayBuffer());
    if (selected.logo) folder.file('icon.png', await selected.logo.arrayBuffer());
    if (selected.sound && document.querySelector('#sound-enabled').checked) {
      folder.file('opening.' + extensionOf(selected.sound.name), await selected.sound.arrayBuffer());
    }
    folder.file('metadata.json', JSON.stringify({
      app_name: settings.appName,
      package_name: settings.packageName,
      logo_name: selected.logo ? 'logo.png' : 'default',
      version_name: settings.versionName,
      version_code: settings.versionCode,
      min_sdk: settings.minSdk,
      orientation: settings.orientation,
      internet: settings.internet,
      fullscreen: settings.fullscreen,
      statusbar: settings.statusbar,
      splash: settings.splash,
      description: settings.description,
      opening_sound: Boolean(selected.sound && document.querySelector('#sound-enabled').checked)
    }));
    return payload.generateAsync({ type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 6 } }, (meta) => {
      setProgress(5 + Math.round(meta.percent * .15), 'prepare');
    });
  };

  const pollRun = async (buildId) => {
    for (let attempt = 0; attempt < 72; attempt++) {
      const response = await apiRequest(`/api/build/status?buildId=${encodeURIComponent(buildId)}`);
      const status = await response.json();
      setProgress(status.progress || 60, status.status === 'completed' ? 'verify' : 'build',
        status.status === 'completed' ? ['prepare', 'check', 'build'] : ['prepare', 'check']);
      ui.state.textContent = status.status === 'completed' ? 'Doğrulanıyor' : 'Derleniyor';
      ui.success.hidden = false;
      ui.success.textContent = status.message || 'GitHub Actions çalışıyor…';
      if (status.runUrl) {
        latestRunUrl = status.runUrl;
        ui.runLink.href = status.runUrl;
        ui.runLink.hidden = false;
      }
      if (status.status === 'completed') {
        if (status.conclusion !== 'success') {
          throw Object.assign(new Error(status.message || 'GitHub Actions derlemesi başarısız oldu.'), { runUrl: status.runUrl });
        }
        return status;
      }
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
    throw new Error('Derleme 6 dakika içinde tamamlanmadı. GitHub Actions günlüğünü kontrol et.');
  };

  const downloadArtifact = async (buildId) => {
    const response = await apiRequest(`/api/build/artifact?buildId=${encodeURIComponent(buildId)}`, {
      timeoutMs: 120000
    });
    const archive = await JSZip.loadAsync(await response.arrayBuffer());
    const apkEntry = Object.values(archive.files).find((entry) => !entry.dir && entry.name.toLowerCase().endsWith('.apk'));
    if (!apkEntry) throw new Error('Artifact içinde APK bulunamadı.');
    const apk = await apkEntry.async('blob');
    downloadUrl = URL.createObjectURL(new Blob([apk], { type: 'application/vnd.android.package-archive' }));
    const name = document.querySelector('#app-name').value.trim().replace(/[^a-z0-9._-]+/gi, '-').toLowerCase();
    ui.download.href = downloadUrl;
    ui.download.download = `${name || 'uygulama'}.apk`;
  };

  const saveHistory = (item) => {
    const history = JSON.parse(localStorage.getItem(historyKey) || '[]');
    history.unshift(item);
    localStorage.setItem(historyKey, JSON.stringify(history.slice(0, 20)));
    renderHistory();
  };

  const renderHistory = () => {
    const history = JSON.parse(localStorage.getItem(historyKey) || '[]');
    const target = document.querySelector('#history-list');
    if (!history.length) {
      target.innerHTML = '<p class="muted">Henüz derleme yok.</p>';
      return;
    }
    target.replaceChildren();
    for (const item of history) {
      const row = document.createElement('div');
      row.className = 'history-item';
      row.innerHTML = `<strong>${item.name}</strong><span>${item.version}</span><span>${item.date}</span><span>${item.status}</span>`;
      target.append(row);
    }
  };

  const runBuild = async () => {
    clearMessages();
    latestRunUrl = '';
    ui.build.disabled = true;
    ui.quickBuild.disabled = true;
    setProgress(2, 'prepare');
    ui.state.textContent = 'Hazırlanıyor';
    try {
      const settings = validateInputs();
      const payload = await createPayload(settings);
      if (payload.size > limits.payload) throw new Error(`Hazırlanan paket ${formatBytes(payload.size)} sınırını aşamaz.`);
      setProgress(20, 'check', ['prepare']);
      ui.success.hidden = false;
      ui.success.textContent = 'Dosyalar doğrulanıyor ve GitHub’a aktarılıyor…';
      const configHeader = btoa(unescape(encodeURIComponent(JSON.stringify({
        appName: settings.appName,
        packageName: settings.packageName,
        logoName: selected.logo ? 'logo.png' : 'default'
      }))));
      const startResponse = await apiRequest('/api/build/start', {
        method: 'POST',
        timeoutMs: 60000,
        headers: {
          'Content-Type': 'application/zip',
          'X-Build-Config': configHeader
        },
        body: payload
      });
      const { buildId } = await startResponse.json();
      if (!/^[0-9a-f]{32}$/.test(buildId || '')) throw new Error('Build kimliği geçersiz.');
      setProgress(38, 'build', ['prepare', 'check']);
      ui.state.textContent = 'Derleniyor';
      await pollRun(buildId);
      setProgress(92, 'verify', ['prepare', 'check', 'build']);
      ui.success.textContent = 'APK indiriliyor ve doğrulanıyor…';
      await downloadArtifact(buildId);
      setProgress(100, 'ready', ['prepare', 'check', 'build', 'verify', 'ready']);
      ui.state.textContent = 'Tamamlandı';
      ui.download.hidden = false;
      ui.success.textContent = 'APK hazır. İndirme başlatılıyor; başlamazsa aşağıdaki düğmeye bas.';
      ui.download.click();
      if (latestRunUrl) { ui.runLink.href = latestRunUrl; ui.runLink.hidden = false; }
      saveHistory({ name: settings.appName, version: settings.versionName, date: new Date().toLocaleString('tr-TR'), status: 'Başarılı' });
    } catch (error) {
      setProgress(0, '', []);
      showError(error.message || 'Beklenmeyen bir derleme hatası oluştu.', error.runUrl || latestRunUrl);
      saveHistory({ name: document.querySelector('#app-name').value.trim() || 'APK', version: document.querySelector('#version-name').value.trim() || '1.0', date: new Date().toLocaleString('tr-TR'), status: 'Başarısız' });
    } finally {
      ui.build.disabled = false;
      ui.quickBuild.disabled = false;
    }
  };

  ui.build.addEventListener('click', runBuild);
  ui.quickBuild.addEventListener('click', runBuild);
  document.querySelector('#sound-enabled').addEventListener('change', (event) => {
    if (!event.target.checked) document.querySelector('#sound-preview').pause();
  });
  document.querySelectorAll('.sidebar a').forEach((link) => link.addEventListener('click', () => {
    document.querySelectorAll('.sidebar a').forEach((item) => item.classList.remove('active'));
    link.classList.add('active');
  }));
  renderHistory();
  updateSummary();
  loadConfig();
})();
