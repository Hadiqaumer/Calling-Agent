const { Pool } = require("pg");
const config = require("../config");

const pool = new Pool(config.db.connectionString ? { connectionString: config.db.connectionString, ssl: config.db.ssl } : config.db);

pool.on("error", (err) => {
  console.error("Unexpected PostgreSQL error:", err);
});

module.exports = {
  pool,
  query: (text, params) => pool.query(text, params),
  getClient: () => pool.connect()
};
