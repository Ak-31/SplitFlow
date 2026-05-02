# ⚡ SplitFlow — Intelligent Expense Settlement

> A full-stack expense splitting application with a **Minimum Cash Flow** greedy algorithm that minimizes the number of transactions needed to settle group debts.

---

## 📐 Architecture Overview

```
┌─────────────────────────────────────────────────────────────┐
│                        FRONTEND                             │
│   React 18 + Recharts + IBM Plex fonts                      │
│   Vite dev server  :5173  →  /api proxy  →  :8000           │
└───────────────────────────────┬─────────────────────────────┘
                                │ JWT (Bearer token)
                                ▼
┌─────────────────────────────────────────────────────────────┐
│                        BACKEND                              │
│   Django 4.2 + DRF + Simple JWT                             │
│   Gunicorn WSGI server  :8000                               │
│                                                             │
│   ┌─────────────────┐   ┌──────────────────────────────┐   │
│   │   REST API      │   │   Settlement Engine           │   │
│   │  /api/groups/   │   │  settlement_service.py        │   │
│   │  /api/expenses/ │──▶│  compute_net_balances()       │   │
│   │  /api/settle/   │   │  _greedy_simplify()  ← CORE   │   │
│   │  /api/dashboard/│   │  _direct_debts()              │   │
│   └─────────────────┘   └──────────────────────────────┘   │
└───────────────────────────────┬─────────────────────────────┘
                                │ psycopg2
                                ▼
┌─────────────────────────────────────────────────────────────┐
│                      PostgreSQL 15                          │
│   Users · Groups · GroupMembership                          │
│   Expenses · ExpenseSplits · SettleTransactions             │
└─────────────────────────────────────────────────────────────┘
```

---

## 🧠 The Algorithm — Minimum Cash Flow

### Problem Statement

Given N people with arbitrary debts between them, find the **minimum number of transactions** to settle all debts.

### Steps

#### Step 1 — Net Balance

```python
# For every person P:
net[P] = Σ(amounts others owe P) − Σ(amounts P owes others)

# Examples:
# net[P] > 0  →  P is a creditor  (people owe P money)
# net[P] < 0  →  P is a debtor   (P owes others money)
# net[P] = 0  →  P is settled
```

#### Step 2 — Split into Two Max-Heaps

```
creditors = [("Alice", +90), ("Carol", +30)]   # sorted descending
debtors   = [("Dave", -60), ("Bob", -60)]       # sorted by |balance| descending
```

#### Step 3 — Greedy Match

```
Pick max_creditor = Alice (+90)
Pick max_debtor   = Dave  (-60)

settle = min(90, 60) = 60
Emit:  Dave → Alice : $60.00

Update: Alice: +30, Dave: 0
```

#### Step 4 — Recurse Until All Zero

```
Next:  max_creditor = Alice (+30), max_debtor = Bob (-60)
settle = min(30, 60) = 30
Emit:  Bob → Alice : $30.00

Next:  max_creditor = Carol (+30), max_debtor = Bob (-30)
settle = min(30, 30) = 30
Emit:  Bob → Carol : $30.00

Done. 3 transactions vs 4+ direct debts.
```

### Complexity

| | Value |
|---|---|
| Time | O(N log N) per round |
| Space | O(N) |
| Worst-case transactions | N − 1 (proven optimal) |

---

## 🗄️ Database Schema

```sql
-- User (extends Django AbstractUser)
users
  id            UUID  PK
  username      VARCHAR(150)
  display_name  VARCHAR(80)
  email         VARCHAR(254)
  avatar_color  CHAR(7)       -- hex colour e.g. #00d4aa
  created_at    TIMESTAMPTZ

-- Group
expense_groups
  id          UUID  PK
  name        VARCHAR(120)
  icon        VARCHAR(8)     -- emoji
  category    VARCHAR(30)
  created_by  UUID  FK → users
  is_active   BOOLEAN
  created_at  TIMESTAMPTZ

-- Group ↔ User through-table
group_memberships
  group_id  UUID  FK → groups
  user_id   UUID  FK → users
  is_admin  BOOLEAN
  joined    TIMESTAMPTZ
  UNIQUE (group_id, user_id)

-- Expense
expenses
  id           UUID  PK
  group_id     UUID  FK → groups
  description  VARCHAR(200)
  amount       DECIMAL(12,2)
  paid_by_id   UUID  FK → users
  category     VARCHAR(30)
  split_type   VARCHAR(10)    -- equal | exact | percent
  date         DATE
  notes        TEXT
  created_by   UUID  FK → users
  created_at   TIMESTAMPTZ
  updated_at   TIMESTAMPTZ

-- ★ The critical ExpenseSplit table
expense_splits
  id        UUID     PK
  expense   UUID     FK → expenses
  user      UUID     FK → users
  amount    DECIMAL  -- specific portion this user owes/is owed
  is_payer  BOOLEAN  -- TRUE for the person who physically paid the bill
  UNIQUE (expense_id, user_id)

-- Recorded settlements (actual payments)
settle_transactions
  id          UUID  PK
  group_id    UUID  FK → groups
  payer_id    UUID  FK → users
  payee_id    UUID  FK → users
  amount      DECIMAL(12,2)
  status      VARCHAR(12)    -- pending | completed | cancelled
  note        TEXT
  created_at  TIMESTAMPTZ
  settled_at  TIMESTAMPTZ
```

---

## 🚀 Quick Start

### Option A — Docker Compose (Recommended)

```bash
# 1. Clone and enter the project root
git clone <repo> splitflow && cd splitflow

# 2. Start all services
docker compose up --build

# 3. Run migrations and create superuser (first time only)
docker compose exec backend python manage.py migrate
docker compose exec backend python manage.py createsuperuser

# 4. Open the app
open http://localhost:5173
```

