const STORE_KEY = 'ghost-activity-field-state-v1';
const DB_NAME = 'ghost-activity-evidence-v1';
const DB_STORE = 'assets';

const navItems = [
  { id: 'home', label: 'Leitstand', icon: '⌂', group: 'FIELD TERMINAL' },
  { id: 'scanner', label: 'Ghost Scanner', icon: '◎' },
  { id: 'rempod', label: 'REM Pod', icon: '◉' },
  { id: 'tracking', label: 'Spider Vision', icon: '⌖' },
  { id: 'faces', label: 'Face Scan', icon: '◉' },
  { id: 'evp', label: 'EVP Recorder', icon: '◖' },
  { id: 'spirit', label: 'Spirit Box', icon: '〰' },
  { id: 'alice', label: 'Alice Box', icon: '⌁' },
  { id: 'sound', label: 'Sound Detector', icon: '≋' },
  { id: 'history', label: 'Need to Know', icon: '▤', group: 'ARCHIV' },
  { id: 'settings', label: 'Einstellungen', icon: '⚙' }
];

const defaultState = {
  page: 'home',
  currentId: null,
  openInvestigationId: null,
  investigations: [],
  recordings: [],
  savedFaces: [],
  aliceWordLog: [],
  remPodLog: [],
  temperatureC: null,
  settings: { ambience: true, effects: true }
};

function readState() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    return saved ? { ...defaultState, ...saved, settings: { ...defaultState.settings, ...saved.settings } } : { ...defaultState };
  } catch { return { ...defaultState }; }
}

const state = readState();
const root = document.querySelector('#app');
const toastEl = document.querySelector('#toast');
const nowId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);
const dateLabel = value => new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value));
const clockLabel = value => new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(value);
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const session = () => state.investigations.find(item => item.id === state.currentId) || null;

let cameraStream = null;
let microphoneStream = null;
let microphoneSource = null;
let audioContext = null;
let analyser = null;
let soundMonitoring = false;
let recorder = null;
let recordingStarted = 0;
let recordingTimer = null;
let recordingChunks = [];
let soundFrame = null;
let audioFrame = null;
let spirit = null;
let spiritTimer = null;
let spiritFrequency = 0;
let aliceQuestion = '';
let aliceScanning = false;
let aliceAnswerTimer = null;
let ambientAudio = null;
let remPodQuestion = '';
let remPodLevel = 0;
let remPodStatus = 'BEREIT · FRAGE STELLEN';
let remPodInterval = null;
let remPodTimer = null;
let remPodCue = null;
let remPodCueTimer = null;
let toastTimer = null;
let activityValue = 24;
let emfValue = 0.16;
let lastPeakLog = 0;
let motionValue = null;
let motionPermission = 'not-asked';
let installedPrompt = null;
let randomGhostSpawnAt = Date.now() + 1800;
let randomGhostHideAt = 0;
let faceDetector = null;
let faceDetectorPromise = null;
let faceScanActive = false;
let faceConsentGranted = false;
let faceLoopHandle = null;
let faceLastFrameAt = 0;
let faceDetections = [];

function persist() {
  localStorage.setItem(STORE_KEY, JSON.stringify({
    currentId: state.currentId,
    openInvestigationId: state.openInvestigationId,
    investigations: state.investigations,
    recordings: state.recordings,
    savedFaces: state.savedFaces,
    aliceWordLog: state.aliceWordLog || [],
    remPodLog: state.remPodLog || [],
    temperatureC: state.temperatureC,
    settings: state.settings
  }));
}

function createInvestigation(name = '') {
  const count = state.investigations.length + 1;
  const item = { id: nowId(), name: name.trim() || `Ermittlung ${String(count).padStart(2, '0')}`, startedAt: new Date().toISOString(), evidence: [] };
  state.investigations.unshift(item);
  state.currentId = item.id;
  state.openInvestigationId = null;
  persist();
  return item;
}

function addEvidence(type, title, detail, assetId = null, extra = {}) {
  if (!session()) createInvestigation();
  const item = session();
  const evidence = { id: nowId(), type, title, detail, at: new Date().toISOString(), assetId, ...extra };
  item.evidence.unshift(evidence);
  persist();
  updateSessionCard();
  return evidence;
}

let dbPromise;
function openDb() {
  if (!('indexedDB' in window)) return Promise.reject(new Error('Lokaler Evidenzspeicher ist nicht verfügbar.'));
  if (!dbPromise) dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(DB_STORE, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('Datenbank konnte nicht geöffnet werden.'));
  });
  return dbPromise;
}

async function saveAsset(blob) {
  const id = nowId();
  const db = await openDb();
  await new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).put({ id, blob, addedAt: new Date().toISOString() });
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
  return id;
}

async function loadAsset(id) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).get(id);
    request.onsuccess = () => resolve(request.result?.blob || null);
    request.onerror = () => reject(request.error);
  });
}

async function deleteAsset(id) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(DB_STORE, 'readwrite');
    tx.objectStore(DB_STORE).delete(id);
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
  });
}

function showToast(message) {
  toastEl.textContent = message;
  toastEl.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('visible'), 3200);
}

function iconMark() { return '<img src="./assets/icon.svg" alt="" class="brand-mark">'; }
function makeNavButton(item, compact = false) {
  const active = state.page === item.id || (item.id === 'history' && state.page === 'history-detail');
  return `<button class="${compact ? 'bottom-button' : 'nav-button'} ${active ? 'active' : ''}" data-page="${item.id}" aria-current="${active ? 'page' : 'false'}"><span class="${compact ? '' : 'nav-icon'}">${item.icon}</span><span class="${compact ? '' : 'nav-label'}">${item.label}</span></button>`;
}

function render() {
  const navMarkup = navItems.map((item, index) => {
    if (item.group) return `${index ? '<div class="nav-spacer"></div>' : ''}<div class="nav-section">${item.group}</div>${makeNavButton(item)}`;
    return makeNavButton(item);
  }).join('');
  const current = session();
  const pageTitles = { home: 'Field Terminal', scanner: 'Ghost Scanner', rempod: 'REM Pod', tracking: 'Spider Vision', faces: 'Face Scan', evp: 'EVP Recorder', spirit: 'Spirit Box', alice: 'Alice Box', sound: 'Sound Detector', history: 'Need to Know', 'history-detail': 'Ermittlungsdetails', settings: 'Systemeinstellungen' };
  const mobileItems = ['home', 'scanner', 'faces', 'sound', 'history'].map(id => makeNavButton(navItems.find(item => item.id === id), true)).join('');
  root.innerHTML = `<div class="shell">
    <aside class="sidebar">
      <div class="brand">${iconMark()}<div><div class="brand-name">GHOST ACTIVITY</div><div class="brand-sub">FIELD ANALYSIS SYSTEM</div></div></div>
      <div class="nav-section">FIELD TERMINAL</div>
      <div class="nav-list">${navItems.filter(item => ['home','scanner','rempod','tracking','faces','evp','spirit','alice','sound'].includes(item.id)).map(makeNavButton).join('')}</div>
      <div class="nav-spacer"></div><div class="nav-section">ARCHIVE</div>
      <div class="nav-list">${navItems.filter(item => ['history','settings'].includes(item.id)).map(makeNavButton).join('')}</div>
      <div class="sidebar-bottom"><div class="session-card"><div class="eyebrow">AKTIVE ERMITTLUNG</div><strong><i class="session-indicator"></i>${escapeHTML(current?.name || 'Keine Ermittlung aktiv')}</strong><div class="session-date">${current ? dateLabel(current.startedAt) : 'Bereit für einen neuen Einsatz'}</div></div></div>
    </aside>
    <div class="workspace">
      <header class="topbar"><div class="mobile-brand">${iconMark()}<span>GHOST ACTIVITY</span></div><div class="topbar-context">${pageTitles[state.page] || 'Field Terminal'} / Mobile Unit</div><div class="topbar-right"><div class="clock" id="system-clock">${clockLabel(new Date())}</div><div class="online-state">SYSTEM ONLINE</div></div></header>
      <main class="content">${renderPage()}</main>
    </div>
  </div><nav class="bottom-nav" aria-label="Hauptnavigation">${mobileItems}</nav>`;
  attachCamera();
  drawWaveform();
  updateSessionCard();
}

function renderPage() {
  switch (state.page) {
    case 'scanner': return renderScanner();
    case 'rempod': return renderRemPod();
    case 'tracking': return renderTracking();
    case 'faces': return renderFaceScan();
    case 'evp': return renderEVP();
    case 'spirit': return renderSpirit();
    case 'alice': return renderAlice();
    case 'sound': return renderSound();
    case 'history': return renderHistory();
    case 'history-detail': return renderHistoryDetail();
    case 'settings': return renderSettings();
    default: return renderHome();
  }
}

function pageHead(kicker, title, lede = '', meta = '') {
  return `<div class="page-head"><div><div class="eyebrow">${kicker}</div><h1>${title}</h1>${lede ? `<p class="lede">${lede}</p>` : ''}</div>${meta ? `<div class="head-meta">${meta}</div>` : ''}</div>`;
}

function renderHome() {
  const recent = session()?.evidence.slice(0, 3) || [];
  const recordingCount = state.recordings.length;
  const eventRows = recent.length ? recent.map(renderEvidenceRow).join('') : '<div class="empty-state">Noch keine Auffälligkeiten dokumentiert. Starte eine Ermittlung und speichere Beobachtungen direkt aus den Geräten.</div>';
  const modules = [
    ['scanner','◎','GHOST SCANNER','Kamera-Overlay & Live-Sensorwerte','LIVE IMAGING'],
    ['tracking','⌖','SPIDER VISION','Auffälligkeiten im Kamerabild markieren','TRACKING'],
    ['faces','◉','FACE SCAN','Gesichter lokal finden und als Monster merken','LOKALE ANALYSE'],
    ['spirit','〰','SPIRIT BOX','Simulierte Frequenzsuche','RADIO SWEEP'],
    ['rempod','◉','REM POD','Frage stellen · simulierte LED-Passage','LIGHT TRACKER'],
    ['alice','⌁','ALICE BOX','Fragen stellen · wechselnde Wortantworten','WORD BANK'],
    ['evp','◖','EVP RECORDER','Audio aufnehmen und wieder anhören',`${recordingCount} CLIPS`],
    ['sound','≋','SOUND DETECTOR','Mikrofonpegel & Frequenzbereiche','LIVE LISTEN']
  ];
  return `${pageHead('MOBILES UNTERSUCHUNGSTERMINAL','Die Nacht beginnt hier.','Kamera, Audiowerkzeuge und ein lokales Untersuchungslog in einem Field Kit. Alle Geisterindikatoren sind ausdrücklich experimentell simuliert.',session() ? `AKTIVE AKTE <strong>${escapeHTML(session().name)}</strong>` : 'STATUS <strong>BEREIT</strong>')}
    <div class="hero-grid">
      <section class="card hero-panel"><div class="hero-orbit"><i class="cross"></i><i class="orbit-dot"></i><i class="orbit-core"></i></div><div class="hero-copy"><div class="hero-kicker">◈ FIELD KIT / UNIT 07</div><h2 class="hero-title">Unbekanntes sichtbar machen.</h2><p class="hero-desc">Starte eine Untersuchung, prüfe Live-Kamera und Mikrofon und sichere manuell markierte Ziele in deiner lokalen Akte.</p><div class="hero-actions"><button class="button primary" data-action="start-investigation">Neue Ermittlung starten <span>↗</span></button><button class="button" data-page="scanner">Scanner öffnen</button></div></div></section>
      <section class="card status-panel"><div class="status-head"><h3>GERÄTESTATUS</h3><span class="status-live">● BEREIT</span></div><div class="status-body"><div class="status-row"><span class="status-label">Kamera</span><span class="status-value" data-live="camera-status">BEREIT</span></div><div class="status-row"><span class="status-label">Mikrofon</span><span class="status-value" data-live="mic-status">INAKTIV</span></div><div class="status-row"><span class="status-label">Aktivitätsindex</span><span class="status-value"><span data-live="activity">24</span><span class="data-type">SIM</span></span></div><div class="status-row"><span class="status-label">Protokollierte Funde</span><span class="status-value">${session()?.evidence.length || 0}</span></div></div></section>
    </div>
    <div class="section-heading"><h2>Untersuchungsgeräte</h2><span class="eyebrow">08 MODULE · LOKALE SIMULATIONEN & GERÄTESENSOREN</span></div>
    <div class="module-grid">${modules.map(([id,icon,title,desc,tag]) => `<button class="card module-card" data-page="${id}"><div class="module-top"><span class="module-icon">${icon}</span><span class="module-tag">${tag}</span></div><h3>${title}</h3><p>${desc}</p></button>`).join('')}</div>
    <div class="section-heading"><h2>Need to Know</h2><button class="text-button" data-page="history">Alle Antworten & Passagen →</button></div>
    <section class="card recent-list">${eventRows}</section>
    <p class="footer-note">Hinweis: Zufällige Geisteranzeigen und EMF-Werte sind Simulationen. Face Scan erkennt sichtbare Gesichter lokal, identifiziert aber keine Person. Der Sound Detector misst echte Mikrofonpegel in dBFS. Die Kamera kann keine Wärme messen.</p>`;
}

