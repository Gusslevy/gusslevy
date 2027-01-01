// Pruebas del bloque de registro Hevy (2027-01-01): Anterior tocable,
// RPE, notas fijadas, superseries con color/salto, aproximación,
// entreno libre, copia de seguridad y calentamiento excluido.
// Extrae las funciones reales de src/app.js.
// Ejecutar: node tests/hevy-registro.test.js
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
    .map((m) => rest.indexOf(m))
    .filter((i) => i > 0);
  return src.slice(start, start + 10 + Math.min(...ends));
}
function extractConst(name) {
  const m = src.match(new RegExp("^  const " + name + " = .*;$", "m"));
  assert(m, "no se encuentra const " + name);
  return m[0];
}
const fns = [
  "fmtWeight", "editableValue", "validateLiveValue", "liveValueError",
  "clampRir", "clampRpe", "localDateKey", "startOfWeekMonday", "escapeHtml",
  "isPlainObject", "saneBump", "saneUid", "saneSafeId", "saneStr", "saneNum",
  "saneBool", "saneDateTime", "saneDayKey", "saneUnknownKeys", "saneEntries",
  "sanitizeSet", "sanitizeSets", "sanitizeHistoryExercise",
  "sanitizeHistoryEntry", "sanitizeLastByExercise", "sanitizeExerciseList",
  "sanitizeActiveSession", "defaultCompetition", "defaultCoach",
  "sanitizeCompetition", "sanitizeCoach", "sanitizePinnedNotes",
  "sanitizeStore", "sanitizeBodyWeights", "sanitizeDietPrefs",
  "sanitizeRestSecsByEx", "dietaParseCantidad", "dietaCantidadMax",
  "sanitizeDietaComidas", "sanitizeMiDieta", "validateBackup", "csvCell",
  "calc1RM", "isWorkingSet", "bestWorkingSet", "isIsoExercise",
  "progressionStep", "isCardioExercise", "isTimeExercise",
  "isOptionalWeightExercise", "normalizeMuscle", "findExerciseMuscle",
  "repsTopForSet", "weightUpExcluded", "qualifyingWeights",
  "getWeightUpNotice", "initialWeightForExercise", "buildInitialExerciseData",
  "bestHistoric1RM", "checkSetPR", "secondaryMuscles",
  "getWeeklyMuscleVolume", "supersetBlock", "nextSupersetTarget",
  "isSupersetFirst", "shouldStartRest", "copyAnteriorToSet",
  "calcWarmupSets", "addWarmupSets", "freeExerciseId", "makeFreeExercise",
  "addExerciseToSession", "idsRutinasGustavo",
  "construirDatosSincronizacion", "buildHistoryCSV",
];
const consts = [
  ...(src.match(/  const (?:DATA|DIETA)_[A-Z_]+ = [^;\n]+;/g) || []),
  extractConst("SANE_SET_TYPES"),
  extractConst("SUPERSET_COLORS"),
  extractConst("WEIGHT_UP_RECENCY_MS"),
  src.match(/  const COACH_MUSCLES = \[[^\]]*\];/)[0],
  src.match(/  const COMP_CHECKLIST = \[[^\]]*\];/)[0],
  src.match(/  const DIETA_BLOQUES = \[[\s\S]*?\];/)[0],
  src.match(/  const DIETA_PERFILES = \[[\s\S]*?\];/)[0],
  "function getLast(id) { return store.lastByExercise[id] || null; }",
  // dietaPerfilBase/dietaComidasBase viven junto al constructor; para
  // validar copias sin dietas basta una base vacía equivalente.
  "function dietaComidasBase() { return []; }",
  "function dietaPerfilBase() { return { actual: { nombre: '', comidas: [] }, guardadas: [] }; }",
];
const ctx = vm.createContext({
  console,
  store: { lastByExercise: {}, history: [], activeSession: null, pinnedNotes: {} },
  routines: [],
});
const F = vm.runInContext(
  [...consts, ...fns.map(extractFn), `;({ ${fns.join(", ")} });`].join("\n"),
  ctx
);

let passed = 0;
function t(name, fn) { fn(); passed++; console.log("ok -", name); }
const D = (y, m, d) => new Date(y, m - 1, d, 18, 0, 0);

