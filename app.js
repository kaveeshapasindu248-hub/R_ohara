/* R_ohara — modular visual novel engine
 * Uploaded media is persisted as Blob values in IndexedDB. Object URLs are
 * created only for playback and are revoked when no longer needed.
 */
(() => {
  "use strict";

  const DB_NAME = "r_ohara_media";
  const DB_VERSION = 1;
  const MEDIA_STORE = "media";
  const DATA_KEY = "r_ohara_story_v1";
  const $ = id => document.getElementById(id);
  const screens = ["splashScreen", "menuScreen", "gameScreen"];
  const state = {
    data: null, db: null, objectUrls: new Set(), chapterIndex: 0,
    sceneIndex: 0, currentChapter: 0, fit: "contain", uiVisible: true,
    typingTimer: null, typingToken: 0, audioContextUnlocked: false,
    menuMuted: [false, false, false, false], activeMenuIndex: 0,
    bgm: null, currentVideo: null, currentBackdropVideo: null, saveAction: "save", toastTimer: null,
    creatorUnlocked: true, editingSceneId: null
  };

  const defaultData = () => ({
    version: 1,
    splashMediaId: null,
    chapters: Array.from({ length: 4 }, (_, i) => ({
      id: `chapter-${i + 1}`, title: ["First Light", "Between Moments", "The Turning Point", "After the Rain"][i],
      menuVideoId: null, bgmId: null,
      scenes: [
        { id: makeId(), type: "dialogue", speaker: "Narrator", text: `Chapter ${i + 1} begins here. Add your own images, videos, dialogue and choices in Creator Studio.`, mediaId: null, mediaType: null },
        { id: makeId(), type: "dialogue", speaker: "Reina", text: "Every story begins with a single moment.", mediaId: null, mediaType: null },
        { id: makeId(), type: "dialogue", speaker: "Abinu", text: "Then let's see where this one leads.", mediaId: null, mediaType: null }
      ]
    }))
  });

  function makeId() { return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`; }
  function showToast(message) {
    const el = $("toast"); el.textContent = message; el.classList.add("show");
    clearTimeout(state.toastTimer); state.toastTimer = setTimeout(() => el.classList.remove("show"), 2500);
  }
  function showScreen(id) { screens.forEach(s => $(s).hidden = s !== id); }
  function openDb() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(MEDIA_STORE)) db.createObjectStore(MEDIA_STORE, { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  function dbRequest(mode, operation) {
    return new Promise((resolve, reject) => {
      const tx = state.db.transaction(MEDIA_STORE, mode);
      const store = tx.objectStore(MEDIA_STORE);
      const request = operation(store);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      tx.onerror = () => reject(tx.error);
    });
  }
  async function putMedia(file) {
    if (!file) return null;
    const id = makeId();
    await dbRequest("readwrite", store => store.put({ id, blob: file.slice(0, file.size, file.type), name: file.name, type: file.type, size: file.size }));
    return id;
  }
  async function getMedia(id) {
    if (!id) return null;
    return dbRequest("readonly", store => store.get(id));
  }
  async function deleteMedia(id) {
    if (!id) return;
    await dbRequest("readwrite", store => store.delete(id));
  }
  async function mediaUrl(id) {
    const record = await getMedia(id);
    if (!record || !record.blob) return null;
    const url = URL.createObjectURL(record.blob);
    state.objectUrls.add(url);
    return url;
  }
  function revokeUrl(url) {
    if (url && state.objectUrls.has(url)) { URL.revokeObjectURL(url); state.objectUrls.delete(url); }
  }
  function revokeAllUrls() { state.objectUrls.forEach(url => URL.revokeObjectURL(url)); state.objectUrls.clear(); }
  function persist() { localStorage.setItem(DATA_KEY, JSON.stringify(state.data)); }
  function loadData() {
    try {
      const raw = localStorage.getItem(DATA_KEY);
      if (!raw) return defaultData();
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed.chapters) || parsed.chapters.length !== 4) return defaultData();
      parsed.chapters.forEach(ch => { if (!Array.isArray(ch.scenes)) ch.scenes = []; });
      return parsed;
    } catch { return defaultData(); }
  }
  function activeChapter() { return state.data.chapters[state.currentChapter]; }
  function activeScene() { return activeChapter()?.scenes[state.sceneIndex]; }

  async function setMediaElement(container, id, type, backdrop = false, loop = false) {
    container.replaceChildren();
    if (!id) {
      if (!backdrop) { const empty = document.createElement("div"); empty.className = "media-empty"; empty.textContent = "Add a scene image or video in Creator Studio"; container.append(empty); }
      return null;
    }
    const url = await mediaUrl(id);
    if (!url) return null;
    if (type?.startsWith("video/")) {
      const video = document.createElement("video");
      video.src = url; video.autoplay = true; video.playsInline = true;
      video.setAttribute("playsinline", ""); video.loop = !!loop;
      video.muted = backdrop; video.controls = false; video.preload = "auto";
      container.append(video);
      const play = () => video.play().catch(() => {});
      video.addEventListener("canplay", play, { once: true }); play();
      if (!backdrop) state.currentVideo = video;
      return video;
    }
    const img = document.createElement("img"); img.src = url; img.alt = "Story scene";
    container.append(img); return img;
  }

  async function renderSplash() {
    $("splashArt").style.backgroundImage = "";
    if (state.data.splashMediaId) {
      const url = await mediaUrl(state.data.splashMediaId);
      if (url) $("splashArt").style.backgroundImage = `url("${url}")`;
    }
    $("loadingBar").style.width = "0%";
    showScreen("splashScreen");
    let progress = 0;
    const timer = setInterval(() => {
      progress = Math.min(100, progress + 8 + Math.random() * 13);
      $("loadingBar").style.width = `${progress}%`;
      if (progress >= 100) { clearInterval(timer); $("startButton").hidden = false; }
    }, 90);
  }
  function unlockAudio() {
    state.audioContextUnlocked = true;
    [state.bgm, ...Array.from(document.querySelectorAll("video,audio"))].filter(Boolean).forEach(media => {
      if (media === state.bgm || media instanceof HTMLVideoElement) media.play?.().catch(() => {});
    });
  }
  async function renderMenu() {
    stopGameplayAudio();
    showScreen("menuScreen");
    const carousel = $("chapterCarousel"); carousel.replaceChildren();
    for (let i = 0; i < 4; i++) {
      const chapter = state.data.chapters[i];
      const card = document.createElement("article");
      card.className = `chapter-card${i === state.activeMenuIndex ? " active" : ""}`;
      card.dataset.index = i;
      if (chapter.menuVideoId) {
        const record = await getMedia(chapter.menuVideoId);
        if (record?.blob) {
          const url = URL.createObjectURL(record.blob); state.objectUrls.add(url);
          const video = document.createElement("video"); video.src = url; video.loop = true; video.autoplay = true; video.playsInline = true;
          video.setAttribute("playsinline", ""); video.preload = "auto"; video.muted = true;
          video.addEventListener("loadeddata", () => video.play().catch(() => {}), { once: true });
          card.append(video);
        }
      }
      if (!card.querySelector("video")) { const fallback = document.createElement("div"); fallback.className = "card-fallback"; card.append(fallback); }
      const content = document.createElement("div"); content.className = "card-content";
      const index = document.createElement("div"); index.className = "card-index"; index.textContent = `CHAPTER 0${i + 1}`;
      const title = document.createElement("h2"); title.textContent = chapter.title;
      content.append(index, title);
      const actions = document.createElement("div"); actions.className = "card-actions";
      const mute = document.createElement("button"); mute.type = "button"; mute.textContent = state.menuMuted[i] ? "♩̸" : "♫"; mute.title = "Mute / unmute this card";
      mute.addEventListener("click", e => { e.stopPropagation(); state.menuMuted[i] = !state.menuMuted[i]; updateMenuAudio(); mute.textContent = state.menuMuted[i] ? "♩̸" : "♫"; });
      actions.append(mute); card.append(content, actions);
      card.addEventListener("click", () => { state.currentChapter = i; state.sceneIndex = 0; startChapter(); });
      carousel.append(card);
    }
    updateMenuAudio();
    renderDots();
    requestAnimationFrame(() => {
      const card = carousel.children[state.activeMenuIndex];
      if (card) carousel.scrollTo({ left: card.offsetLeft - (carousel.clientWidth - card.clientWidth) / 2, behavior: "instant" });
    });
  }
  function updateMenuAudio() {
    const cards = [...$("chapterCarousel").children];
    cards.forEach((card, i) => {
      const video = card.querySelector("video");
      if (!video) return;
      const active = i === state.activeMenuIndex;
      video.muted = !active || state.menuMuted[i];
      video.volume = active && !state.menuMuted[i] ? 1 : 0;
      if (video.paused) video.play().catch(() => {});
    });
  }
  function renderDots() {
    const dots = $("carouselDots"); dots.replaceChildren();
    for (let i = 0; i < 4; i++) {
      const b = document.createElement("button"); b.className = i === state.activeMenuIndex ? "active" : "";
      b.setAttribute("aria-label", `Go to chapter ${i + 1}`);
      b.addEventListener("click", () => scrollToCard(i)); dots.append(b);
    }
  }
  function scrollToCard(index) {
    state.activeMenuIndex = Math.max(0, Math.min(3, index));
    const card = $("chapterCarousel").children[state.activeMenuIndex];
    if (card) $("chapterCarousel").scrollTo({ left: card.offsetLeft - ($("chapterCarousel").clientWidth - card.clientWidth) / 2, behavior: "smooth" });
    [...$("chapterCarousel").children].forEach((c, i) => c.classList.toggle("active", i === state.activeMenuIndex));
    updateMenuAudio(); renderDots();
  }
  let scrollDebounce;
  $("chapterCarousel").addEventListener("scroll", () => {
    clearTimeout(scrollDebounce);
    scrollDebounce = setTimeout(() => {
      const carousel = $("chapterCarousel"), center = carousel.scrollLeft + carousel.clientWidth / 2;
      let best = 0, distance = Infinity;
      [...carousel.children].forEach((card, i) => { const d = Math.abs(card.offsetLeft + card.clientWidth / 2 - center); if (d < distance) { distance = d; best = i; } });
      state.activeMenuIndex = best;
      [...carousel.children].forEach((c, i) => c.classList.toggle("active", i === best));
      updateMenuAudio(); renderDots();
    }, 80);
  }, { passive: true });
  $("prevCard").addEventListener("click", () => scrollToCard(state.activeMenuIndex - 1));
  $("nextCard").addEventListener("click", () => scrollToCard(state.activeMenuIndex + 1));

  function stopGameplayAudio() {
    if (state.bgm) { state.bgm.pause(); state.bgm.removeAttribute("src"); state.bgm.load(); state.bgm = null; }
    if (state.currentVideo) { state.currentVideo.pause(); state.currentVideo.removeAttribute("src"); state.currentVideo.load(); state.currentVideo = null; }
    if (state.currentBackdropVideo) { state.currentBackdropVideo.pause(); state.currentBackdropVideo.removeAttribute("src"); state.currentBackdropVideo.load(); state.currentBackdropVideo = null; }
  }
  async function startChapter() {
    if (!activeChapter().scenes.length) { showToast("This chapter has no scenes yet."); return; }
    showScreen("gameScreen");
    if (screen.orientation?.lock) screen.orientation.lock("landscape").catch(() => {});
    $("gameChapterLabel").textContent = activeChapter().title.toUpperCase();
    state.fit = "contain"; $("stageMedia").classList.remove("fill");
    await renderScene();
  }
  async function setBgmForChapter() {
    const chapter = activeChapter();
    if (state.bgm?._mediaId === chapter.bgmId) return;
    if (state.bgm) { state.bgm.pause(); state.bgm = null; }
    if (!chapter.bgmId) return;
    const record = await getMedia(chapter.bgmId); if (!record?.blob) return;
    const url = URL.createObjectURL(record.blob); state.objectUrls.add(url);
    const audio = new Audio(url); audio.loop = true; audio.preload = "auto"; audio._mediaId = chapter.bgmId; state.bgm = audio;
  }
  async function renderScene() {
    const chapter = activeChapter(), scene = activeScene();
    if (!scene) { showToast("End of chapter."); return; }
    if (state.typingTimer) clearInterval(state.typingTimer);
    state.typingToken++;
    if (state.currentVideo) { state.currentVideo.pause(); state.currentVideo = null; }
    if (state.currentBackdropVideo) { state.currentBackdropVideo.pause(); state.currentBackdropVideo = null; }
    await setBgmForChapter();
    $("stageMedia").replaceChildren(); $("stageBackdrop").style.backgroundImage = "";
    if (scene.mediaId) {
      const record = await getMedia(scene.mediaId);
      if (record?.blob) {
        const url = URL.createObjectURL(record.blob); state.objectUrls.add(url);
        if (scene.mediaType?.startsWith("video/")) {
          if (state.bgm) state.bgm.pause();
          const back = document.createElement("video"); back.src = url; back.loop = true; back.autoplay = true; back.playsInline = true; back.muted = true; back.className = "back-video"; back.preload = "auto";
          $("stageBackdrop").append(back); state.currentBackdropVideo = back;
          const front = document.createElement("video"); front.src = url; front.loop = true; front.autoplay = true; front.playsInline = true; front.setAttribute("playsinline", ""); front.muted = false; front.className = "front-video"; front.preload = "auto";
          $("stageMedia").append(front); state.currentVideo = front; front.play().catch(() => {});
        } else {
          $("stageBackdrop").style.backgroundImage = `url("${url}")`;
          const img = document.createElement("img"); img.src = url; img.alt = "Story scene"; $("stageMedia").append(img);
          if (state.bgm) state.bgm.play().catch(() => {});
        }
      } else if (state.bgm) state.bgm.play().catch(() => {});
    } else if (state.bgm) state.bgm.play().catch(() => {});
    $("stageMedia").classList.toggle("fill", state.fit === "cover");
    $("speakerName").textContent = scene.speaker || "Narrator";
    $("speakerName").style.color = scene.speaker === "Reina" ? "#e7a0b2" : scene.speaker === "Abinu" ? "#8fb9e8" : "#d6b28a";
    $("sceneCounter").textContent = `SCENE ${state.sceneIndex + 1} / ${chapter.scenes.length}`;
    $("choices").hidden = scene.type !== "decision";
    $("choices").replaceChildren();
    $("advanceHint").hidden = scene.type === "decision";
    typeText(scene.text || "");
    if (scene.type === "decision") {
      (scene.choices || []).forEach(choice => {
        const button = document.createElement("button"); button.className = "choice-button"; button.textContent = choice.text || "Choice";
        button.addEventListener("click", e => { e.stopPropagation(); const target = Number(choice.target); if (target >= 1 && target <= chapter.scenes.length) { state.sceneIndex = target - 1; renderScene(); } });
        $("choices").append(button);
      });
    }
    $("gameHud").hidden = !state.uiVisible; $("revealUi").hidden = state.uiVisible;
  }
  function typeText(text) {
    const target = $("dialogueText"), token = ++state.typingToken;
    target.textContent = ""; let index = 0;
    const speed = Number($("textSpeed").value);
    const tick = () => {
      if (token !== state.typingToken) return;
      index = Math.min(text.length, index + 1); target.textContent = text.slice(0, index);
      if (index >= text.length) { clearInterval(state.typingTimer); state.typingTimer = null; }
    };
    state.typingTimer = setInterval(tick, Math.max(8, 85 - speed));
  }
  function advanceScene() {
    const scene = activeScene(); if (!scene || scene.type === "decision") return;
    if (state.typingTimer) { clearInterval(state.typingTimer); state.typingTimer = null; $("dialogueText").textContent = scene.text || ""; state.typingToken++; return; }
    if (state.sceneIndex < activeChapter().scenes.length - 1) { state.sceneIndex++; renderScene(); }
    else showToast("End of chapter — use Home to return to the menu.");
  }
  $("stage").addEventListener("click", e => {
    if (e.target.closest("button") || e.target.closest(".dialogue-box .choices")) return;
    if (!state.uiVisible) { state.uiVisible = true; $("gameHud").hidden = false; $("revealUi").hidden = true; return; }
    if (e.target.closest(".dialogue-box") && e.target.closest("button")) return;
    advanceScene();
  });
  $("hideUiButton").addEventListener("click", () => { state.uiVisible = false; $("gameHud").hidden = true; $("revealUi").hidden = false; });
  $("revealUi").addEventListener("click", () => { state.uiVisible = true; $("gameHud").hidden = false; $("revealUi").hidden = true; });
  $("fitButton").addEventListener("click", () => { state.fit = state.fit === "contain" ? "cover" : "contain"; $("stageMedia").classList.toggle("fill", state.fit === "cover"); $("fitButton").textContent = state.fit === "contain" ? "▣" : "▧"; });
  $("rewindButton").addEventListener("click", () => { state.sceneIndex = Math.max(0, state.sceneIndex - 1); renderScene(); });
  $("homeButton").addEventListener("click", () => { stopGameplayAudio(); revokeAllUrls(); if (screen.orientation?.unlock) screen.orientation.unlock(); renderMenu(); });
  $("textSpeed").addEventListener("input", () => { const s = activeScene(); if (s) typeText(s.text || ""); });

  function showSlots(action) {
    state.saveAction = action; $("slotTitle").textContent = action === "save" ? "Save progress" : "Load progress";
    const wrap = $("slotButtons"); wrap.replaceChildren();
    for (let i = 1; i <= 3; i++) {
      const key = `r_ohara_slot_${i}`, saved = localStorage.getItem(key);
      const button = document.createElement("button"); button.textContent = saved ? `Slot ${i} · ${new Date(JSON.parse(saved).savedAt).toLocaleString()}` : `Slot ${i} · Empty`;
      button.addEventListener("click", () => {
        if (action === "save") {
          localStorage.setItem(key, JSON.stringify({ chapter: state.currentChapter, scene: state.sceneIndex, savedAt: Date.now() })); showToast(`Saved to slot ${i}.`);
        } else if (saved) {
          const data = JSON.parse(saved); state.currentChapter = data.chapter; state.sceneIndex = Math.min(data.scene, Math.max(0, activeChapter().scenes.length - 1)); startChapter(); showToast(`Loaded slot ${i}.`);
        } else showToast("That slot is empty.");
        $("slotDialog").close();
      }); wrap.append(button);
    }
    $("slotDialog").showModal();
  }
  $("saveButton").addEventListener("click", () => showSlots("save"));
  $("loadButton").addEventListener("click", () => showSlots("load"));

  function renderChapterEditors() {
    const root = $("chapterEditors"); root.replaceChildren();
    state.data.chapters.forEach((chapter, i) => {
      const row = document.createElement("div"); row.className = "chapter-edit-row";
      const input = document.createElement("input"); input.type = "text"; input.value = chapter.title; input.setAttribute("aria-label", `Chapter ${i + 1} title`);
      input.addEventListener("change", () => { chapter.title = input.value.trim() || `Chapter ${i + 1}`; persist(); });
      const label = document.createElement("label"); label.className = "file-label"; label.textContent = "Menu video";
      const file = document.createElement("input"); file.type = "file"; file.accept = "video/*"; file.addEventListener("change", async () => { if (file.files[0]) { if (chapter.menuVideoId) await deleteMedia(chapter.menuVideoId); chapter.menuVideoId = await putMedia(file.files[0]); persist(); showToast("Menu video saved."); } }); label.append(file);
      const remove = document.createElement("button"); remove.className = "quiet-button"; remove.textContent = "Remove"; remove.addEventListener("click", async () => { await deleteMedia(chapter.menuVideoId); chapter.menuVideoId = null; persist(); showToast("Menu video removed."); });
      row.append(input, label, remove); root.append(row);
    });
  }
  function renderAudioEditors() {
    const root = $("audioEditors"); root.replaceChildren();
    state.data.chapters.forEach((chapter, i) => {
      const card = document.createElement("div"); card.className = "setting-card";
      const h = document.createElement("h3"); h.textContent = `${i + 1}. ${chapter.title}`;
      const controls = document.createElement("div"); controls.className = "inline-controls";
      const fileLabel = document.createElement("label"); fileLabel.className = "file-label"; fileLabel.textContent = "Upload BGM";
      const file = document.createElement("input"); file.type = "file"; file.accept = "audio/*";
      file.addEventListener("change", async () => { if (file.files[0]) { if (chapter.bgmId) await deleteMedia(chapter.bgmId); chapter.bgmId = await putMedia(file.files[0]); persist(); showToast("BGM saved."); } }); fileLabel.append(file);
      const preview = document.createElement("button"); preview.className = "quiet-button"; preview.textContent = "Preview";
      preview.addEventListener("click", async () => { if (!chapter.bgmId) return showToast("Upload a BGM track first."); const record = await getMedia(chapter.bgmId); const url = URL.createObjectURL(record.blob); state.objectUrls.add(url); const audio = new Audio(url); audio.loop = true; audio.play().catch(() => showToast("Tap again to allow audio.")); setTimeout(() => { audio.pause(); revokeUrl(url); }, 15000); });
      const remove = document.createElement("button"); remove.className = "quiet-button"; remove.textContent = "Remove"; remove.addEventListener("click", async () => { await deleteMedia(chapter.bgmId); chapter.bgmId = null; persist(); showToast("BGM removed."); });
      controls.append(fileLabel, preview, remove); card.append(h, controls); root.append(card);
    });
  }
  function renderSceneSelectors() {
    const select = $("sceneChapterSelect"); select.replaceChildren();
    state.data.chapters.forEach((ch, i) => { const o = document.createElement("option"); o.value = i; o.textContent = `${i + 1}. ${ch.title}`; select.append(o); });
    select.value = String(state.chapterIndex);
    renderSceneJump(); renderSceneEditor();
  }
  function renderSceneJump() {
    const chapter = state.data.chapters[state.chapterIndex], jump = $("sceneJump"); jump.replaceChildren();
    chapter.scenes.forEach((scene, i) => { const o = document.createElement("option"); o.value = i; o.textContent = `Scene ${i + 1} · ${scene.type}`; jump.append(o); });
    if (chapter.scenes.length) jump.value = String(Math.min(state.editingSceneId ? chapter.scenes.findIndex(s => s.id === state.editingSceneId) : 0, chapter.scenes.length - 1));
  }
  function renderSceneEditor() {
    const root = $("sceneEditor"); root.replaceChildren();
    const chapter = state.data.chapters[state.chapterIndex];
    chapter.scenes.forEach((scene, i) => {
      const card = document.createElement("article"); card.className = "scene-card"; card.id = `edit-${scene.id}`;
      const head = document.createElement("div"); head.className = "scene-card-head";
      const h = document.createElement("h3"); h.textContent = `Scene ${i + 1} · ${scene.type === "decision" ? "Decision" : "Dialogue"}`;
      const del = document.createElement("button"); del.className = "danger-button"; del.textContent = "Delete scene";
      del.addEventListener("click", async () => { if (!confirm(`Delete scene ${i + 1}?`)) return; if (scene.mediaId) await deleteMedia(scene.mediaId); chapter.scenes.splice(i, 1); state.editingSceneId = null; persist(); renderSceneJump(); renderSceneEditor(); });
      head.append(h, del);
      const grid = document.createElement("div"); grid.className = "scene-grid";
      const typeField = makeSelectField("Scene type", scene.type, [["dialogue","Standard dialogue"],["decision","Decision"]], v => { scene.type = v; if (v === "decision" && !scene.choices) scene.choices = [{text:"Choice A",target:1},{text:"Choice B",target:1}]; persist(); renderSceneJump(); renderSceneEditor(); });
      const speakerField = makeSelectField("Speaker", scene.speaker || "Narrator", [["Narrator","Narrator"],["Reina","Reina"],["Abinu","Abinu"]], v => { scene.speaker = v; persist(); });
      const textField = document.createElement("label"); textField.className = "field full"; textField.textContent = "Dialogue / narration";
      const textarea = document.createElement("textarea"); textarea.value = scene.text || ""; textarea.addEventListener("change", () => { scene.text = textarea.value; persist(); }); textField.append(textarea);
      const mediaField = document.createElement("label"); mediaField.className = "file-label"; mediaField.textContent = "Upload image / video";
      const input = document.createElement("input"); input.type = "file"; input.accept = "image/*,video/*";
      input.addEventListener("change", async () => { if (input.files[0]) { if (scene.mediaId) await deleteMedia(scene.mediaId); scene.mediaId = await putMedia(input.files[0]); scene.mediaType = input.files[0].type; persist(); showToast("Scene media saved."); } }); mediaField.append(input);
      const mediaRemove = document.createElement("button"); mediaRemove.className = "quiet-button"; mediaRemove.textContent = "Remove Media";
      mediaRemove.addEventListener("click", async () => { await deleteMedia(scene.mediaId); scene.mediaId = null; scene.mediaType = null; persist(); showToast("Scene media removed."); });
      grid.append(typeField, speakerField, textField);
      const actions = document.createElement("div"); actions.className = "scene-actions"; actions.append(mediaField, mediaRemove);
      if (scene.type === "decision") {
        const choices = document.createElement("div"); choices.className = "field full"; choices.style.marginTop = "12px";
        const label = document.createElement("strong"); label.textContent = "Decision choices"; choices.append(label);
        (scene.choices || []).forEach((choice, ci) => {
          const line = document.createElement("div"); line.className = "choice-editor";
          const txt = document.createElement("input"); txt.value = choice.text; txt.placeholder = "Choice text"; txt.addEventListener("change", () => { choice.text = txt.value; persist(); });
          const target = document.createElement("select"); target.setAttribute("aria-label", "Target scene");
          chapter.scenes.forEach((_, si) => { const o = document.createElement("option"); o.value = si + 1; o.textContent = `Scene ${si + 1}`; target.append(o); });
          target.value = String(Math.min(chapter.scenes.length, Math.max(1, Number(choice.target) || 1)));
          target.addEventListener("change", () => { choice.target = Number(target.value); persist(); });
          const removeChoice = document.createElement("button"); removeChoice.className = "quiet-button"; removeChoice.textContent = "×";
          removeChoice.addEventListener("click", () => { scene.choices.splice(ci, 1); persist(); renderSceneEditor(); });
          line.append(txt, target, removeChoice); choices.append(line);
        });
        const addChoice = document.createElement("button"); addChoice.className = "quiet-button"; addChoice.textContent = "＋ Add choice";
        addChoice.disabled = (scene.choices || []).length >= 4;
        addChoice.addEventListener("click", () => { scene.choices.push({ text: "New choice", target: 1 }); persist(); renderSceneEditor(); });
        choices.append(addChoice); grid.append(choices);
      }
      const duplicate = document.createElement("button"); duplicate.className = "quiet-button"; duplicate.textContent = "Duplicate / Clone Scene";
      duplicate.addEventListener("click", () => { const copy = { ...scene, id: makeId(), choices: scene.choices?.map(c => ({...c})) }; chapter.scenes.splice(i + 1, 0, copy); persist(); renderSceneJump(); renderSceneEditor(); showToast("Scene cloned."); });
      actions.append(duplicate); card.append(head, grid, actions); root.append(card);
    });
    if (!chapter.scenes.length) { const p = document.createElement("p"); p.className = "muted-note"; p.textContent = "No scenes yet. Add a scene to begin building this chapter."; root.append(p); }
  }
  function makeSelectField(title, value, options, onChange) {
    const label = document.createElement("label"); label.className = "field"; label.textContent = title;
    const select = document.createElement("select"); options.forEach(([v,t]) => { const o = document.createElement("option"); o.value = v; o.textContent = t; select.append(o); });
    select.value = value; select.addEventListener("change", () => onChange(select.value)); label.append(select); return label;
  }
  function setTab(tabId) {
    document.querySelectorAll(".tab-button").forEach(b => b.classList.toggle("active", b.dataset.tab === tabId));
    document.querySelectorAll(".tab-panel").forEach(p => p.classList.toggle("active", p.id === tabId));
  }
  function openSettings() {
    if (!state.creatorUnlocked) return showToast("Creator Mode is locked. Long-press the top-left corner to unlock.");
    renderChapterEditors(); renderAudioEditors(); renderSceneSelectors(); $("settingsDialog").showModal();
  }
  $("settingsButton").addEventListener("click", openSettings);
  $("closeSettings").addEventListener("click", () => { $("settingsDialog").close(); renderMenu(); });
  document.querySelectorAll(".tab-button").forEach(b => b.addEventListener("click", () => setTab(b.dataset.tab)));
  $("sceneChapterSelect").addEventListener("change", () => { state.chapterIndex = Number($("sceneChapterSelect").value); state.editingSceneId = null; renderSceneSelectors(); });
  $("sceneJump").addEventListener("change", () => { const scene = state.data.chapters[state.chapterIndex].scenes[Number($("sceneJump").value)]; if (scene) { state.editingSceneId = scene.id; document.getElementById(`edit-${scene.id}`)?.scrollIntoView({ behavior: "smooth", block: "center" }); } });
  $("addSceneButton").addEventListener("click", () => { const ch = state.data.chapters[state.chapterIndex]; ch.scenes.push({ id: makeId(), type: "dialogue", speaker: "Narrator", text: "", mediaId: null, mediaType: null }); persist(); renderSceneJump(); renderSceneEditor(); });
  $("splashUpload").addEventListener("change", async e => { const file = e.target.files[0]; if (file) { if (state.data.splashMediaId) await deleteMedia(state.data.splashMediaId); state.data.splashMediaId = await putMedia(file); persist(); showToast("Splash image saved."); } });
  $("removeSplash").addEventListener("click", async () => { await deleteMedia(state.data.splashMediaId); state.data.splashMediaId = null; persist(); showToast("Splash image removed."); });
  $("playModeButton").addEventListener("click", () => {
    state.creatorUnlocked = false; $("settingsDialog").close(); $("settingsButton").hidden = true;
    showToast("Play Mode enabled. Long-press the top-left corner for 2 seconds to unlock Creator Mode.");
  });
  let unlockTimer;
  const brand = document.querySelector(".brand-small");
  brand.addEventListener("pointerdown", () => { unlockTimer = setTimeout(() => { state.creatorUnlocked = true; $("settingsButton").hidden = false; showToast("Creator Mode unlocked."); }, 2000); });
  ["pointerup","pointerleave","pointercancel"].forEach(evt => brand.addEventListener(evt, () => clearTimeout(unlockTimer)));

  async function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = () => reject(reader.error); reader.readAsDataURL(blob); });
  }
  async function dataUrlToBlob(url) {
    const response = await fetch(url); return response.blob();
  }
  $("exportBackup").addEventListener("click", async () => {
    try {
      const backup = { format: "R_ohara_backup", version: 1, data: state.data, media: [] };
      const ids = new Set();
      if (state.data.splashMediaId) ids.add(state.data.splashMediaId);
      state.data.chapters.forEach(ch => { [ch.menuVideoId, ch.bgmId].forEach(id => id && ids.add(id)); ch.scenes.forEach(s => s.mediaId && ids.add(s.mediaId)); });
      for (const id of ids) { const record = await getMedia(id); if (record?.blob) backup.media.push({ id, name: record.name, type: record.type, dataUrl: await blobToDataUrl(record.blob) }); }
      const blob = new Blob([JSON.stringify(backup)], { type: "application/json" });
      const url = URL.createObjectURL(blob); const a = document.createElement("a"); a.href = url; a.download = "R_ohara-backup.json"; a.click(); setTimeout(() => revokeUrl(url), 1000);
      showToast("Backup exported.");
    } catch (err) { console.error(err); showToast("Export failed. The backup may be too large for available memory."); }
  });
  $("importBackup").addEventListener("change", async e => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const backup = JSON.parse(await file.text());
      if (backup.format !== "R_ohara_backup" || !backup.data?.chapters) throw new Error("Invalid backup format");
      for (const item of backup.media || []) {
        const blob = await dataUrlToBlob(item.dataUrl);
        await dbRequest("readwrite", store => store.put({ id: item.id, blob, name: item.name || "restored-media", type: item.type || blob.type, size: blob.size }));
      }
      state.data = backup.data; persist(); showToast("Backup restored. Reloading…"); setTimeout(() => location.reload(), 800);
    } catch (err) { console.error(err); showToast("Could not import this backup."); }
    e.target.value = "";
  });
  $("clearMediaButton").addEventListener("click", async () => {
    if (!confirm("Delete every uploaded image, video and audio file stored by R_ohara? This cannot be undone.")) return;
    await dbRequest("readwrite", store => store.clear());
    state.data.splashMediaId = null;
    state.data.chapters.forEach(ch => { ch.menuVideoId = null; ch.bgmId = null; ch.scenes.forEach(s => { s.mediaId = null; s.mediaType = null; }); });
    persist(); $("storageInfo").textContent = "All media cleared."; showToast("Stored media cleared.");
  });
  async function updateStorageInfo() {
    try {
      const records = await dbRequest("readonly", store => store.getAll());
      const bytes = records.reduce((sum, r) => sum + (r.size || 0), 0);
      $("storageInfo").textContent = `${records.length} media file(s) · ${(bytes / 1024 / 1024).toFixed(1)} MB stored in IndexedDB.`;
    } catch { $("storageInfo").textContent = "IndexedDB storage information unavailable."; }
  }

  async function init() {
    try {
      state.db = await openDb();
      state.data = loadData();
      persist();
      if ("serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("./service-worker.js").catch(() => {});
      $("startButton").addEventListener("click", async () => { unlockAudio(); revokeAllUrls(); state.activeMenuIndex = 0; await renderMenu(); });
      $("offlineStatus").textContent = navigator.onLine ? "● Ready" : "● Offline";
      window.addEventListener("online", () => $("offlineStatus").textContent = "● Ready");
      window.addEventListener("offline", () => $("offlineStatus").textContent = "● Offline");
      await renderSplash(); updateStorageInfo();
    } catch (err) {
      console.error(err);
      document.body.innerHTML = "<p style='padding:2rem;color:white'>R_ohara could not open local storage. Please use a modern browser with IndexedDB enabled.</p>";
    }
  }
  window.addEventListener("beforeunload", revokeAllUrls);
  init();
})();