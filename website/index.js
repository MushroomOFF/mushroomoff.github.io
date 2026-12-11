// ====== КОНСТАНТЫ ======
const JSON_FILE = 'new_releases.json';
const MONTHS_RU = ['Январь','Февраль','Март','Апрель','Май','Июнь',
  'Июль','Август','Сентябрь','Октябрь','Ноябрь','Декабрь'];

// ====== КОНФИГ GitHub (для работы в сети) ======
const GH = {
  owner: 'MushroomOFF',
  repo: 'mushroomoff.github.io',
  branch: 'main',
  file: 'website/new_releases.json'
};

// Не localhost → работаем через GitHub API вместо server.py
const USE_GITHUB_API = !['localhost', '127.0.0.1', ''].includes(location.hostname);

function getGenreGroup(cat) {
  if (cat === 'M' || cat === 'MCS') return 'metal';
  if (['HR', 'HRRU', 'CS'].includes(cat)) return 'alternative';
  return null;
}

const GROUP_ORDER = ['metal', 'alternative'];
const GROUP_LABELS = {
  metal: 'Metal',
  alternative: 'Alternative & Hard Rock'
};

// Порядок тегов: всегда первичная сортировка. Пустой тег — в конце.
const TYPE_ORDER = { 'v': 1, 'd': 2, 'o': 3, 'x': 4, '': 5 };

// ====== СОСТОЯНИЕ ======
let allReleases = [];
// Быстрый поиск релиза по row_id (Map вместо линейного find по всему массиву)
let releasesById = new Map();
// Предзагрузка данных из <link rel="preload" as="fetch">, если браузер её поддерживает
const _preloadLink = document.getElementById('dataPreload');
if (_preloadLink) _preloadLink.href = JSON_FILE + '?v=' + Date.now();
let adminToken = null;
let currentYear = null;
let currentMonth = null;
let activeTypes = new Set();
let groupByDate = true;
let sortMode = 'date_desc';

// ====== GitHub-хелперы ======
function ghHeaders() {
  return {
    'Authorization': `Bearer ${adminToken}`,
    'Accept': 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28'
  };
}

