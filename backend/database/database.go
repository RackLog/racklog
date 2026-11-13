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
		// Create mandates table
		`CREATE TABLE IF NOT EXISTS mandates (
			id SERIAL PRIMARY KEY,
			name TEXT NOT NULL UNIQUE,
			is_default BOOLEAN NOT NULL DEFAULT FALSE
		);`,

		// Add is_default column if it doesn't exist
		`DO $$ 
		BEGIN
			IF NOT EXISTS (SELECT 1 FROM information_schema.columns 
				WHERE table_name='mandates' AND column_name='is_default') THEN
				ALTER TABLE mandates ADD COLUMN is_default BOOLEAN NOT NULL DEFAULT FALSE;
			END IF;
		END $$;`,

		// Create material_type table
		`CREATE TABLE IF NOT EXISTS material_type (
			id SERIAL PRIMARY KEY,
			name TEXT NOT NULL,
			check_interval_days INTEGER,
			mandate_id INTEGER REFERENCES mandates(id),
			UNIQUE(name, mandate_id)
		);`,

		// Create material table
		`CREATE TABLE IF NOT EXISTS material (
			id SERIAL PRIMARY KEY,
			uuid TEXT NOT NULL,
			alt_name TEXT,
			material_type_id INTEGER,
			created_at TIMESTAMPTZ NOT NULL,
			active BOOLEAN NOT NULL DEFAULT TRUE,
			info TEXT,
			production_date VARCHAR(7),
			mandate_id INTEGER REFERENCES mandates(id),
			FOREIGN KEY (material_type_id) REFERENCES material_type(id),
			UNIQUE(uuid, mandate_id)
		);`,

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

		// Create checks table
		`CREATE TABLE IF NOT EXISTS checks (
			id SERIAL PRIMARY KEY,
			id_material INTEGER NOT NULL,
			date TIMESTAMPTZ NOT NULL,
			result TEXT NOT NULL,
			mandate_id INTEGER REFERENCES mandates(id),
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
			mandate_id INTEGER REFERENCES mandates(id),
			FOREIGN KEY (material_id_1) REFERENCES material(id) ON DELETE CASCADE,
			FOREIGN KEY (material_id_2) REFERENCES material(id) ON DELETE CASCADE,
			UNIQUE(material_id_1, material_id_2, mandate_id),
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
			mandate_id INTEGER REFERENCES mandates(id)
		);`,

		`CREATE TABLE IF NOT EXISTS material_group_members (
			id SERIAL PRIMARY KEY,
			material_id INTEGER NOT NULL REFERENCES material(id) ON DELETE CASCADE,
			group_id INTEGER NOT NULL REFERENCES material_groups(id) ON DELETE CASCADE,
			joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
			mandate_id INTEGER REFERENCES mandates(id),
			UNIQUE(material_id, group_id, mandate_id)
		);`,

		// Step 2: Migrate data from old material_links to new group system
		`DO $$
		DECLARE
			link_record RECORD;
			group_id_val INTEGER;
			group_counter INTEGER := 1;
			current_group_name TEXT;
			current_mandate_id INTEGER;
		BEGIN
			-- Only migrate if old table exists and new tables are empty
			IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'material_links') AND
			   NOT EXISTS (SELECT 1 FROM material_groups LIMIT 1) THEN

				-- First, handle named groups
				FOR link_record IN
					SELECT DISTINCT group_name, mandate_id
					FROM material_links
					WHERE group_name IS NOT NULL
				LOOP
					-- Insert group
					INSERT INTO material_groups (name, mandate_id, created_at)
					VALUES (link_record.group_name, link_record.mandate_id, NOW())
					RETURNING id INTO group_id_val;

					-- Insert group members for this named group
					INSERT INTO material_group_members (material_id, group_id, mandate_id, joined_at)
					SELECT DISTINCT ml.material_id_1, group_id_val, ml.mandate_id, ml.created_at
					FROM material_links ml
					WHERE ml.group_name = link_record.group_name AND ml.mandate_id = link_record.mandate_id
					UNION
					SELECT DISTINCT ml.material_id_2, group_id_val, ml.mandate_id, ml.created_at
					FROM material_links ml
					WHERE ml.group_name = link_record.group_name AND ml.mandate_id = link_record.mandate_id;
				END LOOP;

				-- Then handle unnamed groups (group_name IS NULL)
				FOR current_mandate_id IN
					SELECT DISTINCT mandate_id FROM material_links WHERE group_name IS NULL
				LOOP
					FOR link_record IN
						SELECT * FROM material_links
						WHERE mandate_id = current_mandate_id AND group_name IS NULL
						ORDER BY created_at
					LOOP
						-- Check if this link's materials are already in a group
						IF NOT EXISTS (
							SELECT 1 FROM material_group_members mgm
							WHERE mgm.mandate_id = current_mandate_id
							AND (mgm.material_id = link_record.material_id_1 OR mgm.material_id = link_record.material_id_2)
						) THEN
							-- Create new unnamed group
							current_group_name := 'Unnamed Group ' || group_counter;
							group_counter := group_counter + 1;

							INSERT INTO material_groups (name, mandate_id, created_at)
							VALUES (current_group_name, current_mandate_id, NOW())
							RETURNING id INTO group_id_val;

							-- Insert all materials from this unnamed group
							INSERT INTO material_group_members (material_id, group_id, mandate_id, joined_at)
							SELECT DISTINCT ml.material_id_1, group_id_val, ml.mandate_id, ml.created_at
							FROM material_links ml
							WHERE ml.mandate_id = current_mandate_id AND ml.group_name IS NULL
							AND (ml.material_id_1 = link_record.material_id_1 OR ml.material_id_1 = link_record.material_id_2
								 OR ml.material_id_2 = link_record.material_id_1 OR ml.material_id_2 = link_record.material_id_2)
							UNION
							SELECT DISTINCT ml.material_id_2, group_id_val, ml.mandate_id, ml.created_at
							FROM material_links ml
							WHERE ml.mandate_id = current_mandate_id AND ml.group_name IS NULL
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
