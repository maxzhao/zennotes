import { t as tr } from '@shared/i18n'
import { useI18n as useLiveLocale } from '../lib/i18n'
import {createContext, useContext} from 'react'
import { normalizePrefs } from '../store'
import { parseHidden, parsePosition, parseSize, parseStyle } from '../lib/activity-bar-prefs'
import { normalizeChatDisplayPrefs, DEFAULT_CHAT_DISPLAY_PREFS } from './sessions/chat-display-prefs'
import { localePreference } from '@shared/i18n'
import { useI18n } from '../lib/i18n'
import {SignOut} from './SignOut'
import {usePreferences, workspaceScope, editPreferences, resetPreference, type Scope} from '../lib/server-preferences'
import { useSupervisor } from './supervisor/feed';
import { Channels, DecisionModelPanel, QuotaPanel, Storage } from './supervisor/Settings';
import { ServiceScope } from './supervisor/ServiceScope';
import { Glyph } from './supervisor/Glyph';
import {
  chatDisplayRootProps,
  useChatDisplayPrefs,
  type ChatActionsVisibility,
  type ChatCodeMaxHeight,
  type ChatDensity,
  type ChatMessageStyle,
  type ChatUserAccentStyle,
  type ChatWidthPreset,
} from './sessions/chat-display-prefs';
import {
  ACTIVITY_BAR_POSITION_OPTIONS,
  ACTIVITY_BAR_SIZE_OPTIONS,
  ACTIVITY_BAR_STYLE_OPTIONS,
  useActivityBarPrefs,
} from '../lib/activity-bar-prefs';
import './sessions/sessions.css';
import {
  Component,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  DEFAULT_DAILY_NOTE_LOCALE,
  DEFAULT_DAILY_NOTE_TITLE_PATTERN,
  DEFAULT_DAILY_NOTES_DIRECTORY,
  DEFAULT_WEEKLY_NOTE_LOCALE,
  DEFAULT_WEEKLY_NOTE_TITLE_PATTERN,
  DEFAULT_WEEKLY_NOTES_DIRECTORY,
  DEFAULT_MONTHLY_NOTE_LOCALE,
  DEFAULT_MONTHLY_NOTE_TITLE_PATTERN,
  DEFAULT_MONTHLY_NOTES_DIRECTORY,
} from "@shared/ipc";
import type { VimWrappedLineMotionMode } from "@shared/app-config";
import { HARPER_DIALECTS } from "@shared/harper-settings";
import { harperSupported } from "../lib/harper-runtime";
import { setKeepRunningInTray, useTrayStore } from "../lib/tray-runtime";
import type {
  AppUpdateState,
  CliInstallStatus,
  CliUpdateState,
  NoteFolder,
  RaycastExtensionStatus,
  RemoteWorkspaceProfile,
  RemoteWorkspaceProfileInput,
  VaultSettings,
  VaultTextSearchBackendPreference,
  VaultTextSearchCapabilities,
  VaultTextSearchToolPaths,
} from "@shared/ipc";
import {
  MCP_CLIENTS,
  type McpClientId,
  type McpClientStatus,
  type McpInstructionsPayload,
  type McpServerRuntime,
  type McpServerTokenState,
} from "@shared/mcp-clients";
import { normalizeTasksExcludedFolder } from "@shared/tasks-excluded-folders";
import {
  DEFAULT_TYPST_PREAMBLE_FOLDER as TYPST_PREAMBLE_FOLDER,
  normalizeTypstPreambleFolder,
  resolveTypstPreambleFolder,
} from "@shared/typst-preamble-folder";
import { useStore, refreshCustomThemes, refreshOverrides } from "../store";
import { vaultFolderName } from "../lib/rename-vault";
import {
  WORKFLOW_PRESETS,
  hiddenPresetsInOrder,
} from "@shared/workflows/presets";
import { startWorkflowTutorial } from "../lib/workflow-tutorial-flow";
import type { LineNumberMode, WhichKeyHintMode } from "../store";
import type {
  KeymapDefinition,
  KeymapId,
  KeymapOverrides,
} from "../lib/keymaps";
import {
  findKeymapConflict,
  formatKeymapBinding,
  getDefaultKeymapBinding,
  getKeymapBinding,
  getKeymapDefinitionsByGroup,
  getKeymapDisplay,
  isMacPlatform,
  isUnboundBinding,
  keymapAvailableOnHost,
  sequenceTokenFromEvent,
  shortcutBindingFromEvent,
  UNBOUND_BINDING,
  UNBOUND_LABEL,
} from "../lib/keymaps";
import {
  resolveAuto,
  THEMES,
  type ThemeFamily,
  type ThemeMode,
} from "../lib/themes";
import { customThemeSlugFromId } from "../lib/custom-themes";
import { focusEditorNormalMode } from "../lib/editor-focus";
import { TrashIcon, ExternalIcon } from "./icons";
import {
  customThemeSupportsMode,
  type CustomTheme,
} from "@shared/custom-themes";
import {
  buildTweaksCss,
  isOverrideEnabled,
  TWEAKABLE_TOKENS,
  type Override,
  type TweakableToken,
} from "@shared/overrides";
import { hasSystemFontAccess, listSystemFonts } from "../lib/system-fonts";
import {
  dropdownRectForElement,
  type DropdownRect,
} from "../lib/dropdown-placement";
import {
  DEFAULT_SYSTEM_FOLDER_LABELS,
  getSystemFolderLabel,
} from "../lib/system-folder-labels";
import {
  DEFAULT_FOLDER_PATHS,
  describeSystemFolderPathIssue,
  resolveFolderPath,
} from "@shared/system-folder-paths";
import {
  normalizeDailyNoteLocale,
  normalizeDailyNotesDirectory,
  normalizeDailyNoteTitlePattern,
  normalizeWeeklyNoteLocale,
  normalizeWeeklyNoteTitlePattern,
  normalizeWeeklyNotesDirectory,
  normalizeMonthlyNoteLocale,
  normalizeMonthlyNoteTitlePattern,
  normalizeMonthlyNotesDirectory,
  specificFolderDestination,
} from "../lib/vault-layout";
import { BUILTIN_TEMPLATES } from "@shared/builtin-templates";
import {
  composeTemplateFile,
  findTemplate,
  mergeTemplates,
  templateSettingId,
} from "@shared/template-files";
import { TemplateEditorModal } from "./TemplateEditorModal";
import type { NoteTemplate } from "@bridge-contract/templates";
import {
  getSettingsSearchResults,
  inNavigationOrder,
  type SettingsSearchCategory,
} from "../lib/settings-search";
import { useAppUpdateState } from "../lib/app-update-state";
import { buildVersionReport } from "../lib/version-report";
import { writeClipboardText } from "../lib/clipboard-text";
import {
  getZenBridge,
  type ZenAppInfo,
} from "@zennotes/bridge-contract/bridge";
import companyLogo from "../assets/lumary-labs-logo.svg";
import { confirmApp } from "../lib/confirm-requests";
import { promptApp } from "../lib/prompt-requests";
import { isImeComposing } from "../lib/ime";
import {
  isSettingsFindKey,
  settingsSearchFieldAction,
  settingsSearchStep,
} from "../lib/settings-search-keys";
import { RemoteWorkspaceProfileModal } from "./RemoteWorkspaceProfileModal";
import { Button } from "./ui/Button";
import { trapDialogTab, useDialogFocus } from "./ui/Modal";
import { isTouchPrimaryDevice } from "../lib/cm-vim-ime-guard";
import {
  ignoredKeyTokenFromEvent,
  setIgnoredKeysRecorderActive,
} from "../lib/ignored-keys";
import { CustomCodeLanguagesSettings } from "./CustomCodeLanguagesSettings";
import { TextReplacementsSettings } from "./TextReplacementsSettings";
import { CloudSettings } from "./CloudSettings";
import { DesktopPreference } from './sessions/desktop'
import { consumeSettingsTarget } from "../lib/settings-navigation";
import { normalizeApplicationSchemes } from "@shared/application-links";
import {
  extensionSettingPrefKey,
  localizedSettingText,
  resolveExtensionSetting,
} from "@shared/extension-settings";
import type {
  ExtensionSettingField,
  ExtensionSettingGroup,
} from "@zennotes/bridge-contract/extensions";
import {
  activateExtensionSettings,
  useExtensions,
  type Extension,
  type ExtensionSettingsComponentProps,
} from "./ExtensionHost";

type SettingsCategoryId =
  | "channels"
  | "quota"
  | "storage"
  | "extensions"
  | "chat"
  | "notifications"
  | "appearance"
  | "editor"
  | "keymaps"
  | "tasks"
  | "typography"
  | "vault"
  | "cloud"
  | "templates"
  | "mcp"
  | "cli"
  | "about";

type ResolvedVaultTextSearchBackend = "builtin" | "ripgrep" | "fzf";

type SettingsSectionId = "look" | "editing" | "vault" | "system";

/** A focused sub-screen within a dense category (e.g. Vault → Location/Folders/Remote). */
interface SettingsSubTab {
  id: string;
  title: string;
  /** Shown in the modal header while this sub-tab is active, so the summary
   *  stays accurate as you move between sub-tabs. Falls back to the category
   *  description when omitted. */
  description?: string;
  /** Search-item ids that live on this sub-tab, so search-jump can open the right one. */
  searchIds?: string[];
  content: JSX.Element;
}

interface SettingsCategory extends SettingsSearchCategory<SettingsCategoryId> {
  id: SettingsCategoryId;
  title: string;
  description: string;
  keywords: string[];
  /** A category renders either a single `content` pane or a set of `subTabs`. */
  content?: JSX.Element;
  subTabs?: SettingsSubTab[];
}

/** Compact stroke icon used in the grouped settings rail. */
export const PreferenceScope = createContext<Scope>('global')
const preferenceKeys: Record<string,string> = {
  "chat-width-preset": "widthPreset",
  "chat-density": "density",
  "chat-font-size": "fontSize",
  "chat-line-height": "lineHeight",
  "chat-message-style": "messageStyle",
  "chat-user-accent": "userAccentStyle",
  "chat-role-headers": "showRoleHeaders",
  "chat-turn-numbers": "showTurnNumbers",
  "chat-turn-dividers": "showTurnDividers",
  "chat-code-font-size": "codeFontSize",
  "chat-code-wrap": "codeWrap",
  "chat-code-max-height": "codeMaxHeight",
  "chat-render-mermaid": "renderMermaid",
  "chat-actions-visibility": "actionsVisibility",
  "chat-auto-expand-tools": "autoExpandTools",
  "chat-auto-collapse-composer": "autoCollapseComposer",
  "window-title-bar": "showWindowTitleBar",
  "dark-sidebar": "darkSidebar",
  "sidebar-arrows": "showSidebarChevrons",
  "nested-tags": "nestedTags",
  "pdf-export-use-theme": "pdfExportUseTheme",
  "vim-mode": "vimMode",
  "wrapped-line-motions": "vimWrappedLineMotions",
  "vim-insert-escape": "vimInsertEscape",
  "vim-yank-to-clipboard": "vimYankToClipboard",
  "vim-block-ime-in-normal-mode": "vimBlockImeInNormalMode",
  "scroll-off": "editorScrollOff",
  "leader-key-hints": "whichKeyHints",
  "leader-hint-behavior": "whichKeyHintMode",
  "leader-hint-duration": "whichKeyHintTimeoutMs",
  "search-tagged-blocks": "searchTaggedBlocks",
  "vault-text-search-backend": "vaultTextSearchBackend",
  "external-application-links": "externalApplicationSchemes",
  "live-preview": "livePreview",
  "render-tables": "renderTablesInLivePreview",
  "completed-task-style": "completedTaskStyle",
  "math-renderer": "mathRenderer",
  "math-font-scale": "mathFontScale",
  "typst-tag-preambles": "typstTagPreambles",
  "harper-enabled": "harperEnabled",
  "harper-dialect": "harperDialect",
  "loose-math-delimiters": "looseMathDelimiters",
  "default-view-mode": "defaultPaneMode",
  "keep-view-mode": "keepViewModeAcrossNotes",
  "keep-panels": "keepPanelsAcrossNotes",
  "persist-undo-history": "persistUndoHistory",
  "sync-title-heading-on-rename": "syncTitleHeadingOnRename",
  "markdown-overrides": "markdownSnippets",
  "heading-level-labels": "showHeadingLevelLabels",
  "editor-tab-size": "editorTabSize",
  "list-indent-guides": "listIndentGuides",
  "link-popover-on-hover": "linkPopoverOnHover",
  "auto-pairs": "autoPairs",
  "auto-pair-quotes-in-prose": "autoPairQuotesInProse",
  "note-tabs": "tabsEnabled",
  "wrap-note-tabs": "wrapTabs",
  "word-wrap": "wordWrap",
  "cursor-blink": "cursorBlink",
  "smooth-preview-scroll": "previewSmoothScroll",
  "pdfs-in-edit-mode": "pdfEmbedInEditMode",
  "time-format": "timeFormat",
  "date-titled-quick-notes": "quickNoteDateTitle",
  "quick-note-prefix": "quickNoteTitlePrefix",
  "text-replacements-enabled": "textReplacementsEnabled",
  "atlas-enabled": "atlasEnabled",
  "workflows-enabled": "workflowsEnabled",
  "workflow-event-triggers": "workflowEventTriggers",
  "kanban-card-sort": "kanbanCardSort",
  "tasks-list-order": "tasksListOrder",
  "show-archived-tasks": "showArchivedTasks",
  "interface-font": "interfaceFont",
  "text-font": "textFont",
  "monospace-font": "monoFont",
  "font-size": "editorFontSize",
  "line-height": "editorLineHeight",
  "reading-width": "previewMaxWidth",
  "editor-width": "editorMaxWidth",
  "content-alignment": "contentAlign",
  "line-numbers": "lineNumberMode",
  "line-number-position": "lineNumberPosition",
  "view-settings-scope": "viewSettingsScope",
  "auto-calendar-panel": "autoCalendarPanel",
  "calendar-week-start": "calendarWeekStart",
  "calendar-week-numbers": "calendarShowWeekNumbers",
  "locale": "locale",
  "theme-family": "themeFamily",
  "theme-mode": "themeMode",
  "theme-tweaks":"themeTweaks",
  "theme-variant": "themeId",
  "activity-bar-style": "activityBarStyle",
  "activity-bar-size": "activityBarSize",
  "activity-bar-position": "activityBarPosition",
  "activity-bar-hidden": "activityBarHidden",
  "project-files-exclude-patterns": "projectFilesExcludePatterns"
}

export const DEFAULT_PROJECT_FILES_EXCLUDE_PATTERNS = [
  "node_modules/",
  ".pnp.*",
  ".venv/",
  "venv/",
  "__pycache__/",
  "*.py[cod]",
  "dist/",
  "build/",
  "out/",
  "target/",
  ".next/",
  ".nuxt/",
  ".output/",
  ".svelte-kit/",
  ".turbo/",
  "coverage/",
  "htmlcov/",
  ".cache/",
  ".pytest_cache/",
  ".mypy_cache/",
  ".ruff_cache/",
  ".tox/",
  ".nox/",
  ".godot/",
  ".import/",
  ".DS_Store",
  "Thumbs.db",
  "*.swp",
  "*~",
].join("\n");

function ProjectFilesExcludeSettings(): JSX.Element {
  const scope = useContext(PreferenceScope);
  const raw = usePreferences((s) =>
    scope === "project"
      ? s.effective.projectFilesExcludePatterns
      : s.global.projectFilesExcludePatterns
  );
  const overridden = usePreferences(
    (s) =>
      scope === "project" &&
      Object.hasOwn(s.overrides, "projectFilesExcludePatterns")
  );
  const effectiveValue =
    typeof raw === "string" ? raw : DEFAULT_PROJECT_FILES_EXCLUDE_PATTERNS;
  const [draft, setDraft] = useState(effectiveValue);

  useEffect(() => {
    setDraft(effectiveValue);
  }, [effectiveValue]);

  const isDefault = draft === DEFAULT_PROJECT_FILES_EXCLUDE_PATTERNS;

  return (
    <div
      className="space-y-3 px-5 py-4"
      {...settingsSearchTargetProps("project-files-exclude-patterns")}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-56">
          <div className="text-sm font-medium text-ink-900">
            非 Git 项目文件排除规则
          </div>
          <div className="mt-1 text-xs leading-5 text-ink-500">
            仅对非 Git 项目生效（Git 仓库沿用 Git 跟踪文件）。支持 .gitignore 语法：
            <code>#</code> 注释、<code>/</code> 根锚定、目录尾斜杠 <code>/</code> 与{" "}
            <code>!</code> 否定规则；排除目录内容并保留子文件请用 <code>build/*</code>{" "}
            搭配 <code>!build/keep.txt</code>。<code>.maxa</code>、<code>.git</code>{" "}
            与敏感凭据文件始终强制隐藏。
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {scope === "project" && overridden && (
            <Button
              size="sm"
              onClick={() => resetPreference("projectFilesExcludePatterns")}
            >
              恢复全局默认
            </Button>
          )}
          <Button
            size="sm"
            disabled={isDefault}
            onClick={() => {
              setDraft(DEFAULT_PROJECT_FILES_EXCLUDE_PATTERNS);
              editPreferences(
                { projectFilesExcludePatterns: DEFAULT_PROJECT_FILES_EXCLUDE_PATTERNS },
                scope
              );
            }}
          >
            恢复默认规则
          </Button>
        </div>
      </div>
      <textarea
        aria-label="非 Git 项目文件排除规则"
        value={draft}
        onChange={(e) => {
          const next = e.target.value;
          setDraft(next);
          editPreferences({ projectFilesExcludePatterns: next }, scope);
        }}
        spellCheck={false}
        className="h-56 w-full resize-y rounded-xl border border-paper-300/70 bg-paper-50/80 px-3.5 py-3 font-mono text-xs leading-5 text-ink-900 outline-none placeholder:text-ink-400 focus:border-accent/45"
        placeholder="node_modules/&#10;.venv/&#10;dist/"
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-500">
        <span>
          当前作用域：{scope === "project" ? (overridden ? "当前项目覆盖" : "继承全局默认") : "全局默认"}
        </span>
        <span>{draft.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith("#")).length} 条规则</span>
      </div>
    </div>
  );
}
export function PreferenceRow({settingId,children}:{settingId?:string;children:React.ReactNode}) {
  const scope=useContext(PreferenceScope)
  const {t}=useI18n()
  const key=settingId && preferenceKeys[settingId]
  const overridden=usePreferences(s=>!!key&&Object.hasOwn(s.overrides,key))
  if(!key || scope!=='project')return <>{children}</>
  return <div data-preference={key} data-overridden={overridden || undefined} className="group/reset relative" style={overridden?{boxShadow:'inset 2px 0 rgb(var(--z-accent))'}:undefined}>
    {children}
    {overridden&&<button type="button" title={t('settings.reset')} aria-label={t('settings.reset')} className="absolute right-0 top-1/2 z-10 h-5 w-5 -translate-y-1/2 rounded bg-paper-100 text-accent opacity-0 group-hover/reset:opacity-100 group-focus-within/reset:opacity-100 focus:opacity-100" onClick={()=>resetPreference(key)}>↺</button>}
  </div>
}
function NavIcon({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

const SETTINGS_CATEGORY_ICONS: Record<SettingsCategoryId, JSX.Element> = {
  notifications: <Glyph name="inbox" size={16}/>,
  channels: <Glyph name="chat" size={16}/>,
  quota: <Glyph name="clock" size={16}/>,
  storage: <Glyph name="layers" size={16}/>,
  extensions: (
    <NavIcon>
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76Z" />
    </NavIcon>
  ),
  chat: (
    <NavIcon>
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
      <path d="M8 9h8M8 13h5" />
    </NavIcon>
  ),
  appearance: (
    <NavIcon>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3a9 9 0 0 0 0 18z" />
    </NavIcon>
  ),
  typography: (
    <NavIcon>
      <path d="M4 7V5h16v2" />
      <path d="M12 5v14" />
      <path d="M9 19h6" />
    </NavIcon>
  ),
  editor: (
    <NavIcon>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </NavIcon>
  ),
  keymaps: (
    <NavIcon>
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <path d="M7 10h.01M11 10h.01M15 10h.01M7 14h10" />
    </NavIcon>
  ),
  tasks: (
    <NavIcon>
      <rect x="3" y="4" width="5" height="16" rx="1" />
      <rect x="10" y="4" width="5" height="10" rx="1" />
      <rect x="17" y="4" width="4" height="13" rx="1" />
    </NavIcon>
  ),
  vault: (
    <NavIcon>
      <path d="M12 3 3 7v10l9 4 9-4V7Z" />
      <path d="M3 7l9 4 9-4M12 11v10" />
    </NavIcon>
  ),
  cloud: (
    <NavIcon>
      <path d="M6 18h11a4 4 0 0 0 .7-7.94A6 6 0 0 0 6.3 8.4 4.8 4.8 0 0 0 6 18Z" />
      <path d="m9.5 14 2.5-2.5 2.5 2.5M12 11.5V18" />
    </NavIcon>
  ),
  templates: (
    <NavIcon>
      <rect x="4" y="4" width="16" height="16" rx="2" />
      <path d="M4 9h16M9 9v11" />
    </NavIcon>
  ),
  mcp: (
    <NavIcon>
      <path d="M9 7V4M15 7V4M8 7h8v3a4 4 0 0 1-8 0Z" />
      <path d="M12 14v6" />
    </NavIcon>
  ),
  cli: (
    <NavIcon>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="m7 9 3 3-3 3M13 15h4" />
    </NavIcon>
  ),
  about: (
    <NavIcon>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 16v-4M12 8h.01" />
    </NavIcon>
  ),
};

const SETTINGS_SECTIONS: {
  id: SettingsSectionId;
  title: string;
  categoryIds: SettingsCategoryId[];
}[] = [
  {
    id: "look",
    get title() { return tr('settings.lookFeel') },
    categoryIds: ["appearance", "typography", "chat"],
  },
  {
    id: "editing",
    get title() { return tr('settings.editing') },
    categoryIds: ["editor", "tasks", "keymaps"],
  },
  { id: "vault", get title() { return tr('settings.vault') }, categoryIds: ["vault", "cloud", "templates"] },
  { id: "system", get title() { return tr('settings.system2') }, categoryIds: ["notifications", "channels", "quota", "storage", "extensions", "mcp", "cli", "about"] },
];

const SETTINGS_NAVIGATION_ORDER = SETTINGS_SECTIONS.flatMap(
  (section) => section.categoryIds,
);

function settingsSearchTargetProps(settingId: string | undefined): {
  "data-settings-search-id"?: string;
} {
  return settingId ? { "data-settings-search-id": settingId } : {};
}


function findSettingsSearchTarget(
  root: HTMLElement,
  targetId: string,
): HTMLElement | null {
  for (const element of root.querySelectorAll<HTMLElement>(
    "[data-settings-search-id]",
  )) {
    if (element.dataset.settingsSearchId === targetId) return element;
  }
  return null;
}

function clearSettingsSearchHighlights(root: HTMLElement): void {
  root
    .querySelectorAll<HTMLElement>('[data-settings-search-highlight="true"]')
    .forEach((element) => {
      delete element.dataset.settingsSearchHighlight;
    });
}

/** Where a `Specific folder` row's files really land, for its description. */
function specificFolderDestinationLabel(
  folder: string | undefined,
  settings: VaultSettings,
): string {
  const dir = specificFolderDestination(folder, settings);
  return dir ? `\`${dir}/\`` : "the vault root";
}

function resolveVaultTextSearchBackend(
  preferred: VaultTextSearchBackendPreference,
  capabilities: VaultTextSearchCapabilities | null,
): ResolvedVaultTextSearchBackend | null {
  if (!capabilities) return null;
  if (preferred === "builtin") return "builtin";
  if (preferred === "ripgrep")
    return capabilities.ripgrep ? "ripgrep" : "builtin";
  if (preferred === "fzf") return capabilities.fzf ? "fzf" : "builtin";
  if (capabilities.fzf) return "fzf";
  if (capabilities.ripgrep) return "ripgrep";
  return "builtin";
}

function resolvedVaultTextSearchBackendLabel(
  backend: ResolvedVaultTextSearchBackend | null,
): string {
  if (backend === "ripgrep") return "ripgrep";
  if (backend === "fzf") return "fzf";
  if (backend === "builtin") return tr('settings.builtIn');
  return tr('settings.checking');
}

function formatUpdatePhaseLabel(phase: AppUpdateState["phase"]): string {
  switch (phase) {
    case "unsupported":
      return tr('settings.unavailable');
    case "checking":
      return tr('settings.checking2');
    case "available":
      return tr('settings.updateAvailable');
    case "not-available":
      return tr('settings.upToDate');
    case "downloading":
      return tr('settings.downloading');
    case "downloaded":
      return tr('settings.readyToInstall');
    case "installing":
      return tr('settings.installing');
    case "offline":
      return tr('settings.waitingForNetwork');
    case "error":
      return tr('settings.updateError');
    case "idle":
    default:
      return tr('settings.manualCheck');
  }
}

function updatePhaseBadgeClass(phase: AppUpdateState["phase"]): string {
  switch (phase) {
    case "available":
    case "downloaded":
      return "border-accent/30 bg-accent/10 text-accent";
    case "checking":
    case "downloading":
    case "installing":
      return "border-paper-300/70 bg-paper-100/85 text-ink-700";
    case "error":
      return "border-red-400/25 bg-red-500/10 text-red-700";
    case "offline":
      return "border-amber-500/30 bg-amber-500/10 text-amber-700";
    case "not-available":
      return "border-emerald-400/25 bg-emerald-500/10 text-emerald-700";
    case "unsupported":
      return "border-paper-300/70 bg-paper-100/80 text-ink-500";
    case "idle":
    default:
      return "border-paper-300/70 bg-paper-100/80 text-ink-600";
  }
}

function formatBytes(bytes: number | null): string | null {
  if (bytes == null || !Number.isFinite(bytes) || bytes <= 0) return null;
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let unit = units[0];
  for (let i = 1; i < units.length && value >= 1024; i += 1) {
    value /= 1024;
    unit = units[i];
  }
  const rounded =
    value >= 100
      ? value.toFixed(0)
      : value >= 10
        ? value.toFixed(1)
        : value.toFixed(2);
  return `${rounded} ${unit}`;
}

function formatReleaseNotesForDisplay(notes: string | null): string | null {
  if (!notes) return null;
  const trimmed = notes.trim();
  if (!trimmed) return null;
  if (!/[<&]/.test(trimmed)) return trimmed;

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(trimmed, "text/html");
    const text = (doc.body.innerText || doc.body.textContent || "")
      .replace(/\r\n?/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return text || trimmed;
  } catch {
    return trimmed;
  }
}

/**
 * The About page's update card. It owns the updater subscription so the
 * once-a-second progress broadcast of a download re-renders this card and not
 * the whole Settings dialog (#868).
 */
function AppUpdatesCard({ homepage }: { homepage?: string }): JSX.Element {
  useLiveLocale()

  const appUpdateState = useAppUpdateState();

  const triggerUpdateCheck = useCallback(() => {
    void window.zen.checkForAppUpdates().then(
      (state) => {
        if (state.phase === "available") {
          window.alert(
            state.installable
              ? tr('settings.zennotes0IsAvailableUseDownloadUpdate', {0: state.availableVersion ?? ""})
              : state.message,
          );
          return;
        }
        if (state.phase === "not-available") {
          window.alert(state.message);
          return;
        }
        if (
          state.phase === "unsupported" ||
          state.phase === "offline" ||
          state.phase === "error"
        ) {
          window.alert(state.message);
        }
      },
      (error) => {
        const message =
          error instanceof Error
            ? error.message
            : tr('settings.couldNotCheckForUpdates');
        window.alert(message);
      },
    );
  }, []);

  const triggerUpdateDownload = useCallback(() => {
    void window.zen.downloadAppUpdate();
  }, []);

  const triggerUpdateInstall = useCallback(() => {
    void window.zen.installAppUpdate();
  }, []);

  const displayedReleaseNotes = useMemo(
    () => formatReleaseNotesForDisplay(appUpdateState?.releaseNotes ?? null),
    [appUpdateState?.releaseNotes],
  );

  return (
    <div
      className="mx-auto mt-5 max-w-[44rem] rounded-2xl border border-paper-300/65 bg-paper-50/65 p-4 text-left shadow-[0_10px_30px_rgba(15,23,42,0.04)]"
      {...settingsSearchTargetProps("updates")}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs font-medium uppercase tracking-[0.16em] text-ink-500">
            {tr('settings.updates')}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <span
              className={[
                "rounded-full border px-2.5 py-1 text-xs font-medium",
                updatePhaseBadgeClass(appUpdateState?.phase ?? "idle"),
              ].join(" ")}
            >
              {formatUpdatePhaseLabel(appUpdateState?.phase ?? "idle")}
            </span>
            {appUpdateState?.availableVersion && (
              <span className="text-xs text-ink-500">
                {tr('settings.latestV')}{appUpdateState.availableVersion}
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {appUpdateState?.phase === "available" &&
          appUpdateState.installable ? (
            <button
              onClick={triggerUpdateDownload}
              className="rounded-xl border border-accent/30 bg-accent/10 px-3.5 py-2 text-xs font-medium text-accent transition-colors hover:bg-accent/15"
            >
              {tr('settings.downloadUpdate')}
            </button>
          ) : appUpdateState?.phase === "downloaded" ? (
            <button
              onClick={triggerUpdateInstall}
              className="rounded-xl border border-accent/30 bg-accent/10 px-3.5 py-2 text-xs font-medium text-accent transition-colors hover:bg-accent/15"
            >
              {tr('settings.installAndRelaunch')}
            </button>
          ) : (
            <button
              onClick={triggerUpdateCheck}
              disabled={
                appUpdateState?.phase === "checking" ||
                appUpdateState?.phase === "downloading" ||
                appUpdateState?.phase === "installing"
              }
              className={[
                "rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors",
                appUpdateState?.phase === "checking" ||
                appUpdateState?.phase === "downloading" ||
                appUpdateState?.phase === "installing"
                  ? "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400"
                  : "border-paper-300/70 bg-paper-100/80 text-ink-800 hover:bg-paper-200",
              ].join(" ")}
            >
              {tr('settings.checkForUpdates')}
            </button>
          )}
          <a
            href={
              homepage ?? "https://github.com/ZenNotes/zennotes/releases/latest"
            }
            target="_blank"
            rel="noreferrer"
            className="rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-xs font-medium text-ink-700 transition-colors hover:bg-paper-200"
          >
            {tr('settings.viewRelease')}
          </a>
        </div>
      </div>
      <p className="mt-3 text-sm leading-6 text-ink-600">
        {appUpdateState?.message ??
          tr('settings.checkGitHubReleasesForANewerZenNotes')}
      </p>
      {appUpdateState?.phase === "downloading" && (
        <div className="mt-3">
          <div className="h-2 overflow-hidden rounded-full bg-paper-200/90">
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-200"
              style={{
                width: `${Math.max(0, Math.min(100, appUpdateState.progressPercent ?? 0))}%`,
              }}
            />
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-500">
            <span>{Math.round(appUpdateState.progressPercent ?? 0)}%</span>
            {formatBytes(appUpdateState.transferredBytes) &&
              formatBytes(appUpdateState.totalBytes) && (
                <span>
                  {formatBytes(appUpdateState.transferredBytes)} /{" "}
                  {formatBytes(appUpdateState.totalBytes)}
                </span>
              )}
            {formatBytes(appUpdateState.bytesPerSecond) && (
              <span>{formatBytes(appUpdateState.bytesPerSecond)}/s</span>
            )}
          </div>
        </div>
      )}
      {displayedReleaseNotes && (
        <details className="mt-3 rounded-xl border border-paper-300/60 bg-paper-100/60 px-3 py-2.5">
          <summary className="cursor-pointer text-xs font-medium uppercase tracking-[0.16em] text-ink-500">
            {tr('settings.releaseNotes')}
          </summary>
          <pre className="mt-2 whitespace-pre-wrap font-sans text-sm leading-6 text-ink-600">
            {displayedReleaseNotes}
          </pre>
        </details>
      )}
      <div className="mt-3 text-xs leading-5 text-ink-500">
        {tr('settings.inAppUpdatesUseThePublishedGitHub')}
      </div>
    </div>
  );
}

/** Read a `--z-*` token's current resolved value off <html> as #rrggbb, for
 *  seeding the Quick-tweaks pickers from the active theme. */
function rgbVarToHex(token: string): string {
  if (typeof document === "undefined") return "#000000";
  const parts = getComputedStyle(document.documentElement)
    .getPropertyValue(token)
    .trim()
    .split(/\s+/)
    .map(Number);
  if (parts.length < 3 || parts.some((n) => !Number.isFinite(n)))
    return "#000000";
  const hex = (n: number): string =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, "0");
  return `#${hex(parts[0])}${hex(parts[1])}${hex(parts[2])}`;
}

export function SettingsModal(): JSX.Element {
  const {t} = useI18n()
  const [scope,setScope] = useState<Scope>(workspaceScope)
  const globalEdit = workspaceScope === 'project' && scope==='global'
  const globalPrefs = usePreferences(s=>s.global)
  const display = useMemo(()=>globalEdit ? normalizePrefs(globalPrefs) : null,[globalPrefs,globalEdit])
  const locale = usePreferences(s=>localePreference(scope==='project'?s.effective.locale:s.global.locale))
  const zenBridge = getZenBridge();
  const appInfo = zenBridge.getAppInfo();
  const supportsRemoteWorkspace =
    appInfo.runtime === "desktop" &&
    zenBridge.getCapabilities().supportsRemoteWorkspace;
  const supportsCloudSync = !!zenBridge.getCapabilities().supportsCloudSync;
  const setSettingsOpen = useStore((s) => s.setSettingsOpen);
  const openHelpView = useStore((s) => s.openHelpView);
  const actualvimMode = useStore(s=>s.vimMode);
  const vimMode = globalEdit ? display!.vimMode : actualvimMode;
  const actualsetVimMode = useStore(s=>s.setVimMode);
  const setVimMode:typeof actualsetVimMode = globalEdit ? value=>editPreferences({vimMode:value},'global') : actualsetVimMode;
  const actualvimInsertEscape = useStore(s=>s.vimInsertEscape);
  const vimInsertEscape = globalEdit ? display!.vimInsertEscape : actualvimInsertEscape;
  const actualsetVimInsertEscape = useStore(s=>s.setVimInsertEscape);
  const setVimInsertEscape:typeof actualsetVimInsertEscape = globalEdit ? value=>editPreferences({vimInsertEscape:value},'global') : actualsetVimInsertEscape;
  const actualvimYankToClipboard = useStore(s=>s.vimYankToClipboard);
  const vimYankToClipboard = globalEdit ? display!.vimYankToClipboard : actualvimYankToClipboard;
  const actualsetVimYankToClipboard = useStore(s=>s.setVimYankToClipboard);
  const setVimYankToClipboard:typeof actualsetVimYankToClipboard = globalEdit ? value=>editPreferences({vimYankToClipboard:value},'global') : actualsetVimYankToClipboard;
  const actualvimBlockImeInNormalMode = useStore(s=>s.vimBlockImeInNormalMode);
  const vimBlockImeInNormalMode = globalEdit ? display!.vimBlockImeInNormalMode : actualvimBlockImeInNormalMode;
  const actualsetVimBlockImeInNormalMode = useStore(s=>s.setVimBlockImeInNormalMode);
  const setVimBlockImeInNormalMode:typeof actualsetVimBlockImeInNormalMode = globalEdit ? value=>editPreferences({vimBlockImeInNormalMode:value},'global') : actualsetVimBlockImeInNormalMode;
  const actualvimWrappedLineMotions = useStore(s=>s.vimWrappedLineMotions);
  const vimWrappedLineMotions = globalEdit ? display!.vimWrappedLineMotions : actualvimWrappedLineMotions;
  const actualsetVimWrappedLineMotions = useStore(s=>s.setVimWrappedLineMotions);
  const setVimWrappedLineMotions:typeof actualsetVimWrappedLineMotions = globalEdit ? value=>editPreferences({vimWrappedLineMotions:value},'global') : actualsetVimWrappedLineMotions;
  const keymapOverrides = useStore((s) => s.keymapOverrides);
  const setKeymapBinding = useStore((s) => s.setKeymapBinding);
  const resetAllKeymaps = useStore((s) => s.resetAllKeymaps);
  const actualwhichKeyHints = useStore(s=>s.whichKeyHints);
  const whichKeyHints = globalEdit ? display!.whichKeyHints : actualwhichKeyHints;
  const actualsetWhichKeyHints = useStore(s=>s.setWhichKeyHints);
  const setWhichKeyHints:typeof actualsetWhichKeyHints = globalEdit ? value=>editPreferences({whichKeyHints:value},'global') : actualsetWhichKeyHints;
  const actualwhichKeyHintMode = useStore(s=>s.whichKeyHintMode);
  const whichKeyHintMode = globalEdit ? display!.whichKeyHintMode : actualwhichKeyHintMode;
  const actualsetWhichKeyHintMode = useStore(s=>s.setWhichKeyHintMode);
  const setWhichKeyHintMode:typeof actualsetWhichKeyHintMode = globalEdit ? value=>editPreferences({whichKeyHintMode:value},'global') : actualsetWhichKeyHintMode;
  const actualwhichKeyHintTimeoutMs = useStore(s=>s.whichKeyHintTimeoutMs);
  const whichKeyHintTimeoutMs = globalEdit ? display!.whichKeyHintTimeoutMs : actualwhichKeyHintTimeoutMs;
  const actualsetWhichKeyHintTimeoutMs = useStore(s=>s.setWhichKeyHintTimeoutMs);
  const setWhichKeyHintTimeoutMs:typeof actualsetWhichKeyHintTimeoutMs = globalEdit ? value=>editPreferences({whichKeyHintTimeoutMs:value},'global') : actualsetWhichKeyHintTimeoutMs;
  const actualvaultTextSearchBackend = useStore(s=>s.vaultTextSearchBackend);
  const vaultTextSearchBackend = globalEdit ? display!.vaultTextSearchBackend : actualvaultTextSearchBackend;
  const actualsetVaultTextSearchBackend = useStore(s=>s.setVaultTextSearchBackend);
  const setVaultTextSearchBackend:typeof actualsetVaultTextSearchBackend = globalEdit ? value=>editPreferences({vaultTextSearchBackend:value},'global') : actualsetVaultTextSearchBackend;
  const ripgrepBinaryPath = useStore((s) => s.ripgrepBinaryPath);
  const setRipgrepBinaryPath = useStore((s) => s.setRipgrepBinaryPath);
  const fzfBinaryPath = useStore((s) => s.fzfBinaryPath);
  const setFzfBinaryPath = useStore((s) => s.setFzfBinaryPath);
  const actualsearchTaggedBlocks = useStore(s=>s.searchTaggedBlocks);
  const searchTaggedBlocks = globalEdit ? display!.searchTaggedBlocks : actualsearchTaggedBlocks;
  const actualsetSearchTaggedBlocks = useStore(s=>s.setSearchTaggedBlocks);
  const setSearchTaggedBlocks:typeof actualsetSearchTaggedBlocks = globalEdit ? value=>editPreferences({searchTaggedBlocks:value},'global') : actualsetSearchTaggedBlocks;
  const actualexternalApplicationSchemes = useStore(s=>s.externalApplicationSchemes);
  const externalApplicationSchemes = globalEdit ? display!.externalApplicationSchemes : actualexternalApplicationSchemes;
  const actualsetExternalApplicationSchemes = useStore(s=>s.setExternalApplicationSchemes);
  const setExternalApplicationSchemes:typeof actualsetExternalApplicationSchemes = globalEdit ? value=>editPreferences({externalApplicationSchemes:value},'global') : actualsetExternalApplicationSchemes;
  const [externalApplicationIssue, setExternalApplicationIssue] = useState<string | null>(null);
  const actuallivePreview = useStore(s=>s.livePreview);
  const livePreview = globalEdit ? display!.livePreview : actuallivePreview;
  const actualsetLivePreview = useStore(s=>s.setLivePreview);
  const setLivePreview:typeof actualsetLivePreview = globalEdit ? value=>editPreferences({livePreview:value},'global') : actualsetLivePreview;
  const actualrenderTablesInLivePreview = useStore(s=>s.renderTablesInLivePreview);
  const renderTablesInLivePreview = globalEdit ? display!.renderTablesInLivePreview : actualrenderTablesInLivePreview;
  const actualsetRenderTablesInLivePreview = useStore(s=>s.setRenderTablesInLivePreview);
  const setRenderTablesInLivePreview:typeof actualsetRenderTablesInLivePreview = globalEdit ? value=>editPreferences({renderTablesInLivePreview:value},'global') : actualsetRenderTablesInLivePreview;
  const actualcompletedTaskStyle = useStore(s=>s.completedTaskStyle);
  const completedTaskStyle = globalEdit ? display!.completedTaskStyle : actualcompletedTaskStyle;
  const actualsetCompletedTaskStyle = useStore(s=>s.setCompletedTaskStyle);
  const setCompletedTaskStyle:typeof actualsetCompletedTaskStyle = globalEdit ? value=>editPreferences({completedTaskStyle:value},'global') : actualsetCompletedTaskStyle;
  const actualshowArchivedTasks = useStore(s=>s.showArchivedTasks);
  const showArchivedTasks = globalEdit ? display!.showArchivedTasks : actualshowArchivedTasks;
  const actualkanbanCardSort = useStore(s=>s.kanbanCardSort);
  const kanbanCardSort = globalEdit ? display!.kanbanCardSort : actualkanbanCardSort;
  const actualsetKanbanCardSort = useStore(s=>s.setKanbanCardSort);
  const setKanbanCardSort:typeof actualsetKanbanCardSort = globalEdit ? value=>editPreferences({kanbanCardSort:value},'global') : actualsetKanbanCardSort;
  const actualtasksListOrder = useStore(s=>s.tasksListOrder);
  const tasksListOrder = globalEdit ? display!.tasksListOrder : actualtasksListOrder;
  const actualsetTasksListOrder = useStore(s=>s.setTasksListOrder);
  const setTasksListOrder:typeof actualsetTasksListOrder = globalEdit ? value=>editPreferences({tasksListOrder:value},'global') : actualsetTasksListOrder;
  const actualsetShowArchivedTasks = useStore(s=>s.setShowArchivedTasks);
  const setShowArchivedTasks:typeof actualsetShowArchivedTasks = globalEdit ? value=>editPreferences({showArchivedTasks:value},'global') : actualsetShowArchivedTasks;
  const actualmathRenderer = useStore(s=>s.mathRenderer);
  const mathRenderer = globalEdit ? display!.mathRenderer : actualmathRenderer;
  const actualmathFontScale = useStore(s=>s.mathFontScale);
  const mathFontScale = globalEdit ? display!.mathFontScale : actualmathFontScale;
  const actualsetMathFontScale = useStore(s=>s.setMathFontScale);
  const setMathFontScale:typeof actualsetMathFontScale = globalEdit ? value=>editPreferences({mathFontScale:value},'global') : actualsetMathFontScale;
  const actualtypstTagPreambles = useStore(s=>s.typstTagPreambles);
  const typstTagPreambles = globalEdit ? display!.typstTagPreambles : actualtypstTagPreambles;
  const actualsetTypstTagPreambles = useStore(s=>s.setTypstTagPreambles);
  const setTypstTagPreambles:typeof actualsetTypstTagPreambles = globalEdit ? value=>editPreferences({typstTagPreambles:value},'global') : actualsetTypstTagPreambles;
  const actualharperEnabled = useStore(s=>s.harperEnabled);
  const harperEnabled = globalEdit ? display!.harperEnabled : actualharperEnabled;
  const actualsetHarperEnabled = useStore(s=>s.setHarperEnabled);
  const setHarperEnabled:typeof actualsetHarperEnabled = globalEdit ? value=>editPreferences({harperEnabled:value},'global') : actualsetHarperEnabled;
  const actualharperDialect = useStore(s=>s.harperDialect);
  const harperDialect = globalEdit ? display!.harperDialect : actualharperDialect;
  const actualsetHarperDialect = useStore(s=>s.setHarperDialect);
  const setHarperDialect:typeof actualsetHarperDialect = globalEdit ? value=>editPreferences({harperDialect:value},'global') : actualsetHarperDialect;
  const actualsetMathRenderer = useStore(s=>s.setMathRenderer);
  const setMathRenderer:typeof actualsetMathRenderer = globalEdit ? value=>editPreferences({mathRenderer:value},'global') : actualsetMathRenderer;
  const actuallooseMathDelimiters = useStore(s=>s.looseMathDelimiters);
  const looseMathDelimiters = globalEdit ? display!.looseMathDelimiters : actuallooseMathDelimiters;
  const actualsetLooseMathDelimiters = useStore(s=>s.setLooseMathDelimiters);
  const setLooseMathDelimiters:typeof actualsetLooseMathDelimiters = globalEdit ? value=>editPreferences({looseMathDelimiters:value},'global') : actualsetLooseMathDelimiters;
  const actualkeepViewModeAcrossNotes = useStore(s=>s.keepViewModeAcrossNotes);
  const keepViewModeAcrossNotes = globalEdit ? display!.keepViewModeAcrossNotes : actualkeepViewModeAcrossNotes;
  const actualdefaultPaneMode = useStore(s=>s.defaultPaneMode);
  const defaultPaneMode = globalEdit ? display!.defaultPaneMode : actualdefaultPaneMode;
  const actualsetDefaultPaneMode = useStore(s=>s.setDefaultPaneMode);
  const setDefaultPaneMode:typeof actualsetDefaultPaneMode = globalEdit ? value=>editPreferences({defaultPaneMode:value},'global') : actualsetDefaultPaneMode;
  const actualkeepPanelsAcrossNotes = useStore(s=>s.keepPanelsAcrossNotes);
  const keepPanelsAcrossNotes = globalEdit ? display!.keepPanelsAcrossNotes : actualkeepPanelsAcrossNotes;
  const actualsetKeepPanelsAcrossNotes = useStore(s=>s.setKeepPanelsAcrossNotes);
  const setKeepPanelsAcrossNotes:typeof actualsetKeepPanelsAcrossNotes = globalEdit ? value=>editPreferences({keepPanelsAcrossNotes:value},'global') : actualsetKeepPanelsAcrossNotes;
  const actualpersistUndoHistory = useStore(s=>s.persistUndoHistory);
  const persistUndoHistory = globalEdit ? display!.persistUndoHistory : actualpersistUndoHistory;
  const actualsetPersistUndoHistory = useStore(s=>s.setPersistUndoHistory);
  const setPersistUndoHistory:typeof actualsetPersistUndoHistory = globalEdit ? value=>editPreferences({persistUndoHistory:value},'global') : actualsetPersistUndoHistory;
  const actualsetKeepViewModeAcrossNotes = useStore(s=>s.setKeepViewModeAcrossNotes);
  const setKeepViewModeAcrossNotes:typeof actualsetKeepViewModeAcrossNotes = globalEdit ? value=>editPreferences({keepViewModeAcrossNotes:value},'global') : actualsetKeepViewModeAcrossNotes;
  const actualsyncTitleHeadingOnRename = useStore(s=>s.syncTitleHeadingOnRename);
  const syncTitleHeadingOnRename = globalEdit ? display!.syncTitleHeadingOnRename : actualsyncTitleHeadingOnRename;
  const actualsetSyncTitleHeadingOnRename = useStore(s=>s.setSyncTitleHeadingOnRename);
  const setSyncTitleHeadingOnRename:typeof actualsetSyncTitleHeadingOnRename = globalEdit ? value=>editPreferences({syncTitleHeadingOnRename:value},'global') : actualsetSyncTitleHeadingOnRename;
  const actualmarkdownSnippets = useStore(s=>s.markdownSnippets);
  const markdownSnippets = globalEdit ? display!.markdownSnippets : actualmarkdownSnippets;
  const actualsetMarkdownSnippets = useStore(s=>s.setMarkdownSnippets);
  const setMarkdownSnippets:typeof actualsetMarkdownSnippets = globalEdit ? value=>editPreferences({markdownSnippets:value},'global') : actualsetMarkdownSnippets;
  const actualshowHeadingLevelLabels = useStore(s=>s.showHeadingLevelLabels);
  const showHeadingLevelLabels = globalEdit ? display!.showHeadingLevelLabels : actualshowHeadingLevelLabels;
  const actuallistIndentGuides = useStore(s=>s.listIndentGuides);
  const listIndentGuides = globalEdit ? display!.listIndentGuides : actuallistIndentGuides;
  const actualsetShowHeadingLevelLabels = useStore(s=>s.setShowHeadingLevelLabels);
  const setShowHeadingLevelLabels:typeof actualsetShowHeadingLevelLabels = globalEdit ? value=>editPreferences({showHeadingLevelLabels:value},'global') : actualsetShowHeadingLevelLabels;
  const actualeditorTabSize = useStore(s=>s.editorTabSize);
  const editorTabSize = globalEdit ? display!.editorTabSize : actualeditorTabSize;
  const actualsetEditorTabSize = useStore(s=>s.setEditorTabSize);
  const setEditorTabSize:typeof actualsetEditorTabSize = globalEdit ? value=>editPreferences({editorTabSize:value},'global') : actualsetEditorTabSize;
  const actualsetListIndentGuides = useStore(s=>s.setListIndentGuides);
  const setListIndentGuides:typeof actualsetListIndentGuides = globalEdit ? value=>editPreferences({listIndentGuides:value},'global') : actualsetListIndentGuides;
  const actuallinkPopoverOnHover = useStore(s=>s.linkPopoverOnHover);
  const linkPopoverOnHover = globalEdit ? display!.linkPopoverOnHover : actuallinkPopoverOnHover;
  const actualsetLinkPopoverOnHover = useStore(s=>s.setLinkPopoverOnHover);
  const setLinkPopoverOnHover:typeof actualsetLinkPopoverOnHover = globalEdit ? value=>editPreferences({linkPopoverOnHover:value},'global') : actualsetLinkPopoverOnHover;
  const actualtextReplacementsEnabled = useStore(s=>s.textReplacementsEnabled);
  const textReplacementsEnabled = globalEdit ? display!.textReplacementsEnabled : actualtextReplacementsEnabled;
  const actualsetTextReplacementsEnabled = useStore(s=>s.setTextReplacementsEnabled);
  const setTextReplacementsEnabled:typeof actualsetTextReplacementsEnabled = globalEdit ? value=>editPreferences({textReplacementsEnabled:value},'global') : actualsetTextReplacementsEnabled;
  const textReplacements = useStore((s) => s.textReplacements);
  const setTextReplacements = useStore((s) => s.setTextReplacements);
  const actualautoPairs = useStore(s=>s.autoPairs);
  const autoPairs = globalEdit ? display!.autoPairs : actualautoPairs;
  const actualsetAutoPairs = useStore(s=>s.setAutoPairs);
  const setAutoPairs:typeof actualsetAutoPairs = globalEdit ? value=>editPreferences({autoPairs:value},'global') : actualsetAutoPairs;
  const actualautoPairQuotesInProse = useStore(s=>s.autoPairQuotesInProse);
  const autoPairQuotesInProse = globalEdit ? display!.autoPairQuotesInProse : actualautoPairQuotesInProse;
  const actualsetAutoPairQuotesInProse = useStore(s=>s.setAutoPairQuotesInProse);
  const setAutoPairQuotesInProse:typeof actualsetAutoPairQuotesInProse = globalEdit ? value=>editPreferences({autoPairQuotesInProse:value},'global') : actualsetAutoPairQuotesInProse;
  const actualtabsEnabled = useStore(s=>s.tabsEnabled);
  const tabsEnabled = globalEdit ? display!.tabsEnabled : actualtabsEnabled;
  const actualsetTabsEnabled = useStore(s=>s.setTabsEnabled);
  const setTabsEnabled:typeof actualsetTabsEnabled = globalEdit ? value=>editPreferences({tabsEnabled:value},'global') : actualsetTabsEnabled;
  const actualworkflowsEnabled = useStore(s=>s.workflowsEnabled);
  const workflowsEnabled = globalEdit ? display!.workflowsEnabled : actualworkflowsEnabled;
  const actualsetWorkflowsEnabled = useStore(s=>s.setWorkflowsEnabled);
  const setWorkflowsEnabled:typeof actualsetWorkflowsEnabled = globalEdit ? value=>editPreferences({workflowsEnabled:value},'global') : actualsetWorkflowsEnabled;
  const actualworkflowEventTriggers = useStore(s=>s.workflowEventTriggers);
  const workflowEventTriggers = globalEdit ? display!.workflowEventTriggers : actualworkflowEventTriggers;
  const actualsetWorkflowEventTriggers = useStore(s=>s.setWorkflowEventTriggers);
  const setWorkflowEventTriggers:typeof actualsetWorkflowEventTriggers = globalEdit ? value=>editPreferences({workflowEventTriggers:value},'global') : actualsetWorkflowEventTriggers;
  const actualatlasEnabled = useStore(s=>s.atlasEnabled);
  const atlasEnabled = globalEdit ? display!.atlasEnabled : actualatlasEnabled;
  const actualsetAtlasEnabled = useStore(s=>s.setAtlasEnabled);
  const setAtlasEnabled:typeof actualsetAtlasEnabled = globalEdit ? value=>editPreferences({atlasEnabled:value},'global') : actualsetAtlasEnabled;
  const hiddenWorkflowPresets = useStore((s) => s.hiddenWorkflowPresets);
  const setHiddenWorkflowPresets = useStore((s) => s.setHiddenWorkflowPresets);
  const actualwrapTabs = useStore(s=>s.wrapTabs);
  const wrapTabs = globalEdit ? display!.wrapTabs : actualwrapTabs;
  const actualsetWrapTabs = useStore(s=>s.setWrapTabs);
  const setWrapTabs:typeof actualsetWrapTabs = globalEdit ? value=>editPreferences({wrapTabs:value},'global') : actualsetWrapTabs;
  const actualquickNoteDateTitle = useStore(s=>s.quickNoteDateTitle);
  const quickNoteDateTitle = globalEdit ? display!.quickNoteDateTitle : actualquickNoteDateTitle;
  const actualsetQuickNoteDateTitle = useStore(s=>s.setQuickNoteDateTitle);
  const setQuickNoteDateTitle:typeof actualsetQuickNoteDateTitle = globalEdit ? value=>editPreferences({quickNoteDateTitle:value},'global') : actualsetQuickNoteDateTitle;
  const actualquickNoteTitlePrefix = useStore(s=>s.quickNoteTitlePrefix);
  const quickNoteTitlePrefix = globalEdit ? display!.quickNoteTitlePrefix : actualquickNoteTitlePrefix;
  const actualsetQuickNoteTitlePrefix = useStore(s=>s.setQuickNoteTitlePrefix);
  const setQuickNoteTitlePrefix:typeof actualsetQuickNoteTitlePrefix = globalEdit ? value=>editPreferences({quickNoteTitlePrefix:value},'global') : actualsetQuickNoteTitlePrefix;
  const actualwordWrap = useStore(s=>s.wordWrap);
  const wordWrap = globalEdit ? display!.wordWrap : actualwordWrap;
  const actualsetWordWrap = useStore(s=>s.setWordWrap);
  const setWordWrap:typeof actualsetWordWrap = globalEdit ? value=>editPreferences({wordWrap:value},'global') : actualsetWordWrap;
  const actualcursorBlink = useStore(s=>s.cursorBlink);
  const cursorBlink = globalEdit ? display!.cursorBlink : actualcursorBlink;
  const actualsetCursorBlink = useStore(s=>s.setCursorBlink);
  const setCursorBlink:typeof actualsetCursorBlink = globalEdit ? value=>editPreferences({cursorBlink:value},'global') : actualsetCursorBlink;
  const actualpreviewSmoothScroll = useStore(s=>s.previewSmoothScroll);
  const previewSmoothScroll = globalEdit ? display!.previewSmoothScroll : actualpreviewSmoothScroll;
  const actualsetPreviewSmoothScroll = useStore(s=>s.setPreviewSmoothScroll);
  const setPreviewSmoothScroll:typeof actualsetPreviewSmoothScroll = globalEdit ? value=>editPreferences({previewSmoothScroll:value},'global') : actualsetPreviewSmoothScroll;
  const actualeditorMaxWidth = useStore(s=>s.editorMaxWidth);
  const editorMaxWidth = globalEdit ? display!.editorMaxWidth : actualeditorMaxWidth;
  const actualsetEditorMaxWidth = useStore(s=>s.setEditorMaxWidth);
  const setEditorMaxWidth:typeof actualsetEditorMaxWidth = globalEdit ? value=>editPreferences({editorMaxWidth:value},'global') : actualsetEditorMaxWidth;
  const actualpdfEmbedInEditMode = useStore(s=>s.pdfEmbedInEditMode);
  const pdfEmbedInEditMode = globalEdit ? display!.pdfEmbedInEditMode : actualpdfEmbedInEditMode;
  const actualsetPdfEmbedInEditMode = useStore(s=>s.setPdfEmbedInEditMode);
  const setPdfEmbedInEditMode:typeof actualsetPdfEmbedInEditMode = globalEdit ? value=>editPreferences({pdfEmbedInEditMode:value},'global') : actualsetPdfEmbedInEditMode;
  const actualcontentAlign = useStore(s=>s.contentAlign);
  const contentAlign = globalEdit ? display!.contentAlign : actualcontentAlign;
  const actualsetContentAlign = useStore(s=>s.setContentAlign);
  const setContentAlign:typeof actualsetContentAlign = globalEdit ? value=>editPreferences({contentAlign:value},'global') : actualsetContentAlign;
  const vault = useStore((s) => s.vault);
  const workspaceMode = useStore((s) => s.workspaceMode);
  const renameVault = useStore((s) => s.renameVault);
  const vaultDisplayName = useStore((s) => s.vaultSettings.displayName ?? "");
  const remoteWorkspaceInfo = useStore((s) => s.remoteWorkspaceInfo);
  const remoteWorkspaceProfiles = useStore((s) => s.remoteWorkspaceProfiles);
  const vaultSettings = useStore((s) => s.vaultSettings);
  const persistVaultSettings = useStore((s) => s.setVaultSettings);
  const openVaultPicker = useStore((s) => s.openVaultPicker);
  const connectRemoteWorkspace = useStore((s) => s.connectRemoteWorkspace);
  const connectRemoteWorkspaceProfile = useStore(
    (s) => s.connectRemoteWorkspaceProfile,
  );
  const changeRemoteWorkspaceVaultPath = useStore(
    (s) => s.changeRemoteWorkspaceVaultPath,
  );
  const disconnectRemoteWorkspace = useStore(
    (s) => s.disconnectRemoteWorkspace,
  );
  const saveRemoteWorkspaceProfile = useStore(
    (s) => s.saveRemoteWorkspaceProfile,
  );
  const deleteRemoteWorkspaceProfile = useStore(
    (s) => s.deleteRemoteWorkspaceProfile,
  );
  const openTodayDailyNote = useStore((s) => s.openTodayDailyNote);
  const openThisWeekWeeklyNote = useStore((s) => s.openThisWeekWeeklyNote);
  const openThisMonthMonthlyNote = useStore((s) => s.openThisMonthMonthlyNote);
  const actualautoCalendarPanel = useStore(s=>s.autoCalendarPanel);
  const autoCalendarPanel = globalEdit ? display!.autoCalendarPanel : actualautoCalendarPanel;
  const actualsetAutoCalendarPanel = useStore(s=>s.setAutoCalendarPanel);
  const setAutoCalendarPanel:typeof actualsetAutoCalendarPanel = globalEdit ? value=>editPreferences({autoCalendarPanel:value},'global') : actualsetAutoCalendarPanel;
  const actualcalendarWeekStart = useStore(s=>s.calendarWeekStart);
  const calendarWeekStart = globalEdit ? display!.calendarWeekStart : actualcalendarWeekStart;
  const actualsetCalendarWeekStart = useStore(s=>s.setCalendarWeekStart);
  const setCalendarWeekStart:typeof actualsetCalendarWeekStart = globalEdit ? value=>editPreferences({calendarWeekStart:value},'global') : actualsetCalendarWeekStart;
  const actualcalendarShowWeekNumbers = useStore(s=>s.calendarShowWeekNumbers);
  const calendarShowWeekNumbers = globalEdit ? display!.calendarShowWeekNumbers : actualcalendarShowWeekNumbers;
  const actualsetCalendarShowWeekNumbers = useStore(s=>s.setCalendarShowWeekNumbers);
  const setCalendarShowWeekNumbers:typeof actualsetCalendarShowWeekNumbers = globalEdit ? value=>editPreferences({calendarShowWeekNumbers:value},'global') : actualsetCalendarShowWeekNumbers;
  const customTemplates = useStore((s) => s.customTemplates);
  const deleteCustomTemplate = useStore((s) => s.deleteCustomTemplate);
  const hideBuiltinTemplates = useStore((s) => s.hideBuiltinTemplates);
  const setHideBuiltinTemplates = useStore((s) => s.setHideBuiltinTemplates);
  const allTemplates = useMemo(
    () =>
      mergeTemplates(
        hideBuiltinTemplates ? [] : BUILTIN_TEMPLATES,
        customTemplates,
      ),
    [customTemplates, hideBuiltinTemplates],
  );
  // A local vault's templates are a host feature (the desktop has a disk, the
  // web client asks its server); a remote vault's are the server's, advertised
  // since 2.46 (#723). The store keeps remoteWorkspaceInfo fresh across
  // connects and disconnects, so this re-renders with it.
  const supportsCustomTemplates =
    workspaceMode === "remote"
      ? remoteWorkspaceInfo?.capabilities?.supportsCustomTemplates === true
      : zenBridge.getCapabilities().supportsCustomTemplates === true;
  const supportsCustomCodeLanguages =
    !!zenBridge.getCapabilities().supportsCustomCodeLanguages;
  // Undo history between launches needs somewhere machine-local that is not
  // the vault, which only the desktop app has. (#793)
  const supportsUndoFile = !!zenBridge.getCapabilities().supportsUndoFile;
  const [templateEditor, setTemplateEditor] = useState<{
    initialRaw?: string;
    sourcePath?: string;
  } | null>(null);
  const openTemplateEditor = async (template: NoteTemplate): Promise<void> => {
    if (!template.sourcePath) return;
    try {
      const raw = await window.zen.readTemplate(template.sourcePath);
      setTemplateEditor({ initialRaw: raw, sourcePath: template.sourcePath });
    } catch (err) {
      console.error("readTemplate failed", err);
    }
  };
  // Editing a built-in forks it into an editable custom file (carrying the
  // built-in's id), which then shadows the built-in everywhere.
  const editBuiltinTemplate = (template: NoteTemplate): void => {
    setTemplateEditor({
      initialRaw: composeTemplateFile({
        name: template.name,
        description: template.description,
        category: template.category,
        titleTemplate: template.titleTemplate,
        targetFolder: template.targetFolder,
        targetSubpath: template.targetSubpath,
        builtinId: template.id,
        body: template.body,
      }),
    });
  };
  const removeTemplate = async (template: NoteTemplate): Promise<void> => {
    if (!template.sourcePath) return;
    const isOverride = !!template.builtinId;
    const confirmed = await confirmApp({
      title: isOverride
        ? tr('settings.reset0ToTheBuiltIn', {0: template.name})
        : tr('settings.deleteTemplate0', {0: template.name}),
      description: isOverride
        ? tr('settings.thisRemovesYourCustomizationsAndRestoresThe')
        : tr('settings.thisRemovesTheTemplateFileNotesAlready'),
      confirmLabel: isOverride ? tr('settings.reset2') : "Delete",
      danger: true,
    });
    if (!confirmed) return;
    await deleteCustomTemplate(template.sourcePath);
  };
  const toggleBuiltinTemplates = async (): Promise<void> => {
    if (hideBuiltinTemplates) {
      setHideBuiltinTemplates(false);
      return;
    }
    const confirmed = await confirmApp({
      title: tr('settings.removeAllBuiltInTemplates'),
      description:
        tr('settings.theShippedTemplatesWillBeHiddenFrom'),
      confirmLabel: tr('settings.remove'),
      danger: true,
    });
    if (!confirmed) return;
    setHideBuiltinTemplates(true);
  };
  const actualthemeId = useStore(s=>s.themeId);
  const themeId = globalEdit ? display!.themeId : actualthemeId;
  const actualthemeFamily = useStore(s=>s.themeFamily);
  const themeFamily = globalEdit ? display!.themeFamily : actualthemeFamily;
  const actualthemeMode = useStore(s=>s.themeMode);
  const themeMode = globalEdit ? display!.themeMode : actualthemeMode;
  const actualsetTheme = useStore(s=>s.setTheme);
  const setTheme:typeof actualsetTheme = globalEdit ? value=>editPreferences({themeMode:value.mode,themeFamily:value.family,themeId:value.id},'global') : actualsetTheme;
  const customThemes = useStore((s) => s.customThemes);
  const overrides = useStore((s) => s.overrides);
  const enabledOverrides = useStore((s) => s.enabledOverrides);
  const setOverrideEnabled = useStore((s) => s.setOverrideEnabled);
  const actualthemeTweaks = useStore(s=>s.themeTweaks);
  const themeTweaks = globalEdit ? display!.themeTweaks : actualthemeTweaks;
  const liveTweak = useStore(s=>s.setThemeTweak);
  const setThemeTweak: typeof liveTweak = globalEdit ? (key,value)=>{const tweaks={...display!.themeTweaks};if (value) tweaks[key]=value;else delete tweaks[key];editPreferences({themeTweaks:tweaks},"global")} : liveTweak;
  const liveReset = useStore(s=>s.resetThemeTweaks);
  const resetThemeTweaks = globalEdit ? ()=> editPreferences({themeTweaks:{}},"global") : liveReset;
  const actualeditorFontSize = useStore(s=>s.editorFontSize);
  const editorFontSize = globalEdit ? display!.editorFontSize : actualeditorFontSize;
  const actualsetEditorFontSize = useStore(s=>s.setEditorFontSize);
  const setEditorFontSize:typeof actualsetEditorFontSize = globalEdit ? value=>editPreferences({editorFontSize:value},'global') : actualsetEditorFontSize;
  const actualeditorLineHeight = useStore(s=>s.editorLineHeight);
  const editorLineHeight = globalEdit ? display!.editorLineHeight : actualeditorLineHeight;
  const actualsetEditorLineHeight = useStore(s=>s.setEditorLineHeight);
  const setEditorLineHeight:typeof actualsetEditorLineHeight = globalEdit ? value=>editPreferences({editorLineHeight:value},'global') : actualsetEditorLineHeight;
  const actualeditorScrollOff = useStore(s=>s.editorScrollOff);
  const editorScrollOff = globalEdit ? display!.editorScrollOff : actualeditorScrollOff;
  const actualsetEditorScrollOff = useStore(s=>s.setEditorScrollOff);
  const setEditorScrollOff:typeof actualsetEditorScrollOff = globalEdit ? value=>editPreferences({editorScrollOff:value},'global') : actualsetEditorScrollOff;
  const actualtimeFormat = useStore(s=>s.timeFormat);
  const timeFormat = globalEdit ? display!.timeFormat : actualtimeFormat;
  const actualsetTimeFormat = useStore(s=>s.setTimeFormat);
  const setTimeFormat:typeof actualsetTimeFormat = globalEdit ? value=>editPreferences({timeFormat:value},'global') : actualsetTimeFormat;
  const actualpreviewMaxWidth = useStore(s=>s.previewMaxWidth);
  const previewMaxWidth = globalEdit ? display!.previewMaxWidth : actualpreviewMaxWidth;
  const actualsetPreviewMaxWidth = useStore(s=>s.setPreviewMaxWidth);
  const setPreviewMaxWidth:typeof actualsetPreviewMaxWidth = globalEdit ? value=>editPreferences({previewMaxWidth:value},'global') : actualsetPreviewMaxWidth;
  const actuallineNumberMode = useStore(s=>s.lineNumberMode);
  const lineNumberMode = globalEdit ? display!.lineNumberMode : actuallineNumberMode;
  const actualsetLineNumberMode = useStore(s=>s.setLineNumberMode);
  const setLineNumberMode:typeof actualsetLineNumberMode = globalEdit ? value=>editPreferences({lineNumberMode:value},'global') : actualsetLineNumberMode;
  const actualviewSettingsScope = useStore(s=>s.viewSettingsScope);
  const viewSettingsScope = globalEdit ? display!.viewSettingsScope : actualviewSettingsScope;
  const actualsetViewSettingsScope = useStore(s=>s.setViewSettingsScope);
  const setViewSettingsScope:typeof actualsetViewSettingsScope = globalEdit ? value=>editPreferences({viewSettingsScope:value},'global') : actualsetViewSettingsScope;
  const actuallineNumberPosition = useStore(s=>s.lineNumberPosition);
  const lineNumberPosition = globalEdit ? display!.lineNumberPosition : actuallineNumberPosition;
  const actualsetLineNumberPosition = useStore(s=>s.setLineNumberPosition);
  const setLineNumberPosition:typeof actualsetLineNumberPosition = globalEdit ? value=>editPreferences({lineNumberPosition:value},'global') : actualsetLineNumberPosition;
  const actualinterfaceFont = useStore(s=>s.interfaceFont);
  const interfaceFont = globalEdit ? display!.interfaceFont : actualinterfaceFont;
  const actualsetInterfaceFont = useStore(s=>s.setInterfaceFont);
  const setInterfaceFont:typeof actualsetInterfaceFont = globalEdit ? value=>editPreferences({interfaceFont:value},'global') : actualsetInterfaceFont;
  const actualtextFont = useStore(s=>s.textFont);
  const textFont = globalEdit ? display!.textFont : actualtextFont;
  const actualsetTextFont = useStore(s=>s.setTextFont);
  const setTextFont:typeof actualsetTextFont = globalEdit ? value=>editPreferences({textFont:value},'global') : actualsetTextFont;
  const actualmonoFont = useStore(s=>s.monoFont);
  const monoFont = globalEdit ? display!.monoFont : actualmonoFont;
  const actualsetMonoFont = useStore(s=>s.setMonoFont);
  const setMonoFont:typeof actualsetMonoFont = globalEdit ? value=>editPreferences({monoFont:value},'global') : actualsetMonoFont;
  const systemFolderLabels = useStore((s) => s.systemFolderLabels);
  const setSystemFolderLabel = useStore((s) => s.setSystemFolderLabel);
  const actualdarkSidebar = useStore(s=>s.darkSidebar);
  const darkSidebar = globalEdit ? display!.darkSidebar : actualdarkSidebar;
  const actualshowWindowTitleBar = useStore(s=>s.showWindowTitleBar);
  const showWindowTitleBar = globalEdit ? display!.showWindowTitleBar : actualshowWindowTitleBar;
  const keepRunningInTray = useTrayStore((s) => s.keepRunningInTray);
  const actualsetShowWindowTitleBar = useStore(s=>s.setShowWindowTitleBar);
  const setShowWindowTitleBar:typeof actualsetShowWindowTitleBar = globalEdit ? value=>editPreferences({showWindowTitleBar:value},'global') : actualsetShowWindowTitleBar;
  const actualsetDarkSidebar = useStore(s=>s.setDarkSidebar);
  const setDarkSidebar:typeof actualsetDarkSidebar = globalEdit ? value=>editPreferences({darkSidebar:value},'global') : actualsetDarkSidebar;
  const actualshowSidebarChevrons = useStore(s=>s.showSidebarChevrons);
  const showSidebarChevrons = globalEdit ? display!.showSidebarChevrons : actualshowSidebarChevrons;
  const actualsetShowSidebarChevrons = useStore(s=>s.setShowSidebarChevrons);
  const setShowSidebarChevrons:typeof actualsetShowSidebarChevrons = globalEdit ? value=>editPreferences({showSidebarChevrons:value},'global') : actualsetShowSidebarChevrons;
  const actualnestedTags = useStore(s=>s.nestedTags);
  const nestedTags = globalEdit ? display!.nestedTags : actualnestedTags;
  const actualsetNestedTags = useStore(s=>s.setNestedTags);
  const setNestedTags:typeof actualsetNestedTags = globalEdit ? value=>editPreferences({nestedTags:value},'global') : actualsetNestedTags;
  const actualpdfExportUseTheme = useStore(s=>s.pdfExportUseTheme);
  const pdfExportUseTheme = globalEdit ? display!.pdfExportUseTheme : actualpdfExportUseTheme;
  const actualsetPdfExportUseTheme = useStore(s=>s.setPdfExportUseTheme);
  const setPdfExportUseTheme:typeof actualsetPdfExportUseTheme = globalEdit ? value=>editPreferences({pdfExportUseTheme:value},'global') : actualsetPdfExportUseTheme;
  const [editingRemoteProfile, setEditingRemoteProfile] = useState<{
    mode: "create" | "edit";
    value?: RemoteWorkspaceProfileInput;
    hasStoredCredential?: boolean;
  } | null>(null);

  // Lazy-load the system font list on mount. Retried on every mount
  // when the list comes back empty (IPC failure / no fonts yet).
  const [systemFonts, setSystemFonts] = useState<string[]>([]);
  // Why a folder-path edit was refused, per folder. Cleared as soon as the same
  // row accepts a value (#533).
  const [folderPathIssues, setFolderPathIssues] = useState<
    Partial<Record<NoteFolder, string | null>>
  >({});
  const [vaultTextSearchCapabilities, setVaultTextSearchCapabilities] =
    useState<VaultTextSearchCapabilities | null>(null);
  const searchToolPaths = useMemo<VaultTextSearchToolPaths>(
    () => ({
      ripgrepPath: ripgrepBinaryPath,
      fzfPath: fzfBinaryPath,
    }),
    [fzfBinaryPath, ripgrepBinaryPath],
  );
  useEffect(() => {
    let cancelled = false;
    void listSystemFonts().then((fonts) => {
      if (!cancelled) setSystemFonts(fonts);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (typeof window.zen.getVaultTextSearchCapabilities !== "function") {
      setVaultTextSearchCapabilities({ ripgrep: false, fzf: false });
      return () => {
        cancelled = true;
      };
    }
    void window.zen.getVaultTextSearchCapabilities(searchToolPaths).then(
      (capabilities) => {
        if (!cancelled) setVaultTextSearchCapabilities(capabilities);
      },
      () => {
        if (!cancelled)
          setVaultTextSearchCapabilities({ ripgrep: false, fzf: false });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [searchToolPaths]);

  const currentRemoteProfileId =
    workspaceMode === "remote"
      ? (remoteWorkspaceInfo?.profileId ?? null)
      : null;

  const openCreateRemoteProfile = useCallback(() => {
    setEditingRemoteProfile({
      mode: "create",
      value: {
        name: "",
        baseUrl: remoteWorkspaceInfo?.baseUrl ?? "http://localhost:7878",
        authToken: null,
        vaultPath: workspaceMode === "remote" ? (vault?.root ?? null) : null,
      },
      hasStoredCredential: false,
    });
  }, [remoteWorkspaceInfo?.baseUrl, vault?.root, workspaceMode]);

  const openEditRemoteProfile = useCallback(
    (profile: RemoteWorkspaceProfile) => {
      setEditingRemoteProfile({
        mode: "edit",
        value: {
          id: profile.id,
          name: profile.name,
          baseUrl: profile.baseUrl,
          vaultPath: profile.vaultPath,
        },
        hasStoredCredential: profile.hasCredential,
      });
    },
    [],
  );

  const submitRemoteProfile = useCallback(
    async (input: RemoteWorkspaceProfileInput) => {
      await saveRemoteWorkspaceProfile(input);
      setEditingRemoteProfile(null);
    },
    [saveRemoteWorkspaceProfile],
  );

  const removeRemoteProfile = useCallback(
    async (profile: RemoteWorkspaceProfile) => {
      const confirmed = await confirmApp({
        title: tr('settings.remove0', {0: profile.name}),
        description:
          tr('settings.thisOnlyRemovesTheSavedConnectionFrom'),
        confirmLabel: tr('settings.remove'),
        danger: true,
      });
      if (!confirmed) return;
      await deleteRemoteWorkspaceProfile(profile.id);
    },
    [deleteRemoteWorkspaceProfile],
  );

  // Family list — Apple is the default, followed by the other families.
  const familyOptions = useMemo<{ id: ThemeFamily; label: string }[]>(
    () => [
      { id: "apple", label: "Apple" },
      { id: "gruvbox", label: "Gruvbox Material" },
      { id: "catppuccin", label: "Catppuccin" },
      { id: "github", label: "GitHub" },
      { id: "solarized", label: "Solarized" },
      { id: "one", label: "One" },
      { id: "nord", label: "Nord" },
      { id: "tokyo-night", label: "Tokyo Night" },
      { id: "kanagawa", label: "Kanagawa" },
      { id: "black-metal", label: "Black Metal" },
      { id: "rose-pine", label: "Rosé Pine" },
    ],
    [],
  );

  // Variants to show in the variant picker.
  //  - Gruvbox ships paired light/dark variants per contrast level, so
  //    we scope to the effective mode (hard+light / hard+dark / …).
  //  - Apple has only two variants (light / dark), which the Mode
  //    selector already handles — the variant picker stays hidden.
  //  - Catppuccin and GitHub each ship variants that ARE the theme
  //    choice (Latte, Frappé, Macchiato, Mocha / Dark, Dark Dimmed,
  //    Dark HC, Light, Light HC, …). Show them all regardless of mode
  //    so users can pick any variant and have the mode auto-align.
  // Track `prefers-color-scheme` so the picker reflects what the user
  // actually sees while in Auto mode. Without this, the contrast row
  // falls back to whatever mode the *stored* themeId belongs to — which
  // can drift away from the rendered theme (resolveAuto picks based on
  // family + system) and makes clicking a contrast variant feel like
  // it's flipping the whole theme to the wrong mode.
  const [prefersDark, setPrefersDark] = useState(() =>
    typeof window !== "undefined"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
      : false,
  );
  useEffect(() => {
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent): void =>
      setPrefersDark(e.matches);
    mql.addEventListener("change", onChange);
    return () => mql.removeEventListener("change", onChange);
  }, []);

  /** What mode the app is *actually rendering* right now. */
  const effectiveMode: "light" | "dark" = useMemo(() => {
    if (themeMode === "auto") return prefersDark ? "dark" : "light";
    return themeMode;
  }, [themeMode, prefersDark]);

  /** Variant id to compare against when highlighting selection. In Auto
   *  mode this is whatever `resolveAuto` produced, since the stored
   *  themeId may not match what's painted on screen. */
  const renderedThemeId = useMemo(
    () =>
      themeMode === "auto"
        ? resolveAuto(themeFamily, prefersDark, themeId)
        : themeId,
    [themeId, themeFamily, themeMode, prefersDark],
  );

  const visibleVariants = useMemo(() => {
    if (themeFamily === "gruvbox") {
      return THEMES.filter(
        (t) => t.family === "gruvbox" && t.mode === effectiveMode,
      );
    }
    // Families with only a light/dark pair don't need a variant picker —
    // the Mode selector above already handles the toggle.
    const simpleFamilies: ThemeFamily[] = [
      "apple",
      "solarized",
      "one",
      "nord",
      "tokyo-night",
      "black-metal",
    ];
    if (simpleFamilies.includes(themeFamily)) return [];
    return THEMES.filter((t) => t.family === themeFamily);
  }, [themeFamily, effectiveMode]);

  const pickFamily = (family: ThemeFamily): void => {
    // Custom themes have their own picker section.
    if (family === "custom") return;
    // `resolveAuto` is the single source of truth for a family's default variant
    // (it also carries the current variant across modes), so every built-in
    // family resolves here automatically — no separate map to keep in sync.
    setTheme({
      id: resolveAuto(family, effectiveMode === "dark", themeId),
      family,
      mode: themeMode,
    });
  };

  const pickMode = (mode: ThemeMode): void => {
    if (mode === "auto") {
      setTheme({ id: themeId, family: themeFamily, mode: "auto" });
      return;
    }
    // A custom theme keeps its single id (`custom-<slug>`) and just changes the
    // mode — clamped to what the theme supports (a dark-only theme ignores a
    // "light" pick). Built-in families fall through to the variant logic below.
    if (themeFamily === "custom") {
      const slug = customThemeSlugFromId(themeId);
      const theme = slug ? customThemes.find((t) => t.slug === slug) : null;
      if (theme && customThemeSupportsMode(theme, mode)) {
        setTheme({ id: `custom-${theme.slug}`, family: "custom", mode });
      }
      return;
    }
    // Flip to the mode-equivalent variant in the same family. For
    // Gruvbox we also try to preserve the user's chosen contrast.
    const currentVariant = THEMES.find((t) => t.id === themeId)?.variant;
    const candidate =
      THEMES.find(
        (t) =>
          t.family === themeFamily &&
          t.mode === mode &&
          t.variant === currentVariant,
      ) ?? THEMES.find((t) => t.family === themeFamily && t.mode === mode);
    if (candidate) setTheme({ id: candidate.id, family: themeFamily, mode });
  };

  const pickVariant = (id: string): void => {
    const t = THEMES.find((x) => x.id === id);
    if (!t) return;
    // Preserve the user's mode toggle. In Auto we keep the mode auto and
    // store the picked variant — `resolveAuto` will carry the variant
    // forward when the system flips light/dark. In an explicit mode the
    // variant's native mode already matches because the picker filtered
    // by `effectiveMode`.
    const nextMode: ThemeMode = themeMode === "auto" ? "auto" : t.mode;
    setTheme({ id: t.id, family: t.family, mode: nextMode });
  };

  const pickCustomTheme = (theme: CustomTheme): void => {
    if (theme.error) return;
    // A both-mode theme follows the global light/dark/auto toggle; a single-mode
    // theme pins its one mode.
    const mode: ThemeMode = theme.modes === "both" ? themeMode : theme.modes;
    setTheme({ id: `custom-${theme.slug}`, family: "custom", mode });
  };

  const revealThemesFolder = (): void => {
    void window.zen.revealCustomThemesDir?.();
  };

  const revealCustomTheme = (theme: CustomTheme): void => {
    void window.zen.revealCustomThemesDir?.(theme.slug);
  };

  const removeCustomTheme = async (theme: CustomTheme): Promise<void> => {
    const ok = await confirmApp({
      title: tr('settings.remove0', {0: theme.name}),
      description: tr('settings.thisDeletesThe0FolderFromYour', {0: theme.slug}),
      confirmLabel: tr('settings.remove'),
      danger: true,
    });
    if (!ok) return;
    // If the theme being removed is the active one, step back to a built-in
    // first so the UI doesn't fall through to the default theme mid-delete.
    if (customThemeSlugFromId(themeId) === theme.slug) {
      setTheme({
        id: effectiveMode === "dark" ? "apple-dark" : "apple-light",
        family: "apple",
        mode: themeMode,
      });
    }
    await window.zen.deleteCustomTheme?.(theme.slug);
    refreshCustomThemes();
  };

  const createTheme = async (): Promise<void> => {
    const name = await promptApp({
      title: tr('settings.newTheme'),
      description:
        tr('settings.createsAFolderWithAManifestJson'),
      placeholder: tr('settings.myTheme'),
      initialValue: tr('settings.myTheme'),
      okLabel: tr('settings.create'),
    });
    if (name === null) return;
    const slug = await window.zen.createCustomTheme?.({
      name: name.trim() || tr('settings.myTheme'),
    });
    if (slug) {
      refreshCustomThemes();
      void window.zen.revealCustomThemesDir?.(slug);
    }
  };

  // Keep the swatches showing the *active theme's* colors: re-read each token
  // whenever the applied theme changes (data-theme / data-theme-mode flip on
  // <html>), via an observer so it's robust to React effect ordering.
  const [themeColors, setThemeColors] = useState<Record<string, string>>({});
  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const read = (): void => {
      const next: Record<string, string> = {};
      for (const t of TWEAKABLE_TOKENS) {
        if ((t.kind ?? "color") === "color")
          next[t.token] = rgbVarToHex(t.token);
      }
      setThemeColors(next);
    };
    read();
    const obs = new MutationObserver(read);
    obs.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-theme-mode"],
    });
    return () => obs.disconnect();
  }, []);

  const copyTweaksCss = (): void => {
    void navigator.clipboard
      ?.writeText(buildTweaksCss(themeTweaks))
      .catch(() => {});
  };

  const renderTweak = (t: TweakableToken) => {
    const tweaked = themeTweaks[t.slug] != null;
    const resetBtn = tweaked ? (
      <button
        type="button"
        onClick={() => setThemeTweak(t.slug, null)}
        title={tr('settings.reset0', {0: t.label})}
        className="shrink-0 text-ink-400 transition-colors hover:text-ink-800"
      >
        ↺
      </button>
    ) : null;

    if (t.kind === "preset") {
      const current = themeTweaks[t.slug] ?? "default";
      return (
        <div
          key={t.slug}
          className="flex items-center gap-3 text-xs text-ink-700"
        >
          <span className="w-32 shrink-0 truncate">{t.label}</span>
          <div className="inline-flex rounded-xl border border-paper-300/70 bg-paper-100/75 p-1">
            {(t.options ?? []).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() =>
                  setThemeTweak(
                    t.slug,
                    opt.value === "default" ? null : opt.value,
                  )
                }
                className={[
                  "rounded-lg px-3 py-1 text-xs transition-colors",
                  current === opt.value
                    ? "bg-paper-50 text-ink-900 shadow-sm"
                    : "text-ink-600 hover:text-ink-900",
                ].join(" ")}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      );
    }

    return (
      <label
        key={t.slug}
        className="flex items-center gap-2 text-xs text-ink-700"
      >
        <input
          type="color"
          value={themeTweaks[t.slug] ?? themeColors[t.token] ?? "#000000"}
          onInput={(e) =>
            setThemeTweak(t.slug, (e.target as HTMLInputElement).value)
          }
          aria-label={`${t.label} color`}
          className="h-7 w-9 shrink-0 cursor-pointer rounded-md border border-paper-300/70 bg-transparent p-0"
        />
        <span className="flex-1 truncate">{t.label}</span>
        {resetBtn}
      </label>
    );
  };

  const openDevTools = (): void => {
    void window.zen.toggleDevTools?.();
  };

  const revealOverridesFolder = (): void => {
    void window.zen.revealOverridesDir?.();
  };

  const revealOverride = (override: Override): void => {
    void window.zen.revealOverridesDir?.(override.name);
  };

  const removeOverride = async (override: Override): Promise<void> => {
    const ok = await confirmApp({
      title: tr('settings.remove0', {0: override.name}),
      description: tr('settings.thisDeletes0FromYourOverridesFolder', {0: override.name}),
      confirmLabel: tr('settings.remove'),
      danger: true,
    });
    if (!ok) return;
    await window.zen.deleteOverride?.(override.name);
    refreshOverrides();
  };

  const ref = useRef<HTMLDivElement | null>(null);
  const navSearchRef = useRef<HTMLInputElement | null>(null);
  const [initialSettingsTarget] = useState(consumeSettingsTarget);
  // A Cloud surface (Review or Set up on the Cloud status, Space r, the
  // palette) sends the person to This vault, which the Cloud page draws only
  // once its account and link have loaded. This vault takes the keyboard
  // then, once: coming back to the page later opens it at its top like any
  // other page.
  const opensOnCloudVault =
    supportsCloudSync && initialSettingsTarget === "cloud";
  const [cloudVaultReveal, setCloudVaultReveal] = useState(opensOnCloudVault);
  const settleCloudVaultReveal = useCallback(() => setCloudVaultReveal(false), []);
  // Settings draws its own backdrop and panel, so it never got the focus
  // handling the shared Modal shell gives every other dialog: the keyboard
  // stayed on the editor underneath and typing edited the note behind the
  // open window. Opening lands on the settings search, the first thing a
  // keyboard user reaches for. On a touch device a focused input would raise
  // the on-screen keyboard over the panel, and opened for This vault the
  // search is not what was asked for, so the panel holds focus instead.
  useDialogFocus(
    ref,
    isTouchPrimaryDevice() || opensOnCloudVault ? ref : navSearchRef,
  );
  const settingsSearchHighlightTimerRef = useRef<number | null>(null);
  const initialExtTarget =
    initialSettingsTarget && typeof initialSettingsTarget === "object"
      ? initialSettingsTarget
      : null;
  const [activeCategory, setActiveCategory] = useState<SettingsCategoryId>(
    () =>
      initialExtTarget
        ? initialExtTarget.category
        : initialSettingsTarget === "external-links"
          ? "editor"
          : initialSettingsTarget === "periodic-notes"
            ? "vault"
            : typeof initialSettingsTarget === "string"
              ? initialSettingsTarget
              : "appearance",
  );
  // Per-category active sub-tab (dense categories split their content into sub-tabs).
  const [activeSubTabByCategory, setActiveSubTabByCategory] = useState<
    Partial<Record<SettingsCategoryId, string>>
  >(() =>
    initialExtTarget?.subTab
      ? { [initialExtTarget.category]: initialExtTarget.subTab }
      : initialSettingsTarget === "external-links"
        ? { editor: "links" }
        : initialSettingsTarget === "periodic-notes"
          ? { vault: "periodic" }
          : {},
  );
  const [activeSearchResultId, setActiveSearchResultId] = useState<
    string | null
  >(null);
  const [navQuery, setNavQuery] = useState("");
  const availableVaultTextSearchTools = [
    vaultTextSearchCapabilities?.ripgrep ? "ripgrep" : null,
    vaultTextSearchCapabilities?.fzf ? "fzf" : null,
  ].filter((value): value is string => !!value);
  const resolvedVaultTextSearchBackend = useMemo(
    () =>
      resolveVaultTextSearchBackend(
        vaultTextSearchBackend,
        vaultTextSearchCapabilities,
      ),
    [vaultTextSearchBackend, vaultTextSearchCapabilities],
  );
  const resolvedVaultTextSearchMessage = useMemo(() => {
    if (!vaultTextSearchCapabilities)
      return tr('settings.checkingConfiguredSearchTools');
    if (vaultTextSearchBackend === "builtin") {
      return tr('settings.currentRuntimeBackendBuiltInByExplicit');
    }
    if (vaultTextSearchBackend === "ripgrep") {
      return vaultTextSearchCapabilities.ripgrep
        ? tr('settings.currentRuntimeBackendRipgrep')
        : tr('settings.currentRuntimeBackendBuiltInFallbackBecause');
    }
    if (vaultTextSearchBackend === "fzf") {
      return vaultTextSearchCapabilities.fzf
        ? tr('settings.currentRuntimeBackendFzf')
        : tr('settings.currentRuntimeBackendBuiltInFallbackBecause2');
    }
    if (vaultTextSearchCapabilities.fzf) {
      return tr('settings.currentRuntimeBackendFzfSelectedAutomatically');
    }
    if (vaultTextSearchCapabilities.ripgrep) {
      return tr('settings.currentRuntimeBackendRipgrepSelectedAutomatically');
    }
    return tr('settings.currentRuntimeBackendBuiltInBecauseNo');
  }, [vaultTextSearchBackend, vaultTextSearchCapabilities]);

  // Dismiss Settings and hand keyboard focus back to the editor so vim motions
  // and typing work immediately, matching how the palette modals close. Used by
  // the explicit dismiss actions (Esc, backdrop, Done) — not the "learn how"
  // link, which navigates to the Help view and manages its own focus. (#415)
  const closeSettings = useCallback((): void => {
    setSettingsOpen(false);
    focusEditorNormalMode();
  }, [setSettingsOpen]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      // Don't close Settings on Esc while a nested editor/modal is open —
      // that would discard in-progress work (e.g. a template draft). Those
      // modals handle Esc themselves (Vim normal mode, etc.).
      if (e.key === "Escape" && !templateEditor && !editingRemoteProfile) {
        closeSettings();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [closeSettings, templateEditor, editingRemoteProfile]);

  useEffect(() => {
    return () => {
      if (settingsSearchHighlightTimerRef.current != null) {
        window.clearTimeout(settingsSearchHighlightTimerRef.current);
      }
    };
  }, []);

  const jumpToSettingsSearchTarget = useCallback((targetId: string): void => {
    if (settingsSearchHighlightTimerRef.current != null) {
      window.clearTimeout(settingsSearchHighlightTimerRef.current);
      settingsSearchHighlightTimerRef.current = null;
    }

    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        const root = ref.current;
        if (!root) return;

        const target = findSettingsSearchTarget(root, targetId);
        if (!target) return;

        clearSettingsSearchHighlights(root);
        target.dataset.settingsSearchHighlight = "true";
        target.scrollIntoView({ block: "center", behavior: "smooth" });

        settingsSearchHighlightTimerRef.current = window.setTimeout(() => {
          delete target.dataset.settingsSearchHighlight;
          settingsSearchHighlightTimerRef.current = null;
        }, 2000);
      });
    });
  }, []);

  const initialExtSettingId = initialExtTarget?.settingId;
  useEffect(() => {
    if (!initialExtSettingId) return;
    jumpToSettingsSearchTarget(initialExtSettingId);
  }, [initialExtSettingId, jumpToSettingsSearchTarget]);

  const leaderKeyHintsTargetId = vimMode ? "leader-key-hints" : "vim-mode";
  const wrappedLineMotionsTargetId = vimMode
    ? "wrapped-line-motions"
    : "vim-mode";
  const vimYankToClipboardTargetId = vimMode
    ? "vim-yank-to-clipboard"
    : "vim-mode";
  const vimBlockImeTargetId = vimMode
    ? "vim-block-ime-in-normal-mode"
    : "vim-mode";
  const leaderHintBehaviorTargetId =
    vimMode && whichKeyHints ? "leader-hint-behavior" : leaderKeyHintsTargetId;
  const leaderHintDurationTargetId =
    vimMode && whichKeyHints && whichKeyHintMode === "timed"
      ? "leader-hint-duration"
      : leaderHintBehaviorTargetId;
  const dailyNotesTasksDueTargetId = vaultSettings.dailyNotes.enabled
    ? "daily-notes-tasks-due-on-date"
    : "enable-daily-notes";
  const dailyNotesRolloverTargetId = vaultSettings.dailyNotes.enabled
    ? "daily-notes-rollover"
    : "enable-daily-notes";

  const {overview: connected} = useSupervisor();
  const liveChat = useChatDisplayPrefs();
  const chatPrefs: typeof liveChat = globalEdit ? {...liveChat,...normalizeChatDisplayPrefs(globalPrefs),setPref:(key,value)=>editPreferences({[key]:value},'global'), reset:()=>editPreferences({...DEFAULT_CHAT_DISPLAY_PREFS},'global')} : liveChat;
  const liveStyle = useActivityBarPrefs((s)=>s.style);
  const activityBarStyle = globalEdit ? parseStyle(globalPrefs.activityBarStyle) : liveStyle;
  const liveSetStyle = useActivityBarPrefs(s=>s.setStyle);
  const setActivityBarStyle: typeof liveSetStyle = globalEdit ? style=>editPreferences({activityBarStyle:style},'global') : liveSetStyle;
  const liveSize = useActivityBarPrefs((s)=>s.size);
  const activityBarSize = globalEdit ? parseSize(globalPrefs.activityBarSize) : liveSize;
  const liveSetSize = useActivityBarPrefs(s=>s.setSize);
  const setActivityBarSize: typeof liveSetSize = globalEdit ? size=>editPreferences({activityBarSize:size},'global') : liveSetSize;
  const livePosition = useActivityBarPrefs((s)=>s.position);
  const activityBarPosition = globalEdit ? parsePosition(globalPrefs.activityBarPosition) : livePosition;
  const liveSetPosition = useActivityBarPrefs(s=>s.setPosition);
  const setActivityBarPosition: typeof liveSetPosition = globalEdit ? position=>editPreferences({activityBarPosition:position},'global') : liveSetPosition;
  const liveHidden = useActivityBarPrefs((s)=>s.hidden);
  const activityBarHidden = globalEdit ? parseHidden(globalPrefs.activityBarHidden) : liveHidden;
  const liveSetHidden = useActivityBarPrefs(s=>s.setHidden);
  const setActivityBarHidden: typeof liveSetHidden = globalEdit ? hidden=>editPreferences({activityBarHidden:hidden},'global') : liveSetHidden;
  const chatPreviewProps = chatDisplayRootProps(chatPrefs);
  const loadedExtensions = useExtensions((s) => s.extensions);
  const loadedGlobalExtensions = useExtensions((s) => s.globalExtensions);
  const configurableExtensions = useMemo(() => {
    const byName = new Map<string, Extension>();
    for (const ext of loadedGlobalExtensions) {
      if (!ext.error) byName.set(ext.name, ext);
    }
    for (const ext of loadedExtensions) {
      if (!ext.error) byName.set(ext.name, ext);
    }
    return [...byName.values()]
      .filter((ext) => {
        if (ext.settings?.custom === true) return true;
        return (ext.settings?.fields ?? []).some(
          (field) => !field.hidden && field.type !== "json",
        );
      })
      .sort((a, b) => {
        const orderDiff = (a.order ?? 999) - (b.order ?? 999);
        if (orderDiff !== 0) return orderDiff;
        const titleA = localizedSettingText(a.title || a.name, a.title_i18n, locale);
        const titleB = localizedSettingText(b.title || b.name, b.title_i18n, locale);
        return titleA.localeCompare(titleB);
      });
  }, [loadedExtensions, loadedGlobalExtensions, locale]);
  const extensionSubTabs = useMemo<SettingsSubTab[]>(() => {
    return configurableExtensions.map((ext) => {
      const extTitle = localizedSettingText(ext.title || ext.name, ext.title_i18n, locale);
      const visibleFields = (ext.settings?.fields ?? []).filter(
        (field) => !field.hidden && field.type !== "json",
      );
      return {
        id: ext.name,
        title: extTitle,
        description: tr("settings.extensionsDescription"),
        searchIds: visibleFields.map((field) => `ext-setting:${ext.name}:${field.key}`),
        content: <ExtensionSettingsSubPane extension={ext} locale={locale} />,
      };
    });
  }, [configurableExtensions, locale]);
  const extensionSearchItems = useMemo(() => {
    return configurableExtensions.flatMap((ext) => {
      const extTitle = localizedSettingText(ext.title || ext.name, ext.title_i18n, locale);
      const groupsById = new Map<string, ExtensionSettingGroup>(
        (ext.settings?.groups ?? []).map((group) => [group.id, group]),
      );
      return (ext.settings?.fields ?? [])
        .filter((field) => !field.hidden && field.type !== "json")
        .map((field) => {
          const fieldTitle = localizedSettingText(field.title, field.title_i18n, locale);
          const fieldDesc = field.description
            ? localizedSettingText(field.description, field.description_i18n, locale)
            : "";
          const group = field.group ? groupsById.get(field.group) : undefined;
          const groupTitle = group
            ? localizedSettingText(group.title, group.title_i18n, locale)
            : "";
          return {
            id: `ext-setting:${ext.name}:${field.key}`,
            title: `${extTitle} · ${fieldTitle}`,
            description: fieldDesc,
            keywords: [ext.name, extTitle, field.key, fieldTitle, fieldDesc, groupTitle].filter(
              Boolean,
            ),
          };
        });
    });
  }, [configurableExtensions, locale]);
  const categories: SettingsCategory[] = [
    {
      id: "extensions",
      title: tr("settings.extensions"),
      description: tr("settings.extensionsDescription"),
      keywords: [
        "extension",
        "extensions",
        "plugin",
        "扩展",
        "插件",
        ...configurableExtensions.flatMap((ext) => [
          ext.name,
          localizedSettingText(ext.title || ext.name, ext.title_i18n, locale),
        ]),
      ],
      searchItems: extensionSearchItems,
      ...(extensionSubTabs.length
        ? { subTabs: extensionSubTabs }
        : {
            content: (
              <div className="rounded-3xl border border-dashed border-paper-300/70 bg-paper-50/35 px-6 py-10 text-center text-sm text-ink-500">
                {tr("settings.noExtensionsWithSettings")}
              </div>
            ),
          }),
    },
    {
      id: "notifications",
      title: tr('nav.notifications'),
      description: tr('settings.backgroundSessionsAndApprovalAlerts'),
      keywords: ["desktop", "notification", "favicon", "tab", "flash", "sound", "volume", "preview", "桌面通知", "拍板", "标签页", "闪烁", "提示音", "音效", "音量", "试听", "角标"],
      content: <Section title={tr('nav.notifications')}><DesktopPreference /></Section>,
    },
    {
      id: "chat",
      title: tr('settings.chatAppearance'),
      description: tr('settings.customizeWidthADETurnsTextDensityCode'),
      keywords: ["chat", "session", "会话", "聊天", "宽度", "mermaid", "代码", "气泡", "ade", "字号", "密度"],
      searchItems: [
        { id: "chat-width-preset", title: tr('settings.defaultReadingWidth'), description: tr('settings.maximumWidthOfMessagesAndComposer'), keywords: ["width", "宽度", "铺满", "standard", "wide", "full"] },
        { id: "chat-density", title: tr('settings.density'), description: tr('settings.messageSpacingAndPadding'), keywords: ["density", "compact", "spacious", "密度", "紧凑", "宽松"] },
        { id: "chat-font-size", title: tr('settings.chatFontSize'), description: tr('settings.adjustMessageAndComposerText'), keywords: ["font", "size", "字号"] },
        { id: "chat-line-height", title: tr('settings.chatLineHeight'), description: tr('settings.spacingBetweenLines'), keywords: ["line height", "行高"] },
        { id: "chat-message-style", title: tr('settings.messageStyle'), description: tr('settings.adeDocumentMinimalOrBubbles'), keywords: ["style", "ade", "minimal", "bubble", "气泡", "布局"] },
        { id: "chat-user-accent", title: tr('settings.userMessageAccent'), description: tr('settings.highlightQuestions'), keywords: ["user", "accent", "强调", "用户消息"] },
        { id: "chat-role-headers", title: tr('settings.showRoleHeaders'), description: tr('settings.showYouAndMaxaRoleAboveMessages'), keywords: ["role", "header", "角色", "标识"] },
        { id: "chat-turn-numbers", title: tr('settings.showTurnNumbers'), description: tr('settings.numberTurnsInHeaders'), keywords: ["turn", "cycle", "回合", "编号"] },
        { id: "chat-turn-dividers", title: tr('settings.showTurnDividers'), description: tr('settings.drawASubtleLineBelowReplies'), keywords: ["divider", "分隔线"] },
        { id: "chat-code-font-size", title: tr('settings.codeFontSize'), description: tr('settings.textSizeForCodeAndTables'), keywords: ["code", "font", "代码"] },
        { id: "chat-code-wrap", title: tr('settings.wrapCode'), description: tr('settings.wrapLongLinesOrScrollHorizontally'), keywords: ["wrap", "换行", "代码"] },
        { id: "chat-code-max-height", title: tr('settings.maximumCodeHeight'), description: tr('settings.scrollWithinLongCodeBlocks'), keywords: ["max height", "折叠", "高度"] },
        { id: "chat-render-mermaid", title: tr('settings.renderMermaidAndDiagrams'), description: tr('settings.renderMermaidD2AndTikzFences'), keywords: ["mermaid", "diagram", "图表"] },
        { id: "chat-actions-visibility", title: tr('settings.messageActions'), description: tr('settings.showCopyRewindAndForkAlwaysOr'), keywords: ["actions", "hover", "always", "操作栏"] },
        { id: "chat-auto-expand-tools", title: tr('settings.expandToolActivity'), description: tr('settings.expandToolDetailsDuringRuns'), keywords: ["tools", "activity", "展开", "过程"] },
        { id: "chat-auto-collapse-composer", title: tr('settings.collapseComposerAfterSending'), description: tr('settings.allowMoreSpaceForMessages'), keywords: ["composer", "collapse", "发送", "折叠", "输入框"] },
      ],
      content: (
        <div className="space-y-6">
          <Section
            title={tr('settings.livePreview')}
            description={tr('settings.previewLayoutDensityTypographyAndCode')}
          >
            <div className="px-5 py-4">
              <div
                className="zn-chat rounded-xl border border-paper-300/80 bg-paper-50/70 px-4 py-3"
                {...chatPreviewProps}
              >
                <div className="zn-chat-message" data-user="true" style={{ marginTop: 0 }}>
                  {chatPrefs.showRoleHeaders && (
                    <div className="zn-chat-role-bar">
                      <span className="zn-chat-role-badge" data-user="true">
                        <span className="zn-chat-role-dot" aria-hidden="true" />
                        <span>{tr('sessions.you')}</span>
                      </span>
                      {chatPrefs.showTurnNumbers && <span className="zn-chat-cycle">#1</span>}
                    </div>
                  )}
                  <div className="zn-chat-markdown">
                    <p style={{ marginBlock: 0 }}>{tr('settings.whyAreOnlyTwoSessionsListedDraw')}</p>
                  </div>
                </div>
                <div className="zn-chat-message" data-user="false" style={{ marginBottom: 0 }}>
                  {chatPrefs.showRoleHeaders && (
                    <div className="zn-chat-role-bar">
                      <span className="zn-chat-role-badge" data-user="false">
                        <span className="zn-chat-role-dot" aria-hidden="true" />
                        <span>Maxa · @architect</span>
                      </span>
                      {chatPrefs.showTurnNumbers && <span className="zn-chat-cycle">#1</span>}
                    </div>
                  )}
                  <div className="zn-chat-markdown">
                    <p>{tr('settings.found37TruncatedUTF8SequencesCausing')}</p>
                    <pre style={{ marginBottom: 0 }}>
                      <code className="hljs">
                        <span className="hljs-keyword">const</span> mode = <span className="hljs-string">"{chatPrefs.messageStyle}"</span>; <span className="hljs-comment">// width={chatPrefs.widthPreset}, code={chatPrefs.codeFontSize}px</span>
                      </code>
                    </pre>
                  </div>
                  <div
                    className="zn-chat-actions flex gap-3 text-xs text-ink-500"
                    style={{ opacity: chatPrefs.actionsVisibility === "always" ? 1 : 0.65 }}
                  >
                    <span>{tr('sessions.copySource')}</span>
                    <span>{tr('settings.activityTrace')}</span>
                    <span>{tr('sessions.fork')}</span>
                  </div>
                </div>
              </div>
              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  onClick={() => chatPrefs.reset()}
                  className="rounded-lg border border-paper-300/80 px-3 py-1.5 text-xs text-ink-600 transition-colors hover:bg-paper-200 hover:text-ink-900"
                >
                  {tr('settings.restoreDefaults')}
                </button>
              </div>
            </div>
          </Section>

          <Section
            title={tr('settings.layoutAndTypography')}
            description={tr('settings.adjustReadingWidthPaddingAndTypography')}
          >
            <PreferenceRow settingId="chat-width-preset"><SegmentedRow<ChatWidthPreset>
              label={tr('settings.defaultReadingWidth')}
              description={tr('settings.maximumWidthForMessagesAndComposerSynced')}
              value={chatPrefs.widthPreset}
              settingId="chat-width-preset"
              options={[
                { value: "standard", label: tr('settings.standard54rem') },
                { value: "wide", label: tr('settings.wide76rem') },
                { value: "full", label: tr('settings.full100') },
              ]}
              onChange={(next) => chatPrefs.setPref("widthPreset", next)}
            /></PreferenceRow>
            <PreferenceRow settingId="chat-density"><SegmentedRow<ChatDensity>
              label={tr('settings.density')}
              description={tr('settings.compactForDebuggingSpaciousForLongReads')}
              value={chatPrefs.density}
              settingId="chat-density"
              options={[
                { value: "compact", label: tr('settings.compact') },
                { value: "comfortable", label: tr('settings.comfortable') },
                { value: "spacious", label: tr('settings.spacious') },
              ]}
              onChange={(next) => chatPrefs.setPref("density", next)}
            /></PreferenceRow>
            <PreferenceRow settingId="chat-font-size"><SliderRow
              label={tr('settings.chatFontSize')}
              description={tr('settings.appliesToMessagesAndComposerIndependentOf')}
              value={chatPrefs.fontSize}
              min={13}
              max={20}
              step={1}
              unit="px"
              settingId="chat-font-size"
              onChange={(next) => chatPrefs.setPref("fontSize", next)}
            /></PreferenceRow>
            <PreferenceRow settingId="chat-line-height"><SliderRow
              label={tr('settings.chatLineHeight')}
              description={tr('settings.verticalSpacingForParagraphsAndLists')}
              value={chatPrefs.lineHeight}
              min={1.35}
              max={1.95}
              step={0.05}
              settingId="chat-line-height"
              format={(v) => v.toFixed(2)}
              onChange={(next) => chatPrefs.setPref("lineHeight", next)}
            /></PreferenceRow>
          </Section>

          <Section
            title={tr('settings.messagesAndTurns')}
            description={tr('settings.distinguishQuestionsRepliesAndSpeakers')}
          >
            <PreferenceRow settingId="chat-message-style"><SegmentedRow<ChatMessageStyle>
              label={tr('settings.messageStyle')}
              description={tr('settings.adeGivesDiagramsFullWidthMinimalIs')}
              value={chatPrefs.messageStyle}
              settingId="chat-message-style"
              options={[
                { value: "ade", label: tr('settings.adeDocument') },
                { value: "minimal", label: tr('settings.minimal') },
                { value: "bubble", label: tr('settings.classicBubbles') },
              ]}
              onChange={(next) => chatPrefs.setPref("messageStyle", next)}
            /></PreferenceRow>
            <PreferenceRow settingId="chat-user-accent"><SegmentedRow<ChatUserAccentStyle>
              label={tr('settings.userAccent')}
              description={tr('settings.highlightYourMessages')}
              value={chatPrefs.userAccentStyle}
              settingId="chat-user-accent"
              options={[
                { value: "bar", label: tr('settings.leftBar') },
                { value: "tint", label: tr('settings.tint') },
                { value: "outline", label: tr('settings.outline') },
              ]}
              onChange={(next) => chatPrefs.setPref("userAccentStyle", next)}
            /></PreferenceRow>
            <PreferenceRow settingId="chat-role-headers"><ToggleRow
              label={tr('settings.showRoleHeaders')}
              description={tr('settings.showYouOrMaxaRoleAboveEach')}
              value={chatPrefs.showRoleHeaders}
              settingId="chat-role-headers"
              onChange={(next) => chatPrefs.setPref("showRoleHeaders", next)}
            /></PreferenceRow>
            <PreferenceRow settingId="chat-turn-numbers"><ToggleRow
              label={tr('settings.showTurnNumbers')}
              description={tr('settings.showTurnNumbersToHelpLocateForks')}
              value={chatPrefs.showTurnNumbers}
              settingId="chat-turn-numbers"
              onChange={(next) => chatPrefs.setPref("showTurnNumbers", next)}
            /></PreferenceRow>
            <PreferenceRow settingId="chat-turn-dividers"><ToggleRow
              label={tr('settings.showTurnDividers')}
              description={tr('settings.drawASubtleLineBetweenTurns')}
              value={chatPrefs.showTurnDividers}
              settingId="chat-turn-dividers"
              onChange={(next) => chatPrefs.setPref("showTurnDividers", next)}
            /></PreferenceRow>
          </Section>

          <Section
            title={tr('settings.codeDiagramsAndActions')}
            description={tr('settings.configureSnippetsDiagramsAndToolPanels')}
          >
            <PreferenceRow settingId="chat-code-font-size"><SliderRow
              label={tr('settings.codeFontSize')}
              description={tr('settings.fontSizeForFencedBlocksAndTables')}
              value={chatPrefs.codeFontSize}
              min={11}
              max={16}
              step={1}
              unit="px"
              settingId="chat-code-font-size"
              onChange={(next) => chatPrefs.setPref("codeFontSize", next)}
            /></PreferenceRow>
            <PreferenceRow settingId="chat-code-wrap"><ToggleRow
              label={tr('settings.wrapCode')}
              description={tr('settings.wrapLongLinesOrScrollHorizontally2')}
              value={chatPrefs.codeWrap}
              settingId="chat-code-wrap"
              onChange={(next) => chatPrefs.setPref("codeWrap", next)}
            /></PreferenceRow>
            <PreferenceRow settingId="chat-code-max-height"><SegmentedRow<ChatCodeMaxHeight>
              label={tr('settings.maximumCodeHeight')}
              description={tr('settings.scrollInsideLongBlocks')}
              value={chatPrefs.codeMaxHeight}
              settingId="chat-code-max-height"
              options={[
                { value: "none", label: tr('supervisor.any2') },
                { value: "sm", label: "240px" },
                { value: "md", label: "400px" },
                { value: "lg", label: "600px" },
              ]}
              onChange={(next) => chatPrefs.setPref("codeMaxHeight", next)}
            /></PreferenceRow>
            <PreferenceRow settingId="chat-render-mermaid"><ToggleRow
              label={tr('settings.renderMermaidAndDiagrams')}
              description={tr('settings.renderMermaidD2AndTikzBlocksAs')}
              value={chatPrefs.renderMermaid}
              settingId="chat-render-mermaid"
              onChange={(next) => chatPrefs.setPref("renderMermaid", next)}
            /></PreferenceRow>
            <PreferenceRow settingId="chat-actions-visibility"><SegmentedRow<ChatActionsVisibility>
              label={tr('settings.messageActions')}
              description={tr('settings.chooseWhenToDisplayMessageActions')}
              value={chatPrefs.actionsVisibility}
              settingId="chat-actions-visibility"
              options={[
                { value: "hover", label: tr('settings.onHover') },
                { value: "always", label: tr('settings.always') },
              ]}
              onChange={(next) => chatPrefs.setPref("actionsVisibility", next)}
            /></PreferenceRow>
            <PreferenceRow settingId="chat-auto-expand-tools"><ToggleRow
              label={tr('settings.expandToolActivity')}
              description={tr('settings.expandStepsWhileToolsRun')}
              value={chatPrefs.autoExpandTools}
              settingId="chat-auto-expand-tools"
              onChange={(next) => chatPrefs.setPref("autoExpandTools", next)}
            /></PreferenceRow>
            <PreferenceRow settingId="chat-auto-collapse-composer"><ToggleRow
              label={tr('settings.collapseComposerAfterSending')}
              description={tr('settings.collapseAfterSendingExpandToContinue')}
              value={chatPrefs.autoCollapseComposer}
              settingId="chat-auto-collapse-composer"
              onChange={(next) => chatPrefs.setPref("autoCollapseComposer", next)}
            /></PreferenceRow>
          </Section>
        </div>
      ),
    },
    {id:"channels",title:tr('settings.channels'),description:tr('settings.telegramTopicsAndWeComConnections'),keywords:["telegram","wecom","通道"],content:<div className="sv rounded-lg" style={{height:'auto'}}><ServiceScope host><Channels/></ServiceScope></div>},
    {
      id: "quota",
      title: tr('settings.quota'),
      description: tr('settings.viewAndRefreshAntigravityQuota'),
      keywords: [
        "配额",
        "刷新配额",
        "quota",
        "agy",
        "决策模型",
        "决策网关",
        "decision",
        "decision-2",
        "openrouter",
        "gemini",
        "typesafe",
        "jev",
        "zdr",
        "渠道",
        "模型",
        "provider",
        "model",
      ],
      content: (
        <div className="sv rounded-lg" style={{ height: "auto" }}>
          <ServiceScope host>
            <div className="sv-stack">
              <QuotaPanel />
              <DecisionModelPanel />
            </div>
          </ServiceScope>
        </div>
      ),
    },
    {id:"storage",title:tr('settings.storageAndMaintenance'),description:tr('settings.usageColdArchivesAndCompaction'),keywords:["存储","维护","vacuum","清理"],content:<div className="sv rounded-lg" style={{height:'auto'}}><ServiceScope host><Storage/></ServiceScope></div>},
    {
      id: "appearance",
      title: tr('settings.appearance'),
      description: tr('settings.themeFamilyModeAndChromeSurfaceStyling'),
      keywords: ["theme", "mode", "variant", "dark sidebar", "surface", "look"],
      searchItems: [
        {id:'locale', title:t('settings.language'), keywords:['language','locale','语言','中文','english','en-US','zh-CN']},
        {
          id: "theme-family",
          title: tr('settings.themeFamily'),
          description: tr('settings.pickTheVisualSystemZenNotesUsesAcross'),
          keywords: [
            "theme",
            "family",
            "apple",
            "gruvbox",
            "catppuccin",
            "github",
            "solarized",
            "nord",
            "tokyo night",
          ],
        },
        {
          id: "theme-mode",
          title: tr('settings.themeMode'),
          description: tr('settings.chooseLightDarkOrAutomaticThemeMode'),
          keywords: ["light", "dark", "auto", "mode"],
        },
        {
          id: 'theme-tweaks',title:tr('settings.quickTweaks'),keywords:['accent','css','微调']
        },
        {
          id: "theme-variant",
          title: tr('settings.themeVariant'),
          description: tr('settings.chooseAFamilySpecificContrastFlavorOr'),
          keywords: ["variant", "contrast", "flavor"],
          available: visibleVariants.length > 1,
        },
        {
          id: "activity-bar-style",
          title: tr('settings.activityBarStyle'),
          description:
            tr('settings.showLabelsCompactLabelsOrIconsOnly'),
          keywords: ["activity bar", "sidebar", "icon", "label", "边栏", "图标", "文字", "不显示文字", "紧凑"],
        },
        {
          id: "activity-bar-size",
          title: tr('settings.activityBarSize'),
          description: tr('settings.scaleActivityBarIconsAndLabels'),
          keywords: ["activity bar", "sidebar", "size", "scale", "small", "medium", "large", "边栏", "大小", "尺寸", "缩放", "小", "中", "大"],
        },
        {
          id: "activity-bar-position",
          title: tr('settings.activityBarPosition'),
          description: tr('settings.activityBarPositionDesc'),
          keywords: ["activity bar", "position", "dock", "left", "right", "bottom", "菜单栏", "停靠", "左侧", "右侧", "底部"],
        },
        {
          id: "activity-bar-hidden",
          title: tr('settings.activityBarHidden'),
          description: tr('settings.activityBarHiddenDesc'),
          keywords: ["activity bar", "hide", "collapse", "auto hide", "peek", "菜单栏", "隐藏", "收起", "弹出"],
        },
        {
          id: "dark-sidebar",
          title: tr('settings.darkSidebar'),
          description:
            tr('settings.tintTheSidebarOneStepDarkerThan'),
        },
        {
          id: "window-title-bar",
          title: appInfo.runtime === "desktop" ? tr('settings.windowTitleBar') : tr('settings.titleBar'),
          description:
            appInfo.runtime === "desktop"
              ? tr('settings.showTheMainWindowTitleAndControls')
              : tr('settings.showTheBarWithTheOpenNote'),
          keywords: ["decorations", "frameless", "traffic lights", "tiling", "hyprland", "linux", "header"],
        },
        {
          id: "keep-running-in-tray",
          title: tr('settings.keepRunningInTheTray'),
          description:
            tr('settings.closingTheLastWindowHidesItTo'),
          keywords: ["tray", "system tray", "menu bar", "background", "close", "quit", "minimize", "hide", "tiling", "waybar"],
          available: appInfo.runtime === "desktop",
        },
        {
          id: "sidebar-arrows",
          title: tr('settings.sidebarArrows'),
          description:
            tr('settings.showDisclosureArrowsForCollapsibleFoldersAnd'),
          keywords: ["chevrons", "disclosure"],
        },
        {
          id: "nested-tags",
          title: tr('settings.nestedTagsTreeView'),
          description:
            tr('settings.showSeparatedTagsAsACollapsibleTree'),
          keywords: ["hierarchical", "tree", "tags", "nested", "hierarchy"],
        },
        {
          id: "pdf-export-use-theme",
          title: tr('settings.useThemeForPDFExport'),
          description:
            tr('settings.exportPDFsInYourCurrentThemeSnippets'),
          keywords: [
            "pdf",
            "export pdf",
            "pdf theme",
            "dark pdf",
            "print",
            "paper",
          ],
        },
      ],
      content: (
        <div className="space-y-6">
          <Section title={t('settings.language')}>
            <PreferenceRow settingId="locale"><SegmentedRow settingId="locale" label={t('settings.language')} value={locale} options={[{value:'system',label:t('settings.system')},{value:'zh-CN',label:'简体中文'},{value:'en-US',label:'English'}]} onChange={next=>editPreferences({locale:next},scope)} /></PreferenceRow>
          </Section>
          <Section
            title={tr('settings.theme')}
            description={tr('settings.pickTheVisualSystemZenNotesUsesAcross')}
          >
            <div className="flex flex-col gap-5 px-5 py-5">
              <PreferenceRow settingId="theme-variant"><PreferenceRow settingId="theme-family"><div {...settingsSearchTargetProps("theme-family")}>
                <div className="mb-2 text-xs font-medium uppercase tracking-[0.18em] text-ink-500">
                  {tr('settings.family')}
                </div>
                <div className="grid grid-cols-2 gap-2 xl:grid-cols-3">
                  {familyOptions.map((f) => (
                    <button
                      key={f.id}
                      onClick={() => pickFamily(f.id)}
                      className={[
                        "rounded-xl border px-3 py-2.5 text-left text-sm transition-colors",
                        themeFamily === f.id
                          ? "border-accent/45 bg-accent/10 text-ink-900"
                          : "border-paper-300/70 bg-paper-100/70 text-ink-700 hover:bg-paper-200/80",
                      ].join(" ")}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div></PreferenceRow></PreferenceRow>

              <PreferenceRow settingId="theme-mode"><div {...settingsSearchTargetProps("theme-mode")}>
                <div className="mb-2 text-xs font-medium uppercase tracking-[0.18em] text-ink-500">
                  {tr('settings.mode')}
                </div>
                <div className="inline-flex rounded-xl border border-paper-300/70 bg-paper-100/75 p-1">
                  {(["light", "dark", "auto"] as ThemeMode[]).map((m) => (
                    <button
                      key={m}
                      onClick={() => pickMode(m)}
                      className={[
                        "rounded-lg px-3 py-1.5 text-xs capitalize transition-colors",
                        themeMode === m
                          ? "bg-paper-50 text-ink-900 shadow-sm"
                          : "text-ink-600 hover:text-ink-900",
                      ].join(" ")}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div></PreferenceRow>

              {visibleVariants.length > 1 && (
                <div {...settingsSearchTargetProps("theme-variant")}>
                  <div className="mb-2 text-xs font-medium uppercase tracking-[0.18em] text-ink-500">
                    {themeFamily === "gruvbox"
                      ? tr('settings.contrast')
                      : themeFamily === "catppuccin"
                        ? tr('settings.flavor')
                        : tr('settings.variant')}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {visibleVariants.map((v) => (
                      <button
                        key={v.id}
                        onClick={() => pickVariant(v.id)}
                        className={[
                          "rounded-xl border px-3 py-1.5 text-xs transition-colors",
                          renderedThemeId === v.id
                            ? "border-accent/45 bg-accent/10 text-ink-900"
                            : "border-paper-300/70 bg-paper-100/70 text-ink-700 hover:bg-paper-200/80",
                        ].join(" ")}
                      >
                        {v.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div className="text-xs font-medium uppercase tracking-[0.18em] text-ink-500">
                    {tr('settings.custom')}
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => void createTheme()}
                      className="text-xs text-ink-500 transition-colors hover:text-ink-800"
                    >
                      {tr('settings.newTheme')}
                    </button>
                    <button
                      onClick={revealThemesFolder}
                      className="text-xs text-ink-500 transition-colors hover:text-ink-800"
                    >
                      {tr('settings.openThemesFolder')}
                    </button>
                  </div>
                </div>
                {customThemes.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-paper-300/70 px-3 py-3 text-xs leading-5 text-ink-500">
                    {tr('settings.createAThemeOrDropAFolder')}{" "}
                    <span className="font-mono text-ink-700">
                      manifest.json
                    </span>{" "}
                    + <span className="font-mono text-ink-700">theme.css</span>{" "}
                    {tr('settings.intoYourThemesFolderStartFromThe')}{" "}
                    <span className="text-ink-700">Soft Paper</span> {tr('settings.exampleOrIts')} <span className="font-mono text-ink-700">README</span>.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-2 xl:grid-cols-3">
                    {customThemes.map((theme) => {
                      const isActive =
                        !theme.error &&
                        customThemeSlugFromId(themeId) === theme.slug;
                      const swatchLight = theme.preview?.light ?? "#d8d8dc";
                      const swatchDark = theme.preview?.dark ?? "#3a3a3c";
                      const left =
                        theme.modes === "dark" ? swatchDark : swatchLight;
                      const right =
                        theme.modes === "light" ? swatchLight : swatchDark;
                      return (
                        <div key={theme.slug} className="group relative">
                          {theme.error ? (
                            <div
                              className="rounded-xl border border-danger/40 bg-danger/5 px-3 py-2.5 pr-16 text-left"
                              title={theme.error}
                            >
                              <div className="truncate text-sm text-ink-800">
                                {theme.name}
                              </div>
                              <div className="mt-0.5 line-clamp-2 text-xs text-danger">
                                {theme.error}
                              </div>
                            </div>
                          ) : (
                            <button
                              onClick={() => pickCustomTheme(theme)}
                              className={[
                                "flex w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 pr-16 text-left text-sm transition-colors",
                                isActive
                                  ? "border-accent/45 bg-accent/10 text-ink-900"
                                  : "border-paper-300/70 bg-paper-100/70 text-ink-700 hover:bg-paper-200/80",
                              ].join(" ")}
                            >
                              <span className="relative flex h-6 w-6 shrink-0 overflow-hidden rounded-md border border-paper-300/70">
                                <span
                                  className="flex-1"
                                  style={{ background: left }}
                                />
                                <span
                                  className="flex-1"
                                  style={{ background: right }}
                                />
                              </span>
                              <span className="flex min-w-0 flex-1 flex-col">
                                <span className="truncate">{theme.name}</span>
                                {theme.author && (
                                  <span className="truncate text-[11px] text-ink-400">
                                    {theme.author}
                                  </span>
                                )}
                              </span>
                            </button>
                          )}
                          <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
                            <button
                              type="button"
                              onClick={() => revealCustomTheme(theme)}
                              aria-label={tr('settings.reveal0InFileManager', {0: theme.name})}
                              title={tr('settings.revealFile')}
                              className="flex h-6 w-6 items-center justify-center rounded-md text-ink-400 transition-colors hover:bg-paper-300/70 hover:text-ink-800 focus:opacity-100 focus:outline-none"
                            >
                              <ExternalIcon width={13} height={13} />
                            </button>
                            <button
                              type="button"
                              onClick={() => void removeCustomTheme(theme)}
                              aria-label={tr('settings.remove02', {0: theme.name})}
                              title={tr('settings.removeTheme')}
                              className="flex h-6 w-6 items-center justify-center rounded-md text-ink-400 transition-colors hover:bg-paper-300/70 hover:text-danger focus:opacity-100 focus:outline-none"
                            >
                              <TrashIcon width={13} height={13} />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div className="text-xs font-medium uppercase tracking-[0.18em] text-ink-500">
                    {tr('settings.quickTweaks')}
                  </div>
                  <PreferenceRow settingId="theme-tweaks"><div {...settingsSearchTargetProps('theme-tweaks')}>{Object.keys(themeTweaks).length > 0 && (
                    <div className="flex items-center gap-3">
                      <button
                        onClick={copyTweaksCss}
                        title={tr('settings.copyTheseTweaksAsCSSYouCan')}
                        className="text-xs text-ink-500 transition-colors hover:text-ink-800"
                      >
                        {tr('settings.copyCSS')}
                      </button>
                      <button
                        onClick={resetThemeTweaks}
                        className="text-xs text-ink-500 transition-colors hover:text-ink-800"
                      >
                        {tr('settings.reset2')}
                      </button>
                    </div>
                  )}</div></PreferenceRow>
                </div>
                <p className="mb-2.5 text-xs leading-5 text-ink-500">
                  {tr('settings.adjustTheActiveThemeColorsAndA')}
                </p>
                <div className="flex flex-col gap-2.5">
                  {TWEAKABLE_TOKENS.filter((t) => t.group === "accent").map(
                    renderTweak,
                  )}
                  <div className="mt-1 text-xs uppercase tracking-wide text-ink-400">
                    {tr('settings.syntaxAmpDiagnosticColors')}
                  </div>
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-3">
                    {TWEAKABLE_TOKENS.filter((t) => t.group === "syntax").map(
                      renderTweak,
                    )}
                  </div>
                  <div className="mt-1 text-xs uppercase tracking-wide text-ink-400">
                    {tr('settings.layout')}
                  </div>
                  <div className="flex flex-col gap-2.5">
                    {TWEAKABLE_TOKENS.filter((t) => t.group === "layout").map(
                      renderTweak,
                    )}
                  </div>
                </div>
                {/* Live preview — built from the same --z-* tokens, so it reflects the tweaks
                    above instantly. Lets you see tab/row density, corner radius and accent
                    without closing the modal to look at the app behind it. */}
                <div className="mt-3 rounded-lg border border-paper-300/60 bg-paper-100/50 p-3">
                  <div className="mb-2 text-xs uppercase tracking-wide text-ink-400">
                    {tr('settings.preview')}
                  </div>
                  {/* mock tab strip — tracks tab density (height + padding) + corner radius */}
                  <div className="flex items-stretch overflow-hidden rounded-md bg-paper-200 p-1">
                    <div
                      className="flex items-center rounded bg-paper-50 px-[var(--z-tab-pad-x)] text-xs text-ink-900 shadow-sm"
                      style={{ height: "var(--z-tab-height)" }}
                    >
                      Welcome.md
                    </div>
                    <div
                      className="flex items-center px-[var(--z-tab-pad-x)] text-xs text-ink-500"
                      style={{ height: "var(--z-tab-height)" }}
                    >
                      Ideas.md
                    </div>
                  </div>
                  {/* mock note rows — track row density (height) + corner radius + accent */}
                  <div className="mt-2 flex flex-col gap-0.5">
                    {[tr('settings.roadmap'), tr('settings.meetingNotes')].map((label, i) => (
                      <div
                        key={label}
                        className={`flex items-center gap-2 rounded-md px-2 text-xs ${
                          i === 0 ? "bg-paper-200 text-ink-900" : "text-ink-500"
                        }`}
                        style={{ height: "var(--z-sidebar-row-h)" }}
                      >
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent/70" />
                        {label}
                      </div>
                    ))}
                  </div>
                  {/* button + accent selection — track corner radius + accent color */}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-ink-900 px-3 py-1 text-xs font-medium text-paper-50">
                      {tr('settings.button')}
                    </span>
                    <span className="rounded-md border border-accent/45 bg-accent/10 px-2.5 py-1 text-xs font-medium text-accent">
                      {tr('settings.selected')}
                    </span>
                    <span className="text-xs font-medium text-accent">
                      {tr('settings.link')}
                    </span>
                  </div>
                </div>
              </div>

              <div>
                <div className="mb-2 flex items-center justify-between gap-3">
                  <div className="text-xs font-medium uppercase tracking-[0.18em] text-ink-500">
                    {tr('settings.overrides')}
                  </div>
                  <div className="flex items-center gap-3">
                    {appInfo.runtime === "desktop" && (
                      <button
                        onClick={openDevTools}
                        title={tr('settings.inspectElementsToFindZTokensAnd')}
                        className="text-xs text-ink-500 transition-colors hover:text-ink-800"
                      >
                        {tr('settings.developerTools')}
                      </button>
                    )}
                    <button
                      onClick={revealOverridesFolder}
                      className="text-xs text-ink-500 transition-colors hover:text-ink-800"
                    >
                      {tr('settings.openOverridesFolder')}
                    </button>
                  </div>
                </div>
                {overrides.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-paper-300/70 px-3 py-3 text-xs leading-5 text-ink-500">
                    {tr('settings.dropA')} <span className="font-mono text-ink-700">.css</span>{" "}
                    {tr('settings.fileIntoYourOverridesFolderToTweak')}
                  </p>
                ) : (
                  <div className="flex flex-col gap-1.5">
                    {overrides.map((override) => (
                      <div
                        key={override.name}
                        className="group relative flex items-center rounded-xl border border-paper-300/70 bg-paper-100/70 px-3 py-2 pr-16"
                      >
                        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={isOverrideEnabled(
                              enabledOverrides,
                              override.name,
                            )}
                            disabled={!!override.error}
                            onChange={(e) =>
                              setOverrideEnabled(
                                override.name,
                                e.target.checked,
                              )
                            }
                            className="h-4 w-4 shrink-0 accent-accent"
                          />
                          <span className="min-w-0 flex-1 truncate font-mono text-xs text-ink-700">
                            {override.name}
                          </span>
                          {override.error && (
                            <span
                              className="shrink-0 text-xs text-danger"
                              title={override.error}
                            >
                              {tr('settings.error')}
                            </span>
                          )}
                        </label>
                        <div className="absolute right-1.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5 opacity-0 transition group-hover:opacity-100 group-focus-within:opacity-100">
                          <button
                            type="button"
                            onClick={() => revealOverride(override)}
                            aria-label={tr('settings.reveal0InFileManager', {0: override.name})}
                            title={tr('settings.revealFile')}
                            className="flex h-6 w-6 items-center justify-center rounded-md text-ink-400 transition-colors hover:bg-paper-300/70 hover:text-ink-800 focus:opacity-100 focus:outline-none"
                          >
                            <ExternalIcon width={13} height={13} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void removeOverride(override)}
                            aria-label={tr('settings.remove02', {0: override.name})}
                            title={tr('settings.removeOverride')}
                            className="flex h-6 w-6 items-center justify-center rounded-md text-ink-400 transition-colors hover:bg-paper-300/70 hover:text-danger focus:opacity-100 focus:outline-none"
                          >
                            <TrashIcon width={13} height={13} />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </Section>

          <Section
            title={tr('settings.chrome')}
            description={tr('settings.smallVisualAdjustmentsThatChangeHowThe')}
          >
            {appInfo.runtime === "desktop" ? (
              <PreferenceRow settingId="window-title-bar"><ToggleRow
                label={tr('settings.windowTitleBar')}
                description={tr('settings.showTheMainWindowSTitleAnd')}
                value={showWindowTitleBar}
                settingId="window-title-bar"
                onChange={setShowWindowTitleBar}
              /></PreferenceRow>
            ) : (
              <PreferenceRow settingId="window-title-bar"><ToggleRow
                label={tr('settings.titleBar')}
                description={tr('settings.showTheBarWithTheOpenNote')}
                value={showWindowTitleBar}
                settingId="window-title-bar"
                onChange={setShowWindowTitleBar}
              /></PreferenceRow>
            )}
            <PreferenceRow settingId="activity-bar-style"><div
              {...settingsSearchTargetProps("activity-bar-style")}
              className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 pr-4">
                <div className="text-sm font-medium text-ink-900">{tr('settings.activityBarStyle')}</div>
                <p className="mt-0.5 text-xs leading-5 text-ink-500">
                  {tr('settings.showOrHideLabelsAndAdjustCompactness')}
                </p>
              </div>
              <div className="inline-flex shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/75 p-1">
                {ACTIVITY_BAR_STYLE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    title={opt.description}
                    aria-pressed={activityBarStyle === opt.value}
                    onClick={() => setActivityBarStyle(opt.value)}
                    className={[
                      "rounded-lg px-3 py-1.5 text-xs transition-colors",
                      activityBarStyle === opt.value
                        ? "bg-paper-50 font-medium text-ink-900 shadow-sm"
                        : "text-ink-600 hover:text-ink-900",
                    ].join(" ")}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div></PreferenceRow>
            <PreferenceRow settingId="activity-bar-size"><div
              {...settingsSearchTargetProps("activity-bar-size")}
              className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 pr-4">
                <div className="text-sm font-medium text-ink-900">{tr('settings.activityBarSize')}</div>
                <p className="mt-0.5 text-xs leading-5 text-ink-500">
                  {tr('settings.scaleActivityBarIconsAndLabels')}
                </p>
              </div>
              <div className="inline-flex shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/75 p-1">
                {ACTIVITY_BAR_SIZE_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    title={opt.description}
                    aria-pressed={activityBarSize === opt.value}
                    onClick={() => setActivityBarSize(opt.value)}
                    className={[
                      "rounded-lg px-3 py-1.5 text-xs transition-colors",
                      activityBarSize === opt.value
                        ? "bg-paper-50 font-medium text-ink-900 shadow-sm"
                        : "text-ink-600 hover:text-ink-900",
                    ].join(" ")}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div></PreferenceRow>
            <PreferenceRow settingId="activity-bar-position"><div
              {...settingsSearchTargetProps("activity-bar-position")}
              className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 pr-4">
                <div className="text-sm font-medium text-ink-900">{tr('settings.activityBarPosition')}</div>
                <p className="mt-0.5 text-xs leading-5 text-ink-500">
                  {tr('settings.activityBarPositionDesc')}
                </p>
              </div>
              <div className="inline-flex shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/75 p-1">
                {ACTIVITY_BAR_POSITION_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    data-activity-bar-position-option={opt.value}
                    aria-pressed={activityBarPosition === opt.value}
                    onClick={() => setActivityBarPosition(opt.value)}
                    className={[
                      "rounded-lg px-3 py-1.5 text-xs transition-colors",
                      activityBarPosition === opt.value
                        ? "bg-paper-50 font-medium text-ink-900 shadow-sm"
                        : "text-ink-600 hover:text-ink-900",
                    ].join(" ")}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div></PreferenceRow>
            <PreferenceRow settingId="activity-bar-hidden"><ToggleRow
              label={tr('settings.activityBarHidden')}
              description={tr('settings.activityBarHiddenDesc')}
              value={activityBarHidden}
              settingId="activity-bar-hidden"
              onChange={setActivityBarHidden}
            /></PreferenceRow>
            <PreferenceRow settingId="dark-sidebar"><ToggleRow
              label={tr('settings.darkSidebar')}
              description={tr('settings.tintTheSidebarOneStepDarkerThan')}
              value={darkSidebar}
              settingId="dark-sidebar"
              onChange={setDarkSidebar}
            /></PreferenceRow>
            <PreferenceRow settingId="sidebar-arrows"><ToggleRow
              label={tr('settings.sidebarArrows')}
              description={tr('settings.showDisclosureArrowsForCollapsibleFoldersAnd')}
              value={showSidebarChevrons}
              settingId="sidebar-arrows"
              onChange={setShowSidebarChevrons}
            /></PreferenceRow>
            <PreferenceRow settingId="nested-tags"><ToggleRow
              label={tr('settings.nestedTagsTreeView')}
              description={tr('settings.showSeparatedTagsLikeProjectCompilerAs')}
              value={nestedTags}
              settingId="nested-tags"
              onChange={setNestedTags}
            /></PreferenceRow>
          </Section>

          {appInfo.runtime === "desktop" && (
            <Section
              title={tr('settings.window')}
              description={tr('settings.whatClosingTheWindowDoes')}
            >
              <ToggleRow
                label={tr('settings.keepRunningInTheTray')}
                description={keepRunningInTrayDescription(zenBridge.platformSync())}
                value={keepRunningInTray}
                settingId="keep-running-in-tray"
                onChange={(next) => void setKeepRunningInTray(next)}
              />
            </Section>
          )}

          <Section
            title="PDF export"
            description={tr('settings.howNotesLookWhenYouExportThem')}
          >
            <PreferenceRow settingId="pdf-export-use-theme"><ToggleRow
              label={tr('settings.useThemeForPDFExport')}
              description={tr('settings.onExportedPDFsMatchYourPreviewYour')}
              value={pdfExportUseTheme}
              settingId="pdf-export-use-theme"
              onChange={setPdfExportUseTheme}
            /></PreferenceRow>
          </Section>
        </div>
      ),
    },
    {
      id: "editor",
      title: tr('settings.editor'),
      description:
        tr('settings.vimLeaderHintsLivePreviewTabsAnd'),
      keywords: [
        "vim",
        "leader",
        "preview",
        "tabs",
        "wrap",
        "pdf",
        "quick note",
        "quick capture",
        "hotkey",
        "shortcut",
        "task",
        "tasks",
        "workflow",
        "workflows",
        "rename",
        "title",
        "heading",
      ],
      searchItems: [
        {
          id: "external-application-links",
          title: tr('settings.externalApplicationLinks'),
          description: tr('settings.openLinksInEnabledApplicationsSuchAs'),
          keywords: ["uri", "scheme", "protocol", "zotero", "obsidian", "vscode", "external"],
          available: appInfo.runtime === "desktop",
        },
        {
          id: "vim-mode",
          title: tr('settings.vimMode'),
          description: tr('settings.firstClassVimMotionsInTheMarkdown'),
          keywords: ["vim", "motions"],
        },
        {
          id: "wrapped-line-motions",
          title: tr('settings.wrappedLineMotions'),
          description:
            tr('settings.chooseWhetherIAAndDependentOperators'),
          keywords: ["vim", "word wrap", "display row", "logical line", "$", "I", "A"],
          targetId: wrappedLineMotionsTargetId,
        },
        {
          id: "vim-insert-escape",
          title: tr('settings.exitInsertModeWith'),
          description:
            tr('settings.mapAKeySequenceLikeJkOr'),
          keywords: ["vim", "jk", "jj", "escape", "insert mode", "esc"],
        },
        {
          id: "vim-yank-to-clipboard",
          title: tr('settings.syncClipboardWithVimRegisters'),
          description:
            tr('settings.yankDeleteAndChangeToTheSystem'),
          keywords: [
            "vim",
            "yank",
            "copy",
            "paste",
            "system clipboard",
            "clipboard=unnamed",
            "unnamedplus",
          ],
          targetId: vimYankToClipboardTargetId,
        },
        {
          id: "vim-block-ime-in-normal-mode",
          title: tr('settings.keepTheInputMethodOutOfNormal'),
          description:
            tr('settings.withAKoreanChineseOrJapaneseInput'),
          keywords: [
            "vim",
            "ime",
            "cjk",
            "korean",
            "chinese",
            "japanese",
            "hangul",
            "pinyin",
            "composition",
          ],
          targetId: vimBlockImeTargetId,
        },
        {
          id: "leader-key-hints",
          title: tr('settings.leaderKeyHints'),
          description:
            tr('settings.showAWhichKeyStyleGuideAfter'),
          keywords: ["leader", "which-key"],
          targetId: leaderKeyHintsTargetId,
        },
        {
          id: "leader-hint-behavior",
          title: tr('settings.leaderHintBehavior'),
          description:
            tr('settings.timedAutoHidesAfterAShortDelay'),
          keywords: ["leader", "sticky", "timed"],
          targetId: leaderHintBehaviorTargetId,
        },
        {
          id: "leader-hint-duration",
          title: tr('settings.leaderHintDuration'),
          description:
            tr('settings.howLongTheLeaderOverlayStaysVisible'),
          keywords: ["leader", "timeout", "delay"],
          targetId: leaderHintDurationTargetId,
        },
        {
          id: "scroll-off",
          title: tr('settings.scrollOffset'),
          description: tr('settings.vimScrolloffLinesKeptAboveAndBelow'),
          keywords: ["scroll", "scrolloff", "vim", "cursor", "margin"],
        },
        {
          id: "search-tagged-blocks",
          title: tr('settings.showTaggedBlocksInNoteSearch'),
          description:
            tr('settings.whenASearchNotesQueryHasA'),
          keywords: ["search", "tags", "blocks", "palette", "note search", "ideas", "clutter"],
        },
        {
          id: "vault-text-search-backend",
          title: tr('settings.vaultTextSearchBackend'),
          description:
            tr('settings.autoPrefersFzfWhenAvailableThenRipgrep'),
          keywords: ["search", "backend", "ripgrep", "rg", "fzf", "built-in"],
        },
        {
          id: "ripgrep-binary-path",
          title: "ripgrep binary path",
          description: tr('settings.optionalLeaveBlankToUseRgFrom'),
          keywords: ["search", "rg", "path"],
        },
        {
          id: "fzf-binary-path",
          title: "fzf binary path",
          description: tr('settings.optionalLeaveBlankToUseFzfFrom'),
          keywords: ["search", "path"],
        },
        {
          id: "live-preview",
          title: tr('settings.livePreview'),
          description: tr('settings.hideMarkdownSyntaxOnLinesYouAre'),
          keywords: ["preview", "markdown"],
        },
        {
          id: "render-tables",
          title: tr('settings.renderTablesInLivePreview'),
          description:
            tr('settings.showMarkdownTablesAsInteractiveWidgetsOr'),
          keywords: [
            "table",
            "tables",
            "wysiwyg",
            "grid",
            "vim",
            "plain text",
            "source",
          ],
        },
        {
          id: "completed-task-style",
          title: tr('settings.completedTaskStyle'),
          description:
            tr('settings.strikeThroughOrGrayOutAChecked'),
          keywords: [
            "checkbox",
            "done",
            "completed tasks",
            "checked",
            "strikethrough",
            "cross out",
            "gray",
            "grey",
            "dim",
            "todo",
          ],
        },
        {
          id: "math-font-scale",
          title: tr('settings.mathSize'),
          description:
            tr('settings.scaleInlineAndBlockMathRelativeTo'),
          keywords: ["math", "size", "scale", "font", "katex", "typst", "latex", "formula", "equation"],
        },
        {
          id: "math-renderer",
          title: tr('settings.mathRenderer'),
          description:
            tr('settings.chooseKaTeXOrTypstToTypesetAnd'),
          keywords: [
            "math",
            "katex",
            "typst",
            "latex",
            "equation",
            "formula",
            "renderer",
            "typesetter",
          ],
        },
        ...(harperSupported()
          ? [
              {
                id: "harper-enabled",
                title: tr('settings.grammarAndSpellingWithHarper'),
                description:
                  tr('settings.underlineGrammarAndSpellingProblemsAsYou'),
                keywords: [
                  "harper",
                  "grammar",
                  "spelling",
                  "spell",
                  "check",
                  "lint",
                  "proofread",
                ],
              },
              {
                id: "harper-dialect",
                title: tr('settings.harperDialect'),
                description:
                  tr('settings.theEnglishHarperChecksAgainstAmericanBritish'),
                keywords: ["harper", "dialect", "english", "british", "american"],
              },
            ]
          : []),
        {
          id: "typst-tag-preambles",
          title: tr('settings.typstDefinitionsFromTags'),
          description:
            tr('settings.letANoteSTagsDecideWhich'),
          keywords: [
            "typst",
            "preamble",
            "math",
            "definitions",
            "tags",
            "vec",
            "notation",
          ],
        },
        {
          id: "typst-preamble-folder",
          title: tr('settings.typstPreambleFolder'),
          description:
            tr('settings.whichFolderHoldsTypstPreambleNotesIts'),
          keywords: [
            "typst",
            "preamble",
            "folder",
            "tags",
            "tag list",
            "let",
            "variables",
            "rename",
          ],
        },
        {
          id: "loose-math-delimiters",
          title: tr('settings.relaxedMathDelimiters'),
          description:
            tr('settings.renderDisplayMathEvenWithTextBefore'),
          keywords: [
            "math",
            "display",
            "dollar",
            "delimiter",
            "fence",
            "inline",
            "latex",
            "relaxed",
            "loose",
          ],
        },
        {
          id: "project-files-exclude-patterns",
          title: "非 Git 项目文件排除规则",
          description: "配置非 Git 项目文件树在「项目」模式下的 .gitignore 排除规则",
          keywords: [
            "project",
            "files",
            "exclude",
            "ignore",
            "gitignore",
            "non-git",
            "排除",
            "忽略",
            "项目文件",
          ],
        },
        {
          id: "default-view-mode",
          title: tr('settings.defaultViewMode'),
          description:
            tr('settings.theModeANoteOpensInBefore'),
          keywords: [
            "view mode",
            "edit",
            "split",
            "preview",
            "reading mode",
            "read mode",
            "open in preview",
            "start in preview",
          ],
        },
        {
          id: "keep-view-mode",
          title: tr('settings.keepViewModeWhenSwitchingNotes'),
          description:
            tr('settings.stayInTheCurrentEditSplitPreview'),
          keywords: ["view mode", "edit", "split", "preview", "sticky", "switch", "per note"],
        },
        {
          id: "keep-panels",
          title: tr('settings.keepPanelsWhenSwitchingNotes'),
          description:
            tr('settings.connectionsOutlineCommentsAndCalendarStayAs'),
          keywords: [
            "panels",
            "connections",
            "outline",
            "comments",
            "calendar",
            "sticky",
            "per note",
            "remember",
            "switch",
          ],
        },
        ...(supportsUndoFile
          ? [
              {
                id: "persist-undo-history",
                title: tr('settings.keepUndoHistoryAfterQuitting'),
                description:
                  tr('settings.undoStillWorksOnANoteAfter'),
                keywords: [
                  "undofile",
                  "undo",
                  "redo",
                  "history",
                  "persistent",
                  "restart",
                  "quit",
                  "vim",
                ],
              },
            ]
          : []),
        {
          id: "sync-title-heading-on-rename",
          title: tr('settings.syncTitleHeadingOnRename'),
          description:
            tr('settings.renamingANoteRewritesItsLeadingHeading'),
          keywords: [
            "rename",
            "title",
            "heading",
            "h1",
            "sync",
            "filename",
            "first line",
          ],
        },
        {
          id: "markdown-overrides",
          title: tr('settings.autoCloseMarkdown'),
          description:
            tr('settings.autoCloseMarkdownDelimitersAsYouType'),
          keywords: [
            "overrides",
            "auto close",
            "autoclose",
            "auto-pair",
            "brackets",
            "markdown",
            "completion",
          ],
        },
        {
          id: "heading-level-labels",
          title: tr('settings.headingLevelLabels'),
          description:
            tr('settings.showH1H2H3AndOtherLevel'),
          keywords: ["heading", "header", "h1", "h2", "outline", "level"],
        },
        {
          id: "editor-tab-size",
          title: tr('settings.tabSize'),
          description: tr('settings.chooseHowManySpacesATabOccupies'),
          keywords: ["tab", "indent", "spaces", "width"],
        },
        {
          id: "list-indent-guides",
          title: tr('settings.indentGuides'),
          description: tr('settings.verticalGuideLinesAtEachNestedList'),
          keywords: ["indent", "guides", "list", "nested", "outline", "lines"],
        },
        {
          id: "link-popover-on-hover",
          title: tr('settings.linkPopoverOnHover'),
          description: tr('settings.restThePointerOnAWikilinkTo'),
          keywords: ["link", "popover", "hover", "preview", "wikilink", "peek", "floating", "create"],
        },
        {
          id: "text-replacements-enabled",
          title: tr('settings.textReplacements'),
          description: tr('settings.replaceTypedSnippetsSuchAsWith'),
          keywords: [
            "snippet",
            "replacement",
            "arrow",
            "autocorrect",
            "expand",
          ],
        },
        {
          id: "auto-pairs",
          title: tr('settings.autoPairBracketsAndDelimiters'),
          description:
            tr('settings.insertMatchingAndAsYouTypeQuotes'),
          keywords: [
            "auto pair",
            "autopair",
            "parentheses",
            "braces",
            "brackets",
            "quotes",
            "code blocks",
            "completion",
            "vim",
          ],
        },
        {
          id: "auto-pair-quotes-in-prose",
          title: tr('settings.autoPairQuotesInProse'),
          description: tr('settings.alsoInsertMatchingQuotesOutsideMarkdownCode'),
          keywords: ["auto pair", "autopair", "quotes", "prose", "code blocks"],
        },
        {
          id: "note-tabs",
          title: tr('settings.noteTabs'),
          description:
            tr('settings.openNotesInTabsAndAllowSplit'),
          keywords: ["tabs"],
        },
        {
          id: "wrap-note-tabs",
          title: tr('settings.wrapNoteTabs'),
          description:
            tr('settings.moveOverflowingTabsOntoAdditionalRowsInstead'),
          keywords: ["tabs", "wrap", "new line", "overflow"],
        },
        {
          id: "word-wrap",
          title: tr('settings.wordWrap'),
          description:
            tr('settings.wrapLongLinesToTheEditorWidth'),
          keywords: ["wrap", "line wrap"],
        },
        {
          id: "cursor-blink",
          title: tr('settings.blinkingCursor'),
          description:
            tr('settings.blinkTheEditorCaretAndVimBlock'),
          keywords: [
            "cursor",
            "caret",
            "blink",
            "blinking",
            "solid",
            "non-blinking",
            "accessibility",
          ],
        },
        {
          id: "smooth-preview-scroll",
          title: tr('settings.smoothPreviewScroll'),
          description:
            tr('settings.animateCtrlDCtrlUHalfPage'),
          keywords: ["preview", "scroll"],
        },
        {
          id: "pdfs-in-edit-mode",
          title: "PDFs in edit mode",
          description:
            tr('settings.compactKeepsTheEditorFocusedFullInlines'),
          keywords: ["pdf", "embed"],
        },
        {
          id: "time-format",
          title: tr('settings.timeFormat'),
          description: tr('settings.clockFormatTheTimeMacroInserts'),
          keywords: [
            "time",
            "clock",
            "12 hour",
            "24 hour",
            "@time",
            "now",
            "macro",
          ],
        },
        {
          id: "date-titled-quick-notes",
          title: tr('settings.dateTitledQuickNotes'),
          description:
            tr('settings.newQuickNotesUseYYYYMMDD'),
          keywords: ["quick note", "date", "title"],
        },
        {
          id: "quick-note-prefix",
          title: tr('settings.quickNotePrefix'),
          description: tr('settings.usedWhenNamingNewQuickNotes'),
          keywords: ["quick note", "prefix"],
        },
        {
          id: "quick-capture-hotkey",
          title: tr('settings.quickCaptureHotkey'),
          description:
            tr('settings.systemWideShortcutToOpenTheFloating'),
          keywords: ["quick capture", "hotkey", "shortcut"],
        },
        {
          id: "custom-code-languages",
          title: tr('settings.customCodeLanguages'),
          description:
            tr('settings.importTextMateGrammarsForCustomFencedCode'),
          keywords: [
            "syntax",
            "highlight",
            "textmate",
            "grammar",
            "code fence",
            "language",
          ],
        },
        {
          id: "atlas-enabled",
          title: tr('settings.atlas'),
          description:
            tr('settings.theAtlasMapTheWholeVaultAs'),
          keywords: ["atlas", "map", "graph", "visualize", "links", "network", "sky", "3d"],
        },
        {
          id: "workflows-enabled",
          title: tr('settings.workflows'),
          description:
            tr('settings.theWorkflowsCanvasForRunningRepeatableFile'),
          keywords: [
            "workflow",
            "workflows",
            "automation",
            "canvas",
            "pipeline",
            "graph",
            "nodes",
            "run",
          ],
        },
        {
          id: "workflow-event-triggers",
          title: tr('settings.eventTriggers'),
          description:
            tr('settings.letActiveWorkflowsRunOnTheirOwn'),
          keywords: [
            "workflow",
            "workflows",
            "trigger",
            "automation",
            "automatic",
            "on save",
            "note-saved",
            "note-created",
            "note-moved",
            "tag-added",
          ],
        },
        {
          id: "workflow-tutorial",
          title: tr('settings.guidedTutorial'),
          description:
            tr('settings.aHandsOnWorkflowsWalkthroughOnA'),
          keywords: [
            "workflow",
            "workflows",
            "walkthrough",
            "learn",
            "practice",
            "onboarding",
            "start tutorial",
          ],
        },
        {
          id: "workflow-hidden-recipes",
          title: tr('settings.builtInRecipes'),
          description:
            tr('settings.hideOrRestoreTheShippedRecipesIn'),
          keywords: [
            "workflow",
            "workflows",
            "recipe gallery",
            "gallery",
            "presets",
            "hide recipes",
            "restore recipes",
            "new workflow",
          ],
        },
      ],
      subTabs: [
        {
          id: "vim",
          title: "Vim",
          searchIds: [
            "vim-mode",
            "wrapped-line-motions",
            "vim-insert-escape",
            "vim-yank-to-clipboard",
            "vim-block-ime-in-normal-mode",
            "leader-key-hints",
            "leader-hint-behavior",
            "leader-hint-duration",
            "scroll-off",
          ],
          content: (
            <div className="space-y-6">
              <Section
                title="Vim"
                description={tr('settings.keyboardFirstEditingBehaviorAndLeaderGuidance')}
              >
                <PreferenceRow settingId="vim-mode"><ToggleRow
                  label={tr('settings.vimMode')}
                  description={tr('settings.firstClassVimMotionsInTheMarkdown')}
                  value={vimMode}
                  settingId="vim-mode"
                  onChange={setVimMode}
                /></PreferenceRow>
                {vimMode ? (
                  <>
                    <PreferenceRow settingId="wrapped-line-motions"><SegmentedRow
                      label={tr('settings.wrappedLineMotions')}
                      description={tr('settings.displayRowKeepsIAVY')}
                      value={vimWrappedLineMotions}
                      settingId="wrapped-line-motions"
                      options={[
                        { value: "display", label: tr('settings.displayRow') },
                        { value: "logical", label: tr('settings.logicalLine') },
                      ]}
                      onChange={(next) =>
                        setVimWrappedLineMotions(
                          next as VimWrappedLineMotionMode,
                        )
                      }
                    /></PreferenceRow>
                    <PreferenceRow settingId="vim-insert-escape"><TextInputRow
                      label={tr('settings.exitInsertModeWith')}
                      description={tr('settings.typeThisKeySequenceInInsertMode')}
                      value={vimInsertEscape}
                      placeholder="jk"
                      settingId="vim-insert-escape"
                      onChange={(next) => setVimInsertEscape(next ?? "")}
                    /></PreferenceRow>
                    <PreferenceRow settingId="vim-yank-to-clipboard"><ToggleRow
                      label={tr('settings.syncClipboardWithVimRegisters')}
                      description={tr('settings.vimYanksAlreadyCopyToTheSystem')}
                      value={vimYankToClipboard}
                      settingId="vim-yank-to-clipboard"
                      onChange={setVimYankToClipboard}
                    /></PreferenceRow>
                    <PreferenceRow settingId="vim-block-ime-in-normal-mode"><ToggleRow
                      label={tr('settings.keepTheInputMethodOutOfNormal')}
                      description={tr('settings.withAKoreanChineseOrJapaneseInput2')}
                      value={vimBlockImeInNormalMode}
                      settingId="vim-block-ime-in-normal-mode"
                      onChange={setVimBlockImeInNormalMode}
                    /></PreferenceRow>
                    <PreferenceRow settingId="scroll-off"><SliderRow
                      label={tr('settings.scrollOffset')}
                      description={tr('settings.vimScrolloffLinesKeptAboveAndBelow2')}
                      value={editorScrollOff}
                      min={0}
                      max={20}
                      step={1}
                      unit=" lines"
                      settingId="scroll-off"
                      onChange={setEditorScrollOff}
                    /></PreferenceRow>
                    <PreferenceRow settingId="leader-key-hints"><ToggleRow
                      label={tr('settings.leaderKeyHints')}
                      description={tr('settings.showAWhichKeyStyleGuideAfter')}
                      value={whichKeyHints}
                      settingId="leader-key-hints"
                      onChange={setWhichKeyHints}
                    /></PreferenceRow>
                    {whichKeyHints && (
                      <>
                        <PreferenceRow settingId="leader-hint-behavior"><SegmentedRow
                          label={tr('settings.leaderHintBehavior')}
                          description={tr('settings.timedAutoHidesAfterAShortDelay')}
                          value={whichKeyHintMode}
                          settingId="leader-hint-behavior"
                          options={[
                            { value: "timed", label: tr('settings.timed') },
                            { value: "sticky", label: tr('settings.sticky') },
                          ]}
                          onChange={(next) =>
                            setWhichKeyHintMode(next as WhichKeyHintMode)
                          }
                        /></PreferenceRow>
                        {whichKeyHintMode === "timed" && (
                          <PreferenceRow settingId="leader-hint-duration"><SliderRow
                            label={tr('settings.leaderHintDuration')}
                            description={tr('settings.howLongTheLeaderOverlayStaysVisible')}
                            value={whichKeyHintTimeoutMs}
                            min={400}
                            max={3000}
                            step={100}
                            format={(v) => `${(v / 1000).toFixed(1)}s`}
                            settingId="leader-hint-duration"
                            onChange={setWhichKeyHintTimeoutMs}
                          /></PreferenceRow>
                        )}
                      </>
                    )}
                  </>
                ) : (
                  <InlineNote>
                    {tr('settings.leaderKeyHintsAreOnlyAvailableWhile')}
                  </InlineNote>
                )}
              </Section>
            </div>
          ),
        },
        {
          id: "search",
          title: tr('settings.search'),
          searchIds: [
            "search-tagged-blocks",
            "vault-text-search-backend",
            "ripgrep-binary-path",
            "fzf-binary-path",
          ],
          content: (
            <div className="space-y-6">
              <Section
                title={tr('settings.noteSearch')}
                description={tr('settings.whatTheSearchNotesPaletteLists')}
              >
                <PreferenceRow settingId="search-tagged-blocks"><ToggleRow
                  label={tr('settings.showTaggedBlocksInNoteSearch')}
                  description={tr('settings.whenYourQueryHasATagList')}
                  value={searchTaggedBlocks}
                  settingId="search-tagged-blocks"
                  onChange={setSearchTaggedBlocks}
                /></PreferenceRow>
              </Section>
              <Section
                title={tr('settings.search')}
                description={tr('settings.chooseHowVaultWideTextSearchIs')}
              >
                <PreferenceRow settingId="vault-text-search-backend"><SegmentedRow
                  label={tr('settings.vaultTextSearchBackend')}
                  description={tr('settings.autoPrefersFzfWhenAvailableThenRipgrep')}
                  value={vaultTextSearchBackend}
                  settingId="vault-text-search-backend"
                  options={[
                    { value: "auto", label: tr('settings.auto') },
                    { value: "builtin", label: tr('settings.builtIn') },
                    { value: "ripgrep", label: "ripgrep" },
                    { value: "fzf", label: "fzf" },
                  ]}
                  onChange={(next) =>
                    setVaultTextSearchBackend(
                      next as VaultTextSearchBackendPreference,
                    )
                  }
                /></PreferenceRow>
                <TextInputRow
                  label="ripgrep binary path"
                  description={tr('settings.optionalLeaveBlankToUseRgFrom')}
                  value={ripgrepBinaryPath ?? ""}
                  placeholder="/custom/bin/rg"
                  settingId="ripgrep-binary-path"
                  onChange={(next) => setRipgrepBinaryPath(next)}
                />
                <TextInputRow
                  label="fzf binary path"
                  description={tr('settings.optionalLeaveBlankToUseFzfFrom')}
                  value={fzfBinaryPath ?? ""}
                  placeholder="/custom/bin/fzf"
                  settingId="fzf-binary-path"
                  onChange={(next) => setFzfBinaryPath(next)}
                />
                <InlineNote>
                  {tr('settings.runtimeBackend')}{" "}
                  {resolvedVaultTextSearchBackendLabel(
                    resolvedVaultTextSearchBackend,
                  )}
                </InlineNote>
                <InlineNote>{resolvedVaultTextSearchMessage}</InlineNote>
                <InlineNote>
                  {vaultTextSearchCapabilities == null
                    ? tr('settings.checkingConfiguredSearchTools')
                    : availableVaultTextSearchTools.length > 0
                      ? tr('settings.availableWithTheCurrentPaths0', {0: availableVaultTextSearchTools.join(", ")})
                      : tr('settings.noUsableRipgrepOrFzfBinaryWas')}
                </InlineNote>
              </Section>
            </div>
          ),
        },
        ...(appInfo.runtime === "desktop" ? [{
          id: "links",
          title: tr('settings.links'),
          searchIds: ["external-application-links"],
          content: (
            <Section title={tr('settings.links')} description={tr('settings.openApplicationLinksFromYourNotes')}>
              <PreferenceRow settingId="external-application-links"><TextInputRow
                label={tr('settings.externalApplicationLinks')}
                description={tr('settings.enterApplicationPrefixesSeparatedByCommasSuch')}
                value={externalApplicationSchemes.join(", ")}
                placeholder="zotero, obsidian, vscode"
                settingId="external-application-links"
                commitOnBlur
                issue={externalApplicationIssue}
                onChange={(value) => {
                  const entries = (value ?? "").split(/[,\s]+/).filter(Boolean);
                  const invalid = entries.find((entry) => normalizeApplicationSchemes([entry]).length === 0);
                  if (invalid) {
                    setExternalApplicationIssue(`“${invalid}” is not an available application prefix.`);
                    return;
                  }
                  setExternalApplicationIssue(null);
                  setExternalApplicationSchemes(normalizeApplicationSchemes(entries));
                }}
              /></PreferenceRow>
            </Section>
          ),
        }] : []),
        {
          id: "writing",
          title: tr('settings.writing'),
          searchIds: [
            "live-preview",
            "render-tables",
            "completed-task-style",
            "math-renderer",
            "math-font-scale",
            "typst-tag-preambles",
            "typst-preamble-folder",
            "harper-enabled",
            "harper-dialect",
            "loose-math-delimiters",
            "default-view-mode",
            "keep-view-mode",
            "keep-panels",
            "persist-undo-history",
            "sync-title-heading-on-rename",
            "markdown-overrides",
            "heading-level-labels",
            "editor-tab-size",
            "list-indent-guides",
            "link-popover-on-hover",
            "auto-pairs",
            "auto-pair-quotes-in-prose",
            "note-tabs",
            "wrap-note-tabs",
            "word-wrap",
            "cursor-blink",
            "smooth-preview-scroll",
            "pdfs-in-edit-mode",
            "time-format",
            "date-titled-quick-notes",
            "quick-note-prefix",
          ],
          content: (
            <div className="space-y-6">
              <Section
                title={tr('settings.writing')}
                description={tr('settings.controlsThatChangeHowNotesRenderWhile')}
              >
                <PreferenceRow settingId="live-preview"><ToggleRow
                  label={tr('settings.livePreview')}
                  description={tr('settings.hideMarkdownSyntaxOnLinesYouRe')}
                  value={livePreview}
                  settingId="live-preview"
                  onChange={setLivePreview}
                /></PreferenceRow>
                {livePreview && (
                  <PreferenceRow settingId="render-tables"><ToggleRow
                    label={tr('settings.renderTablesInLivePreview')}
                    description={tr('settings.showMarkdownTablesAsInteractiveWidgetsTurn')}
                    value={renderTablesInLivePreview}
                    settingId="render-tables"
                    onChange={setRenderTablesInLivePreview}
                  /></PreferenceRow>
                )}
                <PreferenceRow settingId="completed-task-style"><SegmentedRow
                  label={tr('settings.completedTaskStyle')}
                  description={tr('settings.howACheckedTaskSTextLooks')}
                  value={completedTaskStyle}
                  settingId="completed-task-style"
                  options={[
                    { value: "none", label: tr('settings.none') },
                    { value: "strikethrough", label: tr('settings.strikethrough') },
                    { value: "gray", label: tr('settings.gray') },
                    { value: "gray-strikethrough", label: tr('settings.both') },
                  ]}
                  onChange={(next) => setCompletedTaskStyle(next)}
                /></PreferenceRow>
                <PreferenceRow settingId="math-renderer"><SegmentedRow
                  label={tr('settings.mathRenderer')}
                  description={tr('settings.whichTypesetterDrawsAndMathInBoth')}
                  value={mathRenderer}
                  settingId="math-renderer"
                  options={[
                    { value: "katex", label: "KaTeX" },
                    { value: "typst", label: "Typst" },
                  ]}
                  onChange={(next) => setMathRenderer(next)}
                /></PreferenceRow>
                <PreferenceRow settingId="math-font-scale"><SliderRow
                  label={tr('settings.mathSize')}
                  description={tr('settings.scaleInlineAndBlockMathRelativeTo2')}
                  value={mathFontScale}
                  min={50}
                  max={200}
                  step={5}
                  unit="%"
                  settingId="math-font-scale"
                  onChange={setMathFontScale}
                /></PreferenceRow>
                {mathRenderer === "typst" && (
                  <PreferenceRow settingId="typst-tag-preambles"><ToggleRow
                    label={tr('settings.typstDefinitionsFromTags')}
                    description={tr('settings.prependSharedTypstDefinitionsToANote')}
                    value={typstTagPreambles}
                    settingId="typst-tag-preambles"
                    onChange={setTypstTagPreambles}
                  /></PreferenceRow>
                )}
                {mathRenderer === "typst" && typstTagPreambles && (
                  <TypstPreambleFolderRow settingId="typst-preamble-folder" />
                )}
                {harperSupported() && (
                <PreferenceRow settingId="harper-enabled"><ToggleRow
                  label={tr('settings.grammarAndSpellingWithHarper')}
                  description={tr('settings.underlineGrammarAndSpellingProblemsAsYou')}
                  value={harperEnabled}
                  settingId="harper-enabled"
                  onChange={setHarperEnabled}
                /></PreferenceRow>
                )}
                {harperSupported() && harperEnabled && (
                  <PreferenceRow settingId="harper-dialect"><SegmentedRow
                    label={tr('settings.harperDialect')}
                    description={tr('settings.theEnglishHarperChecksAgainst')}
                    value={harperDialect}
                    settingId="harper-dialect"
                    options={HARPER_DIALECTS.map((dialect) => ({
                      value: dialect.value,
                      label: dialect.label,
                    }))}
                    onChange={setHarperDialect}
                  /></PreferenceRow>
                )}
                <PreferenceRow settingId="loose-math-delimiters"><ToggleRow
                  label={tr('settings.relaxedMathDelimiters')}
                  description={tr('settings.renderADisplayBlockEvenWhenText')}
                  value={looseMathDelimiters}
                  settingId="loose-math-delimiters"
                  onChange={setLooseMathDelimiters}
                /></PreferenceRow>
                <PreferenceRow settingId="default-view-mode"><SegmentedRow
                  label={tr('settings.defaultViewMode')}
                  description={tr('settings.theModeANoteOpensInBefore')}
                  value={defaultPaneMode}
                  settingId="default-view-mode"
                  options={[
                    { value: "edit", label: tr('settings.edit') },
                    { value: "split", label: tr('settings.split') },
                    { value: "preview", label: tr('settings.preview') },
                  ]}
                  onChange={(next) => setDefaultPaneMode(next)}
                /></PreferenceRow>
                <PreferenceRow settingId="keep-view-mode"><ToggleRow
                  label={tr('settings.keepViewModeWhenSwitchingNotes')}
                  description={tr('settings.stayInTheCurrentEditSplitPreview2')}
                  value={keepViewModeAcrossNotes}
                  settingId="keep-view-mode"
                  onChange={setKeepViewModeAcrossNotes}
                /></PreferenceRow>
                <PreferenceRow settingId="keep-panels"><ToggleRow
                  label={tr('settings.keepPanelsWhenSwitchingNotes')}
                  description={tr('settings.connectionsOutlineCommentsAndCalendarStayAs2')}
                  value={keepPanelsAcrossNotes}
                  settingId="keep-panels"
                  onChange={setKeepPanelsAcrossNotes}
                /></PreferenceRow>
                {supportsUndoFile && (
                  <PreferenceRow settingId="persist-undo-history"><ToggleRow
                    label={tr('settings.keepUndoHistoryAfterQuitting')}
                    description={tr('settings.eachNoteAlreadyKeepsItsUndoHistory')}
                    value={persistUndoHistory}
                    settingId="persist-undo-history"
                    onChange={setPersistUndoHistory}
                  /></PreferenceRow>
                )}
                <PreferenceRow settingId="sync-title-heading-on-rename"><ToggleRow
                  label={tr('settings.syncTitleHeadingOnRename')}
                  description={tr('settings.renamingANoteAlsoRewritesItsLeading')}
                  value={syncTitleHeadingOnRename}
                  settingId="sync-title-heading-on-rename"
                  onChange={setSyncTitleHeadingOnRename}
                /></PreferenceRow>
                <PreferenceRow settingId="markdown-overrides"><ToggleRow
                  label={tr('settings.autoCloseMarkdown')}
                  description={tr('settings.autoCloseMarkdownAsYouTypeThen')}
                  value={markdownSnippets}
                  settingId="markdown-overrides"
                  onChange={setMarkdownSnippets}
                /></PreferenceRow>
                <PreferenceRow settingId="heading-level-labels"><ToggleRow
                  label={tr('settings.headingLevelLabels')}
                  description={tr('settings.showH1H2H3AndOtherLevel2')}
                  value={showHeadingLevelLabels}
                  settingId="heading-level-labels"
                  onChange={setShowHeadingLevelLabels}
                /></PreferenceRow>
                <PreferenceRow settingId="editor-tab-size"><SliderRow
                  label={tr('settings.tabSize')}
                  description={tr('settings.howManySpacesATabOccupiesIn')}
                  value={editorTabSize}
                  min={1}
                  max={8}
                  step={1}
                  unit=" spaces"
                  settingId="editor-tab-size"
                  onChange={setEditorTabSize}
                /></PreferenceRow>
                <PreferenceRow settingId="list-indent-guides"><ToggleRow
                  label={tr('settings.indentGuides')}
                  description={tr('settings.drawAVerticalGuideLineAtEach')}
                  value={listIndentGuides}
                  settingId="list-indent-guides"
                  onChange={setListIndentGuides}
                /></PreferenceRow>
                <PreferenceRow settingId="link-popover-on-hover"><ToggleRow
                  label={tr('settings.linkPopoverOnHover')}
                  description={tr('settings.restThePointerOnAWikilinkIn', {0: vimMode && getKeymapDisplay(keymapOverrides, "vim.linkPopover") ? `${getKeymapDisplay(keymapOverrides, "vim.linkPopover")} on the link, or ` : "", 1: getKeymapDisplay(keymapOverrides, "editor.linkPopover") || "the Open Link Popover command"})}
                  value={linkPopoverOnHover}
                  settingId="link-popover-on-hover"
                  onChange={setLinkPopoverOnHover}
                /></PreferenceRow>
                <PreferenceRow settingId="auto-pairs"><ToggleRow
                  label={tr('settings.autoPairBracketsAndDelimiters')}
                  description={tr('settings.insertMatchingAndAsYouTypeWrap')}
                  value={autoPairs}
                  settingId="auto-pairs"
                  onChange={setAutoPairs}
                /></PreferenceRow>
                {autoPairs && (
                  <PreferenceRow settingId="auto-pair-quotes-in-prose"><ToggleRow
                    label={tr('settings.autoPairQuotesInProse')}
                    description={
                      tr('settings.alsoInsertMatchingAndOutsideInlineCode')
                    }
                    value={autoPairQuotesInProse}
                    settingId="auto-pair-quotes-in-prose"
                    onChange={setAutoPairQuotesInProse}
                  /></PreferenceRow>
                )}
                <PreferenceRow settingId="note-tabs"><ToggleRow
                  label={tr('settings.noteTabs')}
                  description={tr('settings.openNotesInTabsAndAllowSplit')}
                  value={tabsEnabled}
                  settingId="note-tabs"
                  onChange={setTabsEnabled}
                /></PreferenceRow>
                <PreferenceRow settingId="wrap-note-tabs"><ToggleRow
                  label={tr('settings.wrapNoteTabs')}
                  description={tr('settings.moveOverflowingTabsOntoAdditionalRowsInstead2')}
                  value={wrapTabs}
                  settingId="wrap-note-tabs"
                  onChange={setWrapTabs}
                /></PreferenceRow>
                <PreferenceRow settingId="word-wrap"><ToggleRow
                  label={tr('settings.wordWrap')}
                  description={tr('settings.wrapLongLinesToTheEditorWidth')}
                  value={wordWrap}
                  settingId="word-wrap"
                  onChange={setWordWrap}
                /></PreferenceRow>
                <PreferenceRow settingId="cursor-blink"><ToggleRow
                  label={tr('settings.blinkingCursor')}
                  description={tr('settings.blinkTheEditorCaretAndTheVim')}
                  value={cursorBlink}
                  settingId="cursor-blink"
                  onChange={setCursorBlink}
                /></PreferenceRow>
                <PreferenceRow settingId="smooth-preview-scroll"><ToggleRow
                  label={tr('settings.smoothPreviewScroll')}
                  description={tr('settings.animateCtrlDCtrlUHalfPage2')}
                  value={previewSmoothScroll}
                  settingId="smooth-preview-scroll"
                  onChange={setPreviewSmoothScroll}
                /></PreferenceRow>
                <PreferenceRow settingId="pdfs-in-edit-mode"><SegmentedRow
                  label="PDFs in edit mode"
                  description={tr('settings.compactKeepsTheEditorFocusedFullInlines')}
                  value={pdfEmbedInEditMode}
                  settingId="pdfs-in-edit-mode"
                  options={[
                    { value: "compact", label: tr('settings.compact') },
                    { value: "full", label: tr('settings.full') },
                  ]}
                  onChange={(next) => setPdfEmbedInEditMode(next)}
                /></PreferenceRow>
                <PreferenceRow settingId="time-format"><SegmentedRow
                  label={tr('settings.timeFormat')}
                  description={tr('settings.clockFormatTheTimeMacroInsertsTime')}
                  value={timeFormat}
                  settingId="time-format"
                  options={[
                    { value: "12h", label: "12-hour" },
                    { value: "24h", label: "24-hour" },
                  ]}
                  onChange={(next) => setTimeFormat(next)}
                /></PreferenceRow>
                <PreferenceRow settingId="date-titled-quick-notes"><ToggleRow
                  label={tr('settings.dateTitledQuickNotes')}
                  description={tr('settings.newQuickNotesUseYYYYMMDD')}
                  value={quickNoteDateTitle}
                  settingId="date-titled-quick-notes"
                  onChange={setQuickNoteDateTitle}
                /></PreferenceRow>
                <PreferenceRow settingId="quick-note-prefix"><TextInputRow
                  label={tr('settings.quickNotePrefix')}
                  description={tr('settings.usedWhenNamingNewQuickNotesLeave')}
                  value={quickNoteTitlePrefix ?? ""}
                  placeholder={tr('settings.quickNote')}
                  settingId="quick-note-prefix"
                  onChange={setQuickNoteTitlePrefix}
                /></PreferenceRow>
              </Section>
            </div>
          ),
        },
        {
          id: "text-replacements",
          title: tr('settings.textReplacements'),
          description:
            tr('settings.expandShortTriggersIntoSymbolsWordsOr'),
          searchIds: ["text-replacements-enabled"],
          content: (
            <div className="space-y-6">
              <Section
                title={tr('settings.textReplacements')}
                description={tr('settings.createSnippetsThatExpandImmediatelyInThe')}
              >
                <PreferenceRow settingId="text-replacements-enabled"><ToggleRow
                  label={tr('settings.enableTextReplacements')}
                  description={tr('settings.replaceMatchingTextAsYouTypeThe')}
                  value={textReplacementsEnabled}
                  settingId="text-replacements-enabled"
                  onChange={setTextReplacementsEnabled}
                /></PreferenceRow>
                <TextReplacementsSettings
                  replacements={textReplacements}
                  onChange={setTextReplacements}
                />
              </Section>
            </div>
          ),
        },
        {
          id: "languages",
          title: tr('settings.languages'),
          searchIds: ["custom-code-languages"],
          content: supportsCustomCodeLanguages ? (
            <div {...settingsSearchTargetProps("custom-code-languages")}>
              <CustomCodeLanguagesSettings />
            </div>
          ) : (
            <InlineNote>
              {tr('settings.customCodeLanguagesAreAvailableInThe')}
            </InlineNote>
          ),
        },
        {
          id: "quick-capture",
          title: tr('settings.quickCapture'),
          searchIds: ["quick-capture-hotkey"],
          content: (
            <div className="space-y-6">
              <Section
                title={tr('settings.quickCapture')}
                description={tr('settings.floatingCaptureWindowForThoughtsYouWant')}
              >
                <QuickCaptureHotkeyRow settingId="quick-capture-hotkey" />
              </Section>
            </div>
          ),
        },
        {
          id: "atlas",
          title: tr('settings.atlas'),
          description:
            tr('settings.theAtlasMapOfTheVaultAnd'),
          searchIds: ["atlas-enabled"],
          content: (
            <div className="space-y-6">
              <Section
                title={tr('settings.atlas')}
                description={tr('settings.theWholeVaultDrawnAsAMap')}
              >
                <PreferenceRow settingId="atlas-enabled"><ToggleRow
                  label={tr('settings.atlas')}
                  description={tr('settings.showTheAtlasViewTheSidebarRow')}
                  value={atlasEnabled}
                  settingId="atlas-enabled"
                  onChange={setAtlasEnabled}
                /></PreferenceRow>
              </Section>
            </div>
          ),
        },
        {
          id: "workflows",
          title: tr('settings.workflows'),
          description:
            tr('settings.theWorkflowsCanvasAndWhetherItAppears'),
          searchIds: [
            "workflows-enabled",
            "workflow-event-triggers",
            "workflow-hidden-recipes",
            "workflow-tutorial",
          ],
          content: (
            <div className="space-y-6">
              <Section
                title={tr('settings.workflows')}
                description={tr('settings.repeatableStepsYouWriteOnceAndRun')}
              >
                <PreferenceRow settingId="workflows-enabled"><ToggleRow
                  label={tr('settings.workflows')}
                  description={tr('settings.runSavedRepeatableStepsOverYourNotes')}
                  value={workflowsEnabled}
                  settingId="workflows-enabled"
                  onChange={setWorkflowsEnabled}
                /></PreferenceRow>
                <PreferenceRow settingId="workflow-event-triggers"><ToggleRow
                  label={tr('settings.eventTriggers')}
                  description={tr('settings.letAnActiveWorkflowWhoseTriggerIs')}
                  value={workflowEventTriggers}
                  settingId="workflow-event-triggers"
                  onChange={setWorkflowEventTriggers}
                /></PreferenceRow>
                <div
                  className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-5 py-4"
                  {...settingsSearchTargetProps("workflow-tutorial")}
                >
                  <div className="min-w-0 flex-1 basis-56">
                    <div className="text-sm font-medium text-ink-900">
                      {tr('settings.guidedTutorial')}
                    </div>
                    <div className="mt-1 text-xs leading-5 text-ink-500">
                      {tr('settings.aHandsOnWalkthroughOfTheWhole')}
                    </div>
                  </div>
                  <Button
                    size="sm"
                    variant="primary"
                    className="shrink-0"
                    onClick={() => void startWorkflowTutorial()}
                  >
                    {tr('settings.startTutorial')}
                  </Button>
                </div>
                {(() => {
                  const total = WORKFLOW_PRESETS.length;
                  const hidden = hiddenPresetsInOrder(
                    hiddenWorkflowPresets,
                  ).length;
                  const copy =
                    hidden === 0
                      ? tr('settings.all0ShippedRecipesAppearInThe', {0: total})
                      : hidden === total
                        ? tr('settings.everyShippedRecipeIsHiddenTheRecipe')
                        : `${hidden} of ${total} recipes are hidden from the recipe gallery, behind New workflow (press x on a recipe there to hide one at a time).`;
                  return (
                    <div
                      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-5 py-4"
                      {...settingsSearchTargetProps("workflow-hidden-recipes")}
                    >
                      <div className="min-w-0 flex-1 basis-56">
                        <div className="text-sm font-medium text-ink-900">
                          {tr('settings.builtInRecipes')}
                        </div>
                        <div className="mt-1 text-xs leading-5 text-ink-500">
                          {copy}
                        </div>
                      </div>
                      <div className="flex max-w-full flex-wrap items-center gap-2">
                        <Button
                          size="sm"
                          disabled={hidden === total}
                          onClick={() =>
                            setHiddenWorkflowPresets(
                              WORKFLOW_PRESETS.map((preset) => preset.id),
                            )
                          }
                        >
                          {tr('settings.hideAll')}
                        </Button>
                        <Button
                          size="sm"
                          disabled={hidden === 0}
                          onClick={() => setHiddenWorkflowPresets([])}
                        >
                          {tr('settings.restoreAll')}
                        </Button>
                      </div>
                    </div>
                  );
                })()}
              </Section>
            </div>
          ),
        },
        {
          id: "project-files",
          title: "项目文件",
          description: "项目文件树在「项目」模式下的扫描与排除规则",
          searchIds: ["project-files-exclude-patterns"],
          content: (
            <div className="space-y-6">
              <Section
                title="项目文件"
                description="保存后立即同步到当前项目文件树；Git 仓库仍沿用 Git 跟踪文件清单。"
              >
                <PreferenceRow settingId="project-files-exclude-patterns">
                  <ProjectFilesExcludeSettings />
                </PreferenceRow>
              </Section>
            </div>
          ),
        },
      ],
    },
    {
      id: "keymaps",
      title: tr('settings.keymap'),
      description: tr('settings.remapGlobalShortcutsVimBindingsAndView'),
      keywords: ["shortcuts", "bindings", "leader", "vim", "remap", "keyboard"],
      searchItems: [
        {
          id: "ignored-keys",
          title: tr('settings.ignoredKeys'),
          description:
            tr('settings.keysTheAppNeverSeesSuchAs'),
          keywords: [
            "ignore",
            "ignored",
            "no-op",
            "noop",
            "kanata",
            "qmk",
            "zmk",
            "tap-hold",
            "home row",
            "kanamode",
          ],
        },
        {
          id: "shortcut-editor",
          title: tr('settings.shortcutEditor'),
          description:
            tr('settings.recordANewKeyOrSequenceFor'),
          keywords: [
            "shortcuts",
            "bindings",
            "leader",
            "vim",
            "remap",
            "keyboard",
          ],
        },
      ],
      content: (
        <div
          className="h-full"
          {...settingsSearchTargetProps("shortcut-editor")}
        >
          <KeymapSettings
            vimMode={vimMode}
            overrides={keymapOverrides}
            onSetBinding={(id, binding) => setKeymapBinding(id, binding)}
            onResetAll={resetAllKeymaps}
          />
        </div>
      ),
    },
    {
      id: "tasks",
      title: tr('settings.tasks'),
      description: tr('settings.kanbanColumnsAndWorkflowForTheVault'),
      keywords: [
        "kanban",
        "status",
        "board",
        "columns",
        "tasks",
        "workflow",
        "sprint",
        "area",
      ],
      searchItems: [
        {
          id: "kanban-statuses",
          title: tr('settings.customKanbanStatuses'),
          description:
            tr('settings.addRenameReorderAndRemoveTheColumns'),
          keywords: [
            "kanban",
            "status",
            "column",
            "board",
            "backlog",
            "in progress",
            "review",
            "done",
            "workflow",
          ],
        },
        {
          id: "kanban-folder-root",
          title: tr('settings.folderBoardRoot'),
          description:
            tr('settings.groupTheTasksKanbanFolderBoardBy'),
          keywords: [
            "kanban",
            "folder",
            "board",
            "group",
            "projects",
            "root",
            "column",
            "directory",
          ],
        },
        {
          id: "tasks-list-order",
          title: tr('settings.tasksListOrder'),
          description:
            tr('settings.orderTheTasksInEachGroupOf'),
          keywords: [
            "tasks",
            "list",
            "sort",
            "order",
            "priority",
            "high",
            "note",
          ],
        },
        {
          id: "kanban-card-sort",
          title: tr('settings.kanbanCardOrder'),
          description:
            tr('settings.orderTheCardsInEachKanbanColumn'),
          keywords: [
            "kanban",
            "sort",
            "order",
            "due",
            "date",
            "deadline",
            "cards",
            "manual",
          ],
        },
        {
          id: "show-archived-tasks",
          title: tr('settings.showTasksFromArchivedNotes'),
          description:
            tr('settings.keepArchivedNotesTasksInTheTasks'),
          keywords: [
            "archive",
            "archived",
            "retire",
            "hide",
            "done",
            "history",
            "old",
          ],
        },
        {
          id: "tasks-task-folders",
          title: tr('settings.taskFolders'),
          description:
            tr('settings.collectTasksOnlyFromTheFoldersYou'),
          keywords: [
            "task folders",
            "only",
            "include",
            "included",
            "limit",
            "restrict",
            "checklist",
            "folder",
            "checkbox",
          ],
        },
        {
          id: "tasks-excluded-folders",
          title: tr('settings.foldersExcludedFromTasks'),
          description:
            tr('settings.keepCheckboxHeavyFoldersReadingListsMedia'),
          keywords: [
            "exclude",
            "excluded",
            "checklist",
            "reading list",
            "backlog",
            "folder",
            "hide",
            "checkbox",
          ],
        },
      ],
      content: (
        <div className="space-y-6">
          <Section
            title={tr('settings.kanbanStatuses')}
            description={tr('settings.setUpTheColumnsForTheTasks')}
          >
            <KanbanStatusesRow settingId="kanban-statuses" />
          </Section>
          <Section
            title={tr('settings.folderBoard')}
            description={tr('settings.theKanbanFolderBoardGivesEveryNote')}
          >
            <KanbanFolderRootRow settingId="kanban-folder-root" />
          </Section>
          <Section
            title={tr('settings.cardOrder')}
            description={tr('settings.howTheCardsInsideEachKanbanColumn')}
          >
            <PreferenceRow settingId="kanban-card-sort"><SegmentedRow
              label={tr('settings.kanbanCardOrder')}
              description={tr('settings.manualKeepsTheOrderYouDragCards')}
              value={kanbanCardSort}
              settingId="kanban-card-sort"
              options={[
                { value: "manual", label: tr('settings.manual') },
                { value: "due", label: tr('settings.dueDate') },
              ]}
              onChange={(next) => setKanbanCardSort(next)}
            /></PreferenceRow>
          </Section>
          <Section
            title={tr('settings.listOrder')}
            description={tr('settings.howTheTasksInsideEachGroupOf')}
          >
            <PreferenceRow settingId="tasks-list-order"><SegmentedRow
              label={tr('settings.tasksListOrder')}
              description={tr('settings.noteOrderFollowsEachNoteSLine')}
              value={tasksListOrder}
              settingId="tasks-list-order"
              options={[
                { value: "note", label: tr('settings.noteOrder') },
                { value: "priority", label: tr('settings.priority') },
              ]}
              onChange={(next) => setTasksListOrder(next)}
            /></PreferenceRow>
          </Section>
          <Section
            title={tr('settings.archivedNotes')}
            description={tr('settings.whatHappensToANoteSTasks')}
          >
            <PreferenceRow settingId="show-archived-tasks"><ToggleRow
              label={tr('settings.showTasksFromArchivedNotes')}
              description={tr('settings.keepArchivedNotesTasksInTheTasks2')}
              value={showArchivedTasks}
              settingId="show-archived-tasks"
              onChange={setShowArchivedTasks}
            /></PreferenceRow>
          </Section>
          <Section
            title={tr('settings.checklists')}
            description={tr('settings.notEveryCheckboxIsATaskCollect')}
          >
            <TasksFolderListRow
              list="includedFolders"
              settingId="tasks-task-folders"
            />
            <TasksFolderListRow
              list="excludedFolders"
              settingId="tasks-excluded-folders"
            />
          </Section>
          <button
            type="button"
            onClick={() => {
              setSettingsOpen(false);
              void openHelpView();
            }}
            className="inline-flex items-center gap-1 px-1 text-xs font-medium text-accent hover:underline"
          >
            {tr('settings.learnHowTheTasksKanbanAndCustom')}
          </button>
        </div>
      ),
    },
    {
      id: "typography",
      title: tr('settings.typography'),
      description:
        tr('settings.fontsLineHeightReadingWidthAlignmentAnd'),
      keywords: [
        "font",
        "size",
        "line height",
        "width",
        "alignment",
        "numbers",
      ],
      searchItems: [
        {
          id: "interface-font",
          title: tr('settings.interfaceFont'),
          description: tr('settings.usedForTheSidebarMenusAndWindow'),
          keywords: ["font"],
        },
        {
          id: "text-font",
          title: tr('settings.textFont'),
          description: tr('settings.usedForEditingAndReadingViews'),
          keywords: ["font"],
        },
        {
          id: "monospace-font",
          title: tr('settings.monospaceFont'),
          description: tr('settings.usedForCodeBlocksInlineCodeAnd'),
          keywords: ["font", "mono", "code"],
        },
        {
          id: "font-size",
          title: tr('settings.fontSize'),
          description: tr('settings.editorAndPreviewTextSize'),
          keywords: ["size"],
        },
        {
          id: "line-height",
          title: tr('settings.lineHeight'),
          description: tr('settings.editorAndPreviewLineSpacing'),
          keywords: ["spacing"],
        },
        {
          id: "reading-width",
          title: tr('settings.readingWidth'),
          description: tr('settings.maximumWidthForPreviewAndSplitPreview'),
          keywords: ["width", "preview"],
        },
        {
          id: "editor-width",
          title: tr('settings.editorWidth'),
          description:
            tr('settings.capsAndCentersTheEditorColumnSo'),
          keywords: ["width"],
        },
        {
          id: "content-alignment",
          title: tr('settings.contentAlignment'),
          description:
            tr('settings.centerNoteContentWithinTheColumnOr'),
          keywords: ["alignment", "center", "left"],
        },
        {
          id: "line-numbers",
          title: tr('settings.lineNumbers'),
          description: tr('settings.showEditorGutterNumbers'),
          keywords: ["numbers", "gutter", "relative", "absolute"],
        },
        {
          id: "line-number-position",
          title: tr('settings.lineNumberPosition'),
          description:
            tr('settings.placeTheLineNumberGutterNextTo'),
          keywords: ["numbers", "gutter", "position", "edge", "text", "align"],
        },
      ],
      content: (
        <div className="space-y-6">
          <Section
            title={tr('settings.fonts')}
            description={tr('settings.separateTheAppChromeReadingTextAnd')}
          >
            <PreferenceRow settingId="interface-font"><FontRow
              label={tr('settings.interfaceFont')}
              description={tr('settings.usedForTheSidebarMenusAndWindow')}
              value={interfaceFont}
              options={systemFonts}
              settingId="interface-font"
              onChange={setInterfaceFont}
            /></PreferenceRow>
            <PreferenceRow settingId="text-font"><FontRow
              label={tr('settings.textFont')}
              description={tr('settings.usedForEditingAndReadingViews')}
              value={textFont}
              options={systemFonts}
              settingId="text-font"
              onChange={setTextFont}
            /></PreferenceRow>
            <PreferenceRow settingId="monospace-font"><FontRow
              label={tr('settings.monospaceFont')}
              description={tr('settings.usedForCodeBlocksInlineCodeAnd')}
              value={monoFont}
              options={systemFonts}
              settingId="monospace-font"
              onChange={setMonoFont}
            /></PreferenceRow>
          </Section>

          <Section
            title={tr('settings.layout')}
            description={tr('settings.tuneReadingDensityAndHowNotesSit')}
          >
            <PreferenceRow settingId="font-size"><SliderRow
              label={tr('settings.fontSize')}
              description={tr('settings.editorAndPreviewTextSize')}
              value={editorFontSize}
              min={12}
              max={32}
              step={1}
              unit="px"
              settingId="font-size"
              onChange={setEditorFontSize}
            /></PreferenceRow>
            <PreferenceRow settingId="line-height"><SliderRow
              label={tr('settings.lineHeight')}
              description={tr('settings.editorAndPreviewLineSpacing')}
              value={editorLineHeight}
              min={1.2}
              max={2.4}
              step={0.05}
              settingId="line-height"
              onChange={setEditorLineHeight}
              format={(v) => v.toFixed(2)}
            /></PreferenceRow>
            <PreferenceRow settingId="reading-width"><SliderRow
              label={tr('settings.readingWidth')}
              description={tr('settings.maximumWidthForPreviewAndSplitPreview')}
              value={previewMaxWidth}
              min={640}
              max={1600}
              step={20}
              unit="px"
              settingId="reading-width"
              onChange={setPreviewMaxWidth}
            /></PreferenceRow>
            <PreferenceRow settingId="editor-width"><SliderRow
              label={tr('settings.editorWidth')}
              description={tr('settings.capsAndCentersTheEditorColumnSo')}
              value={editorMaxWidth}
              min={640}
              max={1600}
              step={20}
              unit="px"
              settingId="editor-width"
              onChange={setEditorMaxWidth}
            /></PreferenceRow>
            <PreferenceRow settingId="content-alignment"><SegmentedRow
              label={tr('settings.contentAlignment')}
              description={tr('settings.centerNoteContentWithinTheColumnOr')}
              value={contentAlign}
              settingId="content-alignment"
              options={[
                { value: "center", label: tr('settings.center') },
                { value: "left", label: tr('settings.left') },
              ]}
              onChange={(next) => setContentAlign(next)}
            /></PreferenceRow>
            <PreferenceRow settingId="line-numbers"><SegmentedRow
              label={tr('settings.lineNumbers')}
              description={tr('settings.showEditorGutterNumbersRelativeUsesVim')}
              value={lineNumberMode}
              settingId="line-numbers"
              options={[
                { value: "off", label: tr('settings.off') },
                { value: "absolute", label: tr('settings.absolute') },
                { value: "relative", label: tr('settings.relative') },
              ]}
              onChange={(next) => setLineNumberMode(next)}
            /></PreferenceRow>
            {lineNumberMode !== "off" && (
              <PreferenceRow settingId="line-number-position"><SegmentedRow
                label={tr('settings.lineNumberPosition')}
                description={tr('settings.withCenteredContentKeepTheNumbersNext')}
                value={lineNumberPosition}
                settingId="line-number-position"
                options={[
                  { value: "text", label: tr('settings.nextToText') },
                  { value: "edge", label: tr('settings.editorEdge') },
                ]}
                onChange={(next) => setLineNumberPosition(next)}
              /></PreferenceRow>
            )}
          </Section>
        </div>
      ),
    },
    ...(supportsCloudSync
      ? [
          {
            id: "cloud" as const,
            title: tr('settings.cloud'),
            description:
              tr('settings.connectYourAccountReviewPlanAccessAnd'),
            keywords: [
              "cloud",
              "account",
              "sync",
              "backup",
              "publish",
              "subscription",
            ],
            searchItems: [
              {
                id: "cloud-account",
                title: tr('settings.zennotesCloudAccount'),
                description:
                  tr('settings.connectOrDisconnectThisAppFromZenNotes'),
                keywords: ["login", "sign in", "account", "device"],
              },
              {
                id: "cloud-plan",
                title: tr('settings.cloudPlanAccess'),
                description:
                  tr('settings.seeWhetherSyncBackupAndPublishingAre'),
                keywords: ["subscription", "entitlement", "features"],
              },
              {
                id: "cloud-encryption",
                title: tr('settings.endToEndEncryption'),
                description:
                  tr('settings.encryptCloudVaultsWithAPassphraseOnly'),
                keywords: [
                  "encryption",
                  "e2ee",
                  "passphrase",
                  "recovery key",
                  "unlock",
                  "privacy",
                  "security",
                ],
              },
              {
                id: "cloud-vault",
                title: tr('settings.cloudVaultLink'),
                description: tr('settings.linkThisLocalVaultAndRunA'),
                keywords: ["sync", "link", "create", "conflict", "encrypt"],
              },
            ],
            content: (
              <div {...settingsSearchTargetProps("cloud-account")}>
                <CloudSettings
                  localVaultAvailable={
                    workspaceMode === "local" &&
                    !!vault &&
                    vault.temporary !== true
                  }
                  localVaultName={vault?.name ?? tr('settings.myNotes')}
                  revealVault={cloudVaultReveal}
                  onVaultRevealed={settleCloudVaultReveal}
                />
              </div>
            ),
          },
        ]
      : []),
    {
      id: "vault",
      title: tr('settings.vault'),
      description:
        tr('settings.vaultLocationNoteOrganizationPeriodicNotesAnd'),
      keywords: ["folder", "root", "location", "open vault", "change"],
      searchItems: [
        {
          id: "vault-location",
          title: tr('settings.vaultLocation'),
          description:
            tr('settings.zennotesReadsMarkdownDirectlyFromTheSelected'),
          keywords: ["folder", "root", "location", "open vault", "change"],
        },
        {
          id: "vault-name",
          title: tr('settings.vaultName'),
          description:
            tr('settings.whatTheSidebarAndTheVaultSwitcher'),
          keywords: ["vault name", "display name", "rename vault", "rename", "title", "label", "switcher"],
        },
        {
          id: "saved-remote-workspaces",
          title: tr('settings.savedRemoteWorkspaces'),
          description:
            tr('settings.keepMultipleZenNotesServersAndVaultsReady'),
          keywords: ["remote", "server", "workspace", "connect"],
          available: supportsRemoteWorkspace,
        },
        {
          id: "primary-notes-location",
          title: tr('settings.primaryNotesLocation'),
          description:
            tr('settings.chooseWhetherZenNotesTreatsInboxAsThe'),
          keywords: ["primary notes", "inbox", "vault root"],
        },
        {
          id: "drawings-location",
          title: tr('settings.defaultDrawingsLocation'),
          description:
            tr('settings.whereNewExcalidrawDrawingsAreCreatedYour'),
          keywords: [
            "drawings",
            "drawing folder",
            "drawings folder",
            "excalidraw",
            "new drawing",
          ],
        },
        {
          id: "databases-location",
          title: tr('settings.defaultDatabasesLocation'),
          description:
            tr('settings.whereNewDatabasesAreCreatedYourPrimary'),
          keywords: [
            "databases",
            "database folder",
            "databases folder",
            "database location",
            "new database",
          ],
        },
        {
          id: "tasks-location",
          title: tr('settings.defaultTasksLocation'),
          description:
            tr('settings.whereNewTaskFilesAreCreatedYour'),
          keywords: [
            "tasks",
            "task folder",
            "tasks folder",
            "task location",
            "task files",
            "new task",
            "todos",
          ],
        },
        {
          id: "view-settings-scope",
          title: tr('settings.viewSettings'),
          description:
            tr('settings.applyNoteListViewPreferencesSortGrouping'),
          keywords: [
            "view",
            "per vault",
            "global",
            "sort",
            "group",
            "scope",
            "tasks view",
          ],
        },
        {
          id: "enable-daily-notes",
          title: tr('settings.enableDailyNotes'),
          description:
            tr('settings.addsADedicatedDailyNotesWorkflowWithout'),
          keywords: ["daily notes"],
        },
        {
          id: "daily-notes-directory",
          title: tr('settings.dailyNotesDirectoryPattern'),
          description: tr('settings.storedInsideYourPrimaryNotesArea'),
          keywords: ["daily notes", "directory", "folder", "pattern", "date"],
        },
        {
          id: "daily-note-title-pattern",
          title: tr('settings.dailyNoteNamingPattern'),
          description: tr('settings.usedAsTheDailyNoteTitleAnd'),
          keywords: ["daily notes", "title", "filename", "pattern", "date"],
        },
        {
          id: "daily-note-locale",
          title: tr('settings.dailyNoteLocale'),
          description:
            tr('settings.usedForLocalizedMonthAndWeekdayNames'),
          keywords: ["daily notes", "locale", "month", "weekday", "pattern"],
        },
        {
          id: "daily-note-pattern-support",
          title: tr('settings.supportedDateNotePatternTokens'),
          description:
            tr('settings.referenceForSupportedDateTokensQuotedLiterals'),
          keywords: [
            "daily notes",
            "weekly notes",
            "pattern",
            "tokens",
            "format",
            "yyyy",
            "mmm",
            "weekday",
            "week",
          ],
        },
        {
          id: "daily-note-pattern-reset",
          title: tr('settings.resetDailyNotePatternsToDefaults'),
          description:
            tr('settings.restoreTheDailyDirectoryNamingAndLocale'),
          keywords: [
            "daily notes",
            "reset",
            "default",
            "defaults",
            "restore",
            "pattern",
          ],
        },
        {
          id: "open-todays-daily-note",
          title: tr('settings.openTodaySDailyNote'),
          description: tr('settings.opensTodaySNoteIfItExists'),
          keywords: ["daily notes", "today"],
        },
        {
          id: "daily-notes-template",
          title: tr('settings.dailyNoteTemplate'),
          description: tr('settings.templateAppliedWhenADailyNoteIs'),
          keywords: ["daily notes", "template"],
        },
        {
          id: "daily-notes-tasks-due-on-date",
          title: tr('settings.tasksAreDueOnTheNoteS'),
          description:
            tr('settings.aTaskWrittenInADailyNote'),
          keywords: [
            "daily notes",
            "tasks",
            "due date",
            "calendar",
            "deadline",
            "schedule",
          ],
          targetId: dailyNotesTasksDueTargetId,
        },
        {
          id: "daily-notes-rollover",
          title: tr('settings.rollOverUnfinishedTasksToToday'),
          description:
            tr('settings.whenTodaySDailyNoteOpensMove'),
          keywords: [
            "daily notes",
            "rollover",
            "carry over",
            "carry forward",
            "incomplete",
            "move tasks",
            "migrate",
            "todos",
          ],
          targetId: dailyNotesRolloverTargetId,
        },
        {
          id: "enable-weekly-notes",
          title: tr('settings.enableWeeklyNotes'),
          description:
            tr('settings.addsADedicatedWeeklyNotesWorkflowAlongside'),
          keywords: ["weekly notes"],
        },
        {
          id: "weekly-notes-directory",
          title: tr('settings.weeklyNotesDirectoryPattern'),
          description: tr('settings.storedInsideYourPrimaryNotesArea'),
          keywords: [
            "weekly notes",
            "directory",
            "folder",
            "pattern",
            "date",
            "week",
          ],
        },
        {
          id: "weekly-note-title-pattern",
          title: tr('settings.weeklyNoteNamingPattern'),
          description: tr('settings.usedAsTheWeeklyNoteTitleAnd'),
          keywords: [
            "weekly notes",
            "title",
            "filename",
            "pattern",
            "date",
            "week",
          ],
        },
        {
          id: "weekly-note-locale",
          title: tr('settings.weeklyNoteLocale'),
          description:
            tr('settings.usedForLocalizedMonthAndWeekdayNames2'),
          keywords: ["weekly notes", "locale", "month", "weekday", "pattern"],
        },
        {
          id: "weekly-note-pattern-support",
          title: tr('settings.supportedDateNotePatternTokens'),
          description:
            tr('settings.referenceForSupportedDateTokensISOWeek'),
          keywords: [
            "weekly notes",
            "pattern",
            "tokens",
            "format",
            "yyyy",
            "ww",
            "iso week",
          ],
        },
        {
          id: "weekly-note-pattern-reset",
          title: tr('settings.resetWeeklyNotePatternsToDefaults'),
          description:
            tr('settings.restoreTheWeeklyDirectoryNamingAndLocale'),
          keywords: [
            "weekly notes",
            "reset",
            "default",
            "defaults",
            "restore",
            "pattern",
          ],
        },
        {
          id: "weekly-notes-template",
          title: tr('settings.weeklyNoteTemplate'),
          description: tr('settings.templateAppliedWhenAWeeklyNoteIs'),
          keywords: ["weekly notes", "template"],
        },
        {
          id: "open-this-week-note",
          title: tr('settings.openThisWeekSNote'),
          description:
            tr('settings.opensThisWeekSNoteIfIt'),
          keywords: ["weekly notes", "this week"],
        },
        {
          id: "enable-monthly-notes",
          title: tr('settings.enableMonthlyNotes'),
          description:
            tr('settings.addsADedicatedMonthlyNotesWorkflowAlongside'),
          keywords: ["monthly notes", "month", "review", "reflection"],
        },
        {
          id: "monthly-notes-directory",
          title: tr('settings.monthlyNotesDirectoryPattern'),
          description: tr('settings.storedInsideYourPrimaryNotesArea'),
          keywords: [
            "monthly notes",
            "directory",
            "folder",
            "pattern",
            "date",
            "month",
          ],
        },
        {
          id: "monthly-note-title-pattern",
          title: tr('settings.monthlyNoteNamingPattern'),
          description: tr('settings.usedAsTheMonthlyNoteTitleAnd'),
          keywords: [
            "monthly notes",
            "title",
            "filename",
            "pattern",
            "date",
            "month",
          ],
        },
        {
          id: "monthly-note-locale",
          title: tr('settings.monthlyNoteLocale'),
          description:
            tr('settings.usedForLocalizedMonthNamesInMonthly'),
          keywords: ["monthly notes", "locale", "month", "pattern"],
        },
        {
          id: "monthly-note-pattern-support",
          title: tr('settings.supportedDateNotePatternTokens'),
          description:
            tr('settings.referenceForSupportedDateTokensQuotedLiterals'),
          keywords: [
            "monthly notes",
            "pattern",
            "tokens",
            "format",
            "yyyy",
            "mm",
            "month",
          ],
        },
        {
          id: "monthly-note-pattern-reset",
          title: tr('settings.resetMonthlyNotePatternsToDefaults'),
          description:
            tr('settings.restoreTheMonthlyDirectoryNamingAndLocale'),
          keywords: [
            "monthly notes",
            "reset",
            "default",
            "defaults",
            "restore",
            "pattern",
          ],
        },
        {
          id: "monthly-notes-template",
          title: tr('settings.monthlyNoteTemplate'),
          description: tr('settings.templateAppliedWhenAMonthlyNoteIs'),
          keywords: ["monthly notes", "template"],
        },
        {
          id: "open-this-month-note",
          title: tr('settings.openThisMonthSNote'),
          description:
            tr('settings.opensThisMonthSNoteIfIt'),
          keywords: ["monthly notes", "this month"],
        },
        {
          id: "auto-calendar-panel",
          title: tr('settings.showCalendarInDailyWeeklyNotes'),
          description:
            tr('settings.autoOpenACalendarPanelOnThe'),
          keywords: [
            "calendar",
            "daily notes",
            "weekly notes",
            "date",
            "navigate",
          ],
        },
        {
          id: "calendar-week-start",
          title: tr('settings.calendarStartsWeekOn'),
          description: tr('settings.whichWeekdayTheCalendarGridBeginsWith'),
          keywords: ["calendar", "week start", "monday", "sunday", "locale"],
        },
        {
          id: "calendar-week-numbers",
          title: tr('settings.showWeekNumbers'),
          description: tr('settings.displayTheISOWeekNumberColumnIn'),
          keywords: ["calendar", "week numbers", "iso week", "weekly notes"],
        },
        {
          id: "inbox-label",
          title: tr('settings.inboxLabel'),
          description:
            tr('settings.shownInTheSidebarBreadcrumbsCommandsAnd'),
          keywords: ["system folders", "folder label"],
        },
        {
          id: "quick-notes-label",
          title: tr('settings.quickNotesLabel'),
          description: tr('settings.displayNameForTheQuickCaptureArea'),
          keywords: ["system folders", "folder label", "quick"],
        },
        {
          id: "archive-label",
          title: tr('settings.archiveLabel'),
          description: tr('settings.displayNameForColdStorageNotes'),
          keywords: ["system folders", "folder label"],
        },
        {
          id: "trash-label",
          title: tr('settings.trashLabel'),
          description: tr('settings.displayNameForDeletedNoteRecovery'),
          keywords: ["system folders", "folder label"],
        },
        {
          id: "tasks-label",
          title: tr('settings.tasksLabel'),
          description: tr('settings.displayNameForTheVaultWideTasks'),
          keywords: ["system folders", "tasks", "todos", "goals", "rename"],
        },
        {
          id: "inbox-path",
          title: tr('settings.inboxPath'),
          description:
            tr('settings.theTopLevelFolderThatHoldsThe'),
          keywords: [
            "system folders",
            "folder path",
            "inbox folder",
            "directory",
            "on disk",
          ],
        },
        {
          id: "quick-path",
          title: tr('settings.quickNotesPath'),
          description:
            tr('settings.theTopLevelFolderThatHoldsQuick'),
          keywords: [
            "system folders",
            "folder path",
            "quick notes folder",
            "directory",
            "on disk",
          ],
        },
        {
          id: "archive-path",
          title: tr('settings.archivePath'),
          description:
            tr('settings.theTopLevelFolderThatHoldsArchived'),
          keywords: [
            "system folders",
            "folder path",
            "archive folder",
            "directory",
            "on disk",
          ],
        },
        {
          id: "trash-path",
          title: tr('settings.trashPath'),
          description:
            tr('settings.theTopLevelFolderThatHoldsDeleted'),
          keywords: [
            "system folders",
            "folder path",
            "trash folder",
            "directory",
            "on disk",
          ],
        },
      ],
      subTabs: [
        {
          id: "location",
          title: tr('settings.location'),
          description: tr('settings.whereThisVaultLivesPlusSavedRemote'),
          searchIds: ["vault-location", "vault-name", "saved-remote-workspaces"],
          content: (
            <div className="space-y-6">
              <Section
                title={tr('settings.location')}
                description={tr('settings.zennotesReadsMarkdownDirectlyFromTheSelected')}
              >
                {/* The buttons are one group that wraps under the label when
                    the row is too narrow (#871). On one unwrapping line, the
                    four remote-mode buttons squeezed the label to nothing and
                    ran past the card's edge. */}
                <div
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-5"
                  {...settingsSearchTargetProps("vault-location")}
                >
                  <div className="min-w-0 flex-1 basis-56">
                    <div className="text-sm font-medium text-ink-900">
                      {workspaceMode === "remote"
                        ? tr('settings.remoteWorkspace')
                        : tr('settings.vaultLocation')}
                    </div>
                    <div className="mt-1 truncate text-xs text-ink-500">
                      {vault?.root ?? tr('settings.noVaultSelected')}
                    </div>
                    {workspaceMode === "remote" &&
                      remoteWorkspaceInfo?.baseUrl && (
                        <div className="mt-1 truncate text-xs text-ink-400">
                          {tr('settings.connectedTo')} {remoteWorkspaceInfo.baseUrl}
                        </div>
                      )}
                  </div>
                  {appInfo.runtime !== "web" && <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() =>
                        void (workspaceMode === "remote"
                          ? changeRemoteWorkspaceVaultPath()
                          : openVaultPicker())
                      }
                      className="shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                    >
                      {workspaceMode === "remote"
                        ? tr('settings.changeRemoteVault')
                        : tr('settings.change')}
                    </button>
                    {workspaceMode === "remote" && (
                      <button
                        onClick={() => void disconnectRemoteWorkspace()}
                        className="shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                      >
                        {tr('settings.returnToLocalVault')}
                      </button>
                    )}
                    {workspaceMode === "remote" && (
                      <button
                        onClick={() => void openVaultPicker()}
                        className="shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                      >
                        {tr('settings.openLocalVault')}
                      </button>
                    )}
                    {supportsRemoteWorkspace && (
                      <button
                        onClick={() => void connectRemoteWorkspace()}
                        className="shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                      >
                        {tr('settings.quickConnect')}
                      </button>
                    )}
                  </div>}
                </div>
                {/* Local vaults only (#692): a temporary folder session writes
                    nothing into its folder, and a remote workspace's settings
                    belong to the server. */}
                {appInfo.runtime === "web" && vault && (
                  <div className="px-5 py-5" {...settingsSearchTargetProps("vault-name")}>
                    <div className="text-sm font-medium text-ink-900">{tr('settings.vaultName')}</div>
                    <div className="mt-1 break-words text-xs text-ink-500">{vault.name}</div>
                  </div>
                )}
                {appInfo.runtime !== "web" && workspaceMode !== "remote" && vault && !vault.temporary && (
                  <TextInputRow
                    label={tr('settings.vaultName')}
                    description={tr('settings.whatTheSidebarTheVaultSwitcherAnd', {0: vaultFolderName(vault)})}
                    value={vaultDisplayName}
                    placeholder={vaultFolderName(vault)}
                    settingId="vault-name"
                    commitOnBlur
                    onChange={(next) => void renameVault(next)}
                  />
                )}
              </Section>

              {supportsRemoteWorkspace && (
                <Section
                  title={tr('settings.savedRemoteWorkspaces')}
                  description={tr('settings.keepMultipleZenNotesServersAndVaultsReady2')}
                  settingId="saved-remote-workspaces"
                >
                  <div className="space-y-3 px-5 py-5">
                    {/* New Remote wraps under the intro on a narrow card
                        instead of squeezing it to a word per line. */}
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
                      <div className="min-w-0 flex-1 basis-56 text-xs text-ink-500">
                        {tr('settings.savedConnectionsCanPointAtDifferentServers')}
                      </div>
                      <button
                        type="button"
                        onClick={openCreateRemoteProfile}
                        className="shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                      >
                        {tr('settings.newRemote')}
                      </button>
                    </div>
                    {remoteWorkspaceProfiles.length === 0 ? (
                      <div className="rounded-xl border border-paper-300/60 bg-paper-50/60 px-4 py-4 text-sm text-ink-500">
                        {tr('settings.noSavedRemoteWorkspacesYetUse')}{" "}
                        <span className="font-medium text-ink-700">
                          {tr('settings.quickConnect')}
                        </span>{" "}
                        {tr('settings.onceAndZenNotesWillRememberItHere')}
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {remoteWorkspaceProfiles.map((profile) => {
                          const isCurrent =
                            currentRemoteProfileId === profile.id;
                          return (
                            <div
                              key={profile.id}
                              className="flex items-center justify-between gap-4 rounded-xl border border-paper-300/60 bg-paper-50/70 px-4 py-4"
                            >
                              <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                  <div className="truncate text-sm font-medium text-ink-900">
                                    {profile.name}
                                  </div>
                                  {isCurrent && (
                                    <span className="rounded-full border border-emerald-400/25 bg-emerald-500/10 px-2 py-0.5 text-xs text-emerald-700">
                                      {tr('settings.connected')}
                                    </span>
                                  )}
                                </div>
                                <div className="mt-1 truncate text-xs text-ink-500">
                                  {profile.baseUrl}
                                </div>
                                <div className="mt-1 truncate text-xs text-ink-400">
                                  {profile.vaultPath
                                    ? profile.vaultPath
                                    : tr('settings.vaultPickedWhenConnecting')}
                                </div>
                              </div>
                              <div className="flex shrink-0 items-center gap-2">
                                {!isCurrent && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void connectRemoteWorkspaceProfile(
                                        profile.id,
                                      )
                                    }
                                    className="rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                                  >
                                    {tr('settings.connect')}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openEditRemoteProfile(profile)}
                                  className="rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                                >
                                  {tr('settings.edit')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void removeRemoteProfile(profile)
                                  }
                                  className="rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                                >
                                  {tr('settings.remove')}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </Section>
              )}
            </div>
          ),
        },
        {
          id: "notes",
          title: tr('settings.notes'),
          description:
            tr('settings.wherePrimaryNotesLiveWhereNewDrawings'),
          searchIds: [
            "primary-notes-location",
            "drawings-location",
            "databases-location",
            "tasks-location",
            "view-settings-scope",
          ],
          content: (
            <div className="space-y-6">
              <Section
                title={tr('settings.primaryNotes')}
                description={tr('settings.chooseWhetherZenNotesTreatsInboxAsThe2')}
              >
                <SegmentedRow
                  label={tr('settings.primaryNotesLocation')}
                  description="`Inbox` keeps ZenNotes' original lifecycle structure. `Vault root` surfaces top-level markdown files and folders directly."
                  value={vaultSettings.primaryNotesLocation}
                  settingId="primary-notes-location"
                  options={[
                    { value: "inbox", label: tr('settings.inbox') },
                    { value: "root", label: tr('settings.vaultRoot') },
                  ]}
                  onChange={(primaryNotesLocation) =>
                    void persistVaultSettings({
                      ...vaultSettings,
                      primaryNotesLocation,
                    })
                  }
                />
              </Section>
              <Section
                title={tr('settings.newDrawingsDatabasesTasks')}
                description={tr('settings.whereNewExcalidrawDrawingsDatabasesAndTask')}
              >
                <SegmentedRow
                  label={tr('settings.defaultDrawingsLocation')}
                  description="`Primary location` uses your primary notes area, `Active note's folder` puts it beside the note you're viewing, `Specific folder` uses a folder you name inside your primary notes area."
                  value={vaultSettings.drawingsLocation?.mode ?? "primary"}
                  settingId="drawings-location"
                  options={[
                    { value: "primary", label: tr('settings.primaryLocation') },
                    { value: "active-note", label: tr('settings.activeNoteSFolder') },
                    { value: "folder", label: tr('settings.specificFolder') },
                  ]}
                  onChange={(mode) =>
                    void persistVaultSettings({
                      ...vaultSettings,
                      drawingsLocation: {
                        ...vaultSettings.drawingsLocation,
                        mode,
                      },
                    })
                  }
                />
                {vaultSettings.drawingsLocation?.mode === "folder" && (
                  <TextInputRow
                    label={tr('settings.drawingsFolder')}
                    description={tr('settings.aFolderInsideYourPrimaryNotesArea', {0: specificFolderDestinationLabel(vaultSettings.drawingsLocation?.folder, vaultSettings)})}
                    value={vaultSettings.drawingsLocation?.folder ?? ""}
                    placeholder="assets/drawings"
                    settingId="drawings-folder"
                    commitOnBlur
                    onChange={(next) =>
                      void persistVaultSettings({
                        ...vaultSettings,
                        drawingsLocation: {
                          mode: "folder",
                          folder: next ?? "",
                        },
                      })
                    }
                  />
                )}
                <SegmentedRow
                  label={tr('settings.defaultDatabasesLocation')}
                  description={tr('settings.sameOptionsAsDrawingsAppliedToNew')}
                  value={vaultSettings.databasesLocation?.mode ?? "primary"}
                  settingId="databases-location"
                  options={[
                    { value: "primary", label: tr('settings.primaryLocation') },
                    { value: "active-note", label: tr('settings.activeNoteSFolder') },
                    { value: "folder", label: tr('settings.specificFolder') },
                  ]}
                  onChange={(mode) =>
                    void persistVaultSettings({
                      ...vaultSettings,
                      databasesLocation: {
                        ...vaultSettings.databasesLocation,
                        mode,
                      },
                    })
                  }
                />
                {vaultSettings.databasesLocation?.mode === "folder" && (
                  <TextInputRow
                    label={tr('settings.databasesFolder')}
                    description={tr('settings.aFolderInsideYourPrimaryNotesArea', {0: specificFolderDestinationLabel(vaultSettings.databasesLocation?.folder, vaultSettings)})}
                    value={vaultSettings.databasesLocation?.folder ?? ""}
                    placeholder="assets/databases"
                    settingId="databases-folder"
                    commitOnBlur
                    onChange={(next) =>
                      void persistVaultSettings({
                        ...vaultSettings,
                        databasesLocation: {
                          mode: "folder",
                          folder: next ?? "",
                        },
                      })
                    }
                  />
                )}
                <SegmentedRow
                  label={tr('settings.defaultTasksLocation')}
                  description={tr('settings.whereNewTaskFilesFromNewTask')}
                  value={vaultSettings.tasksLocation?.mode ?? "primary"}
                  settingId="tasks-location"
                  options={[
                    { value: "primary", label: tr('settings.primaryLocation') },
                    { value: "active-note", label: tr('settings.activeNoteSFolder') },
                    { value: "folder", label: tr('settings.specificFolder') },
                  ]}
                  onChange={(mode) =>
                    void persistVaultSettings({
                      ...vaultSettings,
                      tasksLocation: { ...vaultSettings.tasksLocation, mode },
                    })
                  }
                />
                {vaultSettings.tasksLocation?.mode === "folder" && (
                  <TextInputRow
                    label={tr('settings.tasksFolder')}
                    description={tr('settings.aFolderInsideYourPrimaryNotesArea', {0: specificFolderDestinationLabel(vaultSettings.tasksLocation?.folder, vaultSettings)})}
                    value={vaultSettings.tasksLocation?.folder ?? ""}
                    placeholder={tr('settings.tasks')}
                    settingId="tasks-folder"
                    commitOnBlur
                    onChange={(next) =>
                      void persistVaultSettings({
                        ...vaultSettings,
                        tasksLocation: { mode: "folder", folder: next ?? "" },
                      })
                    }
                  />
                )}
              </Section>
              <Section
                title={tr('settings.viewSettings')}
                description={tr('settings.whetherNoteListViewPreferencesAreShared')}
              >
                <PreferenceRow settingId="view-settings-scope"><SegmentedRow
                  label={tr('settings.applyViewSettings')}
                  description="`Global` uses one set of view preferences (sort order, grouping, the Tasks view, kanban columns, …) everywhere. `Per vault` lets each vault keep its own, saved in its `.zennotes/`."
                  value={viewSettingsScope}
                  settingId="view-settings-scope"
                  options={[
                    { value: "global", label: tr('settings.global2') },
                    { value: "vault", label: tr('settings.perVault') },
                  ]}
                  onChange={(next) =>
                    setViewSettingsScope(next as "global" | "vault")
                  }
                /></PreferenceRow>
              </Section>
            </div>
          ),
        },
        {
          id: "periodic",
          title: tr('settings.periodicNotes'),
          description:
            tr('settings.dailyWeeklyAndMonthlyNoteWorkflowsPlus'),
          searchIds: [
            "enable-daily-notes",
            "daily-notes-directory",
            "daily-note-title-pattern",
            "daily-note-locale",
            "daily-note-pattern-support",
            "daily-note-pattern-reset",
            "open-todays-daily-note",
            "daily-notes-template",
            "daily-notes-tasks-due-on-date",
            "daily-notes-rollover",
            "enable-weekly-notes",
            "weekly-notes-directory",
            "weekly-note-title-pattern",
            "weekly-note-locale",
            "weekly-note-pattern-support",
            "weekly-note-pattern-reset",
            "weekly-notes-template",
            "open-this-week-note",
            "enable-monthly-notes",
            "monthly-notes-directory",
            "monthly-note-title-pattern",
            "monthly-note-locale",
            "monthly-note-pattern-support",
            "monthly-note-pattern-reset",
            "monthly-notes-template",
            "open-this-month-note",
            "auto-calendar-panel",
            "calendar-week-start",
            "calendar-week-numbers",
          ],
          content: (
            <div className="space-y-6">
              <Section
                title={tr('settings.dailyNotes')}
                description={tr('settings.createOneNotePerDayWithA')}
              >
                <ToggleRow
                  label={tr('settings.enableDailyNotes')}
                  description={tr('settings.addsADedicatedDailyNotesWorkflowWithout')}
                  value={vaultSettings.dailyNotes.enabled}
                  settingId="enable-daily-notes"
                  onChange={(enabled) =>
                    void persistVaultSettings({
                      ...vaultSettings,
                      dailyNotes: {
                        ...vaultSettings.dailyNotes,
                        enabled,
                      },
                    })
                  }
                />
                {vaultSettings.dailyNotes.enabled && (
                  <>
                    <TextInputRow
                      label={tr('settings.dailyNotesDirectoryPattern')}
                      description={tr('settings.storedInsideYourPrimaryNotesAreaThe')}
                      value={vaultSettings.dailyNotes.directory}
                      placeholder={DEFAULT_DAILY_NOTES_DIRECTORY}
                      settingId="daily-notes-directory"
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          dailyNotes: {
                            ...vaultSettings.dailyNotes,
                            directory: normalizeDailyNotesDirectory(next),
                          },
                        })
                      }
                    />
                    <TextInputRow
                      label={tr('settings.dailyNoteNamingPattern')}
                      description={tr('settings.usedAsTheDailyNoteTitleAnd')}
                      value={
                        vaultSettings.dailyNotes.titlePattern ??
                        DEFAULT_DAILY_NOTE_TITLE_PATTERN
                      }
                      placeholder={DEFAULT_DAILY_NOTE_TITLE_PATTERN}
                      settingId="daily-note-title-pattern"
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          dailyNotes: {
                            ...vaultSettings.dailyNotes,
                            titlePattern: normalizeDailyNoteTitlePattern(next),
                          },
                        })
                      }
                    />
                    <TextInputRow
                      label={tr('settings.dailyNoteLocale')}
                      description={tr('settings.usedForLocalizedMonthAndWeekdayNames3')}
                      value={
                        vaultSettings.dailyNotes.locale ??
                        DEFAULT_DAILY_NOTE_LOCALE
                      }
                      placeholder={DEFAULT_DAILY_NOTE_LOCALE}
                      settingId="daily-note-locale"
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          dailyNotes: {
                            ...vaultSettings.dailyNotes,
                            locale: normalizeDailyNoteLocale(next),
                          },
                        })
                      }
                    />
                    <DateNotePatternResetRow
                      kind="daily"
                      settingId="daily-note-pattern-reset"
                      isDefault={
                        vaultSettings.dailyNotes.directory ===
                          DEFAULT_DAILY_NOTES_DIRECTORY &&
                        (vaultSettings.dailyNotes.titlePattern ??
                          DEFAULT_DAILY_NOTE_TITLE_PATTERN) ===
                          DEFAULT_DAILY_NOTE_TITLE_PATTERN &&
                        (vaultSettings.dailyNotes.locale ??
                          DEFAULT_DAILY_NOTE_LOCALE) ===
                          DEFAULT_DAILY_NOTE_LOCALE
                      }
                      onReset={() =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          dailyNotes: {
                            ...vaultSettings.dailyNotes,
                            directory: DEFAULT_DAILY_NOTES_DIRECTORY,
                            titlePattern: DEFAULT_DAILY_NOTE_TITLE_PATTERN,
                            locale: DEFAULT_DAILY_NOTE_LOCALE,
                          },
                        })
                      }
                    />
                    <DateNotePatternSupportRow
                      kind="daily"
                      settingId="daily-note-pattern-support"
                    />
                    <TemplateSelectRow
                      label={tr('settings.dailyNoteTemplate')}
                      description={tr('settings.appliedWhenADailyNoteIsCreated')}
                      value={vaultSettings.dailyNotes.templateId}
                      templates={allTemplates}
                      settingId="daily-notes-template"
                      onChange={(templateId) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          dailyNotes: {
                            ...vaultSettings.dailyNotes,
                            templateId,
                          },
                        })
                      }
                    />
                    <ToggleRow
                      label={tr('settings.tasksAreDueOnTheNoteS')}
                      description={tr('settings.aTaskWrittenInsideADailyNote')}
                      value={
                        vaultSettings.dailyNotes.tasksDueOnNoteDate !== false
                      }
                      settingId="daily-notes-tasks-due-on-date"
                      onChange={(on) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          dailyNotes: {
                            ...vaultSettings.dailyNotes,
                            tasksDueOnNoteDate: on,
                          },
                        })
                      }
                    />
                    <ToggleRow
                      label={tr('settings.rollOverUnfinishedTasksToToday')}
                      description={tr('settings.whenTodaySDailyNoteOpensMove2')}
                      value={
                        vaultSettings.dailyNotes.rolloverUnfinishedTasks ===
                        true
                      }
                      settingId="daily-notes-rollover"
                      onChange={(on) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          dailyNotes: {
                            ...vaultSettings.dailyNotes,
                            rolloverUnfinishedTasks: on,
                          },
                        })
                      }
                    />
                    <div
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4"
                      {...settingsSearchTargetProps("open-todays-daily-note")}
                    >
                      <div className="min-w-0 flex-1 basis-56">
                        <div className="text-sm font-medium text-ink-900">
                          {tr('settings.openTodaySDailyNote')}
                        </div>
                        <div className="mt-1 text-xs leading-5 text-ink-500">
                          {tr('settings.opensTodaySNoteIfItExists2')}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!vaultSettings.dailyNotes.enabled}
                        onClick={() => void openTodayDailyNote()}
                        className={[
                          "shrink-0 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors",
                          vaultSettings.dailyNotes.enabled
                            ? "border-paper-300/70 bg-paper-100/80 text-ink-800 hover:bg-paper-200"
                            : "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400",
                        ].join(" ")}
                      >
                        {tr('settings.openToday')}
                      </button>
                    </div>
                  </>
                )}
              </Section>

              <Section
                title={tr('settings.weeklyNotes')}
                description={tr('settings.createOneNotePerISOWeekWith')}
              >
                <ToggleRow
                  label={tr('settings.enableWeeklyNotes')}
                  description={tr('settings.addsADedicatedWeeklyNotesWorkflowAlongside')}
                  value={vaultSettings.weeklyNotes.enabled}
                  settingId="enable-weekly-notes"
                  onChange={(enabled) =>
                    void persistVaultSettings({
                      ...vaultSettings,
                      weeklyNotes: {
                        ...vaultSettings.weeklyNotes,
                        enabled,
                      },
                    })
                  }
                />
                {vaultSettings.weeklyNotes.enabled && (
                  <>
                    <TextInputRow
                      label={tr('settings.weeklyNotesDirectoryPattern')}
                      description={tr('settings.storedInsideYourPrimaryNotesAreaThe')}
                      value={vaultSettings.weeklyNotes.directory}
                      placeholder={DEFAULT_WEEKLY_NOTES_DIRECTORY}
                      settingId="weekly-notes-directory"
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          weeklyNotes: {
                            ...vaultSettings.weeklyNotes,
                            directory: normalizeWeeklyNotesDirectory(next),
                          },
                        })
                      }
                    />
                    <TextInputRow
                      label={tr('settings.weeklyNoteNamingPattern')}
                      description={tr('settings.usedAsTheWeeklyNoteTitleAnd')}
                      value={
                        vaultSettings.weeklyNotes.titlePattern ??
                        DEFAULT_WEEKLY_NOTE_TITLE_PATTERN
                      }
                      placeholder={DEFAULT_WEEKLY_NOTE_TITLE_PATTERN}
                      settingId="weekly-note-title-pattern"
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          weeklyNotes: {
                            ...vaultSettings.weeklyNotes,
                            titlePattern: normalizeWeeklyNoteTitlePattern(next),
                          },
                        })
                      }
                    />
                    <TextInputRow
                      label={tr('settings.weeklyNoteLocale')}
                      description={tr('settings.usedForLocalizedMonthAndWeekdayNames3')}
                      value={
                        vaultSettings.weeklyNotes.locale ??
                        DEFAULT_WEEKLY_NOTE_LOCALE
                      }
                      placeholder={DEFAULT_WEEKLY_NOTE_LOCALE}
                      settingId="weekly-note-locale"
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          weeklyNotes: {
                            ...vaultSettings.weeklyNotes,
                            locale: normalizeWeeklyNoteLocale(next),
                          },
                        })
                      }
                    />
                    <DateNotePatternResetRow
                      kind="weekly"
                      settingId="weekly-note-pattern-reset"
                      isDefault={
                        vaultSettings.weeklyNotes.directory ===
                          DEFAULT_WEEKLY_NOTES_DIRECTORY &&
                        (vaultSettings.weeklyNotes.titlePattern ??
                          DEFAULT_WEEKLY_NOTE_TITLE_PATTERN) ===
                          DEFAULT_WEEKLY_NOTE_TITLE_PATTERN &&
                        (vaultSettings.weeklyNotes.locale ??
                          DEFAULT_WEEKLY_NOTE_LOCALE) ===
                          DEFAULT_WEEKLY_NOTE_LOCALE
                      }
                      onReset={() =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          weeklyNotes: {
                            ...vaultSettings.weeklyNotes,
                            directory: DEFAULT_WEEKLY_NOTES_DIRECTORY,
                            titlePattern: DEFAULT_WEEKLY_NOTE_TITLE_PATTERN,
                            locale: DEFAULT_WEEKLY_NOTE_LOCALE,
                          },
                        })
                      }
                    />
                    <DateNotePatternSupportRow
                      kind="weekly"
                      settingId="weekly-note-pattern-support"
                    />
                    <TemplateSelectRow
                      label={tr('settings.weeklyNoteTemplate')}
                      description={tr('settings.appliedWhenAWeeklyNoteIsCreated')}
                      value={vaultSettings.weeklyNotes.templateId}
                      templates={allTemplates}
                      settingId="weekly-notes-template"
                      onChange={(templateId) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          weeklyNotes: {
                            ...vaultSettings.weeklyNotes,
                            templateId,
                          },
                        })
                      }
                    />
                    <div
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4"
                      {...settingsSearchTargetProps("open-this-week-note")}
                    >
                      <div className="min-w-0 flex-1 basis-56">
                        <div className="text-sm font-medium text-ink-900">
                          {tr('settings.openThisWeekSNote')}
                        </div>
                        <div className="mt-1 text-xs leading-5 text-ink-500">
                          {tr('settings.opensThisWeekSNoteIfIt2')}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!vaultSettings.weeklyNotes.enabled}
                        onClick={() => void openThisWeekWeeklyNote()}
                        className={[
                          "shrink-0 rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors",
                          vaultSettings.weeklyNotes.enabled
                            ? "border-paper-300/70 bg-paper-100/80 text-ink-800 hover:bg-paper-200"
                            : "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400",
                        ].join(" ")}
                      >
                        {tr('settings.openThisWeek')}
                      </button>
                    </div>
                  </>
                )}
                {(vaultSettings.dailyNotes.enabled ||
                  vaultSettings.weeklyNotes.enabled) && (
                  <>
                    <PreferenceRow settingId="auto-calendar-panel"><ToggleRow
                      label={tr('settings.showCalendarInDailyWeeklyNotes')}
                      description={tr('settings.autoOpenACalendarPanelOnThe')}
                      value={autoCalendarPanel}
                      settingId="auto-calendar-panel"
                      onChange={setAutoCalendarPanel}
                    /></PreferenceRow>
                    <PreferenceRow settingId="calendar-week-start"><SegmentedRow
                      label={tr('settings.calendarStartsWeekOn')}
                      description={tr('settings.whichWeekdayTheCalendarGridBeginsWith')}
                      value={calendarWeekStart}
                      settingId="calendar-week-start"
                      options={[
                        { value: "monday", label: tr('settings.monday') },
                        { value: "sunday", label: tr('settings.sunday') },
                        { value: "locale", label: tr('settings.locale') },
                      ]}
                      onChange={setCalendarWeekStart}
                    /></PreferenceRow>
                    <PreferenceRow settingId="calendar-week-numbers"><ToggleRow
                      label={tr('settings.showWeekNumbers')}
                      description={tr('settings.displayTheISOWeekNumberColumnIn')}
                      value={calendarShowWeekNumbers}
                      settingId="calendar-week-numbers"
                      onChange={setCalendarShowWeekNumbers}
                    /></PreferenceRow>
                  </>
                )}
              </Section>
              <Section
                title={tr('settings.monthlyNotes')}
                description={tr('settings.createOneNotePerCalendarMonthWith')}
              >
                <ToggleRow
                  label={tr('settings.enableMonthlyNotes')}
                  description={tr('settings.addsADedicatedMonthlyNotesWorkflowAlongside')}
                  value={vaultSettings.monthlyNotes.enabled}
                  settingId="enable-monthly-notes"
                  onChange={(enabled) =>
                    void persistVaultSettings({
                      ...vaultSettings,
                      monthlyNotes: {
                        ...vaultSettings.monthlyNotes,
                        enabled,
                      },
                    })
                  }
                />
                {vaultSettings.monthlyNotes.enabled && (
                  <>
                    <TextInputRow
                      label={tr('settings.monthlyNotesDirectoryPattern')}
                      description={tr('settings.storedInsideYourPrimaryNotesAreaThe')}
                      value={vaultSettings.monthlyNotes.directory}
                      placeholder={DEFAULT_MONTHLY_NOTES_DIRECTORY}
                      settingId="monthly-notes-directory"
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          monthlyNotes: {
                            ...vaultSettings.monthlyNotes,
                            directory: normalizeMonthlyNotesDirectory(next),
                          },
                        })
                      }
                    />
                    <TextInputRow
                      label={tr('settings.monthlyNoteNamingPattern')}
                      description={tr('settings.usedAsTheMonthlyNoteTitleAnd')}
                      value={
                        vaultSettings.monthlyNotes.titlePattern ??
                        DEFAULT_MONTHLY_NOTE_TITLE_PATTERN
                      }
                      placeholder={DEFAULT_MONTHLY_NOTE_TITLE_PATTERN}
                      settingId="monthly-note-title-pattern"
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          monthlyNotes: {
                            ...vaultSettings.monthlyNotes,
                            titlePattern:
                              normalizeMonthlyNoteTitlePattern(next),
                          },
                        })
                      }
                    />
                    <TextInputRow
                      label={tr('settings.monthlyNoteLocale')}
                      description={tr('settings.usedForLocalizedMonthNamesUseSystem')}
                      value={
                        vaultSettings.monthlyNotes.locale ??
                        DEFAULT_MONTHLY_NOTE_LOCALE
                      }
                      placeholder={DEFAULT_MONTHLY_NOTE_LOCALE}
                      settingId="monthly-note-locale"
                      commitOnBlur
                      onChange={(next) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          monthlyNotes: {
                            ...vaultSettings.monthlyNotes,
                            locale: normalizeMonthlyNoteLocale(next),
                          },
                        })
                      }
                    />
                    <DateNotePatternResetRow
                      kind="monthly"
                      settingId="monthly-note-pattern-reset"
                      isDefault={
                        vaultSettings.monthlyNotes.directory ===
                          DEFAULT_MONTHLY_NOTES_DIRECTORY &&
                        (vaultSettings.monthlyNotes.titlePattern ??
                          DEFAULT_MONTHLY_NOTE_TITLE_PATTERN) ===
                          DEFAULT_MONTHLY_NOTE_TITLE_PATTERN &&
                        (vaultSettings.monthlyNotes.locale ??
                          DEFAULT_MONTHLY_NOTE_LOCALE) ===
                          DEFAULT_MONTHLY_NOTE_LOCALE
                      }
                      onReset={() =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          monthlyNotes: {
                            ...vaultSettings.monthlyNotes,
                            directory: DEFAULT_MONTHLY_NOTES_DIRECTORY,
                            titlePattern: DEFAULT_MONTHLY_NOTE_TITLE_PATTERN,
                            locale: DEFAULT_MONTHLY_NOTE_LOCALE,
                          },
                        })
                      }
                    />
                    <DateNotePatternSupportRow
                      kind="monthly"
                      settingId="monthly-note-pattern-support"
                    />
                    <TemplateSelectRow
                      label={tr('settings.monthlyNoteTemplate')}
                      description={tr('settings.appliedWhenAMonthlyNoteIsCreated')}
                      value={vaultSettings.monthlyNotes.templateId}
                      templates={allTemplates}
                      settingId="monthly-notes-template"
                      onChange={(templateId) =>
                        void persistVaultSettings({
                          ...vaultSettings,
                          monthlyNotes: {
                            ...vaultSettings.monthlyNotes,
                            templateId,
                          },
                        })
                      }
                    />
                    <div
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4"
                      {...settingsSearchTargetProps("open-this-month-note")}
                    >
                      <div className="min-w-0 flex-1 basis-56">
                        <div className="text-sm font-medium text-ink-900">
                          {tr('settings.openThisMonthSNote')}
                        </div>
                        <div className="mt-1 text-xs leading-5 text-ink-500">
                          {tr('settings.opensThisMonthSNoteIfIt2')}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void openThisMonthMonthlyNote()}
                        className="shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                      >
                        {tr('settings.openThisMonth')}
                      </button>
                    </div>
                  </>
                )}
              </Section>
            </div>
          ),
        },
        {
          id: "folders",
          title: tr('settings.folders'),
          description:
            tr('settings.renameTheBuiltInFoldersAndThe'),
          searchIds: [
            "inbox-label",
            "quick-notes-label",
            "archive-label",
            "trash-label",
            "tasks-label",
            "inbox-path",
            "quick-path",
            "archive-path",
            "trash-path",
          ],
          content: (
            <div className="space-y-6">
              <Section
                title={tr('settings.systemFolders')}
                description={tr('settings.customizeHowTheBuiltInFoldersAnd')}
              >
                <TextInputRow
                  label={tr('settings.inboxLabel')}
                  description={tr('settings.shownInTheSidebarBreadcrumbsCommandsAnd')}
                  value={systemFolderLabels.inbox ?? ""}
                  placeholder={DEFAULT_SYSTEM_FOLDER_LABELS.inbox}
                  settingId="inbox-label"
                  onChange={(next) => setSystemFolderLabel("inbox", next)}
                />
                <TextInputRow
                  label={tr('settings.quickNotesLabel')}
                  description={tr('settings.displayNameForTheQuickCaptureArea')}
                  value={systemFolderLabels.quick ?? ""}
                  placeholder={DEFAULT_SYSTEM_FOLDER_LABELS.quick}
                  settingId="quick-notes-label"
                  onChange={(next) => setSystemFolderLabel("quick", next)}
                />
                <TextInputRow
                  label={tr('settings.archiveLabel')}
                  description={tr('settings.displayNameForColdStorageNotes')}
                  value={systemFolderLabels.archive ?? ""}
                  placeholder={DEFAULT_SYSTEM_FOLDER_LABELS.archive}
                  settingId="archive-label"
                  onChange={(next) => setSystemFolderLabel("archive", next)}
                />
                <TextInputRow
                  label={tr('settings.trashLabel')}
                  description={tr('settings.displayNameForDeletedNoteRecovery')}
                  value={systemFolderLabels.trash ?? ""}
                  placeholder={DEFAULT_SYSTEM_FOLDER_LABELS.trash}
                  settingId="trash-label"
                  onChange={(next) => setSystemFolderLabel("trash", next)}
                />
                <TextInputRow
                  label={tr('settings.tasksLabel')}
                  description={tr('settings.displayNameForTheVaultWideTasks2')}
                  value={systemFolderLabels.tasks ?? ""}
                  placeholder={DEFAULT_SYSTEM_FOLDER_LABELS.tasks}
                  settingId="tasks-label"
                  onChange={(next) => setSystemFolderLabel("tasks", next)}
                />
                <InlineNote>
                  {tr('settings.currentLabels')}{" "}
                  {getSystemFolderLabel("quick", systemFolderLabels)},{" "}
                  {getSystemFolderLabel("inbox", systemFolderLabels)},{" "}
                  {getSystemFolderLabel("archive", systemFolderLabels)},{" "}
                  {getSystemFolderLabel("trash", systemFolderLabels)}{tr('settings.and')}{" "}
                  {getSystemFolderLabel("tasks", systemFolderLabels)}.
                </InlineNote>
              </Section>
              <Section
                title={tr('settings.folderPaths')}
                description={tr('settings.pointEachSystemFolderAtADirectory')}
              >
                <div className="space-y-6">
                  {(
                    [
                      {
                        key: "inbox" as const,
                        label: tr('settings.inboxPath'),
                        desc: tr('settings.mainNotesArea'),
                      },
                      {
                        key: "quick" as const,
                        label: tr('settings.quickNotesPath'),
                        desc: tr('settings.quickCaptureFolder'),
                      },
                      {
                        key: "archive" as const,
                        label: tr('settings.archivePath'),
                        desc: tr('settings.coldStorageNotes'),
                      },
                      {
                        key: "trash" as const,
                        label: tr('settings.trashPath'),
                        desc: tr('settings.deletedNoteRecovery'),
                      },
                    ] as const
                  ).map(({ key, label, desc }) => (
                    <TextInputRow
                      key={key}
                      label={label}
                      description={desc}
                      value={vaultSettings.systemFolderPaths?.[key] ?? ""}
                      placeholder={DEFAULT_FOLDER_PATHS[key]}
                      settingId={`${key}-path`}
                      commitOnBlur
                      issue={folderPathIssues[key] ?? null}
                      onChange={(next) => {
                        const trimmed = (next ?? "").trim();
                        // Say why, rather than saving nothing and letting the
                        // field snap back to its old value. The normalizer on
                        // the way in drops what it does not like, which is
                        // right for a hand-edited file and silent for a person
                        // typing (#533).
                        const problem = describeSystemFolderPathIssue(
                          key,
                          trimmed,
                          vaultSettings.systemFolderPaths,
                        );
                        setFolderPathIssues((current) => ({
                          ...current,
                          [key]: problem,
                        }));
                        if (problem) return;
                        void persistVaultSettings({
                          ...vaultSettings,
                          systemFolderPaths: {
                            ...vaultSettings.systemFolderPaths,
                            [key]: trimmed || undefined,
                          },
                        });
                      }}
                    />
                  ))}
                  <InlineNote>
                    {tr('settings.resolvedPaths')}{" "}
                    {(["inbox", "quick", "archive", "trash"] as const)
                      .map((f) =>
                        resolveFolderPath(f, vaultSettings.systemFolderPaths),
                      )
                      .join(", ")}
                    .
                  </InlineNote>
                </div>
              </Section>
            </div>
          ),
        },
      ],
    },
    {
      id: "templates",
      title: tr('settings.templates'),
      description:
        tr('settings.builtInTemplatesPlusYourOwnCreate'),
      keywords: [
        "templates",
        "template",
        "adr",
        "rfc",
        "meeting",
        "daily",
        "weekly",
        "journal",
        "custom",
        "scaffold",
        "boilerplate",
      ],
      searchItems: [
        {
          id: "templates-list",
          title: tr('settings.templateLibrary'),
          description: tr('settings.browseBuiltInTemplatesAndManageYour'),
          keywords: ["templates", "library", "built-in", "custom"],
        },
        {
          id: "templates-new",
          title: tr('settings.createACustomTemplate'),
          description: tr('settings.authorANewTemplateStoredInZennotes'),
          keywords: ["template", "new", "create", "custom"],
          available: supportsCustomTemplates,
        },
      ],
      content: (
        <div className="space-y-6">
          <Section
            title={tr('settings.templates')}
            description={tr('settings.pickAnyOfTheseFromTheTemplate')}
            settingId="templates-list"
          >
            {supportsCustomTemplates ? (
              <div
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4"
                {...settingsSearchTargetProps("templates-new")}
              >
                <div className="min-w-0 flex-1 basis-56">
                  <div className="text-sm font-medium text-ink-900">
                    {tr('settings.createACustomTemplate')}
                  </div>
                  <div className="mt-1 text-xs leading-5 text-ink-500">
                    {tr('settings.storedAsAMarkdownFileInZennotes')}
                  </div>
                </div>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => setTemplateEditor({})}
                  className="shrink-0"
                >
                  {tr('settings.newTemplate')}
                </Button>
              </div>
            ) : (
              <InlineNote>
                {tr('settings.customTemplatesNeedZenNotesServer246')}{" "}
                {workspaceMode === "remote"
                  ? "reconnect this workspace"
                  : "reload"}
                {tr('settings.builtInTemplatesStillWorkHere')}
              </InlineNote>
            )}
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-paper-300/40 px-5 py-4">
              <div className="min-w-0 flex-1 basis-56">
                <div className="text-sm font-medium text-ink-900">
                  {hideBuiltinTemplates
                    ? tr('settings.builtInTemplatesAreHidden')
                    : tr('settings.builtInTemplates')}
                </div>
                <div className="mt-1 text-xs leading-5 text-ink-500">
                  {hideBuiltinTemplates
                    ? tr('settings.theShippedTemplatesAreHiddenFromThe')
                    : tr('settings.hideEveryShippedTemplateFromThePicker')}
                </div>
              </div>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void toggleBuiltinTemplates()}
                className="shrink-0"
              >
                {hideBuiltinTemplates
                  ? tr('settings.restoreBuiltInTemplates')
                  : tr('settings.removeBuiltInTemplates')}
              </Button>
            </div>
            {allTemplates.map((template) => (
              <div
                key={template.id}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-3"
              >
                <div className="min-w-0 flex-1 basis-56">
                  <div className="text-sm font-medium text-ink-900">
                    {template.name}
                  </div>
                  <div className="mt-0.5 truncate text-xs text-ink-500">
                    {template.category}
                    {template.description ? ` · ${template.description}` : ""}
                  </div>
                </div>
                <div className="flex max-w-full flex-wrap items-center gap-2">
                  {template.builtin && (
                    <span className="rounded-md bg-paper-200 px-2 py-1 text-xs uppercase tracking-wide text-ink-400">
                      {tr('settings.builtIn')}
                    </span>
                  )}
                  {!template.builtin && template.builtinId && (
                    <span className="rounded-md bg-paper-200 px-2 py-1 text-xs uppercase tracking-wide text-ink-400">
                      {tr('settings.customized')}
                    </span>
                  )}
                  {template.builtin ? (
                    supportsCustomTemplates && (
                      <button
                        type="button"
                        onClick={() => editBuiltinTemplate(template)}
                        className="rounded-lg border border-paper-300/70 bg-paper-100/80 px-3 py-1.5 text-xs font-medium text-ink-800 hover:bg-paper-200"
                      >
                        {tr('settings.edit')}
                      </button>
                    )
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => void openTemplateEditor(template)}
                        className="rounded-lg border border-paper-300/70 bg-paper-100/80 px-3 py-1.5 text-xs font-medium text-ink-800 hover:bg-paper-200"
                      >
                        {tr('settings.edit')}
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeTemplate(template)}
                        className="rounded-lg border border-red-500/30 bg-paper-100/80 px-3 py-1.5 text-xs font-medium text-[rgb(var(--z-red))] hover:bg-red-500/10"
                      >
                        {template.builtinId ? tr('settings.reset2') : "Delete"}
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </Section>
        </div>
      ),
    },
    {
      id: "mcp",
      title: "MCP",
      description:
        tr('settings.exposeYourVaultToClaudeCodeClaude'),
      keywords: [
        "mcp",
        "claude",
        "claude code",
        "claude desktop",
        "code tab",
        "codex",
        "anthropic",
        "openai",
        "integration",
        "agent",
        "model context protocol",
      ],
      searchItems: [
        {
          id: "mcp-server",
          title: "MCP server",
          description:
            tr('settings.zennotesBundlesALocalMCPServerThat'),
          keywords: ["mcp", "server", "runtime", "command"],
        },
        {
          id: "mcp-integrations",
          title: "MCP integrations",
          description: tr('settings.pickTheClientsYouWantConnectedTo'),
          keywords: [
            "mcp",
            "claude",
            "codex",
            "client",
            "install",
            "uninstall",
          ],
        },
        {
          id: "mcp-server-token",
          title: "MCP server token",
          description:
            tr('settings.letAssistantsUseTheAuthTokenOf'),
          keywords: [
            "token",
            "auth",
            "server",
            "remote",
            "credentials",
            "zn connect",
            "share",
            "assistant",
          ],
        },
        {
          id: "review-agent-edits",
          title: tr('settings.reviewAgentEdits'),
          description:
            tr('settings.keepWhatANoteSaidBeforeAn'),
          keywords: [
            "review",
            "agent",
            "assistant",
            "ai",
            "changes",
            "diff",
            "accept",
            "reject",
            "mcp",
          ],
        },
        {
          id: "mcp-instructions",
          title: "MCP instructions",
          description:
            tr('settings.editTheSystemPromptZenNotesShipsTo'),
          keywords: ["mcp", "prompt", "instructions", "system prompt"],
        },
      ],
      content: <McpSettings />,
    },
    {
      id: "cli",
      title: "CLI",
      description:
        tr('settings.installTheZnCommandLineToolFor'),
      keywords: [
        "cli",
        "command line",
        "terminal",
        "shell",
        "zn",
        "raycast",
        "launcher",
        "script",
        "automation",
        "pipe",
        "capture",
        "developer",
      ],
      searchItems: [
        {
          id: "zen-command-line-tool",
          title: "zn command-line tool",
          description:
            tr('settings.installTheZnShellCommandForTerminal'),
          keywords: [
            "cli",
            "command line",
            "terminal",
            "shell",
            "zn",
            "install",
            "path",
          ],
        },
        {
          id: "cli-updates",
          title: "zn updates",
          description:
            tr('settings.theInstalledZnVersionTheVersionThis'),
          keywords: ["cli", "zn", "update", "upgrade", "version", "release", "check"],
        },
        {
          id: "cli-auto-update",
          title: tr('settings.updateZnAutomatically'),
          description:
            tr('settings.zennotesInstallsNewZnReleasesItselfAfter'),
          keywords: ["cli", "zn", "update", "upgrade", "version", "release", "automatic"],
        },
        {
          id: "cli-quick-reference",
          title: "CLI quick reference",
          description: tr('settings.aHandfulOfTheMostUsefulZn'),
          keywords: ["cli", "help", "commands", "reference"],
        },
        {
          id: "raycast-extension",
          title: tr('settings.raycastExtension'),
          description:
            tr('settings.installTheZenNotesRaycastExtensionLocallyFrom'),
          keywords: ["raycast", "launcher", "extension", "install"],
        },
      ],
      content: <CliSettings />,
    },
    {
      id: "about",
      title: tr('settings.about'),
      description:
        tr('settings.appIdentityVersionUpdaterStatusAndCompany'),
      keywords: ["version", "company", "lumary", "about", "logo", "updates"],
      searchItems: [
        {
          id: "zen-notes-version",
          title: tr('settings.zennotesVersion'),
          description:
            tr('settings.appIdentityCurrentVersionAndTheDetails'),
          keywords: [
            "about",
            "version",
            "identity",
            "bug report",
            "electron",
            "os",
            "install",
            "copy details",
          ],
        },
        {
          id: "updates",
          title: tr('settings.updates'),
          description: tr('settings.checkGitHubReleasesForANewerZenNotes'),
          keywords: ["release", "download", "install", "updater"],
        },
        {
          id: "lumary-labs",
          title: "Lumary Labs",
          description: tr('settings.companyAndProductDetails'),
          keywords: ["company", "lumary", "logo"],
        },
        {
          id: "usage-count",
          title: tr('settings.countThisCopyAnonymously'),
          description:
            tr('settings.oncePerInstallAndPerUpdateTell'),
          keywords: [
            "privacy",
            "anonymous",
            "count",
            "usage",
            "telemetry",
            "analytics",
            "statistics",
          ],
          available: appInfo.runtime === "desktop",
        },
        {
          id: "config-file",
          title: tr('settings.configurationFile'),
          description:
            tr('settings.locateCopyOrOpenThePlainText'),
          keywords: [
            "config",
            "toml",
            "dotfiles",
            "sync",
            "stow",
            "chezmoi",
            "reveal",
            "settings file",
          ],
          available: appInfo.runtime === "desktop",
        },
      ],
      content: (
        <div className="space-y-6">
          <Section title="ZenNotes" settingId="zen-notes-version">
            <div className="px-5 py-5">
              <div className="min-w-0 text-sm leading-6 text-ink-600">
                <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center">
                  <span className="font-medium text-ink-900">ZenNotes</span>
                  <span className="text-xs text-ink-500">
                    v{appInfo.version}
                  </span>
                </div>
                <VersionDetails appInfo={appInfo} />
                <AppUpdatesCard homepage={appInfo.homepage} />
                <p className="mx-auto mt-2 max-w-[44rem] text-center">
                  {appInfo.description}{tr('settings.visit')}{" "}
                  <a
                    href="https://lumarylabs.com"
                    target="_blank"
                    rel="noreferrer"
                    className="text-ink-900 underline decoration-paper-400 underline-offset-2 hover:text-accent"
                  >
                    lumarylabs.com
                  </a>{" "}
                  {tr('settings.forCompanyAndProductDetails')}
                </p>
                <div
                  className="mt-4 flex flex-col items-center gap-1.5 border-t border-paper-300/55 pt-4 text-center"
                  {...settingsSearchTargetProps("lumary-labs")}
                >
                  <span className="text-xs font-medium uppercase tracking-[0.16em] text-ink-500">
                    {tr('settings.builtBy')}
                  </span>
                  <a
                    href="https://lumarylabs.com"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center justify-center px-2 py-1 transition-transform hover:-translate-y-px hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/45"
                  >
                    <span
                      aria-label="Lumary Labs"
                      className="block h-12 w-[10.5rem] bg-ink-900"
                      style={{
                        WebkitMaskImage: `url(${companyLogo})`,
                        maskImage: `url(${companyLogo})`,
                        WebkitMaskRepeat: "no-repeat",
                        maskRepeat: "no-repeat",
                        WebkitMaskPosition: "center",
                        maskPosition: "center",
                        WebkitMaskSize: "contain",
                        maskSize: "contain",
                      }}
                    />
                  </a>
                </div>
              </div>
            </div>
          </Section>
          <Section title={t('settings.systemSection')}><div className="flex items-center justify-between p-4">
            <button onClick={()=>{setSettingsOpen(false); void openHelpView()}}>{t('common.help')}</button>
            {appInfo.runtime === 'web' && <SignOut/>}
          </div></Section>
          {appInfo.runtime === "desktop" && <UsageCountSetting />}
          {appInfo.runtime === "desktop" && <ConfigFileSection />}
        </div>
      ),
    },
  ];

  const availableCategories = categories.filter(category=>!globalEdit||!["vault","channels","storage","quota"].includes(category.id)).filter((category) =>
    ["channels","quota","storage"].includes(category.id) ? !!connected && appInfo.runtime === "web" : appInfo.runtime !== "web" || (category.id !== "mcp" && category.id !== "cli")
  );
  const query = navQuery.trim().toLowerCase();
  const searchResults = getSettingsSearchResults(
    inNavigationOrder(availableCategories, SETTINGS_NAVIGATION_ORDER),
    query,
  );
  const visibleSearchResult =
    searchResults.find((result) => result.id === activeSearchResultId) ??
    searchResults.find((result) => result.category.id === activeCategory) ??
    searchResults[0] ??
    null;
  const visibleCategory = visibleSearchResult?.category ?? null;

  // What a click on a search result does, shared with the keyboard. (#108)
  const openSearchResult = (result: (typeof searchResults)[number]): void => {
    setActiveCategory(result.category.id);
    setActiveSearchResultId(result.id);
    if (result.type === "setting") {
      // If the target lives on a sub-tab, open that sub-tab first
      // so the element is mounted before we scroll to it.
      const subTabId = result.category.subTabs?.find(
        (tab) => tab.searchIds?.includes(result.targetId),
      )?.id;
      if (subTabId) {
        setActiveSubTabByCategory((prev) => ({
          ...prev,
          [result.category.id]: subTabId,
        }));
      }
      jumpToSettingsSearchTarget(result.targetId);
    }
  };
  const onSearchFieldKeyDown = (
    e: React.KeyboardEvent<HTMLInputElement>,
  ): void => {
    if (isImeComposing(e)) return;
    const action = settingsSearchFieldAction(e);
    if (!action) return;
    const current = searchResults.findIndex(
      (result) => result.id === visibleSearchResult?.id,
    );
    const target = searchResults[settingsSearchStep(action, current, searchResults.length)];
    if (!target) return;
    e.preventDefault();
    openSearchResult(target);
  };

  // When the visible search result is a setting that lives on a sub-tab, open
  // that sub-tab so the matched control is actually shown — not only when the
  // result is clicked, but also when search auto-selects it. Mirrors the
  // on-click search jump and keeps every setting reachable via search.
  const visibleSettingResultId =
    visibleSearchResult?.type === "setting" ? visibleSearchResult.id : null;
  useEffect(() => {
    if (visibleSearchResult?.type !== "setting" || !visibleCategory?.subTabs)
      return;
    const subTabId = visibleCategory.subTabs.find((tab) =>
      tab.searchIds?.includes(visibleSearchResult.targetId),
    )?.id;
    if (!subTabId) return;
    const categoryId = visibleCategory.id;
    setActiveSubTabByCategory((prev) =>
      prev[categoryId] === subTabId
        ? prev
        : { ...prev, [categoryId]: subTabId },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibleSettingResultId]);

  // Walking the results from the search field can pick a row the list has
  // scrolled away from; keep the picked row on screen.
  const selectedResultRef = useRef<HTMLButtonElement>(null);
  const selectedResultId = visibleSearchResult?.id ?? null;
  useEffect(() => {
    selectedResultRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [selectedResultId]);

  // Header summary follows the active sub-tab so it describes what's actually on
  // screen, instead of always showing the category's first-sub-tab blurb.
  const activeSubTabForHeader = visibleCategory?.subTabs?.find(
    (tab) =>
      tab.id ===
      (activeSubTabByCategory[visibleCategory.id] ??
        visibleCategory.subTabs?.[0]?.id),
  );
  const headerDescription =
    activeSubTabForHeader?.description ??
    visibleCategory?.description ??
    tr('settings.searchTheNavigationOnTheLeftTo');

  return (
    <>
      <div
        className="fixed inset-0 z-modal flex h-[100dvh] items-center justify-center bg-black/45 p-4 backdrop-blur-md"
        onClick={() => closeSettings()}
      >
        <PreferenceScope.Provider value={scope}>
        <div
          ref={ref}
          role="dialog"
          aria-modal="true"
          aria-label={tr('settings.settings')}
          // Tells Settings apart from the dialogs that can open over it: the
          // close shortcut closes Settings only when nothing sits on top.
          data-settings-dialog=""
          tabIndex={-1}
          // The page another surface asked for (Review on the status bar).
          // The phone shells page this dialog list-first and read it to open
          // on that page instead of making the person find it again.
          data-settings-target={
            typeof initialSettingsTarget === "string"
              ? initialSettingsTarget
              : initialSettingsTarget?.category ?? undefined
          }
          className="grid h-[min(92vh,980px)] max-h-[calc(100dvh-2rem)] w-[min(1120px,96vw)] max-w-full grid-cols-[252px_minmax(0,1fr)] grid-rows-[minmax(0,1fr)] overflow-hidden rounded-3xl border border-paper-300/70 bg-paper-100 shadow-float outline-none"
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            trapDialogTab(e, ref.current);
            // Handled here, not on the window: the shortcut recorders capture
            // keys at the window and must win while they are recording.
            const target = e.target as HTMLElement;
            const typing =
              target.isContentEditable ||
              /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName);
            if (
              !isSettingsFindKey(e, { vimMode, mac: isMacPlatform(), typing })
            )
              return;
            e.preventDefault();
            e.stopPropagation();
            navSearchRef.current?.focus();
            navSearchRef.current?.select();
          }}
        >
          <aside className="flex min-h-0 flex-col border-r border-paper-300/60 bg-[linear-gradient(180deg,rgba(255,255,255,0.04),rgba(255,255,255,0.01))]">
            {workspaceScope==='project' && <select aria-label={t('settings.scope')} className="mx-4 mt-3 rounded-lg border border-paper-300 bg-paper-50 px-2 py-1.5 text-sm" value={scope} onChange={event=>setScope(event.target.value as Scope)}>
              <option value="project">{t('settings.project')}</option><option value="global">{t('settings.global')}</option>
            </select>}
            <div className="border-b border-paper-300/55 px-4 py-4">
              <div className="text-xs font-medium uppercase tracking-[0.22em] text-ink-500">
                {tr('settings.settings')}
              </div>
              <div className="mt-3">
                <label className="relative block">
                  <input
                    ref={navSearchRef}
                    value={navQuery}
                    onChange={(e) => setNavQuery(e.target.value)}
                    onKeyDown={onSearchFieldKeyDown}
                    placeholder={tr('settings.searchSettings')}
                    className="w-full rounded-xl border border-paper-300/70 bg-paper-50/75 px-3 py-2.5 pl-9 text-sm text-ink-900 outline-none placeholder:text-ink-400 focus:border-accent/45"
                  />
                  <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-ink-400">
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <circle cx="11" cy="11" r="7" />
                      <path d="m20 20-3.5-3.5" />
                    </svg>
                  </span>
                </label>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
              {query === "" ? (
                <div className="space-y-5">
                  {SETTINGS_SECTIONS.map((section) => (
                    <div key={section.id}>
                      <div className="px-3 pb-1 text-2xs font-medium uppercase tracking-[0.18em] text-ink-400">
                        {section.title}
                      </div>
                      <div className="space-y-0.5">
                        {section.categoryIds.map((id) => {
                          const cat = availableCategories.find((c) => c.id === id);
                          if (!cat) return null;
                          const selected = activeCategory === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => {
                                setActiveCategory(id);
                                setActiveSearchResultId(`${id}:category`);
                              }}
                              className={[
                                "flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-sm transition-colors",
                                selected
                                  ? "bg-paper-200/85 text-ink-900 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]"
                                  : "text-ink-600 hover:bg-paper-200/45 hover:text-ink-900",
                              ].join(" ")}
                            >
                              <span
                                className={
                                  selected ? "text-accent" : "text-ink-400"
                                }
                              >
                                {SETTINGS_CATEGORY_ICONS[id]}
                              </span>
                              <span className="truncate font-medium">
                                {cat.title}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <nav className="space-y-1">
                  {searchResults.map((result) => {
                    const selected = visibleSearchResult?.id === result.id;
                    return (
                      <button
                        key={result.id}
                        ref={selected ? selectedResultRef : undefined}
                        type="button"
                        // The phone shells hide whole sections (MCP, CLI,
                        // and Keymap on a phone); this lets them hide the
                        // search results that would open one.
                        data-settings-result-category={result.category.id}
                        onClick={() => openSearchResult(result)}
                        className={[
                          "w-full rounded-xl px-3 py-2.5 text-left transition-colors",
                          selected
                            ? "bg-paper-200/85 text-ink-900 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]"
                            : "text-ink-600 hover:bg-paper-200/45 hover:text-ink-900",
                        ].join(" ")}
                      >
                        <div className="flex min-w-0 items-center justify-between gap-2">
                          <div className="truncate text-sm font-medium">
                            {result.title}
                          </div>
                          {result.type === "setting" && (
                            <span className="shrink-0 rounded-full border border-paper-300/60 bg-paper-100/70 px-2 py-0.5 text-2xs font-medium text-ink-500">
                              {result.category.title}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 line-clamp-2 text-xs leading-5 text-ink-500">
                          {result.description}
                        </div>
                      </button>
                    );
                  })}
                  {searchResults.length === 0 && (
                    <div className="rounded-xl border border-dashed border-paper-300/70 px-3 py-4 text-sm text-ink-500">
                      {tr('settings.noSettingsMatchYourSearch')}
                    </div>
                  )}
                </nav>
              )}
            </div>

            <div className="border-t border-paper-300/55 px-4 py-3 text-xs leading-5 text-ink-500">
              {tr('settings.settingsSaveAutomaticallyOnThisDevice')}
            </div>
          </aside>

          <div className="flex min-h-0 min-w-0 flex-col">
            <div className="flex items-start justify-between gap-4 border-b border-paper-300/60 px-7 py-5">
              <div>
                <div className="text-xs font-medium uppercase tracking-[0.22em] text-ink-500">
                  {visibleCategory ? visibleCategory.title : tr('settings.settings')}
                </div>
                <h2 className="mt-1 font-serif text-3xl font-semibold leading-tight text-ink-900">
                  {visibleCategory?.title ?? tr('settings.settings')}
                </h2>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-ink-500">
                  {headerDescription}
                </p>
              </div>
              <Button
                variant="secondary"
                size="md"
                onClick={() => closeSettings()}
                className="shrink-0"
              >
                {tr('settings.done')}
              </Button>
            </div>

            <div data-settings-body className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-7 pt-6 pb-8">
              {visibleCategory ? (
                visibleCategory.subTabs ? (
                  <CategorySubTabs
                    tabs={visibleCategory.subTabs}
                    activeId={
                      activeSubTabByCategory[visibleCategory.id] ??
                      visibleCategory.subTabs[0].id
                    }
                    onSelect={(tabId) =>
                      setActiveSubTabByCategory((prev) => ({
                        ...prev,
                        [visibleCategory.id]: tabId,
                      }))
                    }
                  />
                ) : (
                  visibleCategory.content
                )
              ) : (
                <div className="flex h-full min-h-[280px] items-center justify-center rounded-3xl border border-dashed border-paper-300/70 bg-paper-50/35 px-6 text-center text-sm leading-6 text-ink-500">
                  {tr('settings.tryABroaderSearchTermOrClear')}
                </div>
              )}
            </div>
          </div>
        </div>
        </PreferenceScope.Provider>
      </div>
      {editingRemoteProfile && (
        <RemoteWorkspaceProfileModal
          options={{
            title:
              editingRemoteProfile.mode === "edit"
                ? tr('settings.editRemoteWorkspace')
                : tr('settings.newRemoteWorkspace'),
            description:
              editingRemoteProfile.mode === "edit"
                ? tr('settings.updateThisSavedServerAndVaultConnection')
                : tr('settings.saveAZenNotesServerSoYouCan'),
            initialValue: editingRemoteProfile.value,
            hasStoredCredential: editingRemoteProfile.hasStoredCredential,
            submitLabel:
              editingRemoteProfile.mode === "edit"
                ? tr('settings.saveChanges')
                : tr('settings.saveRemote'),
          }}
          onSubmit={submitRemoteProfile}
          onCancel={() => setEditingRemoteProfile(null)}
        />
      )}
      {templateEditor && (
        <TemplateEditorModal
          initialRaw={templateEditor.initialRaw}
          sourcePath={templateEditor.sourcePath}
          onClose={() => setTemplateEditor(null)}
        />
      )}
    </>
  );
}

function KeymapSettings({
  vimMode,
  overrides,
  onSetBinding,
  onResetAll,
}: {
  vimMode: boolean;
  overrides: KeymapOverrides;
  onSetBinding: (id: KeymapId, binding: string | null) => void;
  onResetAll: () => void;
}): JSX.Element {
  useLiveLocale()

  const [query, setQuery] = useState("");
  const [recording, setRecording] = useState<KeymapDefinition | null>(null);

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const capabilities = getZenBridge().getCapabilities();
    return getKeymapDefinitionsByGroup()
      .map((group) => {
        const items = group.items.filter((definition) => {
          if (!keymapAvailableOnHost(definition.id, capabilities)) return false;
          if (
            definition.vimOnly &&
            !vimMode &&
            definition.id !== "global.searchNotesNonVim"
          ) {
            // Keep Vim-only bindings visible so users can prep their layout
            // before turning Vim mode back on, but still let the filter work.
          }
          if (!q) return true;
          const display =
            getKeymapDisplay(overrides, definition.id) || UNBOUND_LABEL;
          return (
            definition.title.toLowerCase().includes(q) ||
            definition.description.toLowerCase().includes(q) ||
            display.toLowerCase().includes(q)
          );
        });
        return items.length > 0 ? { ...group, items } : null;
      })
      .filter(
        (
          group,
        ): group is ReturnType<typeof getKeymapDefinitionsByGroup>[number] =>
          !!group,
      );
  }, [overrides, query, vimMode]);

  const hasOverrides = Object.keys(overrides).length > 0;

  return (
    <div className="flex h-full min-h-0 flex-col gap-4">
      <IgnoredKeysRow settingId="ignored-keys" />
      <div className="flex min-h-0 flex-1 flex-col rounded-3xl border border-paper-300/60 bg-paper-50/45 shadow-[0_14px_36px_rgba(15,23,42,0.04)]">
        <div className="sticky top-0 z-10 rounded-t-[22px] border-b border-paper-300/55 bg-paper-50/95 px-5 py-4 backdrop-blur">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-ink-900">
                {tr('settings.shortcutEditor')}
              </div>
              <div className="mt-1 text-xs leading-5 text-ink-500">
                {tr('settings.recordANewKeyOrSequenceFor')}
              </div>
            </div>
            <div className="flex max-w-full flex-wrap items-center gap-2">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={tr('settings.filterKeymaps')}
                className="w-72 max-w-full rounded-xl border border-paper-300/70 bg-paper-100/80 px-4 py-2.5 text-sm text-ink-900 outline-none placeholder:text-ink-400 focus:border-accent/45"
              />
              <button
                type="button"
                disabled={!hasOverrides}
                onClick={onResetAll}
                className={[
                  "rounded-xl border px-3.5 py-2 text-xs font-medium transition-colors",
                  hasOverrides
                    ? "border-paper-300/70 bg-paper-100/80 text-ink-800 hover:bg-paper-200"
                    : "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400",
                ].join(" ")}
              >
                {tr('settings.resetAll')}
              </button>
            </div>
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto divide-y divide-paper-300/45">
          {groups.map((group) => (
            <div key={group.group}>
              <div className="px-5 pt-4 text-xs font-medium uppercase tracking-[0.18em] text-ink-500">
                {group.label}
              </div>
              <div className="pb-4">
                {group.items.map((definition) => {
                  const current = getKeymapBinding(overrides, definition.id);
                  const custom = overrides[definition.id] !== undefined;
                  const unbound = isUnboundBinding(current);
                  const conflict = findKeymapConflict(
                    overrides,
                    definition.id,
                    current,
                  );
                  const inactive =
                    (definition.vimOnly && !vimMode) ||
                    (definition.nonVimOnly && vimMode);
                  // The binding and its buttons wrap under the title on a
                  // narrow pane instead of squeezing it to a word per line.
                  return (
                    <div
                      key={definition.id}
                      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4"
                    >
                      <div className="min-w-0 flex-1 basis-56">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="text-sm font-medium text-ink-900">
                            {definition.title}
                          </span>
                          {inactive && (
                            <span className="rounded-full border border-paper-300/70 bg-paper-100/85 px-2 py-0.5 text-2xs font-medium uppercase tracking-[0.14em] text-ink-500">
                              {definition.vimOnly ? tr('settings.vimOnly') : tr('settings.nonVimOnly')}
                            </span>
                          )}
                          {custom && (
                            <span className="rounded-full border border-accent/25 bg-accent/10 px-2 py-0.5 text-2xs font-medium uppercase tracking-[0.14em] text-accent">
                              {tr('settings.custom')}
                            </span>
                          )}
                          {conflict && (
                            <span
                              className="rounded-full border border-danger/35 bg-danger/10 px-2 py-0.5 text-2xs font-medium uppercase tracking-[0.14em] text-danger"
                              title={tr('settings.alsoBoundTo0TwoGlobalShortcuts', {0: conflict.title})}
                            >
                              {tr('settings.conflictsWith')} {conflict.title}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 text-xs leading-5 text-ink-500">
                          {definition.description}
                        </div>
                      </div>
                      <div className="flex max-w-full flex-wrap items-center gap-2">
                        <span
                          className={[
                            "rounded-xl border px-3 py-1.5 text-xs font-medium",
                            unbound
                              ? "border-dashed border-paper-300/70 bg-paper-100/45 text-ink-500"
                              : "border-paper-300/70 bg-paper-100/85 text-ink-900",
                          ].join(" ")}
                        >
                          {unbound
                            ? UNBOUND_LABEL
                            : formatKeymapBinding(current, definition.kind)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setRecording(definition)}
                          className="rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-1.5 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
                        >
                          {tr('settings.change')}
                        </button>
                        <button
                          type="button"
                          disabled={unbound}
                          onClick={() =>
                            onSetBinding(definition.id, UNBOUND_BINDING)
                          }
                          title={tr('settings.removeTheKeyEntirelyNothingTriggersThis')}
                          className={[
                            "rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors",
                            unbound
                              ? "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400"
                              : "border-paper-300/70 bg-paper-100/80 text-ink-700 hover:bg-paper-200",
                          ].join(" ")}
                        >
                          {tr('settings.unbind')}
                        </button>
                        <button
                          type="button"
                          disabled={!custom}
                          onClick={() => onSetBinding(definition.id, null)}
                          className={[
                            "rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors",
                            custom
                              ? "border-paper-300/70 bg-paper-100/80 text-ink-700 hover:bg-paper-200"
                              : "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400",
                          ].join(" ")}
                        >
                          {tr('settings.reset2')}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
          {groups.length === 0 && (
            <div className="px-5 py-10 text-center text-sm text-ink-500">
              {tr('settings.noKeymapsMatchYourFilter')}
            </div>
          )}
        </div>
      </div>

      {recording && (
        <KeymapRecorderModal
          definition={recording}
          overrides={overrides}
          currentBinding={getKeymapBinding(overrides, recording.id)}
          onClose={() => setRecording(null)}
          onSave={(binding) => {
            onSetBinding(
              recording.id,
              binding === getDefaultKeymapBinding(recording.id)
                ? null
                : binding,
            );
            setRecording(null);
          }}
          onUnbind={() => {
            onSetBinding(recording.id, UNBOUND_BINDING);
            setRecording(null);
          }}
        />
      )}
    </div>
  );
}

function IgnoredKeysRow({ settingId }: { settingId?: string }): JSX.Element {
  useLiveLocale()

  const ignoredKeys = useStore((s) => s.ignoredKeys);
  const addIgnoredKey = useStore((s) => s.addIgnoredKey);
  const removeIgnoredKey = useStore((s) => s.removeIgnoredKey);
  const [recording, setRecording] = useState(false);

  // Capture the next key. The window guard stands aside while this runs
  // (setIgnoredKeysRecorderActive), since a key already on the list would
  // otherwise never reach us; Escape cancels without recording anything.
  useEffect(() => {
    if (!recording) return;
    setIgnoredKeysRecorderActive(true);
    const onKey = (event: KeyboardEvent): void => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setRecording(false);
        return;
      }
      if (["Shift", "Control", "Alt", "Meta"].includes(event.key)) return;
      const token = ignoredKeyTokenFromEvent(event);
      if (!token) return;
      addIgnoredKey(token);
      setRecording(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      setIgnoredKeysRecorderActive(false);
    };
  }, [recording, addIgnoredKey]);

  return (
    <div
      className="rounded-3xl border border-paper-300/60 bg-paper-50/45 px-5 py-4 shadow-[0_14px_36px_rgba(15,23,42,0.04)]"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink-900">{tr('settings.ignoredKeys')}</div>
          <div className="mt-1 text-xs leading-5 text-ink-500">
            {tr('settings.keysTheAppNeverSeesRemappersWith')} <code>jk</code>, <code>dd</code>{tr('settings.leaderChordOrHintAlso')} <code>:ignorekey</code> {tr('settings.inTheEditorOr')}{" "}
            <code>ignored_keys</code> {tr('settings.under')} <code>[editor]</code> {tr('settings.inConfigToml')}
          </div>
        </div>
        <Button
          variant={recording ? "primary" : "secondary"}
          size="sm"
          data-ignored-keys-record
          onClick={() => setRecording((r) => !r)}
        >
          {recording ? tr('settings.pressTheKeyEscCancels') : tr('settings.recordAKey')}
        </Button>
      </div>
      {ignoredKeys.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5" data-ignored-keys>
          {ignoredKeys.map((key) => (
            <span
              key={key}
              data-ignored-key={key}
              className="inline-flex items-center gap-1 rounded-full border border-paper-300/70 bg-paper-200/50 py-0.5 pl-2.5 pr-1 font-mono text-xs text-ink-800"
            >
              {key}
              <button
                type="button"
                onClick={() => removeIgnoredKey(key)}
                title={tr('settings.stopIgnoring0', {0: key})}
                aria-label={tr('settings.stopIgnoring0', {0: key})}
                className="rounded-full px-1 text-ink-400 transition-colors hover:bg-paper-300/70 hover:text-ink-800"
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function KeymapRecorderModal({
  definition,
  overrides,
  currentBinding,
  onClose,
  onSave,
  onUnbind,
}: {
  definition: KeymapDefinition;
  overrides: KeymapOverrides;
  currentBinding: string;
  onClose: () => void;
  onSave: (binding: string) => void;
  onUnbind: () => void;
}): JSX.Element {
  useLiveLocale()

  const [binding, setBinding] = useState(currentBinding);
  const mac = isMacPlatform();
  // Block saving a global shortcut that another action already owns (#298).
  const conflict = binding
    ? findKeymapConflict(overrides, definition.id, binding)
    : null;

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA")
      )
        return;
      const key = event.key;
      if (key === "Backspace" || key === "Delete") {
        event.preventDefault();
        event.stopPropagation();
        if (definition.kind === "shortcut") {
          setBinding("");
          return;
        }
        setBinding((current) => {
          const tokens = current.split(/\s+/).filter(Boolean);
          tokens.pop();
          return tokens.join(" ");
        });
        return;
      }

      const next =
        definition.kind === "shortcut"
          ? shortcutBindingFromEvent(event)
          : sequenceTokenFromEvent(event);
      if (!next) return;

      event.preventDefault();
      event.stopPropagation();

      if (definition.kind === "shortcut") {
        setBinding(next);
        return;
      }

      setBinding((current) => {
        const limit = definition.maxTokens ?? 2;
        const tokens = current.split(/\s+/).filter(Boolean);
        if (limit <= 1) return next;
        if (tokens.length >= limit) return next;
        return [...tokens, next].join(" ");
      });
    };

    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [definition]);

  const display = binding
    ? formatKeymapBinding(binding, definition.kind)
    : tr('settings.pressAKey');

  return createPortal(
    <div className="fixed inset-0 z-toast flex items-center justify-center bg-black/35 px-4 backdrop-blur-sm">
      <div className="w-[min(440px,92vw)] overflow-hidden rounded-2xl border border-paper-300/70 bg-paper-100 shadow-float">
        <div className="border-b border-paper-300/60 px-5 py-4">
          <div className="text-base font-semibold text-ink-900">
            {definition.title}
          </div>
          <div className="mt-1 text-sm text-ink-500">
            {definition.description}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="rounded-xl border border-paper-300/70 bg-paper-50/80 px-4 py-4">
            <div className="text-xs font-medium uppercase tracking-[0.16em] text-ink-500">
              {tr('settings.recording')}
            </div>
            <div className="mt-2 text-2xl font-semibold text-ink-900">
              {display}
            </div>
            <div className="mt-2 text-xs leading-5 text-ink-500">
              {definition.kind === "shortcut"
                ? tr('settings.pressTheShortcutYouWantBackspaceClears', {0: mac ? "Command" : "Ctrl"})
                : tr('settings.pressTheSequenceYouWantBackspaceRemoves', {0: definition.maxTokens ?? 2, 1: (definition.maxTokens ?? 2) === 1 ? "" : "s"})}
            </div>
          </div>
          {conflict && (
            <div className="mt-3 flex items-start gap-2 rounded-xl border border-danger/35 bg-danger/10 px-3 py-2.5 text-xs leading-5 text-danger">
              <span aria-hidden>⚠</span>
              <span>
                {tr('settings.alreadyUsedBy')}{" "}
                <strong className="font-semibold">{conflict.title}</strong>{tr('settings.twoGlobalShortcutsCanTShareA')}
              </span>
            </div>
          )}
          <div className="mt-3 text-xs text-ink-500">
            {tr('settings.current')}{" "}
            {isUnboundBinding(currentBinding)
              ? UNBOUND_LABEL
              : formatKeymapBinding(currentBinding, definition.kind)}
          </div>
          <div className="mt-1 text-xs text-ink-500">
            {tr('settings.default')}{" "}
            {formatKeymapBinding(
              getDefaultKeymapBinding(definition.id),
              definition.kind,
            )}
          </div>
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-paper-300/60 px-5 py-3">
          <button
            type="button"
            onClick={onUnbind}
            disabled={isUnboundBinding(currentBinding)}
            title={tr('settings.saveThisActionWithNoKeyAt')}
            className={[
              "rounded-md border px-3 py-1.5 text-xs font-medium transition-colors",
              isUnboundBinding(currentBinding)
                ? "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400"
                : "border-paper-300 bg-paper-100 text-ink-700 hover:bg-paper-200",
            ].join(" ")}
          >
            {tr('settings.unbind')}
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-paper-300 bg-paper-100 px-3 py-1.5 text-xs font-medium text-ink-700 transition-colors hover:bg-paper-200"
            >
              {tr('settings.cancel')}
            </button>
            <Button
              variant="primary"
              size="sm"
              disabled={!binding || !!conflict}
              onClick={() => onSave(binding)}
            >
              {tr('settings.save')}
            </Button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Section({
  title,
  description,
  settingId,
  children,
}: {
  title: string;
  description?: string;
  settingId?: string;
  children: React.ReactNode;
}): JSX.Element {
  return (
    <section className="space-y-3" {...settingsSearchTargetProps(settingId)}>
      <div>
        <div className="text-xs font-medium uppercase tracking-[0.2em] text-ink-500">
          {title}
        </div>
        {description && (
          <p className="mt-1 max-w-2xl text-sm leading-6 text-ink-500">
            {description}
          </p>
        )}
      </div>
      <div className="overflow-hidden rounded-3xl border border-paper-300/60 bg-paper-50/45 shadow-[0_14px_36px_rgba(15,23,42,0.04)]">
        <div className="divide-y divide-paper-300/45">{children}</div>
      </div>
    </section>
  );
}

/** Renders a dense category as focused sub-tabs (Vault → Location/Folders/Remote, …). */
function CategorySubTabs({
  tabs,
  activeId,
  onSelect,
}: {
  tabs: SettingsSubTab[];
  activeId: string;
  onSelect: (id: string) => void;
}): JSX.Element {
  const active = tabs.find((tab) => tab.id === activeId) ?? tabs[0];
  const tabListRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    tabListRef.current
      ?.querySelector<HTMLElement>('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active.id]);

  return (
    <div className="space-y-6">
      <div
        ref={tabListRef}
        role="tablist"
        className="flex items-center justify-between gap-1 overflow-x-auto rounded-2xl border border-paper-300/60 bg-paper-50/45 p-1"
      >
        {tabs.map((tab) => {
          const selected = tab.id === active.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => onSelect(tab.id)}
              className={[
                "shrink-0 whitespace-nowrap rounded-xl px-2 py-1.5 text-sm font-medium transition-colors",
                selected
                  ? "bg-paper-200/90 text-ink-900 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.06)]"
                  : "text-ink-500 hover:bg-paper-200/50 hover:text-ink-800",
              ].join(" ")}
            >
              {tab.title}
            </button>
          );
        })}
      </div>
      <div>{active.content}</div>
    </div>
  );
}

class ExtensionSettingsErrorBoundary extends Component<
  { children: React.ReactNode; onRetry: () => void },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div
        role="alert"
        className="space-y-2 rounded-2xl border border-red-400/30 bg-red-500/5 p-4 text-xs text-ink-700"
      >
        <div className="font-medium text-red-600">{tr("settings.extensionSettingsError")}</div>
        <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-ink-600">
          {this.state.error.message}
        </pre>
        <Button size="sm" onClick={() => { this.setState({ error: null }); this.props.onRetry(); }}>
          {tr("editor.retry")}
        </Button>
      </div>
    );
  }
}

function CustomExtensionSettingsPane({
  extension,
  scope,
}: {
  extension: Extension;
  scope: Scope;
}): JSX.Element {
  const [attempt, setAttempt] = useState(0);
  const [Comp, setComp] = useState<React.ComponentType<ExtensionSettingsComponentProps> | null>(
    null,
  );
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let active = true;
    setComp(null);
    setError(null);
    void activateExtensionSettings(extension)
      .then((component) => {
        if (!active) return;
        if (!component) {
          setError(new Error(tr("settings.extensionSettingsError")));
          return;
        }
        setComp(() => component);
      })
      .catch((err) => {
        if (active) setError(err);
      });
    return () => {
      active = false;
    };
  }, [extension, attempt]);

  if (error) {
    return (
      <div
        role="alert"
        className="space-y-2 rounded-2xl border border-red-400/30 bg-red-500/5 p-4 text-xs text-ink-700"
      >
        <div className="font-medium text-red-600">{tr("settings.extensionSettingsError")}</div>
        <pre className="whitespace-pre-wrap break-words font-mono text-[11px] text-ink-600">
          {error instanceof Error ? error.message : String(error)}
        </pre>
        <Button size="sm" onClick={() => setAttempt((n) => n + 1)}>
          {tr("editor.retry")}
        </Button>
      </div>
    );
  }
  if (!Comp) {
    return <p className="px-2 py-4 text-xs text-ink-500">Loading…</p>;
  }
  return (
    <ExtensionSettingsErrorBoundary
      key={`${extension.name}:${extension.version ?? ""}:${attempt}`}
      onRetry={() => setAttempt((n) => n + 1)}
    >
      <Comp scope={extension.scope === "singleton" ? "global" : scope} />
    </ExtensionSettingsErrorBoundary>
  );
}

function ExtensionSettingFieldRow({
  extension,
  field,
  locale,
}: {
  extension: Extension;
  field: ExtensionSettingField;
  locale: string;
}): JSX.Element {
  const scope = useContext(PreferenceScope);
  const { t } = useI18n();
  const fullKey = extensionSettingPrefKey(extension.name, field.key);
  const isGlobalOnly = extension.scope === "singleton" || field.scope === "global";
  const isProjectOnly = field.scope === "project" && extension.scope !== "singleton";
  const lockedGlobalInProject = scope === "project" && isGlobalOnly;
  const lockedProjectInGlobal = scope === "global" && isProjectOnly;
  const locked = lockedGlobalInProject || lockedProjectInGlobal;
  const writeScope: Scope = isGlobalOnly ? "global" : isProjectOnly ? "project" : scope;
  const raw = usePreferences((s) =>
    isGlobalOnly
      ? s.global[fullKey]
      : scope === "project"
        ? s.effective[fullKey]
        : s.global[fullKey],
  );
  const overridden = usePreferences(
    (s) => scope === "project" && !isGlobalOnly && Object.hasOwn(s.overrides, fullKey),
  );
  const value = resolveExtensionSetting(field, raw);
  const title = localizedSettingText(field.title, field.title_i18n, locale);
  const description = field.description
    ? localizedSettingText(field.description, field.description_i18n, locale)
    : undefined;
  const settingId = `ext-setting:${extension.name}:${field.key}`;
  const commit = (next: unknown) => {
    if (locked) return;
    editPreferences({ [fullKey]: resolveExtensionSetting(field, next) }, writeScope);
  };
  const badge = isGlobalOnly ? (
    <span className="ml-2 rounded-full border border-paper-300/70 bg-paper-100/80 px-2 py-0.5 text-[10px] font-normal text-ink-500">
      {t("settings.globalOnlySetting")}
    </span>
  ) : isProjectOnly ? (
    <span className="ml-2 rounded-full border border-paper-300/70 bg-paper-100/80 px-2 py-0.5 text-[10px] font-normal text-ink-500">
      {t("settings.projectOnlySetting")}
    </span>
  ) : null;

  let control: JSX.Element | null = null;
  if (field.type === "boolean") {
    control = (
      <button
        type="button"
        role="switch"
        aria-checked={Boolean(value)}
        aria-label={title}
        disabled={locked}
        onClick={() => commit(!value)}
        className={[
          "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50",
          value ? "bg-accent" : "bg-paper-300",
        ].join(" ")}
      >
        <span
          className={[
            "inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform",
            value ? "translate-x-4" : "translate-x-0.5",
          ].join(" ")}
        />
      </button>
    );
  } else if (field.type === "select") {
    if (field.control === "segmented") {
      control = (
        <div className="inline-flex max-w-full shrink-0 flex-wrap rounded-xl border border-paper-300/70 bg-paper-100/75 p-1">
          {field.options.map((opt) => {
            const label = localizedSettingText(opt.label, opt.label_i18n, locale);
            const selected = value === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={selected}
                disabled={locked}
                onClick={() => commit(opt.value)}
                className={[
                  "rounded-lg px-3 py-1.5 text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50",
                  selected
                    ? "bg-paper-50 text-ink-900 shadow-sm"
                    : "text-ink-600 hover:text-ink-900",
                ].join(" ")}
              >
                {label}
              </button>
            );
          })}
        </div>
      );
    } else {
      control = (
        <select
          aria-label={title}
          disabled={locked}
          value={String(value)}
          onChange={(e) => commit(e.target.value)}
          className="rounded-xl border border-paper-300/70 bg-paper-50/80 px-3 py-1.5 text-xs text-ink-900 outline-none focus:border-accent/45 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {field.options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {localizedSettingText(opt.label, opt.label_i18n, locale)}
            </option>
          ))}
        </select>
      );
    }
  } else if (field.type === "range") {
    const numVal = typeof value === "number" ? value : field.default;
    const display = `${numVal}${field.unit ?? ""}`;
    control = (
      <div className="flex max-w-full shrink-0 items-center gap-3">
        <input
          type="range"
          aria-label={title}
          disabled={locked}
          min={field.min}
          max={field.max}
          step={field.step}
          value={numVal}
          onChange={(e) => commit(Number(e.target.value))}
          className="zen-slider h-1 w-[140px] min-w-0 cursor-pointer appearance-none rounded-full disabled:cursor-not-allowed disabled:opacity-50"
        />
        <span
          title={locked ? undefined : String(field.default)}
          onDoubleClick={() => {
            if (!locked) commit(field.default);
          }}
          className="min-w-[54px] cursor-pointer select-none text-right text-sm tabular-nums text-ink-800"
        >
          {display}
        </span>
      </div>
    );
  } else if (field.type === "number") {
    const numVal = typeof value === "number" ? value : field.default;
    control = (
      <div className="flex shrink-0 items-center gap-2">
        <input
          type="number"
          aria-label={title}
          disabled={locked}
          min={field.min}
          max={field.max}
          step={field.step}
          value={numVal}
          onChange={(e) => {
            const parsed = Number(e.target.value);
            if (Number.isFinite(parsed)) commit(parsed);
          }}
          className="w-28 rounded-xl border border-paper-300/70 bg-paper-50/80 px-3 py-1.5 text-right text-xs tabular-nums text-ink-900 outline-none focus:border-accent/45 disabled:cursor-not-allowed disabled:opacity-50"
        />
        {field.unit && <span className="text-xs text-ink-500">{field.unit}</span>}
      </div>
    );
  } else if (field.type === "string") {
    const placeholder = field.placeholder
      ? localizedSettingText(field.placeholder, field.placeholder_i18n, locale)
      : undefined;
    control = (
      <input
        type="text"
        aria-label={title}
        disabled={locked}
        maxLength={field.max_length}
        placeholder={placeholder}
        value={String(value)}
        onChange={(e) => commit(e.target.value)}
        className="w-60 max-w-full rounded-xl border border-paper-300/70 bg-paper-50/80 px-3 py-1.5 text-xs text-ink-900 outline-none focus:border-accent/45 disabled:cursor-not-allowed disabled:opacity-50"
      />
    );
  } else if (field.type === "text") {
    const placeholder = field.placeholder
      ? localizedSettingText(field.placeholder, field.placeholder_i18n, locale)
      : undefined;
    control = (
      <textarea
        aria-label={title}
        disabled={locked}
        maxLength={field.max_length}
        placeholder={placeholder}
        value={String(value)}
        onChange={(e) => commit(e.target.value)}
        rows={3}
        className="w-full resize-y rounded-xl border border-paper-300/70 bg-paper-50/80 px-3 py-2 text-xs leading-5 text-ink-900 outline-none focus:border-accent/45 disabled:cursor-not-allowed disabled:opacity-50"
      />
    );
  }

  if (!control) return <></>;
  const isBlockControl = field.type === "text";

  return (
    <div
      data-preference={fullKey}
      data-overridden={overridden || undefined}
      className="group/reset relative"
      style={overridden ? { boxShadow: "inset 2px 0 rgb(var(--z-accent))" } : undefined}
    >
      <div
        className={[
          "px-5 py-4",
          isBlockControl
            ? "space-y-2.5"
            : "flex flex-wrap items-center justify-between gap-x-5 gap-y-3",
        ].join(" ")}
        {...settingsSearchTargetProps(settingId)}
      >
        <div className="min-w-0 flex-1 basis-56">
          <div className="flex flex-wrap items-center text-sm font-medium text-ink-900">
            <span>{title}</span>
            {badge}
          </div>
          {description && (
            <div className="mt-1 text-xs leading-5 text-ink-500">{description}</div>
          )}
        </div>
        {control}
      </div>
      {overridden && (
        <button
          type="button"
          title={t("settings.reset")}
          aria-label={t("settings.reset")}
          className="absolute right-0 top-1/2 z-10 h-5 w-5 -translate-y-1/2 rounded bg-paper-100 text-accent opacity-0 group-hover/reset:opacity-100 group-focus-within/reset:opacity-100 focus:opacity-100"
          onClick={() => resetPreference(fullKey, "project")}
        >
          ↺
        </button>
      )}
    </div>
  );
}

function ExtensionSettingsSubPane({
  extension,
  locale,
}: {
  extension: Extension;
  locale: string;
}): JSX.Element {
  const scope = useContext(PreferenceScope);
  const { t } = useI18n();
  const visibleFields = useMemo(
    () => (extension.settings?.fields ?? []).filter((f) => !f.hidden && f.type !== "json"),
    [extension.settings?.fields],
  );
  const groups = extension.settings?.groups ?? [];
  const resettableKeys = useMemo(
    () =>
      visibleFields
        .filter((f) => {
          const isGlobalOnly = extension.scope === "singleton" || f.scope === "global";
          const isProjectOnly = f.scope === "project" && extension.scope !== "singleton";
          if (scope === "project" && isGlobalOnly) return false;
          if (scope === "global" && isProjectOnly) return false;
          return true;
        })
        .map((f) => extensionSettingPrefKey(extension.name, f.key)),
    [extension.name, extension.scope, scope, visibleFields],
  );
  const hasResettableValues = usePreferences((s) => {
    const layer = scope === "project" ? s.overrides : s.global;
    return resettableKeys.some((k) => Object.hasOwn(layer, k));
  });

  const sections = useMemo(() => {
    const byGroup = new Map<string, ExtensionSettingField[]>();
    const ungrouped: ExtensionSettingField[] = [];
    const groupIds = new Set(groups.map((g) => g.id));
    for (const field of visibleFields) {
      if (field.group && groupIds.has(field.group)) {
        const list = byGroup.get(field.group) ?? [];
        list.push(field);
        byGroup.set(field.group, list);
      } else {
        ungrouped.push(field);
      }
    }
    const result: { key: string; title: string; description?: string; fields: ExtensionSettingField[] }[] = [];
    for (const group of groups) {
      const fields = byGroup.get(group.id);
      if (!fields?.length) continue;
      result.push({
        key: group.id,
        title: localizedSettingText(group.title, group.title_i18n, locale),
        description: group.description
          ? localizedSettingText(group.description, group.description_i18n, locale)
          : undefined,
        fields,
      });
    }
    if (ungrouped.length) {
      result.push({
        key: "__default__",
        title: localizedSettingText(extension.title || extension.name, extension.title_i18n, locale),
        fields: ungrouped,
      });
    }
    return result;
  }, [extension.name, extension.title, extension.title_i18n, groups, locale, visibleFields]);

  return (
    <div className="space-y-6" data-extension-settings={extension.name}>
      {sections.map((section) => (
        <Section
          key={section.key}
          title={section.title}
          description={section.description}
        >
          {section.fields.map((field) => (
            <ExtensionSettingFieldRow
              key={field.key}
              extension={extension}
              field={field}
              locale={locale}
            />
          ))}
        </Section>
      ))}
      {resettableKeys.length > 0 && (
        <div className="flex justify-end">
          <Button
            size="sm"
            disabled={!hasResettableValues}
            onClick={() => resetPreference(resettableKeys, scope)}
          >
            {t("settings.resetExtensionDefaults")}
          </Button>
        </div>
      )}
      {extension.settings?.custom === true && (
        <CustomExtensionSettingsPane extension={extension} scope={scope} />
      )}
    </div>
  );
}

function InlineNote({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <div className="px-5 py-4 text-xs leading-5 text-ink-500">{children}</div>
  );
}

/** The lines a bug report needs (OS, engine, install format, remote server),
 *  the same ones `:version` prints in Vim mode, with a one-click copy (#814). */
function VersionDetails({ appInfo }: { appInfo: ZenAppInfo }): JSX.Element {
  useLiveLocale()

  const workspaceMode = useStore((s) => s.workspaceMode);
  const remoteWorkspaceInfo = useStore((s) => s.remoteWorkspaceInfo);
  const [copied, setCopied] = useState(false);
  const lines = buildVersionReport({
    app: appInfo,
    remoteServer:
      workspaceMode === "remote"
        ? {
            baseUrl: remoteWorkspaceInfo?.baseUrl ?? null,
            version: remoteWorkspaceInfo?.capabilities?.version ?? null,
          }
        : null,
  });
  const text = lines.join("\n");
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1500);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <div className="mx-auto mt-4 max-w-[44rem] text-left">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-medium uppercase tracking-[0.16em] text-ink-500">
          {tr('settings.versionDetails')}
        </div>
        <Button
          variant="ghost"
          aria-label={tr('settings.copyVersionDetails')}
          onClick={() => setCopied(writeClipboardText(text))}
        >
          {copied ? tr('settings.copied') : tr('settings.copyDetails')}
        </Button>
      </div>
      <pre className="mt-2 whitespace-pre-wrap break-words rounded-lg border border-paper-300/70 bg-paper-100/70 px-3 py-2 font-mono text-xs leading-5 text-ink-600">
        {text}
      </pre>
      <p className="mt-2 text-xs leading-5 text-ink-500">
        {tr('settings.pasteTheseIntoABugReportIn')} <code>:version</code>{" "}
        {tr('settings.printsTheSameLinesAnd')} <code>:version copy</code> {tr('settings.copiesThem')}
      </p>
    </div>
  );
}

/** Desktop-only: surfaces the on-disk config file so users can find, copy, or
 *  open the plain-text TOML they sync across machines (issue #203). */
function ConfigFileSection(): JSX.Element {
  useLiveLocale()

  const [configPath, setConfigPath] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    void window.zen.getConfigPath().then((p) => {
      if (active) setConfigPath(p);
    });
    return () => {
      active = false;
    };
  }, []);

  const platform = window.zen.platformSync();
  const revealLabel =
    platform === "darwin"
      ? "Finder"
      : platform === "win32"
        ? tr('settings.fileExplorer')
        : "file manager";

  return (
    <Section
      title={tr('settings.configurationFile')}
      description={tr('settings.yourPreferencesThemeEditorVimKeymapsAnd')}
      settingId="config-file"
    >
      <div className="flex flex-col gap-3 px-5 py-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={() => void window.zen.revealConfigFile()}>
            {tr('settings.revealIn')} {revealLabel}
          </Button>
          {configPath && (
            <Button
              variant="ghost"
              onClick={() => window.zen.clipboardWriteText(configPath)}
            >
              {tr('settings.copyPath')}
            </Button>
          )}
        </div>
        {configPath && (
          <code
            className="block truncate rounded-lg border border-paper-300/70 bg-paper-100/70 px-3 py-2 font-mono text-xs text-ink-600"
            title={configPath}
          >
            {configPath}
          </code>
        )}
      </div>
    </Section>
  );
}

const DATE_NOTE_PATTERN_TOKENS = [
  {
    token: "yyyy",
    output: "2026",
    meaning: "year; ISO week-year for weekly notes",
  },
  { token: "yy", output: "26", meaning: "2-digit year" },
  { token: "M", output: "6", meaning: "month" },
  { token: "MM", output: "06", meaning: "padded month" },
  { token: "MMM", output: "Jun", meaning: "short month name" },
  { token: "MMMM", output: "June", meaning: "full month name" },
  { token: "d", output: "9", meaning: "day of month" },
  { token: "dd", output: "09", meaning: "padded day of month" },
  { token: "EEE", output: "Tue", meaning: "short weekday name" },
  { token: "EEEE", output: "Tuesday", meaning: "full weekday name" },
  { token: "w", output: "24", meaning: "ISO week number" },
  { token: "ww", output: "24", meaning: "padded ISO week number" },
];

function DateNotePatternSupportRow({
  kind,
  settingId,
}: {
  kind: "daily" | "weekly" | "monthly";
  settingId?: string;
}): JSX.Element {
  useLiveLocale()

  const example =
    kind === "daily" ? (
      <>
        <code className="font-mono text-ink-700">yyyy/MM-MMM</code> +{" "}
        <code className="font-mono text-ink-700">yyyy-MM-dd-EEE</code> {tr('settings.creates')}{" "}
        <code className="font-mono text-ink-700">
          2026/06-Jun/2026-06-09-Tue.md
        </code>
        .
      </>
    ) : kind === "weekly" ? (
      <>
        <code className="font-mono text-ink-700">yyyy/MM-MMM</code> +{" "}
        <code className="font-mono text-ink-700">yyyy-'W'ww-EEE</code> {tr('settings.creates')}{" "}
        <code className="font-mono text-ink-700">
          2026/06-Jun/2026-W24-Mon.md
        </code>
        .
      </>
    ) : (
      <>
        <code className="font-mono text-ink-700">yyyy/MMMM</code> +{" "}
        <code className="font-mono text-ink-700">yyyy-MM</code> {tr('settings.creates')}{" "}
        <code className="font-mono text-ink-700">2026/July/2026-07.md</code>.
      </>
    );

  return (
    <div className="px-5 py-4" {...settingsSearchTargetProps(settingId)}>
      <div className="text-sm font-medium text-ink-900">
        {tr('settings.supportedPatternTokens')}
      </div>
      <div className="mt-1 text-xs leading-5 text-ink-500">
        {tr('settings.directoryAndNamingPatternsSupportTheseTokens')}{" "}
        <code className="font-mono text-ink-700">
          'Daily Notes'/yyyy/MM-MMM
        </code>
        .
      </div>
      {/* Two columns only while the card itself has room for them, and the
          meaning drops under its token when a column is too narrow. A
          viewport breakpoint kept two columns in a tablet-width Settings
          pane, where the meanings shrank to a word per line and ran past
          the card. */}
      <dl className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs">
        {DATE_NOTE_PATTERN_TOKENS.map((item) => (
          <div
            key={item.token}
            className="flex min-w-0 flex-1 basis-72 flex-wrap items-baseline gap-x-3 gap-y-0.5"
          >
            <dt className="w-20 shrink-0 font-mono text-ink-900">
              {item.token}
            </dt>
            <dd className="w-[4.5rem] shrink-0 font-mono text-ink-600">
              {item.output}
            </dd>
            <dd className="min-w-0 flex-1 basis-24 text-ink-500">
              {item.meaning}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 space-y-1 text-xs leading-5 text-ink-500">
        <div>
          <span className="font-medium text-ink-700">{tr('settings.example')}</span> {example}
        </div>
        <div>
          {tr('settings.localizedNamesUseTheNoteLocale')}{" "}
          <code className="font-mono text-ink-700">system</code>,{" "}
          <code className="font-mono text-ink-700">en-US</code>,{" "}
          <code className="font-mono text-ink-700">pt-BR</code>{tr('settings.orAnotherBCP47Locale')}
        </div>
      </div>
    </div>
  );
}

function DateNotePatternResetRow({
  kind,
  isDefault,
  onReset,
  settingId,
}: {
  kind: "daily" | "weekly" | "monthly";
  isDefault: boolean;
  onReset: () => void;
  settingId?: string;
}): JSX.Element {
  useLiveLocale()

  const directory =
    kind === "daily"
      ? DEFAULT_DAILY_NOTES_DIRECTORY
      : kind === "weekly"
        ? DEFAULT_WEEKLY_NOTES_DIRECTORY
        : DEFAULT_MONTHLY_NOTES_DIRECTORY;
  const naming =
    kind === "daily"
      ? DEFAULT_DAILY_NOTE_TITLE_PATTERN
      : kind === "weekly"
        ? DEFAULT_WEEKLY_NOTE_TITLE_PATTERN
        : DEFAULT_MONTHLY_NOTE_TITLE_PATTERN;
  const locale =
    kind === "daily"
      ? DEFAULT_DAILY_NOTE_LOCALE
      : kind === "weekly"
        ? DEFAULT_WEEKLY_NOTE_LOCALE
        : DEFAULT_MONTHLY_NOTE_LOCALE;
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-4"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-medium text-ink-900">
          {tr('settings.resetToDefaults')}
        </div>
        <div className="mt-1 text-xs leading-5 text-ink-500">
          {tr('settings.restoreTheDirectoryNamingAndLocaleTo')}{" "}
          <code className="font-mono text-ink-700">{directory}</code>,{" "}
          <code className="font-mono text-ink-700">{naming}</code>{tr('settings.and')}{" "}
          <code className="font-mono text-ink-700">{locale}</code>{tr('settings.notesCreatedWithTheCurrentPatternStay')}
        </div>
      </div>
      <Button
        variant="secondary"
        size="sm"
        disabled={isDefault}
        onClick={onReset}
        className="shrink-0"
      >
        {tr('settings.resetToDefaults')}
      </Button>
    </div>
  );
}

const DEFAULT_QUICK_CAPTURE_HOTKEY = "CommandOrControl+Shift+Space";

function toElectronAccelerator(binding: string): string {
  return binding
    .split("+")
    .map((part) => (part === "Mod" ? "CommandOrControl" : part))
    .join("+");
}

function formatAcceleratorForDisplay(accelerator: string): string {
  if (!accelerator) return tr('settings.disabled');
  const mac = isMacPlatform();
  return accelerator
    .split("+")
    .map((part) => {
      if (part === "CommandOrControl" || part === "CmdOrCtrl")
        return mac ? "⌘" : "Ctrl";
      if (part === "Command" || part === "Cmd" || part === "Meta")
        return mac ? "⌘" : "Meta";
      if (part === "Control" || part === "Ctrl") return mac ? "⌃" : "Ctrl";
      if (part === "Alt" || part === "Option") return mac ? "⌥" : "Alt";
      if (part === "Shift") return mac ? "⇧" : "Shift";
      if (part === "Space") return "Space";
      return part;
    })
    .join(mac ? "" : "+");
}

function QuickCaptureHotkeyRow({
  settingId,
}: { settingId?: string } = {}): JSX.Element {
  useLiveLocale()

  const [current, setCurrent] = useState<string>("");
  const [recording, setRecording] = useState(false);
  const [draft, setDraft] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void window.zen.getQuickCaptureHotkey().then((next) => setCurrent(next));
  }, []);

  // Capture the next chord while recording. We swallow the keystroke
  // rather than letting it bubble so e.g. Cmd+W doesn't close the modal
  // while the user is binding their hotkey.
  useEffect(() => {
    if (!recording) return;
    const onKey = (event: KeyboardEvent): void => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === "Escape") {
        setRecording(false);
        setDraft("");
        return;
      }
      const captured = shortcutBindingFromEvent(event);
      if (!captured) return;
      // Drop bindings without any modifier. globalShortcut will register
      // them but they hijack the literal key system-wide, which is rarely
      // what the user wants.
      if (!/[+]/.test(captured)) return;
      setDraft(toElectronAccelerator(captured));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [recording]);

  const apply = async (next: string): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      const result = await window.zen.setQuickCaptureHotkey(next);
      if (result.ok) {
        setCurrent(result.hotkey);
        setDraft("");
        setRecording(false);
      } else {
        setError(result.error ?? tr('settings.couldNotRegister0', {0: next}));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const display = draft || current;
  return (
    <div
      className="flex flex-col gap-2 px-5 py-4"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="flex items-center justify-between gap-5">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink-900">
            {tr('settings.quickCaptureHotkey')}
          </div>
          <div className="mt-1 text-xs leading-5 text-ink-500">
            {tr('settings.systemWideShortcutToOpenTheFloating2')}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setRecording(true);
              setDraft("");
              setError(null);
            }}
            className={[
              "rounded-xl border px-3 py-1.5 text-sm tabular-nums",
              recording
                ? "border-accent/60 bg-accent/10 text-accent"
                : "border-paper-300/70 bg-paper-100/80 text-ink-900 hover:border-paper-300",
            ].join(" ")}
          >
            {recording
              ? draft
                ? formatAcceleratorForDisplay(draft)
                : tr('settings.pressAChord')
              : formatAcceleratorForDisplay(display)}
          </button>
          {recording ? (
            <>
              <button
                type="button"
                disabled={!draft || saving}
                onClick={() => void apply(draft)}
                className="rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-1.5 text-sm text-ink-900 hover:border-paper-300 disabled:opacity-50"
              >
                {tr('settings.save')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRecording(false);
                  setDraft("");
                }}
                className="rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-1.5 text-sm text-ink-900 hover:border-paper-300"
              >
                {tr('settings.cancel')}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={current === "" || saving}
                onClick={() => void apply("")}
                className="rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-1.5 text-sm text-ink-900 hover:border-paper-300 disabled:opacity-50"
              >
                {tr('settings.disable')}
              </button>
              <button
                type="button"
                disabled={current === DEFAULT_QUICK_CAPTURE_HOTKEY || saving}
                onClick={() => void apply(DEFAULT_QUICK_CAPTURE_HOTKEY)}
                className="rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-1.5 text-sm text-ink-900 hover:border-paper-300 disabled:opacity-50"
              >
                {tr('settings.reset2')}
              </button>
            </>
          )}
        </div>
      </div>
      {error && <div className="text-xs text-red-500">{error}</div>}
    </div>
  );
}

function TextInputRow({
  label,
  description,
  value,
  placeholder,
  settingId,
  commitOnBlur = false,
  issue,
  onChange,
}: {
  label: string;
  description?: string;
  value: string;
  placeholder?: string;
  settingId?: string;
  commitOnBlur?: boolean;
  /** Why the last value was refused. Shown under the description, in place of
   *  the field quietly reverting and leaving the user to guess. */
  issue?: string | null;
  onChange: (next: string | null) => void;
}): JSX.Element {
  const [draft, setDraft] = useState(value);
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!commitOnBlur || !focused) setDraft(value);
  }, [commitOnBlur, focused, value]);

  const commit = (raw: string): void => {
    const next = raw.trim();
    if (commitOnBlur && next === value) return;
    onChange(next ? next : null);
  };

  // The field wraps under the label when the row is too narrow, as the Vault
  // Location buttons do (#871). On one unwrapping line, a fixed-width field
  // in a tablet-width or narrow-window Settings pane squeezed the label and
  // description to one word per line.
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-5 py-4"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-medium text-ink-900">{label}</div>
        {description && (
          <div className="mt-1 text-xs leading-5 text-ink-500">
            {description}
          </div>
        )}
        {issue && (
          <div
            className="mt-1 text-xs leading-5 text-[color:rgb(var(--z-red))]"
            role="alert"
          >
            {issue}
          </div>
        )}
      </div>
      <input
        value={commitOnBlur ? draft : value}
        onFocus={() => setFocused(true)}
        onChange={(e) => {
          if (commitOnBlur) {
            setDraft(e.target.value);
            return;
          }
          commit(e.target.value);
        }}
        onBlur={(e) => {
          if (!commitOnBlur) return;
          setFocused(false);
          commit(e.target.value);
        }}
        onKeyDown={(e) => {
          if (!commitOnBlur) return;
          if (e.key === "Enter" && !isImeComposing(e)) e.currentTarget.blur();
          if (e.key === "Escape") {
            setDraft(value);
            e.currentTarget.blur();
          }
        }}
        placeholder={placeholder}
        className="w-[23rem] max-w-full shrink-0 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-2 text-sm text-ink-900 outline-none placeholder:text-ink-400 focus:border-accent/45"
      />
    </div>
  );
}

function TemplateSelectRow({
  label,
  description,
  value,
  templates,
  settingId,
  onChange,
}: {
  label: string;
  description?: string;
  value: string | undefined;
  templates: NoteTemplate[];
  settingId?: string;
  onChange: (templateId: string | undefined) => void;
}): JSX.Element {
  useLiveLocale()

  // A configured template that no longer exists (deleted) shows as missing so
  // the user can pick a replacement; daily/weekly creation falls back to blank.
  // A built-in's id still names it once edited (findTemplate).
  const selected = findTemplate(templates, value);
  const missing = !!value && !selected;
  const triggerLabel = missing
    ? "[Missing template]"
    : selected
      ? `${selected.category} · ${selected.name}`
      : tr('settings.noneBlankNote');

  // Custom dropdown (not a native <select>): native popups don't reliably
  // commit a click on Electron/Linux, so picking a template silently failed
  // there (#275). This mirrors the rest of Settings (e.g. the font picker).
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(0);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [rect, setRect] = useState<DropdownRect | null>(null);

  // Row 0 is "None (blank note)" (null), then each template in order.
  const items = useMemo<Array<NoteTemplate | null>>(
    () => [null, ...templates],
    [templates],
  );

  // Highlight the current selection when the menu opens.
  useEffect(() => {
    if (!open) return;
    const current = value ? items.findIndex((t) => !!t && t === selected) : 0;
    setActiveIdx(current >= 0 ? current : 0);
  }, [open, items, value]);

  // Close on an outside click.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Node;
      if (buttonRef.current?.contains(target)) return;
      if (document.getElementById("zen-template-portal")?.contains(target))
        return;
      setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  // Position the popover below the trigger (flipping above when clipped); track
  // scroll/resize. Estimate the menu height from the row count (#407).
  useLayoutEffect(() => {
    if (!open) return;
    const update = (): void => {
      const el = buttonRef.current;
      if (!el) return;
      setRect(dropdownRectForElement(el, { estHeight: items.length * 32 + 8 }));
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open, items.length]);

  // Keep the keyboard-highlighted row in view.
  useEffect(() => {
    if (!open || !listRef.current) return;
    listRef.current
      .querySelector<HTMLElement>(`[data-idx="${activeIdx}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIdx, open]);

  const commit = (templateId: string | undefined): void => {
    onChange(templateId);
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onTriggerKeyDown = (
    e: React.KeyboardEvent<HTMLButtonElement>,
  ): void => {
    if (!open) {
      if (
        e.key === "ArrowDown" ||
        e.key === "ArrowUp" ||
        e.key === "Enter" ||
        e.key === " "
      ) {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      const picked = items[activeIdx];
      commit(picked ? templateSettingId(picked) : undefined);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveIdx(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveIdx(items.length - 1);
    }
  };

  // Wraps the picker under the label on a narrow row, like TextInputRow.
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-5 py-4"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-medium text-ink-900">{label}</div>
        {description && (
          <div className="mt-1 text-xs leading-5 text-ink-500">
            {description}
          </div>
        )}
      </div>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={onTriggerKeyDown}
        className="flex w-[23rem] max-w-full shrink-0 items-center justify-between gap-2 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3 py-2 text-left text-sm text-ink-900 outline-none transition-colors hover:bg-paper-200 focus:border-accent/45"
      >
        <span className={`truncate ${missing ? "text-ink-500" : ""}`}>
          {triggerLabel}
        </span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="shrink-0 text-ink-500"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open &&
        rect &&
        createPortal(
          <div
            id="zen-template-portal"
            role="listbox"
            className="fixed z-popover flex flex-col overflow-hidden rounded-xl border border-paper-300 bg-paper-100 shadow-float"
            style={{
              left: rect.left,
              top: rect.top,
              bottom: rect.bottom,
              width: rect.width,
              maxHeight: rect.maxHeight,
            }}
          >
            <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto py-1">
              {items.map((tpl, idx) => {
                const isSelected = tpl ? tpl === selected : !value && !missing;
                const text = tpl
                  ? `${tpl.category} · ${tpl.name}`
                  : tr('settings.noneBlankNote');
                return (
                  <button
                    key={tpl?.id ?? "__none__"}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-idx={idx}
                    onClick={() => commit(tpl ? templateSettingId(tpl) : undefined)}
                    onMouseMove={() => setActiveIdx(idx)}
                    className={[
                      "flex w-full items-center px-3 py-1.5 text-left text-sm",
                      activeIdx === idx
                        ? "bg-paper-200 text-ink-900"
                        : isSelected
                          ? "text-ink-900"
                          : "text-ink-700",
                    ].join(" ")}
                  >
                    <span className="truncate">{text}</span>
                  </button>
                );
              })}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

function FontRow({
  label,
  description,
  value,
  options,
  settingId,
  onChange,
}: {
  label: string;
  description?: string;
  value: string | null;
  options: string[];
  settingId?: string;
  onChange: (next: string | null) => void;
}): JSX.Element {
  useLiveLocale()

  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [activeIdx, setActiveIdx] = useState(0);
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const [rect, setRect] = useState<DropdownRect | null>(null);

  // Reset the search box whenever the popover opens.
  useEffect(() => {
    if (open) {
      setQuery("");
      setActiveIdx(0);
      setTimeout(() => searchRef.current?.focus(), 0);
    }
  }, [open]);

  // Close on outside click.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent): void => {
      const target = e.target as Node;
      if (buttonRef.current?.contains(target)) return;
      const portalRoot = document.getElementById("zen-font-portal");
      if (portalRoot?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  // Position the popover below the button; reposition on scroll/resize.
  useLayoutEffect(() => {
    if (!open) return;
    const update = (): void => {
      const el = buttonRef.current;
      if (!el) return;
      setRect(dropdownRectForElement(el));
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const base = q
      ? options.filter((o) => o.toLowerCase().includes(q))
      : options;
    return base.slice(0, 120);
  }, [query, options]);

  // Virtual item list: entry 0 is the "Default" reset, then every filtered
  // font. A single index tracks which row is keyboard-highlighted.
  // `null` represents the default / reset row.
  const items: Array<string | null> = useMemo(
    () => [null, ...filtered],
    [filtered],
  );

  // Clamp the active index whenever the filter narrows/widens.
  useEffect(() => {
    setActiveIdx((i) => Math.min(i, Math.max(0, items.length - 1)));
  }, [items.length]);

  // Scroll the keyboard-selected row into view.
  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector<HTMLElement>(
      `[data-idx="${activeIdx}"]`,
    );
    el?.scrollIntoView({ block: "nearest" });
  }, [activeIdx, open]);

  const commit = (next: string | null): void => {
    onChange(next);
    setOpen(false);
  };

  const handleKey = (e: React.KeyboardEvent<HTMLInputElement>): void => {
    // While composing (IME), let the input own Enter/Arrows. (#183)
    if (isImeComposing(e)) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIdx((i) => (i + 1 >= items.length ? items.length - 1 : i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const item = items[activeIdx];
      commit(item ?? null);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === "Home") {
      e.preventDefault();
      setActiveIdx(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActiveIdx(items.length - 1);
    }
  };

  // Wraps the picker under the label on a narrow row, like SegmentedRow.
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-5 py-4"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-medium text-ink-900">{label}</div>
        {description && (
          <div className="mt-1 text-xs leading-5 text-ink-500">
            {description}
          </div>
        )}
      </div>
      <button
        ref={buttonRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-[236px] max-w-full shrink-0 items-center justify-between gap-2 rounded-xl border border-paper-300/70 bg-paper-100/80 px-3.5 py-2 text-left text-sm text-ink-900 transition-colors hover:bg-paper-200"
      >
        <span
          className="truncate"
          style={{
            fontFamily: value
              ? `"${value}", ui-monospace, monospace`
              : undefined,
          }}
        >
          {value ?? tr('settings.default2')}
        </span>
        <svg
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className="shrink-0 text-ink-500"
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open &&
        rect &&
        createPortal(
          <div
            id="zen-font-portal"
            className="fixed z-popover flex flex-col overflow-hidden rounded-xl border border-paper-300 bg-paper-100 shadow-float"
            style={{
              left: rect.left,
              top: rect.top,
              bottom: rect.bottom,
              width: rect.width,
              maxHeight: rect.maxHeight,
            }}
          >
            <div className="border-b border-paper-300/60 p-2">
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKey}
                placeholder={tr('settings.searchFonts')}
                className="w-full rounded-lg bg-paper-200 px-2.5 py-2 text-sm text-ink-900 outline-none placeholder:text-ink-400"
              />
            </div>
            <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto py-1">
              <button
                type="button"
                data-idx={0}
                onClick={() => commit(null)}
                onMouseMove={() => setActiveIdx(0)}
                className={[
                  "flex w-full items-center px-3 py-1.5 text-left text-sm",
                  activeIdx === 0
                    ? "bg-paper-200 text-ink-900"
                    : value === null
                      ? "text-ink-900"
                      : "text-ink-700",
                ].join(" ")}
              >
                {tr('settings.default2')}
              </button>
              {filtered.length === 0 ? (
                <div className="px-3 py-4 text-center text-xs text-ink-400">
                  {options.length === 0
                    ? tr('settings.noFontsAvailable')
                    : tr('settings.noFontsMatchYourSearch')}
                </div>
              ) : (
                filtered.map((f, i) => {
                  const idx = i + 1;
                  const isActive = activeIdx === idx;
                  return (
                    <button
                      key={f}
                      type="button"
                      data-idx={idx}
                      onClick={() => commit(f)}
                      onMouseMove={() => setActiveIdx(idx)}
                      className={[
                        "flex w-full items-center px-3 py-1.5 text-left text-sm",
                        isActive
                          ? "bg-paper-200 text-ink-900"
                          : value === f
                            ? "text-ink-900"
                            : "text-ink-800",
                      ].join(" ")}
                      style={{ fontFamily: `"${f}", ui-monospace, monospace` }}
                    >
                      {f}
                    </button>
                  );
                })
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}

function SliderRow({
  label,
  description,
  value,
  min,
  max,
  step,
  unit,
  format,
  settingId,
  onChange,
}: {
  label: string;
  description?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  format?: (v: number) => string;
  settingId?: string;
  onChange: (next: number) => void;
}): JSX.Element {
  const display =
    (format ? format(value) : String(value)) + (unit && !format ? unit : "");
  // Wraps the slider under the label on a narrow row, like SegmentedRow; the
  // track gives way before the value does when a row of its own is too narrow.
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-5 py-4"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-medium text-ink-900">{label}</div>
        {description && (
          <div className="mt-1 text-xs leading-5 text-ink-500">
            {description}
          </div>
        )}
      </div>
      <div className="flex max-w-full shrink-0 items-center gap-3">
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="zen-slider h-1 w-[140px] min-w-0 cursor-pointer appearance-none rounded-full"
        />
        <div className="min-w-[54px] text-right text-sm tabular-nums text-ink-800">
          {display}
        </div>
      </div>
    </div>
  );
}

function NumberRow({
  label,
  description,
  value,
  min,
  max,
  step,
  unit,
  format,
  settingId,
  onChange,
}: {
  label: string;
  description?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  format?: (v: number) => string;
  settingId?: string;
  onChange: (next: number) => void;
}): JSX.Element {
  const display = (format ? format(value) : String(value)) + (unit ?? "");
  const clamp = (n: number): number => Math.min(max, Math.max(min, n));
  return (
    <div
      className="flex items-center justify-between gap-4 px-6 py-3"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="min-w-0">
        <div className="text-sm font-medium text-ink-900">{label}</div>
        {description && (
          <div className="text-xs text-ink-500">{description}</div>
        )}
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => onChange(clamp(+(value - step).toFixed(2)))}
          className="flex h-7 w-7 items-center justify-center rounded-md border border-paper-300 bg-paper-50 text-ink-700 hover:bg-paper-200"
        >
          −
        </button>
        <div className="min-w-[56px] text-center text-sm tabular-nums text-ink-800">
          {display}
        </div>
        <button
          type="button"
          onClick={() => onChange(clamp(+(value + step).toFixed(2)))}
          className="flex h-7 w-7 items-center justify-center rounded-md border border-paper-300 bg-paper-50 text-ink-700 hover:bg-paper-200"
        >
          +
        </button>
      </div>
    </div>
  );
}

/** The tray setting's description, in the platform's own words: macOS keeps
 *  the app alive without windows anyway and calls the tray the menu bar, while
 *  Linux and Windows quit on close and have no Ctrl+Q of their own. */
function keepRunningInTrayDescription(platform: string): string {
  const mac = platform === "darwin";
  return [
    tr('settings.closingTheLastWindowHidesItInstead', {0: mac ? "closing it" : "quitting", 1: mac ? "menu bar" : "system tray"}),
    tr('settings.cloudSyncAndTheQuickCaptureHotkey'),
    mac
      ? tr('settings.quitFromTheIconSMenuOr')
      : tr('settings.quitFromTheIconSMenuOr'),
    tr('settings.ifYourDesktopHasNoTrayOpen'),
  ].join(" ");
}

function ToggleRow({
  label,
  description,
  value,
  settingId,
  onChange,
}: {
  label: string;
  description?: string;
  value: boolean;
  settingId?: string;
  onChange: (next: boolean) => void;
}): JSX.Element {
  return (
    <label
      className="flex cursor-pointer items-center justify-between gap-5 px-5 py-4"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="min-w-0">
        <div className="text-sm font-medium text-ink-900">{label}</div>
        {description && (
          <div className="mt-1 text-xs leading-5 text-ink-500">
            {description}
          </div>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={value}
        onClick={() => onChange(!value)}
        className={[
          "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors",
          value ? "bg-accent" : "bg-paper-300",
        ].join(" ")}
      >
        <span
          className={[
            "inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform",
            value ? "translate-x-4" : "translate-x-0.5",
          ].join(" ")}
        />
      </button>
    </label>
  );
}

/** Slugify a human status name into the id stored in `kanban_statuses` and the
 *  `@status:<id>` token (lower-case, non-alphanumerics to underscores). */
function slugifyStatus(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\d]+/gu, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
}

/** Settings editor for the custom-status Kanban columns. Add, rename, reorder,
 *  and remove columns without touching config.toml by hand; changes are written
 *  straight back to the config file (and the per-vault view override). (#354) */
function KanbanFolderRootRow({ settingId }: { settingId?: string }): JSX.Element {
  useLiveLocale()

  const root = useStore((s) => s.kanbanFolderRoot);
  const setKanbanFolderRoot = useStore((s) => s.setKanbanFolderRoot);
  const [draft, setDraft] = useState(root);
  useEffect(() => {
    setDraft(root);
  }, [root]);
  const commit = (): void => {
    setKanbanFolderRoot(draft);
  };
  return (
    <div className="px-5 py-4" {...settingsSearchTargetProps(settingId)}>
      <div className="text-sm font-medium text-ink-900">{tr('settings.groupByTheFoldersInside')}</div>
      <div className="mt-1 text-xs leading-5 text-ink-500">
        {tr('settings.aFolderPathRelativeToYourNotes')} <code>{tr('settings.projects')}</code>{tr('settings.itsSubfoldersBecomeTheColumnsDeeperNotes')} <code>:folderroot Projects</code>{" "}
        {tr('settings.doesTheSame')} <code>kanban_folder_root</code> {tr('settings.inConfigTomlIsTheFileLevel')}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <input
          type="text"
          value={draft}
          placeholder={tr('settings.projects')}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            }
          }}
          className="w-64 rounded-md border border-paper-300 bg-paper-50 px-2.5 py-1.5 text-sm text-ink-900 outline-none focus:border-accent"
        />
        {root && (
          <Button variant="secondary" size="sm" onClick={() => setKanbanFolderRoot("")}>
            {tr('settings.clear')}
          </Button>
        )}
      </div>
    </div>
  );
}

function KanbanStatusesRow({ settingId }: { settingId?: string }): JSX.Element {
  useLiveLocale()

  const statuses = useStore((s) => s.kanbanStatuses);
  const setKanbanStatuses = useStore((s) => s.setKanbanStatuses);
  const [rows, setRows] = useState<string[]>(statuses);
  const [draft, setDraft] = useState("");
  useEffect(() => {
    setRows(statuses);
  }, [statuses]);

  const commit = (next: string[]): void => {
    const cleaned: string[] = [];
    for (const raw of next) {
      const id = slugifyStatus(raw);
      if (id && !cleaned.includes(id)) cleaned.push(id);
    }
    setRows(cleaned);
    setKanbanStatuses(cleaned);
  };
  const addDraft = (): void => {
    const id = slugifyStatus(draft);
    if (!id) return;
    setDraft("");
    commit([...rows, id]);
  };
  const removeAt = (i: number): void => commit(rows.filter((_, k) => k !== i));
  const moveAt = (i: number, dir: -1 | 1): void => {
    const j = i + dir;
    if (j < 0 || j >= rows.length) return;
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    commit(next);
  };

  return (
    <div className="px-5 py-4" {...settingsSearchTargetProps(settingId)}>
      <div className="text-sm font-medium text-ink-900">
        {tr('settings.customKanbanStatuses')}
      </div>
      <div className="mt-1 text-xs leading-5 text-ink-500">
        {tr('settings.theColumnsForTheTasksKanbanCustom')}
      </div>
      <div className="mt-3 space-y-2">
        {rows.length === 0 && (
          <div className="rounded-md border border-dashed border-paper-300 px-3 py-2 text-xs text-ink-500">
            {tr('settings.noStatusesYetAddYourFirstColumn')}
          </div>
        )}
        {rows.map((id, i) => (
          <div key={i} className="flex items-center gap-2">
            <input
              value={rows[i]}
              onChange={(e) => {
                const next = [...rows];
                next[i] = e.target.value;
                setRows(next);
              }}
              onBlur={() => commit(rows)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commit(rows);
                }
              }}
              aria-label={tr('settings.status0', {0: i + 1})}
              className="min-w-0 flex-1 rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1.5 text-sm text-ink-900 outline-none focus:border-accent/60"
            />
            <button
              type="button"
              onClick={() => moveAt(i, -1)}
              disabled={i === 0}
              aria-label={tr('settings.moveUp')}
              className="rounded-md px-2 py-1 text-xs text-ink-500 hover:bg-paper-200 disabled:opacity-40"
            >
              ↑
            </button>
            <button
              type="button"
              onClick={() => moveAt(i, 1)}
              disabled={i === rows.length - 1}
              aria-label={tr('settings.moveDown')}
              className="rounded-md px-2 py-1 text-xs text-ink-500 hover:bg-paper-200 disabled:opacity-40"
            >
              ↓
            </button>
            <button
              type="button"
              onClick={() => removeAt(i)}
              aria-label={tr('settings.removeStatus')}
              className="rounded-md px-2 py-1 text-xs text-ink-500 hover:bg-rose-500/15 hover:text-rose-400"
            >
              {tr('settings.remove')}
            </button>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addDraft();
            }
          }}
          placeholder={tr('settings.newStatusEGInProgress')}
          aria-label={tr('settings.newStatusName')}
          data-kanban-status-input=""
          className="min-w-0 flex-1 rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1.5 text-sm text-ink-900 outline-none focus:border-accent/60"
        />
        <button
          type="button"
          onClick={addDraft}
          className="shrink-0 rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:opacity-90"
        >
          {tr('settings.addStatus')}
        </button>
      </div>
    </div>
  );
}

const NO_TASKS_FOLDERS: string[] = [];

/** Settings editor for one of the vault's two Tasks folder lists: the Task
 *  folders that narrow Tasks to themselves (`tasks.includedFolders`, #962) and
 *  the folders kept out (`tasks.excludedFolders`, #458). The sidebar folder
 *  context menu is the primary way in; this list is where entries are
 *  reviewed, removed, or typed by hand. Saved to vault.json, so it travels with
 *  the vault and applies to every runtime. */
function TasksFolderListRow({
  list,
  settingId,
}: {
  list: "includedFolders" | "excludedFolders";
  settingId?: string;
}): JSX.Element {
  useLiveLocale()

  const folders = useStore(
    (s) => s.vaultSettings.tasks?.[list] ?? NO_TASKS_FOLDERS,
  );
  const toggle = useStore((s) =>
    list === "includedFolders"
      ? s.toggleTasksIncludedFolder
      : s.toggleTasksExcludedFolder,
  );
  const [draft, setDraft] = useState("");
  const included = list === "includedFolders";

  const addDraft = (): void => {
    const cleaned = normalizeTasksExcludedFolder(draft);
    if (!cleaned || folders.includes(cleaned)) return;
    setDraft("");
    void toggle(cleaned);
  };

  return (
    <div className="px-5 py-4" {...settingsSearchTargetProps(settingId)}>
      <div className="text-sm font-medium text-ink-900">
        {included ? tr('settings.taskFolders') : tr('settings.foldersExcludedFromTasks')}
      </div>
      <div className="mt-1 text-xs leading-5 text-ink-500">
        {included ? (
          <>
            {tr('settings.whenThisListsFoldersOnlyTheNotes')}
          </>
        ) : (
          <>
            {tr('settings.notesInTheseFoldersNeverFeedThe')}
          </>
        )}{" "}
        {tr('settings.savedInTheVaultItselfSoThe')}
      </div>
      <div className="mt-3 space-y-2">
        {folders.length === 0 && (
          <div className="rounded-md border border-dashed border-paper-300 px-3 py-2 text-xs text-ink-500">
            {included
              ? tr('settings.noTaskFoldersTasksComeFromThe')
              : tr('settings.noFoldersExcludedReadingListsAndMedia')}
          </div>
        )}
        {folders.map((relDir) => (
          <div key={relDir} className="flex items-center gap-2">
            <div className="min-w-0 flex-1 truncate rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1.5 font-mono text-xs text-ink-900">
              {relDir}
            </div>
            <button
              type="button"
              onClick={() => void toggle(relDir)}
              aria-label={
                included
                  ? tr('settings.stopUsing0AsATaskFolder', {0: relDir})
                  : tr('settings.include0InTasksAgain', {0: relDir})
              }
              className="rounded-md px-2 py-1 text-xs text-ink-500 hover:bg-rose-500/15 hover:text-rose-400"
            >
              {tr('settings.remove')}
            </button>
          </div>
        ))}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              addDraft();
            }
          }}
          placeholder={
            included
              ? tr('settings.folderPathEGTasks')
              : tr('settings.folderPathEGInboxBooks')
          }
          aria-label={
            included
              ? tr('settings.folderPathToUseAsATask')
              : tr('settings.folderPathToExcludeFromTasks')
          }
          className="min-w-0 flex-1 rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1.5 text-sm text-ink-900 outline-none focus:border-accent/60"
        />
        <button
          type="button"
          onClick={addDraft}
          className="shrink-0 rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white hover:opacity-90"
        >
          {included ? tr('settings.addTaskFolder') : tr('settings.excludeFolder')}
        </button>
      </div>
    </div>
  );
}

/** Settings editor for the vault's `typstPreambles.folder` name (#562).
 *  The folder does double duty: its notes are the Typst preambles, and they
 *  are the notes every tag scanner skips, because `#let vec(x) = …` is a Typst
 *  variable rather than a tag. Renaming it therefore moves both at once, which
 *  is the way out for a vault that keeps ordinary tagged notes in a folder it
 *  happens to have called `typst`. Saved to vault.json, so it travels with the
 *  vault and applies on every runtime. */
function TypstPreambleFolderRow({
  settingId,
}: {
  settingId?: string;
}): JSX.Element {
  useLiveLocale()

  const stored = useStore((s) => s.vaultSettings.typstPreambles?.folder);
  const setTypstPreambleFolder = useStore((s) => s.setTypstPreambleFolder);
  const effective = resolveTypstPreambleFolder(stored);
  const [draft, setDraft] = useState(effective);
  // Someone else (another window, a hand edit of vault.json) can move the
  // folder while this row is mounted; follow it rather than showing a stale
  // name the user never typed.
  useEffect(() => {
    setDraft(effective);
  }, [effective]);

  const commit = (): void => {
    const cleaned = normalizeTypstPreambleFolder(draft);
    if (!cleaned) {
      setDraft(effective);
      return;
    }
    void setTypstPreambleFolder(cleaned);
  };

  return (
    <div className="px-5 py-4" {...settingsSearchTargetProps(settingId)}>
      <div className="text-sm font-medium text-ink-900">
        {tr('settings.typstPreambleFolder')}
      </div>
      <div className="mt-1 text-xs leading-5 text-ink-500">
        {tr('settings.notesInThisFolderArePreamblesAnd')}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            }
            if (e.key === "Escape") {
              e.preventDefault();
              setDraft(effective);
            }
          }}
          onBlur={commit}
          placeholder={TYPST_PREAMBLE_FOLDER}
          aria-label={tr('settings.typstPreambleFolderName')}
          className="min-w-0 flex-1 rounded-md border border-paper-300 bg-paper-100 px-2.5 py-1.5 font-mono text-sm text-ink-900 outline-none focus:border-accent/60"
        />
        {effective !== TYPST_PREAMBLE_FOLDER && (
          <button
            type="button"
            onClick={() => void setTypstPreambleFolder(TYPST_PREAMBLE_FOLDER)}
            className="shrink-0 rounded-md px-2 py-1 text-xs text-ink-500 hover:bg-paper-200"
          >
            {tr('settings.reset2')}
          </button>
        )}
      </div>
    </div>
  );
}

function SegmentedRow<T extends string>({
  label,
  description,
  value,
  options,
  settingId,
  onChange,
}: {
  label: string;
  description?: string;
  value: T;
  options: { value: T; label: string }[];
  settingId?: string;
  onChange: (next: T) => void;
}): JSX.Element {
  // The options wrap under the label when the row is too narrow, as the
  // Vault Location buttons do (#871), and wrap within themselves when even
  // a row of their own is too narrow. On one unwrapping line, three long
  // options in a tablet-width or minimum-width Settings pane squeezed the
  // label and description to one word per line, and ran past the card.
  return (
    <div
      className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3 px-5 py-4"
      {...settingsSearchTargetProps(settingId)}
    >
      <div className="min-w-0 flex-1 basis-56">
        <div className="text-sm font-medium text-ink-900">{label}</div>
        {description && (
          <div className="mt-1 text-xs leading-5 text-ink-500">
            {description}
          </div>
        )}
      </div>
      <div className="inline-flex max-w-full shrink-0 flex-wrap rounded-xl border border-paper-300/70 bg-paper-100/75 p-1">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            className={[
              "rounded-lg px-3 py-1.5 text-xs transition-colors",
              value === option.value
                ? "bg-paper-50 text-ink-900 shadow-sm"
                : "text-ink-600 hover:text-ink-900",
            ].join(" ")}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function CliSettings(): JSX.Element {
  useLiveLocale()

  const [status, setStatus] = useState<CliInstallStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const next = await window.zen.cliGetStatus();
      setStatus(next);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onInstall = async (repairToken?: string): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await window.zen.cliInstall(repairToken ? { repairToken } : undefined);
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const onUninstall = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await window.zen.cliUninstall();
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const copyToClipboard = (text: string): void => {
    window.zen.clipboardWriteText(text);
  };

  if (status == null) {
    return (
      <div className="space-y-6">
        <Section
          title={tr('settings.commandLineTool')}
          description={tr('settings.installTheZnShellCommandForTerminal')}
          settingId="zen-command-line-tool"
        >
          <InlineNote>{tr('settings.checkingInstallStatus')}</InlineNote>
        </Section>
      </div>
    );
  }

  if (!status.supportedPlatform) {
    return (
      <div className="space-y-6">
        <Section
          title={tr('settings.commandLineTool')}
          description={tr('settings.installTheZnShellCommandForTerminal')}
          settingId="zen-command-line-tool"
        >
          <InlineNote>
            {status.reason ?? tr('settings.notSupportedOnThisPlatformYet')}
          </InlineNote>
        </Section>
      </div>
    );
  }

  const installed = status.installedAt != null;
  const ours = status.installedByThisApp;
  const chip = status.repair
    ? { label: tr('settings.needsRepair'), tone: "warn" as const }
    : installed
      ? ours
        ? { label: tr('settings.installed'), tone: "ok" as const }
        : { label: tr('settings.externalInstall'), tone: "warn" as const }
      : { label: tr('settings.notInstalled'), tone: "off" as const };

  const isUnavailable = !status.available;

  return (
    <div className="space-y-6">
      <Section
        title={tr('settings.commandLineTool')}
        description={
          status.runtime === "go"
            ? tr('settings.useZnForScriptsNoteCaptureAnd')
            : tr('settings.useZnToCaptureSearchAndEdit')
        }
        settingId="zen-command-line-tool"
      >
        <div className="flex flex-col gap-3 px-5 py-4">
          <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="text-sm font-medium text-ink-900">zn</span>
                <span
                  className={[
                    "rounded-full border px-2 py-0.5 text-2xs font-medium uppercase tracking-[0.14em]",
                    statusChipClass(chip.tone),
                  ].join(" ")}
                >
                  {chip.label}
                </span>
              </div>
              <div className="mt-1 text-xs leading-5 text-ink-500">
                {status.repair
                  ? tr('settings.thisShortcutPointsToAnAppLocation')
                  : installed && ours
                    ? status.runtime === "go"
                      ? tr('settings.activeRunZnTuiToOpenThe')
                      : tr('settings.activeRunZnHelpFromAnyTerminal')
                    : installed && !ours
                      ? tr('settings.thisInstallationIsManagedOutsideZenNotesKeep')
                      : status.requiresSudo
                        ? tr('settings.installsZnAt0AdministratorAccessIs', {0: status.defaultTarget})
                        : tr('settings.installsZnAt0', {0: status.defaultTarget})}
              </div>
              {status.repair && (
                <div className="mt-2 space-y-1 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs leading-5 text-ink-700">
                  <div className="font-medium">{tr('settings.repairThisShortcut')}</div>
                  <div>
                    {tr('settings.previousTarget')}{" "}
                    <code className="break-all font-mono">
                      {status.repair.oldTarget}
                    </code>
                  </div>
                  <div>
                    {tr('settings.newTarget')}{" "}
                    <code className="break-all font-mono">
                      {status.repair.newTarget}
                    </code>
                  </div>
                  <div className="text-ink-500">
                    {tr('settings.thePreviousTargetWillBeSavedIn')}{" "}
                    <code className="break-all font-mono">
                      {status.repair.backupPath}
                    </code>
                    .
                  </div>
                </div>
              )}
              {status.runtimeVersion && ours && (
                <div className="mt-1 text-xs text-ink-500">
                  {tr('settings.installedVersion')} {status.runtimeVersion}
                </div>
              )}
              {status.runtimeError && (
                <div className="mt-1.5 text-xs leading-5 text-amber-500">
                  {status.runtimeError}
                  {installed ? " Your existing CLI remains available." : ""}
                </div>
              )}
              {status.reason && (
                <div className="mt-1.5 text-xs leading-5 text-amber-500">
                  {status.reason}
                </div>
              )}
              {!installed && status.pathHint && (
                <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs leading-5 text-ink-700">
                  <div className="font-medium text-amber-600">
                    {status.defaultTarget.replace(/\/[^/]+$/, "")} {tr('settings.isNotOnYourPATH')}
                  </div>
                  <div className="mt-1 text-ink-500">
                    {tr('settings.afterInstallRunThisOnceSoYour')}{" "}
                    <code className="font-mono">zn</code>:
                  </div>
                  <div className="mt-1.5 flex items-center gap-2">
                    <code className="min-w-0 flex-1 break-all rounded-md bg-paper-100/80 px-2 py-1 font-mono text-xs text-ink-900">
                      {status.pathHint}
                    </code>
                    <button
                      type="button"
                      onClick={() => copyToClipboard(status.pathHint ?? "")}
                      className="shrink-0 rounded-md border border-paper-300/70 bg-paper-100/80 px-2 py-1 text-xs font-medium text-ink-700 hover:bg-paper-200"
                    >
                      {tr('settings.copy')}
                    </button>
                  </div>
                </div>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {status.repair && (
                <Button
                  size="sm"
                  onClick={() => void onInstall(status.repair?.token)}
                  disabled={busy || isUnavailable}
                >
                  {busy ? tr('settings.repairing') : tr('settings.repairShortcut')}
                </Button>
              )}
              {installed && ours && status.runtimeError && (
                <Button
                  size="sm"
                  onClick={() => void onInstall()}
                  disabled={busy}
                >
                  {tr('settings.repair')}
                </Button>
              )}
              {installed && !status.repair ? (
                <button
                  type="button"
                  onClick={() => void onUninstall()}
                  disabled={busy || (installed && !ours)}
                  className={[
                    "rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors",
                    busy || (installed && !ours)
                      ? "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400"
                      : "border-paper-300/70 bg-paper-100/80 text-ink-700 hover:bg-paper-200",
                  ].join(" ")}
                >
                  {busy ? tr('settings.working') : tr('settings.uninstall')}
                </button>
              ) : !installed ? (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void onInstall()}
                  disabled={busy || isUnavailable}
                >
                  {busy ? tr('settings.installing2') : tr('settings.install')}
                </Button>
              ) : null}
            </div>
          </div>
          {error && (
            <div role="alert" className="text-xs text-ink-900">
              {tr('settings.somethingWentWrong')} {error}
            </div>
          )}
          <div className="flex items-center gap-2 border-t border-paper-300/45 pt-2 text-xs text-ink-500">
            <span className="text-2xs font-medium uppercase tracking-[0.14em] text-ink-400">
              {tr('settings.path')}
            </span>
            <code className="min-w-0 flex-1 break-all rounded-md bg-paper-100/80 px-2 py-1 font-mono text-xs text-ink-800">
              {status.installedAt ?? status.defaultTarget}
            </code>
            <button
              type="button"
              onClick={() =>
                copyToClipboard(status.installedAt ?? status.defaultTarget)
              }
              className="shrink-0 rounded-md border border-paper-300/70 bg-paper-100/80 px-2 py-1 text-xs font-medium text-ink-700 hover:bg-paper-200"
            >
              {tr('settings.copy')}
            </button>
          </div>
        </div>
      </Section>

      {status.runtime === "go" && installed && ours && <CliUpdatesSection />}

      <RaycastExtensionSettings
        cliInstalled={installed && !status.repair}
        copyToClipboard={copyToClipboard}
      />

      <Section
        title={tr('settings.quickReference')}
        description={tr('settings.aHandfulOfTheMostUsefulCommands')}
        settingId="cli-quick-reference"
      >
        <div className="space-y-2 px-5 py-4 font-mono text-xs leading-6 text-ink-800">
          {status.runtime === "go" && <div>zn tui</div>}
          <div>zn list --tag idea</div>
          <div>zn read "inbox/Project.md"</div>
          <div>zn read --path "hellointerview/system design.md"</div>
          <div>echo "hello" | zn capture</div>
          <div>zn append daily.md --body "- talked to alice"</div>
          <div>zn search "deadline" --json | jq .</div>
          <div>zn mcp # used by Claude Code/Desktop/Codex</div>
        </div>
      </Section>

    </div>
  );
}

/**
 * The desktop-managed zn updates itself from signed ZenNotes/tui releases, so
 * a CLI fix ships without a ZenNotes release. This shows which version runs,
 * which one this build carries as its floor, and the result of the last check.
 */
function CliUpdatesSection(): JSX.Element | null {
  useLiveLocale()

  const [update, setUpdate] = useState<CliUpdateState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void window.zen
      .cliUpdateGetState?.()
      .then((next) => {
        if (!cancelled) setUpdate(next);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // A scheduled check can start or finish while this page is open.
  useEffect(() => window.zen.onCliUpdateState?.((next) => setUpdate(next)), []);

  if (!update?.supported || !window.zen.cliUpdateCheck) return null;

  const check = async (install: boolean): Promise<void> => {
    setBusy(true);
    try {
      const next = await window.zen.cliUpdateCheck?.({ install });
      if (next) setUpdate(next);
    } finally {
      setBusy(false);
    }
  };

  const setAutoUpdate = async (enabled: boolean): Promise<void> => {
    const next = await window.zen.cliSetAutoUpdate?.(enabled);
    if (next) setUpdate(next);
  };

  const checking = busy || update.phase === "checking";
  const ahead =
    update.bundledVersion != null &&
    update.installedVersion != null &&
    update.bundledVersion !== update.installedVersion;

  return (
    <Section
      title={tr('settings.updates')}
      description={tr('settings.zennotesInstallsNewZnReleasesItselfSo')}
      settingId="cli-updates"
    >
      <ToggleRow
        label={tr('settings.updateZnAutomatically')}
        description={tr('settings.checksOnceADayAndInstallsNewer')}
        value={update.autoUpdate}
        settingId="cli-auto-update"
        onChange={(next) => void setAutoUpdate(next)}
      />
      <div className="flex items-start justify-between gap-4 px-5 py-4">
        <div className="min-w-0 text-xs leading-5 text-ink-500">
          <div
            className="text-sm font-medium text-ink-900"
            data-cli-update-installed
          >
            zn {update.installedVersion ?? "not set up yet"}
          </div>
          {ahead && (
            <div>{tr('settings.thisCopyOfZenNotesShipsZn')} {update.bundledVersion}.</div>
          )}
          {update.message && (
            <div
              data-cli-update-message
              className={update.phase === "error" ? "text-amber-500" : undefined}
            >
              {update.message}
            </div>
          )}
          {update.lastCheckedAt != null && (
            <div>
              {tr('settings.lastChecked')}{" "}
              {new Date(update.lastCheckedAt).toLocaleString(undefined, {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {update.phase === "available" && !update.autoUpdate && (
            <Button
              variant="primary"
              size="sm"
              onClick={() => void check(true)}
              disabled={checking}
            >
              {tr('settings.installZn')} {update.availableVersion}
            </Button>
          )}
          <Button
            size="sm"
            onClick={() => void check(update.autoUpdate)}
            disabled={checking}
            data-cli-update-check
          >
            {checking ? tr('settings.checking') : tr('settings.checkForUpdates')}
          </Button>
        </div>
      </div>
    </Section>
  );
}

function RaycastExtensionSettings({
  cliInstalled,
  copyToClipboard,
}: {
  cliInstalled: boolean;
  copyToClipboard: (text: string) => void;
}): JSX.Element {
  useLiveLocale()

  const [status, setStatus] = useState<RaycastExtensionStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const next = await window.zen.raycastGetStatus();
      setStatus(next);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onInstall = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      const next = await window.zen.raycastInstall();
      setStatus(next);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (status == null) {
    return (
      <Section
        title={tr('settings.raycastExtension')}
        description={tr('settings.installTheZenNotesRaycastExtensionLocallyFrom')}
        settingId="raycast-extension"
      >
        <InlineNote>{tr('settings.checkingRaycastStatus')}</InlineNote>
      </Section>
    );
  }

  const chip = raycastStatusChip(status, cliInstalled);
  const installDisabled = busy || !cliInstalled || !status.available;
  const installLabel = busy
    ? tr('settings.installing2')
    : status.installed
      ? status.upToDate
        ? tr('settings.reinstall')
        : tr('settings.update')
      : tr('settings.install');
  const detail = raycastStatusDetail(status, cliInstalled);
  const toolchainDetail = [
    `Raycast ${status.raycastInstalled ? "found" : "missing"}`,
    `Node ${status.nodeVersion ?? "missing"}`,
    `npm ${status.npmVersion ?? "missing"}`,
  ].join(" · ");

  return (
    <Section
      title={tr('settings.raycastExtension')}
      description={tr('settings.installTheZenNotesRaycastExtensionLocallyFrom')}
      settingId="raycast-extension"
    >
      <div className="flex flex-col gap-3 px-5 py-4">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-sm font-medium text-ink-900">
                {tr('settings.zennotesForRaycast')}
              </span>
              <span
                className={[
                  "rounded-full border px-2 py-0.5 text-2xs font-medium uppercase tracking-[0.14em]",
                  statusChipClass(chip.tone),
                ].join(" ")}
              >
                {chip.label}
              </span>
            </div>
            <div className="mt-1 text-xs leading-5 text-ink-500">{detail}</div>
            <div className="mt-1 text-xs leading-5 text-ink-400">
              {toolchainDetail}
            </div>
            {!cliInstalled && (
              <div className="mt-1.5 text-xs leading-5 text-amber-500">
                {tr('settings.installThe')} <code className="font-mono">zen</code> {tr('settings.cliAboveFirstTheRaycastCommandCalls')}
              </div>
            )}
            {cliInstalled && status.reason && (
              <div className="mt-1.5 text-xs leading-5 text-amber-500">
                {status.reason}
              </div>
            )}
          </div>
          <Button
            variant="primary"
            size="sm"
            onClick={() => void onInstall()}
            disabled={installDisabled}
            className="shrink-0"
          >
            {installLabel}
          </Button>
        </div>

        <div className="flex items-center gap-2 border-t border-paper-300/45 pt-2 text-xs text-ink-500">
          <span className="text-2xs font-medium uppercase tracking-[0.14em] text-ink-400">
            {tr('settings.localCopy')}
          </span>
          <code className="min-w-0 flex-1 break-all rounded-md bg-paper-100/80 px-2 py-1 font-mono text-xs text-ink-800">
            {status.extensionPath}
          </code>
          <button
            type="button"
            onClick={() => copyToClipboard(status.extensionPath)}
            className="shrink-0 rounded-md border border-paper-300/70 bg-paper-100/80 px-2 py-1 text-xs font-medium text-ink-700 hover:bg-paper-200"
          >
            {tr('settings.copy')}
          </button>
        </div>
      </div>

      {error && (
        <InlineNote>
          <span className="text-ink-900">{tr('settings.somethingWentWrong')}</span> {error}
        </InlineNote>
      )}
    </Section>
  );
}

function raycastStatusChip(
  status: RaycastExtensionStatus,
  cliInstalled: boolean,
): { label: string; tone: "ok" | "warn" | "off" } {
  if (!status.supportedPlatform) return { label: tr('settings.notSupported'), tone: "off" };
  if (status.installed && status.upToDate)
    return { label: tr('settings.installed'), tone: "ok" };
  if (status.installed && !status.upToDate)
    return { label: tr('settings.updateAvailable'), tone: "warn" };
  if (status.available && cliInstalled) return { label: tr('settings.ready'), tone: "off" };
  return { label: tr('settings.notReady'), tone: "off" };
}

function raycastStatusDetail(
  status: RaycastExtensionStatus,
  cliInstalled: boolean,
): string {
  if (!status.supportedPlatform) {
    return status.reason ?? tr('settings.raycastExtensionsAreAvailableOnMacOSOnly');
  }
  if (status.installed && status.upToDate) {
    return tr('settings.installedLocallySearchForSearchNotesIn');
  }
  if (status.installed) {
    return tr('settings.aLocalCopyExistsFromZenNotes0', {0: status.installedVersion ?? "an older version", 1: status.bundledVersion});
  }
  if (!cliInstalled) {
    return tr('settings.theExtensionCanBeInstalledAfterThe');
  }
  if (!status.available) {
    return status.reason ?? tr('settings.localInstallationIsNotAvailableYet');
  }
  return tr('settings.copiesTheBundledExtensionIntoAppData');
}

function McpSettings(): JSX.Element {
  useLiveLocale()

  const [statuses, setStatuses] = useState<McpClientStatus[] | null>(null);
  const [runtime, setRuntime] = useState<McpServerRuntime | null>(null);
  const [busyId, setBusyId] = useState<McpClientId | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showCommand, setShowCommand] = useState(false);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const [s, r] = await Promise.all([
        window.zen.mcpGetStatuses(),
        window.zen.mcpGetRuntime(),
      ]);
      setStatuses(s);
      setRuntime(r);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const onInstall = async (id: McpClientId): Promise<void> => {
    setBusyId(id);
    try {
      await window.zen.mcpInstall(id);
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const onUninstall = async (id: McpClientId): Promise<void> => {
    setBusyId(id);
    try {
      await window.zen.mcpUninstall(id);
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  const copy = (text: string): void => {
    window.zen.clipboardWriteText(text);
  };

  const commandPreview = runtime
    ? `${runtime.command} ${runtime.args.map((a) => (a.includes(" ") ? `"${a}"` : a)).join(" ")}`
    : tr('settings.checking');
  const entryMissing = runtime !== null && runtime.entryPath == null;

  const serverStatusLabel =
    runtime == null ? tr('settings.checking') : entryMissing ? tr('settings.notBuilt') : tr('settings.ready');
  const serverStatusTone =
    runtime == null ? "off" : entryMissing ? "warn" : "ok";
  const serverStatusClass = statusChipClass(serverStatusTone);

  // The web client has no MCP runtime to describe and nothing to install
  // into; say so instead of rendering controls that cannot work (#672).
  if (runtime?.unavailableReason) {
    return (
      <div className="space-y-6">
        <Section
          title={tr('settings.server')}
          description="MCP integrations are set up from the ZenNotes desktop app."
          settingId="mcp-server"
        >
          <div className="px-5 py-4">
            <div className="flex items-center gap-2">
              <span
                className={[
                  "rounded-full border px-2 py-0.5 text-2xs font-medium uppercase tracking-[0.14em]",
                  statusChipClass("off"),
                ].join(" ")}
              >
                {tr('settings.desktopOnly')}
              </span>
            </div>
            <p className="mt-3 text-xs leading-5 text-ink-600">
              {runtime.unavailableReason}
            </p>
          </div>
        </Section>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Section
        title={tr('settings.server')}
        description={tr('settings.zennotesBundlesALocalMCPServerThat2')}
        settingId="mcp-server"
      >
        <div className="px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span
                className={[
                  "rounded-full border px-2 py-0.5 text-2xs font-medium uppercase tracking-[0.14em]",
                  serverStatusClass,
                ].join(" ")}
              >
                {serverStatusLabel}
              </span>
              <span className="text-xs text-ink-500">
                {runtime == null
                  ? tr('settings.queryingRuntime')
                  : entryMissing
                    ? tr('settings.runNpmRunBuildSoInstallersHave')
                    : tr('settings.entryScriptCompiledInstallAClientBelow')}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowCommand((open) => !open)}
              className="rounded-lg border border-paper-300/70 bg-paper-100/80 px-3 py-1.5 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
            >
              {showCommand ? tr('settings.hideCommand') : tr('settings.showCommand')}
            </button>
          </div>
          {showCommand && (
            <div className="mt-3 flex items-start gap-2">
              <code className="min-w-0 flex-1 break-all rounded-lg border border-paper-300/70 bg-paper-50/80 px-3 py-2 font-mono text-xs leading-5 text-ink-900">
                {commandPreview}
              </code>
              <button
                type="button"
                onClick={() => copy(commandPreview)}
                className="shrink-0 rounded-lg border border-paper-300/70 bg-paper-100/80 px-3 py-2 text-xs font-medium text-ink-800 transition-colors hover:bg-paper-200"
              >
                {tr('settings.copy')}
              </button>
            </div>
          )}
        </div>
      </Section>

      <Section
        title={tr('settings.integrations')}
        description={
          tr('settings.pickTheClientsYouWantConnectedTo2')
        }
        settingId="mcp-integrations"
      >
        {statuses == null ? (
          <InlineNote>{tr('settings.checkingIntegrationStatus')}</InlineNote>
        ) : (
          <div className="divide-y divide-paper-300/45">
            {MCP_CLIENTS.map((descriptor) => {
              const status = statuses.find((s) => s.id === descriptor.id);
              if (!status) return null;
              return (
                <McpClientRow
                  key={descriptor.id}
                  title={descriptor.label}
                  description={descriptor.description}
                  status={status}
                  busy={busyId === descriptor.id}
                  entryMissing={entryMissing}
                  onInstall={() => void onInstall(descriptor.id)}
                  onUninstall={() => void onUninstall(descriptor.id)}
                  onCopyConfigPath={() => copy(status.configPath)}
                />
              );
            })}
          </div>
        )}
        {error && (
          <InlineNote>
            <span className="text-ink-900">{tr('settings.somethingWentWrong')}</span> {error}
          </InlineNote>
        )}
      </Section>

      <McpServerTokenSetting />

      <AgentEditReviewSetting />

      <McpInstructionsEditor />
    </div>
  );
}

function UsageCountSetting(): JSX.Element {
  useLiveLocale()

  const usageCount = useStore((s) => s.usageCount);
  const setUsageCount = useStore((s) => s.setUsageCount);
  return (
    <Section title={tr('settings.privacy')} settingId="usage-count">
      <ToggleRow
        label={tr('settings.countThisCopyAnonymously')}
        description={tr('settings.onceWhenZenNotesIsInstalledAndOnce')}
        value={usageCount}
        onChange={setUsageCount}
      />
    </Section>
  );
}

const NO_SERVER_TOKEN: McpServerTokenState = { kind: "none", reason: "local" };

/**
 * Settings → MCP → Server token (#830): lets assistants use the token of the
 * ZenNotes Server the app is on, without a terminal. Main reads the server and
 * the token from its own config and reports only the state of zn's token
 * file, so the token never reaches this page.
 */
function McpServerTokenSetting(): JSX.Element {
  useLiveLocale()

  const [state, setState] = useState<McpServerTokenState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The section is about the server the app is on: ask again when it changes.
  const serverUrl = useStore((s) => s.remoteWorkspaceInfo?.baseUrl ?? null);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      // Desktop only: a bridge without it has no assistants to hand a token to.
      setState((await window.zen.mcpGetServerTokenState?.()) ?? NO_SERVER_TOKEN);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh, serverUrl]);

  const run = async (
    action: () => Promise<McpServerTokenState>,
  ): Promise<void> => {
    setBusy(true);
    try {
      setState(await action());
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const code = (text: string): JSX.Element => (
    <code className="break-all font-mono text-ink-800">{text}</code>
  );

  let body: JSX.Element;
  if (state == null) {
    body = <InlineNote>{tr('settings.checking')}</InlineNote>;
  } else if (state.kind === "none") {
    body = (
      <InlineNote>
        {state.reason === "local"
          ? tr('settings.forAVaultOnAZenNotesServer')
          : tr('settings.thisVaultSZenNotesServerNeedsNo')}
      </InlineNote>
    );
  } else {
    let summary: JSX.Element;
    let detail: React.ReactNode;
    let action: JSX.Element;
    if (state.kind === "missing") {
      summary = (
        <>
          {tr('settings.assistantsCan')}{"\u2019"}{tr('settings.tReach')} {code(state.serverUrl)} {tr('settings.yetTheServerNeedsAnAuthToken')}{"\u2019"}{tr('settings.sSecureStorageWhereTheyCan')}{"\u2019"}{tr('settings.tReadIt')}
        </>
      );
      detail = (
        <>
          {tr('settings.letAssistantsUseItSavesTheToken')}{" "}
          {code(state.credentialsPath)}{tr('settings.theFile')} {code("zn connect")} {tr('settings.writesWhereAnyProgramRunningAsYou')}
        </>
      );
      action = (
        <Button
          variant="primary"
          size="sm"
          disabled={busy}
          onClick={() =>
            void run(async () => (await window.zen.mcpShareServerToken?.()) ?? NO_SERVER_TOKEN)
          }
        >
          {tr('settings.letAssistantsUseIt')}
        </Button>
      );
    } else if (state.kind === "shared") {
      summary = (
        <>
          {tr('settings.assistantsCanReach')} {code(state.serverUrl)}{tr('settings.itsAuthTokenIsSavedIn')} {code(state.credentialsPath)}{tr('settings.whereZnReadsItToo')}
        </>
      );
      detail =
        tr('settings.stopSharingRemovesItFromThatFile');
      action = (
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() =>
            void run(async () => (await window.zen.mcpRemoveServerToken?.()) ?? NO_SERVER_TOKEN)
          }
        >
          {tr('settings.stopSharing')}
        </Button>
      );
    } else if (state.kind === "different") {
      summary = (
        <>
          {code(state.credentialsPath)} {tr('settings.holdsADifferentAuthTokenFor')}{" "}
          {code(state.serverUrl)}{tr('settings.savedBy')} {code("zn connect")} {tr('settings.orBeforeTheServer')}{"\u2019"}{tr('settings.sTokenChanged')}
        </>
      );
      detail =
        tr('settings.ifAssistantsAreTurnedAwayReplaceIt');
      action = (
        <Button
          variant="primary"
          size="sm"
          disabled={busy}
          onClick={() =>
            void run(async () => (await window.zen.mcpShareServerToken?.()) ?? NO_SERVER_TOKEN)
          }
        >
          {tr('settings.replaceIt')}
        </Button>
      );
    } else {
      summary = <>{state.message}</>;
      detail =
        tr('settings.zennotesWonTWriteToItSo');
      action = (
        <Button
          variant="secondary"
          size="sm"
          disabled={busy}
          onClick={() => void refresh()}
        >
          {tr('settings.checkAgain')}
        </Button>
      );
    }
    body = (
      <div className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1.5 text-xs leading-5">
          <p className="text-ink-700">{summary}</p>
          <p className="text-ink-500">{detail}</p>
        </div>
        <div className="shrink-0">{action}</div>
      </div>
    );
  }

  return (
    <Section title={tr('settings.serverToken')} settingId="mcp-server-token">
      {body}
      {error && (
        <InlineNote>
          <span className="text-ink-900">{tr('settings.somethingWentWrong')}</span> {error}
        </InlineNote>
      )}
    </Section>
  );
}

function AgentEditReviewSetting(): JSX.Element {
  useLiveLocale()

  const reviewAgentEdits = useStore((s) => s.reviewAgentEdits);
  const setReviewAgentEdits = useStore((s) => s.setReviewAgentEdits);
  return (
    <Section title={tr('settings.agentEdits')} settingId="review-agent-edits">
      <ToggleRow
        label={tr('settings.reviewAgentEdits')}
        description={tr('settings.whenAnAssistantEditsANoteThrough')}
        value={reviewAgentEdits}
        onChange={setReviewAgentEdits}
      />
    </Section>
  );
}

function McpInstructionsEditor(): JSX.Element {
  useLiveLocale()

  const [payload, setPayload] = useState<McpInstructionsPayload | null>(null);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      const next = await window.zen.mcpGetInstructions();
      setPayload(next);
      setDraft(next.current);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const dirty = payload != null && draft !== payload.current;
  const matchesDefault = payload != null && draft === payload.defaultValue;

  const save = async (): Promise<void> => {
    if (payload == null) return;
    setSaving(true);
    try {
      // Writing the default string clears the override (null) — users
      // who hit "Reset" and then Save get the cleanest possible state.
      const next = matchesDefault ? null : draft;
      const res = await window.zen.mcpSetInstructions(next);
      setPayload(res);
      setDraft(res.current);
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const resetToDefault = (): void => {
    if (!payload) return;
    setDraft(payload.defaultValue);
  };

  const revert = (): void => {
    if (!payload) return;
    setDraft(payload.current);
  };

  return (
    <Section
      title={tr('settings.instructions')}
      description={tr('settings.theSystemPromptZenNotesShipsToAny')}
      settingId="mcp-instructions"
    >
      <div className="space-y-3 px-5 py-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs uppercase tracking-[0.18em] text-ink-500">
            <span>{tr('settings.prompt')}</span>
            {payload?.isCustom ? (
              <span className="rounded-full border border-accent/25 bg-accent/10 px-2 py-0.5 text-2xs font-medium tracking-[0.14em] text-accent">
                {tr('settings.custom')}
              </span>
            ) : (
              <span className="rounded-full border border-paper-300/70 bg-paper-100/85 px-2 py-0.5 text-2xs font-medium tracking-[0.14em] text-ink-500">
                {tr('settings.default2')}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={resetToDefault}
              disabled={payload == null || draft === payload.defaultValue}
              className={[
                "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                payload != null && draft !== payload.defaultValue
                  ? "border-paper-300/70 bg-paper-100/80 text-ink-800 hover:bg-paper-200"
                  : "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400",
              ].join(" ")}
            >
              {tr('settings.resetToDefault')}
            </button>
            <button
              type="button"
              onClick={revert}
              disabled={!dirty}
              className={[
                "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors",
                dirty
                  ? "border-paper-300/70 bg-paper-100/80 text-ink-800 hover:bg-paper-200"
                  : "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400",
              ].join(" ")}
            >
              {tr('settings.revert')}
            </button>
            <Button
              variant="primary"
              size="sm"
              onClick={() => void save()}
              disabled={!dirty || saving}
            >
              {saving ? tr('settings.saving') : tr('settings.save')}
            </Button>
          </div>
        </div>
        <textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          spellCheck={false}
          className="h-[360px] w-full resize-y rounded-xl border border-paper-300/70 bg-paper-50/80 px-3.5 py-3 font-mono text-xs leading-5 text-ink-900 outline-none placeholder:text-ink-400 focus:border-accent/45"
          placeholder={tr('settings.loading')}
        />
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-500">
          <span>
            {tr('settings.savedAt')}{" "}
            <code className="font-mono text-xs text-ink-600">
              {payload?.filePath ?? tr('settings.loading')}
            </code>
          </span>
          <span>
            {draft.length.toLocaleString()} {tr('settings.chars')}{" "}
            {draft.split(/\r?\n/).length} {tr('settings.lines')}
          </span>
        </div>
        {error && (
          <InlineNote>
            <span className="text-ink-900">{tr('settings.somethingWentWrong')}</span> {error}
          </InlineNote>
        )}
      </div>
    </Section>
  );
}

function statusChipClass(tone: "ok" | "warn" | "off"): string {
  if (tone === "ok") return "border-accent/25 bg-accent/10 text-accent";
  if (tone === "warn")
    return "border-amber-500/30 bg-amber-500/10 text-amber-500";
  return "border-paper-300/70 bg-paper-100/85 text-ink-500";
}

function McpClientRow({
  title,
  description,
  status,
  busy,
  entryMissing,
  onInstall,
  onUninstall,
  onCopyConfigPath,
}: {
  title: string;
  description: string;
  status: McpClientStatus;
  busy: boolean;
  entryMissing: boolean;
  onInstall: () => void;
  onUninstall: () => void;
  onCopyConfigPath: () => void;
}): JSX.Element {
  useLiveLocale()

  const chip = status.installed
    ? status.upToDate
      ? { label: tr('settings.installed'), tone: "ok" as const }
      : { label: tr('settings.needsUpdate'), tone: "warn" as const }
    : { label: tr('settings.notInstalled'), tone: "off" as const };

  return (
    <div className="flex flex-col gap-3 px-5 py-4">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-sm font-medium text-ink-900">{title}</span>
            <span
              className={[
                "rounded-full border px-2 py-0.5 text-2xs font-medium uppercase tracking-[0.14em]",
                statusChipClass(chip.tone),
              ].join(" ")}
            >
              {chip.label}
            </span>
          </div>
          <div className="mt-1 text-xs leading-5 text-ink-500">
            {description}
          </div>
          {status.note && (
            <div className="mt-1.5 text-xs leading-5 text-ink-500">
              {status.note}
            </div>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {status.installed ? (
            <>
              {!status.upToDate && (
                <button
                  type="button"
                  onClick={onInstall}
                  disabled={busy || entryMissing}
                  className={[
                    "rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors",
                    busy || entryMissing
                      ? "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400"
                      : "border-accent/30 bg-accent/15 text-accent hover:bg-accent/25",
                  ].join(" ")}
                >
                  {tr('settings.update')}
                </button>
              )}
              <button
                type="button"
                onClick={onUninstall}
                disabled={busy}
                className={[
                  "rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors",
                  busy
                    ? "cursor-not-allowed border-paper-300/60 bg-paper-100/45 text-ink-400"
                    : "border-paper-300/70 bg-paper-100/80 text-ink-700 hover:bg-paper-200",
                ].join(" ")}
              >
                {tr('settings.uninstall')}
              </button>
            </>
          ) : (
            <Button
              variant="primary"
              size="sm"
              onClick={onInstall}
              disabled={busy || entryMissing}
            >
              {busy ? tr('settings.installing2') : tr('settings.install')}
            </Button>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2 border-t border-paper-300/45 pt-2 text-xs text-ink-500">
        <span className="text-2xs font-medium uppercase tracking-[0.14em] text-ink-400">
          {tr('settings.config')}
        </span>
        <code
          className="min-w-0 flex-1 truncate font-mono text-xs text-ink-600"
          title={status.configPath}
        >
          {status.configPath}
        </code>
        <button
          type="button"
          onClick={onCopyConfigPath}
          className="shrink-0 rounded-md border border-paper-300/70 bg-paper-100/80 px-2 py-0.5 text-2xs font-medium text-ink-700 transition-colors hover:bg-paper-200"
        >
          {tr('settings.copy')}
        </button>
      </div>
    </div>
  );
}
