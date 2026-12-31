import {
  APP_VERSION, STORAGE_KEY, uid, clamp, localDateKey, parseDateKey, addDays,
  startOfWeek, startOfMonth, startOfPersianMonth, daysInPersianMonth, persianDateParts, daysInRange, dateLabel, dayName, toMinutes,
  fromMinutes, timeLabel, minutesLabel, generatePlan, getSessionSeconds,
  getStudyStats, getStreak, sanitizeImportedState
} from './core.mjs';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const root = $('#view-root');
const modal = $('#modal');
const toastRegion = $('#toast-region');

const DEFAULTS = {
  version: APP_VERSION,
  profile: { name: 'برنامه‌ریز من' },
  preferences: {
    theme: 'dark', accent: 'violet', dailyGoalMin: 180,
    dayStart: '07:00', dayEnd: '22:00', highEnergyStart: '08:00', highEnergyEnd: '12:00', maxPlanMin: 360,
    focusMin: 50, breakMin: 10, bufferPercent: 20,
    activeDays: [0, 1, 2, 3, 4, 5, 6], weekStart: 6
  },
  tasks: [], subjects: [], sessions: [], goals: [], habits: [],
  habitLogs: [], notes: [], reviews: [], checkins: [], timer: null,
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString()
};

function deepClone(value) { return JSON.parse(JSON.stringify(value)); }
function esc(value = '') {
  return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
function fa(value) { return Number(value || 0).toLocaleString('fa-IR'); }
function fmtDate(key, options = { day: 'numeric', month: 'long' }) { return dateLabel(key, options); }
function today() { return localDateKey(new Date()); }
function findSubject(id) { return state.subjects.find(subject => subject.id === id); }
function subjectColor(subject) { return subject?.color || '#9b8cff'; }
function subjectEmoji(subject) { return subject?.emoji || '📘'; }
function icon(name) { return `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`; }
function setText(selector, text) { const el = $(selector); if (el) el.textContent = text; }

function freshState() { return deepClone(DEFAULTS); }
function loadState() {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    if (!parsed || typeof parsed !== 'object') return freshState();
    const base = freshState();
    const merged = {
      ...base, ...parsed,
      profile: { ...base.profile, ...(parsed.profile || {}) },
      preferences: { ...base.preferences, ...(parsed.preferences || {}) },
    };
    for (const key of ['tasks', 'subjects', 'sessions', 'goals', 'habits', 'habitLogs', 'notes', 'reviews', 'checkins']) {
      merged[key] = Array.isArray(parsed[key]) ? parsed[key] : [];
    }
    merged.preferences.activeDays = Array.isArray(merged.preferences.activeDays) ? merged.preferences.activeDays : base.preferences.activeDays;
    if (merged.timer && !['running', 'paused'].includes(merged.timer.status)) merged.timer = null;
    return merged;
  } catch (error) {
    console.warn('Local data could not be loaded:', error);
    return freshState();
  }
}

let state = loadState();
let currentView = 'dashboard';
let plannerMode = 'week';
let plannerDate = today();
let settingsTab = 'general';
let pendingInstallPrompt = null;
let ticking = false;
let lastTimerPersist = 0;

function persist() {
  state.updatedAt = new Date().toISOString();
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); }
  catch (error) { toast('فضای ذخیره‌سازی دستگاه پر شده است؛ از اطلاعاتت نسخهٔ پشتیبان بگیر.', 'error'); console.error(error); }
}

function toast(message, type = 'success') {
  const item = document.createElement('div');
  item.className = `toast ${type}`;
  item.textContent = message;
  toastRegion.append(item);
  setTimeout(() => item.remove(), 3400);
}

