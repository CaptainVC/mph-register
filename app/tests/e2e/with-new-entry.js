// Enable manual entry for this page without changing other tests' saved display preferences.
module.exports = async function openWithNewEntry(page, base) {
  await page.route("**/api/info", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), showNewEntry: true } });
  });
  await page.goto(base);
};
