const TOKEN_KEY = "libraryToken";
const USER_KEY = "libraryUser";
const CART_KEY = "libraryCart";

let token = localStorage.getItem(TOKEN_KEY) || "";
let currentUser = readSavedUser();
let cart = readCart();
let activeProfileTab = "orders";
let activeLoanFilter = "RESERVED";
let toastTimer;
let knownGenres = null;
let favoriteBookIds = new Set();
let selectedBook = null;
let previewBook = null;
let previewRequestId = 0;
let previewFontSize = 18;
let previewTheme = "light";
let currencySettings = { currencyCode: "UAH", exchangeRate: 1 };
let searchTimer;
let catalogRequestId = 0;

function readSavedUser() {
  try {
    const savedUser = localStorage.getItem(USER_KEY);
    const user = savedUser ? JSON.parse(savedUser) : null;
    if (user && user.role === "LIBRARIAN") user.role = "ADMIN";
    return user;
  } catch {
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(TOKEN_KEY);
    token = "";
    return null;
  }
}

function readCart() {
  try {
    const savedCart = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
    if (!Array.isArray(savedCart)) return [];
    return savedCart.filter((item) =>
      item &&
      Number.isInteger(item.bookId) &&
      item.bookId > 0 &&
      Number.isInteger(item.quantity) &&
      item.quantity > 0 &&
      item.quantity <= 99
    );
  } catch {
    localStorage.removeItem(CART_KEY);
    return [];
  }
}

function saveCart() {
  localStorage.setItem(CART_KEY, JSON.stringify(cart));
  updateCartBadge();
}

function updateCartBadge() {
  const count = cart.reduce((total, item) => total + item.quantity, 0);
  document.querySelector("#cart-count").textContent = String(count);
  document.querySelector("#hero-cart-count").textContent = String(count);
  document.querySelector("#cart-item-count").textContent =
    `${cart.length} ${cart.length === 1 ? "позиція" : "позицій"} · ${count} шт.`;
}

function setActiveView(viewId) {
  document.querySelectorAll(".page-view").forEach((view) => {
    view.hidden = view.id !== viewId;
  });
  document.querySelectorAll(".primary-nav [data-view]").forEach((button) => {
    const isActive = button.dataset.view === viewId;
    button.classList.toggle("is-active", isActive);
    if (isActive) button.setAttribute("aria-current", "page");
    else button.removeAttribute("aria-current");
  });

  if (viewId === "cart-view") {
    renderCart().catch((error) => showToast(error.message, true));
  } else if (viewId === "catalog-view") {
    loadBooks();
  } else if (viewId === "new-arrivals-view") {
    loadNewArrivals();
  } else if (viewId === "profile-view") {
    if (currentUser && currentUser.role === "READER") {
      if (activeProfileTab === "orders") {
        loadReaderOrders().catch((error) => showToast(error.message, true));
      } else if (activeProfileTab === "loans") {
        loadReaderLoans().catch((error) => showToast(error.message, true));
      } else {
        loadReaderFavorites().catch((error) => showToast(error.message, true));
      }
    } else if (currentUser && ["ADMIN", "CASHIER"].includes(currentUser.role)) {
      loadStaffLoans().catch((error) => showToast(error.message, true));
      loadStaffOrders().catch((error) => showToast(error.message, true));
      loadStaffSales().catch((error) => showToast(error.message, true));
      loadCashierBooks().catch((error) => showToast(error.message, true));
    }
  }
}

class ApiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function api(url, options = {}) {
  const headers = { "Content-Type": "application/json", ...options.headers };
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(url, { ...options, headers });
  } catch {
    throw new ApiError("Немає зв’язку із сервером. Запустіть npm start у папці проєкту.", 0);
  }
  let result = {};
  try {
    result = await response.json();
  } catch {
    result = {};
  }

  if (!response.ok) {
    if (response.status === 401) clearSession();
    throw new ApiError(result.message || "Не вдалося виконати запит.", response.status);
  }
  return result;
}

function showToast(message, isError = false) {
  const toast = document.querySelector("#toast");
  toast.textContent = message;
  toast.classList.toggle("is-error", isError);
  toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.hidden = true;
  }, 4200);
}

function showCatalogNotice(message) {
  const notice = document.querySelector("#notice");
  notice.textContent = message;
  notice.hidden = !message;
}

function saveSession(session) {
  token = session.token;
  currentUser = session.user;
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(currentUser));
  updateUserInterface();
  if (!document.querySelector("#profile-view").hidden) {
    setActiveView("profile-view");
  }
}

function clearSession() {
  token = "";
  currentUser = null;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  updateUserInterface();
}

function updateUserInterface() {
  const isLoggedIn = Boolean(currentUser && token);
  const isAdmin = isLoggedIn && currentUser.role === "ADMIN";
  const isStaff = isLoggedIn && ["ADMIN", "CASHIER"].includes(currentUser.role);
  const loginButton = document.querySelector("#login-button");
  const registerButton = document.querySelector("#register-button");
  const logoutButton = document.querySelector("#logout-button");
  const userLabel = document.querySelector("#current-user");
  const readerPanel = document.querySelector("#reader-panel");
  const staffPanel = document.querySelector("#staff-panel");
  const statisticsPanel = document.querySelector("#staff-statistics-panel");
  const guestProfile = document.querySelector("#guest-profile");
  const readerCardButton = document.querySelector("#reader-card-button");
  const reportButton = document.querySelector("#download-loans-report");

  loginButton.hidden = isLoggedIn;
  registerButton.hidden = isLoggedIn;
  logoutButton.hidden = !isLoggedIn;
  userLabel.hidden = !isLoggedIn;
  const roleLabels = { ADMIN: "Бібліотекар", CASHIER: "Касир", READER: "Читач" };
  userLabel.textContent = isLoggedIn
    ? `${currentUser.fullName} · ${roleLabels[currentUser.role] || "Користувач"}`
    : "";
  readerPanel.hidden = !isLoggedIn || currentUser.role !== "READER";
  staffPanel.hidden = !isStaff;
  statisticsPanel.hidden = !isAdmin;
  document.querySelector("#staff-loans-panel").hidden = !isAdmin;
  guestProfile.hidden = isLoggedIn;
  document.querySelector("#profile-summary").textContent = isLoggedIn
    ? `${currentUser.fullName} · ${currentUser.email}`
    : "";
  document.querySelector("#staff-title").textContent = isAdmin
    ? "Панель бібліотекаря"
    : "Панель касира";
  document.querySelector("#add-book-form").hidden = !isAdmin;
  document.querySelector("#create-staff-form").hidden = !isAdmin;
  document.querySelector("#currency-settings-form").hidden = !isAdmin;
  readerCardButton.hidden = !isLoggedIn || currentUser.role !== "READER";
  reportButton.hidden = !isAdmin;

  if (isLoggedIn && currentUser.role === "READER") {
    loadReaderLoans().catch((error) => showToast(error.message, true));
    loadReaderFavorites().catch((error) => showToast(error.message, true));
  } else {
    favoriteBookIds.clear();
  }
  if (isStaff) {
    loadStaffLoans().catch((error) => showToast(error.message, true));
    if (isAdmin) loadStaffStatistics().catch((error) => showToast(error.message, true));
    loadStaffOrders().catch((error) => showToast(error.message, true));
    loadStaffSales().catch((error) => showToast(error.message, true));
    loadCashierBooks().catch((error) => showToast(error.message, true));
  }
  updateCartBadge();
}

function escapeXml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function splitCoverTitle(title) {
  const words = title.split(/\s+/);
  const lines = [];
  let line = "";

  for (const word of words) {
    const nextLine = line ? `${line} ${word}` : word;
    if (nextLine.length > 18 && line) {
      lines.push(line);
      line = word;
    } else {
      line = nextLine;
    }
  }
  if (line) lines.push(line);
  if (lines.length > 3) {
    lines.length = 3;
    lines[2] = `${lines[2].slice(0, 15)}…`;
  }
  return lines;
}

function formatPrice(value, settings = currencySettings) {
  const price = Number(value);
  return price === 0
    ? "Безкоштовно"
    : new Intl.NumberFormat("uk-UA", {
        style: "currency",
        currency: settings.currencyCode
      }).format(price * settings.exchangeRate);
}

function formatFine(value) {
  return new Intl.NumberFormat("uk-UA", {
    style: "currency",
    currency: "UAH",
    maximumFractionDigits: 0
  }).format(Number(value) || 0);
}

function addToCart(bookId) {
  const item = cart.find((entry) => entry.bookId === bookId);
  if (item && item.quantity >= 99) {
    showToast("У кошику вже максимальна кількість примірників цієї книги.", true);
    return;
  }
  if (item) item.quantity += 1;
  else cart.push({ bookId, quantity: 1 });
  saveCart();
  showToast("Книгу додано до кошика.");
}

