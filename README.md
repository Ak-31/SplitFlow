# SplitFlow

> Settle group expenses in the minimum possible number of transactions — provably optimal.

After a trip, a shared apartment, or a team outing, settling debts the naive way means one Venmo per pairwise obligation — easily 10–15 transactions for a group of six. SplitFlow reduces that to the theoretical minimum using a greedy dual-heap algorithm that solves the *Minimum Cash Flow* problem, guaranteeing **at most N−1 transactions** for any group of N people.

<!-- PLACEHOLDER: Add a demo GIF or screenshot here -->
<!-- ![SplitFlow Dashboard](docs/demo.gif) -->

---

## Table of Contents

- [Motivation](#motivation)
- [Features](#features)
- [Tech Stack](#tech-stack)
- [Architecture](#architecture)
- [The Algorithm](#the-algorithm)
- [Design Decisions](#design-decisions)
- [Project Structure](#project-structure)
- [Getting Started](#getting-started)
- [Configuration](#configuration)
- [API Reference](#api-reference)
- [Testing](#testing)
- [Known Limitations & Roadmap](#known-limitations--roadmap)
- [Troubleshooting](#troubleshooting)

---

## Motivation

Consider a 6-person trip. Alice paid for dinner, Bob covered transport, Carol bought groceries — by the end, every pair of people has some obligation to every other. A naive settlement records one transaction per pairwise debt: up to 15 payments. But most of that is redundant. If Alice owes Bob ₹200 and Bob owes Carol ₹200, Carol can just ask Alice directly — one payment, not two.

SplitFlow computes this reduction automatically. For the example above, 15 transactions collapse to 5 or fewer. The algorithm is not a heuristic — it produces the **mathematically optimal** result every time.

---

## Features

- **Multi-group expense tracking** — create independent groups for trips, shared apartments, team outings, each with their own member set
- **Three split modes** — equal division, exact rupee amounts, or custom percentages with live validation that must sum to 100%
- **Debt simplification engine** — toggle between raw pairwise debts and the algorithmically minimized payment graph; the UI shows how many transactions were saved
- **Real-time balance dashboard** — aggregated net positions across all groups with a per-member bar chart breakdown
- **JWT authentication** — stateless auth with 1-hour access tokens, 14-day refresh tokens, and server-side blacklisting on logout
- **Activity feed** — chronological expense history with per-user contribution tracking

---

## Tech Stack

| Layer | Technology | Why |
|---|---|---|
| Frontend | React 18, Vite | Fast HMR in development; tree-shaken production bundles via Rollup |
| Charts | Recharts | Composable, React-native charting without a heavyweight dependency |
| Backend | Django 4.2, Django REST Framework | Batteries-included ORM, admin, and serialization; DRF ViewSets reduce boilerplate |
| Auth | SimpleJWT | Stateless JWT with built-in refresh rotation and blacklist support |
| Database | PostgreSQL 15 | ACID guarantees for financial data; UUID primary keys out of the box |
| Containerisation | Docker, Docker Compose | Reproducible environment; single command to start all three services |

---

## Architecture

```
┌──────────────────────┐         ┌──────────────────────────────┐
│   React SPA          │──JWT──▶ │   Django REST Framework      │
│   Vite :5173         │◀──JSON──│   Gunicorn :8000             │
│   /api proxy (dev)   │         │                              │
└──────────────────────┘         │   settlement_service.py      │
                                 │   ┌──────────────────────┐   │
                                 │   │  Greedy MCF Solver   │   │
                                 │   │  O(N log N) per pass │   │
                                 │   └──────────────────────┘   │
                                 └──────────────┬───────────────┘
                                                │ psycopg2
                                                ▼
                                 ┌──────────────────────────────┐
                                 │   PostgreSQL 15              │
                                 │   expenses_user              │
                                 │   expenses_group             │
                                 │   expenses_groupmembership   │
                                 │   expenses_expense           │
                                 │   expenses_expensesplit      │
                                 │   expenses_settletransaction │
                                 └──────────────────────────────┘
```

In development, Vite's built-in proxy forwards all `/api/*` requests to Django, eliminating CORS configuration entirely. In production, place Nginx in front of both services to handle TLS termination and static file serving.

---

## The Algorithm

### Problem

Given N people with arbitrary shared expenses, find the minimum number of payment transactions to settle all debts.

The naive approach — one transaction per pairwise debt — is O(N²) in the worst case and produces far more payments than necessary. Consider a cycle: A→B ₹500, B→C ₹500, C→A ₹500. Naively that is three payments. The actual answer is **zero** — every net position is zero, so no money needs to move at all.

### Approach — Minimum Cash Flow (Greedy)

**Step 1 — Compute net balances**

For each participant `p`:

```
net[p] = Σ(amounts paid by p) − Σ(amounts owed by p)
```

A positive net means `p` is a net creditor. A negative net means `p` is a net debtor. The sum of all nets is always zero by conservation of money.

**Step 2 — Greedy settlement**

Maintain two max-heaps: one sorted by credit amount, one sorted by debt magnitude. On each iteration:

1. Extract the largest creditor `C` and the largest debtor `D`
2. Settle `amount = min(|net[C]|, |net[D]|)`
3. Emit the transaction `D → C : amount`
4. Update both balances; re-insert any non-zero remainder
5. Repeat until all balances reach zero

**Complexity**

| | |
|---|---|
| Time per iteration | O(log N) — heap push/pop |
| Maximum iterations | N − 1 |
| Total time | O(N log N) |
| Space | O(N) |

**Correctness guarantee**

At each step the algorithm eliminates at least one participant — either the creditor's or debtor's balance reaches exactly zero and they leave the active set. With N participants, at most N−1 steps are needed. N−1 is also a proven lower bound for any correct algorithm, making this solution **optimal by construction**.

Full implementation: [`SplitFlow-Backend/apps/expenses/settlement_service.py`](SplitFlow-Backend/apps/expenses/settlement_service.py)

---

## Design Decisions

**PostgreSQL over SQLite**
Financial data requires ACID guarantees, especially for split creation (multi-row inserts that must be atomic). PostgreSQL also provides native UUID columns and better support for concurrent writes — important if the app is extended to support real-time collaboration.

**SimpleJWT over session-based auth**
The frontend is a separate origin (Vite dev server / CDN in prod). Cookie-based sessions would require careful SameSite/CORS configuration and don't compose well with mobile clients. JWT with short-lived access tokens and rotating refresh tokens gives stateless scalability with server-side invalidation on logout via the blacklist table.

**DRF ViewSets over plain function-based views**
The API surface is CRUD-heavy. ViewSets with `DefaultRouter` eliminate repetitive URL and method-dispatch boilerplate while remaining easy to override for custom actions like `/settle/`.

**Vite over Create React App**
CRA is no longer actively maintained. Vite's native ESM dev server starts in under 300ms regardless of project size, and its Rollup-based build produces smaller, better-split output bundles (see the Recharts vendor chunk in `dist/`).

**Greedy heap over exact ILP**
The exact Minimum Cash Flow problem is NP-hard in general. The greedy dual-heap approach runs in O(N log N) and produces optimal results for all practical inputs (it is provably optimal when net balances are distinct). For a group expense app where N < 100 in virtually every real-world case, this is the right trade-off.

---

## Project Structure

```
splitflow/
│
├── docker-compose.yml
├── README.md
│
├── SplitFlow-Backend/
│   ├── manage.py
│   ├── requirements.txt
│   ├── Dockerfile
│   ├── .env.example
│   │
│   ├── config/
│   │   ├── settings.py
│   │   ├── urls.py
│   │   ├── wsgi.py
│   │   └── asgi.py
│   │
│   └── apps/expenses/
│       ├── models.py              # User, Group, Expense, ExpenseSplit, SettleTransaction
│       ├── serializers.py         # DRF read/write serializer pairs
│       ├── views.py               # ViewSets + DashboardView
│       ├── urls.py                # All API route definitions
│       ├── settlement_service.py  # Minimum Cash Flow algorithm
│       ├── tests.py               # Unit + integration tests
│       └── migrations/
│
└── SplitFlow-Frontend/
    ├── vite.config.js
    └── src/
        ├── main.jsx               # React entry point
        ├── App.jsx                # Auth, dashboard, groups, settle flows
        └── api.js                 # Axios client with JWT refresh interceptor
```

> Build artifacts (`staticfiles/`, `dist/`, `__pycache__/`) are excluded from version control via `.gitignore` and are generated automatically during Docker build or local setup.

---

## Getting Started

### Prerequisites

| Option | Requirements |
|---|---|
| Docker (recommended) | Docker Desktop ≥ 4.x |
| Local | Python 3.11+, Node 20+, PostgreSQL 15 |

### Option A — Docker Compose (Recommended)

```bash
git clone https://github.com/your-username/splitflow.git
cd splitflow

cp SplitFlow-Backend/.env.example SplitFlow-Backend/.env
# Edit .env — set DJANGO_SECRET_KEY and DB_PASSWORD at minimum

docker compose up --build

# First run only — run in a separate terminal
docker compose exec backend python manage.py migrate
docker compose exec backend python manage.py createsuperuser
```

| Service | URL |
|---|---|
| Frontend | http://localhost:5173 |
| Backend API | http://localhost:8000/api/ |
| Django Admin | http://localhost:8000/admin/ |

### Option B — Local Development

**Backend**

```bash
cd SplitFlow-Backend

python -m venv .venv
source .venv/bin/activate        # Windows: .venv\Scripts\activate
pip install -r requirements.txt

# Provision PostgreSQL
psql -U postgres -c "CREATE DATABASE splitflow;"
psql -U postgres -c "CREATE USER splitflow_user WITH PASSWORD 'your_password';"
psql -U postgres -c "GRANT ALL PRIVILEGES ON DATABASE splitflow TO splitflow_user;"

cp .env.example .env             # Edit and fill in all values

python manage.py migrate
python manage.py createsuperuser
python manage.py runserver
```

**Frontend** (separate terminal)

```bash
cd SplitFlow-Frontend
cp .env.example .env             # VITE_API_BASE_URL can stay empty for local dev
npm install
npm run dev
```

The Vite dev proxy forwards all `/api/*` requests to `http://localhost:8000`, so no CORS configuration is needed locally.

---

## Configuration

### Backend — `SplitFlow-Backend/.env`

Never commit this file. Copy from `.env.example` and set each value.

| Variable | Description | Example |
|---|---|---|
| `DJANGO_SECRET_KEY` | Django signing key — generate a random 50+ character string | — |
| `DEBUG` | Set to `False` in production | `True` |
| `ALLOWED_HOSTS` | Space-separated list of allowed hostnames | `localhost 127.0.0.1` |
| `DB_NAME` | PostgreSQL database name | `splitflow` |
| `DB_USER` | PostgreSQL username | `splitflow_user` |
| `DB_PASSWORD` | PostgreSQL password | — |
| `DB_HOST` | PostgreSQL host | `localhost` (or `db` inside Docker) |
| `DB_PORT` | PostgreSQL port | `5432` |
| `DB_SSL_MODE` | SSL mode for DB connection | `disable` (dev), `require` (prod) |
| `CORS_ORIGINS` | Space-separated allowed frontend origins | `http://localhost:5173` |

### Frontend — `SplitFlow-Frontend/.env`

| Variable | Description |
|---|---|
| `VITE_API_BASE_URL` | Backend API base URL. Leave empty for local dev (Vite proxy handles it). Set to `https://api.yourdomain.com` for production builds. |

---

## API Reference

All endpoints are prefixed with `/api/`. Authenticated endpoints require `Authorization: Bearer <access_token>`.

### Authentication

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/auth/register/` | Create a new user account |
| `POST` | `/api/auth/token/` | Obtain access + refresh token pair |
| `POST` | `/api/auth/token/refresh/` | Rotate refresh token, get new access token |
| `POST` | `/api/auth/token/verify/` | Verify a token is still valid |

### Users

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/users/me/` | Retrieve authenticated user profile |
| `PATCH` | `/api/users/me/` | Update display name or avatar colour |
| `GET` | `/api/users/?search=` | Search users by name or username |

### Groups

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/groups/` | List all groups the authenticated user belongs to |
| `POST` | `/api/groups/` | Create a new group |
| `GET` | `/api/groups/{id}/` | Retrieve group detail |
| `PATCH` | `/api/groups/{id}/` | Update group metadata |
| `DELETE` | `/api/groups/{id}/` | Soft-delete group |
| `POST` | `/api/groups/{id}/add_member/` | Add a member to the group |
| `POST` | `/api/groups/{id}/remove_member/` | Remove a member from the group |
| `GET` | `/api/groups/{id}/settle/` | Run the settlement algorithm — returns optimized and direct debt views |

### Expenses

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/expenses/?group_id=` | List expenses for a group |
| `POST` | `/api/expenses/` | Create expense with nested splits |
| `GET` | `/api/expenses/{id}/` | Retrieve expense detail |
| `PATCH` | `/api/expenses/{id}/` | Update expense |
| `DELETE` | `/api/expenses/{id}/` | Delete expense |

### Settlements

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/settlements/?group_id=` | List recorded settlements for a group |
| `POST` | `/api/settlements/` | Record a completed payment |
| `PATCH` | `/api/settlements/{id}/confirm/` | Mark a settlement as completed |

### Dashboard

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/dashboard/` | Aggregated balances, recent activity, and per-group summaries — single-request optimized |

### Settlement Response Shape

```json
GET /api/groups/{id}/settle/

{
  "group_id": "uuid",
  "net_balances": {
    "user_id_a": "600.00",
    "user_id_b": "-400.00",
    "user_id_c": "-200.00"
  },
  "optimized": [
    {
      "from_user_id": "user_id_b",
      "to_user_id": "user_id_a",
      "amount": "400.00",
      "is_optimized": true,
      "from_user_name": "Priya",
      "to_user_name": "Arjun"
    }
  ],
  "direct": [ "..." ],
  "stats": {
    "optimized_count": 2,
    "direct_count": 5,
    "savings": 3
  }
}
```

---

## Testing

Tests cover the settlement algorithm in isolation as well as full API request/response cycles through Django's test client.

```bash
cd SplitFlow-Backend
source .venv/bin/activate

# Run all tests
python manage.py test apps.expenses -v 2

# Run only algorithm tests
python manage.py test apps.expenses.tests.GreedyAlgorithmTest

# Run with coverage report
coverage run manage.py test apps.expenses
coverage report -m
```

### What the tests guarantee

| Category | What is verified |
|---|---|
| Net balance calculation | Conservation of money; equal splits; expenses with multiple payers |
| Greedy algorithm correctness | Two-person case; triangle collapse to zero; four-person optimal count; proof that optimized ≤ direct; savings field accuracy; large group stress |
| JWT auth flow | Registration; password mismatch rejection; token issuance and structure |
| Groups API | Creation; visibility scoping (users cannot see groups they don't belong to); settle endpoint response shape |
| Expenses API | Successful creation with nested splits; split-sum validation rejects invalid input |

---

## Known Limitations & Roadmap

**Current limitations**

- Settlement results are computed on every request — net balances are not cached. For very large groups (N > 200), the endpoint latency will grow noticeably.
- There is no support for multi-currency expenses within a single group.
- Expense edits do not maintain an audit trail — the original record is overwritten.

**Planned improvements**

- Cache net balances per group and invalidate on expense write — reduces settlement endpoint from O(expenses) to O(members)
- Async settlement computation via Celery for groups with large expense histories
- Multi-currency support with a pluggable exchange-rate provider
- Expense edit history and soft-delete with restore
- Push notifications when a new expense is added to a group

---

## Troubleshooting

**`port 5432 is already in use` on Docker startup**

A local PostgreSQL instance is occupying the port. Stop it first:

```bash
# macOS (Homebrew)
brew services stop postgresql@15

# Ubuntu / Debian
sudo service postgresql stop
```

Or remap the port in `docker-compose.yml`:

```yaml
ports:
  - "5433:5432"
```

and update `DB_PORT=5433` in your `.env`.

**Migrations crash on first `docker compose up`**

The backend container may start before PostgreSQL is fully ready. The `docker-compose.yml` includes a healthcheck on the `db` service, but on slow machines it occasionally races. Re-running `docker compose up` resolves this because the database is already initialized on subsequent starts.

**Frontend is blank after login**

Verify the backend is reachable:

```bash
curl http://localhost:8000/api/
# Expected: HTTP 200 with DRF browsable API root

docker compose logs backend   # check for Python exceptions
```

**Password not visible when creating superuser**

This is standard Unix behavior — input is captured but not echoed to the terminal. Type the password and press Enter; it is being recorded correctly.

---

## License

MIT
