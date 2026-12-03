import {
  ArrowUp,
  Bot,
  CircleAlert,
  CircleX,
  LoaderCircle,
  Minus,
  PanelRightClose,
  Pencil,
  Plus,
  RotateCcw,
  ShieldAlert,
  Square,
  Table2,
} from "lucide-react";
import { type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";
import type { AcpStatus } from "../bindings/AcpStatus";
import type { AgentProfile } from "../bindings/AgentProfile";
import { modKey } from "../app/actions";
import { getAcpStatus, listAgentProfiles } from "../lib/ipc";
import { selectedItems, useDiagramStore } from "../model/store";
import { type ChatItem, type OpLine, useChatStore } from "./chatStore";
import { loadProfileChoice, ProfilePicker, saveProfileChoice } from "./profile";
import { richText } from "./richText";

const SUGGESTIONS = [
  "회원 테이블에 탈퇴일시 컬럼을 추가해 줘",
  "모든 테이블에 생성일시·수정일시 컬럼을 넣어 줘",
  "주문과 상품 사이에 주문상품 교차 테이블을 만들어 줘",
  "이 설계에서 정규화가 덜 된 곳을 알려 줘",
];

/** 오른쪽 패널: 에이전트에게 말로 모델 수정을 시킨다. 바뀌는 모습은 캔버스에 바로 보인다 */
export function AgentPanel() {
  const items = useChatStore((s) => s.items);
  const running = useChatStore((s) => s.running);
  const draft = useChatStore((s) => s.draft);
  const setDraft = useChatStore((s) => s.setDraft);
  const send = useChatStore((s) => s.send);
  const cancel = useChatStore((s) => s.cancel);
  const reset = useChatStore((s) => s.reset);
  const setOpen = useChatStore((s) => s.setOpen);
  const selection = useDiagramStore((s) => s.selection);
  const selectedTables = selectedItems(selection).tables;

  const [status, setStatus] = useState<AcpStatus | null | "loading">("loading");
  const [profiles, setProfiles] = useState<AgentProfile[]>([]);
  const [profileId, setProfileId] = useState<string | null>(() => loadProfileChoice());
  const profile = profiles.find((p) => p.id === profileId) ?? profiles[0] ?? null;
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let alive = true;
    getAcpStatus()
      .then((s) => alive && setStatus(s))
      .catch(() => alive && setStatus(null));
    listAgentProfiles()
      .then((list) => alive && setProfiles(list))
      .catch(() => alive && setProfiles([]));
    inputRef.current?.focus();
    return () => {
      alive = false;
    };
  }, []);

  // 새 내용이 오면 맨 아래로 (사용자가 위로 올려 보고 있으면 두지 않고 따라간다: 짧은 대화 위주)
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items]);

  const unavailable = status !== "loading" && !status?.available;
  const canSend = !running && !unavailable && draft.trim() !== "";
  const submit = () => {
    if (!canSend) return;
    void send(draft, profile?.id ?? null);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // 한글 조합 중의 Enter는 글자 확정이다
    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    submit();
  };

  return (
    <aside className="flex min-h-0 min-w-0 flex-col border-l border-line bg-surface">
      <div className="flex h-10 shrink-0 items-center gap-1.5 border-b border-line px-3">
        <Bot size={15} className="text-accent" aria-hidden />
        <span className="text-[13px] font-semibold">에이전트</span>
        <div className="ml-auto flex items-center gap-0.5">
          <HeaderButton
            label="새 대화"
            disabled={items.length === 0 && !running}
            onClick={() => {
              reset();
              inputRef.current?.focus();
            }}
          >
            <RotateCcw size={14} />
          </HeaderButton>
          <HeaderButton label={`속성 패널로 (${modKey}K)`} onClick={() => setOpen(false)}>
            <PanelRightClose size={15} />
          </HeaderButton>
        </div>
      </div>

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        {items.length === 0 ? (
          <EmptyState
            status={status}
            onPick={(text) => {
              setDraft(text);
              inputRef.current?.focus();
            }}
          />
        ) : (
          <div className="space-y-3">
            {items.map((item) =>
              item.role === "user" ? (
                <UserMessage key={item.id} item={item} />
              ) : (
                <AgentMessage key={item.id} item={item} />
              ),
            )}
          </div>
        )}
      </div>

      <div className="shrink-0 border-t border-line p-3">
        {selectedTables.length > 0 ? (
          <p
            className="mb-1.5 flex min-w-0 items-center gap-1 text-[11px] text-ink-3"
            title="'이 테이블'이라고 하면 선택한 테이블을 가리킵니다"
          >
            <Table2 size={12} aria-hidden className="shrink-0" />
            <span className="truncate">선택: {selectedTables.join(", ")}</span>
          </p>
        ) : null}
        <div className="rounded-lg border border-line bg-field focus-within:border-accent">
          <textarea
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={onKeyDown}
            rows={3}
            maxLength={8000}
            placeholder={
              running
                ? "에이전트가 고치는 중입니다…"
                : "무엇을 바꿀까요? (Enter 보내기, ⇧Enter 줄바꿈)"
            }
            aria-label="에이전트에게 보낼 요청"
            className="block max-h-40 min-h-[60px] w-full resize-y bg-transparent px-2.5 py-2 text-[13px] leading-5 text-ink outline-none placeholder:text-ink-3"
            // 테두리(focus-within)로 포커스를 보이므로 전역 outline은 끈다
            style={{ outline: "none" }}
          />
          <div className="flex items-center gap-2 px-2 pb-2">
            {profiles.length > 0 ? (
              <ProfilePicker
                profiles={profiles}
                value={profile}
                disabled={running}
                onChange={(id) => {
                  setProfileId(id);
                  saveProfileChoice(id);
                }}
              />
            ) : (
              <span className="ml-auto" />
            )}
            {running ? (
              <button
                type="button"
                onClick={cancel}
                title="멈추기 (지금까지 고친 것은 남습니다)"
                aria-label="멈추기"
                className="flex size-7 shrink-0 items-center justify-center rounded-md border border-line text-ink hover:bg-hover"
              >
                <Square size={12} fill="currentColor" />
              </button>
            ) : (
              <button
                type="button"
                onClick={submit}
                disabled={!canSend}
                title="보내기 (Enter)"
                aria-label="보내기"
                className="flex size-7 shrink-0 items-center justify-center rounded-md bg-accent text-white hover:bg-accent-hover disabled:opacity-40"
              >
                <ArrowUp size={15} />
              </button>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}

function HeaderButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className="flex size-7 items-center justify-center rounded-md text-ink-2 hover:bg-hover hover:text-ink disabled:opacity-35 disabled:hover:bg-transparent"
    >
      {children}
    </button>
  );
}

