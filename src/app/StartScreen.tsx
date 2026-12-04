import { Braces, Database, FilePlus, FolderOpen, Lock } from "lucide-react";
import type { ReactNode } from "react";
import { AppLogo } from "../components/AppLogo";
import { LanguageToggle } from "../components/LanguageToggle";
import { ThemeToggle } from "../components/ThemeToggle";
import { useT } from "../i18n";
import { useDiagramStore } from "../model/store";
import { modKey, openFile } from "./actions";

export function StartScreen() {
  const t = useT();
  const newDocument = useDiagramStore((s) => s.newDocument);
  const loadDocument = useDiagramStore((s) => s.loadDocument);
  const openImport = useDiagramStore((s) => s.openImport);

  // 브라우저 미리보기(개발 서버)에서 디자인을 확인하기 위한 예제. 배포 빌드에는 들어가지 않는다
  const loadSample = import.meta.env.DEV
    ? async () => {
        const sample = await import("../../fixtures/json/sample-shop.erd.json");
        loadDocument(sample.default as Parameters<typeof loadDocument>[0], "sample-shop.erd.json");
      }
    : undefined;

  return (
    <div className="flex h-full items-center justify-center overflow-y-auto bg-canvas p-6">
      <div className="w-full max-w-[680px]">
        <div className="mb-8 flex items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-[12px] text-ink-2">
          <span className="flex items-center gap-1 rounded bg-hover px-1.5 py-0.5 text-[11px] font-medium text-ink">
            <Lock size={11} className="text-success" aria-hidden />
            {t.start.offline}
          </span>
          <span>{t.start.offlineNote}</span>
        </div>

        <div className="mb-8 flex flex-col items-center text-center">
          <AppLogo size={64} className="mb-3 drop-shadow-sm" />
          <h1 className="text-[20px] leading-7 font-semibold">ERD Studio</h1>
          <p className="mt-1 text-[13px] text-ink-2">{t.start.tagline}</p>
        </div>

        <div className="grid grid-cols-4 gap-2.5">
          <ActionCard
            primary
            icon={<FilePlus size={18} />}
            title={t.start.newDiagram}
            description={t.start.newDiagramDesc}
            shortcut={`${modKey}N`}
            onClick={newDocument}
          />
          <ActionCard
            icon={<FolderOpen size={18} />}
            title={t.start.openFile}
            description={t.start.openFileDesc}
            shortcut={`${modKey}O`}
            onClick={openFile}
          />
          <ActionCard
            icon={<Database size={18} className="text-pk" />}
            title={t.start.importSql}
            description="MySQL DDL · Claude Code"
            onClick={() => openImport("sql")}
          />
          <ActionCard
            icon={<Braces size={18} className="text-fk" />}
            title={t.start.importJson}
            description={t.start.importJsonDesc}
            onClick={() => openImport("json")}
          />
        </div>

        <div className="mt-8 flex items-center gap-4 text-[12px] text-ink-3">
          <span>
            <Kbd>{modKey}N</Kbd> {t.start.newDiagram}
          </span>
          <span>
            <Kbd>{modKey}O</Kbd> {t.start.openFile}
          </span>
          <div className="ml-auto flex items-center gap-3">
            {loadSample ? (
              <button type="button" onClick={loadSample} className="text-accent hover:underline">
                {t.start.loadSample}
              </button>
            ) : null}
            <LanguageToggle withLabel />
            <ThemeToggle withLabel />
          </div>
        </div>
      </div>
    </div>
  );
}

function ActionCard({
  icon,
  title,
  description,
  shortcut,
  primary,
  onClick,
  disabledReason,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  shortcut?: string;
  primary?: boolean;
  onClick?: () => void;
  disabledReason?: string;
}) {
  const disabled = !!disabledReason;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={disabledReason}
      className={`flex h-[112px] flex-col rounded-lg border p-3 text-left transition-colors ${
        primary
          ? "border-accent bg-accent text-white hover:bg-accent-hover"
          : "border-line bg-surface hover:bg-hover"
      } disabled:cursor-not-allowed disabled:opacity-55 disabled:hover:bg-surface`}
    >
      <div className="flex items-start justify-between">
        <span className={primary ? "text-white" : "text-ink-2"}>{icon}</span>
        {shortcut ? (
          <span
            className={`rounded px-1 font-mono text-[10px] ${
              primary ? "bg-white/20 text-white" : "bg-hover text-ink-3"
            }`}
          >
            {shortcut}
          </span>
        ) : null}
      </div>
      <span className="mt-auto text-[14px] font-semibold">{title}</span>
      <span className={`text-[11px] ${primary ? "text-white/80" : "text-ink-3"}`}>
        {disabledReason ?? description}
      </span>
    </button>
  );
}

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="mr-1 rounded border border-line bg-surface px-1 font-mono text-[10px] text-ink-2">
      {children}
    </kbd>
  );
}
