import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";

const publicPages = [
  "index.html",
  "afterschool.html",
  "events.html",
  "fees.html",
  "gallery.html",
  "kinder.html",
  "newsletter.html",
  "peekaboo.html",
  "preschool.html",
  "summer.html"
];

const privatePages = ["parents.html", "staff.html", "class-photos.html", "class-staff.html"];

async function source(path) {
  return readFile(new URL(`../${path}`, import.meta.url), "utf8");
}

test("every public header links to the Japanese Summer School page", async () => {
  for (const page of publicPages) {
    const html = await source(page);
    const navigation = html.match(/<ul class="nav-links">[\s\S]*?<\/ul>/)?.[0] || "";
    assert.match(
      navigation,
      /<a href="\/summer">サマースクール<\/a>/,
      `${page} is missing the Summer School navigation link`
    );
  }
});

test("program pages have only one fixed-header navigation element", async () => {
  for (const page of ["preschool.html", "kinder.html", "afterschool.html", "peekaboo.html"]) {
    const html = await source(page);
    assert.equal((html.match(/<nav(?:\s|>)/g) || []).length, 1, `${page} has a competing nav element`);
    assert.match(html, /role="navigation" aria-label="その他のクラス"/);
  }
});

test("program pages link directly to classes, FAQs and local access", async () => {
  for (const page of ["preschool.html", "kinder.html", "afterschool.html", "peekaboo.html"]) {
    const html = await source(page);
    assert.ok(html.includes('<a href="/#classes" class="back-btn">← クラス一覧</a>'));
    assert.ok(html.includes('id="program-faq-title"'));
    assert.ok(html.includes('href="/#access"'));
  }
  assert.doesNotMatch(await source("site.js"), /history\.back/);
});

test("static pages reach hostname redirects and preserve clean portal URLs", async () => {
  const config = JSON.parse(await source("wrangler.jsonc"));
  for (const target of [config, config.env.staging]) assert.equal(target.assets.run_worker_first, true);
  const { default: worker } = await import("../worker.js");
  const redirect = await worker.fetch(new Request("https://www.luanaenglishschool.jp/fees?q=1"), {});
  assert.equal(redirect.status, 301);
  assert.equal(redirect.headers.get("Location"), "https://luanaenglishschool.jp/fees?q=1");
  for (const page of privatePages) {
    const url = "https://luanaenglishschool.jp/" + page.replace(".html", "") + "?test=1";
    const response = await worker.fetch(new Request(url), {
      ASSETS: { fetch: request => new Response(request.url) }
    });
    assert.equal(await response.text(), url);
  }
});

test("site.js skips loading analytics on devices opted out with ?noga", async () => {
  const script = await source("site.js");
  const loader = script.slice(0, script.indexOf("googletagmanager.com/gtag/js"));
  assert.match(loader, /params\.has\('noga'\)/);
  assert.match(loader, /params\.has\('ga'\)/);
  assert.match(loader, /if \(optedOut\) return;/);
  assert.match(loader, /history\.replaceState/);
});

test("the new-first-grader entrance-fee offer expires on its own after 2026-12-31", async () => {
  const offers = {
    "afterschool.html": /<p class="grade-bridge-offer" data-offer-until="2026-12-31">[^<]*<strong>入会金 ¥20,000 → ¥10,000（半額）<\/strong><\/p>/,
    "kinder.html": /<p class="grade-bridge-offer" data-offer-until="2026-12-31">[^<]*<strong>入会金 ¥20,000 → ¥10,000（半額）<\/strong><\/p>/,
    "fees.html": /<p class="fee-hint" data-offer-until="2026-12-31">[^<]*入会金 ¥10,000（通常 ¥20,000）。<\/p>/,
    "index.html": /<span class="trial-offer" data-offer-until="2026-12-31">12月31日までのご入会で入会金半額<\/span>/
  };
  for (const [page, pattern] of Object.entries(offers)) {
    assert.match(await source(page), pattern, `${page} is missing the time-limited offer`);
  }

  const script = await source("site.js");
  assert.match(script, /querySelectorAll\('\[data-offer-until\]'\)/);
  assert.match(script, /todayJst > element\.dataset\.offerUntil\) element\.remove\(\)/);
  assert.match(script, /9 \* 60 \* 60 \* 1000/);
});

test("every public page offers the new-first-grader trial in its banner", async () => {
  for (const page of publicPages) {
    const html = await source(page);
    const banner = html.match(/<div id="seasonal-banner"[\s\S]*?<\/div>/)?.[0];
    assert.ok(banner, `${page} is missing the trial banner`);
    assert.match(banner, /2027年度 新1年生さん<span data-offer-until="2026-12-31">：12月31日までのご入会で入会金半額！無料体験受付中<\/span>/);
    // Once the offer lapses the banner must fall back to the plain trial message.
    assert.match(banner, /<span data-offer-after="2026-12-31" hidden>は、今から小学生クラスを体験できます。<\/span>/);
    assert.match(banner, /href="https:\/\/docs\.google\.com\/forms\/d\/e\/1FAIpQLScbYpdpnxH9C1RSn5QA94qcV8lMzo5htOqTmN7sIeFo_J1f8A\/viewform\?usp=dialog"/);
    assert.doesNotMatch(banner, /秋の入会受付中/);
  }
});