function EmptyState({
  status,
  onPick,
}: {
  status: AcpStatus | null | "loading";
  onPick: (text: string) => void;
}) {
  const unavailable = status !== "loading" && !status?.available;
  return (
    <div className="space-y-4 px-1 py-2 text-[12px] text-ink-2">
      <div className="space-y-1.5">
        <p className="text-[13px] font-medium text-ink">말로 모델을 고치세요</p>
        <p className="leading-5">
          요청하면 Claude가 테이블·컬럼·관계를 직접 고치고, 바뀌는 모습이 캔버스에 바로 보입니다.
          요청 하나는 <kbd className="font-mono">{modKey}Z</kbd> 한 번으로 되돌릴 수 있습니다.
        </p>
      </div>
      {unavailable ? (
        <p className="flex gap-1.5 rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-2 leading-5 text-danger">
          <CircleAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
          {status?.message ?? "데스크톱 앱에서만 쓸 수 있습니다"}
        </p>
      ) : null}
      <ul className="space-y-1.5">
        {SUGGESTIONS.map((text) => (
          <li key={text}>
            <button
              type="button"
              onClick={() => onPick(text)}
              className="w-full rounded-lg border border-line px-2.5 py-1.5 text-left leading-5 text-ink-2 hover:border-accent hover:text-ink"
            >
              {text}
            </button>
          </li>
        ))}
      </ul>
      <p className="flex gap-1.5 leading-5 text-ink-3">
        <ShieldAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
        요청과 지금 문서의 테이블 구조(이름·타입·설명)는 Claude Code를 거쳐 Anthropic 서버로
        전송됩니다. 외부로 보내도 되는 스키마에만 쓰세요.
      </p>
    </div>
  );
}

function UserMessage({ item }: { item: ChatItem & { role: "user" } }) {
  return (
    <div className="ml-6 space-y-1">
      <p className="rounded-lg bg-accent-soft px-2.5 py-1.5 text-[13px] leading-5 whitespace-pre-wrap text-ink">
        {item.text}
      </p>
      {item.tables.length > 0 ? (
        <p className="truncate text-right text-[11px] text-ink-3">선택: {item.tables.join(", ")}</p>
      ) : null}
    </div>
  );
}

