var loginBarraCarga = null;
var loginTimerCarga = null;
var codigoPendiente = null;
function mostrarCargaLogin(activa){
  if(!loginBarraCarga){
    loginBarraCarga = document.createElement('div');
    loginBarraCarga.className = 'system-loading-bar';
    loginBarraCarga.setAttribute('aria-hidden', 'true');
    document.body.appendChild(loginBarraCarga);
  }
  clearTimeout(loginTimerCarga);
  if(activa) loginTimerCarga = setTimeout(function(){ loginBarraCarga.classList.add('active'); }, 140);
  else loginBarraCarga.classList.remove('active');
}
if(window.api && typeof window.api.onBusyChange === 'function') window.api.onBusyChange(mostrarCargaLogin);

document.getElementById('formLogin').addEventListener('submit', async e=>{
  e.preventDefault();
  const err = document.getElementById('errLogin');
  const boton = e.target.querySelector('button');
  const textoOriginal = boton.textContent;
  err.textContent='';
  err.style.color='';
  boton.disabled = true;
  boton.textContent = 'VERIFICANDO...';
  const avisoTiempo = setTimeout(()=>{ boton.textContent = 'RESTAURANDO DATOS...'; }, 1500);

  let res;
  try {
    res = await window.api.login({
      username: document.getElementById('usuario').value.trim(),
      password: document.getElementById('password').value
    });
  } catch (ex) {
    res = { success: false, message: 'No se pudo iniciar sesión: ' + ex.message };
  } finally {
    clearTimeout(avisoTiempo);
    boton.disabled = false;
    boton.textContent = textoOriginal;
  }

  if(res.success){
    sessionStorage.setItem('user', JSON.stringify(res.user));
    if(res.avisoRestauracion){
      alert(res.avisoRestauracion);
    }
    if(res.restaurado || res.restauradoSistema){
      err.style.color = '#22c55e';
      err.textContent = 'Datos restaurados desde la nube. Entrando...';
      await new Promise((r)=>setTimeout(r, 1200));
    }
    window.location.href = res.tipo === 'root' ? 'root.html' : 'app.html';
  }
  else if(res.bloqueado){ mostrarBloqueo(res); }
  else if(res.requiere_codigo){
    codigoPendiente = { negocioId: res.negocio_id, negocio: res.negocio, usuario: document.getElementById('usuario').value.trim() };
    mostrarCodigoLicencia(res);
  }
  else err.textContent = res.message;
});

function mostrarCodigoLicencia(res){
  const modal = document.getElementById('modalCodigoLicencia');
  document.getElementById('cTexto').textContent = (res.message || 'Ingresa el código de 20 dígitos que te entregó Pacific Code.') + ' Negocio: ' + (res.negocio || '');
  const error = document.getElementById('errCodigoLicencia');
  error.textContent = '';
  error.style.color = '';
  const input = document.getElementById('codigoLicenciaInput');
  input.value = '';
  input.disabled = false;
  document.getElementById('btnConfirmarCodigo').disabled = false;
  modal.style.display = 'flex';
  setTimeout(()=>input.focus(), 50);
}

function cerrarCodigoLicencia(){
  codigoPendiente = null;
  const modal = document.getElementById('modalCodigoLicencia');
  if(modal) modal.style.display = 'none';
  const input = document.getElementById('codigoLicenciaInput');
  if(input){ input.value = ''; input.disabled = false; }
  const boton = document.getElementById('btnConfirmarCodigo');
  if(boton){ boton.disabled = false; boton.textContent = 'ACTIVAR LICENCIA'; }
  const error = document.getElementById('errCodigoLicencia');
  if(error){ error.textContent = ''; error.style.color = ''; }
  const password = document.getElementById('password');
  if(password) password.value = '';
  const usuario = document.getElementById('usuario');
  if(usuario) usuario.focus({ preventScroll: true });
}

document.addEventListener('keydown', e=>{
  if(e.key !== 'Escape') return;
  const modal = document.getElementById('modalCodigoLicencia');
  if(modal && modal.style.display === 'flex') cerrarCodigoLicencia();
});

document.getElementById('codigoLicenciaInput').addEventListener('input', e=>{
  e.target.value = e.target.value.replace(/\D/g, '').slice(0, 20);
});

document.getElementById('formCodigoLicencia').addEventListener('submit', async e=>{
  e.preventDefault();
  if(!codigoPendiente) return;
  const error = document.getElementById('errCodigoLicencia');
  const boton = document.getElementById('btnConfirmarCodigo');
  const input = document.getElementById('codigoLicenciaInput');
  error.textContent = '';
  error.style.color = '';
  boton.disabled = true;
  boton.textContent = 'VERIFICANDO...';
  input.disabled = true;
  try {
    const res = await window.api.confirmarCodigoLicencia({
      negocioId: codigoPendiente.negocioId,
      usuario: codigoPendiente.usuario || document.getElementById('usuario').value.trim(),
      codigo: input.value
    });
    if(res.success){
      if(!codigoPendiente) return;
      codigoPendiente = null;
      error.style.color = '#22c55e';
      error.textContent = 'Licencia activada. Ingresando...';
      setTimeout(()=>{
        const modal = document.getElementById('modalCodigoLicencia');
        if(!modal || modal.style.display !== 'flex') return;
        modal.style.display = 'none';
        document.getElementById('formLogin').requestSubmit();
      }, 900);
    } else {
      if(!codigoPendiente) return;
      error.textContent = res.error || 'No se pudo activar la licencia';
      boton.disabled = false;
      boton.textContent = 'ACTIVAR LICENCIA';
      input.disabled = false;
      input.focus();
    }
  } catch(ex) {
    if(!codigoPendiente) return;
    error.textContent = 'No se pudo verificar el código: ' + ex.message;
    boton.disabled = false;
    boton.textContent = 'ACTIVAR LICENCIA';
    input.disabled = false;
  }
});

