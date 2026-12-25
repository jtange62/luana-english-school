const COOKIE_NAME = "luana_portal";
const SESSION_DAYS = 30;
const SUMMER_WEEKS = [
  { slug: "week-1-festivals", secret: "SUMMER_WEEK_1_CODE" },
  { slug: "week-2-ocean", secret: "SUMMER_WEEK_2_CODE" },
  { slug: "week-3-adventure", secret: "SUMMER_WEEK_3_CODE" }
];
const SUMMER_DAYS = [
  { date: "2026-07-27", week: "week-1-festivals", title: "Thailand — Songkran" },
  { date: "2026-07-28", week: "week-1-festivals", title: "Brazil — Carnival" },
  { date: "2026-07-29", week: "week-1-festivals", title: "India — Holi" },
  { date: "2026-07-30", week: "week-1-festivals", title: "Japan — Matsuri" },
  { date: "2026-07-31", week: "week-1-festivals", title: "Field Trip — teamLab" },
  { date: "2026-08-03", week: "week-2-ocean", title: "Ocean Life" },
  { date: "2026-08-04", week: "week-2-ocean", title: "Coral Reef" },
  { date: "2026-08-05", week: "week-2-ocean", title: "Tides & Waves" },
  { date: "2026-08-06", week: "week-2-ocean", title: "Conservation & Climate" },
  { date: "2026-08-07", week: "week-2-ocean", title: "Field Trip — Enoshima Aquarium" },
  { date: "2026-08-17", week: "week-3-adventure", title: "Survival Priorities" },
  { date: "2026-08-18", week: "week-3-adventure", title: "Preparation & Teamwork" },
  { date: "2026-08-19", week: "week-3-adventure", title: "Navigation" },
  { date: "2026-08-20", week: "week-3-adventure", title: "Resource Management" },
  { date: "2026-08-21", week: "week-3-adventure", title: "Field Trip — Hug-Hug & Westrock Bouldering" }
];
const MAX_DAILY_UPLOAD = 10;
const UPLOAD_CONCURRENCY = 4;
const MAX_PHOTO_BYTES = 20 * 1024 * 1024;
const PHOTO_CONTENT_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);
const PHOTO_CONTENT_TYPE_BY_EXTENSION = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif"
};
const PHOTO_FILENAME_PATTERN = /\.(?:jpe?g|png|webp|heic|heif)$/i;
const PHOTO_RESPONSE_SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; sandbox"
};
const PHOTO_WIDTH = 1600;
const THUMBNAIL_WIDTH = 480;
const CLASS_GROUPS = [
  { key: "peekaboo", label: "Peekaboo", labelJa: "ピーカブー" },
  { key: "preschool", label: "Preschool", labelJa: "プリスクール" },
  { key: "kinder", label: "Kinder", labelJa: "キンダー" },
  { key: "afterschool", label: "Afterschool", labelJa: "アフタースクール" }
];
const STUDENT_POST_SLUG = "student";
// A student's monthly album is replaced (expired) when the next month is
// uploaded. This is only a backstop for students who get no further uploads.
const STUDENT_PHOTO_MAX_DAYS = 90;
const STUDENT_PHOTO_CACHE = "private, max-age=3600";
const STUDENT_PASSWORD_ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const STUDENT_MAX_FAILED_LOGINS = 10;
const STUDENT_LOCK_MINUTES = 15;
const EXPIRY_BATCH_SIZE = 40;
const EXPIRY_MAX_BATCHES = 25;
const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024;
// A multiple of 256 KiB (Drive's rule for resumable pieces), well under the
// 100 MB Worker request body limit.
const VIDEO_CHUNK_BYTES = 16 * 1024 * 1024;
const VIDEO_UPLOAD_HOURS = 24;
const VIDEO_CONTENT_TYPES = new Set(["video/mp4", "video/quicktime", "video/webm", "video/3gpp", "video/x-m4v", "video/mpeg"]);
const VIDEO_FILENAME_PATTERN = /\.(?:mp4|mov|m4v|webm|3gp|mpe?g)$/i;
const GOOGLE_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";
const DRIVE_FOLDER_NAME = "Luana Student Videos";
const VIDEO_PLACEHOLDER_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 480 360"><rect width="480" height="360" fill="#3b3229"/><circle cx="240" cy="180" r="56" fill="#fff" fill-opacity="0.9"/><path d="M223 150v60l50-30z" fill="#3b3229"/></svg>';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    try {
      if (url.hostname === "www.luanaenglishschool.jp") {
        url.protocol = "https:";
        url.hostname = "luanaenglishschool.jp";
        return Response.redirect(url.toString(), 301);
      }
      if (
        url.pathname === "/worker.js" ||
        url.pathname === "/wrangler.jsonc" ||
        url.pathname.startsWith("/migrations/") ||
        url.pathname.startsWith("/docs/")
      ) return text("Not found", 404);
      if (url.pathname.startsWith("/api/")) return await handleApi(request, env, url);
      return await asset(request, env);
    } catch (error) {
      console.error("Request failed", {
        method: request.method,
        pathname: url.pathname,
        message: error?.message || String(error),
        stack: error?.stack || ""
      });
      const status = error?.status || 500;
      const exposeMessage = status < 500 || Boolean(error?.setupRequired) || Boolean(error?.videoSetupRequired);
      return json({
        error: exposeMessage ? (error?.message || "Request failed") : "Something went wrong",
        setupRequired: Boolean(error?.setupRequired),
        ...(error?.videoSetupRequired ? { videoSetupRequired: true } : {})
      }, status);
    }
  },

  async scheduled(controller, env, ctx) {
    ctx.waitUntil(purgeExpiredPhotos(env).catch(error => {
      console.error("Expired photo cleanup failed", {
        message: error instanceof Error ? error.message : String(error)
      });
    }));
  }
};

async function handleApi(request, env, url) {
  if (url.pathname === "/api/auth/password" && request.method === "POST") return passwordLogin(request, env);
  if (url.pathname === "/api/auth/request" && request.method === "POST") return requestLogin(request, env);
  if (url.pathname === "/api/auth/verify" && request.method === "GET") return verifyLogin(request, env, url);
  if (url.pathname === "/api/auth/signout" && request.method === "POST") return signout();
  if (url.pathname === "/api/parent/feed" && request.method === "GET") return parentFeed(request, env);
  if (url.pathname === "/api/staff/me" && request.method === "GET") return staffMe(request, env);
  if (url.pathname === "/api/staff/posts" && request.method === "GET") return listStaffPosts(request, env);
  if (url.pathname === "/api/staff/posts" && request.method === "POST") return createStaffPost(request, env);
  if (url.pathname.startsWith("/api/staff/posts/") && request.method === "PATCH") return updateStaffPost(request, env, url);
  if (url.pathname.startsWith("/api/staff/posts/") && request.method === "DELETE") return deleteStaffPost(request, env, url);
  if (url.pathname.startsWith("/api/staff/photos/") && request.method === "DELETE") return deleteStaffPhoto(request, env, url);
  if (url.pathname.startsWith("/api/photos/") && request.method === "GET") return getPhoto(request, env, url);
  if (url.pathname === "/api/student/feed" && request.method === "GET") return studentFeed(request, env);
  if (url.pathname === "/api/staff/students" && request.method === "GET") return listStudents(request, env);
  if (url.pathname === "/api/staff/students" && request.method === "POST") return createStudent(request, env);
  if (url.pathname.startsWith("/api/staff/students/") && request.method === "PATCH") return updateStudent(request, env, url);
  if (url.pathname.startsWith("/api/staff/students/") && request.method === "DELETE") return deleteStudent(request, env, url);
  if (url.pathname === "/api/staff/student-albums" && request.method === "GET") return listStudentAlbums(request, env);
  if (url.pathname === "/api/staff/student-albums" && request.method === "POST") return addStudentAlbumPhotos(request, env);
  if (url.pathname === "/api/staff/videos/status" && request.method === "GET") return videoStatus(request, env);
  if (url.pathname === "/api/staff/google/connect" && request.method === "GET") return googleConnect(request, env, url);
  if (url.pathname === "/api/staff/google/callback" && request.method === "GET") return googleCallback(request, env, url);
  if (url.pathname === "/api/staff/student-videos/start" && request.method === "POST") return startStudentVideo(request, env);
  if (url.pathname === "/api/staff/student-videos/chunk" && request.method === "PUT") return uploadStudentVideoChunk(request, env, url);
  if (url.pathname === "/api/staff/student-videos/finish" && request.method === "POST") return finishStudentVideo(request, env);
  return json({ error: "Not found" }, 404);
}

async function passwordLogin(request, env) {
  requireSetup(env, ["SESSION_SECRET"]);
  const body = await readJsonBody(request);
  const audience = body.audience === "staff" ? "staff" : "parent";
  const password = String(body.password || "");

  if (audience === "staff") {
    if (!env.STAFF_PORTAL_PASSWORD) throw setupError("Staff password is not configured yet");
    if (!password || !(await constantEqual(password, env.STAFF_PORTAL_PASSWORD))) {
      return json({ error: "Incorrect password" }, 401);
    }

    const session = await signSession(env, {
      role: "staff",
      subject: "staff-password",
      exp: Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400
    });
    return sessionResponse(session);
  }

  if (body.audience === "student") return studentLogin(env, body);

  const configuredWeeks = SUMMER_WEEKS.filter(week => env[week.secret]);
  if (!configuredWeeks.length) throw setupError("Summer access codes are not configured yet");

  const matchedWeeks = [];
  for (const week of configuredWeeks) {
    if (password && await constantEqual(password, env[week.secret])) matchedWeeks.push(week.slug);
  }
  if (!matchedWeeks.length) return json({ error: "Incorrect access code" }, 401);

  const existing = await optionalSession(request, env, "parent");
  const weeks = validSessionWeeks([...(existing?.weeks || []), ...matchedWeeks]);
  const session = await signSession(env, {
    role: "parent",
    subject: "parent-week-code",
    groups: parentPortalGroups(env),
    weeks,
    exp: Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400
  });

  return sessionResponse(session, { weeks });
}

function sessionResponse(session, body = {}) {
  return json({ ok: true, ...body }, 200, {
    "set-cookie": `${COOKIE_NAME}=${session}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`
  });
}

function setupError(message) {
  const error = new Error(message);
  error.status = 503;
  error.setupRequired = true;
  return error;
}

