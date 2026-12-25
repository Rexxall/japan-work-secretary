import test from 'node:test';
import assert from 'node:assert/strict';
// @ts-expect-error: the test shim, aliased to 'obsidian', adds a way to answer requests.
import { net } from 'obsidian';
import { AIParser, draftToShift, normalizeOvernight, parseShiftReply, shiftTimeProblem, splitRosterNames } from '../src/aiParser';
import { initialKeep, isOwnRow, noShiftsMessage } from '../src/reviewModal';
import { WageCalculator } from '../src/wageCalculator';
import { HoursTracker } from '../src/hoursTracker';
import { readFileSync } from 'node:fs';
import { DEFAULT_AI, migrateAiSettings, preferReadableKey } from '../src/ai/migrate';
import { createAiClient, describeAiError } from '../src/ai/kit';
import { collectCalendarSyncShifts } from '../src/calendarSyncPlanner';
import { cloneDefaultStoreConfigs, JapanWorkSecretaryData } from '../src/data';

(globalThis as unknown as { window: typeof globalThis }).window = globalThis;

type Seen = { url: string; headers: Record<string, string>; body?: string };
const keys = (map: Record<string, string>) => ({ getSecret: (n: string) => map[n] ?? null });
const reply = (content: string) => ({ status: 200, text: JSON.stringify({ choices: [{ message: { content } }] }) });

test('rosters go to the chosen service, with the key read from the Keychain into a header', async () => {
    let seen: Seen | undefined;
    net.handler = (request: Seen) => {
        seen = request;
        return reply('{"shifts":[{"date":"2026-11-02","startTime":"9:00","endTime":"15:00","storeName":"X"}]}');
    };
    const client = createAiClient(keys({ 'deepseek-api-key': 'TEST-KEY' }), undefined);
    const drafts = await new AIParser(client, { provider: 'deepseek', model: 'deepseek-flash' }, cloneDefaultStoreConfigs()).parseText('11/2 9-15');
    net.handler = null;
    assert.equal(seen?.url, 'https://api.deepseek.com/chat/completions');
    assert.equal(seen?.headers.Authorization, 'Bearer TEST-KEY');
    assert.ok(!seen?.url.includes('TEST-KEY'));
    assert.equal(drafts.length, 1);
    assert.equal(drafts[0].startTime, '09:00');
});

test('a key name the user typed is still read; Anthropic gets its own API', async () => {
    let seen: Seen | undefined;
    net.handler = (request: Seen) => {
        seen = request;
        return { status: 200, text: JSON.stringify({ content: [{ type: 'text', text: '{"shifts":[]}' }] }) };
    };
    const client = createAiClient(keys({ claude: 'A-KEY' }), undefined);
    await new AIParser(client, { provider: 'anthropic', model: 'claude-haiku-5-5', secretName: 'claude' }).parseText('x');
    net.handler = null;
    assert.equal(seen?.url, 'https://api.anthropic.com/v1/messages');
    assert.equal(seen?.headers['x-api-key'], 'A-KEY');
});

test('without a key nothing is sent, and the message says what to do', async () => {
    let calls = 0;
    net.handler = () => { calls++; return {}; };
    const client = createAiClient(keys({}), undefined);
    const err: unknown = await new AIParser(client, { provider: 'openai', model: 'gpt-6-luna' }).parseText('x').catch((e: unknown) => e);
    net.handler = null;
    assert.equal(calls, 0);
    assert.match(describeAiError(err), /^OpenAI: No API key selected\. Pick one from the Keychain/);
});

