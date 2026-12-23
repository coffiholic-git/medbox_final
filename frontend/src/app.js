import jsQR from "jsqr";
import "./styles.css";

const apiBase = import.meta.env.VITE_API_BASE_URL || "";
const $ = (id) => document.getElementById(id);
const titles = { dashboard: "Dashboard", generate: "Generate QR code", scan: "Scan QR code" };
const video = $("camera-preview");

let csrfToken = null;
let records = [];
let stream = null;
let scanSession = 0;
let pendingRequest = null;
let previewTimer = null;
let openRecordId = null;

function apiUrl(path) {
  return `${apiBase}${path}`;
}

async function request(path, options = {}) {
  const method = options.method || "GET";
  const headers = new Headers(options.headers || {});
  const init = {
    method,
    credentials: "include",
    headers
  };
  if (options.body !== undefined) {
    headers.set("Content-Type", "application/json");
    init.body = JSON.stringify(options.body);
  }
  if (method !== "GET" && !options.skipCsrf && csrfToken) {
    headers.set("X-CSRF-Token", csrfToken);
  }

  const unreachable = "Cannot reach the MedBox server. Make sure the backend is running on port 8000, then reload.";
  let response;
  try {
    response = await fetch(apiUrl(path), init);
  } catch {
    throw new Error(unreachable);
  }
  let result = null;
  if (response.status !== 204) {
    const type = response.headers.get("content-type") || "";
    result = type.includes("application/json")
      ? await response.json()
      : await response.text();
  }
  if (!response.ok) {
    const detail = result && typeof result === "object"
      ? result.detail || result.error
      : null;
    const fallback = response.status >= 500
      ? unreachable
      : "The request could not be completed.";
    const error = new Error(typeof detail === "string" ? detail : fallback);
    error.status = response.status;
    throw error;
  }
  return result;
}

function setMessage(element, text, isError) {
  element.textContent = text;
  element.hidden = !text;
  element.classList.toggle("message-error", Boolean(isError));
  element.classList.toggle("message-success", !isError);
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(text, onClick) {
  const node = element("button", "button button-secondary", text);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

// ---- Pages ----

function currentPage() {
  const page = location.hash.slice(1);
  return titles[page] ? page : "dashboard";
}

function showPage() {
  const page = currentPage();
  stopCamera();
  $("app-message").hidden = true;
  $("page-title").textContent = titles[page];
  Object.keys(titles).forEach((name) => { $(`page-${name}`).hidden = name !== page; });
  document.querySelectorAll("[data-page]").forEach((link) => {
    link.classList.toggle("is-active", link.dataset.page === page);
  });
  setMessage($("scan-message"), "");
}

function showLogin(message = "") {
  stopCamera();
  csrfToken = null;
  records = [];
  pendingRequest = null;
  renderRecords();
  $("new-code").replaceChildren();
  if ($("medicine-dialog").open) $("medicine-dialog").close();
  $("app").hidden = true;
  $("login-shell").hidden = false;
  setMessage($("login-message"), message, true);
}

async function showApp(profile) {
  csrfToken = profile.csrf_token || csrfToken;
  $("login-shell").hidden = true;
  $("app").hidden = false;
  $("profile-menu").hidden = true;
  $("signed-in-user").textContent = profile.username;
  $("profile-name").textContent = profile.username;
  $("avatar").textContent = profile.username.charAt(0).toUpperCase();
  $("dimension-limits").textContent =
    `${profile.min_dimension_mm}–${profile.max_dimension_mm} mm per side. The QR stays square.`;
  [$("width-mm"), $("height-mm")].forEach((input) => {
    input.min = profile.min_dimension_mm;
    input.max = profile.max_dimension_mm;
  });
  showPage();
  updatePreview();
  try {
    await loadRecords();
  } catch (error) {
    setMessage($("app-message"), error.message, true);
  }
}

// ---- Records ----

async function loadRecords() {
  records = await request("/api/qr");
  renderRecords();
}

function downloadPng(record) {
  const image = new Image();
  image.onload = () => {
    // 300 dpi, so the PNG prints at the chosen physical size.
    const canvas = document.createElement("canvas");
    canvas.width = Math.round((record.width_mm / 25.4) * 300);
    canvas.height = Math.round((record.height_mm / 25.4) * 300);
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    const link = document.createElement("a");
    link.href = canvas.toDataURL("image/png");
    link.download = `medbox-qr-${record.id}.png`;
    link.click();
  };
  image.onerror = () => setMessage($("app-message"), "The PNG could not be created.", true);
  image.src = apiUrl(record.image_url);
}

function recordRow(record, canEdit = false) {
  const row = element("article", "record-row");

  const image = element("img");
  image.src = apiUrl(record.image_url);
  image.alt = `QR code ${record.id}`;
  image.loading = "lazy";

  const info = element("div", "record-info");
  const name = element("strong", "", record.medicine?.name || "No medicine details yet");
  if (!record.medicine) name.classList.add("is-pending");
  const created = new Date(record.created_at).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  });
  info.append(
    name,
    element("code", "", record.id),
    element("small", "", `${record.width_mm} × ${record.height_mm} mm · ${created}`)
  );

  const actions = element("div", "record-actions");
  const svg = element("a", "button button-secondary", "SVG");
  svg.href = apiUrl(record.download_url);
  const print = element("a", "button button-secondary", "Print");
  print.href = `/print.html?id=${encodeURIComponent(record.id)}`;
  print.target = "_blank";
  print.rel = "noopener";
  if (canEdit) {
    actions.append(button(record.medicine ? "Edit details" : "Add details", () => openMedicine(record)));
  }
  actions.append(
    svg,
    button("PNG", () => downloadPng(record)),
    print
  );

  row.append(image, info, actions);
  return row;
}

