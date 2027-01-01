// Pruebas del frente progresión/ventanas/entrenos (gf-fix-b).
// Extrae las funciones reales de src/app.js y las ejecuta con historiales
// simulados. Ejecutar: node tests/entreno-progresion.test.js
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const src = fs.readFileSync(path.join(__dirname, "..", "src", "app.js"), "utf8");

// Ventanas: ningún $(...).forEach (eso rompía sustituir/cardio/discos).
assert(!/(?<![\w$])\$\("[^"]+",\s*(wrap|container)\)\.forEach/.test(src), "queda un $(...).forEach");
for (const sel of [".btn-step", ".bar-opt", ".substitute-item-btn", ".cardio-act-btn", ".chip-btn"]) {
  assert(src.includes(`$$("${sel}"`), `falta $$ para ${sel}`);
}

function extractFn(name) {
  const start = src.indexOf(`  function ${name}(`);
  assert(start >= 0, `no se encuentra ${name}`);
  const rest = src.slice(start + 10);
  const ends = ["\n  function ", "\n  // ———", "\n  const ", "\n  let "]
    .map((m) => rest.indexOf(m))
    .filter((i) => i > 0);
  const end = start + 10 + Math.min(...ends);
  return src.slice(start, end);
}
function extractConst(name) {
  const m = src.match(new RegExp(`^  const ${name} = .*;$`, "m"));
  assert(m, `no se encuentra const ${name}`);
  return m[0];
}

const fns = [
  "fmtWeight", "clampRir", "localDateKey", "startOfWeekMonday", "calc1RM",
  "isWorkingSet", "bestWorkingSet", "isIsoExercise", "progressionStep",
  "isCardioExercise", "isTimeExercise", "isOptionalWeightExercise",
  "normalizeMuscle", "findExerciseMuscle", "getProgressionTarget",
  "repsTopForSet", "weightUpExcluded", "qualifyingWeights",
  "getWeightUpNotice", "initialWeightForExercise", "buildInitialExerciseData",
  "bestHistoric1RM", "checkSetPR", "recalculateExercisePRs",
  "secondaryMuscles", "getWeeklyMuscleVolume", "getPyramidStats", "supersetBlock", "nextSupersetTarget", "isSupersetFirst", "shouldStartRest",
  "sanityCheckSet", "sessionDurationMs", "resumeSessionClock",
  "substituteExerciseInSession", "roundWeight", "suggestWeight",
  "isPlainObject", "defaultHevySettings", "hevySettingsOf",
];
const code = [
  "function getLast(id) { return store.lastByExercise[id] || null; }",
  extractConst("WEIGHT_UP_RECENCY_MS"),
  extractConst("SESSION_RESUME_GAP_MS"),
  extractConst("SUPERSET_COLORS"),
  ...fns.map(extractFn),
  `;({ ${fns.join(", ")} });`,
].join("\n");

const ctx = vm.createContext({
  console,
  store: { lastByExercise: {}, history: [], activeSession: null },
  routines: [],
});
const F = vm.runInContext(code, ctx);

let passed = 0;
function t(name, fn) {
  fn();
  passed++;
  console.log("ok -", name);
}
const D = (y, m, d, h = 18, min = 0) => new Date(y, m - 1, d, h, min, 0);
const sets = (w, r, n = 3, type = "normal") =>
  Array.from({ length: n }, () => ({ type, weight: w, reps: r, rir: 0 }));
const sess = (date, exId, exSets) => ({
  id: "h-" + date.getTime() + Math.random(),
  finishedAt: date.toISOString(),
  exercises: [{ exerciseId: exId, sets: exSets }],
});
const ex = {
  id: "press", name: "Press plano en máquina", muscle: "Pectoral",
  sets: 3, repsMin: 8, repsMax: 10, targetReps: "3x8-10", restSecs: 120, rir: 0,
};
// Lunes 2026-12-14 y 2026-12-07; «hoy» sábado 2026-12-19.
const NOW = D(2026, 12, 19, 11);
const twoWeeks = [sess(D(2026, 12, 14), "press", sets(70, 10)), sess(D(2026, 12, 7), "press", sets(70, 10))];

// ——— Aviso dos semanas ———
t("aviso: dos semanas seguidas al tope -> prueba +2,5", () => {
  const n = F.getWeightUpNotice(ex, twoWeeks, NOW);
  assert(n && n.weight === 70 && n.nextWeight === 72.5);
});
t("aviso: una sola semana no avisa", () => {
  assert.strictEqual(F.getWeightUpNotice(ex, [twoWeeks[0]], NOW), null);
});
t("aviso: repetir la misma semana no cuenta como segunda", () => {
  const h = [sess(D(2026, 12, 14), "press", sets(70, 10)), sess(D(2026, 12, 16), "press", sets(70, 10))];
  assert.strictEqual(F.getWeightUpNotice(ex, h, NOW), null);
});
t("aviso: con hueco de una semana no avisa", () => {
  const h = [sess(D(2026, 12, 14), "press", sets(70, 10)), sess(D(2026, 11, 30), "press", sets(70, 10))];
  assert.strictEqual(F.getWeightUpNotice(ex, h, NOW), null);
});
t("aviso caducado: cumplir en enero no avisa en diciembre", () => {
  const h = [sess(D(2026, 1, 12), "press", sets(70, 10)), sess(D(2026, 1, 5), "press", sets(70, 10))];
  assert.strictEqual(F.getWeightUpNotice(ex, h, NOW), null);
});
t("aviso: dentro de la ventana de recencia (20 días) sí avisa", () => {
  const h = [sess(D(2026, 11, 30), "press", sets(70, 10)), sess(D(2026, 11, 23), "press", sets(70, 10))];
  assert(F.getWeightUpNotice(ex, h, D(2026, 12, 20, 11)));
});
t("aviso: objetivo lista «8, 8, 10, 12» leído por serie", () => {
  const hip = { id: "hip", name: "Hip Thrust con barra (Pesado)", muscle: "Glúteos", sets: 4, repsMin: 8, repsMax: 12, targetReps: "8, 8, 10, 12" };
  const mk = (reps) => reps.map((r) => ({ type: "normal", weight: 80, reps: r }));
  const h = [sess(D(2026, 12, 14), "hip", mk([8, 8, 10, 12])), sess(D(2026, 12, 7), "hip", mk([9, 8, 11, 12]))];
  assert(F.getWeightUpNotice(hip, h, NOW));
  const h2 = [sess(D(2026, 12, 14), "hip", mk([8, 8, 10, 11])), sess(D(2026, 12, 7), "hip", mk([8, 8, 10, 12]))];
  assert.strictEqual(F.getWeightUpNotice(hip, h2, NOW), null);
  assert.strictEqual(F.repsTopForSet(hip, 0), 8);
  assert.strictEqual(F.repsTopForSet(hip, 3), 12);
});
t("aviso: bloques por serie y descendente ignorada", () => {
  const lat = { id: "lat", name: "Elevaciones laterales de hombro en máquina", muscle: "Deltoides lateral", sets: 5, repsMin: 10, repsMax: 15, targetReps: "4x10-15 y 1x10-15 + descendente", setTypes: ["normal", "normal", "normal", "normal", "drop"] };
  const mk = (dropW) => [...sets(12, 15, 4), { type: "drop", weight: dropW, reps: 20 }];
  const h = [sess(D(2026, 12, 14), "lat", mk(8)), sess(D(2026, 12, 7), "lat", mk(9))];
  const n = F.getWeightUpNotice(lat, h, NOW);
  assert(n && n.nextWeight === 13.25, JSON.stringify(n)); // aislado: +1,25
});
t("aviso: serie eliminada no cumple; serie extra se ignora", () => {
  const hDel = [sess(D(2026, 12, 14), "press", sets(70, 10, 2)), sess(D(2026, 12, 7), "press", sets(70, 10))];
  assert.strictEqual(F.getWeightUpNotice(ex, hDel, NOW), null);
  const hExtra = [
    sess(D(2026, 12, 14), "press", [...sets(70, 10), { type: "normal", weight: 50, reps: 6 }]),
    sess(D(2026, 12, 7), "press", sets(70, 10)),
  ];
  assert(F.getWeightUpNotice(ex, hExtra, NOW));
});
t("aviso: segunda sesión floja la misma semana no enmascara la buena", () => {
  const h = [
    sess(D(2026, 12, 16), "press", sets(70, 7)),
    sess(D(2026, 12, 14), "press", sets(70, 10)),
    sess(D(2026, 12, 7), "press", sets(70, 10)),
  ];
  assert(F.getWeightUpNotice(ex, h, NOW));
});
t("aviso: si cambia el peso del back-off entre semanas no avisa", () => {
  const bo = { ...ex, id: "bo", hasBackOff: true, backOffRepsMin: 10, backOffRepsMax: 12, targetReps: "1x8-10 y 2x10-12" };
  const mk = (w2) => [
    { type: "normal", weight: 70, reps: 10 },
    { type: "normal", weight: w2, reps: 12 },
    { type: "normal", weight: w2, reps: 12 },
  ];
  const h = [sess(D(2026, 12, 14), "bo", mk(63)), sess(D(2026, 12, 7), "bo", mk(60))];
  assert.strictEqual(F.getWeightUpNotice(bo, h, NOW), null);
  const h2 = [sess(D(2026, 12, 14), "bo", mk(63)), sess(D(2026, 12, 7), "bo", mk(63))];
  assert(F.getWeightUpNotice(bo, h2, NOW));
});
t("paso proporcional en pesos pequeños", () => {
  const wrist = { id: "w", name: "Extensiones de muñeca", muscle: "Antebrazos", sets: 3, repsMin: 15, repsMax: 20, targetReps: "3x15-20" };
  const h = [sess(D(2026, 12, 14), "w", sets(5, 20)), sess(D(2026, 12, 7), "w", sets(5, 20))];
  assert.strictEqual(F.getWeightUpNotice(wrist, h, NOW).nextWeight, 5.5);
  assert.strictEqual(F.progressionStep(null, 8), 1);
  assert.strictEqual(F.progressionStep(null, 15), 1.25);
  assert.strictEqual(F.progressionStep(null, 70), 2.5);
  assert.strictEqual(F.progressionStep({ name: "Elevaciones laterales" }, 40), 1.25);
});

// ——— Precarga fuente única ———
t("precarga: último peso; el RIR no sube; solo sube si dispara el aviso", () => {
  ctx.store = { lastByExercise: { press: { weight: 70, reps: 8, rir: 0 } }, history: [twoWeeks[0]], activeSession: null };
  assert.strictEqual(F.initialWeightForExercise(ex), 70);
  ctx.store.history = twoWeeks;
  assert.strictEqual(F.initialWeightForExercise(ex, NOW), 72.5);
  // La fecha real de hoy en la prueba puede no ser 2026-12-19: el aviso
  // usa recencia contra hoy, así que solo se comprueba vía suggestWeight
  // y getWeightUpNotice con fecha inyectada (arriba).
  for (const rir of [0, 1, 2, 5, null]) {
    assert.strictEqual(F.suggestWeight({ weight: 70, reps: 8, rir, from: "history" }).weight, 70);
    assert.strictEqual(F.suggestWeight({ weight: 70, reps: 8, rir, from: "session" }).weight, 70);
  }
  const pill = F.getProgressionTarget(ex, { weight: 70, reps: 10 });
  assert(pill.short.includes("70") && !pill.short.includes("72"), pill.short);
});
t("precarga cardio/tiempo/peso corporal: 0 sin inventar peso", () => {
  ctx.store = { lastByExercise: {}, history: [], activeSession: null };
  const cardio = { id: "c", name: "Cardio 30 min", muscle: "Cardiovascular", sets: 1, repsMin: 30, repsMax: 30, targetReps: "30 min" };
  const plank = { id: "p", name: "Planks", muscle: "Abdominales", sets: 8, repsMin: 15, repsMax: 15, targetReps: "8x15 seg" };
  const deadBug = { id: "db", name: "Dead Bug lento", muscle: "Abdominales", sets: 3, repsMin: 12, repsMax: 12, targetReps: "3x12", seedLast: { weight: 0, reps: 12 } };
  assert(F.isOptionalWeightExercise(cardio) && F.isOptionalWeightExercise(plank) && F.isOptionalWeightExercise(deadBug));
  assert(!F.isOptionalWeightExercise(ex));
  assert.strictEqual(F.initialWeightForExercise(cardio), 0);
  assert.strictEqual(F.buildInitialExerciseData(plank).sets[0].weight, 0);
});

// ——— Volumen lunes 00:00 ———
t("volumen: entreno del lunes 09:00 cuenta en su semana", () => {
  const h = [{
    finishedAt: D(2026, 12, 14, 9).toISOString(),
    exercises: [{ exerciseId: "press", muscle: "Pectoral", sets: sets(70, 10) }],
  }];
  const vol = F.getWeeklyMuscleVolume(h, [], D(2026, 12, 16, 12));
  assert.strictEqual(vol.volume.Pecho, 3);
  assert.strictEqual(vol.monday.getHours(), 0);
  const hSunday = [{ ...h[0], finishedAt: D(2026, 12, 13, 18).toISOString() }];
  assert.strictEqual(F.getWeeklyMuscleVolume(hSunday, [], D(2026, 12, 16, 12)).volume.Pecho, 0);
  const hNextMon = [{ ...h[0], finishedAt: D(2026, 12, 21, 0).toISOString() }];
  assert.strictEqual(F.getWeeklyMuscleVolume(hNextMon, [], D(2026, 12, 16, 12)).volume.Pecho, 0);
});

// ——— PR definición única ———
t("PR: histórico sin calentamiento ni descendente; sesión en curso cuenta", () => {
  const history = [{
    finishedAt: D(2026, 12, 7).toISOString(),
    exercises: [{ exerciseId: "press", sets: [
      { type: "warmup", weight: 100, reps: 10 },
      { type: "normal", weight: 70, reps: 8 },
      { type: "drop", weight: 80, reps: 20 },
    ] }],
  }];
  assert(F.checkSetPR("press", 72.5, 8, { history, stored: null }));
  assert.strictEqual(F.checkSetPR("press", 70, 8, { history, stored: null }), null);
  assert.strictEqual(F.checkSetPR("press", 100, 10, { history, stored: null, type: "warmup" }), null);
  assert.strictEqual(F.checkSetPR("press", 100, 10, { history, stored: null, type: "drop" }), null);
  const current = [{ type: "normal", weight: 72.5, reps: 8, done: true }];
  assert.strictEqual(F.checkSetPR("press", 72.5, 8, { history, stored: null, currentSets: current }), null);
  assert.strictEqual(F.checkSetPR("nuevo", 50, 10, { history: [], stored: null }), null);
});
t("PR: la etiqueta se limpia al desmarcar, bajar o pasar a calentamiento", () => {
  ctx.store = {
    lastByExercise: {},
    history: [sess(D(2026, 12, 7), "press", sets(70, 8))],
    activeSession: null,
  };
  const live = [
    { type: "normal", weight: 72.5, reps: 8, done: true, isPR: false },
    { type: "normal", weight: 72.5, reps: 8, done: true, isPR: false },
  ];
  let r = F.recalculateExercisePRs("press", live, ex);
  assert.deepStrictEqual([...r.prs], [0]); // la segunda igual no repite PR
  live[0].done = false;
  r = F.recalculateExercisePRs("press", live, ex);
  assert.deepStrictEqual([...r.prs], [1]);
  assert.strictEqual(live[0].isPR, false);
  live[1].weight = 60;
  r = F.recalculateExercisePRs("press", live, ex);
  assert.deepStrictEqual([...r.prs], []);
  assert.strictEqual(live[1].isPR, false);
  live[1].weight = 80; live[1].type = "warmup";
  F.recalculateExercisePRs("press", live, ex);
  assert.strictEqual(live[1].isPR, false);
});

// ——— Sustituir sin duplicados ni fantasmas ———
t("sustituir: copia parámetros completos, borra datos del antiguo, sin duplicados", () => {
  ctx.store = { lastByExercise: { nuevo: { weight: 20, reps: 12, rir: 1 } }, history: [], activeSession: null };
  const viejo = { id: "viejo", name: "Viejo", muscle: "Pectoral", sets: 2, repsMin: 8, repsMax: 10, targetReps: "2x8-10" };
  const otro = { id: "otro", name: "Otro", muscle: "Espalda", sets: 3, repsMin: 8, repsMax: 10, targetReps: "3x8-10" };
  const nuevo = {
    id: "nuevo", name: "Nuevo", muscle: "Bíceps", sets: 3, repsMin: 10, repsMax: 12,
    targetReps: "1x10-12 y 2x12-15", hasBackOff: true, backOffRepsMin: 12, backOffRepsMax: 15,
    rir: 0, restSecs: 75, notes: "Nota del ejercicio", setTypes: ["normal", "normal", "drop"],
  };
  const session = {
    exerciseList: [viejo, otro],
    currentExId: "viejo",
    exercises: {
      viejo: { sets: [{ type: "normal", weight: 99, reps: 9, done: true }], notes: "vieja" },
      otro: { sets: sets(40, 10), notes: "" },
    },
  };
  assert.strictEqual(F.substituteExerciseInSession(session, "viejo", otro), false);
  assert(session.exercises.viejo, "el intento duplicado no debe tocar nada");
  assert.strictEqual(F.substituteExerciseInSession(session, "viejo", nuevo), true);
  assert.strictEqual(session.exercises.viejo, undefined);
  assert.strictEqual(session.exerciseList[0].restSecs, 75);
  assert.strictEqual(session.exerciseList[0].targetReps, nuevo.targetReps);
  assert.strictEqual(session.exerciseList[0].hasBackOff, true);
  assert.strictEqual(session.exercises.nuevo.notes, "Nota del ejercicio");
  assert.strictEqual(session.exercises.nuevo.sets.length, 3);
  assert.strictEqual(session.exercises.nuevo.sets[0].weight, 20);
  assert.strictEqual(session.exercises.nuevo.sets[2].type, "drop");
  assert(session.exercises.nuevo.sets.every((set) => !set.done && set.weight !== 99));
  assert.strictEqual(session.currentExId, "nuevo");
});

// ——— Descanso y cordura ———
t("descanso: no tras última, no antes de descendente, no en mitad de superserie", () => {
  const normal = [{ id: "a", name: "A" }, { id: "b", name: "B" }];
  assert.strictEqual(F.shouldStartRest(normal, 0, sets(70, 10), 2), false);
  assert.strictEqual(F.shouldStartRest(normal, 0, sets(70, 10), 0), true);
  const withDrop = [...sets(12, 15, 2), { type: "drop", weight: 9, reps: 15 }];
  assert.strictEqual(F.shouldStartRest(normal, 0, withDrop, 1), false);
  const superField = [
    { id: "curl", name: "Curl", superset: "A", restSecs: 5 },
    { id: "frances", name: "Press francés", superset: "A", restSecs: 90 },
  ];
  assert.strictEqual(F.shouldStartRest(superField, 0, sets(10, 12), 0), false);
  assert.strictEqual(F.shouldStartRest(superField, 1, sets(10, 12), 0), true);
  const superKarla = [
    { id: "ad", name: "Aductores en máquina (Superserie)", restSecs: 15 },
    { id: "pl", name: "Plancha abdominal clásica (Superserie Core)", restSecs: 60 },
  ];
  assert.strictEqual(F.shouldStartRest(superKarla, 0, sets(40, 15), 0), false);
  assert.strictEqual(F.shouldStartRest(superKarla, 1, sets(0, 45), 0), true);
});
t("cordura: 0x0 bloqueado, desviación grande confirma, normal pasa", () => {
  assert(F.sanityCheckSet({ weight: 0, reps: 0, refWeight: 70, type: "normal" }).error);
  assert(F.sanityCheckSet({ weight: 0, reps: 10, refWeight: 70, type: "normal" }).error);
  assert(F.sanityCheckSet({ weight: 0, reps: 45, refWeight: 0, type: "normal", optionalWeight: true }).ok);
  assert(F.sanityCheckSet({ weight: 750, reps: 10, refWeight: 70, type: "normal" }).error);
  assert(F.sanityCheckSet({ weight: 170, reps: 10, refWeight: 70, type: "normal" }).confirm);
  assert(F.sanityCheckSet({ weight: 70, reps: 120, refWeight: 70, type: "normal", repsMax: 10 }).confirm);
  assert(F.sanityCheckSet({ weight: 72.5, reps: 10, refWeight: 70, type: "normal", repsMax: 10 }).ok);
  assert(F.sanityCheckSet({ weight: 35, reps: 15, refWeight: 70, type: "drop", repsMax: 15 }).ok);
});

// ——— Última vez y duración ———
t("última vez: mejor serie; calentamiento solo no sobrescribe", () => {
  const best = F.bestWorkingSet([
    { type: "warmup", weight: 100, reps: 10 },
    { type: "normal", weight: 70, reps: 8 },
    { type: "normal", weight: 70, reps: 10 },
    { type: "drop", weight: 80, reps: 20 },
  ]);
  assert.strictEqual(best.reps, 10);
  assert.strictEqual(F.bestWorkingSet([{ type: "warmup", weight: 50, reps: 10 }]), null);
});
t("duración retomada: la noche no cuenta", () => {
  const session = {
    startedAt: D(2026, 12, 18, 17).toISOString(),
    resumedAt: D(2026, 12, 18, 17).toISOString(),
    lastSeenAt: D(2026, 12, 18, 18).toISOString(),
    durationBaseMs: 0,
  };
  F.resumeSessionClock(session, D(2026, 12, 19, 9));
  F.resumeSessionClock(session, D(2026, 12, 19, 9, 1)); // ticks siguientes no congelan
  assert.strictEqual(F.sessionDurationMs(session, D(2026, 12, 19, 9, 30)), 90 * 60000);
  const old = { startedAt: D(2026, 12, 18, 17).toISOString() };
  F.resumeSessionClock(old, D(2026, 12, 19, 9));
  assert.strictEqual(F.sessionDurationMs(old, D(2026, 12, 19, 9, 30)), 30 * 60000);
});


// ——— Integración marcar serie (toggleSetDone real, DOM mínimo) ———
const fns2 = [
  ...fns, "editableValue", "validateLiveValue", "liveValueError",
  "ensureSetShape", "getLastDoneWorkingSet", "findExercise",
  "sessionExerciseObj", "getPreviousSetData", "refreshPRTagsDom",
  "commitHevyInput", "updateChipDoneState", "toggleSetDone",
];
const code2 = [
  "function getLast(id) { return store.lastByExercise[id] || null; }",
  extractConst("WEIGHT_UP_RECENCY_MS"),
  extractConst("SESSION_RESUME_GAP_MS"),
  extractConst("SUPERSET_COLORS"),
  ...fns2.map(extractFn),
  `;({ ${fns2.join(", ")} });`,
].join("\n");
const calls = { toasts: [], rests: [], confirmResult: true };
const ctx2 = vm.createContext({
  console,
  store: { lastByExercise: {}, history: [], activeSession: null },
  routines: [],
  document: { getElementById: () => null, querySelector: () => null },
  navigator: {},
  toast: (m) => calls.toasts.push(m),
  confirm: () => calls.confirmResult,
  saveStore: () => true,
  refreshLiveStatsDom: () => {},
  unlockAudio: () => {},
  startRestTimer: (secs, exId) => calls.rests.push([secs, exId]),
  wireRestBanner: () => {},
  getRestSecsForExercise: () => 90,
  findExerciseName: (id) => id,
});
const G = vm.runInContext(code2, ctx2);
function liveSession(exList, exercises) {
  ctx2.store.activeSession = { routineId: "r", exerciseList: exList, exercises, currentExId: exList[0].id };
  calls.toasts = []; calls.rests = []; calls.confirmResult = true;
}
const liveSet = (weight, reps, extra = {}) => ({
  type: "normal", weight, reps, rir: 0, done: false,
  autoWeight: true, autoReps: true, isPR: false, ...extra,
});

t("precarga siguiente serie no pisa reps ni peso manuales", () => {
  liveSession([ex], { press: { notes: "", sets: [
    liveSet(70, 10),
    liveSet(null, 5, { autoReps: false }),
    liveSet(60, null, { autoWeight: false }),
  ] } });
  G.toggleSetDone("press", 0, null);
  const setsLive = ctx2.store.activeSession.exercises.press.sets;
  assert.strictEqual(setsLive[1].weight, 70);
  assert.strictEqual(setsLive[1].reps, 5); // manual, no pisado
  G.toggleSetDone("press", 1, null);
  assert.strictEqual(setsLive[2].weight, 60); // manual, no pisado
  assert.strictEqual(setsLive[2].reps, 5); // precargado desde la anterior
  assert.strictEqual(calls.rests.length, 2); // descanso tras la 1ª y la 2ª (no son la última)
});
t("commit: mismo valor no manualiza; teclear sí", () => {
  liveSession([ex], { press: { notes: "", sets: [liveSet(70, 10), liveSet(null, 10)] } });
  G.commitHevyInput("press", 1, "reps", "10");
  assert.strictEqual(ctx2.store.activeSession.exercises.press.sets[1].autoReps, true);
  G.commitHevyInput("press", 1, "reps", "5");
  assert.strictEqual(ctx2.store.activeSession.exercises.press.sets[1].autoReps, false);
  G.toggleSetDone("press", 0, null);
  assert.strictEqual(ctx2.store.activeSession.exercises.press.sets[1].reps, 5);
});
t("descendente precargada 25% menos y sin descanso antes", () => {
  const lat = { id: "lat", name: "Elevaciones laterales", muscle: "Deltoides lateral", sets: 2, repsMin: 10, repsMax: 15, targetReps: "2x10-15", restSecs: 90 };
  liveSession([lat], { lat: { notes: "", sets: [liveSet(20, 12), liveSet(null, null, { type: "drop" })] } });
  G.toggleSetDone("lat", 0, null);
  assert.strictEqual(ctx2.store.activeSession.exercises.lat.sets[1].weight, 15);
  assert.strictEqual(calls.rests.length, 0);
});
t("descanso: superserie y última serie", () => {
  const a = { id: "a", name: "Curl", muscle: "Bíceps", sets: 2, repsMin: 10, repsMax: 12, targetReps: "2x10-12", superset: "A", restSecs: 5 };
  const b = { id: "b", name: "Press francés", muscle: "Tríceps", sets: 2, repsMin: 10, repsMax: 12, targetReps: "2x10-12", superset: "A", restSecs: 90 };
  liveSession([a, b], {
    a: { notes: "", sets: [liveSet(10, 12), liveSet(null, null)] },
    b: { notes: "", sets: [liveSet(15, 12), liveSet(null, null)] },
  });
  G.toggleSetDone("a", 0, null);
  assert.strictEqual(calls.rests.length, 0); // mitad de superserie
  G.toggleSetDone("b", 0, null);
  assert.strictEqual(calls.rests.length, 1); // tras el segundo sí
  G.toggleSetDone("b", 1, null);
  assert.strictEqual(calls.rests.length, 1); // última serie: no
});
t("cardio en sesión: peso 0 y minutos sin inventar peso", () => {
  const cardio = { id: "c", name: "Cardio 30 min", muscle: "Cardiovascular", sets: 1, repsMin: 30, repsMax: 30, targetReps: "30 min", restSecs: 30 };
  liveSession([cardio], { c: { notes: "", sets: [liveSet(null, null)] } });
  G.toggleSetDone("c", 0, null);
  const set0 = ctx2.store.activeSession.exercises.c.sets[0];
  assert(set0.done && set0.weight === 0 && set0.reps === 30);
  assert.strictEqual(calls.rests.length, 0);
});
t("PR en sesión: un solo aviso y no se repite con la misma marca", () => {
  ctx2.store.history = [sess(D(2026, 12, 7), "press", sets(70, 8))];
  liveSession([ex], { press: { notes: "", sets: [liveSet(72.5, 8), liveSet(72.5, 8), liveSet(null, null)] } });
  G.toggleSetDone("press", 0, null);
  assert.strictEqual(calls.toasts.length, 1);
  assert(calls.toasts[0].includes("récord"), calls.toasts[0]);
  G.toggleSetDone("press", 1, null);
  assert.strictEqual(calls.toasts[1], "Serie completada ✓");
  assert.strictEqual(ctx2.store.activeSession.exercises.press.sets[1].isPR, false);
  ctx2.store.history = [];
});
t("cordura en sesión: cancelar la confirmación no marca la serie", () => {
  liveSession([ex], { press: { notes: "", sets: [liveSet(170, 10), liveSet(null, null)] } });
  ctx2.store.lastByExercise = { press: { weight: 70, reps: 8, rir: 0 } };
  calls.confirmResult = false;
  G.toggleSetDone("press", 0, null);
  assert.strictEqual(ctx2.store.activeSession.exercises.press.sets[0].done, false);
  calls.confirmResult = true;
  G.toggleSetDone("press", 0, null);
  assert.strictEqual(ctx2.store.activeSession.exercises.press.sets[0].done, true);
  ctx2.store.lastByExercise = {};
});

console.log(`\n${passed} pruebas OK`);
