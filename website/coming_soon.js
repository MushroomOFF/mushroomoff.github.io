// ====== КОНСТАНТЫ ======
const JSON_FILE = 'soon_releases.json';
const MONTHS_RU = ['Январь','Февраль','Март','Апрель','Май','Июнь',
'Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];

const TODAY = new Date();
TODAY.setHours(0, 0, 0, 0);

// ====== СОСТОЯНИЕ ======
let allReleases = [];
// Быстрый поиск релиза по row_id (Map вместо линейного find по всему массиву)
let releasesById = new Map();
// Предзагрузка данных из <link rel="preload" as="fetch">, если браузер её поддерживает
const _preloadLink = document.getElementById('dataPreload');
if (_preloadLink) _preloadLink.href = JSON_FILE + '?v=' + Date.now();
let currentYear = 'upcoming';
let currentMonth = 'all';
let groupByDate = true;
let myArtistsOnly = false;
let sortMode = 'date_asc';

// ====== УТИЛИТЫ ======
function parseDate(str) {
  if (!str) return null;
  const m = String(str).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3]); // локальная полночь
  return isNaN(d) ? null : d;
}

function formatDateRu(date) {
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  return `${year}-${month}-${day}`;
}

// Сортировочный ключ (число): yyyy * 372 + mm * 31 + dd — сохраняет хронологический порядок
function dateSortKey(d) {
  return d.getFullYear() * 372 + d.getMonth() * 31 + d.getDate();
}

function plural(n) {
  if (n % 10 === 1 && n % 100 !== 11) return '';
  if ([2,3,4].includes(n % 10) && ![12,13,14].includes(n % 100)) return 'а';
  return 'ов';
}

function getPeriodLabel() {
  if (currentYear === 'upcoming') return 'предстоящие';
  if (currentMonth === 'all') return `за ${currentYear} год`;
  return `в ${MONTHS_RU[currentMonth].toLowerCase()} ${currentYear}`;
}

// Кэш объектов escapeHtml для повторяющихся строк при массовом рендеринге
const _escCache = new Map();
function escapeHtml(s) {
  const str = String(s);
  let cached = _escCache.get(str);
  if (cached !== undefined) return cached;
  const res = str.replace(/[&<>"']/g, c => ({
    '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
  }[c]));
  if (_escCache.size < 5000) _escCache.set(str, res);
  return res;
}

function showToast(msg, type = 'info') {
  const c = document.getElementById('toastContainer');
  if (!c) return;
  const t = document.createElement('div');
  t.className = `toast ${type}`;
  t.textContent = msg;
  c.appendChild(t);
  setTimeout(() => {
    t.style.transition = 'opacity 0.3s';
    t.style.opacity = '0';
    setTimeout(() => t.remove(), 300);
  }, 3000);
}

// Дата парсится один раз и кешируется на объекте релиза (_d — не перечисляется в JSON-циклах)
function relDate(r) {
  if (!('_d' in r)) {
    Object.defineProperty(r, '_d', { value: parseDate(r.release_date), enumerable: false });
  }
  return r._d;
}

// ====== ФИЛЬТРАЦИЯ ======
function getFilteredReleases() {
  let list = allReleases.filter(r => {
    const d = relDate(r);
    if (!d) return false;

    if (currentYear === 'upcoming') {
      return d > TODAY;
    }

    if (d.getFullYear() !== currentYear) return false;

    if (currentMonth === 'all') return true;
    return d.getMonth() === currentMonth;
  });

  if (myArtistsOnly) {
    list = list.filter(r => r.my_artist === 1 || r.my_artist === '1');
  }

  return list;
}

// ====== СОРТИРОВКА ======
function sortReleases(list) {
  // Предвычисление ключей: сравнения числами вместо повторного парсинга дат внутри компаратора
  const decorated = list.map(r => {
    const d = relDate(r);
    return { r, k: d ? dateSortKey(d) : 0 };
  });
  decorated.sort((a, b) => {
    if (sortMode === 'artist_asc') {
      return (a.r.artist_name || '').localeCompare(b.r.artist_name || '', 'ru');
    }
    if (sortMode === 'artist_desc') {
      return (b.r.artist_name || '').localeCompare(a.r.artist_name || '', 'ru');
    }
    if (sortMode === 'date_asc') return a.k - b.k;
    return b.k - a.k;
  });
  return decorated.map(x => x.r);
}

