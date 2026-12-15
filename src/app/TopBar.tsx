import { useReactFlow } from "@xyflow/react";
import {
  Bot,
  Download,
  FileText,
  FolderOpen,
  ImageDown,
  Import,
  LayoutGrid,
  Maximize2,
  MousePointer2,
  Redo2,
  Save,
  SaveAll,
  Scan,
  SquarePlus,
  StickyNote,
  Undo2,
  Waypoints,
} from "lucide-react";
import type { ReactNode } from "react";
import { useChatStore } from "../agent/chatStore";
import type { NameMode } from "../bindings/NameMode";
import { AppLogo } from "../components/AppLogo";
import { LanguageToggle } from "../components/LanguageToggle";
import { ThemeToggle } from "../components/ThemeToggle";
import { useT } from "../i18n";
import { canvasAspect } from "../model/layout";
import { nameModeOf, useDiagramStore } from "../model/store";
import {
  commitPendingInput,
  modKey,
  openFile,
  openImport,
  saveFile,
  useAddNote,
  useAddTable,
  useExportImage,
} from "./actions";

export function TopBar() {
  const t = useT();
  const tb = t.topBar;
  const document = useDiagramStore((s) => s.document);
  const fileName = useDiagramStore((s) => s.fileName);
  const dirty = useDiagramStore((s) => s.dirty);
  const tool = useDiagramStore((s) => s.tool);
  const setTool = useDiagramStore((s) => s.setTool);
  const canUndo = useDiagramStore((s) => s.past.length > 0);
  const canRedo = useDiagramStore((s) => s.future.length > 0);
  const undo = useDiagramStore((s) => s.undo);
  const redo = useDiagramStore((s) => s.redo);
  const setNameMode = useDiagramStore((s) => s.setNameMode);
  const openExport = useDiagramStore((s) => s.openExport);
  const arrange = useDiagramStore((s) => s.arrange);
  const setFullscreen = useDiagramStore((s) => s.setFullscreen);
  const hasTables = document.tables.length > 0;
  const addTable = useAddTable();
  const addNote = useAddNote();
  const exportImage = useExportImage();
  const { fitView } = useReactFlow();
  const nameMode = nameModeOf(document);
  const agentOpen = useChatStore((s) => s.open);
  const agentRunning = useChatStore((s) => s.running);
  const setAgentOpen = useChatStore((s) => s.setOpen);

  return (
    <header className="flex h-11 items-center gap-3 border-b border-line bg-surface px-3">
      <div className="flex w-[236px] shrink-0 items-center gap-2 max-[1200px]:w-auto">
        <AppLogo size={22} />
        <span className="text-[13px] font-semibold">ERD Studio</span>
      </div>

      <div className="flex items-center gap-0.5 rounded-lg border border-line bg-field p-0.5">
        <ToolButton
          icon={<MousePointer2 size={14} />}
          label={tb.select}
          active={tool === "select"}
          onClick={() => setTool("select")}
        />
        <ToolButton icon={<SquarePlus size={14} />} label={tb.addTable} onClick={addTable} />
        <ToolButton
          icon={<Waypoints size={14} />}
          label={tb.relationship}
          title={tb.relationshipTitle}
          active={tool === "relationship"}
          onClick={() => setTool(tool === "relationship" ? "select" : "relationship")}
        />
        <ToolButton
          icon={<StickyNote size={14} />}
          label={tb.note}
          title={tb.noteTitle}
          onClick={addNote}
        />
      </div>

      <div className="flex items-center gap-0.5">
        <IconButton
          icon={<Undo2 size={15} />}
          label={tb.undo(modKey)}
          onClick={undo}
          disabled={!canUndo}
        />
        <IconButton
          icon={<Redo2 size={15} />}
          label={tb.redo(modKey)}
          onClick={redo}
          disabled={!canRedo}
        />
      </div>

      <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-ink-2">
        <FileText size={13} aria-hidden />
        <span className="truncate">{fileName ?? tb.untitled}</span>
        {dirty ? (
          <span
            className="size-1.5 shrink-0 rounded-full bg-pk"
            title={t.common.unsavedTitle}
            aria-label={tb.changed}
          />
        ) : null}
      </div>

      <div className="ml-auto flex items-center gap-2">
        <LanguageToggle />
        <ThemeToggle />
        <NameModeToggle value={nameMode} onChange={setNameMode} />
        <SecondaryButton
          icon={<LayoutGrid size={14} />}
          label={tb.arrange}
          title={tb.arrangeTitle}
          disabled={!hasTables}
          onClick={() => {
            commitPendingInput();
            // 이미 배치된 문서는 사람이 잡아 둔 배치를 살릴지 묻는다
            const doc = useDiagramStore.getState().document;
            const laidOut =
              doc.tables.length > 1 && doc.tables.every((tb) => doc.layout?.[tb.name]);
            if (!laidOut || doc.relationships.length === 0) {
              arrange(canvasAspect()); // 캔버스가 새 위치를 그린 뒤 화면을 맞춘다
              return;
            }
            useDiagramStore.getState().askConfirm({
              title: t.notices.arrangeTitle,
              message: t.notices.arrangeMessage,
              confirmLabel: t.notices.arrangeLinesOnly,
              tone: "primary",
              onConfirm: () => useDiagramStore.getState().tidyLines(),
              secondary: { label: t.notices.arrangeAll, onSelect: () => arrange(canvasAspect()) },
            });
          }}
        />
        <SecondaryButton
          icon={<Scan size={14} />}
          label={tb.fitView}
          onClick={() => fitView({ padding: 0.15, maxZoom: 1, duration: 200 })}
        />
        <SecondaryButton
          icon={<Maximize2 size={14} />}
          label={tb.fullscreen}
          title={tb.fullscreenTitle(modKey)}
          onClick={() => setFullscreen(true)}
        />
        <button
          type="button"
          onClick={() => setAgentOpen(!agentOpen)}
          title={tb.agentTitle(modKey)}
          aria-label={tb.agent}
          aria-pressed={agentOpen}
          className={`relative flex h-7 items-center gap-1.5 rounded-md border px-2 text-[12px] whitespace-nowrap ${
            agentOpen
              ? "border-accent bg-accent-soft font-medium text-ink"
              : "border-line text-ink hover:bg-hover"
          }`}
        >
          <Bot size={14} className="text-accent" />
          <span className="max-[1200px]:hidden">{tb.agent}</span>
          {agentRunning ? (
            <span
              className="absolute -top-0.5 -right-0.5 size-2 animate-pulse rounded-full bg-accent"
              aria-label={t.common.working}
            />
          ) : null}
        </button>
        <SecondaryButton
          icon={<Import size={14} />}
          label={tb.import}
          onClick={() => openImport("sql")}
        />
        <SecondaryButton icon={<FolderOpen size={14} />} label={tb.open} onClick={openFile} />
        <SecondaryButton
          icon={<Save size={14} />}
          label={tb.save}
          title={tb.saveTitle(modKey)}
          onClick={() => void saveFile()}
        />
        <SecondaryButton
          icon={<SaveAll size={14} />}
          label={tb.saveAs}
          title={tb.saveAsTitle(modKey)}
          onClick={() => void saveFile(true)}
        />
        <SecondaryButton
          icon={<ImageDown size={14} />}
          label={tb.image}
          title={tb.imageTitle}
          disabled={!hasTables}
          onClick={() => void exportImage()}
        />
        <button
          type="button"
          onClick={() => {
            commitPendingInput();
            openExport();
          }}
          title={tb.exportDdlTitle}
          className="flex h-7 items-center gap-1.5 rounded-md bg-accent px-2.5 text-[12px] font-medium whitespace-nowrap text-white disabled:opacity-50"
        >
          <Download size={14} />
          {tb.exportDdl}
        </button>
      </div>
    </header>
  );
}

