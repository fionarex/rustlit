import "./style.css";
import { io } from "socket.io-client";
import { basicSetup, EditorView } from "codemirror";
import { Compartment } from "@codemirror/state";
import { javascript } from "@codemirror/lang-javascript"; //when we switch to rust import { rust } from "@codemirror/lang-rust";
import { oneDark } from "@codemirror/theme-one-dark";

let socket;
let projectId;
const saveStatus = document.getElementById("save-status");
const outputContent = document.getElementById("output-content");
const sandbox = document.getElementById("code-sandbox");
const editable = new Compartment();
let applyingRemoteChange = false;
let saveTimer;

const editor = new EditorView({
  doc: "",
  extensions: [
    basicSetup,
    javascript(), //when we switch to rust use rust()
    oneDark,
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

function connectToProject(id) {
  projectId = id;
  socket = io({ auth: { projectId } });
  socket.on("connect", () => {
    saveStatus.textContent = "Loading project...";
  });

  socket.on("project-state", ({ code }) => {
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

  socket.on("project-saved", () => {
    saveStatus.textContent = "All changes saved";
  });

  socket.on("connect_error", () => {
    saveStatus.textContent = "Project unavailable";
  });

  socket.on("disconnect", () => {
    saveStatus.textContent = "Offline";
  });
}

async function createProject() {
  const response = await fetch("/api/projects", { method: "POST" });
  if (!response.ok) throw new Error("Could not create project");
  const project = await response.json();
  window.location.assign(`/p/${project.id}`);
}

const projectMatch = window.location.pathname.match(
  /^\/p\/([A-Za-z0-9_-]{21})\/?$/,
);
if (projectMatch) {
  connectToProject(projectMatch[1]);
} else {
  saveStatus.textContent = "Creating project...";
  createProject().catch(() => {
    saveStatus.textContent = "Could not create project";
  });
}

document.getElementById("run-btn").addEventListener("click", runCode);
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
    try {
      await navigator.clipboard.writeText(window.location.href);
      event.currentTarget.textContent = "Copied";
      window.setTimeout(() => {
        event.currentTarget.textContent = "Copy link";
      }, 1500);
    } catch {
      saveStatus.textContent = "Clipboard unavailable";
    }
  });
document.getElementById("clear-output").addEventListener("click", () => {
  outputContent.replaceChildren();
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

function runCode() {
  outputContent.replaceChildren();
  appendOutput("Running main.js...", "system");
  sandbox.srcdoc = `<!doctype html><script>
    window.addEventListener('message', (event) => {
      if (event.source !== parent || !event.data || event.data.type !== 'run') return;
      const send = (method, values) => parent.postMessage({ type: 'console', method, values }, '*');
      const runtimeConsole = {
        log: (...values) => send('log', values),
        info: (...values) => send('info', values),
        warn: (...values) => send('warn', values),
        error: (...values) => send('error', values),
      };
      try {
        new Function('console', event.data.code)(runtimeConsole);
        parent.postMessage({ type: 'complete' }, '*');
      } catch (error) {
        send('error', [error && error.stack ? error.stack : String(error)]);
      }
    });
    parent.postMessage({ type: 'ready' }, '*');
  </script>`;
}

window.addEventListener("message", (event) => {
  if (event.source !== sandbox.contentWindow || !event.data) return;
  if (event.data.type === "ready") {
    sandbox.contentWindow.postMessage(
      { type: "run", code: editor.state.doc.toString() },
      "*",
    );
  } else if (event.data.type === "console") {
    const text = event.data.values.map(formatValue).join(" ");
    appendOutput(text, event.data.method);
  } else if (event.data.type === "complete") {
    appendOutput("Process finished", "system");
  }
});

function formatValue(value) {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

function appendOutput(text, type) {
  const row = document.createElement("div");
  row.className = `output-line ${type}`;
  row.textContent = text;
  outputContent.append(row);
  outputContent.scrollTop = outputContent.scrollHeight;
}
