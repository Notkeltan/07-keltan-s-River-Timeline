// River Timeline Plugin - Main Entry Point

import { 
    App, 
    Plugin, 
    PluginSettingTab, 
    Setting,
    WorkspaceLeaf,
    Notice
} from 'obsidian';
import { RiverTimelineView, VIEW_TYPE_RIVER_TIMELINE } from './RiverTimelineView';
import { RiverTimelineSettings, DEFAULT_SETTINGS } from './types';

export default class RiverTimelinePlugin extends Plugin {
    settings: RiverTimelineSettings;
    
    async onload(): Promise<void> {
        console.log('Loading River Timeline plugin');
        
        await this.loadSettings();
        
        // Register the custom view
        this.registerView(
            VIEW_TYPE_RIVER_TIMELINE,
            (leaf) => new RiverTimelineView(leaf, this)
        );
        
        // Add ribbon icon
        this.addRibbonIcon('waves', 'Open River Timeline', () => {
            this.activateView();
        });
        
        // Add commands
        this.addCommand({
            id: 'open-river-timeline',
            name: 'Open River Timeline',
            callback: () => {
                this.activateView();
            }
        });
        
        this.addCommand({
            id: 'open-river-timeline-this-week',
            name: 'Open River Timeline - This Week',
            callback: () => {
                this.activateView(true);
            }
        });
        
        this.addCommand({
            id: 'open-river-timeline-review-mode',
            name: 'Open River Timeline - Review Mode',
            callback: () => {
                this.activateView(false, true);
            }
        });
        
        // Add settings tab
        this.addSettingTab(new RiverTimelineSettingTab(this.app, this));
    }
    
    async onunload(): Promise<void> {
        console.log('Unloading River Timeline plugin');
        this.app.workspace.detachLeavesOfType(VIEW_TYPE_RIVER_TIMELINE);
    }
    
    async loadSettings(): Promise<void> {
        this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
        
        // Migrate legacy ambience volume values (previously 0-1) to 0-100%
        const migrated = this.normalizeSettings();
        if (migrated) {
            await this.saveSettings();
        }
    }
    
    async saveSettings(): Promise<void> {
        await this.saveData(this.settings);
    }

    private normalizeSettings(): boolean {
        let changed = false;

        const rawVolume = this.settings.ambienceVolume;

        if (!Number.isFinite(rawVolume)) {
            this.settings.ambienceVolume = DEFAULT_SETTINGS.ambienceVolume;
            return true;
        }

        // If value looks like the old 0-1 range, convert to percentage
        if (rawVolume <= 1) {
            this.settings.ambienceVolume = Math.round(rawVolume * 100);
            changed = true;
        }

        // Clamp to valid percentage range
        if (this.settings.ambienceVolume > 100) {
            this.settings.ambienceVolume = 100;
            changed = true;
        } else if (this.settings.ambienceVolume < 0) {
            this.settings.ambienceVolume = 0;
            changed = true;
        }

        return changed;
    }
    
    async activateView(thisWeek: boolean = false, reviewMode: boolean = false): Promise<void> {
        const { workspace } = this.app;
        
        let leaf: WorkspaceLeaf | null = null;
        const leaves = workspace.getLeavesOfType(VIEW_TYPE_RIVER_TIMELINE);
        
        if (leaves.length > 0) {
            // View already exists, reveal it
            leaf = leaves[0];
        } else {
            // Create new view
            leaf = workspace.getLeaf('tab');
            if (leaf) {
                await leaf.setViewState({ type: VIEW_TYPE_RIVER_TIMELINE, active: true });
            }
        }
        
        if (leaf) {
            workspace.revealLeaf(leaf);
            
            // Apply initial filters if specified (wait a tick for view to be ready)
            setTimeout(() => {
                const view = leaf?.view;
                if (view && view instanceof RiverTimelineView) {
                    if (thisWeek) {
                        view.filterState.showOnlyThisWeek = true;
                    }
                    if (reviewMode) {
                        view.isReviewMode = true;
                    }
                    // Re-render if filters were applied
                    if (thisWeek || reviewMode) {
                        view.render();
                    }
                }
            }, 100);
        }
    }
}