// ====== РЕНДЕРИНГ ======
function buildYearMonthOptions() {
  const years = new Set();
  const yearMonths = {};

  allReleases.forEach(r => {
    const d = relDate(r);
    if (!d) return;
    years.add(d.getFullYear());
    if (!yearMonths[d.getFullYear()]) yearMonths[d.getFullYear()] = new Set();
    yearMonths[d.getFullYear()].add(d.getMonth());
  });

  const yearsSorted = [...years].sort((a, b) => b - a);
  const yearSel = document.getElementById('yearSelect');
  const monthSel = document.getElementById('monthSelect');

  yearSel.innerHTML =
    `<option value="upcoming">Предстоящие</option>` +
    yearsSorted.map(y => `<option value="${y}">${y}</option>`).join('');

  function updateMonths() {
    if (yearSel.value === 'upcoming') {
      monthSel.disabled = true;
      monthSel.innerHTML = `<option>Все даты</option>`;
      return;
    }
    monthSel.disabled = false;
    const months = yearMonths[parseInt(yearSel.value)]
      ? [...yearMonths[parseInt(yearSel.value)]].sort((a, b) => a - b)
      : [];
    monthSel.innerHTML =
      `<option value="all">Весь год</option>` +
      months.map(m => `<option value="${m}">${MONTHS_RU[m]}</option>`).join('');
  }

  yearSel.addEventListener('change', () => {
    currentYear = yearSel.value === 'upcoming' ? 'upcoming' : parseInt(yearSel.value);
    updateMonths();
    currentMonth = 'all';
    render();
  });

  monthSel.addEventListener('change', () => {
    currentMonth = monthSel.value === 'all' ? 'all' : parseInt(monthSel.value);
    render();
  });

  currentYear = 'upcoming';
  yearSel.value = 'upcoming';
  updateMonths();
  currentMonth = 'all';
}

function render() {
  const main = document.getElementById('mainContent');
  const releases = sortReleases(getFilteredReleases());

  if (!releases.length) {
    main.innerHTML = `<div class="empty-state"><div class="icon">📭</div><h3>Нет релизов</h3><p>Релизы (${getPeriodLabel()}) не найдены.</p></div>`;
    return;
  }

  if (groupByDate) {
    renderGroupedByDate(main, releases);
  } else {
    renderFlat(main, releases);
  }
}

function renderGroupedByDate(main, releases) {
  const byDate = new Map();
  releases.forEach(r => {
    const d = relDate(r);
    if (!d) return;
    const key = dateSortKey(d);
    let g = byDate.get(key);
    if (!g) { g = { date: d, items: [] }; byDate.set(key, g); }
    g.items.push(r);
  });

  const datesSorted = [...byDate.entries()];
  datesSorted.sort((a, b) => {
    if (sortMode === 'date_desc') return b[0] - a[0];
    return a[0] - b[0];
  });

  const parts = [];
  for (const [, { date, items }] of datesSorted) {
    parts.push(`<div class="date-group">`,
      `<h2 class="date-header"><span class="date-text">${formatDateRu(date)}</span><span class="date-count">${items.length} релиз${plural(items.length)}</span></h2>`,
      `<div class="releases-grid">`,
      items.map(renderCard).join(''),
      `</div></div>`);
  }

  main.innerHTML = parts.join('');
}

function renderFlat(main, releases) {
  main.innerHTML = `<div class="flat-summary">Найдено: ${releases.length} релиз${plural(releases.length)} (${getPeriodLabel()})</div>` +
    `<div class="releases-grid">` + releases.map(renderCard).join('') + `</div>`;
}

