const KEY = 'rah180-custom';
let cfg = {};
try { cfg = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* defaults */ }
cfg = { name: '', terms: '', accent: '', accent2: '', zoom: 100, font: '', hidden: [], order: [], hideCards: [], sections: [], records: {}, ...cfg };
const save = () => localStorage.setItem(KEY, JSON.stringify(cfg));
const el = (tag, props = {}, ...kids) => { const node = Object.assign(document.createElement(tag), props); node.append(...kids); return node; };
const button = (text, onclick, cls = 'secondary-btn') => el('button', { type: 'button', textContent: text, onclick, className: cls });
const latin = text => String(text).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
const views = [...document.querySelectorAll('.sidebar [data-view]:not([data-view=settings])')].map(b => [b.dataset.view, b.querySelector('span').textContent]);
const ordered = () => [...views].sort((a, b) => (cfg.order.indexOf(a[0]) + 1 || 99) - (cfg.order.indexOf(b[0]) + 1 || 99));
const cards = new Map();

// Look
const root = document.documentElement;
if (cfg.accent) root.style.setProperty('--accent', cfg.accent);
if (cfg.accent2) root.style.setProperty('--accent-2', cfg.accent2);
if (cfg.font) document.body.style.fontFamily = root.style.fontFamily = cfg.font;
document.body.style.zoom = cfg.zoom / 100;

// Menus
for (const selector of ['.sidebar', '.mobile-nav']) {
  for (const [view] of ordered()) {
    const item = document.querySelector(`${selector} [data-view="${view}"]`);
    if (!item) continue;
    item.parentElement.append(item);
    if (cfg.hidden.includes(view)) item.style.display = 'none';
  }
}
const mobile = [...document.querySelectorAll('.mobile-nav [data-view]')];
if (cfg.hidden.length) document.querySelector('.mobile-nav').style.gridTemplateColumns = `repeat(${mobile.filter(i => i.style.display !== 'none').length || 1}, 1fr)`;

function dialog(title) {
  const box = el('dialog', { className: 'modal' });
  box.dataset.mine = '';
  box.style.cssText = 'width:min(94vw,480px);max-height:85vh;overflow:auto;padding:18px';
  box.append(el('h3', { textContent: title }), button('بستن', () => box.close()));
  box.addEventListener('close', () => box.remove());
  document.body.append(box);
  box.showModal();
  return box;
}

// Custom sections
function openSection(section) {
  const box = dialog(section.name);
  const inputs = section.fields.map(field => el('input', { placeholder: field }));
  const list = el('div');
  const draw = () => list.replaceChildren(...(cfg.records[section.id] || []).map((row, i) => el('p', {},
    section.fields.map((f, n) => `${f}: ${row[n] || '—'}`).join(' | ') + ' ',
    button('حذف', () => { if (confirm('حذف شود؟')) { cfg.records[section.id].splice(i, 1); save(); draw(); refresh(); } }))));
  box.append(...inputs, button('افزودن', () => {
    if (!inputs.some(i => i.value.trim())) return;
    (cfg.records[section.id] ||= []).push(inputs.map(i => i.value.trim()));
    inputs.forEach(i => { i.value = ''; });
    save(); draw(); refresh();
  }, 'primary-btn'), list);
  draw();
}

// Home cards
const stage = document.querySelector('#view-root');
function applyHome() {
  const grid = stage.querySelector('.dashboard-grid');
  if (!grid) return;
  [...grid.children].forEach((column, c) => [...column.children].forEach((card, i) => {
    if (card.id === 'my-panel') return;
    const key = `${c}-${i}`;
    cards.set(key, card.querySelector('h2,h3')?.textContent || 'آمار امروز');
    if (cfg.hideCards.includes(key)) card.style.display = 'none';
  }));
  if (!cfg.sections.length || stage.querySelector('#my-panel')) return;
  const panel = el('section', { id: 'my-panel', className: 'panel' }, el('h3', { textContent: 'بخش‌های من' }));
  panel.style.padding = '16px';
  for (const section of cfg.sections) {
    const rows = cfg.records[section.id] || [];
    const sums = section.fields.map((f, n) => {
      const values = rows.map(r => latin(r[n] || '')).filter(Boolean);
      return values.length && values.every(v => Number.isFinite(+v)) ? ` · جمع ${f}: ${values.reduce((a, v) => a + +v, 0).toLocaleString('fa-IR')}` : '';
    }).join('');
    panel.append(button(`${section.name}: ${rows.length.toLocaleString('fa-IR')} مورد${sums}`, () => openSection(section)));
  }
  grid.firstElementChild.prepend(panel);
}
function refresh() { stage.querySelector('#my-panel')?.remove(); applyHome(); }
new MutationObserver(applyHome).observe(stage, { childList: true });
applyHome();