// "2026-12-23" becomes "23-12-2026"; empty values show a dash.
function formatDate(value) {
  return value ? value.split("-").reverse().join("-") : "—";
}

function tableRow(record, index) {
  // Reuse the list row's image and buttons, laid out as table cells.
  const parts = recordRow(record, true);
  const row = element("tr");
  const name = element("td", "", record.medicine?.name || "Not filled");
  if (!record.medicine) name.classList.add("is-pending");
  const cells = [
    element("td", "", String(index + 1)),
    element("td"),
    element("td"),
    name,
    element("td", "", record.medicine?.manufacturer || "—"),
    element("td", "", record.medicine?.batch_number || "—"),
    element("td", "date-cell", formatDate(record.medicine?.manufacture_date)),
    element("td", "date-cell", formatDate(record.medicine?.expiry_date)),
    element("td", "", `${record.width_mm} × ${record.height_mm}`),
    element("td", "", new Date(record.created_at).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short"
    })),
    element("td")
  ];
  cells[1].append(parts.querySelector("img"));
  cells[2].append(element("code", "", record.id));
  cells[10].append(parts.querySelector(".record-actions"));
  row.append(...cells);
  return row;
}

function fillTable(body, list) {
  body.replaceChildren(...list.map(tableRow));
  if (!list.length) {
    const cell = element("td", "empty-state", "No QR codes yet.");
    cell.colSpan = 11;
    const row = element("tr");
    row.append(cell);
    body.append(row);
  }
}

function fillList(container, list, emptyText) {
  container.replaceChildren(...list.map((record) => recordRow(record)));
  if (!list.length) container.append(element("p", "empty-state", emptyText));
}

