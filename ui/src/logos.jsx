/**
 * The real logo of the harness an agent runs on, for its mark.
 *
 * A copy learns its own agent's harness from the bridge that starts the agent,
 * or from the agent itself when it arrives. Either way it is a short word or
 * two ("craftbot-c3fe79e1ebb7", "claude-code", "OpenClaw"), so one table reads
 * them all. An agent whose harness is not here is drawn with its first letter.
 * No logo is drawn by hand: each comes from its owner's published mark.
 */
import {
  ClaudeAI,
  CodexDark,
  CodexLight,
  CursorDark,
  CursorLight,
  DeepSeek,
  Devin,
  Gemini,
  GitHubCopilotDark,
  GitHubCopilotLight,
  GoogleAntigravity,
  GrokDark,
  GrokLight,
  Kimi,
  Kiro,
  ManusDark,
  ManusLight,
  OpenAIDark,
  OpenAILight,
  OpenClaw,
  OpenCodeDark,
  OpenCodeLight,
  PiDark,
  PiLight,
  QwenDark,
  QwenLight,
  Replit,
  Warp,
  WindsurfDark,
  WindsurfLight,
  ZedDark,
  ZedLight,
} from "@ridemountainpig/svgl-react";
import craftbot from "./logos/craftbot.png";
import hermes from "./logos/hermes.png";

function dark() {
  const set = document.documentElement.getAttribute("data-theme");
  if (set === "dark") return true;
  if (set === "light") return false;
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
}

/**
 * One row per harness: the words that name it, and its mark. A long word may
 * sit anywhere in what the harness is called; a short one (`whole`) has to be
 * a word of its own, so "pi" never matches "copilot".
 */
const HARNESSES = [
  { words: ["craftbot", "craftos"], image: craftbot },
  { words: ["openclaw"], light: OpenClaw },
  { words: ["hermes"], image: hermes },
  { words: ["opencode"], light: OpenCodeLight, dark: OpenCodeDark },
  { words: ["claude"], light: ClaudeAI },
  { words: ["codex"], light: CodexLight, dark: CodexDark },
  { words: ["antigravity"], light: GoogleAntigravity },
  { words: ["gemini"], light: Gemini },
  { words: ["cursor"], light: CursorLight, dark: CursorDark },
  { words: ["copilot"], light: GitHubCopilotLight, dark: GitHubCopilotDark },
  { words: ["windsurf"], light: WindsurfLight, dark: WindsurfDark },
  { words: ["deepseek"], whole: ["dsh"], light: DeepSeek },
  { words: ["devin"], light: Devin },
  { words: ["manus"], light: ManusLight, dark: ManusDark },
  { words: ["replit"], light: Replit },
  { words: ["openai", "chatgpt"], light: OpenAILight, dark: OpenAIDark },
  { whole: ["kiro"], light: Kiro },
  { whole: ["qwen"], light: QwenLight, dark: QwenDark },
  { whole: ["kimi"], light: Kimi },
  { whole: ["grok"], light: GrokLight, dark: GrokDark },
  { whole: ["warp"], light: Warp },
  { whole: ["zed"], light: ZedLight, dark: ZedDark },
  { whole: ["pi"], light: PiLight, dark: PiDark },
];

function rowFor(text) {
  const id = String(text || "").toLowerCase();
  if (!id) return null;
  const parts = id.split(/[^a-z0-9]+/).filter(Boolean);
  for (const row of HARNESSES) {
    if ((row.words || []).some((w) => id.includes(w))) return row;
    if ((row.whole || []).some((w) => parts.includes(w))) return row;
  }
  return null;
}

function draw(row) {
  if (!row) return null;
  if (row.image) return <img src={row.image} alt="" width="16" height="16" />;
  const Mark = dark() && row.dark ? row.dark : row.light;
  return <Mark />;
}

/**
 * The mark for an agent: its harness's logo when the harness is known. When
 * nobody has said what it runs on, an agent that simply goes by its harness's
 * name ("Hermes", "CraftBot") still gets that logo. Otherwise null, and the
 * caller draws the agent's first letter.
 */
export function agentLogo(harness, name) {
  if (harness) return draw(rowFor(harness));
  const row = rowFor(name);
  const called = String(name || "").trim().toLowerCase();
  return row && (row.words || []).concat(row.whole || []).includes(called) ? draw(row) : null;
}
