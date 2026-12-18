import { migrate } from './migrate.js';
import { pool } from './db.js';

migrate()
  .then(() => console.log('database is up to date'))
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
