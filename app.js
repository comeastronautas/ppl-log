'use strict';

/* =========================================================
   PPL Log — registro sencillo de entrenamientos Push/Pull/Leg
   Todo se guarda en el teléfono (localStorage). Sin cuentas, sin internet.
   ========================================================= */

// Solo para pruebas: ?data=demo|worst|empty|one|huge carga datos ficticios
// en un almacén aparte, así nunca toca tus datos reales.
const DEV_DATA = new URLSearchParams(location.search).get('data');
const STORE_KEY = DEV_DATA ? 'ppl-log-dev' : 'ppl-log-v1';

const LIMITS = { kg: 1000, reps: 500, name: 60 };
const HISTORY_PAGE = 30;
const CHART_MAX_DOTS = 60;

const DAYS = {
  push: { label: 'PUSH', short: 'PS', desc: 'Pecho · Hombro · Tríceps', color: '#ff7a45' },
  pull: { label: 'PULL', short: 'PL', desc: 'Espalda · Bíceps', color: '#4da3ff' },
  leg:  { label: 'LEG',  short: 'LG', desc: 'Cuádriceps · Femoral · Glúteo', color: '#45d483' },
};
const DAY_ORDER = ['push', 'pull', 'leg'];

// Tu rutina, en orden y en bloques de 3. Se puede editar en Ajustes.
// Cada elemento es un ejercicio; un arreglo de nombres = alternativas (la primera es la preferida).
const ROUTINE_VERSION = 2;
const ROUTINE = {
  push: [
    'Press de pecho sentado en máquina',
    'Press militar',
    'Extensión de tríceps en polea alta',
    'Press inclinado en máquina',
    'Elevaciones laterales en polea',
    'Extensión de tríceps sobre la cabeza en polea',
    'Pec deck',
    'Fly inverso en pec deck',
    ['Fondos libres', 'Fondos en máquina'],
  ],
  pull: [
    'Jalón al pecho',
    'Remo T',
    'Curl de bíceps en banco inclinado',
    'Curl predicador en máquina',
    'Pullover',
    'Curl invertido con barra Z',
    'Curl martillo',
    { names: ['Face pull'], optional: true },
    { names: ['Dominadas asistidas en máquina'], assisted: true },
  ],
  leg: [
    'Peso muerto',
    ['Sentadilla hack', 'Prensa', 'Sentadilla en Smith'],
    ['Elevación de talones en hack', 'Elevación de talones en V squat'],
    'Hip thrust',
    { names: ['Sentadilla búlgara con mancuernas'], optional: true },
    ['Abducción en máquina', 'Aducción en máquina'],
    ['Curl femoral acostado', 'Curl femoral sentado'],
    'Extensión de cuádriceps',
    'Pantorrilla en máquina sentado',
  ],
};

function buildRoutine() {
  return DAY_ORDER.flatMap((day) => ROUTINE[day].flatMap((item) => {
    const spec = typeof item === 'string' ? { names: [item] } : Array.isArray(item) ? { names: item } : item;
    const group = spec.names.length > 1 ? uid() : undefined;
    return spec.names.map((name) => ({
      id: uid(), name, day, archived: false, group, optional: !!spec.optional, assisted: !!spec.assisted,
    }));
  }));
}

const METRICS = {
  max:  { label: 'Peso máx', unit: 'kg' },
  rm:   { label: '1RM est.', unit: 'kg' },
  vol:  { label: 'Volumen',  unit: 'kg' },
  reps: { label: 'Reps máx', unit: 'reps' },
};
const RANGES = { '1m': ['1M', 31], '3m': ['3M', 92], '6m': ['6M', 183], all: ['Todo', Infinity] };
const TITLES = { train: 'Entrenar', history: 'Historial', progress: 'Progreso', settings: 'Ajustes' };
const WEEKDAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';

/* ---------------- Utilidades ---------------- */

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (n) => Number(n).toLocaleString('es-MX', { maximumFractionDigits: 2 });
const plural = (n, one, many) => `${num(n)}\u00A0${n === 1 ? one : many}`;
const parseNum = (s) => {
  const v = parseFloat(String(s).trim().replace(',', '.'));
  return Number.isFinite(v) ? v : NaN;
};
const round1 = (n) => Math.round(n * 10) / 10;
const pad = (n) => String(n).padStart(2, '0');
const toDateStr = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => toDateStr(new Date());
const isDateStr = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
const parseDate = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const fmtDate = (s, opts = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  cap(parseDate(s).toLocaleDateString('es-MX', opts).replace(/\./g, ''));
const SHORT = { day: 'numeric', month: 'short' };
function daysAgo(s) {
  const diff = Math.round((parseDate(todayStr()) - parseDate(s)) / 86400000);
  if (diff <= 0) return 'hoy';
  if (diff === 1) return 'ayer';
  return `hace ${diff} días`;
}
// Fórmula de Epley para estimar 1 repetición máxima.
const e1rm = (kg, reps) => (reps <= 1 ? kg : kg * (1 + reps / 30));
const setsStr = (sets) => sets.map((x) => `${num(x.kg)}×${x.reps}`).join(' · ');
// En máquinas asistidas el peso es ayuda, no carga: no cuenta para el volumen.
const volume = (sets) => sets.reduce((a, x) => a + (isAssisted(x.ex) ? 0 : x.kg * x.reps), 0);

/* ---------------- Estado ---------------- */

function defaultState() {
  return {
    version: 1,
    routineVersion: ROUTINE_VERSION,
    exercises: buildRoutine(),
    sessions: [],
    draft: null,
    lastBackupAt: 0,      // cuándo se hizo el último respaldo (ms)
    backupSnoozeUntil: 0, // "Luego" en el recordatorio lo oculta hasta esta fecha
  };
}

// Valida y limpia datos (al cargar o importar un respaldo) para que un archivo raro no rompa la app.
function sanitize(s) {
  if (!s || !Array.isArray(s.exercises) || !Array.isArray(s.sessions)) return null;
  const cleanSets = (sets) => (Array.isArray(sets) ? sets : [])
    .filter((x) => x && typeof x.ex === 'string' && Number.isFinite(Number(x.kg)) && Number.isFinite(Number(x.reps)))
    .map((x) => ({ ex: x.ex, kg: Math.max(0, Number(x.kg)), reps: Math.max(1, Math.round(Number(x.reps))) }));
  const exercises = s.exercises
    .filter((e) => e && typeof e.id === 'string' && DAYS[e.day])
    .map((e) => ({
      id: e.id,
      name: String(e.name ?? '').trim() || 'Sin nombre',
      day: e.day,
      archived: !!e.archived,
      group: typeof e.group === 'string' && e.group ? e.group : undefined, // alternativas comparten grupo
      optional: !!e.optional,
      assisted: !!e.assisted, // máquina asistida: menos kg = mejor
    }));
  const sessions = s.sessions
    .filter((x) => x && isDateStr(x.date) && DAYS[x.day])
    .map((x) => ({
      id: String(x.id || uid()),
      date: x.date,
      day: x.day,
      sets: cleanSets(x.sets),
      createdAt: Number(x.createdAt) || 0,
      updatedAt: Number(x.updatedAt) || Number(x.createdAt) || 0,
    }));
  const d = s.draft;
  const draft = d && isDateStr(d.date) && DAYS[d.day]
    ? {
      id: String(d.id || uid()),
      date: d.date,
      day: d.day,
      sets: cleanSets(d.sets),
      createdAt: Number(d.createdAt) || Date.now(),
      editing: !!d.editing,
      // variante elegida por tarjeta en este entreno: { claveDeTarjeta: idEjercicio }
      pick: d.pick && typeof d.pick === 'object'
        ? Object.fromEntries(Object.entries(d.pick).filter(([k, v]) => typeof k === 'string' && typeof v === 'string'))
        : {},
    }
    : null;
  return {
    version: 1,
    routineVersion: Number(s.routineVersion) || 1,
    exercises,
    sessions,
    draft,
    lastBackupAt: Number(s.lastBackupAt) || 0,
    backupSnoozeUntil: Number(s.backupSnoozeUntil) || 0,
  };
}

// Pasa datos de versiones anteriores a tu rutina actual sin perder historial:
// los ejercicios con el mismo nombre conservan su historial; los que ya tenían
// registros y no están en la rutina quedan en "Ejercicios quitados" (restaurables).
function migrate(s) {
  if (s.routineVersion >= ROUTINE_VERSION) return s;
  const used = new Set([...s.sessions.flatMap((x) => x.sets.map((y) => y.ex)), ...(s.draft?.sets || []).map((y) => y.ex)]);
  const norm = (n) => n.trim().toLowerCase();
  const taken = new Set();
  const fresh = buildRoutine();
  for (const f of fresh) {
    const match = s.exercises.find((e) => !taken.has(e.id) && e.day === f.day && norm(e.name) === norm(f.name));
    if (match) {
      taken.add(match.id);
      f.id = match.id;
    }
  }
  const leftovers = s.exercises
    .filter((e) => !taken.has(e.id) && used.has(e.id))
    .map((e) => ({ ...e, archived: true, group: undefined }));
  return { ...s, exercises: [...fresh, ...leftovers], routineVersion: ROUTINE_VERSION };
}

function load() {
  try {
    const raw = sanitize(JSON.parse(localStorage.getItem(STORE_KEY)));
    if (!raw) return defaultState();
    const s = migrate(raw);
    if (s !== raw) localStorage.setItem(STORE_KEY, JSON.stringify(s));
    return s;
  } catch (_) {
    return defaultState();
  }
}

let state = load();

function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(state));
  } catch (e) {
    toast('No se pudo guardar: ' + e.message);
  }
}

