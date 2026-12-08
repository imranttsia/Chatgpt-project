import '@fontsource-variable/manrope/wght.css';
import '@fontsource-variable/fraunces/wght.css';
import './style.css';
import { receiptStorage } from './storage.js';

const iconAssets = import.meta.glob('/node_modules/lucide/icons/{receipt,receipt-text,layout-grid,tags,shield-check,chevron-right,plus,calendar-days,upload,wallet,layers,download,search,list-filter,arrow-down,arrow-up,arrow-right,x,shopping-basket,coffee,house,pill,car,shopping-bag,ellipsis,folder-open}.svg', {
  eager: true, query: '?raw', import: 'default',
});
const icon = name => iconAssets[`/node_modules/lucide/icons/${name}.svg`] || '';
document.querySelectorAll('[data-icon]').forEach(element => {
  element.innerHTML = icon(element.dataset.icon);
  if (element.tagName === 'SPAN' || element.tagName === 'DIV') element.setAttribute('aria-hidden', 'true');
});

const categories = {
  Groceries: ['shopping-basket', 'crimson'],
  Dining: ['coffee', 'peach'],
  Household: ['house', 'lilac'],
  Health: ['pill', 'rose'],
  Transport: ['car', 'blue'],
  Shopping: ['shopping-bag', 'sand'],
  Other: ['ellipsis', 'neutral'],
};
const currencies = ['USD', 'PKR', 'EUR', 'GBP', 'CAD', 'AUD', 'INR', 'AED', 'SAR'];
const currencyFormats = new Map(currencies.map(currency => [
  currency,
  new Intl.NumberFormat('en-US', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }),
]));
const pages = {
  overview: ['Overview', 'A clear view of what you’ve spent and what you’ve saved.'],
  receipts: ['All receipts', 'Browse, search, and manage your receipts.'],
  categories: ['Categories', 'Browse your receipts by the kind of purchase.'],
};
const $ = id => document.getElementById(id);
const fields = $('receipt-form').elements;
const receiptDialog = $('receipt-dialog');
const dateFormat = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const maxFileSize = 20 * 1024 * 1024;
const broadcast = typeof BroadcastChannel === 'function' ? new BroadcastChannel('receipt-stash-updates') : null;

let storage;
let receipts = [];
let hideDemo = false;
let view = 'overview';
let newestFirst = true;
let matching = [];
let editing = null;
let attachment = null;
let attachmentUrl;
let busy = false;
let toastTimer;

function dateKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

function money(cents, currency) {
  return currencyFormats.get(currency).format(cents / 100);
}

const today = dateKey(new Date());
const samples = [
  ['Whole Foods Market', 'Groceries', 12648],
  ['Blue Bottle Coffee', 'Dining', 1875],
  ['Target', 'Household', 7142],
  ['Trader Joe’s', 'Groceries', 8624],
  ['CVS Pharmacy', 'Health', 2299],
  ['Costco', 'Groceries', 15450],
  ['The Home Depot', 'Household', 6495],
  ['Sweetgreen', 'Dining', 2640],
].map(([merchant, category, cents], index) => {
  const date = new Date();
  date.setDate(Math.max(1, date.getDate() - index));
  return { merchant, category, cents, date: dateKey(date), currency: 'USD', id: `sample-${index}`, sample: true };
});

function addOptions(select, values) {
  values.forEach(value => select.add(new Option(value)));
}

$('today').querySelector('time').dateTime = today;
$('today').querySelector('time').textContent = dateFormat.format(new Date());
addOptions(fields.category, Object.keys(categories));
addOptions(fields.currency, currencies);
$('category-filter').add(new Option('All categories', ''));
addOptions($('category-filter'), Object.keys(categories));

function entries() {
  return hideDemo || receipts.length ? receipts : samples;
}

function totals(items) {
  const sums = new Map();
  for (const { currency, cents } of items) sums.set(currency, (sums.get(currency) || 0) + cents);
  return [...sums].map(([currency, cents]) => money(cents, currency));
}

function writeStats(list) {
  const currentMonth = dateKey(new Date()).slice(0, 7);
  const monthly = totals(list.filter(receipt => receipt.date.startsWith(currentMonth)));
  $('monthly-total').replaceChildren(...(monthly.length ? monthly : ['$0.00']).map(value => {
    const line = document.createElement('span');
    line.textContent = value;
    return line;
  }));
  $('receipt-count').textContent = list.length;
  $('category-count').textContent = new Set(list.map(receipt => receipt.category)).size;
}

