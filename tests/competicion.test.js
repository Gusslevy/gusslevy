// Pruebas modo competición (2026-12-31): fases, saneado y copia antigua.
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
const fns = ["localDateKey","parseLocalDate","startOfWeekMonday","defaultCompetition",
  "defaultCoach","sanitizeCompetition","sanitizeCoach","competitionPhase",
  "isPlainObject","saneBump","saneUnknownKeys","saneEntries","saneNum","saneStr","saneDayKey"];
const consts = ["COACH_MUSCLES","COMP_CHECKLIST"];
const code = [...consts.map(extractConst), ...fns.map(extractFn),
  `;({ ${[...consts, ...fns].join(", ")} });`].join("\n");
const F = vm.runInContext(code, vm.createContext({ console }));

const now = new Date(2026, 11, 31, 12);
assert.strictEqual(F.competitionPhase(null, now).set, false, "sin fecha inventada");
assert.match(F.competitionPhase("2027-06-01", now).phase, /Volumen/);
assert.match(F.competitionPhase("2027-03-01", now).phase, /Definición/);
assert.match(F.competitionPhase("2027-01-20", now).phase, /Puesta a punto/);
assert.match(F.competitionPhase("2027-01-05", now).phase, /Semana final/);
assert.match(F.competitionPhase("2026-12-31", now).phase, /Hoy/);
assert.strictEqual(F.competitionPhase("2027-01-07", now).weeksLeft, 1);

const st = { issues: 0 };
const clean = F.sanitizeCompetition({
  targetDate: "2027-06-01",
  photos: [{ date: "2026-12-31", ref: "foto.jpg", note: "frente" }, { date: "mal", ref: "x" }],
  poseSessions: [{ date: "2026-12-31", minutes: 12.5, note: "" }],
  measures: [{ date: "2026-12-31", waist: 82.5, arm: 42, chest: 110, thigh: 62 }],
  checklist: { inscripcion: true, inventado: true, tinte: "sí" },
}, true, st);
assert.strictEqual(clean.targetDate, "2027-06-01");
assert.strictEqual(clean.photos.length, 1);
assert.strictEqual(clean.poseSessions[0].minutes, 12.5);
assert.strictEqual(clean.measures[0].waist, 82.5);
assert.strictEqual(JSON.stringify(clean.checklist), JSON.stringify({ inscripcion: true }));

// Copia antigua sin competición: coach por defecto con competición vacía.
const coach = F.sanitizeCoach({ mesoWeeks: 5 }, true, { issues: 0 });
assert.strictEqual(coach.competition.targetDate, null);
assert.strictEqual(coach.competition.photos.length, 0);
// Coach con competición entra saneado (va en la copia v3 dentro de store).
const coach2 = F.sanitizeCoach({ competition: { targetDate: "2027-06-01" } }, true, { issues: 0 });
assert.strictEqual(coach2.competition.targetDate, "2027-06-01");

console.log("competicion.test.js OK");
