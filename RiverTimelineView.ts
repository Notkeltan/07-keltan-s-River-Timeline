// River Timeline View - Main ItemView Implementation

import { 
    ItemView, 
    WorkspaceLeaf, 
    Menu, 
    TFile, 
    Notice,
    setIcon
} from 'obsidian';
import type RiverTimelinePlugin from './main';
import {
    NoteCardData,
    TopicStream,
    FilterState,
    DEFAULT_FILTER_STATE,
    Connection,
    RiverTimelineData,
    CARD_SIZES,
    ANIMATION_SPEEDS
} from './types';
import {
    extractNoteData,
    clusterNotesIntoStreams,
    filterThisWeeksNotes,
    filterNotes,
    sortNotes,
    getAllTags,
    getAllFolders,
    formatDate,
    loadTimelineData,
    saveTimelineData,
    calculateStreamLayout,
    createConnection,
    createCluster,
    debounce,
    throttle
} from './utils';

export const VIEW_TYPE_RIVER_TIMELINE = 'river-timeline-view';

export class RiverTimelineView extends ItemView {
    plugin: RiverTimelinePlugin;
    
    // Data
    allNotes: NoteCardData[] = [];
    filteredNotes: NoteCardData[] = [];
    streams: TopicStream[] = [];
    timelineData: RiverTimelineData;
    filterState: FilterState = { ...DEFAULT_FILTER_STATE };
    
    // UI Elements
    containerEl: HTMLElement;
    commandBarEl: HTMLElement;
    canvasContainerEl: HTMLElement;
    canvasEl: HTMLElement;
    svgEl: SVGSVGElement;
    
    // State
    isReviewMode: boolean = false;
    isDragging: boolean = false;
    hasDragMoved: boolean = false;  // Track if actual movement occurred during drag
    draggedCard: HTMLElement | null = null;
    dragOffset: { x: number; y: number } = { x: 0, y: 0 };
    selectedCards: Set<string> = new Set();
    isDrawingConnection: boolean = false;
    connectionStart: string | null = null;
    tempConnectionLine: SVGLineElement | null = null;
    
    // Layout
    scrollPosition: number = 0;
    columnCount: number = 3;
    
    // Flow mode animation
    flowAnimationId: number | null = null;
    flowCards: HTMLElement[] = [];
    flowPaused: boolean = false;
    private flowState: {
        cards: Array<{
            id: string;
            el: HTMLElement | null;
            note: NoteCardData;
            stream: TopicStream;
            y: number;
            speed: number;
            laneOffset: number;
            bobPhase: number;
            swayPhase: number;
            rotationPhase: number;
            cardHeight: number; // Cached height
            lastTransform: string; // Cache last transform to avoid redundant updates
            isHovered: boolean; // Track hover state without querying DOM
        }>;
        lastTime: number;
        containerWidth: number; // Cached dimensions
        containerHeight: number;
        centerX: number;
        lastDimensionCheck: number; // Throttle dimension checks
        cardsContainer: HTMLElement | null;
    } = { cards: [], lastTime: 0, containerWidth: 0, containerHeight: 0, centerX: 0, lastDimensionCheck: 0, cardsContainer: null };
    
    // Pre-computed sin table for performance (360 entries for degree precision)
    private sinTable: Float32Array = new Float32Array(360);
    private sinTableInitialized: boolean = false;
    
    // Event listener cleanup
    private boundHandlers: { element: EventTarget; event: string; handler: EventListener }[] = [];
    private saveDebounceTimer: NodeJS.Timeout | null = null;
    private currentRenderId: number = 0;
    
    // Audio
    private ambienceAudio: HTMLAudioElement | null = null;
    
    constructor(leaf: WorkspaceLeaf, plugin: RiverTimelinePlugin) {
        super(leaf);
        this.plugin = plugin;
        this.timelineData = {
            positions: {},
            connections: [],
            clusters: [],
            streamAssignments: {},
            lastUpdated: Date.now()
        };
        
        // Initialize sin lookup table for faster animation calculations
        this.initSinTable();
    }
    
    // Pre-compute sin values for fast lookup (avoids Math.sin calls in animation loop)
    private initSinTable(): void {
        if (this.sinTableInitialized) return;
        for (let i = 0; i < 360; i++) {
            this.sinTable[i] = Math.sin((i * Math.PI) / 180);
        }
        this.sinTableInitialized = true;
    }
    
    // Fast sin approximation using lookup table
    private fastSin(radians: number): number {
        // Convert to degrees and normalize to 0-359
        const degrees = ((radians * 180 / Math.PI) % 360 + 360) % 360;
        const index = Math.floor(degrees) % 360;
        return this.sinTable[index];
    }
    
    getViewType(): string {
        return VIEW_TYPE_RIVER_TIMELINE;
    }
    
    getDisplayText(): string {
        return 'River Timeline';
    }
    
    getIcon(): string {
        return 'waves';
    }
    
    async onOpen(): Promise<void> {
        this.containerEl = this.contentEl;
        this.containerEl.addClass('river-timeline-container');
        
        // Load saved data
        this.timelineData = await loadTimelineData(this.app.vault);
        
        // Build UI
        this.buildUI();
        
        // Initialize ambience audio
        this.initAmbienceAudio();
        
        // Load notes
        await this.loadNotes();
        
        // Render
        this.render();
        
        // Setup event listeners
        this.setupEventListeners();
    }
    
    async onClose(): Promise<void> {
        // Stop any running animations
        this.stopFlowAnimation();
        
        // Stop and cleanup ambience audio
        this.stopAmbienceAudio();
        
        // Clear debounce timer
        if (this.saveDebounceTimer) {
            clearTimeout(this.saveDebounceTimer);
        }
        
        // Remove all registered event listeners
        for (const { element, event, handler } of this.boundHandlers) {
            element.removeEventListener(event, handler);
        }
        this.boundHandlers = [];
        
        // Save data on close
        try {
            await saveTimelineData(this.app.vault, this.timelineData);
        } catch (e) {
            console.error('River Timeline: Failed to save on close', e);
        }
    }
    
    // Debounced save to prevent too many writes
    private debouncedSave(): void {
        if (this.saveDebounceTimer) {
            clearTimeout(this.saveDebounceTimer);
        }
        this.saveDebounceTimer = setTimeout(() => {
            saveTimelineData(this.app.vault, this.timelineData).catch(e => {
                console.error('River Timeline: Failed to save', e);
            });
        }, 1000);
    }
    
    // Helper to register event listeners for cleanup
    private registerEventListener(element: EventTarget, event: string, handler: EventListener): void {
        element.addEventListener(event, handler);
        this.boundHandlers.push({ element, event, handler });
    }
    
    private buildUI(): void {
        // Clear container
        this.containerEl.empty();
        
        // Apply parchment texture if enabled
        if (this.plugin.settings.showParchmentTexture) {
            this.containerEl.addClass('river-parchment-texture');
        }
        
        // Command bar
        this.commandBarEl = this.containerEl.createDiv({ cls: 'river-command-bar' });
        this.buildCommandBar();
        
        // Canvas container
        this.canvasContainerEl = this.containerEl.createDiv({ cls: 'river-canvas-container' });
        
        // SVG layer for connections
        this.svgEl = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        this.svgEl.addClass('river-connections-svg');
        this.canvasContainerEl.appendChild(this.svgEl);
        
        // Canvas for cards
        this.canvasEl = this.canvasContainerEl.createDiv({ cls: 'river-canvas' });
    }
    
    private buildCommandBar(): void {
        this.commandBarEl.empty();
        
        // Left section - filters
        const leftSection = this.commandBarEl.createDiv({ cls: 'river-command-left' });
        
        // Search input
        const searchContainer = leftSection.createDiv({ cls: 'river-search-container' });
        const searchIcon = searchContainer.createSpan({ cls: 'river-search-icon' });
        setIcon(searchIcon, 'search');
        
        const searchInput = searchContainer.createEl('input', {
            cls: 'river-search-input',
            attr: { 
                type: 'text', 
                placeholder: 'Search notes...',
                value: this.filterState.searchQuery
            }
        });
        
        searchInput.addEventListener('input', debounce((e: Event) => {
            this.filterState.searchQuery = (e.target as HTMLInputElement).value;
            this.applyFilters();
        }, 300));
        
        // Folder filter
        const folderBtn = leftSection.createEl('button', { 
            cls: 'river-filter-btn',
            text: '📁 Folders'
        });
        folderBtn.addEventListener('click', (e) => this.showFolderMenu(e));
        
        // Tag filter
        const tagBtn = leftSection.createEl('button', { 
            cls: 'river-filter-btn',
            text: '🏷️ Tags'
        });
        tagBtn.addEventListener('click', (e) => this.showTagMenu(e));
        
        // Date range filter
        const dateBtn = leftSection.createEl('button', { 
            cls: 'river-filter-btn',
            text: '📅 Date'
        });
        dateBtn.addEventListener('click', (e) => this.showDateMenu(e));
        
        // Sort dropdown
        const sortBtn = leftSection.createEl('button', { 
            cls: 'river-filter-btn',
            text: `↕️ ${this.filterState.sortBy}`
        });
        sortBtn.addEventListener('click', (e) => this.showSortMenu(e));
        
        // Center section - review mode
        const centerSection = this.commandBarEl.createDiv({ cls: 'river-command-center' });
        
        const thisWeekBtn = centerSection.createEl('button', {
            cls: `river-week-btn ${this.filterState.showOnlyThisWeek ? 'active' : ''}`,
            text: '📆 This Week'
        });
        thisWeekBtn.addEventListener('click', () => {
            this.filterState.showOnlyThisWeek = !this.filterState.showOnlyThisWeek;
            thisWeekBtn.toggleClass('active', this.filterState.showOnlyThisWeek);
            this.applyFilters();
        });
        
        const reviewBtn = centerSection.createEl('button', {
            cls: `river-review-btn ${this.isReviewMode ? 'active' : ''}`,
            text: '✅ Review Mode'
        });
        reviewBtn.addEventListener('click', () => {
            this.isReviewMode = !this.isReviewMode;
            reviewBtn.toggleClass('active', this.isReviewMode);
            this.render();
        });
        
        // Ambience toggle button
        const ambienceBtn = centerSection.createEl('button', {
            cls: `river-ambience-btn ${this.plugin.settings.ambienceEnabled ? 'active' : ''}`,
            text: this.plugin.settings.ambienceEnabled ? '🌊 Ambience' : '🔇 Ambience'
        });
        ambienceBtn.setAttribute('title', 'Toggle river ambience audio');
        ambienceBtn.addEventListener('click', () => {
            this.toggleAmbienceAudio();
        });
        
        // Right section - view controls
        const rightSection = this.commandBarEl.createDiv({ cls: 'river-command-right' });
        
        // View mode toggle (cycles through: streams -> single -> flow)
        const viewModeIcons: Record<string, string> = {
            'streams': '🌊 Streams',
            'single': '📜 Timeline',
            'flow': '🍃 Flow'
        };
        const viewModeBtn = rightSection.createEl('button', {
            cls: `river-viewmode-btn ${this.plugin.settings.viewMode !== 'streams' ? 'active' : ''}`,
            text: viewModeIcons[this.plugin.settings.viewMode]
        });
        viewModeBtn.addEventListener('click', (e) => this.showViewModeMenu(e));
        
        // Clustering method (only show when in multi-stream mode)
        if (this.plugin.settings.viewMode === 'streams') {
            const clusterBtn = rightSection.createEl('button', {
                cls: 'river-cluster-btn',
                text: `🏷️ ${this.plugin.settings.clusteringMethod}`
            });
            clusterBtn.addEventListener('click', (e) => this.showClusterMenu(e));
        }
        
        // Connection mode toggle
        const connectBtn = rightSection.createEl('button', {
            cls: `river-connect-btn ${this.isDrawingConnection ? 'active' : ''}`,
            text: '🔗 Connect'
        });
        connectBtn.addEventListener('click', () => {
            this.isDrawingConnection = !this.isDrawingConnection;
            connectBtn.toggleClass('active', this.isDrawingConnection);
            this.canvasEl.toggleClass('connection-mode', this.isDrawingConnection);
        });
        
        // Refresh button
        const refreshBtn = rightSection.createEl('button', {
            cls: 'river-refresh-btn',
            text: '🔄'
        });
        refreshBtn.addEventListener('click', async () => {
            await this.loadNotes();
            this.render();
            new Notice('Timeline refreshed');
        });
        
        // Note count
        rightSection.createSpan({ 
            cls: 'river-note-count',
            text: `${this.filteredNotes.length} notes`
        });
    }
    
