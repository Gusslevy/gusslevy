// Pruebas Hevy completo (2027-01-01): progreso, biblioteca propia,
// medidas/fotos, compartir sin servidor y ajustes. Extrae funciones
// reales de src/app.js. Ejecutar: node tests/hevy-completo.test.js
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const src = fs.readFileSync(path.join(__dirname, "..", "src", "app.js"), "utf8");
function extractFn(name) {
  const start = src.indexOf("  function " + name + "(");
  assert(start >= 0, "no se encuentra " + name);
  const rest = src.slice(start + 10);
  const ends = ["\n  function ", "\n  // ———", "\n  const ", "\n  let "]
    .map((m) => rest.indexOf(m)).filter((i) => i > 0);
  return src.slice(start, start + 10 + Math.min(...ends));
}
const fns = [
  "fmtWeight", "fmtDateShort", "fmtDuration", "clampRir", "clampRpe",
  "localDateKey", "parseLocalDate", "startOfWeekMonday", "fmtBwWeight",
  "escapeHtml", "isPlainObject", "saneBump", "saneUid", "saneSafeId",
  "saneStr", "saneNum", "saneBool", "saneDateTime", "saneDayKey",
  "saneUnknownKeys", "saneEntries", "sanitizeSet", "sanitizeSets",
  "sanitizeHistoryExercise", "sanitizeHistoryEntry",
  "sanitizeLastByExercise", "sanitizeExerciseList", "sanitizeActiveSession",
  "defaultCompetition", "defaultCoach", "sanitizeCompetition",
  "sanitizeCoach", "defaultHevySettings", "defaultHevy",
  "sanitizeHevySettings", "sanitizeCustomExercise", "sanitizeHevy",
  "classifyMuscle", "hevySettingsOf", "convertWeight", "fmtWeightUnit",
  "sessionVolumeKg", "sessionWorkingSets", "historyInRange",
  "muscleSetsInRange", "muscleMap7d", "exercisePerformance",
  "weeklyStreak", "periodSummary", "encodeRoutineShare",
  "decodeRoutineShare", "workoutShareText", "sanitizePinnedNotes",
  "sanitizeStore", "sanitizeBodyWeights", "sanitizeDietPrefs",
  "sanitizeRestSecsByEx", "dietaParseCantidad", "dietaCantidadMax",
  "sanitizeDietaComidas", "sanitizeMiDieta", "validateBackup",
  "calc1RM", "isWorkingSet", "normalizeMuscle", "findExerciseMuscle",
];
const consts = [
  ...(src.match(/  const (?:DATA|DIETA|HEVY)_[A-Z_]+ = [^;\n]+;/g) || []),
  src.match(/  const SANE_SET_TYPES = .*;/)[0],
  src.match(/  const COACH_MUSCLES = \[[^\]]*\];/)[0],
  src.match(/  const COMP_CHECKLIST = \[[^\]]*\];/)[0],
  src.match(/  const DIETA_BLOQUES = \[[\s\S]*?\];/)[0],
  src.match(/  const DIETA_PERFILES = \[[\s\S]*?\];/)[0],
  "function dietaComidasBase() { return []; }",
  "function dietaPerfilBase() { return { actual: { nombre: '', comidas: [] }, guardadas: [] }; }",
];
const routines = JSON.parse(fs.readFileSync(
  path.join(__dirname, "..", "src", "routines.json"), "utf8")).routines;
const ctx = vm.createContext({
  console, routines,
  store: { lastByExercise: {}, history: [], activeSession: null, hevy: null },
  TextEncoder, TextDecoder, btoa, atob,
});
const F = vm.runInContext(
  [...consts, ...fns.map(extractFn), `;({ ${fns.join(", ")} });`].join("\n"), ctx);

let passed = 0;
function t(name, fn) { fn(); passed++; console.log("ok -", name); }
const session = (date, exercises, extra = {}) => ({
  id: "h-" + date, routineId: "r", routineName: "Torso",
  finishedAt: date + "T18:00:00", startedAt: date + "T17:00:00",
  durationMs: 3600000, exercises, ...extra,
});
const ex = (id, name, muscle, sets) => ({ exerciseId: id, name, muscle, notes: "", sets });
const work = (w, r, type = "normal") => ({ type, weight: w, reps: r, rir: 1, rpe: 8 });
const history = [
  session("2026-12-28", [ex("press", "Press banca", "Pectoral",
    [work(40, 10, "warmup"), work(80, 8), work(80, 7), work(60, 12, "drop")]),
    ex("remo", "Remo", "Dorsales", [work(70, 10), work(70, 9)])]),
  session("2026-12-30", [ex("sentadilla", "Sentadilla", "Cuádriceps",
    [work(100, 6), work(100, 6)])]),
  session("2027-01-01", [ex("press", "Press banca", "Pectoral",
    [work(82.5, 8), work(82.5, 8)])]),
];