function makeRow(receipt) {
  const [name, color] = categories[receipt.category];
  const row = document.createElement('tr');
  row.innerHTML = `
    <td><div class="merchant"><span class="merchant-icon ${color}" aria-hidden="true">${icon(name)}</span><div><button class="merchant-link" type="button"></button><small></small></div></div></td>
    <td class="table-date"></td>
    <td class="table-category"><span class="category-pill ${color}"></span></td>
    <td class="table-amount"></td>
    <td class="row-action"><button class="icon-button" type="button">${icon('chevron-right')}</button></td>`;
  const merchant = row.querySelector('.merchant-link');
  merchant.textContent = receipt.merchant;
  merchant.onclick = () => openReceipt(receipt);
  const details = [dateFormat.format(new Date(`${receipt.date}T12:00:00`)), receipt.category];
  const sublabel = row.querySelector('small');
  sublabel.textContent = details.join(' · ');
  row.querySelector('.table-date').textContent = details[0];
  row.querySelector('.category-pill').textContent = details[1];
  row.querySelector('.table-amount').textContent = money(receipt.cents, receipt.currency);
  const action = row.querySelector('.row-action button');
  action.setAttribute('aria-label', `View ${receipt.merchant} receipt`);
  action.onclick = () => openReceipt(receipt);
  return row;
}

function renderCategories(list) {
  $('category-grid').replaceChildren(...Object.entries(categories).map(([category, [name, color]]) => {
    const group = list.filter(item => item.category === category);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'category-card';
    button.innerHTML = `<span class="stat-icon ${color}" aria-hidden="true">${icon(name)}</span><strong></strong><span class="category-detail"></span>`;
    button.querySelector('strong').textContent = category;
    button.querySelector('.category-detail').textContent = [
      group.length === 1 ? '1 receipt' : `${group.length} receipts`,
      ...totals(group),
    ].join(' · ');
    button.onclick = () => navigate('receipts', category);
    return button;
  }));
}

function render() {
  const list = entries();
  const query = $('search').value.trim().toLocaleLowerCase();
  const filter = $('category-filter').value;
  matching = list.filter(receipt => {
    const searchable = [receipt.merchant, receipt.category, receipt.notes, receipt.attachment?.name]
      .join(' ').toLocaleLowerCase();
    return (!filter || receipt.category === filter) && searchable.includes(query);
  }).sort((a, b) => newestFirst ? b.date.localeCompare(a.date) : a.date.localeCompare(b.date));
  const visible = view === 'overview' && !query && !filter ? matching.slice(0, 5) : matching;

  const showingSamples = list === samples && Boolean(storage);
  const sampleNotice = view === 'categories' ? 'Showing sample categories.' : 'Showing sample receipts. Add a receipt to start your own collection.';
  $('demo-notice').querySelector('span').textContent = sampleNotice;
  $('sample-badge').hidden = !showingSamples || view !== 'overview';
  $('demo-notice').hidden = !showingSamples;
  if (view === 'categories') {
    $('category-content').prepend($('demo-notice'));
  } else {
    $('receipt-content').insertBefore($('demo-notice'), $('receipt-content').querySelector('.table-wrap'));
  }

  writeStats(list);
  if (view === 'categories') renderCategories(list);

  $('receipt-rows').replaceChildren(...visible.map(makeRow));
  $('empty').hidden = visible.length > 0;
  $('empty').replaceChildren();
  if (!visible.length) {
    const title = document.createElement('strong');
    title.textContent = query || filter ? 'No matching receipts' : 'No receipts yet';
    const description = document.createElement('p');
    description.textContent = query || filter ? 'Try another search or category.' : 'Add a receipt to start building your collection.';
    $('empty').innerHTML = icon('folder-open');
    $('empty').append(title, description);
  }

  $('results').textContent = matching.length > visible.length
    ? `Showing ${visible.length} of ${matching.length} receipts`
    : `${matching.length} ${matching.length === 1 ? 'receipt' : 'receipts'}`;
  $('view-all').hidden = view !== 'overview' || matching.length <= visible.length;
  $('export').disabled = !matching.some(receipt => !receipt.sample);
  const sort = $('date-sort');
  sort.querySelector('span').innerHTML = icon(newestFirst ? 'arrow-down' : 'arrow-up');
  sort.closest('th').setAttribute('aria-sort', newestFirst ? 'descending' : 'ascending');
  sort.setAttribute('aria-label', `Sort by date, ${newestFirst ? 'oldest' : 'newest'} first`);
}

