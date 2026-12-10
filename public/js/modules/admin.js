async function loadUsers() {
  try {
    const users = await API.users.list();
    const roles = { super_admin: "Super Admin", manager: "Manager", team_leader: "Team Leader", agent: "Agent", auditor: "Auditor", hr: "HR" };
    document.querySelector("#userTable").innerHTML = users.map(u => `
      <tr>
        <td>${escapeHtml(u.name)}</td>
        <td>${escapeHtml(u.email)}</td>
        <td>${roles[u.role] || u.role}</td>
        <td>${u.totp_enabled ? "ON" : "OFF"}</td>
        <td>${u.active ? "Active" : "Inactive"}</td>
        <td>${escapeHtml(u.branch_name || "—")}</td>
        <td>
          <button data-user-edit='${escapeHtml(JSON.stringify({ id: u.id, name: u.name, email: u.email, role: u.role, active: u.active, branch_id: u.branch_id }))}'>Edit</button>
          <button class="danger" data-user-delete="${u.id}">Delete</button>
        </td>
      </tr>
    `).join("");
  } catch (e) {
    console.error("Load users error:", e);
    toast(e.message, "error");
  }
}

async function loadCampaigns() {
  try {
    const campaigns = await API.campaigns.list();
    document.querySelector("#campaignTable").innerHTML = campaigns.map(c => `
      <tr>
        <td>${escapeHtml(c.name)}</td>
        <td><span class="status-pill ${c.status === "active" ? "converted" : "neutral"}">${escapeHtml(c.status)}</span></td>
        <td>${escapeHtml(c.branch_name || "Global")}</td>
        <td>${formatDate(c.created_at)}</td>
        <td>
          <button data-campaign-edit='${escapeHtml(JSON.stringify({ id: c.id, name: c.name, status: c.status, branch_id: c.branch_id }))}'>Edit</button>
          <button class="danger" data-campaign-delete="${c.id}">Delete</button>
        </td>
      </tr>
    `).join("");
  } catch (e) {
    console.error("Load campaigns error:", e);
    toast(e.message, "error");
  }
}

async function loadIPWhitelist() {
  try {
    const ips = await API.ipWhitelist.list();
    document.querySelector("#ipTable").innerHTML = ips.length
      ? ips.map(ip => `
        <tr>
          <td>${escapeHtml(ip.ip_address)}</td>
          <td>${escapeHtml(ip.description)}</td>
          <td>${ip.active ? "Active" : "Inactive"}</td>
          <td>
            <button data-ip-toggle='${escapeHtml(JSON.stringify({ id: ip.id, active: ip.active }))}'>${ip.active ? "Disable" : "Enable"}</button>
            <button class="danger" data-ip-delete="${ip.id}">Delete</button>
          </td>
        </tr>
      `).join("")
      : `<tr><td colspan="4" style="text-align:center;color:var(--muted)">No IP restrictions. All IPs allowed.</td></tr>`;
  } catch (e) {
    console.error("Load IP whitelist error:", e);
    toast(e.message, "error");
  }
}

async function loadBranches() {
  try {
    const branches = await API.branches.list();
    branchesCache = branches;
    document.querySelector("#branchTable").innerHTML = branches.length
      ? branches.map(b => `
        <tr>
          <td>${escapeHtml(b.name)}</td>
          <td>${escapeHtml(b.location || "—")}</td>
          <td>${b.active ? "Active" : "Inactive"}</td>
          <td>
            <button data-branch-edit='${escapeHtml(JSON.stringify({ id: b.id, name: b.name, location: b.location, active: b.active }))}'>Edit</button>
            <button class="danger" data-branch-delete="${b.id}">Delete</button>
          </td>
        </tr>
      `).join("")
      : `<tr><td colspan="4" style="text-align:center;color:var(--muted)">No branches yet.</td></tr>`;
    populateBranchSelectors();
  } catch (e) {
    console.error("Load branches error:", e);
    toast(e.message, "error");
  }
}

