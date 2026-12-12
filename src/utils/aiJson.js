function findMatchingBrace(str, startIdx) {
    let braceCount = 0;
    let inString = false;
    let escape = false;
    
    for (let i = startIdx; i < str.length; i++) {
        const char = str[i];
        
        if (escape) {
            escape = false;
            continue;
        }
        
        if (char === '\\') {
            escape = true;
            continue;
        }
        
        if (char === '"') {
            inString = !inString;
            continue;
        }
        
        if (!inString) {
            if (char === '{') {
                braceCount++;
            } else if (char === '}') {
                braceCount--;
                if (braceCount === 0) {
                    return i;
                }
            }
        }
    }
    return -1;
}

export function cleanAiJsonText(responseText) {
    return String(responseText || '')
        .replace(/```json/gi, '')
        .replace(/```/g, '')
        .replace(/\[\d+\]/g, '')
        .trim();
}

function extractJsonObject(responseText) {
    let cleaned = cleanAiJsonText(responseText);
    const firstBrace = cleaned.indexOf('{');
    let lastBrace = -1;

    if (firstBrace !== -1) {
        lastBrace = findMatchingBrace(cleaned, firstBrace);
    }
    if (lastBrace === -1) {
        lastBrace = cleaned.lastIndexOf('}');
    }

    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
        cleaned = cleaned.substring(firstBrace, lastBrace + 1);
    }

    return cleaned;
}

function repairCommonJsonIssues(jsonText) {
    return insertMissingJsonCommas(jsonText)
        // Remove trailing commas before object/array endings.
        .replace(/,\s*([}\]])/g, '$1');
}

function isJsonWhitespace(char) {
    return /\s/.test(char);
}

function isNumberStart(char) {
    return char === '-' || (char >= '0' && char <= '9');
}

function isLiteralStart(char) {
    return char === 't' || char === 'f' || char === 'n';
}

function nextNonWhitespace(text, index) {
    for (let i = index; i < text.length; i++) {
        if (!isJsonWhitespace(text[i])) return text[i];
    }
    return '';
}

function shouldInsertComma(lastToken) {
    return lastToken === 'value';
}

function insertMissingJsonCommas(jsonText) {
    let repaired = '';
    let lastToken = 'start';
    let i = 0;

    while (i < jsonText.length) {
        const char = jsonText[i];

        if (char === '"') {
            if (shouldInsertComma(lastToken)) repaired += ',';
            repaired += char;
            i++;

            let escaped = false;
            while (i < jsonText.length) {
                const current = jsonText[i];
                repaired += current;

                if (escaped) {
                    escaped = false;
                } else if (current === '\\') {
                    escaped = true;
                } else if (current === '"') {
                    const next = nextNonWhitespace(jsonText, i + 1);
                    lastToken = next === ':' ? 'key' : 'value';
                    break;
                }
                i++;
            }
        } else if (char === '{' || char === '[') {
            if (shouldInsertComma(lastToken)) repaired += ',';
            repaired += char;
            lastToken = 'open';
        } else if (char === '}' || char === ']') {
            repaired += char;
            lastToken = 'value';
        } else if (char === ':') {
            repaired += char;
            lastToken = 'colon';
        } else if (char === ',') {
            repaired += char;
            lastToken = 'comma';
        } else if (isNumberStart(char)) {
            if (shouldInsertComma(lastToken)) repaired += ',';
            const start = i;
            i++;
            while (i < jsonText.length && /[0-9.eE+-]/.test(jsonText[i])) i++;
            repaired += jsonText.slice(start, i);
            i--;
            lastToken = 'value';
        } else if (isLiteralStart(char)) {
            if (shouldInsertComma(lastToken)) repaired += ',';
            const start = i;
            i++;
            while (i < jsonText.length && /[A-Za-z]/.test(jsonText[i])) i++;
            repaired += jsonText.slice(start, i);
            i--;
            lastToken = 'value';
        } else {
            repaired += char;
        }

        i++;
    }

    return repaired;
}

export function parseAiJsonObject(responseText) {
    const jsonText = extractJsonObject(responseText);

    try {
        return JSON.parse(jsonText);
    } catch (firstError) {
        const repaired = repairCommonJsonIssues(jsonText);
        if (repaired !== jsonText) {
            try {
                return JSON.parse(repaired);
            } catch {
                // Fall through and throw the original parse error below.
            }
        }

        throw firstError;
    }
}
