import { createApp } from './app.js';
import { config } from './config.js';
import { migrate } from './migrate.js';

await migrate();
createApp().listen(config.port, () => {
  console.log(`CRM server on http://localhost:${config.port}`);
  if (config.devLogin) console.log('DEV_LOGIN is on: dev login is available (localhost only)');
});
