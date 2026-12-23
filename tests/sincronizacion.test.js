// Pruebas de la sincronización (solo entrenamiento de Gustavo).
// Ejecutar: node tests/sincronizacion.test.js
//
// - Filtrado del cliente con las funciones reales de src/app.js: solo
//   sesiones de Gustavo, nada de Karla ni cardio genérico.
// - Servidor (src/api/sincronizar.js) con almacén simulado: primera
//   activación, código incorrecto rechazado, lectura con el correcto,
//   respaldo de la versión anterior y entornos separados.
// - Descarga: sustituye lo de Gustavo sin tocar Karla ni la sesión en curso.
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const assert = require("assert");

const root = path.join(__dirname, "..");
const routines = JSON.parse(
  fs.readFileSync(path.join(root, "src/routines.json"), "utf8")
).routines;
const src = fs.readFileSync(path.join(root, "src/app.js"), "utf8");
const servidor = require(path.join(root, "src/api/sincronizar.js"));
const { crearManejador, validarDatos, RUTINAS_GUSTAVO } = servidor._internos;

let pasadas = 0;
function ok(nombre) {
  pasadas++;
  console.log("ok - " + nombre);
}

// Programas como en app.js (PROGRAMS): orden real de routines.json.
const KARLA_IDS = [
  "gluteo-cadena-posterior-lunes",
  "torso-estetico-brazos-martes",
  "cuadriceps-gluteo-miercoles",
  "torso-funcional-core-jueves",
  "gluteo-maximo-pierna-viernes",
];
const programas = [
  { id: "gustavo", routineIds: routines.slice(0, 5).map((r) => r.id) },
  { id: "karla", routineIds: KARLA_IDS },
  { id: "gustavo-en-paro", routineIds: routines.slice(10, 17).map((r) => r.id) },
  { id: "gustavo-4-dias", routineIds: routines.slice(17).map((r) => r.id) },
];
assert.strictEqual(programas[0].routineIds[0], "tiron-lunes");
assert.strictEqual(programas[2].routineIds[0], "fase2-lunes");
assert.strictEqual(programas[3].routineIds.length, 32);

// La lista del servidor coincide con routines.json menos Karla.
assert.strictEqual(RUTINAS_GUSTAVO.size, 44);
for (const r of routines) {
  assert.strictEqual(
    RUTINAS_GUSTAVO.has(r.id),
    !KARLA_IDS.includes(r.id),
    `rutina mal clasificada en el servidor: ${r.id}`
  );
}
ok("lista de rutinas del servidor = routines.json menos las 5 de Karla");

// Funciones reales del cliente, extraídas como en las demás pruebas.
function extractFn(name) {
  const start = src.indexOf(`  function ${name}(`);
  assert(start >= 0, `no se encuentra ${name}`);
  const rest = src.slice(start + 10);
  const ends = ["\n  function ", "\n  // ———", "\n  const ", "\n  let "]
    .map((m) => rest.indexOf(m))
    .filter((i) => i > 0);
  return src.slice(start, start + 10 + Math.min(...ends));
}
const fns = [
  "idsRutinasGustavo",
  "construirDatosSincronizacion",
  "aplicarDescargaGustavo",
  "huellaDatosSincronizacion",
];
const F = vm.runInContext(
  [...fns.map(extractFn), `;({ ${fns.join(", ")} });`].join("\n"),
  vm.createContext({ console })
);