function applyTheme() {
  const theme = state.preferences.theme || 'dark';
  document.documentElement.dataset.theme = theme === 'system'
    ? (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark') : theme;
  const accentMap = {
    violet: ['#9c8cff', '#72dfd0'], ocean: ['#6ea9ff', '#74e1d7'], sunset: ['#ff9b80', '#ffc77b'], mint: ['#67dcb2', '#91e5d6']
  };
  const pair = accentMap[state.preferences.accent] || accentMap.violet;
  document.documentElement.style.setProperty('--accent', pair[0]);
  document.documentElement.style.setProperty('--accent-2', pair[1]);
  const meta = $('meta[name="theme-color"]');
  if (meta) meta.content = document.documentElement.dataset.theme === 'light' ? '#eef0f8' : '#10131e';
  const iconUse = $('#quick-theme use');
  if (iconUse) iconUse.setAttribute('href', `#i-${document.documentElement.dataset.theme === 'dark' ? 'sun' : 'moon'}`);
}

function updateChrome() {
  const key = today();
  setText('#sidebar-date', new Intl.DateTimeFormat('fa-IR', { calendar: 'persian', dateStyle: 'full' }).format(new Date()));
  setText('#top-date', new Intl.DateTimeFormat('fa-IR', { calendar: 'persian', month: 'long', day: 'numeric', weekday: 'long' }).format(new Date()));
  const name = state.profile.name?.trim() || 'برنامه‌ریز من';
  setText('#profile-name', name);
  setText('#profile-avatar', [...name][0] || 'ر');
  const titleMap = { dashboard: 'نمای کلی', planner: 'برنامه‌ریز', subjects: 'موضوعات و درس‌ها', focus: 'تمرکز و تایمر', insights: 'گزارش عملکرد', habits: 'عادت‌ها و اهداف', settings: 'تنظیمات' };
  setText('#page-title', titleMap[currentView] || 'راه ۱۸۰');
  $$('.nav-item, .mobile-nav-item').forEach(button => button.classList.toggle('active', button.dataset.view === currentView));
  setText('#sidebar-date', new Intl.DateTimeFormat('fa-IR', { calendar: 'persian', dateStyle: 'full' }).format(parseDateKey(key)));
}

function showModal(content) {
  modal.innerHTML = content;
  if (typeof modal.showModal === 'function') modal.showModal();
  else modal.setAttribute('open', '');
}
function closeModal() {
  if (modal.open) modal.close();
  modal.innerHTML = '';
}

function render() {
  applyTheme();
  updateChrome();
  const renderers = {
    dashboard: renderDashboard, planner: renderPlanner, subjects: renderSubjects,
    focus: renderFocus, insights: renderInsights, habits: renderHabits, settings: renderSettings
  };
  root.innerHTML = (renderers[currentView] || renderDashboard)();
}

function navigate(view) {
  if (!['dashboard', 'planner', 'subjects', 'focus', 'insights', 'habits', 'settings'].includes(view)) return;
  currentView = view;
  $('#sidebar').classList.remove('open');
  render();
}

function getTodaySessions() {
  return state.sessions.filter(session => session.date === today());
}
function getTodayStudySeconds() {
  const logged = getTodaySessions().reduce((sum, item) => sum + Number(item.elapsedSeconds || 0), 0);
  const current = state.timer && state.timer.date === today() ? getSessionSeconds(state.timer) : 0;
  return logged + current;
}
function getTaskBlocksForDate(key) {
  return state.tasks.flatMap(task => (task.blocks || []).filter(block => block.date === key).map(block => ({ ...block, task })));
}
function getPendingTasks() { return state.tasks.filter(task => task.status !== 'done' && !task.archived); }

function metricCard(label, value, caption, symbol) {
  return `<div class="metric-card"><div class="metric-top"><span>${label}</span><span class="metric-icon">${icon(symbol)}</span></div><div class="metric-number">${value}</div><div class="metric-caption">${caption}</div></div>`;
}

function taskRow(task, compact = false) {
  const subject = findSubject(task.subjectId);
  const block = (task.blocks || []).find(item => item.date === today());
  const timing = block ? `${block.start} · ${block.minutes}د` : task.deadline ? `موعد: ${fmtDate(task.deadline, { day: 'numeric', month: 'short' })}` : `${fa(task.durationMin || 30)} دقیقه`;
  const priorityClass = task.priority === 'urgent' ? 'urgent' : task.priority === 'high' ? 'high' : task.priority === 'low' ? 'low' : '';
  const priorityLabel = ({ urgent: 'فوری', high: 'زیاد', normal: 'معمولی', low: 'کم' })[task.priority] || 'معمولی';
  return `<div class="task-row ${task.status === 'done' ? 'is-done' : ''}">
    <button class="task-check ${task.status === 'done' ? 'done' : ''}" data-action="toggle-task" data-id="${esc(task.id)}" aria-label="تغییر وضعیت کار">${icon('check')}</button>
    <span class="task-dot" style="background:${esc(subjectColor(subject))}"></span>
    <div class="task-info"><strong>${esc(task.title)}</strong><small>${subject ? esc(subject.name) : esc(task.category || 'شخصی')} <span>·</span><span class="priority-pill ${priorityClass}">${priorityLabel}</span></small></div>
    <span class="task-time">${esc(timing)}</span>
    ${compact ? '' : `<button class="circle-btn" data-action="edit-task" data-id="${esc(task.id)}" aria-label="ویرایش کار">${icon('edit')}</button><button class="circle-btn" data-action="delete-task" data-id="${esc(task.id)}" aria-label="حذف کار">${icon('trash')}</button>`}
  </div>`;
}

function emptyState(title, description, buttonLabel, action) {
  return `<div class="empty-state"><div class="empty-illustration">✦</div><strong>${title}</strong><p>${description}</p>${buttonLabel ? `<button class="primary-btn small" data-action="${action}">${icon('plus')}${buttonLabel}</button>` : ''}</div>`;
}

function miniWeeklyBars() {
  const start = addDays(today(), -6);
  const keys = daysInRange(start, 7);
  const totals = keys.map(key => state.sessions.filter(session => session.date === key).reduce((sum, item) => sum + item.elapsedSeconds, 0) / 60);
  const max = Math.max(60, ...totals);
  return `<div class="mini-bars">${keys.map((key, index) => `<div class="mini-bar-wrap"><div class="mini-bar" style="height:${Math.max(4, totals[index] / max * 74)}px"></div><small>${new Intl.DateTimeFormat('fa-IR', { day: 'numeric' }).format(parseDateKey(key))}</small></div>`).join('')}</div>`;
}

function renderDashboard() {
  const name = state.profile.name?.trim() || 'دوست من';
  const completed = state.tasks.filter(task => task.status === 'done' && task.completedAt?.slice(0, 10) === today()).length;
  const pending = getPendingTasks();
  const todayTasks = pending.filter(task => task.deadline === today() || task.blocks?.some(block => block.date === today()) || task.date === today());
  const seconds = getTodayStudySeconds();
  const goal = Math.max(1, Number(state.preferences.dailyGoalMin || 180));
  const pct = Math.min(100, seconds / 60 / goal * 100);
  const streak = getStreak(state.sessions, state.preferences.dailyGoalMin || 60);
  const todayBlocks = getTaskBlocksForDate(today()).sort((a, b) => a.start.localeCompare(b.start));
  const displayedTasks = todayTasks.length ? todayTasks : pending.slice(0, 4);
  const subjects = state.subjects.slice(0, 4);
  const todayMins = Math.floor(seconds / 60);
  const subjectTotal = state.subjects.length;
  return `<div class="page-heading"><div><span class="eyebrow">${fmtDate(today(), { weekday: 'long', day: 'numeric', month: 'long' })}</span><h1>سلام ${esc(name)}، آماده‌ای؟</h1><p>امروز قرار نیست همه‌چیز را تمام کنی؛ فقط قدم بعدی را درست بردار.</p></div><button class="secondary-btn" data-action="daily-checkin">✦ ثبت حال امروز</button></div>
  <div class="dashboard-grid"><div class="dashboard-main">
    <section class="panel hero-card"><div class="hero-content"><div class="hero-kicker"><span></span> مسیر پیشرفت امروز</div><h2>تمرکز روی چیزی که اهمیت دارد.</h2><p>${pct >= 100 ? 'هدف تمرکز امروزت را کامل کردی. ادامه بده، اما به استراحت هم احترام بگذار.' : `تا رسیدن به هدف روزانه، ${minutesLabel(Math.max(0, goal - todayMins))} تمرکز نیاز داری.`}</p><div class="hero-progress"><div class="progress-track"><i class="progress-fill" style="width:${pct}%"></i></div><strong>${fa(Math.round(pct))}٪</strong></div><div class="hero-actions"><button class="primary-btn small" data-view="focus">${icon('play')} شروع تمرکز</button><button class="secondary-btn small" data-view="planner">دیدن برنامه</button></div></div><div class="hero-orbit"><span>${fa(Math.min(99, Math.round(pct)))}</span></div></section>
    <div class="metric-grid">${metricCard('زمان مطالعه امروز', minutesLabel(todayMins), 'ثبت‌شده با تایمر', 'timer')}${metricCard('کارهای تکمیل‌شده', fa(completed), `${fa(pending.length)} کار باقی‌مانده`, 'check')}${metricCard('روزهای پیوسته', fa(streak), 'بر اساس هدف روزانه', 'flame')}${metricCard('موضوعات فعال', fa(subjectTotal), 'قابل ویرایش و شخصی‌سازی', 'book')}</div>
    <section class="panel"><div class="panel-title"><div><h3>برنامهٔ امروز</h3><p>${todayBlocks.length ? `${fa(todayBlocks.length)} بازهٔ زمانی ثبت‌شده` : 'کارهای مهم را به زمان مشخص متصل کن.'}</p></div><button class="link-btn" data-view="planner">مشاهدهٔ برنامه‌ریز ←</button></div>${displayedTasks.length ? `<div class="task-list">${displayedTasks.slice(0, 6).map(task => taskRow(task)).join('')}</div>` : emptyState('برنامه‌ات هنوز خالی است','یک کار اضافه کن یا از برنامه‌ریز بخواه برنامهٔ واقع‌بینانه‌ای برایت بچیند.','افزودن کار','add-task')}</section>
  </div><div class="dashboard-side">
    <section class="panel"><div class="panel-title"><div><h3>روند هفت روز اخیر</h3><p>دقایق مطالعهٔ ثبت‌شده</p></div><span class="soft-pill">۷ روز</span></div>${miniWeeklyBars()}<div class="side-stat"><span>کل زمان مطالعه</span><strong>${minutesLabel(Math.floor(state.sessions.filter(s => s.date >= addDays(today(), -6) && s.date <= today()).reduce((sum, item) => sum + item.elapsedSeconds, 0) / 60))}</strong></div></section>
    <section class="panel"><div class="panel-title"><div><h3>موضوعات من</h3><p>شروع سریع تایمر هر موضوع</p></div><button class="link-btn" data-view="subjects">همه</button></div>${subjects.length ? `<div class="quick-subjects">${subjects.map(subject => `<button class="subject-chip" data-action="start-subject" data-id="${esc(subject.id)}"><span class="subject-emoji" style="--subject-color:${esc(subject.color)}">${esc(subject.emoji)}</span><div><strong>${esc(subject.name)}</strong><small>${minutesLabel(Math.floor(state.sessions.filter(s => s.subjectId === subject.id && s.date === today()).reduce((sum, s) => sum + s.elapsedSeconds, 0) / 60))}</small></div></button>`).join('')}</div>` : emptyState('هنوز موضوعی نداری','درس، زبان، پروژه یا هر موضوع دیگری را اضافه کن.','افزودن موضوع','add-subject')}</section>
    <section class="panel"><div class="panel-title"><div><h3>یادآوری مهم</h3><p>مرور کوتاه قبل از شروع</p></div><span class="soft-pill">✦</span></div><p class="small-note">برنامهٔ خوب باید قابل اجرا باشد. حداکثر ظرفیت مطالعه را رعایت کن، بین بلوک‌ها استراحت بگذار و کارهای عقب‌افتاده را بدون سرزنش دوباره زمان‌بندی کن.</p></section>
  </div></div>`;
}

function periodTitle() {
  if (plannerMode === 'day') return fmtDate(plannerDate, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  if (plannerMode === 'week') {
    const start = startOfWeek(plannerDate);
    const end = addDays(start, 6);
    return `${fmtDate(start, { day: 'numeric', month: 'long' })} تا ${fmtDate(end, { day: 'numeric', month: 'long' })}`;
  }
  return fmtDate(plannerDate, { month: 'long', year: 'numeric' });
}

function plannerControls() {
  return `<div class="planner-toolbar"><div class="segmented"><button data-action="planner-mode" data-mode="day" class="${plannerMode === 'day' ? 'active' : ''}">روزانه</button><button data-action="planner-mode" data-mode="week" class="${plannerMode === 'week' ? 'active' : ''}">هفتگی</button><button data-action="planner-mode" data-mode="month" class="${plannerMode === 'month' ? 'active' : ''}">ماهانه</button></div><div class="planner-date"><button data-action="planner-shift" data-dir="-1" aria-label="دورهٔ قبل">${icon('chevron')}</button><span>${periodTitle()}</span><button data-action="planner-shift" data-dir="1" aria-label="دورهٔ بعد">${icon('chevron')}</button></div><div class="inline-actions"><button class="secondary-btn small" data-action="planner-today">امروز</button><button class="primary-btn small" data-action="auto-plan">${icon('spark')} چیدمان هوشمند</button></div></div>`;
}

function getTaskBlocksForRange(start, end) {
  return state.tasks.flatMap(task => (task.blocks || []).filter(block => block.date >= start && block.date <= end).map(block => ({ ...block, task })));
}

function renderWeekPlanner() {
  const start = startOfWeek(plannerDate);
  const days = daysInRange(start, 7);
  return `<div class="plan-days">${days.map(key => {
    const blocks = getTaskBlocksForDate(key).sort((a, b) => a.start.localeCompare(b.start));
    const completed = state.tasks.filter(task => task.status === 'done' && task.completedAt?.slice(0, 10) === key).length;
    return `<section class="plan-day ${key === today() ? 'today' : ''}"><div class="plan-day-head"><small>${dayName(key, 'short')}</small><strong>${new Intl.DateTimeFormat('fa-IR', { day: 'numeric' }).format(parseDateKey(key))}</strong></div><div class="plan-blocks">${blocks.length ? blocks.map(block => `<div class="plan-block" style="--subject-color:${esc(subjectColor(findSubject(block.task.subjectId)))}"><strong>${esc(block.task.title)}</strong><small>${esc(block.start)} · ${fa(block.minutes)}د</small></div>`).join('') : `<div class="plan-free">${completed ? `${fa(completed)} کار تمام‌شده` : 'زمان آزاد'}</div>`}</div><button class="ghost-btn" style="width:100%;margin-top:9px;padding:6px;font-size:8px" data-action="select-plan-day" data-date="${key}">جزئیات روز</button></section>`;
  }).join('')}</div>`;
}

function renderDayPlanner() {
  const blocks = getTaskBlocksForDate(plannerDate).sort((a, b) => a.start.localeCompare(b.start));
  const unscheduled = getPendingTasks().filter(task => task.deadline === plannerDate && !(task.blocks || []).some(block => block.date === plannerDate));
  const agenda = blocks.map(block => `<div class="agenda-row"><div class="agenda-time">${esc(block.start)}</div><div class="agenda-content" style="--subject-color:${esc(subjectColor(findSubject(block.task.subjectId)))}"><strong>${esc(block.task.title)}</strong><small>${fa(block.minutes)} دقیقه · ${block.kind === 'manual' ? 'زمان‌بندی دستی' : 'چیدمان هوشمند'}</small></div></div>`).join('');
  return `<section class="panel"><div class="panel-title"><div><h3>برنامهٔ ${fmtDate(plannerDate, { day: 'numeric', month: 'long' })}</h3><p>${fa(blocks.length)} بازهٔ زمان‌بندی‌شده</p></div><button class="secondary-btn small" data-action="add-task">${icon('plus')} افزودن کار</button></div>${blocks.length ? `<div class="day-agenda">${agenda}</div>` : emptyState('هنوز بازه‌ای برای این روز نداری','یک کار اضافه کن یا برنامه‌ریزی هوشمند را اجرا کن.','افزودن کار','add-task')}${unscheduled.length ? `<div class="section-gap"><div class="panel-title"><h3>کارهای دارای موعد در این روز</h3></div><div class="task-list">${unscheduled.map(task => taskRow(task)).join('')}</div></div>` : ''}</section>`;
}

function renderMonthPlanner() {
  const firstKey = startOfPersianMonth(plannerDate);
  const first = parseDateKey(firstKey);
  const offset = (first.getDay() + 1) % 7;
  const count = daysInPersianMonth(plannerDate);
  const totalCells = Math.ceil((offset + count) / 7) * 7;
  const names = ['شنبه', 'یکشنبه', 'دوشنبه', 'سه‌شنبه', 'چهارشنبه', 'پنجشنبه', 'جمعه'];
  const cells = Array.from({ length: totalCells }, (_, index) => {
    const day = index - offset + 1;
    const key = addDays(firstKey, day - 1);
    const inMonth = day >= 1 && day <= count;
    const d = parseDateKey(key);
    const tasks = getTaskBlocksForDate(key);
    const study = state.sessions.filter(s => s.date === key).reduce((sum, s) => sum + s.elapsedSeconds, 0);
    return `<button class="month-cell ${inMonth ? '' : 'muted'} ${key === today() ? 'today' : ''}" data-action="select-plan-day" data-date="${key}"><strong>${new Intl.DateTimeFormat('fa-IR-u-ca-persian', { day: 'numeric' }).format(d)}</strong><small>${tasks.length ? `${fa(tasks.length)} بازه` : study ? minutesLabel(Math.floor(study / 60)) : '—'}</small></button>`;
  }).join('');
  return `<section class="panel"><div class="month-grid">${names.map(name => `<div class="month-weekday">${name}</div>`).join('')}${cells}</div></section>`;
}

function renderPlanner() {
  const start = plannerMode === 'month' ? startOfPersianMonth(plannerDate) : plannerMode === 'week' ? startOfWeek(plannerDate) : plannerDate;
  const days = plannerMode === 'month' ? daysInPersianMonth(plannerDate) : plannerMode === 'week' ? 7 : 1;
  const allBlocks = getTaskBlocksForRange(start, addDays(start, days - 1));
  const planMinutes = allBlocks.reduce((sum, block) => sum + Number(block.minutes || 0), 0);
  const meta = state.planMeta;
  return `<div class="page-heading"><div><span class="eyebrow">کنترل زمان، نه پرکردن زمان</span><h1>برنامه‌ریز هوشمند</h1><p>برنامهٔ روزانه، هفتگی و ماهانه را با ظرفیت واقعی خودت تنظیم کن.</p></div></div>
    ${plannerControls()}<div class="plan-summary"><span>⏱ زمان‌بندی‌شده <strong>${minutesLabel(planMinutes)}</strong></span><span>◷ کارهای باز <strong>${fa(getPendingTasks().length)}</strong></span><span>✦ ظرفیت روزانه <strong>${minutesLabel(state.preferences.maxPlanMin || 360)}</strong></span>${meta ? `<span class="text-good">آخرین چیدمان: ${fmtDate(meta.date, { day: 'numeric', month: 'short' })}</span>${meta.unscheduledCount ? `<span class="text-warning">${fa(meta.unscheduledCount)} کار جا‌نشده</span>` : ''}${meta.conflicts?.length ? `<span class="text-danger">${fa(meta.conflicts.length)} تداخل دستی</span>` : ''}` : ''}</div>${meta?.conflicts?.length ? `<section class="panel section-gap" style="border-color:rgba(255,126,145,.24)"><div class="panel-title"><h3>تداخل بازه‌های دستی</h3><span class="priority-pill urgent">نیاز به اصلاح</span></div><div class="task-list">${meta.conflicts.slice(0,5).map(conflict => `<div class="task-row"><div class="task-info"><strong>${esc(conflict.first)} · ${esc(conflict.second)}</strong><small>${fmtDate(conflict.date, { day:'numeric', month:'long' })} · ${esc(conflict.firstStart)}–${esc(conflict.firstEnd)} / ${esc(conflict.secondStart)}–${esc(conflict.secondEnd)}</small></div></div>`).join('')}</div></section>` : ''}${meta?.unscheduled?.length ? `<section class="panel section-gap"><div class="panel-title"><h3>کارهایی که در ظرفیت جا نشدند</h3><span class="soft-pill">باقی‌مانده</span></div><div class="task-list">${meta.unscheduled.slice(0,8).map(item => `<div class="task-row"><div class="task-info"><strong>${esc(item.title)}</strong><small>${minutesLabel(item.minutes)} زمان باقی‌مانده</small></div></div>`).join('')}</div></section>` : ''}
    ${plannerMode === 'week' ? renderWeekPlanner() : plannerMode === 'day' ? renderDayPlanner() : renderMonthPlanner()}
    <section class="panel section-gap"><div class="panel-title"><div><h3>کارهای برنامه‌ریزی‌نشده</h3><p>کارهایی که هنوز زمان مشخص ندارند.</p></div><button class="link-btn" data-action="add-task">افزودن کار +</button></div>${getPendingTasks().filter(task => !(task.blocks || []).length).length ? `<div class="task-list">${getPendingTasks().filter(task => !(task.blocks || []).length).slice(0, 6).map(task => taskRow(task)).join('')}</div>` : `<p class="small-note">همهٔ کارهای باز حداقل یک بازهٔ زمانی دارند؛ تاریخ و ظرفیت را بازبینی کن.</p>`}</section>`;
}

let focusSubjectId = null;
function subjectMinutes(id, startKey = addDays(today(), -6), endKey = today()) {
  return Math.floor(state.sessions.filter(s => s.subjectId === id && s.date >= startKey && s.date <= endKey).reduce((sum, s) => sum + Number(s.elapsedSeconds || 0), 0) / 60);
}

function renderSubjects() {
  const weekStart = startOfWeek(today());
  const total = getStudyStats(state.sessions, state.subjects, weekStart, addDays(weekStart, 6)).totalSeconds;
  return `<div class="page-heading"><div><span class="eyebrow">هر موضوع، یک مسیر مستقل</span><h1>موضوعات و درس‌ها</h1><p>هر چیزی را که می‌خواهی یاد بگیری اضافه کن؛ زمان هر موضوع جداگانه ثبت می‌شود.</p></div><button class="primary-btn" data-action="add-subject">${icon('plus')} موضوع جدید</button></div>
    <div class="plan-summary"><span>📚 تعداد موضوع‌ها <strong>${fa(state.subjects.length)}</strong></span><span>⏱ مطالعهٔ این هفته <strong>${minutesLabel(Math.floor(total / 60))}</strong></span><span>▶ تایمر فعال <strong>${state.timer ? esc(findSubject(state.timer.subjectId)?.name || state.timer.subjectName) : 'ندارد'}</strong></span></div>
    ${state.subjects.length ? `<div class="subject-grid">${state.subjects.map(subject => {
      const minutes = subjectMinutes(subject.id);
      const target = Number(subject.weeklyTargetMin || 0);
      const progress = target ? Math.min(100, minutes / target * 100) : 0;
      const isActive = state.timer?.subjectId === subject.id;
      return `<article class="subject-card" style="--subject-color:${esc(subject.color)}"><div class="subject-card-top"><span class="subject-emoji" style="--subject-color:${esc(subject.color)}">${esc(subject.emoji)}</span><div class="inline-actions"><button class="circle-btn" data-action="edit-subject" data-id="${esc(subject.id)}" aria-label="ویرایش">${icon('edit')}</button><button class="circle-btn" data-action="delete-subject" data-id="${esc(subject.id)}" aria-label="حذف">${icon('trash')}</button></div></div><h3>${esc(subject.name)}</h3><p>${esc(subject.description || 'بدون توضیحات')}</p><div class="subject-total"><strong>${minutesLabel(minutes)}</strong><span>این هفته</span></div>${target ? `<div class="progress-track"><i class="progress-fill" style="width:${progress}%"></i></div><div class="side-stat"><span>هدف هفتگی</span><strong>${minutesLabel(target)}</strong></div>` : `<small class="text-muted">برای این موضوع هدف هفتگی تعیین نشده.</small>`}<div class="subject-card-actions"><button class="primary-btn small" data-action="start-subject" data-id="${esc(subject.id)}">${icon(isActive && state.timer.status === 'running' ? 'pause' : 'play')}${isActive ? (state.timer.status === 'running' ? 'تایمر فعال' : 'ادامه تایمر') : 'شروع مطالعه'}</button><button class="secondary-btn small" data-action="subject-history" data-id="${esc(subject.id)}">گزارش</button></div></article>`;
    }).join('')}</div>` : emptyState('اولین موضوعت را بساز','موضوع می‌تواند زبان آلمانی، برنامه‌نویسی، تاریخ، ورزش یا هر چیزی باشد.','افزودن موضوع','add-subject')}
    <section class="panel section-gap"><div class="panel-title"><div><h3>آخرین جلسات ثبت‌شده</h3><p>گزارش دقیق هر جلسهٔ مطالعه</p></div><button class="link-btn" data-view="insights">گزارش کامل</button></div>${state.sessions.length ? `<div class="task-list">${state.sessions.slice().sort((a,b) => (b.endedAt || '').localeCompare(a.endedAt || '')).slice(0,5).map(session => {
      const subject = findSubject(session.subjectId);
      return `<div class="timer-log-item"><span class="subject-emoji" style="--subject-color:${esc(subjectColor(subject))}">${esc(subjectEmoji(subject))}</span><div><strong>${esc(session.subjectName || subject?.name || 'موضوع حذف‌شده')}</strong><small>${fmtDate(session.date, { day:'numeric', month:'long' })}${session.note ? ` · ${esc(session.note)}` : ''}</small></div><b>${timeLabel(session.elapsedSeconds)}</b><button class="circle-btn" data-action="edit-session" data-id="${esc(session.id)}" aria-label="ویرایش رکورد">${icon('edit')}</button></div>`;
    }).join('')}</div>` : `<p class="small-note">هنوز جلسه‌ای ذخیره نشده. با شروع تایمر، این فهرست به‌صورت خودکار تکمیل می‌شود.</p>`}</section>`;
}

function timerElapsed(timer = state.timer) { return timer ? getSessionSeconds(timer) : 0; }
function timerDisplay(timer = state.timer) {
  if (!timer) return 0;
  const elapsed = timerElapsed(timer);
  return timer.mode === 'pomodoro' ? Math.max(0, Number(timer.plannedSeconds || 0) - elapsed) : elapsed;
}
function timerProgress(timer = state.timer) {
  if (!timer) return 0;
  if (timer.mode !== 'pomodoro' || !timer.plannedSeconds) return 0;
  return Math.min(100, timerElapsed(timer) / timer.plannedSeconds * 100);
}
function timerLogRows(sessions) {
  if (!sessions.length) return `<p class="small-note">بعد از اولین جلسه، گزارش اینجا نمایش داده می‌شود.</p>`;
  return sessions.slice().sort((a,b) => (b.endedAt || '').localeCompare(a.endedAt || '')).slice(0,6).map(session => {
    const subject = findSubject(session.subjectId);
    return `<div class="timer-log-item"><span class="subject-emoji" style="--subject-color:${esc(subjectColor(subject))}">${esc(subjectEmoji(subject))}</span><div><strong>${esc(session.subjectName || subject?.name || 'موضوع حذف‌شده')}</strong><small>${fmtDate(session.date, { day:'numeric', month:'short' })}</small></div><b>${timeLabel(session.elapsedSeconds)}</b></div>`;
  }).join('');
}
function renderFocus() {
  const active = state.timer;
  const subjectId = active?.subjectId || focusSubjectId || state.subjects[0]?.id || '';
  const subject = findSubject(subjectId);
  const running = active?.status === 'running';
  const paused = active?.status === 'paused';
  const seconds = timerDisplay(active);
  const display = timeLabel(seconds);
  const progress = timerProgress(active);
  const ringOffset = 678 * (1 - progress / 100);
  const todaySessions = getTodaySessions();
  const weeklySeconds = state.sessions.filter(s => s.date >= addDays(today(), -6) && s.date <= today()).reduce((sum, s) => sum + s.elapsedSeconds, 0);
  return `<div class="page-heading"><div><span class="eyebrow">حضور کامل، یک کار در هر لحظه</span><h1>اتاق تمرکز</h1><p>برای هر موضوع یک تایمر مستقل و برای هر جلسه یک سابقهٔ جداگانه داری.</p></div><button class="secondary-btn" data-action="timer-mode-toggle">${active?.mode === 'pomodoro' ? 'تایمر مطالعه' : 'حالت پومودورو'}</button></div>
    <div class="timer-layout"><section class="panel timer-panel"><div class="timer-subject-select"><label class="field-label" for="focus-subject">موضوع جلسه</label><select class="field" id="focus-subject" ${running ? 'disabled' : ''}>${state.subjects.length ? state.subjects.map(item => `<option value="${esc(item.id)}" ${item.id === subjectId ? 'selected' : ''}>${esc(item.emoji)} ${esc(item.name)}</option>`).join('') : `<option value="">ابتدا یک موضوع بساز</option>`}</select></div>
      <div class="timer-ring"><svg viewBox="0 0 240 240" role="img" aria-label="نمایش زمان سپری‌شده"><defs><linearGradient id="timerGradient" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="var(--accent)"/><stop offset="1" stop-color="var(--accent-2)"/></linearGradient></defs><circle class="ring-bg" cx="120" cy="120" r="108"/><circle class="ring-progress" cx="120" cy="120" r="108" style="stroke-dashoffset:${ringOffset}"/></svg><div><div class="timer-number" id="timer-number">${display}</div><div class="timer-mode">${active?.mode === 'pomodoro' ? (seconds === 0 && paused ? 'بازه تمام شد' : 'زمان باقی‌مانده') : 'زمان مطالعه'}</div></div></div>
      <div class="timer-actions">${!running ? `<button class="primary-btn" data-action="timer-start" ${!subject ? 'disabled' : ''}>${icon('play')}${paused ? 'ادامه' : 'شروع جلسه'}</button>` : `<button class="secondary-btn" data-action="timer-pause">${icon('pause')} توقف موقت</button>`}${active ? `<button class="danger-btn" data-action="timer-stop">${icon('stop')} پایان و ثبت</button>` : ''}</div>
      <p class="timer-note">${active ? `جلسهٔ جاری: ${esc(active.subjectName)} · شروع ${new Date(active.startedAt).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })}` : 'زمان فقط زمانی ثبت می‌شود که جلسه را شروع کنی؛ با بستن صفحه هم ادامه خواهد یافت.'}</p>
      <div class="timer-quick-settings"><button data-action="timer-mode" data-mode="stopwatch" class="${(active?.mode || selectedTimerMode) !== 'pomodoro' ? 'active' : ''}">کرنومتر آزاد</button><button data-action="timer-mode" data-mode="pomodoro" class="${(active?.mode || selectedTimerMode) === 'pomodoro' ? 'active' : ''}">پومودورو ${fa(state.preferences.focusMin)} دقیقه</button><button data-action="edit-timer-settings">تنظیم بازه‌ها</button></div>
    </section><div class="timer-side"><section class="panel"><div class="panel-title"><div><h3>خلاصهٔ تمرکز</h3><p>داده‌های هفت روز اخیر</p></div><span class="soft-pill">۷ روز</span></div><div class="side-stat"><span>زمان ثبت‌شده</span><strong>${minutesLabel(Math.floor(weeklySeconds / 60))}</strong></div><div class="side-stat"><span>جلسه‌های تکمیل‌شده</span><strong>${fa(state.sessions.filter(s => s.date >= addDays(today(), -6)).length)}</strong></div><div class="side-stat"><span>امروز</span><strong>${minutesLabel(Math.floor(todayMinsFromSeconds(getTodayStudySeconds())))}</strong></div><div class="progress-track" style="margin-top:12px"><i class="progress-fill" style="width:${Math.min(100, weeklySeconds / Math.max(1, state.preferences.dailyGoalMin * 60 * 7) * 100)}%"></i></div><p class="small-note">هدف هفتگی معادل ${minutesLabel((state.preferences.dailyGoalMin || 180) * 7)} است.</p></section>
    <section class="panel"><div class="panel-title"><div><h3>جلسات اخیر</h3><p>تاریخچهٔ تایمرها</p></div><button class="link-btn" data-view="insights">همه</button></div>${timerLogRows(state.sessions)}</section>
    <section class="panel focus-mini-goal"><strong>یک قانون ساده</strong><p>قبل از شروع، فقط یک خروجی مشخص برای این جلسه تعریف کن. پایان جلسه، یادداشت کوتاهی از نتیجه ثبت کن.</p><button class="ghost-btn" data-action="session-note">یادداشت جلسهٔ جاری</button></section></div></div>`;
}
function todayMinsFromSeconds(seconds) { return Math.floor(seconds / 60); }

