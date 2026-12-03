const HISTORY_KEY = 'nekopoi_watch_history_v1';

const state = {
  tab: 'home',
  page: 1,
  query: '',
  slug: '',
  letter: '',
  dirKind: 'hentai-list',
  currentDetail: null,
  activeServerIdx: 0,
};

const els = {
  brandBtn: document.getElementById('brandBtn'),
  searchForm: document.getElementById('searchForm'),
  searchInput: document.getElementById('searchInput'),
  randomBtn: document.getElementById('randomBtn'),
  navTabs: document.getElementById('navTabs'),
  watchPanel: document.getElementById('watchPanel'),
  subFilterBar: document.getElementById('subFilterBar'),
  statusBox: document.getElementById('statusBox'),
  contentArea: document.getElementById('contentArea'),
  paginationBar: document.getElementById('paginationBar'),
};

function setStatus(msg, isError = false) {
  if (!msg) {
    els.statusBox.classList.add('hidden');
    els.statusBox.textContent = '';
    return;
  }
  els.statusBox.classList.remove('hidden');
  els.statusBox.classList.toggle('error', isError);
  els.statusBox.textContent = msg;
}

function getHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
  } catch {
    return [];
  }
}

function saveHistory(item) {
  if (!item?.url) return;
  const list = getHistory().filter((x) => x.url !== item.url);
  list.unshift({
    title: item.title,
    url: item.url,
    image: item.image || item.cover || '',
    type: item.type || 'episode',
    watchedAt: new Date().toISOString(),
  });
  localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 30)));
}

async function apiGet(path) {
  const res = await fetch(path);
  const json = await res.json();
  if (!res.ok || !json.ok) {
    throw new Error(json.error || `HTTP ${res.status}`);
  }
  return json.data;
}

function renderCard(item) {
  const card = document.createElement('article');
  card.className = 'card';
  const thumb = item.image || item.cover || '';
  const meta = item.date || item.episode || item.releaseDate || item.series?.title || '';

  card.innerHTML = `
    <img class="card-thumb" src="${thumb}" alt="${escapeHtml(item.title)}" loading="lazy" />
    <div class="card-body">
      <h3 class="card-title">${escapeHtml(item.title)}</h3>
      <div class="card-meta">${escapeHtml(meta)}</div>
    </div>
  `;

  card.addEventListener('click', () => openDetail(item.url));
  return card;
}

