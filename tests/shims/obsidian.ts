// Tests run in Node, where the Obsidian app is not available. Only what the tested modules use.
// moment is installed with the obsidian package (its own dependency), the same library Obsidian ships.
import moment from 'moment';
export { moment };
export const locale = { language: 'en' };
export function getLanguage(): string {
    return locale.language;
}
/** Tests that need a reply set `net.handler`; otherwise there is no network. */
export const net: { handler: null | ((request: { url: string; method: string; headers: Record<string, string>; body?: string }) => unknown) } = { handler: null };
export function requestUrl(request: { url: string; method: string; headers: Record<string, string>; body?: string }): Promise<unknown> {
    if (!net.handler) throw new Error('No network in tests.');
    return Promise.resolve(net.handler(request));
}
export const Platform = { isDesktopApp: false };
/** Lets modules that define a modal load; tests only call their plain functions. */
export class Modal {
    constructor(public app?: unknown) {}
}

/** Notices are not shown in tests. */
export class Notice {
    constructor(_message?: string, _timeout?: number) {}
}
