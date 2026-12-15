const path = require("node:path");
const { promisify } = require("node:util");
const { spawn } = require("node:child_process");
const {
  randomBytes,
  scrypt,
  timingSafeEqual
} = require("node:crypto");
const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const { rateLimit } = require("express-rate-limit");
const swaggerUi = require("swagger-ui-express");
const sqlite3 = require("sqlite3");
const { open } = require("sqlite");
const openApiSpec = require("./docs/openapi.json");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const siteUrl = `http://localhost:${PORT}`;
const databasePath = process.env.DATABASE_PATH || path.join(__dirname, "library.db");
const scryptAsync = promisify(scrypt);
const MAX_PREVIEW_TEXT_LENGTH = 6000;
const LOAN_FINE_PER_DAY = 10;
const BOOK_PREVIEW_SAMPLES = {
  "9789660387653": "Увечері над містом повільно згасало світло. На площі зупинився мандрівник і прислухався до голосів, що долинали з вулиць: у кожному з них жила своя надія на вільне завтра. Він розгорнув записник і занотував: пам’ять народу починається з людей, які не бояться говорити правду.",
  "9789660398765": "Ліс прокинувся раніше за село. Краплі роси збиралися на листі, а вузька стежка вела до галявини, де ніхто не наважувався затримуватися після сутінків. Марта прийшла туди по воду й почула мелодію, якої не вмів грати жоден музикант у їхньому краї.",
  "9789660398766": "Ранковий туман укрив долину, коли старійшина скликав громаду. Люди прийшли з різних дворів, але сіли півколом, як одна родина. За гірським перевалом уже здіймався пил, і кожен розумів: рішення, ухвалене цього дня, визначить не лише їхній урожай, а й долю дітей.",
  "9789660398767": "Стежка між смереками була майже непомітна, та Іван знав її з дитинства. Він зупинився біля потоку, де вода несла відбитки хмар, і раптом почув знайомий сміх. У горах пам’ять не зникає: вона повертається шумом вітру, запахом трав і голосами тих, кого бракує.",
  "9780451524935": "У коридорі годинник поспішав на кілька хвилин. Ніхто, крім Назара, цього не помічав, бо всі звикли звіряти час із табло над входом. Він записав різницю на клаптику паперу й заховав його в кишеню. Маленька помилка здавалася дрібницею, аж поки хтось не запитав, звідки він про неї знає.",
  "9780451526342": "Після зборів тварини повернулися до комори й виявили, що список запасів переписано. Кожен пам’ятав інші цифри, але ніхто не хотів сперечатися вголос. Сова запропонувала повісити таблицю на воротах, щоб усі могли перевіряти зміни. Наступного ранку таблиця зникла.",
  "9780141439518": "У невеликому містечку кожна новина встигала обійти кілька віталень ще до обіду. Коли до маєтку приїхали нові сусіди, за чаєм обговорювали вже не їхні валізи, а те, кому вони першими усміхнулися. Елеонора слухала мовчки й вирішила скласти власне враження, перш ніж повірити чужим словам.",
  "9780156012195": "На краю міста стояла стара обсерваторія, куди щоп’ятниці приходив хлопчик із кишеньковим ліхтариком. Він не шукав нових зірок — йому вистачало тих, що вже світили. Одного вечора на сходах він знайшов лист без адреси й зрозумів, що іноді найважливіша подорож починається з уважного читання."
};
// Токени се зберігають у пам’яті до перезапуску сервера.
const sessions = new Map();

let db;
let httpServer;
let allowedCorsOrigins;

function parseCorsOrigins() {
  const defaultOrigins = [
    `http://localhost:${PORT}`,
    `http://127.0.0.1:${PORT}`,
    "http://localhost:8080",
    "http://127.0.0.1:8080"
  ];
  const configuredOrigins = process.env.CORS_ORIGINS
    ? process.env.CORS_ORIGINS.split(",")
    : defaultOrigins;

  return new Set(configuredOrigins.map((value) => {
    const origin = value.trim().replace(/\/+$/, "");
    let url;
    try {
      url = new URL(origin);
    } catch {
      throw new Error(`Некоректне значення CORS_ORIGINS: "${value}".`);
    }
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.pathname !== "/" || url.search || url.hash ||
      url.username || url.password
    ) {
      throw new Error(`CORS_ORIGINS приймає лише HTTP(S) origins: "${value}".`);
    }
    return url.origin;
  }));
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function asyncRoute(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

async function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  const hash = await scryptAsync(password, salt, 64);
  return `${salt}:${hash.toString("hex")}`;
}

async function checkPassword(password, storedValue) {
  const [salt, savedHash] = storedValue.split(":");
  if (!salt || !savedHash) return false;

  const savedBuffer = Buffer.from(savedHash, "hex");
  const enteredHash = await scryptAsync(password, salt, savedBuffer.length);
  return savedBuffer.length === enteredHash.length &&
    timingSafeEqual(savedBuffer, enteredHash);
}

function publicUser(user) {
  return {
    id: user.id,
    fullName: user.fullName,
    email: user.email,
    role: user.role
  };
}

function createSession(user) {
  const token = randomBytes(32).toString("hex");
  sessions.set(token, user.id);
  return token;
}

const authenticate = asyncRoute(async (req, res, next) => {
  const authorization = req.get("Authorization") || "";
  const token = authorization.startsWith("Bearer ")
    ? authorization.slice(7)
    : "";
  const userId = sessions.get(token);

  if (!userId) {
    throw new HttpError(401, "Увійдіть до системи, щоб продовжити.");
  }

  const user = await db.get(
    "SELECT id, fullName, email, role FROM users WHERE id = ?",
    userId
  );
  if (!user) {
    sessions.delete(token);
    throw new HttpError(401, "Сеанс завершився. Увійдіть знову.");
  }

  req.user = user;
  next();
});

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ message: "У вас немає прав для цієї дії." });
      return;
    }
    next();
  };
}

const loginRateLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (_req, res) => {
    res.status(429).json({ message: "Забагато невдалих спроб входу. Спробуйте пізніше." });
  }
});

const registrationRateLimit = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 5,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (_req, res) => {
    res.status(429).json({ message: "Забагато реєстрацій із цієї адреси. Спробуйте пізніше." });
  }
});

function loanFineFields(alias = "loans") {
  const endDate = `CASE WHEN ${alias}.status = 'RETURNED'
    THEN ${alias}.returnedAt ELSE CURRENT_TIMESTAMP END`;
  const overdueDays = `CASE
    WHEN ${alias}.status IN ('BORROWED', 'RETURN_REQUESTED', 'RETURNED')
      AND ${alias}.dueAt IS NOT NULL
      AND datetime(${endDate}) > datetime(${alias}.dueAt)
    THEN MAX(1, CAST(julianday(date(${endDate})) - julianday(date(${alias}.dueAt)) AS INTEGER))
    ELSE 0
  END`;

  return `${overdueDays} AS overdueDays, (${overdueDays}) * ${LOAN_FINE_PER_DAY} AS fineAmount`;
}

function bookRatingFields(alias = "books") {
  return `(SELECT ROUND(AVG(book_reviews.rating), 1)
           FROM book_reviews WHERE book_reviews.bookId = ${alias}.id) AS averageRating,
          (SELECT COUNT(*) FROM book_reviews WHERE book_reviews.bookId = ${alias}.id) AS reviewCount`;
}

