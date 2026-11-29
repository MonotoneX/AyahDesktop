const invoke = window.__TAURI__.core.invoke;
const ASSET_BASE = navigator.userAgent.includes("Windows")
  ? "http://ayah.localhost"
  : "ayah://localhost";

const ARABIC_DIGITS = ["٠", "١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩"];

function toAr(val) {
  return String(val).replace(/[0-9]/g, (d) => ARABIC_DIGITS[Number(d)]);
}

function formatTime(secs) {
  if (!Number.isFinite(secs) || secs < 0) return "٠:٠٠";
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${toAr(m)}:${toAr(String(s).padStart(2, "0"))}`;
}

function formatQuarter(hizb, frac) {
  const h = toAr(hizb);
  if (frac === 1) return `ربع الحزب ${h}`;
  if (frac === 2) return `نصف الحزب ${h}`;
  if (frac === 3) return `ثلاثة أرباع الحزب ${h}`;
  return `الحزب ${h}`;
}

function normalizeArabic(s) {
  return (s || "")
    .replace(/[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06ED\u200E\u200F]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .trim();
}

const state = {
  chapters: [],
  parts: [],
  quarters: [],
  reciters: [],
  books: [],
  settings: {
    last_page: 1,
    theme: "light",
    render_mode: "mushaf_images",
    dual_page: false,
    selected_book_id: "ar-mokhtasar",
    selected_reciter_id: "husary",
    continuous_playback: true,
    section_highlighting: false,
    font_scale: 1.05,
    mushaf_zoom: 1.0,
  },
  bookmarks: [],
  favorites: [],
  notes: [],
  khatmah: null,

  currentPage: 1,
  rightPage: null,
  leftPage: null,
  selectedVerse: null,
  tafsirEntries: [],
  downloadingBook: false,

  sidebarOpen: true,
  tafsirOpen: true,
  activeTab: "suras",
  searchQuery: "",
  searchHits: [],

  // Streaming audio state
  playingChapter: null,
  playingVerseId: null,
  activeTimings: [],
  isSeeking: false,
};

let toastTimer = null;
let searchDebounce = null;
const audioEl = document.getElementById("audio-element");

function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2800);
}

function chapterByNum(num) {
  return state.chapters.find((c) => c.number === num);
}

function chapterName(num) {
  return chapterByNum(num)?.arabic_title || "";
}

function applyVisualSettings() {
  document.documentElement.dataset.theme = state.settings.theme || "light";
  document.documentElement.style.setProperty("--font-scale", String(state.settings.font_scale || 1.05));
  document.documentElement.style.setProperty("--mushaf-zoom", String(state.settings.mushaf_zoom || 1.0));

  // Sync settings modal UI
  const fs = state.settings.font_scale || 1.05;
  document.getElementById("setting-font-scale").value = fs;
  document.getElementById("font-scale-value").textContent = `${toAr(Math.round(fs * 100))}٪`;

  const mz = state.settings.mushaf_zoom || 1.0;
  document.getElementById("setting-mushaf-zoom").value = mz;
  document.getElementById("mushaf-zoom-value").textContent = `${toAr(Math.round(mz * 100))}٪`;

  document.querySelectorAll("#setting-theme-group .seg-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.themeVal === state.settings.theme);
  });
  document.querySelectorAll("#setting-render-group .seg-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.renderVal === state.settings.render_mode);
  });
  document.getElementById("setting-dual-page").checked = !!state.settings.dual_page;
  document.getElementById("setting-continuous").checked = !!state.settings.continuous_playback;
}

async function persistSettings() {
  try {
    await invoke("save_settings", { settings: state.settings });
  } catch (err) {
    console.error("save_settings failed", err);
  }
}

async function loadPage(pageNum) {
  const clamped = Math.max(1, Math.min(604, pageNum));
  state.currentPage = clamped;
  state.settings.last_page = clamped;

  let rightNum = clamped;
  if (state.settings.dual_page && clamped % 2 === 0) {
    rightNum = Math.max(1, clamped - 1);
  }

  try {
    state.rightPage = await invoke("get_page", { pageNumber: rightNum });
    if (state.settings.dual_page && rightNum < 604) {
      state.leftPage = await invoke("get_page", { pageNumber: rightNum + 1 });
    } else {
      state.leftPage = null;
    }
  } catch (err) {
    showToast(String(err));
    return;
  }

  document.getElementById("page-input").value = String(clamped);
  const firstCh = state.rightPage?.chapters?.[0];
  document.getElementById("header-sura").textContent = firstCh
    ? `سورة ${firstCh.arabic_title}`
    : "المصحف الشريف";
  document.getElementById("header-sub").textContent = `الجزء ${toAr(state.rightPage.info.part_number)} • صفحة ${toAr(clamped)}`;

  renderMushaf();
  if (!state.selectedVerse || state.selectedVerse.page_number !== clamped) {
    await refreshTafsir();
  }
  if (state.activeTab === "suras" && !state.searchQuery) {
    renderSidebarContent();
  }
  persistSettings();
}

function buildMushafPageCard(pageData) {
  const card = document.createElement("div");
  card.className = "mushaf-page-card" + (state.settings.render_mode === "uthmanic_text" ? " text-mode" : "");

  // Header
  const header = document.createElement("div");
  header.className = "mushaf-page-header";
  const suraNames = pageData.chapters.map((c) => `سورة ${c.arabic_title}`).join(" • ");
  header.innerHTML = `<span class="sura-title">${suraNames}</span><span class="juz-title">الجزء ${toAr(pageData.info.part_number)}</span>`;
  card.appendChild(header);

  if (state.settings.render_mode === "mushaf_images") {
    const frame = document.createElement("div");
    frame.className = "mushaf-lines-frame";

    const grid = document.createElement("div");
    grid.className = "mushaf-lines-grid";

    // Bookmark lookup for this page
    const bmByVerse = new Map();
    for (const bm of state.bookmarks) {
      if (bm.page_number === pageData.info.number) {
        bmByVerse.set(bm.verse_id, bm.color);
      }
    }

    for (let lineIdx = 0; lineIdx < 15; lineIdx++) {
      const lineDiv = document.createElement("div");
      lineDiv.className = "mushaf-line";

      // Highlights on this line
      const lineHls = pageData.highlights.filter((h) => h.line === lineIdx);
      for (const hl of lineHls) {
        const hlDiv = document.createElement("div");
        hlDiv.className = "verse-hl";
        hlDiv.style.left = `${hl.left_x * 100}%`;
        hlDiv.style.width = `${Math.max(0.5, (hl.right_x - hl.left_x) * 100)}%`;

        if (state.playingVerseId === hl.verse_id) {
          hlDiv.classList.add("playing");
        } else if (state.selectedVerse?.verse_id === hl.verse_id) {
          hlDiv.classList.add("selected");
        } else if (bmByVerse.has(hl.verse_id)) {
          hlDiv.classList.add(`bm-${bmByVerse.get(hl.verse_id)}`);
        }

        hlDiv.addEventListener("click", () => {
          const verse = pageData.verses.find((v) => v.verse_id === hl.verse_id);
          if (verse) selectVerse(verse);
        });
        lineDiv.appendChild(hlDiv);
      }

      // Line PNG image (strictly aspect-preserved)
      const img = document.createElement("img");
      img.className = "mushaf-line-img";
      img.src = `${ASSET_BASE}/quran-images/${pageData.info.number}/${lineIdx + 1}.png`;
      img.alt = "";
      img.draggable = false;
      lineDiv.appendChild(img);

      // Authentic Surah header calligraphy glyphs (QuranTitles font)
      const lineHeaders = pageData.chapter_headers.filter((ch) => ch.line === lineIdx);
      for (const chHdr of lineHeaders) {
        const ch = chapterByNum(chHdr.chapter_number);
        if (ch && ch.title_code_point) {
          const span = document.createElement("span");
          span.className = "chapter-header-glyph";
          span.textContent = ch.title_code_point;
          span.style.left = `${chHdr.center_x * 100}%`;
          span.style.top = `${chHdr.center_y * 100}%`;
          lineDiv.appendChild(span);
        }
      }

      // Authentic verse number markers (QuranNumbers font)
      const lineMarkers = pageData.verses.filter(
        (v) => v.marker_line === lineIdx && v.marker_code_point && v.marker_x != null && v.marker_y != null
      );
      for (const v of lineMarkers) {
        const span = document.createElement("span");
        span.className = "verse-marker-glyph";
        span.textContent = v.marker_code_point;
        span.style.left = `${v.marker_x * 100}%`;
        span.style.top = `${v.marker_y * 100}%`;
        lineDiv.appendChild(span);
      }

      grid.appendChild(lineDiv);
    }

    // Dynamically scale glyph font sizes to match the exact rendered line height!
    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const lineH = entry.contentRect.height / 15;
        if (lineH > 4) {
          grid.querySelectorAll(".verse-marker-glyph").forEach((el) => {
            el.style.fontSize = `${lineH * 0.56}px`;
          });
          grid.querySelectorAll(".chapter-header-glyph").forEach((el) => {
            el.style.fontSize = `${lineH * 1.15}px`;
          });
        }
      }
    });
    resizeObserver.observe(grid);

    frame.appendChild(grid);
    card.appendChild(frame);
  } else {
    // Uthmanic Text Reflow Mode (scales cleanly with --font-scale)
    const scroll = document.createElement("div");
    scroll.className = "uthmanic-scroll";
    let lastCh = -1;
    for (const v of pageData.verses) {
      if (v.chapter_number !== lastCh) {
        lastCh = v.chapter_number;
        const banner = document.createElement("div");
        banner.className = "uthmanic-sura-banner";
        banner.textContent = `سورة ${chapterName(v.chapter_number)}`;
        scroll.appendChild(banner);
      }
      const btn = document.createElement("button");
      btn.className = "uthmanic-verse-btn";
      if (state.playingVerseId === v.verse_id) btn.classList.add("playing");
      else if (state.selectedVerse?.verse_id === v.verse_id) btn.classList.add("selected");

      const textSpan = document.createElement("span");
      textSpan.textContent = v.hafs_smart_text || v.uthmanic_hafs_text;
      btn.appendChild(textSpan);

      if (!v.hafs_smart_text) {
        const numSpan = document.createElement("span");
        numSpan.className = "uthmanic-verse-num";
        numSpan.textContent = `﴿${toAr(v.verse_number)}﴾`;
        btn.appendChild(numSpan);
      }

      btn.addEventListener("click", () => selectVerse(v));
      scroll.appendChild(btn);
    }
    card.appendChild(scroll);
  }

  // Footer
  const footer = document.createElement("div");
  footer.className = "mushaf-page-footer";
  footer.textContent = `صفحة ${toAr(pageData.info.number)}`;
  card.appendChild(footer);

  return card;
}

function renderMushaf() {
  const spread = document.getElementById("mushaf-spread");
  spread.innerHTML = "";
  if (!state.rightPage) return;

  // In RTL flex, first child is on the RIGHT (odd page), second child is on the LEFT (even page)
  spread.appendChild(buildMushafPageCard(state.rightPage));
  if (state.leftPage) {
    spread.appendChild(buildMushafPageCard(state.leftPage));
  }
}

async function selectVerse(verse) {
  state.selectedVerse = verse;
  state.tafsirOpen = true;
  document.getElementById("tafsir-panel").classList.remove("hidden");
  document.getElementById("btn-toggle-tafsir").classList.add("active");
  renderMushaf();
  await refreshTafsir();
}

async function refreshTafsir() {
  const bookId = state.settings.selected_book_id;
  const book = state.books.find((b) => b.id === bookId);

  renderSelectedVerseCard();

  const entriesEl = document.getElementById("tafsir-entries");
  entriesEl.innerHTML = "";

  if (book && !book.available) {
    const box = document.createElement("div");
    box.className = "card-box";
    box.innerHTML = `
      <div class="empty-state" style="padding:8px 4px">هذا التفسير غير محمّل محليًا بعد.</div>
      <button id="btn-download-book" class="action-btn primary" style="width:100%">
        ${state.downloadingBook ? "جاري التحميل..." : `تحميل ${book.title}`}
      </button>
    `;
    entriesEl.appendChild(box);
    box.querySelector("#btn-download-book").addEventListener("click", async () => {
      if (state.downloadingBook) return;
      state.downloadingBook = true;
      refreshTafsir();
      try {
        state.books = await invoke("download_book", { bookId: book.id });
        populateBookSelect();
        showToast(`تم تحميل ${book.title} بنجاح`);
      } catch (err) {
        showToast(String(err));
      } finally {
        state.downloadingBook = false;
        refreshTafsir();
      }
    });
    return;
  }

  try {
    state.tafsirEntries = await invoke("get_tafsir", {
      bookId,
      verseId: state.selectedVerse ? state.selectedVerse.verse_id : null,
      pageNumber: state.currentPage,
    });
  } catch (err) {
    state.tafsirEntries = [];
  }

  if (!state.tafsirEntries.length) {
    entriesEl.innerHTML = `<div class="empty-state">اضغط على أي آية في الصفحة لعرض تفسيرها والفوائد المتعلقة بها.</div>`;
    return;
  }

  for (const entry of state.tafsirEntries) {
    const p = document.createElement("div");
    p.className = "tafsir-entry";
    if (entry.kind === "heading") p.classList.add("heading");
    if (entry.kind === "verse") p.classList.add("verse-quote");
    p.textContent = entry.text;
    entriesEl.appendChild(p);
  }
}

function renderSelectedVerseCard() {
  const card = document.getElementById("selected-verse-card");
  const v = state.selectedVerse;
  if (!v) {
    card.classList.add("hidden");
    card.innerHTML = "";
    return;
  }

  card.classList.remove("hidden");
  const isFav = state.favorites.some((f) => f.favorite.ayah_id === v.verse_id);
  const existingNote = state.notes.find((n) => n.note.ayah_id === v.verse_id)?.note?.note || "";

  card.innerHTML = `
    <div class="selected-verse-ref">سورة ${chapterName(v.chapter_number)} • آية ${toAr(v.verse_number)}</div>
    <div class="selected-verse-text">${v.uthmanic_hafs_text} ﴿${toAr(v.verse_number)}﴾</div>
    <div class="verse-actions-row">
      <button id="va-play" class="action-btn primary">▶ استماع</button>
      <button id="va-fav" class="action-btn ${isFav ? "primary" : ""}">${isFav ? "★ مفضلة" : "☆ مفضلة"}</button>
      <button id="va-bm" class="action-btn">فاصل أزرق</button>
      <button id="va-copy" class="action-btn">نسخ</button>
    </div>
    <form id="va-note-form" class="note-form">
      <input id="va-note-input" class="note-input" type="text" placeholder="أضف فائدة أو ملاحظة..." value="${existingNote.replace(/"/g, "&quot;")}" />
      <button type="submit" class="action-btn">حفظ</button>
    </form>
  `;

  card.querySelector("#va-play").addEventListener("click", () => {
    playStreamForChapter(v.chapter_number, v.verse_id);
  });

  card.querySelector("#va-fav").addEventListener("click", async () => {
    state.favorites = await invoke("toggle_favorite", { ayahId: v.verse_id });
    renderSelectedVerseCard();
    if (state.activeTab === "favorites") renderSidebarContent();
    showToast(state.favorites.some((f) => f.favorite.ayah_id === v.verse_id) ? "تمت الإضافة للمفضلة" : "تمت الإزالة من المفضلة");
  });

  card.querySelector("#va-bm").addEventListener("click", async () => {
    await saveBookmark("blue", v);
  });

  card.querySelector("#va-copy").addEventListener("click", async () => {
    const txt = `﴿${v.uthmanic_hafs_text}﴾\n[سورة ${chapterName(v.chapter_number)} : ${toAr(v.verse_number)}]`;
    await navigator.clipboard.writeText(txt);
    showToast("تم نسخ الآية إلى الحافظة");
  });

  card.querySelector("#va-note-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = card.querySelector("#va-note-input").value;
    state.notes = await invoke("save_note", { ayahId: v.verse_id, text });
    if (state.activeTab === "notes") renderSidebarContent();
    showToast("تم حفظ الملاحظة");
  });
}

async function saveBookmark(color, verse) {
  const target = verse || state.selectedVerse || state.rightPage?.verses?.[0];
  if (!target) return;
  state.bookmarks = await invoke("set_bookmark", {
    color,
    verseId: target.verse_id,
    pageNumber: target.page_number,
    chapterNumber: target.chapter_number,
    verseNumber: target.verse_number,
  });
  renderMushaf();
  if (state.activeTab === "bookmarks") renderSidebarContent();
  showToast(`تم حفظ الفاصل عند صفحة ${toAr(target.page_number)}`);
}

/* ---- Ergonomic Sidebar & Universal Instant Search ---- */

function renderSidebarContent() {
  const container = document.getElementById("sidebar-content");
  container.innerHTML = "";

  const q = state.searchQuery.trim();
  if (q.length > 0) {
    renderUniversalSearchResults(container, q);
    return;
  }

  switch (state.activeTab) {
    case "suras":
      renderSurasList(container);
      break;
    case "parts":
      renderPartsList(container);
      break;
    case "bookmarks":
      renderBookmarksList(container);
      break;
    case "favorites":
      renderFavoritesList(container);
      break;
    case "notes":
      renderNotesList(container);
      break;
    case "khatmah":
      renderKhatmahTab(container);
      break;
  }
}

function renderUniversalSearchResults(container, q) {
  const norm = normalizeArabic(q);
  const matchingSuras = state.chapters.filter(
    (c) => normalizeArabic(c.arabic_title).includes(norm) || String(c.number) === q
  );

  if (matchingSuras.length) {
    const h = document.createElement("div");
    h.className = "search-section-heading";
    h.textContent = `السور (${toAr(matchingSuras.length)})`;
    container.appendChild(h);

    for (const ch of matchingSuras.slice(0, 8)) {
      container.appendChild(makeSuraRow(ch));
    }
  }

  if (q.length >= 2) {
    const h2 = document.createElement("div");
    h2.className = "search-section-heading";
    h2.textContent = `الآيات (${toAr(state.searchHits.length)})`;
    container.appendChild(h2);

    if (!state.searchHits.length) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      empty.textContent = "لا توجد آيات مطابقة لبحثك.";
      container.appendChild(empty);
    } else {
      for (const hit of state.searchHits) {
        const btn = document.createElement("button");
        btn.className = "list-item";
        btn.innerHTML = `
          <div class="list-item-main">
            <div class="list-item-sub" style="color:var(--accent);font-weight:700">
              سورة ${hit.chapter_arabic_title} • آية ${toAr(hit.verse_number)} • صفحة ${toAr(hit.page_number)}
            </div>
            <div class="verse-snippet">${hit.text}</div>
          </div>
        `;
        btn.addEventListener("click", async () => {
          await loadPage(hit.page_number);
          const v =
            state.rightPage?.verses?.find((x) => x.verse_id === hit.verse_id) ||
            state.leftPage?.verses?.find((x) => x.verse_id === hit.verse_id);
          if (v) selectVerse(v);
        });
        container.appendChild(btn);
      }
    }
  }
}

function makeSuraRow(ch) {
  const isCurrent = state.rightPage?.info?.chapter_numbers?.includes(ch.number);
  const btn = document.createElement("button");
  btn.className = "list-item" + (isCurrent ? " active" : "");
  btn.innerHTML = `
    <span class="sura-badge">${toAr(ch.number)}</span>
    <div class="list-item-main">
      <div class="list-item-title">سورة ${ch.arabic_title}</div>
      <div class="list-item-sub">${ch.is_meccan ? "مكية" : "مدنية"} • ${toAr(ch.verse_count)} آية</div>
    </div>
    <span class="list-item-page">ص ${toAr(ch.start_page)}</span>
  `;
  btn.addEventListener("click", () => loadPage(ch.start_page));
  return btn;
}

function renderSurasList(container) {
  for (const ch of state.chapters) {
    container.appendChild(makeSuraRow(ch));
  }
}

function renderPartsList(container) {
  for (const part of state.parts) {
    const pBtn = document.createElement("button");
    pBtn.className = "list-item";
    pBtn.innerHTML = `
      <span class="sura-badge">${toAr(part.number)}</span>
      <div class="list-item-main">
        <div class="list-item-title">الجزء ${toAr(part.number)} — ${part.arabic_title}</div>
      </div>
      <span class="list-item-page">ص ${toAr(part.start_page)}</span>
    `;
    pBtn.addEventListener("click", () => loadPage(part.start_page));
    container.appendChild(pBtn);

    const qs = state.quarters.filter((q) => q.part_number === part.number);
    for (const q of qs) {
      const qBtn = document.createElement("button");
      qBtn.className = "list-item";
      qBtn.style.paddingRight = "28px";
      qBtn.innerHTML = `
        <div class="list-item-main">
          <div class="list-item-sub">${formatQuarter(q.hizb_number, q.hizb_fraction)}</div>
        </div>
        <span class="list-item-page">ص ${toAr(q.start_page)}</span>
      `;
      qBtn.addEventListener("click", () => loadPage(q.start_page));
      container.appendChild(qBtn);
    }
  }
}

function renderBookmarksList(container) {
  const swatches = document.createElement("div");
  swatches.className = "bm-swatches";
  const defs = [
    ["blue", "الأزرق"],
    ["red", "الأحمر"],
    ["green", "الأخضر"],
    ["amber", "الذهبي"],
  ];
  for (const [col, lbl] of defs) {
    const b = document.createElement("button");
    b.className = `bm-swatch-btn bm-${col}`;
    b.textContent = `+ ${lbl}`;
    b.addEventListener("click", () => saveBookmark(col));
    swatches.appendChild(b);
  }
  container.appendChild(swatches);

  if (!state.bookmarks.length) {
    container.insertAdjacentHTML("beforeend", `<div class="empty-state">لا توجد فواصل محفوظة بعد.</div>`);
    return;
  }

  for (const bm of state.bookmarks) {
    const row = document.createElement("div");
    row.className = "card-box";
    row.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
        <button class="list-item" style="padding:2px 4px">
          <div class="list-item-main">
            <div class="list-item-title">${bm.name}</div>
            <div class="list-item-sub">سورة ${chapterName(bm.chapter_number)} • آية ${toAr(bm.verse_number)} • صفحة ${toAr(bm.page_number)}</div>
          </div>
        </button>
        <button class="small-btn bm-del">حذف</button>
      </div>
    `;
    row.querySelector(".list-item").addEventListener("click", () => loadPage(bm.page_number));
    row.querySelector(".bm-del").addEventListener("click", async () => {
      state.bookmarks = await invoke("remove_bookmark", { color: bm.color });
      renderMushaf();
      renderSidebarContent();
    });
    container.appendChild(row);
  }
}

