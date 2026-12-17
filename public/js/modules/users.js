let managedUsersCache = [];
let permissionCatalogCache = null;

const PERMISSION_LABELS_FALLBACK = {
  export_leads: ["Export Leads", "Data tab se leads export"],
  export_data: ["Export Other Data", "Users/attempts/calls/locations/packages/discounts/offers export"],
  import_leads: ["Import Leads", "CSV/Excel se leads import"],
  delete_leads: ["Delete Leads", "Lead delete kar sakta hai"],
  manage_campaigns: ["Manage Campaigns", "Campaign add/edit"],
  delete_campaigns: ["Delete Campaigns", "Campaign delete"],
  export_campaigns: ["Export Campaigns", "Campaigns filtered CSV export"],
  import_campaigns: ["Import Campaigns", "Campaigns bulk import"],
  manage_offers: ["Manage Offers", "Locations/packages/discounts/feeds add/edit/link"],
  delete_offers: ["Delete Offers Data", "Location/package/discount delete"],
  make_calls: ["Make Calls", "Team calls (simulated)"],
  view_reports: ["View Reports", "Reports dekh sakta hai"],
  view_data: ["View Data Tab", "Data tab dekh sakta hai"],
  manage_users: ["Manage Users", "Sirf Super Admin"],
  manage_announcements: ["Manage Announcements", "Agents ke liye announcements schedule/edit/delete"],
  manage_settings: ["Manage Settings", "Branches/admin settings"]
};

async function loadPermissionCatalog() {
  if (permissionCatalogCache) return permissionCatalogCache;
  try {
    permissionCatalogCache = await API.users.permissionCatalog();
  } catch (e) {
    permissionCatalogCache = {};
    for (const [key, [label, description]] of Object.entries(PERMISSION_LABELS_FALLBACK)) {
      permissionCatalogCache[key] = { label, description, defaultRoles: (PERMISSION_DEFAULT_ROLES[key] || []) };
    }
  }
  return permissionCatalogCache;
}

function effectivePermsForUser(user) {
  const stored = user.permissions || {};
  const out = {};
  for (const key of Object.keys(PERMISSION_LABELS_FALLBACK)) {
    if (user.role === "super_admin") out[key] = true;
    else if (Object.prototype.hasOwnProperty.call(stored, key)) out[key] = stored[key] === true;
    else out[key] = (PERMISSION_DEFAULT_ROLES[key] || []).includes(user.role);
  }
  return out;
}

async function loadManagedUsers() {
  try {
    const users = await API.users.list();
    managedUsersCache = users;
    renderManagedUsers();
  } catch (e) {
    console.error("Load users error:", e);
    toast(e.message, "error");
  }
}

function renderManagedUsers() {
  const search = (document.querySelector("#userSearch")?.value || "").trim().toLowerCase();
  const roleFilter = document.querySelector("#userRoleFilter")?.value || "";
  const statusFilter = document.querySelector("#userStatusFilter")?.value || "";
  const roles = { super_admin: "Super Admin", manager: "Manager", team_leader: "Team Leader", agent: "Agent", auditor: "Auditor", hr: "HR" };

  const filtered = managedUsersCache.filter(u => {
    if (roleFilter && u.role !== roleFilter) return false;
    if (statusFilter === "active" && !u.active) return false;
    if (statusFilter === "inactive" && u.active) return false;
    if (search && !`${u.name} ${u.email}`.toLowerCase().includes(search)) return false;
    return true;
  });

  const tbody = document.querySelector("#userTable2");
  if (!tbody) return;
  tbody.innerHTML = filtered.length ? filtered.map(u => {
    const stored = u.permissions || {};
    const restrictedKeys = Object.keys(stored).filter(k => stored[k] === false);
    const permBadge = u.role === "super_admin"
      ? `<span class="status-pill converted">Full Access</span>`
      : restrictedKeys.length
        ? `<span class="status-pill neutral" title="Off: ${escapeHtml(restrictedKeys.join(", "))}">Restricted (${restrictedKeys.length} off)</span>`
        : `<span class="status-pill neutral">Role Default</span>`;
    return `
      <tr>
        <td>${escapeHtml(u.name)}</td>
        <td>${escapeHtml(u.email)}</td>
        <td>${roles[u.role] || u.role}</td>
        <td>${escapeHtml(u.branch_name || "—")}</td>
        <td>${u.active ? "Active" : "Inactive"}</td>
        <td>${u.totp_enabled ? "ON" : "OFF"}</td>
        <td>${permBadge}</td>
        <td>
          <button data-managed-user-edit='${escapeHtml(JSON.stringify({ id: u.id, name: u.name, email: u.email, role: u.role, active: u.active, branch_id: u.branch_id, permissions: u.permissions || {} }))}'>Edit</button>
          <button class="danger" data-managed-user-delete="${u.id}">Delete</button>
        </td>
      </tr>`;
  }).join("") : `<tr><td colspan="8" style="text-align:center;color:var(--muted)">Koi user nahi mila.</td></tr>`;

  const statusEl = document.querySelector("#userTableStatus");
  if (statusEl) statusEl.textContent = `${filtered.length} user(s) dikh rahe hain (total ${managedUsersCache.length}).`;
}

