// Usage: npm run create-admin -- "Full Name" email@example.com
import { createFirstAdmin } from './users/service.js';
import { migrate } from './migrate.js';
import { pool } from './db.js';

const [fullName, email] = process.argv.slice(2);
if (!fullName || !email) {
  console.error('usage: npm run create-admin -- "Full Name" email@example.com');
  process.exit(1);
}
migrate(false)
  .then(() => createFirstAdmin(fullName, email))
  .then((u) => console.log(`first admin created: ${u.full_name} <${u.email}>`))
  .catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
