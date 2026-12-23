import "./styles.css";

const apiBase = import.meta.env.VITE_API_BASE_URL || "";
const message = document.getElementById("print-message");
const image = document.getElementById("print-code");
const details = document.getElementById("print-details");
const printButton = document.getElementById("print-button");

async function loadPrintRecord() {
  const qrId = new URLSearchParams(window.location.search).get("id");
  if (!qrId) {
    throw new Error("No QR code was selected for printing.");
  }
  const response = await fetch(`${apiBase}/api/qr/${encodeURIComponent(qrId)}`, {
    credentials: "include"
  });
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw new Error(result.detail || "This QR code could not be loaded.");
  }

  const record = await response.json();
  image.src = `${apiBase}${record.image_url}`;
  image.style.width = `${record.width_mm}mm`;
  image.style.height = `${record.height_mm}mm`;
  image.alt = `QR code ${record.id}`;
  image.hidden = false;
  details.textContent = `${record.width_mm} mm × ${record.height_mm} mm · QR ID ${record.id}`;
  printButton.disabled = false;
}

document.getElementById("print-button").addEventListener("click", () => window.print());
loadPrintRecord().catch((error) => {
  message.textContent = error.message;
  message.hidden = false;
});
