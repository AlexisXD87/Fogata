/* La pantalla como fogata · Motor compartido (Supabase Auth Google + Realtime + Presence + Storage + QR real + PWA) */
(function () {
  'use strict';

  const cfg = window.FOGATA_CONFIG;
  const sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true
    }
  });

  // Registro PWA Service Worker
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }

  // Constantes pedagógicas (lenguaje claro y directo)
  const MOMENTS = [
    { v: 'Inicio', n: 'Encendido', a: 'Platicamos ideas iniciales', c: '#F2C230' },
    { v: 'Aportar', n: 'Alimentar la fogata', a: 'Escanea el QR y manda tu idea o foto', c: '#E07B22' },
    { v: 'Dialogar', n: 'La fogata', a: 'Vemos las evidencias y platicamos', c: '#C8472B' },
    { v: 'Síntesis', n: 'Resplandor', a: 'Resumimos juntos lo aprendido', c: '#A32A2F' },
    { v: 'Cierre', n: 'Reflexión final', a: 'Responde tu cierre en el celular', c: '#7B6F66' }
  ];

  const SYNTHESIS_FIELDS = [
    ['ideas', 'Ideas clave', '#E07B22'],
    ['evid', 'Evidencias', '#16587F'],
    ['des', 'Desacuerdos', '#A32A2F'],
    ['preg', 'Nuevas dudas', '#2F7D4F']
  ];

  const TEMPLATES = {
    historia: { n: 'Historia', ic: 'landmark', q: '¿Las revoluciones cambian la vida de todos o mantienen algunas desigualdades?' },
    ciencias: { n: 'Ciencias', ic: 'leaf', q: '¿Qué necesita una planta para crecer y cómo lo podemos comprobar?' },
    lengua: { n: 'Lengua', ic: 'book', q: '¿Un mismo texto puede significar algo diferente para cada persona?' },
    civica: { n: 'Cívica y ética', ic: 'scale', q: '¿Cuándo una regla es justa para todo el grupo?' },
    mate: { n: 'Matemáticas', ic: 'calc', q: '¿Existe una sola forma correcta de resolver este problema?' },
    libre: { n: 'Tema libre', ic: 'pencil', q: '' }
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
      document.body.appendChild(el);
    }
    el.textContent = msg;
    el.classList.add('on');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('on'), 3200);
  }

  // Identificador de dispositivo local (para "Mis envíos") y alias del estudiante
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

  // Código de sala de 5 dígitos (fácil de teclear en celular)
  function randomCode() {
    return String(Math.floor(10000 + Math.random() * 90000));
  }

  function getRoomCodeFromUrl() {
    const p = new URLSearchParams(window.location.search);
    const raw = (p.get('s') || p.get('code') || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    return raw;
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

  // Generador de QR REAL escaneable (ISO/IEC 18004 vía qrcode-generator)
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

  // Detectar enlaces automáticamente dentro de texto
  function extractUrl(text) {
    if (!text) return '';
    const m = String(text).match(/(https?:\/\/[^\s]+|www\.[^\s]+)/i);
    if (!m) return '';
    let u = m[1].replace(/[.,;!?)]+$/, '');
    if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
    return u;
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

  // Compresión de imágenes en cliente (soporta iPhone HEIC/JPEG grandes y Android)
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
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bmp, 0, 0, width, height);
      bmp.close?.();
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
      if (blob && blob.size > 0) return { blob, ext: 'jpg', type: 'image/jpeg' };
    } catch {
      // Fallback para Safari antiguo con Image()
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
      } catch {
        // Si todo falla, subir archivo original
      }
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

  // Auth Google
  async function getUser() {
    const { data } = await sb.auth.getUser();
    return data?.user || null;
  }

  async function signInWithGoogle(redirectPath = '/preparar.html') {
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
    await sb.auth.signOut();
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
      if (!error) return data;
      if (error.code !== '23505') throw error;
    }
    throw new Error('No se pudo generar un código único. Intenta de nuevo.');
  }

  // Suscripción en tiempo real + Presence (con reconexión automática para iPhone/Android)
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

    // iOS Safari pausa WebSockets al cambiar de app (cámara/Google); refrescar al volver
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

  // Símbolos SVG compartidos (inyectados una sola vez en cada página)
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
<symbol id="i-laptop" viewBox="0 0 24 24"><path d="M20 16V7a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v9m16 0H4m16 0 1.3 2.5a1 1 0 0 1-.9 1.5H3.6a1 1 0 0 1-.9-1.5L4 16"/></symbol>
<symbol id="i-phone" viewBox="0 0 24 24"><rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/></symbol>
<symbol id="i-screen" viewBox="0 0 24 24"><path d="M2 3h20"/><path d="M21 3v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V3"/><path d="m7 21 5-5 5 5"/></symbol>
<symbol id="i-chats" viewBox="0 0 24 24"><path d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"/><path d="M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1"/></symbol>
<symbol id="i-qr" viewBox="0 0 24 24"><rect x="3" y="3" width="5" height="5" rx="1"/><rect x="16" y="3" width="5" height="5" rx="1"/><rect x="3" y="16" width="5" height="5" rx="1"/><path d="M21 16h-3a2 2 0 0 0-2 2v3M21 21v.01M12 7v3a2 2 0 0 1-2 2H7M3 12h.01M12 3h.01M12 16v.01M16 12h1M21 12v.01M12 21v-1"/></symbol>
<symbol id="i-copy" viewBox="0 0 24 24"><rect x="8" y="8" width="14" height="14" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/></symbol>
<symbol id="i-sliders" viewBox="0 0 24 24"><path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4"/></symbol>
<symbol id="i-camera" viewBox="0 0 24 24"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3"/></symbol>
<symbol id="i-image" viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21"/></symbol>
<symbol id="i-link" viewBox="0 0 24 24"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></symbol>
<symbol id="i-mic" viewBox="0 0 24 24"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3"/></symbol>
<symbol id="i-book" viewBox="0 0 24 24"><path d="M12 7v14M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/></symbol>
<symbol id="i-landmark" viewBox="0 0 24 24"><path d="M3 22h18M6 18v-7M10 18v-7M14 18v-7M18 18v-7M12 2l8 5H4z"/></symbol>
<symbol id="i-leaf" viewBox="0 0 24 24"><path d="M11 20A7 7 0 0 1 9.8 6.1C15.5 5 17 4.5 19 2c1 2 2 4.2 2 8 0 5.5-4.8 10-10 10z"/><path d="M2 21c0-3 1.9-5.4 5.1-6C9.5 14.5 12 13 13 12"/></symbol>
<symbol id="i-scale" viewBox="0 0 24 24"><path d="m16 16 3-8 3 8c-.9.7-1.9 1-3 1s-2.1-.3-3-1zM2 16l3-8 3 8c-.9.7-1.9 1-3 1s-2.1-.3-3-1zM7 21h10M12 3v18M3 7h2c2 0 5-1 7-2 2 1 5 2 7 2h2"/></symbol>
<symbol id="i-calc" viewBox="0 0 24 24"><rect x="4" y="2" width="16" height="20" rx="2"/><path d="M8 6h8M8 10h.01M12 10h.01M16 10h.01M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01M16 18h.01"/></symbol>
<symbol id="i-pencil" viewBox="0 0 24 24"><path d="M12 20h9"/><path d="M16.4 3.6a2.1 2.1 0 0 1 3 3L7.4 18.6a2 2 0 0 1-.9.5l-2.9.8a.5.5 0 0 1-.6-.6l.8-2.9a2 2 0 0 1 .5-.9z"/></symbol>
<symbol id="i-download" viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/></symbol>
<symbol id="i-expand" viewBox="0 0 24 24"><path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/></symbol>
<symbol id="i-ext" viewBox="0 0 24 24"><path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></symbol>
<symbol id="i-home" viewBox="0 0 24 24"><path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"/><path d="M3 10a2 2 0 0 1 .7-1.5l7-6a2 2 0 0 1 2.6 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></symbol>
<symbol id="i-clock" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></symbol>
<symbol id="i-swap" viewBox="0 0 24 24"><path d="M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4"/></symbol>
<symbol id="i-lock" viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></symbol>
<symbol id="i-unlock" viewBox="0 0 24 24"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 9.9-1"/></symbol>
<symbol id="i-send" viewBox="0 0 24 24"><path d="m22 2-7 20-4-9-9-4zM22 2 11 13"/></symbol>
<symbol id="i-shield" viewBox="0 0 24 24"><path d="M20 13c0 5-3.5 7.5-7.7 8.9a1 1 0 0 1-.6 0C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.2-2.7a1.2 1.2 0 0 1 1.6 0C14.5 3.8 17 5 19 5a1 1 0 0 1 1 1z"/><path d="m9 12 2 2 4-4"/></symbol>
<symbol id="i-user" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21v-1a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v1"/></symbol>
<symbol id="i-trash" viewBox="0 0 24 24"><path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/></symbol>
<symbol id="i-flame" viewBox="0 0 24 24"><path d="M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z"/></symbol>
</defs></svg>`;

  function injectSprite() {
    if (!$('#i-check')) {
      document.body.insertAdjacentHTML('afterbegin', SVG_SPRITE);
    }
  }

  function renderHeader(active) {
    const slot = $('#app-header');
    if (!slot) return;
    const links = [
      ['inicio', '/index.html', 'Inicio', 'home'],
      ['preparar', '/preparar.html', 'Docente', 'sliders'],
      ['estudiante', '/estudiante.html', 'Entrar', 'phone'],
      ['acuerdos', '/acuerdos.html', 'Acuerdos', 'shield']
    ];
    slot.innerHTML = `<div class="stripe"></div>
