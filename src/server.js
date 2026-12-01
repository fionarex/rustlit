import express from "express";
import { createServer } from "http";
import { Server } from "socket.io";
import { DatabaseSync } from "node:sqlite";
import { nanoid } from "nanoid";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";
import { checkRunnerSetup, killAllRuns, startRun } from "./runner.js";
import { createAuth } from "./auth.js";
import { TEMPLATES } from "./templates.js";

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const DATABASE_PATH =
  process.env.DATABASE_PATH ||
  fileURLToPath(new URL("../project.sqlite", import.meta.url));
const DIST_DIR = fileURLToPath(new URL("../dist", import.meta.url));
const MAX_CODE_LENGTH = 100_000;
const MAX_NAME_LENGTH = 64;
const DEFAULT_PROJECT_NAME = "Untitled project";
const PROJECT_ID_PATTERN = /^[A-Za-z0-9_-]{21}$/;
const RUN_COOLDOWN_MS = Number(process.env.RUN_COOLDOWN_SECONDS ?? 4) * 1000;
const TRUST_PROXY = process.env.TRUST_PROXY || "loopback, uniquelocal";

const database = new DatabaseSync(DATABASE_PATH);
const auth = createAuth(database);
database.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`);
const projectColumns = database.prepare("PRAGMA table_info(projects)").all();
const hasColumn = (name) =>
  projectColumns.some((column) => column.name === name);
if (!hasColumn("owner_id")) {
  database.exec(
    "ALTER TABLE projects ADD COLUMN owner_id INTEGER REFERENCES users(id)",
  );
}
if (!hasColumn("name")) {
  database.exec(
    `ALTER TABLE projects ADD COLUMN name TEXT NOT NULL DEFAULT '${DEFAULT_PROJECT_NAME}'`,
  );
}
if (!hasColumn("created_at")) {
  database.exec("ALTER TABLE projects ADD COLUMN created_at TEXT");
  database.exec(
    "UPDATE projects SET created_at = updated_at WHERE created_at IS NULL",
  );
}
database.exec(
  "CREATE INDEX IF NOT EXISTS projects_owner ON projects(owner_id)",
);

const getProject = database.prepare(
  "SELECT name, code, owner_id, updated_at FROM projects WHERE id = ?",
);
const listProjects = database.prepare(`
  SELECT id, name, substr(code, 1, 400) AS preview, created_at, updated_at
  FROM projects WHERE owner_id = ?
  ORDER BY updated_at DESC
  LIMIT 1000
`);
const renameProject = database.prepare(
  "UPDATE projects SET name = ? WHERE id = ? AND owner_id = ?",
);
const deleteProject = database.prepare(
  "DELETE FROM projects WHERE id = ? AND owner_id = ?",
);
const saveProject = database.prepare(`
  UPDATE projects
  SET code = ?, updated_at = CURRENT_TIMESTAMP
  WHERE id = ?
`);
const insertProject = database.prepare(`
  INSERT INTO projects (id, name, code, owner_id, created_at)
  VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