async function requestLogin(request, env) {
  requireSetup(env, ["DB"]);
  const body = await readJsonBody(request);
  const email = normalizeEmail(body.email);
  const audience = body.audience === "staff" ? "staff" : "parent";
  if (!email) return json({ error: "Email is required" }, 400);

  const actor = audience === "staff"
    ? await findStaff(env, email)
    : await findParent(env, email);
  if (!actor) {
    return json({ ok: true });
  }

  const token = crypto.randomUUID().replaceAll("-", "");
  const tokenHash = await sha256(token);
  const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

  await env.DB.prepare(
    "INSERT INTO login_tokens (token_hash, email, role, expires_at, used_at, created_at) VALUES (?1, ?2, ?3, ?4, NULL, ?5)"
  ).bind(tokenHash, email, audience, expiresAt, new Date().toISOString()).run();

  const origin = new URL(request.url).origin;
  const returnTo = audience === "staff" ? "/staff" : "/parents";
  const link = `${origin}/api/auth/verify?token=${token}&return_to=${encodeURIComponent(returnTo)}`;

  if (env.RESEND_API_KEY && env.LOGIN_FROM_EMAIL) {
    await sendEmail(env, email, "Your Luana login link", `Open this one-time link to sign in:\n\n${link}\n\nThis link expires in 15 minutes.`);
    return json({ ok: true });
  }

  if (env.ALLOW_DEBUG_LOGIN !== "true") {
    const error = new Error("Email delivery is not configured yet");
    error.status = 503;
    error.setupRequired = true;
    throw error;
  }

  return json({ ok: true, debugLink: link });
}

async function verifyLogin(request, env, url) {
  requireSetup(env, ["DB", "SESSION_SECRET"]);
  const token = url.searchParams.get("token") || "";
  const returnTo = cleanReturnTo(url.searchParams.get("return_to"));
  if (!token) return text("Missing token", 400);

  const tokenHash = await sha256(token);
  const nowIso = new Date().toISOString();
  const updateResult = await env.DB.prepare(
    "UPDATE login_tokens SET used_at = ?1 WHERE token_hash = ?2 AND used_at IS NULL AND expires_at >= ?1"
  ).bind(nowIso, tokenHash).run();
  if (updateResult?.meta && updateResult.meta.changes !== 1) {
    return text("This login link is expired or already used.", 401);
  }

  const row = await env.DB.prepare(
    "SELECT email, role, expires_at, used_at FROM login_tokens WHERE token_hash = ?1"
  ).bind(tokenHash).first();

  if (!row || row.used_at !== nowIso || new Date(row.expires_at).getTime() < Date.now()) {
    return text("This login link is expired or already used.", 401);
  }

  const session = await signSession(env, {
    email: row.email,
    role: row.role,
    exp: Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400
  });

  return new Response(null, {
    status: 302,
    headers: {
      "location": returnTo,
      "set-cookie": `${COOKIE_NAME}=${session}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}`
    }
  });
}

function signout() {
  return json({ ok: true }, 200, {
    "set-cookie": `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`
  });
}

async function parentFeed(request, env) {
  requireSetup(env, ["DB"]);
  const session = await requireSession(request, env, "parent");
  const groups = session.groups?.length ? session.groups : await parentGroups(env, session.email);
  const weeks = parentSessionWeeks(session);
  if (!groups.length || !weeks.length) return json({ posts: [], albums: [], weeks });

  const groupPlaceholders = groups.map(() => "?").join(",");
  const weekPlaceholders = weeks.map(() => "?").join(",");
  const posts = await env.DB.prepare(
    `SELECT p.id, p.post_date, p.title, p.body, p.activities, p.group_key, p.week_slug
     FROM posts p
     WHERE p.status = 'published'
       AND p.group_key IN (${groupPlaceholders})
       AND p.week_slug IN (${weekPlaceholders})
     ORDER BY p.post_date DESC, p.created_at DESC
     LIMIT 80`
  ).bind(...groups, ...weeks).all();

  const postIds = posts.results.map(post => post.id);
  const photos = postIds.length ? await photosForPosts(env, postIds) : new Map();

  const albums = await env.DB.prepare(
    `SELECT DISTINCT a.id, a.slug, a.title, a.description, a.cover_photo_id
     FROM albums a
     JOIN album_groups ag ON ag.album_id = a.id
     WHERE ag.group_key IN (${groupPlaceholders})
       AND a.slug IN (${weekPlaceholders})
     ORDER BY a.created_at DESC`
  ).bind(...groups, ...weeks).all();

  const albumList = await Promise.all(albums.results.map(async album => ({
    id: album.slug,
    title: album.title,
    description: album.description,
    coverUrl: album.cover_photo_id ? `/api/photos/${album.cover_photo_id}?variant=thumbnail` : ""
  })));

  return json({
    posts: posts.results.map(post => ({
      id: `post-${post.id}`,
      date: post.post_date,
      title: post.title,
      body: post.body,
      activities: parseActivities(post.activities),
      group: post.group_key,
      week: validSummerWeek(post.week_slug),
      photos: photos.get(post.id) || []
    })),
    albums: albumList,
    weeks
  });
}

async function staffMe(request, env) {
  requireSetup(env, ["DB"]);
  const session = await requireSession(request, env, "staff");
  return json({ subject: session.subject || session.email || "staff" });
}

async function listStaffPosts(request, env) {
  requireSetup(env, ["DB"]);
  await requireSession(request, env, "staff");
  const rows = await env.DB.prepare(
    `SELECT p.id, p.group_key, p.week_slug, p.post_date, p.title, p.body, p.activities, p.status, p.created_at,
      COUNT(pp.photo_id) AS photo_count
     FROM posts p
     LEFT JOIN post_photos pp ON pp.post_id = p.id
     WHERE p.group_key = 'summer-2026'
     GROUP BY p.id
     ORDER BY p.post_date DESC, p.created_at DESC
     LIMIT 60`
  ).all();

  const postIds = rows.results.map(post => post.id);
  const photos = postIds.length ? await photosForPosts(env, postIds) : new Map();
  const albums = await staffAlbums(env);

  return json({
    posts: rows.results.map(post => ({
      id: post.id,
      group: post.group_key,
      week: validSummerWeek(post.week_slug),
      date: post.post_date,
      title: post.title,
      body: post.body,
      activities: parseActivities(post.activities),
      status: post.status,
      photoCount: post.photo_count || 0,
      photos: photos.get(post.id) || []
    })),
    albums
  });
}

async function staffAlbums(env) {
  const rows = await env.DB.prepare(
    `SELECT a.id, a.slug, a.title, a.description, a.cover_photo_id, COUNT(ap.photo_id) AS photo_count
     FROM albums a
     JOIN album_groups ag ON ag.album_id = a.id AND ag.group_key = 'summer-2026'
     LEFT JOIN album_photos ap ON ap.album_id = a.id
     GROUP BY a.id
     ORDER BY
       CASE a.slug
         WHEN 'week-1-festivals' THEN 1
         WHEN 'week-2-ocean' THEN 2
         WHEN 'week-3-adventure' THEN 3
         ELSE 9
       END,
       a.created_at DESC`
  ).all();

  return rows.results.map(album => ({
    id: album.slug,
    title: album.title,
    description: album.description,
    photoCount: album.photo_count || 0,
    coverUrl: album.cover_photo_id ? `/api/photos/${album.cover_photo_id}?variant=thumbnail` : ""
  }));
}

async function createStaffPost(request, env) {
  requireSetup(env, ["DB", "PHOTOS", "IMAGES"]);
  const session = await requireSession(request, env, "staff");
  const form = await readFormBody(request);
  const date = String(form.get("date") || "").trim();
  const requestedUploadId = String(form.get("upload_id") || "").trim();
  const uploadId = /^[a-zA-Z0-9_-]{16,100}$/.test(requestedUploadId) ? requestedUploadId : "";
  const day = summerDay(date);
  const files = form.getAll("photos").filter(value => value && typeof value === "object" && value.size);

  if (!day) return json({ error: "Choose a scheduled Summer School day" }, 400);
  if (!files.length) return json({ error: "Add at least one photo" }, 400);
  if (files.length > MAX_DAILY_UPLOAD) {
    return json({ error: `Upload up to ${MAX_DAILY_UPLOAD} photos at a time` }, 400);
  }
  const invalidFile = files.find(file => !isValidPhotoFile(file));
  if (invalidFile) {
    return json({ error: "Photos must be JPEG, PNG, WebP, HEIC, or HEIF files no larger than 20 MB each" }, 400);
  }

  const now = new Date().toISOString();
  const createdBy = session.email || session.subject || "staff";
  let dailyPost = await env.DB.prepare(
    "SELECT id FROM posts WHERE group_key = 'summer-2026' AND post_date = ?1 ORDER BY created_at ASC LIMIT 1"
  ).bind(day.date).first();
  if (!dailyPost) {
    const dailyPostId = `summer-2026-${day.date}`;
    await env.DB.prepare(
      "INSERT OR IGNORE INTO posts (id, group_key, week_slug, post_date, title, body, activities, status, created_by, created_at, updated_at) VALUES (?1, 'summer-2026', ?2, ?3, ?4, '', '', 'published', ?5, ?6, ?7)"
    ).bind(dailyPostId, day.week, day.date, day.title, createdBy, now, now).run();
    dailyPost = await env.DB.prepare(
      "SELECT id FROM posts WHERE group_key = 'summer-2026' AND post_date = ?1 ORDER BY created_at ASC LIMIT 1"
    ).bind(day.date).first();
  }
  if (!dailyPost) return json({ error: "Could not prepare the daily photo collection" }, 500);

  const postId = dailyPost.id;
  await env.DB.prepare(
    "UPDATE posts SET week_slug = ?1, title = ?2, status = 'published', updated_at = ?3 WHERE id = ?4"
  ).bind(day.week, day.title, now, postId).run();
  if (uploadId) {
    const existingUpload = await env.DB.prepare(
      "SELECT id FROM photos WHERE id = ?1 LIMIT 1"
    ).bind(uploadId).first();
    if (existingUpload) {
      return json({ ok: true, postId, added: 0, duplicate: true, date: day.date });
    }
  }
  const orderRow = await env.DB.prepare(
    "SELECT COALESCE(MAX(sort_order), -1) AS last_order FROM post_photos WHERE post_id = ?1"
  ).bind(postId).first();
  const firstSortOrder = Number(orderRow?.last_order ?? -1) + 1;

  const storePhoto = (file, index) => storeUploadedPhoto(env, {
    file,
    photoId: uploadId && files.length === 1 ? uploadId : crypto.randomUUID(),
    keyPrefix: `portal/summer-2026/${date}`,
    postId,
    sortOrder: firstSortOrder + index,
    uploadedBy: session.email || session.subject || "staff",
    now,
    expiresAt: null
  });

  for (let start = 0; start < files.length; start += UPLOAD_CONCURRENCY) {
    await Promise.all(
      files.slice(start, start + UPLOAD_CONCURRENCY).map((file, offset) => storePhoto(file, start + offset))
    );
  }

  return json({ ok: true, postId, added: files.length, date: day.date });
}

