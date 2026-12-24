import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../lib/i18n'
import { useServerLinks } from '../lib/server-links'
import { useEffect, useMemo, useState } from "react";
import { useStore } from "../store";
import type { NoteContent, NoteMeta } from "@shared/ipc";
import { backlinksForNote } from "../lib/wikilinks";
import { countWords } from "../lib/word-count";
import { setHoveredLink, useHoveredLinkStore } from "../lib/hovered-link";
import {
  cloudSyncAttentionLabel,
  cloudSyncAttentionIsSettingsOnly,
  cloudVaultRemovalLabel,
  cloudVaultRemovalMessage,
  connectCloudAccountFromStatusBar,
  formatRelativeSyncTime,
  openCloudConflictReview,
  openCloudSettingsConflictPrompt,
  resolvableCloudConflictCount,
  syncCloudVaultWithStatus,
  type CloudSyncPhase,
  useCloudSyncStatusStore,
} from "../lib/cloud-auto-sync";
import { requestSettingsTarget } from "../lib/settings-navigation";

/**
 * Footer strip showing quick stats for the active note: backlinks,
 * word count, character count, and estimated read time. Modelled on
 * the Obsidian status bar.
 *
 * Backlinks use the `wikilinks` field populated by the main process
 * on every `readMeta` call, so we don't need to re-scan note bodies
 * at render time.
 */
