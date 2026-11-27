import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const workerSource = await readFile(new URL("../worker.js", import.meta.url), "utf8");
const workerModule = await import(`data:text/javascript;base64,${Buffer.from(workerSource).toString("base64")}`);
const worker = workerModule.default;

const FUTURE = "2999-01-01T00:00:00.000Z";
const PAST = "2000-01-01T00:00:00.000Z";

// A tiny in-memory stand-in for the D1 tables the student portal touches.
// Student albums are posts with week_slug "student" and group_key "student:<id>".
function studentDb() {
  const state = { students: [], posts: [], photos: [], statements: [], settings: {} };
  const isoArg = args => args.find(value => /^\d{4}-\d{2}-\d{2}T/.test(String(value)));
  const live = (photo, now) => photo.expires_at && photo.expires_at > now;
  const postFor = photo => state.posts.find(post => post.id === photo.post_id);

  function statement(sql) {
    return {
      args: [],
      bind(...args) {
        this.args = args;
        return this;
      },
      async first() {
        if (sql.includes("FROM settings WHERE key")) {
          return this.args[0] in state.settings ? { value: state.settings[this.args[0]] } : null;
        }
        if (sql.includes("FROM photos WHERE drive_file_id")) {
          return state.photos.find(photo => photo.drive_file_id === this.args[0]) || null;
        }
        if (sql.includes("FROM students WHERE login_id")) {
          return state.students.find(student => student.login_id === this.args[0]) || null;
        }
        if (sql.includes("FROM students WHERE id")) {
          return state.students.find(student => student.id === this.args[0]) || null;
        }
        if (sql.includes("MAX(p.post_date) AS newest")) {
          const [, groupKey, now] = this.args;
          const dates = state.posts
            .filter(post => post.group_key === groupKey && state.photos.some(photo => photo.post_id === post.id && live(photo, now)))
            .map(post => post.post_date)
            .sort();
          return { newest: dates.at(-1) || null };
        }
        if (sql.includes("MAX(sort_order)")) return { last_order: -1 };
        if (sql.includes("SELECT id FROM photos WHERE id")) return null;
        if (sql.includes("FROM photos ph")) {
          const [photoId, , groupKey, now] = this.args;
          const photo = state.photos.find(entry => entry.id === photoId);
          if (!photo || postFor(photo)?.group_key !== groupKey || !live(photo, now)) return null;
          return { ...photo, content_type: "image/webp", filename: `${photo.id}.jpg` };
        }
        return null;
      },
      async all() {
        if (sql.includes("FROM posts p")) {
          const groupKey = this.args.find(value => String(value).startsWith("student:"));
          const now = isoArg(this.args);
          return {
            results: state.posts.filter(post =>
              (!groupKey || post.group_key === groupKey) &&
              state.photos.some(photo => photo.post_id === post.id && live(photo, now))
            )
          };
        }
        if (sql.includes("FROM post_photos pp")) {
          const now = isoArg(this.args);
          return {
            results: state.photos.filter(photo =>
              this.args.includes(photo.post_id) && (!now || live(photo, now))
            )
          };
        }
        if (sql.includes("FROM photos") && sql.includes("expires_at <=")) {
          return { results: state.photos.filter(photo => photo.expires_at && photo.expires_at <= this.args[0]) };
        }
        return { results: [] };
      },
      async run() {
        state.statements.push({ sql, args: this.args });
        if (sql.includes("INSERT INTO students")) {
          const [id, login_id, display_name, class_keys, password_salt, password_hash] = this.args;
          state.students.push({
            id, login_id, display_name, class_keys, password_salt, password_hash,
            password_version: 1, status: "active", failed_logins: 0, locked_until: null
          });
        }
        if (sql.includes("UPDATE students SET failed_logins = ?1")) {
          const student = state.students.find(entry => entry.id === this.args[2]);
          student.failed_logins = this.args[0];
          student.locked_until = this.args[1];
        }
        if (sql.includes("password_version = ?6")) {
          const student = state.students.find(entry => entry.id === this.args[7]);
          student.password_salt = this.args[3];
          student.password_hash = this.args[4];
          student.password_version = this.args[5];
        }
        if (sql.startsWith("DELETE FROM students")) {
          state.students = state.students.filter(student => student.id !== this.args[0]);
        }
        if (sql.includes("INSERT OR IGNORE INTO posts")) {
          const [id, group_key, , post_date] = this.args;
          if (!state.posts.some(post => post.id === id)) state.posts.push({ id, group_key, post_date });
        }
        if (sql.includes("INSERT INTO settings")) {
          state.settings[this.args[0]] = this.args[1];
        }
        if (sql.includes("INSERT INTO photos")) {
          const [id, r2_key, thumbnail_r2_key, , , , , , expires_at, media_type, drive_file_id] = this.args;
          state.photos.push({
            id, r2_key, thumbnail_r2_key, expires_at: expires_at ?? null, post_id: null,
            ...(media_type ? { media_type, drive_file_id } : {})
          });
        }
        if (sql.includes("INSERT INTO post_photos")) {
          state.photos.find(photo => photo.id === this.args[1]).post_id = this.args[0];
        }
        if (sql.startsWith("UPDATE photos SET expires_at")) {
          const [now, , groupKey, beforeDate] = this.args;
          state.photos.forEach(photo => {
            const post = postFor(photo);
            if (live(photo, now) && post?.group_key === groupKey && (!beforeDate || post.post_date < beforeDate)) {
              photo.expires_at = now;
            }
          });
        }
        if (sql.startsWith("DELETE FROM photos WHERE id IN")) {
          state.photos = state.photos.filter(photo => !this.args.includes(photo.id));
        }
        return { success: true };
      }
    };
  }

  return {
    state,
    prepare: statement,
    async batch(statements) {
      for (const entry of statements) await entry.run();
      return [];
    }
  };
}

