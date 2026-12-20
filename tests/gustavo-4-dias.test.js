// Pruebas de «Gustavo 4 días» (Warlock, 8 semanas x 4 días).
// Ejecutar: node tests/gustavo-4-dias.test.js
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const root = path.join(__dirname, "..");
const routines = JSON.parse(fs.readFileSync(path.join(root, "src/routines.json"), "utf8")).routines;
const src = fs.readFileSync(path.join(root, "src/app.js"), "utf8");

// Estructura: 17 anteriores + 32 nuevas (8 semanas x lunes/martes/jueves/viernes).
assert.strictEqual(routines.length, 49);
const g4 = routines.filter((r) => r.id.startsWith("g4-"));
assert.strictEqual(g4.length, 32);
for (let w = 1; w <= 8; w++) {
  const week = g4.filter((r) => r.id.startsWith(`g4-s${w}-`));
  assert.strictEqual(week.length, 4, `semana ${w} sin 4 días`);
  const total = week.reduce((a, r) => a + r.exercises.length, 0);
  assert.strictEqual(total, w <= 4 ? 32 : 33, `semana ${w}: ${total} ejercicios`);
}
// Nombres exactos del PDF (sin traducir), muestra de cada bloque/día.
const names = (id) => routines.find((r) => r.id === id).exercises.map((e) => e.name);
assert.strictEqual(names("g4-s1-lunes")[0], "Incline bench press");
assert.strictEqual(names("g4-s1-martes")[2], "V-stance leg press");
assert.strictEqual(names("g4-s1-jueves")[0], "Meadows row");
assert.strictEqual(names("g4-s1-viernes")[2], "Walking lunges");
assert.strictEqual(names("g4-s5-lunes")[2], "Dips");
assert.strictEqual(names("g4-s5-lunes")[3], "Stretch push-ups");
assert.strictEqual(names("g4-s8-jueves")[9], "Lying tricep extentions"); // grafía del PDF
assert.strictEqual(names("g4-s8-viernes")[0], "Rest-pause lying leg curls");
// Descripciones en español presentes en todos.
for (const r of g4) for (const e of r.exercises) {
  assert(e.notes && e.notes.length > 40, `sin descripción: ${e.id}`);
  assert(/RPE \d/.test(e.notes), `sin RPE: ${e.id}`);
}
// Ids: rutinas únicas; ejercicios compartidos entre semanas del mismo bloque
// (historial y progresión continúan), distintos entre bloques y sin pisar los de antes.
assert.strictEqual(new Set(routines.map((r) => r.id)).size, 49);
const oldExIds = new Set(routines.slice(0, 17).flatMap((r) => r.exercises.map((e) => e.id)));
const g4ExIds = g4.flatMap((r) => r.exercises.map((e) => e.id));
assert(!g4ExIds.some((id) => oldExIds.has(id)), "id de ejercicio pisa uno anterior");
assert.strictEqual(new Set(g4ExIds).size, 65);
const exId = (rid, i) => routines.find((r) => r.id === rid).exercises[i].id;
assert.strictEqual(exId("g4-s1-lunes", 0), exId("g4-s4-lunes", 0));
assert.notStrictEqual(exId("g4-s4-lunes", 0), exId("g4-s5-lunes", 0));
// Series/reps de muestra contra el PDF.
const ex = (rid, i) => routines.find((r) => r.id === rid).exercises[i];
assert.deepStrictEqual([ex("g4-s1-lunes", 0).sets, ex("g4-s1-lunes", 0).repsMax], [3, 8]);
assert.deepStrictEqual(ex("g4-s1-lunes", 1).setTypes, ["normal", "normal", "drop"]);
assert.deepStrictEqual(ex("g4-s1-martes", 2).setReps, [9, 5, 4]); // cluster
assert.strictEqual(ex("g4-s6-martes", 2).setTypes.filter((t) => t === "drop").length, 2);
assert.strictEqual(ex("g4-s6-martes", 5).repsMax, 15); // hanging 12-15
assert.strictEqual(ex("g4-s7-jueves", 6).repsMax, 30); // hang and swing
// Superserie marcada y con descanso solo tras la segunda.
assert.strictEqual(ex("g4-s5-lunes", 2).superset, "A");
assert.strictEqual(ex("g4-s5-lunes", 3).superset, "A");
assert(ex("g4-s5-lunes", 2).restSecs < ex("g4-s5-lunes", 3).restSecs);

