import { db, migrateDatabase } from './data-store.ts'

try {
  await migrateDatabase()
  console.log('Database migrations are up to date.')
} finally {
  await db.close()
}