async function storeUploadedPhoto(env, { file, photoId, keyPrefix, postId, sortOrder, uploadedBy, now, expiresAt }) {
  let fullImage;
  let thumbnail = null;
  let contentType = "image/webp";
  let extension = "webp";
  try {
    [fullImage, thumbnail] = await Promise.all([
      optimizePhoto(env, file.stream(), PHOTO_WIDTH, 82),
      optimizePhoto(env, file.stream(), THUMBNAIL_WIDTH, 76)
    ]);
  } catch (error) {
    if (!isImagesQuotaError(error)) throw error;
    fullImage = await file.arrayBuffer();
    extension = photoExtension(file);
    contentType = safePhotoContentType(file, extension);
  }
  const key = `${keyPrefix}/${photoId}.${extension}`;
  const thumbnailKey = thumbnail ? `${keyPrefix}/${photoId}-thumb.webp` : null;
  let fullStored = false;
  let thumbnailStored = false;
  try {
    const storageOperations = [env.PHOTOS.put(key, fullImage, {
      httpMetadata: { contentType }
    })];
    if (thumbnailKey) storageOperations.push(env.PHOTOS.put(thumbnailKey, thumbnail, {
      httpMetadata: { contentType: "image/webp" }
    }));
    const storageResults = await Promise.allSettled(storageOperations);
    fullStored = storageResults[0].status === "fulfilled";
    thumbnailStored = Boolean(thumbnailKey && storageResults[1]?.status === "fulfilled");
    const storageFailure = storageResults.find(result => result.status === "rejected");
    if (storageFailure) throw storageFailure.reason;
    const photoColumns = "id, r2_key, thumbnail_r2_key, filename, content_type, size_bytes, uploaded_by, created_at";
    const photoValues = [
      photoId,
      key,
      thumbnailKey,
      file.name || `${photoId}.${extension}`,
      contentType,
      fullImage.byteLength + (thumbnail?.byteLength || 0),
      uploadedBy,
      now
    ];
    // Summer photos never expire, and keep working on a database that predates migration 005.
    const insertPhoto = expiresAt
      ? env.DB.prepare(
        `INSERT INTO photos (${photoColumns}, expires_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)`
      ).bind(...photoValues, expiresAt)
      : env.DB.prepare(
        `INSERT INTO photos (${photoColumns}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
      ).bind(...photoValues);
    await env.DB.batch([
      insertPhoto,
      env.DB.prepare(
        "INSERT INTO post_photos (post_id, photo_id, sort_order) VALUES (?1, ?2, ?3)"
      ).bind(postId, photoId, sortOrder)
    ]);
  } catch (error) {
    const keysToRemove = [
      thumbnailStored ? thumbnailKey : null,
      fullStored ? key : null
    ].filter(Boolean);
    if (keysToRemove.length) {
      await Promise.allSettled(keysToRemove.map(objectKey => env.PHOTOS.delete(objectKey)));
    }
    throw error;
  }
}

async function optimizePhoto(env, source, width, quality) {
  const output = await env.IMAGES
    .input(source)
    .transform({ width, fit: "scale-down" })
    .output({ format: "image/webp", quality });
  const response = output.response();
  if (!response.ok) throw new Error("Could not optimize an uploaded photo");
  return response.arrayBuffer();
}

function isImagesQuotaError(error) {
  return /IMAGES_TRANSFORM_ERROR 9422|unique transformations.*exhausted/i.test(error?.message || "");
}

function isValidPhotoFile(file) {
  if (!file || typeof file !== "object" || !file.size || file.size > MAX_PHOTO_BYTES) return false;
  const type = String(file.type || "").trim().toLowerCase();
  if (type && type !== "application/octet-stream") {
    return PHOTO_CONTENT_TYPES.has(type);
  }
  return PHOTO_FILENAME_PATTERN.test(file.name || "");
}

function safePhotoContentType(file, extension) {
  const type = String(file.type || "").trim().toLowerCase();
  if (PHOTO_CONTENT_TYPES.has(type)) return type;
  return PHOTO_CONTENT_TYPE_BY_EXTENSION[extension] || "application/octet-stream";
}

function allowedStoredContentType(contentType, fallbackContentType) {
  const primary = String(contentType || "").trim().toLowerCase();
  if (PHOTO_CONTENT_TYPES.has(primary)) return primary;
  const fallback = String(fallbackContentType || "").trim().toLowerCase();
  if (PHOTO_CONTENT_TYPES.has(fallback)) return fallback;
  return "application/octet-stream";
}

function photoExtension(file) {
  const match = String(file.name || "").match(/\.(jpe?g|png|webp|heic|heif)$/i);
  if (match) return match[1].toLowerCase().replace("jpeg", "jpg");
  return file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
}

async function updateStaffPost(request, env, url) {
  requireSetup(env, ["DB"]);
  await requireSession(request, env, "staff");
  const postId = postIdFromUrl(url);
  const body = await readJsonBody(request);
  const group = String(body.group || "").trim();
  const date = String(body.date || "").trim();
  const title = String(body.title || "").trim();
  const note = String(body.body || "").trim();
  const status = body.status === "published" ? "published" : "draft";
  const weekSlug = validSummerWeek(String(body.week || "").trim());

  if (!postId) return json({ error: "Post not found" }, 404);
  if (!group || !date) return json({ error: "Week and date are required" }, 400);

  const existing = await env.DB.prepare("SELECT id, week_slug, activities FROM posts WHERE id = ?1").bind(postId).first();
  if (!existing) return json({ error: "Post not found" }, 404);
  const activities = body.activities === undefined
    ? String(existing.activities || "")
    : normalizeActivities(body.activities);

  await env.DB.prepare(
    "UPDATE posts SET group_key = ?1, week_slug = ?2, post_date = ?3, title = ?4, body = ?5, activities = ?6, status = ?7, updated_at = ?8 WHERE id = ?9"
  ).bind(group, weekSlug, date, title, note, activities, status, new Date().toISOString(), postId).run();

  if (existing.week_slug !== weekSlug) {
    await movePostPhotosToWeek(env, postId, group, weekSlug);
  }

  return json({ ok: true });
}

async function deleteStaffPost(request, env, url) {
  requireSetup(env, ["DB", "PHOTOS"]);
  await requireSession(request, env, "staff");
  const postId = postIdFromUrl(url);
  if (!postId) return json({ error: "Post not found" }, 404);

  const photos = await env.DB.prepare(
    `SELECT ph.id, ph.r2_key, ph.thumbnail_r2_key, ph.drive_file_id
     FROM photos ph
     JOIN post_photos pp ON pp.photo_id = ph.id
     WHERE pp.post_id = ?1`
  ).bind(postId).all();

  const objectKeys = photos.results.flatMap(photo =>
    [photo.r2_key, photo.thumbnail_r2_key].filter(Boolean)
  );
  await env.DB.batch([
    env.DB.prepare("UPDATE albums SET cover_photo_id = NULL WHERE cover_photo_id IN (SELECT photo_id FROM post_photos WHERE post_id = ?1)").bind(postId),
    env.DB.prepare("DELETE FROM album_photos WHERE photo_id IN (SELECT photo_id FROM post_photos WHERE post_id = ?1)").bind(postId),
    env.DB.prepare("DELETE FROM post_photos WHERE post_id = ?1").bind(postId),
    ...photos.results.map(photo => env.DB.prepare("DELETE FROM photos WHERE id = ?1").bind(photo.id)),
    env.DB.prepare("DELETE FROM posts WHERE id = ?1").bind(postId)
  ]);

  await deletePhotoObjects(env, objectKeys, { postId });
  await deleteDriveFilesLogged(env, photos.results.map(photo => photo.drive_file_id).filter(Boolean), { postId });

  return json({ ok: true });
}

async function deleteStaffPhoto(request, env, url) {
  requireSetup(env, ["DB", "PHOTOS"]);
  await requireSession(request, env, "staff");
  const photoId = safeDecodeSegment(url.pathname.replace("/api/staff/photos/", "")).trim();
  if (!photoId) return json({ error: "Photo not found" }, 404);

  const photo = await env.DB.prepare(
    `SELECT ph.r2_key, ph.thumbnail_r2_key, ph.drive_file_id, pp.post_id
     FROM photos ph
     JOIN post_photos pp ON pp.photo_id = ph.id
     WHERE ph.id = ?1`
  ).bind(photoId).first();
  if (!photo) return json({ error: "Photo not found" }, 404);

  await env.DB.batch([
    env.DB.prepare("DELETE FROM album_photos WHERE photo_id = ?1").bind(photoId),
    env.DB.prepare("DELETE FROM post_photos WHERE photo_id = ?1").bind(photoId),
    env.DB.prepare("DELETE FROM photos WHERE id = ?1").bind(photoId)
  ]);

  await env.DB.prepare(
    "UPDATE albums SET cover_photo_id = NULL WHERE cover_photo_id = ?1"
  ).bind(photoId).run();

  const remaining = await env.DB.prepare(
    "SELECT COUNT(*) AS count FROM post_photos WHERE post_id = ?1"
  ).bind(photo.post_id).first();
  if (!Number(remaining?.count || 0)) {
    await env.DB.prepare("DELETE FROM posts WHERE id = ?1").bind(photo.post_id).run();
  }

  await deletePhotoObjects(
    env,
    [photo.r2_key, photo.thumbnail_r2_key].filter(Boolean),
    { photoId, postId: photo.post_id }
  );
  await deleteDriveFilesLogged(env, [photo.drive_file_id].filter(Boolean), { photoId, postId: photo.post_id });

  return json({ ok: true });
}

async function deletePhotoObjects(env, objectKeys, context) {
  if (!objectKeys.length) return;
  try {
    await env.PHOTOS.delete(objectKeys);
  } catch (error) {
    console.error(JSON.stringify({
      message: "R2 photo cleanup failed after database deletion",
      ...context,
      objectKeys,
      error: error instanceof Error ? error.message : String(error)
    }));
  }
}

async function getPhoto(request, env, url) {
  requireSetup(env, ["DB", "PHOTOS"]);
  const session = await requireSession(request, env);
  const photoId = safeDecodeSegment(url.pathname.replace("/api/photos/", ""));
  if (!photoId) return json({ error: "Photo not found" }, 404);

  let photo = null;
  if (session.role === "staff") {
    photo = await env.DB.prepare("SELECT r2_key, thumbnail_r2_key, content_type, filename, media_type, drive_file_id FROM photos WHERE id = ?1").bind(photoId).first();
  } else if (session.role === "student") {
    const student = await activeStudent(env, session);
    photo = await env.DB.prepare(
      `SELECT DISTINCT ph.r2_key, ph.thumbnail_r2_key, ph.content_type, ph.filename, ph.media_type, ph.drive_file_id
       FROM photos ph
       JOIN post_photos pp ON pp.photo_id = ph.id
       JOIN posts p ON p.id = pp.post_id
       WHERE ph.id = ?1
         AND p.status = 'published'
         AND p.week_slug = ?2
         AND p.group_key = ?3
         AND ph.expires_at > ?4`
    ).bind(photoId, STUDENT_POST_SLUG, studentGroupKey(student.id), new Date().toISOString()).first();
  } else {
    const groups = session.groups?.length ? session.groups : await parentGroups(env, session.email);
    const weeks = parentSessionWeeks(session);
    if (!groups.length || !weeks.length) return json({ error: "Photo not found" }, 404);
    const groupPlaceholders = groups.map(() => "?").join(",");
    const weekPlaceholders = weeks.map(() => "?").join(",");
    photo = await env.DB.prepare(
      `SELECT DISTINCT ph.r2_key, ph.thumbnail_r2_key, ph.content_type, ph.filename
       FROM photos ph
       JOIN post_photos pp ON pp.photo_id = ph.id
       JOIN posts p ON p.id = pp.post_id
       WHERE ph.id = ?
         AND p.status = 'published'
         AND p.group_key IN (${groupPlaceholders})
         AND p.week_slug IN (${weekPlaceholders})`
    ).bind(photoId, ...groups, ...weeks).first();
  }

  if (!photo) return json({ error: "Photo not found" }, 404);
  // A video's only image is its Drive thumbnail; the video itself plays in Drive's player.
  if (photo.media_type === "video" && photo.drive_file_id) return videoThumbnail(env, photo.drive_file_id);
  // Student photos expire, so browsers must not keep them for a year like the summer albums.
  const cacheControl = session.role === "student" ? STUDENT_PHOTO_CACHE : "private, max-age=31536000, immutable";
  const thumbnailRequested = url.searchParams.get("variant") === "thumbnail";
  const shareRequested = url.searchParams.get("share") === "1";
  const objectKey = thumbnailRequested && photo.thumbnail_r2_key ? photo.thumbnail_r2_key : photo.r2_key;
  const object = await env.PHOTOS.get(objectKey);
  if (!object) return json({ error: "Photo not found" }, 404);

  if (shareRequested) {
    try {
      const output = await env.IMAGES
        .input(object.body)
        .transform({ width: PHOTO_WIDTH, fit: "scale-down" })
        .output({ format: "image/jpeg", quality: 85 });
      const response = output.response();
      if (!response.ok) throw new Error("Could not prepare photo for saving");
      return new Response(response.body, {
        headers: {
          ...PHOTO_RESPONSE_SECURITY_HEADERS,
          "content-type": "image/jpeg",
          "cache-control": cacheControl
        }
      });
    } catch (error) {
      console.error(JSON.stringify({
        message: "Photo JPEG preparation failed; returning the stored image",
        photoId,
        error: error instanceof Error ? error.message : String(error)
      }));
      const fallbackObject = await env.PHOTOS.get(objectKey);
      if (!fallbackObject) return json({ error: "Photo not found" }, 404);
      return new Response(fallbackObject.body, {
        headers: {
          ...PHOTO_RESPONSE_SECURITY_HEADERS,
          "content-type": allowedStoredContentType(photo.content_type, fallbackObject.httpMetadata?.contentType),
          "cache-control": cacheControl
        }
      });
    }
  }

  const headers = {
    ...PHOTO_RESPONSE_SECURITY_HEADERS,
    "content-type": thumbnailRequested && photo.thumbnail_r2_key
      ? "image/webp"
      : allowedStoredContentType(photo.content_type, object.httpMetadata?.contentType),
    "cache-control": cacheControl
  };
  if (url.searchParams.get("download") === "1" && !thumbnailRequested) {
    headers["content-disposition"] = photoDownloadDisposition(photo.filename, photoId);
  }
  return new Response(object.body, { headers });
}

async function attachPhotoToAlbum(env, albumSlug, group, photoId, sortOrder, now) {
  let album = await env.DB.prepare("SELECT id FROM albums WHERE slug = ?1").bind(albumSlug).first();
  if (!album) {
    const albumId = crypto.randomUUID();
    const theme = summerAlbumTheme(albumSlug);
    const title = theme.title;
    await env.DB.prepare(
      "INSERT INTO albums (id, slug, title, description, cover_photo_id, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)"
    ).bind(albumId, albumSlug, title, theme.description, photoId, now).run();
    await env.DB.prepare(
      "INSERT INTO album_groups (album_id, group_key) VALUES (?1, ?2)"
    ).bind(albumId, group).run();
    album = { id: albumId };
  }
  await env.DB.prepare(
    "INSERT INTO album_photos (album_id, photo_id, sort_order) VALUES (?1, ?2, ?3)"
  ).bind(album.id, photoId, sortOrder).run();
}

async function movePostPhotosToWeek(env, postId, group, weekSlug) {
  const rows = await env.DB.prepare(
    `SELECT pp.photo_id, pp.sort_order
     FROM post_photos pp
     WHERE pp.post_id = ?1
     ORDER BY pp.sort_order`
  ).bind(postId).all();

  await env.DB.prepare(
    `DELETE FROM album_photos
     WHERE photo_id IN (SELECT photo_id FROM post_photos WHERE post_id = ?1)
       AND album_id IN (
         SELECT id FROM albums
         WHERE slug IN ('week-1-festivals', 'week-2-ocean', 'week-3-adventure')
       )`
  ).bind(postId).run();

  const now = new Date().toISOString();
  for (const row of rows.results) {
    await attachPhotoToAlbum(env, weekSlug, group, row.photo_id, row.sort_order, now);
  }

  await env.DB.prepare(
    `UPDATE albums
     SET cover_photo_id = (
       SELECT ap.photo_id
       FROM album_photos ap
       JOIN photos ph ON ph.id = ap.photo_id
       WHERE ap.album_id = albums.id
       ORDER BY ph.created_at DESC, ap.sort_order
       LIMIT 1
     )
     WHERE slug IN ('week-1-festivals', 'week-2-ocean', 'week-3-adventure')`
  ).run();
}

function parseActivities(value) {
  return String(value || "")
    .split(/[,、\n•]+/)
    .map(activity => activity.trim())
    .filter(Boolean)
    .slice(0, 8);
}

function normalizeActivities(value) {
  return parseActivities(value)
    .map(activity => activity.slice(0, 40))
    .join(", ");
}

function validSummerWeek(value) {
  const weeks = new Set(SUMMER_WEEKS.map(week => week.slug));
  return weeks.has(value) ? value : "week-1-festivals";
}

function summerDay(date) {
  return SUMMER_DAYS.find(day => day.date === date) || null;
}

function validSessionWeeks(values) {
  const allowed = new Set(SUMMER_WEEKS.map(week => week.slug));
  return [...new Set(values)].filter(value => allowed.has(value));
}

function parentSessionWeeks(session) {
  if (Array.isArray(session.weeks)) return validSessionWeeks(session.weeks);
  return [];
}

function summerAlbumTheme(slug) {
  const themes = {
    "week-1-festivals": {
      title: "Week 1: Festivals of the World",
      description: "Photos and moments from our first summer theme week."
    },
    "week-2-ocean": {
      title: "Week 2: Ocean Explorers",
      description: "Ocean activities, crafts, games, and discoveries."
    },
    "week-3-adventure": {
      title: "Week 3: Adventure & Survival",
      description: "Adventure skills, survival challenges, and teamwork."
    }
  };
  return themes[slug] || {
    title: slug.split("-").map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(" "),
    description: ""
  };
}

async function studentLogin(env, body) {
  requireSetup(env, ["DB"]);
  const loginId = normalizeLoginId(body.loginId);
  const password = normalizeStudentPassword(body.password);
  const invalid = () => json({ error: "Incorrect login ID or password" }, 401);
  if (!loginId || !password) return invalid();

  const student = await env.DB.prepare(
    "SELECT id, password_salt, password_hash, password_version, status, failed_logins, locked_until FROM students WHERE login_id = ?1"
  ).bind(loginId).first();
  const now = new Date();
  if (student?.locked_until && student.locked_until > now.toISOString()) {
    return json({ error: "Too many attempts. Try again later.", locked: true }, 429);
  }

  // Hash even when the login ID is unknown so both failures take the same time.
  const expected = await studentPasswordHash(env, student?.password_salt || "unknown-login", password);
  const matches = Boolean(student) &&
    student.status === "active" &&
    await constantEqual(expected, student.password_hash);
  if (!matches) {
    if (student) {
      const failed = Number(student.failed_logins || 0) + 1;
      const locked = failed >= STUDENT_MAX_FAILED_LOGINS;
      await env.DB.prepare(
        "UPDATE students SET failed_logins = ?1, locked_until = ?2 WHERE id = ?3"
      ).bind(
        locked ? 0 : failed,
        locked ? new Date(now.getTime() + STUDENT_LOCK_MINUTES * 60000).toISOString() : null,
        student.id
      ).run();
    }
    return invalid();
  }

  if (Number(student.failed_logins || 0) || student.locked_until) {
    await env.DB.prepare(
      "UPDATE students SET failed_logins = 0, locked_until = NULL WHERE id = ?1"
    ).bind(student.id).run();
  }
  const session = await signSession(env, {
    role: "student",
    subject: `student:${student.id}`,
    student: student.id,
    pv: Number(student.password_version || 1),
    exp: Math.floor(Date.now() / 1000) + SESSION_DAYS * 86400
  });
  return sessionResponse(session);
}

// Re-read the student on every request so a reset password or a deactivated
// login takes effect immediately instead of when the cookie expires.
async function activeStudent(env, session) {
  if (session.role !== "student" || !session.student) throw authError();
  const row = await env.DB.prepare(
    "SELECT id, login_id, display_name, class_keys, password_version, status FROM students WHERE id = ?1"
  ).bind(session.student).first();
  if (!row || row.status !== "active" || Number(row.password_version) !== Number(session.pv)) throw authError();
  return { id: row.id, loginId: row.login_id, name: row.display_name };
}

function studentGroupKey(studentId) {
  return `student:${studentId}`;
}

async function studentFeed(request, env) {
  requireSetup(env, ["DB"]);
  const session = await requireSession(request, env, "student");
  const student = await activeStudent(env, session);
  const now = new Date().toISOString();
  const posts = await env.DB.prepare(
    `SELECT p.id, p.post_date, p.title, p.group_key
     FROM posts p
     WHERE p.status = 'published'
       AND p.week_slug = ?1
       AND p.group_key = ?2
       AND EXISTS (
         SELECT 1 FROM post_photos pp
         JOIN photos ph ON ph.id = pp.photo_id
         WHERE pp.post_id = p.id AND ph.expires_at > ?3
       )
     ORDER BY p.post_date DESC
     LIMIT 12`
  ).bind(STUDENT_POST_SLUG, studentGroupKey(student.id), now).all();

  const postIds = posts.results.map(post => post.id);
  const photos = postIds.length ? await studentPhotosForPosts(env, postIds, now) : new Map();

  return json({
    student: { name: student.name },
    albums: posts.results.map(post => albumSummary(post, photos.get(post.id) || []))
  });
}

async function studentPhotosForPosts(env, postIds, activeAfter) {
  const placeholders = postIds.map(() => "?").join(",");
  const rows = await env.DB.prepare(
    `SELECT pp.post_id, ph.id, ph.filename, ph.expires_at, ph.media_type, ph.drive_file_id
     FROM post_photos pp
     JOIN photos ph ON ph.id = pp.photo_id
     WHERE pp.post_id IN (${placeholders})
       ${activeAfter ? "AND ph.expires_at > ?" : ""}
     ORDER BY pp.sort_order ASC`
  ).bind(...postIds, ...(activeAfter ? [activeAfter] : [])).all();
  const map = new Map();
  rows.results.forEach(row => {
    if (!map.has(row.post_id)) map.set(row.post_id, []);
    const videoFile = row.media_type === "video" && row.drive_file_id ? encodeURIComponent(row.drive_file_id) : "";
    map.get(row.post_id).push({
      id: row.id,
      kind: videoFile ? "video" : "photo",
      url: videoFile ? `/api/photos/${row.id}?variant=thumbnail` : `/api/photos/${row.id}`,
      thumbnailUrl: `/api/photos/${row.id}?variant=thumbnail`,
      ...(videoFile ? {
        embedUrl: `https://drive.google.com/file/d/${videoFile}/preview`,
        openUrl: `https://drive.google.com/file/d/${videoFile}/view`
      } : {}),
      filename: row.filename || "",
      alt: "Luana photo",
      expiresAt: row.expires_at || null
    });
  });
  return map;
}

