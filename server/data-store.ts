import { AsyncLocalStorage } from 'node:async_hooks'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { SQLInputValue, SQLOutputValue } from 'node:sqlite'
import { createClient } from '@libsql/client/http'
import type { Client, InValue, ResultSet, Transaction } from '@libsql/client/http'

type Connection = DatabaseSync | Client
type Executor = DatabaseSync | Client | Transaction
type Row = Record<string, SQLOutputValue>
type Changes = { changes: number | bigint; lastInsertRowid: number | bigint }
type Scope = { executor: DatabaseSync | Transaction; active: boolean }

const scopes = new AsyncLocalStorage<Scope>()
const migrationsDir = resolve('server', 'migrations')
const createMigrations = 'CREATE TABLE IF NOT EXISTS migrations (name TEXT PRIMARY KEY) STRICT;'
let connection: Connection | undefined
let readiness: Promise<Connection> | undefined
let localQueue: Promise<void> = Promise.resolve()

function getConnection(): Connection {
  if (connection) return connection
  const url = process.env.TURSO_DATABASE_URL?.trim()
  const authToken = process.env.TURSO_AUTH_TOKEN?.trim()
  if (url || authToken || process.env.VERCEL === '1') {
    if (!url || !authToken) throw new Error('Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN to use the hosted database.')
    const parsed = URL.parse(url)
    if (!parsed || !['libsql:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password || parsed.search || parsed.hash) {
      throw new Error('TURSO_DATABASE_URL must be an HTTPS or libsql database URL.')
    }
    connection = createClient({ url, authToken })
    return connection
  }
  const storage = resolve(process.env.STORAGE_DIR || 'data')
  mkdirSync(storage, { recursive: true })
  const local = new DatabaseSync(join(storage, 'margin.sqlite'), { enableForeignKeyConstraints: true, timeout: 5000 })
  local.exec('PRAGMA journal_mode = WAL;')
  connection = local
  return connection
}

function migrationNames() {
  return readdirSync(migrationsDir).filter((name) => name.endsWith('.sql')).sort()
}

async function localTransaction<T>(local: DatabaseSync, work: () => T | Promise<T>): Promise<T> {
  local.exec('BEGIN IMMEDIATE')
  try {
    const result = await work()
    local.exec('COMMIT')
    return result
  } catch (error) {
    local.exec('ROLLBACK')
    throw error
  }
}

async function remoteTransaction<T>(database: Client, work: (executor: Transaction) => T | Promise<T>): Promise<T> {
  const remote = await database.transaction('write')
  try {
    const result = await work(remote)
    await remote.commit()
    return result
  } catch (error) {
    if (!remote.closed) await remote.rollback().catch(() => undefined)
    throw error
  } finally {
    remote.close()
  }
}

async function checkForeignKeys(database: Client) {
  const { rows } = await database.execute('PRAGMA foreign_keys')
  if (rows[0]?.foreign_keys !== 1) throw new Error('The hosted database must enforce foreign keys. Use a Turso libSQL database.')
}

async function applyMigrations(database: Connection) {
  const names = migrationNames()
  if (database instanceof DatabaseSync) {
    database.exec(createMigrations)
    const applied = database.prepare('SELECT 1 FROM migrations WHERE name = ?')
    const record = database.prepare('INSERT INTO migrations VALUES (?)')
    for (const name of names) {
      await localTransaction(database, () => {
        if (applied.get(name)) return
        database.exec(readFileSync(join(migrationsDir, name), 'utf8'))
        record.run(name)
      })
    }
    return
  }

  await checkForeignKeys(database)
  await database.execute(createMigrations)
  const applied = new Set((await database.execute('SELECT name FROM migrations')).rows.map((row) => row.name))
  for (const name of names) {
    if (applied.has(name)) continue
    await remoteTransaction(database, async (remote) => {
      const { rows } = await remote.execute({ sql: 'SELECT 1 FROM migrations WHERE name = ?', args: [name] })
      if (rows.length) return
      // Preserve trigger bodies and write their migration record in the same transaction.
      await remote.executeMultiple(readFileSync(join(migrationsDir, name), 'utf8'))
      await remote.execute({ sql: 'INSERT INTO migrations VALUES (?)', args: [name] })
    })
  }
}

function withConnection<T>(database: Connection, work: (database: Connection) => T | Promise<T>): Promise<T> {
  if (!(database instanceof DatabaseSync)) return Promise.resolve(work(database))
  const result = localQueue.then(() => work(database))
  localQueue = result.then(() => undefined, () => undefined)
  return result
}

export async function migrateDatabase() {
  const database = getConnection()
  await withConnection(database, applyMigrations)
}

async function initialize(): Promise<Connection> {
  const database = getConnection()
  if (database instanceof DatabaseSync) {
    await withConnection(database, applyMigrations)
  } else {
    await checkForeignKeys(database)
    const names = migrationNames()
    const result = await database.execute('SELECT name FROM migrations').catch((cause: unknown) => {
      throw new Error('Could not read the hosted database migration history. Run npm run db:migrate before starting the app.', { cause })
    })
    const applied = new Set(result.rows.map((row) => row.name))
    if (names.some((name) => !applied.has(name))) throw new Error('Run npm run db:migrate before starting the app.')
  }
  return database
}

function ready() {
  readiness ??= initialize().catch((error: unknown) => {
    readiness = undefined
    throw error
  })
  return readiness
}

async function withExecutor<T>(work: (executor: Executor) => T | Promise<T>): Promise<T> {
  const scope = scopes.getStore()
  if (scope) {
    if (!scope.active) throw new Error('This database transaction has ended.')
    return work(scope.executor)
  }
  return withConnection(await ready(), work)
}

function remoteArguments(args: readonly SQLInputValue[]): InValue[] {
  return args.map((value) => value !== null && typeof value === 'object'
    ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength).slice().buffer
    : value)
}

