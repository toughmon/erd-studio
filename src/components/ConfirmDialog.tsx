import { TriangleAlert } from "lucide-react";
import { useEffect, useRef } from "react";
import { useT } from "../i18n";
import { useDiagramStore } from "../model/store";
import { useFocusTrap } from "./useFocusTrap";

/** 저장하지 않은 변경을 버릴지 묻는 창 */
export function ConfirmDialog() {
  const t = useT();
  const confirm = useDiagramStore((s) => s.confirm);
  const close = useDiagramStore((s) => s.closeConfirm);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  useFocusTrap(boxRef, !!confirm);

  useEffect(() => {
    if (!confirm) return;
    cancelRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [confirm, close]);

  if (!confirm) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6">
      <div
        ref={boxRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        className="w-full max-w-[420px] rounded-xl border border-line bg-surface p-4 text-ink shadow-modal"
      >
        <div className="flex gap-3">
          <TriangleAlert size={18} className="mt-0.5 shrink-0 text-pk" aria-hidden />
          <div>
            <h2 id="confirm-title" className="text-[14px] font-semibold">
              {confirm.title}
            </h2>
            <p className="mt-1 text-[13px] text-ink-2">{confirm.message}</p>
          </div>
        </div>
        <div className="mt-4 flex justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            onClick={close}
            className="h-8 rounded-md border border-line px-3 text-[13px] hover:bg-hover"
          >
            {t.confirm.cancel}
          </button>
          <button
            type="button"
            onClick={() => {
              close();
              confirm.onConfirm();
            }}
            className="h-8 rounded-md bg-danger px-3 text-[13px] font-medium text-white hover:opacity-90"
          >
            {confirm.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