function mockImages() {
  return {
    input(source) {
      return {
        transform() {
          return this;
        },
        async output() {
          return { response: () => new Response(source, { headers: { "content-type": "image/webp" } }) };
        }
      };
    }
  };
}

function environment() {
  const deletedObjects = [];
  return {
    deletedObjects,
    DB: studentDb(),
    PHOTOS: {
      async get(key) {
        return { body: new TextEncoder().encode(key), httpMetadata: { contentType: "image/webp" } };
      },
      async put() {},
      async delete(keys) {
        deletedObjects.push(...[].concat(keys));
      }
    },
    IMAGES: mockImages(),
    SESSION_SECRET: "test-session-secret",
    STAFF_PORTAL_PASSWORD: "staff-test-password"
  };
}

function apiRequest(path, init = {}) {
  return new Request(`https://example.test${path}`, init);
}

async function post(env, path, body, cookie = "", method = "POST") {
  const response = await worker.fetch(apiRequest(path, {
    method,
    headers: { "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    body: JSON.stringify(body)
  }), env);
  return { response, cookie: response.headers.get("set-cookie")?.split(";")[0] || "" };
}

async function staffCookie(env) {
  return (await post(env, "/api/auth/password", { audience: "staff", password: "staff-test-password" })).cookie;
}

async function createStudent(env, name = "Test Student") {
  const created = await post(env, "/api/staff/students", { name, classes: ["kinder"] }, await staffCookie(env));
  assert.equal(created.response.status, 200);
  return created.response.json();
}

function studentLogin(env, loginId, password) {
  return post(env, "/api/auth/password", { audience: "student", loginId, password });
}

async function upload(env, studentId, month, count = 1) {
  const form = new FormData();
  form.set("student", studentId);
  form.set("month", month);
  for (let index = 0; index < count; index += 1) {
    form.append("photos", new Blob([`photo ${month} ${index}`], { type: "image/jpeg" }), `photo-${index}.jpg`);
  }
  const response = await worker.fetch(apiRequest("/api/staff/student-albums", {
    method: "POST",
    headers: { cookie: await staffCookie(env) },
    body: form
  }), env);
  return { status: response.status, body: await response.json() };
}

async function feed(env, cookie) {
  const response = await worker.fetch(apiRequest("/api/student/feed", { headers: { cookie } }), env);
  return { status: response.status, body: response.status === 200 ? await response.json() : null };
}

function photoIds(env, studentId, month) {
  return env.DB.state.photos
    .filter(photo => photo.post_id === `student-${studentId}-${month}`)
    .map(photo => photo.id);
}

test("staff create a student login whose password is never stored readably", async () => {
  const env = environment();
  const data = await createStudent(env);

  assert.match(data.student.loginId, /^lu\d{5}$/);
  assert.match(data.password, /^[a-z2-9]{4}-[a-z2-9]{4}$/);
  const stored = env.DB.state.students[0];
  assert.ok(!JSON.stringify(stored).includes(data.password.replace("-", "")));

  const signedOut = await post(env, "/api/staff/students", { name: "No", classes: ["kinder"] });
  assert.equal(signedOut.response.status, 401);
});

test("each family sees only their own child's photos", async () => {
  const env = environment();
  const haruto = await createStudent(env, "Haruto");
  const mio = await createStudent(env, "Mio");
  assert.equal((await upload(env, haruto.student.id, "2026-11", 2)).status, 200);
  assert.equal((await upload(env, mio.student.id, "2026-11", 1)).status, 200);

  const wrong = await studentLogin(env, haruto.student.loginId, "wrong-pass");
  assert.equal(wrong.response.status, 401);
  assert.deepEqual(await wrong.response.json(), { error: "Incorrect login ID or password" });

  // Families retype these by hand: capitals, spaces and the hyphen must not matter.
  const login = await studentLogin(env, ` ${haruto.student.loginId.toUpperCase()} `, haruto.password.toUpperCase().replace("-", " "));
  assert.equal(login.response.status, 200);

  const { body } = await feed(env, login.cookie);
  assert.equal(body.student.name, "Haruto");
  assert.deepEqual(body.albums.map(album => album.month), ["2026-11"]);
  assert.equal(body.albums[0].photos.length, 2);

  const photo = id => worker.fetch(apiRequest(`/api/photos/${id}`, { headers: { cookie: login.cookie } }), env);
  const own = await photo(photoIds(env, haruto.student.id, "2026-11")[0]);
  assert.equal(own.status, 200);
  assert.equal(own.headers.get("cache-control"), "private, max-age=3600");
  assert.equal((await photo(photoIds(env, mio.student.id, "2026-11")[0])).status, 404);

  assert.equal((await worker.fetch(apiRequest("/api/parent/feed", { headers: { cookie: login.cookie } }), env)).status, 401);
  assert.equal((await worker.fetch(apiRequest("/api/staff/students", { headers: { cookie: login.cookie } }), env)).status, 401);
});

test("uploading a new month replaces the previous month, and only after it succeeds", async () => {
  const env = environment();
  const haruto = await createStudent(env, "Haruto");
  const mio = await createStudent(env, "Mio");
  await upload(env, haruto.student.id, "2026-10", 2);
  await upload(env, mio.student.id, "2026-10", 1);
  const login = await studentLogin(env, haruto.student.loginId, haruto.password);
  const october = photoIds(env, haruto.student.id, "2026-10");

  // More photos for the same month just add to it.
  await upload(env, haruto.student.id, "2026-10", 1);
  assert.equal((await feed(env, login.cookie)).body.albums[0].photos.length, 3);

  assert.equal((await upload(env, haruto.student.id, "2026-11", 1)).status, 200);
  const after = (await feed(env, login.cookie)).body;
  assert.deepEqual(after.albums.map(album => album.month), ["2026-11"]);
  const blocked = await worker.fetch(apiRequest(`/api/photos/${october[0]}`, { headers: { cookie: login.cookie } }), env);
  assert.equal(blocked.status, 404);

  // Another student's older month is untouched.
  const mioLogin = await studentLogin(env, mio.student.loginId, mio.password);
  assert.deepEqual((await feed(env, mioLogin.cookie)).body.albums.map(album => album.month), ["2026-10"]);

  // An older month than the family can already see is refused, not silently deleted.
  const late = await upload(env, haruto.student.id, "2026-10", 1);
  assert.equal(late.status, 409);
});

test("student photos carry a backstop expiry and summer uploads stay permanent", async () => {
  const env = environment();
  const haruto = await createStudent(env);
  await upload(env, haruto.student.id, "2026-11", 1);
  const photo = env.DB.state.photos[0];
  const days = (new Date(photo.expires_at) - Date.now()) / 86400000;
  assert.ok(days > 89 && days <= 90, `expected about 90 days, got ${days}`);
  assert.match(workerSource, /expiresAt: null/);
});

test("a new password or a deactivated login ends existing family sessions", async () => {
  const env = environment();
  const data = await createStudent(env);
  const login = await studentLogin(env, data.student.loginId, data.password);
  assert.equal((await feed(env, login.cookie)).status, 200);

  const reset = await post(env, `/api/staff/students/${data.student.id}`, { resetPassword: true }, await staffCookie(env), "PATCH");
  const resetData = await reset.response.json();
  assert.notEqual(resetData.password, data.password);
  assert.equal((await feed(env, login.cookie)).status, 401);
  assert.equal((await studentLogin(env, data.student.loginId, data.password)).response.status, 401);

  const fresh = await studentLogin(env, data.student.loginId, resetData.password);
  assert.equal(fresh.response.status, 200);
  env.DB.state.students[0].status = "inactive";
  assert.equal((await feed(env, fresh.cookie)).status, 401);
});

test("deleting a student retires their photos", async () => {
  const env = environment();
  const haruto = await createStudent(env, "Haruto");
  const mio = await createStudent(env, "Mio");
  await upload(env, haruto.student.id, "2026-11", 2);
  await upload(env, mio.student.id, "2026-11", 1);

  const removed = await post(env, `/api/staff/students/${haruto.student.id}`, {}, await staffCookie(env), "DELETE");
  assert.equal(removed.response.status, 200);
  const now = new Date().toISOString();
  const harutoPhotos = env.DB.state.photos.filter(photo => photo.post_id.includes(haruto.student.id));
  assert.ok(harutoPhotos.every(photo => photo.expires_at <= now));
  const mioPhotos = env.DB.state.photos.filter(photo => photo.post_id.includes(mio.student.id));
  assert.ok(mioPhotos.every(photo => photo.expires_at > now));
});

test("repeated wrong passwords lock a student login temporarily", async () => {
  const env = environment();
  const data = await createStudent(env);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    assert.equal((await studentLogin(env, data.student.loginId, "bad-guess")).response.status, 401);
  }
  assert.equal((await studentLogin(env, data.student.loginId, data.password)).response.status, 429);
});

