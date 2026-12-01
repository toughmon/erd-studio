import { Database, Lock } from "lucide-react";
import { useEffect, useState } from "react";
import type { AppInfo } from "../bindings/AppInfo";
import { getAppInfo } from "../lib/ipc";
import { useDiagramStore } from "../model/store";

export function StatusBar() {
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
      <span
        className="flex items-center gap-1 font-medium text-ink"
        title="외부 네트워크 연결 없음"
      >
        <Lock size={11} className="text-success" aria-hidden />
        오프라인
      </span>
      <Divider />
      <span>
        테이블 {document.tables.length} · 관계 {document.relationships.length}
      </span>
      {selected ? (
        <>
          <Divider />
          <span>
            선택: <span className="font-mono text-ink">{selected.name}</span>
            {selected.logicalName ? ` (${selected.logicalName})` : ""}
          </span>
        </>
      ) : null}
      {selectedRel ? (
        <>
          <Divider />
          <span>
            선택:{" "}
            <span className="font-mono text-ink">
              {selectedRel.from.table} → {selectedRel.to.table}
            </span>
          </span>
        </>
      ) : null}
      <span className="ml-auto flex items-center gap-1">
        <Database size={11} aria-hidden />
        MySQL
      </span>
      {info ? (
        <>
          <Divider />
          <span className="font-mono">v{info.version}</span>
        </>
      ) : null}
    </footer>
  );
}

function Divider() {
  return <span className="h-3 w-px bg-line" aria-hidden />;
}
