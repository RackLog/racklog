# Database Schema Reference

The application persists its data in a SQLite/PostgreSQL compatible layout. The tables below match the structure shown in the reference schema.

## Table: `material_type`
- `id` INTEGER PRIMARY KEY AUTOINCREMENT
- `name` TEXT NOT NULL
- `check_interval_days` INTEGER
- `mandate_id` INTEGER
- Foreign key: `mandate_id` → `mandates(id)`
- UNIQUE constraint: `(name, mandate_id)`

## Table: `material`
- `id` INTEGER PRIMARY KEY AUTOINCREMENT
- `uuid` TEXT NOT NULL
- `alt_name` TEXT
- `material_type_id` INTEGER
- `created_at` TIMESTAMP
- `active` BOOLEAN
- `info` TEXT
- `production_date` VARCHAR(7)
- `mandate_id` INTEGER
- Foreign key: `material_type_id` → `material_type(id)`
- Foreign key: `mandate_id` → `mandates(id)`
- UNIQUE constraint: `(uuid, mandate_id)`

## Table: `material_groups`
- `id` INTEGER PRIMARY KEY AUTOINCREMENT
- `name` TEXT NOT NULL
- `created_at` TIMESTAMP DEFAULT NOW()
- `mandate_id` INTEGER
- Foreign key: `mandate_id` → `mandates(id)`

## Table: `material_group_members`
- `id` INTEGER PRIMARY KEY AUTOINCREMENT
- `material_id` INTEGER NOT NULL
- `group_id` INTEGER NOT NULL
- `joined_at` TIMESTAMP DEFAULT NOW()
- `mandate_id` INTEGER
- Foreign key: `material_id` → `material(id)` ON DELETE CASCADE
- Foreign key: `group_id` → `material_groups(id)` ON DELETE CASCADE
- Foreign key: `mandate_id` → `mandates(id)`
- UNIQUE constraint: `(material_id, group_id, mandate_id)` - materials can be in multiple groups

## Table: `checks`
- `id` INTEGER PRIMARY KEY AUTOINCREMENT
- `date` TIMESTAMP
- `result` TEXT
- `id_material` INTEGER
- `mandate_id` INTEGER
- Foreign key: `id_material` → `material(id)`
- Foreign key: `mandate_id` → `mandates(id)`

## Table: `mandates`
- `id` INTEGER PRIMARY KEY AUTOINCREMENT
- `name` TEXT NOT NULL UNIQUE
- `is_default` BOOLEAN NOT NULL DEFAULT FALSE

## Table: `sqlite_sequence`
Internal SQLite bookkeeping table that tracks the last `AUTOINCREMENT` value for each user table.

Keep this document close to the database layer so future changes can stay aligned with the actual schema.
