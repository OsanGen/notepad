// src/notes.js
var TITLE_LIMIT = 120;
var BODY_LIMIT = 15e4;
var RevisionConflict = class extends Error {
  constructor(latest) {
    super("This note changed on another device.");
    this.latest = latest;
  }
};
function sameText(first, second) {
  return Boolean(first && second && first.title === second.title && first.body === second.body);
}
function noteLabel(note) {
  const firstLine = note.body.split("\n").find((line) => line.trim());
  return note.title.trim() || firstLine?.trim().replace(/^#{1,6}\s+/u, "").slice(0, 80) || "Untitled note";
}
function notePreview(note) {
  return note.body.replace(/\s+/gu, " ").trim().slice(0, 150);
}
function markdownFile(note) {
  const title = note.title.trim();
  const safeName = noteLabel(note).normalize("NFC").replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/gu, " ").replace(/\s+/gu, " ").trim().replace(/^[. ]+|[. ]+$/gu, "");
  const stem = Array.from(safeName || "Untitled note").slice(0, 60).join("").replace(/[. ]+$/u, "");
  const filename = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/iu.test(stem) ? `Note ${stem}` : stem;
  return {
    name: `${filename}.md`,
    text: title ? `# ${title}

${note.body}` : note.body
  };
}
function downloadMarkdown(note, document2 = globalThis.document) {
  const file = markdownFile(note);
  const url = URL.createObjectURL(new Blob([file.text], { type: "text/markdown;charset=utf-8" }));
  const anchor = document2.createElement("a");
  anchor.href = url;
  anchor.download = file.name;
  document2.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3e4);
}
function makeDrafts(storage, accountId) {
  const prefix = `notepad:draft:${accountId}:`;
  return {
    get(slot) {
      const value = storage.getItem(prefix + slot);
      return value ? JSON.parse(value) : null;
    },
    put(slot, editor) {
      storage.setItem(prefix + slot, JSON.stringify({
        id: editor.id,
        title: editor.title,
        body: editor.body,
        baseRevision: editor.baseRevision,
        copyId: editor.copyId
      }));
    },
    remove(slot) {
      storage.removeItem(prefix + slot);
    }
  };
}

