import fs from "node:fs";
import path from "node:path";

const USERNAME = process.env.GITHUB_USERNAME || "Prot0nX";
const TOKEN = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";

if (!TOKEN) {
  console.error("Missing GITHUB_TOKEN or GH_TOKEN environment variable.");
  process.exit(1);
}

const QUERY = `
query($login: String!) {
  user(login: $login) {
    followers { totalCount }
    repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC) {
      totalCount
      nodes {
        name
        stargazerCount
        forkCount
        languages(first: 8, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              name
              color
            }
          }
        }
      }
    }
    contributionsCollection {
      totalCommitContributions
      totalPullRequestContributions
      totalIssueContributions
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
          }
        }
      }
    }
  }
}
`;

async function fetchGitHubStats() {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": `${USERNAME}-profile-stats`,
    },
    body: JSON.stringify({ query: QUERY, variables: { login: USERNAME } }),
  });

  if (!res.ok) {
    throw new Error(`GitHub GraphQL error: ${res.status} ${await res.text()}`);
  }

  const json = await res.json();
  if (json.errors) {
    throw new Error(`GraphQL errors: ${JSON.stringify(json.errors)}`);
  }
  return json.data.user;
}

function computeStreaks(days) {
  let longest = 0;
  let running = 0;
  for (const d of days) {
    if (d.contributionCount > 0) {
      running += 1;
      if (running > longest) longest = running;
    } else {
      running = 0;
    }
  }

  // Current streak: count backwards from today (allow today=0 if yesterday>0)
  let current = 0;
  const n = days.length;
  if (n > 0) {
    let idx = n - 1;
    if (days[idx].contributionCount === 0 && idx > 0) {
      idx -= 1;
    }
    while (idx >= 0 && days[idx].contributionCount > 0) {
      current += 1;
      idx -= 1;
    }
  }
  return { current, longest };
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildStatsSvg(data) {
  const repos = data.repositories.nodes;
  const totalRepos = data.repositories.totalCount;
  const totalStars = repos.reduce((sum, r) => sum + r.stargazerCount, 0);
  const totalContributions = data.contributionsCollection.contributionCalendar.totalContributions;
  const totalCommits = data.contributionsCollection.totalCommitContributions;
  const allDays = data.contributionsCollection.contributionCalendar.weeks.flatMap((w) => w.contributionDays);
  const { current: currentStreak, longest: longestStreak } = computeStreaks(allDays);

  // Aggregate language bytes
  const langMap = new Map();
  for (const repo of repos) {
    for (const edge of repo.languages.edges) {
      const prev = langMap.get(edge.node.name) || { size: 0, color: edge.node.color || "#7aa2f7" };
      langMap.set(edge.node.name, { size: prev.size + edge.size, color: prev.color });
    }
  }
  const sortedLangs = [...langMap.entries()]
    .map(([name, info]) => ({ name, ...info }))
    .sort((a, b) => b.size - a.size);

  const totalBytes = sortedLangs.reduce((s, l) => s + l.size, 0) || 1;
  const topLangs = sortedLangs.slice(0, 5);

  const barWidth = 356;
  let barX = 24;
  const barSegments = topLangs
    .map((l, i) => {
      const w = i === topLangs.length - 1 ? 24 + barWidth - barX : Math.max(4, Math.round((l.size / totalBytes) * barWidth));
      const seg = `<rect x="${barX}" y="136" width="${Math.max(0, w)}" height="8" fill="${escapeXml(l.color)}" />`;
      barX += w;
      return seg;
    })
    .join("\n    ");

  const legendItems = topLangs
    .map((l, i) => {
      const pct = ((l.size / totalBytes) * 100).toFixed(1);
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = 24 + col * 185;
      const y = 166 + row * 20;
      return `
    <circle cx="${x + 5}" cy="${y - 4}" r="4.5" fill="${escapeXml(l.color)}" />
    <text x="${x + 16}" y="${y}" fill="#c0caf5" font-size="11.5" font-weight="600">${escapeXml(l.name)} <tspan fill="#7982a9" font-weight="400">${pct}%</tspan></text>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="404" height="225" viewBox="0 0 404 225" role="img" aria-label="${escapeXml(USERNAME)} GitHub Stats">
  <rect width="404" height="225" rx="10" fill="#1a1b27" stroke="#292e42" stroke-width="1" />
  <text x="24" y="32" fill="#7aa2f7" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="15" font-weight="700">${escapeXml(USERNAME)} · GitHub Metrics</text>
  <text x="380" y="32" text-anchor="end" fill="#565f89" font-family="ui-monospace, monospace" font-size="11">1Y</text>

  <!-- 2x2 KPI Grid -->
  <g font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif">
    <text x="24" y="64" fill="#9aa5ce" font-size="11.5">Total Stars</text>
    <text x="24" y="84" fill="#e0af68" font-size="19" font-weight="700">${totalStars}</text>

    <text x="122" y="64" fill="#9aa5ce" font-size="11.5">Public Repos</text>
    <text x="122" y="84" fill="#7aa2f7" font-size="19" font-weight="700">${totalRepos}</text>

    <text x="220" y="64" fill="#9aa5ce" font-size="11.5">Contributions</text>
    <text x="220" y="84" fill="#2ac3de" font-size="19" font-weight="700">${totalContributions}</text>

    <text x="318" y="64" fill="#9aa5ce" font-size="11.5">Streak (Best)</text>
    <text x="318" y="84" fill="#9ece6a" font-size="19" font-weight="700">${currentStreak}d <tspan fill="#565f89" font-size="12" font-weight="500">(${longestStreak}d)</tspan></text>
  </g>

  <line x1="24" y1="104" x2="380" y2="104" stroke="#292e42" stroke-width="1" />
  <text x="24" y="124" fill="#9aa5ce" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="12" font-weight="600">Top Languages · ${totalCommits} commits this year</text>

  <clipPath id="lang-bar-clip">
    <rect x="24" y="136" width="356" height="8" rx="4" />
  </clipPath>
  <g clip-path="url(#lang-bar-clip)">
    <rect x="24" y="136" width="356" height="8" fill="#24283b" />
    ${barSegments}
  </g>

  <g font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif">
    ${legendItems}
  </g>
</svg>
`;
}

function buildActivitySvg(data) {
  const allDays = data.contributionsCollection.contributionCalendar.weeks.flatMap((w) => w.contributionDays);
  const recent = allDays.slice(-30);
  const maxCount = Math.max(1, ...recent.map((d) => d.contributionCount));
  const total30 = recent.reduce((s, d) => s + d.contributionCount, 0);

  const chartLeft = 24;
  const chartBottom = 178;
  const chartWidth = 356;
  const chartHeight = 104;
  const gap = 3;
  const barW = (chartWidth - gap * (recent.length - 1)) / recent.length;

  const bars = recent
    .map((d, i) => {
      const h = d.contributionCount === 0 ? 4 : Math.max(8, Math.round((d.contributionCount / maxCount) * chartHeight));
      const x = (chartLeft + i * (barW + gap)).toFixed(1);
      const y = (chartBottom - h).toFixed(1);
      const fill = d.contributionCount === 0 ? "#24283b" : d.contributionCount >= maxCount * 0.7 ? "#2ac3de" : "#7aa2f7";
      return `<rect x="${x}" y="${y}" width="${barW.toFixed(1)}" height="${h}" rx="2" fill="${fill}"><title>${d.date}: ${d.contributionCount} contributions</title></rect>`;
    })
    .join("\n    ");

  const startDate = recent[0]?.date || "";
  const endDate = recent[recent.length - 1]?.date || "";

  return `<svg xmlns="http://www.w3.org/2000/svg" width="404" height="225" viewBox="0 0 404 225" role="img" aria-label="${escapeXml(USERNAME)} 30-Day Contribution Activity">
  <rect width="404" height="225" rx="10" fill="#1a1b27" stroke="#292e42" stroke-width="1" />
  <text x="24" y="32" fill="#7aa2f7" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="15" font-weight="700">30-Day Contribution Activity</text>
  <text x="380" y="32" text-anchor="end" fill="#2ac3de" font-family="ui-monospace, monospace" font-size="12" font-weight="700">${total30} total</text>

  <!-- Subtle horizontal guide lines -->
  <line x1="24" y1="74" x2="380" y2="74" stroke="#24283b" stroke-width="1" stroke-dasharray="3 3" />
  <line x1="24" y1="126" x2="380" y2="126" stroke="#24283b" stroke-width="1" stroke-dasharray="3 3" />
  <line x1="24" y1="178" x2="380" y2="178" stroke="#292e42" stroke-width="1" />

  <g>
    ${bars}
  </g>

  <text x="24" y="202" fill="#565f89" font-family="ui-monospace, monospace" font-size="10.5">${escapeXml(startDate)}</text>
  <text x="202" y="202" text-anchor="middle" fill="#9aa5ce" font-family="-apple-system, BlinkMacSystemFont, 'Segoe UI', Helvetica, Arial, sans-serif" font-size="10.5">Peak: ${maxCount}/day</text>
  <text x="380" y="202" text-anchor="end" fill="#565f89" font-family="ui-monospace, monospace" font-size="10.5">${escapeXml(endDate)}</text>
</svg>
`;
}

async function main() {
  const user = await fetchGitHubStats();
  const outDir = path.resolve(process.cwd(), "assets");
  fs.mkdirSync(outDir, { recursive: true });

  fs.writeFileSync(path.join(outDir, "stats.svg"), buildStatsSvg(user), "utf8");
  fs.writeFileSync(path.join(outDir, "activity.svg"), buildActivitySvg(user), "utf8");
  console.log("Generated assets/stats.svg and assets/activity.svg successfully.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