function renderGridSection(title, items) {
  const wrap = document.createElement('div');
  const heading = document.createElement('h2');
  heading.className = 'section-title';
  heading.textContent = `${title} (${items.length})`;
  wrap.appendChild(heading);

  if (!items.length) {
    const empty = document.createElement('p');
    empty.textContent = 'Tidak ada data.';
    wrap.appendChild(empty);
    return wrap;
  }

  const grid = document.createElement('div');
  grid.className = 'grid';
  items.forEach((it) => grid.appendChild(renderCard(it)));
  wrap.appendChild(grid);
  return wrap;
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function renderPagination(currentPage, hasPrev, hasNext, onPageChange) {
  els.paginationBar.classList.remove('hidden');
  els.paginationBar.innerHTML = '';

  const prevBtn = document.createElement('button');
  prevBtn.className = 'btn-secondary';
  prevBtn.textContent = 'Sebelumnya';
  prevBtn.disabled = !hasPrev && currentPage <= 1;
  prevBtn.addEventListener('click', () => onPageChange(Math.max(1, currentPage - 1)));

  const info = document.createElement('span');
  info.textContent = `Halaman ${currentPage}`;

  const nextBtn = document.createElement('button');
  nextBtn.className = 'btn-secondary';
  nextBtn.textContent = 'Berikutnya';
  nextBtn.disabled = !hasNext;
  nextBtn.addEventListener('click', () => onPageChange(currentPage + 1));

  els.paginationBar.append(prevBtn, info, nextBtn);
}

function hidePagination() {
  els.paginationBar.classList.add('hidden');
  els.paginationBar.innerHTML = '';
}

function renderWatchPanel(detail) {
  state.currentDetail = detail;
  state.activeServerIdx = 0;
  saveHistory(detail);

  els.watchPanel.classList.remove('hidden');
  els.watchPanel.innerHTML = '';

  const header = document.createElement('div');
  header.className = 'watch-header';
  header.innerHTML = `
    <div>
      <h2>${escapeHtml(detail.title)}</h2>
      <div class="card-meta">${escapeHtml(detail.date || detail.status || '')} ${detail.views ? '• ' + escapeHtml(detail.views) : ''}</div>
    </div>
    <button type="button" class="btn-secondary" id="closeWatchBtn">Tutup</button>
  `;
  els.watchPanel.appendChild(header);
  document.getElementById('closeWatchBtn').addEventListener('click', () => {
    els.watchPanel.classList.add('hidden');
    els.watchPanel.innerHTML = '';
  });

  if (detail.type === 'episode') {
    const streams = detail.streams || [];
    const frameWrap = document.createElement('div');
    frameWrap.className = 'player-frame-wrap';
    els.watchPanel.appendChild(frameWrap);

    const serverBar = document.createElement('div');
    serverBar.className = 'server-bar';
    els.watchPanel.appendChild(serverBar);

    const externalLinkWrap = document.createElement('div');
    els.watchPanel.appendChild(externalLinkWrap);

    const selectServer = (idx) => {
      state.activeServerIdx = idx;
      const stream = streams[idx];
      serverBar.querySelectorAll('button').forEach((btn, i) => {
        btn.classList.toggle('active', i === idx);
      });

      if (stream?.url) {
        frameWrap.innerHTML = `<iframe src="${escapeHtml(stream.url)}" allowfullscreen referrerpolicy="no-referrer"></iframe>`;
        externalLinkWrap.innerHTML = `<a href="${escapeHtml(stream.url)}" target="_blank" rel="noopener noreferrer">Buka stream di tab baru</a>`;
      } else {
        frameWrap.innerHTML = `<div class="player-placeholder">Stream tidak tersedia untuk server ini.</div>`;
        externalLinkWrap.innerHTML = '';
      }
    };

    if (streams.length > 0) {
      streams.forEach((s, i) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-secondary server-btn';
        btn.textContent = s.server || `Server ${i + 1}`;
        btn.addEventListener('click', () => selectServer(i));
        serverBar.appendChild(btn);
      });
      selectServer(0);
    } else {
      frameWrap.innerHTML = `<div class="player-placeholder">Tidak ada embed player ditemukan pada episode ini.</div>`;
    }

    // Navigasi prev / next episode
    const navBar = document.createElement('div');
    navBar.className = 'ep-nav-bar';
    if (detail.series?.url) {
      const serBtn = document.createElement('button');
      serBtn.type = 'button';
      serBtn.className = 'btn-secondary';
      serBtn.textContent = `Seri: ${detail.series.title}`;
      serBtn.addEventListener('click', () => openDetail(detail.series.url));
      navBar.appendChild(serBtn);
    }
    if (detail.navigation?.prev?.url) {
      const prevBtn = document.createElement('button');
      prevBtn.type = 'button';
      prevBtn.className = 'btn-secondary';
      prevBtn.textContent = '← Episode Sebelumnya';
      prevBtn.addEventListener('click', () => openDetail(detail.navigation.prev.url));
      navBar.appendChild(prevBtn);
    }
    if (detail.navigation?.next?.url) {
      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.textContent = 'Episode Berikutnya →';
      nextBtn.addEventListener('click', () => openDetail(detail.navigation.next.url));
      navBar.appendChild(nextBtn);
    }
    els.watchPanel.appendChild(navBar);

    if (detail.synopsis) {
      const syn = document.createElement('p');
      syn.textContent = detail.synopsis;
      els.watchPanel.appendChild(syn);
    }

    if (detail.downloads?.length) {
      const dlTitle = document.createElement('h3');
      dlTitle.className = 'section-title';
      dlTitle.textContent = 'Link Download';
      els.watchPanel.appendChild(dlTitle);

      const dlList = document.createElement('div');
      dlList.className = 'download-list';
      detail.downloads.forEach((d) => {
        const box = document.createElement('div');
        box.className = 'download-item';
        const linksHtml = (d.links || [])
          .map((l) => `<a href="${escapeHtml(l.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(l.host)}</a>`)
          .join('');
        box.innerHTML = `<strong>${escapeHtml(d.name)}</strong>${linksHtml}`;
        dlList.appendChild(box);
      });
      els.watchPanel.appendChild(dlList);
    }
  } else {
    // Detail Seri
    if (detail.synopsis) {
      const syn = document.createElement('p');
      syn.textContent = detail.synopsis;
      els.watchPanel.appendChild(syn);
    }
    if (detail.episodes?.length) {
      els.watchPanel.appendChild(renderGridSection('Daftar Episode', detail.episodes));
    }
  }

  els.watchPanel.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

async function openDetail(url) {
  if (!url) return;
  setStatus('Memuat detail...');
  try {
    const data = await apiGet(`/api/detail?url=${encodeURIComponent(url)}`);
    setStatus('');
    renderWatchPanel(data);
  } catch (err) {
    setStatus(`Gagal memuat detail: ${err.message}`, true);
  }
}

async function loadView() {
  els.subFilterBar.classList.add('hidden');
  els.subFilterBar.innerHTML = '';
  els.contentArea.innerHTML = '';
  hidePagination();
  setStatus('Memuat data...');

  try {
    if (state.tab === 'home') {
      const data = await apiGet(`/api/home?page=${state.page}`);
      setStatus('');
      if (data.recommended?.length) {
        els.contentArea.appendChild(renderGridSection('Rekomendasi', data.recommended));
      }
      if (data.newHentai?.length) {
        els.contentArea.appendChild(renderGridSection('Seri Terbaru', data.newHentai));
      }
      if (data.latestEpisodes?.results?.length) {
        els.contentArea.appendChild(renderGridSection('Episode Terbaru', data.latestEpisodes.results));
        renderPagination(
          data.latestEpisodes.page || state.page,
          data.latestEpisodes.hasPrev,
          data.latestEpisodes.hasNext,
          (p) => {
            state.page = p;
            loadView();
          },
        );
      }
    } else if (state.tab === 'latest') {
      const data = await apiGet(`/api/latest?page=${state.page}`);
      setStatus('');
      els.contentArea.appendChild(renderGridSection('Rilis Terbaru', data.results || []));
      renderPagination(data.page || state.page, data.hasPrev, data.hasNext, (p) => {
        state.page = p;
        loadView();
      });
    } else if (state.tab === 'search') {
      const data = await apiGet(`/api/search?q=${encodeURIComponent(state.query)}&page=${state.page}`);
      setStatus('');
      els.contentArea.appendChild(renderGridSection(`Hasil Pencarian: "${state.query}"`, data.results || []));
      renderPagination(data.page || state.page, data.hasPrev, data.hasNext, (p) => {
        state.page = p;
        loadView();
      });
    } else if (state.tab === 'categories') {
      const cats = await apiGet('/api/categories');
      setStatus('');
      els.subFilterBar.classList.remove('hidden');
      cats.forEach((c, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-secondary chip';
        btn.textContent = c.name;
        btn.addEventListener('click', () => {
          state.slug = c.slug;
          state.page = 1;
          loadCategoryItems();
        });
        els.subFilterBar.appendChild(btn);
        if (idx === 0 && !state.slug) state.slug = c.slug;
      });
      await loadCategoryItems();
    } else if (state.tab === 'genres') {
      const gData = await apiGet('/api/genres');
      setStatus('');
      els.subFilterBar.classList.remove('hidden');
      (gData.genres || []).forEach((g, idx) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-secondary chip';
        btn.textContent = g.name;
        btn.addEventListener('click', () => {
          state.slug = g.slug;
          state.page = 1;
          loadGenreItems();
        });
        els.subFilterBar.appendChild(btn);
        if (idx === 0 && !state.slug) state.slug = g.slug;
      });
      await loadGenreItems();
    } else if (state.tab === 'hentai-list') {
      els.subFilterBar.classList.remove('hidden');
      ['', ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('')].forEach((ltr) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn-secondary chip';
        btn.textContent = ltr || 'ALL';
        btn.addEventListener('click', () => {
          state.letter = ltr;
          loadView();
        });
        els.subFilterBar.appendChild(btn);
      });
      const dir = await apiGet(`/api/directory/hentai-list?letter=${encodeURIComponent(state.letter)}`);
      setStatus('');
      els.contentArea.appendChild(renderGridSection(`Daftar A-Z (${state.letter || 'Semua'})`, dir.results || []));
    } else if (state.tab === 'schedule') {
      const sch = await apiGet('/api/schedule');
      setStatus('');
      els.contentArea.appendChild(renderGridSection('Jadwal Rilis', sch.schedule || []));
    } else if (state.tab === 'history') {
      setStatus('');
      els.contentArea.appendChild(renderGridSection('Riwayat Tonton', getHistory()));
    }
  } catch (err) {
    setStatus(`Gagal memuat data: ${err.message}`, true);
  }
}

