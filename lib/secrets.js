/**
 * Расширенный детерминированный сканер секретов для плагина «Память DocWiki».
 * Проверяет текст до сохранения черновиков, отправки в DocWiki и передачи в LLM.
 * Исходные значения секретов в отчёт не возвращаются — только маскированные фрагменты.
 */

export const SECRET_RULE_DEFS = Object.freeze([
  {
    id: 'github',
    severity: 'high',
    labelRu: 'Токены GitHub (ghp_, github_pat_, gho_)',
    labelEn: 'GitHub tokens (ghp_, github_pat_, gho_)',
    pattern: /\b(?:github_pat_[A-Za-z0-9_]{20,}|gh[pousr]_[A-Za-z0-9]{20,})\b/g,
  },
  {
    id: 'ai_api',
    severity: 'high',
    labelRu: 'Ключи AI-провайдеров (sk-…, sk-ant-…, AIza…)',
    labelEn: 'AI provider API keys (sk-…, sk-ant-…, AIza…)',
    pattern: /\b(?:sk-ant-[A-Za-z0-9_-]{20,}|sk-(?:proj-)?[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35})\b/g,
  },
  {
    id: 'aws',
    severity: 'high',
    labelRu: 'Ключи AWS (AKIA… / ASIA…)',
    labelEn: 'AWS access keys (AKIA… / ASIA…)',
    pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
  },
  {
    id: 'pem',
    severity: 'high',
    labelRu: 'Приватные ключи PEM / SSH',
    labelEn: 'PEM / SSH private keys',
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g,
  },
  {
    id: 'telegram',
    severity: 'high',
    labelRu: 'Токены ботов Telegram',
    labelEn: 'Telegram bot tokens',
    pattern: /\b\d{8,10}:[A-Za-z0-9_-]{30,}\b/g,
  },
  {
    id: 'jwt_bearer',
    severity: 'medium',
    labelRu: 'Токены JWT и заголовки Bearer',
    labelEn: 'JWT tokens and Bearer headers',
    pattern: /\b(?:eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|Bearer\s+[A-Za-z0-9._~+/=-]{24,})\b/g,
  },
  {
    id: 'env_secret',
    severity: 'medium',
    labelRu: 'Секретные переменные (.env: PASSWORD, TOKEN, API_KEY)',
    labelEn: 'Environment secrets (.env: PASSWORD, TOKEN, API_KEY)',
    pattern: /\b(?:[A-Z0-9_]*(?:PASSWORD|PASSWD|SECRET|API_KEY|ACCESS_KEY|PRIVATE_KEY|AUTH_TOKEN|CLIENT_SECRET))\s*[:=]\s*['"]?([^\s'"#]{8,})['"]?/gi,
  },
  {
    id: 'card',
    severity: 'medium',
    labelRu: 'Номера банковских карт (проверка Луна)',
    labelEn: 'Payment card numbers (Luhn check)',
    pattern: /\b(?:\d[ -]?){15}\d\b/g,
  },
]);

export function defaultSecretRules() {
  return Object.fromEntries(SECRET_RULE_DEFS.map((rule) => [rule.id, true]));
}

/** Проверка контрольной суммы Луна, чтобы отсечь случайные числовые идентификаторы. */
function isValidLuhn(raw) {
  const digits = raw.replace(/[^0-9]/g, '');
  if (digits.length !== 16) return false;
  if (/^(\d)\1{15}$/.test(digits)) return false;
  let sum = 0;
  let dbl = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let n = Number(digits[i]);
    if (dbl) {
      n *= 2;
      if (n > 9) n -= 9;
    }
    sum += n;
    dbl = !dbl;
  }
  return sum % 10 === 0;
}

/** Маскирует найденный секрет, оставляя лишь короткий префикс и суффикс для идентификации. */
export function maskSecret(value, ruleId) {
  const str = String(value ?? '');
  if (ruleId === 'pem') return '-----BEGIN ••• PRIVATE KEY-----';
  if (str.length <= 8) return '••••••••';
  const head = str.slice(0, Math.min(4, Math.floor(str.length / 4)));
  const tail = str.slice(-Math.min(4, Math.floor(str.length / 4)));
  return `${head}••••••${tail}`;
}

/** Вычисляет номер строки и столбца (1-based) по смещению в тексте. */
function locateOffset(text, index) {
  let line = 1;
  let lastBreak = -1;
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) {
      line += 1;
      lastBreak = i;
    }
  }
  return { line, column: index - lastBreak };
}

/**
 * Сканирует текст на наличие секретов и возвращает список находок и безопасную версию текста.
 * @param {string} text
 * @param {Record<string, boolean>} [enabledRules]
 */
export function scanSecrets(text, enabledRules) {
  const source = typeof text === 'string' ? text : '';
  if (!source) {
    return { clean: true, count: 0, findings: [], redactedText: '' };
  }
  const activeMap = enabledRules && typeof enabledRules === 'object' ? enabledRules : defaultSecretRules();
  const matches = [];

  for (const rule of SECRET_RULE_DEFS) {
    if (activeMap[rule.id] === false) continue;
    const regex = new RegExp(rule.pattern.source, rule.pattern.flags);
    let m;
    while ((m = regex.exec(source)) !== null) {
      const fullMatch = m[0];
      if (!fullMatch) {
        regex.lastIndex += 1;
        continue;
      }
      if (rule.id === 'card' && !isValidLuhn(fullMatch)) continue;
      if (rule.id === 'env_secret') {
        const val = m[1] ?? '';
        // Отсеиваем шаблоны-заглушки в примерах документации.
        if (/^(?:example|placeholder|changeme|your[_-]|xxx+|•+|\*+|<[^>]+>|\$\{[^}]+\})$/i.test(val)) {
          continue;
        }
      }
      matches.push({
        ruleId: rule.id,
        severity: rule.severity,
        start: m.index,
        end: m.index + fullMatch.length,
        raw: fullMatch,
        masked: maskSecret(fullMatch, rule.id),
      });
    }
  }

  // Сортируем по позиции и убираем вложенные перекрытия.
  matches.sort((a, b) => a.start - b.start || b.end - a.end);
  const filtered = [];
  let cursor = -1;
  for (const item of matches) {
    if (item.start < cursor) continue;
    filtered.push(item);
    cursor = item.end;
  }

  let redacted = '';
  let prev = 0;
  const findings = filtered.map((item) => {
    redacted += source.slice(prev, item.start) + `[REDACTED:${item.ruleId}]`;
    prev = item.end;
    const pos = locateOffset(source, item.start);
    return {
      ruleId: item.ruleId,
      severity: item.severity,
      line: pos.line,
      column: pos.column,
      masked: item.masked,
    };
  });
  redacted += source.slice(prev);

  return {
    clean: findings.length === 0,
    count: findings.length,
    findings,
    redactedText: redacted,
  };
}
