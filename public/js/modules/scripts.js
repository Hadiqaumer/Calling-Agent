(function () {
  const scriptManageRoles = new Set(["super_admin", "manager", "team_leader", "hr"]);

  function canManageScripts() {
    const user = typeof currentUser === "function" ? currentUser() : (currentUser || null);
    return user && scriptManageRoles.has(user.role);
  }

  function escapeHtml(text) {
    if (text == null) return "";
    const div = document.createElement("div");
    div.textContent = String(text);
    return div.innerHTML;
  }

  function formatDate(iso) {
    if (!iso) return "";
    try {
      return new Date(iso).toLocaleString(undefined, {
        year: "numeric", month: "short", day: "numeric",
        hour: "2-digit", minute: "2-digit"
      });
    } catch { return String(iso); }
  }

  function statusPill(active) {
    return active
      ? '<span class="status-pill positive">Active</span>'
      : '<span class="status-pill neutral">Inactive</span>';
  }

  let scripts = [];
  let activeFilter = "";
  let editingId = null;

  const form = document.getElementById("scriptForm");
  const scriptIdInput = document.getElementById("scriptId");
  const titleInput = document.getElementById("scriptTitle");
  const categoryInput = document.getElementById("scriptCategory");
  const contentInput = document.getElementById("scriptContent");
  const saveBtn = document.getElementById("scriptSaveBtn");
  const cancelBtn = document.getElementById("scriptCancelBtn");
  const errorEl = document.getElementById("scriptFormError");
  const listEl = document.getElementById("scriptsList");
  const countBadge = document.getElementById("scriptCountBadge");

  async function loadScripts() {
    try {
      const params = {};
      if (activeFilter !== "") params.active = activeFilter;
      scripts = await API.scripts.list(params);
      renderList();
    } catch (error) {
      listEl.innerHTML = `<p class="result-text" style="color:var(--danger);">Could not load scripts: ${escapeHtml(error.message)}</p>`;
    }
  }

  function renderList() {
    const filtered = scripts.filter(s => activeFilter === "" || String(s.active) === activeFilter);
    countBadge.textContent = filtered.length;

    if (!filtered.length) {
      listEl.innerHTML = `<p class="result-text">No scripts found.</p>`;
      return;
    }

    const canManage = canManageScripts();
    listEl.innerHTML = filtered.map(script => `
      <article class="script-card" data-script-id="${escapeHtml(script.id)}">
        <div class="script-card-header">
          <div>
            <strong>${escapeHtml(script.title)}</strong>
            ${script.category ? ` <span class="script-category">${escapeHtml(script.category)}</span>` : ""}
          </div>
          <div class="script-card-meta">
            ${statusPill(script.active)}
            <span style="margin-left:6px;font-size:11px;color:var(--muted);">${formatDate(script.created_at)}</span>
          </div>
        </div>
        <div class="script-card-body" style="white-space:pre-wrap;margin:8px 0;max-height:220px;overflow:auto;">
          ${escapeHtml(script.content)}
        </div>
        <div class="script-card-actions" style="display:flex;gap:6px;flex-wrap:wrap;">
          ${canManage
            ? `<button type="button" class="secondary" data-action="edit" data-script-id="${escapeHtml(script.id)}">Edit</button>
               <button type="button" class="${script.active ? "secondary" : "primary"}" data-action="toggle" data-script-id="${escapeHtml(script.id)}">${script.active ? "Deactivate" : "Activate"}</button>
               <button type="button" class="danger" data-action="delete" data-script-id="${escapeHtml(script.id)}">Delete</button>`
            : `<button type="button" class="secondary" disabled>Manage restricted</button>`
          }
        </div>
      </article>
    `).join("");

    listEl.querySelectorAll("[data-action]").forEach(btn => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.scriptId;
        const action = btn.dataset.action;
        if (action === "edit") openEdit(scriptById(id));
        else if (action === "toggle") toggleScript(id);
        else if (action === "delete") deleteScript(id);
      });
    });
  }

  function scriptById(id) {
    return scripts.find(s => s.id === id);
  }

  function openEdit(script) {
    if (!script) return;
    editingId = script.id;
    scriptIdInput.value = script.id;
    titleInput.value = script.title;
    categoryInput.value = script.category || "";
    contentInput.value = script.content;
    saveBtn.textContent = "Update script";
    cancelBtn.hidden = false;
    errorEl.hidden = true;
    titleInput.focus();
  }

  function resetForm() {
    editingId = null;
    scriptIdInput.value = "";
    titleInput.value = "";
    categoryInput.value = "general";
    contentInput.value = "";
    saveBtn.textContent = "Save script";
    cancelBtn.hidden = true;
    errorEl.hidden = true;
  }

  async function toggleScript(id) {
    const script = scriptById(id);
    if (!script) return;
    if (!confirm(`${script.active ? "Deactivate" : "Activate"} this script?`)) return;
    try {
      await API.scripts.update(id, { active: !script.active });
      await loadScripts();
    } catch (error) {
      toast(`Could not toggle script: ${error.message}`, "error");
    }
  }

  async function deleteScript(id) {
    const script = scriptById(id);
    if (!script) return;
    if (!confirm(`Delete script "${escapeHtml(script.title)}"?`)) return;
    try {
      await API.scripts.delete(id);
      await loadScripts();
    } catch (error) {
      toast(`Could not delete script: ${error.message}`, "error");
    }
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    errorEl.hidden = true;
    const data = {
      title: titleInput.value.trim(),
      content: contentInput.value.trim(),
      category: categoryInput.value.trim() || "general"
    };
    try {
      if (editingId) {
        await API.scripts.update(editingId, data);
        toast("Script updated", "success");
      } else {
        await API.scripts.create(data);
        toast("Script created", "success");
      }
      resetForm();
      await loadScripts();
    } catch (error) {
      errorEl.textContent = error.message || "Could not save script";
      errorEl.hidden = false;
    }
  });

  cancelBtn.addEventListener("click", () => {
    resetForm();
  });

  document.getElementById("filterAllBtn").addEventListener("click", () => setFilter(""));
  document.getElementById("filterActiveBtn").addEventListener("click", () => setFilter("true"));

  function setFilter(value) {
    activeFilter = value;
    document.querySelectorAll(".filter-btn").forEach(b => {
      b.classList.toggle("active", b.dataset.filter === value);
    });
    renderList();
  }

  function applyRoleUI() {
    const manage = canManageScripts();
    form.hidden = !manage;
    document.querySelectorAll(".filter-btn").forEach(b => b.hidden = !manage);
    const heading = document.querySelector("#scriptsView h4");
    if (heading) heading.textContent = manage ? "Manage scripts" : "Available scripts";
  }

  window.ViewControllers.scriptsView = {
    async init() {
      applyRoleUI();
      await loadScripts();
    },
    render() {
      applyRoleUI();
      renderList();
    }
  };
})();
