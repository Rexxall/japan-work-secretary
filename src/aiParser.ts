import { Shift, StoreConfig, normalizeStoreConfigs } from './data';
import { AiError } from './ai/kit';
import type { AiClient, AiSlot, ContentPart } from './vendor/rex-ai-kit/index';
import { getProvider } from './vendor/rex-ai-kit/index';

/** Fields the model is asked for; everything else is worked out locally. */
export interface ParsedShiftDraft {
    date: string;
    startTime: string;
    endTime: string;
    storeName: string;
    /** The name the model read on the roster for this row; only asked for when roster names are set. Never saved. */
    matchedName?: string;
}

const HHMM = /^(\d{2}):(\d{2})$/;

/**
 * Minutes from the start of the date for an HH:mm time, or null when the wage calculator cannot read it:
 * hours 00–23 with minutes 00–59, and exactly 24:00 (midnight at the end of the day), are the times it reads.
 */
function readableMinutes(time: string): number | null {
    const match = HHMM.exec(time);
    if (!match) return null;
    const [h, m] = [Number(match[1]), Number(match[2])];
    if (m > 59) return null;
    if (h < 24) return h * 60 + m;
    return h === 24 && m === 0 ? 1440 : null;
}

/** The YYYY-MM-DD date `days` after `date`. */
function addDays(date: string, days: number): string {
    if (!days) return date;
    const [y, mo, d] = date.split('-').map(Number);
    const day = new Date(Date.UTC(y, mo - 1, d + days));
    return `${day.getUTCFullYear()}-${String(day.getUTCMonth() + 1).padStart(2, '0')}-${String(day.getUTCDate()).padStart(2, '0')}`;
}

/** The latest hour a roster's past-midnight notation is taken to mean; 30:00 is 06:00 the next morning. */
const LATEST_ROSTER_HOUR = 30;

/**
 * Rosters in Japan write late shifts past midnight as 25:00 or 26:30, which the wage calculator cannot read.
 * Only those times are rewritten: a start of 24:30 or later moves the shift to the next date, an end past 24:00
 * becomes the early-morning time (the wage calculator already treats an end before the start as the next day).
 * Every time the calculator already reads, 24:00 included, is returned as is, as the same object. A row that
 * cannot be rewritten into a real shift (minutes above 59, hours above 30, no length, a day or more) is also
 * returned as is, so the review can show what was read and flag it with `shiftTimeProblem`.
 */