function renderCard(r) {
  const name = escapeHtml(r.artist_name || 'Unknown');
  const album = escapeHtml(r.album_name || '');
  const cover = r.cover_link || '';
  const coverDisplay = cover.replace('296x296bf-60.jpg', '632x632bf-60.jpg');
  const isMyArtist = r.my_artist === 1 || r.my_artist === '1';
  const rowId = r.row_id;

  const releaseDateText = r.release_date_text || '';

  const linkApple = r.album_link
    ? `<a class="link-btn am-active" href="${r.album_link}" target="_blank" rel="noopener" title="Apple Music" onclick="event.stopPropagation()">🎵 Apple Music</a>`
    : `<span class="link-btn disabled">🎵</span>`;

  const myArtistClass = isMyArtist ? ' my-artist' : '';

  const imageIndicator = cover
    ? `<div class="image-indicator" onclick="openImageModal(${rowId}, event)" title="Открыть обложку"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg></div>`
    : '';

  return `<div class="release-card${myArtistClass}" data-row-id="${rowId}" onclick="openPlayerModal(${rowId})">
  <div class="cover-wrap">
    ${coverDisplay ? `<img src="${coverDisplay}" alt="${name}" loading="lazy" onerror="this.style.display='none'">` : ''}
    ${imageIndicator}
  </div>
  <div class="card-info">
    <div class="artist-name">${name}</div>
    <div class="album-name">${album}</div>
    ${releaseDateText ? `<div class="release-date-text">📅 ${escapeHtml(releaseDateText)}</div>` : ''}
    <div class="links-row">${linkApple}</div>
  </div>
</div>`;
}