function renderInsights() {
  const start = addDays(today(), -6), end = today();
  const stats = getStudyStats(state.sessions, state.subjects, start, end);
  const dayKeys = daysInRange(start, 7);
  const byDay = dayKeys.map(key => state.sessions.filter(s => s.date === key).reduce((sum, s) => sum + s.elapsedSeconds, 0) / 60);
  const max = Math.max(30, ...byDay);
  const bars = dayKeys.map((key, index) => `<div class="chart-column"><div class="chart-bar-space"><div class="chart-bar" style="height:${Math.max(3, byDay[index] / max * 100)}%" title="${minutesLabel(byDay[index])}"></div></div><small>${dayName(key, 'short')}</small></div>`).join('');
  const breakdown = stats.bySubject.length ? stats.bySubject.map(item => {
    const pct = stats.totalSeconds ? item.seconds / stats.totalSeconds * 100 : 0;
    const subject = findSubject(item.id);
    return `<div class="breakdown-row"><div class="breakdown-head"><span><i class="legend-dot" style="background:${esc(subjectColor(subject))}"></i>${esc(item.name)}</span><strong>${minutesLabel(Math.floor(item.seconds / 60))}</strong></div><div class="breakdown-track"><i style="width:${pct}%;--subject-color:${esc(subjectColor(subject))}"></i></div></div>`;
  }).join('') : `<p class="small-note">هنوز داده‌ای برای نمایش وجود ندارد. تایمر مطالعه را شروع کن.</p>`;
  const doneTasks = state.tasks.filter(task => task.status === 'done' && task.completedAt && task.completedAt.slice(0,10) >= start && task.completedAt.slice(0,10) <= end).length;
  const avg = Math.round(stats.totalSeconds / 60 / 7);
  return `<div class="page-heading"><div><span class="eyebrow">اندازه‌گیری برای اصلاح مسیر</span><h1>گزارش عملکرد</h1><p>عملکرد هفت روز اخیر را ببین؛ هدف گزارش، شناخت الگوهاست نه قضاوت خودت.</p></div><span class="soft-pill">${fmtDate(start, { day:'numeric', month:'short' })} تا امروز</span></div>
    <div class="metric-grid" style="margin-bottom:15px">${metricCard('کل زمان مطالعه', minutesLabel(Math.floor(stats.totalSeconds / 60)), 'در هفت روز اخیر', 'timer')}${metricCard('میانگین روزانه', minutesLabel(avg), 'زمان ثبت‌شده در روز', 'chart')}${metricCard('جلسات مطالعه', fa(stats.sessionCount), 'جلسات ذخیره‌شده', 'book')}${metricCard('کارهای تکمیل‌شده', fa(doneTasks), 'در هفت روز اخیر', 'check')}</div>
    <div class="chart-grid"><section class="panel"><div class="panel-title"><div><h3>نمودار مطالعهٔ روزانه</h3><p>بر حسب دقیقه</p></div><span class="soft-pill">۷ روز</span></div><div class="chart-bars">${bars}</div><div class="chart-legend section-gap"><i class="legend-dot" style="background:var(--accent-2)"></i><span>زمان مطالعهٔ ثبت‌شده</span></div></section><section class="panel"><div class="panel-title"><div><h3>توزیع زمان بین موضوع‌ها</h3><p>سهم هر موضوع از کل زمان</p></div></div><div class="subject-breakdown">${breakdown}</div></section></div>
    <section class="panel section-gap"><div class="panel-title"><div><h3>تاریخچهٔ جلسات</h3><p>هر بار شروع و پایان تایمر یک رکورد مستقل می‌سازد.</p></div><span class="soft-pill">${fa(state.sessions.length)} جلسه</span></div>${state.sessions.length ? `<div class="task-list">${state.sessions.slice().sort((a,b) => (b.endedAt || '').localeCompare(a.endedAt || '')).slice(0,20).map(session => {
      const subject = findSubject(session.subjectId);
      return `<div class="timer-log-item"><span class="subject-emoji" style="--subject-color:${esc(subjectColor(subject))}">${esc(subjectEmoji(subject))}</span><div><strong>${esc(session.subjectName || subject?.name || 'موضوع حذف‌شده')}</strong><small>${fmtDate(session.date, { day:'numeric', month:'long', year:'numeric' })} · ${session.startedAt ? new Date(session.startedAt).toLocaleTimeString('fa-IR', { hour:'2-digit', minute:'2-digit' }) : ''}${session.note ? ` · ${esc(session.note)}` : ''}</small></div><b>${timeLabel(session.elapsedSeconds)}</b><button class="circle-btn" data-action="edit-session" data-id="${esc(session.id)}" aria-label="ویرایش رکورد">${icon('edit')}</button><button class="circle-btn" data-action="delete-session" data-id="${esc(session.id)}" aria-label="حذف رکورد">${icon('trash')}</button></div>`;
    }).join('')}</div>` : emptyState('هنوز گزارشی وجود ندارد','با تایمر مطالعه، آمار واقعی و قابل‌اعتماد ساخته می‌شود.','رفتن به تایمر','focus')}</section>`;
}

