const assert = require("node:assert/strict");
const { once } = require("node:events");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { spawn } = require("node:child_process");
const sqlite3 = require("sqlite3");
const { open } = require("sqlite");

let server;
let baseUrl;
let databasePath;
let temporaryDirectory;
let adminToken;
let readerToken;
let secondReaderToken;
let readerId;

async function getFreePort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function waitForServer() {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (server.exitCode !== null) {
      throw new Error(`Test server exited early:\n${server.output}`);
    }
    try {
      const response = await fetch(`${baseUrl}/api/books`);
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  throw new Error(`Test server did not become ready:\n${server.output}`);
}

async function api(route, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(`${baseUrl}${route}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const data = (response.headers.get("content-type") || "").includes("application/json")
    ? await response.json()
    : await response.text();
  return { response, data };
}

async function login(email, password) {
  const { response, data } = await api("/api/login", {
    method: "POST",
    body: { email, password }
  });
  assert.equal(response.status, 200);
  return data;
}

async function createBook({ previewText = "A short test preview." } = {}) {
  const isbn = `T${Date.now()}${Math.random().toString(36).slice(2, 6)}`.slice(0, 20);
  const { response, data } = await api("/api/books", {
    method: "POST",
    token: adminToken,
    body: {
      title: `Test book ${isbn}`,
      author: "Test author",
      publishYear: 2024,
      genre: "Testing",
      description: "A book created by the automated integration tests.",
      previewText,
      isbn,
      price: 10,
      totalCopies: 1
    }
  });
  assert.equal(response.status, 201, JSON.stringify(data));
  return data.book;
}

before(async () => {
  temporaryDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "library-api-tests-"));
  databasePath = path.join(temporaryDirectory, "library.test.db");
  const port = await getFreePort();
  baseUrl = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, [path.join(__dirname, "..", "server.js")], {
    cwd: path.join(__dirname, ".."),
    env: {
      ...process.env,
      PORT: String(port),
      DATABASE_PATH: databasePath,
      OPEN_BROWSER: "0"
    },
    stdio: ["ignore", "pipe", "pipe"]
  });
  server.output = "";
  server.stdout.on("data", (chunk) => { server.output += chunk.toString(); });
  server.stderr.on("data", (chunk) => { server.output += chunk.toString(); });

  await waitForServer();
  const admin = await login("admin@library.local", "Admin123!");
  const reader = await login("reader@library.local", "Reader123!");
  adminToken = admin.token;
  readerToken = reader.token;
  readerId = reader.user.id;

  const { response, data } = await api("/api/register", {
    method: "POST",
    body: {
      fullName: "Second Test Reader",
      email: `second-${Date.now()}@example.test`,
      password: "Reader456!"
    }
  });
  assert.equal(response.status, 201, JSON.stringify(data));
  secondReaderToken = data.token;
});

after(async () => {
  if (server && server.exitCode === null) {
    const exited = once(server, "exit");
    server.kill("SIGTERM");
    await exited;
  }
  if (temporaryDirectory) {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  }
});

test("reader cannot access librarian-only operations", async () => {
  const { response: bookResponse } = await api("/api/books", {
    method: "POST",
    token: readerToken,
    body: {}
  });
  assert.equal(bookResponse.status, 403);

  const { response: staffResponse } = await api("/api/staff", {
    method: "POST",
    token: readerToken,
    body: {
      fullName: "Unauthorized Staff",
      email: `unauthorized-${Date.now()}@example.test`,
      password: "Reader456!",
      role: "CASHIER"
    }
  });
  assert.equal(staffResponse.status, 403);

  const { response: statsResponse } = await api("/api/loans/statistics", {
    token: readerToken
  });
  assert.equal(statsResponse.status, 403);

  const { response: librarianStatsResponse } = await api("/api/loans/statistics", {
    token: adminToken
  });
  assert.equal(librarianStatsResponse.status, 200);
});

test("health endpoint confirms the API database is ready", async () => {
  const { response, data } = await api("/api/health");
  assert.equal(response.status, 200);
  assert.deepEqual(data, { status: "ok", database: "ok" });
});

test("CORS allowlist and security headers are enforced", async () => {
  const allowedOrigin = baseUrl;
  const allowedResponse = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: allowedOrigin }
  });
  assert.equal(allowedResponse.status, 200);
  assert.equal(allowedResponse.headers.get("access-control-allow-origin"), allowedOrigin);
  assert.equal(allowedResponse.headers.get("x-content-type-options"), "nosniff");
  assert.equal(allowedResponse.headers.get("x-powered-by"), null);

  const rejectedResponse = await fetch(`${baseUrl}/api/health`, {
    headers: { Origin: "https://not-allowed.example" }
  });
  assert.equal(rejectedResponse.status, 403);
  assert.equal(rejectedResponse.headers.get("access-control-allow-origin"), null);
});

test("administrator can create a cashier account", async () => {
  const email = `cashier-${Date.now()}@example.test`;
  const { response, data } = await api("/api/staff", {
    method: "POST",
    token: adminToken,
    body: {
      fullName: "Test Cashier",
      email,
      password: "Cashier456!",
      role: "CASHIER"
    }
  });
  assert.equal(response.status, 201, JSON.stringify(data));
  assert.equal(data.user.role, "CASHIER");

  const cashier = await login(email, "Cashier456!");
  assert.equal(cashier.user.role, "CASHIER");
});

test("reservation is rejected when no copies remain", async () => {
  const book = await createBook();
  const { response: firstReservation } = await api(`/api/books/${book.id}/reserve`, {
    method: "POST",
    token: readerToken
  });
  assert.equal(firstReservation.status, 201);

  const { response: secondReservation } = await api(`/api/books/${book.id}/reserve`, {
    method: "POST",
    token: secondReaderToken
  });
  assert.equal(secondReservation.status, 409);

  const { data } = await api(`/api/books?search=${encodeURIComponent(book.isbn)}`);
  assert.equal(data.books[0].availableCopies, 0);
});

test("preview endpoint returns the book excerpt", async () => {
  const previewText = "This excerpt should be returned by the public preview endpoint.";
  const book = await createBook({ previewText });
  const { response, data } = await api(`/api/books/${book.id}/preview`);
  assert.equal(response.status, 200);
  assert.equal(data.title, book.title);
  assert.equal(data.author, book.author);
  assert.equal(data.previewText, previewText);
  assert.ok(data.previewText.length <= 6000);
});

test("overdue loan reports daily fine and overdue days", async () => {
  const book = await createBook();
  const { response: reservationResponse, data: reservation } = await api(
    `/api/books/${book.id}/reserve`,
    { method: "POST", token: readerToken }
  );
  assert.equal(reservationResponse.status, 201);

  const { response: issueResponse } = await api(`/api/books/${book.id}/issue`, {
    method: "POST",
    token: adminToken,
    body: { loanId: reservation.loanId }
  });
  assert.equal(issueResponse.status, 200);

  const database = await open({ filename: databasePath, driver: sqlite3.Database });
  try {
    await database.run(
      "UPDATE loans SET dueAt = datetime('now', '-3 days') WHERE id = ?",
      reservation.loanId
    );
  } finally {
    await database.close();
  }

  const { response, data } = await api(`/api/my-books/${readerId}`, {
    token: readerToken
  });
  assert.equal(response.status, 200);
  const loan = data.loans.find((item) => item.loanId === reservation.loanId);
  assert.ok(loan, "issued loan should appear in the reader account");
  assert.ok(loan.overdueDays >= 1);
  assert.equal(loan.fineAmount, loan.overdueDays * 10);
});

test("login rate limiter rejects repeated failed attempts", async () => {
  for (let attempt = 0; attempt < 11; attempt += 1) {
    const { response } = await api("/api/login", {
      method: "POST",
      body: { email: "wrong@example.test", password: "WrongPass123!" }
    });
    assert.equal(response.status, attempt < 10 ? 401 : 429);
  }
});
