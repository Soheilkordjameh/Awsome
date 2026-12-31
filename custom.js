const KEY = 'rah180-custom';
let cfg = {};
try { cfg = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { /* defaults */ }

const pairs = new Map();
for (const line of (cfg.terms || '').split('\n')) {
  const [from, ...rest] = line.split('=');
  if (from.trim() && rest.length) pairs.set(from.trim(), rest.join('=').trim());
}
if (cfg.name) pairs.set('راه ۱۸۰', cfg.name);

const dialog = document.createElement('dialog');
dialog.className = 'modal';
dialog.innerHTML = `<form method="dialog" style="display:grid;gap:12px;padding:20px">
  <h3>شخصی‌سازی</h3>
  <label>اسم داخل برنامه<input name="appName" style="width:100%"></label>
  <label>تغییر عبارت‌ها (هر خط: قدیم = جدید)<textarea name="terms" rows="7" style="width:100%" placeholder="درس‌ها = پروژه‌ها"></textarea></label>
  <button class="primary-btn" value="save">ذخیره</button>
  <button class="secondary-btn" value="reset">برگشت به حالت اول</button>
  <button class="secondary-btn" value="cancel">بستن</button>
</form>`;
document.body.append(dialog);
const form = dialog.querySelector('form');

const open = document.createElement('button');
open.className = 'nav-item';
open.innerHTML = '<svg><use href="#i-edit"/></svg><span>شخصی‌سازی</span>';
open.onclick = () => {
  form.elements.appName.value = cfg.name || '';
  form.elements.terms.value = cfg.terms || '';
  dialog.returnValue = '';
  dialog.showModal();
};
document.querySelector('.sidebar-bottom').prepend(open);

dialog.addEventListener('close', () => {
  const action = dialog.returnValue;
  if (action !== 'save' && action !== 'reset') return;
  if (action === 'reset') localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, JSON.stringify({ name: form.elements.appName.value.trim(), terms: form.elements.terms.value }));
  location.reload();
});

if (pairs.size) {
  const escape = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp([...pairs.keys()].sort((a, b) => b.length - a.length).map(escape).join('|'), 'g');
  const swap = text => text.replace(pattern, match => pairs.get(match));
  const skip = el => el && (dialog.contains(el) || el.closest('script,style,textarea'));
  const fix = node => {
    if (node.nodeType === 3) {
      if (skip(node.parentElement)) return;
      const next = swap(node.data);
      if (next !== node.data) node.data = next;
    } else if (node.nodeType === 1 && !dialog.contains(node)) {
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