// ====== ПЛЕЕР: МОДАЛЬНОЕ ОКНО ⇄ МИНИ-СТРОКА ======
// Iframe создаётся один раз на релиз и никогда не переносится в DOM:
// сворачивание/разворачивание — только смена CSS-состояния дока,
// поэтому Apple Music не перезагружается и звук не прерывается.
// Управление воспроизведением остаётся внутри плеера Apple.
const PlayerDock = (function () {
  const ART_FALLBACK = 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120">' +
    '<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">' +
    '<stop offset="0" stop-color="#fa233b"/><stop offset="1" stop-color="#7a0f1c"/>' +
    '</linearGradient></defs><rect width="120" height="120" fill="url(#g)"/>' +
    '<text x="60" y="82" font-size="58" text-anchor="middle" fill="#ffffff" font-family="Arial">&#9834;</text></svg>'
  );

  const el = {};
  let release = null, frame = null;
  let state = 'closed';       // closed | modal | mini
  let playState = 'idle';     // idle | playing
  let closeTimer = 0, focusTimer = 0, cardRaf = 0, lastCard = null;

  // ---------- инициализация ----------
  function init() {
    el.dock = document.getElementById('playerDock');
    if (!el.dock) return;
    el.shell       = document.getElementById('playerShell');
    el.scrim       = document.getElementById('playerScrim');
    el.stage       = document.getElementById('playerStage');
    el.artist      = document.getElementById('playerArtist');
    el.album       = document.getElementById('playerAlbum');
    el.headArt     = document.getElementById('playerHeadArt');
    el.when        = document.getElementById('playerWhen');
    el.miniArt     = document.getElementById('miniArt');
    el.miniArtist  = document.getElementById('miniArtist');
    el.miniAlbum   = document.getElementById('miniAlbum');
    el.miniWhen    = document.getElementById('miniWhen');
    el.chip        = document.getElementById('miniState');
    el.expandBtn   = document.getElementById('miniExpandBtn');
    el.minimizeBtn = document.getElementById('playerMinimizeBtn');

    el.scrim.addEventListener('click', minimize);
    el.minimizeBtn.addEventListener('click', minimize);
    document.getElementById('playerCloseBtn').addEventListener('click', close);
    document.getElementById('miniCloseBtn').addEventListener('click', close);
    document.getElementById('miniArtBtn').addEventListener('click', expand);
    el.expandBtn.addEventListener('click', expand);

    // взаимодействие с плеером Apple = звук пошёл
    el.stage.addEventListener('pointerdown', markPlaying, true);
    window.addEventListener('blur', function () {
      if (frame && document.activeElement === frame) markPlaying();
    });
    document.addEventListener('keydown', onKeydown);

    // метка «в плеере» переживает любой перерендер сетки
    const main = document.getElementById('mainContent');
    if (main) {
      // запоминаем карточку, по которой реально кликнули: row_id в данных может повторяться
      main.addEventListener('click', function (e) {
        const c = e.target && e.target.closest ? e.target.closest('.release-card') : null;
        if (c) lastCard = c;
      }, true);
      if (typeof MutationObserver === 'function') {
        new MutationObserver(function () {
          if (cardRaf) return;
          cardRaf = requestAnimationFrame(function () { cardRaf = 0; syncCards(); });
        }).observe(main, { childList: true, subtree: true });
      }
    }
  }

  function markPlaying() {
    if (!frame || playState === 'playing') return;
    playState = 'playing';
    apply();
  }

  // ---------- данные релиза ----------
  function coverOf(r) {
    const c = r && r.cover_link ? String(r.cover_link) : '';
    if (!/^https?:\/\//i.test(c)) return ART_FALLBACK;
    return c.replace('296x296bf-60.jpg', '632x632bf-60.jpg');
  }

  function embedUrl(r) {
    if (!r.album_link) return null;
    const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const u = String(r.album_link)
      .replace('music.apple.com', 'embed.music.apple.com')
      .replace(/[?#].*$/, '');
    if (!/^https:\/\/embed\.music\.apple\.com\//i.test(u)) return null;
    return u + '?app=music&itsct=music_box_player&itscg=30200&ls=1&theme=' + (dark ? 'dark' : 'light');
  }

  function pluralDays(n) {
    const a = n % 10, b = n % 100;
    if (a === 1 && b !== 11) return 'день';
    if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return 'дня';
    return 'дней';
  }

  function whenInfo(r) {
    const d = relDate(r);
    const dateText = r.release_date_text ? String(r.release_date_text) : (d ? formatDateRu(d) : '');
    if (!d) return { text: dateText || 'дата не указана', cls: 'out' };
    const days = Math.round((d - TODAY) / 86400000);
    if (days > 0) return { text: dateText + ' · через ' + days + ' ' + pluralDays(days), cls: 'soon' };
    if (days === 0) return { text: dateText + ' · сегодня', cls: 'today' };
    return { text: dateText + ' · уже вышел', cls: 'out' };
  }

  function setMeta(r) {
    const artist = r.artist_name || 'Unknown', album = r.album_name || '';
    el.artist.textContent = artist;
    el.album.textContent = album;
    el.miniArtist.textContent = artist;
    el.miniAlbum.textContent = album;
    const w = whenInfo(r);
    [el.when, el.miniWhen].forEach(function (node) {
      node.textContent = '📅 ' + w.text;
      node.className = 'when-pill ' + w.cls;
    });
    const art = coverOf(r);
    el.headArt.src = art; el.headArt.alt = artist;
    el.miniArt.src = art; el.miniArt.alt = '';
  }

  function mount(r) {
    unmount();
    const url = embedUrl(r);
    if (!url) {
      renderNoLink(r);
    } else {
      frame = document.createElement('iframe');
      frame.src = url;
      frame.title = 'Apple Music: ' + (r.artist_name || '') + ' — ' + (r.album_name || '');
      frame.setAttribute('allow', 'autoplay *; encrypted-media *; clipboard-write; fullscreen *');
      frame.setAttribute('sandbox', 'allow-forms allow-popups allow-popups-to-escape-sandbox allow-same-origin allow-scripts allow-top-navigation-by-user-activation allow-presentation');
      frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      el.stage.replaceChildren(frame);
    }
    updateStatus();
  }

  function unmount() {
    if (frame) { try { frame.src = 'about:blank'; } catch (_) {} frame = null; }
    el.stage.replaceChildren();
  }

  function renderNoLink(r) {
    const box = document.createElement('div'); box.className = 'player-no-link';
    const icon = document.createElement('div'); icon.className = 'icon'; icon.textContent = '🎵';
    const p = document.createElement('p'); p.textContent = 'Ссылка на Apple Music отсутствует';
    const small = document.createElement('small');
    const d = relDate(r);
    const dateText = r.release_date_text ? String(r.release_date_text) : (d ? formatDateRu(d) : '');
    small.textContent = dateText
      ? 'Релиз: ' + dateText + '. Ссылка появится ближе к дате выхода.'
      : 'Ссылка появится, когда релиз будет добавлен в Apple Music.';
    box.append(icon, p, small);
    el.stage.replaceChildren(box);
  }

  // ---------- состояния ----------
  function apply() {
    el.dock.classList.toggle('state-modal', state === 'modal');
    el.dock.classList.toggle('state-mini', state === 'mini');
    el.dock.classList.toggle('playing', playState === 'playing');
    document.body.classList.toggle('player-mini', state === 'mini');
    el.shell.setAttribute('role', state === 'modal' ? 'dialog' : 'region');
    el.shell.setAttribute('aria-modal', state === 'modal' ? 'true' : 'false');
    el.shell.setAttribute('aria-label', state === 'modal' ? 'Плеер Apple Music' : 'Мини-плеер');
    updateStatus();
    syncScroll();
    syncCards();
  }

  function setState(s) {
    state = s;
    apply();
    clearTimeout(focusTimer);
    focusTimer = setTimeout(function () {
      const target = s === 'modal' ? el.minimizeBtn : el.expandBtn;
      if (!target) return;
      try { target.focus({ preventScroll: true }); } catch (_) { target.focus(); }
    }, 240);
  }

  function updateStatus() {
    el.chip.textContent = frame ? (playState === 'playing' ? 'играет' : 'готов') : 'нет ссылки';
  }

  function syncScroll() {
    const img = document.getElementById('imageModal');
    const imgOpen = img && img.classList.contains('active');
    document.body.style.overflow = (state === 'modal' || imgOpen) ? 'hidden' : '';
  }

  function syncCards() {
    document.querySelectorAll('.release-card.is-playing').forEach(function (c) {
      c.classList.remove('is-playing', 'is-sounding');
    });
    if (!release || state === 'closed') return;
    const id = String(release.row_id);
    // метка ставится ровно на одну карточку — ту, что открыла плеер
    let card = (lastCard && lastCard.isConnected && lastCard.dataset.rowId === id) ? lastCard : null;
    if (!card) {
      const sel = '.release-card[data-row-id="' + (window.CSS && CSS.escape ? CSS.escape(id) : id) + '"]';
      card = document.querySelector(sel);
    }
    if (!card) return;
    card.classList.add('is-playing');
    if (playState === 'playing') card.classList.add('is-sounding');
  }

  // ---------- публичные действия ----------
  function open(rowId) {
    const r = releasesById.get(String(rowId));
    if (!r || !el.dock) return;
    clearTimeout(closeTimer);

    // тот же релиз — просто разворачиваем обратно, звук не трогаем
    if (release && state !== 'closed' && String(release.row_id) === String(r.row_id)) {
      setState('modal');
      return;
    }

    // другой релиз — старое воспроизведение останавливаем, создаём новый плеер
    release = r;
    playState = 'idle';
    setMeta(r);
    mount(r);
    el.dock.classList.add('active');
    el.dock.setAttribute('aria-hidden', 'false');
    void el.dock.offsetHeight; // стартовая точка для анимации раскрытия
    setState('modal');
  }

  function minimize() {
    if (state !== 'modal') return;
    setState('mini');
  }

  function expand() {
    if (state === 'closed') return;
    setState('modal');
  }

  function close() {
    if (state === 'closed') return;
    state = 'closed'; playState = 'idle';
    el.dock.classList.remove('state-modal', 'state-mini', 'playing');
    document.body.classList.remove('player-mini');
    clearTimeout(focusTimer);
    syncScroll(); syncCards();
    clearTimeout(closeTimer);
    closeTimer = setTimeout(function () {
      el.dock.classList.remove('active');
      el.dock.setAttribute('aria-hidden', 'true');
      unmount();
      release = null;
    }, 280);
  }

  function onEscape() {
    if (state === 'modal') minimize();
    else if (state === 'mini') close();
  }

  function onKeydown(e) {
    if (state === 'closed') return;
    const t = e.target;
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return;
    // когда фокус ушёл на страницу — клавиши снова принадлежат сайту
    if (state === 'mini' && !el.dock.contains(document.activeElement)) return;
    if (e.key === 'ArrowUp' && state === 'mini') { e.preventDefault(); expand(); }
    else if (e.key === 'ArrowDown' && state === 'modal') { e.preventDefault(); minimize(); }
  }

  return { init: init, open: open, close: close, minimize: minimize, expand: expand, onEscape: onEscape };
})();

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', PlayerDock.init);
else PlayerDock.init();

// глобальные обработчики, совместимые с разметкой карточек
function openPlayerModal(rowId) { PlayerDock.open(rowId); }
function closePlayerModal(event) {
  if (event && event.target !== event.currentTarget) return;
  PlayerDock.close();
}
function minimizePlayer(event) {
  if (event && event.target !== event.currentTarget) return;
  PlayerDock.minimize();
}
function expandPlayer() { PlayerDock.expand(); }

// ====== ПРОСМОТР ОБЛОЖКИ ======
function openImageModal(rowId, event) {
  if (event) event.stopPropagation();
  const release = releasesById.get(String(rowId));
  if (!release || !release.cover_link) return;

  const fullUrl = release.cover_link.replace('296x296bf-60.jpg', '10000x10000-999.jpg');
  document.getElementById('imageModalImg').src = fullUrl;
  document.getElementById('imageModalImg').alt = release.artist_name || '';
  document.getElementById('imageModalArtist').textContent = release.artist_name || 'Unknown';
  document.getElementById('imageModalAlbum').textContent = release.album_name || '';
  document.getElementById('imageModal').classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeImageModal(event) {
  if (event && event.target !== event.currentTarget) return;
  document.getElementById('imageModal').classList.remove('active');
  document.getElementById('imageModalImg').src = '';
  document.body.style.overflow = '';
}

// ====== ЗАГРУЗКА ДАННЫХ ======
async function loadData() {
  try {
    let resp;
    if (_preloadLink && typeof _preloadLink.fetchStart === 'function') {
      resp = await _preloadLink.fetchStart().catch(() => null);
    }
    if (!resp || !resp.ok) {
      resp = await fetch(JSON_FILE + '?v=' + Date.now(), { cache: 'no-cache' });
    }
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    allReleases = await resp.json();
    // Индекс по row_id для поиска за O(1) вместо линейного сканирования всей базы
    releasesById = new Map(allReleases.map(r => [String(r.row_id), r]));
    document.getElementById('statusArea').style.display = 'none';
    buildYearMonthOptions();
    // Рендеринг после первого кадра — не блокируем отрисовку шапки/spinner
    requestAnimationFrame(render);
  } catch (e) {
    console.error('Ошибка загрузки:', e);
    document.getElementById('mainContent').innerHTML =
      `<div class="empty-state"><div class="icon">❌</div><h3>Ошибка загрузки</h3><p>${e.message}</p></div>`;
  }
}

// ====== СОБЫТИЯ ======
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('groupByDateToggle').addEventListener('change', e => {
    groupByDate = e.target.checked;
    render();
  });

  document.getElementById('myArtistsToggle').addEventListener('change', e => {
    myArtistsOnly = e.target.checked;
    render();
  });

  document.getElementById('sortSelect').addEventListener('change', e => {
    sortMode = e.target.value;
    render();
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { closeImageModal(); PlayerDock.onEscape(); }
  });

  loadData();
});

// ====== СЖАТИЕ ШАПКИ ПРИ ПРОКРУТКЕ ======
(function () {
  const headerEl = document.querySelector('header');
  if (!headerEl) return;
  const onScroll = () => headerEl.classList.toggle('collapsed', window.scrollY > 60);
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
})();

// ====== СТРОКА-УКАЗАТЕЛЬ ПРИ ПРОКРУТКЕ ======
(function () {
  const bar = document.getElementById('scrollBreadcrumb');
  if (!bar) return;
  let ticking = false;
  let lastKey = '';

  function findCurrentDateGroup() {
    const headerEl = document.querySelector('header');
    const line = (headerEl ? headerEl.offsetHeight : 56) + 12;
    let current = null;
    document.querySelectorAll('.date-group').forEach(dg => {
      if (dg.getBoundingClientRect().top <= line) current = dg;
    });
    return current;
  }

  function update() {
    ticking = false;
    const headerEl = document.querySelector('header');
    const dg = findCurrentDateGroup();

    if (!dg || !headerEl || !headerEl.classList.contains('collapsed')) {
      bar.classList.remove('visible');
      lastKey = '';
      return;
    }

    const dateEl = dg.querySelector('.date-text');
    const dateText = dateEl ? dateEl.textContent.trim() : '';

    if (dateText !== lastKey) {
      bar.innerHTML = `<span class="crumb-date">${escapeHtml(dateText)}</span>`;
      lastKey = dateText;
    }
    bar.classList.add('visible');
  }

  function onScroll() {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(update);
    }
  }

  window.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('resize', onScroll);
  onScroll();
})();