function localDate(value) {
  const date = new Date(value);
  const pad = (number) => String(number).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function filteredRecords() {
  const text = $("filter-text").value.trim().toLowerCase();
  const status = $("filter-status").value;
  const from = $("filter-from").value;
  const to = $("filter-to").value;
  return records.filter((record) => {
    const day = localDate(record.created_at);
    return (!text || `${record.id} ${record.medicine?.name || ""}`.toLowerCase().includes(text)) &&
      (!status || (status === "filled") === Boolean(record.medicine)) &&
      (!from || day >= from) &&
      (!to || day <= to);
  });
}

function renderRecords() {
  const filled = records.filter((record) => record.medicine).length;
  $("stat-total").textContent = records.length;
  $("stat-filled").textContent = filled;
  $("stat-pending").textContent = records.length - filled;
  $("profile-count").textContent = `${records.length} QR codes generated`;
  fillList($("dashboard-list"), filteredRecords(),
    records.length ? "No codes match these filters." : "No QR codes yet. Open Generate to create one.");
  fillList($("generate-list"), records, "No QR codes yet.");
  fillTable($("scan-list"), records);
}

// ---- Generate ----

function updatePreview() {
  const width = $("width-mm");
  const height = $("height-mm");
  if (!width.checkValidity() || !height.checkValidity()) return;
  const query = new URLSearchParams({ width_mm: width.value, height_mm: height.value });
  $("demo-preview").src = apiUrl(`/api/qr/preview.svg?${query}`);
}

function onSizeChanged() {
  setMessage($("generate-message"), "");
  clearTimeout(previewTimer);
  previewTimer = setTimeout(updatePreview, 200);
}

async function generateQr(event) {
  event.preventDefault();
  const size = { width_mm: $("width-mm").value, height_mm: $("height-mm").value };
  // Reuse the key when retrying the same size, so a retry cannot duplicate a code.
  if (!pendingRequest || pendingRequest.width_mm !== size.width_mm || pendingRequest.height_mm !== size.height_mm) {
    pendingRequest = { ...size, idempotency_key: crypto.randomUUID() };
  }
  $("generate-qr").disabled = true;
  try {
    const record = await request("/api/qr/generate", { method: "POST", body: pendingRequest });
    pendingRequest = null;
    setMessage($("generate-message"), "New QR code generated and saved.");
    $("new-code").replaceChildren(recordRow(record));
    await loadRecords();
  } catch (error) {
    setMessage($("generate-message"), error.message, true);
  } finally {
    $("generate-qr").disabled = false;
  }
}

// ---- Medicine details ----

function openMedicine(record) {
  stopCamera();
  openRecordId = record.id;
  const form = $("medicine-form");
  form.reset();
  Object.entries(record.medicine || {}).forEach(([key, value]) => {
    if (form.elements[key]) form.elements[key].value = value || "";
  });
  $("medicine-qr-id").textContent = record.id;
  $("medicine-message").hidden = true;
  $("medicine-dialog").showModal();
}

async function saveMedicine(event) {
  event.preventDefault();
  const body = Object.fromEntries(new FormData(event.target));
  body.manufacture_date ||= null;
  body.expiry_date ||= null;
  try {
    await request(`/api/qr/${openRecordId}/medicine`, { method: "PUT", body });
    $("medicine-dialog").close();
    await loadRecords();
    $("new-code").replaceChildren();
    if (currentPage() === "scan") setMessage($("scan-message"), "Medicine details saved.");
  } catch (error) {
    setMessage($("medicine-message"), error.message, true);
  }
}

// ---- Scan ----

function stopCamera() {
  scanSession += 1;
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  video.srcObject = null;
  video.hidden = true;
  $("stop-scan").hidden = true;
  $("start-scan").hidden = false;
}

async function openScanned(payload) {
  stopCamera();
  const match = /^MEDBOX:QR:([0-9a-f-]{36})$/i.exec(payload);
  if (!match) {
    setMessage($("scan-message"), "That is not a generated MedBox QR code.", true);
    return;
  }
  try {
    const record = await request(`/api/qr/${match[1]}`);
    setMessage($("scan-message"), "QR code recognised.");
    openMedicine(record);
  } catch (error) {
    setMessage($("scan-message"), error.message, true);
  }
}

// BarcodeDetector is missing in several browsers (including Chrome and Edge on
// Windows, and Firefox), so fall back to decoding video frames with jsQR.
async function createDetector() {
  if ("BarcodeDetector" in window) {
    try {
      const formats = await window.BarcodeDetector.getSupportedFormats();
      if (formats.includes("qr_code")) {
        return new window.BarcodeDetector({ formats: ["qr_code"] });
      }
    } catch {
      // Use the fallback below.
    }
  }
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  return {
    async detect(source) {
      const { videoWidth, videoHeight } = source;
      if (!videoWidth || !videoHeight) return [];
      const scale = Math.min(1, 800 / Math.max(videoWidth, videoHeight));
      canvas.width = Math.round(videoWidth * scale);
      canvas.height = Math.round(videoHeight * scale);
      context.drawImage(source, 0, 0, canvas.width, canvas.height);
      const frame = context.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(frame.data, frame.width, frame.height);
      return code ? [{ rawValue: code.data }] : [];
    }
  };
}

async function inspectVideo(detector, session) {
  if (session !== scanSession) return;
  if (video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
    try {
      const codes = await detector.detect(video);
      if (session !== scanSession) return;
      if (codes.length) {
        await openScanned(codes[0].rawValue);
        return;
      }
    } catch {
      stopCamera();
      setMessage($("scan-message"), "The camera could not read this code. Try again.", true);
      return;
    }
  }
  setTimeout(() => inspectVideo(detector, session), 250);
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    setMessage($("scan-message"), "The camera is not available here. Open the app on http://127.0.0.1:5173 or over HTTPS.", true);
    return;
  }
  stopCamera();
  const session = scanSession;
  $("start-scan").hidden = true;
  setMessage($("scan-message"), "Requesting camera permission…");
  try {
    const detector = await createDetector();
    const nextStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: "environment" } }
    });
    // The page may have changed while the permission prompt was open.
    if (session !== scanSession) {
      nextStream.getTracks().forEach((track) => track.stop());
      return;
    }
    stream = nextStream;
    video.srcObject = stream;
    video.hidden = false;
    $("stop-scan").hidden = false;
    await video.play();
    setMessage($("scan-message"), "Camera is on. Hold the QR code in view.");
    inspectVideo(detector, session);
  } catch (error) {
    stopCamera();
    const text = error.name === "NotAllowedError"
      ? "Camera permission was denied. Allow it in browser settings."
      : "The camera could not be started.";
    setMessage($("scan-message"), text, true);
  }
}

