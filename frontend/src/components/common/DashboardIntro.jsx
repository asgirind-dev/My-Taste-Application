import { PageHeader } from "./PageHeader";

export function DashboardIntro({ role, title, text, now = new Date() }) {
  const format = options => now.toLocaleDateString("en-GB", {
    timeZone: "Asia/Colombo", ...options,
  }).toUpperCase();
  return (
    <PageHeader
      eyebrow={`${role.toUpperCase()} WORKSPACE`}
      title={title}
      description={text}
      actions={
        <div className="date-chip">
          <span>{format({ weekday: "short" })}</span>
          <b>{format({ day: "2-digit" })}</b>
          <small>{format({ month: "short", year: "numeric" })}</small>
        </div>
      }
    />
  );
}
