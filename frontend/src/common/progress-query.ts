import type { Activity } from "./types";

export function buildWorkProgressQuery(options: {
  offset: number;
  limit: number;
  project: string;
  date: string;
  timezoneOffset: number;
}): URLSearchParams {
  const params = new URLSearchParams({
    offset: String(options.offset),
    limit: String(options.limit),
    project: options.project,
    timezoneOffset: String(options.timezoneOffset)
  });
  if (options.date) params.set("date", options.date);
  return params;
}

export function filterAssignedProgressUpdates(activities: Activity[], projectNames: Set<string>): Activity[] {
  return activities.filter((activity) =>
    activity.kind === "progress" && projectNames.has(activity.project)
  );
}