export function StatusBar({ note }: { note: NoteContent | null }): JSX.Element {
  useLiveLocale()

  const notes = useStore((s) => s.notes);
  const cursorPosition = useStore((s) => s.editorCursorPosition);

  const { words, characters, minutes } = useMemo(() => {
    const body = note?.body ?? "";
    const w = countWords(body);
    const c = body.length;
    const m = Math.max(1, Math.round(w / 200));
    return { words: w, characters: c, minutes: m };
  }, [note?.body]);

  // Backlinks depend only on the active note's *path* and the vault's
  // wikilink metadata, never on the note body. backlinksForNote resolves the
  // vault's links once per notes array, so a note switch is a map lookup
  // (#880). Keying the memo on `note.path` (instead of the whole `note`
  // object, which changes on every keystroke) keeps even that lookup off the
  // typing hot path while producing an identical count.
  const serverBacklinks = useServerLinks("backlinks", note?.path)
  const localBacklinks = useMemo(() => {
    if (!note) return 0;
    return backlinksForNote(notes as NoteMeta[], note).length;
  }, [note?.path, notes]);

  const backlinks = window.zen?.getLinks ? (serverBacklinks.error ? "?" : new Set(serverBacklinks.links.filter((r) => r.source !== note?.path).map((r) => r.source)).size) : localBacklinks

  // The target of the link the mouse is over (browser-style), shown on the left.
  const hoveredLink = useHoveredLinkStore((s) => s.href);

  // A target belongs to the note it was hovered in. The preview root stays
  // mounted across a note switch, so nothing else clears it when the note
  // changes under a resting pointer, or after a tap on a touch screen, which
  // synthesizes mousemove but never mouseleave. Keyed on the path, not the
  // note object: typing must not blank a hover. (#820)
  useEffect(() => {
    setHoveredLink(null);
  }, [note?.path]);

  return (
    <div
      data-editor-status
      className="zn-status-bar justify-between"
    >
      <span
        data-hovered-link
        className="min-w-0 flex-1 truncate font-mono text-ink-400"
        title={hoveredLink ?? undefined}
      >
        {hoveredLink}
      </span>
      <div className="flex shrink-0 items-center gap-2 sm:gap-5">
        <CloudSyncStatus separated={note !== null} />
        {note && (
          <>
            <Stat className="hidden lg:inline">
              {backlinks} {backlinks === 1 ? "backlink" : "backlinks"}
            </Stat>
            <Stat className="hidden lg:inline">
              {words.toLocaleString()} {words === 1 ? "word" : "words"}
            </Stat>
            <Stat className="hidden lg:inline">
              {characters.toLocaleString()} {tr('editor.characters')}
            </Stat>
            <Stat className="hidden lg:inline">{minutes} {tr('editor.minRead')}</Stat>
            {cursorPosition && (
              <span
                data-editor-position
                className="hidden tabular-nums lg:inline"
                title={tr('editor.line0Column1', {0: cursorPosition.line, 1: cursorPosition.column})}
              >
                {tr('editor.ln')} {cursorPosition.line}{tr('editor.col')} {cursorPosition.column}
              </span>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function CloudSyncStatus({
  separated,
}: {
  separated: boolean;
}): JSX.Element | null {
  useLiveLocale()

  const phase = useCloudSyncStatusStore((state) => state.phase);
  const vaultName = useCloudSyncStatusStore((state) => state.vaultName);
  const lastSyncedAt = useCloudSyncStatusStore((state) => state.lastSyncedAt);
  const error = useCloudSyncStatusStore((state) => state.error);
  const errorKind = useCloudSyncStatusStore((state) => state.errorKind);
  const lastSummary = useCloudSyncStatusStore((state) => state.lastSummary);
  const settingsOnly = useCloudSyncStatusStore(cloudSyncAttentionIsSettingsOnly);
  const settingsQuestionWaiting = useCloudSyncStatusStore(
    (state) => state.settingsConflict !== null,
  );
  const removedVault = useCloudSyncStatusStore((state) => state.removedVault);
  const setSettingsOpen = useStore((state) => state.setSettingsOpen);
  const [now, setNow] = useState(() => Date.now());
  const resolvableConflictCount = resolvableCloudConflictCount(lastSummary);
  const hasResolvableConflict = resolvableConflictCount > 0;

  useEffect(() => {
    if (phase === "hidden" || lastSyncedAt === null) return undefined;
    const interval = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(interval);
  }, [lastSyncedAt, phase]);

  if (phase === "hidden") return null;

  // A device whose Cloud vault went away is unlinked without having chosen
  // to be, so it reads as needing the person, in the attention tone and
  // phase. The phone shells hide this row except while Cloud needs the
  // person, and in the plain unlinked phase a phone said nothing at all
  // while its sync had stopped.
  const removal = phase === "unlinked" ? removedVault : null;
  // Signed out because Cloud refused this device: the same, it stopped
  // syncing without the person choosing to.
  const signedOut = phase === "disconnected" && errorKind === "signed-out";
  const shownPhase = removal || signedOut ? "attention" : phase;

  const label = removal
    ? cloudVaultRemovalLabel(removal)
    : phase === "disconnected"
      ? error
        ? errorKind === "signed-out"
          ? tr('editor.signedOutOfCloud')
          : tr('editor.signInDidnTStart')
        : tr('editor.zennotesCloud')
      : phase === "connecting"
        ? tr('editor.connectingToCloud')
        : phase === "unlinked"
          ? tr('editor.cloudConnected')
          : phase === "syncing"
            ? tr('editor.syncing')
            : phase === "attention"
              ? hasResolvableConflict
                ? `${resolvableConflictCount} ${resolvableConflictCount === 1 ? "file needs" : "files need"} review`
                : settingsOnly
                  ? tr('editor.settingsNeedReview')
                  : (cloudSyncAttentionLabel(lastSummary) ?? tr('editor.syncIncomplete'))
              : phase === "error"
                ? errorKind === "offline"
                  ? tr('editor.canTReachCloud')
                  : tr('editor.syncFailed')
                : lastSyncedAt === null
                  ? tr('editor.cloudReady')
                  : tr('editor.synced0', {0: formatRelativeSyncTime(lastSyncedAt, now)});
  const title = removal
    ? cloudVaultRemovalMessage(removal)
    : phase === "disconnected"
      ? (error ?? tr('editor.connectThisVaultToZenNotesCloud'))
      : phase === "connecting"
        ? tr('editor.finishSigningInInYourBrowser')
        : phase === "unlinked"
          ? tr('editor.chooseTheCloudVaultThisDeviceShould')
          : phase === "attention"
            ? (error ?? tr('editor.someChangesDidnTSyncOpenSettings'))
            : phase === "error"
              ? `${error ?? tr('editor.syncDidnTFinish')} Click to retry.`
              : phase === "syncing"
                ? tr('editor.syncing0', {0: vaultName ?? "this vault"})
                : `${vaultName ?? tr('editor.cloudVault')} is connected. Click to sync now.`;
  const statusTone =
    shownPhase === "error"
      ? "text-danger"
      : shownPhase === "attention"
        ? "text-warning"
        : shownPhase === "ready" || shownPhase === "unlinked"
          ? "text-success"
          : shownPhase === "disconnected"
            ? "text-ink-500"
            : "text-accent";
  // Files waiting on a decision outrank every other action: the queue stays
  // one click away even while the next run is in flight, because those runs
  // cannot finish the waiting file anyway.
  const actionLabel =
    phase === "disconnected"
      ? error && errorKind !== "signed-out"
        ? tr('editor.retry')
        : tr('settings.connect')
      : phase === "unlinked"
        ? removal
          ? tr('editor.review')
          : tr('editor.setUp')
        : hasResolvableConflict
          ? tr('editor.reviewNow')
          : phase === "attention"
            ? tr('editor.review')
            : phase === "error"
              ? tr('editor.retry')
              : tr('editor.syncNow');
  const showAction =
    hasResolvableConflict || (phase !== "syncing" && phase !== "connecting");

  const openCloudSettings = (): void => {
    requestSettingsTarget("cloud");
    setSettingsOpen(true);
  };

  const runCloudAction = (): void => {
    if (phase === "disconnected") {
      void connectCloudAccountFromStatusBar().catch(() => undefined);
      return;
    }
    if (phase === "unlinked") {
      openCloudSettings();
      return;
    }
    if (hasResolvableConflict) {
      openCloudConflictReview();
      return;
    }
    if (settingsOnly) {
      // The prompt is where the settings decision is made; Settings only
      // repeats the question.
      openCloudSettingsConflictPrompt();
      return;
    }
    if (phase === "attention") {
      openCloudSettings();
      return;
    }
    void syncCloudVaultWithStatus().catch(() => undefined);
  };

  return (
    <div
      className={[
        "inline-flex items-center gap-1.5 whitespace-nowrap",
        hasResolvableConflict
          ? "rounded-lg border border-warning/30 bg-warning/10 px-2 py-0.5"
          : "",
        separated ? "sm:border-r sm:border-paper-300/70 sm:pr-5" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {/* Stable hooks for the phone shells, which style this bar from outside
          (the iPhone shows it only while Cloud needs the user). The phase alone
          cannot hold a row steady: every run passes through ready and syncing,
          while a waiting decision stays until it is made. */}
      <span
        data-cloud-sync-status
        data-cloud-sync-phase={shownPhase}
        data-cloud-sync-review={
          hasResolvableConflict || settingsQuestionWaiting ? "" : undefined
        }
        role="status"
        title={title}
        className={`inline-flex items-center gap-1.5 font-medium ${statusTone}`}
      >
        <CloudStatusIcon phase={shownPhase} />
        <span className="tabular-nums">{label}</span>
      </span>
      {showAction && (
        <>
          <span aria-hidden="true" className="text-ink-300">
            ·
          </span>
          <button
            type="button"
            data-cloud-sync-action
            title={title}
            aria-label={`${actionLabel}: ${title}`}
            onClick={runCloudAction}
            className="-my-1 rounded-md px-2 py-1 font-normal text-ink-500 transition-colors hover:bg-paper-200/60 hover:text-ink-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            {actionLabel}
          </button>
        </>
      )}
    </div>
  );
}

function CloudStatusIcon({
  phase,
}: {
  phase: Exclude<CloudSyncPhase, "hidden">;
}): JSX.Element {
  if (phase === "syncing" || phase === "connecting") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="none"
        className="h-3.5 w-3.5 animate-spin"
      >
        <path
          d="M16.5 10a6.5 6.5 0 1 1-1.9-4.6M16.5 3.8v4h-4"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (phase === "error" || phase === "attention") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="none"
        className="h-3.5 w-3.5"
      >
        <circle cx="10" cy="10" r="7" stroke="currentColor" strokeWidth="1.6" />
        <path
          d="M10 6.5v4.2M10 13.8v.1"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (phase === "disconnected" || phase === "unlinked") {
    return (
      <svg
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="none"
        className="h-3.5 w-3.5"
      >
        <path
          d="M5.3 15.5h9.2a3 3 0 0 0 .5-5.95 4.7 4.7 0 0 0-8.9-1.3 3.6 3.6 0 0 0-.8 7.25Z"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      fill="none"
      className="h-3.5 w-3.5"
    >
      <circle cx="10" cy="10" r="7" stroke="currentColor" strokeWidth="1.6" />
      <path
        d="m6.8 10 2.1 2.1 4.4-4.5"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Stat({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}): JSX.Element {
  return <span className={`tabular-nums ${className}`.trim()}>{children}</span>;
}
