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
import { ThemeToggle } from "../components/ThemeToggle";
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
          label="선택"
          active={tool === "select"}
          onClick={() => setTool("select")}
        />
        <ToolButton icon={<SquarePlus size={14} />} label="테이블 추가" onClick={addTable} />
        <ToolButton
          icon={<Waypoints size={14} />}
          label="관계 생성"
          title="부모 테이블 → 자식 테이블 순서로 클릭 (카드 오른쪽 점을 끌어 놓아도 됩니다)"
          active={tool === "relationship"}
          onClick={() => setTool(tool === "relationship" ? "select" : "relationship")}
        />
        <ToolButton
          icon={<StickyNote size={14} />}
          label="메모"
          title="화면 가운데에 메모 추가 (더블클릭해 고치기)"
          onClick={addNote}
        />
      </div>

      <div className="flex items-center gap-0.5">
        <IconButton
          icon={<Undo2 size={15} />}
          label={`되돌리기 (${modKey}Z)`}
          onClick={undo}
          disabled={!canUndo}
        />
        <IconButton
          icon={<Redo2 size={15} />}
          label={`다시 실행 (${modKey}⇧Z)`}
          onClick={redo}
          disabled={!canRedo}
        />
      </div>

      <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-ink-2">
        <FileText size={13} aria-hidden />
        <span className="truncate">{fileName ?? "저장되지 않은 문서"}</span>
        {dirty ? (
          <span
            className="size-1.5 shrink-0 rounded-full bg-pk"
            title="저장하지 않은 변경 사항이 있습니다"
            aria-label="변경됨"
          />
        ) : null}
      </div>

      <div className="ml-auto flex items-center gap-2">
        <ThemeToggle />
        <NameModeToggle value={nameMode} onChange={setNameMode} />
        <SecondaryButton
          icon={<LayoutGrid size={14} />}
          label="자동 정렬"
          title="관계를 따라 테이블을 다시 배치하고 화면에 맞춥니다 (되돌리기 가능)"
          disabled={!hasTables}
          onClick={() => {
            commitPendingInput();
            arrange(canvasAspect()); // 캔버스가 새 위치를 그린 뒤 화면을 맞춘다
          }}
        />
        <SecondaryButton
          icon={<Scan size={14} />}
          label="화면 맞춤"
          onClick={() => fitView({ padding: 0.15, maxZoom: 1, duration: 200 })}
        />
        <SecondaryButton
          icon={<Maximize2 size={14} />}
          label="전체화면"
          title={`캔버스만 크게 보기 (${modKey}⇧F · F11, 끝내기 Esc)`}
          onClick={() => setFullscreen(true)}
        />
        <button
          type="button"
          onClick={() => setAgentOpen(!agentOpen)}
          title={`에이전트에게 말로 모델 수정 요청 (${modKey}K)`}
          aria-label="에이전트"
          aria-pressed={agentOpen}
          className={`relative flex h-7 items-center gap-1.5 rounded-md border px-2 text-[12px] whitespace-nowrap ${
            agentOpen
              ? "border-accent bg-accent-soft font-medium text-ink"
              : "border-line text-ink hover:bg-hover"
          }`}
        >
          <Bot size={14} className="text-accent" />
          <span className="max-[1200px]:hidden">에이전트</span>
          {agentRunning ? (
            <span
              className="absolute -top-0.5 -right-0.5 size-2 animate-pulse rounded-full bg-accent"
              aria-label="작업 중"
            />
          ) : null}
        </button>
        <SecondaryButton
          icon={<Import size={14} />}
          label="가져오기"
          onClick={() => openImport("sql")}
        />
        <SecondaryButton icon={<FolderOpen size={14} />} label="열기" onClick={openFile} />
        <SecondaryButton
          icon={<Save size={14} />}
          label="저장"
          title={`저장 (${modKey}S) · 다른 이름으로 저장 (${modKey}⇧S)`}
          onClick={() => void saveFile()}
        />
        <SecondaryButton
          icon={<SaveAll size={14} />}
          label="다른 이름으로"
          title={`다른 이름으로 저장 (${modKey}⇧S)`}
          onClick={() => void saveFile(true)}
        />
        <SecondaryButton
          icon={<ImageDown size={14} />}
          label="이미지"
          title="다이어그램 전체를 PNG 이미지로 저장 (지금 테마 색 그대로)"
          disabled={!hasTables}
          onClick={() => void exportImage()}
        />
        <button
          type="button"
          onClick={() => {
            commitPendingInput();
            openExport();
          }}
          title="MySQL DDL로 내보내기"
          className="flex h-7 items-center gap-1.5 rounded-md bg-accent px-2.5 text-[12px] font-medium whitespace-nowrap text-white disabled:opacity-50"
        >
          <Download size={14} />
          DDL 내보내기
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
      <span className="max-[1200px]:hidden">{label}</span>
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
      <span className="max-[1680px]:hidden">{label}</span>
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
  const options: [NameMode, string][] = [
    ["logical", "논리"],
    ["physical", "물리"],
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
