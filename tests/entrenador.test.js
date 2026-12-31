// Pruebas Entrenador (2026-12-31): mesociclo, referencias, señales,
// preparación, dolor, rotación, peso/rendimiento y saneado en copia.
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
function extractConst(name) {
  const start = src.indexOf(`  const ${name} =`);
  assert(start >= 0, name);
  return src.slice(start, src.indexOf(";", start) + 1);
}
const fns = ["clampRir","localDateKey","parseLocalDate","startOfWeekMonday","calc1RM",
  "normalizeMuscle","findExerciseMuscle","defaultCompetition","defaultCoach","sanitizeCompetition","sanitizeCoach","coachMeso",
  "coachTargetSets","coachReadinessAdvice","coachSignalsAdvice","coachPainAdvice",
  "coachRotationWarnings","coachBwAdvice","isPlainObject","saneBump","saneUnknownKeys",
  "saneEntries","saneNum","saneStr","saneDayKey"];
const consts = ["COACH_MUSCLES","COMP_CHECKLIST"];
const code = [...consts.map(extractConst), ...fns.map(extractFn),
  `;({ ${[...consts, ...fns].join(", ")} });`].join("\n");
const F = vm.runInContext(code, vm.createContext({ console, routines: [] }));

const now = new Date(2026, 11, 31, 12); // jueves
const coach = F.defaultCoach();
coach.mesoStart = "2026-12-28"; coach.mesoWeeks = 5;
coach.refs["Pecho"] = { min: 10, max: 18 };
assert.strictEqual(F.coachMeso(coach, now).week, 1);
assert.strictEqual(F.coachTargetSets(coach, "Pecho", now).target, 10, "rampa empieza en mínimo");
assert.strictEqual(F.coachTargetSets(coach, "Pecho", new Date(2027, 0, 18)).target, 18, "semana 4 techo");
const deload = F.coachTargetSets(coach, "Pecho", new Date(2027, 0, 25));
assert.strictEqual(deload.meso.deload, true);
assert.strictEqual(deload.target, 5, "descarga mitad del mínimo");
assert.strictEqual(F.coachTargetSets(F.defaultCoach(), "Pecho", now).target, null, "sin mesociclo no hay objetivo");
assert.strictEqual(F.coachTargetSets(F.defaultCoach(), "Pecho", now).min, 10);

assert.match(F.coachReadinessAdvice({ sleep: 0, energy: 3, jointPain: 0 }), /1 RIR más/);
assert.match(F.coachReadinessAdvice({ sleep: 3, energy: 3, jointPain: 3 }), /Dolor articular alto/);
assert.match(F.coachSignalsAdvice({ soreness: 3, pump: 0, performance: 0 }), /descargar/);
assert.match(F.coachSignalsAdvice({ soreness: 0, pump: 3, performance: 3 }), /añadir una serie/);
assert.match(F.coachPainAdvice({ level: 2, since: "2026-12-01" }, now), /especialista/);
assert.match(F.coachPainAdvice({ level: 1, since: "2026-12-30" }, now), /sustitúyelo/);

// Rotación: 8 sesiones en 8 semanas sin mejorar.
const hist = [];
for (let w = 0; w < 8; w++) hist.push({
  finishedAt: new Date(2026, 10, 2 + w * 7, 18).toISOString(),
  exercises: [{ exerciseId: "press", name: "Press plano", muscle: "Pectoral",
    sets: [{ type: "normal", weight: 80, reps: 10, rir: 1 }] }],
});
const routines = [{ exercises: [{ id: "press", name: "Press plano", muscle: "Pectoral" },
  { id: "aperturas", name: "Aperturas polea", muscle: "Pectoral" }] }];
const rot = F.coachRotationWarnings(hist, routines, now);
assert.strictEqual(rot.length, 1);
assert.strictEqual(rot[0].variant, "Aperturas polea");

// Peso bajando + rendimiento cayendo.
const bw = [82, 82, 81.8, 81, 80.9, 80.8].map((weight, i) => ({ date: `2026-12-${10 + i}`, weight }));
assert.match(F.coachBwAdvice(bw, 3), /comida y descanso/);
assert.strictEqual(F.coachBwAdvice(bw, 1), null);

// Saneado: prioridades máximo 2, niveles 0-3, referencias por grupo.
const st = { issues: 0 };
const clean = F.sanitizeCoach({
  refs: { Pecho: { min: 10, max: 18 }, Inventado: { min: 1, max: 2 } },
  priorities: ["Pecho", "Espalda", "Bíceps"],
  mesoStart: "2026-12-28", mesoWeeks: 5,
  signals: { "2026-12-31": { soreness: 2, pump: 3, performance: 2 } },
  readiness: { "2026-12-31": { sleep: 1, energy: 2, jointPain: 0 } },
  pain: { press: { level: 2, name: "Press plano", since: "2026-12-20" } },
  jointFatigue: { press: { level: 3, name: "Press plano", since: null } },
}, true, st);
assert.deepStrictEqual(clean.priorities, ["Pecho", "Espalda"]);
assert.strictEqual(clean.refs.Pecho.max, 18);
assert.strictEqual(clean.refs.Inventado, undefined);
assert.strictEqual(clean.signals["2026-12-31"].pump, 3);
assert.strictEqual(clean.pain.press.level, 2);
assert.strictEqual(F.sanitizeCoach(null, true, { issues: 0 }).mesoWeeks, 5, "copia antigua sin coach");

console.log("entrenador.test.js OK");