function renderEvidenceRow(event) {
  const icons = { 'Audioaufnahme': '◖', 'Foto': '▣', 'Auffälligkeit': '⌖', 'Geräuschspitze': '≋', 'Notiz': '✎', 'Gesichtsscan': '◉', 'Temperaturmessung': '°', 'REM-Pod': '◉', 'Alice-Antwort': '⌁' };
  return `<div class="evidence-row"><div class="event-icon">${icons[event.type] || '◈'}</div><div><div class="event-title">${escapeHTML(event.title)}</div><div class="event-sub">${escapeHTML(event.detail)}</div></div><div class="event-time">${clockLabel(new Date(event.at))}</div></div>`;
}

function cameraStage({ tracking = false, face = false } = {}) {
  return `<div class="camera-stage ${tracking ? 'tracking-stage' : ''} ${cameraStream ? 'camera-on' : ''}" id="camera-stage">
    <video id="camera-feed" autoplay playsinline muted aria-hidden="true"></video><canvas class="vision-overlay" id="vision-overlay" aria-hidden="true"></canvas><div class="scan-beam"></div><div class="stage-corner tl"></div><div class="stage-corner tr"></div><div class="stage-corner bl"></div><div class="stage-corner br"></div>
    <div class="stage-topline"><span>VISUAL FEED / ${face ? 'FACE SCAN' : tracking ? 'TRACKING MODE' : 'ANALYSIS MODE'}</span><span class="stage-badge">${cameraStream ? 'CAMERA LIVE' : 'WAITING FOR CAMERA'}</span></div>
    <div class="reticle"><i class="reticle-cross"></i></div><button class="random-entity" data-random-entity data-action="save-random-entity" hidden><span class="random-cross">⌖</span><b>SIMULIERTE ERSCHEINUNG</b><small>ANTIPPEN · ALS FUND SPEICHERN</small></button>${tracking ? '<div class="tracking-label"><span>LETZTES ZIEL</span> <b>RANDOM · SIM</b><br><span>AKTIVITÄT</span> <b data-live="activity">24%</b><br><span>SIGNAL</span> <b data-live="signal">24%</b></div>' : ''}
    <div class="stage-empty"><div class="camera-glyph">◎</div><strong>Kamerabild nicht verbunden</strong><span>Aktiviere die Kamera, um den Live-Feed unter dem Analyse-Overlay anzuzeigen.</span></div>
    <div class="stage-data"><div>IMAGING<strong data-live="camera-status">${cameraStream ? 'LIVE PREVIEW' : 'WAITING FOR CAMERA'}</strong></div><div>ANOMALY INDEX<strong><span data-live="activity">${activityValue}</span> / 100 · SIMULIERT</strong></div><div>UMGEBUNGSTEMP.<strong><span data-live="temp">${state.temperatureC == null ? '—' : Number(state.temperatureC).toFixed(1)}</span> °C · MANUELL</strong></div></div>
  </div>`;
}

function renderScanner() {
  return `${pageHead('DEVICE 01 / OPTICAL ANALYSIS','Ghost Scanner','Echte Kameravorschau und Gerätewerte werden getrennt von simulierten Geisterindikatoren dargestellt.',`AKTIVITÄT <strong data-live="activity">${activityValue}% · SIM</strong>`)}
    <div class="tool-layout"><div class="tool-main">${cameraStage()}<div class="stage-toolbar"><div class="toolbar-group"><button class="button primary" data-action="toggle-camera">${cameraStream ? 'Kamera stoppen' : 'Kamera aktivieren'}</button><button class="button" data-action="capture">⌾ Snapshot sichern</button><button class="button" data-action="log-anomaly">Auffälligkeit protokollieren</button></div><div class="toolbar-group"><button class="button small-button ${state.settings.ambience ? '' : 'ghost'}" data-action="toggle-ambience">${state.settings.ambience ? '♫ Atmosphäre an' : '♫ Atmosphäre aus'}</button><button class="button small-button ${state.settings.effects ? '' : 'ghost'}" data-action="toggle-effects">◉ Effekte ${state.settings.effects ? 'an' : 'aus'}</button></div></div>
      <div class="metric-grid"><div class="metric-card"><div class="metric-label">EMF · Simuliert</div><div class="metric-value"><span data-live="emf">${emfValue.toFixed(2)}</span><em>mG</em></div><div class="metric-type sim">● KEIN iPhone-EMF-SENSOR</div></div><div class="metric-card"><div class="metric-label">Mikrofonpegel</div><div class="metric-value"><span data-live="db">—</span><em>dBFS</em></div><div class="metric-type">ECHTER DIGITALER INPUT</div></div><div class="metric-card"><div class="metric-label">Bewegung</div><div class="metric-value"><span data-live="motion">—</span><em>m/s²</em></div><div class="metric-type">${motionValue == null ? 'SENSOR NOCH NICHT FREIGEGEBEN' : 'CORE MOTION / BROWSER'}</div></div><div class="metric-card"><div class="metric-label">Temperatur</div><div class="metric-value"><span data-live="temp">${state.temperatureC == null ? '—' : Number(state.temperatureC).toFixed(1)}</span><em>°C</em></div><div class="metric-type">EXTERN GEMESSEN · MANUELL</div></div></div></div>
      <aside class="tool-side"><section class="card side-card"><div class="side-card-head"><h3>AKTIVITÄTSINDEX</h3><span>SIMULIERT</span></div><div class="large-db"><span data-live="activity">${activityValue}</span><span>/ 100</span></div><div class="signal-bar"><i data-live-width="activity" style="width:${activityValue}%"></i></div><div class="signal-scale"><span>BASELINE</span><span>ELEVATED</span><span>HIGH</span></div><p class="data-disclaimer"><strong>Experimentelle Anzeige.</strong> Kein Nachweis für paranormale Aktivität. Der Index wird in der App simuliert.</p></section>
      <section class="card side-card"><div class="side-card-head"><h3>SENSOR INPUTS</h3><span>LIVE</span></div><div class="sensor-mini"><span>Camera feed</span><span data-live="camera-status">${cameraStream ? 'LIVE' : 'OFF'}</span></div><div class="sensor-mini"><span>Audio level</span><span><span data-live="db">—</span> dBFS</span></div><div class="sensor-mini"><span>Device motion</span><span data-live="motion">—</span></div><div class="sensor-mini"><span>Temperature</span><span><span data-live="temp">${state.temperatureC == null ? '—' : Number(state.temperatureC).toFixed(1)}</span> °C</span></div><div class="sensor-mini"><span>EMF hardware</span><span class="sensor-unavailable">NOT AVAILABLE</span></div><button class="button small-button" style="margin-top:11px;width:100%" data-action="request-motion">Bewegungssensor freigeben</button><div class="temperature-entry"><label for="temperature-input">Wert vom externen Thermometer</label><div><input id="temperature-input" type="number" min="-50" max="100" step="0.1" inputmode="decimal" placeholder="z. B. 21,5"><button class="button small-button" data-action="log-temperature">Speichern</button></div><p class="data-disclaimer">iPhone und Safari stellen keinen Raumtemperatursensor bereit.</p></div></section>
      <section class="card side-card"><div class="side-card-head"><h3>SCAN ACTIVITY</h3><span>VISUAL EFFECT</span></div><p class="data-disclaimer">Bewegte Scanlinien und Zielmarkierungen sind UI-Effekte. Die Kamera liefert ein normales Videobild ohne Geistererkennung.</p></section></aside></div>`;
}

function renderTracking() {
  return `${pageHead('DEVICE 03 / SPIDER VISION','Spider Vision','Zufällig gesetzte Zielmarkierungen und Signalwerte sind Simulationen. Speichere eine Erscheinung nur, wenn sie im Livebild auftaucht.',`SIGNAL <strong data-live="signal">${activityValue}% · SIM</strong>`)}
    <div class="tool-layout"><div class="tool-main">${cameraStage({ tracking: true })}<div class="stage-toolbar"><div class="toolbar-group"><button class="button primary" data-action="toggle-camera">${cameraStream ? 'Kamera stoppen' : 'Kamera aktivieren'}</button><button class="button" data-action="log-anomaly">Ziel als Fund speichern</button></div><div class="toolbar-group"><button class="button small-button" data-action="capture">⌾ Snapshot</button></div></div>
      <div class="metric-grid"><div class="metric-card"><div class="metric-label">Entity</div><div class="metric-value" style="font-size:13px">UNKNOWN</div><div class="metric-type sim">SIMULIERTE MARKIERUNG</div></div><div class="metric-card"><div class="metric-label">Signalstärke</div><div class="metric-value"><span data-live="signal">${activityValue}</span><em>%</em></div><div class="metric-type sim">SIMULIERTER WERT</div></div><div class="metric-card"><div class="metric-label">Ort</div><div class="metric-value" style="font-size:12px">MANUELL</div><div class="metric-type">KEIN GPS-LABEL ERFUNDEN</div></div><div class="metric-card"><div class="metric-label">Letzter Treffer</div><div class="metric-value" style="font-size:14px">--:--</div><div class="metric-type">NUR NACH MANUELLER ERFASSUNG</div></div></div></div>
      <aside class="tool-side"><section class="card side-card"><div class="side-card-head"><h3>TARGET PROFILE</h3><span>DEMO</span></div><div class="sensor-mini"><span>Classification</span><span>UNKNOWN</span></div><div class="sensor-mini"><span>Activity</span><span class="sim" data-live="activity">${activityValue}% · SIM</span></div><div class="sensor-mini"><span>Location</span><span>NOT SET</span></div><div class="sensor-mini"><span>Confidence</span><span>NOT MEASURED</span></div><p class="data-disclaimer">Das Overlay markiert eine beispielhafte Stelle im Bild. Es wertet keine Entitäten aus.</p></section>
      <section class="card side-card"><div class="side-card-head"><h3>RANDOM EVENT</h3><span>VISUAL EFFECT</span></div><p class="data-disclaimer">Mit laufender Kamera taucht zufällig eine simulierte Erscheinung an einer wechselnden Stelle auf. Tippe auf die Markierung, um sie als Fund zu protokollieren.</p></section><section class="card side-card"><div class="side-card-head"><h3>WÄRMEBILD</h3><span>EXTERNE HARDWARE NÖTIG</span></div><p class="data-disclaimer">Die rote Wärmefarbe in Face Scan markiert erkannte Gesichter als Look. Sie misst keine Wärme. Für echte Wärmebilder braucht es einen kompatiblen Infrarotsensor.</p><button class="button small-button" data-page="faces" style="width:100%;margin-top:10px">Face Scan öffnen →</button></section></aside></div>`;
}

const remPodLights = [
  ['GRÜN', 'green'], ['GELB', 'yellow'], ['BLAU', 'blue'], ['VIOLETT', 'violet'], ['ROT', 'red']
];