function AgentMessage({ item }: { item: ChatItem & { role: "agent" } }) {
  const text = item.text.trim();
  const applied = item.ops.filter((o) => o.ok).length;
  return (
    <div className="space-y-2">
      {item.ops.length > 0 ? <OpList ops={item.ops} /> : null}
      {text ? (
        <p className="text-[13px] leading-5 break-words whitespace-pre-wrap text-ink">
          {richText(text)}
        </p>
      ) : null}
      {item.status === "running" ? (
        <p className="flex items-center gap-1.5 text-[12px] text-ink-3" role="status">
          <LoaderCircle size={13} className="animate-spin" aria-hidden />
          {item.stage}
          <Elapsed since={item.startedAt} />
        </p>
      ) : null}
      {item.status === "done" && applied > 0 ? (
        <p className="text-[11px] text-ink-3">
          변경 {applied}건 적용 · 되돌리려면 {modKey}Z
          {item.rejected ? ` · ${item.rejected}건은 적용하지 못했습니다` : ""}
        </p>
      ) : null}
      {item.status === "cancelled" ? (
        <p className="text-[12px] text-ink-3">
          멈췄습니다.
          {applied > 0
            ? ` 그때까지 고친 ${applied}건은 남아 있습니다 (${modKey}Z로 되돌리기).`
            : ""}
        </p>
      ) : null}
      {item.status === "error" && item.error ? (
        <div className="rounded-lg border border-danger/40 bg-danger/10 px-2.5 py-2 text-[12px]">
          <p className="flex gap-1.5 leading-5 text-danger">
            <CircleAlert size={14} className="mt-0.5 shrink-0" aria-hidden />
            {item.error.message}
          </p>
          {item.error.issues.length > 0 ? (
            <ul className="mt-1 max-h-24 space-y-0.5 overflow-y-auto pl-5 font-mono text-[11px] text-ink-2">
              {item.error.issues.map((issue) => (
                <li key={`${issue.path}:${issue.message}`}>
                  {issue.path}: {issue.message}
                </li>
              ))}
            </ul>
          ) : null}
          {applied > 0 && item.error.code !== "agent_tool" ? (
            <p className="mt-1 text-ink-2">
              그 전에 고친 {applied}건은 남아 있습니다 ({modKey}Z로 되돌리기).
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** 적용한 명령 목록. "+ 테이블 coupon" 같은 요약의 첫 글자로 아이콘을 고른다 */
function OpList({ ops }: { ops: OpLine[] }) {
  return (
    <ul className="max-h-56 space-y-0.5 overflow-y-auto rounded-lg border border-line bg-raised px-2 py-1.5 font-mono text-[11px] leading-[18px]">
      {ops.map((op, i) => {
        if (!op.ok) {
          return (
            <li key={i} className="flex gap-1.5 text-danger" title={op.op}>
              <CircleX size={12} className="mt-[3px] shrink-0" aria-hidden />
              <span className="min-w-0 break-words">적용 못 함: {op.message}</span>
            </li>
          );
        }
        const mark = op.summary[0];
        const label =
          mark === "+" || mark === "~" || mark === "-" ? op.summary.slice(2) : op.summary;
        return (
          <li key={i} className="flex gap-1.5 text-ink-2">
            {mark === "+" ? (
              <Plus size={12} className="mt-[3px] shrink-0 text-success" aria-hidden />
            ) : mark === "-" ? (
              <Minus size={12} className="mt-[3px] shrink-0 text-danger" aria-hidden />
            ) : (
              <Pencil size={12} className="mt-[3px] shrink-0 text-fk" aria-hidden />
            )}
            <span className="min-w-0 break-words">{label}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const seconds = Math.max(0, Math.floor((now - since) / 1000));
  return <span className="ml-auto font-mono tabular-nums">{seconds}초</span>;
}

/** 다른 문서를 열거나 새로 만들면 대화를 끝낸다 (에이전트가 아는 문서와 달라진다) */
export function useAgentDocumentReset() {
  useEffect(() => {
    let version = useDiagramStore.getState().documentVersion;
    return useDiagramStore.subscribe((s) => {
      if (s.documentVersion === version) return;
      version = s.documentVersion;
      const chat = useChatStore.getState();
      if (chat.items.length > 0 || chat.running) chat.reset();
    });
  }, []);
}
