# Class Photo Portal

Year-round photo sharing for enrolled families. Separate from the Summer 2026
portal (`/parents`, `/staff`), which is unchanged.

## How it works

- `/class-staff` — staff dashboard (same staff password as `/staff`).
  - **Add photos:** pick a class and the date taken, optionally add a caption, upload.
    Photos for the same class and date collect into one day.
  - **Photo days:** review, delete single photos, or delete a whole day.
  - **Student logins:** add a student, tick their classes, get a login ID and password.
- `/class-photos` — family page (Japanese). Families sign in with the student's
  login ID and password, browse their class's photos, and save them one at a time
  or up to 10 together.
- Every class photo is deleted **60 days after it was uploaded**. The page stops
  serving it at that moment; a nightly job (03:30 JST) then removes the file from
  R2 and its database rows. Each day on the family page shows its last viewing date.

## Access rules

- One login per student. It unlocks every class ticked for that student, and
  nothing else. A kinder student who stays for afterschool gets both ticked.
- The password is shown **once**, when the login is created or reset. Only a keyed
  hash is stored, so nobody can look it up later. If a family loses it, use
  **New password**; the old password and every device signed in with it stop working.
- **Deactivate** blocks a login immediately without deleting it (for a student on
  leave). **Delete** removes it for good. Neither touches photos.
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
- Classes are defined once, in `CLASS_GROUPS` in `worker.js`. Add a class there.
- The retention period is `CLASS_PHOTO_RETENTION_DAYS` in `worker.js`. The family
  page and the staff page also state "60" in their copy; change those with it.
- Everyone in a class sees every photo uploaded to that class. Only upload photos
  that are fine for all of those families to see.
- Summer 2026 photos have no expiry date and are never deleted by the nightly job.
