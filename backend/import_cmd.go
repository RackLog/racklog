package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"

	"github.com/RackLog/racklog/backend/database"
	"github.com/RackLog/racklog/backend/legacyimport"
)

// importCommand is the first argument that starts an import instead of the server.
const importCommand = "import-rfidmanager"

// runLegacyImport imports a dump of RFIDmanager, the predecessor of RackLog:
//
//	racklog import-rfidmanager [-owner EMAIL] [-dry-run] DUMP.sql.gz
//
// DUMP may be "-" to read from standard input.
func runLegacyImport(dbDriver, dbSource string, args []string) error {
	flags := flag.NewFlagSet(importCommand, flag.ContinueOnError)
	var opts legacyimport.Options
	flags.StringVar(&opts.OwnerEmail, "owner", "", "email address of the user who becomes owner of the imported organizations")
	flags.BoolVar(&opts.DryRun, "dry-run", false, "check the dump and report what would be imported, without keeping it")
	flags.BoolVar(&opts.AllowDuplicateNames, "allow-duplicate-names", false, "import even if an organization of the same name exists already")
	flags.Usage = func() {
		fmt.Fprintf(flags.Output(), "usage: racklog %s [flags] DUMP.sql[.gz]\n\nDUMP is a plain pg_dump of an RFIDmanager database, \"-\" for standard input.\n\n", importCommand)
		flags.PrintDefaults()
	}
	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return nil
		}
		return err
	}
	if flags.NArg() != 1 {
		flags.Usage()
		return errors.New("name exactly one dump file")
	}
	if dbDriver != "postgres" {
		return errors.New("the import needs PostgreSQL: set DB_DRIVER=postgres and DB_SOURCE")
	}

	var input io.Reader = os.Stdin
	if path := flags.Arg(0); path != "-" {
		file, err := os.Open(path)
		if err != nil {
			return err
		}
		defer file.Close()
		input = file
	}
	dump, err := legacyimport.ReadDump(input)
	if err != nil {
		return err
	}

	db, err := database.InitDB(dbDriver, dbSource)
	if err != nil {
		return err
	}
	defer db.Close()
	if err := database.Migrate(db); err != nil {
		return err
	}

	result, err := legacyimport.Run(context.Background(), db, dump, opts)
	if err != nil {
		return fmt.Errorf("nothing was imported: %w", err)
	}

	for _, warning := range result.Warnings {
		fmt.Println("warning:", warning)
	}
	for _, org := range result.Organizations {
		fmt.Printf("%s (organization %d): %d material types, %d materials, %d checks, %d groups with %d members\n",
			org.Name, org.ID, org.Types, org.Materials, org.Checks, org.Groups, org.GroupMember)
	}
	if opts.DryRun {
		fmt.Println("Dry run: nothing was kept.")
	} else {
		fmt.Println("Import finished.")
		if opts.OwnerEmail == "" {
			fmt.Println("The first user, created on the next start of the server, becomes owner of these organizations.")
		}
	}
	return nil
}
