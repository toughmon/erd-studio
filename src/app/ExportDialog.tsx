import { Copy, Download, FileCode, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { exportSql, toAppError } from "../lib/ipc";
import { ddlFileName, toMySqlDdl } from "../model/ddl";
import { useFocusTrap } from "../components/useFocusTrap";
import { useT } from "../i18n";
import { useDiagramStore } from "../model/store";

/** 지금 문서를 MySQL DDL로 미리 보고, 복사하거나 .sql 파일로 저장하는 창 */
export function ExportDialog() {
  const t = useT();
  const te = t.exportDialog;
  const document = useDiagramStore((s) => s.document);
  const fileName = useDiagramStore((s) => s.fileName);
  const close = useDiagramStore((s) => s.closeExport);
  const showNotice = useDiagramStore((s) => s.showNotice);
  const ddl = useMemo(() => toMySqlDdl(document), [document]);
  const [busy, setBusy] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useFocusTrap(boxRef);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(ddl);
      showNotice({ tone: "info", title: te.copied });
    } catch (e) {
      showNotice({ tone: "error", title: te.copyFailed, lines: [String(e)] });
    }
  };

  const save = async () => {
    setBusy(true);
    try {
      const saved = await exportSql(ddl, ddlFileName(document, fileName));
      if (saved) {
        showNotice({ tone: "info", title: te.exported(saved) });
        close();
      }
    } catch (e) {
      showNotice({ tone: "error", title: toAppError(e).message });
    } finally {
      setBusy(false);
    }
  };

  const tables = document.tables.length;
  const foreignKeys = (ddl.match(/FOREIGN KEY/g) ?? []).length;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-6">
      <div
        ref={boxRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-title"
        className="flex max-h-full w-full max-w-[760px] flex-col rounded-xl border border-line bg-surface text-ink shadow-modal"
      >
        <header className="flex items-center gap-3 border-b border-line px-4 py-3">
          <FileCode size={16} className="text-accent" aria-hidden />
          <h2 id="export-title" className="text-[14px] font-semibold">
            {te.title}
          </h2>
          <span className="text-[12px] text-ink-3">{te.summary(tables, foreignKeys)}</span>
          <button
            type="button"
            onClick={close}
            className="ml-auto rounded p-1 text-ink-3 hover:bg-hover hover:text-ink"
            aria-label={t.common.close}
          >
            <X size={16} />
          </button>
        </header>

        <div className="min-h-0 overflow-hidden p-4">
          <pre
            tabIndex={0}
            aria-label={te.generated}
            className="h-[420px] max-h-[60vh] overflow-auto rounded-lg border border-line bg-field p-3 font-mono text-[12px] leading-5 text-ink outline-none select-text focus:border-accent"
          >
            {ddl}
          </pre>
        </div>

        <footer className="flex items-center gap-2 border-t border-line px-4 py-3">
          <p className="text-[12px] text-ink-3">{te.orderNote}</p>
          <div className="ml-auto flex gap-2">
            <button
              ref={closeRef}
              type="button"
              onClick={close}
              className="h-8 rounded-md border border-line px-3 text-[13px] hover:bg-hover"
            >
              {t.common.close}
            </button>
            <button
              type="button"
              onClick={() => void copy()}
              className="flex h-8 items-center gap-1.5 rounded-md border border-line px-3 text-[13px] hover:bg-hover"
            >
              <Copy size={14} />
              {te.copy}
            </button>
            <button
              type="button"
              onClick={() => void save()}
              disabled={busy}
              className="flex h-8 items-center gap-1.5 rounded-md bg-accent px-3 text-[13px] font-medium text-white hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Download size={14} />
              {te.saveSql}
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}