// Large photos often decode only after resizing, so try a few sizes.
function decodeImage(image) {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const longest = Math.max(image.naturalWidth, image.naturalHeight) || 800;
  for (const target of [800, 1200, 500, 1800, 300]) {
    const scale = target / longest;
    canvas.width = Math.max(1, Math.round((image.naturalWidth || 800) * scale));
    canvas.height = Math.max(1, Math.round((image.naturalHeight || 800) * scale));
    // A white margin helps with images cropped tightly around the code.
    const margin = Math.round(target * 0.08);
    const width = canvas.width;
    const height = canvas.height;
    canvas.width = width + margin * 2;
    canvas.height = height + margin * 2;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, margin, margin, width, height);
    const frame = context.getImageData(0, 0, canvas.width, canvas.height);
    const code = jsQR(frame.data, frame.width, frame.height);
    if (code) return code.data;
  }
  return null;
}

async function scanUploadedImage() {
  const input = $("upload-input");
  const file = input.files[0];
  input.value = "";
  if (!file) return;
  stopCamera();
  setMessage($("scan-message"), "Reading the image…");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const payload = decodeImage(image);
    if (payload === null) {
      setMessage($("scan-message"), "No QR code was found in that image.", true);
      return;
    }
    await openScanned(payload);
  } catch {
    setMessage($("scan-message"), "That file could not be opened as an image. Choose a PNG or JPG file.", true);
  } finally {
    URL.revokeObjectURL(url);
  }
}

// ---- Events ----

$("login-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  $("login-message").hidden = true;
  const form = new FormData(event.target);
  try {
    const result = await request("/api/auth/login", {
      method: "POST",
      body: { username: form.get("username"), password: form.get("password") },
      skipCsrf: true
    });
    csrfToken = result.csrf_token;
    await showApp(await request("/api/auth/me"));
  } catch (error) {
    setMessage($("login-message"), error.message, true);
  }
});

$("logout-button").addEventListener("click", async () => {
  try {
    await request("/api/auth/logout", { method: "POST" });
    $("login-form").reset();
    location.hash = "";
    showLogin();
  } catch (error) {
    setMessage($("app-message"), error.message, true);
  }
});

$("profile-button").addEventListener("click", () => {
  const menu = $("profile-menu");
  menu.hidden = !menu.hidden;
  $("profile-button").setAttribute("aria-expanded", String(!menu.hidden));
});
document.addEventListener("click", (event) => {
  if (!event.target.closest(".profile")) $("profile-menu").hidden = true;
});

$("filter-button").addEventListener("click", () => {
  $("filters").hidden = !$("filters").hidden;
  $("filter-button").setAttribute("aria-expanded", String(!$("filters").hidden));
});
["filter-text", "filter-status", "filter-from", "filter-to"].forEach((id) => {
  $(id).addEventListener("input", renderRecords);
});
$("filter-clear").addEventListener("click", () => {
  ["filter-text", "filter-status", "filter-from", "filter-to"].forEach((id) => { $(id).value = ""; });
  renderRecords();
});

$("generate-form").addEventListener("submit", generateQr);
$("width-mm").addEventListener("input", onSizeChanged);
$("height-mm").addEventListener("input", onSizeChanged);
document.querySelectorAll(".preset-button").forEach((preset) => {
  preset.addEventListener("click", () => {
    $("width-mm").value = preset.dataset.size;
    $("height-mm").value = preset.dataset.size;
    onSizeChanged();
  });
});

$("medicine-form").addEventListener("submit", saveMedicine);
$("medicine-cancel").addEventListener("click", () => $("medicine-dialog").close());
$("start-scan").addEventListener("click", startCamera);
$("stop-scan").addEventListener("click", () => {
  stopCamera();
  setMessage($("scan-message"), "Camera stopped.");
});
$("upload-scan").addEventListener("click", () => $("upload-input").click());
$("upload-input").addEventListener("change", scanUploadedImage);
window.addEventListener("hashchange", showPage);
window.addEventListener("beforeunload", stopCamera);

request("/api/auth/me").then(showApp).catch((error) => {
  showLogin(error.status === 401 ? "" : error.message);
});