function albumSummary(post, photos, student = null) {
  return {
    id: post.id,
    month: String(post.post_date || "").slice(0, 7),
    ...(student ? { student } : {}),
    photos
  };
}

function validClassKeys(values) {
  const requested = new Set((Array.isArray(values) ? values : []).map(value => String(value).trim()));
  return CLASS_GROUPS.map(group => group.key).filter(key => requested.has(key));
}

async function listStudents(request, env) {
  requireSetup(env, ["DB"]);
  await requireSession(request, env, "staff");
  const rows = await env.DB.prepare(
    `SELECT id, login_id, display_name, class_keys, status, locked_until, created_at
     FROM students
     ORDER BY status ASC, display_name COLLATE NOCASE ASC
     LIMIT 500`
  ).all();
  return json({
    classes: CLASS_GROUPS,
    students: rows.results.map(studentSummary)
  });
}

function studentSummary(row) {
  return {
    id: row.id,
    loginId: row.login_id,
    name: row.display_name,
    classes: validClassKeys(String(row.class_keys || "").split(",")),
    status: row.status === "active" ? "active" : "inactive",
    locked: Boolean(row.locked_until && row.locked_until > new Date().toISOString()),
    createdAt: row.created_at
  };
}

async function createStudent(request, env) {
  requireSetup(env, ["DB", "SESSION_SECRET"]);
  await requireSession(request, env, "staff");
  const body = await request.json();
  const name = cleanStudentName(body.name);
  const classes = validClassKeys(body.classes);
  if (!name) return json({ error: "Enter the student's name" }, 400);
  if (!classes.length) return json({ error: "Choose at least one class" }, 400);

  const id = crypto.randomUUID();
  const password = randomFromAlphabet(STUDENT_PASSWORD_ALPHABET, 8);
  const salt = base64urlBytes(crypto.getRandomValues(new Uint8Array(16)));
  const passwordHash = await studentPasswordHash(env, salt, password);
  const now = new Date().toISOString();

  let loginId = "";
  for (let attempt = 0; attempt < 6 && !loginId; attempt += 1) {
    const candidate = `lu${randomFromAlphabet("0123456789", 5)}`;
    const taken = await env.DB.prepare("SELECT id FROM students WHERE login_id = ?1").bind(candidate).first();
    if (!taken) loginId = candidate;
  }
  if (!loginId) return json({ error: "Could not create a login ID. Please try again." }, 500);

  await env.DB.prepare(
    `INSERT INTO students (id, login_id, display_name, class_keys, password_salt, password_hash, password_version, status, failed_logins, locked_until, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, 'active', 0, NULL, ?7, ?8)`
  ).bind(id, loginId, name, classes.join(","), salt, passwordHash, now, now).run();

  return json({
    ok: true,
    student: { id, loginId, name, classes, status: "active", locked: false, createdAt: now },
    password: displayStudentPassword(password)
  });
}