async function createTables() {
  await db.exec("PRAGMA foreign_keys = ON");

  // CREATE TABLE IF NOT EXISTS не видаляє дані під час повторного запуску.
  await db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      fullName TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      passwordHash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('ADMIN', 'CASHIER', 'READER')),
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS books (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      author TEXT NOT NULL,
      publishYear INTEGER NOT NULL,
      genre TEXT NOT NULL,
      description TEXT NOT NULL,
      previewText TEXT NOT NULL DEFAULT '',
      isbn TEXT NOT NULL UNIQUE,
      coverUrl TEXT,
      price REAL NOT NULL DEFAULT 0 CHECK (price >= 0),
      totalCopies INTEGER NOT NULL DEFAULT 1 CHECK (totalCopies >= 0),
      availableCopies INTEGER NOT NULL DEFAULT 1
        CHECK (availableCopies >= 0 AND availableCopies <= totalCopies),
      isActive INTEGER NOT NULL DEFAULT 1 CHECK (isActive IN (0, 1))
    );

    CREATE TABLE IF NOT EXISTS loans (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId INTEGER NOT NULL,
      bookId INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('RESERVED', 'BORROWED', 'RETURN_REQUESTED', 'RETURNED')),
      reservedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      returnedAt TEXT,
      issuedAt TEXT,
      dueAt TEXT,
      returnRequestedAt TEXT,
      extensionCount INTEGER NOT NULL DEFAULT 0 CHECK (extensionCount >= 0),
      FOREIGN KEY (userId) REFERENCES users(id),
      FOREIGN KEY (bookId) REFERENCES books(id)
    );

    CREATE TABLE IF NOT EXISTS book_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId INTEGER NOT NULL,
      bookId INTEGER NOT NULL,
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      reviewText TEXT NOT NULL CHECK (length(trim(reviewText)) BETWEEN 1 AND 2000),
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updatedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (userId, bookId),
      FOREIGN KEY (userId) REFERENCES users(id),
      FOREIGN KEY (bookId) REFERENCES books(id)
    );

    CREATE TABLE IF NOT EXISTS favorites (
      userId INTEGER NOT NULL,
      bookId INTEGER NOT NULL,
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (userId, bookId),
      FOREIGN KEY (userId) REFERENCES users(id),
      FOREIGN KEY (bookId) REFERENCES books(id)
    );

    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      userId INTEGER NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('PENDING', 'COMPLETED', 'CANCELLED')),
      totalPrice REAL NOT NULL DEFAULT 0 CHECK (totalPrice >= 0),
      currencyCode TEXT NOT NULL DEFAULT 'UAH',
      exchangeRate REAL NOT NULL DEFAULT 1 CHECK (exchangeRate > 0),
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (userId) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS library_settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      currencyCode TEXT NOT NULL CHECK (currencyCode IN ('UAH', 'USD', 'EUR')),
      exchangeRate REAL NOT NULL CHECK (exchangeRate > 0)
    );

    CREATE TABLE IF NOT EXISTS order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      orderId INTEGER NOT NULL,
      bookId INTEGER NOT NULL,
      title TEXT NOT NULL,
      author TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unitPrice REAL NOT NULL CHECK (unitPrice >= 0),
      FOREIGN KEY (orderId) REFERENCES orders(id) ON DELETE CASCADE,
      FOREIGN KEY (bookId) REFERENCES books(id)
    );

    CREATE TABLE IF NOT EXISTS sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      cashierId INTEGER NOT NULL,
      totalPrice REAL NOT NULL DEFAULT 0 CHECK (totalPrice >= 0),
      currencyCode TEXT NOT NULL DEFAULT 'UAH',
      exchangeRate REAL NOT NULL DEFAULT 1 CHECK (exchangeRate > 0),
      createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (cashierId) REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS sale_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      saleId INTEGER NOT NULL,
      bookId INTEGER NOT NULL,
      title TEXT NOT NULL,
      author TEXT NOT NULL,
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unitPrice REAL NOT NULL CHECK (unitPrice >= 0),
      FOREIGN KEY (saleId) REFERENCES sales(id) ON DELETE CASCADE,
      FOREIGN KEY (bookId) REFERENCES books(id)
    );

    CREATE INDEX IF NOT EXISTS orders_user_created
      ON orders (userId, createdAt DESC);
    CREATE INDEX IF NOT EXISTS orders_status_created
      ON orders (status, createdAt);
    CREATE INDEX IF NOT EXISTS order_items_order
      ON order_items (orderId);
    CREATE INDEX IF NOT EXISTS sales_created
      ON sales (createdAt DESC);
    CREATE INDEX IF NOT EXISTS sale_items_sale
      ON sale_items (saleId);
  `);

  const loanSchema = await db.get(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'loans'"
  );
  const loanColumns = await db.all("PRAGMA table_info(loans)");
  const loanColumnNames = loanColumns.map((column) => column.name);
  if (
    !loanSchema.sql.includes("'RETURN_REQUESTED'") ||
    !loanColumnNames.includes("issuedAt") ||
    !loanColumnNames.includes("dueAt") ||
    !loanColumnNames.includes("returnRequestedAt") ||
    !loanColumnNames.includes("extensionCount")
  ) {
    const loanSource = {
      reservedAt: loanColumnNames.includes("reservedAt") ? "reservedAt" : "CURRENT_TIMESTAMP",
      returnedAt: loanColumnNames.includes("returnedAt") ? "returnedAt" : "NULL",
      issuedAt: loanColumnNames.includes("issuedAt") ? "issuedAt" : "NULL",
      dueAt: loanColumnNames.includes("dueAt") ? "dueAt" : "NULL",
      returnRequestedAt: loanColumnNames.includes("returnRequestedAt") ? "returnRequestedAt" : "NULL",
      extensionCount: loanColumnNames.includes("extensionCount") ? "extensionCount" : "0"
    };
    await db.exec("PRAGMA foreign_keys = OFF");
    try {
      await db.exec("BEGIN IMMEDIATE");
      await db.exec(`
        CREATE TABLE loans_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          userId INTEGER NOT NULL,
          bookId INTEGER NOT NULL,
          status TEXT NOT NULL CHECK (status IN ('RESERVED', 'BORROWED', 'RETURN_REQUESTED', 'RETURNED')),
          reservedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          returnedAt TEXT,
          issuedAt TEXT,
          dueAt TEXT,
          returnRequestedAt TEXT,
          extensionCount INTEGER NOT NULL DEFAULT 0 CHECK (extensionCount >= 0),
          FOREIGN KEY (userId) REFERENCES users(id),
          FOREIGN KEY (bookId) REFERENCES books(id)
        );

        INSERT INTO loans_new (
          id, userId, bookId, status, reservedAt, returnedAt, issuedAt, dueAt,
          returnRequestedAt, extensionCount
        )
        SELECT id, userId, bookId, status, ${loanSource.reservedAt}, ${loanSource.returnedAt},
               ${loanSource.issuedAt}, ${loanSource.dueAt},
               ${loanSource.returnRequestedAt}, ${loanSource.extensionCount}
        FROM loans;

        DROP TABLE loans;
        ALTER TABLE loans_new RENAME TO loans;
      `);
      await db.exec("COMMIT");
    } catch (error) {
      await db.exec("ROLLBACK");
      throw error;
    } finally {
      await db.exec("PRAGMA foreign_keys = ON");
    }
  }
  await db.exec("CREATE INDEX IF NOT EXISTS loans_status_due ON loans (status, dueAt)");

  const userSchema = await db.get(
    "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'"
  );
  if (!userSchema.sql.includes("'ADMIN'") || !userSchema.sql.includes("'CASHIER'")) {
    await db.exec("PRAGMA foreign_keys = OFF");
    try {
      await db.exec("BEGIN IMMEDIATE");
      await db.exec(`
        CREATE TABLE users_new (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          fullName TEXT NOT NULL,
          email TEXT NOT NULL UNIQUE,
          passwordHash TEXT NOT NULL,
          role TEXT NOT NULL CHECK (role IN ('ADMIN', 'CASHIER', 'READER')),
          createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );

        INSERT INTO users_new (id, fullName, email, passwordHash, role, createdAt)
        SELECT id, fullName, email, passwordHash,
               CASE role WHEN 'LIBRARIAN' THEN 'ADMIN' ELSE role END,
               createdAt
        FROM users;

        DROP TABLE users;
        ALTER TABLE users_new RENAME TO users;
      `);
      await db.exec("COMMIT");
    } catch (error) {
      await db.exec("ROLLBACK");
      throw error;
    } finally {
      await db.exec("PRAGMA foreign_keys = ON");
    }
  }

  const bookColumns = await db.all("PRAGMA table_info(books)");
  if (!bookColumns.some((column) => column.name === "price")) {
    await db.exec(
      "ALTER TABLE books ADD COLUMN price REAL NOT NULL DEFAULT 0 CHECK (price >= 0)"
    );
  }
  if (!bookColumns.some((column) => column.name === "isActive")) {
    await db.exec(
      "ALTER TABLE books ADD COLUMN isActive INTEGER NOT NULL DEFAULT 1 CHECK (isActive IN (0, 1))"
    );
  }
  if (!bookColumns.some((column) => column.name === "previewText")) {
    await db.exec(
      "ALTER TABLE books ADD COLUMN previewText TEXT NOT NULL DEFAULT ''"
    );
  }

  const orderColumns = await db.all("PRAGMA table_info(orders)");
  if (!orderColumns.some((column) => column.name === "currencyCode")) {
    await db.exec(
      "ALTER TABLE orders ADD COLUMN currencyCode TEXT NOT NULL DEFAULT 'UAH'"
    );
  }
  if (!orderColumns.some((column) => column.name === "exchangeRate")) {
    await db.exec(
      "ALTER TABLE orders ADD COLUMN exchangeRate REAL NOT NULL DEFAULT 1 CHECK (exchangeRate > 0)"
    );
  }

  await db.run(
    "INSERT OR IGNORE INTO library_settings (id, currencyCode, exchangeRate) VALUES (1, 'UAH', 1)"
  );
}

async function addSeedData() {
  const demoAccounts = [
    {
      fullName: "Адміністратор бібліотеки",
      email: "admin@library.local",
      password: "Admin123!",
      role: "ADMIN"
    },
    {
      fullName: "Марія Коваленко",
      email: "reader@library.local",
      password: "Reader123!",
      role: "READER"
    }
  ];

  for (const account of demoAccounts) {
    const existingUser = await db.get(
      "SELECT id FROM users WHERE lower(email) = ?",
      account.email
    );
    if (existingUser) continue;

    const passwordHash = await hashPassword(account.password);
    await db.run(
      "INSERT INTO users (fullName, email, passwordHash, role) VALUES (?, ?, ?, ?)",
      account.fullName,
      account.email,
      passwordHash,
      account.role
    );
  }

  const bookCount = await db.get("SELECT COUNT(*) AS count FROM books");
  if (bookCount.count === 0) {
    const books = [
      {
        title: "Кобзар",
        author: "Тарас Шевченко",
        year: 1840,
        genre: "Поезія",
        isbn: "9789660387653",
        price: 180,
        description: "Збірка поезій про волю, гідність і долю України."
      },
      {
        title: "Лісова пісня",
        author: "Леся Українка",
        year: 1911,
        genre: "Драма",
        isbn: "9789660398765",
        price: 160,
        description: "Драма-феєрія про Мавку, Лукаша та світ української природи."
      },
      {
        title: "Захар Беркут",
        author: "Іван Франко",
        year: 1883,
        genre: "Історична проза",
        isbn: "9789660398766",
        price: 190,
        description: "Історична повість про громаду Тухлі та її боротьбу за свободу."
      },
      {
        title: "Тіні забутих предків",
        author: "Михайло Коцюбинський",
        year: 1911,
        genre: "Класика",
        isbn: "9789660398767",
        price: 175,
        description: "Історія кохання Івана й Марічки на тлі гуцульських звичаїв."
      },
      {
        title: "1984",
        author: "Джордж Орвелл",
        year: 1949,
        genre: "Антиутопія",
        isbn: "9780451524935",
        price: 230,
        description: "Роман про тоталітарну державу, контроль і ціну свободи."
      },
      {
        title: "Колгосп тварин",
        author: "Джордж Орвелл",
        year: 1945,
        genre: "Сатира",
        isbn: "9780451526342",
        price: 195,
        description: "Сатирична повість-притча про владу та її переродження."
      },
      {
        title: "Гордість і упередження",
        author: "Джейн Остін",
        year: 1813,
        genre: "Роман",
        isbn: "9780141439518",
        price: 210,
        description: "Класична історія Елізабет Беннет і містера Дарсі."
      },
      {
        title: "Маленький принц",
        author: "Антуан де Сент-Екзюпері",
        year: 1943,
        genre: "Казка",
        isbn: "9780156012195",
        price: 150,
        description: "Філософська казка про дружбу, відповідальність і любов."
      }
    ];

    for (const book of books) {
      await db.run(
        `INSERT INTO books
          (title, author, publishYear, genre, description, previewText, isbn, coverUrl, price, totalCopies, availableCopies)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        book.title,
        book.author,
        book.year,
        book.genre,
        book.description,
        BOOK_PREVIEW_SAMPLES[book.isbn],
        book.isbn,
        null,
        book.price,
        3,
        3
      );
    }
  }

  const booksWithoutPreview = await db.all(
    "SELECT id, isbn FROM books WHERE previewText IS NULL OR TRIM(previewText) = ''"
  );
  for (const book of booksWithoutPreview) {
    const previewText = BOOK_PREVIEW_SAMPLES[book.isbn];
    if (previewText) {
      await db.run("UPDATE books SET previewText = ? WHERE id = ?", previewText, book.id);
    }
  }
}