class RiverTimelineSettingTab extends PluginSettingTab {
    plugin: RiverTimelinePlugin;
    
    constructor(app: App, plugin: RiverTimelinePlugin) {
        super(app, plugin);
        this.plugin = plugin;
    }
    
    display(): void {
        const { containerEl } = this;
        containerEl.empty();
        
        containerEl.createEl('h1', { text: '🌊 River Timeline Settings' });
        
        // ===== Display Settings =====
        containerEl.createEl('h2', { text: 'Display' });
        
        new Setting(containerEl)
            .setName('Card size')
            .setDesc('Size of note cards in the timeline')
            .addDropdown(dropdown => {
                dropdown
                    .addOption('compact', 'Compact')
                    .addOption('normal', 'Normal')
                    .addOption('large', 'Large')
                    .setValue(this.plugin.settings.cardSize)
                    .onChange(async (value: 'compact' | 'normal' | 'large') => {
                        this.plugin.settings.cardSize = value;
                        await this.plugin.saveSettings();
                    });
            });
        
        new Setting(containerEl)
            .setName('Animation speed')
            .setDesc('Speed of card and stream animations')
            .addDropdown(dropdown => {
                dropdown
                    .addOption('slow', 'Slow')
                    .addOption('medium', 'Medium')
                    .addOption('fast', 'Fast')
                    .setValue(this.plugin.settings.animationSpeed)
                    .onChange(async (value: 'slow' | 'medium' | 'fast') => {
                        this.plugin.settings.animationSpeed = value;
                        await this.plugin.saveSettings();
                    });
            });
        
        new Setting(containerEl)
            .setName('Preview length')
            .setDesc('Number of words to show in card preview')
            .addSlider(slider => {
                slider
                    .setLimits(20, 100, 10)
                    .setValue(this.plugin.settings.previewLength)
                    .setDynamicTooltip()
                    .onChange(async (value) => {
                        this.plugin.settings.previewLength = value;
                        await this.plugin.saveSettings();
                    });
            });
        
        new Setting(containerEl)
            .setName('Show parchment texture')
            .setDesc('Add a paper-like background texture (toggleable)')
            .addToggle(toggle => {
                toggle
                    .setValue(this.plugin.settings.showParchmentTexture)
                    .onChange(async (value) => {
                        this.plugin.settings.showParchmentTexture = value;
                        await this.plugin.saveSettings();
                    });
            });
        
        new Setting(containerEl)
            .setName('Enable smooth scrolling')
            .setDesc('Smooth scroll animations when navigating the timeline')
            .addToggle(toggle => {
                toggle
                    .setValue(this.plugin.settings.enableSmoothScrolling)
                    .onChange(async (value) => {
                        this.plugin.settings.enableSmoothScrolling = value;
                        await this.plugin.saveSettings();
                    });
            });

        new Setting(containerEl)
            .setName('Include .Canvas files in flow mode')
            .setDesc('Whether to show .Canvas files when in flow mode')
            .addToggle(toggle => {
                toggle
                    .setValue(this.plugin.settings.includeCanvasInFlow)
                    .onChange(async (value) => {
                        this.plugin.settings.includeCanvasInFlow = value;
                        await this.plugin.saveSettings();
                    });
            });
        
        // ===== Clustering Settings =====
        containerEl.createEl('h2', { text: 'Clustering' });
        
        new Setting(containerEl)
            .setName('Default clustering method')
            .setDesc('How to organize notes into topic streams')
            .addDropdown(dropdown => {
                dropdown
                    .addOption('tags', 'By Tags')
                    .addOption('folders', 'By Folders')
                    .addOption('links', 'By Links')
                    .addOption('semantic', 'By Similarity')
                    .setValue(this.plugin.settings.clusteringMethod)
                    .onChange(async (value: 'tags' | 'folders' | 'links' | 'semantic') => {
                        this.plugin.settings.clusteringMethod = value;
                        await this.plugin.saveSettings();
                    });
            });
        
        // ===== Frontmatter Settings =====
        containerEl.createEl('h2', { text: 'Frontmatter' });
        
        new Setting(containerEl)
            .setName('Display fields')
            .setDesc('Comma-separated list of frontmatter fields to show on cards')
            .addText(text => {
                text
                    .setPlaceholder('description, summary, url')
                    .setValue(this.plugin.settings.displayFields.join(', '))
                    .onChange(async (value) => {
                        this.plugin.settings.displayFields = value
                            .split(',')
                            .map(s => s.trim())
                            .filter(s => s.length > 0);
                        await this.plugin.saveSettings();
                    });
            });
        
        new Setting(containerEl)
            .setName('Reviewed frontmatter key')
            .setDesc('Frontmatter key used to track reviewed notes')
            .addText(text => {
                text
                    .setPlaceholder('reviewed')
                    .setValue(this.plugin.settings.reviewedFrontmatterKey)
                    .onChange(async (value) => {
                        this.plugin.settings.reviewedFrontmatterKey = value || 'reviewed';
                        await this.plugin.saveSettings();
                    });
            });
        
        new Setting(containerEl)
            .setName('Save positions to frontmatter')
            .setDesc('Store card positions in note frontmatter instead of plugin data')
            .addToggle(toggle => {
                toggle
                    .setValue(this.plugin.settings.savePositionsToFrontmatter)
                    .onChange(async (value) => {
                        this.plugin.settings.savePositionsToFrontmatter = value;
                        await this.plugin.saveSettings();
                    });
            });
        
        // ===== Review Mode Settings =====
        containerEl.createEl('h2', { text: 'Review Mode' });
        
        new Setting(containerEl)
            .setName('Reading list note path')
            .setDesc('Path to the note where reading list items are added')
            .addText(text => {
                text
                    .setPlaceholder('Reading List.md')
                    .setValue(this.plugin.settings.readingListNotePath)
                    .onChange(async (value) => {
                        this.plugin.settings.readingListNotePath = value || 'Reading List.md';
                        await this.plugin.saveSettings();
                    });
            });
        
        new Setting(containerEl)
            .setName('Archive folder path')
            .setDesc('Folder where archived notes are moved')
            .addText(text => {
                text
                    .setPlaceholder('Archive')
                    .setValue(this.plugin.settings.archiveFolderPath)
                    .onChange(async (value) => {
                        this.plugin.settings.archiveFolderPath = value || 'Archive';
                        await this.plugin.saveSettings();
                    });
            });
        
        // ===== Performance Settings =====
        containerEl.createEl('h2', { text: 'Performance' });
        
        new Setting(containerEl)
            .setName('Maximum notes to load')
            .setDesc('Limit the number of notes loaded for better performance')
            .addSlider(slider => {
                slider
                    .setLimits(100, 2000, 100)
                    .setValue(this.plugin.settings.maxNotesToLoad)
                    .setDynamicTooltip()
                    .onChange(async (value) => {
                        this.plugin.settings.maxNotesToLoad = value;
                        await this.plugin.saveSettings();
                    });
            });
        
        // ===== Custom Colors =====
        containerEl.createEl('h2', { text: 'Custom Colors' });
        
        new Setting(containerEl)
            .setName('Use custom colors')
            .setDesc('Enable custom colors for tags and folders')
            .addToggle(toggle => {
                toggle
                    .setValue(this.plugin.settings.useCustomColors)
                    .onChange(async (value) => {
                        this.plugin.settings.useCustomColors = value;
                        await this.plugin.saveSettings();
                        this.display(); // Refresh to show/hide color settings
                    });
            });
        
        if (this.plugin.settings.useCustomColors) {
            // Tag colors
            const tagColorsContainer = containerEl.createDiv({ cls: 'river-settings-colors' });
            tagColorsContainer.createEl('h3', { text: 'Tag Colors' });
            
            new Setting(tagColorsContainer)
                .setName('Add tag color')
                .addText(text => {
                    text.setPlaceholder('tag-name');
                    text.inputEl.id = 'river-new-tag-name';
                })
                .addColorPicker(picker => {
                    picker.setValue('#4A90A4');
                })
                .addButton(btn => {
                    btn.setButtonText('Add')
                        .onClick(async () => {
                            const tagName = (document.getElementById('river-new-tag-name') as HTMLInputElement)?.value;
                            const colorPicker = tagColorsContainer.querySelector('input[type="color"]') as HTMLInputElement;
                            if (tagName && colorPicker) {
                                this.plugin.settings.tagColors[tagName] = colorPicker.value;
                                await this.plugin.saveSettings();
                                this.display();
                            }
                        });
                });
            
            // Display existing tag colors
            for (const [tag, color] of Object.entries(this.plugin.settings.tagColors)) {
                new Setting(tagColorsContainer)
                    .setName(`#${tag}`)
                    .addColorPicker(picker => {
                        picker.setValue(color)
                            .onChange(async (value) => {
                                this.plugin.settings.tagColors[tag] = value;
                                await this.plugin.saveSettings();
                            });
                    })
                    .addButton(btn => {
                        btn.setIcon('trash')
                            .setWarning()
                            .onClick(async () => {
                                delete this.plugin.settings.tagColors[tag];
                                await this.plugin.saveSettings();
                                this.display();
                            });
                    });
            }
            
            // Folder colors
            const folderColorsContainer = containerEl.createDiv({ cls: 'river-settings-colors' });
            folderColorsContainer.createEl('h3', { text: 'Folder Colors' });
            
            new Setting(folderColorsContainer)
                .setName('Add folder color')
                .addText(text => {
                    text.setPlaceholder('folder/path');
                    text.inputEl.id = 'river-new-folder-name';
                })
                .addColorPicker(picker => {
                    picker.setValue('#7FB069');
                })
                .addButton(btn => {
                    btn.setButtonText('Add')
                        .onClick(async () => {
                            const folderName = (document.getElementById('river-new-folder-name') as HTMLInputElement)?.value;
                            const colorPicker = folderColorsContainer.querySelector('input[type="color"]') as HTMLInputElement;
                            if (folderName && colorPicker) {
                                this.plugin.settings.folderColors[folderName] = colorPicker.value;
                                await this.plugin.saveSettings();
                                this.display();
                            }
                        });
                });
            
            // Display existing folder colors
            for (const [folder, color] of Object.entries(this.plugin.settings.folderColors)) {
                new Setting(folderColorsContainer)
                    .setName(`📁 ${folder}`)
                    .addColorPicker(picker => {
                        picker.setValue(color)
                            .onChange(async (value) => {
                                this.plugin.settings.folderColors[folder] = value;
                                await this.plugin.saveSettings();
                            });
                    })
                    .addButton(btn => {
                        btn.setIcon('trash')
                            .setWarning()
                            .onClick(async () => {
                                delete this.plugin.settings.folderColors[folder];
                                await this.plugin.saveSettings();
                                this.display();
                            });
                    });
            }
        }
        
        // ===== Custom Emojis =====
        containerEl.createEl('h2', { text: 'Custom Emojis' });
        
        // Tag emojis
        const tagEmojisContainer = containerEl.createDiv({ cls: 'river-settings-emojis' });
        tagEmojisContainer.createEl('h3', { text: 'Tag Emojis' });
        
        new Setting(tagEmojisContainer)
            .setName('Add tag emoji')
            .addText(text => {
                text.setPlaceholder('tag-name');
                text.inputEl.id = 'river-new-tag-emoji-name';
            })
            .addText(text => {
                text.setPlaceholder('🏷️');
                text.inputEl.id = 'river-new-tag-emoji-value';
                text.inputEl.style.width = '50px';
            })
            .addButton(btn => {
                btn.setButtonText('Add')
                    .onClick(async () => {
                        const tagName = (document.getElementById('river-new-tag-emoji-name') as HTMLInputElement)?.value;
                        const emoji = (document.getElementById('river-new-tag-emoji-value') as HTMLInputElement)?.value;
                        if (tagName && emoji) {
                            this.plugin.settings.tagEmojis[tagName] = emoji;
                            await this.plugin.saveSettings();
                            this.display();
                        }
                    });
            });
        
        // Display existing tag emojis
        for (const [tag, emoji] of Object.entries(this.plugin.settings.tagEmojis)) {
            new Setting(tagEmojisContainer)
                .setName(`#${tag}`)
                .addText(text => {
                    text.setValue(emoji)
                        .onChange(async (value) => {
                            this.plugin.settings.tagEmojis[tag] = value;
                            await this.plugin.saveSettings();
                        });
                    text.inputEl.style.width = '50px';
                })
                .addButton(btn => {
                    btn.setIcon('trash')
                        .setWarning()
                        .onClick(async () => {
                            delete this.plugin.settings.tagEmojis[tag];
                            await this.plugin.saveSettings();
                            this.display();
                        });
                });
        }
        
        // ===== Audio Settings =====
        containerEl.createEl('h2', { text: 'Audio' });
        
        new Setting(containerEl)
            .setName('Enable river ambience')
            .setDesc('Play relaxing river ambient sounds while viewing the timeline')
            .addToggle(toggle => {
                toggle
                    .setValue(this.plugin.settings.ambienceEnabled)
                    .onChange(async (value) => {
                        this.plugin.settings.ambienceEnabled = value;
                        await this.plugin.saveSettings();
                    });
            });
        
        new Setting(containerEl)
            .setName('Ambience volume')
            .setDesc('Volume level for the ambient audio (0-100%)')
            .addSlider(slider => {
                slider
                    .setLimits(0, 100, 1)
                    .setValue(this.plugin.settings.ambienceVolume)
                    .setDynamicTooltip()
                    .onChange(async (value) => {
                        this.plugin.settings.ambienceVolume = value;
                        await this.plugin.saveSettings();
                        
                        // Update volume in any open views
                        const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_RIVER_TIMELINE);
                        for (const leaf of leaves) {
                            const view = leaf.view as RiverTimelineView;
                            if (view && view.setAmbienceVolume) {
                                view.setAmbienceVolume(value);
                            }
                        }
                    });
            });
        
        // ===== About =====
        containerEl.createEl('h2', { text: 'About' });
        
        const aboutDiv = containerEl.createDiv({ cls: 'river-settings-about' });
        aboutDiv.createEl('p', { 
            text: 'River Timeline provides a flowing, visual interface for reviewing and organizing your notes. Notes are clustered into parallel topic streams that flow down the screen like rivers merging and diverging.' 
        });
        
        aboutDiv.createEl('p', { text: 'Keyboard shortcuts:' });
        const shortcuts = aboutDiv.createEl('ul');
        shortcuts.createEl('li', { text: 'Ctrl/Cmd + Click: Multi-select cards' });
        shortcuts.createEl('li', { text: 'Ctrl/Cmd + G: Create cluster from selected' });
        shortcuts.createEl('li', { text: 'Delete: Remove selected connections' });
        shortcuts.createEl('li', { text: 'Escape: Deselect all / Cancel connection' });
        
        aboutDiv.createEl('p', { 
            text: 'Version 1.0.0 | Made with 🌊 by keltan' 
        });
    }
}
