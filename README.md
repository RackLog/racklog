# RackLog

Source-available, self-hostable management for personal protective equipment
(PPE / PSA): register climbing and safety gear, record inspections, and keep
the inspection history of every item.

> **Status: early rebuild.** The API is carried over from an earlier private
> version. The web app is being rewritten and covers what the API offers:
> inventories, material types, gear with inspections and groups, CSV import,
> statistics and the PDF report. Tags can be scanned with the camera (QR and
> Data Matrix, including inverted and laser-engraved codes) and read by NFC on
> Android. Scanning has been tested with generated images and photos of
> engraved codes on three devices, not yet with a phone camera on real gear.

## What it does

- Register gear by tag ID (NFC, QR code, Data Matrix) with type, production date and notes
- Record inspections (passed / discarded) and track inspection intervals per gear type
- Group and link items that belong together
- Import gear lists from CSV, export inspection reports as PDF
- Several organizations in one installation, each with its own gear and members
- Four roles per organization: owner, admin, inspector, viewer
- Every inspection records who carried it out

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

Open `http://localhost:8080` and sign in with `ADMIN_EMAIL` and `ADMIN_PASS`.
The API is at `/api`. The server refuses to start without a `JWT_SECRET` of at
least 32 characters.

## Users and organizations

- **The first user** is created on the first start from `ADMIN_EMAIL` and
  `ADMIN_PASS`. After that these two settings are no longer used.
- **Organizations** keep their gear strictly apart. A user can belong to
  several, with a different role in each.
- **Roles:** an *owner* can do everything, including appointing owners. An
  *admin* manages members, invitations and material types. An *inspector*
  creates, edits and inspects gear. A *viewer* can only look and download
  reports.
- **New members** join through an invitation link that an admin creates under
  "Team". RackLog does not send email; pass the link on yourself.
- **Open registration** is off by default. With `ALLOW_REGISTRATION=true`
  anyone can create an account with an organization of their own.

Upgrading from a version without users: the old "mandates" become
organizations, and the first user becomes owner of all of them.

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

| Variable             | Purpose                                              | Default           |
|----------------------|------------------------------------------------------|-------------------|
| `JWT_SECRET`         | Signs login tokens, at least 32 characters           | required          |
| `ADMIN_EMAIL`        | Email of the first user                              | `admin@localhost` |
| `ADMIN_PASS`         | Password of the first user, only used once           |                   |
| `ALLOW_REGISTRATION` | `true` lets anyone sign up with an own organization  | `false`           |
| `COOKIE_SECURE`      | `true` when served over HTTPS                        | `false`           |
| `DB_DRIVER`          | Database driver, use `postgres`                      | `sqlite3`         |
| `DB_SOURCE`          | Database connection string                           |                   |
| `PORT`               | Port the API listens on                              | `8080`            |
| `FRONTEND_DIR`       | Folder with the built web app, served at `/`         | `/app/web`        |

The database layout is described in [backend/SCHEMA.md](backend/SCHEMA.md).

## Tests

The API tests need a PostgreSQL database. They register users and
organizations of their own and remove them afterwards. Without `TEST_DATABASE_URL` they are skipped.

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
- No password reset, no email, no way to delete an account or an organization
  from the app, and no limit on login attempts.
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