function createCoverImage(book, index) {
  const palettes = [
    ["#315d49", "#d9b675", "#f7edda"],
    ["#6d4550", "#d8a880", "#f6e8d8"],
    ["#435975", "#c79c63", "#f3eadc"],
    ["#7a5943", "#d9c08c", "#faf1df"]
  ];
  const [background, accent, paper] = palettes[index % palettes.length];
  const titleLines = splitCoverTitle(book.title)
    .map((line, lineIndex) =>
      `<tspan x="38" dy="${lineIndex === 0 ? 0 : 42}">${escapeXml(line)}</tspan>`
    )
    .join("");
  const svg = `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 560">
      <defs>
        <linearGradient id="paper" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stop-color="${paper}"/>
          <stop offset="1" stop-color="#e7d8bd"/>
        </linearGradient>
      </defs>
      <rect width="400" height="560" fill="${background}"/>
      <rect x="17" y="17" width="366" height="526" rx="8" fill="url(#paper)"/>
      <path d="M17 17h24v526H17z" fill="${accent}"/>
      <circle cx="310" cy="112" r="52" fill="${accent}" opacity=".72"/>
      <circle cx="310" cy="112" r="36" fill="none" stroke="${background}" stroke-width="2"/>
      <path d="M268 112h84M310 70v84" stroke="${background}" stroke-width="1.5" opacity=".8"/>
      <text x="54" y="76" fill="${background}" font-family="Georgia,serif" font-size="15" letter-spacing="3">ЧИТАЛЬНЯ</text>
      <path d="M54 96h160" stroke="${accent}" stroke-width="3"/>
      <text x="54" y="230" fill="${background}" font-family="Georgia,serif" font-size="34" font-weight="700">${titleLines}</text>
      <path d="M54 382h235" stroke="${accent}" stroke-width="2"/>
      <text x="54" y="418" fill="${background}" font-family="Arial,sans-serif" font-size="17">${escapeXml(book.author)}</text>
      <text x="54" y="500" fill="${background}" font-family="Arial,sans-serif" font-size="12" letter-spacing="2">УНІВЕРСИТЕТСЬКА БІБЛІОТЕКА</text>
    </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function bookRatingLabel(book) {
  const reviewCount = Number(book.reviewCount) || 0;
  return reviewCount > 0
    ? `★ ${Number(book.averageRating).toFixed(1)} · ${reviewCount} ${reviewCountLabel(reviewCount)}`
    : "Ще немає оцінок";
}

function reviewCountLabel(count) {
  const lastTwoDigits = count % 100;
  const lastDigit = count % 10;
  if (lastTwoDigits >= 11 && lastTwoDigits <= 14) return "відгуків";
  if (lastDigit === 1) return "відгук";
  if (lastDigit >= 2 && lastDigit <= 4) return "відгуки";
  return "відгуків";
}

function renderBooks(books, gridSelector = "#book-grid", countSelector = "#book-count") {
  const grid = document.querySelector(gridSelector);
  const count = document.querySelector(countSelector);
  grid.replaceChildren();
  if (count) count.textContent = `${books.length} ${books.length === 1 ? "книга" : "книг"}`;

  if (books.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "За вашим запитом книг не знайдено. Спробуйте змінити фільтри.";
    grid.append(empty);
    return;
  }

  for (const [index, book] of books.entries()) {
    const card = document.createElement("article");
    card.className = "book-card";
    card.style.setProperty("--card-index", String(index));

    const cover = document.createElement("div");
    cover.className = "book-cover";
    const image = document.createElement("img");
    image.src = book.coverUrl || createCoverImage(book, index);
    image.alt = `Обкладинка книги «${book.title}»`;
    image.loading = "lazy";
    image.addEventListener("error", () => {
      image.src = createCoverImage(book, index);
    }, { once: true });
    cover.append(image);

    const availability = document.createElement("span");
    availability.className = `availability${book.availableCopies < 1 ? " is-empty" : ""}`;
    availability.textContent = book.availableCopies > 0
      ? `В наявності: ${book.availableCopies} шт.`
      : "Немає в наявності";
    cover.append(availability);

    const info = document.createElement("div");
    info.className = "book-info";
    const genre = document.createElement("p");
    genre.className = "book-genre";
    genre.textContent = book.genre;
    const title = document.createElement("h3");
    title.textContent = book.title;
    const author = document.createElement("p");
    author.className = "book-author";
    author.textContent = `${book.author} · ${book.publishYear}`;
    const rating = document.createElement("p");
    rating.className = "book-rating";
    rating.textContent = bookRatingLabel(book);
    const description = document.createElement("p");
    description.className = "muted-text";
    description.textContent = book.description;
    const priceRow = document.createElement("div");
    priceRow.className = "book-price-row";
    const priceLabel = document.createElement("span");
    priceLabel.className = "book-price";
    priceLabel.textContent = formatPrice(book.price);
    priceRow.append(priceLabel);

    let stockEditor = null;
    if (currentUser && currentUser.role === "ADMIN") {
      const priceForm = document.createElement("form");
      priceForm.className = "price-editor";
      const priceInput = document.createElement("input");
      priceInput.type = "number";
      priceInput.min = "0";
      priceInput.step = "0.01";
      priceInput.required = true;
      priceInput.value = String(book.price);
      priceInput.setAttribute("aria-label", `Нова ціна книги «${book.title}» у гривнях`);
      const savePriceButton = document.createElement("button");
      savePriceButton.className = "button button-quiet";
      savePriceButton.type = "submit";
      savePriceButton.textContent = "Зберегти";
      priceForm.append(priceInput, savePriceButton);
      priceForm.addEventListener("submit", async (event) => {
        event.preventDefault();
        savePriceButton.disabled = true;
        try {
          await api(`/api/books/${book.id}/price`, {
            method: "PATCH",
            body: JSON.stringify({ price: Number(priceInput.value) })
          });
          showToast("Ціну книги оновлено.");
          await refreshCatalogViews();
        } catch (error) {
          showToast(error.message || "Не вдалося змінити ціну.", true);
        } finally {
          savePriceButton.disabled = false;
        }
      });
      priceRow.append(priceForm);

      stockEditor = document.createElement("form");
      stockEditor.className = "stock-editor";
      const stockLabel = document.createElement("label");
      stockLabel.textContent = "Усього примірників";
      const stockInput = document.createElement("input");
      stockInput.type = "number";
      stockInput.min = "0";
      stockInput.step = "1";
      stockInput.required = true;
      stockInput.value = String(book.totalCopies);
      stockInput.setAttribute("aria-label", `Загальна кількість примірників книги «${book.title}»`);
      stockLabel.append(stockInput);
      const stockButton = document.createElement("button");
      stockButton.className = "button button-quiet";
      stockButton.type = "submit";
      stockButton.textContent = "Оновити";
      stockEditor.append(stockLabel, stockButton);
      stockEditor.addEventListener("submit", async (event) => {
        event.preventDefault();
        stockButton.disabled = true;
        try {
          const result = await api(`/api/books/${book.id}/stock`, {
            method: "PATCH",
            body: JSON.stringify({ totalCopies: Number(stockInput.value) })
          });
          showToast(
            `${result.message} Доступно: ${result.book.availableCopies} примірників.`
          );
          await refreshCatalogViews();
        } catch (error) {
          showToast(error.message || "Не вдалося оновити кількість примірників.", true);
        } finally {
          stockButton.disabled = false;
        }
      });
    }

    const actions = document.createElement("div");
    actions.className = "book-actions";
    if (currentUser && currentUser.role === "READER") {
      const favoriteButton = document.createElement("button");
      const isFavorite = favoriteBookIds.has(book.id);
      favoriteButton.type = "button";
      favoriteButton.className = `button button-quiet${isFavorite ? " is-favorite" : ""}`;
      favoriteButton.textContent = isFavorite ? "★ В обраному" : "☆ В обране";
      favoriteButton.setAttribute("aria-pressed", String(isFavorite));
      favoriteButton.setAttribute(
        "aria-label",
        `${isFavorite ? "Вилучити з обраного" : "Додати до обраного"}: ${book.title}`
      );
      favoriteButton.addEventListener("click", () => toggleBookFavorite(book.id));
      actions.append(favoriteButton);
    }
    const detailsButton = document.createElement("button");
    detailsButton.type = "button";
    detailsButton.className = "button button-quiet";
    detailsButton.textContent = "Докладніше";
    detailsButton.addEventListener("click", () => openBookDialog(book, index));
    actions.append(detailsButton);

    if (book.hasPreview) {
      const previewButton = document.createElement("button");
      previewButton.type = "button";
      previewButton.className = "button button-quiet";
      previewButton.textContent = "Читати фрагмент";
      previewButton.addEventListener("click", () => openBookPreview(book));
      actions.append(previewButton);
    }

    if (!currentUser || currentUser.role === "READER") {
      const buyButton = document.createElement("button");
      buyButton.type = "button";
      buyButton.className = "button button-primary";
      buyButton.textContent = currentUser ? "Додати до кошика" : "Увійти для покупки";
      buyButton.disabled = book.availableCopies < 1;
      buyButton.addEventListener("click", () => {
        if (currentUser) addToCart(book.id);
        else openAuthDialog("login");
      });

      const reserveButton = document.createElement("button");
      reserveButton.type = "button";
      reserveButton.className = "button button-quiet";
      reserveButton.textContent = book.availableCopies > 0 ? "Забронювати" : "Немає примірників";
      reserveButton.disabled = book.availableCopies < 1;
      reserveButton.addEventListener("click", () => {
        if (currentUser) reserveBook(book.id);
        else openAuthDialog("login");
      });
      actions.append(buyButton, reserveButton);
    } else if (currentUser.role === "ADMIN") {
      const deleteButton = document.createElement("button");
      deleteButton.type = "button";
      deleteButton.className = "button button-danger";
      deleteButton.textContent = "Вилучити з каталогу";
      deleteButton.addEventListener("click", async () => {
        const confirmed = window.confirm(
          `Вилучити «${book.title}» з каталогу? Історію замовлень і бронювань буде збережено.`
        );
        if (!confirmed) return;

        deleteButton.disabled = true;
        try {
          const result = await api(`/api/books/${book.id}`, { method: "DELETE" });
          showToast(result.message);
          await refreshCatalogViews();
        } catch (error) {
          showToast(error.message || "Не вдалося вилучити книгу.", true);
        } finally {
          deleteButton.disabled = false;
        }
      });
      actions.append(deleteButton);
    }

    info.append(genre, title, author, rating, description, priceRow);
    if (stockEditor) info.append(stockEditor);
    info.append(actions);
    card.append(cover, info);
    grid.append(card);
  }
}

function openBookDialog(book, index) {
  selectedBook = book;
  const dialog = document.querySelector("#book-dialog");
  const image = document.querySelector("#book-dialog-image");
  image.src = book.coverUrl || createCoverImage(book, index);
  image.alt = `Обкладинка книги «${book.title}»`;
  image.onerror = () => {
    image.onerror = null;
    image.src = createCoverImage(book, index);
  };
  document.querySelector("#book-dialog-title").textContent = book.title;
  document.querySelector("#book-dialog-genre").textContent = book.genre;
  document.querySelector("#book-dialog-author").textContent =
    `${book.author} · ${book.publishYear}`;
  document.querySelector("#book-dialog-description").textContent = book.description;
  document.querySelector("#book-dialog-isbn").textContent = book.isbn;
  document.querySelector("#book-dialog-stock").textContent =
    book.availableCopies > 0 ? `${book.availableCopies} прим.` : "Немає в наявності";
  document.querySelector("#book-dialog-price").textContent = formatPrice(book.price);

  const actions = document.querySelector("#book-dialog-actions");
  const canOrder = !currentUser || currentUser.role === "READER";
  actions.hidden = !canOrder;
  const addButton = document.querySelector("#book-dialog-add");
  const reserveButton = document.querySelector("#book-dialog-reserve");
  addButton.disabled = book.availableCopies < 1;
  reserveButton.disabled = book.availableCopies < 1;
  addButton.textContent = currentUser ? "Додати до кошика" : "Увійти для покупки";
  reserveButton.textContent = currentUser ? "Забронювати" : "Увійти для бронювання";
  const reviewForm = document.querySelector("#book-review-form");
  reviewForm.reset();
  reviewForm.hidden = !currentUser;
  document.querySelector("#book-review-login").hidden = Boolean(currentUser);
  dialog.showModal();
  loadBookReviews(book.id).catch((error) => showToast(error.message, true));
}

async function loadBookReviews(bookId) {
  const result = await api(`/api/books/${bookId}/reviews`);
  const summary = document.querySelector("#book-review-summary");
  summary.textContent = result.reviewCount > 0
    ? `★ ${Number(result.averageRating).toFixed(1)} / 5 · ${result.reviewCount} ${reviewCountLabel(result.reviewCount)}`
    : "Ще немає оцінок";

  const list = document.querySelector("#book-review-list");
  list.replaceChildren();
  if (result.reviews.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "Поки ніхто не залишив відгук.";
    list.append(empty);
    return;
  }

  for (const review of result.reviews) {
    const item = document.createElement("article");
    item.className = "review-card";
    const heading = document.createElement("div");
    heading.className = "review-heading";
    const author = document.createElement("strong");
    author.textContent = review.fullName;
    const rating = document.createElement("span");
    rating.className = "review-stars";
    rating.setAttribute("aria-label", `Оцінка: ${review.rating} з 5`);
    rating.textContent = `${"★".repeat(review.rating)}${"☆".repeat(5 - review.rating)}`;
    heading.append(author, rating);
    const text = document.createElement("p");
    text.textContent = review.reviewText;
    const date = document.createElement("time");
    date.textContent = formatDate(review.createdAt);
    item.append(heading, text, date);
    list.append(item);
  }
}

async function submitBookReview(event) {
  event.preventDefault();
  if (!selectedBook || !currentUser) return;
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  const submitButton = formElement.querySelector("button[type='submit']");
  submitButton.disabled = true;
  try {
    const result = await api(`/api/books/${selectedBook.id}/reviews`, {
      method: "POST",
      body: JSON.stringify({
        rating: Number(form.get("rating")),
        reviewText: form.get("reviewText")
      })
    });
    showToast(result.message);
    await loadBookReviews(selectedBook.id);
    await refreshCatalogViews();
  } catch (error) {
    showToast(error.message || "Не вдалося зберегти відгук.", true);
  } finally {
    submitButton.disabled = false;
  }
}

function updateReaderProgress() {
  const scroll = document.querySelector("#reader-scroll");
  const maxScroll = scroll.scrollHeight - scroll.clientHeight;
  const progress = maxScroll > 0
    ? Math.round((scroll.scrollTop / maxScroll) * 100)
    : 100;
  document.querySelector("#reader-progress").value = progress;
  document.querySelector("#reader-progress-label").textContent = `${progress}%`;
}

function renderReaderText(text) {
  const content = document.querySelector("#reader-content");
  content.replaceChildren();
  const paragraphs = text.split(/\n\s*\n/).map((paragraph) => paragraph.trim()).filter(Boolean);
  for (const paragraphText of paragraphs) {
    const paragraph = document.createElement("p");
    paragraph.textContent = paragraphText;
    content.append(paragraph);
  }
}

async function openBookPreview(book) {
  previewBook = book;
  const requestId = ++previewRequestId;
  const dialog = document.querySelector("#preview-reader-dialog");
  const scroll = document.querySelector("#reader-scroll");
  document.querySelector("#preview-reader-title").textContent = book.title;
  document.querySelector("#preview-reader-author").textContent = book.author;
  document.querySelector("#reader-content").textContent = "Завантаження фрагмента…";
  document.querySelector("#reader-content").style.fontSize = `${previewFontSize}px`;
  document.querySelector("#reader-font-size").textContent = `${previewFontSize} px`;
  dialog.classList.remove("reader-theme-light", "reader-theme-sepia", "reader-theme-dark");
  dialog.classList.add(`reader-theme-${previewTheme}`);
  document.querySelectorAll("[data-reader-theme]").forEach((button) => {
    button.setAttribute("aria-pressed", String(button.dataset.readerTheme === previewTheme));
  });
  const purchaseButton = document.querySelector("#preview-purchase-button");
  purchaseButton.disabled = book.availableCopies < 1 ||
    (currentUser !== null && currentUser.role !== "READER");
  purchaseButton.textContent = book.availableCopies < 1
    ? "Немає примірників"
    : !currentUser
      ? "Увійти для покупки"
      : currentUser.role === "READER"
        ? "Перейти до кошика"
        : "Покупка доступна читачам";
  scroll.scrollTop = 0;
  document.querySelector("#reader-progress").value = 0;
  document.querySelector("#reader-progress-label").textContent = "0%";
  if (!dialog.open) dialog.showModal();

  try {
    const result = await api(`/api/books/${book.id}/preview`);
    if (requestId !== previewRequestId || !dialog.open) return;
    document.querySelector("#preview-reader-title").textContent = result.title;
    document.querySelector("#preview-reader-author").textContent = result.author;
    renderReaderText(result.previewText);
    updateReaderProgress();
  } catch (error) {
    if (requestId === previewRequestId) {
      document.querySelector("#reader-content").textContent =
        "Не вдалося завантажити фрагмент. Спробуйте ще раз.";
      showToast(error.message || "Не вдалося завантажити фрагмент.", true);
    }
  }
}

async function renderCart() {
  const list = document.querySelector("#cart-items");
  const checkoutButton = document.querySelector("#checkout-button");
  list.replaceChildren();
  updateCartBadge();

  if (cart.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    const message = document.createElement("p");
    message.textContent = "Кошик поки порожній.";
    const browseButton = document.createElement("button");
    browseButton.className = "button button-primary";
    browseButton.type = "button";
    browseButton.textContent = "Перейти до каталогу";
    browseButton.addEventListener("click", () => setActiveView("catalog-view"));
    empty.append(message, browseButton);
    list.append(empty);
    document.querySelector("#cart-total").textContent = formatPrice(0);
    checkoutButton.disabled = true;
    return;
  }

  const result = await api("/api/books");
  const books = new Map(result.books.map((book) => [book.id, book]));
  let totalCents = 0;
  let unavailable = false;

  for (const item of cart) {
    const book = books.get(item.bookId);
    const row = document.createElement("article");
    row.className = "cart-item";
    if (!book) {
      unavailable = true;
      const missing = document.createElement("p");
      missing.textContent = "Ця книга більше недоступна в каталозі.";
      const removeButton = document.createElement("button");
      removeButton.className = "text-button";
      removeButton.type = "button";
      removeButton.textContent = "Видалити";
      removeButton.addEventListener("click", () => {
        cart = cart.filter((entry) => entry.bookId !== item.bookId);
        saveCart();
        renderCart().catch((error) => showToast(error.message, true));
      });
      row.append(missing, removeButton);
    } else {
      const title = document.createElement("h3");
      title.textContent = book.title;
      const author = document.createElement("p");
      author.className = "muted-text";
      author.textContent = book.author;
      const unitPriceCents = Math.round(Number(book.price) * 100);
      totalCents += unitPriceCents * item.quantity;

      const details = document.createElement("div");
      details.className = "cart-item-details";
      details.append(title, author);

      const price = document.createElement("p");
      price.className = "cart-item-price";
      price.textContent = `${formatPrice(book.price)} за примірник`;

      const quantityLabel = document.createElement("label");
      quantityLabel.className = "cart-quantity";
      quantityLabel.textContent = "Кількість";
      const quantity = document.createElement("input");
      quantity.type = "number";
      quantity.min = "1";
      quantity.max = "99";
      quantity.value = String(item.quantity);
      quantity.setAttribute("aria-label", `Кількість книги «${book.title}»`);
      quantity.addEventListener("change", () => {
        const newQuantity = Number(quantity.value);
        if (!Number.isInteger(newQuantity) || newQuantity < 1 || newQuantity > 99) {
          quantity.value = String(item.quantity);
          return;
        }
        item.quantity = newQuantity;
        saveCart();
        renderCart().catch((error) => showToast(error.message, true));
      });
      quantityLabel.append(quantity);

      const subtotal = document.createElement("strong");
      subtotal.className = "cart-item-subtotal";
      subtotal.textContent = formatPrice(unitPriceCents * item.quantity / 100);

      const removeButton = document.createElement("button");
      removeButton.className = "text-button";
      removeButton.type = "button";
      removeButton.textContent = "Видалити";
      removeButton.addEventListener("click", () => {
        cart = cart.filter((entry) => entry.bookId !== item.bookId);
        saveCart();
        renderCart().catch((error) => showToast(error.message, true));
      });

      if (book.availableCopies < item.quantity) {
        unavailable = true;
        const stockNote = document.createElement("p");
        stockNote.className = "stock-warning";
        stockNote.textContent = `Зараз доступно лише ${book.availableCopies} прим.`;
        details.append(stockNote);
      }

      row.append(details, price, quantityLabel, subtotal, removeButton);
    }
    list.append(row);
  }

  document.querySelector("#cart-total").textContent = formatPrice(totalCents / 100);
  checkoutButton.disabled = unavailable ||
    (currentUser !== null && currentUser.role !== "READER");
}

async function submitOrder(event) {
  event.preventDefault();
  if (!currentUser) {
    openAuthDialog("login");
    return;
  }
  if (currentUser.role !== "READER") {
    showToast("Оформити замовлення може лише читач.", true);
    return;
  }
  if (cart.length === 0) return;

  const checkoutButton = document.querySelector("#checkout-button");
  checkoutButton.disabled = true;
  try {
    const result = await api("/api/orders", {
      method: "POST",
      body: JSON.stringify({ items: cart })
    });
    cart = [];
    saveCart();
    showToast(`${result.message} Сума: ${formatPrice(result.totalPrice, result)}.`);
    activeProfileTab = "orders";
    document.querySelector("#orders-panel").hidden = false;
    document.querySelector("#loans-panel").hidden = true;
    document.querySelector("#favorites-panel").hidden = true;
    document.querySelectorAll("[data-profile-tab]").forEach((tab) => {
      const isActive = tab.dataset.profileTab === activeProfileTab;
      tab.classList.toggle("is-active", isActive);
      tab.setAttribute("aria-selected", String(isActive));
    });
    setActiveView("profile-view");
  } catch (error) {
    showToast(error.message || "Не вдалося оформити замовлення.", true);
    await renderCart();
  } finally {
    checkoutButton.disabled = false;
  }
}

function updateGenreOptions(books) {
  if (knownGenres !== null) return;
  const select = document.querySelector("#genre-filter");
  const selectedGenre = select.value;
  const genres = [...new Set(books.map((book) => book.genre))].sort((a, b) => a.localeCompare(b, "uk"));
  knownGenres = genres;
  select.replaceChildren(new Option("Усі жанри", ""));
  for (const genre of genres) select.add(new Option(genre, genre));
  select.value = genres.includes(selectedGenre) ? selectedGenre : "";
}

async function loadBooks() {
  const params = new URLSearchParams();
  const search = document.querySelector("#search-input").value.trim();
  const genre = document.querySelector("#genre-filter").value;
  const availability = document.querySelector("#availability-filter").value;
  const sortBy = document.querySelector("#sort-filter").value;
  if (search) params.set("search", search);
  if (genre) params.set("genre", genre);
  if (availability) params.set("availability", availability);

  const requestId = ++catalogRequestId;
  showCatalogNotice("");
  try {
    const query = params.toString();
    const result = await api(`/api/books${query ? `?${query}` : ""}`);
    if (requestId !== catalogRequestId) return;
    const sorters = {
      title: (a, b) => a.title.localeCompare(b.title, "uk"),
      newest: (a, b) => Number(b.publishYear) - Number(a.publishYear) || a.title.localeCompare(b.title, "uk"),
      "price-asc": (a, b) => Number(a.price) - Number(b.price) || a.title.localeCompare(b.title, "uk"),
      "price-desc": (a, b) => Number(b.price) - Number(a.price) || a.title.localeCompare(b.title, "uk"),
      rating: (a, b) => Number(b.averageRating || 0) - Number(a.averageRating || 0) || a.title.localeCompare(b.title, "uk")
    };
    const books = [...result.books].sort(sorters[sortBy] || sorters.title);
    if (!search && !genre && !availability) {
      knownGenres = null;
      updateGenreOptions(books);
    }
    renderBooks(books);
  } catch (error) {
    if (requestId === catalogRequestId) {
      showCatalogNotice(error.message || "Не вдалося завантажити каталог.");
    }
  }
}

async function loadNewArrivals() {
  const notice = document.querySelector("#new-arrivals-notice");
  notice.hidden = true;
  notice.textContent = "";
  try {
    const result = await api("/api/books");
    const newest = [...result.books]
      .sort((a, b) => b.publishYear - a.publishYear || a.title.localeCompare(b.title, "uk"))
      .slice(0, 6);
    renderBooks(newest, "#new-arrivals-grid", "#new-arrivals-count");
  } catch (error) {
    notice.textContent = error.message || "Не вдалося завантажити новинки.";
    notice.hidden = false;
  }
}

function plainTextFromHtml(value) {
  const documentFragment = new DOMParser().parseFromString(value || "", "text/html");
  return documentFragment.body.textContent.trim().replace(/\s+/g, " ");
}

function createNewsCard({ title, excerpt, date, category, imageUrl, url }) {
  const card = document.createElement("article");
  card.className = "news-card";

  const media = document.createElement("div");
  media.className = "news-card-media";
  const image = document.createElement("img");
  image.src = getSafeHttpUrl(imageUrl) || demoLibraryNews[0].imageUrl;
  image.alt = "";
  image.loading = "lazy";
  image.addEventListener("error", () => media.remove(), { once: true });
  media.append(image);
  card.append(media);

  const content = document.createElement("div");
  content.className = "news-card-content";
  const metadata = document.createElement("p");
  metadata.className = "news-card-meta";
  metadata.textContent = [category, date].filter(Boolean).join(" · ");
  const heading = document.createElement("h3");
  heading.textContent = title;
  const summary = document.createElement("p");
  summary.className = "news-card-summary";
  summary.textContent = excerpt;
  content.append(metadata, heading, summary);

  if (url) {
    const link = document.createElement("a");
    link.className = "news-card-link";
    link.href = url;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Читати далі";
    content.append(link);
  }

  card.append(content);
  return card;
}

function formatNewsDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : new Intl.DateTimeFormat("uk-UA", { dateStyle: "medium" }).format(date);
}

function getSafeHttpUrl(value) {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : "";
  } catch {
    return "";
  }
}

const demoLibraryNews = [
  {
    title: "Зустріч читацького клубу",
    excerpt: "Приєднуйтеся до розмови про улюблені книжки та відкрийте для себе нових авторів.",
    category: "Подія",
    imageUrl: "https://images.unsplash.com/photo-1507842217343-583bb7270b66?auto=format&fit=crop&w=1000&q=80"
  },
  {
    title: "Тиждень обміну книжками",
    excerpt: "Приносьте прочитані видання, знаходьте цікаві історії та діліться читацькими порадами.",
    category: "Оголошення",
    imageUrl: "https://images.unsplash.com/photo-1495446815901-a7297e633e8d?auto=format&fit=crop&w=1000&q=80"
  },
  {
    title: "Нова добірка в каталозі",
    excerpt: "Перегляньте свіжі надходження й оберіть наступну книжку для читання.",
    category: "Новини",
    imageUrl: "https://images.unsplash.com/photo-1512820790803-83ca734da794?auto=format&fit=crop&w=1000&q=80"
  }
];

async function loadLibraryNews() {
  const grid = document.querySelector("#library-news-grid");
  const status = document.querySelector("#library-news-status");
  grid.replaceChildren(...demoLibraryNews.map(createNewsCard));
  status.textContent = "Показуємо демо-новини, перевіряємо WordPress…";

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 7000);
  try {
    const apiBase = document.querySelector('meta[name="wordpress-api-base"]').content.trim();
    const postsUrl = new URL("/wp-json/wp/v2/posts", apiBase || window.location.origin);
    postsUrl.searchParams.set("_embed", "1");
    postsUrl.searchParams.set("per_page", "3");

    const response = await fetch(postsUrl, {
      headers: { Accept: "application/json" },
      signal: controller.signal
    });
    if (!response.ok) throw new Error(`WordPress responded with ${response.status}`);

    const posts = await response.json();
    if (!Array.isArray(posts) || posts.length === 0) {
      throw new Error("WordPress returned no posts.");
    }

    const cards = posts.slice(0, 3).map((post, index) => {
      const embeddedMedia = post._embedded?.["wp:featuredmedia"]?.[0]?.source_url;
      const embeddedTerms = post._embedded?.["wp:term"]?.[0]?.[0]?.name;
      return createNewsCard({
        title: plainTextFromHtml(post.title?.rendered),
        excerpt: plainTextFromHtml(post.excerpt?.rendered),
        date: formatNewsDate(post.date),
        category: plainTextFromHtml(embeddedTerms) || "Новина",
        imageUrl: getSafeHttpUrl(embeddedMedia) || demoLibraryNews[index].imageUrl,
        url: getSafeHttpUrl(post.link)
      });
    });
    grid.replaceChildren(...cards);
    status.hidden = true;
  } catch {
    grid.replaceChildren(...demoLibraryNews.map(createNewsCard));
    status.textContent = "WordPress зараз недоступний — показано демо-новини.";
    status.hidden = false;
  } finally {
    window.clearTimeout(timeoutId);
  }
}

async function refreshCatalogViews() {
  await Promise.all([loadBooks(), loadNewArrivals()]);
}

async function reserveBook(bookId) {
  try {
    const result = await api(`/api/books/${bookId}/reserve`, { method: "POST" });
    showToast(result.message);
    await refreshCatalogViews();
    await loadReaderLoans();
  } catch (error) {
    showToast(error.message || "Не вдалося забронювати книгу.", true);
  }
}

function formatDate(value) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("uk-UA", { dateStyle: "medium" }).format(new Date(value));
}

function createOrderItemsList(items, settings = currencySettings) {
  const list = document.createElement("ul");
  list.className = "order-items";
  for (const item of items) {
    const row = document.createElement("li");
    row.textContent =
      `${item.title} · ${item.quantity} × ${formatPrice(item.unitPrice, settings)}`;
    list.append(row);
  }
  return list;
}

function orderStatusLabel(status) {
  return {
    PENDING: "Очікує оплати",
    COMPLETED: "Придбано",
    CANCELLED: "Скасовано"
  }[status] || "Невідомий статус";
}

async function loadReaderOrders() {
  if (!currentUser || currentUser.role !== "READER") return;
  const result = await api("/api/my-orders");
  const list = document.querySelector("#reader-orders");
  list.replaceChildren();

  if (result.orders.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "Замовлень ще немає. Оберіть книги в каталозі.";
    list.append(empty);
    return;
  }

  for (const order of result.orders) {
    const card = document.createElement("article");
    card.className = "order-card";
    const heading = document.createElement("div");
    heading.className = "order-heading";
    const orderName = document.createElement("h3");
    orderName.textContent = `Замовлення №${order.id}`;
    const status = document.createElement("span");
    status.className = `order-status status-${order.status.toLowerCase()}`;
    status.textContent = orderStatusLabel(order.status);
    heading.append(orderName, status);

    const date = document.createElement("p");
    date.className = "muted-text";
    date.textContent = formatDate(order.createdAt);
    const items = createOrderItemsList(order.items, order);
    const total = document.createElement("strong");
    total.className = "order-total";
    total.textContent = `Разом: ${formatPrice(order.totalPrice, order)}`;
    card.append(heading, date, items, total);
    list.append(card);
  }
}

async function loadReaderFavorites() {
  if (!currentUser || currentUser.role !== "READER") return;
  const result = await api("/api/my-favorites");
  favoriteBookIds = new Set(result.books.map((book) => book.id));
  const list = document.querySelector("#reader-favorites");
  list.replaceChildren();

  if (result.books.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "В обраному ще немає книг. Додайте їх із каталогу.";
    list.append(empty);
  } else {
    for (const [index, book] of result.books.entries()) {
      const item = document.createElement("article");
      item.className = "favorite-item";
      const details = document.createElement("div");
      const title = document.createElement("h3");
      title.textContent = book.title;
      const author = document.createElement("p");
      author.textContent = `${book.author} · ${book.genre}`;
      const rating = document.createElement("p");
      rating.className = "book-rating";
      rating.textContent = bookRatingLabel(book);
      details.append(title, author, rating);
      const actions = document.createElement("div");
      actions.className = "favorite-actions";
      const detailsButton = document.createElement("button");
      detailsButton.className = "button button-quiet";
      detailsButton.type = "button";
      detailsButton.textContent = "Докладніше";
      detailsButton.addEventListener("click", () => openBookDialog(book, index));
      const removeButton = document.createElement("button");
      removeButton.className = "button button-quiet";
      removeButton.type = "button";
      removeButton.textContent = "Вилучити";
      removeButton.addEventListener("click", () => toggleBookFavorite(book.id));
      actions.append(detailsButton, removeButton);
      item.append(details, actions);
      list.append(item);
    }
  }

  if (!document.querySelector("#catalog-view").hidden) loadBooks();
  if (!document.querySelector("#new-arrivals-view").hidden) loadNewArrivals();
}

async function toggleBookFavorite(bookId) {
  const isFavorite = favoriteBookIds.has(bookId);
  try {
    const result = await api(`/api/books/${bookId}/favorite`, {
      method: isFavorite ? "DELETE" : "POST"
    });
    showToast(result.message);
    await loadReaderFavorites();
  } catch (error) {
    showToast(error.message || "Не вдалося змінити обране.", true);
  }
}

async function loadReaderLoans() {
  if (!currentUser || currentUser.role !== "READER") return;
  const result = await api(`/api/my-books/${currentUser.id}`);
  const loans = result.loans.filter((loan) =>
    activeLoanFilter === "BORROWED"
      ? ["BORROWED", "RETURN_REQUESTED"].includes(loan.status)
      : loan.status === activeLoanFilter
  );
  const list = document.querySelector("#reader-loans");
  list.replaceChildren();

  if (loans.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = {
      RESERVED: "У вас поки немає активних бронювань.",
      BORROWED: "Зараз у вас немає книг на руках.",
      RETURNED: "Історія книг поки порожня."
    }[activeLoanFilter];
    list.append(empty);
    return;
  }

  for (const loan of loans) {
    const item = document.createElement("article");
    item.className = "loan-item";
    const overdueDays = Number(loan.overdueDays) || 0;
    item.classList.toggle("loan-item-overdue", overdueDays > 0);
    const details = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = loan.title;
    const author = document.createElement("p");
    author.textContent = `${loan.author} · ${loan.genre}`;
    const loanDate = document.createElement("p");
    loanDate.textContent = loan.issuedAt
      ? `Видано: ${formatDate(loan.issuedAt)}`
      : `Заброньовано: ${formatDate(loan.reservedAt)}`;
    details.append(title, author, loanDate);
    if (["BORROWED", "RETURN_REQUESTED"].includes(loan.status)) {
      const dueDate = document.createElement("p");
      dueDate.textContent = `Повернути до: ${formatDate(loan.dueAt)}`;
      details.append(dueDate);
    }
    if (loan.status === "RETURN_REQUESTED") {
      const requestDate = document.createElement("p");
      requestDate.textContent = `Запит на повернення: ${formatDate(loan.returnRequestedAt)}`;
      details.append(requestDate);
    }
    const status = document.createElement("span");
    status.className = "loan-status";
    if (loan.status === "RESERVED") {
      status.textContent = "Очікує на видачу";
    } else if (loan.status === "BORROWED") {
      status.textContent = overdueDays > 0
        ? `Прострочено на ${overdueDays} дн.`
        : "На руках";
    } else if (loan.status === "RETURN_REQUESTED") {
      status.textContent = overdueDays > 0
        ? `Очікує підтвердження · прострочено на ${overdueDays} дн.`
        : "Очікує підтвердження бібліотекаря";
    } else {
      status.textContent = overdueDays > 0
        ? `Повернено із простроченням на ${overdueDays} дн.`
        : loan.issuedAt
          ? `Повернено: ${formatDate(loan.returnedAt)}`
          : `Бронювання скасовано: ${formatDate(loan.returnedAt)}`;
    }
    if (overdueDays > 0) status.classList.add("loan-status-overdue");
    if (Number(loan.fineAmount) > 0) {
      const fine = document.createElement("p");
      fine.className = "loan-fine";
      fine.textContent = `Нарахована пеня: ${formatFine(loan.fineAmount)} · 10 грн/день`;
      details.append(fine);
    }
    item.append(details, status);
    if (loan.status === "BORROWED") {
      const actions = document.createElement("div");
      actions.className = "loan-actions";
      const extendButton = document.createElement("button");
      extendButton.className = "button button-quiet";
      extendButton.type = "button";
      extendButton.textContent = loan.extensionCount > 0
        ? "Строк уже продовжено"
        : "Продовжити на 14 днів";
      extendButton.disabled = loan.extensionCount > 0 ||
        overdueDays > 0;
      extendButton.addEventListener("click", () => extendReaderLoan(loan.loanId));
      const returnButton = document.createElement("button");
      returnButton.className = "button button-primary";
      returnButton.type = "button";
      returnButton.textContent = "Запросити повернення";
      returnButton.addEventListener("click", () => requestReaderLoanReturn(loan.loanId));
      actions.append(extendButton, returnButton);
      item.append(actions);
    }
    list.append(item);
  }
}

async function extendReaderLoan(loanId) {
  try {
    const result = await api(`/api/my-books/${loanId}/extend`, { method: "POST" });
    showToast(result.message);
    await loadReaderLoans();
  } catch (error) {
    showToast(error.message || "Не вдалося продовжити строк повернення.", true);
  }
}

async function requestReaderLoanReturn(loanId) {
  try {
    const result = await api(`/api/my-books/${loanId}/return-request`, { method: "POST" });
    showToast(result.message);
    await loadReaderLoans();
  } catch (error) {
    showToast(error.message || "Не вдалося надіслати запит на повернення.", true);
  }
}

async function loadStaffLoans() {
  if (!currentUser || !["ADMIN", "CASHIER"].includes(currentUser.role)) return;
  const result = await api("/api/loans");
  const list = document.querySelector("#staff-loans");
  list.replaceChildren();

  if (result.loans.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "Активних бронювань або видач немає.";
    list.append(empty);
    return;
  }

  for (const loan of result.loans) {
    const item = document.createElement("article");
    item.className = "loan-item";
    const overdueDays = Number(loan.overdueDays) || 0;
    item.classList.toggle("loan-item-overdue", overdueDays > 0);
    const details = document.createElement("div");
    const title = document.createElement("h3");
    title.textContent = loan.title;
    const reader = document.createElement("p");
    reader.textContent = `${loan.fullName} · ${loan.email}`;
    const author = document.createElement("p");
    author.textContent = loan.author;
    details.append(title, reader, author);
    if (["BORROWED", "RETURN_REQUESTED"].includes(loan.status)) {
      const dueDate = document.createElement("p");
      dueDate.textContent = `Повернути до: ${formatDate(loan.dueAt)}`;
      details.append(dueDate);
    }
    if (overdueDays > 0) {
      const overdue = document.createElement("p");
      overdue.className = "loan-overdue-label";
      overdue.textContent = `Прострочено на ${overdueDays} дн. · пеня ${formatFine(loan.fineAmount)}`;
      details.append(overdue);
    }
    const actions = document.createElement("div");
    actions.className = "loan-actions";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button button-primary";
    button.textContent = loan.status === "RESERVED"
      ? "Оформити видачу"
      : loan.status === "RETURN_REQUESTED"
        ? "Підтвердити повернення"
        : "Прийняти повернення";
    button.addEventListener("click", () => {
      if (loan.status === "RESERVED") issueBook(loan.bookId, loan.loanId);
      else returnBook(loan.bookId, loan.loanId);
    });
    actions.append(button);
    if (loan.status === "RESERVED") {
      const cancelButton = document.createElement("button");
      cancelButton.type = "button";
      cancelButton.className = "button button-quiet";
      cancelButton.textContent = "Скасувати бронювання";
      cancelButton.addEventListener("click", () => returnBook(loan.bookId, loan.loanId));
      actions.append(cancelButton);
    }
    item.append(details, actions);
    list.append(item);
  }
}

async function loadStaffStatistics() {
  if (!currentUser || currentUser.role !== "ADMIN") return;
  const result = await api("/api/loans/statistics");
  document.querySelector("#stat-total-books").textContent = String(result.statistics.totalBooks);
  document.querySelector("#stat-books-on-loan").textContent = String(result.statistics.booksOnLoan);
  document.querySelector("#stat-overdue-returns").textContent = String(result.statistics.overdueReturns);
}

async function downloadLoansReport() {
  const response = await fetch("/api/reports/loans.csv", {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!response.ok) {
    const result = await response.json();
    throw new ApiError(result.message || "Не вдалося завантажити звіт.", response.status);
  }

  const reportUrl = URL.createObjectURL(await response.blob());
  const link = document.createElement("a");
  link.href = reportUrl;
  link.download = "library-loans-report.csv";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(reportUrl), 1000);
  showToast("CSV-звіт завантажено.");
}

function openReaderCard() {
  if (!currentUser || currentUser.role !== "READER") return;
  const dialog = document.querySelector("#reader-card-dialog");
  const qrContainer = document.querySelector("#reader-card-qr");
  const qrError = document.querySelector("#reader-card-qr-error");
  document.querySelector("#reader-card-name").textContent = currentUser.fullName;
  document.querySelector("#reader-card-email").textContent = currentUser.email;
  document.querySelector("#reader-card-id").textContent = String(currentUser.id);
  qrContainer.replaceChildren();
  qrError.hidden = true;
  dialog.showModal();

  if (typeof window.QRCode !== "function") {
    qrError.textContent = "QR-код не завантажився. Перевірте підключення до мережі та відкрийте квиток ще раз.";
    qrError.hidden = false;
    return;
  }

  try {
    new window.QRCode(qrContainer, {
      text: `library-reader:${currentUser.id}`,
      width: 192,
      height: 192,
      correctLevel: window.QRCode.CorrectLevel.M
    });
  } catch (error) {
    qrError.textContent = `Не вдалося створити QR-код: ${error.message}`;
    qrError.hidden = false;
  }
}

async function loadStaffOrders() {
  if (!currentUser || !["ADMIN", "CASHIER"].includes(currentUser.role)) return;
  const result = await api("/api/orders");
  const list = document.querySelector("#staff-orders");
  list.replaceChildren();

  if (result.orders.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "Замовлень, що очікують оплати, немає.";
    list.append(empty);
    return;
  }

  for (const order of result.orders) {
    const card = document.createElement("article");
    card.className = "order-card";
    const heading = document.createElement("div");
    heading.className = "order-heading";
    const orderName = document.createElement("h3");
    orderName.textContent = `Замовлення №${order.id}`;
    const status = document.createElement("span");
    status.className = "order-status status-pending";
    status.textContent = orderStatusLabel(order.status);
    heading.append(orderName, status);

    const customer = document.createElement("p");
    customer.className = "muted-text";
    customer.textContent = `${order.fullName} · ${order.email}`;
    const items = createOrderItemsList(order.items, order);
    const total = document.createElement("strong");
    total.className = "order-total";
    total.textContent = `До сплати: ${formatPrice(order.totalPrice, order)}`;

    const actions = document.createElement("div");
    actions.className = "order-actions";
    const completeButton = document.createElement("button");
    completeButton.className = "button button-primary";
    completeButton.type = "button";
    completeButton.textContent = "Підтвердити оплату та видачу";
    completeButton.addEventListener("click", () => processOrder(order.id, "complete"));
    const cancelButton = document.createElement("button");
    cancelButton.className = "button button-quiet";
    cancelButton.type = "button";
    cancelButton.textContent = "Скасувати";
    cancelButton.addEventListener("click", () => processOrder(order.id, "cancel"));
    actions.append(completeButton, cancelButton);
    card.append(heading, customer, items, total, actions);
    list.append(card);
  }
}

async function loadCashierBooks() {
  if (!currentUser || !["ADMIN", "CASHIER"].includes(currentUser.role)) return;
  const select = document.querySelector("#cash-sale-form [name='bookId']");
  const submitButton = document.querySelector("#cash-sale-form button[type='submit']");
  const result = await api("/api/books");
  const availableBooks = result.books.filter((book) => book.availableCopies > 0);
  select.replaceChildren(new Option(
    availableBooks.length ? "Оберіть книгу" : "Немає доступних примірників",
    ""
  ));
  for (const book of availableBooks) {
    select.add(new Option(
      `${book.title} · ${formatPrice(book.price)} · доступно ${book.availableCopies}`,
      String(book.id)
    ));
  }
  submitButton.disabled = availableBooks.length === 0;
}

async function loadStaffSales() {
  if (!currentUser || !["ADMIN", "CASHIER"].includes(currentUser.role)) return;
  const result = await api("/api/sales");
  const list = document.querySelector("#staff-sales");
  list.replaceChildren();

  if (result.sales.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-state";
    empty.textContent = "Касових продажів ще немає.";
    list.append(empty);
    return;
  }

  for (const sale of result.sales) {
    const card = document.createElement("article");
    card.className = "order-card";
    const heading = document.createElement("div");
    heading.className = "order-heading";
    const title = document.createElement("h3");
    title.textContent = `Продаж №${sale.id}`;
    const total = document.createElement("strong");
    total.className = "order-total";
    total.textContent = formatPrice(sale.totalPrice, sale);
    heading.append(title, total);

    const details = document.createElement("p");
    details.className = "muted-text";
    details.textContent = `${sale.cashierName} · ${formatDate(sale.createdAt)}`;
    card.append(heading, details, createOrderItemsList(sale.items, sale));
    list.append(card);
  }
}

async function processOrder(orderId, action) {
  try {
    const result = await api(`/api/orders/${orderId}/${action}`, { method: "POST" });
    showToast(result.message);
    await Promise.all([loadStaffOrders(), refreshCatalogViews()]);
  } catch (error) {
    showToast(error.message || "Не вдалося обробити замовлення.", true);
  }
}

async function issueBook(bookId, loanId) {
  try {
    const result = await api(`/api/books/${bookId}/issue`, {
      method: "POST",
      body: JSON.stringify({ loanId })
    });
    showToast(result.message);
    await Promise.all([
      refreshCatalogViews(),
      loadStaffLoans(),
      loadStaffStatistics()
    ]);
  } catch (error) {
    showToast(error.message || "Не вдалося оформити видачу книги.", true);
  }
}

async function returnBook(bookId, loanId) {
  try {
    const result = await api(`/api/books/${bookId}/return`, {
      method: "POST",
      body: JSON.stringify({ loanId })
    });
    showToast(result.message);
    await Promise.all([
      refreshCatalogViews(),
      loadStaffLoans(),
      loadStaffStatistics()
    ]);
  } catch (error) {
    showToast(error.message || "Не вдалося прийняти повернення.", true);
  }
}

let authMode = "login";

function openAuthDialog(mode) {
  authMode = mode;
  const dialog = document.querySelector("#auth-dialog");
  const nameInput = document.querySelector("#name-field input");
  const isRegister = mode === "register";
  document.querySelector("#name-field").hidden = !isRegister;
  nameInput.required = isRegister;
  document.querySelector("#auth-title").textContent = isRegister ? "Реєстрація" : "Вхід до системи";
  document.querySelector("#auth-submit").textContent = isRegister ? "Створити профіль" : "Увійти";
  document.querySelector("#switch-text").textContent = isRegister ? "Вже маєте профіль?" : "Ще не маєте профілю?";
  document.querySelector("#switch-auth-mode").textContent = isRegister ? "Увійти" : "Зареєструватися";
  document.querySelector("#auth-form [name='password']").autocomplete = isRegister ? "new-password" : "current-password";
  if (!dialog.open) dialog.showModal();
}

document.querySelector("#login-button").addEventListener("click", () => openAuthDialog("login"));
document.querySelector("#register-button").addEventListener("click", () => openAuthDialog("register"));
document.querySelector("#close-dialog").addEventListener("click", () => {
  document.querySelector("#auth-dialog").close();
});
document.querySelector("#switch-auth-mode").addEventListener("click", () => {
  openAuthDialog(authMode === "login" ? "register" : "login");
});
document.querySelector("#logout-button").addEventListener("click", () => {
  clearSession();
  showToast("Ви вийшли зі свого облікового запису.");
  refreshCatalogViews();
});
document.querySelector("#profile-login-button").addEventListener("click", () => openAuthDialog("login"));
document.querySelector("#reader-card-button").addEventListener("click", openReaderCard);
document.querySelector("#close-reader-card").addEventListener("click", () => {
  document.querySelector("#reader-card-dialog").close();
});
document.querySelector("#reader-card-dialog").addEventListener("click", (event) => {
  if (event.target === event.currentTarget) event.currentTarget.close();
});
document.querySelector("#download-loans-report").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await downloadLoansReport();
  } catch (error) {
    showToast(error.message || "Не вдалося завантажити CSV-звіт.", true);
  } finally {
    button.disabled = false;
  }
});
document.querySelectorAll("[data-view]").forEach((button) => {
  button.addEventListener("click", () => setActiveView(button.dataset.view));
});
document.querySelector("#checkout-form").addEventListener("submit", submitOrder);
document.querySelector("#current-year").textContent = String(new Date().getFullYear());

document.querySelector("#close-book-dialog").addEventListener("click", () => {
  document.querySelector("#book-dialog").close();
});
document.querySelector("#book-dialog").addEventListener("click", (event) => {
  if (event.target === event.currentTarget) event.currentTarget.close();
});
document.querySelector("#book-review-form").addEventListener("submit", submitBookReview);
document.querySelector("#book-review-login").addEventListener("click", () => {
  document.querySelector("#book-dialog").close();
  openAuthDialog("login");
});
document.querySelector("#book-dialog-add").addEventListener("click", () => {
  if (!selectedBook) return;
  if (!currentUser) {
    document.querySelector("#book-dialog").close();
    openAuthDialog("login");
    return;
  }
  if (currentUser.role === "READER") addToCart(selectedBook.id);
  document.querySelector("#book-dialog").close();
});
document.querySelector("#book-dialog-reserve").addEventListener("click", () => {
  if (!selectedBook) return;
  if (!currentUser) {
    document.querySelector("#book-dialog").close();
    openAuthDialog("login");
    return;
  }
  if (currentUser.role === "READER") reserveBook(selectedBook.id);
  document.querySelector("#book-dialog").close();
});

document.querySelector("#close-preview-reader").addEventListener("click", () => {
  document.querySelector("#preview-reader-dialog").close();
});
document.querySelector("#preview-reader-dialog").addEventListener("click", (event) => {
  if (event.target === event.currentTarget) event.currentTarget.close();
});
document.querySelector("#preview-reader-dialog").addEventListener("close", () => {
  previewRequestId += 1;
});
document.querySelector("#reader-scroll").addEventListener("scroll", updateReaderProgress, { passive: true });
document.querySelector("#reader-font-decrease").addEventListener("click", () => {
  previewFontSize = Math.max(14, previewFontSize - 2);
  document.querySelector("#reader-content").style.fontSize = `${previewFontSize}px`;
  document.querySelector("#reader-font-size").textContent = `${previewFontSize} px`;
  updateReaderProgress();
});
document.querySelector("#reader-font-increase").addEventListener("click", () => {
  previewFontSize = Math.min(30, previewFontSize + 2);
  document.querySelector("#reader-content").style.fontSize = `${previewFontSize}px`;
  document.querySelector("#reader-font-size").textContent = `${previewFontSize} px`;
  updateReaderProgress();
});
document.querySelectorAll("[data-reader-theme]").forEach((button) => {
  button.addEventListener("click", () => {
    previewTheme = button.dataset.readerTheme;
    const dialog = document.querySelector("#preview-reader-dialog");
    dialog.classList.remove("reader-theme-light", "reader-theme-sepia", "reader-theme-dark");
    dialog.classList.add(`reader-theme-${previewTheme}`);
    document.querySelectorAll("[data-reader-theme]").forEach((themeButton) => {
      themeButton.setAttribute("aria-pressed", String(themeButton === button));
    });
  });
});
document.querySelector("#preview-purchase-button").addEventListener("click", () => {
  if (!previewBook) return;
  if (!currentUser) {
    document.querySelector("#preview-reader-dialog").close();
    openAuthDialog("login");
    return;
  }
  if (currentUser.role !== "READER") {
    showToast("Оформити покупку може лише читач.", true);
    return;
  }
  if (previewBook.availableCopies < 1) {
    showToast("Наразі немає доступних примірників.", true);
    return;
  }

  addToCart(previewBook.id);
  document.querySelector("#preview-reader-dialog").close();
  setActiveView("cart-view");
});

document.querySelector("#auth-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  const body = {
    fullName: form.get("fullName"),
    email: form.get("email"),
    password: form.get("password")
  };
  const endpoint = authMode === "register" ? "/api/register" : "/api/login";
  const submitButton = document.querySelector("#auth-submit");
  submitButton.disabled = true;

  try {
    const result = await api(endpoint, {
      method: "POST",
      body: JSON.stringify(body)
    });
    saveSession(result);
    document.querySelector("#auth-dialog").close();
    formElement.reset();
    showToast(authMode === "register" ? "Вітаємо! Ваш профіль створено." : "Ви успішно увійшли.");
    await refreshCatalogViews();
  } catch (error) {
    showToast(error.message || "Не вдалося виконати вхід.", true);
  } finally {
    submitButton.disabled = false;
  }
});

document.querySelector("#search-form").addEventListener("submit", (event) => {
  event.preventDefault();
  window.clearTimeout(searchTimer);
  loadBooks();
});
document.querySelector("#search-input").addEventListener("input", () => {
  window.clearTimeout(searchTimer);
  searchTimer = window.setTimeout(loadBooks, 250);
});
document.querySelector("#genre-filter").addEventListener("change", loadBooks);
document.querySelector("#availability-filter").addEventListener("change", loadBooks);
document.querySelector("#sort-filter").addEventListener("change", loadBooks);

document.querySelectorAll("[data-loan-filter]").forEach((button) => {
  button.addEventListener("click", () => {
    activeLoanFilter = button.dataset.loanFilter;
    document.querySelectorAll("[data-loan-filter]").forEach((tab) => {
      const isActive = tab === button;
      tab.classList.toggle("is-active", isActive);
      tab.setAttribute("aria-selected", String(isActive));
    });
    loadReaderLoans().catch((error) => showToast(error.message, true));
  });
});

document.querySelectorAll("[data-profile-tab]").forEach((button) => {
  button.addEventListener("click", () => {
    activeProfileTab = button.dataset.profileTab;
    document.querySelector("#orders-panel").hidden = activeProfileTab !== "orders";
    document.querySelector("#loans-panel").hidden = activeProfileTab !== "loans";
    document.querySelector("#favorites-panel").hidden = activeProfileTab !== "favorites";
    document.querySelectorAll("[data-profile-tab]").forEach((tab) => {
      const isActive = tab === button;
      tab.classList.toggle("is-active", isActive);
      tab.setAttribute("aria-selected", String(isActive));
    });
    if (activeProfileTab === "orders") {
      loadReaderOrders().catch((error) => showToast(error.message, true));
    } else if (activeProfileTab === "loans") {
      loadReaderLoans().catch((error) => showToast(error.message, true));
    } else {
      loadReaderFavorites().catch((error) => showToast(error.message, true));
    }
  });
});

document.querySelector("#add-book-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  const book = Object.fromEntries(form.entries());
  const submitButton = formElement.querySelector("button[type='submit']");
  book.publishYear = Number(book.publishYear);
  book.totalCopies = Number(book.totalCopies);
  book.price = Number(book.price);
  submitButton.disabled = true;

  try {
    await api("/api/books", {
      method: "POST",
      body: JSON.stringify(book)
    });
    formElement.reset();
    showToast("Книгу додано до каталогу.");
    await refreshCatalogViews();
  } catch (error) {
    showToast(error.message || "Не вдалося додати книгу.", true);
  } finally {
    submitButton.disabled = false;
  }
});

document.querySelector("#create-staff-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  const submitButton = formElement.querySelector("button[type='submit']");
  submitButton.disabled = true;

  try {
    await api("/api/staff", {
      method: "POST",
      body: JSON.stringify(Object.fromEntries(form.entries()))
    });
    formElement.reset();
    showToast("Профіль працівника створено.");
  } catch (error) {
    showToast(error.message || "Не вдалося створити профіль.", true);
  } finally {
    submitButton.disabled = false;
  }
});

document.querySelector("#cash-sale-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  const submitButton = formElement.querySelector("button[type='submit']");
  const items = [{
    bookId: Number(form.get("bookId")),
    quantity: Number(form.get("quantity"))
  }];
  submitButton.disabled = true;

  try {
    const result = await api("/api/sales", {
      method: "POST",
      body: JSON.stringify({ items })
    });
    showToast(`${result.message} Сума: ${formatPrice(result.totalPrice, result)}.`);
    formElement.elements.quantity.value = "1";
    await Promise.all([loadStaffSales(), loadCashierBooks(), refreshCatalogViews()]);
  } catch (error) {
    showToast(error.message || "Не вдалося зареєструвати продаж.", true);
    submitButton.disabled = false;
  }
});

const currencyForm = document.querySelector("#currency-settings-form");
const currencySelect = currencyForm.elements.currencyCode;
const exchangeRateInput = currencyForm.elements.exchangeRate;

currencySelect.addEventListener("change", () => {
  const isUah = currencySelect.value === "UAH";
  exchangeRateInput.disabled = isUah;
  if (isUah) exchangeRateInput.value = "1";
  else if (currencySelect.value !== currencySettings.currencyCode) {
    exchangeRateInput.value = "";
  }
});

currencyForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const submitButton = currencyForm.querySelector("button[type='submit']");
  submitButton.disabled = true;

  try {
    const result = await api("/api/settings", {
      method: "PATCH",
      body: JSON.stringify({
        currencyCode: currencySelect.value,
        exchangeRate: Number(exchangeRateInput.value)
      })
    });
    currencySettings = result.settings;
    showToast(result.message);
    await refreshCatalogViews();
    if (currentUser && currentUser.role === "READER") {
      await loadReaderOrders();
    } else if (currentUser && ["ADMIN", "CASHIER"].includes(currentUser.role)) {
      await loadStaffOrders();
      await Promise.all([loadStaffSales(), loadCashierBooks()]);
    }
  } catch (error) {
    showToast(error.message || "Не вдалося оновити валюту.", true);
  } finally {
    submitButton.disabled = false;
  }
});

async function initializeLibrary() {
  updateUserInterface();
  updateCartBadge();
  try {
    currencySettings = await api("/api/settings");
    currencySelect.value = currencySettings.currencyCode;
    exchangeRateInput.value = String(currencySettings.exchangeRate);
    exchangeRateInput.disabled = currencySettings.currencyCode === "UAH";
    await loadBooks();
    if (currentUser && currentUser.role === "READER") {
      await loadReaderOrders();
    } else if (currentUser && ["ADMIN", "CASHIER"].includes(currentUser.role)) {
      await Promise.all([
        loadStaffOrders(),
        loadStaffSales(),
        loadCashierBooks()
      ]);
    }
  } catch (error) {
    showCatalogNotice(error.message || "Не вдалося завантажити налаштування бібліотеки.");
  }
}

initializeLibrary();
loadLibraryNews();
