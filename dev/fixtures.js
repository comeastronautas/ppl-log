// SOLO PARA PRUEBAS. Se carga únicamente con ?data=demo|worst|empty|one|huge en la URL,
// y guarda en un almacén aparte ("ppl-log-dev"): nunca toca tus datos reales.
// Sirve como prueba de regresión: abre la app con cada estado y revisa que nada se rompa.

let seq = 0;
const id = () => 'f' + (seq++).toString(36);
const pad = (n) => String(n).padStart(2, '0');
const ds = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const daysBefore = (k) => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() - k);
  return d;
};
const round25 = (x) => Math.round(x / 2.5) * 2.5;
const ORDER = ['push', 'pull', 'leg'];

function exercisesFrom(map) {
  return Object.entries(map).flatMap(([day, names]) => names.map((name) => ({ id: id(), name, day, archived: false })));
}

// Sesiones PPL hacia atrás desde ayer (cada 2–3 días), con progresión que se aplana con el tiempo.
function generate(exercises, count) {
  const gaps = [2, 2, 3];
  const ago = [];
  let k = 1;
  for (let i = 0; i < count; i++) {
    ago.push(k);
    k += gaps[i % gaps.length];
  }
  ago.reverse();
  return ago.map((daysAgo, i) => {
    const day = ORDER[i % 3];
    const d = daysBefore(daysAgo);
    const sets = [];
    exercises.filter((e) => e.day === day && !e.archived).forEach((e, j) => {
      const base = 20 + j * 12.5;
      const w = round25(base + 45 * (1 - Math.exp(-i / 180)));
      for (let s = 0; s < 3; s++) sets.push({ ex: e.id, kg: w, reps: 10 - s - (i % 2) });
    });
    return { id: id(), date: ds(d), day, sets, createdAt: d.getTime() };
  });
}

function demo(defaults) {
  const exercises = exercisesFrom(defaults);
  return { version: 1, exercises, sessions: generate(exercises, 30), draft: null, lastBackupAt: Date.now() };
}

function worst() {
  const exercises = exercisesFrom({
    push: [
      'Press inclinado con mancuernas en banco a 30° (agarre neutro)',
      '🔥 Fondos en paralelas con lastre',
      'Press militar',
      'Elevaciones laterales unilaterales en polea baja con pausa',
      'Tríceps',
    ],
    pull: ['Dominadas', 'Jalón al pecho con agarre supino estrecho y pausa de 2 s', 'Remo'],
    leg: ['Sentadilla', 'Elevación de talones de pie en máquina Smith', 'Prensa'],
  });
  const byName = (n) => exercises.find((e) => e.name.startsWith(n));
  const archived = { id: id(), name: 'Peso muerto convencional', day: 'leg', archived: true };
  exercises.push(archived);

  const sessions = generate(exercises, 40);
  const dominadas = byName('Dominadas').id;
  const talones = byName('Elevación de talones').id;
  const prensa = byName('Prensa').id;
  const inclinado = byName('Press inclinado').id;

  sessions.forEach((s, i) => {
    s.sets.forEach((x) => {
      if (x.ex === dominadas) x.kg = 0; // peso corporal
      if (x.ex === talones) x.reps = 50;
      if (x.ex === prensa) { x.kg = 400; x.reps = 20; }
    });
    if (s.day === 'leg') s.sets.push({ ex: archived.id, kg: 220, reps: 1 });
    if (i === 3) s.sets.push({ ex: 'ejercicio-que-ya-no-existe', kg: 12.5, reps: 15 });
  });

  // Última sesión de push: 12 series con decimales en el press inclinado.
  const lastPush = [...sessions].reverse().find((s) => s.day === 'push');
  lastPush.sets = lastPush.sets.filter((x) => x.ex !== inclinado);
  for (let n = 0; n < 12; n++) lastPush.sets.unshift({ ex: inclinado, kg: 102.75, reps: n < 6 ? 8 : 1 });

  // Dos entrenamientos el mismo día (el más reciente).
  const last = sessions[sessions.length - 1];
  const other = [...sessions].reverse().find((s) => s.day !== last.day && s.day !== 'push');
  sessions.push({ ...other, id: id(), date: last.date, sets: other.sets.map((x) => ({ ...x })), createdAt: last.createdAt + 1 });

  const draft = {
    id: id(),
    date: ds(daysBefore(0)),
    day: 'push',
    createdAt: Date.now(),
    sets: [
      { ex: inclinado, kg: 105, reps: 6 },
      { ex: inclinado, kg: 105, reps: 5 },
      { ex: byName('🔥').id, kg: 40.5, reps: 8 },
      { ex: byName('Elevaciones').id, kg: 1.25, reps: 30 },
    ],
  };
  return { version: 1, exercises, sessions, draft, lastBackupAt: Date.now() - 12 * 86400000 };
}

function one() {
  const exercises = exercisesFrom({ push: ['Press de banca'], pull: ['Dominadas'], leg: ['Sentadilla'] });
  const d = daysBefore(1);
  return {
    version: 1,
    exercises,
    sessions: [{ id: id(), date: ds(d), day: 'push', sets: [{ ex: exercises[0].id, kg: 60, reps: 1 }], createdAt: d.getTime() }],
    draft: null,
  };
}

function huge(defaults) {
  const exercises = exercisesFrom(defaults);
  return { version: 1, exercises, sessions: generate(exercises, 1000), draft: null };
}

export function buildFixture(kind, defaults) {
  switch (kind) {
    case 'worst': return worst();
    case 'empty': return { version: 1, exercises: [], sessions: [], draft: null };
    case 'one': return one();
    case 'huge': return huge(defaults);
    default: return demo(defaults);
  }
}

export function mountDevToggle(current) {
  const states = [['demo', 'Demo'], ['worst', 'Peor caso'], ['empty', 'Vacío'], ['one', 'Uno'], ['huge', '1000'], ['', 'Salir']];
  const style = document.createElement('style');
  style.textContent = `
    .dev-toggle { position: fixed; left: 50%; transform: translateX(-50%); bottom: calc(70px + env(safe-area-inset-bottom, 0px));
      z-index: 25; display: flex; gap: 2px; padding: 3px; border-radius: 10px; background: #d9d9d9;
      font: 600 11px/1 system-ui, sans-serif; box-shadow: 0 2px 10px rgba(0,0,0,.4); }
    .dev-toggle a { color: #333; text-decoration: none; padding: 6px 8px; border-radius: 7px; white-space: nowrap; }
    .dev-toggle a.on { background: #fff; color: #000; }`;
  document.head.appendChild(style);
  const bar = document.createElement('nav');
  bar.className = 'dev-toggle';
  bar.setAttribute('aria-label', 'Datos de prueba');
  bar.innerHTML = states.map(([k, label]) =>
    `<a href="${k ? '?data=' + k : './'}" class="${k === current ? 'on' : ''}">${label}</a>`).join('');
  document.body.appendChild(bar);
}