// Navegación por semanas en el código.
for (const frag of ['id: "gustavo-4-dias"', "selectedWeekId", "week-card", "‹ Cambiar de semana", "selectProgramForRoutine"]) {
  assert(src.includes(frag), `falta ${frag}`);
}

// Progresión: dos semanas al tope con el mismo peso -> aviso, usando las
// funciones reales de app.js con un ejercicio de Gustavo 4 días.
function extractFn(name) {
  const start = src.indexOf(`  function ${name}(`);
  assert(start >= 0, `no se encuentra ${name}`);
  const rest = src.slice(start + 10);
  const ends = ["\n  function ", "\n  // ———", "\n  const ", "\n  let "]
    .map((m) => rest.indexOf(m)).filter((i) => i > 0);
  return src.slice(start, start + 10 + Math.min(...ends));
}
const code = [
  "function getLast(id) { return store.lastByExercise[id] || null; }",
  src.match(/^  const WEIGHT_UP_RECENCY_MS = .*;$/m)[0],
  ...["fmtWeight", "localDateKey", "startOfWeekMonday", "isWorkingSet",
      "isIsoExercise", "progressionStep", "repsTopForSet", "weightUpExcluded",
      "qualifyingWeights", "getWeightUpNotice", "initialWeightForExercise"]
    .map(extractFn),
].join("\n");
const incline = ex("g4-s2-lunes", 0);
const sess = (iso, weight, reps) => ({
  finishedAt: iso,
  exercises: [{ exerciseId: incline.id,
    sets: [0, 1, 2].map(() => ({ type: "normal", weight, reps })) }],
});
const ctx = { store: { history: [], lastByExercise: {} }, console };
vm.createContext(ctx);
vm.runInContext(code, ctx);
const now = new Date("2026-12-21T12:00:00"); // lunes
ctx.store.history = [sess("2026-12-07T18:00:00", 60, 8), sess("2026-12-14T18:00:00", 60, 8)];
const notice = ctx.getWeightUpNotice(incline, ctx.store.history, now);
assert(notice && notice.weight === 60 && notice.nextWeight === 62.5, "aviso dos semanas");
ctx.store.history = [sess("2026-12-14T18:00:00", 60, 8)];
assert.strictEqual(ctx.getWeightUpNotice(incline, ctx.store.history, now), null, "una semana no avisa");
ctx.store.lastByExercise[incline.id] = { weight: 60, reps: 8 };
assert.strictEqual(ctx.initialWeightForExercise(incline, ctx.store.history, now), 60, "precarga último peso");

// Descripciones enteras en sesión: el cuadro de nota crece al texto
// completo (sin scroll interno que lo corte) y se reajusta al escribir,
// al desplegar con la pastilla «Nota» y al girar el móvil.
assert(src.includes("fitNotesTextarea"), "falta el autoajuste de la nota");
assert(src.includes("tx.scrollHeight"), "la altura no sale del texto completo");
const css = fs.readFileSync(path.join(root, "src/styles.css"), "utf8");
assert(/\.hevy-notes-input \{[^}]*overflow: hidden/.test(css), "nota con scroll interno");
const longest = Math.max(...g4.flatMap((r) => r.exercises.map((e) => (e.notes || "").length)));
assert(longest > 700, `descripción más larga inesperada: ${longest}`);

console.log("gustavo-4-dias: OK (49 rutinas, 32 nuevas, progresión verificada)");
