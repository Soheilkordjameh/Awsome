/* Rah 180 — planning engine and date helpers. Pure JavaScript; no runtime dependencies. */
export const APP_VERSION = 3;
export const STORAGE_KEY = 'rah180.data.v3';

export const clamp = (n, min, max) => Math.min(max, Math.max(min, Number(n) || 0));
export const uid = (prefix = 'id') => `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export function localDateKey(date = new Date()) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function parseDateKey(key) {
  const [y, m, d] = String(key).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0, 0);
}

export function addDays(dateOrKey, amount) {
  const d = dateOrKey instanceof Date ? new Date(dateOrKey) : parseDateKey(dateOrKey);
  d.setDate(d.getDate() + Number(amount || 0));
  return localDateKey(d);
}

export function startOfWeek(dateOrKey = new Date()) {
  const d = dateOrKey instanceof Date ? new Date(dateOrKey) : parseDateKey(dateOrKey);
  // Persian work-week convention: Saturday is the first day.
  d.setDate(d.getDate() - ((d.getDay() + 1) % 7));
  return localDateKey(d);
}

export function startOfMonth(dateOrKey = new Date()) {
  const d = dateOrKey instanceof Date ? new Date(dateOrKey) : parseDateKey(dateOrKey);
  d.setDate(1);
  return localDateKey(d);
}

export function persianDateParts(dateOrKey = new Date()) {
  const d = dateOrKey instanceof Date ? dateOrKey : parseDateKey(dateOrKey);
  const parts = new Intl.DateTimeFormat('en-US-u-ca-persian-nu-latn', { year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(d);
  const values = Object.fromEntries(parts.filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
  return { year: values.year, month: values.month, day: values.day };
}

export function startOfPersianMonth(dateOrKey = new Date()) {
  const key = dateOrKey instanceof Date ? localDateKey(dateOrKey) : dateOrKey;
  const { day } = persianDateParts(key);
  return addDays(key, 1 - day);
}

export function daysInPersianMonth(dateOrKey = new Date()) {
  const start = startOfPersianMonth(dateOrKey);
  const first = persianDateParts(start);
  let count = 0;
  for (let offset = 0; offset < 32; offset++) {
    const parts = persianDateParts(addDays(start, offset));
    if (parts.year !== first.year || parts.month !== first.month) break;
    count++;
  }
  return count;
}

export function daysInRange(startKey, count) {
  return Array.from({ length: Math.max(0, count) }, (_, i) => addDays(startKey, i));
}

export function toMinutes(hhmm) {
  const [h, m] = String(hhmm || '00:00').split(':').map(Number);
  return clamp((h || 0) * 60 + (m || 0), 0, 1439);
}

export function fromMinutes(total) {
  const n = clamp(Math.floor(total), 0, 1439);
  return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
}

export function dateLabel(key, options = {}) {
  return new Intl.DateTimeFormat('fa-IR', { calendar: 'persian', ...options }).format(parseDateKey(key));
}

export function timeLabel(seconds) {
  const s = Math.max(0, Math.floor(seconds || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export function minutesLabel(minutes) {
  const total = Math.max(0, Math.round(minutes || 0));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h && m) return `${h.toLocaleString('fa-IR')} ساعت و ${m.toLocaleString('fa-IR')} دقیقه`;
  if (h) return `${h.toLocaleString('fa-IR')} ساعت`;
  return `${m.toLocaleString('fa-IR')} دقیقه`;
}

export function dayName(key, style = 'long') {
  return new Intl.DateTimeFormat('fa-IR', { calendar: 'persian', weekday: style }).format(parseDateKey(key));
}

function blockBounds(block) {
  return { start: toMinutes(block.start), end: toMinutes(block.end) };
}

function getTaskDueScore(task, todayKey) {
  const priority = ({ low: 0, normal: 2, high: 5, urgent: 8 })[task.priority] ?? 2;
  const importance = clamp(task.importance ?? 3, 1, 5) * 1.4;
  let urgency = 0;
  if (task.deadline) {
    const delta = Math.round((parseDateKey(task.deadline) - parseDateKey(todayKey)) / 86400000);
    if (delta < 0) urgency = 12 + Math.min(7, Math.abs(delta));
    else if (delta === 0) urgency = 11;
    else if (delta <= 2) urgency = 8;
    else if (delta <= 7) urgency = 5;
    else if (delta <= 30) urgency = 2;
  }
  return priority + importance + urgency + (task.pinned ? 4 : 0);
}

function overlaps(start, end, otherStart, otherEnd) {
  return start < otherEnd && end > otherStart;
}

function findFreeSlot(dayKey, startAt, duration, busyBlocks, dayEnd) {
  let cursor = startAt;
  const sorted = busyBlocks.map(blockBounds).sort((a, b) => a.start - b.start);
  for (const busy of sorted) {
    if (busy.end <= cursor) continue;
    if (busy.start - cursor >= duration) return { start: cursor, end: cursor + duration };
    if (overlaps(cursor, cursor + duration, busy.start, busy.end)) cursor = Math.max(cursor, busy.end);
    if (cursor + duration > dayEnd) return null;
  }
  return cursor + duration <= dayEnd ? { start: cursor, end: cursor + duration } : null;
}

/**
 * Greedy, capacity-limited scheduler. Existing manual blocks are immutable;
 * generated blocks are replaced on every run. Returns new tasks, not mutations.
 */
export function generatePlan(tasks, preferences, horizon = 'week', anchor = new Date()) {
  const todayKey = typeof anchor === 'string' ? anchor : localDateKey(anchor);
  const startKey = horizon === 'month' ? startOfPersianMonth(todayKey) : horizon === 'week' ? startOfWeek(todayKey) : todayKey;
  const dayCount = horizon === 'month' ? daysInPersianMonth(todayKey) : horizon === 'week' ? 7 : 1;
  const days = daysInRange(startKey, dayCount);
  const startMinute = toMinutes(preferences.dayStart || '07:00');
  const endMinute = toMinutes(preferences.dayEnd || '22:00');
  const focusChunk = clamp(preferences.focusMin ?? 50, 15, 180);
  const breakMin = clamp(preferences.breakMin ?? 10, 0, 60);
  const highEnergyStart = toMinutes(preferences.highEnergyStart || '08:00');
  const highEnergyEnd = toMinutes(preferences.highEnergyEnd || '12:00');
  const bufferPct = clamp(preferences.bufferPercent ?? 20, 0, 50) / 100;
  const maxDaily = clamp(preferences.maxPlanMin ?? 360, 30, 900);
  const activeDays = Array.isArray(preferences.activeDays) ? preferences.activeDays : [0, 1, 2, 3, 4, 5, 6];
  const result = tasks.map(task => ({ ...task, blocks: (task.blocks || []).filter(block => block.kind !== 'auto') }));
  const byId = new Map(result.map((task, index) => [task.id, index]));
  const fixedByDay = new Map(days.map(day => [day, []]));

  // Manual/fixed blocks (including those outside the planning window) remain untouched.
  for (const task of result) {
    if (task.status === 'done') continue;
    for (const block of task.blocks || []) {
      if (fixedByDay.has(block.date)) fixedByDay.get(block.date).push({ ...block, title: task.title });
    }
  }

  const queue = result.filter(task => task.status !== 'done' && !task.archived && (task.blocks || []).reduce((n, b) => n + (b.kind === 'manual' ? Number(b.minutes || 0) : 0), 0) < Number(task.durationMin || 0));
  queue.sort((a, b) => getTaskDueScore(b, todayKey) - getTaskDueScore(a, todayKey));
  // Fixed commitments count against the daily workload cap, not just against free clock slots.
  const dailyUsed = new Map(days.map(day => [day, fixedByDay.get(day).reduce((sum, block) => sum + Number(block.minutes || 0), 0)]));
  const conflicts = [];
  for (const dayKey of days) {
    const manual = fixedByDay.get(dayKey).map(block => ({ ...block, ...blockBounds(block) }))
      .sort((a, b) => a.start - b.start);
    for (let i = 0; i < manual.length; i++) {
      for (let j = i + 1; j < manual.length; j++) {
        if (manual[j].start >= manual[i].end) break;
        if (overlaps(manual[i].start, manual[i].end, manual[j].start, manual[j].end)) {
          conflicts.push({ date: dayKey, first: manual[i].title || 'کار اول', second: manual[j].title || 'کار دوم', firstStart: fromMinutes(manual[i].start), firstEnd: fromMinutes(manual[i].end), secondStart: fromMinutes(manual[j].start), secondEnd: fromMinutes(manual[j].end) });
        }
      }
    }
  }
  const planned = [];
  const unscheduled = [];

  for (const task of queue) {
    const index = byId.get(task.id);
    const manualMinutes = (result[index].blocks || []).filter(b => b.kind === 'manual').reduce((n, b) => n + Number(b.minutes || 0), 0);
    let remaining = Math.max(0, Number(task.durationMin || 0) - manualMinutes);
    let taskPlaced = 0;
    const taskBlocks = [];

    for (const dayKey of days) {
      if (!remaining) break;
      // Do not generate new blocks in the past within the selected period.
      if (dayKey < todayKey) continue;
      const weekday = parseDateKey(dayKey).getDay();
      if (!activeDays.includes(weekday)) continue;
      // Overdue work is scheduled at the start of the selected horizon instead of disappearing.
      if (task.deadline && task.deadline >= startKey && dayKey > task.deadline) continue;
      let cursor = startMinute;
      if (task.energy === 'high') cursor = Math.max(startMinute, highEnergyStart);
      else if (task.energy === 'low') cursor = Math.max(startMinute, highEnergyEnd);
      let triedFallback = false;
      while (remaining > 0) {
        const capacity = Math.floor(maxDaily * (1 - bufferPct)) - dailyUsed.get(dayKey);
        if (capacity < 15) break;
        const duration = Math.min(focusChunk, remaining, capacity);
        if (duration < 15) break;
        let slot = findFreeSlot(dayKey, cursor, duration, fixedByDay.get(dayKey), endMinute);
        if (!slot && !triedFallback && cursor > startMinute && task.energy !== 'medium') {
          triedFallback = true;
          cursor = startMinute;
          continue;
        }
        if (!slot) break;
        const block = {
          id: `${task.id}_${dayKey}_${slot.start}`,
          date: dayKey,
          start: fromMinutes(slot.start),
          end: fromMinutes(slot.end),
          minutes: duration,
          kind: 'auto'
        };
        taskBlocks.push(block);
        fixedByDay.get(dayKey).push(block);
        dailyUsed.set(dayKey, dailyUsed.get(dayKey) + duration);
        remaining -= duration;
        taskPlaced += duration;
        cursor = slot.end + breakMin;
      }
    }
    result[index].blocks = [...(result[index].blocks || []), ...taskBlocks];
    if (taskPlaced) planned.push({ taskId: task.id, minutes: taskPlaced, blocks: taskBlocks.length });
    if (remaining > 0) unscheduled.push({ taskId: task.id, minutes: remaining });
  }

  return {
    tasks: result,
    days,
    planned,
    unscheduled,
    conflicts,
    totalMinutes: planned.reduce((sum, item) => sum + item.minutes, 0),
    horizon: horizon
  };
}

export function getSessionSeconds(session, now = Date.now()) {
  if (!session) return 0;
  if (session.status === 'paused' || session.endedAt) return Math.max(0, Number(session.elapsedSeconds || 0));
  return Math.max(0, Number(session.elapsedSeconds || 0) + Math.floor((now - Number(session.segmentStartedAt || now)) / 1000));
}

export function sessionsInRange(sessions, startKey, endKey) {
  return (sessions || []).filter(session => session.date >= startKey && session.date <= endKey);
}

export function getStudyStats(sessions, subjects, startKey, endKey) {
  const inRange = sessionsInRange(sessions, startKey, endKey);
  const bySubject = new Map((subjects || []).map(subject => [subject.id, { id: subject.id, name: subject.name, color: subject.color, seconds: 0, count: 0 }]));
  let totalSeconds = 0;
  for (const session of inRange) {
    const seconds = Math.max(0, Number(session.elapsedSeconds || 0));
    totalSeconds += seconds;
    const item = bySubject.get(session.subjectId);
    if (item) { item.seconds += seconds; item.count += 1; }
  }
  return {
    totalSeconds,
    sessionCount: inRange.length,
    bySubject: [...bySubject.values()].filter(item => item.seconds > 0).sort((a, b) => b.seconds - a.seconds),
    sessions: inRange
  };
}

export function getStreak(sessions, dailyGoalMin = 60, anchor = new Date()) {
  const totals = new Map();
  for (const session of sessions || []) totals.set(session.date, (totals.get(session.date) || 0) + Number(session.elapsedSeconds || 0));
  const threshold = Math.max(1, Number(dailyGoalMin || 60)) * 60;
  let cursor = typeof anchor === 'string' ? anchor : localDateKey(anchor);
  // A streak may include today before a session is logged; start from yesterday then.
  if ((totals.get(cursor) || 0) < threshold) cursor = addDays(cursor, -1);
  let streak = 0;
  while ((totals.get(cursor) || 0) >= threshold && streak < 3660) {
    streak += 1;
    cursor = addDays(cursor, -1);
  }
  return streak;
}

export function sanitizeImportedState(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.tasks) || !Array.isArray(raw.subjects) || !Array.isArray(raw.sessions)) {
    throw new Error('ساختار فایل پشتیبان معتبر نیست.');
  }
  const safe = {
    version: APP_VERSION,
    profile: raw.profile && typeof raw.profile === 'object' ? raw.profile : {},
    preferences: raw.preferences && typeof raw.preferences === 'object' ? raw.preferences : {},
    tasks: raw.tasks,
    subjects: raw.subjects,
    sessions: raw.sessions,
    goals: Array.isArray(raw.goals) ? raw.goals : [],
    habits: Array.isArray(raw.habits) ? raw.habits : [],
    habitLogs: Array.isArray(raw.habitLogs) ? raw.habitLogs : [],
    notes: Array.isArray(raw.notes) ? raw.notes : [],
    reviews: Array.isArray(raw.reviews) ? raw.reviews : [],
    checkins: Array.isArray(raw.checkins) ? raw.checkins : [],
    timer: null,
    createdAt: raw.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  for (const collection of ['tasks', 'subjects', 'sessions', 'goals', 'habits', 'habitLogs', 'notes', 'reviews', 'checkins']) {
    if (safe[collection].length > 50000) throw new Error('تعداد داده‌های فایل پشتیبان بیش از حد مجاز است.');
  }
  return safe;
}