<header class="top"><div class="top-in">
  <a class="brand" href="/index.html"><span class="logo"></span><span><b>La pantalla como fogata</b><small>ENS «Profr. José E. Medrano R.»</small></span></a>
  <nav class="nav" aria-label="Navegación">${links.map(([k, href, lbl, icon]) => `<a href="${href}" class="${k === active ? 'active' : ''}">${ic(icon)}<span>${lbl}</span></a>`).join('')}</nav>
</div></header>`;
  }

  function renderFooter() {
    const slot = $('#app-footer');
    if (!slot) return;
    slot.innerHTML = `<footer class="foot"><div class="wrap"><span class="logo"></span>
<p><b>La pantalla como fogata</b> · INNOVA ENSECH 2026.<br>
Luisa Fernanda Mendoza Armendáriz y Aldo Cabrera Corral · Escuela Normal Superior «Profr. José E. Medrano R.», Chihuahua.<br>
Uso pedagógico programado conforme al Acuerdo SEP 09/09/26.</p></div></footer>`;
  }

  function googleIconSvg() {
    return `<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.6 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.2-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.1-4.1 5.5l6.2 5.2C41.1 35.4 44 30.2 44 24c0-1.2-.1-2.4-.4-3.5z"/></svg>`;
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
    getDeviceId,
    getAlias,
    setAlias,
    getRoomCodeFromUrl,
    studentUrl,
    screenUrl,
    teacherUrl,
    qrSvg,
    extractUrl,
    niceHost,
    inferResourceType,
    uploadPhoto,
    timerLeft,
    fmtClock,
    getUser,
    signInWithGoogle,
    signOut,
    fetchSessionByCode,
    fetchRoomData,
    createSession,
    subscribeRoom,
    injectSprite,
    renderHeader,
    renderFooter,
    googleIconSvg
  };
})();
