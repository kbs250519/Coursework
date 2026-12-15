# UML-діаграми системи бібліотеки

## 1. Use Case — сценарії користувачів

```mermaid
flowchart LR
    Guest([Гість])
    Reader([Читач])
    Librarian([Бібліотекар / ADMIN])
    Cashier([Касир / CASHIER])

    subgraph UseCases[Сценарії системи]
        Catalog((Перегляд і пошук каталогу))
        Preview((Читання фрагмента))
        Register((Реєстрація та вхід))
        Reserve((Бронювання книги))
        ReaderCabinet((Особистий кабінет і історія))
        Favorite((Обране та відгуки))
        ReaderOrder((Замовлення книги))
        ManageBooks((Керування книгами, цінами й залишками))
        Circulation((Видача та підтвердження повернення))
        Staff((Керування профілями ADMIN))
        Statistics((Статистика та CSV-звіт))
        CashDesk((Продажі та обробка замовлень))
        LoanList((Перегляд активних позик))
    end

    Guest --> Catalog
    Guest --> Preview
    Guest --> Register

    Reader --> Catalog
    Reader --> Preview
    Reader --> Register
    Reader --> Reserve
    Reader --> ReaderCabinet
    Reader --> Favorite
    Reader --> ReaderOrder

    Librarian --> ManageBooks
    Librarian --> Circulation
    Librarian --> Staff
    Librarian --> Statistics
    Librarian --> CashDesk
    Librarian --> LoanList

    Cashier --> CashDesk
    Cashier --> LoanList
    Cashier --> Catalog
```

## 2. ER — моделі та зв’язки бази даних

ER-модель нижче описує SQLite-базу бібліотечного застосунку. WordPress використовує окрему MySQL-базу для власного вмісту.
Таблиця `FAVORITES` має складений первинний ключ `(userId, bookId)`.

```mermaid
erDiagram
    USERS {
        INTEGER id PK
        TEXT fullName
        TEXT email UK
        TEXT passwordHash
        TEXT role
        TEXT createdAt
    }

    BOOKS {
        INTEGER id PK
        TEXT title
        TEXT author
        INTEGER publishYear
        TEXT genre
        TEXT description
        TEXT previewText
        TEXT isbn UK
        TEXT coverUrl
        REAL price
        INTEGER totalCopies
        INTEGER availableCopies
        INTEGER isActive
    }

    LOANS {
        INTEGER id PK
        INTEGER userId FK
        INTEGER bookId FK
        TEXT status
        TEXT reservedAt
        TEXT issuedAt
        TEXT dueAt
        TEXT returnedAt
        TEXT returnRequestedAt
        INTEGER extensionCount
    }

    BOOK_REVIEWS {
        INTEGER id PK
        INTEGER userId FK
        INTEGER bookId FK
        INTEGER rating
        TEXT reviewText
        TEXT createdAt
        TEXT updatedAt
    }

    FAVORITES {
        INTEGER userId FK
        INTEGER bookId FK
        TEXT createdAt
    }

    ORDERS {
        INTEGER id PK
        INTEGER userId FK
        TEXT status
        REAL totalPrice
        TEXT currencyCode
        REAL exchangeRate
        TEXT createdAt
    }

    ORDER_ITEMS {
        INTEGER id PK
        INTEGER orderId FK
        INTEGER bookId FK
        TEXT title
        TEXT author
        INTEGER quantity
        REAL unitPrice
    }

    SALES {
        INTEGER id PK
        INTEGER cashierId FK
        REAL totalPrice
        TEXT currencyCode
        REAL exchangeRate
        TEXT createdAt
    }

    SALE_ITEMS {
        INTEGER id PK
        INTEGER saleId FK
        INTEGER bookId FK
        TEXT title
        TEXT author
        INTEGER quantity
        REAL unitPrice
    }

    LIBRARY_SETTINGS {
        INTEGER id PK
        TEXT currencyCode
        REAL exchangeRate
    }

    USERS ||--o{ LOANS : borrows
    BOOKS ||--o{ LOANS : included_in
    USERS ||--o{ BOOK_REVIEWS : writes
    BOOKS ||--o{ BOOK_REVIEWS : receives
    USERS ||--o{ FAVORITES : saves
    BOOKS ||--o{ FAVORITES : favorited
    USERS ||--o{ ORDERS : places
    ORDERS ||--|{ ORDER_ITEMS : contains
    BOOKS ||--o{ ORDER_ITEMS : ordered_as
    USERS ||--o{ SALES : cashier
    SALES ||--|{ SALE_ITEMS : contains
    BOOKS ||--o{ SALE_ITEMS : sold_as
```

## 3. Sequence — бронювання, видача, прострочення та повернення

```mermaid
sequenceDiagram
    actor Reader as Читач
    actor Librarian as Бібліотекар
    participant UI as Frontend
    participant API as Express REST API
    participant DB as SQLite

    Reader->>UI: Обирає книгу та натискає «Забронювати»
    UI->>API: POST /api/books/{id}/reserve (Bearer token)
    API->>API: Перевіряє сесію та роль READER
    API->>DB: BEGIN IMMEDIATE; перевірити availableCopies
    alt Є доступний примірник
        API->>DB: Зменшити availableCopies; створити loan зі статусом RESERVED
        API->>DB: COMMIT
        API-->>UI: 201 Created, loanId
        UI-->>Reader: Показує підтвердження бронювання
    else Примірників немає
        API->>DB: ROLLBACK
        API-->>UI: 409 Conflict
        UI-->>Reader: Показує повідомлення про відсутність
    end

    Librarian->>UI: Підтверджує видачу заброньованої книги
    UI->>API: POST /api/books/{id}/issue {loanId}
    API->>API: Перевіряє роль ADMIN і чинність бронювання
    API->>DB: Оновити статус на BORROWED, записати issuedAt і dueAt (+14 днів)
    API-->>UI: 200 OK, строк повернення
    UI-->>Librarian: Показує дату повернення

    Reader->>UI: Відкриває особистий кабінет
    UI->>API: GET /api/my-books/{userId}
    API->>DB: Прочитати позики та обчислити overdueDays і fineAmount
    Note over API,DB: Пеня = 10 грн × кількість днів прострочення
    API-->>UI: Дані позики, строк і сума пені
    UI-->>Reader: Показує стан позики та можливу пеню

    Reader->>UI: Надсилає запит на повернення
    UI->>API: POST /api/my-books/{loanId}/return-request
    API->>DB: Оновити статус на RETURN_REQUESTED
    API-->>UI: Підтвердження запиту

    Librarian->>UI: Приймає повернену книгу
    UI->>API: POST /api/books/{id}/return {loanId}
    API->>API: Перевіряє роль ADMIN
    API->>DB: Позначити loan як RETURNED; записати returnedAt
    API->>DB: Збільшити availableCopies
    API-->>UI: 200 OK
    UI-->>Librarian: Показує підтвердження повернення
```