    private showFolderMenu(e: Event): void {
        const menu = new Menu();
        const folders = getAllFolders(this.allNotes);
        
        menu.addItem(item => {
            item.setTitle('All folders')
                .setChecked(this.filterState.folders.length === 0)
                .onClick(() => {
                    this.filterState.folders = [];
                    this.applyFilters();
                });
        });
        
        menu.addSeparator();
        
        for (const folder of folders) {
            menu.addItem(item => {
                item.setTitle(folder || 'Root')
                    .setChecked(this.filterState.folders.includes(folder))
                    .onClick(() => {
                        if (this.filterState.folders.includes(folder)) {
                            this.filterState.folders = this.filterState.folders.filter(f => f !== folder);
                        } else {
                            this.filterState.folders.push(folder);
                        }
                        this.applyFilters();
                    });
            });
        }
        
        menu.showAtMouseEvent(e as MouseEvent);
    }
    
    private showTagMenu(e: Event): void {
        const menu = new Menu();
        const tags = getAllTags(this.allNotes);
        
        menu.addItem(item => {
            item.setTitle('All tags')
                .setChecked(this.filterState.tags.length === 0)
                .onClick(() => {
                    this.filterState.tags = [];
                    this.applyFilters();
                });
        });
        
        menu.addSeparator();
        
        for (const tag of tags) {
            menu.addItem(item => {
                item.setTitle(`#${tag}`)
                    .setChecked(this.filterState.tags.includes(tag))
                    .onClick(() => {
                        if (this.filterState.tags.includes(tag)) {
                            this.filterState.tags = this.filterState.tags.filter(t => t !== tag);
                        } else {
                            this.filterState.tags.push(tag);
                        }
                        this.applyFilters();
                    });
            });
        }
        
        menu.showAtMouseEvent(e as MouseEvent);
    }
    
    private showDateMenu(e: Event): void {
        const menu = new Menu();
        
        menu.addItem(item => {
            item.setTitle('All time')
                .setChecked(this.filterState.dateRange.start === null)
                .onClick(() => {
                    this.filterState.dateRange = { start: null, end: null };
                    this.applyFilters();
                });
        });
        
        menu.addSeparator();
        
        const now = Date.now();
        const day = 24 * 60 * 60 * 1000;
        
        menu.addItem(item => {
            item.setTitle('Today')
                .onClick(() => {
                    const startOfDay = new Date();
                    startOfDay.setHours(0, 0, 0, 0);
                    this.filterState.dateRange = { start: startOfDay.getTime(), end: null };
                    this.applyFilters();
                });
        });
        
        menu.addItem(item => {
            item.setTitle('Last 7 days')
                .onClick(() => {
                    this.filterState.dateRange = { start: now - 7 * day, end: null };
                    this.applyFilters();
                });
        });
        
        menu.addItem(item => {
            item.setTitle('Last 30 days')
                .onClick(() => {
                    this.filterState.dateRange = { start: now - 30 * day, end: null };
                    this.applyFilters();
                });
        });
        
        menu.addItem(item => {
            item.setTitle('Last 90 days')
                .onClick(() => {
                    this.filterState.dateRange = { start: now - 90 * day, end: null };
                    this.applyFilters();
                });
        });
        
        menu.showAtMouseEvent(e as MouseEvent);
    }
    
    private showSortMenu(e: Event): void {
        const menu = new Menu();
        
        // Helper to handle sort change - reload notes since the loaded subset depends on sort
        const handleSortChange = async (sortBy: 'created' | 'modified' | 'title' | 'random', sortDirection: 'asc' | 'desc') => {
            const needsReload = this.filterState.sortBy !== sortBy || this.filterState.sortDirection !== sortDirection;
            this.filterState.sortBy = sortBy;
            this.filterState.sortDirection = sortDirection;
            
            if (needsReload) {
                // Reload notes with new sort order to get correct subset
                await this.loadNotes();
            } else {
                this.applyFilters();
            }
        };
        
        menu.addItem(item => {
            item.setTitle('Modified (newest first)')
                .setChecked(this.filterState.sortBy === 'modified' && this.filterState.sortDirection === 'desc')
                .onClick(() => handleSortChange('modified', 'desc'));
        });
        
        menu.addItem(item => {
            item.setTitle('Modified (oldest first)')
                .setChecked(this.filterState.sortBy === 'modified' && this.filterState.sortDirection === 'asc')
                .onClick(() => handleSortChange('modified', 'asc'));
        });
        
        menu.addSeparator();
        
        menu.addItem(item => {
            item.setTitle('Created (newest first)')
                .setChecked(this.filterState.sortBy === 'created' && this.filterState.sortDirection === 'desc')
                .onClick(() => handleSortChange('created', 'desc'));
        });
        
        menu.addItem(item => {
            item.setTitle('Created (oldest first)')
                .setChecked(this.filterState.sortBy === 'created' && this.filterState.sortDirection === 'asc')
                .onClick(() => handleSortChange('created', 'asc'));
        });
        
        menu.addSeparator();
        
        menu.addItem(item => {
            item.setTitle('Title (A-Z)')
                .setChecked(this.filterState.sortBy === 'title' && this.filterState.sortDirection === 'asc')
                .onClick(() => handleSortChange('title', 'asc'));
        });
        
        menu.addItem(item => {
            item.setTitle('Title (Z-A)')
                .setChecked(this.filterState.sortBy === 'title' && this.filterState.sortDirection === 'desc')
                .onClick(() => handleSortChange('title', 'desc'));
        });
        
        menu.addSeparator();
        
        menu.addItem(item => {
            item.setTitle('🎲 Random')
                .setChecked(this.filterState.sortBy === 'random')
                .onClick(() => handleSortChange('random', 'desc'));
        });
        
        menu.showAtMouseEvent(e as MouseEvent);
    }
    
    private showClusterMenu(e: Event): void {
        const menu = new Menu();
        
        const methods: Array<{ id: 'tags' | 'folders' | 'links' | 'semantic'; label: string }> = [
            { id: 'tags', label: '🏷️ By Tags' },
            { id: 'folders', label: '📁 By Folders' },
            { id: 'links', label: '🔗 By Links' },
            { id: 'semantic', label: '🧠 By Similarity' }
        ];
        
        for (const method of methods) {
            menu.addItem(item => {
                item.setTitle(method.label)
                    .setChecked(this.plugin.settings.clusteringMethod === method.id)
                    .onClick(async () => {
                        this.plugin.settings.clusteringMethod = method.id;
                        await this.plugin.saveSettings();
                        this.render();
                    });
            });
        }
        
        menu.showAtMouseEvent(e as MouseEvent);
    }
    
    private showViewModeMenu(e: Event): void {
        const menu = new Menu();
        
        const modes: Array<{ id: 'streams' | 'single' | 'linear' | 'flow'; label: string; desc: string }> = [
            { id: 'streams', label: '🌊 Multi-Stream', desc: 'Notes clustered into topic streams' },
            { id: 'single', label: '📅 Clumped Days', desc: 'Notes grouped by day in a timeline' },
            { id: 'linear', label: '📜 True Single', desc: 'Strict chronological list of notes' },
            { id: 'flow', label: '🍃 Flow Mode', desc: 'Notes float past like a lazy river' }
        ];
        
        for (const mode of modes) {
            menu.addItem(item => {
                item.setTitle(mode.label)
                    .setChecked(this.plugin.settings.viewMode === mode.id)
                    .onClick(async () => {
                        this.plugin.settings.viewMode = mode.id;
                        await this.plugin.saveSettings();
                        this.stopFlowAnimation();
                        this.render();
                    });
            });
        }
        
        menu.addSeparator();
        
        // Flow speed options (only relevant in flow mode)
        if (this.plugin.settings.viewMode === 'flow') {
            menu.addItem(item => item.setTitle('Flow Speed').setDisabled(true));
            
            const speeds: Array<{ id: 'lazy' | 'gentle' | 'steady'; label: string }> = [
                { id: 'lazy', label: '🐢 Lazy' },
                { id: 'gentle', label: '🌿 Gentle' },
                { id: 'steady', label: '💨 Steady' }
            ];
            
            for (const speed of speeds) {
                menu.addItem(item => {
                    item.setTitle(speed.label)
                        .setChecked(this.plugin.settings.flowSpeed === speed.id)
                        .onClick(async () => {
                            this.plugin.settings.flowSpeed = speed.id;
                            await this.plugin.saveSettings();
                            this.render();
                        });
                });
            }
        }
        
        menu.showAtMouseEvent(e as MouseEvent);
    }
    