// 1. Anterior tocable
t("anterior: copia peso/reps y marca manual (precarga no pisa)", () => {
  const set = { type: "normal", weight: 60, reps: 8, autoWeight: true, autoReps: true };
  assert.strictEqual(F.copyAnteriorToSet(set, { weight: 72.5, reps: 10, rir: 1 }), true);
  assert.strictEqual(set.weight, 72.5);
  assert.strictEqual(set.reps, 10);
  assert.strictEqual(set.autoWeight, false);
  assert.strictEqual(set.autoReps, false);
  assert.strictEqual(F.copyAnteriorToSet(set, null), false);
  assert.strictEqual(F.copyAnteriorToSet(set, { weight: null, reps: null }), false);
  // Solo peso previo: reps intactas.
  const s2 = { weight: null, reps: 9, autoWeight: true, autoReps: false };
  F.copyAnteriorToSet(s2, { weight: 50, reps: null });
  assert.strictEqual(s2.weight, 50);
  assert.strictEqual(s2.reps, 9);
});

// 2. RPE
t("RPE: 6-10 en pasos de 0,5, vacío válido, fuera rechazado", () => {
  assert.deepStrictEqual({ ...F.validateLiveValue("rpe", "8,5") }, { ok: true, value: 8.5 });
  assert.deepStrictEqual({ ...F.validateLiveValue("rpe", "10") }, { ok: true, value: 10 });
  assert.deepStrictEqual({ ...F.validateLiveValue("rpe", "6") }, { ok: true, value: 6 });
  assert.deepStrictEqual({ ...F.validateLiveValue("rpe", "") }, { ok: true, value: null });
  for (const bad of ["5,5", "10,5", "8,3", "abc", "-8"]) {
    assert.strictEqual(F.validateLiveValue("rpe", bad).ok, false, bad);
  }
  assert.strictEqual(F.clampRpe(8.3), 8.5);
  assert.strictEqual(F.clampRpe(11), null);
  assert.strictEqual(F.clampRpe(null), null);
});
t("RPE y RIR conviven sin convertirse ni pisarse (saneado)", () => {
  const clean = F.sanitizeSet(
    { type: "normal", weight: 70, reps: 10, rir: 2, rpe: 8.5, done: true }, { issues: 0 });
  assert.strictEqual(clean.rir, 2);
  assert.strictEqual(clean.rpe, 8.5);
  const old = F.sanitizeSet({ type: "normal", weight: 70, reps: 10, rir: 1 }, { issues: 0 });
  assert.strictEqual(old.rir, 1);
  assert.strictEqual(old.rpe, null); // dato antiguo: no se inventa RPE
  const bad = F.sanitizeSet({ type: "normal", weight: 70, reps: 10, rpe: 99 }, { issues: 0 });
  assert.strictEqual(bad.rpe, null);
});

// 3. Notas fijadas
t("nota fijada: persiste por id, se sanea y vacía se borra", () => {
  const clean = F.sanitizePinnedNotes(
    { press: "  Banco a 30°  ", curl: "", roto: 42, "": "x" }, false, { issues: 0 });
  assert.strictEqual(clean.press, "Banco a 30°");
  assert.strictEqual(clean.curl, undefined);
  assert.strictEqual(F.sanitizePinnedNotes("roto", true, { issues: 0 }), null);
  assert.deepStrictEqual({ ...F.sanitizePinnedNotes(undefined, true, { issues: 0 }) }, {});
});