function goalProgress(goal) {
  const start = goal.level === 'weekly' ? startOfWeek(today()) : startOfPersianMonth(today());
  const end = goal.level === 'weekly' ? addDays(start, 6) : addDays(start, daysInPersianMonth(today()) - 1);
  if (goal.metric === 'minutes') {
    const seconds = state.sessions.filter(s => s.date >= start && s.date <= end).reduce((sum, s) => sum + s.elapsedSeconds, 0);
    return Math.floor(seconds / 60);
  }
  if (goal.metric === 'tasks') return state.tasks.filter(t => t.status === 'done' && t.completedAt?.slice(0,10) >= start && t.completedAt?.slice(0,10) <= end).length;
  return Number(goal.progress || 0);
}

function renderHabits() {
  const weekStart = startOfWeek(today());
  const dayKeys = daysInRange(weekStart, 7);
  const currentWeekReview = state.reviews.find(review => review.weekStart === weekStart);
  const goals = state.goals.filter(goal => goal.periodKey === (goal.level === 'weekly' ? weekStart : startOfPersianMonth(today())));
  const habitCards = state.habits.map(habit => `<article class="habit-card"><div class="habit-head"><div class="row-between" style="justify-content:flex-start"><span class="subject-emoji" style="--subject-color:${esc(habit.color || '#9b8cff')}">${esc(habit.emoji || '✦')}</span><strong>${esc(habit.title)}</strong></div><div class="inline-actions"><button class="circle-btn" data-action="edit-habit" data-id="${esc(habit.id)}" aria-label="ویرایش عادت">${icon('edit')}</button><button class="circle-btn" data-action="delete-habit" data-id="${esc(habit.id)}" aria-label="حذف عادت">${icon('trash')}</button></div></div><div class="habit-days">${dayKeys.map(key => {
      const done = state.habitLogs.some(log => log.habitId === habit.id && log.date === key && log.done);
      return `<div class="habit-day"><small>${dayName(key, 'narrow')}</small><button class="${done ? 'done' : ''}" data-action="toggle-habit" data-id="${esc(habit.id)}" data-date="${key}" aria-label="${done ? 'لغو' : 'ثبت'} ${dayName(key)}">${done ? icon('check') : ''}</button></div>`;
    }).join('')}</div></article>`).join('');
  const goalCards = goals.map(goal => {
    const progress = goalProgress(goal);
    const percent = Math.min(100, goal.target ? progress / goal.target * 100 : 0);
    const suffix = goal.metric === 'minutes' ? 'دقیقه' : goal.metric === 'tasks' ? 'کار' : goal.unit || 'واحد';
    const display = goal.metric === 'minutes' ? minutesLabel(progress) : `${fa(progress)} ${suffix}`;
    const targetLabel = goal.metric === 'minutes' ? minutesLabel(goal.target) : `${fa(goal.target)} ${suffix}`;
    return `<article class="goal-card"><div class="goal-card-top"><div><strong>${esc(goal.title)}</strong><small>${goal.level === 'weekly' ? 'هدف هفتگی' : 'هدف ماهانه'}</small></div><div class="inline-actions"><span class="soft-pill">${fa(Math.round(percent))}٪</span><button class="circle-btn" data-action="edit-goal" data-id="${esc(goal.id)}" aria-label="ویرایش هدف">${icon('edit')}</button><button class="circle-btn" data-action="delete-goal" data-id="${esc(goal.id)}" aria-label="حذف هدف">${icon('trash')}</button></div></div><div class="side-stat"><span>پیشرفت</span><strong>${display} از ${targetLabel}</strong></div><div class="progress-track"><i class="progress-fill" style="width:${percent}%"></i></div>${goal.metric === 'manual' ? `<div class="inline-actions section-gap"><button class="ghost-btn" data-action="goal-progress" data-id="${esc(goal.id)}" data-step="-1">−</button><button class="ghost-btn" data-action="goal-progress" data-id="${esc(goal.id)}" data-step="1">+۱</button></div>` : ''}</article>`;
  }).join('');
  return `<div class="page-heading"><div><span class="eyebrow">سیستم کوچکِ تداوم</span><h1>عادت‌ها و اهداف</h1><p>هدف‌ها را قابل‌اندازه‌گیری کن و به‌جای اتکا به انگیزه، رفتار روزانه را ثبت کن.</p></div><div class="inline-actions"><button class="secondary-btn" data-action="add-habit">${icon('plus')} عادت</button><button class="primary-btn" data-action="add-goal">${icon('target')} هدف جدید</button></div></div>
    <div class="dashboard-grid"><div class="dashboard-main"><section class="panel"><div class="panel-title"><div><h3>ردیاب عادت هفتگی</h3><p>${fmtDate(weekStart, { day:'numeric', month:'long' })} تا ${fmtDate(addDays(weekStart,6), { day:'numeric', month:'long' })}</p></div><span class="soft-pill">شنبه تا جمعه</span></div>${habitCards ? `<div class="habit-grid">${habitCards}</div>` : emptyState('هنوز عادتی تعریف نکرده‌ای','یک رفتار کوچک و تکرارپذیر انتخاب کن؛ مثلاً ۲۰ دقیقه زبان یا ۱۰ دقیقه مرور.','افزودن عادت','add-habit')}</section>
      <section class="panel"><div class="panel-title"><div><h3>مرور هفتگی</h3><p>بازبینی مسیر و تعریف اقدام اصلاحی برای هفتهٔ بعد</p></div><span class="soft-pill">هر هفته</span></div>${currentWeekReview ? `<p class="small-note">مرور این هفته ثبت شده است. می‌توانی آن را ویرایش کنی.</p><div class="review-stats"><div><strong>${minutesLabel(Math.floor(currentWeekReview.studySeconds / 60))}</strong><small>مطالعه</small></div><div><strong>${fa(currentWeekReview.completedTasks)}</strong><small>کار تکمیل‌شده</small></div><div><strong>${fa(currentWeekReview.completedHabits)}</strong><small>عادت انجام‌شده</small></div></div><button class="secondary-btn small" data-action="weekly-review">ویرایش مرور هفته</button>` : `<p class="small-note">یک بار در هفته، داده‌ها را ببین و یک مانع اصلی را به یک اقدام مشخص تبدیل کن.</p><button class="primary-btn small" data-action="weekly-review">ثبت مرور هفتگی</button>`}</section></div>
      <div class="dashboard-side"><section class="panel"><div class="panel-title"><div><h3>هدف‌های فعال</h3><p>هدف‌های متصل به رفتار و زمان</p></div><button class="link-btn" data-action="add-goal">افزودن +</button></div>${goalCards ? `<div class="task-list">${goalCards}</div>` : emptyState('هدف فعالی نداری','یک هدف هفتگی یا ماهانه با معیار قابل‌اندازه‌گیری بساز.','افزودن هدف','add-goal')}</section><section class="panel"><div class="panel-title"><h3>ثبت حال روزانه</h3><span class="soft-pill">امروز</span></div>${renderCheckinSummary()}</section></div></div>`;
}

function renderCheckinSummary() {
  const checkin = state.checkins.find(item => item.date === today());
  if (!checkin) return `<p class="small-note">حال و انرژی روزانه را کوتاه ثبت کن تا در مرورهای بعدی بتوانی الگوها را تشخیص بدهی.</p><button class="secondary-btn small" data-action="daily-checkin">ثبت حال امروز</button>`;
  return `<div class="side-stat"><span>حال امروز</span><strong>${fa(checkin.mood)}/۵</strong></div><div class="side-stat"><span>انرژی</span><strong>${fa(checkin.energy)}/۵</strong></div><p class="small-note">${esc(checkin.note || 'بدون یادداشت')}</p><button class="ghost-btn" data-action="daily-checkin">ویرایش</button>`;
}