registerModalAction("createUser", async () => {
  try {
    await API.users.create({
      name: document.querySelector("#newName").value,
      email: document.querySelector("#newEmail").value,
      password: document.querySelector("#newPassword").value,
      role: document.querySelector("#newRole").value,
      branch_id: document.querySelector("#newUserBranch")?.value || null
    });
    closeModal();
    loadUsers();
    toast("User created", "success");
  } catch (err) {
    console.error("Create user error:", err);
    toast(err.message, "error");
  }
});

registerModalAction("saveUser", async (id) => {
  try {
    const payload = {
      name: document.querySelector("#editName").value,
      email: document.querySelector("#editEmail").value,
      role: document.querySelector("#editRole").value,
      active: document.querySelector("#editActive").checked,
      branch_id: document.querySelector("#editUserBranch")?.value || null
    };
    const newPass = document.querySelector("#editPassword")?.value.trim();
    if (newPass && newPass !== "••••••••") payload.password = newPass;
    await API.users.update(id, payload);
    closeModal();
    loadUsers();
    toast("User updated", "success");
  } catch (err) {
    console.error("Update user error:", err);
    toast(err.message, "error");
  }
});

registerModalAction("createCampaign", async () => {
  try {
    await API.campaigns.create({
      name: document.querySelector("#newCName").value,
      branch_id: document.querySelector("#newCampaignBranch")?.value || null
    });
    closeModal();
    loadCampaigns();
    toast("Campaign created", "success");
  } catch (err) {
    console.error("Create campaign error:", err);
    toast(err.message, "error");
  }
});

registerModalAction("saveCampaign", async (id) => {
  try {
    await API.campaigns.update(id, {
      name: document.querySelector("#editCName").value,
      status: document.querySelector("#editCStatus").value,
      branch_id: document.querySelector("#editCampaignBranch")?.value || null
    });
    closeModal();
    loadCampaigns();
    toast("Campaign updated", "success");
  } catch (err) {
    console.error("Update campaign error:", err);
    toast(err.message, "error");
  }
});

registerModalAction("createIP", async () => {
  try {
    await API.ipWhitelist.create({
      ip_address: document.querySelector("#newIP").value,
      description: document.querySelector("#newIPDesc").value
    });
    closeModal();
    loadIPWhitelist();
    toast("IP added", "success");
  } catch (err) {
    console.error("Create IP error:", err);
    toast(err.message, "error");
  }
});

registerModalAction("createBranch", async () => {
  try {
    await API.branches.create({
      name: document.querySelector("#newBranchName").value,
      location: document.querySelector("#newBranchLocation").value
    });
    closeModal();
    loadBranches();
    toast("Branch created", "success");
  } catch (err) {
    console.error("Create branch error:", err);
    toast(err.message, "error");
  }
});

registerModalAction("saveBranch", async (id) => {
  try {
    await API.branches.update(id, {
      name: document.querySelector("#editBranchName").value,
      location: document.querySelector("#editBranchLocation").value,
      active: document.querySelector("#editBranchActive").checked
    });
    closeModal();
    loadBranches();
    toast("Branch updated", "success");
  } catch (err) {
    console.error("Update branch error:", err);
    toast(err.message, "error");
  }
});