async function addOrderItems(orders) {
  for (const order of orders) {
    order.items = await db.all(
      `SELECT bookId, title, author, quantity, unitPrice
       FROM order_items WHERE orderId = ? ORDER BY id`,
      order.id
    );
  }
  return orders;
}

async function addSaleItems(sales) {
  for (const sale of sales) {
    sale.items = await db.all(
      `SELECT bookId, title, author, quantity, unitPrice
       FROM sale_items WHERE saleId = ? ORDER BY id`,
      sale.id
    );
  }
  return sales;
}

app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: { policy: "cross-origin" },
  strictTransportSecurity: false
}));
app.use(cors({
  origin(origin, callback) {
    if (origin === undefined || allowedCorsOrigins.has(origin)) {
      callback(null, true);
      return;
    }
    callback(new HttpError(403, "Доступ із цього домену заборонений."));
  }
}));
app.use(express.json());
app.use((req, _res, next) => {
  req.body = req.body || {};
  next();
});
app.use(express.static(path.join(__dirname, "public")));
app.use("/api-docs", swaggerUi.serve, swaggerUi.setup(openApiSpec));

app.get("/api/health", asyncRoute(async (_req, res) => {
  const database = await db.get("SELECT 1 AS available");
  if (database.available !== 1) {
    throw new HttpError(503, "База даних недоступна.");
  }
  res.json({ status: "ok", database: "ok" });
}));

app.post("/api/register", registrationRateLimit, asyncRoute(async (req, res) => {
  const fullName = typeof req.body.fullName === "string" ? req.body.fullName.trim() : "";
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";

  if (
    fullName.length < 2 || fullName.length > 120 ||
    email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
    password.length < 8 || password.length > 128
  ) {
    throw new HttpError(400, "Перевірте ім’я (2–120 символів), електронну адресу та пароль (8–128 символів).");
  }

  const passwordHash = await hashPassword(password);
  const result = await db.run(
    "INSERT INTO users (fullName, email, passwordHash, role) VALUES (?, ?, ?, 'READER')",
    fullName,
    email,
    passwordHash
  );
  const user = await db.get(
    "SELECT id, fullName, email, role FROM users WHERE id = ?",
    result.lastID
  );

  res.status(201).json({ user: publicUser(user), token: createSession(user) });
}));

app.post("/api/login", loginRateLimit, asyncRoute(async (req, res) => {
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  const password = typeof req.body.password === "string" ? req.body.password : "";
  if (email.length > 254 || password.length > 128) {
    throw new HttpError(400, "Перевірте електронну адресу та довжину пароля.");
  }
  const user = await db.get("SELECT * FROM users WHERE email = ?", email);

  if (!user || !(await checkPassword(password, user.passwordHash))) {
    throw new HttpError(401, "Неправильна електронна адреса або пароль.");
  }

  res.json({ user: publicUser(user), token: createSession(user) });
}));