    async loadNotes(): Promise<void> {
        console.time('River Timeline: Load Notes');
        try {
            const files = this.app.vault.getMarkdownFiles();
            const canvasFiles = this.app.vault.getFiles().filter(f => f.extension.toLowerCase() === 'canvas');
            const allFiles = [...files, ...canvasFiles];
            
            // Pre-sort files based on current sort settings BEFORE limiting
            // This ensures we load the correct subset (e.g., oldest 500 or newest 500)
            const { sortBy, sortDirection } = this.filterState;
            
            // For random sort, shuffle the files array using Fisher-Yates
            if (sortBy === 'random') {
                for (let i = allFiles.length - 1; i > 0; i--) {
                    const j = Math.floor(Math.random() * (i + 1));
                    [allFiles[i], allFiles[j]] = [allFiles[j], allFiles[i]];
                }
            } else {
                allFiles.sort((a, b) => {
                    let comparison = 0;
                    
                    switch (sortBy) {
                        case 'created':
                            comparison = a.stat.ctime - b.stat.ctime;
                            break;
                        case 'modified':
                            comparison = a.stat.mtime - b.stat.mtime;
                            break;
                        case 'title':
                            comparison = a.basename.localeCompare(b.basename);
                            break;
                    }
                    
                    // For 'asc' (oldest first), we want smallest values first
                    // For 'desc' (newest first), we want largest values first
                    return sortDirection === 'desc' ? -comparison : comparison;
                });
            }
            
            // Limit for performance - now correctly takes the sorted subset
            const filesToLoad = allFiles.slice(0, this.plugin.settings.maxNotesToLoad);
            
            // Process in batches to avoid blocking the main thread
            const batchSize = 50;
            const results: NoteCardData[] = [];
            
            for (let i = 0; i < filesToLoad.length; i += batchSize) {
                const batch = filesToLoad.slice(i, i + batchSize);
                const batchResults = await Promise.all(
                    batch.map(file => 
                        extractNoteData(file, this.app.vault, this.app.metadataCache, this.plugin.settings)
                            .catch(e => {
                                console.warn(`River Timeline: Failed to load ${file.path}`, e);
                                return null;
                            })
                    )
                );
                results.push(...batchResults.filter((r): r is NoteCardData => r !== null));
                
                // Yield to main thread between batches
                if (i + batchSize < filesToLoad.length) {
                    await new Promise(resolve => setTimeout(resolve, 0));
                }
            }
            
            this.allNotes = results;
            console.timeEnd('River Timeline: Load Notes');
            this.applyFilters();
        } catch (e) {
            console.error('River Timeline: Failed to load notes', e);
            new Notice('Failed to load notes for timeline');
        }
    }
    
    private applyFilters(): void {
        let notes = [...this.allNotes];
        
        // Apply "This Week" filter
        if (this.filterState.showOnlyThisWeek) {
            notes = filterThisWeeksNotes(notes);
        }
        
        // Apply other filters
        notes = filterNotes(
            notes,
            this.filterState.folders,
            this.filterState.tags,
            this.filterState.dateRange,
            this.filterState.searchQuery
        );
        
        // Apply sorting
        notes = sortNotes(
            notes,
            this.filterState.sortBy,
            this.filterState.sortDirection
        );
        
        this.filteredNotes = notes;
        
        // Update command bar count
        const countEl = this.commandBarEl.querySelector('.river-note-count');
        if (countEl) {
            countEl.textContent = `${this.filteredNotes.length} notes`;
        }
        
        this.render();
    }
    
    render(): void {
        // Guard against rendering when view is not ready or being destroyed
        if (!this.canvasEl || !this.containerEl || !this.svgEl) return;
        
        this.currentRenderId++;
        console.time('River Timeline: Render');
        
        try {
            // Clear canvas
            this.canvasEl.empty();
        
        // Clear SVG connections
        while (this.svgEl.firstChild) {
            this.svgEl.removeChild(this.svgEl.firstChild);
        }
        
        // Toggle view mode classes
        this.canvasEl.removeClass('single-stream-mode', 'flow-mode', 'linear-stream-mode');
        this.containerEl.removeClass('single-stream-mode', 'flow-mode', 'linear-stream-mode');
        
        if (this.plugin.settings.viewMode === 'single') {
            this.canvasEl.addClass('single-stream-mode');
            this.containerEl.addClass('single-stream-mode');
            this.renderSingleStream();
        } else if (this.plugin.settings.viewMode === 'linear') {
            this.canvasEl.addClass('linear-stream-mode');
            this.containerEl.addClass('linear-stream-mode');
            this.renderLinearStream();
        } else if (this.plugin.settings.viewMode === 'flow') {
            this.canvasEl.addClass('flow-mode');
            this.containerEl.addClass('flow-mode');
            this.renderFlowMode();
        } else {
            // Multi-Stream Mode - clustered into topic streams
            // Calculate streams
            this.streams = clusterNotesIntoStreams(
                this.filteredNotes,
                this.plugin.settings.clusteringMethod,
                this.plugin.settings
            );
            
            // Calculate layout
            const containerWidth = this.canvasContainerEl.clientWidth - 40;
            const cardSize = CARD_SIZES[this.plugin.settings.cardSize];
            const { streams, columnCount } = calculateStreamLayout(
                this.streams,
                containerWidth,
                cardSize.width,
                cardSize.gap
            );
            
            this.streams = streams;
            this.columnCount = columnCount;
            
            // Render clusters (background)
            this.renderClusters();
            
            // Render stream backgrounds
            this.renderStreamBackgrounds();
            
            // Render cards
            this.renderCards();
        }
        
        // Render connections (works in both modes)
        this.renderConnections();
        
        // Update command bar
        this.buildCommandBar();
        // console.timeEnd moved to async renderCards completion
        } catch (e) {
            console.error('River Timeline: Render error', e);
        }
    }
    
    private renderLinearStream(): void {
        const animSpeed = ANIMATION_SPEEDS[this.plugin.settings.animationSpeed];
        
        // Create a linear stream container
        const streamContainer = this.canvasEl.createDiv({ cls: 'river-linear-stream-container' });
        
        // Add timeline line running through the center
        const timelineLine = streamContainer.createDiv({ cls: 'river-linear-line' });
        
        // Render notes sequentially
        let previousYear: number | null = null;
        let previousMonth: number | null = null;
        let lastCreatedTime: number | null = null;
        
        this.filteredNotes.forEach((note, index) => {
            const noteDate = new Date(note.modifiedAt);
            const currentYear = noteDate.getFullYear();
            const currentMonth = noteDate.getMonth();
            
            // Calculate gap based on creation time difference
            let timeGap = 0;
            if (lastCreatedTime !== null) {
                const timeDiff = Math.abs(note.createdAt - lastCreatedTime);
                const diffMinutes = timeDiff / (1000 * 60);
                
                // Formula: 8 * (minutes ^ 0.4)
                // 10 mins -> ~20px
                // 1 hour -> ~41px
                // 1 day -> ~147px
                // 1 year -> ~1550px
                timeGap = 8 * Math.pow(diffMinutes, 0.4);
                
                // Cap extreme gaps to reasonable limits (e.g. 2000px)
                timeGap = Math.min(timeGap, 2000);
            }
            lastCreatedTime = note.createdAt;

            // Add Year/Month separators if they change
            if (previousYear !== currentYear || previousMonth !== currentMonth) {
                const separator = streamContainer.createDiv({ cls: 'river-linear-date-separator' });
                
                // Apply time gap to separator if it exists
                if (timeGap > 0) {
                    separator.style.marginTop = `${timeGap}px`;
                    timeGap = 0; // Consumed
                }

                const monthName = noteDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
                separator.createSpan({ text: monthName });
                previousYear = currentYear;
                previousMonth = currentMonth;
            }
            
            // Create container for card to alternate sides or center
            const itemContainer = streamContainer.createDiv({ cls: 'river-linear-item' });
            
            // Apply time gap to item if not consumed by separator
            if (timeGap > 0) {
                itemContainer.style.marginTop = `${timeGap}px`;
            }
            
            // Alternate left/right for visual interest
            // itemContainer.addClass(index % 2 === 0 ? 'left' : 'right'); 
            // Actually, for "True Single Timeline", a single column might be better as requested "one after the other".
            // Let's stick to a centered single column for "True Single Timeline" as requested.
            
            // Date marker on the line
            const dateMarker = itemContainer.createDiv({ cls: 'river-linear-marker' });
            const dateLabel = formatDate(note.modifiedAt);
            dateMarker.setAttribute('data-date', dateLabel);
            
            const savedPos = this.timelineData.positions[note.id];
            const isExpanded = savedPos?.isExpanded ?? false;
            
            // Create a simplified stream object for the card
            const pseudoStream: TopicStream = {
                id: 'linear-stream',
                name: note.tags[0] || note.folder || 'Notes',
                color: this.getColorForNote(note),
                emoji: this.getEmojiForNote(note),
                notes: [note.id],
                startY: 0,
                endY: 0,
                column: 0
            };
            
            const card = this.createNoteCard(note, pseudoStream, isExpanded);
            card.classList.add('linear-stream-card');
            card.style.transitionDuration = `${animSpeed.card}ms`;
            
            // Save position/state if not already saved (mostly for expand state in this mode)
            if (!savedPos) {
                this.timelineData.positions[note.id] = {
                    noteId: note.id,
                    x: 0,
                    y: 0,
                    streamId: 'linear-stream',
                    isExpanded: false
                };
            }
            
            itemContainer.appendChild(card);
        });
    }

