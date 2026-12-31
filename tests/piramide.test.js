// Pruebas Pirámide (2026-12-31): volumen con solapamiento, frecuencia,
// RIR, adherencia y fatiga/descarga. Extrae funciones reales de app.js.
// Ejecutar: node tests/piramide.test.js
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");
const src = fs.readFileSync(path.join(__dirname, "..", "src", "app.js"), "utf8");
function extractFn(name) {
  const start = src.indexOf(`  function ${name}(`);
  assert(start >= 0, `no se encuentra ${name}`);
  const rest = src.slice(start + 10);
  const ends = ["\n  function ", "\n  // ———", "\n  const ", "\n  let "]
    .map((m) => rest.indexOf(m)).filter((i) => i > 0);
  return src.slice(start, start + 10 + Math.min(...ends));
}
const fns = ["clampRir", "localDateKey", "startOfWeekMonday", "calc1RM",
  "normalizeMuscle", "findExerciseMuscle", "secondaryMuscles",
  "getWeeklyMuscleVolume", "getPyramidStats"];
const code = [...fns.map(extractFn), `;({ ${fns.join(", ")} });`].join("\n");
const ctx = vm.createContext({ console, routines: [] });
const F = vm.runInContext(code, ctx);

// Semana conocida: lunes 2026-12-28 .. domingo 2027-01-03; "ahora" jueves 31.
const now = new Date(2026, 11, 31, 12, 0, 0);
const set = (rir) => ({ type: "normal", weight: 50, reps: 10, rir });
const history = [
  { finishedAt: new Date(2026, 11, 28, 18).toISOString(), routineId: "empuje-martes",
    exercises: [{ exerciseId: "press", name: "Press plano máquina", muscle: "Pectoral",
      sets: [{ type: "warmup", weight: 20, reps: 10 }, set(1), set(1), set(2), set(null)] }] },
  { finishedAt: new Date(2026, 11, 30, 18).toISOString(), routineId: "torso-viernes",
    exercises: [
      { exerciseId: "press", name: "Press plano máquina", muscle: "Pectoral", sets: [set(0), set(1)] },
      { exerciseId: "jalon", name: "Jalón neutro", muscle: "Dorsales", sets: [set(2), set(3)] },
    ] },
];
const vol = F.getWeeklyMuscleVolume(history, [], now);
assert.strictEqual(vol.volume["Pecho"], 6, "pecho 4+2 sin calentamiento");
assert.strictEqual(vol.volume["Hombros"], 3, "solapamiento hombro 6*0.5");
assert.strictEqual(vol.volume["Tríceps"], 3, "solapamiento tríceps 6*0.5");
assert.strictEqual(vol.volume["Espalda"], 2);
assert.strictEqual(vol.volume["Bíceps"], 1, "solapamiento bíceps 2*0.5");
assert.strictEqual(vol.frequency["Pecho"], 2, "frecuencia pecho 2 días");
assert.strictEqual(vol.frequency["Espalda"], 1);
assert.strictEqual(vol.rir.total, 7);
assert.strictEqual(vol.rir.near, 4, "RIR 0-1: 4 series");
assert.strictEqual(vol.rir.missing, 1);
assert.strictEqual(vol.rir.nearPct, 57);

const pyr = F.getPyramidStats(history, 5, now);
assert.strictEqual(pyr.doneThisWeek, 2);
assert.strictEqual(pyr.planned, 5);
assert.strictEqual(pyr.suggestDeload, false);

// Fatiga: 3 ejercicios cayendo >5% en la última sesión.
const fat = [];
for (const ex of ["a", "b", "c"]) {
  fat.push(
    { finishedAt: new Date(2026, 11, 14, 18).toISOString(), exercises: [{ exerciseId: ex, name: ex, muscle: "Pectoral", sets: [{ type: "normal", weight: 100, reps: 10, rir: 1 }] }] },
    { finishedAt: new Date(2026, 11, 21, 18).toISOString(), exercises: [{ exerciseId: ex, name: ex, muscle: "Pectoral", sets: [{ type: "normal", weight: 100, reps: 10, rir: 1 }] }] },
    { finishedAt: new Date(2026, 11, 28, 18).toISOString(), exercises: [{ exerciseId: ex, name: ex, muscle: "Pectoral", sets: [{ type: "normal", weight: 85, reps: 10, rir: 0 }] }] },
  );
}
const pyr2 = F.getPyramidStats(fat, 5, now);
assert.strictEqual(pyr2.declining, 3);
assert.strictEqual(pyr2.suggestDeload, true, "descarga sugerida");

console.log("piramide.test.js OK");
