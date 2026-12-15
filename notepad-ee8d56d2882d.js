// src/notes.js
var TITLE_LIMIT = 120;
var BODY_LIMIT = 15e4;
var NoteDeleted = class extends Error {
};
var LibraryChanged = class extends Error {
};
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
  const temporary = /* @__PURE__ */ new Map();
  function get(slot) {
    if (temporary.has(slot)) return temporary.get(slot);
    const value = storage.getItem(prefix + slot);
    return value ? JSON.parse(value) : null;
  }
  return {
    get,
    isTemporary(slot) {
      return temporary.has(slot);
    },
    hasTemporaryEdits() {
      return [...temporary.keys()].some((slot) => slot !== "new");
    },
    missingFrom(notes) {
      const slots = new Set(temporary.keys());
      try {
        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          if (key?.startsWith(prefix)) slots.add(key.slice(prefix.length));
        }
      } catch {
      }
      slots.delete("new");
      for (const note of notes) slots.delete(note.id);
      const missing = [];
      for (const slot of slots) {
        try {
          const draft = get(slot);
          if (draft?.id === slot && Number.isSafeInteger(draft.baseRevision) && draft.baseRevision > 0 && typeof draft.title === "string" && typeof draft.body === "string") missing.push(draft);
        } catch {
        }
      }
      return missing;
    },
    put(slot, editor) {
      const draft = {
        id: editor.id,
        title: editor.title,
        body: editor.body,
        baseRevision: editor.baseRevision,
        copyId: editor.copyId
      };
      try {
        storage.setItem(prefix + slot, JSON.stringify(draft));
        temporary.delete(slot);
      } catch {
        temporary.set(slot, draft);
      }
    },
    remove(slot) {
      temporary.delete(slot);
      storage.removeItem(prefix + slot);
    }
  };
}