    private renderSingleStream(): void {
        const animSpeed = ANIMATION_SPEEDS[this.plugin.settings.animationSpeed];
        
        // Create a single stream container
        const streamContainer = this.canvasEl.createDiv({ cls: 'river-single-stream-container' });
        
        // Add timeline line
        const timelineLine = streamContainer.createDiv({ cls: 'river-timeline-line' });
        
        // Group notes by date for timeline markers
        const dateGroups = this.groupNotesByDate(this.filteredNotes);
        
        // Convert to array to handle gaps
        const sortedGroups = Array.from(dateGroups.entries());
        let lastDate: number | null = null;
        
        for (const [dateLabel, notes] of sortedGroups) {
            // Calculate date for gap detection
            // We use the first note's date as representative for the group
            const firstNote = notes[0];
            const noteDate = new Date(firstNote.modifiedAt);
            const currentDate = new Date(noteDate.getFullYear(), noteDate.getMonth(), noteDate.getDate()).getTime();
            
            // Check for gaps
            if (lastDate !== null) {
                const diffTime = Math.abs(lastDate - currentDate);
                const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
                
                // Only create gaps if no notes were added on that day (diff > 1 day)
                if (diffDays > 1) {
                    const gapContainer = streamContainer.createDiv({ cls: 'river-timeline-gap' });
                    // Visual height proportional to gap, but capped
                    const gapHeight = Math.min(Math.max((diffDays - 1) * 20, 20), 100);
                    gapContainer.style.height = `${gapHeight}px`;
                    
                    if (diffDays > 2) {
                        gapContainer.createSpan({ 
                            text: `${diffDays - 1} empty days`, 
                            cls: 'river-gap-label' 
                        });
                    }
                }
            }
            lastDate = currentDate;

            // Create container for this date group
            const dateGroup = streamContainer.createDiv({ cls: 'river-date-group' });
            
            // Add date marker
            const dateMarker = dateGroup.createDiv({ cls: 'river-date-marker' });
            dateMarker.createDiv({ cls: 'river-date-marker-dot' });
            dateMarker.createDiv({ cls: 'river-date-marker-label', text: dateLabel });
            
            // Create grid for cards
            const cardsGrid = dateGroup.createDiv({ cls: 'river-cards-grid' });
            
            // Render notes for this date
            for (const note of notes) {
                const savedPos = this.timelineData.positions[note.id];
                const isExpanded = savedPos?.isExpanded ?? false;
                
                // Create a simplified stream object for the card
                const pseudoStream: TopicStream = {
                    id: 'single-stream',
                    name: note.tags[0] || note.folder || 'Notes',
                    color: this.getColorForNote(note),
                    emoji: this.getEmojiForNote(note),
                    notes: [note.id],
                    startY: 0,
                    endY: 0,
                    column: 0
                };
                
                const card = this.createNoteCard(note, pseudoStream, isExpanded);
                card.classList.add('single-stream-card');
                card.style.transitionDuration = `${animSpeed.card}ms`;
                
                // Save position/state if not already saved
                if (!savedPos) {
                    this.timelineData.positions[note.id] = {
                        noteId: note.id,
                        x: 0,
                        y: 0,
                        streamId: 'single-stream',
                        isExpanded: false
                    };
                }
                
                cardsGrid.appendChild(card);
            }
        }
    }
    
    private groupNotesByDate(notes: NoteCardData[]): Map<string, NoteCardData[]> {
        const groups = new Map<string, NoteCardData[]>();
        const now = new Date();
        const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        const yesterday = today - 24 * 60 * 60 * 1000;
        const oneWeekAgo = today - 7 * 24 * 60 * 60 * 1000;
        
        for (const note of notes) {
            const noteDate = new Date(note.modifiedAt);
            const noteDateStart = new Date(noteDate.getFullYear(), noteDate.getMonth(), noteDate.getDate()).getTime();
            
            let label: string;
            if (noteDateStart >= today) {
                label = 'Today';
            } else if (noteDateStart >= yesterday) {
                label = 'Yesterday';
            } else if (noteDateStart >= oneWeekAgo) {
                const dayName = noteDate.toLocaleDateString('en-US', { weekday: 'long' });
                label = dayName;
            } else {
                label = noteDate.toLocaleDateString('en-US', { 
                    month: 'short', 
                    day: 'numeric',
                    year: noteDate.getFullYear() !== now.getFullYear() ? 'numeric' : undefined
                });
            }
            
            if (!groups.has(label)) {
                groups.set(label, []);
            }
            groups.get(label)!.push(note);
        }
        
        return groups;
    }
    
    private getColorForNote(note: NoteCardData): string {
        const colors = ['#4A90A4', '#7FB069', '#E07A5F', '#81B29A', '#F2CC8F', '#3D405B'];
        
        // Try to get color from tag
        if (note.tags.length > 0) {
            const tag = note.tags[0];
            if (this.plugin.settings.tagColors[tag]) {
                return this.plugin.settings.tagColors[tag];
            }
            // Generate consistent color from tag name
            let hash = 0;
            for (let i = 0; i < tag.length; i++) {
                hash = tag.charCodeAt(i) + ((hash << 5) - hash);
            }
            return colors[Math.abs(hash) % colors.length];
        }
        
        // Try folder color
        if (note.folder && this.plugin.settings.folderColors[note.folder]) {
            return this.plugin.settings.folderColors[note.folder];
        }
        
        return colors[0];
    }
    
    private getEmojiForNote(note: NoteCardData): string {
        const emojis = ['📝', '📚', '💡', '🎯', '🔬', '🎨', '🛠️', '🌟'];
        
        // Try to get emoji from tag
        if (note.tags.length > 0) {
            const tag = note.tags[0];
            if (this.plugin.settings.tagEmojis[tag]) {
                return this.plugin.settings.tagEmojis[tag];
            }
        }
        
        // Try folder emoji
        if (note.folder && this.plugin.settings.folderEmojis[note.folder]) {
            return this.plugin.settings.folderEmojis[note.folder];
        }
        
        // Type-based emoji
        switch (note.noteType) {
            case 'url': return '🔗';
            case 'image': return '🖼️';
            case 'canvas': return '🎨';
            default: return emojis[0];
        }
    }
    
    private renderFlowMode(): void {
        this.stopFlowAnimation();
        
        // Create the river container with water effects
        const riverContainer = this.canvasEl.createDiv({ cls: 'river-flow-container' });
        
        // Add animated water background (CSS-only animations for performance)
        const waterBg = riverContainer.createDiv({ cls: 'river-water-background' });
        for (let i = 0; i < 5; i++) {
            waterBg.createDiv({ cls: `river-wave wave-${i + 1}` });
        }
        
        // Add ripple effects container
        const ripplesContainer = riverContainer.createDiv({ cls: 'river-ripples' });
        
        // Add floating debris/leaves for ambiance (CSS-only animations)
        const debrisContainer = riverContainer.createDiv({ cls: 'river-debris' });
        for (let i = 0; i < 8; i++) {
            const leaf = debrisContainer.createDiv({ cls: 'river-floating-leaf' });
            leaf.style.left = `${Math.random() * 100}%`;
            leaf.style.animationDelay = `${Math.random() * 10}s`;
            leaf.style.animationDuration = `${15 + Math.random() * 20}s`;
        }
        
        // Cards container
        const cardsContainer = riverContainer.createDiv({ cls: 'river-flow-cards' });
        
        // Cache container dimensions (read once, update periodically)
        const containerWidth = this.canvasContainerEl.clientWidth || window.innerWidth;
        const containerHeight = this.canvasContainerEl.clientHeight || window.innerHeight;
        const cardWidth = 320;
        const cardGap = 40;
        // Determine number of effective lanes based on width
        const numLanes = Math.max(1, Math.floor((containerWidth - 100) / (cardWidth + cardGap)));
        
        // Distribute notes across lanes
        const lanes: NoteCardData[][] = Array.from({ length: numLanes }, () => []);
        this.filteredNotes.forEach((note, i) => {
            // Check if canvas files should be included in flow mode
            if (!this.plugin.settings.includeCanvasInFlow && note.noteType === 'canvas') {
                return;
            }
            lanes[i % numLanes].push(note);
        });
        
        // Initialize flow state with cached dimensions
        this.flowState = { 
            cards: [], 
            lastTime: performance.now(),
            containerWidth: containerWidth,
            containerHeight: containerHeight,
            centerX: containerWidth / 2,
            lastDimensionCheck: performance.now(),
            cardsContainer: cardsContainer
        };
        
        // Create cards in each lane
        lanes.forEach((laneNotes, laneIndex) => {
            // Calculate offset from center (0)
            const laneOffset = (laneIndex - (numLanes - 1) / 2) * (cardWidth + cardGap);
            const verticalGap = 400; // Space between cards in same lane
            const stagger = (laneIndex % 2) * (verticalGap / 2); // Stagger adjacent lanes
            
            laneNotes.forEach((note, noteIndex) => {
                const pseudoStream: TopicStream = {
                    id: 'flow-stream',
                    name: note.tags[0] || note.folder || 'Notes',
                    color: this.getColorForNote(note),
                    emoji: this.getEmojiForNote(note),
                    notes: [note.id],
                    startY: 0,
                    endY: 0,
                    column: laneIndex
                };
                
                // Initial vertical position
                const initialY = (noteIndex * verticalGap) + stagger - 200;
                
                // Store animation state
                const cardState = {
                    id: note.id,
                    el: null as HTMLElement | null,
                    note: note,
                    stream: pseudoStream,
                    y: initialY,
                    speed: 1.0,
                    laneOffset: laneOffset,
                    bobPhase: Math.random() * Math.PI * 2,
                    swayPhase: Math.random() * Math.PI * 2,
                    rotationPhase: Math.random() * Math.PI * 2,
                    cardHeight: 300, // Default, will be measured when rendered
                    lastTransform: '',
                    isHovered: false
                };
                
                this.flowState.cards.push(cardState);
            });
        });
        
        // Remove height measurement - will be done on demand when loaded
        
        // Add pause/play control
        const controlsContainer = riverContainer.createDiv({ cls: 'river-flow-controls' });
        
        const pauseBtn = controlsContainer.createEl('button', {
            cls: 'river-flow-control-btn',
            attr: { title: 'Pause/Resume flow' }
        });
        pauseBtn.innerHTML = this.flowPaused ? '▶️' : '⏸️';
        pauseBtn.addEventListener('click', () => {
            this.flowPaused = !this.flowPaused;
            pauseBtn.innerHTML = this.flowPaused ? '▶️' : '⏸️';
            riverContainer.toggleClass('flow-paused', this.flowPaused);
        });
        
        // Speed indicator
        const speedLabel = controlsContainer.createSpan({ 
            cls: 'river-flow-speed-label',
            text: `${this.plugin.settings.flowSpeed} flow`
        });
        
        // Add click handlers for ripple effects
        cardsContainer.addEventListener('click', (e) => {
            if (!(e.target as HTMLElement).closest('.river-note-card')) {
                this.createRipple(ripplesContainer, e.clientX, e.clientY);
            }
        });
        
        // Start animation loop
        this.animateFlow();
    }
    
