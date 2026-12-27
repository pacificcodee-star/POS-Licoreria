(function () {
  if (window.__licorposAvisosInstalado) return;
  window.__licorposAvisosInstalado = true;

  var estilos = [
    '.licorpos-avisos{position:fixed;right:18px;bottom:18px;z-index:2147483647;display:flex;flex-direction:column;gap:10px;max-width:min(420px,calc(100vw - 36px));pointer-events:none;font-family:inherit}',
    '.licorpos-aviso{pointer-events:auto;display:flex;gap:10px;align-items:flex-start;background:#111827;color:#f8fafc;border:1px solid rgba(148,163,184,.35);border-left:4px solid #60a5fa;border-radius:12px;padding:12px 14px;box-shadow:0 18px 45px rgba(0,0,0,.35);font-size:13px;line-height:1.45;opacity:0;transform:translateY(10px);transition:opacity .18s ease,transform .18s ease;white-space:pre-line;overflow-wrap:anywhere}',
    '.licorpos-aviso.visible{opacity:1;transform:translateY(0)}',
    '.licorpos-aviso .licorpos-aviso-icono{flex:0 0 auto;font-size:15px;line-height:1.35;font-weight:700}',
    '.licorpos-aviso .licorpos-aviso-texto{flex:1 1 auto;min-width:0}',
    '.licorpos-aviso .licorpos-aviso-cerrar{flex:0 0 auto;background:transparent;border:0;color:inherit;opacity:.7;cursor:pointer;font-size:18px;line-height:1;padding:0 0 0 4px}',
    '.licorpos-aviso .licorpos-aviso-cerrar:hover{opacity:1}',
    '.licorpos-aviso.tipo-error{border-left-color:#f87171}',
    '.licorpos-aviso.tipo-exito{border-left-color:#34d399}',
    '.licorpos-aviso.tipo-aviso{border-left-color:#fbbf24}',
    '.licorpos-aviso.tipo-info{border-left-color:#60a5fa}'
  ].join('');

  function inyectarEstilos() {
    if (document.getElementById('licorpos-avisos-estilos')) return;
    var st = document.createElement('style');
    st.id = 'licorpos-avisos-estilos';
    st.textContent = estilos;
    (document.head || document.documentElement).appendChild(st);
  }

  function contenedor() {
    inyectarEstilos();
    var c = document.getElementById('licorpos-avisos');
    if (!c) {
      c = document.createElement('div');
      c.id = 'licorpos-avisos';
      c.className = 'licorpos-avisos';
      c.setAttribute('role', 'status');
      c.setAttribute('aria-live', 'polite');
      (document.body || document.documentElement).appendChild(c);
    }
    return c;
  }

  function detectarTipo(mensaje) {
    var m = String(mensaje || '').toLowerCase();
    if (/error|no se pudo|incorrect|inv[aá]lid|obligator|no coinciden|no existe|fall[oó]|denegad|no tienes|no hay|no puede|no se encontr|escribe |selecciona |completa |debes /.test(m)) return 'error';
    if (/correct|guardad|actualizad|cread|eliminad|abiert|cerrad|activad|restaurad|listo|éxito|exito/.test(m)) return 'exito';
    if (/atenci[oó]n|advertencia|cuidado|seguro|importante|recuerda/.test(m)) return 'aviso';
    return 'info';
  }

  var iconos = { error: '!', exito: '✓', aviso: '!', info: 'i' };

  function mostrarAviso(mensaje, tipo) {
    var texto = mensaje == null ? '' : String(mensaje);
    if (!texto) return;
    var c = contenedor();
    // Un mismo mensaje repetido (errores en bucle) no debe apilarse: se refresca su tiempo.
    var existentes = c.querySelectorAll('.licorpos-aviso .licorpos-aviso-texto');
    for (var i = 0; i < existentes.length; i++) {
      if (existentes[i].textContent === texto) {
        var previo = existentes[i].parentNode;
        if (previo && previo.__cerrar) {
          clearTimeout(previo.__timer);
          previo.__timer = setTimeout(previo.__cerrar, 4500);
        }
        return;
      }
    }
    // Máximo 5 avisos a la vez para no acumular nodos.
    while (c.children.length >= 5) {
      var primero = c.firstElementChild;
      if (!primero) break;
      try { clearTimeout(primero.__timer); primero.remove(); } catch (_) {}
    }
    var t = tipo || detectarTipo(texto);
    var el = document.createElement('div');
    el.className = 'licorpos-aviso tipo-' + t;
    el.innerHTML = '<span class="licorpos-aviso-icono" aria-hidden="true"></span><span class="licorpos-aviso-texto"></span><button type="button" class="licorpos-aviso-cerrar" aria-label="Cerrar aviso">×</button>';
    el.querySelector('.licorpos-aviso-icono').textContent = iconos[t] || 'i';
    el.querySelector('.licorpos-aviso-texto').textContent = texto;

    function cerrar() {
      clearTimeout(el.__timer);
      el.classList.remove('visible');
      setTimeout(function () {
        try { el.remove(); } catch (_) {}
      }, 220);
    }

    el.querySelector('.licorpos-aviso-cerrar').addEventListener('click', cerrar);
    el.__cerrar = cerrar;
    c.appendChild(el);
    requestAnimationFrame(function () { el.classList.add('visible'); });
    el.__timer = setTimeout(cerrar, Math.min(9000, Math.max(4500, 2200 + texto.length * 28)));
  }

  window.mostrarAviso = mostrarAviso;
  window.alert = function (mensaje) { mostrarAviso(mensaje); };
})();
