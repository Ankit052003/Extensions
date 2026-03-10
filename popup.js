const NOTES_KEY = "notes";
const THEME_KEY = "darkMode";

const noteInput = document.getElementById("noteInput");
const saveBtn = document.getElementById("saveBtn");
const cancelEditBtn = document.getElementById("cancelEditBtn");
const notesList = document.getElementById("notesList");
const searchInput = document.getElementById("searchInput");
const emptyState = document.getElementById("emptyState");
const themeToggle = document.getElementById("themeToggle");
const exportBtn = document.getElementById("exportBtn");
const markdownPreview = document.getElementById("markdownPreview");

let notes = [];
let searchQuery = "";
let editingNoteId = null;
let isDarkMode = false;

function storageGet(keys) {
  return new Promise((resolve) => {
    chrome.storage.local.get(keys, resolve);
  });
}

function storageSet(payload) {
  return new Promise((resolve) => {
    chrome.storage.local.set(payload, resolve);
  });
}

function generateId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }

  return `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function isValidDate(value) {
  return typeof value === "string" && !Number.isNaN(Date.parse(value));
}

function createNote(text) {
  const now = new Date().toISOString();
  return {
    id: generateId(),
    text,
    pinned: false,
    createdAt: now,
    updatedAt: now,
  };
}

function normalizeNotes(rawNotes) {
  if (!Array.isArray(rawNotes)) {
    return { normalized: [], changed: false };
  }

  let changed = false;
  const normalized = rawNotes.reduce((acc, item) => {
    if (typeof item === "string") {
      changed = true;
      const trimmed = item.trim();
      if (trimmed) {
        acc.push(createNote(trimmed));
      }
      return acc;
    }

    if (!item || typeof item !== "object") {
      changed = true;
      return acc;
    }

    const text = typeof item.text === "string" ? item.text.trim() : "";
    if (!text) {
      changed = true;
      return acc;
    }

    const id = typeof item.id === "string" && item.id ? item.id : generateId();
    const createdAt = isValidDate(item.createdAt) ? item.createdAt : new Date().toISOString();
    const updatedAt = isValidDate(item.updatedAt) ? item.updatedAt : createdAt;
    const pinned = Boolean(item.pinned);

    if (
      item.id !== id ||
      item.text !== text ||
      item.createdAt !== createdAt ||
      item.updatedAt !== updatedAt ||
      item.pinned !== pinned
    ) {
      changed = true;
    }

    acc.push({
      id,
      text,
      pinned,
      createdAt,
      updatedAt,
    });

    return acc;
  }, []);

  return { normalized, changed };
}

function escapeHtml(text) {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderInlineMarkdown(text) {
  let html = text;

  html = html.replace(/`([^`]+)`/g, "<code>$1</code>");
  html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/\*([^*]+)\*/g, "<em>$1</em>");
  html = html.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  html = html.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>'
  );

  return html;
}

function renderMarkdown(rawText) {
  const text = (rawText || "").trim();
  if (!text) {
    return '<p class="muted">Empty note</p>';
  }

  let htmlText = escapeHtml(text);
  const codeBlocks = [];

  htmlText = htmlText.replace(/```([\s\S]*?)```/g, (_, code) => {
    const replacement = `<pre><code>${code.trim()}</code></pre>`;
    const token = `__CODE_BLOCK_${codeBlocks.length}__`;
    codeBlocks.push(replacement);
    return token;
  });

  const lines = htmlText.split(/\r?\n/);
  const output = [];
  let listItems = [];

  const flushList = () => {
    if (!listItems.length) {
      return;
    }

    output.push(`<ul>${listItems.join("")}</ul>`);
    listItems = [];
  };

  for (const line of lines) {
    const trimmed = line.trim();

    if (!trimmed) {
      flushList();
      continue;
    }

    const listMatch = trimmed.match(/^[-*]\s+(.*)$/);
    if (listMatch) {
      listItems.push(`<li>${renderInlineMarkdown(listMatch[1])}</li>`);
      continue;
    }

    flushList();

    if (/^###\s+/.test(trimmed)) {
      output.push(`<h3>${renderInlineMarkdown(trimmed.replace(/^###\s+/, ""))}</h3>`);
      continue;
    }

    if (/^##\s+/.test(trimmed)) {
      output.push(`<h2>${renderInlineMarkdown(trimmed.replace(/^##\s+/, ""))}</h2>`);
      continue;
    }

    if (/^#\s+/.test(trimmed)) {
      output.push(`<h1>${renderInlineMarkdown(trimmed.replace(/^#\s+/, ""))}</h1>`);
      continue;
    }

    if (/^>\s+/.test(trimmed)) {
      output.push(`<blockquote>${renderInlineMarkdown(trimmed.replace(/^>\s+/, ""))}</blockquote>`);
      continue;
    }

    output.push(`<p>${renderInlineMarkdown(trimmed)}</p>`);
  }

  flushList();

  let outputHtml = output.join("");
  outputHtml = outputHtml.replace(/__CODE_BLOCK_(\d+)__/g, (_, index) => codeBlocks[Number(index)] || "");
  return outputHtml;
}

function formatTimestamp(isoString) {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return "Unknown time";
  }

  return date.toLocaleString();
}

function sortNotes(noteList) {
  return [...noteList].sort((a, b) => {
    if (a.pinned !== b.pinned) {
      return Number(b.pinned) - Number(a.pinned);
    }

    return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
  });
}