    private animateFlow = (): void => {
        if (!this.flowState.cards.length) return;
        
        const now = performance.now();
        // Limit delta time to prevent huge jumps if tab was inactive
        const dt = Math.min((now - this.flowState.lastTime) / 1000, 0.1); 
        this.flowState.lastTime = now;
        
        if (!this.flowPaused) {
            // Update cached dimensions periodically (every 500ms) instead of every frame
            if (now - this.flowState.lastDimensionCheck > 500) {
                this.flowState.containerHeight = this.canvasContainerEl.clientHeight || window.innerHeight;
                this.flowState.containerWidth = this.canvasContainerEl.clientWidth || window.innerWidth;
                this.flowState.centerX = this.flowState.containerWidth / 2;
                this.flowState.lastDimensionCheck = now;
            }
            
            const { containerHeight, centerX } = this.flowState;
            const cardWidth = 320;
            
            // Speed settings (pixels per second)
            const speedMultipliers = {
                'lazy': 30,
                'gentle': 60,
                'steady': 120
            };
            const baseSpeed = speedMultipliers[this.plugin.settings.flowSpeed as 'lazy'|'gentle'|'steady'] || 60;
            
            // River winding parameters - pre-calculate common values
            const riverAmplitude = 150;
            const riverFreq = 0.0015;
            const riverFlowPhase = now * 0.0002;
            
            // Pre-calculate time-based animation values (same for all cards)
            const timeForBob = now * 0.002;
            const timeForSway = now * 0.001;
            const timeForRotate = now * 0.0005;
            
            // Batch all transform updates
            const cardCount = this.flowState.cards.length;
            const buffer = 600; // Increased buffer for smoother loading

            for (let i = 0; i < cardCount; i++) {
                const cardState = this.flowState.cards[i];
                
                // Visibility check
                const isVisible = cardState.y > -buffer && cardState.y < containerHeight + buffer;
                
                if (!isVisible) {
                    if (cardState.el) {
                        cardState.el.remove();
                        cardState.el = null;
                        cardState.isHovered = false;
                        cardState.lastTransform = '';
                    }
                    // Continue moving while off-screen
                    cardState.y += cardState.speed * baseSpeed * dt;
                } else {
                    // Ensure element exists if visible
                    if (!cardState.el) {
                        const card = this.createNoteCard(cardState.note, cardState.stream, false);
                        card.classList.add('flow-card');
                        card.style.width = `${cardWidth}px`;
                        card.addEventListener('mouseenter', () => { cardState.isHovered = true; });
                        card.addEventListener('mouseleave', () => { cardState.isHovered = false; });
                        
                        if (this.flowState.cardsContainer) {
                            this.flowState.cardsContainer.appendChild(card);
                        }
                        cardState.el = card;
                        // Use default or previously measured height to avoid reflow if possible, 
                        // but initial measurement is safer
                        cardState.cardHeight = card.offsetHeight || 300;
                    }
                    
                    // Don't animate dragging cards
                    if (cardState.el.classList.contains('dragging')) continue;
                    
                    // Handle hover state
                    if (cardState.isHovered) {
                        // Use fast sin approximation for hover state
                        const windingX = riverAmplitude * this.fastSin(cardState.y * riverFreq + riverFlowPhase);
                        const bob = this.fastSin(timeForBob + cardState.bobPhase) * 5;
                        const sway = this.fastSin(timeForSway + cardState.swayPhase) * 10;
                        
                        const x = centerX + cardState.laneOffset - (cardWidth / 2) + windingX + sway;
                        const y = cardState.y + bob;
                        
                        const newTransform = `translate3d(${x | 0}px, ${y | 0}px, 0) scale(1.05)`;
                        
                        if (cardState.lastTransform !== newTransform) {
                            cardState.el.style.transform = newTransform;
                            cardState.el.style.zIndex = '100';
                            cardState.lastTransform = newTransform;
                        }
                        continue;
                    }
                    
                    // Reset z-index for non-hovered cards
                    if (cardState.el.style.zIndex === '100') {
                        cardState.el.style.zIndex = '10';
                    }
                    
                    // Update Y position
                    cardState.y += cardState.speed * baseSpeed * dt;
                }
                
                // Wrap around logic using cached card height
                if (cardState.y > containerHeight + 200) {
                    // Move to top: find the highest card in this lane (closest to top)
                    let minY = Infinity;
                    for (let j = 0; j < cardCount; j++) {
                        const c = this.flowState.cards[j];
                        if (c.laneOffset === cardState.laneOffset && c.y < minY) {
                            minY = c.y;
                        }
                    }
                    // Recycle to the top
                    cardState.y = minY - 400;
                }
                
                // Only calculate transform if visible and not hovered (hovered handled above)
                if (isVisible && cardState.el) {
                    // Calculate X position (Winding River) using fast sin
                    const windingX = riverAmplitude * this.fastSin(cardState.y * riverFreq + riverFlowPhase);
                    
                    // Secondary animations using fast sin
                    const bob = this.fastSin(timeForBob + cardState.bobPhase) * 5;
                    const sway = this.fastSin(timeForSway + cardState.swayPhase) * 10;
                    const rotate = this.fastSin(timeForRotate + cardState.rotationPhase) * 2;
                    
                    // Combine positions - use bitwise OR for fast rounding
                    const x = (centerX + cardState.laneOffset - (cardWidth / 2) + windingX + sway) | 0;
                    const y = (cardState.y + bob) | 0;
                    const rotateRounded = (rotate * 10 | 0) / 10; // Round to 1 decimal
                    
                    // Build transform string
                    const newTransform = `translate3d(${x}px, ${y}px, 0) rotate(${rotateRounded}deg)`;
                    
                    // Only update DOM if transform actually changed
                    if (cardState.lastTransform !== newTransform) {
                        cardState.el.style.transform = newTransform;
                        cardState.lastTransform = newTransform;
                    }
                }
            }
        }
        
        this.flowAnimationId = requestAnimationFrame(this.animateFlow);
    };
    
    private createRipple(container: HTMLElement, x: number, y: number): void {
        const rect = container.getBoundingClientRect();
        const ripple = container.createDiv({ cls: 'river-ripple' });
        ripple.style.left = `${x - rect.left}px`;
        ripple.style.top = `${y - rect.top}px`;
        
        setTimeout(() => ripple.remove(), 2000);
    }
    
    private stopFlowAnimation(): void {
        if (this.flowAnimationId) {
            cancelAnimationFrame(this.flowAnimationId);
            this.flowAnimationId = null;
        }
        this.flowCards = [];
        this.flowState = { 
            cards: [], 
            lastTime: 0, 
            containerWidth: 0, 
            containerHeight: 0, 
            centerX: 0, 
            lastDimensionCheck: 0,
            cardsContainer: null
        };
        this.flowPaused = false;
    }
    
    // ===== Ambience Audio =====
    
    private getNormalizedAmbienceVolume(): number {
        const rawVolume = this.plugin.settings.ambienceVolume;
        if (!Number.isFinite(rawVolume)) return 0;
        return Math.min(1, Math.max(0, rawVolume / 100));
    }

    private async initAmbienceAudio(): Promise<void> {
        // Use manifest.dir to get the correct plugin directory path relative to vault
        // This automatically handles the config directory location (.obsidian)
        const pluginDir = this.plugin.manifest.dir;
        
        if (!pluginDir) {
            console.error('River Timeline: Could not determine plugin directory for audio assets');
            return;
        }

        const audioFileName = 'Ambient_Assets/Ambience River Between City And Country 01.wav';
        const audioPath = `${pluginDir}/${audioFileName}`;
        
        // Verify file exists
        const exists = await this.app.vault.adapter.exists(audioPath);
        if (!exists) {
            console.error(`River Timeline: Audio file not found at ${audioPath}`);
            return;
        }
        
        // Use the vault adapter to get a proper resource URL
        // getResourcePath returns a URL safe for use in the app (app://...)
        const audioUrl = this.app.vault.adapter.getResourcePath(audioPath);
        
        console.log(`River Timeline: Initializing audio from ${audioPath}`);
        
        this.ambienceAudio = new Audio(audioUrl);
        this.ambienceAudio.loop = true;
        this.ambienceAudio.volume = this.getNormalizedAmbienceVolume();
        
        // Add error handling
        this.ambienceAudio.addEventListener('error', (e) => {
            console.error('River Timeline: Failed to load ambience audio', e);
        });
        
        // Start playing if enabled in settings
        if (this.plugin.settings.ambienceEnabled) {
            this.playAmbienceAudio();
        }
    }
    
    private playAmbienceAudio(): void {
        if (this.ambienceAudio) {
            this.ambienceAudio.volume = this.getNormalizedAmbienceVolume();
            this.ambienceAudio.play().catch(e => {
                console.warn('River Timeline: Could not autoplay ambience audio', e);
            });
        }
    }
    
    private stopAmbienceAudio(): void {
        if (this.ambienceAudio) {
            this.ambienceAudio.pause();
            this.ambienceAudio.currentTime = 0;
        }
    }
    
    private toggleAmbienceAudio(): void {
        this.plugin.settings.ambienceEnabled = !this.plugin.settings.ambienceEnabled;
        this.plugin.saveSettings();
        
        if (this.plugin.settings.ambienceEnabled) {
            this.playAmbienceAudio();
            new Notice('🌊 River ambience enabled');
        } else {
            this.stopAmbienceAudio();
            new Notice('🔇 River ambience disabled');
        }
        
        // Update the command bar button state
        this.buildCommandBar();
    }
    
