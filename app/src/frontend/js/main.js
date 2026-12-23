"use strict";

// Starts the app once every shared script above has loaded.

async function start() {
  try {
    await Promise.all([refreshInfo(), loadMasters()]);
    $("importMonth").value = "";
    const home = state.info.showNewEntry ? "entry" : "register";
    await switchView(home);
    if (home === "entry") $("party").focus();
    requestAnimationFrame(() => document.documentElement.classList.add("ready"));
    renderUpdateMenu();
    announceUpdate(state.info);
    checkForUpdates(false);
    loadRollback();
  } catch (error) {
    showFatal(error);
  }
}

async function prepareEntry() {
  if (!$("entryDate").value) await Promise.all([resetForm({ keepDate: false }), refreshRecent()]);
}

start();
