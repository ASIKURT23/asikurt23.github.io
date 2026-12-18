const { authorize, findRun, githubConfig, json, streamArtifact } = require('../../lib/apk-github');

module.exports = async function downloadArtifact(req, res) {
  if (!authorize(req, res, 'GET')) return;
  try {
    const buildId = String(req.query && req.query.buildId || '');
    const config = githubConfig();
    const run = await findRun(config, buildId);
    if (!run) {
      json(res, 404, { error: 'GitHub Actions çalıştırması bulunamadı.' });
      return;
    }
    if (run.status !== 'completed' || run.conclusion !== 'success') {
      json(res, 409, { error: 'APK artifact’ı henüz hazır değil.' });
      return;
    }
    await streamArtifact(config, run.id, res);
  } catch (error) {
    if (!res.headersSent) {
      json(res, error.message === 'Build kimliği geçersiz.' ? 400 : 502, {
        error: error.message || 'APK artifact’ı indirilemedi.'
      });
    } else {
      res.destroy(error);
    }
  }
};
