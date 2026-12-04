import { UserRound } from "lucide-react";
import type { AgentProfile } from "../bindings/AgentProfile";
import { type Messages, useT } from "../i18n";

/** 가져오기와 에이전트 대화가 같이 쓰는 Claude Code 계정 선택 */
const PROFILE_KEY = "erd-studio.agentProfile";

export function loadProfileChoice(): string | null {
  try {
    return localStorage.getItem(PROFILE_KEY);
  } catch {
    return null;
  }
}

export function saveProfileChoice(id: string) {
  try {
    localStorage.setItem(PROFILE_KEY, id);
  } catch {
    // 저장하지 못해도 이번 창에서는 고른 계정을 쓴다
  }
}

function profileLabel(p: AgentProfile, t: Messages): string {
  return `${p.email ?? t.agent.noAccount} (${p.source})`;
}

/** 가져오기·에이전트에 쓸 Claude Code 계정. 토큰을 다 쓰면 다른 계정으로 바꾼다 */
export function ProfilePicker({
  profiles,
  value,
  disabled,
  onChange,
}: {
  profiles: AgentProfile[];
  value: AgentProfile | null;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  const t = useT();
  return (
    <label className="ml-auto flex min-w-0 items-center gap-1.5 text-[12px] text-ink-3">
      <UserRound size={13} aria-hidden />
      {t.agent.account}
      <select
        value={value?.id ?? ""}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        title={value?.organization ?? undefined}
        className="h-7 max-w-[300px] min-w-0 truncate rounded-md border border-line bg-field px-1.5 text-ink outline-none focus:border-accent disabled:opacity-50"
      >
        {profiles.map((p) => (
          <option key={p.id} value={p.id}>
            {profileLabel(p, t)}
          </option>
        ))}
      </select>
    </label>
  );
}