// Phone icon and name: builds files to upload to the repository
function download(name, blob) {
  const link = el('a', { href: URL.createObjectURL(blob), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
async function buildAppFiles(name, file) {
  const manifest = await (await fetch('./manifest.webmanifest')).json();
  if (name) manifest.name = manifest.short_name = name;
  if (file) {
    const image = await createImageBitmap(file);
    const side = Math.min(image.width, image.height);
    for (const size of [192, 512]) {
      const canvas = el('canvas', { width: size, height: size });
      canvas.getContext('2d').drawImage(image, (image.width - side) / 2, (image.height - side) / 2, side, side, 0, 0, size, size);
      canvas.toBlob(blob => download(`icon-${size}.png`, blob));
    }
    manifest.icons = manifest.icons.filter(i => i.src !== 'icon.svg');
  }
  download('manifest.webmanifest', new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/octet-stream' }));
}

// Management panel
function openPanel() {
  const box = dialog('مدیریت برنامه');
  const group = (title, ...kids) => el('details', {}, el('summary', { textContent: title }), ...kids);
  const field = (label, input) => el('label', { style: 'display:block;margin:8px 0' }, label + ' ', input);
  const check = (label, checked) => { const input = el('input', { type: 'checkbox', checked }); return [field(label, input), input]; };

  const accent = el('input', { type: 'color', value: cfg.accent || '#9c8cff' });
  const accent2 = el('input', { type: 'color', value: cfg.accent2 || '#72dfd0' });
  const zoom = el('input', { type: 'range', min: 85, max: 125, step: 5, value: cfg.zoom });
  const font = el('select', {}, ...[['', 'پیش‌فرض'], ['Tahoma', 'تاهوما'], ['serif', 'نسخ'], ['monospace', 'ماشین‌تحریر']].map(([value, textContent]) => el('option', { value, textContent })));
  font.value = cfg.font;

  const menu = el('div');
  let order = ordered().map(v => v[0]);
  const hidden = new Set(cfg.hidden);
  const drawMenu = () => menu.replaceChildren(...order.map((view, i) => {
    const [row, input] = check(views.find(v => v[0] === view)[1], !hidden.has(view));
    input.onchange = () => { input.checked ? hidden.delete(view) : hidden.add(view); };
    if (view === 'dashboard') input.disabled = true;
    if (i) row.append(button('▲', () => { [order[i - 1], order[i]] = [order[i], order[i - 1]]; drawMenu(); }));
    return row;
  }));
  drawMenu();

  const cardChecks = [...cards].map(([key, label]) => [key, ...check(label, !cfg.hideCards.includes(key))]);
  const sections = el('textarea', { rows: 5, style: 'width:100%', placeholder: 'کتاب‌ها: نام، صفحه، نمره', value: cfg.sections.map(s => `${s.name}: ${s.fields.join('، ')}`).join('\n') });
  const name = el('input', { value: cfg.name });
  const terms = el('textarea', { rows: 5, style: 'width:100%', placeholder: 'درس‌ها = پروژه‌ها', value: cfg.terms });
  const icon = el('input', { type: 'file', accept: 'image/*' });
  const restore = el('input', { type: 'file', accept: '.json', onchange: async () => {
    try {
      const data = JSON.parse(await restore.files[0].text());
      if (!Array.isArray(data.sections)) throw new Error('bad file');
      if (confirm('تنظیمات و داده‌های مدیریت جایگزین شود؟')) { cfg = data; save(); location.reload(); }
    } catch { alert('فایل معتبر نیست'); }
  } });

  const apply = () => {
    const next = sections.value.split('\n').map(line => {
      const [title, rest = ''] = line.split(/:(.*)/s);
      const fields = rest.split(/[،,]/).map(f => f.trim()).filter(Boolean);
      const old = cfg.sections.find(s => s.name === title.trim());
      return { id: old?.id || crypto.randomUUID(), name: title.trim(), fields: fields.length ? fields : ['عنوان'] };
    }).filter(s => s.name);
    Object.assign(cfg, {
      name: name.value.trim(), terms: terms.value, zoom: +zoom.value, font: font.value,
      accent: accent.value, accent2: accent2.value, order, hidden: [...hidden], sections: next,
      hideCards: cardChecks.length ? cardChecks.filter(c => !c[2].checked).map(c => c[0]) : cfg.hideCards,
    });
    save();
    location.reload();
  };

  box.append(
    group('🎨 رنگ، فونت و ظاهر', field('رنگ اصلی', accent), field('رنگ دوم', accent2), field('اندازه', zoom), field('فونت', font)),
    group('📋 منوها', menu),
    group('📊 کارت‌های خانه', ...(cardChecks.length ? cardChecks.map(c => c[1]) : [el('p', { textContent: 'اول یک بار صفحه‌ی خانه را باز کن.' })])),
    group('🧩 بخش‌های دلخواه', el('p', { textContent: 'هر خط: اسم بخش: فیلد، فیلد' }), sections),
    group('✏️ اسم و عبارت‌ها', field('اسم برنامه', name), el('p', { textContent: 'هر خط: قدیم = جدید' }), terms),
    group('📱 آیکون و اسم روی گوشی', field('عکس آیکون', icon), button('ساخت فایل‌ها', () => buildAppFiles(name.value.trim(), icon.files[0]).catch(() => alert('ساخته نشد؛ عکس دیگری امتحان کن')))),
    group('💾 بکاپ مدیریت', button('دانلود بکاپ', () => download('management-backup.json', new Blob([JSON.stringify(cfg)], { type: 'application/json' }))), field('بازیابی', restore)),
    button('ذخیره و اعمال', apply, 'primary-btn'),
    button('برگشت ظاهر به حالت اول', () => {
      if (!confirm('ظاهر، منوها و عبارت‌ها برگردد؟ بخش‌ها و داده‌هایشان می‌ماند.')) return;
      const { sections: keptSections, records } = cfg;
      cfg = { sections: keptSections, records }; save(); location.reload();
    }),
  );
}
const open = button('', openPanel, 'nav-item');
open.innerHTML = '<svg><use href="#i-settings"/></svg><span>مدیریت برنامه</span>';
document.querySelector('.sidebar-bottom').prepend(open);
for (const section of cfg.sections) {
  const item = button(section.name, () => openSection(section), 'nav-item');
  document.querySelector('.sidebar-bottom').prepend(item);
}

// Text replacement (display only)
const pairs = new Map();
for (const line of cfg.terms.split('\n')) {
  const [from, ...rest] = line.split('=');
  if (from.trim() && rest.length) pairs.set(from.trim(), rest.join('=').trim());
}
if (cfg.name) pairs.set('راه ۱۸۰', cfg.name);
if (pairs.size) {
  const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp([...pairs.keys()].sort((a, b) => b.length - a.length).map(escape).join('|'), 'g');
  const swap = text => text.replace(pattern, match => pairs.get(match));
  const fix = node => {
    if (node.nodeType === 3) {
      if (node.parentElement?.closest('[data-mine],script,style,textarea')) return;
      const next = swap(node.data);
      if (next !== node.data) node.data = next;
    } else if (node.nodeType === 1 && !('mine' in node.dataset)) {
      for (const attr of ['placeholder', 'title', 'aria-label']) {
        if (node.hasAttribute(attr)) node.setAttribute(attr, swap(node.getAttribute(attr)));
      }
      node.childNodes.forEach(fix);
    }
  };
  fix(document.body);
  document.title = swap(document.title);
  const observer = new MutationObserver(records => {
    for (const record of records) {
      if (record.type === 'characterData') fix(record.target);
      else record.addedNodes.forEach(fix);
    }
    observer.takeRecords();
  });
  observer.observe(document.body, { subtree: true, childList: true, characterData: true });
}
