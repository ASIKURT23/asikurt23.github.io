const { authorize, findRun, githubConfig, json } = require('../../lib/apk-github');

module.exports = async function buildStatus(req, res) {
  if (!authorize(req, res, 'GET')) return;
  try {
    const buildId = String(req.query && req.query.buildId || '');
    const config = githubConfig();
    const run = await findRun(config, buildId);
    if (!run) {
      json(res, 200, {
        status: 'queued',
        progress: 36,
        message: 'GitHub Actions çalıştırması kuyruğa ekleniyor…'
      });
      return;
    }

    const runUrl = run.html_url;
    if (run.status !== 'completed') {
      json(res, 200, {
        status: run.status,
        progress: run.status === 'queued' || run.status === 'waiting' ? 42 : 62,
        runUrl,
        message: run.status === 'queued' || run.status === 'waiting'
          ? 'GitHub Actions runner’ı bekleniyor…'
          : 'Android APK Gradle ile derleniyor…'
      });
      return;
    }

    json(res, 200, {
      status: 'completed',
      conclusion: run.conclusion,
      progress: 90,
      runUrl,
      message: run.conclusion === 'success'
        ? 'Derleme başarılı; APK artifact’ı alınıyor…'
        : 'GitHub Actions derlemesi başarısız oldu. Çalıştırma günlüğünü aç.'
    });
  } catch (error) {
    json(res, error.message === 'Build kimliği geçersiz.' ? 400 : 502, {
      error: error.message || 'GitHub Actions durumu okunamadı.'
    });
  }
};