function renderRemPod() {
  const lightMarkup = remPodLights.map(([label, color], index) => `<div class="rempod-light ${color} ${remPodLevel > index ? 'active' : ''}" data-rem-light="${index + 1}" aria-label="${label}"><i></i><span>${label}</span></div>`).join('');
  const recent = (state.remPodLog || []).slice(0, 5).map(item => `<div class="alice-log-row"><div><strong>REM Pod · ROT</strong><small>FRAGE · ${escapeHTML(item.question)}</small></div><time>${clockLabel(new Date(item.at))}</time></div>`).join('') || '<div class="empty-state">Noch keine Lichtpassagen. Frage stellen, dann wird eine simulierte Passage protokolliert.</div>';
  return `${pageHead('DEVICE 02 / PROXIMITY LIGHTS','REM Pod','Stell eine Frage und beobachte eine zufällig simulierte Passage über die Farblichtstufen. Rot steht für die stärkste Anzeige.',`STATUS <strong data-live="rempod-status">${escapeHTML(remPodStatus)}</strong>`)}
    <div class="tool-layout"><div class="tool-main"><section class="card rempod-console ${remPodLevel === 5 ? 'red-alert' : ''}"><div class="rempod-top"><div><div class="eyebrow">FIELD FRINGE / SIMULATED RESPONSE</div><h2>Annäherungsanzeige</h2></div><span class="rempod-badge">${remPodLevel === 5 ? 'MAXIMUM' : 'REM·SIM'}</span></div>
      <div class="rempod-lights" role="img" aria-label="Fünf LEDs von grün bis rot; Rot ist die stärkste simulierte Stufe">${lightMarkup}</div>
      <div class="rempod-readout"><span class="rempod-signal-dot"></span><strong data-live="rempod-status">${escapeHTML(remPodStatus)}</strong><span>STUFE <b data-live="rempod-level">${remPodLevel} / 5</b></span></div>
      <label class="rempod-question-label" for="rempod-question">Deine Frage an den Raum</label><div class="rempod-question-row"><input id="rempod-question" maxlength="120" value="${escapeHTML(remPodQuestion)}" placeholder="Bist du hier?" autocomplete="off"><button class="button primary" data-action="ask-rempod">Frage stellen</button></div>
      <p class="data-disclaimer">Nach deiner Frage läuft eine kurze Passage-Simulation: die Lichter steigen stufenweise bis Rot und sinken wieder ab. Beim roten Maximum ertönt ein kurzer Atmosphärenhinweis, wenn Atmosphäre aktiviert ist.</p></section>
      <section class="card need-to-know"><div class="side-card-head"><h3>NEED TO KNOW · AKTENVERLAUF</h3><button class="text-button" data-page="history">Alle ansehen →</button></div><div class="rempod-history">${recent}</div></section></div>
      <aside class="tool-side"><section class="card side-card"><div class="side-card-head"><h3>LICHTSTUFEN</h3><span>SIMULIERT</span></div>${remPodLights.map(([label], index) => `<div class="sensor-mini"><span>${index + 1} · ${label}</span><span>${index === 4 ? 'STÄRKSTES SIGNAL' : index === 0 ? 'WEIT ENTFERNT' : 'ANNÄHERUNG'}</span></div>`).join('')}<p class="data-disclaimer">Ein echtes REM-Gerät reagiert auf Störungen seines Antennenfelds. Dieses iPhone kann das Feld nicht messen; die Passage hier ist ein Spieleffekt.</p></section><section class="card side-card"><div class="side-card-head"><h3>ATMOSPHÄRE</h3><span>${state.settings.ambience ? 'AN' : 'AUS'}</span></div><p class="data-disclaimer">Der kurze Musikhinweis nutzt den vorhandenen Field-Terminal-Ambient-Track. Du kannst Musik und Effekte unter Einstellungen abschalten.</p><button class="button small-button" data-page="settings" style="width:100%;margin-top:10px">Audio-Einstellungen öffnen →</button></section></aside></div>`;
}

function renderFaceScan() {
  const savedFaces = state.savedFaces || [];
  const faceRows = savedFaces.length ? savedFaces.map(face => `<div class="recording-card face-record"><div class="face-thumb">◉</div><div class="recording-info"><div class="recording-name">${escapeHTML(face.name)} · MONSTER</div><div class="recording-meta">${dateLabel(face.createdAt)} · NUR AUF DIESEM GERÄT</div></div><div class="recording-actions"><button class="button small-button" data-view-asset="${face.assetId}">Ansehen</button><button class="button small-button danger" data-delete-face="${face.id}">Vergessen</button></div></div>`).join('') : '<div class="empty-state">Noch kein Gesicht gespeichert. Nach einer Erkennung kannst du mit „Als Monster merken“ ein Bild lokal ablegen.</div>';
  return `${pageHead('DEVICE 04 / LOCAL FACE DETECTION','Face Scan','Erkennt Gesichter im Livebild und färbt sie rot ein. Das ist ein Wärmebild-Look, keine Temperaturmessung und keine Identifizierung.',`${savedFaces.length} <strong>LOKALE ZIELE</strong>`)}
    <div class="tool-layout"><div class="tool-main">${cameraStage({ face: true })}<div class="face-status-row"><span class="face-status-dot"></span><span data-live="face-status">${faceScanActive ? 'ANALYSE LÄUFT' : 'BEREIT · ZUSTIMMUNG ERFORDERLICH'}</span><b><span data-live="face-count">${faceDetections.length}</span> GESICHTER</b></div>
      <div class="stage-toolbar"><div class="toolbar-group"><button class="button primary" data-action="toggle-face-scan">${faceScanActive ? 'Scan stoppen' : 'Face Scan starten'}</button><button class="button danger" data-action="save-face-monster" ${faceDetections.length && faceScanActive ? '' : 'disabled'}>Als Monster merken</button></div><span class="audio-status">ON-DEVICE DETECTION</span></div>
      <section class="card face-consent-card"><label class="consent-check"><input type="checkbox" id="face-consent" ${faceConsentGranted ? 'checked' : ''}><span>Ich habe die Zustimmung der gefilmten Person(en) zum Live-Scan und zum Speichern des ausgewählten Bildes. Ich drücke „Als Monster merken“ nur mit dieser Zustimmung.</span></label><p class="data-disclaimer">Die Live-Erkennung verarbeitet Kamerabilder auf diesem Gerät. Nur wenn du „Als Monster merken“ drückst, wird ein Gesichtsausschnitt lokal im Browser gespeichert. Es gibt keinen Gesichtsabgleich und keine automatische Wiedererkennung. Bibliothek und Modell werden von dieser App geladen; MediaPipe sendet Nutzungs-/Leistungsmetriken an Google, aber laut Anbieter keine Bildframes.</p></section>
      <div class="section-heading"><h2>Gespeicherte Monster</h2><span class="eyebrow">NUR DIESER BROWSER</span></div><div class="recording-list">${faceRows}</div></div>
      <aside class="tool-side"><section class="card side-card"><div class="side-card-head"><h3>SIMULIERTE ANALYSE</h3><span data-live="face-state">${faceScanActive ? 'LIVE' : 'STANDBY'}</span></div><div class="scan-result"><span class="scan-result-icon">◉</span><strong data-live="face-result">${faceDetections.length ? 'MERKMAL ENTDECKT' : 'WARTE AUF GESICHT'}</strong><small>Face detector · sichtbare Merkmale</small></div><div class="sensor-mini"><span>Erkennung</span><span data-live="face-count">${faceDetections.length}</span></div><div class="sensor-mini"><span>Wärmefarbe</span><span class="heat-red-label">ROT · SIMULIERT</span></div><div class="sensor-mini"><span>Identität</span><span>WIRD NICHT ERKANNT</span></div><div class="sensor-mini"><span>Speicherort</span><span>LOKAL / INDEXEDDB</span></div></section>
      <section class="card side-card"><div class="side-card-head"><h3>EINORDNUNG</h3><span>KEIN THERMALSENSOR</span></div><p class="data-disclaimer">Normale iPhone-Kameras sehen sichtbares Licht und keine Infrarot-Wärme. Das Rot markiert eine erkannte Person als Spiel-Effekt. Eine echte Wärmebildkamera benötigt zusätzliche Infrarot-Hardware.</p><p class="data-disclaimer">Für eine echte Raumtemperatur kannst du im Ghost Scanner den Wert von einem externen Thermometer eintragen.</p></section></aside></div>`;
}

function renderEVP() {
  const list = state.recordings.length ? state.recordings.map(item => `<div class="recording-card"><div class="recording-info"><div class="recording-name">${escapeHTML(item.name)}</div><div class="recording-meta">${dateLabel(item.createdAt)} · ${formatDuration(item.duration)} · LOKAL GESPEICHERT</div></div><div class="recording-actions"><button class="button small-button" data-play-asset="${item.assetId}">▶ Abspielen</button><button class="button small-button" data-download-asset="${item.assetId}" data-download-name="${escapeHTML(item.name)}">↓</button></div></div>`).join('') : '<div class="empty-state">Noch keine Aufnahmen. Audio wird erst nach deiner Freigabe über das Mikrofon aufgenommen und lokal auf diesem Gerät gespeichert.</div>';
  return `${pageHead('DEVICE 05 / AUDIO CAPTURE','EVP Recorder','Nimm Umgebungsgeräusche mit dem echten Mikrofon auf, markiere Zeitpunkte und untersuche Clips später erneut.',`${state.recordings.length} <strong>LOKALE AUFNAHMEN</strong>`)}
    <div class="tool-layout"><div class="tool-main"><section class="card audio-console"><div class="audio-top"><div><div class="eyebrow">LIVE INPUT / MIC</div><h2 style="margin-top:8px">Aufnahmegerät</h2></div><div class="audio-status" data-live="rec-status">${recorder?.state === 'recording' ? '● AUFNAHME LÄUFT' : '● BEREIT'}</div></div><div class="wave-wrap"><canvas id="waveform" aria-label="Live-Audiowellenform"></canvas></div><div class="rec-controls"><button class="button primary" data-action="record" ${recorder?.state === 'recording' ? 'disabled' : ''}>● Aufnahme starten</button><button class="button danger" data-action="stop-recording" ${recorder?.state === 'recording' ? '' : 'disabled'}>■ Stoppen</button><button class="button" data-action="mark-audio" ${recorder?.state === 'recording' ? '' : 'disabled'}>⚑ Auffälligkeit markieren</button><div class="rec-time" data-live="rec-time">${recorder?.state === 'recording' ? formatDuration((Date.now() - recordingStarted) / 1000) : '00:00'}</div></div><div class="level-line"><span>INPUT LEVEL</span><div class="level-meter"><i data-live-width="mic-level"></i></div><span><span data-live="db">—</span> dBFS</span></div></section>
    <div class="section-heading"><h2>Aufnahmebibliothek</h2><span class="eyebrow">DIESER BROWSER</span></div><div class="recording-list">${list}</div></div>
    <aside class="tool-side"><section class="card side-card"><div class="side-card-head"><h3>CAPTURE DETAILS</h3><span>WEB AUDIO</span></div><div class="sensor-mini"><span>Audioquelle</span><span>GERÄTEMIKROFON</span></div><div class="sensor-mini"><span>Speicherung</span><span>LOKAL / INDEXEDDB</span></div><div class="sensor-mini"><span>Wortanalyse</span><span class="sensor-unavailable">NICHT AUTOMATISCH</span></div><p class="data-disclaimer">Kein Spektrogramm mit semantischer Auswertung. Frequenzbereiche lassen sich im Sound Detector live prüfen.</p></section><section class="card side-card"><div class="side-card-head"><h3>INVESTIGATION LOG</h3><span>${session() ? 'ACTIVE' : 'AUTO'}</span></div><p class="data-disclaimer">Neue Aufnahmeclips werden mit Zeitstempel der aktuellen Ermittlung zugeordnet. Ohne aktive Ermittlung wird automatisch eine Akte erstellt.</p></section></aside></div>`;
}

