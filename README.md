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

- Register gear by tag ID (NFC, QR code, Data Matrix) with type, serial number, production date and notes; a scanned serial number also finds the piece
- Record inspections (passed / discarded) and track inspection intervals per gear type
- List the spare parts of a gear type; a repair records which parts were replaced and when the new ones were made, the gear's page warns when a part or the gear reaches the end of its lifespan (counted from production or from the first use), and the statistics show which items needed the most repairs
- Group and link items that belong together
- Import gear lists from CSV or from a Scannable export, export inspection reports as PDF with a choice of columns, with or without notes, and the organization's logo in the header
- Several organizations in one installation, each with its own gear and members
- Four roles per organization: owner, admin, inspector, viewer
- Every inspection records who carried it out
- Sign off inspections: a member prepares a sign-off for a selection and passes on a one-time link or QR code, and an external inspector signs it on their phone without an account. Members can also sign with their own account. A signed sign-off has its own PDF, the gear shows who signed off its inspections, and the inspection report prints the sign-off with name, qualification, date and signature instead of empty fields

## Repository layout

| Folder             | Content                                        | State   |
|--------------------|------------------------------------------------|---------|
| `backend/`         | Go API (chi, PostgreSQL)                       | working |
| `deploy/`          | Docker Compose setup and example configuration | working |
| `web/`             | Web app (React, TypeScript, Vite)              | started |
| `web/src/scanner/` | Tag scanning: camera, decoder, NFC             | started |
| `mobile/`          | Native iOS and Android shell around the web app | scaffold, untested on devices |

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

### Upgrade PostgreSQL

RackLog runs on PostgreSQL 19. Installations set up before December 2026 keep
their data in PostgreSQL 17, in the volume `postgres_data`. A new major
version of PostgreSQL cannot read the data of an older one, so the data moves
over as a dump, into a new volume called `postgresql`. The old volume is left
as it is until you remove it.

In `deploy/`, still on the old version, take a dump and stop:

```bash
docker compose exec -T postgres sh -c 'pg_dump -U "$POSTGRES_USER" "$POSTGRES_DB"' | gzip > before-postgres-19.sql.gz
```

```bash
docker compose down
```

Update to the new version, start only the database, read the dump into it and
then start the rest:

```bash
docker compose up -d --wait postgres
```

```bash
gunzip -c before-postgres-19.sql.gz | docker compose exec -T postgres sh -c 'psql -q -o /dev/null -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
```

```bash
docker compose up -d --build
```

Sign in and check the gear is there. Then remove the old volume; `docker
volume ls` shows it as `<project>_postgres_data`, by default
`deploy_postgres_data`. If the new version was started before the dump, it
runs on an empty database: stop it, remove the new `postgresql` volume, go
back to the old version and start from the top.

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
- **Open registration** is off by default. It is switched in the admin area,
  unless `ALLOW_REGISTRATION` is set to `true` or `false`, which then decides.

### Admin area

Instance admins reach `#/admin` through the account menu. Every request is
checked against the database, so a removed right takes effect at once. There
are two levels:

- **User managers** (`is_user_manager`) see the overview, the users, the
  organizations and the log. They set the right to create organizations and
  its limit, create password links, sign users out everywhere, disable and
  enable them, and create and revoke platform invitations. They cannot act on
  instance admins.
- **Instance admins** (`is_instance_admin`) can also hand out both admin
  rights, delete users and organizations, appoint owners and change the
  settings: open registration, who may create organizations (everyone, users
  with the right, admins only), the defaults for new users, a notice shown
  to everyone and the Impressum. The Impressum is public at `#/impressum`
  and linked from the landing page and the account menu once it is set.

Admins see key numbers of organizations only, never gear or inspections, and
do not join organizations on their own. The last instance admin cannot lose
the right, be disabled or deleted, and a user who is the only owner of an
organization cannot be deleted. Everything an admin does is in the log.

**Platform invitations** let one person register while registration is
closed, without joining an organization, optionally with the right to create
one. **Password links** let a user who forgot their password set a new one;
they are valid for 24 hours. Both work once, and RackLog sends no email: pass
the link on yourself.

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
  The native app in `mobile/` reads tags with the phone's own NFC reader,
  also on the iPhone (not yet tried on a device).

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
| `ALLOW_REGISTRATION` | `true`/`false` fixes open registration; empty leaves it to the admin area | empty |
| `RACKLOG_VERSION`    | Version shown in the admin overview                  | `dev`             |
| `BACKUP_DIR_IN_APP`  | Backup folder (read-only) for the last backup time   |                   |
| `COOKIE_SECURE`      | `true` when served over HTTPS                        | `false`           |
| `DB_DRIVER`          | Database driver, use `postgres`                      | `sqlite3`         |
| `DB_SOURCE`          | Database connection string                           |                   |
| `PORT`               | Port the API listens on                              | `8080`            |
| `FRONTEND_DIR`       | Folder with the built web app, served at `/`         | `/app/web`        |

The database layout is described in [backend/SCHEMA.md](backend/SCHEMA.md).

## Working without a connection

Halls, stores and crags often have no network. The web app keeps working
there, in the browser and installed to the home screen:

- **It opens.** A service worker stores every file of the app on the first
  visit.
- **Gear is on the device.** Opening an organization while online copies its
  gear list to the device (IndexedDB). Search, filters and tag scans are
  answered from that copy. Pages opened before show as they were; gear never
  opened shows its list entry without the inspection history.
- **Inspections are kept and sent later.** An inspection recorded without a
  connection, or on one too slow to answer within 8 seconds, waits on the
  device and is sent when the server is reachable again. A bar at the top
  counts what is waiting. Each inspection carries an ID of its own
  (`client_id`), so one that is sent twice is stored once.
- **Only inspections.** Creating or editing gear, types, groups and members
  needs the server.

To open offline, the browser must have been signed in on that device before.
Signing out removes the stored gear; inspections that are still waiting stay
and are sent when the same user signs in again. If the server turns an
inspection down (the gear was deleted meanwhile, or the role no longer allows
it), the bar says so and the inspection can be dropped.

## Tests

The API tests need a PostgreSQL database. They register users and
organizations of their own and remove them afterwards. Without `TEST_DATABASE_URL` they are skipped.

```bash
docker run -d --name racklog-testdb -e POSTGRES_PASSWORD=test -e POSTGRES_DB=racklog_test -p 127.0.0.1:55432:5432 postgres:19
```

```bash
cd backend && TEST_DATABASE_URL="host=127.0.0.1 port=55432 user=postgres password=test dbname=racklog_test sslmode=disable" go test ./...
```

The web app has integration tests in `web/e2e`: a real browser
([Playwright](https://playwright.dev)) against the real server and the same
kind of database. They cover working without a connection (opening, the
stored gear list, inspections that wait and are sent later, a slow server,
signing out) and the server choice of the native app. Playwright starts the
server itself; the first run needs `npx playwright install chromium`.

```bash
cd web && TEST_DATABASE_URL="host=127.0.0.1 port=55432 user=postgres password=test dbname=racklog_test sslmode=disable" npm run e2e
```

`npm run build` and `npm run lint` in `web/` check types and common mistakes.

## Known gaps

- The schema migrations use PostgreSQL syntax, so SQLite does not work.
- No email, so a forgotten password is reset on the server with
  `racklog reset-password EMAIL`. No way to delete an account or an
  organization from the app.
- Offline, only inspections can be recorded; everything else needs the
  server. The offline flow is covered by the integration tests in a desktop
  browser with a phone-sized window, not yet tried on a phone.
- The native app in `mobile/` has not been built or run on a device.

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
