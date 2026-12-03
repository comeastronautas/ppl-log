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

// Ejercicios iniciales: se pueden renombrar, borrar o agregar en Ajustes.
const DEFAULT_EXERCISES = {
  push: ['Press de banca', 'Press inclinado con mancuernas', 'Press militar', 'Elevaciones laterales', 'Extensión de tríceps en polea'],
  pull: ['Dominadas', 'Remo con barra', 'Jalón al pecho', 'Face pull', 'Curl de bíceps'],
  leg:  ['Sentadilla', 'Peso muerto rumano', 'Prensa de pierna', 'Curl femoral', 'Elevación de talones'],
};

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
const volume = (sets) => sets.reduce((a, x) => a + x.kg * x.reps, 0);

/* ---------------- Estado ---------------- */

function defaultState() {
  return {
    version: 1,
    exercises: DAY_ORDER.flatMap((day) =>
      DEFAULT_EXERCISES[day].map((name) => ({ id: uid(), name, day, archived: false }))
    ),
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
    .map((e) => ({ id: e.id, name: String(e.name ?? '').trim() || 'Sin nombre', day: e.day, archived: !!e.archived }));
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
    ? { id: String(d.id || uid()), date: d.date, day: d.day, sets: cleanSets(d.sets), createdAt: Number(d.createdAt) || Date.now(), editing: !!d.editing }
    : null;
  return {
    version: 1,
    exercises,
    sessions,
    draft,
    lastBackupAt: Number(s.lastBackupAt) || 0,
    backupSnoozeUntil: Number(s.backupSnoozeUntil) || 0,
  };
}

function load() {
  try {
    return sanitize(JSON.parse(localStorage.getItem(STORE_KEY))) || defaultState();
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

function bestKg(exId, excludeId) {
  let best = -Infinity;
  for (const s of state.sessions) {
    if (s.id === excludeId) continue;
    for (const x of s.sets) if (x.ex === exId && x.kg > best) best = x.kg;
  }
  return best;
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
    const top = sets.reduce((a, b) => (b.kg > a.kg || (b.kg === a.kg && b.reps > a.reps) ? b : a));
    pts.push({
      date: s.date,
      t: parseDate(s.date).getTime(),
      max: top.kg,
      topReps: top.reps,
      rm: round1(Math.max(...sets.map((x) => e1rm(x.kg, x.reps)))),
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
  renaming: null, // id del ejercicio que se está renombrando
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
  if (ui.renaming) {
    const input = document.querySelector('.rename-input');
    if (input) {
      input.focus();
      input.select();
    }
  }
  runPendingAnimation();
}

function goTab(t) {
  if (t === tab) {
    window.scrollTo({ top: 0, behavior: reduceMotion.matches ? 'auto' : 'smooth' });
    return;
  }
  tab = t;
  ui.highlight = null;
  ui.renaming = null;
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

function renderSession() {
  const d = state.draft;
  const D = DAYS[d.day];
  const exIds = activeExercises(d.day).map((e) => e.id);
  for (const s of d.sets) if (!exIds.includes(s.ex)) exIds.push(s.ex);

  let html = `<div style="--c:${D.color}">
    <div class="session-head">
      <span class="pill">${D.label}</span>
      <input type="date" class="date-input" data-change="draft-date" value="${d.date}" max="${todayStr()}" aria-label="Fecha">
      <span class="muted small">${plural(d.sets.length, 'serie', 'series')}${volume(d.sets) > 0 ? ` · ${num(volume(d.sets))}\u00A0kg` : ''}</span>
    </div>`;
  if (d.editing) html += `<p class="note">Estás editando un entrenamiento guardado.</p>`;
  if (!exIds.length) {
    html += `<div class="empty">No tienes ejercicios en ${D.label}.<br>
      <button class="btn" data-action="go-settings">Agregar ejercicios</button></div>`;
  }
  for (const id of exIds) html += renderExCard(id);
  html += `<div class="actions">
      <button class="btn ghost" data-action="discard">${d.editing ? 'Cancelar' : 'Descartar'}</button>
      <button class="btn primary" data-action="finish">${d.editing ? 'Guardar cambios' : 'Terminar entrenamiento'}</button>
    </div>
  </div>`;
  return html;
}

function renderExCard(id) {
  const ex = exById(id);
  const name = ex ? ex.name : 'Ejercicio eliminado';
  const d = state.draft;
  const mine = d.sets.map((s, i) => ({ ...s, i })).filter((s) => s.ex === id);
  const prev = previousSets(id);
  const best = bestKg(id, d.id);
  // Prellenar: la última serie de hoy o, si no hay, la primera de la vez anterior.
  const ref = mine[mine.length - 1] || prev?.sets[0];

  const setsHtml = mine.length
    ? `<ol class="sets">${mine.map((s, n) => `<li data-i="${s.i}">
        <span class="n">${n + 1}</span>
        <span class="v"><b>${num(s.kg)}</b> kg × <b>${s.reps}</b></span>
        ${best > -Infinity && s.kg > best ? '<span class="pr">PR</span>' : ''}
        <button class="icon-btn" data-action="del-set" data-i="${s.i}" aria-label="Borrar serie ${n + 1}">✕</button>
      </li>`).join('')}</ol>`
    : '';

  return `<div class="ex-card${mine.length ? ' done' : ''}">
    <div class="ex-head"><h3>${esc(name)}</h3>${mine.length ? `<span class="count">${mine.length}</span>` : ''}</div>
    <p class="prev">${prev ? `Anterior (${fmtDate(prev.date, SHORT)}): ${setsStr(prev.sets)}` : 'Primera vez'}</p>
    ${setsHtml}
    <div class="add-row">
      <label class="field"><input class="kg" type="text" inputmode="decimal" enterkeyhint="next" autocomplete="off" maxlength="7" placeholder="0" value="${ref ? ref.kg : ''}" aria-label="Peso en kg"><span>kg</span></label>
      <label class="field"><input class="reps" type="text" inputmode="numeric" enterkeyhint="done" autocomplete="off" maxlength="3" placeholder="0" value="${ref ? ref.reps : ''}" aria-label="Repeticiones"><span>reps</span></label>
      <button class="btn add" data-action="add-set" data-ex="${esc(id)}">+ Serie</button>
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
  const all = exerciseSeries(ex.id);
  const cutoff = ui.range === 'all' ? -Infinity : parseDate(todayStr()).getTime() - RANGES[ui.range][1] * 86400000;
  const pts = all.filter((p) => p.t >= cutoff);
  const M = METRICS[ui.metric];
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
    const rec = all.reduce((a, p) => (p.max > a.max || (p.max === a.max && p.topReps > a.topReps) ? p : a));
    const bestRm = Math.max(...all.map((p) => p.rm));
    const diff = pts.length >= 2 ? round1(pts[pts.length - 1][ui.metric] - pts[0][ui.metric]) : null;
    const bodyweight = rec.max === 0; // nunca se usó peso extra (p. ej. dominadas)
    stats = `<div class="stats">
      <div class="stat"><span class="lbl">Récord</span>
        <b>${bodyweight ? plural(rec.topReps, 'rep', 'reps') : num(rec.max) + ' kg'}</b>
        <span class="sub">${bodyweight ? 'peso corporal' : '× ' + plural(rec.topReps, 'rep', 'reps')} · ${fmtDate(rec.date, SHORT)}</span></div>
      <div class="stat"><span class="lbl">1RM estimado</span><b>${bestRm > 0 ? num(bestRm) + ' kg' : '—'}</b><span class="sub">mejor marca</span></div>
      <div class="stat"><span class="lbl">Cambio (${RANGES[ui.range][0]})</span>
        <b class="${diff > 0 ? 'up' : diff < 0 ? 'down' : ''}">${diff == null ? '—' : (diff > 0 ? '+' : '') + num(diff) + ' ' + M.unit}</b>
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
    ${chips('metric', METRICS, ui.metric)}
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
  let html = `<p class="eyebrow">Tus ejercicios por día. Toca un nombre para cambiarlo y usa ↑ ↓ para ordenarlos como los haces en el gym.</p>`;
  for (const k of DAY_ORDER) {
    const D = DAYS[k];
    const list = activeExercises(k);
    html += `<div class="card" style="--c:${D.color}">
      <div class="row-between"><span class="pill">${D.label}</span><span class="muted small">${plural(list.length, 'ejercicio', 'ejercicios')}</span></div>
      <ul class="ex-list">${list.map((e, i) => (ui.renaming === e.id
        ? `<li>
            <input class="rename-input" type="text" value="${esc(e.name)}" maxlength="${LIMITS.name}" enterkeyhint="done" data-id="${esc(e.id)}" aria-label="Nuevo nombre">
            <button class="icon-btn ok" data-action="ex-rename-save" data-id="${esc(e.id)}" aria-label="Guardar nombre">✓</button>
            <button class="icon-btn" data-action="ex-rename-cancel" aria-label="Cancelar">✕</button>
          </li>`
        : `<li>
            <button class="name" data-action="ex-rename" data-id="${esc(e.id)}" aria-label="Renombrar ${esc(e.name)}">${esc(e.name)}</button>
            <button class="icon-btn" data-action="ex-up" data-id="${esc(e.id)}" ${i === 0 ? 'disabled' : ''} aria-label="Subir ${esc(e.name)}">↑</button>
            <button class="icon-btn" data-action="ex-down" data-id="${esc(e.id)}" ${i === list.length - 1 ? 'disabled' : ''} aria-label="Bajar ${esc(e.name)}">↓</button>
            <button class="icon-btn" data-action="ex-delete" data-id="${esc(e.id)}" aria-label="Quitar ${esc(e.name)}">✕</button>
          </li>`)).join('')}</ul>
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

function moveEx(id, dir) {
  const ex = exById(id);
  const list = activeExercises(ex.day);
  const other = list[list.indexOf(ex) + dir];
  if (!other) return;
  const a = state.exercises.indexOf(ex);
  const b = state.exercises.indexOf(other);
  [state.exercises[a], state.exercises[b]] = [state.exercises[b], state.exercises[a]];
  save();
  render();
}

function saveRename(id) {
  const input = document.querySelector('.rename-input');
  const ex = exById(id);
  const name = input ? input.value.trim().slice(0, LIMITS.name) : '';
  if (!name) return toast('Escribe un nombre');
  if (ex) ex.name = name;
  ui.renaming = null;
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
          <div class="small"><b>${num(p.kg)}\u00A0kg</b> <span class="muted">· antes ${num(p.prev)}\u00A0kg</span></div>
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
    state.draft = { id: uid(), date: todayStr(), day: el.dataset.day, sets: [], createdAt: Date.now() };
    save();
    render();
    scrollTop();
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
    const best = bestKg(exId, d.id);
    const todayMax = Math.max(-Infinity, ...d.sets.filter((x) => x.ex === exId).map((x) => x.kg));
    const newRecord = best > -Infinity && kgVal > best && kgVal > todayMax;

    d.sets.push({ ex: exId, kg: kgVal, reps: repsRaw });
    save();
    ui.anim = { type: 'set-added', index: d.sets.length - 1, pr: newRecord };
    render();
    if (newRecord) {
      navigator.vibrate?.([25, 50, 25]);
      toast(`🏆 ¡Nuevo récord! ${num(kgVal)}\u00A0kg`);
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
      const prev = bestKg(g.ex, d.id);
      const top = Math.max(...g.sets.map((x) => x.kg));
      return prev > -Infinity && top > prev ? { ex: g.ex, kg: top, prev } : null;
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
  'ex-rename'(el) {
    ui.renaming = el.dataset.id;
    render();
  },
  'ex-rename-save'(el) { saveRename(el.dataset.id); },
  'ex-rename-cancel'() {
    ui.renaming = null;
    render();
  },
  'ex-up'(el) { moveEx(el.dataset.id, -1); },
  'ex-down'(el) { moveEx(el.dataset.id, 1); },
  async 'ex-delete'(el) {
    const ex = exById(el.dataset.id);
    if (!ex) return;
    const used = state.sessions.some((s) => s.sets.some((x) => x.ex === ex.id)) || state.draft?.sets.some((x) => x.ex === ex.id);
    if (used) {
      const ok = await confirmSheet(`¿Quitar "${ex.name}" de tu rutina?`, 'Su historial se conserva y puedes restaurarlo después.', { ok: 'Quitar' });
      if (!ok) return;
      ex.archived = true;
    } else {
      const ok = await confirmSheet(`¿Eliminar "${ex.name}"?`, '', { ok: 'Eliminar', danger: true });
      if (!ok) return;
      state.exercises = state.exercises.filter((e) => e !== ex);
    }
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
        const data = sanitize(JSON.parse(txt));
        if (!data) throw new Error('formato');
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
  if (ui.renaming) {
    ui.renaming = null;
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
  if (el && !el.disabled) actions[el.dataset.action]?.(el, e);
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
    if (ui.renaming) {
      ui.renaming = null;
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
  } else if (t.matches('.rename-input')) {
    e.preventDefault();
    saveRename(t.dataset.id);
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
      state = sanitize(dev.buildFixture(DEV_DATA, DEFAULT_EXERCISES)) || defaultState();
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