test("student uploads validate the student and month before storing anything", async () => {
  const env = environment();
  const data = await createStudent(env);
  assert.deepEqual(await upload(env, "no-such-student", "2026-11"), { status: 400, body: { error: "Choose a student" } });
  assert.deepEqual(await upload(env, data.student.id, "2026-13"), { status: 400, body: { error: "Choose the month" } });
  assert.equal(env.DB.state.photos.length, 0);
});

test("the nightly cleanup deletes expired photos from storage and the database, and nothing else", async () => {
  const env = environment();
  env.DB.state.posts.push({ id: "student-a-2026-10", group_key: "student:a", post_date: "2026-10-01" });
  env.DB.state.photos.push(
    { id: "old", post_id: "student-a-2026-10", r2_key: "old.webp", thumbnail_r2_key: "old-thumb.webp", expires_at: PAST },
    { id: "current", post_id: "student-a-2026-10", r2_key: "current.webp", thumbnail_r2_key: null, expires_at: FUTURE },
    { id: "summer", post_id: "summer-2026-2026-07-27", r2_key: "summer.webp", thumbnail_r2_key: null, expires_at: null }
  );
  const pending = [];
  await worker.scheduled({}, env, { waitUntil: promise => pending.push(promise) });
  await Promise.all(pending);

  assert.deepEqual(env.deletedObjects.sort(), ["old-thumb.webp", "old.webp"]);
  assert.deepEqual(env.DB.state.photos.map(photo => photo.id).sort(), ["current", "summer"]);
  assert.ok(env.DB.state.statements.some(entry =>
    entry.sql.startsWith("DELETE FROM posts WHERE week_slug") && entry.args[0] === "student"
  ));
});

