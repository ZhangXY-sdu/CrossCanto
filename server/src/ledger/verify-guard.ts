import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export type VerifyRiskLevel = "safe_direct" | "requires_approval" | "blocked";

export interface CommandAssessment {
  risk: VerifyRiskLevel;
  reason: string;
  segments: string[][];
}

const ALLOWED_DIRECT_BINS = new Set([
  "pytest",
  "python",
  "python3",
  "uv",
  "npm",
  "npx",
  "pnpm",
  "yarn",
  "node",
  "tsc",
  "vitest",
  "jest",
  "rscript",
  "stata",
  "stata-mp",
  "stata-se",
  "latexmk",
  "pdflatex",
  "xelatex",
  "lualatex",
  "bibtex",
  "biber",
  "pandoc",
  "cargo",
  "go",
  "make",
  "ruff",
  "mypy",
  "flake8",
  "eslint",
  "black",
  "echo",
  "test",
]);

const HARD_DENY_PATTERNS: Array<{ pattern: RegExp; reason: string }> = [
  { pattern: /\bsudo\b/i, reason: "禁止在验收命令中使用 sudo 提权" },
  { pattern: /\brm\s+-[a-zA-Z]*r[a-zA-Z]*f|\brm\s+-[a-zA-Z]*f[a-zA-Z]*r/i, reason: "禁止在验收命令中使用 rm -rf 破坏性删除" },
  { pattern: /\b(mkfs|dd\s+if=|shutdown|reboot|launchctl|osascript|diskutil)\b/i, reason: "禁止系统级高危命令" },
  { pattern: /\b(curl|wget)\b.*\|\s*(sh|bash|zsh|python|node)/i, reason: "禁止远程下载并直接管道执行脚本" },
  { pattern: /\bgit\s+push\b/i, reason: "禁止验收命令执行 git push 影响远程仓库" },
  { pattern: /\b(ssh|scp|rsync|nc|ncat|telnet)\b/i, reason: "禁止验收命令发起外部网络连接或远端拷贝" },
  { pattern: /\bchmod\s+[0-7]*7[0-7]{2}\b|\bchown\b/i, reason: "禁止修改系统/文件危险权限" },
  { pattern: /\$\(|`/, reason: "禁止使用命令替换 $(...) 或反引号防止注入" },
  { pattern: /(\/etc\/|\/System\/|~\/\.ssh|~\/\.aws|~\/\.codex|~\/\.gemini)/i, reason: "禁止访问工作区外的系统目录或敏感凭证路径" },
  { pattern: /[\r\n\0]/, reason: "验收命令不得包含换行或空字符" },
];

const SHELL_META_RE = /[;|><`$()\\&]/;

const STRIPPED_ENV_KEYS = [
  "OPENAI_API_KEY",
  "CODEX_API_KEY",
  "GOOGLE_API_KEY",
  "GEMINI_API_KEY",
  "ANTHROPIC_API_KEY",
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_SESSION_TOKEN",
  "NPM_TOKEN",
  "SSH_AUTH_SOCK",
  "ANTIGRAVITY_CSRF_TOKEN",
];

function tokenizeSimpleSegment(seg: string): string[] | null {
  const tokens: string[] = [];
  let cur = "";
  let quote: "'" | '"' | null = null;

  for (let i = 0; i < seg.length; i++) {
    const ch = seg[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        cur += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (cur.length > 0) {
        tokens.push(cur);
        cur = "";
      }
    } else {
      cur += ch;
    }
  }
  if (quote) return null; // unclosed quote
  if (cur.length > 0) tokens.push(cur);
  return tokens;
}

/**
 * Assess whether a verification command can run directly with shell=false,
 * requires explicit human approval, or must be hard-blocked.
 */
export function assessVerificationCommand(command: string): CommandAssessment {
  const trimmed = command.trim();
  if (!trimmed) {
    return { risk: "safe_direct", reason: "空命令", segments: [] };
  }

  for (const rule of HARD_DENY_PATTERNS) {
    if (rule.pattern.test(trimmed)) {
      return { risk: "blocked", reason: rule.reason, segments: [] };
    }
  }

  // Split safely on literal "&&" outside quotes so standard chains like "npm run typecheck && npm test" run with shell: false
  const rawParts = trimmed.split(/\s+&&\s+/);
  const parsedSegments: string[][] = [];
  let allDirectSafe = true;

  for (const part of rawParts) {
    if (!part.trim() || SHELL_META_RE.test(part)) {
      allDirectSafe = false;
      break;
    }
    const tokens = tokenizeSimpleSegment(part.trim());
    if (!tokens || tokens.length === 0) {
      allDirectSafe = false;
      break;
    }
    const binBase = path.basename(tokens[0]).toLowerCase();
    if (!ALLOWED_DIRECT_BINS.has(binBase)) {
      allDirectSafe = false;
      break;
    }
    // Block inline eval flags like python3 -c / node -e from auto-bypassing approval unless human approves
    if (
      (binBase === "python" || binBase === "python3" || binBase === "node") &&
      tokens.some((t) => t === "-c" || t === "-e" || t === "--eval")
    ) {
      allDirectSafe = false;
      break;
    }
    parsedSegments.push(tokens);
  }

  if (allDirectSafe && parsedSegments.length > 0) {
    return {
      risk: "safe_direct",
      reason: "标准研发/科研验收命令（免 Shell 注入直接参数执行）",
      segments: parsedSegments,
    };
  }

  return {
    risk: "requires_approval",
    reason: "包含自定义二进制、内联代码或复杂 Shell 管道/重定向，需用户确认后执行",
    segments: [],
  };
}

export function buildSanitizedVerifyEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const k of STRIPPED_ENV_KEYS) {
    delete env[k];
  }
  const extras = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];
  const parts = (env.PATH ?? "").split(path.delimiter).filter(Boolean);
  for (const e of extras) {
    if (!parts.includes(e)) parts.push(e);
  }
  env.PATH = parts.join(path.delimiter);
  env.DUO_TEAM_SANDBOX_VERIFY = "1";
  return env;
}

