// Pruebas de saneado/copia/CSV/constructor extrayendo funciones reales de app.js.
const fs = require("fs");
const assert = require("assert");
const src = fs.readFileSync(__dirname + "/../src/app.js", "utf8");
function extractFn(name) {
  const start = src.indexOf("  function " + name + "(");
  assert(start >= 0, "no se encuentra " + name);
  let depth = 0;
  for (let i = src.indexOf("{", start); i < src.length; i++) {
    if (src[i] === "{") depth++;
    if (src[i] === "}" && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error("sin cerrar " + name);
}
const names = [
  "escapeHtml","clampRir","clampRpe","isPlainObject","saneBump","saneNum","saneStr","saneBool",
  "saneDateTime","saneDayKey","saneSafeId","saneUid","saneEntries","saneUnknownKeys",
  "sanitizeSet","sanitizeSets","sanitizeHistoryExercise","sanitizeHistoryEntry",
  "sanitizeLastByExercise","sanitizeExerciseList","sanitizeActiveSession","sanitizePinnedNotes","defaultHevySettings","defaultHevy","sanitizeHevySettings","sanitizeCustomExercise","sanitizeHevy","sanitizeStore","defaultCompetition","defaultCoach","sanitizeCompetition","sanitizeCoach",
  "sanitizeBodyWeights","sanitizeDietPrefs","sanitizeRestSecsByEx","sanitizeDietaComidas",
  "sanitizeMiDieta","validateBackup","csvCell","dietaParseCantidad","dietaCantidadMax","dietaComidasBase","dietaPerfilBase","dietaUid",
];
const consts = (src.match(/  const (?:DATA|DIETA|HEVY)_[A-Z_]+ = [^;\n]+;/g) || []).join("\n");
const coachMuscles = (src.match(/  const COACH_MUSCLES = \[[^\]]*\];/)?.[0] || "") + (src.match(/  const COMP_CHECKLIST = \[[^\]]*\];/)?.[0] || "");
const bloques = src.match(/  const DIETA_BLOQUES = \[[\s\S]*?\];/)?.[0] || "";
const perfiles = src.match(/  const DIETA_PERFILES = \[[\s\S]*?\];/)?.[0] || "";
const F = new Function(
  consts + coachMuscles + bloques + perfiles + names.map(extractFn).join("\n") +
  "; return {" + names.join(",") + "};"
)();
let ok = 0;
function t(name, fn) { fn(); ok++; console.log("ok - " + name); }

const dietaValida = {
  perfil: "karla",
  perfiles: {
    gustavo: { actual: { nombre: "Actual", comidas: [{ id: "m1", nombre: "Desayuno", items: [{ uid: "i1", alimentoId: "f1", grupo: "hidratos", cantidad: 100 }] }] }, guardadas: [] },
    karla: { actual: { nombre: "Actual", comidas: [null, { id: "m2", nombre: "<b>Cena</b>", items: [{ uid: "i2", alimentoId: "f2", grupo: "proteina", cantidad: 150 }] }] }, guardadas: [{ id: "g1", nombre: "Mi dieta", comidas: [] }] },
  },
};
t("miDieta: comida null no tumba el perfil y se descarta", () => {
  const st = { issues: 0 };
  const clean = F.sanitizeMiDieta(JSON.parse(JSON.stringify(dietaValida)), false, st);
  assert(clean && clean.perfiles.karla.actual.comidas.length === 1 && st.issues > 0);
});
t("copia válida con dietas y peso valida entera", () => {
  const clean = F.validateBackup({
    app: "Gus Fitness", version: 3, exportedAt: new Date().toISOString(),
    store: { lastByExercise: {}, history: [], activeSession: null },
    miDieta: (() => { const d = JSON.parse(JSON.stringify(dietaValida)); d.perfiles.karla.actual.comidas = d.perfiles.karla.actual.comidas.filter(Boolean); return d; })(),
    bodyWeights: [{ date: "2026-12-19", weight: 80.5 }],
  });
  assert(clean && clean.miDieta.perfiles.karla.guardadas.length === 1);
  assert.strictEqual(clean.bodyWeights[0].weight, 80.5);
});
t("copia corrupta se rechaza (no sobrescribe)", () => {
  assert.strictEqual(F.validateBackup({ store: { history: "roto" } }), null);
  assert.strictEqual(F.validateBackup(null), null);
  assert.strictEqual(F.validateBackup({ store: { lastByExercise: {}, history: [{ finishedAt: "x", exercises: "no" }], activeSession: null } }), null);
});
t("CSV anti-fórmula", () => {
  assert.strictEqual(F.csvCell("=SUMA(A1)"), "\"'=SUMA(A1)\"");
  assert.strictEqual(F.csvCell("  +cmd"), "\"'  +cmd\"");
  assert.strictEqual(F.csvCell("@x"), "\"'@x\"");
  assert.strictEqual(F.csvCell("normal"), "\"normal\"");
  assert.strictEqual(F.csvCell(42), "\"42\"");
});
t("escapeHtml escapa comillas y etiquetas", () => {
  assert.strictEqual(F.escapeHtml('<img src="x">'), "&lt;img src=&quot;x&quot;&gt;");
});
t("cantidad dieta: 1.000 no es 1 y vacío no es 0", () => {
  const mil = F.dietaParseCantidad("1.000");
  assert(mil == null || mil === 1000, "1.000 -> " + mil);
  assert.strictEqual(F.dietaParseCantidad(""), null);
});
console.log(ok + " pruebas OK");
