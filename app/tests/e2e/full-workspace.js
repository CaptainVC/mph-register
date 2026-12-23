// Full-app scenarios must also run by themselves on a fresh server, without writing a shared display preference.
module.exports = async function openFullWorkspace(page, base) {
  await page.route("**/api/info", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), fullWorkspace: true, showNewEntry: true } });
  });
  await page.goto(base);
};
