/* Gus Fitness — Hevy-like tracker (localStorage) */
(function () {
  "use strict";

  const STORAGE_KEY = "gus-fitness-v1";
  const DIET_OPTION_KEY = "gus-diet-slot-option";
  const DIET_FOOD_KEY = "gus-diet-food-choice";
  const REST_PREF_KEY = "gus-fitness-rest-secs";
  const REST_BY_EXERCISE_KEY = "gus-fitness-rest-by-exercise";
  const REST_DEFAULT_SECS = 90;
  const REST_PRESETS = [60, 90, 120, 180];
  const BODY_WEIGHT_KEY = "gus-fitness-body-weight";
  // Sincronización (solo entrenamiento de Gustavo): código automático y
  // estado de subida, en su propia clave. No va en la copia de seguridad.
  const SYNC_KEY = "gus-fitness-sincronizacion";
  const SYNC_URL = "/api/sincronizar";
  const BODY_WEIGHT_DEFAULT = 80;
  const BODY_WEIGHT_STEP = 0.1;
  const WEEKDAY_LETTERS = ["L", "M", "X", "J", "V", "S", "D"];
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

  // ——— Number helpers (Spanish display) ———
  function fmtWeight(n) {
    if (n == null || n === "" || Number.isNaN(Number(n))) return "—";
    const num = Number(n);
    return num.toLocaleString("es-ES", { maximumFractionDigits: 2 });
  }
  function parseWeight(str) {
    if (str == null || str === "") return null;
    const cleaned = String(str).trim().replace(",", ".");
    const n = parseFloat(cleaned);
    return Number.isFinite(n) ? n : null;
  }

  function editableValue(field, value) {
    if (value == null || value === "") return "";
    if (field === "weight" || field === "rpe") return String(value).replace(".", ",");
    return String(value);
  }

  function validateLiveValue(field, raw) {
    const value = String(raw ?? "").trim().replace(",", ".");
    if ((field === "rir" || field === "rpe") && value === "") return { ok: true, value: null };
    // RPE opcional 6-10 en pasos de 0,5. Campo independiente del RIR:
    // como referencia RPE ≈ 10 - RIR, pero ninguno convierte ni pisa al otro.
    if (field === "rpe") {
      if (!/^\d+(?:\.\d+)?$/.test(value)) return { ok: false };
      const number = Number(value);
      if (!Number.isFinite(number) || number < 6 || number > 10 ||
          Math.round(number * 2) !== number * 2) return { ok: false };
      return { ok: true, value: number };
    }
    if (field === "reps" || field === "rir") {
      if (!/^\d+$/.test(value)) return { ok: false };
      const number = Number(value);
      if (!Number.isSafeInteger(number) || number < 0 || (field === "rir" && number > 5)) {
        return { ok: false };
      }
      return { ok: true, value: number };
    }
    if (field === "weight") {
      if (value === "" || !/^(?:\d+\.?\d*|\.\d+)$/.test(value)) return { ok: false };
      const number = Number(value);
      if (!Number.isFinite(number) || number < 0) return { ok: false };
      return { ok: true, value: Math.round(number * 100) / 100 };
    }
    return { ok: false };
  }

  function liveValueError(field) {
    if (field === "weight") return "El peso debe ser 0 o mayor";
    if (field === "reps") return "Las reps deben ser un entero de 0 o mayor";
    if (field === "rpe") return "El RPE debe estar entre 6 y 10 en pasos de 0,5, o vacío";
    return "El RIR debe estar entre 0 y 5, o vacío";
  }
  function fmtDate(iso) {
    const d = new Date(iso);
    return d.toLocaleDateString("es-ES", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  function fmtDateShort(iso) {
    const d = new Date(iso);
    return d.toLocaleDateString("es-ES", {
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  }
  function fmtDateTiny(iso) {
    const d = iso ? new Date(iso) : new Date();
    return d.toLocaleDateString("es-ES", {
      day: "numeric",
      month: "short",
    });
  }
  function fmtDuration(ms) {
    if (!Number.isFinite(ms) || ms < 0) ms = 0;
    const totalSec = Math.round(ms / 1000);
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) return `${h} h ${m} min`;
    if (m > 0) return `${m} min ${s.toString().padStart(2, "0")} s`;
    return `${s} s`;
  }
  function fmtRepsTarget(ex) {
    if (ex.targetReps) return ex.targetReps;
    if (ex.repsMin == null && ex.repsMax == null) return null;
    if (ex.repsMin === ex.repsMax) return String(ex.repsMin);
    return `${ex.repsMin}–${ex.repsMax}`;
  }
  function clampRpe(n) {
    if (n == null || Number.isNaN(Number(n))) return null;
    const v = Math.round(Number(n) * 2) / 2;
    return v < 6 || v > 10 ? null : v;
  }
  function clampRir(n) {
    if (n == null || Number.isNaN(Number(n))) return null;
    return Math.max(0, Math.min(5, Math.round(Number(n))));
  }
  function shortExName(name) {
    if (!name) return "";
    return name.length > 22 ? name.slice(0, 20) + "…" : name;
  }
  function todayKey() {
    const d = new Date();
    return d.toISOString().slice(0, 10);
  }
  function localDateKey(d = new Date()) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  }
  function parseLocalDate(isoDay) {
    const [y, m, d] = String(isoDay).split("-").map(Number);
    return new Date(y, m - 1, d, 12, 0, 0);
  }
  function startOfWeekMonday(date) {
    // Lunes a las 00:00 locales: la semana de volumen/aviso empieza al
    // empezar el lunes, no a mediodía.
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0);
    const day = d.getDay(); // 0 Sun … 6 Sat
    const diff = day === 0 ? -6 : 1 - day;
    d.setDate(d.getDate() + diff);
    return d;
  }
  function fmtBwWeight(n) {
    if (n == null || Number.isNaN(Number(n))) return "—";
    return Number(n).toLocaleString("es-ES", {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
  }
  function roundBw(n) {
    return Math.round(Number(n) * 10) / 10;
  }
  function escapeHtml(s) {
    return String(s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  // ——— Saneado de datos (carga, copia de seguridad e importación) ———
  // Todo lo que entra de localStorage o de un archivo de copia pasa por aquí
  // antes de tocar el estado: tipos comprobados, números a número con topes,
  // textos con longitud máxima y campos desconocidos fuera. En modo estricto
  // (importar) una forma estructuralmente rota devuelve null y no se toca
  // nada; en modo tolerante (cargar) se descarta solo la pieza rota y se
  // cuenta en st.issues para preservar el dato original en otra clave.
  // Ojo: sanitizeMiDieta usa DIETA_PERFILES/DIETA_BLOQUES y dietaPerfilBase,
  // definidos más abajo; solo se llama tras cargar la app (init/importar).
  const DATA_MAX_HISTORY = 500;
  const DATA_MAX_SETS = 100;
  const DATA_MAX_EXERCISES = 100;
  const DATA_MAX_GUARDADAS = 50;
  const DATA_MAX_ITEMS = 100;
  const DATA_MAX_BODY_WEIGHTS = 5000;
  const DIETA_MAX_COMIDAS = 12;
  const DIETA_CANTIDAD_MAX = 2000;

  function isPlainObject(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }
  function saneBump(st) {
    if (st) st.issues = (st.issues || 0) + 1;
  }
  function saneUid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
  // Ids internos (comida, alimento en dieta, dieta guardada): solo caracteres
  // seguros para atributos y selectores; si no, se genera uno nuevo.
  function saneSafeId(v, st) {
    if (typeof v === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,119}$/.test(v)) return v;
    saneBump(st);
    return saneUid();
  }
  function saneStr(v, max, st) {
    if (typeof v === "string") {
      if (v.length > max) {
        saneBump(st);
        return v.slice(0, max);
      }
      return v;
    }
    if (typeof v === "number" && Number.isFinite(v)) {
      saneBump(st);
      return String(v).slice(0, max);
    }
    if (v != null) saneBump(st);
    return "";
  }
  function saneNum(v, min, max, decimals, st) {
    let n = null;
    if (typeof v === "number") n = v;
    else if (typeof v === "string" && v.trim() !== "") {
      n = Number(v.trim().replace(",", "."));
      if (Number.isFinite(n)) saneBump(st);
    } else if (v != null && v !== "") saneBump(st);
    if (n == null || !Number.isFinite(n)) return null;
    const f = Math.pow(10, decimals || 0);
    let r = Math.round(n * f) / f;
    if (r !== n) saneBump(st);
    if (r < min) {
      saneBump(st);
      r = min;
    }
    if (r > max) {
      saneBump(st);
      r = max;
    }
    return r;
  }
  function saneBool(v, st) {
    if (typeof v !== "boolean" && v != null) saneBump(st);
    return !!v;
  }
  function saneDateTime(v, st) {
    if (typeof v === "string" && v) {
      const t = Date.parse(v);
      if (Number.isFinite(t)) return new Date(t).toISOString();
    }
    if (v != null) saneBump(st);
    return null;
  }
  function saneDayKey(v, st) {
    if (typeof v === "string") {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
      if (m) {
        const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
        if (
          d.getUTCFullYear() === +m[1] &&
          d.getUTCMonth() === +m[2] - 1 &&
          d.getUTCDate() === +m[3]
        ) {
          return v;
        }
      }
    }
    if (v != null) saneBump(st);
    return null;
  }
  function saneUnknownKeys(obj, known, st) {
    for (const k of Object.keys(obj)) if (!known.includes(k)) saneBump(st);
  }
  function saneEntries(obj, cap, st) {
    const entries = Object.entries(obj).filter(([k]) => {
      if (k === "__proto__" || k === "constructor" || k === "prototype" || k.length > 200) {
        saneBump(st);
        return false;
      }
      return true;
    });
    if (entries.length > cap) saneBump(st);
    return entries.slice(0, cap);
  }
  // Selector de atributo seguro sea cual sea el id guardado.
  function attrSelector(name, value) {
    const esc =
      typeof CSS !== "undefined" && CSS.escape
        ? CSS.escape(String(value))
        : String(value).replace(/["\\]/g, "\\$&");
    return `[${name}="${esc}"]`;
  }
  // Dato roto: se guarda tal cual en «<clave>.roto» antes de arrancar vacío
  // o saneado, para que nunca se pierda al guardar encima.
  function preserveBrokenRaw(key, raw) {
    try {
      const backupKey = key + ".roto";
      if (localStorage.getItem(backupKey) !== raw) localStorage.setItem(backupKey, raw);
    } catch (e) {
      console.warn("No se pudo preservar el dato roto de " + key, e);
    }
  }

  const SANE_SET_TYPES = ["normal", "warmup", "drop", "failure"];
  function sanitizeSet(set, st) {
    if (!isPlainObject(set)) return null;
    saneUnknownKeys(set, ["type", "weight", "reps", "rir", "rpe", "done", "autoWeight", "autoReps", "isPR"], st);
    let type = set.type;
    if (!SANE_SET_TYPES.includes(type)) {
      if (type != null) saneBump(st);
      type = "normal";
    }
    const out = {
      type,
      weight: saneNum(set.weight, 0, 1000, 2, st),
      reps: saneNum(set.reps, 0, 1000, 0, st),
      rir: saneNum(set.rir, 0, 5, 0, st),
      // RPE fuera de 6-10 se descarta, no se recorta a un valor inventado.
      rpe: set.rpe == null ? null : clampRpe(saneNum(set.rpe, 0, 99, 1, st)),
    };
    if ("done" in set) out.done = saneBool(set.done, st);
    if ("autoWeight" in set) out.autoWeight = saneBool(set.autoWeight, st);
    if ("autoReps" in set) out.autoReps = saneBool(set.autoReps, st);
    if ("isPR" in set) out.isPR = saneBool(set.isPR, st);
    return out;
  }
  function sanitizeSets(sets, strict, st) {
    if (!Array.isArray(sets)) return null;
    if (sets.length > DATA_MAX_SETS) saneBump(st);
    const out = [];
    for (const set of sets.slice(0, DATA_MAX_SETS)) {
      const clean = sanitizeSet(set, st);
      if (!clean) {
        if (strict) return null;
        saneBump(st);
        continue;
      }
      out.push(clean);
    }
    return out;
  }
  function sanitizeHistoryExercise(ex, strict, st) {
    if (!isPlainObject(ex)) return null;
    saneUnknownKeys(ex, ["exerciseId", "name", "muscle", "notes", "sets", "logType"], st);
    if (typeof ex.exerciseId !== "string" || !ex.exerciseId) {
      saneBump(st);
      return null;
    }
    const sets = sanitizeSets(ex.sets, strict, st);
    if (!sets) {
      if (strict) return null;
      saneBump(st);
    }
    return {
      exerciseId: saneStr(ex.exerciseId, 200, st),
      name: saneStr(ex.name, 200, st) || saneStr(ex.exerciseId, 200, st),
      muscle: saneStr(ex.muscle, 80, st),
      notes: saneStr(ex.notes, 1000, st),
      sets: sets || [],
      ...(HEVY_LOG_TYPES.includes(ex.logType) ? { logType: ex.logType } : {}),
    };
  }
  function sanitizeHistoryEntry(h, strict, st) {
    if (!isPlainObject(h)) return null;
    const finishedAt = saneDateTime(h.finishedAt, st);
    if (!finishedAt) return null;
    const base = {
      id: typeof h.id === "string" && h.id ? saneStr(h.id, 120, st) : saneUid(),
      routineId: saneStr(h.routineId, 200, st),
      routineName: saneStr(h.routineName, 200, st) || "Entreno",
      finishedAt,
      startedAt: saneDateTime(h.startedAt, st) || finishedAt,
    };
    if (h.isCardio) {
      saneUnknownKeys(
        h,
        ["id", "isCardio", "routineId", "routineName", "cardioType", "durationMinutes",
         "calories", "distance", "hrAvg", "rpe", "notes", "finishedAt", "startedAt"],
        st
      );
      return {
        ...base,
        isCardio: true,
        cardioType: saneStr(h.cardioType, 200, st) || base.routineName,
        durationMinutes: saneNum(h.durationMinutes, 0, 10000, 0, st) || 0,
        calories: saneNum(h.calories, 0, 100000, 0, st),
        distance: saneNum(h.distance, 0, 10000, 2, st),
        hrAvg: saneNum(h.hrAvg, 0, 300, 0, st),
        rpe: saneNum(h.rpe, 0, 10, 0, st),
        notes: saneStr(h.notes, 1000, st),
      };
    }
    saneUnknownKeys(
      h,
      ["id", "isCardio", "isFree", "routineId", "routineName", "finishedAt", "startedAt", "durationMs", "exercises"],
      st
    );
    if (!Array.isArray(h.exercises)) {
      if (strict) return null;
      saneBump(st);
      return { ...base, exercises: [] };
    }
    if (h.exercises.length > DATA_MAX_EXERCISES) saneBump(st);
    const exercises = [];
    for (const ex of h.exercises.slice(0, DATA_MAX_EXERCISES)) {
      const clean = sanitizeHistoryExercise(ex, strict, st);
      if (!clean) {
        if (strict) return null;
        saneBump(st);
        continue;
      }
      exercises.push(clean);
    }
    const out = { ...base, exercises };
    if (h.isFree) out.isFree = true;
    const durationMs = saneNum(h.durationMs, 0, 7 * 24 * 3600 * 1000, 0, st);
    if (durationMs != null) out.durationMs = durationMs;
    return out;
  }
  function sanitizeLastByExercise(raw, strict, st) {
    if (!isPlainObject(raw)) return null;
    const out = {};
    for (const [exId, last] of saneEntries(raw, 1000, st)) {
      if (!isPlainObject(last)) {
        if (strict) return null;
        saneBump(st);
        continue;
      }
      saneUnknownKeys(last, ["weight", "reps", "rir", "date", "seeded"], st);
      const clean = {
        weight: saneNum(last.weight, 0, 1000, 2, st),
        reps: saneNum(last.reps, 0, 1000, 0, st),
        rir: saneNum(last.rir, 0, 5, 0, st),
        date: saneDateTime(last.date, st),
      };
      if ("seeded" in last) clean.seeded = saneBool(last.seeded, st);
      out[exId] = clean;
    }
    return out;
  }
  function sanitizeExerciseList(list, strict, st) {
    if (!Array.isArray(list)) return null;
    if (list.length > 50) saneBump(st);
    const out = [];
    const seen = new Set();
    for (const ex of list.slice(0, 50)) {
      if (!isPlainObject(ex) || typeof ex.id !== "string" || !ex.id ||
          typeof ex.name !== "string" || !ex.name) {
        if (strict) return null;
        saneBump(st);
        continue;
      }
      if (seen.has(ex.id)) {
        saneBump(st);
        continue;
      }
      seen.add(ex.id);
      saneUnknownKeys(
        ex,
        ["id", "name", "muscle", "sets", "repsMin", "repsMax", "targetReps", "hasBackOff",
         "backOffRepsMin", "backOffRepsMax", "rir", "restSecs", "notes", "seedLast",
         "superset", "setReps", "setTypes", "logType"],
        st
      );
      const clean = {
        id: saneStr(ex.id, 200, st),
        name: saneStr(ex.name, 200, st),
        muscle: saneStr(ex.muscle, 80, st),
        sets: saneNum(ex.sets, 1, 50, 0, st) || 3,
        targetReps: saneStr(ex.targetReps, 200, st),
        hasBackOff: saneBool(ex.hasBackOff, st),
        notes: saneStr(ex.notes, 1000, st),
      };
      for (const k of ["repsMin", "repsMax", "backOffRepsMin", "backOffRepsMax"]) {
        const v = saneNum(ex[k], 0, 1000, 0, st);
        if (v != null) clean[k] = v;
      }
      const rir = saneNum(ex.rir, 0, 5, 0, st);
      if (rir != null) clean.rir = rir;
      const restSecs = saneNum(ex.restSecs, 5, 600, 0, st);
      if (restSecs != null) clean.restSecs = restSecs;
      if (HEVY_LOG_TYPES.includes(ex.logType)) clean.logType = ex.logType;
      if (typeof ex.superset === "string" && ex.superset) {
        clean.superset = saneStr(ex.superset, 20, st);
      }
      if (Array.isArray(ex.setReps)) {
        clean.setReps = ex.setReps.slice(0, 50)
          .map((v) => saneNum(v, 0, 1000, 0, st))
          .filter((v) => v != null);
      }
      if (Array.isArray(ex.setTypes)) {
        clean.setTypes = ex.setTypes.slice(0, 50)
          .map((t) => (SANE_SET_TYPES.includes(t) ? t : "normal"));
      }
      if (isPlainObject(ex.seedLast)) {
        clean.seedLast = {
          weight: saneNum(ex.seedLast.weight, 0, 1000, 2, st),
          reps: saneNum(ex.seedLast.reps, 0, 1000, 0, st),
          rir: saneNum(ex.seedLast.rir, 0, 5, 0, st),
        };
      }
      out.push(clean);
    }
    return out;
  }
  function sanitizeActiveSession(sess, strict, st) {
    if (sess == null) return null;
    if (!isPlainObject(sess)) return null;
    saneUnknownKeys(
      sess,
      ["routineId", "routineName", "isFree", "startedAt", "resumedAt", "durationBaseMs", "lastSeenAt", "exercises", "exerciseList", "currentExId", "notes"],
      st
    );
    if (typeof sess.routineId !== "string" || !sess.routineId) {
      saneBump(st);
      return null;
    }
    let exercises = {};
    if (!isPlainObject(sess.exercises)) {
      if (strict) return null;
      saneBump(st);
    } else {
      for (const [exId, data] of saneEntries(sess.exercises, DATA_MAX_EXERCISES, st)) {
        if (!isPlainObject(data)) {
          if (strict) return null;
          saneBump(st);
          continue;
        }
        saneUnknownKeys(data, ["sets", "notes"], st);
        const sets = sanitizeSets(data.sets, strict, st);
        if (!sets) {
          if (strict) return null;
          saneBump(st);
          continue;
        }
        exercises[exId] = { sets, notes: saneStr(data.notes, 1000, st) };
      }
    }
    const out = {
      routineId: saneStr(sess.routineId, 200, st),
      routineName: saneStr(sess.routineName, 200, st) || "Entreno",
      startedAt: saneDateTime(sess.startedAt, st) || new Date().toISOString(),
      exercises,
      currentExId:
        typeof sess.currentExId === "string" && sess.currentExId
          ? saneStr(sess.currentExId, 200, st)
          : null,
      notes: saneStr(sess.notes, 1000, st),
    };
    if (sess.isFree) out.isFree = true;
    out.resumedAt = saneDateTime(sess.resumedAt, st) || out.startedAt;
    out.durationBaseMs = saneNum(sess.durationBaseMs, 0, 7 * 24 * 3600 * 1000, 0, st) || 0;
    out.lastSeenAt = saneDateTime(sess.lastSeenAt, st) || out.resumedAt;
    if (sess.exerciseList != null) {
      const list = sanitizeExerciseList(sess.exerciseList, strict, st);
      if (!list) {
        if (strict) return null;
        saneBump(st);
      } else {
        out.exerciseList = list;
      }
    }
    return out;
  }

  // Entrenador (Israetel + aportación de Federico, 2026-12-31): datos
  // propios de Gustavo en el dispositivo; van en la copia v3 dentro de
  // store. La sincronización sigue llevando solo historial/última vez.
  const COACH_MUSCLES = ["Pecho","Espalda","Cuádriceps","Isquios / Glúteo","Hombros","Bíceps","Tríceps","Core / Abdomen","Gemelos"];
  function defaultCompetition() {
    return { targetDate: null, photos: [], poseSessions: [], measures: [], checklist: {} };
  }
  function defaultCoach() {
    return { refs: {}, priorities: [], mesoStart: null, mesoWeeks: 5,
      signals: {}, readiness: {}, pain: {}, jointFatigue: {},
      competition: defaultCompetition() };
  }
  const COMP_CHECKLIST = ["inscripcion","tinte","banador","poses","viaje","comida"];
  function sanitizeCompetition(raw, strict, st) {
    const out = defaultCompetition();
    if (raw == null) return out;
    if (!isPlainObject(raw)) { if (strict) return null; saneBump(st); return out; }
    saneUnknownKeys(raw, ["targetDate","photos","poseSessions","measures","checklist"], st);
    out.targetDate = raw.targetDate ? saneDayKey(raw.targetDate, st) : null;
    if (Array.isArray(raw.photos)) {
      for (const ph of raw.photos.slice(-200)) {
        if (!isPlainObject(ph)) { saneBump(st); continue; }
        const date = saneDayKey(ph.date, st);
        if (!date) { saneBump(st); continue; }
        out.photos.push({ date, ref: saneStr(ph.ref, 200, st), note: saneStr(ph.note, 200, st) });
      }
    } else if (raw.photos != null) { if (strict) return null; saneBump(st); }
    if (Array.isArray(raw.poseSessions)) {
      for (const ps of raw.poseSessions.slice(-400)) {
        if (!isPlainObject(ps)) { saneBump(st); continue; }
        const date = saneDayKey(ps.date, st);
        const minutes = saneNum(ps.minutes, 0, 600, 1, st);
        if (!date || minutes == null) { saneBump(st); continue; }
        out.poseSessions.push({ date, minutes, note: saneStr(ps.note, 200, st) });
      }
    } else if (raw.poseSessions != null) { if (strict) return null; saneBump(st); }
    if (Array.isArray(raw.measures)) {
      for (const m of raw.measures.slice(-400)) {
        if (!isPlainObject(m)) { saneBump(st); continue; }
        const date = saneDayKey(m.date, st);
        if (!date) { saneBump(st); continue; }
        out.measures.push({ date,
          waist: saneNum(m.waist, 0, 300, 1, st), arm: saneNum(m.arm, 0, 150, 1, st),
          chest: saneNum(m.chest, 0, 300, 1, st), thigh: saneNum(m.thigh, 0, 200, 1, st) });
      }
    } else if (raw.measures != null) { if (strict) return null; saneBump(st); }
    if (isPlainObject(raw.checklist)) {
      for (const k of COMP_CHECKLIST) if (raw.checklist[k] === true) out.checklist[k] = true;
    } else if (raw.checklist != null) { if (strict) return null; saneBump(st); }
    return out;
  }
  // Fases orientativas hacia atrás desde la fecha objetivo. Solo
  // organización y calendario: sin dieta, fármacos ni protocolos.
  function competitionPhase(targetDate, now = new Date()) {
    if (!targetDate) return { set: false, weeksLeft: null, phase: "Sin fecha objetivo" };
    const target = parseLocalDate(targetDate);
    const today = parseLocalDate(localDateKey(now));
    const days = Math.round((target - today) / (24 * 3600 * 1000));
    const weeksLeft = Math.ceil(days / 7);
    let phase;
    if (days < 0) phase = "Fecha pasada: pon otra cuando la tengas";
    else if (days === 0) phase = "¡Hoy es el día! Solo organización y calma";
    else if (weeksLeft <= 1) phase = "Semana final: solo organización (lista de abajo)";
    else if (weeksLeft <= 4) phase = "Puesta a punto orientativa";
    else if (weeksLeft <= 16) phase = "Definición orientativa";
    else phase = "Volumen / construcción";
    return { set: true, days, weeksLeft, phase };
  }
  function sanitizeCoach(raw, strict, st) {
    const out = defaultCoach();
    if (raw == null) return out;
    if (!isPlainObject(raw)) { if (strict) return null; saneBump(st); return out; }
    saneUnknownKeys(raw, ["refs","priorities","mesoStart","mesoWeeks","signals","readiness","pain","jointFatigue","competition"], st);
    if (isPlainObject(raw.refs)) {
      for (const m of COACH_MUSCLES) {
        const r = raw.refs[m];
        if (!isPlainObject(r)) continue;
        const min = saneNum(r.min, 0, 40, 0, st);
        const max = saneNum(r.max, 0, 40, 0, st);
        if (min != null || max != null) out.refs[m] = { min, max };
      }
    } else if (raw.refs != null) { if (strict) return null; saneBump(st); }
    if (Array.isArray(raw.priorities)) {
      out.priorities = raw.priorities.filter((m) => COACH_MUSCLES.includes(m)).slice(0, 2);
    } else if (raw.priorities != null) { if (strict) return null; saneBump(st); }
    out.mesoStart = raw.mesoStart ? saneDayKey(raw.mesoStart, st) : null;
    const mw = saneNum(raw.mesoWeeks, 3, 8, 0, st);
    if (mw != null) out.mesoWeeks = mw;
    for (const key of ["signals", "readiness"]) {
      if (raw[key] == null) continue;
      if (!isPlainObject(raw[key])) { if (strict) return null; saneBump(st); continue; }
      for (const [day, v] of saneEntries(raw[key], 400, st)) {
        if (!saneDayKey(day, st) || !isPlainObject(v)) { saneBump(st); continue; }
        const fields = key === "signals" ? ["soreness","pump","performance"] : ["sleep","energy","jointPain"];
        const entry = {};
        for (const f of fields) entry[f] = saneNum(v[f], 0, 3, 0, st);
        out[key][day] = entry;
      }
    }
    for (const key of ["pain", "jointFatigue"]) {
      if (raw[key] == null) continue;
      if (!isPlainObject(raw[key])) { if (strict) return null; saneBump(st); continue; }
      for (const [exId, v] of saneEntries(raw[key], 500, st)) {
        if (!isPlainObject(v)) { saneBump(st); continue; }
        out[key][exId] = {
          level: saneNum(v.level, 0, 3, 0, st),
          name: saneStr(v.name, 200, st),
          since: v.since ? saneDayKey(v.since, st) : null,
        };
      }
    }
    const comp = sanitizeCompetition(raw.competition, strict, st);
    if (!comp && strict) return null;
    out.competition = comp || defaultCompetition();
    return out;
  }
  // Semana del mesociclo (1..mesoWeeks; la última es descarga) y objetivo
  // de series por grupo: rampa del mínimo personal al techo, descarga a
  // la mitad. Sin referencias personales usa la zona Pirámide 10-20.
  function coachMeso(coach, now = new Date()) {
    const c = coach || defaultCoach();
    if (!c.mesoStart) return { active: false, week: 0, weeks: c.mesoWeeks || 5, deload: false };
    const start = parseLocalDate(c.mesoStart);
    const monday = startOfWeekMonday(now);
    const startMonday = startOfWeekMonday(start);
    const diffWeeks = Math.floor((monday - startMonday) / (7 * 24 * 3600 * 1000));
    const weeks = c.mesoWeeks || 5;
    const week = diffWeeks + 1;
    if (week < 1 || week > weeks) return { active: false, week, weeks, deload: false, finished: week > weeks };
    return { active: true, week, weeks, deload: week === weeks };
  }
  function coachTargetSets(coach, muscle, now = new Date()) {
    const c = coach || defaultCoach();
    const ref = c.refs[muscle] || {};
    const min = ref.min != null ? ref.min : 10;
    const max = ref.max != null ? ref.max : 20;
    const meso = coachMeso(c, now);
    if (!meso.active) return { min, max, target: null, meso };
    if (meso.deload) return { min, max, target: Math.round(min / 2), meso };
    const rampWeeks = Math.max(1, meso.weeks - 1);
    const t = rampWeeks === 1 ? 1 : (meso.week - 1) / (rampWeeks - 1);
    return { min, max, target: Math.round(min + (max - min) * Math.min(1, t)), meso };
  }
  function coachReadinessAdvice(r) {
    if (!r || (r.sleep == null && r.energy == null && r.jointPain == null)) return null;
    const low = (r.sleep != null && r.sleep <= 1) || (r.energy != null && r.energy <= 1);
    const pain = r.jointPain != null && r.jointPain >= 2;
    if (pain) return "Dolor articular alto hoy: baja carga, acorta recorrido o sustituye lo que duela; deja 2-3 RIR.";
    if (low) return "Sueño/energía bajos hoy: mantén el plan pero deja 1 RIR más de lo habitual y no busques récords.";
    return "Preparación buena: entrena como estaba previsto.";
  }
  function coachSignalsAdvice(sig) {
    if (!sig || (sig.soreness == null && sig.pump == null && sig.performance == null)) return null;
    if (sig.soreness >= 3 && sig.performance <= 1) return "Agujetas altas y rendimiento bajo: no añadas series; valora descargar.";
    if (sig.soreness <= 1 && sig.pump >= 2 && sig.performance >= 2) return "Señales buenas: si el mesociclo lo pide, cabe añadir una serie por grupo prioritario.";
    return "Señales normales: sigue la rampa prevista.";
  }
  function coachPainAdvice(pain, now = new Date()) {
    if (!pain || !pain.level) return null;
    let weeks = 0;
    if (pain.since) weeks = Math.floor((now - parseLocalDate(pain.since)) / (7 * 24 * 3600 * 1000));
    if (weeks >= 3) return "Dolor que persiste semanas: consulta a un especialista antes de seguir cargando ese ejercicio.";
    return "Modifica el recorrido, baja la carga o sustitúyelo por una variante similar tolerable (Pirámide).";
  }
  // Rotación: ejercicios con 8+ sesiones en 8+ semanas cuyo mejor 1RM
  // reciente no supera el anterior: candidatos a variante del mismo grupo.
  function coachRotationWarnings(history, routList, now = new Date()) {
    const byEx = {};
    for (const h of history || []) {
      if (!h || h.isCardio || !h.finishedAt) continue;
      const date = new Date(h.finishedAt);
      if (!Number.isFinite(date.getTime())) continue;
      for (const ex of h.exercises || []) {
        let best = 0;
        for (const st of ex.sets || []) {
          if (st.type === "warmup" || st.type === "drop") continue;
          const est = calc1RM(Number(st.weight) || 0, Number(st.reps) || 0);
          if (est > best) best = est;
        }
        if (best > 0) (byEx[ex.exerciseId] = byEx[ex.exerciseId] || []).push(
          { date, best, name: ex.name, muscle: normalizeMuscle(ex.muscle || findExerciseMuscle(ex.exerciseId)) });
      }
    }
    const out = [];
    for (const [exId, list] of Object.entries(byEx)) {
      list.sort((a, b) => a.date - b.date);
      if (list.length < 8) continue;
      const spanWeeks = (list[list.length - 1].date - list[0].date) / (7 * 24 * 3600 * 1000);
      if (spanWeeks < 7) continue;
      const recent = Math.max(...list.slice(-3).map((x) => x.best));
      const before = Math.max(...list.slice(0, -3).map((x) => x.best));
      if (recent > before * 1.01) continue;
      const muscle = list[list.length - 1].muscle;
      let variant = null;
      for (const r of routList || []) for (const e of r.exercises || []) {
        if (e.id !== exId && normalizeMuscle(e.muscle) === muscle) { variant = e.name; break; }
      }
      out.push({ exerciseId: exId, name: list[list.length - 1].name, muscle, sessions: list.length, variant });
    }
    return out.slice(0, 5);
  }
  // Peso corporal a la baja + rendimiento cayendo: revisar comida y
  // descanso antes de añadir volumen. No toca Comer ni la dieta.
  function coachBwAdvice(bodyWeights, declining) {
    if (!bodyWeights || bodyWeights.length < 4 || !(declining >= 2)) return null;
    const sorted = [...bodyWeights].sort((a, b) => a.date.localeCompare(b.date));
    const recent = sorted.slice(-3);
    const before = sorted.slice(-6, -3);
    if (before.length < 2) return null;
    const avg = (xs) => xs.reduce((a, x) => a + x.weight, 0) / xs.length;
    if (avg(before) - avg(recent) < 0.5) return null;
    return "Peso corporal bajando y rendimiento cayendo: revisa comida y descanso antes de añadir volumen.";
  }

  // ——— Hevy completo: datos propios (progreso, biblioteca, ajustes) ———
  // Todo vive en store.hevy, en el dispositivo y dentro de la copia de
  // seguridad. Las rutinas oficiales y sus ids no se tocan: lo propio
  // lleva ids propio-/rutina-propia-/carpeta- y convive aparte.
  const HEVY_MEASURE_FIELDS = [["grasa","% grasa","%"],["cuello","Cuello","cm"],["hombros","Hombros","cm"],["pecho","Pecho","cm"],["bicepsIzq","Bíceps izq.","cm"],["bicepsDer","Bíceps der.","cm"],["antebrazoIzq","Antebrazo izq.","cm"],["antebrazoDer","Antebrazo der.","cm"],["cintura","Cintura","cm"],["cadera","Cadera","cm"],["musloIzq","Muslo izq.","cm"],["musloDer","Muslo der.","cm"],["gemeloIzq","Gemelo izq.","cm"],["gemeloDer","Gemelo der.","cm"]];
  const HEVY_LOG_TYPES = ["peso-reps", "reps", "tiempo", "distancia"];
  const HEVY_PHOTO_MAX_CHARS = 180000;
  const HEVY_PHOTO_MAX_COUNT = 24;
  function defaultHevySettings() {
    return { unit: "kg", sound: true, vibration: true, showRpe: true,
      autoRest: true, defaultRest: 90 };
  }
  function defaultHevy() {
    return { settings: defaultHevySettings(), customExercises: [],
      folders: [], customRoutines: [], measures: [], photos: [] };
  }
  function sanitizeHevySettings(raw, strict, st) {
    const out = defaultHevySettings();
    if (raw == null) return out;
    if (!isPlainObject(raw)) { if (strict) return null; saneBump(st); return out; }
    saneUnknownKeys(raw, ["unit", "sound", "vibration", "showRpe", "autoRest", "defaultRest"], st);
    if (raw.unit === "kg" || raw.unit === "lb") out.unit = raw.unit;
    else if (raw.unit != null) saneBump(st);
    for (const k of ["sound", "vibration", "showRpe", "autoRest"]) {
      if (typeof raw[k] === "boolean") out[k] = raw[k];
      else if (raw[k] != null) saneBump(st);
    }
    const rest = saneNum(raw.defaultRest, 5, 600, 0, st);
    if (rest != null) out.defaultRest = rest;
    return out;
  }
  function sanitizeCustomExercise(raw, strict, st) {
    if (!isPlainObject(raw)) return null;
    saneUnknownKeys(raw, ["id", "name", "muscle", "logType", "notes"], st);
    const name = saneStr(raw.name, 200, st).trim();
    if (!name) { saneBump(st); return null; }
    return {
      id: saneSafeId(raw.id, st),
      name,
      muscle: saneStr(raw.muscle, 80, st),
      logType: HEVY_LOG_TYPES.includes(raw.logType) ? raw.logType : "peso-reps",
      notes: saneStr(raw.notes, 1000, st),
    };
  }
  function sanitizeHevy(raw, strict, st) {
    const out = defaultHevy();
    if (raw == null) return out;
    if (!isPlainObject(raw)) { if (strict) return null; saneBump(st); return out; }
    saneUnknownKeys(raw, ["settings", "customExercises", "folders", "customRoutines", "measures", "photos"], st);
    const settings = sanitizeHevySettings(raw.settings, strict, st);
    if (!settings && strict) return null;
    out.settings = settings || defaultHevySettings();
    if (Array.isArray(raw.customExercises)) {
      const seen = new Set();
      for (const item of raw.customExercises.slice(0, 1000)) {
        const clean = sanitizeCustomExercise(item, strict, st);
        if (!clean) { if (strict) return null; saneBump(st); continue; }
        if (seen.has(clean.id)) { saneBump(st); continue; }
        seen.add(clean.id);
        out.customExercises.push(clean);
      }
    } else if (raw.customExercises != null) { if (strict) return null; saneBump(st); }
    if (Array.isArray(raw.folders)) {
      const seen = new Set();
      for (const item of raw.folders.slice(0, 100)) {
        if (!isPlainObject(item)) { if (strict) return null; saneBump(st); continue; }
        saneUnknownKeys(item, ["id", "name"], st);
        const name = saneStr(item.name, 120, st).trim();
        if (!name) { if (strict) return null; saneBump(st); continue; }
        const id = saneSafeId(item.id, st);
        if (seen.has(id)) { saneBump(st); continue; }
        seen.add(id);
        out.folders.push({ id, name });
      }
    } else if (raw.folders != null) { if (strict) return null; saneBump(st); }
    if (Array.isArray(raw.customRoutines)) {
      const seen = new Set();
      const folderIds = new Set(out.folders.map((f) => f.id));
      for (const item of raw.customRoutines.slice(0, 200)) {
        if (!isPlainObject(item)) { if (strict) return null; saneBump(st); continue; }
        saneUnknownKeys(item, ["id", "name", "folderId", "notes", "exercises"], st);
        const name = saneStr(item.name, 200, st).trim();
        const exercises = sanitizeExerciseList(item.exercises, strict, st);
        if (!name || !exercises) { if (strict) return null; saneBump(st); continue; }
        const id = saneSafeId(item.id, st);
        if (seen.has(id)) { saneBump(st); continue; }
        seen.add(id);
        out.customRoutines.push({
          id, name,
          folderId: folderIds.has(item.folderId) ? item.folderId : null,
          notes: saneStr(item.notes, 1000, st),
          exercises,
        });
      }
    } else if (raw.customRoutines != null) { if (strict) return null; saneBump(st); }
    if (Array.isArray(raw.measures)) {
      const keys = HEVY_MEASURE_FIELDS.map((f) => f[0]);
      const byDate = new Map();
      for (const item of raw.measures.slice(-1000)) {
        if (!isPlainObject(item)) { if (strict) return null; saneBump(st); continue; }
        saneUnknownKeys(item, ["date", "values"], st);
        const date = saneDayKey(item.date, st);
        if (!date || !isPlainObject(item.values)) { if (strict) return null; saneBump(st); continue; }
        saneUnknownKeys(item.values, keys, st);
        const values = {};
        for (const k of keys) {
          const v = saneNum(item.values[k], 0, 400, 1, st);
          if (v != null && v > 0) values[k] = v;
        }
        if (!Object.keys(values).length) { saneBump(st); continue; }
        byDate.set(date, { date, values });
      }
      out.measures = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    } else if (raw.measures != null) { if (strict) return null; saneBump(st); }
    if (Array.isArray(raw.photos)) {
      for (const item of raw.photos.slice(-HEVY_PHOTO_MAX_COUNT)) {
        if (!isPlainObject(item)) { if (strict) return null; saneBump(st); continue; }
        saneUnknownKeys(item, ["id", "date", "note", "dataUrl"], st);
        const date = saneDayKey(item.date, st);
        const dataUrl = typeof item.dataUrl === "string" ? item.dataUrl : "";
        const okUrl = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl) &&
          dataUrl.length <= HEVY_PHOTO_MAX_CHARS;
        if (!date || !okUrl) { if (strict) return null; saneBump(st); continue; }
        out.photos.push({ id: saneSafeId(item.id, st), date,
          note: saneStr(item.note, 200, st), dataUrl });
      }
      out.photos.sort((a, b) => a.date.localeCompare(b.date));
    } else if (raw.photos != null) { if (strict) return null; saneBump(st); }
    return out;
  }
  // Grupo muscular de un ejercicio: primero su músculo declarado; si no
  // clasifica, por palabras del nombre. Sin inventar: lo dudoso, Otros.
  function classifyMuscle(ex) {
    const raw = String((ex && ex.muscle) || "");
    const s = raw.toLowerCase();
    if (/antebrazo/.test(s)) return "Antebrazos";
    if (/cardiovascular|cardio/.test(s)) return "Cardio";
    const byMuscle = normalizeMuscle(raw);
    if (byMuscle !== "Otros") return byMuscle;
    const name = String((ex && (ex.name || ex.exerciseId || ex.id)) || "").toLowerCase();
    if (/press banca|press plano|press inclinado|aperturas|fondos|peck|pec deck|chest|bench|push.?up|flexiones/.test(name)) return "Pecho";
    if (/jal[oó]n|dominada|remo|pull|lat|espalda|deadlift|peso muerto/.test(name)) return "Espalda";
    if (/elevaciones laterales|press militar|press hombro|p[aá]jaros|deltoid|lateral raise|shoulder/.test(name)) return "Hombros";
    if (/curl|b[ií]ceps/.test(name)) return "Bíceps";
    if (/tr[ií]ceps|press franc[eé]s|extensi[oó]n.*polea|dips/.test(name)) return "Tríceps";
    if (/sentadilla|prensa|extensi[oó]n de pierna|leg extension|hack|zancada|b[uú]lgara|squat|leg press/.test(name)) return "Cuádriceps";
    if (/femoral|isquio|hip thrust|gl[uú]teo|rumano|leg curl|aductor/.test(name)) return "Isquios / Glúteo";
    if (/crunch|plancha|abdomen|core|lumbar|dead bug/.test(name)) return "Core / Abdomen";
    if (/gemelo|calf|soleo|s[oó]leo/.test(name)) return "Gemelos";
    if (/antebrazo|agarre|grip|wrist/.test(name)) return "Antebrazos";
    if (/cardio|cinta|bicicleta|el[ií]ptica|escalera/.test(name)) return "Cardio";
    return "Otros";
  }
  function hevySettingsOf(storeData) {
    const s = storeData && storeData.hevy && storeData.hevy.settings;
    return { ...defaultHevySettings(), ...(isPlainObject(s) ? s : {}) };
  }
  function convertWeight(kg, unit) {
    const n = Number(kg);
    if (!Number.isFinite(n)) return null;
    return unit === "lb" ? Math.round(n * 2.20462 * 10) / 10 : Math.round(n * 100) / 100;
  }
  function fmtWeightUnit(kg, unit) {
    const v = convertWeight(kg, unit);
    return v == null ? "—" : `${fmtWeight(v)} ${unit === "lb" ? "lb" : "kg"}`;
  }
  // Volumen de una sesión: series hechas sin calentamiento (la
  // descendente sí suma volumen; no suma para PR ni subir peso).
  function sessionVolumeKg(h) {
    let volume = 0;
    for (const ex of (h && h.exercises) || []) {
      for (const set of ex.sets || []) {
        if (set.type === "warmup") continue;
        const w = Number(set.weight) || 0;
        const r = Number(set.reps) || 0;
        volume += w * r;
      }
    }
    return Math.round(volume);
  }
  function sessionWorkingSets(h) {
    let n = 0;
    for (const ex of (h && h.exercises) || []) {
      for (const set of ex.sets || []) if (set.type !== "warmup") n += 1;
    }
    return n;
  }
  function historyInRange(history, from, to) {
    return (history || []).filter((h) => {
      if (!h || !h.finishedAt) return false;
      const d = new Date(h.finishedAt);
      return Number.isFinite(d.getTime()) && d >= from && d < to;
    }).sort((a, b) => new Date(a.finishedAt) - new Date(b.finishedAt));
  }
  // Series por grupo en un rango (directas; el solapamiento Pirámide ya
  // vive en Hoy, aquí distribución limpia tipo Hevy).
  function muscleSetsInRange(history, from, to) {
    const out = {};
    for (const h of historyInRange(history, from, to)) {
      if (h.isCardio) continue;
      for (const ex of h.exercises || []) {
        const sets = (ex.sets || []).filter((s) => s.type !== "warmup").length;
        if (!sets) continue;
        const muscle = classifyMuscle(ex);
        out[muscle] = (out[muscle] || 0) + sets;
      }
    }
    return out;
  }
  // Mapa muscular 7 días: series de los últimos 7 días por grupo e
  // intensidad 0-4 para pintar el cuerpo simple.
  function muscleMap7d(history, now = new Date()) {
    const to = new Date(now.getTime() + 1000);
    const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
    const sets = muscleSetsInRange(history, from, to);
    const groups = ["Pecho", "Espalda", "Hombros", "Bíceps", "Tríceps",
      "Cuádriceps", "Isquios / Glúteo", "Core / Abdomen", "Gemelos",
      "Antebrazos", "Cardio", "Otros"];
    return groups.map((muscle) => {
      const n = sets[muscle] || 0;
      const level = n === 0 ? 0 : n <= 3 ? 1 : n <= 7 ? 2 : n <= 12 ? 3 : 4;
      return { muscle, sets: n, level };
    });
  }
  // Rendimiento por ejercicio: sesiones, mejor serie, peso máximo,
  // 1RM estimado, volumen y puntos para la gráfica.
  function exercisePerformance(history, exId) {
    const sessions = [];
    let bestSet = null;
    let maxWeight = 0;
    let max1RM = 0;
    let totalVolume = 0;
    let totalSets = 0;
    let name = exId;
    let muscle = "Otros";
    for (const h of historyInRange(history, new Date(0), new Date(8640000000000000))) {
      if (h.isCardio) continue;
      const ex = (h.exercises || []).find((e) => e.exerciseId === exId);
      if (!ex) continue;
      name = ex.name || name;
      muscle = classifyMuscle(ex);
      let sBestW = 0;
      let sBest1RM = 0;
      let sVolume = 0;
      for (const set of ex.sets || []) {
        if (set.type === "warmup") continue;
        totalSets += 1;
        const w = Number(set.weight) || 0;
        const r = Number(set.reps) || 0;
        sVolume += w * r;
        if (isWorkingSet(set)) {
          if (w > sBestW) sBestW = w;
          const est = calc1RM(w, r);
          if (est > sBest1RM) sBest1RM = est;
          if (!bestSet || est > bestSet.est1RM ||
              (est === bestSet.est1RM && w > bestSet.weight)) {
            bestSet = { weight: w, reps: r, est1RM: est, date: h.finishedAt };
          }
        }
      }
      totalVolume += sVolume;
      if (sBestW > maxWeight) maxWeight = sBestW;
      if (sBest1RM > max1RM) max1RM = sBest1RM;
      sessions.push({ date: h.finishedAt, routineName: h.routineName,
        sets: ex.sets || [], bestWeight: sBestW, best1RM: sBest1RM,
        volume: Math.round(sVolume) });
    }
    return { exerciseId: exId, name, muscle, sessions, bestSet,
      maxWeight, max1RM, totalVolume: Math.round(totalVolume), totalSets };
  }
  // Constancia: sesiones por semana (lunes) y racha con al menos
  // `goal` sesiones; la semana en curso no rompe la racha.
  function weeklyStreak(history, goal = 3, now = new Date()) {
    const monday = startOfWeekMonday(now);
    const counts = [];
    for (let w = 0; w < 52; w++) {
      const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * w);
      const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
      counts.push(historyInRange(history, start, end).filter((h) => !h.isCardio).length);
    }
    let streak = 0;
    for (let w = 0; w < counts.length; w++) {
      if (counts[w] >= goal) streak += 1;
      else if (w === 0) continue;
      else break;
    }
    const activeWeeks = counts.filter((n) => n > 0).length;
    return { streak, thisWeek: counts[0] || 0, goal, counts, activeWeeks };
  }
  // Resumen de un periodo (mes/año/comparación): todo de datos reales.
  function periodSummary(history, bodyWeights, from, to) {
    const list = historyInRange(history, from, to);
    const strength = list.filter((h) => !h.isCardio);
    const cardio = list.filter((h) => h.isCardio);
    const volume = strength.reduce((a, h) => a + sessionVolumeKg(h), 0);
    const sets = strength.reduce((a, h) => a + sessionWorkingSets(h), 0);
    const durationMs = list.reduce((a, h) => a + (Number(h.durationMs) || 0), 0);
    const cardioMinutes = cardio.reduce((a, h) => a + (Number(h.durationMinutes) || 0), 0);
    const muscles = muscleSetsInRange(history, from, to);
    const topMuscle = Object.entries(muscles).sort((a, b) => b[1] - a[1])[0] || null;
    const byExercise = {};
    for (const h of strength) {
      for (const ex of h.exercises || []) {
        for (const set of ex.sets || []) {
          if (!isWorkingSet(set)) continue;
          const est = calc1RM(set.weight, set.reps);
          const cur = byExercise[ex.exerciseId];
          if (!cur || est > cur.est1RM) {
            byExercise[ex.exerciseId] = { exerciseId: ex.exerciseId,
              name: ex.name, est1RM: est, weight: Number(set.weight) || 0,
              reps: Number(set.reps) || 0 };
          }
        }
      }
    }
    const topExercises = Object.values(byExercise)
      .sort((a, b) => b.est1RM - a.est1RM).slice(0, 5);
    const bw = (bodyWeights || []).filter((e) => {
      const d = parseLocalDate(e.date);
      return d >= from && d < to;
    }).sort((a, b) => a.date.localeCompare(b.date));
    return {
      sessions: strength.length, cardioSessions: cardio.length,
      volume, sets, durationMs, cardioMinutes, muscles,
      topMuscle: topMuscle ? { muscle: topMuscle[0], sets: topMuscle[1] } : null,
      topExercises,
      bodyWeight: bw.length ? { first: bw[0].weight, last: bw[bw.length - 1].weight,
        delta: Math.round((bw[bw.length - 1].weight - bw[0].weight) * 10) / 10,
        records: bw.length } : null,
    };
  }
  // Compartir rutina sin servidor: código de texto con la rutina en
  // base64url (UTF-8 seguro). Importar valida y sanea igual que la copia.
  function encodeRoutineShare(routine) {
    const payload = { app: "Gus Fitness", kind: "rutina", version: 1,
      routine: { name: routine.name, notes: routine.notes || "",
        exercises: routine.exercises || [] } };
    const bytes = new TextEncoder().encode(JSON.stringify(payload));
    let bin = "";
    bytes.forEach((b) => { bin += String.fromCharCode(b); });
    return "GUSFITNESS-RUTINA:" + btoa(bin)
      .replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function decodeRoutineShare(code) {
    const text = String(code || "").trim();
    const body = text.startsWith("GUSFITNESS-RUTINA:")
      ? text.slice("GUSFITNESS-RUTINA:".length).trim() : text;
    if (!body || body.length > 200000) return null;
    try {
      const b64 = body.replace(/-/g, "+").replace(/_/g, "/");
      const bin = atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
      const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
      const data = JSON.parse(new TextDecoder().decode(bytes));
      if (!isPlainObject(data) || data.kind !== "rutina" || !isPlainObject(data.routine)) return null;
      const st = { issues: 0 };
      const name = saneStr(data.routine.name, 200, st).trim();
      const exercises = sanitizeExerciseList(data.routine.exercises, true, st);
      if (!name || !exercises || !exercises.length) return null;
      return { name, notes: saneStr(data.routine.notes, 1000, st), exercises };
    } catch (e) {
      return null;
    }
  }
  // Resumen de entreno en texto para compartir donde sea.
  function workoutShareText(h, unit = "kg") {
    if (!h) return "";
    if (h.isCardio) {
      return `🏃 ${h.routineName} · ${h.durationMinutes || 0} min` +
        (h.distance ? ` · ${fmtWeight(h.distance)} km` : "") +
        `\n${fmtDateShort(h.finishedAt)} · Gus Fitness`;
    }
    const lines = [`🏋️ ${h.routineName} · ${fmtDateShort(h.finishedAt)}`];
    if (h.durationMs) lines.push(`Duración: ${fmtDuration(h.durationMs)}`);
    lines.push(`Volumen: ${fmtWeightUnit(sessionVolumeKg(h), unit)} · ${sessionWorkingSets(h)} series`);
    for (const ex of h.exercises || []) {
      const sets = (ex.sets || []).filter((s) => s.type !== "warmup")
        .map((s) => `${fmtWeightUnit(s.weight, unit)}×${s.reps}` +
          (s.isPR ? " 🏆" : "")).join(", ");
      if (sets) lines.push(`• ${ex.name}: ${sets}`);
    }
    lines.push("Gus Fitness");
    return lines.join("\n");
  }
  // Notas fijadas por ejercicio: persisten entre sesiones por id, aparte
  // de la nota de la sesión y de la descripción de la rutina.
  function sanitizePinnedNotes(raw, strict, st) {
    if (raw == null) return {};
    if (!isPlainObject(raw)) {
      if (strict) return null;
      saneBump(st);
      return {};
    }
    const out = {};
    for (const [exId, note] of saneEntries(raw, 500, st)) {
      const clean = saneStr(note, 1000, st).trim();
      if (clean) out[exId] = clean;
      else if (note) saneBump(st);
    }
    return out;
  }
  function sanitizeStore(raw, strict, st) {
    if (!isPlainObject(raw)) return null;
    saneUnknownKeys(raw, ["lastByExercise", "history", "activeSession", "coach", "pinnedNotes", "hevy"], st);
    if (strict && (!Array.isArray(raw.history) || !isPlainObject(raw.lastByExercise))) {
      return null;
    }
    let history = [];
    if (!Array.isArray(raw.history)) {
      if (raw.history != null) saneBump(st);
    } else {
      if (raw.history.length > DATA_MAX_HISTORY) saneBump(st);
      for (const h of raw.history.slice(0, DATA_MAX_HISTORY)) {
        const clean = sanitizeHistoryEntry(h, strict, st);
        if (!clean) {
          if (strict) return null;
          saneBump(st);
          continue;
        }
        history.push(clean);
      }
    }
    let lastByExercise = {};
    if (raw.lastByExercise != null) {
      lastByExercise = sanitizeLastByExercise(raw.lastByExercise, strict, st);
      if (!lastByExercise) {
        if (strict) return null;
        saneBump(st);
        lastByExercise = {};
      }
    }
    let activeSession = null;
    if (raw.activeSession != null) {
      activeSession = sanitizeActiveSession(raw.activeSession, strict, st);
      if (!activeSession) {
        if (strict) return null;
        saneBump(st);
      }
    }
    const coach = sanitizeCoach(raw.coach, strict, st);
    if (!coach && strict) return null;
    const pinnedNotes = sanitizePinnedNotes(raw.pinnedNotes, strict, st);
    if (!pinnedNotes && strict) return null;
    const hevy = sanitizeHevy(raw.hevy, strict, st);
    if (!hevy && strict) return null;
    return { lastByExercise, history, activeSession, coach: coach || defaultCoach(),
      pinnedNotes: pinnedNotes || {}, hevy: hevy || defaultHevy() };
  }
  function sanitizeBodyWeights(raw, strict, st) {
    if (!Array.isArray(raw)) return null;
    const byDate = new Map();
    for (const entry of raw) {
      const date = isPlainObject(entry) ? saneDayKey(entry.date, st) : null;
      const weight = isPlainObject(entry) ? saneNum(entry.weight, 0, 400, 1, st) : null;
      if (!date || weight == null || weight <= 0) {
        if (strict) return null;
        saneBump(st);
        continue;
      }
      saneUnknownKeys(entry, ["date", "weight"], st);
      if (byDate.has(date)) saneBump(st);
      byDate.set(date, { date, weight });
    }
    const out = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    if (out.length > DATA_MAX_BODY_WEIGHTS) saneBump(st);
    return out.slice(-DATA_MAX_BODY_WEIGHTS);
  }
  function sanitizeDietPrefs(raw, strict, st) {
    if (!isPlainObject(raw)) return null;
    saneUnknownKeys(raw, ["options", "foods"], st);
    const out = { options: {}, foods: {} };
    if (raw.options != null) {
      if (!isPlainObject(raw.options)) {
        if (strict) return null;
        saneBump(st);
      } else {
        for (const [k, v] of saneEntries(raw.options, 500, st)) {
          if (typeof v !== "string") {
            saneBump(st);
            continue;
          }
          out.options[k] = saneStr(v, 200, st);
        }
      }
    }
    if (raw.foods != null) {
      if (!isPlainObject(raw.foods)) {
        if (strict) return null;
        saneBump(st);
      } else {
        for (const [k, v] of saneEntries(raw.foods, 500, st)) {
          const idx = saneNum(v, 0, 1000, 0, st);
          if (idx == null) {
            saneBump(st);
            continue;
          }
          out.foods[k] = idx;
        }
      }
    }
    return out;
  }
  function sanitizeRestSecsByEx(raw, strict, st) {
    if (!isPlainObject(raw)) return null;
    const out = {};
    for (const [k, v] of saneEntries(raw, 500, st)) {
      const secs = saneNum(v, 5, 600, 0, st);
      if (secs == null) {
        saneBump(st);
        continue;
      }
      out[k] = secs;
    }
    return out;
  }

  // Cantidad del constructor: «1.000» son mil (miles con punto, formato
  // español), «1,5» y «1.5» son uno y medio, «1.000,5» mil y medio.
  function dietaParseCantidad(raw) {
    let s = String(raw ?? "").trim().replace(/\s+/g, "");
    if (!s) return null;
    if (s.includes(".") && s.includes(",")) {
      const decimal = s.lastIndexOf(",") > s.lastIndexOf(".") ? "," : ".";
      const miles = decimal === "," ? "." : ",";
      s = s.split(miles).join("").replace(decimal, ".");
    } else if (s.includes(",")) {
      s = s.replace(",", ".");
    } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
      s = s.split(".").join("");
    }
    if (s.startsWith(".")) s = "0" + s;
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    const n = Number(s);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }
  // Tope por alimento y comida: 2 kg / 2 L, o 100 unidades (huevos, rebanadas).
  function dietaCantidadMax(food) {
    return food && (food.unidad === "g" || food.unidad === "mL") ? DIETA_CANTIDAD_MAX : 100;
  }
  function sanitizeDietaComidas(comidas, strict, st) {
    if (!Array.isArray(comidas)) return null;
    if (comidas.length > DIETA_MAX_COMIDAS) saneBump(st);
    const bloques = new Set(DIETA_BLOQUES.map((b) => b.id));
    const out = [];
    for (const comida of comidas.slice(0, DIETA_MAX_COMIDAS)) {
      if (!isPlainObject(comida)) {
        // Una comida null/roto no tumba el perfil: fuera solo esa comida.
        if (strict) return null;
        saneBump(st);
        continue;
      }
      saneUnknownKeys(comida, ["id", "nombre", "items"], st);
      let items = [];
      if (!Array.isArray(comida.items)) {
        if (strict) return null;
        saneBump(st);
      } else {
        if (comida.items.length > DATA_MAX_ITEMS) saneBump(st);
        for (const item of comida.items.slice(0, DATA_MAX_ITEMS)) {
          if (!isPlainObject(item) || typeof item.alimentoId !== "string" || !item.alimentoId) {
            if (strict) return null;
            saneBump(st);
            continue;
          }
          saneUnknownKeys(item, ["uid", "alimentoId", "grupo", "cantidad"], st);
          let cantidad;
          if (typeof item.cantidad === "string") {
            const parsed = dietaParseCantidad(item.cantidad);
            cantidad = parsed == null ? 0 : Math.min(parsed, DIETA_CANTIDAD_MAX);
            saneBump(st);
          } else {
            cantidad = saneNum(item.cantidad, 0, DIETA_CANTIDAD_MAX, 3, st);
            if (cantidad == null) {
              cantidad = 0;
              saneBump(st);
            }
          }
          let grupo = item.grupo;
          if (!bloques.has(grupo)) {
            saneBump(st);
            grupo = "extra";
          }
          items.push({
            uid: saneSafeId(item.uid, st),
            alimentoId: saneStr(item.alimentoId, 200, st),
            grupo,
            cantidad,
          });
        }
      }
      out.push({
        id: saneSafeId(comida.id, st),
        nombre:
          typeof comida.nombre === "string"
            ? saneStr(comida.nombre, 60, st)
            : (saneBump(st), "Comida"),
        items,
      });
    }
    return out;
  }
  function sanitizeMiDieta(raw, strict, st) {
    if (!isPlainObject(raw)) return null;
    saneUnknownKeys(raw, ["perfil", "perfiles"], st);
    if (strict && !isPlainObject(raw.perfiles)) return null;
    if (raw.perfiles != null && !isPlainObject(raw.perfiles)) saneBump(st);
    const perfilesRaw = isPlainObject(raw.perfiles) ? raw.perfiles : {};
    let perfil = raw.perfil;
    if (!DIETA_PERFILES.some((p) => p.id === perfil)) {
      if (perfil != null) saneBump(st);
      perfil = "gustavo";
    }
    const perfiles = {};
    for (const p of DIETA_PERFILES) {
      const saved = perfilesRaw[p.id];
      if (saved == null) {
        if (strict) return null;
        perfiles[p.id] = dietaPerfilBase();
        continue;
      }
      if (!isPlainObject(saved)) {
        if (strict) return null;
        saneBump(st);
        perfiles[p.id] = dietaPerfilBase();
        continue;
      }
      saneUnknownKeys(saved, ["actual", "guardadas"], st);
      let actual = null;
      if (saved.actual != null && !isPlainObject(saved.actual)) {
        if (strict) return null;
        saneBump(st);
      } else if (isPlainObject(saved.actual)) {
        saneUnknownKeys(saved.actual, ["nombre", "comidas"], st);
        const comidas = sanitizeDietaComidas(saved.actual.comidas, strict, st);
        if (!comidas && strict) return null;
        if (!comidas) saneBump(st);
        actual = {
          nombre: saneStr(saved.actual.nombre, 80, st),
          comidas: comidas || dietaComidasBase(),
        };
      } else if (strict) {
        return null;
      }
      if (!actual) actual = dietaPerfilBase().actual;
      let guardadas = [];
      if (saved.guardadas != null && !Array.isArray(saved.guardadas)) {
        if (strict) return null;
        saneBump(st);
      } else if (Array.isArray(saved.guardadas)) {
        if (saved.guardadas.length > DATA_MAX_GUARDADAS) saneBump(st);
        for (const g of saved.guardadas.slice(0, DATA_MAX_GUARDADAS)) {
          if (!isPlainObject(g) || typeof g.nombre !== "string") {
            if (strict) return null;
            saneBump(st);
            continue;
          }
          saneUnknownKeys(g, ["id", "nombre", "guardadaEn", "comidas"], st);
          const comidas = sanitizeDietaComidas(g.comidas, strict, st);
          if (!comidas && strict) return null;
          if (!comidas) saneBump(st);
          guardadas.push({
            id: saneSafeId(g.id, st),
            nombre: saneStr(g.nombre, 80, st),
            guardadaEn: saneDateTime(g.guardadaEn, st) || "",
            comidas: comidas || dietaComidasBase(),
          });
        }
      } else if (strict) {
        return null;
      }
      perfiles[p.id] = { actual, guardadas };
    }
    return { perfil, perfiles };
  }
  // Valida una copia entera antes de tocar nada. Devuelve los datos ya
  // saneados o null si la copia no valida (entonces no se sustituye nada).
  // Las secciones que la copia no trae (copias antiguas sin dietas, p. ej.)
  // no vienen en el resultado: se quedan las actuales.
  function validateBackup(data) {
    if (!isPlainObject(data)) return null;
    if (data.app != null && data.app !== "Gus Fitness") return null;
    if (
      data.version != null &&
      (typeof data.version !== "number" || data.version < 1 || data.version > 3)
    ) {
      return null;
    }
    if (!("store" in data)) return null;
    const st = { issues: 0 };
    const store = sanitizeStore(data.store, true, st);
    if (!store) return null;
    const out = { store, exportedAt: saneDateTime(data.exportedAt, st), issues: st.issues };
    // Copia antigua sin notas fijadas: no borra las actuales al restaurar.
    if (!isPlainObject(data.store) || data.store.pinnedNotes === undefined) {
      out.keepPinnedNotes = true;
    }
    // Copia antigua sin bloque Hevy: no borra ejercicios/rutinas propias,
    // medidas, fotos ni ajustes actuales al restaurar.
    if (!isPlainObject(data.store) || data.store.hevy === undefined) {
      out.keepHevy = true;
    }
    const secciones = [
      ["dietPrefs", sanitizeDietPrefs],
      ["bodyWeights", sanitizeBodyWeights],
      ["miDieta", sanitizeMiDieta],
      ["restSecsByEx", sanitizeRestSecsByEx],
    ];
    for (const [key, sanitize] of secciones) {
      if (data[key] === undefined) continue;
      const clean = sanitize(data[key], true, st);
      if (!clean) return null;
      out[key] = clean;
    }
    if (data.restSecs !== undefined) {
      const secs = saneNum(data.restSecs, 5, 600, 0, st);
      if (secs == null) return null;
      out.restSecs = secs;
    }
    out.issues = st.issues;
    return out;
  }
  // Celda CSV: entrecomillada y, si el texto empezaría como fórmula en la
  // hoja de cálculo (=, +, -, @), con una comilla delante para que sea texto.
  function csvCell(cell) {
    if (typeof cell === "number") return `"${cell}"`;
    let s = String(cell ?? "");
    if (/^[\t\r]/.test(s) || /^ *[=+\-@]/.test(s)) s = "'" + s;
    return `"${s.replace(/"/g, '""')}"`;
  }
  // ——— Fin saneado de datos ———

  // ——— Culturismo & Hevy Pro Features ———
  // Helpers for Culturismo & Hevy Pro features
  function calc1RM(weight, reps) {
    const w = Number(weight);
    const r = Number(reps);
    if (!Number.isFinite(w) || !Number.isFinite(r) || w <= 0 || r <= 0) return 0;
    if (r === 1) return Math.round(w * 10) / 10;
    return Math.round(w * (1 + r / 30) * 10) / 10;
  }
  
  // Serie de trabajo: ni calentamiento ni descendente (drop). La serie al
  // fallo sí cuenta. Esta definición la comparten PR, «última vez» y el
  // aviso de subir de peso (la descendente tipo drop nunca cuenta; el
  // back-off, que es serie normal con menos peso, sí forma parte del plan).
  function isWorkingSet(set) {
    return !!set && set.type !== "warmup" && set.type !== "drop";
  }

  // Mejor serie de trabajo: mayor 1RM estimado; empate -> más peso y luego
  // más reps. Con peso 0 (tiempo/peso corporal) el 1RM es 0 y manda reps
  // (segundos/minutos). Sin series de trabajo devuelve null: un
  // calentamiento solo nunca sobrescribe la «última vez».
  function bestWorkingSet(sets) {
    let best = null;
    for (const set of sets || []) {
      if (!isWorkingSet(set) || set.weight == null || set.reps == null) continue;
      if (!best) { best = set; continue; }
      const a = calc1RM(set.weight, set.reps);
      const b = calc1RM(best.weight, best.reps);
      if (a > b || (a === b && (Number(set.weight) > Number(best.weight) ||
          (Number(set.weight) === Number(best.weight) && Number(set.reps) > Number(best.reps))))) {
        best = set;
      }
    }
    return best;
  }

  function isIsoExercise(ex) {
    const name = typeof ex === "string" ? ex : (ex && ex.name) || "";
    return /lateral|p[aá]jaro|curl.*polea|martillo|tr[ií]ceps.*polea|mu[ñn]eca|side laterals|rear delt|hammer curl|pushdown|y-raises|6-ways|front raise|hang and swing/i.test(name);
  }

  // Paso de subida proporcional sin cambiar la filosofía (paso pequeño de
  // disco/máquina): aislados 1,25 kg y resto 2,5 kg como antes, pero en
  // pesos pequeños el paso se recorta para no saltar un 50 % (muñeca a
  // 5 kg -> 5,5 kg, no 7,5 kg). Tramos con incrementos reales de gimnasio:
  // <=5 kg: 0,5 · <=10 kg: 1 · <20 kg: 1,25 · >=20 kg: paso base.
  function progressionStep(ex, weight) {
    const base = isIsoExercise(ex) ? 1.25 : 2.5;
    const w = Number(weight);
    if (!Number.isFinite(w) || w <= 0) return base;
    if (w <= 5) return Math.min(base, 0.5);
    if (w <= 10) return Math.min(base, 1);
    if (w < 20) return Math.min(base, 1.25);
    return base;
  }

  function isCardioExercise(ex) {
    if (!ex) return false;
    return /cardiovascular/i.test(ex.muscle || "") || /cardio/i.test(ex.name || "");
  }
  function isTimeExercise(ex) {
    if (!ex) return false;
    return /\b(seg|min)\b/i.test(ex.targetReps || "") || /plank|plancha/i.test(ex.name || "");
  }
  // Peso opcional (0 válido, no hay que inventarlo): cardio, tiempo
  // (planks/plancha) y peso corporal (seedLast a 0, dead bug, fondos,
  // dominadas). Si se añade carga, se teclea y se guarda igual.
  function isOptionalWeightExercise(ex) {
    if (!ex) return false;
    if (isCardioExercise(ex) || isTimeExercise(ex)) return true;
    if (ex.seedLast && Number(ex.seedLast.weight) === 0) return true;
    return /dead bug|fondos|dominadas/i.test(ex.name || "");
  }

  function normalizeMuscle(raw) {
    if (!raw) return "Otros";
    const s = raw.toLowerCase();
    if (/pecho|pectoral/.test(s)) return "Pecho";
    if (/espalda|dorsal/.test(s)) return "Espalda";
    if (/deltoid|hombro/.test(s)) return "Hombros";
    if (/b[ií]ceps/.test(s)) return "Bíceps";
    if (/tr[ií]ceps/.test(s)) return "Tríceps";
    if (/cu[aá]driceps/.test(s)) return "Cuádriceps";
    if (/isquio|gl[uú]teo|adductor|aductor/.test(s)) return "Isquios / Glúteo";
    if (/abdomin|core|lumbar/.test(s)) return "Core / Abdomen";
    if (/gemelo/.test(s)) return "Gemelos";
    return "Otros";
  }
  
  function findExerciseMuscle(exId) {
    if (typeof routines !== "undefined") {
      for (const r of routines) {
        const found = r.exercises.find((e) => e.id === exId);
        if (found && found.muscle) return normalizeMuscle(found.muscle);
      }
    }
    if (typeof store !== "undefined" && store.hevy) {
      const custom = (store.hevy.customExercises || []).find((e) => e.id === exId);
      if (custom && custom.muscle) return normalizeMuscle(custom.muscle);
    }
    if (typeof store !== "undefined" && store.history) {
      for (const h of store.history) {
        const found = (h.exercises || []).find((e) => e.exerciseId === exId);
        if (found && found.muscle) return normalizeMuscle(found.muscle);
      }
    }
    return "Otros";
  }
  
  function calcPlates(targetWeight, barWeight = 20) {
    const availablePlates = [25, 20, 15, 10, 5, 2.5, 1.25];
    const net = Math.max(0, Number(targetWeight) - Number(barWeight));
    let perSide = Math.round((net / 2) * 100) / 100;
    const result = [];
    let remaining = perSide;
    for (const plate of availablePlates) {
      const count = Math.floor((remaining + 0.001) / plate);
      if (count > 0) {
        result.push({ plate, count });
        remaining = Math.round((remaining - count * plate) * 100) / 100;
      }
    }
    const loadedWeight = Number(barWeight) + result.reduce((acc, p) => acc + p.plate * p.count * 2, 0);
    return {
      targetWeight: Number(targetWeight),
      barWeight: Number(barWeight),
      perSide,
      plates: result,
      loadedWeight: Math.round(loadedWeight * 100) / 100,
      remainder: Math.round(remaining * 100) / 100,
    };
  }
  
  function getProgressionTarget(ex, prev) {
    if (!prev || prev.weight == null || prev.reps == null) {
      return { text: "Establecer marca inicial", short: "Nuevo", isOverload: false };
    }
    const w = Number(prev.weight);
    const r = Number(prev.reps);
    const rMax = ex.repsMax || 10;
    // Fuente única de progresión: esta pastilla nunca propone un peso
    // nuevo. Subir de peso solo lo marca el aviso de las dos semanas
    // (getWeightUpNotice), que en pantalla sustituye a esta pastilla y
    // precarga el peso nuevo. Aquí solo se busca +1 rep o repetir el tope.
    if (r >= rMax) {
      return {
        text: `Repetir ${fmtWeight(w)} kg × ${rMax} reps (subida tras 2 semanas al tope)`,
        short: `🎯 ${fmtWeight(w)}kg × ${rMax}`,
        isOverload: true,
      };
    }
    return {
      text: `Buscar ${fmtWeight(w)} kg × ${r + 1} reps (+1 rep)`,
      short: `🎯 ${fmtWeight(w)}kg × ${r + 1}`,
      isOverload: true,
    };
  }

  // ——— Subir de peso: regla de las dos semanas (pedida por Gus el 2026-12-19) ———
  // Si en un ejercicio lleva dos semanas seguidas (semanas de calendario,
  // lunes a domingo; repetir dentro de la misma semana no cuenta como
  // segunda) con el mismo peso y llegando al tope del rango en todas las
  // series de trabajo, la sesión siguiente marca «Toca subir de peso».
  // No cuentan calentamiento ni la serie descendente (drop). Quedan fuera
  // los ejercicios por tiempo (planks, cardio) y los sin peso registrado.
  function repsTopForSet(ex, idx) {
    const target = String(ex.targetReps || "").trim();
    // Lista por serie tipo «8, 8, 10, 12» (hip thrust de Karla): cada
    // número es el tope de su serie, en orden.
    if (/^\d+(\s*,\s*\d+)+$/.test(target)) {
      const tops = target.split(",").map((n) => Number(n.trim()));
      return tops[Math.min(idx, tops.length - 1)];
    }
    // Bloques tipo «1x8-10 y 2x10-12», «2x8-12 y 1x12-15» o «3x10»:
    // tope por serie expandiendo cada bloque. Series de más sobre el plan
    // usan el tope del último bloque.
    const blocks = [...target.matchAll(/(\d+)\s*x\s*(?:\d+\s*-\s*)?(\d+)/g)];
    if (blocks.length) {
      const tops = [];
      for (const b of blocks) for (let i = 0; i < Number(b[1]); i++) tops.push(Number(b[2]));
      if (tops.length) return tops[Math.min(idx, tops.length - 1)];
    }
    if (idx > 0 && ex.hasBackOff && ex.backOffRepsMax != null) return ex.backOffRepsMax;
    return ex.repsMax;
  }

  function weightUpExcluded(ex) {
    if (!ex || ex.repsMax == null) return true;
    if (/plank|plancha|cardio/i.test(ex.name || "")) return true;
    if (/cardiovascular/i.test(ex.muscle || "")) return true;
    if (/\b(seg|min)\b/i.test(ex.targetReps || "")) return true;
    return false;
  }

  // Comportamiento ante series extra/eliminadas/descendentes (coherente y
  // estricto, como la regla de Gus):
  // - Cuentan solo las series de trabajo previstas (sin calentamiento ni
  //   descendente tipo drop; el back-off normal sí cuenta, con su peso).
  // - Serie eliminada (menos de las previstas): no cumple esa semana.
  // - Serie extra (más de las previstas): se ignoran las que sobran; ni
  //   ayudan ni bloquean. Cuentan las primeras previstas, en orden.
  // - Descendente (drop): ignorada del todo, su peso puede cambiar entre
  //   semanas sin bloquear el aviso.
  // Devuelve el vector de pesos de las series previstas o null.
  function qualifyingWeights(ex, sets) {
    const working = (sets || []).filter(isWorkingSet);
    const plannedDrop = (ex.setTypes || []).filter((t) => t === "drop" || t === "warmup").length;
    const planned = Math.max(1, (ex.sets || 1) - plannedDrop);
    if (working.length < planned) return null;
    const weights = [];
    for (let i = 0; i < planned; i++) {
      const w = Number(working[i].weight);
      const r = Number(working[i].reps);
      const top = repsTopForSet(ex, i);
      if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(r) || top == null || r < top) return null;
      weights.push(Math.round(w * 100) / 100);
    }
    return weights;
  }

  // Recencia del aviso: la segunda semana que cumple tiene que ser de
  // hace como mucho 28 días. Margen para una enfermedad/viaje corto sin
  // perder el aviso, pero un cumplimiento de hace meses ya no refleja la
  // fuerza de hoy y no debe seguir avisando (antes: enero avisaba en
  // diciembre). Pasado ese plazo hay que volver a cumplir dos semanas.
  const WEIGHT_UP_RECENCY_MS = 28 * 24 * 3600 * 1000;

  function getWeightUpNotice(ex, history, now = new Date()) {
    if (weightUpExcluded(ex)) return null;
    const hist = history || (typeof store !== "undefined" ? store.history : []) || [];
    // Sesiones de cada semana (lunes) en la que aparece el ejercicio.
    // Varias sesiones la misma semana: cuenta la más reciente que cumple;
    // una segunda sesión floja (fatiga) no enmascara la buena de esa
    // semana. Si ninguna cumple, esa semana no cumple y corta la racha.
    const byWeek = new Map();
    const sorted = [...hist]
      .filter((h) => h && !h.isCardio && h.exercises && h.finishedAt)
      .sort((a, b) => new Date(b.finishedAt) - new Date(a.finishedAt));
    for (const h of sorted) {
      const match = h.exercises.find((e) => e.exerciseId === ex.id);
      if (!match) continue;
      const monday = startOfWeekMonday(new Date(h.finishedAt));
      const key = localDateKey(monday);
      if (!byWeek.has(key)) byWeek.set(key, { monday, sessions: [] });
      byWeek.get(key).sessions.push({ finishedAt: h.finishedAt, sets: match.sets });
    }
    const weeks = [...byWeek.values()].sort((a, b) => b.monday - a.monday);
    if (weeks.length < 2) return null;
    const [latest, previous] = weeks;
    // Dos semanas seguidas de calendario, sin hueco entre ellas.
    if (Math.round((latest.monday - previous.monday) / 86400000) !== 7) return null;
    const qualifyingOf = (week) => {
      for (const sess of week.sessions) {
        const w = qualifyingWeights(ex, sess.sets);
        if (w) return { weights: w, finishedAt: sess.finishedAt };
      }
      return null;
    };
    const qLatest = qualifyingOf(latest);
    const qPrevious = qualifyingOf(previous);
    if (!qLatest || !qPrevious) return null;
    // Aviso caducado: ver WEIGHT_UP_RECENCY_MS.
    const ageMs = now.getTime() - new Date(qLatest.finishedAt).getTime();
    if (!(ageMs >= 0 && ageMs <= WEIGHT_UP_RECENCY_MS)) return null;
    // Mismo peso serie a serie en ambas semanas (incluido el back-off:
    // si su peso cambia, no es «el mismo peso» y no avisa).
    const wLatest = qLatest.weights;
    const wPrevious = qPrevious.weights;
    if (wLatest.length !== wPrevious.length) return null;
    if (!wLatest.every((w, i) => w === wPrevious[i])) return null;
    const step = progressionStep(ex, wLatest[0]);
    return {
      weight: wLatest[0],
      nextWeight: Math.round((wLatest[0] + step) * 100) / 100,
      step,
      weeks: 2,
    };
  }

  // Precarga de la primera serie (fuente única): último peso usado, y
  // solo se precarga peso nuevo si el aviso de las dos semanas dispara.
  // Ni el RIR ni llegar al tope una semana suben la precarga por su cuenta.
  function initialWeightForExercise(ex, now) {
    const notice = getWeightUpNotice(ex, undefined, now);
    if (notice) return notice.nextWeight;
    const last = typeof getLast === "function" ? getLast(ex.id) : null;
    if (last && last.weight != null) return last.weight;
    // Cardio/tiempo/peso corporal sin marca: 0, sin inventar peso. El
    // resto sin marca queda vacío para teclearlo.
    if (ex.logType && ex.logType !== "peso-reps") return 0;
    if (isOptionalWeightExercise(ex) && (isCardioExercise(ex) || isTimeExercise(ex) ||
        (ex.seedLast && Number(ex.seedLast.weight) === 0))) return 0;
    return null;
  }

  // Datos iniciales de un ejercicio en sesión (al empezar y al sustituir):
  // parámetros del ejercicio (series/tipos, RIR objetivo, notas) y
  // precarga según la fuente única. autoWeight/autoReps marcan lo
  // precargado: lo tecleado a mano pasa a manual y ya no se pisa.
  function buildInitialExerciseData(ex) {
    const last = typeof getLast === "function" ? getLast(ex.id) : null;
    const startWeight = initialWeightForExercise(ex);
    return {
      sets: Array.from({ length: ex.sets || 3 }, (_, i) => ({
        type: (ex.setTypes && ex.setTypes[i]) || "normal",
        weight: i === 0 ? startWeight : null,
        reps: last && last.reps != null ? last.reps : null,
        rir: ex.rir != null ? ex.rir : (last && last.rir != null ? clampRir(last.rir) : null),
        rpe: null,
        done: false,
        autoWeight: true,
        autoReps: true,
        isPR: false,
      })),
      notes: ex.notes || "",
    };
  }
  // ——— Fin subir de peso ———

  // ——— PR: una sola definición en toda la app ———
  // Récord = serie de trabajo (ni calentamiento ni descendente) cuyo 1RM
  // estimado supera estrictamente el mejor 1RM histórico de series de
  // trabajo del ejercicio. Sin histórico previo no hay PR (es la primera
  // marca, no un récord). La misma definición usan la etiqueta 🏆 en
  // sesión, el resumen final y la gráfica. La descendente histórica no
  // bloquea y el calentamiento nunca cuenta.
  function bestHistoric1RM(exId, history, stored) {
    const hist = history || (typeof store !== "undefined" ? store.history : []) || [];
    let best = 0;
    for (const h of hist) {
      if (!h || h.isCardio || !h.exercises) continue;
      const match = h.exercises.find((e) => e.exerciseId === exId);
      if (!match || !match.sets) continue;
      for (const set of match.sets) {
        if (!isWorkingSet(set)) continue;
        const est = calc1RM(set.weight, set.reps);
        if (est > best) best = est;
      }
    }
    // Marca de partida (seedLast) como base si aún no hay historial que
    // la supere; tras entrenar, lastByExercise ya está en el historial.
    const last = stored !== undefined ? stored
      : (typeof store !== "undefined" ? store.lastByExercise[exId] : null);
    if (last && last.weight != null) {
      const est = calc1RM(last.weight, last.reps);
      if (est > best) best = est;
    }
    return best;
  }

  function checkSetPR(exId, weight, reps, opts = {}) {
    const w = Number(weight);
    const r = Number(reps);
    if (!Number.isFinite(w) || !Number.isFinite(r) || w <= 0 || r <= 0) return null;
    if (opts.type && !isWorkingSet({ type: opts.type })) return null;
    if (opts.ex && (isCardioExercise(opts.ex) || isTimeExercise(opts.ex))) return null;
    const est1RM = calc1RM(w, r);
    let baseline = bestHistoric1RM(exId, opts.history, opts.stored);
    // La sesión en curso también cuenta: repetir la misma marca en la
    // serie siguiente no vuelve a batir el récord.
    for (const set of opts.currentSets || []) {
      if (!set || !set.done || !isWorkingSet(set)) continue;
      const est = calc1RM(set.weight, set.reps);
      if (est > baseline) baseline = est;
    }
    if (baseline === 0) return null;
    if (est1RM > baseline) {
      return { isPR: true, type: "1RM", value: est1RM, prev: baseline, label: `1RM: ${est1RM} kg` };
    }
    return null;
  }

  // Recalcula las etiquetas 🏆 de un ejercicio de la sesión en curso, en
  // orden de serie contra el histórico: cada serie que supera todo lo
  // anterior (histórico + series previas de hoy) es PR y sube el listón.
  // Así la etiqueta se limpia sola al desmarcar, bajar peso/reps, pasar a
  // calentamiento/descendente o borrar una serie, y aparece si al editar
  // se supera la marca. Devuelve { prs: [índices], baseline, best }.
  function recalculateExercisePRs(exId, sets, ex) {
    const baseline = bestHistoric1RM(exId);
    let bar = baseline;
    const prs = [];
    (sets || []).forEach((set, idx) => {
      const eligible = set.done && isWorkingSet(set) &&
        !(ex && (isCardioExercise(ex) || isTimeExercise(ex)));
      const est = eligible ? calc1RM(set.weight, set.reps) : 0;
      if (baseline > 0 && est > bar) {
        set.isPR = true;
        bar = est;
        prs.push(idx);
      } else {
        set.isPR = false;
      }
    });
    return { prs, baseline, best: bar };
  }

  function renderSvgLineChart(points, width = 340, height = 160, unit = "kg") {
    if (!points || points.length === 0) {
      return `<div class="empty-state" style="padding:20px"><p>Sin datos suficientes aún</p></div>`;
    }
    let pts = points;
    if (pts.length === 1) {
      pts = [{ ...pts[0], date: "" }, pts[0]];
    }
  
    const padLeft = 36;
    const padRight = 24;
    const padTop = 18;
    const padBottom = 24;
    const chartW = width - padLeft - padRight;
    const chartH = height - padTop - padBottom;
  
    const values = pts.map((p) => p.val);
    const minVal = Math.min(...values);
    const maxVal = Math.max(...values);
    const valRange = maxVal === minVal ? (maxVal || 1) * 0.15 : maxVal - minVal;
    const yMin = Math.max(0, minVal - valRange * 0.15);
    const yMax = maxVal + valRange * 0.15;
    const yRange = yMax - yMin || 1;
  
    const coords = pts.map((p, i) => {
      const x = padLeft + (i / (pts.length - 1)) * chartW;
      const y = padTop + chartH - ((p.val - yMin) / yRange) * chartH;
      return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, ...p };
    });
  
    const lineD = coords.map((c, i) => `${i === 0 ? "M" : "L"} ${c.x} ${c.y}`).join(" ");
    const areaD = `${lineD} L ${coords[coords.length - 1].x} ${padTop + chartH} L ${coords[0].x} ${padTop + chartH} Z`;
  
    const dots = coords
      .map(
        (c) => `
      <circle cx="${c.x}" cy="${c.y}" r="3.5" fill="#007aff" stroke="#18181b" stroke-width="2"/>
      <text x="${c.x}" y="${c.y - 7}" font-size="9" fill="#e4e4e7" text-anchor="middle" font-weight="700">${escapeHtml(c.val)}</text>
    `
      )
      .join("");
  
    return `
      <svg viewBox="0 0 ${width} ${height}" class="chart-svg">
        <defs>
          <linearGradient id="chartGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#007aff" stop-opacity="0.32"/>
            <stop offset="100%" stop-color="#007aff" stop-opacity="0.0"/>
          </linearGradient>
        </defs>
        <line x1="${padLeft}" y1="${padTop + chartH}" x2="${width - padRight}" y2="${padTop + chartH}" stroke="#27272a" stroke-dasharray="3,3"/>
        <path d="${areaD}" fill="url(#chartGrad)"/>
        <path d="${lineD}" fill="none" stroke="#007aff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
        ${dots}
      </svg>
    `;
  }
  
  // Solapamiento según la Pirámide: el trabajo indirecto cuenta media
  // serie para el grupo secundario (empuje -> hombro/tríceps, tirón ->
  // bíceps, sentadilla/prensa -> glúteo/isquios, bisagra -> core).
  function secondaryMuscles(ex, primary) {
    const name = ((ex && ex.name) || "").toLowerCase();
    if (primary === "Pecho" && /press|fondos/.test(name)) return ["Hombros", "Tríceps"];
    if (primary === "Espalda" && /jal[oó]n|dominada|remo|pull/.test(name)) return ["Bíceps"];
    if (primary === "Hombros" && /press/.test(name)) return ["Tríceps"];
    if (primary === "Cuádriceps" && /sentadilla|prensa|b[uú]lgara|zancada|hack|pendulum/.test(name)) return ["Isquios / Glúteo"];
    if (primary === "Isquios / Glúteo" && /peso muerto|rumano|hip thrust|buenos/.test(name)) return ["Core / Abdomen"];
    return [];
  }

  function getWeeklyMuscleVolume(history, routList, now = new Date()) {
    const monday = startOfWeekMonday(now);
    const nextMonday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7);
    const sunday = new Date(nextMonday.getTime() - 1);
    const muscles = ["Pecho","Espalda","Cuádriceps","Isquios / Glúteo","Hombros","Bíceps","Tríceps","Core / Abdomen","Gemelos"];
    const volume = {}; const freqDays = {}; const frequency = {};
    for (const m of muscles) { volume[m] = 0; freqDays[m] = new Set(); }
    const rir = { total: 0, near: 0, mid: 0, far: 0, missing: 0, sum: 0 };
    if (history && history.length > 0) {
      for (const h of history) {
        if (h.isCardio) continue;
        const finished = new Date(h.finishedAt);
        if (!(finished >= monday && finished < nextMonday)) continue;
        const dayKey = localDateKey(finished);
        for (const ex of h.exercises || []) {
          const rawMuscle = ex.muscle || findExerciseMuscle(ex.exerciseId);
          const muscle = normalizeMuscle(rawMuscle);
          if (!muscle || volume[muscle] === undefined) continue;
          const work = (ex.sets || []).filter((st) => st.type !== "warmup");
          if (!work.length) continue;
          volume[muscle] += work.length;
          freqDays[muscle].add(dayKey);
          for (const sec of secondaryMuscles(ex, muscle)) volume[sec] += work.length * 0.5;
          for (const st of work) {
            if (st.rir == null) { rir.missing += 1; continue; }
            const rr = clampRir(st.rir); rir.total += 1; rir.sum += rr;
            if (rr <= 1) rir.near += 1; else if (rr <= 3) rir.mid += 1; else rir.far += 1;
          }
        }
      }
    }
    for (const m of muscles) { volume[m] = Math.round(volume[m] * 10) / 10; frequency[m] = freqDays[m].size; }
    rir.avg = rir.total ? Math.round((rir.sum / rir.total) * 10) / 10 : null;
    rir.nearPct = rir.total ? Math.round((rir.near / rir.total) * 100) : null;
    return { monday, sunday, volume, frequency, rir };
  }

  // Pirámide: adherencia (nivel 1) y fatiga/descarga. Todo derivado del
  // historial ya guardado: no añade datos nuevos que haya que copiar.
  function getPyramidStats(history, plannedPerWeek, now = new Date()) {
    const sessions = (history || []).filter((h) => h && !h.isCardio && h.finishedAt)
      .map((h) => ({ h, date: new Date(h.finishedAt) }))
      .filter((x) => Number.isFinite(x.date.getTime()))
      .sort((a, b) => a.date - b.date);
    const monday = startOfWeekMonday(now);
    const nextMonday = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + 7);
    const doneThisWeek = sessions.filter((x) => x.date >= monday && x.date < nextMonday).length;
    const planned = plannedPerWeek > 0 ? plannedPerWeek : 5;
    const threshold = Math.max(1, Math.ceil(planned * 0.8));
    let streak = 0;
    for (let w = 0; w < 52; w++) {
      const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * w);
      const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
      const n = sessions.filter((x) => x.date >= start && x.date < end).length;
      if (n >= threshold) streak += 1;
      else if (w === 0) continue; // semana en curso: aún puede completarse
      else break;
    }
    // Fatiga: ejercicios con 3+ sesiones cuyo mejor 1RM estimado de la
    // última cae >5 % frente a la media de las dos anteriores.
    const byEx = {};
    for (const { h, date } of sessions) {
      for (const ex of h.exercises || []) {
        let best = 0;
        for (const st of ex.sets || []) {
          if (st.type === "warmup" || st.type === "drop") continue;
          const est = calc1RM(Number(st.weight) || 0, Number(st.reps) || 0);
          if (est > best) best = est;
        }
        if (best > 0) (byEx[ex.exerciseId] = byEx[ex.exerciseId] || []).push({ date, best });
      }
    }
    let declining = 0; let tracked = 0;
    for (const list of Object.values(byEx)) {
      if (list.length < 3) continue;
      tracked += 1;
      const last = list[list.length - 1].best;
      const prevAvg = (list[list.length - 2].best + list[list.length - 3].best) / 2;
      if (prevAvg > 0 && last < prevAvg * 0.95) declining += 1;
    }
    return {
      doneThisWeek, planned, streak, declining, tracked,
      suggestDeload: declining >= 3,
    };
  }

  // ¿Arranca el descanso tras completar esta serie? No tras la última
  // serie del ejercicio, no antes de una descendente (se baja peso sin
  // descanso) y no en mitad de una superserie (tras el primer ejercicio
  // se pasa directo al segundo; el descanso va tras el segundo).
  // Bloque de superserie: ejercicios consecutivos con el mismo grupo
  // (ex.superset) o, en las parejas de Karla, consecutivos que dicen
  // Superserie con descanso simbólico en el primero. Cada bloque lleva
  // letra (A, B, C…) y color de la paleta existente según su orden.
  const SUPERSET_COLORS = ["#8b5cf6", "#007aff", "#34c759", "#ff9f0a", "#ef4444", "#eab308"];
  function supersetBlock(exList, exIdx) {
    const list = exList || [];
    const ex = list[exIdx];
    if (!ex) return null;
    const linked = (a, b) => {
      if (!a || !b) return false;
      if (a.superset && b.superset && a.superset === b.superset) return true;
      return /superserie/i.test(a.name || "") && /superserie/i.test(b.name || "") &&
        a.restSecs != null && Number(a.restSecs) <= 20;
    };
    if (!linked(list[exIdx - 1], ex) && !linked(ex, list[exIdx + 1])) return null;
    let start = exIdx;
    while (start > 0 && linked(list[start - 1], list[start])) start--;
    let end = exIdx;
    while (end < list.length - 1 && linked(list[end], list[end + 1])) end++;
    // Orden del bloque entre todos los bloques de la sesión (para letra/color).
    let order = 0;
    for (let i = 0; i < start; i++) {
      if (!linked(list[i - 1], list[i]) && linked(list[i], list[i + 1])) order++;
    }
    return {
      start, end, order,
      label: String.fromCharCode(65 + (order % 26)),
      color: SUPERSET_COLORS[order % SUPERSET_COLORS.length],
    };
  }
  function isSupersetFirst(exList, exIdx) {
    const block = supersetBlock(exList, exIdx);
    return !!block && exIdx < block.end;
  }
  // Siguiente ejercicio del grupo al marcar una serie: el siguiente del
  // bloque y, al cerrar la ronda, vuelta al primero para su serie
  // siguiente. Devuelve { exId, exIdx, setIdx } o null si no hay salto.
  function nextSupersetTarget(exList, exIdx, exercises, sIdx) {
    const block = supersetBlock(exList, exIdx);
    if (!block) return null;
    const size = block.end - block.start + 1;
    for (let step = 1; step <= size; step++) {
      const idx = block.start + ((exIdx - block.start + step) % size);
      if (idx === exIdx) continue;
      const data = exercises && exercises[exList[idx].id];
      const sets = (data && data.sets) || [];
      let setIdx = sets.findIndex((st, i) => i >= (sIdx || 0) && !st.done);
      if (setIdx < 0) setIdx = sets.findIndex((st) => !st.done);
      if (setIdx >= 0) return { exId: exList[idx].id, exIdx: idx, setIdx };
    }
    return null;
  }
  function shouldStartRest(exList, exIdx, sets, sIdx) {
    if (!sets || sIdx >= sets.length - 1) return false; // última serie
    if (sets[sIdx + 1] && sets[sIdx + 1].type === "drop") return false;
    // En superserie el descanso va solo al cerrar la ronda (tras el
    // último ejercicio del bloque), no entre ejercicios del grupo.
    if (isSupersetFirst(exList, exIdx)) return false;
    return true;
  }

  // ——— Registro Hevy: Anterior tocable, aproximación y entreno libre ———
  // Tocar Anterior copia peso y reps de esa serie previa a la actual y
  // lo marca manual: la precarga ya no lo sobrescribe.
  function copyAnteriorToSet(set, prev) {
    if (!set || !prev || (prev.weight == null && prev.reps == null)) return false;
    if (prev.weight != null) { set.weight = prev.weight; set.autoWeight = false; }
    if (prev.reps != null) { set.reps = prev.reps; set.autoReps = false; }
    return true;
  }
  // Series de aproximación hacia el peso objetivo: barra, 40, 60 y 80 %
  // con reps decrecientes, redondeo a 2,5 kg, sin pasar del objetivo y
  // sin repetir pesos. Con barra 0 (máquina) salen solo los porcentajes.
  function calcWarmupSets(targetWeight, barWeight = 20) {
    const target = Number(targetWeight);
    const bar = Number(barWeight) || 0;
    if (!Number.isFinite(target) || target <= 0) return [];
    const steps = [
      { weight: bar, reps: 10 },
      { weight: target * 0.4, reps: 8 },
      { weight: target * 0.6, reps: 5 },
      { weight: target * 0.8, reps: 3 },
    ];
    const out = [];
    for (const step of steps) {
      let w = Math.round(step.weight / 2.5) * 2.5;
      w = Math.round(w * 100) / 100;
      if (w <= 0 || w >= target) continue;
      if (bar > 0 && w < bar) continue; // por debajo de la barra no se carga
      if (out.length && w <= out[out.length - 1].weight) continue;
      out.push({ type: "warmup", weight: w, reps: step.reps });
    }
    return out;
  }
  // Añade la aproximación como series de calentamiento delante de la
  // primera efectiva, sin borrar ni tocar lo ya escrito y sin duplicar
  // un calentamiento con el mismo peso. Devuelve cuántas añadió.
  function addWarmupSets(sets, targetWeight, barWeight = 20) {
    if (!Array.isArray(sets)) return 0;
    const existing = new Set(
      sets.filter((st) => st.type === "warmup").map((st) => Number(st.weight))
    );
    const fresh = calcWarmupSets(targetWeight, barWeight)
      .filter((st) => !existing.has(st.weight))
      .map((st) => ({ ...st, rir: null, rpe: null, done: false,
        autoWeight: false, autoReps: false, isPR: false }));
    if (!fresh.length) return 0;
    let at = sets.findIndex((st) => st.type !== "warmup");
    if (at < 0) at = sets.length;
    sets.splice(at, 0, ...fresh);
    return fresh.length;
  }
  // Id estable para un ejercicio libre escrito a mano: el mismo nombre
  // siempre da el mismo id, sin mezclarse con los de las rutinas.
  function freeExerciseId(name) {
    const slug = String(name || "")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
      .slice(0, 80);
    return "libre-" + (slug || "ejercicio");
  }
  function makeFreeExercise(name) {
    const clean = String(name || "").trim().slice(0, 200);
    if (!clean) return null;
    return { id: freeExerciseId(clean), name: clean, muscle: "", sets: 3,
      repsMin: 8, repsMax: 12, targetReps: "3x8-12", notes: "" };
  }
  // Añade un ejercicio a la sesión en curso (entreno libre). Los
  // conocidos conservan su id (historial y precarga de siempre); si ya
  // está en la sesión no se duplica ni se pisan sus series.
  function addExerciseToSession(sess, ex) {
    if (!sess || !ex || !ex.id || !ex.name) return false;
    if (!Array.isArray(sess.exerciseList)) sess.exerciseList = [];
    if (sess.exerciseList.some((e) => e.id === ex.id)) return false;
    const copy = { ...ex,
      setTypes: ex.setTypes ? [...ex.setTypes] : ex.setTypes,
      setReps: ex.setReps ? [...ex.setReps] : ex.setReps,
      seedLast: ex.seedLast ? { ...ex.seedLast } : ex.seedLast };
    sess.exerciseList.push(copy);
    if (!sess.exercises) sess.exercises = {};
    sess.exercises[ex.id] = buildInitialExerciseData(copy);
    sess.currentExId = ex.id;
    return true;
  }

  // Límites de cordura al marcar una serie hecha: bloquea lo imposible
  // (0 reps, peso 0 en ejercicio con peso, cifras enormes) y pide
  // confirmación si el peso se desvía mucho del de referencia (un dígito
  // de más: 750 kg, o 120 reps). No bloquea progresiones normales.
  function sanityCheckSet({ weight, reps, refWeight, type, optionalWeight, repsMax }) {
    const w = Number(weight);
    const r = Number(reps);
    if (!Number.isFinite(r) || r <= 0) return { error: "Introduce las reps (más de 0)" };
    if (!Number.isFinite(w) || w < 0 || (w === 0 && !optionalWeight)) {
      return { error: "Introduce un peso mayor que 0" };
    }
    if (w > 500) return { error: `Peso imposible: ${fmtWeight(w)} kg. Revisa el número` };
    if (r > 600) return { error: `Reps imposibles: ${r}. Revisa el número` };
    const ref = Number(refWeight);
    if (Number.isFinite(ref) && ref > 0 && w > 0) {
      const tooHigh = w > Math.max(ref * 1.5, ref + 20);
      // Bajar mucho es normal en calentamiento, descendente y back-off;
      // solo se pregunta en series de trabajo que no sean la descendente.
      const tooLow = type === "normal" || type === "failure" ? w < ref * 0.5 : false;
      if (tooHigh || tooLow) {
        return { confirm: `¿Seguro? ${fmtWeight(w)} kg se aleja mucho de tu referencia (${fmtWeight(ref)} kg).` };
      }
    } else if (w > 300) {
      return { confirm: `¿Seguro? ${fmtWeight(w)} kg es un peso muy alto.` };
    }
    const repsConfirmAt = Math.max(60, (Number(repsMax) || 0) * 3);
    if (r > repsConfirmAt) return { confirm: `¿Seguro? ${r} reps es mucho más de lo habitual.` };
    return { ok: true };
  }

  // Duración de sesión sin contar la noche: la sesión acumula
  // durationBaseMs de tramos anteriores y resumedAt marca el tramo actual.
  // Si se retoma tras una pausa larga (>3 h desde la última actividad,
  // p. ej. al día siguiente), el tramo anterior se cierra en la última
  // actividad registrada y el reloj sigue desde ahora: la noche no cuenta.
  // Pausas normales de gimnasio (<3 h, móvil bloqueado) sí cuentan.
  const SESSION_RESUME_GAP_MS = 3 * 3600 * 1000;
  function sessionDurationMs(sess, now = new Date()) {
    if (!sess || !sess.startedAt) return 0;
    const base = Number(sess.durationBaseMs) || 0;
    const resumed = new Date(sess.resumedAt || sess.startedAt).getTime();
    if (!Number.isFinite(resumed)) return base;
    return base + Math.max(0, now.getTime() - resumed);
  }
  function resumeSessionClock(sess, now = new Date()) {
    if (!sess || !sess.startedAt) return sess;
    const started = new Date(sess.startedAt).getTime();
    if (!sess.resumedAt) {
      // Sesión de formato antiguo: si empezó otro día y no sabemos cuándo
      // se paró, la duración de hoy empieza ahora (no se inventa la noche).
      const sameDay = localDateKey(new Date(started)) === localDateKey(now);
      sess.durationBaseMs = Number(sess.durationBaseMs) || 0;
      sess.resumedAt = sameDay ? sess.startedAt : now.toISOString();
      sess.lastSeenAt = now.toISOString();
      return sess;
    }
    const lastSeen = new Date(sess.lastSeenAt || sess.resumedAt).getTime();
    if (Number.isFinite(lastSeen) && now.getTime() - lastSeen > SESSION_RESUME_GAP_MS) {
      const resumed = new Date(sess.resumedAt).getTime();
      sess.durationBaseMs = (Number(sess.durationBaseMs) || 0) + Math.max(0, lastSeen - resumed);
      sess.resumedAt = now.toISOString();
      // Sin esto, cada tick del reloj volvería a «retomar» y congelaría
      // la duración en la base acumulada.
      sess.lastSeenAt = now.toISOString();
    }
    return sess;
  }

  function calcBwWeeklyStats(bwList, targetDateStr = localDateKey()) {
    const targetDate = parseLocalDate(targetDateStr);
    const monday = startOfWeekMonday(targetDate);
    const sunday = new Date(monday.getTime() + 6 * 24 * 3600 * 1000);
    const prevMonday = new Date(monday.getTime() - 7 * 24 * 3600 * 1000);
    const prevSunday = new Date(sunday.getTime() - 7 * 24 * 3600 * 1000);
  
    const monKey = localDateKey(monday);
    const sunKey = localDateKey(sunday);
    const prevMonKey = localDateKey(prevMonday);
    const prevSunKey = localDateKey(prevSunday);
  
    const thisWeek = bwList.filter((e) => e.date >= monKey && e.date <= sunKey);
    const prevWeek = bwList.filter((e) => e.date >= prevMonKey && e.date <= prevSunKey);
  
    const thisAvg = thisWeek.length > 0 ? thisWeek.reduce((a, b) => a + b.weight, 0) / thisWeek.length : null;
    const prevAvg = prevWeek.length > 0 ? prevWeek.reduce((a, b) => a + b.weight, 0) / prevWeek.length : null;
  
    let delta = null;
    let label = "Sin registros suficientes para comparar";
    let statusClass = "text-muted";
  
    if (thisAvg != null && prevAvg != null) {
      delta = Math.round((thisAvg - prevAvg) * 100) / 100;
      if (delta > 0.4) {
        label = "Superávit alto (posible ganancia grasa; vigilar comida)";
        statusClass = "text-warning";
      } else if (delta >= 0.1) {
        label = "Superávit óptimo para hipertrofia limpia (+0.1 a +0.4 kg/sem)";
        statusClass = "text-success";
      } else if (delta > -0.1) {
        label = "Mantenimiento / Recomposición normocalórica";
        statusClass = "text-accent";
      } else if (delta >= -0.5) {
        label = "Déficit moderado (pérdida de grasa conservando músculo)";
        statusClass = "text-success";
      } else {
        label = "Déficit agresivo (riesgo de pérdida de masa muscular)";
        statusClass = "text-danger";
      }
    } else if (thisAvg != null) {
      label = `${thisWeek.length} registro${thisWeek.length === 1 ? "" : "s"} esta semana (Media: ${fmtBwWeight(thisAvg)} kg)`;
    }
  
    return {
      thisAvg: thisAvg != null ? Math.round(thisAvg * 10) / 10 : null,
      prevAvg: prevAvg != null ? Math.round(prevAvg * 10) / 10 : null,
      delta,
      count: thisWeek.length,
      label,
      statusClass,
    };
  }
  
  let activeModalEl = null;
  function closeModal() {
    if (activeModalEl) {
      activeModalEl.remove();
      activeModalEl = null;
    }
  }
  function openModal(contentHtml, onMount) {
    closeModal();
    const wrap = document.createElement("div");
    wrap.className = "gus-modal-backdrop";
    wrap.innerHTML = `
      <div class="gus-modal-box">
        ${contentHtml}
      </div>
    `;
    wrap.addEventListener("click", (e) => {
      if (e.target === wrap || e.target.closest(".gus-modal-close")) {
        closeModal();
      }
    });
    document.body.appendChild(wrap);
    activeModalEl = wrap;
    if (onMount) onMount(wrap);
  }
  
  function exportBackupJSON() {
    let restSecsByEx = {};
    try {
      restSecsByEx = sanitizeRestSecsByEx(loadRestByExercise(), false) || {};
    } catch (e) {}
    const data = {
      app: "Gus Fitness",
      version: 3,
      exportedAt: new Date().toISOString(),
      store,
      dietPrefs,
      bodyWeights,
      // Las dietas del constructor (Gustavo y Karla) también van en la copia.
      miDieta,
      restSecsByEx,
      restSecs: loadRestPref(),
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gus-fitness-backup-${todayKey()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast("Copia de seguridad descargada ✓");
  }

  // Aplica una copia ya validada por validateBackup. Si algún guardado
  // falla, se vuelve a los datos anteriores (memoria y localStorage).
  function applyBackup(clean) {
    const prev = { store, dietPrefs, bodyWeights, miDieta, bwSelectedDate, bwDraft };
    const keys = [
      STORAGE_KEY,
      DIET_OPTION_KEY,
      DIET_FOOD_KEY,
      BODY_WEIGHT_KEY,
      MI_DIETA_KEY,
      REST_BY_EXERCISE_KEY,
      REST_PREF_KEY,
    ];
    const prevRaw = {};
    for (const k of keys) {
      try {
        prevRaw[k] = localStorage.getItem(k);
      } catch (e) {
        prevRaw[k] = null;
      }
    }
    try {
      if (clean.keepPinnedNotes && store && store.pinnedNotes) {
        clean.store.pinnedNotes = store.pinnedNotes;
      }
      if (clean.keepHevy && store && store.hevy) {
        clean.store.hevy = store.hevy;
      }
      store = clean.store;
      if (clean.dietPrefs) dietPrefs = clean.dietPrefs;
      if (clean.bodyWeights) {
        bodyWeights = clean.bodyWeights;
        bwSelectedDate = null;
        bwDraft = null;
      }
      if (clean.miDieta) miDieta = clean.miDieta;
      if (!saveStore()) throw new Error("No se pudo guardar el historial");
      if (clean.dietPrefs) {
        localStorage.setItem(DIET_OPTION_KEY, JSON.stringify(dietPrefs.options));
        localStorage.setItem(DIET_FOOD_KEY, JSON.stringify(dietPrefs.foods));
      }
      if (clean.bodyWeights && !saveBodyWeights()) {
        throw new Error("No se pudo guardar el peso corporal");
      }
      if (clean.miDieta && !saveMiDieta()) throw new Error("No se pudieron guardar las dietas");
      if (clean.restSecsByEx) {
        localStorage.setItem(REST_BY_EXERCISE_KEY, JSON.stringify(clean.restSecsByEx));
      }
      if (clean.restSecs != null) {
        localStorage.setItem(REST_PREF_KEY, String(clean.restSecs));
      }
      selectedSetByExercise = {};
      return true;
    } catch (err) {
      console.error(err);
      store = prev.store;
      dietPrefs = prev.dietPrefs;
      bodyWeights = prev.bodyWeights;
      miDieta = prev.miDieta;
      bwSelectedDate = prev.bwSelectedDate;
      bwDraft = prev.bwDraft;
      for (const k of keys) {
        try {
          if (prevRaw[k] == null) localStorage.removeItem(k);
          else localStorage.setItem(k, prevRaw[k]);
        } catch (e) {}
      }
      return false;
    }
  }

  function importBackupJSON(file) {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) {
      toast("La copia es demasiado grande; no se ha tocado ningún dato");
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => toast("No se pudo leer el archivo de copia");
    reader.onload = (e) => {
      let data;
      try {
        data = JSON.parse(e.target.result);
      } catch (err) {
        toast("Copia no válida: no se ha tocado ningún dato");
        return;
      }
      // Validar y sanear TODO antes de sustituir nada: si no valida, fuera.
      const clean = validateBackup(data);
      if (!clean) {
        toast("Copia no válida: no se ha tocado ningún dato");
        return;
      }
      const dietasTexto = clean.miDieta
        ? DIETA_PERFILES.map(
            (perfil) => `${perfil.name}: ${clean.miDieta.perfiles[perfil.id].guardadas.length}`
          ).join(", ")
        : "la copia no trae dietas (se quedan las actuales)";
      const pesoTexto = clean.bodyWeights
        ? `${clean.bodyWeights.length} registros`
        : "la copia no trae peso corporal (se queda el actual)";
      const fechaTexto = clean.exportedAt ? fmtDateShort(clean.exportedAt) : "fecha desconocida";
      const confirmado = confirm(
        `¿Restaurar esta copia (${fechaTexto})?\n\n` +
          `Historial: ${clean.store.history.length} sesiones\n` +
          `Dietas guardadas: ${dietasTexto}\n` +
          `Peso corporal: ${pesoTexto}\n\n` +
          "Esto sustituye tus datos actuales."
      );
      if (!confirmado) {
        toast("Restauración cancelada");
        return;
      }
      if (!applyBackup(clean)) {
        toast("No se pudo guardar la copia restaurada; se quedan tus datos anteriores");
        render();
        return;
      }
      toast("Copia restaurada correctamente ✓");
      render();
    };
    reader.readAsText(file);
  }

  // Botones de copia/restaurar/CSV (Hoy; la vista Revisión muerta los reusa).
  function bindBackupButtons(main) {
    const btnExp = $("#btn-export-backup", main);
    if (btnExp) btnExp.onclick = () => exportBackupJSON();
    const inImp = $("#input-import-backup", main);
    if (inImp) {
      inImp.onchange = (e) => {
        const file = e.target.files && e.target.files[0];
        e.target.value = "";
        if (file) importBackupJSON(file);
      };
    }
    const btnCsv = $("#btn-export-csv", main);
    if (btnCsv) btnCsv.onclick = () => exportHistoryCSV();
  }

  // ——— Sincronización: solo el entrenamiento de Gustavo ———
  // Sube al servidor las sesiones terminadas de los programas de Gustavo
  // (Gustavo, Gustavo en Paro y Gustavo 4 días) y su «última vez» por
  // ejercicio, para el reporte semanal. Nada de Karla, nada de dietas,
  // nada de peso corporal y nada de la sesión en curso. El móvil sigue
  // siendo la fuente: todo se guarda al instante en local como siempre y
  // la subida va detrás con retardo; sin red queda pendiente.
  // El código lo genera la app al activar (Gus no inventa ni recuerda
  // ninguna clave), vive en SYNC_KEY y el servidor solo guarda su hash.
  function idsRutinasGustavo(programas) {
    const ids = [];
    for (const pr of programas || []) {
      if (pr.id === "karla") continue;
      for (const id of pr.routineIds || []) ids.push(id);
    }
    return ids;
  }
  function construirDatosSincronizacion(storeData, programas, rutinas) {
    const idsRutinas = new Set(idsRutinasGustavo(programas));
    const idsEjercicios = new Set();
    for (const r of rutinas || []) {
      if (!idsRutinas.has(r.id)) continue;
      for (const ex of r.exercises || []) idsEjercicios.add(ex.id);
    }
    // Solo sesiones con rutina de Gustavo: el cardio genérico no lleva
    // rutina y no se puede atribuir, así que no se sube.
    const history = (storeData.history || [])
      .filter((h) => h && idsRutinas.has(h.routineId))
      .map((h) => JSON.parse(JSON.stringify(h)));
    const lastByExercise = {};
    for (const [exId, ultimo] of Object.entries(storeData.lastByExercise || {})) {
      if (idsEjercicios.has(exId)) {
        lastByExercise[exId] = JSON.parse(JSON.stringify(ultimo));
      }
    }
    return { version: 1, history, lastByExercise };
  }
  function aplicarDescargaGustavo(storeData, datos, programas, rutinas) {
    const idsRutinas = new Set(idsRutinasGustavo(programas));
    const idsEjercicios = new Set();
    for (const r of rutinas || []) {
      if (!idsRutinas.has(r.id)) continue;
      for (const ex of r.exercises || []) idsEjercicios.add(ex.id);
    }
    const descargadas = (datos.history || [])
      .filter((h) => h && idsRutinas.has(h.routineId))
      .map((h) => JSON.parse(JSON.stringify(h)));
    // Lo que no es de Gustavo (Karla, cardio genérico) se queda tal cual.
    const locales = (storeData.history || [])
      .filter((h) => h && !idsRutinas.has(h.routineId))
      .map((h) => JSON.parse(JSON.stringify(h)));
    const history = [...descargadas, ...locales]
      .sort((a, b) => new Date(b.finishedAt) - new Date(a.finishedAt))
      .slice(0, 500);
    const lastByExercise = { ...(storeData.lastByExercise || {}) };
    for (const exId of idsEjercicios) delete lastByExercise[exId];
    for (const [exId, ultimo] of Object.entries(datos.lastByExercise || {})) {
      if (idsEjercicios.has(exId)) {
        lastByExercise[exId] = JSON.parse(JSON.stringify(ultimo));
      }
    }
    return { history, lastByExercise };
  }
  function huellaDatosSincronizacion(datos) {
    return JSON.stringify({
      history: datos.history,
      lastByExercise: datos.lastByExercise,
    });
  }

  let syncState = null; // { codigo, ultimaSubidaEn, huellaSubida, pendiente, ultimoError, entorno }
  let syncTimer = null;
  let syncSubiendo = false;
  let syncFirmaVista = null;
  let syncCodigoVisible = false;

  function loadSyncState() {
    if (syncState) return syncState;
    syncState = {
      codigo: null,
      ultimaSubidaEn: null,
      huellaSubida: null,
      pendiente: false,
      ultimoError: null,
      entorno: null,
    };
    try {
      const raw = localStorage.getItem(SYNC_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          syncState = { ...syncState, ...parsed };
        }
      }
    } catch (e) {
      console.warn("No se pudo cargar el estado de sincronización", e);
    }
    return syncState;
  }

  function saveSyncState() {
    try {
      localStorage.setItem(SYNC_KEY, JSON.stringify(syncState));
      return true;
    } catch (e) {
      console.warn("No se pudo guardar el estado de sincronización", e);
      return false;
    }
  }

  function generarCodigoSync() {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    let binario = "";
    for (const b of bytes) binario += String.fromCharCode(b);
    const base64url = btoa(binario)
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    return "gf1_" + base64url;
  }

  // Firma barata para no recalcular la huella en cada guardado de serie:
  // el historial solo cambia al terminar, deshacer, registrar cardio o
  // restaurar una copia, y todo eso mueve esta firma.
  function firmaBarataSync() {
    const primera = store.history && store.history[0];
    return [
      store.history ? store.history.length : 0,
      primera ? primera.id : "",
      Object.keys(store.lastByExercise || {}).length,
    ].join("|");
  }

  function programarSubidaSync() {
    const estado = loadSyncState();
    if (!estado.codigo || !routines.length) return;
    const firma = firmaBarataSync();
    if (firma === syncFirmaVista && !estado.pendiente) return;
    syncFirmaVista = firma;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = null;
      subirSincronizacion(false);
    }, 4000);
  }

  async function peticionSync(metodo, cuerpo) {
    const estado = loadSyncState();
    const controller =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeout = controller
      ? setTimeout(() => controller.abort(), 15000)
      : null;
    try {
      const respuesta = await fetch(SYNC_URL, {
        method: metodo,
        headers: {
          Authorization: "Bearer " + estado.codigo,
          ...(cuerpo ? { "Content-Type": "application/json" } : {}),
        },
        body: cuerpo ? JSON.stringify(cuerpo) : undefined,
        signal: controller ? controller.signal : undefined,
      });
      let datos = null;
      try {
        datos = await respuesta.json();
      } catch (e) {}
      return { status: respuesta.status, datos };
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }

  async function subirSincronizacion(manual) {
    const estado = loadSyncState();
    if (!estado.codigo || syncSubiendo || !routines.length) return false;
    const datos = construirDatosSincronizacion(store, PROGRAMS, routines);
    const huella = huellaDatosSincronizacion(datos);
    if (!manual && huella === estado.huellaSubida && !estado.pendiente) {
      return true;
    }
    syncSubiendo = true;
    try {
      const { status, datos: respuesta } = await peticionSync("POST", {
        ...datos,
        actualizadoEn: new Date().toISOString(),
      });
      if (status === 200 && respuesta && respuesta.ok) {
        estado.ultimaSubidaEn = respuesta.recibidoEn || new Date().toISOString();
        estado.huellaSubida = huella;
        estado.pendiente = false;
        estado.ultimoError = null;
        estado.entorno = respuesta.entorno || estado.entorno;
        saveSyncState();
        if (manual) toast("Entrenamiento sincronizado ✓");
        return true;
      }
      estado.pendiente = true;
      estado.ultimoError =
        status === 401
          ? "codigo-rechazado"
          : status === 503
            ? "no-configurada"
            : "servidor";
      saveSyncState();
      if (manual) {
        toast(
          status === 401
            ? "El servidor rechaza este código. Pega el código correcto o avisa a Federico."
            : "No se pudo sincronizar ahora; queda pendiente.",
          { error: true }
        );
      }
      return false;
    } catch (e) {
      // Sin red: queda pendiente y se reintenta al abrir o al volver la red.
      estado.pendiente = true;
      estado.ultimoError = "sin-red";
      saveSyncState();
      if (manual) {
        toast("Sin conexión: la subida queda pendiente.", { error: true });
      }
      return false;
    } finally {
      syncSubiendo = false;
      updateSyncCard();
    }
  }

  async function descargarSincronizacion() {
    const estado = loadSyncState();
    if (!estado.codigo) return;
    let respuesta;
    try {
      respuesta = await peticionSync("GET");
    } catch (e) {
      toast("Sin conexión: no se pudo descargar.", { error: true });
      return;
    }
    const datos = respuesta.datos && respuesta.datos.datos;
    if (respuesta.status !== 200 || !datos || !Array.isArray(datos.history)) {
      toast(
        respuesta.status === 404
          ? "Aún no hay datos en el servidor. Sube primero desde tu móvil."
          : "No se pudo descargar la sincronización.",
        { error: true }
      );
      return;
    }
    // Sanear como una copia importada antes de tocar nada.
    const idsGustavo = new Set(idsRutinasGustavo(PROGRAMS));
    const sesiones = [];
    for (const h of datos.history.slice(0, 500)) {
      const limpia = sanitizeHistoryEntry(h, false, { issues: 0 });
      if (limpia && idsGustavo.has(limpia.routineId)) sesiones.push(limpia);
    }
    const ultimos = sanitizeLastByExercise(datos.lastByExercise || {}, false, {
      issues: 0,
    }) || {};
    const actuales = store.history.filter((h) => idsGustavo.has(h.routineId)).length;
    const fecha = datos.recibidoEn || datos.actualizadoEn;
    const confirmado = confirm(
      `¿Descargar tu entrenamiento del servidor?\n\n` +
        `En el servidor: ${sesiones.length} sesiones de Gustavo` +
        (fecha ? ` (última subida: ${fmtDateShort(fecha)})` : "") +
        `\nEn este móvil: ${actuales} sesiones de Gustavo\n\n` +
        "Se sustituyen solo las sesiones de Gustavo. Lo de Karla, las " +
        "dietas, el peso corporal y el entreno en curso no se tocan."
    );
    if (!confirmado) return;
    const aplicado = aplicarDescargaGustavo(
      store,
      { history: sesiones, lastByExercise: ultimos },
      PROGRAMS,
      routines
    );
    const prevHistory = store.history;
    const prevLast = store.lastByExercise;
    store.history = aplicado.history;
    store.lastByExercise = aplicado.lastByExercise;
    // Lo descargado ya está en el servidor: no volver a subirlo.
    estado.huellaSubida = huellaDatosSincronizacion(
      construirDatosSincronizacion(store, PROGRAMS, routines)
    );
    estado.pendiente = false;
    estado.ultimoError = null;
    estado.ultimaSubidaEn = fecha || estado.ultimaSubidaEn;
    if (!saveStore()) {
      store.history = prevHistory;
      store.lastByExercise = prevLast;
      toast("No se pudo guardar lo descargado; se quedan tus datos.", {
        error: true,
      });
      return;
    }
    saveSyncState();
    syncFirmaVista = firmaBarataSync();
    toast("Entrenamiento de Gustavo descargado ✓");
    render();
  }

  function syncEstadoTexto(estado) {
    if (!estado.codigo) {
      return "Sin activar. Al activarla, tu entrenamiento de Gustavo se " +
        "sube solo para el reporte semanal. Nada de Karla ni de dietas.";
    }
    if (estado.ultimoError === "codigo-rechazado") {
      return "⚠️ El servidor rechaza el código de este móvil. Pega el " +
        "código correcto abajo o avisa a Federico.";
    }
    if (estado.pendiente) {
      return "⏳ Subida pendiente" +
        (estado.ultimoError === "sin-red" ? " (sin conexión)" : "") +
        ". Se reintenta sola al abrir la app.";
    }
    if (estado.ultimaSubidaEn) {
      const d = new Date(estado.ultimaSubidaEn);
      const hora = d.toLocaleTimeString("es-ES", {
        hour: "2-digit",
        minute: "2-digit",
      });
      return `✅ Última subida: ${fmtDateShort(estado.ultimaSubidaEn)} a las ${hora}.` +
        (estado.entorno === "preview"
          ? " Ojo: esto es la vista previa; al publicar tendrás que " +
            "activarla otra vez en la app normal y pasarme ese código."
          : "");
    }
    return "Activada. Aún no se ha subido nada.";
  }

  function syncCardHtml() {
    const estado = loadSyncState();
    const activada = !!estado.codigo;
    const mostrarPegar =
      !activada || estado.ultimoError === "codigo-rechazado";
    return `
      <h3 style="font-size:1rem;font-weight:700;margin-bottom:4px">Sincronización</h3>
      <p class="text-muted" style="font-size:0.8rem;margin-bottom:12px">${escapeHtml(syncEstadoTexto(estado))}</p>
      <div class="backup-actions">
        ${activada
          ? `<button type="button" class="btn btn-ghost btn-sm" id="btn-sync-subir">☁️ Subir ahora</button>
             <button type="button" class="btn btn-ghost btn-sm" id="btn-sync-descargar">⬇️ Descargar del servidor</button>
             <button type="button" class="btn btn-ghost btn-sm" id="btn-sync-ver-codigo">${syncCodigoVisible ? "🙈 Ocultar código" : "🔑 Ver código"}</button>`
          : `<button type="button" class="btn btn-primary btn-sm" id="btn-sync-activar">Activar sincronización</button>`}
      </div>
      ${activada && syncCodigoVisible
        ? `<div style="margin-top:12px">
             <input type="text" readonly id="sync-codigo-valor" class="sync-code-input"
               value="${escapeHtml(estado.codigo)}" aria-label="Código de sincronización" />
             <div class="backup-actions" style="margin-top:8px">
               <button type="button" class="btn btn-ghost btn-sm" id="btn-sync-copiar">📋 Copiar código</button>
             </div>
             <p class="text-muted" style="font-size:0.78rem;margin-top:8px">
               Pásame este código solo por el formulario seguro que te abra.
               Con él leo tu entrenamiento para el reporte; no lo compartas
               con nadie más.
             </p>
           </div>`
        : ""}
      ${mostrarPegar
        ? `<div style="margin-top:12px">
             <input type="text" id="sync-codigo-existente" class="sync-code-input"
               placeholder="¿Ya tienes un código de otro móvil? Pégalo aquí"
               autocomplete="off" autocapitalize="none" spellcheck="false"
               aria-label="Código de sincronización existente" />
             <div class="backup-actions" style="margin-top:8px">
               <button type="button" class="btn btn-ghost btn-sm" id="btn-sync-usar-codigo">Usar este código</button>
             </div>
           </div>`
        : ""}
    `;
  }

  function updateSyncCard() {
    const card = document.querySelector("#sync-card");
    if (!card) return;
    card.innerHTML = syncCardHtml();
    bindSyncButtons(card);
  }

  function bindSyncButtons(root) {
    const btnActivar = $("#btn-sync-activar", root);
    if (btnActivar) {
      btnActivar.onclick = async () => {
        const estado = loadSyncState();
        if (!estado.codigo) {
          estado.codigo = generarCodigoSync();
          estado.pendiente = true;
          // Guardar el código antes de subir: si la subida falla, el
          // código no se pierde y la pendiente se reintenta con el mismo.
          if (!saveSyncState()) {
            estado.codigo = null;
            toast("No se pudo guardar el código en el móvil.", { error: true });
            return;
          }
        }
        updateSyncCard();
        await subirSincronizacion(true);
      };
    }
    const btnSubir = $("#btn-sync-subir", root);
    if (btnSubir) btnSubir.onclick = () => subirSincronizacion(true);
    const btnDescargar = $("#btn-sync-descargar", root);
    if (btnDescargar) btnDescargar.onclick = () => descargarSincronizacion();
    const btnVer = $("#btn-sync-ver-codigo", root);
    if (btnVer) {
      btnVer.onclick = () => {
        syncCodigoVisible = !syncCodigoVisible;
        updateSyncCard();
      };
    }
    const btnCopiar = $("#btn-sync-copiar", root);
    if (btnCopiar) {
      btnCopiar.onclick = async () => {
        const input = $("#sync-codigo-valor", root);
        const codigo = loadSyncState().codigo || "";
        try {
          await navigator.clipboard.writeText(codigo);
          toast("Código copiado ✓");
        } catch (e) {
          if (input) {
            input.focus();
            input.select();
          }
          toast("Copia el código seleccionado");
        }
      };
    }
    const btnUsar = $("#btn-sync-usar-codigo", root);
    if (btnUsar) {
      btnUsar.onclick = async () => {
        const input = $("#sync-codigo-existente", root);
        const codigo = input ? input.value.trim() : "";
        if (!/^[A-Za-z0-9_-]{32,128}$/.test(codigo)) {
          toast("Ese código no tiene la forma esperada.", { error: true });
          return;
        }
        const estado = loadSyncState();
        estado.codigo = codigo;
        estado.huellaSubida = null;
        estado.pendiente = true;
        estado.ultimoError = null;
        if (!saveSyncState()) {
          toast("No se pudo guardar el código en el móvil.", { error: true });
          return;
        }
        syncCodigoVisible = false;
        updateSyncCard();
        await subirSincronizacion(true);
      };
    }
  }

  // Al abrir: si quedó una subida pendiente o el historial cambió desde
  // la última subida, reintentar. Y al volver la red, igual.
  function initSync() {
    const estado = loadSyncState();
    syncFirmaVista = firmaBarataSync();
    window.addEventListener("online", () => {
      if (loadSyncState().pendiente) subirSincronizacion(false);
    });
    if (!estado.codigo) return;
    const huella = huellaDatosSincronizacion(
      construirDatosSincronizacion(store, PROGRAMS, routines)
    );
    if (estado.pendiente || huella !== estado.huellaSubida) {
      setTimeout(() => subirSincronizacion(false), 1500);
    }
  }

  function buildHistoryCSV(history) {
    const headers = [
      "Fecha",
      "Hora",
      "Rutina",
      "Ejercicio",
      "Grupo Muscular",
      "Serie",
      "Tipo",
      "Peso (kg)",
      "Reps",
      "RIR",
      "RPE",
      "1RM Estimado (kg)",
      "Notas",
    ];
    const rows = [];
    for (const h of history || []) {
      const d = new Date(h.finishedAt);
      const dateStr = d.toLocaleDateString("es-ES");
      const timeStr = d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
      const routineName = h.routineName || "Entreno";

      if (h.isCardio) {
        rows.push([
          dateStr,
          timeStr,
          "Cardio",
          h.cardioType || "Cardio",
          "Cardiovascular",
          1,
          "cardio",
          "—",
          `${h.durationMinutes || 0} min`,
          "—",
          h.rpe != null ? h.rpe : "—",
          "—",
          `Distancia: ${h.distance != null ? h.distance : "—"} km, FC: ${h.hrAvg != null ? h.hrAvg : "—"} ppm, ${h.notes || ""}`,
        ]);
        continue;
      }

      for (const ex of h.exercises || []) {
        const exName = ex.name || "Ejercicio";
        const muscle = ex.muscle || findExerciseMuscle(ex.exerciseId) || "";
        (ex.sets || []).forEach((set, idx) => {
          const est1RM = set.weight && set.reps ? calc1RM(set.weight, set.reps) : "—";
          rows.push([
            dateStr,
            timeStr,
            routineName,
            exName,
            muscle,
            idx + 1,
            set.type || "normal",
            set.weight != null ? set.weight : "—",
            set.reps != null ? set.reps : "—",
            set.rir != null ? set.rir : "—",
            set.rpe != null ? set.rpe : "—",
            est1RM,
            ex.notes || "",
          ]);
        });
      }
    }

    return (
      "\uFEFF" +
      [headers, ...rows].map((row) => row.map(csvCell).join(";")).join("\n")
    );
  }

  function exportHistoryCSV() {
    if (!store.history || store.history.length === 0) {
      toast("No hay historial para exportar");
      return;
    }
    const blob = new Blob([buildHistoryCSV(store.history)], {
      type: "text/csv;charset=utf-8;",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gus-fitness-entrenos-${todayKey()}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast("Historial CSV descargado ✓");
  }

  function openSetTypePicker(exId, sIdx, main) {
    const sess = store.activeSession;
    if (!sess || !sess.exercises[exId] || !sess.exercises[exId].sets[sIdx]) return;
    const sets = sess.exercises[exId].sets;
    const set = sets[sIdx];
    const current = set.type || "normal";
    const canDelete = sets.length > 1;

    const html = `
      <div class="modal-header">
        <h3>Tipo de Serie #${sIdx + 1}</h3>
        <button type="button" class="gus-modal-close" aria-label="Cerrar">✕</button>
      </div>
      <div class="set-type-options">
        <button type="button" class="set-type-opt ${current === "normal" ? "active" : ""}" data-type="normal">
          <span class="badge-sample">${sIdx + 1}</span>
          <div class="opt-info">
            <strong>Serie Normal (Efectiva)</strong>
            <small>Cuenta para el volumen de hipertrofia</small>
          </div>
        </button>
        <button type="button" class="set-type-opt ${current === "warmup" ? "active" : ""}" data-type="warmup">
          <span class="badge-sample is-warmup">W</span>
          <div class="opt-info">
            <strong>Calentamiento / Aproximación</strong>
            <small>Prepara las articulaciones sin fatiga</small>
          </div>
        </button>
        <button type="button" class="set-type-opt ${current === "drop" ? "active" : ""}" data-type="drop">
          <span class="badge-sample is-drop">D</span>
          <div class="opt-info">
            <strong>Drop-set</strong>
            <small>Descendente sin descanso tras serie principal</small>
          </div>
        </button>
        <button type="button" class="set-type-opt ${current === "failure" ? "active" : ""}" data-type="failure">
          <span class="badge-sample is-failure">F</span>
          <div class="opt-info">
            <strong>Al Fallo (RIR 0 / Rest-Pause)</strong>
            <small>Máximo esfuerzo neuromuscular</small>
          </div>
        </button>
      </div>
      <div class="set-delete-section" style="margin-top:14px;padding-top:12px;border-top:1px solid #27272a">
        <button type="button" class="btn-delete-set" id="btn-delete-set" ${!canDelete ? 'style="opacity:0.55;cursor:not-allowed;"' : ""}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6"/></svg>
          <span>Eliminar Serie #${sIdx + 1}</span>
        </button>
        ${!canDelete ? '<p class="text-muted" style="font-size:0.74rem;text-align:center;margin:6px 0 0 0">Un ejercicio debe tener al menos 1 serie (para quitar el ejercicio completo usa ⋮)</p>' : ""}
      </div>
    `;
    openModal(html, (wrap) => {
      $$(".set-type-opt", wrap).forEach((btn) => {
        btn.onclick = () => {
          set.type = btn.dataset.type;
          const exObj = (sess.exerciseList || []).find((e) => e.id === exId);
          recalculateExercisePRs(exId, sets, exObj);
          saveStore();
          closeModal();
          renderSession(main);
          toast(`Serie #${sIdx + 1}: ${btn.querySelector("strong").textContent}`);
        };
      });

      const delBtn = $("#btn-delete-set", wrap);
      if (delBtn) {
        delBtn.onclick = () => {
          if (!canDelete) {
            toast("Un ejercicio debe tener al menos una serie");
            return;
          }
          if (confirm(`¿Eliminar la Serie #${sIdx + 1}?`)) {
            sets.splice(sIdx, 1);
            const exObj = (sess.exerciseList || []).find((e) => e.id === exId);
            recalculateExercisePRs(exId, sets, exObj);
            saveStore();
            closeModal();
            renderSession(main);
            toast(`Serie #${sIdx + 1} eliminada ✓`);
          }
        };
      }
    });
  }
  
  function openPlateCalculatorModal(initialWeight = 80, onApply = null) {
    let target = parseWeight(initialWeight) || 80;
    let bar = 20;
  
    function renderCalcBox(modalWrap) {
      const calc = calcPlates(target, bar);
      const discsHtml =
        calc.plates.length > 0
          ? calc.plates
              .map(
                (p) => `
            <div class="plate-chip plate-chip-${String(p.plate).replace(".", "_")}">
              <span class="plate-count">${p.count}×</span>
              <span class="plate-val">${p.plate} kg</span>
            </div>
          `
              )
              .join("")
          : `<p class="text-muted" style="font-size:0.85rem">Solo el peso de la barra (${bar} kg)</p>`;
  
      modalWrap.querySelector(".plate-calc-dynamic").innerHTML = `
        <div class="plate-visual-rack">
          <div class="bar-sleeve bar-sleeve-left">
            ${calc.plates
              .map((p) =>
                Array.from(
                  { length: p.count },
                  () => `<div class="disc-slice disc-${String(p.plate).replace(".", "_")}" title="${p.plate}kg"></div>`
                ).join("")
              )
              .join("")}
          </div>
          <div class="bar-collar"></div>
          <div class="bar-shaft"><span class="bar-label">${bar}kg</span></div>
          <div class="bar-collar"></div>
          <div class="bar-sleeve bar-sleeve-right">
            ${calc.plates
              .map((p) =>
                Array.from(
                  { length: p.count },
                  () => `<div class="disc-slice disc-${String(p.plate).replace(".", "_")}" title="${p.plate}kg"></div>`
                ).join("")
              )
              .join("")}
          </div>
        </div>
  
        <div class="plate-summary-stats">
          <div class="plate-stat">
            <span class="lbl">Por cada lado</span>
            <span class="val">${fmtWeight(calc.perSide)} kg</span>
          </div>
          <div class="plate-stat">
            <span class="lbl">Peso cargado</span>
            <span class="val accent">${fmtWeight(calc.loadedWeight)} kg</span>
          </div>
          ${
            calc.remainder > 0
              ? `<div class="plate-stat"><span class="lbl">Resto no cuadrable</span><span class="val text-warning">${calc.remainder} kg</span></div>`
              : ""
          }
        </div>
  
        <p class="section-label" style="margin-top:12px">Discos por lado</p>
        <div class="plates-chips-grid">
          ${discsHtml}
        </div>
      `;
    }
  
    const html = `
      <div class="modal-header">
        <h3>🏋️ Calculadora de Discos</h3>
        <button type="button" class="gus-modal-close" aria-label="Cerrar">✕</button>
      </div>
      <div class="plate-calc-body">
        <div class="plate-target-row">
          <label for="plate-target-input">Peso objetivo:</label>
          <div class="plate-target-wrap">
            <input type="text" inputmode="decimal" id="plate-target-input" value="${target}" />
            <span class="unit">kg</span>
          </div>
        </div>
        <div class="plate-stepper-row">
          <button type="button" class="btn-step" data-delta="-5">-5</button>
          <button type="button" class="btn-step" data-delta="-2.5">-2.5</button>
          <button type="button" class="btn-step" data-delta="+2.5">+2.5</button>
          <button type="button" class="btn-step" data-delta="+5">+5</button>
        </div>
  
        <div class="plate-bars-selector">
          <span class="lbl">Barra:</span>
          <button type="button" class="bar-opt active" data-bar="20">20 kg (Olímpica)</button>
          <button type="button" class="bar-opt" data-bar="15">15 kg (Mujer)</button>
          <button type="button" class="bar-opt" data-bar="10">10 kg (Z / EZ)</button>
          <button type="button" class="bar-opt" data-bar="0">0 kg (Máquina)</button>
        </div>
  
        <div class="plate-calc-dynamic"></div>
  
        ${onApply ? `<button type="button" class="btn btn-primary btn-block mt-12" id="btn-apply-plate-weight">Aplicar ${target} kg a la serie</button>` : ""}
      </div>
    `;
  
    openModal(html, (wrap) => {
      const input = wrap.querySelector("#plate-target-input");
      renderCalcBox(wrap);
  
      input.addEventListener("input", () => {
        const p = parseWeight(input.value);
        if (p != null && p >= 0) {
          target = p;
          renderCalcBox(wrap);
        }
      });
  
      $$(".btn-step", wrap).forEach((btn) => {
        btn.onclick = () => {
          const delta = Number(btn.dataset.delta);
          target = Math.max(0, Math.round((target + delta) * 100) / 100);
          input.value = target;
          renderCalcBox(wrap);
        };
      });
  
      $$(".bar-opt", wrap).forEach((btn) => {
        btn.onclick = () => {
          $$(".bar-opt", wrap).forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          bar = Number(btn.dataset.bar);
          renderCalcBox(wrap);
        };
      });
  
      const applyBtn = wrap.querySelector("#btn-apply-plate-weight");
      if (applyBtn) {
        applyBtn.onclick = () => {
          if (onApply) onApply(target);
          closeModal();
        };
      }
    });
  }
  
  function openProgressionChartModal(exId) {
    const exName = findExerciseName(exId);
    const muscle = findExerciseMuscle(exId);
  
    const points = [];
    let maxWeight = 0;
    let max1RM = 0;
    const sessions = [];
  
    if (store.history) {
      for (const h of store.history) {
        if (h.isCardio || !h.exercises) continue;
        const match = h.exercises.find((e) => e.exerciseId === exId);
        if (!match || !match.sets || match.sets.length === 0) continue;
        let sessionBestW = 0;
        let sessionBest1RM = 0;
        for (const s of match.sets) {
          // Misma definición que el PR: calentamiento y descendente fuera.
          if (!isWorkingSet(s)) continue;
          const w = Number(s.weight) || 0;
          const r = Number(s.reps) || 0;
          if (w > sessionBestW) sessionBestW = w;
          const est = calc1RM(w, r);
          if (est > sessionBest1RM) sessionBest1RM = est;
          if (w > maxWeight) maxWeight = w;
          if (est > max1RM) max1RM = est;
        }
        if (sessionBestW <= 0 && sessionBest1RM <= 0) continue;
        sessions.push({
          date: h.finishedAt,
          sets: match.sets,
          bestW: sessionBestW,
          best1RM: sessionBest1RM,
        });
      }
    }
  
    if (sessions.length === 0 && store.lastByExercise[exId]) {
      const l = store.lastByExercise[exId];
      if (l.weight != null) {
        const w = Number(l.weight);
        const r = Number(l.reps) || 8;
        const est = calc1RM(w, r);
        maxWeight = w;
        max1RM = est;
        sessions.push({
          date: l.date || new Date().toISOString(),
          sets: [{ weight: w, reps: r, rir: l.rir }],
          bestW: w,
          best1RM: est,
        });
      }
    }
  
    sessions.sort((a, b) => new Date(a.date) - new Date(b.date));
    sessions.forEach((s) => {
      points.push({ val: s.bestW, date: fmtDateTiny(s.date) });
    });
  
    const chartSvg =
      points.length > 0
        ? renderSvgLineChart(points, 340, 160, "kg")
        : `<p class="empty-state">Completa más sesiones para ver la gráfica de progreso</p>`;
  
    const sessionsListHtml =
      sessions.length > 0
        ? [...sessions]
            .reverse()
            .slice(0, 10)
            .map(
              (s) => `
          <div class="chart-hist-row">
            <div class="chart-hist-date">${fmtDateShort(s.date)}</div>
            <div class="chart-hist-sets">
              ${s.sets.map((st) => `<span class="set-chip">${fmtWeight(st.weight)}×${escapeHtml(st.reps)}${st.rir != null ? ` @${escapeHtml(st.rir)}` : ""}${st.rpe != null ? ` RPE${escapeHtml(st.rpe)}` : ""}</span>`).join("")}
            </div>
          </div>
        `
            )
            .join("")
        : `<p class="text-muted" style="font-size:0.85rem">Sin historial aún</p>`;
  
    const html = `
      <div class="modal-header">
        <div>
          <h3>${escapeHtml(exName)}</h3>
          <span class="badge-muscle">${escapeHtml(muscle)}</span>
        </div>
        <button type="button" class="gus-modal-close" aria-label="Cerrar">✕</button>
      </div>
      <div class="prog-chart-body">
        <div class="prog-stats-grid">
          <div class="prog-stat-card">
            <span class="label">Récord 1RM</span>
            <span class="val accent">${max1RM > 0 ? max1RM + " kg" : "—"}</span>
          </div>
          <div class="prog-stat-card">
            <span class="label">Peso máximo</span>
            <span class="val">${maxWeight > 0 ? maxWeight + " kg" : "—"}</span>
          </div>
          <div class="prog-stat-card">
            <span class="label">Sesiones</span>
            <span class="val">${sessions.length}</span>
          </div>
        </div>
  
        <div class="prog-svg-wrap">
          <div class="prog-svg-title">Evolución de peso máximo (kg)</div>
          ${chartSvg}
        </div>
  
        <p class="section-label" style="margin-top:16px">Últimas sesiones</p>
        <div class="chart-hist-list">
          ${sessionsListHtml}
        </div>
      </div>
    `;
  
    openModal(html);
  }
  
  function openExerciseOptionsMenu(exId, main) {
    const sess = store.activeSession;
    if (!sess) return;
    const routine = routines.find((r) => r.id === sess.routineId) ||
      { id: sess.routineId, name: sess.routineName, exercises: sess.exerciseList || [] };
    const exList = sess.exerciseList || routine.exercises;
    const exIdx = exList.findIndex((e) => e.id === exId);
    const exObj = exList[exIdx];
    const exName = exObj ? exObj.name : findExerciseName(exId);
  
    const html = `
      <div class="modal-header">
        <div>
          <h3>Opciones de Ejercicio</h3>
          <p class="text-muted" style="font-size:0.85rem">${escapeHtml(exName)}</p>
        </div>
        <button type="button" class="gus-modal-close" aria-label="Cerrar">✕</button>
      </div>
      <div class="menu-options-list">
        <button type="button" class="menu-opt-btn" id="opt-substitute">
          <span class="icon">🔄</span>
          <div class="txt">
            <strong>Sustituir ejercicio</strong>
            <small>Cambiar por otro si la máquina está ocupada</small>
          </div>
        </button>
        ${
          exIdx > 0
            ? `
          <button type="button" class="menu-opt-btn" id="opt-move-up">
            <span class="icon">⬆️</span>
            <div class="txt">
              <strong>Mover arriba</strong>
              <small>Hacer antes en la sesión</small>
            </div>
          </button>`
            : ""
        }
        ${
          exIdx < exList.length - 1
            ? `
          <button type="button" class="menu-opt-btn" id="opt-move-down">
            <span class="icon">⬇️</span>
            <div class="txt">
              <strong>Mover abajo</strong>
              <small>Posponer para más adelante</small>
            </div>
          </button>`
            : ""
        }
        <button type="button" class="menu-opt-btn" id="opt-view-chart">
          <span class="icon">📈</span>
          <div class="txt">
            <strong>Ver historial y gráfica</strong>
            <small>Evolución de cargas y 1RM</small>
          </div>
        </button>
        <button type="button" class="menu-opt-btn" id="opt-calc-plate">
          <span class="icon">🏋️</span>
          <div class="txt">
            <strong>Calculadora de discos</strong>
            <small>Calcular discos por lado de la barra</small>
          </div>
        </button>
        <button type="button" class="menu-opt-btn text-danger" id="opt-remove-ex">
          <span class="icon">🗑️</span>
          <div class="txt">
            <strong>Eliminar de este entreno</strong>
            <small>No realizar este ejercicio hoy</small>
          </div>
        </button>
      </div>
    `;
  
    openModal(html, (wrap) => {
      wrap.querySelector("#opt-substitute").onclick = () => {
        closeModal();
        openSubstituteModal(exId, main);
      };
      const moveUp = wrap.querySelector("#opt-move-up");
      if (moveUp) {
        moveUp.onclick = () => {
          closeModal();
          if (!sess.exerciseList) sess.exerciseList = routine.exercises.map((e) => ({ ...e }));
          const i = sess.exerciseList.findIndex((e) => e.id === exId);
          if (i > 0) {
            const temp = sess.exerciseList[i];
            sess.exerciseList[i] = sess.exerciseList[i - 1];
            sess.exerciseList[i - 1] = temp;
            saveStore();
            renderSession(main);
            toast("Ejercicio movido arriba");
          }
        };
      }
      const moveDown = wrap.querySelector("#opt-move-down");
      if (moveDown) {
        moveDown.onclick = () => {
          closeModal();
          if (!sess.exerciseList) sess.exerciseList = routine.exercises.map((e) => ({ ...e }));
          const i = sess.exerciseList.findIndex((e) => e.id === exId);
          if (i >= 0 && i < sess.exerciseList.length - 1) {
            const temp = sess.exerciseList[i];
            sess.exerciseList[i] = sess.exerciseList[i + 1];
            sess.exerciseList[i + 1] = temp;
            saveStore();
            renderSession(main);
            toast("Ejercicio movido abajo");
          }
        };
      }
      wrap.querySelector("#opt-view-chart").onclick = () => {
        closeModal();
        openProgressionChartModal(exId);
      };
      wrap.querySelector("#opt-calc-plate").onclick = () => {
        closeModal();
        const lastSet = sess.exercises[exId]?.sets?.find((s) => s.weight != null);
        openPlateCalculatorModal(lastSet ? lastSet.weight : 80);
      };
      wrap.querySelector("#opt-remove-ex").onclick = () => {
        if (confirm(`¿Quitar "${exName}" de este entreno?`)) {
          closeModal();
          if (!sess.exerciseList) sess.exerciseList = routine.exercises.map((e) => ({ ...e }));
          sess.exerciseList = sess.exerciseList.filter((e) => e.id !== exId);
          delete sess.exercises[exId];
          delete selectedSetByExercise[exId];
          if (sess.currentExId === exId) {
            sess.currentExId = sess.exerciseList[0] ? sess.exerciseList[0].id : null;
          }
          saveStore();
          renderSession(main);
          toast("Ejercicio eliminado de la sesión");
        }
      };
    });
  }
  
  // Sustitución en la sesión: entra el ejercicio completo (objetivo,
  // descendente/back-off, RIR, descanso, notas, tipos de serie) con datos
  // frescos precargados como al empezar, y salen los datos del antiguo
  // (sin fantasmas en el historial). No se puede sustituir por un
  // ejercicio ya presente en la sesión (sin duplicados compartiendo datos).
  function substituteExerciseInSession(sess, exId, newEx) {
    if (!sess || !newEx || newEx.id === exId) return false;
    const list = sess.exerciseList || [];
    const idx = list.findIndex((x) => x.id === exId);
    if (idx < 0) return false;
    if (list.some((x) => x.id === newEx.id)) return false;
    list[idx] = {
      ...newEx,
      setTypes: newEx.setTypes ? [...newEx.setTypes] : newEx.setTypes,
      setReps: newEx.setReps ? [...newEx.setReps] : newEx.setReps,
      seedLast: newEx.seedLast ? { ...newEx.seedLast } : newEx.seedLast,
    };
    delete sess.exercises[exId];
    sess.exercises[newEx.id] = buildInitialExerciseData(list[idx]);
    if (sess.currentExId === exId) sess.currentExId = newEx.id;
    return true;
  }

  function openSubstituteModal(exId, main) {
    const sess = store.activeSession;
    if (!sess) return;
    const routine = routines.find((r) => r.id === sess.routineId) ||
      { id: sess.routineId, name: sess.routineName, exercises: sess.exerciseList || [] };
    const sessionList = sess.exerciseList || routine.exercises;
    const currentEx = sessionList.find((e) => e.id === exId);
    const currentMuscle = currentEx ? normalizeMuscle(currentEx.muscle) : null;
    const inSession = new Set(sessionList.map((e) => e.id));

    const allExercises = [];
    const seenIds = new Set();
    for (const r of routines) {
      for (const e of r.exercises) {
        // Fuera el actual y los ya presentes en la sesión (duplicados).
        if (!seenIds.has(e.id) && !inSession.has(e.id)) {
          seenIds.add(e.id);
          allExercises.push({ ...e }); // ejercicio completo, no recortado
        }
      }
    }

    allExercises.sort((a, b) => {
      const ma = normalizeMuscle(a.muscle);
      const mb = normalizeMuscle(b.muscle);
      if (ma === currentMuscle && mb !== currentMuscle) return -1;
      if (mb === currentMuscle && ma !== currentMuscle) return 1;
      return a.name.localeCompare(b.name);
    });

    function renderList(query = "", wrap) {
      const q = query.toLowerCase().trim();
      const filtered = allExercises.filter(
        (e) => e.name.toLowerCase().includes(q) || normalizeMuscle(e.muscle).toLowerCase().includes(q)
      );
      const container = wrap.querySelector(".substitute-list");
      if (filtered.length === 0) {
        container.innerHTML = `<p class="empty-state">No se encontraron ejercicios</p>`;
        return;
      }
      container.innerHTML = filtered
        .map(
          (e) => `
        <button type="button" class="substitute-item-btn" data-new-id="${escapeHtml(e.id)}">
          <div class="sub-info">
            <strong>${escapeHtml(e.name)}</strong>
            <span class="badge-muscle ${normalizeMuscle(e.muscle) === currentMuscle ? "match" : ""}">${escapeHtml(normalizeMuscle(e.muscle))}</span>
          </div>
          <span class="chevron">›</span>
        </button>
      `
        )
        .join("");

      $$(".substitute-item-btn", container).forEach((btn) => {
        btn.onclick = () => {
          const newObj = allExercises.find((x) => x.id === btn.dataset.newId);
          if (!newObj) return;
          if (!sess.exerciseList) sess.exerciseList = routine.exercises.map((x) => ({ ...x }));
          if (!substituteExerciseInSession(sess, exId, newObj)) {
            toast("Ese ejercicio ya está en el entreno");
            return;
          }
          delete selectedSetByExercise[exId];
          saveStore();
          closeModal();
          renderSession(main);
          toast(`Sustituido por "${newObj.name}"`);
        };
      });
    }

    const html = `
      <div class="modal-header">
        <div>
          <h3>Sustituir Ejercicio</h3>
          <p class="text-muted" style="font-size:0.85rem">Elige una alternativa para ${escapeHtml(currentEx?.name || "")}</p>
        </div>
        <button type="button" class="gus-modal-close" aria-label="Cerrar">✕</button>
      </div>
      <div class="substitute-body">
        <div class="search-input-wrap">
          <input type="text" id="substitute-search" placeholder="Buscar por nombre o músculo..." />
        </div>
        <div class="substitute-list"></div>
      </div>
    `;

    openModal(html, (wrap) => {
      const input = wrap.querySelector("#substitute-search");
      renderList("", wrap);
      input.addEventListener("input", () => renderList(input.value, wrap));
    });
  }


  // Calculadora de aproximación: peso objetivo (primera serie efectiva
  // o editable) y barra; añade las series como calentamiento sin
  // borrar lo escrito.
  function openWarmupModal(exId, main) {
    const sess = store.activeSession;
    if (!sess || !sess.exercises[exId]) return;
    const sets = sess.exercises[exId].sets;
    const firstWorking = sets.find((st) => st.type !== "warmup" && st.weight != null);
    const prev = getPreviousSetData(exId, 0);
    let target = firstWorking ? Number(firstWorking.weight)
      : prev && prev.weight != null ? Number(prev.weight) : 60;
    let bar = 20;
    const exName = findExerciseName(exId);
    const html = `
      <div class="modal-header">
        <div>
          <h3>🔥 Series de aproximación</h3>
          <p class="text-muted" style="font-size:0.85rem">${escapeHtml(exName)} · no cuentan para volumen ni récords</p>
        </div>
        <button type="button" class="gus-modal-close" aria-label="Cerrar">✕</button>
      </div>
      <div class="plate-calc-body">
        <div class="plate-target-row">
          <label for="warmup-target-input">Peso objetivo:</label>
          <div class="plate-target-wrap">
            <input type="text" inputmode="decimal" id="warmup-target-input" value="${escapeHtml(editableValue("weight", target))}" />
            <span class="unit">kg</span>
          </div>
        </div>
        <div class="plate-bars-selector">
          <span class="lbl">Barra:</span>
          <button type="button" class="bar-opt warmup-bar-opt active" data-bar="20">20 kg</button>
          <button type="button" class="bar-opt warmup-bar-opt" data-bar="15">15 kg</button>
          <button type="button" class="bar-opt warmup-bar-opt" data-bar="10">10 kg</button>
          <button type="button" class="bar-opt warmup-bar-opt" data-bar="0">0 kg (Máquina)</button>
        </div>
        <div class="warmup-preview" id="warmup-preview"></div>
        <button type="button" class="btn btn-primary btn-block mt-12" id="btn-add-warmup">Añadir como calentamiento</button>
      </div>
    `;
    openModal(html, (wrap) => {
      const input = wrap.querySelector("#warmup-target-input");
      const preview = wrap.querySelector("#warmup-preview");
      const addBtn = wrap.querySelector("#btn-add-warmup");
      const renderPreview = () => {
        const list = calcWarmupSets(target, bar);
        preview.innerHTML = list.length
          ? list.map((st) => `<div class="warmup-row"><span class="badge-sample is-warmup">W</span> ${fmtWeight(st.weight)} kg × ${st.reps}</div>`).join("")
          : `<p class="text-muted" style="font-size:0.85rem">Con ese objetivo no hace falta aproximación.</p>`;
        addBtn.disabled = !list.length;
      };
      renderPreview();
      input.addEventListener("input", () => {
        const parsed = parseWeight(input.value);
        if (parsed != null && parsed >= 0) { target = parsed; renderPreview(); }
      });
      $$(".warmup-bar-opt", wrap).forEach((btn) => {
        btn.onclick = () => {
          $$(".warmup-bar-opt", wrap).forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          bar = Number(btn.dataset.bar);
          renderPreview();
        };
      });
      addBtn.onclick = () => {
        const added = addWarmupSets(sets, target, bar);
        sess.currentExId = exId;
        saveStore();
        closeModal();
        renderSession(main);
        toast(added ? `${added} serie${added === 1 ? "" : "s"} de aproximación añadida${added === 1 ? "" : "s"} ✓`
          : "Ya tenías esas series de calentamiento");
      };
    });
  }

  // Añadir ejercicio al entreno libre: buscador de los ejercicios de
  // las rutinas (conservan su id) y de los ya hechos en sesiones
  // libres, o nombre libre con id propio estable.
  function openAddExerciseModal(main) {
    const sess = store.activeSession;
    if (!sess) return;
    const inSession = new Set((sess.exerciseList || []).map((e) => e.id));
    const all = [];
    const seen = new Set();
    for (const r of routines) {
      for (const e of r.exercises) {
        if (!seen.has(e.id) && !inSession.has(e.id)) { seen.add(e.id); all.push({ ...e }); }
      }
    }
    for (const e of (store.hevy && store.hevy.customExercises) || []) {
      if (!seen.has(e.id) && !inSession.has(e.id)) {
        seen.add(e.id);
        all.push({ id: e.id, name: e.name, muscle: e.muscle, logType: e.logType,
          sets: 3, repsMin: 8, repsMax: 12, targetReps: "3x8-12", notes: e.notes || "" });
      }
    }
    for (const h of store.history || []) {
      for (const e of h.exercises || []) {
        if (!seen.has(e.exerciseId) && !inSession.has(e.exerciseId)) {
          seen.add(e.exerciseId);
          all.push({ id: e.exerciseId, name: e.name || e.exerciseId,
            muscle: e.muscle || "", sets: 3, repsMin: 8, repsMax: 12,
            targetReps: "3x8-12", notes: "" });
        }
      }
    }
    all.sort((a, b) => a.name.localeCompare(b.name));
    const html = `
      <div class="modal-header">
        <div>
          <h3>Añadir ejercicio</h3>
          <p class="text-muted" style="font-size:0.85rem">Busca uno conocido o escribe un nombre libre</p>
        </div>
        <button type="button" class="gus-modal-close" aria-label="Cerrar">✕</button>
      </div>
      <div class="substitute-body">
        <div class="search-input-wrap">
          <input type="text" id="add-ex-search" placeholder="Buscar por nombre o músculo..." />
        </div>
        <div class="substitute-list" id="add-ex-list"></div>
      </div>
    `;
    openModal(html, (wrap) => {
      const input = wrap.querySelector("#add-ex-search");
      const container = wrap.querySelector("#add-ex-list");
      const addAndClose = (ex) => {
        if (!addExerciseToSession(sess, ex)) { toast("Ese ejercicio ya está en el entreno"); return; }
        saveStore();
        closeModal();
        renderSession(main);
        const card = document.getElementById(`hevy-ex-${ex.id}`);
        if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
        toast(`${ex.name} añadido ✓`);
      };
      const renderList = (query = "") => {
        const q = query.toLowerCase().trim();
        const filtered = all.filter((e) =>
          e.name.toLowerCase().includes(q) ||
          normalizeMuscle(e.muscle).toLowerCase().includes(q)).slice(0, 60);
        const freeEx = q ? makeFreeExercise(query.trim()) : null;
        const exact = freeEx && all.some((e) => e.name.toLowerCase() === q);
        container.innerHTML =
          filtered.map((e) => `
            <button type="button" class="substitute-item-btn" data-new-id="${escapeHtml(e.id)}">
              <div class="sub-info">
                <strong>${escapeHtml(e.name)}</strong>
                <span class="badge-muscle">${escapeHtml(normalizeMuscle(e.muscle))}</span>
              </div>
              <span class="chevron">›</span>
            </button>`).join("") +
          (freeEx && !exact ? `
            <button type="button" class="substitute-item-btn" id="add-ex-free">
              <div class="sub-info">
                <strong>+ Añadir «${escapeHtml(freeEx.name)}»</strong>
                <span class="badge-muscle">Ejercicio libre</span>
              </div>
              <span class="chevron">›</span>
            </button>` : "") +
          (!filtered.length && !freeEx ? `<p class="empty-state">Escribe un nombre para buscar o crear</p>` : "");
        $$(".substitute-item-btn[data-new-id]", container).forEach((btn) => {
          btn.onclick = () => {
            const obj = all.find((x) => x.id === btn.dataset.newId);
            if (obj) addAndClose(obj);
          };
        });
        const freeBtn = container.querySelector("#add-ex-free");
        if (freeBtn) freeBtn.onclick = () => addAndClose(freeEx);
      };
      renderList("");
      input.addEventListener("input", () => renderList(input.value));
    });
  }

  function openCardioLoggerModal() {
    const activities = [
      { id: "cinta_inclinada", name: "Cinta Inclinada", icon: "🚶‍♂️", kcalPerMin: 8 },
      { id: "escalera", name: "Escalera (Stairmaster)", icon: "🪜", kcalPerMin: 10 },
      { id: "bicicleta", name: "Bicicleta Estática", icon: "🚴", kcalPerMin: 7 },
      { id: "eliptica", name: "Elíptica", icon: "🏃‍♂️", kcalPerMin: 7.5 },
      { id: "remo", name: "Remo", icon: "🚣", kcalPerMin: 9 },
      { id: "caminata", name: "Paseo / Exterior", icon: "🚶", kcalPerMin: 5 },
    ];
  
    let selectedAct = activities[0];
    let duration = 30;
    let rpe = 6;
  
    const html = `
      <div class="modal-header">
        <div>
          <h3>🏃‍♂️ Registrar Sesión de Cardio</h3>
          <p class="text-muted" style="font-size:0.82rem">Cardio para salud cardiovascular y déficit</p>
        </div>
        <button type="button" class="gus-modal-close" aria-label="Cerrar">✕</button>
      </div>
      <div class="cardio-modal-body">
        <label class="form-label">Tipo de actividad:</label>
        <div class="cardio-activities-grid">
          ${activities
            .map(
              (a) => `
            <button type="button" class="cardio-act-btn ${a.id === selectedAct.id ? "active" : ""}" data-id="${a.id}">
              <span class="icon">${a.icon}</span>
              <span class="name">${a.name}</span>
            </button>
          `
            )
            .join("")}
        </div>
  
        <div class="form-group mt-12">
          <label class="form-label" for="cardio-duration">Duración (minutos):</label>
          <div class="stepper-input-wrap">
            <input type="number" id="cardio-duration" value="${duration}" min="1" max="300" />
            <div class="quick-chips">
              <button type="button" class="chip-btn" data-min="15">15m</button>
              <button type="button" class="chip-btn" data-min="20">20m</button>
              <button type="button" class="chip-btn" data-min="30">30m</button>
              <button type="button" class="chip-btn" data-min="45">45m</button>
              <button type="button" class="chip-btn" data-min="60">60m</button>
            </div>
          </div>
        </div>
  
        <div class="form-grid-2 mt-8">
          <div class="form-group">
            <label class="form-label" for="cardio-hr">FC Media (ppm):</label>
            <input type="number" id="cardio-hr" placeholder="Ej. 135" />
          </div>
          <div class="form-group">
            <label class="form-label" for="cardio-dist">Distancia (km):</label>
            <input type="text" inputmode="decimal" id="cardio-dist" placeholder="Ej. 3,5" />
          </div>
        </div>
  
        <div class="form-group mt-8">
          <label class="form-label" for="cardio-rpe">Intensidad / RPE (1 al 10): <strong id="rpe-val">6</strong></label>
          <input type="range" id="cardio-rpe" min="1" max="10" value="6" class="range-slider" />
        </div>
  
        <div class="form-group mt-8">
          <label class="form-label" for="cardio-notes">Notas / Configuración máquina:</label>
          <textarea id="cardio-notes" rows="2" placeholder="Ej. En ayunas, inclinación 12%, velocidad 4.5 km/h..."></textarea>
        </div>
  
        <button type="button" class="btn btn-primary btn-block mt-12" id="btn-save-cardio">
          Guardar Sesión de Cardio
        </button>
      </div>
    `;
  
    openModal(html, (wrap) => {
      const durIn = wrap.querySelector("#cardio-duration");
      const rpeIn = wrap.querySelector("#cardio-rpe");
      const rpeVal = wrap.querySelector("#rpe-val");
  
      rpeIn.addEventListener("input", () => {
        rpeVal.textContent = rpeIn.value;
        rpe = Number(rpeIn.value);
      });
  
      $$(".cardio-act-btn", wrap).forEach((btn) => {
        btn.onclick = () => {
          $$(".cardio-act-btn", wrap).forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          selectedAct = activities.find((a) => a.id === btn.dataset.id) || activities[0];
        };
      });
  
      $$(".chip-btn", wrap).forEach((btn) => {
        btn.onclick = () => {
          duration = Number(btn.dataset.min);
          durIn.value = duration;
        };
      });
  
      wrap.querySelector("#btn-save-cardio").onclick = () => {
        const dur = Number(durIn.value) || 30;
        const hr = Number(wrap.querySelector("#cardio-hr").value) || null;
        const dist = parseWeight(wrap.querySelector("#cardio-dist").value);
        const notes = wrap.querySelector("#cardio-notes").value.trim();
        const calories = Math.round(dur * selectedAct.kcalPerMin);
  
        const cardioEntry = {
          id: "c-" + Date.now(),
          isCardio: true,
          routineName: selectedAct.name,
          cardioType: selectedAct.name,
          durationMinutes: dur,
          calories,
          distance: dist,
          hrAvg: hr,
          rpe,
          notes,
          finishedAt: new Date().toISOString(),
          startedAt: new Date(Date.now() - dur * 60000).toISOString(),
        };
  
        const prevHistory = store.history;
        store.history = [cardioEntry, ...prevHistory].slice(0, 500);
        if (!saveStore()) {
          // Marcha atrás: sin duplicado al reintentar; la ventana sigue abierta.
          store.history = prevHistory;
          return;
        }
        closeModal();
        toast(`Sesión de ${selectedAct.name} (${dur} min) guardada ✓`);
        render();
      };
    });
  }
  

  // ——— State ———
  let dieta = null;
  let alimentos = null; // biblioteca aparte (alimentos.json), no toca la dieta
  let alimentosPromise = null; // carga diferida: no bloquea el primer pintado
  let alimentosLoadFailed = false;
  let calcAlimentoId = null;
  let calcCantidad = 100;
  let calcBusqueda = "";
  let routines = [];
  let store = {
    lastByExercise: {}, // exerciseId -> { weight, reps, rir, date }
    history: [], // completed sessions
    activeSession: null, // in-progress workout (sets: {weight,reps,rir,rpe,done})
    coach: defaultCoach(),
    pinnedNotes: {}, // exerciseId -> nota fijada entre sesiones
    hevy: defaultHevy(), // progreso, biblioteca propia, medidas, fotos, ajustes
  };
  // Diet UI prefs (separate keys): selected option per slot + food index per grupo
  let dietPrefs = {
    options: {}, // slotId -> optionId
    foods: {}, // `${optionId}:${grupoId}` -> index (0 = principal)
  };
  let foodPicker = null; // { slotId, optionId, grupoId } while picker open
  let bodyWeights = []; // [{ date: 'YYYY-MM-DD', weight: number }] sorted ascending
  let bwSelectedDate = null; // YYYY-MM-DD
  let bwDraft = null; // number being edited

  // Navigation
  let tab = "hoy";
  let view = "hoy"; // hoy | entreno | session | exercise | summary | comer | dieta
  let selectedRoutineId = null;
  let selectedProgramId = null; // gustavo | karla | gustavo-en-paro | gustavo-4-dias | null = elegir programa
  let selectedWeekId = null; // semana dentro de Gustavo 4 días (g4-s1..g4-s8) | null = elegir semana
  let selectedExerciseId = null;
  let selectedSetByExercise = {};
  let progressRange = "3m";
  let progressExerciseId = null;
  let progressMeasureField = "cintura";
  let compareExerciseA = null;
  let compareExerciseB = null;
  let comparePhotoA = null;
  let comparePhotoB = null;
  let libraryQuery = "";
  let libraryMuscle = "";
  let editorQuery = "";
  let editingRoutineId = null;

  // ——— Persistence ———
  function loadStore() {
    const empty = { lastByExercise: {}, history: [], activeSession: null, coach: defaultCoach(), pinnedNotes: {}, hevy: defaultHevy() };
    let raw = null;
    try {
      raw = localStorage.getItem(STORAGE_KEY);
    } catch (e) {
      console.warn("No se pudo cargar localStorage", e);
      store = empty;
      return;
    }
    if (!raw) {
      store = empty;
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      console.warn("Datos guardados rotos; se preservan en " + STORAGE_KEY + ".roto", e);
      preserveBrokenRaw(STORAGE_KEY, raw);
      store = empty;
      return;
    }
    const st = { issues: 0 };
    const clean = sanitizeStore(parsed, false, st);
    if (!clean) {
      console.warn("Datos guardados con forma rara; se preservan en " + STORAGE_KEY + ".roto");
      preserveBrokenRaw(STORAGE_KEY, raw);
      store = empty;
      return;
    }
    // Si hubo que descartar/corregir algo, el original queda en la clave
    // .roto antes de que cualquier guardado lo sobrescriba.
    if (st.issues > 0) preserveBrokenRaw(STORAGE_KEY, raw);
    store = clean;
    if (store.activeSession) resumeSessionClock(store.activeSession);
  }

  function saveStore() {
    try {
      if (store && store.activeSession) {
        store.activeSession.lastSeenAt = new Date().toISOString();
      }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
      // El guardado local manda: la subida automática va detrás, con
      // retardo, y un fallo suyo nunca rompe el guardado en el móvil.
      try {
        programarSubidaSync();
      } catch (e) {}
      return true;
    } catch (e) {
      console.warn("No se pudo guardar", e);
      toast(
        "⚠️ No se pudo guardar: almacenamiento lleno. Libera espacio; los cambios aún no están guardados.",
        { error: true }
      );
      return false;
    }
  }

  // El entreno en curso se guarda conforme se escribe/marca; ir para atrás
  // (flecha, cambiar de programa, pestañas, salir de la app) nunca lo borra.
  // Solo se descarta al terminarlo o con el botón Descartar confirmado.
  function persistActiveSession() {
    if (store && store.activeSession) return saveStore();
    return true;
  }

  // Vuelca a la sesión lo que haya en pantalla sin confirmar (campo a medio
  // escribir o vaciado) y guarda. Solo avisa si el guardado falla.
  function flushSessionInputs() {
    const sess = store && store.activeSession;
    if (!sess) return true;
    if (typeof document !== "undefined") {
      document.querySelectorAll(".hevy-table-input").forEach((input) => {
        commitHevyInput(input.dataset.ex, Number(input.dataset.set), input.dataset.field, input.value, { silent: true });
      });
      document.querySelectorAll(".hevy-notes-input").forEach((tx) => {
        if (sess.exercises[tx.dataset.ex]) sess.exercises[tx.dataset.ex].notes = tx.value;
      });
    }
    return saveStore();
  }

  function loadDietPrefs() {
    try {
      const optRaw = localStorage.getItem(DIET_OPTION_KEY);
      const foodRaw = localStorage.getItem(DIET_FOOD_KEY);
      dietPrefs.options = optRaw ? JSON.parse(optRaw) : {};
      dietPrefs.foods = foodRaw ? JSON.parse(foodRaw) : {};
    } catch (e) {
      console.warn("No se pudo cargar preferencias de dieta", e);
      dietPrefs = { options: {}, foods: {} };
    }
  }

  function saveDietOptions() {
    try {
      localStorage.setItem(DIET_OPTION_KEY, JSON.stringify(dietPrefs.options));
      return true;
    } catch (e) {
      console.warn("No se pudo guardar opciones de dieta", e);
      toast("⚠️ No se pudo guardar: almacenamiento lleno.", { error: true });
      return false;
    }
  }

  function saveDietFoods() {
    try {
      localStorage.setItem(DIET_FOOD_KEY, JSON.stringify(dietPrefs.foods));
      return true;
    } catch (e) {
      console.warn("No se pudo guardar alimentos de dieta", e);
      toast("⚠️ No se pudo guardar: almacenamiento lleno.", { error: true });
      return false;
    }
  }

  function loadBodyWeights() {
    let raw = null;
    try {
      raw = localStorage.getItem(BODY_WEIGHT_KEY);
    } catch (e) {
      console.warn("No se pudo cargar peso corporal", e);
      bodyWeights = [];
      return;
    }
    if (!raw) {
      bodyWeights = [];
      return;
    }
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      console.warn("Peso corporal roto; se preserva en " + BODY_WEIGHT_KEY + ".roto", e);
      preserveBrokenRaw(BODY_WEIGHT_KEY, raw);
      bodyWeights = [];
      return;
    }
    const st = { issues: 0 };
    const clean = sanitizeBodyWeights(parsed, false, st);
    if (!clean) {
      preserveBrokenRaw(BODY_WEIGHT_KEY, raw);
      bodyWeights = [];
      return;
    }
    if (st.issues > 0) preserveBrokenRaw(BODY_WEIGHT_KEY, raw);
    bodyWeights = clean;
  }

  function saveBodyWeights() {
    try {
      localStorage.setItem(BODY_WEIGHT_KEY, JSON.stringify(bodyWeights));
    } catch (e) {
      console.warn("No se pudo guardar peso corporal", e);
      toast("⚠️ No se pudo guardar el peso: almacenamiento lleno.", { error: true });
      return false;
    }
    return true;
  }

  function getBwEntry(date) {
    return bodyWeights.find((e) => e.date === date) || null;
  }

  function getLastBwEntry() {
    return bodyWeights.length ? bodyWeights[bodyWeights.length - 1] : null;
  }

  function defaultBwDraft() {
    const last = getLastBwEntry();
    return last ? last.weight : BODY_WEIGHT_DEFAULT;
  }

  function ensureBwState() {
    if (!bwSelectedDate) bwSelectedDate = localDateKey();
    if (bwDraft == null) {
      const existing = getBwEntry(bwSelectedDate);
      bwDraft = existing ? existing.weight : defaultBwDraft();
    }
  }

  function selectBwDate(date) {
    bwSelectedDate = date;
    const existing = getBwEntry(date);
    bwDraft = existing ? existing.weight : defaultBwDraft();
  }

  function isBwSavedForSelected() {
    const existing = getBwEntry(bwSelectedDate);
    if (!existing || bwDraft == null) return false;
    return roundBw(existing.weight) === roundBw(bwDraft);
  }

  function upsertBodyWeight(date, weight) {
    const w = roundBw(weight);
    const idx = bodyWeights.findIndex((e) => e.date === date);
    if (idx >= 0) bodyWeights[idx] = { date, weight: w };
    else bodyWeights.push({ date, weight: w });
    bodyWeights.sort((a, b) => a.date.localeCompare(b.date));
    return saveBodyWeights();
  }

  function fmtBwListDate(dateStr) {
    const d = parseLocalDate(dateStr);
    const dayPart = d
      .toLocaleDateString("es-ES", { day: "numeric", month: "short" })
      .replace(".", "")
      .trim();
    if (dateStr === localDateKey()) return `Hoy, ${dayPart}`;
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    if (dateStr === localDateKey(yesterday)) return `Ayer, ${dayPart}`;
    const weekday = d.toLocaleDateString("es-ES", { weekday: "long" });
    const cap = weekday.charAt(0).toUpperCase() + weekday.slice(1);
    return `${cap}, ${dayPart}`;
  }

  function fmtBwDelta(curr, prev) {
    if (prev == null || prev === undefined) return { text: "", cls: "" };
    const delta = roundBw(curr - prev);
    if (delta === 0) return { text: "0,0 kg", cls: "bw-delta-flat" };
    const sign = delta > 0 ? "+" : "";
    const cls = delta > 0 ? "bw-delta-up" : "bw-delta-down";
    return { text: `${sign}${fmtBwWeight(delta)} kg`, cls };
  }

  function weekDaysFor(dateStr) {
    const start = startOfWeekMonday(parseLocalDate(dateStr));
    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      days.push({
        key: localDateKey(d),
        letter: WEEKDAY_LETTERS[i],
        hasData: !!getBwEntry(localDateKey(d)),
      });
    }
    return days;
  }

  function getSlot(slotId) {
    return (dieta.slots || []).find((s) => s.id === slotId) || null;
  }

  function getSelectedOption(slot) {
    if (!slot || !slot.opciones.length) return null;
    const saved = dietPrefs.options[slot.id];
    const found = slot.opciones.find((o) => o.id === saved);
    return found || slot.opciones[0];
  }

  function setSelectedOption(slotId, optionId) {
    dietPrefs.options[slotId] = optionId;
    saveDietOptions();
  }

  function foodChoiceKey(optionId, grupoId) {
    return optionId + ":" + grupoId;
  }

  function getFoodChoices(grupo, optionId) {
    // Returns array: [principal, ...alternativas]
    return [grupo.principal, ...(grupo.alternativas || [])];
  }

  function getSelectedFoodIndex(optionId, grupo) {
    const key = foodChoiceKey(optionId, grupo.id);
    const idx = dietPrefs.foods[key];
    const choices = getFoodChoices(grupo, optionId);
    if (typeof idx === "number" && idx >= 0 && idx < choices.length) return idx;
    return 0;
  }

  function getSelectedFood(optionId, grupo) {
    const choices = getFoodChoices(grupo, optionId);
    return choices[getSelectedFoodIndex(optionId, grupo)];
  }

  function setSelectedFood(optionId, grupoId, index) {
    dietPrefs.foods[foodChoiceKey(optionId, grupoId)] = index;
    saveDietFoods();
  }

  function sumSelectedKcal() {
    let total = 0;
    for (const slot of dieta.slots || []) {
      const opt = getSelectedOption(slot);
      if (opt) total += opt.kcal || 0;
    }
    return total;
  }

  function seedLastTimes() {
    // Seed última vez from routine seedLast if no history yet for that exercise
    let seededAny = false;
    for (const r of routines) {
      for (const ex of r.exercises) {
        if (ex.seedLast && !store.lastByExercise[ex.id]) {
          seededAny = true;
          store.lastByExercise[ex.id] = {
            weight: ex.seedLast.weight,
            reps: ex.seedLast.reps,
            rir: ex.seedLast.rir != null ? clampRir(ex.seedLast.rir) : null,
            date: null,
            seeded: true,
          };
        }
      }
    }
    if (seededAny) saveStore();
  }

  function getLast(exId) {
    return store.lastByExercise[exId] || null;
  }

  function totalSeries(routine) {
    return routine.exercises.reduce((s, e) => s + e.sets, 0);
  }

  // ——— Toast ———
  let toastTimer = null;
  let toastErrorUntil = 0; // un aviso de error no lo tapa un éxito posterior
  function toast(msg, opts = {}) {
    const now = Date.now();
    if (!opts.error && now < toastErrorUntil) return;
    const duration = opts.durationMs || opts.duration || (opts.error ? 4500 : 2200);
    if (opts.error) toastErrorUntil = now + duration;
    const el = $("#toast");
    el.textContent = msg;
    el.style.pointerEvents = opts.actionLabel ? "auto" : "";
    if (opts.actionLabel && typeof opts.onAction === "function") {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = opts.actionLabel;
      btn.style.cssText = "margin-left:12px;background:none;border:none;color:#7dd3fc;font:inherit;font-weight:800;cursor:pointer;padding:4px 2px";
      btn.onclick = () => {
        clearTimeout(toastTimer);
        el.classList.remove("show");
        el.classList.add("hidden");
        opts.onAction();
      };
      el.appendChild(btn);
    }
    el.classList.remove("hidden");
    requestAnimationFrame(() => el.classList.add("show"));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove("show");
      setTimeout(() => el.classList.add("hidden"), 250);
    }, duration);
  }

  // ——— Rest timer (between sets) ———
  function clampRestSecs(secs) {
    return Math.max(5, Math.min(600, Math.round(Number(secs) || REST_DEFAULT_SECS)));
  }
  function loadRestPref() {
    try {
      const n = parseInt(localStorage.getItem(REST_PREF_KEY), 10);
      if (Number.isFinite(n) && n >= 5 && n <= 600) return n;
    } catch (e) {}
    return REST_DEFAULT_SECS;
  }
  function saveRestPref(secs) {
    const n = clampRestSecs(secs);
    try {
      localStorage.setItem(REST_PREF_KEY, String(n));
    } catch (e) {}
    return n;
  }
  function loadRestByExercise() {
    let raw = null;
    try {
      raw = localStorage.getItem(REST_BY_EXERCISE_KEY);
      if (!raw) return {};
      const obj = JSON.parse(raw);
      if (isPlainObject(obj)) return obj;
      preserveBrokenRaw(REST_BY_EXERCISE_KEY, raw);
      return {};
    } catch (e) {
      if (raw) preserveBrokenRaw(REST_BY_EXERCISE_KEY, raw);
      return {};
    }
  }
  function getRestSecsForExercise(exKey) {
    if (exKey) {
      try {
        const n = parseInt(loadRestByExercise()[exKey], 10);
        if (Number.isFinite(n) && n >= 5 && n <= 600) return n;
      } catch (e) {}
      const inSession = store && store.activeSession && store.activeSession.exerciseList
        ? store.activeSession.exerciseList.find((e) => e.id === exKey)
        : null;
      if (inSession && inSession.restSecs) return clampRestSecs(inSession.restSecs);
      if (typeof routines !== "undefined") {
        for (const r of routines) {
          const ex = (r.exercises || []).find((e) => e.id === exKey);
          if (ex && ex.restSecs) return clampRestSecs(ex.restSecs);
        }
      }
    }
    return loadRestPref();
  }
  function saveRestSecsForExercise(exKey, secs) {
    const n = clampRestSecs(secs);
    if (!exKey) return saveRestPref(n);
    try {
      const map = loadRestByExercise();
      map[exKey] = n;
      localStorage.setItem(REST_BY_EXERCISE_KEY, JSON.stringify(map));
    } catch (e) {}
    return n;
  }


  let restState = {
    active: false,
    paused: false,
    remainingMs: 0,
    endsAt: 0,
    preferredSecs: loadRestPref(),
    exerciseKey: null,
    exerciseName: null,
    readyFlash: false,
    tickId: null,
    readyId: null,
  };

  function fmtRestClock(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return m > 0 ? `${m}:${String(s).padStart(2, "0")}` : String(s);
  }

  function restRemainingMs() {
    if (!restState.active) return 0;
    if (restState.paused) return Math.max(0, restState.remainingMs);
    return Math.max(0, restState.endsAt - Date.now());
  }

  let sharedAudioCtx = null;
  let audioUnlocked = false;

  function getAudioContext() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      if (!sharedAudioCtx || sharedAudioCtx.state === "closed") {
        sharedAudioCtx = new AC();
      }
      if (sharedAudioCtx.state === "suspended") {
        sharedAudioCtx.resume().catch(() => {});
      }
      return sharedAudioCtx;
    } catch (e) {
      return null;
    }
  }

  // --- SCREEN WAKE LOCK (Keeps screen awake during active workout) ---
  let screenWakeLock = null;

  async function requestScreenWakeLock() {
    try {
      if ("wakeLock" in navigator && typeof navigator.wakeLock.request === "function") {
        if (!screenWakeLock) {
          screenWakeLock = await navigator.wakeLock.request("screen");
          screenWakeLock.addEventListener("release", () => {
            screenWakeLock = null;
          });
        }
      }
    } catch (e) {
      // Ignored if denied by browser / low battery
    }
  }

  function releaseScreenWakeLock() {
    try {
      if (screenWakeLock) {
        screenWakeLock.release().catch(() => {});
        screenWakeLock = null;
      }
    } catch (e) {}
  }

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && typeof store !== "undefined" && store && store.activeSession) {
        requestScreenWakeLock();
      }
      if (document.visibilityState === "hidden") flushSessionInputs();
    });
    window.addEventListener("pagehide", () => flushSessionInputs());
  }

  function unlockAudio() {
    try {
      const ctx = getAudioContext();
      if (ctx) {
        if (ctx.state === "suspended") {
          ctx.resume().catch(() => {});
        }
        if (!audioUnlocked) {
          const buffer = ctx.createBuffer(1, 1, 22050);
          const source = ctx.createBufferSource();
          source.buffer = buffer;
          source.connect(ctx.destination);
          source.start(0);
          audioUnlocked = true;
        }
      }
    } catch (e) {}
  }

  // Hook global user interactions early to un-mute audio pipeline on iOS / mobile
  if (typeof window !== "undefined") {
    ["touchstart", "touchend", "pointerdown", "click"].forEach((evt) => {
      window.addEventListener(evt, () => unlockAudio(), { passive: true });
    });
  }

  function triggerRestVibration() {
    if (typeof store !== "undefined" && store && !hevySettingsOf(store).vibration) return;
    try {
      if ("vibrate" in navigator && typeof navigator.vibrate === "function") {
        navigator.vibrate([300, 100, 300, 100, 450]);
      }
    } catch (e) {}
  }

  function playRestSound() {
    if (typeof store !== "undefined" && store && !hevySettingsOf(store).sound) return;
    try {
      const ctx = getAudioContext();
      if (!ctx) return;
      if (ctx.state === "suspended") {
        ctx.resume().catch(() => {});
      }

      // Repique doble melódico de campana (E5 -> A5 -> E6) con presencia y armónicos
      const notes = [
        { freq: 659.25, start: 0.00, dur: 0.13, vol: 0.45 },
        { freq: 880.00, start: 0.14, dur: 0.13, vol: 0.50 },
        { freq: 1318.51, start: 0.28, dur: 0.35, vol: 0.55 },
        { freq: 659.25, start: 0.65, dur: 0.13, vol: 0.45 },
        { freq: 880.00, start: 0.79, dur: 0.13, vol: 0.50 },
        { freq: 1318.51, start: 0.93, dur: 0.45, vol: 0.60 },
      ];

      const t0 = ctx.currentTime;
      notes.forEach((n) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();

        osc.type = "sine";
        osc.frequency.setValueAtTime(n.freq, t0 + n.start);

        const osc2 = ctx.createOscillator();
        const gain2 = ctx.createGain();
        osc2.type = "triangle";
        osc2.frequency.setValueAtTime(n.freq, t0 + n.start);
        gain2.gain.setValueAtTime(n.vol * 0.18, t0 + n.start);

        gain.gain.setValueAtTime(0.0001, t0 + n.start);
        gain.gain.linearRampToValueAtTime(n.vol, t0 + n.start + 0.018);
        gain.gain.exponentialRampToValueAtTime(0.0001, t0 + n.start + n.dur);

        osc.connect(gain);
        osc2.connect(gain2);
        gain2.connect(gain);
        gain.connect(ctx.destination);

        osc.start(t0 + n.start);
        osc2.start(t0 + n.start);
        osc.stop(t0 + n.start + n.dur);
        osc2.stop(t0 + n.start + n.dur);
      });
    } catch (e) {
      console.warn("Rest sound error:", e);
    }
  }

  function sendRestNotification(exName) {
    try {
      if ("Notification" in window && Notification.permission === "granted") {
        const title = "⏱️ ¡Descanso terminado!";
        const body = exName
          ? `Listo para la siguiente serie de ${exName}`
          : "¡Tiempo cumplido! A por la siguiente serie.";
        if (navigator.serviceWorker && navigator.serviceWorker.controller) {
          navigator.serviceWorker.ready.then((reg) => {
            reg.showNotification(title, {
              body,
              icon: "gusfitness-192.png",
              badge: "gusfitness-192.png",
              vibrate: [300, 100, 300, 100, 450],
              tag: "gus-rest-timer",
              renotify: true,
            });
          }).catch(() => {
            new Notification(title, { body, icon: "gusfitness-192.png" });
          });
        } else {
          new Notification(title, { body, icon: "gusfitness-192.png" });
        }
      }
    } catch (e) {}
  }

  function stopRestTicker() {
    if (restState.tickId) {
      clearInterval(restState.tickId);
      restState.tickId = null;
    }
  }

  function restLabelText() {
    const short = restState.exerciseName ? shortExName(restState.exerciseName) : "";
    if (restState.readyFlash) {
      return short ? `Descanso · ${short}` : "Descanso";
    }
    if (restState.paused) {
      return short ? `Descanso · ${short} · pausado` : "Descanso · pausado";
    }
    return short ? `Descanso · ${short}` : "Descanso";
  }

  function updateRestDom() {
    const banner = document.getElementById("rest-banner");
    if (!banner) return;
    const clock = banner.querySelector(".rest-clock");
    const label = banner.querySelector(".rest-label");
    const pauseBtn = banner.querySelector("#btn-rest-pause");
    if (restState.readyFlash) {
      banner.classList.add("is-ready");
      if (clock) clock.textContent = "¡A POR ELLO!";
      if (label) label.textContent = "🔥 ¡DESCANSO TERMINADO!";
      if (pauseBtn) pauseBtn.disabled = true;
      return;
    }
    banner.classList.remove("is-ready");
    const ms = restRemainingMs();
    if (clock) clock.textContent = fmtRestClock(ms);
    if (label) label.textContent = restLabelText();
    if (pauseBtn) {
      pauseBtn.disabled = false;
      pauseBtn.textContent = restState.paused ? "Reanudar" : "Pausa";
    }
    // Highlight active preset
    const secs = restState.preferredSecs;
    banner.querySelectorAll(".rest-preset").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.secs) === secs);
    });
  }

  function completeRestTimer() {
    stopRestTicker();
    restState.active = false;
    restState.paused = false;
    restState.remainingMs = 0;
    restState.endsAt = 0;
    restState.readyFlash = true;

    triggerRestVibration();
    playRestSound();
    sendRestNotification(restState.exerciseName);
    updateRestDom();

    if (restState.readyId) clearTimeout(restState.readyId);
    restState.readyId = setTimeout(() => {
      restState.readyFlash = false;
      restState.readyId = null;
      // Remove banner without blowing away the active form/inputs
      const banner = document.getElementById("rest-banner");
      if (banner) banner.remove();
      const liveScreen = document.querySelector(".hevy-screen") || document.querySelector(".live-screen");
      if (liveScreen) liveScreen.classList.remove("has-rest-timer");
    }, 2800);
  }

  function startRestTicker() {
    stopRestTicker();
    restState.tickId = setInterval(() => {
      if (!restState.active) {
        stopRestTicker();
        return;
      }
      if (restState.paused) {
        updateRestDom();
        return;
      }
      const ms = restRemainingMs();
      if (ms <= 0) {
        completeRestTimer();
        return;
      }
      updateRestDom();
    }, 200);
  }

  function ensureRestBannerDom() {
    let banner = document.getElementById("rest-banner");
    if (!banner && (restState.active || restState.readyFlash)) {
      const container =
        document.querySelector(".hevy-screen") ||
        document.querySelector(".live-screen") ||
        document.querySelector("#main") ||
        document.body;
      if (container) {
        const wrap = document.createElement("div");
        wrap.innerHTML = restBannerHtml();
        banner = wrap.firstElementChild;
        if (banner) {
          container.appendChild(banner);
        }
      }
    }
    if (banner) {
      wireRestBanner(document);
      updateRestDom();
    }
    return banner;
  }

  function startRestTimer(secs, exKey, exName) {
    unlockAudio();
    requestScreenWakeLock();
    if (exKey != null && exKey !== "") {
      restState.exerciseKey = exKey;
      restState.exerciseName = exName || findExerciseName(exKey) || String(exKey);
    }
    const base =
      secs != null
        ? secs
        : getRestSecsForExercise(restState.exerciseKey);
    const n = clampRestSecs(base);
    restState.preferredSecs = n;
    if (restState.readyId) {
      clearTimeout(restState.readyId);
      restState.readyId = null;
    }
    restState.readyFlash = false;
    restState.active = true;
    restState.paused = false;
    restState.remainingMs = n * 1000;
    restState.endsAt = Date.now() + restState.remainingMs;
    startRestTicker();
    ensureRestBannerDom();
  }

  function adjustRestTimer(deltaSecs) {
    if (!restState.active && !restState.readyFlash) return;
    if (restState.readyFlash) return;
    let ms = restRemainingMs() + deltaSecs * 1000;
    ms = Math.max(0, Math.min(600000, ms));
    if (ms <= 0) {
      completeRestTimer();
      return;
    }
    if (restState.paused) {
      restState.remainingMs = ms;
    } else {
      restState.endsAt = Date.now() + ms;
      restState.remainingMs = ms;
    }
    // Persist preferred for this exercise when shaping duration mid-rest
    const newPref = clampRestSecs(restState.preferredSecs + deltaSecs);
    restState.preferredSecs = newPref;
    if (restState.exerciseKey) {
      saveRestSecsForExercise(restState.exerciseKey, newPref);
    } else {
      saveRestPref(newPref);
    }
    updateRestDom();
  }

  function pauseResumeRestTimer() {
    if (!restState.active || restState.readyFlash) return;
    if (restState.paused) {
      restState.paused = false;
      restState.endsAt = Date.now() + restState.remainingMs;
    } else {
      restState.remainingMs = restRemainingMs();
      restState.paused = true;
    }
    updateRestDom();
  }

  function clearRestTimer() {
    stopRestTicker();
    if (restState.readyId) {
      clearTimeout(restState.readyId);
      restState.readyId = null;
    }
    restState.active = false;
    restState.paused = false;
    restState.remainingMs = 0;
    restState.endsAt = 0;
    restState.readyFlash = false;
    restState.exerciseKey = null;
    restState.exerciseName = null;
    const banner = document.getElementById("rest-banner");
    if (banner) banner.remove();
  }

  function skipRestTimer() {
    clearRestTimer();
    const banner = document.getElementById("rest-banner");
    if (banner) banner.remove();
    const liveScreen = document.querySelector(".live-screen");
    if (liveScreen) liveScreen.classList.remove("has-rest-timer");
  }

  function setRestPreferred(secs, restartIfActive, exKey, exName) {
    const key = exKey != null && exKey !== "" ? exKey : restState.exerciseKey;
    if (key) {
      restState.exerciseKey = key;
      restState.exerciseName = exName || restState.exerciseName || findExerciseName(key) || String(key);
    }
    const n = key ? saveRestSecsForExercise(key, secs) : saveRestPref(secs);
    restState.preferredSecs = n;
    if (restartIfActive && (restState.active || restState.readyFlash)) {
      startRestTimer(n, restState.exerciseKey, restState.exerciseName);
      updateRestDom();
    }
    return n;
  }

  function restPresetsHtml(preferredSecs, idPrefix) {
    const presets = REST_PRESETS.map((s) => {
      const active = s === preferredSecs ? " active" : "";
      return `<button type="button" class="rest-preset${active}" data-secs="${s}" data-rest-preset="${idPrefix}">${s}s</button>`;
    }).join("");
    return `${presets}<button type="button" class="rest-preset rest-custom" id="btn-rest-custom-${idPrefix}">Otro…</button>`;
  }

  function restBannerHtml() {
    if (!restState.active && !restState.readyFlash) return "";
    const ms = restState.readyFlash ? 0 : restRemainingMs();
    const clock = restState.readyFlash ? "¡Listo!" : fmtRestClock(ms);
    const label = restLabelText();
    const pauseLabel = restState.paused ? "Reanudar" : "Pausa";
    const presets = restPresetsHtml(restState.preferredSecs, "banner");
    const hintEx = restState.exerciseName
      ? escapeHtml(shortExName(restState.exerciseName))
      : "este ejercicio";
    return `
      <div class="rest-banner${restState.readyFlash ? " is-ready" : ""}" id="rest-banner" role="timer" aria-live="polite">
        <div class="rest-banner-top">
          <span class="rest-label">${escapeHtml(label)}</span>
          <div style="display:flex;align-items:center;gap:6px">
            <button type="button" class="rest-sound-test-btn" id="btn-rest-sound-test" title="Probar sonido y vibración">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>
              <span>Probar</span>
            </button>
            <button type="button" class="rest-skip" id="btn-rest-skip">Saltar</button>
          </div>
        </div>
        <div class="rest-clock">${clock}</div>
        <div class="rest-controls">
          <button type="button" class="rest-adj" id="btn-rest-minus">−15 s</button>
          <button type="button" class="rest-pause" id="btn-rest-pause"${restState.readyFlash ? " disabled" : ""}>${pauseLabel}</button>
          <button type="button" class="rest-adj" id="btn-rest-plus">+15 s</button>
        </div>
        <div class="rest-presets" id="rest-presets">${presets}</div>
        <div class="rest-hint">Se guarda para ${hintEx}</div>
      </div>`;
  }

  function promptRestSecs(current) {
    const raw = prompt("Descanso (segundos):", String(current));
    if (raw == null) return null;
    const n = parseInt(String(raw).trim(), 10);
    if (!Number.isFinite(n) || n < 5 || n > 600) {
      toast("Usa entre 5 y 600 s");
      return null;
    }
    return n;
  }

  function wireRestBanner(root) {
    const banner = root.querySelector("#rest-banner");
    if (!banner) return;
    const skip = banner.querySelector("#btn-rest-skip");
    if (skip) skip.onclick = () => skipRestTimer();
    const soundTest = banner.querySelector("#btn-rest-sound-test");
    if (soundTest) {
      soundTest.onclick = (e) => {
        e.stopPropagation();
        unlockAudio();
        playRestSound();
        triggerRestVibration();
        toast("🔊 Sonido y vibración probados ✓");
      };
    }
    const minus = banner.querySelector("#btn-rest-minus");
    if (minus) minus.onclick = () => adjustRestTimer(-15);
    const plus = banner.querySelector("#btn-rest-plus");
    if (plus) plus.onclick = () => adjustRestTimer(15);
    const pause = banner.querySelector("#btn-rest-pause");
    if (pause) pause.onclick = () => pauseResumeRestTimer();
    banner.querySelectorAll('.rest-preset[data-secs][data-rest-preset="banner"]').forEach((btn) => {
      btn.onclick = () => {
        const secs = Number(btn.dataset.secs);
        setRestPreferred(secs, true);
        updateRestDom();
        // Keep chip in sync if visible
        if (view === "session" || view === "exercise") render();
      };
    });
    const custom = banner.querySelector("#btn-rest-custom-banner");
    if (custom) {
      custom.onclick = () => {
        const n = promptRestSecs(restState.preferredSecs);
        if (n == null) return;
        setRestPreferred(n, true);
        updateRestDom();
        if (view === "session" || view === "exercise") render();
      };
    }
    updateRestDom();
  }

  // ——— Session helpers ———
  // Al retomar, volver al ejercicio donde iba (scroll una sola vez).
  let scrollToCurrentOnRender = false;

  function startSession(routineId) {
    const routine = routines.find((r) => r.id === routineId);
    if (!routine) return;

    if (store.activeSession && store.activeSession.routineId !== routineId) {
      if (!confirm("Ya hay un entreno en curso. ¿Descartarlo y empezar este?")) {
        return;
      }
    }

    if (store.activeSession && store.activeSession.routineId === routineId) {
      ensureSessionStartedAt(store.activeSession);
      resumeSessionClock(store.activeSession);
      saveStore();
      selectedRoutineId = routineId;
      selectProgramForRoutine(routineId);
      selectedExerciseId =
        store.activeSession.currentExId ||
        (routines.find((r) => r.id === routineId) || {}).exercises?.[0]?.id ||
        null;
      scrollToCurrentOnRender = true;
      view = "session";
      render();
      return;
    }

    const exercises = {};
    for (const ex of routine.exercises) {
      // Precarga fuente única: último peso; peso nuevo solo si el aviso
      // de las dos semanas dispara (ver initialWeightForExercise).
      exercises[ex.id] = buildInitialExerciseData(ex);
    }

    const nowIso = new Date().toISOString();
    store.activeSession = {
      routineId,
      routineName: routine.name,
      startedAt: nowIso,
      resumedAt: nowIso,
      durationBaseMs: 0,
      lastSeenAt: nowIso,
      exercises,
      exerciseList: routine.exercises.map((e) => ({ ...e })),
      currentExId: routine.exercises[0] ? routine.exercises[0].id : null,
      notes: "",
    };
    saveStore();
    selectedRoutineId = routineId;
    selectProgramForRoutine(routineId);
    selectedExerciseId = store.activeSession.currentExId;
    requestScreenWakeLock();
    view = "session";
    render();
  }

  // Entreno libre: sin rutina, ejercicios sobre la marcha. Se guarda
  // como cualquier sesión (reanudar al salir/volver atrás) y al
  // terminar va al historial como sesión libre.
  function startFreeSession() {
    if (store.activeSession && !store.activeSession.isFree) {
      if (!confirm("Ya hay un entreno en curso. ¿Descartarlo y empezar uno libre?")) return;
      store.activeSession = null;
    }
    if (!store.activeSession) {
      const nowIso = new Date().toISOString();
      store.activeSession = {
        routineId: "libre",
        routineName: "Entreno libre",
        isFree: true,
        startedAt: nowIso,
        resumedAt: nowIso,
        durationBaseMs: 0,
        lastSeenAt: nowIso,
        exercises: {},
        exerciseList: [],
        currentExId: null,
        notes: "",
      };
      if (!saveStore()) { store.activeSession = null; return; }
    } else {
      ensureSessionStartedAt(store.activeSession);
      resumeSessionClock(store.activeSession);
      saveStore();
    }
    selectedRoutineId = "libre";
    selectedProgramId = null;
    selectedWeekId = null;
    selectedExerciseId = store.activeSession.currentExId || null;
    scrollToCurrentOnRender = true;
    requestScreenWakeLock();
    view = "session";
    tab = "entreno";
    render();
    if (!(store.activeSession.exerciseList || []).length) {
      openAddExerciseModal(document.querySelector("#main"));
    }
  }

  function ensureSessionStartedAt(sess) {
    if (!sess) return;
    if (!sess.startedAt) {
      sess.startedAt = new Date().toISOString();
      saveStore();
    }
  }

  function sessionExerciseObj(sess, exId) {
    const list = (sess && sess.exerciseList) || [];
    return list.find((e) => e.id === exId) ||
      (findExercise(exId) ? findExercise(exId).exercise : null);
  }

  /** Stats for post-workout summary. PR con la definición única. */
  function computeSessionSummary(sess) {
    const routine = routines.find((r) => r.id === sess.routineId) ||
      { id: sess.routineId, name: sess.routineName, exercises: sess.exerciseList || [] };
    const prog = sessionProgress(sess, routine);
    ensureSessionStartedAt(sess);
    const endedAt = new Date();
    const durationMs = sessionDurationMs(sess, endedAt);

    let volume = 0;
    let exercisesTouched = 0;
    let rirSum = 0;
    let rirCount = 0;
    let rpeSum = 0;
    let rpeCount = 0;
    const prs = [];

    const allowedIds = sess.exerciseList ? new Set(sess.exerciseList.map((e) => e.id)) : null;
    for (const [exId, data] of Object.entries(sess.exercises || {})) {
      if (allowedIds && !allowedIds.has(exId)) continue;
      const completed = (data.sets || []).filter(
        (set) => set.done && set.weight != null && set.reps != null && set.type !== "warmup"
      );
      if (completed.length === 0) continue;
      exercisesTouched += 1;
      for (const set of completed) {
        const w = Number(set.weight);
        const r = Number(set.reps);
        if (Number.isFinite(w) && Number.isFinite(r)) volume += w * r;
        if (set.rir != null) {
          const rr = clampRir(set.rir);
          if (rr != null) {
            rirSum += rr;
            rirCount += 1;
          }
        }
        if (set.rpe != null) {
          const rp = clampRpe(set.rpe);
          if (rp != null) {
            rpeSum += rp;
            rpeCount += 1;
          }
        }
      }
      const exObj = sessionExerciseObj(sess, exId);
      const recalc = recalculateExercisePRs(exId, data.sets, exObj);
      if (recalc.prs.length > 0) {
        prs.push({
          exerciseId: exId,
          name: exObj ? exObj.name : findExerciseName(exId),
          prev: recalc.baseline,
          next: recalc.best,
        });
      }
    }

    return {
      routineName: sess.routineName || (routine && routine.name) || "Entreno",
      startedAt: sess.startedAt,
      endedAt: endedAt.toISOString(),
      durationMs,
      setsDone: prog.done,
      setsTotal: prog.total,
      volume,
      exercisesTouched,
      avgRir: rirCount ? rirSum / rirCount : null,
      rirCount,
      avgRpe: rpeCount ? rpeSum / rpeCount : null,
      rpeCount,
      prs,
      hasLogged: exercisesTouched > 0,
    };
  }

  /** Terminar / all-done → show summary (do not save yet). */
  function requestFinishSession() {
    const sess = store.activeSession;
    if (!sess) return;
    ensureSessionStartedAt(sess);
    const summary = computeSessionSummary(sess);
    if (!summary.hasLogged) {
      toast("Completa al menos una serie");
      return;
    }
    stopLiveDurationTimer();
    clearRestTimer();
    view = "summary";
    render();
  }

  // Deshacer un «Listo» accidental: foto de la sesión y de la «última vez»
  // anterior, en memoria, ofrecida en el toast unos segundos. Deshacer
  // quita la entrada del historial, restaura la última vez y reabre la
  // sesión tal cual estaba. Si ya hay otro entreno en curso no se pisa.
  let lastFinishedUndo = null;
  function undoFinishSession() {
    const undo = lastFinishedUndo;
    if (!undo) return;
    if (store.activeSession) {
      toast("Ya hay un entreno en curso; no se deshace el anterior");
      return;
    }
    store.history = store.history.filter((h) => h.id !== undo.historyId);
    for (const [exId, prev] of Object.entries(undo.prevLast)) {
      if (prev == null) delete store.lastByExercise[exId];
      else store.lastByExercise[exId] = prev;
    }
    store.activeSession = undo.session;
    resumeSessionClock(store.activeSession);
    lastFinishedUndo = null;
    if (!saveStore()) {
      toast("No se pudo deshacer. Libera espacio e intenta de nuevo.");
      return;
    }
    selectedRoutineId = store.activeSession.routineId;
    selectProgramForRoutine(store.activeSession.routineId);
    selectedExerciseId = store.activeSession.currentExId || null;
    scrollToCurrentOnRender = true;
    view = "session";
    tab = "entreno";
    render();
    toast("Entreno recuperado ✓");
  }

  /** Listo / Cerrar on summary → persist session and leave live mode. */
  function finishSession() {
    const sess = store.activeSession;
    if (!sess) return;
    ensureSessionStartedAt(sess);
    resumeSessionClock(sess);
    // Foto previa para marcha atrás completa si el guardado único falla.
    const prevStore = JSON.parse(
      JSON.stringify({
        lastByExercise: store.lastByExercise,
        history: store.history,
        activeSession: store.activeSession,
        coach: store.coach,
      })
    );

    const logged = [];
    const prevLast = {};
    const allowedIds = sess.exerciseList ? new Set(sess.exerciseList.map((e) => e.id)) : null;
    for (const [exId, data] of Object.entries(sess.exercises)) {
      if (allowedIds && !allowedIds.has(exId)) continue;
      const completed = data.sets.filter((set) => set.done && set.weight != null && set.reps != null);
      if (completed.length === 0) continue;
      const exObj = sessionExerciseObj(sess, exId);
      recalculateExercisePRs(exId, data.sets, exObj);
      // «Última vez» = mejor serie de trabajo. Solo calentamiento (o solo
      // descendente) no sobrescribe la marca anterior.
      const best = bestWorkingSet(completed);
      if (best) {
        prevLast[exId] = store.lastByExercise[exId]
          ? JSON.parse(JSON.stringify(store.lastByExercise[exId]))
          : null;
        store.lastByExercise[exId] = {
          weight: best.weight,
          reps: best.reps,
          rir: best.rir != null ? clampRir(best.rir) : null,
          date: new Date().toISOString(),
          seeded: false,
        };
      }
      logged.push({
        exerciseId: exId,
        name: exObj ? exObj.name : findExerciseName(exId),
        muscle: exObj && exObj.muscle ? exObj.muscle : findExerciseMuscle(exId),
        notes: data.notes || "",
        ...(exObj && exObj.logType ? { logType: exObj.logType } : {}),
        sets: completed.map((set) => ({
          type: set.type || "normal",
          weight: set.weight,
          reps: set.reps,
          rir: set.rir != null ? clampRir(set.rir) : null,
          rpe: set.rpe != null ? clampRpe(set.rpe) : null,
          isPR: !!set.isPR,
        })),
      });
    }

    if (logged.length === 0) {
      store.lastByExercise = prevStore.lastByExercise;
      toast("Completa al menos una serie");
      view = "session";
      render();
      return;
    }

    stopLiveDurationTimer();
    const finishedAt = new Date();
    const durationMs = sessionDurationMs(sess, finishedAt);
    // Rutina solo de cardio (Fase 2 miércoles/domingo): se registra como
    // cardio de verdad, no como ejercicio de fuerza con peso inventado.
    // Los minutos son las «reps» de la serie. En una rutina mixta el
    // cardio/tiempo queda como ejercicio con peso 0.
    const cardioOnly = !sess.isFree && logged.every((entry) => {
      const exObj = sessionExerciseObj(sess, entry.exerciseId);
      return exObj && isCardioExercise(exObj);
    });
    let historyEntry;
    if (cardioOnly) {
      const minutes = logged.reduce(
        (sum, entry) => sum + entry.sets.reduce((a, set) => a + (Number(set.reps) || 0), 0), 0);
      const first = logged[0];
      const exObj = sessionExerciseObj(sess, first.exerciseId);
      const userNotes = first.notes && exObj && first.notes !== (exObj.notes || "") ? first.notes : "";
      historyEntry = {
        id: "h-" + Date.now(),
        isCardio: true,
        routineId: sess.routineId,
        routineName: sess.routineName,
        cardioType: first.name,
        durationMinutes: minutes,
        calories: null,
        distance: null,
        hrAvg: null,
        rpe: null,
        notes: userNotes,
        finishedAt: finishedAt.toISOString(),
        startedAt: sess.startedAt,
        durationMs,
        exercises: logged,
      };
    } else {
      historyEntry = {
        id: "h-" + Date.now(),
        routineId: sess.routineId,
        routineName: sess.routineName,
        finishedAt: finishedAt.toISOString(),
        startedAt: sess.startedAt,
        durationMs,
        exercises: logged,
      };
      if (sess.isFree) historyEntry.isFree = true;
    }
    const prevHistory = store.history;
    store.history = [historyEntry, ...prevHistory].slice(0, 500);
    const sessionSnapshot = JSON.parse(JSON.stringify(sess));
    store.activeSession = null;

    // Un solo guardado atómico: historial + última vez + sesión cerrada.
    // Si falla, en disco no cambia nada y en memoria se restaura todo,
    // así al reabrir no resucita ni se puede terminar duplicado.
    store.activeSession = null;
    if (!saveStore()) {
      store.lastByExercise = prevStore.lastByExercise;
      store.history = prevStore.history;
      store.activeSession = prevStore.activeSession;
      toast(
        "⚠️ No se pudo guardar el entreno: almacenamiento lleno. Libera espacio e inténtalo de nuevo; tu entreno sigue en curso.",
        { error: true }
      );
      view = "session";
      render();
      return;
    }
    lastFinishedUndo = { historyId: historyEntry.id, session: sessionSnapshot, prevLast };
    releaseScreenWakeLock();
    clearRestTimer();
    selectedRoutineId = null;
    selectedExerciseId = null;
    view = "entreno";
    tab = "entreno";
    render();
    toast("Entreno guardado ✓", {
      actionLabel: "Deshacer",
      durationMs: 10000,
      onAction: undoFinishSession,
    });
  }

  function findExercise(exId) {
    for (const r of routines) {
      const ex = r.exercises.find((e) => e.id === exId);
      if (ex) return { exercise: ex, routine: r };
    }
    return null;
  }

  function findExerciseName(exId) {
    for (const r of routines) {
      const ex = r.exercises.find((e) => e.id === exId);
      if (ex) return ex.name;
    }
    const custom = ((store.hevy && store.hevy.customExercises) || []).find((e) => e.id === exId);
    if (custom) return custom.name;
    const sess = store.activeSession;
    const inSession = sess && (sess.exerciseList || []).find((e) => e.id === exId);
    if (inSession) return inSession.name;
    for (const h of store.history || []) {
      const found = (h.exercises || []).find((e) => e.exerciseId === exId);
      if (found && found.name) return found.name;
    }
    return exId;
  }

  function sessionProgress(sess, routine) {
    let done = 0;
    let total = 0;
    const exList = sess.exerciseList || routine.exercises;
    for (const ex of exList) {
      const data = sess.exercises[ex.id];
      total += data ? data.sets.length : ex.sets;
      if (data) done += data.sets.filter((s) => s.done).length;
    }
    return { done, total };
  }

  function exerciseProgress(sess, exId) {
    const data = sess.exercises[exId];
    if (!data) return { done: 0, total: 0 };
    return { done: data.sets.filter((s) => s.done).length, total: data.sets.length };
  }

  function ensureSetShape(set) {
    if (set.rir === undefined) set.rir = null;
    if (set.rpe === undefined) set.rpe = null;
    if (set.autoWeight === undefined) set.autoWeight = set.weight == null;
    // Sesiones antiguas sin marca: las reps ya escritas se tratan como
    // manuales (no se pisan); las vacías se pueden precargar.
    if (set.autoReps === undefined) set.autoReps = set.reps == null;
    if (set.isPR === undefined) set.isPR = false;
    if (!set.type) set.type = "normal";
    return set;
  }

  function roundWeight(n) {
    return Math.round(Number(n) * 100) / 100;
  }

  function defaultWeightIncrement(weight) {
    return progressionStep(null, weight);
  }

  function fmtIncrement(n) {
    return Number(n).toLocaleString("es-ES", { maximumFractionDigits: 2 });
  }

  // Última serie de trabajo hecha (sin calentamiento ni descendente):
  // sesión en curso primero, si no la «última vez» guardada.
  function getLastDoneWorkingSet(exId, sess, beforeSetIdx) {
    if (sess && sess.exercises[exId]) {
      const sets = sess.exercises[exId].sets;
      const limit = beforeSetIdx == null ? sets.length : beforeSetIdx;
      for (let i = limit - 1; i >= 0; i--) {
        const set = sets[i];
        if (set.done && isWorkingSet(set) && set.weight != null) {
          return {
            weight: set.weight,
            reps: set.reps,
            rir: set.rir != null ? clampRir(set.rir) : null,
            from: "session",
          };
        }
      }
    }
    const stored = getLast(exId);
    if (stored && stored.weight != null) {
      return {
        weight: stored.weight,
        reps: stored.reps,
        rir: stored.rir != null ? clampRir(stored.rir) : null,
        from: "history",
      };
    }
    return null;
  }

  /**
   * Peso sugerido a partir de la última serie: siempre el mismo peso.
   * El RIR ya no sube la precarga (antes subía cada semana con RIR 0-1,
   * contra la regla de Gus); subir de peso solo lo decide el aviso de
   * las dos semanas al empezar la sesión. Si una serie queda muy ligera,
   * el peso se sube a mano en el campo.
   */
  function suggestWeight(last) {
    if (!last || last.weight == null || !Number.isFinite(Number(last.weight))) return null;
    const base = Number(last.weight);
    const rir = last.rir != null ? clampRir(last.rir) : null;
    return {
      weight: roundWeight(base),
      hint: rir == null ? "Sin RIR anterior" : `Mantén (RIR ${rir})`,
      mode: "igual",
      increment: 0,
      sourceRir: rir,
    };
  }

  function setLiveMode(on) {
    const app = $("#app");
    if (!app) return;
    app.classList.toggle("live-mode", !!on);
    const tabbar = $("#tabbar");
    if (tabbar) tabbar.classList.toggle("hidden", !!on);
    const topbar = $("#topbar");
    if (topbar) topbar.classList.toggle("hidden", !!on);
  }

  function setRevisionMode(on) {
    const app = $("#app");
    if (!app) return;
    app.classList.toggle("revision-mode", !!on);
  }

  // ——— Render ———
  function setTopbar(title, subtitle, opts = {}) {
    $("#page-title").textContent = title;
    const sub = $("#page-subtitle");
    if (subtitle) {
      sub.textContent = subtitle;
      sub.classList.remove("hidden");
    } else {
      sub.textContent = "";
      sub.classList.add("hidden");
    }
    const back = $("#btn-back");
    if (opts.back) {
      back.classList.remove("hidden");
      back.onclick = opts.back;
    } else {
      back.classList.add("hidden");
      back.onclick = null;
    }
    $("#topbar-actions").innerHTML = opts.actions || "";
  }

  function updateTabs() {
    $$(".tab").forEach((btn) => {
      const isActive = btn.dataset.tab === tab;
      btn.classList.toggle("active", isActive);
      btn.setAttribute("aria-current", isActive ? "page" : "false");
    });
  }

  function render() {
    updateTabs();
    const main = $("#main");
    // Alimentos carga diferido (no bloquea el arranque): mientras llega,
    // Dieta/calculadora muestran carga en vez de un error falso.
    if ((view === "dieta" || view === "alimentos") && !alimentos && !alimentosLoadFailed) {
      loadAlimentos(); // puede hidratar al instante desde la copia local
    }
    if ((view === "dieta" || view === "alimentos") && !alimentos && !alimentosLoadFailed) {
      setTopbar(
        view === "dieta" ? "Dieta" : "Calculadora de alimentos",
        view === "dieta" ? "" : "Biblioteca y equivalencias",
        view === "alimentos"
          ? {
              back: () => {
                view = "comer";
                render();
              },
            }
          : {}
      );
      main.innerHTML = `<div class="empty-state"><p>Cargando alimentos…</p></div>`;
      return;
    }
    const isLive =
      view === "session" || view === "exercise" || view === "summary";
    setLiveMode(isLive && !!store.activeSession);
    switch (view) {
      case "hoy":
        renderHoy(main);
        break;
      case "entreno":
        renderEntreno(main);
        break;
      case "session":
        renderSession(main);
        break;
      case "exercise":
        view = "session";
        renderSession(main);
        break;
      case "summary":
        renderSessionSummary(main);
        break;
      case "progreso":
        renderProgreso(main);
        break;
      case "biblioteca":
        renderBiblioteca(main);
        break;
      case "ajustes":
        renderAjustes(main);
        break;
      case "comer":
        renderComer(main);
        break;
      case "alimentos":
        renderAlimentos(main);
        break;
      case "dieta":
        renderDieta(main);
        break;
      default:
        renderHoy(main);
    }
  }

  // ——— Hoy ———

  // Tarjeta Entrenador (Israetel + Federico): mesociclo en rampa,
  // referencias personales, grupo rezagado, señales, preparación, dolor,
  // retorno por ejercicio, rotación y peso/rendimiento. Todo local.
  function coachCardHtml(weeklyVol, pyramid) {
    const coach = store.coach || defaultCoach();
    const today = localDateKey();
    const meso = coachMeso(coach);
    const sig = coach.signals[today] || {};
    const ready = coach.readiness[today] || {};
    // Un toque por dato: botones 0-3, sin desplegables. Tocar el valor
    // ya marcado lo borra. Todo opcional, nada bloquea entrenar.
    const sel03 = (key, field, label, val) => `
      <div class="coach-q03"><span class="coach-q03-label">${label}</span>
        <div class="q03-row" role="group" aria-label="${label} 0 a 3">
          ${[0,1,2,3].map((n) => `<button type="button" class="q03-btn coach-q03-btn ${val === n ? "is-on" : ""}" data-key="${key}" data-field="${field}" data-val="${n}" aria-pressed="${val === n}">${n}</button>`).join("")}
        </div></div>`;
    const mesoLine = meso.active
      ? `Semana ${meso.week} de ${meso.weeks}${meso.deload ? " · descarga programada (mitad de volumen)" : " · rampa hacia tu techo"}`
      : meso.finished ? "Mesociclo terminado: empieza otro cuando quieras." : "Sin mesociclo activo.";
    const targets = COACH_MUSCLES.map((m) => {
      const t = coachTargetSets(coach, m);
      const done = weeklyVol.volume[m] || 0;
      const prio = coach.priorities.includes(m) ? " ⭐" : "";
      const warn = t.target != null && done > t.max ? " · ⚠️ sobre tu techo" :
        done > 0 && done < t.min ? " · bajo tu mínimo" : "";
      return `<p class="pyramid-line">${escapeHtml(m)}${prio}: <strong>${done}</strong> series${t.target != null ? ` · objetivo ${t.target}` : ""} · tu rango ${t.min}-${t.max}${warn}</p>`;
    }).join("");
    const prioChecks = COACH_MUSCLES.map((m) => `
      <label class="coach-check"><input type="checkbox" class="coach-prio" value="${escapeHtml(m)}" ${coach.priorities.includes(m) ? "checked" : ""} /> ${escapeHtml(m)}</label>`).join("");
    const refInputs = COACH_MUSCLES.map((m) => {
      const r = coach.refs[m] || {};
      return `<div class="coach-ref-row"><span>${escapeHtml(m)}</span>
        <input type="number" inputmode="numeric" min="0" max="40" class="coach-ref" data-muscle="${escapeHtml(m)}" data-k="min" value="${r.min != null ? r.min : ""}" placeholder="mín" aria-label="Mínimo ${escapeHtml(m)}" />
        <input type="number" inputmode="numeric" min="0" max="40" class="coach-ref" data-muscle="${escapeHtml(m)}" data-k="max" value="${r.max != null ? r.max : ""}" placeholder="techo" aria-label="Techo ${escapeHtml(m)}" /></div>`;
    }).join("");
    const painLines = Object.entries(coach.pain).filter(([, v]) => v.level > 0).map(([exId, v]) =>
      `<p class="pyramid-line pyramid-warn">🤕 ${escapeHtml(v.name || exId)}: dolor ${v.level}/3${v.since ? ` desde ${escapeHtml(v.since)}` : ""}. ${escapeHtml(coachPainAdvice(v) || "")}</p>`).join("");
    const jointLines = Object.entries(coach.jointFatigue).filter(([, v]) => v.level >= 2).map(([exId, v]) =>
      `<p class="pyramid-line">🦴 ${escapeHtml(v.name || exId)}: fatiga articular ${v.level}/3, retorno bajo para lo que castiga; valora variante o menos frecuencia.</p>`).join("");
    const rotation = coachRotationWarnings(store.history, routines);
    const rotationLines = rotation.map((r) =>
      `<p class="pyramid-line">🔁 ${escapeHtml(r.name)}: ${r.sessions} sesiones sin mejorar; ${r.variant ? `variante posible del mismo grupo: ${escapeHtml(r.variant)} (sin imponer)` : "valora una variante del mismo grupo"}.</p>`).join("");
    const bwAdvice = coachBwAdvice(bodyWeights, pyramid.declining);
    const readyAdvice = coachReadinessAdvice(ready);
    const sigAdvice = coachSignalsAdvice(sig);
    return `
      <p class="section-label" style="margin-top:16px">Entrenador · mesociclo y señales</p>
      <div class="weekly-volume-card pyramid-card">
        <p class="pyramid-line"><strong>Mesociclo en rampa:</strong> ${mesoLine}</p>
        <div class="coach-row">
          <button type="button" class="btn btn-ghost btn-sm coach-btn" id="coach-meso-start">${meso.active ? "Reiniciar mesociclo hoy" : "Empezar mesociclo hoy"}</button>
          <label class="coach-field"><span>Semanas</span>
            <select id="coach-meso-weeks" class="coach-select" aria-label="Semanas del mesociclo">
              ${[4,5,6].map((n) => `<option value="${n}" ${coach.mesoWeeks === n ? "selected" : ""}>${n}</option>`).join("")}
            </select></label>
        </div>
        ${targets}
        <p class="pyramid-line text-muted">⭐ Grupo rezagado prioritario (máximo 2): se vigila primero en esta tarjeta.</p>
        <div class="coach-checks">${prioChecks}</div>
        <details class="coach-details"><summary>Tus referencias personales por grupo (mínimo y techo)</summary>
          ${refInputs}
          <p class="pyramid-line text-muted">Sin rellenar se usa la zona Pirámide 10-20. Se guarda en tu móvil y en la copia.</p>
        </details>
        <p class="pyramid-line"><strong>Preparación de hoy</strong> (opcional, un toque por dato):</p>
        <div class="coach-row">${sel03("readiness", "sleep", "Sueño", ready.sleep)}${sel03("readiness", "energy", "Energía", ready.energy)}${sel03("readiness", "jointPain", "Dolor articular", ready.jointPain)}</div>
        ${readyAdvice ? `<p class="pyramid-line">${escapeHtml(readyAdvice)}</p>` : ""}
        <p class="pyramid-line"><strong>Señales al terminar</strong> (opcional; también salen al terminar el entreno):</p>
        <div class="coach-row">${sel03("signals", "soreness", "Agujetas", sig.soreness)}${sel03("signals", "pump", "Congestión", sig.pump)}${sel03("signals", "performance", "Rendimiento", sig.performance)}</div>
        ${sigAdvice ? `<p class="pyramid-line">${escapeHtml(sigAdvice)}</p>` : ""}
        <p class="pyramid-line"><strong>Dolor y fatiga articular</strong> se registran en la rutina, en la tarjeta de cada ejercicio: botón «🤕 Dolor» y un toque al nivel. Aquí solo ves el resumen.</p>
        ${painLines}
        ${jointLines}
        ${rotationLines}
        ${bwAdvice ? `<p class="pyramid-line pyramid-warn">⚖️ ${escapeHtml(bwAdvice)}</p>` : ""}
      </div>`;
  }

  // Modo competición (2026-12-31): sobrio y seguro. Sin fecha inventada,
  // sin dieta/fármacos/protocolos; fotos solo referencia en el dispositivo.
  let poseTimer = { startedAt: null, elapsed: 0, interval: null };
  function poseElapsedSecs() {
    return poseTimer.elapsed + (poseTimer.startedAt ? Math.floor((Date.now() - poseTimer.startedAt) / 1000) : 0);
  }
  function competitionCardHtml() {
    const coach = store.coach || defaultCoach();
    const comp = coach.competition || defaultCompetition();
    const ph = competitionPhase(comp.targetDate);
    const lastPhoto = comp.photos[comp.photos.length - 1];
    const lastPose = comp.poseSessions[comp.poseSessions.length - 1];
    const poseWeek = comp.poseSessions.filter((x) => {
      const d = parseLocalDate(x.date); return d >= startOfWeekMonday(new Date());
    }).reduce((a, x) => a + (x.minutes || 0), 0);
    const lastM = comp.measures[comp.measures.length - 1];
    const prevM = comp.measures[comp.measures.length - 2];
    const trend = (k, label) => {
      if (!lastM || lastM[k] == null) return "";
      const diff = prevM && prevM[k] != null ? ` (${lastM[k] - prevM[k] >= 0 ? "+" : ""}${(lastM[k] - prevM[k]).toFixed(1)} cm)` : "";
      return `${label} ${lastM[k]} cm${diff}`;
    };
    const measuresLine = lastM ? [trend("waist","Cintura"), trend("arm","Brazo"), trend("chest","Pecho"), trend("thigh","Muslo")].filter(Boolean).join(" · ") : "Sin medidas aún.";
    const bwSorted = [...(bodyWeights || [])].sort((a,b) => a.date.localeCompare(b.date));
    const bwLastC = bwSorted[bwSorted.length - 1];
    const bwPrevC = bwSorted[bwSorted.length - 4];
    const bwLine = bwLastC ? `Peso ${fmtBwWeight(bwLastC.weight)} kg${bwPrevC ? ` (${bwLastC.weight - bwPrevC.weight >= 0 ? "+" : ""}${(bwLastC.weight - bwPrevC.weight).toFixed(1)} kg en los últimos registros)` : ""}` : "Sin peso corporal registrado.";
    const checks = [["inscripcion","Inscripción"],["tinte","Tinte"],["banador","Bañador"],["poses","Poses practicadas"],["viaje","Viaje y alojamiento"],["comida","Comida preparada"]]
      .map(([k,label]) => `<label class="coach-check"><input type="checkbox" class="comp-check" value="${k}" ${comp.checklist[k] ? "checked" : ""} /> ${label}</label>`).join("");
    const secs = poseElapsedSecs();
    const mmss = `${String(Math.floor(secs/60)).padStart(2,"0")}:${String(secs%60).padStart(2,"0")}`;
    return `
      <p class="section-label" style="margin-top:16px">🏆 Modo competición</p>
      <div class="weekly-volume-card pyramid-card">
        <p class="pyramid-line">${comp.targetDate
          ? `<strong>Objetivo:</strong> ${escapeHtml(comp.targetDate)} · faltan ${ph.days} días (${ph.weeksLeft} semana${ph.weeksLeft === 1 ? "" : "s"}) · <strong>${escapeHtml(ph.phase)}</strong>`
          : "<strong>Sin fecha por ahora.</strong> Cuando tengas campeonato, pon la fecha y te calculo semanas y fases hacia atrás."}</p>
        <div class="coach-row">
          <label class="coach-field"><span>Fecha objetivo</span>
            <input type="date" id="comp-date" class="coach-select" value="${comp.targetDate || ""}" aria-label="Fecha objetivo de competición" /></label>
          ${comp.targetDate ? `<button type="button" class="btn btn-ghost btn-sm coach-btn" id="comp-date-clear">Quitar fecha</button>` : ""}
        </div>
        <p class="pyramid-line text-muted">Fases orientativas de calendario: más de 16 semanas volumen, 5-16 definición, 2-4 puesta a punto, última semana solo organización. Sin dieta ni protocolos: eso lo marca tu entrenador.</p>
        <p class="pyramid-line"><strong>Peso y medidas:</strong> ${escapeHtml(bwLine)}<br/>${escapeHtml(measuresLine)}</p>
        <div class="coach-row">
          ${[["waist","Cintura cm"],["arm","Brazo cm"],["chest","Pecho cm"],["thigh","Muslo cm"]].map(([k,label]) =>
            `<label class="coach-field"><span>${label}</span><input type="number" inputmode="decimal" min="0" step="0.1" class="coach-ref comp-measure" data-k="${k}" value="${lastM && lastM.date === localDateKey() && lastM[k] != null ? lastM[k] : ""}" aria-label="${label}" /></label>`).join("")}
          <button type="button" class="btn btn-ghost btn-sm coach-btn" id="comp-measure-save">Guardar medidas de hoy</button>
        </div>
        <p class="pyramid-line"><strong>Fotos de progreso:</strong> ${comp.photos.length} registrada${comp.photos.length === 1 ? "" : "s"}${lastPhoto ? ` · última ${escapeHtml(lastPhoto.date)}${lastPhoto.ref ? ` (${escapeHtml(lastPhoto.ref)})` : ""}` : ""}. Solo se guarda la referencia y la fecha en tu móvil; la foto no se sube a ningún servidor.</p>
        <div class="coach-row">
          <label class="btn btn-ghost btn-sm coach-btn" style="display:inline-flex;align-items:center;cursor:pointer">📸 Registrar foto de hoy
            <input type="file" id="comp-photo" accept="image/*" style="display:none" /></label>
        </div>
        <p class="pyramid-line"><strong>Poses:</strong> ${comp.poseSessions.length} sesiones · ${poseWeek} min esta semana${lastPose ? ` · última ${escapeHtml(lastPose.date)} (${lastPose.minutes} min)` : ""}</p>
        <div class="coach-row">
          <span class="comp-timer" id="comp-pose-timer" aria-label="Temporizador de poses">${mmss}</span>
          <button type="button" class="btn btn-ghost btn-sm coach-btn" id="comp-pose-toggle">${poseTimer.startedAt ? "Pausar" : "Practicar poses"}</button>
          <button type="button" class="btn btn-ghost btn-sm coach-btn" id="comp-pose-save">Guardar sesión</button>
          <button type="button" class="btn btn-ghost btn-sm coach-btn" id="comp-pose-reset">Reiniciar</button>
        </div>
        <details class="coach-details"><summary>Lista organizativa de la semana final</summary>
          <div class="coach-checks">${checks}</div>
          <p class="pyramid-line text-muted">Solo organización. Nada de protocolos de última semana.</p>
        </details>
        <p class="pyramid-line pyramid-warn">⚠️ Competir en serio necesita entrenador presencial que te vea y revisión médica. Esta tarjeta solo mide y organiza.</p>
      </div>`;
  }
  function bindCompetitionButtons(main) {
    const comp = () => {
      store.coach = store.coach || defaultCoach();
      store.coach.competition = store.coach.competition || defaultCompetition();
      return store.coach.competition;
    };
    const save = () => { if (saveStore()) render(); };
    const dateEl = $("#comp-date", main);
    if (dateEl) dateEl.onchange = () => { comp().targetDate = dateEl.value || null; save(); };
    const clear = $("#comp-date-clear", main);
    if (clear) clear.onclick = () => { comp().targetDate = null; save(); };
    const photo = $("#comp-photo", main);
    if (photo) photo.onchange = () => {
      const f = photo.files && photo.files[0];
      comp().photos.push({ date: localDateKey(), ref: f ? f.name : "", note: "" });
      toast("Foto registrada (solo referencia, sin subirla)");
      save();
    };
    const measureSave = $("#comp-measure-save", main);
    if (measureSave) measureSave.onclick = () => {
      const today = localDateKey();
      const entry = { date: today, waist: null, arm: null, chest: null, thigh: null };
      let any = false;
      $$(".comp-measure", main).forEach((input) => {
        const v = parseWeight(input.value);
        if (v != null && v > 0) { entry[input.dataset.k] = Math.round(v * 10) / 10; any = true; }
      });
      if (!any) { toast("Pon al menos una medida"); return; }
      const list = comp().measures.filter((m) => m.date !== today);
      list.push(entry);
      comp().measures = list.sort((a,b) => a.date.localeCompare(b.date));
      toast("Medidas guardadas ✓");
      save();
    };
    $$(".comp-check", main).forEach((cb) => {
      cb.onchange = () => {
        if (cb.checked) comp().checklist[cb.value] = true;
        else delete comp().checklist[cb.value];
        saveStore();
      };
    });
    const tick = () => {
      const el = $("#comp-pose-timer", main);
      if (!el) { clearInterval(poseTimer.interval); poseTimer.interval = null; return; }
      const secs = poseElapsedSecs();
      el.textContent = `${String(Math.floor(secs/60)).padStart(2,"0")}:${String(secs%60).padStart(2,"0")}`;
    };
    const toggle = $("#comp-pose-toggle", main);
    if (toggle) toggle.onclick = () => {
      if (poseTimer.startedAt) {
        poseTimer.elapsed = poseElapsedSecs();
        poseTimer.startedAt = null;
        clearInterval(poseTimer.interval); poseTimer.interval = null;
      } else {
        poseTimer.startedAt = Date.now();
        poseTimer.interval = setInterval(tick, 500);
      }
      render();
    };
    if (poseTimer.startedAt && !poseTimer.interval) poseTimer.interval = setInterval(tick, 500);
    const poseSave = $("#comp-pose-save", main);
    if (poseSave) poseSave.onclick = () => {
      const secs = poseElapsedSecs();
      if (secs < 30) { toast("Practica al menos 30 segundos"); return; }
      comp().poseSessions.push({ date: localDateKey(), minutes: Math.round(secs / 6) / 10, note: "" });
      poseTimer = { startedAt: null, elapsed: 0, interval: null };
      toast("Sesión de poses guardada ✓");
      save();
    };
    const poseReset = $("#comp-pose-reset", main);
    if (poseReset) poseReset.onclick = () => {
      if (poseTimer.interval) clearInterval(poseTimer.interval);
      poseTimer = { startedAt: null, elapsed: 0, interval: null };
      render();
    };
  }
  function bindCoachButtons(main) {
    const coach = () => (store.coach = store.coach || defaultCoach());
    const save = () => { if (saveStore()) render(); };
    const start = $("#coach-meso-start", main);
    if (start) start.onclick = () => {
      const weeks = Number(($("#coach-meso-weeks", main) || {}).value) || 5;
      coach().mesoStart = localDateKey();
      coach().mesoWeeks = weeks;
      save();
    };
    $$(".coach-prio", main).forEach((cb) => {
      cb.onchange = () => {
        let list = coach().priorities.filter((m) => m !== cb.value);
        if (cb.checked) list = [...list, cb.value].slice(-2);
        coach().priorities = list;
        save();
      };
    });
    $$(".coach-ref", main).forEach((input) => {
      input.onchange = () => {
        const m = input.dataset.muscle;
        const ref = coach().refs[m] || { min: null, max: null };
        const v = input.value === "" ? null : Math.max(0, Math.min(40, Number(input.value) || 0));
        ref[input.dataset.k] = v;
        coach().refs[m] = ref;
        saveStore();
      };
    });
    $$(".coach-q03-btn", main).forEach((btn) => {
      btn.onclick = () => {
        const today = localDateKey();
        const entry = coach()[btn.dataset.key][today] || {};
        const val = Number(btn.dataset.val);
        entry[btn.dataset.field] = entry[btn.dataset.field] === val ? null : val;
        coach()[btn.dataset.key][today] = entry;
        save();
      };
    });
  }

  function renderHoy(main) {
    syncCodigoVisible = false; // el código no queda a la vista al volver a Hoy
    setTopbar("Hoy", saludo());
    const lastWorkout = store.history[0] || null;
    const active = store.activeSession;
    const nextMeal = nextMealHint();

    let activeHtml = "";
    if (active) {
      const routine = routines.find((r) => r.id === active.routineId) ||
        { id: active.routineId, name: active.routineName, exercises: active.exerciseList || [] };
      const prog = sessionProgress(active, routine);
      activeHtml = `
        <div class="hero">
          <h2>Entreno en curso</h2>
          <p><strong>${escapeHtml(active.routineName)}</strong> · ${prog.done}/${prog.total} series</p>
          <div class="hero-actions">
            <button type="button" class="btn btn-primary" id="cta-resume">Continuar</button>
            <button type="button" class="btn btn-ghost btn-sm" id="cta-discard">Descartar</button>
          </div>
        </div>`;
    } else {
      activeHtml = `
        <div class="hero">
          <h2>¿Listo para entrenar?</h2>
          <p>Elige una rutina y registra tus series con peso y repeticiones.</p>
          <div class="hero-actions">
            <button type="button" class="btn btn-primary" id="cta-entreno">Ir a Entreno</button>
          </div>
        </div>`;
    }

    // Cardio alert if Thursday or Sunday (rest / active recovery days)
    const isCardioDay = [0, 4].includes(new Date().getDay());
    const cardioPromptHtml = isCardioDay
      ? `
        <div class="card card-clickable cardio-card" id="quick-cardio" style="margin-bottom:12px">
          <div class="card-row">
            <div class="card-icon">🏃‍♂️</div>
            <div class="card-body">
              <h3>¡Día de descanso activo / Cardio!</h3>
              <p>${new Date().getDay() === 4 ? "Jueves" : "Domingo"} aeróbico de recuperación · Toca para registrar</p>
            </div>
            <span class="chevron">›</span>
          </div>
        </div>`
      : "";

    // Weekly muscle volume widget
    const weeklyVol = getWeeklyMuscleVolume(store.history, routines);
    const lastRoutineId = lastWorkout && lastWorkout.routineId;
    const lastProgram = typeof PROGRAMS !== "undefined" ? PROGRAMS.find((pr) => pr.routineIds.includes(lastRoutineId)) : null;
    const plannedPerWeek = lastProgram ? (lastProgram.weeks ? 4 : lastProgram.routineIds.filter((id) => !/cardio/.test(id)).length) : 5;
    const pyramid = getPyramidStats(store.history, plannedPerWeek);
    const muscleList = ["Pecho", "Espalda", "Cuádriceps", "Isquios / Glúteo", "Hombros", "Bíceps", "Tríceps", "Core / Abdomen", "Gemelos"];
    const volumeBarsHtml = muscleList
      .map((m) => {
        const sets = weeklyVol.volume[m] || 0;
        const freq = (weeklyVol.frequency && weeklyVol.frequency[m]) || 0;
        const target = 20;
        const pct = Math.min(100, Math.round((sets / target) * 100));
        let fillCls = "fill-low";
        if (sets >= 10 && sets <= 20) fillCls = "fill-opt";
        else if (sets > 20) fillCls = "fill-high";
        const zone = sets < 10 ? "bajo" : sets <= 20 ? "en zona" : "alto";
        const freqWarn = sets > 0 && freq < 2 ? " · ⚠️ frecuencia &lt;2" : "";

        return `
          <div class="vol-bar-item">
            <div class="vol-bar-labels">
              <span class="vol-muscle-name">${escapeHtml(m)}</span>
              <span class="vol-set-count"><strong>${sets}</strong> series · ${zone} · ${freq} día${freq === 1 ? "" : "s"}${freqWarn}</span>
            </div>
            <div class="vol-bar-track">
              <div class="vol-bar-fill ${fillCls}" style="width: ${pct}%"></div>
            </div>
          </div>`;
      })
      .join("");

    // Peso corporal de hoy + copia de seguridad, discretos al final de Hoy
    // (sin resucitar Revisión ni tocar la navegación).
    const bwToday = getBwEntry(localDateKey());
    const bwLast = getLastBwEntry();
    const bwInputValue = bwToday
      ? fmtBwWeight(bwToday.weight)
      : bwLast
        ? fmtBwWeight(bwLast.weight)
        : "";
    const bwLastText = bwLast
      ? `Último registro: ${fmtBwWeight(bwLast.weight)} kg · ${escapeHtml(fmtBwListDate(bwLast.date))}`
      : "Aún sin registros de peso corporal.";

    main.innerHTML = `
      ${activeHtml}
      ${cardioPromptHtml}
      <div class="stat-grid">
        <div class="stat-pill">
          <div class="label">Próxima comida</div>
          <div class="value accent">${escapeHtml(nextMeal.nombre)}</div>
          <div class="text-muted" style="font-size:0.75rem;margin-top:2px">${escapeHtml(String(nextMeal.kcal))} kcal</div>
        </div>
        <div class="stat-pill">
          <div class="label">Último entreno</div>
          <div class="value">${lastWorkout ? escapeHtml(lastWorkout.routineName) : "—"}</div>
          <div class="text-muted" style="font-size:0.75rem;margin-top:2px">${
            lastWorkout ? fmtDateShort(lastWorkout.finishedAt) : "Sin historial aún"
          }</div>
        </div>
      </div>

      <p class="section-label">Pirámide de entrenamiento</p>
      <div class="weekly-volume-card pyramid-card">
        <p class="pyramid-line"><strong>Adherencia:</strong> ${pyramid.doneThisWeek}/${pyramid.planned} sesiones esta semana · racha ${pyramid.streak} semana${pyramid.streak === 1 ? "" : "s"}</p>
        <p class="pyramid-line"><strong>RIR:</strong> ${weeklyVol.rir.total ? `media ${weeklyVol.rir.avg} · ${weeklyVol.rir.nearPct}% de series cerca del fallo (RIR 0-1) · ${weeklyVol.rir.missing} sin registrar` : "sin RIR registrado esta semana; apúntalo por serie para ver el esfuerzo real"}</p>
        ${pyramid.suggestDeload ? `<p class="pyramid-line pyramid-warn">⚠️ <strong>Fatiga:</strong> el rendimiento cae en ${pyramid.declining} ejercicios. Según la Pirámide, toca semana de descarga (mitad de volumen, carga parecida), no más volumen.</p>` : `<p class="pyramid-line"><strong>Fatiga:</strong> sin caída sostenida del rendimiento${pyramid.tracked ? ` en ${pyramid.tracked} ejercicios seguidos` : ""}.</p>`}
        <p class="pyramid-line text-muted">Progresión: toca el nombre de un ejercicio en Entreno para ver su gráfica de cargas. Tu regla de dos semanas sigue mandando para subir peso.</p>
      </div>
      ${coachCardHtml(weeklyVol, pyramid)}
      ${competitionCardHtml()}
      <p class="section-label" style="margin-top:16px">Volumen semanal por músculo</p>
      <div class="weekly-volume-card">
        <div class="weekly-volume-header">
          <div class="weekly-volume-title">Series efectivas realizadas</div>
          <span class="text-muted" style="font-size:0.75rem">${fmtDateTiny(weeklyVol.monday)} – ${fmtDateTiny(weeklyVol.sunday)}</span>
        </div>
        <div class="volume-bars-grid">
          ${volumeBarsHtml}
        </div>
        <div class="volume-legend">
          <span class="legend-item"><span class="legend-dot dot-low"></span> &lt;10 Bajo</span>
          <span class="legend-item"><span class="legend-dot dot-opt"></span> 10–20 Zona Pirámide</span>
          <span class="legend-item"><span class="legend-dot dot-high"></span> &gt;20 Alto</span>
        </div>
      </div>

      <p class="section-label" style="margin-top:16px">Accesos rápidos</p>
      <div class="card card-clickable" id="quick-comer">
        <div class="card-row">
          <div class="card-icon">🍽️</div>
          <div class="card-body">
            <h3>Dieta oficial</h3>
            <p>Desayuno · Almuerzo · Cena · ${sumSelectedKcal()} kcal</p>
          </div>
          <span class="chevron">›</span>
        </div>
      </div>
      <div class="card card-clickable" id="quick-dieta">
        <div class="card-row">
          <div class="card-icon">🥗</div>
          <div class="card-body">
            <h3>Mi dieta</h3>
            <p>Crea y guarda la dieta de Gustavo o de Karla</p>
          </div>
          <span class="chevron">›</span>
        </div>
      </div>

      <div class="card card-clickable" id="quick-progreso">
        <div class="card-row">
          <div class="card-icon">📈</div>
          <div class="card-body">
            <h3>Progreso</h3>
            <p>Gráficas, mapa muscular, medidas, fotos, reportes y comparar</p>
          </div>
          <span class="chevron">›</span>
        </div>
      </div>
      <div class="card card-clickable" id="quick-biblioteca">
        <div class="card-row">
          <div class="card-icon">📚</div>
          <div class="card-body">
            <h3>Biblioteca y rutinas propias</h3>
            <p>Ejercicios, carpetas, crear/editar y compartir por código</p>
          </div>
          <span class="chevron">›</span>
        </div>
      </div>
      <div class="card card-clickable" id="quick-ajustes">
        <div class="card-row">
          <div class="card-icon">⚙️</div>
          <div class="card-body">
            <h3>Ajustes</h3>
            <p>Unidad, descanso, sonido, vibración y RPE visible</p>
          </div>
          <span class="chevron">›</span>
        </div>
      </div>

      <p class="section-label" style="margin-top:16px">Tus datos</p>
      <section class="card backup-card" style="margin-top:0" aria-label="Peso corporal y copia de seguridad">
        <h3 style="font-size:1rem;font-weight:700;margin-bottom:4px">Peso corporal y copia de seguridad</h3>
        <p class="text-muted" style="font-size:0.8rem;margin-bottom:12px">${bwLastText}</p>
        <div class="dieta-cantidad" style="margin:0 0 14px">
          <input type="text" inputmode="decimal" autocomplete="off" id="hoy-bw-input"
            value="${escapeHtml(bwInputValue)}" placeholder="80,0"
            aria-label="Peso corporal de hoy en kilogramos" />
          <span>kg hoy</span>
          <button type="button" class="btn btn-primary btn-sm" id="hoy-bw-save">Guardar peso</button>
        </div>
        <div class="backup-actions">
          <button type="button" class="btn btn-ghost btn-sm" id="btn-export-backup">
            📥 Descargar copia
          </button>
          <label class="btn btn-ghost btn-sm" style="display:inline-flex;align-items:center;cursor:pointer">
            📤 Restaurar copia
            <input type="file" id="input-import-backup" accept=".json" style="display:none" />
          </label>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-export-csv">
            📊 Exportar historial a CSV
          </button>
        </div>
        <p class="text-muted" style="font-size:0.78rem;margin-top:10px">
          La copia incluye entrenos, las dietas de Gustavo y de Karla y el peso
          corporal. Restaurar pide confirmación antes de sustituir tus datos.
        </p>
      </section>
      <section class="card backup-card" id="sync-card" style="margin-top:12px" aria-label="Sincronización">
        ${syncCardHtml()}
      </section>
    `;

    const resume = $("#cta-resume");
    if (resume) {
      resume.onclick = () => {
        resumeSessionClock(active);
        saveStore();
        tab = "entreno";
        selectedRoutineId = active.routineId;
        selectProgramForRoutine(active.routineId);
        selectedExerciseId = active.currentExId || null;
        scrollToCurrentOnRender = true;
        view = "session";
        render();
      };
    }
    const discard = $("#cta-discard");
    if (discard) {
      discard.onclick = () => {
        if (confirm("¿Descartar el entreno en curso?")) {
          const prevSession = store.activeSession;
          store.activeSession = null;
          if (!saveStore()) {
            store.activeSession = prevSession;
            render();
            return;
          }
          releaseScreenWakeLock();
          clearRestTimer();
          toast("Entreno descartado");
          render();
        }
      };
    }
    const cta = $("#cta-entreno");
    if (cta) {
      cta.onclick = () => {
        tab = "entreno";
        view = "entreno";
        selectedProgramId = null;
        render();
      };
    }
    const quickCardio = $("#quick-cardio");
    if (quickCardio) {
      quickCardio.onclick = () => openCardioLoggerModal();
    }
    $("#quick-comer").onclick = () => {
      tab = "comer";
      view = "comer";
      render();
    };
    $("#quick-dieta").onclick = () => {
      tab = "dieta";
      view = "dieta";
      render();
    };
    $("#quick-progreso").onclick = () => { view = "progreso"; render(); };
    $("#quick-biblioteca").onclick = () => { view = "biblioteca"; tab = "entreno"; render(); };
    $("#quick-ajustes").onclick = () => { view = "ajustes"; render(); };
    bindBackupButtons(main);
    bindCoachButtons(main);
    bindCompetitionButtons(main);
    bindSyncButtons(main);
    const bwInput = $("#hoy-bw-input", main);
    const bwSave = $("#hoy-bw-save", main);
    if (bwInput && bwSave) {
      const guardarPeso = () => {
        const parsed = parseWeight(bwInput.value);
        if (parsed == null || parsed <= 0 || parsed > 400) {
          toast("Introduce un peso válido");
          return;
        }
        if (upsertBodyWeight(localDateKey(), parsed)) {
          toast("Peso guardado");
          render();
        }
      };
      bwSave.onclick = guardarPeso;
      bwInput.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          guardarPeso();
        }
      });
    }
  }

  function saludo() {
    const h = new Date().getHours();
    if (h < 12) return "Buenos días, Gus";
    if (h < 20) return "Buenas tardes, Gus";
    return "Buenas noches, Gus";
  }

  function nextMealHint() {
    const h = new Date().getHours();
    const slots = dieta.slots || [];
    let slot;
    if (h < 11) slot = slots.find((s) => s.id === "desayuno") || slots[0];
    else if (h < 16) slot = slots.find((s) => s.id === "almuerzo") || slots[1] || slots[0];
    else slot = slots.find((s) => s.id === "cena") || slots[slots.length - 1];
    if (!slot) return { nombre: "—", kcal: "—" };
    const opt = getSelectedOption(slot);
    if (!opt) {
      return { nombre: slot.nombre, kcal: "—" };
    }
    const label = opt.nota ? `${slot.nombre} · ${opt.nota}` : `${slot.nombre} · ${opt.etiqueta}`;
    return { nombre: label, kcal: opt.kcal };
  }

  // ——— Entreno (programas y lista de rutinas) ———
  // Programas de Gus: solo agrupan rutinas, sin cambiar ids ni datos.
  // Gustavo 4 días va por semanas: programa -> semana -> días -> sesión.
  const PROGRAMS = [
    {
      id: "gustavo",
      name: "Gustavo",
      emoji: "🏋️",
      // Foto de Gus recortada en cuadrado (176px) e incrustada: sin petición extra.
      photo: "data:image/jpeg;base64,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",
      detail: "Tirón · Empuje · Pierna A · Torso · Pierna B",
      routineIds: [
        "tiron-lunes",
        "empuje-martes",
        "pierna-a-miercoles",
        "torso-viernes",
        "pierna-b-sabado",
      ],
    },
    {
      id: "karla",
      name: "Karla",
      emoji: "🍑",
      // Foto de Karla recortada en cuadrado (176px) e incrustada, con permiso de Gus.
      photo: "data:image/jpeg;base64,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",
      detail: "Glúteo · Torso · Cuádriceps · Torso y Core · Glúteo y Pierna",
      routineIds: [
        "gluteo-cadena-posterior-lunes",
        "torso-estetico-brazos-martes",
        "cuadriceps-gluteo-miercoles",
        "torso-funcional-core-jueves",
        "gluteo-maximo-pierna-viernes",
      ],
    },
    {
      id: "gustavo-en-paro",
      name: "Gustavo en Paro",
      emoji: "🔥",
      // Foto de Gus recortada en cuadrado (176px) e incrustada, como las otras dos.
      photo: "data:image/jpeg;base64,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",
      detail: "Fase 2 · 5 días de pesas y 2 de cardio",
      routineIds: [
        "fase2-lunes",
        "fase2-martes",
        "fase2-miercoles-cardio",
        "fase2-jueves",
        "fase2-viernes",
        "fase2-sabado",
        "fase2-domingo-cardio",
      ],
    },
    {
      id: "gustavo-4-dias",
      name: "Gustavo 4 días",
      emoji: "🏋️",
      // Misma foto de Gustavo que el programa Gustavo (se asigna tras el array).
      detail: "8 semanas · 4 días por semana",
      routineIds: ["g4-s1-lunes", "g4-s1-martes", "g4-s1-jueves", "g4-s1-viernes", "g4-s2-lunes", "g4-s2-martes", "g4-s2-jueves", "g4-s2-viernes", "g4-s3-lunes", "g4-s3-martes", "g4-s3-jueves", "g4-s3-viernes", "g4-s4-lunes", "g4-s4-martes", "g4-s4-jueves", "g4-s4-viernes", "g4-s5-lunes", "g4-s5-martes", "g4-s5-jueves", "g4-s5-viernes", "g4-s6-lunes", "g4-s6-martes", "g4-s6-jueves", "g4-s6-viernes", "g4-s7-lunes", "g4-s7-martes", "g4-s7-jueves", "g4-s7-viernes", "g4-s8-lunes", "g4-s8-martes", "g4-s8-jueves", "g4-s8-viernes"],
      weeks: [
        { id: "g4-s1", name: "Semana 1", detail: "Bloque 1 · Lunes, Martes, Jueves y Viernes", routineIds: ["g4-s1-lunes", "g4-s1-martes", "g4-s1-jueves", "g4-s1-viernes"] },
        { id: "g4-s2", name: "Semana 2", detail: "Bloque 1 · Lunes, Martes, Jueves y Viernes", routineIds: ["g4-s2-lunes", "g4-s2-martes", "g4-s2-jueves", "g4-s2-viernes"] },
        { id: "g4-s3", name: "Semana 3", detail: "Bloque 1 · Lunes, Martes, Jueves y Viernes", routineIds: ["g4-s3-lunes", "g4-s3-martes", "g4-s3-jueves", "g4-s3-viernes"] },
        { id: "g4-s4", name: "Semana 4", detail: "Bloque 1 · Lunes, Martes, Jueves y Viernes", routineIds: ["g4-s4-lunes", "g4-s4-martes", "g4-s4-jueves", "g4-s4-viernes"] },
        { id: "g4-s5", name: "Semana 5", detail: "Bloque 2 · Lunes, Martes, Jueves y Viernes", routineIds: ["g4-s5-lunes", "g4-s5-martes", "g4-s5-jueves", "g4-s5-viernes"] },
        { id: "g4-s6", name: "Semana 6", detail: "Bloque 2 · Lunes, Martes, Jueves y Viernes", routineIds: ["g4-s6-lunes", "g4-s6-martes", "g4-s6-jueves", "g4-s6-viernes"] },
        { id: "g4-s7", name: "Semana 7", detail: "Bloque 2 · Lunes, Martes, Jueves y Viernes", routineIds: ["g4-s7-lunes", "g4-s7-martes", "g4-s7-jueves", "g4-s7-viernes"] },
        { id: "g4-s8", name: "Semana 8", detail: "Bloque 2 · Lunes, Martes, Jueves y Viernes", routineIds: ["g4-s8-lunes", "g4-s8-martes", "g4-s8-jueves", "g4-s8-viernes"] },
      ],
    },
  ];

  // Gustavo 4 días reutiliza la foto de Gustavo, sin incrustarla otra vez.
  PROGRAMS.find((p) => p.id === "gustavo-4-dias").photo =
    PROGRAMS.find((p) => p.id === "gustavo").photo;

  function programIdForRoutine(routineId) {
    const pr = PROGRAMS.find((p) => p.routineIds.includes(routineId));
    return pr ? pr.id : null;
  }

  function weekIdForRoutine(routineId) {
    const pr = PROGRAMS.find((p) => p.weeks && p.routineIds.includes(routineId));
    if (!pr) return null;
    const wk = pr.weeks.find((w) => w.routineIds.includes(routineId));
    return wk ? wk.id : null;
  }

  // Entrar a un programa desde una rutina (sesión en curso, atrás, pestaña):
  // deja también elegida su semana si el programa va por semanas.
  function selectProgramForRoutine(routineId) {
    selectedProgramId = programIdForRoutine(routineId);
    selectedWeekId = weekIdForRoutine(routineId);
  }

  function programRoutines(program) {
    return program.routineIds
      .map((id) => routines.find((r) => r.id === id))
      .filter(Boolean);
  }

  function routineCardHtml(r, active) {
    const series = totalSeries(r);
    const isActive = active && active.routineId === r.id;
    let progressHtml = "";
    if (isActive) {
      const prog = sessionProgress(active, r);
      progressHtml = `<span class="badge">${prog.done}/${prog.total} series</span>`;
    }
    return `
      <div class="card card-clickable routine-card" data-id="${escapeHtml(r.id)}">
        <div class="card-row">
          <div class="card-icon">${routineEmoji(r.id)}</div>
          <div class="card-body">
            <h3>${escapeHtml(r.name)} ${isActive ? progressHtml : ""}</h3>
            <p>${escapeHtml(r.subtitle || "")} · ${r.exercises.length} ejercicios · ${series} series</p>
            ${r.notes ? `<p style="font-size:0.78rem;margin-top:6px">${escapeHtml(r.notes)}</p>` : ""}
          </div>
          <span class="chevron">›</span>
        </div>
      </div>`;
  }

  function renderEntreno(main) {
    const active = store.activeSession;
    const isCardioDay = [0, 4].includes(new Date().getDay());
    const program = PROGRAMS.find((pr) => pr.id === selectedProgramId) || null;

    const cardioBannerHtml = `
      <div class="card card-clickable cardio-card" id="btn-cardio-logger" style="margin-bottom:14px">
        <div class="card-row">
          <div class="card-icon">🏃‍♂️</div>
          <div class="card-body">
            <h3>Registrar Cardio ${isCardioDay ? `<span class="badge" style="background:#0284c7;color:#fff">Hoy recomendado</span>` : ""}</h3>
            <p>Cinta, escalera, bici, elíptica · ${isCardioDay ? "Día aeróbico de recuperación" : "Registrar actividad aeróbica"}</p>
          </div>
          <span class="chevron">›</span>
        </div>
      </div>
    `;

    const freeBannerHtml = `
      <div class="card card-clickable" id="btn-free-workout" style="margin-bottom:14px">
        <div class="card-row">
          <div class="card-icon">🆓</div>
          <div class="card-body">
            <h3>${active && active.isFree ? "Continuar entreno libre" : "Entreno libre"} ${active && active.isFree ? `<span class="badge">En curso</span>` : ""}</h3>
            <p>Sin rutina · añade ejercicios sobre la marcha</p>
          </div>
          <span class="chevron">›</span>
        </div>
      </div>
    `;

    if (!program) {
      // Primero: elegir programa con un botón grande por nombre.
      setTopbar("Entreno", "Elige programa");
      const programCards = PROGRAMS.map((pr) => {
        const list = programRoutines(pr);
        const hasActive = active && pr.routineIds.includes(active.routineId);
        return `
          <button type="button" class="card card-clickable program-card" data-program="${escapeHtml(pr.id)}" style="display:block;width:100%;text-align:left;font-family:inherit;color:inherit">
            <div class="card-row">
              <div class="card-icon"${pr.photo ? ' style="overflow:hidden;padding:0"' : ""}>${pr.photo ? `<img src="${pr.photo}" alt="" width="44" height="44" style="width:100%;height:100%;object-fit:cover;display:block">` : pr.emoji}</div>
              <div class="card-body">
                <h3>${escapeHtml(pr.name)} ${hasActive ? `<span class="badge">En curso</span>` : ""}</h3>
                <p>${pr.weeks ? escapeHtml(pr.detail) : `${list.length} días · ${escapeHtml(pr.detail)}`}</p>
              </div>
              <span class="chevron">›</span>
            </div>
          </button>`;
      }).join("");
      // Red de seguridad: ninguna rutina queda inalcanzable si algún día se añade una nueva.
      const grouped = new Set(PROGRAMS.flatMap((pr) => pr.routineIds));
      const orphans = routines.filter((r) => !grouped.has(r.id));
      main.innerHTML = `
        <p class="section-label">Programas</p>
        ${programCards}
        ${orphans.length ? `<p class="section-label">Otras rutinas</p>${orphans.map((r) => routineCardHtml(r, active)).join("")}` : ""}
        ${customRoutinesHtml(active)}
        ${freeBannerHtml}
        ${cardioBannerHtml}
      `;
      $$(".program-card", main).forEach((el) => {
        el.onclick = () => {
          persistActiveSession();
          selectedProgramId = el.dataset.program;
          selectedWeekId = null;
          render();
        };
      });
    } else if (program.weeks && !program.weeks.some((w) => w.id === selectedWeekId)) {
      // Gustavo 4 días: primero elegir semana, cada una con sus días.
      setTopbar("Entreno", program.name, {
        back: () => {
          persistActiveSession();
          selectedProgramId = null;
          selectedWeekId = null;
          render();
        },
      });
      const weekCards = program.weeks.map((wk) => {
        const hasActive = active && wk.routineIds.includes(active.routineId);
        return `
          <button type="button" class="card card-clickable week-card" data-week="${escapeHtml(wk.id)}" style="display:block;width:100%;text-align:left;font-family:inherit;color:inherit">
            <div class="card-row">
              <div class="card-icon">📅</div>
              <div class="card-body">
                <h3>${escapeHtml(wk.name)} ${hasActive ? `<span class="badge">En curso</span>` : ""}</h3>
                <p>4 días · ${escapeHtml(wk.detail)}</p>
              </div>
              <span class="chevron">›</span>
            </div>
          </button>`;
      }).join("");
      main.innerHTML = `
        <button type="button" class="btn btn-ghost btn-block" id="btn-change-program" style="margin-bottom:14px">‹ Cambiar de programa</button>
        <p class="section-label">${escapeHtml(program.name)} · Elige semana</p>
        ${weekCards}
        ${freeBannerHtml}
        ${cardioBannerHtml}
      `;
      $("#btn-change-program", main).onclick = () => {
        persistActiveSession();
        selectedProgramId = null;
        selectedWeekId = null;
        render();
      };
      $$(".week-card", main).forEach((el) => {
        el.onclick = () => {
          persistActiveSession();
          selectedWeekId = el.dataset.week;
          render();
        };
      });
    } else {
      // Dentro de un programa (o de una semana): solo sus rutinas, con
      // vuelta clara a elegir otra semana u otro programa.
      const week = program.weeks
        ? program.weeks.find((w) => w.id === selectedWeekId)
        : null;
      setTopbar("Entreno", week ? `${program.name} · ${week.name}` : program.name, {
        back: () => {
          persistActiveSession();
          if (week) selectedWeekId = null;
          else selectedProgramId = null;
          render();
        },
      });
      const list = week
        ? week.routineIds.map((id) => routines.find((r) => r.id === id)).filter(Boolean)
        : programRoutines(program);
      const cards = list.map((r) => routineCardHtml(r, active)).join("");
      main.innerHTML = `
        <button type="button" class="btn btn-ghost btn-block" id="btn-change-program" style="margin-bottom:14px">${week ? "‹ Cambiar de semana" : "‹ Cambiar de programa"}</button>
        <p class="section-label">${escapeHtml(week ? `${program.name} · ${week.name}` : program.name)}</p>
        ${cards}
        ${freeBannerHtml}
        ${cardioBannerHtml}
      `;
      $("#btn-change-program", main).onclick = () => {
        persistActiveSession();
        if (week) selectedWeekId = null;
        else selectedProgramId = null;
        render();
      };
    }

    bindCustomRoutines(main);
    const cardioBtn = $("#btn-cardio-logger", main);
    if (cardioBtn) cardioBtn.onclick = () => openCardioLoggerModal();
    const freeBtn = $("#btn-free-workout", main);
    if (freeBtn) freeBtn.onclick = () => startFreeSession();

    $$(".routine-card", main).forEach((el) => {
      el.onclick = () => startSession(el.dataset.id);
    });
  }

  function routineEmoji(id) {
    const map = {
      "tiron-lunes": "🏋️",
      "empuje-martes": "💪",
      "pierna-a-miercoles": "🦵",
      "torso-viernes": "🔥",
      "pierna-b-sabado": "🦵",
      "gluteo-cadena-posterior-lunes": "🍑",
      "torso-estetico-brazos-martes": "💪",
      "cuadriceps-gluteo-miercoles": "🦵",
      "torso-funcional-core-jueves": "🔥",
      "gluteo-maximo-pierna-viernes": "🍑",
      "fase2-lunes": "🏋️",
      "fase2-martes": "🦵",
      "fase2-miercoles-cardio": "🏃‍♂️",
      "fase2-jueves": "💪",
      "fase2-viernes": "🔥",
      "fase2-sabado": "🦵",
      "fase2-domingo-cardio": "🏃‍♂️",
    };
    if (id.startsWith("g4-")) {
      if (id.endsWith("-lunes")) return "🏋️";
      if (id.endsWith("-martes")) return "🦵";
      if (id.endsWith("-jueves")) return "💪";
      if (id.endsWith("-viernes")) return "🔥";
    }
    return map[id] || "📋";
  }

  // ——— Live session (Hevy-style) helpers ———
  let liveDurationInterval = null;
  function startLiveDurationTimer() {
    if (liveDurationInterval) clearInterval(liveDurationInterval);
    updateLiveDuration();
    liveDurationInterval = setInterval(updateLiveDuration, 1000);
  }
  function stopLiveDurationTimer() {
    if (liveDurationInterval) {
      clearInterval(liveDurationInterval);
      liveDurationInterval = null;
    }
  }
  function updateLiveDuration() {
    const el = document.getElementById("hevy-live-duration");
    const sess = store.activeSession;
    if (!el || !sess || !sess.startedAt) return;
    resumeSessionClock(sess);
    const elapsedMs = sessionDurationMs(sess);
    const totalSec = Math.max(0, Math.floor(elapsedMs / 1000));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) el.textContent = `${h}h ${m}m ${s}s`;
    else if (m > 0) el.textContent = `${m}m ${s}s`;
    else el.textContent = `${s}s`;
  }

  function getLiveSessionStats(sess) {
    let volume = 0;
    let setsDone = 0;
    let totalSets = 0;
    let workingSetsDone = 0;
    let workingVolume = 0;
    if (sess && sess.exercises) {
      for (const exData of Object.values(sess.exercises)) {
        if (exData && exData.sets) {
          totalSets += exData.sets.length;
          for (const s of exData.sets) {
            if (s.done) {
              setsDone++;
              const w = Number(s.weight) || 0;
              const r = Number(s.reps) || 0;
              const setVol = w * r;
              volume += setVol;
              if (s.type !== "warmup") {
                workingSetsDone++;
                workingVolume += setVol;
              }
            }
          }
        }
      }
    }
    return { volume, setsDone, totalSets, workingSetsDone, workingVolume };
  }

  function refreshLiveStatsDom() {
    const sess = store.activeSession;
    if (!sess) return;
    const stats = getLiveSessionStats(sess);
    const volEl = document.getElementById("hevy-live-volume");
    const setsEl = document.getElementById("hevy-live-sets");
    if (volEl) volEl.textContent = `${fmtWeight(stats.volume)} kg`;
    if (setsEl) {
      setsEl.textContent =
        stats.workingSetsDone < stats.setsDone
          ? `${stats.setsDone} (${stats.workingSetsDone} ef.)`
          : `${stats.setsDone}`;
    }
  }

  function getPreviousSetData(exId, setIdx) {
    if (store.history && store.history.length > 0) {
      for (const hist of store.history) {
        if (!hist.exercises) continue;
        const found = hist.exercises.find((e) => e.exerciseId === exId);
        if (found && found.sets && found.sets.length > 0) {
          if (found.sets[setIdx]) return found.sets[setIdx];
          return found.sets[found.sets.length - 1];
        }
      }
    }
    const stored = store.lastByExercise[exId];
    if (stored && (stored.weight != null || stored.reps != null)) {
      return stored;
    }
    return null;
  }

  function formatAnteriorCell(prev) {
    if (!prev || (prev.weight == null && prev.reps == null)) {
      return `<span class="hevy-prev-empty">—</span>`;
    }
    const w = prev.weight != null ? `${fmtWeight(prev.weight)}kg` : "—";
    const r = prev.reps != null ? ` × ${escapeHtml(prev.reps)}` : "";
    const rir = prev.rir != null ? `<span class="hevy-prev-sub">@ ${escapeHtml(prev.rir)} rir</span>` : "";
    const rpe = prev.rpe != null ? `<span class="hevy-prev-sub">RPE ${escapeHtml(prev.rpe)}</span>` : "";
    return `<div class="hevy-prev-main">${w}${r}</div>${rir}${rpe}`;
  }

  function fmtRestSecs(totalSecs) {
    const s = Math.round(Number(totalSecs) || 90);
    const m = Math.floor(s / 60);
    const rem = s % 60;
    if (m > 0 && rem > 0) return `${m}min ${rem}s`;
    if (m > 0) return `${m}min 0s`;
    return `${rem}s`;
  }

  // Pinta/quita las etiquetas 🏆 según el estado ya recalculado.
  function refreshPRTagsDom(exId) {
    const sess = store.activeSession;
    if (!sess || !sess.exercises[exId] || typeof document === "undefined") return;
    sess.exercises[exId].sets.forEach((set, idx) => {
      const row = document.getElementById(`hevy-row-${exId}-${idx}`);
      if (!row) return;
      const tag = row.querySelector(".hevy-pr-tag");
      if (set.isPR && !tag) {
        const serieCol = row.querySelector(".col-serie");
        if (serieCol) {
          const prTag = document.createElement("span");
          prTag.className = "hevy-pr-tag";
          prTag.textContent = "🏆 PR";
          serieCol.appendChild(prTag);
        }
      } else if (!set.isPR && tag) {
        tag.remove();
      }
    });
  }

  function commitHevyInput(exId, setIdx, field, rawValue, opts = {}) {
    const sess = store.activeSession;
    if (!sess || !sess.exercises[exId] || !sess.exercises[exId].sets[setIdx]) return false;
    const set = sess.exercises[exId].sets[setIdx];
    ensureSetShape(set);
    // Vaciar el campo también se guarda (queda sin valor), no resucita el
    // anterior, y cuenta como manual: la precarga no lo vuelve a rellenar.
    if (String(rawValue ?? "").trim() === "") {
      if (set[field] == null) return true; // sin cambio: no marca manual
      set[field] = null;
      if (field === "weight") set.autoWeight = false;
      if (field === "reps") set.autoReps = false;
      recalculateExercisePRs(exId, sess.exercises[exId].sets, sessionExerciseObj(sess, exId));
      saveStore();
      refreshPRTagsDom(exId);
      refreshLiveStatsDom();
      return true;
    }
    const parsed = validateLiveValue(field, rawValue);
    if (!parsed.ok) {
      if (!opts.silent) toast(liveValueError(field));
      return false;
    }
    // Mismo valor que ya había (p. ej. volcar la pantalla al navegar): no
    // convierte lo precargado en manual.
    if (set[field] === parsed.value) return true;
    set[field] = parsed.value;
    if (field === "weight") set.autoWeight = false;
    if (field === "reps") set.autoReps = false;
    // Editar peso/reps de una serie hecha recalcula su 🏆 (bajarla lo limpia).
    recalculateExercisePRs(exId, sess.exercises[exId].sets, sessionExerciseObj(sess, exId));
    saveStore();
    refreshPRTagsDom(exId);
    refreshLiveStatsDom();
    return true;
  }

  function updateChipDoneState(exId) {
    const chip = document.querySelector(`.hevy-chip[data-ex="${exId}"]`);
    if (!chip) return;
    const sess = store.activeSession;
    if (!sess || !sess.exercises[exId]) return;
    const sets = sess.exercises[exId].sets;
    const allDone = sets.length > 0 && sets.every((st) => st.done);
    chip.classList.toggle("done", allDone);
  }

  function toggleSetDone(exId, sIdx, main) {
    const sess = store.activeSession;
    if (!sess || !sess.exercises[exId] || !sess.exercises[exId].sets[sIdx]) return;
    const setsList = sess.exercises[exId].sets;
    const set = setsList[sIdx];
    ensureSetShape(set);
    const routine = routines.find((r) => r.id === sess.routineId);
    const exList = sess.exerciseList || (routine ? routine.exercises : []);
    const exIdx = exList.findIndex((e) => e.id === exId);
    const exObj = exIdx >= 0 ? exList[exIdx] : sessionExerciseObj(sess, exId);
    const rowEl = document.getElementById(`hevy-row-${exId}-${sIdx}`);
    sess.currentExId = exId;

    if (set.done) {
      set.done = false;
      // Desmarcar limpia la etiqueta 🏆 (y puede devolverla a otra serie).
      recalculateExercisePRs(exId, setsList, exObj);
      saveStore();
      if (rowEl) {
        rowEl.classList.remove("is-done");
        const b = rowEl.querySelector(".hevy-set-badge");
        if (b) b.classList.remove("done");
        const c = rowEl.querySelector(".hevy-check-btn");
        if (c) c.classList.remove("checked");
      }
      refreshPRTagsDom(exId);
      refreshLiveStatsDom();
      updateChipDoneState(exId);
      return;
    }

    const optionalWeight = isOptionalWeightExercise(exObj);
    // Rellenar solo lo vacío y no tocado a mano (vaciar a mano se respeta).
    if ((set.weight == null || set.weight === "") && set.autoWeight !== false) {
      if (optionalWeight && sIdx === 0 && !getLastDoneWorkingSet(exId, sess, sIdx)) {
        set.weight = 0;
      } else {
        const prev = getPreviousSetData(exId, sIdx);
        const sug = suggestWeight(getLastDoneWorkingSet(exId, sess, sIdx));
        if (sug && sug.weight != null) set.weight = sug.weight;
        else if (prev && prev.weight != null) set.weight = prev.weight;
        else if (optionalWeight) set.weight = 0;
      }
      set.autoWeight = true;
      const kgIn = rowEl ? rowEl.querySelector(".input-kg") : null;
      if (kgIn && set.weight != null) kgIn.value = editableValue("weight", set.weight);
    }
    if ((set.reps == null || set.reps === "") && set.autoReps !== false) {
      const prev = getPreviousSetData(exId, sIdx);
      if (prev && prev.reps != null) set.reps = prev.reps;
      else if (exObj && exObj.repsMin != null) set.reps = exObj.repsMin;
      set.autoReps = true;
      const repsIn = rowEl ? rowEl.querySelector(".input-reps") : null;
      if (repsIn && set.reps != null) repsIn.value = editableValue("reps", set.reps);
    }

    if (set.weight == null || set.reps == null) {
      toast(optionalWeight ? "Introduce las reps" : "Introduce peso y reps");
      saveStore();
      return;
    }

    // Cordura: bloquea imposibles y confirma desviaciones grandes.
    const refSet = getLastDoneWorkingSet(exId, sess, sIdx) || getPreviousSetData(exId, sIdx);
    const isBackOffSet = !!(exObj && exObj.hasBackOff && sIdx > 0);
    const sanity = sanityCheckSet({
      weight: set.weight,
      reps: set.reps,
      refWeight: refSet ? refSet.weight : null,
      type: isBackOffSet ? "drop" : set.type,
      optionalWeight,
      repsMax: exObj ? exObj.repsMax : null,
    });
    if (sanity.error) {
      toast(sanity.error);
      saveStore();
      return;
    }
    if (sanity.confirm && !confirm(sanity.confirm)) {
      saveStore();
      return;
    }

    set.done = true;
    const recalc = recalculateExercisePRs(exId, setsList, exObj);
    const isNewPR = recalc.prs.includes(sIdx);

    if (rowEl) {
      rowEl.classList.add("is-done");
      const b = rowEl.querySelector(".hevy-set-badge");
      if (b) b.classList.add("done");
      const c = rowEl.querySelector(".hevy-check-btn");
      if (c) c.classList.add("checked");
    }
    refreshPRTagsDom(exId);

    // Precargar la siguiente serie sin pisar lo tecleado a mano en ella:
    // peso y reps se precargan por separado según su marca auto/manual.
    if (sIdx + 1 < setsList.length) {
      const nxt = setsList[sIdx + 1];
      ensureSetShape(nxt);
      if (nxt && !nxt.done) {
        const step = progressionStep(exObj, set.weight);
        if (nxt.weight == null || nxt.autoWeight) {
          if (nxt.type === "drop" && Number(set.weight) > 0) {
            // Descendente: 25 % menos (dentro del 20-30 % de la nota),
            // redondeado al paso del ejercicio.
            nxt.weight = Math.max(step, Math.round((Number(set.weight) * 0.75) / step) * step);
            nxt.weight = roundWeight(nxt.weight);
          } else if (sIdx === 0 && exObj && exObj.hasBackOff && Number(set.weight) > 0) {
            // Back-off: -10 % como dicen las notas de la rutina.
            nxt.weight = Math.max(step, Math.round((Number(set.weight) * 0.9) / step) * step);
            nxt.weight = roundWeight(nxt.weight);
          } else {
            nxt.weight = set.weight;
          }
          nxt.autoWeight = true;
          const nextRow = document.getElementById(`hevy-row-${exId}-${sIdx + 1}`);
          const nKg = nextRow ? nextRow.querySelector(".input-kg") : null;
          if (nKg) nKg.value = editableValue("weight", nxt.weight);
        }
        if (nxt.reps == null || nxt.autoReps) {
          nxt.reps = sIdx === 0 && exObj && exObj.hasBackOff && exObj.backOffRepsMin != null
            ? exObj.backOffRepsMin
            : set.reps;
          nxt.autoReps = true;
          const nextRow = document.getElementById(`hevy-row-${exId}-${sIdx + 1}`);
          const nReps = nextRow ? nextRow.querySelector(".input-reps") : null;
          if (nReps) nReps.value = editableValue("reps", nxt.reps);
        }
      }
    }

    const serieGuardada = saveStore();
    refreshLiveStatsDom();
    updateChipDoneState(exId);
    // Un solo aviso: el de récord no queda tapado por «Serie completada»,
    // y ninguno de éxito si el guardado falló.
    if (serieGuardada && isNewPR) {
      try {
        if ("vibrate" in navigator) navigator.vibrate([100, 50, 100]);
      } catch (e) {}
      toast(`🏆 ¡Nuevo récord personal en ${exObj ? exObj.name : findExerciseName(exId)}! (1RM: ${calc1RM(set.weight, set.reps)} kg)`);
    } else if (serieGuardada) {
      toast("Serie completada ✓");
    }

    // Superserie: salto al siguiente ejercicio del grupo (scroll y
    // foco en su botón de completar, sin abrir el teclado).
    const jump = nextSupersetTarget(exList, exIdx, sess.exercises, sIdx);
    if (jump) {
      sess.currentExId = jump.exId;
      saveStore();
      const card = document.getElementById(`hevy-ex-${jump.exId}`);
      if (card) {
        card.scrollIntoView({ behavior: "smooth", block: "start" });
        const targetRow = document.getElementById(`hevy-row-${jump.exId}-${jump.setIdx}`);
        const check = targetRow ? targetRow.querySelector(".hevy-check-btn") : null;
        if (check) setTimeout(() => check.focus({ preventScroll: true }), 350);
      }
    }

    // Descanso: no tras la última serie, no en mitad de superserie y no
    // antes de la descendente.
    if (hevySettingsOf(store).autoRest && shouldStartRest(exList, exIdx, setsList, sIdx)) {
      unlockAudio();
      const restSecs = getRestSecsForExercise(exId);
      startRestTimer(restSecs, exId, exObj ? exObj.name : findExerciseName(exId));
      wireRestBanner(main);
    }
  }

  function addSetToExercise(exId, main) {
    const sess = store.activeSession;
    if (!sess || !sess.exercises[exId]) return;
    const sets = sess.exercises[exId].sets;
    const last = sets[sets.length - 1];
    sets.push({
      type: "normal",
      weight: last ? last.weight : null,
      reps: last ? last.reps : null,
      rir: last ? last.rir : null,
      rpe: null,
      done: false,
      autoWeight: true,
      autoReps: true,
      isPR: false,
    });
    sess.currentExId = exId;
    saveStore();
    renderSession(main);
  }

  // ——— Live session (Hevy-style view) ———
  function renderSession(main) {
    const sess = store.activeSession;
    const routine = routines.find((r) => r.id === selectedRoutineId || (sess && r.id === sess.routineId)) ||
      (sess && sess.exerciseList
        ? { id: sess.routineId, name: sess.routineName || "Entreno libre", exercises: sess.exerciseList || [] }
        : null);
    if (!sess || !routine) {
      stopLiveDurationTimer();
      setLiveMode(false);
      view = "entreno";
      renderEntreno(main);
      return;
    }
    ensureSessionStartedAt(sess);

    if (!sess.exerciseList) {
      sess.exerciseList = routine.exercises.map((e) => ({ ...e }));
    }
    const routineExercises = sess.exerciseList;

    // Ensure session exercises structure
    for (const ex of routineExercises) {
      if (!sess.exercises[ex.id]) {
        sess.exercises[ex.id] = buildInitialExerciseData(ex);
      }
      const data = sess.exercises[ex.id];
      if (data.notes == null) data.notes = "";
      data.sets.forEach(ensureSetShape);
      // Etiquetas 🏆 siempre según la definición única (limpia las viejas).
      recalculateExercisePRs(ex.id, data.sets, ex);
    }

    startLiveDurationTimer();

    const liveStats = getLiveSessionStats(sess);
    const chipsHtml = routineExercises
      .map((e, idx) => {
        const ep = exerciseProgress(sess, e.id);
        const done = ep.done === ep.total && ep.total > 0;
        return `<button type="button" class="hevy-chip ${done ? "done" : ""}" data-ex="${escapeHtml(e.id)}">${idx + 1}. ${escapeHtml(shortExName(e.name))}</button>`;
      })
      .join("");

    const exercisesHtml = routineExercises
      .map((ex, exIdx) => {
        const data = sess.exercises[ex.id];
        const repsTarget = fmtRepsTarget(ex);
        const restSecs = getRestSecsForExercise(ex.id);
        const ssBlock = supersetBlock(routineExercises, exIdx);
        const isSuperset = !!ssBlock;
        const supersetTag = isSuperset
          ? `<div class="hevy-superset-tag" style="color:${ssBlock.color};border-color:${ssBlock.color};background:${ssBlock.color}2e"><span class="badge-icon">⚡</span> SUPERSERIE ${escapeHtml(ssBlock.label)}</div>`
          : "";

        const prevFirst = getPreviousSetData(ex.id, 0);
        const overloadSug = getProgressionTarget(ex, prevFirst);
        // Regla de las dos semanas: si toca subir, este aviso manda y
        // sustituye a la sugerencia de progresión para no duplicarla.
        const weightUp = getWeightUpNotice(ex);
        const overloadHtml = weightUp
          ? `<div class="hevy-progressive-pill hevy-weight-up-pill">⬆️ Toca subir de peso · 2 semanas a ${escapeHtml(fmtWeight(weightUp.weight))} kg con las reps al tope · prueba ${escapeHtml(fmtWeight(weightUp.nextWeight))} kg</div>`
          : overloadSug.isOverload
            ? `<div class="hevy-progressive-pill">${escapeHtml(overloadSug.short)}</div>`
            : "";

        const setsHtml = data.sets
          .map((set, sIdx) => {
            const prev = getPreviousSetData(ex.id, sIdx);
            const prevHtml = formatAnteriorCell(prev);
            const placeholderWeight = prev && prev.weight != null ? editableValue("weight", prev.weight) : "—";
            const expectedReps =
              ex.setReps && ex.setReps[sIdx] != null
                ? ex.setReps[sIdx]
                : sIdx === 0
                  ? (ex.repsMin != null ? ex.repsMin : 8)
                  : (ex.hasBackOff && ex.backOffRepsMin != null ? ex.backOffRepsMin : (ex.repsMin != null ? ex.repsMin : 10));
            const placeholderReps =
              prev && prev.reps != null
                ? String(prev.reps)
                : String(expectedReps);

            let badgeText = String(sIdx + 1);
            let badgeCls = "";
            if (set.type === "warmup") {
              badgeText = "W";
              badgeCls = "is-warmup";
            } else if (set.type === "drop") {
              badgeText = "D";
              badgeCls = "is-drop";
            } else if (set.type === "failure") {
              badgeText = "F";
              badgeCls = "is-failure";
            }

            return `
              <div class="hevy-tr hevy-row ${set.done ? "is-done" : ""}" id="hevy-row-${escapeHtml(ex.id)}-${sIdx}">
                <div class="col-serie">
                  <button type="button" class="hevy-set-badge ${badgeCls} ${set.done ? "done" : ""}"
                    data-ex="${escapeHtml(ex.id)}" data-set="${sIdx}" title="Tipo de serie o eliminar serie">${badgeText}</button>
                  ${set.isPR ? `<span class="hevy-pr-tag">🏆 PR</span>` : ""}
                </div>
                <div class="col-anterior">
                  <button type="button" class="hevy-prev-btn" data-ex="${escapeHtml(ex.id)}" data-set="${sIdx}"
                    ${prev && (prev.weight != null || prev.reps != null) ? "" : "disabled"}
                    title="Copiar peso y reps de la vez anterior" aria-label="Copiar anterior a esta serie">${prevHtml}</button>
                </div>
                <div class="col-kg">
                  <input type="text" inputmode="decimal" autocomplete="off" class="hevy-table-input input-kg"
                    data-ex="${escapeHtml(ex.id)}" data-set="${sIdx}" data-field="weight"
                    placeholder="${escapeHtml(placeholderWeight)}"
                    value="${escapeHtml(editableValue("weight", set.weight))}" />
                </div>
                <div class="col-reps">
                  <input type="text" inputmode="numeric" autocomplete="off" class="hevy-table-input input-reps"
                    data-ex="${escapeHtml(ex.id)}" data-set="${sIdx}" data-field="reps"
                    placeholder="${escapeHtml(placeholderReps)}"
                    value="${escapeHtml(editableValue("reps", set.reps))}" />
                </div>
                <div class="col-rir">
                  <input type="text" inputmode="numeric" autocomplete="off" class="hevy-table-input input-rir"
                    data-ex="${escapeHtml(ex.id)}" data-set="${sIdx}" data-field="rir"
                    placeholder="—" aria-label="RIR (opcional)"
                    value="${escapeHtml(editableValue("rir", set.rir))}" />
                </div>
                <div class="col-rpe">
                  <input type="text" inputmode="decimal" autocomplete="off" class="hevy-table-input input-rpe"
                    data-ex="${escapeHtml(ex.id)}" data-set="${sIdx}" data-field="rpe"
                    placeholder="—" aria-label="RPE 6 a 10 (opcional)"
                    value="${escapeHtml(editableValue("rpe", set.rpe))}" />
                </div>
                <div class="col-check">
                  <button type="button" class="hevy-check-btn ${set.done ? "checked" : ""}"
                    data-ex="${escapeHtml(ex.id)}" data-set="${sIdx}" aria-label="Completar serie ${sIdx + 1}">
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6L9 17l-5-5"/></svg>
                  </button>
                </div>
              </div>`;
          })
          .join("");

        return `
          <section class="hevy-card ${isSuperset ? "is-superset" : ""}" id="hevy-ex-${escapeHtml(ex.id)}"${isSuperset ? ` style="border-left:4px solid ${ssBlock.color}"` : ""}>
            ${supersetTag}
            <div class="hevy-ex-header">
              <div class="hevy-ex-avatar">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <path d="M6 5v14M18 5v14M2 9v6M22 9v6M2 12h20"/>
                </svg>
              </div>
              <h2 class="hevy-ex-title" data-ex="${escapeHtml(ex.id)}" style="cursor:pointer" title="Ver historial y gráfica">${escapeHtml(ex.name)}</h2>
              <button type="button" class="hevy-menu-btn" data-ex="${escapeHtml(ex.id)}" aria-label="Opciones">⋮</button>
            </div>

            <div class="hevy-pills-row">
              <button type="button" class="hevy-pill btn-hevy-rest-toggle" data-ex="${escapeHtml(ex.id)}">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>
                <span class="hevy-rest-pill-text">Descanso: ${escapeHtml(fmtRestSecs(restSecs))}</span>
              </button>
              <button type="button" class="hevy-pill btn-hevy-notes-toggle" data-ex="${escapeHtml(ex.id)}">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
                <span>Nota</span>
              </button>
              <button type="button" class="hevy-pill btn-hevy-pinned-toggle ${(store.pinnedNotes || {})[ex.id] ? "is-pinned" : ""}" data-ex="${escapeHtml(ex.id)}">
                <span>📌 Nota fijada${(store.pinnedNotes || {})[ex.id] ? " ✓" : ""}</span>
              </button>
              <button type="button" class="hevy-pill btn-hevy-warmup" data-ex="${escapeHtml(ex.id)}">
                <span>🔥 Aproximación</span>
              </button>
              ${(() => { const pv = store.coach && store.coach.pain[ex.id]; const lv = pv && pv.level > 0 ? pv.level : null;
                return `<button type="button" class="hevy-pill btn-hevy-pain-toggle ${lv ? "is-pain" : ""}" data-ex="${escapeHtml(ex.id)}" aria-label="Registrar dolor en ${escapeHtml(ex.name)}"><span>🤕 Dolor${lv ? ` ${lv}/3` : ""}</span></button>`; })()}
              ${overloadHtml}
            </div>

            <div class="hevy-rest-panel hidden" id="hevy-rest-panel-${escapeHtml(ex.id)}">
              <span class="hevy-rest-panel-title">Descanso entre series</span>
              <div class="hevy-rest-presets">
                <button type="button" class="hevy-rest-preset" data-ex="${escapeHtml(ex.id)}" data-secs="60">60s</button>
                <button type="button" class="hevy-rest-preset" data-ex="${escapeHtml(ex.id)}" data-secs="90">90s</button>
                <button type="button" class="hevy-rest-preset" data-ex="${escapeHtml(ex.id)}" data-secs="120">2m</button>
                <button type="button" class="hevy-rest-preset" data-ex="${escapeHtml(ex.id)}" data-secs="180">3m</button>
                <button type="button" class="hevy-rest-preset" data-ex="${escapeHtml(ex.id)}" data-secs="240">4m</button>
              </div>
            </div>

            <div class="hevy-pain-panel hidden" id="hevy-pain-panel-${escapeHtml(ex.id)}">
              ${[["pain", "Dolor"], ["jointFatigue", "Fatiga articular"]].map(([kind, label]) => {
                const cur = store.coach && store.coach[kind][ex.id] ? store.coach[kind][ex.id].level : null;
                return `<div class="hevy-q03-row"><span class="hevy-q03-label">${label}</span>
                  <div class="q03-row" role="group" aria-label="${label} en ${escapeHtml(ex.name)}, 0 a 3">
                    ${[0,1,2,3].map((n) => `<button type="button" class="q03-btn hevy-q03-btn ${cur === n ? "is-on" : ""}" data-kind="${kind}" data-ex="${escapeHtml(ex.id)}" data-name="${escapeHtml(ex.name)}" data-val="${n}" aria-pressed="${cur === n}">${n}</button>`).join("")}
                  </div></div>`;
              }).join("")}
              <p class="hevy-pain-hint">Un toque y guardado. 0 = sin dolor. Opcional, no bloquea nada.</p>
            </div>

            <div class="hevy-notes-wrap ${data.notes ? "" : "hidden"}" id="hevy-notes-wrap-${escapeHtml(ex.id)}">
              <textarea class="hevy-notes-input" data-ex="${escapeHtml(ex.id)}" placeholder="Nota de hoy para este ejercicio..." rows="2">${escapeHtml(data.notes || "")}</textarea>
            </div>
            ${(store.pinnedNotes || {})[ex.id] ? `<p class="hevy-pinned-note">📌 ${escapeHtml(store.pinnedNotes[ex.id])}</p>` : ""}
            <div class="hevy-pinned-panel hidden" id="hevy-pinned-panel-${escapeHtml(ex.id)}">
              <textarea class="hevy-pinned-input" data-ex="${escapeHtml(ex.id)}" rows="2"
                placeholder="Nota fijada: se guarda para este ejercicio en todas las sesiones">${escapeHtml((store.pinnedNotes || {})[ex.id] || "")}</textarea>
              <div class="hevy-pinned-actions">
                <span class="text-muted" style="font-size:0.75rem">Se guarda sola al escribir. Vaciarla la borra.</span>
                <button type="button" class="hevy-pinned-delete" data-ex="${escapeHtml(ex.id)}">Borrar nota fijada</button>
              </div>
            </div>

            <div class="hevy-target-line">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/></svg>
              <span>${escapeHtml(ex.targetReps || `${data.sets.length}x${repsTarget || "8-12"}`)}</span>
              ${ex.rir != null ? `<span style="margin-left:8px;font-size:0.75rem;color:#a1a1aa">· RIR ${escapeHtml(ex.rir)}</span>` : ""}
            </div>

            <div class="hevy-table">
              <div class="hevy-tr hevy-th">
                <span class="col-serie">SERIE</span>
                <span class="col-anterior">ANTERIOR</span>
                <span class="col-kg btn-open-plate-calc" data-ex="${escapeHtml(ex.id)}" style="cursor:pointer" title="Abrir Calculadora de Discos">🏋️ KG <small style="color:#007aff;font-size:0.65rem">±</small></span>
                <span class="col-reps">REPS</span>
                <span class="col-rir">RIR</span>
                <span class="col-rpe">RPE</span>
                <span class="col-check">✓</span>
              </div>
              <div class="hevy-rows">
                ${setsHtml}
              </div>
              <button type="button" class="hevy-add-set-btn" data-ex="${escapeHtml(ex.id)}">+ Añadir Serie</button>
            </div>
          </section>`;
      })
      .join("");

    main.innerHTML = `
      <div class="hevy-screen ${hevySettingsOf(store).showRpe ? "" : "hide-rpe"}">
        <header class="hevy-topbar">
          <button type="button" class="hevy-circle-btn" id="hevy-btn-back" aria-label="Minimizar entreno">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>
          </button>
          <div class="hevy-title-wrap">
            <h1 class="hevy-title">${escapeHtml(routine.name || "Entreno")}</h1>
          </div>
          <div class="hevy-top-actions">
            <button type="button" class="hevy-circle-btn" id="hevy-btn-calc" title="Calculadora de discos" aria-label="Calculadora de discos">
              <span style="font-weight:700;font-size:0.85rem">±</span>
            </button>
            <button type="button" class="hevy-circle-btn" id="hevy-btn-timer" aria-label="Temporizador">
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M5 3L2 6M22 6l-3-3M10 2h4"/></svg>
            </button>
            <button type="button" class="hevy-finish-btn" id="hevy-btn-finish">Terminar</button>
          </div>
        </header>

        <div class="hevy-stats-bar">
          <div class="hevy-stat">
            <span class="hevy-stat-label">Duración</span>
            <span class="hevy-stat-value accent" id="hevy-live-duration">0s</span>
          </div>
          <div class="hevy-stat">
            <span class="hevy-stat-label">Volumen</span>
            <span class="hevy-stat-value" id="hevy-live-volume">${fmtWeight(liveStats.volume)} kg</span>
          </div>
          <div class="hevy-stat">
            <span class="hevy-stat-label">Series</span>
            <span class="hevy-stat-value" id="hevy-live-sets">${liveStats.workingSetsDone < liveStats.setsDone ? `${liveStats.setsDone} (${liveStats.workingSetsDone} ef.)` : liveStats.setsDone}</span>
          </div>
          <div class="hevy-stat-silhouette" aria-hidden="true">
            <svg width="34" height="28" viewBox="0 0 44 32" fill="none" stroke="#71717a" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="11" cy="5" r="3" />
              <path d="M5 11h12l-1 9h-3v7h-4v-7h-3z" />
              <path d="M5 11l-3 7M17 11l3 7" />
              <circle cx="33" cy="5" r="3" />
              <path d="M27 11h12l-1 9h-3v7h-4v-7h-3z" />
              <path d="M27 11l-3 7M39 11l3 7" />
            </svg>
          </div>
        </div>

        ${(() => { const r = (store.coach && store.coach.readiness[localDateKey()]) || {}; const a = coachReadinessAdvice(r); return a ? `<div class="coach-session-banner">${escapeHtml(a)} <span class="text-muted">(preparación de hoy, en Hoy)</span></div>` : `<div class="coach-session-banner text-muted">Preparación de hoy sin registrar (opcional): sueño, energía y dolor en Hoy, un toque por dato.</div>`; })()}
        <nav class="hevy-chips-nav" aria-label="Navegación de ejercicios">
          <div class="hevy-chips-row">
            ${chipsHtml}
          </div>
        </nav>

        <div class="hevy-exercises-list">
          ${routineExercises.length ? exercisesHtml : `<p class="empty-state" style="padding:20px">Entreno libre vacío: añade tu primer ejercicio.</p>`}
          ${sess.isFree ? `<button type="button" class="hevy-add-set-btn hevy-add-exercise-btn" id="hevy-btn-add-exercise">+ Añadir ejercicio</button>` : ""}
          <div class="hevy-bottom-actions">
            <button type="button" class="hevy-big-finish-btn" id="hevy-btn-big-finish">Terminar Entreno</button>
            <button type="button" class="hevy-cancel-btn" id="hevy-btn-cancel">Descartar Entreno</button>
          </div>
        </div>

        <!-- Floating Quick Weight Bar -->
        <div class="hevy-quick-bar hidden" id="hevy-quick-bar">
          <button type="button" class="quick-adj-btn" data-delta="-5">-5</button>
          <button type="button" class="quick-adj-btn" data-delta="-2.5">-2.5</button>
          <button type="button" class="quick-adj-btn" data-delta="-1.25">-1.25</button>
          <button type="button" class="quick-calc-btn" id="btn-quick-calc">± Discos</button>
          <button type="button" class="quick-adj-btn" data-delta="+1.25">+1.25</button>
          <button type="button" class="quick-adj-btn" data-delta="+2.5">+2.5</button>
          <button type="button" class="quick-adj-btn" data-delta="+5">+5</button>
        </div>

        ${restBannerHtml()}
      </div>
    `;

    updateLiveDuration();
    wireRestBanner(main);
    if (scrollToCurrentOnRender) {
      scrollToCurrentOnRender = false;
      const currentId = sess.currentExId || selectedExerciseId;
      const target = currentId ? document.getElementById(`hevy-ex-${currentId}`) : null;
      if (target) target.scrollIntoView({ block: "start" });
    }

    // Minimize / back to entreno: el entreno queda guardado tal cual y se
    // aterriza en la lista de su programa, con su progreso en la tarjeta.
    const backBtn = $("#hevy-btn-back", main);
    if (backBtn) {
      backBtn.onclick = () => {
        flushSessionInputs();
        stopLiveDurationTimer();
        setLiveMode(false);
        if (store.activeSession) {
          selectProgramForRoutine(store.activeSession.routineId);
        }
        selectedRoutineId = null;
        view = "entreno";
        tab = "entreno";
        render();
      };
    }

    // Finish session
    const finishAction = () => {
      stopLiveDurationTimer();
      requestFinishSession();
    };
    const finishBtn = $("#hevy-btn-finish", main);
    if (finishBtn) finishBtn.onclick = finishAction;
    const bigFinishBtn = $("#hevy-btn-big-finish", main);
    if (bigFinishBtn) bigFinishBtn.onclick = finishAction;

    // Discard session
    const cancelBtn = $("#hevy-btn-cancel", main);
    if (cancelBtn) {
      cancelBtn.onclick = () => {
        if (confirm("¿Descartar el entreno en curso? Se perderán las series no guardadas.")) {
          stopLiveDurationTimer();
          const prevSession = store.activeSession;
          store.activeSession = null;
          if (!saveStore()) {
            store.activeSession = prevSession;
            render();
            return;
          }
          releaseScreenWakeLock();
          clearRestTimer();
          toast("Entreno descartado");
          setLiveMode(false);
          view = "entreno";
          tab = "entreno";
          render();
        }
      };
    }

    // Timer top button
    const timerBtn = $("#hevy-btn-timer", main);
    if (timerBtn) {
      timerBtn.onclick = () => {
        if (restState.active || restState.readyFlash) {
          skipRestTimer();
        } else {
          startRestTimer(90, null, "Descanso");
          renderSession(main);
        }
      };
    }

    // Plate Calculator topbar button
    const calcBtn = $("#hevy-btn-calc", main);
    if (calcBtn) {
      calcBtn.onclick = () => {
        openPlateCalculatorModal(80);
      };
    }

    // Header table plate calc buttons
    $$(".btn-open-plate-calc", main).forEach((btn) => {
      btn.onclick = () => {
        const exId = btn.dataset.ex;
        const set0 = sess.exercises[exId]?.sets?.[0];
        const initial = set0 && set0.weight != null ? set0.weight : 80;
        openPlateCalculatorModal(initial, (chosenWeight) => {
          if (sess.exercises[exId] && sess.exercises[exId].sets.length > 0) {
            const firstSet = sess.exercises[exId].sets[0];
            firstSet.weight = chosenWeight;
            firstSet.autoWeight = false;
            recalculateExercisePRs(exId, sess.exercises[exId].sets, sessionExerciseObj(sess, exId));
            saveStore();
            renderSession(main);
            toast(`Peso fijado a ${chosenWeight} kg`);
          }
        });
      };
    });

    // Dolor / fatiga articular en la propia rutina: botón en la tarjeta
    // y un toque al nivel (0-3). Se guarda solo, sin formularios.
    $$(".btn-hevy-pain-toggle", main).forEach((btn) => {
      btn.onclick = () => {
        const panel = document.getElementById(`hevy-pain-panel-${btn.dataset.ex}`);
        if (panel) panel.classList.toggle("hidden");
      };
    });
    $$(".hevy-q03-btn", main).forEach((btn) => {
      btn.onclick = () => {
        store.coach = store.coach || defaultCoach();
        const kind = btn.dataset.kind;
        const exId = btn.dataset.ex;
        const val = Number(btn.dataset.val);
        const prev = store.coach[kind][exId] || {};
        if (val === 0) delete store.coach[kind][exId];
        else store.coach[kind][exId] = {
          level: val,
          name: btn.dataset.name || exId,
          since: prev.level > 0 && prev.since ? prev.since : localDateKey(),
        };
        if (!saveStore()) return;
        const panel = document.getElementById(`hevy-pain-panel-${exId}`);
        if (panel) panel.querySelectorAll(`.hevy-q03-btn[data-kind="${kind}"]`).forEach((b) => {
          const on = Number(b.dataset.val) === val;
          b.classList.toggle("is-on", on);
          b.setAttribute("aria-pressed", String(on));
        });
        if (kind === "pain") {
          const toggle = main.querySelector(`.btn-hevy-pain-toggle[data-ex="${exId}"]`);
          if (toggle) {
            toggle.classList.toggle("is-pain", val > 0);
            toggle.innerHTML = `<span>🤕 Dolor${val > 0 ? ` ${val}/3` : ""}</span>`;
          }
          toast(val > 0 ? `Dolor ${val}/3 guardado ✓` : "Sin dolor ✓");
        } else {
          toast(`Fatiga articular ${val}/3 guardada ✓`);
        }
      };
    });

    // Quick scroll chips
    $$(".hevy-chip", main).forEach((chip) => {
      chip.onclick = () => {
        sess.currentExId = chip.dataset.ex;
        saveStore();
        const target = document.getElementById(`hevy-ex-${chip.dataset.ex}`);
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      };
    });

    // Set badge clicks (Type picker: Normal, W, D, F)
    $$(".hevy-set-badge", main).forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        openSetTypePicker(btn.dataset.ex, Number(btn.dataset.set), main);
      };
    });

    // Checkmark completion buttons
    $$(".hevy-check-btn", main).forEach((btn) => {
      btn.onclick = () => {
        toggleSetDone(btn.dataset.ex, Number(btn.dataset.set), main);
      };
    });

    // Add set button
    $$(".hevy-add-set-btn", main).forEach((btn) => {
      btn.onclick = () => {
        addSetToExercise(btn.dataset.ex, main);
      };
    });

    // Exercise options menu (⋮)
    $$(".hevy-menu-btn", main).forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        openExerciseOptionsMenu(btn.dataset.ex, main);
      };
    });

    // Exercise title click -> Progression chart modal
    $$(".hevy-ex-title", main).forEach((title) => {
      title.onclick = () => {
        if (title.dataset.ex) openProgressionChartModal(title.dataset.ex);
      };
    });

    // Rest pill toggle & presets
    $$(".btn-hevy-rest-toggle", main).forEach((btn) => {
      btn.onclick = () => {
        const panel = document.getElementById(`hevy-rest-panel-${btn.dataset.ex}`);
        if (panel) panel.classList.toggle("hidden");
      };
    });
    $$(".hevy-rest-preset", main).forEach((btn) => {
      btn.onclick = () => {
        const exId = btn.dataset.ex;
        const secs = Number(btn.dataset.secs);
        saveRestSecsForExercise(exId, secs);
        const card = document.getElementById(`hevy-ex-${exId}`);
        if (card) {
          const pillText = card.querySelector(".hevy-rest-pill-text");
          if (pillText) pillText.textContent = `Descanso: ${fmtRestSecs(secs)}`;
          const panel = document.getElementById(`hevy-rest-panel-${exId}`);
          if (panel) panel.classList.add("hidden");
        }
        toast(`Descanso fijado a ${fmtRestSecs(secs)}`);
      };
    });

    // Notes pill toggle & input. La nota lleva la descripción del ejercicio
    // (en Gustavo 4 días, hasta ~734 caracteres): el cuadro crece hasta
    // enseñarla entera, sin scroll interno que la corte. Con la pastilla
    // «Nota» se puede ocultar como antes.
    const fitNotesTextarea = (tx) => {
      if (!tx || tx.offsetParent === null) return;
      tx.style.height = "auto";
      tx.style.height = `${tx.scrollHeight + 2}px`;
    };
    if (!window.__gfNotesResize) {
      window.__gfNotesResize = true;
      window.addEventListener("resize", () => {
        document.querySelectorAll(".hevy-notes-input").forEach(fitNotesTextarea);
      });
    }
    $$(".btn-hevy-notes-toggle", main).forEach((btn) => {
      btn.onclick = () => {
        const wrap = document.getElementById(`hevy-notes-wrap-${btn.dataset.ex}`);
        if (wrap) {
          wrap.classList.toggle("hidden");
          const tx = wrap.querySelector("textarea");
          if (tx && !wrap.classList.contains("hidden")) {
            fitNotesTextarea(tx);
            tx.focus();
          }
        }
      };
    });
    $$(".hevy-notes-input", main).forEach((tx) => {
      const exId = tx.dataset.ex;
      const saveNote = () => {
        if (sess && sess.exercises[exId]) {
          sess.exercises[exId].notes = tx.value;
          saveStore();
        }
      };
      fitNotesTextarea(tx);
      tx.addEventListener("input", () => {
        fitNotesTextarea(tx);
        saveNote();
      });
      tx.addEventListener("blur", saveNote);
    });

    // Anterior tocable: copia peso/reps previos a la serie actual.
    $$(".hevy-prev-btn", main).forEach((btn) => {
      btn.onclick = () => {
        const exId = btn.dataset.ex;
        const sIdx = Number(btn.dataset.set);
        const set = sess.exercises[exId] && sess.exercises[exId].sets[sIdx];
        const prev = getPreviousSetData(exId, sIdx);
        if (!set || !copyAnteriorToSet(set, prev)) return;
        sess.currentExId = exId;
        recalculateExercisePRs(exId, sess.exercises[exId].sets, sessionExerciseObj(sess, exId));
        saveStore();
        const row = document.getElementById(`hevy-row-${exId}-${sIdx}`);
        if (row) {
          const kg = row.querySelector(".input-kg");
          const reps = row.querySelector(".input-reps");
          if (kg && set.weight != null) kg.value = editableValue("weight", set.weight);
          if (reps && set.reps != null) reps.value = editableValue("reps", set.reps);
        }
        refreshPRTagsDom(exId);
        refreshLiveStatsDom();
        toast("Anterior copiado ✓");
      };
    });

    // Nota fijada por ejercicio: persiste entre sesiones, aparte de la
    // nota de hoy. Se guarda sola; vaciarla o Borrar la elimina.
    $$(".btn-hevy-pinned-toggle", main).forEach((btn) => {
      btn.onclick = () => {
        const panel = document.getElementById(`hevy-pinned-panel-${btn.dataset.ex}`);
        if (panel) {
          panel.classList.toggle("hidden");
          const tx = panel.querySelector("textarea");
          if (tx && !panel.classList.contains("hidden")) tx.focus();
        }
      };
    });
    $$(".hevy-pinned-input", main).forEach((tx) => {
      tx.addEventListener("input", () => {
        store.pinnedNotes = store.pinnedNotes || {};
        const clean = tx.value.trim();
        if (clean) store.pinnedNotes[tx.dataset.ex] = tx.value.slice(0, 1000);
        else delete store.pinnedNotes[tx.dataset.ex];
        saveStore();
      });
      tx.addEventListener("blur", () => {
        const y = window.scrollY;
        renderSession(main);
        window.scrollTo(0, y);
      });
    });
    $$(".hevy-pinned-delete", main).forEach((btn) => {
      btn.onclick = () => {
        store.pinnedNotes = store.pinnedNotes || {};
        delete store.pinnedNotes[btn.dataset.ex];
        saveStore();
        const y = window.scrollY;
        renderSession(main);
        window.scrollTo(0, y);
        toast("Nota fijada borrada ✓");
      };
    });

    // Aproximación y añadir ejercicio (entreno libre)
    $$(".btn-hevy-warmup", main).forEach((btn) => {
      btn.onclick = () => openWarmupModal(btn.dataset.ex, main);
    });
    const addExBtn = $("#hevy-btn-add-exercise", main);
    if (addExBtn) addExBtn.onclick = () => openAddExerciseModal(main);

    // Quick bar logic & Table inputs
    const quickBar = document.getElementById("hevy-quick-bar");
    let activeKgInput = null;

    if (quickBar) {
      $$(".quick-adj-btn", quickBar).forEach((btn) => {
        btn.onclick = (e) => {
          e.preventDefault();
          if (!activeKgInput) return;
          const delta = Number(btn.dataset.delta);
          const cur = parseWeight(activeKgInput.value) || 0;
          const updated = Math.max(0, Math.round((cur + delta) * 100) / 100);
          activeKgInput.value = editableValue("weight", updated);
          commitHevyInput(
            activeKgInput.dataset.ex,
            Number(activeKgInput.dataset.set),
            "weight",
            activeKgInput.value
          );
        };
      });

      const quickCalc = quickBar.querySelector("#btn-quick-calc");
      if (quickCalc) {
        quickCalc.onclick = (e) => {
          e.preventDefault();
          const cur = activeKgInput ? parseWeight(activeKgInput.value) : 80;
          openPlateCalculatorModal(cur || 80, (chosen) => {
            if (activeKgInput) {
              activeKgInput.value = editableValue("weight", chosen);
              commitHevyInput(
                activeKgInput.dataset.ex,
                Number(activeKgInput.dataset.set),
                "weight",
                activeKgInput.value
              );
            }
          });
        };
      }
    }

    // Table inputs: auto-save, focus handling for quick-bar, and Enter navigation
    $$(".hevy-table-input", main).forEach((input) => {
      const exId = input.dataset.ex;
      const setIdx = Number(input.dataset.set);
      const field = input.dataset.field;

      input.addEventListener("focus", () => {
        input.select();
        if (field === "weight") {
          activeKgInput = input;
          if (quickBar) quickBar.classList.remove("hidden");
        } else {
          if (quickBar) quickBar.classList.add("hidden");
        }
      });

      input.addEventListener("input", () => {
        commitHevyInput(exId, setIdx, field, input.value, { silent: true });
      });

      input.addEventListener("blur", () => {
        commitHevyInput(exId, setIdx, field, input.value);
        const setObj = sess.exercises[exId]?.sets[setIdx];
        if (setObj && setObj[field] != null) {
          input.value = editableValue(field, setObj[field]);
        }
      });

      input.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          commitHevyInput(exId, setIdx, field, input.value);
          const row = input.closest(".hevy-row");
          if (!row) return;
          if (field === "weight") {
            const nextIn = row.querySelector(".input-reps");
            if (nextIn) nextIn.focus();
          } else if (field === "reps") {
            const nextIn = row.querySelector(".input-rir");
            if (nextIn) nextIn.focus();
          } else if (field === "rir") {
            const nextIn = row.querySelector(".input-rpe");
            if (nextIn) nextIn.focus();
          } else {
            input.blur();
            if (quickBar) quickBar.classList.add("hidden");
          }
        }
      });
    });
  }

  // ——— Post-workout summary ———
  function renderSessionSummary(main) {
    const sess = store.activeSession;
    if (!sess) {
      setLiveMode(false);
      view = "entreno";
      tab = "entreno";
      renderEntreno(main);
      return;
    }
    ensureSessionStartedAt(sess);
    const summary = computeSessionSummary(sess);
    if (!summary.hasLogged) {
      view = "session";
      renderSession(main);
      return;
    }

    const dateTimeLabel = fmtDate(summary.endedAt);
    const durationLabel = fmtDuration(summary.durationMs);
    const volumeLabel = fmtWeight(summary.volume);
    const avgRirLabel =
      summary.avgRir != null
        ? summary.avgRir.toLocaleString("es-ES", {
            maximumFractionDigits: 1,
            minimumFractionDigits: summary.avgRir % 1 ? 1 : 0,
          })
        : null;

    let prHtml = "";
    if (summary.prs.length > 0) {
      const names = summary.prs
        .slice(0, 3)
        .map((p) => escapeHtml(shortExName(p.name)))
        .join(", ");
      const extra =
        summary.prs.length > 3 ? ` +${summary.prs.length - 3}` : "";
      prHtml = `
        <div class="summary-pr" role="status">
          <span class="summary-pr-badge">PR</span>
          <span class="summary-pr-text">${summary.prs.length} marca${
            summary.prs.length === 1 ? "" : "s"
          } · ${names}${extra}</span>
        </div>`;
    }

    const avgRirHtml =
      avgRirLabel != null
        ? `<div class="summary-stat card">
              <span class="summary-stat-label">RIR medio</span>
              <span class="summary-stat-value">${escapeHtml(avgRirLabel)}</span>
            </div>`
        : "";

    main.innerHTML = `
      <div class="live-screen summary-screen">
        <header class="live-header summary-header">
          <div class="live-nav">
            <button type="button" class="live-back" id="btn-summary-back" aria-label="Volver al entreno">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>
            </button>
            <div class="live-nav-title">
              <span class="live-nav-kicker">RESUMEN</span>
              <span class="live-nav-name">${escapeHtml(summary.routineName)}</span>
            </div>
          </div>
          <div class="live-progress-title">${escapeHtml(dateTimeLabel)}</div>
        </header>

        <div class="live-body summary-body">
          <div class="summary-hero card">
            <p class="summary-kudos">¡Entreno completado!</p>
            <h2 class="summary-routine">${escapeHtml(summary.routineName)}</h2>
            <p class="summary-when text-muted">${escapeHtml(dateTimeLabel)}</p>
          </div>

          <div class="summary-grid">
            <div class="summary-stat card">
              <span class="summary-stat-label">Duración</span>
              <span class="summary-stat-value">${escapeHtml(durationLabel)}</span>
            </div>
            <div class="summary-stat card">
              <span class="summary-stat-label">Series</span>
              <span class="summary-stat-value">${summary.setsDone}<span class="summary-stat-of">/${summary.setsTotal}</span></span>
            </div>
            <div class="summary-stat card">
              <span class="summary-stat-label">Volumen</span>
              <span class="summary-stat-value">${escapeHtml(volumeLabel)} <span class="summary-stat-unit">kg</span></span>
            </div>
            <div class="summary-stat card">
              <span class="summary-stat-label">Ejercicios</span>
              <span class="summary-stat-value">${summary.exercisesTouched}</span>
            </div>
            ${avgRirHtml}
            ${summary.avgRpe != null ? `<div class="summary-stat card">
              <span class="summary-stat-label">RPE medio</span>
              <span class="summary-stat-value">${escapeHtml(summary.avgRpe.toLocaleString("es-ES", { maximumFractionDigits: 1 }))}</span>
            </div>` : ""}
          </div>

          ${prHtml}

          <div class="summary-signals card">
            <p class="summary-signals-title">Señales de hoy <span class="text-muted">(opcional, un toque por dato)</span></p>
            ${[["soreness","Agujetas"],["pump","Congestión"],["performance","Rendimiento"]].map(([field, label]) => {
              const cur = store.coach && store.coach.signals[localDateKey()] ? store.coach.signals[localDateKey()][field] : null;
              return `<div class="hevy-q03-row"><span class="hevy-q03-label">${label}</span>
                <div class="q03-row" role="group" aria-label="${label} 0 a 3">
                  ${[0,1,2,3].map((n) => `<button type="button" class="q03-btn summary-q03-btn ${cur === n ? "is-on" : ""}" data-field="${field}" data-val="${n}" aria-pressed="${cur === n}">${n}</button>`).join("")}
                </div></div>`;
            }).join("")}
          </div>
        </div>

        <footer class="live-footer summary-footer">
          <button type="button" class="btn btn-primary btn-block" id="btn-summary-done">Listo</button>
        </footer>
      </div>
    `;

    const goBack = () => {
      persistActiveSession();
      view = "session";
      render();
    };
    const done = () => finishSession();

    $$(".summary-q03-btn", main).forEach((btn) => {
      btn.onclick = () => {
        store.coach = store.coach || defaultCoach();
        const today = localDateKey();
        const entry = store.coach.signals[today] || {};
        const val = Number(btn.dataset.val);
        entry[btn.dataset.field] = entry[btn.dataset.field] === val ? null : val;
        store.coach.signals[today] = entry;
        if (!saveStore()) return;
        main.querySelectorAll(`.summary-q03-btn[data-field="${btn.dataset.field}"]`).forEach((b) => {
          const on = entry[btn.dataset.field] === Number(b.dataset.val);
          b.classList.toggle("is-on", on);
          b.setAttribute("aria-pressed", String(on));
        });
      };
    });
    const back = $("#btn-summary-back");
    if (back) back.onclick = goBack;
    const listo = $("#btn-summary-done");
    if (listo) listo.onclick = done;
  }

  // ——— Comer ———
  // ——— Hevy completo: Progreso, Biblioteca y Ajustes ———
  // Vistas nuevas desde Hoy/Entreno, con las tarjetas y la paleta de
  // siempre. Nada de esto toca Comer ni las rutinas oficiales.
  function hevyData() {
    if (!store.hevy || typeof store.hevy !== "object") store.hevy = defaultHevy();
    const h = store.hevy;
    if (!Array.isArray(h.customExercises)) h.customExercises = [];
    if (!Array.isArray(h.folders)) h.folders = [];
    if (!Array.isArray(h.customRoutines)) h.customRoutines = [];
    if (!Array.isArray(h.measures)) h.measures = [];
    if (!Array.isArray(h.photos)) h.photos = [];
    h.settings = hevySettingsOf(store);
    return h;
  }
  function hevyUnit() { return hevyData().settings.unit; }
  function allLibraryExercises() {
    const byId = new Map();
    for (const r of routines) {
      for (const e of r.exercises || []) {
        if (!byId.has(e.id)) byId.set(e.id, { ...e, source: "rutina" });
      }
    }
    for (const e of hevyData().customExercises) {
      byId.set(e.id, { id: e.id, name: e.name, muscle: e.muscle,
        logType: e.logType, notes: e.notes, sets: 3, repsMin: 8,
        repsMax: 12, targetReps: "3x8-12", source: "propio" });
    }
    for (const h of store.history || []) {
      for (const e of h.exercises || []) {
        if (!byId.has(e.exerciseId)) {
          byId.set(e.exerciseId, { id: e.exerciseId, name: e.name || e.exerciseId,
            muscle: e.muscle || "", logType: e.logType, sets: 3, repsMin: 8,
            repsMax: 12, targetReps: "3x8-12", source: "historial" });
        }
      }
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name, "es"));
  }
  function libraryExerciseById(id) {
    return allLibraryExercises().find((e) => e.id === id) || null;
  }
  function downloadTextFile(name, text, type = "text/plain") {
    const blob = new Blob([text], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function copyOrShareText(title, text) {
    try {
      if (navigator.share) { await navigator.share({ title, text }); return "compartido"; }
    } catch (e) { if (e && e.name === "AbortError") return "cancelado"; }
    try {
      await navigator.clipboard.writeText(text);
      return "copiado";
    } catch (e) {
      return null;
    }
  }
  function rangeFromKey(key, now = new Date()) {
    const days = { "30d": 30, "3m": 92, "6m": 183, "1a": 366 }[key];
    if (!days) return new Date(0);
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1);
  }
  function barChartHtml(points, unitLabel) {
    if (!points.length) return `<p class="text-muted" style="font-size:0.85rem">Sin datos en este rango.</p>`;
    const max = Math.max(...points.map((p) => p.val), 1);
    return `<div class="hevy-bars" role="img" aria-label="Gráfica de barras ${escapeHtml(unitLabel)}">` +
      points.map((p) => `<div class="hevy-bar-col" title="${escapeHtml(p.label)}: ${escapeHtml(fmtWeight(p.val))} ${escapeHtml(unitLabel)}">
        <span class="hevy-bar-val">${escapeHtml(fmtWeight(p.val))}</span>
        <div class="hevy-bar" style="height:${Math.max(3, Math.round((p.val / max) * 100))}%"></div>
        <span class="hevy-bar-label">${escapeHtml(p.label)}</span></div>`).join("") + `</div>`;
  }
  function muscleBarsHtml(muscles) {
    const entries = Object.entries(muscles).sort((a, b) => b[1] - a[1]);
    if (!entries.length) return `<p class="text-muted" style="font-size:0.85rem">Sin series en este rango.</p>`;
    const total = entries.reduce((a, [, n]) => a + n, 0);
    const max = entries[0][1];
    return entries.map(([muscle, n]) => `
      <div class="vol-bar-item">
        <div class="vol-bar-labels"><span class="vol-muscle-name">${escapeHtml(muscle)}</span>
        <span class="vol-set-count"><strong>${n}</strong> series · ${Math.round((n / total) * 100)}%</span></div>
        <div class="vol-bar-track"><div class="vol-bar-fill fill-opt" style="width:${Math.round((n / max) * 100)}%"></div></div>
      </div>`).join("");
  }
  function muscleMapHtml() {
    const map = muscleMap7d(store.history);
    const byMuscle = Object.fromEntries(map.map((m) => [m.muscle, m]));
    const zone = (muscle, label, cls) => {
      const m = byMuscle[muscle] || { sets: 0, level: 0 };
      return `<div class="muscle-zone ${cls} level-${m.level}" title="${escapeHtml(muscle)}: ${m.sets} series en 7 días">
        <span>${escapeHtml(label)}</span><strong>${m.sets}</strong></div>`;
    };
    return `<div class="muscle-map">
      <div class="muscle-body"><p>Frente</p>
        ${zone("Hombros", "Hombros", "z-shoulders")}
        ${zone("Pecho", "Pecho", "z-chest")}
        ${zone("Bíceps", "Bíceps", "z-arms")}
        ${zone("Core / Abdomen", "Core", "z-core")}
        ${zone("Cuádriceps", "Cuádriceps", "z-legs")}
        ${zone("Gemelos", "Gemelos", "z-calves")}
      </div>
      <div class="muscle-body"><p>Espalda</p>
        ${zone("Hombros", "Hombros", "z-shoulders")}
        ${zone("Espalda", "Espalda", "z-back")}
        ${zone("Tríceps", "Tríceps", "z-arms")}
        ${zone("Core / Abdomen", "Lumbar/core", "z-core")}
        ${zone("Isquios / Glúteo", "Isquios/glúteo", "z-legs")}
        ${zone("Gemelos", "Gemelos", "z-calves")}
      </div>
    </div>
    <p class="pyramid-line text-muted">Series directas de los últimos 7 días (sin calentamiento). Más oscuro, más trabajo. Antebrazos: ${(byMuscle["Antebrazos"] || {}).sets || 0} · Cardio: ${(byMuscle["Cardio"] || {}).sets || 0} · Otros: ${(byMuscle["Otros"] || {}).sets || 0}.</p>`;
  }
  function periodReportHtml(title, summary, unit) {
    const top = summary.topExercises.map((e) =>
      `<p class="pyramid-line">• ${escapeHtml(e.name)}: ${escapeHtml(fmtWeightUnit(e.weight, unit))}×${e.reps} · 1RM est. ${escapeHtml(fmtWeightUnit(e.est1RM, unit))}</p>`).join("");
    return `<div class="weekly-volume-card pyramid-card">
      <p class="pyramid-line"><strong>${escapeHtml(title)}</strong></p>
      <p class="pyramid-line">${summary.sessions} entrenos de fuerza · ${summary.cardioSessions} cardio (${summary.cardioMinutes} min) · ${summary.sets} series</p>
      <p class="pyramid-line">Volumen: <strong>${escapeHtml(fmtWeightUnit(summary.volume, unit))}</strong> · Tiempo: ${escapeHtml(fmtDuration(summary.durationMs))}</p>
      ${summary.topMuscle ? `<p class="pyramid-line">Grupo más trabajado: ${escapeHtml(summary.topMuscle.muscle)} (${summary.topMuscle.sets} series)</p>` : ""}
      ${summary.bodyWeight ? `<p class="pyramid-line">Peso corporal: ${fmtBwWeight(summary.bodyWeight.first)} → ${fmtBwWeight(summary.bodyWeight.last)} kg (${summary.bodyWeight.delta >= 0 ? "+" : ""}${fmtBwWeight(summary.bodyWeight.delta)} kg, ${summary.bodyWeight.records} registros)</p>` : `<p class="pyramid-line text-muted">Sin peso corporal registrado en el periodo.</p>`}
      ${top ? `<p class="pyramid-line"><strong>Mejores marcas del periodo</strong></p>${top}` : ""}
    </div>`;
  }
  function renderProgreso(main) {
    setTopbar("Progreso", "Tus datos, sin inventar nada", {
      back: () => { view = "hoy"; tab = "hoy"; render(); },
    });
    const unit = hevyUnit();
    const now = new Date();
    const from = rangeFromKey(progressRange, now);
    const to = new Date(now.getTime() + 1000);
    const list = historyInRange(store.history, from, to);
    const strength = list.filter((h) => !h.isCardio);
    const summary = periodSummary(store.history, bodyWeights, from, to);
    const volumePoints = strength.slice(-24).map((h) => ({
      val: convertWeight(sessionVolumeKg(h), unit) || 0,
      label: fmtDateTiny(h.finishedAt),
    }));
    const weekPoints = [];
    const monday = startOfWeekMonday(now);
    for (let w = 11; w >= 0; w--) {
      const start = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - 7 * w);
      const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
      weekPoints.push({
        val: historyInRange(store.history, start, end).filter((h) => !h.isCardio).length,
        label: fmtDateTiny(start),
      });
    }
    const durationPoints = strength.slice(-24).map((h) => ({
      val: Math.round((Number(h.durationMs) || 0) / 60000),
      label: fmtDateTiny(h.finishedAt),
    }));
    const bwPoints = bodyWeights.filter((e) => parseLocalDate(e.date) >= from)
      .slice(-40).map((e) => ({ val: e.weight, date: fmtDateTiny(e.date) }));
    const streak = weeklyStreak(store.history, 3, now);
    const library = allLibraryExercises();
    const perfId = progressExerciseId && library.some((e) => e.id === progressExerciseId)
      ? progressExerciseId : (library[0] && library[0].id);
    const perf = perfId ? exercisePerformance(store.history, perfId) : null;
    const perfPoints = perf ? perf.sessions.slice(-24).map((s) => ({
      val: convertWeight(s.best1RM, unit) || 0, date: fmtDateTiny(s.date),
    })) : [];
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const prevMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const yearStart = new Date(now.getFullYear(), 0, 1);
    const prevYearStart = new Date(now.getFullYear() - 1, 0, 1);
    const monthSummary = periodSummary(store.history, bodyWeights, monthStart, to);
    const prevMonthSummary = periodSummary(store.history, bodyWeights, prevMonthStart, monthStart);
    const yearSummary = periodSummary(store.history, bodyWeights, yearStart, to);
    const prevYearSummary = periodSummary(store.history, bodyWeights, prevYearStart, yearStart);
    const compareLine = (label, a, b, fmt) => {
      const delta = a - b;
      return `<p class="pyramid-line">${escapeHtml(label)}: <strong>${escapeHtml(fmt(a))}</strong> frente a ${escapeHtml(fmt(b))} (${delta >= 0 ? "+" : ""}${escapeHtml(fmt(delta))})</p>`;
    };
    const cmpA = compareExerciseA || perfId;
    const cmpB = compareExerciseB || (library.find((e) => e.id !== cmpA) || {}).id;
    const perfA = cmpA ? exercisePerformance(store.history, cmpA) : null;
    const perfB = cmpB ? exercisePerformance(store.history, cmpB) : null;
    const exerciseOptions = (selected) => library.map((e) =>
      `<option value="${escapeHtml(e.id)}" ${e.id === selected ? "selected" : ""}>${escapeHtml(e.name)} · ${escapeHtml(classifyMuscle(e))}</option>`).join("");
    const measures = hevyData().measures;
    const lastMeasure = measures[measures.length - 1];
    const measureField = progressMeasureField;
    const measurePoints = measures.filter((m) => m.values[measureField] != null)
      .slice(-40).map((m) => ({ val: m.values[measureField], date: fmtDateTiny(m.date) }));
    const photos = hevyData().photos;
    const photoA = photos.find((p) => p.id === comparePhotoA) || photos[0];
    const photoB = photos.find((p) => p.id === comparePhotoB) || photos[photos.length - 1];
    const photoOptions = (selected) => photos.map((p) =>
      `<option value="${escapeHtml(p.id)}" ${selected && p.id === selected.id ? "selected" : ""}>${escapeHtml(p.date)}${p.note ? " · " + escapeHtml(p.note) : ""}</option>`).join("");
    const lastWorkout = (store.history || []).find((h) => !h.isCardio) || (store.history || [])[0];

    main.innerHTML = `
      <div class="hevy-range-row" role="group" aria-label="Rango de progreso">
        ${[["30d", "30 días"], ["3m", "3 meses"], ["6m", "6 meses"], ["1a", "1 año"], ["todo", "Todo"]]
          .map(([k, label]) => `<button type="button" class="hevy-range-btn ${progressRange === k ? "is-on" : ""}" data-range="${k}">${label}</button>`).join("")}
      </div>
      <div class="stat-grid">
        <div class="stat-pill"><div class="label">Entrenos</div><div class="value">${summary.sessions}</div>
          <div class="text-muted" style="font-size:0.75rem">+ ${summary.cardioSessions} cardio</div></div>
        <div class="stat-pill"><div class="label">Volumen</div><div class="value accent">${escapeHtml(fmtWeightUnit(summary.volume, unit))}</div>
          <div class="text-muted" style="font-size:0.75rem">${summary.sets} series efectivas</div></div>
        <div class="stat-pill"><div class="label">Constancia</div><div class="value">${streak.streak} sem.</div>
          <div class="text-muted" style="font-size:0.75rem">racha con 3+ entrenos · esta semana ${streak.thisWeek}</div></div>
        <div class="stat-pill"><div class="label">Tiempo</div><div class="value">${escapeHtml(fmtDuration(summary.durationMs))}</div>
          <div class="text-muted" style="font-size:0.75rem">en el rango elegido</div></div>
      </div>

      <p class="section-label" style="margin-top:16px">Volumen por entreno (${unit})</p>
      <div class="weekly-volume-card">${barChartHtml(volumePoints, unit)}</div>
      <p class="section-label" style="margin-top:16px">Sesiones por semana · últimas 12</p>
      <div class="weekly-volume-card">${barChartHtml(weekPoints, "sesiones")}</div>
      <p class="section-label" style="margin-top:16px">Duración por entreno (min)</p>
      <div class="weekly-volume-card">${barChartHtml(durationPoints, "min")}</div>
      <p class="section-label" style="margin-top:16px">Peso corporal (kg)</p>
      <div class="weekly-volume-card">${bwPoints.length ? renderSvgLineChart(bwPoints, 340, 160, "kg") : `<p class="text-muted" style="font-size:0.85rem">Sin peso registrado en este rango. Se apunta en Hoy.</p>`}</div>

      <p class="section-label" style="margin-top:16px">Series por grupo y distribución</p>
      <div class="weekly-volume-card">${muscleBarsHtml(summary.muscles)}</div>
      <p class="section-label" style="margin-top:16px">Mapa muscular · 7 días</p>
      <div class="weekly-volume-card">${muscleMapHtml()}</div>

      <p class="section-label" style="margin-top:16px">Rendimiento por ejercicio</p>
      <div class="weekly-volume-card pyramid-card">
        <label class="coach-field"><span>Ejercicio</span>
          <select id="progress-exercise" class="coach-select" style="width:100%">${exerciseOptions(perfId)}</select></label>
        ${perf ? `
          <p class="pyramid-line"><strong>${escapeHtml(perf.name)}</strong> · ${escapeHtml(perf.muscle)} · ${perf.sessions.length} sesiones · ${perf.totalSets} series</p>
          <p class="pyramid-line">Mejor serie: ${perf.bestSet ? `${escapeHtml(fmtWeightUnit(perf.bestSet.weight, unit))}×${perf.bestSet.reps} · 1RM est. ${escapeHtml(fmtWeightUnit(perf.bestSet.est1RM, unit))} (${escapeHtml(fmtDateShort(perf.bestSet.date))})` : "sin marca aún"}</p>
          <p class="pyramid-line">Peso máximo: ${escapeHtml(fmtWeightUnit(perf.maxWeight, unit))} · 1RM estimado: ${escapeHtml(fmtWeightUnit(perf.max1RM, unit))} · Volumen total: ${escapeHtml(fmtWeightUnit(perf.totalVolume, unit))}</p>
          ${perfPoints.length ? renderSvgLineChart(perfPoints, 340, 160, unit) : `<p class="text-muted" style="font-size:0.85rem">Sin sesiones con este ejercicio todavía.</p>`}
          ${perf.sessions.slice(-8).reverse().map((s) => `<p class="pyramid-line">${escapeHtml(fmtDateShort(s.date))} · ${escapeHtml(s.routineName || "")}: ${(s.sets || []).filter((x) => x.type !== "warmup").map((x) => `${escapeHtml(fmtWeightUnit(x.weight, unit))}×${x.reps}${x.isPR ? " 🏆" : ""}`).join(", ")}</p>`).join("")}
        ` : `<p class="text-muted">Sin ejercicios todavía.</p>`}
      </div>

      <p class="section-label" style="margin-top:16px">Comparar dos ejercicios</p>
      <div class="weekly-volume-card pyramid-card">
        <div class="coach-row">
          <label class="coach-field" style="flex:1 1 150px"><span>Ejercicio A</span>
            <select id="compare-ex-a" class="coach-select" style="width:100%">${exerciseOptions(cmpA)}</select></label>
          <label class="coach-field" style="flex:1 1 150px"><span>Ejercicio B</span>
            <select id="compare-ex-b" class="coach-select" style="width:100%">${exerciseOptions(cmpB)}</select></label>
        </div>
        ${perfA && perfB ? `<div class="compare-grid">
          ${[perfA, perfB].map((p) => `<div><p class="pyramid-line"><strong>${escapeHtml(p.name)}</strong></p>
            <p class="pyramid-line">${p.sessions.length} sesiones · ${p.totalSets} series</p>
            <p class="pyramid-line">1RM est. ${escapeHtml(fmtWeightUnit(p.max1RM, unit))}</p>
            <p class="pyramid-line">Máximo ${escapeHtml(fmtWeightUnit(p.maxWeight, unit))}</p>
            <p class="pyramid-line">Volumen ${escapeHtml(fmtWeightUnit(p.totalVolume, unit))}</p></div>`).join("")}
        </div>` : ""}
      </div>

      <p class="section-label" style="margin-top:16px">Medidas corporales · 14</p>
      <div class="weekly-volume-card pyramid-card">
        <p class="pyramid-line text-muted">Rápido y opcional: rellena solo lo que midas hoy. El peso corporal va aparte, en Hoy.</p>
        <div class="measure-grid">
          ${HEVY_MEASURE_FIELDS.map(([k, label, u]) => `<label class="coach-field"><span>${label} (${u})</span>
            <input type="text" inputmode="decimal" class="coach-ref measure-input" data-k="${k}"
              value="${lastMeasure && lastMeasure.date === localDateKey() && lastMeasure.values[k] != null ? escapeHtml(String(lastMeasure.values[k]).replace(".", ",")) : ""}"
              placeholder="${lastMeasure && lastMeasure.values[k] != null ? escapeHtml(fmtWeight(lastMeasure.values[k])) : "—"}"
              aria-label="${label} en ${u}" /></label>`).join("")}
        </div>
        <div class="coach-row">
          <button type="button" class="btn btn-primary btn-sm coach-btn" id="measure-save">Guardar medidas de hoy</button>
          <label class="coach-field"><span>Gráfica de</span>
            <select id="measure-field" class="coach-select">
              ${HEVY_MEASURE_FIELDS.map(([k, label]) => `<option value="${k}" ${k === measureField ? "selected" : ""}>${label}</option>`).join("")}
            </select></label>
        </div>
        ${measurePoints.length ? renderSvgLineChart(measurePoints, 340, 160, "") : `<p class="text-muted" style="font-size:0.85rem">Sin medidas de este campo todavía.</p>`}
        ${measures.slice(-6).reverse().map((m) => `<p class="pyramid-line">${escapeHtml(m.date)}: ${HEVY_MEASURE_FIELDS.filter(([k]) => m.values[k] != null).map(([k, label, u]) => `${label} ${escapeHtml(fmtWeight(m.values[k]))}${u}`).join(" · ")}</p>`).join("")}
      </div>

      <p class="section-label" style="margin-top:16px">Fotos de progreso · solo en tu móvil</p>
      <div class="weekly-volume-card pyramid-card">
        <p class="pyramid-line text-muted">Se comprimen antes de guardarse (máximo ${HEVY_PHOTO_MAX_COUNT}) y van en tu copia de seguridad. No se suben a ningún servidor. Si no cabe, te aviso y tu entreno no se toca.</p>
        <div class="coach-row">
          <label class="btn btn-ghost btn-sm coach-btn" style="display:inline-flex;align-items:center;cursor:pointer">📸 Añadir foto
            <input type="file" id="progress-photo" accept="image/*" style="display:none" /></label>
          <span class="pyramid-line">${photos.length} foto${photos.length === 1 ? "" : "s"} guardada${photos.length === 1 ? "" : "s"}</span>
        </div>
        ${photos.length ? `
          <div class="coach-row">
            <label class="coach-field" style="flex:1 1 140px"><span>Antes</span>
              <select id="photo-a" class="coach-select" style="width:100%">${photoOptions(photoA)}</select></label>
            <label class="coach-field" style="flex:1 1 140px"><span>Después</span>
              <select id="photo-b" class="coach-select" style="width:100%">${photoOptions(photoB)}</select></label>
          </div>
          <div class="photo-compare">
            ${[photoA, photoB].filter(Boolean).map((p) => `<figure>
              <img src="${p.dataUrl}" alt="Foto de progreso del ${escapeHtml(p.date)}" />
              <figcaption>${escapeHtml(p.date)}${p.note ? " · " + escapeHtml(p.note) : ""}</figcaption>
              <button type="button" class="btn btn-ghost btn-sm photo-delete" data-id="${escapeHtml(p.id)}">Borrar</button>
            </figure>`).join("")}
          </div>` : `<p class="text-muted" style="font-size:0.85rem">Sin fotos todavía.</p>`}
      </div>

      <p class="section-label" style="margin-top:16px">Reporte mensual y resumen anual</p>
      ${periodReportHtml("Este mes", monthSummary, unit)}
      ${periodReportHtml(`Resumen ${now.getFullYear()}`, yearSummary, unit)}
      <p class="section-label" style="margin-top:16px">Comparar periodos</p>
      <div class="weekly-volume-card pyramid-card">
        <p class="pyramid-line"><strong>Este mes frente al anterior</strong></p>
        ${compareLine("Entrenos", monthSummary.sessions, prevMonthSummary.sessions, (n) => String(n))}
        ${compareLine("Volumen", monthSummary.volume, prevMonthSummary.volume, (n) => fmtWeightUnit(n, unit))}
        ${compareLine("Series", monthSummary.sets, prevMonthSummary.sets, (n) => String(n))}
        <p class="pyramid-line"><strong>${now.getFullYear()} frente a ${now.getFullYear() - 1}</strong></p>
        ${compareLine("Entrenos", yearSummary.sessions, prevYearSummary.sessions, (n) => String(n))}
        ${compareLine("Volumen", yearSummary.volume, prevYearSummary.volume, (n) => fmtWeightUnit(n, unit))}
        ${compareLine("Series", yearSummary.sets, prevYearSummary.sets, (n) => String(n))}
      </div>

      <p class="section-label" style="margin-top:16px">Compartir último entreno</p>
      <div class="weekly-volume-card pyramid-card">
        ${lastWorkout ? `<p class="pyramid-line"><strong>${escapeHtml(lastWorkout.routineName)}</strong> · ${escapeHtml(fmtDateShort(lastWorkout.finishedAt))}</p>
        <div class="coach-row">
          <button type="button" class="btn btn-ghost btn-sm coach-btn" id="share-workout-text">Compartir texto</button>
          <button type="button" class="btn btn-ghost btn-sm coach-btn" id="share-workout-image">Descargar imagen</button>
        </div>` : `<p class="text-muted">Sin entrenos guardados todavía.</p>`}
      </div>
    `;

    $$(".hevy-range-btn", main).forEach((btn) => {
      btn.onclick = () => { progressRange = btn.dataset.range; render(); };
    });
    const exSel = $("#progress-exercise", main);
    if (exSel) exSel.onchange = () => { progressExerciseId = exSel.value; render(); };
    const cmpASel = $("#compare-ex-a", main);
    if (cmpASel) cmpASel.onchange = () => { compareExerciseA = cmpASel.value; render(); };
    const cmpBSel = $("#compare-ex-b", main);
    if (cmpBSel) cmpBSel.onchange = () => { compareExerciseB = cmpBSel.value; render(); };
    const measureSave = $("#measure-save", main);
    if (measureSave) measureSave.onclick = () => {
      const values = {};
      $$(".measure-input", main).forEach((input) => {
        const v = parseWeight(input.value);
        if (v != null && v > 0 && v <= 400) values[input.dataset.k] = Math.round(v * 10) / 10;
      });
      if (!Object.keys(values).length) { toast("Pon al menos una medida"); return; }
      const h = hevyData();
      const prev = h.measures;
      h.measures = [...prev.filter((m) => m.date !== localDateKey()),
        { date: localDateKey(), values }].sort((a, b) => a.date.localeCompare(b.date));
      if (!saveStore()) { h.measures = prev; return; }
      toast("Medidas guardadas ✓");
      render();
    };
    const measureFieldSel = $("#measure-field", main);
    if (measureFieldSel) measureFieldSel.onchange = () => {
      progressMeasureField = measureFieldSel.value; render();
    };
    const photoInput = $("#progress-photo", main);
    if (photoInput) photoInput.onchange = () => addProgressPhoto(photoInput.files && photoInput.files[0]);
    const photoASel = $("#photo-a", main);
    if (photoASel) photoASel.onchange = () => { comparePhotoA = photoASel.value; render(); };
    const photoBSel = $("#photo-b", main);
    if (photoBSel) photoBSel.onchange = () => { comparePhotoB = photoBSel.value; render(); };
    $$(".photo-delete", main).forEach((btn) => {
      btn.onclick = () => {
        if (!confirm("¿Borrar esta foto de progreso?")) return;
        const h = hevyData();
        const prev = h.photos;
        h.photos = prev.filter((p) => p.id !== btn.dataset.id);
        if (!saveStore()) { h.photos = prev; return; }
        toast("Foto borrada");
        render();
      };
    });
    const shareText = $("#share-workout-text", main);
    if (shareText && lastWorkout) shareText.onclick = async () => {
      const result = await copyOrShareText("Entreno", workoutShareText(lastWorkout, unit));
      if (result === "copiado") toast("Resumen copiado ✓");
      else if (!result) {
        downloadTextFile("entreno-gus-fitness.txt", workoutShareText(lastWorkout, unit));
        toast("Resumen descargado ✓");
      }
    };
    const shareImage = $("#share-workout-image", main);
    if (shareImage && lastWorkout) shareImage.onclick = () => downloadWorkoutImage(lastWorkout, unit);
  }
  // Foto comprimida en el propio móvil: lienzo a 720px y JPEG; si aún
  // pesa demasiado se baja tamaño/calidad. Nunca bloquea el entreno:
  // si no cabe en el almacenamiento, se deshace solo la foto.
  function addProgressPhoto(file) {
    if (!file) return;
    const h = hevyData();
    if (h.photos.length >= HEVY_PHOTO_MAX_COUNT) {
      toast(`Máximo ${HEVY_PHOTO_MAX_COUNT} fotos: borra una antes de añadir otra`);
      return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onerror = () => { URL.revokeObjectURL(url); toast("No se pudo leer esa foto"); };
    img.onload = () => {
      URL.revokeObjectURL(url);
      const attempts = [[720, 0.72], [540, 0.62], [400, 0.52], [320, 0.45]];
      let dataUrl = null;
      for (const [maxSide, quality] of attempts) {
        const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight, 1));
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        canvas.getContext("2d").drawImage(img, 0, 0, canvas.width, canvas.height);
        dataUrl = canvas.toDataURL("image/jpeg", quality);
        if (dataUrl.length <= HEVY_PHOTO_MAX_CHARS) break;
      }
      if (!dataUrl || dataUrl.length > HEVY_PHOTO_MAX_CHARS) {
        toast("Esa foto no cabe comprimida; prueba con otra");
        return;
      }
      const prev = h.photos;
      h.photos = [...prev, { id: "foto-" + saneUid(), date: localDateKey(),
        note: "", dataUrl }].sort((a, b) => a.date.localeCompare(b.date));
      if (!saveStore()) {
        h.photos = prev;
        toast("⚠️ No cabe en el almacenamiento: foto no guardada, tu entreno intacto", { error: true });
        return;
      }
      toast("Foto guardada en tu móvil ✓");
      render();
    };
    img.src = url;
  }
  function downloadWorkoutImage(h, unit) {
    const canvas = document.createElement("canvas");
    canvas.width = 1080;
    canvas.height = 1350;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#0f0f12";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#007aff";
    ctx.fillRect(0, 0, canvas.width, 18);
    ctx.fillStyle = "#ffffff";
    ctx.font = "800 64px -apple-system, sans-serif";
    ctx.fillText("🏋️ " + (h.routineName || "Entreno"), 64, 130, 952);
    ctx.font = "500 40px -apple-system, sans-serif";
    ctx.fillStyle = "#a1a1aa";
    ctx.fillText(fmtDateShort(h.finishedAt), 64, 195);
    ctx.fillStyle = "#ffffff";
    ctx.font = "700 46px -apple-system, sans-serif";
    const lines = workoutShareText(h, unit).split("\n").slice(1, 18);
    lines.forEach((line, i) => ctx.fillText(line, 64, 300 + i * 62, 952));
    ctx.fillStyle = "#007aff";
    ctx.font = "800 44px -apple-system, sans-serif";
    ctx.fillText("Gus Fitness", 64, 1260);
    canvas.toBlob((blob) => {
      if (!blob) { toast("No se pudo crear la imagen"); return; }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "entreno-gus-fitness.png";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast("Imagen descargada ✓");
    }, "image/png");
  }
  function startCustomRoutine(routineId) {
    const routine = hevyData().customRoutines.find((r) => r.id === routineId);
    if (!routine || !routine.exercises.length) {
      toast("Esa rutina propia no tiene ejercicios todavía");
      return;
    }
    if (store.activeSession && store.activeSession.routineId !== routineId) {
      if (!confirm("Ya hay un entreno en curso. ¿Descartarlo y empezar este?")) return;
    }
    if (!store.activeSession || store.activeSession.routineId !== routineId) {
      const exercises = {};
      for (const ex of routine.exercises) exercises[ex.id] = buildInitialExerciseData(ex);
      const nowIso = new Date().toISOString();
      store.activeSession = {
        routineId, routineName: routine.name, startedAt: nowIso,
        resumedAt: nowIso, durationBaseMs: 0, lastSeenAt: nowIso,
        exercises, exerciseList: routine.exercises.map((e) => ({ ...e })),
        currentExId: routine.exercises[0].id, notes: "",
      };
      if (!saveStore()) { store.activeSession = null; return; }
    } else {
      resumeSessionClock(store.activeSession);
      saveStore();
    }
    selectedRoutineId = routineId;
    selectedProgramId = null;
    selectedWeekId = null;
    selectedExerciseId = store.activeSession.currentExId;
    scrollToCurrentOnRender = true;
    requestScreenWakeLock();
    view = "session";
    tab = "entreno";
    render();
  }
  function customRoutinesHtml(active) {
    const h = hevyData();
    const groups = [{ id: null, name: "Mis rutinas" },
      ...h.folders.map((f) => ({ id: f.id, name: "📁 " + f.name }))];
    let html = `<p class="section-label" style="margin-top:16px">Rutinas propias y carpetas</p>`;
    for (const group of groups) {
      const list = h.customRoutines.filter((r) => (r.folderId || null) === group.id);
      if (!list.length && group.id) continue;
      if (h.folders.length) html += `<p class="section-label">${escapeHtml(group.name)}</p>`;
      html += list.map((r) => {
        const isActive = active && active.routineId === r.id;
        return `<div class="card routine-card custom-routine-card" data-id="${escapeHtml(r.id)}">
          <div class="card-row"><div class="card-icon">📋</div>
          <div class="card-body"><h3>${escapeHtml(r.name)} ${isActive ? `<span class="badge">En curso</span>` : ""}</h3>
          <p>${r.exercises.length} ejercicios · ${r.exercises.reduce((a, e) => a + (e.sets || 3), 0)} series</p></div>
          <button type="button" class="btn btn-ghost btn-sm custom-routine-edit" data-id="${escapeHtml(r.id)}">Editar</button>
          </div></div>`;
      }).join("");
    }
    if (!h.customRoutines.length) {
      html += `<p class="text-muted" style="font-size:0.85rem;margin-bottom:12px">Aún no tienes rutinas propias. Crea una en Biblioteca sin tocar las oficiales.</p>`;
    }
    html += `<div class="card card-clickable" id="btn-biblioteca">
      <div class="card-row"><div class="card-icon">📚</div>
      <div class="card-body"><h3>Biblioteca y rutinas propias</h3>
      <p>Ejercicios, carpetas, crear/editar y compartir por código</p></div>
      <span class="chevron">›</span></div></div>`;
    return html;
  }
  function bindCustomRoutines(main) {
    $$(".custom-routine-card", main).forEach((el) => {
      el.onclick = (e) => {
        if (e.target.closest(".custom-routine-edit")) return;
        startCustomRoutine(el.dataset.id);
      };
    });
    $$(".custom-routine-edit", main).forEach((btn) => {
      btn.onclick = () => {
        editingRoutineId = btn.dataset.id;
        view = "biblioteca";
        tab = "entreno";
        render();
      };
    });
    const bib = $("#btn-biblioteca", main);
    if (bib) bib.onclick = () => { view = "biblioteca"; render(); };
  }
  function renderBiblioteca(main) {
    setTopbar("Biblioteca", "Ejercicios y rutinas propias", {
      back: () => { editingRoutineId = null; view = "entreno"; tab = "entreno"; render(); },
    });
    const h = hevyData();
    const editing = h.customRoutines.find((r) => r.id === editingRoutineId) || null;
    if (editing) { renderRoutineEditor(main, editing); return; }
    const library = allLibraryExercises();
    const q = libraryQuery.toLowerCase().trim();
    const filtered = library.filter((e) =>
      (!q || e.name.toLowerCase().includes(q) ||
        classifyMuscle(e).toLowerCase().includes(q)) &&
      (!libraryMuscle || classifyMuscle(e) === libraryMuscle)).slice(0, 80);
    const muscles = [...new Set(library.map((e) => classifyMuscle(e)))].sort();
    main.innerHTML = `
      <p class="section-label">Biblioteca de ejercicios · ${library.length}</p>
      <div class="search-input-wrap"><input type="text" id="library-search"
        placeholder="Buscar por nombre o grupo…" value="${escapeHtml(libraryQuery)}" /></div>
      <div class="coach-row" style="margin:10px 0">
        <label class="coach-field"><span>Grupo</span>
          <select id="library-muscle" class="coach-select">
            <option value="">Todos</option>
            ${muscles.map((m) => `<option value="${escapeHtml(m)}" ${m === libraryMuscle ? "selected" : ""}>${escapeHtml(m)}</option>`).join("")}
          </select></label>
        <span class="pyramid-line text-muted">Toca un ejercicio para ver su rendimiento.</span>
      </div>
      <div class="substitute-list">
        ${filtered.map((e) => `<button type="button" class="substitute-item-btn library-ex" data-id="${escapeHtml(e.id)}">
          <div class="sub-info"><strong>${escapeHtml(e.name)}</strong>
          <span class="badge-muscle">${escapeHtml(classifyMuscle(e))}</span>
          <span class="badge-muscle">${e.source === "propio" ? "propio" : e.source === "historial" ? "historial" : "rutina"}</span>
          ${e.logType && e.logType !== "peso-reps" ? `<span class="badge-muscle">${escapeHtml(e.logType)}</span>` : ""}</div>
          <span class="chevron">›</span></button>`).join("") ||
          `<p class="empty-state">Nada con esa búsqueda.</p>`}
      </div>
      ${filtered.length >= 80 ? `<p class="text-muted" style="font-size:0.8rem">Mostrando 80: afina la búsqueda.</p>` : ""}

      <p class="section-label" style="margin-top:18px">Ejercicio propio · sin límite</p>
      <div class="weekly-volume-card pyramid-card">
        <label class="coach-field"><span>Nombre</span>
          <input type="text" id="custom-ex-name" class="coach-select" placeholder="Ej. Press en máquina convergente" /></label>
        <div class="coach-row">
          <label class="coach-field"><span>Grupo muscular</span>
            <select id="custom-ex-muscle" class="coach-select">
              ${["Pecho", "Espalda", "Hombros", "Bíceps", "Tríceps", "Cuádriceps", "Isquios / Glúteo", "Core / Abdomen", "Gemelos", "Antebrazos", "Cardio", "Otros"]
                .map((m) => `<option value="${m}">${m}</option>`).join("")}
            </select></label>
          <label class="coach-field"><span>Registro</span>
            <select id="custom-ex-type" class="coach-select">
              <option value="peso-reps">Peso × reps</option>
              <option value="reps">Solo reps</option>
              <option value="tiempo">Tiempo (seg en reps)</option>
              <option value="distancia">Distancia (m en reps)</option>
            </select></label>
        </div>
        <label class="coach-field"><span>Nota (opcional)</span>
          <input type="text" id="custom-ex-notes" class="coach-select" placeholder="Agarre, máquina, recorrido…" /></label>
        <button type="button" class="btn btn-primary btn-sm coach-btn" id="custom-ex-save">Crear ejercicio propio</button>
        ${h.customExercises.length ? `<p class="pyramid-line"><strong>Tus ejercicios propios (${h.customExercises.length})</strong></p>` +
          h.customExercises.map((e) => `<p class="pyramid-line">• ${escapeHtml(e.name)} · ${escapeHtml(classifyMuscle(e))} · ${escapeHtml(e.logType)}
            <button type="button" class="btn btn-ghost btn-sm custom-ex-delete" data-id="${escapeHtml(e.id)}">Borrar</button></p>`).join("") : ""}
      </div>

      <p class="section-label" style="margin-top:18px">Carpetas y rutinas propias</p>
      <div class="weekly-volume-card pyramid-card">
        <div class="coach-row">
          <label class="coach-field" style="flex:1 1 160px"><span>Nueva carpeta</span>
            <input type="text" id="folder-name" class="coach-select" placeholder="Ej. Empuje/tirón" /></label>
          <button type="button" class="btn btn-ghost btn-sm coach-btn" id="folder-save">Crear carpeta</button>
        </div>
        ${h.folders.map((f) => `<p class="pyramid-line">📁 ${escapeHtml(f.name)}
          <button type="button" class="btn btn-ghost btn-sm folder-rename" data-id="${escapeHtml(f.id)}">Renombrar</button>
          <button type="button" class="btn btn-ghost btn-sm folder-delete" data-id="${escapeHtml(f.id)}">Borrar</button></p>`).join("")}
        <div class="coach-row">
          <label class="coach-field" style="flex:1 1 160px"><span>Nueva rutina propia</span>
            <input type="text" id="routine-name" class="coach-select" placeholder="Ej. Torso A" /></label>
          <label class="coach-field"><span>Carpeta</span>
            <select id="routine-folder" class="coach-select">
              <option value="">Sin carpeta</option>
              ${h.folders.map((f) => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.name)}</option>`).join("")}
            </select></label>
          <button type="button" class="btn btn-primary btn-sm coach-btn" id="routine-save">Crear y editar</button>
        </div>
        <p class="pyramid-line text-muted">Las rutinas oficiales no se tocan ni cambian de id. Lo propio vive aparte, en tu móvil y en tu copia.</p>
      </div>
      ${customRoutinesHtml(store.activeSession)}

      <p class="section-label" style="margin-top:18px">Importar rutina por código</p>
      <div class="weekly-volume-card pyramid-card">
        <p class="pyramid-line text-muted">Pega un código GUSFITNESS-RUTINA:… No se sube nada a ningún sitio: el código lleva la rutina dentro.</p>
        <textarea id="routine-import-code" class="hevy-pinned-input" rows="3" placeholder="GUSFITNESS-RUTINA:…"></textarea>
        <button type="button" class="btn btn-primary btn-sm coach-btn" id="routine-import">Importar como rutina propia</button>
      </div>
    `;
    const search = $("#library-search", main);
    search.addEventListener("input", () => {
      libraryQuery = search.value;
      const pos = search.selectionStart;
      render();
      const again = $("#library-search");
      if (again) { again.focus(); again.setSelectionRange(pos, pos); }
    });
    $("#library-muscle", main).onchange = (e) => { libraryMuscle = e.target.value; render(); };
    $$(".library-ex", main).forEach((btn) => {
      btn.onclick = () => {
        progressExerciseId = btn.dataset.id;
        view = "progreso";
        render();
      };
    });
    $("#custom-ex-save", main).onclick = () => {
      const name = $("#custom-ex-name", main).value.trim();
      if (!name) { toast("Pon un nombre al ejercicio"); return; }
      const id = "propio-" + freeExerciseId(name).replace(/^libre-/, "") + "-" + saneUid().slice(-4);
      h.customExercises.push({ id, name,
        muscle: $("#custom-ex-muscle", main).value,
        logType: $("#custom-ex-type", main).value,
        notes: $("#custom-ex-notes", main).value.trim() });
      if (!saveStore()) { h.customExercises.pop(); return; }
      toast("Ejercicio propio creado ✓");
      render();
    };
    $$(".custom-ex-delete", main).forEach((btn) => {
      btn.onclick = () => {
        if (!confirm("¿Borrar este ejercicio propio? Tu historial no se borra.")) return;
        h.customExercises = h.customExercises.filter((e) => e.id !== btn.dataset.id);
        saveStore();
        render();
      };
    });
    $("#folder-save", main).onclick = () => {
      const name = $("#folder-name", main).value.trim();
      if (!name) { toast("Pon un nombre a la carpeta"); return; }
      h.folders.push({ id: "carpeta-" + saneUid(), name });
      if (!saveStore()) { h.folders.pop(); return; }
      render();
    };
    $$(".folder-rename", main).forEach((btn) => {
      btn.onclick = () => {
        const folder = h.folders.find((f) => f.id === btn.dataset.id);
        const name = prompt("Nombre de la carpeta", folder ? folder.name : "");
        if (!name || !name.trim()) return;
        folder.name = name.trim();
        saveStore();
        render();
      };
    });
    $$(".folder-delete", main).forEach((btn) => {
      btn.onclick = () => {
        if (!confirm("¿Borrar la carpeta? Sus rutinas se quedan sin carpeta.")) return;
        h.folders = h.folders.filter((f) => f.id !== btn.dataset.id);
        h.customRoutines.forEach((r) => { if (r.folderId === btn.dataset.id) r.folderId = null; });
        saveStore();
        render();
      };
    });
    $("#routine-save", main).onclick = () => {
      const name = $("#routine-name", main).value.trim();
      if (!name) { toast("Pon un nombre a la rutina"); return; }
      const routine = { id: "rutina-propia-" + saneUid(), name,
        folderId: $("#routine-folder", main).value || null, notes: "", exercises: [] };
      h.customRoutines.push(routine);
      if (!saveStore()) { h.customRoutines.pop(); return; }
      editingRoutineId = routine.id;
      render();
    };
    bindCustomRoutines(main);
    $("#routine-import", main).onclick = () => {
      const decoded = decodeRoutineShare($("#routine-import-code", main).value);
      if (!decoded) { toast("Ese código no es una rutina válida"); return; }
      const routine = { id: "rutina-propia-" + saneUid(), name: decoded.name,
        folderId: null, notes: decoded.notes, exercises: decoded.exercises };
      h.customRoutines.push(routine);
      if (!saveStore()) { h.customRoutines.pop(); return; }
      toast(`Rutina «${routine.name}» importada ✓`);
      editingRoutineId = routine.id;
      render();
    };
  }
  function renderRoutineEditor(main, routine) {
    const h = hevyData();
    setTopbar("Editar rutina", routine.name, {
      back: () => { editingRoutineId = null; render(); },
    });
    const library = allLibraryExercises();
    main.innerHTML = `
      <button type="button" class="btn btn-ghost btn-block" id="editor-back" style="margin-bottom:14px">‹ Biblioteca</button>
      <div class="weekly-volume-card pyramid-card">
        <label class="coach-field"><span>Nombre</span>
          <input type="text" id="editor-name" class="coach-select" value="${escapeHtml(routine.name)}" /></label>
        <div class="coach-row">
          <label class="coach-field"><span>Carpeta</span>
            <select id="editor-folder" class="coach-select">
              <option value="">Sin carpeta</option>
              ${h.folders.map((f) => `<option value="${escapeHtml(f.id)}" ${f.id === routine.folderId ? "selected" : ""}>${escapeHtml(f.name)}</option>`).join("")}
            </select></label>
          <button type="button" class="btn btn-primary btn-sm coach-btn" id="editor-start">▶ Empezar entreno</button>
        </div>
        <label class="coach-field"><span>Nota de la rutina</span>
          <input type="text" id="editor-notes" class="coach-select" value="${escapeHtml(routine.notes || "")}" placeholder="Opcional" /></label>
        <div class="coach-row">
          <button type="button" class="btn btn-ghost btn-sm coach-btn" id="editor-duplicate">Duplicar</button>
          <button type="button" class="btn btn-ghost btn-sm coach-btn" id="editor-share">Compartir por código</button>
          <button type="button" class="btn btn-ghost btn-sm coach-btn" id="editor-download">Descargar código</button>
          <button type="button" class="btn btn-ghost btn-sm coach-btn" id="editor-delete">Borrar rutina</button>
        </div>
        <p class="pyramid-line text-muted">Se guarda solo al cambiar. Descanso, nota y superserie (misma letra en ejercicios seguidos) se ajustan por ejercicio.</p>
      </div>
      <p class="section-label" style="margin-top:16px">Ejercicios · ${routine.exercises.length}</p>
      ${routine.exercises.map((ex, idx) => `
        <div class="weekly-volume-card pyramid-card editor-ex" data-idx="${idx}">
          <p class="pyramid-line"><strong>${idx + 1}. ${escapeHtml(ex.name)}</strong> · ${escapeHtml(classifyMuscle(ex))}${ex.logType && ex.logType !== "peso-reps" ? " · " + escapeHtml(ex.logType) : ""}</p>
          <div class="coach-row">
            <label class="coach-field"><span>Series</span>
              <input type="number" min="1" max="20" class="coach-ref editor-sets" value="${ex.sets || 3}" /></label>
            <label class="coach-field"><span>Reps mín</span>
              <input type="number" min="0" max="200" class="coach-ref editor-repsmin" value="${ex.repsMin != null ? ex.repsMin : 8}" /></label>
            <label class="coach-field"><span>Reps máx</span>
              <input type="number" min="0" max="200" class="coach-ref editor-repsmax" value="${ex.repsMax != null ? ex.repsMax : 12}" /></label>
            <label class="coach-field"><span>Descanso (s)</span>
              <input type="number" min="5" max="600" step="5" class="coach-ref editor-rest" value="${ex.restSecs || 90}" /></label>
            <label class="coach-field"><span>Superserie</span>
              <input type="text" maxlength="2" class="coach-ref editor-superset" value="${escapeHtml(ex.superset || "")}" placeholder="A" /></label>
          </div>
          <label class="coach-field"><span>Nota del ejercicio</span>
            <input type="text" class="coach-select editor-ex-notes" value="${escapeHtml(ex.notes || "")}" placeholder="Opcional" /></label>
          <div class="coach-row">
            <button type="button" class="btn btn-ghost btn-sm coach-btn editor-up" ${idx === 0 ? "disabled" : ""}>↑ Subir</button>
            <button type="button" class="btn btn-ghost btn-sm coach-btn editor-down" ${idx === routine.exercises.length - 1 ? "disabled" : ""}>↓ Bajar</button>
            <button type="button" class="btn btn-ghost btn-sm coach-btn editor-remove">Quitar</button>
          </div>
        </div>`).join("") || `<p class="text-muted">Sin ejercicios: añade el primero abajo.</p>`}
      <p class="section-label" style="margin-top:16px">Añadir ejercicio</p>
      <div class="weekly-volume-card pyramid-card">
        <div class="search-input-wrap"><input type="text" id="editor-search"
          placeholder="Buscar en la biblioteca…" value="${escapeHtml(editorQuery)}" /></div>
        <div class="substitute-list" id="editor-list"></div>
      </div>
    `;
    const save = () => saveStore();
    $("#editor-back", main).onclick = () => { editingRoutineId = null; render(); };
    $("#editor-name", main).onchange = (e) => {
      routine.name = e.target.value.trim() || routine.name;
      e.target.value = routine.name;
      save();
    };
    $("#editor-folder", main).onchange = (e) => { routine.folderId = e.target.value || null; save(); };
    $("#editor-notes", main).onchange = (e) => { routine.notes = e.target.value; save(); };
    $("#editor-start", main).onclick = () => startCustomRoutine(routine.id);
    $("#editor-duplicate", main).onclick = () => {
      const copy = JSON.parse(JSON.stringify(routine));
      copy.id = "rutina-propia-" + saneUid();
      copy.name = routine.name + " (copia)";
      h.customRoutines.push(copy);
      if (!saveStore()) { h.customRoutines.pop(); return; }
      editingRoutineId = copy.id;
      toast("Rutina duplicada ✓");
      render();
    };
    $("#editor-share", main).onclick = async () => {
      const code = encodeRoutineShare(routine);
      const result = await copyOrShareText("Rutina " + routine.name, code);
      if (result === "copiado") toast("Código de rutina copiado ✓");
      else if (!result) { downloadTextFile("rutina-gus-fitness.txt", code); toast("Código descargado ✓"); }
    };
    $("#editor-download", main).onclick = () => {
      downloadTextFile("rutina-gus-fitness.txt", encodeRoutineShare(routine));
      toast("Código descargado ✓");
    };
    $("#editor-delete", main).onclick = () => {
      if (!confirm(`¿Borrar la rutina propia «${routine.name}»? Tu historial no se borra.`)) return;
      h.customRoutines = h.customRoutines.filter((r) => r.id !== routine.id);
      editingRoutineId = null;
      saveStore();
      toast("Rutina borrada");
      render();
    };
    $$(".editor-ex", main).forEach((card) => {
      const idx = Number(card.dataset.idx);
      const ex = routine.exercises[idx];
      const num = (sel, key, min, max) => {
        const input = $(sel, card);
        if (input) input.onchange = () => {
          const v = Math.max(min, Math.min(max, Number(input.value) || min));
          ex[key] = v;
          input.value = v;
          if (key === "repsMin" || key === "repsMax") {
            ex.targetReps = `${ex.sets || 3}x${ex.repsMin}-${ex.repsMax}`;
          }
          if (key === "sets") ex.targetReps = `${ex.sets}x${ex.repsMin != null ? ex.repsMin : 8}-${ex.repsMax != null ? ex.repsMax : 12}`;
          save();
        };
      };
      num(".editor-sets", "sets", 1, 20);
      num(".editor-repsmin", "repsMin", 0, 200);
      num(".editor-repsmax", "repsMax", 0, 200);
      num(".editor-rest", "restSecs", 5, 600);
      const ss = $(".editor-superset", card);
      if (ss) ss.onchange = () => {
        const v = ss.value.trim().toUpperCase().slice(0, 2);
        if (v) ex.superset = v; else delete ex.superset;
        ss.value = v;
        save();
      };
      const notes = $(".editor-ex-notes", card);
      if (notes) notes.onchange = () => { ex.notes = notes.value; save(); };
      const up = $(".editor-up", card);
      if (up) up.onclick = () => {
        [routine.exercises[idx - 1], routine.exercises[idx]] =
          [routine.exercises[idx], routine.exercises[idx - 1]];
        save(); render();
      };
      const down = $(".editor-down", card);
      if (down) down.onclick = () => {
        [routine.exercises[idx + 1], routine.exercises[idx]] =
          [routine.exercises[idx], routine.exercises[idx + 1]];
        save(); render();
      };
      const remove = $(".editor-remove", card);
      if (remove) remove.onclick = () => {
        routine.exercises.splice(idx, 1);
        save(); render();
      };
    });
    const listEl = $("#editor-list", main);
    const renderEditorList = () => {
      const q = editorQuery.toLowerCase().trim();
      const inRoutine = new Set(routine.exercises.map((e) => e.id));
      const found = library.filter((e) => !inRoutine.has(e.id) &&
        (!q || e.name.toLowerCase().includes(q) ||
          classifyMuscle(e).toLowerCase().includes(q))).slice(0, 40);
      listEl.innerHTML = found.map((e) => `<button type="button" class="substitute-item-btn editor-add" data-id="${escapeHtml(e.id)}">
        <div class="sub-info"><strong>${escapeHtml(e.name)}</strong>
        <span class="badge-muscle">${escapeHtml(classifyMuscle(e))}</span></div>
        <span class="chevron">+</span></button>`).join("") ||
        `<p class="empty-state">Nada con esa búsqueda (o ya está en la rutina).</p>`;
      $$(".editor-add", listEl).forEach((btn) => {
        btn.onclick = () => {
          const base = libraryExerciseById(btn.dataset.id);
          if (!base) return;
          routine.exercises.push({
            id: base.id, name: base.name, muscle: base.muscle || "",
            sets: base.sets || 3, repsMin: base.repsMin != null ? base.repsMin : 8,
            repsMax: base.repsMax != null ? base.repsMax : 12,
            targetReps: base.targetReps || "3x8-12",
            restSecs: base.restSecs || hevyData().settings.defaultRest,
            notes: base.notes || "",
            ...(base.logType ? { logType: base.logType } : {}),
          });
          save();
          toast(`${base.name} añadido ✓`);
          render();
        };
      });
    };
    renderEditorList();
    const search = $("#editor-search", main);
    search.addEventListener("input", () => {
      editorQuery = search.value;
      renderEditorList();
    });
  }
  function renderAjustes(main) {
    setTopbar("Ajustes", "Solo en tu móvil", {
      back: () => { view = "hoy"; tab = "hoy"; render(); },
    });
    const h = hevyData();
    const s = h.settings;
    const toggle = (key, label, hint) => `
      <label class="coach-check" style="display:flex;justify-content:space-between;width:100%">
        <span><strong>${label}</strong><br/><span class="text-muted" style="font-size:0.8rem">${hint}</span></span>
        <input type="checkbox" class="hevy-setting" data-k="${key}" ${s[key] ? "checked" : ""} />
      </label>`;
    main.innerHTML = `
      <div class="weekly-volume-card pyramid-card">
        <label class="coach-field"><span>Unidad en informes y compartir</span>
          <select id="setting-unit" class="coach-select">
            <option value="kg" ${s.unit === "kg" ? "selected" : ""}>Kilogramos (kg)</option>
            <option value="lb" ${s.unit === "lb" ? "selected" : ""}>Libras (lb)</option>
          </select></label>
        <p class="pyramid-line text-muted">El registro en sesión sigue en kg para no romper tu historial ni tu regla de dos semanas; lb convierte Progreso y lo que compartes.</p>
        <label class="coach-field"><span>Descanso por defecto (segundos)</span>
          <input type="number" id="setting-rest" class="coach-ref" min="5" max="600" step="5" value="${s.defaultRest}" /></label>
        ${toggle("autoRest", "Descanso automático", "Arranca al marcar una serie (no en mitad de superserie ni antes de la descendente).")}
        ${toggle("sound", "Sonido de descanso", "Campana al terminar el descanso con la app abierta.")}
        ${toggle("vibration", "Vibración", "Solo donde el móvil la permite; en iPhone Safari no vibra.")}
        ${toggle("showRpe", "Columna RPE visible", "Ocultarla no borra los RPE ya guardados.")}
      </div>
      <p class="section-label" style="margin-top:16px">Entrenador adaptativo</p>
      <div class="weekly-volume-card pyramid-card">
        <p class="pyramid-line">Tu Pirámide y tu Entrenador de Hoy ya ajustan volumen, mesociclo, señales, dolor y rotación con tus datos. No añado otro entrenador que te contradiga: subir peso sigue mandando tu regla de dos semanas al tope.</p>
        <button type="button" class="btn btn-ghost btn-sm coach-btn" id="settings-hoy">Ver Pirámide y Entrenador en Hoy</button>
      </div>
      <p class="section-label" style="margin-top:16px">Lo que tu app personal no puede fingir</p>
      <div class="weekly-volume-card pyramid-card">
        <p class="pyramid-line">• <strong>Widgets, actividad en vivo y pantalla de bloqueo:</strong> una PWA en iPhone no puede ponerlos como una app nativa; el descanso suena con la app abierta y se suspende al bloquear (ya lo dejaste así).</p>
        <p class="pyramid-line">• <strong>Frecuencia cardíaca Bluetooth:</strong> Safari en iPhone no deja conectar sensores Bluetooth desde la web; el cardio sigue con FC media a mano.</p>
        <p class="pyramid-line">• <strong>Feed, perfiles, rankings, atletas, Descubrir y chat de coach:</strong> necesitan cuentas y un servidor de gente; tu app es personal y sin cuentas.</p>
        <p class="pyramid-line">• <strong>Strava y conectores ChatGPT/Claude:</strong> serían conectar servicios de terceros con tus datos; no se conecta nada sin tu aprobación expresa.</p>
        <p class="pyramid-line">• <strong>Compartir rutinas y entrenos:</strong> sí, por código/texto/imagen desde Biblioteca y Progreso, sin subir nada.</p>
      </div>
    `;
    $("#setting-unit", main).onchange = (e) => { s.unit = e.target.value; saveStore(); toast("Unidad guardada ✓"); };
    $("#setting-rest", main).onchange = (e) => {
      const v = Math.max(5, Math.min(600, Number(e.target.value) || 90));
      s.defaultRest = v;
      e.target.value = v;
      saveRestPref(v);
      saveStore();
      toast("Descanso por defecto guardado ✓");
    };
    $$(".hevy-setting", main).forEach((input) => {
      input.onchange = () => {
        s[input.dataset.k] = input.checked;
        saveStore();
        toast("Ajuste guardado ✓");
      };
    });
    $("#settings-hoy", main).onclick = () => { view = "hoy"; tab = "hoy"; render(); };
  }
  function renderComer(main) {
    setTopbar("Comer", "Elige opción y alimentos");
    foodPicker = null;

    const slots = dieta.slots || [];
    const total = sumSelectedKcal();

    const slotsHtml = slots
      .map((slot) => {
        if (!slot.opciones || slot.opciones.length === 0) {
          const emptyMsg =
            slot.id === "cena"
              ? "Aún no hay opciones de cena. Mándame la captura y las añado."
              : `Aún no hay opciones de ${slot.nombre.toLowerCase()}.`;
          return `
            <div class="meal-card slot-card" data-slot="${escapeHtml(slot.id)}">
              <div class="meal-header">
                <h3>${escapeHtml(slot.nombre)}</h3>
              </div>
              <div class="slot-empty">${escapeHtml(emptyMsg)}</div>
            </div>`;
        }

        const selected = getSelectedOption(slot);
        const chips = slot.opciones
          .map((opt) => {
            const active = selected && selected.id === opt.id;
            const sub = opt.nota ? ` · ${escapeHtml(opt.nota)}` : "";
            return `
              <button type="button" class="option-chip ${active ? "active" : ""}"
                data-slot="${escapeHtml(slot.id)}" data-option="${escapeHtml(opt.id)}"
                aria-pressed="${active ? "true" : "false"}">
                <span class="option-chip-label">${escapeHtml(opt.etiqueta)}${sub}</span>
                <span class="option-chip-kcal">${escapeHtml(String(opt.kcal))} kcal</span>
              </button>`;
          })
          .join("");

        const foods = (selected.grupos || [])
          .map((grupo) => {
            const choices = getFoodChoices(grupo, selected.id);
            const idx = getSelectedFoodIndex(selected.id, grupo);
            const food = choices[idx];
            const hasAlts = (grupo.alternativas || []).length > 0;
            const swapped = idx > 0;
            return `
              <li class="food-item ${hasAlts ? "food-tappable" : ""}"
                  data-slot="${escapeHtml(slot.id)}"
                  data-option="${escapeHtml(selected.id)}"
                  data-grupo="${escapeHtml(grupo.id)}"
                  ${hasAlts ? 'role="button" tabindex="0"' : ""}>
                <div class="food-main">
                  <span class="food-name">${escapeHtml(food.item)}${swapped ? ' <span class="food-swapped">alt</span>' : ""}</span>
                  <span class="food-qty">${escapeHtml(food.cantidad)}</span>
                </div>
                ${grupo.macro ? `<div class="food-macro">${escapeHtml(grupo.macro)}</div>` : ""}
                ${hasAlts ? `<div class="food-hint">Toca para cambiar · ${choices.length} opciones</div>` : ""}
              </li>`;
          })
          .join("");

        return `
          <div class="meal-card slot-card" data-slot="${escapeHtml(slot.id)}">
            <div class="meal-header">
              <h3>${escapeHtml(slot.nombre)}</h3>
              <span class="kcal-badge">${escapeHtml(String(selected.kcal))} kcal</span>
            </div>
            <div class="option-chips">${chips}</div>
            <ul class="food-list">${foods}</ul>
            <p class="option-note">Kcal de la opción etiquetada · los cambios son macros equivalentes</p>
          </div>`;
      })
      .join("");

    main.innerHTML = `
      ${slotsHtml}
      <div class="kcal-total">Total (opciones elegidas) · <strong>${total} kcal</strong></div>
      <div class="card card-clickable" id="open-alimentos" role="button" tabindex="0">
        <div class="card-row">
          <div class="card-icon">🧮</div>
          <div class="card-body">
            <h3>Calculadora de alimentos</h3>
            <p>Biblioteca completa · 227 alimentos · calcula kcal y macros por cantidad para cambiar una comida</p>
          </div>
          <span class="chevron">›</span>
        </div>
      </div>
      <div id="food-picker-root"></div>
    `;

    const openCalc = () => {
      view = "alimentos";
      render();
    };
    $("#open-alimentos").onclick = openCalc;
    $("#open-alimentos").onkeydown = (ev) => {
      if (ev.key === "Enter" || ev.key === " ") {
        ev.preventDefault();
        openCalc();
      }
    };

    $$(".option-chip").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        setSelectedOption(btn.dataset.slot, btn.dataset.option);
        render();
      };
    });

    $$(".food-tappable").forEach((el) => {
      const open = () => openFoodPicker(el.dataset.slot, el.dataset.option, el.dataset.grupo);
      el.onclick = open;
      el.onkeydown = (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          open();
        }
      };
    });
  }

  // ——— Calculadora de alimentos (sección aparte, no toca la dieta) ———
  function fmtCalc(n, dec) {
    const v = Number(n.toFixed(dec));
    return String(v).replace(".", ",");
  }

  function calcValor(food, key, factor, dec) {
    if (food[key + "Min"] != null) {
      return `${fmtCalc(food[key + "Min"] * factor, dec)}–${fmtCalc(food[key + "Max"] * factor, dec)}`;
    }
    return fmtCalc((food[key] || 0) * factor, dec);
  }

  function calcNorm(s) {
    return String(s || "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
  }

  function calcTodos() {
    const out = [];
    for (const cat of (alimentos && alimentos.categorias) || []) {
      for (const food of cat.alimentos || []) out.push({ cat, food });
    }
    return out;
  }

  function calcResultadoHtml(food, cantidad) {
    const factor = cantidad / food.porcion;
    const esPesoVolumen = food.unidad === "g" || food.unidad === "mL";
    const refCantidad = esPesoVolumen ? 100 : food.porcion;
    const porRef = refCantidad / food.porcion;
    const refTexto = esPesoVolumen
      ? `Por 100 ${food.unidadTexto}`
      : `Por ${food.porcionTexto}`;
    return `
      <div class="calc-grid">
        <div class="calc-cell calc-kcal"><span>${calcValor(food, "kcal", factor, 0)}</span><small>kcal</small></div>
        <div class="calc-cell"><span>${calcValor(food, "carbohidratos", factor, 1)} g</span><small>Carbohidratos</small></div>
        <div class="calc-cell"><span>${calcValor(food, "proteinas", factor, 1)} g</span><small>Proteína</small></div>
        <div class="calc-cell"><span>${calcValor(food, "grasas", factor, 1)} g</span><small>Grasa</small></div>
      </div>
      <p class="calc-per100">${escapeHtml(refTexto)}: ${calcValor(food, "kcal", porRef, 0)} kcal · ${calcValor(food, "carbohidratos", porRef, 1)} g carb. · ${calcValor(food, "proteinas", porRef, 1)} g prot. · ${calcValor(food, "grasas", porRef, 1)} g grasa${food.estado ? ` · ${escapeHtml(food.estado)}` : ""}</p>`;
  }

  function calcListaHtml() {
    const terms = calcNorm(calcBusqueda.trim()).split(/\s+/).filter(Boolean);
    const LIMITE = 60;
    let mostrados = 0;
    let totalCoincidencias = 0;
    let html = "";
    for (const cat of (alimentos && alimentos.categorias) || []) {
      const coincidencias = (cat.alimentos || []).filter((f) => {
        if (!terms.length) return true;
        const texto = calcNorm(
          `${f.nombre} ${f.nombreOriginal || ""} ${f.estado || ""} ${f.unidadTexto || ""} ${f.numero || ""}`
        );
        return terms.every((t) => texto.includes(t));
      });
      totalCoincidencias += coincidencias.length;
      const foods = coincidencias.slice(0, Math.max(0, LIMITE - mostrados));
      mostrados += foods.length;
      if (!foods.length) continue;
      html += `<div class="meal-card"><div class="meal-header"><h3>${escapeHtml(cat.nombre)}</h3></div>`;
      if (cat.descripcion) html += `<p class="calc-cat-desc">${escapeHtml(cat.descripcion)}</p>`;
      html += `<ul class="food-list">`;
      for (const food of foods) {
        const active = food.id === calcAlimentoId;
        html += `
          <li class="food-item food-tappable ${active ? "calc-active" : ""}" data-alimento="${escapeHtml(food.id)}" role="button" tabindex="0">
            <div class="food-main">
              <span class="food-name">${escapeHtml(food.nombre)}</span>
              <span class="food-qty">${calcValor(food, "kcal", 1, 0)} kcal</span>
            </div>
            <div class="food-macro">Base: ${escapeHtml(food.porcionTexto)}${food.estado ? ` · ${escapeHtml(food.estado)}` : ""} · ${calcValor(food, "carbohidratos", 1, 1)} g carb. · ${calcValor(food, "proteinas", 1, 1)} g prot. · ${calcValor(food, "grasas", 1, 1)} g grasa</div>
          </li>`;
      }
      html += `</ul></div>`;
    }
    const refs = ((alimentos && alimentos.referencias) || []).filter(
      (r) => !terms.length || terms.every((t) => calcNorm(r.grupo + " " + r.ejemplos).includes(t))
    );
    if (refs.length) {
      html += `<div class="meal-card"><div class="meal-header"><h3>Frutas y verduras (rangos)</h3></div><ul class="food-list">`;
      for (const r of refs) {
        html += `
          <li class="food-item">
            <div class="food-main">
              <span class="food-name">${escapeHtml(r.grupo)}</span>
              <span class="food-qty">${r.kcalMin100}–${r.kcalMax100} kcal/100 g</span>
            </div>
            <div class="food-macro">${escapeHtml(r.ejemplos)}</div>
          </li>`;
      }
      html += `</ul></div>`;
    }
    if (!html) html = `<div class="empty-state"><p>Sin resultados para «${escapeHtml(calcBusqueda)}».</p></div>`;
    else if (totalCoincidencias > mostrados) {
      html += `<p class="calc-per100">Mostrando ${mostrados} de ${totalCoincidencias} alimentos. Busca por nombre para acotar la lista.</p>`;
    } else if (totalCoincidencias) {
      html += `<p class="calc-per100">${totalCoincidencias} alimento${totalCoincidencias === 1 ? "" : "s"}</p>`;
    }
    return html;
  }

  function renderAlimentos(main) {
    setTopbar("Calculadora de alimentos", "Biblioteca y equivalencias", {
      back: () => {
        view = "comer";
        render();
      },
    });
    if (!alimentos) {
      main.innerHTML = `<div class="empty-state"><p>No se pudo cargar la biblioteca de alimentos. Recarga la página.</p></div>`;
      return;
    }
    const todos = calcTodos();
    if (!calcAlimentoId && todos.length) {
      const boniato = todos.find((t) => t.food.id.includes("boniato"));
      const inicial = boniato || todos[0];
      calcAlimentoId = inicial.food.id;
      calcCantidad = inicial.food.porcion;
    }
    const sel = todos.find((t) => t.food.id === calcAlimentoId);
    const food = sel ? sel.food : null;

    main.innerHTML = `
      <div class="meal-card calc-panel">
        <div class="meal-header"><h3>${food ? escapeHtml(food.nombre) : "Elige un alimento"}</h3>
        ${food ? `<span class="kcal-badge">${escapeHtml(food.porcionTexto)}${food.estado ? ` · ${escapeHtml(food.estado)}` : ""}</span>` : ""}</div>
        ${
          food
            ? `<div class="calc-amount">
                <label for="calc-cantidad">Cantidad en ${escapeHtml(food.unidadCantidad || food.unidadTexto || food.unidad)}</label>
                <div class="calc-amount-row">
                  <input id="calc-cantidad" type="number" inputmode="decimal" min="0" step="any" value="${calcCantidad}" />
                  <span>${escapeHtml(food.unidadTexto || food.unidad)}</span>
                </div>
                <div class="calc-chips">
                  ${(food.unidad === "g" || food.unidad === "mL" ? [50, 100, 150, 200, 300] : [1, 2, 3, 4]).map((g) => `<button type="button" class="option-chip" data-gramos="${g}"><span class="option-chip-label">${g} ${escapeHtml(g === 1 ? food.unidadTexto : food.unidadCantidad || food.unidadTexto)}</span></button>`).join("")}
                </div>
              </div>
              <div id="calc-result">${calcResultadoHtml(food, calcCantidad)}</div>`
            : ""
        }
      </div>
      <div class="calc-search">
        <input id="calc-busqueda" type="search" placeholder="Buscar entre 227 alimentos… (boniato, pollo, avena)" value="${escapeHtml(calcBusqueda)}" autocomplete="off" />
      </div>
      <div id="calc-list">${calcListaHtml()}</div>
      <div class="meal-card">
        <div class="meal-header"><h3>Notas de uso</h3></div>
        <ul class="food-list">
          ${(alimentos.notas || []).map((n) => `<li class="food-item"><div class="food-macro" style="font-size:0.82rem">${escapeHtml(n)}</div></li>`).join("")}
        </ul>
      </div>
    `;

    const bindLista = () => {
      $$("[data-alimento]", main).forEach((el) => {
        const pick = () => {
          const found = calcTodos().find((t) => t.food.id === el.dataset.alimento);
          if (!found) return;
          calcAlimentoId = found.food.id;
          calcCantidad = found.food.porcion;
          render();
          window.scrollTo(0, 0);
        };
        el.onclick = pick;
        el.onkeydown = (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            pick();
          }
        };
      });
    };
    bindLista();

    const search = $("#calc-busqueda", main);
    if (search) {
      search.oninput = () => {
        calcBusqueda = search.value;
        $("#calc-list", main).innerHTML = calcListaHtml();
        bindLista();
      };
    }
    const amount = $("#calc-cantidad", main);
    if (amount && food) {
      amount.oninput = () => {
        const v = parseFloat(String(amount.value).replace(",", "."));
        calcCantidad = Number.isFinite(v) && v >= 0 ? v : 0;
        $("#calc-result", main).innerHTML = calcResultadoHtml(food, calcCantidad);
      };
    }
    $$("[data-gramos]", main).forEach((btn) => {
      btn.onclick = () => {
        calcCantidad = Number(btn.dataset.gramos);
        if (amount) amount.value = calcCantidad;
        if (food) $("#calc-result", main).innerHTML = calcResultadoHtml(food, calcCantidad);
      };
    });
  }

  function openFoodPicker(slotId, optionId, grupoId) {
    const slot = getSlot(slotId);
    const option = slot && slot.opciones.find((o) => o.id === optionId);
    const grupo = option && (option.grupos || []).find((g) => g.id === grupoId);
    if (!grupo) return;

    foodPicker = { slotId, optionId, grupoId };
    const choices = getFoodChoices(grupo, optionId);
    const selectedIdx = getSelectedFoodIndex(optionId, grupo);
    const root = $("#food-picker-root");
    if (!root) return;

    const items = choices
      .map((food, i) => {
        const isPrimary = i === 0;
        const active = i === selectedIdx;
        return `
          <button type="button" class="picker-item ${active ? "active" : ""}" data-idx="${i}">
            <div class="picker-item-main">
              <span class="picker-item-name">${escapeHtml(food.item)}</span>
              ${isPrimary ? '<span class="picker-badge">Principal</span>' : ""}
            </div>
            <span class="picker-item-qty">${escapeHtml(food.cantidad)}</span>
            ${active ? '<span class="picker-check">✓</span>' : ""}
          </button>`;
      })
      .join("");

    root.innerHTML = `
      <div class="picker-overlay" id="picker-overlay">
        <div class="picker-sheet" role="dialog" aria-modal="true" aria-label="Elegir alimento">
          <div class="picker-handle"></div>
          <div class="picker-title">
            <h3>Elegir alimento</h3>
            ${grupo.macro ? `<p class="text-muted">${escapeHtml(grupo.macro)}</p>` : ""}
          </div>
          <div class="picker-list">${items}</div>
          <button type="button" class="btn btn-ghost btn-block" id="picker-close">Cerrar</button>
        </div>
      </div>`;

    const close = () => {
      foodPicker = null;
      root.innerHTML = "";
    };

    $("#picker-overlay").onclick = (e) => {
      if (e.target.id === "picker-overlay") close();
    };
    $("#picker-close").onclick = close;
    $$(".picker-item", root).forEach((btn) => {
      btn.onclick = () => {
        setSelectedFood(optionId, grupoId, Number(btn.dataset.idx));
        close();
        render();
      };
    });
  }

  // ——— Dieta (constructor por perfil; no toca la zona Comer) ———
  // Cada perfil (Gustavo/Karla) crea su dieta con los 227 alimentos de la
  // biblioteca. Todo vive en localStorage de este dispositivo: guardado
  // automático conforme se toca y copias con nombre con «Guardar dieta».
  const MI_DIETA_KEY = "gus-fitness-mi-dieta-v1";
  const DIETA_PERFILES = [
    { id: "gustavo", name: "Gustavo" },
    { id: "karla", name: "Karla" },
  ];
  const DIETA_BLOQUES = [
    { id: "hidratos", name: "Hidratos", emoji: "🍚" },
    { id: "proteina", name: "Proteína", emoji: "🍗" },
    { id: "grasa", name: "Grasa", emoji: "🥑" },
    { id: "fruta", name: "Fruta", emoji: "🍎" },
    { id: "verdura", name: "Verdura", emoji: "🥦" },
    { id: "extra", name: "Extra", emoji: "🧂" },
  ];
  // Clasificación de los 227 por su número en la tabla, sin solapes:
  // Proteína 38 · Hidratos 33 · Grasa 34 · Fruta 26 · Verdura 30 · Extra 66.
  const DIETA_GRUPOS_NUM = {
    proteina: [[1, 24], [31, 42], [102, 102], [181, 181]],
    hidratos: [[25, 30], [51, 70], [72, 77], [123, 123]],
    grasa: [[78, 103], [163, 164], [172, 172], [176, 178], [182, 182], [185, 185], [191, 191]],
    fruta: [[134, 159]],
    verdura: [[71, 71], [104, 122], [124, 133]],
  };
  // Alcohol y refrescos: ocultos en el constructor, siguen en la calculadora.
  const DIETA_OCULTOS_NUM = [[200, 209], [214, 219]];

  function dietaEnRangos(num, rangos) {
    return rangos.some(([a, b]) => num >= a && num <= b);
  }
  function dietaGrupoDe(food) {
    for (const [grupo, rangos] of Object.entries(DIETA_GRUPOS_NUM)) {
      if (dietaEnRangos(food.numero, rangos)) return grupo;
    }
    return "extra";
  }
  function dietaOculto(food) {
    return dietaEnRangos(food.numero, DIETA_OCULTOS_NUM);
  }

  let miDieta = null; // { perfil, perfiles: { gustavo: {actual, guardadas}, karla: {...} } }
  let dietaPicker = null; // { mealId, grupo|null = cualquier alimento, busqueda }

  function dietaComidasBase() {
    return ["Desayuno", "Almuerzo", "Merienda", "Cena"].map((nombre) => ({
      id: dietaUid(),
      nombre,
      items: [],
    }));
  }
  function dietaUid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
  function dietaPerfilBase() {
    return { actual: { nombre: "", comidas: dietaComidasBase() }, guardadas: [] };
  }
  function loadMiDieta() {
    miDieta = {
      perfil: "gustavo",
      perfiles: { gustavo: dietaPerfilBase(), karla: dietaPerfilBase() },
    };
    let raw = null;
    try {
      raw = localStorage.getItem(MI_DIETA_KEY);
    } catch (e) {
      console.warn("No se pudo cargar Mi dieta", e);
      return;
    }
    if (!raw) return;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch (e) {
      console.warn("Mi dieta rota; se preserva en " + MI_DIETA_KEY + ".roto", e);
      preserveBrokenRaw(MI_DIETA_KEY, raw);
      return;
    }
    const st = { issues: 0 };
    const clean = sanitizeMiDieta(parsed, false, st);
    if (!clean) {
      preserveBrokenRaw(MI_DIETA_KEY, raw);
      return;
    }
    // Si hubo que descartar/corregir algo (una comida null, p. ej.), el
    // original queda en la clave .roto antes de guardar encima.
    if (st.issues > 0) preserveBrokenRaw(MI_DIETA_KEY, raw);
    miDieta = clean;
  }
  function saveMiDieta() {
    try {
      localStorage.setItem(MI_DIETA_KEY, JSON.stringify(miDieta));
      return true;
    } catch (e) {
      console.warn("No se pudo guardar Mi dieta", e);
      toast("⚠️ No se pudo guardar la dieta: almacenamiento lleno.", { error: true });
      return false;
    }
  }
  function dietaPerfilActual() {
    return miDieta.perfiles[miDieta.perfil];
  }
  function dietaFoodById(id) {
    for (const { food } of calcTodos()) if (food.id === id) return food;
    return null;
  }
  function dietaItemMacros(food, cantidad) {
    const factor = food.porcion ? cantidad / food.porcion : 0;
    return {
      kcal: (food.kcal || 0) * factor,
      hidratos: (food.carbohidratos || 0) * factor,
      proteina: (food.proteinas || 0) * factor,
      grasa: (food.grasas || 0) * factor,
    };
  }
  function dietaTotales(comidas) {
    const t = { kcal: 0, hidratos: 0, proteina: 0, grasa: 0 };
    for (const comida of comidas) {
      for (const item of comida.items) {
        const food = dietaFoodById(item.alimentoId);
        if (!food) continue;
        const m = dietaItemMacros(food, item.cantidad);
        t.kcal += m.kcal;
        t.hidratos += m.hidratos;
        t.proteina += m.proteina;
        t.grasa += m.grasa;
      }
    }
    return t;
  }
  function dietaTotalesTexto(t, largo) {
    const kcal = `${fmtCalc(t.kcal, 0)} kcal`;
    if (largo) {
      return `${kcal} · Hidratos ${fmtCalc(t.hidratos, 1)} g · Proteína ${fmtCalc(t.proteina, 1)} g · Grasa ${fmtCalc(t.grasa, 1)} g`;
    }
    return `${kcal} · H ${fmtCalc(t.hidratos, 1)} g · P ${fmtCalc(t.proteina, 1)} g · G ${fmtCalc(t.grasa, 1)} g`;
  }
  function dietaRefrescarTotales(main) {
    const perfil = dietaPerfilActual();
    const dia = $("#dieta-total-dia", main);
    if (dia) dia.textContent = dietaTotalesTexto(dietaTotales(perfil.actual.comidas), true);
    for (const comida of perfil.actual.comidas) {
      const el = $(attrSelector("data-dieta-total", comida.id), main);
      if (el) el.textContent = dietaTotalesTexto(dietaTotales([comida]), false);
    }
  }

  function dietaPickerListaHtml() {
    const terms = calcNorm(dietaPicker.busqueda.trim()).split(/\s+/).filter(Boolean);
    const foods = calcTodos()
      .map((t) => t.food)
      .filter((f) => !dietaOculto(f))
      .filter((f) => !dietaPicker.grupo || dietaGrupoDe(f) === dietaPicker.grupo)
      .filter((f) => {
        if (!terms.length) return true;
        const texto = calcNorm(`${f.nombre} ${f.estado || ""} ${f.numero || ""}`);
        return terms.every((t) => texto.includes(t));
      });
    const LIMITE = 60;
    const mostrados = foods.slice(0, LIMITE);
    if (!mostrados.length) {
      return `<div class="empty-state"><p>Sin resultados para «${escapeHtml(dietaPicker.busqueda)}».</p></div>`;
    }
    const items = mostrados
      .map(
        (food) => `
        <button type="button" class="picker-item" data-dieta-pick="${escapeHtml(food.id)}">
          <div class="picker-item-main">
            <span class="picker-item-name">${escapeHtml(food.nombre)}</span>
            ${dietaPicker.grupo ? "" : `<span class="picker-badge">${escapeHtml(DIETA_BLOQUES.find((b) => b.id === dietaGrupoDe(food)).name)}</span>`}
          </div>
          <span class="picker-item-qty">${fmtCalc(food.kcal, 0)} kcal / ${escapeHtml(food.porcionTexto)}</span>
        </button>`
      )
      .join("");
    const nota =
      foods.length > LIMITE
        ? `<p class="calc-per100">Mostrando ${LIMITE} de ${foods.length}. Busca por nombre para acotar.</p>`
        : "";
    return `<div class="picker-list">${items}</div>${nota}`;
  }

  function openDietaPicker(main, mealId, grupo) {
    dietaPicker = { mealId, grupo, busqueda: "" };
    const root = $("#dieta-picker-root", main);
    if (!root) return;
    const bloque = DIETA_BLOQUES.find((b) => b.id === grupo);
    root.innerHTML = `
      <div class="picker-overlay dieta-picker-overlay" id="dieta-picker-overlay">
        <div class="picker-sheet dieta-picker-sheet" role="dialog" aria-modal="true" aria-label="Añadir alimento">
          <div class="picker-handle"></div>
          <div class="picker-title">
            <h3>${bloque ? `Añadir ${bloque.name.toLowerCase()}` : "Añadir cualquier alimento"}</h3>
            <p class="text-muted">Toca un alimento para añadirlo a la comida</p>
          </div>
          <div class="calc-search" style="margin:0 0 10px">
            <input id="dieta-picker-busqueda" type="search" placeholder="Buscar alimento…" autocomplete="off" />
          </div>
          <div id="dieta-picker-list">${dietaPickerListaHtml()}</div>
          <button type="button" class="btn btn-ghost btn-block" id="dieta-picker-close">Cerrar</button>
        </div>
      </div>`;
    // En iPhone el teclado tapa la parte baja de la hoja: se ata el overlay
    // a la zona visible real (visualViewport) para que las opciones queden
    // siempre por encima del teclado, también cuando quedan 1 o 2.
    const overlay = $("#dieta-picker-overlay", root);
    const vv = window.visualViewport;
    const ajustarAlTeclado = () => {
      if (!vv || !overlay) return;
      overlay.style.top = `${vv.offsetTop}px`;
      overlay.style.height = `${vv.height}px`;
      overlay.style.bottom = "auto";
    };
    if (vv) {
      vv.addEventListener("resize", ajustarAlTeclado);
      vv.addEventListener("scroll", ajustarAlTeclado);
      ajustarAlTeclado();
    }
    const close = () => {
      if (vv) {
        vv.removeEventListener("resize", ajustarAlTeclado);
        vv.removeEventListener("scroll", ajustarAlTeclado);
      }
      dietaPicker = null;
      root.innerHTML = "";
    };
    const bind = () => {
      $$("[data-dieta-pick]", root).forEach((btn) => {
        btn.onclick = () => {
          const food = dietaFoodById(btn.dataset.dietaPick);
          const comida = dietaPerfilActual().actual.comidas.find((c) => c.id === mealId);
          if (food && comida) {
            comida.items.push({
              uid: dietaUid(),
              alimentoId: food.id,
              grupo: grupo || dietaGrupoDe(food),
              cantidad: food.porcion,
            });
            saveMiDieta();
          }
          close();
          render();
        };
      });
    };
    bind();
    const busquedaInput = $("#dieta-picker-busqueda", root);
    busquedaInput.onfocus = ajustarAlTeclado;
    busquedaInput.oninput = (ev) => {
      dietaPicker.busqueda = ev.target.value;
      const lista = $("#dieta-picker-list", root);
      lista.innerHTML = dietaPickerListaHtml();
      const scroll = $(".picker-list", lista);
      if (scroll) scroll.scrollTop = 0;
      ajustarAlTeclado();
      bind();
    };
    $("#dieta-picker-overlay", root).onclick = (e) => {
      if (e.target.id === "dieta-picker-overlay") close();
    };
    $("#dieta-picker-close", root).onclick = close;
  }

  function renderDieta(main) {
    const perfilInfo = DIETA_PERFILES.find((p) => p.id === miDieta.perfil);
    setTopbar("Dieta", `Dieta de ${perfilInfo.name}`);
    if (!alimentos) {
      main.innerHTML = `<div class="empty-state"><p>No se pudo cargar la biblioteca de alimentos. Recarga la página.</p></div>`;
      return;
    }
    const perfil = dietaPerfilActual();
    const actual = perfil.actual;

    const perfilesHtml = DIETA_PERFILES.map((p) => {
      const prog = PROGRAMS.find((pr) => pr.id === p.id);
      const activa = p.id === miDieta.perfil;
      return `
        <button type="button" class="card card-clickable dieta-perfil ${activa ? "dieta-perfil-activa" : ""}" data-dieta-perfil="${escapeHtml(p.id)}" aria-pressed="${activa ? "true" : "false"}" style="display:block;width:100%;text-align:left;font-family:inherit;color:inherit">
          <div class="card-row">
            <div class="card-icon"${prog && prog.photo ? ' style="overflow:hidden;padding:0"' : ""}>${prog && prog.photo ? `<img src="${prog.photo}" alt="" width="44" height="44" style="width:100%;height:100%;object-fit:cover;display:block" />` : "🥗"}</div>
            <div class="card-body">
              <h3>${escapeHtml(p.name)} ${activa ? '<span class="badge">En edición</span>' : ""}</h3>
              <p>${miDieta.perfiles[p.id].guardadas.length} dieta${miDieta.perfiles[p.id].guardadas.length === 1 ? "" : "s"} guardada${miDieta.perfiles[p.id].guardadas.length === 1 ? "" : "s"}</p>
            </div>
            <span class="chevron">›</span>
          </div>
        </button>`;
    }).join("");

    const comidasHtml = actual.comidas
      .map((comida) => {
        const bloquesHtml = DIETA_BLOQUES.map((bloque) => {
          const items = comida.items.filter((i) => i.grupo === bloque.id);
          const itemsHtml = items
            .map((item) => {
              const food = dietaFoodById(item.alimentoId);
              if (!food) {
                return `
              <li class="food-item dieta-item" data-dieta-item="${escapeHtml(item.uid)}">
                <div class="food-main">
                  <span class="food-name">⚠ Alimento ya no disponible</span>
                  <button type="button" class="dieta-quitar" data-dieta-quitar="${escapeHtml(item.uid)}" aria-label="Quitar alimento ya no disponible">✕</button>
                </div>
                <div class="food-macro">Estaba en la dieta con cantidad ${escapeHtml(String(item.cantidad).replace(".", ","))} y ya no está en la biblioteca: no suma en los totales. Quítalo con ✕.</div>
              </li>`;
              }
              const m = dietaItemMacros(food, item.cantidad);
              return `
              <li class="food-item dieta-item" data-dieta-item="${escapeHtml(item.uid)}">
                <div class="food-main">
                  <span class="food-name">${escapeHtml(food.nombre)}</span>
                  <button type="button" class="dieta-quitar" data-dieta-quitar="${escapeHtml(item.uid)}" aria-label="Quitar ${escapeHtml(food.nombre)}">✕</button>
                </div>
                <div class="food-macro">${escapeHtml(food.porcionTexto)}${food.estado ? ` · ${escapeHtml(food.estado)}` : ""} · <span data-dieta-macros="${escapeHtml(item.uid)}">${dietaTotalesTexto(m, false)}</span></div>
                <div class="dieta-cantidad">
                  <input type="text" inputmode="decimal" autocomplete="off" data-dieta-cantidad="${escapeHtml(item.uid)}" value="${escapeHtml(String(item.cantidad).replace(".", ","))}" aria-label="Cantidad de ${escapeHtml(food.nombre)}" />
                  <span>${escapeHtml(food.unidadTexto || food.unidad)}</span>
                </div>
              </li>`;
            })
            .join("");
          return `
          <div class="dieta-bloque">
            <div class="dieta-bloque-header">
              <span>${bloque.emoji} ${bloque.name}</span>
              <button type="button" class="btn btn-ghost btn-sm" data-dieta-add="${escapeHtml(comida.id)}:${escapeHtml(bloque.id)}">+ Añadir</button>
            </div>
            ${itemsHtml ? `<ul class="food-list">${itemsHtml}</ul>` : ""}
          </div>`;
        }).join("");
        return `
        <div class="meal-card dieta-comida" data-dieta-comida="${escapeHtml(comida.id)}">
          <div class="meal-header dieta-comida-header">
            <input type="text" class="dieta-comida-nombre" data-dieta-nombre="${escapeHtml(comida.id)}" value="${escapeHtml(comida.nombre)}" maxlength="60" aria-label="Nombre de la comida" />
            <button type="button" class="dieta-quitar" data-dieta-quitar-comida="${escapeHtml(comida.id)}" aria-label="Quitar comida">✕</button>
          </div>
          <p class="dieta-comida-total" data-dieta-total="${escapeHtml(comida.id)}">${dietaTotalesTexto(dietaTotales([comida]), false)}</p>
          ${bloquesHtml}
          <div style="padding:10px 16px 14px">
            <button type="button" class="btn btn-ghost btn-block" data-dieta-add-any="${escapeHtml(comida.id)}">+ Añadir cualquier alimento</button>
          </div>
        </div>`;
      })
      .join("");

    const guardadasHtml = perfil.guardadas.length
      ? perfil.guardadas
          .map((g) => {
            const faltan = g.comidas.reduce(
              (n, c) => n + c.items.filter((i) => !dietaFoodById(i.alimentoId)).length,
              0
            );
            return `
          <div class="card dieta-guardada">
            <div class="card-row">
              <div class="card-icon">💾</div>
              <div class="card-body">
                <h3>${escapeHtml(g.nombre)}</h3>
                <p>${g.comidas.length} comidas · ${dietaTotalesTexto(dietaTotales(g.comidas), false)}${g.guardadaEn ? ` · ${escapeHtml(fmtDateShort(g.guardadaEn))}` : ""}${faltan ? ` · ⚠ ${faltan} alimento${faltan === 1 ? "" : "s"} ya no disponible${faltan === 1 ? "" : "s"}` : ""}</p>
              </div>
            </div>
            <div class="dieta-guardada-acciones">
              <button type="button" class="btn btn-primary btn-sm" data-dieta-cargar="${escapeHtml(g.id)}">Cargar</button>
              <button type="button" class="btn btn-ghost btn-sm" data-dieta-borrar="${escapeHtml(g.id)}">Borrar</button>
            </div>
          </div>`;
          })
          .join("")
      : `<div class="empty-state"><p>Aún no hay dietas guardadas de ${escapeHtml(perfilInfo.name)}. Monta la dieta y pulsa «Guardar dieta».</p></div>`;

    main.innerHTML = `
      <p class="section-label">¿De quién es la dieta?</p>
      ${perfilesHtml}
      <div class="kcal-total dieta-total-dia">Total del día · <strong id="dieta-total-dia">${dietaTotalesTexto(dietaTotales(actual.comidas), true)}</strong></div>
      <p class="section-label">Comidas (${actual.comidas.length})</p>
      ${comidasHtml}
      <button type="button" class="btn btn-ghost btn-block" id="dieta-add-comida" style="margin-bottom:14px" ${actual.comidas.length >= DIETA_MAX_COMIDAS ? "disabled" : ""}>${actual.comidas.length >= DIETA_MAX_COMIDAS ? `+ Añadir comida (máximo ${DIETA_MAX_COMIDAS})` : "+ Añadir comida"}</button>
      <div class="meal-card dieta-guardar">
        <div class="meal-header"><h3>Guardar esta dieta</h3></div>
        <div style="padding:0 16px 14px">
          <input type="text" id="dieta-nombre-guardar" class="dieta-nombre-input" maxlength="80"
            placeholder="Nombre, p. ej. Dieta de ${escapeHtml(perfilInfo.name)}"
            value="${escapeHtml(actual.nombre)}" aria-label="Nombre de la dieta" />
          <button type="button" class="btn btn-primary btn-block" id="dieta-guardar" style="margin-top:10px">Guardar dieta</button>
          <button type="button" class="btn btn-ghost btn-block" id="dieta-nueva" style="margin-top:8px">Empezar una dieta nueva</button>
          <p class="calc-per100">Se guarda solo en este móvil, conforme tocas. Ir para atrás nunca borra nada.</p>
        </div>
      </div>
      <p class="section-label">Dietas guardadas de ${escapeHtml(perfilInfo.name)}</p>
      ${guardadasHtml}
      <div id="dieta-picker-root"></div>
    `;

    $$("[data-dieta-perfil]", main).forEach((btn) => {
      btn.onclick = () => {
        miDieta.perfil = btn.dataset.dietaPerfil;
        saveMiDieta();
        render();
      };
    });

    $$("[data-dieta-nombre]", main).forEach((input) => {
      input.oninput = () => {
        const comida = actual.comidas.find((c) => c.id === input.dataset.dietaNombre);
        if (comida) {
          comida.nombre = input.value;
          saveMiDieta();
        }
      };
    });

    $$("[data-dieta-cantidad]", main).forEach((input) => {
      const buscarItem = () => {
        for (const comida of actual.comidas) {
          const item = comida.items.find((i) => i.uid === input.dataset.dietaCantidad);
          if (item) return item;
        }
        return null;
      };
      const refrescar = (item) => {
        const food = dietaFoodById(item.alimentoId);
        const macros = $(attrSelector("data-dieta-macros", item.uid), main);
        if (food && macros) {
          macros.textContent = dietaTotalesTexto(dietaItemMacros(food, item.cantidad), false);
        }
        dietaRefrescarTotales(main);
      };
      input.oninput = () => {
        const item = buscarItem();
        if (!item) return;
        // Vaciar el campo mientras edita no guarda 0: si la app se cierra
        // en ese momento, la cantidad anterior sigue guardada.
        if (String(input.value).trim() === "") return;
        const v = dietaParseCantidad(input.value);
        if (v == null) return;
        const food = dietaFoodById(item.alimentoId);
        item.cantidad = Math.min(v, dietaCantidadMax(food));
        saveMiDieta();
        refrescar(item);
      };
      input.onblur = () => {
        const item = buscarItem();
        if (!item) return;
        // Al salir del campo sí: vacío queda a 0, texto raro vuelve al
        // valor guardado y lo que pase del tope se queda en el tope.
        if (String(input.value).trim() === "") {
          item.cantidad = 0;
        } else {
          const v = dietaParseCantidad(input.value);
          if (v != null) {
            const food = dietaFoodById(item.alimentoId);
            item.cantidad = Math.min(v, dietaCantidadMax(food));
          }
        }
        saveMiDieta();
        input.value = String(item.cantidad).replace(".", ",");
        refrescar(item);
      };
      input.onkeydown = (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          input.blur();
        }
      };
    });

    $$("[data-dieta-quitar]", main).forEach((btn) => {
      btn.onclick = () => {
        for (const comida of actual.comidas) {
          comida.items = comida.items.filter((i) => i.uid !== btn.dataset.dietaQuitar);
        }
        saveMiDieta();
        render();
      };
    });

    $$("[data-dieta-quitar-comida]", main).forEach((btn) => {
      btn.onclick = () => {
        const comida = actual.comidas.find((c) => c.id === btn.dataset.dietaQuitarComida);
        if (!comida) return;
        if (comida.items.length && !confirm(`¿Quitar «${comida.nombre}» con sus alimentos?`)) return;
        actual.comidas = actual.comidas.filter((c) => c.id !== comida.id);
        saveMiDieta();
        render();
      };
    });

    $$("[data-dieta-add]", main).forEach((btn) => {
      btn.onclick = () => {
        const [mealId, grupo] = btn.dataset.dietaAdd.split(":");
        openDietaPicker(main, mealId, grupo);
      };
    });
    $$("[data-dieta-add-any]", main).forEach((btn) => {
      btn.onclick = () => openDietaPicker(main, btn.dataset.dietaAddAny, null);
    });

    $("#dieta-add-comida", main).onclick = () => {
      if (actual.comidas.length >= DIETA_MAX_COMIDAS) {
        toast(`Máximo ${DIETA_MAX_COMIDAS} comidas por dieta`);
        return;
      }
      const nombres = ["Desayuno", "Almuerzo", "Merienda", "Cena"];
      actual.comidas.push({
        id: dietaUid(),
        nombre: nombres[actual.comidas.length] || `Comida ${actual.comidas.length + 1}`,
        items: [],
      });
      saveMiDieta();
      render();
    };

    const nombreInput = $("#dieta-nombre-guardar", main);
    nombreInput.oninput = () => {
      actual.nombre = nombreInput.value;
      saveMiDieta();
    };
    $("#dieta-guardar", main).onclick = () => {
      const nombre =
        nombreInput.value.trim() || `Dieta de ${perfilInfo.name} · ${fmtDateTiny()}`;
      const existente = perfil.guardadas.find(
        (g) => g.nombre.toLowerCase() === nombre.toLowerCase()
      );
      if (existente && !confirm(`Ya hay una dieta guardada llamada «${existente.nombre}». ¿Sustituirla?`)) {
        return;
      }
      const copia = {
        id: existente ? existente.id : dietaUid(),
        nombre,
        guardadaEn: new Date().toISOString(),
        comidas: JSON.parse(JSON.stringify(actual.comidas)),
      };
      if (existente) {
        perfil.guardadas[perfil.guardadas.indexOf(existente)] = copia;
      } else {
        perfil.guardadas.unshift(copia);
      }
      actual.nombre = nombre;
      saveMiDieta();
      toast(`Dieta «${nombre}» guardada`);
      render();
    };
    $("#dieta-nueva", main).onclick = () => {
      const tieneAlgo = actual.comidas.some((c) => c.items.length);
      if (
        tieneAlgo &&
        !confirm("¿Empezar una dieta nueva? La que estás editando se vacía; las guardadas no se tocan.")
      ) {
        return;
      }
      perfil.actual = { nombre: "", comidas: dietaComidasBase() };
      saveMiDieta();
      render();
    };

    $$("[data-dieta-cargar]", main).forEach((btn) => {
      btn.onclick = () => {
        const g = perfil.guardadas.find((x) => x.id === btn.dataset.dietaCargar);
        if (!g) return;
        const tieneAlgo = actual.comidas.some((c) => c.items.length);
        if (
          tieneAlgo &&
          !confirm(`¿Cargar «${g.nombre}»? Sustituye la dieta que estás editando.`)
        ) {
          return;
        }
        perfil.actual = {
          nombre: g.nombre,
          comidas: JSON.parse(JSON.stringify(g.comidas)),
        };
        saveMiDieta();
        toast(`Dieta «${g.nombre}» cargada`);
        render();
        window.scrollTo(0, 0);
      };
    });
    $$("[data-dieta-borrar]", main).forEach((btn) => {
      btn.onclick = () => {
        const g = perfil.guardadas.find((x) => x.id === btn.dataset.dietaBorrar);
        if (!g || !confirm(`¿Borrar la dieta guardada «${g.nombre}»?`)) return;
        perfil.guardadas = perfil.guardadas.filter((x) => x.id !== g.id);
        saveMiDieta();
        toast("Dieta borrada");
        render();
      };
    });
  }

  // ——— Revisión (fuera de la navegación; sus datos no se borran) ———
  function renderRevision(main) {
    ensureBwState();
    setTopbar("Revisión", "");

    const saved = isBwSavedForSelected();
    const week = weekDaysFor(bwSelectedDate);
    const draftStr = fmtBwWeight(bwDraft);

    // Body weight weekly statistics
    const bwWeekly = calcBwWeeklyStats(bodyWeights, bwSelectedDate);
    const bwChartPts = bodyWeights.slice(-20).map((e) => ({ val: e.weight, date: fmtDateTiny(e.date) }));
    const bwChartSvg = renderSvgLineChart(bwChartPts, 340, 150, "kg");

    const weekHtml = week
      .map((d) => {
        const selected = d.key === bwSelectedDate;
        const classes = ["bw-day"];
        if (selected) classes.push("selected");
        return `
          <button type="button" class="${classes.join(" ")}" data-bw-date="${escapeHtml(d.key)}" aria-label="Día ${d.letter}" aria-pressed="${selected}">
            <span class="bw-day-letter">${d.letter}</span>
            <span class="bw-day-dot${d.hasData || selected ? " on" : ""}${selected ? " selected" : ""}"></span>
          </button>`;
      })
      .join("");

    const recent = [...bodyWeights].reverse().slice(0, 30);
    let listHtml = "";
    if (recent.length === 0) {
      listHtml = `<p class="bw-empty-list">Aún no hay registros. Guarda tu peso para empezar.</p>`;
    } else {
      listHtml = recent
        .map((entry, i) => {
          const prev = recent[i + 1] ? recent[i + 1].weight : null;
          const delta = fmtBwDelta(entry.weight, prev);
          return `
            <button type="button" class="bw-record" data-bw-jump="${escapeHtml(entry.date)}">
              <span class="bw-record-date">${escapeHtml(fmtBwListDate(entry.date))}</span>
              <span class="bw-record-weight">${fmtBwWeight(entry.weight)} kg</span>
              <span class="bw-record-delta ${delta.cls}">${escapeHtml(delta.text)}</span>
            </button>`;
        })
        .join("");
    }

    let historyHtml = "";
    if (store.history.length === 0) {
      historyHtml = `
        <div class="history-empty bw-history-empty">
          <div class="emoji">📋</div>
          <p><strong>Aún no hay sesiones</strong></p>
          <p>Cuando finalices un entreno, aparecerá aquí con fecha, rutina y series.</p>
        </div>`;
    } else {
      let lastDateLabel = "";
      const items = store.history
        .map((h) => {
          const dateLabel = fmtDateShort(h.finishedAt);
          let dateHeader = "";
          if (dateLabel !== lastDateLabel) {
            dateHeader = `<p class="history-date">${escapeHtml(dateLabel)}</p>`;
            lastDateLabel = dateLabel;
          }

          if (h.isCardio) {
            return `
              ${dateHeader}
              <div class="card history-item cardio-history-item">
                <div class="flex-between">
                  <h3 style="font-size:1rem;font-weight:700">🏃 ${escapeHtml(h.routineName || "Cardio")}</h3>
                  <span class="badge" style="background:#0284c7;color:#fff">${escapeHtml(h.durationMinutes)} min</span>
                </div>
                <p class="text-muted" style="font-size:0.78rem;margin-top:4px">${fmtDate(h.finishedAt)}</p>
                <div class="history-cardio-meta">
                  ${h.calories ? `<span class="set-chip">🔥 ${escapeHtml(h.calories)} kcal</span>` : ""}
                  ${h.distance ? `<span class="set-chip">📍 ${escapeHtml(h.distance)} km</span>` : ""}
                  ${h.hrAvg ? `<span class="set-chip">❤️ ${escapeHtml(h.hrAvg)} ppm</span>` : ""}
                  ${h.rpe ? `<span class="set-chip">⚡ RPE ${escapeHtml(h.rpe)}</span>` : ""}
                </div>
                ${h.notes ? `<p class="history-notes-text"><em>${escapeHtml(h.notes)}</em></p>` : ""}
              </div>`;
          }

          const exHtml = (h.exercises || [])
            .map((ex) => {
              const chips = (ex.sets || [])
                .map((s) => {
                  const rir = s.rir != null ? ` RIR${escapeHtml(s.rir)}` : "";
                  const rpe = s.rpe != null ? ` RPE${escapeHtml(s.rpe)}` : "";
                  const tag = s.type === "warmup" ? " [W]" : s.type === "drop" ? " [D]" : s.type === "failure" ? " [F]" : "";
                  const prTag = s.isPR ? " 🏆" : "";
                  return `<span class="set-chip">${fmtWeight(s.weight)}×${escapeHtml(s.reps)}${rir}${rpe}${tag}${prTag}</span>`;
                })
                .join("");
              return `<div><strong style="color:inherit">${escapeHtml(ex.name)}</strong><br/>${chips}</div>`;
            })
            .join("");

          const totalSets = (h.exercises || []).reduce((n, e) => n + (e.sets || []).length, 0);
          return `
            ${dateHeader}
            <div class="card history-item">
              <div class="flex-between">
                <h3 style="font-size:1rem;font-weight:700">${escapeHtml(h.routineName)}</h3>
                <span class="badge-muted badge">${totalSets} series</span>
              </div>
              <p class="text-muted" style="font-size:0.78rem;margin-top:4px">${fmtDate(h.finishedAt)}</p>
              <div class="history-ex">${exHtml}</div>
            </div>`;
        })
        .join("");
      historyHtml = items;
    }

    main.innerHTML = `
      <section class="bw-panel" aria-label="Peso corporal">
        <div class="bw-weekly-summary card">
          <div class="bw-weekly-row">
            <div class="bw-weekly-stat">
              <span class="label">Media esta semana</span>
              <span class="val accent">${bwWeekly.thisAvg != null ? bwWeekly.thisAvg + " kg" : "—"}</span>
            </div>
            <div class="bw-weekly-stat">
              <span class="label">Semana anterior</span>
              <span class="val">${bwWeekly.prevAvg != null ? bwWeekly.prevAvg + " kg" : "—"}</span>
            </div>
            <div class="bw-weekly-stat">
              <span class="label">Tendencia</span>
              <span class="val">${bwWeekly.delta != null ? (bwWeekly.delta > 0 ? "+" : "") + bwWeekly.delta + " kg" : "—"}</span>
            </div>
          </div>
          <div class="bw-interpretation ${bwWeekly.statusClass}">
            <span>${escapeHtml(bwWeekly.label)}</span>
          </div>
        </div>

        <div class="bw-week" role="group" aria-label="Días de la semana">
          ${weekHtml}
        </div>

        <div class="bw-editor">
          <div class="bw-stepper">
            <button type="button" class="bw-circle-btn" id="bw-minus" aria-label="Bajar 0,1 kg">−</button>
            <div class="bw-value-wrap">
              <input
                class="bw-value-input"
                id="bw-input"
                type="text"
                inputmode="decimal"
                autocomplete="off"
                aria-label="Peso en kilogramos"
                value="${escapeHtml(draftStr)}"
              />
              <span class="bw-unit">kg</span>
            </div>
            <button type="button" class="bw-circle-btn" id="bw-plus" aria-label="Subir 0,1 kg">+</button>
          </div>
          <p class="bw-hint">En ayunas, por la mañana y después del baño.</p>
          <button type="button" class="bw-save ${saved ? "saved" : ""}" id="bw-save">
            ${saved ? "Guardado" : "Guardar"}
          </button>
        </div>

        <div class="prog-svg-wrap" style="margin-top:14px">
          <div class="prog-svg-title">Tendencia de peso corporal</div>
          ${bwChartSvg}
        </div>

        <p class="bw-section-label">Últimos registros</p>
        <div class="bw-records">${listHtml}</div>
      </section>

      <p class="bw-section-label bw-history-label">Historial de entrenos y cardio</p>
      <div class="bw-history">${historyHtml}</div>

      <!-- Copias de Seguridad y Exportación -->
      <section class="card backup-card" style="margin-top:20px">
        <h3 style="font-size:1rem;font-weight:700;margin-bottom:4px">Copia de Seguridad y Datos</h3>
        <p class="text-muted" style="font-size:0.8rem;margin-bottom:12px">
          Tus datos viven en el almacenamiento local del navegador. Descarga copias periódicas para no perder tu historial.
        </p>
        <div class="backup-actions">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-export-backup">
            📥 Descargar Backup (JSON)
          </button>
          <label class="btn btn-secondary btn-sm" style="display:inline-flex;align-items:center;cursor:pointer">
            📤 Restaurar Backup
            <input type="file" id="input-import-backup" accept=".json" style="display:none" />
          </label>
          <button type="button" class="btn btn-ghost btn-sm" id="btn-export-csv">
            📊 Exportar Historial a CSV
          </button>
        </div>
      </section>
    `;

    bindBodyWeight(main);
    bindBackupButtons(main);
  }

  function bindBodyWeight(main) {
    const input = $("#bw-input", main);

    function commitInput() {
      if (!input) return false;
      const parsed = parseWeight(input.value);
      if (parsed == null || parsed < 0 || parsed > 400) {
        toast("Introduce un peso válido");
        input.value = fmtBwWeight(bwDraft);
        return false;
      }
      bwDraft = roundBw(parsed);
      input.value = fmtBwWeight(bwDraft);
      // Refresh save button state without full re-render to keep focus calm
      const btn = $("#bw-save", main);
      if (btn) {
        const saved = isBwSavedForSelected();
        btn.textContent = saved ? "Guardado" : "Guardar";
        btn.classList.toggle("saved", saved);
      }
      return true;
    }

    $$(".bw-day", main).forEach((btn) => {
      btn.onclick = () => {
        selectBwDate(btn.dataset.bwDate);
        render();
      };
    });

    const minus = $("#bw-minus", main);
    const plus = $("#bw-plus", main);
    if (minus) {
      minus.onclick = () => {
        bwDraft = roundBw(Math.max(0, (bwDraft ?? BODY_WEIGHT_DEFAULT) - BODY_WEIGHT_STEP));
        render();
      };
    }
    if (plus) {
      plus.onclick = () => {
        bwDraft = roundBw(Math.min(400, (bwDraft ?? BODY_WEIGHT_DEFAULT) + BODY_WEIGHT_STEP));
        render();
      };
    }

    if (input) {
      input.addEventListener("focus", () => {
        input.select();
      });
      input.addEventListener("blur", () => {
        commitInput();
      });
      input.addEventListener("keydown", (event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          commitInput();
          input.blur();
        }
      });
    }

    const saveBtn = $("#bw-save", main);
    if (saveBtn) {
      saveBtn.onclick = () => {
        if (input) commitInput();
        if (bwDraft == null || bwDraft < 0) {
          toast("Introduce un peso válido");
          return;
        }
        if (isBwSavedForSelected()) {
          toast("Ya guardado");
          return;
        }
        if (upsertBodyWeight(bwSelectedDate, bwDraft)) {
          toast("Peso guardado");
          render();
        }
      };
    }

    $$(".bw-record", main).forEach((btn) => {
      btn.onclick = () => {
        selectBwDate(btn.dataset.bwJump);
        render();
      };
    });
  }

  // ——— Tabs ———
  function switchTab(name) {
    // Cambiar de pestaña nunca descarta el entreno: se guarda lo de pantalla.
    flushSessionInputs();
    stopLiveDurationTimer();
    tab = name;
    selectedExerciseId = null;
    if (name === "hoy") {
      view = "hoy";
      selectedRoutineId = null;
    } else if (name === "entreno") {
      view = "entreno";
      selectedRoutineId = null;
      // Con entreno en curso se entra a su programa (tarjeta con progreso,
      // tocarla lo restaura tal cual); sin entreno, a elegir programa.
      if (store.activeSession) selectProgramForRoutine(store.activeSession.routineId);
      else { selectedProgramId = null; selectedWeekId = null; }
    } else if (name === "comer") {
      view = "comer";
      selectedRoutineId = null;
      loadAlimentos(); // en segundo plano, para la calculadora
    } else if (name === "dieta") {
      view = "dieta";
      selectedRoutineId = null;
      loadAlimentos();
    }
    render();
  }

  // ——— Carga de datos con timeout y copia local ———
  // Red lenta o error HTTP del servidor: se usa la copia guardada en el
  // móvil en vez de quedarse en blanco o sin biblioteca.
  function fetchJsonWithTimeout(url, timeoutMs) {
    const controller =
      typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = controller
      ? setTimeout(() => controller.abort(), timeoutMs || 2500)
      : null;
    const clear = () => {
      if (timer) clearTimeout(timer);
    };
    return fetch(url, controller ? { signal: controller.signal } : undefined).then(
      (res) => {
        if (!res.ok) {
          clear();
          throw new Error("HTTP " + res.status + " al cargar " + url);
        }
        return res.json().then(
          (data) => {
            clear();
            return data;
          },
          (err) => {
            clear();
            throw err;
          }
        );
      },
      (err) => {
        clear();
        throw err;
      }
    );
  }

  // pick: qué parte se guarda en la copia local (routines.json -> array).
  function loadJsonWithLocalCopy(url, cacheKey, pick) {
    return fetchJsonWithTimeout(url, 2500)
      .then((data) => {
        const value = pick ? pick(data) : data;
        if (value == null) throw new Error("Datos no válidos en " + url);
        try {
          localStorage.setItem(cacheKey, JSON.stringify(value));
        } catch (e) {}
        return { data: value, fromCache: false };
      })
      .catch((err) => {
        try {
          const raw = localStorage.getItem(cacheKey);
          if (raw) return { data: JSON.parse(raw), fromCache: true };
        } catch (e) {}
        throw err;
      });
  }

  function cachedAlimentos() {
    try {
      const raw = localStorage.getItem("gus-cached-alimentos");
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  }

  // Alimentos (116 KB) solo hacen falta en Comer/calculadora y Dieta:
  // copia local al instante si la hay y refresco en segundo plano.
  function loadAlimentos() {
    if (alimentosPromise) return alimentosPromise;
    if (!alimentos) alimentos = cachedAlimentos();
    const hadAlimentos = !!alimentos;
    alimentosLoadFailed = false;
    alimentosPromise = loadJsonWithLocalCopy(
      "alimentos.json",
      "gus-cached-alimentos"
    ).then(
      (result) => {
        alimentos = result.data;
        alimentosLoadFailed = false;
        if (!hadAlimentos && (view === "dieta" || view === "alimentos")) render();
      },
      () => {
        // Sin red, con error HTTP y sin copia: Dieta/calculadora avisan.
        // Se permite reintentar al volver a entrar en la pestaña.
        alimentosPromise = null;
        alimentosLoadFailed = !alimentos;
        if (!alimentos && (view === "dieta" || view === "alimentos")) render();
      }
    );
    return alimentosPromise;
  }

  // ——— Init ———
  async function init() {
    loadStore();
    loadDietPrefs();
    loadBodyWeights();
    loadMiDieta();

    // Dieta oficial y rutinas sí hacen falta para pintar; cada una con su
    // timeout y su copia local, sin que una tumbe a la otra.
    const settle = (promise) =>
      promise.then(
        (result) => ({ ok: true, result }),
        (err) => ({ ok: false, err })
      );
    const [dietOutcome, routOutcome] = await Promise.all([
      settle(loadJsonWithLocalCopy("dieta.json", "gus-cached-dieta")),
      settle(
        loadJsonWithLocalCopy("routines.json", "gus-cached-routines", (data) =>
          data && Array.isArray(data.routines) ? data.routines : null
        )
      ),
    ]);
    if (!dietOutcome.ok) throw dietOutcome.err;
    if (!routOutcome.ok) throw routOutcome.err;
    dieta = dietOutcome.result.data;
    routines = routOutcome.result.data;
    const bootNotices = [];
    if (dietOutcome.result.fromCache || routOutcome.result.fromCache) {
      bootNotices.push("Modo offline: usando datos guardados");
    }

    // Alimentos no bloquean el primer pintado: copia local ya, red detrás.
    alimentos = cachedAlimentos();
    loadAlimentos();

    // Sesión huérfana (su rutina ya no existe): conservar y avisar, nunca
    // borrar sin decir nada. Se puede descartar desde Hoy.
    if (
      store.activeSession && !store.activeSession.isFree &&
      !routines.some((r) => r.id === store.activeSession.routineId) &&
      !((store.hevy && store.hevy.customRoutines) || [])
        .some((r) => r.id === store.activeSession.routineId)
    ) {
      bootNotices.push(
        "⚠️ Tu entreno en curso es de una rutina que ya no existe. Lo he conservado; descártalo desde Hoy si ya no lo quieres."
      );
    }

    seedLastTimes();
    initSync();

    $$(".tab").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    if ("serviceWorker" in navigator) {
      // Solo recargar por actualización si ya había una versión anterior
      // controlando (en la primera instalación no), y nunca a media
      // sesión en pantalla: se pospone hasta salir de ella.
      const hadController = !!navigator.serviceWorker.controller;
      let updateReloadPending = false;
      const maybeReloadForUpdate = () => {
        if (!updateReloadPending) return;
        if (view === "session" || view === "exercise" || view === "summary") return;
        updateReloadPending = false;
        flushSessionInputs();
        window.location.reload();
      };
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!hadController) return;
        updateReloadPending = true;
        maybeReloadForUpdate();
      });
      setInterval(maybeReloadForUpdate, 5000);
      navigator.serviceWorker
        .register("sw.js")
        .then((reg) => {
          reg.update();
        })
        .catch((err) => {
          console.warn("ServiceWorker registration failed:", err);
        });
    }

    // If there's an active session, don't auto-open it — show on Hoy
    render();
    if (bootNotices.length) {
      toast(bootNotices.join(" "), {
        error: bootNotices.some((n) => n.startsWith("⚠️")),
        duration: 6000,
      });
    }
  }

  init().catch((err) => {
    console.error(err);
    $("#main").innerHTML = `<div class="empty-state"><p>Error al cargar datos. Recarga la página.</p></div>`;
  });
})();