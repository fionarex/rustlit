import "./style.css";
import {
  FONTS,
  FONT_SIZE_RANGE,
  loadSettings,
  saveSettings,
} from "./settings-store.js";

const form = document.getElementById("settings-form");
const fontSelect = document.getElementById("font");
const fontSize = document.getElementById("font-size");
const fontSizeValue = document.getElementById("font-size-value");
const status = document.getElementById("settings-status");

fontSelect.replaceChildren(
  ...Object.entries(FONTS).map(([id, font]) => new Option(font.label, id)),
);
fontSize.min = FONT_SIZE_RANGE.min;
fontSize.max = FONT_SIZE_RANGE.max;

const settings = loadSettings();
form.elements.theme.value = settings.theme;
fontSelect.value = settings.font;
fontSize.value = settings.fontSize;
fontSizeValue.textContent = `${settings.fontSize}px`;

form.addEventListener("input", () => {
  const updated = {
    theme: form.elements.theme.value,
    font: fontSelect.value,
    fontSize: Number(fontSize.value),
  };
  fontSizeValue.textContent = `${updated.fontSize}px`;
  status.textContent = saveSettings(updated)
    ? "Saved"
    : "Couldn't save in this browser";
});

document.getElementById("logout").addEventListener("click", async () => {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  window.location.assign("/login.html");
});

fetch("/api/auth/me")
  .then(async (response) => {
    if (response.status === 401) {
      window.location.assign(
        `/login.html?next=${encodeURIComponent("/settings.html")}`,
      );
      return;
    }
    document.getElementById("user-name").textContent = (
      await response.json()
    ).username;
  })
  .catch(() => {});