// src/app.js
var dates = new Intl.DateTimeFormat(void 0, { dateStyle: "medium" });
function mountNotepad({ window: window2, document: document2, auth, accountId = "local-qa", makeStore, openSync, addTools, savedLabel = "Saved", download = downloadMarkdown }) {
  const root = document2.querySelector("#notepad");
  const screen = document2.querySelector("#screen");
  const heading = root.querySelector("h1");
  const back = root.querySelector(".back-button");
  const brand = root.querySelector(".brand-mark");
  const accountButton = root.querySelector(".account-button");
  if (openSync) {
    accountButton.textContent = "Sync devices";
    accountButton.setAttribute("aria-label", "Sync devices");
  }
  let account;
  let store;
  let drafts;
  let unsubscribe;
  let authorization;
  let screenName;
  let notes = [];
  let editor;
  let editorUI;
  let loaded = false;
  let loadError = false;
  let connected = true;
  let loadNumber = 0;
  function show(name, title, markup, focus = false) {
    screenName = name;
    screen.innerHTML = markup;
    back.hidden = name === "home" || name === "auth";
    brand.hidden = !back.hidden;
    accountButton.hidden = !auth && !openSync || name !== "home" && !(name === "library" && openSync);
    heading.textContent = title;
    root.setAttribute("aria-busy", "false");
    if (focus) {
      heading.tabIndex = -1;
      heading.focus();
    }
  }
  function home(focus) {
    show("home", "Notepad", `
      <nav class="home-actions" aria-label="Notes">
        <button class="home-tile" type="button" id="new-note">
          <span class="tile-icon" aria-hidden="true"><span class="glyph glyph-plus"></span></span>
          <span class="tile-title">New Note<span class="tile-subtitle" id="draft-label" hidden>Resume your draft</span></span>
          <span class="glyph glyph-next" aria-hidden="true"></span>
        </button>
        <button class="home-tile" type="button" id="saved-notes">
          <span class="tile-icon" aria-hidden="true"><span class="glyph glyph-saved"></span></span>
          <span class="tile-title">Saved Notes</span>
          <span class="glyph glyph-next" aria-hidden="true"></span>
        </button>
      </nav>`, focus);
    screen.querySelector("#draft-label").hidden = !readDraft("new");
    screen.querySelector("#new-note").addEventListener("click", () => openEditor(null));
    screen.querySelector("#saved-notes").addEventListener("click", () => library(true));
    addTools?.(screen);
  }
  function library(focus) {
    show("library", "Saved Notes", '<p class="list-status" aria-live="polite"></p><p class="empty" hidden></p><button class="action" type="button" data-connect-empty hidden>Connect to my other device</button><ul class="note-list"></ul>', focus);
    if (openSync) screen.querySelector("[data-connect-empty]").onclick = openSync;
    paintLibrary();
    void refresh();
  }
  function paintLibrary() {
    const status = screen.querySelector(".list-status");
    const empty = screen.querySelector(".empty");
    const list = screen.querySelector(".note-list");
    const focusedNote = document2.activeElement?.dataset.noteId;
    status.textContent = loadError ? "Could not refresh saved notes. Reopen this view to retry." : connected ? "" : "Reconnecting\u2026";
    status.dataset.error = String(loadError);
    empty.hidden = notes.length > 0 || loadError;
    empty.textContent = loaded ? "No saved notes yet." : "Loading notes\u2026";
    screen.querySelector("[data-connect-empty]").hidden = !openSync || !loaded || loadError || notes.length > 0;
    list.replaceChildren();
    for (const note of notes) {
      const item = document2.createElement("li");
      const button = document2.createElement("button");
      button.className = "note-row";
      button.type = "button";
      button.dataset.noteId = note.id;
      button.innerHTML = '<span><span class="tile-title"></span><span class="tile-subtitle"></span><time class="note-date"></time></span><span class="glyph glyph-next" aria-hidden="true"></span>';
      button.querySelector(".tile-title").textContent = noteLabel(note);
      const preview = button.querySelector(".tile-subtitle");
      preview.textContent = notePreview(note);
      preview.hidden = !preview.textContent;
      const time = button.querySelector("time");
      time.dateTime = note.updated_at;
      time.textContent = dates.format(new Date(note.updated_at));
      button.addEventListener("click", () => openEditor(note));
      item.append(button);
      list.append(item);
      if (focusedNote === note.id) button.focus();
    }
  }
  function readDraft(slot) {
    try {
      return drafts.get(slot);
    } catch {
      return null;
    }
  }
  function clearDraft(slot) {
    try {
      drafts.remove(slot);
    } catch {
    }
  }
  function newEditor(note, origin) {
    const slot = note?.id ?? "new";
    const draft = readDraft(slot);
    const fields = draft ?? note;
    const baseRevision = draft ? draft.baseRevision : note?.revision ?? null;
    return {
      id: fields?.id ?? window2.crypto.randomUUID(),
      slot,
      origin,
      baseRevision,
      copyId: draft?.copyId,
      title: fields?.title ?? "",
      body: fields?.body ?? "",
      dirty: Boolean(draft),
      busy: false,
      latest: note,
      conflict: Boolean(draft && note && baseRevision !== note.revision && !sameText(draft, note))
    };
  }
  function openEditor(note) {
    editor = newEditor(note, note ? "library" : "home");
    show("editor", note ? "Edit Note" : "New Note", `
      <form class="editor-form">
        <div class="paper">
          <label for="note-title" class="visually-hidden">Title (optional)</label>
          <input id="note-title" class="note-title" maxlength="${TITLE_LIMIT}" placeholder="Title (optional)" autocomplete="off">
          <label for="note-body" class="visually-hidden">Note</label>
          <textarea id="note-body" class="note-body" maxlength="${BODY_LIMIT}" placeholder="Write something\u2026"></textarea>
        </div>
        <div class="editor-actions">
          <p class="editor-status" role="status"></p>
          <div class="button-row">
            <button type="submit" class="action primary" id="save-note">Save</button>
            <button type="button" class="action" id="export-note">Save &amp; Download .md</button>
          </div>
          <div class="conflict" hidden>
            <p role="status">This note changed elsewhere. Your draft is still here.</p>
            <div class="button-row">
              <button class="action" type="button" id="save-copy">Save as new note</button>
              <button class="action" type="button" id="use-latest">Discard draft and load latest</button>
            </div>
          </div>
        </div>
      </form>`);
    editorUI = {
      title: screen.querySelector("#note-title"),
      body: screen.querySelector("#note-body"),
      status: screen.querySelector(".editor-status"),
      save: screen.querySelector("#save-note"),
      export: screen.querySelector("#export-note"),
      conflict: screen.querySelector(".conflict"),
      copy: screen.querySelector("#save-copy"),
      latest: screen.querySelector("#use-latest")
    };
    syncEditorFields();
    if (editor.dirty) setStatus("Draft on this device");
    screen.querySelector("form").addEventListener("submit", (event) => {
      event.preventDefault();
      void save(false);
    });
    editorUI.export.addEventListener("click", () => {
      if (editor.downloadReady) downloadSaved(editor.downloadReady);
      else void save(true);
    });
    editorUI.copy.addEventListener("click", () => void save(false, true));
    editorUI.latest.addEventListener("click", () => {
      if (editor.latest) {
        clearDraft(editor.slot);
        openEditor(editor.latest);
      }
    });
    for (const field of [editorUI.title, editorUI.body]) field.addEventListener("input", captureDraft);
    editorUI.body.focus();
  }
  function syncEditorFields() {
    editorUI.title.value = editor.title;
    editorUI.body.value = editor.body;
    updateEditorActions();
  }
  function setStatus(message, error = false) {
    editorUI.status.textContent = message;
    editorUI.status.dataset.error = String(error);
  }
  function captureDraft() {
    editor.downloadReady = null;
    editor.title = editorUI.title.value;
    editor.body = editorUI.body.value;
    editor.dirty = editor.latest ? !sameText(editor, editor.latest) : Boolean(editor.title || editor.body);
    if (!editor.dirty && editor.latest) {
      editor.baseRevision = editor.latest.revision;
      editor.conflict = false;
    }
    try {
      if (editor.dirty) drafts.put(editor.slot, editor);
      else drafts.remove(editor.slot);
      setStatus(editor.dirty ? "Draft on this device" : "");
    } catch {
      setStatus("Draft could not be kept on this device. Save before closing.", true);
    }
    updateEditorActions();
  }
  function updateEditorActions() {
    const empty = !editor.title.trim() && !editor.body.trim();
    editorUI.save.disabled = empty || editor.busy || editor.conflict;
    editorUI.export.disabled = editorUI.save.disabled;
    editorUI.export.textContent = editor.downloadReady ? "Download .md" : "Save & Download .md";
    editorUI.copy.disabled = empty || editor.busy;
    editorUI.latest.disabled = editor.busy || !editor.latest;
    editorUI.conflict.hidden = !editor.conflict;
    editorUI.title.readOnly = editor.busy;
    editorUI.body.readOnly = editor.busy;
    back.disabled = editor.busy;
  }
  function downloadSaved(note) {
    try {
      download(note, document2);
      editor.downloadReady = null;
      setStatus(savedLabel);
    } catch {
      editor.downloadReady = note;
      setStatus("Saved. Tap Download .md to try the file again.", true);
    }
    updateEditorActions();
  }
  async function save(exportFile, copy = false) {
    if (editor.busy || !copy && editorUI.save.disabled || copy && editorUI.copy.disabled) return;
    const current = editor;
    const id = copy ? current.copyId ??= window2.crypto.randomUUID() : current.id;
    const request = { id, title: current.title.trim(), body: current.body, baseRevision: copy ? null : current.baseRevision };
    if (copy) {
      try {
        drafts.put(current.slot, current);
      } catch {
      }
    }
    current.busy = true;
    updateEditorActions();
    setStatus("Saving\u2026");
    try {
      const saved = await store.save({ ...request, unchanged: !copy && sameText(request, current.latest) });
      if (editor !== current || screenName !== "editor") return;
      clearDraft(current.slot);
      Object.assign(current, saved, { slot: saved.id, baseRevision: saved.revision, latest: saved, dirty: false, conflict: false, copyId: null, downloadReady: null });
      heading.textContent = "Edit Note";
      syncEditorFields();
      setStatus(savedLabel);
      if (exportFile) {
        if (window2.navigator?.userActivation?.isActive === false) {
          current.downloadReady = saved;
          setStatus("Saved. Tap Download .md to keep a file.");
        } else downloadSaved(saved);
      }
      void refresh();
    } catch (error) {
      if (editor !== current || screenName !== "editor") return;
      if (error instanceof RevisionConflict && !copy) {
        current.latest = error.latest;
        if (!current.dirty && error.latest) {
          Object.assign(current, error.latest, { baseRevision: error.latest.revision, conflict: false });
          syncEditorFields();
          setStatus("Updated elsewhere. Review the latest version.");
        } else {
          current.conflict = true;
          setStatus("");
        }
      } else {
        setStatus("Save failed. Your draft is still here. Try again when connected.", true);
      }
    } finally {
      current.busy = false;
      if (editor === current && screenName === "editor") updateEditorActions();
    }
  }
  function reconcileEditor() {
    if (editor.busy || editor.baseRevision === null) return;
    const latest = notes.find((note) => note.id === editor.id);
    if (!latest || latest.revision <= (editor.latest?.revision ?? 0)) return;
    editor.latest = latest;
    editor.downloadReady = null;
    if (editor.dirty && !sameText(editor, latest)) {
      editor.conflict = true;
      setStatus("");
      updateEditorActions();
      return;
    }
    Object.assign(editor, latest, { baseRevision: latest.revision, dirty: false, conflict: false });
    clearDraft(editor.slot);
    syncEditorFields();
    setStatus("Updated");
  }
  async function refresh() {
    const currentStore = store;
    const requestNumber = ++loadNumber;
    try {
      const result = await currentStore.list();
      if (currentStore !== store || requestNumber !== loadNumber) return false;
      notes = result;
      loaded = true;
      loadError = false;
      if (screenName === "editor") reconcileEditor();
    } catch {
      if (currentStore !== store || requestNumber !== loadNumber) return false;
      loadError = true;
    }
    if (screenName === "library") paintLibrary();
    return !loadError;
  }
  function signInScreen(message = "") {
    show("auth", "Notepad", `
      <form class="auth-form">
        <label>Email<input type="email" name="email" autocomplete="email" required></label>
        <label class="code-label" hidden>Email code<input name="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,8}" disabled></label>
        <p class="auth-status" role="status"></p>
        <button type="submit" class="action primary">Send sign-in code</button>
        <button type="button" class="text-button change-email" hidden>Use a different email</button>
      </form>`);
    const form = screen.querySelector("form");
    const email = form.querySelector("[name=email]");
    const code = form.querySelector("[name=code]");
    const status = form.querySelector(".auth-status");
    const submit = form.querySelector("[type=submit]");
    const change = form.querySelector(".change-email");
    status.textContent = message;
    change.addEventListener("click", () => signInScreen());
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      submit.disabled = true;
      change.disabled = true;
      status.dataset.error = "false";
      status.textContent = code.disabled ? "Sending\u2026" : "Signing in\u2026";
      try {
        if (code.disabled) {
          await auth.sendCode(email.value.trim());
          email.readOnly = true;
          code.disabled = false;
          code.required = true;
          form.querySelector(".code-label").hidden = false;
          change.hidden = false;
          submit.textContent = "Sign in";
          status.textContent = "Check your email for the sign-in code.";
          code.focus();
        } else {
          await auth.verifyCode(email.value.trim(), code.value.trim());
        }
      } catch {
        status.dataset.error = "true";
        status.textContent = code.disabled ? "Could not send a code. Check the email and try again." : "That code did not work. Try again or request a new code.";
      } finally {
        submit.disabled = false;
        change.disabled = false;
      }
    });
  }
  function setAccount(nextAccount) {
    if (account === nextAccount) return;
    unsubscribe?.();
    unsubscribe = void 0;
    account = nextAccount;
    store = null;
    editor = null;
    notes = [];
    loaded = false;
    loadError = false;
    connected = !auth;
    back.disabled = false;
    if (!account) {
      drafts = null;
      signInScreen();
      return;
    }
    drafts = makeDrafts(window2.localStorage, account);
    store = makeStore(account);
    home();
    unsubscribe = store.subscribe(refresh, (online) => {
      connected = online;
      if (screenName === "library") paintLibrary();
    });
    void refresh();
  }
  back.addEventListener("click", () => {
    if (screenName === "editor" && editor.origin === "library") library(true);
    else home(true);
  });
  accountButton.addEventListener("click", async () => {
    if (openSync) {
      openSync();
      return;
    }
    accountButton.disabled = true;
    try {
      await auth.signOut();
    } catch {
      window2.alert("Could not sign out. Try again.");
    } finally {
      accountButton.disabled = false;
    }
  });
  if (auth) authorization = auth.subscribe(setAccount);
  else setAccount(accountId);
  return () => {
    authorization?.();
    unsubscribe?.();
    store = null;
  };
}

