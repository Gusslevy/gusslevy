// Sincronización del entrenamiento de Gustavo (solo Gustavo).
//
// La app genera un código largo aleatorio la primera vez que Gus activa la
// sincronización, lo guarda en su móvil y lo envía como Bearer. Aquí solo se
// guarda su hash (SHA-256): la primera subida válida lo registra
// (trust on first use) y desde entonces leer y escribir exigen ese código.
// Sin código válido: 401. El código nunca se registra en logs.
//
// Los datos viven en Upstash Redis (el mismo almacén gratuito de la
// lotería, conectado también a este proyecto) con claves prefijadas
// «gusfitness:». El entorno (production/preview) forma parte de la clave:
// activar la sincronización en una vista previa no reclama ni pisa la de
// producción, porque cada origen guarda su propio código en el móvil.
//
// Solo se aceptan sesiones de los programas de Gustavo (Gustavo, Gustavo
// en Paro y Gustavo 4 días). Nada de Karla, nada de dietas, nada de peso
// corporal: cualquier campo extra se rechaza. Antes de sobrescribir, la
// versión anterior queda guardada como respaldo en «datos-anterior».

"use strict";

const crypto = require("crypto");

// Rutinas de los programas de Gustavo en src/app.js (PROGRAMS). Las cinco
// de Karla quedan fuera a propósito. Si se añaden rutinas de Gustavo hay
// que añadirlas aquí; la prueba tests/sincronizacion.test.js comprueba
// que esta lista coincide con routines.json menos las de Karla.
const RUTINAS_GUSTAVO = new Set([
  // Gustavo
  "tiron-lunes",
  "empuje-martes",
  "pierna-a-miercoles",
  "torso-viernes",
  "pierna-b-sabado",
  // Gustavo en Paro (Fase 2)
  "fase2-lunes",
  "fase2-martes",
  "fase2-miercoles-cardio",
  "fase2-jueves",
  "fase2-viernes",
  "fase2-sabado",
  "fase2-domingo-cardio",
  // Gustavo 4 días (8 semanas)
  "g4-s1-lunes", "g4-s1-martes", "g4-s1-jueves", "g4-s1-viernes",
  "g4-s2-lunes", "g4-s2-martes", "g4-s2-jueves", "g4-s2-viernes",
  "g4-s3-lunes", "g4-s3-martes", "g4-s3-jueves", "g4-s3-viernes",
  "g4-s4-lunes", "g4-s4-martes", "g4-s4-jueves", "g4-s4-viernes",
  "g4-s5-lunes", "g4-s5-martes", "g4-s5-jueves", "g4-s5-viernes",
  "g4-s6-lunes", "g4-s6-martes", "g4-s6-jueves", "g4-s6-viernes",
  "g4-s7-lunes", "g4-s7-martes", "g4-s7-jueves", "g4-s7-viernes",
  "g4-s8-lunes", "g4-s8-martes", "g4-s8-jueves", "g4-s8-viernes",
]);

const MAX_CUERPO_BYTES = 3 * 1024 * 1024; // el historial se corta a 500 sesiones
const MAX_SESIONES = 500;
const MAX_EJERCICIOS_POR_SESION = 50;
const MAX_ULTIMOS = 1000;
const MAX_INTENTOS_FALLIDOS = 100; // por hora; el código es de 256 bits
const VERSION_DATOS = 1;

function esObjetoPlano(v) {
  return v != null && typeof v === "object" && !Array.isArray(v);
}

function hashCodigo(codigo) {
  return crypto.createHash("sha256").update(codigo, "utf8").digest("hex");
}

function codigoValido(codigo) {
  return typeof codigo === "string" && /^[A-Za-z0-9_-]{32,128}$/.test(codigo);
}

function hashesIguales(a, b) {
  const ba = Buffer.from(String(a || ""), "utf8");
  const bb = Buffer.from(String(b || ""), "utf8");
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function fechaValida(v) {
  return typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v));
}

