# PPL Log

App sencilla para registrar entrenamientos **Push / Pull / Leg**: peso (kg) y repeticiones por serie, historial y gráficas de progreso.

- Sin cuentas, sin anuncios, sin pagos.
- Funciona sin internet una vez instalada.
- Los datos se guardan **en tu teléfono**, con respaldo a Google Drive en dos toques.

## Tu rutina

- Viene cargada con tu rutina PPL, en el orden en que la haces y **en bloques de 3** (dentro del bloque, hazlos en el orden que haya máquinas libres).
- **Alternativas:** si la máquina está ocupada, toca la otra opción en la tarjeta (p. ej. *Sentadilla hack → Prensa*). Cada máquina guarda su propio historial y récords.
- **Opcional:** marcado con una etiqueta; si no lo haces ese día, no pasa nada.
- **Máquina asistida** (dominadas): anotas el peso de **ayuda**; usar menos cuenta como récord.
- Anota solo las **series efectivas** (la de calentamiento no), para que los récords y gráficas sean reales.
- Para cambiar algo: *Ajustes →* toca el ejercicio (nombre, ★ preferida, agregar otra máquina, opcional, asistida, quitar) y usa ↑ ↓ para ordenar.

## Respaldo en Google Drive

- **Respaldar:** *Ajustes → Respaldar en Drive* (o el aviso que aparece en *Entrenar*, o el botón al terminar un entreno).
  Se abre el menú Compartir de Android: elige **Drive** y guarda. El archivo se llama `ppl-respaldo-AAAA-MM-DD.txt`.
- **Recordatorio:** la app te avisa si nunca has respaldado, si pasó una semana o si tienes 3 o más entrenamientos sin respaldar. "Luego" lo pospone 3 días.
- **Recuperar (teléfono nuevo o datos borrados):** instala la app, ve a *Ajustes → Importar respaldo* y elige el archivo más reciente desde Drive.

## Archivos

| Archivo | Qué es |
|---|---|
| `index.html` | Estructura de la app |
| `styles.css` | Diseño (tema oscuro) |
| `app.js` | Toda la lógica: rutinas, registro, historial, gráficas |
| `manifest.webmanifest` | Nombre e icono para instalarla en Android |
| `sw.js` | Hace que funcione sin internet |
| `icons/` | Iconos de la app |
| `dev/fixtures.js` | Datos de prueba (solo se usan en modo pruebas, ver abajo) |

## Modo pruebas

Abre la app con `?data=` al final de la dirección para cargar datos ficticios, guardados aparte (nunca tocan tus datos reales):

- `?data=demo` — 30 entrenamientos normales
- `?data=worst` — peor caso: nombres larguísimos, emojis, 0 kg (peso corporal), 400 kg, 50 reps, 12 series, ejercicios borrados, dos entrenos el mismo día
- `?data=empty` — sin nada
- `?data=one` — un solo entrenamiento de una serie (revisa singulares)
- `?data=huge` — 1000 entrenamientos (~7 años)
- `?data=legacy` — datos de la primera versión (rutina de ejemplo): revisa que pasen a tu rutina sin perder historial

Aparece una barra para cambiar de escenario; **Salir** vuelve a la app normal.

## Publicarla en GitHub Pages (gratis)

1. Crea una cuenta en https://github.com (si no tienes).
2. Crea un repositorio nuevo **público**, por ejemplo `ppl-log`.
3. En el repositorio: *Add file → Upload files* y sube todos los archivos de esta carpeta (incluida la carpeta `icons`). No hace falta subir `.claude/`.
4. Ve a *Settings → Pages*, en *Branch* elige `main` y carpeta `/ (root)`, y guarda.
5. En 1–2 minutos estará en `https://TU-USUARIO.github.io/ppl-log/`.

## Instalarla en el Xiaomi (MIUI 14)

1. Abre la dirección anterior en **Chrome**.
2. Menú ⋮ → **Instalar app** (o *Agregar a pantalla principal*).
3. Si no aparece el icono: *Ajustes → Apps → Administrar apps → Chrome → Otros permisos* y activa **Accesos directos en pantalla de inicio**. Luego repite el paso 2.

## Actualizar la app

Cuando cambies algún archivo, sube el número de versión en `sw.js` (por ejemplo `ppl-log-v4` → `ppl-log-v5`)
y vuelve a subir los archivos a GitHub. El teléfono toma la nueva versión al abrir la app una o dos veces.
Tus datos no se pierden al actualizar.