function renderSettings() {
  const p = state.preferences;
  const tabItems = [ ['general','عمومی'], ['planning','برنامه‌ریزی'], ['backup','پشتیبان‌گیری'] ];
  const menu = `<nav class="settings-menu">${tabItems.map(([id,label]) => `<button data-action="settings-tab" data-tab="${id}" class="${settingsTab === id ? 'active' : ''}">${label}</button>`).join('')}</nav>`;
  let content = '';
  if (settingsTab === 'general') {
    content = `<form id="settings-form" data-form="settings-general"><div class="settings-section"><div class="form-field"><label>نام نمایشی</label><input class="form-control" name="name" maxlength="40" value="${esc(state.profile.name || '')}" placeholder="نامی که در داشبورد می‌بینی"></div><div class="settings-row"><div><strong>پوستهٔ برنامه</strong><small>نمای تیره، روشن یا پیروی از تنظیمات دستگاه.</small></div><select class="field" name="theme"><option value="dark" ${p.theme==='dark'?'selected':''}>تیره</option><option value="light" ${p.theme==='light'?'selected':''}>روشن</option><option value="system" ${p.theme==='system'?'selected':''}>سیستم</option></select></div><div class="settings-row"><div><strong>رنگ تأکیدی</strong><small>رنگ اصلی پنل‌ها، نمودارها و نوار پیشرفت.</small></div><div class="color-options">${[['violet','#9c8cff'],['ocean','#6ea9ff'],['sunset','#ff9b80'],['mint','#67dcb2']].map(([key,color]) => `<button type="button" class="color-option ${p.accent===key?'selected':''}" style="background:${color}" data-action="set-accent" data-color="${key}" aria-label="رنگ ${key}"></button>`).join('')}</div></div><div class="settings-row"><div><strong>هدف تمرکز روزانه</strong><small>برای محاسبهٔ پیشرفت روزانه و پیوستگی.</small></div><input class="field" name="dailyGoalMin" type="number" min="15" max="900" value="${Number(p.dailyGoalMin)}"></div><div class="form-actions"><button class="primary-btn" type="submit">ذخیرهٔ تنظیمات</button></div></div></form>`;
  } else if (settingsTab === 'planning') {
    content = `<form id="settings-form" data-form="settings-planning"><div class="settings-section"><div class="settings-row"><div><strong>شروع روز برنامه‌ریزی</strong><small>اولین ساعت مجاز برای چیدمان خودکار.</small></div><input class="field" type="time" name="dayStart" value="${esc(p.dayStart)}"></div><div class="settings-row"><div><strong>پایان روز برنامه‌ریزی</strong><small>آخرین ساعت مجاز برای چیدمان خودکار.</small></div><input class="field" type="time" name="dayEnd" value="${esc(p.dayEnd)}"></div><div class="settings-row"><div><strong>بازهٔ انرژی بالا</strong><small>برای قرار دادن کارهای سنگین‌تر در ساعت‌های مناسب‌تر.</small></div><div class="inline-actions"><input class="field" style="width:84px" type="time" name="highEnergyStart" value="${esc(p.highEnergyStart || '08:00')}"><input class="field" style="width:84px" type="time" name="highEnergyEnd" value="${esc(p.highEnergyEnd || '12:00')}"></div></div><div class="settings-row"><div><strong>حداکثر زمان برنامه‌ریزی در روز</strong><small>بیشتر از این مقدار کار زمان‌بندی نمی‌شود.</small></div><input class="field" type="number" name="maxPlanMin" min="30" max="900" value="${Number(p.maxPlanMin)}"></div><div class="settings-row"><div><strong>مدت بلوک تمرکز</strong><small>برای تقسیم کارهای طولانی و مدیریت استراحت.</small></div><input class="field" type="number" name="focusMin" min="15" max="180" value="${Number(p.focusMin)}"></div><div class="settings-row"><div><strong>استراحت بین بلوک‌ها</strong><small>زمان استراحت در زمان‌بندی هوشمند.</small></div><input class="field" type="number" name="breakMin" min="0" max="60" value="${Number(p.breakMin)}"></div><div class="settings-row"><div><strong>حاشیهٔ خالی روزانه</strong><small>بخشی از ظرفیت برای اتفاقات پیش‌بینی‌نشده رزرو می‌شود.</small></div><input class="field" type="number" name="bufferPercent" min="0" max="50" value="${Number(p.bufferPercent)}"></div><div class="form-field"><label>روزهای فعال</label><div class="inline-actions" style="flex-wrap:wrap">${[['6','شنبه'],['0','یکشنبه'],['1','دوشنبه'],['2','سه‌شنبه'],['3','چهارشنبه'],['4','پنجشنبه'],['5','جمعه']].map(([day,label]) => `<label class="soft-pill"><input type="checkbox" name="activeDays" value="${day}" ${p.activeDays.includes(Number(day))?'checked':''}> ${label}</label>`).join('')}</div><div class="form-help">در روزهای غیرفعال، چیدمان خودکار هیچ بلوکی ایجاد نمی‌کند.</div></div><div class="form-actions"><button class="primary-btn" type="submit">ذخیرهٔ برنامه‌ریزی</button></div></div></form>`;
  } else {
    content = `<div class="settings-section"><section class="panel" style="padding:14px"><div class="panel-title"><div><h3>پشتیبان‌گیری محلی</h3><p>خروجی کامل کارها، موضوع‌ها، تایمرها، اهداف و تنظیمات.</p></div>${icon('download')}</div><button class="primary-btn" data-action="export-backup">ساخت فایل پشتیبان JSON</button></section><section class="panel" style="padding:14px"><div class="panel-title"><div><h3>ارسال نسخهٔ پشتیبان به ایمیل</h3><p>فایل پشتیبان را از منوی اشتراک‌گذاری گوشی به Gmail یا ایمیل دلخواه بفرست.</p></div>✉</div><button class="secondary-btn" data-action="email-backup">${icon('download')} ساخت و اشتراک‌گذاری فایل ایمیل</button><p class="small-note">این روش رمز ایمیل را در برنامه ذخیره نمی‌کند. همگام‌سازی خودکار ابری به سرویس حساب کاربری و سرور امن نیاز دارد؛ در این نسخه، ارسال فایل پشتیبان از طریق برنامهٔ ایمیل دستگاه انجام می‌شود.</p></section><section class="panel" style="padding:14px"><div class="panel-title"><div><h3>بازیابی اطلاعات</h3><p>یک فایل پشتیبان معتبر راه ۱۸۰ را انتخاب کن.</p></div></div><label class="secondary-btn" for="import-file">انتخاب فایل پشتیبان</label><input class="hidden" id="import-file" type="file" accept="application/json,.json"><p class="small-note">بازیابی، اطلاعات فعلی را با اطلاعات فایل جایگزین می‌کند. قبل از آن نسخهٔ فعلی را صادر کن.</p></section><section class="panel" style="padding:14px"><div class="panel-title"><div><h3>مدیریت داده‌ها</h3><p>حذف کامل اطلاعات ذخیره‌شده روی این دستگاه.</p></div></div><button class="danger-btn" data-action="reset-data">پاک‌کردن همهٔ داده‌ها</button></section></div>`;
  }
  return `<div class="page-heading"><div><span class="eyebrow">تجربه را مطابق خودت تنظیم کن</span><h1>تنظیمات</h1><p>رابط، برنامه‌ریزی، رنگ‌ها و داده‌ها تحت کنترل تو هستند.</p></div></div><div class="settings-layout">${menu}<section class="panel">${content}</section></div>`;
}

function openTaskModal(task = null) {
  const editing = Boolean(task);
  const existingManual = task?.blocks?.find(block => block.kind === 'manual');
  const subjectOptions = state.subjects.map(subject => `<option value="${esc(subject.id)}" ${task?.subjectId === subject.id ? 'selected' : ''}>${esc(subject.emoji)} ${esc(subject.name)}</option>`).join('');
  showModal(`<form class="modal-content" id="task-form" data-form="task"><div class="modal-head"><h3>${editing ? 'ویرایش کار' : 'افزودن کار جدید'}</h3><button type="button" class="icon-btn" data-action="close-modal">${icon('close')}</button></div><div class="form-grid"><div class="form-field full"><label>عنوان کار *</label><input class="form-control" name="title" required maxlength="100" value="${esc(task?.title || '')}" placeholder="مثلاً تمرین درس ششم آلمانی"></div><div class="form-field"><label>موضوع مرتبط</label><select class="form-control" name="subjectId"><option value="">بدون موضوع</option>${subjectOptions}</select></div><div class="form-field"><label>دسته‌بندی</label><select class="form-control" name="category"><option ${task?.category==='درس'?'selected':''}>درس</option><option ${task?.category==='پروژه'?'selected':''}>پروژه</option><option ${task?.category==='شخصی'?'selected':''}>شخصی</option><option ${task?.category==='ورزش'?'selected':''}>ورزش</option><option ${task?.category==='کار'?'selected':''}>کار</option><option ${task?.category==='سایر'?'selected':''}>سایر</option></select></div><div class="form-field"><label>مدت تخمینی (دقیقه)</label><input class="form-control" type="number" name="durationMin" min="5" max="1000" value="${Number(task?.durationMin || 50)}"></div><div class="form-field"><label>موعد انجام</label><input class="form-control" type="date" name="deadline" value="${esc(task?.deadline || '')}"></div><div class="form-field"><label>اولویت</label><select class="form-control" name="priority"><option value="low" ${task?.priority==='low'?'selected':''}>کم</option><option value="normal" ${!task || task.priority==='normal'?'selected':''}>معمولی</option><option value="high" ${task?.priority==='high'?'selected':''}>زیاد</option><option value="urgent" ${task?.priority==='urgent'?'selected':''}>فوری</option></select></div><div class="form-field"><label>اهمیت (۱ تا ۵)</label><input class="form-control" type="number" name="importance" min="1" max="5" value="${Number(task?.importance || 3)}"></div><div class="form-field"><label>سطح انرژی لازم</label><select class="form-control" name="energy"><option value="low" ${task?.energy==='low'?'selected':''}>کم</option><option value="medium" ${!task || task.energy==='medium'?'selected':''}>متوسط</option><option value="high" ${task?.energy==='high'?'selected':''}>زیاد</option></select></div><div class="form-field"><label>تاریخ زمان‌بندی دستی</label><input class="form-control" type="date" name="manualDate" value="${esc(existingManual?.date || '')}"></div><div class="form-field"><label>ساعت شروع دستی</label><input class="form-control" type="time" name="manualStart" value="${esc(existingManual?.start || '')}"></div><div class="form-field full"><label>توضیحات</label><textarea class="form-control" name="description" maxlength="600" placeholder="خروجی مشخص این کار چیست؟">${esc(task?.description || '')}</textarea></div><div class="form-field full"><label class="small-note"><input type="checkbox" name="pinned" ${task?.pinned?'checked':''}> این کار را در اولویت بالاتر نگه دار.</label></div></div><div class="form-actions"><button type="button" class="ghost-btn" data-action="close-modal">انصراف</button><button type="submit" class="primary-btn">${editing ? 'ذخیرهٔ تغییرات' : 'افزودن کار'}</button></div><input type="hidden" name="id" value="${esc(task?.id || '')}"></form>`);
}

function openSubjectModal(subject = null) {
  const editing = Boolean(subject);
  showModal(`<form class="modal-content" id="subject-form" data-form="subject"><div class="modal-head"><h3>${editing ? 'ویرایش موضوع' : 'موضوع جدید'}</h3><button type="button" class="icon-btn" data-action="close-modal">${icon('close')}</button></div><div class="form-grid"><div class="form-field full"><label>نام موضوع *</label><input class="form-control" name="name" required maxlength="60" value="${esc(subject?.name || '')}" placeholder="مثلاً زبان آلمانی"></div><div class="form-field"><label>نماد یا ایموجی</label><input class="form-control" name="emoji" maxlength="8" value="${esc(subject?.emoji || '📘')}" placeholder="📘"></div><div class="form-field"><label>رنگ موضوع</label><input class="form-control" name="color" type="color" value="${esc(subject?.color || '#9b8cff')}" style="padding:4px;height:40px"></div><div class="form-field"><label>هدف هفتگی (دقیقه)</label><input class="form-control" type="number" name="weeklyTargetMin" min="0" max="10000" value="${Number(subject?.weeklyTargetMin || 0)}"></div><div class="form-field full"><label>توضیحات (اختیاری)</label><textarea class="form-control" name="description" maxlength="300" placeholder="منابع، سطح یا هدف این موضوع">${esc(subject?.description || '')}</textarea></div></div><div class="form-actions"><button type="button" class="ghost-btn" data-action="close-modal">انصراف</button><button type="submit" class="primary-btn">${editing ? 'ذخیره' : 'ساخت موضوع'}</button></div><input type="hidden" name="id" value="${esc(subject?.id || '')}"></form>`);
}

