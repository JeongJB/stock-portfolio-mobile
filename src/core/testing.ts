import initSqlJs from 'sql.js'
import { Repository } from './db'
import { SqlJsDb } from './sqljsDb'

/** 테스트 전용: 메모리 sql.js DB 로 만든 Repository. */
export async function memoryRepository(): Promise<Repository> {
  const SQL = await initSqlJs()
  const repo = new Repository(await SqlJsDb.create(SQL))
  await repo.migrate()
  return repo
}