test("the Summer School page remains canonical and indexed", async () => {
  const html = await source("summer.html");
  assert.match(html, /<link rel="canonical" href="https:\/\/luanaenglishschool\.jp\/summer">/);
  assert.doesNotMatch(html, /<meta name="robots" content="noindex/);
  assert.doesNotMatch(html, /"@type": "Event"/);

  const sitemap = await source("sitemap.xml");
  assert.match(sitemap, /<loc>https:\/\/luanaenglishschool\.jp\/summer<\/loc>/);
});

test("the events page is reachable everywhere and shows only real photos", async () => {
  for (const page of publicPages) {
    const html = await source(page);
    const navigation = html.match(/<ul class="nav-links">[\s\S]*?<\/ul>/)?.[0] || "";
    assert.match(navigation, /<a href="\/events">イベント<\/a>/, `${page} is missing the Events navigation link`);
    const footer = html.match(/<footer[\s\S]*?<\/footer>/)[0];
    assert.match(footer, /<a href="\/events">イベント<\/a>/, `${page} footer is missing the Events link`);
  }

  const html = await source("events.html");
  // These are members-only class events, not public ones a searcher could attend.
  assert.doesNotMatch(html, /"@type": "Event"/);

  // Every past-event card jumps to a section that exists on the page.
  for (const [, id] of html.matchAll(/<a class="event-card" href="#([^"]+)"/g)) {
    assert.match(html, new RegExp(`<section class="event-section" id="${id}"`), `card links to missing #${id}`);
  }

  // Every photo size the page requests must exist, or the grid shows broken tiles.
  const photos = new Set(html.match(/photos\/[^"\s]+\.(?:webp|jpg)/g));
  assert.ok(photos.size > 0);
  for (const path of photos) {
    await stat(new URL(`../${path}`, import.meta.url));
  }
});

test("program pages show a breadcrumb whose labels match their BreadcrumbList", async () => {
  for (const page of ["preschool.html", "kinder.html", "afterschool.html", "peekaboo.html"]) {
    const html = await source(page);

    // A second <nav> would trip the single-fixed-header rule, so the breadcrumb
    // uses role="navigation" the way the other secondary navigation blocks do.
    const trail = html.match(/<div class="breadcrumb"[\s\S]*?<\/div>/)?.[0];
    assert.ok(trail, `${page} is missing the visible breadcrumb`);
    assert.match(trail, /role="navigation" aria-label="パンくずリスト"/);
    assert.match(trail, /<li><a href="\/">ホーム<\/a><\/li>/);
    assert.match(trail, /aria-current="page"/);
    assert.match(html, /\.breadcrumb li \+ li::before \{ content: "\\203A";/);

    const graph = JSON.parse(
      html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]
    )["@graph"];
    const crumbs = graph.find(node => node["@type"] === "BreadcrumbList").itemListElement;
    assert.equal(crumbs[0].name, "ホーム");

    // Google expects the structured data to describe what the visitor can see.
    const visible = trail.match(/aria-current="page">([^<]+)</)[1];
    assert.equal(
      visible,
      crumbs[1].name,
      `${page} breadcrumb text "${visible}" does not match its BreadcrumbList name "${crumbs[1].name}"`
    );
  }
});

test("the 2027 new-first-grader flyer is the newest listed material", async () => {
  const html = await source("newsletter.html");
  const flyer = await readFile(new URL("../pdfs/flyers/shinichinensei-2027.pdf", import.meta.url));

  assert.equal(flyer.subarray(0, 4).toString(), "%PDF");
  assert.match(html, /href="pdfs\/flyers\/shinichinensei-2027\.pdf"/);
  assert.match(html, /<img src="pdfs\/flyers\/shinichinensei-2027\.webp"/);
  assert.match(html, /2027年度 新1年生 無料体験レッスン/);

  // Scope to the flyer section: the newsletter section above it also uses .pdf-grid.
  const flyerSection = html.match(
    /<section class="archive-section" aria-labelledby="flyer-heading">[\s\S]*?<\/section>/
  )[0];
  assert.ok(
    flyerSection.indexOf("shinichinensei-2027") < flyerSection.indexOf("summerschool2026"),
    "the 2027 flyer must be listed ahead of the older flyers"
  );
  assert.doesNotMatch(
    flyerSection.slice(flyerSection.indexOf("summerschool2026")),
    /new-badge/,
    "the badge moved to the 2027 flyer, so no later flyer may still carry it"
  );
});

test("the 2027 new-first-grader trial reaches parents of current 年長 children", async () => {
  const form = "1FAIpQLScbYpdpnxH9C1RSn5QA94qcV8lMzo5htOqTmN7sIeFo_J1f8A";

  // The kinder page is where that audience already is; afterschool corrects the
  // impression that the class is only for children already in elementary school.
  for (const [page, event] of [
    ["kinder.html", "trial_lesson_shinichinensei_kinder"],
    ["afterschool.html", "trial_lesson_shinichinensei_afterschool"]
  ]) {
    const html = await source(page);
    const callout = html.match(/<section class="grade-bridge"[\s\S]*?<\/section>/)?.[0];
    assert.ok(callout, `${page} is missing the new-first-grader callout`);
    assert.ok(callout.includes(form), `${page} callout must link the 新1年生 form`);
    assert.match(callout, new RegExp(`gtag\\('event','${event}'\\)`));
    assert.match(callout, /target="_blank" rel="noopener noreferrer"/);
  }

  // Without a hub entry, a parent of a 年長 child picks 幼稚園児クラス and never
  // finds this form.
  const index = await source("index.html");
  const hub = index.match(/<div class="trial-actions">[\s\S]*?<\/div>/)[0];
  assert.ok(hub.includes(form), "the #trial hub must offer the 新1年生 form");
  assert.match(hub, /gtag\('event','trial_lesson_shinichinensei'\)/);
  assert.equal((hub.match(/class="trial-action(?: [^"]*)?"/g) || []).length, 5);
});

test("every public page ends in a footer that reaches the flyers", async () => {
  for (const page of publicPages) {
    const html = await source(page);
    const footer = html.match(/<footer[\s\S]*?<\/footer>/)?.[0];
    assert.ok(footer, `${page} has no footer, so it is a dead end`);
    assert.match(footer, /href="\/newsletter"/, `${page} footer must reach the flyers`);
    assert.match(footer, /href="\/preschool"/, `${page} footer must link the program pages`);
    assert.match(footer, /href="\/kinder"/);
    assert.match(footer, /href="\/afterschool"/);
    assert.match(footer, /role="navigation" aria-label="フッターナビゲーション"/);
  }

  // Footer CSS is inline, not in site.css: that stylesheet is served with a
  // one-hour cache, so a returning visitor would render an unstyled footer
  // until their cached copy expired.
  const styles = await source("site.css");
  assert.doesNotMatch(styles, /\.site-footer/, "footer CSS must not live in the cached stylesheet");

  for (const page of publicPages.filter(p => p !== "index.html")) {
    const html = await source(page);
    assert.match(html, /\.site-footer \{/, `${page} must style its own footer inline`);
    assert.match(html, /\.site-footer a \{ color: #5BC8F5/);
  }
});

test("flyers sit above the newsletter archive and are linked from the callouts", async () => {
  const html = await source("newsletter.html");
  assert.ok(
    html.indexOf('id="flyer-heading"') < html.indexOf('id="newsletter-heading"'),
    "flyers serve prospective parents and must come before the back-issue archive"
  );

  for (const page of ["kinder.html", "afterschool.html"]) {
    const callout = (await source(page)).match(/<section class="grade-bridge"[\s\S]*?<\/section>/)[0];
    assert.match(callout, /href="\/pdfs\/flyers\/shinichinensei-2027\.pdf"/, `${page} callout must offer the flyer`);
  }
});

test("the sitemap lists every public page and no private one", async () => {
  const sitemap = await source("sitemap.xml");
  const listed = [...sitemap.matchAll(/<loc>https:\/\/luanaenglishschool\.jp\/([^<]*)<\/loc>/g)]
    .map(match => match[1] || "index");

  for (const page of publicPages) {
    const slug = page.replace(".html", "");
    assert.ok(listed.includes(slug), `${page} is missing from the sitemap`);
  }
  for (const page of privatePages) {
    const slug = page.replace(".html", "");
    assert.ok(!listed.includes(slug), `${slug} must never be listed in the sitemap`);
  }

  // A lastmod that predates the page invites Google to skip the recrawl.
  for (const [, date] of sitemap.matchAll(/<lastmod>([^<]*)<\/lastmod>/g)) {
    assert.match(date, /^\d{4}-\d{2}-\d{2}$/, `malformed lastmod: ${date}`);
    assert.ok(new Date(date) <= new Date(), `lastmod ${date} is in the future`);
  }
});

test("Peekaboo offers its own trial form everywhere its siblings do", async () => {
  const form = "1FAIpQLSc5qZmrrRXGVBSfMolVnXwwHd0w2XI0v7UeuQpOlFSLprYEBg";
  const page = await source("peekaboo.html");

  // Hero, closing CTA and the mobile sticky bar, matching the other program pages.
  for (const event of [
    "trial_lesson_peekaboo_hero",
    "trial_lesson_peekaboo",
    "trial_lesson_peekaboo_sticky"
  ]) {
    assert.match(page, new RegExp(`gtag\\('event','${event}'\\)`), `peekaboo.html is missing ${event}`);
  }
  assert.equal((page.match(new RegExp(form, "g")) || []).length, 3);

  // LINE stays a parallel route rather than being replaced by the form.
  assert.match(page, /https:\/\/lin\.ee\/SOqP6Vz/);

  const index = await source("index.html");
  assert.ok(index.includes(form), "the homepage must offer the Peekaboo form");
  const hub = index.match(/<div class="trial-actions">[\s\S]*?<\/div>/)[0];
  assert.ok(hub.includes(form), "the #trial hub must list Peekaboo");
});

test("portal pages remain excluded from search engines", async () => {
  for (const page of privatePages) {
    const html = await source(page);
    assert.match(
      html,
      /<meta name="robots" content="noindex,nofollow">/,
      `${page} must remain noindex,nofollow`
    );
  }
});

test("the parent landing page clearly uses Japanese access-code wording", async () => {
  const html = await source("parents.html");
  assert.match(html, /<h1>サマースクール<br>ご家族専用ページ<\/h1>/);
  assert.match(html, /<h2>アクセスコードを入力<\/h2>/);
  assert.match(html, /ご家族や祖父母の方とも共有していただけます。/);
  assert.doesNotMatch(html, />\s*Week code\s*</);
});

test("the parent portal gently links to regular programs without changing portal separation", async () => {
  const parents = await source("parents.html");
  const portal = await source("portal.js");
  const staff = await source("staff.html");
  assert.match(parents, /id="main-site-invitation"/);
  assert.match(parents, /夏の思い出の、その先も。/);
  assert.match(parents, /Luanaでは通常クラスも開講しています。/);
  assert.match(parents, /href="\/" target="_blank" rel="noopener"/);
  assert.match(parents, /luanaenglishschool\.jp/);
  assert.doesNotMatch(parents, /通常クラスを見る/);
  assert.doesNotMatch(parents, /id="main-site-invitation"[^>]*hidden/);
  assert.doesNotMatch(portal, /main-site-invitation"\)\.hidden/);
  assert.doesNotMatch(staff, /夏の思い出の、その先も。/);
});

test("parent weekly themes match the English Summer School campaign", async () => {
  const portal = await source("portal.js");
  for (const [dates, theme] of [
    ["7/27 – 7/31", "Festivals of the World"],
    ["8/3 – 8/7", "Ocean Explorers"],
    ["8/17 – 8/21", "Adventure Survival"]
  ]) {
    assert.ok(portal.includes(dates), `Parent portal is missing ${dates}`);
    assert.ok(portal.includes(theme), `Parent portal is missing ${theme}`);
  }
});

test("daily photo collections keep parent navigation and a simple staff upload flow", async () => {
  const parents = await source("parents.html");
  const staff = await source("staff.html");
  const portal = await source("portal.js");
  assert.match(parents, /id="day-tabs"/);
  assert.match(staff, /id="staff-day-tabs"/);
  assert.match(staff, />Add photos</);
  assert.match(staff, /id="staff-day-select"/);
  assert.match(staff, /name="photos"[^>]*required/);
  assert.match(staff, />Upload photos</);
  assert.match(staff, /id="upload-progress-bar"/);
  assert.match(staff, /id="upload-progress-label"/);
  assert.match(staff, /id="upload-retry"/);
  assert.match(staff, /id="upload-cancel"/);
  assert.match(staff, /id="album-select-all"/);
  assert.doesNotMatch(staff, /name="title"/);
  assert.doesNotMatch(staff, /name="body"/);
  assert.doesNotMatch(staff, /name="activities"/);
  assert.match(portal, /写真をすべて見る/);
  assert.match(portal, /IntersectionObserver/);
  assert.match(portal, /touchstart/);
  assert.match(portal, /touchend/);
  assert.match(portal, /ALBUM_BATCH_SIZE/);
  assert.match(portal, /Uploading \$\{processed\} of \$\{items\.length\}/);
  assert.match(portal, /form\.set\("upload_id", uploadId\)/);
  assert.match(portal, /Math\.round\(\(processed \/ items\.length\) \* 100\)/);
  assert.match(portal, /navigator\.wakeLock\.request\("screen"\)/);
  assert.match(portal, /validUploadPhoto/);
  assert.match(portal, /retainedUploadItems/);
  assert.match(portal, /failed\[0\]\?\.error\?\.message/);
  assert.match(portal, /UPLOAD_QUEUE_CONCURRENCY = 1/);
  assert.match(portal, /Promise\.all\(Array\.from/);
  assert.match(portal, /files\.slice\(0, 4\)/);
  assert.match(portal, /Add more photos/);
  assert.match(portal, /Delete photos/);
  assert.match(portal, /deleteSelectedPhotos/);
  assert.match(portal, /new Set\(lightboxPhotos\.map/);
  assert.match(portal, /createStoredZip/);
  assert.match(portal, /luana-album-photos\.zip/);
  assert.match(portal, /photos for one ZIP/);
  assert.match(portal, /link\.href = objectUrl/);
  // Summer staff still open straight into delete selection; only the student
  // portal passes browseFirst so videos and photos can be viewed first.
  assert.match(portal, /albumActionMode === "delete" && !options\.browseFirst\) setAlbumSelectionMode\(true\)/);
  assert.match(portal, /openGallery\(post\.photos, null, \{ action: "delete", onChanged: loadStaffPosts \}\)/);
  assert.match(portal, /daily-photo-manage-card/);
  assert.doesNotMatch(portal, /class="daily-photo-cover"/);
  assert.match(portal, /isParentPresentation/);
  assert.match(portal, /renderDailyCollections/);
  assert.match(portal, /groupPostsByDate/);
});

test("parent photo albums include persistent privacy guidance", async () => {
  const parents = await source("parents.html");
  const styles = await source("portal.css");
  assert.match(parents, /写真・動画のお取り扱いについて/);
  assert.match(parents, /SNSなどへの投稿・共有の際は、プライバシーに十分ご配慮ください/);
  assert.match(parents, /lightbox-privacy-note/);
  assert.match(styles, /\.photo-privacy-notice/);
});

test("photo viewer offers a mobile-friendly authenticated save action", async () => {
  const parents = await source("parents.html");
  const portal = await source("portal.js");
  const worker = await source("worker.js");
  const styles = await source("portal.css");
  assert.match(parents, /id="photo-download"[^>]+download[^>]*>写真を保存/);
  assert.match(portal, /download=1/);
  assert.match(worker, /content-disposition/);
  assert.match(worker, /photoDownloadDisposition/);
  assert.match(styles, /\.photo-download/);
});

test("album browser supports selecting and sharing up to ten photos", async () => {
  const parents = await source("parents.html");
  const portal = await source("portal.js");
  const worker = await source("worker.js");
  assert.match(parents, /写真をまとめて保存/);
  assert.match(parents, /選んだ写真を保存/);
  assert.match(portal, /画像を保存/);
  assert.match(portal, /MAX_SELECTED_PHOTOS = 10/);
  assert.match(portal, /navigator\.share/);
  assert.match(portal, /navigator\.canShare/);
  assert.match(portal, /URL\.createObjectURL/);
  assert.match(portal, /Downloads started/);
  assert.match(portal, /share=1/);
  assert.match(worker, /shareRequested/);
});

test("parent access codes remain visible while being entered", async () => {
  const parents = await source("parents.html");
  const worker = await source("worker.js");
  const accessCodeFields = parents.match(/<input name="password"[^>]+>/g) || [];
  assert.equal(accessCodeFields.length, 2);
  for (const field of accessCodeFields) {
    assert.match(field, /type="text"/);
    assert.match(field, /autocomplete="one-time-code"/);
    assert.doesNotMatch(field, /type="password"/);
  }

});

test("each summer week has a distinct lightweight collection theme", async () => {
  const portal = await source("portal.js");
  const styles = await source("portal.css");
  for (const day of [
    'date: "2026-07-27", title: "Thailand — Songkran"',
    'date: "2026-07-28", title: "Brazil — Carnival"',
    'date: "2026-07-29", title: "India — Holi"',
    'date: "2026-07-30", title: "Japan — Matsuri"'
  ]) {
    assert.ok(portal.includes(day), `Week 1 schedule is missing ${day}`);
  }
  for (const theme of ["festivals", "ocean", "adventure"]) {
    assert.match(portal, new RegExp(`theme: "${theme}"`));
    assert.match(styles, new RegExp(`data-week-theme="${theme}"`));
  }
  for (const motif of [
    "Carnival",
    "Holi",
    "Songkran",
    "Matsuri",
    "Field Trip: teamLab",
    "Ocean Life",
    "Coral Reef",
    "Tides & Waves",
    "Conservation & Climate",
    "Field Trip: Enoshima Aquarium",
    "Survival Priorities",
    "Preparation & Teamwork",
    "Navigation",
    "Resource Management",
    "Field Trip: Hug-Hug & Westrock Bouldering"
  ]) {
    assert.ok(portal.includes(motif), `Parent portal is missing the ${motif} motif`);
  }
});

test("private implementation files cannot become static assets", async () => {
  const ignored = new Set(
    (await source(".assetsignore"))
      .split(/\r?\n/)
      .map(line => line.trim())
      .filter(Boolean)
  );

  for (const path of [
    ".git",
    ".github",
    ".wrangler",
    ".claude",
    "**/blurred",
    "docs",
    "migrations",
    "scripts",
    "tests",
    "worker.js",
    "wrangler.jsonc"
  ]) {
    assert.ok(ignored.has(path), `${path} must be listed in .assetsignore`);
  }
});

test("album browser back navigation preserves state, keeps Japanese copy, and retries failed shares", async () => {
  const portal = await source("portal.js");
  assert.match(portal, /viewerBack\?\.addEventListener\("click", \(\) => showAlbumBrowser\(false\)\)/);
  assert.match(portal, /parentView \? "選んだ写真を保存" : "Save selected photos"/);
  assert.match(portal, /shareFilePromises\.delete\(index\)/);

  const gallery = await source("gallery.html");
  assert.doesNotMatch(gallery, /<img class="lb-img" id="lb-img" src=""/);
});

test("Worker configuration keeps required bindings and secrets", async () => {
  const config = JSON.parse(await source("wrangler.jsonc"));
  assert.equal(config.assets.binding, "ASSETS");
  assert.equal(config.d1_databases?.[0]?.binding, "DB");
  assert.equal(config.r2_buckets?.[0]?.binding, "PHOTOS");

  const requiredSecrets = new Set(config.secrets?.required || []);
  for (const secret of [
    "SESSION_SECRET",
    "STAFF_PORTAL_PASSWORD",
    "SUMMER_WEEK_1_CODE",
    "SUMMER_WEEK_2_CODE",
    "SUMMER_WEEK_3_CODE"
  ]) {
    assert.ok(requiredSecrets.has(secret), `${secret} must remain required`);
  }
});

test("the staging environment cannot take over the production custom domains", async () => {
  const config = JSON.parse(await source("wrangler.jsonc"));
  const staging = config.env?.staging;

  assert.ok(staging, "env.staging must exist");
  assert.deepEqual(
    staging.routes,
    [],
    "env.staging must declare an empty routes array; otherwise it inherits the " +
      "top-level custom domains and a staging deploy reassigns luanaenglishschool.jp " +
      "to the staging Worker, pointing the live site at the staging D1 and R2"
  );
  assert.equal(
    staging.workers_dev,
    true,
    "env.staging serves no custom domain, so it needs workers_dev for a reachable URL"
  );
  assert.equal(staging.d1_databases?.[0]?.database_name, "luana_parent_portal_staging");
  assert.equal(staging.r2_buckets?.[0]?.bucket_name, "luana-parent-photos-staging");
});

test("homepage exposes local business and website identity to search engines", async () => {
  const html = await source("index.html");
  assert.match(html, /"@type": \["EducationalOrganization", "LocalBusiness"\]/);
  assert.match(html, /"@type": "WebSite"/);
  assert.match(html, /"@id": "https:\/\/luanaenglishschool\.jp\/#school"/);
  assert.match(html, /https:\/\/www\.instagram\.com\/luana\.english\.school\//);
  assert.doesNotMatch(html, /<meta name="keywords"/);
});

test("Worker permanently redirects the www hostname to the canonical domain", async () => {
  const worker = await source("worker.js");
  assert.match(worker, /url\.hostname === "www\.luanaenglishschool\.jp"/);
  assert.match(worker, /url\.hostname = "luanaenglishschool\.jp"/);
  assert.match(worker, /Response\.redirect\(url\.toString\(\), 301\)/);
});

test("the Summer School page presents summer as an extension of year-round learning", async () => {
  const html = await source("summer.html");
  const yearRoundPosition = html.indexOf('id="year-round"');
  const summerStoryPosition = html.indexOf('id="summer-story"');

  assert.ok(yearRoundPosition > -1, "summer.html is missing the year-round bridge");
  assert.ok(summerStoryPosition > yearRoundPosition, "year-round programs must appear before the summer retrospective");
  assert.match(html, /href="#year-round">通常クラスを見る<\/a>/);
  assert.match(html, /href="\/preschool"/);
  assert.match(html, /href="\/kinder"/);
  assert.match(html, /href="\/afterschool"/);
  // The hero only notes that 2026 has ended; the year-round section carries the "regular classes are the core" message.
  assert.match(html, /毎日の学びがLuanaの中心です/);
  assert.match(html, /class="mobile-signup-bar"[^>]*>[\s\S]*?href="\/#trial"[^>]*>通常クラスを体験する<\/a>/);
  assert.equal((html.match(/class="story-photo(?: featured| wide)?"/g) || []).length, 18);
  assert.match(html, /nav\{position:fixed;z-index:190/);
  assert.match(html, /\.nav-links\{display:flex;align-items:center/);
  assert.match(html, /\.hamburger\{display:none;position:absolute/);
});

test("the Summer School page presents four accessible, click-to-play recap videos", async () => {
  const html = await source("summer.html");
  const videos = html.match(/<video[\s\S]*?<\/video>/g) || [];
  assert.equal(videos.length, 4);

  for (const name of [
    "week-1-songkran",
    "week-2-oceans",
    "week-3-adventure",
    "week-3-bouldering"
  ]) {
    const video = videos.find(block => block.includes(`${name}.mp4`));
    assert.ok(video, `Summer page is missing ${name}`);
    assert.match(video, / controls/);
    assert.match(video, / playsinline/);
    assert.match(video, / preload="metadata"/);
    assert.match(video, new RegExp(`poster="videos/summer-2026/${name}-poster\\.webp"`));
    assert.match(video, / aria-label="[^"]+"/);
    assert.doesNotMatch(video, / autoplay/);

    for (const extension of ["mp4", "webp"]) {
      const suffix = extension === "mp4" ? "" : "-poster";
      const asset = new URL(`../videos/summer-2026/${name}${suffix}.${extension}`, import.meta.url);
      assert.ok((await stat(asset)).size > 0, `${name} ${extension} asset is empty`);
    }
  }
});

test("the December newsletters are the latest downloadable issues", async () => {
  const html = await source("newsletter.html");
  for (const issue of ["2026-12", "2026-12-prek"]) {
    const issuePdf = await readFile(new URL(`../pdfs/newsletters/${issue}.pdf`, import.meta.url));
    const issuePreview = await readFile(new URL(`../pdfs/newsletters/${issue}.webp`, import.meta.url));
    assert.match(html, new RegExp(`href="pdfs/newsletters/${issue}\\.pdf"`));
    assert.match(html, new RegExp(`src="pdfs/newsletters/${issue}\\.webp"`));
    assert.equal(issuePdf.subarray(0, 4).toString(), "%PDF");
    assert.equal(issuePreview.subarray(0, 4).toString(), "RIFF");
  }
  assert.match(html, /December 2026 · Pre-K/);
  assert.ok(html.indexOf("December 2026") < html.indexOf("October 2026"));
  const octoberPdf = await readFile(new URL("../pdfs/newsletters/2026-10.pdf", import.meta.url));
  const octoberPreview = await readFile(new URL("../pdfs/newsletters/2026-10.webp", import.meta.url));
  const prekPdf = await readFile(new URL("../pdfs/newsletters/2026-09-prek.pdf", import.meta.url));
  const prekPreview = await readFile(new URL("../pdfs/newsletters/2026-09-prek.webp", import.meta.url));
  const pdf = await readFile(new URL("../pdfs/newsletters/2026-09.pdf", import.meta.url));
  const preview = await readFile(new URL("../pdfs/newsletters/2026-09.webp", import.meta.url));
  assert.match(html, /href="pdfs\/newsletters\/2026-10\.pdf"/);
  assert.match(html, /src="pdfs\/newsletters\/2026-10\.webp"/);
  assert.match(html, /October 2026/);
  assert.match(html, /href="pdfs\/newsletters\/2026-09-prek\.pdf"/);
  assert.match(html, /src="pdfs\/newsletters\/2026-09-prek\.webp"/);
  assert.match(html, /September 2026 · Pre-K/);
  assert.match(html, /href="pdfs\/newsletters\/2026-09\.pdf"/);
  assert.match(html, /src="pdfs\/newsletters\/2026-09\.webp"/);
  assert.match(html, /September 2026/);
  assert.ok(html.indexOf("October 2026") < html.indexOf("September 2026"));
  assert.ok(html.indexOf("September 2026") < html.indexOf("August 2026"));
  // One on the 新1年生 flyer, two on the December issues.
  assert.equal((html.match(/class="new-badge">NEW/g) || []).length, 3);
  assert.equal(octoberPdf.subarray(0, 4).toString(), "%PDF");
  assert.equal(octoberPreview.subarray(0, 4).toString(), "RIFF");
  assert.equal(prekPdf.subarray(0, 4).toString(), "%PDF");
  assert.equal(prekPreview.subarray(0, 4).toString(), "RIFF");
  assert.equal(pdf.subarray(0, 4).toString(), "%PDF");
  assert.equal(preview.subarray(0, 4).toString(), "RIFF");
});

test("the parent portal explains availability and photo saving without flashing the login form", async () => {
  const parents = await source("parents.html");
  const portal = await source("portal.js");
  const styles = await source("portal.css");
  assert.match(parents, /id="parent-session-check" role="status"/);
  assert.match(parents, /id="parent-login" hidden/);
  assert.match(parents, /2026年10月31日まで/);
  assert.match(parents, /写真をまとめて保存/);
  assert.match(parents, /1回につき10枚まで/);
  assert.match(portal, /sessionCheck\.hidden = true/);
  assert.match(styles, /\.portal-availability-notice/);
  assert.match(styles, /\.portal-download-guide/);
});

test("production request failures are logged without exposing request data", async () => {
  const worker = await source("worker.js");
  assert.match(worker, /console\.error\("Request failed"/);
  assert.match(worker, /pathname: url\.pathname/);
});

test("the hero carousel opens on a random slide without losing its preload", async () => {
  const index = await source("index.html");
  const site = await source("site.js");
  const carousel = index.match(/<div class="hero-photo" data-hero-carousel[\s\S]*?<div class="hero-captions">/)[0];

  // The head script preloads whichever slide it picks, so its list has to be
  // the slide order exactly -- a drift would preload an image we never show.
  const rendered = [...carousel.matchAll(/src="home-assets-v20260918\/480\/([^"]+)"/g)].map(m => m[1]);
  const declared = [...index.match(/var slides = \[([\s\S]*?)\];/)[1].matchAll(/"([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(declared, rendered, "the head script list must match the rendered slides");
  assert.equal(rendered.length, 4);

  // Pick a slide, publish the pick, and preload it at high priority.
  assert.match(index, /Math\.floor\(Math\.random\(\) \* slides\.length\)/);
  assert.match(index, /setAttribute\("data-hero-start", start\)/);
  assert.match(index, /link\.setAttribute\("fetchpriority", "high"\)/);

  // Visitors without JavaScript still get the first slide preloaded.
  assert.match(index, /<noscript><link rel="preload" as="image" href="home-assets-v20260918\/480\/peekaboo\/peekaboo-class\.webp"/);

  // site.js must honour the pick, and bounds-check it rather than trust it.
  assert.match(site, /document\.documentElement\.dataset\.heroStart/);
  assert.match(site, /startIndex >= 0 && startIndex < slides\.length/);

  // Cached JS against fresh HTML would strand the pick, so the buster must move.
  assert.notEqual(index.match(/site\.js\?v=([\w-]+)/)[1], "20260911-carousel-random");
});

test("every possible opening photo is promoted before the carousel starts", async () => {
  const html = await source("index.html");
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(match => match[1]);
  const head = scripts.find(script => script.includes("var slides = ["));
  const opening = scripts.find(script => script.includes("var carousel = document.querySelector"));
  for (let selected = 0; selected < 4; selected++) {
    const makeElement = () => ({
      attributes: {},
      classList: { toggle(name, active) { this[name] = active; } },
      setAttribute(name, value) { this.attributes[name] = value; }
    });
    const images = Array.from({ length: 4 }, () => ({ ...makeElement(), loading: "lazy" }));
    const slides = images.map(image => ({ ...makeElement(), querySelector: () => image }));
    const captions = images.map(makeElement);
    const dots = images.map(makeElement);
    let preload;
    const document = {
      documentElement: { dataset: {}, setAttribute(name, value) { this.dataset.heroStart = String(value); } },
      createElement: makeElement,
      head: { appendChild(link) { preload = link; } },
      querySelector: () => ({ querySelectorAll: selector => ({
        "[data-hero-slide]": slides,
        "[data-hero-caption]": captions,
        "[data-hero-dot]": dots
      })[selector] })
    };
    runInNewContext(head, { document, Math: { floor: Math.floor, random: () => (selected + 0.1) / 4 } });
    runInNewContext(opening, { document });
    const sourceImages = [...html.matchAll(/<img src="(home-assets-v20260918\/480\/[^\"]+)"/g)];
    assert.equal(preload.href, sourceImages[selected][1]);
    assert.equal(preload.attributes.fetchpriority, "high");
    images.forEach((image, index) => {
      assert.equal(image.loading, index === selected ? "eager" : "lazy");
      assert.equal(image.attributes.fetchpriority, index === selected ? "high" : undefined);
      assert.equal(slides[index].attributes["aria-hidden"], String(index !== selected));
      assert.equal(captions[index].classList["is-active"], index === selected);
      assert.equal(dots[index].attributes["aria-current"], String(index === selected));
    });
  }
});

test("each class flyer is reachable from more than one place", async () => {
  const newsletter = await source("newsletter.html");

  // Scope to the flyer section: the newsletter section below also uses .pdf-grid.
  const flyerSection = newsletter.match(
    /<section class="archive-section" aria-labelledby="flyer-heading">[\s\S]*?<\/section>/
  )[0];

  for (const [page, slug, title] of [
    ["peekaboo.html", "peekaboo-class", "Peekaboo 親子クラス"],
    ["preschool.html", "preschool-class", "1〜3歳児 プリスクール"],
    ["kinder.html", "kinder-class", "Kinder School 幼稚園児クラス"],
    ["afterschool.html", "afterschool-class", "After School 小学生クラス"]
  ]) {
    const pdf = await readFile(new URL(`../pdfs/flyers/${slug}.pdf`, import.meta.url));
    assert.equal(pdf.subarray(0, 4).toString(), "%PDF", `${slug}.pdf must be a real PDF`);

    // Listed in the archive, so the flyer has a home of its own.
    assert.match(flyerSection, new RegExp(`href="pdfs/flyers/${slug}\.pdf"`));
    assert.match(flyerSection, new RegExp(`<img src="pdfs/flyers/${slug}\.webp"`));
    assert.ok(flyerSection.includes(title), `${slug} needs its card title`);

    // And offered on its own class page, where the interested parent already is.
    const cta = (await source(page)).match(/<div class="cta-box">[\s\S]*?<\/div>\s*<\/div>/)[0];
    const link = cta.match(new RegExp(`<a href="/pdfs/flyers/${slug}\.pdf"[^>]*>`));
    assert.ok(link, `${page} must offer its own flyer`);
    assert.match(link[0], /target="_blank"/);
    assert.match(link[0], /rel="noopener noreferrer"/);
  }
});

test("every archive card uses a pre-rendered thumbnail, not a PDF drawn in the browser", async () => {
  const html = await source("newsletter.html");

  // pdf.js cost 372KB and downloaded whole PDFs to draw small pictures.
  for (const remnant of ["pdfjsLib", "renderPDFPage", "setupLazyPDFLoading", "data-pdf", "<canvas"]) {
    assert.ok(!html.includes(remnant), `${remnant} should be gone with the canvas thumbnails`);
  }

  const cards = html.match(/<a href="pdfs\/[^"]+\.pdf"[\s\S]*?<\/a>/g) || [];
  assert.equal(cards.length, 17, "eight flyers and nine newsletters");

  for (const card of cards) {
    const pdf = card.match(/href="(pdfs\/[^"]+\.pdf)"/)[1];
    const img = card.match(/<img src="(pdfs\/[^"]+\.webp)"[^>]*>/);
    assert.ok(img, `${pdf} needs a thumbnail image`);

    // The thumbnail must belong to its own PDF, or a card shows the wrong sheet.
    assert.equal(img[1], pdf.replace(/\.pdf$/, ".webp"), `${pdf} thumbnail is mismatched`);

    const file = await readFile(new URL(`../${img[1]}`, import.meta.url));
    assert.equal(file.subarray(0, 4).toString(), "RIFF", `${img[1]} must be a real WebP`);

    // One declared shape for every card is the whole point: landscape sheets
    // are letterboxed into it rather than stretched.
    assert.match(img[0], /width="600" height="800"/, `${img[1]} must declare the shared 600x800 box`);
    assert.match(img[0], /alt="[^"]+"/, `${img[1]} needs alt text`);
    assert.match(img[0], /loading="(lazy|eager)"/);
  }
});

test("missing URLs get the branded 404 page, which stays out of search", async () => {
  // Without not_found_handling the asset layer answers a miss with an empty
  // body, and browsers show their own error screen with no way back.
  const config = await source("wrangler.jsonc");
  assert.equal((config.match(/"not_found_handling": "404-page"/g) || []).length, 2, "production and staging must both serve 404.html");

  const page = await source("404.html");
  assert.match(page, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(page, /rel="canonical"/, "a 404 page must not claim a canonical URL");
  // It is served at any depth (/a/b/c), so relative paths would break.
  for (const [, url] of page.matchAll(/(?:href|src)="([^"]+)"/g)) {
    assert.match(url, /^(\/|https:\/\/)/, `404.html must use absolute paths, found ${url}`);
  }
  assert.match(page, /href="\/#trial"/, "a lost visitor should still reach the trial forms");

  const sitemap = await source("sitemap.xml");
  assert.doesNotMatch(sitemap, /404/);
});

test("retired URLs redirect permanently to pages that exist", async () => {
  const rules = (await source("_redirects"))
    .split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#"))
    .map((line) => line.split(/\s+/));
  assert.ok(rules.some(([from]) => from === "/pdfs/flyers/preschool-afterschool-2026.pdf"),
    "the removed combined flyer should still land somewhere useful");
  for (const [from, to, status] of rules) {
    assert.equal(status, "301", `${from} should be a permanent redirect`);
    await assert.rejects(stat(from.slice(1)), `${from} is redirected but the file still exists`);
    const page = to.split("#")[0].slice(1) || "index";
    await stat(`${page}.html`);
  }
});

test("seasonal artwork stops loading at midnight in Japan", async () => {
  const script = await source("site.js");
  const loader = script.slice(script.indexOf("// Keep the seasonal artwork"), script.indexOf("// Scroll reveal"));
  for (const [time, expected] of [["14:59:59", ["/christmas-2026.js"]], ["15:00:00", []]]) {
    const loaded = [];
    runInNewContext(loader, {
      Date: class extends Date { constructor() { super("2026-12-25T" + time + "Z"); } },
      window: { matchMedia: () => ({ matches: false }) },
      document: { createElement: () => ({}), head: { appendChild: el => loaded.push(el.src) } }
    });
    assert.deepEqual(loaded, expected);
  }
  await stat(new URL("../christmas-2026.js", import.meta.url));
});

test("photo viewers preserve focus when navigating within the dialog", async () => {
  for (const page of ["events.html", "gallery.html"]) {
    const html = await source(page);
    const open = html.slice(html.indexOf("function open(index)"), html.indexOf("function close()"));
    let focused = 0;
    const context = {
      items: [{ dataset: {}, querySelector: () => ({ alt: "" }) }],
      lbImg: {}, document: { body: { style: {} }, activeElement: null },
      overlay: { classList: { add() {} }, setAttribute() {}, contains: el => el === "next" },
      closeButton: { focus: () => focused++ }
    };
    runInNewContext(open + "; open(0);", context);
    assert.equal(focused, 1);
    context.document.activeElement = "next";
    runInNewContext("open(0)", context);
    assert.equal(focused, 1);
  }
});
