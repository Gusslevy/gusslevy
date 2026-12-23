# Gus Fitness

PWA personal de seguimiento de entrenamientos de fuerza, nutrición y peso corporal.
Sin framework ni build: HTML, CSS y JavaScript en `src/`, datos en `dieta.json`
y `routines.json`, y estado del usuario en `localStorage` del dispositivo.

## Despliegue

Proyecto de Vercel `gus-fitness`, con `src/` como raíz del sitio.

## Sincronización (solo entrenamiento de Gustavo)

Tarjeta «Sincronización» en Hoy. Al activarla, la app genera un código
automático (sin clave que inventar ni recordar), lo guarda en el móvil y
sube a `src/api/sincronizar.js` solo las sesiones terminadas de Gustavo,
Gustavo en Paro y Gustavo 4 días, con su «última vez» por ejercicio. Nada
de Karla, dietas, peso corporal ni sesión en curso; el cardio genérico
(sin rutina) tampoco se sube. El servidor guarda los datos en Upstash
Redis (claves `gusfitness:<entorno>:*`, con la versión anterior como
respaldo) y solo el hash del código: la primera subida lo reclama y
después leer/escribir exige ese código. Vista previa y producción tienen
códigos y datos separados. La descarga es manual, con confirmación, y
solo sustituye las sesiones de Gustavo. Pruebas:
`node tests/sincronizacion.test.js`.

## Origen de este repositorio

Reconstruido el 2026-12-15 desde el despliegue en producción, porque la única
copia completa y actual estaba en Vercel. Todos los archivos de `src/` son
idénticos a producción verificados por SHA-1, salvo `index.html`: la cabecera
y la barra superior son exactas y la barra de pestañas, el toast y la carga
del script están reconstruidos de forma funcionalmente equivalente.