async function updateStudent(request, env, url) {
  requireSetup(env, ["DB", "SESSION_SECRET"]);
  await requireSession(request, env, "staff");
  const studentId = studentIdFromUrl(url);
  const existing = studentId
    ? await env.DB.prepare(
      "SELECT id, login_id, display_name, class_keys, status, locked_until, created_at, password_version FROM students WHERE id = ?1"
    ).bind(studentId).first()
    : null;
  if (!existing) return json({ error: "Student not found" }, 404);

  const body = await request.json();
  const name = body.name === undefined ? existing.display_name : cleanStudentName(body.name);
  const classes = body.classes === undefined
    ? validClassKeys(String(existing.class_keys || "").split(","))
    : validClassKeys(body.classes);
  const status = body.status === undefined
    ? existing.status
    : body.status === "active" ? "active" : "inactive";
  if (!name) return json({ error: "Enter the student's name" }, 400);
  if (!classes.length) return json({ error: "Choose at least one class" }, 400);

  const now = new Date().toISOString();
  let password = "";
  if (body.resetPassword === true) {
    password = randomFromAlphabet(STUDENT_PASSWORD_ALPHABET, 8);
    const salt = base64urlBytes(crypto.getRandomValues(new Uint8Array(16)));
    await env.DB.prepare(
      `UPDATE students
       SET display_name = ?1, class_keys = ?2, status = ?3, password_salt = ?4, password_hash = ?5,
           password_version = ?6, failed_logins = 0, locked_until = NULL, updated_at = ?7
       WHERE id = ?8`
    ).bind(
      name,
      classes.join(","),
      status,
      salt,
      await studentPasswordHash(env, salt, password),
      Number(existing.password_version || 1) + 1,
      now,
      studentId
    ).run();
  } else {
    await env.DB.prepare(
      "UPDATE students SET display_name = ?1, class_keys = ?2, status = ?3, updated_at = ?4 WHERE id = ?5"
    ).bind(name, classes.join(","), status, now, studentId).run();
  }

  return json({
    ok: true,
    student: studentSummary({
      ...existing,
      display_name: name,
      class_keys: classes.join(","),
      status,
      locked_until: password ? null : existing.locked_until
    }),
    ...(password ? { password: displayStudentPassword(password) } : {})
  });
}

// Deleting a student also retires their photos: they are expired at once (so
// nothing can be served) and the nightly cleanup removes them from storage.
async function deleteStudent(request, env, url) {
  requireSetup(env, ["DB"]);
  await requireSession(request, env, "staff");
  const studentId = studentIdFromUrl(url);
  if (!studentId) return json({ error: "Student not found" }, 404);
  await env.DB.batch([
    expireStudentPhotosStatement(env, studentId, new Date().toISOString(), null),
    env.DB.prepare("DELETE FROM students WHERE id = ?1").bind(studentId)
  ]);
  return json({ ok: true });
}

// Expire a student's live photos, optionally only those in months before `beforeDate`.
function expireStudentPhotosStatement(env, studentId, now, beforeDate) {
  return env.DB.prepare(
    `UPDATE photos SET expires_at = ?1
     WHERE expires_at > ?1
       AND id IN (
         SELECT pp.photo_id FROM post_photos pp
         JOIN posts p ON p.id = pp.post_id
         WHERE p.week_slug = ?2 AND p.group_key = ?3
           ${beforeDate ? "AND p.post_date < ?4" : ""}
       )`
  ).bind(now, STUDENT_POST_SLUG, studentGroupKey(studentId), ...(beforeDate ? [beforeDate] : []));
}

async function listStudentAlbums(request, env) {
  requireSetup(env, ["DB"]);
  await requireSession(request, env, "staff");
  const now = new Date().toISOString();
  const rows = await env.DB.prepare(
    `SELECT p.id, p.post_date, p.group_key, s.id AS student_id, s.display_name, s.class_keys
     FROM posts p
     LEFT JOIN students s ON 'student:' || s.id = p.group_key
     WHERE p.week_slug = ?1
       AND EXISTS (
         SELECT 1 FROM post_photos pp
         JOIN photos ph ON ph.id = pp.photo_id
         WHERE pp.post_id = p.id AND ph.expires_at > ?2
       )
     ORDER BY p.post_date DESC, s.display_name COLLATE NOCASE ASC
     LIMIT 500`
  ).bind(STUDENT_POST_SLUG, now).all();
  const postIds = rows.results.map(post => post.id);
  const photos = postIds.length ? await studentPhotosForPosts(env, postIds, now) : new Map();
  return json({
    classes: CLASS_GROUPS,
    albums: rows.results.map(post => albumSummary(post, photos.get(post.id) || [], {
      id: post.student_id || String(post.group_key).replace("student:", ""),
      name: post.display_name || "(deleted student)",
      classes: validClassKeys(String(post.class_keys || "").split(","))
    }))
  });
}

