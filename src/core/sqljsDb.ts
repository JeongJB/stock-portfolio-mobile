import type { Database, SqlJsStatic, SqlValue } from 'sql.js'
import type { SqlDb, SqlStatement } from './db'

// sql.js(WASM SQLite) 어댑터. 단위 테스트와 브라우저 개발 모드(npm run dev)에서만 쓴다.
// 실제 앱(Android)은 nativeDb.ts 의 암호화 SQLite 를 사용한다.
export class SqlJsDb implements SqlDb {
  private readonly db: Database
  private readonly onChange?: (db: Database) => void

  constructor(db: Database, onChange?: (db: Database) => void) {
    this.db = db
    this.onChange = onChange
  }

  static async create(SQL: SqlJsStatic, bytes?: Uint8Array, onChange?: (db: Database) => void): Promise<SqlJsDb> {
    return new SqlJsDb(bytes ? new SQL.Database(bytes) : new SQL.Database(), onChange)
  }

  async query<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
    const stmt = this.db.prepare(sql)
    try {
      stmt.bind(params as SqlValue[])
      const rows: T[] = []
      while (stmt.step()) rows.push(stmt.getAsObject() as T)
      return rows
    } finally {
      stmt.free()
    }
  }

  async transaction(statements: SqlStatement[]): Promise<void> {
    this.db.run('BEGIN')
    try {
      for (const s of statements) this.db.run(s.sql, (s.params ?? []) as SqlValue[])
      this.db.run('COMMIT')
    } catch (e) {
      this.db.run('ROLLBACK')
      throw e
    }
    this.onChange?.(this.db)
  }

  async executeScript(sql: string): Promise<void> {
    this.db.exec(sql)
    this.onChange?.(this.db)
  }
}

const WEB_STORAGE_KEY = 'stock-portfolio-dev-db'

/** 브라우저 개발 모드용: localStorage 에 DB 바이트를 통째로 영속. */
export async function openWebDevDb(): Promise<SqlDb> {
  const [{ default: initSqlJs }, { default: wasmUrl }] = await Promise.all([
    import('sql.js'),
    import('sql.js/dist/sql-wasm.wasm?url'),
  ])
  const SQL = await initSqlJs({ locateFile: () => wasmUrl })
  const saved = window.localStorage.getItem(WEB_STORAGE_KEY)
  const bytes = saved ? Uint8Array.from(atob(saved), (c) => c.charCodeAt(0)) : undefined
  return SqlJsDb.create(SQL, bytes, (db) => {
    const data = db.export()
    let binary = ''
    for (let i = 0; i < data.length; i += 0x8000) {
      binary += String.fromCharCode(...data.subarray(i, i + 0x8000))
    }
    window.localStorage.setItem(WEB_STORAGE_KEY, btoa(binary))
  })
}