function frequencyWave() { return `<div class="frequency-wave">${Array.from({ length: 37 }, () => '<i></i>').join('')}</div>`; }
function renderSpirit() {
  return `${pageHead('DEVICE 06 / RADIO SWEEP','Spirit Box','Ein digital erzeugtes Scan-Signal durchläuft Frequenzen. Es werden keine echten Radiosender gescannt und keine Geisterwörter erkannt.','AUDIO OUTPUT <strong>SIMULATION</strong>')}
    <div class="tool-layout"><div class="tool-main"><section class="card audio-console"><div class="eyebrow">EXPERIMENTAL FREQUENCY SEARCH</div><div class="frequency-screen ${spirit ? 'running' : ''}" style="margin-top:13px"><div class="frequency-sweep"></div><div class="frequency-readout" data-live="spirit-frequency">${spiritFrequency || '---.---'}</div><div class="frequency-unit">MHz · SIMULATED SCAN</div>${frequencyWave()}</div><div class="stage-toolbar"><div class="toolbar-group"><button class="button primary" data-action="toggle-spirit">${spirit ? 'Scan stoppen' : 'Frequenzsuche starten'}</button><button class="button" data-action="spirit-mark">Signal markieren</button></div><span class="audio-status" data-live="spirit-status">${spirit ? '● SIGNAL SWEEP ACTIVE' : 'STANDBY'}</span></div><div class="control-row"><label>Durchlaufgeschwindigkeit</label><span class="select-like">${spirit ? 'SCHNELL' : 'BEREIT'} · 0.12 s / STEP</span></div><div class="control-row"><label>Wortanzeige</label><span class="select-like" style="color:var(--amber)">NICHT VERFÜGBAR · MANUELL ABHÖREN</span></div></section></div>
    <aside class="tool-side"><section class="card side-card"><div class="side-card-head"><h3>SIGNAL CHAIN</h3><span>GENERATED</span></div><div class="sensor-mini"><span>Source</span><span>WEB AUDIO OSCILLATOR</span></div><div class="sensor-mini"><span>Radio receiver</span><span class="sensor-unavailable">NOT CONNECTED</span></div><div class="sensor-mini"><span>Frequency range</span><span>0.1–1.2 MHz*</span></div><p class="data-disclaimer">*Der angezeigte Sweep dient der Atmosphäre. Er ist kein Radioempfang oder Messwert.</p></section><section class="card side-card"><div class="side-card-head"><h3>REVIEW TIP</h3><span>EVP</span></div><p class="data-disclaimer">Nutze den EVP Recorder, um echte Umgebungsgeräusche aufzunehmen und anschließend selbst zu prüfen.</p><button class="button small-button" data-page="evp" style="width:100%;margin-top:10px">EVP Recorder öffnen →</button></section></aside></div>`;
}

const aliceVocabulary = [
  'Abend', 'Ankunft', 'Atem', 'Aufzug', 'Balkon', 'Baum', 'Beobachte', 'Berg', 'Berührung', 'Bewegung',
  'Bleib', 'Blume', 'Boden', 'Brief', 'Dach', 'Draußen', 'Dunkel', 'Ecke', 'Eis', 'Ende', 'Erinnerung',
  'Fenster', 'Ferne', 'Fieber', 'Finde', 'Flur', 'Flüstern', 'Frau', 'Frei', 'Freund', 'Früh', 'Geburtstag',
  'Geduld', 'Gehen', 'Geheimnis', 'Gelb', 'Geräusch', 'Gesicht', 'Gestern', 'Gleich', 'Glas', 'Glocke', 'Grab',
  'Grenze', 'Grün', 'Halt', 'Hand', 'Haus', 'Heimweg', 'Hinter dir', 'Hör zu', 'Heute', 'Holz', 'Hunger',
  'Immer', 'Innen', 'Jemand', 'Jetzt', 'Kalt', 'Keller', 'Kerze', 'Kind', 'Klingel', 'Klopfen', 'Komm',
  'Küche', 'Lächeln', 'Langsam', 'Lauf', 'Leben', 'Leer', 'Leise', 'Licht', 'Lila', 'Links', 'Lüge',
  'Mädchen', 'Mauer', 'Meer', 'Mensch', 'Morgen', 'Mutter', 'Nachbar', 'Nacht', 'Name', 'Nebel', 'Nein',
  'Nimm', 'Niemand', 'Nord', 'Oben', 'Offen', 'Opa', 'Ordnung', 'Paket', 'Papier', 'Park', 'Puppe', 'Raus',
  'Regen', 'Rechts', 'Ruf', 'Ruhig', 'Rot', 'Rückkehr', 'Schlaf', 'Schlüssel', 'Schmerz', 'Schritt', 'Schutz',
  'Schwarz', 'Schwester', 'Sehen', 'Seite', 'Sicher', 'Silber', 'Sitz', 'Sonne', 'Spiegel', 'Spiel', 'Stimme',
  'Stopp', 'Stuhl', 'Süden', 'Tasche', 'Teppich', 'Tor', 'Traum', 'Tür', 'Unten', 'Vater', 'Vergiss', 'Versteckt',
  'Wach', 'Wald', 'Warte', 'Wasser', 'Weg', 'Weiß', 'Weiter', 'Wieder', 'Wind', 'Winter', 'Wissen', 'Wohin',
  'Wolke', 'Wort', 'Wunde', 'Zeit', 'Zuhause', 'Zurück', 'Zwei'
];

function renderAlice() {
  const wordLog = state.aliceWordLog || [];
  const last = wordLog[0];
  const rows = wordLog.slice(0, 9).map(item => `<div class="alice-log-row"><div><strong>${escapeHTML(item.word)}</strong><small>FRAGE · ${escapeHTML(item.question)}</small></div><time>${clockLabel(new Date(item.at))}</time></div>`).join('') || '<div class="empty-state">Noch keine Antworten. Stell eine Frage, dann erscheint eine neue simulierte Wortausgabe.</div>';
  return `${pageHead('DEVICE 07 / WORD GENERATOR','Alice Box','Stell eine Frage und erhalte eine wechselnde Wortantwort. Die deutsche Wortliste und Auswahl sind eine eigene Zufallssimulation.',`AUSGABEN <strong>${wordLog.length} · LOKAL</strong>`)}
    <div class="tool-layout"><div class="tool-main"><section class="card alice-console ${aliceScanning ? 'is-scanning' : ''}"><div class="alice-console-head"><div><div class="eyebrow">QUESTION / WORD RESPONSE</div><h2>Frage an die Alice Box</h2></div><span class="rempod-badge">${aliceScanning ? 'SCANNT' : 'SIMULIERT'}</span></div>
      <label class="rempod-question-label" for="alice-question">Was möchtest du fragen?</label><div class="rempod-question-row"><input id="alice-question" maxlength="120" value="${escapeHTML(aliceQuestion)}" placeholder="Bist du hier?" autocomplete="off"><button class="button primary" data-action="alice-ask" ${aliceScanning ? 'disabled' : ''}>${aliceScanning ? 'Wortsuche läuft …' : 'Frage stellen'}</button></div>
      <div class="alice-answer-screen ${aliceScanning ? 'running' : ''}"><div class="frequency-sweep"></div><span class="eyebrow">SIMULIERTE ANTWORT</span><strong data-live="alice-answer">${aliceScanning ? '…' : escapeHTML(last?.word || '—')}</strong><small data-live="alice-question-display">${escapeHTML(last ? `„${last.question}“` : 'Noch keine Frage gestellt')}</small>${frequencyWave()}</div>
      <div class="stage-toolbar"><div class="toolbar-group"><button class="button" data-action="alice-speak" ${last ? '' : 'disabled'}>◖ Wort vorlesen</button><button class="button" data-page="history">Need to Know · Ermittlungslog →</button></div><span class="audio-status">KEIN MIKROFON · KEIN ECHTES ITC</span></div>
      <p class="data-disclaimer">Die Antwort wird zufällig aus einer eigenen deutschen Wortliste gewählt und beim nächsten Aufruf nicht wiederholt. Sie wird nicht aus deiner Frage berechnet und ist keine echte Kommunikation.</p></section>
      <div class="section-heading"><h2>NEED TO KNOW · WORTVERLAUF</h2><span class="eyebrow">NUR DIESER BROWSER</span></div><section class="card alice-log">${rows}</section></div>
      <aside class="tool-side"><section class="card side-card"><div class="side-card-head"><h3>WIE DIE AUSGABE ENTSTEHT</h3><span>RANDOM</span></div><div class="sensor-mini"><span>Wortliste</span><span>DEUTSCHE IN-APP-LISTE</span></div><div class="sensor-mini"><span>Frage</span><span>LOKAL ANGEZEIGT</span></div><div class="sensor-mini"><span>Sensor oder Funk</span><span>NICHT VERWENDET</span></div><div class="sensor-mini"><span>Vorlesen</span><span>GERÄTE-SPRACHAUSGABE</span></div><p class="data-disclaimer">Herstellerbeschreibungen nennen bei Alice-Geräten einen internen Wortschatz, veröffentlichen aber nicht die konkrete Liste. Diese App nutzt darum eigene Beispielwörter und kopiert weder deren Liste noch den proprietären Algorithmus.</p></section><section class="card side-card"><div class="side-card-head"><h3>ERMITTLUNG</h3><span>LOKALES LOG</span></div><p class="data-disclaimer">Wenn eine Ermittlung läuft, landet jede Frage mit ihrer simulierten Antwort im Need-to-Know-Protokoll.</p><button class="button small-button" data-action="start-investigation" style="width:100%;margin-top:10px">Neue Ermittlung starten →</button></section></aside></div>`;
}

function spectrumBars(count = 40) { return Array.from({ length: count }, () => '<i></i>').join(''); }
function renderSound() {
  return `${pageHead('DEVICE 08 / ACOUSTIC MONITOR','Sound Detector','Echter Mikrofonpegel in dBFS und grobe Frequenzbereiche. Auffällige Pegelspitzen können automatisch protokolliert werden.','INPUT <strong data-live="mic-status">INAKTIV</strong>')}
    <div class="tool-layout"><div class="tool-main"><section class="card audio-console"><div class="audio-top"><div><div class="eyebrow">REAL-TIME AUDIO ANALYSIS</div><h2 style="margin-top:8px">Umgebungsgeräusche</h2></div><div class="large-db" style="font-size:28px"><span data-live="db-number">—</span><span>dBFS</span></div></div><div class="db-track"><i data-live-pos="db"></i></div><div class="stage-toolbar" style="margin-top:16px"><div class="toolbar-group"><button class="button primary" data-action="toggle-monitor">${soundMonitoring ? 'Überwachung stoppen' : 'Mikrofon überwachen'}</button><button class="button" data-action="log-anomaly">Messwert protokollieren</button></div><span class="audio-status" data-live="sound-status">${soundMonitoring ? '● MONITORING' : 'STANDBY'}</span></div><p class="data-disclaimer">Das ist ein echter relativer digitaler Mikrofonpegel (dBFS). Er ist nicht mit Schalldruckpegel in dB SPL gleichzusetzen; dafür wäre eine Kalibrierung pro iPhone nötig.</p></section>
      <div class="section-heading"><h2>Frequenzbereiche</h2><span class="eyebrow">AUDIO INPUT · LIVE</span></div><div class="detector-grid"><section class="spectrum-card"><div class="spectrum-head"><span>LOW · 20–250 Hz</span><span data-band-value="low">—</span></div><div class="spectrum-bars" data-band="low">${spectrumBars()}</div><div class="spectrum-labels"><span>LOW ENERGY</span><span>BASS</span></div></section><section class="spectrum-card"><div class="spectrum-head"><span>MID · 250–2k Hz</span><span data-band-value="mid">—</span></div><div class="spectrum-bars" data-band="mid">${spectrumBars()}</div><div class="spectrum-labels"><span>VOICE RANGE</span><span>MID ENERGY</span></div></section><section class="spectrum-card"><div class="spectrum-head"><span>HIGH · 2k–8k Hz</span><span data-band-value="high">—</span></div><div class="spectrum-bars" data-band="high">${spectrumBars()}</div><div class="spectrum-labels"><span>HIGH ENERGY</span><span>HISS</span></div></section></div></div>
      <aside class="tool-side"><section class="card side-card"><div class="side-card-head"><h3>PEAK DETECTION</h3><span>THRESHOLD -28 dBFS</span></div><div class="sensor-mini"><span>Auto logging</span><span>${soundMonitoring ? 'ARMED' : 'STANDBY'}</span></div><div class="sensor-mini"><span>Peak cooldown</span><span>8 SEC</span></div><p class="data-disclaimer">Pegelspitzen sind Geräuschereignisse. Sie sind kein Hinweis auf paranormale Ursachen.</p></section><section class="card side-card"><div class="side-card-head"><h3>RECENT AUDIO EVENTS</h3><span>LOCAL LOG</span></div><div id="live-peaks">${session()?.evidence.filter(item => item.type === 'Geräuschspitze').slice(0,4).map(renderEvidenceRow).join('') || '<div class="empty-state">Noch keine Pegelspitzen.</div>'}</div></section></aside></div>`;
}