    setAmbienceVolume(volume: number): void {
        // Persist the latest value so subsequent plays use the same level
        this.plugin.settings.ambienceVolume = volume;

        if (this.ambienceAudio) {
            this.ambienceAudio.volume = Math.min(1, Math.max(0, volume / 100));
        }
    }
    
    private renderStreamBackgrounds(): void {
        const cardSize = CARD_SIZES[this.plugin.settings.cardSize];
        
        for (const stream of this.streams) {
            if (stream.notes.length === 0) continue;
            
            const streamBg = this.canvasEl.createDiv({ 
                cls: 'river-stream-background',
                attr: { 'data-stream-id': stream.id }
            });
            
            const x = stream.column * (cardSize.width + cardSize.gap) + 20;
            const height = stream.notes.length * (cardSize.height + cardSize.gap) + 60;
            
            streamBg.style.left = `${x - 10}px`;
            streamBg.style.top = `${stream.startY}px`;
            streamBg.style.width = `${cardSize.width + 20}px`;
            streamBg.style.height = `${height}px`;
            streamBg.style.setProperty('--stream-color', stream.color);
            
            // Stream header
            const header = streamBg.createDiv({ cls: 'river-stream-header' });
            header.createSpan({ cls: 'river-stream-emoji', text: stream.emoji });
            header.createSpan({ cls: 'river-stream-name', text: stream.name });
            header.createSpan({ cls: 'river-stream-count', text: `${stream.notes.length}` });
        }
    }
    
    private renderCards(): void {
        const cardSize = CARD_SIZES[this.plugin.settings.cardSize];
        const animSpeed = ANIMATION_SPEEDS[this.plugin.settings.animationSpeed];
        const renderId = this.currentRenderId;
        
        // Collect all cards to render
        const renderQueue: { note: NoteCardData; stream: TopicStream; x: number; y: number; isExpanded: boolean }[] = [];
        
        for (const stream of this.streams) {
            const x = stream.column * (cardSize.width + cardSize.gap) + 20;
            let y = stream.startY + 50; // After header
            
            for (const noteId of stream.notes) {
                const note = this.filteredNotes.find(n => n.id === noteId);
                if (!note) continue;
                
                // Check for saved position
                const savedPos = this.timelineData.positions[noteId];
                
                // If we have a saved position, check if it's still valid for the current stream
                // This handles cases where:
                // 1. We switched from Single/Linear view (where positions are 0,0)
                // 2. The note moved to a different stream (re-clustering)
                // 3. Streams were re-ordered
                const isPositionValid = savedPos && savedPos.streamId === stream.id;
                
                const cardX = isPositionValid ? savedPos.x : x;
                const cardY = isPositionValid ? savedPos.y : y;
                const isExpanded = savedPos?.isExpanded ?? false;
                
                // Update/Save position if invalid or not saved
                if (!isPositionValid) {
                    this.timelineData.positions[noteId] = {
                        noteId,
                        x: cardX,
                        y: cardY,
                        streamId: stream.id,
                        isExpanded // Preserve expansion state
                    };
                }
                
                renderQueue.push({ note, stream, x: cardX, y: cardY, isExpanded });
                y += cardSize.height + cardSize.gap;
            }
        }
        
        // Render in batches to prevent UI freeze
        const BATCH_SIZE = 20; // Smaller batch for smoother UI
        let index = 0;
        
        const processBatch = () => {
            // Check if view is still valid and if this is the current render
            if (!this.canvasEl || this.currentRenderId !== renderId) return;
            
            try {
                const end = Math.min(index + BATCH_SIZE, renderQueue.length);
                
                for (let i = index; i < end; i++) {
                    const { note, stream, x, y, isExpanded } = renderQueue[i];
                    
                    const card = this.createNoteCard(note, stream, isExpanded);
                    card.style.left = `${x}px`;
                    card.style.top = `${y}px`;
                    card.style.width = `${cardSize.width}px`;
                    card.style.transitionDuration = `${animSpeed.card}ms`;
                    
                    this.canvasEl.appendChild(card);
                }
                
                index = end;
                if (index < renderQueue.length) {
                    requestAnimationFrame(processBatch);
                } else {
                    console.timeEnd('River Timeline: Render');
                }
            } catch (e) {
                console.error('Error in render batch:', e);
            }
        };
        
        requestAnimationFrame(processBatch);
    }
    
