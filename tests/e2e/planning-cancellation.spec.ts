import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("cancelled content can be read and restored to awaiting a date", async ({ page, request }) => {
  const enabled = await request.post("/api/microvac/plugins/bundled/enable", { data: { name: "@microvac/plugin-publications" } });
  expect([200, 201, 409]).toContain(enabled.status());
  const companyResponse = await request.post("/api/companies", { data: { name: `Planning cancellation ${randomUUID()}` } });
  expect(companyResponse.ok()).toBe(true);
  const company = await companyResponse.json();
  const base = `/api/companies/${company.id}/publications`;
  const created = await request.post(base, { data: { type: "linkedin_text", content: { text: "A publication to cancel and restore" } } });
  expect(created.ok()).toBe(true);
  let publication = await created.json();
  for (const action of ["start-validation", "approve"]) {
    const response = await request.post(`${base}/${publication.id}/${action}`, { data: { expectedVersion: publication.version } });
    expect(response.ok()).toBe(true);
    publication = await response.json();
  }
  await page.goto(`/${company.issuePrefix}/planning`);
  const awaiting = page.getByTestId("planning-section-awaiting-date");
  await expect(awaiting).toContainText("A publication to cancel and restore");
  await awaiting.getByRole("button", { name: /Cancel publication|Annuler la publication/ }).click();
  const cancelled = page.getByTestId("planning-section-cancelled");
  await expect(cancelled).toContainText("A publication to cancel and restore");
  await cancelled.getByRole("button", { name: /Restore|Rétablir/ }).click();
  await expect(awaiting).toContainText("A publication to cancel and restore");
  const restored = await (await request.get(`${base}/${publication.id}`)).json();
  expect(restored.status).toBe("send_authorization");
  expect(restored.scheduledAt).toBeNull();
});