// src/saved-library.js
var dates = new Intl.DateTimeFormat(void 0, { dateStyle: "medium" });
var confirmGuardMs = 400;
var confirmWindowMs = 3e3;
var trashIcon = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M7 7l1 13h8l1-13M10 10v7m4-7v7"/></svg>';
function createSavedLibrary({ document: document2, screen, store, openNote, recover, isTemporary, openSync, refresh, notice = "" }) {
  screen.innerHTML = '<p class="list-status" role="status"></p><button type="button" class="action" data-retry-list hidden>Try again</button><div class="recoveries" hidden></div><p class="empty" hidden></p><button class="action" type="button" data-connect-empty hidden>Connect to my other device</button><ul class="note-list"></ul>';
  const status = screen.querySelector(".list-status");
  const empty = screen.querySelector(".empty");
  const connect = screen.querySelector("[data-connect-empty]");
  const list = screen.querySelector(".note-list");
  const recoveries = screen.querySelector(".recoveries");
  const retry = screen.querySelector("[data-retry-list]");
  retry.onclick = async () => {
    retry.disabled = true;
    try {
      await refresh();
    } finally {
      retry.disabled = false;
    }
  };
  const toggle = document2.createElement("button");
  toggle.type = "button";
  toggle.className = "text-button reorder-toggle";
  toggle.id = "reorder-notes";
  toggle.hidden = true;
  if (store.move && store.remove) document2.querySelector(".page-header").append(toggle);
  if (openSync) connect.onclick = openSync;
  let notes = [], state = {}, arranging = false, busy = false, closed = false;
  let armed, timer, focusAfter;
  let message = notice, failed = false;
  function disarm() {
    clearTimeout(timer);
    armed = null;
  }
  function setMessage(text, error = false) {
    message = text;
    failed = error;
  }
  toggle.onclick = () => {
    arranging = !arranging;
    disarm();
    setMessage("");
    paint();
  };
  async function apply(note, action, neighbor) {
    if (busy || closed) return;
    busy = true;
    disarm();
    focusAfter = { id: note.id, action, index: notes.findIndex((item) => item.id === note.id) };
    setMessage(action === "delete" ? "Deleting\u2026" : "Moving\u2026");
    paint();
    try {
      if (action === "delete") await store.remove(note.id, note.revision);
      else await store.move(note.id, neighbor.id, action);
      setMessage(action === "delete" ? "Note deleted." : "");
    } catch (error) {
      setMessage(error instanceof LibraryChanged ? "The list changed on another device. Review it and try again." : "Could not update Saved Notes. Check your connection and try again.", true);
    }
    if (closed) return;
    try {
      await refresh();
    } finally {
      busy = false;
      if (!closed) paint();
    }
  }
  function tapDelete(note) {
    const now = Date.now();
    if (armed?.id === note.id && armed.revision === note.revision && now - armed.at < confirmWindowMs) {
      if (now - armed.at >= confirmGuardMs) void apply(note, "delete");
      return;
    }
    disarm();
    armed = { id: note.id, revision: note.revision, at: now };
    setMessage("");
    timer = setTimeout(() => {
      disarm();
      if (!closed) paint();
    }, confirmWindowMs);
    paint();
  }
  function control(action, name, disabled, activate) {
    const button = document2.createElement("button");
    button.type = "button";
    button.className = "arrange-control";
    button.dataset.action = action;
    button.setAttribute("aria-label", name);
    button.disabled = busy || state.loadError || disabled;
    button.onclick = activate;
    return button;
  }
  function arrangeRow(note, index) {
    const label = noteLabel(note);
    const confirming = armed?.id === note.id;
    const row = document2.createElement("div");
    row.className = "note-row arrange-row";
    const remove = control("delete", (confirming ? "Tap again to delete " : "Delete ") + label, false, () => tapDelete(note));
    remove.setAttribute("aria-pressed", String(confirming));
    remove.innerHTML = '<span class="delete-mark" aria-hidden="true">' + (confirming ? trashIcon : "\xD7") + "</span>";
    const title = document2.createElement("span");
    title.className = "tile-title";
    title.textContent = label;
    row.append(remove, title);
    if (confirming) {
      const hint = document2.createElement("span");
      hint.className = "delete-hint";
      hint.setAttribute("role", "status");
      hint.textContent = "Tap again to delete";
      row.append(hint);
    } else {
      const arrows = document2.createElement("span");
      arrows.className = "arrange-arrows";
      for (const [action, offset] of [["up", -1], ["down", 1]]) {
        const neighbor = notes[index + offset];
        const arrow = control(action, "Move " + label + " " + action, !neighbor, () => {
          if (neighbor) void apply(note, action, neighbor);
        });
        arrow.innerHTML = '<span aria-hidden="true" class="move-chevron"></span>';
        arrows.append(arrow);
      }
      row.append(arrows);
    }
    return row;
  }
  function openRow(note) {
    const button = document2.createElement("button");
    button.type = "button";
    button.className = "note-row";
    button.dataset.noteId = note.id;
    button.innerHTML = '<span><span class="tile-title"></span><span class="tile-subtitle"></span><time class="note-date"></time></span><span class="glyph glyph-next" aria-hidden="true"></span>';
    button.querySelector(".tile-title").textContent = noteLabel(note);
    const preview = button.querySelector(".tile-subtitle");
    preview.textContent = isTemporary(note.id) ? "Temporary edits \xB7 Save before closing" : notePreview(note);
    preview.hidden = !preview.textContent;
    const time = button.querySelector(".note-date");
    time.dateTime = note.updated_at;
    time.textContent = dates.format(new Date(note.updated_at));
    button.onclick = () => openNote(note);
    return button;
  }
  function showDrafts() {
    recoveries.hidden = arranging || !state.missing.length;
    const focused = document2.activeElement?.dataset?.recover;
    recoveries.replaceChildren();
    if (recoveries.hidden) return;
    for (const draft of state.missing) {
      const button = document2.createElement("button");
      button.className = "recovery";
      button.type = "button";
      button.dataset.recover = draft.id;
      button.innerHTML = '<strong></strong><span>Recover local draft</span><i class="glyph glyph-next" aria-hidden="true"></i>';
      button.querySelector("strong").textContent = noteLabel(draft);
      if (isTemporary(draft.id)) button.querySelector("span").textContent = "Temporary draft \xB7 Save before closing";
      button.onclick = () => recover(draft.id);
      recoveries.append(button);
      if (draft.id === focused) button.focus({ preventScroll: true });
    }
  }
  function paint() {
    if (closed) return;
    const active = document2.activeElement;
    const focused = active?.closest?.("li");
    const restore = !busy && focusAfter || (focused && list.contains(focused) ? {
      id: focused.dataset.id,
      action: active.dataset.action,
      index: [...list.children].indexOf(focused)
    } : null);
    if (!busy) focusAfter = null;
    if (!notes.length) {
      arranging = false;
      disarm();
    }
    if (armed && (state.loadError || !notes.some((note) => note.id === armed.id && note.revision === armed.revision))) disarm();
    toggle.hidden = !state.loaded || !notes.length;
    toggle.disabled = busy || state.loadError && !arranging;
    toggle.textContent = arranging ? "Done" : "Reorder";
    toggle.setAttribute("aria-pressed", String(arranging));
    retry.hidden = !state.loadError;
    status.textContent = state.loadError ? "Could not refresh saved notes." : message || (state.connected === false ? "Reconnecting\u2026" : "");
    status.dataset.error = String(failed || state.loadError);
    showDrafts();
    empty.hidden = notes.length > 0 || state.loadError || !recoveries.hidden;
    empty.textContent = state.loaded ? "No saved notes yet." : "Loading notes\u2026";
    connect.hidden = !openSync || !state.loaded || empty.hidden;
    const rows = notes.map((note, index) => {
      const li = document2.createElement("li");
      li.dataset.id = note.id;
      li.append(arranging ? arrangeRow(note, index) : openRow(note));
      return li;
    });
    list.replaceChildren(...rows);
    if (restore) {
      const row = rows.find((item) => item.dataset.id === restore.id) || rows[Math.min(restore.index, rows.length - 1)];
      const same = [...row?.querySelectorAll("button") || []].find((b) => !b.disabled && b.dataset.action === restore.action);
      const fallback = toggle.isConnected && !toggle.hidden ? toggle : document2.querySelector(".back-button");
      const target = same || row?.querySelector("button:not(:disabled)") || fallback;
      target?.focus({ preventScroll: true });
    }
  }
  return {
    render(nextNotes, nextState) {
      notes = nextNotes;
      state = nextState;
      paint();
    },
    close() {
      closed = true;
      disarm();
      toggle.remove();
    }
  };
}