app.post(
  "/api/staff",
  authenticate,
  requireRole("ADMIN"),
  asyncRoute(async (req, res) => {
    const fullName = typeof req.body.fullName === "string" ? req.body.fullName.trim() : "";
    const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
    const password = typeof req.body.password === "string" ? req.body.password : "";
    const role = req.body.role;

    if (
      fullName.length < 2 ||
      fullName.length > 120 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      email.length > 254 ||
      password.length < 8 || password.length > 128 ||
      !["ADMIN", "CASHIER"].includes(role)
    ) {
      throw new HttpError(400, "Перевірте ім’я, електронну адресу, пароль і роль працівника.");
    }

    const passwordHash = await hashPassword(password);
    const result = await db.run(
      "INSERT INTO users (fullName, email, passwordHash, role) VALUES (?, ?, ?, ?)",
      fullName,
      email,
      passwordHash,
      role
    );
    const user = await db.get(
      "SELECT id, fullName, email, role FROM users WHERE id = ?",
      result.lastID
    );
    res.status(201).json({ user: publicUser(user) });
  })
);

app.get("/api/settings", asyncRoute(async (_req, res) => {
  const settings = await db.get(
    "SELECT currencyCode, exchangeRate FROM library_settings WHERE id = 1"
  );
  res.json(settings);
}));

app.patch(
  "/api/settings",
  authenticate,
  requireRole("ADMIN"),
  asyncRoute(async (req, res) => {
    const currencyCode = req.body.currencyCode;
    const exchangeRate = req.body.exchangeRate;
    if (
      !["UAH", "USD", "EUR"].includes(currencyCode) ||
      typeof exchangeRate !== "number" ||
      !Number.isFinite(exchangeRate) ||
      exchangeRate <= 0 ||
      exchangeRate > 1000000 ||
      (currencyCode === "UAH" && exchangeRate !== 1)
    ) {
      throw new HttpError(
        400,
        "Оберіть UAH, USD або EUR та вкажіть коректний курс. Для UAH курс має дорівнювати 1."
      );
    }

    await db.run(
      "UPDATE library_settings SET currencyCode = ?, exchangeRate = ? WHERE id = 1",
      currencyCode,
      exchangeRate
    );
    const settings = await db.get(
      "SELECT currencyCode, exchangeRate FROM library_settings WHERE id = 1"
    );
    res.json({ message: "Валюту та курс оновлено.", settings });
  })
);

app.get("/api/books", asyncRoute(async (req, res) => {
  const conditions = ["isActive = 1"];
  const parameters = [];

  if (req.query.search !== undefined) {
    if (typeof req.query.search !== "string") {
      throw new HttpError(400, "Пошуковий запит має бути одним текстовим значенням.");
    }
    const searchText = req.query.search.trim();
    if (searchText.length > 100) {
      throw new HttpError(400, "Пошуковий запит не може перевищувати 100 символів.");
    }
    if (searchText) {
      const escapedSearch = searchText.replace(/[\\%_]/g, "\\$&");
      const search = `%${escapedSearch}%`;
      conditions.push(
        "(title LIKE ? ESCAPE '\\' OR author LIKE ? ESCAPE '\\' OR isbn LIKE ? ESCAPE '\\')"
      );
      parameters.push(search, search, search);
    }
  }
  if (req.query.genre !== undefined) {
    if (typeof req.query.genre !== "string" || req.query.genre.length > 80) {
      throw new HttpError(400, "Жанр має бути текстом не довше 80 символів.");
    }
    if (req.query.genre.trim()) {
      conditions.push("genre = ?");
      parameters.push(req.query.genre.trim());
    }
  }
  if (req.query.availability !== undefined) {
    if (!["available", "unavailable"].includes(req.query.availability)) {
      throw new HttpError(400, "Статус наявності має бути available або unavailable.");
    }
    conditions.push(req.query.availability === "available"
      ? "availableCopies > 0"
      : "availableCopies = 0");
  }

  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  // Значення пошуку передаються окремо від SQL-команди.
  const books = await db.all(
    `SELECT id, title, author, publishYear, genre, description, isbn,
            coverUrl, price, totalCopies, availableCopies,
            ${bookRatingFields()},
            CASE WHEN TRIM(previewText) <> '' THEN 1 ELSE 0 END AS hasPreview
     FROM books ${where} ORDER BY title COLLATE NOCASE`,
    ...parameters
  );
  res.json({ books });
}));

app.get(
  "/api/books/:id/preview",
  asyncRoute(async (req, res) => {
    const bookId = Number(req.params.id);
    if (!Number.isSafeInteger(bookId) || bookId < 1) {
      throw new HttpError(400, "Вкажіть коректний номер книги.");
    }

    const book = await db.get(
      "SELECT title, author, previewText FROM books WHERE id = ? AND isActive = 1",
      bookId
    );
    if (!book) throw new HttpError(404, "Книгу не знайдено.");
    const previewText = typeof book.previewText === "string" ? book.previewText : "";
    if (!previewText.trim()) {
      throw new HttpError(404, "Для цієї книги ознайомчий фрагмент поки недоступний.");
    }

    res.json({
      title: book.title,
      author: book.author,
      previewText: previewText.slice(0, MAX_PREVIEW_TEXT_LENGTH)
    });
  })
);

app.get(
  "/api/books/:id/reviews",
  asyncRoute(async (req, res) => {
    const bookId = Number(req.params.id);
    if (!Number.isSafeInteger(bookId) || bookId < 1) {
      throw new HttpError(400, "Вкажіть коректний номер книги.");
    }

    const book = await db.get(
      "SELECT id FROM books WHERE id = ? AND isActive = 1",
      bookId
    );
    if (!book) throw new HttpError(404, "Книгу не знайдено.");

    const reviews = await db.all(
      `SELECT book_reviews.rating, book_reviews.reviewText, book_reviews.createdAt,
              users.fullName
       FROM book_reviews
       JOIN users ON users.id = book_reviews.userId
       WHERE book_reviews.bookId = ?
       ORDER BY book_reviews.updatedAt DESC, book_reviews.id DESC`,
      bookId
    );
    const rating = await db.get(
      "SELECT ROUND(AVG(rating), 1) AS averageRating, COUNT(*) AS reviewCount FROM book_reviews WHERE bookId = ?",
      bookId
    );
    res.json({ reviews, ...rating });
  })
);

app.post(
  "/api/books/:id/reviews",
  authenticate,
  requireRole("ADMIN", "CASHIER", "READER"),
  asyncRoute(async (req, res) => {
    const bookId = Number(req.params.id);
    const { rating, reviewText } = req.body;
    if (!Number.isSafeInteger(bookId) || bookId < 1) {
      throw new HttpError(400, "Вкажіть коректний номер книги.");
    }
    if (
      !Number.isInteger(rating) || rating < 1 || rating > 5 ||
      typeof reviewText !== "string" ||
      reviewText.trim().length < 1 || reviewText.trim().length > 2000
    ) {
      throw new HttpError(400, "Оцінка має бути від 1 до 5 зірок, а відгук — до 2000 символів.");
    }

    const book = await db.get(
      "SELECT id FROM books WHERE id = ? AND isActive = 1",
      bookId
    );
    if (!book) throw new HttpError(404, "Книгу не знайдено.");

    await db.run(
      `INSERT INTO book_reviews (userId, bookId, rating, reviewText)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (userId, bookId) DO UPDATE SET
         rating = excluded.rating,
         reviewText = excluded.reviewText,
         updatedAt = CURRENT_TIMESTAMP`,
      req.user.id,
      bookId,
      rating,
      reviewText.trim()
    );
    res.json({ message: "Ваш відгук збережено." });
  })
);

app.get(
  "/api/my-favorites",
  authenticate,
  requireRole("READER"),
  asyncRoute(async (req, res) => {
    const books = await db.all(
      `SELECT books.id, books.title, books.author, books.publishYear, books.genre,
              books.description, books.isbn, books.coverUrl, books.price,
              books.totalCopies, books.availableCopies, ${bookRatingFields()}
       FROM favorites
       JOIN books ON books.id = favorites.bookId
       WHERE favorites.userId = ? AND books.isActive = 1
       ORDER BY favorites.createdAt DESC`,
      req.user.id
    );
    res.json({ books });
  })
);