test("the cleanup runs on a daily cron and the portal pages stay private", async () => {
  const config = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  assert.equal(config.triggers.crons.length, 1);
  const sitemap = await readFile(new URL("../sitemap.xml", import.meta.url), "utf8");
  for (const page of ["class-photos", "class-staff"]) {
    const html = await readFile(new URL(`../${page}.html`, import.meta.url), "utf8");
    assert.match(html, /<meta name="robots" content="noindex,nofollow">/);
    assert.ok(!sitemap.includes(`/${page}`), `${page} must never be listed in the sitemap`);
  }
});

test("the portal script is a valid classic script", async () => {
  const source = await readFile(new URL("../class-portal.js", import.meta.url), "utf8");
  assert.doesNotThrow(() => new vm.Script(source, { filename: "class-portal.js" }));
  assert.doesNotMatch(source, /^\s*(?:import|export)\s/m);
});


// ---------- Videos (Google Drive) ----------

function driveEnvironment() {
  return { ...environment(), GOOGLE_CLIENT_ID: "client-id", GOOGLE_CLIENT_SECRET: "client-secret" };
}

// A stand-in for the Google endpoints the Worker calls. Each call is recorded.
function fakeGoogle({ deleteStatus = 204 } = {}) {
  const calls = [];
  const received = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const method = (init.method || "GET").toUpperCase();
    calls.push({ method, url: url.toString() });
    const reply = (body, status = 200, headers = {}) => new Response(
      body === null ? null : JSON.stringify(body),
      { status, headers: { "content-type": "application/json", ...headers } }
    );
    if (url.hostname === "oauth2.googleapis.com") {
      return reply({ access_token: "access-token", refresh_token: "refresh-token", expires_in: 3600 });
    }
    if (url.pathname === "/drive/v3/files" && method === "POST") return reply({ id: "folder-123" });
    if (url.pathname === "/upload/drive/v3/files" && method === "POST") {
      return reply({}, 200, {
        location: "https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id&upload_id=session-1"
      });
    }
    if (url.pathname === "/upload/drive/v3/files" && method === "PUT") {
      const [, start, end, total] = /bytes (\d+)-(\d+)\/(\d+)/.exec(init.headers["content-range"]).map(Number);
      received.push([start, end]);
      return end + 1 < total
        ? new Response(null, { status: 308, headers: { range: `bytes=0-${end}` } })
        : reply({ id: "drive-video-0001" });
    }
    if (url.pathname.endsWith("/permissions")) return reply({ id: "anyone" });
    if (url.pathname.startsWith("/drive/v3/files/") && method === "DELETE") return reply(null, deleteStatus);
    if (url.pathname.startsWith("/drive/v3/files/")) {
      return reply({ id: "drive-video-0001", parents: ["folder-123"], size: "10", thumbnailLink: "" });
    }
    return realFetch(input, init);
  };
  return { calls, received, restore: () => { globalThis.fetch = realFetch; } };
}