function openGoalModal(goal = null) {
  const editing = Boolean(goal);
  showModal(`<form class="modal-content" data-form="goal"><div class="modal-head"><h3>${editing ? 'ویرایش هدف' : 'ساخت هدف'}</h3><button type="button" class="icon-btn" data-action="close-modal">${icon('close')}</button></div><div class="form-grid"><div class="form-field full"><label>عنوان هدف *</label><input class="form-control" name="title" required maxlength="80" value="${esc(goal?.title || '')}" placeholder="مثلاً ۲۰ ساعت مطالعه در هفته"></div><div class="form-field"><label>بازه</label><select class="form-control" name="level"><option value="weekly" ${!goal || goal.level==='weekly'?'selected':''}>هفتگی</option><option value="monthly" ${goal?.level==='monthly'?'selected':''}>ماهانه</option></select></div><div class="form-field"><label>نوع اندازه‌گیری</label><select class="form-control" name="metric"><option value="minutes" ${!goal || goal.metric==='minutes'?'selected':''}>زمان مطالعه (دقیقه)</option><option value="tasks" ${goal?.metric==='tasks'?'selected':''}>تعداد کار تکمیل‌شده</option><option value="manual" ${goal?.metric==='manual'?'selected':''}>پیشرفت دستی</option></select></div><div class="form-field"><label>مقدار هدف</label><input class="form-control" name="target" type="number" min="1" max="100000" value="${Number(goal?.target || 600)}"></div><div class="form-field"><label>واحد (برای حالت دستی)</label><input class="form-control" name="unit" maxlength="20" value="${esc(goal?.unit || 'مرحله')}"></div><div class="form-field full"><p class="form-help">هدف‌های زمان مطالعه و تعداد کار از داده‌های واقعی محاسبه می‌شوند؛ هدف دستی را خودت به‌روزرسانی می‌کنی.</p></div></div><div class="form-actions"><button type="button" class="ghost-btn" data-action="close-modal">انصراف</button><button type="submit" class="primary-btn">${editing ? 'ذخیرهٔ هدف' : 'ثبت هدف'}</button></div><input type="hidden" name="id" value="${esc(goal?.id || '')}"></form>`);
}

function openHabitModal(habit = null) {
  const editing = Boolean(habit);
  showModal(`<form class="modal-content" data-form="habit"><div class="modal-head"><h3>${editing ? 'ویرایش عادت' : 'عادت جدید'}</h3><button type="button" class="icon-btn" data-action="close-modal">${icon('close')}</button></div><div class="form-grid"><div class="form-field full"><label>نام عادت *</label><input class="form-control" name="title" required maxlength="60" value="${esc(habit?.title || '')}" placeholder="مثلاً مرور لغات روزانه"></div><div class="form-field"><label>نماد</label><input class="form-control" name="emoji" maxlength="8" value="${esc(habit?.emoji || '✦')}"></div><div class="form-field"><label>رنگ</label><input class="form-control" name="color" type="color" value="${esc(habit?.color || '#72dfd0')}" style="height:40px;padding:4px"></div></div><div class="form-actions"><button type="button" class="ghost-btn" data-action="close-modal">انصراف</button><button type="submit" class="primary-btn">${editing ? 'ذخیرهٔ عادت' : 'ساخت عادت'}</button></div><input type="hidden" name="id" value="${esc(habit?.id || '')}"></form>`);
}

function openCheckinModal() {
  const old = state.checkins.find(item => item.date === today()) || {};
  showModal(`<form class="modal-content" data-form="checkin"><div class="modal-head"><h3>حال و انرژی امروز</h3><button type="button" class="icon-btn" data-action="close-modal">${icon('close')}</button></div><div class="form-grid"><div class="form-field"><label>حال کلی (۱ تا ۵)</label><input class="form-control" name="mood" type="number" min="1" max="5" value="${Number(old.mood || 3)}"></div><div class="form-field"><label>سطح انرژی (۱ تا ۵)</label><input class="form-control" name="energy" type="number" min="1" max="5" value="${Number(old.energy || 3)}"></div><div class="form-field full"><label>یادداشت کوتاه</label><textarea class="form-control" name="note" maxlength="300" placeholder="چه چیزی امروز روی انرژی یا تمرکزت اثر گذاشت؟">${esc(old.note || '')}</textarea></div></div><p class="form-help">این داده برای شناخت الگوهای شخصی است و هیچ نمره یا قضاوتی به تو نمی‌دهد.</p><div class="form-actions"><button type="button" class="ghost-btn" data-action="close-modal">انصراف</button><button type="submit" class="primary-btn">ثبت</button></div></form>`);
}

function openWeeklyReviewModal() {
  const weekStart = startOfWeek(today());
  const old = state.reviews.find(review => review.weekStart === weekStart) || {};
  const studySeconds = state.sessions.filter(s => s.date >= weekStart && s.date <= addDays(weekStart, 6)).reduce((sum, s) => sum + s.elapsedSeconds, 0);
  const completedTasks = state.tasks.filter(t => t.status === 'done' && t.completedAt?.slice(0,10) >= weekStart && t.completedAt?.slice(0,10) <= addDays(weekStart,6)).length;
  const completedHabits = state.habitLogs.filter(log => log.date >= weekStart && log.date <= addDays(weekStart,6) && log.done).length;
  showModal(`<form class="modal-content" data-form="review"><div class="modal-head"><h3>مرور هفتگی</h3><button type="button" class="icon-btn" data-action="close-modal">${icon('close')}</button></div><div class="review-stats"><div><strong>${minutesLabel(Math.floor(studySeconds / 60))}</strong><small>مطالعهٔ ثبت‌شده</small></div><div><strong>${fa(completedTasks)}</strong><small>کار تکمیل‌شده</small></div><div><strong>${fa(completedHabits)}</strong><small>عادت انجام‌شده</small></div></div><div class="form-grid"><div class="form-field full"><label>این هفته چه چیزی خوب پیش رفت؟</label><textarea class="form-control" name="good" maxlength="500">${esc(old.good || '')}</textarea></div><div class="form-field full"><label>بزرگ‌ترین مانع چه بود؟</label><textarea class="form-control" name="blocker" maxlength="500">${esc(old.blocker || '')}</textarea></div><div class="form-field full"><label>برنامهٔ اگر ـ آنگاه برای هفتهٔ بعد</label><textarea class="form-control" name="ifThen" maxlength="500" placeholder="اگر ساعت ۹ شد و هنوز شروع نکرده بودم، آنگاه فقط ۱۰ دقیقه از درس را شروع می‌کنم.">${esc(old.ifThen || '')}</textarea><p class="form-help">موقعیت مشخص + اقدام مشخص؛ نه صرفاً یک آرزو.</p></div></div><div class="form-actions"><button type="button" class="ghost-btn" data-action="close-modal">انصراف</button><button type="submit" class="primary-btn">ذخیرهٔ مرور</button></div></form>`);
}

function openTimerSettingsModal() {
  showModal(`<form class="modal-content" data-form="timer-settings"><div class="modal-head"><h3>تنظیم بازه‌های تمرکز</h3><button type="button" class="icon-btn" data-action="close-modal">${icon('close')}</button></div><div class="form-grid"><div class="form-field"><label>مدت تمرکز (دقیقه)</label><input class="form-control" name="focusMin" type="number" min="5" max="180" value="${Number(state.preferences.focusMin || 50)}"></div><div class="form-field"><label>استراحت کوتاه (دقیقه)</label><input class="form-control" name="breakMin" type="number" min="1" max="60" value="${Number(state.preferences.breakMin || 10)}"></div></div><p class="form-help">هیچ طول بازه‌ای برای همه بهترین نیست. این مقادیر نقطهٔ شروع‌اند و باید براساس تجربهٔ خودت تغییر کنند.</p><div class="form-actions"><button type="button" class="ghost-btn" data-action="close-modal">انصراف</button><button type="submit" class="primary-btn">ذخیره</button></div></form>`);
}

function openSessionNoteModal() {
  if (!state.timer) return toast('جلسهٔ فعالی برای یادداشت وجود ندارد.', 'error');
  showModal(`<form class="modal-content" data-form="session-note"><div class="modal-head"><h3>یادداشت جلسهٔ جاری</h3><button type="button" class="icon-btn" data-action="close-modal">${icon('close')}</button></div><div class="form-field"><label>چه چیزی در این جلسه انجام دادی؟</label><textarea class="form-control" name="note" maxlength="500" placeholder="مثلاً ۱۵ واژه مرور شد و تمرین شنیداری انجام شد.">${esc(state.timer.note || '')}</textarea></div><div class="form-actions"><button type="button" class="ghost-btn" data-action="close-modal">انصراف</button><button type="submit" class="primary-btn">ذخیره یادداشت</button></div></form>`);
}


function openSessionEditModal(session) {
  if (!session) return;
  showModal(`<form class="modal-content" data-form="edit-session"><div class="modal-head"><h3>اصلاح سابقهٔ مطالعه</h3><button type="button" class="icon-btn" data-action="close-modal">${icon('close')}</button></div><div class="form-grid"><div class="form-field"><label>تاریخ جلسه</label><input class="form-control" type="date" name="date" value="${esc(session.date)}"></div><div class="form-field"><label>مدت جلسه (دقیقه)</label><input class="form-control" type="number" name="minutes" min="1" max="1440" value="${Math.max(1, Math.round(session.elapsedSeconds / 60))}"></div><div class="form-field full"><label>یادداشت</label><textarea class="form-control" name="note" maxlength="500">${esc(session.note || '')}</textarea></div></div><input type="hidden" name="id" value="${esc(session.id)}"><div class="form-actions"><button type="button" class="ghost-btn" data-action="close-modal">انصراف</button><button type="submit" class="primary-btn">ذخیرهٔ اصلاحات</button></div></form>`);
}

function openSubjectHistory(id) {
  const subject = findSubject(id);
  if (!subject) return;
  const sessions = state.sessions.filter(session => session.subjectId === id).sort((a,b) => (b.endedAt || '').localeCompare(a.endedAt || ''));
  showModal(`<div class="modal-content"><div class="modal-head"><div><h3>${esc(subject.emoji)} ${esc(subject.name)}</h3><p class="small-note">تاریخچهٔ جلسات این موضوع</p></div><button type="button" class="icon-btn" data-action="close-modal">${icon('close')}</button></div>${sessions.length ? `<div class="task-list">${sessions.slice(0,30).map(session => `<div class="timer-log-item"><div><strong>${fmtDate(session.date, { day:'numeric', month:'long', year:'numeric' })}</strong><small>${session.note ? esc(session.note) : 'بدون یادداشت'}</small></div><b>${timeLabel(session.elapsedSeconds)}</b></div>`).join('')}</div>` : `<p class="small-note">برای این موضوع هنوز جلسه‌ای ثبت نشده است.</p>`}<div class="form-actions"><button class="primary-btn" data-action="close-modal">بستن</button></div></div>`);
}

let selectedTimerMode = 'stopwatch';
function startTimer(subjectId, mode = selectedTimerMode) {
  const subject = findSubject(subjectId);
  if (!subject) {
    toast('ابتدا یک موضوع مطالعه بساز.', 'error');
    openSubjectModal();
    return;
  }
  if (state.timer) {
    if (state.timer.subjectId === subjectId) {
      if (state.timer.status === 'paused') resumeTimer();
      else toast('تایمر این موضوع در حال اجراست.');
      return;
    }
    const confirmSwitch = confirm(`تایمر «${state.timer.subjectName}» فعال است. می‌خواهی آن جلسه ثبت شود و تایمر «${subject.name}» شروع شود؟`);
    if (!confirmSwitch) return;
    stopTimer(false);
  }
  if (mode === 'pomodoro') prepareTimerAlert();
  const now = new Date();
  state.timer = {
    id: uid('session'), subjectId, subjectName: subject.name,
    date: localDateKey(now), startedAt: now.toISOString(),
    segmentStartedAt: Date.now(), elapsedSeconds: 0,
    status: 'running', mode,
    plannedSeconds: mode === 'pomodoro' ? Number(state.preferences.focusMin || 50) * 60 : 0,
    note: ''
  };
  persist();
  focusSubjectId = subjectId;
  selectedTimerMode = mode;
  toast(`جلسهٔ «${subject.name}» شروع شد.`);
  render();
}