t("clasificación: los 169 ejercicios oficiales caen en grupo conocido", () => {
  const unique = new Map();
  for (const r of routines) for (const e of r.exercises) unique.set(e.id, e);
  assert.strictEqual(unique.size, 169);
  const otros = [...unique.values()].filter((e) => F.classifyMuscle(e) === "Otros");
  assert.deepStrictEqual(otros.map((e) => e.name), []);
  assert.strictEqual(F.classifyMuscle({ name: "Curl martillo", muscle: "" }), "Bíceps");
  assert.strictEqual(F.classifyMuscle({ name: "Cosa rara", muscle: "" }), "Otros");
});

t("progreso: volumen sin calentamiento, series y distribución", () => {
  const from = new Date(2026, 11, 1);
  const to = new Date(2027, 0, 2);
  const s = F.periodSummary(history, [{ date: "2026-12-01", weight: 82 },
    { date: "2027-01-01", weight: 80.5 }], from, to);
  assert.strictEqual(s.sessions, 3);
  // 80*8+80*7+60*12+70*10+70*9+100*6*2+82.5*16 = 640+560+720+700+630+1200+1320
  assert.strictEqual(s.volume, 5770);
  assert.strictEqual(s.muscles["Pecho"], 5); // 2+descendente+2, sin calentamiento
  assert.strictEqual(s.muscles["Espalda"], 2);
  assert.strictEqual(s.bodyWeight.delta, -1.5);
  assert.strictEqual(s.topExercises[0].name, "Sentadilla");
});

t("mapa muscular 7 días con intensidad", () => {
  const map = F.muscleMap7d(history, new Date(2027, 0, 1, 20));
  const pecho = map.find((m) => m.muscle === "Pecho");
  assert.strictEqual(pecho.sets, 5);
  assert.strictEqual(pecho.level, 2);
  assert.strictEqual(map.find((m) => m.muscle === "Gemelos").level, 0);
});

t("rendimiento por ejercicio: mejor serie, 1RM y sesiones", () => {
  const p = F.exercisePerformance(history, "press");
  assert.strictEqual(p.sessions.length, 2);
  assert.strictEqual(p.maxWeight, 82.5);
  assert.strictEqual(p.bestSet.weight, 82.5);
  assert.ok(p.max1RM > 100);
  assert.strictEqual(p.totalSets, 5);
});

t("constancia: racha semanal sin que la semana en curso rompa", () => {
  const h = [];
  // Semanas del 7, 14 y 21 dic 2026 con 3 sesiones; semana actual 1.
  for (const monday of [7, 14, 21]) {
    for (const off of [0, 2, 4]) {
      h.push(session(`2026-12-${String(monday + off).padStart(2, "0")}`, []));
    }
  }
  h.push(session("2026-12-28", []));
  const streak = F.weeklyStreak(h, 3, new Date(2026, 11, 30, 12));
  assert.strictEqual(streak.thisWeek, 1);
  assert.strictEqual(streak.streak, 3);
});

