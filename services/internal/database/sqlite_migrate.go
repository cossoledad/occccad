package database

import (
	"context"
	"database/sql/driver"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"time"
)

func migrateSQLite(ctx context.Context, p *sqliteBackend) error {
	migrations, err := readMigrations("sqlite_migrations")
	if err != nil {
		return err
	}
	// Changing a CHECK constraint requires a table rebuild with foreign
	// keys disabled outside the transaction. Isolate it from ordinary DDL.
	err = applySQLiteMigrations(ctx, p, migrations, false)
	if errors.Is(err, errSQLiteRebuild) {
		if err = applySQLiteMigrations(ctx, p, migrations, true); err != nil {
			return err
		}
		return applySQLiteMigrations(ctx, p, migrations, false)
	}
	return err
}

var errSQLiteRebuild = errors.New("SQLite migration requires table rebuild")

func applySQLiteMigrations(ctx context.Context, p *sqliteBackend, migrations []migration, rebuild bool) error {
	// BEGIN IMMEDIATE serializes migration runners across API/Jobs processes.
	// SQLite rebuilds tables to change CHECK constraints. Keep this connection
	// isolated until the migration has checked the rebuilt table and restored enforcement.
	conn, err := p.db.Conn(ctx)
	if err != nil {
		return err
	}
	defer conn.Close()
	if rebuild {
		if _, err = conn.ExecContext(ctx, "PRAGMA foreign_keys=OFF"); err != nil {
			return err
		}
		defer func() {
			if _, restoreErr := conn.ExecContext(context.Background(), "PRAGMA foreign_keys=ON"); restoreErr != nil {
				_ = conn.Raw(func(any) error { return driver.ErrBadConn })
			}
		}()
	}
	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return sqliteError(err)
	}
	defer tx.Rollback()
	if _, err = tx.ExecContext(ctx, `CREATE TABLE IF NOT EXISTS schema_migrations(version TEXT PRIMARY KEY,applied_at TEXT NOT NULL DEFAULT (now()),checksum TEXT NOT NULL,execution_ms INTEGER NOT NULL)`); err != nil {
		return err
	}
	rows, err := tx.QueryContext(ctx, `SELECT version FROM schema_migrations ORDER BY version`)
	if err != nil {
		return err
	}
	var applied []string
	for rows.Next() {
		var version string
		if err = rows.Scan(&version); err != nil {
			rows.Close()
			return err
		}
		applied = append(applied, version)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return err
	}
	if err = validateAppliedMigrations(migrations, applied); err != nil {
		return err
	}
	for _, migration := range migrations {
		var existing string
		err = tx.QueryRowContext(ctx, `SELECT checksum FROM schema_migrations WHERE version=?`, migration.name).Scan(&existing)
		if err == nil {
			if existing != migration.checksum {
				return fmt.Errorf("SQLite migration %s checksum changed after application", migration.name)
			}
			continue
		}
		if !errors.Is(err, ErrNoRows) {
			return err
		}
		if (migration.name == "0011_drawing.sql") != rebuild {
			if err := tx.Commit(); err != nil {
				return sqliteError(err)
			}
			if rebuild {
				return nil
			}
			return errSQLiteRebuild
		}
		start := time.Now()
		if _, err = tx.ExecContext(ctx, migration.sql); err != nil {
			return fmt.Errorf("apply SQLite migration %s: %w", migration.name, err)
		}
		// The rebuild copies every primary key verbatim and fails on conflicts.
		// Check outgoing references without scanning unrelated artifact history.
		if rebuild {
			rows, err := tx.QueryContext(ctx, "PRAGMA foreign_key_check(documents)")
			if err != nil {
				return err
			}
			broken := rows.Next()
			if err = rows.Close(); err != nil {
				return err
			}
			if err = rows.Err(); err != nil {
				return err
			}
			if broken {
				return errors.New("SQLite migration would leave broken foreign keys")
			}
		}
		if _, err = tx.ExecContext(ctx, `INSERT INTO schema_migrations(version,checksum,execution_ms) VALUES(?,?,?)`, migration.name, migration.checksum, time.Since(start).Milliseconds()); err != nil {
			return err
		}
	}
	return sqliteError(tx.Commit())
}

func (p *sqliteBackend) Migrate(ctx context.Context) error { return migrateSQLite(ctx, p) }
func (*sqliteBackend) ValidateDevelopmentReset() error     { return nil }

// ResetDevelopmentSchema clears the configured dedicated Local Mode database in
// place. Keep foreign_keys off only on this connection, outside the transaction.
func (p *sqliteBackend) ResetDevelopmentSchema(ctx context.Context) (string, error) {
	slog.Warn("clearing development SQLite database", "database_file", p.path)
	conn, err := p.db.Conn(ctx)
	if err != nil {
		return "", err
	}
	defer conn.Close()
	if _, err = conn.ExecContext(ctx, "PRAGMA foreign_keys=OFF"); err != nil {
		return "", err
	}
	defer func() { _, _ = conn.ExecContext(context.Background(), "PRAGMA foreign_keys=ON") }()
	tx, err := conn.BeginTx(ctx, nil)
	if err != nil {
		return "", err
	}
	defer tx.Rollback()
	rows, err := tx.QueryContext(ctx, `SELECT type, name FROM sqlite_schema WHERE type IN ('table','view') AND name NOT GLOB 'sqlite_*' ORDER BY type DESC`)
	if err != nil {
		return "", err
	}
	var statements []string
	for rows.Next() {
		var kind, name string
		if err = rows.Scan(&kind, &name); err != nil {
			rows.Close()
			return "", err
		}
		statements = append(statements, "DROP "+kind+` "`+strings.ReplaceAll(name, `"`, `""`)+`"`)
	}
	err = rows.Err()
	rows.Close()
	if err != nil {
		return "", err
	}
	for _, statement := range statements {
		if _, err = tx.ExecContext(ctx, statement); err != nil {
			return "", err
		}
	}
	if err = tx.Commit(); err != nil {
		return "", err
	}
	return p.path, nil
}