export function normalizeOvernight<T extends { date: string; startTime: string; endTime: string }>(draft: T): T {
    if (readableMinutes(draft.startTime) !== null && readableMinutes(draft.endTime) !== null) return draft;
    const start = HHMM.exec(draft.startTime);
    const end = HHMM.exec(draft.endTime);
    if (!start || !end) return draft;
    const [sh, sm, eh, em] = [start[1], start[2], end[1], end[2]].map(Number);
    if (sm > 59 || em > 59 || sh > LATEST_ROSTER_HOUR || eh > LATEST_ROSTER_HOUR) return draft;
    const s = sh * 60 + sm;
    const raw = eh * 60 + em;
    // Both written past midnight (26:00–25:00): already on the next day, so an end before the start is a slip, not
    // another day later.
    if (sh >= 24 && eh >= 24 && raw <= s) return draft;
    const e = raw > s ? raw : raw + 1440;
    if (e - s <= 0 || e - s >= 1440) return draft;
    const hhmm = (minutes: number) => `${String(Math.floor((minutes % 1440) / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    return { ...draft, date: addDays(draft.date, Math.floor(s / 1440)), startTime: hhmm(s), endTime: hhmm(e) };
}

/**
 * Why a row's times cannot be a real shift, or null when they can: `unreadable` for a time the wage calculator
 * cannot read (12:60, 47:00, 10:00–35:00), `empty` when start and end are the same moment, which counts 0 hours.
 * Such rows start unticked in the review.
 */
export function shiftTimeProblem(draft: { startTime: string; endTime: string }): 'unreadable' | 'empty' | null {
    const s = readableMinutes(draft.startTime);
    const raw = readableMinutes(draft.endTime);
    if (s === null || raw === null) return 'unreadable';
    // As the wage calculator counts it: an end before the start is on the next day.
    const e = raw < s ? raw + 1440 : raw;
    return e === s ? 'empty' : null;
}

/**
 * One moment written one way, for comparing shifts: past-midnight times as next-day times, and 24:00 as 00:00
 * (of the next day for a start). 20:00–24:00 and 20:00–00:00, or a 22:00–25:00 saved by 1.9.2 and the
 * 22:00–01:00 read now, are the same shift. Keep 00:00–24:00 distinct from a zero-hour shift.
 */
export function sameMomentKey(shift: { date: string; startTime: string; endTime: string }): string {
    let { date, startTime, endTime } = normalizeOvernight(shift);
    if (endTime === '24:00' && startTime !== '00:00') endTime = '00:00';
    if (startTime === '24:00') { date = addDays(date, 1); startTime = '00:00'; }
    return `${date} ${startTime} ${endTime}`;
}

/** Splits the roster-name setting on commas (ASCII or Japanese/Chinese) and new lines. */
export function splitRosterNames(value: string | undefined): string[] {
    return (value ?? '').split(/[,，、\n]/).map(name => name.trim()).filter(Boolean);
}

const nameKey = (name: string) => name.normalize('NFKC').replace(/\s+/g, '').toLowerCase();

/** True when the name read on the roster is exactly one of the user's names, ignoring width, spaces and case. */
export function isRosterNameMatch(matchedName: string, names: string[]): boolean {
    const key = nameKey(matchedName);
    return key !== '' && names.some(name => nameKey(name) === key);
}

/**
 * Turn the model's reply into shift drafts. Rows with a malformed date or time are
 * dropped rather than guessed, because a wrong shift is worse than a missing one.
 */
export function parseShiftReply(reply: string, normalizeStoreName: (name: string) => string): ParsedShiftDraft[] {
    const cleaned = reply.replace(/```json/g, '').replace(/```/g, '').trim();
    const parsed: unknown = JSON.parse(cleaned);
    if (!Array.isArray(parsed)) throw new Error('The reply was not a list of shifts.');
    const drafts: ParsedShiftDraft[] = [];
    for (const item of parsed as unknown[]) {
        if (!item || typeof item !== 'object') continue;
        const row = item as Record<string, unknown>;
        const date = typeof row.date === 'string' ? row.date.trim() : '';
        const startTime = typeof row.startTime === 'string' ? row.startTime.trim().padStart(5, '0') : '';
        const endTime = typeof row.endTime === 'string' ? row.endTime.trim().padStart(5, '0') : '';
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !HHMM.test(startTime) || !HHMM.test(endTime)) continue;
        const draft: ParsedShiftDraft = { date, startTime, endTime, storeName: normalizeStoreName(typeof row.storeName === 'string' ? row.storeName : '') };
        const matchedName = typeof row.matchedName === 'string' ? row.matchedName.trim() : '';
        if (matchedName) draft.matchedName = matchedName;
        drafts.push(normalizeOvernight(draft));
    }
    return drafts;
}

export function draftToShift(draft: ParsedShiftDraft): Shift {
    const { matchedName: _matchedName, ...fields } = draft;
    return { id: crypto.randomUUID(), ...fields, calculatedWage: 0, calculatedHours: 0 };
}

export class AIParser {
    private storeConfigs: StoreConfig[];

    private names: string[];

    /** `names`: how the user appears on a shared roster. Empty keeps the prompt and the result as before. */
    constructor(private client: AiClient, private slot: AiSlot, storeConfigs: StoreConfig[] = [], private now: Date = new Date(), names: string[] = []) {
        this.storeConfigs = normalizeStoreConfigs(storeConfigs);
        this.names = names.map(name => name.trim()).filter(Boolean);
    }

    /** The prompt sent with the text or image. Public so tests can pin it. */
    public get parsePrompt(): string {
        return this.names.length ? `${this.basePrompt}${this.rosterPrompt}` : this.basePrompt;
    }

    private get rosterPrompt(): string {
        return `
    The roster may list several people. Only output the shifts of ONE person, who appears on it as: ${this.names.map(name => JSON.stringify(name)).join(', ')} (different spellings of the same person).
    - Names that only look alike are other people: "田中" is not "田中(大)" or "田中 美咲", "Li" is not "Lin". Skip a row or column unless its name is clearly one of the above.
    - Add the key "matchedName" to every item: the name exactly as written on the roster for that shift.
    - Copy times past midnight as written, for example "25:00" or "26:30"; they may be 24:00 or later.
    `;
    }

    private get today(): string {
        const pad = (n: number) => String(n).padStart(2, '0');
        return `${this.now.getFullYear()}-${pad(this.now.getMonth() + 1)}-${pad(this.now.getDate())}`;
    }

    private get basePrompt(): string {
        const storeLines = this.storeConfigs.map(store =>
            `- "${store.name}" aliases: ${store.aliases.map(alias => `"${alias}"`).join(', ')}`
        ).join('\n');

        return `
    You extract part-time shift schedules from a message, a table or a photo of a roster.
    Known stores and aliases:
    ${storeLines}

    Output a JSON object {"shifts": [ … ]} whose items have these string keys:
    - "date": "YYYY-MM-DD". Today is ${this.today}. If the year is missing, use the year that puts the date closest to today: in December, a January date is next year. If a weekday is written, it must match.
    - "startTime": "HH:mm", 24-hour.
    - "endTime": "HH:mm", 24-hour.
    - "storeName": one of the known store names above.

    Example:
    {"shifts": [{ "date": "${this.today}", "startTime": "17:00", "endTime": "20:45", "storeName": "${this.storeConfigs[0]?.name || 'Store A'}" }]}

    Output only the JSON, without code fences. If there are no shifts, output {"shifts": []}.
    `;
    }

    private normalizeStoreName(rawStoreName: string): string {
        const normalized = (rawStoreName || '').trim();
        const match = this.storeConfigs.find(store =>
            store.name === normalized || store.aliases.includes(normalized)
        );
        return match?.name || normalized || this.storeConfigs[0].name;
    }

    /** Parse an image already read from the vault, as base64. */
    public async parseImage(base64Image: string, mimeType: string, signal?: AbortSignal): Promise<ParsedShiftDraft[]> {
        return this.generate([{ type: 'text', text: this.parsePrompt }, { type: 'image', mime: mimeType, data: base64Image }], signal);
    }

    public async parseText(text: string, signal?: AbortSignal): Promise<ParsedShiftDraft[]> {
        return this.generate(`${this.parsePrompt}\n\nHere is the text to parse:\n\n${text}`, signal);
    }

    private async generate(content: string | ContentPart[], signal?: AbortSignal): Promise<ParsedShiftDraft[]> {
        const local = !!getProvider(this.slot.provider)?.localAgent;
        const reply = await this.client.complete(this.slot, { messages: [{ role: 'user', content }], json: true, signal, timeoutMs: local ? 180_000 : 90_000, cleanupConversation: true }); // agy would keep the roster text under ~/.gemini
        const provider = this.client.provider(this.slot).name;
        const drafts = parseShiftReply(JSON.stringify(parseJsonArray(reply.text, provider)), name => this.normalizeStoreName(name));
        // Without roster names the result keeps today's shape, whatever the model adds.
        if (!this.names.length) drafts.forEach(draft => { delete draft.matchedName; });
        return drafts;
    }
}

/** Strips code fences and pulls the first JSON array out of a reply, bare or wrapped in an object. */
export function parseJsonArray(reply: string, provider?: string): unknown[] {
    const cleaned = reply.replace(/```(?:json)?/g, '').trim();
    const bad = () => new AiError('Unreadable reply', 'bad-response', undefined, undefined, provider);
    let parsed: unknown;
    try { parsed = JSON.parse(cleaned); } catch { throw bad(); }
    if (Array.isArray(parsed)) return parsed as unknown[];
    if (parsed && typeof parsed === 'object') {
        const inner = Object.values(parsed).find((v): v is unknown[] => Array.isArray(v));
        return inner ?? [parsed];
    }
    throw bad();
}
