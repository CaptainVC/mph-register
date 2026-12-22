"use strict";

// Opening a saved bill to read, correct, cancel, undo or restore it.

async function openInvoice(id) {
  const doc = await api(`/api/invoices/${id}`);
  billsState.openInvoice = doc;
  document.querySelectorAll("#invoiceTable tbody tr").forEach((tr) => tr.classList.toggle("selected", tr.dataset.id === String(id)));
  const form = $("invoiceEditor");
  const cancelled = doc.status === "cancelled";
  const billDate = el("input", { type: "date", id: "ie-date" });
  billDate.value = doc.billDate;
  const from = el("input", { type: "date", id: "ie-from" });
  from.value = doc.periodFrom;
  const to = el("input", { type: "date", id: "ie-to" });
  to.value = doc.periodTo;
  const notes = el("input", { type: "text", id: "ie-notes", placeholder: "Note (not printed)" });
  notes.value = doc.notes;
  const message = el("div", { class: "message", id: "ie-message", role: "status" });
  const say = (text, kind) => { message.textContent = text; message.className = `message ${kind || ""}`; };
  let refreshParty = false;
  const grid = billGrid(doc, async () => {
    try {
      Object.assign(doc, await api("/api/billing/compute", { method: "POST", json: doc }));
      say("Not saved yet.", "warn");
      form.dataset.dirty = "1";
    } catch (error) {
      say(error.message, "err");
    }
    grid.refresh();
  }, { readOnly: cancelled });
  const save = el("button", { type: "button", id: "ie-save", text: "Save changes" });
  save.disabled = cancelled;
  save.addEventListener("click", async () => {
    save.disabled = true;
    try {
      const saved = await api(`/api/invoices/${id}`, { method: "PUT", json: { billDate: billDate.value, periodFrom: from.value, periodTo: to.value, notes: notes.value, refreshParty, lines: doc.lines } });
      markSaved(form);
      await refreshInvoices();
      await openInvoice(saved.id);
      toast(`Saved ${saved.invoiceNo}`);
      state.entriesCache.clear();
    } catch (error) {
      say(error.message, "err");
      save.disabled = false;
    }
  });
  const refresh = el("button", { type: "button", class: "secondary", text: "Use latest party details", onclick: () => {
    refreshParty = true;
    form.dataset.dirty = "1";
    say("Party name, address, GSTIN and discount will be refreshed from Masters when you save.", "warn");
  } });
  const print = el("button", { type: "button", class: "secondary", id: "ie-print", text: "Print", onclick: () => openPrint(String(id)) });
  const pdf = el("button", { type: "button", class: "secondary", id: "ie-pdf", text: "Save as PDF", onclick: (e) => downloadPdf([id], e.currentTarget) });
  // One simple Cancel button: if this is the latest app-made bill in the year, it is removed and its number becomes
  // free to reuse; otherwise it is marked CANCELLED so earlier bill numbers stay intact and it can be restored later.
  const canReuseNumber = doc.source === "app" && !!doc.undoSave?.allowed;
  const cancel = el("button", { type: "button", class: "danger", id: "ie-cancel", text: "Cancel this bill", onclick: async () => {
    cancel.disabled = true;
    try {
      const detail = canReuseNumber
        ? `This bill will be removed, its entries will be ready to bill again, and bill number ${doc.invoiceNo} will be free to use for your next bill.${exportNote(id)}`
        : `This bill will be marked CANCELLED (its number stays used) and its entries will be ready to bill again. You can restore it later if needed.${exportNote(id)}`;
      if (!(await showConfirm({
        title: "Cancel this bill",
        message: `Cancel bill ${doc.invoiceNo}?`,
        detail,
        confirmText: "Cancel bill",
        cancelText: "Keep bill",
        tone: "danger",
      }))) return;
      if (canReuseNumber) {
        const result = await api(`/api/invoices/${id}/undo-save`, {
          method: "POST", json: { neverIssued: true, token: doc.undoSave.token },
        });
        markSaved(form);
        await closeDrawer($("invoiceDrawer"));
        billsState.openInvoice = null;
        state.entriesCache.clear();
        await refreshInvoices();
        await refreshBillYears();
        if (billsState.party) await loadCandidates(billsState.party, { force: true });
        else {
          clearBillCache();
          await refreshToBill();
        }
        setBillMessage(`Cancelled ${result.invoiceNo}. Next bill number: ${result.nextSerial}.`, "ok");
      } else {
        await api(`/api/invoices/${id}/cancel`, { method: "POST" });
        markSaved(form);
        state.entriesCache.clear();
        clearBillCache();
        await refreshInvoices();
        await openInvoice(id);
        toast(`Cancelled ${doc.invoiceNo}`);
      }
    } catch (error) {
      if ($("invoiceDrawer").open) say(error.message, "err");
      else await showAlert({
        title: "Could not refresh bills",
        message: error.message,
        detail: "The bill was cancelled. Reopen Bills to refresh the lists.",
        tone: "danger",
      });
    } finally {
      cancel.disabled = false;
    }
  } });
  const releaseImport = el("button", { type: "button", class: "danger", id: "ie-release-import", text: "Undo import & release number", onclick: async () => {
    releaseImport.disabled = true;
    try {
      if (form.dataset.dirty) {
        say("Save or discard your changes before releasing this number.", "warn");
        return;
      }
      if (!(await showConfirm({
        title: "Undo imported bill",
        message: `Release bill number ${doc.invoiceNo}?`,
        detail: "The bill will be removed from the app and cannot be restored here. Linked entries not billed elsewhere can be billed again. The number can be reused; you may need to type it manually. Your Excel file will not change, and the same unchanged file cannot be imported again. Only continue if this bill was never issued to a customer, reported for GST, or given an IRN.",
        confirmText: "Never issued - release number",
        cancelText: "Keep bill",
        tone: "danger",
      }))) return;
      const result = await api(`/api/invoices/${id}/undo-save`, {
        method: "POST", json: { neverIssued: true, token: doc.undoSave.token },
      });
      markSaved(form);
      await closeDrawer($("invoiceDrawer"));
      billsState.openInvoice = null;
      await afterBulkChange();
      toast(`Released ${result.invoiceNo}. Next bill number: ${result.nextSerial}.`);
    } catch (error) {
      if ($("invoiceDrawer").open) say(error.message, "err");
      else await showAlert({
        title: "Could not refresh bills",
        message: error.message,
        detail: "The imported bill was removed. Reopen Bills to refresh the lists.",
        tone: "danger",
      });
    } finally {
      releaseImport.disabled = false;
    }
  } });
  releaseImport.disabled = !doc.undoSave?.allowed;
  const restore = el("button", { type: "button", id: "ie-restore", text: "Restore this bill", onclick: async () => {
    restore.disabled = true;
    try {
      if (!(await showConfirm({
        title: "Restore this bill",
        message: `Restore bill ${doc.invoiceNo}?`,
        detail: "The bill becomes saved again and its entries are marked billed on it.",
        confirmText: "Restore bill",
        cancelText: "Keep cancelled",
      }))) return;
      await api(`/api/invoices/${id}/restore`, { method: "POST" });
      state.entriesCache.clear();
      clearBillCache();
      await refreshInvoices();
      await openInvoice(id);
      toast(`Restored ${doc.invoiceNo}`);
    } catch (error) {
      say(error.message, "err");
    } finally {
      restore.disabled = !doc.restore?.allowed;
    }
  } });
  restore.disabled = !doc.restore?.allowed;
  const close = el("button", { type: "button", class: "ghost", text: "Close", onclick: () => closeDrawer($("invoiceDrawer")) });
  drawerForm(form, {
    key: `invoice:${id}`,
    title: `${doc.invoiceNo} — ${doc.partyName}${cancelled ? " — CANCELLED" : ""}`,
    subtitle: `${doc.address} ${doc.state} · GSTIN ${doc.gstin || "none"}${doc.source === "excel" ? " · imported from Excel" : ""}`,
    body: [
      section("Dates", [fieldsGrid([field("Bill date", billDate), field("Period from", from), field("Period to", to), field("Note (not printed)", notes)], 4)]),
      section("Lines", [grid.node]),
      ...(cancelled && doc.restore ? [el("p", {
        class: doc.restore.allowed ? "muted" : "message err", id: "ie-restore-help",
        text: doc.restore.reason || "Restoring puts the bill back as saved and marks its entries billed on it again.",
      })] : []),
    ],
    actions: cancelled
      ? [restore, print, pdf, ...(doc.source === "excel" ? [releaseImport] : []), close]
      : [save, refresh, print, pdf, cancel, ...(doc.source === "excel" ? [releaseImport] : []), close],
  });
  form.querySelector(".drawer-foot").append(message);
  form.querySelector(".drawer-foot .form-message")?.remove();
  if (cancelled) form.querySelectorAll(".drawer-body input").forEach((i) => { i.disabled = true; });
  openDrawer($("invoiceDrawer"));
}
