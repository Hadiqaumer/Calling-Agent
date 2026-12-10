const { Pool } = require("pg");
const config = require("../config");

const poolConfig = config.db.connectionString
  ? { connectionString: config.db.connectionString, ssl: config.db.ssl }
  : { ...config.db };

const pool = new Pool({
  ...poolConfig,
  max: parseInt(process.env.DB_POOL_MAX) || 15,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000
});

pool.on("error", (err) => {
  console.error("Unexpected PostgreSQL error:", err);
});

module.exports = {
  pool,
  query: (text, params) => pool.query(text, params),
  getClient: () => pool.connect()
};
