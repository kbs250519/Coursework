# Автоматизована система бібліотеки

Навчальний вебзастосунок для каталогу бібліотеки, бронювання, видачі та повернення книг, обліку замовлень і продажів. Користувацький інтерфейс написаний без frontend-фреймворків; сервер надає REST API та зберігає дані у SQLite.

## Технологічний стек

| Частина | Технології |
|---|---|
| Frontend | HTML5, CSS3, Vanilla JavaScript |
| Backend | Node.js 22, Express 4, REST API |
| Основна БД застосунку | SQLite через `sqlite` і `sqlite3` |
| API-документація | OpenAPI 3.0, Swagger UI |
| CMS інтеграція | WordPress REST API, власний PHP-плагін і шорткод |
| Контейнери | Docker, Docker Compose |
| БД CMS | MySQL 8 (використовується WordPress; бібліотечні дані лишаються в SQLite) |
| Автотести | Вбудований `node:test`, HTTP-інтеграційні тести |

## Можливості

- Пошук книг за назвою, автором та ISBN; фільтри за жанром і наявністю.
- Ознайомчі фрагменти з окремою читалкою, темами та керуванням розміром шрифту.
- Реєстрація читачів, вхід і розмежування ролей `READER`, `CASHIER` та `ADMIN`.
- Бронювання доступних примірників; видача заброньованої книги на 14 днів; повернення й запити на повернення.
- Особистий кабінет, історія позик і замовлень, обране, відгуки та оцінки.
- Автоматичне обчислення прострочення й пені: 10 грн за кожен день.
- Адмін-статистика, облік ціни та залишків, CSV-звіт у UTF-8 з BOM.
- Касові продажі, замовлення самовивозу та налаштування валюти (UAH/USD/EUR).
- Інтеграція новин через WordPress REST API з демо-новинами у разі недоступності WordPress.
- WordPress-плагін із шорткодом `[library_catalog]` для показу каталогу й наявності.
- Swagger UI для інтерактивного перегляду API, перевірка готовності сервера та SQLite.
- Обмеження частоти спроб входу й реєстрації, allowlist CORS та стандартні HTTP security headers.

Платіжний сервіс не підключено: замовлення сплачуються під час отримання в касі. Активні сесії та лічильники обмеження запитів зберігаються в пам’яті процесу. `npm audit` також виявляє вразливості в транзитивному ланцюжку залежностей `sqlite3` 5.1.7; автоматичне major-оновлення драйвера не застосовувалось без перевірки сумісності. Перед публічним production-розгортанням потрібно оновити й перевірити цей ланцюжок, а також налаштувати HTTPS, секрети, журналювання, резервне копіювання та розгортання.

## Локальний запуск

Потрібні Node.js 22+ і npm. З кореня проєкту:

```powershell
npm install
npm test
npm start
```

Сайт буде доступний на <http://localhost:3000>, інтерактивна документація API — на <http://localhost:3000/api-docs>, перевірка готовності — на <http://localhost:3000/api/health>. За потреби змініть порт через змінну `PORT`; шлях до файлу БД задається змінною `DATABASE_PATH`. За замовчуванням SQLite-файл створюється як `library.db` у корені проєкту. `OPEN_BROWSER=0` вимикає автоматичне відкриття сайту. Якщо порт уже зайнятий, сервер підкаже як вибрати інший. `CORS_ORIGINS` задає дозволені origin-и через кому; локально типовими є адреси застосунку та WordPress.

## Тестові облікові записи

На новій базі сервер створює демо-акаунти. Якщо адреса вже є у базі, її пароль або роль не перезаписуються.

| Роль | Логін | Пароль |
|---|---|---|
| Адміністратор / бібліотекар (`ADMIN`) | `admin@library.local` | `Admin123!` |
| Читач (`READER`) | `reader@library.local` | `Reader123!` |

Демо-профіль касира не створюється. Адміністратор може створити профіль `ADMIN` або `CASHIER` через панель працівників; касир має доступ до касових продажів, замовлень і списку позик, але не може керувати каталогом чи підтверджувати повернення.

Відкрита реєстрація створює лише читачів. Паролі зберігаються у вигляді scrypt-хешу. Невдалі спроби входу та реєстрація обмежуються за IP. API-сесії наразі живуть у пам’яті сервера.

## Docker Compose

Потрібні Docker Engine і Docker Compose v2. Створіть локальний `.env` на основі шаблону та задайте власні паролі:

```powershell
Copy-Item .env.example .env
```

Відредагуйте `.env` (поля `WP_DB_PASSWORD` і `MYSQL_ROOT_PASSWORD` мають бути різними), після чого запустіть:

```powershell
docker compose up --build -d
docker compose logs -f library
```

