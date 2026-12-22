(function () {
  'use strict';

  const $ = (id) => document.getElementById(id);
  let password = '';
  let state = null; // { participants, message, drawnYears, current }
  let dirty = false;

  // ---------------------------------------------------------------- llamadas

  async function call(action, data) {
    if (!window.SCRIPT_URL) {
      throw new Error('Falta configurar SCRIPT_URL en config.js (ver README).');
    }
    document.body.classList.add('busy');
    setButtonsDisabled(true);
    try {
      // Sin cabecera Content-Type: así es una petición "simple" y Apps Script no necesita CORS previo.
      const res = await fetch(window.SCRIPT_URL, {
        method: 'POST',
        body: JSON.stringify(Object.assign({ action, password }, data || {})),
      });
      const json = await res.json();
      if (!json.ok) {
        const err = new Error(json.message || 'Error desconocido.');
        err.code = json.error;
        err.details = json.details;
        throw err;
      }
      return json;
    } catch (err) {
      if (err instanceof TypeError) {
        throw new Error(
          'No se pudo contactar con el script. Suele deberse a que la implementación no está publicada para ' +
          '«Cualquier usuario» (Implementar → Gestionar implementaciones → Quién tiene acceso). ' +
          'Comprueba también la URL en config.js y tu conexión.'
        );
      }
      throw err;
    } finally {
      document.body.classList.remove('busy');
      setButtonsDisabled(false);
    }
  }

  function setButtonsDisabled(disabled) {
    document.querySelectorAll('button').forEach((b) => { b.disabled = disabled; });
    if (!disabled) updateDirty();
  }

  // ---------------------------------------------------------------- avisos

  function notify(kind, text) {
    const n = $('notice');
    n.className = 'notice ' + kind;
    n.textContent = text;
    n.hidden = false;
    n.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function clearNotice() { $('notice').hidden = true; }

  // ---------------------------------------------------------------- render

  function render() {
    renderRows(state.participants);
    $('message').value = state.message || '';
    setDirty(false);
    renderStatus();
  }

  function renderStatus() {
    const c = state.current;
    const parts = [`${state.participants.length} participantes guardados.`];
    if (c) {
      const when = new Date(c.drawnAt).toLocaleString('es-ES', { dateStyle: 'long', timeStyle: 'short' });
      parts.push(`Último sorteo: ${c.year}, hecho el ${when} (${c.givers.length} personas).`);
    } else {
      parts.push('Todavía no se ha hecho ningún sorteo.');
    }
    if (state.drawnYears.length) parts.push(`Años con historial: ${state.drawnYears.join(', ')}.`);
    $('status').textContent = parts.join(' ');

    const sel = $('resend-who');
    sel.innerHTML = '';
    if (c) {
      c.givers.forEach((g) => {
        const o = document.createElement('option');
        o.value = g.email;
        o.textContent = `${g.name} (${g.email})`;
        sel.appendChild(o);
      });
    }
    $('resend-card').hidden = !c;
    updateForce();
  }

  function renderRows(list) {
    const tbody = $('rows');
    tbody.innerHTML = '';
    list.forEach(addRow);
    if (!list.length) addRow();
  }

  function addRow(p) {
    p = p || { name: '', email: '', groups: [] };
    const tr = document.createElement('tr');
    tr.innerHTML =
      '<td><input class="name" placeholder="Nombre"></td>' +
      '<td><input class="email" type="email" placeholder="correo@ejemplo.com"></td>' +
      '<td><input class="groups" placeholder="pareja-ana-luis"></td>' +
      '<td><button type="button" class="icon" title="Quitar">✕</button></td>';
    tr.querySelector('.name').value = p.name;
    tr.querySelector('.email').value = p.email;
    tr.querySelector('.groups').value = (p.groups || []).join(', ');
    tr.querySelector('button').addEventListener('click', () => { tr.remove(); setDirty(true); });
    $('rows').appendChild(tr);
  }

  function readRows() {
    return Array.from($('rows').querySelectorAll('tr'))
      .map((tr) => ({
        name: tr.querySelector('.name').value.trim(),
        email: tr.querySelector('.email').value.trim(),
        groups: tr.querySelector('.groups').value,
      }))
      .filter((p) => p.name || p.email);
  }

  function setDirty(value) {
    dirty = value;
    updateDirty();
  }

  function updateDirty() {
    $('dirty').hidden = !dirty;
    // El sorteo usa lo guardado en la hoja: obliga a guardar antes.
    $('test').disabled = dirty;
    $('draw').disabled = dirty;
  }

  function year() { return Number($('year').value); }

  function updateForce() {
    if (!state) return;
    const drawn = state.drawnYears.includes(year());
    $('force-wrap').hidden = !drawn;
    if (!drawn) $('force').checked = false;
  }

  // ---------------------------------------------------------------- acciones

  async function login(e) {
    e.preventDefault();
    clearNotice();
    password = $('password').value;
    try {
      state = await call('getConfig');
      $('login').hidden = true;
      $('app').hidden = false;
      render();
    } catch (err) {
      password = '';
      notify('error', err.message);
    }
  }

  async function save() {
    clearNotice();
    try {
      state = await call('saveConfig', { participants: readRows(), message: $('message').value });
      render();
      notify('ok', 'Cambios guardados.');
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function test() {
    clearNotice();
    try {
      const r = await call('test', { year: year() });
      const lines = [`Correo de prueba enviado a ${r.sentTo}.`, `${r.count} participantes.`];
      if (r.strictOk) {
        lines.push('✅ El sorteo es posible con todas las reglas.');
      } else if (r.relaxedOk) {
        lines.push(`⚠️ Con todas las reglas no hay solución: habría que permitir repetir algún emparejamiento de ${r.previousYear}.`);
      } else {
        lines.push('❌ No hay sorteo posible ni sin la regla del año anterior: revisa los grupos.');
      }
      if (r.previousYear) lines.push(`Se evita repetir el sorteo de ${r.previousYear}.`);
      lines.push(`Cuota de correo restante hoy: ${r.quota}.`);
      notify(r.strictOk ? 'ok' : 'info', lines.join('\n'));
    } catch (err) {
      notify('error', err.message);
    }
  }

  async function draw(relaxHistory) {
    clearNotice();
    const y = year();
    const force = $('force').checked;
    const n = state.participants.length;
    if (!relaxHistory) {
      let q = `Se va a hacer el sorteo de ${y} y se enviarán ${n} correos. ¿Continuar?`;
      if (force) {
        q = `⚠️ Ya hay un sorteo de ${y}. Si continúas, se ANULA y todos recibirán un correo nuevo.\n\n` + q;
      }
      if (!confirm(q)) return;
    }
    try {
      const r = await call('draw', { year: y, force, relaxHistory: !!relaxHistory });
      state.current = r.current;
      if (!state.drawnYears.includes(r.year)) state.drawnYears.push(r.year);
      renderStatus();
      $('force').checked = false;
      let text = `🎉 Sorteo de ${r.year} hecho: se han enviado ${r.count} correos.`;
      if (r.forced) text += '\nEl sorteo anterior de este año ha quedado anulado.';
      if (r.relaxed) text += '\nSe ha permitido repetir algún emparejamiento del año anterior.';
      notify('ok', text);
    } catch (err) {
      if (err.code === 'NO_SOLUTION' && err.details && err.details.relaxable) {
        const q = `${err.message}\n\n¿Quieres sortear permitiendo repetir emparejamientos de ${err.details.previousYear}? ` +
          'Las exclusiones de grupo se siguen respetando.';
        if (confirm(q)) return draw(true);
        notify('info', 'Sorteo cancelado. No se ha enviado ningún correo.');
        return;
      }
      if (err.code === 'ALREADY_DRAWN') updateForce();
      notify('error', err.message);
    }
  }

  async function resend() {
    clearNotice();
    const email = $('resend-who').value;
    if (!email || !confirm(`¿Reenviar su correo a ${email}?`)) return;
    try {
      const r = await call('resend', { email });
      notify('ok', `Correo de ${r.year} reenviado a ${r.sentTo}.`);
    } catch (err) {
      notify('error', err.message);
    }
  }

  // ---------------------------------------------------------------- inicio

  $('year').value = new Date().getFullYear();
  $('login-form').addEventListener('submit', login);
  $('add-row').addEventListener('click', () => { addRow(); setDirty(true); });
  $('rows').addEventListener('input', () => setDirty(true));
  $('message').addEventListener('input', () => setDirty(true));
  $('save').addEventListener('click', save);
  $('test').addEventListener('click', test);
  $('draw').addEventListener('click', () => draw(false));
  $('resend').addEventListener('click', resend);
  $('year').addEventListener('input', updateForce);
  window.addEventListener('beforeunload', (e) => { if (dirty) e.preventDefault(); });

  if (!window.SCRIPT_URL) {
    notify('info', 'Falta configurar la URL del script en config.js. Sigue la guía del README.');
  }
})();
