/**
 * The real logo of the harness an agent runs on, for its mark. An agent says
 * what it runs on when it arrives; one that did not is drawn with its first
 * letter instead.
 */
import { ClaudeAI, CodexDark, CodexLight, CursorDark, CursorLight, Gemini, OpenAIDark, OpenAILight } from "@ridemountainpig/svgl-react";
import craftbot from "./logos/craftbot.png";

function dark() {
  const set = document.documentElement.getAttribute("data-theme");
  if (set === "dark") return true;
  if (set === "light") return false;
  return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
}

export function harnessLogo(harness) {
  const id = String(harness || "").toLowerCase();
  if (!id) return null;
  const onDark = dark();
  if (id.indexOf("craftbot") === 0) return <img src={craftbot} alt="" width="16" height="16" />;
  if (id.indexOf("claude") === 0) return <ClaudeAI />;
  if (id.indexOf("codex") === 0) return onDark ? <CodexDark /> : <CodexLight />;
  if (id.indexOf("gemini") === 0) return <Gemini />;
  if (id.indexOf("cursor") === 0) return onDark ? <CursorDark /> : <CursorLight />;
  if (id.indexOf("openai") === 0 || id.indexOf("chatgpt") === 0) return onDark ? <OpenAIDark /> : <OpenAILight />;
  return null;
}
