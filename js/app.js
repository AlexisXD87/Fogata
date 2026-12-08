/* La pantalla como fogata — Motor compartido (Auth Email/Google, Perfiles por Rol, Realtime, Storage, QR y PWA) */
(function () {
  'use strict';

  const cfg = window.FOGATA_CONFIG;

  // Bloqueo en memoria por pestaña para evitar deadlocks de navigator.locks en Android Chrome / PWA
  const authLockQueues = new Map();
  async function inTabLock(name, _acquireTimeout, fn) {
    const prev = authLockQueues.get(name) || Promise.resolve();
    let release;
    const next = new Promise((res) => { release = res; });
    const chained = prev.then(() => next);
    authLockQueues.set(name, chained);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (authLockQueues.get(name) === chained) authLockQueues.delete(name);
    }
  }

  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      lock: inTabLock
    }
  });

  function withTimeout(promise, ms, fallbackValue) {
    let timer;
    return Promise.race([
      promise,
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(fallbackValue), ms);
      })
    ]).finally(() => clearTimeout(timer));
  }

  // Registro PWA Service Worker
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }

  // Constantes pedagógicas
  const MOMENTS = [
    {
      v: 'Inicio',
      n: 'Encendido',
      a: 'Platicamos ideas iniciales',
      d: 'El grupo revisa la pregunta central en voz alta y activa conocimientos previos antes de abrir los teléfonos.',
      t: 'Presenta la pregunta y marca el tiempo del primer bloque.',
      s: 'Escuchan, comparten primeras intuiciones y aclaran la consigna.',
      dur: 10,
      c: '#F2C230'
    },
    {
      v: 'Aportar',
      n: 'Alimentar la fogata',
      a: 'Escanea el QR y manda tu idea o foto',
      d: 'Cada estudiante escanea el código o teclea la sala para enviar una aportación, un contraste, un enlace o una foto de su trabajo.',
      t: 'Revisa los envíos desde su panel y aprueba los que pasan a la pantalla.',
      s: 'Envían evidencias breves desde el celular indicando de dónde salieron.',
      dur: 15,
      c: '#E07B22'
    },
    {
      v: 'Dialogar',
      n: 'La fogata',
      a: 'Vemos las evidencias y platicamos',
      d: 'Se pausa la recepción en celulares para que la atención regrese a la pantalla central y al diálogo cara a cara por turnos.',
      t: 'Activa la pausa, enfoca una tarjeta a la vez y lleva el reloj de turnos.',
      s: 'Guardan el celular, comparan evidencias en pantalla y conversan en grupo.',
      dur: 30,
      c: '#C8472B'
    },
    {
      v: 'Síntesis',
      n: 'Resplandor',
      a: 'Resumimos juntos lo aprendido',
      d: 'El grupo organiza lo discutido en cuatro bloques visibles para todos: ideas clave, evidencias, desacuerdos y nuevas dudas.',
      t: 'Escribe la síntesis en vivo para que aparezca de inmediato en el proyector.',
      s: 'Proponen qué ideas permanecen, qué evidencias las respaldan y qué falta investigar.',
      dur: 10,
      c: '#A32A2F'
    },
    {
      v: 'Cierre',
      n: 'Reflexión final',
      a: 'Responde tu cierre en el celular',
      d: 'En los últimos minutos cada estudiante responde tres preguntas breves de salida para registrar lo aprendido y sus dudas.',
      t: 'Descarga el resumen completo de la sesión con aportaciones y reflexiones.',
      s: 'Envían su reflexión final individual desde el teléfono.',
      dur: 5,
      c: '#6E645B'
    }
  ];

  const SYNTHESIS_FIELDS = [
    ['ideas', 'Ideas clave', '#E07B22'],
    ['evid', 'Evidencias', '#16587F'],
    ['des', 'Desacuerdos', '#A32A2F'],
    ['preg', 'Nuevas dudas', '#2F7D4F']
  ];

  const TEMPLATES = {
    historia: { n: 'Historia', ic: 'landmark' },
    ciencias: { n: 'Ciencias', ic: 'leaf' },
    lengua: { n: 'Lengua', ic: 'book' },
    civica: { n: 'Cívica y ética', ic: 'scale' },
    mate: { n: 'Matemáticas', ic: 'calc' },
    libre: { n: 'Tema libre', ic: 'pencil' }
  };

  // Utilidades DOM & texto
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ic = (n, cls = '') => `<svg class="ic ${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`;

  let toastTimer = null;
  function toast(msg) {
    let el = $('#toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'toast';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('on'), 3600);
  }

  // Gestión de rol, perfil, sala activa e historial local (modo rápido)
  const ROLE_KEY = 'fogata-role-v4';
  const ROOM_KEY = 'fogata-last-room-v4';
  const LOCAL_HIST_KEY = 'fogata-local-history-v1';
  const USER_HINT_KEY = 'fogata-user-hint-v1';
  let currentUser = null;
  let currentProfile = null;
  let currentNavActive = '';
  let authSettingsPromise = null;
  let profileSyncInFlight = new Map();
  let isSigningOut = false;

  function hasStoredSupabaseSession() {
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith('sb-') && k.includes('auth-token')) {
          const val = localStorage.getItem(k);
          if (val && val.length > 20 && val !== 'null') return true;
        }
      }
    } catch {}
    return false;
  }

  function getUserHint() {
    if (isSigningOut || !hasStoredSupabaseSession()) {
      try { localStorage.removeItem(USER_HINT_KEY); } catch {}
      return null;
    }
    try {
      const raw = JSON.parse(localStorage.getItem(USER_HINT_KEY) || 'null');
      return raw && raw.id ? raw : null;
    } catch { return null; }
  }

  function setUserHint(profile) {
    if (isSigningOut) return;
    try {
      if (profile && profile.id) {
        localStorage.setItem(USER_HINT_KEY, JSON.stringify({
          id: profile.id,
          role: profile.role === 'teacher' ? 'teacher' : 'student',
          full_name: profile.full_name || ''
        }));
      } else {
        localStorage.removeItem(USER_HINT_KEY);
      }
    } catch {}
  }

  function purgeSupabaseAuthStorage() {
    const purgeStore = (store) => {
      try {
        const toRemove = [];
        for (let i = 0; i < store.length; i++) {
          const k = store.key(i);
          if (k && (k.startsWith('sb-') || k === USER_HINT_KEY || k === ROLE_KEY || k === ROOM_KEY)) {
            toRemove.push(k);
          }
        }
        toRemove.forEach((k) => store.removeItem(k));
      } catch {}
    };
    purgeStore(localStorage);
    purgeStore(sessionStorage);
  }

  // Hidratación síncrona ligera en el frame 0 para evitar parpadeos al cambiar de página
  const initialHint = getUserHint();
  if (initialHint) {
    currentProfile = initialHint;
  }

  function getLocalHistory() {
    try {
      const raw = JSON.parse(localStorage.getItem(LOCAL_HIST_KEY) || '[]');
      return Array.isArray(raw) ? raw : [];
    } catch { return []; }
  }
  function saveLocalHistoryItem(sess) {
    if (!sess || !sess.code) return;
    try {
      const list = getLocalHistory().filter((x) => x.code !== sess.code);
      list.unshift({
        id: sess.id || null,
        code: sess.code,
        area: sess.area || '',
        group_name: sess.group_name || '',
        question: sess.question || '',
        created_at: sess.created_at || new Date().toISOString(),
        localOnly: !sess.owner_id
      });
      localStorage.setItem(LOCAL_HIST_KEY, JSON.stringify(list.slice(0, 30)));
    } catch {}
  }
  function removeLocalHistoryItem(codeOrId) {
    try {
      const list = getLocalHistory().filter((x) => x.code !== codeOrId && x.id !== codeOrId);
      localStorage.setItem(LOCAL_HIST_KEY, JSON.stringify(list));
    } catch {}
  }

  function getRole() {
    try { return localStorage.getItem(ROLE_KEY) === 'teacher' ? 'teacher' : 'student'; } catch { return 'student'; }
  }
  function setRole(role) {
    try {
      if (role === 'teacher') localStorage.setItem(ROLE_KEY, 'teacher');
      else localStorage.removeItem(ROLE_KEY);
    } catch {}
  }
  function getLastRoom() {
    try { return localStorage.getItem(ROOM_KEY) || ''; } catch { return ''; }
  }
  function setLastRoom(code) {
    try {
      if (code) localStorage.setItem(ROOM_KEY, code);
      else localStorage.removeItem(ROOM_KEY);
    } catch {}
  }

  function isTeacher(user = currentUser, profile = currentProfile) {
    if (isSigningOut) return false;
    if (user) {
      if (profile?.role) return profile.role === 'teacher';
      return user.user_metadata?.role === 'teacher';
    }
    if (profile?.role) return profile.role === 'teacher';
    return getRole() === 'teacher';
  }

  function hasSignedInAccount() {
    if (isSigningOut) return false;
    return Boolean(currentUser || getUserHint());
  }

  function getDisplayName(user = currentUser, profile = currentProfile) {
    if (profile?.full_name) return profile.full_name;
    if (user?.user_metadata?.full_name) return user.user_metadata.full_name;
    if (user?.email) return user.email.split('@')[0];
    const hint = getUserHint();
    if (hint?.full_name) return hint.full_name;
    return isTeacher(user, profile) ? 'Docente' : 'Estudiante';
  }

  function cleanNameParts(name) {
    const prefixes = /^(profr?a?\.?|mtro\.?|mtra\.?|lic\.?|ing\.?|dra?\.?)$/i;
    const raw = String(name || '').trim().split(/\s+/).filter(Boolean);
    const stripped = raw.filter((w, idx) => !(idx === 0 && raw.length > 1 && prefixes.test(w)));
    return stripped.length ? stripped : raw;
  }

  function getFirstName(name) {
    const parts = cleanNameParts(name);
    if (!parts.length) return 'Usuario';
    const first = parts[0];
    return first.charAt(0).toUpperCase() + first.slice(1);
  }

  function getInitials(name) {
    const parts = cleanNameParts(name);
    if (!parts.length) return 'U';
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
  }

  // Detectar qué proveedores están activos en Supabase (evita mostrar Google si está apagado)
  function getAuthSettings() {
    if (!authSettingsPromise) {
      const req = fetch(`${cfg.supabaseUrl}/auth/v1/settings`, {
        headers: { apikey: cfg.supabaseKey }
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => ({
          google: Boolean(d?.external?.google),
          email: d?.external?.email !== false,
          autoconfirm: Boolean(d?.mailer_autoconfirm)
        }))
        .catch(() => ({ google: false, email: true, autoconfirm: false }));
      authSettingsPromise = withTimeout(req, 3500, { google: false, email: true, autoconfirm: false });
    }
    return authSettingsPromise;
  }

  function authErrorText(err) {
    const msg = String(err?.message || err || '').toLowerCase();
    if (msg.includes('invalid login credentials')) return 'Correo o contraseña incorrectos.';
    if (msg.includes('email not confirmed')) return 'Aún no confirmas tu correo. Revisa tu bandeja de entrada (o spam) y abre el enlace.';
    if (msg.includes('user already registered') || msg.includes('already been registered')) return 'Ese correo ya tiene cuenta. Inicia sesión con tu contraseña.';
    if (msg.includes('password') && (msg.includes('6') || msg.includes('short') || msg.includes('length'))) return 'La contraseña debe tener al menos 6 caracteres.';
    if (msg.includes('valid email') || msg.includes('invalid email')) return 'Escribe un correo electrónico válido.';
    if (msg.includes('rate limit') || msg.includes('too many')) return 'Demasiados intentos seguidos. Espera un minuto e intenta de nuevo.';
    if (msg.includes('unsupported provider') || msg.includes('not enabled')) return 'El acceso con Google aún no está activado en Supabase. Usa tu correo y contraseña.';
    return err?.message || 'No se pudo completar la operación. Intenta de nuevo.';
  }

  async function syncProfile(user, fallbackRole, fallbackName, force = false) {
    if (isSigningOut || !user) {
      currentProfile = null;
      return null;
    }
    if (!force && currentProfile && currentProfile.id === user.id && currentProfile._synced) {
      setRole(currentProfile.role === 'teacher' ? 'teacher' : 'student');
      return currentProfile;
    }
    if (!force && profileSyncInFlight.has(user.id)) {
      return profileSyncInFlight.get(user.id);
    }

    const fallbackProfile = () => {
      const role = fallbackRole || (user.user_metadata?.role === 'teacher' ? 'teacher' : 'student');
      const fullName = (fallbackName || user.user_metadata?.full_name || user.email?.split('@')[0] || '').trim();
      return { id: user.id, role, full_name: fullName, _synced: true };
    };

    const task = (async () => {
      try {
        const res = await withTimeout(
          sb.from('profiles').select('id, role, full_name').eq('id', user.id).maybeSingle(),
          4500,
          { data: null, timedOut: true }
        );
        if (isSigningOut) return null;

        if (res?.data) {
          currentProfile = Object.assign({ _synced: true }, res.data);
        } else if (res?.timedOut) {
          currentProfile = fallbackProfile();
        } else {
          const fb = fallbackProfile();
          const up = await withTimeout(
            sb
              .from('profiles')
              .upsert({ id: user.id, role: fb.role, full_name: fb.full_name, updated_at: new Date().toISOString() })
              .select('id, role, full_name')
              .single(),
            4500,
            { data: null }
          );
          if (isSigningOut) return null;
          currentProfile = up?.data ? Object.assign({ _synced: true }, up.data) : fb;
        }

        setRole(currentProfile.role === 'teacher' ? 'teacher' : 'student');
        setUserHint(currentProfile);
        if (currentProfile.role === 'student' && currentProfile.full_name && !getAlias()) {
          setAlias(currentProfile.full_name.slice(0, 20));
        }
        return currentProfile;
      } catch {
        if (isSigningOut) return null;
        currentProfile = fallbackProfile();
        setRole(currentProfile.role === 'teacher' ? 'teacher' : 'student');
        setUserHint(currentProfile);
        return currentProfile;
      } finally {
        profileSyncInFlight.delete(user.id);
      }
    })();

    profileSyncInFlight.set(user.id, task);
    return task;
  }

  // Identificador de dispositivo local y alias del estudiante
  function getDeviceId() {
    const K = 'fogata-dev-v3';
    try {
      let id = localStorage.getItem(K);
      if (!id) {
        id = 'd' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
        localStorage.setItem(K, id);
      }
      return id;
    } catch {
      return 'd' + Math.random().toString(36).slice(2, 10);
    }
  }

  function getAlias() {
    try { return localStorage.getItem('fogata-alias-v3') || ''; } catch { return ''; }
  }
  function setAlias(v) {
    try { localStorage.setItem('fogata-alias-v3', v); } catch {}
  }

  function randomCode() {
    return String(Math.floor(10000 + Math.random() * 90000));
  }

  function getRoomCodeFromUrl() {
    const p = new URLSearchParams(window.location.search);
    return (p.get('s') || p.get('code') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  function studentUrl(code) {
    return `${window.location.origin}/estudiante.html?s=${encodeURIComponent(code)}`;
  }
  function screenUrl(code) {
    return `${window.location.origin}/pantalla.html?s=${encodeURIComponent(code)}`;
  }
  function teacherUrl(code) {
    return `${window.location.origin}/docente.html?s=${encodeURIComponent(code)}`;
  }

  // Generador de QR escaneable
  function qrSvg(text) {
    try {
      const qr = window.qrcode(0, 'M');
      qr.addData(text);
      qr.make();
      const svg = qr.createSvgTag({ scalable: true, margin: 2 });
      return `<div class="qr-wrap" role="img" aria-label="Código QR escaneable">${svg}</div>`;
    } catch {
      return `<div class="qr-wrap"><p class="muted">QR no disponible</p></div>`;
    }
  }

  function extractUrl(text) {
    if (!text) return '';
    const m = String(text).match(/(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/i);
    if (!m) return '';
    let u = m[1].replace(/[.,;!?)]+$/, '');
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    return u;
  }

  function extractAllUrls(text) {
    if (!text) return [];
    const seen = new Set();
    const out = [];
    const re = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/gi;
    let m;
    while ((m = re.exec(String(text))) !== null) {
      let u = m[1].replace(/[.,;!?)]+$/, '');
      if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
      if (!seen.has(u)) {
        seen.add(u);
        out.push(u);
      }
    }
    return out;
  }

  function linkify(text) {
    const raw = String(text ?? '');
    if (!raw) return '';
    const re = /(https?:\/\/[^\s<>"']+|www\.[^\s<>"']+)/gi;
    let out = '';
    let last = 0;
    let m;
    while ((m = re.exec(raw)) !== null) {
      out += esc(raw.slice(last, m.index));
      const full = m[0];
      const trimmed = full.replace(/[.,;!?)]+$/, '');
      const trail = full.slice(trimmed.length);
      const href = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      out += `<a class="inline-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(trimmed)}</a>${esc(trail)}`;
      last = m.index + full.length;
    }
    out += esc(raw.slice(last));
    return out;
  }

  function niceHost(url) {
    try {
      const u = new URL(url);
      return u.hostname.replace(/^www\./, '');
    } catch {
      return 'Abrir enlace';
    }
  }

  function inferResourceType({ image_url, link_url, content }) {
    if (image_url) return 'Foto';
    if (link_url) {
      if (/youtu\.be|youtube\.com|tiktok\.com|vimeo\.com/i.test(link_url)) return 'Video';
      if (/maps\.google|goo\.gl\/maps|openstreetmap/i.test(link_url)) return 'Mapa';
      return 'Enlace';
    }
    if ((content || '').length > 140) return 'Texto';
    return 'Idea';
  }

  // Compresión de imágenes en cliente
  async function compressImage(file, maxSide = 1400, quality = 0.82) {
    try {
      const bmp = await createImageBitmap(file);
      let { width, height } = bmp;
      if (width > maxSide || height > maxSide) {
        if (width >= height) {
          height = Math.round((height * maxSide) / width);
          width = maxSide;
        } else {
          width = Math.round((width * maxSide) / height);
          height = maxSide;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(bmp, 0, 0, width, height);
      bmp.close?.();
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size > 0) return { blob, ext: 'jpg', type: 'image/jpeg' };
    } catch {
      try {
        const dataUrl = await new Promise((res, rej) => {
          const r = new FileReader();
          r.onload = () => res(r.result);
          r.onerror = rej;
          r.readAsDataURL(file);
        });
        const img = await new Promise((res, rej) => {
          const im = new Image();
          im.onload = () => res(im);
          im.onerror = rej;
          im.src = dataUrl;
        });
        let { width, height } = img;
        if (width > maxSide || height > maxSide) {
          if (width >= height) {
            height = Math.round((height * maxSide) / width);
            width = maxSide;
          } else {
            width = Math.round((width * maxSide) / height);
            height = maxSide;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(img, 0, 0, width, height);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
        if (blob && blob.size > 0) return { blob, ext: 'jpg', type: 'image/jpeg' };
      } catch {}
    }
    const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
    return { blob: file, ext, type: file.type || 'image/jpeg' };
  }

  async function uploadPhoto(sessionCode, file) {
    const { blob, ext, type } = await compressImage(file);
    const path = `${sessionCode}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await sb.storage.from(cfg.storageBucket).upload(path, blob, {
      contentType: type,
      upsert: false
    });
    if (error) throw error;
    const { data } = sb.storage.from(cfg.storageBucket).getPublicUrl(path);
    return data.publicUrl;
  }

  // Temporizadores
  function timerLeft(session, kind) {
    if (!session) return 0;
    const running = kind === 't' ? session.timer_running : session.oral_running;
    const end = Number(kind === 't' ? session.timer_end : session.oral_end) || 0;
    const left = Number(kind === 't' ? session.timer_left : session.oral_left) || 0;
    return running ? Math.max(0, Math.ceil((end - Date.now()) / 1000)) : left;
  }

  function fmtClock(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0');
  }

  // Auth Email/Password + Google (cuando esté activo)
  async function getUser() {
    if (isSigningOut) return null;
    try {
      const res = await withTimeout(sb.auth.getSession(), 4000, { data: { session: null } });
      if (isSigningOut) return null;
      const sessUser = res?.data?.session?.user || null;
      currentUser = sessUser;
      if (currentUser) {
        await syncProfile(currentUser);
      } else {
        currentProfile = null;
        setUserHint(null);
      }
      return currentUser;
    } catch {
      return currentUser;
    }
  }

  async function signInWithEmail(email, password) {
    isSigningOut = false;
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    if (error) throw error;
    currentUser = data.user;
    const profile = await syncProfile(currentUser, null, null, true);
    drawHeader();
    window.dispatchEvent(new CustomEvent('fogata:authchange'));
    return { user: currentUser, profile };
  }

  async function signUpWithEmail({ email, password, fullName, role }) {
    isSigningOut = false;
    const cleanRole = role === 'teacher' ? 'teacher' : 'student';
    const cleanName = fullName.trim();
    const redirectPath = cleanRole === 'teacher' ? '/preparar.html' : '/estudiante.html';
    const { data, error } = await sb.auth.signUp({
      email,
      password,
      options: {
        data: { full_name: cleanName, role: cleanRole },
        emailRedirectTo: `${window.location.origin}${redirectPath}`
      }
    });
    if (error) throw error;
    if (data.session && data.user) {
      currentUser = data.user;
      const profile = await syncProfile(currentUser, cleanRole, cleanName, true);
      drawHeader();
      window.dispatchEvent(new CustomEvent('fogata:authchange'));
      return { user: currentUser, profile, needsConfirm: false };
    }
    return { user: data.user, profile: null, needsConfirm: true };
  }

  async function signInWithGoogle(redirectPath = '/preparar.html') {
    const settings = await getAuthSettings();
    if (!settings.google) {
      throw new Error('unsupported provider');
    }
    isSigningOut = false;
    setRole('teacher');
    const { error } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}${redirectPath}`,
        queryParams: { prompt: 'select_account' }
      }
    });
    if (error) throw error;
  }

  async function signOut() {
    isSigningOut = true;
    currentUser = null;
    currentProfile = null;
    profileSyncInFlight.clear();
    // Limpiar sesión local inmediatamente para que nunca se reinicie sesión en automático
    try { await withTimeout(sb.auth.signOut({ scope: 'local' }), 1200, null); } catch {}
    purgeSupabaseAuthStorage();
    setRole('student');
    setLastRoom('');
    if (currentNavActive) drawHeader();
    else window.dispatchEvent(new CustomEvent('fogata:authchange'));
  }

  // Operaciones de sesión
  async function fetchSessionByCode(code) {
    const { data, error } = await sb.from('sessions').select('*').eq('code', code).maybeSingle();
    if (error) throw error;
    return data;
  }

  async function fetchRoomData(sessionId) {
    const [itemsRes, ticketsRes] = await Promise.all([
      sb.from('items').select('*').eq('session_id', sessionId).order('created_at', { ascending: true }),
      sb.from('tickets').select('*').eq('session_id', sessionId).order('created_at', { ascending: true })
    ]);
    if (itemsRes.error) throw itemsRes.error;
    if (ticketsRes.error) throw ticketsRes.error;
    return { items: itemsRes.data || [], tickets: ticketsRes.data || [] };
  }

  async function createSession({ ownerId, ownerName, template, area, groupName, question, allowImages, durations, oralSeconds, isDemo }) {
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = randomCode();
      const durs = durations || [10, 15, 30, 10, 5];
      const oral = oralSeconds || 120;
      const payload = {
        code,
        owner_id: ownerId || null,
        owner_name: ownerName || '',
        template: template || 'historia',
        area: area || '',
        group_name: groupName || '',
        question: question.trim(),
        allow_images: allowImages !== false,
        phase: 0,
        paused: false,
        durations: durs,
        oral_seconds: oral,
        timer_running: false,
        timer_left: durs[0] * 60,
        timer_end: 0,
        oral_running: false,
        oral_left: oral,
        oral_end: 0,
        is_demo: !!isDemo
      };
      const { data, error } = await sb.from('sessions').insert(payload).select().single();
      if (!error) {
        setLastRoom(data.code);
        saveLocalHistoryItem(data);
        return data;
      }
      if (error.code !== '23505') throw error;
    }
    throw new Error('No se pudo generar un código único. Intenta de nuevo.');
  }

  // Suscripción en tiempo real + Presence
  function subscribeRoom(session, role, handlers) {
    let channel = null;

    function connect() {
      if (channel) {
        try { sb.removeChannel(channel); } catch {}
      }
      channel = sb.channel(`fogata-room-${session.id}`, {
        config: { presence: { key: `${role}-${getDeviceId()}` } }
      });

      channel
        .on('postgres_changes', { event: '*', schema: 'public', table: 'sessions', filter: `id=eq.${session.id}` }, (payload) => {
          if (payload.new && handlers.onSession) handlers.onSession(payload.new);
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'items', filter: `session_id=eq.${session.id}` }, () => {
          if (handlers.onItemsChange) handlers.onItemsChange();
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'tickets', filter: `session_id=eq.${session.id}` }, () => {
          if (handlers.onTicketsChange) handlers.onTicketsChange();
        })
        .on('presence', { event: 'sync' }, () => {
          if (!handlers.onPresence) return;
          const state = channel.presenceState();
          let screens = 0;
          let students = 0;
          Object.values(state).forEach((list) => {
            list.forEach((p) => {
              if (p.role === 'screen') screens++;
              if (p.role === 'student') students++;
            });
          });
          handlers.onPresence({ screens, students });
        })
        .subscribe(async (status) => {
          if (status === 'SUBSCRIBED') {
            try {
              await channel.track({ role, at: Date.now() });
            } catch {}
          }
        });
    }

    connect();

    const onResume = () => {
      if (!document.hidden && handlers.onResume) {
        handlers.onResume();
      }
    };
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('online', onResume);

    return () => {
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('online', onResume);
      if (channel) {
        try { sb.removeChannel(channel); } catch {}
      }
    };
  }

  // Sprite SVG compartido
  const SVG_SPRITE = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
<symbol id="i-check" viewBox="0 0 24 24"><path d="M20 6 9 17l-5-5"/></symbol>
<symbol id="i-x" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></symbol>
<symbol id="i-plus" viewBox="0 0 24 24"><path d="M5 12h14M12 5v14"/></symbol>
<symbol id="i-minus" viewBox="0 0 24 24"><path d="M5 12h14"/></symbol>
<symbol id="i-play" viewBox="0 0 24 24"><path d="M6 3l14 9-14 9z"/></symbol>
<symbol id="i-pause" viewBox="0 0 24 24"><path d="M8 4v16M16 4v16"/></symbol>
<symbol id="i-reset" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></symbol>
<symbol id="i-arrow" viewBox="0 0 24 24"><path d="M5 12h14m-7-7 7 7-7 7"/></symbol>
<symbol id="i-back" viewBox="0 0 24 24"><path d="M19 12H5m7-7-7 7 7 7"/></symbol>
<symbol id="i-chev" viewBox="0 0 24 24"><path d="m9 18 6-6-6-6"/></symbol>
<symbol id="i-phone" viewBox="0 0 24 24"><rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/></symbol>
<symbol id="i-screen" viewBox="0 0 24 24"><path d="M2 3h20"/><path d="M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3"/><path d="m7 21 5-5 5 5"/></symbol>
<symbol id="i-chats" viewBox="0 0 24 24"><path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/><path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/></symbol>
<symbol id="i-qr" viewBox="0 0 24 24"><rect x="3" y="3" width="5" height="5" rx="1"/><rect x="16" y="3" width="5" height="5" rx="1"/><rect x="3" y="16" width="5" height="5" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3M21 21v.01M12 7v3a2 2 0 0 1-2 2H7M3 12h.01M12 3h.01M12 16v.01M16 12h1M21 12v.01M12 21v-1"/></symbol>
<symbol id="i-copy" viewBox="0 0 24 24"><rect x="8" y="8" width="14" height="14" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></symbol>
<symbol id="i-sliders" viewBox="0 0 24 24"><path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4"/></symbol>
<symbol id="i-camera" viewBox="0 0 24 24"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3"/></symbol>
<symbol id="i-link" viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></symbol>
<symbol id="i-book" viewBox="0 0 24 24"><path d="M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/></symbol>
<symbol id="i-landmark" viewBox="0 0 24 24"><path d="M3 22h18M6 18v-7M10 18v-7M14 18v-7M18 18v-7M12 2l8 5H4z"/></symbol>
<symbol id="i-leaf" viewBox="0 0 24 24"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10z"/><path d="M2 21c0-3 1.9-5.4 5.1-6C9.5 14.5 12 13 13 12"/></symbol>
<symbol id="i-scale" viewBox="0 0 24 24"><path d="m16 16 3-8 3 8c-.9.7-1.9 1-3 1s-2.1-.3-3-1zM2 16l3-8 3 8c-.9.7-1.9 1-3 1s-2.1-.3-3-1zM7 21h10M12 3v18M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/></symbol>
<symbol id="i-calc" viewBox="0 0 24 24"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"/></symbol>
<symbol id="i-pencil" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.4 3.6a2.1 2.1 0 0 1 3 3L7.4 18.6a2 2 0 0 1-.9.5l-2.9.8a.5.5 0 0 1-.6-.6l.8-2.9a2 2 0 0 1 .5-.9z"/></symbol>
<symbol id="i-download" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/></symbol>
<symbol id="i-expand" viewBox="0 0 24 24"><path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/></symbol>
<symbol id="i-home" viewBox="0 0 24 24"><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .7-1.5l7-6a2 2 0 0 1 2.6 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></symbol>
<symbol id="i-clock" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></symbol>
<symbol id="i-swap" viewBox="0 0 24 24"><path d="M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4"/></symbol>
<symbol id="i-lock" viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></symbol>
<symbol id="i-unlock" viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></symbol>
<symbol id="i-send" viewBox="0 0 24 24"><path d="m22 2-7 20-4-9-9-4zM22 2 11 13"/></symbol>
<symbol id="i-shield" viewBox="0 0 24 24"><path d="M20 13c0 5-3.5 7.5-7.7 8.9a1 1 0 0 1-.6 0C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.2-2.7a1.2 1.2 0 0 1 1.6 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/></symbol>
<symbol id="i-user" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/></symbol>
<symbol id="i-logout" viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/></symbol>
<symbol id="i-trash" viewBox="0 0 24 24"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></symbol>
<symbol id="i-flame" viewBox="0 0 24 24"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></symbol>
<symbol id="i-menu" viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16"/></symbol>
<symbol id="i-search" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.35-4.35"/></symbol>
<symbol id="i-panel" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M9 3v18"/></symbol>
<symbol id="i-image" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></symbol>
</defs></svg>`;

  function injectSprite() {
    if (!$('#i-check')) {
      document.body.insertAdjacentHTML('afterbegin', SVG_SPRITE);
    }
  }

  function googleIconSvg() {
    return `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.6 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.1-4.1 5.5l6.2 5.2C41.1 35.4 44 30.2 44 24c0-1.2-.1-2.4-.4-3.5z"/></svg>`;
  }

  // Modal nativo <dialog> de Iniciar sesión y Crear cuenta (Docente o Estudiante)
  function ensureAuthDialog() {
    let dlg = $('#auth-role-dlg');
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'auth-role-dlg';
    dlg.setAttribute('aria-labelledby', 'auth-dlg-title');
    dlg.innerHTML = `<div class="dlg-left" id="auth-dlg-body"></div>`;
    document.body.appendChild(dlg);
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    return dlg;
  }

  function openLoginModal(opts = {}) {
    const dlg = ensureAuthDialog();
    const body = $('#auth-dlg-body', dlg);

    let settings = { google: false, email: true };
    let tab = typeof opts === 'string' ? (opts === 'signup' ? 'signup' : 'login') : (opts.tab || 'login');
    let signupRole = (typeof opts === 'object' && opts.role === 'teacher') ? 'teacher' : 'student';
    let feedback = null; // { type: 'err' | 'ok', text: '' }
    let busy = false;
    let draft = { lEmail: '', lPass: '', sName: '', sEmail: '', sPass: '' };

    function captureDraft() {
      const le = $('#l-email', body); if (le) draft.lEmail = le.value;
      const lp = $('#l-pass', body); if (lp) draft.lPass = lp.value;
      const sn = $('#s-name', body); if (sn) draft.sName = sn.value;
      const se = $('#s-email', body); if (se) draft.sEmail = se.value;
      const sp = $('#s-pass', body); if (sp) draft.sPass = sp.value;
    }

    function setBusyUi(isBusy) {
      busy = isBusy;
      const lBtn = $('#l-submit', body);
      if (lBtn) {
        lBtn.disabled = isBusy;
        lBtn.textContent = isBusy ? 'Entrando...' : 'Iniciar sesión';
      }
      const sBtn = $('#s-submit', body);
      if (sBtn) {
        sBtn.disabled = isBusy;
        sBtn.textContent = isBusy ? 'Creando cuenta...' : (signupRole === 'teacher' ? 'Crear cuenta docente' : 'Crear cuenta de estudiante');
      }
    }

    function setFeedbackUi(fb) {
      feedback = fb;
      const slot = $('#auth-fb-slot', body);
      if (!slot) return;
      slot.innerHTML = fb
        ? `<div class="auth-msg ${fb.type}" role="${fb.type === 'err' ? 'alert' : 'status'}">${esc(fb.text)}</div>`
        : '';
    }

    function paint() {
      body.innerHTML = `
        <div class="dlg-head">
          <h2 id="auth-dlg-title">${tab === 'signup' ? 'Crear cuenta' : 'Iniciar sesión'}</h2>
          <button type="button" class="btn sm ghost" id="auth-close" aria-label="Cerrar">${ic('x')}</button>
        </div>

        <div class="auth-tabs" role="tablist" aria-label="Modo de acceso">
          <button type="button" role="tab" data-tab="login" aria-selected="${tab === 'login'}">Iniciar sesión</button>
          <button type="button" role="tab" data-tab="signup" aria-selected="${tab === 'signup'}">Crear cuenta</button>
        </div>

        <div id="auth-fb-slot">${feedback ? `<div class="auth-msg ${feedback.type}" role="${feedback.type === 'err' ? 'alert' : 'status'}">${esc(feedback.text)}</div>` : ''}</div>

        ${tab === 'login' ? `
          <form id="f-auth-login" style="display:grid;gap:12px">
            <div>
              <label class="f" for="l-email">Correo electrónico</label>
              <input id="l-email" type="email" autocomplete="email" placeholder="nombre@correo.com" value="${esc(draft.lEmail)}" required>
            </div>
            <div>
              <label class="f" for="l-pass">Contraseña</label>
              <input id="l-pass" type="password" autocomplete="current-password" minlength="6" placeholder="Tu contraseña" value="${esc(draft.lPass)}" required>
            </div>
            <button type="submit" class="btn pri full" id="l-submit" ${busy ? 'disabled' : ''}>
              ${busy ? 'Entrando...' : 'Iniciar sesión'}
            </button>
          </form>

          <div id="auth-google-slot">${settings.google ? `
            <div class="auth-divider">o</div>
            <button type="button" class="btn google full" id="m-btn-google">${googleIconSvg()} Continuar con Google</button>
          ` : ''}</div>

          <div class="auth-quick">
            <span class="auth-quick-lbl">O entra sin crear cuenta</span>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
              <a class="btn sm" href="/estudiante.html">${ic('phone')} Con código</a>
              <button type="button" class="btn sm" id="m-btn-quick">${ic('sliders')} Probar docente</button>
            </div>
          </div>
        ` : `
          <form id="f-auth-signup" style="display:grid;gap:12px">
            <div>
              <span class="f" style="display:block;margin-bottom:6px;font-size:var(--text-sm);font-weight:600">¿Cuál es tu rol?</span>
              <div class="role-grid" role="group" aria-label="Rol de cuenta">
                <button type="button" class="role-opt" data-srole="student" aria-pressed="${signupRole === 'student'}">
                  ${ic('phone')}
                  <b>Soy estudiante</b>
                  <span>Guarda tu nombre y participa con vista de estudiante.</span>
                </button>
                <button type="button" class="role-opt" data-srole="teacher" aria-pressed="${signupRole === 'teacher'}">
                  ${ic('sliders')}
                  <b>Soy docente</b>
                  <span>Activa el panel docente completo y guarda tus fogatas.</span>
                </button>
              </div>
            </div>
            <div>
              <label class="f" for="s-name">Nombre</label>
              <input id="s-name" type="text" maxlength="60" autocomplete="name" placeholder="${signupRole === 'teacher' ? 'Ej. Profr. Aldo Cabrera' : 'Ej. Sofía Méndez'}" value="${esc(draft.sName)}" required>
            </div>
            <div>
              <label class="f" for="s-email">Correo electrónico</label>
              <input id="s-email" type="email" autocomplete="email" placeholder="nombre@correo.com" value="${esc(draft.sEmail)}" required>
            </div>
            <div>
              <label class="f" for="s-pass">Contraseña</label>
              <input id="s-pass" type="password" autocomplete="new-password" minlength="6" placeholder="Mínimo 6 caracteres" value="${esc(draft.sPass)}" required>
            </div>
            <button type="submit" class="btn pri full" id="s-submit" ${busy ? 'disabled' : ''}>
              ${busy ? 'Creando cuenta...' : (signupRole === 'teacher' ? 'Crear cuenta docente' : 'Crear cuenta de estudiante')}
            </button>
          </form>
        `}
      `;

      $('#auth-close', body).onclick = () => dlg.close();

      $$('[data-tab]', body).forEach((btn) => {
        btn.onclick = () => {
          captureDraft();
          tab = btn.dataset.tab;
          feedback = null;
          paint();
        };
      });

      $$('[data-srole]', body).forEach((btn) => {
        btn.onclick = () => {
          captureDraft();
          signupRole = btn.dataset.srole;
          paint();
        };
      });

      $('#f-auth-login', body)?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (busy) return;
        captureDraft();
        const email = draft.lEmail.trim();
        const password = draft.lPass;
        setBusyUi(true);
        setFeedbackUi(null);
        try {
          const { profile } = await signInWithEmail(email, password);
          setBusyUi(false);
          dlg.close();
          if (profile?.role === 'teacher' && opts.stayOnPage !== true) {
            window.location.href = '/preparar.html';
          } else {
            toast(`Hola, ${getDisplayName()}`);
            window.dispatchEvent(new CustomEvent('fogata:authchange'));
          }
        } catch (err) {
          setBusyUi(false);
          setFeedbackUi({ type: 'err', text: authErrorText(err) });
        }
      });

      $('#f-auth-signup', body)?.addEventListener('submit', async (e) => {
        e.preventDefault();
        if (busy) return;
        captureDraft();
        const fullName = draft.sName.trim();
        const email = draft.sEmail.trim();
        const password = draft.sPass;
        if (!fullName) {
          setFeedbackUi({ type: 'err', text: 'Escribe tu nombre.' });
          return;
        }
        setBusyUi(true);
        setFeedbackUi(null);
        try {
          const res = await signUpWithEmail({ email, password, fullName, role: signupRole });
          setBusyUi(false);
          if (res.needsConfirm) {
            draft.lEmail = email;
            feedback = {
              type: 'ok',
              text: `Cuenta creada para ${email}. Revisa tu correo (y carpeta de spam) para confirmar tu cuenta y luego inicia sesión.`
            };
            tab = 'login';
            paint();
          } else {
            dlg.close();
            if (signupRole === 'teacher' && opts.stayOnPage !== true) {
              window.location.href = '/preparar.html';
            } else {
              toast(`Bienvenido, ${fullName}`);
              window.dispatchEvent(new CustomEvent('fogata:authchange'));
            }
          }
        } catch (err) {
          setBusyUi(false);
          setFeedbackUi({ type: 'err', text: authErrorText(err) });
        }
      });

      bindGoogleBtn();

      $('#m-btn-quick', body)?.addEventListener('click', () => {
        setRole('teacher');
        dlg.close();
        window.location.href = '/preparar.html';
      });
    }

    function bindGoogleBtn() {
      $('#m-btn-google', body)?.addEventListener('click', async () => {
        try {
          await signInWithGoogle('/preparar.html');
        } catch (err) {
          setFeedbackUi({ type: 'err', text: authErrorText(err) });
        }
      });
    }

    paint();
    if (!dlg.open) dlg.showModal();

    // Cargar proveedores en segundo plano sin bloquear la apertura del modal
    getAuthSettings().then((s) => {
      settings = s || settings;
      if (settings.google && dlg.open && tab === 'login') {
        const gSlot = $('#auth-google-slot', body);
        if (gSlot && !gSlot.children.length) {
          gSlot.innerHTML = `<div class="auth-divider">o</div><button type="button" class="btn google full" id="m-btn-google">${googleIconSvg()} Continuar con Google</button>`;
          bindGoogleBtn();
        }
      }
    }).catch(() => {});
  }

  // Instalación PWA (descargar app en celular o computadora)
  let deferredInstallPrompt = null;

  function isAppInstalled() {
    try {
      return window.matchMedia('(display-mode: standalone)').matches
        || window.matchMedia('(display-mode: window-controls-overlay)').matches
        || window.navigator.standalone === true;
    } catch { return false; }
  }

  function syncPwaMode() {
    document.documentElement.classList.toggle('is-pwa', isAppInstalled());
  }
  syncPwaMode();
  try {
    window.matchMedia('(display-mode: standalone)').addEventListener('change', syncPwaMode);
  } catch {}

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    window.dispatchEvent(new CustomEvent('fogata:installready'));
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    syncPwaMode();
    toast('App instalada correctamente');
    window.dispatchEvent(new CustomEvent('fogata:installready'));
  });

  function detectDeviceKind() {
    const ua = navigator.userAgent || '';
    const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    if (isIOS) return 'ios';
    if (/Android/i.test(ua)) return 'android';
    return 'desktop';
  }

  function ensureInstallDialog() {
    let dlg = $('#install-app-dlg');
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'install-app-dlg';
    dlg.setAttribute('aria-labelledby', 'inst-dlg-title');
    dlg.innerHTML = `<div class="dlg-left" id="inst-dlg-body"></div>`;
    document.body.appendChild(dlg);
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    return dlg;
  }

  async function triggerInstall() {
    if (isAppInstalled()) {
      toast('La app ya está instalada en este dispositivo');
      return;
    }
    if (deferredInstallPrompt) {
      try {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice?.outcome === 'accepted') {
          deferredInstallPrompt = null;
          window.dispatchEvent(new CustomEvent('fogata:installready'));
        }
        return;
      } catch {}
    }
    openInstallModal();
  }

  function openInstallModal() {
    const dlg = ensureInstallDialog();
    const body = $('#inst-dlg-body', dlg);
    const dev = detectDeviceKind();
    const installed = isAppInstalled();
    const canPrompt = Boolean(deferredInstallPrompt);

    const guides = {
      ios: {
        title: 'iPhone o iPad (Safari)',
        steps: [
          'Toca el botón <b>Compartir</b> (cuadro con flecha hacia arriba).',
          'Elige <b>«Agregar a pantalla de inicio»</b> y toca <b>Agregar</b>.'
        ]
      },
      android: {
        title: 'Android (Chrome / Edge)',
        steps: [
          'Toca el menú <b>⋮</b> en la esquina superior derecha.',
          'Toca <b>«Instalar aplicación»</b> (o «Agregar a pantalla principal»).'
        ]
      },
      desktop: {
        title: 'Computadora (Chrome / Edge)',
        steps: [
          'Haz clic en el ícono de <b>Instalar</b> al final de la barra de direcciones (o abre el menú <b>⋮</b>).',
          'Selecciona <b>«Instalar La pantalla como fogata»</b> y se abrirá como app independiente.'
        ]
      }
    };

    const current = guides[dev];
    const others = Object.entries(guides).filter(([k]) => k !== dev);

    body.innerHTML = `
      <div class="dlg-head">
        <div class="inst-hero">
          <img class="inst-icon" src="/assets/icon-192.png" alt="" width="48" height="48">
          <div>
            <h2 id="inst-dlg-title">Instalar Fogata</h2>
            <p class="muted" style="font-size:var(--text-xs)">App independiente, sin barras del navegador</p>
          </div>
        </div>
        <button type="button" class="btn sm ghost" id="inst-close" aria-label="Cerrar">${ic('x')}</button>
      </div>

      ${installed ? `
        <div class="auth-msg ok">Ya estás usando Fogata como aplicación instalada.</div>
      ` : canPrompt ? `
        <button type="button" class="btn pri lg full" id="inst-now">${ic('download')} Instalar ahora</button>
      ` : `
        <div class="inst-card">
          <div class="inst-card-head">
            <b>${current.title}</b>
            <span class="tag ok">Tu dispositivo</span>
          </div>
          <ol class="inst-steps">
            ${current.steps.map((s) => `<li><span>${s}</span></li>`).join('')}
          </ol>
        </div>

        <details class="inst-other">
          <summary>¿Usas otro dispositivo?</summary>
          <div class="inst-other-list">
            ${others.map(([, g]) => `
              <div>
                <b>${g.title}</b>
                <p>${g.steps.join(' ')}</p>
              </div>`).join('')}
          </div>
        </details>
      `}

      <div class="acts" style="justify-content:flex-end">
        <button type="button" class="btn ${canPrompt ? '' : 'pri'}" id="inst-ok">${canPrompt ? 'Ahora no' : 'Listo'}</button>
      </div>`;

    $('#inst-close', body).onclick = () => dlg.close();
    $('#inst-ok', body).onclick = () => dlg.close();
    $('#inst-now', body)?.addEventListener('click', async () => {
      dlg.close();
      await triggerInstall();
    });

    if (!dlg.open) dlg.showModal();
  }

  // Historial y borrado de fogatas del docente (Supabase + respaldo local)
  async function fetchTeacherSessions(user = currentUser) {
    const local = getLocalHistory();
    if (!user) return local;
    try {
      const { data, error } = await sb
        .from('sessions')
        .select('id,code,area,group_name,question,created_at')
        .eq('owner_id', user.id)
        .order('created_at', { ascending: false })
        .limit(50);
      if (error) return local;
      return data || [];
    } catch {
      return local;
    }
  }

  async function deleteTeacherSession(item, user = currentUser) {
    if (user && item.id && !item.localOnly) {
      const { error } = await sb.from('sessions').delete().eq('id', item.id);
      if (error) throw error;
    }
    removeLocalHistoryItem(item.code || item.id);
    if (getLastRoom() === item.code) setLastRoom('');
  }

  // Sidebar compartida del espacio docente (Accesos + Historial) y menú móvil
  const SB_WIDTH_KEY = 'fogata-sb-width-v1';
  const SB_MIN_W = 232;
  const SB_MAX_W = 460;
  const SB_DEFAULT_W = 288;
  let sidebarDrawerOpen = false;
  let mobileNavOpen = false;
  let sidebarCollapsed = false; // Siempre abierta automáticamente en PC al entrar
  let sidebarDeleteDlg = null;

  function applySidebarWidth(w, persist = false) {
    const clamped = Math.max(SB_MIN_W, Math.min(SB_MAX_W, Math.round(w)));
    document.documentElement.style.setProperty('--sb-w', `${clamped}px`);
    if (persist) {
      try { localStorage.setItem(SB_WIDTH_KEY, String(clamped)); } catch {}
    }
    return clamped;
  }

  try {
    const savedW = Number(localStorage.getItem(SB_WIDTH_KEY));
    if (savedW >= SB_MIN_W && savedW <= SB_MAX_W) {
      applySidebarWidth(savedW, false);
    }
  } catch {}

  function isDesktopSidebar() {
    return window.innerWidth > 1024;
  }

  function syncSidebarToggleBtn() {
    const btn = $('#nav-sb-toggle');
    if (!btn) return;
    const expanded = isDesktopSidebar() ? !sidebarCollapsed : sidebarDrawerOpen;
    btn.setAttribute('aria-expanded', String(expanded));
    btn.title = expanded ? 'Ocultar menú lateral' : 'Mostrar menú lateral';
  }

  function setMobileNavOpen(open) {
    mobileNavOpen = Boolean(open);
    document.body.classList.toggle('m-nav-open', mobileNavOpen);
    const btn = $('#nav-menu-toggle');
    if (btn) btn.setAttribute('aria-expanded', String(mobileNavOpen));
    const drawer = $('#m-nav-drawer');
    if (drawer) drawer.setAttribute('aria-hidden', String(!mobileNavOpen));
  }

  function toggleMobileNav() {
    setMobileNavOpen(!mobileNavOpen);
  }

  function setSidebarOpen(open) {
    if (isDesktopSidebar()) {
      sidebarCollapsed = !open;
      document.body.classList.toggle('sb-collapsed', sidebarCollapsed);
    } else {
      sidebarDrawerOpen = Boolean(open);
      document.body.classList.toggle('sb-open', sidebarDrawerOpen);
    }
    syncSidebarToggleBtn();
  }

  function toggleSidebar() {
    if (isDesktopSidebar()) {
      setSidebarOpen(sidebarCollapsed);
    } else {
      setSidebarOpen(!sidebarDrawerOpen);
    }
  }

  function ensureSidebarDeleteDialog() {
    if (sidebarDeleteDlg) return sidebarDeleteDlg;
    const existing = $('#confirm-del-dlg');
    if (existing) {
      sidebarDeleteDlg = existing;
      return existing;
    }
    const dlg = document.createElement('dialog');
    dlg.id = 'confirm-del-dlg';
    dlg.setAttribute('aria-labelledby', 'del-title');
    dlg.innerHTML = `
      <div class="dlg-left">
        <div class="dlg-head">
          <h2 id="del-title">Eliminar fogata</h2>
          <button type="button" class="btn sm ghost" id="del-x" aria-label="Cerrar">${ic('x')}</button>
        </div>
        <p class="muted" id="del-msg">Esta acción borrará la sala, sus aportaciones y las reflexiones finales.</p>
        <div class="acts" style="justify-content:flex-end">
          <button type="button" class="btn" id="del-cancel">Cancelar</button>
          <button type="button" class="btn pri" id="del-confirm">Sí, eliminar</button>
        </div>
      </div>`;
    document.body.appendChild(dlg);
    sidebarDeleteDlg = dlg;
    return dlg;
  }

  function fmtShortDate(iso) {
    if (!iso) return '';
    try {
      return new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });
    } catch { return ''; }
  }

  function mountTeacherSidebar(opts = {}) {
    const slot = opts.container || $('#teacher-sidebar');
    if (!slot) return { refresh: async () => {} };

    document.body.classList.add('has-sidebar');
    document.body.classList.toggle('sb-collapsed', sidebarCollapsed);
    if ($('#nav-sb-toggle')) $('#nav-sb-toggle').hidden = false;
    syncSidebarToggleBtn();

    let backdrop = $('#t-sb-backdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 't-sb-backdrop';
      backdrop.className = 't-sb-backdrop';
      document.body.appendChild(backdrop);
      backdrop.addEventListener('click', () => {
        sidebarDrawerOpen = false;
        document.body.classList.remove('sb-open');
        syncSidebarToggleBtn();
      });
    }

    let sessions = Array.isArray(opts.sessions) ? opts.sessions : [];
    let loadingHist = opts.loading === true || !Array.isArray(opts.sessions);
    let query = '';
    let pendingDelete = null;

    const delDlg = ensureSidebarDeleteDialog();
    const bindDelOnce = () => {
      if (delDlg.dataset.sbBound) return;
      delDlg.dataset.sbBound = '1';
      $('#del-x', delDlg).innerHTML = ic('x');
      $('#del-x', delDlg).onclick = () => delDlg.close();
      $('#del-cancel', delDlg).onclick = () => delDlg.close();
      delDlg.addEventListener('click', (e) => { if (e.target === delDlg) delDlg.close(); });
    };
    bindDelOnce();

    function paint() {
      const active = opts.active || '';
      const currentCode = opts.currentCode || '';
      const activeRoom = currentCode || getLastRoom() || (sessions[0]?.code || '');
      const u = opts.user !== undefined ? opts.user : currentUser;
      const installed = isAppInstalled();

      const q = query.trim().toLowerCase();
      const filtered = q
        ? sessions.filter((s) =>
            `${s.code || ''} ${s.area || ''} ${s.group_name || ''} ${s.question || ''}`.toLowerCase().includes(q)
          )
        : sessions;

      const displayName = getDisplayName(u, currentProfile);
      const initials = getInitials(displayName);

      slot.innerHTML = `
        <div class="t-sb-head">
          ${active === 'preparar'
            ? `<span class="t-sb-heading">Espacio docente</span>`
            : `<a class="btn sm full t-sb-new" href="/preparar.html" id="sb-new-btn">${ic('plus')} Nueva fogata</a>`}
          <button type="button" class="btn sm ghost t-sb-close" id="sb-close" title="Ocultar menú lateral" aria-label="Ocultar menú lateral">${ic('x')}</button>
        </div>

        <nav class="t-sb-nav" aria-label="Espacio de trabajo">
          <a class="t-sb-link ${active === 'preparar' ? 'on' : ''}" href="/preparar.html" id="sb-prep-link">
            ${ic('flame')}<span>Nueva fogata</span>
          </a>
          ${activeRoom ? `
            <a class="t-sb-link ${active === 'docente' ? 'on' : ''}" href="${teacherUrl(activeRoom)}">
              ${ic('sliders')}<span>Panel en vivo</span><em class="t-sb-meta-code">${esc(activeRoom)}</em>
            </a>` : ''}
          <a class="t-sb-link" href="/pantalla.html">
            ${ic('screen')}<span>Proyector</span>
          </a>
          <a class="t-sb-link" href="${activeRoom ? studentUrl(activeRoom) : '/estudiante.html'}" target="_blank" rel="noopener">
            ${ic('phone')}<span>Vista estudiante</span>
          </a>
        </nav>

        <div class="t-sb-hist">
          <div class="t-sb-hist-head">
            <span class="t-sb-lbl">Historial</span>
            <span class="t-sb-count" aria-label="${sessions.length} fogatas">${sessions.length}</span>
          </div>
          ${sessions.length > 3 ? `
            <div class="t-sb-search">
              ${ic('search')}
              <input type="text" id="sb-search" placeholder="Buscar materia, grupo o código..." value="${esc(query)}" aria-label="Buscar en historial de fogatas">
            </div>` : ''}
          <div class="t-sb-list" id="sb-hist-list">
            ${loadingHist ? `
              <div class="sk-sb-item"><span class="sk sk-h14 sk-w45"></span><span class="sk sk-h14 sk-w90"></span><span class="sk sk-h12 sk-w65"></span></div>
              <div class="sk-sb-item"><span class="sk sk-h14 sk-w40"></span><span class="sk sk-h14 sk-w85"></span><span class="sk sk-h12 sk-w60"></span></div>
              <div class="sk-sb-item"><span class="sk sk-h14 sk-w50"></span><span class="sk sk-h14 sk-w80"></span><span class="sk sk-h12 sk-w55"></span></div>
            ` : filtered.length ? filtered.map((s) => {
              const isCur = currentCode && s.code === currentCode;
              const metaParts = [s.area, s.group_name, fmtShortDate(s.created_at)].filter(Boolean);
              return `
                <div class="t-sb-item ${isCur ? 'on' : ''}">
                  <a class="t-sb-item-main" href="${teacherUrl(s.code)}">
                    <div class="t-sb-item-top">
                      <span class="t-sb-code">${esc(s.code)}</span>
                      ${metaParts.length ? `<span class="t-sb-meta">${esc(metaParts.join(' · '))}</span>` : ''}
                    </div>
                    <p class="t-sb-q">${esc(s.question || 'Sin pregunta')}</p>
                  </a>
                  <div class="t-sb-item-acts">
                    <a class="t-sb-act" href="${screenUrl(s.code)}" target="_blank" rel="noopener">${ic('screen')}<span>Proyectar</span></a>
                    <button type="button" class="t-sb-act danger" data-sb-del="${esc(s.code)}">${ic('trash')}<span>Eliminar</span></button>
                  </div>
                </div>`;
            }).join('') : `
              <div class="t-sb-empty">
                ${q ? 'No se encontraron fogatas con esa búsqueda.' : 'Aún no tienes fogatas guardadas.'}
              </div>`}
          </div>
          ${!loadingHist && !u && !hasSignedInAccount() ? `
            <div class="t-sb-guest">
              <span>Modo rápido en este navegador.</span>
              <button type="button" class="btn sm full" id="sb-mk-acc">${ic('user')} Crear cuenta para guardar</button>
            </div>` : ''}
        </div>
        <div class="t-sb-util">
          <a class="t-sb-util-link ${active === 'acuerdos' ? 'on' : ''}" href="/acuerdos.html">${ic('shield')}<span>Acuerdos de aula</span></a>
          <a class="t-sb-util-link" href="/index.html">${ic('home')}<span>Inicio</span></a>
        </div>
        <div class="t-sb-foot t-sb-foot-mobile">
          ${!installed ? `
            <button type="button" class="btn sm ${deferredInstallPrompt ? 'pri' : ''} full" id="sb-install">
              ${ic('download')} ${deferredInstallPrompt ? 'Instalar app' : 'Instalar como app'}
            </button>` : ''}
          <div class="m-nav-user">
            <span class="user-av" aria-hidden="true">${esc(initials)}</span>
            <div class="m-nav-user-txt">
              <b>${esc(displayName)}</b>
              <small>${u ? 'Cuenta docente' : 'Modo docente rápido'}</small>
            </div>
          </div>
          <button type="button" class="btn sm danger full" id="sb-signout">${ic('logout')} Cerrar sesión</button>
        </div>
        <div class="t-sb-resizer" id="sb-resizer" role="separator" aria-orientation="vertical" aria-label="Arrastrar para cambiar el ancho del menú lateral" title="Arrastra para ajustar el ancho · Doble clic para restablecer"></div>`;

      // Redimensionado arrastrable de la sidebar en PC
      const resizer = $('#sb-resizer', slot);
      if (resizer) {
        resizer.addEventListener('pointerdown', (e) => {
          if (!isDesktopSidebar() || e.button !== 0) return;
          e.preventDefault();
          const startX = e.clientX;
          const startW = slot.getBoundingClientRect().width || SB_DEFAULT_W;
          let latestW = startW;
          document.body.classList.add('sb-resizing');
          resizer.classList.add('dragging');
          resizer.setPointerCapture?.(e.pointerId);

          const onMove = (ev) => {
            latestW = applySidebarWidth(startW + (ev.clientX - startX), false);
          };
          const onUp = () => {
            document.body.classList.remove('sb-resizing');
            resizer.classList.remove('dragging');
            applySidebarWidth(latestW, true);
            window.removeEventListener('pointermove', onMove);
            window.removeEventListener('pointerup', onUp);
            window.removeEventListener('pointercancel', onUp);
          };
          window.addEventListener('pointermove', onMove);
          window.addEventListener('pointerup', onUp);
          window.addEventListener('pointercancel', onUp);
        });
        resizer.addEventListener('dblclick', () => {
          if (!isDesktopSidebar()) return;
          applySidebarWidth(SB_DEFAULT_W, true);
        });
      }

      $('#sb-close', slot)?.addEventListener('click', () => setSidebarOpen(false));
      $('#sb-mk-acc', slot)?.addEventListener('click', () => {
        setSidebarOpen(false);
        openLoginModal({ tab: 'signup', role: 'teacher' });
      });
      $('#sb-install', slot)?.addEventListener('click', () => {
        setSidebarOpen(false);
        triggerInstall();
      });
      $('#sb-signout', slot)?.addEventListener('click', async (e) => {
        e.currentTarget.disabled = true;
        setSidebarOpen(false);
        await signOut();
        window.location.replace('/index.html');
      });

      if (active === 'preparar' && opts.onNewClick) {
        $('#sb-prep-link', slot)?.addEventListener('click', (e) => {
          e.preventDefault();
          if (!isDesktopSidebar()) setSidebarOpen(false);
          opts.onNewClick();
        });
      }

      const searchEl = $('#sb-search', slot);
      if (searchEl) {
        searchEl.addEventListener('input', (e) => {
          query = e.target.value;
          const pos = e.target.selectionStart;
          paint();
          const next = $('#sb-search', slot);
          if (next) {
            next.focus();
            next.setSelectionRange(pos, pos);
          }
        });
      }

      $$('[data-sb-del]', slot).forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const target = sessions.find((x) => x.code === btn.dataset.sbDel);
          if (!target) return;
          pendingDelete = target;
          $('#del-msg', delDlg).textContent = `Se eliminará la sala ${target.code} junto con sus aportaciones y reflexiones.`;
          $('#del-confirm', delDlg).onclick = async () => {
            if (!pendingDelete) return;
            const item = pendingDelete;
            pendingDelete = null;
            delDlg.close();
            try {
              await deleteTeacherSession(item, u);
              sessions = sessions.filter((x) => x.code !== item.code);
              paint();
              drawHeader();
              toast('Fogata eliminada');
              if (opts.onDelete) opts.onDelete(item);
              if (currentCode && item.code === currentCode) {
                window.location.href = '/preparar.html';
              }
            } catch (err) {
              console.error(err);
              toast('No se pudo eliminar');
            }
          };
          delDlg.showModal();
        });
      });
    }

    async function refresh(nextSessions, nextUser) {
      if (nextUser !== undefined) opts.user = nextUser;
      if (Array.isArray(nextSessions)) {
        sessions = nextSessions;
      } else {
        sessions = await fetchTeacherSessions(opts.user !== undefined ? opts.user : currentUser);
      }
      loadingHist = false;
      paint();
    }

    paint();
    if (!Array.isArray(opts.sessions)) {
      refresh();
    }

    window.addEventListener('fogata:installready', paint);
    return { refresh, paint, setOpen: setSidebarOpen };
  }

  // Barra superior dinámica según rol (Visitante / Estudiante con cuenta / Docente completo)
  function ensureMobileNavNodes() {
    let backdrop = $('#m-nav-backdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'm-nav-backdrop';
      backdrop.className = 'm-nav-backdrop';
      document.body.appendChild(backdrop);
      backdrop.addEventListener('click', () => setMobileNavOpen(false));
    }
    let drawer = $('#m-nav-drawer');
    if (!drawer) {
      drawer = document.createElement('aside');
      drawer.id = 'm-nav-drawer';
      drawer.className = 'm-nav-drawer';
      drawer.setAttribute('aria-label', 'Menú de navegación');
      drawer.setAttribute('aria-hidden', 'true');
      document.body.appendChild(drawer);
    }
    return { backdrop, drawer };
  }

  function drawHeader() {
    const slot = $('#app-header');
    if (!slot) return;

    const teacherMode = isTeacher(currentUser, currentProfile);
    const signedIn = hasSignedInAccount();
    const signedInStudent = signedIn && !teacherMode;
    const hasSidebar = document.body.classList.contains('has-sidebar');
    const installed = isAppInstalled();

    // Navbar consistente entre Inicio, Crear fogata, Panel en vivo y Acuerdos (sin saltos bruscos)
    let links;
    if (teacherMode) {
      links = [
        ['inicio', '/index.html', 'Inicio', 'home', false],
        ['preparar', '/preparar.html', 'Crear fogata', 'flame', false],
        ['pantalla', '/pantalla.html', 'Proyector', 'screen', false],
        ['acuerdos', '/acuerdos.html', 'Acuerdos', 'shield', false]
      ];
    } else {
      links = [
        ['inicio', '/index.html', 'Inicio', 'home', false],
        ['estudiante', '/estudiante.html', 'Participar', 'phone', false],
        ['acuerdos', '/acuerdos.html', 'Acuerdos', 'shield', false]
      ];
    }

    const displayName = getDisplayName(currentUser, currentProfile);
    const shortName = getFirstName(displayName);
    const initials = getInitials(displayName);

    const installBtnHtml = !installed
      ? `<button type="button" class="btn sm ${deferredInstallPrompt ? 'pri' : 'ghost nav-inst-btn'}" id="nav-install" title="Instalar app en tu dispositivo">${ic('download')}<span>${deferredInstallPrompt ? 'Instalar' : 'App'}</span></button>`
      : '';

    let authHtml;
    if (teacherMode || signedInStudent) {
      authHtml = `<div class="nav-auth">
        ${installBtnHtml}
        <button type="button" class="user-chip ${signedInStudent ? 'stu' : ''}" id="nav-user-chip" title="${esc(displayName)}" aria-label="Cuenta de ${esc(displayName)}">
          <span class="user-av" aria-hidden="true">${esc(initials)}</span>
          <span class="user-name">${esc(shortName)}</span>
        </button>
        <button type="button" class="btn sm ghost" id="nav-signout" title="Cerrar sesión">${ic('logout')} Salir</button>
      </div>`;
    } else {
      authHtml = `<div class="nav-auth">
        ${installBtnHtml}
        <button type="button" class="btn sm pri" id="nav-signin">Iniciar sesión</button>
      </div>`;
    }

    const brandHref = '/index.html';

    slot.innerHTML = `<a class="skip-link" href="#main-content">Ir al contenido principal</a>
<div class="stripe"></div>
<header class="top" id="site-header">
  <div class="top-in">
    <button type="button" class="btn sm ghost sb-toggle-btn" id="nav-sb-toggle" title="Mostrar u ocultar menú lateral" aria-label="Menú lateral" aria-expanded="${isDesktopSidebar() ? !sidebarCollapsed : sidebarDrawerOpen}" ${hasSidebar ? '' : 'hidden'}>
      <span class="ic-desktop">${ic('panel')}</span>
      <span class="ic-mobile">${ic('menu')}</span>
    </button>
    <button type="button" class="btn sm ghost nav-menu-btn" id="nav-menu-toggle" title="Abrir menú" aria-label="Abrir menú" aria-controls="m-nav-drawer" aria-expanded="${mobileNavOpen}">${ic('menu')}</button>
    <a class="brand" href="${brandHref}">
      <span class="logo" aria-hidden="true"></span>
      <span class="brand-txt">
        <b><span class="brand-full">La pantalla como fogata</span><span class="brand-short">Fogata</span></b>
      </span>
    </a>
    <nav class="nav" aria-label="Navegación principal">
      ${links.map(([k, href, lbl, _ic, blank]) => `<a href="${href}"${blank ? ' target="_blank" rel="noopener"' : ''}${k === currentNavActive || (k === 'preparar' && currentNavActive === 'docente') ? ' aria-current="page"' : ''}>${esc(lbl)}</a>`).join('')}
    </nav>
    ${authHtml}
  </div>
</header>`;

    // Drawer de navegación móvil (páginas sin sidebar docente)
    const { drawer } = ensureMobileNavNodes();
    drawer.innerHTML = `
      <div class="m-nav-head">
        <a class="m-nav-brand" href="${brandHref}">
          <span class="logo" aria-hidden="true"></span>
          <span>
            <b>La pantalla como fogata</b>
          </span>
        </a>
        <button type="button" class="btn sm ghost m-nav-close" id="m-nav-close" aria-label="Cerrar menú">${ic('x')}</button>
      </div>
      <nav class="m-nav-links" aria-label="Navegación móvil">
        <div class="t-sb-lbl">Navegación</div>
        ${links.map(([k, href, lbl, iconName, blank]) => `
          <a class="m-nav-link ${k === currentNavActive ? 'on' : ''}" href="${href}"${blank ? ' target="_blank" rel="noopener"' : ''}${k === currentNavActive ? ' aria-current="page"' : ''}>
            ${ic(iconName)}
            <span>${esc(lbl)}</span>
          </a>`).join('')}
      </nav>
      <div class="m-nav-foot">
        ${!installed ? `
          <button type="button" class="btn sm ${deferredInstallPrompt ? 'pri' : ''} full" id="m-nav-install">
            ${ic('download')} ${deferredInstallPrompt ? 'Instalar app' : 'Instalar como app'}
          </button>` : ''}
        ${(teacherMode || signedInStudent) ? `
          <div class="m-nav-user">
            <span class="user-av ${signedInStudent ? 'stu' : ''}" aria-hidden="true">${esc(initials)}</span>
            <div class="m-nav-user-txt">
              <b>${esc(displayName)}</b>
              <small>${teacherMode ? (signedIn ? 'Cuenta docente' : 'Modo docente rápido') : 'Estudiante'}</small>
            </div>
          </div>
          <button type="button" class="btn sm danger full" id="m-nav-signout">${ic('logout')} Cerrar sesión</button>
        ` : `
          <div class="m-nav-auth-btns">
            <button type="button" class="btn pri full" id="m-nav-signin">${ic('user')} Iniciar sesión</button>
            <button type="button" class="btn full" id="m-nav-signup">Crear cuenta</button>
          </div>
        `}
      </div>`;

    $('#nav-sb-toggle', slot)?.addEventListener('click', () => toggleSidebar());
    $('#nav-menu-toggle', slot)?.addEventListener('click', () => toggleMobileNav());
    syncSidebarToggleBtn();
    $('#nav-install', slot)?.addEventListener('click', () => triggerInstall());
    $('#nav-signin', slot)?.addEventListener('click', () => openLoginModal({ tab: 'login' }));
    $('#nav-user-chip', slot)?.addEventListener('click', () => {
      if (window.innerWidth <= 768) {
        if (document.body.classList.contains('has-sidebar')) toggleSidebar();
        else toggleMobileNav();
      }
    });
    $('#nav-signout', slot)?.addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      await signOut();
      window.location.replace('/index.html');
    });

    $('#m-nav-close', drawer)?.addEventListener('click', () => setMobileNavOpen(false));
    $('#m-nav-install', drawer)?.addEventListener('click', () => {
      setMobileNavOpen(false);
      triggerInstall();
    });
    $('#m-nav-signin', drawer)?.addEventListener('click', () => {
      setMobileNavOpen(false);
      openLoginModal({ tab: 'login' });
    });
    $('#m-nav-signup', drawer)?.addEventListener('click', () => {
      setMobileNavOpen(false);
      openLoginModal({ tab: 'signup', role: 'student' });
    });
    $('#m-nav-signout', drawer)?.addEventListener('click', async (e) => {
      e.currentTarget.disabled = true;
      setMobileNavOpen(false);
      await signOut();
      window.location.replace('/index.html');
    });

    const mainEl = $('main');
    if (mainEl && !mainEl.id) mainEl.id = 'main-content';
    window.dispatchEvent(new CustomEvent('fogata:authchange'));
  }

  let headerScrollBound = false;
  let authSyncBound = false;

  function initAuthSync() {
    if (authSyncBound) return;
    authSyncBound = true;
    sb.auth.onAuthStateChange((_event, session) => {
      if (isSigningOut) return;
      const u = session?.user || null;
      const prevId = currentUser?.id || null;
      currentUser = u;
      if (!u) {
        const hadProfile = Boolean(currentProfile);
        currentProfile = null;
        setUserHint(null);
        if (prevId || hadProfile) {
          if (currentNavActive) drawHeader();
          else window.dispatchEvent(new CustomEvent('fogata:authchange'));
        }
        return;
      }
      if (prevId !== u.id) {
        if (currentNavActive) drawHeader();
        else window.dispatchEvent(new CustomEvent('fogata:authchange'));
      }
      if (!currentProfile || currentProfile.id !== u.id || !currentProfile._synced) {
        setTimeout(() => {
          if (isSigningOut) return;
          syncProfile(u).then(() => {
            if (isSigningOut) return;
            if (currentNavActive) drawHeader();
            else window.dispatchEvent(new CustomEvent('fogata:authchange'));
          }).catch(() => {});
        }, 0);
      }
    });
  }

  function renderHeader(active) {
    currentNavActive = active;
    drawHeader();

    if (!headerScrollBound) {
      headerScrollBound = true;
      window.addEventListener('scroll', () => {
        $('#site-header')?.classList.toggle('scrolled', window.scrollY > 8);
      }, { passive: true });
      window.addEventListener('fogata:installready', () => {
        if (currentNavActive) drawHeader();
      });
      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          if (mobileNavOpen) setMobileNavOpen(false);
          if (sidebarDrawerOpen) setSidebarOpen(false);
        }
      });
      window.addEventListener('resize', () => {
        if (window.innerWidth > 768 && mobileNavOpen) setMobileNavOpen(false);
        if (window.innerWidth > 1024 && sidebarDrawerOpen) {
          sidebarDrawerOpen = false;
          document.body.classList.remove('sb-open');
          syncSidebarToggleBtn();
        }
      });
    }

    initAuthSync();
  }

  // Modal informativo y legal para el pie de página (Quiénes somos, Misión/Visión/Valores, Términos, Privacidad)
  const INFO_PAGES = {
    about: {
      title: 'Quiénes somos',
      body: `
        <p><strong>La pantalla como fogata</strong> es una iniciativa educativa creada por <strong>Luisa Fernanda Mendoza Armendáriz</strong> y <strong>Aldo Cabrera Corral</strong> en Chihuahua, diseñada para transformar el celular dentro del aula en un puente hacia la conversación grupal.</p>
        <p>En lugar de competir con las pantallas individuales, reunimos las ideas, enlaces y fotografías de las y los estudiantes en una pantalla central moderada por el docente, promoviendo la escucha activa, el diálogo respetuoso y el aprendizaje basado en evidencias.</p>
      `
    },
    mission: {
      title: 'Misión, visión y valores',
      body: `
        <h3>Misión</h3>
        <p>Facilitar espacios de diálogo participativo en el aula donde la tecnología móvil sume evidencias y voces diversas sin desplazar la conversación presencial.</p>
        <h3>Visión</h3>
        <p>Consolidar una herramienta escolar accesible, ligera y segura que cualquier docente y grupo pueda usar desde su navegador o aplicación en segundos para enriquecer sus sesiones de clase.</p>
        <h3>Valores</h3>
        <ul>
          <li><strong>Respeto y escucha:</strong> se dialogan las ideas y evidencias, nunca se ataca a las personas.</li>
          <li><strong>Inclusión:</strong> todas y todos participan, con o sin dispositivo personal.</li>
          <li><strong>Claridad y foco:</strong> pausas conscientes para conversar cara a cara sin distracciones.</li>
          <li><strong>Cuidado de la comunidad:</strong> moderación docente en vivo y respeto a la privacidad estudiantil.</li>
        </ul>
      `
    },
    terms: {
      title: 'Términos y condiciones',
      body: `
        <p>Al utilizar <strong>La pantalla como fogata</strong> aceptas emplear la plataforma exclusivamente con fines educativos y de colaboración en el aula, conforme a los acuerdos escolares vigentes y al Acuerdo SEP 09/09/26 sobre el uso pedagógico responsable de dispositivos móviles.</p>
        <ul>
          <li><strong>Uso responsable:</strong> los envíos (texto, enlaces y fotografías) deben relacionarse con la actividad académica y abstenerse de incluir contenido ofensivo, ilegal o datos personales sensibles de terceros.</li>
          <li><strong>Moderación docente:</strong> el docente titular de cada sala controla los tiempos, la apertura o cierre de envíos y qué aportaciones se muestran en la pantalla central.</li>
          <li><strong>Propiedad y eliminación:</strong> el docente puede descargar el resumen de su sesión o eliminar sus salas y contenidos en cualquier momento.</li>
        </ul>
      `
    },
    privacy: {
      title: 'Aviso de privacidad',
      body: `
        <p>En <strong>La pantalla como fogata</strong> cuidamos los datos de docentes y estudiantes aplicando un enfoque de mínima recolección:</p>
        <ul>
          <li><strong>Participación sin registro obligatorio:</strong> los estudiantes pueden entrar únicamente con el código de sala y un nombre o iniciales visibles dentro de la clase.</li>
          <li><strong>Cuentas opcionales:</strong> si decides crear una cuenta, solo resguardamos tu nombre, correo electrónico y rol (docente o estudiante) para autenticarte y guardar tu historial de sesiones.</li>
          <li><strong>Contenidos de la sesión:</strong> las ideas, enlaces, fotografías y reflexiones enviadas se muestran exclusivamente dentro de la sala correspondiente y se borran al eliminar la fogata.</li>
          <li><strong>Sin rastreo publicitario:</strong> no vendemos, cedemos ni compartimos información con terceros con fines comerciales.</li>
        </ul>
      `
    }
  };

  function ensureInfoDialog() {
    let dlg = $('#info-legal-dlg');
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'info-legal-dlg';
    dlg.className = 'info-dlg';
    dlg.setAttribute('aria-labelledby', 'info-dlg-title');
    dlg.innerHTML = `<div class="dlg-left" id="info-dlg-body"></div>`;
    document.body.appendChild(dlg);
    dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
    return dlg;
  }

  function openInfoModal(sectionKey) {
    const info = INFO_PAGES[sectionKey];
    if (!info) return;
    const dlg = ensureInfoDialog();
    const body = $('#info-dlg-body', dlg);
    body.innerHTML = `
      <div class="dlg-head">
        <h2 id="info-dlg-title">${esc(info.title)}</h2>
        <button type="button" class="btn sm ghost" id="info-close" aria-label="Cerrar">${ic('x')}</button>
      </div>
      <div class="info-prose">${info.body}</div>
      <div class="acts" style="justify-content:flex-end;margin-top:4px">
        <button type="button" class="btn pri" id="info-ok">Entendido</button>
      </div>`;
    $('#info-close', body).onclick = () => dlg.close();
    $('#info-ok', body).onclick = () => dlg.close();
    if (!dlg.open) dlg.showModal();
  }

  function renderFooter() {
    const slot = $('#app-footer');
    if (!slot) return;
    const installed = isAppInstalled();
    slot.innerHTML = `<footer class="foot">
  <div class="wrap">
    <div class="foot-grid">
      <div class="foot-brand">
        <span class="logo" aria-hidden="true"></span>
        <div class="foot-txt">
          <b>La pantalla como fogata</b>
          <span>Espacio colaborativo para dialogar con evidencias en el aula.</span>
        </div>
      </div>

      <div class="foot-col">
        <h3>Plataforma</h3>
        <a href="/index.html">Inicio</a>
        <a href="/estudiante.html">Participar</a>
        <a href="/acuerdos.html">Acuerdos</a>
        ${!installed ? `<button type="button" class="foot-link-btn" id="foot-install">${ic('download')} Instalar app</button>` : ''}
      </div>

      <div class="foot-col">
        <h3>Proyecto</h3>
        <button type="button" class="foot-link-btn" data-info="about">Quiénes somos</button>
        <button type="button" class="foot-link-btn" data-info="mission">Misión, visión y valores</button>
      </div>

      <div class="foot-col">
        <h3>Legal</h3>
        <button type="button" class="foot-link-btn" data-info="terms">Términos y condiciones</button>
        <button type="button" class="foot-link-btn" data-info="privacy">Aviso de privacidad</button>
      </div>
    </div>

    <div class="foot-bottom">
      <span>© 2026 La pantalla como fogata</span>
      <span>Uso pedagógico responsable en el aula</span>
    </div>
  </div>
</footer>`;
    $('#foot-install', slot)?.addEventListener('click', () => triggerInstall());
    $$('[data-info]', slot).forEach((btn) => {
      btn.addEventListener('click', () => openInfoModal(btn.dataset.info));
    });
  }

  // En móvil/PWA, evitar el menú contextual nativo de enlaces/compartir al tocar elementos de la interfaz
  document.addEventListener('contextmenu', (e) => {
    const target = e.target;
    if (target && target.closest && target.closest('input, textarea, [contenteditable="true"]')) {
      return;
    }
    const isTouch = window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window || isAppInstalled();
    if (isTouch) {
      e.preventDefault();
    }
  });

  // Pull-to-refresh táctil SOLO en la página de Inicio (index.html)
  function initHomePullToRefresh() {
    if (!document.documentElement.classList.contains('page-home')) return;
    const isTouch = window.matchMedia?.('(pointer: coarse)').matches || 'ontouchstart' in window;
    if (!isTouch) return;

    let indicator = $('#ptr-indicator');
    if (!indicator) {
      indicator = document.createElement('div');
      indicator.id = 'ptr-indicator';
      indicator.className = 'ptr-indicator';
      indicator.setAttribute('aria-hidden', 'true');
      indicator.innerHTML = `<span class="ptr-ic">${ic('reset')}</span><span class="ptr-txt">Desliza para actualizar</span>`;
      document.body.appendChild(indicator);
    }

    const THRESHOLD = 68;
    const MAX_PULL = 110;
    let startX = 0;
    let startY = 0;
    let pulling = false;
    let pulled = 0;
    let refreshing = false;

    function resetIndicator() {
      pulling = false;
      pulled = 0;
      indicator.classList.remove('active', 'ready', 'loading');
      indicator.style.transform = '';
      indicator.style.opacity = '';
    }

    window.addEventListener('touchstart', (e) => {
      if (refreshing || e.touches.length !== 1) return;
      if (window.scrollY > 2) return;
      if (document.querySelector('dialog[open]')) return;
      if (document.body.classList.contains('m-nav-open') || document.body.classList.contains('sb-open')) return;
      const t = e.target;
      if (t && t.closest && t.closest('input, textarea, select')) return;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      pulling = true;
      pulled = 0;
    }, { passive: true });

    window.addEventListener('touchmove', (e) => {
      if (!pulling || refreshing || e.touches.length !== 1) return;
      if (window.scrollY > 2) {
        resetIndicator();
        return;
      }
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (dy <= 6) {
        if (dy < -6) resetIndicator();
        return;
      }
      if (Math.abs(dx) > Math.abs(dy) * 0.9) {
        resetIndicator();
        return;
      }
      pulled = Math.min(MAX_PULL, dy * 0.55);
      const progress = Math.min(1, pulled / THRESHOLD);
      indicator.classList.add('active');
      indicator.classList.toggle('ready', pulled >= THRESHOLD);
      indicator.style.transform = `translate(-50%, ${Math.round(pulled - 44)}px)`;
      indicator.style.opacity = String(Math.min(1, progress * 1.15));
      const icEl = $('.ptr-ic', indicator);
      if (icEl) icEl.style.transform = `rotate(${Math.round(progress * 200)}deg)`;
      const txtEl = $('.ptr-txt', indicator);
      if (txtEl) txtEl.textContent = pulled >= THRESHOLD ? 'Suelta para actualizar' : 'Desliza para actualizar';
    }, { passive: true });

    window.addEventListener('touchend', () => {
      if (!pulling || refreshing) return;
      if (pulled >= THRESHOLD) {
        refreshing = true;
        pulling = false;
        indicator.classList.add('active', 'ready', 'loading');
        indicator.style.transform = 'translate(-50%, 16px)';
        indicator.style.opacity = '1';
        const txtEl = $('.ptr-txt', indicator);
        if (txtEl) txtEl.textContent = 'Actualizando...';
        setTimeout(() => window.location.reload(), 220);
      } else {
        resetIndicator();
      }
    }, { passive: true });

    window.addEventListener('touchcancel', () => {
      if (!refreshing) resetIndicator();
    }, { passive: true });
  }

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', initHomePullToRefresh);
  } else {
    initHomePullToRefresh();
  }

  function initReveal() {
    const els = $$('[data-reveal]');
    if (!els.length) return;
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduce || !('IntersectionObserver' in window)) {
      els.forEach((el) => el.classList.add('in'));
      return;
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('in');
          io.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12 });
    els.forEach((el) => io.observe(el));
  }

  window.Fogata = {
    sb,
    MOMENTS,
    SYNTHESIS_FIELDS,
    TEMPLATES,
    $,
    $$,
    esc,
    ic,
    toast,
    getRole,
    setRole,
    isTeacher,
    getDisplayName,
    getFirstName,
    getInitials,
    getProfile: () => currentProfile,
    getCurrentUser: () => currentUser,
    hasSignedInAccount,
    getAuthSettings,
    authErrorText,
    getLastRoom,
    setLastRoom,
    getLocalHistory,
    saveLocalHistoryItem,
    removeLocalHistoryItem,
    fetchTeacherSessions,
    deleteTeacherSession,
    mountTeacherSidebar,
    setSidebarOpen,
    toggleSidebar,
    isAppInstalled,
    triggerInstall,
    openInstallModal,
    getDeviceId,
    getAlias,
    setAlias,
    getRoomCodeFromUrl,
    studentUrl,
    screenUrl,
    teacherUrl,
    qrSvg,
    extractUrl,
    extractAllUrls,
    linkify,
    niceHost,
    inferResourceType,
    uploadPhoto,
    timerLeft,
    fmtClock,
    getUser,
    signInWithEmail,
    signUpWithEmail,
    signInWithGoogle,
    signOut,
    openLoginModal,
    openInfoModal,
    initAuthSync,
    fetchSessionByCode,
    fetchRoomData,
    createSession,
    subscribeRoom,
    injectSprite,
    renderHeader,
    renderFooter,
    initReveal,
    googleIconSvg
  };
})();