function readRows(result: ResultSet): Row[] {
  return result.rows.map((row) => Object.fromEntries(result.columns.map((column) => {
    const value = row[column]
    return [column, value instanceof ArrayBuffer ? new Uint8Array(value) : value]
  })))
}

export async function transaction<T>(work: () => T | Promise<T>): Promise<T> {
  if (scopes.getStore()) throw new Error('Nested database transactions are not supported.')
  return withConnection(await ready(), async (database) => {
    if (database instanceof DatabaseSync) {
      const scope: Scope = { executor: database, active: true }
      try {
        return await localTransaction(database, () => scopes.run(scope, work))
      } finally {
        scope.active = false
      }
    }

    return remoteTransaction(database, async (remote) => {
      const scope: Scope = { executor: remote, active: true }
      try {
        return await scopes.run(scope, work)
      } finally {
        scope.active = false
      }
    })
  })
}

export const db = {
  prepare(sql: string) {
    return {
      get(...args: SQLInputValue[]): Promise<Row | undefined> {
        return withExecutor(async (executor) => executor instanceof DatabaseSync
          ? executor.prepare(sql).get(...args)
          : readRows(await executor.execute({ sql, args: remoteArguments(args) }))[0])
      },
      all(...args: SQLInputValue[]): Promise<Row[]> {
        return withExecutor(async (executor) => executor instanceof DatabaseSync
          ? executor.prepare(sql).all(...args)
          : readRows(await executor.execute({ sql, args: remoteArguments(args) })))
      },
      run(...args: SQLInputValue[]): Promise<Changes> {
        return withExecutor(async (executor) => {
          if (executor instanceof DatabaseSync) return executor.prepare(sql).run(...args)
          const { rowsAffected, lastInsertRowid } = await executor.execute({ sql, args: remoteArguments(args) })
          return { changes: rowsAffected, lastInsertRowid: lastInsertRowid ?? 0 }
        })
      },
    }
  },
  async batch(sql: string, rows: readonly (readonly SQLInputValue[])[]) {
    if (!rows.length) return
    const write = () => withExecutor(async (executor) => {
      if (executor instanceof DatabaseSync) {
        const statement = executor.prepare(sql)
        for (const row of rows) statement.run(...row)
      } else {
        await executor.batch(rows.map((args) => ({ sql, args: remoteArguments(args) })))
      }
    })
    return scopes.getStore() ? write() : transaction(write)
  },
  async close() {
    if (scopes.getStore()) throw new Error('Cannot close a database during a transaction.')
    if (connection) await withConnection(connection, (database) => database.close())
    connection = undefined
    readiness = undefined
  },
}
