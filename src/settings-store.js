import "@fontsource/jetbrains-mono";
import "@fontsource/fira-code";
import "@fontsource/source-code-pro";
import "@fontsource/ibm-plex-mono";

export const FONTS = {
  "jetbrains-mono": {
    label: "JetBrains Mono",
    family: '"JetBrains Mono", monospace',
  },
  "fira-code": { label: "Fira Code", family: '"Fira Code", monospace' },
  "source-code-pro": {
    label: "Source Code Pro",
    family: '"Source Code Pro", monospace',
  },
  "ibm-plex-mono": {
    label: "IBM Plex Mono",
    family: '"IBM Plex Mono", monospace',
  },
};

export const FONT_SIZE_RANGE = { min: 10, max: 24 };

const DEFAULT_SETTINGS = {
  theme: "system",
  font: "jetbrains-mono",
  fontSize: 14,
};
const STORAGE_KEY = "rustlit.settings";

const RULES = {
  theme: (value) => value === "system" || value === "light" || value === "dark",
  font: (value) => typeof value === "string" && Object.hasOwn(FONTS, value),
  fontSize: (value) =>
    Number.isInteger(value) &&
    value >= FONT_SIZE_RANGE.min &&
    value <= FONT_SIZE_RANGE.max,
};

function withDefaults(saved) {
  const settings = { ...DEFAULT_SETTINGS };
  for (const [key, isValid] of Object.entries(RULES)) {
    if (isValid(saved?.[key])) settings[key] = saved[key];
  }
  return settings;
}

function applySettings(settings) {
  const root = document.documentElement;
  if (settings.theme === "system") delete root.dataset.theme;
  else root.dataset.theme = settings.theme;
  root.style.setProperty("--editor-font", FONTS[settings.font].family);
  root.style.setProperty("--editor-font-size", `${settings.fontSize}px`);
}

export function isDarkMode(settings) {
  if (settings.theme === "system") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  }
  return settings.theme === "dark";
}

export function loadSettings() {
  let saved = null;
  try {
    saved = JSON.parse(window.localStorage.getItem(STORAGE_KEY));
  } catch {}
  const settings = withDefaults(saved);
  applySettings(settings);
  return settings;
}

export function saveSettings(settings) {
  applySettings(settings);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false;
  }
}
