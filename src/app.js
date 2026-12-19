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
    if (field === "weight") return String(value).replace(".", ",");
    return String(value);
  }

  function validateLiveValue(field, raw) {
    const value = String(raw ?? "").trim().replace(",", ".");
    if (field === "rir" && value === "") return { ok: true, value: null };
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
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12, 0, 0);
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

  // ——— Culturismo & Hevy Pro Features ———
  // Helpers for Culturismo & Hevy Pro features
  function calc1RM(weight, reps) {
    const w = Number(weight);
    const r = Number(reps);
    if (!Number.isFinite(w) || !Number.isFinite(r) || w <= 0 || r <= 0) return 0;
    if (r === 1) return Math.round(w * 10) / 10;
    return Math.round(w * (1 + r / 30) * 10) / 10;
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
    const rMin = ex.repsMin || 8;
    const isIso = ex.name && /lateral|p[aá]jaro|curl.*polea|martillo|tr[ií]ceps.*polea/i.test(ex.name);
    const step = isIso ? 1.25 : 2.5;
  
    if (r >= rMax) {
      const nextW = Math.round((w + step) * 100) / 100;
      return {
        text: `Subir a ${fmtWeight(nextW)} kg × ${rMin} reps`,
        short: `🎯 ${fmtWeight(nextW)}kg × ${rMin}`,
        isOverload: true,
      };
    } else {
      return {
        text: `Buscar ${fmtWeight(w)} kg × ${r + 1} reps (+1 rep)`,
        short: `🎯 ${fmtWeight(w)}kg × ${r + 1}`,
        isOverload: true,
      };
    }
  }
  
  // ——— Subir de peso: regla de las dos semanas (pedida por Gus el 2026-12-19) ———
  // Si en un ejercicio lleva dos semanas seguidas (semanas de calendario,
  // lunes a domingo; repetir dentro de la misma semana no cuenta como
  // segunda) con el mismo peso y llegando al tope del rango en todas las
  // series de trabajo, la sesión siguiente marca «Toca subir de peso».
  // No cuentan calentamiento ni la serie descendente (drop). Quedan fuera
  // los ejercicios por tiempo (planks, cardio) y los sin peso registrado.
  function repsTopForSet(ex, idx) {
    // Bloques tipo «1x8-10 y 2x10-12» / «2x8-12 y 1x12-15»: tope por serie.
    const blocks = [...String(ex.targetReps || "").matchAll(/(\d+)\s*x\s*\d+\s*-\s*(\d+)/g)];
    if (blocks.length) {
      const tops = [];
      for (const b of blocks) for (let i = 0; i < Number(b[1]); i++) tops.push(Number(b[2]));
      if (tops.length === ex.sets && tops[idx] != null) return tops[idx];
      if (tops.length === ex.sets && idx >= tops.length) return tops[tops.length - 1];
    }
    if (idx > 0 && ex.hasBackOff && ex.backOffRepsMax != null) return ex.backOffRepsMax;
    return ex.repsMax;
  }

  function weightUpExcluded(ex) {
    if (!ex || ex.repsMax == null) return true;
    if (/plank|cardio/i.test(ex.name || "")) return true;
    if (/cardiovascular/i.test(ex.muscle || "")) return true;
    if (/\b(seg|min)\b/i.test(ex.targetReps || "")) return true;
    return false;
  }

  // Una sesión cumple si todas sus series de trabajo (sin calentamiento ni
  // descendente) tienen peso > 0 y reps al tope de su bloque, y hay al
  // menos las series previstas. Devuelve el vector de pesos o null.
  function qualifyingWeights(ex, sets) {
    const working = (sets || []).filter((s) => s.type !== "warmup" && s.type !== "drop");
    const plannedDrop = (ex.setTypes || []).filter((t) => t === "drop" || t === "warmup").length;
    const planned = Math.max(1, (ex.sets || 1) - plannedDrop);
    if (working.length < planned) return null;
    const weights = [];
    for (let i = 0; i < working.length; i++) {
      const w = Number(working[i].weight);
      const r = Number(working[i].reps);
      const top = repsTopForSet(ex, i);
      if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(r) || top == null || r < top) return null;
      weights.push(Math.round(w * 100) / 100);
    }
    return weights;
  }

  function getWeightUpNotice(ex, history) {
    if (weightUpExcluded(ex)) return null;
    const hist = history || (typeof store !== "undefined" ? store.history : []) || [];
    // Sesión más reciente de cada semana (lunes) en la que aparece el ejercicio.
    const byWeek = new Map();
    const sorted = [...hist]
      .filter((h) => h && !h.isCardio && h.exercises && h.finishedAt)
      .sort((a, b) => new Date(b.finishedAt) - new Date(a.finishedAt));
    for (const h of sorted) {
      const match = h.exercises.find((e) => e.exerciseId === ex.id);
      if (!match) continue;
      const monday = startOfWeekMonday(new Date(h.finishedAt));
      const key = localDateKey(monday);
      if (!byWeek.has(key)) byWeek.set(key, { monday, sets: match.sets });
    }
    const weeks = [...byWeek.values()].sort((a, b) => b.monday - a.monday);
    if (weeks.length < 2) return null;
    const [latest, previous] = weeks;
    // Dos semanas seguidas de calendario, sin hueco entre ellas.
    if (Math.round((latest.monday - previous.monday) / 86400000) !== 7) return null;
    const wLatest = qualifyingWeights(ex, latest.sets);
    const wPrevious = qualifyingWeights(ex, previous.sets);
    if (!wLatest || !wPrevious) return null;
    // Mismo peso serie a serie en ambas semanas.
    if (wLatest.length !== wPrevious.length) return null;
    if (!wLatest.every((w, i) => w === wPrevious[i])) return null;
    const isIso = ex.name && /lateral|p[aá]jaro|curl.*polea|martillo|tr[ií]ceps.*polea/i.test(ex.name);
    const step = isIso ? 1.25 : 2.5;
    return {
      weight: wLatest[0],
      nextWeight: Math.round((wLatest[0] + step) * 100) / 100,
      weeks: 2,
    };
  }
  // ——— Fin subir de peso ———

  function checkSetPR(exId, weight, reps) {
    const w = Number(weight);
    const r = Number(reps);
    if (!Number.isFinite(w) || !Number.isFinite(r) || w <= 0 || r <= 0) return null;
    const est1RM = calc1RM(w, r);
  
    let maxHistoricWeight = 0;
    let maxHistoric1RM = 0;
    let maxRepsAtWeight = 0;
  
    if (store.history && store.history.length > 0) {
      for (const h of store.history) {
        if (h.isCardio || !h.exercises) continue;
        const match = h.exercises.find((e) => e.exerciseId === exId);
        if (!match || !match.sets) continue;
        for (const s of match.sets) {
          if (s.type === "warmup") continue;
          const sw = Number(s.weight) || 0;
          const sr = Number(s.reps) || 0;
          if (sw > maxHistoricWeight) maxHistoricWeight = sw;
          const s1rm = calc1RM(sw, sr);
          if (s1rm > maxHistoric1RM) maxHistoric1RM = s1rm;
          if (sw >= w && sr > maxRepsAtWeight) maxRepsAtWeight = sr;
        }
      }
    }
  
    const stored = store.lastByExercise[exId];
    if (stored && stored.weight != null) {
      const sw = Number(stored.weight) || 0;
      const sr = Number(stored.reps) || 0;
      if (sw > maxHistoricWeight) maxHistoricWeight = sw;
      const s1rm = calc1RM(sw, sr);
      if (s1rm > maxHistoric1RM) maxHistoric1RM = s1rm;
      if (sw >= w && sr > maxRepsAtWeight) maxRepsAtWeight = sr;
    }
  
    if (maxHistoric1RM === 0 && maxHistoricWeight === 0) {
      return null;
    }
  
    if (est1RM > maxHistoric1RM) {
      return { isPR: true, type: "1RM", value: est1RM, label: `1RM: ${est1RM} kg` };
    }
    if (w > maxHistoricWeight) {
      return { isPR: true, type: "weight", value: w, label: `Peso: ${w} kg` };
    }
    if (w >= maxHistoricWeight && r > maxRepsAtWeight) {
      return { isPR: true, type: "reps", value: r, label: `${r} reps` };
    }
  
    return null;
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
      <text x="${c.x}" y="${c.y - 7}" font-size="9" fill="#e4e4e7" text-anchor="middle" font-weight="700">${c.val}</text>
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
  
  function getWeeklyMuscleVolume(history, routList, now = new Date()) {
    const monday = startOfWeekMonday(now);
    const sunday = new Date(monday.getTime() + 7 * 24 * 3600 * 1000 - 1);
  
    const volume = {
      Pecho: 0,
      Espalda: 0,
      Cuádriceps: 0,
      "Isquios / Glúteo": 0,
      Hombros: 0,
      Bíceps: 0,
      Tríceps: 0,
      "Core / Abdomen": 0,
      Gemelos: 0,
    };
  
    if (history && history.length > 0) {
      for (const h of history) {
        if (h.isCardio) continue;
        const finished = new Date(h.finishedAt);
        if (finished < monday || finished > sunday) continue;
        for (const ex of h.exercises || []) {
          const rawMuscle = ex.muscle || findExerciseMuscle(ex.exerciseId);
          const muscle = normalizeMuscle(rawMuscle);
          if (!muscle || volume[muscle] === undefined) continue;
          const effSets = (ex.sets || []).filter((s) => s.type !== "warmup").length;
          volume[muscle] += effSets;
        }
      }
    }
    return { monday, sunday, volume };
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
    const data = {
      app: "Gus Fitness",
      version: 2,
      exportedAt: new Date().toISOString(),
      store,
      dietPrefs,
      bodyWeights,
      restSecsByEx: JSON.parse(localStorage.getItem(REST_BY_EXERCISE_KEY) || "{}"),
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
  
  function importBackupJSON(file) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = JSON.parse(e.target.result);
        if (!data || !data.store) throw new Error("Formato no válido");
        store = data.store;
        if (data.dietPrefs) dietPrefs = data.dietPrefs;
        if (data.bodyWeights) bodyWeights = data.bodyWeights;
        saveStore();
        if (data.dietPrefs) {
          saveDietOptions();
          saveDietFoods();
        }
        if (data.bodyWeights) saveBodyWeights();
        if (data.restSecsByEx) {
          localStorage.setItem(REST_BY_EXERCISE_KEY, JSON.stringify(data.restSecsByEx));
        }
        toast("Copia restaurada correctamente ✓");
        render();
      } catch (err) {
        console.error(err);
        toast("Error al leer el archivo de copia");
      }
    };
    reader.readAsText(file);
  }
  
  function exportHistoryCSV() {
    if (!store.history || store.history.length === 0) {
      toast("No hay historial para exportar");
      return;
    }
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
      "1RM Estimado (kg)",
      "Notas",
    ];
    const rows = [];
    for (const h of store.history) {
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
          h.rpe != null ? `RPE ${h.rpe}` : "—",
          "—",
          `Distancia: ${h.distance || "—"} km, FC: ${h.hrAvg || "—"} ppm, ${h.notes || ""}`,
        ]);
        continue;
      }
  
      for (const ex of h.exercises || []) {
        const exName = ex.name || "Ejercicio";
        const muscle = ex.muscle || findExerciseMuscle(ex.exerciseId) || "";
        (ex.sets || []).forEach((s, idx) => {
          const est1RM = s.weight && s.reps ? calc1RM(s.weight, s.reps) : "—";
          rows.push([
            dateStr,
            timeStr,
            routineName,
            exName,
            muscle,
            idx + 1,
            s.type || "normal",
            s.weight != null ? s.weight : "—",
            s.reps != null ? s.reps : "—",
            s.rir != null ? s.rir : "—",
            est1RM,
            ex.notes || "",
          ]);
        });
      }
    }
  
    const csvContent =
      "\uFEFF" +
      [headers, ...rows]
        .map((row) => row.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(";"))
        .join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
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
  
      $(".btn-step", wrap).forEach((btn) => {
        btn.onclick = () => {
          const delta = Number(btn.dataset.delta);
          target = Math.max(0, Math.round((target + delta) * 100) / 100);
          input.value = target;
          renderCalcBox(wrap);
        };
      });
  
      $(".bar-opt", wrap).forEach((btn) => {
        btn.onclick = () => {
          $(".bar-opt", wrap).forEach((b) => b.classList.remove("active"));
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
          const w = Number(s.weight) || 0;
          const r = Number(s.reps) || 0;
          if (w > sessionBestW) sessionBestW = w;
          const est = calc1RM(w, r);
          if (est > sessionBest1RM) sessionBest1RM = est;
          if (w > maxWeight) maxWeight = w;
          if (est > max1RM) max1RM = est;
        }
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
              ${s.sets.map((st) => `<span class="set-chip">${fmtWeight(st.weight)}×${st.reps}${st.rir != null ? ` @${st.rir}` : ""}</span>`).join("")}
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
    const routine = routines.find((r) => r.id === sess.routineId);
    if (!routine) return;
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
          saveStore();
          renderSession(main);
          toast("Ejercicio eliminado de la sesión");
        }
      };
    });
  }
  
  function openSubstituteModal(exId, main) {
    const sess = store.activeSession;
    if (!sess) return;
    const routine = routines.find((r) => r.id === sess.routineId);
    if (!routine) return;
    const currentEx = (sess.exerciseList || routine.exercises).find((e) => e.id === exId);
    const currentMuscle = currentEx ? findExerciseMuscle(currentEx.id) : null;
  
    const allExercises = [];
    const seenIds = new Set();
    for (const r of routines) {
      for (const e of r.exercises) {
        if (!seenIds.has(e.id) && e.id !== exId) {
          seenIds.add(e.id);
          allExercises.push({
            id: e.id,
            name: e.name,
            muscle: findExerciseMuscle(e.id),
            sets: e.sets || 3,
            repsMin: e.repsMin,
            repsMax: e.repsMax,
          });
        }
      }
    }
  
    allExercises.sort((a, b) => {
      if (a.muscle === currentMuscle && b.muscle !== currentMuscle) return -1;
      if (b.muscle === currentMuscle && a.muscle !== currentMuscle) return 1;
      return a.name.localeCompare(b.name);
    });
  
    function renderList(query = "", wrap) {
      const q = query.toLowerCase().trim();
      const filtered = allExercises.filter(
        (e) => e.name.toLowerCase().includes(q) || e.muscle.toLowerCase().includes(q)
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
            <span class="badge-muscle ${e.muscle === currentMuscle ? "match" : ""}">${escapeHtml(e.muscle)}</span>
          </div>
          <span class="chevron">›</span>
        </button>
      `
        )
        .join("");
  
      $(".substitute-item-btn", container).forEach((btn) => {
        btn.onclick = () => {
          const newId = btn.dataset.newId;
          const newObj = allExercises.find((x) => x.id === newId);
          if (!newObj) return;
  
          if (!sess.exerciseList) sess.exerciseList = routine.exercises.map((x) => ({ ...x }));
          const idx = sess.exerciseList.findIndex((x) => x.id === exId);
          if (idx >= 0) {
            sess.exerciseList[idx] = { ...newObj };
            if (!sess.exercises[newId]) {
              const oldSets = sess.exercises[exId]?.sets || [];
              sess.exercises[newId] = {
                sets: Array.from({ length: newObj.sets || 3 }, (_, i) => ({
                  type: oldSets[i]?.type || "normal",
                  weight: oldSets[i]?.weight || null,
                  reps: oldSets[i]?.reps || null,
                  rir: oldSets[i]?.rir || null,
                  done: false,
                  autoWeight: true,
                })),
                notes: sess.exercises[exId]?.notes || "",
              };
            }
            saveStore();
            closeModal();
            renderSession(main);
            toast(`Sustituido por "${newObj.name}"`);
          }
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
  
      $(".cardio-act-btn", wrap).forEach((btn) => {
        btn.onclick = () => {
          $(".cardio-act-btn", wrap).forEach((b) => b.classList.remove("active"));
          btn.classList.add("active");
          selectedAct = activities.find((a) => a.id === btn.dataset.id) || activities[0];
        };
      });
  
      $(".chip-btn", wrap).forEach((btn) => {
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
  
        store.history.unshift(cardioEntry);
        if (store.history.length > 500) store.history = store.history.slice(0, 500);
        saveStore();
        closeModal();
        toast(`Sesión de ${selectedAct.name} (${dur} min) guardada ✓`);
        render();
      };
    });
  }
  

  // ——— State ———
  let dieta = null;
  let alimentos = null; // biblioteca aparte (alimentos.json), no toca la dieta
  let calcAlimentoId = null;
  let calcCantidad = 100;
  let calcBusqueda = "";
  let routines = [];
  let store = {
    lastByExercise: {}, // exerciseId -> { weight, reps, rir, date }
    history: [], // completed sessions
    activeSession: null, // in-progress workout (sets: {weight,reps,rir,done})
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
  let selectedProgramId = null; // gustavo | karla | gustavo-en-paro | null = elegir programa
  let selectedExerciseId = null;
  // Set on screen per exercise during a live session (falls back to first incomplete).
  let selectedSetByExercise = {};

  // ——— Persistence ———
  function loadStore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        store = {
          lastByExercise: parsed.lastByExercise || {},
          history: parsed.history || [],
          activeSession: parsed.activeSession || null,
        };
        if (store.activeSession && !store.activeSession.startedAt) {
          store.activeSession.startedAt = new Date().toISOString();
        }
      }
    } catch (e) {
      console.warn("No se pudo cargar localStorage", e);
    }
  }

  function saveStore() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
      return true;
    } catch (e) {
      console.warn("No se pudo guardar", e);
      toast("Error al guardar. Espacio de almacenamiento lleno.");
      return false;
    }
  }

  // El entreno en curso se guarda conforme se escribe/marca; ir para atrás
  // (flecha, cambiar de programa, pestañas, salir de la app) nunca lo borra.
  // Solo se descarta al terminarlo o con el botón Descartar confirmado.
  function persistActiveSession() {
    if (store && store.activeSession) saveStore();
  }

  // Vuelca a la sesión lo que haya en pantalla sin confirmar (campo a medio
  // escribir o vaciado) y guarda. Silencioso: sin avisos al navegar.
  function flushSessionInputs() {
    const sess = store && store.activeSession;
    if (!sess) return;
    if (typeof document !== "undefined") {
      document.querySelectorAll(".hevy-table-input").forEach((input) => {
        commitHevyInput(input.dataset.ex, Number(input.dataset.set), input.dataset.field, input.value, { silent: true });
      });
      document.querySelectorAll(".hevy-notes-input").forEach((tx) => {
        if (sess.exercises[tx.dataset.ex]) sess.exercises[tx.dataset.ex].notes = tx.value;
      });
    }
    saveStore();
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
    } catch (e) {
      console.warn("No se pudo guardar opciones de dieta", e);
    }
  }

  function saveDietFoods() {
    try {
      localStorage.setItem(DIET_FOOD_KEY, JSON.stringify(dietPrefs.foods));
    } catch (e) {
      console.warn("No se pudo guardar alimentos de dieta", e);
    }
  }

  function loadBodyWeights() {
    try {
      const raw = localStorage.getItem(BODY_WEIGHT_KEY);
      if (!raw) {
        bodyWeights = [];
        return;
      }
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) {
        bodyWeights = [];
        return;
      }
      bodyWeights = parsed
        .filter((e) => e && typeof e.date === "string" && Number.isFinite(Number(e.weight)))
        .map((e) => ({ date: e.date, weight: roundBw(e.weight) }))
        .sort((a, b) => a.date.localeCompare(b.date));
    } catch (e) {
      console.warn("No se pudo cargar peso corporal", e);
      bodyWeights = [];
    }
  }

  function saveBodyWeights() {
    try {
      localStorage.setItem(BODY_WEIGHT_KEY, JSON.stringify(bodyWeights));
    } catch (e) {
      console.warn("No se pudo guardar peso corporal", e);
      toast("Error al guardar el peso");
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
    for (const r of routines) {
      for (const ex of r.exercises) {
        if (ex.seedLast && !store.lastByExercise[ex.id]) {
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
    saveStore();
  }

  function getLast(exId) {
    return store.lastByExercise[exId] || null;
  }

  function totalSeries(routine) {
    return routine.exercises.reduce((s, e) => s + e.sets, 0);
  }

  // ——— Toast ———
  let toastTimer = null;
  function toast(msg) {
    const el = $("#toast");
    el.textContent = msg;
    el.classList.remove("hidden");
    requestAnimationFrame(() => el.classList.add("show"));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove("show");
      setTimeout(() => el.classList.add("hidden"), 250);
    }, 2200);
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
    try {
      const raw = localStorage.getItem(REST_BY_EXERCISE_KEY);
      if (!raw) return {};
      const obj = JSON.parse(raw);
      return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
    } catch (e) {
      return {};
    }
  }
  function getRestSecsForExercise(exKey) {
    if (exKey) {
      try {
        const n = parseInt(loadRestByExercise()[exKey], 10);
        if (Number.isFinite(n) && n >= 5 && n <= 600) return n;
      } catch (e) {}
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

  let restConfigOpenFor = null; // exercise id when chip panel is open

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
    try {
      if ("vibrate" in navigator && typeof navigator.vibrate === "function") {
        navigator.vibrate([300, 100, 300, 100, 450]);
      }
    } catch (e) {}
  }

  function playRestSound() {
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
              icon: "icon-192.png",
              badge: "icon-192.png",
              vibrate: [300, 100, 300, 100, 450],
              tag: "gus-rest-timer",
              renotify: true,
            });
          }).catch(() => {
            new Notification(title, { body, icon: "icon-192.png" });
          });
        } else {
          new Notification(title, { body, icon: "icon-192.png" });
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

  function applyRestPreferredForExercise(exKey, exName, secs, restartIfActive) {
    const n = saveRestSecsForExercise(exKey, secs);
    const sameActive =
      (restState.active || restState.readyFlash) && restState.exerciseKey === exKey;
    if (sameActive || !(restState.active || restState.readyFlash)) {
      restState.preferredSecs = n;
      if (exKey) {
        restState.exerciseKey = exKey;
        restState.exerciseName = exName || findExerciseName(exKey) || String(exKey);
      }
    }
    if (restartIfActive && sameActive) {
      startRestTimer(n, exKey, exName);
      updateRestDom();
    }
    return n;
  }

  function bumpRestPreferredForExercise(exKey, exName, deltaSecs) {
    const sameActive =
      restState.active && !restState.readyFlash && restState.exerciseKey === exKey;
    if (sameActive) {
      adjustRestTimer(deltaSecs);
      return restState.preferredSecs;
    }
    const n = clampRestSecs(getRestSecsForExercise(exKey) + deltaSecs);
    return applyRestPreferredForExercise(exKey, exName, n, false);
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

  function restChipPanelHtml(ex) {
    const secs = getRestSecsForExercise(ex.id);
    const open = restConfigOpenFor === ex.id;
    const panel = open
      ? `<div class="rest-chip-panel" id="rest-chip-panel">
           <div class="rest-chip-panel-top">
             <span class="rest-chip-panel-label">Descanso · ${escapeHtml(shortExName(ex.name))}</span>
             <span class="rest-chip-panel-secs">${secs}s</span>
           </div>
           <div class="rest-controls rest-controls-compact">
             <button type="button" class="rest-adj" id="btn-chip-rest-minus">−15 s</button>
             <button type="button" class="rest-adj" id="btn-chip-rest-plus">+15 s</button>
           </div>
           <div class="rest-presets">${restPresetsHtml(secs, "chip")}</div>
           <div class="rest-hint">Se guarda para este ejercicio</div>
         </div>`
      : "";
    return `
      <button type="button" class="rest-chip${open ? " open" : ""}" id="btn-rest-chip" aria-expanded="${open ? "true" : "false"}" aria-label="Ajustar descanso ${secs} segundos">⏱ ${secs}s</button>
      ${panel}`;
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

  function wireRestChip(root, ex) {
    const chip = root.querySelector("#btn-rest-chip");
    if (!chip) return;
    chip.onclick = () => {
      restConfigOpenFor = restConfigOpenFor === ex.id ? null : ex.id;
      render();
    };
    const panel = root.querySelector("#rest-chip-panel");
    if (!panel) return;
    const minus = panel.querySelector("#btn-chip-rest-minus");
    if (minus) {
      minus.onclick = () => {
        bumpRestPreferredForExercise(ex.id, ex.name, -15);
        render();
      };
    }
    const plus = panel.querySelector("#btn-chip-rest-plus");
    if (plus) {
      plus.onclick = () => {
        bumpRestPreferredForExercise(ex.id, ex.name, 15);
        render();
      };
    }
    panel.querySelectorAll('.rest-preset[data-secs][data-rest-preset="chip"]').forEach((btn) => {
      btn.onclick = () => {
        applyRestPreferredForExercise(ex.id, ex.name, Number(btn.dataset.secs), true);
        render();
      };
    });
    const custom = panel.querySelector("#btn-rest-custom-chip");
    if (custom) {
      custom.onclick = () => {
        const n = promptRestSecs(getRestSecsForExercise(ex.id));
        if (n == null) return;
        applyRestPreferredForExercise(ex.id, ex.name, n, true);
        render();
      };
    }
  }

  // ——— Session helpers ———
  function startSession(routineId) {
    const routine = routines.find((r) => r.id === routineId);
    if (!routine) return;

    if (store.activeSession && store.activeSession.routineId !== routineId) {
      if (!confirm("Ya hay un entreno en curso. ¿Descartarlo y empezar este?")) {
        return;
      }
    }

    if (store.activeSession && store.activeSession.routineId === routineId) {
      if (!store.activeSession.startedAt) {
        store.activeSession.startedAt = new Date().toISOString();
        saveStore();
      }
      selectedRoutineId = routineId;
      selectedProgramId = programIdForRoutine(routineId);
      selectedExerciseId =
        store.activeSession.currentExId ||
        (routines.find((r) => r.id === routineId) || {}).exercises?.[0]?.id ||
        null;
      view = "session";
      render();
      return;
    }

    const exercises = {};
    for (const ex of routine.exercises) {
      const last = getLast(ex.id);
      const sug = suggestWeight(last ? { ...last, from: "history" } : null);
      // Only set 0 gets an initial suggestion; later sets update after each Registrar serie
      const startWeight = sug ? sug.weight : last && last.weight != null ? last.weight : null;
      exercises[ex.id] = {
        sets: Array.from({ length: ex.sets }, (_, i) => ({
          type: (ex.setTypes && ex.setTypes[i]) || "normal",
          weight: i === 0 ? startWeight : null,
          reps: last ? last.reps : null,
          rir: ex.rir != null ? ex.rir : (last && last.rir != null ? clampRir(last.rir) : null),
          done: false,
          autoWeight: true,
        })),
        notes: ex.notes || "",
      };
    }

    store.activeSession = {
      routineId,
      routineName: routine.name,
      startedAt: new Date().toISOString(),
      exercises,
      exerciseList: routine.exercises.map((e) => ({ ...e })),
      currentExId: routine.exercises[0] ? routine.exercises[0].id : null,
      notes: "",
    };
    saveStore();
    selectedRoutineId = routineId;
    selectedProgramId = programIdForRoutine(routineId);
    selectedExerciseId = store.activeSession.currentExId;
    selectedSetByExercise = {};
    requestScreenWakeLock();
    view = "session";
    render();
  }

  function ensureSessionStartedAt(sess) {
    if (!sess) return;
    if (!sess.startedAt) {
      sess.startedAt = new Date().toISOString();
      saveStore();
    }
  }

  /** Stats for post-workout summary (PRs vs current lastByExercise before save). */
  function computeSessionSummary(sess) {
    const routine = routines.find((r) => r.id === sess.routineId);
    const prog = routine ? sessionProgress(sess, routine) : { done: 0, total: 0 };
    ensureSessionStartedAt(sess);
    const endedAt = new Date();
    const startedMs = new Date(sess.startedAt).getTime();
    const durationMs = Number.isFinite(startedMs) ? endedAt.getTime() - startedMs : 0;

    let volume = 0;
    let exercisesTouched = 0;
    let rirSum = 0;
    let rirCount = 0;
    const prs = [];

    for (const [exId, data] of Object.entries(sess.exercises || {})) {
      const completed = (data.sets || []).filter(
        (s) => s.done && s.weight != null && s.reps != null && s.type !== "warmup"
      );
      if (completed.length === 0) continue;
      exercisesTouched += 1;
      let maxWeight = null;
      for (const s of completed) {
        const w = Number(s.weight);
        const r = Number(s.reps);
        if (Number.isFinite(w) && Number.isFinite(r)) volume += w * r;
        if (Number.isFinite(w) && (maxWeight == null || w > maxWeight)) maxWeight = w;
        if (s.rir != null) {
          const rr = clampRir(s.rir);
          if (rr != null) {
            rirSum += rr;
            rirCount += 1;
          }
        }
      }
      const prev = store.lastByExercise[exId];
      if (
        maxWeight != null &&
        prev &&
        prev.weight != null &&
        Number(maxWeight) > Number(prev.weight)
      ) {
        prs.push({
          exerciseId: exId,
          name: findExerciseName(exId),
          prev: Number(prev.weight),
          next: maxWeight,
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

  /** Listo / Cerrar on summary → persist session and leave live mode. */
  function finishSession() {
    const sess = store.activeSession;
    if (!sess) return;
    ensureSessionStartedAt(sess);

    const logged = [];
    for (const [exId, data] of Object.entries(sess.exercises)) {
      const completed = data.sets.filter((s) => s.done && s.weight != null && s.reps != null);
      if (completed.length === 0) continue;
      const working = completed.filter((s) => s.type !== "warmup");
      const lastSet = (working.length ? working : completed).reduce((best, s) =>
        Number(s.weight) > Number(best.weight) ? s : best
      );
      store.lastByExercise[exId] = {
        weight: lastSet.weight,
        reps: lastSet.reps,
        rir: lastSet.rir != null ? clampRir(lastSet.rir) : null,
        date: new Date().toISOString(),
        seeded: false,
      };
      logged.push({
        exerciseId: exId,
        name: findExerciseName(exId),
        muscle: findExerciseMuscle(exId),
        notes: data.notes || "",
        sets: completed.map((s) => ({
          type: s.type || "normal",
          weight: s.weight,
          reps: s.reps,
          rir: s.rir != null ? clampRir(s.rir) : null,
          isPR: !!s.isPR,
        })),
      });
    }

    if (logged.length === 0) {
      toast("Completa al menos una serie");
      view = "session";
      render();
      return;
    }

    stopLiveDurationTimer();
    store.history.unshift({
      id: "h-" + Date.now(),
      routineId: sess.routineId,
      routineName: sess.routineName,
      finishedAt: new Date().toISOString(),
      startedAt: sess.startedAt,
      exercises: logged,
    });
    // Cap history to 500 entries to prevent localStorage quota overflow
    if (store.history.length > 500) {
      store.history = store.history.slice(0, 500);
    }

    // Try to save before clearing the active session
    const saved = saveStore();
    if (!saved) {
      // Rollback: remove the entry we just added so we can retry later
      store.history.shift();
      toast("No se pudo guardar el entreno. Libera espacio e intenta de nuevo.");
      view = "session";
      render();
      return;
    }
    // Only clear session after successful save
    store.activeSession = null;
    releaseScreenWakeLock();
    clearRestTimer();
    saveStore();
    toast("Entreno guardado ✓");
    selectedRoutineId = null;
    selectedExerciseId = null;
    view = "entreno";
    tab = "entreno";
    render();
  }

  function findExerciseName(exId) {
    for (const r of routines) {
      const ex = r.exercises.find((e) => e.id === exId);
      if (ex) return ex.name;
    }
    return exId;
  }

  function findExercise(exId) {
    for (const r of routines) {
      const ex = r.exercises.find((e) => e.id === exId);
      if (ex) return { exercise: ex, routine: r };
    }
    return null;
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
    if (set.autoWeight === undefined) set.autoWeight = set.weight == null;
    if (!set.type) set.type = "normal";
    return set;
  }

  function getUltimaVez(exId, sess, beforeSetIdx) {
    // Prefer previous session (incl. seeded), else previous set in this session
    const stored = getLast(exId);
    if (stored && (stored.weight != null || stored.reps != null)) return stored;
    if (sess && sess.exercises[exId]) {
      const sets = sess.exercises[exId].sets;
      const limit = beforeSetIdx == null ? sets.length : beforeSetIdx;
      for (let i = limit - 1; i >= 0; i--) {
        const s = sets[i];
        if (s.done && (s.weight != null || s.reps != null)) {
          return { weight: s.weight, reps: s.reps, rir: s.rir, date: null };
        }
      }
    }
    return stored || null;
  }

  function roundWeight(n) {
    return Math.round(Number(n) * 100) / 100;
  }

  /** Plate-friendly default increment: +2,5 kg if weight ≥ 20, else +1,25 kg */
  function defaultWeightIncrement(weight) {
    const w = Number(weight);
    if (!Number.isFinite(w)) return 1.25;
    return w >= 20 ? 2.5 : 1.25;
  }

  function fmtIncrement(n) {
    return Number(n).toLocaleString("es-ES", { maximumFractionDigits: 2 });
  }

  /**
   * Last done working set for RIR suggestions:
   * current session (before setIdx) first, else lastByExercise / history.
   * If the latest done set has no RIR yet, still return it (hint = Sin RIR anterior);
   * caller may fall back to history when needed for RIR-based progression.
   */
  function getLastDoneWorkingSet(exId, sess, beforeSetIdx) {
    if (sess && sess.exercises[exId]) {
      const sets = sess.exercises[exId].sets;
      const limit = beforeSetIdx == null ? sets.length : beforeSetIdx;
      for (let i = limit - 1; i >= 0; i--) {
        const s = sets[i];
        if (s.done && s.weight != null) {
          return {
            weight: s.weight,
            reps: s.reps,
            rir: s.rir != null ? clampRir(s.rir) : null,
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
   * Weight suggestion from last working set.
   * - Same exercise / same session (last.from === "session"):
   *   RIR 0–1 → keep weight ("Mantén"); RIR 2–5 → +increment ("sube peso").
   * - New session / first set (history / missing from):
   *   RIR 0–5 → +increment for next-session progression; null RIR → same weight.
   * Returns { weight, hint, mode, increment, sourceRir } or null.
   */
  function suggestWeight(last) {
    if (!last || last.weight == null || !Number.isFinite(Number(last.weight))) return null;
    const base = Number(last.weight);
    const rir = last.rir != null ? clampRir(last.rir) : null;
    const inc = defaultWeightIncrement(base);
    const fromSession = last.from === "session";

    if (rir == null) {
      return {
        weight: roundWeight(base),
        hint: "Sin RIR anterior",
        mode: "igual",
        increment: 0,
        sourceRir: null,
      };
    }

    // Within this exercise today: hit target (0/1) → do NOT bump between sets
    if (fromSession && (rir === 0 || rir === 1)) {
      return {
        weight: roundWeight(base),
        hint: `Mantén (RIR ${rir})`,
        mode: "hold",
        increment: 0,
        sourceRir: rir,
      };
    }

    // Session RIR 2–5 (too light) OR history/next-session progression (RIR 0–5)
    if (rir === 0) {
      return {
        weight: roundWeight(base + inc),
        hint: `Siguiente: +${fmtIncrement(inc)} kg (llegaste a RIR 0)`,
        mode: "up",
        increment: inc,
        sourceRir: rir,
      };
    }
    if (rir === 1) {
      return {
        weight: roundWeight(base + inc),
        hint: `Siguiente: +${fmtIncrement(inc)} kg (RIR 1; objetivo RIR 0)`,
        mode: "up",
        increment: inc,
        sourceRir: rir,
      };
    }
    // RIR 2–5: weight too light → one increment
    return {
      weight: roundWeight(base + inc),
      hint: `Siguiente: +${fmtIncrement(inc)} kg (RIR ${rir}; sube peso)`,
      mode: "up",
      increment: inc,
      sourceRir: rir,
    };
  }

  function firstIncompleteSetIdx(data) {
    if (!data) return 0;
    const idx = data.sets.findIndex((s) => !s.done);
    return idx === -1 ? Math.max(0, data.sets.length - 1) : idx;
  }

  function viewSetIdxFor(exId, data) {
    const max = Math.max(0, (data && data.sets ? data.sets.length : 1) - 1);
    const remembered = selectedSetByExercise[exId];
    if (Number.isInteger(remembered) && remembered >= 0 && remembered <= max) return remembered;
    return firstIncompleteSetIdx(data);
  }

  function focusSet(exId, setIdx) {
    selectedSetByExercise[exId] = setIdx;
  }

  function findNextCursor(sess, routine, fromExId, fromSetIdx) {
    const exs = routine.exercises;
    let startEx = Math.max(0, exs.findIndex((e) => e.id === fromExId));
    for (let ei = startEx; ei < exs.length; ei++) {
      const ex = exs[ei];
      const data = sess.exercises[ex.id];
      if (!data) continue;
      const startSi = ei === startEx ? fromSetIdx + 1 : 0;
      for (let si = startSi; si < data.sets.length; si++) {
        if (!data.sets[si].done) return { exId: ex.id, setIdx: si };
      }
    }
    // wrap: first incomplete anywhere
    for (const ex of exs) {
      const data = sess.exercises[ex.id];
      if (!data) continue;
      for (let si = 0; si < data.sets.length; si++) {
        if (!data.sets[si].done) return { exId: ex.id, setIdx: si };
      }
    }
    return null;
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
    // Bind topbar action buttons if any
    const finishBtn = $("#btn-finish-session");
    if (finishBtn) finishBtn.onclick = () => requestFinishSession();
  }

  // ——— Hoy ———
  function renderHoy(main) {
    setTopbar("Hoy", saludo());
    const lastWorkout = store.history[0] || null;
    const active = store.activeSession;
    const nextMeal = nextMealHint();

    let activeHtml = "";
    if (active) {
      const routine = routines.find((r) => r.id === active.routineId);
      const prog = routine ? sessionProgress(active, routine) : { done: 0, total: 0 };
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
    const muscleList = ["Pecho", "Espalda", "Cuádriceps", "Isquios / Glúteo", "Hombros", "Bíceps", "Tríceps", "Core / Abdomen", "Gemelos"];
    const volumeBarsHtml = muscleList
      .map((m) => {
        const sets = weeklyVol.volume[m] || 0;
        const target = 16;
        const pct = Math.min(100, Math.round((sets / target) * 100));
        let fillCls = "fill-low";
        if (sets >= 8 && sets <= 16) fillCls = "fill-opt";
        else if (sets > 16) fillCls = "fill-high";

        return `
          <div class="vol-bar-item">
            <div class="vol-bar-labels">
              <span class="vol-muscle-name">${escapeHtml(m)}</span>
              <span class="vol-set-count"><strong>${sets}</strong> / ${target} series</span>
            </div>
            <div class="vol-bar-track">
              <div class="vol-bar-fill ${fillCls}" style="width: ${pct}%"></div>
            </div>
          </div>`;
      })
      .join("");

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

      <p class="section-label">Volumen semanal por músculo</p>
      <div class="weekly-volume-card">
        <div class="weekly-volume-header">
          <div class="weekly-volume-title">Series efectivas realizadas</div>
          <span class="text-muted" style="font-size:0.75rem">${fmtDateTiny(weeklyVol.monday)} – ${fmtDateTiny(weeklyVol.sunday)}</span>
        </div>
        <div class="volume-bars-grid">
          ${volumeBarsHtml}
        </div>
        <div class="volume-legend">
          <span class="legend-item"><span class="legend-dot dot-low"></span> 1–7 Mantenimiento</span>
          <span class="legend-item"><span class="legend-dot dot-opt"></span> 8–16 Óptimo</span>
          <span class="legend-item"><span class="legend-dot dot-high"></span> 17+ Máximo</span>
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
    `;

    const resume = $("#cta-resume");
    if (resume) {
      resume.onclick = () => {
        tab = "entreno";
        selectedRoutineId = active.routineId;
        selectedProgramId = programIdForRoutine(active.routineId);
        selectedExerciseId = active.currentExId || null;
        view = "session";
        render();
      };
    }
    const discard = $("#cta-discard");
    if (discard) {
      discard.onclick = () => {
        if (confirm("¿Descartar el entreno en curso?")) {
          store.activeSession = null;
          releaseScreenWakeLock();
          clearRestTimer();
          saveStore();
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
  // Tres programas de Gus: solo agrupan las rutinas existentes, sin cambiar ids ni datos.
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
  ];

  function programIdForRoutine(routineId) {
    const pr = PROGRAMS.find((p) => p.routineIds.includes(routineId));
    return pr ? pr.id : null;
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
      <div class="card card-clickable routine-card" data-id="${r.id}">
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

    if (!program) {
      // Primero: elegir programa con un botón grande por nombre.
      setTopbar("Entreno", "Elige programa");
      const programCards = PROGRAMS.map((pr) => {
        const list = programRoutines(pr);
        const hasActive = active && pr.routineIds.includes(active.routineId);
        return `
          <button type="button" class="card card-clickable program-card" data-program="${pr.id}" style="display:block;width:100%;text-align:left;font-family:inherit;color:inherit">
            <div class="card-row">
              <div class="card-icon"${pr.photo ? ' style="overflow:hidden;padding:0"' : ""}>${pr.photo ? `<img src="${pr.photo}" alt="" width="44" height="44" style="width:100%;height:100%;object-fit:cover;display:block">` : pr.emoji}</div>
              <div class="card-body">
                <h3>${escapeHtml(pr.name)} ${hasActive ? `<span class="badge">En curso</span>` : ""}</h3>
                <p>${list.length} días · ${escapeHtml(pr.detail)}</p>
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
        ${cardioBannerHtml}
      `;
      $$(".program-card", main).forEach((el) => {
        el.onclick = () => {
          persistActiveSession();
          selectedProgramId = el.dataset.program;
          render();
        };
      });
    } else {
      // Dentro de un programa: solo sus rutinas, con vuelta clara a elegir otro.
      setTopbar("Entreno", program.name, {
        back: () => {
          persistActiveSession();
          selectedProgramId = null;
          render();
        },
      });
      const cards = programRoutines(program)
        .map((r) => routineCardHtml(r, active))
        .join("");
      main.innerHTML = `
        <button type="button" class="btn btn-ghost btn-block" id="btn-change-program" style="margin-bottom:14px">‹ Cambiar de programa</button>
        <p class="section-label">${escapeHtml(program.name)}</p>
        ${cards}
        ${cardioBannerHtml}
      `;
      $("#btn-change-program", main).onclick = () => {
        persistActiveSession();
        selectedProgramId = null;
        render();
      };
    }

    const cardioBtn = $("#btn-cardio-logger", main);
    if (cardioBtn) cardioBtn.onclick = () => openCardioLoggerModal();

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
    return map[id] || "📋";
  }


  function advanceToNextIncomplete(sess, routine, exId, setIdx) {
    const next = findNextCursor(sess, routine, exId, setIdx);
    if (next && !(next.exId === exId && next.setIdx === setIdx)) {
      return next;
    }
    // Skip current incomplete set: jump to next exercise with work left
    const exs = routine.exercises;
    const ei = exs.findIndex((e) => e.id === exId);
    for (let pass = 0; pass < exs.length; pass++) {
      const i = (ei + 1 + pass) % exs.length;
      if (i === ei) continue;
      const d = sess.exercises[exs[i].id];
      if (!d) continue;
      const si = d.sets.findIndex((s) => !s.done);
      if (si >= 0) return { exId: exs[i].id, setIdx: si };
    }
    return null;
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
    const elapsedMs = Date.now() - new Date(sess.startedAt).getTime();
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
    const r = prev.reps != null ? ` × ${prev.reps}` : "";
    const rir = prev.rir != null ? `<span class="hevy-prev-sub">@ ${prev.rir} rir</span>` : "";
    return `<div class="hevy-prev-main">${w}${r}</div>${rir}`;
  }

  function fmtRestSecs(totalSecs) {
    const s = Math.round(Number(totalSecs) || 90);
    const m = Math.floor(s / 60);
    const rem = s % 60;
    if (m > 0 && rem > 0) return `${m}min ${rem}s`;
    if (m > 0) return `${m}min 0s`;
    return `${rem}s`;
  }

  function commitHevyInput(exId, setIdx, field, rawValue, opts = {}) {
    const sess = store.activeSession;
    if (!sess || !sess.exercises[exId] || !sess.exercises[exId].sets[setIdx]) return false;
    const set = sess.exercises[exId].sets[setIdx];
    // Vaciar el campo también se guarda (queda sin valor), no resucita el anterior.
    if (String(rawValue ?? "").trim() === "") {
      set[field] = null;
      if (field === "weight") set.autoWeight = false;
      saveStore();
      refreshLiveStatsDom();
      return true;
    }
    const parsed = validateLiveValue(field, rawValue);
    if (!parsed.ok) {
      if (!opts.silent) toast(liveValueError(field));
      return false;
    }
    set[field] = parsed.value;
    if (field === "weight") set.autoWeight = false;
    saveStore();
    refreshLiveStatsDom();
    return true;
  }

  function updateChipDoneState(exId) {
    const chip = document.querySelector(`.hevy-chip[data-ex="${exId}"]`);
    if (!chip) return;
    const sess = store.activeSession;
    if (!sess || !sess.exercises[exId]) return;
    const s = sess.exercises[exId].sets;
    const allDone = s.length > 0 && s.every((st) => st.done);
    chip.classList.toggle("done", allDone);
  }

  function toggleSetDone(exId, sIdx, main) {
    const sess = store.activeSession;
    if (!sess || !sess.exercises[exId] || !sess.exercises[exId].sets[sIdx]) return;
    const set = sess.exercises[exId].sets[sIdx];
    const routine = routines.find((r) => r.id === sess.routineId);
    const rowEl = document.getElementById(`hevy-row-${exId}-${sIdx}`);

    if (set.done) {
      set.done = false;
      saveStore();
      if (rowEl) {
        rowEl.classList.remove("is-done");
        const b = rowEl.querySelector(".hevy-set-badge");
        if (b) b.classList.remove("done");
        const c = rowEl.querySelector(".hevy-check-btn");
        if (c) c.classList.remove("checked");
      }
      refreshLiveStatsDom();
      updateChipDoneState(exId);
      return;
    }

    // Auto-fill if empty
    if (set.weight == null || set.weight === "") {
      const prev = getPreviousSetData(exId, sIdx);
      const lastDone = getLastDoneWorkingSet(exId, sess, sIdx);
      const sug = suggestWeight(lastDone);
      if (sug && sug.weight != null) set.weight = sug.weight;
      else if (prev && prev.weight != null) set.weight = prev.weight;
      const kgIn = rowEl ? rowEl.querySelector(".input-kg") : null;
      if (kgIn && set.weight != null) kgIn.value = editableValue("weight", set.weight);
    }

    if (set.reps == null || set.reps === "") {
      const prev = getPreviousSetData(exId, sIdx);
      if (prev && prev.reps != null) set.reps = prev.reps;
      else if (routine) {
        const exObj = routine.exercises.find((e) => e.id === exId);
        if (exObj && exObj.repsMin != null) set.reps = exObj.repsMin;
      }
      const repsIn = rowEl ? rowEl.querySelector(".input-reps") : null;
      if (repsIn && set.reps != null) repsIn.value = editableValue("reps", set.reps);
    }

    if (set.weight == null || set.reps == null) {
      toast("Introduce peso y reps");
      return;
    }

    set.done = true;
    saveStore();

    // Detección de Récord Personal (PR)
    const prCheck = checkSetPR(exId, set.weight, set.reps);
    if (prCheck && prCheck.isPR && set.type !== "warmup") {
      set.isPR = true;
      try {
        if ("vibrate" in navigator) navigator.vibrate([100, 50, 100]);
      } catch (e) {}
      toast(`🏆 ¡Nuevo récord personal en ${findExerciseName(exId)}! (${prCheck.label})`);
    }

    if (rowEl) {
      rowEl.classList.add("is-done");
      const b = rowEl.querySelector(".hevy-set-badge");
      if (b) b.classList.add("done");
      const c = rowEl.querySelector(".hevy-check-btn");
      if (c) c.classList.add("checked");
      if (set.isPR && !rowEl.querySelector(".hevy-pr-tag")) {
        const serieCol = rowEl.querySelector(".col-serie");
        if (serieCol) {
          const prTag = document.createElement("span");
          prTag.className = "hevy-pr-tag";
          prTag.textContent = "🏆 PR";
          serieCol.appendChild(prTag);
        }
      }
    }

    // Prefill next set if empty (with Top Set -> Back Off -10% auto-reduction)
    const setsList = sess.exercises[exId].sets;
    const routineEx = routine?.exercises?.find((e) => e.id === exId);
    if (sIdx + 1 < setsList.length) {
      const nxt = setsList[sIdx + 1];
      if (nxt && !nxt.done && (nxt.weight == null || nxt.autoWeight)) {
        if (sIdx === 0 && routineEx && routineEx.hasBackOff && set.weight != null && Number(set.weight) > 0) {
          // Back-off set: reduce ~10%, rounded to nearest 1.25 or 2.5 kg plate
          const isIso = routineEx.name && /lateral|curl|extension.*polea|p[aá]jaro/i.test(routineEx.name);
          const step = isIso ? 1.25 : 2.5;
          const rawReduced = Number(set.weight) * 0.9;
          nxt.weight = Math.max(step, Math.round(rawReduced / step) * step);
          nxt.reps = routineEx.backOffRepsMin != null ? routineEx.backOffRepsMin : set.reps;
        } else {
          nxt.weight = set.weight;
          nxt.reps = set.reps;
        }
        nxt.autoWeight = true;
        const nextRow = document.getElementById(`hevy-row-${exId}-${sIdx + 1}`);
        if (nextRow) {
          const nKg = nextRow.querySelector(".input-kg");
          const nReps = nextRow.querySelector(".input-reps");
          if (nKg) nKg.value = editableValue("weight", nxt.weight);
          if (nReps) nReps.value = editableValue("reps", nxt.reps);
        }
      }
    }

    // Guardar también el PR y el peso/reps precargados en la siguiente serie.
    saveStore();
    refreshLiveStatsDom();
    updateChipDoneState(exId);
    toast("Serie completada ✓");

    // Auto-start rest timer
    unlockAudio();
    const restSecs = getRestSecsForExercise(exId);
    startRestTimer(restSecs, exId, findExerciseName(exId));
    wireRestBanner(main);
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
      done: false,
      autoWeight: true,
    });
    saveStore();
    renderSession(main);
  }

  // ——— Live session (Hevy-style view) ———
  function renderSession(main) {
    const sess = store.activeSession;
    const routine = routines.find((r) => r.id === selectedRoutineId || (sess && r.id === sess.routineId));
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
        sess.exercises[ex.id] = {
          sets: Array.from({ length: ex.sets || 3 }, () => ({
            type: "normal",
            weight: null,
            reps: null,
            rir: null,
            done: false,
            autoWeight: true,
          })),
          notes: "",
        };
      }
      const data = sess.exercises[ex.id];
      if (data.notes == null) data.notes = "";
      data.sets.forEach(ensureSetShape);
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
      .map((ex) => {
        const data = sess.exercises[ex.id];
        const repsTarget = fmtRepsTarget(ex);
        const restSecs = getRestSecsForExercise(ex.id);
        const isSuperset = !!ex.superset || (ex.name && /superserie/i.test(ex.name));
        const supersetTag = isSuperset
          ? `<div class="hevy-superset-tag"><span class="badge-icon">⚡</span> SUPERSERIE ${ex.superset || "A"}</div>`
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
                  ${prevHtml}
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
                    placeholder="—"
                    value="${escapeHtml(editableValue("rir", set.rir))}" />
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
          <section class="hevy-card ${isSuperset ? "is-superset" : ""}" id="hevy-ex-${escapeHtml(ex.id)}">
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

            <div class="hevy-notes-wrap ${data.notes ? "" : "hidden"}" id="hevy-notes-wrap-${escapeHtml(ex.id)}">
              <textarea class="hevy-notes-input" data-ex="${escapeHtml(ex.id)}" placeholder="Añadir nota para este ejercicio..." rows="2">${escapeHtml(data.notes || "")}</textarea>
            </div>

            <div class="hevy-target-line">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1" ry="1"/></svg>
              <span>${escapeHtml(ex.targetReps || `${data.sets.length}x${repsTarget || "8-12"}`)}</span>
              ${ex.rir != null ? `<span style="margin-left:8px;font-size:0.75rem;color:#a1a1aa">· RIR ${ex.rir}</span>` : ""}
            </div>

            <div class="hevy-table">
              <div class="hevy-tr hevy-th">
                <span class="col-serie">SERIE</span>
                <span class="col-anterior">ANTERIOR</span>
                <span class="col-kg btn-open-plate-calc" data-ex="${escapeHtml(ex.id)}" style="cursor:pointer" title="Abrir Calculadora de Discos">🏋️ KG <small style="color:#007aff;font-size:0.65rem">±</small></span>
                <span class="col-reps">REPS</span>
                <span class="col-rir">RIR</span>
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
      <div class="hevy-screen">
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

        <nav class="hevy-chips-nav" aria-label="Navegación de ejercicios">
          <div class="hevy-chips-row">
            ${chipsHtml}
          </div>
        </nav>

        <div class="hevy-exercises-list">
          ${exercisesHtml}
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

    // Minimize / back to entreno: el entreno queda guardado tal cual y se
    // aterriza en la lista de su programa, con su progreso en la tarjeta.
    const backBtn = $("#hevy-btn-back", main);
    if (backBtn) {
      backBtn.onclick = () => {
        flushSessionInputs();
        stopLiveDurationTimer();
        setLiveMode(false);
        if (store.activeSession) {
          selectedProgramId = programIdForRoutine(store.activeSession.routineId);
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
          store.activeSession = null;
          releaseScreenWakeLock();
          clearRestTimer();
          saveStore();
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
            saveStore();
            renderSession(main);
            toast(`Peso fijado a ${chosenWeight} kg`);
          }
        });
      };
    });

    // Quick scroll chips
    $$(".hevy-chip", main).forEach((chip) => {
      chip.onclick = () => {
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

    // Notes pill toggle & input
    $$(".btn-hevy-notes-toggle", main).forEach((btn) => {
      btn.onclick = () => {
        const wrap = document.getElementById(`hevy-notes-wrap-${btn.dataset.ex}`);
        if (wrap) {
          wrap.classList.toggle("hidden");
          const tx = wrap.querySelector("textarea");
          if (tx && !wrap.classList.contains("hidden")) tx.focus();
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
      tx.addEventListener("input", saveNote);
      tx.addEventListener("blur", saveNote);
    });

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
          </div>

          ${prHtml}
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

    const back = $("#btn-summary-back");
    if (back) back.onclick = goBack;
    const listo = $("#btn-summary-done");
    if (listo) listo.onclick = done;
  }

  // ——— Comer ———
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
      (r) => !q || calcNorm(r.grupo + " " + r.ejemplos).includes(q)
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
  function dietaSanitizeComidas(comidas) {
    if (!Array.isArray(comidas)) return dietaComidasBase();
    const bloques = new Set(DIETA_BLOQUES.map((b) => b.id));
    return comidas.slice(0, 12).map((c) => ({
      id: typeof c.id === "string" && c.id ? c.id : dietaUid(),
      nombre: typeof c.nombre === "string" ? c.nombre.slice(0, 60) : "Comida",
      items: (Array.isArray(c.items) ? c.items : [])
        .filter((i) => i && typeof i.alimentoId === "string")
        .map((i) => ({
          uid: typeof i.uid === "string" && i.uid ? i.uid : dietaUid(),
          alimentoId: i.alimentoId,
          grupo: bloques.has(i.grupo) ? i.grupo : "extra",
          cantidad:
            Number.isFinite(Number(i.cantidad)) && Number(i.cantidad) >= 0
              ? Number(i.cantidad)
              : 0,
        })),
    }));
  }
  function loadMiDieta() {
    miDieta = {
      perfil: "gustavo",
      perfiles: { gustavo: dietaPerfilBase(), karla: dietaPerfilBase() },
    };
    try {
      const raw = localStorage.getItem(MI_DIETA_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (parsed && DIETA_PERFILES.some((p) => p.id === parsed.perfil)) {
        miDieta.perfil = parsed.perfil;
      }
      for (const p of DIETA_PERFILES) {
        const saved = parsed && parsed.perfiles && parsed.perfiles[p.id];
        if (!saved) continue;
        miDieta.perfiles[p.id] = {
          actual: {
            nombre:
              saved.actual && typeof saved.actual.nombre === "string"
                ? saved.actual.nombre.slice(0, 80)
                : "",
            comidas: dietaSanitizeComidas(saved.actual && saved.actual.comidas),
          },
          guardadas: (Array.isArray(saved.guardadas) ? saved.guardadas : [])
            .filter((g) => g && typeof g.nombre === "string")
            .map((g) => ({
              id: typeof g.id === "string" && g.id ? g.id : dietaUid(),
              nombre: g.nombre.slice(0, 80),
              guardadaEn: typeof g.guardadaEn === "string" ? g.guardadaEn : "",
              comidas: dietaSanitizeComidas(g.comidas),
            })),
        };
      }
    } catch (e) {
      console.warn("No se pudo cargar Mi dieta", e);
    }
  }
  function saveMiDieta() {
    try {
      localStorage.setItem(MI_DIETA_KEY, JSON.stringify(miDieta));
    } catch (e) {
      console.warn("No se pudo guardar Mi dieta", e);
      toast("Error al guardar la dieta. Espacio de almacenamiento lleno.");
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
      const el = $(`[data-dieta-total="${comida.id}"]`, main);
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
        <button type="button" class="card card-clickable dieta-perfil ${activa ? "dieta-perfil-activa" : ""}" data-dieta-perfil="${p.id}" aria-pressed="${activa ? "true" : "false"}" style="display:block;width:100%;text-align:left;font-family:inherit;color:inherit">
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
              if (!food) return "";
              const m = dietaItemMacros(food, item.cantidad);
              return `
              <li class="food-item dieta-item" data-dieta-item="${item.uid}">
                <div class="food-main">
                  <span class="food-name">${escapeHtml(food.nombre)}</span>
                  <button type="button" class="dieta-quitar" data-dieta-quitar="${item.uid}" aria-label="Quitar ${escapeHtml(food.nombre)}">✕</button>
                </div>
                <div class="food-macro">${escapeHtml(food.porcionTexto)}${food.estado ? ` · ${escapeHtml(food.estado)}` : ""} · <span data-dieta-macros="${item.uid}">${dietaTotalesTexto(m, false)}</span></div>
                <div class="dieta-cantidad">
                  <input type="text" inputmode="decimal" autocomplete="off" data-dieta-cantidad="${item.uid}" value="${String(item.cantidad).replace(".", ",")}" aria-label="Cantidad de ${escapeHtml(food.nombre)}" />
                  <span>${escapeHtml(food.unidadTexto || food.unidad)}</span>
                </div>
              </li>`;
            })
            .join("");
          return `
          <div class="dieta-bloque">
            <div class="dieta-bloque-header">
              <span>${bloque.emoji} ${bloque.name}</span>
              <button type="button" class="btn btn-ghost btn-sm" data-dieta-add="${comida.id}:${bloque.id}">+ Añadir</button>
            </div>
            ${itemsHtml ? `<ul class="food-list">${itemsHtml}</ul>` : ""}
          </div>`;
        }).join("");
        return `
        <div class="meal-card dieta-comida" data-dieta-comida="${comida.id}">
          <div class="meal-header dieta-comida-header">
            <input type="text" class="dieta-comida-nombre" data-dieta-nombre="${comida.id}" value="${escapeHtml(comida.nombre)}" maxlength="60" aria-label="Nombre de la comida" />
            <button type="button" class="dieta-quitar" data-dieta-quitar-comida="${comida.id}" aria-label="Quitar comida">✕</button>
          </div>
          <p class="dieta-comida-total" data-dieta-total="${comida.id}">${dietaTotalesTexto(dietaTotales([comida]), false)}</p>
          ${bloquesHtml}
          <div style="padding:10px 16px 14px">
            <button type="button" class="btn btn-ghost btn-block" data-dieta-add-any="${comida.id}">+ Añadir cualquier alimento</button>
          </div>
        </div>`;
      })
      .join("");

    const guardadasHtml = perfil.guardadas.length
      ? perfil.guardadas
          .map(
            (g) => `
          <div class="card dieta-guardada">
            <div class="card-row">
              <div class="card-icon">💾</div>
              <div class="card-body">
                <h3>${escapeHtml(g.nombre)}</h3>
                <p>${g.comidas.length} comidas · ${dietaTotalesTexto(dietaTotales(g.comidas), false)}${g.guardadaEn ? ` · ${escapeHtml(fmtDateShort(g.guardadaEn))}` : ""}</p>
              </div>
            </div>
            <div class="dieta-guardada-acciones">
              <button type="button" class="btn btn-primary btn-sm" data-dieta-cargar="${g.id}">Cargar</button>
              <button type="button" class="btn btn-ghost btn-sm" data-dieta-borrar="${g.id}">Borrar</button>
            </div>
          </div>`
          )
          .join("")
      : `<div class="empty-state"><p>Aún no hay dietas guardadas de ${escapeHtml(perfilInfo.name)}. Monta la dieta y pulsa «Guardar dieta».</p></div>`;

    main.innerHTML = `
      <p class="section-label">¿De quién es la dieta?</p>
      ${perfilesHtml}
      <div class="kcal-total dieta-total-dia">Total del día · <strong id="dieta-total-dia">${dietaTotalesTexto(dietaTotales(actual.comidas), true)}</strong></div>
      <p class="section-label">Comidas (${actual.comidas.length})</p>
      ${comidasHtml}
      <button type="button" class="btn btn-ghost btn-block" id="dieta-add-comida" style="margin-bottom:14px">+ Añadir comida</button>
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
      input.oninput = () => {
        const uid = input.dataset.dietaCantidad;
        for (const comida of actual.comidas) {
          const item = comida.items.find((i) => i.uid === uid);
          if (!item) continue;
          const v = parseFloat(String(input.value).replace(",", "."));
          item.cantidad = Number.isFinite(v) && v >= 0 ? v : 0;
          saveMiDieta();
          const food = dietaFoodById(item.alimentoId);
          const macros = $(`[data-dieta-macros="${uid}"]`, main);
          if (food && macros) {
            macros.textContent = dietaTotalesTexto(dietaItemMacros(food, item.cantidad), false);
          }
          dietaRefrescarTotales(main);
          break;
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
          <button type="button" class="${classes.join(" ")}" data-bw-date="${d.key}" aria-label="Día ${d.letter}" aria-pressed="${selected}">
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
            <button type="button" class="bw-record" data-bw-jump="${entry.date}">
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
                  <span class="badge" style="background:#0284c7;color:#fff">${h.durationMinutes} min</span>
                </div>
                <p class="text-muted" style="font-size:0.78rem;margin-top:4px">${fmtDate(h.finishedAt)}</p>
                <div class="history-cardio-meta">
                  ${h.calories ? `<span class="set-chip">🔥 ${h.calories} kcal</span>` : ""}
                  ${h.distance ? `<span class="set-chip">📍 ${h.distance} km</span>` : ""}
                  ${h.hrAvg ? `<span class="set-chip">❤️ ${h.hrAvg} ppm</span>` : ""}
                  ${h.rpe ? `<span class="set-chip">⚡ RPE ${h.rpe}</span>` : ""}
                </div>
                ${h.notes ? `<p class="history-notes-text"><em>${escapeHtml(h.notes)}</em></p>` : ""}
              </div>`;
          }

          const exHtml = (h.exercises || [])
            .map((ex) => {
              const chips = (ex.sets || [])
                .map((s) => {
                  const rir = s.rir != null ? ` RIR${s.rir}` : "";
                  const tag = s.type === "warmup" ? " [W]" : s.type === "drop" ? " [D]" : s.type === "failure" ? " [F]" : "";
                  const prTag = s.isPR ? " 🏆" : "";
                  return `<span class="set-chip">${fmtWeight(s.weight)}×${s.reps}${rir}${tag}${prTag}</span>`;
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

    // Bind backup buttons
    const btnExp = $("#btn-export-backup", main);
    if (btnExp) btnExp.onclick = () => exportBackupJSON();
    const inImp = $("#input-import-backup", main);
    if (inImp) {
      inImp.onchange = (e) => {
        const file = e.target.files?.[0];
        if (file) importBackupJSON(file);
      };
    }
    const btnCsv = $("#btn-export-csv", main);
    if (btnCsv) btnCsv.onclick = () => exportHistoryCSV();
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
      selectedProgramId = store.activeSession
        ? programIdForRoutine(store.activeSession.routineId)
        : null;
    } else if (name === "comer") {
      view = "comer";
      selectedRoutineId = null;
    } else if (name === "dieta") {
      view = "dieta";
      selectedRoutineId = null;
    }
    render();
  }

  // ——— Init ———
  async function init() {
    loadStore();
    loadDietPrefs();
    loadBodyWeights();
    loadMiDieta();

    try {
      const [dietRes, routRes] = await Promise.all([
        fetch("dieta.json"),
        fetch("routines.json"),
      ]);
      if (!dietRes.ok || !routRes.ok) throw new Error("Error HTTP al cargar datos");
      dieta = await dietRes.json();
      const routData = await routRes.json();
      routines = routData.routines;
      // Cache locally for offline backup
      try {
        localStorage.setItem("gus-cached-dieta", JSON.stringify(dieta));
        localStorage.setItem("gus-cached-routines", JSON.stringify(routines));
      } catch (e) {}
    } catch (err) {
      console.warn("Fallo en la red, intentando cargar desde respaldo offline:", err);
      const cachedDiet = localStorage.getItem("gus-cached-dieta");
      const cachedRout = localStorage.getItem("gus-cached-routines");
      if (cachedDiet && cachedRout) {
        dieta = JSON.parse(cachedDiet);
        routines = JSON.parse(cachedRout);
        toast("Modo offline: usando datos guardados");
      } else {
        throw err;
      }
    }

    // Biblioteca de alimentos (sección aparte): si falla, la app sigue igual.
    try {
      const aliRes = await fetch("alimentos.json");
      if (aliRes.ok) {
        alimentos = await aliRes.json();
        try {
          localStorage.setItem("gus-cached-alimentos", JSON.stringify(alimentos));
        } catch (e) {}
      }
    } catch (e) {
      try {
        const cachedAli = localStorage.getItem("gus-cached-alimentos");
        if (cachedAli) alimentos = JSON.parse(cachedAli);
      } catch (e2) {}
    }

    // Clean up any active session that belongs to a deleted/previous routine
    if (store.activeSession && !routines.some((r) => r.id === store.activeSession.routineId)) {
      store.activeSession = null;
      saveStore();
    }

    seedLastTimes();

    $$(".tab").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("sw.js")
        .then((reg) => {
          reg.update();
        })
        .catch((err) => {
          console.warn("ServiceWorker registration failed:", err);
        });

      let refreshing = false;
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!refreshing) {
          refreshing = true;
          window.location.reload();
        }
      });
    }

    // If there's an active session, don't auto-open it — show on Hoy
    render();
  }

  init().catch((err) => {
    console.error(err);
    $("#main").innerHTML = `<div class="empty-state"><p>Error al cargar datos. Recarga la página.</p></div>`;
  });
})();