// Valida la forma de los datos que sube la app. Devuelve el sobre limpio
// o null si algo no encaja (incluido cualquier campo que no sea de
// entrenamiento de Gustavo).
function validarDatos(cuerpo) {
  if (!esObjetoPlano(cuerpo)) return null;
  const permitidas = ["version", "actualizadoEn", "history", "lastByExercise"];
  for (const k of Object.keys(cuerpo)) {
    if (!permitidas.includes(k)) return null;
  }
  if (cuerpo.version !== VERSION_DATOS) return null;
  if (!fechaValida(cuerpo.actualizadoEn)) return null;
  if (!Array.isArray(cuerpo.history) || cuerpo.history.length > MAX_SESIONES) return null;
  if (!esObjetoPlano(cuerpo.lastByExercise)) return null;
  if (Object.keys(cuerpo.lastByExercise).length > MAX_ULTIMOS) return null;

  for (const sesion of cuerpo.history) {
    if (!esObjetoPlano(sesion)) return null;
    if (typeof sesion.id !== "string" || !sesion.id || sesion.id.length > 120) return null;
    // Solo rutinas de Gustavo: una sesión de Karla (o sin rutina, como el
    // cardio genérico) invalida la subida entera, no se guarda a medias.
    if (!RUTINAS_GUSTAVO.has(sesion.routineId)) return null;
    if (!fechaValida(sesion.finishedAt)) return null;
    if (sesion.exercises != null) {
      if (!Array.isArray(sesion.exercises)) return null;
      if (sesion.exercises.length > MAX_EJERCICIOS_POR_SESION) return null;
      for (const ex of sesion.exercises) {
        if (!esObjetoPlano(ex)) return null;
        if (typeof ex.exerciseId !== "string" || !ex.exerciseId) return null;
        if (ex.sets != null && !Array.isArray(ex.sets)) return null;
      }
    }
  }
  for (const [exId, ultimo] of Object.entries(cuerpo.lastByExercise)) {
    if (!exId || exId.length > 200) return null;
    if (exId === "__proto__" || exId === "constructor" || exId === "prototype") {
      return null;
    }
    if (!esObjetoPlano(ultimo)) return null;
    for (const campo of ["weight", "reps", "rir"]) {
      const v = ultimo[campo];
      if (v != null && (typeof v !== "number" || !Number.isFinite(v))) return null;
    }
  }
  return {
    version: VERSION_DATOS,
    actualizadoEn: cuerpo.actualizadoEn,
    history: cuerpo.history,
    lastByExercise: cuerpo.lastByExercise,
  };
}

// Upstash por su API web (REST), mismo patrón que la lotería: sin
// librerías, solo fetch con la clave que Vercel pone en el servidor.
function redisDesdeEntorno() {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  return async function redis(comando) {
    const r = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: "Bearer " + token,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(comando),
    });
    if (!r.ok) throw new Error("Upstash " + r.status);
    const datos = await r.json();
    if (datos.error) throw new Error("Upstash: " + datos.error);
    return datos.result;
  };
}

function responder(res, status, datos) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json(datos);
}

// Lee el cuerpo con límite de tamaño. Vercel ya entrega el JSON parseado
// en req.body; si viene como texto o flujo, se lee con el mismo límite.
async function leerCuerpo(req) {
  const declarado = Number(req.headers && req.headers["content-length"]);
  if (Number.isFinite(declarado) && declarado > MAX_CUERPO_BYTES) {
    return { error: 413 };
  }
  let cuerpo = req.body;
  if (cuerpo == null && typeof req.on === "function") {
    const trozos = [];
    let total = 0;
    for await (const trozo of req) {
      total += trozo.length;
      if (total > MAX_CUERPO_BYTES) return { error: 413 };
      trozos.push(trozo);
    }
    cuerpo = Buffer.concat(trozos).toString("utf8");
  }
  if (typeof cuerpo === "string") {
    if (Buffer.byteLength(cuerpo, "utf8") > MAX_CUERPO_BYTES) return { error: 413 };
    try {
      cuerpo = JSON.parse(cuerpo);
    } catch (e) {
      return { error: 400 };
    }
  } else if (cuerpo != null) {
    if (Buffer.byteLength(JSON.stringify(cuerpo), "utf8") > MAX_CUERPO_BYTES) {
      return { error: 413 };
    }
  }
  return { cuerpo };
}

