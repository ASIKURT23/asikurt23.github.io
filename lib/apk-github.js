const crypto = require('node:crypto');
const { Readable } = require('node:stream');
const { pipeline } = require('node:stream/promises');

const MAX_PAYLOAD_BYTES = 12 * 1024 * 1024;
const PACKAGE_PATTERN = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z][A-Za-z0-9_]*)+$/;

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function authorize(req, res, method) {
  if (req.githubAuthorized) {
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== method) {
      res.setHeader("Allow", `${method}, OPTIONS`);
      json(res, 405, { error: "Bu API isteği için HTTP yöntemi desteklenmiyor." });
      return false;
    }
    return true;
  }
  const allowedOrigin = process.env.APP_ALLOWED_ORIGIN;
  if (!allowedOrigin) {
    json(res, 503, { error: 'Backend origin ayarı eksik; Vercel APP_ALLOWED_ORIGIN ayarlanmalı.' });
    return false;
  }
  res.setHeader('Access-Control-Allow-Origin', allowedOrigin);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-APK-Access-Key, X-Build-Config');
  res.setHeader('Access-Control-Max-Age', '600');
  res.setHeader('Vary', 'Origin');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return false;
  }
  if (req.headers.origin !== allowedOrigin) {
    json(res, 403, { error: 'Bu siteye bu API’yi kullanma izni verilmemiş.' });
    return false;
  }
  if (req.method !== method) {
    res.setHeader('Allow', `${method}, OPTIONS`);
    json(res, 405, { error: 'Bu API isteği için HTTP yöntemi desteklenmiyor.' });
    return false;
  }

  const expected = process.env.APK_ACCESS_KEY || '';
  const provided = req.headers['x-apk-access-key'] || '';
  const expectedBuffer = Buffer.from(expected);
  const providedBuffer = Buffer.from(provided);
  if (!expected || expectedBuffer.length !== providedBuffer.length
      || !crypto.timingSafeEqual(expectedBuffer, providedBuffer)) {
    json(res, 401, { error: 'Özel erişim anahtarı geçersiz veya Vercel’de ayarlanmamış.' });
    return false;
  }
  return true;
}

function githubConfig() {
  const config = {
    owner: process.env.GITHUB_OWNER,
    repo: process.env.GITHUB_REPO,
    token: process.env.GITHUB_TOKEN,
    branch: process.env.GITHUB_BRANCH || 'main',
    workflow: process.env.GITHUB_WORKFLOW_FILE || 'build-apk.yml'
  };
  const missing = Object.entries(config).filter(([key, value]) => key !== 'branch' && !value).map(([key]) => key);
  if (missing.length) throw new Error(`Vercel GitHub ortam ayarı eksik: ${missing.join(', ')}`);
  return config;
}

async function githubRequest(config, path, options = {}) {
  const response = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${config.token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(options.headers || {})
    },
    cache: 'no-store'
  });
  if (response.status === 204) return null;
  let result;
  try {
    result = await response.json();
  } catch {
    result = null;
  }
  if (!response.ok) {
    const message = result && typeof result.message === 'string' ? result.message : 'GitHub API isteği reddedildi.';
    throw Object.assign(new Error(`GitHub API HTTP ${response.status}: ${message}`), { status: response.status });
  }
  return result;
}

async function requirePrivateRepository(config) {
  const repository = await githubRequest(config, repoPath(config, ''));
  if (!repository || repository.private !== true) {
    throw Object.assign(
      new Error('APK backend deposu private olmalı. Yüklenen dosyalar yalnızca private depoya aktarılır.'),
      { status: 409 }
    );
  }
}

function repoPath(config, path) {
  return `/repos/${encodeURIComponent(config.owner)}/${encodeURIComponent(config.repo)}${path}`;
}

