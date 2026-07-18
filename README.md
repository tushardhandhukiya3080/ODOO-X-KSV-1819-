# 🚗 CommuteShare — Enterprise Carpooling Platform

A production-quality, **multi-tenant** ride-sharing platform for organizations. Verified employees discover overlapping commutes, share rides, split fare, track journeys **live**, chat in-trip, pay (Razorpay test mode / wallet), and their company gets cost, fuel and **CO₂ sustainability** analytics.

> **One user, two behaviors.** The same employee *offers* a ride when driving and *finds* one when riding — there are no separate driver/passenger accounts. The only two roles are `COMPANY_ADMIN` (config & oversight) and `EMPLOYEE` (everything ride-related).

---

## ✨ What's implemented (all mandatory modules + bonuses)

| # | Module | Highlights |
|---|--------|-----------|
| 1 | **Auth & Profile** | Org-scoped JWT (access + refresh), bcrypt, register-org / employee signup / login |
| 2 | **Vehicle Management** | CRUD; **offering a ride is blocked without a vehicle** |
| 3 | **Offer a Ride** | OSRM route computed and shown for **confirmation** before publishing |
| 4 | **Find a Ride** | 🧠 **Intelligent matching** — route-corridor overlap + time window + seat availability + detour penalty (not string equality) |
| 5 | **Booking** | **Atomic** conditional seat decrement — no overbooking under concurrency |
| 6 | **My Trips** | Enforced **state machine**; invalid transitions rejected server-side |
| 7 | **Live Tracking** | 🛰️ Real **Socket.IO** GPS stream, moving marker + live **ETA**; active only during the trip |
| 8 | **In-trip Chat** | Socket.IO room per trip; `tel:` call button |
| 9 | **Payments & Wallet** | **Razorpay test mode** (order → server-verified signature) + **wallet ledger** (Cash/Card/UPI/Wallet) |
| 10 | **Ride History** | Completed + paid trips with participants, route, vehicle |
| 11 | **Reports & Analytics** | Trips, distance, fuel consumption, cost/km, vehicle-wise cost, efficiency trend, **CO₂ saved** — charts |
| 12 | **Company Admin** | Manage employees + fleet, edit cost config; **config-only** (RBAC blocks ride actions) |
| 13 | **Settings & Saved Places** | Home/Office/custom places autofill ride forms |

**Bonus differentiators:** intelligent corridor matching · live ETA · driver-side GPS simulation for demos · driver-earning wallet credits · CO₂ + ₹ savings.

---

## 🏗️ Tech stack

- **Frontend:** React + Vite + TypeScript · TailwindCSS · React Router · TanStack Query · Zustand · **Leaflet + OSM** · Recharts · socket.io-client
- **Backend:** Node + Express + TypeScript · **Prisma** · **Socket.IO** · Zod · JWT · bcrypt · Razorpay
- **Database:** **PostgreSQL** (native, `carpool_app` DB)
- **Maps/Routing:** **OSRM** (routing) + **Nominatim** (geocoding) behind a swappable `MapsAdapter` — no API key/billing. Straight-line fallback if the public OSRM server is unreachable.

```
client/  → React SPA (port 5173, proxies /api and /socket.io to 4000)
server/  → Express + Socket.IO monolith (port 4000)
           src/modules/{auth,vehicles,places,rides,bookings,trips,payments,wallet,reports,admin}
           src/matching/matcher.ts   ← corridor overlap scoring
           src/maps/mapsAdapter.ts   ← OSRM/Nominatim adapter
           src/realtime/socket.ts    ← live location + chat rooms
```

---

## 🚀 Setup & run

**Prerequisites:** Node 20+, a running PostgreSQL (defaults assume `postgres/postgres` on `localhost:5432`).

```bash
# 1. Install everything
npm run install:all          # or: npm --prefix server install && npm --prefix client install

# 2. Configure the DB connection (already set for local Postgres)
#    Edit server/.env → DATABASE_URL if your Postgres creds differ.
#    The app uses a dedicated database: carpool_app
createdb carpool_app         # or: psql -U postgres -c "CREATE DATABASE carpool_app;"

# 3. Create schema + seed demo data (2 orgs, 8 users, vehicles, rides, 1 completed+paid trip)
npm run db:setup

# 4. Run both servers (one command)
npm run dev
#    → API  http://localhost:4000
#    → Web  http://localhost:5173
```