- Бібліотека: <http://localhost:3000>
- Swagger UI: <http://localhost:3000/api-docs>
- WordPress: <http://localhost:8080>

Під час першого запуску завершіть налаштування WordPress у браузері, активуйте **Library Sync Catalog** у панелі плагінів і додайте `[library_catalog]` на потрібну сторінку. Плагін уже монтується контейнером у `wp-content/plugins/library-sync-plugin`. WordPress зберігає власні дані у MySQL; файл SQLite бібліотеки та файли WordPress зберігаються в окремих Docker volumes. Порти можна змінити змінними `LIBRARY_PORT` і `WORDPRESS_PORT`; паролі не додавайте до Git.

Щоб зупинити сервіси й залишити дані у volumes:

```powershell
docker compose down
```

## WordPress інтеграція

Frontend запитує WordPress REST API за адресою `/wp-json/wp/v2/posts?_embed=1`; для локального середовища базова адреса налаштована на `http://localhost:8080`. Якщо WordPress недоступний, секція новин показує демо-картки. Для іншого порту/хоста змініть відповідне значення WordPress API у метаданих `public/index.html`.

Плагін лежить у [wordpress-plugin/](./wordpress-plugin/). Шорткод `[library_catalog]` завантажує книги з API бібліотеки й показує наявність. За потреби можна задати `api_url` та `limit`, наприклад:

```text
[library_catalog api_url="http://localhost:3000/api/books" limit="12"]
```

## API

Усі маршрути описані та доступні для інтерактивного виклику в [Swagger UI](http://localhost:3000/api-docs). Для захищених маршрутів отримайте токен через `POST /api/login`, натисніть **Authorize** і передайте його як Bearer-токен.

Основні маршрути:

| Маршрути | Призначення / доступ |
|---|---|
| `GET /api/health` | Перевірка доступності API та SQLite |
| `POST /api/register`, `POST /api/login` | Реєстрація читача та вхід; обмеження частоти запитів |
| `POST /api/staff` | Створення профілю `ADMIN` або `CASHIER`; потрібна роль `ADMIN` |
| `GET /api/settings`, `PATCH /api/settings` | Перегляд налаштувань; змінює `ADMIN` |
| `GET /api/books` | Публічний каталог; `search`, `genre`, `availability` |
| `POST /api/books`, `PATCH /api/books/:id/price`, `PATCH /api/books/:id/stock`, `DELETE /api/books/:id` | Керування каталогом; `ADMIN` |
| `GET /api/books/:id/preview` | Публічний фрагмент (до 6 000 символів) |
| `GET/POST /api/books/:id/reviews` | Перегляд відгуків та оцінок; відгук можуть залишити автентифіковані користувачі |
| `GET /api/my-favorites`, `POST/DELETE /api/books/:id/favorite` | Обране читача |
| `POST /api/books/:id/reserve` | Бронювання читачем за наявності вільного примірника |
| `POST /api/books/:id/issue`, `POST /api/books/:id/return` | Видача заброньованої книги й підтвердження повернення; `ADMIN` |
| `POST /api/my-books/:loanId/extend`, `POST /api/my-books/:loanId/return-request` | Продовження позики та запит на повернення читачем |
| `GET /api/my-books/:userId`, `GET /api/my-orders` | Позики й замовлення користувача |
| `GET /api/loans`, `GET /api/loans/statistics` | Активні позики для `ADMIN`/`CASHIER`; статистика лише `ADMIN` |
| `GET /api/reports/loans.csv` | CSV-звіт про видачі та пені; `ADMIN` |
| `POST /api/orders`, `GET /api/my-orders` | Замовлення й історія читача |
| `GET /api/orders`, `POST /api/orders/:id/complete`, `POST /api/orders/:id/cancel` | Обробка замовлень працівниками (`ADMIN`/`CASHIER`) |
| `GET/POST /api/sales` | Перегляд продажів і реєстрація продажу (`ADMIN`/`CASHIER`) |

## Структура репозиторію

```text
server.js                 Express API, SQLite та бізнес-логіка
public/                   HTML, CSS і клієнтський JavaScript
docs/openapi.json         OpenAPI 3.0 специфікація
docs/UML_DIAGRAMS.md      Use Case, ER та Sequence діаграми
test/server.test.js       API інтеграційні тести
wordpress-plugin/         WordPress плагін каталогу
Dockerfile                Контейнер бібліотечного застосунку
docker-compose.yml        Застосунок, WordPress і MySQL
```

## UML

Діаграми сценаріїв використання, структури БД і процесу видачі/повернення: [docs/UML_DIAGRAMS.md](./docs/UML_DIAGRAMS.md).

Матеріали українською для демонстрації та захисту проєкту: [docs/Матеріали_до_захисту.docx](./docs/Матеріали_до_захисту.docx).