async function connectDrive(env, cookie) {
  const connect = await worker.fetch(apiRequest("/api/staff/google/connect", { headers: { cookie } }), env);
  const state = new URL(connect.headers.get("location")).searchParams.get("state");
  const callback = await worker.fetch(apiRequest(
    `/api/staff/google/callback?code=auth-code&state=${encodeURIComponent(state)}`,
    { headers: { cookie } }
  ), env);
  return { connect, callback };
}

async function uploadVideo(env, cookie, studentId, month, bytes) {
  const start = await post(env, "/api/staff/student-videos/start",
    { student: studentId, month, filename: "clip.mov", size: bytes.byteLength, type: "video/quicktime" }, cookie);
  assert.equal(start.response.status, 200);
  const session = (await start.response.json()).session;
  let offset = 0;
  let fileId = "";
  while (!fileId) {
    const response = await worker.fetch(apiRequest(`/api/staff/student-videos/chunk?offset=${offset}`, {
      method: "PUT",
      headers: { cookie, "x-upload-session": session },
      body: bytes.slice(offset, offset + 16 * 1024 * 1024)
    }), env);
    const result = await response.json();
    if (result.done) fileId = result.fileId;
    else offset = result.next;
  }
  return post(env, "/api/staff/student-videos/finish", { session, fileId }, cookie);
}

async function runCleanup(env) {
  const pending = [];
  await worker.scheduled({}, env, { waitUntil: promise => pending.push(promise) });
  await Promise.all(pending);
}

test("videos stay off until Google Drive is connected", async () => {
  const env = environment();
  const cookie = await staffCookie(env);
  const data = await createStudent(env);
  const status = await worker.fetch(apiRequest("/api/staff/videos/status", { headers: { cookie } }), env);
  const { configured, connected } = await status.json();
  assert.deepEqual({ configured, connected }, { configured: false, connected: false });
  const start = await post(env, "/api/staff/student-videos/start",
    { student: data.student.id, month: "2026-11", filename: "a.mp4", size: 10, type: "video/mp4" }, cookie);
  assert.equal(start.response.status, 503);
  assert.equal((await start.response.json()).videoSetupRequired, true);
});

