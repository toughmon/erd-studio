import { useId } from "react";

/**
 * 앱 아이콘과 같은 모양의 로고 (src-tauri/icons/app-icon.svg의 간단한 버전).
 * 작은 크기에서도 보이도록 그림자·하이라이트는 뺐다.
 */
export function AppLogo({ size = 20, className }: { size?: number; className?: string }) {
  const gradient = `app-logo-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="100 100 824 824"
      className={className}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6366f1" />
          <stop offset="1" stopColor="#3730a3" />
        </linearGradient>
      </defs>
      <rect x="100" y="100" width="824" height="824" rx="185" fill={`url(#${gradient})`} />
      <g fill="none" stroke="#ffffff" strokeWidth="24" strokeLinecap="round" strokeLinejoin="round">
        <path d="M512 392 H668 V548" />
        <path d="M668 488 L620 548" />
        <path d="M668 488 L716 548" />
      </g>
      <rect x="196" y="248" width="316" height="236" rx="36" fill="#ffffff" />
      <path
        d="M232 248 H476 A36 36 0 0 1 512 284 V322 H196 V284 A36 36 0 0 1 232 248 Z"
        fill="#f59e0b"
      />
      <rect x="512" y="548" width="316" height="236" rx="36" fill="#ffffff" />
      <path
        d="M548 548 H792 A36 36 0 0 1 828 584 V622 H512 V584 A36 36 0 0 1 548 548 Z"
        fill="#14b8a6"
      />
      {size >= 40 ? (
        <>
          <circle cx="246" cy="372" r="14" fill="#f59e0b" />
          <rect x="278" y="360" width="190" height="24" rx="12" fill="#c7d2fe" />
          <circle cx="246" cy="430" r="14" fill="#cbd5e1" />
          <rect x="278" y="418" width="140" height="24" rx="12" fill="#e0e7ff" />
          <circle cx="562" cy="672" r="14" fill="#f59e0b" />
          <rect x="594" y="660" width="190" height="24" rx="12" fill="#c7d2fe" />
          <circle cx="562" cy="730" r="14" fill="#cbd5e1" />
          <rect x="594" y="718" width="140" height="24" rx="12" fill="#e0e7ff" />
        </>
      ) : null}
    </svg>
  );
}
