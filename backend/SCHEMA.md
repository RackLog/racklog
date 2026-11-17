# Database schema

RackLog stores its data in PostgreSQL. The schema is created and upgraded on
startup by `database/database.go`, which is the source of truth; this file is
an overview.

## People and access

```
users ──< memberships >── organizations
  │                            │
  ├──< sessions                ├──< invitations
  └──< checks.checked_by       └──< everything in "Gear" below
```

### `users`
A person who can sign in. Independent of organizations.

- `id` SERIAL PRIMARY KEY
- `email` TEXT NOT NULL UNIQUE, stored in lower case
- `name` TEXT NOT NULL
- `password_hash` TEXT NOT NULL, bcrypt
- `is_instance_admin` BOOLEAN, may create organizations when registration is off
- `created_at` TIMESTAMPTZ

### `organizations`
A club, gym or company. All gear belongs to exactly one. Names do not have to
be unique.

- `id` SERIAL PRIMARY KEY
- `name` TEXT NOT NULL
- `created_at` TIMESTAMPTZ

### `memberships`
Gives a user a role in an organization. A user can be in several.

- `user_id` → `users(id)` ON DELETE CASCADE
- `organization_id` → `organizations(id)` ON DELETE CASCADE
- `role` TEXT: `owner`, `admin`, `inspector` or `viewer`
- `created_at` TIMESTAMPTZ
- PRIMARY KEY `(user_id, organization_id)`

Every organization keeps at least one owner; the API enforces that.

### `sessions`
One row per login. The browser holds the refresh token in a cookie; only its
SHA-256 hash is stored here.

- `token_hash` TEXT PRIMARY KEY
- `user_id` → `users(id)` ON DELETE CASCADE
- `created_at`, `expires_at` TIMESTAMPTZ

### `invitations`
A link that lets someone join an organization with a given role, once. Only
the hash of the token is stored.

- `id` SERIAL PRIMARY KEY
- `token_hash` TEXT NOT NULL UNIQUE
- `organization_id` → `organizations(id)` ON DELETE CASCADE
- `role` TEXT: `admin`, `inspector` or `viewer`
- `email` TEXT, a note on who it is for
- `created_by` → `users(id)` ON DELETE SET NULL
- `created_at`, `expires_at` TIMESTAMPTZ
- `accepted_at` TIMESTAMPTZ, set when it has been used

## Gear

Every table here has an `organization_id` → `organizations(id)`, and every
query filters by it. That column is what keeps organizations apart.

### `material_type`
- `id` SERIAL PRIMARY KEY
- `name` TEXT NOT NULL
- `check_interval_days` INTEGER, days between inspections, NULL for none
- `manufacturer`, `model`, `part_number` TEXT
- `category` TEXT, one of the categories in `catalog/catalog.go`, or empty
- `standards` TEXT, separated by commas
- `material` TEXT: `textile`, `metal`, `mixed` or empty
- `lifespan_years` INTEGER, from the date of manufacture, NULL for no limit
- `weight_g`, `strength_kn`, `max_load_kg` DOUBLE PRECISION
- `manual_url`, `product_url` TEXT
- `catalog_key` TEXT, the public catalog entry the type was copied from
- UNIQUE `(name, organization_id)`

The public catalog itself is not in the database. It is compiled into the
binary from `catalog/data/*.json` and served by `GET /catalog`. Picking an
entry copies its data into a `material_type` row, which the organization may
then change.

### `material`
A piece of gear.

- `id` SERIAL PRIMARY KEY
- `uuid` TEXT NOT NULL, the tag ID read from NFC, QR code or Data Matrix
- `alt_name` TEXT
- `material_type_id` → `material_type(id)`
- `created_at` TIMESTAMPTZ
- `active` BOOLEAN, FALSE once discarded or deactivated
- `info` TEXT
- `production_date` VARCHAR(7), `YYYY-MM`
- UNIQUE `(uuid, organization_id)`

### `checks`
An inspection of a piece of gear.

- `id` SERIAL PRIMARY KEY
- `id_material` → `material(id)`
- `date` TIMESTAMPTZ
- `result` TEXT: `Passed` or `Discarded`
- `checked_by` → `users(id)` ON DELETE SET NULL, the inspector. NULL for
  imported inspections and those from before there were users.

### `material_groups` and `material_group_members`
Gear that belongs together, e.g. the carabiners of one lanyard. A group needs
at least two members; the API deletes a group that falls below that.

- `material_groups`: `id`, `name`, `created_at`
- `material_group_members`: `id`, `material_id` → `material(id)` ON DELETE
  CASCADE, `group_id` → `material_groups(id)` ON DELETE CASCADE, `joined_at`,
  UNIQUE `(material_id, group_id, organization_id)`

## Upgrading from older versions

Organizations used to be called "mandates". On startup the `mandates` table
and all `mandate_id` columns are renamed, and the first user (from
`ADMIN_EMAIL` and `ADMIN_PASS`) becomes owner of every existing organization.