function mostrarBloqueo(res){
  const suspendido = res.motivo === 'SUSPENDIDO';
  document.getElementById('modalBloqueo').style.display='flex';
  document.getElementById('bTitulo').textContent = suspendido ? 'NEGOCIO SUSPENDIDO' : 'LICENCIA VENCIDA';
  document.getElementById('bTexto').textContent = suspendido
    ? 'El acceso a este negocio está suspendido. Comunícate con Pacific Code para reactivarlo.'
    : 'El acceso a este negocio ha sido bloqueado por vencimiento de licencia.';
  document.getElementById('bNota').textContent = suspendido
    ? 'Cuando Pacific Code reactive el negocio, podrás iniciar sesión nuevamente.'
    : 'Comunícate con Pacific Code para renovar la licencia y recibir un nuevo código de activación.';
  const icono = document.getElementById('bIcono');
  icono.className = suspendido ? 'ri-forbid-line' : 'ri-lock-2-line';
  document.getElementById('bNegocio').textContent = res.negocio;

  const filaVenc = document.getElementById('bFilaVenc');
  if (suspendido) {
    filaVenc.style.display = 'none';
  } else {
    filaVenc.style.display = '';
    document.getElementById('bVenc').textContent = res.vencimiento || '-';
  }

  const tel = String(res.whatsapp || '573226704428').replace(/\D/g,'');
  const correo = res.correo || 'pacificcodee@gmail.com';
  const asunto = 'Activación de licencia - ' + (res.negocio || '');
  const msg = 'Hola, el negocio ' + (res.negocio || '') + (suspendido ? ' está suspendido.' : ' tiene la licencia vencida.') + ' Necesito activar mi licencia.';
  document.getElementById('waLink').href = 'https://wa.me/' + tel + '?text=' + encodeURIComponent(msg);
  document.getElementById('mailLink').href = 'mailto:' + correo + '?subject=' + encodeURIComponent(asunto) + '&body=' + encodeURIComponent(msg);
}

try {
  var bloqueoPendiente = JSON.parse(sessionStorage.getItem('licenciaBloqueo') || 'null');
  if (bloqueoPendiente) {
    sessionStorage.removeItem('licenciaBloqueo');
    setTimeout(function(){ mostrarBloqueo(bloqueoPendiente); }, 0);
  }
} catch (e) {}

function cerrarBloqueo(){
  const modal = document.getElementById('modalBloqueo');
  if(modal) modal.style.display = 'none';
  const password = document.getElementById('password');
  if(password) password.value = '';
  const error = document.getElementById('errLogin');
  if(error) error.textContent = '';
  const usuario = document.getElementById('usuario');
  if(usuario) usuario.focus({ preventScroll: true });
}

function prepararFormularioLogin(){
  const form = document.getElementById('formLogin');
  const campoUsuario = document.getElementById('usuario');
  const campoPassword = document.getElementById('password');
  const error = document.getElementById('errLogin');
  const boton = form ? form.querySelector('button') : null;
  if (form) form.reset();
  [campoUsuario, campoPassword].forEach((campo) => {
    if (!campo) return;
    campo.value = '';
    campo.disabled = false;
    campo.readOnly = false;
    campo.removeAttribute('disabled');
  });
  if (boton) {
    boton.disabled = false;
    boton.textContent = 'INICIAR SESIÓN';
  }
  if (error) {
    error.textContent = '';
    error.style.color = '';
  }
  const bloqueo = document.getElementById('modalBloqueo');
  if (bloqueo) bloqueo.style.display = 'none';
  const codigo = document.getElementById('modalCodigoLicencia');
  if (codigo) codigo.style.display = 'none';
  if (campoUsuario) {
    setTimeout(() => {
      try {
        campoUsuario.focus({ preventScroll: true });
        campoUsuario.select();
      } catch (e) { campoUsuario.focus(); }
    }, 60);
  }
}

prepararFormularioLogin();
// Electron puede volver a mostrar esta página después de cerrar sesión sin
// restaurarla desde la caché (e.persisted === false). En ambos casos hay que
// habilitar los campos para que cualquier rol pueda iniciar sesión de nuevo.
window.addEventListener('pageshow', () => prepararFormularioLogin());

window.addEventListener('focus', () => {
  const actual = document.getElementById('usuario');
  if (actual && document.activeElement === document.body) actual.focus();
});