// 4. Superseries color/salto/descanso
const ssList = [
  { id: "a1", name: "Curl", superset: "A" },
  { id: "a2", name: "Press francés", superset: "A" },
  { id: "solo", name: "Sentadilla" },
  { id: "b1", name: "Jalón", superset: "A" },
  { id: "b2", name: "Remo", superset: "A" },
];
t("superserie: letra y color por bloque (A morado, B azul)", () => {
  const a = F.supersetBlock(ssList, 0);
  const b = F.supersetBlock(ssList, 3);
  assert.strictEqual(a.label, "A");
  assert.strictEqual(b.label, "B");
  assert.notStrictEqual(a.color, b.color);
  assert.strictEqual(F.supersetBlock(ssList, 2), null);
  assert.strictEqual(F.supersetBlock(ssList, 1).label, "A");
});
t("superserie: salto al siguiente y vuelta al cerrar ronda; descanso solo al cerrar", () => {
  const exercises = {
    a1: { sets: [{ done: true }, { done: false }] },
    a2: { sets: [{ done: false }, { done: false }] },
  };
  let jump = F.nextSupersetTarget(ssList, 0, exercises, 0);
  assert.strictEqual(jump.exId, "a2");
  assert.strictEqual(jump.setIdx, 0);
  exercises.a2.sets[0].done = true;
  jump = F.nextSupersetTarget(ssList, 1, exercises, 0);
  assert.strictEqual(jump.exId, "a1");
  assert.strictEqual(jump.setIdx, 1);
  const sets = [{ type: "normal" }, { type: "normal" }];
  assert.strictEqual(F.shouldStartRest(ssList, 0, sets, 0), false); // mitad de ronda
  assert.strictEqual(F.shouldStartRest(ssList, 1, sets, 0), true); // ronda cerrada
  assert.strictEqual(F.nextSupersetTarget(ssList, 2, exercises, 0), null);
});

// 5. Aproximación
t("aproximación: barra/40/60/80% redondeado a 2,5 y reps decrecientes", () => {
  const list = F.calcWarmupSets(100, 20);
  assert.strictEqual(JSON.stringify(list.map((s) => [s.weight, s.reps])),
    JSON.stringify([[20, 10], [40, 8], [60, 5], [80, 3]]));
  assert.ok(list.every((s) => s.type === "warmup"));
  assert.strictEqual(JSON.stringify(F.calcWarmupSets(60, 20).map((s) => s.weight)),
    JSON.stringify([20, 25, 35, 47.5]));
  assert.strictEqual(F.calcWarmupSets(20, 20).length, 0);
  assert.strictEqual(F.calcWarmupSets(0, 20).length, 0);
  assert.ok(F.calcWarmupSets(50, 0).every((s) => s.weight < 50));
});
t("aproximación: se añade como calentamiento sin borrar lo escrito ni duplicar", () => {
  const sets = [
    { type: "normal", weight: 100, reps: 8, done: false },
    { type: "normal", weight: 100, reps: 8, done: false },
  ];
  assert.strictEqual(F.addWarmupSets(sets, 100, 20), 4);
  assert.strictEqual(sets.length, 6);
  assert.strictEqual(sets[4].weight, 100);
  assert.strictEqual(sets[0].type, "warmup");
  assert.strictEqual(F.addWarmupSets(sets, 100, 20), 0); // ya están
  assert.strictEqual(sets.length, 6);
});

// 6. Entreno libre
t("libre: id estable por nombre y conocido conserva su id, sin duplicar", () => {
  assert.strictEqual(F.freeExerciseId("Press inclinado con mancuernas"),
    "libre-press-inclinado-con-mancuernas");
  assert.strictEqual(F.freeExerciseId("  Sentadilla búlgara "),
    F.freeExerciseId("sentadilla bulgara"));
  const sess = { isFree: true, exerciseList: [], exercises: {} };
  const known = { id: "press", name: "Press", muscle: "Pectoral", sets: 3, repsMin: 8, repsMax: 10 };
  assert.strictEqual(F.addExerciseToSession(sess, known), true);
  assert.strictEqual(sess.exerciseList[0].id, "press");
  assert.strictEqual(sess.exercises.press.sets.length, 3);
  assert.strictEqual(sess.exercises.press.sets[0].rpe, null);
  assert.strictEqual(F.addExerciseToSession(sess, known), false);
  const free = F.makeFreeExercise("Hip thrust en máquina Smith");
  assert.strictEqual(F.addExerciseToSession(sess, free), true);
  assert.strictEqual(sess.currentExId, free.id);
  assert.strictEqual(F.makeFreeExercise("   "), null);
});
t("libre: sesión e historial saneados conservan isFree, RPE y dolor no se mezcla", () => {
  const sess = F.sanitizeActiveSession({
    routineId: "libre", routineName: "Entreno libre", isFree: true,
    startedAt: D(2027, 1, 1).toISOString(),
    exerciseList: [{ id: "libre-x", name: "X", muscle: "", sets: 3 }],
    exercises: { "libre-x": { sets: [{ type: "normal", weight: 50, reps: 10, rpe: 9, done: true }], notes: "" } },
    currentExId: "libre-x", notes: "",
  }, true, { issues: 0 });
  assert.strictEqual(sess.isFree, true);
  assert.strictEqual(sess.exercises["libre-x"].sets[0].rpe, 9);
  const hist = F.sanitizeHistoryEntry({
    id: "h1", routineId: "libre", routineName: "Entreno libre", isFree: true,
    finishedAt: D(2027, 1, 1).toISOString(), startedAt: D(2027, 1, 1).toISOString(),
    exercises: [{ exerciseId: "libre-x", name: "X", muscle: "", notes: "",
      sets: [{ type: "normal", weight: 50, reps: 10, rir: 1, rpe: 9 }] }],
  }, true, { issues: 0 });
  assert.strictEqual(hist.isFree, true);
  assert.strictEqual(hist.exercises[0].sets[0].rpe, 9);
});