// src/app.js
function mountNotepad({ window: window2, document: document2, auth, accountId = "local-qa", makeStore, openSync, addTools, savedLabel = "Saved", draftStorage, download = downloadMarkdown }) {
  const root = document2.querySelector("#notepad");
  const screen = document2.querySelector("#screen");
  const heading = root.querySelector("h1");
  const back = root.querySelector(".back-button");
  const brand = root.querySelector(".brand-mark");
  const accountButton = root.querySelector(".account-button");
  if (openSync) {
    accountButton.innerHTML = '<svg class="glyph" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 11a9 9 0 0 1 15-5l3 3m0-5v5h-5M21 13a9 9 0 0 1-15 5l-3-3m0 5v-5h5"/></svg>Sync devices';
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
  let loading = false;
  let libraryView;
  let libraryScroll = 0;
  function show(name, title, markup, focus = false) {
    libraryView?.close();
    libraryView = null;
    screenName = name;
    screen.innerHTML = markup;
    back.hidden = name === "home" || name === "auth";
    brand.hidden = !back.hidden;
    accountButton.hidden = !auth && !openSync || name !== "home" && !(name === "library" && openSync && !store?.move);
    heading.textContent = title;
    root.setAttribute("aria-busy", "false");
    if (focus) {
      heading.tabIndex = -1;
      heading.focus();
    }
  }
  function home(returnTo) {
    show("home", "Notepad", `
      <nav class="home-actions" aria-label="Notes">
        <button class="home-tile" type="button" id="new-note">
          <span class="tile-icon" aria-hidden="true">
            <svg class="glyph" viewBox="0 0 24 24"><path d="M5 12h14M12 5v14"/></svg>
          </span>
          <span class="tile-title">New Note<span class="tile-subtitle" id="draft-label" hidden>Resume your draft</span></span>
          <span class="glyph glyph-next" aria-hidden="true"></span>
        </button>
        <button class="home-tile" type="button" id="saved-notes">
          <span class="tile-icon" aria-hidden="true">
            <svg class="glyph" viewBox="0 0 24 24"><rect x="7" y="3" width="14" height="15" rx="2.5"/><path d="M3 7v11a3 3 0 0 0 3 3h11M11 8h6m-6 4h4"/></svg>
          </span>
          <span class="tile-title">Saved Notes<span class="tile-subtitle" id="edit-label" hidden>Temporary edits \xB7 Save before closing</span></span>
          <span class="glyph glyph-next" aria-hidden="true"></span>
        </button>
      </nav>`);
    const draftLabel = screen.querySelector("#draft-label");
    draftLabel.hidden = !readDraft("new");
    if (drafts.isTemporary("new")) draftLabel.textContent = "Temporary draft \xB7 Save before closing";
    screen.querySelector("#edit-label").hidden = !drafts.hasTemporaryEdits();
    screen.querySelector("#new-note").addEventListener("click", () => openEditor(null));
    screen.querySelector("#saved-notes").addEventListener("click", () => library(true));
    addTools?.(screen);
    if (returnTo) screen.querySelector(returnTo).focus();
  }
  function library(focus, notice) {
    show("library", "Saved Notes", "", focus);
    libraryView = createSavedLibrary({
      document: document2,
      screen,
      store,
      openNote: openEditor,
      openSync,
      refresh,
      notice,
      isTemporary: drafts.isTemporary,
      recover(id) {
        const draft = readDraft(id);
        if (draft) openEditor(null, draft);
        else paintLibrary();
      }
    });
    paintLibrary();
    if (!loading) void refresh();
  }
  function paintLibrary() {
    const missing = store.remove && loaded && !loadError ? drafts.missingFrom(notes) : [];
    libraryView?.render(notes, { loaded, loadError, connected, missing });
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
  function newEditor(note, recovered) {
    const slot = note?.id ?? recovered?.id ?? "new";
    const draft = recovered ?? readDraft(slot);
    const fields = draft ?? note;
    const baseRevision = draft ? draft.baseRevision : note?.revision ?? null;
    return {
      id: fields?.id ?? window2.crypto.randomUUID(),
      slot,
      baseRevision,
      copyId: draft?.copyId,
      origin: note || recovered ? "library" : "home",
      title: fields?.title ?? "",
      body: fields?.body ?? "",
      dirty: Boolean(draft),
      busy: false,
      latest: note,
      deleted: Boolean(recovered),
      recovered: Boolean(recovered),
      conflict: Boolean(recovered || draft && note && baseRevision !== note.revision && !sameText(draft, note))
    };
  }
  function openEditor(note, recovered) {
    if (screenName === "library") libraryScroll = window2.scrollY || 0;
    editor = newEditor(note, recovered);
    show("editor", recovered ? "Recover Draft" : note ? "Edit Note" : "New Note", `
      <form class="editor-form">
        <div class="paper">
          <label for="note-title" class="visually-hidden">Title (optional)</label>
          <input id="note-title" class="note-title" maxlength="${TITLE_LIMIT}" placeholder="Title (optional)" autocomplete="off">
          <label for="note-body" class="visually-hidden">Note</label>
          <textarea id="note-body" class="note-body" maxlength="${BODY_LIMIT}" placeholder="Write something\u2026"></textarea>
        </div>
        <div class="editor-actions">
          <p class="draft-warning" role="alert"></p>
          <p class="editor-status" role="status"></p>
          <div class="button-row">
            <button type="submit" class="action primary" id="save-note">Save</button>
            <button type="button" class="action" id="export-note">Save &amp; Download .md</button>
          </div>
          <div class="conflict" hidden>
            <p role="status"></p>
            <div class="button-row">
              <button class="action primary" type="button" id="save-copy">Save as new note</button>
              <button class="action" type="button" id="use-latest">Discard draft and load latest</button>
            </div>
          </div>
        </div>
      </form>`);
    editorUI = {
      title: screen.querySelector("#note-title"),
      body: screen.querySelector("#note-body"),
      status: screen.querySelector(".editor-status"),
      warning: screen.querySelector(".draft-warning"),
      save: screen.querySelector("#save-note"),
      export: screen.querySelector("#export-note"),
      conflict: screen.querySelector(".conflict"),
      copy: screen.querySelector("#save-copy"),
      latest: screen.querySelector("#use-latest")
    };
    syncEditorFields();
    if (editor.dirty) draftStatus();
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
      if (editor.deleted) {
        clearDraft(editor.slot);
        library(true);
        return;
      }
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
  function setText(element, text) {
    if (element.textContent !== text) element.textContent = text;
  }
  function setStatus(message, error = false) {
    setText(editorUI.status, message);
    if (editorUI.status.dataset.error !== String(error)) editorUI.status.dataset.error = String(error);
  }
  function draftStatus() {
    setStatus(editor.dirty && !drafts.isTemporary(editor.slot) ? "Draft on this device" : "");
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
    if (editor.dirty) drafts.put(editor.slot, editor);
    else clearDraft(editor.slot);
    draftStatus();
    updateEditorActions();
  }
  function updateEditorActions() {
    const empty = !editor.title.trim() && !editor.body.trim();
    setText(editorUI.warning, drafts.isTemporary(editor.slot) ? "Only in this window. Save or copy your text before closing." : "");
    editorUI.save.parentElement.hidden = editor.conflict;
    editorUI.save.disabled = empty || editor.busy || editor.conflict;
    editorUI.export.disabled = editorUI.save.disabled;
    setText(editorUI.export, editor.downloadReady ? "Download .md" : "Save & Download .md");
    editorUI.copy.disabled = empty || editor.busy;
    editorUI.latest.disabled = editor.busy || !editor.latest && !editor.deleted;
    if (editor.conflict) {
      setText(editorUI.latest, editor.deleted ? "Discard draft and go back" : "Discard draft and load latest");
      let message = "This note changed elsewhere. Save your edits separately or load the latest version.";
      if (editor.deleted) message = editor.recovered ? "The original is no longer in Saved Notes. Keep this draft as a new note or discard it." : "This note was deleted on another device. You can keep your draft as a new note.";
      setText(editorUI.conflict.querySelector("p"), message);
    }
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
    if (copy) drafts.put(current.slot, current);
    current.busy = true;
    updateEditorActions();
    setStatus("Saving\u2026");
    try {
      const saved = await store.save({ ...request, unchanged: !copy && sameText(request, current.latest) });
      if (editor !== current || screenName !== "editor") return;
      const index = notes.findIndex((note) => note.id === saved.id);
      if (index < 0) notes = [saved, ...notes];
      else notes = notes.with(index, saved);
      clearDraft(current.slot);
      Object.assign(current, saved, { slot: saved.id, baseRevision: saved.revision, latest: saved, dirty: false, conflict: false, deleted: false, recovered: false, copyId: null, downloadReady: null });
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
      if (error instanceof NoteDeleted && !copy) {
        onEditorDeleted();
      } else if (error instanceof RevisionConflict && !copy) {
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
        setStatus(drafts.isTemporary(current.slot) || !current.dirty ? "Save failed. Try again when connected." : "Save failed. Your draft is still here. Try again when connected.", true);
      }
    } finally {
      current.busy = false;
      if (editor === current && screenName === "editor") updateEditorActions();
    }
  }
  function onEditorDeleted() {
    if (!editor.dirty) {
      back.disabled = false;
      library(true, "This note was deleted on another device.");
      return;
    }
    Object.assign(editor, { latest: null, conflict: true, deleted: true, downloadReady: null });
    draftStatus();
    updateEditorActions();
  }
  function reconcileEditor() {
    if (editor.busy || editor.baseRevision === null) return;
    const latest = notes.find((note) => note.id === editor.id);
    if (!latest && store.remove) {
      if (!editor.deleted) onEditorDeleted();
      return;
    }
    if (!latest || latest.revision <= (editor.latest?.revision ?? 0)) return;
    editor.latest = latest;
    editor.deleted = false;
    editor.recovered = false;
    heading.textContent = "Edit Note";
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
    loading = true;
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
    loading = false;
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
    loading = false;
    loaded = false;
    loadError = false;
    connected = !auth;
    back.disabled = false;
    if (!account) {
      drafts = null;
      signInScreen();
      return;
    }
    drafts = makeDrafts(draftStorage ?? window2.localStorage, account);
    store = makeStore(account);
    home();
    unsubscribe = store.subscribe(refresh, (online) => {
      connected = online;
      if (screenName === "library") paintLibrary();
    });
  }
  back.addEventListener("click", () => {
    if (screenName === "editor" && editor.origin === "library") {
      library(true);
      const row = [...screen.querySelectorAll("[data-note-id], [data-recover]")].find((button) => (button.dataset.noteId ?? button.dataset.recover) === editor.id);
      if (row) {
        window2.scrollTo?.(0, libraryScroll);
        row.focus({ preventScroll: true });
      }
    } else home(screenName === "library" ? "#saved-notes" : "#new-note");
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
    libraryView?.close();
    authorization?.();
    unsubscribe?.();
    store = null;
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
      if (error instanceof RevisionConflict && !sameText(error.latest, note)) {
        const id = await alternateId(sourceId, note);
        try {
          await destination.save({ ...saved, id });
        } catch (copyError) {
          if (!(copyError instanceof NoteDeleted)) throw copyError;
        }
      } else if (!(error instanceof NoteDeleted || error instanceof RevisionConflict)) {
        throw error;
      }
    }
    progress?.(index + 1, notes.length);
  }
  return notes.length;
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
    return { id: row.id, revision: row.revision, updated_at: row.updated_at, position: row.position, title, body };
  }
  async function send(path, payload) {
    const headers = { Accept: "application/json", "X-Notebook-Key": access };
    if (payload) headers["Content-Type"] = "application/json";
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15e3);
    try {
      const response = await fetcher(new URL(path, apiOrigin2), {
        method: payload ? "POST" : "GET",
        headers,
        body: payload ? JSON.stringify(payload) : void 0,
        credentials: "omit",
        redirect: "error",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        signal: controller.signal
      });
      const data = await response.json();
      if (response.status === 410) throw new NoteDeleted("This note was deleted.");
      if (!response.ok && response.status !== 409) throw new Error("Could not sync notes.");
      return { status: response.status, data };
    } finally {
      clearTimeout(timer);
    }
  }
  async function request(path, note) {
    const payload = note && { id: note.id, baseRevision: note.baseRevision, unchanged: note.unchanged === true, sealed: await seal(note) };
    const { status, data } = await send(path, payload);
    if (status === 409) {
      const latest = data.latest ? await open(data.latest) : null;
      if (sameText(latest, note)) return latest;
      throw new RevisionConflict(latest);
    }
    if (note) return open(data);
    if (Array.isArray(data.notes)) return { notes: await Promise.all(data.notes.map(open)), next: data.next };
    return data;
  }
  async function manage(action, change) {
    const { status, data } = await send("/api/notes/" + action, change);
    if (status === 409) throw new LibraryChanged();
    if (data.ok !== true) throw new Error("Could not update the list.");
  }
  return { accountId, request, manage };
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
var accountOrigin = "https://osan-notepad.oscarsangenai.chatgpt.site";
var apiOrigin = "https://osan-notepad-sync.oscarsangenai.chatgpt.site";
var extensionOrigin = notepad_panel_v1_default.panelOrigins.release;
var storageName = "osangen:notepad:books:v1";
function inviteFromURL(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const invite = new URLSearchParams(url.hash.slice(1)).get("p");
  return url.origin === accountOrigin && url.pathname === "/" && !url.username && !url.password && typeof invite === "string" && /^[A-Za-z0-9_-]{80}$/u.test(invite) ? invite : null;
}
function keyFromURL(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const pages = new URL(pagesURL);
  const validPage = url.origin === pages.origin && url.pathname.replace(/\/$/u, "") === "/notepad" || url.origin === accountOrigin && url.pathname === "/";
  if (url.username || url.password || !validPage) return null;
  const key = new URLSearchParams(url.hash.slice(1)).get("notebook");
  return isNotebookKey(key) ? key : null;
}
function selectNotebook(storage, incoming, shelf = storageName, mode) {
  if (incoming != null && !isNotebookKey(incoming)) throw new Error("Incomplete notebook link.");
  const raw = storage.getItem(shelf);
  const books = raw === null ? { keys: [], active: null } : JSON.parse(raw);
  if (!books || !Array.isArray(books.keys) || books.keys.some((key) => !isNotebookKey(key)) || (books.keys.length ? !books.keys.includes(books.active) : books.active !== null)) throw new Error("Could not read the saved notebooks.");
  const selected = incoming || books.active;
  if (!selected) return books;
  if (!books.keys.includes(selected)) books.keys.push(selected);
  if (books.active !== selected || mode && books.mode !== mode) {
    books.active = selected;
    if (mode) books.mode = mode;
    storage.setItem(shelf, JSON.stringify(books));
  }
  return books;
}
function showDevices(win, books, connect, openLegacy, importLegacy, options = {}) {
  const doc = win.document;
  let link = options.personalURL ? null : pagesURL + "#notebook=" + books.active;
  const dialog = doc.createElement("dialog");
  dialog.className = "sync-dialog";
  dialog.setAttribute("aria-labelledby", "sync-heading");
  dialog.innerHTML = `
    <h2 id="sync-heading" tabindex="-1" autofocus>Sync devices</h2>
    <p>Open your link once on each device to sync saved notes. Drafts stay on this device. <strong>Anyone with the link can read and edit your notes.</strong></p>
    <div class="button-row">
      <button class="action primary" type="button" data-copy>Copy private link</button>
      <button class="action" type="button" data-share hidden>Share link</button>
    </div>
    <label data-manual hidden>Your private link<input readonly type="text" spellcheck="false"></label>
    <p role="status" data-status></p>
    <details open><summary>Connect another notebook</summary>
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
  if (options.personalURL) {
    const copy = get("[data-copy]"), share2 = get("[data-share]");
    copy.textContent = "Copy personal link";
    const open = doc.createElement("a");
    open.textContent = "Open personal link";
    open.className = "text-button";
    open.target = win.top === win ? "_self" : "_blank";
    open.rel = "noopener noreferrer";
    get(".button-row").after(open);
    copy.disabled = share2.disabled = true;
    open.hidden = true;
    options.personalURL().then((url) => {
      link = url;
      open.href = url;
      open.hidden = false;
      copy.disabled = share2.disabled = false;
    }).catch(() => {
      status.textContent = "Couldn\u2019t get your personal link. Reconnect and reopen Sync devices.";
    });
  }
  if (options.recovery) {
    const link2 = doc.createElement("a");
    link2.className = "text-button";
    link2.textContent = "Find my previous account notes";
    link2.href = options.recovery;
    link2.target = win.top === win ? "_self" : "_blank";
    link2.rel = "noopener noreferrer";
    get("[data-close]").before(link2);
  }
  function manualCopy() {
    manual.hidden = false;
    const input = manual.querySelector("input");
    input.value = link;
    input.focus();
    input.select();
    status.textContent = "Copy the selected link.";
  }
  get("[data-copy]").addEventListener("click", async () => {
    if (!link) return;
    try {
      await win.navigator.clipboard.writeText(link);
      status.textContent = options.personalURL ? "Personal link copied." : "Private link copied.";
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
    const value = get("[name=link]").value.trim();
    const key = keyFromURL(value), invite = inviteFromURL(value);
    if (key) switchTo(key);
    else if (invite && options.resolveInvite) options.resolveInvite(invite).then(switchTo).catch(() => {
      get("[data-invalid]").textContent = "Couldn\u2019t open that link. Check the link and your connection.";
    });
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
function createSiteAPI(origin, fetch2 = globalThis.fetch) {
  return async function request(path, payload, accountId) {
    const headers = { Accept: "application/json" };
    if (accountId) headers["X-Notepad-Account"] = accountId;
    if (payload) headers["Content-Type"] = "application/json";
    const response = await fetch2(new URL(path, origin), {
      method: payload ? "POST" : "GET",
      body: payload ? JSON.stringify(payload) : void 0,
      headers,
      credentials: "include",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(15e3)
    });
    if (!response.headers.get("content-type")?.includes("application/json")) throw new Error("Sign-in required.");
    const data = await response.json();
    if (response.status === 409) throw new RevisionConflict(data.latest);
    if (!response.ok) throw new Error("Notepad request failed.");
    return data;
  };
}
function createSiteStore(request, owner, window2, manage) {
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
      return notes.sort((a, b) => (b.position ?? 0) - (a.position ?? 0) || b.updated_at.localeCompare(a.updated_at) || a.id.localeCompare(b.id));
    },
    save(note) {
      return request("/api/notes", note, owner);
    },
    ...manage && {
      move(id, neighborId, direction) {
        return manage("move", { id, neighborId, direction });
      },
      remove(id, baseRevision) {
        return manage("delete", { id, baseRevision });
      }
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

// src/account-notebook.js
var pagesOrigin = "https://osangen.github.io";
var uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;
var deviceShelf = "osangen:notepad:device-books:v1";
async function shareRequest(fetcher, data) {
  const response = await fetcher(new URL("/api/personal-link", accountOrigin), {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify(data),
    credentials: "omit",
    cache: "no-store",
    redirect: "error",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(8e3)
  });
  if (!response.ok) throw Error("personal-link-unavailable");
  return response.json();
}
async function deviceConnection(fetcher) {
  const response = await fetcher(new URL("/api/device-connection", accountOrigin), {
    headers: { Accept: "application/json" },
    credentials: "include",
    redirect: "error",
    cache: "no-store",
    referrerPolicy: "no-referrer",
    signal: AbortSignal.timeout(8e3)
  });
  if (response.status === 401) return null;
  if (!response.ok || !response.headers.get("content-type")?.includes("application/json")) throw Error("account-unavailable");
  const data = await response.json();
  if (data.protocol !== "notepad-account-v1" || !isNotebookKey(data.notebook) || data.kind && !["account", "device"].includes(data.kind)) throw Error("account-unavailable");
  return { key: data.notebook, kind: data.kind || "account" };
}
function previousSourceAllowed(storage, source, owner) {
  const name = "notepad:previous-owner:v1:" + source;
  const claimed = storage.getItem(name);
  if (claimed && claimed !== owner) return false;
  if (!claimed) storage.setItem(name, owner);
  return true;
}
async function bringNotes(storage, owner, source, notes, destination) {
  if (owner === source || !previousSourceAllowed(storage, source, owner)) return;
  for (const note of notes) {
    if (!note || !uuid.test(note.id) || !Number.isSafeInteger(note.revision) || note.revision < 1 || typeof note.title !== "string" || note.title.length > TITLE_LIMIT || typeof note.body !== "string" || note.body.length > BODY_LIMIT) throw Error("invalid-previous-note");
    const mark = "notepad:import:v1:" + owner + ":" + source + ":" + note.id;
    if (Number(storage.getItem(mark) || 0) >= note.revision) continue;
    await copySavedNotes({ list: async () => [note] }, destination, source);
    storage.setItem(mark, String(note.revision));
  }
}
async function activeLinkStore(win, fetcher = fetch) {
  const key = selectNotebook(win.localStorage).active;
  if (!key) return null;
  const client = await createLinkClient(key, apiOrigin, fetcher);
  if (win.localStorage.getItem("notepad:explicit-link:" + client.accountId)) return null;
  return { id: client.accountId, store: createSiteStore(client.request, client.accountId, win) };
}
async function openAccount(win, doc, { addTools, ready, legacy, fetcher = fetch, previousSite = false, previousLink = false, openLegacy } = {}) {
  let storage;
  try {
    storage = win.localStorage;
    storage?.getItem(deviceShelf);
  } catch {
    storage = null;
  }
  const books = () => storage ? selectNotebook(storage, null, deviceShelf) : { keys: [], active: null };
  const url = new URL(win.location.href);
  const invite = inviteFromURL(url.href);
  const resolveInvite = async (value) => {
    const response = await shareRequest(fetcher, { invite: value });
    if (!isNotebookKey(response.notebook)) throw Error("invalid-personal-link");
    return response.notebook;
  };
  const incoming = invite ? await resolveInvite(invite) : keyFromURL(url.href);
  if (/(?:^#|&)(?:p|notebook)=/u.test(url.hash) && !incoming) throw Error("invalid-personal-link");
  const recoverAccount = url.searchParams.get("recover") === "1";
  const cached = books();
  let connection;
  if (!incoming && (recoverAccount || cached.mode !== "link")) {
    try {
      connection = await deviceConnection(fetcher);
    } catch (error) {
      if (!cached.active) throw error;
    }
  }
  const remembered = books();
  const verified = !incoming && (remembered.mode !== "link" || recoverAccount) && connection?.kind === "account";
  const previous = !verified && !incoming && !remembered.active && storage ? selectNotebook(storage).active : null;
  const key = incoming || verified && connection.key || remembered.active || previous || connection?.key || newNotebookKey();
  const mode = incoming || previous ? "link" : verified ? "account" : remembered.mode || "device";
  if (storage) {
    selectNotebook(storage, key, deviceShelf, mode);
    if (recoverAccount) {
      url.searchParams.delete("recover");
      win.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
  }
  const client = await createLinkClient(key, apiOrigin, fetcher);
  function checkSelection() {
    if (storage && books().active !== key) throw Error("notebook-changed");
  }
  const remote = createSiteStore(client.request, client.accountId, win, async (action, change) => {
    checkSelection();
    return client.manage(action, change);
  });
  async function verifyOwner() {
    checkSelection();
    const current = await deviceConnection(fetcher);
    if (current?.kind !== "account" || current.key !== key) throw Error("account-changed");
  }
  const store = { ...remote, async save(note) {
    checkSelection();
    return remote.save(note);
  } };
  function switchNotebook(next) {
    if (storage) {
      selectNotebook(storage, next, deviceShelf, "link");
      if (incoming) win.history.replaceState(null, "", url.pathname + url.search);
      win.location.reload();
    } else win.location.assign(accountOrigin + "/#notebook=" + next);
  }
  let personal = invite ? url.href : null;
  const openSync = () => showDevices(win, storage ? books() : { keys: [key], active: key }, switchNotebook, openLegacy, void 0, {
    async personalURL() {
      if (personal) return personal;
      const { invite: invite2 } = await shareRequest(fetcher, { notebook: key });
      const link = accountOrigin + "/#p=" + invite2;
      if (!inviteFromURL(link)) throw Error("invalid-personal-link");
      personal = link;
      return link;
    },
    resolveInvite,
    recovery: mode === "account" ? null : accountOrigin + "/signin-with-chatgpt?return_to=%2F%3Frecover%3D1"
  });
  const draftStorage = storage || { getItem: () => null, removeItem() {
  }, setItem() {
    throw Error("storage-unavailable");
  } };
  mountNotepad({
    window: win,
    document: doc,
    accountId: client.accountId,
    makeStore: () => store,
    addTools,
    openSync,
    draftStorage,
    savedLabel: "Saved to your notebook"
  });
  doc.querySelector("#notepad").dataset.notebookMode = mode;
  const notice = doc.createElement("p");
  notice.className = "import-status";
  notice.setAttribute("role", "status");
  notice.hidden = true;
  doc.querySelector("#notepad").append(notice);
  const reportError = () => {
    notice.hidden = false;
    notice.textContent = "Your previous notes are safe. Notepad will retry copying them when you reconnect.";
  };
  let pending;
  async function importRows(source, rows) {
    if (!rows.length) return;
    await verifyOwner();
    if (!storage) throw Error("storage-unavailable");
    await bringNotes(storage, client.accountId, source, rows, remote);
  }
  async function recover() {
    if (pending) return pending;
    pending = (async () => {
      if (legacy && previousSourceAllowed(storage, "local-qa", client.accountId))
        await importRows("local-qa", await legacy.list());
      if (legacy || previousLink) {
        const active = await activeLinkStore(win, fetcher);
        if (active && active.id !== client.accountId && previousSourceAllowed(storage, active.id, client.accountId)) await importRows(active.id, await active.store.list());
      }
      if (previousSite) {
        const request = createSiteAPI(accountOrigin, fetcher);
        const session = await request("/api/session");
        if (!session?.accountId) throw Error("previous-account-unavailable");
        const previous2 = createSiteStore(request, session.accountId, win);
        await importRows("previous-account-" + client.accountId, await previous2.list());
      }
      notice.hidden = true;
    })().catch(reportError).finally(() => {
      pending = null;
    });
    return pending;
  }
  if (verified && storage) {
    void recover();
    win.addEventListener("online", recover);
  }
  win.addEventListener("storage", (e) => {
    if ((e.key === deviceShelf || e.key === null) && storage && books().active !== key) win.location.reload();
  });
  win.addEventListener("hashchange", () => {
    if (keyFromURL(win.location.href) || inviteFromURL(win.location.href)) win.location.reload();
  });
  ready?.(client.accountId, verified && storage ? importRows : null, reportError);
  if (url.searchParams.get("personal") === "1") openSync();
  return { id: client.accountId, importRows };
}
function accountUnavailable(win, doc) {
  const screen = doc.querySelector("#screen");
  doc.querySelector("#notepad").setAttribute("aria-busy", "false");
  screen.innerHTML = '<section class="connect-card"><h2>Couldn\u2019t open Notepad</h2><p>Check your connection and reopen your original Notepad link.</p><button class="action primary" data-retry>Try again</button></section>';
  screen.querySelector("[data-retry]").onclick = () => win.location.reload();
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

// src/account-bridge.js
async function exportPrevious(win, event, expected, fetcher) {
  if (!expected || event.source !== expected || event.origin !== accountOrigin || event.data?.type !== "notepad:import-request" || !/^[\w-]{22}$/u.test(event.data.owner) || !event.ports?.[0]) return;
  const port = event.ports[0], owner = event.data.owner;
  try {
    const source = await activeLinkStore(win, fetcher);
    if (source && source.id !== owner && previousSourceAllowed(win.localStorage, source.id, owner)) {
      const mark = (id) => "notepad:sent:v1:" + owner + ":" + source.id + ":" + id;
      const pending = (await source.store.list()).filter((note) => Number(win.localStorage.getItem(mark(note.id)) || 0) < note.revision);
      for (let i = 0; i < pending.length; i += 4) {
        const rows = pending.slice(i, i + 4);
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(Error("copy-timeout")), 6e4);
          port.onmessage = (e) => {
            clearTimeout(timer);
            e.data?.ok === true ? resolve() : reject(Error("copy-failed"));
          };
          port.postMessage({ type: "notes", source: source.id, rows });
        });
        for (const note of rows) win.localStorage.setItem(mark(note.id), String(note.revision));
      }
    }
    port.postMessage({ type: "done" });
  } catch {
    port.postMessage({ type: "failed" });
  } finally {
    port.close();
  }
}
function requestPrevious(peer, owner, importRows, reportError) {
  const channel = new MessageChannel();
  const port = channel.port1;
  const timer = setTimeout(() => port.close(), 9e4);
  const close = () => {
    clearTimeout(timer);
    port.close();
  };
  let busy = false;
  port.onmessage = async (e) => {
    const data = e.data;
    if (data?.type === "done") {
      close();
      return;
    }
    if (busy || data?.type !== "notes" || !/^[\w-]{22}$/u.test(data.source) || !Array.isArray(data.rows) || data.rows.length < 1 || data.rows.length > 4) {
      reportError();
      close();
      return;
    }
    busy = true;
    try {
      await importRows(data.source, data.rows);
      port.postMessage({ ok: true });
    } catch {
      port.postMessage({ ok: false });
      reportError();
      close();
    } finally {
      busy = false;
    }
  };
  peer.postMessage({ type: "notepad:import-request", owner }, pagesOrigin, [channel.port2]);
}
function recoverFromPages(win, doc, owner, importRows, reportError, nested) {
  if (nested) {
    const ask2 = () => requestPrevious(win.parent, owner, importRows, reportError);
    ask2();
    win.addEventListener("online", ask2);
    return;
  }
  const legacy = doc.createElement("iframe");
  legacy.hidden = true;
  legacy.title = "Recover previous Notepad saves";
  legacy.referrerPolicy = "no-referrer";
  legacy.setAttribute("sandbox", "allow-scripts allow-same-origin");
  legacy.src = pagesURL + "?previous-export=1";
  const ask = () => {
    if (legacy.contentWindow) requestPrevious(legacy.contentWindow, owner, importRows, reportError);
  };
  legacy.addEventListener("load", ask);
  win.addEventListener("online", ask);
  doc.body.append(legacy);
}
async function openAccountFrame(win, doc, { inPin, openTool, ready, fetcher } = {}) {
  if (!inPin) {
    try {
      const previous = await activeLinkStore(win, fetcher);
      if (!previous || !(await previous.store.list()).length) {
        win.location.replace(accountOrigin + "/");
        return;
      }
    } catch {
      win.location.replace(accountOrigin + "/");
      return;
    }
  }
  const frame = doc.createElement("iframe");
  frame.className = "account-frame";
  frame.title = "My Notepad";
  frame.referrerPolicy = "no-referrer";
  frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-forms allow-downloads allow-popups allow-popups-to-escape-sandbox");
  frame.src = accountOrigin + (inPin ? "/?panel=1" : "/?from=web");
  const status = doc.createElement("p");
  status.className = "account-wait";
  status.textContent = "Opening your notebook\u2026";
  const timer = win.setTimeout(() => {
    if (!inPin) {
      win.location.replace(accountOrigin + "/");
      return;
    }
    status.replaceChildren();
    const link = doc.createElement("a");
    link.className = "action";
    link.href = accountOrigin + "/";
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Open Notepad";
    status.append(link);
  }, 6500);
  win.addEventListener("message", (e) => {
    if (e.source !== frame.contentWindow || e.origin !== accountOrigin) return;
    if (e.data?.type === "notepad:account-ready") {
      win.clearTimeout(timer);
      status.remove();
      return;
    }
    if (e.data?.type === "notepad:import-request") {
      void exportPrevious(win, e, frame.contentWindow, fetcher);
      return;
    }
    if (e.data?.type === "notepad:open-tool" && getTool(e.data.tool)) openTool(e.data.tool);
  });
  doc.body.replaceChildren(frame, status);
  ready?.();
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
      store: createSiteStore(client.request, client.accountId, win, client.manage),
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

// src/link-entry.js
async function start() {
  const url = new URL(window.location.href);
  const pages = url.origin === pagesOrigin;
  const account = url.origin === accountOrigin;
  const bundled = url.protocol === "chrome-extension:";
  const framed = window.top !== window;
  const parentOrigin = window.location.ancestorOrigins?.[0] || "";
  if (pages && url.searchParams.has("previous-export")) {
    if (framed) window.addEventListener("message", (event) => {
      void exportPrevious(window, event, window.parent);
    });
    document.body.replaceChildren();
    return;
  }
  const pagesParent = account && framed && parentOrigin === pagesOrigin;
  const nativeParent = framed && parentOrigin === extensionOrigin;
  if (framed && !nativeParent && !pagesParent && !(account && parentOrigin === "https://chatgpt.com")) {
    accountUnavailable(window, document);
    return;
  }
  let nativeTools = false;
  if (nativeParent || pagesParent) window.addEventListener("message", (e) => {
    if (e.source !== window.parent || e.origin !== parentOrigin || e.data?.type !== "notepad:panel-tools") return;
    nativeTools = true;
    if (getTool(e.data.focus)) document.querySelector('[data-tool="' + e.data.focus + '"]')?.focus();
    if (pages) document.querySelector(".account-frame")?.contentWindow?.postMessage(e.data, accountOrigin);
  });
  function openTool(tool) {
    if (pagesParent || nativeTools) window.parent.postMessage({ type: "notepad:open-tool", tool }, parentOrigin);
    else if (nativeParent) showPanelUpdate(document);
    else if (getTool(tool)) window.location.assign(toolURL(tool));
  }
  const addTools = (screen) => addToolTiles(screen, nativeParent || pagesParent ? openTool : void 0);
  const panelReady = () => {
    if (nativeParent) window.parent.postMessage({ type: "notepad:ready", tools: true }, extensionOrigin);
  };
  if (pages && (url.hash.includes("notebook=") || url.searchParams.has("legacy"))) {
    const incoming = keyFromURL(url.href);
    if (incoming) {
      const client = await createLinkClient(incoming, apiOrigin);
      window.localStorage.setItem("notepad:explicit-link:" + client.accountId, "1");
      url.searchParams.set("legacy", "1");
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    }
    await startSharedNotebook(window, document, { addTools, ready: panelReady });
  } else if (pages) {
    await openAccountFrame(window, document, { inPin: nativeParent, openTool, ready: panelReady });
  } else if (account || bundled) {
    await openAccount(window, document, {
      addTools,
      previousSite: account,
      previousLink: bundled,
      ready(owner, importRows, reportError) {
        panelReady();
        if (pagesParent) window.parent.postMessage({ type: "notepad:account-ready" }, pagesOrigin);
        if (importRows) recoverFromPages(window, document, owner, importRows, reportError, pagesParent);
      }
    });
  } else accountUnavailable(window, document);
  if (!framed) rememberWebTool(window, document);
}
start().catch(() => accountUnavailable(window, document));
