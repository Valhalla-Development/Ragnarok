// Keep command tests independent of the developer's Discord and database configuration.
process.env.BOT_TOKEN = 'test-token';
process.env.MONGO_URI = 'mongodb://example.invalid/test';
process.env.ENABLE_LOGGING = 'false';
process.env.OPENROUTER_API_KEY = '';
process.env.VALHALLA_API_KEY = '';
process.env.OWNER_IDS = '';
process.env.AI_STAFF_ROLE_IDS = '';
process.env.AI_ADMIN_USER_IDS = '';
process.env.MAX_AI_QUERIES_LIMIT = '30';
process.env.AI_QUERIES_RESET_TIME = '24h';