const exById = (id) => state.exercises.find((e) => e.id === id);
const activeExercises = (day) => state.exercises.filter((e) => e.day === day && !e.archived);
const cmpSession = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.createdAt || 0) - (b.createdAt || 0));
const sessionsAsc = () => [...state.sessions].sort(cmpSession);
const sessionsDesc = () => sessionsAsc().reverse();

function suggestedDay() {
  const last = sessionsDesc()[0];
  if (!last) return 'push';
  return DAY_ORDER[(DAY_ORDER.indexOf(last.day) + 1) % DAY_ORDER.length];
}

// Series de la última vez que se hizo el ejercicio (antes del entrenamiento en curso).
function previousSets(exId) {
  const d = state.draft;
  for (const s of sessionsDesc()) {
    if (d && (s.id === d.id || s.date > d.date)) continue;
    const sets = s.sets.filter((x) => x.ex === exId);
    if (sets.length) return { date: s.date, sets };
  }
  return null;
}

function isAssisted(exId) {
  return !!exById(exId)?.assisted;
}

// ¿`kg` supera a `ref`? En máquinas asistidas mejorar es usar MENOS ayuda.
function beats(exId, kg, ref) {
  return ref != null && (isAssisted(exId) ? kg < ref : kg > ref);
}

// Mejor peso histórico (máximo, o mínimo de asistencia). null si nunca se ha hecho.
function bestWeight(exId, excludeId) {
  let best = null;
  for (const s of state.sessions) {
    if (s.id === excludeId) continue;
    for (const x of s.sets) if (x.ex === exId && (best === null || beats(exId, x.kg, best))) best = x.kg;
  }
  return best;
}

// Serie "tope" de una lista: la de más peso (o menos asistencia); empate → más reps.
function topSet(exId, sets) {
  return sets.reduce((a, b) => (beats(exId, b.kg, a.kg) || (b.kg === a.kg && b.reps > a.reps) ? b : a));
}

/* Tarjetas de la rutina: un ejercicio, o un grupo de alternativas (la primera es la preferida). */
function slotsFor(day) {
  const map = new Map();
  for (const e of activeExercises(day)) {
    const key = e.group || e.id;
    if (!map.has(key)) map.set(key, { key, ids: [] });
    map.get(key).ids.push(e.id);
  }
  return [...map.values()];
}

function selectedVariant(slot) {
  const d = state.draft;
  const picked = d?.pick?.[slot.key];
  if (picked && slot.ids.includes(picked)) return picked;
  for (let i = (d?.sets.length || 0) - 1; i >= 0; i--) if (slot.ids.includes(d.sets[i].ex)) return d.sets[i].ex;
  return slot.ids[0];
}

function groupSets(sets) {
  const map = new Map();
  for (const x of sets) {
    if (!map.has(x.ex)) map.set(x.ex, []);
    map.get(x.ex).push(x);
  }
  return [...map].map(([ex, list]) => ({ ex, sets: list }));
}

function exerciseSeries(exId) {
  const pts = [];
  for (const s of sessionsAsc()) {
    const sets = s.sets.filter((x) => x.ex === exId);
    if (!sets.length) continue;
    const top = topSet(exId, sets);
    pts.push({
      date: s.date,
      t: parseDate(s.date).getTime(),
      max: top.kg,
      topReps: top.reps,
      rm: isAssisted(exId) ? 0 : round1(Math.max(...sets.map((x) => e1rm(x.kg, x.reps)))),
      vol: volume(sets),
      reps: Math.max(...sets.map((x) => x.reps)),
      sets,
    });
  }
  return pts;
}

/* ---------------- Respaldo (Drive vía menú Compartir de Android) ---------------- */

const BACKUP_SNOOZE_DAYS = 3;
const ICON_CLOUD = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 18.5a4 4 0 0 1-.6-7.96A6 6 0 0 1 17.7 9.5a4.5 4.5 0 0 1-.7 9H7z"/><path d="M12 16v-5M9.75 13.25 12 11l2.25 2.25"/></svg>`;

function backupStatus() {
  const at = state.lastBackupAt || 0;
  const pending = state.sessions.filter((s) => (s.updatedAt || s.createdAt || 0) > at).length;
  const days = at ? Math.round((parseDate(todayStr()) - parseDate(toDateStr(new Date(at)))) / 86400000) : null;
  return { pending, days, never: !at };
}

// Se recuerda si hay algo sin respaldar y: nunca se respaldó, pasó una semana, o hay 3+ entrenamientos nuevos.
function backupDue() {
  const b = backupStatus();
  if (!b.pending || Date.now() < (state.backupSnoozeUntil || 0)) return false;
  return b.never || b.days >= 7 || b.pending >= 3;
}

function backupLine() {
  const b = backupStatus();
  if (!state.sessions.length) return 'Todavía no hay entrenamientos que respaldar.';
  const pend = `${plural(b.pending, 'entrenamiento', 'entrenamientos')} sin respaldar`;
  if (b.never) return `Aún no tienes respaldo · ${pend}.`;
  const when = daysAgo(toDateStr(new Date(state.lastBackupAt)));
  return b.pending ? `Último respaldo: ${when} · ${pend}.` : `Último respaldo: ${when}. Todo está respaldado.`;
}

function renderBackupBanner() {
  return `<div class="card backup-banner">
    <div class="bb-text">
      <span class="bb-icon">${ICON_CLOUD}</span>
      <div><b>Respalda tus datos</b><span class="muted small">${backupLine()}</span></div>
    </div>
    <div class="bb-actions">
      <button class="btn small ghost" data-action="backup-later">Luego</button>
      <button class="btn small primary" data-action="backup">Respaldar en Drive</button>
    </div>
  </div>`;
}

// Abre el menú Compartir con el archivo; ahí se elige Drive.
// Chrome en Android no comparte archivos .json, por eso va como .txt (el contenido es el mismo).
async function shareBackup() {
  // El archivo ya lleva la fecha de este respaldo, para que al importarlo no pida respaldar de nuevo.
  const file = new File([JSON.stringify({ ...state, lastBackupAt: Date.now() })], `ppl-respaldo-${todayStr()}.txt`, { type: 'text/plain' });
  if (!navigator.canShare?.({ files: [file] })) return downloadBackup();
  try {
    await navigator.share({ files: [file], title: 'Respaldo PPL Log' });
  } catch (e) {
    if (e.name === 'AbortError') return; // cerraste el menú sin elegir: no pasa nada
    return downloadBackup();
  }
  markBackedUp('Respaldo listo ✓');
}

