import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const workerSource = await readFile(new URL("../worker.js", import.meta.url), "utf8");
const workerModule = await import(`data:text/javascript;base64,${Buffer.from(workerSource).toString("base64")}`);
const worker = workerModule.default;

const FUTURE = "2999-01-01T00:00:00.000Z";
const PAST = "2000-01-01T00:00:00.000Z";

// A tiny in-memory stand-in for the D1 tables the class portal touches.
function classDb() {
  const state = {
    students: [],
    posts: [
      { id: "class-kinder-2026-11-12", group_key: "kinder", week_slug: "class", post_date: "2026-11-12", title: "Leaf craft", status: "published" },
      { id: "class-preschool-2026-11-12", group_key: "preschool", week_slug: "class", post_date: "2026-11-12", title: "", status: "published" }
    ],
    photos: [
      { id: "kinder-live", post_id: "class-kinder-2026-11-12", r2_key: "kinder-live.webp", thumbnail_r2_key: "kinder-live-thumb.webp", expires_at: FUTURE },
      { id: "kinder-expired", post_id: "class-kinder-2026-11-12", r2_key: "kinder-expired.webp", thumbnail_r2_key: "kinder-expired-thumb.webp", expires_at: PAST },
      { id: "preschool-live", post_id: "class-preschool-2026-11-12", r2_key: "preschool-live.webp", thumbnail_r2_key: null, expires_at: FUTURE },
      { id: "summer-photo", post_id: "summer-2026-2026-07-27", r2_key: "summer.webp", thumbnail_r2_key: null, expires_at: null }
    ],
    statements: []
  };
  const classKeys = args => args.filter(value => ["peekaboo", "preschool", "kinder", "afterschool"].includes(value));
  const isoArg = args => args.find(value => /^\d{4}-\d{2}-\d{2}T/.test(String(value)));

  function statement(sql) {
    return {
      args: [],
      bind(...args) {
        this.args = args;
        return this;
      },
      async first() {
        if (sql.includes("FROM students WHERE login_id")) {
          return state.students.find(student => student.login_id === this.args[0]) || null;
        }
        if (sql.includes("FROM students WHERE id")) {
          return state.students.find(student => student.id === this.args[0]) || null;
        }
        if (sql.includes("FROM photos ph")) {
          const allowed = new Set(classKeys(this.args));
          const now = isoArg(this.args);
          const photo = state.photos.find(entry => entry.id === this.args[0]);
          const post = photo && state.posts.find(entry => entry.id === photo.post_id);
          if (!photo || !post || !allowed.has(post.group_key) || !(photo.expires_at > now)) return null;
          return { ...photo, content_type: "image/webp", filename: `${photo.id}.jpg` };
        }
        return null;
      },
      async all() {
        if (sql.includes("FROM posts p")) {
          const allowed = new Set(classKeys(this.args));
          const now = isoArg(this.args);
          return {
            results: state.posts.filter(post =>
              allowed.has(post.group_key) &&
              state.photos.some(photo => photo.post_id === post.id && photo.expires_at > now)
            )
          };
        }
        if (sql.includes("FROM post_photos pp")) {
          const now = isoArg(this.args);
          return {
            results: state.photos.filter(photo =>
              this.args.includes(photo.post_id) && (!now || photo.expires_at > now)
            )
          };
        }
        if (sql.includes("FROM photos") && sql.includes("expires_at <=")) {
          return {
            results: state.photos.filter(photo => photo.expires_at && photo.expires_at <= this.args[0])
          };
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
      return Promise.all(statements.map(entry => entry.run()));
    }
  };
}

function environment() {
  const deletedObjects = [];
  return {
    deletedObjects,
    DB: classDb(),
    PHOTOS: {
      async get(key) {
        return { body: new TextEncoder().encode(key), httpMetadata: { contentType: "image/webp" } };
      },
      async delete(keys) {
        deletedObjects.push(...[].concat(keys));
      }
    },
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

async function createStudent(env, classes) {
  const created = await post(env, "/api/staff/students", { name: "Test Student", classes }, await staffCookie(env));
  assert.equal(created.response.status, 200);
  return created.response.json();
}

function studentLogin(env, loginId, password) {
  return post(env, "/api/auth/password", { audience: "student", loginId, password });
}

test("staff create a student login whose password is never stored readably", async () => {
  const env = environment();
  const data = await createStudent(env, ["kinder", "not-a-class"]);

  assert.match(data.student.loginId, /^lu\d{5}$/);
  assert.match(data.password, /^[a-z2-9]{4}-[a-z2-9]{4}$/);
  assert.deepEqual(data.student.classes, ["kinder"]);
  const stored = env.DB.state.students[0];
  assert.ok(!JSON.stringify(stored).includes(data.password.replace("-", "")));

  const signedOut = await post(env, "/api/staff/students", { name: "No", classes: ["kinder"] });
  assert.equal(signedOut.response.status, 401);
});

test("a student login sees only its own classes and only unexpired photos", async () => {
  const env = environment();
  const data = await createStudent(env, ["kinder"]);

  const wrong = await studentLogin(env, data.student.loginId, "wrong-pass");
  assert.equal(wrong.response.status, 401);
  assert.deepEqual(await wrong.response.json(), { error: "Incorrect login ID or password" });

  // Families retype these by hand: capitals, spaces and the hyphen must not matter.
  const login = await studentLogin(env, ` ${data.student.loginId.toUpperCase()} `, data.password.toUpperCase().replace("-", " "));
  assert.equal(login.response.status, 200);

  const feed = await worker.fetch(apiRequest("/api/class/feed", { headers: { cookie: login.cookie } }), env);
  assert.equal(feed.status, 200);
  const feedData = await feed.json();
  assert.equal(feedData.retentionDays, 60);
  assert.deepEqual(feedData.posts.map(entry => entry.id), ["class-kinder-2026-11-12"]);
  assert.deepEqual(feedData.posts[0].photos.map(photo => photo.id), ["kinder-live"]);

  const photo = id => worker.fetch(apiRequest(`/api/photos/${id}`, { headers: { cookie: login.cookie } }), env);
  const own = await photo("kinder-live");
  assert.equal(own.status, 200);
  assert.equal(own.headers.get("cache-control"), "private, max-age=3600");
  assert.equal((await photo("kinder-expired")).status, 404);
  assert.equal((await photo("preschool-live")).status, 404);
  assert.equal((await photo("summer-photo")).status, 404);

  const summerFeed = await worker.fetch(apiRequest("/api/parent/feed", { headers: { cookie: login.cookie } }), env);
  assert.equal(summerFeed.status, 401);
  const staffOnly = await worker.fetch(apiRequest("/api/staff/students", { headers: { cookie: login.cookie } }), env);
  assert.equal(staffOnly.status, 401);
});

test("a new password or a deactivated login ends existing family sessions", async () => {
  const env = environment();
  const data = await createStudent(env, ["kinder"]);
  const login = await studentLogin(env, data.student.loginId, data.password);
  const feed = () => worker.fetch(apiRequest("/api/class/feed", { headers: { cookie: login.cookie } }), env);
  assert.equal((await feed()).status, 200);

  const reset = await post(env, `/api/staff/students/${data.student.id}`, { resetPassword: true }, await staffCookie(env), "PATCH");
  const resetData = await reset.response.json();
  assert.notEqual(resetData.password, data.password);
  assert.equal((await feed()).status, 401);
  assert.equal((await studentLogin(env, data.student.loginId, data.password)).response.status, 401);

  const fresh = await studentLogin(env, data.student.loginId, resetData.password);
  assert.equal(fresh.response.status, 200);
  env.DB.state.students[0].status = "inactive";
  const blocked = await worker.fetch(apiRequest("/api/class/feed", { headers: { cookie: fresh.cookie } }), env);
  assert.equal(blocked.status, 401);
});

test("repeated wrong passwords lock a student login temporarily", async () => {
  const env = environment();
  const data = await createStudent(env, ["kinder"]);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    assert.equal((await studentLogin(env, data.student.loginId, "bad-guess")).response.status, 401);
  }
  const locked = await studentLogin(env, data.student.loginId, data.password);
  assert.equal(locked.response.status, 429);
});

test("class uploads validate the class and date before storing anything", async () => {
  const env = environment();
  const cookie = await staffCookie(env);
  const upload = async fields => {
    const form = new FormData();
    Object.entries(fields).forEach(([key, value]) => form.set(key, value));
    form.append("photos", new Blob(["photo"], { type: "image/jpeg" }), "photo.jpg");
    const response = await worker.fetch(apiRequest("/api/staff/class-posts", { method: "POST", headers: { cookie }, body: form }), env);
    return [response.status, (await response.json()).error];
  };
  assert.deepEqual(await upload({ class: "summer-2026", date: "2026-11-12" }), [400, "Choose a class"]);
  assert.deepEqual(await upload({ class: "kinder", date: "2026-02-31" }), [400, "Choose the date the photos were taken"]);
});

test("the nightly cleanup deletes expired photos from storage and the database, and nothing else", async () => {
  const env = environment();
  const pending = [];
  await worker.scheduled({}, env, { waitUntil: promise => pending.push(promise) });
  await Promise.all(pending);

  assert.deepEqual(env.deletedObjects.sort(), ["kinder-expired-thumb.webp", "kinder-expired.webp"]);
  assert.deepEqual(
    env.DB.state.photos.map(photo => photo.id).sort(),
    ["kinder-live", "preschool-live", "summer-photo"]
  );
  assert.ok(env.DB.state.statements.some(entry =>
    entry.sql.startsWith("DELETE FROM posts WHERE week_slug") && entry.args[0] === "class"
  ));
});

test("the cleanup runs on a daily cron and the class pages stay private", async () => {
  const config = JSON.parse(await readFile(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  assert.equal(config.triggers.crons.length, 1);
  const sitemap = await readFile(new URL("../sitemap.xml", import.meta.url), "utf8");
  for (const page of ["class-photos", "class-staff"]) {
    const html = await readFile(new URL(`../${page}.html`, import.meta.url), "utf8");
    assert.match(html, /<meta name="robots" content="noindex,nofollow">/);
    assert.ok(!sitemap.includes(`/${page}`), `${page} must never be listed in the sitemap`);
  }
});

test("the class portal script is a valid classic script", async () => {
  const source = await readFile(new URL("../class-portal.js", import.meta.url), "utf8");
  assert.doesNotThrow(() => new vm.Script(source, { filename: "class-portal.js" }));
  assert.doesNotMatch(source, /^\s*(?:import|export)\s/m);
});
