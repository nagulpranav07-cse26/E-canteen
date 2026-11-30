# ECANTEEN Backend

Node.js server (no dependencies) that serves the ECANTEEN page and stores menu and orders so every phone sees the same data.

## Run
1. Install Node.js 20+
2. `npm start`, then open http://localhost:3000
3. Local test staff sign-in: `STAFF01` / `1234` (only when the `STAFF` setting is not set; always set `STAFF` when you deploy)

## Settings (environment variables)
- `SECRET`: any long random text (signs staff sessions)
- `STAFF`: staff accounts as JSON, e.g. `{"STAFF01":{"pw":"9876","name":"Lakshmi"}}`
- `DATA_DIR`: folder for the saved data file (default `./data`)

## API
- `GET /api/state?name=<student>`: menu + that student's orders (staff token: all orders)
- `POST /api/orders`: place an order (price and totals are calculated on the server)
- `POST /api/login`: staff sign-in, returns a token
- `GET/POST/DELETE /api/staff`: signed-in staff list, add (ID + PIN) and remove staff accounts. Accounts from the `STAFF` setting are the main accounts and cannot be removed in the console
- `POST /api/register`, `POST /api/signin`: student account (name + password), returns a token
- `POST /api/orders/cancel`: owner or staff, only while the order is still `Received` and unpaid
- `POST /api/orders/paid`: staff marks an order paid (cash or UPI at the counter)
- `GET /api/report?date=YYYY-MM-DD`: staff only, daily sales (orders, cancelled, sales, collected, top items)
- `PUT /api/pay`: staff only, saves the UPI QR image and UPI ID shown to students (`GET /api/state` returns it as `pay`)
- `PUT /api/timings`: staff only, canteen open/close time and open days (`GET /api/state` returns it as `timings`)
- `PUT /api/menu`, `PUT /api/orders`: staff only (menu edits, order status)

## Test / Docker
`npm test`, `npm run build`, `docker build -t ecanteen .`, `docker run -p 3000:3000 -e SECRET=change-me ecanteen`

## Deploy on Render
New > Web Service > connect repo > Runtime: Docker > add `SECRET` and `STAFF`. On the free plan data resets on redeploy; add a Render Disk mounted at `/app/data` to keep it.

## CI/CD
- GitHub Actions (`.github/workflows/ci.yml`) runs on every push to `main` and every pull request: tests, build, Docker build, container health check.
- `render.yaml` lets Render create the service from the repo (Blueprint). Render redeploys automatically on each push to `main`.
- Vercel/Netlify are built for static or serverless sites; this app is a long-running Node server that saves data to a file, so Render (Docker) is used instead.