function escapeSeatbeltString(p: string): string {
  return p.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

function buildMacSeatbeltProfile(realCwd: string, homeDir: string): string {
  const cwdEsc = escapeSeatbeltString(realCwd);
  const homeEsc = escapeSeatbeltString(homeDir);
  return [
    "(version 1)",
    "(allow default)",
    "(deny network*)",
    "(deny file-write*)",
    `(allow file-write* (subpath "${cwdEsc}") (subpath "/tmp") (subpath "/private/tmp") (subpath "/private/var/folders") (literal "/dev/null") (literal "/dev/tty"))`,
    `(deny file-read* (subpath "${homeEsc}/.ssh") (subpath "${homeEsc}/.aws") (subpath "${homeEsc}/.codex") (subpath "${homeEsc}/.gnupg") (literal "${homeEsc}/.netrc"))`,
  ].join("\n");
}

function runSingleProcess(
  bin: string,
  args: string[],
  opts: { cwd: string; env: NodeJS.ProcessEnv; shell: boolean; timeoutMs: number }
): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(bin, args, {
      cwd: opts.cwd,
      env: opts.env,
      shell: opts.shell,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let out = "";
    let err = "";
    let settled = false;
    const done = (code: number) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ exitCode: code, stdout: out.slice(-4000), stderr: err.slice(-4000) });
    };
    const timer = setTimeout(() => {
      err = `${err}\n[timeout] 验收命令超过 ${Math.round(opts.timeoutMs / 1000)} 秒已中止`.slice(-4000);
      try {
        child.kill("SIGTERM");
        setTimeout(() => {
          if (child.exitCode === null) {
            try {
              child.kill("SIGKILL");
            } catch {
              // ignore
            }
          }
        }, 3000).unref();
      } catch {
        // ignore
      }
      done(124);
    }, opts.timeoutMs);
    timer.unref();
    child.stdout.on("data", (d: Buffer) => {
      out = (out + d.toString("utf8")).slice(-8000);
    });
    child.stderr.on("data", (d: Buffer) => {
      err = (err + d.toString("utf8")).slice(-8000);
    });
    child.on("error", (e) => {
      err = (err + e.message).slice(-4000);
      done(1);
    });
    child.on("close", (code) => done(code ?? 1));
  });
}