### Option B — Local Development

#### Backend

```bash
cd SplitFlow-Backend

# Create and activate virtual environment
python -m venv .venv
source .venv/bin/activate           # Windows: .venv\Scripts\activate

# Install dependencies
pip install -r requirements.txt

# Set up PostgreSQL (macOS with Homebrew)
brew install postgresql@15
brew services start postgresql@15
createdb splitflow
createuser splitflow_user --pwprompt

# Configure environment
cp .env.example .env                # edit DB_PASSWORD etc.

# Run migrations and start server
python manage.py migrate
python manage.py createsuperuser
python manage.py runserver          # → http://127.0.0.1:8000
```

#### Frontend

```bash
cd SplitFlow-Frontend

npm install
npm run dev                         # → http://localhost:5173
```

---

## 🔑 Authentication Flow

```
1.  POST /api/auth/register/   { username, email, password, password2 }
        → 201 { id, username, display_name, … }

2.  POST /api/auth/token/      { username, password }
        → 200 { access: "eyJ…", refresh: "eyJ…" }

3.  All subsequent requests:
        Authorization: Bearer <access_token>

4.  On 401:  POST /api/auth/token/refresh/  { refresh: "eyJ…" }
        → 200 { access: "eyJ…", refresh: "eyJ…" }   (rotated)
```

Access tokens expire in **1 hour**. Refresh tokens expire in **14 days** and are rotated on each use.

---

## 📡 Key API Endpoints

### Settlement Plan — The Star Endpoint

```
GET /api/groups/{group_id}/settle/

Response:
{
  "group_id": "uuid",
  "net_balances": {
    "user_id_1": "60.00",   // creditor
    "user_id_2": "-30.00",  // debtor
    "user_id_3": "-30.00"
  },
  "optimized": [            // ← Greedy algorithm output
    {
      "from_user_id": "user_id_2",
      "to_user_id":   "user_id_1",
      "amount":       "30.00",
      "is_optimized": true,
      "from_user_name": "Bob",
      "to_user_name":   "Alice"
    }
  ],
  "direct": [               // ← Raw pairwise debts
    { "from_user_id": "…", "to_user_id": "…", "amount": "…" }
  ],
  "stats": {
    "optimized_count": 2,
    "direct_count":    5,
    "savings":         3     // transactions eliminated by algorithm
  }
}
```

### Create Expense with Splits

```
POST /api/expenses/
{
  "group":       "group-uuid",
  "description": "Dinner",
  "amount":      "120.00",
  "paid_by":     "alice-uuid",
  "split_type":  "equal",
  "date":        "2025-07-01",
  "splits": [
    { "user": "alice-uuid", "amount": "40.00", "is_payer": true  },
    { "user": "bob-uuid",   "amount": "40.00", "is_payer": false },
    { "user": "carol-uuid", "amount": "40.00", "is_payer": false }
  ]
}
```

---

## 🧪 Running Tests

```bash
cd SplitFlow-Backend

# All tests
python manage.py test apps.expenses

# With coverage report
coverage run manage.py test apps.expenses
coverage report -m

# Specific test class
python manage.py test apps.expenses.tests.GreedyAlgorithmTest
```

---

## 📁 Project Structure

```
splitflow/
├── docker-compose.yml
├── README.md
│
├── SplitFlow-Backend/
│   ├── Dockerfile
│   ├── requirements.txt
│   ├── manage.py
│   ├── config/
│   │   ├── settings.py          ← Django + JWT + CORS + PostgreSQL config
│   │   └── urls.py              ← Root URL conf
│   └── apps/
│       └── expenses/
│           ├── models.py        ← User, Group, Expense, ExpenseSplit, SettleTransaction
│           ├── serializers.py   ← DRF serializers (read/write pairs)
│           ├── views.py         ← ViewSets + DashboardView
│           ├── urls.py          ← All API routes
│           ├── admin.py         ← Django Admin with inline splits
│           ├── settlement_service.py  ← ★ THE ALGORITHM
│           └── tests.py         ← Unit + Integration tests
│
└── SplitFlow-Frontend/
    ├── Dockerfile.dev
    ├── package.json
    ├── vite.config.js           ← Dev proxy → Django :8000
    ├── index.html
    └── src/
        ├── main.jsx             ← React entry
        ├── api.js               ← Axios client with JWT refresh
        └── App.jsx              ← Full SPA: Auth, Dashboard, Groups, Settle
```

---

## 🎨 Frontend Features

| Feature | Implementation |
|---|---|
| JWT Auth | Sign in / Sign up with localStorage token storage |
| Dashboard | Net balance overview, Recharts bar chart, activity feed |
| Groups | Create/browse groups, per-group balance summary |
| Add Expense | Equal / Exact / Percentage split modes with real-time validation |
| Settle Up | **Optimize toggle** — switches between Direct Debts and Simplified Debts (Greedy) |
| Visual Debt Map | Recharts BarChart showing who is in the red vs green |
| Activity Feed | Recent expenses with timestamps and per-user amounts |

---

## 🔧 Environment Variables

```bash
# Backend (.env)
DJANGO_SECRET_KEY=your-secret-key
DEBUG=True
ALLOWED_HOSTS=localhost 127.0.0.1
DB_NAME=splitflow
DB_USER=splitflow_user
DB_PASSWORD=your-password
DB_HOST=localhost
DB_PORT=5432
DB_SSL_MODE=prefer
CORS_ORIGINS=http://localhost:5173

# Frontend (.env)
VITE_API_BASE_URL=            # empty for proxy; set to https://api.yourdomain.com in prod
```