// redis: función (comando[]) -> resultado. entorno: production|preview|local.
// Separado del handler por defecto para poder probarlo con almacén simulado.
function crearManejador(redis, entorno) {
  const ambito = String(entorno || "local").replace(/[^a-z-]/g, "") || "local";
  const claveHash = `gusfitness:${ambito}:codigo-hash`;
  const claveDatos = `gusfitness:${ambito}:datos`;
  const claveAnterior = `gusfitness:${ambito}:datos-anterior`;
  // Intentos fallidos por IP (solo su hash, 1 hora): un atacante no puede
  // bloquear la sincronización de Gus agotando un contador global.
  function claveIntentos(req) {
    const cabeceras = req.headers || {};
    const ip = String(
      cabeceras["x-forwarded-for"] || cabeceras["x-real-ip"] || "sin-ip"
    )
      .split(",")[0]
      .trim();
    const huellaIp = crypto
      .createHash("sha256")
      .update(ip, "utf8")
      .digest("hex")
      .slice(0, 16);
    return `gusfitness:${ambito}:intentos-fallidos:${huellaIp}`;
  }

  return async function manejador(req, res) {
    try {
      if (!redis) {
        return responder(res, 503, { ok: false, error: "Sincronización no configurada" });
      }
      if (req.method !== "GET" && req.method !== "POST") {
        res.setHeader("Allow", "GET, POST");
        return responder(res, 405, { ok: false, error: "Método no permitido" });
      }

      const cabecera = (req.headers && (req.headers.authorization || req.headers.Authorization)) || "";
      const codigo = cabecera.startsWith("Bearer ") ? cabecera.slice(7).trim() : "";
      if (!codigoValido(codigo)) {
        return responder(res, 401, { ok: false, error: "Código no válido" });
      }
      const hash = hashCodigo(codigo);

      // En una subida, validar los datos antes de reclamar el código: una
      // primera subida inválida no debe dejar el servidor reclamado.
      let datosNuevos = null;
      if (req.method === "POST") {
        const leido = await leerCuerpo(req);
        if (leido.error === 413) {
          return responder(res, 413, { ok: false, error: "Datos demasiado grandes" });
        }
        if (leido.error) {
          return responder(res, 400, { ok: false, error: "Datos no válidos" });
        }
        datosNuevos = validarDatos(leido.cuerpo);
        if (!datosNuevos) {
          return responder(res, 400, { ok: false, error: "Datos no válidos" });
        }
      }

      const intentosKey = claveIntentos(req);
      const intentos = Number(await redis(["GET", intentosKey])) || 0;
      if (intentos >= MAX_INTENTOS_FALLIDOS) {
        return responder(res, 429, { ok: false, error: "Demasiados intentos; espera un rato" });
      }

      let hashGuardado = await redis(["GET", claveHash]);
      if (!hashGuardado) {
        if (req.method !== "POST") {
          // Leer no reclama: solo la primera subida de la app activa.
          return responder(res, 401, { ok: false, error: "Sincronización aún no activada" });
        }
        const reclamado = await redis(["SET", claveHash, hash, "NX"]);
        if (reclamado) {
          hashGuardado = hash;
        } else {
          // Otra primera subida ganó la carrera: manda el hash guardado.
          hashGuardado = await redis(["GET", claveHash]);
        }
      }
      if (!hashesIguales(hash, hashGuardado)) {
        const total = Number(await redis(["INCR", intentosKey])) || 0;
        if (total === 1) await redis(["EXPIRE", intentosKey, "3600"]);
        return responder(res, 401, { ok: false, error: "Código no válido" });
      }

      if (req.method === "GET") {
        const texto = await redis(["GET", claveDatos]);
        if (!texto) {
          return responder(res, 404, { ok: false, error: "Aún no hay datos sincronizados" });
        }
        return responder(res, 200, { ok: true, entorno: ambito, datos: JSON.parse(texto) });
      }

      const sobre = { ...datosNuevos, recibidoEn: new Date().toISOString() };
      const anterior = await redis(["GET", claveDatos]);
      if (anterior) await redis(["SET", claveAnterior, anterior]);
      await redis(["SET", claveDatos, JSON.stringify(sobre)]);
      return responder(res, 200, {
        ok: true,
        entorno: ambito,
        sesiones: sobre.history.length,
        recibidoEn: sobre.recibidoEn,
      });
    } catch (e) {
      // Sin datos del cuerpo ni del código en el log, solo el mensaje.
      console.error("sincronizar:", e && e.message ? e.message : "error");
      return responder(res, 500, { ok: false, error: "Error del servidor" });
    }
  };
}

module.exports = crearManejador(redisDesdeEntorno(), process.env.VERCEL_ENV || "local");
module.exports._internos = { crearManejador, validarDatos, hashCodigo, RUTINAS_GUSTAVO };
