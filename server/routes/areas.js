const express = require("express");
const { query } = require("../db/postgres");
const { authenticate } = require("../middleware/auth");
const router = express.Router();

router.use(authenticate);

// Get unique zones
router.get("/zones", async (req, res) => {
  try {
    const { rows } = await query(
      "SELECT DISTINCT zone_name FROM locations WHERE zone_name IS NOT NULL AND zone_name != '' ORDER BY zone_name"
    );
    res.json(rows.map(r => r.zone_name));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get areas/buildings for a specific zone
router.get("/", async (req, res) => {
  const { zone } = req.query;
  if (!zone) {
    return res.status(400).json({ error: "Zone query parameter is required" });
  }
  try {
    const { rows } = await query(
      "SELECT DISTINCT building FROM locations WHERE zone_name = $1 AND building IS NOT NULL AND building != '' ORDER BY building",
      [zone]
    );
    res.json(rows.map(r => r.building));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Search areas globally
router.get("/search", async (req, res) => {
  const { q } = req.query;
  if (!q || q.length < 2) {
    return res.json([]); // Return empty array if query is too short
  }
  try {
    // Search by building name, zone name, or ga_id
    const searchTerm = `%${q}%`;
    const { rows } = await query(
      `SELECT building, zone_name, ga_id, package
       FROM locations 
       WHERE building ILIKE $1 OR zone_name ILIKE $1 OR ga_id ILIKE $1 OR package ILIKE $1
       ORDER BY 
         CASE 
           WHEN building ILIKE $2 THEN 1 
           WHEN zone_name ILIKE $2 THEN 2
           ELSE 3
         END,
         building
       LIMIT 50`,
      [searchTerm, `${q}%`] // $2 is for exact prefix matching ranking
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Add a new area/location manually
router.post("/", async (req, res) => {
  const { building, zone_name, ga_id, package } = req.body;
  if (!building) return res.status(400).json({ error: "Building name is required" });
  
  try {
    const { rows } = await query(
      `INSERT INTO locations (building, zone_name, ga_id, package)
       VALUES ($1, $2, $3, $4) RETURNING *`,
      [building, zone_name || null, ga_id || null, package || null]
    );
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
