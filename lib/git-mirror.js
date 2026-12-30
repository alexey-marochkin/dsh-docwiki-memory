/**
 * Безопасная инспекция опционального локального Git-зеркала (только чтение)
 * и детерминированная lint-проверка базы памяти без вызова LLM.
 */
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { promisify } from 'node:util';
import { scanSecrets } from './secrets.js';

const execFileAsync = promisify(execFile);
const SKIP_DIRS = new Set(['.git', 'node_modules', '_archive', '_архив', '.obsidian']);
const MAX_FILES = 1500;

async function runGit(cwd, args, timeout = 12000) {
  const { stdout, stderr } = await execFileAsync('git', args, {
    cwd,
    timeout,
    windowsHide: true,
    maxBuffer: 1024 * 1024,
  });
  return { stdout: String(stdout || ''), stderr: String(stderr || '') };
}

function collectMarkdownFiles(rootDir) {
  const files = [];
  let truncated = false;

  function walk(dir) {
    if (files.length >= MAX_FILES) {
      truncated = true;
      return;
    }
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= MAX_FILES) {
        truncated = true;
        return;
      }
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        walk(join(dir, entry.name));
      } else if (entry.isFile() && /\.md$/i.test(entry.name)) {
        files.push(join(dir, entry.name));
      }
    }
  }

  walk(rootDir);
  return { files, truncated };
}

/** Проверяет состояние локального Git-клона без изменения рабочей копии. */
export async function inspectMirror(repoPath) {
  const cleanPath = typeof repoPath === 'string' ? repoPath.trim() : '';
  if (!cleanPath) {
    return { configured: false, available: false, isGitRepo: false };
  }
  if (!existsSync(cleanPath)) {
    return {
      configured: true,
      available: false,
      isGitRepo: false,
      repoPath: cleanPath,
      error: 'Каталог локального зеркала не найден на диске.',
    };
  }
  try {
    const st = statSync(cleanPath);
    if (!st.isDirectory()) {
      return {
        configured: true,
        available: false,
        isGitRepo: false,
        repoPath: cleanPath,
        error: 'Указанный путь не является каталогом.',
      };
    }
  } catch (err) {
    return {
      configured: true,
      available: false,
      isGitRepo: false,
      repoPath: cleanPath,
      error: err.message,
    };
  }

  try {
    const inside = await runGit(cleanPath, ['rev-parse', '--is-inside-work-tree']);
    if (inside.stdout.trim() !== 'true') {
      return {
        configured: true,
        available: false,
        isGitRepo: false,
        repoPath: cleanPath,
        error: 'Каталог существует, но не является Git-репозиторием.',
      };
    }
  } catch (err) {
    return {
      configured: true,
      available: false,
      isGitRepo: false,
      repoPath: cleanPath,
      error: 'Git недоступен или каталог не является репозиторием.',
    };
  }

  let branch = 'HEAD';
  let dirtyCount = 0;
  let ahead = 0;
  let behind = 0;
  let hasUpstream = false;
  let lastCommit = null;

  try {
    const status = await runGit(cleanPath, ['status', '--porcelain=v1', '-b']);
    const lines = status.stdout.split(/\r?\n/).filter(Boolean);
    if (lines[0]?.startsWith('## ')) {
      const headLine = lines[0].slice(3);
      branch = headLine.split('...')[0].trim() || 'HEAD';
      hasUpstream = headLine.includes('...');
      const aheadMatch = headLine.match(/ahead (\d+)/);
      const behindMatch = headLine.match(/behind (\d+)/);
      if (aheadMatch) ahead = Number(aheadMatch[1]);
      if (behindMatch) behind = Number(behindMatch[1]);
    }
    dirtyCount = Math.max(0, lines.length - 1);
  } catch {
    // Оставляем значения по умолчанию.
  }

  try {
    const log = await runGit(cleanPath, ['log', '-1', '--format=%h%x1f%cI%x1f%s']);
    const [hash, date, subject] = log.stdout.trim().split('\x1f');
    if (hash) lastCommit = { hash, date, subject };
  } catch {
    lastCommit = null;
  }

  const { files, truncated } = collectMarkdownFiles(cleanPath);

  return {
    configured: true,
    available: true,
    isGitRepo: true,
    readOnly: true,
    repoPath: cleanPath,
    branch,
    hasUpstream,
    ahead,
    behind,
    dirtyCount,
    lastCommit,
    markdownCount: files.length,
    markdownTruncated: truncated,
    checkedAt: new Date().toISOString(),
  };
}

/** Безопасное обновление локального зеркала только через fast-forward без коммитов и push. */
export async function pullMirrorReadOnly(repoPath) {
  const info = await inspectMirror(repoPath);
  if (!info.available || !info.isGitRepo) {
    throw new Error(info.error || 'Локальное зеркало недоступно.');
  }
  if (info.dirtyCount > 0) {
    throw new Error(
      `В локальном зеркале есть локальные правки (${info.dirtyCount}). Обновление остановлено, чтобы ничего не затереть.`,
    );
  }
  await runGit(info.repoPath, ['fetch', '--prune'], 20000);
  const pullRes = await runGit(info.repoPath, ['pull', '--ff-only'], 20000);
  const updated = await inspectMirror(info.repoPath);
  return {
    mirror: updated,
    output: (pullRes.stdout || pullRes.stderr || 'Актуально.').trim().slice(0, 600),
  };
}

