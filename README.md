# 🎁 Amigo invisible familiar

Web para organizar el amigo invisible de la familia. El sorteo se hace en un Google Apps Script y cada
persona recibe **por correo** a quién le toca regalar. Nadie ve los emparejamientos, **ni siquiera el
organizador**.

- Nadie se toca a sí mismo.
- Las personas de un mismo **grupo** (parejas, familias…) no se regalan entre sí.
- No se repite el emparejamiento del año anterior. Si es imposible, la web avisa y pregunta antes de saltarse esa regla.
- Un sorteo por año, con opción de forzar uno nuevo, y reenvío de un correo concreto.

El diseño completo está en [docs/DISENO.md](docs/DISENO.md).

## Estructura

| Archivo | Qué es |
|---|---|
| `index.html`, `style.css`, `app.js` | Panel del organizador (GitHub Pages) |
| `config.js` | URL del script (lo único que hay que editar) |
| `apps-script/Code.gs` | Backend: sorteo, historial y envío de correos |

## Instalación (una sola vez)

### 1. Cuenta de Gmail dedicada
Crea una cuenta nueva (p. ej. `amigoinvisible.familia@gmail.com`). Los correos saldrán desde ella y
quedarán en su carpeta **Enviados**, así que **no la uses para nada más ni abras esa carpeta** si participas.

### 2. Hoja de cálculo y script
1. Con esa cuenta, crea una **Hoja de cálculo de Google** llamada «Amigo invisible».
2. Menú **Extensiones → Apps Script**.
3. Borra el contenido de `Código.gs` y pega el de [apps-script/Code.gs](apps-script/Code.gs). Guarda (💾).

### 3. Contraseña
1. En el editor de Apps Script: **⚙️ Configuración del proyecto → Propiedades del script → Añadir propiedad**.
2. Propiedad `PASSWORD`, con la contraseña que usarás en la web. Elige una larga.
3. (Opcional) Propiedad `ORGANIZER_EMAIL`, con tu correo personal, para recibir ahí los correos de prueba.

### 4. Autorizar
1. Vuelve al editor, elige la función **`setup`** en el desplegable y pulsa **Ejecutar**.
2. Google pedirá permisos. Saldrá «Google no ha verificado esta aplicación»: es normal porque el script es tuyo.
   Pulsa **Configuración avanzada → Ir a … (no seguro) → Permitir**.
3. En la hoja aparecerán las pestañas **Participantes** y **Ajustes**.

### 5. Publicar el script
1. **Implementar → Nueva implementación → ⚙️ → Aplicación web**.
2. *Ejecutar como*: **Yo**. *Quién tiene acceso*: **Cualquier usuario** (⚠️ **no** «Cualquier usuario con
   cuenta de Google» ni «Solo yo»: con esas opciones Google pide iniciar sesión y el navegador muestra un
   error de **CORS**).
3. Pulsa **Implementar** y copia la **URL de la aplicación web** (termina en `/exec`).
4. Compruébalo abriendo la URL en una ventana de **incógnito**: debe mostrar «Amigo invisible: servicio
   activo.». Si pide iniciar sesión, revisa el paso 2.

> «Cualquier usuario» es necesario para que la web pueda llamar al script. Todas las acciones exigen la
> contraseña, y tras 10 intentos fallidos se bloquea 15 minutos.

### 6. Configurar y publicar la web
1. Pega la URL en [config.js](config.js): `window.SCRIPT_URL = 'https://script.google.com/macros/s/…/exec';`
2. Crea un repositorio **público** en GitHub y sube todos los archivos.
3. En el repositorio: **Settings → Pages → Build and deployment → Deploy from a branch**, rama `main`, carpeta `/ (root)`.
4. En un minuto la web estará en `https://<tu-usuario>.github.io/<repositorio>/`.

En el repositorio no hay ningún secreto: la contraseña vive en el script y los emparejamientos en la cuenta de Google.

## Uso cada año
1. Abre la web y entra con la contraseña.
2. Revisa los **participantes** y los **grupos**. Por ejemplo:

   | Nombre | Correo | Grupos |
   |---|---|---|
   | Ana | ana@… | pareja-ana-luis, familia-garcia |
   | Luis | luis@… | pareja-ana-luis, familia-garcia |
   | Lucía | lucia@… | familia-garcia |

   Con `familia-garcia`, Lucía no regalará a sus padres ni ellos a ella. Si solo queréis separar parejas,
   no uses grupos de familia.
3. Escribe el **mensaje para todos** (presupuesto, fecha, lugar) y pulsa **Guardar cambios**.
4. Pulsa **Probar**: te llega un correo de prueba sin emparejamientos y la web te dice si el sorteo es posible.
5. Pulsa **Sortear y enviar correos**.

También puedes editar participantes y grupos directamente en la hoja de cálculo.

**Si a alguien no le llega el correo**: que mire en spam; si no aparece, usa **Reenviar un correo**.

**Si hay que repetir el sorteo** (alguien se apunta tarde, por ejemplo): marca **Forzar nuevo sorteo**.
Todos recibirán un correo nuevo que indica que anula el anterior.

## Actualizar el script
Si cambias `Code.gs`, pégalo de nuevo en el editor y ve a **Implementar → Gestionar implementaciones →
✏️ → Versión: Nueva versión → Implementar**. Así se mantiene la misma URL.

## Privacidad: lo que conviene saber
- El historial del año anterior se guarda solo como *hashes* (no legibles).
- El último sorteo se guarda codificado en las propiedades del script para poder reenviar correos. No se lee de
  un vistazo, pero no está cifrado. La carpeta **Enviados** de la cuenta dedicada también contiene los
  correos. Quien participe no debe curiosear en esa cuenta.
- Gmail permite unos 100 correos al día con una cuenta gratuita, de sobra para una familia.
