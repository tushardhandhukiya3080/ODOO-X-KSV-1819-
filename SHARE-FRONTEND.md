# Sharing the frontend to the laptop that has the backend

The frontend (`client/`) and backend (`server/`) are **two separate programs**.
The frontend never imports or edits backend files — it only makes HTTP + WebSocket
calls to it. So copying the frontend onto the backend laptop **cannot change the
backend**, and the backend can't change the frontend. They just run side by side.

---

## What to share (and what NOT to)

**Share** the whole `client/` folder EXCEPT two folders:

- ✅ everything in `client/` — `src/`, `public/`, `index.html`,
  `package.json`, **`package-lock.json`**, `vite.config.ts`,
  `tailwind.config.js`, `postcss.config.js`, `tsconfig*.json`
- ❌ **do NOT** copy `client/node_modules/`  (huge, machine-specific — it gets
  rebuilt by `npm install`)
- ❌ **do NOT** copy `client/dist/`  (build output — regenerated)

> Keeping `package-lock.json` is what makes it **identical** on the other laptop —
> `npm install` will install the exact same versions, so the UI is pixel-for-pixel
> the same. Never hand-edit files after copying; just install and run.

The easiest transfer: the ready-made **`commuteshare-frontend.zip`** on your
Desktop (already excludes `node_modules` and `dist`). Copy it via USB / cloud /
GitHub to the other laptop and unzip it.

---

## Run it on the other laptop

Requirements there: **Node 18+** (Node 20/22/24 all fine) and the backend already
running.

```bash
# 1) unzip, then:
cd client
npm install          # installs the exact versions from package-lock.json
npm run dev          # starts the frontend on http://localhost:5173
```

Open **http://localhost:5173**.

### One rule: the backend must be on localhost:4000 (same laptop)

The frontend forwards `/api` and `/socket.io` to `http://localhost:4000`
(see `vite.config.ts`). So on that laptop, start the backend first:

```bash
cd server
npm install          # first time only
npm run dev          # API on http://localhost:4000
```

If both frontend and backend run on that **one** laptop, it works with **zero
changes** — identical to your machine.

---

## Only if the backend is on a DIFFERENT machine than the frontend

(e.g. backend on laptop A, frontend on laptop B, same Wi-Fi.) Then, and only then,
point the proxy at laptop A's LAN IP. Edit `client/vite.config.ts`:

```ts
server: {
  port: 5173,
  proxy: {
    "/api": "http://192.168.1.42:4000",              // laptop A's IP
    "/socket.io": { target: "http://192.168.1.42:4000", ws: true },
  },
},
```

Find laptop A's IP with `ipconfig` (Windows) → "IPv4 Address". This is the *only*
change ever needed, and it doesn't touch the backend at all. If you run both on
the same laptop, you never touch this.

---

## Why it stays identical & safe

- **Same versions** → `package-lock.json` pins them; `npm install` reproduces them.
- **Same look/behavior** → all source (`src/`, Tailwind config, CSS, fonts) travels
  with the zip.
- **No backend impact** → the frontend is read-only toward the backend (HTTP calls).
  Nothing in `client/` writes to `server/`.
- **No secrets leak** → backend secrets (Razorpay keys, DB URL) live in
  `server/.env`, which is **not** part of the frontend and is not shared.
