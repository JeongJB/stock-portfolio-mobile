import { CapacitorSQLite, SQLiteConnection, type SQLiteDBConnection } from '@capacitor-community/sqlite'
import type { SqlDb, SqlStatement } from './db'

const DB_NAME = 'portfolio'

/**
 * Android 전용: SQLCipher 로 암호화된 로컬 SQLite.
 * 암호화 passphrase 는 최초 실행 시 무작위로 만들어 플러그인이 Android Keystore 기반
 * EncryptedSharedPreferences 에 보관한다. 앱 밖으로 나가지 않으며 사용자가 알 필요도 없다.
 */
export async function openNativeDb(): Promise<SqlDb> {
  const sqlite = new SQLiteConnection(CapacitorSQLite)

  const stored = await sqlite.isSecretStored()
  if (!stored.result) {
    const bytes = new Uint8Array(32)
    crypto.getRandomValues(bytes)
    const passphrase = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
    await sqlite.setEncryptionSecret(passphrase)
  }

  await sqlite.checkConnectionsConsistency().catch(() => undefined)
  const exists = (await sqlite.isConnection(DB_NAME, false)).result
  const conn: SQLiteDBConnection = exists
    ? await sqlite.retrieveConnection(DB_NAME, false)
    : await sqlite.createConnection(DB_NAME, true, 'secret', 1, false)
  await conn.open()
  return new NativeDb(conn)
}

class NativeDb implements SqlDb {
  private readonly conn: SQLiteDBConnection

  constructor(conn: SQLiteDBConnection) {
    this.conn = conn
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const res = await this.conn.query(sql, params as never[])
    return (res.values ?? []) as T[]
  }

  async transaction(statements: SqlStatement[]): Promise<void> {
    if (statements.length === 0) return
    await this.conn.executeSet(
      statements.map((s) => ({ statement: s.sql, values: (s.params ?? []) as never[] })),
      true,
    )
  }

  async executeScript(sql: string): Promise<void> {
    await this.conn.execute(sql, true)
  }
}