test('settings before 1.9.0 become one slot', () => {
    // Never set up (the shape in daily use): the new default.
    const unset = { aiProvider: 'deepseek', aiBaseUrl: '', aiModel: '', aiSecretName: '', calendarName: 'Work' };
    assert.deepEqual(migrateAiSettings(unset), DEFAULT_AI);
    assert.deepEqual(Object.keys(unset), ['calendarName'], 'old fields are removed');
    // A service the user set up keeps its key name, model and proxy address.
    assert.deepEqual(migrateAiSettings({ aiProvider: 'deepseek', aiBaseUrl: '', aiModel: 'deepseek-v4-pro', aiSecretName: 'my-deepseek' }), { provider: 'deepseek', model: 'deepseek-v4-pro', secretName: 'my-deepseek' });
    assert.deepEqual(migrateAiSettings({ aiProvider: 'custom', aiBaseUrl: 'http://localhost:2048/v1', aiModel: 'm', aiSecretName: 'proxy' }), { provider: 'custom', model: 'm', secretName: 'proxy', baseUrl: 'http://localhost:2048/v1' });
    // Shared key names are not stored twice; an empty model gets the provider's pick.
    assert.deepEqual(migrateAiSettings({ aiProvider: 'gemini', aiBaseUrl: '', aiModel: '', aiSecretName: 'gemini-api-key' }), { provider: 'gemini', model: 'gemini-3.5-flash-lite' });
    // Before 1.5.0: Gemini only.
    assert.deepEqual(migrateAiSettings({ geminiSecretName: 'old-gemini' }), { provider: 'gemini', model: 'gemini-3.5-flash-lite', secretName: 'old-gemini' });
    // Already new: unchanged.
    assert.deepEqual(migrateAiSettings({ ai: { provider: 'codex', model: 'gpt-6-luna' } }), { provider: 'codex', model: 'gpt-6-luna' });
});

test('a key name that holds nothing falls back to the shared key; a readable one is kept', () => {
    const slot = { provider: 'openai', model: 'gpt-6-luna', secretName: 'gone' };
    assert.equal(preferReadableKey(slot, keys({ 'openai-api-key': 'k' })), true);
    assert.equal(slot.secretName, undefined);
    const kept = { provider: 'openai', model: 'gpt-6-luna', secretName: 'mine' };
    assert.equal(preferReadableKey(kept, keys({ mine: 'x', 'openai-api-key': 'k' })), false);
    assert.equal(kept.secretName, 'mine');
});

test('a photo sent to a program on this computer is refused before it runs, with the next step', async () => {
    const client = createAiClient(keys({}), undefined);
    const err: unknown = await new AIParser(client, { provider: 'claude-code', model: 'haiku' }).parseImage('AAAA', 'image/png').catch((e: unknown) => e);
    assert.match(describeAiError(err), /computer|Obsidian on a computer|images/);
});

test('sample shifts are never synced to the calendar', () => {
    const data: JapanWorkSecretaryData = {
        shifts: [
            { id: 'a', date: '2026-11-02', startTime: '09:00', endTime: '15:00', storeName: 'S', calculatedHours: 6, calculatedWage: 1 },
            { id: 'sample-2026-11-03', date: '2026-11-03', startTime: '09:00', endTime: '15:00', storeName: 'Sample store', calculatedHours: 6, calculatedWage: 1, isSample: true }
        ],
        recurringShifts: [], shiftTemplates: [], exchangeRates: {}, calendarSyncState: {}, lastSyncTime: null
    } as unknown as JapanWorkSecretaryData;
    const synced = collectCalendarSyncShifts(data, '2026-11-01', '2026-11-30', true, () => { throw new Error('no recurring'); });
    assert.deepEqual(synced.map(s => s.id), ['a']);
});

// The prompt sent for the text "x" with the default store on 2026-12-10. Roster names only add to it.
const BASE_PROMPT = "\n    You extract part-time shift schedules from a message, a table or a photo of a roster.\n    Known stores and aliases:\n    - \"Store A\" aliases: \"Store A\", \"A\"\n\n    Output a JSON object {\"shifts\": [ … ]} whose items have these string keys:\n    - \"date\": \"YYYY-MM-DD\". Today is 2026-12-10. If the year is missing, use the year that puts the date closest to today: in December, a January date is next year. If a weekday is written, it must match.\n    - \"startTime\": \"HH:mm\", 24-hour.\n    - \"endTime\": \"HH:mm\", 24-hour.\n    - \"storeName\": one of the known store names above.\n\n    Example:\n    {\"shifts\": [{ \"date\": \"2026-12-10\", \"startTime\": \"17:00\", \"endTime\": \"20:45\", \"storeName\": \"Store A\" }]}\n\n    Output only the JSON, without code fences. If there are no shifts, output {\"shifts\": []}.\n    ";
const NOW = new Date('2026-12-10T00:00:00+09:00');

