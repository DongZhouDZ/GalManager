import { formatPlayTime } from "../api";

// Keep the icon and label together, leaving the whole second line for playtime.
const symbols = {
  day: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 6.5V12l4 2" />
    </>
  ),
  week: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M7 3v4m10-4v4M3 10h18" />
      <path d="M7 15.5h10" />
    </>
  ),
  month: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="3" />
      <path d="M7 3v4m10-4v4M3 10h18" />
      <path d="M9 10v11m6-11v11M3 15.5h18" />
    </>
  ),
  lifetime: (
    <path d="M5 3h14M5 21h14M7 3v3c0 3 2 4 5 6-3 2-5 3-5 6v3m10-18v3c0 3-2 4-5 6 3 2 5 3 5 6v3" />
  ),
  library: (
    <>
      <rect x="2.5" y="4" width="5" height="16" rx="1" />
      <path d="M3 8h4m3.5-3v15" />
      <rect x="15" y="5" width="4.5" height="15" rx="1" transform="rotate(-13 17 12)" />
    </>
  ),
};

export function MetricIcon({ name, className }: {
  name: keyof typeof symbols;
  className?: string;
}) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className}
      fill="none" stroke="currentColor" strokeWidth="2"
      strokeLinecap="round" strokeLinejoin="round">
      {symbols[name]}
    </svg>
  );
}

/** 大号指标卡的数字与单位不拆行。普通行内摘要直接使用 formatPlayTime。 */
export function MetricValue({ value, unit }: { value: string | number; unit: string }) {
  return (
    <span className="whitespace-nowrap tabular-nums">
      {value}<span className="text-xs font-normal text-secondary"> {unit}</span>
    </span>
  );
}

export function PlayTimeValue({ seconds }: { seconds: number }) {
  const value = formatPlayTime(seconds);
  if (seconds <= 0) return <span className="text-base font-medium text-secondary">{value}</span>;
  return (
    <span className="inline-flex flex-wrap gap-x-1.5">
      {value.split(/ (?=\d)/).map((part) => {
        const [number, unit] = part.split(" ");
        return <MetricValue key={unit} value={number} unit={unit} />;
      })}
    </span>
  );
}