const exGustavo = routines[0].exercises[0].id;
const exKarla = routines[5].exercises[0].id;
const sesion = (id, routineId, finishedAt) => ({
  id,
  routineId,
  routineName: routineId,
  finishedAt,
  startedAt: finishedAt,
  exercises: [
    { exerciseId: exGustavo, name: "X", sets: [{ type: "normal", weight: 50, reps: 8 }] },
  ],
});
const storeLocal = {
  history: [
    sesion("h-g1", "tiron-lunes", "2026-12-22T18:00:00.000Z"),
    sesion("h-k1", KARLA_IDS[0], "2026-12-22T19:00:00.000Z"),
    sesion("h-g2", "g4-s1-lunes", "2026-12-21T18:00:00.000Z"),
    sesion("h-g3", "fase2-miercoles-cardio", "2026-12-20T18:00:00.000Z"),
    // Cardio genérico sin rutina: no se puede atribuir, no se sube.
    { id: "c-1", isCardio: true, routineName: "Cinta", finishedAt: "2026-12-20T10:00:00.000Z" },
  ],
  lastByExercise: {
    [exGustavo]: { weight: 50, reps: 8, rir: 1, date: "2026-12-22T18:00:00.000Z" },
    [exKarla]: { weight: 90, reps: 10, rir: 2, date: "2026-12-22T19:00:00.000Z" },
  },
  activeSession: { routineId: KARLA_IDS[1], routineName: "Karla en curso" },
};

const datos = F.construirDatosSincronizacion(storeLocal, programas, routines);
assert.deepStrictEqual(
  datos.history.map((h) => h.id),
  ["h-g1", "h-g2", "h-g3"]
);
assert.deepStrictEqual(Object.keys(datos.lastByExercise), [exGustavo]);
assert.strictEqual(datos.version, 1);
ok("subida: solo sesiones de Gustavo (3 programas), sin Karla ni cardio genérico");

// Descarga: sustituye lo de Gustavo y no toca Karla ni la sesión en curso.
const descargado = {
  history: [sesion("h-g9", "empuje-martes", "2026-12-23T18:00:00.000Z")],
  lastByExercise: {
    [exGustavo]: { weight: 55, reps: 8, rir: 1, date: "2026-12-23T18:00:00.000Z" },
    [exKarla]: { weight: 999, reps: 1, rir: 0, date: "2026-12-23T18:00:00.000Z" },
  },
};
const aplicado = F.aplicarDescargaGustavo(storeLocal, descargado, programas, routines);
assert.strictEqual(
  aplicado.history.map((h) => h.id).join(","),
  "h-g9,h-k1,c-1"
);
assert.strictEqual(aplicado.lastByExercise[exGustavo].weight, 55);
assert.strictEqual(aplicado.lastByExercise[exKarla].weight, 90); // intacto
assert.strictEqual(storeLocal.history.length, 5); // sin mutar el original
ok("descarga: sustituye Gustavo y deja intactos Karla y cardio local");

// Huella estable para el mismo contenido.
assert.strictEqual(
  F.huellaDatosSincronizacion(datos),
  F.huellaDatosSincronizacion(JSON.parse(JSON.stringify(datos)))
);
ok("huella de datos estable");

// ——— Servidor con almacén simulado ———
function redisSimulado() {
  const mapa = new Map();
  const redis = async (comando) => {
    const [op, clave, valor, extra] = comando;
    if (op === "GET") return mapa.has(clave) ? mapa.get(clave) : null;
    if (op === "SET") {
      if (extra === "NX" && mapa.has(clave)) return null;
      mapa.set(clave, valor);
      return "OK";
    }
    if (op === "INCR") {
      const n = (Number(mapa.get(clave)) || 0) + 1;
      mapa.set(clave, String(n));
      return n;
    }
    if (op === "EXPIRE") return 1;
    throw new Error("comando no simulado: " + op);
  };
  redis.mapa = mapa;
  return redis;
}
function peticion(manejador, method, codigo, cuerpo, cabecerasExtra) {
  return new Promise((resolve) => {
    const req = {
      method,
      headers: {
        ...(codigo ? { authorization: "Bearer " + codigo } : {}),
        ...(cabecerasExtra || {}),
      },
      body: cuerpo,
    };
    const res = {
      statusCode: null,
      cuerpo: null,
      setHeader() {},
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(datosRes) {
        this.cuerpo = datosRes;
        resolve(this);
        return this;
      },
    };
    manejador(req, res);
  });
}