async function sentPrompt(names?: string[], answer = '{"shifts":[]}') {
    let body = '';
    net.handler = (request: Seen) => { body = request.body ?? ''; return reply(answer); };
    const client = createAiClient(keys({ 'deepseek-api-key': 'K' }), undefined);
    const drafts = await new AIParser(client, { provider: 'deepseek', model: 'deepseek-flash' }, cloneDefaultStoreConfigs(), NOW, names).parseText('x');
    net.handler = null;
    return { content: (JSON.parse(body) as { messages: { content: string }[] }).messages[0].content, drafts };
}

test('without roster names the prompt is the base one, word for word, with today for a missing year', async () => {
    assert.equal((await sentPrompt()).content, `${BASE_PROMPT}\n\nHere is the text to parse:\n\nx`);
    assert.equal((await sentPrompt([])).content, `${BASE_PROMPT}\n\nHere is the text to parse:\n\nx`);
    assert.equal((await sentPrompt(splitRosterNames(' , \n'))).content, `${BASE_PROMPT}\n\nHere is the text to parse:\n\nx`);
    // The setting starts empty, and settings saved before it existed (no field at all) read as no names.
    assert.match(readFileSync('src/settings.ts', 'utf8'), /\n\trosterNames: '',\n/);
    assert.deepEqual(splitRosterNames(''), []);
    assert.deepEqual(splitRosterNames(undefined), []);
});

test('without roster names a name in the reply is dropped, so the review looks as before', async () => {
    const { drafts } = await sentPrompt(undefined, '{"shifts":[{"date":"2026-12-12","startTime":"17:00","endTime":"22:00","storeName":"A","matchedName":"李"}]}');
    assert.deepEqual(drafts, [{ date: '2026-12-12', startTime: '17:00', endTime: '22:00', storeName: 'Store A' }]);
    assert.equal(isOwnRow(drafts[0], []), true);
});

test('roster names go into the prompt with the matched-name key and the past-midnight rule', async () => {
    const { content, drafts } = await sentPrompt(splitRosterNames('李, リ、Li'), '{"shifts":[{"date":"2026-12-12","startTime":"22:00","endTime":"25:00","storeName":"A","matchedName":"李"}]}');
    assert.ok(content.startsWith(BASE_PROMPT));
    assert.match(content, /"李", "リ", "Li"/);
    assert.match(content, /"matchedName"/);
    assert.match(content, /25:00/);
    assert.deepEqual(drafts, [{ date: '2026-12-12', startTime: '22:00', endTime: '01:00', storeName: 'Store A', matchedName: '李' }]);
    assert.deepEqual(Object.keys(draftToShift(drafts[0])).sort(), ['calculatedHours', 'calculatedWage', 'date', 'endTime', 'id', 'startTime', 'storeName']);
});

test('times past midnight become next-day times; times already readable and impossible ones are left as read', () => {
    const row = (startTime: string, endTime: string, date = '2026-12-12') => ({ date, startTime, endTime, storeName: 'A' });
    assert.deepEqual(normalizeOvernight(row('22:00', '25:00')), row('22:00', '01:00'));
    assert.deepEqual(normalizeOvernight(row('25:00', '26:30')), row('01:00', '02:30', '2026-12-13'));
    assert.deepEqual(normalizeOvernight(row('24:30', '28:00', '2026-12-31')), row('00:30', '04:00', '2027-01-01'));
    assert.deepEqual(normalizeOvernight(row('25:00', '02:00')), row('01:00', '02:00', '2026-12-13'));
    assert.deepEqual(normalizeOvernight(row('24:00', '26:00')), row('00:00', '02:00', '2026-12-13'));
    // Times the wage calculator already reads, 24:00 included, pass through untouched.
    for (const plain of [row('22:00', '02:00'), row('20:00', '24:00'), row('00:00', '24:00'), row('24:00', '08:00')]) assert.equal(normalizeOvernight(plain), plain);
    // Rows that cannot become a real shift come back as read, and are flagged.
    for (const odd of [row('48:00', '50:00'), row('10:00', '35:00'), row('12:60', '13:00'), row('09:00', '33:00'), row('25:00', '01:00'), row('47:00', '47:30')]) {
        assert.equal(normalizeOvernight(odd), odd);
        assert.equal(shiftTimeProblem(odd), 'unreadable');
    }
    assert.equal(shiftTimeProblem(row('09:00', '09:00')), 'empty');
    assert.equal(shiftTimeProblem(row('24:00', '00:00')), 'empty');
    assert.equal(shiftTimeProblem(row('00:00', '24:00')), null);
    assert.equal(shiftTimeProblem(row('22:00', '01:00')), null);
    const drafts = parseShiftReply('[{"date":"2026-12-12","startTime":"22:00","endTime":"25:00","storeName":"A"},{"date":"2026-12-12","startTime":"25:00","endTime":"26:30","storeName":"A"},{"date":"2026-12-12","startTime":"9:00","endTime":"49:00","storeName":"A"}]', n => n);
    assert.deepEqual(drafts.map(d => `${d.date} ${d.startTime}-${d.endTime}`), ['2026-12-12 22:00-01:00', '2026-12-13 01:00-02:30', '2026-12-12 09:00-49:00']);
});

