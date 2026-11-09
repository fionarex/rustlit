import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const database = new DatabaseSync(fileURLToPath(new URL('../project.sqlite', import.meta.url)));
database.exec(`
  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  )
`);

const defaultCode = 'console.log("Hello, Rustlit!");';
const getProject = database.prepare('SELECT code, updated_at FROM projects WHERE id = ?');
const saveProject = database.prepare(`
  UPDATE projects
  SET code = ?, updated_at = CURRENT_TIMESTAMP
  WHERE id = ?
`);

const app = express();
app.use(express.json());

app.post('/api/projects', (_request, response) => {
  const projectId = randomBytes(24).toString('hex'); //replace with nanoid
  database.prepare('INSERT INTO projects (id, code) VALUES (?, ?)').run(projectId, defaultCode);
  response.status(201).json({ id: projectId });
});

const httpServer = createServer(app);

const io = new Server(httpServer, {
  cors: {
    origin: "http://localhost:5173",
    methods: ["GET", "POST"]
  }
});

io.on("connection", (socket) => {
  const projectId = socket.data.projectId;
  socket.join(projectId);
  socket.emit("project-state", getProject.get(projectId));

  socket.on("code-update", (code) => {
    if (typeof code !== 'string' || code.length > 1_000_000) return;

    saveProject.run(code, projectId);
    socket.to(projectId).emit("code-update", code);
    socket.emit("project-saved");
  });
});

io.use((socket, next) => {
  const projectId = socket.handshake.auth?.projectId;
  if (typeof projectId !== 'string' || !/^[a-f0-9]{48}$/.test(projectId) || !getProject.get(projectId)) {
    next(new Error('Project not found'));
    return;
  }
  socket.data.projectId = projectId;
  next();
});

httpServer.listen(3000, () => {
  console.log("Socket.IO server running on port 3000");
});