const CODIGO = "gf1_" + "a".repeat(43);
const CODIGO_MALO = "gf1_" + "b".repeat(43);
const cuerpoValido = {
  version: 1,
  actualizadoEn: "2026-12-23T20:00:00.000Z",
  history: datos.history,
  lastByExercise: datos.lastByExercise,
};

(async () => {
  const redis = redisSimulado();
  const prod = crearManejador(redis, "production");

  let r = await peticion(prod, "POST", null, cuerpoValido);
  assert.strictEqual(r.statusCode, 401);
  r = await peticion(prod, "GET", CODIGO);
  assert.strictEqual(r.statusCode, 401); // leer no reclama el código
  assert.strictEqual(redis.mapa.size, 0);
  ok("sin código 401 y leer no reclama la activación");

  // Primera subida válida: reclama y guarda solo el hash.
  r = await peticion(prod, "POST", CODIGO, cuerpoValido);
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(r.cuerpo.sesiones, 3);
  const guardado = [...redis.mapa.values()].join("\n");
  assert(!guardado.includes(CODIGO), "el código no debe guardarse en claro");
  assert(redis.mapa.has("gusfitness:production:codigo-hash"));
  ok("primera activación: 200 y solo se guarda el hash del código");

  r = await peticion(prod, "GET", CODIGO);
  assert.strictEqual(r.statusCode, 200);
  assert.strictEqual(r.cuerpo.datos.history.length, 3);
  assert(r.cuerpo.datos.recibidoEn);
  ok("lectura con el código correcto devuelve las sesiones");

  r = await peticion(prod, "GET", CODIGO_MALO);
  assert.strictEqual(r.statusCode, 401);
  r = await peticion(prod, "POST", CODIGO_MALO, cuerpoValido);
  assert.strictEqual(r.statusCode, 401);
  ok("código incorrecto rechazado al leer y al escribir");

  // Segunda subida: la versión anterior queda como respaldo.
  const cuerpo2 = {
    ...cuerpoValido,
    actualizadoEn: "2026-12-24T20:00:00.000Z",
    history: [sesion("h-g10", "pierna-a-miercoles", "2026-12-24T18:00:00.000Z")],
  };
  r = await peticion(prod, "POST", CODIGO, cuerpo2);
  assert.strictEqual(r.statusCode, 200);
  const anterior = JSON.parse(redis.mapa.get("gusfitness:production:datos-anterior"));
  assert.strictEqual(anterior.history.length, 3);
  const actual = JSON.parse(redis.mapa.get("gusfitness:production:datos"));
  assert.strictEqual(actual.history[0].id, "h-g10");
  ok("antes de sobrescribir se conserva la versión anterior");

  // Validación: Karla, campos extra y formas raras se rechazan enteros.
  const conKarla = {
    ...cuerpoValido,
    history: [sesion("h-k9", KARLA_IDS[0], "2026-12-24T19:00:00.000Z")],
  };
  assert.strictEqual(validarDatos(conKarla), null);
  assert.strictEqual(validarDatos({ ...cuerpoValido, bodyWeights: [] }), null);
  assert.strictEqual(validarDatos({ ...cuerpoValido, miDieta: {} }), null);
  assert.strictEqual(validarDatos({ ...cuerpoValido, version: 2 }), null);
  r = await peticion(prod, "POST", CODIGO, conKarla);
  assert.strictEqual(r.statusCode, 400);
  const trasRechazo = JSON.parse(redis.mapa.get("gusfitness:production:datos"));
  assert.strictEqual(trasRechazo.history[0].id, "h-g10");
  ok("sesión de Karla o campos de dieta/peso: 400 y datos intactos");

  // Cuerpo demasiado grande.
  const enorme = { ...cuerpoValido, history: datos.history };
  enorme.lastByExercise = { [exGustavo]: { weight: 1, reps: 1, rir: 1 } };
  const reqGrande = {
    method: "POST",
    headers: {
      authorization: "Bearer " + CODIGO,
      "content-length": String(10 * 1024 * 1024),
    },
    body: enorme,
  };
  const resGrande = await new Promise((resolve) => {
    const res = {
      statusCode: null,
      setHeader() {},
      status(c) { this.statusCode = c; return this; },
      json(d) { this.cuerpo = d; resolve(this); return this; },
    };
    prod(reqGrande, res);
  });
  assert.strictEqual(resGrande.statusCode, 413);
  ok("cuerpo demasiado grande: 413");

  // Entornos separados: la vista previa no reclama producción.
  const redis2 = redisSimulado();
  const preview = crearManejador(redis2, "preview");
  const produccion = crearManejador(redis2, "production");
  r = await peticion(preview, "POST", CODIGO_MALO, cuerpoValido);
  assert.strictEqual(r.statusCode, 200);
  r = await peticion(produccion, "POST", CODIGO, cuerpoValido);
  assert.strictEqual(r.statusCode, 200);
  r = await peticion(produccion, "GET", CODIGO_MALO);
  assert.strictEqual(r.statusCode, 401);
  ok("preview y producción tienen códigos y datos separados");

  // Límite de intentos por IP: bloquea esa IP, no a las demás.
  const huellaSinIp = require("crypto")
    .createHash("sha256")
    .update("sin-ip", "utf8")
    .digest("hex")
    .slice(0, 16);
  redis.mapa.set(
    `gusfitness:production:intentos-fallidos:${huellaSinIp}`,
    "100"
  );
  r = await peticion(prod, "GET", CODIGO);
  assert.strictEqual(r.statusCode, 429);
  r = await peticion(prod, "GET", CODIGO, undefined, {
    "x-forwarded-for": "203.0.113.7",
  });
  assert.strictEqual(r.statusCode, 200);
  ok("límite de intentos fallidos por IP, sin bloquear a Gus");

  // Sin almacén configurado: 503 honesto, sin reclamar nada.
  const sinConfigurar = crearManejador(null, "production");
  r = await peticion(sinConfigurar, "POST", CODIGO, cuerpoValido);
  assert.strictEqual(r.statusCode, 503);
  ok("sin almacén conectado: 503");

  // ——— Flujo del cliente con el módulo real de app.js ———
  const inicioBloque = src.indexOf("  // ——— Sincronización:");
  const finBloque = src.indexOf("\n  function buildHistoryCSV(");
  assert(inicioBloque > 0 && finBloque > inicioBloque);
  const bloque = src.slice(inicioBloque, finBloque);

  const redisCliente = redisSimulado();
  const manejadorCliente = crearManejador(redisCliente, "production");
  let sinRed = false;
  const fetchSimulado = async (url, opts) => {
    if (sinRed) throw new Error("sin red");
    assert.strictEqual(url, "/api/sincronizar");
    const res = await peticion(
      manejadorCliente,
      opts.method,
      (opts.headers.Authorization || "").replace("Bearer ", ""),
      opts.body ? JSON.parse(opts.body) : undefined
    );
    return { status: res.statusCode, json: async () => res.cuerpo };
  };
  const almacenLocal = new Map();
  const temporizadores = [];
  const ctxCliente = vm.createContext({
    console,
    crypto: require("crypto").webcrypto,
    btoa: (s) => Buffer.from(s, "binary").toString("base64"),
    localStorage: {
      getItem: (k) => (almacenLocal.has(k) ? almacenLocal.get(k) : null),
      setItem: (k, v) => almacenLocal.set(k, String(v)),
      removeItem: (k) => almacenLocal.delete(k),
    },
    document: { querySelector: () => null },
    window: { addEventListener: () => {} },
    navigator: {},
    fetch: fetchSimulado,
    setTimeout: (fn, ms) => {
      temporizadores.push({ fn, ms });
      return temporizadores.length;
    },
    clearTimeout: () => {},
    SYNC_KEY: "gus-fitness-sincronizacion",
    SYNC_URL: "/api/sincronizar",
    PROGRAMS: programas,
    routines,
    store: JSON.parse(JSON.stringify(storeLocal)),
    $: () => null,
    toast: () => {},
    render: () => {},
    confirm: () => true,
    escapeHtml: (s) => String(s),
    fmtDateShort: (iso) => String(iso).slice(0, 10),
    sanitizeHistoryEntry: (h) => h,
    sanitizeLastByExercise: (v) => v,
    saveStore: () => true,
  });
  const C = vm.runInContext(
    bloque +
      "\n;({ loadSyncState, saveSyncState, generarCodigoSync," +
      " subirSincronizacion, descargarSincronizacion, programarSubidaSync," +
      " syncCardHtml, getStore: () => store });",
    ctxCliente
  );

  // Activar: código automático guardado antes de subir, primera subida ok.
  const estadoCliente = C.loadSyncState();
  assert.strictEqual(estadoCliente.codigo, null);
  assert(C.syncCardHtml().includes("Activar sincronización"));
  estadoCliente.codigo = C.generarCodigoSync();
  assert(/^gf1_[A-Za-z0-9_-]{43}$/.test(estadoCliente.codigo));
  estadoCliente.pendiente = true;
  assert(C.saveSyncState());
  assert.strictEqual(await C.subirSincronizacion(true), true);
  assert.strictEqual(estadoCliente.pendiente, false);
  assert(estadoCliente.ultimaSubidaEn);
  assert(C.syncCardHtml().includes("Última subida"));
  const enServidor = JSON.parse(redisCliente.mapa.get("gusfitness:production:datos"));
  assert.strictEqual(enServidor.history.length, 3);
  ok("cliente: activar genera código, lo guarda y sube solo Gustavo");

  // Terminar una sesión nueva programa la subida con retardo y sube sola.
  C.getStore().history.unshift(
    sesion("h-g11", "torso-viernes", "2026-12-25T18:00:00.000Z")
  );
  C.programarSubidaSync();
  const pendienteTimer = temporizadores[temporizadores.length - 1];
  assert.strictEqual(pendienteTimer.ms, 4000);
  await pendienteTimer.fn();
  // La subida es asíncrona tras el temporizador: esperar a que asiente.
  await new Promise((r) => setTimeout(r, 20));
  const trasAuto = JSON.parse(redisCliente.mapa.get("gusfitness:production:datos"));
  assert.strictEqual(trasAuto.history.length, 4);
  ok("cliente: al cambiar el historial se programa y sube con retardo");

  // Sin red queda pendiente; al volver, sube.
  sinRed = true;
  C.getStore().history.unshift(
    sesion("h-g12", "pierna-b-sabado", "2026-12-26T18:00:00.000Z")
  );
  assert.strictEqual(await C.subirSincronizacion(false), false);
  assert.strictEqual(estadoCliente.pendiente, true);
  assert(C.syncCardHtml().includes("pendiente"));
  sinRed = false;
  assert.strictEqual(await C.subirSincronizacion(false), true);
  assert.strictEqual(estadoCliente.pendiente, false);
  ok("cliente: sin red queda pendiente y se recupera al volver");

  // Descarga en un móvil «nuevo»: recupera Gustavo, Karla local intacta.
  const storeNuevo = C.getStore();
  storeNuevo.history = storeNuevo.history.filter(
    (h) => h.routineId === KARLA_IDS[0]
  );
  await C.descargarSincronizacion();
  const idsFinales = storeNuevo.history.map((h) => h.id);
  assert(idsFinales.includes("h-g12") && idsFinales.includes("h-k1"));
  assert.strictEqual(
    storeNuevo.history.filter((h) => h.routineId === KARLA_IDS[0]).length,
    1
  );
  ok("cliente: descargar recupera Gustavo sin pisar lo de Karla");

  console.log(`sincronizacion: ${pasadas} pruebas OK`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
