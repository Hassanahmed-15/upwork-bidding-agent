/**
 * Enforces the freelancer's proposal style rules deterministically after the LLM
 * writes a draft: no em/en dashes, no stiff AI openers, contractions, short length,
 * and a closing question.
 */

const GENERIC_OPENERS: RegExp[] = [
  /^\s*(dear|hello|hi|hey)\s+(hiring\s+manager|sir|madam|client|there)\b[^\n]*\n*/i,
  /^\s*greetings[^\n]*\n*/i,
  /^\s*i hope (this|you)[^.!\n]*[.!]\s*/i,
  /^\s*i am writing to[^.!\n]*[.!]\s*/i,
  /^\s*as an? (experienced|seasoned|skilled|passionate|dedicated)[^.!\n]*[.!]\s*/i,
  /^\s*i (have|'ve) (carefully )?(read|reviewed|gone through) your (job )?(post|posting|description)[^.!\n]*[.!]\s*/i,
  /^\s*thank you for (posting|the opportunity)[^.!\n]*[.!]\s*/i,
];

const STIFF_PHRASES: [RegExp, string][] = [
  [/\bI am\b/g, "I'm"],
  // Only before a past participle ("I have built" -> "I've built"), never "I have experience".
  [/\bI have(?=\s+(?:\w+ed|built|done|made|been|seen|written|run|got|shipped|led|taught|won)\b)/g, "I've"],
  [/\bI will\b/g, "I'll"],
  [/\bI would\b/g, "I'd"],
  [/\byou are\b/g, "you're"],
  [/\bYou are\b/g, "You're"],
  [/\bit is\b/g, "it's"],
  [/\bIt is\b/g, "It's"],
  [/\bdo not\b/g, "don't"],
  [/\bDo not\b/g, "Don't"],
  [/\bdoes not\b/g, "doesn't"],
  [/\bcannot\b/g, "can't"],
  [/\bthat is\b/g, "that's"],
  [/\blet us\b/g, "let's"],
  [/\bwe will\b/g, "we'll"],
  [/\bthere is\b/g, "there's"],
  [/\bwhat is\b/g, "what's"],
];

const BANNED_WORDS = [/\bdelve\b/i, /\btapestry\b/i, /\bleverage\b/i, /\bseamless(ly)?\b/i, /\bin today's (fast-paced|digital)/i, /\bI am thrilled\b/i, /\bunparalleled\b/i];

export interface StyleReport {
  text: string;
  fixes: string[];
  warnings: string[];
  wordCount: number;
}

export function removeDashes(text: string): string {
  return (
    text
      // "word — word" / "word—word" become a comma clause
      .replace(/\s*[—―]\s*/g, ', ')
      // en dash in numeric ranges becomes a hyphen; elsewhere a comma
      .replace(/(\d)\s*–\s*(\d)/g, '$1-$2')
      .replace(/\s*–\s*/g, ', ')
      // spaced double hyphen used as an em dash
      .replace(/\s+--\s+/g, ', ')
      .replace(/,\s*,/g, ',')
      .replace(/,\s*([.!?])/g, '$1')
  );
}

function stripMarkdownHeadings(text: string): string {
  return text
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\*\*([^*\n]{1,60})\*\*:?\s*$/gm, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1');
}

export function enforceProposalStyle(input: string, opts: { maxWords?: number } = {}): StyleReport {
  const fixes: string[] = [];
  const warnings: string[] = [];
  let text = input.replace(/\r\n/g, '\n').trim();

  const noDash = removeDashes(text);
  if (noDash !== text) fixes.push('Removed em/en dashes');
  text = noDash;

  const noHead = stripMarkdownHeadings(text);
  if (noHead !== text) fixes.push('Removed headings/bold formatting');
  text = noHead;

  for (const re of GENERIC_OPENERS) {
    const next = text.replace(re, '');
    if (next !== text) {
      fixes.push('Removed generic opener');
      text = next.trimStart();
      text = text.charAt(0).toUpperCase() + text.slice(1);
    }
  }

  let contractions = 0;
  for (const [re, rep] of STIFF_PHRASES) {
    text = text.replace(re, () => {
      contractions += 1;
      return rep;
    });
  }
  if (contractions) fixes.push(`Applied ${contractions} contraction(s)`);

  text = text.replace(/\n{3,}/g, '\n\n').trim();

  for (const re of BANNED_WORDS) if (re.test(text)) warnings.push(`Contains AI-sounding phrase: ${re.source.replace(/\\b/g, '')}`);

  // The optional AI-assistance note (§9.7) may follow the closing question.
  const trimmedEnd = text.trimEnd().replace(/\n*\(AI-assisted draft[^)]*\)\s*$/, '');
  if (!/\?\s*$/.test(trimmedEnd.split('\n').filter(Boolean).slice(-2).join(' '))) warnings.push('Does not end with a question');

  const wordCount = text.split(/\s+/).filter(Boolean).length;
  const maxWords = opts.maxWords ?? 220;
  if (wordCount > maxWords) warnings.push(`Long proposal: ${wordCount} words (target under ${maxWords})`);

  return { text, fixes, warnings, wordCount };
}