function navigate(target, category = '') {
  view = target;
  $('search').value = '';
  $('category-filter').value = category;
  const [title, description] = pages[view];
  $('page-title').textContent = title;
  $('page-description').textContent = description;
  $('breadcrumb').textContent = title;
  $('overview-content').hidden = view !== 'overview';
  $('category-content').hidden = view !== 'categories';
  $('receipt-content').hidden = view === 'categories';
  $('section-title').textContent = view === 'overview' ? 'Recent receipts' : 'Receipt library';
  $('section-description').textContent = view === 'overview' ? 'Find and manage your saved receipts.' : 'Search purchases by merchant, notes, or category.';
  document.querySelectorAll('.nav-link').forEach(link => {
    if (link.dataset.view === view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  if (storage) render();
}

function notify(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 4500);
}

function fileError(file) {
  const supported = /^(image\/(jpeg|png|webp|gif|avif|hei[cf])|application\/pdf)$/i;
  const extension = /\.(jpe?g|png|webp|gif|avif|hei[cf]|pdf)$/i;
  if (!file.size) return 'Choose a file that is not empty.';
  if (file.size > maxFileSize) return 'Choose an image or PDF smaller than 20 MB.';
  if (!supported.test(file.type) && !(file.type === '' && extension.test(file.name))) return 'Choose an image or PDF.';
  return '';
}

function showAttachment(file) {
  if (attachmentUrl) URL.revokeObjectURL(attachmentUrl);
  attachment = file;
  attachmentUrl = file ? URL.createObjectURL(file) : null;
  $('attachment-actions').hidden = !file;
  const preview = $('attachment-preview');
  preview.hidden = true;
  preview.removeAttribute('src');
  $('open-attachment').hidden = !file || !file.type;
  $('download-attachment').hidden = !file;
  if (file) {
    $('open-attachment').href = attachmentUrl;
    $('download-attachment').href = attachmentUrl;
    $('download-attachment').download = file.name;
    $('file-help').textContent = file.name;
    if (/^image\/(jpeg|png|webp|gif|avif)$/.test(file.type)) preview.src = attachmentUrl;
  } else {
    $('open-attachment').removeAttribute('href');
    $('download-attachment').removeAttribute('href');
    $('file-help').textContent = 'Optional · image or PDF up to 20 MB';
  }
}

function showError(message = '') {
  $('form-error').textContent = message;
  $('form-error').hidden = !message;
}

function openReceipt(receipt = null) {
  if (!storage) return;
  editing = receipt;
  const sample = Boolean(receipt?.sample);
  $('receipt-form').reset();
  for (const key of ['merchant', 'category', 'date', 'amount', 'currency', 'notes', 'attachment']) {
    fields[key].disabled = sample;
  }
  fields.merchant.value = receipt?.merchant || '';
  fields.category.value = receipt?.category || 'Groceries';
  fields.date.value = receipt?.date || dateKey(new Date());
  fields.amount.value = receipt ? (receipt.cents / 100).toFixed(2) : '';
  fields.currency.value = receipt?.currency || receipts.at(-1)?.currency || 'USD';
  fields.notes.value = receipt?.notes || '';
  $('dialog-title').textContent = sample ? 'Sample receipt' : receipt ? 'Edit receipt' : 'Add receipt';
  $('dialog-description').textContent = sample ? 'An example purchase.' : 'Save the details of your purchase.';
  $('save-receipt').hidden = sample;
  $('delete-receipt').hidden = !receipt || sample;
  $('cancel-dialog').textContent = sample ? 'Close' : 'Cancel';
  $('receipt-form').querySelector('.file-field').hidden = sample;
  showAttachment(receipt?.attachment || null);
  showError();
  receiptDialog.showModal();
}

function setBusy(value) {
  busy = value;
  for (const id of ['save-receipt', 'delete-receipt', 'close-dialog', 'cancel-dialog']) $(id).disabled = value;
  $('save-receipt').textContent = value ? 'Saving…' : 'Save receipt';
}

async function refresh() {
  ({ receipts, hideDemo } = await storage.read());
  render();
}

async function saveReceipt(event) {
  event.preventDefault();
  if (busy || editing?.sample) return;
  const merchant = fields.merchant.value.trim();
  const cents = Math.round(fields.amount.valueAsNumber * 100);
  if (!merchant) {
    showError('Enter a merchant name.');
    fields.merchant.focus();
    return;
  }
  if (!Number.isSafeInteger(cents) || cents < 0) return;
  const id = editing?.id || Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  const receipt = {
    id,
    merchant, cents, category: fields.category.value, date: fields.date.value,
    currency: fields.currency.value, notes: fields.notes.value.trim(), attachment,
  };
  setBusy(true);
  try {
    await storage.save(receipt);
  } catch {
    showError('The receipt could not be saved. Check your browser storage or try a smaller file.');
    setBusy(false);
    return;
  }
  const updated = Boolean(editing);
  receipts = [...receipts.filter(item => item.id !== receipt.id), receipt];
  hideDemo = true;
  if (!updated && view !== 'categories') {
    $('search').value = '';
    $('category-filter').value = '';
    newestFirst = true;
  }
  setBusy(false);
  receiptDialog.close();
  render();
  broadcast?.postMessage('changed');
  notify(updated ? 'Receipt updated.' : 'Receipt saved.');
}

function downloadCsv() {
  const rows = matching.filter(receipt => !receipt.sample);
  if (!rows.length) return;
  const escape = value => {
    const text = String(value ?? '');
    const safe = /^[\s\uFEFF]*[=+\-@]|^[\t\r\n]/u.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const records = rows.map(r => [r.merchant, r.date, r.category, (r.cents / 100).toFixed(2), r.currency, r.notes, r.attachment?.name]);
  const header = ['Merchant', 'Date', 'Category', 'Amount', 'Currency', 'Notes', 'Attachment'];
  const content = [header, ...records].map(row => row.map(escape).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\ufeff', content], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `receipts-${dateKey(new Date())}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
  notify('Receipt details exported.');
}

document.querySelectorAll('[data-view]').forEach(button => button.onclick = () => {
  navigate(button.dataset.view);
  window.scrollTo(0, 0);
});
document.querySelectorAll('[data-add]').forEach(button => button.onclick = () => openReceipt());
$('search').oninput = () => { if (storage) render(); };
$('category-filter').onchange = () => { if (storage) render(); };
$('date-sort').onclick = () => {
  newestFirst = !newestFirst;
  if (storage) render();
};
$('export').onclick = downloadCsv;
$('dismiss-demo').onclick = async () => {
  try {
    await storage.hideDemo();
    hideDemo = true;
    render();
    broadcast?.postMessage('changed');
  } catch {
    notify('Your browser could not save this preference.');
  }
};

$('receipt-form').onsubmit = saveReceipt;
$('close-dialog').onclick = $('cancel-dialog').onclick = () => receiptDialog.close();
receiptDialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
receiptDialog.addEventListener('close', () => showAttachment(null));
$('attachment-preview').onload = () => { $('attachment-preview').hidden = false; };
$('attachment-preview').onerror = () => { $('attachment-preview').hidden = true; };
fields.attachment.onchange = () => {
  const file = fields.attachment.files[0];
  const error = file ? fileError(file) : '';
  showError(error);
  fields.attachment.setCustomValidity(error);
  if (error) {
    $('attachment-actions').hidden = false;
  } else if (file) {
    showAttachment(file);
  } else {
    $('attachment-actions').hidden = !attachment;
  }
};
$('remove-attachment').onclick = () => {
  fields.attachment.value = '';
  fields.attachment.setCustomValidity('');
  showAttachment(null);
  showError();
};
receiptDialog.addEventListener('close', () => fields.attachment.setCustomValidity(''));
$('delete-receipt').onclick = () => {
  $('delete-dialog').returnValue = 'cancel';
  $('delete-dialog').showModal();
};
$('delete-dialog').onclose = async () => {
  if ($('delete-dialog').returnValue !== 'delete' || !editing) return;
  const id = editing.id;
  setBusy(true);
  try {
    await storage.remove(id);
  } catch {
    showError('The receipt could not be deleted. Try again.');
    setBusy(false);
    return;
  }
  receipts = receipts.filter(receipt => receipt.id !== id);
  setBusy(false);
  receiptDialog.close();
  render();
  broadcast?.postMessage('changed');
  notify('Receipt deleted.');
};

navigate('overview');
try {
  storage = await receiptStorage();
  await refresh();
  document.querySelectorAll('[data-add]').forEach(button => { button.disabled = false; });
  if (broadcast) broadcast.onmessage = () => refresh().catch(() => notify('Could not refresh receipts from browser storage.'));
} catch {
  storage = null;
  $('results').textContent = 'Browser storage is unavailable. Enable site storage and reload.';
} finally {
  $('main').setAttribute('aria-busy', 'false');
}
