import { CircleAlert, Info, X } from "lucide-react";
import { useDiagramStore } from "../model/store";

const MAX_LINES = 6;

/** 오른쪽 아래 알림. 파일 열기 실패 시 검증 문제를 경로와 함께 보여 준다 */
export function NoticeToast() {
  const notice = useDiagramStore((s) => s.notice);
  const dismiss = useDiagramStore((s) => s.dismissNotice);
  if (!notice) return null;

  const lines = notice.lines ?? [];
  const Icon = notice.tone === "error" ? CircleAlert : Info;

  return (
    <div
      role="alert"
      className="fixed right-4 bottom-10 z-50 w-[400px] rounded-lg border border-line bg-surface p-3 shadow-popover"
    >
      <div className="flex items-start gap-2">
        <Icon
          size={16}
          className={`mt-0.5 shrink-0 ${notice.tone === "error" ? "text-danger" : "text-accent"}`}
        />
        <p className="flex-1 text-[13px] font-medium">{notice.title}</p>
        <button
          type="button"
          onClick={dismiss}
          className="rounded p-0.5 text-ink-3 hover:bg-hover hover:text-ink"
          aria-label="닫기"
        >
          <X size={14} />
        </button>
      </div>
      {lines.length > 0 ? (
        <ul className="mt-2 space-y-0.5 pl-6 font-mono text-[11px] text-ink-2">
          {lines.slice(0, MAX_LINES).map((line) => (
            <li key={line} className="truncate">
              {line}
            </li>
          ))}
          {lines.length > MAX_LINES ? <li>외 {lines.length - MAX_LINES}건</li> : null}
        </ul>
      ) : null}
    </div>
  );
}
