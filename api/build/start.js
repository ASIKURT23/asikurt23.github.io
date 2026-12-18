const crypto = require('node:crypto');
const {
  authorize, decodeBuildConfig, deletePayloadBranch, githubConfig, githubRequest, json,
  readPayload, repoPath, requirePrivateRepository
} = require('../../lib/apk-github');

async function startBuild(req, res) {
  if (!authorize(req, res, 'POST')) return;
  let config;
  let branch = '';
  let dispatchAttempted = false;
  try {
    config = githubConfig();
    await requirePrivateRepository(config);
    const build = decodeBuildConfig(req.headers['x-build-config']);
    const payload = await readPayload(req);
    const buildId = crypto.randomUUID().replaceAll('-', '');
    branch = `apk-build-${buildId}`;

    const baseRef = await githubRequest(config, repoPath(
      config,
      `/git/ref/heads/${encodeURIComponent(config.branch)}`
    ));
    await githubRequest(config, repoPath(config, '/git/refs'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: baseRef.object.sha })
    });

    await githubRequest(config, repoPath(
      config,
      `/contents/.apk-builds/${buildId}/payload.zip`
    ), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: `Add APK build payload ${buildId}`,
        content: payload.toString('base64'),
        branch
      })
    });

    dispatchAttempted = true;
    await githubRequest(config, repoPath(
      config,
      `/actions/workflows/${encodeURIComponent(config.workflow)}/dispatches`
    ), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ref: branch,
        inputs: {
          build_id: buildId,
          payload_ref: branch,
          app_name: build.appName,
          package_name: build.packageName,
          logo_name: build.logoName
        }
      })
    });

    json(res, 202, { buildId, status: 'queued' });
  } catch (error) {
    if (config && branch && (!dispatchAttempted || (error.status >= 400 && error.status < 500))) {
      try {
        await deletePayloadBranch(config, branch);
      } catch (cleanupError) {
        console.error('Failed to clean up incomplete APK payload branch:', cleanupError.message);
      }
    }
    const status = error.status || (/Vercel GitHub ortam ayarı/.test(error.message) ? 503 : 502);
    json(res, status, { error: error.message || 'APK build başlatılamadı.' });
  }
}

module.exports = startBuild;
module.exports.config = { api: { bodyParser: false } };