function permissionCheckboxesHtml(selectedPerms, targetRole) {
  const isSuperTarget = targetRole === "super_admin";
  const rows = Object.entries(PERMISSION_LABELS_FALLBACK).map(([key, [label, desc]]) => {
    const checked = isSuperTarget ? true : selectedPerms[key] === true;
    const locked = isSuperTarget || key === "manage_users";
    return `
      <label class="toggle" style="display:flex;gap:8px;align-items:flex-start;margin:6px 0;">
        <input type="checkbox" class="perm-checkbox" data-perm-key="${key}" ${checked ? "checked" : ""} ${locked ? "disabled" : ""}>
        <span><strong>${escapeHtml(label)}</strong><br><small style="color:var(--muted)">${escapeHtml(desc)}${key === "manage_users" ? " — sirf Super Admin" : ""}</small></span>
      </label>`;
  }).join("");
  return `
    <div>
      <p style="font-weight:700;margin:12px 0 4px;">Permissions (Restrictions)</p>
      <p style="font-size:12px;color:var(--muted);margin:0 0 8px;">Checkbox ON = permission hai, OFF = restriction (403 Forbidden). Save ke baad yahi lagegi.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:8px;">
        <button type="button" id="permEnableAll" class="secondary" ${isSuperTarget ? "disabled" : ""}>Sab ON karo</button>
        <button type="button" id="permDisableAll" class="secondary" ${isSuperTarget ? "disabled" : ""}>Sab OFF karo</button>
      </div>
      ${rows}
    </div>`;
}

function readPermissionCheckboxes() {
  const out = {};
  document.querySelectorAll(".perm-checkbox").forEach(cb => {
    out[cb.dataset.permKey] = cb.checked;
  });
  out.manage_users = false;
  return out;
}

function bindPermissionQuickButtons() {
  document.querySelector("#permEnableAll")?.addEventListener("click", () => {
    document.querySelectorAll(".perm-checkbox:not(:disabled)").forEach(cb => { cb.checked = true; });
  });
  document.querySelector("#permDisableAll")?.addEventListener("click", () => {
    document.querySelectorAll(".perm-checkbox:not(:disabled)").forEach(cb => { cb.checked = false; });
  });
}

function bindRolePermRecalc(selectId) {
  const sel = document.querySelector(selectId);
  if (!sel) return;
  sel.addEventListener("change", () => {
    const isSuper = sel.value === "super_admin";
    const eff = effectivePermsForUser({ role: sel.value, permissions: {} });
    document.querySelectorAll(".perm-checkbox").forEach(cb => {
      cb.checked = isSuper ? true : eff[cb.dataset.permKey] === true;
    });
  });
}

registerModalAction("createUserManaged", async () => {
  try {
    const role = document.querySelector("#newRole2").value;
    await API.users.create({
      name: document.querySelector("#newName2").value,
      email: document.querySelector("#newEmail2").value,
      password: document.querySelector("#newPassword2").value,
      role,
      branch_id: document.querySelector("#newUserBranch2")?.value || null,
      permissions: role === "super_admin" ? {} : readPermissionCheckboxes()
    });
    closeModal();
    loadManagedUsers();
    toast("User created", "success");
  } catch (err) {
    console.error("Create user error:", err);
    toast(err.message, "error");
  }
});

registerModalAction("saveUserManaged", async (id) => {
  try {
    const role = document.querySelector("#editRole2").value;
    const payload = {
      name: document.querySelector("#editName2").value,
      email: document.querySelector("#editEmail2").value,
      role,
      active: document.querySelector("#editActive2").checked,
      branch_id: document.querySelector("#editUserBranch2")?.value || null,
      permissions: role === "super_admin" ? {} : readPermissionCheckboxes()
    };
    const newPass = document.querySelector("#editPassword2")?.value.trim();
    if (newPass && newPass !== "••••••••") payload.password = newPass;
    await API.users.update(id, payload);
    closeModal();
    loadManagedUsers();
    toast("User updated", "success");
  } catch (err) {
    console.error("Update user error:", err);
    toast(err.message, "error");
  }
});