app.post(
  "/api/books/:id/favorite",
  authenticate,
  requireRole("READER"),
  asyncRoute(async (req, res) => {
    const bookId = Number(req.params.id);
    if (!Number.isSafeInteger(bookId) || bookId < 1) {
      throw new HttpError(400, "Вкажіть коректний номер книги.");
    }
    const book = await db.get(
      "SELECT id FROM books WHERE id = ? AND isActive = 1",
      bookId
    );
    if (!book) throw new HttpError(404, "Книгу не знайдено.");

    await db.run(
      "INSERT OR IGNORE INTO favorites (userId, bookId) VALUES (?, ?)",
      req.user.id,
      bookId
    );
    res.json({ message: "Книгу додано до обраного." });
  })
);

app.delete(
  "/api/books/:id/favorite",
  authenticate,
  requireRole("READER"),
  asyncRoute(async (req, res) => {
    const bookId = Number(req.params.id);
    if (!Number.isSafeInteger(bookId) || bookId < 1) {
      throw new HttpError(400, "Вкажіть коректний номер книги.");
    }

    await db.run(
      "DELETE FROM favorites WHERE userId = ? AND bookId = ?",
      req.user.id,
      bookId
    );
    res.json({ message: "Книгу вилучено з обраного." });
  })
);

app.post(
  "/api/books",
  authenticate,
  requireRole("ADMIN"),
  asyncRoute(async (req, res) => {
    const {
      title,
      author,
      publishYear,
      genre,
      description,
      isbn,
      coverUrl,
      totalCopies,
      previewText = ""
    } = req.body;
    const price = req.body.price === undefined ? 0 : req.body.price;

    if (
      typeof title !== "string" || !title.trim() ||
      title.trim().length > 200 ||
      typeof author !== "string" || !author.trim() || author.trim().length > 160 ||
      !Number.isInteger(publishYear) || publishYear < 0 || publishYear > 2100 ||
      typeof genre !== "string" || !genre.trim() || genre.trim().length > 80 ||
      typeof description !== "string" || !description.trim() || description.trim().length > 2000 ||
      typeof isbn !== "string" || !isbn.trim() || isbn.trim().length > 20 ||
      !Number.isInteger(totalCopies) || totalCopies < 1 || totalCopies > 100000 ||
      typeof price !== "number" || !Number.isFinite(price) || price < 0 || price > 1000000000 ||
      typeof previewText !== "string" || previewText.length > MAX_PREVIEW_TEXT_LENGTH
    ) {
      throw new HttpError(400, "Перевірте заповнення всіх обов’язкових полів книги.");
    }

    if (
      coverUrl !== undefined && coverUrl !== null &&
      (typeof coverUrl !== "string" || (coverUrl.trim() && !/^https?:\/\//i.test(coverUrl.trim())))
    ) {
      throw new HttpError(400, "Посилання на обкладинку має починатися з http:// або https://.");
    }

    const result = await db.run(
      `INSERT INTO books
        (title, author, publishYear, genre, description, previewText, isbn, coverUrl, price, totalCopies, availableCopies)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      title.trim(),
      author.trim(),
      publishYear,
      genre.trim(),
      description.trim(),
      previewText.trim(),
      isbn.trim(),
      typeof coverUrl === "string" && coverUrl.trim() ? coverUrl.trim() : null,
      price,
      totalCopies,
      totalCopies
    );
    const book = await db.get("SELECT * FROM books WHERE id = ?", result.lastID);
    res.status(201).json({ book });
  })
);

app.patch(
  "/api/books/:id/price",
  authenticate,
  requireRole("ADMIN"),
  asyncRoute(async (req, res) => {
    const price = req.body.price;
    if (typeof price !== "number" || !Number.isFinite(price) || price < 0 || price > 1000000000) {
      throw new HttpError(400, "Ціна має бути невід’ємним числом.");
    }

    const book = await db.get(
      "SELECT id FROM books WHERE id = ? AND isActive = 1",
      req.params.id
    );
    if (!book) throw new HttpError(404, "Книгу не знайдено.");

    await db.run("UPDATE books SET price = ? WHERE id = ?", price, book.id);
    const updatedBook = await db.get("SELECT id, price FROM books WHERE id = ?", book.id);
    res.json({ book: updatedBook });
  })
);

app.patch(
  "/api/books/:id/stock",
  authenticate,
  requireRole("ADMIN"),
  asyncRoute(async (req, res) => {
    const totalCopies = req.body.totalCopies;
    if (!Number.isInteger(totalCopies) || totalCopies < 0 || totalCopies > 100000) {
      throw new HttpError(400, "Кількість примірників має бути цілим невід’ємним числом.");
    }

    let transactionStarted = false;
    try {
      await db.exec("BEGIN IMMEDIATE TRANSACTION");
      transactionStarted = true;

      const book = await db.get(
        "SELECT id, totalCopies, availableCopies FROM books WHERE id = ? AND isActive = 1",
        req.params.id
      );
      if (!book) throw new HttpError(404, "Активну книгу не знайдено.");

      const heldCopies = book.totalCopies - book.availableCopies;
      if (totalCopies < heldCopies) {
        throw new HttpError(
          409,
          `Не можна зменшити залишок нижче ${heldCopies} примірників, які зараз заброньовані або очікують видачі.`
        );
      }

      const availableCopies = totalCopies - heldCopies;
      await db.run(
        "UPDATE books SET totalCopies = ?, availableCopies = ? WHERE id = ?",
        totalCopies,
        availableCopies,
        book.id
      );

      await db.exec("COMMIT");
      transactionStarted = false;
      res.json({
        message: "Кількість примірників оновлено.",
        book: { id: book.id, totalCopies, availableCopies }
      });
    } catch (error) {
      if (transactionStarted) await db.exec("ROLLBACK");
      throw error;
    }
  })
);

app.delete(
  "/api/books/:id",
  authenticate,
  requireRole("ADMIN"),
  asyncRoute(async (req, res) => {
    const book = await db.get(
      "SELECT id FROM books WHERE id = ? AND isActive = 1",
      req.params.id
    );
    if (!book) throw new HttpError(404, "Активну книгу не знайдено.");

    await db.run("UPDATE books SET isActive = 0 WHERE id = ?", book.id);
    res.json({
      message: "Книгу вилучено з каталогу. Історію замовлень і бронювань збережено."
    });
  })
);

app.post(
  "/api/orders",
  authenticate,
  requireRole("READER"),
  asyncRoute(async (req, res) => {
    const items = req.body.items;
    if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
      throw new HttpError(400, "Додайте до замовлення від 1 до 50 позицій.");
    }

    const quantities = new Map();
    for (const item of items) {
      if (
        !item ||
        !Number.isInteger(item.bookId) || item.bookId < 1 ||
        !Number.isInteger(item.quantity) || item.quantity < 1
      ) {
        throw new HttpError(400, "Перевірте книги та кількість примірників у замовленні.");
      }

      const quantity = (quantities.get(item.bookId) || 0) + item.quantity;
      if (quantity > 99) {
        throw new HttpError(400, "Для однієї книги можна замовити не більше 99 примірників.");
      }
      quantities.set(item.bookId, quantity);
    }

    let transactionStarted = false;
    try {
      await db.exec("BEGIN IMMEDIATE TRANSACTION");
      transactionStarted = true;

      const settings = await db.get(
        "SELECT currencyCode, exchangeRate FROM library_settings WHERE id = 1"
      );
      const orderResult = await db.run(
        `INSERT INTO orders (userId, status, currencyCode, exchangeRate)
         VALUES (?, 'PENDING', ?, ?)`,
        req.user.id,
        settings.currencyCode,
        settings.exchangeRate
      );
      let totalCents = 0;

      for (const [bookId, quantity] of quantities) {
        const book = await db.get("SELECT * FROM books WHERE id = ?", bookId);
        if (!book || !book.isActive) {
          throw new HttpError(404, "Одну з книг замовлення вилучено з каталогу.");
        }
        if (book.availableCopies < quantity) {
          throw new HttpError(409, `Недостатньо примірників книги «${book.title}».`);
        }

        const update = await db.run(
          "UPDATE books SET availableCopies = availableCopies - ? WHERE id = ? AND availableCopies >= ?",
          quantity,
          bookId,
          quantity
        );
        if (update.changes !== 1) {
          throw new HttpError(409, `Примірники книги «${book.title}» щойно закінчилися.`);
        }

        const unitPriceCents = Math.round(book.price * 100);
        totalCents += unitPriceCents * quantity;
        await db.run(
          `INSERT INTO order_items (orderId, bookId, title, author, quantity, unitPrice)
           VALUES (?, ?, ?, ?, ?, ?)`,
          orderResult.lastID,
          bookId,
          book.title,
          book.author,
          quantity,
          unitPriceCents / 100
        );
      }

      const totalPrice = totalCents / 100;
      await db.run(
        "UPDATE orders SET totalPrice = ? WHERE id = ?",
        totalPrice,
        orderResult.lastID
      );
      await db.exec("COMMIT");
      transactionStarted = false;

      res.status(201).json({
        message: "Замовлення оформлено. Оплатіть його під час отримання в касі.",
        orderId: orderResult.lastID,
        totalPrice,
        currencyCode: settings.currencyCode,
        exchangeRate: settings.exchangeRate
      });
    } catch (error) {
      if (transactionStarted) await db.exec("ROLLBACK");
      throw error;
    }
  })
);

app.post(
  "/api/books/:id/reserve",
  authenticate,
  requireRole("READER"),
  asyncRoute(async (req, res) => {
    let transactionStarted = false;

    try {
      // Транзакція не дозволяє двом читачам забронювати останній примірник одночасно.
      await db.exec("BEGIN IMMEDIATE TRANSACTION");
      transactionStarted = true;

      const book = await db.get("SELECT * FROM books WHERE id = ?", req.params.id);
      if (!book || !book.isActive) throw new HttpError(404, "Книгу не знайдено.");
      if (book.availableCopies < 1) {
        throw new HttpError(409, "Наразі немає вільних примірників цієї книги.");
      }

      const existingLoan = await db.get(
        `SELECT id FROM loans
         WHERE userId = ? AND bookId = ? AND status = 'RESERVED'`,
        req.user.id,
        book.id
      );
      if (existingLoan) {
        throw new HttpError(409, "Ви вже забронювали цю книгу.");
      }

      const update = await db.run(
        "UPDATE books SET availableCopies = availableCopies - 1 WHERE id = ? AND availableCopies > 0",
        book.id
      );
      if (update.changes !== 1) {
        throw new HttpError(409, "Книгу щойно забронював інший читач.");
      }

      const loan = await db.run(
        "INSERT INTO loans (userId, bookId, status) VALUES (?, ?, 'RESERVED')",
        req.user.id,
        book.id
      );
      await db.exec("COMMIT");
      transactionStarted = false;

      res.status(201).json({ message: "Книгу заброньовано.", loanId: loan.lastID });
    } catch (error) {
      if (transactionStarted) await db.exec("ROLLBACK");
      throw error;
    }
  })
);

app.post(
  "/api/books/:id/issue",
  authenticate,
  requireRole("ADMIN"),
  asyncRoute(async (req, res) => {
    if (!Number.isInteger(req.body.loanId) || req.body.loanId < 1) {
      throw new HttpError(400, "Вкажіть коректне бронювання для видачі.");
    }
    let transactionStarted = false;

    try {
      await db.exec("BEGIN IMMEDIATE TRANSACTION");
      transactionStarted = true;

      const loan = await db.get(
        `SELECT id FROM loans
         WHERE id = ? AND bookId = ? AND status = 'RESERVED'`,
        req.body.loanId,
        req.params.id
      );
      if (!loan) throw new HttpError(404, "Активне бронювання цієї книги не знайдено.");

      const result = await db.run(
        `UPDATE loans
         SET status = 'BORROWED',
             issuedAt = CURRENT_TIMESTAMP,
             dueAt = datetime('now', '+14 days')
         WHERE id = ? AND status = 'RESERVED'`,
        loan.id
      );
      if (result.changes !== 1) {
        throw new HttpError(409, "Бронювання вже було оброблено.");
      }

      const issuedLoan = await db.get(
        "SELECT issuedAt, dueAt FROM loans WHERE id = ?",
        loan.id
      );
      await db.exec("COMMIT");
      transactionStarted = false;
      res.json({
        message: "Книгу видано. Поверніть її протягом 14 днів.",
        loan: issuedLoan
      });
    } catch (error) {
      if (transactionStarted) await db.exec("ROLLBACK");
      throw error;
    }
  })
);

app.post(
  "/api/books/:id/return",
  authenticate,
  requireRole("ADMIN"),
  asyncRoute(async (req, res) => {
    if (req.body.loanId !== undefined && (!Number.isInteger(req.body.loanId) || req.body.loanId < 1)) {
      throw new HttpError(400, "Вкажіть коректне бронювання або видачу для повернення.");
    }
    let transactionStarted = false;

    try {
      await db.exec("BEGIN IMMEDIATE TRANSACTION");
      transactionStarted = true;

      const loan = req.body.loanId
        ? await db.get(
          "SELECT * FROM loans WHERE id = ? AND bookId = ? AND status IN ('RESERVED', 'BORROWED', 'RETURN_REQUESTED')",
            req.body.loanId,
            req.params.id
          )
        : await db.get(
          "SELECT * FROM loans WHERE bookId = ? AND status IN ('RESERVED', 'BORROWED', 'RETURN_REQUESTED') ORDER BY reservedAt LIMIT 1",
            req.params.id
          );
      if (!loan) throw new HttpError(404, "Активну видачу або бронювання цієї книги не знайдено.");

      await db.run(
        "UPDATE loans SET status = 'RETURNED', returnedAt = CURRENT_TIMESTAMP WHERE id = ?",
        loan.id
      );
      await db.run(
        "UPDATE books SET availableCopies = MIN(totalCopies, availableCopies + 1) WHERE id = ?",
        req.params.id
      );

      await db.exec("COMMIT");
      transactionStarted = false;
      res.json({
        message: loan.status === "RESERVED" ? "Бронювання скасовано." : "Повернення книги підтверджено."
      });
    } catch (error) {
      if (transactionStarted) await db.exec("ROLLBACK");
      throw error;
    }
  })
);

app.post(
  "/api/my-books/:loanId/return-request",
  authenticate,
  requireRole("READER"),
  asyncRoute(async (req, res) => {
    const loanId = Number(req.params.loanId);
    if (!Number.isSafeInteger(loanId) || loanId < 1) {
      throw new HttpError(400, "Вкажіть коректний номер видачі.");
    }

    const result = await db.run(
      `UPDATE loans
       SET status = 'RETURN_REQUESTED', returnRequestedAt = CURRENT_TIMESTAMP
       WHERE id = ? AND userId = ? AND status = 'BORROWED'`,
      loanId,
      req.user.id
    );
    if (result.changes !== 1) {
      throw new HttpError(409, "Повернути можна лише книгу, яка зараз у вас на руках.");
    }
    res.json({ message: "Запит на повернення надіслано бібліотекарю." });
  })
);

app.post(
  "/api/my-books/:loanId/extend",
  authenticate,
  requireRole("READER"),
  asyncRoute(async (req, res) => {
    const loanId = Number(req.params.loanId);
    if (!Number.isSafeInteger(loanId) || loanId < 1) {
      throw new HttpError(400, "Вкажіть коректний номер видачі.");
    }

    const loan = await db.get(
      "SELECT dueAt, extensionCount FROM loans WHERE id = ? AND userId = ? AND status = 'BORROWED'",
      loanId,
      req.user.id
    );
    if (!loan) throw new HttpError(404, "Активну видачу не знайдено.");
    if (!loan.dueAt || loan.extensionCount > 0) {
      throw new HttpError(409, "Строк цієї видачі вже не можна продовжити.");
    }
    const overdue = await db.get("SELECT datetime(?) < datetime('now') AS isOverdue", loan.dueAt);
    if (overdue.isOverdue) {
      throw new HttpError(409, "Прострочену книгу не можна продовжити. Поверніть її бібліотекарю.");
    }

    const result = await db.run(
      `UPDATE loans
       SET dueAt = datetime(dueAt, '+14 days'), extensionCount = extensionCount + 1
       WHERE id = ? AND userId = ? AND status = 'BORROWED'
         AND extensionCount = 0 AND datetime(dueAt) >= datetime('now')`,
      loanId,
      req.user.id
    );
    if (result.changes !== 1) {
      throw new HttpError(409, "Цю видачу вже було змінено. Оновіть сторінку та спробуйте ще раз.");
    }

    const updatedLoan = await db.get("SELECT dueAt FROM loans WHERE id = ?", loanId);
    res.json({ message: "Строк повернення продовжено на 14 днів.", loan: updatedLoan });
  })
);

app.get(
  "/api/my-books/:userId",
  authenticate,
  asyncRoute(async (req, res) => {
    const requestedUserId = Number(req.params.userId);
    if (req.user.role !== "ADMIN" && req.user.id !== requestedUserId) {
      throw new HttpError(403, "Ви можете переглядати лише власні книги.");
    }

    const loans = await db.all(
      `SELECT loans.id AS loanId, loans.status, loans.reservedAt,
              loans.issuedAt, loans.dueAt, loans.returnedAt,
              loans.returnRequestedAt, loans.extensionCount,
              ${loanFineFields()},
              books.id AS bookId, books.title, books.author, books.genre,
              books.coverUrl, books.isbn
       FROM loans
       JOIN books ON books.id = loans.bookId
       WHERE loans.userId = ?
       ORDER BY loans.reservedAt DESC`,
      requestedUserId
    );
    res.json({ loans });
  })
);

app.get(
  "/api/my-orders",
  authenticate,
  requireRole("READER"),
  asyncRoute(async (req, res) => {
    const orders = await db.all(
      `SELECT id, status, totalPrice, currencyCode, exchangeRate, createdAt
       FROM orders WHERE userId = ?
       ORDER BY createdAt DESC, id DESC`,
      req.user.id
    );
    res.json({ orders: await addOrderItems(orders) });
  })
);

app.get(
  "/api/loans",
  authenticate,
  requireRole("ADMIN", "CASHIER"),
  asyncRoute(async (_req, res) => {
    const loans = await db.all(
      `SELECT loans.id AS loanId, loans.status, loans.reservedAt,
              loans.issuedAt, loans.dueAt, loans.returnRequestedAt,
              ${loanFineFields()},
              users.fullName, users.email,
              books.id AS bookId, books.title, books.author, books.isbn
       FROM loans
       JOIN users ON users.id = loans.userId
       JOIN books ON books.id = loans.bookId
       WHERE loans.status IN ('RESERVED', 'BORROWED', 'RETURN_REQUESTED')
       ORDER BY loans.reservedAt`
    );
    res.json({ loans });
  })
);

app.get(
  "/api/reports/loans.csv",
  authenticate,
  requireRole("ADMIN"),
  asyncRoute(async (_req, res) => {
    const loans = await db.all(
      `SELECT books.title, books.author, users.fullName, users.email,
              loans.status, loans.issuedAt, loans.dueAt, loans.returnedAt,
              ${loanFineFields()}
       FROM loans
       JOIN users ON users.id = loans.userId
       JOIN books ON books.id = loans.bookId
       WHERE loans.issuedAt IS NOT NULL
       ORDER BY loans.issuedAt DESC, loans.id DESC`
    );
    const columns = [
      ["Книга", "title"],
      ["Автор", "author"],
      ["Читач", "fullName"],
      ["Електронна пошта", "email"],
      ["Статус", "status"],
      ["Дата видачі", "issuedAt"],
      ["Строк повернення", "dueAt"],
      ["Дата повернення", "returnedAt"],
      ["Днів прострочення", "overdueDays"],
      ["Пеня (грн)", "fineAmount"]
    ];
    const csvCell = (value) => {
      const text = String(value ?? "");
      const safeText = /^[\s]*[=+\-@]/.test(text) ? `'${text}` : text;
      return `"${safeText.replaceAll('"', '""')}"`;
    };
    const rows = [
      columns.map(([label]) => csvCell(label)).join(","),
      ...loans.map((loan) => columns.map(([, key]) => csvCell(loan[key])).join(","))
    ];
    res
      .status(200)
      .set({
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="library-loans-report.csv"',
        "Cache-Control": "no-store"
      })
      .send(`\uFEFF${rows.join("\r\n")}`);
  })
);

app.get(
  "/api/loans/statistics",
  authenticate,
  requireRole("ADMIN"),
  asyncRoute(async (_req, res) => {
    const statistics = await db.get(
      `SELECT
         COALESCE(SUM(CASE WHEN isActive = 1 THEN totalCopies ELSE 0 END), 0) AS totalBooks,
         (SELECT COUNT(*) FROM loans WHERE status IN ('BORROWED', 'RETURN_REQUESTED')) AS booksOnLoan,
         (SELECT COUNT(*) FROM loans
          WHERE status IN ('BORROWED', 'RETURN_REQUESTED') AND dueAt < datetime('now')) AS overdueReturns
       FROM books`
    );
    res.json({ statistics });
  })
);

app.get(
  "/api/orders",
  authenticate,
  requireRole("ADMIN", "CASHIER"),
  asyncRoute(async (_req, res) => {
    const orders = await db.all(
      `SELECT orders.id, orders.status, orders.totalPrice,
              orders.currencyCode, orders.exchangeRate, orders.createdAt,
              users.fullName, users.email
       FROM orders
       JOIN users ON users.id = orders.userId
       WHERE orders.status = 'PENDING'
       ORDER BY orders.createdAt, orders.id`
    );
    res.json({ orders: await addOrderItems(orders) });
  })
);

app.get(
  "/api/sales",
  authenticate,
  requireRole("ADMIN", "CASHIER"),
  asyncRoute(async (_req, res) => {
    const sales = await db.all(
      `SELECT sales.id, sales.totalPrice, sales.currencyCode, sales.exchangeRate,
              sales.createdAt, users.fullName AS cashierName
       FROM sales
       JOIN users ON users.id = sales.cashierId
       ORDER BY sales.createdAt DESC, sales.id DESC
       LIMIT 50`
    );
    res.json({ sales: await addSaleItems(sales) });
  })
);

app.post(
  "/api/sales",
  authenticate,
  requireRole("ADMIN", "CASHIER"),
  asyncRoute(async (req, res) => {
    const items = req.body.items;
    if (!Array.isArray(items) || items.length === 0 || items.length > 50) {
      throw new HttpError(400, "Додайте до продажу від 1 до 50 позицій.");
    }

    const quantities = new Map();
    for (const item of items) {
      if (
        !item ||
        !Number.isInteger(item.bookId) || item.bookId < 1 ||
        !Number.isInteger(item.quantity) || item.quantity < 1
      ) {
        throw new HttpError(400, "Перевірте книги та кількість примірників у продажу.");
      }

      const quantity = (quantities.get(item.bookId) || 0) + item.quantity;
      if (quantity > 99) {
        throw new HttpError(400, "Для однієї книги можна продати не більше 99 примірників.");
      }
      quantities.set(item.bookId, quantity);
    }

    let transactionStarted = false;
    try {
      await db.exec("BEGIN IMMEDIATE TRANSACTION");
      transactionStarted = true;

      const settings = await db.get(
        "SELECT currencyCode, exchangeRate FROM library_settings WHERE id = 1"
      );
      const saleResult = await db.run(
        `INSERT INTO sales (cashierId, currencyCode, exchangeRate)
         VALUES (?, ?, ?)`,
        req.user.id,
        settings.currencyCode,
        settings.exchangeRate
      );
      let totalCents = 0;

      for (const [bookId, quantity] of quantities) {
        const book = await db.get(
          "SELECT id, title, author, price FROM books WHERE id = ? AND isActive = 1",
          bookId
        );
        if (!book) throw new HttpError(404, "Одну з книг вилучено з каталогу.");

        const update = await db.run(
          `UPDATE books
           SET availableCopies = availableCopies - ?, totalCopies = totalCopies - ?
           WHERE id = ? AND availableCopies >= ? AND totalCopies >= ?`,
          quantity,
          quantity,
          bookId,
          quantity,
          quantity
        );
        if (update.changes !== 1) {
          throw new HttpError(409, `Недостатньо примірників книги «${book.title}» для продажу.`);
        }

        const unitPriceCents = Math.round(book.price * 100);
        totalCents += unitPriceCents * quantity;
        await db.run(
          `INSERT INTO sale_items (saleId, bookId, title, author, quantity, unitPrice)
           VALUES (?, ?, ?, ?, ?, ?)`,
          saleResult.lastID,
          bookId,
          book.title,
          book.author,
          quantity,
          unitPriceCents / 100
        );
      }

      const totalPrice = totalCents / 100;
      await db.run(
        "UPDATE sales SET totalPrice = ? WHERE id = ?",
        totalPrice,
        saleResult.lastID
      );
      await db.exec("COMMIT");
      transactionStarted = false;

      res.status(201).json({
        message: "Продаж зареєстровано, залишок книг оновлено.",
        saleId: saleResult.lastID,
        totalPrice,
        currencyCode: settings.currencyCode,
        exchangeRate: settings.exchangeRate
      });
    } catch (error) {
      if (transactionStarted) await db.exec("ROLLBACK");
      throw error;
    }
  })
);

app.post(
  "/api/orders/:id/complete",
  authenticate,
  requireRole("ADMIN", "CASHIER"),
  asyncRoute(async (req, res) => {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId < 1) {
      throw new HttpError(400, "Некоректний номер замовлення.");
    }

    let transactionStarted = false;
    try {
      await db.exec("BEGIN IMMEDIATE TRANSACTION");
      transactionStarted = true;

      const order = await db.get(
        "SELECT id, status FROM orders WHERE id = ?",
        orderId
      );
      if (!order) throw new HttpError(404, "Замовлення не знайдено.");
      if (order.status !== "PENDING") {
        throw new HttpError(409, "Замовлення вже оброблено.");
      }

      const items = await db.all(
        "SELECT bookId, quantity FROM order_items WHERE orderId = ?",
        orderId
      );
      for (const item of items) {
        const result = await db.run(
          `UPDATE books
           SET totalCopies = totalCopies - ?
           WHERE id = ? AND totalCopies >= ?
             AND availableCopies <= totalCopies - ?`,
          item.quantity,
          item.bookId,
          item.quantity,
          item.quantity
        );
        if (result.changes !== 1) {
          throw new HttpError(
            409,
            "Не вдалося оновити залишок книги для цього замовлення. Перевірте склад."
          );
        }
      }

      await db.run(
        "UPDATE orders SET status = 'COMPLETED' WHERE id = ?",
        orderId
      );
      await db.exec("COMMIT");
      transactionStarted = false;
      res.json({ message: "Оплату підтверджено. Замовлення позначено як придбане." });
    } catch (error) {
      if (transactionStarted) await db.exec("ROLLBACK");
      throw error;
    }
  })
);

app.post(
  "/api/orders/:id/cancel",
  authenticate,
  requireRole("ADMIN", "CASHIER"),
  asyncRoute(async (req, res) => {
    const orderId = Number(req.params.id);
    if (!Number.isInteger(orderId) || orderId < 1) {
      throw new HttpError(400, "Некоректний номер замовлення.");
    }

    let transactionStarted = false;
    try {
      await db.exec("BEGIN IMMEDIATE TRANSACTION");
      transactionStarted = true;

      const order = await db.get(
        "SELECT id, status FROM orders WHERE id = ?",
        orderId
      );
      if (!order) throw new HttpError(404, "Замовлення не знайдено.");
      if (order.status !== "PENDING") {
        throw new HttpError(409, "Можна скасувати лише неоплачене замовлення.");
      }

      const items = await db.all(
        "SELECT bookId, quantity FROM order_items WHERE orderId = ?",
        orderId
      );
      await db.run(
        "UPDATE orders SET status = 'CANCELLED' WHERE id = ?",
        orderId
      );
      for (const item of items) {
        await db.run(
          "UPDATE books SET availableCopies = MIN(totalCopies, availableCopies + ?) WHERE id = ?",
          item.quantity,
          item.bookId
        );
      }

      await db.exec("COMMIT");
      transactionStarted = false;
      res.json({ message: "Замовлення скасовано, примірники повернено до каталогу." });
    } catch (error) {
      if (transactionStarted) await db.exec("ROLLBACK");
      throw error;
    }
  })
);

app.use("/api", (_req, res) => {
  res.status(404).json({ message: "API-маршрут не знайдено." });
});

app.use((error, _req, res, _next) => {
  if (
    error &&
    error.code === "SQLITE_CONSTRAINT" &&
    /UNIQUE constraint failed/.test(error.message)
  ) {
    res.status(409).json({ message: "Користувач із такою адресою або ISBN уже існує." });
    return;
  }
  if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
    res.status(400).json({ message: "Надіслано некоректні дані." });
    return;
  }

  const status = error instanceof HttpError ? error.status : 500;
  const message = error instanceof HttpError
    ? error.message
    : "Сталася помилка сервера. Спробуйте ще раз.";
  if (status === 500) console.error("Помилка сервера:", error);
  res.status(status).json({ message });
});

