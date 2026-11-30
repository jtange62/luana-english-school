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

  const VIDEO_NAME_PATTERN = /\.(?:mp4|mov|m4v|webm|3gp|mpe?g)$/i;
  const MAX_VIDEO_BYTES = 2 * 1024 * 1024 * 1024;

  function isVideoFile(file) {
    return String(file.type || "").startsWith("video/") || VIDEO_NAME_PATTERN.test(file.name || "");
  }

  function countVideos(items) {
    return items.filter(item => item.kind === "video").length;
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
        const videos = countVideos(album.photos);
        const stills = album.photos.length - videos;
        card.className = "post-card";
        card.innerHTML = `
          <div class="post-text">
            <h3>${escapeText(japaneseMonth(album.month))}の${videos ? "写真・動画" : "写真"}</h3>
            <ul class="class-post-meta">
              ${stills ? `<li>写真${stills}枚</li>` : ""}
              ${videos ? `<li>動画${videos}本</li>` : ""}
              <li>翌月分の掲載まで公開</li>
            </ul>
          </div>
          <div class="photo-grid"></div>
        `;
        appendPhotoGrid(card, album.photos.map(photo => ({ ...photo, alt: photo.kind === "video" ? "お子さまの動画" : "お子さまの写真" })));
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
    let videoSetup = { configured: false, connected: false };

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
      uploadMonth.innerHTML = [[current, "this month"], [last, "last month"]].map(([month, note]) =>
        `<option value="${month}">${escapeText(englishMonth(month))} (${note})</option>`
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
        : `<option value="">${filter ? "No children in this class" : "No children yet. Go to 1. Add a child"}</option>`;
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
        uploadWarning.textContent = `This child already has photos for ${englishMonth(newer[0].month)}. Please choose ${englishMonth(newer[0].month)} for Month.`;
        uploadWarning.hidden = false;
        uploadSubmit.disabled = true;
      } else if (older.length) {
        const count = older.reduce((total, album) => total + album.photos.length, 0);
        uploadWarning.textContent = `This is normal: when you upload, this child's ${englishMonth(older[0].month)} photos (${count}) will be removed. The family will see only the new ${englishMonth(month)} photos.`;
        uploadWarning.hidden = false;
      }
    }

    // ----- Albums -----

    function mediaCount(items) {
      const videos = countVideos(items);
      const stills = items.length - videos;
      return [
        stills ? `${stills} photo${stills === 1 ? "" : "s"}` : "",
        videos ? `${videos} video${videos === 1 ? "" : "s"}` : ""
      ].filter(Boolean).join(", ") || "0 photos";
    }

    function renderAlbums() {
      const visible = albums.filter(album => !manageFilter.value || album.student.classes.includes(manageFilter.value));
      manageList.innerHTML = "";
      if (!visible.length) {
        manageList.innerHTML = `<p class="class-empty">No photos yet. Go to <strong>2. Add photos</strong>.</p>`;
        return;
      }
      visible.forEach(album => {
        const card = document.createElement("article");
        card.className = "class-day-card";
        card.innerHTML = `
          <div class="class-day-heading">
            <div>
              <h3>${escapeText(album.student.name)} · ${escapeText(englishMonth(album.month))}</h3>
              <p>${mediaCount(album.photos)}${album.student.classes.length ? ` · ${escapeText(album.student.classes.map(classLabel).join(", "))}` : ""}</p>
            </div>
            <div class="class-day-actions">
              <button type="button" class="is-quiet" data-action="add">Add more photos</button>
              <button type="button" class="is-quiet" data-action="open">See or delete photos</button>
              <button type="button" class="is-danger" data-action="delete-album">Delete all</button>
            </div>
          </div>
          <div class="class-day-thumbs">
            ${album.photos.slice(0, 8).map((photo, index) => `<button type="button" class="class-day-thumb" data-index="${index}" aria-label="Open ${photo.kind === "video" ? "video" : "photo"} ${index + 1}"><img src="${escapeAttribute(photo.thumbnailUrl)}" alt="" loading="lazy" decoding="async">${videoBadge(photo)}</button>`).join("")}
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
          openGallery(album.photos, null, { action: "delete", browseFirst: true, onChanged: loadAlbums });
        });
        card.querySelectorAll(".class-day-thumb").forEach(button => {
          button.addEventListener("click", () => {
            openGallery(album.photos, Number(button.dataset.index), { action: "delete", browseFirst: true, onChanged: loadAlbums });
          });
        });
        card.querySelector("[data-action=delete-album]").addEventListener("click", async () => {
          const label = `${album.student.name}, ${englishMonth(album.month)}`;
          if (!window.confirm(`Delete all ${album.photos.length} photos for ${label}?\n\nYou cannot undo this.\n\n${label}の写真${album.photos.length}枚をすべて削除しますか？元に戻せません。`)) return;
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
        manageNote.textContent = "The photos did not load. Please check the internet, then press Refresh.";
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
        if (isVideoFile(file)) {
          const tile = document.createElement("span");
          tile.className = "preview-video";
          tile.textContent = "▶ Video";
          uploadPreview.append(tile);
          return;
        }
        const url = URL.createObjectURL(file);
        previewUrls.push(url);
        const image = document.createElement("img");
        image.src = url;
        image.alt = "";
        uploadPreview.append(image);
      });
      uploadNote.textContent = files.length ? `${mediaCount(files.map(file => ({ kind: isVideoFile(file) ? "video" : "photo" })))} chosen. Now press Upload photos.` : "";
      if (files.some(isVideoFile) && !videoSetup.connected) {
        uploadNote.textContent += " Videos are not turned on yet, so only the photos will upload.";
      }
    });

    uploadClassFilter.addEventListener("change", fillStudentPicker);
    uploadStudent.addEventListener("change", updateUploadWarning);
    uploadMonth.addEventListener("change", updateUploadWarning);

    uploadForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (uploading) return;
      const studentId = uploadStudent.value;
      if (!studentId) {
        uploadNote.textContent = "Please choose a child. If the child is not in the list, go to 1. Add a child first.";
        return;
      }
      const files = [...uploadForm.elements.photos.files];
      const accepted = files.filter(file => !isVideoFile(file) && validUploadPhoto(file));
      const videos = videoSetup.connected
        ? files.filter(file => isVideoFile(file) && file.size <= MAX_VIDEO_BYTES)
        : [];
      const videosOff = videoSetup.connected ? [] : files.filter(isVideoFile);
      const rejected = files.filter(file => !accepted.includes(file) && !videos.includes(file) && !videosOff.includes(file));
      if (!accepted.length && !videos.length) {
        uploadNote.textContent = videosOff.length
          ? "Videos are not turned on yet. Please ask the person who made the website."
          : "These files cannot be used. Please choose photos (each smaller than 20 MB) or videos (each smaller than 2 GB).";
        return;
      }
      const month = uploadMonth.value;
      const studentName = uploadStudent.selectedOptions[0]?.textContent || "this child";
      if (!uploadWarning.hidden && !window.confirm(uploadWarning.textContent + "\n\nPress OK to upload.\n\nアップロードすると、このお子さまの前の月の写真は消えます（通常どおりです）。よろしければOKを押してください。")) return;
      uploading = true;
      uploadSubmit.disabled = true;
      uploadProgress.hidden = false;
      uploadBar.max = accepted.length + videos.length;
      uploadBar.value = 0;
      const failed = [];
      for (let index = 0; index < accepted.length; index += 1) {
        const file = accepted[index];
        uploadLabel.textContent = `${index + 1} / ${accepted.length}`;
        uploadNote.textContent = "Uploading… Please wait. Do not close this page. / アップロード中です。このページを閉じないでください。";
        const body = new FormData();
        body.set("student", studentId);
        body.set("month", month);
        body.set("upload_id", newUploadId());
        body.append("photos", file, file.name);
        try {
          await api("/api/staff/student-albums", { method: "POST", body });
        } catch (error) {
          failed.push({ file, message: error.message, stop: error.status === 409 });
          if (error.status === 409) break;
        }
        uploadBar.value = index + 1;
      }
      let videosAdded = 0;
      if (!failed.some(entry => entry.stop)) {
        for (let index = 0; index < videos.length; index += 1) {
          const file = videos[index];
          const step = accepted.length + index;
          const show = fraction => {
            uploadBar.value = step + fraction;
            uploadLabel.textContent = `Video ${index + 1} / ${videos.length}: ${Math.floor(fraction * 100)}%`;
          };
          show(0);
          uploadNote.textContent = "Uploading video… Please wait. Do not close this page. / 動画をアップロード中です。このページを閉じないでください。";
          try {
            await uploadVideo(file, studentId, month, show);
            videosAdded += 1;
          } catch (error) {
            failed.push({ file, message: error.message, video: true });
            if (error.status === 409) break;
          }
          uploadBar.value = step + 1;
        }
      }
      uploading = false;
      uploadSubmit.disabled = false;
      const photosAdded = accepted.length - failed.filter(entry => !entry.video).length;
      const addedText = mediaCount([
        ...Array(photosAdded).fill({ kind: "photo" }),
        ...Array(videosAdded).fill({ kind: "video" })
      ]);
      const parts = [failed.length
        ? `${addedText} added for ${studentName}.`
        : `Done! ${addedText} added for ${studentName} (${englishMonth(month)}). Now choose the next child. / 完了しました。次のお子さまを選んでください。`];
      if (failed.length) parts.push(`${failed.length} file${failed.length === 1 ? "" : "s"} did not upload (${failed[0].message}). Please choose ${failed.length === 1 ? "it" : "them"} again and press Upload photos.`);
      if (videosAdded) parts.push("New videos can take a few minutes before they play. / 動画は再生できるまで数分かかることがあります。");
      if (videosOff.length) parts.push(`${videosOff.length} video${videosOff.length === 1 ? " was" : "s were"} skipped: videos are not turned on yet.`);
      if (rejected.length) parts.push(`${rejected.length} file${rejected.length === 1 ? " was" : "s were"} skipped (not a photo or video, or too big).`);
      uploadNote.textContent = parts.join(" ");
      if (!failed.length) {
        uploadForm.elements.photos.value = "";
        clearPreview();
        uploadProgress.hidden = true;
      }
      await loadAlbums();
    });

    // Videos go to Google Drive in pieces: the Worker can only take 100 MB per
    // request, and phone videos are often bigger than that.
    async function uploadVideo(file, studentId, month, onProgress) {
      const start = await api("/api/staff/student-videos/start", {
        method: "POST",
        body: JSON.stringify({ student: studentId, month, filename: file.name, size: file.size, type: file.type })
      });
      const chunkBytes = start.chunkBytes;
      let offset = 0;
      let fileId = "";
      let retries = 0;
      while (!fileId) {
        const end = Math.min(offset + chunkBytes, file.size);
        let result;
        try {
          result = await api(`/api/staff/student-videos/chunk?offset=${offset}`, {
            method: "PUT",
            headers: { "content-type": "application/octet-stream", "x-upload-session": start.session },
            body: file.slice(offset, end)
          });
        } catch (error) {
          if (error.status === 400 || error.status === 409 || error.status === 410 || retries >= 4) throw error;
          retries += 1;
          await new Promise(resolve => window.setTimeout(resolve, 2000 * retries));
          continue;
        }
        if (result.done) {
          fileId = result.fileId;
          break;
        }
        const next = typeof result.next === "number" ? result.next : end;
        if (next <= offset) {
          if (retries >= 4) throw new Error("The video stopped uploading. Please try again.");
          retries += 1;
        } else {
          retries = 0;
        }
        offset = next;
        onProgress(offset / file.size);
      }
      onProgress(1);
      await api("/api/staff/student-videos/finish", {
        method: "POST",
        body: JSON.stringify({ session: start.session, fileId })
      });
    }

    async function loadVideoStatus() {
      const banner = byId("class-video-banner");
      try {
        videoSetup = await api("/api/staff/videos/status");
      } catch {
        videoSetup = { configured: false, connected: false };
      }
      banner.hidden = videoSetup.connected;
      byId("class-video-connect").hidden = !videoSetup.configured;
    }

    function showDriveResult() {
      const params = new URLSearchParams(window.location.search);
      const result = params.get("drive");
      if (!result) return;
      const messages = {
        connected: "Google Drive is connected. Videos are turned on. / Googleドライブに接続しました。",
        cancelled: "Google Drive was not connected (cancelled).",
        failed: "Google Drive did not connect. Please try again."
      };
      uploadNote.textContent = messages[result] || "";
      params.delete("drive");
      const query = params.toString();
      window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
    }

    // ----- Students -----

    function familyMessage(credential) {
      const intro = credential.isReset
        ? [
          "保護者の皆さまへ　フォトアルバム　新しいパスワードのお知らせ",
          "",
          "いつもLuana English Schoolをご利用いただき、ありがとうございます。",
          "",
          "フォトアルバムの新しいパスワードをお送りします。以前のパスワードはご利用いただけなくなりました。"
        ]
        : [
          "保護者の皆さまへ　フォトアルバム開始のお知らせ",
          "",
          "いつもLuana English Schoolをご利用いただき、ありがとうございます。",
          "",
          "このたび、レッスン中のお子さまの様子をご覧いただける「フォトアルバム」を開始いたしました。毎月末に、その月のお子さまの写真を掲載します。ご覧いただけるのは、ご自身のお子さまの写真のみです。"
        ];
      return [
        ...intro,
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

    function showCredential(student, password, title, isReset = false) {
      lastCredential = {
        url: `${window.location.origin}/class-photos`,
        loginId: student.loginId,
        password,
        isReset
      };
      byId("credential-line").href = `https://line.me/R/share?text=${encodeURIComponent(familyMessage(lastCredential))}`;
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
        byId("credential-note").textContent = "Copied. Open LINE or email, paste the message, and send it to the family.";
      } catch {
        byId("credential-note").textContent = "Copy did not work here. Please press Send on LINE.";
      }
    });

    byId("credential-close").addEventListener("click", () => {
      lastCredential = null;
      byId("credential-password").textContent = "";
      byId("credential-line").href = "#";
      credentialCard.hidden = true;
      studentFormNote.textContent = "Finished. Add the next child, or go to 2. Add photos.";
    });

    function resetStudentForm() {
      editingStudentId = "";
      studentForm.reset();
      byId("student-form-title").textContent = "New child";
      byId("student-submit").textContent = "Make login";
      byId("student-cancel").hidden = true;
    }

    byId("student-cancel").addEventListener("click", () => {
      resetStudentForm();
      studentFormNote.textContent = "";
    });

    function renderStudents() {
      studentList.innerHTML = "";
      if (!students.length) {
        studentList.innerHTML = `<p class="class-empty">No children yet. Add the first child above.</p>`;
        return;
      }
      students.forEach(student => {
        const row = document.createElement("article");
        const active = student.status === "active";
        row.className = `student-row${active ? "" : " is-inactive"}`;
        row.innerHTML = `
          <div>
            <h4>${escapeText(student.name)}${active ? "" : " (paused: the family cannot see photos)"}</h4>
            <p>Login ID <code>${escapeText(student.loginId)}</code> · ${escapeText(student.classes.map(classLabel).join(", "))}${student.locked ? " · Locked: wrong password too many times. Wait 15 minutes, or press New password." : ""}</p>
          </div>
          <div class="student-row-actions">
            <button type="button" class="is-quiet" data-action="edit">Edit</button>
            <button type="button" class="is-quiet" data-action="reset">New password</button>
            <button type="button" class="is-quiet" data-action="toggle">${active ? "Pause" : "Turn on again"}</button>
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
          byId("student-submit").textContent = "Save";
          byId("student-cancel").hidden = false;
          studentFormNote.textContent = "";
          studentForm.scrollIntoView({ block: "nearest" });
          studentForm.elements.name.focus();
        });
        row.querySelector("[data-action=reset]").addEventListener("click", async () => {
          if (!window.confirm(`Make a new password for ${student.name}?\n\nThe old password will stop working. After this, send the new message to the family.\n\n新しいパスワードを作りますか？古いパスワードは使えなくなります。このあと、新しいメッセージをご家族に送ってください。`)) return;
          await changeStudent(student, { resetPassword: true }, "New password", true);
        });
        row.querySelector("[data-action=toggle]").addEventListener("click", async () => {
          if (active && !window.confirm(`Pause ${student.name}?\n\nThe family cannot see photos until you press Turn on again. Nothing is deleted.\n\n一時停止しますか？「Turn on again」を押すまで、ご家族は写真を見られません。写真は消えません。`)) return;
          await changeStudent(student, { status: active ? "inactive" : "active" });
        });
        row.querySelector("[data-action=delete]").addEventListener("click", async () => {
          if (!window.confirm(`Delete ${student.name}?\n\nThis deletes the login and ALL photos for this child. You cannot undo this.\n\n削除しますか？このお子さまのログインと写真がすべて消えます。元に戻せません。`)) return;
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

    async function changeStudent(student, changes, credentialTitle, isReset = false) {
      studentListNote.textContent = "Saving…";
      try {
        const data = await api(`/api/staff/students/${encodeURIComponent(student.id)}`, {
          method: "PATCH",
          body: JSON.stringify(changes)
        });
        if (data.password) showCredential(data.student, data.password, credentialTitle, isReset);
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
        studentListNote.textContent = "The list of children did not load. Please check the internet, then open this page again.";
      }
    }

    studentForm.addEventListener("submit", async event => {
      event.preventDefault();
      const name = studentForm.elements.name.value.trim();
      const chosen = [...studentForm.querySelectorAll("input[name=classes]:checked")].map(input => input.value);
      if (!chosen.length) {
        studentFormNote.textContent = "Please tick the child's class.";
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
          showCredential(data.student, data.password, "Login made");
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
      await Promise.all([loadAlbums(), loadStudents(), loadVideoStatus()]);
      // New page: start at step 1. Once children exist, the usual job is adding photos.
      showPanel(students.length || new URLSearchParams(window.location.search).has("drive") ? "upload" : "students");
      showDriveResult();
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
        loginNote.textContent = error.status === 401
          ? "That password is not correct. Please try again."
          : "Sign in did not work. Please check the internet and try again.";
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