window.ViewControllers.usersView = {
  init() {
    document.querySelector("#userSearch")?.addEventListener("input", renderManagedUsers);
    document.querySelector("#userRoleFilter")?.addEventListener("change", renderManagedUsers);
    document.querySelector("#userStatusFilter")?.addEventListener("change", renderManagedUsers);

    document.querySelector("#userTable2")?.addEventListener("click", async e => {
      const btn = e.target.closest("button");
      if (!btn) return;

      if (btn.dataset.managedUserEdit) {
        await ensureBranchesLoaded();
        await loadPermissionCatalog();
        const data = JSON.parse(btn.dataset.managedUserEdit);
        const eff = effectivePermsForUser(data);
        openModal("Edit User", `
          <label class="field"><span>Name</span><input id="editName2" value="${escapeHtml(data.name)}"></label>
          <label class="field"><span>Email</span><input id="editEmail2" value="${escapeHtml(data.email)}"></label>
          <label class="field"><span>Password</span><div style="position:relative;"><input id="editPassword2" type="password" value="••••••••" autocomplete="new-password" style="padding-right:42px;"><button type="button" id="toggleEditPass2" style="position:absolute;right:6px;top:50%;transform:translateY(-50%);background:#f0f0f0;border:1px solid #ccc;border-radius:50%;cursor:pointer;display:flex;align-items:center;justify-content:center;width:32px;height:32px;padding:0;min-height:auto;z-index:2;">${EYE_OPEN}</button></div></label>
          <label class="field"><span>Role</span>
            <select id="editRole2">
              <option value="super_admin" ${data.role === "super_admin" ? "selected" : ""}>Super Admin</option>
              <option value="manager" ${data.role === "manager" ? "selected" : ""}>Manager</option>
              <option value="team_leader" ${data.role === "team_leader" ? "selected" : ""}>Team Leader</option>
              <option value="agent" ${data.role === "agent" ? "selected" : ""}>Agent</option>
              <option value="auditor" ${data.role === "auditor" ? "selected" : ""}>Auditor</option>
              <option value="hr" ${data.role === "hr" ? "selected" : ""}>HR</option>
            </select>
          </label>
          <label class="field"><span>Branch</span>
            <select id="editUserBranch2">${renderBranchOptions(data.branch_id || "", "No Branch")}</select>
          </label>
          <label class="toggle"><input id="editActive2" type="checkbox" ${data.active ? "checked" : ""}><span>Active</span></label>
          ${permissionCheckboxesHtml(eff, data.role)}
        `, `<button class="primary" data-action="saveUserManaged" data-id="${data.id}">Save</button>`);
        togglePasswordVisibility("#editPassword2", "#toggleEditPass2");
        bindPermissionQuickButtons();
        bindRolePermRecalc("#editRole2");
        const editPass = document.querySelector("#editPassword2");
        editPass?.addEventListener("focus", () => { if (editPass.value === "••••••••") editPass.value = ""; });
        editPass?.addEventListener("blur", () => { if (editPass.value === "") editPass.value = "••••••••"; });
      }

      if (btn.dataset.managedUserDelete) {
        if (!confirm("Delete this user?")) return;
        try {
          await API.users.delete(btn.dataset.managedUserDelete);
          loadManagedUsers();
          toast("User deleted", "success");
        } catch (err) {
          console.error("Delete user error:", err);
          toast(err.message, "error");
        }
      }
    });

    document.querySelector("#addUserBtn2")?.addEventListener("click", async () => {
      await ensureBranchesLoaded();
      await loadPermissionCatalog();
      const defaultPerms = effectivePermsForUser({ role: "agent", permissions: {} });
      openModal("Add User", `
        <label class="field"><span>Name</span><input id="newName2" placeholder="Enter your name"></label>
        <label class="field"><span>Email</span><input id="newEmail2" placeholder="Enter your email" autocomplete="off"></label>
        <label class="field"><span>Password</span><div style="position:relative;"><input id="newPassword2" type="password" placeholder="Enter your password" style="padding-right:42px;" autocomplete="new-password"><button type="button" id="toggleNewPass2" style="position:absolute;right:6px;top:50%;transform:translateY(-50%);background:#f0f0f0;border:1px solid #ccc;border-radius:50%;cursor:pointer;display:flex;align-items:center;justify-content:center;width:32px;height:32px;padding:0;min-height:auto;z-index:2;">${EYE_OPEN}</button></div></label>
        <label class="field"><span>Role</span>
          <select id="newRole2">
            <option value="agent">Agent</option>
            <option value="team_leader">Team Leader</option>
            <option value="manager">Manager</option>
            <option value="auditor">Auditor</option>
            <option value="hr">HR</option>
            <option value="super_admin">Super Admin</option>
          </select>
        </label>
        <label class="field"><span>Branch</span>
          <select id="newUserBranch2">${renderBranchOptions("", "No Branch")}</select>
        </label>
        <p style="font-size:12px;color:var(--muted)">Password must be at least 8 characters with uppercase, lowercase, number, and special character.</p>
        ${permissionCheckboxesHtml(defaultPerms, "agent")}
      `, `<button class="primary" data-action="createUserManaged">Create</button>`);
      togglePasswordVisibility("#newPassword2", "#toggleNewPass2");
      bindPermissionQuickButtons();
      bindRolePermRecalc("#newRole2");
    });
  },
  render() {
    loadManagedUsers();
  }
};