// 7. Copia de seguridad ida/vuelta + antigua
function backupStore(extra) {
  return {
    lastByExercise: {},
    history: [{
      id: "h1", routineId: "libre", routineName: "Entreno libre", isFree: true,
      finishedAt: D(2027, 1, 1).toISOString(), startedAt: D(2027, 1, 1).toISOString(),
      exercises: [{ exerciseId: "press", name: "Press", muscle: "Pectoral", notes: "",
        sets: [{ type: "warmup", weight: 40, reps: 10 },
               { type: "normal", weight: 80, reps: 8, rir: 2, rpe: 8 }] }],
    }],
    activeSession: null,
    ...extra,
  };
}
t("copia: ida y vuelta con RPE, nota fijada y sesión libre", () => {
  const data = { app: "Gus Fitness", version: 3, exportedAt: new Date().toISOString(),
    store: backupStore({ pinnedNotes: { press: "Agarre cerrado" } }) };
  const clean = F.validateBackup(JSON.parse(JSON.stringify(data)));
  assert(clean);
  assert.strictEqual(clean.keepPinnedNotes, undefined);
  assert.strictEqual(clean.store.pinnedNotes.press, "Agarre cerrado");
  assert.strictEqual(clean.store.history[0].isFree, true);
  assert.strictEqual(clean.store.history[0].exercises[0].sets[1].rpe, 8);
  assert.strictEqual(clean.store.history[0].exercises[0].sets[1].rir, 2);
});
t("copia antigua sin lo nuevo: valida y no borra notas fijadas actuales", () => {
  const data = { app: "Gus Fitness", version: 3,
    store: { lastByExercise: {}, history: [], activeSession: null } };
  const clean = F.validateBackup(data);
  assert(clean);
  assert.strictEqual(clean.keepPinnedNotes, true);
  assert.deepStrictEqual({ ...clean.store.pinnedNotes }, {});
});
t("copia con nota fijada rota se rechaza en estricto", () => {
  const data = { app: "Gus Fitness", version: 3,
    store: backupStore({ pinnedNotes: "roto" }) };
  assert.strictEqual(F.validateBackup(data), null);
});

