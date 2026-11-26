const statusLine = document.getElementById('status-line');
const fileCount = document.getElementById('file-count');
const lastSync = document.getElementById('last-sync');
const errorBox = document.getElementById('error');
const syncButton = document.getElementById('sync');
const openButton = document.getElementById('open-figma');
const optionsButton = document.getElementById('options');
const filesSection = document.getElementById('files-section');
const filesList = document.getElementById('files-list');
const fileSearch = document.getElementById('file-search');
const activeCard = document.getElementById('active-figma');
const activeTitle = document.getElementById('active-title');
const activeOpen = document.getElementById('active-open');

let cachedStatus = { frontendBase: 'https://buildrshq.dev', files: [], activeFigma: null };

function formatLastSync(value) {
  if (!value) return 'Never';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Never';
  const minutes = Math.round((Date.now() - date.getTime()) / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h ago`;
  return date.toLocaleDateString();
}

function send(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (response) => {
      void chrome.runtime.lastError;
      resolve(response || {});
    });
  });
}

function openBuildrsDesign(fileKey, nodeId = null) {
  const base = String(cachedStatus.frontendBase || 'https://buildrshq.dev').replace(/\/+$/, '');
  const params = new URLSearchParams({ file: fileKey });
  if (nodeId) params.set('node', nodeId);
  chrome.tabs.create({ url: `${base}/figma?${params.toString()}` });
}

function openExternalFigma(fileKey) {
  chrome.tabs.create({ url: `https://www.figma.com/design/${encodeURIComponent(fileKey)}` });
}

function renderFilesList() {
  const files = Array.isArray(cachedStatus.files) ? cachedStatus.files : [];
  if (!files.length) {
    filesSection.hidden = true;
    filesList.innerHTML = '';
    return;
  }

  filesSection.hidden = false;
  const q = String(fileSearch.value || '').trim().toLowerCase();
  const visible = files.filter((file) => !q || String(file.name || '').toLowerCase().includes(q));
  filesList.innerHTML = '';

  if (!visible.length) {
    const empty = document.createElement('p');
    empty.className = 'files-empty';
    empty.textContent = `No designs matching "${fileSearch.value.trim()}".`;
    filesList.appendChild(empty);
    return;
  }

  for (const file of visible.slice(0, 60)) {
    const row = document.createElement('div');
    row.className = 'file-row';

    if (file.thumbnail_url) {
      const thumb = document.createElement('img');
      thumb.className = 'file-thumb';
      thumb.src = file.thumbnail_url;
      thumb.alt = '';
      thumb.loading = 'lazy';
      row.appendChild(thumb);
    } else {
      const placeholder = document.createElement('span');
      placeholder.className = 'file-thumb';
      placeholder.textContent = 'FIG';
      row.appendChild(placeholder);
    }

    const meta = document.createElement('div');
    meta.className = 'file-meta';

    const name = document.createElement('span');
    name.className = 'file-name';
    name.textContent = file.name || 'Untitled file';
    name.title = file.name || file.key;
    meta.appendChild(name);

    if (file.last_modified) {
      const date = document.createElement('span');
      date.className = 'file-date';
      const parsed = new Date(file.last_modified);
      date.textContent = Number.isNaN(parsed.getTime()) ? '' : `Edited ${parsed.toLocaleDateString()}`;
      meta.appendChild(date);
    }
    row.appendChild(meta);

    const actions = document.createElement('div');
    actions.className = 'file-actions';

    const framesBtn = document.createElement('button');
    framesBtn.type = 'button';
    framesBtn.className = 'file-btn is-accent';
    framesBtn.textContent = 'Frames';
    framesBtn.title = 'Open frame browser & codegen in Buildrs';
    framesBtn.addEventListener('click', () => openBuildrsDesign(file.key));
    actions.appendChild(framesBtn);

    const figmaBtn = document.createElement('button');
    figmaBtn.type = 'button';
    figmaBtn.className = 'file-btn';
    figmaBtn.textContent = '↗';
    figmaBtn.title = 'Open design in Figma';
    figmaBtn.addEventListener('click', () => openExternalFigma(file.key));
    actions.appendChild(figmaBtn);

    row.appendChild(actions);
    filesList.appendChild(row);
  }
}

async function render() {
  const status = await send({ type: 'STATUS' });
  cachedStatus = status || cachedStatus;
  const linked = Boolean(status.linked);
  statusLine.textContent = linked ? 'Buildrs account linked' : 'Not linked — sign in to Buildrs';
  fileCount.textContent = String(status.fileCount || (status.files ? status.files.length : 0) || 0);
  lastSync.textContent = formatLastSync(status.helperSyncedAt);

  if (status.activeFigma?.fileKey) {
    activeTitle.textContent = status.activeFigma.title || status.activeFigma.fileKey;
    activeCard.hidden = false;
  } else {
    activeCard.hidden = true;
  }

  if (status.lastSyncError) {
    errorBox.textContent = status.lastSyncError;
    errorBox.hidden = false;
  } else {
    errorBox.hidden = true;
  }

  renderFilesList();
}

activeOpen.addEventListener('click', () => {
  if (cachedStatus.activeFigma?.fileKey) {
    openBuildrsDesign(cachedStatus.activeFigma.fileKey, cachedStatus.activeFigma.nodeId);
  }
});

fileSearch.addEventListener('input', renderFilesList);

syncButton.addEventListener('click', async () => {
  syncButton.disabled = true;
  syncButton.textContent = 'Syncing…';
  errorBox.hidden = true;

  const result = await send({ type: 'FIGMA_SYNC' });
  syncButton.disabled = false;
  syncButton.textContent = 'Sync now';

  if (!result.ok) {
    errorBox.textContent = result.error || 'Sync failed. Open figma.com and try again.';
    errorBox.hidden = false;
  }
  await render();
});

openButton.addEventListener('click', async () => {
  const status = await send({ type: 'STATUS' });
  const base = String(status.frontendBase || cachedStatus.frontendBase || 'https://buildrshq.dev').replace(/\/+$/, '');
  chrome.tabs.create({ url: `${base}/figma` });
});

optionsButton.addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});

render();