async function addStudentAlbumPhotos(request, env) {
  requireSetup(env, ["DB", "PHOTOS"]);
  const session = await requireSession(request, env, "staff");
  const form = await request.formData();
  const studentId = String(form.get("student") || "").trim();
  const month = String(form.get("month") || "").trim();
  const requestedUploadId = String(form.get("upload_id") || "").trim();
  const uploadId = /^[a-zA-Z0-9_-]{16,100}$/.test(requestedUploadId) ? requestedUploadId : "";
  const files = form.getAll("photos").filter(value => value && typeof value === "object" && value.size);

  const student = studentId
    ? await env.DB.prepare("SELECT id FROM students WHERE id = ?1").bind(studentId).first()
    : null;
  if (!student) return json({ error: "Choose a student" }, 400);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return json({ error: "Choose the month" }, 400);
  if (!files.length) return json({ error: "Add at least one photo" }, 400);
  if (files.length > MAX_DAILY_UPLOAD) {
    return json({ error: `Upload up to ${MAX_DAILY_UPLOAD} photos at a time` }, 400);
  }
  const invalidFile = files.find(file =>
    (!PHOTO_CONTENT_TYPES.has(file.type) && !PHOTO_FILENAME_PATTERN.test(file.name || "")) ||
    file.size > MAX_PHOTO_BYTES
  );
  if (invalidFile) {
    return json({ error: "Photos must be JPEG, PNG, WebP, HEIC, or HEIF files no larger than 20 MB each" }, 400);
  }

  const now = new Date();
  const nowText = now.toISOString();
  const albumDate = `${month}-01`;

  const refusal = await laterMonthRefusal(env, student.id, albumDate, nowText);
  if (refusal) return refusal;

  const expiresAt = new Date(now.getTime() + STUDENT_PHOTO_MAX_DAYS * 86400000).toISOString();
  const createdBy = session.email || session.subject || "staff";
  const postId = await ensureStudentAlbum(env, student.id, month, createdBy, nowText);

  if (uploadId) {
    const existingUpload = await env.DB.prepare(
      "SELECT id FROM photos WHERE id = ?1 LIMIT 1"
    ).bind(uploadId).first();
    if (existingUpload) return json({ ok: true, postId, added: 0, duplicate: true, month });
  }
  const firstSortOrder = await nextSortOrder(env, postId);

  for (let start = 0; start < files.length; start += UPLOAD_CONCURRENCY) {
    await Promise.all(
      files.slice(start, start + UPLOAD_CONCURRENCY).map((file, offset) => storeUploadedPhoto(env, {
        file,
        photoId: uploadId && files.length === 1 ? uploadId : crypto.randomUUID(),
        keyPrefix: `portal/student/${student.id}/${month}`,
        postId,
        sortOrder: firstSortOrder + start + offset,
        uploadedBy: createdBy,
        now: nowText,
        expiresAt
      }))
    );
  }

  // The new month is in place, so the previous months' photos go now.
  // Done only after a successful upload, so a failed one never empties the album.
  await expireStudentPhotosStatement(env, student.id, nowText, albumDate).run();

  return json({ ok: true, postId, added: files.length, month });
}

// Runs from the daily cron trigger. Storage is removed first: if the database
// step then fails, the rows are already unreadable (expires_at has passed) and
// the next run retries them, so nothing expired can linger in R2 unnoticed.
async function purgeExpiredPhotos(env, now = new Date()) {
  requireSetup(env, ["DB", "PHOTOS"]);
  const cutoff = now.toISOString();
  let deleted = 0;
  for (let batch = 0; batch < EXPIRY_MAX_BATCHES; batch += 1) {
    const expired = await env.DB.prepare(
      `SELECT id, r2_key, thumbnail_r2_key, drive_file_id
       FROM photos
       WHERE expires_at IS NOT NULL AND expires_at <= ?1
       LIMIT ${EXPIRY_BATCH_SIZE}`
    ).bind(cutoff).all();
    if (!expired.results.length) break;

    // A video whose Drive file could not be deleted keeps its row (it is
    // already unreadable) so tomorrow's run tries again.
    const driveFailed = await deleteDriveFiles(env, expired.results.map(photo => photo.drive_file_id).filter(Boolean));
    const removable = expired.results.filter(photo => !driveFailed.has(photo.drive_file_id));
    if (driveFailed.size) {
      console.error(JSON.stringify({ message: "Drive video cleanup failed; will retry", count: driveFailed.size }));
    }

    const objectKeys = removable.flatMap(photo => [photo.r2_key, photo.thumbnail_r2_key].filter(Boolean));
    if (objectKeys.length) await env.PHOTOS.delete(objectKeys);

    const ids = removable.map(photo => photo.id);
    if (!ids.length) break;
    const placeholders = ids.map((_, index) => `?${index + 1}`).join(",");
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM album_photos WHERE photo_id IN (${placeholders})`).bind(...ids),
      env.DB.prepare(`DELETE FROM post_photos WHERE photo_id IN (${placeholders})`).bind(...ids),
      env.DB.prepare(`DELETE FROM photos WHERE id IN (${placeholders})`).bind(...ids)
    ]);
    deleted += ids.length;
    if (driveFailed.size || expired.results.length < EXPIRY_BATCH_SIZE) break;
  }

  await env.DB.prepare(
    "DELETE FROM posts WHERE week_slug = ?1 AND id NOT IN (SELECT post_id FROM post_photos)"
  ).bind(STUDENT_POST_SLUG).run();
  if (deleted) console.log(JSON.stringify({ message: "Expired student photos deleted", deleted }));
  return { deleted };
}

// Adding to an older month than the family can already see would be deleted
// straight away by the replacement rule, so refuse it instead.
async function laterMonthRefusal(env, studentId, albumDate, nowText) {
  const newest = await env.DB.prepare(
    `SELECT MAX(p.post_date) AS newest
     FROM posts p
     WHERE p.week_slug = ?1 AND p.group_key = ?2
       AND EXISTS (
         SELECT 1 FROM post_photos pp
         JOIN photos ph ON ph.id = pp.photo_id
         WHERE pp.post_id = p.id AND ph.expires_at > ?3
       )`
  ).bind(STUDENT_POST_SLUG, studentGroupKey(studentId), nowText).first();
  if (newest?.newest && newest.newest > albumDate) {
    return json({ error: "This student already has photos for a later month. Add these to that month or choose the later month." }, 409);
  }
  return null;
}

async function ensureStudentAlbum(env, studentId, month, createdBy, nowText) {
  const postId = `student-${studentId}-${month}`;
  await env.DB.prepare(
    "INSERT OR IGNORE INTO posts (id, group_key, week_slug, post_date, title, body, activities, status, created_by, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, '', '', 'published', ?6, ?7, ?8)"
  ).bind(postId, studentGroupKey(studentId), STUDENT_POST_SLUG, `${month}-01`, month, createdBy, nowText, nowText).run();
  return postId;
}

async function nextSortOrder(env, postId) {
  const orderRow = await env.DB.prepare(
    "SELECT COALESCE(MAX(sort_order), -1) AS last_order FROM post_photos WHERE post_id = ?1"
  ).bind(postId).first();
  return Number(orderRow?.last_order ?? -1) + 1;
}

async function studentAlbumPost(env, studentId, month, createdBy, nowText) {
  const postId = await ensureStudentAlbum(env, studentId, month, createdBy, nowText);
  return { postId, sortOrder: await nextSortOrder(env, postId) };
}

// ---------- Student videos (Google Drive) ----------
//
// Videos are stored in a folder in the school's own Google Drive, not in R2.
// Drive converts every video so it plays on any phone, makes the thumbnail,
// and has no practical size limit. Each video is one `photos` row with
// media_type 'video', an empty r2_key, and drive_file_id set, so it follows
// exactly the same album, replacement, and expiry rules as a photo.
//
// The Drive connection is made once from /class-staff ("Connect Google
// Drive"). The refresh token is kept in the `settings` table, encrypted with
// a key derived from SESSION_SECRET, so rotating SESSION_SECRET means
// connecting again.
//
// Uploads go browser -> Worker -> Drive in VIDEO_CHUNK_BYTES pieces through a
// Drive resumable upload session, because one Worker request body is capped
// at 100 MB. The session URL travels back to the browser only inside a
// signed token, so the Worker forwards pieces to nowhere but Google.

let googleTokenCache = null;

function googleConfigured(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

function googleRedirectUri(url) {
  return `${url.origin}/api/staff/google/callback`;
}

async function getSetting(env, key) {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = ?1").bind(key).first();
  return row?.value || "";
}

function putSettingStatement(env, key, value) {
  return env.DB.prepare(
    "INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at"
  ).bind(key, value, new Date().toISOString());
}

async function settingsKey(env) {
  const material = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`settings-key:${env.SESSION_SECRET}`));
  return crypto.subtle.importKey("raw", material, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]);
}

async function encryptSetting(env, value) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await settingsKey(env), new TextEncoder().encode(value));
  return `${base64urlBytes(iv)}.${base64urlBytes(new Uint8Array(data))}`;
}

async function decryptSetting(env, value) {
  const [iv, data] = String(value || "").split(".");
  if (!iv || !data) return "";
  try {
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytesFromBase64url(iv) },
      await settingsKey(env),
      bytesFromBase64url(data)
    );
    return new TextDecoder().decode(plain);
  } catch {
    return "";
  }
}

function bytesFromBase64url(value) {
  const padded = value.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), character => character.charCodeAt(0));
}

// Signed, expiring tokens for the OAuth state and upload sessions. The purpose
// is part of the signed text, so one kind can never be replayed as another or
// as a session cookie.
async function signToken(env, purpose, payload) {
  const encoded = base64url(JSON.stringify(payload));
  return `${encoded}.${await hmac(env.SESSION_SECRET, `${purpose}:${encoded}`)}`;
}

async function verifyToken(env, purpose, value) {
  const [encoded, signature] = String(value || "").split(".");
  if (!encoded || !signature) return null;
  const expected = await hmac(env.SESSION_SECRET, `${purpose}:${encoded}`);
  if (!(await constantEqual(expected, signature))) return null;
  let payload = null;
  try {
    payload = JSON.parse(atobUrl(encoded));
  } catch {
    return null;
  }
  if (!payload || !(payload.exp > Math.floor(Date.now() / 1000))) return null;
  return payload;
}

async function googleConnection(env) {
  if (!googleConfigured(env)) return null;
  const [encryptedToken, folderId] = await Promise.all([
    getSetting(env, "google_refresh_token"),
    getSetting(env, "google_drive_folder_id")
  ]);
  const refreshToken = await decryptSetting(env, encryptedToken);
  if (!refreshToken || !folderId) return null;
  return { refreshToken, folderId };
}

function driveError(message, status = 502, extra = {}) {
  const error = new Error(message);
  error.status = status;
  Object.assign(error, extra);
  return error;
}

async function googleAccessToken(env, refreshToken) {
  if (googleTokenCache?.refreshToken === refreshToken && googleTokenCache.expiresAt > Date.now() + 60000) {
    return googleTokenCache.token;
  }
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      refresh_token: refreshToken,
      grant_type: "refresh_token"
    })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    console.error(JSON.stringify({ message: "Google token refresh failed", status: response.status, error: data.error || "" }));
    throw data.error === "invalid_grant"
      ? driveError("Google Drive needs to be connected again", 503, { videoSetupRequired: true })
      : driveError("Google Drive is not answering right now. Try again in a few minutes.");
  }
  googleTokenCache = {
    token: data.access_token,
    expiresAt: Date.now() + Number(data.expires_in || 3600) * 1000,
    refreshToken
  };
  return data.access_token;
}

async function requireDrive(env) {
  const connection = await googleConnection(env);
  if (!connection) throw driveError("Videos are not turned on yet", 503, { videoSetupRequired: true });
  return { ...connection, token: await googleAccessToken(env, connection.refreshToken) };
}

function driveFetch(drive, path, options = {}) {
  return fetch(`https://www.googleapis.com${path}`, {
    ...options,
    headers: { authorization: `Bearer ${drive.token}`, ...(options.headers || {}) }
  });
}