function ToolButton({
  icon,
  label,
  title,
  active,
  onClick,
  disabledReason,
}: {
  icon: ReactNode;
  label: string;
  title?: string;
  active?: boolean;
  onClick?: () => void;
  disabledReason?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!!disabledReason}
      title={disabledReason ?? title ?? label}
      aria-label={label}
      aria-pressed={active}
      className={`flex h-6 items-center gap-1.5 rounded-md px-2 text-[12px] whitespace-nowrap ${
        active ? "bg-raised font-medium text-ink shadow-sm" : "text-ink-2 hover:text-ink"
      } disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-ink-2`}
    >
      {icon}
      {/* 좁은 창에서는 아이콘만 (이름은 툴팁) */}
      <span className="max-[1520px]:hidden">{label}</span>
    </button>
  );
}

function IconButton({
  icon,
  label,
  onClick,
  disabled,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className="flex size-7 items-center justify-center rounded-md text-ink-2 hover:bg-hover hover:text-ink disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
    >
      {icon}
    </button>
  );
}

function SecondaryButton({
  icon,
  label,
  title,
  disabled,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  title?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title ?? label}
      aria-label={label}
      disabled={disabled}
      className="flex h-7 items-center gap-1.5 rounded-md border border-line px-2 text-[12px] whitespace-nowrap text-ink hover:bg-hover disabled:cursor-not-allowed disabled:opacity-50"
    >
      {icon}
      {/* 좁은 창에서는 아이콘만 (이름은 툴팁) */}
      <span className="max-[1920px]:hidden">{label}</span>
    </button>
  );
}

function NameModeToggle({
  value,
  onChange,
}: {
  value: NameMode;
  onChange: (mode: NameMode) => void;
}) {
  const tb = useT().topBar;
  const options: [NameMode, string][] = [
    ["logical", tb.logical],
    ["physical", tb.physical],
    ["both", tb.both],
  ];
  return (
    <div className="flex items-center rounded-md border border-line bg-field p-0.5" role="group">
      {options.map(([mode, label]) => (
        <button
          key={mode}
          type="button"
          onClick={() => onChange(mode)}
          aria-pressed={value === mode}
          className={`h-6 rounded px-2.5 text-[12px] whitespace-nowrap ${
            value === mode ? "bg-accent font-medium text-white" : "text-ink-2 hover:text-ink"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
