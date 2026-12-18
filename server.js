require("dotenv").config();
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const express = require("express");
const helmet = require("helmet");
const { google } = require("googleapis");
const { DatabaseSync } = require("node:sqlite");
const multer = require("multer");

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 3000);
const ORIGIN = (process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`).replace(/\/$/, "");
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DATA_DIR = path.join(ROOT, "data");
fs.mkdirSync(DATA_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, "app.sqlite"));
db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, google_sub TEXT UNIQUE NOT NULL, email TEXT, name TEXT, picture TEXT,
    refresh_token TEXT, access_token TEXT, access_expiry INTEGER,
    drive_folder_id TEXT, drive_api_keys_folder_id TEXT, drive_configuration_folder_id TEXT,
    drive_backups_folder_id TEXT, drive_logs_folder_id TEXT, last_sync INTEGER,
    created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, user_id TEXT, github_login TEXT, github_state TEXT, csrf_token TEXT NOT NULL, oauth_state TEXT,
    expires_at INTEGER NOT NULL, created_at INTEGER NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS api_records (
    id TEXT PRIMARY KEY, user_id TEXT NOT NULL, service_name TEXT NOT NULL, provider TEXT NOT NULL,
    api_key TEXT, api_secret TEXT, endpoint TEXT, description TEXT, active INTEGER NOT NULL DEFAULT 1,
    drive_file_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );
`);
for (const [column, definition] of [
  ["github_login", "TEXT"],
  ["github_state", "TEXT"]
]) {
  try {
    db.prepare(`ALTER TABLE sessions ADD COLUMN ${column} ${definition}`).run();
  } catch (error) {
    if (!/duplicate column name/i.test(error.message)) throw error;
  }
}

const app = express();
app.disable("x-powered-by");
app.use(helmet({ contentSecurityPolicy: false, crossOriginOpenerPolicy: false }));
app.use(express.json({ limit: "1mb" }));

function encryptionKey() {
  const raw = process.env.APP_ENCRYPTION_KEY || "";
  let key;
  if (/^[a-f0-9]{64}$/i.test(raw)) key = Buffer.from(raw, "hex");
  else {
    try { key = Buffer.from(raw, "base64"); } catch { key = Buffer.alloc(0); }
  }
  return key.length === 32 ? key : null;
}