function validVideoUpload(type, filename) {
  return VIDEO_CONTENT_TYPES.has(type) || VIDEO_FILENAME_PATTERN.test(filename || "");
}

function videoContentType(type, filename) {
  if (VIDEO_CONTENT_TYPES.has(type)) return type;
  if (/\.mov$/i.test(filename)) return "video/quicktime";
  if (/\.webm$/i.test(filename)) return "video/webm";
  if (/\.3gp$/i.test(filename)) return "video/3gpp";
  if (/\.mpe?g$/i.test(filename)) return "video/mpeg";
  return "video/mp4";
}

function cleanVideoFilename(value) {
  return String(value || "")
    .split(/[\\/]/)
    .pop()
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, 120) || "video.mp4";
}

function validDriveSessionUri(value) {
  try {
    const uri = new URL(value);
    return uri.protocol === "https:" &&
      uri.hostname === "www.googleapis.com" &&
      uri.pathname === "/upload/drive/v3/files" &&
      uri.searchParams.get("uploadType") === "resumable" &&
      Boolean(uri.searchParams.get("upload_id"));
  } catch {
    return false;
  }
}

async function videoStatus(request, env) {
  requireSetup(env, ["DB"]);
  await requireSession(request, env, "staff");
  const configured = googleConfigured(env);
  const connected = configured && Boolean(await googleConnection(env).catch(() => null));
  return json({ configured, connected, maxBytes: MAX_VIDEO_BYTES, chunkBytes: VIDEO_CHUNK_BYTES });
}

async function googleConnect(request, env, url) {
  requireSetup(env, ["DB", "SESSION_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
  await requireSession(request, env, "staff");
  const state = await signToken(env, "google-state", {
    exp: Math.floor(Date.now() / 1000) + 900,
    nonce: crypto.randomUUID()
  });
  const auth = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  auth.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: googleRedirectUri(url),
    response_type: "code",
    scope: GOOGLE_DRIVE_SCOPE,
    access_type: "offline",
    prompt: "consent",
    state
  }).toString();
  return Response.redirect(auth.toString(), 302);
}

async function googleCallback(request, env, url) {
  requireSetup(env, ["DB", "SESSION_SECRET", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"]);
  await requireSession(request, env, "staff");
  const back = status => Response.redirect(`${url.origin}/class-staff?drive=${status}`, 302);
  if (url.searchParams.get("error")) return back("cancelled");
  const code = url.searchParams.get("code");
  if (!code || !(await verifyToken(env, "google-state", url.searchParams.get("state")))) return back("failed");

  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: googleRedirectUri(url),
      grant_type: "authorization_code"
    })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    console.error(JSON.stringify({ message: "Google connect failed", status: response.status, error: data.error || "" }));
    return back("failed");
  }
  const refreshToken = data.refresh_token || await decryptSetting(env, await getSetting(env, "google_refresh_token"));
  if (!refreshToken) return back("failed");
  const drive = { token: data.access_token };

  // Reuse the folder if this Google account can still see it; otherwise make a new one.
  let folderId = await getSetting(env, "google_drive_folder_id");
  if (folderId) {
    const existing = await driveFetch(drive, `/drive/v3/files/${encodeURIComponent(folderId)}?fields=id,trashed`);
    const folder = existing.ok ? await existing.json() : null;
    if (!folder || folder.trashed) folderId = "";
  }
  if (!folderId) {
    const created = await driveFetch(drive, "/drive/v3/files?fields=id", {
      method: "POST",
      headers: { "content-type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ name: DRIVE_FOLDER_NAME, mimeType: "application/vnd.google-apps.folder" })
    });
    const folder = created.ok ? await created.json() : null;
    if (!folder?.id) {
      console.error(JSON.stringify({ message: "Google Drive folder creation failed", status: created.status }));
      return back("failed");
    }
    folderId = folder.id;
  }

  await env.DB.batch([
    putSettingStatement(env, "google_refresh_token", await encryptSetting(env, refreshToken)),
    putSettingStatement(env, "google_drive_folder_id", folderId)
  ]);
  googleTokenCache = null;
  return back("connected");
}

async function startStudentVideo(request, env) {
  requireSetup(env, ["DB", "SESSION_SECRET"]);
  await requireSession(request, env, "staff");
  const body = await request.json().catch(() => ({}));
  const studentId = String(body.student || "").trim();
  const month = String(body.month || "").trim();
  const filename = cleanVideoFilename(body.filename);
  const type = String(body.type || "").trim();
  const size = Number(body.size);

  const student = studentId
    ? await env.DB.prepare("SELECT id FROM students WHERE id = ?1").bind(studentId).first()
    : null;
  if (!student) return json({ error: "Choose a student" }, 400);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return json({ error: "Choose the month" }, 400);
  if (!validVideoUpload(type, filename)) return json({ error: "Videos must be MP4, MOV, or WebM files" }, 400);
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_VIDEO_BYTES) {
    return json({ error: "Each video must be smaller than 2 GB" }, 400);
  }
  const refusal = await laterMonthRefusal(env, student.id, `${month}-01`, new Date().toISOString());
  if (refusal) return refusal;

  const drive = await requireDrive(env);
  const contentType = videoContentType(type, filename);
  const response = await driveFetch(drive, "/upload/drive/v3/files?uploadType=resumable&fields=id", {
    method: "POST",
    headers: {
      "content-type": "application/json; charset=UTF-8",
      "x-upload-content-type": contentType,
      "x-upload-content-length": String(size)
    },
    body: JSON.stringify({ name: `${month} ${filename}`, parents: [drive.folderId] })
  });
  const sessionUri = response.headers.get("location") || "";
  if (!response.ok || !validDriveSessionUri(sessionUri)) {
    console.error(JSON.stringify({ message: "Drive upload session failed", status: response.status }));
    throw driveError("Google Drive did not accept the video. Try again in a few minutes.");
  }
  const session = await signToken(env, "video-upload", {
    uri: sessionUri,
    student: student.id,
    month,
    size,
    filename,
    contentType,
    exp: Math.floor(Date.now() / 1000) + VIDEO_UPLOAD_HOURS * 3600
  });
  return json({ ok: true, session, chunkBytes: VIDEO_CHUNK_BYTES });
}

async function uploadStudentVideoChunk(request, env, url) {
  requireSetup(env, ["DB", "SESSION_SECRET"]);
  await requireSession(request, env, "staff");
  const upload = await verifyToken(env, "video-upload", request.headers.get("x-upload-session"));
  if (!upload || !validDriveSessionUri(upload.uri)) {
    return json({ error: "This upload has expired. Choose the video again." }, 410);
  }
  const offset = Number(url.searchParams.get("offset"));
  const bytes = new Uint8Array(await request.arrayBuffer());
  const end = offset + bytes.byteLength;
  const last = end === upload.size;
  if (
    !Number.isSafeInteger(offset) || offset < 0 || !bytes.byteLength || end > upload.size ||
    (!last && bytes.byteLength % (256 * 1024) !== 0)
  ) {
    return json({ error: "Upload piece is out of range" }, 400);
  }

  const response = await fetch(upload.uri, {
    method: "PUT",
    headers: { "content-range": `bytes ${offset}-${end - 1}/${upload.size}` },
    // Drive answers 308 "Resume Incomplete" for each piece; it is not a redirect.
    redirect: "manual",
    body: bytes
  });
  if (response.status === 308) {
    const range = response.headers.get("range") || "";
    const received = /bytes=0-(\d+)/.exec(range);
    return json({ ok: true, done: false, next: received ? Number(received[1]) + 1 : 0 });
  }
  if (response.ok) {
    const data = await response.json().catch(() => ({}));
    if (!data.id) throw driveError("Google Drive did not finish the video. Try again.");
    return json({ ok: true, done: true, fileId: data.id });
  }
  if (response.status === 404 || response.status === 410) {
    return json({ error: "This upload has expired. Choose the video again." }, 410);
  }
  console.error(JSON.stringify({ message: "Drive upload piece failed", status: response.status }));
  throw driveError("Part of the video did not upload. Try again.");
}

