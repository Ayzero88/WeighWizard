const BRAND = new URLSearchParams(window.location.search).get('brand') === 'AveryWeigh' ? 'AveryWeigh' : 'WeighWiz';
if (BRAND === 'AveryWeigh') {
  document.body.classList.add('avery');
  document.title = document.title.split('WeighWiz').join(BRAND);
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  nodes.forEach((n) => { n.textContent = n.textContent.split('WeighWiz').join(BRAND); });
}

const $ = (id) => document.getElementById(id);

const showMessage = (text) => {
  const box = $("message");
  box.textContent = text; // textContent, never innerHTML
  box.style.display = text ? "block" : "none";
};

// The address fields only matter in client mode
const syncVisibility = () => {
  $("client-fields").style.display = $("mode-client").checked ? "block" : "none";
};

const init = async () => {
  const cfg = await window.weighwiz.getConfig();

  $(cfg.mode === "server" ? "mode-server" : "mode-client").checked = true;
  $("host").value = cfg.serverHost || "";
  $("port").value = cfg.serverPort || 8080;

  const message = new URLSearchParams(window.location.search).get("message");
  if (message) showMessage(message);

  syncVisibility();
};

$("mode-client").addEventListener("change", syncVisibility);
$("mode-server").addEventListener("change", syncVisibility);

$("save").addEventListener("click", async () => {
  showMessage("");

  const result = await window.weighwiz.saveConfig({
    mode: $("mode-server").checked ? "server" : "client",
    serverHost: $("host").value,
    serverPort: $("port").value,
  });

  if (!result.ok) {
    showMessage(result.error);
    return;
  }

  $("save").disabled = true;
  $("retry").disabled = true;
  showMessage(`Setup saved. ${BRAND} will close now. Open it again from the desktop shortcut.`);
});

$("retry").addEventListener("click", () => window.weighwiz.retry());

init();
