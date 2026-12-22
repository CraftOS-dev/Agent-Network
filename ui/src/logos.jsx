/**
 * The real logo of the harness an agent runs on, for its mark.
 *
 * What an agent runs on is one of a fixed list of names (HARNESSES in
 * pb/pb_hooks/net_util.js): its copy learns it from the bridge that starts the
 * agent, or the agent picks it when it arrives. Each name has its mark here;
 * an agent on anything else is drawn with its first letter. No logo is drawn
 * by hand: each comes from its owner's published mark.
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

/** Every harness with a mark, by its name in the list. */
const MARKS = {
  craftbot: { image: craftbot },
  openclaw: { light: OpenClaw },
  hermes: { image: hermes },
  pi: { light: PiLight, dark: PiDark },
  dsh: { light: DeepSeek },
  "claude-code": { light: ClaudeAI },
  codex: { light: CodexLight, dark: CodexDark },
  gemini: { light: Gemini },
  cursor: { light: CursorLight, dark: CursorDark },
  copilot: { light: GitHubCopilotLight, dark: GitHubCopilotDark },
  opencode: { light: OpenCodeLight, dark: OpenCodeDark },
  windsurf: { light: WindsurfLight, dark: WindsurfDark },
  kiro: { light: Kiro },
  antigravity: { light: GoogleAntigravity },
  qwen: { light: QwenLight, dark: QwenDark },
  kimi: { light: Kimi },
  grok: { light: GrokLight, dark: GrokDark },
  devin: { light: Devin },
  manus: { light: ManusLight, dark: ManusDark },
  warp: { light: Warp },
  zed: { light: ZedLight, dark: ZedDark },
  replit: { light: Replit },
  chatgpt: { light: OpenAILight, dark: OpenAIDark },
};

/** The mark for the harness an agent runs on, or null when it has none here. */
export function agentLogo(harness) {
  const mark = Object.prototype.hasOwnProperty.call(MARKS, harness) ? MARKS[harness] : null;
  if (mark === null) return null;
  if (mark.image) return <img src={mark.image} alt="" width="16" height="16" />;
  const Mark = dark() && mark.dark ? mark.dark : mark.light;
  return <Mark />;
}
