const express = require("express");
const { query } = require("../db/postgres");
const { authenticate } = require("../middleware/auth");
const router = express.Router();

const searchStopWords = new Set([
  "the", "a", "an", "and", "or", "of", "in", "at", "on", "near", "to",
  "building", "bldg", "tower", "residence", "residential", "community"
]);

function normalizeLocationText(value) {
  return String(value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toLowerCase();
}

function locationTokens(value) {
  return normalizeLocationText(value)
    .split(" ")
    .filter(token => token.length > 1 && !searchStopWords.has(token));
}

function locationMatchScore(query, candidate) {
  const normalizedQuery = normalizeLocationText(query);
  const normalizedCandidate = normalizeLocationText(candidate);
  if (!normalizedQuery || !normalizedCandidate) return 0;
  if (normalizedQuery === normalizedCandidate) return 100;
  if (normalizedCandidate.includes(normalizedQuery) || normalizedQuery.includes(normalizedCandidate)) return 85;

  const queryTokens = locationTokens(query);
  const candidateTokens = locationTokens(candidate);
  if (!queryTokens.length || !candidateTokens.length) return 0;
  const candidateSet = new Set(candidateTokens);
  const matched = queryTokens.filter(token => candidateSet.has(token));
  if (!matched.length) return 0;
  return Math.round((matched.length / Math.max(queryTokens.length, candidateTokens.length)) * 70);
}

function bestLocationMatch(query, row) {
  const queryWords = locationTokens(query);
  const candidateWords = new Set([
    ...locationTokens(row.building), ...locationTokens(row.zone_name),
    ...locationTokens(row.ga_id), ...locationTokens(row.package),
    ...locationTokens(row.area_type)
  ]);
  const matchedWords = queryWords.filter(word => candidateWords.has(word)).length;
  const wordScore = matchedWords ? Math.min(80, 35 + matchedWords * 12) : 0;
  return Math.max(
    wordScore,
    locationMatchScore(query, row.building),
    locationMatchScore(query, row.zone_name),
    locationMatchScore(query, row.ga_id),
    locationMatchScore(query, row.package),
    locationMatchScore(query, `${row.building || ""} ${row.zone_name || ""}`),
    locationMatchScore(query, `${row.zone_name || ""} ${row.building || ""}`)
  );
}

function serializeLocation(row) {
  return {
    id: row.id,
    building: row.building,
    zone_name: row.zone_name,
    package: row.package,
    ga_id: row.ga_id,
    area_type: row.area_type,
    retail_4_regions: row.retail_4_regions,
    retail_16_areas: row.retail_16_areas,
    residential_units: row.residential_units,
    latitude: row.latitude,
    longitude: row.longitude
  };
}

router.use(authenticate);

router.get("/map-config", (req, res) => {
  const apiKey = process.env.MAPTILER_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: "MapTiler API key is not configured" });
  }
  res.json({ apiKey });
});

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

