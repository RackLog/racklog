package database

import (
	"database/sql"
	"fmt"

	_ "github.com/lib/pq" // PostgreSQL driver
	_ "github.com/mattn/go-sqlite3"
)

func InitDB(driverName, dataSourceName string) (*sql.DB, error) {
	db, err := sql.Open(driverName, dataSourceName)
	if err != nil {
		return nil, err
	}

	return db, nil
}

// Migrate applies database migrations
func Migrate(db *sql.DB) error {
	fmt.Println("Applying migrations...")

	migrations := []string{
		// Earlier versions called organizations "mandates". Rename the table
		// and its foreign key columns once, before anything else runs.
		`DO $$
		DECLARE
			t TEXT;
		BEGIN
			IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'mandates') AND
			   NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'organizations') THEN
				ALTER TABLE mandates RENAME TO organizations;
			END IF;

			FOREACH t IN ARRAY ARRAY['material_type', 'material', 'checks', 'material_links', 'material_groups', 'material_group_members']
			LOOP
				IF EXISTS (SELECT 1 FROM information_schema.columns
					WHERE table_name = t AND column_name = 'mandate_id') THEN
					EXECUTE format('ALTER TABLE %I RENAME COLUMN mandate_id TO organization_id', t);
				END IF;
			END LOOP;
		END $$;`,

		// Organizations: a club, gym or company. All gear belongs to one.
		`CREATE TABLE IF NOT EXISTS organizations (
			id SERIAL PRIMARY KEY,
			name TEXT NOT NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		);`,

		// Bring a renamed "mandates" table up to date: names no longer have to
		// be unique across the installation, and there is no global default.
		`ALTER TABLE organizations DROP CONSTRAINT IF EXISTS mandates_name_key;`,
		`ALTER TABLE organizations DROP COLUMN IF EXISTS is_default;`,
		`ALTER TABLE organizations ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();`,

		// Create material_type table
		`CREATE TABLE IF NOT EXISTS material_type (
			id SERIAL PRIMARY KEY,
			name TEXT NOT NULL,
			check_interval_days INTEGER,
			organization_id INTEGER REFERENCES organizations(id),
			UNIQUE(name, organization_id)
		);`,

		// Create material table
		`CREATE TABLE IF NOT EXISTS material (
			id SERIAL PRIMARY KEY,
			uuid UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE,
			tag_id TEXT,
			alt_name TEXT,
			material_type_id INTEGER,
			created_at TIMESTAMPTZ NOT NULL,
			active BOOLEAN NOT NULL DEFAULT TRUE,
			info TEXT,
			production_date VARCHAR(7),
			organization_id INTEGER REFERENCES organizations(id),
			FOREIGN KEY (material_type_id) REFERENCES material_type(id),
			UNIQUE(tag_id, organization_id)
		);`,

		// Earlier versions kept the tag ID in "uuid". Move it to "tag_id",
		// which may be empty and may change, and give every piece of gear a
		// generated UUID that never changes.
		`DO $$
		BEGIN
			IF NOT EXISTS (SELECT 1 FROM information_schema.columns
				WHERE table_name = 'material' AND column_name = 'tag_id') THEN
				ALTER TABLE material RENAME COLUMN uuid TO tag_id;
				ALTER TABLE material ALTER COLUMN tag_id DROP NOT NULL;
				UPDATE material SET tag_id = NULL WHERE TRIM(tag_id) = '';
				IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'material_uuid_organization_id_key') THEN
					ALTER TABLE material RENAME CONSTRAINT material_uuid_organization_id_key TO material_tag_id_organization_id_key;
				END IF;
				ALTER TABLE material ADD COLUMN uuid UUID NOT NULL DEFAULT gen_random_uuid() UNIQUE;
			END IF;
		END $$;`,

		// Add info column if it doesn't exist
		`DO $$ 
		BEGIN
			IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
				WHERE table_name='material' AND column_name='info') THEN
				ALTER TABLE material ADD COLUMN info TEXT;
			END IF;
		END $$;`,

		// Add production_date column if it doesn't exist
		`DO $$ 
		BEGIN
			IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
				WHERE table_name='material' AND column_name='production_date') THEN
				ALTER TABLE material ADD COLUMN production_date VARCHAR(7);
			END IF;
		END $$;`,

		// Add check_interval_days column if it doesn't exist
		`DO $$ 
		BEGIN
			IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
				WHERE table_name='material_type' AND column_name='check_interval_days') THEN
				ALTER TABLE material_type ADD COLUMN check_interval_days INTEGER;
			END IF;
		END $$;`,

		// Product data of a material type, usually copied from the catalog.
		`ALTER TABLE material_type
			ADD COLUMN IF NOT EXISTS manufacturer TEXT NOT NULL DEFAULT '',
			ADD COLUMN IF NOT EXISTS model TEXT NOT NULL DEFAULT '',
			ADD COLUMN IF NOT EXISTS part_number TEXT NOT NULL DEFAULT '',
			ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT '',
			ADD COLUMN IF NOT EXISTS standards TEXT NOT NULL DEFAULT '',
			ADD COLUMN IF NOT EXISTS material TEXT NOT NULL DEFAULT '',
			ADD COLUMN IF NOT EXISTS lifespan_years INTEGER,
			ADD COLUMN IF NOT EXISTS weight_g DOUBLE PRECISION,
			ADD COLUMN IF NOT EXISTS strength_kn DOUBLE PRECISION,
			ADD COLUMN IF NOT EXISTS max_load_kg DOUBLE PRECISION,
			ADD COLUMN IF NOT EXISTS manual_url TEXT NOT NULL DEFAULT '',
			ADD COLUMN IF NOT EXISTS product_url TEXT NOT NULL DEFAULT '',
			ADD COLUMN IF NOT EXISTS catalog_key TEXT NOT NULL DEFAULT '';`,

		// Create checks table
		`CREATE TABLE IF NOT EXISTS checks (
			id SERIAL PRIMARY KEY,
			id_material INTEGER NOT NULL,
			date TIMESTAMPTZ NOT NULL,
			result TEXT NOT NULL,
			organization_id INTEGER REFERENCES organizations(id),
			FOREIGN KEY (id_material) REFERENCES material(id)
		);`,

		// Create material_links table
		`CREATE TABLE IF NOT EXISTS material_links (
			id SERIAL PRIMARY KEY,
			material_id_1 INTEGER NOT NULL,
			material_id_2 INTEGER NOT NULL,
			link_type TEXT NOT NULL DEFAULT 'group',
			group_name TEXT,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			organization_id INTEGER REFERENCES organizations(id),
			FOREIGN KEY (material_id_1) REFERENCES material(id) ON DELETE CASCADE,
			FOREIGN KEY (material_id_2) REFERENCES material(id) ON DELETE CASCADE,
			UNIQUE(material_id_1, material_id_2, organization_id),
			CHECK (material_id_1 != material_id_2),
			CHECK (material_id_1 < material_id_2)
		);`,

		// Reset sequences
		`SELECT setval('checks_id_seq', COALESCE((SELECT MAX(id) FROM checks), 1), true);`,
		`SELECT setval('material_id_seq', COALESCE((SELECT MAX(id) FROM material), 1), true);`,
		`SELECT setval('material_type_id_seq', COALESCE((SELECT MAX(id) FROM material_type), 1), true);`,
		`SELECT setval('material_links_id_seq', COALESCE((SELECT MAX(id) FROM material_links), 1), true);`,

		// Migration to new group-based system
		// Step 1: Create new tables
		`CREATE TABLE IF NOT EXISTS material_groups (
			id SERIAL PRIMARY KEY,
			name TEXT NOT NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			organization_id INTEGER REFERENCES organizations(id)
		);`,

		`CREATE TABLE IF NOT EXISTS material_group_members (
			id SERIAL PRIMARY KEY,
			material_id INTEGER NOT NULL REFERENCES material(id) ON DELETE CASCADE,
			group_id INTEGER NOT NULL REFERENCES material_groups(id) ON DELETE CASCADE,
			joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			organization_id INTEGER REFERENCES organizations(id),
			UNIQUE(material_id, group_id, organization_id)
		);`,

		// Step 2: Migrate data from old material_links to new group system
		`DO $$
		DECLARE
			link_record RECORD;
			group_id_val INTEGER;
			group_counter INTEGER := 1;
			current_group_name TEXT;
			current_organization_id INTEGER;
		BEGIN
			-- Only migrate if old table exists and new tables are empty
			IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'material_links') AND
			   NOT EXISTS (SELECT 1 FROM material_groups LIMIT 1) THEN

				-- First, handle named groups
				FOR link_record IN
					SELECT DISTINCT group_name, organization_id
					FROM material_links
					WHERE group_name IS NOT NULL
				LOOP
					-- Insert group
					INSERT INTO material_groups (name, organization_id, created_at)
					VALUES (link_record.group_name, link_record.organization_id, NOW())
					RETURNING id INTO group_id_val;

					-- Insert group members for this named group
					INSERT INTO material_group_members (material_id, group_id, organization_id, joined_at)
					SELECT DISTINCT ml.material_id_1, group_id_val, ml.organization_id, ml.created_at
					FROM material_links ml
					WHERE ml.group_name = link_record.group_name AND ml.organization_id = link_record.organization_id
					UNION
					SELECT DISTINCT ml.material_id_2, group_id_val, ml.organization_id, ml.created_at
					FROM material_links ml
					WHERE ml.group_name = link_record.group_name AND ml.organization_id = link_record.organization_id;
				END LOOP;

				-- Then handle unnamed groups (group_name IS NULL)
				FOR current_organization_id IN
					SELECT DISTINCT organization_id FROM material_links WHERE group_name IS NULL
				LOOP
					FOR link_record IN
						SELECT * FROM material_links
						WHERE organization_id = current_organization_id AND group_name IS NULL
						ORDER BY created_at
					LOOP
						-- Check if this link's materials are already in a group
						IF NOT EXISTS (
							SELECT 1 FROM material_group_members mgm
							WHERE mgm.organization_id = current_organization_id
							AND (mgm.material_id = link_record.material_id_1 OR mgm.material_id = link_record.material_id_2)
						) THEN
							-- Create new unnamed group
							current_group_name := 'Unnamed Group ' || group_counter;
							group_counter := group_counter + 1;

							INSERT INTO material_groups (name, organization_id, created_at)
							VALUES (current_group_name, current_organization_id, NOW())
							RETURNING id INTO group_id_val;

							-- Insert all materials from this unnamed group
							INSERT INTO material_group_members (material_id, group_id, organization_id, joined_at)
							SELECT DISTINCT ml.material_id_1, group_id_val, ml.organization_id, ml.created_at
							FROM material_links ml
							WHERE ml.organization_id = current_organization_id AND ml.group_name IS NULL
							AND (ml.material_id_1 = link_record.material_id_1 OR ml.material_id_1 = link_record.material_id_2
								 OR ml.material_id_2 = link_record.material_id_1 OR ml.material_id_2 = link_record.material_id_2)
							UNION
							SELECT DISTINCT ml.material_id_2, group_id_val, ml.organization_id, ml.created_at
							FROM material_links ml
							WHERE ml.organization_id = current_organization_id AND ml.group_name IS NULL
							AND (ml.material_id_1 = link_record.material_id_1 OR ml.material_id_1 = link_record.material_id_2
								 OR ml.material_id_2 = link_record.material_id_1 OR ml.material_id_2 = link_record.material_id_2);
						END IF;
					END LOOP;
				END LOOP;
			END IF;
		END $$;`,

		// Step 3: Drop old table (only if migration completed successfully)
		`DO $$
		BEGIN
			-- Only drop if new tables have data and old table exists
			IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'material_links') AND
			   EXISTS (SELECT 1 FROM material_groups LIMIT 1) THEN
				DROP TABLE material_links;
			END IF;
		END $$;`,

		// Step 4: Reset sequences for new tables
		`SELECT setval('material_groups_id_seq', COALESCE((SELECT MAX(id) FROM material_groups), 1), true);`,
		`SELECT setval('material_group_members_id_seq', COALESCE((SELECT MAX(id) FROM material_group_members), 1), true);`,

		// Users are people. They exist independently of organizations.
		`CREATE TABLE IF NOT EXISTS users (
			id SERIAL PRIMARY KEY,
			email TEXT NOT NULL UNIQUE,
			name TEXT NOT NULL,
			password_hash TEXT NOT NULL,
			is_instance_admin BOOLEAN NOT NULL DEFAULT FALSE,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		);`,

		// A membership gives a user a role in an organization.
		`CREATE TABLE IF NOT EXISTS memberships (
			user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
			role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'inspector', 'viewer')),
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			PRIMARY KEY (user_id, organization_id)
		);`,

		// Logins. Only a hash of the refresh token is stored.
		`CREATE TABLE IF NOT EXISTS sessions (
			token_hash TEXT PRIMARY KEY,
			user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			expires_at TIMESTAMPTZ NOT NULL
		);`,

		// Invitation links into an organization. Only a hash of the token is stored.
		`CREATE TABLE IF NOT EXISTS invitations (
			id SERIAL PRIMARY KEY,
			token_hash TEXT NOT NULL UNIQUE,
			organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
			role TEXT NOT NULL CHECK (role IN ('admin', 'inspector', 'viewer')),
			email TEXT NOT NULL DEFAULT '',
			created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			expires_at TIMESTAMPTZ NOT NULL,
			accepted_at TIMESTAMPTZ
		);`,

		// Who carried out an inspection. Empty for inspections from before
		// there were users, and for imported ones.
		`ALTER TABLE checks ADD COLUMN IF NOT EXISTS checked_by INTEGER REFERENCES users(id) ON DELETE SET NULL;`,

		// A "#rrggbb" seed color the web app themes itself with for this
		// organization. Empty for the default theme.
		`ALTER TABLE organizations ADD COLUMN IF NOT EXISTS color TEXT NOT NULL DEFAULT '';`,

		// An ID the client picks for an inspection it recorded without a
		// connection. Sending the same inspection again finds the first copy
		// instead of adding a second one.
		`ALTER TABLE checks ADD COLUMN IF NOT EXISTS client_id UUID;`,
		`CREATE UNIQUE INDEX IF NOT EXISTS checks_client_id_key ON checks (organization_id, client_id) WHERE client_id IS NOT NULL;`,

		// Every scan looks gear up by its tag without regard to case, which
		// the unique index on (tag_id, organization_id) cannot answer.
		`CREATE INDEX IF NOT EXISTS material_tag_lookup_idx ON material (organization_id, LOWER(tag_id));`,
		// The history of a piece of gear and its latest inspection. Without
		// it both read the inspections of every organization, a table that
		// grows with each scan.
		`CREATE INDEX IF NOT EXISTS checks_material_date_idx ON checks (id_material, date DESC);`,

		// What the inspector wrote down about an inspection, and whether it
		// documents a repair. A repair is a passed inspection that brings
		// the gear back into use.
		`ALTER TABLE checks ADD COLUMN IF NOT EXISTS note TEXT NOT NULL DEFAULT '';`,
		`ALTER TABLE checks ADD COLUMN IF NOT EXISTS repair BOOLEAN NOT NULL DEFAULT FALSE;`,

		// Collections split the gear of an organization into areas, e.g. a
		// high ropes course and tree care. A piece of gear is in at most one;
		// deleting a collection leaves its gear without one.
		`CREATE TABLE IF NOT EXISTS collections (
			id SERIAL PRIMARY KEY,
			organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
			name TEXT NOT NULL,
			color TEXT NOT NULL DEFAULT '',
			position INTEGER NOT NULL DEFAULT 0,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			UNIQUE (organization_id, name)
		);`,
		`ALTER TABLE material ADD COLUMN IF NOT EXISTS collection_id INTEGER REFERENCES collections(id) ON DELETE SET NULL;`,
		`CREATE INDEX IF NOT EXISTS material_collection_idx ON material (organization_id, collection_id);`,

		// A photo of an inspection, e.g. of the damage that led to a discard
		// or of a replaced part. At most one per inspection. Kept in the
		// database so that the backup, which only dumps the database, has it.
		`CREATE TABLE IF NOT EXISTS check_photos (
			id SERIAL PRIMARY KEY,
			check_id INTEGER NOT NULL UNIQUE REFERENCES checks(id) ON DELETE CASCADE,
			organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
			content_type TEXT NOT NULL,
			size_bytes INTEGER NOT NULL,
			data BYTEA NOT NULL,
			created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		);`,

		// Instance-wide rights of a user, apart from the full instance admin:
		// managing users without the settings, and creating organizations.
		`ALTER TABLE users
			ADD COLUMN IF NOT EXISTS is_user_manager BOOLEAN NOT NULL DEFAULT FALSE,
			ADD COLUMN IF NOT EXISTS can_create_organizations BOOLEAN NOT NULL DEFAULT FALSE,
			ADD COLUMN IF NOT EXISTS max_organizations INTEGER,
			ADD COLUMN IF NOT EXISTS disabled_at TIMESTAMPTZ,
			ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ;`,
		// Until now the instance admin flag was what allowed creating
		// organizations. Keep that for the admins there already are.
		`UPDATE users SET can_create_organizations = TRUE WHERE is_instance_admin AND NOT can_create_organizations;`,

		// Settings of the installation that can change at runtime. Exactly
		// one row, id 1. Handlers create it with the defaults from the
		// environment when it is missing.
		`CREATE TABLE IF NOT EXISTS instance_settings (
			id INTEGER PRIMARY KEY CHECK (id = 1),
			registration_open BOOLEAN NOT NULL DEFAULT FALSE,
			organization_creation TEXT NOT NULL DEFAULT 'permitted'
				CHECK (organization_creation IN ('everyone', 'permitted', 'admins')),
			default_can_create_organizations BOOLEAN NOT NULL DEFAULT FALSE,
			default_max_organizations INTEGER,
			notice TEXT NOT NULL DEFAULT '',
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		);`,
		// The legal notice (Impressum) of whoever runs the installation,
		// shown to everyone, also without signing in. Empty for none.
		`ALTER TABLE instance_settings ADD COLUMN IF NOT EXISTS imprint TEXT NOT NULL DEFAULT '';`,

		// A link that lets exactly one person register on the installation,
		// without joining an organization. Only a hash of the token is stored.
		`CREATE TABLE IF NOT EXISTS instance_invitations (
			id SERIAL PRIMARY KEY,
			token_hash TEXT NOT NULL UNIQUE,
			can_create_organizations BOOLEAN NOT NULL DEFAULT FALSE,
			email TEXT NOT NULL DEFAULT '',
			note TEXT NOT NULL DEFAULT '',
			created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			expires_at TIMESTAMPTZ NOT NULL,
			redeemed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
			redeemed_at TIMESTAMPTZ,
			revoked_at TIMESTAMPTZ
		);`,

		// A one-time link an admin creates for a user who forgot their
		// password. Only a hash of the token is stored.
		`CREATE TABLE IF NOT EXISTS password_resets (
			id SERIAL PRIMARY KEY,
			token_hash TEXT NOT NULL UNIQUE,
			user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
			created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			expires_at TIMESTAMPTZ NOT NULL,
			used_at TIMESTAMPTZ
		);`,

		// What instance admins did, for the log in the admin area. Names are
		// copied, so the log still reads when the user or organization is gone.
		`CREATE TABLE IF NOT EXISTS admin_events (
			id SERIAL PRIMARY KEY,
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
			actor_name TEXT NOT NULL DEFAULT '',
			action TEXT NOT NULL,
			target_user_id INTEGER,
			target_organization_id INTEGER,
			target_name TEXT NOT NULL DEFAULT '',
			details JSONB NOT NULL DEFAULT '{}'
		);`,
		`CREATE INDEX IF NOT EXISTS admin_events_created_idx ON admin_events (created_at DESC);`,

		// Spare parts of a material type, e.g. the parts of a SMART BELAY
		// that can be replaced. Names are unique per type, case ignored;
		// the API checks that, so that parts can swap names in one save.
		`CREATE TABLE IF NOT EXISTS material_type_parts (
			id SERIAL PRIMARY KEY,
			organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
			material_type_id INTEGER NOT NULL REFERENCES material_type(id) ON DELETE CASCADE,
			name TEXT NOT NULL,
			position INTEGER NOT NULL DEFAULT 0
		);`,
		`CREATE INDEX IF NOT EXISTS material_type_parts_type_idx ON material_type_parts (material_type_id);`,
		// The parts replaced in a repair. The name is copied, so the history
		// still reads after the part was renamed or removed from its type.
		`CREATE TABLE IF NOT EXISTS check_parts (
			check_id INTEGER NOT NULL REFERENCES checks(id) ON DELETE CASCADE,
			organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
			part_id INTEGER REFERENCES material_type_parts(id) ON DELETE SET NULL,
			part_name TEXT NOT NULL,
			position INTEGER NOT NULL DEFAULT 0,
			PRIMARY KEY (check_id, part_name)
		);`,
		`CREATE INDEX IF NOT EXISTS check_parts_part_idx ON check_parts (part_id);`,

		// A sign-off: someone confirms a set of inspections with name and a
		// drawn signature, often an external inspector without an account
		// who opens a one-time link. Only a hash of the link's token is
		// stored. Unsigned until signed_at is set; the signer fields are
		// empty until then. signer_user_id is set when a member signed with
		// their account.
		`CREATE TABLE IF NOT EXISTS sign_offs (
			id SERIAL PRIMARY KEY,
			organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
			token_hash TEXT NOT NULL UNIQUE,
			title TEXT NOT NULL,
			start_date DATE NOT NULL,
			end_date DATE NOT NULL,
			type_names TEXT[] NOT NULL DEFAULT '{}',
			collection_names TEXT[] NOT NULL DEFAULT '{}',
			created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
			created_by_name TEXT NOT NULL DEFAULT '',
			created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			expires_at TIMESTAMPTZ NOT NULL,
			signed_at TIMESTAMPTZ,
			signer_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
			signer_name TEXT NOT NULL DEFAULT '',
			signer_qualification TEXT NOT NULL DEFAULT '',
			signer_company TEXT NOT NULL DEFAULT '',
			signer_place TEXT NOT NULL DEFAULT '',
			signature JSONB
		);`,
		`CREATE INDEX IF NOT EXISTS sign_offs_org_idx ON sign_offs (organization_id, created_at DESC);`,
		// Whether a member signed with their account. Kept apart from
		// signer_user_id, which becomes NULL when that account is deleted.
		`ALTER TABLE sign_offs ADD COLUMN IF NOT EXISTS signed_by_member BOOLEAN NOT NULL DEFAULT FALSE;`,
		// What a sign-off covers, copied when it is prepared, so that it still
		// reads after the gear or the inspection was deleted.
		`CREATE TABLE IF NOT EXISTS sign_off_items (
			id SERIAL PRIMARY KEY,
			sign_off_id INTEGER NOT NULL REFERENCES sign_offs(id) ON DELETE CASCADE,
			organization_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
			check_id INTEGER REFERENCES checks(id) ON DELETE SET NULL,
			material_id INTEGER REFERENCES material(id) ON DELETE SET NULL,
			tag_id TEXT NOT NULL DEFAULT '',
			alt_name TEXT NOT NULL DEFAULT '',
			material_type TEXT NOT NULL DEFAULT '',
			check_date TIMESTAMPTZ NOT NULL,
			result TEXT NOT NULL,
			repair BOOLEAN NOT NULL DEFAULT FALSE,
			checked_by_name TEXT NOT NULL DEFAULT '',
			position INTEGER NOT NULL DEFAULT 0
		);`,
		`CREATE INDEX IF NOT EXISTS sign_off_items_sign_off_idx ON sign_off_items (sign_off_id);`,
		`CREATE INDEX IF NOT EXISTS sign_off_items_check_idx ON sign_off_items (check_id);`,

		// The manufacturer's serial number of a piece of gear, next to its tag.
		// Not unique: other makers may use the same numbers. A scan that
		// matches no tag finds the one piece with this serial number.
		`ALTER TABLE material ADD COLUMN IF NOT EXISTS serial_number TEXT NOT NULL DEFAULT '';`,
		`CREATE INDEX IF NOT EXISTS material_serial_lookup_idx ON material (organization_id, LOWER(serial_number)) WHERE serial_number <> '';`,

		// The logo an organization prints in the header of its PDF reports,
		// as a PNG of 8 bits per channel, which the PDF library can read. Kept
		// in the database so that the backup, which only dumps the database,
		// has it.
		`CREATE TABLE IF NOT EXISTS organization_logos (
			organization_id INTEGER PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
			data BYTEA NOT NULL,
			width INTEGER NOT NULL,
			height INTEGER NOT NULL,
			updated_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
			updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		);`,

		// Lifespans of spare parts, and lifespans counted from the first use.
		// A type's lifespan counts from the production month of the gear, or
		// from its first use. A part's lifespan counts from the production
		// month of the part, as recorded with the repair that put it in;
		// empty when it was not recorded.
		`ALTER TABLE material_type ADD COLUMN IF NOT EXISTS lifespan_from TEXT NOT NULL DEFAULT 'production'
			CHECK (lifespan_from IN ('production', 'first_use'));`,
		`ALTER TABLE material_type_parts ADD COLUMN IF NOT EXISTS lifespan_years INTEGER;`,
		`ALTER TABLE check_parts ADD COLUMN IF NOT EXISTS production_date TEXT NOT NULL DEFAULT '';`,
		`ALTER TABLE material ADD COLUMN IF NOT EXISTS first_use_date DATE;`,
	}

	// Execute each migration step individually for better error handling
	for i, migration := range migrations {
		if _, err := db.Exec(migration); err != nil {
			return fmt.Errorf("failed to apply migration step %d: %w\nSQL: %s", i+1, err, migration)
		}
		fmt.Printf("Migration step %d/%d completed\n", i+1, len(migrations))
	}

	fmt.Println("All migrations applied successfully.")
	return nil
}