window.ViewControllers.adminView = {
  init() {
    document.querySelector("#userTable")?.addEventListener("click", async e => {
      const btn = e.target.closest("button");
      if (!btn) return;

      if (btn.dataset.userEdit) {
        await ensureBranchesLoaded();
        const data = JSON.parse(btn.dataset.userEdit);
        openModal("Edit User", `
          <label class="field"><span>Name</span><input id="editName" value="${escapeHtml(data.name)}"></label>
          <label class="field"><span>Email</span><input id="editEmail" value="${escapeHtml(data.email)}"></label>
          <label class="field"><span>Password</span><div style="position:relative;"><input id="editPassword" type="password" value="••••••••" autocomplete="new-password" style="padding-right:42px;"><button type="button" id="toggleEditPass" style="position:absolute;right:6px;top:50%;transform:translateY(-50%);background:#f0f0f0;border:1px solid #ccc;border-radius:50%;cursor:pointer;display:flex;align-items:center;justify-content:center;width:32px;height:32px;padding:0;min-height:auto;z-index:2;">${EYE_OPEN}</button></div></label>
          <label class="field"><span>Role</span>
            <select id="editRole">
              <option value="super_admin" ${data.role === "super_admin" ? "selected" : ""}>Super Admin</option>
              <option value="manager" ${data.role === "manager" ? "selected" : ""}>Manager</option>
              <option value="team_leader" ${data.role === "team_leader" ? "selected" : ""}>Team Leader</option>
              <option value="agent" ${data.role === "agent" ? "selected" : ""}>Agent</option>
              <option value="auditor" ${data.role === "auditor" ? "selected" : ""}>Auditor</option>
              <option value="hr" ${data.role === "hr" ? "selected" : ""}>HR</option>
            </select>
          </label>
          <label class="field"><span>Branch</span>
            <select id="editUserBranch">${renderBranchOptions(data.branch_id || "", "No Branch")}</select>
          </label>
          <label class="toggle"><input id="editActive" type="checkbox" ${data.active ? "checked" : ""}><span>Active</span></label>
        `, `<button class="primary" data-action="saveUser" data-id="${data.id}">Save</button>`);
        togglePasswordVisibility("#editPassword", "#toggleEditPass");
        // Placeholder-style masking (was inline onfocus/onblur, which CSP now blocks).
        const editPass = document.querySelector("#editPassword");
        editPass?.addEventListener("focus", () => { if (editPass.value === "••••••••") editPass.value = ""; });
        editPass?.addEventListener("blur", () => { if (editPass.value === "") editPass.value = "••••••••"; });
      }

      if (btn.dataset.userDelete) {
        if (!confirm("Delete this user?")) return;
        try {
          await API.users.delete(btn.dataset.userDelete);
          loadUsers();
          toast("User deleted", "success");
        } catch (err) {
          console.error("Delete user error:", err);
          toast(err.message, "error");
        }
      }
    });

    document.querySelector("#campaignTable")?.addEventListener("click", async e => {
      const btn = e.target.closest("button");
      if (!btn) return;

      if (btn.dataset.campaignEdit) {
        await ensureBranchesLoaded();
        const data = JSON.parse(btn.dataset.campaignEdit);
        openModal("Edit Campaign", `
          <label class="field"><span>Name</span><input id="editCName" value="${escapeHtml(data.name)}"></label>
          <label class="field"><span>Status</span>
            <select id="editCStatus">
              <option value="active" ${data.status === "active" ? "selected" : ""}>Active</option>
              <option value="paused" ${data.status === "paused" ? "selected" : ""}>Paused</option>
              <option value="archived" ${data.status === "archived" ? "selected" : ""}>Archived</option>
            </select>
          </label>
          <label class="field"><span>Branch</span>
            <select id="editCampaignBranch">${renderBranchOptions(data.branch_id || "", "Global / No Branch")}</select>
          </label>
        `, `<button class="primary" data-action="saveCampaign" data-id="${data.id}">Save</button>`);
      }

      if (btn.dataset.campaignDelete) {
        if (!confirm("Delete this campaign?")) return;
        try {
          await API.campaigns.delete(btn.dataset.campaignDelete);
          loadCampaigns();
          toast("Campaign deleted", "success");
        } catch (err) {
          console.error("Delete campaign error:", err);
          toast(err.message, "error");
        }
      }
    });

    document.querySelector("#ipTable")?.addEventListener("click", async e => {
      const btn = e.target.closest("button");
      if (!btn) return;

      if (btn.dataset.ipToggle) {
        const { id, active } = JSON.parse(btn.dataset.ipToggle);
        try {
          await API.ipWhitelist.update(id, { active: !active });
          loadIPWhitelist();
          toast("IP updated", "success");
        } catch (err) {
          console.error("Toggle IP error:", err);
          toast(err.message, "error");
        }
      }

      if (btn.dataset.ipDelete) {
        if (!confirm("Delete this IP?")) return;
        try {
          await API.ipWhitelist.delete(btn.dataset.ipDelete);
          loadIPWhitelist();
          toast("IP deleted", "success");
        } catch (err) {
          console.error("Delete IP error:", err);
          toast(err.message, "error");
        }
      }
    });

    document.querySelector("#branchTable")?.addEventListener("click", async e => {
      const btn = e.target.closest("button");
      if (!btn) return;

      if (btn.dataset.branchEdit) {
        const data = JSON.parse(btn.dataset.branchEdit);
        openModal("Edit Branch", `
          <label class="field"><span>Name</span><input id="editBranchName" value="${escapeHtml(data.name)}"></label>
          <label class="field"><span>Location</span><input id="editBranchLocation" value="${escapeHtml(data.location || "")}"></label>
          <label class="toggle"><input id="editBranchActive" type="checkbox" ${data.active ? "checked" : ""}><span>Active</span></label>
        `, `<button class="primary" data-action="saveBranch" data-id="${data.id}">Save</button>`);
      }

      if (btn.dataset.branchDelete) {
        if (!confirm("Delete this branch?")) return;
        try {
          await API.branches.delete(btn.dataset.branchDelete);
          loadBranches();
          toast("Branch deleted", "success");
        } catch (err) {
          console.error("Delete branch error:", err);
          toast(err.message, "error");
        }
      }
    });

    document.querySelector("#addBranchBtn")?.addEventListener("click", () => {
      openModal("Add Branch", `
        <label class="field"><span>Name</span><input id="newBranchName" placeholder="Branch name"></label>
        <label class="field"><span>Location</span><input id="newBranchLocation" placeholder="City / Address"></label>
      `, `<button class="primary" data-action="createBranch">Create</button>`);
    });

    document.querySelector("#addUserBtn")?.addEventListener("click", async () => {
      await ensureBranchesLoaded();
      openModal("Add User", `
        <label class="field"><span>Name</span><input id="newName" placeholder="Enter your name"></label>
        <label class="field"><span>Email</span><input id="newEmail" placeholder="Enter your email" autocomplete="off"></label>
        <label class="field"><span>Password</span><div style="position:relative;"><input id="newPassword" type="password" placeholder="Enter your password" style="padding-right:42px;" autocomplete="new-password"><button type="button" id="toggleNewPass" style="position:absolute;right:6px;top:50%;transform:translateY(-50%);background:#f0f0f0;border:1px solid #ccc;border-radius:50%;cursor:pointer;display:flex;align-items:center;justify-content:center;width:32px;height:32px;padding:0;min-height:auto;z-index:2;">${EYE_OPEN}</button></div></label>
        <label class="field"><span>Role</span>
          <select id="newRole">
            <option value="select">Select Role</option>
            <option value="agent">Agent</option>
            <option value="team_leader">Team Leader</option>
            <option value="manager">Manager</option>
            <option value="auditor">Auditor</option>
            <option value="hr">HR</option>
            <option value="super_admin">Super Admin</option>
          </select>
        </label>
        <label class="field"><span>Branch</span>
          <select id="newUserBranch">${renderBranchOptions("", "No Branch")}</select>
        </label>
        <p style="font-size:12px;color:var(--muted)">Password must be at least 8 characters with uppercase, lowercase, number, and special character.</p>
      `, `<button class="primary" data-action="createUser">Create</button>`);
      togglePasswordVisibility("#newPassword", "#toggleNewPass");
    });

    document.querySelector("#addCampaignBtn")?.addEventListener("click", async () => {
      await ensureBranchesLoaded();
      openModal("Add Campaign", `
        <label class="field"><span>Name</span><input id="newCName" placeholder="Campaign name"></label>
        <label class="field"><span>Branch</span>
          <select id="newCampaignBranch">${renderBranchOptions("", "Global / No Branch")}</select>
        </label>
      `, `<button class="primary" data-action="createCampaign">Create</button>`);
    });

    document.querySelector("#addIPBtn")?.addEventListener("click", () => {
      openModal("Add IP Address", `
        <label class="field"><span>IP Address</span><input id="newIP" placeholder="192.168.1.100"></label>
        <label class="field"><span>Description</span><input id="newIPDesc" placeholder="Office Network"></label>
      `, `<button class="primary" data-action="createIP">Add</button>`);
    });
  },
  render() {
    loadBranches();
    loadUsers();
    loadCampaigns();
    loadIPWhitelist();
  }
};