// 8. Calentamiento excluido de volumen/PR/subir peso/última vez
t("calentamiento no cuenta en volumen semanal ni RIR", () => {
  const now = D(2026, 12, 19); // sábado; semana desde lunes 14
  const history = [{
    finishedAt: D(2026, 12, 14).toISOString(),
    exercises: [{ exerciseId: "press", name: "Press", muscle: "Pectoral", sets: [
      { type: "warmup", weight: 100, reps: 10, rir: 0 },
      { type: "warmup", weight: 90, reps: 10, rir: 0 },
      { type: "normal", weight: 80, reps: 8, rir: 2 },
    ] }],
  }];
  const vol = F.getWeeklyMuscleVolume(history, [], now);
  assert.strictEqual(vol.volume["Pecho"], 1);
  assert.strictEqual(vol.rir.total, 1);
  assert.strictEqual(vol.rir.avg, 2);
});
t("calentamiento no cuenta en PR ni en mejor serie (última vez)", () => {
  const sets = [
    { type: "warmup", weight: 120, reps: 10 },
    { type: "normal", weight: 80, reps: 8 },
  ];
  assert.strictEqual(F.bestWorkingSet(sets).weight, 80);
  assert.strictEqual(F.bestWorkingSet([{ type: "warmup", weight: 120, reps: 10 }]), null);
  const history = [{ finishedAt: D(2026, 12, 7).toISOString(),
    exercises: [{ exerciseId: "press", sets: [{ type: "warmup", weight: 200, reps: 10 }] }] }];
  // Sin histórico de trabajo no hay PR que batir con un calentamiento.
  assert.strictEqual(F.checkSetPR("press", 210, 10, { type: "warmup", history, stored: null }), null);
  assert.strictEqual(F.checkSetPR("press", 210, 10, { type: "normal", history, stored: null }), null);
});
t("calentamiento no cuenta en la regla de subir peso (dos semanas)", () => {
  const ex = { id: "press", name: "Press", sets: 3, repsMin: 8, repsMax: 10, targetReps: "3x8-10" };
  const mk = (date) => ({ finishedAt: date.toISOString(), exercises: [{ exerciseId: "press", sets: [
    { type: "warmup", weight: 40, reps: 10 },
    { type: "normal", weight: 70, reps: 10 },
    { type: "normal", weight: 70, reps: 10 },
    { type: "normal", weight: 70, reps: 10 },
  ] }] });
  const notice = F.getWeightUpNotice(ex, [mk(D(2026, 12, 14)), mk(D(2026, 12, 7))], D(2026, 12, 19));
  assert(notice && notice.weight === 70);
  // Solo calentamientos al tope: no avisa.
  const warmOnly = (date) => ({ finishedAt: date.toISOString(), exercises: [{ exerciseId: "press", sets: [
    { type: "warmup", weight: 70, reps: 10 },
    { type: "warmup", weight: 70, reps: 10 },
    { type: "warmup", weight: 70, reps: 10 },
  ] }] });
  assert.strictEqual(
    F.getWeightUpNotice(ex, [warmOnly(D(2026, 12, 14)), warmOnly(D(2026, 12, 7))], D(2026, 12, 19)),
    null);
});

// Sincronización: lo libre no sube; RPE en rutina de Gustavo viaja tal cual
t("sincronización: sesión libre fuera, RPE de Gustavo dentro sin romper", () => {
  const programas = [
    { id: "gustavo", routineIds: ["tiron-lunes"] },
    { id: "karla", routineIds: ["gluteo-lunes"] },
  ];
  const rutinas = [{ id: "tiron-lunes", exercises: [{ id: "press" }] }];
  const datos = F.construirDatosSincronizacion({
    history: [
      { id: "1", routineId: "libre", isFree: true, exercises: [] },
      { id: "2", routineId: "tiron-lunes", exercises: [
        { exerciseId: "press", sets: [{ type: "normal", weight: 80, reps: 8, rpe: 8.5 }] }] },
      { id: "3", routineId: "gluteo-lunes", exercises: [] },
    ],
    lastByExercise: { press: { weight: 80, reps: 8, rir: 2 }, otro: { weight: 1 } },
  }, programas, rutinas);
  assert.strictEqual(datos.history.length, 1);
  assert.strictEqual(datos.history[0].exercises[0].sets[0].rpe, 8.5);
  assert.strictEqual(JSON.stringify(Object.keys(datos.lastByExercise)), JSON.stringify(["press"]));
});

// CSV con RPE
t("CSV incluye columna RPE junto a RIR", () => {
  const csv = F.buildHistoryCSV([{
    routineName: "Entreno libre", finishedAt: D(2027, 1, 1).toISOString(),
    exercises: [{ exerciseId: "press", name: "Press", muscle: "Pectoral", notes: "",
      sets: [{ type: "normal", weight: 80, reps: 8, rir: 2, rpe: 8.5 }] }],
  }]);
  assert(csv.includes('"RPE"'));
  assert(csv.includes('"8.5"'));
});

// Marcadores de interfaz (sin navegador): lo nuevo está en pantalla
t("interfaz: Anterior tocable, RPE, nota fijada, aproximación y libre en el código", () => {
  for (const marker of [
    "hevy-prev-btn", 'data-field="rpe"', "btn-hevy-pinned-toggle",
    "btn-hevy-warmup", "btn-free-workout", "hevy-btn-add-exercise",
    "nextSupersetTarget", "SUPERSET_COLORS",
  ]) assert(src.includes(marker), "falta " + marker);
});

console.log(`hevy-registro: ${passed} pruebas OK`);