function renderHistory() {
  const deviceEvents = [
    ...(state.remPodLog || []).map(item => ({ type: 'REM-Pod', title: 'REM Pod · simulierte Lichtpassage', detail: `Frage: ${item.question} · LED-Anzeige erreichte Rot · ${item.music ? 'Musikhinweis abgespielt' : 'Musikhinweis deaktiviert'}`, at: item.at })),
    ...(state.aliceWordLog || []).map(item => ({ type: 'Alice-Antwort', title: `Alice Box · ${item.word}`, detail: `Frage: ${item.question} · simulierte Zufallsausgabe`, at: item.at }))
  ].sort((a, b) => new Date(b.at) - new Date(a.at));
  const deviceRows = deviceEvents.slice(0, 18).map(renderEvidenceRow).join('') || '<div class="empty-state">Noch keine Gerätereaktionen. Stelle eine Frage im REM Pod oder in der Alice Box.</div>';
  if (!state.investigations.length) return `${pageHead('ARCHIVE / NEED TO KNOW','Need to Know','Fragen, simulierte Antworten und Lichtpassagen erscheinen hier. Alle Einträge bleiben lokal in diesem Browser.')}<div class="section-heading"><h2>Letzte Gerätereaktionen</h2><span class="eyebrow">LOKALE GERÄTELOGS</span></div><section class="card recent-list">${deviceRows}</section><div style="margin-top:14px"><button class="button primary" data-action="start-investigation">Neue Ermittlung starten</button></div>`;
  const cards = state.investigations.map(item => `<button class="card investigation-card" data-open-investigation="${item.id}"><div><div class="investigation-name">${escapeHTML(item.name)}</div><div class="investigation-meta">GESTARTET ${dateLabel(item.startedAt)}</div></div><div class="investigation-count">${item.evidence.length} EINTRÄGE →</div></button>`).join('');
  return `${pageHead('ARCHIVE / NEED TO KNOW','Need to Know','Öffne die letzten Gerätereaktionen oder frühere Ermittlungen mit Notizen, Screenshots und Audioaufnahmen.',`${state.investigations.length} <strong>AKTEN</strong>`)}<div class="detail-toolbar"><span class="muted small">Gespeichert auf diesem Gerät</span><div class="toolbar-group"><button class="button small-button" data-action="export-log">↓ JSON Export</button><button class="button primary small-button" data-action="start-investigation">+ Neue Ermittlung</button></div></div><div class="section-heading"><h2>Letzte Gerätereaktionen</h2><span class="eyebrow">LOKALE GERÄTELOGS</span></div><section class="card recent-list">${deviceRows}</section><div class="section-heading"><h2>Ermittlungen</h2><span class="eyebrow">${state.investigations.length} AKTEN</span></div><div class="history-list">${cards}</div><p class="footer-note">Audio- und Bilddateien werden separat in der lokalen Browser-Datenbank gehalten. Browserdaten löschen entfernt auch diese lokalen Belege.</p>`;
}

function renderHistoryDetail() {
  const item = state.investigations.find(entry => entry.id === state.openInvestigationId) || state.investigations[0];
  if (!item) { state.page = 'history'; return renderHistory(); }
  const rows = item.evidence.length ? item.evidence.map(event => `<div class="card evidence-row"><div class="event-icon">${event.type === 'Audioaufnahme' ? '◖' : event.type === 'Foto' ? '▣' : '⌖'}</div><div><div class="event-title">${escapeHTML(event.title)}</div><div class="event-sub">${escapeHTML(event.detail)} · ${dateLabel(event.at)}</div>${event.assetId ? `<div style="margin-top:8px;display:flex;gap:6px"><button class="button small-button" data-play-asset="${event.assetId}">▶ Beleg abspielen</button><button class="button small-button" data-view-asset="${event.assetId}">Beleg öffnen</button></div>` : ''}</div><div class="event-time">${escapeHTML(event.type)}</div></div>`).join('') : '<section class="card"><div class="empty-state">Für diese Untersuchung gibt es noch keine Protokolleinträge.</div></section>';
  return `${pageHead('ARCHIVE / CASE FILE',escapeHTML(item.name),'Untersuchungsakte mit manuell protokollierten Beobachtungen und verknüpften Medien.',`START <strong>${dateLabel(item.startedAt)}</strong>`)}<div class="detail-toolbar"><button class="button small-button" data-action="back-history">← Zurück zum Archiv</button><button class="button primary small-button" data-action="resume-investigation" data-id="${item.id}">Ermittlung fortsetzen</button></div><div class="history-list">${rows}</div>`;
}

function renderSettings() {
  return `${pageHead('SYSTEM / PREFERENCES','Einstellungen','Steuere Soundeffekte und atmosphärischen Hintergrundton. Änderungen werden lokal gespeichert.')}<div class="settings-grid"><section class="card setting-row"><div><div class="setting-title">Atmosphäre im Scanner</div><div class="setting-desc">Leiser Ambient-Sound beim Betreten von Scanner und Tracking; beim roten REM-Pod-Signal spielt ein kurzer Musikhinweis.</div></div><button class="toggle ${state.settings.ambience ? 'on' : ''}" data-setting="ambience" aria-label="Atmosphäre umschalten"></button></section><section class="card setting-row"><div><div class="setting-title">Audioeffekte</div><div class="setting-desc">Kurze dezente Signaltöne bei Aktionen und manuell gespeicherten Auffälligkeiten.</div></div><button class="toggle ${state.settings.effects ? 'on' : ''}" data-setting="effects" aria-label="Audioeffekte umschalten"></button></section><section class="card setting-row"><div><div class="setting-title">Lokale Daten</div><div class="setting-desc">Ermittlungsmetadaten, Wortantworten, REM-Pod-Passagen, Clips und Snapshots bleiben auf diesem Gerät im Browser gespeichert.</div></div><button class="button small-button" data-action="export-log">JSON exportieren</button></section></div><p class="footer-note">Die App benötigt HTTPS (oder localhost), damit Kamera, Mikrofon und Bewegungssensor funktionieren. Raumtemperatur und echte Wärmebilder brauchen externe Hardware; ein extern gemessener Temperaturwert lässt sich manuell eintragen. EMF bleibt simuliert.</p>`;
}