function encrypt(value) {
  if (!value) return null;
  const key = encryptionKey();
  if (!key) throw new Error("APP_ENCRYPTION_KEY must be a 32-byte base64 or 64-character hex value.");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([cipher.update(String(value), "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}

function decrypt(value) {
  if (!value) return null;
  const key = encryptionKey();
  if (!key) throw new Error("APP_ENCRYPTION_KEY is invalid.");
  const data = Buffer.from(value, "base64");
  const iv = data.subarray(0, 12), tag = data.subarray(12, 28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString("utf8");
}

function oauthConfigured() {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && encryptionKey());
}

function oauthClient() {
  if (!oauthConfigured()) throw new Error("Google OAuth veya uygulama şifreleme ortam değişkenleri eksik.");
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI || `${ORIGIN}/auth/google/callback`
  );
}

function parseCookies(header) {
  const result = {};
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i >= 0) result[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return result;
}

function setCookie(res, id) {
  const secure = ORIGIN.startsWith("https://");
  res.setHeader("Set-Cookie", `asikurt_session=${encodeURIComponent(id)}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}; Max-Age=${SESSION_TTL_MS / 1000}`);
}

function getSession(req) {
  const id = parseCookies(req.headers.cookie).asikurt_session;
  if (!id) return null;
  const row = db.prepare("SELECT * FROM sessions WHERE id=?").get(id);
  if (!row || row.expires_at < Date.now()) {
    if (row) db.prepare("DELETE FROM sessions WHERE id=?").run(id);
    return null;
  }
  return row;
}

function createSession(res, userId = null) {
  const id = crypto.randomBytes(32).toString("base64url");
  db.prepare("INSERT INTO sessions (id,user_id,csrf_token,expires_at,created_at) VALUES (?,?,?,?,?)").run(
    id, userId, crypto.randomBytes(32).toString("base64url"), Date.now() + SESSION_TTL_MS, Date.now()
  );
  setCookie(res, id);
  return db.prepare("SELECT * FROM sessions WHERE id=?").get(id);
}

function requireAuth(req, res) {
  const session = getSession(req);
  if (!session) { res.status(401).json({ error: "Oturum açmanız gerekiyor." }); return null; }
  if (!session.user_id) { res.status(401).json({ error: "Google hesabıyla giriş yapmanız gerekiyor." }); return null; }
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(session.user_id);
  if (!user) { res.status(401).json({ error: "Kullanıcı oturumu geçerli değil." }); return null; }
  return { session, user };
}

app.use((req, res, next) => {
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    if (req.path === "/api/session") return next();
    if (req.path.startsWith("/auth/google/callback")) return next();
    const session = getSession(req);
    if (!session) return res.status(401).json({ error: "Oturum açmanız gerekiyor." });
    if (req.headers["x-csrf-token"] !== session.csrf_token) return res.status(403).json({ error: "Geçersiz CSRF anahtarı." });
  }
  next();
});

app.post("/api/session", (req, res) => {
  const session = getSession(req) || createSession(res);
  res.json({ csrfToken: session.csrf_token });
});

app.get("/api/config", (req, res) => {
  const session = getSession(req);
  res.json({ oauthConfigured: oauthConfigured(), authenticated: Boolean(session?.user_id), csrfToken: session?.csrf_token || null });
});

app.get("/auth/google", (req, res) => {
  let session = getSession(req) || createSession(res);
  try {
    const oauth = oauthClient();
    const state = crypto.randomBytes(32).toString("base64url");
    db.prepare("UPDATE sessions SET oauth_state=? WHERE id=?").run(state, session.id);
    res.redirect(oauth.generateAuthUrl({
      access_type: "offline", prompt: "consent", state, include_granted_scopes: true,
      scope: ["openid", "email", "profile", "https://www.googleapis.com/auth/drive"]
    }));
  } catch (error) {
    res.status(503).send(error.message);
  }
});

app.get("/auth/google/callback", async (req, res) => {
  const session = getSession(req);
  if (!session) return res.redirect("/#/api?oauth_error=session");
  if (!req.query.state || req.query.state !== session.oauth_state) return res.redirect("/#/api?oauth_error=state");
  if (req.query.error) return res.redirect(`/#/api?oauth_error=${encodeURIComponent(req.query.error)}`);
  try {
    const oauth = oauthClient();
    const { tokens } = await oauth.getToken(String(req.query.code));
    oauth.setCredentials(tokens);
    const profile = await google.oauth2({ version: "v2", auth: oauth }).userinfo.get();
    const info = profile.data;
    if (!info.id) throw new Error("Google kullanıcı kimliği alınamadı.");
    let user = db.prepare("SELECT * FROM users WHERE google_sub=?").get(info.id);
    const now = Date.now();
    if (user) {
      db.prepare(`UPDATE users SET email=?,name=?,picture=?,refresh_token=COALESCE(?,refresh_token),
        access_token=?,access_expiry=?,updated_at=? WHERE id=?`).run(
        info.email || null, info.name || null, info.picture || null,
        tokens.refresh_token ? encrypt(tokens.refresh_token) : null,
        tokens.access_token ? encrypt(tokens.access_token) : null, tokens.expiry_date || null, now, user.id
      );
      user = db.prepare("SELECT * FROM users WHERE id=?").get(user.id);
    } else {
      const id = crypto.randomUUID();
      db.prepare(`INSERT INTO users (id,google_sub,email,name,picture,refresh_token,access_token,access_expiry,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?)`).run(
        id, info.id, info.email || null, info.name || null, info.picture || null,
        tokens.refresh_token ? encrypt(tokens.refresh_token) : null,
        tokens.access_token ? encrypt(tokens.access_token) : null, tokens.expiry_date || null, now, now
      );
      user = db.prepare("SELECT * FROM users WHERE id=?").get(id);
    }
    db.prepare("UPDATE sessions SET user_id=?,oauth_state=NULL WHERE id=?").run(user.id, session.id);
    res.redirect("/#/api?oauth=success");
  } catch (error) {
    res.redirect(`/#/api?oauth_error=${encodeURIComponent(error.message)}`);
  }
});

app.post("/api/auth/logout", (req, res) => {
  const session = getSession(req);
  if (session) db.prepare("DELETE FROM sessions WHERE id=?").run(session.id);
  res.setHeader("Set-Cookie", "asikurt_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0");
  res.json({ ok: true });
});

function githubOAuthConfigured() {
  return Boolean(
    process.env.GITHUB_OAUTH_CLIENT_ID &&
    process.env.GITHUB_OAUTH_CLIENT_SECRET &&
    process.env.ALLOWED_GITHUB_USER
  );
}

function requireGitHubAuth(req, res) {
  const session = getSession(req);
  if (!session?.github_login) {
    res.status(401).json({ error: "GitHub ile oturum açmanız gerekiyor." });
    return null;
  }
  if (session.github_login.toLowerCase() !== String(process.env.ALLOWED_GITHUB_USER || "").toLowerCase()) {
    res.status(403).json({ error: "Bu hesabın APK Studio erişimi yok." });
    return null;
  }
  return session;
}

app.get("/auth/github", (req, res) => {
  if (!githubOAuthConfigured()) return res.status(503).send("GitHub OAuth ortam değişkenleri eksik.");
  const session = getSession(req) || createSession(res);
  const state = crypto.randomBytes(32).toString("base64url");
  db.prepare("UPDATE sessions SET github_state=? WHERE id=?").run(state, session.id);
  const params = new URLSearchParams({
    client_id: process.env.GITHUB_OAUTH_CLIENT_ID,
    redirect_uri: process.env.GITHUB_OAUTH_REDIRECT_URI || `${ORIGIN}/auth/github/callback`,
    scope: "repo read:user",
    state
  });
  res.redirect(`https://github.com/login/oauth/authorize?${params}`);
});

app.get("/auth/github/callback", async (req, res) => {
  const session = getSession(req);
  if (!session) return res.redirect("/apk-maker/?oauth_error=session");
  if (!req.query.state || req.query.state !== session.github_state) {
    return res.redirect("/apk-maker/?oauth_error=state");
  }
  if (!githubOAuthConfigured()) return res.redirect("/apk-maker/?oauth_error=config");
  try {
    const tokenResponse = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: process.env.GITHUB_OAUTH_CLIENT_ID,
        client_secret: process.env.GITHUB_OAUTH_CLIENT_SECRET,
        code: String(req.query.code || ""),
        redirect_uri: process.env.GITHUB_OAUTH_REDIRECT_URI || `${ORIGIN}/auth/github/callback`
      })
    });
    const tokenData = await tokenResponse.json();
    if (!tokenResponse.ok || !tokenData.access_token) throw new Error("GitHub OAuth tokenı alınamadı.");

    const profileResponse = await fetch("https://api.github.com/user", {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${tokenData.access_token}`,
        "X-GitHub-Api-Version": "2022-11-28"
      }
    });
    const profile = await profileResponse.json();
    if (!profileResponse.ok || typeof profile.login !== "string") throw new Error("GitHub kullanıcı bilgisi alınamadı.");
    if (profile.login.toLowerCase() !== String(process.env.ALLOWED_GITHUB_USER).toLowerCase()) {
      db.prepare("DELETE FROM sessions WHERE id=?").run(session.id);
      return res.redirect("/apk-maker/?oauth_error=forbidden");
    }
    db.prepare("UPDATE sessions SET github_login=?,github_state=NULL WHERE id=?").run(profile.login, session.id);
    res.redirect("/apk-maker/?oauth=success");
  } catch (error) {
    res.redirect(`/apk-maker/?oauth_error=${encodeURIComponent(error.message)}`);
  }
});

app.post("/api/auth/disconnect", async (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return;
  try {
    if (auth.user.refresh_token) {
      const oauth = oauthClient();
      await oauth.revokeToken(decrypt(auth.user.refresh_token)).catch(() => {});
    }
  } catch {}
  db.prepare("UPDATE users SET refresh_token=NULL,access_token=NULL,access_expiry=NULL,updated_at=? WHERE id=?")
    .run(Date.now(), auth.user.id);
  res.json({ ok: true });
});

app.get("/api/me", (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return;
  const u = auth.user;
  res.json({ email: u.email, name: u.name, picture: u.picture, driveConnected: Boolean(u.refresh_token),
    lastSync: u.last_sync ? new Date(u.last_sync).toISOString() : null });
});

async function validDriveAuth(user) {
  if (!user.refresh_token) throw new Error("Google Drive bağlantısı kurulmamış.");
  const oauth = oauthClient();
  oauth.setCredentials({ refresh_token: decrypt(user.refresh_token) });
  if (!user.access_token || !user.access_expiry || user.access_expiry < Date.now() + 60_000) {
    const result = await oauth.refreshAccessToken();
    const tokens = result.credentials;
    db.prepare("UPDATE users SET access_token=?,access_expiry=?,updated_at=? WHERE id=?").run(
      encrypt(tokens.access_token), tokens.expiry_date || Date.now() + 3600_000, Date.now(), user.id
    );
  } else {
    oauth.setCredentials({ refresh_token: decrypt(user.refresh_token), access_token: decrypt(user.access_token) });
  }
  return oauth;
}

async function findOrCreateFolder(drive, name, parentId) {
  const escaped = name.replace(/'/g, "\\'");
  const q = [`name='${escaped}'`, "mimeType='application/vnd.google-apps.folder'", "trashed=false"];
  if (parentId) q.push(`'${parentId}' in parents`);
  const found = await drive.files.list({ q: q.join(" and "), fields: "files(id,name)", spaces: "drive", pageSize: 10 });
  if (found.data.files?.length) return found.data.files[0].id;
  const created = await drive.files.create({
    fields: "id",
    resource: { name, mimeType: "application/vnd.google-apps.folder", ...(parentId ? { parents: [parentId] } : {}) }
  });
  return created.data.id;
}

async function ensureDrive(user) {
  const oauth = await validDriveAuth(user);
  const drive = google.drive({ version: "v3", auth: oauth });
  const root = await findOrCreateFolder(drive, "API_YONETIM_MERKEZI", null);
  const api = await findOrCreateFolder(drive, "API_KEYS", root);
  const config = await findOrCreateFolder(drive, "CONFIGURATION", root);
  const backups = await findOrCreateFolder(drive, "BACKUPS", root);
  const logs = await findOrCreateFolder(drive, "LOGS", root);
  db.prepare(`UPDATE users SET drive_folder_id=?,drive_api_keys_folder_id=?,drive_configuration_folder_id=?,
    drive_backups_folder_id=?,drive_logs_folder_id=?,last_sync=?,updated_at=? WHERE id=?`).run(
    root, api, config, backups, logs, Date.now(), Date.now(), user.id
  );
  return { drive, ids: { root, api, config, backups, logs } };
}

async function upsertJson(drive, folderId, name, value) {
  const escaped = name.replace(/'/g, "\\'");
  const found = await drive.files.list({
    q: `name='${escaped}' and '${folderId}' in parents and trashed=false`,
    fields: "files(id,name)", spaces: "drive", pageSize: 10
  });
  const body = JSON.stringify(value, null, 2);
  const media = { mimeType: "application/json", body };
  if (found.data.files?.length) {
    return (await drive.files.update({ fileId: found.data.files[0].id, media, fields: "id,name" })).data;
  }
  return (await drive.files.create({
    requestBody: { name, mimeType: "application/json", parents: [folderId] },
    media, fields: "id,name"
  })).data;
}

async function syncDrive(user) {
  const { drive, ids } = await ensureDrive(user);
  const rows = db.prepare("SELECT * FROM api_records WHERE user_id=? ORDER BY updated_at").all(user.id);
  const records = rows.map(row => ({
    id: row.id,
    serviceName: row.service_name,
    provider: row.provider,
    apiKey: row.api_key ? decrypt(row.api_key) : "",
    apiSecret: row.api_secret ? decrypt(row.api_secret) : "",
    endpoint: row.endpoint || "",
    description: row.description || "",
    active: Boolean(row.active),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString()
  }));
  await upsertJson(drive, ids.api, "api-records.json", records);
  await upsertJson(drive, ids.config, "configuration.json", {
    application: "aSiKuRT",
    version: 1,
    updatedAt: new Date().toISOString()
  });
  await upsertJson(drive, ids.backups, `backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`, records);
  db.prepare("UPDATE users SET last_sync=?,updated_at=? WHERE id=?").run(Date.now(), Date.now(), user.id);
  return records.length;
}

function publicRecord(row) {
  return {
    id: row.id, serviceName: row.service_name, provider: row.provider,
    apiKey: row.api_key ? decrypt(row.api_key) : "", apiSecretStored: Boolean(row.api_secret),
    endpoint: row.endpoint || "", description: row.description || "", active: Boolean(row.active),
    createdAt: new Date(row.created_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString()
  };
}

app.get("/api/records", (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return;
  const rows = db.prepare("SELECT * FROM api_records WHERE user_id=? ORDER BY updated_at DESC").all(auth.user.id);
  res.json({ records: rows.map(publicRecord) });
});

app.post("/api/records", async (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return;
  const b = req.body || {};
  if (!String(b.serviceName || "").trim() || !String(b.provider || "").trim()) {
    return res.status(400).json({ error: "Servis adı ve sağlayıcı zorunludur." });
  }
  const now = Date.now(), id = crypto.randomUUID();
  db.prepare(`INSERT INTO api_records (id,user_id,service_name,provider,api_key,api_secret,endpoint,description,active,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
    id, auth.user.id, b.serviceName.trim(), b.provider.trim(),
    b.apiKey ? encrypt(b.apiKey) : null, b.apiSecret ? encrypt(b.apiSecret) : null,
    b.endpoint || null, b.description || null, b.active === false ? 0 : 1, now, now
  );
  const row = db.prepare("SELECT * FROM api_records WHERE id=?").get(id);
  if (auth.user.refresh_token) {
    try { await syncDrive(auth.user); } catch (error) { console.error("Automatic Drive sync failed:", error.message); }
  }
  res.status(201).json({ record: publicRecord(row) });
});

app.put("/api/records/:id", async (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return;
  const row = db.prepare("SELECT * FROM api_records WHERE id=? AND user_id=?").get(req.params.id, auth.user.id);
  if (!row) return res.status(404).json({ error: "API kaydı bulunamadı." });
  const b = req.body || {}, now = Date.now();
  db.prepare(`UPDATE api_records SET service_name=?,provider=?,api_key=?,api_secret=?,endpoint=?,description=?,active=?,updated_at=? WHERE id=?`).run(
    String(b.serviceName || row.service_name).trim(), String(b.provider || row.provider).trim(),
    b.apiKey ? encrypt(b.apiKey) : row.api_key, b.apiSecret ? encrypt(b.apiSecret) : row.api_secret,
    b.endpoint ?? row.endpoint, b.description ?? row.description,
    b.active === false ? 0 : b.active === true ? 1 : row.active, now, row.id
  );
  if (auth.user.refresh_token) {
    try { await syncDrive(auth.user); } catch (error) { console.error("Automatic Drive sync failed:", error.message); }
  }
  res.json({ record: publicRecord(db.prepare("SELECT * FROM api_records WHERE id=?").get(row.id)) });
});

app.delete("/api/records/:id", async (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return;
  const row = db.prepare("SELECT * FROM api_records WHERE id=? AND user_id=?").get(req.params.id, auth.user.id);
  if (!row) return res.status(404).json({ error: "API kaydı bulunamadı." });
  db.prepare("DELETE FROM api_records WHERE id=?").run(row.id);
  if (auth.user.refresh_token) {
    try { await syncDrive(auth.user); } catch (error) { console.error("Automatic Drive sync failed:", error.message); }
  }
  res.json({ ok: true });
});

app.post("/api/drive/sync", async (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return;
  try {
    const count = await syncDrive(auth.user);
    res.json({ ok: true, count, lastSync: new Date().toISOString() });
  } catch (error) {
    res.status(502).json({ error: `Google Drive senkronizasyon hatası: ${error.message}` });
  }
});

app.get("/api/drive/backups", async (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return;
  try {
    const { drive, ids } = await ensureDrive(auth.user);
    const result = await drive.files.list({
      q: `'${ids.backups}' in parents and name contains 'backup-' and trashed=false`,
      fields: "files(id,name,createdTime,modifiedTime)",
      orderBy: "createdTime desc",
      pageSize: 50,
      spaces: "drive"
    });
    res.json({ backups: result.data.files || [] });
  } catch (error) {
    res.status(502).json({ error: `Yedekler okunamadı: ${error.message}` });
  }
});

app.post("/api/drive/backups/:fileId/restore", async (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return;
  try {
    const { drive } = await ensureDrive(auth.user);
    const media = await drive.files.get({ fileId: req.params.fileId, alt: "media" });
    const records = typeof media.data === "string" ? JSON.parse(media.data) : media.data;
    if (!Array.isArray(records)) throw new Error("Yedek dosyası geçerli bir API kayıt dizisi değil.");
    db.prepare("DELETE FROM api_records WHERE user_id=?").run(auth.user.id);
    for (const item of records) {
      if (!item.serviceName || !item.provider) continue;
      const now = Date.now();
      db.prepare(`INSERT INTO api_records
        (id,user_id,service_name,provider,api_key,api_secret,endpoint,description,active,created_at,updated_at)
        VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(
        crypto.randomUUID(), auth.user.id, item.serviceName, item.provider,
        item.apiKey ? encrypt(item.apiKey) : null, item.apiSecret ? encrypt(item.apiSecret) : null,
        item.endpoint || null, item.description || null, item.active === false ? 0 : 1, now, now
      );
    }
    await syncDrive(auth.user);
    res.json({ ok: true, restored: records.length });
  } catch (error) {
    res.status(502).json({ error: `Yedek geri yüklenemedi: ${error.message}` });
  }
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 10 }
});

app.get("/api/drive/files", async (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return;
  try {
    const { drive } = await ensureDrive(auth.user);
    const folderId = String(req.query.folderId || auth.user.drive_folder_id || "root");
    const result = await drive.files.list({
      q: `'${folderId}' in parents and trashed=false`,
      fields: "files(id,name,mimeType,size,createdTime,modifiedTime,webViewLink)",
      orderBy: "folder desc,modifiedTime desc",
      pageSize: 100,
      spaces: "drive",
      includeItemsFromAllDrives: true,
      supportsAllDrives: true
    });
    res.json({ files: result.data.files || [], folderId });
  } catch (error) {
    res.status(502).json({ error: `Drive dosyaları okunamadı: ${error.message}` });
  }
});

app.post("/api/drive/files", upload.array("files", 10), async (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return;
  if (!req.files?.length) return res.status(400).json({ error: "Yüklenecek dosya seçilmedi." });
  try {
    const { drive, ids } = await ensureDrive(auth.user);
    const folderId = String(req.body.folderId || ids.root);
    const uploaded = [];
    for (const file of req.files) {
      const created = await drive.files.create({
        requestBody: { name: file.originalname, parents: [folderId] },
        media: { mimeType: file.mimetype || "application/octet-stream", body: file.buffer },
        fields: "id,name,mimeType,size,createdTime"
      });
      uploaded.push(created.data);
    }
    res.status(201).json({ uploaded });
  } catch (error) {
    res.status(502).json({ error: `Drive yükleme hatası: ${error.message}` });
  }
});

app.get("/api/drive/files/:fileId/download", async (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return;
  try {
    const { drive } = await validDriveAuth(auth.user);
    const metadata = await google.drive({ version: "v3", auth: drive }).files.get({
      fileId: req.params.fileId,
      fields: "name,mimeType"
    });
    const response = await google.drive({ version: "v3", auth: drive }).files.get({
      fileId: req.params.fileId,
      alt: "media"
    }, { responseType: "arraybuffer" });
    res.setHeader("Content-Type", metadata.data.mimeType || "application/octet-stream");
    res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(metadata.data.name || "dosya")}`);
    res.send(Buffer.from(response.data));
  } catch (error) {
    res.status(502).json({ error: `Drive indirme hatası: ${error.message}` });
  }
});

app.post("/api/drive/folders", async (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return;
  const name = String(req.body?.name || "").trim();
  if (!name) return res.status(400).json({ error: "Klasör adı gereklidir." });
  try {
    const { drive, ids } = await ensureDrive(auth.user);
    const parentId = String(req.body?.parentId || ids.root);
    const created = await findOrCreateFolder(drive, name, parentId);
    res.status(201).json({ id: created, name });
  } catch (error) {
    res.status(502).json({ error: `Klasör oluşturulamadı: ${error.message}` });
  }
});

app.post("/api/records/:id/test", async (req, res) => {
  const auth = requireAuth(req, res);
  if (!auth) return;
  const row = db.prepare("SELECT * FROM api_records WHERE id=? AND user_id=?").get(req.params.id, auth.user.id);
  if (!row) return res.status(404).json({ error: "API kaydı bulunamadı." });
  if (!row.endpoint) return res.status(400).json({ error: "Endpoint tanımlanmadı. Önce gerçek bir HTTPS API endpoint'i ekleyin." });
  let url;
  try {
    url = new URL(row.endpoint);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("Geçersiz URL");
  } catch {
    return res.status(400).json({ error: "Endpoint geçerli ve kimlik bilgisi içermeyen bir HTTPS URL olmalıdır." });
  }
  const provider = String(row.provider).toLowerCase();
  const headers = { Accept: "application/json", "User-Agent": "aSiKuRT-API-Manager/1.0" };
  const apiKey = row.api_key ? decrypt(row.api_key) : "";
  const apiSecret = row.api_secret ? decrypt(row.api_secret) : "";
  if (provider.includes("openai")) headers.Authorization = `Bearer ${apiKey}`;
  else if (provider.includes("github")) { headers.Authorization = `Bearer ${apiKey}`; headers["X-GitHub-Api-Version"] = "2022-11-28"; }
  else if (provider.includes("google")) headers["X-goog-api-key"] = apiKey;
  else if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  if (apiSecret) headers["X-API-Secret"] = apiSecret;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, {
      method: String(req.body?.method || "GET").toUpperCase() === "POST" ? "POST" : "GET",
      headers, signal: controller.signal,
      body: req.body?.method === "POST" ? JSON.stringify(req.body?.body || {}) : undefined
    });
    const text = await response.text();
    let parsed;
    try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text.slice(0, 4000); }
    res.status(200).json({ status: response.status, statusText: response.statusText, data: parsed });
  } catch (error) {
    const message = error.name === "AbortError"
      ? "API isteği 15 saniye içinde yanıt vermedi."
      : `Bağlantı hatası: ${error.message}`;
    res.status(502).json({ error: message });
  } finally {
    clearTimeout(timer);
  }
});

