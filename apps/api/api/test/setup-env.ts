// Prevent BootstrapService from auto-creating admin during e2e tests.
// Must run before ConfigModule.forRoot reads the .env file; dotenv
// does not override env vars that are already set in process.env.
process.env.BOOTSTRAP_ADMIN_USERNAME = '';
process.env.BOOTSTRAP_ADMIN_PASSWORD = '';

// A fixed 32-byte test key for the AI module's API key encryption.
process.env.AI_SECRETS_KEY = Buffer.alloc(32, 7).toString('base64');
