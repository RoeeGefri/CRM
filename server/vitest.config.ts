import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globalSetup: './test/global-setup.ts',
    fileParallelism: false,
    env: {
      NODE_ENV: 'test',
      SESSION_SECRET: 'test-secret',
      DEV_LOGIN: 'true',
    },
  },
});