async function loadCategoryItems() {
  if (!state.slug) return;
  setStatus(`Memuat kategori ${state.slug}...`);
  const data = await apiGet(`/api/category/${encodeURIComponent(state.slug)}?page=${state.page}`);
  setStatus('');
  els.contentArea.innerHTML = '';
  els.contentArea.appendChild(renderGridSection(`Kategori: ${state.slug}`, data.results || []));
  renderPagination(data.page || state.page, data.hasPrev, data.hasNext, (p) => {
    state.page = p;
    loadCategoryItems();
  });
}

async function loadGenreItems() {
  if (!state.slug) return;
  setStatus(`Memuat genre ${state.slug}...`);
  const data = await apiGet(`/api/genre/${encodeURIComponent(state.slug)}?page=${state.page}`);
  setStatus('');
  els.contentArea.innerHTML = '';
  els.contentArea.appendChild(renderGridSection(`Genre: ${state.slug}`, data.results || []));
  renderPagination(data.page || state.page, data.hasPrev, data.hasNext, (p) => {
    state.page = p;
    loadGenreItems();
  });
}

els.navTabs.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-tab]');
  if (!btn) return;
  els.navTabs.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
  btn.classList.add('active');
  state.tab = btn.dataset.tab;
  state.page = 1;
  state.slug = '';
  state.letter = '';
  loadView();
});

els.searchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const q = els.searchInput.value.trim();
  if (!q) return;
  els.navTabs.querySelectorAll('button').forEach((b) => b.classList.remove('active'));
  state.tab = 'search';
  state.query = q;
  state.page = 1;
  loadView();
});

els.randomBtn.addEventListener('click', async () => {
  setStatus('Mengambil episode/seri acak...');
  try {
    const data = await apiGet('/api/random');
    setStatus('');
    renderWatchPanel(data);
  } catch (err) {
    setStatus(`Gagal mengambil acak: ${err.message}`, true);
  }
});

els.brandBtn.addEventListener('click', () => {
  state.tab = 'home';
  state.page = 1;
  els.navTabs.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b.dataset.tab === 'home'));
  loadView();
});

loadView();
