// Class photo portal: /class-photos (families) and /class-staff (staff).
// Loaded after portal.js and reuses its api(), gallery and escaping helpers.
(function () {
  const kind = document.body.dataset.app;
  const SOON_DAYS = 7;

  function byId(id) {
    return document.getElementById(id);
  }

  // The server stops serving a photo at the exact expiry time, so the last
  // full day families can rely on is the day before.
  function lastAvailableDay(expiresAt) {
    const date = new Date(expiresAt);
    if (Number.isNaN(date.getTime())) return null;
    date.setDate(date.getDate() - 1);
    return date;
  }

  function daysLeft(expiresAt) {
    return Math.floor((new Date(expiresAt).getTime() - Date.now()) / 86400000);
  }

  function japaneseDay(date, withWeekday) {
    return new Intl.DateTimeFormat("ja-JP", {
      month: "long",
      day: "numeric",
      ...(withWeekday ? { weekday: "short" } : {})
    }).format(date);
  }

  function englishDay(date, withWeekday) {
    return new Intl.DateTimeFormat("en", {
      month: "short",
      day: "numeric",
      year: "numeric",
      ...(withWeekday ? { weekday: "short" } : {})
    }).format(date);
  }

  function parseDay(dateText) {
    return new Date(`${dateText}T00:00:00`);
  }

  // ---------- Families ----------

  async function initFamilies() {
    const check = byId("class-session-check");
    const login = byId("class-login");
    const note = byId("class-login-note");
    const app = byId("class-app");
    const tabs = byId("class-tabs");
    const list = byId("class-post-list");
    const feedNote = byId("class-feed-note");
    const defaultNote = note.textContent;
    let feed = null;
    let selectedClass = "";

    setupLightbox();

    function showLogin(message) {
      check.hidden = true;
      app.hidden = true;
      login.hidden = false;
      note.textContent = message || defaultNote;
    }

    function renderTabs() {
      const classes = feed.student.classes;
      tabs.hidden = classes.length < 2;
      tabs.innerHTML = "";
      if (classes.length < 2) return;
      [{ key: "", labelJa: "すべて" }, ...classes].forEach(entry => {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = entry.labelJa;
        button.classList.toggle("is-active", entry.key === selectedClass);
        button.setAttribute("aria-pressed", String(entry.key === selectedClass));
        button.addEventListener("click", () => {
          selectedClass = entry.key;
          renderTabs();
          renderPosts();
        });
        tabs.append(button);
      });
    }

    function renderPosts() {
      const posts = feed.posts.filter(post => !selectedClass || post.classKey === selectedClass);
      list.innerHTML = "";
      if (!posts.length) {
        list.innerHTML = `<p class="class-empty">現在ご覧いただける写真はありません。<br>新しい写真が掲載されるまで、しばらくお待ちください。</p>`;
        return;
      }
      posts.forEach(post => {
        const card = document.createElement("article");
        const lastDay = post.firstExpiresAt ? lastAvailableDay(post.firstExpiresAt) : null;
        const soon = post.firstExpiresAt ? daysLeft(post.firstExpiresAt) < SOON_DAYS : false;
        card.className = "post-card";
        card.innerHTML = `
          <div class="post-text">
            <p class="post-date">${escapeText(japaneseDay(parseDay(post.date), true))}</p>
            <h3>${escapeText(post.title || `${post.classLabelJa}の様子`)}</h3>
            <ul class="class-post-meta">
              <li>${escapeText(post.classLabelJa)}</li>
              <li>${post.photos.length}枚</li>
              ${lastDay ? `<li class="${soon ? "is-expiring" : ""}">${soon ? "まもなく公開終了：" : ""}${escapeText(japaneseDay(lastDay, false))}まで</li>` : ""}
            </ul>
          </div>
          <div class="photo-grid"></div>
        `;
        appendPhotoGrid(card, post.photos.map(photo => ({ ...photo, alt: "クラスの写真" })));
        list.append(card);
      });
    }

    async function loadFeed() {
      feedNote.textContent = "";
      try {
        feed = await api("/api/class/feed");
      } catch (error) {
        if (error.data?.setupRequired) {
          check.hidden = true;
          login.hidden = true;
          app.hidden = false;
          showSetupBanner("class-setup-banner");
          return;
        }
        if (error.status === 401) {
          showLogin();
          return;
        }
        check.hidden = true;
        app.hidden = false;
        feedNote.textContent = "写真を読み込めませんでした。時間をおいて、もう一度お試しください。";
        return;
      }
      check.hidden = true;
      login.hidden = true;
      app.hidden = false;
      byId("class-greeting").textContent = feed.student.name
        ? `${feed.student.name} さんのご家族へ`
        : "クラス写真";
      if (!feed.student.classes.some(entry => entry.key === selectedClass)) selectedClass = "";
      renderTabs();
      renderPosts();
    }

    login.addEventListener("submit", async event => {
      event.preventDefault();
      const button = login.querySelector("button[type=submit]");
      const form = new FormData(login);
      button.disabled = true;
      note.textContent = "確認しています…";
      try {
        await api("/api/auth/password", {
          method: "POST",
          body: JSON.stringify({
            audience: "student",
            loginId: form.get("loginId"),
            password: form.get("password")
          })
        });
        login.reset();
        await loadFeed();
      } catch (error) {
        note.textContent = error.data?.setupRequired
          ? "現在準備中です。公開までしばらくお待ちください。"
          : error.status === 429
            ? "入力の誤りが続いたため、一時的にログインできません。15分ほどしてから、もう一度お試しください。"
            : error.status === 401
              ? "ログインIDまたはパスワードが正しくありません。もう一度ご確認ください。"
              : "ログインできませんでした。時間をおいて、もう一度お試しください。";
      } finally {
        button.disabled = false;
      }
    });

    byId("class-signout").addEventListener("click", async () => {
      await api("/api/auth/signout", { method: "POST" }).catch(() => {});
      feed = null;
      list.innerHTML = "";
      showLogin();
    });

    await loadFeed();
  }

  // ---------- Staff ----------

  async function initStaff() {
    const login = byId("class-staff-login");
    const loginNote = byId("class-staff-login-note");
    const app = byId("class-staff-app");
    const manageList = byId("class-manage-list");
    const manageNote = byId("class-manage-note");
    const manageFilter = byId("class-manage-filter");
    const uploadForm = byId("class-upload-form");
    const uploadNote = byId("class-upload-note");
    const uploadPreview = byId("class-upload-preview");
    const uploadProgress = byId("class-upload-progress");
    const uploadBar = byId("class-upload-bar");
    const uploadLabel = byId("class-upload-label");
    const uploadSubmit = byId("class-upload-submit");
    const studentForm = byId("student-form");
    const studentFormNote = byId("student-form-note");
    const studentList = byId("student-list");
    const studentListNote = byId("student-list-note");
    const credentialCard = byId("credential-card");
    let classes = [];
    let posts = [];
    let students = [];
    let editingStudentId = "";
    let lastCredential = null;
    let previewUrls = [];
    let uploading = false;

    setupLightbox();

    function classLabel(key) {
      return classes.find(entry => entry.key === key)?.label || key;
    }

    function showPanel(name) {
      document.querySelectorAll("[data-class-panel]").forEach(panel => {
        panel.hidden = panel.dataset.classPanel !== name;
      });
      document.querySelectorAll("[data-class-view]").forEach(button => {
        button.classList.toggle("is-active", button.dataset.classView === name);
      });
    }

    function fillClassControls() {
      const options = classes.map(entry =>
        `<option value="${escapeAttribute(entry.key)}">${escapeText(entry.label)}</option>`
      ).join("");
      const previousFilter = manageFilter.value;
      const previousUpload = byId("class-upload-class").value;
      manageFilter.innerHTML = `<option value="">All classes</option>${options}`;
      manageFilter.value = previousFilter;
      byId("class-upload-class").innerHTML = options;
      if (previousUpload) byId("class-upload-class").value = previousUpload;
      const checked = new Set(
        [...document.querySelectorAll("#student-class-options input:checked")].map(input => input.value)
      );
      byId("student-class-options").innerHTML = classes.map(entry => `
        <label>
          <input type="checkbox" name="classes" value="${escapeAttribute(entry.key)}"${checked.has(entry.key) ? " checked" : ""}>
          ${escapeText(entry.label)}
        </label>
      `).join("");
    }

    // ----- Photo days -----

    function renderPosts() {
      const visible = posts.filter(post => !manageFilter.value || post.classKey === manageFilter.value);
      manageList.innerHTML = "";
      if (!visible.length) {
        manageList.innerHTML = `<p class="class-empty">No class photos here yet. Use &ldquo;Add photos&rdquo; to upload some.</p>`;
        return;
      }
      visible.forEach(post => {
        const card = document.createElement("article");
        const expired = post.firstExpiresAt ? daysLeft(post.firstExpiresAt) < 0 : false;
        const lastDay = post.firstExpiresAt ? lastAvailableDay(post.firstExpiresAt) : null;
        card.className = "class-day-card";
        card.innerHTML = `
          <div class="class-day-heading">
            <div>
              <h3>${escapeText(post.classLabel)} · ${escapeText(englishDay(parseDay(post.date), true))}</h3>
              <p>${post.title ? `${escapeText(post.title)} · ` : ""}${post.photos.length} photo${post.photos.length === 1 ? "" : "s"}${
                lastDay ? ` · ${expired ? "expired, deleted at the next nightly cleanup" : `families can see these until ${escapeText(englishDay(lastDay, false))}`}` : ""
              }</p>
            </div>
            <div class="class-day-actions">
              <button type="button" class="is-quiet" data-action="open"${post.photos.length ? "" : " disabled"}>View / delete photos</button>
              <button type="button" class="is-danger" data-action="delete-day">Delete day</button>
            </div>
          </div>
          <div class="class-day-thumbs">
            ${post.photos.slice(0, 8).map(photo => `<img src="${escapeAttribute(photo.thumbnailUrl)}" alt="" loading="lazy" decoding="async">`).join("")}
          </div>
        `;
        card.querySelector("[data-action=open]").addEventListener("click", () => {
          openGallery(post.photos, null, { action: "delete", onChanged: loadPosts });
        });
        card.querySelector("[data-action=delete-day]").addEventListener("click", async () => {
          const label = `${post.classLabel}, ${englishDay(parseDay(post.date), false)}`;
          if (!window.confirm(`Permanently delete all ${post.photos.length} photos for ${label}? This cannot be undone.`)) return;
          manageNote.textContent = "Deleting…";
          try {
            await api(`/api/staff/posts/${encodeURIComponent(post.id)}`, { method: "DELETE" });
            await loadPosts();
          } catch (error) {
            manageNote.textContent = error.message;
          }
        });
        manageList.append(card);
      });
    }

    async function loadPosts() {
      manageNote.textContent = "Loading class photos…";
      try {
        const data = await api("/api/staff/class-posts");
        classes = data.classes || classes;
        posts = data.posts || [];
        fillClassControls();
        renderPosts();
        manageNote.textContent = "";
      } catch (error) {
        if (error.data?.setupRequired) showSetupBanner("class-staff-setup-banner");
        manageNote.textContent = error.status >= 500
          ? "Class photos could not be loaded. If this is the first use, migration 005 may not be applied yet."
          : error.message;
      }
    }

    // ----- Upload -----

    function clearPreview() {
      previewUrls.forEach(url => URL.revokeObjectURL(url));
      previewUrls = [];
      uploadPreview.innerHTML = "";
    }

    uploadForm.elements.photos.addEventListener("change", () => {
      clearPreview();
      const files = [...uploadForm.elements.photos.files];
      files.slice(0, 12).forEach(file => {
        const url = URL.createObjectURL(file);
        previewUrls.push(url);
        const image = document.createElement("img");
        image.src = url;
        image.alt = "";
        uploadPreview.append(image);
      });
      uploadNote.textContent = files.length ? `${files.length} photo${files.length === 1 ? "" : "s"} selected.` : "";
    });

    uploadForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (uploading) return;
      const files = [...uploadForm.elements.photos.files];
      const rejected = files.filter(file => !validUploadPhoto(file));
      const accepted = files.filter(file => validUploadPhoto(file));
      if (!accepted.length) {
        uploadNote.textContent = "Choose JPEG, PNG, WebP, or HEIC photos no larger than 20 MB each.";
        return;
      }
      const classKey = uploadForm.elements.class.value;
      const date = uploadForm.elements.date.value;
      const title = uploadForm.elements.title.value;
      uploading = true;
      uploadSubmit.disabled = true;
      uploadProgress.hidden = false;
      uploadBar.max = accepted.length;
      uploadBar.value = 0;
      const failed = [];
      for (let index = 0; index < accepted.length; index += 1) {
        const file = accepted[index];
        uploadLabel.textContent = `${index + 1} / ${accepted.length}`;
        uploadNote.textContent = `Uploading ${file.name}…`;
        const body = new FormData();
        body.set("class", classKey);
        body.set("date", date);
        body.set("title", title);
        body.set("upload_id", newUploadId());
        body.append("photos", file, file.name);
        try {
          await api("/api/staff/class-posts", { method: "POST", body });
        } catch (error) {
          failed.push({ file, message: error.message });
        }
        uploadBar.value = index + 1;
      }
      uploading = false;
      uploadSubmit.disabled = false;
      const added = accepted.length - failed.length;
      const parts = [`${added} photo${added === 1 ? "" : "s"} added to ${classLabel(classKey)}.`];
      if (failed.length) parts.push(`${failed.length} failed (${failed[0].message}). Select them again to retry.`);
      if (rejected.length) parts.push(`${rejected.length} skipped: wrong file type or over 20 MB.`);
      uploadNote.textContent = parts.join(" ");
      if (!failed.length) {
        uploadForm.elements.photos.value = "";
        uploadForm.elements.title.value = "";
        clearPreview();
        uploadProgress.hidden = true;
      }
      await loadPosts();
    });

    // ----- Students -----

    function familyMessage(credential) {
      return [
        "Luana English School クラス写真ページのご案内",
        "",
        `ページ：${credential.url}`,
        `ログインID：${credential.loginId}`,
        `パスワード：${credential.password}`,
        "",
        "お子さまのクラスの写真をご覧・保存いただけます。",
        "写真は掲載から60日後に自動的に削除されますので、お早めに保存してください。",
        "ログインIDとパスワードは、ご家族以外の方には共有しないようお願いいたします。"
      ].join("\n");
    }

    function showCredential(student, password, title) {
      lastCredential = {
        url: `${window.location.origin}/class-photos`,
        loginId: student.loginId,
        password
      };
      byId("credential-title").textContent = `${title}: ${student.name}`;
      byId("credential-url").textContent = lastCredential.url;
      byId("credential-login").textContent = lastCredential.loginId;
      byId("credential-password").textContent = lastCredential.password;
      byId("credential-note").textContent = "";
      credentialCard.hidden = false;
      credentialCard.scrollIntoView({ block: "nearest" });
    }

    byId("credential-copy").addEventListener("click", async () => {
      if (!lastCredential) return;
      try {
        await navigator.clipboard.writeText(familyMessage(lastCredential));
        byId("credential-note").textContent = "Copied. Paste it into your message to the family.";
      } catch {
        byId("credential-note").textContent = "Copying is blocked in this browser. Select the details above and copy them by hand.";
      }
    });

    byId("credential-close").addEventListener("click", () => {
      lastCredential = null;
      byId("credential-password").textContent = "";
      credentialCard.hidden = true;
    });

    function resetStudentForm() {
      editingStudentId = "";
      studentForm.reset();
      byId("student-form-title").textContent = "Add a student";
      byId("student-submit").textContent = "Create login";
      byId("student-cancel").hidden = true;
    }

    byId("student-cancel").addEventListener("click", () => {
      resetStudentForm();
      studentFormNote.textContent = "";
    });

    function renderStudents() {
      studentList.innerHTML = "";
      if (!students.length) {
        studentList.innerHTML = `<p class="class-empty">No student logins yet. Add the first one above.</p>`;
        return;
      }
      students.forEach(student => {
        const row = document.createElement("article");
        const active = student.status === "active";
        row.className = `student-row${active ? "" : " is-inactive"}`;
        row.innerHTML = `
          <div>
            <h4>${escapeText(student.name)}${active ? "" : " (deactivated)"}</h4>
            <p>Login ID <code>${escapeText(student.loginId)}</code> · ${escapeText(student.classes.map(classLabel).join(", "))}${student.locked ? " · locked after wrong passwords (clears in 15 minutes, or set a new password)" : ""}</p>
          </div>
          <div class="student-row-actions">
            <button type="button" class="is-quiet" data-action="edit">Edit</button>
            <button type="button" class="is-quiet" data-action="reset">New password</button>
            <button type="button" class="is-quiet" data-action="toggle">${active ? "Deactivate" : "Reactivate"}</button>
            <button type="button" class="is-danger" data-action="delete">Delete</button>
          </div>
        `;
        row.querySelector("[data-action=edit]").addEventListener("click", () => {
          editingStudentId = student.id;
          studentForm.elements.name.value = student.name;
          studentForm.querySelectorAll("input[name=classes]").forEach(input => {
            input.checked = student.classes.includes(input.value);
          });
          byId("student-form-title").textContent = `Edit ${student.name}`;
          byId("student-submit").textContent = "Save changes";
          byId("student-cancel").hidden = false;
          studentFormNote.textContent = "";
          studentForm.scrollIntoView({ block: "nearest" });
          studentForm.elements.name.focus();
        });
        row.querySelector("[data-action=reset]").addEventListener("click", async () => {
          if (!window.confirm(`Create a new password for ${student.name}? The old one stops working and every device signed in with it is signed out.`)) return;
          await changeStudent(student, { resetPassword: true }, "New password");
        });
        row.querySelector("[data-action=toggle]").addEventListener("click", async () => {
          if (active && !window.confirm(`Deactivate ${student.name}? The family will no longer be able to see photos until you reactivate the login.`)) return;
          await changeStudent(student, { status: active ? "inactive" : "active" });
        });
        row.querySelector("[data-action=delete]").addEventListener("click", async () => {
          if (!window.confirm(`Delete the login for ${student.name}? This cannot be undone. Photos are not affected.`)) return;
          studentListNote.textContent = "Deleting…";
          try {
            await api(`/api/staff/students/${encodeURIComponent(student.id)}`, { method: "DELETE" });
            await loadStudents();
          } catch (error) {
            studentListNote.textContent = error.message;
          }
        });
        studentList.append(row);
      });
    }

    async function changeStudent(student, changes, credentialTitle) {
      studentListNote.textContent = "Saving…";
      try {
        const data = await api(`/api/staff/students/${encodeURIComponent(student.id)}`, {
          method: "PATCH",
          body: JSON.stringify(changes)
        });
        if (data.password) showCredential(data.student, data.password, credentialTitle);
        await loadStudents();
      } catch (error) {
        studentListNote.textContent = error.message;
      }
    }

    async function loadStudents() {
      studentListNote.textContent = "Loading students…";
      try {
        const data = await api("/api/staff/students");
        classes = data.classes || classes;
        students = data.students || [];
        fillClassControls();
        renderStudents();
        studentListNote.textContent = "";
      } catch (error) {
        if (error.data?.setupRequired) showSetupBanner("class-staff-setup-banner");
        studentListNote.textContent = error.status >= 500
          ? "Student logins could not be loaded. If this is the first use, migration 005 may not be applied yet."
          : error.message;
      }
    }

    studentForm.addEventListener("submit", async event => {
      event.preventDefault();
      const name = studentForm.elements.name.value.trim();
      const chosen = [...studentForm.querySelectorAll("input[name=classes]:checked")].map(input => input.value);
      if (!chosen.length) {
        studentFormNote.textContent = "Tick at least one class.";
        return;
      }
      const button = byId("student-submit");
      button.disabled = true;
      studentFormNote.textContent = "Saving…";
      try {
        if (editingStudentId) {
          await api(`/api/staff/students/${encodeURIComponent(editingStudentId)}`, {
            method: "PATCH",
            body: JSON.stringify({ name, classes: chosen })
          });
          studentFormNote.textContent = "Saved.";
        } else {
          const data = await api("/api/staff/students", {
            method: "POST",
            body: JSON.stringify({ name, classes: chosen })
          });
          showCredential(data.student, data.password, "Login created");
          studentFormNote.textContent = "";
        }
        resetStudentForm();
        await loadStudents();
      } catch (error) {
        studentFormNote.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    });

    // ----- Session -----

    document.querySelectorAll("[data-class-view]").forEach(button => {
      button.addEventListener("click", () => showPanel(button.dataset.classView));
    });
    manageFilter.addEventListener("change", renderPosts);
    byId("class-refresh").addEventListener("click", loadPosts);
    byId("class-upload-date").value = localDateValue();

    async function openDashboard() {
      login.hidden = true;
      app.hidden = false;
      showPanel("manage");
      await Promise.all([loadPosts(), loadStudents()]);
    }

    login.addEventListener("submit", async event => {
      event.preventDefault();
      loginNote.textContent = "Checking…";
      try {
        await api("/api/auth/password", {
          method: "POST",
          body: JSON.stringify({ audience: "staff", password: new FormData(login).get("password") })
        });
        login.reset();
        loginNote.textContent = "";
        await openDashboard();
      } catch (error) {
        loginNote.textContent = error.message;
      }
    });

    byId("class-staff-signout").addEventListener("click", async () => {
      await api("/api/auth/signout", { method: "POST" }).catch(() => {});
      app.hidden = true;
      login.hidden = false;
    });

    try {
      await api("/api/staff/me");
      await openDashboard();
    } catch (error) {
      if (error.data?.setupRequired) showSetupBanner("class-staff-setup-banner");
      login.hidden = false;
      app.hidden = true;
    }
  }

  if (kind === "class") initFamilies();
  if (kind === "class-staff") initStaff();
})();