// src/link-store.js
var encoder = new TextEncoder();
var decoder = new TextDecoder();
function encode(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}
function decode(text) {
  return Uint8Array.from(atob(text.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
}
function newNotebookKey() {
  return encode(crypto.getRandomValues(new Uint8Array(32)));
}
function isNotebookKey(value) {
  return typeof value === "string" && /^[A-Za-z0-9_-]{43}$/u.test(value) && encode(decode(value)) === value;
}
async function createLinkClient(secret, apiOrigin2, fetcher = globalThis.fetch) {
  if (!isNotebookKey(secret)) throw new Error("Invalid notebook link.");
  const master = await crypto.subtle.importKey("raw", decode(secret), "HKDF", false, ["deriveBits", "deriveKey"]);
  const info = (label) => ({ name: "HKDF", hash: "SHA-256", salt: encoder.encode("osan-notepad-v1"), info: encoder.encode(label) });
  const access = encode(new Uint8Array(await crypto.subtle.deriveBits(info("sync-access"), master, 256)));
  const accountId = encode(new Uint8Array(await crypto.subtle.deriveBits(info("draft-namespace"), master, 128)));
  const key = await crypto.subtle.deriveKey(info("note-encryption"), master, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const algorithm = (id, iv) => ({ name: "AES-GCM", iv, additionalData: encoder.encode("osan-notepad-v1:" + id) });
  async function seal(note) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const data = encoder.encode(JSON.stringify({ title: note.title, body: note.body }));
    const cipher = new Uint8Array(await crypto.subtle.encrypt(algorithm(note.id, iv), key, data));
    const packed = new Uint8Array(iv.length + cipher.length);
    packed.set(iv);
    packed.set(cipher, iv.length);
    return encode(packed);
  }
  async function open(row) {
    const packed = decode(row.sealed);
    const clear = await crypto.subtle.decrypt(algorithm(row.id, packed.subarray(0, 12)), key, packed.subarray(12));
    const { title, body } = JSON.parse(decoder.decode(clear));
    if (typeof title !== "string" || typeof body !== "string") throw new Error("Invalid note content.");
    return { id: row.id, revision: row.revision, updated_at: row.updated_at, title, body };
  }
  async function request(path, note) {
    const headers = { Accept: "application/json", "X-Notebook-Key": access };
    let body;
    if (note) {
      headers["Content-Type"] = "application/json";
      body = JSON.stringify({ id: note.id, baseRevision: note.baseRevision, unchanged: note.unchanged === true, sealed: await seal(note) });
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15e3);
    try {
      const response = await fetcher(new URL(path, apiOrigin2), {
        method: note ? "POST" : "GET",
        headers,
        body,
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal: controller.signal
      });
      const data = await response.json();
      if (response.status === 409) {
        const latest = data.latest ? await open(data.latest) : null;
        if (sameText(latest, note)) return latest;
        throw new RevisionConflict(latest);
      }
      if (!response.ok) throw new Error("Could not sync notes.");
      if (note) return open(data);
      if (Array.isArray(data.notes)) return { notes: await Promise.all(data.notes.map(open)), next: data.next };
      return data;
    } finally {
      clearTimeout(timer);
    }
  }
  return { accountId, request };
}

// contracts/notepad-panel-v1.json
var notepad_panel_v1_default = {
  preparePath: "/prompt-canvas?view=notepad-prepare",
  tools: {
    vault: "/passwords?view=notepad",
    prompts: "/prompt-canvas?view=notepad"
  },
  panelOrigins: {
    release: "chrome-extension://ancejogfclhniebjlldoibabhaihdcme",
    qa: "chrome-extension://keloknphbcepnobklpbmkhjofloijobp"
  },
  messages: {
    preparePing: "notepad:prepare-ping",
    activate: "notepad:activate",
    toolPing: "notepad:tool-ping",
    prepared: "daily-flow:notepad-prepared",
    ready: "daily-flow:notepad-ready",
    home: "daily-flow:notepad-home",
    prepareFailed: "daily-flow:notepad-prepare-failed"
  }
};

// src/link-devices.js
var pagesURL = "https://osangen.github.io/notepad/";
var apiOrigin = "https://osan-notepad-sync.oscarsangenai.chatgpt.site";
var extensionOrigin = notepad_panel_v1_default.panelOrigins.release;
var storageName = "osangen:notepad:books:v1";
function keyFromURL(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const canonical = new URL(pagesURL);
  if (url.username || url.password || url.origin !== canonical.origin || url.pathname.replace(/\/$/u, "") !== canonical.pathname.replace(/\/$/u, "")) return null;
  const key = new URLSearchParams(url.hash.slice(1)).get("notebook");
  return isNotebookKey(key) ? key : null;
}
function selectNotebook(storage, incoming) {
  if (incoming != null && !isNotebookKey(incoming)) throw new Error("Incomplete notebook link.");
  const raw = storage.getItem(storageName);
  const books = raw === null ? { keys: [], active: null } : JSON.parse(raw);
  if (!books || !Array.isArray(books.keys) || books.keys.some((key) => !isNotebookKey(key)) || (books.keys.length ? !books.keys.includes(books.active) : books.active !== null)) throw new Error("Could not read the saved notebooks.");
  const selected = incoming || books.active;
  if (!selected) return books;
  if (!books.keys.includes(selected)) books.keys.push(selected);
  if (books.active !== selected) {
    books.active = selected;
    storage.setItem(storageName, JSON.stringify(books));
  }
  return books;
}
function showDevices(win, books, connect, openLegacy, importLegacy) {
  const doc = win.document;
  const link = pagesURL + "#notebook=" + books.active;
  const dialog = doc.createElement("dialog");
  dialog.className = "sync-dialog";
  dialog.setAttribute("aria-labelledby", "sync-heading");
  dialog.innerHTML = `
    <h2 id="sync-heading">Sync devices</h2>
    <p>Open this link on your other devices once. After that, a note saved on any connected device appears on all of them. Anyone holding the link can read and edit your notes.</p>
    <div class="button-row">
      <button class="action primary" type="button" data-copy>Copy private link</button>
      <button class="action" type="button" data-share hidden>Share link</button>
    </div>
    <label data-manual hidden>Your private link<input readonly type="text" spellcheck="false"></label>
    <p role="status" data-status></p>
    <details open><summary>Connect this device to another notebook</summary>
      <form><label>Private link<input name="link" type="url" required autocomplete="off" autocapitalize="off" spellcheck="false"></label>
        <button class="action" type="submit">Connect notebook</button>
        <p role="alert" data-invalid></p>
      </form>
    </details>
    <details data-others hidden><summary>Other notebooks on this device</summary><div></div></details>
    <button class="action" type="button" data-import hidden>Bring over saved notes from this Mac</button>
    <button class="text-button" type="button" data-legacy hidden>Previous notes and drafts on this Mac</button>
    <button class="text-button" type="button" data-close>Done</button>`;
  const get = (sel) => dialog.querySelector(sel);
  const manual = get("[data-manual]");
  const status = get("[data-status]");
  function manualCopy() {
    manual.hidden = false;
    const input = manual.querySelector("input");
    input.value = link;
    input.focus();
    input.select();
    status.textContent = "Copy the selected link.";
  }
  get("[data-copy]").addEventListener("click", async () => {
    try {
      await win.navigator.clipboard.writeText(link);
      status.textContent = "Private link copied.";
    } catch {
      manualCopy();
    }
  });
  const share = get("[data-share]");
  if (typeof win.navigator.share === "function") {
    share.hidden = false;
    share.addEventListener("click", async () => {
      try {
        await win.navigator.share({ title: "My Notepad", url: link });
      } catch (error) {
        if (error.name !== "AbortError") manualCopy();
      }
    });
  }
  function switchTo(key) {
    if (key === books.active) {
      status.textContent = "This device already uses that notebook.";
      return;
    }
    dialog.close();
    connect(key);
  }
  get("form").addEventListener("submit", (event) => {
    event.preventDefault();
    const key = keyFromURL(get("[name=link]").value.trim());
    if (key) switchTo(key);
    else get("[data-invalid]").textContent = "Paste the full private link from Sync devices.";
  });
  if (books.keys.length > 1) {
    const others = get("[data-others]");
    others.hidden = false;
    books.keys.forEach((key, index) => {
      if (key === books.active) return;
      const button = doc.createElement("button");
      button.className = "text-button";
      button.textContent = "Open notebook " + (index + 1);
      button.addEventListener("click", () => switchTo(key));
      others.querySelector("div").append(button);
    });
  }
  get("[data-close]").addEventListener("click", () => dialog.close());
  if (importLegacy) {
    const button = get("[data-import]");
    button.hidden = false;
    button.onclick = () => {
      dialog.close();
      importLegacy();
    };
  }
  if (openLegacy) {
    const button = get("[data-legacy]");
    button.hidden = false;
    button.onclick = () => {
      dialog.close();
      openLegacy();
    };
  }
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  doc.body.append(dialog);
  dialog.showModal();
}

// src/site-store.js
function createSiteStore(request, owner, window2) {
  const get = (path) => request(path, null, owner);
  return {
    async list() {
      const notes = [];
      let cursor = "";
      do {
        const page = await get("/api/notes" + (cursor ? "?after=" + encodeURIComponent(cursor) : ""));
        notes.push(...page.notes);
        cursor = page.next;
      } while (cursor);
      return notes.sort((a, b) => b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id));
    },
    save(note) {
      return request("/api/notes", note, owner);
    },
    subscribe(onChange, onConnection) {
      let active = true;
      let pending = false;
      let version;
      let connected;
      let delay = 2500;
      let timer;
      function connection(state) {
        if (connected === state) return;
        connected = state;
        onConnection(state);
      }
      async function check() {
        window2.clearTimeout(timer);
        if (!active || pending || window2.document.hidden) return;
        pending = true;
        try {
          const result = await get("/api/version");
          if (!active) return;
          connection(true);
          if (result.version !== version) {
            const refreshed = await onChange();
            if (refreshed !== false) version = result.version;
          }
          delay = 2500;
        } catch {
          if (active) connection(false);
          delay = Math.min(3e4, delay * 2);
        } finally {
          pending = false;
          if (active && !window2.document.hidden) timer = window2.setTimeout(check, delay);
        }
      }
      const wakeEvents = ["online", "focus", "pageshow"];
      for (const event of wakeEvents) window2.addEventListener(event, check);
      window2.document.addEventListener("visibilitychange", check);
      void check();
      return () => {
        active = false;
        window2.clearTimeout(timer);
        for (const event of wakeEvents) window2.removeEventListener(event, check);
        window2.document.removeEventListener("visibilitychange", check);
      };
    }
  };
}

// src/copy-notes.js
async function alternateId(source, note) {
  const bytes = new TextEncoder().encode(JSON.stringify(["notepad-import-v1", source, note.id, note.revision, note.title, note.body]));
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)).slice(0, 16);
  hash[6] = hash[6] & 15 | 128;
  hash[8] = hash[8] & 63 | 128;
  const hex = Array.from(hash, (b) => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}