Prefer two terminals? `npm run dev:server` and `npm run dev:client`.

### Razorpay (test mode)

Card/UPI payments use **Razorpay test mode**. Add your test keys to `server/.env`:

```
RAZORPAY_KEY_ID="rzp_test_xxxxxxxx"
RAZORPAY_KEY_SECRET="xxxxxxxxxxxxxxxx"
```

Without keys, **Wallet** and **Cash** payments still work fully (the app reports Razorpay as disabled on boot). Signatures are always **verified server-side** — the client is never trusted.

---

## 🔐 Demo credentials (password: `password`)

| Org | Domain | User | Role |
|-----|--------|------|------|
| Acme Corp | `acme.com` | `alice@acme.com` | Employee (has car) |
| Acme Corp | `acme.com` | `bob@acme.com` | Employee (has car) |
| Acme Corp | `acme.com` | `admin@acme.com` | Company Admin |
| Globex Inc | `globex.com` | `gina@globex.com` | Employee |
| Globex Inc | `globex.com` | `admin@globex.com` | Company Admin |

Login is **org-scoped** — the domain disambiguates, so the same email could exist in two orgs. The login screen has one-click demo-account buttons.

---

## 🎬 4-minute demo script

1. **(20s)** Log in as **Alice** (`acme.com`). Dashboard shows impact stats + saved Home/Office places.
2. **(30s)** **Offer a Ride** → pick Home (Whitefield) → Office (MG Road) → **Calculate route** (map + distance/ETA) → set seats + fare → **Confirm & publish**.
3. **(30s)** Second browser/incognito: log in as **Bob** → **Find a Ride** → search the Marathahalli→MG Road corridor → matching surfaces Alice's ride with a **match score + % overlap** → **Book**.
4. **(60s)** 🎯 **Money shot** — Alice opens the trip → **Start trip** (auto-starts live GPS) or **Simulate drive** → **both screens show the marker moving + live ETA** → send a chat message, appears instantly on both sides.
5. **(30s)** Alice **Completes** the trip → Bob **pays** (Wallet / UPI-Razorpay) → status flips to **Payment Completed**; wallet ledger updates on both sides.
6. **(30s)** **My Impact** / **Reports** → distance, fuel cost, cost/km, CO₂ saved, charts.
7. **(20s)** Log out → log in as **Admin** → org cost settings + fleet analytics → show **Globex can't see Acme's rides** (multi-tenancy).

---

## 🧪 Verified behaviors

- ✅ Intelligent matching ranks a 100%-overlap ride above a 38% one
- ✅ Multi-tenancy: cross-org ride fetch → **404**, cross-org search → **0 results**
- ✅ State machine: illegal transition → **400**
- ✅ RBAC: employee→admin route **403**, admin→offer-ride **403**, no token **401**
- ✅ Realtime: passenger receives driver's live location + chat; **location purged on completion** (privacy)
- ✅ Wallet payment auto-advances trip to `PAYMENT_COMPLETED` and updates the ledger

---

## 🗃️ Data model & lifecycle

**Trip state machine** (enforced in `server/src/modules/trips/stateMachine.ts`):

```
RIDE_BOOKED → TRIP_STARTED → TRIP_IN_PROGRESS → TRIP_COMPLETED
                                                     ↓
                                          PAYMENT_PENDING → PAYMENT_COMPLETED
```

Live tracking is active **only** between `TRIP_STARTED` and `TRIP_COMPLETED`; the `LiveLocation` row is deleted the moment the trip completes.

Every ride / vehicle / trip carries `organization_id`; every query is scoped by the org id embedded in the JWT.

---

## ⚙️ Notes

- The app runs against a dedicated **`carpool_app`** database and never touches any other DB.
- The public OSRM demo server (`router.project-osrm.org`) is used for routing; for production or offline demos, point `OSRM_BASE_URL` at a self-hosted OSRM.
- `npm run seed` re-seeds a clean demo dataset at any time.
