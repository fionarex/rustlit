import "./style.css";
import "@xterm/xterm/css/xterm.css";
import { io } from "socket.io-client";
import { basicSetup, EditorView } from "codemirror";
import { Compartment } from "@codemirror/state";
import { rust, rustLanguage } from "@codemirror/lang-rust";
import { oneDark } from "@codemirror/theme-one-dark";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { keymap } from "@codemirror/view";
import { indentWithTab } from "@codemirror/commands";
import { completeAnyWord } from "@codemirror/autocomplete";
import { loadSettings } from "./settings-store.js";

let socket;
let projectId;
const saveStatus = document.getElementById("save-status");
const runButton = document.getElementById("run-btn");
const runLabel = document.getElementById("run-label");
const projectName = document.getElementById("project-name");
const editable = new Compartment();
let applyingRemoteChange = false;
let saveTimer;
let runState = "idle";

const DARK_TERMINAL_THEME = {
  background: "#0d1117",
  foreground: "#c9d4e0",
  cursor: "#f97316",
  cursorAccent: "#0d1117",
  selectionBackground: "#264f78",
  black: "#484f58",
  red: "#ff7b72",
  green: "#3fb950",
  yellow: "#d29922",
  blue: "#58a6ff",
  magenta: "#bc8cff",
  cyan: "#39c5cf",
  white: "#b1bac4",
  brightBlack: "#6e7681",
  brightRed: "#ffa198",
  brightGreen: "#56d364",
  brightYellow: "#e3b341",
  brightBlue: "#79c0ff",
  brightMagenta: "#d2a8ff",
  brightCyan: "#56d4dd",
  brightWhite: "#f0f6fc",
};

const LIGHT_TERMINAL_THEME = {
  background: "#f6f8fa",
  foreground: "#1f2328",
  cursor: "#f97316",
  cursorAccent: "#f6f8fa",
  selectionBackground: "#b6d6fd",
  black: "#24292f",
  red: "#cf222e",
  green: "#116329",
  yellow: "#4d2d00",
  blue: "#0969da",
  magenta: "#8250df",
  cyan: "#1b7c83",
  white: "#6e7781",
  brightBlack: "#57606a",
  brightRed: "#a40e26",
  brightGreen: "#1a7f37",
  brightYellow: "#633c01",
  brightBlue: "#218bff",
  brightMagenta: "#a475f9",
  brightCyan: "#3192aa",
  brightWhite: "#8c959f",
};

const darkMode = loadSettings().theme === "dark";

const editor = new EditorView({
  doc: "",
  extensions: [
    basicSetup,
    keymap.of([indentWithTab]),
    rust(),
    rustLanguage.data.of({ autocomplete: completeAnyWord }),
    darkMode ? oneDark : [],
    EditorView.lineWrapping,
    editable.of(EditorView.editable.of(false)),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        updateCursorPosition();
        if (!applyingRemoteChange) scheduleSave();
      }
      if (update.selectionSet) updateCursorPosition();
    }),
  ],
  parent: document.getElementById("code-editor"),
});

const terminal = new Terminal({
  cursorBlink: true,
  convertEol: false,
  fontFamily:
    '"JetBrains Mono", "SFMono-Regular", Consolas, "Liberation Mono", monospace',
  fontSize: 13,
  lineHeight: 1.25,
  scrollback: 5000,
  theme: darkMode ? DARK_TERMINAL_THEME : LIGHT_TERMINAL_THEME,
});
const fitAddon = new FitAddon();
terminal.loadAddon(fitAddon);
terminal.loadAddon(new WebLinksAddon());
terminal.open(document.getElementById("terminal"));
fitAddon.fit();
printSystem("Press Run (Ctrl+Enter) to compile and run main.rs.");

new ResizeObserver(() => {
  fitAddon.fit();
}).observe(document.getElementById("terminal"));

terminal.onResize(({ cols, rows }) => {
  if (runState === "running") socket?.emit("run-resize", { cols, rows });
});

terminal.onData((data) => {
  if (runState === "running") socket?.emit("run-input", data);
});

function printSystem(text) {
  terminal.write(`\x1b[2m${text}\x1b[0m\r\n`);
}

function setRunState(state) {
  runState = state;
  const busy = state !== "idle";
  runButton.classList.toggle("stop", busy);
  runButton.disabled = state === "starting";
  runLabel.textContent =
    state === "starting" ? "Starting..." : busy ? "Stop" : "Run";
}

