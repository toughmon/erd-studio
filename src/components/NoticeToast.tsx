import { CircleAlert, Info, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useT } from "../i18n";
import { type Notice, useDiagramStore } from "../model/store";

const MAX_LINES = 6;

/** 알림이 떠 있는 시간: 안내 3초, 오류 7초 + 문제 줄마다 1초 (최대 12초) */
export function noticeDuration(notice: Notice): number {
  if (notice.tone === "info") return 3000;
  return Math.min(12_000, 7000 + (notice.lines?.length ?? 0) * 1000);
}

/**
 * 오른쪽 아래 알림. 시간이 지나면 저절로 닫히고, 마우스를 올려 두면 닫히지 않는다.
 * 파일 열기·저장 실패 시 검증 문제를 경로와 함께 보여 준다.
 */
export function NoticeToast() {
  const t = useT();
  const notice = useDiagramStore((s) => s.notice);
  const dismiss = useDiagramStore((s) => s.dismissNotice);
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    if (!notice || hovered) return;
    const timer = window.setTimeout(() => {
      // 그사이 새 알림으로 바뀌었으면 그 알림은 자기 시간만큼 둔다
      if (useDiagramStore.getState().notice === notice) dismiss();
    }, noticeDuration(notice));
    return () => window.clearTimeout(timer);
  }, [notice, hovered, dismiss]);

  if (!notice) return null;

  const lines = notice.lines ?? [];
  const Icon = notice.tone === "error" ? CircleAlert : Info;

  return (
    <div
      role={notice.tone === "error" ? "alert" : "status"}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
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
          onClick={() => {
            setHovered(false);
            dismiss();
          }}
          className="rounded p-0.5 text-ink-3 hover:bg-hover hover:text-ink"
          aria-label={t.common.close}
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
          {lines.length > MAX_LINES ? (
            <li>{t.notices.toastMore(lines.length - MAX_LINES)}</li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