async function finishStudentVideo(request, env) {
  requireSetup(env, ["DB", "SESSION_SECRET"]);
  const session = await requireSession(request, env, "staff");
  const body = await request.json().catch(() => ({}));
  const upload = await verifyToken(env, "video-upload", body.session);
  if (!upload) return json({ error: "This upload has expired. Choose the video again." }, 410);
  const fileId = String(body.fileId || "").trim();
  if (!/^[A-Za-z0-9_-]{10,200}$/.test(fileId)) return json({ error: "Video not found" }, 400);

  const existing = await env.DB.prepare("SELECT id FROM photos WHERE drive_file_id = ?1").bind(fileId).first();
  if (existing) return json({ ok: true, added: 0, duplicate: true, month: upload.month });

  const drive = await requireDrive(env);
  const metadata = await driveFetch(drive, `/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,parents,size,trashed`);
  const file = metadata.ok ? await metadata.json() : null;
  if (!file || file.trashed || !(file.parents || []).includes(drive.folderId)) {
    return json({ error: "Video not found" }, 400);
  }

  const student = await env.DB.prepare("SELECT id FROM students WHERE id = ?1").bind(upload.student).first();
  const nowText = new Date().toISOString();
  const albumDate = `${upload.month}-01`;
  const refusal = student
    ? await laterMonthRefusal(env, student.id, albumDate, nowText)
    : json({ error: "Choose a student" }, 400);
  if (refusal) {
    await deleteDriveFilesLogged(env, [fileId], { reason: "video upload refused" });
    return refusal;
  }

  // The Drive player only works for files anyone with the link can view. The
  // link is only ever shown to the signed-in family, inside their own album.
  const permission = await driveFetch(drive, `/drive/v3/files/${encodeURIComponent(fileId)}/permissions?fields=id`, {
    method: "POST",
    headers: { "content-type": "application/json; charset=UTF-8" },
    body: JSON.stringify({ type: "anyone", role: "reader", allowFileDiscovery: false })
  });
  if (!permission.ok) {
    console.error(JSON.stringify({ message: "Drive share permission failed", status: permission.status }));
    throw driveError("Google Drive could not share the video. Try again.");
  }

  const createdBy = session.email || session.subject || "staff";
  const { postId, sortOrder } = await studentAlbumPost(env, student.id, upload.month, createdBy, nowText);
  const photoId = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + STUDENT_PHOTO_MAX_DAYS * 86400000).toISOString();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO photos (id, r2_key, thumbnail_r2_key, filename, content_type, size_bytes, uploaded_by, created_at, expires_at, media_type, drive_file_id)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`
    ).bind(photoId, "", null, upload.filename, upload.contentType, Number(file.size || upload.size), createdBy, nowText, expiresAt, "video", fileId),
    env.DB.prepare(
      "INSERT INTO post_photos (post_id, photo_id, sort_order) VALUES (?1, ?2, ?3)"
    ).bind(postId, photoId, sortOrder)
  ]);
  await expireStudentPhotosStatement(env, student.id, nowText, albumDate).run();
  return json({ ok: true, postId, added: 1, month: upload.month });
}

// Drive's thumbnail appears a little after upload, while Drive processes the
// video; until then a plain placeholder is shown and not cached for long.
async function videoThumbnail(env, fileId) {
  try {
    const drive = await requireDrive(env);
    const metadata = await driveFetch(drive, `/drive/v3/files/${encodeURIComponent(fileId)}?fields=thumbnailLink`);
    const link = metadata.ok ? (await metadata.json()).thumbnailLink : "";
    if (link) {
      const image = await fetch(link.replace(/=s\d+$/, "=s640"), { headers: { authorization: `Bearer ${drive.token}` } });
      if (image.ok) {
        return new Response(image.body, {
          headers: {
            "content-type": image.headers.get("content-type") || "image/jpeg",
            "cache-control": STUDENT_PHOTO_CACHE
          }
        });
      }
    }
  } catch (error) {
    console.error(JSON.stringify({
      message: "Video thumbnail failed",
      error: error instanceof Error ? error.message : String(error)
    }));
  }
  return new Response(VIDEO_PLACEHOLDER_SVG, {
    headers: { "content-type": "image/svg+xml", "cache-control": "private, max-age=120" }
  });
}

// Returns the ids that could not be deleted, so callers can keep their rows and retry.
async function deleteDriveFiles(env, fileIds) {
  if (!fileIds.length) return new Set();
  let drive;
  try {
    drive = await requireDrive(env);
  } catch {
    return new Set(fileIds);
  }
  const failed = new Set();
  for (const fileId of fileIds) {
    const response = await driveFetch(drive, `/drive/v3/files/${encodeURIComponent(fileId)}`, { method: "DELETE" })
      .catch(() => null);
    if (!response || (!response.ok && response.status !== 404)) failed.add(fileId);
  }
  return failed;
}

async function deleteDriveFilesLogged(env, fileIds, context) {
  const failed = await deleteDriveFiles(env, fileIds);
  if (failed.size) {
    console.error(JSON.stringify({ message: "Drive video cleanup failed", ...context, fileIds: [...failed] }));
  }
}

function cleanStudentName(value) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, 60);
}

function normalizeLoginId(value) {
  return String(value || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 40);
}

function normalizeStudentPassword(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 40);
}

function displayStudentPassword(password) {
  return `${password.slice(0, 4)}-${password.slice(4)}`;
}

// Passwords are generated here, never chosen by families, so a keyed hash is
// enough: without SESSION_SECRET a leaked database cannot be tested offline.
// Rotating SESSION_SECRET therefore invalidates every student password.
async function studentPasswordHash(env, salt, password) {
  return hmac(env.SESSION_SECRET, `student-password:${salt}:${password}`);
}

function randomFromAlphabet(alphabet, length) {
  const limit = 256 - (256 % alphabet.length);
  let output = "";
  while (output.length < length) {
    const bytes = crypto.getRandomValues(new Uint8Array(length * 2));
    for (const byte of bytes) {
      if (byte < limit && output.length < length) output += alphabet[byte % alphabet.length];
    }
  }
  return output;
}

function studentIdFromUrl(url) {
  return decodeURIComponent(url.pathname.replace("/api/staff/students/", "")).trim();
}

async function photosForPosts(env, postIds) {
  const placeholders = postIds.map((_, index) => `?${index + 1}`).join(",");
  const rows = await env.DB.prepare(
    `SELECT pp.post_id, ph.id, ph.filename
     FROM post_photos pp
     JOIN photos ph ON ph.id = pp.photo_id
     WHERE pp.post_id IN (${placeholders})
     ORDER BY pp.sort_order ASC`
  ).bind(...postIds).all();
  const map = new Map();
  rows.results.forEach(row => {
    if (!map.has(row.post_id)) map.set(row.post_id, []);
    map.get(row.post_id).push({
      id: row.id,
      url: `/api/photos/${row.id}`,
      thumbnailUrl: `/api/photos/${row.id}?variant=thumbnail`,
      filename: row.filename || "",
      alt: row.filename || "Luana photo"
    });
  });
  return map;
}

async function parentGroups(env, email) {
  if (!email) return parentPortalGroups(env);
  const rows = await env.DB.prepare(
    `SELECT DISTINCT c.group_key
     FROM parents p
     JOIN children c ON c.parent_id = p.id
     WHERE lower(p.email) = ?1 AND p.status = 'active'`
  ).bind(email).all();
  return rows.results.map(row => row.group_key);
}

function parentPortalGroups(env) {
  return String(env.PARENT_PORTAL_GROUPS || "summer-2026")
    .split(",")
    .map(group => group.trim())
    .filter(Boolean);
}

async function findParent(env, email) {
  return env.DB.prepare("SELECT id, email FROM parents WHERE lower(email) = ?1 AND status = 'active'").bind(email).first();
}

async function findStaff(env, email) {
  return env.DB.prepare("SELECT email FROM staff WHERE lower(email) = ?1 AND status = 'active'").bind(email).first();
}

async function sendEmail(env, to, subject, textBody) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      "authorization": `Bearer ${env.RESEND_API_KEY}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({
      from: env.LOGIN_FROM_EMAIL,
      to,
      subject,
      text: textBody
    })
  });
  if (!response.ok) {
    console.error("Resend send failed", response.status, await response.text());
    throw new Error("Email could not be sent");
  }
}

async function requireSession(request, env, role) {
  const session = await optionalSession(request, env, role);
  if (!session) throw authError();
  return session;
}

async function optionalSession(request, env, role) {
  const cookie = request.headers.get("cookie") || "";
  const match = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE_NAME}=([^;]+)`));
  if (!match) return null;
  let session = null;
  try {
    session = await verifySession(env, match[1]);
  } catch {
    return null;
  }
  if (!session || session.exp < Math.floor(Date.now() / 1000)) return null;
  if (role && session.role !== role) return null;
  return session;
}

function authError() {
  const error = new Error("Sign in required");
  error.status = 401;
  return error;
}

async function signSession(env, payload) {
  const encoded = base64url(JSON.stringify(payload));
  const signature = await hmac(env.SESSION_SECRET, encoded);
  return `${encoded}.${signature}`;
}

async function verifySession(env, value) {
  requireSetup(env, ["SESSION_SECRET"]);
  const [encoded, signature] = value.split(".");
  if (!encoded || !signature) return null;
  const expected = await hmac(env.SESSION_SECRET, encoded);
  if (!(await constantEqual(expected, signature))) return null;
  return JSON.parse(atobUrl(encoded));
}

async function hmac(secret, value) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const bytes = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value));
  return base64urlBytes(new Uint8Array(bytes));
}

async function sha256(value) {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return base64urlBytes(new Uint8Array(bytes));
}

async function constantEqual(left, right) {
  const encoder = new TextEncoder();
  const [leftHash, rightHash] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(left)),
    crypto.subtle.digest("SHA-256", encoder.encode(right))
  ]);
  if (typeof crypto.subtle.timingSafeEqual === "function") {
    return crypto.subtle.timingSafeEqual(leftHash, rightHash);
  }
  const leftBytes = new Uint8Array(leftHash);
  const rightBytes = new Uint8Array(rightHash);
  let diff = 0;
  for (let index = 0; index < leftBytes.length; index += 1) {
    diff |= leftBytes[index] ^ rightBytes[index];
  }
  return diff === 0;
}

function base64url(value) {
  return base64urlBytes(new TextEncoder().encode(value));
}

function atobUrl(value) {
  const padded = value.replaceAll("-", "+").replaceAll("_", "/").padEnd(Math.ceil(value.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return new TextDecoder().decode(bytes);
}

function base64urlBytes(bytes) {
  let binary = "";
  bytes.forEach(byte => { binary += String.fromCharCode(byte); });
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function requireSetup(env, bindings) {
  const missing = bindings.filter(binding => !env[binding]);
  if (missing.length) {
    const error = new Error(`Missing backend setup: ${missing.join(", ")}`);
    error.status = 503;
    error.setupRequired = true;
    throw error;
  }
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function badRequestError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

async function readJsonBody(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    throw badRequestError("Invalid JSON body");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw badRequestError("Invalid JSON body");
  }
  return body;
}

async function readFormBody(request) {
  try {
    return await request.formData();
  } catch {
    throw badRequestError("Invalid form upload");
  }
}

function safeDecodeSegment(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    throw badRequestError("Invalid request path");
  }
}

function cleanReturnTo(returnTo) {
  return returnTo === "/staff" ? "/staff" : "/parents";
}

function photoDownloadDisposition(filename, photoId) {
  const base = String(filename || "luana-photo")
    .split(/[\\/]/)
    .pop()
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\.[^.]+$/, "")
    .trim()
    .slice(0, 100) || "luana-photo";
  const safeId = String(photoId || "photo").replace(/[^a-zA-Z0-9_-]/g, "-");
  const unicodeName = `${base}.webp`;
  const encodedName = encodeURIComponent(unicodeName)
    .replaceAll("'", "%27")
    .replaceAll("(", "%28")
    .replaceAll(")", "%29");
  return `attachment; filename="luana-photo-${safeId}.webp"; filename*=UTF-8''${encodedName}`;
}

function postIdFromUrl(url) {
  return safeDecodeSegment(url.pathname.replace("/api/staff/posts/", "")).trim();
}

async function asset(request, env) {
  const today = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const path = new URL(request.url).pathname;
  if (today <= "2026-12-31" || !/^\/(?:index|afterschool|fees|gallery|events|kinder|newsletter|peekaboo|preschool|summer)?$/.test(path)) {
    return env.ASSETS.fetch(request);
  }

  // Don't reuse a pre-expiry HTML validator for the updated banner.
  const headers = new Headers(request.headers);
  headers.delete("If-None-Match");
  headers.delete("If-Modified-Since");
  const response = await env.ASSETS.fetch(new Request(request, { headers }));
  if (!response.ok || !response.headers.get("Content-Type")?.includes("text/html")) return response;
  const page = new Response(response.body, response);
  page.headers.delete("ETag");
  page.headers.delete("Last-Modified");
  return new HTMLRewriter()
    .on("[data-offer-until]", {
      element(el) {
        if (today > el.getAttribute("data-offer-until")) el.remove();
      }
    })
    .on("[data-offer-after]", {
      element(el) {
        if (today > el.getAttribute("data-offer-after")) el.removeAttribute("hidden");
      }
    })
    .transform(page);
}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      ...headers
    }
  });
}

function text(body, status = 200) {
  return new Response(body, {
    status,
    headers: {
      "content-type": "text/plain; charset=utf-8",
      "x-content-type-options": "nosniff"
    }
  });
}