function getVisibleNotes() {
  const term = searchQuery.trim().toLowerCase();
  const sorted = sortNotes(notes);

  if (!term) {
    return sorted;
  }

  return sorted.filter((note) => note.text.toLowerCase().includes(term));
}

function updateEmptyState(visibleCount) {
  if (!notes.length) {
    emptyState.textContent = "No notes yet. Add your first note above.";
    emptyState.classList.remove("hidden");
    return;
  }

  if (!visibleCount) {
    emptyState.textContent = "No notes match your search.";
    emptyState.classList.remove("hidden");
    return;
  }

  emptyState.classList.add("hidden");
}

function renderNotes() {
  const visibleNotes = getVisibleNotes();
  notesList.innerHTML = "";

  visibleNotes.forEach((note) => {
    const noteItem = document.createElement("li");
    noteItem.className = `note-card${note.pinned ? " pinned" : ""}`;

    const noteBody = document.createElement("div");
    noteBody.className = "note-body markdown-body";
    noteBody.innerHTML = renderMarkdown(note.text);

    const noteMeta = document.createElement("p");
    noteMeta.className = "note-meta";
    noteMeta.textContent = `Updated ${formatTimestamp(note.updatedAt)}`;

    const actionRow = document.createElement("div");
    actionRow.className = "note-actions";

    const pinBtn = document.createElement("button");
    pinBtn.type = "button";
    pinBtn.className = "small-btn";
    pinBtn.textContent = note.pinned ? "Unpin" : "Pin";
    pinBtn.addEventListener("click", () => togglePinned(note.id));

    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "small-btn";
    editBtn.textContent = "Edit";
    editBtn.addEventListener("click", () => startEditing(note.id));

    const deleteBtn = document.createElement("button");
    deleteBtn.type = "button";
    deleteBtn.className = "small-btn danger";
    deleteBtn.textContent = "Delete";
    deleteBtn.addEventListener("click", () => deleteNote(note.id));

    actionRow.append(pinBtn, editBtn, deleteBtn);
    noteItem.append(noteBody, noteMeta, actionRow);
    notesList.appendChild(noteItem);
  });

  updateEmptyState(visibleNotes.length);
}

function updatePreview() {
  const text = noteInput.value.trim();
  markdownPreview.innerHTML = text ? renderMarkdown(text) : '<p class="muted">Preview appears here.</p>';
}

function updateComposerUI() {
  const isEditing = Boolean(editingNoteId);
  saveBtn.textContent = isEditing ? "Update Note" : "Add Note";
  cancelEditBtn.classList.toggle("hidden", !isEditing);
}

function applyTheme() {
  document.body.classList.toggle("dark", isDarkMode);
  themeToggle.textContent = isDarkMode ? "Light" : "Dark";
}

async function persistNotes() {
  await storageSet({ [NOTES_KEY]: notes });
}

function resetComposer() {
  editingNoteId = null;
  noteInput.value = "";
  updateComposerUI();
  updatePreview();
}

function startEditing(noteId) {
  const target = notes.find((note) => note.id === noteId);
  if (!target) {
    return;
  }

  editingNoteId = noteId;
  noteInput.value = target.text;
  updateComposerUI();
  updatePreview();
  noteInput.focus();
}

async function handleSaveNote() {
  const rawText = noteInput.value.trim();
  if (!rawText) {
    return;
  }

  if (editingNoteId) {
    notes = notes.map((note) =>
      note.id === editingNoteId
        ? {
            ...note,
            text: rawText,
            updatedAt: new Date().toISOString(),
          }
        : note
    );
  } else {
    notes.unshift(createNote(rawText));
  }

  await persistNotes();
  resetComposer();
  renderNotes();
}

async function deleteNote(noteId) {
  notes = notes.filter((note) => note.id !== noteId);

  if (editingNoteId === noteId) {
    resetComposer();
  }

  await persistNotes();
  renderNotes();
}

async function togglePinned(noteId) {
  notes = notes.map((note) => {
    if (note.id !== noteId) {
      return note;
    }

    return {
      ...note,
      pinned: !note.pinned,
      updatedAt: new Date().toISOString(),
    };
  });

  await persistNotes();
  renderNotes();
}

async function toggleTheme() {
  isDarkMode = !isDarkMode;
  applyTheme();
  await storageSet({ [THEME_KEY]: isDarkMode });
}

function exportNotesAsTxt() {
  if (!notes.length) {
    return;
  }

  const text = sortNotes(notes)
    .map((note, index) => {
      const pinLabel = note.pinned ? "[PINNED] " : "";
      const updated = formatTimestamp(note.updatedAt);
      return `${index + 1}. ${pinLabel}${note.text}\nUpdated: ${updated}`;
    })
    .join("\n\n---\n\n");

  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `quick-notes-${new Date().toISOString().slice(0, 10)}.txt`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

async function initialize() {
  const result = await storageGet([NOTES_KEY, THEME_KEY]);
  const { normalized, changed } = normalizeNotes(result[NOTES_KEY]);
  notes = normalized;
  isDarkMode = Boolean(result[THEME_KEY]);

  if (changed) {
    await persistNotes();
  }

  applyTheme();
  updateComposerUI();
  updatePreview();
  renderNotes();
}

saveBtn.addEventListener("click", handleSaveNote);
cancelEditBtn.addEventListener("click", resetComposer);
noteInput.addEventListener("input", updatePreview);
searchInput.addEventListener("input", (event) => {
  searchQuery = event.target.value;
  renderNotes();
});
themeToggle.addEventListener("click", toggleTheme);
exportBtn.addEventListener("click", exportNotesAsTxt);

initialize();
