import fs from "node:fs";
import assert from "node:assert/strict";

// Isolated browser fixture: exercises the real view/module without changing data
// or using a real user's session. Run with the browser verification runner.
export default async function run(page, ui) {
  const html = fs.readFileSync("public/views/offers.html", "utf8");
  await page.route("**/__offers_permission_check", route => route.fulfill({
    contentType: "text/html",
    body: `<!doctype html><html><head><title>Offers permission check</title><link rel="stylesheet" href="/css/components.css"></head><body>${html}</body></html>`
  }));
  await page.goto(new URL("/__offers_permission_check", page.url()).href);
  const source = fs.readFileSync("public/js/modules/offers.js", "utf8");
  const check = () => {
    window.ViewControllers.offersView.applyReadOnlyMode();
    document.querySelector("#offersView").classList.add("active");
    currentLocationOffers = [{ id: "test", offer_name: "Permission test offer", price: 299, active: true }];
    renderOfferList();
    const agentActions = document.querySelectorAll("#offerList [data-edit-offer], #offerList [data-delete-offer]").length;
    const dialogs = ["modalAddLocation", "modalAddPackage", "modalAddOffer", "modalAddDiscount", "modalLinkOffer", "modalImportEntity"];
    dialogs.forEach(openModalById);
    const dialogsBlocked = dialogs.every(id => document.getElementById(id).style.display === "none");
    const inputsDisabled = dialogs.every(id => [...document.getElementById(id).querySelectorAll("input, select, textarea, button[type='submit'], #catalogImportSubmit")].every(control => control.disabled));
    openModalById("modalPackageTable");
    const readDialogAllowed = document.getElementById("modalPackageTable").style.display === "flex";
    closeModalById("modalPackageTable");
    currentUser = { role: "manager" };
    renderOfferList();
    const managerActions = document.querySelectorAll("#offerList [data-edit-offer], #offerList [data-delete-offer]").length;
    currentUser = { role: "agent" };
    renderOfferList();
    return { agentActions, managerActions, dialogsBlocked, inputsDisabled, readDialogAllowed };
  };
  const result = await page.evaluate(({ source, check }) => {
    const bootstrap = 'let currentUser = { role: "agent" }; window.ViewControllers = {}; function escapeHtml(value) { return String(value ?? ""); }';
    return new Function(`${bootstrap}\n${source}\nreturn (${check})();`)();
  }, { source, check: check.toString() });
  assert.equal(result.agentActions, 0);
  assert.equal(result.managerActions, 2);
  assert.equal(result.dialogsBlocked, true);
  assert.equal(result.inputsDisabled, true);
  assert.equal(result.readDialogAllowed, true);
  return { ...result, snapshot: await ui.snapshot() };
}
