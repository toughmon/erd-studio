import { Database, Lock, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import type { AppInfo } from "../bindings/AppInfo";
import { useLangStore, useT } from "../i18n";
import { getAppInfo } from "../lib/ipc";
import { useDiagramStore } from "../model/store";

export function StatusBar() {
  const t = useT();
  const document = useDiagramStore((s) => s.document);
  const selection = useDiagramStore((s) => s.selection);
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    getAppInfo()
      .then(setInfo)
      .catch(() => setInfo(null));
  }, []);

  const selected =
    selection?.kind === "table"
      ? document.tables.find((t) => t.name === selection.name)
      : undefined;
  const selectedRel =
    selection?.kind === "relationship" ? document.relationships[selection.index] : undefined;

  return (
    <footer className="flex h-6 items-center gap-3 border-t border-line bg-surface px-3 text-[11px] text-ink-2">
      <span className="flex items-center gap-1 font-medium text-ink" title={t.status.offlineTitle}>
        <Lock size={11} className="text-success" aria-hidden />
        {t.status.offline}
      </span>
      <Divider />
      <span>{t.status.counts(document.tables.length, document.relationships.length)}</span>
      {selected ? (
        <>
          <Divider />
          <span>
            {t.common.selected}: <span className="font-mono text-ink">{selected.name}</span>
            {selected.logicalName ? ` (${selected.logicalName})` : ""}
          </span>
        </>
      ) : null}
      {selection?.kind === "group" ? (
        <>
          <Divider />
          <span>
            {t.common.selected}:{" "}
            {t.common.selection(selection.tables.length, selection.notes.length)}
          </span>
        </>
      ) : selection?.kind === "note" ? (
        <>
          <Divider />
          <span>
            {t.common.selected}: {t.status.note}
          </span>
        </>
      ) : null}
      {selectedRel ? (
        <>
          <Divider />
          <span>
            {t.common.selected}:{" "}
            <span className="font-mono text-ink">
              {selectedRel.from.table} → {selectedRel.to.table}
            </span>
          </span>
        </>
      ) : null}
      <span className="ml-auto">
        <AutoSaveState />
      </span>
      <Divider />
      <span className="flex items-center gap-1">
        <Database size={11} aria-hidden />
        MySQL
      </span>
      {info ? (
        <>
          <Divider />
          <span className="font-mono" title={info.commit ? `commit ${info.commit}` : undefined}>
            v{info.version}
            {info.commit ? ` · ${info.commit}` : ""}
          </span>
        </>
      ) : null}
    </footer>
  );
}

function Divider() {
  return <span className="h-3 w-px bg-line" aria-hidden />;
}

/** 자동 저장 상태: 저장 위치가 없으면 안내, 저장했으면 시각, 실패하면 이유 */
function AutoSaveState() {
  const t = useT();
  const lang = useLangStore((s) => s.lang);
  const status = useDiagramStore((s) => s.autoSave);
  const hasFile = useDiagramStore((s) => s.fileHandle !== null);
  if (!hasFile) {
    return <span className="text-ink-3">{t.status.autoSaveNoFile}</span>;
  }
  if (status && "error" in status) {
    return (
      <span className="flex max-w-[480px] items-center gap-1 text-danger" title={status.error}>
        <TriangleAlert size={11} aria-hidden />
        <span className="truncate">{t.status.autoSaveFailed(status.error)}</span>
      </span>
    );
  }
  return (
    <span className="text-ink-3">
      {status
        ? t.status.autoSaved(
            new Date(status.at).toLocaleTimeString(lang === "ko" ? "ko-KR" : "en-US", {
              hour12: false,
            }),
          )
        : t.status.autoSaveOn}
    </span>
  );
}