function decodeBuildConfig(value) {
  if (typeof value !== 'string' || value.length > 4096 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new Error('APK ayar başlığı geçersiz.');
  }
  let config;
  try {
    config = JSON.parse(Buffer.from(value, 'base64').toString('utf8'));
  } catch {
    throw new Error('APK ayarları okunamadı.');
  }
  if (!config || typeof config.appName !== 'string' || !config.appName.trim() || config.appName.length > 40) {
    throw new Error('Uygulama adı 1–40 karakter olmalı.');
  }
  if (typeof config.packageName !== 'string' || !PACKAGE_PATTERN.test(config.packageName)) {
    throw new Error('Android paket kimliği geçersiz.');
  }
  if (typeof config.logoName !== 'string' || !config.logoName.trim() || config.logoName.length > 180
      || /[\u0000-\u001f]/.test(config.logoName)) {
    throw new Error('Logo dosya adı geçersiz.');
  }
  return config;
}

async function readPayload(req) {
  const contentLength = Number(req.headers['content-length'] || 0);
  if (contentLength > MAX_PAYLOAD_BYTES) throw Object.assign(new Error('Payload en fazla 12 MB olabilir.'), { status: 413 });
  if (!/^application\/zip(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
    throw Object.assign(new Error('Payload application/zip biçiminde gönderilmeli.'), { status: 415 });
  }
  const chunks = [];
  let size = 0;
  let tooLarge = false;
  await new Promise((resolve, reject) => {
    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > MAX_PAYLOAD_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', resolve);
    req.on('error', reject);
  });
  if (tooLarge) throw Object.assign(new Error('Payload en fazla 12 MB olabilir.'), { status: 413 });
  const payload = Buffer.concat(chunks);
  if (payload.length < 4 || payload[0] !== 0x50 || payload[1] !== 0x4b) {
    throw Object.assign(new Error('Yüklenen payload geçerli bir ZIP arşivi değil.'), { status: 400 });
  }
  return payload;
}

async function deletePayloadBranch(config, branch) {
  return githubRequest(config, repoPath(config, `/git/refs/heads/${encodeURIComponent(branch)}`), {
    method: 'DELETE'
  });
}

function buildBranch(buildId) {
  if (typeof buildId !== 'string' || !/^[0-9a-f]{32}$/.test(buildId)) {
    throw new Error('Build kimliği geçersiz.');
  }
  return `apk-build-${buildId}`;
}

async function findRun(config, buildId) {
  const branch = buildBranch(buildId);
  const workflow = encodeURIComponent(config.workflow);
  const result = await githubRequest(config, repoPath(
    config,
    `/actions/workflows/${workflow}/runs?event=workflow_dispatch&branch=${encodeURIComponent(branch)}&per_page=1`
  ));
  return result && Array.isArray(result.workflow_runs) ? result.workflow_runs[0] || null : null;
}

async function streamArtifact(config, runId, res) {
  if (!/^\d+$/.test(String(runId))) throw new Error('GitHub Actions run kimliği geçersiz.');
  const artifactResponse = await githubRequest(config, repoPath(config, `/actions/runs/${runId}/artifacts`));
  const artifact = artifactResponse && Array.isArray(artifactResponse.artifacts)
    ? artifactResponse.artifacts.find((item) => item.name === 'apk-artifact' && !item.expired)
    : null;
  if (!artifact) throw new Error('apk-artifact henüz hazır değil veya süresi dolmuş.');

  const download = await fetch(artifact.archive_download_url, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${config.token}`,
      'X-GitHub-Api-Version': '2022-11-28'
    },
    redirect: 'follow',
    cache: 'no-store'
  });
  if (!download.ok || !download.body) throw new Error(`Artifact indirilemedi (HTTP ${download.status}).`);

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', 'attachment; filename="apk-artifact.zip"');
  res.setHeader('Cache-Control', 'no-store');
  await pipeline(Readable.fromWeb(download.body), res);
}

module.exports = {
  MAX_PAYLOAD_BYTES,
  authorize,
  buildBranch,
  decodeBuildConfig,
  deletePayloadBranch,
  findRun,
  githubConfig,
  githubRequest,
  json,
  requirePrivateRepository,
  readPayload,
  repoPath,
  streamArtifact
};
