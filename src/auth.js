import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { Router } from "express";

const scryptAsync = promisify(scrypt);

export const SESSION_COOKIE = "rustlit_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };
const USERNAME_PATTERN = /^[A-Za-z0-9_-]{3,32}$/;
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 256;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const { N, r, p, keylen } = SCRYPT;
  const hash = await scryptAsync(password, salt, keylen, { N, r, p });
  return ["scrypt", N, r, p, salt.toString("base64"), hash.toString("base64")].join("$");
}

export async function verifyPassword(password, stored) {
  const [scheme, N, r, p, salt, hash] = stored.split("$");
  if (scheme !== "scrypt") return false;
  const expected = Buffer.from(hash, "base64");
  const actual = await scryptAsync(password, Buffer.from(salt, "base64"), expected.length, {
    N: Number(N),
    r: Number(r),
    p: Number(p),
  });
  return timingSafeEqual(actual, expected);
}

const dummyHash = await hashPassword(randomBytes(16).toString("hex"));

function hashToken(token) {
  return createHash("sha256").update(token).digest("hex");
}

export function parseCookies(header = "") {
  const cookies = {};
  for (const part of header.split(";")) {
    const index = part.indexOf("=");
    if (index < 0) continue;
    const name = part.slice(0, index).trim();
    try {
      cookies[name] = decodeURIComponent(part.slice(index + 1).trim());
    } catch {}
  }
  return cookies;
}

function createAttemptLimiter({ max, windowMs }) {
  const attempts = new Map();
  setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of attempts) if (entry.resetAt <= now) attempts.delete(key);
  }, windowMs).unref();

  return {
    isBlocked(key) {
      const entry = attempts.get(key);
      return Boolean(entry && entry.resetAt > Date.now() && entry.count >= max);
    },
    record(key) {
      const now = Date.now();
      const entry = attempts.get(key);
      if (!entry || entry.resetAt <= now) attempts.set(key, { count: 1, resetAt: now + windowMs });
      else entry.count += 1;
    },
  };
}

export function createAuth(database) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE COLLATE NOCASE,
      password_hash TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
  `);

  const findUserByName = database.prepare(
    "SELECT id, username, password_hash FROM users WHERE username = ?",
  );
  const insertUser = database.prepare(
    "INSERT INTO users (username, password_hash) VALUES (?, ?) RETURNING id, username",
  );
  const insertSession = database.prepare(
    "INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)",
  );
  const findSession = database.prepare(`
    SELECT users.id, users.username FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `);
  const deleteSession = database.prepare("DELETE FROM sessions WHERE token_hash = ?");
  const deleteExpired = database.prepare("DELETE FROM sessions WHERE expires_at <= ?");

  deleteExpired.run(Date.now());
  setInterval(() => deleteExpired.run(Date.now()), 60 * 60 * 1000).unref();

  const failedLogins = createAttemptLimiter({ max: 10, windowMs: 15 * 60 * 1000 });
  const registrations = createAttemptLimiter({ max: 5, windowMs: 60 * 60 * 1000 });

  function userFromCookieHeader(header) {
    const token = parseCookies(header)[SESSION_COOKIE];
    if (!token) return null;
    return findSession.get(hashToken(token), Date.now()) ?? null;
  }

  function startSession(request, response, user) {
    const token = randomBytes(32).toString("base64url");
    insertSession.run(hashToken(token), user.id, Date.now() + SESSION_TTL_MS);
    response.cookie(SESSION_COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: request.secure,
      maxAge: SESSION_TTL_MS,
      path: "/",
    });
  }

  function readCredentials(body) {
    const username = typeof body?.username === "string" ? body.username.trim() : "";
    const password = typeof body?.password === "string" ? body.password : "";
    return { username, password };
  }

  function requireUser(request, response, next) {
    const user = userFromCookieHeader(request.headers.cookie);
    if (!user) {
      response.status(401).json({ error: "Not logged in" });
      return;
    }
    request.user = user;
    next();
  }

  const router = Router();

  router.post("/register", async (request, response) => {
    if (registrations.isBlocked(request.ip)) {
      response.status(429).json({ error: "Too many accounts created. Try again later." });
      return;
    }
    const { username, password } = readCredentials(request.body);
    if (!USERNAME_PATTERN.test(username)) {
      response.status(400).json({
        error: "Username must be 3-32 characters: letters, numbers, _ or -.",
      });
      return;
    }
    if (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD) {
      response.status(400).json({
        error: `Password must be ${MIN_PASSWORD}-${MAX_PASSWORD} characters.`,
      });
      return;
    }
    if (findUserByName.get(username)) {
      response.status(409).json({ error: "That username is taken." });
      return;
    }

    const passwordHash = await hashPassword(password);
    let user;
    try {
      user = insertUser.get(username, passwordHash);
    } catch {
      response.status(409).json({ error: "That username is taken." });
      return;
    }
    registrations.record(request.ip);
    startSession(request, response, user);
    response.status(201).json({ username: user.username });
  });

  router.post("/login", async (request, response) => {
    if (failedLogins.isBlocked(request.ip)) {
      response.status(429).json({ error: "Too many failed attempts. Try again in a few minutes." });
      return;
    }
    const { username, password } = readCredentials(request.body);
    const user =
      username && password.length <= MAX_PASSWORD ? findUserByName.get(username) : undefined;
    const valid = await verifyPassword(password, user?.password_hash ?? dummyHash);

    if (!user || !valid) {
      failedLogins.record(request.ip);
      response.status(401).json({ error: "Incorrect username or password." });
      return;
    }
    startSession(request, response, user);
    response.json({ username: user.username });
  });

  router.post("/logout", (request, response) => {
    const token = parseCookies(request.headers.cookie)[SESSION_COOKIE];
    if (token) deleteSession.run(hashToken(token));
    response.clearCookie(SESSION_COOKIE, { path: "/" });
    response.status(204).end();
  });

  router.get("/me", requireUser, (request, response) => {
    response.json({ username: request.user.username });
  });

  return { router, requireUser, userFromCookieHeader };
}