async function copySavedNotes(source, destination, sourceId, progress) {
  const notes = await source.list();
  for (const [index, note] of notes.entries()) {
    const saved = { id: note.id, title: note.title, body: note.body, baseRevision: null };
    try {
      await destination.save(saved);
    } catch (error) {
      if (!(error instanceof RevisionConflict)) throw error;
      if (!sameText(error.latest, note)) {
        const id = await alternateId(sourceId, note);
        await destination.save({ ...saved, id });
      }
    }
    progress?.(index + 1, notes.length);
  }
  return notes.length;
}

// src/shared-notebook.js
async function startSharedNotebook(win, doc, { addTools, legacy, openLegacy, ready, fetcher } = {}) {
  const storage = win.localStorage;
  const read = () => selectNotebook(storage);
  const books = read();
  const incoming = keyFromURL(win.location.href);
  const root = doc.querySelector("#notepad");
  const screen = doc.querySelector("#screen");
  const notice = root.querySelector("h1");
  const legacyAvailable = legacy && (await legacy.list()).length > 0;
  const pendingName = storageName + ":creating";
  let current, busy = false;
  const getBook = async (key) => {
    const client = await createLinkClient(key, apiOrigin, fetcher);
    return {
      id: client.accountId,
      store: createSiteStore(client.request, client.accountId, win),
      check: () => client.request("/api/version")
    };
  };
  const withLock = (fn) => win.navigator?.locks ? win.navigator.locks.request("osangen-notepad-start", fn) : fn();
  const stripLink = () => {
    if (win.location.hash) win.history.replaceState(null, "", win.location.pathname + win.location.search);
  };
  function mount(book) {
    mountNotepad({
      window: win,
      document: doc,
      accountId: book.id,
      makeStore: () => book.store,
      addTools,
      openSync: () => showDevices(
        win,
        read(),
        (key) => confirmConnection(key),
        openLegacy,
        legacyAvailable ? () => confirmConnection(books.active) : void 0
      )
    });
  }
  async function connect(key, copy, status, container) {
    if (busy) return;
    busy = true;
    const buttons = [...container.querySelectorAll("button, input")];
    buttons.forEach((el) => {
      el.disabled = true;
    });
    status.textContent = copy ? "Bringing over saved notes\u2026" : "Connecting\u2026";
    try {
      const destination = await getBook(key);
      await destination.check();
      if (copy) {
        const progress = (done, total) => {
          status.textContent = "Copied " + done + " of " + total + " notes\u2026";
        };
        if (current && books.active !== key) await copySavedNotes(current.store, destination.store, current.id, progress);
        if (legacyAvailable) await copySavedNotes(legacy, destination.store, "local-qa", progress);
      }
      const remember = () => {
        const activeNow = read().active;
        if (activeNow !== books.active && activeNow !== key) throw new Error("selection-changed");
        selectNotebook(storage, key);
        if (storage.getItem(pendingName) === key) storage.removeItem(pendingName);
      };
      await withLock(remember);
      stripLink();
      win.location.reload();
    } catch (error) {
      status.textContent = error.message === "selection-changed" ? "This device switched notebooks. Reopen Notepad and try again." : "Could not finish connecting. Your original notes are safe. Check your connection and try again.";
      buttons.forEach((el) => {
        el.disabled = false;
      });
      busy = false;
    }
  }
  function confirmConnection(key) {
    const dialog = doc.createElement("dialog");
    dialog.className = "sync-dialog";
    dialog.setAttribute("aria-labelledby", "connect-heading");
    dialog.innerHTML = '<h2 id="connect-heading">Connect this notebook?</h2><p>Future saves on this device will go to the notebook in your private link.</p><button type="button" class="action primary" data-copy>Connect and bring my saved notes</button> <button type="button" class="action" data-connect>Connect only</button><p data-status role="status"></p><button type="button" class="text-button" data-cancel>Cancel</button>';
    const status = dialog.querySelector("[data-status]");
    dialog.querySelector("[data-copy]").hidden = !current && !legacyAvailable;
    if (key === books.active) {
      dialog.querySelector("h2").textContent = "Bring over saved notes?";
      dialog.querySelector("p").textContent = "Copy the saved notes from this Mac into your connected notebook. The originals stay on this Mac.";
      dialog.querySelector("[data-copy]").textContent = "Copy saved notes";
      dialog.querySelector("[data-connect]").hidden = true;
    }
    dialog.querySelector("[data-copy]").onclick = () => void connect(key, true, status, dialog);
    dialog.querySelector("[data-connect]").onclick = () => void connect(key, false, status, dialog);
    dialog.querySelector("[data-cancel]").onclick = () => dialog.close();
    dialog.addEventListener("cancel", (e) => {
      if (busy) e.preventDefault();
    });
    dialog.addEventListener("close", () => {
      stripLink();
      dialog.remove();
    }, { once: true });
    doc.body.append(dialog);
    dialog.showModal();
  }
  function setup() {
    notice.textContent = "Notepad";
    root.setAttribute("aria-busy", "false");
    screen.innerHTML = '<section class="connect-card"><h2>Connect your notebook</h2><p>On the device with your notes, open <strong>Sync devices</strong> and copy your private link.</p><form><label>Private notebook link<input name="link" type="url" required autocomplete="off" autocapitalize="off" spellcheck="false"></label><button type="submit" class="action primary">Connect notebook</button></form><p data-status role="status"></p><button type="button" class="text-button" data-create></button><button type="button" class="text-button" data-legacy hidden>Previous notes and drafts on this Mac</button></section>';
    const status = screen.querySelector("[data-status]");
    screen.querySelector("form").onsubmit = (e) => {
      e.preventDefault();
      const key = keyFromURL(screen.querySelector("[name=link]").value.trim());
      if (!key) {
        status.textContent = "Paste the full private link from Sync devices.";
        return;
      }
      if (legacyAvailable) confirmConnection(key);
      else void connect(key, false, status, screen);
    };
    const create = screen.querySelector("[data-create]");
    create.textContent = legacyAvailable ? "Start a shared notebook with my Mac notes" : "Create my first notebook";
    create.onclick = async () => {
      try {
        const key = await withLock(() => {
          const active = read().active;
          if (active) return active;
          let candidate = storage.getItem(pendingName);
          if (!isNotebookKey(candidate)) {
            candidate = newNotebookKey();
            storage.setItem(pendingName, candidate);
          }
          return candidate;
        });
        await connect(key, legacyAvailable, status, screen);
      } catch {
        status.textContent = "Allow browser storage to remember your notebook on this device.";
      }
    };
    if (openLegacy) {
      const button = screen.querySelector("[data-legacy]");
      button.hidden = false;
      button.onclick = openLegacy;
    }
    addTools?.(screen);
  }
  if (win.location.hash && !incoming) throw new Error("invalid-link");
  if (books.active) {
    current = await getBook(books.active);
    mount(current);
  } else setup();
  if (incoming && incoming !== books.active) {
    if (current || legacyAvailable) confirmConnection(incoming);
    else await connect(incoming, false, screen.querySelector("[data-status]"), screen);
  } else if (incoming) stripLink();
  win.addEventListener("storage", (e) => {
    if (e.key === storageName && read().active !== books.active) win.location.reload();
  });
  win.addEventListener("hashchange", () => {
    if (win.location.hash) win.location.reload();
  });
  ready?.();
}

