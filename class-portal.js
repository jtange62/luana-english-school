// Student photo portal: /class-photos (families) and /class-staff (staff).
// Each family sees only their own child's monthly album.
// Loaded after portal.js and reuses its api(), gallery and escaping helpers.
(function () {
  const kind = document.body.dataset.app;

  function byId(id) {
    return document.getElementById(id);
  }

  function monthValue(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  }

  function japaneseMonth(month) {
    const [year, number] = month.split("-");
    return `${year}年${Number(number)}月`;
  }

  function englishMonth(month) {
    return new Intl.DateTimeFormat("en", { month: "long", year: "numeric" })
      .format(new Date(`${month}-01T00:00:00`));
  }

  // ---------- Families ----------

  async function initFamilies() {
    const check = byId("class-session-check");
    const login = byId("class-login");
    const note = byId("class-login-note");
    const app = byId("class-app");
    const list = byId("class-post-list");
    const feedNote = byId("class-feed-note");
    const defaultNote = note.textContent;

    setupLightbox();

    function showLogin(message) {
      check.hidden = true;
      app.hidden = true;
      login.hidden = false;
      note.textContent = message || defaultNote;
    }

    function renderAlbums(albums) {
      list.innerHTML = "";
      if (!albums.length) {
        list.innerHTML = `<p class="class-empty">現在ご覧いただける写真はありません。<br>写真は毎月末に掲載します。掲載まで、しばらくお待ちください。</p>`;
        return;
      }
      albums.forEach(album => {
        const card = document.createElement("article");
        card.className = "post-card";
        card.innerHTML = `
          <div class="post-text">
            <h3>${escapeText(japaneseMonth(album.month))}の写真</h3>
            <ul class="class-post-meta">
              <li>${album.photos.length}枚</li>
              <li>翌月分の掲載まで公開</li>
            </ul>
          </div>
          <div class="photo-grid"></div>
        `;
        appendPhotoGrid(card, album.photos.map(photo => ({ ...photo, alt: "お子さまの写真" })));
        list.append(card);
      });
    }

    async function loadFeed() {
      feedNote.textContent = "";
      let feed;
      try {
        feed = await api("/api/student/feed");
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
        : "フォトアルバム";
      renderAlbums(feed.albums || []);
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
    const uploadClassFilter = byId("class-upload-class-filter");
    const uploadStudent = byId("class-upload-student");
    const uploadMonth = byId("class-upload-month");
    const uploadWarning = byId("class-upload-warning");
    const studentForm = byId("student-form");
    const studentFormNote = byId("student-form-note");
    const studentList = byId("student-list");
    const studentListNote = byId("student-list-note");
    const credentialCard = byId("credential-card");
    let classes = [];
    let albums = [];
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

    function classOptions(allLabel) {
      return `<option value="">${escapeText(allLabel)}</option>` + classes.map(entry =>
        `<option value="${escapeAttribute(entry.key)}">${escapeText(entry.label)}</option>`
      ).join("");
    }

    function fillClassControls() {
      const previousFilter = manageFilter.value;
      const previousUploadFilter = uploadClassFilter.value;
      manageFilter.innerHTML = classOptions("All classes");
      manageFilter.value = previousFilter;
      uploadClassFilter.innerHTML = classOptions("All classes");
      uploadClassFilter.value = previousUploadFilter;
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

    function fillMonthOptions() {
      const now = new Date();
      const previous = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const current = monthValue(now);
      const last = monthValue(previous);
      const chosen = uploadMonth.value || current;
      uploadMonth.innerHTML = [current, last].map(month =>
        `<option value="${month}">${escapeText(englishMonth(month))}</option>`
      ).join("");
      uploadMonth.value = [current, last].includes(chosen) ? chosen : current;
    }

    function fillStudentPicker() {
      const previous = uploadStudent.value;
      const filter = uploadClassFilter.value;
      const choices = students.filter(student =>
        student.status === "active" && (!filter || student.classes.includes(filter))
      );
      uploadStudent.innerHTML = choices.length
        ? choices.map(student =>
          `<option value="${escapeAttribute(student.id)}">${escapeText(student.name)}</option>`
        ).join("")
        : `<option value="">No active students${filter ? " in this class" : ""}</option>`;
      if (choices.some(student => student.id === previous)) uploadStudent.value = previous;
      updateUploadWarning();
    }

    // Tell staff before they upload that a new month will remove the old one.
    function updateUploadWarning() {
      const studentId = uploadStudent.value;
      const month = uploadMonth.value;
      const existing = albums.filter(album => album.student.id === studentId);
      const older = existing.filter(album => album.month < month);
      const newer = existing.filter(album => album.month > month);
      uploadWarning.hidden = true;
      uploadSubmit.disabled = uploading;
      if (newer.length) {
        uploadWarning.textContent = `This student already has an album for ${englishMonth(newer[0].month)}. Choose that month instead.`;
        uploadWarning.hidden = false;
        uploadSubmit.disabled = true;
      } else if (older.length) {
        const count = older.reduce((total, album) => total + album.photos.length, 0);
        uploadWarning.textContent = `Uploading to ${englishMonth(month)} will delete this student's ${englishMonth(older[0].month)} album (${count} photo${count === 1 ? "" : "s"}). The family will no longer be able to see it.`;
        uploadWarning.hidden = false;
      }
    }

    // ----- Albums -----

    function renderAlbums() {
      const visible = albums.filter(album => !manageFilter.value || album.student.classes.includes(manageFilter.value));
      manageList.innerHTML = "";
      if (!visible.length) {
        manageList.innerHTML = `<p class="class-empty">No albums here yet. Use &ldquo;Add photos&rdquo; to upload some.</p>`;
        return;
      }
      visible.forEach(album => {
        const card = document.createElement("article");
        card.className = "class-day-card";
        card.innerHTML = `
          <div class="class-day-heading">
            <div>
              <h3>${escapeText(album.student.name)} · ${escapeText(englishMonth(album.month))}</h3>
              <p>${album.photos.length} photo${album.photos.length === 1 ? "" : "s"}${album.student.classes.length ? ` · ${escapeText(album.student.classes.map(classLabel).join(", "))}` : ""}</p>
            </div>
            <div class="class-day-actions">
              <button type="button" class="is-quiet" data-action="add">Add photos</button>
              <button type="button" class="is-quiet" data-action="open">View / delete photos</button>
              <button type="button" class="is-danger" data-action="delete-album">Delete album</button>
            </div>
          </div>
          <div class="class-day-thumbs">
            ${album.photos.slice(0, 8).map(photo => `<img src="${escapeAttribute(photo.thumbnailUrl)}" alt="" loading="lazy" decoding="async">`).join("")}
          </div>
        `;
        card.querySelector("[data-action=add]").addEventListener("click", () => {
          uploadClassFilter.value = "";
          fillStudentPicker();
          uploadStudent.value = album.student.id;
          if ([...uploadMonth.options].some(option => option.value === album.month)) uploadMonth.value = album.month;
          updateUploadWarning();
          showPanel("upload");
        });
        card.querySelector("[data-action=open]").addEventListener("click", () => {
          openGallery(album.photos, null, { action: "delete", onChanged: loadAlbums });
        });
        card.querySelector("[data-action=delete-album]").addEventListener("click", async () => {
          const label = `${album.student.name}, ${englishMonth(album.month)}`;
          if (!window.confirm(`Permanently delete all ${album.photos.length} photos for ${label}? This cannot be undone.`)) return;
          manageNote.textContent = "Deleting…";
          try {
            await api(`/api/staff/posts/${encodeURIComponent(album.id)}`, { method: "DELETE" });
            await loadAlbums();
          } catch (error) {
            manageNote.textContent = error.message;
          }
        });
        manageList.append(card);
      });
    }

    async function loadAlbums() {
      manageNote.textContent = "Loading albums…";
      try {
        const data = await api("/api/staff/student-albums");
        classes = data.classes || classes;
        albums = data.albums || [];
        fillClassControls();
        renderAlbums();
        updateUploadWarning();
        manageNote.textContent = "";
      } catch (error) {
        if (error.data?.setupRequired) showSetupBanner("class-staff-setup-banner");
        manageNote.textContent = error.status >= 500
          ? "Albums could not be loaded. If this is the first use, migration 005 may not be applied yet."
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

    uploadClassFilter.addEventListener("change", fillStudentPicker);
    uploadStudent.addEventListener("change", updateUploadWarning);
    uploadMonth.addEventListener("change", updateUploadWarning);

    uploadForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (uploading) return;
      const studentId = uploadStudent.value;
      if (!studentId) {
        uploadNote.textContent = "Choose a student first. Add them under “Student logins” if they are not listed.";
        return;
      }
      const files = [...uploadForm.elements.photos.files];
      const rejected = files.filter(file => !validUploadPhoto(file));
      const accepted = files.filter(file => validUploadPhoto(file));
      if (!accepted.length) {
        uploadNote.textContent = "Choose JPEG, PNG, WebP, or HEIC photos no larger than 20 MB each.";
        return;
      }
      const month = uploadMonth.value;
      const studentName = uploadStudent.selectedOptions[0]?.textContent || "this student";
      if (!uploadWarning.hidden && !window.confirm(uploadWarning.textContent + "\n\nContinue?")) return;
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
        body.set("student", studentId);
        body.set("month", month);
        body.set("upload_id", newUploadId());
        body.append("photos", file, file.name);
        try {
          await api("/api/staff/student-albums", { method: "POST", body });
        } catch (error) {
          failed.push({ file, message: error.message });
          if (error.status === 409) break;
        }
        uploadBar.value = index + 1;
      }
      uploading = false;
      uploadSubmit.disabled = false;
      const added = accepted.length - failed.length;
      const parts = [`${added} photo${added === 1 ? "" : "s"} added to ${studentName}'s ${englishMonth(month)} album.`];
      if (failed.length) parts.push(`${failed.length} failed (${failed[0].message}). Select them again to retry.`);
      if (rejected.length) parts.push(`${rejected.length} skipped: wrong file type or over 20 MB.`);
      uploadNote.textContent = parts.join(" ");
      if (!failed.length) {
        uploadForm.elements.photos.value = "";
        clearPreview();
        uploadProgress.hidden = true;
      }
      await loadAlbums();
    });

    // ----- Students -----

    function familyMessage(credential) {
      return [
        "保護者の皆さまへ　フォトアルバム開始のお知らせ",
        "",
        "いつもLuana English Schoolをご利用いただき、ありがとうございます。",
        "",
        "このたび、レッスン中のお子さまの様子をご覧いただける「フォトアルバム」を開始いたしました。毎月末に、その月のお子さまの写真を掲載します。ご覧いただけるのは、ご自身のお子さまの写真のみです。",
        "",
        "【ご利用方法】",
        `ページ：${credential.url}`,
        `ログインID：${credential.loginId}`,
        `パスワード：${credential.password}`,
        "",
        "上記のページを開き、ログインIDとパスワードを入力してください。写真は1枚ずつ、または10枚までまとめて保存できます。一度ログインすると、同じ端末では30日間ログインしたままご覧いただけます。",
        "",
        "【ご注意】",
        "・翌月の写真が掲載されると、前の月の写真はご覧いただけなくなります。気に入った写真は、お早めに保存してください。",
        "・ログインIDとパスワードは、ご家族以外の方には共有しないようお願いいたします。",
        "・パスワードがわからなくなった場合は、お気軽にご連絡ください。新しいパスワードをお送りします。",
        "",
        "今後ともどうぞよろしくお願いいたします。",
        "",
        "Luana English School"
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
          if (!window.confirm(`Delete ${student.name}? Their login and all of their photos are permanently deleted. This cannot be undone.`)) return;
          studentListNote.textContent = "Deleting…";
          try {
            await api(`/api/staff/students/${encodeURIComponent(student.id)}`, { method: "DELETE" });
            await Promise.all([loadStudents(), loadAlbums()]);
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
        fillStudentPicker();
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
        await Promise.all([loadStudents(), loadAlbums()]);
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
    manageFilter.addEventListener("change", renderAlbums);
    byId("class-refresh").addEventListener("click", loadAlbums);
    fillMonthOptions();

    async function openDashboard() {
      login.hidden = true;
      app.hidden = false;
      showPanel("manage");
      await Promise.all([loadAlbums(), loadStudents()]);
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
