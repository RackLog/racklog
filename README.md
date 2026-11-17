# RackLog

Source-available, self-hostable management for personal protective equipment
(PPE / PSA): register climbing and safety gear, record inspections, and keep
the inspection history of every item.

> **Status: early rebuild.** The API is carried over from an earlier private
> version. The web app is being rewritten and covers what the API offers:
> inventories, material types, gear with inspections and groups, CSV import,
> statistics and the PDF report. Tags can be scanned with the camera (QR and
> Data Matrix, including inverted codes) and read by NFC on Android. Scanning
> has only been tested with generated images so far, not on real gear.

## What it does

- Register gear by tag ID (NFC, QR code, Data Matrix) with type, production date and notes
- Record inspections (passed / discarded) and track inspection intervals per gear type
- Group and link items that belong together
- Import gear lists from CSV, export inspection reports as PDF
- Keep several separate inventories (mandates) in one installation

## Repository layout

| Folder             | Content                                        | State   |
|--------------------|------------------------------------------------|---------|
| `backend/`         | Go API (chi, PostgreSQL)                       | working |
| `deploy/`          | Docker Compose setup and example configuration | working |
| `web/`             | Web app (React, TypeScript, Vite)              | started |
| `web/src/scanner/` | Tag scanning: camera, decoder, NFC             | started |
| `mobile/`          | Native iOS and Android shell around the web app | planned |

## Run it

You need Docker with Docker Compose.

```bash
cd deploy
cp .env.example .env
```

Fill in `POSTGRES_PASSWORD`, `ADMIN_PASS` and `JWT_SECRET` in `.env`, then:

```bash
docker compose up -d --build
```

Open `http://localhost:8080` and sign in with `ADMIN_USER` and `ADMIN_PASS`.
The API is at `/api`. The server refuses to start without `ADMIN_PASS` and a
`JWT_SECRET` of at least 32 characters.

## Scanning on a phone

Browsers only allow camera and NFC access on pages served over HTTPS (or on
`localhost`). To scan with a phone, put RackLog behind a reverse proxy with a
TLS certificate. Without HTTPS the scan dialog still accepts a photo of the
code.

- **Camera:** QR, Micro QR, rMQR and Data Matrix, decoded on the device with
  [zxing-cpp](https://github.com/zxing-cpp/zxing-cpp) compiled to WebAssembly.
  Nothing is loaded from a CDN.
- **NFC:** reads the tag's serial number. Only Chrome on Android supports this;
  iOS browsers cannot read NFC serial numbers.

## Develop the web app

With the Docker setup above running, start the dev server with hot reload:

```bash
cd web
npm install
npm run dev
```

It forwards `/api` to `http://localhost:8080`. Set `RACKLOG_API_URL` to use a
different backend.

## Configuration

| Variable       | Purpose                                         | Default      |
|----------------|-------------------------------------------------|--------------|
| `ADMIN_USER`   | Login name                                      | `admin`      |
| `ADMIN_PASS`   | Login password                                  | required     |
| `JWT_SECRET`   | Signs login tokens, at least 32 characters      | required     |
| `DB_DRIVER`    | Database driver, use `postgres`                 | `sqlite3`    |
| `DB_SOURCE`    | Database connection string                      |              |
| `PORT`         | Port the API listens on                         | `8080`       |
| `FRONTEND_DIR` | Folder with the built web app, served at `/`    | `/app/web`   |

The database layout is described in [backend/SCHEMA.md](backend/SCHEMA.md).

## Tests

The API tests need a PostgreSQL database. They create a mandate of their own
and remove it afterwards. Without `TEST_DATABASE_URL` they are skipped.

```bash
docker run -d --name racklog-testdb -e POSTGRES_PASSWORD=test -e POSTGRES_DB=racklog_test -p 127.0.0.1:55432:5432 postgres:17
```

```bash
cd backend && TEST_DATABASE_URL="host=127.0.0.1 port=55432 user=postgres password=test dbname=racklog_test sslmode=disable" go test ./...
```

The web app has no automated tests yet; `npm run build` and `npm run lint` in
`web/` check types and common mistakes.

## Known gaps

- The schema migrations use PostgreSQL syntax, so SQLite does not work.
- There is a single admin account and no user management.
- The app can be installed and opens without a connection, but it needs the
  server for all data. Working offline is not supported.

## License

RackLog is licensed under the [Elastic License 2.0](LICENSE). The code is
public, but this is not an open-source license in the OSI sense.

In short:

- **Allowed:** run RackLog yourself for your own club, gym, company or
  organization, including commercial use, and modify it for that purpose.
- **Not allowed:** offer RackLog to others as a hosted or managed service.
  Hosting for third parties is reserved to the RackLog project and pays for
  its development and servers.

Setting RackLog up for someone on their own server is fine. Running it on your
servers for your customers is not. The [LICENSE](LICENSE) file is the binding
text; this summary is not.
