import { describe, expect, it } from "vitest";
import { groupProjectsByCompany } from "./project-order";

describe("groupProjectsByCompany", () => {
  it("groups projects by accessible company and omits empty companies", () => {
    const companies = [
      { id: "company-1", name: "One" },
      { id: "company-2", name: "Two" },
      { id: "company-3", name: "No projects" },
    ];
    const projects = [
      { id: "project-2", companyId: "company-2" },
      { id: "project-1", companyId: "company-1" },
      { id: "project-3", companyId: "company-1" },
      { id: "orphan", companyId: "not-accessible" },
    ];

    expect(groupProjectsByCompany(projects, companies)).toEqual([
      { company: companies[0], projects: [projects[1], projects[2]] },
      { company: companies[1], projects: [projects[0]] },
    ]);
  });
});
