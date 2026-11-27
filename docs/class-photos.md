# Student Photo Portal

Monthly photo albums for enrolled families: each family sees only their own
child's photos. Separate from the Summer 2026 portal (`/parents`, `/staff`),
which is unchanged.

## How it works

- `/class-staff`: staff dashboard (same staff password as `/staff`).
  - **Student logins:** add a student, tick their classes, get a login ID and password.
    Classes are only used to find students quickly when uploading.
  - **Add photos:** at the end of the month, choose a student (filter by class),
    choose the month (this month or last month), select that child's photos, and
    upload. Repeat for each child.
  - **Albums:** one card per student per month; add more, delete single photos,
    or delete the whole album.
- `/class-photos`: family page (Japanese). Families sign in with the student's
  login ID and password, see that child's album, and save photos one at a time or
  up to 10 together.

## When photos are deleted

- **A new month replaces the old one.** Once a photo for a newer month is uploaded
  for a student, that student's earlier months stop being visible immediately.
  The staff page warns before that happens. It only happens after the new photo
  has uploaded successfully, so a failed upload never empties an album.
- **Backstop:** an album that is never replaced (a student who left, say) is
  deleted 90 days after upload (`STUDENT_PHOTO_MAX_DAYS` in `worker.js`).
- **Deleting a student** deletes all of their photos as well as the login.
- Photos stop being visible at once; the files are removed from R2 by the nightly
  job at 03:30 JST.
- Staff cannot add photos to a month older than the one the family can already see.

## Access rules

- One login per student. It opens only that student's albums.
- The password is shown **once**, when the login is created or reset. Only a keyed
  hash is stored, so nobody can look it up later. If a family loses it, use
  **New password**; the old password and every device signed in with it stop working.
- **Deactivate** blocks a login immediately without deleting anything (a student
  on leave). **Delete** removes the login and the student's photos for good.
- Ten wrong passwords in a row lock that login for 15 minutes.
- A signed-in device stays signed in for 30 days.

## First-time setup

1. Apply the migration (adds the `students` table and `photos.expires_at`):

   ```sh
   npx --yes wrangler@4.114.0 d1 execute luana_parent_portal --remote --file=migrations/005_class_photos.sql
   ```

   For staging, use `luana_parent_portal_staging` and add `--env staging`.
2. Deploy with `.\scripts\deploy-clean.ps1`. The deploy registers the daily cron
   trigger declared in `wrangler.jsonc`.
3. Open `/class-staff`, add students, and send each family their login. The
   **Copy message for the family** button copies a ready-made Japanese message.

No new secrets are needed.

## Videos (Google Drive)

Videos are kept in a **"Luana Student Videos"** folder in the school's Google
Drive, not in R2. Google converts each video so it plays on any phone or PC and
makes the thumbnail. Staff choose videos in the same upload box as photos; a
video counts as one item in the month's album and is replaced, expired, and
deleted by the same rules as photos (the nightly job deletes the Drive file).

- Each video is shared as **"anyone with the link can view"**, because Drive's
  player only works that way. The link appears only inside the signed-in
  family's album, but anyone the family forwards it to can watch it.
- A new video can take a few minutes to become playable while Drive processes it.
- Up to 2 GB per video. It uploads in 16 MB pieces, so large phone videos work.
- Families play a video in the album and save it from Drive ("動画を開いて保存").
  Videos are not part of "save up to 10 together".
- If a Drive file cannot be deleted (Drive down, or the connection removed), its
  row stays hidden and the nightly job tries again the next night.

### Video setup (once)

1. **Google Cloud project.** At <https://console.cloud.google.com/>, signed in
   with the Google account that owns the storage, create a project (any name),
   then enable **Google Drive API** (APIs & Services → Library).
2. **OAuth consent screen** (Google Auth Platform → Branding / Audience):
   app name "Luana Student Photos", your email as support and developer contact,
   audience **External**. Under **Audience**, press **Publish app** so it is
   **In production**. Testing mode stops working after 7 days. The only scope
   used is `drive.file` (files this app creates), which needs no Google review.
3. **OAuth client** (Clients → Create client): type **Web application**,
   authorized redirect URI exactly
   `https://luanaenglishschool.jp/api/staff/google/callback`.
   Copy the client ID and client secret.
4. **Secrets** (from the repo folder, paste each value when asked):

   ```sh
   npx --yes wrangler@4.114.0 secret put GOOGLE_CLIENT_ID
   npx --yes wrangler@4.114.0 secret put GOOGLE_CLIENT_SECRET
   ```

5. **Migration:**

   ```sh
   npx --yes wrangler@4.114.0 d1 execute luana_parent_portal --remote --file=migrations/006_student_videos.sql
   ```

6. Deploy with `.\scripts\deploy-clean.ps1`.
7. Sign in at `/class-staff`, go to **2. Add photos**, and press
   **Connect Google Drive**. Choose the Google account and allow access. The page
   comes back with "Google Drive is connected" and the button disappears.

If Google later asks to reconnect (password change, access removed), the
**Connect Google Drive** button comes back; press it again. The refresh token is
stored encrypted in the `settings` table with a key derived from `SESSION_SECRET`.

### If Drive does not work out

The fallback is storing videos in R2 like photos: no Google setup, free up to
10 GB, but some iPhone (HEVC) videos will not play on Android or Windows, and
each upload would need its own size cap. The `media_type` column already
separates videos from photos, so this would replace only the Drive calls.

## Things to know

- **Do not rotate `SESSION_SECRET` casually.** Student passwords are hashed with
  it, so changing it invalidates every student password as well as every session.
  After a rotation, issue new passwords from **Student logins**, and press
  **Connect Google Drive** again (the Drive token is encrypted with it too).
- Classes are defined once, in `CLASS_GROUPS` in `worker.js`.
- Summer 2026 photos have no expiry date and are never deleted by the nightly job.