`);

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", TRUST_PROXY);
app.use(express.json({ limit: "10kb" }));
app.use("/api/auth", auth.router);

app.get("/healthz", (_request, response) => {
  response.json({ ok: true });
});

app.get("/api/templates", (_request, response) => {
  response.json({ templates: TEMPLATES });
});

app.post("/api/projects", auth.requireUser, (request, response) => {
  const template =
    TEMPLATES.find((option) => option.id === request.body?.template) ??
    TEMPLATES[0];
  const projectId = nanoid();
  insertProject.run(
    projectId,
    DEFAULT_PROJECT_NAME,
    template.code,
    request.user.id,
  );
  response.status(201).json({ id: projectId });
});

app.get("/api/projects", auth.requireUser, (request, response) => {
  response.json({ projects: listProjects.all(request.user.id) });
});

app.delete(
  "/api/projects/:projectId",
  auth.requireUser,
  (request, response) => {
    const { projectId } = request.params;
    const result = deleteProject.run(projectId, request.user.id);
    if (result.changes === 0) {
      response.status(404).json({ error: "Project not found" });
      return;
    }
    io.to(projectId).emit("project-deleted");
    io.in(projectId).disconnectSockets(true);
    response.status(204).end();
  },
);

if (existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR, { index: "index.html" }));
  app.get("/p/:projectId", (_request, response) => {
    response.sendFile("editor.html", { root: DIST_DIR });
  });
}

const httpServer = createServer(app);

const io = new Server(httpServer, {
  maxHttpBufferSize: 1e6,
  allowRequest: (request, callback) => {
    const origin = request.headers.origin;
    let sameOrigin = !origin;
    try {
      sameOrigin ||= new URL(origin).host === request.headers.host;
    } catch {
      sameOrigin = false;
    }
    callback(null, sameOrigin);
  },
});

const lastRunAt = new Map();
setInterval(() => {
  const cutoff = Date.now() - RUN_COOLDOWN_MS;
  for (const [userId, time] of lastRunAt)
    if (time <= cutoff) lastRunAt.delete(userId);
}, 60_000).unref();

io.use((socket, next) => {
  const user = auth.userFromCookieHeader(socket.request.headers.cookie);
  if (!user) {
    next(new Error("Not logged in"));
    return;
  }
  socket.data.user = user;
  const projectId = socket.handshake.auth?.projectId;
  if (
    typeof projectId !== "string" ||
    !PROJECT_ID_PATTERN.test(projectId) ||
    !getProject.get(projectId)
  ) {
    next(new Error("Project not found"));
    return;
  }
  socket.data.projectId = projectId;
  next();
});

io.on("connection", (socket) => {
  const projectId = socket.data.projectId;
  let currentRun = null;
  let starting = false;

  socket.join(projectId);
  const project = getProject.get(projectId);
  socket.emit("project-state", {
    name: project.name,
    code: project.code,
    isOwner: project.owner_id === socket.data.user.id,
  });

  socket.on("project-rename", (name) => {
    if (typeof name !== "string") return;
    const trimmed = name.trim().slice(0, MAX_NAME_LENGTH);
    if (!trimmed) return;
    const result = renameProject.run(trimmed, projectId, socket.data.user.id);
    if (result.changes > 0) io.to(projectId).emit("project-renamed", trimmed);
  });

  socket.on("code-update", (code) => {
    if (typeof code !== "string" || code.length > MAX_CODE_LENGTH) return;

    saveProject.run(code, projectId);
    socket.to(projectId).emit("code-update", code);
    socket.emit("project-saved");
  });

  socket.on("run-start", async (payload) => {
    const code = payload?.code;
    if (currentRun || starting) return;
    if (typeof code !== "string" || code.length > MAX_CODE_LENGTH) {
      socket.emit("run-error", "Code is too large to run.");
      return;
    }

    const userId = socket.data.user.id;
    const waitMs = (lastRunAt.get(userId) ?? 0) + RUN_COOLDOWN_MS - Date.now();
    if (waitMs > 0) {
      socket.emit(
        "run-error",
        `Please wait ${(waitMs / 1000).toFixed(1)}s before running again.`,
      );
      return;
    }
    lastRunAt.set(userId, Date.now());

    starting = true;
    try {
      const run = await startRun(code, {
        cols: payload.cols,
        rows: payload.rows,
        onData: (chunk) => socket.emit("run-output", chunk),
        onExit: (info) => {
          if (currentRun === run) currentRun = null;
          socket.emit("run-exit", info);
        },
      });
      currentRun = run;
      if (!socket.connected) run.kill("Client disconnected");
      else socket.emit("run-started");
    } catch (error) {
      socket.emit("run-error", error.message);
    } finally {
      starting = false;
    }
  });

  socket.on("run-input", (data) => {
    if (typeof data === "string" && data.length <= 64_000)
      currentRun?.write(data);
  });

  socket.on("run-resize", (size) => {
    currentRun?.resize(size?.cols, size?.rows);
  });

  socket.on("run-stop", () => {
    currentRun?.kill("Stopped by user");
  });

  socket.on("disconnect", () => {
    currentRun?.kill("Client disconnected");
  });
});

httpServer.listen(PORT, HOST, () => {
  console.log(`Rustlit server listening on http://${HOST}:${PORT}`);
  checkRunnerSetup();
});

function shutdown(signal) {
  console.log(`Received ${signal}, shutting down`);
  killAllRuns();
  io.close(() => {
    database.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
