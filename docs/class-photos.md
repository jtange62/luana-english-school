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

## Things to know

- **Do not rotate `SESSION_SECRET` casually.** Student passwords are hashed with
  it, so changing it invalidates every student password as well as every session.
  After a rotation, issue new passwords from **Student logins**.
- Classes are defined once, in `CLASS_GROUPS` in `worker.js`.
- Summer 2026 photos have no expiry date and are never deleted by the nightly job.
