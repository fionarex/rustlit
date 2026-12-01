import "./style.css";
import { loadSettings } from "./settings-store.js";

const list = document.getElementById("project-list");
const search = document.getElementById("search");
const sort = document.getElementById("sort");
const count = document.getElementById("project-count");
const emptyState = document.getElementById("empty-state");
const newProjectButton = document.getElementById("new-project");
const templateDialog = document.getElementById("template-dialog");
const templateList = document.getElementById("template-list");
const SORT_KEY = "rustlit.projectSort";
let projects = [];
let templatesLoaded = false;

const sorters = {
  updated: (a, b) => b.updatedAt - a.updatedAt,
  "created-desc": (a, b) => b.createdAt - a.createdAt,
  "created-asc": (a, b) => a.createdAt - b.createdAt,
  "name-asc": (a, b) => compareNames(a, b),
  "name-desc": (a, b) => compareNames(b, a),
};
const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});
const compareNames = (a, b) =>
  collator.compare(a.name, b.name) || b.updatedAt - a.updatedAt;

const parseTimestamp = (value) =>
  value ? Date.parse(`${value.replace(" ", "T")}Z`) : 0;

function redirectToLogin() {
  window.location.assign(`/login.html?next=${encodeURIComponent("/")}`);
}

async function load() {
  const [me, response] = await Promise.all([
    fetch("/api/auth/me"),
    fetch("/api/projects"),
  ]);
  if (me.status === 401 || response.status === 401) return redirectToLogin();
  if (!me.ok || !response.ok) throw new Error("Could not load projects");

  document.getElementById("user-name").textContent = (await me.json()).username;
  projects = (await response.json()).projects.map((project) => ({
    ...project,
    createdAt: parseTimestamp(project.created_at),
    updatedAt: parseTimestamp(project.updated_at),
    searchText: `${project.name}\n${project.preview}`.toLowerCase(),
  }));
  render();
}

function render() {
  const query = search.value.trim().toLowerCase();
  const visible = projects
    .filter((project) => !query || project.searchText.includes(query))
    .sort(sorters[sort.value] ?? sorters.updated);

  list.replaceChildren(...visible.map(renderProject));

  if (projects.length === 0) {
    count.textContent = "";
    showEmpty("You don't have any projects yet.", "Create your first project");
  } else if (visible.length === 0) {
    count.textContent = "";
    showEmpty(`No projects match “${search.value.trim()}”.`);
  } else {
    emptyState.hidden = true;
    count.textContent =
      visible.length === projects.length
        ? `${projects.length} project${projects.length === 1 ? "" : "s"}`
        : `${visible.length} of ${projects.length} projects`;
  }
}

function showEmpty(message, actionLabel) {
  const text = document.createElement("p");
  text.textContent = message;
  emptyState.replaceChildren(text);
  if (actionLabel) {
    const button = document.createElement("button");
    button.className = "run-button";
    button.type = "button";
    button.textContent = actionLabel;
    button.addEventListener("click", openTemplatePicker);
    emptyState.append(button);
  }
  emptyState.hidden = false;
}

function renderProject(project) {
  const item = document.createElement("li");
  item.className = "project-card";

  const link = document.createElement("a");
  link.className = "project-link";
  link.href = `/p/${project.id}`;

  const name = document.createElement("span");
  name.className = "project-card-name";
  name.textContent = project.name;

  const preview = document.createElement("pre");
  preview.className = "project-card-preview";
  preview.textContent = previewLines(project.preview);

  const meta = document.createElement("span");
  meta.className = "project-card-meta";
  meta.textContent = `Edited ${relativeTime(project.updatedAt)}`;
  meta.title = `Edited ${formatDate(project.updatedAt)}\nCreated ${formatDate(project.createdAt)}`;

  link.append(name, preview, meta);

  const remove = document.createElement("button");
  remove.className = "project-delete";
  remove.type = "button";
  remove.textContent = "Delete";
  remove.setAttribute("aria-label", `Delete ${project.name}`);
  remove.addEventListener("click", () => deleteProject(project));

  item.append(link, remove);
  return item;
}

function renderTemplate(template) {
  const item = document.createElement("li");
  const button = document.createElement("button");
  button.className = "template-card";
  button.type = "button";

  const name = document.createElement("span");
  name.className = "template-card-name";
  name.textContent = template.name;

  const description = document.createElement("span");
  description.className = "template-card-description";
  description.textContent = template.description;

  const preview = document.createElement("span");
  preview.className = "project-card-preview";
  preview.textContent = previewLines(template.code);

  button.append(name, description, preview);
  button.addEventListener("click", () => createProject(template.id));
  item.append(button);
  return item;
}

async function openTemplatePicker() {
  if (!templatesLoaded) {
    const response = await fetch("/api/templates").catch(() => null);
    if (!response?.ok) {
      count.textContent = "Could not load templates. Please try again.";
      return;
    }
    const { templates } = await response.json();
    templateList.replaceChildren(...templates.map(renderTemplate));
    templatesLoaded = true;
  }
  templateDialog.showModal();
}

function previewLines(code) {
  const lines = code.split("\n").filter((line) => line.trim());
  return lines.slice(0, 4).join("\n") || "(empty)";
}

function relativeTime(timestamp) {
  if (!timestamp) return "a while ago";
  const seconds = Math.round((timestamp - Date.now()) / 1000);
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  const units = [
    ["year", 31_536_000],
    ["month", 2_592_000],
    ["week", 604_800],
    ["day", 86_400],
    ["hour", 3_600],
    ["minute", 60],
  ];
  for (const [unit, size] of units) {
    if (Math.abs(seconds) >= size)
      return format.format(Math.round(seconds / size), unit);
  }
  return "just now";
}

function formatDate(timestamp) {
  return timestamp ? new Date(timestamp).toLocaleString() : "unknown";
}

async function createProject(templateId) {
  newProjectButton.disabled = true;
  try {
    const response = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ template: templateId }),
    });
    if (response.status === 401) return redirectToLogin();
    if (!response.ok) throw new Error();
    const { id } = await response.json();
    window.location.assign(`/p/${id}`);
  } catch {
    templateDialog.close();
    count.textContent = "Could not create a project. Please try again.";
    newProjectButton.disabled = false;
  }
}

async function deleteProject(project) {
  if (!window.confirm(`Delete “${project.name}”? This can't be undone.`))
    return;
  const response = await fetch(`/api/projects/${project.id}`, {
    method: "DELETE",
  });
  if (response.status === 401) return redirectToLogin();
  if (response.ok || response.status === 404) {
    projects = projects.filter((other) => other.id !== project.id);
    render();
  } else {
    count.textContent = "Could not delete the project. Please try again.";
  }
}

try {
  const saved = window.localStorage.getItem(SORT_KEY);
  if (saved && saved in sorters) sort.value = saved;
} catch {}

search.addEventListener("input", render);
sort.addEventListener("change", () => {
  try {
    window.localStorage.setItem(SORT_KEY, sort.value);
  } catch {}
  render();
});
newProjectButton.addEventListener("click", openTemplatePicker);
document.getElementById("logout").addEventListener("click", async () => {
  await fetch("/api/auth/logout", { method: "POST" }).catch(() => {});
  window.location.assign("/login.html");
});

loadSettings();
load().catch(() => {
  count.textContent = "Could not reach the server.";
});
