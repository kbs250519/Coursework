(function () {
  "use strict";

  function createBookCard(book) {
    const card = document.createElement("article");
    card.className = "library-sync-book";

    const title = document.createElement("h3");
    title.textContent = typeof book.title === "string" ? book.title : "Книга";
    const author = document.createElement("p");
    author.textContent = typeof book.author === "string" ? book.author : "";
    const genre = document.createElement("p");
    genre.className = "library-sync-genre";
    genre.textContent = typeof book.genre === "string" ? book.genre : "";
    const stock = document.createElement("p");
    stock.className = Number(book.availableCopies) > 0
      ? "library-sync-stock is-available"
      : "library-sync-stock is-unavailable";
    stock.textContent = Number(book.availableCopies) > 0
      ? `В наявності: ${Number(book.availableCopies)}`
      : "Тимчасово немає";

    card.append(title, author, genre, stock);
    return card;
  }

  async function loadCatalog(root) {
    const status = root.querySelector(".library-sync-status");
    const grid = root.querySelector(".library-sync-grid");

    try {
      const response = await fetch(root.dataset.apiUrl, {
        headers: { Accept: "application/json" }
      });
      if (!response.ok) {
        throw new Error(`Catalog API responded with ${response.status}`);
      }

      const result = await response.json();
      if (!result || !Array.isArray(result.books)) {
        throw new Error("Catalog API returned an invalid response.");
      }

      const limit = Number(root.dataset.limit) || 20;
      const cards = result.books.slice(0, limit).map(createBookCard);
      grid.replaceChildren(...cards);
      status.textContent = cards.length
        ? `Книг у каталозі: ${result.books.length}`
        : "Каталог поки що порожній.";
    } catch (error) {
      status.textContent = "Не вдалося завантажити каталог. Перевірте адресу API та налаштування CORS.";
      status.classList.add("is-error");
      console.error("Library catalog request failed:", error);
    }
  }

  document.querySelectorAll(".library-sync-catalog").forEach(loadCatalog);
})();
