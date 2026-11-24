/* ==========================================================
   Gasolineras España — app.js
   Fuente: API REST pública del MITECO (Ministerio para la
   Transición Ecológica y el Reto Demográfico).
   Sin backend: caché en IndexedDB, mapa con Leaflet + MarkerCluster.
   ========================================================== */
(() => {
  'use strict';

  // ---------------------------------------------------------------- Config
  const API_URL = 'https://sedeaplicaciones.minetur.gob.es/ServiciosRESTCarburantes/PreciosCarburantes/EstacionesTerrestres/';
  const DB_NAME = 'gasolineras-espana';
  const DB_VERSION = 1;
  const STORE = 'datasets';
  const CACHE_KEY = 'latest';
  const PREFS_KEY = 'gasolineras-espana:prefs';
  const SPAIN_CENTER = [40.4168, -3.7038];
  const SPAIN_ZOOM = 6;
  const LABEL_ZOOM = 13;          // a partir de este zoom se ve la etiqueta de precio
  const FETCH_TIMEOUT_MS = 90000;
  const APPROX_SIZE = 12.3e6;     // tamaño aproximado de la respuesta (bytes)

  // Carburantes seleccionables (clave exacta del JSON del Ministerio)
  const FUELS = [
    { id: 'g95', key: 'Precio Gasolina 95 E5', label: 'Gasolina 95', sub: 'E5', unit: '€/l' },
    { id: 'g98', key: 'Precio Gasolina 98 E5', label: 'Gasolina 98', sub: 'E5', unit: '€/l' },
    { id: 'goa', key: 'Precio Gasoleo A', label: 'Diésel', sub: 'Gasóleo A', unit: '€/l' },
    { id: 'gop', key: 'Precio Gasoleo Premium', label: 'Diésel Premium', sub: 'Gasóleo Premium', unit: '€/l' },
    { id: 'glp', key: 'Precio Gases licuados del petróleo', label: 'GLP', sub: 'Autogás', unit: '€/l' },
    { id: 'gnc', key: 'Precio Gas Natural Comprimido', label: 'GNC', sub: 'Gas natural', unit: '€/kg' },
  ];

  // Nombres legibles (y orden) para la tabla de precios del popup
  const FUEL_LABELS = {
    'Precio Gasolina 95 E5': 'Gasolina 95 E5',
    'Precio Gasolina 95 E5 Premium': 'Gasolina 95 E5 Premium',
    'Precio Gasolina 95 E10': 'Gasolina 95 E10',
    'Precio Gasolina 95 E25': 'Gasolina 95 E25',
    'Precio Gasolina 95 E85': 'Gasolina 95 E85',
    'Precio Gasolina 98 E5': 'Gasolina 98 E5',
    'Precio Gasolina 98 E10': 'Gasolina 98 E10',
    'Precio Gasolina Renovable': 'Gasolina renovable',
    'Precio Gasoleo A': 'Diésel (Gasóleo A)',
    'Precio Gasoleo Premium': 'Diésel Premium',
    'Precio Gasoleo B': 'Gasóleo B (agrícola)',
    'Precio Diésel Renovable': 'Diésel renovable',
    'Precio Biodiesel': 'Biodiésel',
    'Precio Bioetanol': 'Bioetanol',
    'Precio Gases licuados del petróleo': 'GLP (autogás)',
    'Precio Gas Natural Comprimido': 'GNC',
    'Precio Gas Natural Licuado': 'GNL',
    'Precio Biogas Natural Comprimido': 'Biogás comprimido',
    'Precio Biogas Natural Licuado': 'Biogás licuado',
    'Precio Hidrogeno': 'Hidrógeno',
    'Precio Metanol': 'Metanol',
    'Precio Amoniaco': 'Amoniaco',
    'Precio Adblue': 'AdBlue',
  };
  const FUEL_ORDER = Object.keys(FUEL_LABELS);
  const KG_RE = /Gas Natural|Biogas|Hidrogeno/;

  // Agrupación de rótulos en marcas conocidas (sobre texto normalizado en mayúsculas)
  const BRAND_RULES = [
    ['Repsol', /\bREPSOL\b/],
    ['Moeve / Cepsa', /\b(MOEVE|CEPSA)\b/],
    ['BP', /(^|[^A-Z])BP([^A-Z]|$)/],
    ['Galp', /\bGALP\b/],
    ['Shell', /\bSHELL\b/],
    ['Ballenoil', /BALLENOIL/],
    ['Plenoil', /PLENOIL/],
    ['Plenergy', /PLENERGY/],
    ['Petroprix', /PETROPRIX/],
    ['Petronor', /PETRONOR/],
    ['Campsa', /\bCAMPSA\b/],
    ['Carrefour', /CARREFOUR/],
    ['Alcampo', /ALCAMPO/],
    ['Eroski', /EROSKI/],
    ['Costco', /COSTCO/],
    ['Avia', /\bAVIA\b/],
    ['Q8', /\bQ8\b/],
    ['Esclatoil', /ESCLATOIL/],
    ['bonÀrea', /\bBON ?AREA\b/],
    ['Valcarce', /VALCARCE/],
    ['Agla', /\bAGLA\b/],
    ['HAM', /\bHAM\b/],
    ['Eni / Agip', /\b(ENI|AGIP)\b/],
    ['Beroil', /BEROIL/],
    ['GasExpress', /GAS ?EXPRESS/],
    ['Meroil', /MEROIL/],
    ['Tamoil', /TAMOIL/],
    ['Disa', /\bDISA\b/],
    ['Petrocat', /PETROCAT/],
    ['Easygas', /EASY ?GAS/],
    ['Autonetoil', /AUTONET/],
    ['Naturgy', /NATURGY/],
    ['Molgas', /MOLGAS/],
  ];
  const OTHER_BRAND = 'Otras / independientes';

  // ---------------------------------------------------------------- Estado
  const prefs = loadPrefs();
  const state = {
    record: null,            // registro guardado en IndexedDB {fecha, downloadedAt, dayKey, count, json}
    source: null,            // 'network' | 'cache' | 'stale' | 'offline'
    stations: [],            // estaciones normalizadas
    fuel: FUELS.find(f => f.id === prefs.fuel) || FUELS[0],
    colorRef: prefs.colorRef === 'prov' ? 'prov' : 'nat',
    radiusKm: prefs.radius === 10 ? 10 : 5,
    brand: '',
    filter: null,            // {label, test(s)}
    markers: new Map(),      // id -> L.Marker (para el carburante actual)
    visible: [],             // estaciones que pasan los filtros
    stats: null,
    places: null,
    brands: [],
    user: null,
    loading: false,
  };

  // ---------------------------------------------------------------- Utilidades
  const $ = (sel) => document.querySelector(sel);

  /** Convierte "1,529" / "40,4168" (coma decimal española) en número. */
  function parseNum(v) {
    if (v === null || v === undefined) return NaN;
    const t = String(v).trim();
    if (!t) return NaN;
    return parseFloat(t.replace(',', '.'));
  }

  function norm(s) {
    return (s || '').toString().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  }

  function esc(s) {
    return (s === null || s === undefined ? '' : String(s))
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  const SMALL_WORDS = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'y', 'e', 'a', 'en', 'd', 'l']);
  function titleCase(s) {
    if (!s) return '';
    return s.toLowerCase().replace(/[\p{L}\p{N}ºª'’.]+/gu, (w, idx) =>
      idx > 0 && SMALL_WORDS.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1));
  }

  /** "CORUÑA (A)" -> "A Coruña", "BALEARS (ILLES)" -> "Illes Balears" */
  function prettyProvince(p) {
    if (!p) return '';
    const m = /^(.*?)\s*\(([^)]+)\)\s*$/.exec(p.trim());
    const base = m ? `${m[2]} ${m[1]}` : p;
    return base.split('/').map(x => titleCase(x.trim())).join(' / ');
  }

  function fmtPrice(p, decimals = 3) {
    return Number.isFinite(p) ? p.toFixed(decimals).replace('.', ',') : '–';
  }
  const fmtInt = (n) => n.toLocaleString('es-ES');
  const pad = (n) => String(n).padStart(2, '0');
  const todayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fmtDate = (d) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
  const fmtTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

  /** "24/11/2026 12:17:23" -> Date */
  function parseApiDate(s) {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s || '');
    return m ? new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0)) : null;
  }

  function haversineKm(a, b) {
    const R = 6371, toRad = (x) => x * Math.PI / 180;
    const dLat = toRad(b.lat - a.lat), dLng = toRad(b.lng - a.lng);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  }
  const fmtKm = (km) => km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1).replace('.', ',')} km`;

  function debounce(fn, ms) {
    let t;
    return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
  }

  function quantile(sorted, q) {
    if (!sorted.length) return NaN;
    return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1))))];
  }

  function loadPrefs() {
    try { return JSON.parse(localStorage.getItem(PREFS_KEY)) || {}; } catch { return {}; }
  }
  function savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ fuel: state.fuel.id, colorRef: state.colorRef, radius: state.radiusKm }));
    } catch { /* modo privado */ }
  }

  let toastTimer;
  function toast(msg, ms = 3500) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, ms);
  }

  function showBanner(msg) {
    $('#bannerText').textContent = msg;
    $('#banner').hidden = false;
  }
  const hideBanner = () => { $('#banner').hidden = true; };

  // ---------------------------------------------------------------- IndexedDB
  let dbPromise = null;
  function idbOpen() {
    if (!('indexedDB' in window)) return Promise.reject(new Error('IndexedDB no disponible'));
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error('IndexedDB bloqueada'));
      });
      dbPromise.catch(() => { dbPromise = null; });
    }
    return dbPromise;
  }

  async function idbGet(key) {
    const db = await idbOpen();
    return new Promise((resolve, reject) => {
      const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPut(key, value) {
    const db = await idbOpen();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('Transacción abortada'));
    });
  }

  // ---------------------------------------------------------------- Descarga
  /**
   * Descarga el JSON completo del Ministerio con barra de progreso.
   * Devuelve el registro listo para guardar en IndexedDB.
   */
  async function downloadDataset(onProgress) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(API_URL, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: ctrl.signal,
      });
      if (!res.ok) throw new Error(`El Ministerio respondió HTTP ${res.status}`);

      let text;
      const total = Number(res.headers.get('Content-Length')) || 0;
      if (res.body && res.body.getReader) {
        const reader = res.body.getReader();
        const chunks = [];
        let received = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          received += value.length;
          onProgress && onProgress(received, total);
        }
        text = await new Blob(chunks).text();
      } else {
        text = await res.text();
      }

      const json = JSON.parse(text);
      if (!json || !Array.isArray(json.ListaEESSPrecio) || !json.ListaEESSPrecio.length) {
        throw new Error('Respuesta del Ministerio sin estaciones');
      }
      if (json.ResultadoConsulta && json.ResultadoConsulta !== 'OK') {
        throw new Error(`Resultado de la consulta: ${json.ResultadoConsulta}`);
      }
      const now = new Date();
      return {
        record: {
          fecha: json.Fecha || '',          // fecha oficial de los precios (API)
          downloadedAt: now.toISOString(),  // instante de la descarga
          dayKey: todayKey(now),            // día de la descarga (para la caducidad diaria)
          count: json.ListaEESSPrecio.length,
          bytes: text.length,
          json: text,                       // dataset completo tal y como lo sirve la API
        },
        data: json,
      };
    } catch (err) {
      if (err.name === 'AbortError') throw new Error('Tiempo de espera agotado al descargar los precios');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------------------------------------------------------------- Normalización
  function brandOf(rotulo) {
    const r = norm(rotulo).toUpperCase();
    for (const [name, re] of BRAND_RULES) if (re.test(r)) return name;
    return null;
  }

  function normalizeStations(list) {
    const out = [];
    let invalid = 0;
    for (const r of list) {
      const lat = parseNum(r['Latitud']);
      const lng = parseNum(r['Longitud (WGS84)']);
      // Coordenadas válidas dentro de España (península, Baleares, Canarias, Ceuta y Melilla)
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 27 || lat > 44.5 || lng < -18.8 || lng > 4.8) {
        invalid++;
        continue;
      }
      const prices = {};
      let nPrices = 0;
      for (const k in r) {
        if (k.startsWith('Precio ')) {
          const v = parseNum(r[k]);
          if (v > 0 && v < 30) { prices[k] = v; nPrices++; }
        }
      }
      if (!nPrices) { invalid++; continue; }

      const rotulo = (r['Rótulo'] || '').trim();
      const provRaw = (r['Provincia'] || '').trim();
      const provName = prettyProvince(provRaw);
      const mun = (r['Municipio'] || '').trim();
      const provKey = r['IDProvincia'] || norm(provRaw);
      const s = {
        id: String(r['IDEESS']),
        lat, lng,
        rotulo: rotulo || 'Sin rótulo',
        brandKnown: brandOf(rotulo),
        brand: null,
        dir: titleCase((r['Dirección'] || '').trim()),
        loc: titleCase((r['Localidad'] || '').trim()),
        mun,
        munKey: provKey + '|' + norm(mun),
        provRaw, provName, provKey,
        cp: (r['C.P.'] || '').trim(),
        horario: (r['Horario'] || '').trim(),
        margen: r['Margen'],
        venta: r['Tipo Venta'],
        prices,
      };
      s.search = norm([rotulo, s.brandKnown, s.dir, s.loc, mun, provRaw, provName, s.cp].join(' '));
      out.push(s);
    }
    if (invalid) console.info(`[gasolineras] ${invalid} estaciones descartadas por coordenadas inválidas o sin precios`);
    return out;
  }

  /** Asigna marca a cada estación: marcas conocidas + rótulos frecuentes + "otras". */
  function buildBrands() {
    const freq = new Map();
    for (const s of state.stations) {
      if (s.brandKnown) continue;
      const k = norm(s.rotulo).toUpperCase().replace(/\s+/g, ' ');
      freq.set(k, (freq.get(k) || 0) + 1);
    }
    const counts = new Map();
    for (const s of state.stations) {
      if (s.brandKnown) s.brand = s.brandKnown;
      else {
        const k = norm(s.rotulo).toUpperCase().replace(/\s+/g, ' ');
        const generic = /^(N[ºO°]?\s*[\d.]+|SIN ROTULO|-+|\.+)$/.test(k) || k.length < 2;
        s.brand = !generic && freq.get(k) >= 15 ? titleCase(k) : OTHER_BRAND;
      }
      counts.set(s.brand, (counts.get(s.brand) || 0) + 1);
    }
    state.brands = [...counts.entries()]
      .sort((a, b) => (a[0] === OTHER_BRAND) - (b[0] === OTHER_BRAND) || b[1] - a[1] || a[0].localeCompare(b[0], 'es'));

    const sel = $('#brandSelect');
    const prev = state.brand;
    sel.innerHTML = '<option value="">Todas las marcas</option>' +
      state.brands.map(([b, n]) => `<option value="${esc(b)}">${esc(b)} (${fmtInt(n)})</option>`).join('');
    if (prev && counts.has(prev)) sel.value = prev; else { sel.value = ''; state.brand = ''; }
  }

  function buildPlaceIndex() {
    const provs = new Map(), muns = new Map(), cps = new Map();
    for (const s of state.stations) {
      let p = provs.get(s.provKey);
      if (!p) provs.set(s.provKey, p = { type: 'prov', key: s.provKey, label: s.provName, n: 0, nk: norm(s.provName + ' ' + s.provRaw) });
      p.n++;
      let m = muns.get(s.munKey);
      if (!m) muns.set(s.munKey, m = { type: 'mun', key: s.munKey, label: s.mun, sub: s.provName, n: 0, nk: norm(s.mun) });
      m.n++;
      if (s.cp) {
        let c = cps.get(s.cp);
        if (!c) cps.set(s.cp, c = { type: 'cp', key: s.cp, label: s.cp, sub: s.loc, n: 0, nk: s.cp });
        c.n++;
      }
    }
    state.places = { provs: [...provs.values()], muns: [...muns.values()], cps: [...cps.values()] };
  }

  // ---------------------------------------------------------------- Mapa
  let map, cluster, legend, userLayer, locateBtn;

  function initMap() {
    map = L.map('map', {
      center: SPAIN_CENTER,
      zoom: SPAIN_ZOOM,
      minZoom: 4,
      zoomControl: true,
      preferCanvas: false,
      worldCopyJump: false,
    });

    // Capas base que no requieren API key ni se bloquean al abrir index.html
    // directamente en Chrome (file://) o sin cabecera Referer.
    const ignBase = L.tileLayer(
      'https://www.ign.es/wmts/ign-base?layer=IGNBaseTodo&style=default&tilematrixset=GoogleMapsCompatible&Service=WMTS&Request=GetTile&Version=1.0.0&Format=image%2Fjpeg&TileMatrix={z}&TileCol={x}&TileRow={y}',
      {
        maxZoom: 20,
        attribution: '&copy; <a href="https://www.ign.es/" target="_blank" rel="noopener">IGN España</a>',
      }
    ).addTo(map);
    const esriStreet = L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}',
      {
        maxZoom: 19,
        attribution: 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap',
      }
    );
    const esriGray = L.layerGroup([
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 16,
        attribution: 'Tiles &copy; Esri &mdash; Esri, HERE, Garmin, &copy; OpenStreetMap',
      }),
      L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}', {
        maxZoom: 16,
      }),
    ]);
    L.control.layers({ 'IGN España': ignBase, 'Esri Callejero': esriStreet, 'Esri Gris claro': esriGray }, null, { position: 'topright' }).addTo(map);
    L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);

    // Botón de geolocalización en el propio mapa
    const Locate = L.Control.extend({
      options: { position: 'topleft' },
      onAdd() {
        const wrap = L.DomUtil.create('div', 'leaflet-bar');
        const btn = L.DomUtil.create('a', 'map-btn', wrap);
        btn.href = '#';
        btn.title = 'Gasolineras cerca de mí';
        btn.setAttribute('role', 'button');
        btn.setAttribute('aria-label', 'Gasolineras cerca de mí');
        btn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><circle cx="12" cy="12" r="3.5" fill="currentColor"/><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 1v3M12 20v3M1 12h3M20 12h3" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
        L.DomEvent.disableClickPropagation(wrap);
        L.DomEvent.on(btn, 'click', (e) => { L.DomEvent.preventDefault(e); locateUser(); });
        locateBtn = btn;
        return wrap;
      },
    });
    new Locate().addTo(map);

    // Leyenda
    const Legend = L.Control.extend({
      options: { position: 'bottomright' },
      onAdd() {
        const d = L.DomUtil.create('div', 'legend');
        L.DomEvent.disableClickPropagation(d);
        this._div = d;
        return d;
      },
      update(html) { if (this._div) this._div.innerHTML = html; },
    });
    legend = new Legend().addTo(map);

    cluster = L.markerClusterGroup({
      chunkedLoading: true,
      chunkInterval: 120,
      chunkDelay: 16,
      chunkProgress: onChunkProgress,
      maxClusterRadius: (z) => (z <= 7 ? 70 : z <= 10 ? 60 : 45),
      disableClusteringAtZoom: 14,
      spiderfyOnMaxZoom: true,
      showCoverageOnHover: false,
      removeOutsideVisibleBounds: true,
      iconCreateFunction: clusterIcon,
    });
    map.addLayer(cluster);

    userLayer = L.layerGroup().addTo(map);

    const updateLabels = () => map.getContainer().classList.toggle('show-labels', map.getZoom() >= LABEL_ZOOM);
    map.on('zoomend', updateLabels);
    updateLabels();
    map.on('moveend', debounce(updateList, 120));
    map.on('click', closeSuggestions);
  }

  const CLASS_NAMES = ['cheap', 'mid', 'exp'];

  function clusterIcon(c) {
    const ms = c.getAllChildMarkers();
    let min = Infinity, sum = 0;
    for (const m of ms) {
      if (m._price < min) min = m._price;
      sum += m._cls;
    }
    const avgCls = sum / ms.length;
    const cls = avgCls < 0.75 ? 'cheap' : avgCls <= 1.25 ? 'mid' : 'exp';
    const n = c.getChildCount();
    const size = n < 10 ? 38 : n < 100 ? 44 : n < 1000 ? 52 : 60;
    return L.divIcon({
      className: 'cl-icon',
      iconSize: [size, size],
      html: `<div class="cl ${cls}" title="${n} gasolineras · desde ${fmtPrice(min)} ${state.fuel.unit}"><b>${fmtInt(n)}</b><small>${fmtPrice(min)}</small></div>`,
    });
  }

  // Cola de renderizado: evita solapar cargas troceadas de MarkerCluster
  let renderBusy = false, pendingRender = null, pendingFocus = null;
  function renderMarkers(markers) {
    if (renderBusy) { pendingRender = markers; return; }
    renderBusy = true;
    cluster.clearLayers();
    if (!markers.length) { finishRender(); return; }
    cluster.addLayers(markers);
  }
  function onChunkProgress(done, total) {
    const bar = $('#markerProgress');
    if (done < total) {
      bar.hidden = false;
      bar.firstElementChild.style.width = `${Math.round((done / total) * 100)}%`;
    } else {
      bar.hidden = true;
      finishRender();
    }
  }
  function finishRender() {
    renderBusy = false;
    setTimeout(() => {
      if (pendingRender) {
        const m = pendingRender;
        pendingRender = null;
        renderMarkers(m);
      } else if (pendingFocus) {
        const s = pendingFocus;
        pendingFocus = null;
        focusStation(s);
      }
    }, 0);
  }

  function refClass(s, p) {
    const st = state.stats;
    let ref = st.nat;
    if (state.colorRef === 'prov') {
      const pr = st.byProv.get(s.provKey);
      if (pr && pr.n >= 5) ref = pr;
    }
    return p <= ref.p33 ? 0 : p <= ref.p66 ? 1 : 2;
  }

  function computeStats() {
    const key = state.fuel.key;
    const all = [];
    const byProvArr = new Map();
    for (const s of state.stations) {
      const p = s.prices[key];
      if (!(p > 0)) continue;
      all.push(p);
      let a = byProvArr.get(s.provKey);
      if (!a) byProvArr.set(s.provKey, a = []);
      a.push(p);
    }
    const summarize = (arr) => {
      arr.sort((a, b) => a - b);
      const sum = arr.reduce((acc, v) => acc + v, 0);
      return { n: arr.length, avg: arr.length ? sum / arr.length : NaN, min: arr[0], max: arr[arr.length - 1], p33: quantile(arr, 1 / 3), p66: quantile(arr, 2 / 3) };
    };
    const byProv = new Map();
    for (const [k, a] of byProvArr) byProv.set(k, summarize(a));
    state.stats = { nat: summarize(all), byProv };
  }

  /** (Re)crea los marcadores para el carburante seleccionado — sin volver a descargar nada. */
  function rebuildMarkers() {
    computeStats();
    const key = state.fuel.key;
    const unit = state.fuel.unit;
    state.markers = new Map();
    for (const s of state.stations) {
      const p = s.prices[key];
      if (!(p > 0)) continue;
      const cls = refClass(s, p);
      const icon = L.divIcon({
        className: 'st-icon',
        iconSize: null,
        popupAnchor: [0, -24],
        html: `<div class="pin ${CLASS_NAMES[cls]}"><span class="dot"></span><span class="lbl">${fmtPrice(p)} €</span></div>`,
      });
      const m = L.marker([s.lat, s.lng], { icon, title: `${s.rotulo} · ${fmtPrice(p)} ${unit}`, riseOnHover: true });
      m._st = s;
      m._price = p;
      m._cls = cls;
      m.bindPopup(() => popupHtml(s), { maxWidth: 330, minWidth: 250, autoPanPadding: [30, 30] });
      state.markers.set(s.id, m);
    }
    applyFilters();
    updateLegend();
    updateNationalStats();
    $('#listFuel').textContent = `${state.fuel.label} ${state.fuel.sub}`;
  }

  /** Aplica marca + búsqueda sobre los marcadores ya creados. */
  function applyFilters({ fit = false } = {}) {
    const key = state.fuel.key;
    const vis = [];
    const markers = [];
    for (const s of state.stations) {
      if (!(s.prices[key] > 0)) continue;
      if (state.brand && s.brand !== state.brand) continue;
      if (state.filter && !state.filter.test(s)) continue;
      vis.push(s);
      markers.push(state.markers.get(s.id));
    }
    state.visible = vis;
    renderMarkers(markers);
    if (fit && vis.length) {
      const b = L.latLngBounds(vis.map(s => [s.lat, s.lng]));
      map.fitBounds(b, { padding: [40, 40], maxZoom: 14 });
    } else {
      updateList();
    }
    if (fit && !vis.length) toast(`No hay gasolineras con ${state.fuel.label} ${state.fuel.sub} que coincidan con el filtro`);
  }

  function updateLegend() {
    const st = state.stats.nat;
    const u = state.fuel.unit;
    let rows;
    if (state.colorRef === 'nat' && st.n) {
      rows = `
        <div class="legend-row"><span class="legend-sw" style="background:var(--cheap)"></span>≤ ${fmtPrice(st.p33)} ${u}</div>
        <div class="legend-row"><span class="legend-sw" style="background:var(--mid)"></span>${fmtPrice(st.p33)} – ${fmtPrice(st.p66)}</div>
        <div class="legend-row"><span class="legend-sw" style="background:var(--exp)"></span>&gt; ${fmtPrice(st.p66)} ${u}</div>
        <div class="legend-sub">Tercios de precio en España</div>`;
    } else {
      rows = `
        <div class="legend-row"><span class="legend-sw" style="background:var(--cheap)"></span>Más baratas</div>
        <div class="legend-row"><span class="legend-sw" style="background:var(--mid)"></span>Precio medio</div>
        <div class="legend-row"><span class="legend-sw" style="background:var(--exp)"></span>Más caras</div>
        <div class="legend-sub">Relativo a su provincia</div>`;
    }
    legend.update(`<div class="legend-title">${esc(state.fuel.label)} ${esc(state.fuel.sub)}</div>${rows}`);
  }

  function updateNationalStats() {
    const st = state.stats.nat;
    const u = state.fuel.unit;
    $('#statAvg').textContent = st.n ? `${fmtPrice(st.avg)} ${u}` : '–';
    $('#statRange').textContent = st.n ? `${fmtPrice(st.min)} / ${fmtPrice(st.max)}` : '–';
  }

  /** Top 10 más baratas dentro del área visible del mapa. */
  function updateList() {
    if (!map || !state.stats) return;
    const key = state.fuel.key;
    const b = map.getBounds();
    const s0 = b.getSouth(), n0 = b.getNorth(), w0 = b.getWest(), e0 = b.getEast();
    const inView = [];
    let sum = 0;
    for (const s of state.visible) {
      if (s.lat >= s0 && s.lat <= n0 && s.lng >= w0 && s.lng <= e0) {
        inView.push(s);
        sum += s.prices[key];
      }
    }
    $('#statArea').textContent = inView.length
      ? `${fmtInt(inView.length)} · ${fmtPrice(sum / inView.length)}`
      : '0';
    $('#statArea').title = inView.length ? `${inView.length} gasolineras visibles, precio medio ${fmtPrice(sum / inView.length)} ${state.fuel.unit}` : '';

    inView.sort((a, c) => a.prices[key] - c.prices[key] || a.rotulo.localeCompare(c.rotulo));
    const top = inView.slice(0, 10);
    const ol = $('#topList');
    if (!top.length) {
      ol.innerHTML = `<li class="empty">No hay gasolineras con ${esc(state.fuel.label)} ${esc(state.fuel.sub)} en esta zona${state.filter || state.brand ? ' con los filtros actuales' : ''}. Mueve o aleja el mapa.</li>`;
      return;
    }
    ol.innerHTML = top.map((s, i) => {
      const p = s.prices[key];
      const m = state.markers.get(s.id);
      const cls = CLASS_NAMES[m ? m._cls : 1];
      const dist = state.user ? ` · ${fmtKm(haversineKm(state.user, s))}` : '';
      return `<li><button class="item" type="button" data-id="${esc(s.id)}">
          <span class="rank">${i + 1}</span>
          <span class="info"><b>${esc(s.rotulo)}</b><span>${esc(s.dir)} · ${esc(s.loc)}${dist}</span></span>
          <span class="price ${cls}">${fmtPrice(p)}<small>${state.fuel.unit}</small></span>
        </button></li>`;
    }).join('');
  }

  function popupHtml(s) {
    const key = state.fuel.key;
    const p = s.prices[key];
    const m = state.markers.get(s.id);
    const cls = CLASS_NAMES[m ? m._cls : 1];
    const keys = Object.keys(s.prices).sort((a, b) => {
      const ia = FUEL_ORDER.indexOf(a), ib = FUEL_ORDER.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });
    const rows = keys.map(k => {
      const label = FUEL_LABELS[k] || k.replace(/^Precio /, '');
      const unit = KG_RE.test(k) ? '€/kg' : '€/l';
      return `<tr class="${k === key ? 'sel' : ''}"><th>${esc(label)}</th><td>${fmtPrice(s.prices[k])} <span class="unit">${unit}</span></td></tr>`;
    }).join('');
    const hours = s.horario
      ? s.horario.split(';').map(h => `<span>${esc(h.trim())}</span>`).join('')
      : '<span>No indicado</span>';
    const dist = state.user ? `<div class="pop-dist">📍 A ${fmtKm(haversineKm(state.user, s))} de tu ubicación</div>` : '';
    const margen = s.margen === 'D' ? 'Margen derecho' : s.margen === 'I' ? 'Margen izquierdo' : '';
    const venta = s.venta === 'R' ? 'Venta restringida' : 'Venta al público';
    const gmaps = `https://www.google.com/maps/dir/?api=1&destination=${s.lat.toFixed(6)},${s.lng.toFixed(6)}`;
    const brandLine = s.brand && s.brand !== OTHER_BRAND && norm(s.brand) !== norm(s.rotulo) ? s.brand : '';
    return `<div class="pop">
      <div class="pop-head">
        <div>
          <p class="pop-title">${esc(s.rotulo)}</p>
          ${brandLine ? `<span class="pop-brand">${esc(brandLine)}</span>` : ''}
        </div>
        ${p > 0 ? `<div class="pop-price c-${cls}">${fmtPrice(p)}<small>${state.fuel.unit} · ${esc(state.fuel.label)}</small></div>` : ''}
      </div>
      ${dist}
      <div class="pop-addr">${esc(s.dir)}<br>${esc(s.cp)} ${esc(s.loc)}${s.loc && norm(s.loc) !== norm(s.mun) ? ` (${esc(s.mun)})` : ''} · ${esc(s.provName)}</div>
      <div class="pop-hours"><span aria-hidden="true">🕒</span><div>${hours}</div></div>
      <table aria-label="Precios de la estación">${rows}</table>
      <div class="pop-actions">
        <span class="pop-meta">${[margen, venta].filter(Boolean).join(' · ')}</span>
        <a class="btn btn-primary btn-sm" href="${gmaps}" target="_blank" rel="noopener">Cómo llegar ↗</a>
      </div>
    </div>`;
  }

  /** Vuela hasta una estación y abre su ficha. */
  function focusStation(s) {
    const m = state.markers.get(s.id);
    if (!m) return;
    if (renderBusy) { pendingFocus = s; return; }
    if (!cluster.hasLayer(m)) {
      toast('Esa estación no está visible con los filtros actuales');
      return;
    }
    const target = L.latLng(s.lat, s.lng);
    const open = () => cluster.zoomToShowLayer(m, () => m.openPopup());
    const zoom = Math.max(map.getZoom(), 16);
    if (map.getZoom() >= 16 && map.getBounds().pad(-0.15).contains(target)) {
      open();
    } else {
      map.once('moveend', () => setTimeout(open, 50));
      map.flyTo(target, zoom, { duration: 0.9 });
    }
  }

  // ---------------------------------------------------------------- Geolocalización
  function locateUser() {
    if (!('geolocation' in navigator)) {
      toast('Tu navegador no permite la geolocalización');
      return;
    }
    const btn = $('#btnNear');
    btn.disabled = true;
    btn.querySelector('span').textContent = 'Buscando tu ubicación…';
    navigator.geolocation.getCurrentPosition((pos) => {
      btn.disabled = false;
      btn.querySelector('span').textContent = 'Gasolineras cerca de mí';
      showUserArea(pos.coords.latitude, pos.coords.longitude, pos.coords.accuracy);
    }, (err) => {
      btn.disabled = false;
      btn.querySelector('span').textContent = 'Gasolineras cerca de mí';
      const msg = err.code === 1 ? 'Permiso de ubicación denegado. Actívalo en el navegador para usar esta función.'
        : err.code === 3 ? 'No se pudo obtener tu ubicación a tiempo. Inténtalo de nuevo.'
          : 'No se pudo obtener tu ubicación.';
      toast(msg, 5000);
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 });
  }

  function showUserArea(lat, lng, accuracy) {
    state.user = { lat, lng };
    userLayer.clearLayers();
    const radius = state.radiusKm * 1000;
    const circle = L.circle([lat, lng], {
      radius, color: '#2563eb', weight: 2, fillColor: '#3b82f6', fillOpacity: 0.06, dashArray: '6 6', interactive: false,
    }).addTo(userLayer);
    L.marker([lat, lng], {
      icon: L.divIcon({ className: '', html: '<div class="user-dot"></div>', iconSize: [18, 18] }),
      zIndexOffset: 10000,
      keyboard: false,
      title: 'Tu ubicación',
    }).addTo(userLayer).bindTooltip(accuracy ? `Tu ubicación (±${Math.round(accuracy)} m)` : 'Tu ubicación');
    map.fitBounds(circle.getBounds(), { padding: [20, 20] });
    if (locateBtn) locateBtn.classList.add('active');

    const key = state.fuel.key;
    const near = state.visible.filter(s => haversineKm(state.user, s) <= state.radiusKm);
    if (near.length) {
      near.sort((a, b) => a.prices[key] - b.prices[key]);
      const best = near[0];
      toast(`${near.length} gasolineras a menos de ${state.radiusKm} km. La más barata: ${best.rotulo} (${fmtPrice(best.prices[key])} ${state.fuel.unit}, a ${fmtKm(haversineKm(state.user, best))})`, 6000);
    } else {
      toast(`No hay gasolineras con ${state.fuel.label} ${state.fuel.sub} a menos de ${state.radiusKm} km`, 5000);
    }
  }

  // ---------------------------------------------------------------- Búsqueda
  let sgItems = [], sgActive = -1;

  function buildSuggestions(qRaw) {
    const q = norm(qRaw);
    if (q.length < 2 || !state.places) return [];
    const rank = (arr, max) => arr
      .filter(x => x.nk.includes(q))
      .sort((a, b) => (b.nk.startsWith(q) - a.nk.startsWith(q)) || b.n - a.n)
      .slice(0, max);
    const out = [];
    if (/^\d+$/.test(q)) {
      out.push(...state.places.cps.filter(c => c.key.startsWith(q)).sort((a, b) => a.key.localeCompare(b.key)).slice(0, 6));
    } else {
      out.push(...rank(state.places.provs, 3));
      out.push(...rank(state.places.muns, 6));
    }
    // Estaciones (por nombre, dirección…) con el carburante y marca actuales
    const tokens = q.split(/\s+/).filter(Boolean);
    const key = state.fuel.key;
    const st = [];
    for (const s of state.stations) {
      if (!(s.prices[key] > 0)) continue;
      if (state.brand && s.brand !== state.brand) continue;
      if (tokens.every(t => s.search.includes(t))) {
        st.push(s);
        if (st.length >= 200) break;
      }
    }
    const rotMatch = (s) => norm(s.rotulo).includes(q) ? 0 : 1;
    st.sort((a, b) => rotMatch(a) - rotMatch(b) || a.prices[key] - b.prices[key]);
    out.push(...st.slice(0, 5).map(s => ({ type: 'station', key: s.id, label: s.rotulo, sub: `${s.dir}, ${s.loc}`, s })));
    return out;
  }

  const TYPE_LABEL = { prov: 'Provincia', mun: 'Municipio', cp: 'C.P.', station: 'Estación', text: 'Texto' };

  function renderSuggestions(items, q) {
    const ul = $('#suggestions');
    sgItems = items;
    sgActive = -1;
    if (!q || norm(q).length < 2) { closeSuggestions(); return; }
    const all = [...items, { type: 'text', label: `Buscar «${q}» en todas las estaciones`, q }];
    sgItems = all;
    ul.innerHTML = all.map((it, i) => {
      const n = it.type === 'station'
        ? `<span class="sg-n">${fmtPrice(it.s.prices[state.fuel.key])} €</span>`
        : it.n ? `<span class="sg-n">${fmtInt(it.n)}</span>` : '';
      return `<li role="option" id="sg-${i}" data-i="${i}"><span class="sg-type">${TYPE_LABEL[it.type]}</span>
        <span class="sg-main">${esc(it.label)}${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</span>${n}</li>`;
    }).join('');
    ul.hidden = false;
    $('#searchInput').setAttribute('aria-expanded', 'true');
  }

  function closeSuggestions() {
    $('#suggestions').hidden = true;
    $('#searchInput').setAttribute('aria-expanded', 'false');
    sgActive = -1;
  }

  function setActiveSuggestion(i) {
    const lis = $('#suggestions').querySelectorAll('li[data-i]');
    if (!lis.length) return;
    sgActive = (i + lis.length) % lis.length;
    lis.forEach((li, k) => li.classList.toggle('active', k === sgActive));
    lis[sgActive].scrollIntoView({ block: 'nearest' });
    $('#searchInput').setAttribute('aria-activedescendant', `sg-${sgActive}`);
  }

  function chooseSuggestion(it) {
    closeSuggestions();
    const input = $('#searchInput');
    if (it.type === 'station') {
      input.value = it.label;
      if (state.filter) { setFilter(null); }
      focusStation(it.s);
      return;
    }
    if (it.type === 'prov') {
      input.value = it.label;
      setFilter({ label: `Provincia: ${it.label}`, test: (s) => s.provKey === it.key });
    } else if (it.type === 'mun') {
      input.value = it.label;
      setFilter({ label: `Municipio: ${it.label} (${it.sub})`, test: (s) => s.munKey === it.key });
    } else if (it.type === 'cp') {
      input.value = it.label;
      setFilter({ label: `Código postal: ${it.label}`, test: (s) => s.cp === it.key });
    } else {
      applyTextFilter(it.q);
    }
  }

  function applyTextFilter(q) {
    const tokens = norm(q).split(/\s+/).filter(Boolean);
    if (!tokens.length) { setFilter(null); return; }
    setFilter({ label: `Texto: «${q.trim()}»`, test: (s) => tokens.every(t => s.search.includes(t)) });
  }

  function setFilter(f) {
    state.filter = f;
    const box = $('#activeFilter');
    if (f) {
      box.innerHTML = `<span>🔎 ${esc(f.label)}</span><button type="button" title="Quitar filtro">Quitar ✕</button>`;
      box.hidden = false;
      applyFilters({ fit: true });
    } else {
      box.hidden = true;
      box.innerHTML = '';
      applyFilters();
    }
    $('#searchClear').hidden = !($('#searchInput').value || f);
  }

  // ---------------------------------------------------------------- UI
  function buildFuelChips() {
    const box = $('#fuelChips');
    box.innerHTML = FUELS.map(f => `
      <label class="chip">
        <input type="radio" name="fuel" value="${f.id}" ${f.id === state.fuel.id ? 'checked' : ''}>
        <span>${esc(f.label)}<small>${esc(f.sub)}</small></span>
      </label>`).join('');
    box.addEventListener('change', (e) => {
      const f = FUELS.find(x => x.id === e.target.value);
      if (!f || f === state.fuel) return;
      state.fuel = f;
      savePrefs();
      if (state.stations.length) {
        map.closePopup();
        rebuildMarkers();
      }
    });
  }

  function bindUI() {
    buildFuelChips();

    $('#btnRefresh').addEventListener('click', () => refreshFromNetwork({ manual: true }));
    $('#bannerClose').addEventListener('click', hideBanner);
    $('#loaderRetry').addEventListener('click', () => init());

    // Marca
    $('#brandSelect').addEventListener('change', (e) => {
      state.brand = e.target.value;
      map.closePopup();
      applyFilters();
    });

    // Radio cerca de mí
    const rs = $('#radiusSelect');
    rs.value = String(state.radiusKm);
    rs.addEventListener('change', () => {
      state.radiusKm = Number(rs.value);
      savePrefs();
      if (state.user) showUserArea(state.user.lat, state.user.lng);
    });
    $('#btnNear').addEventListener('click', locateUser);

    // Referencia de color
    document.querySelectorAll('input[name="colorRef"]').forEach(r => {
      r.checked = r.value === state.colorRef;
      r.addEventListener('change', () => {
        state.colorRef = r.value;
        savePrefs();
        if (state.stations.length) rebuildMarkers();
      });
    });

    // Buscador
    const input = $('#searchInput');
    const onType = debounce(() => renderSuggestions(buildSuggestions(input.value), input.value.trim()), 150);
    input.addEventListener('input', () => {
      $('#searchClear').hidden = !(input.value || state.filter);
      onType();
    });
    input.addEventListener('focus', () => { if (input.value.trim().length >= 2) onType(); });
    input.addEventListener('keydown', (e) => {
      const open = !$('#suggestions').hidden;
      if (e.key === 'ArrowDown') { e.preventDefault(); if (!open) onType(); else setActiveSuggestion(sgActive + 1); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); if (open) setActiveSuggestion(sgActive - 1); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        if (open && sgActive >= 0 && sgItems[sgActive]) chooseSuggestion(sgItems[sgActive]);
        else {
          closeSuggestions();
          const v = input.value.trim();
          if (!v) { setFilter(null); return; }
          // Si la búsqueda coincide exactamente con un lugar, úsalo; si no, filtro por texto
          const items = buildSuggestions(v);
          const exact = items.find(it => it.type !== 'station' && norm(it.label) === norm(v));
          if (exact) chooseSuggestion(exact); else applyTextFilter(v);
        }
      } else if (e.key === 'Escape') { closeSuggestions(); }
    });
    $('#suggestions').addEventListener('mousedown', (e) => {
      const li = e.target.closest('li[data-i]');
      if (!li) return;
      e.preventDefault();
      chooseSuggestion(sgItems[Number(li.dataset.i)]);
    });
    input.addEventListener('blur', () => setTimeout(closeSuggestions, 150));
    $('#searchClear').addEventListener('click', () => {
      input.value = '';
      closeSuggestions();
      setFilter(null);
      input.focus();
    });
    $('#activeFilter').addEventListener('click', (e) => {
      if (e.target.closest('button')) {
        input.value = '';
        setFilter(null);
      }
    });

    // Lista top 10
    $('#topList').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-id]');
      if (!btn) return;
      const m = state.markers.get(btn.dataset.id);
      if (m) focusStation(m._st);
    });

    // Panel plegable (móvil)
    const app = $('#app');
    const toggle = () => {
      const collapsed = app.classList.toggle('panel-collapsed');
      $('#panelToggle').setAttribute('aria-expanded', String(!collapsed));
      setTimeout(() => map.invalidateSize(), 260);
    };
    $('#panelToggle').addEventListener('click', (e) => { e.stopPropagation(); toggle(); });
    $('.panel-head').addEventListener('click', () => {
      if (window.matchMedia('(max-width: 820px)').matches) toggle();
    });
    window.addEventListener('resize', debounce(() => map.invalidateSize(), 200));

    window.addEventListener('online', () => {
      if (state.source === 'offline') refreshFromNetwork({ manual: false });
    });
  }

  // ---------------------------------------------------------------- Estado de datos / loader
  function showLoader(text, sub) {
    const l = $('#loader');
    l.hidden = false;
    l.classList.remove('error');
    $('#loaderText').textContent = text;
    if (sub !== undefined) $('#loaderSub').textContent = sub;
    $('#loaderRetry').hidden = true;
    $('#loaderBar').style.width = '0%';
  }
  const hideLoader = () => { $('#loader').hidden = true; };

  function setLoaderProgress(received, total) {
    const t = total || APPROX_SIZE;
    const pct = Math.min(99, Math.round((received / t) * 100));
    $('#loaderBar').style.width = `${pct}%`;
    $('#loaderSub').textContent = `Descargando precios… ${(received / 1e6).toFixed(1).replace('.', ',')} MB${total ? ` de ${(total / 1e6).toFixed(1).replace('.', ',')} MB` : ''}`;
  }

  function setRefreshBusy(busy) {
    const b = $('#btnRefresh');
    b.disabled = busy;
    b.classList.toggle('loading', busy);
    b.querySelector('span').textContent = busy ? 'Actualizando…' : 'Actualizar precios';
  }

  function renderStatus() {
    const r = state.record;
    if (!r) return;
    const d = parseApiDate(r.fecha);
    $('#dataDate').textContent = d ? `${fmtDate(d)} · ${fmtTime(d)} h` : (r.fecha || 'Fecha desconocida');
    const dl = new Date(r.downloadedAt);
    const when = todayKey(dl) === todayKey() ? `hoy a las ${fmtTime(dl)}` : `el ${fmtDate(dl)} a las ${fmtTime(dl)}`;
    const n = fmtInt(state.stations.length);
    const sub = $('#dataSub');
    sub.classList.toggle('warn', state.source === 'offline' || state.source === 'stale');
    sub.textContent = {
      network: `Descargados ${when} del Ministerio · ${n} estaciones`,
      cache: `Desde la caché local (descargados ${when}) · ${n} estaciones`,
      stale: `Datos guardados ${when} · buscando precios nuevos…`,
      offline: `Sin conexión: últimos datos guardados (${when})`,
    }[state.source] || '';
    document.title = `Gasolineras España · Precios ${d ? fmtDate(d) : ''}`;
  }

  /** Carga un dataset (de red o caché) en la aplicación. */
  function useDataset(record, data, source) {
    const json = data || JSON.parse(record.json);
    state.record = record;
    state.source = source;
    state.stations = normalizeStations(json.ListaEESSPrecio);
    buildBrands();
    buildPlaceIndex();
    // Los filtros de lugar/texto activos siguen siendo válidos sobre las nuevas estaciones
    rebuildMarkers();
    renderStatus();
    hideLoader();
  }

  async function saveRecord(record) {
    try {
      await idbPut(CACHE_KEY, record);
      return true;
    } catch (err) {
      console.warn('[gasolineras] No se pudo guardar en IndexedDB:', err);
      return false;
    }
  }

  async function refreshFromNetwork({ manual }) {
    if (state.loading) return;
    state.loading = true;
    setRefreshBusy(true);
    const hasData = state.stations.length > 0;
    if (!hasData) showLoader('Descargando precios del Ministerio…');
    try {
      const { record, data } = await downloadDataset(hasData ? null : setLoaderProgress);
      if (!hasData) { $('#loaderText').textContent = 'Procesando estaciones…'; $('#loaderBar').style.width = '100%'; }
      await new Promise(r => setTimeout(r, 30)); // deja pintar la UI
      useDataset(record, data, 'network');
      hideBanner();
      const saved = await saveRecord(record);
      if (manual) toast(saved ? 'Precios actualizados y guardados en este dispositivo' : 'Precios actualizados (no se pudieron guardar en caché)');
    } catch (err) {
      console.error('[gasolineras] Error descargando precios:', err);
      if (hasData) {
        if (state.source !== 'network' && state.source !== 'cache') state.source = 'offline';
        renderStatus();
        const d = parseApiDate(state.record.fecha);
        showBanner(`${navigator.onLine ? 'No se pudo contactar con el Ministerio' : 'Sin conexión'}. Mostrando los últimos precios guardados${d ? ` (${fmtDate(d)} ${fmtTime(d)})` : ''}.`);
        if (manual) toast('No se pudieron actualizar los precios. Inténtalo más tarde.');
      } else {
        const l = $('#loader');
        l.classList.add('error');
        $('#loaderText').textContent = 'No se pudieron descargar los precios';
        $('#loaderSub').textContent = `${err.message || err}. Comprueba tu conexión e inténtalo de nuevo.`;
        $('#loaderRetry').hidden = false;
        $('#dataDate').textContent = 'Sin datos';
        $('#dataSub').textContent = 'No hay precios guardados en este dispositivo';
      }
    } finally {
      state.loading = false;
      setRefreshBusy(false);
    }
  }

  // ---------------------------------------------------------------- Arranque
  let mapReady = false;
  async function init() {
    if (!window.L || !L.markerClusterGroup) {
      showLoader('No se pudieron cargar las librerías del mapa', 'Comprueba tu conexión (Leaflet se carga desde CDN) y recarga la página.');
      $('#loader').classList.add('error');
      return;
    }
    if (!mapReady) { initMap(); bindUI(); mapReady = true; }

    showLoader('Comprobando precios guardados…', 'Buscando datos en este dispositivo (IndexedDB)');
    let cached = null;
    try {
      cached = await idbGet(CACHE_KEY);
    } catch (err) {
      console.warn('[gasolineras] IndexedDB no disponible:', err);
    }

    if (cached && cached.json) {
      const fresh = cached.dayKey === todayKey();
      try {
        useDataset(cached, null, fresh ? 'cache' : 'stale');
      } catch (err) {
        console.warn('[gasolineras] Caché corrupta, se descarta:', err);
        cached = null;
        state.stations = [];
      }
      if (cached && fresh) return; // datos de hoy: no hace falta descargar
    }
    // Sin datos o datos de un día anterior: descarga automática
    await refreshFromNetwork({ manual: false });
  }

  // Exposición mínima para depuración / verificación
  window.gasApp = {
    state,
    get map() { return map; },
    get cluster() { return cluster; },
    parseNum,
    idbGet: () => idbGet(CACHE_KEY),
    refresh: () => refreshFromNetwork({ manual: true }),
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
