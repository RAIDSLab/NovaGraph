import type { ReactNode } from "react";

export function AlgorithmStatGrid({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">{children}</div>
  );
}

export function AlgorithmStat({
  label,
  value,
}: {
  label: string;
  value: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-baseline gap-1.5">
      <span className="shrink-0 text-typography-secondary">{label}</span>
      <span className="min-w-0 font-medium text-typography-primary break-words">
        {value}
      </span>
    </div>
  );
}