let alertAudio = null;
// Must run from a tap: Android only allows permission prompts and audio after a user gesture.
function prepareTimerAlert() {
  if ('Notification' in window && Notification.permission === 'default') {
    Promise.resolve(Notification.requestPermission()).catch(() => {});
  }
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (Ctx) { alertAudio ||= new Ctx(); alertAudio.resume(); }
  } catch { /* audio unavailable */ }
}

async function sendTimerAlert(body) {
  navigator.vibrate?.([400, 150, 400, 150, 400]);
  try {
    if (alertAudio) {
      [0, 0.35, 0.7].forEach(offset => {
        const osc = alertAudio.createOscillator();
        const gain = alertAudio.createGain();
        const at = alertAudio.currentTime + offset;
        osc.frequency.value = 880;
        gain.gain.setValueAtTime(0.25, at);
        gain.gain.exponentialRampToValueAtTime(0.001, at + 0.25);
        osc.connect(gain).connect(alertAudio.destination);
        osc.start(at); osc.stop(at + 0.25);
      });
    }
  } catch { /* audio unavailable */ }
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const options = { body, icon: './icon-192.png', tag: 'rah180-timer', renotify: true, vibrate: [400, 150, 400] };
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    if (registration) await registration.showNotification('راه ۱۸۰', options);
    else new Notification('راه ۱۸۰', options);
  } catch { /* notification unavailable */ }
}

function pauseTimer() {
  if (!state.timer || state.timer.status !== 'running') return;
  state.timer.elapsedSeconds = getSessionSeconds(state.timer);
  state.timer.segmentStartedAt = null;
  state.timer.status = 'paused';
  persist();
  render();
}
function resumeTimer() {
  if (!state.timer || state.timer.status !== 'paused') return;
  if (state.timer.mode === 'pomodoro') prepareTimerAlert();
  state.timer.segmentStartedAt = Date.now();
  state.timer.status = 'running';
  persist();
  render();
}
function stopTimer(showToast = true) {
  if (!state.timer) return;
  const timer = state.timer;
  const seconds = getSessionSeconds(timer);
  if (seconds > 0) {
    state.sessions.push({
      id: timer.id, subjectId: timer.subjectId, subjectName: timer.subjectName,
      date: timer.date, startedAt: timer.startedAt,
      endedAt: new Date().toISOString(), elapsedSeconds: seconds,
      mode: timer.mode, note: timer.note || '', status: 'complete'
    });
  }
  state.timer = null;
  persist();
  if (showToast) toast(seconds > 0 ? `جلسه ثبت شد: ${timeLabel(seconds)}` : 'جلسهٔ خالی ذخیره نشد.');
  render();
}

function runAutoPlan() {
  if (!getPendingTasks().length) return toast('کار بازی برای زمان‌بندی وجود ندارد.', 'error');
  if (plannerMode === 'day' && plannerDate < today()) return toast('برای روزهای گذشته چیدمان جدید ایجاد نمی‌شود.', 'error');
  const periodStart = plannerMode === 'week' ? startOfWeek(plannerDate) : plannerMode === 'month' ? startOfPersianMonth(plannerDate) : plannerDate;
  const samePeriod = plannerMode === 'week' ? startOfWeek(today()) === periodStart : plannerMode === 'month' ? startOfPersianMonth(today()) === periodStart : plannerDate === today();
  if ((plannerMode === 'week' && periodStart < startOfWeek(today())) || (plannerMode === 'month' && periodStart < startOfPersianMonth(today()))) return toast('برای دوره‌های گذشته چیدمان جدید ایجاد نمی‌شود.', 'error');
  const planAnchor = samePeriod ? today() : periodStart;
  const result = generatePlan(state.tasks, state.preferences, plannerMode, planAnchor);
  state.tasks = result.tasks;
  state.planMeta = { date: today(), horizon: plannerMode, totalMinutes: result.totalMinutes, unscheduledCount: result.unscheduled.length, unscheduled: result.unscheduled.map(item => ({ ...item, title: state.tasks.find(task => task.id === item.taskId)?.title || 'کار بدون عنوان' })), conflicts: result.conflicts };
  persist();
  render();
  const notPlaced = result.unscheduled.length;
  toast(`${fa(result.planned.length)} کار زمان‌بندی شد؛ ${notPlaced ? `${fa(notPlaced)} کار به‌دلیل کمبود ظرفیت جا نشد.` : 'ظرفیت به‌صورت کامل بررسی شد.'}`, notPlaced ? 'error' : 'success');
}

function backupPayload() {
  const payload = deepClone(state);
  if (payload.timer) {
    const seconds = getSessionSeconds(payload.timer);
    if (seconds > 0) payload.sessions.push({
      id: payload.timer.id, subjectId: payload.timer.subjectId, subjectName: payload.timer.subjectName,
      date: payload.timer.date, startedAt: payload.timer.startedAt, endedAt: new Date().toISOString(),
      elapsedSeconds: seconds, mode: payload.timer.mode, note: payload.timer.note || '', status: 'interrupted-backup'
    });
  }
  payload.timer = null;
  payload.backupCreatedAt = new Date().toISOString();
  payload.version = APP_VERSION;
  return payload;
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1200);
}

async function exportBackup(shareToEmail = false) {
  const date = today();
  const filename = `rah180-backup-${date}.json`;
  const blob = new Blob([JSON.stringify(backupPayload(), null, 2)], { type: 'application/json' });
  const file = new File([blob], filename, { type: 'application/json' });
  if (shareToEmail && navigator.share && (!navigator.canShare || navigator.canShare({ files: [file] }))) {
    try {
      await navigator.share({ title: 'نسخهٔ پشتیبان راه ۱۸۰', text: 'فایل پشتیبان اطلاعات برنامهٔ راه ۱۸۰', files: [file] });
      toast('منوی اشتراک‌گذاری باز شد؛ ایمیل را انتخاب و فایل را ارسال کن.');
      return;
    } catch (error) {
      if (error?.name === 'AbortError') return;
      console.warn('Share failed; falling back to download.', error);
    }
  }
  downloadBlob(blob, filename);
  toast(shareToEmail ? 'فایل دانلود شد؛ آن را به ایمیل خود پیوست کن.' : 'فایل پشتیبان دانلود شد.');
}

async function importBackup(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const imported = sanitizeImportedState(parsed);
    if (!confirm('تمام اطلاعات فعلی با اطلاعات فایل پشتیبان جایگزین می‌شوند. ادامه می‌دهی؟')) return;
    state = { ...freshState(), ...imported, timer: null };
    persist();
    navigate('dashboard');
    toast('اطلاعات با موفقیت بازیابی شد.');
  } catch (error) {
    toast(error.message || 'فایل پشتیبان قابل بازیابی نیست.', 'error');
  }
}


function shiftPersianMonth(dateKey, amount) {
  const parts = persianDateParts(dateKey);
  const currentStart = startOfPersianMonth(dateKey);
  const nextStart = amount > 0
    ? addDays(currentStart, daysInPersianMonth(dateKey))
    : startOfPersianMonth(addDays(currentStart, -1));
  const nextCount = daysInPersianMonth(nextStart);
  return addDays(nextStart, Math.min(parts.day, nextCount) - 1);
}


function handleClick(event) {
  const viewButton = event.target.closest('[data-view]');
  if (viewButton) { navigate(viewButton.dataset.view); return; }
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const { action, id } = button.dataset;
  switch (action) {
    case 'close-modal': closeModal(); break;
    case 'add-task': openTaskModal(); break;
    case 'edit-task': openTaskModal(state.tasks.find(item => item.id === id)); break;
    case 'add-subject': openSubjectModal(); break;
    case 'edit-subject': openSubjectModal(findSubject(id)); break;
    case 'delete-subject': {
      const subject = findSubject(id);
      if (!subject) break;
      if (confirm(`موضوع «${subject.name}» حذف شود؟ سوابق مطالعه حفظ می‌شوند.`)) {
        state.subjects = state.subjects.filter(item => item.id !== id);
        state.tasks = state.tasks.map(task => task.subjectId === id ? { ...task, subjectId: '' } : task);
        if (state.timer?.subjectId === id) stopTimer(false);
        persist(); render(); toast('موضوع حذف شد؛ سوابق قبلی باقی ماندند.');
      }
      break;
    }
    case 'toggle-task': {
      const task = state.tasks.find(item => item.id === id);
      if (!task) break;
      task.status = task.status === 'done' ? 'todo' : 'done';
      task.completedAt = task.status === 'done' ? new Date().toISOString() : null;
      persist(); render();
      break;
    }
    case 'delete-task':
      if (confirm('این کار حذف شود؟')) { state.tasks = state.tasks.filter(item => item.id !== id); persist(); render(); toast('کار حذف شد.'); }
      break;
    case 'start-subject': startTimer(id, 'stopwatch'); break;
    case 'subject-history': openSubjectHistory(id); break;
    case 'timer-start': {
      const select = $('#focus-subject');
      const subjectId = select?.value || state.timer?.subjectId || focusSubjectId || state.subjects[0]?.id;
      startTimer(subjectId, selectedTimerMode);
      break;
    }
    case 'timer-pause': pauseTimer(); break;
    case 'timer-stop': stopTimer(); break;
    case 'timer-mode-toggle':
      selectedTimerMode = selectedTimerMode === 'stopwatch' ? 'pomodoro' : 'stopwatch';
      toast(selectedTimerMode === 'pomodoro' ? 'حالت پومودورو انتخاب شد.' : 'حالت کرنومتر آزاد انتخاب شد.');
      render();
      break;
    case 'timer-mode':
      selectedTimerMode = button.dataset.mode;
      if (state.timer) toast('تغییر حالت برای جلسهٔ بعد اعمال می‌شود.');
      else toast(selectedTimerMode === 'pomodoro' ? 'پومودورو انتخاب شد.' : 'کرنومتر آزاد انتخاب شد.');
      render();
      break;
    case 'edit-timer-settings': openTimerSettingsModal(); break;
    case 'session-note': openSessionNoteModal(); break;
    case 'edit-session': openSessionEditModal(state.sessions.find(item => item.id === id)); break;
    case 'delete-session':
      if (confirm('این رکورد مطالعه حذف شود؟')) { state.sessions = state.sessions.filter(item => item.id !== id); persist(); render(); toast('رکورد حذف شد.'); }
      break;
    case 'planner-mode': plannerMode = button.dataset.mode; render(); break;
    case 'planner-shift': {
      const dir = Number(button.dataset.dir || 1);
      plannerDate = plannerMode === 'month' ? shiftPersianMonth(plannerDate, dir) : addDays(plannerDate, dir * (plannerMode === 'week' ? 7 : 1));
      render(); break;
    }
    case 'planner-today': plannerDate = today(); render(); break;
    case 'select-plan-day': plannerDate = button.dataset.date; plannerMode = 'day'; render(); break;
    case 'auto-plan': runAutoPlan(); break;
    case 'add-goal': openGoalModal(); break;
    case 'edit-goal': openGoalModal(state.goals.find(item => item.id === id)); break;
    case 'delete-goal': if (confirm('این هدف حذف شود؟')) { state.goals = state.goals.filter(item => item.id !== id); persist(); render(); } break;
    case 'add-habit': openHabitModal(); break;
    case 'edit-habit': openHabitModal(state.habits.find(item => item.id === id)); break;
    case 'delete-habit':
      if (confirm('این عادت حذف شود؟')) { state.habits = state.habits.filter(item => item.id !== id); state.habitLogs = state.habitLogs.filter(item => item.habitId !== id); persist(); render(); }
      break;
    case 'toggle-habit': {
      const key = button.dataset.date;
      const old = state.habitLogs.find(log => log.habitId === id && log.date === key);
      if (old) old.done = !old.done;
      else state.habitLogs.push({ id: uid('habitlog'), habitId: id, date: key, done: true });
      persist(); render(); break;
    }
    case 'goal-progress': {
      const goal = state.goals.find(item => item.id === id);
      if (goal) { goal.progress = clamp(Number(goal.progress || 0) + Number(button.dataset.step || 1), 0, Number(goal.target || 100000)); persist(); render(); }
      break;
    }
    case 'weekly-review': openWeeklyReviewModal(); break;
    case 'daily-checkin': openCheckinModal(); break;
    case 'settings-tab': settingsTab = button.dataset.tab; render(); break;
    case 'set-accent': state.preferences.accent = button.dataset.color; persist(); render(); toast('رنگ برنامه تغییر کرد.'); break;
    case 'export-backup': exportBackup(false); break;
    case 'email-backup': exportBackup(true); break;
    case 'reset-data':
      if (confirm('تمام داده‌های راه ۱۸۰ از این دستگاه حذف می‌شوند. این کار قابل بازگشت نیست. ابتدا نسخهٔ پشتیبان تهیه کرده‌ای؟')) {
        if (state.timer) stopTimer(false);
        localStorage.removeItem(STORAGE_KEY);
        state = freshState(); persist(); navigate('dashboard'); toast('اطلاعات دستگاه پاک شد.');
      }
      break;
  }
}

