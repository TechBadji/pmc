import { beforeEach, describe, expect, it } from "vitest";
import { clearAllDrafts, readDraft, removeDraft, writeDraft } from "@/utils/drafts";

describe("drafts", () => {
  beforeEach(() => sessionStorage.clear());

  it("garde un brouillon par compte et par formulaire", () => {
    writeDraft(1, "enps:3", { score: 8 }, 1000);
    expect(readDraft(1, "enps:3")).toEqual({ value: { score: 8 }, savedAt: 1000 });
    expect(readDraft(2, "enps:3")).toBeNull();
    expect(readDraft(1, "enps:4")).toBeNull();
  });

  it("supprime un brouillon, et tous à la déconnexion sans toucher au reste", () => {
    writeDraft(1, "a", 1);
    writeDraft(1, "b", 2);
    sessionStorage.setItem("idpmc_session_expired", "1");
    removeDraft(1, "a");
    expect(readDraft(1, "a")).toBeNull();
    clearAllDrafts();
    expect(readDraft(1, "b")).toBeNull();
    expect(sessionStorage.getItem("idpmc_session_expired")).toBe("1");
  });

  it("un brouillon illisible est ignoré", () => {
    sessionStorage.setItem("idpmc_draft:1:x", "{oops");
    expect(readDraft(1, "x")).toBeNull();
  });
});