function downloadBackup() {
  const blob = new Blob([JSON.stringify({ ...state, lastBackupAt: Date.now() }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `ppl-respaldo-${todayStr()}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  markBackedUp('Archivo descargado ✓ Súbelo a Drive para tenerlo seguro');
}

async function markBackedUp(msg) {
  state.lastBackupAt = Date.now();
  state.backupSnoozeUntil = 0;
  save();
  await collapseOut(document.querySelector('.backup-banner'));
  render();
  toast(msg);
}

// Cierra un bloque suavemente antes de quitarlo, para que lo de abajo no "salte".
function collapseOut(el) {
  if (!el) return Promise.resolve();
  const cs = getComputedStyle(el);
  el.style.overflow = 'hidden';
  el.style.pointerEvents = 'none';
  const frames = reduceMotion.matches
    ? [{ opacity: 1 }, { opacity: 0 }]
    : [
      { height: `${el.offsetHeight}px`, opacity: 1, marginTop: cs.marginTop, marginBottom: cs.marginBottom, paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom },
      { opacity: 0, offset: 0.5 },
      { height: '0px', opacity: 0, marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px' },
    ];
  return settle(el.animate(frames, { duration: 240, easing: EASE_OUT, fill: 'forwards' }));
}

// Espera a que termine una animación, pero nunca más de `max` ms: si el navegador la
// pausa (app en segundo plano), la interfaz no se queda atorada.
function settle(anim, max = 400) {
  return Promise.race([anim.finished.catch(() => {}), new Promise((r) => setTimeout(r, max))]);
}

/* ---------------- Render ---------------- */

let tab = 'train';
const ui = {
  progressEx: null,
  metric: 'max',
  range: 'all',
  highlight: null,
  chart: null,
  historyLimit: HISTORY_PAGE,
  editing: null,  // tarjeta de la rutina abierta en el editor de Ajustes
  anim: null,     // animación pendiente tras el próximo render
};

function render() {
  document.querySelectorAll('.tabs button').forEach((b) => {
    const on = b.dataset.tab === tab;
    b.classList.toggle('active', on);
    if (on) b.setAttribute('aria-current', 'page');
    else b.removeAttribute('aria-current');
  });
  document.querySelector('.tabs [data-tab="train"]').classList.toggle('has-draft', !!state.draft && tab !== 'train');
  document.getElementById('title').textContent =
    tab === 'train' && state.draft ? (state.draft.editing ? 'Editando' : 'Entrenando') : TITLES[tab];

  const view = document.getElementById('view');
  view.innerHTML = { train: renderTrain, history: renderHistory, progress: renderProgress, settings: renderSettings }[tab]();

  if (tab === 'progress') {
    const c = document.getElementById('chart');
    if (c) {
      c.addEventListener('pointerdown', onChartPointer);
      c.addEventListener('pointermove', (e) => { if (e.buttons || e.pointerType === 'touch') onChartPointer(e); });
    }
    drawChart();
  }
  runPendingAnimation();
}

function goTab(t) {
  if (t === tab) {
    window.scrollTo({ top: 0, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
    return;
  }
  if (ui.editing) closeEditor();
  tab = t;
  ui.highlight = null;
  ui.historyLimit = HISTORY_PAGE;
  render();
  window.scrollTo(0, 0);
}

/* ----- Entrenar ----- */

function renderTrain() {
  return state.draft ? renderSession() : renderStart();
}

function renderStart() {
  const sug = suggestedDay();
  const all = sessionsDesc();
  const today = todayStr();

  const now = parseDate(today);
  const monday = new Date(now);
  monday.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(monday);
    d.setDate(monday.getDate() + i);
    return toDateStr(d);
  });
  const byDate = {};
  for (const s of state.sessions) (byDate[s.date] ||= []).push(s.day);
  const weekCount = week.reduce((a, ds) => a + (byDate[ds]?.length || 0), 0);

  const dayButtons = DAY_ORDER.map((k) => {
    const D = DAYS[k];
    const last = all.find((s) => s.day === k);
    return `<button class="day-btn${k === sug ? ' suggested' : ''}" style="--c:${D.color}" data-action="start" data-day="${k}">
      <span class="day-label">${D.label}</span>
      <span class="day-desc">${D.desc}</span>
      <span class="day-last">${last ? 'Último: ' + daysAgo(last.date) : 'Sin registros aún'}</span>
      ${k === sug ? '<span class="tag">Te toca</span>' : ''}
    </button>`;
  }).join('');

  const strip = week.map((ds, i) => {
    const days = byDate[ds] || [];
    let style = '';
    if (days.length === 1) style = `background:${DAYS[days[0]].color}`;
    if (days.length > 1) style = `background:linear-gradient(90deg, ${DAYS[days[0]].color} 50%, ${DAYS[days[1]].color} 50%)`;
    const label = days.length ? DAYS[days[0]].short + (days.length > 1 ? '+' : '') : '';
    return `<div class="wd${ds === today ? ' today' : ''}"><span>${WEEKDAYS[i]}</span><i style="${style}">${label}</i></div>`;
  }).join('');

  const last = all[0];
  const lastCard = last
    ? `<div class="card" style="--c:${DAYS[last.day].color}">
        <h2>Último entrenamiento</h2>
        <div class="last-row">
          <span class="pill">${DAYS[last.day].label}</span>
          <span>${fmtDate(last.date)}</span>
          <span class="muted small">${daysAgo(last.date)} · ${plural(groupSets(last.sets).length, 'ejercicio', 'ejercicios')} · ${plural(last.sets.length, 'serie', 'series')}</span>
        </div>
      </div>`
    : `<div class="card"><p class="muted small" style="margin:0">Elige tu día y registra cada serie con su peso (kg) y repeticiones.
       Tus datos se quedan guardados en este teléfono.</p></div>`;

  return `
    <p class="eyebrow">¿Qué entrenas hoy?</p>
    <div class="day-grid">${dayButtons}</div>
    ${backupDue() ? renderBackupBanner() : ''}
    <div class="card">
      <div class="row-between"><h2>Esta semana</h2><span class="muted small">${plural(weekCount, 'entreno', 'entrenos')}</span></div>
      <div class="week-strip">${strip}</div>
    </div>
    ${lastCard}`;
}

// Tarjetas del entreno: la rutina del día en bloques de 3 (el orden dentro del bloque es libre),
// más cualquier ejercicio con series que ya no esté en la rutina.
function sessionSlots(d) {
  const slots = slotsFor(d.day);
  const inSlots = new Set(slots.flatMap((s) => s.ids));
  const extras = [];
  for (const x of d.sets) {
    if (!inSlots.has(x.ex)) {
      inSlots.add(x.ex);
      extras.push({ key: x.ex, ids: [x.ex] });
    }
  }
  return { slots, extras };
}

const BLOCK = 3;

function renderSession() {
  const d = state.draft;
  const D = DAYS[d.day];
  const { slots, extras } = sessionSlots(d);
  const hasSets = (slot) => d.sets.some((x) => slot.ids.includes(x.ex));

  let html = `<div style="--c:${D.color}">
    <div class="session-head">
      <span class="pill">${D.label}</span>
      <input type="date" class="date-input" data-change="draft-date" value="${d.date}" max="${todayStr()}" aria-label="Fecha">
      <span class="muted small">${plural(d.sets.length, 'serie', 'series')}${volume(d.sets) > 0 ? ` · ${num(volume(d.sets))} kg` : ''}</span>
    </div>`;
  if (d.editing) html += `<p class="note">Estás editando un entrenamiento guardado.</p>`;
  else if (!d.sets.length && slots.length) html += `<p class="note">Anota solo tus series efectivas; la de calentamiento no, así tus récords y gráficas reflejan tu trabajo real.</p>`;
  if (!slots.length && !extras.length) {
    html += `<div class="empty">No tienes ejercicios en ${D.label}.<br>
      <button class="btn" data-action="go-settings">Agregar ejercicios</button></div>`;
  }
  for (let b = 0; b < slots.length; b += BLOCK) {
    const block = slots.slice(b, b + BLOCK);
    const done = block.filter(hasSets).length;
    html += `<div class="block-head${done === block.length ? ' complete' : ''}">
        <span>Bloque ${b / BLOCK + 1}</span><span class="muted small">${done}/${block.length}</span>
      </div>`;
    html += block.map(renderSlotCard).join('');
  }
  if (extras.length) {
    html += `<div class="block-head"><span>Fuera de la rutina</span></div>`;
    html += extras.map(renderSlotCard).join('');
  }
  html += `<div class="actions">
      <button class="btn ghost" data-action="discard">${d.editing ? 'Cancelar' : 'Descartar'}</button>
      <button class="btn primary" data-action="finish">${d.editing ? 'Guardar cambios' : 'Terminar entrenamiento'}</button>
    </div>
  </div>`;
  return html;
}

function renderSlotCard(slot) {
  const d = state.draft;
  const id = selectedVariant(slot);
  const ex = exById(id);
  const name = ex ? ex.name : 'Ejercicio eliminado';
  const assisted = !!ex?.assisted;
  const mine = d.sets.map((s, i) => ({ ...s, i })).filter((s) => slot.ids.includes(s.ex));
  const mixed = new Set(mine.map((s) => s.ex)).size > 1; // cambiaste de máquina a medio ejercicio
  const prev = previousSets(id);
  const bestOf = new Map(slot.ids.map((x) => [x, bestWeight(x, d.id)]));
  // Prellenar: la última serie de hoy en esta variante o, si no hay, la primera de la vez anterior.
  const ref = mine.filter((s) => s.ex === id).pop() || prev?.sets[0];

  const variants = slot.ids.length > 1
    ? `<div class="variants" role="group" aria-label="Máquina">${slot.ids.map((v) => {
        const n = d.sets.filter((x) => x.ex === v).length;
        return `<button class="variant${v === id ? ' on' : ''}" data-action="pick" data-slot="${esc(slot.key)}" data-ex="${esc(v)}" aria-pressed="${v === id}">${esc(exById(v)?.name ?? '')}${n ? ` <span class="vn">${n}</span>` : ''}</button>`;
      }).join('')}</div>`
    : '';

  const tags = [ex?.optional && 'Opcional', assisted && 'Asistida'].filter(Boolean)
    .map((t) => `<span class="mini">${t}</span>`).join('');

  const setsHtml = mine.length
    ? `<ol class="sets">${mine.map((s, n) => `<li data-i="${s.i}">
        <span class="n">${n + 1}</span>
        <span class="v"><b>${num(s.kg)}</b> ${isAssisted(s.ex) ? 'kg asist.' : 'kg'} × <b>${s.reps}</b>${mixed ? `<span class="muted small set-var">${esc(exById(s.ex)?.name ?? '')}</span>` : ''}</span>
        ${beats(s.ex, s.kg, bestOf.get(s.ex)) ? '<span class="pr">PR</span>' : ''}
        <button class="icon-btn" data-action="del-set" data-i="${s.i}" aria-label="Borrar serie ${n + 1}">✕</button>
      </li>`).join('')}</ol>`
    : '';

  return `<div class="ex-card${mine.length ? ' done' : ''}">
    <div class="ex-head"><h3>${esc(name)}</h3>${tags}${mine.length ? `<span class="count">${mine.length}</span>` : ''}</div>
    ${variants}
    <p class="prev">${prev ? `Anterior (${fmtDate(prev.date, SHORT)}): ${setsStr(prev.sets)}` : 'Primera vez'}</p>
    ${setsHtml}
    <div class="add-row">
      <label class="field"><input class="kg" type="text" inputmode="decimal" enterkeyhint="next" autocomplete="off" maxlength="7" placeholder="0" value="${ref ? ref.kg : ''}" aria-label="${assisted ? 'Asistencia en kg' : 'Peso en kg'}"><span>${assisted ? 'kg asist.' : 'kg'}</span></label>
      <label class="field"><input class="reps" type="text" inputmode="numeric" enterkeyhint="done" autocomplete="off" maxlength="3" placeholder="0" value="${ref ? ref.reps : ''}" aria-label="Repeticiones"><span>reps</span></label>
      <button class="btn add" data-action="add-set" data-ex="${esc(id)}" data-slot="${esc(slot.key)}">+ Serie</button>
    </div>
  </div>`;
}

/* ----- Historial ----- */

function renderHistory() {
  const list = sessionsDesc();
  if (!list.length) {
    return `<div class="empty">Aún no hay entrenamientos guardados.<br>
      <button class="btn" data-action="go-train">Empezar a entrenar</button></div>`;
  }
  const shown = list.slice(0, ui.historyLimit);
  let html = '';
  let month = '';
  for (const s of shown) {
    const m = cap(parseDate(s.date).toLocaleDateString('es-MX', { month: 'long', year: 'numeric' }));
    if (m !== month) {
      month = m;
      html += `<h2 class="month">${m}</h2>`;
    }
    const D = DAYS[s.day];
    const groups = groupSets(s.sets);
    html += `<details class="card hist" style="--c:${D.color}">
      <summary>
        <span class="pill">${D.label}</span>
        <span class="hist-main">
          <span class="hist-date">${fmtDate(s.date)}</span>
          <span class="muted small">${plural(groups.length, 'ejercicio', 'ejercicios')} · ${plural(s.sets.length, 'serie', 'series')}${volume(s.sets) > 0 ? ` · ${num(volume(s.sets))}\u00A0kg` : ''}</span>
        </span>
        <svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>
      </summary>
      <div class="hist-body">
        ${groups.map((g) => `<div class="hist-ex"><span>${esc(exById(g.ex)?.name ?? 'Ejercicio eliminado')}</span><span class="muted">${setsStr(g.sets)}</span></div>`).join('')}        <div class="row-end">
          <button class="btn small ghost" data-action="edit-session" data-id="${esc(s.id)}">Editar</button>
          <button class="btn small danger" data-action="del-session" data-id="${esc(s.id)}">Eliminar</button>
        </div>
      </div>
    </details>`;
  }
  const rest = list.length - shown.length;
  if (rest > 0) html += `<button class="btn ghost more" data-action="more-history">Ver más · ${plural(rest, 'restante', 'restantes')}</button>`;
  return html;
}

/* ----- Progreso ----- */

function renderProgress() {
  const used = new Set(state.sessions.flatMap((s) => s.sets.map((x) => x.ex)));
  const opts = state.exercises.filter((e) => !e.archived || used.has(e.id));
  if (!opts.length) {
    return `<div class="empty">No tienes ejercicios todavía.<br>
      <button class="btn" data-action="go-settings">Agregar ejercicios</button></div>`;
  }
  if (!opts.some((e) => e.id === ui.progressEx)) ui.progressEx = (opts.find((e) => used.has(e.id)) || opts[0]).id;

  const ex = exById(ui.progressEx);
  const D = DAYS[ex.day];
  // En máquina asistida el peso es ayuda: 1RM y volumen no tienen sentido.
  const metrics = ex.assisted ? { max: { label: 'Asistencia', unit: 'kg' }, reps: METRICS.reps } : METRICS;
  if (!metrics[ui.metric]) ui.metric = 'max';
  const all = exerciseSeries(ex.id);
  const cutoff = ui.range === 'all' ? -Infinity : parseDate(todayStr()).getTime() - RANGES[ui.range][1] * 86400000;
  const pts = all.filter((p) => p.t >= cutoff);
  const M = metrics[ui.metric];
  ui.chart = { pts, key: ui.metric, color: D.color, unit: M.unit };

  const select = `<select class="select" data-change="progress-ex" aria-label="Ejercicio">
    ${DAY_ORDER.map((k) => {
      const g = opts.filter((e) => e.day === k);
      if (!g.length) return '';
      return `<optgroup label="${DAYS[k].label}">${g.map((e) =>
        `<option value="${esc(e.id)}"${e.id === ex.id ? ' selected' : ''}>${esc(e.name)}${used.has(e.id) ? '' : ' (sin datos)'}</option>`).join('')}</optgroup>`;
    }).join('')}
  </select>`;

  const chips = (action, items, cur) => `<div class="chips">${Object.entries(items).map(([k, v]) =>
    `<button class="chip${k === cur ? ' on' : ''}" data-action="${action}" data-v="${k}" aria-pressed="${k === cur}">${Array.isArray(v) ? v[0] : v.label}</button>`).join('')}</div>`;

  let stats = '';
  if (all.length) {
    const assisted = !!ex.assisted;
    const rec = all.reduce((a, p) => (beats(ex.id, p.max, a.max) || (p.max === a.max && p.topReps > a.topReps) ? p : a));
    const bestRm = Math.max(...all.map((p) => p.rm));
    const bestReps = Math.max(...all.map((p) => p.reps));
    const diff = pts.length >= 2 ? round1(pts[pts.length - 1][ui.metric] - pts[0][ui.metric]) : null;
    // Bajar la asistencia es mejorar, así que ahí el color va al revés.
    const better = diff && (assisted && ui.metric === 'max' ? diff < 0 : diff > 0);
    const bodyweight = rec.max === 0; // sin peso extra (p. ej. dominadas) o, en asistida, sin ayuda
    const recMain = bodyweight ? plural(rec.topReps, 'rep', 'reps') : `${num(rec.max)} kg${assisted ? ' asist.' : ''}`;
    const recSub = bodyweight ? (assisted ? 'sin asistencia' : 'peso corporal') : '× ' + plural(rec.topReps, 'rep', 'reps');
    stats = `<div class="stats">
      <div class="stat"><span class="lbl">${assisted ? 'Menor asistencia' : 'Récord'}</span>
        <b>${recMain}</b>
        <span class="sub">${recSub} · ${fmtDate(rec.date, SHORT)}</span></div>
      ${assisted
        ? `<div class="stat"><span class="lbl">Reps máx</span><b>${plural(bestReps, 'rep', 'reps')}</b><span class="sub">mejor marca</span></div>`
        : `<div class="stat"><span class="lbl">1RM estimado</span><b>${bestRm > 0 ? num(bestRm) + ' kg' : '—'}</b><span class="sub">mejor marca</span></div>`}
      <div class="stat"><span class="lbl">Cambio (${RANGES[ui.range][0]})</span>
        <b class="${!diff ? '' : better ? 'up' : 'down'}">${diff == null ? '—' : (diff > 0 ? '+' : '') + num(diff) + ' ' + M.unit}</b>
        <span class="sub">${M.label}</span></div>
      <div class="stat"><span class="lbl">Sesiones</span><b>${num(all.length)}</b><span class="sub">en total</span></div>
    </div>`;
  } else {
    stats = `<p class="note" style="text-align:center;margin:14px 0">Registra este ejercicio en un entrenamiento para ver tu progreso.</p>`;
  }

  const recent = [...all].reverse().slice(0, 15);
  const log = recent.length
    ? `<div class="card"><h2>Últimos registros</h2><ul class="log">${recent.map((p) =>
        `<li><span>${fmtDate(p.date)}</span><span class="muted">${setsStr(p.sets)}</span></li>`).join('')}</ul></div>`
    : '';

  return `${select}
    ${chips('metric', metrics, ui.metric)}
    <div class="card chart-card"><canvas id="chart" role="img" aria-label="Gráfica de ${esc(M.label)} de ${esc(ex.name)}"></canvas></div>
    ${chips('range', RANGES, ui.range)}
    ${stats}
    ${log}`;
}

function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

function drawChart() {
  const c = document.getElementById('chart');
  if (!c || !ui.chart) return;
  const { pts, key, color, unit } = ui.chart;
  const dpr = window.devicePixelRatio || 1;
  const W = c.clientWidth;
  const H = c.clientHeight;
  c.width = Math.round(W * dpr);
  c.height = Math.round(H * dpr);
  const ctx = c.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  const muted = '#8b91a1';
  ctx.font = '12px system-ui, sans-serif';

  if (!pts.length) {
    ctx.fillStyle = muted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Sin datos en este periodo', W / 2, H / 2);
    ui.chart.xs = [];
    return;
  }

  const ys = pts.map((p) => p[key]);
  let lo = Math.min(...ys);
  let hi = Math.max(...ys);
  if (lo === hi) {
    const padY = Math.max(1, Math.abs(lo) * 0.1);
    lo -= padY;
    hi += padY;
  }
  const step = niceStep((hi - lo) / 4);
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  if (lo < 0 && Math.min(...ys) >= 0) lo = 0;

  const ticks = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Math.round(v * 1000) / 1000);
  const labW = Math.max(...ticks.map((v) => ctx.measureText(num(v)).width));
  const L = labW + 14, R = W - 14, T = 16, B = H - 26;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t;
  const X = (t) => (t1 === t0 ? (L + R) / 2 : L + ((t - t0) / (t1 - t0)) * (R - L));
  const Y = (v) => B - ((v - lo) / (hi - lo)) * (B - T);

  // Cuadrícula y eje Y
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 1;
  for (const v of ticks) {
    const y = Y(v);
    ctx.strokeStyle = 'rgba(255,255,255,0.07)';
    ctx.beginPath();
    ctx.moveTo(L, y);
    ctx.lineTo(R, y);
    ctx.stroke();
    ctx.fillStyle = muted;
    ctx.fillText(num(v), L - 8, y);
  }

  // Fechas en el eje X (con año si el rango cruza de año)
  ctx.textBaseline = 'top';
  const crossesYear = pts[0].date.slice(0, 4) !== pts[pts.length - 1].date.slice(0, 4);
  const xFmt = crossesYear ? { month: 'short', year: 'numeric' } : SHORT;
  const labels = pts.length === 1 ? [pts[0]] : [pts[0], pts[pts.length - 1]];
  if (pts.length > 3) {
    const mid = pts[Math.floor(pts.length / 2)];
    const xm = X(mid.t);
    if (xm - L > 70 && R - xm > 70) labels.splice(1, 0, mid);
  }
  labels.forEach((p, i) => {
    ctx.textAlign = labels.length === 1 ? 'center' : i === 0 ? 'left' : i === labels.length - 1 ? 'right' : 'center';
    ctx.fillText(fmtDate(p.date, xFmt), X(p.t), B + 9);
  });

  const path = () => {
    ctx.beginPath();
    pts.forEach((p, i) => (i ? ctx.lineTo(X(p.t), Y(p[key])) : ctx.moveTo(X(p.t), Y(p[key]))));
  };

  // Área
  if (pts.length > 1) {
    const grad = ctx.createLinearGradient(0, T, 0, B);
    grad.addColorStop(0, color + '55');
    grad.addColorStop(1, color + '00');
    path();
    ctx.lineTo(X(t1), B);
    ctx.lineTo(X(t0), B);
    ctx.closePath();
    ctx.fillStyle = grad;
    ctx.fill();
  }

  // Línea
  path();
  ctx.strokeStyle = color;
  ctx.lineWidth = pts.length > 150 ? 1.75 : 2.5;
  ctx.lineJoin = 'round';
  ctx.stroke();

  // Puntos (con muchos datos solo se dibuja el seleccionado, para no empastar la línea)
  pts.forEach((p, i) => {
    const sel = i === ui.highlight;
    if (!sel && pts.length > CHART_MAX_DOTS) return;
    ctx.beginPath();
    ctx.arc(X(p.t), Y(p[key]), sel ? 6 : 3.5, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    if (sel) {
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    }
  });
  ui.chart.xs = pts.map((p) => X(p.t));

  // Etiqueta del punto tocado
  const p = pts[ui.highlight];
  if (p) {
    const x = X(p.t);
    const y = Y(p[key]);
    ctx.save();
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = 'rgba(255,255,255,0.25)';
    ctx.beginPath();
    ctx.moveTo(x, T);
    ctx.lineTo(x, B);
    ctx.stroke();
    ctx.restore();

    const line1 = `${num(p[key])} ${unit}` + (key === 'max' ? ` × ${p.topReps}` : '');
    const line2 = fmtDate(p.date, { day: 'numeric', month: 'short', year: 'numeric' });
    ctx.font = 'bold 14px system-ui, sans-serif';
    const w1 = ctx.measureText(line1).width;
    ctx.font = '12px system-ui, sans-serif';
    const w = Math.max(w1, ctx.measureText(line2).width) + 20;
    const h = 42;
    const bx = Math.min(Math.max(x - w / 2, 2), W - w - 2);
    const by = y - h - 12 < 2 ? y + 12 : y - h - 12;
    ctx.fillStyle = '#2c313c';
    ctx.beginPath();
    ctx.roundRect(bx, by, w, h, 8);
    ctx.fill();
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#eceef3';
    ctx.font = 'bold 14px system-ui, sans-serif';
    ctx.fillText(line1, bx + 10, by + 6);
    ctx.fillStyle = muted;
    ctx.font = '12px system-ui, sans-serif';
    ctx.fillText(line2, bx + 10, by + 24);
  }
}

function onChartPointer(e) {
  const xs = ui.chart?.xs;
  if (!xs?.length) return;
  const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
  let best = 0;
  xs.forEach((v, i) => { if (Math.abs(v - x) < Math.abs(xs[best] - x)) best = i; });
  if (ui.highlight !== best) {
    ui.highlight = best;
    drawChart();
  }
}

/* ----- Ajustes ----- */

function renderSettings() {
  let html = `<p class="eyebrow">Tu rutina en bloques de 3. Toca un ejercicio para cambiar su nombre, agregar otra máquina por si está ocupada o marcarlo como opcional. Usa ↑ ↓ para ordenarla.</p>`;
  for (const k of DAY_ORDER) {
    const D = DAYS[k];
    const slots = slotsFor(k);
    let rows = '';
    slots.forEach((slot, i) => {
      if (i % BLOCK === 0) rows += `${i ? '</ul>' : ''}<p class="block-label">Bloque ${i / BLOCK + 1}</p><ul class="ex-list">`;
      rows += ui.editing === slot.key ? renderSlotEditor(slot) : renderSlotRow(slot, i, slots.length);
    });
    if (slots.length) rows += '</ul>';
    html += `<div class="card" style="--c:${D.color}">
      <div class="row-between"><span class="pill">${D.label}</span><span class="muted small">${plural(slots.length, 'ejercicio', 'ejercicios')}</span></div>
      ${rows}
      <div class="add-ex">
        <input type="text" placeholder="Nuevo ejercicio" maxlength="${LIMITS.name}" enterkeyhint="done" autocapitalize="sentences" aria-label="Nuevo ejercicio de ${D.label}">
        <button class="btn small" data-action="ex-add" data-day="${k}">Agregar</button>
      </div>
    </div>`;
  }

  const archived = state.exercises.filter((e) => e.archived);
  if (archived.length) {
    html += `<div class="card"><h2>Ejercicios quitados</h2>
      <p class="muted small" style="margin:4px 0 0">Conservan su historial y siguen en Progreso.</p>
      <ul class="ex-list">${archived.map((e) => `<li>
        <span class="name">${esc(e.name)} <span class="muted small nowrap">· ${DAYS[e.day].label}</span></span>
        <button class="btn small ghost" data-action="ex-restore" data-id="${esc(e.id)}">Restaurar</button>
      </li>`).join('')}</ul></div>`;
  }

  const b = backupStatus();
  html += `<div class="card">
    <div class="row-between"><h2>Respaldo</h2>${!b.never && !b.pending ? '<span class="ok-badge">Al día ✓</span>' : ''}</div>
    <p class="muted small" style="margin:6px 0 0">${backupLine()}</p>
    <div class="stack">
      <button class="btn primary" data-action="backup">${ICON_CLOUD}Respaldar en Drive</button>
      <label class="btn file-btn">Importar respaldo<input type="file" accept=".txt,.json,text/plain,application/json" data-change="import"></label>
    </div>
    <p class="note" style="margin-top:10px">
      <b>Respaldar</b> abre el menú Compartir: elige <b>Drive</b> y guarda.
      Para recuperar tus datos (por ejemplo, en otro teléfono) usa <b>Importar</b> y elige el archivo desde Drive.
      <button class="link" data-action="backup-download">¿Sin Drive? Descargar el archivo</button>
    </p>
  </div>
  <div class="card">
    <h2>Tus datos</h2>
    <p class="muted small" style="margin:6px 0 0">${plural(state.sessions.length, 'entrenamiento guardado', 'entrenamientos guardados')} en este teléfono.</p>
    <div class="stack">
      <button class="btn danger" data-action="wipe">Borrar todos los datos</button>
    </div>
  </div>`;
  return html;
}

const slotTags = (ex) => [ex.optional && 'Opcional', ex.assisted && 'Asistida'].filter(Boolean)
  .map((t) => `<span class="mini">${t}</span>`).join('');

function renderSlotRow(slot, i, total) {
  const [first, ...alts] = slot.ids.map(exById);
  const key = esc(slot.key);
  return `<li>
    <button class="slot-btn" data-action="slot-edit" data-key="${key}" aria-label="Editar ${esc(first.name)}">
      <span class="slot-name">${esc(first.name)}${slotTags(first)}</span>
      ${alts.length ? `<span class="muted small">o ${alts.map((e) => esc(e.name)).join(' · ')}</span>` : ''}
    </button>
    <button class="icon-btn" data-action="slot-up" data-key="${key}" data-day="${first.day}" ${i === 0 ? 'disabled' : ''} aria-label="Subir ${esc(first.name)}">↑</button>
    <button class="icon-btn" data-action="slot-down" data-key="${key}" data-day="${first.day}" ${i === total - 1 ? 'disabled' : ''} aria-label="Bajar ${esc(first.name)}">↓</button>
  </li>`;
}

function renderSlotEditor(slot) {
  const list = slot.ids.map(exById);
  const first = list[0];
  const toggle = (flag, label) =>
    `<button class="toggle${first[flag] ? ' on' : ''}" data-action="slot-toggle" data-flag="${flag}" aria-pressed="${!!first[flag]}">${label}</button>`;
  return `<li class="slot-editor">
    ${list.map((e, n) => `<div class="ed-row">
      ${list.length > 1
        ? `<button class="icon-btn pref${n === 0 ? ' on' : ''}" data-action="var-pref" data-id="${esc(e.id)}" aria-pressed="${n === 0}" aria-label="${n === 0 ? 'Preferida' : 'Hacer preferida'}: ${esc(e.name)}">★</button>`
        : ''}
      <input class="ed-name" type="text" value="${esc(e.name)}" maxlength="${LIMITS.name}" enterkeyhint="done" data-id="${esc(e.id)}" aria-label="Nombre">
      ${list.length > 1 ? `<button class="icon-btn" data-action="var-remove" data-id="${esc(e.id)}" aria-label="Quitar ${esc(e.name)}">✕</button>` : ''}
    </div>`).join('')}
    ${list.length > 1 ? `<p class="muted small ed-hint">★ = la que haces normalmente; aparece primero al entrenar.</p>` : ''}
    <div class="ed-row">
      <input class="ed-alt" type="text" placeholder="Otra máquina" maxlength="${LIMITS.name}" enterkeyhint="done" autocapitalize="sentences" aria-label="Agregar alternativa">
      <button class="btn small" data-action="var-add">Agregar</button>
    </div>
    <div class="ed-toggles">${toggle('optional', 'Opcional')}${toggle('assisted', 'Máquina asistida')}</div>
    ${first.assisted ? `<p class="muted small ed-hint">Asistida: anotas el peso de ayuda; usar menos cuenta como récord.</p>` : ''}
    <div class="ed-actions">
      <button class="btn small danger" data-action="slot-remove">Quitar de la rutina</button>
      <button class="btn small primary" data-action="slot-done">Listo</button>
    </div>
  </li>`;
}

// Ejercicios activos de una tarjeta (un ejercicio o sus alternativas), en orden.
const slotExercises = (key) => state.exercises.filter((e) => !e.archived && (e.group || e.id) === key);
const isUsed = (id) => state.sessions.some((s) => s.sets.some((x) => x.ex === id)) || !!state.draft?.sets.some((x) => x.ex === id);

// Guarda los nombres escritos en el editor antes de cualquier otro cambio (cada cambio redibuja la vista).
function commitEditor() {
  let changed = false;
  document.querySelectorAll('.ed-name').forEach((input) => {
    const ex = exById(input.dataset.id);
    const name = input.value.trim().slice(0, LIMITS.name);
    if (ex && name && name !== ex.name) {
      ex.name = name;
      changed = true;
    }
  });
  if (changed) save();
}

function closeEditor() {
  commitEditor();
  ui.editing = null;
}

// Mueve una tarjeta completa (con sus alternativas) dentro de su día.
function moveSlot(day, key, dir) {
  const slots = slotsFor(day);
  const i = slots.findIndex((s) => s.key === key);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= slots.length) return;
  [slots[i], slots[j]] = [slots[j], slots[i]];
  const ordered = slots.flatMap((s) => s.ids.map(exById));
  state.exercises = [...state.exercises.filter((e) => e.archived || e.day !== day), ...ordered];
  save();
  render();
}

/* ---------------- Animaciones puntuales ---------------- */

// La vista se vuelve a dibujar en cada cambio, así que la animación se aplica
// después del render y solo al elemento nuevo (con la Web Animations API).
function runPendingAnimation() {
  const a = ui.anim;
  ui.anim = null;
  if (!a || a.type !== 'set-added') return;
  const row = document.querySelector(`.sets li[data-i="${a.index}"]`);
  if (!row) return;
  const calm = reduceMotion.matches;
  row.animate(
    calm ? [{ opacity: 0 }, { opacity: 1 }]
      : [{ opacity: 0, transform: 'translateY(-6px)' }, { opacity: 1, transform: 'none' }],
    { duration: 200, easing: EASE_OUT }
  );
  const badge = a.pr && row.querySelector('.pr');
  if (badge) {
    badge.animate(
      calm ? [{ opacity: 0 }, { opacity: 1 }]
        : [
          { opacity: 0, transform: 'scale(0.7)' },
          { opacity: 1, transform: 'scale(1.15)', offset: 0.55 },
          { opacity: 1, transform: 'scale(1)' },
        ],
      { duration: 380, easing: EASE_OUT, delay: 80, fill: 'backwards' }
    );
  }
}

/* ---------------- Hoja inferior (reemplaza confirm/alert del navegador) ---------------- */

let activeSheet = null;

function openSheet(html, buttons, { color } = {}) {
  closeSheet(undefined, true);
  return new Promise((resolve) => {
    const root = document.createElement('div');
    root.className = 'sheet-root';
    root.innerHTML = `<div class="backdrop" data-sheet-cancel></div>
      <div class="sheet" role="dialog" aria-modal="true" tabindex="-1"${color ? ` style="--c:${color}"` : ''}>
        <div class="grabber" aria-hidden="true"></div>
        ${html}
        <div class="sheet-actions">${buttons.map((b, i) =>
          `<button class="btn ${b.kind || ''}" data-sheet-btn="${i}">${esc(b.label)}</button>`).join('')}</div>
      </div>`;
    document.body.appendChild(root);
    document.documentElement.classList.add('sheet-lock');
    void root.offsetHeight; // fuerza el estilo inicial para que la transición de entrada se vea
    root.classList.add('open');
    root.querySelector('.sheet').focus({ preventScroll: true });
    activeSheet = { root, resolve, buttons };
  });
}

function closeSheet(value, instant = false) {
  const s = activeSheet;
  if (!s) return;
  activeSheet = null;
  document.documentElement.classList.remove('sheet-lock');
  s.resolve(value);
  if (instant) return s.root.remove();
  s.root.classList.remove('open');
  s.root.classList.add('closing');
  let removed = false;
  const remove = () => { if (!removed) { removed = true; s.root.remove(); } };
  s.root.querySelector('.sheet').addEventListener('transitionend', remove, { once: true });
  setTimeout(remove, 400);
}

function confirmSheet(title, message, { ok = 'Aceptar', cancel = 'Cancelar', danger = false } = {}) {
  return openSheet(
    `<h2 class="sheet-title">${esc(title)}</h2>${message ? `<p class="sheet-msg">${esc(message)}</p>` : ''}`,
    [{ label: cancel, value: false, kind: 'ghost' }, { label: ok, value: true, kind: danger ? 'danger-solid' : 'primary' }]
  ).then((v) => v === true);
}

function showSummary(d, prs) {
  const D = DAYS[d.day];
  const exCount = groupSets(d.sets).length;
  const title = prs.length > 1 ? '¡Nuevos récords! 🏆' : prs.length ? '¡Nuevo récord! 🏆' : 'Entrenamiento guardado 💪';
  const prList = prs.length
    ? `<ul class="sum-prs">${prs.map((p) => `<li>
        <span class="pr">PR</span>
        <div class="grow">
          <div>${esc(exById(p.ex)?.name ?? 'Ejercicio')}</div>
          <div class="small"><b>${num(p.kg)}\u00A0${isAssisted(p.ex) ? 'kg asist.' : 'kg'}</b> <span class="muted">· antes ${num(p.prev)}\u00A0kg</span></div>
        </div>
      </li>`).join('')}</ul>`
    : '';
  // Recién terminado el entreno es el mejor momento para respaldar, si toca.
  const buttons = backupDue()
    ? [{ label: 'Respaldar', value: 'backup', kind: 'ghost' }, { label: 'Listo', value: true, kind: 'primary' }]
    : [{ label: 'Listo', value: true, kind: 'primary' }];
  openSheet(
    `<h2 class="sheet-title">${title}</h2>
     <div class="sum-head"><span class="pill">${D.label}</span><span>${fmtDate(d.date)}</span></div>
     <div class="sum-stats">
       <div class="sum-stat"><b>${num(exCount)}</b><span>${exCount === 1 ? 'ejercicio' : 'ejercicios'}</span></div>
       <div class="sum-stat"><b>${num(d.sets.length)}</b><span>${d.sets.length === 1 ? 'serie' : 'series'}</span></div>
       ${volume(d.sets) > 0
         ? `<div class="sum-stat"><b>${num(volume(d.sets))}</b><span>kg totales</span></div>`
         : `<div class="sum-stat"><b>${num(d.sets.reduce((a, x) => a + x.reps, 0))}</b><span>reps totales</span></div>`}
     </div>
     ${prList}
     ${buttons.length > 1 ? `<p class="note" style="margin:14px 0 0">${backupLine()}</p>` : ''}`,
    buttons,
    { color: D.color }
  ).then((v) => { if (v === 'backup') shareBackup(); });
}

/* ---------------- Acciones ---------------- */

const scrollTop = () => window.scrollTo(0, 0);

function markInvalid(input, msg) {
  input.closest('.field')?.classList.add('invalid');
  input.focus();
  toast(msg);
}

const actions = {
  start(el) {
    state.draft = { id: uid(), date: todayStr(), day: el.dataset.day, sets: [], createdAt: Date.now(), pick: {} };
    save();
    render();
    scrollTop();
  },
  // Cambiar de máquina (p. ej. la hack está ocupada → prensa). Solo afecta este entreno.
  pick(el) {
    const d = state.draft;
    if (!d) return;
    (d.pick ||= {})[el.dataset.slot] = el.dataset.ex;
    save();
    render();
  },
  'add-set'(el) {
    const row = el.closest('.add-row');
    const kgIn = row.querySelector('.kg');
    const repsIn = row.querySelector('.reps');
    const kg = parseNum(kgIn.value);
    const repsRaw = parseNum(repsIn.value);
    if (!(kg >= 0)) return markInvalid(kgIn, 'Escribe el peso en kg (0 si es sin peso)');
    if (kg > LIMITS.kg) return markInvalid(kgIn, `Máximo ${num(LIMITS.kg)}\u00A0kg`);
    if (!(repsRaw >= 1) || !Number.isInteger(repsRaw)) return markInvalid(repsIn, 'Escribe las repeticiones (número entero)');
    if (repsRaw > LIMITS.reps) return markInvalid(repsIn, `Máximo ${LIMITS.reps} repeticiones`);

    const d = state.draft;
    const exId = el.dataset.ex;
    const kgVal = Math.round(kg * 100) / 100;
    // Récord: supera la mejor marca anterior y todas las series de hoy (en asistida, con menos ayuda).
    const newRecord = beats(exId, kgVal, bestWeight(exId, d.id))
      && d.sets.every((x) => x.ex !== exId || beats(exId, kgVal, x.kg));

    d.sets.push({ ex: exId, kg: kgVal, reps: repsRaw });
    if (el.dataset.slot) (d.pick ||= {})[el.dataset.slot] = exId;
    save();
    ui.anim = { type: 'set-added', index: d.sets.length - 1, pr: newRecord };
    render();
    if (newRecord) {
      navigator.vibrate?.([25, 50, 25]);
      toast(isAssisted(exId) ? `🏆 ¡Menos asistencia! ${num(kgVal)}\u00A0kg` : `🏆 ¡Nuevo récord! ${num(kgVal)}\u00A0kg`);
    } else {
      navigator.vibrate?.(12);
    }
  },
  'del-set'(el) {
    const set = state.draft.sets[Number(el.dataset.i)];
    const row = el.closest('li');
    const done = () => {
      const idx = state.draft?.sets.indexOf(set) ?? -1;
      if (idx < 0) return;
      state.draft.sets.splice(idx, 1);
      save();
      render();
    };
    if (!row || reduceMotion.matches) return done();
    row.style.pointerEvents = 'none';
    settle(row.animate(
      [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateX(16px)' }],
      { duration: 150, easing: EASE_OUT, fill: 'forwards' }
    ), 300).then(done);
  },
  async discard() {
    const d = state.draft;
    if (d.sets.length) {
      const ok = d.editing
        ? await confirmSheet('¿Descartar los cambios?', 'El entrenamiento guardado queda como estaba.', { ok: 'Descartar', danger: true })
        : await confirmSheet('¿Descartar este entrenamiento?', `Se perderán ${plural(d.sets.length, 'serie registrada', 'series registradas')}.`, { ok: 'Descartar', danger: true });
      if (!ok) return;
    }
    state.draft = null;
    save();
    render();
    scrollTop();
  },
  async finish() {
    const d = state.draft;
    if (!d.sets.length) {
      if (await confirmSheet('No registraste ninguna serie', '¿Salir sin guardar?', { ok: 'Salir' })) {
        state.draft = null;
        save();
        render();
      }
      return;
    }
    // Récords: ejercicios cuyo peso máximo de hoy supera el mejor anterior.
    const prs = groupSets(d.sets).map((g) => {
      const prev = bestWeight(g.ex, d.id);
      const top = topSet(g.ex, g.sets).kg;
      return beats(g.ex, top, prev) ? { ex: g.ex, kg: top, prev } : null;
    }).filter(Boolean);

    const session = { id: d.id, date: d.date, day: d.day, sets: d.sets, createdAt: d.createdAt || Date.now(), updatedAt: Date.now() };
    const idx = state.sessions.findIndex((s) => s.id === d.id);
    if (idx >= 0) state.sessions[idx] = session;
    else state.sessions.push(session);
    state.draft = null;
    save();
    render();
    scrollTop();
    if (d.editing) return toast('Cambios guardados');
    navigator.vibrate?.(prs.length ? [30, 60, 30] : 20);
    showSummary(d, prs);
  },
  async 'edit-session'(el) {
    if (state.draft?.sets.length) {
      const ok = await confirmSheet('Tienes un entrenamiento en curso', '¿Descartarlo para editar este?', { ok: 'Descartar y editar', danger: true });
      if (!ok) return;
    }
    const s = state.sessions.find((x) => x.id === el.dataset.id);
    if (!s) return;
    state.draft = { ...JSON.parse(JSON.stringify(s)), editing: true };
    save();
    goTab('train');
  },
  async 'del-session'(el) {
    const s = state.sessions.find((x) => x.id === el.dataset.id);
    if (!s) return;
    const ok = await confirmSheet('¿Eliminar este entrenamiento?', `${DAYS[s.day].label} · ${fmtDate(s.date)}\nNo se puede deshacer.`, { ok: 'Eliminar', danger: true });
    if (!ok) return;
    state.sessions = state.sessions.filter((x) => x.id !== s.id);
    save();
    render();
    toast('Entrenamiento eliminado');
  },
  'more-history'() {
    ui.historyLimit += HISTORY_PAGE;
    render();
  },
  'go-settings'() { goTab('settings'); },
  'go-train'() { goTab('train'); },
  metric(el) {
    ui.metric = el.dataset.v;
    ui.highlight = null;
    render();
  },
  range(el) {
    ui.range = el.dataset.v;
    ui.highlight = null;
    render();
  },
  'ex-add'(el) {
    const input = el.parentElement.querySelector('input');
    const name = input.value.trim().slice(0, LIMITS.name);
    if (!name) {
      input.focus();
      return toast('Escribe el nombre del ejercicio');
    }
    state.exercises.push({ id: uid(), name, day: el.dataset.day, archived: false });
    save();
    render();
    toast('Ejercicio agregado');
  },
  /* --- Editor de la rutina (Ajustes) --- */
  'slot-edit'(el) {
    if (ui.editing) closeEditor();
    ui.editing = el.dataset.key;
    render();
  },
  'slot-done'() {
    closeEditor();
    render();
  },
  'slot-up'(el) { moveSlot(el.dataset.day, el.dataset.key, -1); },
  'slot-down'(el) { moveSlot(el.dataset.day, el.dataset.key, 1); },
  'slot-toggle'(el) {
    const list = slotExercises(ui.editing);
    if (!list.length) return;
    const flag = el.dataset.flag;
    const on = !list[0][flag];
    for (const e of list) e[flag] = on;
    save();
    render();
  },
  'var-pref'(el) {
    const ex = exById(el.dataset.id);
    const first = slotExercises(ui.editing)[0];
    if (!ex || !first || ex === first) return;
    state.exercises.splice(state.exercises.indexOf(ex), 1);
    state.exercises.splice(state.exercises.indexOf(first), 0, ex);
    save();
    render();
  },
  'var-add'(el) {
    const input = el.parentElement.querySelector('.ed-alt');
    const name = input.value.trim().slice(0, LIMITS.name);
    if (!name) {
      input.focus();
      return toast('Escribe el nombre de la otra máquina');
    }
    const list = slotExercises(ui.editing);
    if (!list.length) return;
    // Un ejercicio solo pasa a ser grupo de alternativas al agregarle la primera.
    const group = list[0].group || uid();
    for (const e of list) e.group = group;
    const { day, optional, assisted } = list[0];
    state.exercises.splice(state.exercises.indexOf(list[list.length - 1]) + 1, 0, { id: uid(), name, day, archived: false, group, optional, assisted });
    ui.editing = group;
    save();
    render();
  },
  async 'var-remove'(el) {
    const ex = exById(el.dataset.id);
    if (!ex) return;
    if (isUsed(ex.id)) {
      ex.archived = true; // conserva su historial; se puede restaurar abajo
      toast(`"${ex.name}" quitado · su historial se conserva`);
    } else {
      state.exercises = state.exercises.filter((e) => e !== ex);
    }
    save();
    render();
  },
  async 'slot-remove'() {
    const list = slotExercises(ui.editing);
    if (!list.length) return;
    const used = list.some((e) => isUsed(e.id));
    const what = list.length > 1 ? `"${list[0].name}" y sus alternativas` : `"${list[0].name}"`;
    const ok = await confirmSheet(`¿Quitar ${what} de tu rutina?`,
      used ? 'Su historial se conserva y puedes restaurarlo después.' : 'Todavía no tiene registros.',
      { ok: 'Quitar', danger: !used });
    if (!ok) return;
    for (const e of list) e.archived = true;
    state.exercises = state.exercises.filter((e) => !list.includes(e) || isUsed(e.id));
    ui.editing = null;
    save();
    render();
  },
  'ex-restore'(el) {
    const ex = exById(el.dataset.id);
    if (ex) ex.archived = false;
    save();
    render();
  },
  backup() { shareBackup(); },
  'backup-download'() { downloadBackup(); },
  async 'backup-later'(el) {
    state.backupSnoozeUntil = Date.now() + BACKUP_SNOOZE_DAYS * 86400000;
    save();
    await collapseOut(el.closest('.backup-banner'));
    render();
    toast(`Te lo recuerdo en ${BACKUP_SNOOZE_DAYS} días`);
  },
  async wipe() {
    const ok = await confirmSheet(
      '¿Borrar todos tus datos?',
      `Se eliminarán ${plural(state.sessions.length, 'entrenamiento', 'entrenamientos')} y tus ejercicios personalizados. No se puede deshacer.\nTe recomiendo respaldar en Drive antes.`,
      { ok: 'Borrar todo', danger: true }
    );
    if (!ok) return;
    state = defaultState();
    save();
    render();
    toast('Datos borrados');
  },
};

const changes = {
  'draft-date'(el) {
    if (!isDateStr(el.value)) return;
    state.draft.date = el.value;
    save();
    render();
  },
  'progress-ex'(el) {
    ui.progressEx = el.value;
    ui.highlight = null;
    render();
  },
  import(el) {
    const file = el.files[0];
    if (!file) return;
    file.text()
      .then(async (txt) => {
        const raw = sanitize(JSON.parse(txt));
        if (!raw) throw new Error('formato');
        const data = migrate(raw); // respaldos de versiones anteriores se pasan a tu rutina
        const ok = await confirmSheet(
          `¿Importar ${plural(data.sessions.length, 'entrenamiento', 'entrenamientos')}?`,
          'Esto reemplaza los datos actuales de la app.',
          { ok: 'Importar' }
        );
        if (!ok) return;
        state = data;
        save();
        render();
        toast('Respaldo importado');
      })
      .catch(() => toast('Ese archivo no es un respaldo válido'))
      .finally(() => { el.value = ''; });
  },
};

/* ---------------- Botón "atrás" de Android ----------------
   Se agrega una entrada al historial con el primer toque (Chrome ignora las que
   se crean sin interacción). Así "atrás" cierra la hoja abierta o vuelve a
   Entrenar, en lugar de salir de la app de golpe. */

let backGuard = false;
document.addEventListener('click', () => {
  if (!backGuard) {
    history.pushState({ ppl: true }, '');
    backGuard = true;
  }
}, true);

window.addEventListener('popstate', () => {
  backGuard = false;
  if (activeSheet) return closeSheet(null);
  if (ui.editing) {
    closeEditor();
    return render();
  }
  if (tab !== 'train') return goTab('train');
  history.back(); // ya estás en el inicio: ahora sí, salir
});

/* ---------------- Eventos ---------------- */

document.addEventListener('click', (e) => {
  if (activeSheet) {
    if (e.target.closest('[data-sheet-cancel]')) return closeSheet(null);
    const sb = e.target.closest('[data-sheet-btn]');
    if (sb) closeSheet(activeSheet.buttons[Number(sb.dataset.sheetBtn)].value);
    return;
  }
  const tabBtn = e.target.closest('.tabs button');
  if (tabBtn) return goTab(tabBtn.dataset.tab);
  const el = e.target.closest('[data-action]');
  if (!el || el.disabled) return;
  if (ui.editing) commitEditor(); // no perder un nombre a medio escribir al tocar otra cosa
  actions[el.dataset.action]?.(el, e);
});

document.addEventListener('change', (e) => {
  const el = e.target.closest('[data-change]');
  if (el) changes[el.dataset.change]?.(el);
});

document.addEventListener('input', (e) => {
  e.target.closest('.field')?.classList.remove('invalid');
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (activeSheet) return closeSheet(null);
    if (ui.editing) {
      closeEditor();
      return render();
    }
    return;
  }
  if (e.key !== 'Enter' || activeSheet) return;
  const t = e.target;
  if (t.matches('.add-row .kg')) {
    e.preventDefault();
    t.closest('.add-row').querySelector('.reps').focus();
  } else if (t.matches('.add-row .reps')) {
    e.preventDefault();
    actions['add-set'](t.closest('.add-row').querySelector('[data-action="add-set"]'));
  } else if (t.matches('.add-ex input')) {
    e.preventDefault();
    actions['ex-add'](t.parentElement.querySelector('[data-action="ex-add"]'));
  } else if (t.matches('.ed-name')) {
    e.preventDefault();
    actions['slot-done']();
  } else if (t.matches('.ed-alt')) {
    e.preventDefault();
    actions['var-add'](t.parentElement.querySelector('[data-action="var-add"]'));
  }
});

// Al tocar un campo de kg/reps se selecciona su contenido para reemplazarlo rápido.
document.addEventListener('focusin', (e) => {
  if (e.target.matches('.add-row input')) setTimeout(() => e.target.select(), 0);
});

let toastTimer;
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  // Los mensajes largos se quedan más tiempo para que alcances a leerlos.
  toastTimer = setTimeout(() => t.classList.remove('show'), Math.min(5000, 1800 + msg.length * 45));
}

window.addEventListener('resize', () => { if (tab === 'progress') drawChart(); });

async function init() {
  if (DEV_DATA) {
    try {
      const dev = await import('./dev/fixtures.js');
      const fx = sanitize(dev.buildFixture(DEV_DATA, buildRoutine));
      state = fx ? migrate(fx) : defaultState();
      save();
      dev.mountDevToggle(DEV_DATA);
    } catch (e) {
      console.error('No se pudieron cargar los datos de prueba', e);
    }
  }
  render();
}
init();

// En modo de pruebas no se registra (y se quita si ya estaba), para ver siempre la última versión de los archivos.
if (DEV_DATA) navigator.serviceWorker?.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:' && !DEV_DATA) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}
// Pide al navegador no borrar los datos aunque falte espacio.
navigator.storage?.persist?.().catch(() => {});