// src/daily-flow-tools.js
var dailyFlowOrigin = "https://daily-flow-vault-staging.osanglobal.workers.dev";
var prepareURL = dailyFlowOrigin + notepad_panel_v1_default.preparePath;
var panelMessages = notepad_panel_v1_default.messages;
var tools = {
  vault: {
    label: "Vault",
    hint: "Duo required",
    url: dailyFlowOrigin + notepad_panel_v1_default.tools.vault,
    icon: '<path d="M15.5 3a5.5 5.5 0 0 0-5.1 7.6L3 18v3h3v-2h2v-2h2l3.4-3.4A5.5 5.5 0 1 0 15.5 3Z"/><circle cx="17" cy="7.5" r=".8"/>'
  },
  prompts: {
    label: "Prompts",
    hint: "Queue",
    url: dailyFlowOrigin + notepad_panel_v1_default.tools.prompts,
    icon: '<path d="m10 4 1.9 5.7L18 12l-6.1 2.3L10 20l-2-5.7L2 12l6-2.3L10 4Z"/><path d="m18 2 1.1 3.2L22 6.3l-2.9 1.1L18 11l-1.1-3.6L14 6.3l2.9-1.1L18 2Z"/>'
  }
};
function getTool(id) {
  return typeof id === "string" && Object.hasOwn(tools, id) ? tools[id] : null;
}
function toolURL(id) {
  return getTool(id)?.url ?? null;
}
function addToolTiles(screen, activate) {
  const nav = screen.ownerDocument.createElement("nav");
  nav.className = "tool-grid";
  nav.setAttribute("aria-label", "Daily Flow tools");
  for (const [tool, { label, hint, url, icon }] of Object.entries(tools)) {
    const tile = screen.ownerDocument.createElement(activate ? "button" : "a");
    tile.className = "tool-tile tool-" + tool;
    tile.dataset.tool = tool;
    if (activate) {
      tile.type = "button";
      tile.addEventListener("click", () => activate(tool));
    } else {
      tile.href = url;
      tile.referrerPolicy = "no-referrer";
    }
    tile.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true">' + icon + "</svg><strong></strong><span></span>";
    tile.querySelector("strong").textContent = label;
    tile.querySelector("span").textContent = hint;
    nav.append(tile);
  }
  screen.append(nav);
}
function rememberWebTool(window2, document2) {
  const key = "notepad:tool-return";
  document2.addEventListener("click", (event) => {
    const tool = event.target.closest?.("[data-tool]")?.dataset.tool;
    if (!toolURL(tool) || event.defaultPrevented || event.button > 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    try {
      window2.sessionStorage.setItem(key, JSON.stringify({ tool, scroll: window2.scrollY }));
    } catch {
    }
  });
  function restore() {
    try {
      const visit = JSON.parse(window2.sessionStorage.getItem(key));
      if (!visit || !toolURL(visit.tool)) return;
      window2.sessionStorage.removeItem(key);
      document2.querySelector('[data-tool="' + visit.tool + '"]')?.focus({ preventScroll: true });
      if (Number.isFinite(visit.scroll)) window2.scrollTo(0, visit.scroll);
    } catch {
    }
  }
  window2.addEventListener("pageshow", restore);
  restore();
}
function showPanelUpdate(doc) {
  const dialog = doc.createElement("dialog");
  dialog.className = "sync-dialog";
  dialog.setAttribute("aria-label", "Update Notepad");
  dialog.innerHTML = '<h2>Update Notepad</h2><p>Reload the updated Notepad extension to use Vault and Prompts here.</p><button type="button" class="action">Back to Notepad</button>';
  dialog.querySelector("button").addEventListener("click", () => dialog.close());
  dialog.addEventListener("close", () => dialog.remove(), { once: true });
  doc.body.append(dialog);
  dialog.showModal();
}

// src/link-entry.js
function fallback(message) {
  const screen = document.querySelector("#screen");
  const copy = document.createElement("p");
  copy.className = "empty";
  copy.textContent = message;
  const link = document.createElement("a");
  link.href = pagesURL;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.className = "action sign-in-link";
  link.textContent = "Open Notepad";
  screen.replaceChildren(copy, link);
  document.querySelector("#notepad").setAttribute("aria-busy", "false");
}
async function start() {
  const framed = window.top !== window;
  if (framed && window.location.ancestorOrigins?.[0] !== extensionOrigin) {
    fallback("Open Notepad in its own tab.");
    return;
  }
  let panelSupportsTools = false;
  if (framed) window.addEventListener("message", (event) => {
    if (event.origin !== extensionOrigin || event.source !== window.parent) return;
    if (event.data?.type === "notepad:panel-tools") {
      panelSupportsTools = true;
      if (getTool(event.data.focus)) {
        document.querySelector('[data-tool="' + event.data.focus + '"]')?.focus();
      }
    }
  });
  function openInPanel(tool) {
    if (panelSupportsTools) window.parent.postMessage({ type: "notepad:open-tool", tool }, extensionOrigin);
    else showPanelUpdate(document);
  }
  await startSharedNotebook(window, document, {
    addTools: (screen) => addToolTiles(screen, framed ? openInPanel : void 0),
    ready: () => {
      if (framed) window.parent.postMessage({ type: "notepad:ready", tools: true }, extensionOrigin);
    }
  });
  if (!framed) rememberWebTool(window, document);
}
start().catch((error) => fallback(error.message === "invalid-link" ? "This private link is incomplete. Copy it again from Sync devices." : "Notepad could not open the notebook remembered on this device. Check browser storage and reopen it."));
