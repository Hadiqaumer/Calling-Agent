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

async function loadAdminProfile() {
  const nameEl = document.querySelector("#adminProfileName");
  const emailEl = document.querySelector("#adminProfileEmail");
  const roleEl = document.querySelector("#adminProfileRole");
  if (nameEl) nameEl.value = currentUser?.name || "";
  if (emailEl) emailEl.value = currentUser?.email || "";
  if (roleEl) roleEl.value = currentUser?.role ? currentUser.role.replace(/_/g, " ") : "";
  try {
    const prefs = await API.auth.preferences();
    const themeEl = document.querySelector("#adminProfileTheme");
    const landingEl = document.querySelector("#adminProfileLanding");
    const soundEl = document.querySelector("#adminProfileSound");
    if (themeEl) themeEl.value = prefs?.theme === "dark" ? "dark" : "light";
    if (landingEl) landingEl.value = prefs?.dashboardLanding === "agentDesk" ? "agentDesk" : "dashboard";
    if (soundEl) soundEl.checked = prefs?.notificationSound === true;
  } catch (e) {
    console.error("Load admin preferences error:", e);
  }
}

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

    document.querySelector("#addIPBtn")?.addEventListener("click", () => {
      openModal("Add IP Address", `
        <label class="field"><span>IP Address</span><input id="newIP" placeholder="192.168.1.100"></label>
        <label class="field"><span>Description</span><input id="newIPDesc" placeholder="Office Network"></label>
      `, `<button class="primary" data-action="createIP">Add</button>`);
    });

    document.querySelector("#adminProfileForm")?.addEventListener("submit", async e => {
      e.preventDefault();
      const statusEl = document.querySelector("#adminProfileStatus");
      try {
        const name = document.querySelector("#adminProfileName").value;
        const email = document.querySelector("#adminProfileEmail").value;
        const result = await API.auth.updateProfile({ name, email });
        if (result?.user) {
          currentUser.name = result.user.name;
          currentUser.email = result.user.email;
          document.querySelector("#sessionUser").textContent = currentUser.name;
        }
        const prefs = {
          theme: document.querySelector("#adminProfileTheme").value,
          dashboardLanding: document.querySelector("#adminProfileLanding").value,
          notificationSound: document.querySelector("#adminProfileSound").checked
        };
        await API.auth.updatePreferences(prefs);
        applyUserPreferences(prefs);
        if (statusEl) statusEl.textContent = "Profile save ho gayi.";
        toast("Profile updated", "success");
      } catch (err) {
        console.error("Save admin profile error:", err);
        toast(err.message, "error");
        if (statusEl) statusEl.textContent = `Save failed: ${err.message}`;
      }
    });

    document.querySelector("#adminPasswordForm")?.addEventListener("submit", async e => {
      e.preventDefault();
      const statusEl = document.querySelector("#adminPasswordStatus");
      try {
        await API.auth.changePassword(
          document.querySelector("#adminCurrentPass").value,
          document.querySelector("#adminNewPass").value
        );
        if (statusEl) statusEl.textContent = "Password change ho gaya. Dobara login karo...";
        toast("Password changed. Please login again.", "success");
        setTimeout(logout, 1500);
      } catch (err) {
        console.error("Admin change password error:", err);
        toast(err.message, "error");
        if (statusEl) statusEl.textContent = `Failed: ${err.message}`;
      }
    });
  },
  render() {
    loadAdminProfile();
    loadBranches();
    loadIPWhitelist();
  }
};