function formatDuration(seconds = 0) {
  const total = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(total / 60)).padStart(2,'0')}:${String(total % 60).padStart(2,'0')}`;
}

function updateSessionCard() {
  const current = session();
  const card = document.querySelector('.session-card');
  if (card) card.innerHTML = `<div class="eyebrow">AKTIVE ERMITTLUNG</div><strong><i class="session-indicator"></i>${escapeHTML(current?.name || 'Keine Ermittlung aktiv')}</strong><div class="session-date">${current ? dateLabel(current.startedAt) : 'Bereit für einen neuen Einsatz'}</div>`;
}

function attachCamera() {
  const video = document.querySelector('#camera-feed');
  if (!video || !cameraStream) return;
  if (video.srcObject !== cameraStream) video.srcObject = cameraStream;
  video.play().catch(() => {});
}

async function startCamera() {
  if (cameraStream?.active) return true;
  if (!navigator.mediaDevices?.getUserMedia) return showToast('Kamerazugriff braucht einen sicheren HTTPS-Link und einen kompatiblen Browser.');
  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
    render();
    updateRandomGhost();
    showToast(state.page === 'faces' ? 'Kamera verbunden. Face Detector wird geladen.' : 'Kameravorschau verbunden. Erscheinungen sind zufällige Simulationen.');
    return true;
  } catch (error) {
    showToast(error.name === 'NotAllowedError' ? 'Kamerazugriff wurde nicht freigegeben.' : 'Kamera konnte nicht gestartet werden. Prüfe Gerätezugriff und HTTPS.');
    return false;
  }
}

function stopCamera() {
  cameraStream?.getTracks().forEach(track => track.stop());
  cameraStream = null;
  faceScanActive = false;
  if (faceLoopHandle) cancelAnimationFrame(faceLoopHandle);
  faceLoopHandle = null;
  faceDetections = [];
  render();
}

async function loadFaceDetector() {
  if (faceDetector) return faceDetector;
  if (!faceDetectorPromise) faceDetectorPromise = (async () => {
    const sdkUrl = './assets/mediapipe/vision_bundle.mjs';
    const modelUrl = './assets/mediapipe/blaze_face_short_range.tflite';
    const { FilesetResolver, FaceDetector } = await import(sdkUrl);
    const vision = await FilesetResolver.forVisionTasks('./assets/mediapipe/wasm');
    faceDetector = await FaceDetector.createFromOptions(vision, {
      baseOptions: { modelAssetPath: modelUrl, delegate: 'CPU' },
      runningMode: 'VIDEO',
      minDetectionConfidence: .58
    });
    return faceDetector;
  })().catch(error => { faceDetectorPromise = null; throw error; });
  return faceDetectorPromise;
}

async function startFaceScan() {
  if (!document.querySelector('#face-consent')?.checked) return showToast('Bitte bestätige zuerst die Zustimmung der gefilmten Person(en).');
  faceConsentGranted = true;
  if (!await startCamera()) return;
  document.querySelectorAll('[data-live="face-status"]').forEach(node => node.textContent = 'MODELL WIRD GELADEN');
  try {
    await loadFaceDetector();
    if (state.page !== 'faces' || !cameraStream?.active || !faceConsentGranted || !document.querySelector('#face-consent')?.checked) {
      cameraStream?.getTracks().forEach(track => track.stop());
      cameraStream = null;
      render();
      return;
    }
    faceScanActive = true;
    faceDetections = [];
    render();
    faceScanLoop();
    showToast('Face Scan läuft lokal. Tippe bei Erkennung auf „Als Monster merken“.');
  } catch (error) {
    faceScanActive = false;
    cameraStream?.getTracks().forEach(track => track.stop());
    cameraStream = null;
    render();
    showToast('Face-Scan-Modell konnte nicht geladen werden. Prüfe deine Internetverbindung.');
  }
}

function stopFaceScan() {
  faceScanActive = false;
  if (faceLoopHandle) cancelAnimationFrame(faceLoopHandle);
  faceLoopHandle = null;
  faceDetections = [];
  cameraStream?.getTracks().forEach(track => track.stop());
  cameraStream = null;
  render();
}

function faceScanLoop() {
  if (!faceScanActive || state.page !== 'faces' || !cameraStream?.active) return;
  const video = document.querySelector('#camera-feed');
  const now = performance.now();
  if (video?.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA && now - faceLastFrameAt > 220) {
    faceLastFrameAt = now;
    try {
      faceDetections = faceDetector.detectForVideo(video, now).detections || [];
      drawFaceOverlay(video, faceDetections);
      updateFaceReadouts();
    } catch { /* Wait for the next decoded frame. */ }
  }
  faceLoopHandle = requestAnimationFrame(faceScanLoop);
}

function drawFaceOverlay(video, detections) {
  const canvas = document.querySelector('#vision-overlay');
  const stage = document.querySelector('#camera-stage');
  if (!canvas || !stage || !video.videoWidth || !video.videoHeight) return;
  const box = stage.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const width = Math.max(1, Math.round(box.width * dpr));
  const height = Math.max(1, Math.round(box.height * dpr));
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, width, height);
  const scale = Math.max(box.width / video.videoWidth, box.height / video.videoHeight);
  const offsetX = (box.width - video.videoWidth * scale) / 2;
  const offsetY = (box.height - video.videoHeight * scale) / 2;
  context.save();
  context.scale(dpr, dpr);
  for (const detection of detections) {
    const face = detection.boundingBox;
    if (!face) continue;
    const x = face.originX * scale + offsetX;
    const y = face.originY * scale + offsetY;
    const w = face.width * scale;
    const h = face.height * scale;
    const glow = context.createRadialGradient(x + w / 2, y + h / 2, Math.max(2, Math.min(w, h) * .15), x + w / 2, y + h / 2, Math.max(w, h) * .8);
    glow.addColorStop(0, 'rgba(255,35,38,.44)');
    glow.addColorStop(.55, 'rgba(255,65,35,.24)');
    glow.addColorStop(1, 'rgba(255,100,35,0)');
    context.fillStyle = glow;
    context.fillRect(x - w * .35, y - h * .3, w * 1.7, h * 1.6);
    context.strokeStyle = '#ff5147';
    context.lineWidth = 2;
    context.strokeRect(x, y, w, h);
    context.fillStyle = 'rgba(27,4,5,.82)';
    context.fillRect(x, Math.max(30, y - 22), Math.min(w + 68, 190), 18);
    context.fillStyle = '#ff8276';
    context.font = '10px ui-monospace, monospace';
    context.fillText('PERSON · WÄRME LOOK', x + 5, Math.max(43, y - 9));
  }
  context.restore();
}

function updateFaceReadouts() {
  const count = faceDetections.length;
  document.querySelectorAll('[data-live="face-count"]').forEach(node => node.textContent = String(count));
  document.querySelectorAll('[data-live="face-status"]').forEach(node => node.textContent = count ? 'MERKMAL ENTDECKT · LIVE' : 'ANALYSE LÄUFT · KEIN GESICHT');
  document.querySelectorAll('[data-live="face-result"]').forEach(node => node.textContent = count ? 'MERKMAL ENTDECKT' : 'WARTE AUF GESICHT');
  document.querySelectorAll('[data-live="face-state"]').forEach(node => node.textContent = faceScanActive ? 'LIVE' : 'STANDBY');
  const saveButton = document.querySelector('[data-action="save-face-monster"]');
  if (saveButton) saveButton.disabled = !count || !faceScanActive;
}

async function saveDetectedFaceAsMonster() {
  if (!faceConsentGranted || !faceScanActive || !faceDetections.length) return showToast('Richte die Kamera auf ein Gesicht und warte auf „Merkmal entdeckt“.');
  const video = document.querySelector('#camera-feed');
  const face = faceDetections[0]?.boundingBox;
  if (!video?.videoWidth || !face) return showToast('Gesichtsausschnitt ist noch nicht verfügbar.');
  const padX = face.width * .42;
  const padY = face.height * .48;
  const sx = Math.max(0, face.originX - padX);
  const sy = Math.max(0, face.originY - padY);
  const sw = Math.min(video.videoWidth - sx, face.width + padX * 2);
  const sh = Math.min(video.videoHeight - sy, face.height + padY * 2);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw));
  canvas.height = Math.max(1, Math.round(sh));
  canvas.getContext('2d').drawImage(video, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  canvas.toBlob(async blob => {
    if (!blob) return showToast('Gesichtsausschnitt konnte nicht gespeichert werden.');
    try {
      const assetId = await saveAsset(blob);
      const faceRecord = { id: nowId(), assetId, name: `Monster ${String((state.savedFaces?.length || 0) + 1).padStart(2, '0')}`, createdAt: new Date().toISOString() };
      state.savedFaces ||= [];
      state.savedFaces.unshift(faceRecord);
      persist();
      addEvidence('Gesichtsscan', `${faceRecord.name} · als Monster markiert`, 'Erkanntes Gesicht manuell als Monster gespeichert · Ausschnitt bleibt lokal · keine automatische Identifizierung', assetId, { targetId: faceRecord.id });
      render();
      showToast('Gesichtsausschnitt als Monster lokal gespeichert. Keine Wiedererkennung.');
    } catch { showToast('Gesichtsausschnitt konnte lokal nicht gespeichert werden.'); }
  }, 'image/jpeg', .88);
}

async function forgetFace(id) {
  const item = (state.savedFaces || []).find(face => face.id === id);
  if (!item) return;
  try {
    await deleteAsset(item.assetId);
    state.savedFaces = state.savedFaces.filter(face => face.id !== id);
    persist();
    render();
    showToast('Gespeichertes Gesichtsbild von diesem Gerät entfernt.');
  } catch { showToast('Gesichtsbild konnte nicht aus dem lokalen Speicher entfernt werden.'); }
}

function updateRandomGhost() {
  const entity = document.querySelector('[data-random-entity]');
  if (!entity) return;
  const now = Date.now();
  if (!cameraStream?.active || !['scanner', 'tracking'].includes(state.page)) { entity.hidden = true; return; }
  if (randomGhostHideAt && now >= randomGhostHideAt) {
    entity.hidden = true;
    randomGhostHideAt = 0;
    randomGhostSpawnAt = now + 1900 + Math.random() * 5100;
  }
  if (!randomGhostHideAt && now >= randomGhostSpawnAt) {
    entity.style.left = `${25 + Math.random() * 50}%`;
    entity.style.top = `${27 + Math.random() * 38}%`;
    entity.hidden = false;
    randomGhostHideAt = now + 1400 + Math.random() * 1900;
  }
}

function saveRandomEntity() {
  if (!cameraStream?.active || !randomGhostHideAt || Date.now() >= randomGhostHideAt) return showToast('Warte auf die nächste zufällige Erscheinung im Kamerabild.');
  const entity = document.querySelector('[data-random-entity]');
  const place = entity ? `${Math.round(parseFloat(entity.style.left))}% / ${Math.round(parseFloat(entity.style.top))}% im Bild` : 'Position im Kamerabild';
  addEvidence('Auffälligkeit', 'Simuliertes Ziel als Monster markiert', `${place} · zufälliger Kameraeffekt · kein echter Geisternachweis`);
  entity.hidden = true;
  randomGhostHideAt = 0;
  randomGhostSpawnAt = Date.now() + 2600 + Math.random() * 5800;
  showToast('Simuliertes Monster als Fund protokolliert.');
}

function logTemperature() {
  const input = document.querySelector('#temperature-input');
  const value = Number(input?.value);
  if (!input || input.value.trim() === '' || !Number.isFinite(value) || value < -50 || value > 100) return showToast('Gib einen Wert zwischen −50 und 100 °C ein.');
  state.temperatureC = Math.round(value * 10) / 10;
  persist();
  addEvidence('Temperaturmessung', `Temperatur ${state.temperatureC.toFixed(1)} °C`, 'Manuell von einem externen Thermometer eingetragen · nicht vom iPhone gemessen');
  document.querySelectorAll('[data-live="temp"]').forEach(node => node.textContent = state.temperatureC.toFixed(1));
  input.value = '';
  showToast('Extern gemessene Temperatur lokal gespeichert.');
}

async function captureSnapshot() {
  const video = document.querySelector('#camera-feed');
  if (!cameraStream || !video?.videoWidth) return showToast('Aktiviere zuerst die Kamera und warte auf das Livebild.');
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d');
  context.drawImage(video, 0, 0, canvas.width, canvas.height);
  canvas.toBlob(async blob => {
    if (!blob) return showToast('Snapshot konnte nicht erstellt werden.');
    try {
      const assetId = await saveAsset(blob);
      addEvidence('Foto', 'Kamera-Snapshot', 'Echtes Kamerabild · Analyseoverlay nicht mitgespeichert', assetId);
      playEffect(680);
      showToast('Snapshot in der aktuellen Ermittlungsakte gespeichert.');
    } catch { showToast('Snapshot-Speicherung ist fehlgeschlagen.'); }
  }, 'image/jpeg', .88);
}

async function ensureAudioContext() {
  const Context = window.AudioContext || window.webkitAudioContext;
  if (!Context) throw new Error('Web Audio wird in diesem Browser nicht unterstützt.');
  if (!audioContext || audioContext.state === 'closed') audioContext = new Context();
  if (audioContext.state === 'suspended') await audioContext.resume();
  return audioContext;
}

async function connectMicrophone() {
  if (microphoneStream?.active) return;
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('Mikrofonzugriff braucht HTTPS und einen kompatiblen Browser.');
  microphoneStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false });
  const context = await ensureAudioContext();
  microphoneSource = context.createMediaStreamSource(microphoneStream);
  analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = .68;
  microphoneSource.connect(analyser);
  if (!audioFrame) audioFrame = requestAnimationFrame(audioLoop);
}

function releaseMicrophone() {
  microphoneStream?.getTracks().forEach(track => track.stop());
  microphoneSource?.disconnect();
  microphoneStream = null;
  microphoneSource = null;
  analyser = null;
  if (audioFrame) cancelAnimationFrame(audioFrame);
  audioFrame = null;
  updateAudioReadouts(null);
}

function measureAudio() {
  if (!analyser) return null;
  const floatData = new Float32Array(analyser.fftSize);
  const timeData = new Uint8Array(analyser.fftSize);
  analyser.getFloatTimeDomainData(floatData);
  analyser.getByteTimeDomainData(timeData);
  let sum = 0;
  for (const sample of floatData) sum += sample * sample;
  const rms = Math.sqrt(sum / floatData.length);
  const db = rms > 0.00000003 ? Math.max(-90, Math.min(0, 20 * Math.log10(rms))) : -90;
  const frequencyData = new Uint8Array(analyser.frequencyBinCount);
  analyser.getByteFrequencyData(frequencyData);
  const nyquist = (audioContext?.sampleRate || 44100) / 2;
  const band = (low, high) => {
    const start = Math.max(0, Math.floor(low / nyquist * frequencyData.length));
    const end = Math.min(frequencyData.length, Math.max(start + 1, Math.ceil(high / nyquist * frequencyData.length)));
    let total = 0;
    for (let i = start; i < end; i++) total += frequencyData[i];
    return Math.round(total / Math.max(1, end - start) / 255 * 100);
  };
  return { db, level: Math.min(1, rms * 6), low: band(20, 250), mid: band(250, 2000), high: band(2000, 8000), timeData, frequencyData };
}

function audioLoop() {
  const measurement = measureAudio();
  updateAudioReadouts(measurement);
  if (state.page === 'evp') drawWaveform(measurement?.timeData);
  if (state.page === 'sound') updateSpectrum(measurement);
  if (soundMonitoring && measurement && measurement.db > -28 && Date.now() - lastPeakLog > 8000) {
    lastPeakLog = Date.now();
    addEvidence('Geräuschspitze', 'Ungewöhnliche Geräuschspitze', `Mikrofonpeak bei ${measurement.db.toFixed(1)} dBFS · Frequenzwerte lokal analysiert`);
    if (state.page === 'sound') render();
    if (state.settings.effects) playEffect(880, .09);
  }
  if (microphoneStream?.active) audioFrame = requestAnimationFrame(audioLoop);
  else audioFrame = null;
}

function updateAudioReadouts(measurement) {
  const dbText = measurement ? measurement.db.toFixed(1) : '—';
  document.querySelectorAll('[data-live="db"], [data-live="db-number"]').forEach(node => { node.textContent = dbText; });
  document.querySelectorAll('[data-live-width="mic-level"]').forEach(node => { node.style.width = `${Math.max(0, (measurement?.level || 0) * 100)}%`; });
  document.querySelectorAll('[data-live-pos="db"]').forEach(node => { node.style.marginLeft = `${measurement ? Math.max(2, Math.min(98, (measurement.db + 90) / 90 * 100)) : 3}%`; });
  document.querySelectorAll('[data-live="mic-status"]').forEach(node => { node.textContent = microphoneStream?.active ? 'LIVE INPUT' : 'INAKTIV'; });
}

function updateSpectrum(measurement) {
  if (!measurement) return;
  for (const key of ['low','mid','high']) {
    const value = measurement[key];
    const valueNode = document.querySelector(`[data-band-value="${key}"]`);
    if (valueNode) valueNode.textContent = `${value}%`;
    const bars = document.querySelector(`[data-band="${key}"]`);
    if (!bars) continue;
    [...bars.children].forEach((bar, index) => {
      const wobble = Math.random() * Math.min(value, 16);
      bar.style.height = `${Math.max(4, Math.min(100, value * (.25 + Math.random() * .85) + wobble + (index % 5) * 1.5))}%`;
    });
  }
}

function drawWaveform(timeData) {
  const canvas = document.querySelector('#waveform');
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(1, Math.floor(rect.width * devicePixelRatio));
  const height = Math.max(1, Math.floor(rect.height * devicePixelRatio));
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  const context = canvas.getContext('2d');
  context.clearRect(0, 0, width, height);
  context.strokeStyle = 'rgba(61,220,230,.09)';
  context.lineWidth = Math.max(1, devicePixelRatio);
  for (let row = 1; row < 4; row++) { context.beginPath(); context.moveTo(0, height * row / 4); context.lineTo(width, height * row / 4); context.stroke(); }
  context.beginPath();
  context.strokeStyle = '#3ddce6';
  context.lineWidth = Math.max(1.2, devicePixelRatio * 1.25);
  const fallbackPhase = Date.now() / 420;
  for (let x = 0; x < width; x++) {
    const offset = timeData ? Math.floor(x / width * timeData.length) : 0;
    const sample = timeData ? (timeData[offset] - 128) / 128 : Math.sin(x / width * Math.PI * 8 + fallbackPhase) * .028;
    const y = height / 2 + sample * height * .38;
    if (x === 0) context.moveTo(x, y); else context.lineTo(x, y);
  }
  context.stroke();
  if (!timeData && recorder?.state !== 'recording') return;
}

async function startRecording() {
  if (!window.MediaRecorder) return showToast('Audioaufnahme wird in diesem Browser nicht unterstützt.');
  try {
    await connectMicrophone();
    const type = ['audio/mp4;codecs=mp4a.40.2','audio/mp4','audio/webm;codecs=opus','audio/webm'].find(candidate => MediaRecorder.isTypeSupported?.(candidate));
    recorder = type ? new MediaRecorder(microphoneStream, { mimeType: type }) : new MediaRecorder(microphoneStream);
    recordingChunks = [];
    recordingStarted = Date.now();
    recorder.ondataavailable = event => { if (event.data?.size) recordingChunks.push(event.data); };
    recorder.onstop = async () => {
      const duration = (Date.now() - recordingStarted) / 1000;
      const blob = new Blob(recordingChunks, { type: recorder.mimeType || 'audio/webm' });
      clearInterval(recordingTimer);
      recordingTimer = null;
      releaseMicrophone();
      if (blob.size) {
        try {
          const assetId = await saveAsset(blob);
          const item = { id: nowId(), assetId, name: `EVP Aufnahme ${String(state.recordings.length + 1).padStart(2,'0')}`, createdAt: new Date(recordingStarted).toISOString(), duration: Math.max(1, duration), mimeType: blob.type };
          state.recordings.unshift(item);
          persist();
          addEvidence('Audioaufnahme', item.name, `${formatDuration(duration)} · Mikrofonaufnahme`, assetId, { duration: Math.max(1,duration) });
          showToast('Audioaufnahme und Zeitstempel in der Ermittlungsakte gespeichert.');
        } catch { showToast('Aufnahme erstellt, aber lokales Speichern ist fehlgeschlagen.'); }
      }
      render();
    };
    recorder.start(500);
    document.querySelectorAll('[data-action="record"]').forEach(button => button.disabled = true);
    document.querySelectorAll('[data-action="stop-recording"], [data-action="mark-audio"]').forEach(button => button.disabled = false);
    document.querySelectorAll('[data-live="rec-status"]').forEach(node => node.textContent = '● AUFNAHME LÄUFT');
    recordingTimer = setInterval(() => document.querySelectorAll('[data-live="rec-time"]').forEach(node => node.textContent = formatDuration((Date.now() - recordingStarted) / 1000)), 250);
    if (state.page === 'alice') showToast('Mikrofonaufnahme gestartet.');
    else showToast('EVP-Aufnahme läuft.');
    drawWaveform();
  } catch (error) {
    releaseMicrophone();
    showToast(error.name === 'NotAllowedError' ? 'Mikrofonzugriff wurde nicht freigegeben.' : error.message || 'Mikrofon konnte nicht gestartet werden.');
  }
}

function stopRecording() {
  if (recorder?.state === 'recording') recorder.stop();
}

function markAudio() {
  if (recorder?.state !== 'recording') return showToast('Starte zuerst eine Audioaufnahme.');
  addEvidence('Auffälligkeit', 'Audioauffälligkeit markiert', `Manuelle Markierung bei ${formatDuration((Date.now() - recordingStarted) / 1000)} der laufenden Aufnahme`);
  if (state.settings.effects) playEffect(760, .08);
  showToast('Zeitpunkt im Ermittlungslog markiert.');
}

async function startSoundMonitor() {
  try {
    await connectMicrophone();
    soundMonitoring = true;
    render();
    showToast('Mikrofonüberwachung aktiv. Frequenz- und Pegeldaten sind live.');
  } catch (error) {
    showToast(error.name === 'NotAllowedError' ? 'Mikrofonzugriff wurde nicht freigegeben.' : error.message || 'Mikrofon konnte nicht gestartet werden.');
  }
}

function stopSoundMonitor() {
  soundMonitoring = false;
  if (recorder?.state !== 'recording') releaseMicrophone();
  render();
}

function makeNoiseSource(context, destination) {
  const buffer = context.createBuffer(1, context.sampleRate * 2, context.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * .36;
  const source = context.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  source.connect(destination);
  source.start();
  return source;
}

async function startSpiritBox() {
  try {
    const context = await ensureAudioContext();
    const master = context.createGain();
    master.gain.value = .1;
    master.connect(context.destination);
    const oscillator = context.createOscillator();
    oscillator.type = 'sawtooth';
    oscillator.frequency.value = 230;
    const filter = context.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 580;
    filter.Q.value = .55;
    const toneGain = context.createGain(); toneGain.gain.value = .14;
    oscillator.connect(filter).connect(toneGain).connect(master);
    const noiseGain = context.createGain(); noiseGain.gain.value = .2;
    const noiseFilter = context.createBiquadFilter(); noiseFilter.type = 'highpass'; noiseFilter.frequency.value = 1050;
    noiseFilter.connect(noiseGain).connect(master);
    const noise = makeNoiseSource(context, noiseFilter);
    oscillator.start();
    spirit = { master, oscillator, filter, toneGain, noise, noiseFilter, noiseGain };
    spiritTimer = setInterval(() => {
      spiritFrequency = 100 + Math.random() * 1100;
      const value = (spiritFrequency / 1000).toFixed(3);
      document.querySelectorAll('[data-live="spirit-frequency"]').forEach(node => node.textContent = value);
      if (spirit) {
        spirit.oscillator.frequency.setTargetAtTime(90 + spiritFrequency * .65, context.currentTime, .035);
        spirit.filter.frequency.setTargetAtTime(350 + spiritFrequency * .85, context.currentTime, .04);
        spirit.noiseGain.gain.setTargetAtTime(.08 + Math.random() * .26, context.currentTime, .035);
      }
    }, 120);
    render();
    showToast('Simulierte Frequenzsuche gestartet. Kein echter Radioempfang.');
  } catch (error) { showToast(error.message || 'Audioausgabe ist nicht verfügbar.'); }
}

function stopSpiritBox() {
  clearInterval(spiritTimer); spiritTimer = null;
  if (spirit) {
    try { spirit.oscillator.stop(); spirit.noise.stop(); spirit.master.disconnect(); } catch {}
  }
  spirit = null;
  render();
}

function updateRemPodUI() {
  document.querySelectorAll('[data-live="rempod-status"]').forEach(node => node.textContent = remPodStatus);
  document.querySelectorAll('[data-live="rempod-level"]').forEach(node => node.textContent = `${remPodLevel} / 5`);
  document.querySelectorAll('[data-rem-light]').forEach(node => node.classList.toggle('active', Number(node.dataset.remLight) <= remPodLevel));
  document.querySelectorAll('.rempod-console').forEach(node => {
    node.classList.toggle('red-alert', remPodLevel === 5);
    node.classList.toggle('signal-active', remPodLevel > 0);
  });
}

function prepareRemPodMusicCue() {
  if (!state.settings.ambience) return;
  if (remPodCue) {
    remPodCue.pause();
    remPodCue.currentTime = 0;
  } else {
    remPodCue = new Audio('./assets/field-ambience.wav');
    remPodCue.loop = false;
    remPodCue.preload = 'auto';
  }
  remPodCue.volume = 0;
  remPodCue.play().catch(() => {});
}

function playRemPodMusicCue() {
  if (!state.settings.ambience) return;
  if (remPodCueTimer) clearTimeout(remPodCueTimer);
  if (!remPodCue) prepareRemPodMusicCue();
  remPodCue.currentTime = 0;
  remPodCue.volume = .46;
  if (remPodCue.paused) remPodCue.play().catch(() => showToast('Der Musikhinweis konnte nicht abgespielt werden.'));
  remPodCueTimer = setTimeout(() => {
    remPodCue?.pause();
    if (remPodCue) remPodCue.currentTime = 0;
  }, 4600);
  playEffect(92, .68);
}

function completeRemPodPass(question) {
  const entry = { question, at: new Date().toISOString(), music: Boolean(state.settings.ambience) };
  state.remPodLog = [entry, ...(state.remPodLog || [])].slice(0, 80);
  persist();
  const detail = `Frage: ${question} · simulierte Lichtpassage bis ROT · Atmosphärenhinweis ${state.settings.ambience ? 'ausgelöst' : 'deaktiviert'}`;
  if (session()) addEvidence('REM-Pod', 'REM Pod · simulierte Passage', detail);
  remPodStatus = 'PASSAGE VORBEI · SIMULIERT';
  remPodLevel = 0;
  updateRemPodUI();
  if (state.page === 'rempod') render();
  showToast('Simulierte Lichtpassage im Need-to-Know-Protokoll gespeichert.');
}

function runRemPodPass(question) {
  clearInterval(remPodInterval);
  const levels = [1, 2, 3, 4, 5, 4, 3, 2, 1, 0];
  let step = 0;
  remPodInterval = setInterval(() => {
    remPodLevel = levels[step];
    remPodStatus = remPodLevel === 5 ? 'ROT · STÄRKSTES SIGNAL · SIMULIERT' : remPodLevel ? `PASSAGE · ${remPodLights[remPodLevel - 1][0]} · SIMULIERT` : 'PASSAGE VORBEI · SIMULIERT';
    updateRemPodUI();
    if (remPodLevel === 5) playRemPodMusicCue();
    step += 1;
    if (step >= levels.length) {
      clearInterval(remPodInterval);
      remPodInterval = null;
      completeRemPodPass(question);
    }
  }, 410);
}

function askRemPod() {
  const input = document.querySelector('#rempod-question');
  const question = input?.value.trim();
  if (!question) return showToast('Schreib zuerst eine Frage in das Feld.');
  clearTimeout(remPodTimer);
  clearInterval(remPodInterval);
  remPodQuestion = question;
  remPodLevel = 0;
  remPodStatus = 'FRAGE GESTELLT · WARTE AUF SIMULIERTE PASSAGE';
  updateRemPodUI();
  prepareRemPodMusicCue();
  showToast('Frage notiert. Warte auf eine simulierte Lichtpassage …');
  remPodTimer = setTimeout(() => runRemPodPass(question), 1500 + Math.random() * 1700);
}

function askAlice() {
  const input = document.querySelector('#alice-question');
  const question = input?.value.trim();
  if (!question) return showToast('Schreib zuerst eine Frage in das Feld.');
  clearTimeout(aliceAnswerTimer);
  aliceQuestion = question;
  aliceScanning = true;
  render();
  aliceAnswerTimer = setTimeout(() => {
    const recent = new Set((state.aliceWordLog || []).slice(0, 20).map(item => item.word.toLocaleLowerCase('de-DE')));
    const choices = aliceVocabulary.filter(word => !recent.has(word.toLocaleLowerCase('de-DE')));
    const word = choices[Math.floor(Math.random() * choices.length)] || aliceVocabulary[Math.floor(Math.random() * aliceVocabulary.length)];
    const answer = { question, word, at: new Date().toISOString() };
    state.aliceWordLog = [answer, ...(state.aliceWordLog || [])].slice(0, 80);
    aliceScanning = false;
    persist();
    if (session()) addEvidence('Alice-Antwort', `Alice Box · ${word}`, `Frage: ${question} · simulierte Zufallsausgabe: ${word}`);
    if (state.page === 'alice') render();
    playEffect(525, .16);
    showToast(`Alice Box: „${word}“ · simulierte Zufallsausgabe`);
  }, 520 + Math.random() * 440);
}

function speakAliceAnswer() {
  const answer = state.aliceWordLog?.[0]?.word;
  if (!answer) return showToast('Stell zuerst eine Frage.');
  if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) return showToast('Sprachausgabe ist in diesem Browser nicht verfügbar.');
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(answer);
  utterance.lang = 'de-DE';
  utterance.rate = .82;
  utterance.pitch = .78;
  window.speechSynthesis.speak(utterance);
}

function playEffect(frequency = 700, duration = .12) {
  if (!state.settings.effects) return;
  ensureAudioContext().then(context => {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine'; oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(.045, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(.001, context.currentTime + duration);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(); oscillator.stop(context.currentTime + duration);
  }).catch(() => {});
}

function syncAmbient() {
  const shouldPlay = state.settings.ambience && ['scanner','tracking'].includes(state.page);
  if (!ambientAudio) {
    ambientAudio = new Audio('./assets/field-ambience.wav');
    ambientAudio.loop = true;
    ambientAudio.volume = .2;
  }
  if (shouldPlay) ambientAudio.play().catch(() => {});
  else ambientAudio.pause();
}

function updateLiveUI() {
  document.querySelectorAll('#system-clock').forEach(node => node.textContent = clockLabel(new Date()));
  activityValue = Math.max(7, Math.min(91, activityValue + (Math.random() * 12 - 5.5)));
  emfValue = Math.max(.03, Math.min(1.8, emfValue + (Math.random() * .11 - .05)));
  document.querySelectorAll('[data-live="activity"]').forEach(node => node.textContent = `${Math.round(activityValue)}${node.textContent.includes('%') ? '%' : ''}`);
  document.querySelectorAll('[data-live="signal"]').forEach(node => node.textContent = `${Math.round(activityValue)}%`);
  document.querySelectorAll('[data-live="emf"]').forEach(node => node.textContent = emfValue.toFixed(2));
  document.querySelectorAll('[data-live-width="activity"]').forEach(node => node.style.width = `${activityValue}%`);
  document.querySelectorAll('[data-live="camera-status"]').forEach(node => node.textContent = cameraStream ? 'LIVE PREVIEW' : 'WAITING FOR CAMERA');
  document.querySelectorAll('[data-live="motion"]').forEach(node => node.textContent = motionValue == null ? '—' : motionValue.toFixed(2));
  document.querySelectorAll('[data-live="temp"]').forEach(node => node.textContent = state.temperatureC == null ? '—' : Number(state.temperatureC).toFixed(1));
  updateRandomGhost();
  if (state.page === 'faces' && faceScanActive && faceLoopHandle == null) faceScanLoop();
  if (state.page === 'evp' && recorder?.state !== 'recording') drawWaveform();
}

function requestMotion() {
  if (!('DeviceMotionEvent' in window)) return showToast('Dieser Browser stellt keinen Bewegungssensor bereit.');
  const begin = () => {
    window.addEventListener('devicemotion', onMotion);
    motionPermission = 'granted';
    showToast('Bewegungsdaten werden vom Gerät gelesen.');
  };
  if (typeof DeviceMotionEvent.requestPermission === 'function') {
    DeviceMotionEvent.requestPermission().then(result => {
      if (result === 'granted') begin(); else { motionPermission = 'denied'; showToast('Bewegungssensor wurde nicht freigegeben.'); }
    }).catch(() => showToast('Bewegungssensor konnte nicht aktiviert werden.'));
  } else begin();
}

function onMotion(event) {
  const acceleration = event.accelerationIncludingGravity || event.acceleration;
  if (!acceleration) return;
  const x = acceleration.x || 0, y = acceleration.y || 0, z = acceleration.z || 0;
  motionValue = Math.sqrt(x*x + y*y + z*z);
  document.querySelectorAll('[data-live="motion"]').forEach(node => node.textContent = motionValue.toFixed(2));
}

function logAnomaly() {
  const level = Math.round(activityValue);
  const reading = microphoneStream?.active ? `Mikrofon ${document.querySelector('[data-live="db"]')?.textContent || 'live'}` : 'kein aktiver Mikrofoninput';
  addEvidence('Auffälligkeit', `Manuelle Auffälligkeit · ${level}%`, `Aktivitätsindex simuliert (${level}%) · ${reading} · EMF-Simulation ${emfValue.toFixed(2)} mG`);
  playEffect(860, .13);
  showToast('Auffälligkeit als Simulation gekennzeichnet und protokolliert.');
}

function navigate(page) {
  const previous = state.page;
  if (previous !== page) {
    if (previous === 'evp' && page !== 'evp' && recorder?.state === 'recording') recorder.stop();
    if (['scanner','tracking','faces'].includes(previous) && !['scanner','tracking','faces'].includes(page)) {
      cameraStream?.getTracks().forEach(track => track.stop()); cameraStream = null;
    }
    if (previous === 'faces' && page !== 'faces') {
      cameraStream?.getTracks().forEach(track => track.stop()); cameraStream = null;
      faceScanActive = false;
      faceDetections = [];
      if (faceLoopHandle) cancelAnimationFrame(faceLoopHandle);
      faceLoopHandle = null;
      faceConsentGranted = false;
    }
    if (previous === 'sound' && page !== 'sound' && soundMonitoring) { soundMonitoring = false; if (recorder?.state !== 'recording') releaseMicrophone(); }
    if (previous === 'spirit' && page !== 'spirit' && spirit) { clearInterval(spiritTimer); spiritTimer = null; try { spirit.oscillator.stop(); spirit.noise.stop(); } catch {} spirit = null; }
    if (previous === 'alice' && page !== 'alice' && aliceScanning) { clearTimeout(aliceAnswerTimer); aliceScanning = false; }
    if (previous === 'rempod' && page !== 'rempod') {
      clearTimeout(remPodTimer);
      clearInterval(remPodInterval);
      remPodTimer = null;
      remPodInterval = null;
      remPodLevel = 0;
      if (remPodCueTimer) clearTimeout(remPodCueTimer);
      remPodCue?.pause();
      remPodStatus = 'BEREIT · FRAGE STELLEN';
    }
  }
  state.page = page;
  persist();
  render();
  syncAmbient();
  if (['scanner','tracking'].includes(page) && state.settings.ambience) playEffect(130, .32);
  randomGhostSpawnAt = Date.now() + 1200 + Math.random() * 2300;
}

async function playAsset(assetId, download = false, filename = 'ghost-activity-evidence') {
  try {
    const blob = await loadAsset(assetId);
    if (!blob) return showToast('Dieser lokale Beleg wurde im Browser nicht gefunden.');
    const url = URL.createObjectURL(blob);
    if (download) {
      const extension = blob.type.startsWith('image/') ? 'jpg' : blob.type.includes('mp4') ? 'm4a' : 'webm';
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename.replace(/[^\p{L}\p{N} _.-]/gu, '') + `.${extension}`; anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1200);
    } else if (blob.type.startsWith('image/')) {
      const overlay = document.createElement('div'); overlay.className = 'asset-viewer'; overlay.innerHTML = `<button aria-label="Schließen">×</button><img src="${url}" alt="Gespeicherter Kamera-Snapshot">`;
      overlay.addEventListener('click', () => { overlay.remove(); URL.revokeObjectURL(url); }); document.body.appendChild(overlay);
    } else {
      const audio = new Audio(url); audio.play().catch(() => showToast('Audio konnte nicht abgespielt werden.'));
      audio.onended = () => URL.revokeObjectURL(url);
    }
  } catch { showToast('Lokaler Beleg konnte nicht geöffnet werden.'); }
}

function exportLog() {
  const payload = { app: 'Ghost Activity Field Terminal', exportedAt: new Date().toISOString(), note: 'Medien liegen separat lokal in der Browser-Datenbank. Simulierte und echte Werte sind in den Einträgen gekennzeichnet.', investigations: state.investigations, recordings: state.recordings.map(({ assetId, ...recording }) => recording) };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = `ghost-activity-log-${new Date().toISOString().slice(0,10)}.json`; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('Untersuchungsmetadaten als JSON exportiert. Medien werden nicht in den JSON-Export eingebettet.');
}

function toggleSetting(setting) {
  state.settings[setting] = !state.settings[setting];
  persist();
  render();
  syncAmbient();
  showToast(`${setting === 'ambience' ? 'Atmosphäre' : 'Audioeffekte'} ${state.settings[setting] ? 'aktiviert' : 'deaktiviert'}.`);
}

root.addEventListener('click', async event => {
  const pageButton = event.target.closest('[data-page]');
  if (pageButton) { navigate(pageButton.dataset.page); return; }
  const openButton = event.target.closest('[data-open-investigation]');
  if (openButton) { state.openInvestigationId = openButton.dataset.openInvestigation; state.page = 'history-detail'; render(); persist(); return; }
  const playButton = event.target.closest('[data-play-asset]');
  if (playButton) { await playAsset(playButton.dataset.playAsset); return; }
  const downloadButton = event.target.closest('[data-download-asset]');
  if (downloadButton) { await playAsset(downloadButton.dataset.downloadAsset, true, downloadButton.dataset.downloadName); return; }
  const viewButton = event.target.closest('[data-view-asset]');
  if (viewButton) { await playAsset(viewButton.dataset.viewAsset); return; }
  const forgetButton = event.target.closest('[data-delete-face]');
  if (forgetButton) { await forgetFace(forgetButton.dataset.deleteFace); return; }
  const settingButton = event.target.closest('[data-setting]');
  if (settingButton) { toggleSetting(settingButton.dataset.setting); return; }
  const actionButton = event.target.closest('[data-action]');
  if (!actionButton) return;
  switch (actionButton.dataset.action) {
    case 'start-investigation': {
      const item = createInvestigation();
      navigate('scanner');
      showToast(`${item.name} angelegt. Kamera bei Bedarf aktivieren.`);
      break;
    }
    case 'toggle-camera': cameraStream ? stopCamera() : await startCamera(); break;
    case 'toggle-face-scan': faceScanActive ? stopFaceScan() : await startFaceScan(); break;
    case 'save-face-monster': await saveDetectedFaceAsMonster(); break;
    case 'save-random-entity': saveRandomEntity(); break;
    case 'ask-rempod': askRemPod(); break;
    case 'log-temperature': logTemperature(); break;
    case 'capture': await captureSnapshot(); break;
    case 'log-anomaly': logAnomaly(); break;
    case 'toggle-ambience': toggleSetting('ambience'); break;
    case 'toggle-effects': toggleSetting('effects'); break;
    case 'request-motion': requestMotion(); break;
    case 'record': await startRecording(); break;
    case 'stop-recording': stopRecording(); break;
    case 'mark-audio': markAudio(); break;
    case 'toggle-monitor': soundMonitoring ? stopSoundMonitor() : await startSoundMonitor(); break;
    case 'toggle-spirit': spirit ? stopSpiritBox() : await startSpiritBox(); break;
    case 'spirit-mark': addEvidence('Auffälligkeit', 'Spirit-Box-Signal manuell markiert', `${spiritFrequency ? `${spiritFrequency.toFixed(3)} MHz` : 'Frequenzscan bereit'} · generiertes Signal, kein Radioempfang`); showToast('Signalmarkierung gespeichert.'); break;
    case 'alice-ask': askAlice(); break;
    case 'alice-speak': speakAliceAnswer(); break;
    case 'export-log': exportLog(); break;
    case 'back-history': navigate('history'); break;
    case 'resume-investigation': state.currentId = actionButton.dataset.id; navigate('scanner'); showToast('Ermittlungsakte fortgesetzt.'); break;
  }
});

root.addEventListener('input', event => {
  if (event.target.id === 'alice-question') aliceQuestion = event.target.value;
  if (event.target.id === 'rempod-question') remPodQuestion = event.target.value;
  if (event.target.id === 'face-consent') {
    faceConsentGranted = event.target.checked;
    if (!faceConsentGranted && faceScanActive) stopFaceScan();
  }
});

root.addEventListener('keydown', event => {
  if (event.key !== 'Enter') return;
  if (event.target.id === 'alice-question') { event.preventDefault(); askAlice(); }
  if (event.target.id === 'rempod-question') { event.preventDefault(); askRemPod(); }
});

window.addEventListener('beforeinstallprompt', event => {
  event.preventDefault();
  installedPrompt = event;
});
window.addEventListener('pagehide', () => {
  cameraStream?.getTracks().forEach(track => track.stop());
  if (soundMonitoring) releaseMicrophone();
});

if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('./sw.js').catch(() => {});
render();
setInterval(updateLiveUI, 850);
syncAmbient();
