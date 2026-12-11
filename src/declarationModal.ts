import { App, Modal, Notice, Setting } from 'obsidian';
import { moment } from './time';
import { tr } from './i18n';
import { normalizeStoreConfigs } from './data';
import type JapanWorkSecretaryPlugin from './main';
import { DeclarationPeriod, declarationRange } from './declaration';

/** Opened only from its command: pick the employer, the week or month, and whether names show. */
export class DeclarationModal extends Modal {
    private kind: DeclarationPeriod = 'month';
    private showNames = false;

    constructor(app: App, private plugin: JapanWorkSecretaryPlugin) {
        super(app);
    }

    onOpen() {
        const { contentEl } = this;
        contentEl.empty();
        this.modalEl.addClass('jws-modal', 'jws-declaration-dialog', 'ap', 'ap-modal');
        this.titleEl.setText(tr('Hours at other workplaces', '其他打工地点的工时'));

        const stores = normalizeStoreConfigs(this.plugin.settings.storeConfigs);
        let employer = stores[0]?.name ?? '';
        let date = moment().format('YYYY-MM-DD');

        new Setting(contentEl)
            .setName(tr('For', '交给'))
            .addDropdown(dropdown => {
                for (const store of stores) dropdown.addOption(store.name, store.name);
                dropdown.setValue(employer).onChange(value => { employer = value; });
            });
        const dateSetting = new Setting(contentEl).setName(tr('Period', '期间'));
        let dateInput: HTMLInputElement | null = null;
        const syncDateInput = () => {
            if (!dateInput) return;
            dateInput.type = this.kind === 'month' ? 'month' : 'date';
            dateInput.value = this.kind === 'month' ? date.slice(0, 7) : date;
        };
        dateSetting.addDropdown(dropdown => {
            dropdown.addOption('month', tr('Month', '月')).addOption('week', tr('Week', '周'));
            dropdown.setValue(this.kind).onChange(value => {
                this.kind = value === 'week' ? 'week' : 'month';
                syncDateInput();
            });
        });
        dateInput = dateSetting.controlEl.createEl('input', { cls: 'jws-declaration-date' });
        dateInput.onchange = () => {
            const value = dateInput?.value ?? '';
            // An emptied field stays empty: saving then asks for a date instead of using the last one.
            date = /^\d{4}-\d{2}$/.test(value) ? `${value}-01` : value;
        };
        syncDateInput();
        new Setting(contentEl)
            .setName(tr('Show other workplace names', '写出其他打工地点的店名'))
            .addToggle(toggle => toggle.setValue(this.showNames).onChange(value => { this.showNames = value; }));

        const foot = contentEl.createDiv({ cls: 'ap-modal-foot' });
        foot.createEl('button', { text: tr('Cancel', '取消') }).onClickEvent(() => this.close());
        foot.createEl('button', { text: tr('Save note', '存成笔记'), cls: 'mod-cta' }).onClickEvent(async () => {
            if (!employer || !moment(date, 'YYYY-MM-DD', true).isValid()) {
                new Notice(tr('Pick a store and a date first.', '请先选店铺和日期。'));
                return;
            }
            const { start, end } = declarationRange(this.kind, date);
            await this.plugin.saveDeclarationNote(employer, start, end, this.showNames);
            this.close();
        });
    }

    onClose() {
        this.contentEl.empty();
    }
}
