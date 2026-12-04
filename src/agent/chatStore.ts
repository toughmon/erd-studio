import { create } from "zustand";
import type { ChatEvent } from "../bindings/ChatEvent";
import { commitPendingInput } from "../app/actions";
import {
  type AppError,
  cancelAgentChat,
  chatWithAgent,
  resetAgentChat,
  toAppError,
} from "../lib/ipc";
import { tr } from "../i18n";
import { selectedItems, useDiagramStore } from "../model/store";

/** 에이전트가 적용했거나 적용하지 못한 편집 명령 한 줄 */
export type OpLine = { ok: true; summary: string } | { ok: false; op: string; message: string };

export type ChatItem =
  | { id: number; role: "user"; text: string; tables: string[] }
  | {
      id: number;
      role: "agent";
      text: string;
      ops: OpLine[];
      status: "running" | "done" | "cancelled" | "error";
      /** 진행 단계 설명 (진행 중일 때) */
      stage: string | null;
      startedAt: number;
      error?: AppError;
      /** 끝까지 적용하지 못한 명령 수 */
      rejected?: number;
    };

type ChatState = {
  /** 오른쪽 패널을 에이전트로 보이는지 (아니면 속성 패널) */
  open: boolean;
  items: ChatItem[];
  running: boolean;
  /** 입력 칸 내용 (패널을 닫았다 열어도 남게) */
  draft: string;
  setOpen: (open: boolean) => void;
  setDraft: (draft: string) => void;
  send: (message: string, profile: string | null) => Promise<void>;
  cancel: () => void;
  /** 새 대화: 진행 중이면 멈추고 에이전트 세션을 끝낸다 */
  reset: () => void;
};

let nextId = 1;

function stageOf(event: ChatEvent): string | null {
  const t = tr().agent;
  switch (event.kind) {
    case "starting":
      return t.stageStarting;
    case "connected":
      return t.stageConnected(event.agent);
    case "requesting":
      return t.stageRequesting;
    case "thinking":
      return t.stageThinking;
    case "applied":
    case "rejected":
    case "document":
      return t.stageEditing;
    case "text":
      return t.stageWriting;
    case "retrying":
      return t.stageRetrying(event.problems);
    default:
      return null;
  }
}

export const useChatStore = create<ChatState>()((set, get) => {
  const updateAgent = (id: number, patch: (item: ChatItem & { role: "agent" }) => ChatItem) =>
    set((s) => ({
      items: s.items.map((item) => (item.id === id && item.role === "agent" ? patch(item) : item)),
    }));

  return {
    open: false,
    items: [],
    running: false,
    draft: "",
    setOpen: (open) => set({ open }),
    setDraft: (draft) => set({ draft }),

    send: async (message, profile) => {
      const text = message.trim();
      if (!text || get().running || useDiagramStore.getState().agentBusy) return;
      // 입력 중이던 칸의 값을 먼저 반영한다 (에이전트가 그 값까지 보도록). 포커스는 돌려준다
      const active = commitPendingInput();
      if (active?.isConnected) active.focus();
      const diagram = useDiagramStore.getState();
      const base = diagram.document;
      const version = diagram.documentVersion;
      const tables = selectedItems(diagram.selection).tables;
      const userId = nextId++;
      const agentId = nextId++;
      set((s) => ({
        running: true,
        draft: "",
        items: [
          ...s.items,
          { id: userId, role: "user", text, tables },
          {
            id: agentId,
            role: "agent",
            text: "",
            ops: [],
            status: "running",
            stage: tr().agent.stagePreparing,
            startedAt: Date.now(),
          },
        ],
      }));
      diagram.agentBegin();
      /** 그사이 다른 문서를 열었으면 결과를 붙이지 않는다 */
      const sameDocument = () => useDiagramStore.getState().documentVersion === version;

      const onEvent = (event: ChatEvent) => {
        const stage = stageOf(event);
        if (event.kind === "document") {
          if (sameDocument()) useDiagramStore.getState().agentApply(event.document);
        }
        updateAgent(agentId, (item) => {
          const next = { ...item, stage: stage ?? item.stage };
          if (event.kind === "text") next.text = item.text + event.text;
          if (event.kind === "applied")
            next.ops = [...item.ops, { ok: true, summary: event.summary }];
          if (event.kind === "rejected") {
            next.ops = [...item.ops, { ok: false, op: event.op, message: event.message }];
          }
          return next;
        });
      };

      try {
        const outcome = await chatWithAgent(
          {
            message: text,
            document: base,
            selectedTables: tables,
            ...(profile ? { profile } : {}),
          },
          onEvent,
        );
        if (sameDocument()) {
          const store = useDiagramStore.getState();
          if (outcome.applied > 0) store.agentApply(outcome.document);
          const added = outcome.document.tables
            .filter((t) => !base.tables.some((b) => b.name.toLowerCase() === t.name.toLowerCase()))
            .map((t) => t.name);
          store.agentEnd({ revert: false, select: added });
        }
        updateAgent(agentId, (item) => ({
          ...item,
          status: "done",
          stage: null,
          rejected: outcome.rejected,
        }));
      } catch (e) {
        const error = toAppError(e);
        // 도구를 쓰려 했으면 그 턴의 변경은 믿을 수 없어 통째로 되돌린다.
        // 그 밖(멈춤·오류)에는 이미 적용한 변경을 남긴다 (되돌리기 한 번으로 지울 수 있다)
        if (sameDocument()) {
          useDiagramStore.getState().agentEnd({ revert: error.code === "agent_tool" });
        }
        updateAgent(agentId, (item) => ({
          ...item,
          status: error.code === "cancelled" ? "cancelled" : "error",
          stage: null,
          ...(error.code === "cancelled" ? {} : { error }),
        }));
      } finally {
        set({ running: false });
      }
    },

    cancel: () => {
      void cancelAgentChat().catch(() => {});
    },

    reset: () => {
      set({ items: [] });
      void resetAgentChat().catch(() => {});
    },
  };
});
