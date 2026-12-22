# Amigo invisible familiar — diseño acordado

## Arquitectura
- **Web**: HTML/CSS/JS sin build, en un repositorio **público** de GitHub Pages. Es solo el panel del organizador.
- **Backend**: Google Apps Script vinculado a una Hoja de Google, publicado como aplicación web, en una **cuenta de Gmail dedicada**.
- **Sin secretos en el repositorio**: la contraseña vive en las propiedades del script.
- Interfaz y correos en español.

## Datos
- **Hoja de Google** (no secreta):
  - Pestaña `Participantes`: `Nombre | Correo | Grupos` (grupos separados por comas).
  - Pestaña `Ajustes`: mensaje común (presupuesto, fecha, lugar).
- Identidad entre años: **correo en minúsculas**.
- **Propiedades del script** (secretas):
  - `PASSWORD` (la pone el organizador a mano), `ORGANIZER_EMAIL` (opcional), `SALT` (se genera solo).
  - `HISTORY_<año>`: solo *hashes* SHA-256 (con sal) de cada pareja `quién → a quién`.
  - `CURRENT`: emparejamiento del último sorteo, codificado (no legible de un vistazo), para poder reenviar. Se sustituye en el siguiente sorteo.

## Reglas del sorteo
1. Nadie se toca a sí mismo.
2. Nadie regala a alguien con quien comparte un grupo de exclusión. **Nunca se relaja.**
3. Nadie repite el emparejamiento del sorteo anterior (el último año guardado anterior al actual).
4. Si no hay solución: se avisa y se ofrece repetir sin la regla 3. **Nunca se relaja en silencio.**
5. El sorteo se ejecuta **en el script**; el organizador no ve los emparejamientos.

## Funciones (todas con contraseña)
- **Cargar / Guardar** participantes, grupos y mensaje.
- **Probar**: valida datos, comprueba que el sorteo tiene solución y que se puede enviar correo; envía **un** correo de prueba al organizador, sin emparejamientos.
- **Sortear**: un sorteo por año. Repetirlo exige "Forzar nuevo sorteo" con confirmación; sustituye el anterior y avisa de que los correos previos quedan anulados.
- El historial **solo se guarda si todos los correos se envían bien**.
- **Reenviar a…**: reenvía a una sola persona su emparejamiento, sin mostrarlo al organizador.
- Bloqueo temporal (15 min) tras 10 contraseñas incorrectas.

## Fuera de la v1
Listas de deseos; enlaces privados por WhatsApp.