    private createNoteCard(note: NoteCardData, stream: TopicStream, isExpanded: boolean): HTMLElement {
        const card = document.createElement('div');
        card.className = `river-note-card ${note.noteType} ${isExpanded ? 'expanded' : ''} ${this.selectedCards.has(note.id) ? 'selected' : ''}`;
        card.dataset.noteId = note.id;
        card.style.setProperty('--card-accent', stream.color);
        
        // Card header
        const header = card.createDiv({ cls: 'river-card-header' });
        
        // Topic icon
        const icon = header.createSpan({ cls: 'river-card-icon', text: stream.emoji });
        
        // Title
        const title = header.createDiv({ cls: 'river-card-title', text: note.title });
        
        // Expand/collapse button
        const expandBtn = header.createSpan({ cls: 'river-card-expand' });
        setIcon(expandBtn, isExpanded ? 'chevron-up' : 'chevron-down');
        expandBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.toggleCardExpand(note.id);
        });
        
        // Card content
        const content = card.createDiv({ cls: 'river-card-content' });
        
        // Type-specific rendering
        switch (note.noteType) {
            case 'url':
                const urlBadge = content.createDiv({ cls: 'river-card-url-badge' });
                urlBadge.createSpan({ cls: 'river-url-icon', text: '🔗' });
                urlBadge.createSpan({ cls: 'river-url-domain', text: note.urlDomain || '' });
                if (note.urlSummary) {
                    content.createDiv({ cls: 'river-card-summary', text: note.urlSummary });
                }
                break;
                
            case 'image':
                if (note.thumbnailPath) {
                    const thumbnail = content.createDiv({ cls: 'river-card-thumbnail' });
                    const img = thumbnail.createEl('img', {
                        attr: { 
                            src: this.app.vault.adapter.getResourcePath(note.thumbnailPath),
                            alt: note.title
                        }
                    });
                    img.onerror = () => {
                        thumbnail.empty();
                        thumbnail.createSpan({ text: '🖼️ Image not found' });
                    };
                }
                content.createDiv({ cls: 'river-card-preview', text: note.preview });
                break;
                
            case 'canvas':
                // Canvas files just display the note name (shown in header), no content preview
                // Only show a minimal type indicator
                content.createSpan({ 
                    cls: 'river-canvas-label',
                    text: 'Canvas file'
                });
                break;
                
            default:
                content.createDiv({ cls: 'river-card-preview', text: note.preview });
        }
        
        // Tags
        if (note.tags.length > 0) {
            const tagsContainer = content.createDiv({ cls: 'river-card-tags' });
            for (const tag of note.tags.slice(0, 3)) {
                tagsContainer.createSpan({ cls: 'river-card-tag', text: `#${tag}` });
            }
            if (note.tags.length > 3) {
                tagsContainer.createSpan({ cls: 'river-card-tag-more', text: `+${note.tags.length - 3}` });
            }
        }
        
        // Card footer
        const footer = card.createDiv({ cls: 'river-card-footer' });
        footer.createSpan({ cls: 'river-card-date', text: formatDate(note.modifiedAt) });
        
        // Stars/favorites indicator
        if (note.isStarred) {
            footer.createSpan({ cls: 'river-card-starred', text: '⭐' });
        }
        
        // Review mode actions
        if (this.isReviewMode) {
            try {
                const actions = card.createDiv({ cls: 'river-card-actions' });
                
                // Archive button
                const archiveBtn = actions.createEl('button', { cls: 'river-action-btn', attr: { title: 'Archive' } });
                setIcon(archiveBtn, 'archive');
                archiveBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.archiveNote(note);
                });
                
                // Star button
                const starBtn = actions.createEl('button', { 
                    cls: `river-action-btn ${note.isStarred ? 'active' : ''}`,
                    attr: { title: 'Star' }
                });
                setIcon(starBtn, 'star');
                starBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.toggleNoteStar(note);
                });
                
                // Add to reading list
                const readingBtn = actions.createEl('button', { cls: 'river-action-btn', attr: { title: 'Add to Reading List' } });
                setIcon(readingBtn, 'book-open');
                readingBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.addToReadingList(note);
                });
                
                // Mark reviewed
                const reviewedBtn = actions.createEl('button', { 
                    cls: `river-action-btn ${note.isReviewed ? 'active' : ''}`,
                    attr: { title: 'Mark Reviewed' }
                });
                setIcon(reviewedBtn, 'check-circle');
                reviewedBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.toggleNoteReviewed(note);
                });
                
                // Move to folder
                const moveBtn = actions.createEl('button', { cls: 'river-action-btn', attr: { title: 'Move to Folder' } });
                setIcon(moveBtn, 'folder');
                moveBtn.addEventListener('click', (e) => {
                    e.stopPropagation();
                    this.showMoveMenu(e, note);
                });
            } catch (e) {
                console.error('Error creating review mode buttons:', e);
            }
        }
        
        // Click to open note
        card.addEventListener('click', (e) => {
            if (this.isDrawingConnection) {
                this.handleConnectionClick(note.id, e);
            } else if ((e.ctrlKey || e.metaKey)) {
                // Multi-select
                this.toggleCardSelection(note.id);
            } else {
                // Open note in a new tab
                this.openNote(note, 'tab');
            }
        });
        
        // Drag handling
        card.addEventListener('mousedown', (e) => this.handleDragStart(e, card, note.id));
        
        // Context menu
        card.addEventListener('contextmenu', (e) => this.showCardContextMenu(e, note));
        
        return card;
    }
    
    private renderClusters(): void {
        for (const cluster of this.timelineData.clusters) {
            const clusterEl = this.canvasEl.createDiv({ 
                cls: 'river-cluster',
                attr: { 'data-cluster-id': cluster.id }
            });
            
            clusterEl.style.left = `${cluster.x}px`;
            clusterEl.style.top = `${cluster.y}px`;
            clusterEl.style.width = `${cluster.width}px`;
            clusterEl.style.height = `${cluster.height}px`;
            clusterEl.style.setProperty('--cluster-color', cluster.color);
            
            const label = clusterEl.createDiv({ cls: 'river-cluster-label' });
            label.createSpan({ text: cluster.label });
            
            // Make label editable on double-click
            label.addEventListener('dblclick', () => {
                const input = document.createElement('input');
                input.value = cluster.label;
                input.className = 'river-cluster-label-input';
                label.empty();
                label.appendChild(input);
                input.focus();
                
                const save = () => {
                    cluster.label = input.value || 'Untitled';
                    label.empty();
                    label.createSpan({ text: cluster.label });
                    this.debouncedSave();
                };
                
                input.addEventListener('blur', save);
                input.addEventListener('keydown', (e) => {
                    if (e.key === 'Enter') save();
                    if (e.key === 'Escape') {
                        label.empty();
                        label.createSpan({ text: cluster.label });
                    }
                });
            });
        }
    }
    
    private renderConnections(): void {
        // Update SVG size
        this.svgEl.setAttribute('width', `${this.canvasEl.scrollWidth}`);
        this.svgEl.setAttribute('height', `${this.canvasEl.scrollHeight}`);
        
        // Add defs for markers
        let defs = this.svgEl.querySelector('defs');
        if (!defs) {
            defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
            
            // Arrow marker
            const marker = document.createElementNS('http://www.w3.org/2000/svg', 'marker');
            marker.setAttribute('id', 'arrowhead');
            marker.setAttribute('markerWidth', '10');
            marker.setAttribute('markerHeight', '7');
            marker.setAttribute('refX', '10');
            marker.setAttribute('refY', '3.5');
            marker.setAttribute('orient', 'auto');
            
            const polygon = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
            polygon.setAttribute('points', '0 0, 10 3.5, 0 7');
            polygon.setAttribute('fill', 'var(--text-muted)');
            
            marker.appendChild(polygon);
            defs.appendChild(marker);
            this.svgEl.appendChild(defs);
        }
        
        // Render each connection
        for (const connection of this.timelineData.connections) {
            const sourceCard = this.canvasEl.querySelector(`[data-note-id="${connection.sourceId}"]`) as HTMLElement;
            const targetCard = this.canvasEl.querySelector(`[data-note-id="${connection.targetId}"]`) as HTMLElement;
            
            if (!sourceCard || !targetCard) continue;
            
            const x1 = sourceCard.offsetLeft + sourceCard.offsetWidth / 2;
            const y1 = sourceCard.offsetTop + sourceCard.offsetHeight / 2;
            const x2 = targetCard.offsetLeft + targetCard.offsetWidth / 2;
            const y2 = targetCard.offsetTop + targetCard.offsetHeight / 2;
            
            // Create curved path
            const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
            const midX = (x1 + x2) / 2;
            const midY = (y1 + y2) / 2;
            const curvature = Math.abs(x2 - x1) * 0.3;
            
            const d = `M ${x1} ${y1} Q ${midX} ${midY - curvature} ${x2} ${y2}`;
            path.setAttribute('d', d);
            path.setAttribute('fill', 'none');
            path.setAttribute('stroke', connection.color || 'var(--text-muted)');
            path.setAttribute('stroke-width', '2');
            path.setAttribute('stroke-dasharray', connection.style === 'dashed' ? '5,5' : connection.style === 'dotted' ? '2,2' : 'none');
            path.setAttribute('marker-end', 'url(#arrowhead)');
            path.classList.add('river-connection');
            path.dataset.connectionId = connection.id;
            
            // Click to select/delete
            path.addEventListener('click', (e) => {
                e.stopPropagation();
                this.showConnectionMenu(e, connection);
            });
            
            this.svgEl.appendChild(path);
            
            // Add label if present
            if (connection.label) {
                const labelGroup = document.createElementNS('http://www.w3.org/2000/svg', 'g');
                
                const labelBg = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
                labelBg.setAttribute('x', `${midX - 30}`);
                labelBg.setAttribute('y', `${midY - curvature / 2 - 10}`);
                labelBg.setAttribute('width', '60');
                labelBg.setAttribute('height', '20');
                labelBg.setAttribute('rx', '4');
                labelBg.setAttribute('fill', 'var(--background-primary)');
                
                const labelText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
                labelText.setAttribute('x', `${midX}`);
                labelText.setAttribute('y', `${midY - curvature / 2 + 4}`);
                labelText.setAttribute('text-anchor', 'middle');
                labelText.setAttribute('fill', 'var(--text-muted)');
                labelText.setAttribute('font-size', '12');
                labelText.textContent = connection.label;
                
                labelGroup.appendChild(labelBg);
                labelGroup.appendChild(labelText);
                this.svgEl.appendChild(labelGroup);
            }
        }
    }
    
    private setupEventListeners(): void {
        // Mouse move for dragging (use throttle for performance)
        const mouseMoveHandler = throttle((e: MouseEvent) => {
            if (this.isDragging && this.draggedCard) {
                this.handleDragMove(e);
            }
            if (this.isDrawingConnection && this.connectionStart && this.tempConnectionLine) {
                this.updateTempConnection(e);
            }
        }, 16);
        this.registerEventListener(this.canvasContainerEl, 'mousemove', mouseMoveHandler as EventListener);
        
        // Mouse up to end drag
        const mouseUpHandler = () => {
            if (this.isDragging) {
                this.handleDragEnd();
            }
            if (this.isDrawingConnection && this.tempConnectionLine) {
                this.cancelTempConnection();
            }
        };
        this.registerEventListener(document, 'mouseup', mouseUpHandler);
        
        // Keyboard shortcuts
        const keydownHandler = (e: Event) => {
            const keyEvent = e as KeyboardEvent;
            const activeEl = document.activeElement;
            if (!activeEl || !this.containerEl.contains(activeEl)) return;
            
            // Delete selected cards' positions
            if (keyEvent.key === 'Delete' && this.selectedCards.size > 0) {
                this.deleteSelectedConnections();
            }
            
            // Create cluster from selected
            if ((keyEvent.ctrlKey || keyEvent.metaKey) && keyEvent.key === 'g' && this.selectedCards.size > 1) {
                keyEvent.preventDefault();
                this.createClusterFromSelected();
            }
            
            // Escape to deselect
            if (keyEvent.key === 'Escape') {
                this.selectedCards.clear();
                this.isDrawingConnection = false;
                this.connectionStart = null;
                this.cancelTempConnection();
                this.render();
            }
        };
        this.registerEventListener(document, 'keydown', keydownHandler);
        
        // Window resize (debounced)
        const resizeHandler = debounce(() => {
            if (this.canvasEl) {
                this.render();
            }
        }, 300);
        this.registerEventListener(window, 'resize', resizeHandler as EventListener);
        
        // Scroll handling
        const scrollHandler = () => {
            this.scrollPosition = this.canvasContainerEl.scrollTop;
        };
        this.registerEventListener(this.canvasContainerEl, 'scroll', scrollHandler);
    }
    
    private handleDragStart(e: MouseEvent, card: HTMLElement, noteId: string): void {
        if (e.button !== 0) return; // Only left click
        if ((e.target as HTMLElement).closest('.river-card-expand, .river-action-btn')) return;
        
        this.isDragging = true;
        this.hasDragMoved = false;  // Reset movement flag
        this.draggedCard = card;
        
        const rect = card.getBoundingClientRect();
        
        this.dragOffset = {
            x: e.clientX - rect.left,
            y: e.clientY - rect.top
        };
        
        card.addClass('dragging');
        
        // If multiple selected, prepare to move all
        if (!this.selectedCards.has(noteId)) {
            this.selectedCards.clear();
            this.selectedCards.add(noteId);
            // Don't render here to avoid interfering with clicks
        }
    }
    
    private handleDragMove(e: MouseEvent): void {
        if (!this.draggedCard) return;
        
        const containerRect = this.canvasContainerEl.getBoundingClientRect();
        const x = e.clientX - containerRect.left + this.canvasContainerEl.scrollLeft - this.dragOffset.x;
        const y = e.clientY - containerRect.top + this.canvasContainerEl.scrollTop - this.dragOffset.y;
        
        // Get original position
        const noteId = this.draggedCard.dataset.noteId!;
        const originalPos = this.timelineData.positions[noteId];
        const dx = x - (originalPos?.x || 0);
        const dy = y - (originalPos?.y || 0);
        
        // Only consider it a drag if moved more than a few pixels (prevents accidental drags)
        if (Math.abs(dx) > 5 || Math.abs(dy) > 5) {
            this.hasDragMoved = true;
        }
        
        // Move all selected cards
        for (const selectedId of this.selectedCards) {
            const selectedCard = this.canvasEl.querySelector(`[data-note-id="${selectedId}"]`) as HTMLElement;
            if (!selectedCard) continue;
            
            const selectedPos = this.timelineData.positions[selectedId];
            if (selectedPos) {
                selectedCard.style.left = `${selectedPos.x + dx}px`;
                selectedCard.style.top = `${selectedPos.y + dy}px`;
            }
        }
        
        // Update connections in real-time
        this.renderConnections();
    }
    
    private handleDragEnd(): void {
        if (!this.draggedCard) return;
        
        this.draggedCard.removeClass('dragging');
        
        // Only process position updates if actual movement occurred
        if (this.hasDragMoved) {
            const noteId = this.draggedCard.dataset.noteId!;
            const newX = parseInt(this.draggedCard.style.left);
            const newY = parseInt(this.draggedCard.style.top);
            
            // Calculate delta
            const originalPos = this.timelineData.positions[noteId];
            const dx = newX - (originalPos?.x || 0);
            const dy = newY - (originalPos?.y || 0);
            
            // Update positions for all selected cards
            for (const selectedId of this.selectedCards) {
                const pos = this.timelineData.positions[selectedId];
                if (pos) {
                    pos.x += dx;
                    pos.y += dy;
                }
            }
            
            // Save positions (debounced)
            this.debouncedSave();
            
            this.render();
        }
        
        this.isDragging = false;
        this.hasDragMoved = false;
        this.draggedCard = null;
    }
    
    private handleConnectionClick(noteId: string, e: MouseEvent): void {
        if (!this.connectionStart) {
            // Start connection
            this.connectionStart = noteId;
            
            // Create temporary line
            const card = this.canvasEl.querySelector(`[data-note-id="${noteId}"]`) as HTMLElement;
            if (card) {
                this.tempConnectionLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
                this.tempConnectionLine.setAttribute('x1', `${card.offsetLeft + card.offsetWidth / 2}`);
                this.tempConnectionLine.setAttribute('y1', `${card.offsetTop + card.offsetHeight / 2}`);
                this.tempConnectionLine.setAttribute('x2', `${card.offsetLeft + card.offsetWidth / 2}`);
                this.tempConnectionLine.setAttribute('y2', `${card.offsetTop + card.offsetHeight / 2}`);
                this.tempConnectionLine.setAttribute('stroke', 'var(--interactive-accent)');
                this.tempConnectionLine.setAttribute('stroke-width', '2');
                this.tempConnectionLine.setAttribute('stroke-dasharray', '5,5');
                this.tempConnectionLine.classList.add('river-temp-connection');
                
                this.svgEl.appendChild(this.tempConnectionLine);
            }
        } else if (this.connectionStart !== noteId) {
            // Complete connection
            const connection = createConnection(this.connectionStart, noteId);
            this.timelineData.connections.push(connection);
            
            this.connectionStart = null;
            this.cancelTempConnection();
            
            this.debouncedSave();
            this.render();
            
            new Notice('Connection created');
        }
    }
    
    private updateTempConnection(e: MouseEvent): void {
        if (!this.tempConnectionLine) return;
        
        const containerRect = this.canvasContainerEl.getBoundingClientRect();
        const x = e.clientX - containerRect.left + this.canvasContainerEl.scrollLeft;
        const y = e.clientY - containerRect.top + this.canvasContainerEl.scrollTop;
        
        this.tempConnectionLine.setAttribute('x2', `${x}`);
        this.tempConnectionLine.setAttribute('y2', `${y}`);
    }
    
    private cancelTempConnection(): void {
        if (this.tempConnectionLine) {
            this.tempConnectionLine.remove();
            this.tempConnectionLine = null;
        }
        this.connectionStart = null;
    }
    
    private toggleCardExpand(noteId: string): void {
        const pos = this.timelineData.positions[noteId];
        if (pos) {
            pos.isExpanded = !pos.isExpanded;
            this.debouncedSave();
            this.render();
        }
    }
    
    private toggleCardSelection(noteId: string): void {
        if (this.selectedCards.has(noteId)) {
            this.selectedCards.delete(noteId);
        } else {
            this.selectedCards.add(noteId);
        }
        this.render();
    }
    
    private deleteSelectedConnections(): void {
        // Delete connections involving selected cards
        this.timelineData.connections = this.timelineData.connections.filter(
            conn => !this.selectedCards.has(conn.sourceId) && !this.selectedCards.has(conn.targetId)
        );
        
        this.debouncedSave();
        this.render();
        new Notice('Connections deleted');
    }
    
    private createClusterFromSelected(): void {
        const label = 'New Cluster';
        const colors = ['#4A90A4', '#7FB069', '#E07A5F', '#81B29A', '#F2CC8F'];
        const color = colors[this.timelineData.clusters.length % colors.length];
        
        const cluster = createCluster(
            [...this.selectedCards],
            this.timelineData.positions,
            label,
            color
        );
        
        this.timelineData.clusters.push(cluster);
        this.debouncedSave();
        this.render();
        
        new Notice('Cluster created');
    }
    
    private showCardContextMenu(e: MouseEvent, note: NoteCardData): void {
        e.preventDefault();
        
        const menu = new Menu();
        
        menu.addItem(item => {
            item.setTitle('Open note')
                .setIcon('file-text')
                .onClick(() => this.openNote(note));
        });
        
        menu.addItem(item => {
            item.setTitle('Open in new pane')
                .setIcon('layout')
                .onClick(() => this.openNote(note, true));
        });
        
        menu.addSeparator();
        
        menu.addItem(item => {
            item.setTitle('Start connection')
                .setIcon('link')
                .onClick(() => {
                    this.isDrawingConnection = true;
                    this.connectionStart = note.id;
                    new Notice('Click another card to connect');
                });
        });
        
        if (this.selectedCards.size > 1) {
            menu.addItem(item => {
                item.setTitle('Create cluster from selected')
                    .setIcon('group')
                    .onClick(() => this.createClusterFromSelected());
            });
        }
        
        menu.addSeparator();
        
        menu.addItem(item => {
            item.setTitle('Reset position')
                .setIcon('rotate-ccw')
                .onClick(() => {
                    delete this.timelineData.positions[note.id];
                    this.debouncedSave();
                    this.render();
                });
        });
        
        menu.showAtMouseEvent(e);
    }
    
    private showConnectionMenu(e: MouseEvent, connection: Connection): void {
        e.preventDefault();
        
        const menu = new Menu();
        
        menu.addItem(item => {
            item.setTitle('Delete connection')
                .setIcon('trash')
                .onClick(() => {
                    this.timelineData.connections = this.timelineData.connections.filter(c => c.id !== connection.id);
                    this.debouncedSave();
                    this.render();
                    new Notice('Connection deleted');
                });
        });
        
        menu.addItem(item => {
            item.setTitle('Add label')
                .setIcon('tag')
                .onClick(() => {
                    const label = prompt('Enter connection label:');
                    if (label) {
                        connection.label = label;
                        this.debouncedSave();
                        this.render();
                    }
                });
        });
        
        menu.addSeparator();
        
        menu.addItem(item => {
            item.setTitle('Solid line')
                .setChecked(connection.style === 'solid')
                .onClick(() => {
                    connection.style = 'solid';
                    this.debouncedSave();
                    this.render();
                });
        });
        
        menu.addItem(item => {
            item.setTitle('Dashed line')
                .setChecked(connection.style === 'dashed')
                .onClick(() => {
                    connection.style = 'dashed';
                    this.debouncedSave();
                    this.render();
                });
        });
        
        menu.addItem(item => {
            item.setTitle('Dotted line')
                .setChecked(connection.style === 'dotted')
                .onClick(() => {
                    connection.style = 'dotted';
                    this.debouncedSave();
                    this.render();
                });
        });
        
        menu.showAtMouseEvent(e);
    }
    
    private showMoveMenu(e: Event, note: NoteCardData): void {
        const menu = new Menu();
        const folders = getAllFolders(this.allNotes);
        
        for (const folder of folders) {
            if (folder === note.folder) continue;
            
            menu.addItem(item => {
                item.setTitle(folder || 'Root')
                    .onClick(() => this.moveNoteToFolder(note, folder));
            });
        }
        
        menu.showAtMouseEvent(e as MouseEvent);
    }
    
    private async openNote(note: NoteCardData, newLeaf: boolean | 'tab' | 'split' = false): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(note.path);
        if (file instanceof TFile) {
            await this.app.workspace.getLeaf(newLeaf).openFile(file);
        }
    }
    
    private async archiveNote(note: NoteCardData): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(note.path);
        if (!(file instanceof TFile)) return;
        
        const archivePath = `${this.plugin.settings.archiveFolderPath}/${file.name}`;
        
        try {
            // Ensure archive folder exists
            const archiveFolder = this.app.vault.getAbstractFileByPath(this.plugin.settings.archiveFolderPath);
            if (!archiveFolder) {
                await this.app.vault.createFolder(this.plugin.settings.archiveFolderPath);
            }
            
            await this.app.fileManager.renameFile(file, archivePath);
            new Notice(`Archived: ${note.title}`);
            
            // Remove from current view
            this.allNotes = this.allNotes.filter(n => n.id !== note.id);
            this.applyFilters();
        } catch (e) {
            new Notice(`Failed to archive: ${e}`);
        }
    }
    
    private async toggleNoteStar(note: NoteCardData): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(note.path);
        if (!(file instanceof TFile)) return;
        
        try {
            await this.app.fileManager.processFrontMatter(file, (fm) => {
                fm.starred = !note.isStarred;
            });
            
            note.isStarred = !note.isStarred;
            new Notice(note.isStarred ? 'Starred!' : 'Unstarred');
            this.render();
        } catch (e) {
            new Notice(`Failed to update: ${e}`);
        }
    }
    
    private async addToReadingList(note: NoteCardData): Promise<void> {
        const readingListPath = this.plugin.settings.readingListNotePath;
        
        try {
            let readingListFile = this.app.vault.getAbstractFileByPath(readingListPath);
            
            if (!readingListFile) {
                // Create reading list
                await this.app.vault.create(readingListPath, `# Reading List\n\n`);
                readingListFile = this.app.vault.getAbstractFileByPath(readingListPath);
            }
            
            if (readingListFile instanceof TFile) {
                const content = await this.app.vault.read(readingListFile);
                const link = `- [[${note.title}]]`;
                
                if (!content.includes(link)) {
                    await this.app.vault.modify(readingListFile, content + `\n${link}`);
                    new Notice('Added to Reading List');
                } else {
                    new Notice('Already in Reading List');
                }
            }
        } catch (e) {
            new Notice(`Failed to add to reading list: ${e}`);
        }
    }
    
    private async toggleNoteReviewed(note: NoteCardData): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(note.path);
        if (!(file instanceof TFile)) return;
        
        try {
            await this.app.fileManager.processFrontMatter(file, (fm) => {
                fm[this.plugin.settings.reviewedFrontmatterKey] = !note.isReviewed;
            });
            
            note.isReviewed = !note.isReviewed;
            new Notice(note.isReviewed ? 'Marked as reviewed' : 'Marked as not reviewed');
            this.render();
        } catch (e) {
            new Notice(`Failed to update: ${e}`);
        }
    }
    
    private async moveNoteToFolder(note: NoteCardData, targetFolder: string): Promise<void> {
        const file = this.app.vault.getAbstractFileByPath(note.path);
        if (!(file instanceof TFile)) return;
        
        const newPath = targetFolder ? `${targetFolder}/${file.name}` : file.name;
        
        try {
            await this.app.fileManager.renameFile(file, newPath);
            new Notice(`Moved to ${targetFolder || 'root'}`);
            
            // Update note data
            note.path = newPath;
            note.folder = targetFolder;
            this.applyFilters();
        } catch (e) {
            new Notice(`Failed to move: ${e}`);
        }
    }
}

