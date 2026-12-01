import { useReactFlow } from "@xyflow/react";
import {
  Download,
  FileText,
  FolderOpen,
  Import,
  MousePointer2,
  Scan,
  SquarePlus,
  StickyNote,
  Waypoints,
  Workflow,
} from "lucide-react";
import type { ReactNode } from "react";
import type { NameMode } from "../bindings/NameMode";
import { nameModeOf, useDiagramStore } from "../model/store";
import { openFile, useAddTable } from "./actions";

const SOON = "다음 단계에서 지원합니다";

export function TopBar() {
  const document = useDiagramStore((s) => s.document);
  const fileName = useDiagramStore((s) => s.fileName);
  const setNameMode = useDiagramStore((s) => s.setNameMode);
  const openImport = useDiagramStore((s) => s.openImport);
  const addTable = useAddTable();
  const { fitView } = useReactFlow();
  const nameMode = nameModeOf(document);

  return (
    <header className="flex h-11 items-center gap-3 border-b border-line bg-surface px-3">
      <div className="flex w-[236px] shrink-0 items-center gap-2">
        <Workflow size={18} className="text-accent" aria-hidden />
        <span className="text-[13px] font-semibold">ERD Studio</span>
      </div>

      <div className="flex items-center gap-0.5 rounded-lg border border-line bg-field p-0.5">
        <ToolButton icon={<MousePointer2 size={14} />} label="선택" active />
        <ToolButton icon={<SquarePlus size={14} />} label="테이블 추가" onClick={addTable} />
        <ToolButton icon={<Waypoints size={14} />} label="관계 생성" disabledReason={SOON} />
        <ToolButton icon={<StickyNote size={14} />} label="메모" disabledReason={SOON} />
      </div>

      <div className="flex min-w-0 items-center gap-1.5 text-[12px] text-ink-2">
        <FileText size={13} aria-hidden />
        <span className="truncate">{fileName ?? "저장되지 않은 문서"}</span>
      </div>

      <div className="ml-auto flex items-center gap-2">
        <NameModeToggle value={nameMode} onChange={setNameMode} />
        <SecondaryButton
          icon={<Scan size={14} />}
          label="화면 맞춤"
          onClick={() => fitView({ padding: 0.15, maxZoom: 1, duration: 200 })}
        />
        <SecondaryButton
          icon={<Import size={14} />}
          label="가져오기"
          onClick={() => openImport("sql")}
        />
        <SecondaryButton icon={<FolderOpen size={14} />} label="파일 열기" onClick={openFile} />
        <button
          type="button"
          disabled
          title={SOON}
          className="flex h-7 items-center gap-1.5 rounded-md bg-accent px-2.5 text-[12px] font-medium text-white disabled:opacity-50"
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
  active,
  onClick,
  disabledReason,
}: {
  icon: ReactNode;
  label: string;
  active?: boolean;
  onClick?: () => void;
  disabledReason?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!!disabledReason}
      title={disabledReason}
      aria-pressed={active}
      className={`flex h-6 items-center gap-1.5 rounded-md px-2 text-[12px] ${
        active ? "bg-raised font-medium text-ink shadow-sm" : "text-ink-2 hover:text-ink"
      } disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:text-ink-2`}
    >
      {icon}
      {label}
    </button>
  );
}

function SecondaryButton({
  icon,
  label,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex h-7 items-center gap-1.5 rounded-md border border-line px-2 text-[12px] text-ink hover:bg-hover"
    >
      {icon}
      {label}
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
          className={`h-6 rounded px-2.5 text-[12px] ${
            value === mode ? "bg-accent font-medium text-white" : "text-ink-2 hover:text-ink"
          }`}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
