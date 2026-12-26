import { setLocale } from '@shared/i18n'
import { beforeEach as useEnglish, afterEach as restoreLocale } from 'vitest'
useEnglish(()=>setLocale('en-US'))
restoreLocale(()=>setLocale('zh-CN'))
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_VAULT_SETTINGS, type AssetMeta, type FolderEntry, type NoteFolder, type NoteMeta } from "@shared/ipc";
import { buildSidebarTrees, getPublishedNoteContextMenuItems } from "./Sidebar";

describe("published note context menu items", () => {
  it("offers publishing for a private note", async () => {
    const onManage = vi.fn();
    const onUnpublish = vi.fn();

    const items = getPublishedNoteContextMenuItems({
      published: false,
      onManage,
      onUnpublish,
    });

    expect(items.map((item) => item.label)).toEqual(["Publish note…"]);
    await items[0]?.onSelect?.();
    expect(onManage).toHaveBeenCalledOnce();
    expect(onUnpublish).not.toHaveBeenCalled();
  });

  it("offers management and unpublishing for a public note", async () => {
    const onManage = vi.fn();
    const onUnpublish = vi.fn();

    const items = getPublishedNoteContextMenuItems({
      published: true,
      onManage,
      onUnpublish,
    });

    expect(items.map((item) => item.label)).toEqual([
      "Manage published note…",
      "Unpublish note",
    ]);
    expect(items[1]?.danger).toBe(true);
    await items[1]?.onSelect?.();
    expect(onUnpublish).toHaveBeenCalledOnce();
  });
});

function makeNote(folder: NoteFolder, path: string): NoteMeta {
  return {
    path,
    title: path.split("/").pop()?.replace(/\.md$/i, "") ?? path,
    folder,
    createdAt: 1,
    updatedAt: 1,
    siblingOrder: 0,
    excerpt: "",
  } as NoteMeta;
}

function makeFolder(folder: NoteFolder, subpath: string): FolderEntry {
  return { folder, subpath, siblingOrder: 0 };
}

describe("buildSidebarTrees empty-folder pruning order", () => {
  it("prunes folders that only contain hidden index.md, log.md, or date notes across all roots", () => {
    const settings = {
      ...DEFAULT_VAULT_SETTINGS,
      primaryNotesLocation: "inbox" as const,
      dailyNotes: {
        ...DEFAULT_VAULT_SETTINGS.dailyNotes,
        enabled: true,
        directory: "Daily",
      },
    };
    const notes: NoteMeta[] = [
      makeNote("inbox", "inbox/only-index/index.md"),
      makeNote("inbox", "inbox/nested/deep/LOG.md"),
      makeNote("inbox", "inbox/nested/sibling/index.md"),
      makeNote("inbox", "inbox/mixed/index.md"),
      makeNote("inbox", "inbox/mixed/real.md"),
      makeNote("inbox", "inbox/Daily/2026-12-26.md"),
      makeNote("inbox", "inbox/Daily/index.md"),
      makeNote("inbox", "inbox/asset-dir/index.md"),
      makeNote("quick", "quick/hidden-only/index.md"),
      makeNote("archive", "archive/hidden-only/log.md"),
      makeNote("trash", "trash/hidden-only/index.md"),
    ];
    const allFolders: FolderEntry[] = [
      makeFolder("inbox", "only-index"),
      makeFolder("inbox", "nested"),
      makeFolder("inbox", "nested/deep"),
      makeFolder("inbox", "nested/sibling"),
      makeFolder("inbox", "mixed"),
      makeFolder("inbox", "Daily"),
      makeFolder("inbox", "asset-dir"),
      makeFolder("inbox", "truly-empty"),
      makeFolder("quick", "hidden-only"),
      makeFolder("archive", "hidden-only"),
      makeFolder("trash", "hidden-only"),
    ];
    const assetFiles: AssetMeta[] = [
      { path: "inbox/asset-dir/diagram.png", name: "diagram.png", siblingOrder: 0 } as AssetMeta,
    ];

    const hidden = buildSidebarTrees({
      notes,
      allFolders,
      assetFiles,
      vaultSettings: settings,
      showIndexDocs: false,
      showEmptyFolders: false,
    });
    expect(hidden.inbox.children.map((c) => c.subpath).sort()).toEqual(["asset-dir", "mixed"]);
    expect(hidden.inbox.children.find((c) => c.subpath === "mixed")?.notes.map((n) => n.path)).toEqual([
      "inbox/mixed/real.md",
    ]);
    expect(hidden.inbox.children.find((c) => c.subpath === "asset-dir")?.assets.map((a) => a.path)).toEqual([
      "inbox/asset-dir/diagram.png",
    ]);
    expect(hidden.quick.children).toEqual([]);
    expect(hidden.archive.children).toEqual([]);
    expect(hidden.trash.children).toEqual([]);

    // Selecting a folder emptied by hidden index.md still prunes it, whereas a
    // genuinely empty revealed folder (vault.reveal) remains targetable.
    const revealedHidden = buildSidebarTrees({
      notes,
      allFolders,
      assetFiles,
      vaultSettings: settings,
      showIndexDocs: false,
      showEmptyFolders: false,
      revealedFolder: { folder: "inbox", subpath: "only-index" },
    });
    expect(revealedHidden.inbox.children.map((c) => c.subpath).sort()).toEqual(["asset-dir", "mixed"]);

    const revealedEmpty = buildSidebarTrees({
      notes,
      allFolders,
      assetFiles,
      vaultSettings: settings,
      showIndexDocs: false,
      showEmptyFolders: false,
      revealedFolder: { folder: "inbox", subpath: "truly-empty" },
    });
    expect(revealedEmpty.inbox.children.map((c) => c.subpath).sort()).toEqual([
      "asset-dir",
      "mixed",
      "truly-empty",
    ]);

    // Showing index docs keeps folders that contain index.md / log.md while still hiding empty dirs.
    const withIndex = buildSidebarTrees({
      notes,
      allFolders,
      assetFiles,
      vaultSettings: settings,
      showIndexDocs: true,
      showEmptyFolders: false,
    });
    expect(withIndex.inbox.children.map((c) => c.subpath).sort()).toEqual([
      "Daily",
      "asset-dir",
      "mixed",
      "nested",
      "only-index",
    ]);
    expect(withIndex.quick.children.map((c) => c.subpath)).toEqual(["hidden-only"]);
    expect(withIndex.archive.children.map((c) => c.subpath)).toEqual(["hidden-only"]);
    expect(withIndex.trash.children.map((c) => c.subpath)).toEqual(["hidden-only"]);

    // Showing empty folders preserves truly-empty, while still pruning empty date-note folder spines.
    const withEmpty = buildSidebarTrees({
      notes,
      allFolders,
      assetFiles,
      vaultSettings: settings,
      showIndexDocs: false,
      showEmptyFolders: true,
    });
    expect(withEmpty.inbox.children.map((c) => c.subpath).sort()).toEqual([
      "asset-dir",
      "mixed",
      "nested",
      "only-index",
      "truly-empty",
    ]);
  });
});
