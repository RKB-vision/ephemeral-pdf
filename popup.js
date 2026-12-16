import { buildPopupView } from './lib/popup-view.js';
import { normalizeState } from './lib/state.js';

const listElement = document.getElementById('pdf-list');
const summaryElement = document.getElementById('summary');
const emptyElement = document.getElementById('empty-state');
const errorElement = document.getElementById('error');

function showError(message) {
  errorElement.textContent = message;
  errorElement.hidden = !message;
}

function render(state) {
  const view = buildPopupView(state);
  const noun = view.count === 1 ? 'temporary file' : 'temporary files';

  summaryElement.textContent = view.count === 0 ? 'Nothing pending' : `${view.count} ${noun}`;
  emptyElement.textContent = view.emptyMessage ?? '';
  emptyElement.hidden = !view.emptyMessage;
  listElement.hidden = view.count === 0;
  listElement.replaceChildren(...view.items.map(createItem));
}

function createItem(item) {
  const listItem = document.createElement('li');
  listItem.className = 'pdf-item';

  const info = document.createElement('div');
  info.className = 'pdf-info';

  const name = document.createElement('div');
  name.className = 'pdf-name';
  name.textContent = item.filename;
  name.title = item.fullPath || item.filename;

  const meta = document.createElement('div');
  meta.className = 'pdf-meta';
  meta.textContent = item.statusLabel;

  info.append(name, meta);

  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'keep-button';
  button.textContent = 'Keep';
  button.setAttribute('aria-label', `Keep ${item.filename}`);
  button.addEventListener('click', () => keepDownload(item.downloadId, button));

  listItem.append(info, button);
  return listItem;
}

async function keepDownload(downloadId, button) {
  button.disabled = true;
  showError('');

  try {
    const response = await chrome.runtime.sendMessage({
      type: 'KEEP_DOWNLOAD',
      downloadId,
    });

    if (!response?.ok) {
      throw new Error(response?.error || 'Could not keep this file.');
    }

    render(normalizeState(response.state));
  } catch (error) {
    button.disabled = false;
    showError('Could not keep this file.');
  }
}

// `chrome.storage.session.onChanged` passes only the changes object; it does
// not include an area name like the global `chrome.storage.onChanged` does.
function handleStorageChange(changes) {
  if (!changes.ephemeralPdfState) {
    return;
  }

  render(normalizeState(changes.ephemeralPdfState.newValue));
}

async function load() {
  try {
    const response = await chrome.runtime.sendMessage({ type: 'GET_STATE' });

    if (!response?.ok) {
      throw new Error(response?.error || 'Could not load state.');
    }

    render(normalizeState(response.state));
  } catch (error) {
    summaryElement.textContent = 'Unable to load';
    emptyElement.hidden = true;
    listElement.hidden = true;
    showError('Could not connect to Ephemeral Files.');
  }
}

chrome.storage.session.onChanged.addListener(handleStorageChange);
load();
