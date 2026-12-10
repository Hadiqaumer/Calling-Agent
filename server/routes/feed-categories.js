const express = require("express");
const { query } = require("../db/postgres");
const { authenticate: requireAuth, requireRole } = require("../middleware/auth");

const router = express.Router();

// All routes require authentication
router.use(requireAuth);

// GET /api/feed-categories - List all categories
router.get("/", async (req, res) => {
  try {
    const { rows } = await query(
      `SELECT fc.*, u.name as creator_name
       FROM feed_categories fc
       LEFT JOIN users u ON u.id = fc.created_by
       ORDER BY fc.name ASC`
    );
    res.json(rows);
  } catch (error) {
    console.error("Error fetching feed categories:", error);
    res.status(500).json({ error: "Failed to fetch feed categories" });
  }
});

// POST /api/feed-categories - Create a new category (admin/manager only)
router.post("/", requireRole("super_admin", "manager"), async (req, res) => {
  const { name, description } = req.body;
  
  if (!name || !name.trim()) {
    return res.status(400).json({ error: "Category name is required" });
  }
  
  try {
    const { rows } = await query(
      `INSERT INTO feed_categories (name, description, created_by)
       VALUES ($1, $2, $3)
       RETURNING *`,
      [name.trim(), description?.trim() || null, req.user.id]
    );
    res.status(201).json(rows[0]);
  } catch (error) {
    if (error.code === "23505") { // unique violation
      return res.status(409).json({ error: "A category with this name already exists" });
    }
    console.error("Error creating feed category:", error);
    res.status(500).json({ error: "Failed to create feed category" });
  }
});

// PUT /api/feed-categories/:id - Update a category (admin/manager only)
router.put("/:id", requireRole("super_admin", "manager"), async (req, res) => {
  const { id } = req.params;
  const { name, description } = req.body;
  
  if (!name || !name.trim()) {
    return res.status(400).json({ error: "Category name is required" });
  }
  
  try {
    const { rows } = await query(
      `UPDATE feed_categories
       SET name = $1, description = $2, updated_at = CURRENT_TIMESTAMP
       WHERE id = $3
       RETURNING *`,
      [name.trim(), description?.trim() || null, id]
    );
    
    if (!rows.length) {
      return res.status(404).json({ error: "Category not found" });
    }
    
    res.json(rows[0]);
  } catch (error) {
    if (error.code === "23505") { // unique violation
      return res.status(409).json({ error: "A category with this name already exists" });
    }
    console.error("Error updating feed category:", error);
    res.status(500).json({ error: "Failed to update feed category" });
  }
});

// DELETE /api/feed-categories/:id - Delete a category (admin only)
router.delete("/:id", requireRole("super_admin"), async (req, res) => {
  const { id } = req.params;
  
  try {
    const { rowCount } = await query(
      `DELETE FROM feed_categories WHERE id = $1`,
      [id]
    );
    
    if (rowCount === 0) {
      return res.status(404).json({ error: "Category not found" });
    }
    
    res.json({ success: true });
  } catch (error) {
    console.error("Error deleting feed category:", error);
    res.status(500).json({ error: "Failed to delete feed category" });
  }
});

module.exports = router;