function b64DecodeUtf8(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = Uint8Array.from(bin, c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

function b64EncodeUtf8(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  bytes.forEach(b => bin += String.fromCharCode(b));
  return btoa(bin);
}

// Чтение файла из репозитория с поддержкой файлов больше 1 МБ (через git/blobs — обходит CORS raw.githubusercontent.com)
async function ghReadRepoFile() {
  const url = `https://api.github.com/repos/${GH.owner}/${GH.repo}/contents/${GH.file}?ref=${GH.branch}`;
  const get = await fetch(url, { headers: ghHeaders() });
  if (!get.ok) throw new Error('Не удалось прочитать файл из GitHub');
  const meta = await get.json();
  const sha = meta.sha;
  let text;
  if (meta.content && meta.encoding === 'base64') {
    text = b64DecodeUtf8(meta.content);
  } else {
    const blobUrl = `https://api.github.com/repos/${GH.owner}/${GH.repo}/git/blobs/${sha}`;
    const blob = await fetch(blobUrl, { headers: ghHeaders() });
    if (!blob.ok) throw new Error('Не удалось прочитать blob из GitHub');
    const blobData = await blob.json();
    if (blobData.encoding !== 'base64' || !blobData.content) throw new Error('GitHub не вернул содержимое');
    text = b64DecodeUtf8(blobData.content);
  }
  return { sha, data: JSON.parse(text) };
}

// ====== УТИЛИТЫ ======
function cleanData(raw) {
  return raw.map(item => {
    const out = {};
    for (const [k, v] of Object.entries(item)) {
      const key = k.trim();
      out[key] = typeof v === 'string' ? v.trim() : v;
    }
    return out;
  });
}

// Парсинг «YYYY-MM-DD…» без создания Date и без повторной работы при сортировке/группировке.
// Возвращает [год, месяц(0-11), день] или null.
function parseDateParts(str) {
  if (!str) return null;
  const m = /^\d{4}-\d{2}-\d{2}/.exec(str);
  if (!m) return null;
  const y = +m[0].slice(0, 4), mo = +m[0].slice(5, 7), d = +m[0].slice(8, 10);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return [y, mo - 1, d];
}

// Сортировочный ключ (число): yyyy * 372 + mm * 31 + dd — сохраняет порядок дат
function dateSortKey(p) {
  return p[0] * 372 + p[1] * 31 + p[2];
}

// Форматирование из кешированных частей даты (без создания объекта Date)
function formatDateParts(p) {
  return `${p[0]}-${String(p[1]+1).padStart(2,'0')}-${String(p[2]).padStart(2,'0')}`;
}

function plural(n) {
  if (n % 10 === 1 && n % 100 !== 11) return '';
  if ([2,3,4].includes(n % 10) && ![12,13,14].includes(n % 100)) return 'а';
  return 'ов';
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

function getPeriodLabel() {
  if (currentYear === 'all') return 'во всей базе';
  if (currentMonth === 'all') return `за ${currentYear} год`;
  return `в ${MONTHS_RU[currentMonth].toLowerCase()} ${currentYear}`;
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

// ====== АУТЕНТИФИКАЦИЯ (один токен, двойной режим) ======
function openLoginModal() {
  document.getElementById('loginModal').classList.add('active');
  document.getElementById('tokenInput').value = '';
  document.getElementById('modalError').textContent = '';
  setTimeout(() => document.getElementById('tokenInput').focus(), 100);
}

function closeLoginModal() {
  document.getElementById('loginModal').classList.remove('active');
}

async function submitToken() {
  const token = document.getElementById('tokenInput').value.trim();
  const errEl = document.getElementById('modalError');
  if (!token) { errEl.textContent = 'Введите токен'; return; }

  try {
    if (!USE_GITHUB_API) {
      // Локально: через server.py
      const r = await fetch('/api/verify', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({token})
      });
      const data = await r.json();
      if (!data.success) { errEl.textContent = data.message || 'Неверный токен'; return; }
    } else {
      // В сети: токен = fine-grained GitHub token
      adminToken = token;
      const r = await fetch('https://api.github.com/user', { headers: ghHeaders() });
      if (!r.ok) { errEl.textContent = 'Неверный токен'; adminToken = null; return; }
      const ri = await fetch(`https://api.github.com/repos/${GH.owner}/${GH.repo}`, { headers: ghHeaders() });
      if (ri.ok) {
        const j = await ri.json();
        if (!j.permissions || !j.permissions.push) {
          errEl.textContent = 'У токена нет права записи в репозиторий'; adminToken = null; return;
        }
      }
    }
    adminToken = token;
    closeLoginModal();
    updateAdminUI();
    render();
    showToast('✅ Режим редактирования активен', 'success');
  } catch (e) {
    errEl.textContent = 'Ошибка соединения';
  }
}

function logoutAdmin() {
  if (!confirm('Выйти из режима редактирования?')) return;
  adminToken = null;
  updateAdminUI();
  render();
  showToast('🔒 Режим редактирования отключён', 'info');
}

function updateAdminUI() {
  const btn = document.getElementById('adminBtn');
  const badge = document.querySelector('.admin-badge');
  if (adminToken) {
    if (btn) {
      btn.outerHTML = `<div class="admin-badge" onclick="logoutAdmin()" title="Клик — выйти">
        <span class="dot"></span><span>Редактирование</span>
      </div>`;
    }
  } else {
    if (badge) {
      badge.outerHTML = `<button class="admin-btn" id="adminBtn" onclick="openLoginModal()">🔐 Войти</button>`;
    }
  }
}

// ====== ОБНОВЛЕНИЕ MY_TYPE (двойной режим) ======
async function updateMyType(rowId, newType, btnEl) {
  if (!adminToken) { showToast('❌ Требуется вход админа', 'error'); return; }
  const release = releasesById.get(String(rowId));
  if (!release) return;
  const oldType = release.my_type;
  if (oldType === newType) return;

  const allBtns = btnEl.parentElement.querySelectorAll('.type-btn');
  allBtns.forEach(b => b.classList.add('saving'));

  try {
    if (!USE_GITHUB_API) {
      const r = await fetch('/api/update_my_type', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({token: adminToken, row_id: rowId, new_type: newType})
      });
      const data = await r.json();
      if (!data.success) throw new Error(data.message);
    } else {
      const { sha, data } = await ghReadRepoFile();
      let found = false;
      for (const r of data) {
        const rid = ('row_id' in r) ? r.row_id : r['row_id '];
        if (String(rid) === String(rowId)) {
          if ('my_type' in r) r['my_type'] = newType;
          if ('my_type ' in r) r['my_type '] = newType;
          found = true;
        }
      }
      if (!found) throw new Error('row_id не найден в JSON');
      const url = `https://api.github.com/repos/${GH.owner}/${GH.repo}/contents/${GH.file}`;
      const put = await fetch(url, {
        method: 'PUT',
        headers: { ...ghHeaders(), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: `releases: row_id=${rowId} my_type '${oldType || ''}' -> '${newType}'`,
          content: b64EncodeUtf8(JSON.stringify(data, null, 1) + '\n'),
          sha: sha,
          branch: GH.branch
        })
      });
      if (!put.ok) {
        const e = await put.json().catch(() => ({}));
        throw new Error(e.message || 'Ошибка записи в GitHub');
      }
    }
    release.my_type = newType;
    render();
    showToast(USE_GITHUB_API ? '✅ Сохранено в GitHub' : `✅ ${release.artist}: ${oldType || '∅'} → ${newType}`, 'success');
  } catch (e) {
    showToast(`❌ ${e.message}`, 'error');
    allBtns.forEach(b => b.classList.remove('saving'));
  }
}

// ====== ФИЛЬТРАЦИЯ ПО ТИПУ ======
function toggleTypeFilter(type) {
  activeTypes.has(type) ? activeTypes.delete(type) : activeTypes.add(type);
  updateTypeFilterUI();
  applyTypeFilter();
}

function updateTypeFilterUI() {
  document.querySelectorAll('.type-filter-btn').forEach(btn => {
    btn.classList.toggle('active', activeTypes.has(btn.dataset.type));
  });
}

function applyTypeFilter() {
  document.querySelectorAll('.release-card').forEach(card => {
    const type = card.dataset.myType || 'empty';
    card.style.display = (activeTypes.size === 0 || activeTypes.has(type)) ? '' : 'none';
  });
  updateCounts();
}

function updateCounts() {
  document.querySelectorAll('.date-group').forEach(dateGroup => {
    let dateVisible = 0;
    dateGroup.querySelectorAll('.genre-section').forEach(genreSection => {
      const visibleCards = genreSection.querySelectorAll('.release-card:not([style*="display: none"])');
      const countEl = genreSection.querySelector('.genre-title .count');
      if (countEl) countEl.textContent = visibleCards.length;
      dateVisible += visibleCards.length;
      genreSection.style.display = visibleCards.length === 0 ? 'none' : '';
    });
    const dateCountEl = dateGroup.querySelector('.date-header .date-count');
    if (dateCountEl) dateCountEl.textContent = `${dateVisible} релиз${plural(dateVisible)}`;
    dateGroup.style.display = dateVisible === 0 ? 'none' : '';
  });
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
    el.miniArt     = document.getElementById('miniArt');
    el.miniArtist  = document.getElementById('miniArtist');
    el.miniAlbum   = document.getElementById('miniAlbum');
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
    return c.replace('296x296bb.webp', '632x632bb.webp')
            .replace('296x296bf.webp', '632x632bf.webp')
            .replace('296x296bf-60.jpg', '632x632bf-60.jpg');
  }

  function embedUrl(r) {
    const dark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    const q = '?app=music&itsct=music_box_player&itscg=30200&ls=1&theme=' + (dark ? 'dark' : 'light');
    if (r.album_link) {
      const u = String(r.album_link).replace('music.apple.com', 'embed.music.apple.com').replace(/[?#].*$/, '');
      if (/^https:\/\/embed\.music\.apple\.com\//i.test(u)) return u + q;
    }
    if (r.album_id) {
      const id = String(r.album_id).replace(/[^0-9a-zA-Z._-]/g, '');
      if (id) return 'https://embed.music.apple.com/us/album/' + id + q;
    }
    return null;
  }

  function setMeta(r) {
    const artist = r.artist || 'Unknown', album = r.album || '';
    el.artist.textContent = artist;
    el.album.textContent = album;
    el.miniArtist.textContent = artist;
    el.miniAlbum.textContent = album;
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
      frame.title = 'Apple Music: ' + (r.artist || '') + ' — ' + (r.album || '');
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
    box.append(icon, p);
    const row = document.createElement('div'); row.className = 'player-alt-links';
    [['album_link_ym', '💥 Яндекс.Музыка'], ['album_link_zv', '🔊 Звук']].forEach(function (pair) {
      const u = String(r[pair[0]] || '');
      if (!/^https?:\/\//i.test(u)) return;
      const a = document.createElement('a');
      a.className = 'link-btn'; a.href = u; a.target = '_blank'; a.rel = 'noopener';
      a.textContent = pair[1];
      row.appendChild(a);
    });
    if (row.childElementCount) box.appendChild(row);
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
    const login = document.getElementById('loginModal');
    if (login && login.classList.contains('active')) return;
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
  const fullUrl = release.cover_link
    .replace('296x296bb.webp', '10000x10000-999.jpg')
    .replace('296x296bf.webp', '10000x10000-999.jpg')
    .replace('296x296bf-60.jpg', '10000x10000-999.jpg');
  document.getElementById('imageModalImg').src = fullUrl;
  document.getElementById('imageModalImg').alt = release.artist || '';
  document.getElementById('imageModalArtist').textContent = release.artist || 'Unknown';
  document.getElementById('imageModalAlbum').textContent = release.album || '';
  document.getElementById('imageModal').classList.add('active');
  document.body.style.overflow = 'hidden';
}

function closeImageModal(event) {
  if (event && event.target !== event.currentTarget) return;
  document.getElementById('imageModal').classList.remove('active');
  document.getElementById('imageModalImg').src = '';
  document.body.style.overflow = '';
}

// ====== ФИЛЬТРАЦИЯ И СОРТИРОВКА ======
// Дата парсится один раз и кешируется на объекте релиза (_dp — не перечисляется в for...in)
function relDateParts(r) {
  if (!('_dp' in r)) {
    Object.defineProperty(r, '_dp', { value: parseDateParts(r.update_date), enumerable: false });
  }
  return r._dp;
}

function getFilteredReleases() {
  return allReleases.filter(r => {
    const p = relDateParts(r);
    if (!p) return false;
    if (currentYear === 'all') return true;
    if (p[0] !== currentYear) return false;
    if (currentMonth === 'all') return true;
    return p[1] === currentMonth;
  });
}

function sortReleases(list) {
  // Предвычисление ключей сортировки: O(n log n) сравнений числами вместо парсинга дат внутри компаратора
  const decorated = list.map(r => {
    const p = relDateParts(r);
    return { r, t: TYPE_ORDER[r.my_type || ''] ?? 5, k: p ? dateSortKey(p) : 0 };
  });
  const byArtist = sortMode === 'artist_asc';
  const asc = sortMode === 'date_asc';
  decorated.sort((a, b) => {
    if (a.t !== b.t) return a.t - b.t;
    if (byArtist) return (a.r.artist || '').localeCompare(b.r.artist || '', 'ru');
    return asc ? a.k - b.k : b.k - a.k;
  });
  return decorated.map(d => d.r);
}

// ====== РЕНДЕРИНГ ======
function buildYearMonthOptions() {
  const years = new Set();
  const yearMonths = {};
  allReleases.forEach(r => {
    const p = relDateParts(r);
    if (!p) return;
    years.add(p[0]);
    if (!yearMonths[p[0]]) yearMonths[p[0]] = new Set();
    yearMonths[p[0]].add(p[1]);
  });
  const yearsSorted = [...years].sort((a, b) => b - a);
  const yearSel = document.getElementById('yearSelect');
  const monthSel = document.getElementById('monthSelect');
  yearSel.innerHTML = yearsSorted.map(y => `<option value="${y}">${y}</option>`).join('') + `<option value="all">Вся БД</option>`;
  function updateMonths() {
    if (yearSel.value === 'all') {
      monthSel.disabled = true;
      monthSel.innerHTML = `<option>Вся БД</option>`;
      return;
    }
    monthSel.disabled = false;
    const months = yearMonths[parseInt(yearSel.value)] ? [...yearMonths[parseInt(yearSel.value)]].sort((a, b) => b - a) : [];
    monthSel.innerHTML = months.map(m => `<option value="${m}">${MONTHS_RU[m]}</option>`).join('') + `<option value="all">Весь год</option>`;
  }
  yearSel.addEventListener('change', () => {
    updateMonths();
    currentYear = yearSel.value === 'all' ? 'all' : parseInt(yearSel.value);
    currentMonth = monthSel.value === 'all' ? 'all' : parseInt(monthSel.value);
    render();
  });
  monthSel.addEventListener('change', () => {
    currentMonth = monthSel.value === 'all' ? 'all' : parseInt(monthSel.value);
    render();
  });
  if (yearsSorted.length) {
    currentYear = yearsSorted[0];
    yearSel.value = String(currentYear);
    updateMonths();
    currentMonth = parseInt(monthSel.value);
  }
}

function render() {
  const main = document.getElementById('mainContent');
  const releases = sortReleases(getFilteredReleases());
  if (!releases.length) {
    main.innerHTML = `<div class="empty-state"><div class="icon">📭</div><h3>Нет релизов</h3><p>Релизы ${getPeriodLabel()} не найдены.</p></div>`;
    return;
  }
  if (groupByDate) renderGroupedByDate(main, releases);
  else renderFlat(main, releases);
  if (activeTypes.size > 0) applyTypeFilter();
}

function renderGroupedByDate(main, releases) {
  const byDate = new Map();
  releases.forEach(r => {
    const p = relDateParts(r);
    if (!p) return;
    const key = dateSortKey(p);
    let g = byDate.get(key);
    if (!g) { g = { y: p[0], m: p[1], d: p[2], items: [] }; byDate.set(key, g); }
    g.items.push(r);
  });
  const datesSorted = [...byDate.entries()];
  datesSorted.sort((a, b) => sortMode === 'date_asc' ? a[0] - b[0] : b[0] - a[0]);
  const parts = [];
  for (const [, {y, m, d, items}] of datesSorted) {
    const dateText = formatDateParts([y, m, d]);
    parts.push(`<div class="date-group"><h2 class="date-header"><span class="date-text">${dateText}</span><span class="date-count">${items.length} релиз${plural(items.length)}</span></h2>`,
      renderGenreSections(items),
      `</div>`);
  }
  main.innerHTML = parts.join('');
}

function renderGenreSections(items) {
  const byGenre = {};
  items.forEach(r => {
    const g = getGenreGroup(r.genre_category);
    if (g) {
      if (!byGenre[g]) byGenre[g] = [];
      byGenre[g].push(r);
    }
  });
  let html = '';
  GROUP_ORDER.forEach(groupKey => {
    const genreItems = byGenre[groupKey];
    if (!genreItems || !genreItems.length) return;
    html += `<section class="genre-section" data-genre="${groupKey}"><h3 class="genre-title">${GROUP_LABELS[groupKey]} <span class="count">${genreItems.length}</span></h3><div class="releases-grid">`;
    genreItems.forEach(r => { html += renderCard(r); });
    html += `</div></section>`;
  });
  return html;
}

function renderFlat(main, releases) {
  main.innerHTML = `<div class="flat-summary">Найдено: ${releases.length} релиз${plural(releases.length)} ${getPeriodLabel()}</div><div class="releases-grid">${releases.map(r => renderCard(r)).join('')}</div>`;
}

function renderCard(r) {
  const name = escapeHtml(r.artist || 'Unknown');
  const album = escapeHtml(r.album || '');
  const cover = r.cover_link || '';
  const coverDisplay = cover
    .replace('296x296bb.webp', '632x632bb.webp')
    .replace('296x296bf.webp', '632x632bf.webp')
    .replace('296x296bf-60.jpg', '632x632bf-60.jpg');
  const currentType = r.my_type || '';
  const rowId = r.row_id;
  const myTypeAttr = currentType || 'empty';
  const TYPE_EMOJI = { 'v': '🔥', 'o': '👌', 'd': '🔍', 'x': '✖️' };

  const linkApple = r.album_link ? `<a class="link-btn am-active" href="${r.album_link}" target="_blank" rel="noopener" title="Apple Music" onclick="event.stopPropagation()">🎵</a>` : `<span class="link-btn disabled">🎵</span>`;
  const linkYM = r.album_link_ym ? `<a class="link-btn ym-active" href="${r.album_link_ym}" target="_blank" rel="noopener" title="Яндекс.Музыка" onclick="event.stopPropagation()">💥</a>` : `<span class="link-btn disabled">💥</span>`;
  const linkZV = r.album_link_zv ? `<a class="link-btn zv-active" href="${r.album_link_zv}" target="_blank" rel="noopener" title="Звук" onclick="event.stopPropagation()">🔊</a>` : `<span class="link-btn disabled">🔊</span>`;

  // Кнопки типов рендерятся ТОЛЬКО в режиме администратора
  let typeBtnsHtml = '';
  if (adminToken) {
    const types = ['v', 'o', 'd', 'x'];
    const typeBtns = types.map(t => {
      const active = currentType === t ? 'active' : '';
      return `<button class="type-btn ${active}" data-type="${t}" onclick="event.stopPropagation(); updateMyType(${rowId}, '${t}', this)" title="Установить тип '${t}'">${TYPE_EMOJI[t]}</button>`;
    }).join('');
    typeBtnsHtml = `<div class="type-buttons">${typeBtns}</div>`;
  }

  const imageIndicator = cover ? `<div class="image-indicator" onclick="openImageModal(${rowId}, event)" title="Открыть обложку"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg></div>` : '';

  return `<div class="release-card" data-row-id="${rowId}" data-my-type="${myTypeAttr}" onclick="openPlayerModal(${rowId})">
    <div class="cover-wrap">
      ${coverDisplay ? `<img src="${coverDisplay}" alt="${name}" loading="lazy" onerror="this.style.display='none'">` : ''}
      ${imageIndicator}
    </div>
    <div class="card-info">
      <div class="artist-name">${name}</div>
      <div class="album-name">${album}</div>
      <div class="links-row">${linkApple}${linkYM}${linkZV}</div>
      ${typeBtnsHtml}
    </div>
  </div>`;
}

// ====== ЗАГРУЗКА ДАННЫХ ======
async function loadData() {
  try {
    // Переиспользуем предзагрузку из <link rel="preload" as="fetch">, если браузер её поддерживает
    let resp;
    if (_preloadLink && typeof _preloadLink.fetchStart === 'function') {
      resp = await _preloadLink.fetchStart().catch(() => null);
    }
    if (!resp || !resp.ok) {
      resp = await fetch(JSON_FILE + '?v=' + Date.now(), { cache: 'no-cache' });
    }
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    allReleases = cleanData(await resp.json());
    // Индекс по row_id для поиска за O(1) вместо линейного сканирования всей базы
    releasesById = new Map(allReleases.map(r => [String(r.row_id), r]));
    document.getElementById('statusArea').style.display = 'none';
    buildYearMonthOptions();
    // Рендеринг после первого кадра — не блокируем отрисовку шапки/spinner
    requestAnimationFrame(render);
  } catch (e) {
    console.error('Ошибка загрузки:', e);
    document.getElementById('mainContent').innerHTML = `
      <div class="empty-state">
        <div class="icon">❌</div>
        <h3>Ошибка загрузки</h3>
        <p>${e.message}</p>
        <p style="margin-top:10px">Локально: запустите <code>python server.py</code> из корня проекта.</p>
      </div>`;
  }
}

// ====== СОБЫТИЯ ======
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('tokenInput').addEventListener('keypress', e => { if (e.key === 'Enter') submitToken(); });
  document.getElementById('typeFilters').addEventListener('click', e => {
    const btn = e.target.closest('.type-filter-btn');
    if (btn) toggleTypeFilter(btn.dataset.type);
  });
  document.getElementById('groupByDateToggle').addEventListener('change', e => { groupByDate = e.target.checked; render(); });
  document.getElementById('sortSelect').addEventListener('change', e => { sortMode = e.target.value; render(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') { closeLoginModal(); closeImageModal(); PlayerDock.onEscape(); }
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

// ====== СТРОКА-УКАЗАТЕЛЬ: «ДАТА | ЖАНР» ПРИ ПРОКРУТКЕ ======
(function () {
  const bar = document.getElementById('scrollBreadcrumb');
  if (!bar) return;

  let ticking = false;
  let lastKey = '';

  // Текст жанра без счётчика
  function genreTextOf(section) {
    const titleEl = section.querySelector('.genre-title');
    if (!titleEl) return '';
    const clone = titleEl.cloneNode(true);
    const count = clone.querySelector('.count');
    if (count) count.remove();
    return clone.textContent.trim();
  }

  // Последняя жанровая секция, чей верх уже прошёл линию под шапкой
  function findCurrentSection() {
    const headerEl = document.querySelector('header');
    const line = (headerEl ? headerEl.offsetHeight : 56) + 12;
    let current = null;
    document.querySelectorAll('.genre-section').forEach(sec => {
      if (sec.style.display === 'none') return;             // скрыта фильтром
      const dg = sec.closest('.date-group');
      if (dg && dg.style.display === 'none') return;        // дата скрыта фильтром
      if (sec.getBoundingClientRect().top <= line) current = sec;
    });
    return current;
  }

  function update() {
    ticking = false;
    const headerEl = document.querySelector('header');
    const sec = findCurrentSection();

    // Показываем строку только когда шапка свёрнута и есть видимая группа
    if (!sec || !headerEl || !headerEl.classList.contains('collapsed')) {
      bar.classList.remove('visible');
      lastKey = '';
      return;
    }

    const dateGroup = sec.closest('.date-group');
    const dateEl = dateGroup ? dateGroup.querySelector('.date-text') : null;
    const dateText = dateEl ? dateEl.textContent.trim() : '';
    const genreText = genreTextOf(sec);

    const key = `${dateText}|${genreText}|${sec.dataset.genre || ''}`;
    if (key !== lastKey) {
      bar.innerHTML =
        `<span class="crumb-date">${escapeHtml(dateText)}</span>` +
        `<span class="crumb-sep">|</span>` +
        `<span class="crumb-genre">${escapeHtml(genreText)}</span>`;
      bar.dataset.genre = sec.dataset.genre || '';
      lastKey = key;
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