function renderFavoritesList(container) {
  if (!state.favorites.length) {
    container.innerHTML = `<div class="empty-state">لا توجد آيات مفضلة بعد.<br/>اضغط على أي آية لإضافتها للمفضلة.</div>`;
    return;
  }
  for (const item of state.favorites) {
    const v = item.verse;
    if (!v) continue;
    const btn = document.createElement("button");
    btn.className = "list-item";
    btn.innerHTML = `
      <div class="list-item-main">
        <div class="list-item-sub" style="color:var(--accent);font-weight:700">
          سورة ${chapterName(v.chapter_number)} • آية ${toAr(v.verse_number)} • ص ${toAr(v.page_number)}
        </div>
        <div class="verse-snippet">${v.text}</div>
      </div>
    `;
    btn.addEventListener("click", async () => {
      await loadPage(v.page_number);
      selectVerse(v);
    });
    container.appendChild(btn);
  }
}

function renderNotesList(container) {
  if (!state.notes.length) {
    container.innerHTML = `<div class="empty-state">لا توجد ملاحظات بعد.<br/>اختر أي آية لكتابة فائدة أو ملاحظة.</div>`;
    return;
  }
  for (const item of state.notes) {
    const v = item.verse;
    const box = document.createElement("div");
    box.className = "card-box";
    box.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center">
        <span class="list-item-sub" style="color:var(--accent);font-weight:700">
          ${v ? `سورة ${chapterName(v.chapter_number)} • آية ${toAr(v.verse_number)}` : `آية #${toAr(item.note.ayah_id)}`}
        </span>
        <button class="small-btn note-del">حذف</button>
      </div>
      <div class="verse-snippet" style="cursor:pointer">${item.note.note}</div>
    `;
    box.querySelector(".verse-snippet").addEventListener("click", async () => {
      if (v) {
        await loadPage(v.page_number);
        selectVerse(v);
      }
    });
    box.querySelector(".note-del").addEventListener("click", async () => {
      state.notes = await invoke("delete_note", { ayahId: item.note.ayah_id });
      renderSelectedVerseCard();
      renderSidebarContent();
    });
    container.appendChild(box);
  }
}

function renderKhatmahTab(container) {
  if (state.khatmah) {
    const plan = state.khatmah;
    const ppd = 604 / Math.max(1, plan.total_days);
    const day = Math.min(plan.completed_days + 1, plan.total_days);
    const startP = Math.max(1, Math.floor((day - 1) * ppd) + 1);
    const endP = day >= plan.total_days ? 604 : Math.min(604, Math.floor(day * ppd));
    const pct = Math.round((plan.completed_days / Math.max(1, plan.total_days)) * 100);

    const box = document.createElement("div");
    box.className = "card-box";
    box.innerHTML = `
      <div class="list-item-title" style="color:var(--accent)">ختمة ${toAr(plan.total_days)} يومًا</div>
      <div class="list-item-sub">أتممت ${toAr(plan.completed_days)} من ${toAr(plan.total_days)} ورد (${toAr(pct)}٪)</div>
      <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
      <div class="list-item-sub">الورد الحالي: من صفحة ${toAr(startP)} إلى صفحة ${toAr(endP)}</div>
      <div style="display:flex;gap:8px">
        <button id="kh-read" class="action-btn" style="flex:1">اقرأ الورد</button>
        <button id="kh-done" class="action-btn primary" style="flex:1">أكملت الورد</button>
      </div>
      <button id="kh-clear" class="small-btn" style="width:100%">إلغاء الختمة</button>
    `;
    box.querySelector("#kh-read").addEventListener("click", () => loadPage(startP));
    box.querySelector("#kh-done").addEventListener("click", async () => {
      state.khatmah = await invoke("complete_khatmah_day");
      showToast("تقبل الله! تم إتمام الورد اليومي");
      renderSidebarContent();
    });
    box.querySelector("#kh-clear").addEventListener("click", async () => {
      await invoke("clear_khatmah");
      state.khatmah = null;
      renderSidebarContent();
    });
    container.appendChild(box);
    return;
  }

  const presets = [
    [7, "ختمة أسبوع (٧ أيام)", "الورد اليومي: ~٨٦ صفحة"],
    [15, "ختمة ١٥ يومًا", "الورد اليومي: جزءان"],
    [30, "ختمة شهر (٣٠ يومًا)", "الورد اليومي: جزء (~٢٠ صفحة)"],
    [60, "ختمة شهرين (٦٠ يومًا)", "الورد اليومي: حزب (~١٠ صفحات)"],
    [90, "ختمة ٣ أشهر (٩٠ يومًا)", "الورد اليومي: ~٧ صفحات"],
    [120, "ختمة ١٢٠ يومًا", "الورد اليومي: ربعان (~٥ صفحات)"],
  ];
  for (const [days, title, sub] of presets) {
    const btn = document.createElement("button");
    btn.className = "list-item";
    btn.innerHTML = `
      <div class="list-item-main">
        <div class="list-item-title">${title}</div>
        <div class="list-item-sub">${sub}</div>
      </div>
    `;
    btn.addEventListener("click", async () => {
      state.khatmah = await invoke("start_khatmah", { days });
      showToast(`تم بدء ${title}`);
      renderSidebarContent();
    });
    container.appendChild(btn);
  }
}

/* ---- Direct HTTP Streaming Audio Engine ---- */

async function playStreamForChapter(chapterNum, targetVerseId = null) {
  const reciterId = state.settings.selected_reciter_id;
  document.getElementById("audio-now-playing").textContent = "جاري الاتصال بالبث المباشر...";
  try {
    const info = await invoke("get_audio_stream", { reciterId, chapterNumber: chapterNum });
    state.playingChapter = chapterNum;
    state.activeTimings = info.timings || [];

    let startSecs = info.track.start_time || 0;
    if (targetVerseId != null) {
      const match = state.activeTimings.find((t) => t.verse_id === targetVerseId);
      if (match) startSecs = match.start_time;
    }

    if (audioEl.src !== info.stream_url) {
      audioEl.src = info.stream_url;
      await new Promise((resolve) => {
        const onMeta = () => {
          audioEl.removeEventListener("loadedmetadata", onMeta);
          resolve();
        };
        audioEl.addEventListener("loadedmetadata", onMeta, { once: true });
        audioEl.load();
      });
    }

    audioEl.currentTime = Math.max(0, startSecs);
    await audioEl.play();
    updateAudioUI();
  } catch (err) {
    showToast(`تعذر تشغيل التلاوة: ${err}`);
    document.getElementById("audio-now-playing").textContent = "جاهز للتلاوة المباشرة";
  }
}

function verseAtTime(timings, secs) {
  let active = null;
  for (const t of timings) {
    if (t.start_time <= secs + 0.08) active = t.verse_id;
    else break;
  }
  return active;
}

function updateAudioUI() {
  const playBtn = document.getElementById("btn-play-pause");
  playBtn.textContent = audioEl.paused ? "▶" : "⏸";

  const dur = audioEl.duration || 0;
  const cur = audioEl.currentTime || 0;
  document.getElementById("audio-time-current").textContent = formatTime(cur);
  document.getElementById("audio-time-total").textContent = formatTime(dur);

  const slider = document.getElementById("audio-seek");
  if (!state.isSeeking && dur > 0) {
    slider.max = String(dur);
    slider.value = String(cur);
  }

  if (state.playingChapter) {
    const label = `سورة ${chapterName(state.playingChapter)}`;
    document.getElementById("audio-now-playing").textContent = audioEl.paused
      ? `متوقف مؤقتًا • ${label}`
      : `تلاوة مباشرة • ${label}`;
  } else {
    document.getElementById("audio-now-playing").textContent = "جاهز للتلاوة المباشرة";
  }
}

audioEl.addEventListener("timeupdate", async () => {
  updateAudioUI();
  if (!state.activeTimings.length || audioEl.paused) return;
  const vid = verseAtTime(state.activeTimings, audioEl.currentTime);
  if (vid != null && vid !== state.playingVerseId) {
    state.playingVerseId = vid;
    const onCurrent =
      state.rightPage?.verses?.some((v) => v.verse_id === vid) ||
      state.leftPage?.verses?.some((v) => v.verse_id === vid);
    if (!onCurrent) {
      // Find which page contains this verse by stepping forward if needed
      if (state.currentPage < 604) {
        const nextP = await invoke("get_page", { pageNumber: state.currentPage + 1 }).catch(() => null);
        if (nextP?.verses?.some((v) => v.verse_id === vid)) {
          await loadPage(state.currentPage + 1);
          return;
        }
      }
    }
    renderMushaf();
  }
});

audioEl.addEventListener("play", updateAudioUI);
audioEl.addEventListener("pause", updateAudioUI);
audioEl.addEventListener("ended", () => {
  if (state.settings.continuous_playback && state.playingChapter && state.playingChapter < 114) {
    playStreamForChapter(state.playingChapter + 1);
  } else {
    state.playingVerseId = null;
    renderMushaf();
    updateAudioUI();
  }
});

function seekRelativeVerse(delta) {
  if (!state.activeTimings.length) return;
  const idx = state.activeTimings.findIndex((t) => t.verse_id === state.playingVerseId);
  const nextIdx = Math.max(0, Math.min(state.activeTimings.length - 1, (idx === -1 ? 0 : idx) + delta));
  const target = state.activeTimings[nextIdx];
  if (target) {
    audioEl.currentTime = target.start_time;
    state.playingVerseId = target.verse_id;
    renderMushaf();
  }
}

/* ---- Populating Selects & Wiring Controls ---- */

function populateBookSelect() {
  const sel = document.getElementById("book-select");
  sel.innerHTML = "";
  for (const b of state.books) {
    const opt = document.createElement("option");
    opt.value = b.id;
    opt.textContent = b.available ? b.title : `${b.title} (تحميل)`;
    if (b.id === state.settings.selected_book_id) opt.selected = true;
    sel.appendChild(opt);
  }
}

function populateReciterSelect() {
  const sel = document.getElementById("reciter-select");
  sel.innerHTML = "";
  for (const r of state.reciters) {
    const opt = document.createElement("option");
    opt.value = r.reciter_id;
    opt.textContent = r.ar_subtitle ? `${r.ar_title} (${r.ar_subtitle})` : r.ar_title;
    if (r.reciter_id === state.settings.selected_reciter_id) opt.selected = true;
    sel.appendChild(opt);
  }
}

function wireEvents() {
  // Navigation
  document.getElementById("btn-next-page").addEventListener("click", () => {
    const step = state.settings.dual_page ? 2 : 1;
    loadPage(state.currentPage + step);
  });
  document.getElementById("btn-prev-page").addEventListener("click", () => {
    const step = state.settings.dual_page ? 2 : 1;
    loadPage(state.currentPage - step);
  });
  document.getElementById("page-jump-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const raw = document.getElementById("page-input").value.trim();
    const parsed = parseInt(raw, 10);
    if (!Number.isNaN(parsed)) loadPage(parsed);
  });

  // Panel toggles
  document.getElementById("btn-toggle-sidebar").addEventListener("click", () => {
    state.sidebarOpen = !state.sidebarOpen;
    document.getElementById("sidebar").classList.toggle("hidden", !state.sidebarOpen);
    document.getElementById("btn-toggle-sidebar").classList.toggle("active", state.sidebarOpen);
  });

  const toggleTafsir = () => {
    state.tafsirOpen = !state.tafsirOpen;
    document.getElementById("tafsir-panel").classList.toggle("hidden", !state.tafsirOpen);
    document.getElementById("btn-toggle-tafsir").classList.toggle("active", state.tafsirOpen);
  };
  document.getElementById("btn-toggle-tafsir").addEventListener("click", toggleTafsir);
  document.getElementById("btn-close-tafsir").addEventListener("click", toggleTafsir);

  // Sidebar tabs
  document.querySelectorAll("#sidebar-tabs .tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeTab = btn.dataset.tab;
      state.searchQuery = "";
      document.getElementById("universal-search").value = "";
      document.getElementById("btn-clear-search").classList.add("hidden");
      document.querySelectorAll("#sidebar-tabs .tab-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderSidebarContent();
    });
  });

  // Universal Search
  const searchInput = document.getElementById("universal-search");
  const clearBtn = document.getElementById("btn-clear-search");
  searchInput.addEventListener("input", () => {
    const q = searchInput.value;
    state.searchQuery = q;
    clearBtn.classList.toggle("hidden", !q);
    clearTimeout(searchDebounce);
    if (q.trim().length >= 2) {
      searchDebounce = setTimeout(async () => {
        state.searchHits = await invoke("search_verses", { query: q, limit: 80 }).catch(() => []);
        renderSidebarContent();
      }, 140);
    } else {
      state.searchHits = [];
      renderSidebarContent();
    }
  });
  clearBtn.addEventListener("click", () => {
    searchInput.value = "";
    state.searchQuery = "";
    state.searchHits = [];
    clearBtn.classList.add("hidden");
    renderSidebarContent();
    searchInput.focus();
  });

  // Book select
  document.getElementById("book-select").addEventListener("change", (e) => {
    state.settings.selected_book_id = e.target.value;
    persistSettings();
    refreshTafsir();
  });

  // Audio controls
  document.getElementById("reciter-select").addEventListener("change", (e) => {
    state.settings.selected_reciter_id = e.target.value;
    persistSettings();
    if (!audioEl.paused && state.playingChapter) {
      playStreamForChapter(state.playingChapter, state.playingVerseId);
    }
  });

  document.getElementById("btn-play-pause").addEventListener("click", () => {
    if (!audioEl.paused) {
      audioEl.pause();
    } else if (audioEl.src && state.playingChapter) {
      audioEl.play();
    } else {
      const target = state.selectedVerse || state.rightPage?.verses?.[0];
      if (target) playStreamForChapter(target.chapter_number, target.verse_id);
    }
  });

  document.getElementById("btn-stop-audio").addEventListener("click", () => {
    audioEl.pause();
    audioEl.currentTime = 0;
    state.playingChapter = null;
    state.playingVerseId = null;
    renderMushaf();
    updateAudioUI();
  });

  document.getElementById("btn-prev-verse").addEventListener("click", () => seekRelativeVerse(-1));
  document.getElementById("btn-next-verse").addEventListener("click", () => seekRelativeVerse(1));

  const seekSlider = document.getElementById("audio-seek");
  seekSlider.addEventListener("input", () => {
    state.isSeeking = true;
    document.getElementById("audio-time-current").textContent = formatTime(Number(seekSlider.value));
  });
  seekSlider.addEventListener("change", () => {
    audioEl.currentTime = Number(seekSlider.value);
    state.isSeeking = false;
  });

  // Settings Modal
  const backdrop = document.getElementById("settings-backdrop");
  const openSettings = () => {
    applyVisualSettings();
    backdrop.classList.remove("hidden");
  };
  const closeSettings = () => backdrop.classList.add("hidden");

  document.getElementById("btn-open-settings").addEventListener("click", openSettings);
  document.getElementById("btn-close-settings").addEventListener("click", closeSettings);
  backdrop.addEventListener("click", (e) => {
    if (e.target === backdrop) closeSettings();
  });

  const setFontScale = (val) => {
    state.settings.font_scale = Math.max(0.85, Math.min(1.6, Math.round(val * 20) / 20));
    applyVisualSettings();
    persistSettings();
  };

  document.getElementById("setting-font-scale").addEventListener("input", (e) => {
    setFontScale(parseFloat(e.target.value));
  });
  document.getElementById("btn-font-inc").addEventListener("click", () => setFontScale((state.settings.font_scale || 1.05) + 0.05));
  document.getElementById("btn-font-dec").addEventListener("click", () => setFontScale((state.settings.font_scale || 1.05) - 0.05));

  document.getElementById("setting-mushaf-zoom").addEventListener("input", (e) => {
    state.settings.mushaf_zoom = parseFloat(e.target.value);
    applyVisualSettings();
    persistSettings();
  });

  document.querySelectorAll("#setting-theme-group .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.settings.theme = btn.dataset.themeVal;
      applyVisualSettings();
      persistSettings();
    });
  });

  document.querySelectorAll("#setting-render-group .seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.settings.render_mode = btn.dataset.renderVal;
      applyVisualSettings();
      renderMushaf();
      persistSettings();
    });
  });

  document.getElementById("setting-dual-page").addEventListener("change", (e) => {
    state.settings.dual_page = e.target.checked;
    loadPage(state.currentPage);
  });

  document.getElementById("setting-continuous").addEventListener("change", (e) => {
    state.settings.continuous_playback = e.target.checked;
    persistSettings();
  });

  document.getElementById("btn-export-backup").addEventListener("click", async () => {
    try {
      const msg = await invoke("export_backup");
      if (msg) showToast(msg);
    } catch (err) {
      showToast(String(err));
    }
  });

  document.getElementById("btn-import-backup").addEventListener("click", async () => {
    try {
      const res = await invoke("import_backup");
      if (res) {
        state.favorites = res.favorites;
        state.notes = res.notes;
        renderSidebarContent();
        renderSelectedVerseCard();
        showToast(res.message);
      }
    } catch (err) {
      showToast(String(err));
    }
  });

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    const tag = document.activeElement?.tagName;
    const isTyping = tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";

    if (e.key === "Escape") {
      if (!backdrop.classList.contains("hidden")) {
        closeSettings();
      } else if (state.selectedVerse) {
        state.selectedVerse = null;
        renderMushaf();
        refreshTafsir();
      }
      return;
    }

    if (e.ctrlKey || e.metaKey) {
      if (e.key.toLowerCase() === "f") {
        e.preventDefault();
        state.sidebarOpen = true;
        document.getElementById("sidebar").classList.remove("hidden");
        document.getElementById("btn-toggle-sidebar").classList.add("active");
        searchInput.focus();
        searchInput.select();
      } else if (e.key.toLowerCase() === "t") {
        e.preventDefault();
        toggleTafsir();
      } else if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        setFontScale((state.settings.font_scale || 1.05) + 0.05);
      } else if (e.key === "-") {
        e.preventDefault();
        setFontScale((state.settings.font_scale || 1.05) - 0.05);
      } else if (e.key === "0") {
        e.preventDefault();
        setFontScale(1.05);
      }
      return;
    }

    if (isTyping) return;

    if (e.key === "ArrowLeft") {
      e.preventDefault();
      loadPage(state.currentPage + (state.settings.dual_page ? 2 : 1));
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      loadPage(state.currentPage - (state.settings.dual_page ? 2 : 1));
    } else if (e.key === " ") {
      e.preventDefault();
      document.getElementById("btn-play-pause").click();
    }
  });
}

async function init() {
  wireEvents();
  try {
    const boot = await invoke("get_bootstrap");
    if (boot.startup_error) {
      document.getElementById("mushaf-spread").innerHTML = `<div class="card-box" style="max-width:520px;margin:auto">${boot.startup_error}</div>`;
      return;
    }

    state.chapters = boot.chapters;
    state.parts = boot.parts;
    state.quarters = boot.quarters;
    state.reciters = boot.reciters;
    state.books = boot.books;
    state.settings = { ...state.settings, ...boot.settings };
    state.bookmarks = boot.bookmarks;
    state.favorites = boot.favorites;
    state.notes = boot.notes;
    state.khatmah = boot.khatmah;

    applyVisualSettings();
    populateBookSelect();
    populateReciterSelect();
    renderSidebarContent();
    await loadPage(state.settings.last_page || 1);
  } catch (err) {
    document.getElementById("mushaf-spread").innerHTML = `<div class="card-box">تعذر تشغيل التطبيق: ${err}</div>`;
  }
}

init();
