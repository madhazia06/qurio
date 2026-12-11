/**
 * Curated theme dictionary (ported from the front end). Used as an offline fallback
 * for analysis and as vocabulary hints for the LLM. It never supplies verses itself.
 */
export interface Theme {
  label: string;
  /** Regex source matched against the user's text. */
  trigger: string;
  /** Words likely to appear in the Saheeh International translation of relevant verses. */
  terms: string[];
  title: string;
}

export const THEMES = {
  patience: { label: 'Patience', trigger: 'patien|endur|persever|wait|hold on|keep going', terms: ['patient', 'patience', 'persevere', 'steadfast', 'endure'], title: 'Finding Patience' },
  gratitude: { label: 'Gratitude', trigger: 'grate|thank|blessing|appreciat|lucky', terms: ['grateful', 'thankful', 'thank', 'gratitude', 'favor upon you'], title: 'Small Good Things' },
  forgiveness: { label: 'Forgiveness', trigger: 'forgiv|guilt|regret|mistake|sorry|apolog|resent|grudge|let go', terms: ['forgive', 'forgiving', 'pardon', 'overlook', 'forgiveness'], title: 'Learning to Let Go' },
  hope: { label: 'Hope', trigger: "hope|despair|hopeless|lost|dark|give up|stuck|start again|fresh start", terms: ['hope', 'despair', 'relief', 'ease', 'good news'], title: 'Starting Again' },
  trust: { label: 'Trust in Allah', trigger: "trust|uncertain|control|plan|future|unknown|what if|decision|didn.t go", terms: ['rely', 'trust', 'sufficient for us', 'best disposer', 'entrust'], title: 'Learning to Trust' },
  repentance: { label: 'Repentance', trigger: 'repent|sin|wrong|ashamed|shame|return to|backslid|distant from', terms: ['repent', 'repentance', 'turn back', 'return to', 'turns in repentance'], title: 'Finding My Way Back' },
  mercy: { label: 'Mercy', trigger: 'mercy|compassion|gentle|kind to myself|self.?critic|harsh on', terms: ['mercy', 'merciful', 'compassion', 'kindness', 'mercy of'], title: 'Gentler With Myself' },
  justice: { label: 'Justice', trigger: 'unfair|injust|justice|oppress|treated badly|wronged|cheated', terms: ['justice', 'justly', 'oppress', 'equity', 'wrong'], title: 'What Feels Unfair' },
  family: { label: 'Family', trigger: 'family|parent|mother|father|child|kids|son\\b|daughter|sibling|brother|sister', terms: ['parents', 'mother', 'father', 'children', 'kindred'], title: 'Close to Home' },
  knowledge: { label: 'Knowledge', trigger: 'learn|study|knowledge|exam|understand|school|confus|question', terms: ['knowledge', 'learn', 'wisdom', 'reflect', 'understand'], title: "Things I'm Working Out" },
  hardship: { label: 'Hardship', trigger: 'bad|worst|failed|hard|struggl|difficult|pain|suffer|loss|lost someone|grief|sad|heavy|disappoint|fail|cry|tired|exhaust|burnout|hurt|lonely|alone', terms: ['hardship', 'difficulty', 'ease', 'affliction', 'distress', 'grieve'], title: 'A Heavy Heart' },
  provision: { label: 'Provision', trigger: 'money|job|income|provision|bill|debt|work|career|rent|salary|unemploy', terms: ['provision', 'provide', 'sustenance', 'livelihood', 'provider'], title: 'Making Ends Meet' },
  prayer: { label: 'Prayer', trigger: 'pray|prayer|salah|dua|worship|connect with god|distance from god', terms: ['prayer', 'establish prayer', 'remembrance', 'call upon me', 'supplicat'], title: 'Quiet Moments' },
  character: { label: 'Character', trigger: 'character|honest|anger|angry|pride|ego|behavio|manners|temper|jealous|envy', terms: ['truthful', 'humble', 'anger', 'arrogant', 'restrain'], title: 'Who I Want to Be' },
  relationships: { label: 'Relationships', trigger: 'friend|relationship|partner|argument|betray|marriage|husband|wife|colleague|conflict|fight', terms: ['friend', 'companion', 'spouse', 'affection', 'speak'], title: 'Between People' },
  calm: { label: 'Peace of mind', trigger: "anxi|stress|panic|overwhelm|fear|scared|worr|nervous|restless|can.t sleep|overthink", terms: ['fear', 'grieve', 'tranquil', 'hearts', 'assurance'], title: 'When Things Feel Uncertain' },
} as const satisfies Record<string, Theme>;

export type ThemeKey = keyof typeof THEMES;
export const THEME_KEYS = Object.keys(THEMES) as ThemeKey[];

const compiled = THEME_KEYS.map((k) => [k, new RegExp(THEMES[k].trigger, 'g')] as const);

/** Offline theme detection: ranked theme keys by trigger-match count. */
export function detectThemes(text: string, max = 4): ThemeKey[] {
  const s = text.toLowerCase();
  const hits: [ThemeKey, number][] = [];
  for (const [k, re] of compiled) {
    re.lastIndex = 0;
    const m = s.match(re);
    if (m) hits.push([k, m.length]);
  }
  return hits.sort((a, b) => b[1] - a[1]).slice(0, max).map(([k]) => k);
}
