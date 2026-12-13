import { describe, expect, it } from "vitest";
import { MemoryRepository } from "@/src/db/memory";
import { removeVaultItem } from "@/src/mini/service";

describe("vault asset deletion", () => {
  it("waits for R2 deletion before deleting the vault record", async () => {
    const repo = new MemoryRepository();
    const asset = await repo.addAsset({
      lineUserId: "U1",
      kind: "image",
      filename: "line-image.jpg",
      blobPathname: "tuidui/U1/line-image.jpg",
    });
    const events: string[] = [];
    const deleteAsset = repo.deleteAsset.bind(repo);
    repo.deleteAsset = async (...args) => {
      events.push("database");
      return deleteAsset(...args);
    };

    const result = await removeVaultItem(repo, "U1", asset.id, "asset", {
      async remove(pathname) {
        events.push(`r2:${pathname}`);
        return true;
      },
    });

    expect(result).toEqual({ ok: true });
    expect(events).toEqual(["r2:tuidui/U1/line-image.jpg", "database"]);
    expect(await repo.listAssets("U1")).toHaveLength(0);
  });

  it("keeps the vault record when R2 reports a deletion failure", async () => {
    const repo = new MemoryRepository();
    const asset = await repo.addAsset({
      lineUserId: "U1",
      kind: "image",
      blobPathname: "tuidui/U1/line-image.jpg",
    });

    const result = await removeVaultItem(repo, "U1", asset.id, "asset", {
      async remove() {
        return false;
      },
    });

    expect(result).toHaveProperty("error");
    expect(await repo.listAssets("U1")).toHaveLength(1);
  });

  it("keeps the vault record when the R2 request throws", async () => {
    const repo = new MemoryRepository();
    const asset = await repo.addAsset({
      lineUserId: "U1",
      kind: "file",
      blobPathname: "tuidui/U1/report.pdf",
    });

    const result = await removeVaultItem(repo, "U1", asset.id, "asset", {
      async remove() {
        throw new Error("R2 unavailable");
      },
    });

    expect(result).toHaveProperty("error");
    expect(await repo.listAssets("U1")).toHaveLength(1);
  });

  it("deletes database-only notes without calling R2", async () => {
    const repo = new MemoryRepository();
    const note = await repo.addAsset({
      lineUserId: "U1",
      kind: "note",
      title: "note",
      summary: "note content",
    });

    const result = await removeVaultItem(repo, "U1", note.id, "asset", {
      async remove() {
        throw new Error("R2 should not be called for notes");
      },
    });

    expect(result).toEqual({ ok: true });
    expect(await repo.listAssets("U1")).toHaveLength(0);
  });
});