export async function executeSandboxedVerificationCommand(params: {
  command: string;
  assessment: CommandAssessment;
  realCwd: string;
  timeoutMs?: number;
}): Promise<{ exitCode: number; stdout: string; stderr: string; sandboxed: boolean }> {
  const timeoutMs = params.timeoutMs ?? 120_000;
  const env = buildSanitizedVerifyEnv();
  const homeDir = process.env.HOME ?? "";
  const canUseSeatbelt =
    process.platform === "darwin" &&
    process.env.DUO_TEAM_DISABLE_SEATBELT !== "1" &&
    Boolean(homeDir) &&
    fs.existsSync("/usr/bin/sandbox-exec");
  const profile = canUseSeatbelt ? buildMacSeatbeltProfile(params.realCwd, homeDir) : null;

  const execCommand = async (bin: string, args: string[], shell: boolean) => {
    if (profile && !shell) {
      const res = await runSingleProcess("/usr/bin/sandbox-exec", ["-p", profile, bin, ...args], {
        cwd: params.realCwd,
        env,
        shell: false,
        timeoutMs,
      });
      // If nested inside an already-sandboxed parent (e.g. Antigravity sandbox disallows nested seatbelt), fall back gracefully
      if (res.exitCode !== 0 && /sandbox-exec:.*Operation not permitted|sandbox_apply/i.test(res.stderr)) {
        const fallback = await runSingleProcess(bin, args, { cwd: params.realCwd, env, shell: false, timeoutMs });
        return { ...fallback, sandboxed: false };
      }
      return { ...res, sandboxed: true };
    }
    if (profile && shell) {
      const res = await runSingleProcess("/usr/bin/sandbox-exec", ["-p", profile, "/bin/sh", "-c", bin], {
        cwd: params.realCwd,
        env,
        shell: false,
        timeoutMs,
      });
      if (res.exitCode !== 0 && /sandbox-exec:.*Operation not permitted|sandbox_apply/i.test(res.stderr)) {
        const fallback = await runSingleProcess(bin, [], { cwd: params.realCwd, env, shell: true, timeoutMs });
        return { ...fallback, sandboxed: false };
      }
      return { ...res, sandboxed: true };
    }
    const res = await runSingleProcess(bin, args, { cwd: params.realCwd, env, shell, timeoutMs });
    return { ...res, sandboxed: false };
  };

  if (params.assessment.risk === "safe_direct" && params.assessment.segments.length > 0) {
    let aggOut = "";
    let aggErr = "";
    let usedSandbox = false;
    for (const seg of params.assessment.segments) {
      const [bin, ...args] = seg;
      const r = await execCommand(bin, args, false);
      usedSandbox = usedSandbox || r.sandboxed;
      aggOut = `${aggOut}${aggOut && r.stdout ? "\n" : ""}${r.stdout}`.slice(-4000);
      aggErr = `${aggErr}${aggErr && r.stderr ? "\n" : ""}${r.stderr}`.slice(-4000);
      if (r.exitCode !== 0) {
        return { exitCode: r.exitCode, stdout: aggOut, stderr: aggErr, sandboxed: usedSandbox };
      }
    }
    return { exitCode: 0, stdout: aggOut, stderr: aggErr, sandboxed: usedSandbox };
  }

  // Approved custom command: still runs inside macOS Seatbelt + stripped env!
  return execCommand(params.command, [], true);
}