test("connecting Drive asks Google only for the files it creates, and checks the state", async () => {
  const env = driveEnvironment();
  const cookie = await staffCookie(env);
  const google = fakeGoogle();
  try {
    const signedOut = await worker.fetch(apiRequest("/api/staff/google/connect"), env);
    assert.equal(signedOut.status, 401);

    const forged = await worker.fetch(apiRequest(
      "/api/staff/google/callback?code=x&state=forged.state", { headers: { cookie } }
    ), env);
    assert.match(forged.headers.get("location"), /drive=failed$/);
    assert.equal(env.DB.state.settings.google_refresh_token, undefined);

    const { connect, callback } = await connectDrive(env, cookie);
    const auth = new URL(connect.headers.get("location"));
    assert.equal(auth.hostname, "accounts.google.com");
    assert.equal(auth.searchParams.get("scope"), "https://www.googleapis.com/auth/drive.file");
    assert.match(callback.headers.get("location"), /\/class-staff\?drive=connected$/);
    assert.equal(env.DB.state.settings.google_drive_folder_id, "folder-123");
    assert.ok(!env.DB.state.settings.google_refresh_token.includes("refresh-token"), "the refresh token is stored encrypted");
  } finally {
    google.restore();
  }
});

test("a video uploads to Drive in pieces and only that child's family can see it", async () => {
  const env = driveEnvironment();
  const cookie = await staffCookie(env);
  const google = fakeGoogle();
  try {
    await connectDrive(env, cookie);
    const haruto = await createStudent(env, "Haruto");
    const mio = await createStudent(env, "Mio");
    const piece = 16 * 1024 * 1024;
    const bytes = new Uint8Array(piece + 10);
    const finished = await uploadVideo(env, cookie, haruto.student.id, "2026-11", bytes);
    assert.equal(finished.response.status, 200);
    assert.deepEqual(google.received, [[0, piece - 1], [piece, bytes.byteLength - 1]]);
    assert.ok(google.calls.some(call => call.url.endsWith("/drive-video-0001/permissions?fields=id")));

    const harutoFeed = await feed(env, (await studentLogin(env, haruto.student.loginId, haruto.password)).cookie);
    const [video] = harutoFeed.body.albums[0].photos;
    assert.equal(video.kind, "video");
    assert.equal(video.embedUrl, "https://drive.google.com/file/d/drive-video-0001/preview");
    const mioFeed = await feed(env, (await studentLogin(env, mio.student.loginId, mio.password)).cookie);
    assert.equal(mioFeed.body.albums.length, 0);

    const forged = await post(env, "/api/staff/student-videos/finish", { session: "bad", fileId: "drive-video-0001" }, cookie);
    assert.equal(forged.response.status, 410);
    assert.equal(env.DB.state.photos.filter(photo => photo.drive_file_id).length, 1);
  } finally {
    google.restore();
  }
});

test("upload pieces only go to Google, through a signed session", async () => {
  const env = driveEnvironment();
  const cookie = await staffCookie(env);
  const response = await worker.fetch(apiRequest("/api/staff/student-videos/chunk?offset=0", {
    method: "PUT",
    headers: { cookie, "x-upload-session": "eyJ1cmkiOiJodHRwczovL2V2aWwuZXhhbXBsZSJ9.forged" },
    body: new Uint8Array(4)
  }), env);
  assert.equal(response.status, 410);
});

test("expired videos are deleted from Drive, and kept for another try if Drive fails", async () => {
  const env = driveEnvironment();
  const cookie = await staffCookie(env);
  const setup = fakeGoogle();
  try {
    await connectDrive(env, cookie);
  } finally {
    setup.restore();
  }
  env.DB.state.posts.push({ id: "student-a-2026-10", group_key: "student:a", post_date: "2026-10-01" });
  env.DB.state.photos.push({
    id: "old-video", post_id: "student-a-2026-10", r2_key: "", thumbnail_r2_key: null,
    expires_at: PAST, media_type: "video", drive_file_id: "drive-old-0001"
  });

  const down = fakeGoogle({ deleteStatus: 500 });
  try {
    await runCleanup(env);
  } finally {
    down.restore();
  }
  assert.deepEqual(env.DB.state.photos.map(photo => photo.id), ["old-video"]);

  const up = fakeGoogle({ deleteStatus: 204 });
  try {
    await runCleanup(env);
    assert.ok(up.calls.some(call => call.method === "DELETE" && call.url.endsWith("/drive/v3/files/drive-old-0001")));
  } finally {
    up.restore();
  }
  assert.deepEqual(env.DB.state.photos, []);
  assert.deepEqual(env.deletedObjects, []);
});