t("medidas: 14 campos, saneado por fecha y valores", () => {
  assert.strictEqual(F.sanitizeHevy({}, false, { issues: 0 }).measures.length, 0);
  const clean = F.sanitizeHevy({ measures: [
    { date: "2027-01-01", values: { cintura: 84.26, grasa: 12.5, inventado: 9 } },
    { date: "2027-01-01", values: { cintura: 84 } },
  ] }, false, { issues: 0 });
  assert.strictEqual(clean.measures.length, 1);
  assert.strictEqual(clean.measures[0].values.cintura, 84);
  assert.strictEqual(clean.measures[0].values.inventado, undefined);
  const fields = src.split("\n").find((l) => l.includes("HEVY_MEASURE_FIELDS ="));
  assert.strictEqual((fields.match(/\["/g) || []).length, 14);
});

t("fotos: solo dataURL de imagen acotada; copia estricta rechaza basura", () => {
  const ok = F.sanitizeHevy({ photos: [{ id: "foto-1", date: "2027-01-01",
    note: "frente", dataUrl: "data:image/jpeg;base64,/9j/abc=" }] }, true, { issues: 0 });
  assert.strictEqual(ok.photos.length, 1);
  assert.strictEqual(F.sanitizeHevy({ photos: [{ id: "x", date: "2027-01-01",
    dataUrl: "javascript:alert(1)" }] }, true, { issues: 0 }), null);
  assert.strictEqual(F.sanitizeHevy({ photos: [{ id: "x", date: "2027-01-01",
    dataUrl: "data:image/jpeg;base64," + "A".repeat(200000) }] }, true, { issues: 0 }), null);
});

t("biblioteca propia: ejercicios, carpetas y rutinas saneados", () => {
  const clean = F.sanitizeHevy({
    customExercises: [{ id: "propio-1", name: "Press convergente",
      muscle: "Pecho", logType: "peso-reps", notes: "" },
      { id: "propio-2", name: "Plancha", muscle: "Core / Abdomen",
        logType: "tiempo", notes: "" }],
    folders: [{ id: "carpeta-1", name: "Empuje" }],
    customRoutines: [{ id: "rutina-propia-1", name: "Torso A",
      folderId: "carpeta-1", notes: "", exercises: [
        { id: "propio-1", name: "Press convergente", muscle: "Pecho",
          sets: 4, repsMin: 8, repsMax: 10, restSecs: 120, superset: "A",
          logType: "peso-reps", notes: "" }] },
      { id: "rutina-propia-2", name: "Huérfana", folderId: "no-existe",
        notes: "", exercises: [] }],
  }, true, { issues: 0 });
  assert.strictEqual(clean.customExercises.length, 2);
  assert.strictEqual(clean.customRoutines[0].folderId, "carpeta-1");
  assert.strictEqual(clean.customRoutines[0].exercises[0].superset, "A");
  assert.strictEqual(clean.customRoutines[1].folderId, null);
});

t("ajustes: unidad, toggles y descanso con topes", () => {
  const s = F.sanitizeHevySettings({ unit: "lb", sound: false,
    vibration: "sí", showRpe: false, autoRest: false, defaultRest: 9999 },
    false, { issues: 0 });
  assert.strictEqual(s.unit, "lb");
  assert.strictEqual(s.sound, false);
  assert.strictEqual(s.vibration, true); // valor roto no apaga nada
  assert.strictEqual(s.defaultRest, 600);
  assert.strictEqual(F.convertWeight(100, "lb"), 220.5);
  assert.strictEqual(F.fmtWeightUnit(100, "kg"), "100 kg");
});

t("compartir rutina por código: ida y vuelta con acentos, sin servidor", () => {
  const routine = { name: "Torso áéí", notes: "ñ", exercises: [
    { id: "press", name: "Press banca", muscle: "Pectoral", sets: 4,
      repsMin: 6, repsMax: 8, targetReps: "4x6-8", restSecs: 180, notes: "" }] };
  const code = F.encodeRoutineShare(routine);
  assert.ok(code.startsWith("GUSFITNESS-RUTINA:"));
  const back = F.decodeRoutineShare(code);
  assert.strictEqual(back.name, "Torso áéí");
  assert.strictEqual(back.exercises[0].sets, 4);
  assert.strictEqual(F.decodeRoutineShare("basura"), null);
  assert.strictEqual(F.decodeRoutineShare(""), null);
});

t("compartir entreno en texto con PR y sin calentamiento", () => {
  const h = session("2027-01-01", [ex("press", "Press banca", "Pectoral",
    [work(40, 10, "warmup"), { ...work(82.5, 8), isPR: true }])]);
  const text = F.workoutShareText(h, "kg");
  assert.ok(text.includes("Press banca: 82,5 kg×8 🏆"));
  assert.ok(!text.includes("40 kg×10"));
});

t("copia: bloque Hevy ida/vuelta y copia antigua lo conserva", () => {
  const hevy = { ...F.defaultHevy(),
    customExercises: [{ id: "propio-1", name: "X", muscle: "Pecho",
      logType: "reps", notes: "" }] };
  const clean = F.validateBackup({ app: "Gus Fitness", version: 3,
    store: { lastByExercise: {}, history: [], activeSession: null,
      pinnedNotes: {}, hevy } });
  assert.strictEqual(clean.store.hevy.customExercises.length, 1);
  assert.strictEqual(clean.keepHevy, undefined);
  const old = F.validateBackup({ app: "Gus Fitness", version: 3,
    store: { lastByExercise: {}, history: [], activeSession: null } });
  assert.strictEqual(old.keepHevy, true);
  assert.strictEqual(old.keepPinnedNotes, true);
  const broken = F.validateBackup({ app: "Gus Fitness", version: 3,
    store: { lastByExercise: {}, history: [], activeSession: null,
      hevy: { photos: [{ id: "x", date: "2027-01-01", dataUrl: "no" }] } } });
  assert.strictEqual(broken, null);
});

t("interfaz: vistas y accesos presentes, Comer sin referencias nuevas", () => {
  for (const needle of ["renderProgreso", "renderBiblioteca", "renderAjustes",
    "Mapa muscular", "Medidas corporales · 14", "Fotos de progreso",
    "Reporte mensual", "Comparar dos ejercicios", "Importar rutina por código",
    "quick-progreso", "quick-biblioteca", "quick-ajustes",
    "customRoutinesHtml", "startCustomRoutine", "hide-rpe"]) {
    assert.ok(src.includes(needle), "falta " + needle);
  }
  const comer = src.slice(src.indexOf("function renderComer"),
    src.indexOf("function renderAlimentos"));
  assert.ok(!/hevyData|renderProgreso|renderBiblioteca/.test(comer),
    "Comer no debe tocar el bloque Hevy");
});

console.log(`hevy-completo: ${passed} pruebas OK`);