app.get("/api/transport/status", async (req, res) => {
  const sources = [
    { id: "iett", name: "İETT", url: "https://iett.istanbul/" },
    { id: "metro", name: "Metro İstanbul", url: "https://www.metro.istanbul/" },
    { id: "marmaray", name: "Marmaray", url: "https://marmaray.gov.tr/" },
    { id: "ibb", name: "İBB Açık Veri", url: "https://data.ibb.gov.tr/" }
  ];
  const results = await Promise.all(sources.map(async source => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(source.url, { method: "HEAD", signal: controller.signal });
      return { ...source, reachable: response.ok, httpStatus: response.status, checkedAt: new Date().toISOString() };
    } catch (error) {
      return {
        ...source,
        reachable: false,
        error: error.name === "AbortError" ? "Zaman aşımı" : "Bağlantı kurulamadı",
        checkedAt: new Date().toISOString()
      };
    } finally {
      clearTimeout(timer);
    }
  }));
  res.json({
    sources: results,
    liveApiConfigured: Boolean(process.env.IBB_IETT_API_URL || process.env.METRO_ISTANBUL_API_URL),
    checkedAt: new Date().toISOString()
  });
});

app.get("/api/transport/live/:provider", async (req, res) => {
  const provider = req.params.provider;
  const baseUrl = provider === "iett"
    ? process.env.IBB_IETT_API_URL
    : provider === "metro"
      ? process.env.METRO_ISTANBUL_API_URL
      : null;
  if (!baseUrl) return res.status(503).json({ error: "Bu sağlayıcı için gerçek API URL'i sunucu ortamında tanımlı değil." });
  const key = provider === "iett" ? process.env.IBB_IETT_API_KEY : process.env.METRO_ISTANBUL_API_KEY;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(baseUrl, {
      headers: key ? { Authorization: `Bearer ${key}`, Accept: "application/json" } : { Accept: "application/json" },
      signal: controller.signal
    });
    const text = await response.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text.slice(0, 4000); }
    res.status(response.ok ? 200 : 502).json({ httpStatus: response.status, data });
  } catch (error) {
    res.status(502).json({ error: error.name === "AbortError" ? "API isteği zaman aşımına uğradı." : `API bağlantı hatası: ${error.message}` });
  } finally {
    clearTimeout(timer);
  }
});

