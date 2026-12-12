/* The mock and the real API answer in the same shape: what the mock returns for the B3 areas parses with the shared
   contract schemas the server validates against (api.md §2). */
import { beforeEach, describe, expect, it } from "vitest";
import { ClientWorkspaceSchema, ClientsOverviewSchema, MemberSchema, SetRoleOutSchema, WorkspaceSchema } from "@contentbee/shared/contract";
import { mockApi } from "@/mocks/api";
import { resetDb } from "@/mocks/state";

describe("mock ↔ contract parity (B3 areas)", () => {
  beforeEach(() => resetDb());

  it("members", async () => {
    MemberSchema.array().parse(await mockApi.members.list());
    const invited = MemberSchema.parse(await mockApi.members.invite({ email: "new.person@shop.example", role: "editor", telegram: false }));
    const list = await mockApi.members.list();
    const editor = list.find((m) => m.role === "editor" && !m.invited && m.id !== invited.id)!;
    SetRoleOutSchema.parse(await mockApi.members.setRole(editor.id, "viewer"));
  });

  it("workspace", async () => {
    WorkspaceSchema.parse(await mockApi.workspace.get());
    WorkspaceSchema.parse(await mockApi.workspace.update({ city: "Porto" }));
    WorkspaceSchema.parse(await mockApi.workspace.pause("forever"));
    WorkspaceSchema.parse(await mockApi.workspace.resume());
  });

  it("clients", async () => {
    ClientWorkspaceSchema.array().parse(await mockApi.clients.list());
    expect(ClientsOverviewSchema.parse(await mockApi.clients.overview()).limit).toBeGreaterThan(0);
  });
});