function handleSubmit(event) {
  const form = event.target.closest('form[data-form]');
  if (!form) return;
  event.preventDefault();
  const type = form.dataset.form;
  const data = new FormData(form);
  const get = name => data.get(name);
  const getNumber = (name, fallback = 0) => clamp(Number(get(name) ?? fallback), 0, 100000);
  switch (type) {
    case 'task': {
      const title = String(get('title') || '').trim();
      if (!title) return toast('عنوان کار را وارد کن.', 'error');
      const id = String(get('id') || '');
      const old = state.tasks.find(item => item.id === id);
      const durationMin = clamp(getNumber('durationMin', 50), 5, 1000);
      const manualDate = String(get('manualDate') || '');
      const manualStart = String(get('manualStart') || '');
      let blocks = (old?.blocks || []).filter(block => block.kind === 'manual');
      if (manualDate && manualStart) {
        const start = toMinutes(manualStart);
        const minutes = Math.min(durationMin, Math.max(0, 1439 - start));
        if (minutes > 0) blocks = [{ id: `${id || 'new'}_manual`, date: manualDate, start: fromMinutes(start), end: fromMinutes(start + minutes), minutes, kind: 'manual' }];
      } else if (manualDate && !manualStart && !get('deadline')) {
        // A date without a time is treated as a due date, not a hard calendar block.
      }
      const task = {
        ...(old || {}), id: id || uid('task'), title,
        description: String(get('description') || '').trim(), subjectId: String(get('subjectId') || ''),
        category: String(get('category') || 'شخصی'), durationMin,
        deadline: String(get('deadline') || (manualDate || '')),
        priority: String(get('priority') || 'normal'), importance: clamp(getNumber('importance', 3), 1, 5),
        energy: String(get('energy') || 'medium'), status: old?.status || 'todo',
        pinned: data.has('pinned'), blocks, updatedAt: new Date().toISOString()
      };
      if (old) state.tasks = state.tasks.map(item => item.id === id ? task : item);
      else { task.createdAt = new Date().toISOString(); state.tasks.unshift(task); }
      persist(); closeModal(); render(); toast(old ? 'تغییرات کار ذخیره شد.' : 'کار جدید اضافه شد.');
      break;
    }
    case 'subject': {
      const name = String(get('name') || '').trim();
      if (!name) return toast('نام موضوع را وارد کن.', 'error');
      const id = String(get('id') || '');
      const old = findSubject(id);
      const subject = { ...(old || {}), id: id || uid('subject'), name,
        emoji: String(get('emoji') || '📘').trim().slice(0, 8),
        color: String(get('color') || '#9b8cff'),
        weeklyTargetMin: clamp(getNumber('weeklyTargetMin'), 0, 10000),
        description: String(get('description') || '').trim(), createdAt: old?.createdAt || new Date().toISOString() };
      if (old) state.subjects = state.subjects.map(item => item.id === id ? subject : item);
      else state.subjects.push(subject);
      persist(); closeModal(); render(); toast(old ? 'موضوع ویرایش شد.' : 'موضوع اضافه شد.');
      break;
    }
    case 'goal': {
      const level = String(get('level') || 'weekly');
      const id = String(get('id') || '');
      const old = state.goals.find(item => item.id === id);
      const goal = { ...(old || {}), id: id || uid('goal'), title: String(get('title') || '').trim(), level,
        metric: String(get('metric') || 'minutes'), target: clamp(getNumber('target', 600), 1, 100000),
        unit: String(get('unit') || 'واحد'), progress: old?.progress || 0,
        periodKey: old && old.level === level ? old.periodKey : (level === 'weekly' ? startOfWeek(today()) : startOfPersianMonth(today())), createdAt: old?.createdAt || new Date().toISOString() };
      if (old) state.goals = state.goals.map(item => item.id === id ? goal : item); else state.goals.push(goal);
      persist(); closeModal(); render(); toast(old ? 'هدف ویرایش شد.' : 'هدف ثبت شد.');
      break;
    }
    case 'habit': {
      const title = String(get('title') || '').trim();
      if (!title) return toast('نام عادت را وارد کن.', 'error');
      const id = String(get('id') || '');
      const old = state.habits.find(item => item.id === id);
      const habit = { ...(old || {}), id: id || uid('habit'), title, emoji: String(get('emoji') || '✦').slice(0,8), color: String(get('color') || '#72dfd0'), createdAt: old?.createdAt || new Date().toISOString() };
      if (old) state.habits = state.habits.map(item => item.id === id ? habit : item); else state.habits.push(habit);
      persist(); closeModal(); render(); toast(old ? 'عادت ویرایش شد.' : 'عادت جدید ساخته شد.');
      break;
    }
    case 'checkin': {
      const value = { date: today(), mood: clamp(getNumber('mood', 3), 1, 5), energy: clamp(getNumber('energy', 3), 1, 5), note: String(get('note') || '').trim() };
      const existing = state.checkins.findIndex(item => item.date === today());
      if (existing >= 0) state.checkins[existing] = value; else state.checkins.push(value);
      persist(); closeModal(); render(); toast('ثبت حال امروز ذخیره شد.');
      break;
    }
    case 'review': {
      const weekStart = startOfWeek(today());
      const review = {
        weekStart, good: String(get('good') || '').trim(), blocker: String(get('blocker') || '').trim(),
        ifThen: String(get('ifThen') || '').trim(),
        studySeconds: state.sessions.filter(s => s.date >= weekStart && s.date <= addDays(weekStart,6)).reduce((sum,s) => sum + s.elapsedSeconds,0),
        completedTasks: state.tasks.filter(t => t.status==='done' && t.completedAt?.slice(0,10) >= weekStart && t.completedAt?.slice(0,10) <= addDays(weekStart,6)).length,
        completedHabits: state.habitLogs.filter(log => log.date >= weekStart && log.date <= addDays(weekStart,6) && log.done).length,
        updatedAt: new Date().toISOString()
      };
      const index = state.reviews.findIndex(item => item.weekStart === weekStart);
      if (index >= 0) state.reviews[index] = review; else state.reviews.push(review);
      persist(); closeModal(); render(); toast('مرور هفتگی ذخیره شد.');
      break;
    }
    case 'edit-session': {
      const session = state.sessions.find(item => item.id === String(get('id') || ''));
      if (session) { session.date = String(get('date') || session.date); session.elapsedSeconds = clamp(getNumber('minutes', 1), 1, 1440) * 60; session.note = String(get('note') || '').trim(); }
      persist(); closeModal(); render(); toast('سابقهٔ مطالعه اصلاح شد.');
      break;
    }
    case 'session-note':
      if (state.timer) { state.timer.note = String(get('note') || '').trim(); persist(); }
      closeModal(); render(); toast('یادداشت جلسه ذخیره شد.');
      break;
    case 'timer-settings':
      state.preferences.focusMin = clamp(getNumber('focusMin', 50), 5, 180);
      state.preferences.breakMin = clamp(getNumber('breakMin', 10), 1, 60);
      persist(); closeModal(); render(); toast('تنظیم بازه‌ها ذخیره شد.');
      break;
    case 'settings-general':
      state.profile.name = String(get('name') || '').trim().slice(0,40) || 'برنامه‌ریز من';
      state.preferences.theme = String(get('theme') || 'dark');
      state.preferences.dailyGoalMin = clamp(getNumber('dailyGoalMin', 180), 15, 900);
      persist(); closeModal(); render(); toast('تنظیمات عمومی ذخیره شد.');
      break;
    case 'settings-planning': {
      const dayStart = String(get('dayStart') || '07:00');
      const dayEnd = String(get('dayEnd') || '22:00');
      if (toMinutes(dayEnd) <= toMinutes(dayStart)) return toast('ساعت پایان باید بعد از ساعت شروع باشد.', 'error');
      const highEnergyStart = String(get('highEnergyStart') || '08:00');
      const highEnergyEnd = String(get('highEnergyEnd') || '12:00');
      if (toMinutes(highEnergyEnd) <= toMinutes(highEnergyStart)) return toast('پایان بازهٔ انرژی باید بعد از شروع آن باشد.', 'error');
      const activeDays = data.getAll('activeDays').map(Number).filter(n => n >= 0 && n <= 6);
      if (!activeDays.length) return toast('حداقل یک روز فعال انتخاب کن.', 'error');
      state.preferences.dayStart = dayStart;
      state.preferences.dayEnd = dayEnd;
      state.preferences.highEnergyStart = highEnergyStart;
      state.preferences.highEnergyEnd = highEnergyEnd;
      state.preferences.maxPlanMin = clamp(getNumber('maxPlanMin', 360), 30, 900);
      state.preferences.focusMin = clamp(getNumber('focusMin', 50), 15, 180);
      state.preferences.breakMin = clamp(getNumber('breakMin', 10), 0, 60);
      state.preferences.bufferPercent = clamp(getNumber('bufferPercent', 20), 0, 50);
      state.preferences.activeDays = [...new Set(activeDays)];
      persist(); closeModal(); render(); toast('ظرفیت و تنظیمات زمان‌بندی ذخیره شد.');
      break;
    }
  }
}

function handleChange(event) {
  if (event.target.id === 'import-file') {
    const file = event.target.files?.[0];
    if (file) importBackup(file);
  }
  if (event.target.id === 'focus-subject') focusSubjectId = event.target.value;
}

function handleKeydown(event) {
  if (event.key === 'Escape' && modal.open) closeModal();
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault(); openTaskModal();
  }
  if (event.key === 'Enter' && event.target === $('#focus-subject')) {
    focusSubjectId = event.target.value;
  }
}

function tick() {
  if (!state.timer || state.timer.status !== 'running') return;
  const elapsed = getSessionSeconds(state.timer);
  if (state.timer.mode === 'pomodoro' && state.timer.plannedSeconds > 0 && elapsed >= state.timer.plannedSeconds && !state.timer.alerted) {
    const subjectName = state.timer.subjectName;
    state.timer.alerted = true;
    pauseTimer();
    toast(`بازهٔ تمرکز ${state.preferences.focusMin} دقیقه‌ای برای «${subjectName}» تمام شد. جلسه را ثبت کن و استراحت کن.`);
    sendTimerAlert(`بازهٔ تمرکز «${subjectName}» تمام شد.`);
    return;
  }
  const number = $('#timer-number');
  if (number) number.textContent = timeLabel(timerDisplay(state.timer));
  const circle = $('.ring-progress');
  if (circle) circle.style.strokeDashoffset = String(678 * (1 - timerProgress(state.timer) / 100));
  if (Date.now() - lastTimerPersist > 15000) {
    persist();
    lastTimerPersist = Date.now();
  }
}

function initInstallPrompt() {
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    pendingInstallPrompt = event;
    $('#install-banner').hidden = false;
  });
  $('#install-button').addEventListener('click', async () => {
    if (!pendingInstallPrompt) return;
    pendingInstallPrompt.prompt();
    try { await pendingInstallPrompt.userChoice; } catch { /* user dismissed */ }
    pendingInstallPrompt = null;
    $('#install-banner').hidden = true;
  });
  $('#dismiss-install').addEventListener('click', () => { $('#install-banner').hidden = true; });
  window.addEventListener('appinstalled', () => {
    $('#install-banner').hidden = true;
    toast('راه ۱۸۰ روی دستگاه نصب شد.');
  });
}

function init() {
  document.addEventListener('click', handleClick);
  document.addEventListener('submit', handleSubmit);
  document.addEventListener('change', handleChange);
  document.addEventListener('keydown', handleKeydown);
  $('#quick-add').addEventListener('click', () => openTaskModal());
  $('#quick-theme').addEventListener('click', () => {
    const resolved = document.documentElement.dataset.theme;
    state.preferences.theme = resolved === 'dark' ? 'light' : 'dark';
    persist(); applyTheme();
  });
  $('#menu-toggle').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
  modal.addEventListener('click', event => {
    if (event.target === modal) closeModal();
  });
  window.addEventListener('pagehide', persist);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') persist(); });
  initInstallPrompt();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(error => console.warn('Service worker registration failed:', error)));
  }
  applyTheme();
  render();
  setInterval(tick, 1000);
}

init();