test('a 22:00-25:00 shift gets real hours, late-night pay and counts toward 28 hours', () => {
    const band = { baseWage: 1200, morningWage: 1300, eveningWage: 1440, nightWage: 1500, holidayBonus: 0, commutingAllowance: 0 };
    const settings = { ...band, overtimeRate: 1.25, customHolidays: [], storeConfigs: [{ name: 'A', aliases: [], wageBands: [{ effectiveFrom: '2026-01-01', ...band }] }] };
    const calc = new WageCalculator(settings as unknown as ConstructorParameters<typeof WageCalculator>[0]);
    const days = ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12'];
    const reply = JSON.stringify(days.map(date => ({ date, startTime: '20:00', endTime: '25:00', storeName: 'A' })));
    const shifts = parseShiftReply(reply, n => n).map((draft, i) => {
        const wage = calc.calculateShiftWage(draft.date, draft.startTime, draft.endTime, false, undefined, 'A');
        return { id: String(i), ...draft, calculatedHours: wage.totalHours, calculatedWage: wage.wageAmount };
    });
    assert.equal(shifts[0].calculatedHours, 5);
    assert.equal(shifts[0].calculatedWage, 2 * 1440 + 3 * 1500);
    const peak = new HoursTracker().checkPeak7DayWindow(shifts, '2026-12-12');
    assert.equal(peak.totalHoursLast7Days, 30);
    assert.equal(peak.isOverLimit, true);
});

test('only the user’s rows start ticked; look-alike names do not', () => {
    const names = splitRosterNames('田中, タナカ');
    const row = (matchedName?: string) => ({ date: '2026-12-12', startTime: '17:00', endTime: '22:00', storeName: 'A', ...(matchedName ? { matchedName } : {}) });
    assert.equal(initialKeep([], row('田中'), names), true);
    assert.equal(initialKeep([], row('ﾀﾅｶ'), names), true, 'half-width katakana is the same name');
    assert.equal(initialKeep([], row(' 田中 '), names), true);
    assert.equal(initialKeep([], row('田中(大)'), names), false);
    assert.equal(initialKeep([], row('田中 美咲'), names), false);
    assert.equal(initialKeep([], row('中田'), names), false);
    assert.equal(initialKeep([], row(), names), true, 'a row without a name was still asked for as the user’s');
    const saved = [{ id: 's', ...row(), calculatedHours: 5, calculatedWage: 0 }];
    assert.equal(initialKeep(saved, row('田中'), names), false, 'already saved stays unticked');
    // Without names: exactly the old rule, duplicates unticked and everything else ticked.
    assert.equal(initialKeep([], row('誰か'), []), true);
    assert.equal(initialKeep(saved, row(), []), false);
});

test('an empty read keeps the old notice without roster names and points at the setting with them', () => {
    assert.equal(noShiftsMessage([]), 'No shifts found.');
    assert.equal(noShiftsMessage(splitRosterNames('')), 'No shifts found.');
    const withNames = noShiftsMessage(['佐藤', 'サトウ']);
    assert.match(withNames, /佐藤, サトウ/);
    assert.match(withNames, /My name on the roster/);
});

test('a roster read by agy on this computer is not left in its conversation history', () => {
    assert.match(readFileSync('src/aiParser.ts', 'utf8'), /cleanupConversation: true/);
});