const startApkBuild = require("./api/build/start");
const getApkBuildStatus = require("./api/build/status");
const downloadApkArtifact = require("./api/build/artifact");

app.get("/api/apk/config", (req, res) => {
  const session = getSession(req);
  res.json({
    oauthConfigured: githubOAuthConfigured(),
    allowedUser: process.env.ALLOWED_GITHUB_USER || "",
    authenticated: Boolean(session?.github_login),
    csrfToken: session?.csrf_token || null
  });
});

app.get("/api/apk/me", (req, res) => {
  const session = requireGitHubAuth(req, res);
  if (!session) return;
  res.json({ login: session.github_login, allowed: true });
});

app.post("/api/build/start", express.raw({
  type: "application/zip",
  limit: "12mb"
}), (req, res) => {
  if (!requireGitHubAuth(req, res)) return;
  req.githubAuthorized = true;
  req.method = "POST";
  startApkBuild(req, res);
});

app.get("/api/build/status", (req, res) => {
  if (!requireGitHubAuth(req, res)) return;
  req.githubAuthorized = true;
  getApkBuildStatus(req, res);
});

app.get("/api/build/artifact", (req, res) => {
  if (!requireGitHubAuth(req, res)) return;
  req.githubAuthorized = true;
  downloadApkArtifact(req, res);
});

app.use(express.static(ROOT, {
  extensions: ["html"],
  index: "index.html",
  setHeaders(res, file) {
    if (file.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
  }
}));

app.listen(PORT, "0.0.0.0", () => {
  console.log(`aSiKuRT API Manager listening on http://0.0.0.0:${PORT}`);
  if (!oauthConfigured()) console.warn("Missing Google OAuth / encryption environment configuration.");
});
