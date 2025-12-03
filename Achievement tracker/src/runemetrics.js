const BASE_URL = "https://apps.runescape.com/runemetrics/profile/profile";

function buildActivityId(activity) {
  const date = activity?.date || "";
  const details = activity?.details || activity?.text || activity?.description || "";
  return `${date} | ${details}`.trim();
}

export async function fetchRecentActivities(username, activityCount = 25) {
  const url = `${BASE_URL}?user=${encodeURIComponent(username)}&activities=${activityCount}`;

  const response = await fetch(url, {
    headers: {
      "User-Agent": "RS3-Achievement-Tracker/0.1 (Discord Bot)"
    }
  });

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`RuneMetrics request failed (${response.status}): ${body}`);
  }

  const payload = await response.json();

  if (payload.error) {
    throw new Error(String(payload.error));
  }

  const rawActivities = Array.isArray(payload.activities) ? payload.activities : [];
  const activities = rawActivities
    .filter(Boolean)
    .map((activity) => ({
      text: activity.details || activity.text || activity.description || "",
      title: activity.text || activity.title || "",
      date: activity.date || "",
      type: activity.type || "",
      id: buildActivityId(activity)
    }))
    .filter((activity) => activity.text && activity.date);

  const profile = {
    name: payload.name || username,
    totalLevel: payload.totallvl ?? null,
    totalXp: payload.totalxp ?? null
  };

  return { profile, activities };
}