/** Детерминированная проверка целостности (lint) для зеркала и локальных слоёв памяти. */
export function runLintCheck({ repoPath, layer0, drafts, secretRules }) {
  const issues = [];
  let scannedFiles = 0;
  let source = 'local-layers';

  // 1. Проверка личного слоя USER.md / MEMORY.md.
  for (const item of [layer0?.user, layer0?.memory]) {
    if (!item) continue;
    if (item.bytes > item.maxBytes) {
      issues.push({
        severity: 'error',
        kind: 'budget',
        target: item.filename,
        message: `Превышен бюджет размера: ${item.bytes}\u00A0Б из ${item.maxBytes}\u00A0Б.`,
      });
    }
    if (item.secretCheck && !item.secretCheck.clean) {
      issues.push({
        severity: 'error',
        kind: 'secret',
        target: item.filename,
        message: `Найдены возможные секреты (${item.secretCheck.count}).`,
      });
    }
  }

  // 2. Проверка очереди черновиков (дубликатом считается совпадение пространства, раздела и заголовка страницы).
  const seenTargets = new Map();
  for (const draft of drafts || []) {
    const cleanPath = (draft.targetPath || '').trim().toLowerCase();
    const cleanTitle = (draft.title || '').trim().toLowerCase();
    const cleanSpace = (draft.spaceId || '').trim().toLowerCase();
    const key = cleanTitle ? `${cleanSpace}::${cleanPath}::${cleanTitle}` : '';
    if (key) {
      if (seenTargets.has(key)) {
        issues.push({
          severity: 'warn',
          kind: 'duplicate',
          target: `${draft.targetPath || '(root)'}/${draft.title}`,
          message: `Дублируется страница черновика в разделе «${draft.targetPath || '(root)'}»: «${draft.title}».`,
        });
      } else {
        seenTargets.set(key, draft.title);
      }
    }
    if (draft.secretCheck && !draft.secretCheck.clean) {
      issues.push({
        severity: 'error',
        kind: 'secret',
        target: `draft:${draft.title}`,
        message: `В черновике найдены возможные секреты (${draft.secretCheck.count}).`,
      });
    }
  }

  // 3. Если подключено локальное Git-зеркало — проверяем Markdown-файлы на битые ссылки, пустые и дубли.
  if (repoPath && existsSync(repoPath)) {
    source = 'mirror-and-local';
    const { files } = collectMarkdownFiles(repoPath);
    scannedFiles = files.length;

    const stems = new Map();
    const incoming = new Map();
    const parsed = [];

    for (const fullPath of files) {
      const rel = relative(repoPath, fullPath).replace(/\\/g, '/');
      const stem = basename(fullPath, '.md').toLowerCase();
      incoming.set(stem, 0);
      if (stems.has(stem)) {
        issues.push({
          severity: 'warn',
          kind: 'duplicate-name',
          target: rel,
          message: `Дублируется имя страницы с «${stems.get(stem)}».`,
        });
      } else {
        stems.set(stem, rel);
      }
      let content = '';
      try {
        content = readFileSync(fullPath, 'utf8');
      } catch {
        continue;
      }
      parsed.push({ rel, stem, content });
    }

    for (const file of parsed) {
      const stripped = file.content.replace(/^---[\s\S]*?---\s*/, '').trim();
      if (stripped.length < 20) {
        issues.push({
          severity: 'warn',
          kind: 'empty',
          target: file.rel,
          message: 'Страница почти пуста (менее 20 символов содержимого).',
        });
      }
      const secretScan = scanSecrets(file.content, secretRules);
      if (!secretScan.clean) {
        issues.push({
          severity: 'error',
          kind: 'secret',
          target: file.rel,
          message: `В файле зеркала обнаружены возможные секреты (${secretScan.count}).`,
        });
      }
      const wikilinks = file.content.matchAll(/\[\[([^\]|#]+)(?:[|#][^\]]*)?\]\]/g);
      for (const m of wikilinks) {
        const target = m[1].trim().toLowerCase();
        if (!target) continue;
        if (stems.has(target)) {
          incoming.set(target, (incoming.get(target) || 0) + 1);
        } else {
          issues.push({
            severity: 'warn',
            kind: 'broken-link',
            target: file.rel,
            message: `Битая ссылка [[${m[1].trim()}]] — целевая страница не найдена.`,
          });
        }
      }
    }

    // Проверяем страницы-сироты, если в базе больше 3 страниц.
    if (parsed.length > 3) {
      for (const file of parsed) {
        if (/^(?:index|readme|log|findings)$/i.test(file.stem)) continue;
        if ((incoming.get(file.stem) || 0) === 0) {
          issues.push({
            severity: 'info',
            kind: 'orphan',
            target: file.rel,
            message: 'Страница-сирота: на неё нет входящих [[ссылок]].',
          });
        }
      }
    }
  }

  const errors = issues.filter((i) => i.severity === 'error').length;
  const warnings = issues.filter((i) => i.severity === 'warn').length;
  const infos = issues.filter((i) => i.severity === 'info').length;

  return {
    ranAt: new Date().toISOString(),
    source,
    scannedFiles,
    summary: { errors, warnings, infos, total: issues.length },
    issues: issues.slice(0, 120),
  };
}
