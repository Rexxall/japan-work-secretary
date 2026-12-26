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
/** Base classes for loading the plugin and its views without the app. */
export class Plugin {
    constructor(public app?: unknown) {}
}
export class PluginSettingTab {
    containerEl = { addClass() {} };
}
export class SettingPage {}
export class ItemView {}
// Imported by the plugin, unused by the dashboard tests.
export class BasesView {}
export const apiVersion = undefined;
export const Keymap = {}, Setting = undefined, SecretComponent = undefined;
export const parsePropertyId = undefined, requireApiVersion = () => false, setIcon = undefined;
export const arrayBufferToBase64 = undefined, normalizePath = undefined;
/** Keeps the last menu shown, so a test can pick an entry by its title. */
export class Menu {
    static last: Menu;
    items = new Map<string, () => unknown>();
    addItem(build: (item: unknown) => void) {
        let title = '';
        const item = { setTitle: (text: string) => { title = text; return item; }, setIcon: () => item, onClick: (run: () => unknown) => { this.items.set(title, run); return item; } };
        build(item);
        return this;
    }
    showAtMouseEvent() { Menu.last = this; }
}
export class Modal {
    constructor(public app?: unknown) {}
    open() {}
    close() {}
}

/** Notices are not shown in tests; one that checks them sets `show`. */
export class Notice {
    static show: (message: string) => void = () => {};
    constructor(message = '', _timeout?: number) { Notice.show(message); }
}