function connectToProject(id) {
  projectId = id;
  socket = io({ auth: { projectId } });
  socket.on("connect", () => {
    saveStatus.textContent = "Loading project...";
  });

  socket.on("project-state", ({ name, code, isOwner }) => {
    showProjectName(name);
    projectName.readOnly = !isOwner;
    projectName.title = isOwner
      ? "Rename project"
      : "Only the owner can rename this project";
    applyingRemoteChange = true;
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: code },
      effects: editable.reconfigure(EditorView.editable.of(true)),
    });
    applyingRemoteChange = false;
    saveStatus.textContent = "All changes saved";
  });

  socket.on("code-update", (code) => {
    if (code === editor.state.doc.toString()) return;
    applyingRemoteChange = true;
    editor.dispatch({
      changes: { from: 0, to: editor.state.doc.length, insert: code },
    });
    applyingRemoteChange = false;
    saveStatus.textContent = "Updated by a collaborator";
  });

  socket.on("project-renamed", (name) => {
    showProjectName(name);
  });

  socket.on("project-deleted", () => {
    window.location.replace("/");
  });

  socket.on("project-saved", () => {
    saveStatus.textContent = "All changes saved";
  });

  socket.on("run-started", () => {
    setRunState("running");
    terminal.focus();
  });

  socket.on("run-output", (chunk) => {
    terminal.write(new Uint8Array(chunk));
  });

  socket.on("run-exit", ({ exitCode, reason }) => {
    setRunState("idle");
    const detail = reason
      ? `${reason}`
      : `Process exited with code ${exitCode}`;
    const color = exitCode === 0 && !reason ? "2" : "33";
    terminal.write(`\r\n\x1b[${color}m[${detail}]\x1b[0m\r\n`);
  });

  socket.on("run-error", (message) => {
    setRunState("idle");
    terminal.write(`\x1b[31m${message}\x1b[0m\r\n`);
  });

  socket.on("connect_error", (error) => {
    if (error.message === "Not logged in") redirectToLogin();
    saveStatus.textContent = "Project unavailable";
  });

  socket.on("disconnect", () => {
    saveStatus.textContent = "Offline";
    if (runState !== "idle") {
      setRunState("idle");
      terminal.write("\r\n\x1b[33m[Connection lost]\x1b[0m\r\n");
    }
  });
}

async function createProject() {
  const response = await fetch("/api/projects", { method: "POST" });
  if (response.status === 401) return redirectToLogin();
  if (!response.ok) throw new Error("Could not create project");
  const project = await response.json();
  window.location.assign(`/p/${project.id}`);
}

function redirectToLogin() {
  const next = encodeURIComponent(window.location.pathname);
  window.location.assign(`/login.html?next=${next}`);
}

async function init() {
  const response = await fetch("/api/auth/me");
  if (response.status === 401) return redirectToLogin();
  if (!response.ok) throw new Error("Could not load account");
  const { username } = await response.json();
  document.getElementById("user-name").textContent = username;

  const projectMatch = window.location.pathname.match(
    /^\/p\/([A-Za-z0-9_-]{21})\/?$/,
  );
  if (projectMatch) {
    connectToProject(projectMatch[1]);
  } else {
    window.location.replace("/");
  }
}

init().catch(() => {
  saveStatus.textContent = "Could not reach the server";
});

function showProjectName(name) {
  if (document.activeElement !== projectName) projectName.value = name;
  projectName.dataset.saved = name;
  document.title = `${name} · Rustlit`;
}

function commitRename() {
  const name = projectName.value.trim();
  if (!name || name === projectName.dataset.saved) {
    projectName.value = projectName.dataset.saved ?? "";
    return;
  }
  socket?.emit("project-rename", name);
}

projectName.addEventListener("keydown", (event) => {
  if (event.key === "Enter") projectName.blur();
  if (event.key === "Escape") {
    projectName.value = projectName.dataset.saved ?? "";
    projectName.blur();
  }
});
projectName.addEventListener("blur", commitRename);

function toggleRun() {
  if (!socket?.connected) return;
  if (runState === "running") {
    socket.emit("run-stop");
    return;
  }
  if (runState !== "idle") return;

  window.clearTimeout(saveTimer);
  const code = editor.state.doc.toString();
  socket.emit("code-update", code);

  setRunState("starting");
  terminal.reset();
  printSystem("Compiling main.rs...");
  fitAddon.fit();
  socket.emit("run-start", { code, cols: terminal.cols, rows: terminal.rows });
}

runButton.addEventListener("click", toggleRun);
window.addEventListener("keydown", (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
    event.preventDefault();
    toggleRun();
  }
});

document.getElementById("new-project").addEventListener("click", () => {
  saveStatus.textContent = "Creating project...";
  createProject().catch(() => {
    saveStatus.textContent = "Could not create project";
  });
});
document
  .getElementById("share-project")
  .addEventListener("click", async (event) => {
    if (!projectId) return;
    const button = event.currentTarget;
    try {
      await navigator.clipboard.writeText(window.location.href);
      button.textContent = "Copied";
      window.setTimeout(() => {
        button.textContent = "Copy link";
      }, 1500);
    } catch {
      saveStatus.textContent = "Clipboard unavailable";
    }
  });
document.getElementById("logout").addEventListener("click", async () => {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  window.location.assign("/login.html");
});
document.getElementById("clear-output").addEventListener("click", () => {
  terminal.clear();
});

function scheduleSave() {
  saveStatus.textContent = "Saving...";
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    socket.emit("code-update", editor.state.doc.toString());
  }, 250);
}

function updateCursorPosition() {
  const { from } = editor.state.selection.main;
  const line = editor.state.doc.lineAt(from);
  document.getElementById("cursor-position").textContent =
    `Ln ${line.number}, Col ${from - line.from + 1}`;
}
