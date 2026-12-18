const assert = require('node:assert/strict');
const test = require('node:test');
const { Readable } = require('node:stream');
const startBuild = require('../api/build/start');
const { authorize, buildBranch, decodeBuildConfig, requirePrivateRepository } = require('../lib/apk-github');

function responseRecorder() {
  const headers = {};
  return {
    headers,
    statusCode: 200,
    body: '',
    setHeader(name, value) { headers[name.toLowerCase()] = value; },
    end(value = '') { this.body = value; }
  };
}

test('build branches accept only server-generated UUIDs', () => {
  assert.equal(buildBranch('a'.repeat(32)), `apk-build-${'a'.repeat(32)}`);
  assert.throws(() => buildBranch('../main'), /Build kimliği geçersiz/);
});

test('workflow metadata is validated before dispatch', () => {
  const valid = Buffer.from(JSON.stringify({
    appName: 'Örnek Uygulama',
    packageName: 'com.example.app',
    logoName: 'logo.svg'
  })).toString('base64');
  assert.equal(decodeBuildConfig(valid).packageName, 'com.example.app');

  const invalid = Buffer.from(JSON.stringify({
    appName: 'Örnek',
    packageName: 'com..app',
    logoName: 'logo.svg'
  })).toString('base64');
  assert.throws(() => decodeBuildConfig(invalid), /paket kimliği geçersiz/);
});

test('API access requires the configured origin and access key', () => {
  const saved = {
    origin: process.env.APP_ALLOWED_ORIGIN,
    key: process.env.APK_ACCESS_KEY
  };
  process.env.APP_ALLOWED_ORIGIN = 'https://asikurt23.github.io';
  process.env.APK_ACCESS_KEY = 'test-secret';
  try {
    const allowed = responseRecorder();
    assert.equal(authorize({
      method: 'POST',
      headers: { origin: 'https://asikurt23.github.io', 'x-apk-access-key': 'test-secret' }
    }, allowed, 'POST'), true);

    const denied = responseRecorder();
    assert.equal(authorize({
      method: 'POST',
      headers: { origin: 'https://attacker.example', 'x-apk-access-key': 'test-secret' }
    }, denied, 'POST'), false);
    assert.equal(denied.statusCode, 403);

    const wrongKey = responseRecorder();
    assert.equal(authorize({
      method: 'POST',
      headers: { origin: 'https://asikurt23.github.io', 'x-apk-access-key': 'wrong' }
    }, wrongKey, 'POST'), false);
    assert.equal(wrongKey.statusCode, 401);
  } finally {
    if (saved.origin === undefined) delete process.env.APP_ALLOWED_ORIGIN;
    else process.env.APP_ALLOWED_ORIGIN = saved.origin;
    if (saved.key === undefined) delete process.env.APK_ACCESS_KEY;
    else process.env.APK_ACCESS_KEY = saved.key;
  }
});

test('public GitHub repositories are refused as payload backends', async () => {
  const originalFetch = global.fetch;
  global.fetch = async () => new Response(JSON.stringify({ private: false }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
  try {
    await assert.rejects(
      requirePrivateRepository({ owner: 'owner', repo: 'public-site', token: 'test' }),
      { status: 409 }
    );
  } finally {
    global.fetch = originalFetch;
  }
});

test('build endpoint stores the payload before dispatching the workflow', async () => {
  const keys = [
    'APP_ALLOWED_ORIGIN', 'APK_ACCESS_KEY', 'GITHUB_OWNER', 'GITHUB_REPO',
    'GITHUB_TOKEN', 'GITHUB_BRANCH', 'GITHUB_WORKFLOW_FILE'
  ];
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  const originalFetch = global.fetch;
  for (const [key, value] of Object.entries({
    APP_ALLOWED_ORIGIN: 'https://asikurt23.github.io',
    APK_ACCESS_KEY: 'test-secret',
    GITHUB_OWNER: 'owner',
    GITHUB_REPO: 'private-backend',
    GITHUB_TOKEN: 'test-token',
    GITHUB_BRANCH: 'main',
    GITHUB_WORKFLOW_FILE: 'build-apk.yml'
  })) process.env[key] = value;

  const calls = [];
  global.fetch = async (url, options) => {
    calls.push({ url: String(url), options });
    if (String(url).endsWith('/repos/owner/private-backend')) {
      return Response.json({ private: true });
    }
    if (String(url).endsWith('/git/ref/heads/main')) {
      return Response.json({ object: { sha: 'abc123' } });
    }
    if (String(url).endsWith('/git/refs')) {
      return Response.json({ ref: 'created' }, { status: 201 });
    }
    if (String(url).includes('/contents/.apk-builds/') && String(url).endsWith('/payload.zip')) {
      return Response.json({ content: { path: 'payload.zip' } }, { status: 201 });
    }
    if (String(url).endsWith('/actions/workflows/build-apk.yml/dispatches')) {
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected GitHub request: ${url}`);
  };

  try {
    const configHeader = Buffer.from(JSON.stringify({
      appName: 'Test App',
      packageName: 'com.example.test',
      logoName: 'logo.png'
    })).toString('base64');
    const request = Readable.from([Buffer.from([0x50, 0x4b, 0x03, 0x04])]);
    request.method = 'POST';
    request.headers = {
      origin: 'https://asikurt23.github.io',
      'x-apk-access-key': 'test-secret',
      'x-build-config': configHeader,
      'content-type': 'application/zip'
    };
    const response = responseRecorder();
    await startBuild(request, response);

    assert.equal(response.statusCode, 202);
    const result = JSON.parse(response.body);
    assert.match(result.buildId, /^[0-9a-f]{32}$/);
    assert.equal(calls.length, 5);
    assert.match(calls[3].url, new RegExp(`/contents/\\.apk-builds/${result.buildId}/payload\\.zip$`));
    assert.equal(JSON.parse(calls[4].options.body).inputs.payload_ref, `apk-build-${result.buildId}`);
  } finally {
    global.fetch = originalFetch;
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  }
});