async function startServer() {
  allowedCorsOrigins = parseCorsOrigins();
  db = await open({
    filename: databasePath,
    driver: sqlite3.Database
  });
  await createTables();
  await addSeedData();

  httpServer = app.listen(PORT);
  httpServer.on("error", async (error) => {
    if (error.code === "EADDRINUSE") {
      console.error(
        `Порт ${PORT} уже зайнятий. Закрийте попередній сервер або задайте інший порт через змінну PORT.`
      );
    } else {
      console.error("Не вдалося запустити HTTP-сервер:", error);
    }
    if (db) {
      const connection = db;
      db = undefined;
      try {
        await connection.close();
      } catch (closeError) {
        console.error("Не вдалося закрити базу даних після помилки запуску:", closeError);
      }
    }
    process.exitCode = 1;
  });
  httpServer.on("listening", () => {
    console.log(`Сервер запущено: ${siteUrl}`);
    console.log("Демо-профілі для перевірки: admin@library.local / Admin123!, reader@library.local / Reader123!");
    openBrowser();
  });
}

function openBrowser() {
  if (process.env.OPEN_BROWSER === "0") return;

  let command;
  let argumentsList;
  if (process.platform === "win32") {
    command = "cmd.exe";
    argumentsList = ["/c", "start", "", siteUrl];
  } else if (process.platform === "darwin") {
    command = "open";
    argumentsList = [siteUrl];
  } else if (process.platform === "linux") {
    command = "xdg-open";
    argumentsList = [siteUrl];
  } else {
    console.log(`Відкрийте сайт вручну: ${siteUrl}`);
    return;
  }

  const browser = spawn(command, argumentsList, {
    detached: true,
    stdio: "ignore",
    windowsHide: true
  });
  browser.on("error", () => {
    console.log(`Відкрийте сайт вручну: ${siteUrl}`);
  });
  browser.unref();
}

startServer().catch((error) => {
  console.error("Не вдалося запустити сервер:", error);
  if (db) {
    db.close().finally(() => {
      process.exitCode = 1;
    });
  } else {
    process.exitCode = 1;
  }
});

async function closeServer() {
  if (httpServer && httpServer.listening) {
    await new Promise((resolve, reject) => {
      httpServer.close((error) => error ? reject(error) : resolve());
    });
  }
  if (db) {
    const connection = db;
    db = undefined;
    await connection.close();
  }
}

function handleShutdown() {
  closeServer().catch((error) => {
    console.error("Не вдалося коректно зупинити сервер:", error);
    process.exitCode = 1;
  });
}

process.once("SIGINT", handleShutdown);
process.once("SIGTERM", handleShutdown);