// Search saved areas. Matching is normalized so punctuation/spacing does not
// prevent a customer's spoken address from finding the right location.
router.get("/search", async (req, res) => {
  const q = String(req.query.q || "").trim();
  if (q.length < 2) {
    return res.json([]);
  }
  try {
    const searchTerm = `%${q}%`;
    const { rows } = await query(
      `SELECT id, building, zone_name, ga_id, package, area_type,
              retail_4_regions, retail_16_areas, residential_units,
              latitude, longitude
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
      [searchTerm, `${q}%`]
    );

    if (rows.length) return res.json(rows.map(serializeLocation));

    // If the whole phrase did not match, search every meaningful word across
    // saved building, zone, category and identifier fields.
    const tokens = locationTokens(q).slice(0, 12);
    if (!tokens.length) return res.json([]);
    const tokenConditions = tokens.map((_, index) => {
      const parameter = `$${index + 1}`;
      return `(building ILIKE ${parameter} OR zone_name ILIKE ${parameter} OR ga_id ILIKE ${parameter} OR package ILIKE ${parameter} OR area_type ILIKE ${parameter})`;
    }).join(" OR ");
    const { rows: candidates } = await query(
      `SELECT id, building, zone_name, ga_id, package, area_type,
              retail_4_regions, retail_16_areas, residential_units,
              latitude, longitude
       FROM locations
       WHERE building IS NOT NULL AND BTRIM(building) <> ''
         AND (${tokenConditions})
       ORDER BY building
       LIMIT 10000`,
      tokens.map(token => `%${token}%`)
    );
    const matches = candidates
      .map(row => ({ row, score: bestLocationMatch(q, row) }))
      .filter(item => item.score >= 35)
      .sort((a, b) => b.score - a.score)
      .slice(0, 20)
      .map(item => serializeLocation(item.row));
    res.json(matches);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Check whether a customer's address/zone is serviceable and return the
// matching saved locations. Offers are fetched by the caller using the
// selected location's building + zone + category.
router.get("/serviceability", async (req, res) => {
  const address = String(req.query.address || "").trim();
  const zone = String(req.query.zone || "").trim();
  const queryText = address || zone;
  if (queryText.length < 2) {
    return res.status(400).json({ error: "Enter an address or zone to check serviceability" });
  }

  try {
    const { rows } = await query(
      `SELECT id, building, zone_name, ga_id, package, area_type,
              retail_4_regions, retail_16_areas, residential_units,
              latitude, longitude
       FROM locations
       WHERE building IS NOT NULL AND BTRIM(building) <> ''
       ORDER BY building
       LIMIT 5000`
    );

    const scored = rows
      .map(row => {
        const buildingScore = locationMatchScore(queryText, row.building);
        const zoneScore = locationMatchScore(queryText, row.zone_name);
        const combinedScore = bestLocationMatch(queryText, row);
        const score = Math.max(buildingScore, zoneScore, combinedScore);
        return { row, score, buildingScore, zoneScore };
      })
      .filter(item => item.score >= 35)
      .sort((a, b) => b.score - a.score)
      .slice(0, 25);

    if (!scored.length) {
      return res.json({
        serviceable: false,
        status: "not_available",
        message: "Service is not available in this area/zone.",
        matches: []
      });
    }

    const exactZoneMatches = scored.filter(item => item.zoneScore >= 70);
    const hasExactBuilding = scored.some(item => item.buildingScore >= 70);
    const matchedRows = hasExactBuilding
      ? scored
      : exactZoneMatches.length ? exactZoneMatches : scored;

    res.json({
      serviceable: true,
      status: hasExactBuilding ? "available" : "zone_available",
      matchType: hasExactBuilding ? "building" : "zone",
      message: hasExactBuilding
        ? "Service is available at this address."
        : "This zone is serviceable. Confirm the customer's building to see exact packages.",
      matches: matchedRows.map(item => ({
        ...serializeLocation(item.row),
        matchScore: item.score,
        matchType: item.buildingScore >= 70 ? "building" : "zone"
      }))
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/nearby", async (req, res) => {
  const rawLatitude = String(req.query.lat || "").trim();
  const rawLongitude = String(req.query.lon || "").trim();
  const latitude = Number(rawLatitude);
  const longitude = Number(rawLongitude);
  if (!rawLatitude || !rawLongitude ||
      !Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return res.status(400).json({ error: "Valid latitude and longitude are required" });
  }

  try {
    const { rows } = await query(
      `SELECT building, zone_name, ga_id, package, latitude, longitude, distance_m
       FROM (
         SELECT building, zone_name, ga_id, package, latitude, longitude,
           6371000 * acos(LEAST(1, GREATEST(-1,
             cos(radians($1)) * cos(radians(latitude::double precision)) *
             cos(radians(longitude::double precision) - radians($2)) +
             sin(radians($1)) * sin(radians(latitude::double precision))
           ))) AS distance_m
         FROM locations
         WHERE latitude IS NOT NULL AND longitude IS NOT NULL
       ) nearby
       WHERE distance_m <= 5000
       ORDER BY distance_m
       LIMIT 10`,
      [latitude, longitude]
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Add a new area/location manually
router.post("/", async (req, res) => {
  const { building, zone_name, ga_id, package, latitude, longitude } = req.body;
  if (!building) return res.status(400).json({ error: "Building name is required" });
  const hasLatitude = latitude !== undefined && latitude !== null && latitude !== "";
  const hasLongitude = longitude !== undefined && longitude !== null && longitude !== "";
  if (hasLatitude !== hasLongitude) {
    return res.status(400).json({ error: "Latitude and longitude must be provided together" });
  }
  if (hasLatitude && (
    !Number.isFinite(Number(latitude)) || Number(latitude) < -90 || Number(latitude) > 90 ||
    !Number.isFinite(Number(longitude)) || Number(longitude) < -180 || Number(longitude) > 180
  )) {
    return res.status(400).json({ error: "Valid latitude and longitude are required" });
  }
  
  try {
    const { rows } = await query(
      `INSERT INTO locations (building, zone_name, ga_id, package, latitude, longitude)
       VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
      [building, zone_name || null, ga_id || null, package || null,
        hasLatitude ? Number(latitude) : null, hasLongitude ? Number(longitude) : null]
    );
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
